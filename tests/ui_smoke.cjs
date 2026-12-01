// DOM integration tests. No fixture is saved into the public market-data files.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');
const html=fs.readFileSync('site/index.html','utf8');
const feed=JSON.parse(fs.readFileSync('site/data/snapshots.json','utf8'));
const research=JSON.parse(fs.readFileSync('site/data/research.json','utf8'));
(async()=>{
const dom=new JSDOM(html,{runScripts:'outside-only',url:'https://example.test/'});
const w=dom.window; const errors=[];
w.addEventListener('error',e=>errors.push(e.message));
w.fetch=async url=>({ok:true,json:async()=>String(url).includes('config.json')?{same_origin_api:false}:String(url).includes('frameworks.json')?JSON.parse(fs.readFileSync('site/data/frameworks.json','utf8')):String(url).includes('research.json')?research:String(url).includes('plans.json')?JSON.parse(fs.readFileSync('site/data/plans.json','utf8')):structuredClone(feed)});
w.AbortController=AbortController;
w.eval(fs.readFileSync('site/app.js','utf8')+'\nwindow.__test={selectTicker,freshness,state,currentResult,render,rememberResearch,refreshCurrent,scannerFresh,runScanner,openScanner,scannerTicket,ticketShares,renderScanner};');
await new Promise(r=>setTimeout(r,50));
assert.equal(w.document.getElementById('dashboard').hidden,false);
assert(!w.document.getElementById('kpis').textContent.includes('220.17'));
assert.match(w.document.getElementById('view').textContent,/No current analysis issued/);
w.document.getElementById('archive-mode').checked=true;
await w.__test.selectTicker('NVDA',false);
let visited=0;
for(const tab of w.document.querySelectorAll('.tab')){
 tab.click();if(['qlib','vectorbt'].includes(tab.dataset.tab)){assert.match(w.document.getElementById('view').textContent,/RUN COMPLETED/);assert(!w.document.getElementById('view').textContent.includes('No completed upstream run'));}if(['openbb','tradingagents','lean'].includes(tab.dataset.tab))assert.match(w.document.getElementById('view').textContent,/NOT YET RUN FOR THIS TICKER/);if(tab.dataset.tab==='forecast'){assert.match(w.document.getElementById('view').textContent,/The price plan/);assert.match(w.document.getElementById('view').textContent,/Historical re-analysis/);assert(!w.document.getElementById('view').textContent.includes('ATR ×'));}assert.equal(tab.getAttribute('aria-selected'),'true');assert(w.document.getElementById('view').textContent.length>30);visited++;
}
assert.equal(visited,14);assert.deepEqual(errors,[]);
// Display real engine states distinctly and safely render untrusted model text.
w.eval(`window.__test.state.tab='openbb';window.__test.state.enginePending.NVDA={openbb:true};window.__test.render()`);
assert.match(w.document.getElementById('view').textContent,/CALCULATING/);
assert(!w.document.getElementById('view').textContent.includes('NOT YET RUN'));
w.eval(`window.__test.state.enginePending.NVDA={};window.__test.state.tab='tradingagents';window.__test.state.archives.NVDA={tradingagents:{symbol:'NVDA',research_date:'2026-11-16',engines:{tradingagents:{status:'operational_historical',reports:{market_report:'<img src=x onerror=alert(1)>test discussion'}}}}};window.__test.render()`);
assert.match(w.document.getElementById('view').textContent,/test discussion/);
assert.equal(w.document.getElementById('view').querySelector('img'),null);
assert(!w.document.getElementById('view').textContent.includes('bullish/bearish AI debate are unavailable'));
w.eval(`window.__test.state.tab='qlib';window.__test.state.archives.NVDA.qlib={symbol:'NVDA',engines:{qlib:{status:'operational_historical',model_comparison:{Ridge:{test_samples:25,return_mae:0.02,skill_vs_no_change:-0.1,direction_accuracy:0.48}},chronological_folds:[]}}};window.__test.render()`);
assert.match(w.document.getElementById('view').textContent,/Models tested on identical unseen sessions/);
assert.match(w.document.getElementById('view').textContent,/-10/);

w.eval("window.__test.selectTicker('../etc/passwd',false)");assert.match(w.document.getElementById('status').textContent,/valid US or Canadian/);
await w.eval("window.__test.selectTicker('NOTCOVERED',false)");assert(w.document.getElementById('dashboard').hidden);
assert.match(w.document.getElementById('status').textContent,/no published snapshot/);
const status=w.eval(`window.__test.freshness({analysis_version:'rules-v2.0.0',minute_bar_utc:'2026-12-25T16:00:00Z',session_schedule:[{date:'2026-12-24',open_utc:'2026-12-24T14:30:00Z',close_utc:'2026-12-24T18:00:00Z'},{date:'2026-12-28',open_utc:'2026-12-28T14:30:00Z',close_utc:'2026-12-28T21:00:00Z'}]},Date.parse('2026-12-25T16:01:00Z'))`);
assert.equal(status.open,false);assert.equal(status.live,false);
const future=w.eval(`window.__test.freshness({analysis_version:'rules-v2.0.0',minute_bar_utc:'2026-10-19T15:05:00Z',session_schedule:[{date:'2026-10-19',open_utc:'2026-10-19T13:30:00Z',close_utc:'2026-10-19T20:00:00Z'}]},Date.parse('2026-10-19T15:00:00Z'))`);
assert.equal(future.live,false);
// Hosted path: an arbitrary ticker must call the backend with the service token.
w.document.getElementById('archive-mode').checked=false;
w.__test.state.config={api_url:'https://backend.example.test',personal_access_required:true};
let requested=0;
w.fetch=async (url,options)=>{requested++;assert.equal(url,'https://backend.example.test/api/analyze?symbol=AAPL&require_fresh=true');assert.equal(options.headers.Authorization,'Bearer fixture-token');const x=structuredClone(feed.tickers.NVDA);x.ticker='AAPL';return {ok:true,json:async()=>({ticker:x})};};
await w.__test.selectTicker('AAPL');assert.equal(requested,0);assert.match(w.document.getElementById('status').textContent,/access token/);
w.document.getElementById('access-token').value='fixture-token';
await w.__test.selectTicker('AAPL');assert.equal(requested,1);assert.equal(w.document.getElementById('dashboard').hidden,false);assert.match(w.document.getElementById('status').textContent,/AAPL/);
assert.equal(w.__test.currentResult(feed.tickers.NVDA),false);
// Clicking the real form is the opt-in for public background work. Normal page loads stay read-only.
w.document.getElementById('archive-mode').checked=false;
w.document.getElementById('ticker').value='TSX:SHOP';
let submitted=[];
w.fetch=async url=>{
 submitted.push(String(url));
 const x=structuredClone(feed.tickers.NVDA);
 x.ticker='SHOP.TO';
 return {ok:true,json:async()=>({ticker:x,research_request:'received'})};
};
w.document.getElementById('search').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
await new Promise(resolve=>setTimeout(resolve,20));
assert(submitted.some(url=>url.endsWith('symbol=SHOP.TO&require_fresh=true&request_research=true')));
assert.equal(w.__test.state.tickets['SHOP.TO'].status,'received');
assert.equal(w.__test.state.selectedTicker,'SHOP.TO');
assert(!w.__test.state.feed.tickers['SHOP.TO']); // live requests never rewrite the historical archive
assert.equal(w.__test.state.liveTickers['SHOP.TO'].ticker,'SHOP.TO');
w.__test.rememberResearch('SHOP.TO','qlib',{symbol:'NVDA',engines:{qlib:{status:'operational_historical'}}});
assert(!w.__test.state.archives['SHOP.TO']?.qlib);
// A failed current request must not substitute a snapshot; automatic retry keeps the symbol.
w.fetch=async ()=>({ok:false,status:422,json:async()=>({detail:'Provider rejected symbol'})});
await w.__test.selectTicker('AAPL');
assert.equal(w.__test.state.selectedTicker,'AAPL');
assert.equal(w.__test.state.ticker,null);
assert.match(w.document.getElementById('view').textContent,/No current analysis issued/);
let retries=0;w.fetch=async url=>{retries++;assert.match(url,/symbol=AAPL&require_fresh=true$/);const x=structuredClone(feed.tickers.NVDA);x.ticker='AAPL';return {ok:true,json:async()=>({ticker:x})};};
Object.defineProperty(w.document,'hidden',{value:false,configurable:true});
await w.__test.refreshCurrent(w.__test.state.lastAttempt+61000);
assert.equal(retries,1);assert.equal(w.__test.state.ticker,'AAPL');
w.document.getElementById('archive-mode').checked=true;
await w.__test.refreshCurrent(w.__test.state.lastAttempt+600000);assert.equal(retries,1);
assert.equal(w.__test.scannerFresh({bar_closed_at_utc:'2026-12-01T15:00:00Z',market_close_utc:'2026-12-01T21:00:00Z'},Date.parse('2026-12-01T15:06:00Z')),false);
assert.equal(w.__test.scannerFresh({bar_closed_at_utc:'2026-12-01T15:00:00Z',market_close_utc:'2026-12-01T21:00:00Z'},Date.parse('2026-12-01T15:01:00Z')),true);
// Conditional exact-price ticket; fixture only, never live market data.
const now=Date.now();const row={ticker:'AAPL',currency:'USD',setup:'Test setup',status:'IN_ENTRY_ZONE',price:100,entry_low:99.9,entry_high:100.1,stop:98,target1:105,target2:108,bar_closed_at_utc:new Date(now-30000).toISOString(),market_close_utc:new Date(now+3600000).toISOString(),rr:2.04,risk_pct:2.1,score:60,relative_volume:1.3,relative_strength_20d:.04};
const t=w.__test.scannerTicket(row,now);assert.equal(t.entryLimit,100.1);assert.equal(t.stop,98);assert.equal(t.target1,105);assert.equal(t.entryTrigger,null);assert(w.__test.ticketShares(t,'100','5000')>0);assert.equal(w.__test.ticketShares(t,'','5000'),null);
assert.equal(w.__test.scannerTicket(row,now+400000),null);
assert.equal(w.__test.scannerTicket({...row,price:99.5,status:'WAIT_FOR_TRIGGER'},now).entryTrigger,99.9);
assert.equal(w.__test.scannerTicket({...row,target1:101},now),null);
w.__test.state.tab='scanner';w.__test.state.scanner.result={rows:[row],scope:'us',status:'COMPLETE',daily_checked:1,requested_count:1,open_count:1,daily_unavailable:0,daily_candidates:1,intraday_checked:1,qualified_count:1,completed_at_utc:new Date(now).toISOString()};
w.__test.renderScanner();assert.match(w.document.getElementById('view').textContent,/Trade plan · exact order parameters/);assert.match(w.document.getElementById('view').textContent,/Protective stop trigger/);assert(w.document.getElementById('ticket-risk'));
assert.match(w.document.getElementById('scanner-scope').textContent,/Core watchlist only/);
console.log(JSON.stringify({tabs:visited,uncaughtErrors:errors.length,invalidSymbols:'pass',unknownTicker:'pass',holiday:'pass',futureTimestamp:'pass'}));
dom.window.close();
})().catch(e=>{console.error(e);process.exit(1)});
