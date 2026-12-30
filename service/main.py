"""Serve SENSR over the workshop forecaster without running Streamlit."""
import os
os.environ.setdefault('OMP_NUM_THREADS','4')
from datetime import date
from functools import lru_cache
from io import BytesIO
import json
import re
import secrets

import numpy as np
import pandas as pd
from fastapi import FastAPI, HTTPException, Request, Response, UploadFile
from fastapi.staticfiles import StaticFiles

from src.data import REPORTS, RAW, ROOT, PROCESSED
from src.features import SENSORS, ERRORS, COMPS, HOUR, build_snapshots, hourly_features
from src.model import predict_with_uncertainty
from .forecast import DEFAULT_DAY, paths, snapshot, engine, serialize, events
from .plan import Change, schedule_for

app = FastAPI(title="SENSR · Workshop forecaster", version="2.0")
DEFAULT_DATE = date.fromisoformat(DEFAULT_DAY)


@app.get('/api/health')
def health():
    for horizon in (24, 48):
        paths(horizon)
    required = (ROOT / 'frontend/dist/index.html', PROCESSED / 'telemetry-index.json',
                REPORTS / 'eda_summary.json')
    if not all(f.is_file() for f in required):
        raise HTTPException(503, 'Incomplete build')
    return {'status': 'ok'}


def workspace(request: Request, response: Response):
    """Keep public demo decisions separate without changing the local workshop log."""
    response.headers['Cache-Control'] = 'private, no-store'
    if os.getenv('SENSR_PUBLIC') != '1':
        return ''
    token = request.cookies.get('__Host-sensr', '')
    if not re.fullmatch('[a-f0-9]{64}', token):
        token = secrets.token_hex(32)
        response.set_cookie('__Host-sensr', token, secure=True, httponly=True, samesite='strict')
    return token


@app.get('/api/fleet')
def fleet(horizon: int = 48, day: date = DEFAULT_DATE):
    paths(horizon)
    return snapshot(horizon,day.isoformat())


@app.get('/api/eda')
def eda():
    path = REPORTS / 'eda_summary.json'
    if not path.exists():
        raise HTTPException(503,'Run python -m src.eda to build the data summary.')
    return json.loads(path.read_text())


@app.get('/api/schedule')
def inspections(request: Request, response: Response, horizon: int = 48, day: date = DEFAULT_DATE):
    return schedule_for(fleet(horizon, day), visitor=workspace(request, response))


@app.post('/api/schedule')
def change_plan(change: Change, request: Request, response: Response):
    return schedule_for(fleet(change.horizon, change.day), change, workspace(request, response))


@lru_cache(1)
def telemetry_index():
    return json.loads((PROCESSED / 'telemetry-index.json').read_text())


def machine_rows(machine):
    runs = telemetry_index().get(str(machine))
    if not runs:
        raise HTTPException(404, 'Machine not found.')
    with (RAW / 'PdM_telemetry.csv').open('rb') as source:
        data = BytesIO()
        data.write(source.readline())
        for offset, size in runs:
            source.seek(offset)
            data.write(source.read(size))
    data.seek(0)
    return pd.read_csv(data, parse_dates=['datetime']).sort_values('datetime')


def records(frame, fields):
    return json.loads(frame[['datetime',*fields]].rename(columns={'datetime':'time'})
                      .to_json(orient='records',date_format='iso',date_unit='s',double_precision=5))


@app.get('/api/trace/{machine}')
def trace(machine: int, horizon: int = 48, planner: bool = False, day: date = DEFAULT_DATE):
    paths(horizon)
    bundle, scores, _ = engine(horizon)
    raw = machine_rows(machine)
    log = events()
    log = log[log.machineID == machine]
    if planner:
        end = pd.Timestamp(fleet(horizon,day)['date'])
        start = end - pd.Timedelta(days=14)
    else:
        start, end = raw.datetime.min(), raw.datetime.max()+HOUR
    raw = raw[raw.datetime.between(start,end,inclusive='left')]
    log = log[log.datetime.between(start,end,inclusive='left')]
    predictions = scores[(scores.machineID == machine) & scores.timestamp.between(start,end)]
    return dict(points=records(raw,SENSORS), events=records(log,['kind','name']),
                forecasts=serialize(bundle,predictions))


@app.get('/api/sample/{machine}')
def sample(machine: int, day: date = DEFAULT_DATE):
    paths(48)
    raw = machine_rows(machine)
    clip = raw[raw.datetime < pd.Timestamp(day)+6*HOUR].tail(720)
    if len(clip) < 24:
        raise HTTPException(422,'Pick a date with at least one day of readings.')
    return Response(clip.to_csv(index=False),media_type='text/csv',
                    headers={'Content-Disposition':f'attachment; filename="M-{machine:03}.csv"'})


def read_csv(file, fields):
    content = file.file.read(2_000_001)
    if len(content)>2_000_000:
        raise HTTPException(413,'Choose a CSV under 2 MB.')
    data = pd.read_csv(BytesIO(content), nrows=10001)
    missing = set(fields+['datetime'])-set(data)
    if missing:
        raise ValueError('Missing columns — '+', '.join(sorted(missing)))
    if len(data)>10000:
        raise ValueError('Use at most 10,000 rows per file.')
    if 'machineID' in data and data.machineID.nunique(dropna=False)>1:
        raise ValueError('Choose a file with just one machine.')
    data['datetime'] = pd.to_datetime(data.datetime, utc=True).dt.tz_localize(None)
    if data.datetime.isna().any():
        raise ValueError('Each row needs a date and time.')
    return data


def read_log(file, field, values, machine):
    if file is None:
        return pd.DataFrame({'machineID':pd.Series(dtype='int64'),'datetime':pd.Series(dtype='datetime64[ns]'),
                             field:pd.Series(dtype='str')})
    data = read_csv(file,[field])
    if 'machineID' in data and machine is not None and not data.machineID.astype(str).eq(machine).all():
        raise ValueError('Use logs from the same machine as the readings.')
    if not data[field].isin(values).all():
        raise ValueError(f'Use one of these codes in {field} — '+', '.join(values))
    return data[['datetime',field]].assign(machineID=-1)


@app.post('/api/upload')
def upload(file: UploadFile, horizon: int = 48, maintenance: UploadFile | None = None,
           errors: UploadFile | None = None):
    paths(horizon)
    bundle, _, _ = engine(horizon)
    try:
        table = read_csv(file, SENSORS)
        if len(table)<24:
            raise ValueError('Include at least 24 hourly readings.')
        if not table.datetime.diff().iloc[1:].eq(HOUR).all():
            raise ValueError('Use one reading per hour in time order, with no gaps or duplicates.')
        machine = str(table.machineID.iloc[0]) if 'machineID' in table else None
        raw = table[['datetime',*SENSORS]].assign(machineID=-1)
        raw[SENSORS] = raw[SENSORS].astype(float)
        if not np.isfinite(raw[SENSORS]).all().all() or (raw[SENSORS].abs()>1e9).any().any():
            raise ValueError('Check for missing or invalid readings.')
        for name in ['age','model']:
            if name in table and table[name].nunique(dropna=False) > 1:
                raise ValueError(f'Use one {name} for the entire file.')
        age = float(table.age.iloc[0]) if 'age' in table else 5.0
        if not 0<=age<=200 or not age.is_integer():
            raise ValueError('Use a whole number of years for age.')
        model = str(table.model.iloc[0]) if 'model' in table else 'unknown'
        registry = pd.DataFrame([dict(machineID=-1,model=model,age=int(age))])
        maint = read_log(maintenance,'comp',COMPS,machine)
        err = read_log(errors,'errorID',ERRORS,machine)
        hourly = hourly_features(raw,err,maint)
        # Include a daily history and always the last supplied hour, as in New machine check.
        daily = build_snapshots(hourly,registry,horizon_hours=horizon)
        latest = build_snapshots(hourly,registry,horizon_hours=horizon,last_only=True)
        samples = pd.concat([daily[daily.operating_hours>=24],latest],ignore_index=True).drop_duplicates('timestamp')
        samples = samples.join(predict_with_uncertainty(bundle,samples))
        log = pd.concat([maint.rename(columns={'comp':'name'}).assign(kind='reset'),
                         err.rename(columns={'errorID':'name'}).assign(kind='error')]).sort_values('datetime')
        log = log[log.datetime.between(raw.datetime.min(),raw.datetime.max())]
        return dict(points=records(raw,SENSORS),events=records(log,['kind','name']),
                    forecasts=serialize(bundle,samples, factors=True))
    except (ValueError,TypeError,OverflowError,KeyError) as exc:
        raise HTTPException(422,'Check the CSV. '+str(exc)[:170]) from exc


if (ROOT/'frontend/dist/index.html').is_file():
    app.mount('/',StaticFiles(directory=ROOT/'frontend/dist',html=True),name='web')
