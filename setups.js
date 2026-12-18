/* Early Pump Setups (Golden > Early Pump tab). Looks for coins that are LOADING UP before a pump (quiet, tight price but rising volume, buying
   pressure, funding / open interest / order book / multi-day accumulation that agree) and grades each one S+ / A / B by how many independent
   confirmations it has. The old Early Pump Radar (fast move + volume jump) stays as "pumping now"; this is the earlier, stricter layer.
   Nine checks (each says pass / fail / n/a when its data is not there yet - n/a never counts as a pass):
     mtf    price up on 5m, 15m and 1h together (not overbought)      vol    traded volume per minute rising against its own normal
     buy    buyers (taker buys) take a growing share of the trades    tight  price coiling: last 2 hours within a narrow range
     fund   funding not crowded long (neutral / negative / slowly rising)   oi   open interest rising
     fresh  no big pump in the last 3-4 days (so the volume is not a leftover)   bids  big bid walls appearing (bigger than that coin's own normal)
     hidden slow net buying over the last 3 days while the price stays flat
   A coin that is already up much in the last hour / day is "late" and is never graded here.
   Every graded coin is logged and then followed for 4 hours: it is a HIT when it touches +hit% before -miss%, a MISS the other way round, FLAT if neither.
   The page shows these measured hit-rates per grade - that, not a promise, is the accuracy. Decision aid only, not financial advice. */
import fs from "node:fs";
import path from "node:path";

const MIN=60000,H=3600000,KEEP=800,CYCLE=15000;
export const CHECKS=[["mtf","Multi-timeframe up"],["vol","Volume rising"],["buy","Buying pressure"],["tight","Price tight"],["fund","Funding pre-pump"],["oi","Open interest rising"],["fresh","No big pump in 3-4 days"],["bids","Big bids appearing"],["hidden","Hidden buying (days)"]];
const KEYS=CHECKS.map(c=>c[0]);
const DEF={enabled:true,telegram:true,notify:{sp:true,a:true,b:false},minQuoteVolume:300000,hitPct:5,missPct:3,cooldownH:3,minSp:7,minA:5,minB:3,maxHour1:5,maxDay:30,tightPct:2.5};
const clamp=(v,a,b,d)=>{v=Number(v);return Number.isFinite(v)?Math.min(b,Math.max(a,v)):d;};
const r1=x=>x==null||!Number.isFinite(x)?null:Math.round(x*10)/10;
const r2=x=>x==null||!Number.isFinite(x)?null:Math.round(x*100)/100;
const sig=x=>{if(!(x>0))return null;const d=x>=100?2:x>=1?4:x>=.01?6:8;return Number(x.toFixed(d));};
const med=a=>{if(!a.length)return null;const s=[...a].sort((x,y)=>x-y),m=s.length>>1;return s.length%2?s[m]:(s[m-1]+s[m])/2;};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const RANK={sp:3,a:2,b:1};

/* ---- pure check functions (exported for tests) ---- */
export function mtfCheck(c,calc){
  let ups=0,n=0;const bits=[];
  for(const[tf,back]of[["5m",3],["15m",3],["1h",2]]){
    const f=c.frames&&c.frames[tf];if(!f||!f.closes||f.closes.length<back+3)continue;n++;
    const cl=f.closes,up=cl[cl.length-1]>cl[cl.length-1-back],r=calc?calc(c,tf):null,okR=r==null||(r>=45&&r<=76);
    if(up&&okR){ups++;bits.push(tf+"↑");}else bits.push(tf+(up?" hot":"–"));
  }
  if(n<3)return{ok:null,v:"history loading"};
  return{ok:ups===3,v:bits.join(" ")};
}
export function tightCheck(c,limit){
  const f=c.frames&&c.frames["5m"];if(!f||!f.closes||f.closes.length<24)return{ok:null,v:"history loading"};
  const x=f.closes.slice(-24);let hi=-Infinity,lo=Infinity;for(const v of x){if(v>hi)hi=v;if(v<lo)lo=v;}
  const r=(hi/lo-1)*100;return{ok:r<=limit,v:r.toFixed(1)+"% range in 2 h",val:r};
}
export function freshCheck(c,rows){
  if(rows&&rows.length>=48){
    const x=rows.slice(-96);let hi=-Infinity,lo=Infinity,bar=0;for(const r of x){if(r[4]>hi)hi=r[4];if(r[4]<lo)lo=r[4];if(r[1]>0)bar=Math.max(bar,(r[4]/r[1]-1)*100);}
    const range=(hi/lo-1)*100;return{ok:range<=30&&bar<9,v:"range "+range.toFixed(0)+"% · biggest hour +"+bar.toFixed(1)+"% (last "+Math.round(x.length/24*10)/10+" d)"};
  }
  const f=c.frames&&c.frames["4h"];if(!f||!f.closes||f.closes.length<14)return{ok:null,v:"history loading"};
  const x=f.closes.slice(-24);let hi=-Infinity,lo=Infinity,bar=0;for(let i=0;i<x.length;i++){if(x[i]>hi)hi=x[i];if(x[i]<lo)lo=x[i];if(i>0)bar=Math.max(bar,(x[i]/x[i-1]-1)*100);}
  const range=(hi/lo-1)*100;return{ok:range<=30&&bar<12,v:"range "+range.toFixed(0)+"% · biggest 4h bar +"+bar.toFixed(1)+"%"};
}
export function hiddenCheck(rows){
  if(!rows||rows.length<72)return{ok:null,v:"needs enrichment"};
  const x=rows.slice(-72),chg=(x[71][4]/x[0][1]-1)*100,days=[];
  for(let d=0;d<3;d++){let ds=0,vs=0;for(let i=d*24;i<d*24+24;i++){const r=x[i],rg=r[2]-r[3],clv=rg>0?((r[4]-r[3])-(r[2]-r[4]))/rg:0,q=r[7]||r[5]*r[4]||0;ds+=q*clv;vs+=q;}days.push(vs>0?ds/vs:0);}
  const pos=days.filter(v=>v>=.04).length;
  return{ok:Math.abs(chg)<=10&&pos>=2&&days[2]>0,v:pos+"/3 days net buying · price "+(chg>=0?"+":"")+chg.toFixed(1)+"%"};
}
export function fundCheck(f,f1h){
  if(f==null||!Number.isFinite(f))return{ok:null,v:"n/a"};
  const trend=f1h==null?0:f-f1h;
  return{ok:f<=.03&&f>=-.3&&(f<=.005||trend>=0),v:(f>=0?"+":"")+f.toFixed(3)+"%"+(f1h!=null?" ("+(trend>=0?"↑":"↓")+")":"")};
}
export function oiCheck(oi1h,oi4h){
  if(oi1h==null&&oi4h==null)return{ok:null,v:"building history"};
  const a=oi1h!=null&&oi1h>=1.5&&oi1h<=40,b=oi4h!=null&&oi4h>=4&&oi4h<=80;
  return{ok:a||b,v:(oi1h!=null?(oi1h>=0?"+":"")+oi1h+"% 1h":"")+(oi4h!=null?" · "+(oi4h>=0?"+":"")+oi4h+"% 4h":"")};
}
export function bidsCheck(hist){
  if(!hist||hist.length<6)return{ok:null,v:"needs enrichment"};
  const now=hist[hist.length-1],older=hist.slice(0,-2).map(x=>x.bid).filter(v=>v>0),m=med(older);
  if(!(m>0)||!(now.ask>0))return{ok:null,v:"needs enrichment"};
  const ratio=now.bid/m,imb=now.bid/now.ask;
  return{ok:ratio>=1.6&&imb>=1.25,v:ratio.toFixed(1)+"× its normal bids · bids/asks "+imb.toFixed(1)};
}
export function buyCheck(hist){
  if(!hist||hist.length<4)return{ok:null,v:"needs enrichment"};
  const sh=a=>{let b=0,s=0;for(const x of a){b+=x.b;s+=x.s;}return b+s>0?b/(b+s):null;};
  const all=sh(hist),recent=sh(hist.slice(-3)),early=sh(hist.slice(0,-3));
  if(all==null||recent==null)return{ok:null,v:"no trades"};
  return{ok:all>=.54&&recent>=(early==null?all:early)-.01,v:Math.round(all*100)+"% buyers (last "+hist.length+" min)"+(early!=null&&recent>early+.01?" ↑":"")};
}
/* grade from the check results */
export function grade(res,s){
  const meas=KEYS.filter(k=>res[k]&&res[k].ok!=null),pass=meas.filter(k=>res[k].ok).length,n=meas.length;
  const core=res.tight&&res.tight.ok===true&&res.vol&&res.vol.ok===true&&!(res.fresh&&res.fresh.ok===false);
  let t=null;
  if(core&&res.mtf&&res.mtf.ok===true&&n>=7&&pass>=Math.max(s.minSp,Math.ceil(.75*n)))t="sp";
  else if(core&&n>=5&&pass>=Math.max(s.minA,Math.ceil(.55*n)))t="a";
  else if(res.tight&&res.tight.ok===true&&!(res.fresh&&res.fresh.ok===false)&&pass>=s.minB)t="b";
  return{tier:t,pass,n};
}

export function createSetups({app,coins,daily=null,radar,calc,fetchRows,trades,depth,alerts,logErr,broadcast=()=>{}}){
  const DIR=process.env.DATA_DIR||process.env.RAILWAY_VOLUME_MOUNT_PATH||path.join(process.cwd(),"data"),FILE=path.join(DIR,"setups.json");
  let db={settings:{...DEF,notify:{...DEF.notify}},events:[]};
  try{const d=JSON.parse(fs.readFileSync(FILE,"utf8"));db={settings:{...DEF,...(d.settings||{}),notify:{...DEF.notify,...((d.settings||{}).notify||{})}},events:Array.isArray(d.events)?d.events:[]};}catch{}
  const S=()=>db.settings;
  let saveT=null;const save=()=>{clearTimeout(saveT);saveT=setTimeout(flush,800);};
  function flush(){try{fs.mkdirSync(DIR,{recursive:true});fs.writeFileSync(FILE+".tmp",JSON.stringify(db));fs.renameSync(FILE+".tmp",FILE);}catch(e){logErr(e);}}
  const fundH=new Map(),depthH=new Map(),tradeH=new Map(),rowsC=new Map(),lastTradeT=new Map(),due=new Map();
  const cur=new Map();                                     // symbol -> {tier,since,eventAt}
  const enr={ok:0,fail:0,lastErr:"",queue:0,depthOk:0,tradesOk:0,rowsOk:0};
  let view={items:[],at:0},lastRun=0,lastFund=0,sent=[],working=false,queue=[];

  /* ---- enrichment: the few coins that already look interesting get their order book, trades and 1h candles looked at (paced, one request at a time) ---- */
  function want(sym,now){
    const a=due.get(sym)||{};
    const t=[];
    if(now-(a.depth||0)>=60000)t.push("depth");
    if(now-(a.trades||0)>=60000)t.push("trades");
    if(now-(a.rows||0)>=20*MIN)t.push("rows");
    return t;
  }
  async function work(){
    if(working)return;working=true;
    try{while(queue.length){
      const[sym,kind]=queue.shift();enr.queue=queue.length;
      const a=due.get(sym)||{};due.set(sym,a);a[kind]=Date.now();
      try{
        if(kind==="depth"&&depth){const d=await depth(sym);let h=depthH.get(sym);if(!h){h=[];depthH.set(sym,h);}h.push({t:Date.now(),bid:d.bid,ask:d.ask});if(h.length>40)h.shift();enr.depthOk++;}
        else if(kind==="trades"&&trades){
          const r=await trades(sym),lt=lastTradeT.get(sym)||0;let b=0,s=0,mx=lt;
          for(const x of r.rows){if(!(x.t>lt))continue;if(x.t>mx)mx=x.t;if(x.buy)b+=x.q;else s+=x.q;}
          lastTradeT.set(sym,mx);
          if(b+s>0){let h=tradeH.get(sym);if(!h){h=[];tradeH.set(sym,h);}h.push({t:Date.now(),b,s});if(h.length>12)h.shift();}
          enr.tradesOk++;
        }
        else if(kind==="rows"&&fetchRows){const rows=await fetchRows(sym,"1h",100);if(rows&&rows.length)rowsC.set(sym,{at:Date.now(),rows});enr.rowsOk++;}
        enr.ok++;
      }catch(e){enr.fail++;enr.lastErr=(kind+": "+String(e.message||e)).slice(0,140);if(!/backing off/.test(String(e.message)))logErr(e);if(/backing off/.test(String(e.message)))break;}
      await sleep(120);
    }}finally{working=false;}
  }

  /* ---- one coin: all checks ---- */
  function checksFor(c,m,now){
    const s=S(),sym=c.symbol,rows=(rowsC.get(sym)||{}).rows;
    const res={};
    res.mtf=mtfCheck(c,calc);
    res.vol=m&&!m.why&&m.surge!=null?{ok:m.surge>=1.5,v:m.surge.toFixed(1)+"× normal"}:{ok:null,v:m&&m.why?"radar warming up":"n/a"};
    res.buy=buyCheck(tradeH.get(sym));
    res.tight=tightCheck(c,s.tightPct);
    const fh=fundH.get(sym);let f1=null;if(fh){for(let i=fh.t.length-1;i>=0;i--)if(fh.t[i]<=now-H*.9){f1=fh.v[i];break;}}
    res.fund=fundCheck(c.funding,f1);
    res.oi=oiCheck(c.oi1h??null,c.oi4h??null);
    res.fresh=freshCheck(c,rows);
    res.bids=bidsCheck(depthH.get(sym));
    res.hidden=hiddenCheck(rows);
    return res;
  }

  function evaluate(){
    const s=S();if(!s.enabled)return;
    const now=Date.now();if(now-lastRun<CYCLE)return;lastRun=now;
    const map=coins();let futOnly=false;try{futOnly=!!alerts.settings().futuresOnly;}catch{}
    const doFund=now-lastFund>=5*MIN;if(doFund)lastFund=now;
    const found=[];
    for(const c of map.values()){
      if(!(c.price>0)||!c.hasFutures||(c.quoteVolume||0)<s.minQuoteVolume)continue;
      if(radar.skipped(c))continue;
      if(doFund&&c.funding!=null){let h=fundH.get(c.symbol);if(!h){h={t:[],v:[]};fundH.set(c.symbol,h);}h.t.push(now);h.v.push(c.funding);while(h.t.length&&h.t[0]<now-6*H){h.t.shift();h.v.shift();}}
      if(daily&&!daily.allows(c.symbol,"setups"))continue;                           // Daily Base gate
      const m=radar.measureOf(c);
      /* late coins (already running) belong to the Early Pump Radar, not here */
      const h1=m&&!m.why?m.hour:null;
      if((h1!=null&&h1>s.maxHour1)||(c.change24h!=null&&c.change24h>s.maxDay))continue;
      const res=checksFor(c,m,now),g=grade(res,s);
      found.push({c,m,res,g,h1});
    }
    /* who deserves a closer look: already nearly graded on the cheap (in-memory) checks */
    const short=found.filter(x=>x.res.tight.ok===true&&x.res.fresh.ok!==false&&x.g.pass>=3).sort((a,b)=>b.g.pass-a.g.pass||(b.m&&b.m.surge||0)-(a.m&&a.m.surge||0)).slice(0,30);
    const qd=new Set(queue.map(q=>q[0]+q[1]));
    for(const x of short)for(const k of want(x.c.symbol,now)){if(!qd.has(x.c.symbol+k)){queue.push([x.c.symbol,k]);qd.add(x.c.symbol+k);}}
    if(queue.length>120)queue=queue.slice(-120);
    enr.queue=queue.length;if(queue.length)work();
    /* tiers with a little stickiness so a coin does not flicker between grades */
    const items=[],seen=new Set();let dirty=false;
    for(const x of found){
      const sym=x.c.symbol;let t=x.g.tier;const st=cur.get(sym);
      if(st&&(!t||RANK[t]<RANK[st.tier])&&now-st.seenAt<5*MIN)t=st.tier;
      if(!t)continue;
      seen.add(sym);
      let e=cur.get(sym);
      if(!e||e.tier!==t){e={tier:t,since:now,seenAt:now,price:x.c.price};cur.set(sym,e);}else if(x.g.tier===t)e.seenAt=now;
      /* log + notify the first time this coin reaches this grade (per-grade cool-down) */
      if(!db.events.some(ev=>ev.symbol===sym&&ev.tier===t&&now-ev.at<s.cooldownH*H)){
        const ev={id:sym+"|"+t+"|"+now,symbol:sym,base:x.c.base,name:x.c.mcapName||null,tier:t,at:now,price:x.c.price,score:x.g.pass+"/"+x.g.n,
          checks:Object.fromEntries(KEYS.map(k=>[k,x.res[k].ok])),vals:Object.fromEntries(KEYS.map(k=>[k,x.res[k].v])),res:null,peak:0,trough:0};
        db.events.push(ev);dirty=true;e.eventAt=now;notify(ev,x);
        try{broadcast("setup",{id:ev.id,symbol:sym,base:ev.base,tier:t});}catch{}
      }
      items.push({symbol:sym,base:x.c.base,name:x.c.mcapName||null,tier:t,score:x.g.pass+"/"+x.g.n,pass:x.g.pass,n:x.g.n,since:e.since,
        checks:KEYS.map(k=>({k,label:CHECKS.find(c=>c[0]===k)[1],ok:x.res[k].ok,v:x.res[k].v})),price:sig(x.c.price),at:sig(e.price),move:r2((x.c.price/e.price-1)*100),
        h1:r1(x.h1),ch24:r1(x.c.change24h),funding:x.c.funding==null?null:r2(x.c.funding),oi1h:x.c.oi1h??null,qv:Math.round(x.c.quoteVolume||0),surge:x.m&&x.m.surge!=null?r1(x.m.surge):null});
    }
    for(const k of cur.keys())if(!seen.has(k)&&now-cur.get(k).seenAt>10*MIN)cur.delete(k);
    /* outcomes: first level touched within 4 h */
    for(const ev of db.events){
      if(ev.res)continue;const c=map.get(ev.symbol);if(!c||!(c.price>0))continue;
      const pc=(c.price/ev.price-1)*100,age=now-ev.at;
      if(pc>ev.peak){ev.peak=r2(pc);dirty=true;}if(pc<ev.trough){ev.trough=r2(pc);dirty=true;}
      if(pc>=s.hitPct){ev.res="hit";ev.resAt=now;ev.end=r2(pc);dirty=true;}
      else if(pc<=-s.missPct){ev.res="miss";ev.resAt=now;ev.end=r2(pc);dirty=true;}
      else if(age>=4*H){ev.res="flat";ev.resAt=now;ev.end=r2(pc);dirty=true;}
    }
    if(db.events.length>KEEP){db.events=db.events.slice(-KEEP);dirty=true;}
    items.sort((a,b)=>RANK[b.tier]-RANK[a.tier]||b.pass-a.pass||(b.surge||0)-(a.surge||0));
    view={items:items.slice(0,90),at:now,total:found.length};
    if(dirty)save();
  }

  function notify(ev,x){
    const s=S();if(!s.telegram||!s.notify[ev.tier])return;
    const now=Date.now();sent=sent.filter(t=>now-t<H);sent.push(now);
    const st=stats()[ev.tier],lab={sp:"S+ SETUP",a:"A SETUP",b:"B · WATCH ZONE"}[ev.tier];
    const ok=CHECKS.filter(([k])=>ev.checks[k]===true).map(([k,l])=>"✔ "+l+" ("+ev.vals[k]+")"),no=CHECKS.filter(([k])=>ev.checks[k]===false).map(([k,l])=>"✘ "+l);
    const lines=[(ev.tier==="sp"?"🌟 ":ev.tier==="a"?"🟢 ":"🔵 ")+"EARLY PUMP "+lab+" · "+ev.base+"/USDT","Confirmations "+ev.score+" · price "+(sig(ev.price)||"—")+(x.h1!=null?" · "+(x.h1>=0?"+":"")+x.h1.toFixed(1)+"% in 1h":""),...ok.slice(0,9),no.length?no.join(" · "):"",
      st&&st.resolved>=5?"Record of "+lab+": "+st.hit+"% hit +"+S().hitPct+"% before -"+S().missPct+"% ("+st.resolved+" setups measured)":"Record still being measured.","Setup, not a guarantee - use a stop. Not financial advice."].filter(Boolean);
    alerts.sendTelegram(lines.join("\n"),"setups").catch(e=>logErr(e));
  }

  function stats(){
    const out={};
    for(const t of["sp","a","b"]){
      const e=db.events.filter(x=>x.tier===t),r=e.filter(x=>x.res),hit=r.filter(x=>x.res==="hit"),miss=r.filter(x=>x.res==="miss"),flat=r.filter(x=>x.res==="flat");
      const th=hit.map(x=>(x.resAt-x.at)/MIN);
      out[t]={total:e.length,open:e.length-r.length,resolved:r.length,hit:r.length?Math.round(hit.length/r.length*100):null,miss:r.length?Math.round(miss.length/r.length*100):null,flat:r.length?Math.round(flat.length/r.length*100):null,
        peak:e.length?r1(e.reduce((a,x)=>a+(x.peak||0),0)/e.length):null,minToHit:th.length?Math.round(med(th)):null};
    }
    return out;
  }

  app.get("/api/setups",(_q,res)=>res.json({settings:S(),...view,stats:stats(),recent:db.events.slice(-25).reverse().map(e=>({id:e.id,symbol:e.symbol,base:e.base,tier:e.tier,at:e.at,price:sig(e.price),score:e.score,res:e.res||null,peak:e.peak,end:e.end??null})),enrich:enr,now:Date.now()}));
  app.put("/api/setups/settings",alerts.auth,(req,res)=>{
    const b=req.body||{},s=S();
    if("enabled" in b)s.enabled=!!b.enabled;if("telegram" in b)s.telegram=!!b.telegram;
    if(b.notify&&typeof b.notify==="object")for(const k of["sp","a","b"])if(k in b.notify)s.notify[k]=!!b.notify[k];
    s.hitPct=clamp(b.hitPct??s.hitPct,1,50,DEF.hitPct);s.missPct=clamp(b.missPct??s.missPct,.5,30,DEF.missPct);s.cooldownH=clamp(b.cooldownH??s.cooldownH,.5,48,DEF.cooldownH);
    s.minQuoteVolume=clamp(b.minQuoteVolume??s.minQuoteVolume,0,5e7,DEF.minQuoteVolume);s.tightPct=clamp(b.tightPct??s.tightPct,.5,10,DEF.tightPct);
    s.minSp=Math.round(clamp(b.minSp??s.minSp,5,9,DEF.minSp));s.minA=Math.round(clamp(b.minA??s.minA,3,8,DEF.minA));s.minB=Math.round(clamp(b.minB??s.minB,2,6,DEF.minB));
    save();res.json({ok:true,settings:s});});
  app.delete("/api/setups/log",alerts.auth,(_q,res)=>{db.events=[];cur.clear();view={items:[],at:Date.now()};save();res.json({ok:true});});

  return{purge:ex=>{const n0=db.events.length;db.events=db.events.filter(e=>!ex(e.symbol));for(const k of [...cur.keys()])if(ex(k))cur.delete(k);if(db.events.length!==n0)save();return n0-db.events.length;},evaluate,flush,tierOf:sym=>{const e=cur.get(sym);return e?RANK[e.tier]:0;},settings:S,db:()=>db,view:()=>view,stats,enr,rows:rowsC,depthH,tradeH,fundH};
}
