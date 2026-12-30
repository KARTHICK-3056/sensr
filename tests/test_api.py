"""Integration checks for SENSR's adapter, using the locally trained workshop engine."""
import io
from pathlib import Path
from fastapi.testclient import TestClient
import pandas as pd
import pytest
from service import main, plan, forecast
from src.model import predict_with_uncertainty
from src.evaluate import capacity_tradeoff

client = TestClient(main.app)


def test_health_and_public_session_isolation(monkeypatch):
    monkeypatch.setenv('SENSR_PUBLIC', '1')
    first = TestClient(main.app, base_url='https://testserver')
    second = TestClient(main.app, base_url='https://testserver')
    assert first.get('/api/health').json() == {'status': 'ok'}
    params = {'hours': 4, 'horizon': 48, 'action': 'approve', 'id': 1, 'note': 'First visitor'}
    assert first.post('/api/schedule', json=params).status_code == 200
    assert first.get('/api/schedule').json()['audit'][0]['note'] == 'First visitor'
    assert second.get('/api/schedule').json()['audit'] == []


@pytest.fixture(autouse=True)
def isolate_decisions(tmp_path, monkeypatch):
    monkeypatch.setattr(plan, 'DB', tmp_path / 'plan.sqlite')


def test_missing_setup(monkeypatch, tmp_path):
    monkeypatch.setattr(forecast,'MODELS',tmp_path)
    assert client.get('/api/fleet').status_code == 503
    assert client.get('/api/fleet?horizon=12').status_code == 422


@pytest.mark.parametrize('horizon',[24,48])
def test_score_matches_workshop_predictions(horizon):
    data = client.get(f'/api/fleet?horizon={horizon}').json()
    assert len(data['machines']) == 100
    bundle, scores, _ = forecast.engine(horizon)
    assert bundle['config']['horizon_hours'] == horizon
    source = scores[scores.timestamp == data['date']].set_index('machineID')
    expected = predict_with_uncertainty(bundle,source)
    for item in data['machines']:
        p = expected.loc[item['id']]
        assert [item['risk'],item['low'],item['high']] == pytest.approx([p.prob,p.prob_low,p.prob_high])
        assert 'fault_date' not in item and 'label' not in item
    assert len(data['metrics']['models']) == len(data['metrics']['holdout']) == 3
    assert next(m for m in data['machines'] if m['id']==6)['limited']
    assert data['metrics']['version'] == bundle['version']
    assert data['machines'][0]['contributions']


def test_date_and_cutoff():
    assert client.get('/api/fleet?day=2014-10-10').status_code == 422
    assert client.get('/api/trace/101').status_code == 404
    params = {'day':'2015-11-12','planner':True}
    trace = client.get('/api/trace/1', params=params).json()
    assert len(trace['points']) == 336
    assert trace['forecasts'][-1]['date'] == '2015-11-12T06:00:00'
    assert all(item['time'] < '2015-11-12T06:00:00' for item in trace['events']+trace['points'])


def test_technician_plan_and_history():
    full = client.get('/api/schedule').json()
    assert full['slots'] == 4 and len(full['ids']) == 4
    bundle,scores,_ = forecast.engine(48)
    test = scores[(scores.timestamp>=bundle['config']['val_end']) & (scores.usable==1)]
    expected = capacity_tradeoff(test,test.prob,[8],2,.1).iloc[0]
    assert full['history']['missed'] == expected.events_missed
    def change(**values):
        response = client.post('/api/schedule',json={'hours':3,'horizon':48,**values})
        assert response.status_code == 200
        return response.json()
    tight = change()
    assert tight['history']['missed'] >= full['history']['missed']
    assert tight['cost'] > full['cost']
    assert len(tight['ids']) == 1
    mid = tight['ids'][0]
    assert change(action='approve',id=mid,note='Check pump')['audit'][0]['note']=='Check pump'
    assert mid not in change(action='defer',id=mid)['ids']
    assert change(action='override',id=mid)['ids'] == [mid]
    assert len(client.get('/api/schedule').json()['audit']) == 4
    assert client.get('/api/schedule?day=2015-12-11').json()['audit'] == []
    assert client.get('/api/schedule?horizon=24').json()['audit'] == []
    assert change(hours=1)['ids'] == []
    assert change(hours=12,duration=4,minimum=50)['slots'] == 3


def test_upload_with_or_without_logs():
    samples = Path('data/samples')
    files = {key:(suffix+'.csv',(samples/f'machine6_{suffix}.csv').read_bytes()) for key,suffix in
             [('file','trace'),('maintenance','maint'),('errors','errors')]}
    for data in [files,{'file':files['file']},{'file':('one.csv',client.get('/api/sample/23').content)}]:
        result = client.post('/api/upload',files=data)
        assert result.status_code == 200, result.text[:180]
        f = result.json()['forecasts'][-1]
        assert f['limited'] and f['low'] <= f['risk'] <= f['high']
        assert any('earlier failures' in item for item in f['reasons'])


def test_bad_uploads():
    raw = pd.read_csv(io.BytesIO(client.get('/api/sample/1').content))
    for bad in [raw.head(23),raw.drop(index=25),raw.assign(machineID=range(len(raw))),
                raw.assign(pressure='bad'),raw.drop(columns='volt')]:
        assert client.post('/api/upload',files={'file':('bad.csv',bad.to_csv(index=False))}).status_code==422
    assert client.post('/api/upload',files={'file':('big.csv',b'0'*2000001)}).status_code==413
