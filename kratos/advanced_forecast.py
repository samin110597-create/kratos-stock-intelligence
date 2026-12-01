"""Bounded, genuine Chronos-2 inference with retrospective trading gates.

The frozen 120M Amazon model is a challenger, not a promoted trading model.
Historical origins follow the public weights release. The evaluation policy was
chosen retrospectively; a research pass is NOT an untouched prospective result.
"""
from datetime import datetime, timezone
from functools import lru_cache
import hashlib
import math
import numpy as np
import pandas as pd
from .unified_forecast import design, fit_predict

VERSION = 'KRATOS-CHRONOS2-1.0'
MODEL_ID = 'amazon/chronos-2'
MODEL_REVISION = '29ec3766d36d6f73f0696f85560a422f50e8498c'
PACKAGE_VERSION = '2.3.2'
FIRST_ORIGIN = '2025-10-31'  # weights publicly released Oct 30, 2025
CONTEXT = 256
HORIZONS = (1, 5, 20)
QUANTILES = [.1,.5,.9]
COST = .002  # hypothetical round trip, 20 basis points
SIGNAL_THRESHOLD = .004  # fixed forecast log-return hurdle, not optimized

def daily_fingerprint(frame):
    return hashlib.sha256(frame[['Open','High','Low','Close']].to_csv(float_format='%.17g').encode()).hexdigest()

def valid_frame(frame):
    return (frame is not None and len(frame)>=CONTEXT and
            frame.index.is_monotonic_increasing and not frame.index.has_duplicates and
            np.isfinite(frame[['Open','High','Low','Close']].to_numpy(dtype=float)).all() and
            (frame[['Open','High','Low','Close']]>0).all().all() and
            (frame.High>=frame[['Open','Low','Close']].max(axis=1)).all() and
            (frame.Low<=frame[['Open','High','Close']].min(axis=1)).all())

def origins(frame,h):
    # End-aligned, nonoverlapping target intervals. Capped work per request.
    cap={1:64,5:48,20:24}[h]
    return sorted(i for i in range(len(frame)-1-h,CONTEXT-1,-h)
                  if str(frame.index[i].date())>=FIRST_ORIGIN)[-cap:]

def make_input(frame,i):
    # All features, including normalization, use only the prefix ending at i.
    chunk=frame.iloc[i-CONTEXT+1:i+1]
    close=np.log(chunk.Close.to_numpy(dtype=float))
    return {'target':(close-close[-1]).astype(np.float32),
            'past_covariates':{
                'log_high_low':np.log(chunk.High.to_numpy()/chunk.Low.to_numpy()).astype(np.float32),
                'log_close_open':np.log(chunk.Close.to_numpy()/chunk.Open.to_numpy()).astype(np.float32)}}

@lru_cache(maxsize=1)
def pipeline():
    from chronos import Chronos2Pipeline
    from importlib.metadata import version
    import torch
    if version('chronos-forecasting')!=PACKAGE_VERSION:
        raise RuntimeError('Unapproved Chronos package version')
    # CPU inference works alongside the existing ZeroGPU application without
    # consuming paid GPU time or loading the model on every ticker lookup.
    torch.set_num_threads(min(2,torch.get_num_threads()))
    return Chronos2Pipeline.from_pretrained(MODEL_ID,revision=MODEL_REVISION,
                                           device_map='cpu',use_safetensors=True)

def infer(inputs):
    # Each origin is an independent task; cross-learning across time origins
    # would leak later historical information into earlier predictions.
    q,_=pipeline().predict_quantiles(inputs,prediction_length=max(HORIZONS),
                quantile_levels=QUANTILES,batch_size=24,context_length=CONTEXT,
                cross_learning=False,limit_prediction_length=True)
    return [x.detach().cpu().numpy()[0] for x in q]

def validate_quantiles(q):
    q=np.asarray(q,dtype=float)
    if q.shape!=(20,3) or not np.isfinite(q).all() or (np.diff(q,axis=1)<-1e-7).any() or (np.abs(q)>5).any():
        raise ValueError('Invalid Chronos quantile output')
    return q

def interval_pad(rows):
    # Nonnegative split-conformal-style residual correction. No IID or
    # exchangeability guarantee for financial returns.
    misses=sorted(max(0.,r['lo']-r['actual'],r['actual']-r['hi']) for r in rows)
    rank=min(len(misses),math.ceil(.8*(len(misses)+1)))
    return float(misses[rank-1])

def performance(rows,pad):
    p=np.array([r['mid'] for r in rows]); actual=np.array([r['actual'] for r in rows])
    ridge=np.array([r['ridge'] for r in rows]); mean=np.array([r['mean'] for r in rows])
    lo=np.array([r['lo'] for r in rows])-pad; hi=np.array([r['hi'] for r in rows])+pad
    raw=np.array([r['next_open_return'] for r in rows])
    selected=p>SIGNAL_THRESHOLD
    trade=np.where(selected,raw-COST,0.)
    always=raw-COST
    eq=np.r_[1.,np.cumprod(1+trade)];dd=eq/np.maximum.accumulate(eq)-1
    mae=float(abs(p-actual).mean()); base=float(abs(actual).mean())
    mean_mae=float(abs(mean-actual).mean()); ridge_mae=float(abs(ridge-actual).mean())
    half=len(rows)//2
    stable=all(abs(p[a:b]-actual[a:b]).mean()<abs(actual[a:b]).mean() for a,b in ((0,half),(half,len(rows))))
    return {'mae_log_return':mae,'no_change_mae':base,'ridge_mae':ridge_mae,
        'historical_mean_mae':mean_mae,'mae_skill_vs_no_change':1-mae/base if base>1e-12 else None,
        'direction_accuracy':float((np.sign(p)==np.sign(actual)).mean()),
        'ridge_direction_accuracy':float((np.sign(ridge)==np.sign(actual)).mean()),
        'historical_mean_direction_accuracy':float((np.sign(mean)==np.sign(actual)).mean()),
        'interval_coverage':float(((actual>=lo)&(actual<=hi)).mean()),
        'mean_interval_width_log_return':float((hi-lo).mean()),
        'both_halves_beat_no_change':bool(stable),
        'selected_trades':int(selected.sum()),'net_mean_return_per_origin':float(trade.mean()),
        'always_long_net_mean_per_origin':float(always.mean()),'cash_mean_per_origin':0.,
        'net_mean_return_per_selected_trade':float(trade[selected].mean()) if selected.any() else None,
        'simulated_compound_return':float(eq[-1]-1),'simulated_max_drawdown':float(dd.min()),
        'assumed_round_trip_cost_bps':20,'fixed_forecast_hurdle_bps':40}

def assess(frame,h,rows,current):
    split=len(rows)//2; cal=rows[:split]; ev=rows[split:]
    out={'horizon_sessions':h,'status':'WITHHELD','calibration_samples':len(cal),
         'evaluation_samples':len(ev),'model_price':None,'model_return':None,'research_interval':None,
         'validation':{},'reasons':[]}
    if len(cal)<20 or len(ev)<20:
        out['reasons'].append('At least 20 nonoverlapping post-release origins required in each calibration/evaluation partition.')
        return out
    pad=interval_pad(cal)
    m=performance(ev,pad)
    m.update(first_evaluation_origin=str(frame.index[ev[0]['i']].date()),
             last_evaluation_origin=str(frame.index[ev[-1]['i']].date()),
             interval_calibration_pad_log_return=pad)
    out['validation']=m
    if m['mae_skill_vs_no_change'] is None or m['mae_skill_vs_no_change']<.005 or m['mae_log_return']>=min(m['ridge_mae'],m['historical_mean_mae']):
        out['reasons'].append('Median forecast did not beat no-change, ridge and historical-mean baselines.')
    if m['direction_accuracy']<=max(.5,m['ridge_direction_accuracy'],m['historical_mean_direction_accuracy']) or not m['both_halves_beat_no_change']:
        out['reasons'].append('Directional comparison or split stability gate failed.')
    if not .65<=m['interval_coverage']<=.95:
        out['reasons'].append('Empirical interval coverage gate failed.')
    if m['selected_trades']<8 or m['net_mean_return_per_origin']<=max(0.,m['always_long_net_mean_per_origin']):
        out['reasons'].append('Fixed next-open long/flat simulation did not beat cash and always-long after assumed costs, or too few trades.')
    if out['reasons']:return out
    ref=float(frame.Close.iloc[-1]);lo,mid,hi=current[h-1]
    out.update(status='RESEARCH_GATE_PASS',model_price=float(ref*np.exp(mid)),
               model_return=float(np.expm1(mid)),
               research_interval=[float(ref*np.exp(lo-pad)),float(ref*np.exp(hi+pad))])
    return out

def forecast(frame, *, predict=None):
    if not valid_frame(frame):
        return {'version':VERSION,'model_id':MODEL_ID,'status':'WITHHELD','inference_completed':False,
                'reason':'At least 256 valid completed OHLC bars required','horizons':[]}
    origin_map={h:origins(frame,h) for h in HORIZONS}
    last=len(frame)-1
    ids=sorted(set([last]+[i for v in origin_map.values() for i in v]))
    inputs=[make_input(frame,i) for i in ids]
    values=(predict or infer)(inputs)
    if len(values)!=len(ids):raise ValueError('Chronos output count mismatch')
    q={i:validate_quantiles(v) for i,v in zip(ids,values)}
    x,logp=design(frame)
    horizons=[]
    for h in HORIZONS:
        y=np.full(len(logp),np.nan);y[:-h]=logp[h:]-logp[:-h]
        rows=[]
        for i in origin_map[h]:
            b=fit_predict(x,y,i,h)
            if b is None:continue
            ridge,mean,_,last_train_target=b
            if last_train_target>i-h:raise ValueError('Ridge embargo violated')
            lo,mid,hi=q[i][h-1]
            rows.append({'i':i,'lo':float(lo),'mid':float(mid),'hi':float(hi),'actual':float(y[i]),
                         'ridge':ridge,'mean':mean,
                         'next_open_return':float(frame.Close.iloc[i+h]/frame.Open.iloc[i+1]-1)})
        horizons.append(assess(frame,h,rows,q[last]))
    return {'version':VERSION,'model_id':MODEL_ID,'model_revision':MODEL_REVISION,
            'package_version':PACKAGE_VERSION,'status':'RESEARCH_ONLY','inference_completed':True,
            'production_promoted':False,'reference_close':float(frame.Close.iloc[-1]),
            'asof_session':str(frame.index[-1].date()),'input_version':daily_fingerprint(frame),
            'context_bars':CONTEXT,'origin_cutoff':FIRST_ORIGIN,'inference_tasks':len(ids),
            'calculated_at_utc':datetime.now(timezone.utc).isoformat(),'horizons':horizons,
            'limitations':['Frozen 120M Chronos-2 on completed daily log-close with two past-only OHLC covariates.',
                'Post-public-release origins; revised vendor data and retrospectively specified gates are not an untouched live evaluation.',
                'Quantile intervals are calibrated with earlier residuals; no coverage guarantee.',
                'Fixed long/flat research enters next open and exits target close, 20 bps round trip; no borrow, fill, dividend or gap guarantees.',
                'No trade signal, position size, production promotion or contribution from unvalidated options/news/fundamentals.']}
