/* Hunt report + Alert Learner.
   Hunt report: for every alert hit the server remembers (sent or held back by the gate) it downloads the 5m candles around that moment and measures
   (a) what the coin looked like right BEFORE the alert (how far it had moved, candle size, volume, RSI, how often it had already alerted, coin size),
   (b) what happened AFTER (best price and worst dip within 4 hours, and whether the pump came within the first hour = FAST or later = SLOW).
   Then it sorts hits into good / middle / fizool, shows how the quality gate treated each group, which patterns separate FAST, SLOW and FIZOOL
   alerts, and the simplest "keep it only if ..." filters.
   Alert Learner: a small logistic-regression model learns from those labelled alerts (re-trained every time new alerts have matured) and gives every
   NEW alert a chance-of-a-real-pump score. It is checked on the NEWEST 30% of alerts it has never seen; it is only allowed to hold alerts back when it
   beats chance there AND a cut-off exists where the alerts that pass were at least `target`% good. No per-day limit: only the score decides.
   Results are stored per hit so re-runs only download new hits. Reading is free; the only thing that can change an alert is the learned filter, and only when
   it is switched on and has proven itself. */
import fs from "node:fs";
const MIN=60000,B5=5*MIN,H1=3600000,H4=4*H1,MAX_RUN=600,AUTO_RUN=200,KEEP=4000,MIN_RUN_GAP=60000,AUTO_EVERY=30*MIN;
const num=x=>{const v=Number(x);return Number.isFinite(v)?v:NaN;};
const mean=a=>a.length?a.reduce((s,v)=>s+v,0)/a.length:NaN;
const med=a=>{a=a.filter(Number.isFinite);if(!a.length)return NaN;const s=[...a].sort((x,y)=>x-y),m=s.length>>1;return s.length%2?s[m]:(s[m-1]+s[m])/2;};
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
const toR=rows=>rows.map(r=>({t:num(r[0]),o:num(r[1]),h:num(r[2]),l:num(r[3]),c:num(r[4]),v:num(r[5])})).filter(r=>r.t>0&&r.c>0);
const roundF=f=>Object.fromEntries(Object.entries(f).map(([k,v])=>[k,Number.isFinite(v)?Math.round(v*1000)/1000:null]));

/* features at closed bar j (R = parsed candles) - shared by the history measurement and the live scorer so both see exactly the same numbers */
export function featsAt(R,j,extra={}){
  if(j<62)return null;
  const c=R.map(r=>r.c),rsi=rsiSeries(c),pct=(a,b)=>(a/b-1)*100,m=k=>pct(c[j],c[j-k]);
  const rngOf=(a,b)=>mean(R.slice(a,b+1).map(r=>(r.h-r.l)/r.c*100));
  const rngNow=rngOf(j-11,j),rngBase=rngOf(j-59,j-12),avg20=mean(R.slice(j-20,j).map(r=>r.v));
  let run=0;for(let i=j;i>j-8&&i>=20;i--){const a=mean(R.slice(i-20,i).map(r=>r.v));if(R[i].v>a)run++;else break;}
  const low3=Math.min(...R.slice(j-35,j+1).map(r=>r.l));
  return roundF({m15:m(3),m30:m(6),m60:m(12),rng:rngNow,expn:rngBase>0?rngNow/rngBase:NaN,volx:avg20>0?R[j].v/avg20:NaN,vol3:avg20>0?mean(R.slice(j-2,j+1).map(r=>r.v))/avg20:NaN,run,rsi:rsi[j],drsi:rsi[j]-rsi[j-6],low3:pct(c[j],low3),prior:extra.prior||0,lq:extra.q24>0?Math.log10(extra.q24):NaN});
}

/* rows: 5m candles (oldest first) [t,o,h,l,c,v,...]; hit: {t,p}. Returns null if there is not enough data yet. */
export function measure(rows,hit,extra={}){
  const R=toR(rows);if(R.length<80)return null;
  let j=-1;for(let i=R.length-1;i>=0;i--){if(R[i].t+B5<=hit.t){j=i;break;}}
  const f=j>=62?featsAt(R,j,extra):null;if(!f)return null;
  const last=R.at(-1).t,mature=last>=hit.t+H4-B5,pct=(a,b)=>(a/b-1)*100,c=R.map(r=>r.c);
  const bar0=Math.floor(hit.t/B5)*B5,fut=R.filter(r=>r.t>=bar0&&r.t<bar0+H4),p=hit.p>0?hit.p:c[j];
  if(!fut.length)return null;
  const peak=pct(Math.max(...fut.map(r=>r.h)),p),dip=pct(Math.min(...fut.map(r=>r.l)),p);
  const h1=fut.filter(r=>r.t<bar0+H1),p1=h1.length?pct(Math.max(...h1.map(r=>r.h)),p):peak;
  const after=R.filter(r=>r.t>=bar0&&r.t<bar0+24*H1),peak24=after.length?pct(Math.max(...after.map(r=>r.h)),p):peak;
  /* timing study: where did this move really start, and which early sign (5m / 15m) showed up before the alert did */
  let tm={};
  try{
    const pk=fut.reduce((b,r)=>r.h>b.h?r:b,fut[0]),iPk=R.findIndex(r=>r.t===pk.t);let s=Math.max(0,j-36),lo=R[s].l;
    for(let i=s;i<=Math.min(iPk,j);i++)if(R[i].l<=lo){lo=R[i].l;s=i;}
    /* noise can put the lowest low far before the real take-off: use the LAST bar still within 15% of the whole move from that low */
    const tol=Math.max(.3,pct(p,lo)*.15);for(let i=Math.min(iPk,j);i>s;i--)if(R[i].l<=lo*(1+tol/100)){s=i;break;}
    tm={lag:r2((hit.t-R[s].t)/MIN),late:r2(pct(p,R[s].l)),sg:earlySigns(R,j,hit.t)};
  }catch{}
  return{v:2,f,peak:r2(peak),dip:r2(dip),p1:r2(p1),peak24:r2(peak24),mature,...tm};
}
/* the early signs we can test on 5m data (the 15m RSI is built from every 3rd 5m close); value = minutes BEFORE the alert that sign first showed up (null = it did not) */
export const SIGNS=[
  {k:"vol",label:"5m bar with 2.5× volume and green"},
  {k:"rng",label:"5m green bar of 1%+ size"},
  {k:"run",label:"3 bars in a row above average volume"},
  {k:"up",label:"Price up 2%+ in 30 min"},
  {k:"r60",label:"5m RSI crosses 60"},
  {k:"r70",label:"5m RSI crosses 70"},
  {k:"q60",label:"15m RSI crosses 60"}
];
function earlySigns(R,j,t){
  const c=R.map(r=>r.c),rs=rsiSeries(c),pct=(a,b)=>(a/b-1)*100,out={};
  const r15=i=>{const s=[];for(let k=i;k>=0&&s.length<48;k-=3)s.push(c[k]);s.reverse();const v=rsiSeries(s);return v[v.length-1];};
  const first={};
  for(let i=Math.max(22,j-17);i<=j;i++){
    const avg=mean(R.slice(i-20,i).map(r=>r.v)),green=R[i].c>R[i].o;
    let run=0;for(let q=i;q>i-4&&q>=20;q--){const a=mean(R.slice(q-20,q).map(r=>r.v));if(R[q].v>a)run++;else break;}
    const fire={vol:avg>0&&R[i].v>=2.5*avg&&green,rng:green&&(R[i].h-R[i].l)/R[i].c*100>=1,run:run>=3,up:pct(c[i],c[i-6])>=2,
      r60:rs[i-1]<60&&rs[i]>=60,r70:rs[i-1]<70&&rs[i]>=70};
    fire.q60=i>=45&&r15(i-3)<60&&r15(i)>=60;
    for(const k of Object.keys(fire))if(fire[k]&&first[k]==null)first[k]=Math.max(0,Math.round((t-(R[i].t+B5))/MIN));
  }
  for(const s of SIGNS)out[s.k]=first[s.k]==null?null:first[s.k];
  return out;
}

/* ---------- single-feature cuts ---------- */
function bestCut(recs,k,isGood,isFiz,minGoodKeep=0,dirs=["ge","le"]){
  const vals=recs.map(r=>r.f[k]).filter(v=>v!=null).sort((a,b)=>a-b);if(vals.length<12)return null;
  const goods=recs.filter(r=>isGood(r)&&r.f[k]!=null),fizs=recs.filter(r=>isFiz(r)&&r.f[k]!=null);if(goods.length<6||fizs.length<6)return null;
  let best=null;const cand=new Set();for(let q=.05;q<.96;q+=.05)cand.add(vals[Math.min(vals.length-1,Math.floor(q*vals.length))]);
  for(const t of cand)for(const dir of dirs){
    const ok=r=>dir==="ge"?r.f[k]>=t:r.f[k]<=t,gk=goods.filter(ok).length/goods.length,fo=fizs.filter(r=>!ok(r)).length/fizs.length,j=gk+fo-1;
    if(gk<minGoodKeep)continue;if(!best||j>best.j+1e-9)best={k,dir,t,goodKeep:gk,fizOut:fo,j};
  }
  return best&&best.j>0.05?best:null;
}
const label=k=>(FEATS.find(f=>f.k===k)||{label:k}).label;
const nice=t=>Math.abs(t)>=100?Math.round(t):Math.abs(t)>=10?Math.round(t*10)/10:Math.round(t*100)/100;

/* ---------- the learner: regularised logistic regression on the measured features ---------- */
const LOGK=new Set(["rng","expn","volx","vol3","run","prior"]),SLOGK=new Set(["m15","m30","m60","low3"]);
const tr=(k,v)=>LOGK.has(k)?Math.log1p(Math.max(0,v)):SLOGK.has(k)?Math.sign(v)*Math.log1p(Math.abs(v)):v;
const sig=z=>1/(1+Math.exp(-Math.max(-30,Math.min(30,z))));
function auc(pairs){ /* pairs: [score,label] */
  const pos=pairs.filter(p=>p[1]===1).length,neg=pairs.length-pos;if(!pos||!neg)return NaN;
  const s=[...pairs].sort((a,b)=>a[0]-b[0]);let rank=0,sum=0;
  for(let i=0;i<s.length;){let j=i;while(j<s.length&&s[j][0]===s[i][0])j++;const avg=(i+j+1)/2;for(let q=i;q<j;q++)if(s[q][1]===1)sum+=avg;i=j;}
  return(sum-pos*(pos+1)/2)/(pos*neg);
}
export function fitModel(train,only){ /* train: [{f,y}]; only = the feature keys the learner may use */
  const keys=FEATS.map(f=>f.k).filter(k=>!only||!only.length||only.includes(k)),n=train.length;
  const X=train.map(r=>keys.map(k=>r.f[k]==null?null:tr(k,r.f[k])));
  const mu=keys.map((k,i)=>{const v=X.map(x=>x[i]).filter(x=>x!=null);return v.length?mean(v):0;});
  const sd=keys.map((k,i)=>{const v=X.map(x=>x[i]).filter(x=>x!=null),m=mu[i];return Math.max(1e-6,Math.sqrt(mean(v.map(x=>(x-m)**2))||0));});
  const Z=X.map(x=>x.map((v,i)=>v==null?0:Math.max(-4,Math.min(4,(v-mu[i])/sd[i]))));
  const y=train.map(r=>r.y),pos=y.filter(v=>v===1).length,wPos=n/(2*Math.max(1,pos)),wNeg=n/(2*Math.max(1,n-pos));
  let w=new Array(keys.length).fill(0),b=0;const lam=0.02,lr=0.15;
  for(let ep=0;ep<500;ep++){
    const gw=new Array(keys.length).fill(0);let gb=0;
    for(let i=0;i<n;i++){const z=Z[i];let s=b;for(let q=0;q<z.length;q++)s+=w[q]*z[q];const e=(sig(s)-y[i])*(y[i]===1?wPos:wNeg);for(let q=0;q<z.length;q++)gw[q]+=e*z[q];gb+=e;}
    for(let q=0;q<w.length;q++)w[q]-=lr*(gw[q]/n+lam*w[q]);b-=lr*gb/n;
  }
  /* with balanced class weights the output is "relative"; shift the intercept back so it matches the real good-share of the training alerts */
  const base=pos/n,logit=Math.log(base/(1-base));let m0=0;for(let i=0;i<n;i++){let s=b;for(let q=0;q<Z[i].length;q++)s+=w[q]*Z[i][q];m0+=sig(s);}m0/=n;
  const shift=logit-Math.log(Math.min(.999,Math.max(.001,m0))/(1-Math.min(.999,Math.max(.001,m0))));
  return{keys,mu,sd,w,b:b+shift,base};
}
export function scoreWith(model,f){
  let s=model.b;for(let i=0;i<model.keys.length;i++){const v=f[model.keys[i]];const z=v==null||!Number.isFinite(v)?0:Math.max(-4,Math.min(4,(tr(model.keys[i],v)-model.mu[i])/model.sd[i]));s+=model.w[i]*z;}
  return sig(s);
}
/* train on the older 70%, test on the newest 30%; choose the cut-off from the unseen part; then refit on everything */
export function learn(recs,{good=8,fiz=2,target=60,keys=null}={}){
  const lab=recs.filter(r=>r.mature).map(r=>({...r,y:r.peak>=good?1:r.peak<fiz?0:-1})).sort((a,b)=>a.t-b.t);
  const lr=lab.filter(r=>r.y>=0),nGood=lr.filter(r=>r.y===1).length,nFiz=lr.length-nGood;
  const out={ok:false,why:"",n:lab.length,nGood,nFiz,target,at:Date.now(),good,fiz};
  if(nGood<20||nFiz<20){out.why="Needs about 20 good and 20 fizool measured alerts (has "+nGood+" good, "+nFiz+" fizool).";return out;}
  const cut=Math.floor(lab.length*.7),trainSet=lab.slice(0,cut).filter(r=>r.y>=0),testAll=lab.slice(cut);
  const tg=trainSet.filter(r=>r.y===1).length;
  if(tg<10||trainSet.length-tg<10){out.why="The older part of the alerts has too few good or fizool examples yet.";return out;}
  const m=fitModel(trainSet,keys),sc=testAll.map(r=>({p:scoreWith(m,r.f),y:r.y===1?1:0,mid:r.y===-1}));
  const tl=sc.filter(s=>!s.mid),a=auc(tl.map(s=>[s.p,s.y]));
  out.test={n:sc.length,good:sc.filter(s=>s.y===1).length,fiz:testAll.filter(r=>r.y===0).length,auc:r2(a),goodShare:r2(sc.filter(s=>s.y===1).length/Math.max(1,sc.length)*100)};
  /* precision counts middle alerts as "not good", so it is the honest share of passing alerts that really pumped */
  const cands=[...new Set(sc.map(s=>s.p))].sort((x,y)=>x-y);let thr=null,row=null;
  for(const t of cands){const pass=sc.filter(s=>s.p>=t);if(pass.length<Math.max(8,Math.ceil(sc.length*.08)))break;const prec=pass.filter(s=>s.y===1).length/pass.length*100;if(prec>=target){thr=t;row={pass:pass.length,prec:r2(prec),recall:r2(pass.filter(s=>s.y===1).length/Math.max(1,out.test.good)*100)};break;}}
  out.curve=[.1,.2,.3,.5].map(q=>{const t=cands[Math.min(cands.length-1,Math.floor((1-q)*cands.length))],pass=sc.filter(s=>s.p>=t);return{top:Math.round(q*100),pass:pass.length,prec:r2(pass.filter(s=>s.y===1).length/Math.max(1,pass.length)*100)};});
  const sent=testAll.filter(r=>!r.held),oldG=sent.length?sent.filter(r=>r.y===1).length/sent.length*100:null;
  out.oldGate={n:sent.length,prec:r2(oldG)};
  const final=fitModel(lr,keys);out.model=final;out.keys=final.keys;
  if(!(a>=0.6)){out.why="On alerts it had never seen, the score was not clearly better than chance (AUC "+r2(a)+", needs 0.60+). The filter stays OFF.";return out;}
  if(thr==null){out.why="No cut-off kept at least "+target+"% good among passing alerts on the unseen alerts. The filter stays OFF; try a lower target.";return out;}
  out.ok=true;out.thr=r2(thr);out.pass=row;
  out.why="Beats chance on unseen alerts (AUC "+r2(a)+"). Cut-off "+Math.round(thr*100)+"%: "+row.pass+" of "+sc.length+" unseen alerts would pass, "+row.prec+"% of them were good.";
  return out;
}

/* ---------- patterns: how FAST, SLOW and FIZOOL alerts looked before they fired ---------- */
function patterns(mat,good,fiz){
  const isFast=r=>r.p1!=null?r.p1>=good:r.peak>=good,isGood=r=>r.peak>=good,cls={fast:mat.filter(isFast),slow:mat.filter(r=>isGood(r)&&!isFast(r)),fiz:mat.filter(r=>r.peak<fiz)};
  const out={n:{fast:cls.fast.length,slow:cls.slow.length,fiz:cls.fiz.length},peak:{},dip:{},rows:[]};
  for(const[k,a]of Object.entries(cls)){out.peak[k]=r2(med(a.map(r=>r.peak)));out.dip[k]=r2(med(a.map(r=>r.dip)));}
  const allv=k=>mat.map(r=>r.f[k]).filter(v=>v!=null),mad=k=>{const v=allv(k),m=med(v),mu=mean(v),sd=Math.sqrt(mean(v.map(x=>(x-mu)**2)));return Math.max(1.4826*med(v.map(x=>Math.abs(x-m))),sd*.5,1e-6);};
  for(const f of FEATS){
    const mv=Object.fromEntries(Object.entries(cls).map(([k,a])=>[k,med(a.map(r=>r.f[f.k]).filter(v=>v!=null))]));
    const gap=Number.isFinite(mv.fast)&&Number.isFinite(mv.fiz)?Math.abs(mv.fast-mv.fiz)/mad(f.k):0;
    out.rows.push({k:f.k,label:f.label,fast:r2(mv.fast),slow:r2(mv.slow),fiz:r2(mv.fiz),gap:r2(gap)});
  }
  out.rows.sort((a,b)=>b.gap-a.gap);return out;
}

export function buildReport(recs,{good=8,fiz=2}={}){
  const mat=recs.filter(r=>r.mature),isGood=r=>r.peak>=good,isFiz=r=>r.peak<fiz;
  const bucket=r=>isGood(r)?"good":isFiz(r)?"fiz":"mid";
  const matrix={sent:{good:0,mid:0,fiz:0},held:{good:0,mid:0,fiz:0}};
  for(const r of mat)matrix[r.held?"held":"sent"][bucket(r)]++;
  const ex=(pred,sortBy,n=8)=>mat.filter(pred).sort(sortBy).slice(0,n).map(r=>({sym:r.sym.replace(/USDT$/,""),rule:r.rule,t:r.t,peak:r.peak,dip:r.dip}));
  const examples={goodHeld:ex(r=>r.held&&isGood(r),(a,b)=>b.peak-a.peak),fizSent:ex(r=>!r.held&&isFiz(r),(a,b)=>b.t-a.t),goodSent:ex(r=>!r.held&&isGood(r),(a,b)=>b.peak-a.peak)};
  const rules=[...new Set(mat.map(r=>r.rule||"?"))].map(rule=>{const a=mat.filter(r=>(r.rule||"?")===rule);return{rule,n:a.length,good:a.filter(isGood).length,fiz:a.filter(isFiz).length,medPeak:r2(med(a.map(r=>r.peak))),held:a.filter(r=>r.held).length};}).sort((a,b)=>b.n-a.n);
  const nGood=mat.filter(isGood).length,nFiz=mat.filter(isFiz).length,enough=nGood>=8&&nFiz>=8;
  let feats=[],combo=null,pat=null;
  if(enough){
    pat=patterns(mat,good,fiz);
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
  return{at:Date.now(),total:recs.length,mature:mat.length,pending:recs.length-mat.length,good,fiz,nGood,nFiz,nMid:mat.length-nGood-nFiz,matrix,examples,rules,feats,combo,patterns:pat,enough,timing:timingOf(mat,good,fiz)};
}

/* ---------- timing study: which early sign came before the alert, how early, and how often it was a real pump ---------- */
function timingOf(mat,good,fiz){
  const all=mat.filter(r=>r.sg),g=all.filter(r=>r.peak>=good);if(all.length<20||g.length<5)return null;
  const base=g.length/all.length*100;
  const rows=SIGNS.map(s=>{
    const fired=all.filter(r=>r.sg[s.k]!=null),gf=fired.filter(r=>r.peak>=good),ff=fired.filter(r=>r.peak<fiz);
    return{k:s.k,label:s.label,fired:fired.length,goodFired:gf.length,fizFired:ff.length,prec:fired.length?r2(gf.length/fired.length*100):null,
      coverage:r2(gf.length/g.length*100),early10:r2(gf.filter(r=>r.sg[s.k]>=10).length/g.length*100),lead:gf.length?r2(med(gf.map(r=>r.sg[s.k]))):null};
  });
  const best=rows.filter(r=>r.fired>=8&&r.lead!=null&&r.lead>=10&&r.prec!=null).sort((a,b)=>b.prec-a.prec)[0]||null;
  const lg=g.filter(r=>r.lag!=null);
  return{n:all.length,nGood:g.length,base:r2(base),lag:lg.length?r2(med(lg.map(r=>r.lag))):null,late:lg.length?r2(med(lg.map(r=>r.late))):null,rows,best:best&&best.k};
}

/* ---------- recipe: turn what the data says into real alert settings ---------- */
const MAPPABLE=new Set(["rng","m60","low3","lq","run"]);
export function makeRecipe(recs,{good=8,fiz=2}={},rules=[]){
  const mat=recs.filter(r=>r.mature),isGood=r=>r.peak>=good,isFiz=r=>r.peak<fiz,nGood=mat.filter(isGood).length,nFiz=mat.filter(isFiz).length;
  if(nGood<12||nFiz<12)return{ok:false,why:"Needs about 12 good and 12 fizool measured alerts first (has "+nGood+" good, "+nFiz+" fizool)."};
  let cur=mat.slice();const chosen=[];
  for(let step=0;step<3;step++){
    const left=cur.filter(isGood).length,need=Math.ceil(nGood*.7),room=left>0?Math.max(0,1-need/left):0;
    const b=[...MAPPABLE].filter(k=>!chosen.some(c=>c.k===k)).map(k=>bestCut(cur,k,isGood,isFiz,1-room,["ge"])).filter(Boolean).sort((a,b)=>b.j-a.j)[0];
    if(!b)break;chosen.push({k:b.k,t:b.t});cur=cur.filter(r=>r.f[b.k]!=null&&r.f[b.k]>=b.t);
  }
  if(!chosen.length)return{ok:false,why:"No single setting separates good from fizool clearly enough yet."};
  const kg=cur.filter(isGood).length,kf=cur.filter(isFiz).length;
  /* start from the alert that produced the best share of good pumps (needs enough alerts to trust) */
  const stat=new Map();for(const r of mat){const x=stat.get(r.rule)||{n:0,g:0};x.n++;if(isGood(r))x.g++;stat.set(r.rule,x);}
  const pick=[...stat].filter(([,x])=>x.n>=15).sort((a,b)=>b[1].g/b[1].n-a[1].g/a[1].n)[0];
  const rb=pick?rules.find(r=>r.name===pick[0]):null;
  const alert={name:"RECIPE "+new Date().toISOString().slice(5,10),tf:rb?rb.tf:"5m",op:rb?rb.op:"above",level:rb?rb.level:70,mode:rb?rb.mode:"close",scope:"all",
    minQuoteVolume:0,cooldownMin:120,golden:true,gate:true,channels:{telegram:true,push:true},mom:{rngOn:false,m60On:false,lowOn:false},flow:{tf:"5m",len:20,runOn:false,run:3}};
  const lines=[];
  for(const c of chosen){const t=nice(c.t);
    if(c.k==="rng"){alert.mom.rngOn=true;alert.mom.rng=t;lines.push("Momentum: candle size (last hour) at least "+t+"% of price");}
    if(c.k==="m60"){alert.mom.m60On=true;alert.mom.m60=t;lines.push("Momentum: price up at least "+t+"% in the last 60 min");}
    if(c.k==="low3"){alert.mom.lowOn=true;alert.mom.low=t;lines.push("Momentum: at least "+t+"% above the 3-hour low");}
    if(c.k==="lq"){alert.minQuoteVolume=Math.floor(10**t/1000)*1000;lines.push("Min 24h trading volume $"+alert.minQuoteVolume.toLocaleString("en-US"));}
    if(c.k==="run"){alert.flow.runOn=true;alert.flow.run=Math.max(2,Math.min(12,Math.ceil(t)));lines.push("Volume flow: above its average for "+alert.flow.run+"+ bars in a row");}
  }
  const pb=nGood/mat.length*100,pa=cur.length?kg/cur.length*100:0;
  return{ok:true,weak:!(pa>=pb*1.3&&kg/nGood>=.5),base:pick?{rule:pick[0],good:pick[1].g,n:pick[1].n}:null,lines,alert,
    expect:{goodKeep:r2(kg/nGood*100),fizOut:r2((1-kf/nFiz)*100),kept:cur.length,of:mat.length,precBefore:r2(nGood/mat.length*100),precAfter:cur.length?r2(kg/cur.length*100):0,fizAfter:cur.length?r2(kf/cur.length*100):0}};
}

export function createHunt({app,coins,alerts,fetchRows,logErr,settings}){
  const DIR=process.env.DATA_DIR||"./data",FILE=DIR+"/hunt.json";
  let db={recs:{},model:null};try{const d=JSON.parse(fs.readFileSync(FILE,"utf8"));if(d&&d.recs)db={model:null,...d};}catch{}
  const st={running:false,done:0,total:0,failed:0,lastErr:"",startedAt:0,finishedAt:0,error:"",lastRun:0};
  const withTimeout=(p,ms)=>Promise.race([p,new Promise((_,rej)=>setTimeout(()=>rej(Error("no answer from MEXC in "+Math.round(ms/1000)+"s")),ms))]);
  const save=()=>{try{fs.mkdirSync(DIR,{recursive:true});fs.writeFileSync(FILE+".tmp",JSON.stringify(db));fs.renameSync(FILE+".tmp",FILE);}catch(e){logErr(e);}};
  const cfg=()=>{const s=(settings&&settings())||{},l=s.learn||{};return{on:l.on!==false,target:Math.min(95,Math.max(30,+l.target||60)),good:Math.min(50,Math.max(2,+l.good||8)),fiz:Math.min(20,Math.max(.5,+l.fiz||2)),feats:Array.isArray(l.feats)&&l.feats.length?l.feats.filter(k=>FEATS.some(f=>f.k===k)):null,auto:!!l.auto};};
  function retrain(){
    try{const c=cfg(),m=learn(Object.values(db.recs),{good:c.good,fiz:c.fiz,target:c.target,keys:c.feats});db.model=m;save();autoPilot();return m;}catch(e){logErr(e);return null;}
  }
  /* auto-pilot: keeps ONE managed alert ("AUTO ...") in line with the latest recipe. Your own alerts are never touched. It only changes it when the recipe really changed and at most every 12 hours. */
  const recipe=(good,fiz)=>makeRecipe(Object.values(db.recs),{good,fiz},(alerts.rules&&alerts.rules())||[]);
  function autoPilot(){
    try{const c=cfg();if(!c.auto||!alerts.upsertManaged)return;
      const rc=recipe(c.good,c.fiz);if(rc.ok&&rc.weak){db.auto={...(db.auto||{}),note:"Recipe not strong enough yet ("+rc.expect.precAfter+"% good after vs "+rc.expect.precBefore+"% before).",at:Date.now()};return;}if(!rc.ok){db.auto={...(db.auto||{}),note:rc.why,at:Date.now()};return;}
      const e=rc.expect;if(e.precAfter<Math.max(12,e.precBefore*1.8)||e.goodKeep<50){db.auto={...(db.auto||{}),note:"Recipe not strong enough yet ("+e.precAfter+"% good after vs "+e.precBefore+"% before).",at:Date.now()};return;}
      const sig=JSON.stringify([rc.alert.tf,rc.alert.level,rc.alert.mom,rc.alert.flow,rc.alert.minQuoteVolume]),prev=db.auto||{};
      if(prev.sig===sig||(prev.changedAt&&Date.now()-prev.changedAt<12*H1))return;
      const body={...rc.alert,name:"AUTO self-learned"};alerts.upsertManaged("auto",body);
      db.auto={sig,changedAt:Date.now(),at:Date.now(),note:"Applied: "+rc.lines.join("; "),log:[{t:Date.now(),text:rc.lines.join("; "),expect:e},...((prev.log)||[])].slice(0,10)};save();
    }catch(e){logErr(e);}
  }
  async function run(limit=MAX_RUN){
    if(st.running&&Date.now()-st.startedAt>20*60000)st.running=false;   /* a stuck run never blocks the next one */
    if(st.running||Date.now()-st.lastRun<MIN_RUN_GAP)return;
    st.running=true;st.done=0;st.failed=0;st.lastErr="";st.error="";st.startedAt=Date.now();st.lastRun=Date.now();
    try{
      const hits=alerts.allHits(),now=Date.now(),todo=[];
      for(const[sym,arr]of Object.entries(hits)){
        const sorted=[...arr].sort((a,b)=>a.t-b.t);
        sorted.forEach((h,i)=>{
          const id=sym+"|"+h.t,old=db.recs[id];if(old&&old.mature&&old.v>=2)return;
          if(now-h.t<10*60000)return;           /* too fresh to measure anything */
          const prior=sorted.filter((x,ix)=>ix<i&&h.t-x.t<=6*3600000).length;
          todo.push({id,sym,h,prior});
        });
      }
      todo.sort((a,b)=>b.h.t-a.h.t);const work=todo.slice(0,limit);st.total=work.length;
      let idx=0;
      const worker=async()=>{
        while(idx<work.length){
          const w=work[idx++];
          try{
            const end=Math.min(now,w.h.t+25*3600000),rows=await withTimeout(fetchRows(w.sym,"5m",420,end),45000);
            const c=coins().get(w.sym),m=rows&&rows.length?measure(rows,w.h,{prior:w.prior,q24:c&&c.quoteVolume}):null;
            if(m)db.recs[w.id]={sym:w.sym,t:w.h.t,rule:w.h.rule||"",held:w.h.held?1:0,...m};
          }catch(e){st.failed++;st.lastErr=String(e&&e.message||e).slice(0,140);if(!/backing off/.test(st.lastErr))logErr(e);}
          st.done++;
        }
      };
      await Promise.all([worker(),worker(),worker()]);
      const keys=Object.keys(db.recs);if(keys.length>KEEP){keys.sort((a,b)=>db.recs[a].t-db.recs[b].t);for(const k of keys.slice(0,keys.length-KEEP))delete db.recs[k];}
      retrain();
    }catch(e){st.error=String(e&&e.message||e);logErr(e);}
    st.running=false;st.finishedAt=Date.now();
  }
  /* live score for one coin that is alerting right now: same measurements as the history, taken from the latest closed 5m candles */
  const fcache=new Map();   /* a coin that alerts on several rules in one minute is read once */
  async function latest(c){
    const k=c.symbol,h=fcache.get(k);if(h&&Date.now()-h.at<30000)return h.p;
    const p=(async()=>{const rows=await fetchRows(c.symbol,"5m",120),R=toR(rows||[]);if(R.length<70)return null;
      let j=R.length-1;while(j>0&&R[j].t+B5>Date.now())j--;
      const prior=alerts.hitsOf(c.symbol).filter(x=>Date.now()-x.t<=6*3600000).length;
      return featsAt(R,j,{prior,q24:c.quoteVolume});})();
    fcache.set(k,{at:Date.now(),p});if(fcache.size>300)for(const[kk,v]of fcache)if(Date.now()-v.at>60000)fcache.delete(kk);
    p.catch(()=>fcache.delete(k));return p;
  }
  async function score(c){
    const m=db.model,cf=cfg();
    if(!m||!m.ok||!m.model||!cf.on)return null;
    try{
      const f=await latest(c);if(!f)return null;
      return{p:scoreWith(m.model,f),thr:m.thr,valid:true,target:m.target};
    }catch(e){logErr(e);return null;}
  }
  function modelView(){const m=db.model;if(!m)return null;const{model,...rest}=m;
    const top=model?model.keys.map((k,i)=>({k,label:label(k),w:r2(model.w[i])})).sort((a,b)=>Math.abs(b.w)-Math.abs(a.w)).slice(0,6):[];return{...rest,top,on:cfg().on,auto:cfg().auto,keys:model?model.keys:null,pick:cfg().feats};}
  app.get("/api/hunt/recipe",(req,res)=>{const c=cfg(),g=Math.min(50,Math.max(2,+req.query.good||c.good)),f=Math.min(g,Math.max(.5,+req.query.fiz||c.fiz));res.json({recipe:recipe(g,f),auto:db.auto||null,feats:FEATS.map(x=>({k:x.k,label:x.label}))});});
  app.get("/api/hunt",(req,res)=>{
    if(req.query.run==="1")run();
    const good=Math.min(50,Math.max(2,+req.query.good||cfg().good)),fiz=Math.min(good,Math.max(.5,+req.query.fiz||cfg().fiz));
    res.json({feats:FEATS.map(x=>({k:x.k,label:x.label})),signs:SIGNS.map(x=>x.k),status:{...st,hits:Object.values(alerts.allHits()).reduce((s,a)=>s+a.length,0)},report:buildReport(Object.values(db.recs),{good,fiz}),model:modelView()});
  });
  /* keep learning by itself: measure new alerts every 30 min (the first time a few minutes after start) */
  setTimeout(()=>{run(AUTO_RUN);setInterval(()=>run(AUTO_RUN),AUTO_EVERY);},5*MIN);
  return{purge:ex=>{let n=0;for(const k of Object.keys(db.recs))if(ex(db.recs[k].sym)){delete db.recs[k];n++;}if(n)save();return n;},run,score,feats:latest,retrain,buildReport:o=>buildReport(Object.values(db.recs),o),flush:save,model:()=>db.model};
}
