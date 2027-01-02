/* NEXTRA AI LIST.
   A watch list that fills and empties itself. It reads what the other engines already measure (Pump Lab board score, Early Pump tier, live pump
   events, serial-gainer history, volume surge, RSI, the trading-session habit of pumps) and turns it into one probability per coin with a small
   online logistic model. Every coin it admits is followed until it wins (+WIN%) or loses (-LOSE%) or 4 h pass, and the model learns from that
   outcome. Every big mover it did NOT have is analysed afterwards (what did it look like before the move, why did the score stay under the bar),
   and the model / threshold / session habit are changed from it. Nothing here is sent to Telegram: the page (WebSocket "ai") and web-push only.
   A decision aid, not financial advice, and early on it has proven nothing: the record shown in the page is what it really measured. */
import fs from "fs";
import path from "path";

const HOUR=3600000,MIN=60000;
const WIN=6,LOSE=5,TMAX=4*HOUR,MAXLIST=15,MISS_MOVE=20;
const KEYS=["pl","ep","live","serial","sess","surge","mom","vol5","ext","fund","fade"];
const LABEL={pl:"Pump Lab score",ep:"Early Pump tier",live:"live pump now",serial:"serial gainer",sess:"session habit",surge:"volume surge",mom:"RSI momentum",vol5:"5m buying bars",ext:"already extended",fund:"funding",fade:"fading"};
const PRIOR={pl:2.2,ep:1.4,live:1.2,serial:.9,sess:1.0,surge:1.3,mom:.9,vol5:.7,ext:-2.2,fund:-.3,fade:-2.6},PRIOR_B=-2.7;
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const r1=x=>Math.round(x*10)/10,r2=x=>Math.round(x*100)/100;
const sig=z=>1/(1+Math.exp(-z));
const sessName=h=>h<7?"Asia":h<13.5?"London":h<21?"New York":"Asia";

export function createAiList({app,coins,calc,pumplab,setups,pulse,gainers,push,broadcast,logErr,dataDir,isBig,isTradfi,auth}){
  const DIR=dataDir||"./data",FILE=path.join(DIR,"ailist.json");
  let db={list:{},hist:[],w:{...PRIOR},b:PRIOR_B,n:0,thr:.5,miss:[],shadow:[],log:[],cool:{},missHr:{},lrn:{up:0,win:0,lose:0,miss:0},since:Date.now(),on:true};
  try{const d=JSON.parse(fs.readFileSync(FILE,"utf8"));if(d&&d.list){db={...db,...d,w:{...PRIOR,...(d.w||{})}};}}catch{}
  let lastSave=0,ring=new Map(),tickAt=0,sessC=null,sessAt=0,lastMiss=0,lastShadow=0,pushAt=0,last={scanned:0,at:0};
  function save(force){const now=Date.now();if(!force&&now-lastSave<2*MIN)return;lastSave=now;try{fs.mkdirSync(DIR,{recursive:true});fs.writeFileSync(FILE+".tmp",JSON.stringify(db));fs.renameSync(FILE+".tmp",FILE);}catch(e){logErr(e);}}
  const note=t=>{db.log.unshift({at:Date.now(),t});if(db.log.length>80)db.log.length=80;};

  /* ---- session habit: when in the day pumps of this coin / of the market start (UTC hour histogram, built from the Pump Lab events + our own misses) ---- */
  function sessions(){
    const now=Date.now();if(sessC&&now-sessAt<10*MIN)return sessC;
    const g=new Array(24).fill(0),per=new Map();
    try{for(const e of pumplab.db().ev||[]){if(!(e.pk>=15))continue;const h=new Date(e.t).getUTCHours();g[h]++;let a=per.get(e.s);if(!a){a=new Array(24).fill(0);per.set(e.s,a);}a[h]++;}}catch{}
    for(const[k,v]of Object.entries(db.missHr||{})){const[s,h]=k.split("|");const H=+h;if(!(H>=0&&H<24))continue;g[H]+=v;let a=per.get(s);if(!a){a=new Array(24).fill(0);per.set(s,a);}a[H]+=2*v;}
    sessC={g,per};sessAt=now;return sessC;
  }
  function sessFactor(sym,now){
    const S=sessions(),d=new Date(now),h=d.getUTCHours(),m=d.getUTCMinutes(),h2=(h+1)%24,frac=m/60;
    const at=(a,i)=>a[i];const mix=(a)=>{const mx=Math.max(1,...a);return clamp((at(a,h)*(1-frac*.4)+at(a,h2)*(.3+frac*.7))/mx,0,1);};
    const gv=mix(S.g),pa=S.per.get(sym),n=pa?pa.reduce((x,y)=>x+y,0):0;
    if(!pa||n<3)return{v:gv*.6,own:0,n};
    const pv=mix(pa),w=clamp(n/10,.3,.85);
    return{v:pv*w+gv*(1-w)*.6,own:pv,n};
  }

  /* ---- serial gainers: days in the last 7 with a peak >= 15% ---- */
  function serialOf(sym,now){
    let n=0;try{const db2=gainers.db();for(const k of Object.keys(db2.days||{})){const d=db2.days[k];if(+k<now-7*24*HOUR)continue;const r=d.coins&&d.coins[sym];if(r&&r.pk>=15)n++;}}catch{}
    return n;
  }

  /* ---- per-coin feature vector ---- */
  function feats(c,now,boardMap){
    const f5=c.frames&&c.frames["5m"],f15=c.frames&&c.frames["15m"];
    let surge=null,vol5=0;
    if(f5&&f5.vols&&f5.vols.length>=30){const v=f5.vols,n=v.length;let b=0;for(let i=n-25;i<n-3;i++)b+=v[i];b/=22;const l=(v[n-2]+v[n-3]+(v[n-1]||0))/3;if(b>0)surge=l/b;
      const cl=f5.closes;let up=0;for(let i=n-6;i<n-1;i++)if(cl[i]>=cl[i-1]&&v[i]>b)up++;vol5=up/5;}
    const r15=calc(c,"15m"),r1h=calc(c,"1h"),r5=calc(c,"5m");
    const bo=boardMap.get(c.symbol),tier=setups&&setups.tierOf?setups.tierOf(c.symbol):0,ser=serialOf(c.symbol,now),ss=sessFactor(c.symbol,now);
    const pm=pulse&&pulse.metrics?pulse.metrics(c.symbol):null;
    let live=0;try{const ev=pulse._events();for(let i=ev.length-1;i>=0&&now-ev[i].t<40*MIN;i--)if(ev[i].s===c.symbol){live=1;break;}}catch{}
    const chg=c.change24h||0;
    let mom=0;if(r15!=null)mom=clamp((r15-42)/26,0,1)*(r15>78?.4:1);if(r1h!=null&&r1h>78)mom*=.6;
    const x={pl:bo?clamp(bo.raw!=null&&bo.score!=null?bo.score/100:0,0,1):0,ep:tier/3,live,serial:Math.min(ser,3)/3,sess:ss.v,surge:surge==null?0:clamp((surge-1)/4,0,1),mom,vol5,
      ext:clamp((chg-8)/30,0,1),fund:c.funding==null?0:clamp(Math.abs(c.funding)/.1,0,1),fade:pm&&pm.fd!=null?pm.fd/100:0};
    return{x,raw:{surge,r5,r15,r1h,chg,tier,ser,ss:ss.v,sessOwn:ss.own,sessN:ss.n,fd:pm&&pm.fd,pl:bo?bo.score:null,live}};
  }
  const score=x=>{let z=db.b;for(const k of KEYS)z+=(db.w[k]||0)*(x[k]||0);return sig(z);};
  function learn(x,y,wt){
    const p=score(x),e=(y-p)*wt,lr=.12/Math.sqrt(1+db.n/40);
    for(const k of KEYS){db.w[k]=clamp((db.w[k]||0)+lr*e*(x[k]||0)-.002*((db.w[k]||0)-PRIOR[k]),PRIOR[k]-2.5,PRIOR[k]+2.5);}
    db.b=clamp(db.b+lr*e*.5,-5,0);db.n++;db.lrn.up++;
  }

  /* ---- reasons in words ---- */
  function why(x,r){
    const o=[];
    if(r.pl!=null&&x.pl>=.6)o.push("Pump Lab score "+Math.round(r.pl));
    if(r.tier>=1)o.push("Early Pump "+({3:"S+",2:"A",1:"B"}[r.tier]));
    if(x.live)o.push("live pump in the last 40 min");
    if(r.ser>=2)o.push("pumped on "+r.ser+" of the last 7 days");
    if(r.ss>=.6)o.push("pump hour for this coin ("+sessName(new Date().getUTCHours()+new Date().getUTCMinutes()/60)+")");
    if(r.surge!=null&&r.surge>=2)o.push("volume "+r1(r.surge)+"× its average");
    if(r.r15!=null&&r.r15>=52&&r.r15<=72)o.push("RSI 15m "+Math.round(r.r15)+" building");
    if(x.vol5>=.6)o.push("buying 5m bars");
    return o.slice(0,5);
  }
  const confirms=(x,r)=>{let n=0;if(r.surge!=null&&r.surge>=2)n++;if(r.r15!=null&&r.r15>=52&&r.r15<=74)n++;if(x.live)n++;if(r.tier>=2)n++;if(x.vol5>=.6)n++;if(r.pl!=null&&r.pl>=70)n++;return n;};

  const eligible=c=>c&&c.hasFutures!==false&&c.fsym&&c.price>0&&(c.quoteVolume||0)>=150000&&!(isBig&&isBig(c))&&!(isTradfi&&isTradfi(c.symbol));
  const boardMap=()=>{const m=new Map();try{for(const v of pumplab.board())m.set(v.symbol,v);}catch{}return m;};

  function emit(ev,e){try{broadcast("ai",{ev,item:pub(e),at:Date.now()});}catch{}}
  function notify(e,title,body){const now=Date.now();if(now-pushAt<20000)return;pushAt=now;try{if(push)Promise.resolve(push({title,body,tag:"nvx-ai-"+e.symbol,url:"/#golden"})).catch(()=>{});}catch{}}

  /* ---- main tick (every ~30 s) ---- */
  function tick(){
    if(!db.on)return;const now=Date.now();tickAt=now;
    const B=boardMap(),cand=[];let scanned=0;
    for(const c of coins().values()){
      if(!eligible(c))continue;scanned++;
      const F=feats(c,now,B);
      /* light ring for miss analysis: 1 sample a minute */
      let rg=ring.get(c.symbol);if(!rg){rg=[];ring.set(c.symbol,rg);}
      if(!rg.length||now-rg[rg.length-1].t>=55000){rg.push({t:now,p:c.price,su:F.raw.surge,r:F.raw.r15,ch:c.change24h||0,x:F.x});if(rg.length>120)rg.shift();}
      const p=score(F.x);cand.push({c,F,p});
    }
    for(const[k,v]of ring)if(!coins().has(k)||(v.length&&now-v[v.length-1].t>30*MIN))ring.delete(k);
    last={scanned,at:now};
    const byS=new Map(cand.map(o=>[o.c.symbol,o]));
    /* 1. follow the coins on the list */
    for(const sym of Object.keys(db.list)){
      const e=db.list[sym],o=byS.get(sym),c=coins().get(sym);
      if(!c||!(c.price>0)){if(now-e.lastSeen>15*MIN)close(e,"no data",now);continue;}
      e.lastSeen=now;e.price=c.price;e.hi=Math.max(e.hi,c.price);e.lo=Math.min(e.lo,c.price);
      const peak=(e.hi/e.p0-1)*100,dd=(e.lo/e.p0-1)*100,nowG=(c.price/e.p0-1)*100;e.peak=r1(peak);e.dd=r1(dd);e.now=r1(nowG);
      if(o){e.p=r2(o.p);e.conf=confirms(o.F.x,o.F.raw);e.why=why(o.F.x,o.F.raw);e.fd=o.F.raw.fd;e.rsi=o.F.raw.r15;e.surge=o.F.raw.surge==null?null:r1(o.F.raw.surge);
        if(o.p<db.thr-.15)e.low=(e.low||0)+1;else e.low=0;
        if(e.low>=6)e.weak=true;}
      /* status: BUYZONE needs 2+ independent confirmations, not extended, not fading; otherwise WAIT */
      const ext=nowG>=10||(c.change24h||0)>=30,fading=o&&o.F.raw.fd!=null&&o.F.raw.fd>=55;
      const hot=o&&o.F.raw.r15!=null&&o.F.raw.r15>76,ns=(o&&e.conf>=2&&o.p>=db.thr&&!ext&&!fading&&!hot&&nowG>-3)?"BUYZONE":"WAIT";
      e.wr=ns==="BUYZONE"?null:!o?"no fresh data":e.conf<2?"needs "+(2-e.conf)+" more confirmation"+(e.conf===1?"":"s"):hot?"RSI 15m "+Math.round(o.F.raw.r15)+" is overheated":ext?"already extended, waiting for a pullback":fading?"fade score "+o.F.raw.fd+" is high":nowG<=-3?"price is below where it was added":"confidence "+Math.round(o.p*100)+"% is under the bar "+Math.round(db.thr*100)+"%";
      if(ns!==e.status){const was=e.status;e.status=ns;e.sAt=now;if(ns==="BUYZONE"&&was==="WAIT"){emit("buyzone",e);notify(e,"🤖 NEXTRA AI: "+e.base+" → BUYZONE","Confidence "+Math.round(e.p*100)+"% · "+e.why.slice(0,2).join(" · "));}}
      /* outcome (the learning signal) */
      if(!e.done){
        if(peak>=WIN&&dd>-LOSE){e.done="win";learn(e.x,1,1.2);db.lrn.win++;note(e.base+": won (+"+r1(peak)+"% peak) → weights of what it saw were raised");}
        else if(dd<=-LOSE&&peak<WIN){e.done="lose";learn(e.x,0,1);db.lrn.lose++;note(e.base+": lost ("+r1(dd)+"%) → weights of what it saw were lowered");}
        else if(now-e.at>=TMAX){e.done=peak>=WIN*.66?"win":"lose";learn(e.x,e.done==="win"?1:0,.8);db.lrn.up+=0;note(e.base+": 4 h over, peak +"+r1(peak)+"% → counted as "+e.done);}
      }
      /* removal */
      let rm=null;const age=now-e.at;
      if(o&&o.F.raw.fd!=null&&o.F.raw.fd>=75)rm="fading (fade score "+o.F.raw.fd+")";
      else if(o&&pulse.metrics&&pulse.metrics(sym)&&pulse.metrics(sym).dd)rm="volume died";
      else if(nowG>=18)rm="already pumped +"+r1(nowG)+"%, too late";
      else if(nowG<=-LOSE-2)rm="broke down "+r1(nowG)+"%";
      else if(e.weak&&age>30*MIN)rm="score collapsed";
      else if(age>3*HOUR&&e.status==="WAIT"&&peak<2)rm="nothing happened for 3 h";
      else if(age>8*HOUR)rm="time is up (8 h)";
      if(rm)close(e,rm,now);
    }
    /* 2. admit: the best unlisted coins above the bar */
    const open=Object.keys(db.list).length;
    if(open<MAXLIST){
      const bar=db.thr;
      const pick=cand.filter(o=>!db.list[o.c.symbol]&&o.p>=bar&&!(db.cool[o.c.symbol]>now)&&(o.c.change24h||0)<22&&!(o.F.raw.fd!=null&&o.F.raw.fd>=60))
        .sort((a,b)=>b.p-a.p).slice(0,MAXLIST-open);
      for(const o of pick){
        const c=o.c,cf=confirms(o.F.x,o.F.raw);
        if(cf<1)continue;
        const e={symbol:c.symbol,base:c.base,at:now,p0:c.price,hi:c.price,lo:c.price,price:c.price,p:r2(o.p),x:o.F.x,conf:cf,why:why(o.F.x,o.F.raw),status:"WAIT",sAt:now,lastSeen:now,peak:0,dd:0,now:0,fd:o.F.raw.fd,rsi:o.F.raw.r15,surge:o.F.raw.surge==null?null:r1(o.F.raw.surge),chg0:r1(c.change24h||0),sess:sessName(new Date().getUTCHours()+new Date().getUTCMinutes()/60),src:srcOf(o.F)};
        if(cf>=2&&o.p>=bar&&(c.change24h||0)<15&&!(o.F.raw.fd>=55)&&!(o.F.raw.r15>76))e.status="BUYZONE";
        db.list[c.symbol]=e;emit("add",e);notify(e,"🤖 NEXTRA AI: "+e.base+" added ("+e.status+")",e.why.slice(0,3).join(" · ")||"AI picked it");
      }
    }
    /* 3. shadow: a few non-admitted coins, to learn what a 'no' was worth */
    if(now-lastShadow>10*MIN){lastShadow=now;
      const pool=cand.filter(o=>!db.list[o.c.symbol]&&o.p>=db.thr*.7&&o.p<db.thr).sort((a,b)=>b.p-a.p).slice(0,3);
      for(const o of pool)if(!db.shadow.some(s=>s.s===o.c.symbol))db.shadow.push({s:o.c.symbol,at:now,p0:o.c.price,hi:o.c.price,lo:o.c.price,x:o.F.x});
      if(db.shadow.length>40)db.shadow.shift();}
    for(let i=db.shadow.length-1;i>=0;i--){const s=db.shadow[i],o=byS.get(s.s);if(o){s.hi=Math.max(s.hi,o.c.price);s.lo=Math.min(s.lo,o.c.price);}
      const pk=(s.hi/s.p0-1)*100,dd=(s.lo/s.p0-1)*100;
      if(pk>=WIN&&dd>-LOSE){learn(s.x,1,.6);db.lrn.miss++;note("a coin the AI said NO to ("+s.s.replace("USDT","")+") gained +"+r1(pk)+"% → its features count more next time");db.shadow.splice(i,1);}
      else if(dd<=-LOSE||now-s.at>2*HOUR){if(dd<=-LOSE||pk<3)learn(s.x,0,.35);db.shadow.splice(i,1);}}
    /* 4. miss analysis */
    if(now-lastMiss>5*MIN){lastMiss=now;try{missScan(now,byS);}catch(e){logErr(e);}}
    save(false);
    try{broadcast("ai",{ev:"tick",list:listPub(),at:now});}catch{}
  }
  const srcOf=F=>{const s=[];if(F.raw.pl!=null&&F.raw.pl>=60)s.push("Pump Lab");if(F.raw.tier>=1)s.push("Early Pump");if(F.raw.live)s.push("Live pump");if(F.raw.ser>=2)s.push("Serial");if(F.raw.ss>=.6)s.push("Session");return s;};

  function close(e,reason,now){
    delete db.list[e.symbol];db.cool[e.symbol]=now+45*MIN;
    const peak=(e.hi/e.p0-1)*100,dd=(e.lo/e.p0-1)*100;
    if(!e.done&&now-e.at>=15*MIN){/* removed before it was decided: learn only if the outcome is already clear */
      if(peak>=WIN*.66){learn(e.x,1,.8);e.done="win";}else if(dd<=-LOSE*.66){learn(e.x,0,.8);e.done="lose";}}
    db.hist.unshift({symbol:e.symbol,base:e.base,at:e.at,end:now,p0:e.p0,peak:r1(peak),dd:r1(dd),res:e.done||"open",reason,status:e.status,p:e.p,why:e.why,sess:e.sess});
    if(db.hist.length>300)db.hist.length=300;
    emit("remove",{...e,reason});
    note(e.base+" removed: "+reason);
    /* threshold follows the measured hit rate of the last 30 decided coins: too many losers → stricter, too many winners → can be looser */
    const dec=db.hist.filter(h=>h.res==="win"||h.res==="lose").slice(0,30);
    if(dec.length>=12){const wr=dec.filter(h=>h.res==="win").length/dec.length;if(wr<.35)db.thr=clamp(db.thr+.02,.35,.8);else if(wr>.6)db.thr=clamp(db.thr-.01,.35,.8);}
  }

  /* a coin that moved >= MISS_MOVE% today and was not on the list when it started: what did it look like before, and what do we change? */
  function missScan(now,byS){
    const mseen=new Set(db.miss.filter(m=>now-m.at<20*HOUR).map(m=>m.symbol));
    for(const c of coins().values()){
      if(!c.fsym||!(c.price>0)||(c.change24h||0)<MISS_MOVE||mseen.has(c.symbol))continue;
      if(db.list[c.symbol]||db.hist.some(h=>h.symbol===c.symbol&&now-h.end<6*HOUR&&h.peak>=6))continue;
      const base={symbol:c.symbol,base:c.base,at:now,chg:r1(c.change24h)};
      if(isBig&&isBig(c)){continue;}
      if(isTradfi&&isTradfi(c.symbol))continue;
      if((c.quoteVolume||0)<150000){db.miss.unshift({...base,why:"volume under the 150k USDT floor, not scored",change:"none (floor kept on purpose)"});mseen.add(c.symbol);continue;}
      const rg=ring.get(c.symbol)||[];
      /* the state before the move = the lowest-priced sample still in the ring (about the last 2 h) */
      let b=null;for(const s of rg)if(!b||s.p<b.p)b=s;
      if(!b){db.miss.unshift({...base,why:"no samples from before the move (coin was not tracked yet)",change:"none"});mseen.add(c.symbol);continue;}
      const p0=score(b.x),moved=(c.price/b.p-1)*100;
      const sh=new Date(b.t).getUTCHours(),changes=[],why=[];
      if(moved<MISS_MOVE*.4){/* move mostly happened before the ring started */
        why.push("most of the move was before my samples (+"+r1(moved)+"% seen)");}
      if(p0<db.thr){why.push("score was "+Math.round(p0*100)+"% (bar "+Math.round(db.thr*100)+"%)");
        const top=KEYS.filter(k=>(b.x[k]||0)>=.4&&PRIOR[k]>0).sort((a,z)=>b.x[z]-b.x[a]).slice(0,3);
        if(top.length){why.push("it had "+top.map(k=>LABEL[k]).join(", "));learn(b.x,1,2);changes.push("raised the weight of "+top.map(k=>LABEL[k]).join(", "));}
        else{learn(b.x,1,2);changes.push("nudged all weights toward this pattern");}
        if(db.thr>.38){db.thr=clamp(db.thr-.02,.35,.8);changes.push("bar lowered to "+Math.round(db.thr*100)+"%");}
      }else{why.push("score was high enough ("+Math.round(p0*100)+"%) but it was blocked: "+(b.x.ext>=.3?"looked extended":b.x.fade>=.5?"fade score high":"no confirmation"));
        if(b.x.ext>=.3){db.w.ext=clamp(db.w.ext+.15,PRIOR.ext-2.5,PRIOR.ext+2.5);changes.push("extension penalty eased");}
        else if(b.x.fade>=.5){db.w.fade=clamp(db.w.fade+.15,PRIOR.fade-2.5,PRIOR.fade+2.5);changes.push("fade penalty eased");}
      }
      /* session habit: remember at which hour this coin started */
      const k=c.symbol+"|"+sh;db.missHr[k]=(db.missHr[k]||0)+1;sessC=null;
      changes.push("remembered "+String(sh).padStart(2,"0")+":00 UTC ("+String((sh+5)%24).padStart(2,"0")+":00 PKT, "+sessName(sh)+") as this coin's pump hour");
      db.lrn.miss++;
      db.miss.unshift({...base,why:why.join("; "),change:changes.join("; "),seenMove:r1(moved),hourUTC:sh,score:Math.round(p0*100)});mseen.add(c.symbol);
      note("MISSED "+c.base+" (+"+r1(c.change24h)+"%): "+changes.slice(0,2).join(", "));
    }
    if(db.miss.length>60)db.miss.length=60;
  }

  /* ---- public shapes ---- */
  function pub(e){return{symbol:e.symbol,base:e.base,at:e.at,status:e.status,sAt:e.sAt,p:e.p,conf:e.conf,why:e.why,price:e.price,p0:e.p0,peak:e.peak,dd:e.dd,now:e.now,fd:e.fd,rsi:e.rsi==null?null:r1(e.rsi),surge:e.surge,sess:e.sess,src:e.src||[],done:e.done||null,chg0:e.chg0,reason:e.reason||null,wr:e.wr||null};}
  function listPub(){return Object.values(db.list).sort((a,b)=>(b.status==="BUYZONE")-(a.status==="BUYZONE")||b.p-a.p).map(pub);}
  function stats(){
    const dec=db.hist.filter(h=>h.res==="win"||h.res==="lose"),w=dec.filter(h=>h.res==="win"),l30=dec.slice(0,30),w30=l30.filter(h=>h.res==="win");
    const bySess={};for(const h of dec){const s=h.sess||"?";const o=bySess[s]||(bySess[s]={n:0,win:0});o.n++;if(h.res==="win")o.win++;}
    const wsum=KEYS.map(k=>({k,label:LABEL[k],w:r2(db.w[k]),prior:PRIOR[k]})).sort((a,b)=>Math.abs(b.w)-Math.abs(a.w));
    return{decided:dec.length,wins:w.length,rate:dec.length?Math.round(w.length/dec.length*100):null,rate30:l30.length?Math.round(w30.length/l30.length*100):null,
      avgPeak:dec.length?r1(dec.reduce((a,h)=>a+h.peak,0)/dec.length):null,thr:Math.round(db.thr*100),learned:db.n,missed:db.miss.length,sessions:bySess,weights:wsum,
      win:WIN,lose:LOSE,since:db.since,scanned:last.scanned,lastTick:last.at};
  }
  function session(){const d=new Date(),h=d.getUTCHours()+d.getUTCMinutes()/60,S=sessions(),mx=Math.max(1,...S.g);return{now:sessName(h),hourUTC:d.getUTCHours(),hours:S.g.map(v=>Math.round(v/mx*100))};}
  function view(){return{on:db.on,list:listPub(),hist:db.hist.slice(0,40),miss:db.miss.slice(0,25),log:db.log.slice(0,30),stats:stats(),session:session(),now:Date.now()};}

  app.get("/api/ailist",(_q,res)=>res.json({ok:true,...view()}));
  app.post("/api/ailist/toggle",auth,(req,res)=>{db.on=!!(req.body&&req.body.on);save(true);res.json({ok:true,on:db.on});});
  const iv=setInterval(()=>{try{tick();}catch(e){logErr(e);}},30000);iv.unref&&iv.unref();
  return{tick,view,flush:()=>save(true),purge:ex=>{let n=0;for(const k of Object.keys(db.list))if(ex(k)){delete db.list[k];n++;}return n;},_db:()=>db,_score:score};
}
