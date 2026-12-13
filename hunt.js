/* Hunt report: a plain-numbers answer to "which of my alerts were really good, which were fizool, and what did the quality gate do to each?"
   For every alert hit the server remembers (sent or held back by the gate) it downloads the 5m candles around that moment and measures
   (a) what the coin looked like right BEFORE the alert (how far it had moved, how wide its candles were, volume, RSI, how often it had already alerted),
   (b) what happened AFTER (best price and worst dip within 4 hours).
   Then it sorts hits into good (big pump after) / middle / fizool (nothing happened), shows how the gate treated each group, and finds the simplest
   "keep it only if ..." filters that would have thrown away the most fizool while keeping most of the good ones.
   Results are stored per hit so a re-run only downloads new hits. Read-only: it never changes alerts or settings. */
import fs from "node:fs";
const MIN=60000,B5=5*MIN,H4=4*3600000,MAX_RUN=400,KEEP=4000,MIN_RUN_GAP=60000;
const num=x=>{const v=Number(x);return Number.isFinite(v)?v:NaN;};
const mean=a=>a.length?a.reduce((s,v)=>s+v,0)/a.length:NaN;
const med=a=>{if(!a.length)return NaN;const s=[...a].sort((x,y)=>x-y),m=s.length>>1;return s.length%2?s[m]:(s[m-1]+s[m])/2;};
const r2=v=>Number.isFinite(v)?Math.round(v*100)/100:null;

/* the things measured just before an alert (all from CLOSED 5m bars) */
export const FEATS=[
  {k:"m15",label:"Price move, last 15 min (%)"},
  {k:"m30",label:"Price move, last 30 min (%)"},
  {k:"m60",label:"Price move, last 60 min (%)"},
  {k:"rng",label:"Candle size now (avg high-low, % of price)"},
  {k:"expn",label:"Candle size now vs the 4 h before (×)"},
  {k:"volx",label:"Volume of the alert candle vs its 20-bar average (×)"},
  {k:"vol3",label:"Volume of the last 3 candles vs 20-bar average (×)"},
  {k:"run",label:"Candles in a row with above-average volume"},
  {k:"rsi",label:"5m RSI at the alert"},
  {k:"drsi",label:"RSI change over the last 30 min"},
  {k:"low3",label:"Distance from the 3-hour low (% - how much already moved)"},
  {k:"prior",label:"Alerts on this coin in the previous 6 h"},
  {k:"lq",label:"Coin size: log10 of 24h turnover ($)"}
];
function rsiSeries(c,n=14){const out=new Array(c.length).fill(NaN);if(c.length<=n)return out;let g=0,l=0;for(let i=1;i<=n;i++){const d=c[i]-c[i-1];g+=Math.max(d,0);l+=Math.max(-d,0);}g/=n;l/=n;
  const val=()=>l===0?(g===0?50:100):100-100/(1+g/l);out[n]=val();
  for(let i=n+1;i<c.length;i++){const d=c[i]-c[i-1];g=(g*(n-1)+Math.max(d,0))/n;l=(l*(n-1)+Math.max(-d,0))/n;out[i]=val();}return out;}

/* rows: 5m candles (oldest first) [t,o,h,l,c,v,...]; hit: {t,p}. Returns null if there is not enough data yet. */
export function measure(rows,hit,extra={}){
  const R=rows.map(r=>({t:num(r[0]),o:num(r[1]),h:num(r[2]),l:num(r[3]),c:num(r[4]),v:num(r[5])})).filter(r=>r.t>0&&r.c>0);
  if(R.length<80)return null;
  let j=-1;for(let i=R.length-1;i>=0;i--){if(R[i].t+B5<=hit.t){j=i;break;}}
  if(j<62)return null;
  const last=R.at(-1).t,mature=last>=hit.t+H4-B5;
  const c=R.map(r=>r.c),rsi=rsiSeries(c);
  const pct=(a,b)=>(a/b-1)*100,m=k=>pct(c[j],c[j-k]);
  const rngOf=(a,b)=>mean(R.slice(a,b+1).map(r=>(r.h-r.l)/r.c*100));
  const rngNow=rngOf(j-11,j),rngBase=rngOf(j-59,j-12),avg20=mean(R.slice(j-20,j).map(r=>r.v));
  let run=0;for(let i=j;i>j-8&&i>=20;i--){const a=mean(R.slice(i-20,i).map(r=>r.v));if(R[i].v>a)run++;else break;}
  const low3=Math.min(...R.slice(j-35,j+1).map(r=>r.l));
  const f={m15:m(3),m30:m(6),m60:m(12),rng:rngNow,expn:rngBase>0?rngNow/rngBase:NaN,volx:avg20>0?R[j].v/avg20:NaN,vol3:avg20>0?mean(R.slice(j-2,j+1).map(r=>r.v))/avg20:NaN,run,rsi:rsi[j],drsi:rsi[j]-rsi[j-6],low3:pct(c[j],low3),prior:extra.prior||0,lq:extra.q24>0?Math.log10(extra.q24):NaN};
  const bar0=Math.floor(hit.t/B5)*B5,fut=R.filter(r=>r.t>=bar0&&r.t<bar0+H4),p=hit.p>0?hit.p:c[j];
  if(!fut.length)return null;
  const peak=pct(Math.max(...fut.map(r=>r.h)),p),dip=pct(Math.min(...fut.map(r=>r.l)),p);
  const after=R.filter(r=>r.t>=bar0&&r.t<bar0+24*3600000),peak24=after.length?pct(Math.max(...after.map(r=>r.h)),p):peak;
  return{f:Object.fromEntries(Object.entries(f).map(([k,v])=>[k,Number.isFinite(v)?Math.round(v*1000)/1000:null])),peak:r2(peak),dip:r2(dip),peak24:r2(peak24),mature};
}

/* best single "keep if value >= t" (or "<= t") cut for a feature among the records still in play */
function bestCut(recs,k,isGood,isFiz,minGoodKeep=0){
  const vals=recs.map(r=>r.f[k]).filter(v=>v!=null).sort((a,b)=>a-b);if(vals.length<12)return null;
  const goods=recs.filter(r=>isGood(r)&&r.f[k]!=null),fizs=recs.filter(r=>isFiz(r)&&r.f[k]!=null);if(goods.length<6||fizs.length<6)return null;
  let best=null;const cand=new Set();for(let q=.05;q<.96;q+=.05)cand.add(vals[Math.min(vals.length-1,Math.floor(q*vals.length))]);
  for(const t of cand)for(const dir of["ge","le"]){
    const ok=r=>dir==="ge"?r.f[k]>=t:r.f[k]<=t,gk=goods.filter(ok).length/goods.length,fo=fizs.filter(r=>!ok(r)).length/fizs.length,j=gk+fo-1;
    if(gk<minGoodKeep)continue;if(!best||j>best.j+1e-9)best={k,dir,t,goodKeep:gk,fizOut:fo,j};
  }
  return best&&best.j>0.05?best:null;
}
const label=k=>(FEATS.find(f=>f.k===k)||{label:k}).label;
const nice=t=>Math.abs(t)>=100?Math.round(t):Math.abs(t)>=10?Math.round(t*10)/10:Math.round(t*100)/100;

export function buildReport(recs,{good=8,fiz=2}={}){
  const mat=recs.filter(r=>r.mature),isGood=r=>r.peak>=good,isFiz=r=>r.peak<fiz;
  const bucket=r=>isGood(r)?"good":isFiz(r)?"fiz":"mid";
  const matrix={sent:{good:0,mid:0,fiz:0},held:{good:0,mid:0,fiz:0}};
  for(const r of mat)matrix[r.held?"held":"sent"][bucket(r)]++;
  const ex=(pred,sortBy,n=8)=>mat.filter(pred).sort(sortBy).slice(0,n).map(r=>({sym:r.sym.replace(/USDT$/,""),rule:r.rule,t:r.t,peak:r.peak,dip:r.dip}));
  const examples={goodHeld:ex(r=>r.held&&isGood(r),(a,b)=>b.peak-a.peak),fizSent:ex(r=>!r.held&&isFiz(r),(a,b)=>b.t-a.t),goodSent:ex(r=>!r.held&&isGood(r),(a,b)=>b.peak-a.peak)};
  const rules=[...new Set(mat.map(r=>r.rule||"?"))].map(rule=>{const a=mat.filter(r=>(r.rule||"?")===rule);return{rule,n:a.length,good:a.filter(isGood).length,fiz:a.filter(isFiz).length,medPeak:r2(med(a.map(r=>r.peak))),held:a.filter(r=>r.held).length};}).sort((a,b)=>b.n-a.n);
  const nGood=mat.filter(isGood).length,nFiz=mat.filter(isFiz).length,enough=nGood>=8&&nFiz>=8;
  let feats=[],combo=null;
  if(enough){
    feats=FEATS.map(f=>bestCut(mat,f.k,isGood,isFiz)).filter(Boolean).sort((a,b)=>b.j-a.j).map(b=>({k:b.k,label:label(b.k),dir:b.dir,t:nice(b.t),goodKeep:r2(b.goodKeep*100),fizOut:r2(b.fizOut*100),j:r2(b.j*100)}));
    /* greedy: stack up to 3 cuts, never losing more than 30% of the good ones */
    let cur=mat.slice();const chosen=[];const g0=nGood;
    for(let step=0;step<3;step++){
      const left=cur.filter(isGood).length,need=Math.ceil(g0*.7);const room=left>0?Math.max(0,1-need/left):0;
      const cands=FEATS.filter(f=>!chosen.some(c=>c.k===f.k)).map(f=>bestCut(cur,f.k,isGood,isFiz,1-room)).filter(Boolean).sort((a,b)=>b.j-a.j);
      const b=cands[0];if(!b)break;chosen.push({k:b.k,dir:b.dir,t:b.t});cur=cur.filter(r=>r.f[b.k]!=null&&(b.dir==="ge"?r.f[b.k]>=b.t:r.f[b.k]<=b.t));
    }
    if(chosen.length){const kg=cur.filter(isGood).length,kf=cur.filter(isFiz).length;
      combo={filters:chosen.map(c=>({k:c.k,label:label(c.k),dir:c.dir,t:nice(c.t)})),goodKeep:r2(kg/nGood*100),fizOut:r2((1-kf/nFiz)*100),kept:cur.length,of:mat.length,
        precBefore:r2(nGood/mat.length*100),precAfter:cur.length?r2(kg/cur.length*100):0,fizAfter:cur.length?r2(kf/cur.length*100):0,fizBefore:r2(nFiz/mat.length*100)};}
  }
  return{at:Date.now(),total:recs.length,mature:mat.length,pending:recs.length-mat.length,good,fiz,nGood,nFiz,nMid:mat.length-nGood-nFiz,matrix,examples,rules,feats,combo,enough};
}

export function createHunt({app,coins,alerts,fetchRows,logErr}){
  const DIR=process.env.DATA_DIR||"./data",FILE=DIR+"/hunt.json";
  let db={recs:{}};try{const d=JSON.parse(fs.readFileSync(FILE,"utf8"));if(d&&d.recs)db=d;}catch{}
  const st={running:false,done:0,total:0,startedAt:0,finishedAt:0,error:"",lastRun:0};
  const save=()=>{try{fs.mkdirSync(DIR,{recursive:true});fs.writeFileSync(FILE+".tmp",JSON.stringify(db));fs.renameSync(FILE+".tmp",FILE);}catch(e){logErr(e);}};
  async function run(){
    if(st.running||Date.now()-st.lastRun<MIN_RUN_GAP)return;
    st.running=true;st.done=0;st.error="";st.startedAt=Date.now();st.lastRun=Date.now();
    try{
      const hits=alerts.allHits(),now=Date.now(),todo=[];
      for(const[sym,arr]of Object.entries(hits)){
        const sorted=[...arr].sort((a,b)=>a.t-b.t);
        sorted.forEach((h,i)=>{
          const id=sym+"|"+h.t,old=db.recs[id];if(old&&old.mature)return;
          if(now-h.t<10*60000)return;           /* too fresh to measure anything */
          const prior=sorted.filter((x,ix)=>ix<i&&h.t-x.t<=6*3600000).length;
          todo.push({id,sym,h,prior});
        });
      }
      todo.sort((a,b)=>b.h.t-a.h.t);const work=todo.slice(0,MAX_RUN);st.total=work.length;
      let idx=0;
      const worker=async()=>{
        while(idx<work.length){
          const w=work[idx++];
          try{
            const end=Math.min(now,w.h.t+25*3600000),rows=await fetchRows(w.sym,"5m",420,end);
            const c=coins().get(w.sym),m=rows&&rows.length?measure(rows,w.h,{prior:w.prior,q24:c&&c.quoteVolume}):null;
            if(m)db.recs[w.id]={sym:w.sym,t:w.h.t,rule:w.h.rule||"",held:w.h.held?1:0,...m};
          }catch(e){if(!/backing off/.test(String(e&&e.message)))logErr(e);}
          st.done++;
        }
      };
      await Promise.all([worker(),worker(),worker()]);
      const keys=Object.keys(db.recs);if(keys.length>KEEP){keys.sort((a,b)=>db.recs[a].t-db.recs[b].t);for(const k of keys.slice(0,keys.length-KEEP))delete db.recs[k];}
      save();
    }catch(e){st.error=String(e&&e.message||e);logErr(e);}
    st.running=false;st.finishedAt=Date.now();
  }
  app.get("/api/hunt",(req,res)=>{
    if(req.query.run==="1")run();
    const good=Math.min(50,Math.max(2,+req.query.good||8)),fiz=Math.min(good,Math.max(.5,+req.query.fiz||2));
    res.json({status:{...st,hits:Object.values(alerts.allHits()).reduce((s,a)=>s+a.length,0)},report:buildReport(Object.values(db.recs),{good,fiz})});
  });
  return{run,buildReport:o=>buildReport(Object.values(db.recs),o),flush:save};
}
