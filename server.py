"""Read-only on-demand KRATOS API + dashboard; python server.py."""
from collections import OrderedDict, deque
from datetime import datetime, timezone
import os
import hmac
from pathlib import Path
from threading import BoundedSemaphore, Lock
import time
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from kratos.engine import analyze
from kratos.data import valid_symbol, MarketDataError, ROUTER
from kratos.calendar import calendar_name
from scripts.publish_snapshot import pack, audit_summary

app=FastAPI(title='KRATOS Research API',version='0.3.0',docs_url='/api/docs',redoc_url=None)
origins=[x.strip() for x in os.getenv('KRATOS_ALLOWED_ORIGINS','https://samin110597-create.github.io').split(',') if x.strip()]
app.add_middleware(CORSMiddleware,allow_origins=origins,allow_methods=['GET'],allow_headers=['Content-Type','Authorization'])
lock=Lock();requests=OrderedDict();workers=BoundedSemaphore(2);engine_workers=BoundedSemaphore(2);private_workers=BoundedSemaphore(1);advanced_workers=BoundedSemaphore(1);advanced_cache=OrderedDict();scanner_workers=BoundedSemaphore(1)

def throttle(request):
    # Do not trust attacker-controlled X-Forwarded-For. Configure trusted proxies at deployment.
    key=request.client.host if request.client else 'unknown';now=time.monotonic()
    with lock:
        times=requests.setdefault(key,deque())
        while times and times[0]<now-60: times.popleft()
        if len(times)>=12: raise HTTPException(429,'Too many requests. Try again in one minute.',headers={'Retry-After':'60'})
        times.append(now);requests.move_to_end(key)
        while len(requests)>2048: requests.popitem(last=False)

@app.middleware('http')
async def headers(request,call_next):
    response=await call_next(request)
    response.headers['X-Content-Type-Options']='nosniff'
    response.headers['Referrer-Policy']='no-referrer'
    response.headers['X-Frame-Options']='SAMEORIGIN'
    if request.url.path.startswith('/api/'):
        response.headers['Cache-Control']='no-store'
    return response

def public_analysis_enabled():
    return os.getenv('KRATOS_PUBLIC_ANALYSIS','false').strip().lower() == 'true'

def personal_access(request):
    token=os.getenv('KRATOS_ACCESS_TOKEN','')
    if token:
        supplied=request.headers.get('authorization','')
        if not hmac.compare_digest(supplied,'Bearer '+token):
            raise HTTPException(401,'Personal research access token required')
    elif os.getenv('KRATOS_BIND','127.0.0.1') not in ('127.0.0.1','localhost','::1'):
        raise HTTPException(503,'Set a private access token before exposing personal-use data')

@app.get('/api/providers')
def providers(request:Request):
    personal_access(request)
    from kratos.connectors import status
    return status()

@app.get('/api/source/{provider}')
def source(provider:str,request:Request,symbol:str='NVDA',vintage:str|None=None):
    personal_access(request);throttle(request)
    from kratos.connectors import Connectors,ConnectorError
    if provider=='twelve_data': raise HTTPException(403,'Basic data is internal non-display; use the private diagnostic, not a dashboard feed')
    try: return Connectors().fetch(provider,symbol,vintage=vintage)
    except ConnectorError as exc: raise HTTPException(503,str(exc)) from None
    except ValueError: raise HTTPException(422,'Invalid request') from None

@app.get('/api/paths')
def paths(request:Request,symbol:str,horizon:int=5):
    personal_access(request);throttle(request)
    if horizon not in (5,20): raise HTTPException(422,'Use 5 or 20 sessions')
    if not workers.acquire(blocking=False): raise HTTPException(503,'Analyzer busy')
    try:
        from kratos.target_paths import walk_forward_paths
        result=analyze(valid_symbol(symbol))
        return walk_forward_paths(result.technical['daily'],horizon)
    except Exception: raise HTTPException(503,'Path research unavailable; no probability issued') from None
    finally: workers.release()

@app.get('/api/research-inbox')
def research_inbox(request:Request):
    if not public_analysis_enabled(): personal_access(request)
    from kratos.request_inbox import pending
    return {'requests':pending()}


@app.get('/api/private/quotes')
def private_quotes(request:Request,symbol:str):
    personal_access(request);throttle(request)
    if not private_workers.acquire(blocking=False):raise HTTPException(503,'Private data worker busy')
    try:
        from kratos.private_market import account_quotes
        return account_quotes(symbol)
    except ValueError:raise HTTPException(422,'Unsupported or unavailable account quote') from None
    except Exception:raise HTTPException(503,'Account quote unavailable') from None
    finally:private_workers.release()

@app.get('/api/private/options')
def private_options(request:Request,symbol:str,source:str='yahoo',expiries:int=3):
    personal_access(request);throttle(request)
    if source not in ('yahoo','tradier') or not 1<=expiries<=6:raise HTTPException(422,'Choose Yahoo or Tradier and one to six expirations')
    if not private_workers.acquire(blocking=False):raise HTTPException(503,'Private data worker busy')
    try:
        from kratos.private_market import options
        return options(symbol,source,expiries)
    except Exception:raise HTTPException(503,'Options data unavailable or unsupported; no exposure calculated') from None
    finally:private_workers.release()

@app.get('/api/advanced-forecast')
def advanced_analysis(request:Request,symbol:str):
    throttle(request)
    if not public_analysis_enabled():personal_access(request)
    try:ticker=valid_symbol(symbol);calendar_name(ticker)
    except ValueError as exc:raise HTTPException(422,str(exc)) from None
    if not advanced_workers.acquire(blocking=False):
        raise HTTPException(503,'Advanced model worker busy; retry shortly',headers={'Retry-After':'30'})
    try:
        from kratos.advanced_forecast import forecast,daily_fingerprint,valid_frame,VERSION
        from kratos.timeframe_report import expected_closes,actual_close
        from kratos.calendar import schedule
        from datetime import timedelta
        result=analyze(ticker); frame=result.technical['daily']
        now=datetime.now(timezone.utc)
        if not valid_frame(frame):
            raise HTTPException(409,'At least 256 valid completed daily candles required for Chronos-2')
        if actual_close(frame,'1D',ticker)!=expected_closes(ticker,now)['1D']:
            raise HTTPException(409,'Latest completed daily candle unavailable; advanced estimate withheld')
        key=(ticker,VERSION,daily_fingerprint(frame))
        if key in advanced_cache:
            advanced_cache.move_to_end(key)
            return advanced_cache[key]
        payload=forecast(frame)
        session=frame.index[-1].date()
        sessions=schedule(ticker,session+timedelta(days=1),session+timedelta(days=60))
        if len(sessions)<20:raise HTTPException(503,'Future exchange calendar unavailable')
        first_open=sessions.iloc[0].market_open.isoformat()
        for h in payload['horizons']:
            row=sessions.iloc[h['horizon_sessions']-1]
            h['target_session']=str(sessions.index[h['horizon_sessions']-1].date())
            h['target_close_utc']=row.market_close.isoformat()
        payload.update(ticker=ticker,provider=result.snapshot.provider,
            retrieved_at_utc=result.snapshot.retrieved_at.isoformat(),
            first_target_open_utc=first_open)
        advanced_cache[key]=payload
        while len(advanced_cache)>32:advanced_cache.popitem(last=False)
        return payload
    except HTTPException:raise
    except Exception:
        raise HTTPException(503,'Chronos-2 inference unavailable; no substitute model presented as Chronos') from None
    finally:advanced_workers.release()

@app.get('/api/scanner')
def scanner(request:Request,scope:str='us',symbols:str=''):
    throttle(request)
    if not public_analysis_enabled():personal_access(request)
    from kratos.scanner import scan,universe
    try:universe(scope,symbols)
    except ValueError as exc:raise HTTPException(422,str(exc)) from None
    if not scanner_workers.acquire(blocking=False):
        raise HTTPException(503,'Scanner busy; retry shortly',headers={'Retry-After':'30'})
    try:return scan(scope,symbols)
    except Exception:raise HTTPException(503,'Current scanner data unavailable; no old results substituted') from None
    finally:scanner_workers.release()

@app.get('/api/health')
def health():
    return {'status':'ok','version':'0.3.0','time_utc':datetime.now(timezone.utc).isoformat(),
            'providers':ROUTER.health,'live_data_guarantee':False,'unified_forecast_version':'KRATOS-UNIFIED-1.0','private_options_available':True,'advanced_forecast_version':'KRATOS-CHRONOS2-1.0','scanner_version':'KRATOS-SCAN-1.0',
            'source_revision':(Path(__file__).parent/'SOURCE_REVISION').read_text().strip() if (Path(__file__).parent/'SOURCE_REVISION').exists() else None,
            'forecast_recording':'disabled on public API; scheduled publisher records observations',
            'storage':'local SQLite; persistence depends on host; public ledger versioned in Git',
            'institutional_feeds':'unavailable'}

@app.get('/api/analyze')
def analysis(request:Request,symbol:str,require_fresh:bool=False,request_research:bool=False):
    throttle(request)
    if not public_analysis_enabled():
        personal_access(request)
    try: ticker=valid_symbol(symbol);calendar_name(ticker)
    except ValueError as exc: raise HTTPException(422,str(exc)) from exc
    if not workers.acquire(blocking=False): raise HTTPException(503,'Analyzer busy. Try again shortly.',headers={'Retry-After':'15'})
    try:
        result=analyze(ticker)
        payload=pack(ticker,result)
        if require_fresh:
            from kratos.calendar import session_state
            current=datetime.now(timezone.utc)
            session=session_state(ticker,current)
            rows=payload['timeframe_report']['timeframes']
            incomplete=any(z['freshness']!='LATEST_COMPLETED' for z in rows.values())
            quote=result.snapshot.freshness(at=current)
            if incomplete or (session['market_open'] and not quote.get('live_enough')):
                return JSONResponse(status_code=409,content={'detail':'Fresh analysis unavailable: a required candle is missing or the market-hours price exceeds 15 minutes. No current levels issued.',
                    'ticker_symbol':ticker,'timeframe_status':{k:{f:v.get(f) for f in ('freshness','bar_closed_at_utc','expected_close_utc')} for k,v in rows.items()}})
        if require_fresh:
            from kratos.unified_forecast import forecast
            try:
                daily=getattr(result,'technical',{}).get('daily')
                payload['unified_forecast']=forecast(daily)
                from kratos.advanced_forecast import daily_fingerprint,valid_frame
                if valid_frame(daily):payload['advanced_input_version']=daily_fingerprint(daily)
            except Exception:payload['unified_forecast']={'status':'WITHHELD','reason':'Model calculation unavailable','horizons':[]}
        ticket = None
        if request_research and require_fresh:
            try:
                from kratos.request_inbox import register
                ticket = register(ticker, payload['last_closed_bar_date'])
            except Exception:
                ticket = 'intake_unavailable'
        return {'generated_at_utc':datetime.now(timezone.utc).isoformat(),'ticker':payload,'research_request':ticket}
    except (MarketDataError,ValueError) as exc:
        raise HTTPException(503,str(exc)[:240]) from exc
    except Exception as exc:
        # Do not disclose credential-bearing provider URLs or stack traces.
        raise HTTPException(503,'Analysis failed; no market signal generated.') from exc
    finally: workers.release()

@app.get('/api/engine/{engine}')
def engine_analysis(engine:str,request:Request,symbol:str):
    throttle(request)
    if not public_analysis_enabled(): personal_access(request)
    if engine not in ('openbb','vectorbt'): raise HTTPException(422,'Use openbb or vectorbt')
    try: ticker=valid_symbol(symbol);calendar_name(ticker)
    except ValueError as exc: raise HTTPException(422,str(exc)) from None
    if not engine_workers.acquire(blocking=False): raise HTTPException(503,'Analyzer busy',headers={'Retry-After':'15'})
    try:
        from kratos.integrations import run_engine
        return run_engine(ticker,engine,pack(ticker,analyze(ticker)))
    except Exception: raise HTTPException(503,'Upstream research unavailable; no result invented') from None
    finally: engine_workers.release()

@app.get('/config.json')
def config():
    return {'api_url':'','same_origin_api':True,'refresh_minutes':5,'personal_access_required':not public_analysis_enabled() and bool(os.getenv('KRATOS_ACCESS_TOKEN')), 'private_research_available':not public_analysis_enabled()}

app.mount('/',StaticFiles(directory=Path(__file__).parent/'site',html=True),name='dashboard')
if __name__=='__main__':
    import uvicorn
    uvicorn.run(app,host=os.getenv('KRATOS_BIND','127.0.0.1'),port=int(os.getenv('PORT','7860')),proxy_headers=False)
