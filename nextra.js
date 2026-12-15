/* NEXTRA - fast LONG / SHORT micro-scalp signals on MEXC USDT perpetuals, with paper trades.
   How it works (all from one ticker call every ~2 s, so it costs almost nothing):
   - every coin keeps a short rolling history (price + 24h turnover) of the last ~15 minutes;
   - a coin fires LONG (or SHORT) when, within the last minute, its price moved clearly more than its own normal 1-minute wiggle (z-score), the
     traded volume jumped against its own last 10 minutes, the move is still accelerating, it sits at its 5-minute high (low), and it had NOT
     already run in the previous minutes (so we are early, not chasing);
   - every signal opens a PAPER trade (no real orders, nothing is ever sent to MEXC) that closes on target, stop, fading momentum, no follow-through
     or time. Every trade is stored with the numbers that triggered it, so the win rate you see is the real, measured one - after fees and slippage.
   Off by default. Settings are changed with the PIN. This is a decision aid, not financial advice. */
import fs from "node:fs";
const MIN=60000,HOUR=3600000;
const DEF={enabled:false,telegram:true,tgClose:true,maxPerHour:20,pollMs:2000,minVol:200000,minMove:.6,minZ:4,minVolx:2.5,maxPre:1.5,long:true,short:true,majors:true,majorScale:.4,
  tp:.8,sl:.5,fadeArm:.3,fadeFrac:.4,stallSec:120,maxHoldMin:15,cooldownMin:10,maxOpen:3,maxPerMin:3,cost:.08};
const RANGE={pollMs:[1000,10000],minVol:[0,1e10],minMove:[.1,20],minZ:[1,30],minVolx:[1,50],maxPre:[0,20],majorScale:[.1,1],tp:[.1,20],sl:[.1,20],fadeArm:[.05,10],fadeFrac:[.1,.9],
  stallSec:[20,900],maxHoldMin:[1,120],cooldownMin:[1,240],maxOpen:[1,10],maxPerMin:[1,20],maxPerHour:[0,500],cost:[0,1]};
const BOOL=["enabled","telegram","tgClose","long","short","majors"];
const MAJORS=new Set(["BTC","ETH"]);
const r2=v=>Number.isFinite(v)?Math.round(v*100)/100:null;
const r3=v=>Number.isFinite(v)?Math.round(v*1000)/1000:null;
const clamp=(v,lo,hi,d)=>{v=Number(v);return Number.isFinite(v)?Math.min(hi,Math.max(lo,v)):d;};

export function cleanSettings(b,old=DEF){
  const o={...old};b=b||{};
  for(const k of BOOL)if(b[k]!==undefined)o[k]=!!b[k];
  for(const[k,[lo,hi]]of Object.entries(RANGE))if(b[k]!==undefined)o[k]=clamp(b[k],lo,hi,o[k]);
  return o;
}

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

/* LONG / SHORT / null */
export function detect(f,S,major){
  if(!f||!(f.q>=S.minVol))return null;
  const mm=S.minMove*(major?S.majorScale:1);
  if(S.long&&f.r60>=mm&&f.z>=S.minZ&&f.volx>=S.minVolx&&f.r10>=f.r60*.1&&f.r30>=f.r60*.4&&f.pre<=S.maxPre&&f.p>=f.hi5*.9985)return"LONG";
  if(S.short&&f.r60<=-mm&&f.z>=S.minZ&&f.volx>=S.minVolx&&f.r10<=f.r60*.1&&f.r30<=f.r60*.4&&f.pre>=-S.maxPre&&f.p<=f.lo5*1.0015)return"SHORT";
  return null;
}
const strength=(f,S,major)=>Math.round(Math.min(100,8*Math.min(f.z,9)+6*Math.min(f.volx,9)+10*Math.abs(f.r60)/(S.minMove*(major?S.majorScale:1))));

export function createNextra({app,ticks,alerts,logErr=()=>{},autostart=true}){
  const DIR=process.env.DATA_DIR||"./data",FILE=DIR+"/nextra.json";
  let db={settings:{...DEF},open:[],closed:[]};
  try{const d=JSON.parse(fs.readFileSync(FILE,"utf8"));if(d)db={settings:cleanSettings(d.settings,DEF),open:Array.isArray(d.open)?d.open:[],closed:Array.isArray(d.closed)?d.closed:[]};}catch{}
  const bufs=new Map(),cool=new Map(),opens=[],tgSent=[];
  const st={lastPoll:0,coins:0,error:"",polls:0,signals:0,running:false,note:"",lastMs:0};
  let dirty=false,saveT=null;
  const save=()=>{dirty=true;if(saveT)return;saveT=setTimeout(flush,5000);};
  function flush(){saveT=null;if(!dirty)return;dirty=false;try{fs.mkdirSync(DIR,{recursive:true});fs.writeFileSync(FILE+".tmp",JSON.stringify({settings:db.settings,open:db.open,closed:db.closed.slice(0,1000)}));fs.renameSync(FILE+".tmp",FILE);}catch(e){logErr(e);}}

  const tg=async text=>{try{if(alerts&&alerts.sendTelegram)await alerts.sendTelegram(text);}catch(e){logErr(e);}};
  const fmtP=p=>p>=100?p.toFixed(2):p>=1?p.toFixed(4):p>=.01?p.toFixed(5):p.toPrecision(4);

  function openTrade(sym,base,side,f,S,t){
    const dir=side==="LONG"?1:-1,major=MAJORS.has(base),tr={id:sym+"|"+t,sym,base,side,t0:t,entry:f.p,tp:S.tp,sl:S.sl,mfe:0,mae:0,gross:0,net:-S.cost,strength:strength(f,S,major),
      f:{r10:r3(f.r10),r30:r3(f.r30),r60:r3(f.r60),pre:r3(f.pre),z:r2(f.z),volx:r2(f.volx),q:Math.round(f.q)},last:f.p,seen:t};
    db.open.unshift(tr);opens.push(t);cool.set(sym,t);st.signals++;save();
    const cap=S.maxPerHour;while(tgSent.length&&t-tgSent[0]>HOUR)tgSent.shift();
    if(S.telegram&&(!cap||tgSent.length<cap)){tgSent.push(t);
      tg((side==="LONG"?"🟢 NEXTRA BUY (LONG) ":"🔴 NEXTRA SELL (SHORT) ")+base+"/USDT\nPrice "+fmtP(f.p)+" · "+(f.r60>=0?"+":"")+f.r60.toFixed(2)+"% in 60 s · volume "+f.volx.toFixed(1)+"× normal\nPaper plan: target "+S.tp+"% · stop "+S.sl+"% · max "+S.maxHoldMin+" min\n(fast scalp signal, not financial advice)");}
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
      const age=(t-tr.t0)/1000;
      if(tr.gross<=-tr.sl)closeTrade(tr,"STOP",t,S);
      else if(tr.gross>=tr.tp)closeTrade(tr,"TARGET",t,S);
      else if(tr.mfe>=S.fadeArm&&tr.mfe-tr.gross>=S.fadeFrac*tr.mfe)closeTrade(tr,"FADE",t,S);
      else if(age>=S.stallSec&&tr.mfe<.15)closeTrade(tr,"NO FOLLOW-THROUGH",t,S);
      else if(age>=S.maxHoldMin*60)closeTrade(tr,"TIME",t,S);
    }
  }

  /* one poll: rows = [{symbol,base,price,quoteVolume}] */
  function ingest(rows,t=Date.now()){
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
    const cands=[];
    for(const[sym,b]of bufs){
      if(!rowMap.has(sym))continue;
      const major=MAJORS.has(b.base);if(major&&!S.majors)continue;
      if(t-(cool.get(sym)||0)<S.cooldownMin*MIN||db.open.some(x=>x.sym===sym))continue;
      const f=feats(b),side=detect(f,S,major);if(side)cands.push({sym,base:b.base,side,f,s:strength(f,S,major)});
    }
    cands.sort((a,b)=>b.s-a.s);
    for(const c of cands){
      if(db.open.length>=S.maxOpen||opens.length>=S.maxPerMin)break;
      openTrade(c.sym,c.base,c.side,c.f,S,t);
    }
  }

  /* ---- stats ---- */
  function stat(a){
    const n=a.length;if(!n)return{n:0,win:null,avg:null,sum:0,pf:null,best:null,worst:null};
    const w=a.filter(x=>x.net>0),gp=w.reduce((s,x)=>s+x.net,0),gl=-a.filter(x=>x.net<=0).reduce((s,x)=>s+x.net,0);
    return{n,win:r2(w.length/n*100),avg:r2(a.reduce((s,x)=>s+x.net,0)/n),sum:r2(a.reduce((s,x)=>s+x.net,0)),pf:gl>0?r2(gp/gl):null,best:r2(Math.max(...a.map(x=>x.net))),worst:r2(Math.min(...a.map(x=>x.net)))};
  }
  function insights(){
    const a=db.closed;if(a.length<40)return[];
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
  const view=()=>{
    const S=db.settings,day=Date.now()-24*HOUR,c24=db.closed.filter(x=>x.t1>=day);
    return{settings:S,serverTime:Date.now(),open:db.open.map(x=>({id:x.id,sym:x.sym,base:x.base,side:x.side,t0:x.t0,entry:x.entry,now:x.last,gross:r3(x.gross),net:r3(x.net),mfe:r3(x.mfe),mae:r3(x.mae),tp:x.tp,sl:x.sl,strength:x.strength,f:x.f,maxHold:S.maxHoldMin*60})),
      lastClosed:db.closed[0]||null,stats:{day:stat(c24),all:stat(db.closed),long:stat(db.closed.filter(x=>x.side==="LONG")),short:stat(db.closed.filter(x=>x.side==="SHORT"))},
      status:{...st,error:st.error,watching:bufs.size,since:st.lastPoll?Math.round((Date.now()-st.lastPoll)/1000):null}};
  };

  /* ---- polling ---- */
  let timer=null,busy=false;
  async function poll(){
    if(busy)return;busy=true;const t0=Date.now();
    try{const rows=await ticks();st.error="";if(!rows||!rows.length)st.note="No futures data (the screener is on Spot)";else{st.note="";ingest(rows,Date.now());}st.lastMs=Date.now()-t0;}
    catch(e){st.error=String(e&&e.message||e).slice(0,140);if(!/backing off/.test(st.error))logErr(e);}
    busy=false;
  }
  function loop(){clearTimeout(timer);timer=null;if(!db.settings.enabled){st.running=false;return;}st.running=true;timer=setTimeout(async()=>{await poll();loop();},db.settings.pollMs);}

  app.get("/api/nextra",(_q,res)=>res.json(view()));
  app.get("/api/nextra/history",(req,res)=>{const n=Math.min(500,Math.max(1,+req.query.limit||100));res.json({closed:db.closed.slice(0,n),stats:view().stats,insights:insights()});});
  app.put("/api/nextra/settings",alerts.auth,(req,res)=>{try{const was=db.settings.enabled;db.settings=cleanSettings(req.body,db.settings);save();if(db.settings.enabled&&!was){st.error="";}loop();res.json(view());}catch(e){res.status(400).json({error:e.message});}});
  app.delete("/api/nextra/history",alerts.auth,(_q,res)=>{db.closed=[];db.open=[];save();res.json(view());});
  if(autostart)loop();
  return{ingest,view,loop,flush,db:()=>db,stat,bufs:()=>bufs};
}
