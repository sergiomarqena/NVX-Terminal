/* Pump Lab. Learns from public MEXC 15m candles what coins looked like in the hours BEFORE they pumped, and compares that with
   what normal moments look like (the "control group"). From that it builds a data-driven Pump Potential score (0-100) for the coins
   on the Golden list and in the Early Pump Radar. No API key: only public candles, fetched through the screener's shared, paced REST helper.
   Pump = price rises >= pumpPct (default 15 %) within the next 4 h; a "big" pump is >= bigPct (default 30 %).
   Features use closed candles only (no look-ahead) and no moving averages: volume build-up, volume spike, tight range (coil),
   RSI 15m level and turn, flush then recovery, strength vs BTC, 24 h move and position in the 24 h range.
   The score is validated on data it was not trained on (last 30 % of the pumps in time) and the report says how well it did.
   It is a statistical decision aid, not a prediction and not financial advice. State: DATA_DIR/pumplab.json */
import fs from "node:fs";
import path from "node:path";
import {BIG} from "./radar.js";

const BAR=15*60000,H=3600000,LOOK=100,MAXEV=3000,MAXCTL=6000;
const DEF={enabled:true,pumpPct:15,bigPct:30,windowH:4,minQuoteVolume:150000,maxCoins:260,pages:2,refreshH:6,excludeBig:true};
const FN=["volBuild","volSpike","coil","rsi15","rsiTurn","dropped","recov","rel4h","chg24","posRange"];
const clamp=(v,a,b,d)=>{v=Number(v);return Number.isFinite(v)?Math.min(b,Math.max(a,v)):d;};
const r2=x=>x==null||!Number.isFinite(x)?null:Math.round(x*100)/100;
const r3=x=>x==null||!Number.isFinite(x)?null:Math.round(x*1000)/1000;
const med=a=>{if(!a.length)return null;const s=[...a].sort((x,y)=>x-y),m=s.length>>1;return s.length%2?s[m]:(s[m-1]+s[m])/2;};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const yieldNow=()=>new Promise(r=>setImmediate(r));

/* RSI(14) (Wilder) of closes[0..end] */
function rsiAt(cl,end){const P=14;if(end<P)return null;let g=0,l=0;for(let i=1;i<=P;i++){const d=cl[i]-cl[i-1];g+=Math.max(d,0);l+=Math.max(-d,0);}g/=P;l/=P;
  for(let i=P+1;i<=end;i++){const d=cl[i]-cl[i-1];g=(g*13+Math.max(d,0))/14;l=(l*13+Math.max(-d,0))/14;}return l===0?(g===0?50:100):100-100/(1+g/l);}

/* the feature vector at bar i (candles: arrays t,h,l,c,q = quote volume). btc(t) -> BTC close at that time or null. */
export function features(k,i,btc){
  if(i<LOOK||i>=k.c.length)return null;
  const c=k.c[i],base=[];for(let j=i-LOOK;j<=i-8;j++)base.push(k.q[j]);const m=med(base);if(!(m>0)||!(c>0))return null;
  let v4=0,vmax=0;for(let j=i-3;j<=i;j++){v4+=k.q[j];vmax=Math.max(vmax,k.q[j]);}
  let hi=0,lo=Infinity;for(let j=i-31;j<=i;j++){hi=Math.max(hi,k.h[j]);lo=Math.min(lo,k.l[j]);}
  const r=rsiAt(k.c,i),rp=rsiAt(k.c,i-4);if(r==null||rp==null)return null;
  let mn=Infinity;for(let j=i-23;j<=i;j++)mn=Math.min(mn,k.l[j]);
  let h96=0,l96=Infinity;for(let j=i-95;j<=i;j++){h96=Math.max(h96,k.h[j]);l96=Math.min(l96,k.l[j]);}
  const b1=btc(k.t[i]),b0=btc(k.t[i-16]),rel=b1>0&&b0>0?((c/k.c[i-16]-1)-(b1/b0-1))*100:0;
  return[v4/4/m,vmax/m,(hi/lo-1)*100,r,r-rp,(mn/k.c[i-24]-1)*100,(c/mn-1)*100,rel,(c/k.c[i-96]-1)*100,h96>l96?(c-l96)/(h96-l96):.5];
}

/* pump events + control samples inside one coin's candle series */
export function scan(k,btc,s,sym){
  const n=k.c.length,W=Math.round(s.windowH*4),up=1+s.pumpPct/100,big=1+s.bigPct/100,ev=[],ctl=[];let eligible=0;
  for(let i=LOOK;i<n-W-1;i++){
    let mx=0;for(let j=i+1;j<=i+W;j++)mx=Math.max(mx,k.h[j]);const ratio=mx/k.c[i];
    if(ratio>=up){
      const f=features(k,i,btc);
      if(f&&median3(k,i)>=s.minBarQuote){ev.push({s:sym,t:k.t[i],pk:r2((ratio-1)*100),big:ratio>=big?1:0,f:f.map(r3)});eligible++;}
      i+=2*W;continue;                                               // one event per cluster; skip the run itself
    }
    eligible++;
    if(ratio<1.05&&i%7===3){const f=features(k,i,btc);if(f&&median3(k,i)>=s.minBarQuote)ctl.push({s:sym,t:k.t[i],f:f.map(r3)});}
  }
  return{ev,ctl,eligible};
}
const median3=(k,i)=>med([k.q[i],k.q[i-1],k.q[i-2],k.q[i-3],k.q[i-4],k.q[i-5],k.q[i-6]]);

/* ---------- model ---------- */
const quant=(a,p)=>{const s=[...a].sort((x,y)=>x-y);return s[Math.min(s.length-1,Math.max(0,Math.floor(p*(s.length-1))))];};
const binOf=(edges,v)=>{let b=0;while(b<edges.length&&v>edges[b])b++;return b;};

export function fit(ev,ctl){
  const model={edges:[],w:[],bins:[]};
  for(let f=0;f<FN.length;f++){
    const e=[.25,.5,.75].map(p=>quant(ctl.map(x=>x.f[f]),p)),nb=e.length+1,E=new Array(nb).fill(0),C=new Array(nb).fill(0);
    for(const x of ev)E[binOf(e,x.f[f])]++;for(const x of ctl)C[binOf(e,x.f[f])]++;
    const w=[],bins=[];
    for(let b=0;b<nb;b++){
      const lift=((E[b]+.5)/(ev.length+2))/((C[b]+.5)/(ctl.length+2));
      w.push(Math.max(-1.2,Math.min(1.2,Math.log(lift)*.6)));bins.push({ev:E[b],ctl:C[b],lift:r2(lift)});}
    model.edges.push(e.map(r3));model.w.push(w);model.bins.push(bins);
  }
  model.sums=[];const sc=ctl.map(x=>raw(model,x.f)).sort((a,b)=>a-b);
  for(let p=0;p<=100;p++)model.sums.push(r3(sc[Math.min(sc.length-1,Math.floor(p/100*(sc.length-1)))]));
  return model;
}
export function raw(model,f){let s=0;for(let i=0;i<FN.length;i++)s+=model.w[i][binOf(model.edges[i],f[i])];return s;}
export function pct(model,rawSum){const a=model.sums;if(rawSum<=a[0])return 0;if(rawSum>=a[100])return 100;let lo=0;while(lo<100&&a[lo+1]<rawSum)lo++;const d=a[lo+1]-a[lo];return Math.round(lo+(d>0?(rawSum-a[lo])/d:0));}

const fmtX=v=>(v>=10?v.toFixed(0):v.toFixed(1))+"×";
const sgn=v=>(v>=0?"+":"")+v.toFixed(1)+"%";
const WHY={
  volBuild:v=>"volume building: "+fmtX(v)+" its normal in the last hour",
  volSpike:v=>"a volume burst: biggest 15m bar "+fmtX(v)+" normal",
  coil:v=>v<=6?"tight range ("+v.toFixed(1)+"% in 8 h): coiled":v>=25?"very volatile ("+v.toFixed(0)+"% range in 8 h)":"range "+v.toFixed(1)+"% in 8 h",
  rsi15:v=>"RSI 15m at "+v.toFixed(0),
  rsiTurn:v=>"RSI 15m turning "+(v>=0?"up":"down")+" ("+(v>=0?"+":"")+v.toFixed(0)+" in 1 h)",
  dropped:v=>"flushed "+v.toFixed(1)+"% in the last 6 h",
  recov:v=>"recovering "+sgn(v)+" off the low",
  rel4h:v=>v>=0?"stronger than BTC by "+sgn(v)+" (4 h)":"weaker than BTC by "+Math.abs(v).toFixed(1)+"% (4 h)",
  chg24:v=>"24 h move "+sgn(v),
  posRange:v=>"price in the "+(v<.33?"lower":v>.66?"upper":"middle")+" part of its 24 h range"};

export function explain(model,f){
  const parts=FN.map((n,i)=>({n,i,c:model.w[i][binOf(model.edges[i],f[i])]})).filter(x=>x.c>=.2).sort((a,b)=>b.c-a.c).slice(0,3);
  const neg=FN.map((n,i)=>({n,i,c:model.w[i][binOf(model.edges[i],f[i])]})).filter(x=>x.c<=-.35).sort((a,b)=>a.c-b.c).slice(0,1);
  return{good:parts.map(x=>WHY[x.n](f[x.i])),bad:neg.map(x=>WHY[x.n](f[x.i]))};
}

/* ---------- the service ---------- */
export function createPumpLab({app,coins,get,klines,alerts,watch,ready,logErr,isBig}){
  const DIR=process.env.DATA_DIR||process.env.RAILWAY_VOLUME_MOUNT_PATH||path.join(process.cwd(),"data"),FILE=path.join(DIR,"pumplab.json");
  let db={settings:{...DEF},ev:[],ctl:[],eligible:0,runEv:0,model:null,report:null,lastRun:0};
  try{const d=JSON.parse(fs.readFileSync(FILE,"utf8"));db={...db,...d,settings:{...DEF,...(d.settings||{})},ev:d.ev||[],ctl:d.ctl||[]};}catch{}
  const S=()=>db.settings;
  let saveT=null,run={running:false,done:0,total:0,startedAt:0,error:null,phase:""},scores=new Map(),bigSet=new Set(BIG);
  const save=()=>{clearTimeout(saveT);saveT=setTimeout(()=>{try{fs.mkdirSync(DIR,{recursive:true});fs.writeFileSync(FILE+".tmp",JSON.stringify(db));fs.renameSync(FILE+".tmp",FILE);}catch(e){logErr(e);}},500);};

  /* up to `pages` x 1000 15m candles (about 10 days each), oldest first, last (still open) candle dropped */
  async function history(symbol,pages){
    let rows=[],end=null;
    for(let p=0;p<pages;p++){
      const rs=await get("/api/v3/klines?symbol="+symbol+"&interval=15m&limit=1000"+(end?"&endTime="+end:""),3);
      if(!Array.isArray(rs)||!rs.length)break;
      rows=rs.concat(rows);end=Number(rs[0][0])-1;if(rs.length<900)break;
    }
    rows.pop();
    const k={t:[],h:[],l:[],c:[],q:[]};
    for(const x of rows){const c=+x[4];k.t.push(+x[0]);k.h.push(+x[2]);k.l.push(+x[3]);k.c.push(c);k.q.push(x[7]!==undefined&&+x[7]>0?+x[7]:(+x[5])*c);}
    return k;
  }
  const btcFn=k=>{const m=new Map();for(let i=0;i<k.t.length;i++)m.set(k.t[i],k.c[i]);return t=>m.get(t)||null;};

  function analyse(){
    const ev=db.ev,ctl=db.ctl;if(ev.length<25||ctl.length<200){db.model=null;db.report={ok:false,reason:"Not enough pumps yet ("+ev.length+" found, need at least 25). Run the backfill again later or lower the pump size.",events:ev.length,controls:ctl.length};return;}
    const ts=ev.map(e=>e.t).sort((a,b)=>a-b),T=ts[Math.floor(ts.length*.7)];
    const trE=ev.filter(e=>e.t<T),teE=ev.filter(e=>e.t>=T),trC=ctl.filter(x=>x.t<T),teC=ctl.filter(x=>x.t>=T);
    let validation=null;
    if(trE.length>=15&&teE.length>=8&&trC.length>=100&&teC.length>=60){
      const m=fit(trE,trC),sc=x=>pct(m,raw(m,x.f)),buckets=[[90,100,"Score 90+"],[75,89,"Score 75-89"],[50,74,"Score 50-74"],[0,49,"Score under 50"]];
      const base=db.eligible>0?(db.runEv||0)/db.eligible*100:null;
      validation={trainEvents:trE.length,testEvents:teE.length,buckets:buckets.map(([a,b,label])=>{
        const e=teE.filter(x=>{const s=sc(x);return s>=a&&s<=b;}).length,c=teC.filter(x=>{const s=sc(x);return s>=a&&s<=b;}).length;
        const lift=((e+.5)/(teE.length+2))/((c+.5)/(teC.length+2));return{label,events:e,share:r2(e/teE.length*100),controlShare:r2(c/teC.length*100),lift:r2(lift),rate:base==null?null:r2(base*lift)};})};
    }
    db.model=fit(ev,ctl);
    const base=db.eligible>0?(db.runEv||0)/db.eligible*100:null;
    const med1=(arr,i)=>r2(med(arr.map(x=>x.f[i])));
    db.report={ok:true,events:ev.length,bigEvents:ev.filter(e=>e.big).length,controls:ctl.length,coins:new Set(ev.map(e=>e.s)).size,baseRate:r2(base),
      from:ts[0],to:ts[ts.length-1],validation,
      features:FN.map((n,i)=>({name:n,edges:db.model.edges[i],bins:db.model.bins[i],weights:db.model.w[i].map(r2),pumpMedian:med1(ev,i),normalMedian:med1(ctl,i),strength:r2(Math.max(...db.model.w[i])-Math.min(...db.model.w[i]))})).sort((a,b)=>b.strength-a.strength),
      topPumps:[...ev].sort((a,b)=>b.pk-a.pk).slice(0,12).map(e=>({s:e.s,t:e.t,pk:e.pk}))};
  }

  async function backfill(){
    if(run.running)return false;
    run={running:true,done:0,total:0,startedAt:Date.now(),error:null,phase:"starting"};
    try{
      const s=S(),list=[...coins().values()].filter(c=>c.price>0&&(c.quoteVolume||0)>=s.minQuoteVolume&&!(s.excludeBig&&(isBig?isBig(c):bigSet.has(String(c.base||"").toUpperCase())))&&c.symbol!=="BTCUSDT")
        .sort((a,b)=>b.quoteVolume-a.quoteVolume).slice(0,s.maxCoins);
      run.total=list.length+1;run.phase="BTC";
      const btc=btcFn(await history("BTCUSDT",s.pages));run.done=1;
      const seen=new Set(db.ev.map(e=>e.s+"|"+e.t)),cseen=new Set(db.ctl.map(x=>x.s+"|"+x.t));let newEligible=0,runEv=0;
      s.minBarQuote=Math.max(500,s.minQuoteVolume/96*.25);                       // a typical 15m bar must trade at least this many USDT
      run.phase="coins";
      for(const c of list){
        try{
          const k=await history(c.symbol,s.pages);
          if(k.c.length>LOOK+40){
            const r=scan(k,btc,s,c.symbol);newEligible+=r.eligible;runEv+=r.ev.length;
            for(const e of r.ev){const key=e.s+"|"+e.t;if(!seen.has(key)){seen.add(key);db.ev.push(e);}}
            for(const x of r.ctl){const key=x.s+"|"+x.t;if(!cseen.has(key)){cseen.add(key);db.ctl.push(x);}}
          }
        }catch(e){logErr(e);if(/backing off/.test(String(e.message)))await sleep(15000);}
        run.done++;await yieldNow();
      }
      /* "eligible" is only used as the denominator of the base rate: keep it matched with the events kept */
      db.eligible=Math.max(newEligible,1);db.runEv=runEv;      // base rate = pumps per eligible bar of THIS scan
      db.ev.sort((a,b)=>a.t-b.t);if(db.ev.length>MAXEV)db.ev=db.ev.slice(-MAXEV);
      if(db.ctl.length>MAXCTL){db.ctl.sort((a,b)=>a.t-b.t);const step=db.ctl.length/MAXCTL;db.ctl=Array.from({length:MAXCTL},(_,i)=>db.ctl[Math.floor(i*step)]);}
      run.phase="learning";analyse();db.lastRun=Date.now();scores.clear();save();
    }catch(e){run.error=e.message;logErr(e);}
    run.running=false;run.phase="done";return true;
  }

  /* ---------- live scoring ---------- */
  async function scoreOne(symbol,btcF){
    const m=db.model;if(!m)return null;
    const hit=scores.get(symbol);if(hit&&Date.now()-hit.at<150000)return hit;
    const r=await klines(symbol,"15m",260),cs=r.candles;if(!cs||cs.length<LOOK+10)return null;
    cs.pop();
    const k={t:[],h:[],l:[],c:[],q:[]};for(const x of cs){k.t.push(x[0]);k.h.push(x[2]);k.l.push(x[3]);k.c.push(x[4]);k.q.push(x[6]!==undefined&&x[6]>0?x[6]:x[5]*x[4]);}
    const f=features(k,k.c.length-1,btcF);if(!f)return null;
    const rs=raw(m,f),score=pct(m,rs),ex=explain(m,f);
    const out={symbol,score,raw:rs,good:ex.good,bad:ex.bad,at:Date.now(),f:f.map(r2)};
    scores.set(symbol,out);if(scores.size>500)scores.delete(scores.keys().next().value);return out;
  }
  async function scoreMany(symbols){
    if(!db.model)return{};
    const out={};let btcF=()=>null;
    try{const r=await klines("BTCUSDT","15m",260);const m=new Map(r.candles.map(x=>[x[0],x[4]]));btcF=t=>m.get(t)||null;}catch{}
    for(const s of symbols.slice(0,120)){try{const o=await scoreOne(s,btcF);if(o)out[s]=o;}catch(e){/* keep going */}}
    return out;
  }
  /* market-wide board: a rotating batch of liquid, non-big coins is scored every ~2.5 min (about 45 candle requests), so the page can list
     the coins that look most like the moments before pumps right now, BEFORE any RSI alert fires. Entries older than 25 min drop out. */
  let cursor=0;const board=new Map();
  async function scanBoard(){
    if(!db.model||run.running||!ready())return;
    const s=S(),list=[...coins().values()].filter(c=>c.price>0&&(c.quoteVolume||0)>=s.minQuoteVolume&&c.symbol!=="BTCUSDT"&&!(s.excludeBig&&(isBig?isBig(c):false))).sort((a,b)=>b.quoteVolume-a.quoteVolume).slice(0,s.maxCoins);
    if(!list.length)return;
    let btcF=()=>null;try{const r=await klines("BTCUSDT","15m",260);const m=new Map(r.candles.map(x=>[x[0],x[4]]));btcF=t=>m.get(t)||null;}catch{}
    const n=Math.min(45,list.length);
    for(let i=0;i<n;i++){
      const c=list[(cursor+i)%list.length];
      try{const o=await scoreOne(c.symbol,btcF);if(o)board.set(c.symbol,{...o,base:c.base,name:c.mcapName||null,price:c.price,qv:c.quoteVolume||0,chg24:c.change24h});}catch{}
    }
    cursor=(cursor+n)%list.length;
    const cut=Date.now()-25*60000;for(const[k,v]of board)if(v.at<cut||!coins().has(k))board.delete(k);
  }
  const topList=()=>{
    const m=db.model;if(!m)return[];
    return[...board.values()].sort((a,b)=>b.raw-a.raw).slice(0,12).map(v=>{const c=coins().get(v.symbol)||{};
      return{symbol:v.symbol,base:v.base,name:v.name,score:v.score,top1:v.raw>=m.sums[99],good:v.good,bad:v.bad,price:c.price||v.price,chg24:c.change24h??v.chg24,qv:c.quoteVolume||v.qv,at:v.at};});
  };
  const tracked=()=>{try{return[...new Set(watch())];}catch{return[];}};
  async function refreshTracked(){const t=tracked();if(t.length)await scoreMany(t);}

  /* ---------- API ---------- */
  const rate=()=>{const m=db.report&&db.report.baseRate;return m;};
  app.get("/api/pumplab",(_q,res)=>res.json({settings:S(),report:db.report,run,lastRun:db.lastRun,hasModel:!!db.model,now:Date.now()}));
  app.get("/api/pumplab/scores",async(req,res)=>{
    try{
      const want=String(req.query.symbols||"").split(",").map(x=>x.trim().toUpperCase()).filter(x=>/^[A-Z0-9]{3,24}$/.test(x));
      const map=coins(),list=want.length?want.filter(x=>map.has(x)):tracked();
      res.json({ok:true,hasModel:!!db.model,baseRate:rate(),items:await scoreMany(list),now:Date.now()});
    }catch(e){res.status(502).json({ok:false,error:e.message});}});
  app.get("/api/pumplab/top",(_q,res)=>res.json({ok:true,hasModel:!!db.model,items:topList(),scanned:board.size,now:Date.now()}));
  app.post("/api/pumplab/run",alerts.auth,(_q,res)=>{if(run.running)return res.status(409).json({error:"Already running."});backfill();res.json({ok:true});});
  app.put("/api/pumplab/settings",alerts.auth,(req,res)=>{
    const b=req.body||{},s=S();
    s.pumpPct=clamp(b.pumpPct??s.pumpPct,5,100,DEF.pumpPct);s.bigPct=Math.max(s.pumpPct,clamp(b.bigPct??s.bigPct,10,300,DEF.bigPct));s.windowH=clamp(b.windowH??s.windowH,1,8,DEF.windowH);
    s.minQuoteVolume=clamp(b.minQuoteVolume??s.minQuoteVolume,10000,5e7,DEF.minQuoteVolume);s.maxCoins=Math.round(clamp(b.maxCoins??s.maxCoins,30,600,DEF.maxCoins));
    s.pages=Math.round(clamp(b.pages??s.pages,1,4,DEF.pages));s.refreshH=clamp(b.refreshH??s.refreshH,1,48,DEF.refreshH);
    if("enabled" in b)s.enabled=!!b.enabled;if("excludeBig" in b)s.excludeBig=!!b.excludeBig;
    save();res.json({ok:true,settings:s});});
  app.delete("/api/pumplab/data",alerts.auth,(_q,res)=>{db.ev=[];db.ctl=[];db.model=null;db.report=null;db.eligible=0;scores.clear();save();res.json({ok:true});});

  /* auto: first run a few minutes after the screener is ready, then every refreshH hours; scores of tracked coins refresh every 2 min */
  let timer=null;
  function start(){
    if(timer)return;
    timer=setInterval(()=>{
      if(!S().enabled||!ready()||run.running)return;
      if(Date.now()-db.lastRun>S().refreshH*H&&Date.now()-boot>180000)backfill();
    },60000);
    setInterval(()=>{if(S().enabled&&db.model&&!run.running)refreshTracked().catch(logErr);},120000);
    setInterval(()=>{if(S().enabled)scanBoard().catch(logErr);},150000);setTimeout(()=>{if(S().enabled)scanBoard().catch(logErr);},60000);
  }
  const boot=Date.now();
  return{start,backfill,scoreMany,db:()=>db};
}
