"""Current-session, long-only setup scanner. Ranking is a rule score, not odds.

Completed daily bars define conditional levels. Current completed one-minute
bars locate price and reject invalidated plans. No stale quotes, invented
targets, API credentials, public archive, or automatic orders.
"""
from datetime import datetime, timezone
import re
import math
import numpy as np
import pandas as pd
from .calendar import calendar_name, schedule, session_state, closed_bars, bar_bounds, ET
from .data import tidy, valid_symbol
from .technicals import indicators
from .price_plan import swing_levels

VERSION='KRATOS-SCAN-1.0'
SOURCE='Yahoo Finance via yfinance (unofficial; exchange entitlement unverified)'
CORE=tuple("""NVDA MRVL LITE MU SNDK AVGO AMAT CIFR IREN DRAM QQQ SPY COHR NBIS ANET BE WDC ALAB VRT LRCX INTC SKHY HOOD COIN QCOM META GOOGL GOOG MSFT IBM APP AMZN ASML TSLA CRWV NOW ORCL AEHR CRDO GEV""".split())
# These recent US listings have less than 200 sessions of available history.
SHORT_HISTORY={'DRAM','SKHY'}
US=tuple(dict.fromkeys("""AAPL MSFT NVDA AMZN GOOG META AVGO TSLA AMD MU AMAT LRCX KLAC ASML
 ARM INTC TSM QCOM MRVL ON MPWR ADI TXN MCHP ANET SMCI DELL HPE VRT PLTR APP
 CRWD PANW ZS NET DDOG SNOW MDB NOW CRM ORCL SHOP UBER ABNB DASH RBLX HOOD COIN
 MSTR IREN CIFR NBIS CRWV RKLB ASTS HIMS SOFI AFRM UPST RDDT TEM PATH OKLO
 CEG VST NRG ETN GEV FSLR ENPH NEE XOM CVX COP OXY SLB FCX NEM
 JPM BAC GS MS WFC C V MA AXP SCHW BRK-B UNH LLY NVO ABBV MRK ISRG
 CAT DE GE RTX LMT BA COST WMT TGT HD LOW NFLX DIS SPOT PINS TTD DKNG""".split()))
CA=tuple("""RY.TO TD.TO BMO.TO BNS.TO CM.TO NA.TO SHOP.TO CSU.TO WCN.TO CNR.TO CP.TO
 CNQ.TO SU.TO CVE.TO TOU.TO ENB.TO TRP.TO IMO.TO AEM.TO ABX.TO WPM.TO
 FNV.TO K.TO LUN.TO FM.TO TECK-B.TO DOL.TO ATD.TO L.TO GIB-A.TO
 BAM.TO BN.TO TRI.TO MFC.TO SLF.TO WELL.TO HUT.TO CCO.TO""".split())
UNIVERSES={'us':US,'canada':CA,'core':()}

def history_minimum(symbol):
    return 65 if symbol in SHORT_HISTORY else 200
BENCHMARK={'NYSE':'SPY','TSX':'XIU.TO'}
MAX_AGE_SECONDS=300
COST=.002
MIN_RR=2.
FIELDS=['Open','High','Low','Close','Volume']

def universe(scope,custom=''):
    if scope in UNIVERSES:return tuple(dict.fromkeys((*CORE,*UNIVERSES[scope])))
    if scope!='custom':raise ValueError('Select US, core, Canada or custom')
    if len(custom)>700:raise ValueError('Custom symbol list too long')
    names=tuple(dict.fromkeys(valid_symbol(t) for t in re.split(r'[,\s]+',custom.strip()) if t))
    if not 1<=len(names)<=50:raise ValueError('Enter 1–50 custom US or TSX tickers')
    for t in names:
        if t.startswith('^') or t.endswith('.V'):raise ValueError('Use US or TSX stock/ETF symbols')
        calendar_name(t)
    return tuple(dict.fromkeys((*CORE,*names)))

def get_batch(symbols,period,interval):
    import yfinance as yf
    if not symbols:return {}
    raw=yf.download(list(symbols),period=period,interval=interval,group_by='ticker',
                    auto_adjust=False,actions=False,prepost=False,threads=6,
                    timeout=12,progress=False,multi_level_index=True)
    out={}
    for s in symbols:
        try:
            block=raw[s] if isinstance(raw.columns,pd.MultiIndex) else raw if len(symbols)==1 else None
            if block is None:continue
            block=block.dropna(subset=FIELDS[:4],how='all')
            frame=tidy(block)
            if not frame.empty:out[s]=frame
        except (KeyError,ValueError,TypeError,RuntimeError,AttributeError):continue
    return out

def date_label(stamp):
    stamp=pd.Timestamp(stamp)
    return stamp.tz_convert(ET).date() if stamp.tzinfo else stamp.date()

def daily_frame(raw,symbol,now):
    f=closed_bars(tidy(raw),'1d',now,symbol)
    if len(f)<history_minimum(symbol):raise ValueError('Insufficient completed history')
    today=pd.Timestamp(now).tz_convert(ET).date()
    sched=schedule(symbol,today-pd.Timedelta(days=10),today)
    done=sched[sched.market_close<=pd.Timestamp(now)]
    if done.empty or date_label(f.index[-1])!=done.index[-1].date():raise ValueError('Missing current completed daily candle')
    start=date_label(f.index[-60]);end=date_label(f.index[-1])
    days=schedule(symbol,start,end).index.date
    if set(days)!=set(date_label(t) for t in f.index[-60:]):raise ValueError('Incomplete recent daily history')
    if not f.Volume.tail(21).notna().all():raise ValueError('Missing volume')
    return f

def candidate(frame,benchmark,minimum_history=200):
    """One deterministic conditional plan; return None when requirements fail."""
    if len(frame)<minimum_history or len(benchmark)<21:return None
    if date_label(frame.index[-1])!=date_label(benchmark.index[-1]):return None
    d=indicators(frame);z=d.iloc[-1];c=float(z.Close);a=float(z.ATR14)
    if not math.isfinite(a) or a<=0 or c<5 or a/c>.15:return None
    dv=float((frame.Close*frame.Volume).iloc[-21:-1].mean());vr=float(z.VOL_RATIO)
    if not math.isfinite(dv) or not math.isfinite(vr) or dv<10_000_000:return None
    if not(c>z.EMA50 and z.EMA20>z.EMA50 and z.EMA50>d.EMA50.iloc[-6]):return None
    mom=float(c/frame.Close.iloc[-21]-1)
    relative=mom-float(benchmark.Close.iloc[-1]/benchmark.Close.iloc[-21]-1)
    if relative<0 or mom<=0:return None
    prior_high=float(frame.High.iloc[-21:-1].max())
    previous_high=float(frame.High.iloc[-22:-2].max())
    ten_high=float(frame.High.tail(10).max())
    # Fixed order: confirmed breakout/retest, EMA pullback, then tight base trigger.
    if c>prior_high and c>z.Open and vr>=1.2:
        setup='Breakout retest';lo=max(prior_high,c-.25*a);hi=c+.15*a
        stop=min(float(z.Low),prior_high)-.15*a
    elif frame.Close.iloc[-2]>previous_high and z.Low<=previous_high+.25*a and c>previous_high and c>z.Open and vr>=.8:
        setup='Retest hold';lo=max(previous_high,c-.25*a);hi=c+.15*a
        stop=min(float(z.Low),previous_high)-.15*a
    elif z.Low<=z.EMA20+.35*a and c>z.EMA20 and c>z.Open and c-z.EMA20<=1.1*a and vr>=.8:
        setup='EMA20 pullback';lo=max(float(z.EMA20),c-.3*a);hi=c+.1*a
        stop=min(float(frame.Low.tail(5).min()),float(z.EMA20))-.15*a
    elif ten_high-c<=.6*a and (ten_high-float(frame.Low.tail(10).min()))<=3.5*a and vr>=.6:
        setup='Tight-base breakout';lo=ten_high+.03*a;hi=ten_high+.25*a
        stop=float(frame.Low.tail(5).min())-.15*a
    else:return None
    risk=hi-stop;cost=COST*hi
    if not 0<stop<lo<=hi or risk/hi>.09 or risk<.2*a:return None
    # Use the first observed overhead pivot/range edge. If none exists, label
    # risk-multiple targets as projections, not observed resistance.
    pivots=swing_levels(frame.tail(252))
    levels=[v['price'] for v in pivots if v['kind']=='swing high' and v['price']>hi]
    levels += [float(frame.High.iloc[-n:-1].max()) for n in (21,61,126) if float(frame.High.iloc[-n:-1].max())>hi]
    overhead=sorted(set(levels))
    # Target 1 must offer 2R net at the most expensive allowed entry.
    min_target=hi+2*(risk+cost)+cost
    if overhead and overhead[0]<min_target:return None
    t1=overhead[0] if overhead else min_target
    t2=next((v for v in overhead[1:] if v>=t1+.5*risk),None)
    rr=(t1-hi-cost)/(risk+cost)
    if rr<MIN_RR-1e-8:return None
    # Round conservatively before recomputing the published risk/reward.
    lo=math.ceil(lo*100)/100;hi=math.floor(hi*100)/100
    stop=math.floor(stop*100)/100
    t1=math.floor(t1*100)/100 if overhead else math.ceil((hi+2*(hi-stop+COST*hi)+COST*hi)*100)/100
    t2=math.floor(t2*100)/100 if t2 is not None else None
    if not 0<stop<lo<=hi<t1:return None
    rr=(t1-hi-COST*hi)/(hi-stop+COST*hi)
    if rr<MIN_RR-1e-8:return None
    score=40+min(25,max(0,relative)*100)+min(15,max(0,vr)*5)+min(20,max(0,rr-2)*8)
    return {'setup':setup,'entry_low':lo,'entry_high':hi,'stop':stop,'target1':t1,
            'target2':t2,'target_type':'Observed resistance' if overhead else '2R risk projection (not resistance)',
            'rr':round(rr,2),'risk_pct':round((hi-stop)/hi*100,2),'relative_strength_20d':relative,
            'relative_volume':vr,'dollar_volume_20d':dv,'atr':a,'score':round(score,2),
            'daily_session':str(date_label(frame.index[-1])),'daily_history_bars':len(frame),
            'short_history':len(frame)<200}

def recent_session(raw,symbol,now):
    state=session_state(symbol,now)
    if not state['market_open']:return None,'market_closed'
    frame=closed_bars(tidy(raw),'1min',now,symbol)
    if frame.empty:return None,'stale_or_missing'
    start=pd.Timestamp(state['open_utc']);end=pd.Timestamp(state['close_utc'])
    frame=frame.loc[(frame.index>=start)&(frame.index<end)]
    if frame.empty:return None,'stale_or_missing'
    # Reject partial session data that could conceal a prior stop/target breach.
    if frame.index[0]-start>pd.Timedelta(minutes=2) or any(frame.index.to_series().diff().dropna()>pd.Timedelta(minutes=5)):
        return None,'incomplete_intraday'
    bounds=bar_bounds(frame.index[-1:],symbol,'1min')
    if not bounds or bounds[0] is None:return None,'stale_or_missing'
    closed=bounds[0][1];age=(pd.Timestamp(now)-closed).total_seconds()
    if not 0<=age<=MAX_AGE_SECONDS:return None,'stale_or_missing'
    return (frame,closed,age,state),None

def locate(plan,raw,symbol,now):
    observed,reason=recent_session(raw,symbol,now)
    if observed is None:return None,reason
    frame,closed,age,state=observed
    p=float(frame.Close.iloc[-1]);lo=plan['entry_low'];hi=plan['entry_high']
    if float(frame.Low.min())<=plan['stop'] or float(frame.High.max())>=plan['target1']:
        return None,'invalidated_or_target_touched'
    if p>hi:return None,'above_entry'
    if p<lo and lo-p>min(plan['atr'],.03*lo):return None,'too_far'
    return {**plan,'ticker':symbol,'price':p,'bar_closed_at_utc':closed.isoformat(),
            'market_close_utc':state['close_utc'],'quote_age_seconds':round(age,1),
            'status':'IN_ENTRY_ZONE' if lo<=p<=hi else 'WAIT_FOR_TRIGGER',
            'currency':'CAD' if symbol.endswith('.TO') else 'USD',
            'distance_to_entry_pct':round(max(0,(lo-p)/p*100),2)},None

def scan(scope='us',custom='',*,download=None,clock=None):
    symbols=universe(scope,custom);get=download or get_batch;clock=clock or (lambda:datetime.now(timezone.utc))
    started=clock()
    markets={calendar_name(s):session_state(s,started) for s in symbols}
    active=[s for s in symbols if markets[calendar_name(s)]['market_open']]
    result={'version':VERSION,'source':SOURCE,'scope':scope,'requested_count':len(symbols),
            'open_count':len(active),'daily_checked':0,'daily_unavailable':0,'daily_candidates':0,
            'intraday_checked':0,'excluded':{},'rows':[],'qualified_count':0,
            'market_states':{k:v['state'] for k,v in markets.items()},'max_quote_age_seconds':MAX_AGE_SECONDS,
            'started_at_utc':started.isoformat(),'completed_at_utc':started.isoformat(),
            'status':'MARKET_CLOSED','guaranteed_realtime':False,'production_promoted':False,
            'requested_symbols':list(symbols),'core_watchlist':list(CORE),
            'core_coverage':{s:{'status':'MARKET_CLOSED' if s not in active else 'NOT_CHECKED',
                 'minimum_history_bars':history_minimum(s)} for s in CORE}}
    if not active:return result
    benchmarks=tuple(dict.fromkeys(BENCHMARK[calendar_name(s)] for s in active))
    raw=get(tuple(dict.fromkeys([*active,*benchmarks])),'1y','1d')
    now=clock();daily={};plans={};daily_errors={}
    for s in dict.fromkeys([*active,*benchmarks]):
        try:daily[s]=daily_frame(raw.get(s),s,now)
        except (ValueError,TypeError,RuntimeError,AttributeError,KeyError) as exc:
            daily_errors[s]='Insufficient completed history' if str(exc)=='Insufficient completed history' else 'Daily data missing or incomplete'
    for s in active:
        b=BENCHMARK[calendar_name(s)]
        if s not in daily or b not in daily:
            result['daily_unavailable']+=1
            if s in CORE:result['core_coverage'][s].update(status='DAILY_UNAVAILABLE',reason=daily_errors.get(s,'Benchmark unavailable'))
            continue
        result['daily_checked']+=1
        p=candidate(daily[s],daily[b],history_minimum(s))
        if p is not None:plans[s]=p
        if s in CORE:result['core_coverage'][s].update(status='DAILY_CANDIDATE' if p else 'NO_DAILY_SETUP',daily_history_bars=len(daily[s]),daily_session=str(date_label(daily[s].index[-1])))
    result['daily_candidates']=len(plans)
    # A real current benchmark probe makes data availability explicit even if
    # no stock passes the daily setup rules.
    # Always check current minute observations for every open core ticker,
    # even when its completed-daily filters failed. Only qualifying plans rank.
    minute=get(tuple(dict.fromkeys([*(s for s in CORE if s in active),*plans,*benchmarks])),'1d','1m')
    now=clock();result['completed_at_utc']=now.isoformat();rows=[]
    result['intraday_source_observations']=len(minute)
    fresh_benchmarks=[]
    for b in benchmarks:
        try:
            if recent_session(minute.get(b),b,now)[0] is not None:fresh_benchmarks.append(b)
        except (ValueError,TypeError,RuntimeError,AttributeError,KeyError):pass
    result['fresh_benchmarks']=fresh_benchmarks
    for s in CORE:
        if s not in active:continue
        audit=result['core_coverage'][s]
        try:observation,reason=recent_session(minute.get(s),s,now)
        except (ValueError,TypeError,RuntimeError,AttributeError,KeyError):observation,reason=None,'stale_or_missing'
        if observation is None:
            audit.update(intraday_status=reason or 'stale_or_missing')
        else:
            frame,closed,age,state=observation
            audit.update(intraday_status='RECENT_MINUTE',bar_closed_at_utc=closed.isoformat(),market_close_utc=state['close_utc'],quote_age_seconds=round(age,1),price=float(frame.Close.iloc[-1]))
    for s,p in plans.items():
        try:r,reason=locate(p,minute.get(s),s,now)
        except (ValueError,TypeError,RuntimeError,AttributeError,KeyError):r,reason=None,'stale_or_missing'
        result['intraday_checked']+=1
        if r is not None:rows.append(r)
        else:result['excluded'][reason]=result['excluded'].get(reason,0)+1
        if s in CORE:result['core_coverage'][s].update(status=r['status'] if r else 'INTRADAY_EXCLUDED',reason=reason)
    rows.sort(key=lambda r:(r['status']!='IN_ENTRY_ZONE',-r['score'],r['distance_to_entry_pct'],r['ticker']))
    result['qualified_count']=len(rows);result['rows']=rows[:20]
    top={r['ticker'] for r in result['rows']}
    for s in CORE:result['core_coverage'][s]['in_top20']=s in top
    result['status']='COMPLETE' if result['daily_checked'] and (fresh_benchmarks or rows) else 'DATA_UNAVAILABLE'
    return result
