from unittest.mock import patch
import numpy as np
import pandas as pd
from fastapi.testclient import TestClient
from kratos.unified_forecast import forecast,design,fit_predict
import server

def frame(n=760):
    r=np.random.default_rng(19).normal(.0003,.012,n)
    c=100*np.exp(np.cumsum(r))
    return pd.DataFrame({'Close':c,'High':c*1.01,'Low':c*.99},index=pd.bdate_range('2022-01-01',periods=n))

def test_forecast_contract_and_no_options_weight():
    f=forecast(frame())
    assert f['version']=='KRATOS-UNIFIED-1.0'
    assert not f['production_promoted'] and f['options_weight']==0
    assert [h['horizon_sessions'] for h in f['horizons']]==[1,5,20]
    for h in f['horizons']:
        if h['status']=='WITHHELD':assert h['model_price'] is None
        else:assert h['status']=='RESEARCH_GATE_PASS' and h['research_interval'][0]<=h['research_interval'][1]
    assert forecast(frame(100))['status']=='WITHHELD'

def test_training_is_embargoed_and_future_changes_do_not_change_origin():
    a=frame(); b=a.copy();i=400;h=5
    b.iloc[i+1:]*=1.7
    def predict(f):
        x,logp=design(f);y=np.full(len(logp),np.nan);y[:-h]=logp[h:]-logp[:-h]
        return fit_predict(x,y,i,h)
    first,second=predict(a),predict(b)
    assert first==second and first[-1]<=i-h

def test_private_routes_never_inherit_public_analysis_access(monkeypatch):
    monkeypatch.setenv('KRATOS_PUBLIC_ANALYSIS','true')
    monkeypatch.setenv('KRATOS_BIND','0.0.0.0')
    monkeypatch.setenv('KRATOS_ACCESS_TOKEN','test-token')
    with server.lock:server.requests.clear()
    c=TestClient(server.app)
    for endpoint in ('options','quotes'):
        assert c.get('/api/private/'+endpoint+'?symbol=AAPL').status_code==401
    with patch('kratos.private_market.options',return_value={'ticker':'AAPL','valid_contracts':2}) as f:
        r=c.get('/api/private/options?symbol=AAPL',headers={'Authorization':'Bearer test-token'})
        assert r.status_code==200 and r.json()['valid_contracts']==2
        f.assert_called_once_with('AAPL','yahoo',3)
    with server.lock:server.requests.clear()
