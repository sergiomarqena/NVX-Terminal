/* Daily Base scanner (Early Pump tab). Reads the DAILY chart of every futures coin and finds the picture big pumps start from:
   a long quiet BASE (price going nowhere, volume dried up, often after a long bleed) -> volume wakes up -> price leaves the base.
   BASE    = coiling in the base, volume starting to rise, price in the upper part of the base (watch, not yet moving)
   WAKING  = volume has woken up (2.5x+ the base) and price is leaving the base, but the move is still small (the early window)
   RUNNING = already left the base and pumped (shows how much it pumped, days since, how far from the peak)
   FADED   = pumped and gave most of it back
   The same rules are replayed on every coin's own past days, so the page shows a MEASURED record on real data
   (how often a WAKING / BASE day was followed by +25% within 7 days, against all coin-days) the moment the scan finishes.
   Decision aid only, not financial advice. */
import fs from "node:fs";
import path from "node:path";

const DAY=864e5,H=36e5;
const DEF={enabled:true,minQuoteVolume:300000,baseDays:29,quietRange:12,maxBaseSpan:2.5,wakeVol:2.5,baseVol:1.3,maxWakeRun:40,gateSetups:true,gateRadar:true,hitPct:25,hitDays:7};
const clamp=(v,a,b,d)=>{v=Number(v);return Number.isFinite(v)?Math.min(b,Math.max(a,v)):d;};
const r1=x=>x==null||!Number.isFinite(x)?null:Math.round(x*10)/10;
const med=a=>{if(!a.length)return 0;const b=[...a].sort((x,y)=>x-y);return b[b.length>>1];};
const mean=a=>a.length?a.reduce((x,y)=>x+y,0)/a.length:0;

/* rows: [t,o,h,l,c,vol,closeT,quoteVol] oldest first, at least ~45 of them. i = index of the "today" candle. Returns null or the numbers behind the call. */
export function baseAt(rows,i,s=DEF){
  const bd=Math.round(s.baseDays);if(i<bd+3||!rows[i])return null;
  const B=rows.slice(i-bd-1,i-1);                                        // the base: the days before the last two
  if(B.length<bd-2)return null;
  const q=r=>r[7]>0?r[7]:r[5]*r[4];
  const baseHigh=Math.max(...B.map(r=>r[2])),baseLow=Math.min(...B.map(r=>r[3])),cl=B.map(r=>r[4]);
  if(!(baseLow>0))return null;
  const rangeMed=med(B.map(r=>r[3]>0?(r[2]/r[3]-1)*100:0));
  const span=Math.max(...cl)/Math.min(...cl);
  let maxDay=0;for(let k=1;k<B.length;k++)if(B[k-1][4]>0)maxDay=Math.max(maxDay,(B[k][4]/B[k-1][4]-1)*100);
  const quiet=rangeMed<=s.quietRange&&span<=s.maxBaseSpan&&maxDay<25;
  const baseVolAvg=mean(B.map(q));if(!(baseVolAvg>0))return null;
  const last=rows[i],prev=rows[i-1],lastQ=q(last),prevQ=q(prev);
  const wakeVol=Math.max(lastQ,prevQ)/baseVolAvg,vol3=mean([rows[i],rows[i-1],rows[i-2]].map(q))/baseVolAvg;
  const px=last[4],baseMid=med(cl),pos=baseHigh>baseLow?(px-baseLow)/(baseHigh-baseLow):0.5;
  const upper=Math.max(prev[4],px),runFromMid=(upper/baseMid-1)*100;
  const hi90=Math.max(...rows.slice(Math.max(0,i-89),i+1).map(r=>r[2])),bleed=(1-baseLow/hi90)*100;
  return{quiet,baseHigh,baseLow,baseMid,rangeMed:r1(rangeMed),span:r1(span),wakeVol:r1(wakeVol),vol3:r1(vol3),pos:r1(pos),runFromMid:r1(runFromMid),bleed:r1(bleed),px,baseDays:B.length,maxDay:r1(maxDay),lastGain:prev[4]>0?r1((px/prev[4]-1)*100):null};
}
/* the early stage of day i: WAKING / BASE / null */
export function earlyAt(rows,i,s=DEF){
  const m=baseAt(rows,i,s);if(!m||!m.quiet)return null;
  if(m.wakeVol>=s.wakeVol&&m.runFromMid>=3&&m.runFromMid<=s.maxWakeRun&&m.px>=m.baseMid)return{stage:"WAKING",m};
  if(m.vol3>=s.baseVol&&m.pos>=0.4&&m.px>=m.baseHigh*0.9&&m.px<=m.baseHigh*1.04)return{stage:"BASE",m};
  return null;
}
/* the whole story of one coin right now: early stage, or a leg that already started in the last 20 days */
export function analyse(rows,s=DEF){
  const n=rows.length;if(n<s.baseDays+8)return null;
  const i=n-1;
  const e=earlyAt(rows,i,s);if(e)return{stage:e.stage,...e.m,daysSince:0};
  /* a leg that started within the last 20 days: the earliest day j that was a WAKING day (or a day with a big green candle out of a quiet base) */
  for(let j=Math.max(s.baseDays+3,i-20);j<i;j++){
    const w=earlyAt(rows,j,s);const big=!w&&(()=>{const m=baseAt(rows,j,s);return m&&m.quiet&&m.wakeVol>=s.wakeVol&&m.lastGain>=15?{stage:"WAKING",m}:null;})();
    const hit=w&&w.stage==="WAKING"?w:big;if(!hit)continue;
    const m=hit.m,peak=Math.max(...rows.slice(j).map(r=>r[2])),px=rows[i][4];
    const pumped=(peak/m.baseMid-1)*100,fromPeak=(px/peak-1)*100;
    if(pumped<s.maxWakeRun)continue;                                    // never really left: keep looking / treat as nothing
    return{stage:fromPeak<=-30?"FADED":"RUNNING",...m,px,daysSince:i-j,pumped:r1(pumped),fromPeak:r1(fromPeak),peak,sinceBase:r1((px/m.baseMid-1)*100)};
  }
  return null;
}
/* replay the early rules on past days: first day of each episode (7-day gap per coin), what happened over the next hitDays days */
export function replay(rows,s=DEF){
  const out=[],n=rows.length,hd=Math.round(s.hitDays);let skipTo=0;
  for(let i=s.baseDays+3;i<n-hd;i++){
    const base=rows[i][4];if(!(base>0))continue;
    const fwd=Math.max(...rows.slice(i+1,i+1+hd).map(r=>r[2])),end=rows[i+hd][4];
    out.push({i,all:true,hit:(fwd/base-1)*100>=s.hitPct,max:(fwd/base-1)*100,end:(end/base-1)*100,stage:null});
    if(i<skipTo)continue;
    const e=earlyAt(rows,i,s);if(!e)continue;
    out[out.length-1].stage=e.stage;skipTo=i+hd;
  }
  return out;
}

export function createDaily({app,coins,fetchRows,alerts,logErr,isBlocked=()=>false}){
  const DIR=process.env.DATA_DIR||process.env.RAILWAY_VOLUME_MOUNT_PATH||path.join(process.cwd(),"data"),FILE=path.join(DIR,"dailybase.json");
  let db={settings:{...DEF},res:{},bt:null};
  try{const d=JSON.parse(fs.readFileSync(FILE,"utf8"));db={settings:{...DEF,...(d.settings||{})},res:d.res&&typeof d.res==="object"?d.res:{},bt:d.bt||null};}catch{}
  const rowsCache=new Map();                                              // symbol -> {at,rows}  (kept in memory only; the result is what is saved)
  const stat={scanned:0,total:0,lastRound:0,err:null,running:false};
  let saveT=null,queue=[],agg={};
  const S=()=>db.settings;
  const save=()=>{clearTimeout(saveT);saveT=setTimeout(()=>{try{fs.mkdirSync(DIR,{recursive:true});fs.writeFileSync(FILE+".tmp",JSON.stringify(db));fs.renameSync(FILE+".tmp",FILE);}catch(e){logErr(e);}},800);};

  /* one coin: fetch its daily candles, work out the stage, add its past days to the running backtest */
  async function scanOne(sym){
    const rows=await fetchRows(sym,"1d",130);
    if(!rows||rows.length<S().baseDays+8){delete db.res[sym];return;}
    const s=S(),a=analyse(rows,s);
    if(a)db.res[sym]={...a,at:Date.now(),n:rows.length};else delete db.res[sym];
    agg[sym]=replay(rows,s).map(x=>({stage:x.stage,hit:x.hit,max:x.max,end:x.end}));
  }
  function summarise(){
    const all=Object.values(agg).flat();if(!all.length)return null;
    const grp=f=>{const v=all.filter(f);const m=v.map(x=>x.max).sort((a,b)=>a-b),e=v.map(x=>x.end);return{n:v.length,hit:v.length?Math.round(v.filter(x=>x.hit).length/v.length*100):null,medMax:m.length?r1(m[m.length>>1]):null,avgEnd:e.length?r1(mean(e)):null};};
    return{at:Date.now(),coins:Object.keys(agg).length,all:grp(()=>true),waking:grp(x=>x.stage==="WAKING"),base:grp(x=>x.stage==="BASE"),hitPct:S().hitPct,hitDays:S().hitDays};
  }
  let timer=null;
  function tick(){
    if(!S().enabled||stat.running)return;
    if(!queue.length&&stat.lastRound&&Date.now()-stat.lastRound<5*H)return;   // daily candles change once a day: one full round every ~5 h
    if(!queue.length){
      const map=coins(),s=S();
      queue=[...map.values()].filter(c=>c.price>0&&(c.quoteVolume||0)>=s.minQuoteVolume&&c.hasFutures!==false&&!isBlocked(c.symbol)).sort((a,b)=>(b.quoteVolume||0)-(a.quoteVolume||0)).map(c=>c.symbol);
      if(!queue.length)return;
      stat.total=queue.length;stat.scanned=0;agg={};
    }
    const sym=queue.shift();stat.running=true;
    scanOne(sym).catch(e=>{stat.err=String(e.message||e).slice(0,100);if(!/backing off/.test(String(e.message)))logErr(e);}).finally(()=>{
      stat.running=false;stat.scanned++;
      if(!queue.length){stat.lastRound=Date.now();db.bt=summarise();
        const map=coins();for(const k of Object.keys(db.res))if(!map.has(k))delete db.res[k];save();}
    });
  }
  function start(){if(timer)return;timer=setInterval(tick,1400);timer.unref?.();}

  /* where a coin stands: used as a gate by Early Pump Setups and the Radar. Coins not scanned yet are not blocked. */
  function stageOf(symbol){const r=db.res[symbol];return r?r.stage:null;}
  function allows(symbol,which){
    const s=S();if(!s.enabled||!(which==="setups"?s.gateSetups:s.gateRadar))return true;
    if(!stat.lastRound&&!Object.keys(db.res).length)return true;           // nothing scanned yet: do not block anything
    const r=db.res[symbol];return !!r&&(r.stage==="WAKING"||r.stage==="BASE");
  }
  function view(){
    const map=coins(),mk=sym=>{const r=db.res[sym],c=map.get(sym);return{symbol:sym,base:c?c.base:sym.replace(/USDT$/,""),name:c?c.mcapName||null:null,price:c?c.price:r.px,stage:r.stage,pumped:r.pumped??null,sinceBase:r.sinceBase??null,fromPeak:r.fromPeak??null,daysSince:r.daysSince,wakeVol:r.wakeVol,vol3:r.vol3,runFromMid:r.runFromMid,bleed:r.bleed,baseDays:r.baseDays,span:r.span,rangeMed:r.rangeMed,pos:r.pos,quoteVolume:c?c.quoteVolume||0:0};};
    const items=Object.keys(db.res).filter(k=>map.has(k)).map(mk);
    const by=st=>items.filter(x=>x.stage===st);
    return{settings:S(),stats:{...stat,queue:queue.length},bt:db.bt,
      waking:by("WAKING").sort((a,b)=>(b.wakeVol||0)-(a.wakeVol||0)),
      base:by("BASE").sort((a,b)=>(b.vol3||0)-(a.vol3||0)),
      running:by("RUNNING").sort((a,b)=>(a.daysSince||0)-(b.daysSince||0)),
      faded:by("FADED").sort((a,b)=>(a.daysSince||0)-(b.daysSince||0)),now:Date.now()};
  }
  app.get("/api/daily",(_q,res)=>res.json(view()));
  app.put("/api/daily/settings",alerts.auth,(req,res)=>{
    const b=req.body||{},s=S();
    if("enabled" in b)s.enabled=!!b.enabled;if("gateSetups" in b)s.gateSetups=!!b.gateSetups;if("gateRadar" in b)s.gateRadar=!!b.gateRadar;
    s.minQuoteVolume=clamp(b.minQuoteVolume??s.minQuoteVolume,0,5e7,DEF.minQuoteVolume);
    s.wakeVol=clamp(b.wakeVol??s.wakeVol,1.2,30,DEF.wakeVol);s.maxWakeRun=clamp(b.maxWakeRun??s.maxWakeRun,10,200,DEF.maxWakeRun);
    s.quietRange=clamp(b.quietRange??s.quietRange,3,40,DEF.quietRange);s.hitPct=clamp(b.hitPct??s.hitPct,5,200,DEF.hitPct);
    save();queue=[];stat.lastRound=0;res.json({ok:true,settings:s});});            // new rules: re-scan everything
  app.post("/api/daily/rescan",alerts.auth,(_q,res)=>{queue=[];stat.lastRound=0;res.json({ok:true});});
  return{start,stageOf,allows,view,settings:S,purge:ex=>{let n=0;for(const k of Object.keys(db.res))if(ex(k)){delete db.res[k];n++;}for(const k of Object.keys(agg))if(ex(k))delete agg[k];queue=queue.filter(k=>!ex(k));if(n)save();return n;}};
}
