"""Translate the upstream workshop engine's results for the SENSR screens."""
from functools import lru_cache
import pandas as pd
import joblib
from fastapi import HTTPException
from src.data import MODELS, REPORTS, RAW
from src.model import LABELS, applicability, explain
from src.train import MODEL_NAMES

DEFAULT_DAY = '2015-12-15'
DISPLAY = {'xgboost':'XGBoost', 'baseline':'Age & usage', 'logreg':'Logistic regression'}


def paths(horizon):
    if horizon not in (24, 48):
        raise HTTPException(422, 'Choose 24 or 48 hours.')
    directory = MODELS if horizon == 48 else MODELS / '24h'
    reports = REPORTS if horizon == 48 else REPORTS / '24h'
    required = [directory / 'model_bundle.joblib', directory / 'scored_snapshots.parquet',
                reports / 'results.csv', *(RAW / f'PdM_{name}.csv' for name in
                ['errors','failures','maint','telemetry','machines'])]
    if not all(file.is_file() for file in required):
        raise HTTPException(503, 'The forecast files are missing. Run the setup steps below.')
    return directory, reports


@lru_cache(2)
def engine(horizon):
    directory, reports = paths(horizon)
    bundle = joblib.load(directory / 'model_bundle.joblib')
    if bundle['config']['horizon_hours'] != horizon:
        raise HTTPException(503, 'The model and forecast window differ. Rebuild the forecasts.')
    scores = pd.read_parquet(directory / 'scored_snapshots.parquet')
    results = pd.read_csv(reports / 'results.csv')
    thresholds = bundle['thresholds']
    def comparison(split):
        rows = results[(results.split == split) & results.policy.str.startswith('threshold')]
        summary = []
        for key, name in DISPLAY.items():
            r = rows[rows.model == MODEL_NAMES[key]].iloc[0]
            summary.append(dict(name=name, detected=int(r.events_caught), events=int(r.events),
                                recall=float(r.event_recall), prauc=float(r.pr_auc),
                                lead=None if pd.isna(r.median_lead_time_h) else float(r.median_lead_time_h),
                                brier=float(r.brier), falseAlarms=float(r.false_alarms_per_day),
                                threshold=float(thresholds[key])))
        return summary
    metrics = dict(models=comparison('test'), holdout=comparison('holdout_machines'),
                   threshold=float(thresholds['xgboost']), version=bundle['version'],
                   holdoutIds=bundle['config']['holdout_machines'], members=len(bundle['models']['xgboost']))
    return bundle, scores, metrics


@lru_cache(1)
def events():
    tables = []
    for name, field, kind in [('maint','comp','reset'), ('errors','errorID','error'), ('failures','failure','failure')]:
        log = pd.read_csv(RAW / f'PdM_{name}.csv', parse_dates=['datetime'])
        tables.append(log.rename(columns={field:'name'}).assign(kind=kind))
    return pd.concat(tables, ignore_index=True).sort_values('datetime')


@lru_cache(1)
def first_fault():
    log = events()
    return log[log.kind == 'failure'].groupby('machineID').datetime.min().to_dict()


def notes(bundle, row):
    # Only history available at the cutoff may affect the applicability message.
    mid = row['machineID']
    seen = first_fault().get(mid, pd.Timestamp.max) < row['timestamp']
    reasons = applicability({**bundle, 'machines_with_failures': [mid] if seen else []}, row)
    readable = []
    messages = {
        'Only ': 'Less than a week of readings is available.',
        'No maintenance': 'Some parts have no replacement records.',
        'Machine was': 'This machine was outside the training group.',
        'No recorded': 'There are no earlier failures on record.',
        'Unknown machine': 'The machine type is unknown.',
        'Outside': 'Some readings or service intervals are unusual for this model.',
    }
    for reason in reasons:
        readable.append(next((v for k,v in messages.items() if reason.startswith(k)), reason))
    return readable


def serialize(bundle, frame, factors=False):
    effects = explain(bundle, frame).to_numpy() if factors else None
    output = []
    for i, row in enumerate(frame.to_dict('records')):
        reasons = notes(bundle, row)
        drivers = []
        if factors:
            ordered = sorted(zip(bundle['features'], effects[i]), key=lambda pair: -abs(pair[1]))
            for key, value in ordered[:5]:
                label = LABELS.get(key, key).replace('hours since replacement','time since replacement')
                label = label.replace('24h mean','daily average').replace('7d mean','weekly average')
                drivers.append(dict(name=label, value=float(value)))
        output.append(dict(id=int(row['machineID']), date=row['timestamp'].isoformat(),
                           model=row['model'], age=int(row['age']), risk=float(row['prob']),
                           low=float(row['prob_low']), high=float(row['prob_high']),
                           limited=bool(reasons), reasons=reasons, contributions=drivers,
                           recentFault=bool(row.get('post_fault',False))))
    return output


@lru_cache(16)
def snapshot(horizon, day):
    bundle, scores, metrics = engine(horizon)
    cfg = bundle['config']
    start = pd.Timestamp(cfg['val_end'])
    end = scores.timestamp.max() - pd.Timedelta(hours=horizon)
    time = pd.Timestamp(day) + pd.Timedelta(hours=6)
    if not start <= time <= end:
        raise HTTPException(422, 'Choose a date in the available replay period.')
    rows = scores[scores.timestamp == time].sort_values(['post_fault','prob','machineID'],ascending=[True,False,True])
    if rows.empty:
        raise HTTPException(404, 'No forecasts for this date.')
    return dict(machines=serialize(bundle, rows, factors=True), date=time.isoformat(), horizon=horizon,
                minDay=str(start.date()), maxDay=str(end.date()), metrics=metrics,
                hoursPerVisit=cfg['hours_per_inspection'], defaultHours=cfg['technician_hours_per_day'])
