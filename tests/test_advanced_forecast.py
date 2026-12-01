from datetime import datetime, timezone
from unittest.mock import patch
import numpy as np
import pandas as pd
from fastapi.testclient import TestClient
from kratos.advanced_forecast import (forecast,make_input,origins,validate_quantiles,
                                      daily_fingerprint,VERSION,MODEL_ID,CONTEXT)
import pytest
import server

def fixture(n=950):
    c=100*np.exp(np.cumsum(np.random.default_rng(23).normal(.0004,.013,n)))
    return pd.DataFrame({'Open':c*.999,'High':c*1.015,'Low':c*.985,'Close':c},
                        index=pd.bdate_range(end='2026-11-30',periods=n))

def test_origins_and_inputs_never_use_future():
    a=fixture(); b=a.copy();i=500
    b.iloc[i+1:]*=2.
    aa,bb=make_input(a,i),make_input(b,i)
    assert aa['target'].shape==(CONTEXT,) and aa['target'][-1]==0
    assert np.array_equal(aa['target'],bb['target'])
    for k in aa['past_covariates']:assert np.array_equal(aa['past_covariates'][k],bb['past_covariates'][k])
    for h in (1,5,20):
        ix=origins(a,h)
        assert all((j-i)>=h for i,j in zip(ix,ix[1:]))
        assert all(str(a.index[i].date())>='2025-10-31' and i+h<len(a) for i in ix)

def test_pipeline_contract_with_mock_predictions_not_real_weight_claim():
    a=fixture()
    def predict(inputs):
        # No future rows and fixed shape, as returned by Chronos2 predict_quantiles.
        assert all(x['target'].shape==(CONTEXT,) and 'future_covariates' not in x for x in inputs)
        return [np.tile([-.06,0,.06],(20,1)) for x in inputs]
    r=forecast(a,predict=predict)
    assert r['version']==VERSION and r['model_id']==MODEL_ID and r['inference_completed']
    assert r['input_version']==daily_fingerprint(a) and not r['production_promoted']
    assert [h['horizon_sessions'] for h in r['horizons']]==[1,5,20]
    assert all(h['status']=='WITHHELD' and h['model_price'] is None for h in r['horizons'])
    assert r['inference_tasks']<140
    assert forecast(a.iloc[:100])['inference_completed'] is False

def test_quantile_contract_rejects_wrong_shapes_and_crossing():
    with pytest.raises(ValueError):validate_quantiles(np.zeros((3,20)))
    with pytest.raises(ValueError):validate_quantiles(np.tile([.1,0,-.1],(20,1)))
    with pytest.raises(ValueError):validate_quantiles(np.full((20,3),np.nan))

def test_advanced_api_requires_access_when_public_disabled(monkeypatch):
    monkeypatch.setenv('KRATOS_PUBLIC_ANALYSIS','false')
    monkeypatch.setenv('KRATOS_BIND','0.0.0.0')
    monkeypatch.setenv('KRATOS_ACCESS_TOKEN','private-test')
    with server.lock:server.requests.clear()
    c=TestClient(server.app)
    assert c.get('/api/advanced-forecast?symbol=AAPL').status_code==401
    with server.lock:server.requests.clear()
