"""Human decisions layered over src.evaluate's capacity and risk ordering."""
from contextlib import closing
from datetime import datetime, timezone, date
from functools import lru_cache
from typing import Literal
import sqlite3
import pandas as pd
from pydantic import BaseModel, ConfigDict, Field
from fastapi import HTTPException
from src.data import ROOT
from src.evaluate import capacity, schedule, event_metrics
from .forecast import engine, DEFAULT_DAY

DB = ROOT / 'data/workshop.sqlite'


class Change(BaseModel):
    model_config = ConfigDict(extra='forbid')
    horizon: Literal[24,48]
    day: date = date.fromisoformat(DEFAULT_DAY)
    hours: int = Field(ge=0, le=24, strict=True)
    id: int | None = Field(default=None, ge=1, le=100)
    action: Literal['approve','override','defer'] | None = None
    note: str = Field(default='', max_length=200)
    minimum: Literal[0,10,25,50] = 10
    duration: int = Field(default=2, ge=1, le=8)


@lru_cache(256)
def history_result(horizon, slots, minimum):
    bundle, scores, _ = engine(horizon)
    # Same replay population as cached_tradeoff in the reference dashboard.
    sample = scores[(scores.timestamp >= bundle['config']['val_end']) & (scores.usable == 1)]
    alerts = schedule(sample, sample.prob, slots, minimum/100)
    result = event_metrics(sample, alerts)
    return dict(events=result['events'], missed=result['events_missed'], falseDaily=result['false_alarms_per_day'])


def schedule_for(fleet, change=None, visitor=''):
    version = fleet['metrics']['version']
    key = (f'{version}/{visitor}' if visitor else version, fleet['date'])
    horizon = fleet['horizon']
    with closing(sqlite3.connect(DB,timeout=8)) as conn, conn:
        conn.row_factory = sqlite3.Row
        conn.execute("""CREATE TABLE IF NOT EXISTS actions(
            seq INTEGER PRIMARY KEY, version TEXT, snapshot TEXT, time TEXT, action TEXT,
            id INTEGER, hours INTEGER, duration INTEGER, minimum INTEGER, missed REAL,
            cost REAL, note TEXT)""")
        conn.execute("BEGIN IMMEDIATE")
        rows = [dict(r) for r in conn.execute("""SELECT time,action,id,hours,duration,minimum,missed,cost,note
            FROM actions WHERE version=? AND snapshot=? ORDER BY seq DESC""", key)]
        settings = change.model_dump() if change else (rows[0] if rows else
            dict(hours=fleet['defaultHours'],duration=fleet['hoursPerVisit'],minimum=10))
        hours, duration, minimum = (settings[k] for k in ('hours','duration','minimum'))
        slots = capacity(hours, duration)
        pool = pd.DataFrame([{'machineID':m['id'],'prob':m['risk'],'timestamp':fleet['date']}
                             for m in fleet['machines'] if not m['recentFault']])
        decisions = {}
        if change and change.action:
            if change.id not in pool.machineID.values:
                raise HTTPException(422,'Choose a machine with an active forecast.')
            if change.action != 'defer' and slots == 0:
                raise HTTPException(422,'Allow enough time for one inspection first.')
            decisions[change.id] = change.action
        for entry in rows:
            if entry['id'] is not None:
                decisions.setdefault(entry['id'],entry['action'])
        priority = [i for i,a in decisions.items() if a != 'defer'][:slots]
        available = pool[~pool.machineID.isin(decisions)]
        chosen = schedule(available, available.prob, slots-len(priority), minimum/100)
        ids = priority + available.loc[chosen,'machineID'].tolist()
        misses = float(pool.loc[~pool.machineID.isin(ids),'prob'].sum())
        cost = round(misses*100,2)
        if change:
            entry = dict(time=datetime.now(timezone.utc).isoformat(),action=change.action or 'capacity',
                         id=change.id if change.action else None,hours=hours,duration=duration,minimum=minimum,
                         missed=round(misses,5),cost=cost,note=change.note.strip())
            conn.execute("""INSERT INTO actions(version,snapshot,time,action,id,hours,duration,minimum,missed,cost,note)
                            VALUES (?,?,?,?,?,?,?,?,?,?,?)""",(*key,*entry.values()))
            rows.insert(0,entry)
    return dict(ids=ids, hours=hours, duration=duration, minimum=minimum, slots=slots,
                missed=round(misses,5), cost=cost, decisions=decisions, audit=rows[:100],
                history=history_result(horizon, slots, minimum))
