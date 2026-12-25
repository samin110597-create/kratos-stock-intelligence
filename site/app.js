const backgroundEngines=['qlib','tradingagents','lean'];
'use strict';
const state={feed:{tickers:{}},ticker:null,selectedTicker:null,liveTickers:{},busy:false,lastAttempt:0,tab:'overview',tf:'1D',bars:60,overlay:true,config:{},research:null,frameworks:null,archives:{},engines:{},tickets:{},enginePending:{},paths:{},privateOptions:{},privateQuotes:{},privateError:{},privatePending:{},advanced:{},advancedPending:{},advancedError:{},scanner:{scope:'us',custom:'',pending:false,result:null,error:'',auto:false,lastAttempt:0,planTicker:null,riskBudget:'',cashBudget:''},request:0};
const el=id=>document.getElementById(id),esc=v=>String(v??'—').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num=v=>typeof v==='number'&&Number.isFinite(v);
const val=(v,d=2)=>num(v)?v.toLocaleString('en-CA',{maximumFractionDigits:d}):'Unavailable';
function money(v,c){if(!num(v))return 'Unavailable';return c==='CAD'||c==='USD'?new Intl.NumberFormat('en-CA',{style:'currency',currency:c,maximumFractionDigits:2}).format(v):val(v)+' (currency unverified)'}
function when(iso){if(!iso)return 'Unavailable';let d=new Date(iso);return isNaN(d)?'Invalid timestamp':new Intl.DateTimeFormat('en-CA',{timeZone:'America/Toronto',year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'}).format(d)}
const line=(a,b)=>'<div class="statline"><span class="name">'+esc(a)+'</span><span class="num">'+esc(b)+'</span></div>';
const card=(t,c)=>'<article class="card"><h2>'+esc(t)+'</h2>'+c+'</article>';
const badge=s=>'<span class="badge '+(s==='UP'?'up':s==='DOWN'||s==='AVOID'?'down':'wait')+'">'+esc(s)+'</span>';
const stat=(label,value,hint)=>'<div class="kpi"><div class="label">'+esc(label)+'</div><div class="value">'+esc(value)+'</div><div class="hint">'+esc(hint)+'</div></div>';
function freshness(x,now=Date.now()){
 const stamp=Date.parse(x.minute_bar_utc),age=Number.isFinite(stamp)?(now-stamp)/60000:null;
 const day=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Toronto',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
 const sessions=x.session_schedule||[];const row=sessions.find(z=>z.date===day);
 const coverage=sessions.length>0&&day>=sessions[0].date&&day<=sessions[sessions.length-1].date;
 const open=!!(row&&now>=Date.parse(row.open_utc)&&now<Date.parse(row.close_utc));
 const live=!!(open&&age!==null&&age>=0&&age<=15&&!x.refresh_failed&&x.analysis_version==='rules-v2.0.0');
 return {age,open,live,status:!coverage?'SESSION UNVERIFIED — no live signal':!open?'MARKET CLOSED — research only':live?'RECENT MINUTE BAR — entitlement unverified':'STALE DATA — NO VALIDATED LIVE TRADE SIGNAL'};
}
function classification(x){return (x.technical_plan||x.decision)?.classification==='AVOID'?'AVOID':'WAIT'}
function tickerButtons(){const symbols=[...new Set([...Object.keys(state.feed.tickers).filter(k=>!state.feed.tickers[k].error),...Object.keys(state.liveTickers)])];el('tickers').innerHTML=symbols.map(s=>'<option value="'+esc(s)+'"></option>').join('');el('chips').innerHTML=symbols.map(s=>'<button class="chip" data-symbol="'+esc(s)+'">'+esc(s)+'</button>').join('');document.querySelectorAll('[data-symbol]').forEach(b=>b.onclick=()=>selectTicker(b.dataset.symbol,!el('archive-mode').checked,!el('archive-mode').checked));}
function notify(message,bad=false){el('status').className='notice '+(bad?'warn':'');el('status').textContent=message;}
async function fetchJSON(url,timeout=180000){const c=new AbortController();const timer=setTimeout(()=>c.abort(),timeout);try{const r=await fetch(url,{cache:'no-store',signal:c.signal,headers:url.includes('/api/')&&(state.config.personal_access_required||url.includes('/api/private/')||url.includes('/api/paths'))&&el('access-token')?.value?{Authorization:'Bearer '+el('access-token').value}:{}});let data;try{data=await r.json()}catch{const e=Error('Backend returned a non-JSON response (HTTP '+r.status+')');e.status=r.ok?503:r.status;throw e}if(!r.ok){const missing=Object.entries(data.timeframe_status||{}).filter(([,v])=>v.freshness!=='LATEST_COMPLETED').map(([tf])=>tf);const e=Error((typeof data.detail==='string'?data.detail:'HTTP '+r.status)+(missing.length?' Missing current candles: '+missing.join(', '):''));e.status=r.status;throw e}return data}finally{clearTimeout(timer)}}
async function analyzeWithRetry(t,id,background=false){
 for(let attempt=0;attempt<3;attempt++){
  try{return await fetchJSON(apiBase()+'/api/analyze?symbol='+encodeURIComponent(t)+'&require_fresh=true'+(background?'&request_research=true':''),90000)}
  catch(e){if(id!==state.request||attempt===2||(![undefined,502,503,504].includes(e.status)&&!(e.status===409&&attempt===0)))throw e;
   notify('Current data not ready. Retrying '+t+' ('+(attempt+1)+'/2)…');
   await new Promise(r=>setTimeout(r,e.status===409?10000:3000*(attempt+1)));if(id!==state.request)throw Error('Ticker changed; old request discarded');}
 }
}
function apiBase(){return state.config.same_origin_api?'':state.config.api_url?.replace(/\/$/,'')}
async function selectTicker(raw,fetchNew=true,background=false,refreshOnly=false){
 let t=String(raw||'').trim().toUpperCase();if(t.startsWith('TSX:'))t=t.slice(4)+'.TO';t=t.replace(/^(NYSE|NASDAQ):/,'');
 if(!/^[A-Z0-9^][A-Z0-9.^=_-]{0,19}$/.test(t)){notify('Enter a valid US or Canadian symbol, such as NVDA or RY.TO.',true);return}
 if(state.tab==='scanner')state.tab='overview';syncPrivateAccess();
 const id=++state.request;state.selectedTicker=t;el('ticker').value=t;
 try{sessionStorage.setItem('kratos-selected-research',t)}catch{}
 const archive=!!el('archive-mode')?.checked,enabled=state.config.same_origin_api||!!state.config.api_url;
 state.busy=false;el('analyze').disabled=false;el('analyze').textContent='Analyze →';
 if(archive&&!fetchNew){
  state.ticker=null;
  let x=state.feed.tickers[t];
  if(!x){try{await loadFeed()}catch{}if(id!==state.request)return;x=state.feed.tickers[t]}
  if(!x||x.error){el('dashboard').hidden=true;el('intro').hidden=false;el('intro').textContent='No dated archive for '+t+'. Turn off archive mode to request current analysis.';notify(x?.error||t+' has no published snapshot. No analysis has been invented.',true);return}
  state.ticker=t;el('dashboard').hidden=false;el('intro').hidden=true;render();return;
 }
 if(!enabled){state.ticker=null;renderUnavailable('The live Python backend is not connected. No current price, trend or trading levels can be verified for '+t+'.');return;}
 if(!fetchNew){state.ticker=null;renderUnavailable('Current analysis must be requested from the backend for '+t+'.');return}
 if(state.config.personal_access_required&&!el('access-token')?.value){state.ticker=null;renderUnavailable('Enter your personal KRATOS access token above, then press Analyze. Never enter a financial provider key.');el('access-token')?.focus();return;}
 state.ticker=null;state.busy=true;state.lastAttempt=Date.now();el('dashboard').hidden=true;el('intro').hidden=false;el('intro').textContent='Requesting current market analysis for '+t+'…';el('analyze').disabled=true;el('analyze').textContent='Analyzing…';notify('Analyzing '+t+' from the market-data provider. The free backend may need to wake up.');
 try{
  const response=await analyzeWithRetry(t,id,background);
  if(id!==state.request)return;
  if(response.ticker?.ticker!==t)throw Error('Backend returned a different ticker; result rejected.');
  if(response.research_request){const same=state.tickets[t]?.session===response.ticker.last_closed_bar_date;state.tickets[t]={...(same?state.tickets[t]:{}),session:response.ticker.last_closed_bar_date,status:response.research_request};}
  const prior=state.liveTickers[t];response.ticker.data_changed=prior?.data_version&&response.ticker.data_version?prior.data_version!==response.ticker.data_version:null;state.liveTickers[t]=response.ticker;
  state.ticker=t;el('dashboard').hidden=false;el('intro').hidden=true;tickerButtons();render();
  if(currentResult(response.ticker)&&!el('archive-mode')?.checked){
   if(!refreshOnly||!state.engines[t]||Object.keys(state.engines[t]).length===0)loadEngines(t,id);
   restoreRequested(t,id);if(state.tickets[t])loadRequested(t,id);
  }
 }catch(e){if(id!==state.request)return;state.ticker=null;renderUnavailable('On-demand analysis failed for '+t+': '+e.message+'. Automatic retry remains enabled while this page is visible.');}
 finally{if(id===state.request){state.busy=false;el('analyze').disabled=false;el('analyze').textContent='Analyze →'}}
}
function syncPrivateAccess(){
 const p=el('personal-access');if(!p)return;
 p.hidden=!(state.config.personal_access_required||state.tab==='institutional');
 if(state.config.personal_access_required)p.open=true;
}
function openScanner(autoStart){
 if(state.busy){state.request++;state.busy=false;el('analyze').disabled=false;el('analyze').textContent='Analyze →';}
 state.tab='scanner';syncPrivateAccess();renderScanner();
 const s=state.scanner;
 if(autoStart&&!s.pending&&!s.result&&!s.error&&(state.config.same_origin_api||state.config.api_url))runScanner(true);
}
function scannerFresh(row,now=Date.now()){
 const t=Date.parse(row.bar_closed_at_utc),end=Date.parse(row.market_close_utc);
 return Number.isFinite(t)&&Number.isFinite(end)&&now>=t&&now-t<=300000&&now<end;
}
function scannerTicket(row,now=Date.now()){
 if(!row||!scannerFresh(row,now)||!['IN_ENTRY_ZONE','WAIT_FOR_TRIGGER'].includes(row.status)||!['USD','CAD'].includes(row.currency))return null;
 const {price,entry_low:lo,entry_high:hi,stop,target1:target}=row;
 if(![price,lo,hi,stop,target].every(num)||!(0<stop&&stop<lo&&lo<=hi&&hi<target&&price>stop&&price<=hi))return null;
 const inZone=price>=lo;
 if(inZone!==(row.status==='IN_ENTRY_ZONE'))return null;
 const cost=.002*hi,risk=hi-stop+cost,reward=target-hi-cost,rr=reward/risk;
 if(!Number.isFinite(rr)||rr<2-1e-8)return null;
 return {ticker:row.ticker,currency:row.currency,setup:row.setup,
  status:row.status,reference:price,entryTrigger:inZone?null:lo,entryLimit:hi,entryFloor:lo,
  stop,target1:target,target2:num(row.target2)&&row.target2>target?row.target2:null,
  riskPerShare:risk,rewardPerShare:reward,rr,
  orderType:inZone?'Buy limit (conditional review)':'Buy stop-limit (conditional trigger)',
  validUntil:new Date(Math.min(Date.parse(row.bar_closed_at_utc)+300000,Date.parse(row.market_close_utc))).toISOString()};
}
function ticketShares(ticket,risk,cash){
 const r=Number(risk),c=Number(cash);
 if(!ticket||!String(risk).trim()||!String(cash).trim()||!num(r)||!num(c)||r<=0||c<=0)return null;
 // Whole shares, no assumed leverage; include the full hypothetical round-trip cost.
 return Math.max(0,Math.min(Math.floor(r/ticket.riskPerShare),Math.floor(c/(ticket.entryLimit*1.002))));
}
function tradeTicketCard(rows){
 const s=state.scanner,valid=rows.map(z=>scannerTicket(z)).filter(Boolean);
 if(!valid.length)return '';
 const t=valid.find(z=>z.ticker===s.planTicker)||valid[0];
 s.planTicker=t.ticker;
 const m=v=>money(v,t.currency);
 const options=valid.map(z=>'<option value="'+esc(z.ticker)+'" '+(z.ticker===t.ticker?'selected':'')+'>'+esc(z.ticker+' · '+(z.status==='IN_ENTRY_ZONE'?'in zone':'waiting'))+'</option>').join('');
 const amount=ticketShares(t,s.riskBudget,s.cashBudget);
 const stateText=t.status==='IN_ENTRY_ZONE'?'IN ENTRY ZONE — verify broker bid/ask first':'WAIT — do not enter before trigger';
 const exitNote='After a confirmed fill, the hypothetical bracket exits the entire position at Target 1 or the protective stop, whichever executes first. Target 2 is an alternative research level, not a second automatic order.';
 return card('Trade plan · exact order parameters','<div class="trade-ticket"><div class="chips"><label>Choose qualifying stock <select id="ticket-symbol">'+options+'</select></label></div><h3>'+esc(t.ticker+' · '+t.setup+' · LONG STOCK')+'</h3><p class="'+(t.status==='IN_ENTRY_ZONE'?'up':'wait')+'"><b>'+esc(stateText)+'</b></p><div class="grid two">'+
 card('Entry',line('Order template',t.orderType)+line('Latest reported price',m(t.reference))+line('Trigger price',t.entryTrigger===null?'Already in range at observation':m(t.entryTrigger))+line('Maximum buy limit',m(t.entryLimit))+line('Valid price range',m(t.entryFloor)+' – '+m(t.entryLimit))+
 '<p class="hint">Review only while the current broker price is inside this zone. A limit order can fill below the zone; cancel if the thesis is invalidated. No market order.</p>')+
 card('Exit bracket',line('Protective stop trigger',m(t.stop))+line('Take-profit limit · target 1',m(t.target1))+line('Alternative target 2',m(t.target2))+line('Estimated net R:R',val(t.rr)+' : 1')+line('Modeled risk per share',m(t.riskPerShare))+'<p class="hint">'+esc(exitNote)+'</p>')+'</div>'+
 '<div class="notice"><b>Review before placing an order.</b> Data expires '+esc(when(t.validUntil))+'. Refresh, confirm live bid/ask, spreads, halts, earnings and that stop/target have not already been touched. Stops may fill worse or not execute in a halt; stop-limit entries can miss. Cancel unfilled entries when the setup expires. This is a conditional research/paper-trade template, not a validated buy signal.</div>'+
 '<div class="chips"><label>Maximum planned loss ('+esc(t.currency)+') <input id="ticket-risk" type="number" min="0" step="0.01" placeholder="Enter amount" value="'+esc(s.riskBudget)+'"></label><label>Available cash ('+esc(t.currency)+') <input id="ticket-cash" type="number" min="0" step="0.01" placeholder="Enter amount" value="'+esc(s.cashBudget)+'"></label></div>'+
 '<div id="ticket-size">'+ticketSizeText(t,amount)+'</div><p class="hint">Optional whole-share arithmetic only, based on amounts you enter; no leverage. Actual losses may exceed the modeled amount. Nothing is sent to a broker.</p></div>');
}
function ticketSizeText(t,n){
 const m=v=>money(v,t.currency);
 return n===null?'<p>Enter both amounts to calculate hypothetical share quantity.</p>':
 line('Hypothetical shares',n)+line('Maximum entry notional',m(n*t.entryLimit))+line('Modeled loss at stop incl. costs',m(n*t.riskPerShare))+line('Modeled gain at target incl. costs',m(n*t.rewardPerShare));
}

// Rank only after the existing checks. This display cannot change a trade ticket.
async function rankWithOptions(rows, target) {
 const m=globalThis.marketResearch;
 if (!m || !target || !m.sessionAt(Date.now()).regular) return;
 const items=[];
 const checked=rows.filter(z=>z.currency==='USD' && /^[A-Z]{1,6}$/.test(z.ticker));
 for(let i=0;i<checked.length;i+=3) {
   if(!target.isConnected || document.hidden)return;
   await Promise.all(checked.slice(i,i+3).map(async z=>{
     const map=await m.mapFor(z.ticker);
     const p=m.eligibleMap(map,z.ticker);
     if(p===null || !Number.isFinite(map?.chgPct) || Math.abs(map.chgPct)>80 ||
        !Number.isFinite(z.score)||!Number.isFinite(z.price)||!scannerFresh(z))return;
     const close=map.spot/(1+map.chgPct/100);
     const age=Date.now()-Date.parse(z.bar_closed_at_utc);
     if(!(age>=0&&age<=90000&&close>0))return;
     const g=m.candidate(0,p,z.price/close-1);
     if(g)items.push({z,map,score:z.score+g.delta*50});
   }));
 }
 if(!target.isConnected)return;
 const paint=()=>{
   const active=items.filter(x=>scannerFresh(x.z) && Date.now()-Date.parse(x.z.bar_closed_at_utc)<=90000 &&
     m.eligibleMap(x.map,x.z.ticker)!==null).sort((a,b)=>b.score-a.score);
   target.textContent=active.length?active.map((x,i)=>(i+1)+'. '+x.z.ticker+' · '+x.z.score.toFixed(1)+' base / '+x.score.toFixed(1)+' GEX').join('     |     '):
    'No eligible comparisons. Requires recent US bars, a same-session map and a usable daily change.';
 };
 paint();
 const timer=setInterval(()=>{if(!target.isConnected)clearInterval(timer);else paint();},5000);
}

function renderScanner(){
 if(state.tab!=='scanner')return;
 const s=state.scanner,r=s.result,rows=(r?.rows||[]).filter(z=>scannerFresh(z));
 el('dashboard').hidden=false;el('intro').hidden=true;syncPrivateAccess();
 document.querySelectorAll('.tab').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.tab==='scanner')));
 const active=rows.filter(z=>z.status==='IN_ENTRY_ZONE').length;
 el('kpis').innerHTML=stat('In entry zone',active,'Current reported price; not a verified fill')+stat('Waiting for trigger',rows.length-active,'Do not chase')+stat('Daily coverage',r?r.daily_checked+' / '+r.requested_count:'—','Curated universe / custom list')+stat('Scan status',s.pending?'RUNNING':r?.status||'READY',r?when(r.completed_at_utc):'On-demand provider data');
 notify(s.pending?'Fetching market data and checking conditional trade plans…':s.error?'Scanner: '+s.error:r?.status==='MARKET_CLOSED'?'Regular market session closed. No live entry list issued.':r?.status==='DATA_UNAVAILABLE'?'Current provider data unavailable. No archived candidates substituted.':r?'Scan complete · '+rows.length+' current qualifying rows.':'Scan current data to find qualifying long setups.',!!s.error||r?.status==='DATA_UNAVAILABLE');
 const select='<select id="scanner-scope">'+[['us','Core watchlist + US liquid / momentum'],['core','Core watchlist only'],['canada','Core watchlist + Canadian stocks (TSX)'],['custom','Core watchlist + custom (up to 50 extra)']].map(([k,v])=>'<option value="'+k+'" '+(s.scope===k?'selected':'')+'>'+esc(v)+'</option>').join('')+'</select>';
 let out=card('Live Trade Scanner · Top 20','<p>Every scan includes your permanent 40-ticker core watchlist (including both GOOG and GOOGL). The selected universe adds more symbols. Scan for bullish breakouts, retests, EMA pullbacks and tight bases. Entry, stop and first exit require at least 2R after assumed 20 bps round-trip costs. Rank is a transparent rule score, not a success probability.</p><div class="chips"><label>Universe '+select+'</label>'+(s.scope==='custom'?'<input id="scanner-custom" aria-label="Custom ticker list" placeholder="NVDA, MU, RY.TO" value="'+esc(s.custom)+'" maxlength="700">':'')+'<button id="run-scanner" class="btn" '+(s.pending?'disabled':'')+'>'+(s.pending?'Scanning…':'Scan / refresh now')+'</button><label><input id="scanner-auto" type="checkbox" '+(s.auto?'checked':'')+'> Auto-refresh every 5 min while visible</label></div><p class="hint">No provider API key needed for the public scan. Regular session only. Uses completed daily levels and completed one-minute observations no more than five minutes old. Not a guaranteed real-time exchange feed.</p>');
 if(rows.length)out+=tradeTicketCard(rows)+card('Experimental GEX ranking','<p id="gamma-rank">Checking eligible US setups…</p><p class="hint">Compares scores after entry filters. Gamma can fade or reinforce the last move. The primary scanner and tickets keep the original scores. This variation is unvalidated. <a href="https://algoxflow.com/api" target="_blank" rel="noreferrer">AlgoX Flow · CC BY 4.0</a></p>');
 if(r){
  out+=card('Coverage & data quality',line('Provider',r.source)+line('Last scan finished',when(r.completed_at_utc))+line('Requested / market open',r.requested_count+' / '+r.open_count)+line('Daily checked / unavailable',r.daily_checked+' / '+r.daily_unavailable)+line('Daily candidates / intraday checked',r.daily_candidates+' / '+r.intraday_checked)+line('Failed daily setup filters',Math.max(0,r.daily_checked-r.daily_candidates))+line('Qualified before top-20 cap',r.qualified_count)+line('Excluded',Object.entries(r.excluded||{}).map(([k,v])=>k.replaceAll('_',' ')+': '+v).join(' · ')||'None reported')+'<p class="hint">Your core watchlist plus the selected additional universe was scanned. The scanner does not cover the entire exchange. Market price, spreads, halts and earnings require separate checks.</p>');
 }
 if(rows.length){
  out+=card('Ranked current-session setups','<div style="overflow:auto"><table><thead><tr><th># / Ticker</th><th>Setup / status</th><th>Latest price / bar time</th><th>Entry range</th><th>Stop</th><th>Target 1 / 2</th><th>Net R:R / risk</th><th>Evidence</th></tr></thead><tbody>'+rows.map((z,i)=>{
   const m=v=>money(v,z.currency);
   return '<tr><td>'+esc(i+1)+'. <button class="chip" data-scan-symbol="'+esc(z.ticker)+'">'+esc(z.ticker)+'</button><br><span class="hint">'+esc(z.currency)+'</span></td><td>'+esc(z.setup)+'<br><span class="'+(z.status==='IN_ENTRY_ZONE'?'up':'wait')+'">'+esc(z.status==='IN_ENTRY_ZONE'?'IN ENTRY ZONE':'WAIT FOR TRIGGER')+'</span></td><td>'+esc(m(z.price))+'<br><span class="hint">'+esc(when(z.bar_closed_at_utc))+'</span></td><td>'+esc(m(z.entry_low)+' – '+m(z.entry_high))+'</td><td>'+esc(m(z.stop))+'</td><td>'+esc(m(z.target1))+' / '+esc(m(z.target2))+'<br><span class="hint">'+esc(z.target_type)+'</span></td><td>'+esc(val(z.rr)+'R / '+val(z.risk_pct)+'%')+'</td><td>'+esc('Score '+val(z.score))+'<br>'+esc('Rel. vol '+val(z.relative_volume)+'×')+'<br>'+esc('20D excess '+val(z.relative_strength_20d*100)+'%')+'<br><button class="chip" data-scan-plan="'+esc(z.ticker)+'">Trade plan</button> <button class="chip" data-scan-ai="'+esc(z.ticker)+'">AI check</button></td></tr>';
  }).join('')+'</tbody></table></div><p>Click a ticker for its full current analysis, or AI check to open the advanced forecast tab. A qualifying rule setup is not a validated buy signal. Do not treat a reported candle close as an executable quote.</p>');
 }else out+=card('No current qualifying entries','<p>'+(s.pending?'Waiting for current provider observations.':r?.status==='MARKET_CLOSED'?'Run the scanner when regular trading opens. No closed-market price is presented as a live entry.':r?r.status==='DATA_UNAVAILABLE'?'Current data was unavailable. No order parameters can be calculated.':r.daily_candidates===0?'No stock passed the completed-daily setup, liquidity, momentum and minimum 2R filters. Try another universe or refresh after new observations; no trade is forced.':r.qualified_count===0?'Daily setups were found, but none passed current-session entry/freshness checks. Review the exclusion counts above.':'Previous observations aged out. Refresh rather than trading old levels.':'Choose a universe and run the scanner.')+'</p>');
 if(r?.core_watchlist?.length){
  const audits=r.core_coverage||{};
  const freshCount=r.core_watchlist.filter(t=>scannerFresh(audits[t]||{})).length;
  out+=card('Core watchlist · every scan',line('Core symbols included',r.core_watchlist.length)+line('Recent minute observations',freshCount+' / '+r.core_watchlist.length)+'<details><summary>Show coverage for all '+esc(r.core_watchlist.length)+' core tickers</summary><div style="overflow:auto"><table><thead><tr><th>Ticker</th><th>Latest reported price / time</th><th>Setup status</th><th>Completed daily history</th></tr></thead><tbody>'+r.core_watchlist.map(t=>{
   const a=audits[t]||{},fresh=scannerFresh(a),qualified=['IN_ENTRY_ZONE','WAIT_FOR_TRIGGER'].includes(a.status);
   const status=qualified&&!fresh?'EXPIRED — REFRESH':(a.status||'NOT_CHECKED').replaceAll('_',' ');
   return '<tr><td><b>'+esc(t)+'</b></td><td>'+esc(fresh?money(a.price,'USD'):'Unavailable / expired')+'<br><span class="hint">'+esc(fresh?when(a.bar_closed_at_utc):a.intraday_status||'Market closed / not checked')+'</span></td><td>'+esc(status)+(a.in_top20&&fresh?' · TOP 20':'')+'<br><span class="hint">'+esc((a.reason||'').replaceAll('_',' '))+'</span></td><td>'+esc(a.daily_history_bars??'Unavailable')+' / '+esc(a.minimum_history_bars??200)+' minimum'+(num(a.daily_history_bars)&&a.daily_history_bars<200?' · shorter history':'')+'</td></tr>';
  }).join('')+'</tbody></table></div></details><p class="hint">Core inclusion is mandatory; qualification and data availability are not guaranteed. Newer listings DRAM and SKHY require at least 65 completed daily sessions and are explicitly labeled when less than 200 bars are available.</p>');
 }
 out+=card('How to read a plan','<p><b>IN ENTRY ZONE:</b> the recent completed minute price is within the conditional range; independently check live bid/ask, execution and catalysts. <b>WAIT FOR TRIGGER:</b> below the range, not yet triggered. Prices above the range, breached stops, touched targets, stale observations and excessive risk are excluded. A projected 2R target is a risk scenario, not a price prediction. Target 2 is shown only if an additional observed level exists.</p><p class="hint">The scanner uses price/volume/relative strength, not an invented blend of AI opinions or GEX. Advanced Chronos, fundamentals, backtests and private options are available per ticker; they have not been validated as scanner ranking features. No automatic trading or profitability guarantee.</p>');
 el('view').innerHTML=out;
 if(rows.length)rankWithOptions(rows,el('gamma-rank')).catch(()=>{});
 if(el('ticket-symbol'))el('ticket-symbol').onchange=e=>{s.planTicker=e.target.value;s.riskBudget='';s.cashBudget='';renderScanner();};
 for(const key of ['risk','cash'])if(el('ticket-'+key))el('ticket-'+key).oninput=e=>{s[key+'Budget']=e.target.value;const t=scannerTicket(rows.find(z=>z.ticker===s.planTicker));if(!t){renderScanner();return;}el('ticket-size').innerHTML=ticketSizeText(t,ticketShares(t,s.riskBudget,s.cashBudget));};
 document.querySelectorAll('[data-scan-plan]').forEach(b=>b.onclick=()=>{s.planTicker=b.dataset.scanPlan;s.riskBudget='';s.cashBudget='';renderScanner();if(el('ticket-symbol')?.scrollIntoView)el('ticket-symbol').scrollIntoView({block:'center',behavior:'smooth'});});
 el('scanner-scope').onchange=e=>{s.scope=e.target.value;s.result=null;s.error='';s.auto=false;s.planTicker=null;s.riskBudget='';s.cashBudget='';renderScanner();};
 if(el('scanner-custom'))el('scanner-custom').oninput=e=>{s.custom=e.target.value;s.auto=false;el('scanner-auto').checked=false;};
 el('scanner-auto').onchange=e=>{s.auto=e.target.checked;};
 el('run-scanner').onclick=()=>runScanner(true);
 document.querySelectorAll('[data-scan-symbol],[data-scan-ai]').forEach(b=>b.onclick=async()=>{
  const t=b.dataset.scanSymbol||b.dataset.scanAi;
  if(!(r?.rows||[]).some(z=>z.ticker===t&&scannerFresh(z))){renderScanner();return;}
  el('archive-mode').checked=false;state.tab=b.dataset.scanAi?'forecast':'overview';
  await selectTicker(t,true,true);
  if(b.dataset.scanAi&&state.ticker===t&&state.liveTickers[t]?.advanced_input_version)loadAdvanced(t,state.liveTickers[t].advanced_input_version);
 });
}
async function runScanner(manual=false){
 const s=state.scanner;if(s.pending)return;
 if(!(state.config.same_origin_api||state.config.api_url)){s.error='Current backend not configured';renderScanner();return;}
 const scope=s.scope,custom=s.custom;
 s.pending=true;s.error='';s.result=null;s.riskBudget='';s.cashBudget='';s.lastAttempt=Date.now();if(manual)s.auto=true;renderScanner();
 try{
  const r=await fetchJSON(apiBase()+'/api/scanner?scope='+encodeURIComponent(scope)+(scope==='custom'?'&symbols='+encodeURIComponent(custom):''),240000);
  if(r.version!=='KRATOS-SCAN-1.0'||r.scope!==scope||!Array.isArray(r.rows))throw Error('Scanner API response not verified');
  if(s.scope===scope&&s.custom===custom)s.result=r;
 }catch(e){s.error=e.message;}
 finally{s.pending=false;if(state.tab==='scanner')renderScanner();}
}
function activeRecord(){return el('archive-mode')?.checked?state.feed.tickers[state.ticker]:state.liveTickers[state.ticker];}
async function refreshCurrent(now=Date.now()){
 if(state.tab==='scanner'||document.hidden||state.busy||el('archive-mode')?.checked||!(state.config.same_origin_api||state.config.api_url)||!state.selectedTicker)return;
 if(state.config.personal_access_required&&!el('access-token')?.value)return;
 const interval=Math.max(1,Number(state.config.refresh_minutes)||5)*60000;
 const wait=state.ticker&&currentResult(activeRecord()||{},now)?interval:60000;
 if(now-state.lastAttempt>=wait)await selectTicker(state.selectedTicker,true,false,true);
}
function render(){syncPrivateAccess();if(state.tab==='scanner'){renderScanner();return;}const x=activeRecord();if(!x)return;
 if(!el('archive-mode')?.checked&&!currentResult(x)){renderUnavailable('Fresh analysis unavailable for '+x.ticker+'. Archived prices and trading levels are hidden.');return;}const t=x.technical||{},d=x.technical_plan||x.decision||{},f=freshness(x),m=v=>money(v,x.currency);let out='';
 if(['openbb','qlib','tradingagents','vectorbt','lean'].includes(state.tab))out+=frameworkView(x);
 if(state.tab==='overview')out+=integratedView(x);
 const legacy=x.analysis_version!=='rules-v2.0.0';
 notify(x.ticker+' · '+(el('archive-mode')?.checked?'ARCHIVE VIEW · ':'')+f.status+' · Minute bar opened: '+when(x.minute_bar_utc)+' · Retrieved: '+when(x.retrieved_at_utc)+' · '+x.provider, !f.live);
 el('kpis').innerHTML=(f.open||el('archive-mode')?.checked?stat(el('archive-mode')?.checked?'Archived minute price':'Latest reported minute price',m(el('archive-mode')?.checked||f.live?x.quote?.price:null),'Minute bar: '+when(x.minute_bar_utc)):stat('Market status','CLOSED','Last reported minute: '+when(x.minute_bar_utc)))+stat('Last completed daily close',m(x.price),x.last_closed_bar_date)+stat(el('archive-mode')?.checked?'Historical rule classification':'Research decision',classification(x),'NO RELIABLE EDGE established')+stat('Daily price structure',d.timeframes?.['1D']?.state||'Unavailable','Weekly: '+(d.timeframes?.['1W']?.state||'Unavailable'));
 document.querySelectorAll('.tab').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.tab===state.tab)));
 if(legacy)out+='<div class="notice warn">Legacy snapshot: generated before the calendar and indicator fixes. Refresh from the upgraded publisher before relying on its technical calculations.</div>';
 if(!x.truth)out+='<div class="notice warn">Evidence report unavailable; source quality and predicted outcomes are not independently verified. No execution signal is established.</div>';
 if(state.tab==='overview'){
  out+=timeframeCards(x);
  out+=advancedView(x,m);
  out+=unifiedView(x,m);
  out+=card('Daily price history',candles(t.candles?.['1D']||[],[],d.timeframes?.['1D'])+'<p class="hint">Completed daily candles. Open Technicals to compare intraday charts and calculated price levels.</p>');
  const summary=d.bias==='DOWN'?'The observed trend is weak. A lower price alone does not confirm a bottom. Wait for a closed-bar reversal and reassess the risk.':d.bias==='UP'?'The observed trend is upward. That does not establish a profitable entry. Check support, confirmation, and data age before considering a setup.':'The timeframes do not provide a clear direction. Wait for a more consistent trend or a confirmed reversal.';
  out+='<div class="grid">'+card('Latest daily candle assessment','<p>'+esc(d.summary||summary)+'</p>'+((d.reasons||[]).filter(r=>r!==d.summary).map(r=>'<div class="reason">'+esc(r)+'</div>').join('')))+card('Evidence you can inspect',line('Model',x.analysis_version||'Legacy rules-v1')+line('Source',x.provider)+line('Exchange calendar',x.provenance?.calendar||'Unverified')+line('Currency',x.currency||'Unverified')+line('Minute-bar age',f.age===null?'Unavailable':val(f.age,1)+' minutes')+'<p class="hint">Recent retrieval is not evidence of a recent market trade. A calendar cannot detect a trading halt.</p>')+'</div>';
 }

 if(state.tab==='overview'){
   const e=x.truth||{};
   out+=card('TRUTH CHECK · Evidence versus assumptions',
     line('Research verification status',e.status||'NOT VERIFIED')+
     line('Market-data source',e.data_source||x.provider||'Unidentified')+
     line('Independent vendor cross-check',e.independent_source_crosscheck===true?'YES':'NO')+
     line('Licensed live-data access',e.verified_live_entitlement===true?'VERIFIED':'UNVERIFIED')+
     line('Dealer positions',e.verified_dealer_positions===true?'VERIFIED':'UNKNOWN')+
     line('Calibrated probabilities',e.calibrated_prediction_probabilities===true?'YES':'NOT ESTABLISHED')+
     line('Profitable edge after costs',e.measured_executable_trading_edge===true?'VERIFIED':'NOT ESTABLISHED')+
     (e.observations||[]).map(o=>'<div class="reason"><b>'+esc(o.level)+'</b> · '+esc(o.subject)+'<div class="hint">'+esc(o.meaning)+'</div></div>').join('')+
     '<p class="hint">Vendor-reported data is not independent confirmation. A modeled scenario is not a forecast or trade instruction.</p>');
 }
 if(state.tab==='technicals'){
  out+=timeframeCards(x);
  out+=planCard(d,m);
  out+=card('What each timeframe is doing',Object.entries(d.timeframes||{}).map(([tf,z])=>'<div class="reason"><b>'+esc(tf)+' · '+esc(z.state)+'</b><p>'+esc(z.explanation)+'</p>'+line('Completed candle',['1D','1W'].includes(tf)?(z.asof||'').slice(0,10)+' (session date)':when(z.asof))+line('Nearest floor / ceiling',(z.support?.length?m(z.support[0].price):'Unavailable')+' / '+(z.resistance?.length?m(z.resistance[0].price):'Unavailable'))+'</div>').join(''));
  const structure=t.structure?.[state.tf]||{};
  if(x.market_structure)out+=card('Daily sweep / breakout context',line('Latest closed-bar event',x.market_structure.status)+line('Interpretation',x.market_structure.reason)+line('Volume participation',x.market_structure.participation));
  out+='<div class="grid">'+card('Moving-average context',Object.entries(t.trends||{}).map(([k,v])=>line(k,v)).join(''))+card('Daily observations',line('RSI (14)',val(t.rsi))+line('ATR (14)',m(t.atr))+line('Volume / 20-bar mean',val(t.volume_ratio))+line('Support: 20-day low',m(t.support20))+line('Resistance: 20-day high',m(t.resistance20)))+'</div>';
  out+=card('Causal structure evidence',line('Session VWAP proxy',m(structure.session_vwap_proxy))+line('Volume / prior 20 bars',val(structure.volume_participation_ratio))+(structure.structure_breaks||[]).map(e=>'<p>'+esc(e.event)+' · '+esc(when(e.bar))+' · '+m(e.level)+'</p>').join('')+'<p class="hint">BOS and CHoCH use previously confirmed pivots and closed-bar crossings. These are descriptive events, not validated trade signals.</p>');
  out+=card('Candles & structure','<div class="chips"><label>Timeframe <select id="timeframe">'+['15M','1H','4H','1D','1W'].map(tf=>'<option '+(tf===state.tf?'selected':'')+'>'+tf+'</option>').join('')+'</select></label><label> Bars <select id="barcount">'+[30,60,100].map(n=>'<option '+(n===state.bars?'selected':'')+'>'+n+'</option>').join('')+'</select></label><label><input type="checkbox" id="overlay" '+(state.overlay?'checked':'')+'> Active FVG patterns</label></div>'+candles(t.candles?.[state.tf]||[],structure.zones||[],d.timeframes?.[state.tf])+line('Confirmed pivot sequence',structure.structure||'Insufficient data')+(structure.events||[]).map(e=>'<div class="reason">'+esc(e)+'</div>').join('')+'<p class="hint">Hover a candle for OHLC. Pivots require two later closed bars. Final intraday buckets shorten at session close. FVGs describe price gaps; they do not prove institutional orders.</p>');
  out+=card('FVG pattern evidence',(structure.zones||[]).slice(-8).map(z=>'<div class="reason">'+esc(z.type)+' · '+m(z.lower)+' – '+m(z.upper)+' · '+(z.valid?'Valid pattern':'Invalidated')+' · Tests: '+esc(z.tests)+' · Age: '+esc(z.age_bars)+' bars<br><span class="hint">Created '+esc(when(z.created_at))+' · '+'Invalidation rule: '+esc(z.invalidation)+' · Probability unavailable</span></div>').join('')||'<p>No patterns available in this timeframe.</p>');
 }
 if(state.tab==='fundamentals')out+='<div class="grid">'+card('Provider-reported financial facts',(x.fundamentals?.facts||[]).map(z=>line(z.label,z.value)).join(''))+card('Valuation scope','<p>'+esc(x.fundamentals?.valuation_note||'Unavailable')+'</p><p class="hint">Current vendor metadata is not a publication-dated filing history. No independently audited intrinsic value or bank ROTCE model has been implemented.</p>'+line('Corporate actions reported',(x.corporate_actions||[]).length))+'</div>';
 if(state.tab==='institutional')out+=privateOptionsView(x);
 if(state.tab==='catalysts')out+=card('News & catalysts — unavailable','<p>No publication-dated news or filing feed is connected. Earnings, offerings, customer contracts, and macro releases have not been checked by this analysis.</p><p class="hint">This missing context can materially change the technical interpretation. There are no invented headlines or impact scores.</p>');
 if(state.tab==='forecast'){
  out+=advancedView(x,m);
  out+=unifiedView(x,m);
  out+=planCard(d,m);
  out+=card('Where price could go next',Object.entries(d.scenarios||{}).map(([name,text])=>'<h3>'+esc(name.toUpperCase())+'</h3><p>'+esc(text)+'</p>').join(''));
  const daily=d.timeframes?.['1D']||{};
  out+='<div class="grid">'+card('Observed support',levelRows(daily.support,m))+card('Observed resistance',levelRows(daily.resistance,m))+'</div>';
 }
 if(state.tab==='accuracy'){
  const a=state.feed.audit||{};out+=card('INSUFFICIENT VALIDATION',line('New forward observations',a.total||0)+line('Matured outcomes',a.resolved||0)+line('Direction-scored outcomes',a.direction_evaluated||0)+line('Preserved legacy hypotheses',a.legacy_unvalidated_count??'See legacy ledger')+line('Unscored predeployment event archive',a.predeployment_unscored_events||0)+'<p>No profitability or accuracy guarantee is established. Endpoint direction uses a frozen observed reference; this is not executable trade performance.</p><p><a href="./data/events.jsonl">Inspect append-only events</a> · <a href="./data/ledger.json">Legacy archive</a></p>');
  out+=card('Recorded hypotheses','<div style="overflow:auto"><table><thead><tr><th>Symbol</th><th>Recorded ET</th><th>Horizon</th><th>Model</th><th>Outcome</th></tr></thead><tbody>'+(a.recent||[]).map(r=>'<tr><td>'+esc(r.ticker)+'</td><td>'+esc(when(r.recorded_at_utc))+'</td><td>'+esc(r.horizon_sessions)+' sessions</td><td>'+esc(r.model_version||'Legacy')+'</td><td>'+esc(r.status)+'</td></tr>').join('')+'</tbody></table></div>');
 }
 if(state.tab==='accuracy'){
  const path=state.paths[state.ticker];
  out+=card('Target-before-stop research', '<p>Models ask whether a fixed target is reached before invalidation within 5 sessions. Historical tests include assumed transaction costs and separate training, calibration and test periods.</p>'+(state.config.private_research_available!==false&&(state.config.same_origin_api||state.config.api_url)?'<button id="run-paths" class="btn">Run private historical test</button>':'<p class="hint">Available in the protected Python backend. No live probability or public result has been invented.</p>')+(path?'<p>'+esc(path.validation_status)+'</p>'+Object.entries(path.metrics||{}).map(([name,m])=>'<h3>'+esc(name)+'</h3>'+line('Test samples',m.samples)+line('Brier score (lower is better)',val(m.brier,4))+line('Trades at fixed 60% threshold',m.trades_at_fixed_0_6_threshold)+line('Net expectancy per selected trade',num(m.net_expectancy_return)?val(m.net_expectancy_return*100,2)+'%':'Unavailable')+line('Net wins / losses',m.wins+' / '+m.losses)).join('')+'<p>'+esc((path.limitations||[]).join(' '))+'</p>':''));
 }
 if(state.tab==='accuracy'&&state.research){
  const experiments=state.research.experiments||{};
  out+=card('Historical walk-forward experiments — separate from forward observations',Object.entries(experiments).map(([symbol,horizons])=>Object.entries(horizons).map(([h,exp])=>'<h3>'+esc(symbol)+' · '+esc(h)+' sessions · '+esc(exp.data_start)+' to '+esc(exp.data_end)+'</h3><div style="overflow:auto"><table><thead><tr><th>Model</th><th>Samples</th><th>Return MAE</th><th>Skill vs no-change</th></tr></thead><tbody>'+Object.entries(exp.metrics).map(([name,metric])=>'<tr><td>'+esc(name)+'</td><td>'+esc(metric.samples)+'</td><td>'+esc(val(metric.mae_return*100,2))+' percentage points</td><td>'+esc(val(metric.mae_skill_vs_no_change*100,1))+'%</td></tr>').join('')+'</tbody></table></div><p class="hint">Positive skill means lower absolute error than no-change in this small historical sample. Negative means worse. No executable P&L, calibrated probabilities or production model promotion.</p>').join('')).join('')+'<a href="./data/research.json">Inspect all test predictions, actuals and methodology</a>');
 }
 if(state.tab==='watchlist')out+=card('Published coverage & alert status',line('Published symbols',Object.keys(state.feed.tickers).join(', '))+line('Backend on demand',state.config.same_origin_api||state.config.api_url?'Configured — any supported ticker':'Not deployed / configured')+line('Alerts','Not enabled; no email or web notifications sent')+'<p>Current mode requests fresh analysis automatically while this page is visible. Published snapshots remain separate historical records.</p>');
 out+=card('Source limitations',(x.warnings||[]).map(w=>'<div class="reason">'+esc(w)+'</div>').join('')||'No additional provider warnings.');el('view').innerHTML=out;
 if(el('run-advanced'))el('run-advanced').onclick=()=>loadAdvanced(x.ticker,x.advanced_input_version);
 if(el('run-options'))el('run-options').onclick=()=>loadPrivate('options',x.ticker);
 if(el('run-quotes'))el('run-quotes').onclick=()=>loadPrivate('quotes',x.ticker);
 if(el('run-paths'))el('run-paths').onclick=async()=>{const ticker=state.ticker;el('run-paths').disabled=true;try{state.paths[ticker]=await fetchJSON(apiBase()+'/api/paths?symbol='+encodeURIComponent(ticker));if(state.ticker===ticker)render()}catch(e){notify('Historical test unavailable: '+e.message,true);if(el('run-paths'))el('run-paths').disabled=false}};
 if(el('timeframe')){el('timeframe').onchange=e=>{state.tf=e.target.value;render()};el('barcount').onchange=e=>{state.bars=Number(e.target.value);render()};el('overlay').onchange=e=>{state.overlay=e.target.checked;render()};}
}
const advancedLedgerKey='kratos-chronos2-forward-v1';
function readAdvancedLedger(){
 try{const raw=JSON.parse(localStorage.getItem(advancedLedgerKey)||'[]');return Array.isArray(raw)?raw:[];}catch{return [];}
}
function writeAdvancedLedger(rows){try{localStorage.setItem(advancedLedgerKey,JSON.stringify(rows));return true;}catch{return false;}}
function saveAdvancedIssues(x,r){
 const now=Date.now(),first=Date.parse(r.first_target_open_utc),issued=Date.parse(r.calculated_at_utc);
 if(!Number.isFinite(first)||!Number.isFinite(issued)||issued>now||now>=first||issued>=first||r.input_version!==x.advanced_input_version)return;
 const rows=readAdvancedLedger();
 for(const h of r.horizons||[]){
  if(h.status!=='RESEARCH_GATE_PASS'||!num(h.model_price)||!Array.isArray(h.research_interval))continue;
  const id=[x.ticker,r.version,r.model_revision,r.asof_session,h.horizon_sessions].join('|');
  if(rows.length>=500||rows.some(z=>z.id===id))continue;
  rows.push({id,ticker:x.ticker,version:r.version,origin:r.asof_session,target:h.target_session,
   targetClose:h.target_close_utc,issued:r.calculated_at_utc,captured:new Date(now).toISOString(),
   reference:r.reference_close,predicted:h.model_price,range:h.research_interval,outcome:null});
 }
 writeAdvancedLedger(rows);
}
function scoreAdvancedIssues(x){
 const rows=readAdvancedLedger();const candles=x.technical?.candles?.['1D']||[];const now=Date.now();let changed=false;
 for(const r of rows){
  if(r.ticker!==x.ticker||r.outcome||!r.target||now<Date.parse(r.targetClose))continue;
  const original=candles.find(c=>c.time?.slice(0,10)===r.origin),target=candles.find(c=>c.time?.slice(0,10)===r.target);
  if(!num(original?.close)||!num(target?.close)||!num(r.reference)||r.reference<=0||Math.abs(original.close/r.reference-1)>1e-7||!Array.isArray(r.range)||!num(r.predicted))continue;
  r.outcome={actual:target.close,observed_at:x.retrieved_at_utc,source:x.provider};changed=true;
 }
 if(changed)writeAdvancedLedger(rows);
 return rows.filter(r=>r.ticker===x.ticker&&r.version==='KRATOS-CHRONOS2-1.0');
}
function advancedView(x,m){
 if(el('archive-mode')?.checked)return '';
 const candidate=state.advanced[x.ticker],r=candidate?.input_version===x.advanced_input_version?candidate:null,pending=state.advancedPending[x.ticker],error=state.advancedError[x.ticker];
 const pct=v=>num(v)?val(v*100,2)+'%':'Unavailable';
 let out='<p>Full Amazon Chronos-2 (120M) forecasts completed daily OHLC history and benchmarks the same origins against the KRATOS ridge model, historical mean and no-change. Only research-gated estimates appear. This is not a production trade model.</p>'+
 (x.advanced_input_version?'<button id="run-advanced" class="btn" '+(pending?'disabled':'')+'>'+(pending?'Running Chronos-2…':r?'Recheck advanced model':'Run advanced AI forecast')+'</button>':'<p>At least 256 current completed daily bars and updated backend required.</p>')+
 (error?'<p class="notice warn">'+esc(error)+'</p>':'')+
 (candidate&&!r?'<p>Completed daily input changed. Previous advanced result hidden; rerun for this data version.</p>':'');
 if(r){
  out+=line('Model',r.model_id)+line('Reference session',r.asof_session)+line('Reference close',m(r.reference_close))+line('Source',r.provider)+line('Calculated',when(r.calculated_at_utc))+line('Next-open research window',Date.now()<Date.parse(r.first_target_open_utc)?'Not yet opened':'Already opened; next-open simulation is not a current execution plan');
  out+=(r.horizons||[]).map(h=>{
   const v=h.validation||{};
   return '<div class="reason"><h3>'+esc(h.horizon_sessions)+' sessions · '+esc(h.status)+'</h3>'+line('Target session',h.target_session)+line('Calibration / evaluation',h.calibration_samples+' / '+h.evaluation_samples)+
    line('Chronos / ridge / no-change MAE',[v.mae_log_return,v.ridge_mae,v.no_change_mae].map(pct).join(' / '))+
    line('Chronos / ridge directional accuracy',pct(v.direction_accuracy)+' / '+pct(v.ridge_direction_accuracy))+
    line('Empirical range coverage',pct(v.interval_coverage))+line('Simulated selected trades',v.selected_trades??'Unavailable')+
    line('Net mean per origin / always-long',pct(v.net_mean_return_per_origin)+' / '+pct(v.always_long_net_mean_per_origin))+
    line('Simulated maximum drawdown',pct(v.simulated_max_drawdown))+
    (h.status==='RESEARCH_GATE_PASS'?line('Research median target',m(h.model_price))+line('Median return',pct(h.model_return))+line('Calibrated historical-residual range',(h.research_interval||[]).map(m).join(' – ')):'<p>'+esc((h.reasons||[]).join(' '))+'</p>')+'</div>';
  }).join('');
  out+='<p class="hint">'+esc((r.limitations||[]).join(' '))+'</p>';
 }
 const records=scoreAdvancedIssues(x),done=records.filter(z=>z.outcome&&num(z.outcome.actual)&&num(z.predicted)&&num(z.reference)&&z.reference>0);
 out+=line('This browser: pre-open recorded / resolved forecasts',records.length+' / '+done.length)+line('Forward direction accuracy',done.length?pct(done.filter(z=>Math.sign(z.predicted-z.reference)===Math.sign(z.outcome.actual-z.reference)).length/done.length):'Not yet measured')+
 '<p class="hint">Browser-only, capped at 500 issues across tickers; records created only before first target session opens, with no issue overwrite. Not a tamper-proof or global track record. No trade recommendations or brokerage execution.</p>';
 return card('Advanced AI forecast · Chronos-2',out);
}
async function loadAdvanced(t,input){
 if(state.advancedPending[t]||!input||el('archive-mode')?.checked)return;
 state.advancedPending[t]=true;delete state.advancedError[t];render();
 try{
  const r=await fetchJSON(apiBase()+'/api/advanced-forecast?symbol='+encodeURIComponent(t),240000);
  if(r.ticker!==t||r.input_version!==input||r.model_id!=='amazon/chronos-2'||r.inference_completed!==true)throw Error('Model identity or completed daily input mismatch. Run again after refreshing the ticker.');
  state.advanced[t]=r;
  const x=state.liveTickers[t];if(x?.advanced_input_version===input)saveAdvancedIssues(x,r);
 }catch(e){state.advancedError[t]=e.message;}
 finally{delete state.advancedPending[t];if(state.ticker===t)render();}
}
function unifiedView(x,m){
 const u=x.unified_forecast;
 if(!u||el('archive-mode')?.checked)return card('Unified forecast · research model','<p>Not available for this record. Current mode requests the unified engine; historical data is not a new forecast.</p>');
 const pct=z=>num(z)?val(z*100,2)+'%':'Unavailable';
 return card('Unified forecast · '+(u.version||'WITHHELD'),line('Completed reference session',u.asof_session||'Unavailable')+line('Reference close',m(u.reference_close))+
 (u.horizons||[]).map(h=>'<div class="reason"><h3>'+esc(h.horizon_sessions)+' trading sessions · '+esc(h.status)+'</h3>'+line('Calibration / evaluation samples',h.calibration_samples+' / '+h.evaluation_samples)+line('MAE skill vs no-change',pct(h.validation?.mae_skill_vs_no_change))+line('Historical directional accuracy',pct(h.validation?.direction_accuracy))+line('Empirical interval coverage',pct(h.validation?.empirical_80pct_interval_coverage))+(h.status==='RESEARCH_GATE_PASS'?line('Research estimate',m(h.model_price))+line('Estimated return',pct(h.model_return))+line('Empirical range',(h.research_interval||[]).map(m).join(' – ')):'<p>'+esc((h.reasons||[]).join(' '))+'</p>')+'</div>').join('')+
 '<p class="hint">'+esc(u.reason||(u.limitations||[]).join(' '))+'</p><p class="hint">Options / news / fundamentals / other engines remain separately labeled context, with zero numerical forecast weight. No prospective edge or production promotion is claimed.</p>');
}
function privateOptionsView(x){
 const t=x.ticker,r=state.privateOptions[t],q=state.privateQuotes[t],pending=state.privatePending[t],archive=el('archive-mode')?.checked;
 let out=card('Options positioning · personal research','<p>Independent open-interest and Greek scenarios, not actual dealer positions. No third-party site is scraped. Free reference sites below require no KRATOS token. Calculating account/option-chain exposure is an optional protected feature; the scanner and public forecasts do not require it.</p>'+(!archive?'<div class="chips"><label>Provider <select id="options-source"><option value="yahoo">Yahoo (unofficial)</option><option value="tradier">Tradier account</option></select></label><label>Expirations <select id="options-expiries"><option>1</option><option selected>3</option><option>6</option></select></label><button class="btn" id="run-options" '+(pending?'disabled':'')+'>Calculate options map</button><button class="btn" id="run-quotes" '+(pending?'disabled':'')+'>Check account quotes</button></div>':'<p>Private current requests are disabled in archive mode.</p>')+(pending?'<p>Requesting '+esc(pending)+'…</p>':'')+(state.privateError[t]?'<p class="notice warn">'+esc(state.privateError[t])+'</p>':'')+'<p><a href="https://obelion.net/gex" target="_blank" rel="noopener noreferrer">Obelion GEX</a> · <a href="https://terrashade.onrender.com/" target="_blank" rel="noopener noreferrer">TerraShade heatmap</a> · <a href="https://www.theocc.com/market-data" target="_blank" rel="noopener noreferrer">OCC market data</a></p>');
 if(!archive&&q)out+=card('Independent account price checks',(q.observations||[]).map(a=>line(a.provider,money(a.price,'USD'))+line('Trade time',when(a.event_at_utc))+line('Feed scope',a.feed_scope)+line('Age now',val((Date.now()-Date.parse(a.event_at_utc))/1000,0)+' seconds')).join('')+'<p>'+esc((q.failures||[]).join(' · ')||q.note)+'</p>'+(!(q.observations||[]).length?'<p>No configured account feed responded. Add credentials in the private host settings.</p>':''));
 if(!archive&&r){
  const rows=(r.strike_exposure||[]).slice().sort((a,b)=>Math.abs(a.strike-r.spot)-Math.abs(b.strike-r.spot)).slice(0,30).sort((a,b)=>b.strike-a.strike);
  const n=v=>num(v)?val(v/1e6,3)+'M':'Unavailable';
  const max=Math.max(1,...rows.map(z=>Math.abs(z.scenario_net_gex)));
  const dates=r.coverage_expiries||[];
  const heat=dates.map(e=>'<th>'+esc(e)+'</th>').join('');
  out+=card('Modeled options exposures',line('Source',r.provider)+line('Retrieved',when(r.option_chain_retrieved_at_utc))+line('Underlying reference',money(r.spot,'USD')+(r.underlying_is_last_daily_close?' · completed daily close':' · account-reported last trade'))+line('Reference time',r.underlying_daily_close_date||when(r.underlying_quote?.event_at_utc))+line('Contracts / covered expiries',r.valid_contracts+' / '+dates.length)+line('Requested expirations',(r.requested_expiries||[]).join(', '))+line('Covered expirations',dates.join(', '))+line('Rejected contracts',r.rejected_contracts)+line('Gross gamma concentration strike',money(r.king_strike_by_gross_gex,'USD'))+line('Largest absolute signed GEX strike',money(r.largest_absolute_net_gex_strike,'USD'))+line('Call / put wall',money(r.call_wall_strike,'USD')+' / '+money(r.put_wall_strike,'USD'))+line('Scenario gamma flip',money(r.scenario_gamma_flip,'USD'))+line('GEX USD per 1% move',n(r.net_scenario_gex_1pct_usd))+line('DEX USD',n(r.net_scenario_dex_usd))+line('VEX USD per IV point',n(r.net_scenario_vex_1ivpoint_usd))+line('Charm USD per day',n(r.net_scenario_charm_1day_usd))+line('Quoted ATM straddle (not verified timely)',money(r.atm_straddle?.straddle_mid,'USD'))+'<p class="hint">'+esc(r.scenario_assumption)+' · OI timing and actual dealer holdings unverified. Coverage is limited to the requested expiries. Not a current trade signal.</p>');
  out+=card('GEX by strike & expiry · USD millions','<div style="overflow:auto"><table><thead><tr><th>Strike</th><th>Net GEX</th>'+heat+'</tr></thead><tbody>'+rows.map(z=>'<tr><td>'+esc(val(z.strike))+'</td><td style="background:'+(z.scenario_net_gex>=0?'#123e39':'#382b58')+'">'+esc(n(z.scenario_net_gex))+'</td>'+dates.map(e=>{const v=r.expiry_exposure?.[e]?.[String(z.strike)]??r.expiry_exposure?.[e]?.[z.strike.toFixed(1)];return '<td style="background:'+(num(v)?v>=0?'#123e39':'#382b58':'transparent')+'">'+esc(num(v)?n(v):'—')+'</td>'}).join('')+'</tr>').join('')+'</tbody></table></div><p class="hint">Closest 30 strikes, selected expirations; missing cells are not zero.</p>');
  out+=card('Alternative dealer assumptions',Object.entries(r.dealer_scenarios||{}).map(([k,v])=>line(k.replaceAll('_',' '),n(v))).join('')+'<p>OI does not determine dealer sign. These scenarios have zero weight in the unified predictive model.</p>');
 }
 return out+card('Institutional evidence status',line('Verified options prints','Unavailable')+line('Dealer positions','Unknown')+line('FINRA ATS / short interest','Not integrated')+line('13F / Form 4','Not integrated')+'<p>No institutional order-flow or dealer trade claim.</p>');
}
async function loadPrivate(kind,t){
 if(state.privatePending[t]||el('archive-mode')?.checked)return;
 const source=el('options-source')?.value||'yahoo',exp=el('options-expiries')?.value||'3';
 if(!state.config.same_origin_api&&!el('access-token')?.value){state.privateError[t]='Optional private data is not connected. Use the free reference links or unlock the private settings; no token is needed for ordinary scanning.';render();el('personal-access').open=true;el('access-token')?.focus();return;}
 const id=state.request;state.privatePending[t]=kind;delete state.privateError[t];if(kind==='options')delete state.privateOptions[t];else delete state.privateQuotes[t];render();
 try{
  const url=apiBase()+'/api/private/'+kind+'?symbol='+encodeURIComponent(t)+(kind==='options'?'&source='+encodeURIComponent(source)+'&expiries='+encodeURIComponent(exp):'');
  const r=await fetchJSON(url,120000);if(id!==state.request||r.ticker!==t)return;
  if(kind==='options')state.privateOptions[t]=r;else state.privateQuotes[t]=r;
 }catch(e){if(id===state.request)state.privateError[t]=e.message;}
 finally{delete state.privatePending[t];if(state.ticker===t)render();}
}
function levelRows(levels,m){return (levels||[]).map(z=>'<div class="reason"><b>'+m(z.price)+'</b> · '+esc(z.kind)+'<div class="hint">Known after '+esc(z.known_at?.slice(0,10)||'Unavailable')+'</div></div>').join('')||'<p>No confirmed level available in this history.</p>'}
function planCard(d,m){return card('The price plan',
 (d.archive_reanalysis?'<p class="notice warn">Historical re-analysis · candles through '+esc(d.based_on_date)+'. This is not a live signal or a forecast recorded before these outcomes.</p>':'')+
 '<p><b>'+esc(d.summary||'Refresh analysis to obtain a structural plan.')+'</b></p>'+line('Setup',d.setup_status||'Unavailable')+
 '<p>'+esc(d.next_action||'No structural trigger calculated.')+'</p>'+line('Conditional entry',d.entry_zone?.length===2?m(d.entry_zone[0])+' – '+m(d.entry_zone[1]):'Wait for confirmation')+
 line('Thesis fails below',m(d.stop))+line('Observed target levels',(d.targets||[]).map(m).join(' → ')||'None established')+
 line('First target / risk after assumed costs',num(d.rr_to_resistance)?val(d.rr_to_resistance)+'R':'Unavailable')+
 '<p class="hint">'+esc(d.review_horizon||'')+' Targets are chart obstacles, not guaranteed destinations. Gaps can exceed the invalidation level.</p>'+line('Plan version',d.model_version||'Legacy')+
 (d.reasons||[]).filter(r=>r!==d.summary).map(r=>'<div class="reason">'+esc(r)+'</div>').join(''));}
function candles(data,zones,plan){const rows=data.filter(r=>['open','high','low','close'].every(k=>num(r[k]))).slice(-state.bars);if(rows.length<2)return '<div class="empty">No complete candles available for this timeframe.</div>';
 let low=Math.min(...rows.map(r=>r.low)),high=Math.max(...rows.map(r=>r.high));let range=high-low||1;let y=v=>230-(v-low)/range*190;const dx=650/rows.length,w=Math.max(1,dx*.65);
 let overlay=state.overlay?zones.filter(z=>z.valid&&z.upper>=low&&z.lower<=high).map(z=>'<rect x="40" y="'+y(Math.min(high,z.upper))+'" width="650" height="'+Math.max(1,y(Math.max(low,z.lower))-y(Math.min(high,z.upper)))+'" fill="#ffc980" opacity=".12"/>').join(''):'';
 let ticks=[0,1,2,3].map(i=>{const v=low+range*i/3;return '<line x1="40" y1="'+y(v)+'" x2="690" y2="'+y(v)+'" stroke="#29415a"/><text x="2" y="'+(y(v)-4)+'">'+esc(val(v))+'</text>'}).join('');
 const bars=rows.map((r,i)=>{const x=40+dx*(i+.5),color=r.close>=r.open?'#67e2a9':'#ffa1a1';return '<g><title>'+esc(when(r.time)+' | O '+r.open+' H '+r.high+' L '+r.low+' C '+r.close+' | Volume '+(r.volume??'missing'))+'</title><line x1="'+x+'" x2="'+x+'" y1="'+y(r.high)+'" y2="'+y(r.low)+'" stroke="'+color+'"/><rect x="'+(x-w/2)+'" y="'+Math.min(y(r.open),y(r.close))+'" width="'+w+'" height="'+Math.max(1,Math.abs(y(r.open)-y(r.close)))+'" fill="'+color+'"/></g>'}).join('');
 const levels=[...(plan?.support||[]).slice(0,1).map(z=>({...z,side:'Support',color:'#67e2a9'})),...(plan?.resistance||[]).slice(0,1).map(z=>({...z,side:'Resistance',color:'#ffa1a1'}))].filter(z=>z.price>=low&&z.price<=high).map(z=>'<g><title>'+esc(z.side+' '+val(z.price)+' · '+z.kind)+'</title><line x1="40" x2="690" y1="'+y(z.price)+'" y2="'+y(z.price)+'" stroke="'+z.color+'" stroke-dasharray="5 4"/><text x="440" y="'+(y(z.price)-4)+'" fill="'+z.color+'">'+esc(z.side+' '+val(z.price))+'</text></g>').join('');
 return '<svg class="chart" viewBox="0 0 710 260" role="img" aria-label="Closed '+esc(state.tf)+' OHLC candles">'+ticks+overlay+bars+levels+'<text x="40" y="255">'+esc(rows[0].time.slice(0,10))+'</text><text x="590" y="255">'+esc(rows.at(-1).time.slice(0,10))+'</text></svg>';
}
async function loadFeed(){const feed=await fetchJSON('./data/snapshots.json',20000);if(!feed?.tickers)throw Error('Invalid snapshot file');try{const plans=await fetchJSON('./data/plans.json',10000);for(const [symbol,p] of Object.entries(plans)){const x=feed.tickers[symbol];if(x&&p.based_on_date===x.last_closed_bar_date&&p.source_retrieved_at===x.retrieved_at_utc)x.technical_plan=p;}}catch{}state.feed=feed;tickerButtons();}
async function boot(){
 for(const file of ['current-research.json','lean-latest.json','committee-latest.json'])fetchJSON('https://raw.githubusercontent.com/samin110597-create/kratos-stock-intelligence/main/site/data/'+file,20000).then(r=>{for(const [symbol,record] of Object.entries(r.tickers||{})){for(const [key,engine] of Object.entries(record.engines||{})){if(!['operational','operational_historical'].includes(engine.status))continue;rememberResearch(symbol,key,record);}}if(state.ticker)render()}).catch(()=>{});

fetchJSON('./data/frameworks.json',20000).then(r=>{state.frameworks=r;if(state.ticker)render()}).catch(()=>{});fetchJSON('./data/research.json',10000).then(r=>{state.research=r;if(state.ticker&&state.tab==='accuracy')render()}).catch(()=>{});try{state.config=await fetchJSON('./config.json',10000)}catch{state.config={}};
 syncPrivateAccess();
 el('connection').textContent=state.config.same_origin_api||state.config.api_url?'On-demand Python analysis enabled. Any supported US/TSX ticker can be requested.':(state.config.hosting_reason||'Historical archive · Python hosting not connected');
 const archiveLoad=loadFeed().catch(()=>{});
 let previousSymbol=null;try{previousSymbol=sessionStorage.getItem('kratos-selected-research')}catch{}
 const chosen=new URLSearchParams(location.search).get('ticker')||previousSymbol;
 const enabled=!!(state.config.same_origin_api||state.config.api_url);
 if(!enabled)await archiveLoad;
 const first=chosen||'NVDA';
 if(new URLSearchParams(location.search).get('view')==='scanner'){openScanner(true);return;}
 await selectTicker(first,enabled,false);
}
if(el('archive-mode'))el('archive-mode').onchange=()=>selectTicker(state.selectedTicker||el('ticker').value||'NVDA',!el('archive-mode').checked,false);
document.querySelectorAll('.tab').forEach(b=>b.onclick=()=>{if(b.dataset.tab==='scanner'){openScanner(true);return;}const wasScanner=state.tab==='scanner';state.tab=b.dataset.tab;syncPrivateAccess();if(state.ticker)render();else if(wasScanner)selectTicker(state.selectedTicker||'NVDA',!el('archive-mode').checked,false);});
el('open-scanner').onclick=()=>openScanner(true);
el('search').onsubmit=e=>{e.preventDefault();selectTicker(el('ticker').value,!el('archive-mode').checked,!el('archive-mode').checked)};
setInterval(()=>refreshCurrent().catch(()=>{}),60000);
setInterval(()=>{if(document.hidden)return;if(state.tab==='scanner'){const s=state.scanner;if(s.auto&&!s.pending&&Date.now()-s.lastAttempt>=300000)runScanner();else if(!['scanner-custom','ticket-risk','ticket-cash'].some(id=>el(id)?.matches(':focus'))||!(s.result?.rows||[]).some(z=>scannerFresh(z)))renderScanner();}else if(state.ticker)render()},60000);
document.querySelectorAll('[data-companion]').forEach(button=>button.onclick=()=>{const frame=el('companion-frame');frame.src=button.dataset.companion;frame.title=button.textContent.trim();frame.hidden=false;});
if(el('close-companion'))el('close-companion').onclick=()=>{const frame=el('companion-frame');frame.hidden=true;frame.removeAttribute('src');};
boot();

function frameworkView(x){
 const names={openbb:'OpenBB',qlib:'Microsoft Qlib',tradingagents:'TradingAgents',vectorbt:'VectorBT',lean:'QuantConnect LEAN'};
 const record=state.engines[state.ticker]?.[state.tab]||state.archives[state.ticker]?.[state.tab]||state.frameworks?.tickers?.[state.ticker];
 const engine=record?.engines?.[state.tab];
 const archiveBase='https://github.com/samin110597-create/kratos-stock-intelligence/';
 const folder={lean:'lean-runs',tradingagents:'committee-runs'}[state.tab]||'framework-runs';
 const archiveURL=record?.requestSession
  ?archiveBase+'blob/main/site/data/requested/'+encodeURIComponent(x.ticker)+'/'+encodeURIComponent(record.requestSession)+'/'+state.tab+'.json'
  :archiveBase+'tree/main/site/data/'+folder;
 const reasons={qlib:'Press Analyze to request a Qlib experiment for this ticker. The worker needs enough completed daily bars to train and evaluate both models.',openbb:'Financial statements have not completed for this request. The separate company facts remain available below; a statement-provider failure does not establish that the company has no financial data.',tradingagents:'No completed TradingAgents report is available for this ticker. Press Analyze to request the committee. Its analysts and debate run in the background.',lean:'No completed LEAN simulation is available for this ticker. Press Analyze to request the offline simulation for this ticker.'};
 const requested=requestStatus(x,state.tab);
 const pending=state.enginePending[state.ticker]?.[state.tab];
 let out=pending?card('Calculating upstream research','<p>This ticker is being processed. Results appear when the real engine finishes.</p>'):'';
 if(requested)out+=card('Requested research',esc(requested));
 out+=card(names[state.tab]+' · Integration status',line('Upstream engine',['operational','operational_historical'].includes(engine?.status)?(state.tab==='openbb'?'STATEMENTS RETRIEVED':'RUN COMPLETED · historical research'):(pending?'CALCULATING':state.engines[state.ticker]?.[state.tab]?'REQUEST FAILED · retry available':requested?'SEE REQUEST STATUS ABOVE':'NOT YET RUN FOR THIS TICKER'))+'<p>'+esc(['operational','operational_historical'].includes(engine?.status)?'Executed with the actual upstream package. Check the input dates below; historical tests do not establish a live trading edge.':(pending?'Waiting for the real engine. No result has been claimed.':((['lean','tradingagents','openbb','qlib'].includes(state.tab)?reasons[state.tab]:engine?.reason)||reasons[state.tab]||'No completed upstream run is available for this ticker.')))+'</p>');
 if(['operational','operational_historical'].includes(engine?.status)){
  // Never silently attach an archived backtest to a newer live ticker response.
  if(!['openbb','tradingagents'].includes(state.tab)&&record.data_last_session!==x.last_closed_bar_date)out+=card('Older historical experiment','<p>This experiment uses a different dataset date. It is historical evidence only and does not describe the current ticker price.</p>');
  out+=card('Historical dataset · not today’s forecast',line(state.tab==='openbb'?'Latest statement period':state.tab==='tradingagents'?'Research date (not a verified quote time)':'Data through',record.data_last_session||record.research_date||'Not recorded')+line('Source',record.source)+line('Data retrieved',when(record.source_retrieved_at_utc))+line('Calculated',when(record.calculated_at_utc))+line('Framework version',engine.version)+'<p>'+esc(engine.method)+'</p><p class="hint">Input SHA-256: '+esc(record.input_sha256)+'</p>');
  if(state.tab==='qlib')out+=qlibDetails(engine,record,x.currency)+card('Out-of-sample model comparison',line('Held-out sessions',engine.test_samples)+line('Qlib mean absolute return error',val(engine.return_mae*100,3)+' percentage points')+line('No-change baseline error',val(engine.no_change_mae*100,3)+' percentage points')+line('Improvement over no-change',val(engine.skill_vs_no_change*100,2)+'%')+line('Historical direction accuracy',val(engine.direction_accuracy*100,1)+'%')+'<p class="hint">Negative improvement means the model was worse than predicting no change. This small test does not establish a reliable trading edge.</p>');
  if(state.tab==='tradingagents')out+=committeeDetails(engine,x)+card('AI committee · verification boundary','<p>The actual upstream committee completed. Its generated opinions are not independently verified and are not used to issue a buy/sell instruction.</p><a href="'+esc(archiveURL)+'">Inspect full debate and risk discussion in the audit archive</a>');
  if(state.tab==='lean')out+=card('LEAN simulation results',Object.entries(engine.statistics||{}).filter(([k])=>['Total Orders','Net Profit','Drawdown','Start Equity','End Equity','Average Win','Average Loss','Win Rate','Total Fees'].includes(k)).map(([k,v])=>line(k,v)).join(''));
  if(state.tab==='vectorbt')out+=card('Measured historical strategy results',line('Net total return',val(engine.total_return*100,2)+'%')+line('Maximum drawdown',val(engine.max_drawdown*100,2)+'%')+line('Buy and hold price return (before costs)',num(engine.buy_hold_price_return)?val(engine.buy_hold_price_return*100,2)+'%':'Unavailable')+line('Closed trades',engine.closed_trades)+line('Closed-trade win rate',num(engine.win_rate)?val(engine.win_rate*100,1)+'%':'No closed trades')+line('Costs per fill','0.10% fee + 0.05% slippage')+equityChart(engine.equity));
  out+=card('Limits & reproducibility',(engine.limitations||[]).map(v=>'<p>'+esc(v)+'</p>').join('')+(state.engines[state.ticker]?.[state.tab]?'<p class="hint">This on-demand result is cached temporarily; it has not been saved to the durable forecast archive.</p>':'<a href="'+esc(archiveURL)+'">Inspect immutable historical run files</a>'));
 }
 if(state.tab==='openbb'&&engine?.statements)out+=statementView(engine);
 if(state.tab==='openbb')out+=card('Preserved Kratos financial facts',(x.fundamentals?.facts||[]).map(z=>line(z.label,z.value)).join('')||'<p>No financial facts available.</p>');
 if(state.tab==='tradingagents'&&!engine?.reports)out+=card('Existing deterministic context · not AI debate','<p>'+esc((x.technical_plan||x.decision||{}).summary||'No summary available.')+'</p><p>News catalysts and bullish/bearish AI debate are unavailable.</p>');
 if(state.tab==='vectorbt')out+=card('Kratos price structure · custom calculations',candles(x.technical?.candles?.['1D']||[],[],null)+'<p>Use Technicals for FVGs, RSI, volume and liquidity diagnostics. These custom calculations are separate from the upstream VectorBT backtest.</p>');
 return out;
}
function equityChart(points){
 if(!points?.length)return '';
 const values=points.map(p=>p.value);const lo=Math.min(...values),hi=Math.max(...values),range=hi-lo||1;
 const xy=points.map((p,i)=>(40+i*630/Math.max(1,points.length-1))+','+(215-(p.value-lo)/range*170)).join(' ');
 return '<svg class="chart" viewBox="0 0 710 260" role="img" aria-label="Historical simulated portfolio value"><text x="20" y="22">Portfolio value · starting capital 10,000</text><polyline points="'+xy+'" fill="none" stroke="#73d9e5" stroke-width="2"/><text x="40" y="245">'+esc(points[0].time.slice(0,10))+'</text><text x="560" y="245">'+esc(points.at(-1).time.slice(0,10))+'</text></svg>';
}

function currentResult(x,now=Date.now()){
 const report=x.timeframe_report;const checked=Date.parse(report?.checked_at_utc);
 const f=freshness(x,now);
 return Number.isFinite(checked)&&now>=checked&&now-checked<=900000&&
 ['1H','4H','1D','1W'].every(tf=>report.timeframes?.[tf]?.freshness==='LATEST_COMPLETED')&&
 f.status.indexOf('UNVERIFIED')<0&&(!f.open||f.live)&&!x.refresh_failed;
}
function renderUnavailable(reason){
 if(state.tab==='scanner'){renderScanner();return;}
 el('dashboard').hidden=false;el('intro').hidden=true;
 notify(reason,true);
 el('kpis').innerHTML=['1 hour','4 hours','Daily','Weekly'].map(tf=>stat(tf,'UNAVAILABLE','Awaiting verified current candles')).join('');
 el('view').innerHTML=card('No current analysis issued','<p>'+esc(reason)+'</p><p>Fresh results require a reachable Python service and current provider data. No archived price has been substituted. The optional archive view is labeled historical.</p>');
}
function timeframeCards(x){
 const report=x.timeframe_report;const archive=!!el('archive-mode')?.checked;
 const plan=x.technical_plan||x.decision||{};const moneyHere=v=>money(v,x.currency);
 let html=card(archive?'Historical timeframe comparison':report?.verdict||'Timeframe data unavailable','<p>'+esc(archive?'These observations belong to the dated archive and are not current market analysis.':report?.summary||'No current combined direction is established.')+'</p>'+(x.data_changed===false?'<p>Underlying market observations are unchanged since the previous request.</p>':''));
 html+='<div class="grid two">'+['1H','4H','1D','1W'].map(tf=>{
  const r=report?.timeframes?.[tf];const old=plan.timeframes?.[tf]||{};
  const s=r||{trend:archive?x.technical?.trends?.[tf]:'UNAVAILABLE',structure:old.state,explanation:old.explanation,support:old.support,resistance:old.resistance};
  return card({'1H':'1 hour','4H':'4 hours','1D':'Daily','1W':'Weekly'}[tf],badge(s.trend||'UNAVAILABLE')+line('Price structure',s.structure||'Unavailable')+'<p>'+esc(s.explanation||'Not enough verified data.')+'</p>'+line(r?'Candle closed at':'Archived candle label',r?when(r.bar_closed_at_utc):when(old.asof))+line('RSI (14)',val(s.rsi))+line('Volume / prior average',val(s.volume_ratio))+line('Nearest support',moneyHere(s.support?.[0]?.price))+line('Nearest resistance',moneyHere(s.resistance?.[0]?.price)));
 }).join('')+'</div>';
 return html;
}

async function loadEngines(t,id){
 state.enginePending[t]={openbb:true,vectorbt:true};
 state.engines[t]={};
 await Promise.all(['openbb','vectorbt'].map(async engine=>{
  try {const record=await fetchEngine(t,engine,id);
   if(id!==state.request)return;
   if(record.symbol!==t)throw Error('Ticker mismatch');
   state.engines[t][engine]=record;
  }catch(e){if(id!==state.request)return;state.engines[t][engine]={symbol:t,engines:{[engine]:{status:'unavailable',reason:'Research unavailable: '+e.message}}};}
  finally{if(id===state.request){state.enginePending[t][engine]=false;if(state.ticker===t)render();}}
 }));
}
function statementView(engine){
 const preferred=['date','period_ending','fiscal_period','reported_currency','total_revenue','operating_revenue','cost_of_revenue','gross_profit','operating_income','net_income','diluted_earnings_per_share','total_assets','total_liabilities','total_liabilities_net_minority_interest','total_equity','stockholders_equity','total_common_equity','total_equity_non_controlling_interests','current_liabilities','total_non_current_liabilities_net_minority_interest','total_equity_gross_minority_interest','total_debt','cash_cash_equivalents_and_short_term_investments','operating_cash_flow','capital_expenditure','free_cash_flow'];
 return Object.entries(engine.statements).map(([name,rows])=>{
  const keys=preferred.filter(k=>rows.some(r=>r[k]!=null));
  return card('OpenBB · '+name+' statements','<p>Source: '+esc(engine.source)+' · Retrieved '+esc(when(engine.retrieved_at_utc))+'</p><div style="overflow:auto"><table><thead><tr>'+keys.map(k=>'<th>'+esc(k.replaceAll('_',' '))+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+keys.map(k=>'<td>'+esc(num(r[k])?val(r[k]):r[k]??'Unavailable')+'</td>').join('')+'</tr>').join('')+'</tbody></table></div><p class="hint">Statement currency is unverified when no currency field is supplied. Amounts are provider-reported units; missing fields are not zero.</p>');
 }).join('');
}
function integratedView(x){
 const live=state.engines[x.ticker]||{},historic=state.frameworks?.tickers?.[x.ticker];
 let body='<p>Read the evidence in this order: data quality, business results, price structure, model tests, then risk. Agreement between engines is not a calibrated probability.</p>';
 const labels={openbb:'OpenBB · business statements',qlib:'Qlib · prediction testing',tradingagents:'TradingAgents · AI debate',vectorbt:'VectorBT · strategy testing',lean:'LEAN · execution simulation'};
 for(const [key,label] of Object.entries(labels)){
  const record=live[key]||state.archives[x.ticker]?.[key]||historic,e=record?.engines?.[key];
  body+=line(label,state.enginePending[x.ticker]?.[key]?'Calculating for '+x.ticker:e?.status==='operational'?'Statements retrieved':e?.status==='operational_historical'?'Historical research · '+(record.data_last_session||record.research_date):requestStatus(x,key)||'No completed research for this ticker');
 }
 body+='<p><b>What this means for a trade:</b> a trend describes what prices have done. A backtest measures one fixed rule in the past. Neither proves what happens next. Check the engine tabs for evidence and assumptions.</p>';
 return card('One ticker · integrated evidence',body)+card('Learn from this chart','<p><b>1H:</b> short-term movement. <b>4H:</b> the broader intraday setup. <b>Daily:</b> swing context. <b>Weekly:</b> the larger trend. A short-term bounce can occur during a longer-term decline.</p><p><b>Support / resistance:</b> observed price levels, not promises. <b>RSI:</b> recent momentum, not a standalone buy signal. <b>Drawdown:</b> the largest simulated loss from a previous portfolio peak.</p><p><b>Before considering a setup:</b> check the source time, the condition that would confirm the idea, the price that would invalidate it, and whether the historical strategy beat a simple baseline after costs. Missing evidence means the conclusion remains unverified.</p>');
}

async function fetchEngine(t,engine,id){
 for(let attempt=0;attempt<3;attempt++){
  if(id!==state.request)throw Error('Ticker changed; old request discarded');
  try{return await fetchJSON(apiBase()+'/api/engine/'+engine+'?symbol='+encodeURIComponent(t),90000);}
  catch(error){if(attempt===2||![undefined,429,502,503,504].includes(error.status))throw error;
   await new Promise(resolve=>setTimeout(resolve,error.status===429?60000:15000));}
 }
}

function qlibDetails(engine,record,currency){
 const moneyHere=v=>money(v,currency);
 let html=card('How to use this model','<p>Compare forecast error with predicting no change. A negative improvement means the model did worse. Check each chronological period: one good average can hide weak periods. The primary ridge model is fixed in advance, not switched to whichever model looks best afterward.</p>');
 if(engine.model_comparison)html+=card('Models tested on identical unseen sessions','<div style="overflow:auto"><table><thead><tr><th>Model</th><th>Sessions</th><th>Average error</th><th>Improvement vs no change</th><th>Direction correct</th></tr></thead><tbody>'+Object.entries(engine.model_comparison).map(([name,m])=>'<tr><td>'+esc(name)+'</td><td>'+esc(m.test_samples)+'</td><td>'+val(m.return_mae*100,3)+' pp</td><td>'+val(m.skill_vs_no_change*100,2)+'%</td><td>'+(num(m.direction_accuracy)?val(m.direction_accuracy*100,1)+'%':'No direction predicted')+'</td></tr>').join('')+'</tbody></table></div>');
 if(record.refresh_failure?.retained_prior_result)html+=card('Latest refresh failed',line('Attempted',when(record.refresh_failure.attempted_at_utc))+line('Showing last successful dataset',record.data_last_session)+'<p>The forecast below retains its original issue date.</p>');
 const f=engine.experimental_forecast;
 if(f)html+=card('Recorded experimental next-session estimate',line('Based on completed session',f.asof?.slice(0,10))+line('Created',when(record.calculated_at_utc))+line('Reference close',moneyHere(f.reference_close))+line('Predicted close-to-close change',val(f.predicted_return*100,3)+'%')+line('Implied next-session close',moneyHere(f.reference_close*(1+f.predicted_return)))+'<p>This is a dated model estimate, not a current quote, entry price or guaranteed target. It is not reissued when this page refreshes. Forecasts created after the outcome session opened are excluded from clean forward accuracy.</p>');
 if(engine.chronological_folds)html+=card('Does performance hold across time?','<div style="overflow:auto"><table><thead><tr><th>Period</th><th>Sessions</th><th>Model error</th><th>No-change error</th><th>Direction correct</th></tr></thead><tbody>'+engine.chronological_folds.map(f=>'<tr><td>'+esc(f.first_date.slice(0,10)+' to '+f.last_date.slice(0,10))+'</td><td>'+f.samples+'</td><td>'+val(f.return_mae*100,3)+' pp</td><td>'+val(f.no_change_mae*100,3)+' pp</td><td>'+val(f.direction_accuracy*100,1)+'%</td></tr>').join('')+'</tbody></table></div>');
 return html;
}
function committeeNumber(text){
 const match=String(text).trim().match(/^(?:US\$|CA\$|\$)?([\d,.]+)\s*([TBMK]?)(?:\s+(?:USD|CAD))?$/i);
 if(!match)return null;
 return Number(match[1].replaceAll(',',''))*({T:1e12,B:1e9,M:1e6,K:1e3}[match[2].toUpperCase()]||1);
}
function committeeDisagreements(report,facts){
 const mismatches=[];
 for(const [pattern,label] of [[/market cap(?:italization)?(?: \(TTM\))?[:*\s]+(\$?[\d,.]+\s*[TBMK]?)/i,'Market capitalization'],[/revenue \(ttm\)[:*\s]+(\$?[\d,.]+\s*[TBMK]?)/i,'Revenue (ttm)']]){
  const claim=String(report||'').match(pattern);
  const fact=facts.find(f=>f.label===label);
  if(!claim||!fact)continue;
  const claimed=committeeNumber(claim[1]),provider=committeeNumber(fact.value);
  if(claimed>0&&provider>0&&Math.max(claimed/provider,provider/claimed)>=5)
   mismatches.push(label+' — committee: '+claim[1].trim()+', displayed provider figure: '+fact.value);
 }
 return mismatches;
}
function committeeDetails(engine,x){
 const reports=engine.reports||{};
 const labels={market_report:'Market analyst',fundamentals_report:'Business analyst',investment_debate_state:'Bullish and bearish debate',risk_debate_state:'Risk committee',investment_plan:'Research manager',trader_investment_plan:'Trading proposal',final_trade_decision:'Final AI opinion — unverified'};
 const discrepancies=committeeDisagreements(reports.fundamentals_report,x.fundamentals?.facts||[]);
 const warning=discrepancies.length?card('Conflicting figures · trading conclusion withheld',discrepancies.map(d=>'<p>'+esc(d)+'</p>').join('')+'<p>These values differ by at least fivefold. Check reporting dates and source statements. The full original opinion remains in the audit archive.</p>'):'';
 return warning+card('Read the actual committee discussion','<p>These are generated opinions from the named model. Check every factual claim against the data tabs. A completed discussion does not mean the proposed trade works.</p>')+Object.entries(reports).filter(([key,v])=>v&&(!discrepancies.length||!['final_trade_decision','trader_investment_plan','investment_plan'].includes(key))).map(([key,value])=>card(labels[key]||key,'<details><summary>Read '+esc(labels[key]||key)+'</summary><div style="white-space:pre-wrap;overflow-wrap:anywhere">'+esc(typeof value==='string'?value:JSON.stringify(value,null,2))+'</div></details>')).join('');
}


function requestStatus(x,engine){
 const ticket=state.tickets[x.ticker];
 if(!backgroundEngines.includes(engine)||!ticket||ticket.session!==x.last_closed_bar_date)return '';
 if(ticket.status==='full')return 'Research intake is full. Retry Analyze later.';
 if(ticket.status==='intake_unavailable')return 'Research intake is temporarily unavailable. Retry Analyze.';
 return ticket[engine]||'Request received by the Space. GitHub intake is scheduled every 15 minutes. Research workers check twice an hour. This tab retries intake during its regular refresh until GitHub confirms collection.';
}
async function optionalResearchFile(url){
 try{return await fetchJSON(url,20000);}catch(e){if(e.status===404||e instanceof SyntaxError)return null;throw e;}
}
async function loadRequested(symbol,id){
 const ticket=state.tickets[symbol];if(!ticket||ticket.status!=='received')return;
 const url='https://raw.githubusercontent.com/samin110597-create/kratos-stock-intelligence/main/site/data/requested/'+encodeURIComponent(symbol)+'/'+encodeURIComponent(ticket.session)+'/';
 try{
  const receipt=await optionalResearchFile(url+'request.json');
  if(!receipt||receipt.symbol!==symbol||receipt.session!==ticket.session||id!==state.request)return;
  ticket.saved=true;
  await Promise.all(backgroundEngines.map(async engine=>{
   const result=await optionalResearchFile(url+engine+'.json');
   if(id!==state.request||ticket!==state.tickets[symbol])return;
   if(result?.symbol===symbol&&result.engines?.[engine]?.status==='operational_historical'){
    rememberResearch(symbol,engine,result,ticket.session);
    ticket[engine]='Completed for '+symbol+' · '+when(result.calculated_at_utc);
   }else{
    const failed=await optionalResearchFile(url+engine+'-failure.json');
    ticket[engine]=failed?(failed.attempts>=3?'Three attempts failed. Inspect GitHub Actions for provider or engine errors.':'Worker attempt failed. Another attempt is eligible after one hour.'):'Saved on GitHub. Waiting for a completed '+engine+' result.';
   }
  }));
  if(id===state.request&&state.ticker===symbol)render();
 }catch{if(id===state.request&&state.ticker===symbol){for(const e of backgroundEngines)ticket[e]??='Request received. Could not check GitHub for completion.';render();}}
}
setInterval(()=>{if(!document.hidden&&state.tickets[state.ticker])loadRequested(state.ticker,state.request)},120000);

function rememberResearch(symbol,engine,record,requestSession){
 if(record?.symbol!==symbol||record.engines?.[engine]?.status!=='operational_historical')return;
 state.archives[symbol]??={};
 const prior=state.archives[symbol][engine];
 const date=String(record.data_last_session||record.research_date||'');
 const priorDate=String(prior?.data_last_session||prior?.research_date||'');
 if(!prior||date>priorDate||(date===priorDate&&Date.parse(record.calculated_at_utc)>=Date.parse(prior.calculated_at_utc)))state.archives[symbol][engine]=requestSession?{...record,requestSession}:record;
}
async function restoreRequested(symbol,id){
 const base='https://raw.githubusercontent.com/samin110597-create/kratos-stock-intelligence/main/site/data/requested/'+encodeURIComponent(symbol)+'/';
 await Promise.allSettled(backgroundEngines.map(async engine=>{
  const ptr=await optionalResearchFile(base+'latest-'+engine+'.json');
  if(id!==state.request||ptr?.symbol!==symbol||!/^\d{4}-\d{2}-\d{2}$/.test(ptr.session))return;
  const record=await optionalResearchFile(base+ptr.session+'/'+engine+'.json');
  if(id===state.request&&record?.symbol===symbol){rememberResearch(symbol,engine,record,ptr.session);if(state.ticker===symbol)render();}
 }));
}
