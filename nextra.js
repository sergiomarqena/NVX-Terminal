/* NEXTRA v3 - LONG / SHORT signals for real moves (1-10 %) on MEXC USDT perpetuals, with an automatic result tracker and a self-tuning learner.
   One ticker call every ~2 s feeds a rolling ~15 min history (price + 24h turnover) per coin. Three stages:
   1. CANDIDATE: a coin whose last-minute move is clearly bigger than its own normal wiggle, on a volume jump, still accelerating, at its
      5-minute extreme, and not already run (loose floor, so the learner can also study spikes that were not traded);
   2. CONFIRMATION (16 s later): the move must still be holding and not pulling back; the coin must have been QUIET before (coil), the 5m / 15m / 1h
      candles must point the same way, it must be liquid, and for BUY it must also be a graded Early Pump Setup (B or better);
   3. SIGNAL: entry at the confirmation price, a wide stop, no early scalp exits - a trailing exit only arms after +1.5 % - and up to 45 minutes to run.
   Nothing is ever sent to MEXC; every signal is followed on live prices so the win rate you see is the measured one, after costs.
   Every candidate - traded or rejected - is tracked for 45 min. The learner replays them with many filter + exit combinations, picks the best on the
   OLDER 65 % and reports it on the NEWER 35 % it never saw ("proven" only if that unseen part is clearly profitable and better than the current settings).
   Off by default. Settings are changed with the PIN. A decision aid, not financial advice. */
import fs from "node:fs";
import {context,setupsAt,simulate,summarise,sweepAt,OB_DEF,tfMs,HTF} from "./ob.js";
const MIN=60000,HOUR=3600000,DEC=16,TRACK=2700,VER=3;
const DEF={v:VER,enabled:false,telegram:true,tgClose:true,auto:true,maxPerHour:20,pollMs:2000,long:true,short:true,majors:true,majorScale:.4,
  minVol:1e6,minMove:.8,minZ:4,minVolx:2.5,maxPre:1.2,minCont:.1,maxPull:.3,maxCoil:2,minMtf:2,minTier:1,
  tp:10,sl:1.2,fadeArm:1.5,fadeFrac:.35,stallSec:480,maxHoldMin:45,cooldownMin:30,maxOpen:3,maxPerMin:2,cost:.1,
  mode:"ob",obSyms:["BTC","ETH","SOL","BNB","XRP","DOGE","XAU"],obTf:"1h",obFresh:true,obRetest:true,obSweep:true,obMajorOnly:false,obTrend:true,obMinRR:1.5,obMaxRR:4,obHold:48,obCooldownH:3,obMaxOpen:4,obGate:true,obMovers:true,obMoverN:10,obMoverMove:4,obMoverVol:5e6,obBtAlts:15};
const RANGE={pollMs:[1000,10000],minVol:[0,1e10],minMove:[.1,20],minZ:[1,30],minVolx:[1,50],maxPre:[0,20],minCont:[-3,5],maxPull:[0,5],maxCoil:[.2,20],minMtf:[0,3],minTier:[0,3],majorScale:[.1,1],tp:[.1,50],sl:[.1,20],fadeArm:[.05,20],fadeFrac:[.05,1],
  stallSec:[60,3600],maxHoldMin:[1,240],cooldownMin:[1,240],maxOpen:[1,10],maxPerMin:[1,20],maxPerHour:[0,500],cost:[0,1],obMinRR:[1,5],obMaxRR:[1.5,10],obHold:[4,200],obCooldownH:[0,48],obMaxOpen:[1,10],obMoverN:[0,30],obMoverMove:[1,30],obMoverVol:[0,1e9],obBtAlts:[0,30]};
const BOOL=["enabled","telegram","tgClose","auto","long","short","majors","obFresh","obRetest","obSweep","obMajorOnly","obTrend","obGate","obMovers"];
const KEEP=["enabled","telegram","tgClose","long","short","majors","maxPerHour","pollMs"];
const OB_TF=["15m","1h","4h"];
const MAJORS=new Set(["BTC","ETH"]);
const LBL=b=>/^(XAU|XAUT|GOLD)$/.test(b)?"XAUUSDT":b;
const r2=v=>Number.isFinite(v)?Math.round(v*100)/100:null;
const r3=v=>Number.isFinite(v)?Math.round(v*1000)/1000:null;
const clamp=(v,lo,hi,d)=>{v=Number(v);return Number.isFinite(v)?Math.min(hi,Math.max(lo,v)):d;};

export function cleanSettings(b,old=DEF){
  const o={...old,v:VER};b=b||{};
  for(const k of BOOL)if(b[k]!==undefined)o[k]=!!b[k];
  for(const[k,[lo,hi]]of Object.entries(RANGE))if(b[k]!==undefined)o[k]=clamp(b[k],lo,hi,o[k]);
  if(b.mode==="ob"||b.mode==="scalp")o.mode=b.mode;
  if(OB_TF.includes(b.obTf))o.obTf=b.obTf;
  if(b.obSyms!==undefined){const a=(Array.isArray(b.obSyms)?b.obSyms:String(b.obSyms).split(/[\s,;]+/)).map(x=>String(x).toUpperCase().replace(/[^A-Z0-9]/g,"").replace(/USDT$/,"")||"").filter(Boolean);if(a.length)o.obSyms=[...new Set(a)].slice(0,12);}
  if(!Array.isArray(o.obSyms)||!o.obSyms.length)o.obSyms=DEF.obSyms;
  return o;
}
/* settings saved by v1 had other detection / exit numbers: keep only the switches, take the new precise defaults */
function migrate(s){if(s&&s.v===VER)return cleanSettings(s,DEF);const k={};for(const n of KEEP)if(s&&s[n]!==undefined)k[n]=s[n];return cleanSettings(k,DEF);}

/* index of the newest sample at or before time tt (or -1 when the history does not reach back that far) */
function idxAt(buf,tt,slack=6000){
  const t=buf.t;if(!t.length||t[0]>tt+slack)return -1;
  for(let i=t.length-1;i>=0;i--)if(t[i]<=tt)return i;
  return 0;
}

/* the numbers a signal is built from, from the rolling history of one coin */
export function feats(buf){
  const n=buf.t.length;if(n<12)return null;
  const t=buf.t[n-1],p=buf.p[n-1],q=buf.q[n-1];
  const i10=idxAt(buf,t-10000),i30=idxAt(buf,t-30000),i60=idxAt(buf,t-60000),i300=idxAt(buf,t-300000);
  if(i60<0||i300<0)return null;                       /* needs at least ~5 minutes of history */
  const iB=idxAt(buf,t-600000),b=iB>=0?iB:i300;       /* baseline start: 10 min back, else 5 */
  const pc=(a,c)=>(a/c-1)*100,p60=buf.p[i60];
  const r10=i10>=0?pc(p,buf.p[i10]):0,r30=i30>=0?pc(p,buf.p[i30]):0,r60=pc(p,p60);
  const pre=pc(p60,buf.p[b]);                         /* drift BEFORE the last minute: was it already running? */
  /* this coin's normal 1-minute move: average |60 s move| sampled every 30 s over the baseline */
  let sum=0,cnt=0;
  for(let tau=t-120000;tau>=buf.t[b]+60000&&cnt<24;tau-=30000){const a=idxAt(buf,tau),c=idxAt(buf,tau-60000);if(a>=0&&c>=0){sum+=Math.abs(pc(buf.p[a],buf.p[c]));cnt++;}}
  const tm=Math.max(.04,cnt?sum/cnt:.1),z=Math.abs(r60)/tm;
  const v60=Math.max(0,q-buf.q[i60]),mins=Math.max(1,(buf.t[i60]-buf.t[b])/MIN),vb=Math.max(0,buf.q[i60]-buf.q[b])/mins;
  const volx=v60/Math.max(vb,q/1440*.2,1);
  let hi=-Infinity,lo=Infinity;for(let i=i300;i<n;i++){if(buf.p[i]>hi)hi=buf.p[i];if(buf.p[i]<lo)lo=buf.p[i];}
  return{t,p,q,r10,r30,r60,pre,z,volx,hi5:hi,lo5:lo,tm};
}

/* stage 1: LONG / SHORT / null (S = the thresholds to use; the live caller passes a loosened copy) */
export function detect(f,S,major){
  if(!f||!(f.q>=S.minVol))return null;
  const mm=S.minMove*(major?S.majorScale:1);
  if(S.long&&f.r60>=mm&&f.z>=S.minZ&&f.volx>=S.minVolx&&f.r10>=f.r60*.1&&f.r30>=f.r60*.4&&f.pre<=S.maxPre&&f.p>=f.hi5*.9985)return"LONG";
  if(S.short&&f.r60<=-mm&&f.z>=S.minZ&&f.volx>=S.minVolx&&f.r10<=f.r60*.1&&f.r30<=f.r60*.4&&f.pre>=-S.maxPre&&f.p<=f.lo5*1.0015)return"SHORT";
  return null;
}
/* the candidate floor is never stricter than the learner's lowest setting, so the learner always has rejected spikes to learn from */
const loose=S=>({...S,minMove:Math.min(S.minMove,.35),minZ:Math.min(S.minZ,3),minVolx:Math.min(S.minVolx,1.8),maxPre:Math.max(S.maxPre,3),minVol:Math.min(S.minVol,2e5)});

/* stage 2: the confirmation test on a candidate's decision numbers d (dir +1 long / -1 short) - shared by the live trader and the learner */
export function pass(d,S,major){
  const mm=S.minMove*(major?S.majorScale:1);
  return Math.abs(d.r60)>=mm&&d.z>=S.minZ&&d.volx>=S.minVolx&&d.dir*d.pre<=S.maxPre&&d.q>=S.minVol&&d.cont>=S.minCont&&d.pull<=S.maxPull&&d.r10d>=-.05&&(d.coil==null||d.coil<=S.maxCoil)&&(d.mtf||0)>=S.minMtf&&(d.dir<0||(d.tier||0)>=S.minTier);
}
/* the first confirmation rule a spike failed, in plain words (null = passed) */
export function why(d,S,major){
  const mm=S.minMove*(major?S.majorScale:1);
  if(Math.abs(d.r60)<mm)return"move too small";if(d.z<S.minZ)return"not unusual enough for this coin";if(d.volx<S.minVolx)return"volume jump too small";
  if(d.dir*d.pre>S.maxPre)return"already ran before";if(d.q<S.minVol)return"coin too thin";if(d.cont<S.minCont)return"move did not hold";if(d.pull>S.maxPull)return"pulled back too much";if(d.coil!=null&&d.coil>S.maxCoil)return"was not quiet before";if((d.mtf||0)<S.minMtf)return"5m/15m/1h not aligned";if(d.dir>0&&(d.tier||0)<S.minTier)return"not an Early Pump Setup";if(d.r10d<-.05)return"turned against us";return null;
}
/* stage 3: when a signal closes (g = gross % now, mfe = best gross so far, age in seconds) - shared by the live trader and the simulator */
export function exitReason(g,mfe,age,P){
  if(g<=-P.sl)return"STOP";
  if(g>=P.tp)return"TARGET";
  if(mfe>=P.fadeArm&&mfe-g>=P.fadeFrac*mfe)return"TRAIL";
  if(age>=P.stallSec&&mfe<.3)return"NO FOLLOW-THROUGH";
  if(age>=P.maxHoldMin*60)return"TIME";
  return null;
}
const strength=(d,S,major)=>Math.round(Math.min(100,8*Math.min(d.z,9)+6*Math.min(d.volx,9)+10*Math.abs(d.r60)/(S.minMove*(major?S.majorScale:1))));

/* replay one tracked candidate with an exit policy; returns net % (or null when it was never decided) */
function sim(c,P,cost){
  if(!c.d||!c.path||!c.path.length)return null;
  const dir=c.d.dir,P0=1+c.pdp/100;let mfe=0,g=0;
  for(const[dt,pc]of c.path){
    g=dir*((1+pc/100)/P0-1)*100;if(g>mfe)mfe=g;
    if(exitReason(g,mfe,dt-c.ddt,P))break;
  }
  return g-cost;
}
const FM=[.5,.8,1.2],FZ=[3,4.5,6],FV=[1.8,2.5,4],FQ=[1e6,3e6],FP=[.25,.4],FC=[0,.15],FCO=[1,2,3.5],FMT=[2,3],FT=[0,1,2];
const EXITS=[[.8,1.0,.35,6,30,240],[1.2,1.5,.35,10,45,480],[1.5,2,.4,10,45,600],[1,1.2,.3,5,20,300],[.7,.8,.4,2.5,12,180]].map(([sl,arm,frac,tp,h,st])=>({tp,sl,fadeArm:arm,fadeFrac:frac,stallSec:st,maxHoldMin:h}));
const EXKEYS=["tp","sl","fadeArm","fadeFrac","stallSec","maxHoldMin"],FKEYS=["minMove","minZ","minVolx","minVol","minCont","maxPull","maxCoil","minMtf","minTier"];

export function createNextra({app,ticks,alerts,ctx=()=>null,logErr=()=>{},autostart=true,feed=null}){
  const DIR=process.env.DATA_DIR||"./data",FILE=DIR+"/nextra.json",CFILE=DIR+"/nextra-cands.json";
  let db={settings:{...DEF},open:[],closed:[],ob:{bt:null,seen:[]}},cdb={done:[],tune:null,lastApply:0,total:0};
  try{const d=JSON.parse(fs.readFileSync(FILE,"utf8"));if(d)db={settings:migrate(d.settings),open:Array.isArray(d.open)?d.open:[],closed:Array.isArray(d.closed)?d.closed:[],ob:{bt:d.ob&&d.ob.bt||null,seen:d.ob&&Array.isArray(d.ob.seen)?d.ob.seen.slice(-80):[]}};}catch{}
  try{const d=JSON.parse(fs.readFileSync(CFILE,"utf8"));if(d&&d.v===VER&&Array.isArray(d.done))cdb={done:d.done.slice(-500),tune:d.tune||null,lastApply:d.lastApply||0,total:d.total||d.done.length};}catch{}
  const rej=[],bufs=new Map(),cool=new Map(),cands=new Map(),opens=[],tgSent=[];
  const st={lastPoll:0,coins:0,error:"",polls:0,signals:0,running:false,note:"",lastMs:0,rejected:0};
  let dirty=false,saveT=null,cdirty=false,csaveT=null,tuning=false,newSince=0,lastTune=0;
  const save=()=>{dirty=true;if(saveT)return;saveT=setTimeout(flush,5000);};
  const csave=()=>{cdirty=true;if(csaveT)return;csaveT=setTimeout(cflush,180000);};
  function flush(){saveT=null;if(dirty){dirty=false;try{fs.mkdirSync(DIR,{recursive:true});fs.writeFileSync(FILE+".tmp",JSON.stringify({settings:db.settings,open:db.open,closed:db.closed.slice(0,1000),ob:db.ob}));fs.renameSync(FILE+".tmp",FILE);}catch(e){logErr(e);}}cflush();}
  function cflush(){csaveT=null;if(!cdirty)return;cdirty=false;try{fs.mkdirSync(DIR,{recursive:true});fs.writeFileSync(CFILE+".tmp",JSON.stringify({v:VER,...cdb}));fs.renameSync(CFILE+".tmp",CFILE);}catch(e){logErr(e);}}

  const tg=async text=>{try{if(alerts&&alerts.sendTelegram)await alerts.sendTelegram(text,"nextra");}catch(e){logErr(e);}};
  const fmtP=p=>p>=100?p.toFixed(2):p>=1?p.toFixed(4):p>=.01?p.toFixed(5):p.toPrecision(4);

  function openTrade(c,price,S,t){
    const d=c.d,side=d.dir>0?"LONG":"SHORT",major=MAJORS.has(c.base),
      tr={id:c.sym+"|"+t,sym:c.sym,base:c.base,side,t0:t,entry:price,tp:S.tp,sl:S.sl,mfe:0,mae:0,gross:0,net:-S.cost,strength:strength(d,S,major),
      f:{r10:d.r10d*d.dir,r60:d.r60,pre:d.pre,z:d.z,volx:d.volx,q:d.q,cont:d.cont,pull:d.pull},last:price,seen:t};
    db.open.unshift(tr);opens.push(t);st.signals++;save();
    const cap=S.maxPerHour;while(tgSent.length&&t-tgSent[0]>HOUR)tgSent.shift();
    if(S.telegram&&(!cap||tgSent.length<cap)){tgSent.push(t);
      tg((side==="LONG"?"🟢 NEXTRA BUY (LONG) ":"🔴 NEXTRA SELL (SHORT) ")+c.base+"/USDT\nPrice "+fmtP(price)+" · "+(d.r60>=0?"+":"")+d.r60.toFixed(2)+"% in 60 s · volume "+d.volx.toFixed(1)+"× normal · move held for "+DEC+" s\nPlan: stop -"+S.sl+"% · trailing exit after +"+S.fadeArm+"% · up to "+S.maxHoldMin+" min · coin was quiet before, 5m/15m/1h agree\n(signal, not financial advice)");}
    return tr;
  }
  function closeTrade(tr,reason,t,S){
    const i=db.open.indexOf(tr);if(i>=0)db.open.splice(i,1);
    const c={id:tr.id,sym:tr.sym,base:tr.base,side:tr.side,t0:tr.t0,t1:t,entry:tr.entry,exit:tr.last,gross:r3(tr.gross),net:r3(tr.gross-S.cost),mfe:r3(tr.mfe),mae:r3(tr.mae),reason,dur:Math.round((t-tr.t0)/1000),strength:tr.strength,f:tr.f};
    db.closed.unshift(c);if(db.closed.length>1000)db.closed.length=1000;save();
    if(S.telegram&&S.tgClose&&tgSent.includes(tr.t0))tg((c.net>0?"✅ ":"⚠️ ")+"NEXTRA closed "+tr.base+" "+tr.side+": "+(c.net>=0?"+":"")+c.net.toFixed(2)+"% ("+reason.toLowerCase()+") after "+(c.dur>=60?Math.floor(c.dur/60)+"m ":"")+c.dur%60+"s");
    return c;
  }
  function manage(rowMap,t,S){
    for(const tr of [...db.open]){
      const row=rowMap.get(tr.sym),dir=tr.side==="LONG"?1:-1;
      if(row){tr.last=row.price;tr.seen=t;}else if(t-tr.seen>30000){closeTrade(tr,"NO DATA",t,S);continue;}
      tr.gross=dir*(tr.last/tr.entry-1)*100;tr.net=tr.gross-S.cost;tr.mfe=Math.max(tr.mfe,tr.gross);tr.mae=Math.min(tr.mae,tr.gross);
      const why=exitReason(tr.gross,tr.mfe,(t-tr.t0)/1000,{...S,tp:tr.tp,sl:tr.sl});
      if(why)closeTrade(tr,why,t,S);
    }
  }

  /* stage 2: the candidate is DEC seconds old - measure how it behaved, then trade it or just keep watching it for the learner */
  function decide(c,row,t,S,pc,dt){
    const b=bufs.get(c.sym),f=b&&feats(b);if(!f){cands.delete(c.sym);return;}
    const dir=c.dir,pD=row.price;let peak=c.p0;
    for(const[,q]of c.path){const pp=c.p0*(1+q/100);if(dir>0?pp>peak:pp<peak)peak=pp;}
    if(dir>0?pD>peak:pD<peak)peak=pD;
    const pB=c.p0/(1+c.f0.r60/100),rise=dir*(peak-pB);
    /* size / unusualness / volume are measured NOW (the move is still developing when the candidate is first seen); "pre" is from before the spike */
    c.d={dir,r60:r3(f.r60),z:r2(f.z),volx:r2(Math.max(f.volx,c.f0.volx)),pre:r3(c.f0.pre),q:Math.round(c.f0.q),cont:r3(dir*(pD/c.p0-1)*100),pull:r3(rise>0?Math.max(0,dir*(peak-pD)/rise):1),r10d:r3(dir*f.r10)};
    const cx=ctx(c.sym)||{};
    let hi=-Infinity,lo=Infinity;for(let i=0;i<b.t.length;i++){const a=c.t0-b.t[i];if(a>=60000&&a<=600000){if(b.p[i]>hi)hi=b.p[i];if(b.p[i]<lo)lo=b.p[i];}}
    c.d.coil=hi>0&&lo<Infinity?r2((hi/lo-1)*100):null;c.d.mtf=dir>0?(cx.up||0):(cx.dn||0);c.d.tier=cx.tier||0;
    c.pdp=r3(pc);c.ddt=Math.round(dt);
    const major=MAJORS.has(c.base);
    if(!pass(c.d,S,major)){st.rejected++;rej.unshift({base:c.base,side:dir>0?"LONG":"SHORT",why:why(c.d,S,major),r60:c.d.r60,z:c.d.z,volx:c.d.volx,cont:c.d.cont,pull:c.d.pull,t});if(rej.length>6)rej.length=6;return;}
    if(db.open.length>=S.maxOpen||opens.length>=S.maxPerMin||db.open.some(x=>x.sym===c.sym))return;
    openTrade(c,pD,S,t);
  }
  function track(rowMap,t,S){
    for(const[sym,c]of [...cands]){
      const row=rowMap.get(sym);
      if(!row){if(t-c.seen>30000)cands.delete(sym);continue;}
      c.seen=t;const dt=(t-c.t0)/1000,pc=(row.price/c.p0-1)*100;
      if(!c.d&&dt>=DEC){decide(c,row,t,S,pc,dt);if(!cands.has(sym))continue;}
      if(t-c.lastS>=(c.d?10000:3500)||(c.d&&!c.path.length)){c.lastS=t;c.path.push([Math.round(dt),r3(pc)]);}
      if(dt>=TRACK){
        cands.delete(sym);
        if(c.d&&c.path.length>5){cdb.done.push({sym,base:c.base,t0:c.t0,major:MAJORS.has(c.base),d:c.d,pdp:c.pdp,ddt:c.ddt,path:c.path.filter(x=>x[0]>=c.ddt)});cdb.total++;newSince++;if(cdb.done.length>500)cdb.done.splice(0,cdb.done.length-500);csave();}
      }
    }
  }

  /* one poll: rows = [{symbol,base,price,quoteVolume}] */
  function ingest(rows,t=Date.now()){
    if(db.settings.mode==='ob'){st.lastPoll=t;st.coins=rows.length;st.polls++;obManage(t);return;}
    const S=db.settings,cap=Math.ceil(15*MIN/S.pollMs)+80,rowMap=new Map();
    for(const r of rows){
      if(!(r.price>0))continue;rowMap.set(r.symbol,r);
      let b=bufs.get(r.symbol);if(!b){b={base:r.base,t:[],p:[],q:[]};bufs.set(r.symbol,b);}
      b.t.push(t);b.p.push(r.price);b.q.push(r.quoteVolume||0);
      if(b.t.length>cap){const k=b.t.length-(cap-60);b.t.splice(0,k);b.p.splice(0,k);b.q.splice(0,k);}
    }
    for(const[k,b]of bufs)if(t-b.t[b.t.length-1]>10*MIN)bufs.delete(k);
    st.lastPoll=t;st.coins=rowMap.size;st.polls++;
    manage(rowMap,t,S);
    while(opens.length&&t-opens[0]>MIN)opens.shift();
    track(rowMap,t,S);
    const L=loose(S);
    for(const[sym,b]of bufs){
      if(cands.size>=120)break;
      if(!rowMap.has(sym)||cands.has(sym))continue;
      const major=MAJORS.has(b.base);if(major&&!S.majors)continue;
      if(t-(cool.get(sym)||0)<S.cooldownMin*MIN||db.open.some(x=>x.sym===sym))continue;
      const f=feats(b),side=detect(f,L,major);
      if(side){cool.set(sym,t);cands.set(sym,{sym,base:b.base,dir:side==="LONG"?1:-1,t0:t,p0:f.p,f0:f,path:[],lastS:t,seen:t,d:null});}
    }
  }


  /* ============ ORDER-BLOCK MODE (default): trades from 1h order blocks, sweeps and 4h structure on the big coins ============ */
  const ob={movers:[],skipped:[],ctx:new Map(),scanning:false,lastScan:0,err:"",btRunning:false,cool:new Map(),note:""};
  const obOpts=S=>({...OB_DEF,tf:S.obTf,fresh:S.obFresh,retest:S.obRetest,sweep:S.obSweep,majorOnly:S.obMajorOnly,trend:S.obTrend,minRR:S.obMinRR,maxRR:S.obMaxRR,holdBars:S.obHold});
  const obClosedOnly=(c,ms)=>{const now=Date.now();return c.length&&c[c.length-1][0]+ms>now?c.slice(0,-1):c;};
  async function obLoad(base,S,big=false){
    const ms=tfMs(S.obTf),h=HTF[S.obTf];
    const [a,b]=await Promise.all([feed.candles(base,S.obTf,big?2000:600),feed.candles(base,h,big?700:300)]);
    return{c:obClosedOnly(a,ms),c4:obClosedOnly(b,tfMs(h))};
  }
  const pctOf=(a,b)=>Math.abs(a-b)/b*100;
  function obOpen(base,sg,live,S,t){
    const dir=sg.dir,entry=live,risk=Math.abs(entry-sg.stop);
    const rr=Math.abs(sg.tp-entry)/risk;
    if(!(risk>0)||(dir>0?live<=sg.stop:live>=sg.stop)||rr<S.obMinRR*.9)return null;
    if(Math.abs(live-sg.entry)>.25*sg.risk||risk/entry*100<Math.max(.25,S.cost*4))return null;      // price already ran from the signal candle, or the stop would be so tight that costs eat it
    const tr={raw:base,id:base+"|"+sg.t+"|"+dir,sym:base+"USDT",base:LBL(base),side:dir>0?"LONG":"SHORT",t0:t,entry,tp:r3(pctOf(sg.tp,entry)),sl:r3(pctOf(sg.stop,entry)),stopPx:sg.stop,tpPx:sg.tp,rr:r2(rr),
      mfe:0,mae:0,gross:0,net:-S.cost,last:live,seen:t,mode:"ob",kind:sg.kind,major:!!sg.major,setup:sg.tags.join(" · "),tf:S.obTf,zone:sg.zone,bias:sg.bias,be:false,strength:null,f:{}};
    db.open.unshift(tr);db.ob.seen.push(tr.id);if(db.ob.seen.length>80)db.ob.seen.shift();st.signals++;save();
    if(S.telegram)tg((dir>0?"🟢 NEXTRA BUY (LONG) ":"🔴 NEXTRA SELL (SHORT) ")+LBL(base)+" · "+S.obTf.toUpperCase()+"\n"+tr.setup+(tr.major?"":"")+"\nEntry "+fmtP(entry)+" · Stop "+fmtP(sg.stop)+" (−"+tr.sl+"%) · Target "+fmtP(sg.tp)+" (+"+tr.tp+"%) · R:R "+tr.rr+"\n"+(sg.zone?"Zone "+fmtP(sg.zone.lo)+" – "+fmtP(sg.zone.hi)+" · ":"")+"4h structure: "+(sg.bias>0?"up":sg.bias<0?"down":"sideways")+"\nStop moves to entry after +1R. Not financial advice.");
    return tr;
  }
  function obClose(tr,reason,price,t,S){
    const i=db.open.indexOf(tr);if(i>=0)db.open.splice(i,1);
    const dir=tr.side==="LONG"?1:-1,gross=dir*(price/tr.entry-1)*100,net=gross-S.cost;
    const c={id:tr.id,sym:tr.sym,base:tr.base,side:tr.side,t0:tr.t0,t1:t,entry:tr.entry,exit:price,gross:r3(gross),net:r3(net),mfe:r3(tr.mfe),mae:r3(tr.mae),reason,dur:Math.round((t-tr.t0)/1000),mode:"ob",kind:tr.kind,major:tr.major,setup:tr.setup,tf:tr.tf,rr:tr.rr,r:r2(net/tr.sl),f:{}};
    db.closed.unshift(c);if(db.closed.length>1000)db.closed.length=1000;ob.cool.set(tr.raw||tr.base,t);save();
    if(S.telegram&&S.tgClose)tg((net>0?"✅ ":"⚠️ ")+"NEXTRA closed "+tr.base+" "+(dir>0?"BUY":"SELL")+": "+(net>=0?"+":"")+net.toFixed(2)+"% ("+(c.r>=0?"+":"")+c.r+"R, "+reason.toLowerCase()+") after "+(c.dur>=3600?Math.floor(c.dur/3600)+"h ":"")+Math.floor(c.dur%3600/60)+"m");
    return c;
  }
  function obManage(t){
    const S=db.settings;
    for(const tr of [...db.open]){
      if(tr.mode!=="ob")continue;
      const px=feed.price(tr.raw||tr.base),dir=tr.side==="LONG"?1:-1;
      if(px>0){tr.last=px;tr.seen=t;}else if(t-tr.seen>10*MIN){obClose(tr,"NO DATA",tr.last,t,S);continue;}
      tr.gross=dir*(tr.last/tr.entry-1)*100;tr.net=tr.gross-S.cost;tr.mfe=Math.max(tr.mfe,tr.gross);tr.mae=Math.min(tr.mae,tr.gross);
      if(!tr.be&&tr.gross>=tr.sl){tr.be=true;tr.stopPx=tr.entry;save();}
      const p=tr.last;
      if(dir>0?p<=tr.stopPx:p>=tr.stopPx){obClose(tr,tr.be?"BREAKEVEN":"STOP",p,t,S);continue;}
      if(dir>0?p>=tr.tpPx:p<=tr.tpPx){obClose(tr,"TARGET",p,t,S);continue;}
      if(t-tr.t0>=S.obHold*tfMs(S.obTf))obClose(tr,"TIME",p,t,S);
    }
  }
  /* the backtest of the last ~80 days decides what is allowed right now: a side, a coin or a setup type that is clearly losing on its own recent candles is paused,
     and it comes back by itself when a later backtest (every 6 h) turns positive. Not enough trades = no verdict. */
  function obGateWhy(base,sg){
    const S=db.settings,b=db.ob.bt;if(!S.obGate||!b||b.tf!==S.obTf)return "";
    const side=b.by&&b.by[sg.dir>0?"LONG":"SHORT"];
    if(side&&side.n>=30&&side.avgR<0)return (sg.dir>0?"BUY":"SELL")+" side paused: backtest "+side.avgR+"R over "+side.n+" trades";
    const p=(b.per||[]).find(x=>x.base===base);
    if(p&&p.n>=25&&p.avgR<-0.1)return LBL(base)+" paused: backtest "+p.avgR+"R over "+p.n+" trades";
    const k=b.by&&b.by[sg.kind];
    if(k&&k.n>=25&&k.avgR<-0.1)return sg.kind+" setups paused: backtest "+k.avgR+"R over "+k.n+" trades";
    return "";
  }
  function obGateInfo(){
    const S=db.settings,b=db.ob.bt;if(!S.obGate||!b)return{on:!!S.obGate,paused:[]};const out=[];
    for(const[k,l]of[["LONG","BUY side"],["SHORT","SELL side"]]){const a=b.by&&b.by[k];if(a&&a.n>=30&&a.avgR<0)out.push(l+" ("+a.avgR+"R)");}
    for(const p of b.per||[])if(p.n>=25&&p.avgR<-0.1)out.push(LBL(p.base)+" ("+p.avgR+"R)");
    for(const k of["FRESH","RETESTED","SWEEP","SWEEP+OB"]){const a=b.by&&b.by[k];if(a&&a.n>=25&&a.avgR<-0.1)out.push(k+" ("+a.avgR+"R)");}
    return{on:true,paused:out,skipped:ob.skipped.slice(0,5)};
  }
  async function obScan(){
    const S=db.settings;if(!feed||S.mode!=="ob"||!S.enabled||ob.scanning)return;
    ob.scanning=true;const o=obOpts(S),errs=[];
    try{
      const ms=tfMs(S.obTf);
      /* the coins on the move right now (big 24h change, enough volume) are read with the same order-block rules as the fixed coins */
      let mv=[];try{if(S.obMovers&&feed.movers)mv=feed.movers({n:S.obMoverN,minMove:S.obMoverMove,minVol:S.obMoverVol}).filter(b=>!S.obSyms.includes(b));}catch(e){logErr(e);}
      ob.movers=mv;const keep=new Set([...S.obSyms,...mv]);for(const k of [...ob.ctx.keys()])if(!keep.has(k))ob.ctx.delete(k);
      for(const base of [...S.obSyms,...mv]){
        try{
          /* the candles only change when a bar closes: look again about then, not every minute (saves the small server's CPU) */
          const e0=ob.ctx.get(base);if(e0&&Date.now()<e0.nextAt)continue;
          const{c,c4}=await obLoad(base,S);if(c.length<150){if(S.obSyms.includes(base))errs.push(base+": only "+c.length+" candles");continue;}
          const X=context(c,c4,o);const lastT=c[c.length-1][0];ob.ctx.set(base,{X,at:Date.now(),px:feed.price(base),nextAt:lastT+ms+ms+4000,barT:lastT});
          const i=c.length-1,t=Date.now();
          if(db.open.some(x=>(x.raw||x.base)===base&&x.mode==="ob")||db.open.filter(x=>x.mode==="ob").length>=S.obMaxOpen)continue;
          if(t-(ob.cool.get(base)||0)<S.obCooldownH*HOUR)continue;
          const all=setupsAt(X,i,o).filter(x=>(x.dir>0?S.long:S.short));
          const ss=all.filter(x=>{const g=obGateWhy(base,x);if(g){ob.skipped.unshift({t,base:LBL(base),why:g});ob.skipped.length=Math.min(ob.skipped.length,20);}return !g;});
          if(!ss.length)continue;ss.sort((x,y)=>(y.major-x.major)||(y.rr-x.rr));const sg=ss[0];
          const id=base+"|"+sg.t+"|"+sg.dir;if(db.ob.seen.includes(id))continue;
          const live=feed.price(base)||sg.entry;
          if(Math.abs(live-sg.entry)>.25*sg.risk){db.ob.seen.push(id);continue;}      // already ran away from the signal candle
          obOpen(base,sg,live,S,t);
        }catch(e){if(S.obSyms.includes(base))errs.push(base+": "+String(e.message||e).slice(0,60));if(!/backing off/.test(String(e.message)))logErr(e);}
      }
      ob.err=errs.join(" · ");ob.lastScan=Date.now();
    }finally{ob.scanning=false;}
  }
  /* the same rules replayed on each coin's own recent candles (about 80 days of 1h): what they would have done */
  async function obBacktest(){
    const S=db.settings;if(!feed||ob.btRunning)return db.ob.bt;ob.btRunning=true;
    try{
      const o=obOpts(S),all=[],per=[];
      /* the verdict is measured on the fixed coins AND the most liquid alts, so a handful of big coins cannot switch a whole side off */
      let alts=[];try{if(S.obBtAlts&&feed.liquid)alts=feed.liquid(S.obBtAlts+S.obSyms.length).filter(b=>!S.obSyms.includes(b)).slice(0,S.obBtAlts);}catch(e){logErr(e);}
      for(const base of [...S.obSyms,...alts]){
        try{const{c,c4}=await obLoad(base,S,true);if(c.length<300)continue;const X=context(c,c4,o),tr=simulate(X,o,S.cost,80);
          for(const x of tr){x.base=base;all.push(x);}const sm=summarise(tr).all;per.push({base,n:sm.n,win:sm.win,avgR:sm.avgR,sumR:sm.sumR,alt:!S.obSyms.includes(base)||undefined,days:Math.round(c.length*tfMs(S.obTf)/864e5)});}
        catch(e){per.push({base,err:String(e.message||e).slice(0,60)});}
        await new Promise(r=>setImmediate(r));
      }
      const cut=Date.now()-30*864e5;
      db.ob.bt={at:Date.now(),tf:S.obTf,cost:S.cost,rules:{minRR:S.obMinRR,maxRR:S.obMaxRR,trend:S.obTrend,fresh:S.obFresh,retest:S.obRetest,sweep:S.obSweep,majorOnly:S.obMajorOnly},...summarise(all),last30:summarise(all.filter(x=>x.t>=cut)).all,per};
      save();return db.ob.bt;
    }finally{ob.btRunning=false;}
  }
  /* nearest live zones per coin for the waiting screen / chart */
  function obWatch(){
    const out=[];
    for(const[base,e]of ob.ctx){
      const{X}=e,c=X.c,i=c.length-1,px=feed.price(base)||c[i][4];
      const alive=X.zones.filter(z=>z.j<i&&(z.brokenAt==null||z.brokenAt>i)&&i-z.j<=OB_DEF.maxAge);
      const near=d=>alive.filter(z=>z.dir===d).map(z=>({lo:z.lo,hi:z.hi,major:z.major,tests:z.clusters.length,dist:d>0?(px-z.hi)/px*100:(z.lo-px)/px*100})).filter(z=>z.dist>-1).sort((a,b)=>a.dist-b.dist)[0]||null;
      out.push({base:LBL(base),price:px,demand:near(1),supply:near(-1),bias:X.bias?X.bias[X.bias.length-1]:0});
    }
    return out;
  }

  /* the picture for the Chart tab: zones, sweeps, what the rules would have traded and where the next signal could come from (NEXTRA coins only) */
  const GOLDRE=/^(XAU|XAUT|GOLD)$/,CH_TF=["15m","1h","4h","1d"],obChartCache=new Map();
  function obPick(sym){const b=String(sym||"").toUpperCase().replace(/_?USDT$/,"");return db.settings.obSyms.find(x=>x===b||(GOLDRE.test(x)&&GOLDRE.test(b)))||((ob.movers||[]).includes(b)?b:null);}
  async function obChart(raw,tf){
    const S=db.settings,key=raw+"|"+tf,hit=obChartCache.get(key);
    if(hit&&Date.now()-hit.at<45000)return hit.p;
    const p=(async()=>{
      const o={...obOpts(S),tf},ms=tfMs(tf),h=HTF[tf];
      const [a,b]=await Promise.all([feed.candles(raw,tf,1000),feed.candles(raw,h,400)]);
      const c=obClosedOnly(a,ms),c4=obClosedOnly(b,tfMs(h));if(c.length<120)throw new Error("not enough candles yet");
      const X=context(c,c4,o),i=c.length-1,px=feed.price(raw)||c[i][4],T=k=>Math.round(c[Math.min(k,i)][0]/1000);
      const alive=z=>z.brokenAt==null&&z.j<=i&&i-z.j<=o.maxAge;
      const zinfo=z=>{const held=z.clusters.filter(q=>q.heldAt!=null).length;return{dir:z.dir,lo:z.lo,hi:z.hi,t0:T(z.ob),t1:z.brokenAt!=null?T(z.brokenAt):null,major:!!z.major,tests:z.clusters.length,held,state:z.brokenAt!=null?"broken":z.clusters.length?"tested":"fresh"};};
      const live=X.zones.filter(alive).map(zinfo).sort((p,q)=>Math.abs((p.lo+p.hi)/2-px)-Math.abs((q.lo+q.hi)/2-px)).slice(0,16);
      const gone=X.zones.filter(z=>z.brokenAt!=null&&i-z.brokenAt<=120&&i-z.j<=o.maxAge).map(zinfo).slice(-6);
      const sweeps=[];for(let k=Math.max(40,i-300);k<=i;k++)for(const d of[1,-1]){const w=sweepAt(c,X.atr,X.P,k,d,o);if(w)sweeps.push({t:T(k),dir:d,level:w.level,eq:!!w.eq});}
      const trades=simulate(X,o,S.cost,Math.max(60,i-400)).map(x=>({t:T(x.i),dir:x.dir,kind:x.kind,tags:x.tags,major:x.major,entry:x.entry,stop:x.stop,tp:x.tp,rr:Math.round(x.rr*10)/10,exit:x.exit,why:x.why,r:Math.round(x.r*100)/100,t1:T(x.i+x.bars)}));
      const pending=setupsAt(X,i,o).map(x=>({t:T(x.i),dir:x.dir,kind:x.kind,tags:x.tags,major:x.major,entry:x.entry,stop:x.stop,tp:x.tp,rr:Math.round(x.rr*10)/10}));
      const near=d=>{const q=live.filter(z=>z.dir===d&&(d>0?z.hi<=px*1.002:z.lo>=px*.998)).sort((p,r)=>(d>0?px-p.hi:p.lo-px)-(d>0?px-r.hi:r.lo-px))[0];return q?{...q,dist:Math.round((d>0?px-q.hi:q.lo-px)/px*1000)/10}:null;};
      return{base:LBL(raw),tf,price:px,bias:X.bias?X.bias[X.bias.length-1]:0,zones:live.concat(gone),sweeps,trades,pending,next:{buy:near(1),sell:near(-1)},at:Date.now()};
    })();
    obChartCache.set(key,{at:Date.now(),p});if(obChartCache.size>24)obChartCache.delete(obChartCache.keys().next().value);
    p.catch(()=>{if(obChartCache.get(key)&&obChartCache.get(key).p===p)obChartCache.delete(key);});
    return p;
  }
  let obTimer=null,obBtTimer=null;
  function obStart(){
    clearInterval(obTimer);clearInterval(obBtTimer);obTimer=null;obBtTimer=null;
    if(!feed||db.settings.mode!=="ob"||!db.settings.enabled)return;
    obTimer=setInterval(()=>obScan().catch(logErr),60000);obTimer.unref&&obTimer.unref();setTimeout(()=>obScan().catch(logErr),3000);
    obBtTimer=setInterval(()=>obBacktest().catch(logErr),6*HOUR);obBtTimer.unref&&obBtTimer.unref();
    if(!db.ob.bt||Date.now()-db.ob.bt.at>6*HOUR||db.ob.bt.tf!==db.settings.obTf)setTimeout(()=>obBacktest().catch(logErr),20000);
  }

  /* ---- learner ---- */
  const st2=a=>{const s=stat(a.map(x=>({net:x})));return{n:s.n,win:s.win,avg:s.avg,sum:s.sum};};
  async function tune(manual=false){
    if(tuning)return cdb.tune;
    const S=db.settings,C=cdb.done.filter(c=>c.d&&c.path&&c.path.length).sort((a,b)=>a.t0-b.t0),need=manual?30:100;
    lastTune=Date.now();
    if(C.length<need){cdb.tune={t:Date.now(),n:C.length,need,msg:"Still collecting: "+C.length+" of "+need+" confirmed spikes tracked."};cdirty=true;csave();return cdb.tune;}
    tuning=true;
    try{
      const split=Math.floor(C.length*.65),cost=S.cost,cur={};for(const k of EXKEYS)cur[k]=S[k];
      const pols=[...EXITS],nets=pols.map(P=>C.map(c=>sim(c,P,cost)));
      const curNet=C.map(c=>sim(c,S,cost)),curIdx=C.map((c,i)=>i).filter(i=>pass(C[i].d,S,C[i].major));
      let best=null,iter=0;
      for(const mm of FM)for(const z of FZ)for(const v of FV)for(const q of FQ)for(const pl of FP)for(const cn of FC)for(const co of FCO)for(const mt of FMT)for(const ti of FT){
        const F={minMove:mm,minZ:z,minVolx:v,minVol:q,minCont:cn,maxPull:pl,maxCoil:co,minMtf:mt,minTier:ti,maxPre:S.maxPre,majorScale:S.majorScale};
        const ids=[];for(let i=0;i<split;i++)if(pass(C[i].d,F,C[i].major))ids.push(i);
        if(ids.length>=20)for(let e=0;e<nets.length;e++){
          let n=0,s=0,s2=0;for(const i of ids){const x=nets[e][i];if(x==null)continue;n++;s+=x;s2+=x*x;}
          if(n<20)continue;const avg=s/n;if(avg<=0)continue;
          const sd=Math.sqrt(Math.max(0,s2/n-avg*avg)),score=avg-sd/Math.sqrt(n);
          if(!best||score>best.score)best={score,F,e};
        }
        if(++iter%120===0)await new Promise(r=>setImmediate(r));
      }
      const rs=(arr,lo,hi,F,net)=>{const o=[];for(let i=lo;i<hi;i++)if(pass(C[i].d,F,C[i].major)&&net[i]!=null)o.push(net[i]);return st2(o);};
      const mine=(lo,hi)=>{const o=[];for(const i of curIdx)if(i>=lo&&i<hi&&curNet[i]!=null)o.push(curNet[i]);return st2(o);};
      const curS={train:mine(0,split),test:mine(split,C.length),all:mine(0,C.length)};
      const out={t:Date.now(),n:C.length,need,trainN:split,testN:C.length-split,cur:curS,proven:false,msg:""};
      if(best){
        const F=best.F,P=pols[best.e],net=nets[best.e],set={};
        for(const k of FKEYS)set[k]=F[k];for(const k of EXKEYS)set[k]=P[k];
        const tr=rs(C,0,split,F,net),te=rs(C,split,C.length,F,net),al=rs(C,0,C.length,F,net);
        out.best={set,train:tr,test:te,all:al};
        out.proven=te.n>=12&&te.avg>.15&&te.avg>(curS.test.avg==null?-9:curS.test.avg);
        out.msg=out.proven?"Found a setting that is also profitable on "+te.n+" spikes it never saw ("+te.avg+"% avg after costs). Apply it, or leave Auto on.":
          te.n<12?"A candidate exists, but only "+te.n+" unseen spikes passed it - too few to trust. Keep collecting.":
          "Best setting on the old spikes did not hold on the newest ones ("+te.avg+"% avg) - not proven, not applied.";
      }else out.msg="No setting was profitable on the older spikes after costs. Honest answer: right now there is no edge in these spikes - better to wait than to trade them.";
      cdb.tune=out;newSince=0;cdirty=true;csave();
      if(out.proven&&S.auto&&Date.now()-cdb.lastApply>3*HOUR)applySet(out.best.set,true);
      return out;
    }catch(e){logErr(e);cdb.tune={t:Date.now(),n:C.length,need,msg:"Learner error: "+String(e.message||e).slice(0,100)};return cdb.tune;}
    finally{tuning=false;}
  }
  function applySet(set,auto){
    db.settings=cleanSettings(set,db.settings);cdb.lastApply=Date.now();if(cdb.tune)cdb.tune.applied=Date.now();save();cdirty=true;csave();
    if(db.settings.telegram)tg((auto?"🧠 NEXTRA learner applied new settings (proven on unseen spikes)":"🧠 NEXTRA settings applied")+": move ≥"+set.minMove+"% · z ≥"+set.minZ+" · volume ≥"+set.minVolx+"× · pullback ≤"+set.maxPull+" · target "+set.tp+"% · stop "+set.sl+"% · max "+set.maxHoldMin+" min");
  }

/* ---- stats ---- */
  function stat(a){
    const n=a.length;if(!n)return{n:0,win:null,avg:null,sum:0,pf:null,best:null,worst:null};
    const w=a.filter(x=>x.net>0),gp=w.reduce((s,x)=>s+x.net,0),gl=-a.filter(x=>x.net<=0).reduce((s,x)=>s+x.net,0);
    return{n,win:r2(w.length/n*100),avg:r2(a.reduce((s,x)=>s+x.net,0)/n),sum:r2(a.reduce((s,x)=>s+x.net,0)),pf:gl>0?r2(gp/gl):null,best:r2(Math.max(...a.map(x=>x.net))),worst:r2(Math.min(...a.map(x=>x.net)))};
  }
  function stat2(a){const r=a.filter(x=>Number.isFinite(x.r));return{n:r.length,sumR:r2(r.reduce((s,x)=>s+x.r,0)),avgR:r.length?r2(r.reduce((s,x)=>s+x.r,0)/r.length):null,byKind:Object.fromEntries([...new Set(a.map(x=>x.kind||"-"))].map(k=>{const q=a.filter(x=>(x.kind||"-")===k),w=q.filter(x=>x.net>0).length;return[k,{n:q.length,win:r2(w/q.length*100)}];}))};}
  function insights(){
    const a=db.closed.filter(x=>modeOf(x)==="scalp");if(a.length<40)return[];
    const out=[];
    for(const[k,label]of[["volx","volume jump (×)"],["z","move vs its normal wiggle (z)"],["r60","60 s move (%, absolute)"],["pre","drift before the signal (%)"]]){
      const v=x=>{const y=x.f[k];return k==="r60"||k==="pre"?Math.abs(y):y;};
      const vals=a.map(v).sort((p,q)=>p-q);let best=null;
      for(let q=.25;q<=.75;q+=.25){const th=vals[Math.floor(q*vals.length)],hi=a.filter(x=>v(x)>=th),lo=a.filter(x=>v(x)<th);if(hi.length<15||lo.length<15)continue;
        const d=stat(hi).avg-stat(lo).avg;if(!best||d>best.d)best={th:r2(th),d,hi:stat(hi),lo:stat(lo)};}
      if(best&&best.d>0.03)out.push({k,label,th:best.th,hi:best.hi,lo:best.lo});
    }
    return out;
  }
  const modeOf=x=>x.mode==="ob"?"ob":"scalp";
  const view=()=>{
    const S=db.settings,day=Date.now()-24*HOUR,now=Date.now(),M=S.mode==="ob"?"ob":"scalp",CL=db.closed.filter(x=>modeOf(x)===M),c24=CL.filter(x=>x.t1>=day),OP=db.open.filter(x=>modeOf(x)===M);
    return{settings:S,serverTime:now,mode:M,open:OP.map(x=>({id:x.id,sym:x.sym,base:x.base,side:x.side,t0:x.t0,entry:x.entry,now:x.last,gross:r3(x.gross),net:r3(x.net),mfe:r3(x.mfe),mae:r3(x.mae),tp:x.tp,sl:x.sl,strength:x.strength,f:x.f||{},maxHold:x.mode==="ob"?Math.round(S.obHold*tfMs(x.tf||S.obTf)/1000):S.maxHoldMin*60,setup:x.setup,kind:x.kind,major:x.major,rr:x.rr,stopPx:x.stopPx,tpPx:x.tpPx,be:x.be,tf:x.tf})),
      lastClosed:CL[0]||null,stats:{day:stat(c24),all:stat(CL),long:stat(CL.filter(x=>x.side==="LONG")),short:stat(CL.filter(x=>x.side==="SHORT"))},
      ob:M==="ob"?{syms:S.obSyms,movers:ob.movers||[],watch:obWatch(),bt:db.ob.bt,btRunning:ob.btRunning,err:ob.err,lastScan:ob.lastScan,scanning:ob.scanning,gate:obGateInfo(),live:stat2(CL)}:null,
      watch:[...cands.values()].filter(c=>!c.d).slice(0,4).map(c=>({base:c.base,side:c.dir>0?"LONG":"SHORT",age:Math.round((now-c.t0)/1000),dec:DEC})),
      learn:{tracked:cdb.done.length,total:cdb.total,active:cands.size,need:100,rejected:st.rejected,recent:rej,tuning,tune:cdb.tune,lastApply:cdb.lastApply},
      status:{...st,error:st.error,watching:bufs.size,since:st.lastPoll?Math.round((now-st.lastPoll)/1000):null}};
  };

  /* ---- polling ---- */
  let timer=null,busy=false,busyAt=0;
  async function poll(){
    if(busy){if(Date.now()-busyAt<60000)return;logErr(new Error('NEXTRA poll was stuck for 60 s - restarted'));}busy=true;const t0=busyAt=Date.now();
    try{const rows=await ticks();st.error="";if(!rows||!rows.length)st.note="No futures data (the screener is on Spot)";else{st.note="";ingest(rows,Date.now());}st.lastMs=Date.now()-t0;}
    catch(e){st.error=String(e&&e.message||e).slice(0,140);if(!/backing off/.test(st.error))logErr(e);}
    busy=false;
  }
  function loop(){clearTimeout(timer);timer=null;if(!db.settings.enabled){st.running=false;return;}st.running=true;timer=setTimeout(async()=>{await poll();loop();},db.settings.mode==="ob"?Math.max(5000,db.settings.pollMs):db.settings.pollMs);}

  app.get("/api/nextra",(_q,res)=>res.json(view()));
  app.get("/api/nextra/history",(req,res)=>{const n=Math.min(500,Math.max(1,+req.query.limit||100));res.json({mode:db.settings.mode==='ob'?'ob':'scalp',closed:db.closed.filter(x=>modeOf(x)===(db.settings.mode==='ob'?'ob':'scalp')).slice(0,n),stats:view().stats,insights:insights()});});
  app.put("/api/nextra/settings",alerts.auth,(req,res)=>{try{const was=db.settings.enabled;db.settings=cleanSettings(req.body,db.settings);save();if(db.settings.enabled&&!was){st.error="";}loop();obStart();res.json(view());}catch(e){res.status(400).json({error:e.message});}});
  app.delete("/api/nextra/history",alerts.auth,(_q,res)=>{const M=db.settings.mode==="ob"?"ob":"scalp";db.closed=db.closed.filter(x=>modeOf(x)!==M);db.open=db.open.filter(x=>modeOf(x)!==M);if(M==="ob")db.ob.seen=[];save();res.json(view());});
  app.post("/api/nextra/tune",alerts.auth,async(_q,res)=>{try{await tune(true);res.json(view());}catch(e){res.status(500).json({error:e.message});}});
  app.post("/api/nextra/tune/apply",alerts.auth,(_q,res)=>{const b=cdb.tune&&cdb.tune.best;if(!b)return res.status(400).json({error:"No learned setting to apply yet"});applySet(b.set,false);loop();res.json(view());});
  app.delete("/api/nextra/learn",alerts.auth,(_q,res)=>{cdb={done:[],tune:null,lastApply:0,total:0};cands.clear();newSince=0;cdirty=true;cflush();res.json(view());});
  app.post("/api/nextra/ob/backtest",alerts.auth,async(_q,res)=>{try{await obBacktest();res.json(view());}catch(e){res.status(500).json({error:e.message});}});
  app.get("/api/nextra/ob/chart",async(req,res)=>{
    const tf=String(req.query.tf||"1h"),raw=obPick(req.query.sym);
    if(!CH_TF.includes(tf))return res.status(400).json({error:"NEXTRA order blocks work on the 15m, 1h, 4h and 1d charts",tfs:CH_TF});
    if(!raw)return res.status(404).json({error:"NEXTRA order blocks are only drawn for its own coins",syms:db.settings.obSyms.map(LBL)});
    try{res.json(await obChart(raw,tf));}catch(e){res.status(502).json({error:String(e.message||e).slice(0,120)});}
  });
  app.get("/api/nextra/ob",(req,res)=>{const b=String(req.query.sym||"").toUpperCase().replace(/USDT$/,""),e=ob.ctx.get(b);if(!e)return res.status(404).json({error:"not scanned yet"});const{X}=e,i=X.c.length-1;res.json({base:b,tf:db.settings.obTf,zones:X.zones.filter(z=>z.j<i&&(z.brokenAt==null||z.brokenAt>i)&&i-z.j<=OB_DEF.maxAge).map(z=>({dir:z.dir,lo:z.lo,hi:z.hi,t:X.c[z.j][0],major:!!z.major,tests:z.clusters.length}))});});
  let tuneTimer=null;
  if(autostart){loop();obStart();tuneTimer=setInterval(()=>{if(db.settings.enabled&&cdb.done.length>=100&&Date.now()-lastTune>25*MIN&&newSince>=20)tune(false);},5*MIN);tuneTimer.unref&&tuneTimer.unref();}
  return{purge:ex=>{const n0=db.closed.length;db.closed=db.closed.filter(c=>c.mode==="ob"||!ex(c.sym));db.open=db.open.filter(c=>c.mode==="ob"||!ex(c.sym));for(const k of [...bufs.keys()])if(ex(k))bufs.delete(k);cdb.done=cdb.done.filter(c=>!ex(c.sym));if(db.closed.length!==n0)save();return n0-db.closed.length;},ingest,view,loop,flush,db:()=>db,cdb:()=>cdb,stat,bufs:()=>bufs,cands:()=>cands,tune,applySet};
}
