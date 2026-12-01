"""Account-authorized, read-only data adapters. Never public or persisted.

Tradier production brokerage market data may be real-time; account entitlement
is not independently verified by API success. The sandbox is delayed.
Alpaca IEX is single-exchange, not consolidated SIP. No paid plan is selected.
"""
import os
import re
from datetime import datetime, timezone
from math import isfinite
import httpx
from .options_research import exposure_book, fetch_free_options
from .data import valid_symbol

def _symbol(raw):
    s=valid_symbol(raw)
    if not re.fullmatch(r'[A-Z][A-Z0-9]{0,14}',s):
        raise ValueError('Private account adapter currently supports standard US stock/ETF symbols only.')
    return s

def _number(x):
    n=float(x)
    if not isfinite(n) or n<=0:raise ValueError('Invalid positive price')
    return n

def _stamp(x):
    n=float(x)
    if n>1e12:n/=1000
    t=datetime.fromtimestamp(n,timezone.utc)
    if t>datetime.now(timezone.utc):raise ValueError('Future trade timestamp')
    return t

def _tradier(path,params):
    token=os.getenv('TRADIER_ACCESS_TOKEN','')
    if not token:raise ValueError('Tradier account token is not configured')
    mode=os.getenv('TRADIER_DATA_MODE','sandbox')
    if mode not in ('sandbox','brokerage'):raise ValueError('Invalid Tradier data mode')
    base='https://api.tradier.com/v1/markets/' if mode=='brokerage' else 'https://sandbox.tradier.com/v1/markets/'
    with httpx.Client(timeout=15,follow_redirects=False) as c:
        r=c.get(base+path,params=params,headers={'Authorization':'Bearer '+token,'Accept':'application/json'})
        if r.status_code!=200:raise ValueError('Tradier data request failed: HTTP '+str(r.status_code))
        return r.json()

def tradier_quote(raw):
    s=_symbol(raw)
    q=_tradier('quotes',{'symbols':s}).get('quotes',{}).get('quote')
    if not isinstance(q,dict) or q.get('symbol')!=s:raise ValueError('Tradier quote identity unavailable')
    t=_stamp(q.get('trade_date')); age=(datetime.now(timezone.utc)-t).total_seconds()
    return {'ticker':s,'price':_number(q.get('last')),'event_at_utc':t.isoformat(),'age_seconds':age,
        'provider':'Tradier brokerage' if os.getenv('TRADIER_DATA_MODE')=='brokerage' else 'Tradier sandbox',
        'feed_scope':'US consolidated brokerage feed per vendor documentation; entitlement unverified' if os.getenv('TRADIER_DATA_MODE')=='brokerage' else '15-minute delayed sandbox',
        'recent_trade':age<=60,'guaranteed_realtime':False,'currency':'USD'}

def alpaca_quote(raw):
    s=_symbol(raw)
    k=os.getenv('APCA_API_KEY_ID',''); secret=os.getenv('APCA_API_SECRET_KEY','')
    if not k or not secret:raise ValueError('Alpaca account keys are not configured')
    with httpx.Client(timeout=15,follow_redirects=False) as c:
        r=c.get('https://data.alpaca.markets/v2/stocks/'+s+'/trades/latest',params={'feed':'iex'},headers={'APCA-API-KEY-ID':k,'APCA-API-SECRET-KEY':secret})
        if r.status_code!=200:raise ValueError('Alpaca data request failed: HTTP '+str(r.status_code))
        q=r.json()
    if q.get('symbol')!=s:raise ValueError('Alpaca quote identity unavailable')
    trade=q['trade']; t=datetime.fromisoformat(trade['t'].replace('Z','+00:00'))
    age=(datetime.now(timezone.utc)-t).total_seconds()
    if age<0:raise ValueError('Future trade timestamp')
    return {'ticker':s,'price':_number(trade['p']),'event_at_utc':t.isoformat(),'age_seconds':age,
        'provider':'Alpaca IEX','feed_scope':'Single exchange, not consolidated SIP','recent_trade':age<=60,'guaranteed_realtime':False,'currency':'USD'}

def account_quotes(raw):
    s=_symbol(raw); observations=[]; failures=[]
    for name,fn,configured in [('Tradier',tradier_quote,os.getenv('TRADIER_ACCESS_TOKEN')),('Alpaca IEX',alpaca_quote,os.getenv('APCA_API_KEY_ID') and os.getenv('APCA_API_SECRET_KEY'))]:
        if not configured:continue
        try:observations.append(fn(s))
        except Exception:failures.append(name+' unavailable')
    return {'ticker':s,'observations':observations,'failures':failures,'note':'Independent account observations only. Never substituted into the daily model; compare timestamps and venue scope.'}

def options(raw,source='yahoo',expiries_limit=3):
    s=_symbol(raw)
    if source=='yahoo':return fetch_free_options(s,expiries_limit=expiries_limit)
    if source!='tradier':raise ValueError('Unsupported options provider')
    q=tradier_quote(s); now=datetime.now(timezone.utc)
    dates=_tradier('options/expirations',{'symbol':s}).get('expirations',{}).get('date',[])
    if isinstance(dates,str):dates=[dates]
    choices=sorted(set(d for d in dates if re.fullmatch(r'\d{4}-\d{2}-\d{2}',d) and d>=now.date().isoformat()))[:expiries_limit]
    if not choices:raise ValueError('No listed expirations')
    rows=[]
    for e in choices:
        chain=_tradier('options/chains',{'symbol':s,'expiration':e,'greeks':'true'}).get('options') or {}
        contracts=chain.get('option') or []
        if isinstance(contracts,dict):contracts=[contracts]
        for r in contracts:
            if r.get('underlying')!=s or r.get('expiration_date')!=e or r.get('contract_size')!=100:continue
            g=r.get('greeks') or {}
            try:t=_stamp(r.get('trade_date')).isoformat()
            except Exception:t=None
            rows.append({'expiry':e,'type':r.get('option_type'),'strike':r.get('strike'),'open_interest':r.get('open_interest'),
                'iv':g.get('mid_iv'),'multiplier':100,'bid':r.get('bid'),'ask':r.get('ask'),'last_trade_at_utc':t})
    book=exposure_book(q['price'],rows,asof=now)
    if not book['valid_contracts']:raise ValueError('No usable options contracts with OI and IV')
    book.update(ticker=s,provider=q['provider'],underlying_is_last_daily_close=False,underlying_quote=q,
        option_chain_retrieved_at_utc=datetime.now(timezone.utc).isoformat(),requested_expiries=choices,
        expiry_coverage=len(book['coverage_expiries']),license_note='Personal account use only; no public feed or redistribution rights inferred. OI update timestamps unverified.')
    return book
