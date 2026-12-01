"""One causal multi-horizon research model. No production edge or trade claim.

Fixed feature specification; expanding training with a horizon embargo; disjoint
calibration and evaluation origins. Uses completed daily bars, never current
fundamentals, options or future information. Revised history is not point-in-time.
"""
import numpy as np
import pandas as pd

VERSION = "KRATOS-UNIFIED-1.0"
HORIZONS = (1, 5, 20)

def design(frame):
    close = frame.Close.astype(float)
    logp = np.log(close)
    r = logp.diff()
    x = pd.DataFrame({
        'return_1': r, 'return_5': logp.diff(5), 'return_20': logp.diff(20),
        'return_60': logp.diff(60), 'vol_20': r.rolling(20).std(),
        'vol_60': r.rolling(60).std(),
        'ema20_distance': np.log(close/close.ewm(span=20,adjust=False).mean()),
        'ema50_distance': np.log(close/close.ewm(span=50,adjust=False).mean()),
        'range_position': (close-frame.Low.rolling(20).min()) /
                          (frame.High.rolling(20).max()-frame.Low.rolling(20).min()).replace(0,np.nan),
        'range_10': np.log(frame.High/frame.Low).rolling(10).mean()
    })
    return x.to_numpy(dtype=float),logp.to_numpy()

def fit_predict(x,y,i,h,min_train=180):
    j=np.arange(len(y))
    mask=(j+2*h<=i)&np.isfinite(x).all(axis=1)&np.isfinite(y)
    if mask.sum()<min_train or not np.isfinite(x[i]).all(): return None
    xx=x[mask]; yy=y[mask]
    center=xx.mean(axis=0);scale=xx.std(axis=0);scale[scale<1e-12]=1
    a=np.column_stack([np.ones(len(xx)),(xx-center)/scale])
    penalty=np.eye(a.shape[1])*10.;penalty[0,0]=0
    coef=np.linalg.solve(a.T@a+penalty,a.T@yy)
    p=float(np.r_[1,(x[i]-center)/scale]@coef)
    p=float(np.clip(p,*np.quantile(yy,[.01,.99])))
    return p,float(yy.mean()),int(mask.sum()),int(j[mask][-1]+h)

def horizon_report(frame,x,logp,h):
    n=len(logp); y=np.full(n,np.nan);y[:-h]=logp[h:]-logp[:-h]
    rows=[]
    # Non-overlapping targets. Final 45% of these origins are reserved for evaluation.
    for i in range(60+180+2*h,n-h,h):
        f=fit_predict(x,y,i,h)
        if f is not None:
            p,b,count,last=f
            rows.append((i,p,b,float(y[i]),last))
    split=int(len(rows)*.55)
    calibration=rows[:split]; evaluation=rows[split:]
    # Freeze residual interval before the first evaluation origin. All calibration labels
    # have already resolved (origins are h apart); no evaluation outcomes tune it.
    residual=np.array([a-p for _,p,_,a,_ in calibration])
    result={'horizon_sessions':h,'status':'WITHHELD','calibration_samples':len(calibration),
            'evaluation_samples':len(evaluation),'model_return':None,'model_price':None,
            'research_interval':None,'validation':{},'reasons':[]}
    if len(calibration)<20 or len(evaluation)<20:
        result['reasons'].append('Insufficient non-overlapping calibration/evaluation samples (minimum 20 each).')
        return result
    low,high=np.quantile(residual,[.1,.9])
    p=np.array([r[1] for r in evaluation]); b=np.array([r[2] for r in evaluation]); a=np.array([r[3] for r in evaluation])
    mae=float(np.mean(abs(p-a))); base=float(np.mean(abs(a))); mean_mae=float(np.mean(abs(b-a)))
    skill=1-mae/base if base>1e-12 else None
    direction=float(np.mean(np.sign(p)==np.sign(a)))
    coverage=float(np.mean((a>=p+low)&(a<=p+high)))
    half=len(a)//2
    stable=all(np.mean(abs(pp-aa))<np.mean(abs(aa)) for pp,aa in ((p[:half],a[:half]),(p[half:],a[half:])))
    result['validation']={'mae_log_return':mae,'no_change_mae':base,'historical_mean_mae':mean_mae,
        'mae_skill_vs_no_change':skill,'direction_accuracy':direction,'empirical_80pct_interval_coverage':coverage,
        'both_evaluation_halves_beat_no_change':bool(stable),'first_evaluation_origin':str(frame.index[evaluation[0][0]].date()),
        'last_evaluation_origin':str(frame.index[evaluation[-1][0]].date())}
    if skill is None or skill<.005 or mae>=mean_mae:result['reasons'].append('Did not beat both no-change and expanding historical mean baselines.')
    if direction<=.5 or not stable:result['reasons'].append('Direction or split stability gate failed.')
    if not .65<=coverage<=.95:result['reasons'].append('Empirical interval coverage gate failed.')
    fit=fit_predict(x,y,n-1,h)
    if fit is None:result['reasons'].append('Current completed-bar features unavailable.')
    if result['reasons']:return result
    pred,_,_,_=fit;price=float(np.exp(logp[-1]))
    result.update(status='RESEARCH_GATE_PASS',model_return=float(np.expm1(pred)),model_price=float(price*np.exp(pred)),
                  research_interval=[float(price*np.exp(pred+low)),float(price*np.exp(pred+high))])
    return result

def forecast(frame):
    if frame is None or len(frame)<260:
        return {'version':VERSION,'status':'WITHHELD','reason':'Insufficient completed daily history','horizons':[]}
    needed=['Close','High','Low']
    if not frame.index.is_monotonic_increasing or frame.index.has_duplicates or not np.isfinite(frame[needed].to_numpy(dtype=float)).all() or (frame[needed]<=0).any().any():
        return {'version':VERSION,'status':'WITHHELD','reason':'Invalid daily prices or timestamps','horizons':[]}
    x,logp=design(frame)
    return {'version':VERSION,'status':'RESEARCH_ONLY','asof_session':str(frame.index[-1].date()),'reference_close':float(frame.Close.iloc[-1]),
            'horizons':[horizon_report(frame,x,logp,h) for h in HORIZONS],
            'production_promoted':False,'options_weight':0,'fundamentals_weight':0,'news_weight':0,'external_model_weight':0,
            'limitations':['Fixed ridge model on causal daily price features; revised single-symbol history.',
             'A research gate pass is not independent prospective validation or a profitable edge.',
             'Intervals are empirical historical residual bands, not guaranteed probabilities.',
             'Options, fundamentals, catalysts and separate model tests are context only until synchronized point-in-time ablation supports integration.',
             'Intraday prices are not used as completed daily inputs.']}
