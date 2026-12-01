"""External acceptance check; no credentials needed or printed."""
import json,time,urllib.request,urllib.error,os
BASE='https://smit1105-kratos-backend.hf.space'
def get(path,timeout=150):
    try:
        with urllib.request.urlopen(BASE+path,timeout=timeout) as r:return r.status,json.load(r)
    except urllib.error.HTTPError as e:
        try:return e.code,json.load(e)
        except Exception:return e.code,{'detail':'Non-JSON error response'}
for attempt in range(60):
    try:
        code,body=get('/api/health',30)
        if code==200 and body.get('status')=='ok' and (not os.getenv('GITHUB_SHA') or body.get('source_revision')==os.environ['GITHUB_SHA']):break
    except Exception:pass
    print('Waiting for Space startup',attempt+1,flush=True);time.sleep(10)
else:raise RuntimeError('Backend did not become healthy')
print('HEALTH',json.dumps(body),flush=True)
results=[]
for symbol in ('NVDA','GOOG','RY.TO','AAPL'):
    try:
        status,data=get('/api/analyze?symbol='+symbol+'&require_fresh=true')
        ticker=data.get('ticker',{})
        record={'symbol':symbol,'http_status':status,'detail':data.get('detail'),
            'source':ticker.get('provider'),'unified_forecast_version':ticker.get('unified_forecast',{}).get('version'),'timeframe_report':ticker.get('timeframe_report'),
            'freshness':ticker.get('freshness'),'data_version':ticker.get('data_version')}
    except Exception as exc:record={'symbol':symbol,'error':type(exc).__name__}
    results.append(record);print('PROBE',json.dumps(record),flush=True)
if not all(r.get('http_status')==200 and r.get('unified_forecast_version')=='KRATOS-UNIFIED-1.0' for r in results):raise RuntimeError('At least one ticker failed strict freshness acceptance; inspect PROBE records')

# Actual upstream-weight inference, not a mocked endpoint or health flag.
status,advanced=get('/api/advanced-forecast?symbol=AAPL',timeout=240)
assert status==200 and advanced.get('ticker')=='AAPL', 'Advanced forecast endpoint failed'
assert advanced.get('model_id')=='amazon/chronos-2' and advanced.get('model_revision')=='29ec3766d36d6f73f0696f85560a422f50e8498c'
assert advanced.get('inference_completed') is True and advanced.get('inference_tasks',0)>1
assert [h['horizon_sessions'] for h in advanced['horizons']]==[1,5,20]
assert all(h['model_price'] is None for h in advanced['horizons'] if h['status']=='WITHHELD')
assert advanced.get('production_promoted') is False
print('CHRONOS2',json.dumps({'model':advanced['model_id'],'revision':advanced['model_revision'],
 'tasks':advanced['inference_tasks'],'horizons':[{k:h[k] for k in ('horizon_sessions','status','calibration_samples','evaluation_samples','validation','reasons')} for h in advanced['horizons']]}),flush=True)

# Real scanner route and provider acceptance. An empty qualifying list is valid.
status,scan=get('/api/scanner?scope=core',timeout=240)
assert status==200 and scan.get('version')=='KRATOS-SCAN-1.0'
core="NVDA MRVL LITE MU SNDK AVGO AMAT CIFR IREN DRAM QQQ SPY COHR NBIS ANET BE WDC ALAB VRT LRCX INTC SKHY HOOD COIN QCOM META GOOGL GOOG MSFT IBM APP AMZN ASML TSLA CRWV NOW ORCL AEHR CRDO GEV".split()
assert scan['requested_count']==len(core) and scan['core_watchlist']==core
assert set(scan['core_coverage'])==set(core) and set(scan['requested_symbols'])==set(core)
assert len(scan['rows'])<=20
assert scan['status'] in ('COMPLETE','MARKET_CLOSED'), 'Scanner provider unavailable'
if scan['status']=='COMPLETE':
    assert scan['daily_checked']>0 and scan['intraday_source_observations']>0
for row in scan['rows']:
    assert row['quote_age_seconds']<=300 and row['rr']>=2 and row['stop']<row['entry_low']<=row['entry_high']<row['target1']
print('SCANNER',json.dumps({k:scan.get(k) for k in ('status','requested_count','daily_checked','intraday_source_observations','qualified_count','excluded')}),flush=True)
print('CORE_COVERAGE',json.dumps({s:{k:a.get(k) for k in ('status','intraday_status','daily_history_bars','minimum_history_bars')} for s,a in scan['core_coverage'].items()}),flush=True)
