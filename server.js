import express from "express";
import {WebSocketServer,WebSocket} from "ws";
import {createServer} from "node:http";
import {createAlerts} from "./alerts.js";
import {createBuyZone} from "./buyzone.js";
import {createRadar} from "./radar.js";
import {createDaily} from "./dailybase.js";
import {createSetups} from "./setups.js";
import {createPumpLab} from "./pumplab.js";
import {createAiList} from "./ailist.js";
import {createMcap} from "./mcap.js";
import {createGainers} from "./gainers.js";
import {createHunt} from "./hunt.js";
import {createNextra} from "./nextra.js";
import {replay as whyReplay} from "./whynot.js";
import {createFlow} from "./flow.js";
import {createPulse} from "./pulse.js";
import {createLive} from "./live.js";
import zlib from "node:zlib";
import {monitorEventLoopDelay} from "node:perf_hooks";
import fs from "node:fs";

const app=express(),server=createServer(app),wss=new WebSocketServer({noServer:true,perMessageDeflate:{threshold:1024}});
const PORT=Number(process.env.PORT||3000);
/* JSON answers of /api/* are sent gzip-compressed when the browser accepts it (the market snapshot is ~300 KB, a candle answer ~30 KB) */
const gzCache=new Map();let gzBytes=0;
app.use((req,res,next)=>{
  if(!req.path.startsWith("/api/")||!/\bgzip\b/.test(req.headers["accept-encoding"]||""))return next();
  res.json=o=>{const body=Buffer.from(JSON.stringify(o));res.set("Vary","Accept-Encoding");res.type("json");
    if(body.length<1400)return res.end(body);
    /* identical answers (many tabs polling the same thing) are compressed once: zlib runs on the thread pool and eats the tiny CPU quota */
    const key=req.originalUrl,hit=gzCache.get(key);
    if(hit&&hit.body.equals(body)){hit.at=Date.now();res.set("Content-Encoding","gzip");return res.end(hit.z);}
    zlib.gzip(body,{level:1},(e,z)=>{if(e)return res.end(body);
      gzBytes+=z.length+body.length-(hit?hit.z.length+hit.body.length:0);gzCache.set(key,{body,z,at:Date.now()});
      if(gzBytes>3e6||gzCache.size>40){const old=[...gzCache.entries()].sort((a,b)=>a[1].at-b[1].at);
        for(const [k,v] of old){if(gzBytes<=1.5e6&&gzCache.size<=24)break;gzCache.delete(k);gzBytes-=v.z.length+v.body.length;}}
      res.set("Content-Encoding","gzip");res.end(z);});return res;};
  next();});
/* one stray error in a background job must not restart the whole app: log it and carry on (counted in /api/health as crashesCaught) */
let crashesCaught=0,lastCrash="";
for(const ev of["uncaughtException","unhandledRejection"])process.on(ev,e=>{crashesCaught++;lastCrash=ev+": "+String((e&&e.stack)||e).slice(0,400);console.error("[caught, not restarting]",lastCrash);});
setInterval(()=>{const m=process.memoryUsage();console.log("[mem] rss "+Math.round(m.rss/1048576)+" MB, heap "+Math.round(m.heapUsed/1048576)+" MB");},300000).unref();
/* how late the server answers because it was busy (shown in /api/health as loopLagMs) */
const lagH=monitorEventLoopDelay({resolution:20});lagH.enable();let lagNow={p50:0,p99:0,max:0};
setInterval(()=>{lagNow={p50:Math.round(lagH.percentile(50)/1e6),p99:Math.round(lagH.percentile(99)/1e6),max:Math.round(lagH.max/1e6)};lagH.reset();},10000).unref();
const BASE=process.env.MEXC_REST_URL||"https://api.mexc.com";
const FUT=process.env.MEXC_FUTURES_URL||"https://contract.mexc.com";

/* ---- configuration -------------------------------------------------------------------------
   MEXC allows 300 request-weight per 10s per IP and bans IPs that keep hitting 429s, so every
   spot REST call goes through one shared pacer. MEXC_RATE = weight per second (default 15 = half
   the allowance). SCREENER_MAX_COINS limits the universe ("all" or unset = every USDT pair);
   the legacy SCREENER_COINS variable is ignored because it used to cap the universe at 100. */
const RATE=Math.max(2,Number(process.env.MEXC_RATE||15)),RATE_BOOT=Math.max(RATE,Number(process.env.MEXC_RATE_BOOT||20)); // faster only while the first RSI history is loading
const parseLimit=v=>{const s=String(v??"").trim().toLowerCase();if(!s||s==="all")return Infinity;const n=Number(s);return Number.isFinite(n)&&n>0?Math.floor(n):Infinity;};
const MAX_COINS=parseLimit(process.env.SCREENER_MAX_COINS);
const MIN_VOLUME=Math.max(0,Number(process.env.SCREENER_MIN_VOLUME||0));
/* 1m and 5m candles go stale every few minutes. The most liquid coins get real candles re-downloaded on every close;
   all other coins are seeded once and then driven by the 15s ticker (a synthetic candle per period), with a full
   re-download every RESYNC minutes so the approximation never drifts. Every coin therefore has every timeframe. */
const FAST={"1m":Number(process.env.SCREENER_1M_COINS||150),"5m":Number(process.env.SCREENER_5M_COINS||500)};
const RESYNC={"1m":Math.max(3,Number(process.env.SCREENER_1M_RESYNC_MIN||15))*6e4,"5m":Math.max(5,Number(process.env.SCREENER_5M_RESYNC_MIN||30))*6e4};

const TF=["1m","5m","15m","1h","4h","12h","1d","2d","3d","1w"];
const TF_MS={"1m":6e4,"5m":3e5,"15m":9e5,"1h":36e5,"4h":144e5,"12h":432e5,"1d":864e5,"2d":1728e5,"3d":2592e5,"1w":6048e5};
const REST_TF={"1m":"1m","5m":"5m","15m":"15m","1h":"60m","4h":"4h","1d":"1d","1w":"1W"};
const LOAD_ORDER=["4h","1h","1d","15m","1w","5m","1m"]; // bootstrap priority: default view first
const FREST_TF={"1m":"Min1","5m":"Min5","15m":"Min15","1h":"Min60","4h":"Hour4","1d":"Day1","1w":"Week1"};
const FRATE=Math.max(2,Number(process.env.MEXC_FUT_RATE||8));                       // futures REST calls per second (MEXC allows about 10/s on klines)
const PERIOD=14,MAXC=120;

const state={status:"BOOTING",coins:new Map(),universe:[],lastUpdate:0,liveMarkets:0,errors:[],
  oi:{contracts:0,matched:0,updatedAt:0},progress:{loaded:0,total:0,percent:0}};
const clients=wss.clients,inflight=new Set(),retryAt=new Map(),seen=new Set(),newListings=[];
let universeReady=false;
let lastContractsTry=0,backoffUntil=0,dirty=false,contractMeta=new Map(),contractInfo=new Map(),spotSet=null,spotAt=0,curSrc=null,fBackoff=0,fNext=0;
const fut={ok:0,fail:0,lastErr:"",shape:""};                                       // futures candle health: lets the server fall back to spot if the futures candle API never works

/* Every deploy gets a BUILD id. index.html is served fresh (never cached) with that id on every script/style URL, so a browser
   can never mix an old script with a new page — the website, the installed web app and a phone always run the same version. */
const BUILD=String(process.env.RAILWAY_DEPLOYMENT_ID||process.env.RAILWAY_GIT_COMMIT_SHA||Date.now().toString(36)).replace(/[^\w]/g,"").slice(0,12);
let indexHtml="";try{indexHtml=fs.readFileSync(new URL("./public/index.html",import.meta.url),"utf8").replaceAll("__BUILD__",BUILD);}catch(e){console.error("index.html missing",e.message);}
const sendIndex=(_q,res)=>{res.set("Cache-Control","no-cache, no-store, must-revalidate").type("html").send(indexHtml);};
app.get(["/","/index.html"],sendIndex);
app.use(express.json({limit:"32kb"}));app.use(express.static("public",{index:false,etag:true,setHeaders:(res,file)=>{res.setHeader("Cache-Control",/[\\/](vendor|icons)[\\/]/.test(file)?"public, max-age=86400":"no-cache");}}));
const num=x=>Number.isFinite(Number(x))?Number(x):0,round=x=>Number.isFinite(x)?Math.round(x*10)/10:null;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const logErr=e=>{state.errors.push(String(e.message||e));if(state.errors.length>8)state.errors.shift();};

/* ---- indicators ---------------------------------------------------------------------------- */
function rsi(values){if(!values||values.length<PERIOD+1)return null;let g=0,l=0;for(let i=1;i<=PERIOD;i++){const d=values[i]-values[i-1];g+=Math.max(d,0);l+=Math.max(-d,0);}g/=PERIOD;l/=PERIOD;for(let i=PERIOD+1;i<values.length;i++){const d=values[i]-values[i-1];g=(g*13+Math.max(d,0))/14;l=(l*13+Math.max(-d,0))/14;}return l===0?(g===0?50:100):100-100/(1+g/l);}
function zone(v){return v==null?"loading":v>=70?"overbought":v>=60?"strong":v<=30?"oversold":v<=40?"weak":"neutral";}
/* a frame is {times[],closes[],...}: only closes are needed for RSI, which keeps 1,300 coins x 7 frames small */
/* RSI is always shown while the ticker feed is fresh: a candle series that is a little behind (queue busy) is still extended by live ticks, so values must not blink out */
function calc(c,tf){const f=c.frames[tf];if(!f)return null;if(Date.now()-(c.tickAt||0)>180000)return null;return round(rsi(f.closes));}
/* quote-volume per candle is kept for 5m / 15m / 1h too (the DEPTH tab reads it for the fading check); it comes from the candle rows already downloaded, so it costs no request */
const VOL_TF=new Set(["5m","15m","1h"]);
function setFrame(c,tf,times,closes,vols){c.frames[tf]={times:times.slice(-MAXC),closes:closes.slice(-MAXC),vols:vols&&VOL_TF.has(tf)?vols.slice(-MAXC):null,fetchedLast:times.at(-1)||0,fetchedAt:Date.now(),synth:0,nextAt:0};}
function agg(f,periodMs){if(!f)return null;const t=[],cl=[];for(let i=0;i<f.times.length;i++){const k=Math.floor(f.times[i]/periodMs)*periodMs;if(t.length&&t[t.length-1]===k)cl[cl.length-1]=f.closes[i];else{t.push(k);cl.push(f.closes[i]);}}return{times:t.slice(-MAXC),closes:cl.slice(-MAXC)};}
function derive(c){for(const[tf,src]of[["12h","4h"],["2d","1d"],["3d","1d"]]){const d=agg(c.frames[src],TF_MS[tf]);if(d)c.frames[tf]=d;}}
/* Live price -> latest candle. Keeps RSI moving every ticker refresh without re-downloading candles;
   when a candle period has rolled over, a synthetic candle is opened until the real one is fetched. */
function applyTick(c,now){const p=c.price;if(!(p>0))return;for(const tf of LOAD_ORDER){const f=c.frames[tf];if(!f||!f.closes.length)continue;const n=f.times.length,last=f.times[n-1],ms=TF_MS[tf];if(now>=last+ms){const steps=Math.floor((now-last)/ms);f.synth=(f.synth||0)+steps;f.times.push(last+steps*ms);f.closes.push(p);if(f.vols)f.vols.push(0);if(f.times.length>MAXC){f.times.shift();f.closes.shift();if(f.vols)f.vols.shift();}}else f.closes[n-1]=p;}derive(c);}
function detectDivergence(c){const a=c.frames["4h"]?.closes||[];if(a.length<50)return"NONE";const x=a.slice(-50),rv=x.map((_,i)=>rsi(x.slice(0,i+1))),p=[];for(let i=5;i<x.length-5;i++){const w=x.slice(i-5,i+6);if(x[i]===Math.max(...w))p.push({price:x[i],rsi:rv[i],type:"H"});if(x[i]===Math.min(...w))p.push({price:x[i],rsi:rv[i],type:"L"});}const hi=p.filter(z=>z.type==="H"&&z.rsi!=null),lo=p.filter(z=>z.type==="L"&&z.rsi!=null);if(hi.length>1){const a=hi.at(-2),b=hi.at(-1);if(b.price>a.price&&b.rsi<a.rsi)return"BEARISH";}if(lo.length>1){const a=lo.at(-2),b=lo.at(-1);if(b.price<a.price&&b.rsi>a.rsi)return"BULLISH";}return"NONE";}
/* HD vortex: move = price change over about the last 3 candles of the timeframe (1d: 24 h); momentum = that move measured in "normal candle sizes" for this coin (so a calm coin moving 2% is hotter than a wild coin moving 2%) */
const MVK={"5m":3,"15m":3,"1h":3,"4h":3,"1d":1};
function moveOf(c,tf){
  const f=c.frames[tf];if(!f)return null;const a=f.closes,n=a.length,k=MVK[tf];if(n<k+12)return null;
  const p=a[n-1],q=a[n-1-k];if(!(q>0)||!(p>0))return null;
  let s=0,s2=0,m=0;for(let i=Math.max(1,n-31);i<n-k;i++){const r=a[i]/a[i-1]-1;if(Number.isFinite(r)){s+=r;s2+=r*r;m++;}}
  if(m<8)return null;const sd=Math.sqrt(Math.max(0,s2/m-(s/m)*(s/m)))||1e-6,z=(p/q-1)/(sd*Math.sqrt(k));
  return[Math.round((p/q-1)*10000)/100,Math.max(-9,Math.min(9,Math.round(z*10)/10))];}
function snapshot(c){const rsis={};for(const tf of TF)rsis[tf]=calc(c,tf);const vals=Object.values(rsis).filter(Number.isFinite),avg=vals.length?vals.reduce((a,b)=>a+b,0)/vals.length:null,up=["15m","1h","4h"].every(t=>rsis[t]!=null&&rsis[t]>50),down=["15m","1h","4h"].every(t=>rsis[t]!=null&&rsis[t]<50),h=c.frames["1h"]?.closes||[],change1h=h.length>1&&h[h.length-2]!==0?(h[h.length-1]-h[h.length-2])/h[h.length-2]*100:null;const mv={};for(const t of ["5m","15m","1h","4h","1d"]){const m=moveOf(c,t);if(m)mv[t]=m;}
  return{symbol:c.symbol,base:c.base,price:c.price,change24h:c.change24h,change1h,mv,quoteVolume:c.quoteVolume,openInterest:c.openInterest||null,oiRank:c.oiRank||null,oi1h:c.oi1h??null,oi4h:c.oi4h??null,fr:c.funding==null?null:Math.round(c.funding*1000)/1000,hasFutures:!!c.hasFutures,monitor:!!c.monitor,mcap:c.mcap||null,mcapRank:c.mcapRank||null,name:c.mcapName||null,rsis,averageRsi:round(avg),zone:zone(rsis["4h"]),confluence:up?"BULLISH":down?"BEARISH":"MIXED",divergence:c.divergence||"NONE",updatedAt:c.updatedAt||0};}
function broadcast(type,data){if(!clients.size)return;const msg=JSON.stringify({type,data,at:Date.now()});for(const ws of clients)if(ws.readyState===WebSocket.OPEN)ws.send(msg);}
/* live broadcasts only carry coins whose snapshot changed since the last broadcast (a new connection gets the full list) */
const lastSent=new Map();
function marketPayload(full=true){const coins=[],removed=[];for(const c of state.coins.values()){const sn=snapshot(c);if(!full){const k=JSON.stringify(sn);if(lastSent.get(c.symbol)===k)continue;lastSent.set(c.symbol,k);}coins.push(sn);}if(!full)for(const k of[...lastSent.keys()])if(!state.coins.has(k)){lastSent.delete(k);removed.push(k);}return{coins,removed,delta:!full,status:state.status,liveMarkets:state.liveMarkets,progress:state.progress,oi:state.oi,refresh:"live ticks 15s · candles on close",updatedAt:Date.now()};}
function broadcastMarket(){if(clients.size)broadcast("market",marketPayload(false));}

/* ---- MEXC spot REST (paced) ----------------------------------------------------------------- */
let nextSlot=0;
async function pace(weight=1,prio=false){if(prio){const now=Date.now();if(now>=backoffUntil){nextSlot=Math.max(nextSlot,now)+weight*1000/(state.progress&&state.progress.percent<100?RATE_BOOT:RATE);return;}}for(;;){const now=Date.now();if(now<backoffUntil){await sleep(backoffUntil-now+250);continue;}const start=Math.max(nextSlot,now);nextSlot=start+weight*1000/(state.progress&&state.progress.percent<100?RATE_BOOT:RATE);if(start>now)await sleep(start-now);if(Date.now()>=backoffUntil)return;}}
async function get(path,weight=1,prio=false){await pace(weight,prio);const r=await fetch(BASE+path,{headers:{"user-agent":"NORDVEX-RSI-Screener/2.0"},signal:AbortSignal.timeout(prio?6000:15000)});
  if(r.status===429||r.status===418){const wait=Math.min(600,Math.max(10,Number(r.headers.get("retry-after"))||30));backoffUntil=Math.max(backoffUntil,Date.now()+wait*1000);throw new Error("MEXC API HTTP "+r.status+" — backing off "+wait+"s");}
  if(!r.ok)throw new Error("MEXC API HTTP "+r.status+" "+path);const d=await r.json();if(d&&d.code!==undefined&&d.code!==200)throw new Error("MEXC API "+d.code+": "+(d.msg||"request failed"));return d;}
function tickerMap(t){const price=num(t.lastPrice),quote=num(t.quoteVolume)||num(t.volume)*price;return{price,change24h:num(t.priceChangePercent)*100,quoteVolume:quote,high24h:num(t.highPrice),low24h:num(t.lowPrice)};}
function rankCoins(){[...state.coins.values()].sort((a,b)=>b.quoteVolume-a.quoteVolume).forEach((c,i)=>{c.rank=i;});}

/* paced futures REST (separate from the spot pacer: MEXC counts them separately) */
/* prio = a person is waiting (chart): goes straight out and pushes the background queue back by one slot, so the average rate stays the same */
async function futPace(prio=false){if(prio&&Date.now()>=fBackoff){fNext=Math.max(fNext,Date.now())+1000/FRATE;return;}for(;;){const now=Date.now();if(now<fBackoff){await sleep(fBackoff-now+250);continue;}const start=Math.max(fNext,now);fNext=start+1000/FRATE;if(start>now)await sleep(start-now);if(Date.now()>=fBackoff)return;}}
async function futGetP(path,prio=false,tmo=0){await futPace(prio);const r=await fetch(FUT+path,{headers:{"user-agent":"NORDVEX-RSI-Screener/2.0"},signal:AbortSignal.timeout(tmo||(prio?6000:25000))});
  if(r.status===429||r.status===418){const w=Math.min(600,Math.max(10,Number(r.headers.get("retry-after"))||30));fBackoff=Date.now()+w*1000;throw new Error("MEXC futures HTTP "+r.status+" - backing off "+w+"s");}
  if(!r.ok)throw new Error("MEXC futures HTTP "+r.status+" "+path);const d=await r.json();if(d.success===false||(d.code!==undefined&&d.code!==0&&d.code!==200))throw new Error("MEXC futures "+d.code+": "+(d.message||"request failed"));return d.data;}
/* futures candles in the same row shape as spot: [openTime,o,h,l,c,volume,closeTime,quoteVolume], oldest first */
async function fkline(fsym,iv,limit,endMs,prio=false){
  const ms=TF_MS[iv],end=Math.floor((endMs||Date.now())/1000)+1,start=end-Math.ceil(limit*ms/1000)-2;
  const d=await futGetP("/api/v1/contract/kline/"+fsym+"?interval="+FREST_TF[iv]+"&start="+start+"&end="+end,prio),rows=[];
  if(d&&Array.isArray(d.time)){for(let i=0;i<d.time.length;i++){const t=num(d.time[i])*1000;rows.push([t,num(d.open[i]),num(d.high[i]),num(d.low[i]),num(d.close[i]),num(d.vol[i]),t+ms-1,num(d.amount&&d.amount[i])]);}}
  else if(Array.isArray(d)){for(const x of d){const t=num(x[0])*(num(x[0])<1e12?1000:1);rows.push([t,num(x[1]),num(x[2]),num(x[3]),num(x[4]),num(x[5]),t+ms-1,num(x[6])]);}}
  if(!fut.shape)fut.shape=Array.isArray(d)?"rows":d&&typeof d==="object"?Object.keys(d).join(","):typeof d;
  return rows.slice(-limit);}
/* candle rows for any coin, whichever source the screener runs on */
async function fetchRows(symbol,tf,limit,endMs,prio=false){
  const c=state.coins.get(symbol),fs=c&&c.fsym;
  if(fs&&FREST_TF[tf]){try{const r=await fkline(fs,tf,limit,endMs,prio);if(r.length)fut.ok++;else fut.fail++;return r;}catch(e){if(!/backing off/.test(e.message))fut.fail++;fut.lastErr=String(e.message).slice(0,120);throw e;}}
  return get("/api/v3/klines?symbol="+symbol+"&interval="+REST_TF[tf]+"&limit="+limit+(endMs?"&endTime="+endMs:""),limit>300?3:1,prio);}
/* switching the data source starts the screener's candle history over (everything is keyed by symbol, so the other modules keep working) */
function resetForSource(){
  const next=SRC();if(curSrc===next)return;
  if(curSrc)console.log("Data source: "+curSrc+" -> "+next);
  curSrc=next;state.coins=new Map();state.universe=[];inflight.clear();retryAt.clear();queue.length=0;klineCache.clear();lastSent.clear();listedPrev=null;missing.clear();universeReady=false;seen.clear();
  state.progress={loaded:0,total:0,percent:0};state.status="LOADING RSI HISTORY 0%";dirty=true;}
/* if the futures candle API never delivers a single candle, fall back to spot instead of leaving the screener empty */
setInterval(()=>{if(curSrc==="futures"&&fut.ok===0&&fut.fail>=25){console.error("Futures candles failed "+fut.fail+"x ("+fut.lastErr+") - falling back to spot");state.errors.push("Futures candles unavailable ("+fut.lastErr+") - using spot");forceSpot=true;fut.fail=0;resetForSource();}},10000).unref();

/* ---- market cap ----------------------------------------------------------------------------- */
const mcap=createMcap({logErr});
/* market cap = circulating supply (from the data source) x live MEXC price; coins the source does not know stay null */
function applyMcap(priceOnly){for(const c of state.coins.values()){
  if(!priceOnly||!c.supply){const e=mcap.pick(c.mbase||c.base,c.price/(c.mult||1));c.supply=e?e.supply:0;c.mcapRank=e?e.rank:null;c.mcapName=e?e.name||null:null;}
  c.mcap=c.supply>0&&c.price>0?Math.round(c.supply*c.price/(c.mult||1)):null;}}

/* ---- coin list timeline: listings and delistings ------------------------------------------------
   Compared against the exchange's own list of tradable USDT pairs (not the volume-filtered set), so a coin that just goes
   quiet is not reported as delisted. A pair must be missing twice in a row before it counts as delisted. */
const DATA_DIR=process.env.DATA_DIR||"./data",EV_FILE=DATA_DIR+"/coin-events.json";
let listEvents=[],listedPrev=null,missing=new Map();const trackSince=Date.now();
try{const d=JSON.parse(fs.readFileSync(EV_FILE,"utf8"));if(Array.isArray(d.events))listEvents=d.events.slice(-300);}catch{}
function saveEvents(){try{fs.mkdirSync(DATA_DIR,{recursive:true});fs.writeFileSync(EV_FILE,JSON.stringify({events:listEvents}));}catch{}}
function trackListings(rows){
  const now=Date.now(),cur=new Map(rows.map(r=>[r.symbol,r.baseAsset])),fresh=[];
  if(!listedPrev){listedPrev=cur;return;}                                           // first load only seeds the baseline
  const truncated=cur.size<listedPrev.size*.8;                                       // a cut-off exchange reply must not look like a mass delisting
  for(const[sym,base]of cur){missing.delete(sym);if(!listedPrev.has(sym)){listedPrev.set(sym,base);fresh.push({type:"added",symbol:sym,base,at:now});}}
  if(!truncated)for(const[sym,base]of[...listedPrev]){if(cur.has(sym))continue;const n=(missing.get(sym)||0)+1;if(n>=2){listedPrev.delete(sym);missing.delete(sym);fresh.push({type:"removed",symbol:sym,base,at:now});}else missing.set(sym,n);}
  if(fresh.length){listEvents.push(...fresh);if(listEvents.length>300)listEvents.splice(0,listEvents.length-300);saveEvents();console.log("Listing changes:",fresh.map(e=>(e.type==="added"?"+":"-")+e.symbol).join(" "));broadcast("listing",{events:fresh});}}
const timeline=()=>({now:Date.now(),build:BUILD,since:trackSince,events:listEvents.slice(-150).reverse(),
  universe:{at:state.uniAt||0,everyMs:Math.max(3000,Number(process.env.UNIVERSE_REFRESH_MS||120000)),coins:state.coins.size,listed:state.universe.length},
  tickers:{at:state.tickAt||0,everyMs:15000},oi:{at:state.oi.updatedAt||0,everyMs:20000,matched:state.oi.matched},
  mcap:{...mcap.status(),matched:[...state.coins.values()].filter(c=>c.mcap>0).length},
  rsi:{percent:state.progress.percent,status:state.status}});
/* source: MEXC futures (USDT perpetuals, default) or MEXC spot. Symbols keep the BTCUSDT style in both modes so every other module works unchanged. */
let forceSpot=false;
const SRC=()=>{if(forceSpot)return"spot";try{return alerts.settings().source==="spot"?"spot":"futures";}catch{return"futures";}};
/* stock perpetuals (NVOSTOCK, WATSTOCK ...) and forex pairs are not crypto: left out of the screener, Pump Lab and alerts. Real coins and new listings are never touched (stocks match by name ending in STOCK, forex by exact currency code). SCREENER_EXCLUDE adds more names. */
const FIAT=new Set(["EUR","GBP","JPY","AUD","CAD","CHF","NZD","CNH","CNY","TRY","BRL","RUB","MXN","SGD","HKD","KRW","INR","ZAR","SEK","NOK","DKK","PLN","THB","IDR","PHP","TWD","ILS","AED","SAR","CZK","HUF"]);
const STABLE=new Set(["USDC","FDUSD","TUSD","USDE","USD1","DAI","PYUSD","BUSD","USDD","USDP","USDG","RLUSD","EURC","EURT","AEUR","GUSD","LUSD","SUSD","USDS","USDX","UST","USTC","XUSD","BFUSD","USDT0"]);
const EXTRA_EX=new Set(String(process.env.SCREENER_EXCLUDE||"").toUpperCase().split(/[,\s]+/).filter(Boolean));
/* stocks, ETFs and commodity contracts that MEXC lists without the STOCK suffix (TESLA, SPY, SOXL ...) */
const TRADFI=new Set("TESLA TSLA SPY QQQ TQQQ SQQQ DIA IWM SOXL SOXS SNXX MUU TSLL NVDL NVDA AAPL MSFT GOOGL AMZN MSTR GLD SLV USO UVXY XAU XAG XPT XPD SILVER USOIL UKOIL BRENT WTI NATGAS ALUMINUM".split(" "));
/* MEXC marks its stock / ETF / index / commodity / oil / pre-IPO contracts itself: type 2 and "mc-trade-zone-tradfi | Stock | usstocks | stockindex | ETF | metals | Commodities | OIL" plates (checked on the live contract list) */
const TRADFI_PLATE=/^mc-trade-zone-(tradfi|stock|usstocks|stockindex|etf|metals|metalsfutures|commodities|oil|forex|fx|indices|index)$/i;
const isTradfiContract=r=>Number(r.type)===2||(Array.isArray(r.conceptPlate)&&r.conceptPlate.some(p=>TRADFI_PLATE.test(String(p))));
const nonCrypto=base=>{const b=String(base||"").toUpperCase();return /STOCK$/.test(b)||FIAT.has(b)||STABLE.has(b)||TRADFI.has(b)||EXTRA_EX.has(b);};
let excludedNames=[];
const MULT=/^(1000000|100000|10000|1000|1M)(?=[A-Z])/;
async function spotUniverse(){
  const info=await get("/api/v3/exchangeInfo",10),tickers=await get("/api/v3/ticker/24hr",40),stats=new Map(tickers.map(t=>[t.symbol,t])),
    listed=info.symbols.filter(s=>(s.status==="ENABLED"||s.status==="1"||s.status===1)&&s.quoteAsset==="USDT");
  spotSet=new Set(listed.map(s=>s.symbol));spotAt=Date.now();
  return{uni:listed.map(s=>({symbol:s.symbol,base:s.baseAsset,...tickerMap(stats.get(s.symbol)||{})})).filter(x=>x.quoteVolume>MIN_VOLUME).sort((a,b)=>b.quoteVolume-a.quoteVolume),listed:listed.map(s=>({symbol:s.symbol,baseAsset:s.baseAsset}))};}
/* one call returns every perpetual: price, 24h change (the same figure MEXC's own gainers list shows), turnover in USDT, funding rate */
async function futRows(){
  if(!contractInfo.size)await refreshContracts();
  const rows=await futGet("/api/v1/contract/ticker"),arr=Array.isArray(rows)?rows:rows?[rows]:[],out=[],ex=[];
  /* a brand-new listing is missing from the contract list: reload it (at most once a minute) so new coins show up within one universe refresh instead of up to an hour later */
  if(arr.some(r=>r.symbol&&!contractInfo.has(r.symbol))&&Date.now()-lastContractsTry>60000){lastContractsTry=Date.now();try{await refreshContracts();}catch(e){logErr(e);}}
  for(const r of arr){const sym=String(r.symbol||""),info=contractInfo.get(sym);if(!info)continue;{const lp=num(r.lastPrice);if(lp>0)obRaw.set(sym,lp);}if(info.tradfi||nonCrypto(info.base)){ex.push(info.base);continue;}const price=num(r.lastPrice);if(!(price>0))continue;
    const m=info.base.match(MULT),mult=m?(m[1]==="1M"?1e6:Number(m[1])):1;
    out.push({symbol:sym.replace("_",""),base:info.base,mbase:m?info.base.slice(m[1].length):info.base,mult,fsym:sym,price,change24h:num(r.riseFallRate)*100,
      quoteVolume:num(r.amount24)||num(r.volume24)*info.size*price,high24h:num(r.high24Price),low24h:num(r.lower24Price),funding:r.fundingRate==null?null:num(r.fundingRate)*100,hasFutures:true});}
  excludedNames=ex.sort();return out;}
async function futUniverse(){
  const rows=await futRows();
  if(!spotSet||Date.now()-spotAt>30*60000){try{const info=await get("/api/v3/exchangeInfo",10);spotSet=new Set(info.symbols.filter(s=>s.quoteAsset==="USDT").map(s=>s.symbol));spotAt=Date.now();}catch(e){spotAt=Date.now()-25*60000;logErr(e);}}
  for(const x of rows)x.hasSpot=!spotSet||spotSet.has(x.symbol);
  return{uni:rows.filter(x=>x.quoteVolume>MIN_VOLUME).sort((a,b)=>b.quoteVolume-a.quoteVolume),listed:rows.map(x=>({symbol:x.symbol,baseAsset:x.base}))};}
async function refreshUniverse(){
  if(curSrc!==SRC())resetForSource();
  const{uni,listed}=await(curSrc==="spot"?spotUniverse():futUniverse());
  state.universe=uni;trackListings(listed);
  const previous=state.coins;state.coins=new Map();
  for(const x of state.universe.slice(0,MAX_COINS)){const old=previous.get(x.symbol);/* reuse the object so in-flight candle jobs keep writing to the live coin */
    if(old){Object.assign(old,x,{updatedAt:Date.now(),tickAt:Date.now()});state.coins.set(x.symbol,old);}
    else state.coins.set(x.symbol,{...x,frames:{},openInterest:null,oiRank:null,updatedAt:Date.now(),tickAt:Date.now(),divergence:"NONE"});}
  rankCoins();applyMcap();state.lastUpdate=Date.now();state.uniAt=Date.now();state.liveMarkets=state.coins.size;dirty=true;
  /* new listings: a symbol we have never seen before (first load only seeds the set, so a restart never re-announces) */
  const fresh=[];for(const c of state.coins.values())if(!seen.has(c.symbol)){seen.add(c.symbol);if(universeReady)fresh.push({symbol:c.symbol,base:c.base,price:c.price,quoteVolume:c.quoteVolume,at:Date.now()});}
  universeReady=true;
  if(fresh.length){newListings.push(...fresh);if(newListings.length>20)newListings.splice(0,newListings.length-20);console.log("New coins:",fresh.map(x=>x.symbol).join(", "));broadcast("newcoin",{coins:fresh});}}
async function refreshTickers(){
  if(curSrc!==SRC())return;
  const now=Date.now();
  if(curSrc==="futures"){const stats=new Map((await futRows()).map(t=>[t.symbol,t]));
    for(const c of state.coins.values()){const t=stats.get(c.symbol);if(t){Object.assign(c,{price:t.price,change24h:t.change24h,quoteVolume:t.quoteVolume,high24h:t.high24h,low24h:t.low24h,funding:t.funding,updatedAt:now,tickAt:now});applyTick(c,now);}}}
  else{const rows=await get("/api/v3/ticker/24hr",40),stats=new Map(rows.map(t=>[t.symbol,t]));
    for(const c of state.coins.values()){const t=stats.get(c.symbol);if(t){Object.assign(c,tickerMap(t),{updatedAt:now,tickAt:now});applyTick(c,now);}}}
  rankCoins();applyMcap(true);state.lastUpdate=now;state.tickAt=now;dirty=true;
  try{gainers.sample();}catch(e){logErr(e);}
  try{alerts.evaluate();}catch(e){logErr(e);}
  try{buyzone.evaluate();}catch(e){logErr(e);}
  try{radar.evaluate();}catch(e){logErr(e);}
  try{setups.evaluate();}catch(e){logErr(e);}}

/* ---- MEXC futures open interest ------------------------------------------------------------- */
async function futGet(path){const r=await fetch(FUT+path,{headers:{"user-agent":"NORDVEX-RSI-Screener/2.0"},signal:AbortSignal.timeout(15000)});if(!r.ok)throw new Error("MEXC futures HTTP "+r.status+" "+path);const d=await r.json();if(d.success===false||(d.code!==undefined&&d.code!==0&&d.code!==200))throw new Error("MEXC futures "+d.code+": "+(d.message||"request failed"));return d.data;}
async function refreshContracts(){const rows=await futGet("/api/v1/contract/detail"),arr=Array.isArray(rows)?rows:rows?[rows]:[],next=new Map(),info=new Map();for(const r of arr){if(r.quoteCoin&&r.quoteCoin!=="USDT")continue;if(r.state!==undefined&&Number(r.state)!==0)continue;if(num(r.contractSize)>0){next.set(r.symbol,num(r.contractSize));info.set(r.symbol,{size:num(r.contractSize),base:String(r.baseCoin||r.symbol.split("_")[0]),tradfi:isTradfiContract(r),appraisal:Number(r.appraisal)===1||r.appraisal===true});}}contractMeta=next;contractInfo=info;}
/* open-interest history: a snapshot of every coin's OI every 5 min (kept 48 h, saved to oi-hist.json at 15 min resolution), so "OI change in 1 h / 4 h"
   can be shown and the Pump Lab can test it going forward. oi1h / oi4h = % change, null until there is enough history. */
const OI_STEP=5*60000,OI_KEEP=48*3600000,OI_FILE=DATA_DIR+"/oi-hist.json",oiHist=new Map();let oiLast=0,oiSaved=0;
try{const d=JSON.parse(fs.readFileSync(OI_FILE,"utf8"));if(d&&d.h&&Date.now()-d.savedAt<12*3600000)for(const[k,v]of Object.entries(d.h))if(v&&v.t&&v.t.length&&v.t.length===v.v.length)oiHist.set(k,v);}catch{}
function oiAgo(h,now,ago){const target=now-ago;let best=-1;for(let i=h.t.length-1;i>=0;i--){if(h.t[i]<=target){best=i;break;}}if(best<0||target-h.t[best]>ago*.35)return null;return h.v[best];}
function recordOI(){
  const now=Date.now(),take=now-oiLast>=OI_STEP-15000;if(take)oiLast=now;
  for(const c of state.coins.values()){
    if(!(c.openInterest>0)){c.oi1h=c.oi4h=null;continue;}
    let h=oiHist.get(c.symbol);if(!h){h={t:[],v:[]};oiHist.set(c.symbol,h);}
    if(take){h.t.push(now);h.v.push(Math.round(c.openInterest));const cut=now-OI_KEEP;while(h.t.length&&h.t[0]<cut){h.t.shift();h.v.shift();}}
    const a=oiAgo(h,now,3600000),b=oiAgo(h,now,4*3600000);
    c.oi1h=a>0?Math.round((c.openInterest/a-1)*1000)/10:null;c.oi4h=b>0?Math.round((c.openInterest/b-1)*1000)/10:null;
  }
  if(now-oiSaved>10*60000){oiSaved=now;saveOI();}
}
function saveOI(){
  try{const h={};for(const[k,v]of oiHist){if(!state.coins.has(k)||v.t.length<2)continue;const t=[],x=[];let last=0;for(let i=0;i<v.t.length;i++)if(v.t[i]-last>=14*60000||i===v.t.length-1){t.push(v.t[i]);x.push(v.v[i]);last=v.t[i];}h[k]={t,v:x};}
    fs.mkdirSync(DATA_DIR,{recursive:true});fs.writeFileSync(OI_FILE+".tmp",JSON.stringify({savedAt:Date.now(),h}));fs.renameSync(OI_FILE+".tmp",OI_FILE);}catch{}
}
/* open interest (USD) = contracts held x contract size x fair price */
async function refreshOI(){
  if(!contractMeta.size)await refreshContracts();
  const rows=await futGet("/api/v1/contract/ticker"),arr=Array.isArray(rows)?rows:rows?[rows]:[];
  for(const c of state.coins.values()){c.openInterest=null;c.oiRank=null;c.hasFutures=contractMeta.has(c.symbol.replace(/USDT$/,"_USDT"));c.monitor=!!(contractInfo.get(c.symbol.replace(/USDT$/,"_USDT"))||{}).appraisal;}
  let matched=0;
  for(const r of arr){const sym=String(r.symbol||"");if(!sym.endsWith("_USDT"))continue;const c=state.coins.get(sym.replace("_","")),size=contractMeta.get(sym);if(!c||!size)continue;const oi=num(r.holdVol)*size*(num(r.fairPrice)||num(r.lastPrice)||c.price);if(oi>0){c.openInterest=oi;matched++;}}
  [...state.coins.values()].filter(c=>c.openInterest).sort((a,b)=>b.openInterest-a.openInterest).forEach((c,i)=>{c.oiRank=i+1;});
  state.oi={contracts:arr.length,matched,updatedAt:Date.now()};recordOI();dirty=true;}

/* ---- candle scheduler ----------------------------------------------------------------------- */
function eligible(){return true;}
/* beyond the top-N coins, 1m/5m candles are ticker-driven and only re-downloaded now and then */
function tickMode(c,tf){const cap=FAST[tf];return cap!==undefined&&c.rank>=cap;}
function computeProgress(){let total=0,loaded=0;for(const c of state.coins.values())for(const tf of LOAD_ORDER){if(!eligible(c,tf))continue;total++;if(c.frames[tf])loaded++;}state.progress={loaded,total,percent:total?Math.floor(loaded/total*100):0};}
function buildQueue(){
  const now=Date.now(),first=[],stale=[];
  for(const c of state.coins.values())LOAD_ORDER.forEach((tf,i)=>{if(!eligible(c,tf))return;const f=c.frames[tf],key=c.symbol+"|"+tf;if(inflight.has(key)||(retryAt.get(key)||0)>now)return;
    if(!f)first.push({c,tf,key,order:i*1e6+c.rank});else if(now>=f.nextAt)stale.push({c,tf,key,order:f.nextAt});});
  first.sort((a,b)=>a.order-b.order);stale.sort((a,b)=>a.order-b.order||a.c.rank-b.c.rank);
  return first.concat(stale);}
async function runJob({c,tf,key}){
  inflight.add(key);
  try{
    const prev=c.frames[tf]?.fetchedLast||0,rows=await fetchRows(c.symbol,tf,100);
    if(!Array.isArray(rows)||!rows.length){retryAt.set(key,Date.now()+600000);return;}
    setFrame(c,tf,rows.map(x=>num(x[0])),rows.map(x=>num(x[4])),VOL_TF.has(tf)?rows.map(x=>num(x[7])||num(x[5])*num(x[4])):null);
    const f=c.frames[tf],now=Date.now(),due=f.fetchedLast+TF_MS[tf]+2000,tick=tickMode(c,tf);
    if(tick){f.tick=true;f.nextAt=now+RESYNC[tf]*(.8+.4*Math.random());alerts.reseed(c.symbol,tf);}
    else f.nextAt=due>now?due:now+TF_MS[tf]; // pairs that did not trade in the latest period are re-checked one period later
    if(tf==="4h"||tf==="1d")derive(c);
    if(tf==="4h"&&(!prev||f.fetchedLast>prev))c.divergence=detectDivergence(c);
    c.updatedAt=now;dirty=true;
    if(!tick&&prev>0&&f.fetchedLast>prev&&c.quoteVolume>=5e6)broadcast("coin",{coin:snapshot(c),timeframe:tf,closed:true});
  }catch(e){logErr(e);retryAt.set(key,Date.now()+30000);}
  finally{inflight.delete(key);}}
const queue=[];let lastBuild=0;
function nextJob(){if(!queue.length&&Date.now()-lastBuild>1000){queue.push(...buildQueue());lastBuild=Date.now();}
  for(let j=queue.shift();j;j=queue.shift())if(state.coins.get(j.c.symbol)===j.c&&!inflight.has(j.key))return j;return null;}
async function worker(){for(;;){const j=nextJob();if(!j){await sleep(500);continue;}await runJob(j);}}
function updateStatus(){const p=state.progress,fourH=[...state.coins.values()].filter(c=>c.frames["4h"]).length/(state.coins.size||1);
  state.status=p.total&&p.loaded>=p.total?"LIVE · REAL-TIME":fourH>=0.9?"LIVE · BACKFILL "+p.percent+"%":"LOADING RSI HISTORY "+p.percent+"%";}

/* ---- HTTP API ------------------------------------------------------------------------------- */
/* "why wasn't this coin caught?": every gate of the alerts and the radar for one coin, with the live numbers (read-only) */
const dgHits=new Map();
app.get("/api/diag",async(req,res)=>{
  const q=String(req.query.symbol||"").toUpperCase().replace(/[^A-Z0-9]/g,"");if(!q)return res.status(400).json({error:"Type a coin symbol."});
  const sym=q.endsWith("USDT")?q:q+"USDT",c=state.coins.get(sym);
  if(!c)return res.json({symbol:sym,found:false,futuresContract:contractMeta.has(sym.replace(/USDT$/,"_USDT")),message:curSrc==="spot"?"This coin is not in the screener's list (the screener is on the MEXC SPOT data source).":"This coin is not in the screener's list: it is not an active MEXC USDT perpetual (or its 24h turnover is below the minimum).",});
  const gold=alerts.golden().find(g=>g.symbol===sym);
  const snap=snapshot(c);let gate=null;try{gate=await pumplab.gateInfo(c);}catch{}
  /* replay: every RSI crossing of each enabled alert over the last ~36 h and which gate stopped it (candles are fetched here; a few requests, so limited per IP) */
  let rp=null;
  try{
    const ip=req.ip||"?",nw=Date.now(),h=dgHits.get(ip);
    if(h&&nw<h.reset&&h.n>=12)rp={error:"Too many checks in a minute — wait a little."};
    else{dgHits.set(ip,h&&nw<h.reset?{n:h.n+1,reset:h.reset}:{n:1,reset:nw+60000});
      const rules=alerts.rules().filter(r=>r.enabled),need=new Set(["5m"]);
      for(const r of rules){need.add(r.tf);(r.also||[]).forEach(a=>need.add(a.tf));if(r.vol&&r.vol.on)need.add(r.vol.tf);if(r.flow&&(r.flow.runOn||r.flow.dOn))need.add(r.flow.tf);}
      const LIM={"1m":500,"5m":500,"15m":300,"1h":200,"4h":150,"1d":120,"1w":60},rows={};
      for(const tf of need){if(!LIM[tf])continue;try{rows[tf]=(await klines(sym,tf,LIM[tf])).candles;}catch(e){logErr(e);}}
      rp={rules:whyReplay(rows,rules,alerts.hitsOf(sym),{now:Date.now(),hours:36}),candles:Object.fromEntries(Object.entries(rows).map(([k,v])=>[k,v.length]))};}
  }catch(e){logErr(e);rp={error:"Replay failed: "+e.message};}
  res.json({replay:rp,gate,gateSettings:alerts.settings().gate||null,funding:c.funding??null,symbol:sym,found:true,base:c.base,price:c.price,volume:c.quoteVolume||0,mcap:c.mcap||null,hasFutures:!!c.hasFutures,oi1h:c.oi1h??null,oi4h:c.oi4h??null,rsis:snap.rsis,
    golden:gold?{addedAt:gold.addedAt,count:gold.count||1}:null,hits:alerts.hitsOf(sym).slice(-8),alerts:alerts.explain(c),radar:radar.explain(c),warm:state.status});
});
app.get("/api/health",(_q,res)=>res.json({ok:true,excludedNonCrypto:{count:excludedNames.length,names:excludedNames.slice(0,200)},service:"NORDVEX RSI Screener",loopLagMs:lagNow,rssMB:Math.round(process.memoryUsage().rss/1048576),mem:(m=>({heapMB:Math.round(m.heapUsed/1048576),extMB:Math.round(m.external/1048576),abMB:Math.round(m.arrayBuffers/1048576),gzCacheKB:Math.round(gzBytes/1024)}))(process.memoryUsage()),crashesCaught,lastCrash:lastCrash||undefined,pacer:{futuresBacklogMs:Math.max(0,Math.round(fNext-Date.now())),spotBacklogMs:Math.max(0,Math.round(nextSlot-Date.now()))},live:live.stats(),status:state.status,coins:state.coins.size,listed:state.universe.length,liveMarkets:state.liveMarkets,progress:state.progress,openInterest:state.oi,newListings:newListings.slice(-5),rateLimit:{weightPerSecond:RATE,backoffSeconds:Math.max(0,Math.ceil((backoffUntil-Date.now())/1000))},refresh:"ticker every 15s drives live RSI; candles re-fetched on close (exact 1m/5m candles for the top "+FAST["1m"]+"/"+FAST["5m"]+" coins, ticker-built for the rest)",errors:state.errors.slice(-4),updatedAt:state.lastUpdate,source:"MEXC Spot + Futures public REST"}));
app.get("/api/config",(_q,res)=>res.json({telegramConfigured:!!(process.env.TELEGRAM_BOT_TOKEN&&process.env.TELEGRAM_CHAT_ID),alertsLocked:!process.env.ALERT_PIN,whatsappConfigured:!!(process.env.WHATSAPP_ACCESS_TOKEN&&process.env.WHATSAPP_PHONE_NUMBER_ID&&process.env.WHATSAPP_TO),timeframes:TF,coinLimit:Number.isFinite(MAX_COINS)?MAX_COINS:"all",fastCoins:FAST,source:curSrc==="spot"?"MEXC Spot":"MEXC Futures (USDT perpetuals)",dataSource:curSrc,fallback:forceSpot,build:BUILD,futuresOnly:!!alerts.settings().futuresOnly}));
app.get("/api/timeline",(_q,res)=>res.json(timeline()));
/* hover card: change of the running candle vs the previous close, and how much its RSI moved, for one timeframe (computed on demand, so it costs nothing until someone hovers) */
app.get("/api/coin/:symbol/extra",(req,res)=>{const c=state.coins.get(String(req.params.symbol||"").toUpperCase()),tf=String(req.query.tf||"4h");
  if(!c||!TF.includes(tf))return res.status(404).json({error:"unknown"});
  const f=c.frames[tf],cl=f&&f.closes||[],n=cl.length;
  const priceChange=n>1&&cl[n-2]>0?(cl[n-1]-cl[n-2])/cl[n-2]*100:null;
  const now=n>PERIOD+1?rsi(cl):null,prev=n>PERIOD+2?rsi(cl.slice(0,-1)):null;
  res.set("Cache-Control","no-store").json({tf,priceChange:priceChange==null?null:Math.round(priceChange*100)/100,rsi:round(now),rsiPrev:round(prev),rsiChange:now!=null&&prev!=null?Math.round((now-prev)*10)/10:null});});
app.get("/api/market/universe",(_q,res)=>res.json({symbols:state.universe,updatedAt:state.lastUpdate,source:curSrc==="spot"?"MEXC Spot":"MEXC Futures"}));
app.get("/api/market/snapshot",(_q,res)=>res.json({status:state.status,coins:[...state.coins.values()].map(snapshot),timeframes:TF,listed:state.universe.length,progress:state.progress,openInterest:state.oi,source:curSrc==="spot"?"MEXC Spot":"MEXC Futures",updatedAt:Date.now()}));
app.get("/api/market/scan",(_q,res)=>res.json({data:[...state.coins.values()].flatMap(c=>TF.map(tf=>({symbol:c.symbol,timeframe:tf,rsi:calc(c,tf),close:c.price}))).filter(x=>x.rsi!=null),timeframes:TF,scannedSymbols:state.coins.size,totalSymbols:state.universe.length,updatedAt:Date.now(),source:(curSrc==="spot"?"MEXC Spot":"MEXC Futures")+" REST + live ticker, Wilder RSI"}));
app.set("trust proxy",1);
const hits=new Map();
function limited(req,max){const ip=req.ip||"?",now=Date.now(),h=hits.get(ip);if(!h||now>h.reset){hits.set(ip,{n:1,reset:now+60000});return false;}return++h.n>max;}
setInterval(()=>{const now=Date.now();for(const[k,v]of hits)if(now>v.reset)hits.delete(k);},60000).unref();
const klineCache=new Map();
/* shared by the chart endpoint and the alert volume filter: 4s cache, concurrent callers share one request */
const klineLast=new Map();
function klines(symbol,iv,limit,endMs,prio=false){
  const key=symbol+"|"+iv+"|"+limit+(endMs?"|"+endMs:"")+(prio?"|p":""),now=Date.now();let entry=klineCache.get(key);
  if(!entry||now-entry.at>=(prio?1500:4000)){
    const p=fetchRows(symbol,iv,limit,endMs,prio).then(rows=>{const out={symbol,interval:iv,candles:rows.map(x=>[num(x[0]),num(x[1]),num(x[2]),num(x[3]),num(x[4]),num(x[5])])};if(prio)klineLast.set(key,{at:Date.now(),out});return out;});
    entry={at:now,p};klineCache.set(key,entry);p.catch(()=>{if(klineCache.get(key)===entry)klineCache.delete(key);});
    if(klineCache.size>300)for(const k of[...klineCache.keys()].slice(0,100))klineCache.delete(k);
    if(klineLast.size>200)for(const k of[...klineLast.keys()].slice(0,60))klineLast.delete(k);}
  return entry.p;}
/* a chart request that fails (exchange hiccup) still gets the last good candles of the last 3 minutes instead of an error / long wait */
async function klinesChart(symbol,iv,limit,endMs){
  const key=symbol+"|"+iv+"|"+limit+(endMs?"|"+endMs:"")+"|p";
  try{return await klines(symbol,iv,limit,endMs,true);}catch(e){const l=klineLast.get(key);if(l&&Date.now()-l.at<180000)return{...l.out,stale:true};throw e;}}
app.get("/api/klines",async(req,res)=>{
  if(limited(req,120))return res.status(429).json({error:"Too many chart requests — slow down."});
  const symbol=String(req.query.symbol||"").toUpperCase(),iv=String(req.query.interval||"15m"),limit=Math.min(500,Math.max(30,Math.floor(Number(req.query.limit))||300));
  if(!state.coins.has(symbol))return res.status(404).json({error:"Unknown symbol."});
  if(!REST_TF[iv])return res.status(400).json({error:"Unsupported interval."});
  const before=Number(req.query.before)>0?Math.floor(Number(req.query.before)):0;
  try{res.set("Cache-Control","no-store").json(await klinesChart(symbol,iv,limit,before||undefined));}catch(e){res.status(502).json({error:e.message});}});
let huntRef=null;
const alerts=createAlerts({app,coins:()=>state.coins,calc,rsi,TF,TF_MS,klines,gate:c=>pumplab.gateInfo(c),learn:c=>huntRef?huntRef.score(c):null,momentum:c=>huntRef?huntRef.feats(c):null,onLearnSettings:()=>{if(huntRef)setTimeout(()=>huntRef.retrain(),50);},broadcast,logErr,ready:()=>state.progress.percent>=90});
const buyzone=createBuyZone({app,coins:()=>state.coins,calc,rsi,alerts,broadcast,logErr});
const daily=createDaily({app,coins:()=>state.coins,fetchRows,alerts,logErr,isBlocked:sym=>isTradfi(sym)});
const radar=createRadar({app,coins:()=>state.coins,calc,alerts,logErr,broadcast,daily});
/* order book within 2 % of the price, in USDT, for the Early Pump Setups (futures only; fails loudly when MEXC's answer has another shape) */
async function depthOf(symbol){
  const c=state.coins.get(symbol);if(!c||!c.fsym)throw new Error("no futures contract");
  const d=await futGetP("/api/v1/contract/depth/"+c.fsym+"?limit=50"),size=(contractInfo.get(c.fsym)||{}).size||1,p=c.price;
  if(!d||!Array.isArray(d.bids)||!Array.isArray(d.asks)||!d.bids.length)throw new Error("depth: unexpected shape");
  const sum=(a,side)=>a.reduce((t,x)=>{const px=+x[0],v=+x[1];if(!(px>0)||!(v>=0))return t;return(side>0?px>=p*.98:px<=p*1.02)?t+px*v*size:t;},0);
  return{bid:sum(d.bids,1),ask:sum(d.asks,-1)};}
const setups=createSetups({app,coins:()=>state.coins,daily,radar,calc,fetchRows,trades:recentTrades,depth:depthOf,alerts,logErr,broadcast});
/* recent public trades with their taker side, from spot when the coin has a spot pair (1000 trades), otherwise from its futures contract (100 trades) */
async function recentTrades(symbol){
  const c=state.coins.get(symbol);
  if(!c||!c.fsym||(spotSet&&spotSet.has(symbol))){
    const rows=await get("/api/v3/trades?symbol="+symbol+"&limit=1000",5);
    if(!Array.isArray(rows)||!rows.length)throw new Error("empty response");
    const r0=rows[0];if(!("isBuyerMaker" in r0)&&!("m" in r0))throw new Error("trade rows carry no buy/sell side");
    return{source:"MEXC spot trades",rows:rows.map(x=>({t:+(x.time??x.T),q:+(x.quoteQty??0)||(+x.price*+x.qty)||0,buy:(x.isBuyerMaker??x.m)===false}))};}
  const rows=await futGetP("/api/v1/contract/deals/"+c.fsym+"?limit=100"),size=(contractInfo.get(c.fsym)||{}).size||1;
  if(!Array.isArray(rows)||!rows.length)throw new Error("empty futures trades");
  if(!("T" in rows[0]))throw new Error("futures trades carry no buy/sell side");
  return{source:"MEXC futures trades",rows:rows.map(x=>({t:+x.t,q:(+x.p)*(+x.v)*size,buy:+x.T===1}))};}
/* order-flow lab (spoof / iceberg suspects, big-order walls): depth + trades of every futures coin, scanned at FLOW_RATE requests/s (2 by default, of the shared 8/s) */
let flowList=[],flowListAt=0;
let pulseRef=null;
const flow=createFlow({app,logErr,dataDir:DATA_DIR,rate:Math.max(.5,Math.min(5,Number(process.env.FLOW_RATE||1))),watch:()=>pulseRef?pulseRef.watchSet():new Set(),prioReady:()=>Date.now()>=fBackoff,prof:sym=>{const c=state.coins.get(sym);return c?{vol:c.quoteVolume||0,oi:c.openInterest||0,mcap:c.mcap||0}:{};},ready:()=>Date.now()>=fBackoff&&fNext-Date.now()<1200, /* the order-flow sweep only uses slots nobody is waiting for */
  coins:()=>{const t=Date.now();if(t-flowListAt>5000){flowListAt=t;flowList=[...state.coins.values()].filter(c=>c.fsym&&c.price>0).sort((a,b)=>(b.quoteVolume||0)-(a.quoteVolume||0)).map((c,i)=>({sym:c.symbol,b:c.base,p:c.price,chg:c.change24h,vol:c.quoteVolume,rsi:calc(c,"4h"),rank:i}));}return flowList;},
  size:sym=>{const c=state.coins.get(sym);return c&&c.fsym?(contractInfo.get(c.fsym)||{}).size||1:1;},
  depth:async(sym,prio)=>{const c=state.coins.get(sym);if(!c||!c.fsym)throw new Error("no futures contract");const d=await futGetP("/api/v1/contract/depth/"+c.fsym+"?limit=50",!!prio,prio==="bg"?25000:0);if(!d||!Array.isArray(d.bids)||!Array.isArray(d.asks))throw new Error("depth: unexpected shape");return d;},
  deals:async(sym,prio)=>{const c=state.coins.get(sym);if(!c||!c.fsym)return[];const r=await futGetP("/api/v1/contract/deals/"+c.fsym+"?limit=100",!!prio,prio==="bg"?25000:0);return Array.isArray(r)?r:[];}});
setInterval(()=>{for(const c of state.coins.values())if(c.fsym&&c.price>0)flow.tick(c.symbol,c.price);},15000);
const pulse=createPulse({app,coins:()=>state.coins,calc,rows:fetchRows,alerts,logErr,dataDir:DATA_DIR,power:sym=>flow.power(sym),touch:()=>flow.touch()});pulseRef=pulse;
setInterval(()=>{try{pulse.evaluate();}catch(e){logErr(e);}},15000);
flow.start();   /* always on: the old FLOW_OFF switch is gone, a leftover FLOW_OFF variable on the host does nothing */
const gainers=createGainers({app,coins:()=>state.coins,alerts,logErr});
const hunt=createHunt({app,coins:()=>state.coins,alerts,fetchRows,logErr,settings:()=>alerts.settings()});huntRef=hunt;
/* NEXTRA: fast long/short paper-trade signals from one futures ticker call every ~2 s (off until it is switched on in its tab) */
/* what NEXTRA asks about a coin beyond its own ticks: do 5m / 15m / 1h candles point up (or down), and is it a graded Early Pump Setup */
const nxCtx=sym=>{const c=state.coins.get(sym);if(!c||!c.frames)return null;let up=0,dn=0;
  for(const[tf,b]of[["5m",3],["15m",3],["1h",2]]){const f=c.frames[tf];if(!f||!f.closes||f.closes.length<b+2)continue;const cl=f.closes,a=cl[cl.length-1],z=cl[cl.length-1-b];if(a>z)up++;else if(a<z)dn++;}
  return{up,dn,tier:setups.tierOf(sym)};};
/* NEXTRA order-block feed: majors and gold (tokenised gold is a tradfi-tagged contract, so it is kept out of the screener lists but is read here) */
const obRaw=new Map();
const GOLDS=["XAU","XAUT","GOLD"];const OB_ALIAS={XAUUSDT:GOLDS,XAUUSD:GOLDS,XAUT:GOLDS,XAU:GOLDS,GOLD:GOLDS};
function obContract(base){const b=String(base||"").toUpperCase().replace(/_?USDT$/,"")||"";for(const x of OB_ALIAS[b]||OB_ALIAS[String(base).toUpperCase()]||[b]){const k=x+"_USDT";if(contractInfo.has(k))return k;}return null;}
const obFeed={contract:obContract,
  candles:async(base,tf,limit)=>{const k=obContract(base);if(!k)throw new Error("no MEXC futures contract found for "+base);for(let t=0;;t++){try{return await fkline(k,tf,limit);}catch(e){if(t>=2||!/timeout|abort/i.test(String(e.message)))throw e;await new Promise(r=>setTimeout(r,1500*(t+1)));}}},
  price:base=>{const k=obContract(base);return k?obRaw.get(k)||0:0;},
  /* coins on the move now / the most liquid coins (crypto perpetuals only: the screener list has no stocks, fiat or stablecoins) */
  movers:({n,minMove,minVol})=>[...state.coins.values()].filter(c=>c.fsym&&c.price>0&&(c.quoteVolume||0)>=minVol&&Math.abs(c.change24h||0)>=minMove).sort((a,b)=>Math.abs(b.change24h)-Math.abs(a.change24h)).slice(0,n).map(c=>c.base),
  liquid:n=>[...state.coins.values()].filter(c=>c.fsym&&c.price>0).sort((a,b)=>(b.quoteVolume||0)-(a.quoteVolume||0)).slice(0,n).map(c=>c.base)};
const nextra=createNextra({app,ticks:async()=>curSrc==="futures"?await futRows():[],alerts,ctx:nxCtx,logErr,feed:obFeed});
const pumplab=createPumpLab({app,coins:()=>state.coins,get,rows:fetchRows,trades:recentTrades,klines,alerts,watch:()=>[...alerts.golden().map(g=>g.symbol),...radar.symbols()],ready:()=>state.progress.percent>=100,logErr,isBig:c=>radar.isBig(c)});
const ailist=createAiList({app,coins:()=>state.coins,calc,pumplab,setups,pulse,gainers,push:p=>alerts.sendPush(p),auth:alerts.auth,broadcast,logErr,dataDir:DATA_DIR,isBig:c=>radar.isBig(c),isTradfi:s=>isTradfi(s)});
/* one shutdown path: save what is only kept in memory (radar sampling history, OI history), then exit */
for(const sig of["SIGTERM","SIGINT"])process.once(sig,()=>{try{radar.flush();}catch{}try{pulse.flush();}catch{}try{setups.flush();}catch{}try{pumplab.flush();}catch{}try{gainers.flush();}catch{}try{hunt.flush();}catch{}try{nextra.flush();}catch{}try{ailist.flush();}catch{}try{saveOI();}catch{}process.exit(0);});
app.get("/api/backtest",async(req,res)=>{try{if(limited(req,30))return res.status(429).json({error:"Too many requests."});const symbol=String(req.query.symbol||"").toUpperCase();if(!/^[A-Z0-9]{4,24}$/.test(symbol))return res.status(400).json({error:"Invalid symbol."});const rows=await fetchRows(symbol,"4h",500),closes=rows.map(x=>num(x[4])),values=closes.map((_,i)=>i<PERIOD?null:rsi(closes.slice(0,i+1)));let entry=null,trades=[];for(let i=PERIOD+1;i<values.length;i++){const p=values[i-1],v=values[i];if(p==null||v==null)continue;if(entry===null&&p<30&&v>=30)entry={price:closes[i],time:num(rows[i][0])};else if(entry&&v>=50){trades.push({entry:entry.price,exit:closes[i],returnPct:(closes[i]-entry.price)/entry.price*100,entryTime:entry.time,exitTime:num(rows[i][0])});entry=null;}}const wins=trades.filter(t=>t.returnPct>0).length,net=trades.reduce((a,t)=>a+t.returnPct,0);let equity=0,peak=0,maxDd=0;for(const t of trades){equity+=t.returnPct;peak=Math.max(peak,equity);maxDd=Math.max(maxDd,peak-equity);}res.json({symbol,timeframe:"4h",period:14,historyBars:rows.length,trades:trades.length,wins,losses:trades.length-wins,winRate:trades.length?wins/trades.length*100:null,netReturnPct:net,maxDrawdownPct:maxDd,latestTrades:trades.slice(-8).reverse(),method:"Educational RSI-14 illustration: cross back above 30, exit at 50.",disclaimer:"Historical illustration only; excludes fees and slippage. Not a prediction or recommendation."});}catch(e){res.status(502).json({error:e.message});}});
const live=createLive({server,url:process.env.MEXC_FUTURES_WS||(process.env.MEXC_FUTURES_URL?FUT.replace(/^http/,"ws")+"/edge":"wss://contract.mexc.com/edge"),fsymOf:sym=>{const c=state.coins.get(sym);return c&&c.fsym?c.fsym:null;},logErr});
server.on("upgrade",(req,socket,head)=>{if(req.url==="/live"&&curSrc!=="spot")return live.handle(req,socket,head);if(req.url!=="/ws")return socket.destroy();wss.handleUpgrade(req,socket,head,ws=>wss.emit("connection",ws,req));});
wss.on("connection",ws=>{ws.send(JSON.stringify({type:"hello",data:{status:state.status,coins:state.coins.size,listed:state.universe.length,build:BUILD,settings:alerts.settings()}}));if(state.coins.size)ws.send(JSON.stringify({type:"market",data:marketPayload()}));});

/* ---- boot ----------------------------------------------------------------------------------- */
const every=(ms,fn)=>setInterval(()=>fn().catch(logErr),ms);
/* stocks / ETFs / indices / commodities that MEXC lists as futures: drop them from every stored list (MEXC's own metadata decides) */
const isTradfi=sym=>{const s=String(sym||"").toUpperCase(),k=s.includes("_")?s:/USDT$/.test(s)?s.replace(/USDT$/,"_USDT"):s+"_USDT";const i=contractInfo.get(k);return !!(i&&i.tradfi)||nonCrypto(s.replace(/_?USDT$/,""));};
function purgeTradfi(){if(!contractInfo.size)return;let n=0;for(const m of[alerts,radar,setups,pumplab,hunt,gainers,nextra,daily,ailist]){try{if(m&&typeof m.purge==="function")n+=Number(m.purge(isTradfi))||0;}catch(e){logErr(e);}}if(n)console.log("Removed "+n+" stock/ETF/commodity entries from stored lists");}
server.listen(PORT,"0.0.0.0",async()=>{
  console.log("NORDVEX RSI Screener listening on "+PORT);
  for(;;){try{state.status="LOADING UNIVERSE";await refreshUniverse();break;}catch(e){state.status="DEGRADED";logErr(e);console.error("Universe load failed, retrying in 20s:",e.message);await sleep(20000);}}
  console.log("Universe ready:",state.coins.size,"coins /",state.universe.length,"listed USDT pairs");
  state.status="LOADING RSI HISTORY 0%";
  refreshContracts().then(()=>{purgeTradfi();return refreshOI();}).catch(logErr);mcap.start();setTimeout(()=>daily.start(),20000).unref();
  every(20000,refreshOI);every(3600000,async()=>{await refreshContracts();purgeTradfi();});setTimeout(purgeTradfi,15000).unref();
  setInterval(()=>{if(curSrc&&curSrc!==SRC()){try{resetForSource();}catch(e){logErr(e);}refreshUniverse().then(()=>refreshOI()).catch(logErr);}},2000).unref();
  every(15000,refreshTickers);every(Math.max(3000,Number(process.env.UNIVERSE_REFRESH_MS||120000)),refreshUniverse);
  setInterval(()=>{computeProgress();updateStatus();if(state.progress.loaded<state.progress.total)broadcast("progress",{...state.progress,done:state.progress.loaded,status:state.status});},3000);
  setInterval(()=>{if(dirty){dirty=false;broadcastMarket();}},5000);
  for(let i=0;i<4;i++)worker();
  pumplab.start();
});
