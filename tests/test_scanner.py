from datetime import datetime, timezone
from unittest.mock import patch
import pandas as pd
import pytest
from fastapi.testclient import TestClient
from kratos.scanner import universe,locate,scan,VERSION
import server

NOW=datetime(2026,12,1,15,0,tzinfo=timezone.utc)
def bars():
    ix=pd.date_range('2026-12-01T14:30:00Z','2026-12-01T14:59:00Z',freq='min')
    return pd.DataFrame({'Open':100.,'High':100.2,'Low':99.8,'Close':100.,'Volume':1000},index=ix)
PLAN={'entry_low':99.9,'entry_high':100.1,'stop':98.,'target1':105.,'target2':108.,'atr':2.}

def test_recent_current_bar_qualifies_and_stale_rejected():
    r,why=locate(PLAN,bars(),'AAPL',NOW)
    assert why is None and r['status']=='IN_ENTRY_ZONE' and r['quote_age_seconds']==0
    assert locate(PLAN,bars().iloc[:-6],'AAPL',NOW)[1]=='stale_or_missing'
    assert locate(PLAN,bars(),'AAPL',datetime(2026,12,1,22,tzinfo=timezone.utc))[1]=='market_closed'

def test_no_chase_or_previously_invalidated_plan():
    b=bars();b.iloc[-1,b.columns.get_loc('Close')]=100.2
    assert locate(PLAN,b,'AAPL',NOW)[1]=='above_entry'
    b=bars();b.iloc[5,b.columns.get_loc('Low')]=97
    assert locate(PLAN,b,'AAPL',NOW)[1]=='invalidated_or_target_touched'
    b=bars();b.iloc[5,b.columns.get_loc('High')]=106
    assert locate(PLAN,b,'AAPL',NOW)[1]=='invalidated_or_target_touched'

def test_wait_for_trigger_and_incomplete_session():
    p={**PLAN,'entry_low':100.4,'entry_high':100.8}
    assert locate(p,bars(),'AAPL',NOW)[0]['status']=='WAIT_FOR_TRIGGER'
    assert locate(PLAN,bars().iloc[5:],'AAPL',NOW)[1]=='incomplete_intraday'

def test_universe_bounded_and_market_closed_never_downloads():
    assert len(universe('us'))>100
    assert universe('custom','NVDA, TSX:RY, NVDA')==('NVDA','RY.TO')
    with pytest.raises(ValueError):universe('custom','../x')
    def fail(*args):raise AssertionError('Market closed should not download')
    r=scan('custom','AAPL',download=fail,clock=lambda:datetime(2026,12,1,22,tzinfo=timezone.utc))
    assert r['status']=='MARKET_CLOSED' and r['rows']==[]

def test_api_public_scanner_no_token(monkeypatch):
    monkeypatch.setenv('KRATOS_PUBLIC_ANALYSIS','true')
    monkeypatch.setenv('KRATOS_BIND','0.0.0.0')
    monkeypatch.setenv('KRATOS_ACCESS_TOKEN','private-only')
    with server.lock:server.requests.clear()
    c=TestClient(server.app)
    with patch('kratos.scanner.scan',return_value={'version':VERSION,'rows':[],'scope':'us'}) as p:
        assert c.get('/api/scanner').status_code==200
        p.assert_called_once_with('us','')
    assert c.get('/api/private/options?symbol=AAPL').status_code==401
    assert c.get('/api/scanner?scope=custom&symbols=../x').status_code==422
    with server.lock:server.requests.clear()


def test_current_market_without_valid_minute_feed_never_claims_complete():
    # Deliberately no daily or minute observations.
    r=scan('custom','AAPL',download=lambda *a:{},clock=lambda:NOW)
    assert r['status']=='DATA_UNAVAILABLE' and r['rows']==[]
