/* Order-flow lab: big-order walls, SPOOFING suspects and ICEBERG suspects for every futures coin of the screener.
   Nothing here is certain - it is evidence scoring on public data (MEXC depth snapshots + recent trades), shown with its reasons.

   SPOOF (pulled wall): a very large resting order (a "wall", >= 4x the median level, >= 10 % of that side's depth within 5 %) that
     disappears WITHOUT price having traded to it. Evidence that raises the score: it was large relative to its side, it lived only seconds /
     minutes, price had been moving toward it when it vanished, it was a single order, it retreated (a similar wall re-appeared farther away),
     the coin pulled other walls in the last 3 h.
   ICEBERG: a price level where far more traded than was ever shown on the book (executed >= 2.2x the biggest displayed size), yet the level is
     still there (it refills), or the same trade size repeats at that price (sliced algo order).
   Power %: raw = bids/(bids+asks) within 2 %; adjusted = the same after discounting walls that look fake and adding hidden iceberg size.
   Coverage: coins are scanned by a scheduler (interesting coins every ~15-60 s, quiet ones every ~5 min) at FLOW_RATE requests/s; a coin
   someone is watching is polled every ~1.5 s. Slow scans see fewer short-lived walls, so scores are conservative. */
import fs from "node:fs";

const HOUR=3600e3,H3=3*HOUR,KEEP=24*HOUR;
const clamp=(x,a=0,b=1)=>Math.min(b,Math.max(a,x));
const med=a=>{if(!a.length)return 0;const s=[...a].sort((x,y)=>x-y),m=s.length>>1;return s.length%2?s[m]:(s[m-1]+s[m])/2;};
const r1=x=>Math.round(x*10)/10;
/* how big is this coin? volume, open interest and market cap decide how large an order must be before it means anything:
   $9k is a whale on a small coin and noise on BTC. k = size bar, g = extra score needed, sm = spoof score multiplier. */
const TIERS=[{n:"mega",g:20,sm:.8,v:5e8,m:5e10,o:5e8},{n:"large",g:12,sm:.9,v:1e8,m:5e9,o:1e8},{n:"mid",g:5,sm:1,v:2e7,m:1e9,o:2e7},{n:"small",g:0,sm:1,v:0,m:0,o:0}];
const tierOf=p=>{const v=p.vol||0,m=p.mcap||0,o=p.oi||0;return TIERS.find(t=>t.n==="small"||v>=t.v||(t.m&&m>=t.m)||(t.o&&o>=t.o));};
/* smallest sizes that count for this coin (USD): a wall, and an iceberg that traded at one price */
const bars=(p,sd)=>{const F3=(p.vol||0)/480;return{wall:Math.max(3000,.04*F3,.00004*(p.oi||0)),ice:Math.max(5000,.25*F3,.00015*(p.oi||0),.02*(sd||0)),F3};};

export function createFlow({app,coins,depth,deals,size,rsiOf,prof=()=>({}),ready=()=>true,prioReady=()=>true,logErr=()=>{},dataDir="./data",rate=2,now=()=>Date.now()}){
  const CS=new Map(),FOCUS=new Map(),FILE=dataDir+"/flow-events.json";
  let events=[],evSeq=1,dirty=false,busy=false,fbusy=false,fcount=0,started=false,scanned=0;
  try{const d=JSON.parse(fs.readFileSync(FILE,"utf8"));if(Array.isArray(d.events)){events=d.events.filter(e=>e&&e.t>now()-KEEP);evSeq=1+events.reduce((m,e)=>Math.max(m,e.id||0),0);}}catch{}
  const save=()=>{if(!dirty)return;dirty=false;try{fs.mkdirSync(dataDir,{recursive:true});events=events.filter(e=>e.t>now()-KEEP).slice(-4000);const tmp=FILE+".tmp";fs.writeFileSync(tmp,JSON.stringify({events}));fs.renameSync(tmp,FILE);}catch(e){logErr(e);}};

  const cs=sym=>{let c=CS.get(sym);if(!c){c={sym,b:"",at:0,snaps:0,walls:new Map(),px:[],disp:new Map(),tape:[],seenDeal:new Set(),ep:new Map(),dealsAt:0,book:null,pw:null,cur:[],mid:0,sd:{bid:0,ask:0}};CS.set(sym,c);}return c;};
  const evOf=(sym,k,since)=>{const lim=now()-(since||H3);const out=[];for(let i=events.length-1;i>=0;i--){const e=events[i];if(e.t<lim)break;if(e.sym===sym&&(!k||e.k===k))out.push(e);}return out;};
  const pts=(sym,k)=>evOf(sym,k).reduce((s,e)=>s+e.score/100*Math.pow(.5,(now()-e.t)/(1.5*HOUR)),0);
  const scoreOf=(sym,k)=>{const p=pts(sym,k);return Math.round(100*(1-Math.exp(-p/1.2)));};
  function emit(c,k,o){
    const e={id:evSeq++,t:now(),sym:c.sym,b:c.b,k,...o};events.push(e);dirty=true;return e;
  }

  /* ---- one depth snapshot ---- */
  function analyse(c,d,at,info){
    const sz=size(c.sym)||1,lv=(a,side)=>(a||[]).map(x=>({side,px:+x[0],q:+x[1],n:+x[2]||0})).filter(x=>x.px>0&&x.q>0).map(x=>({...x,usd:x.px*x.q*sz}));
    const bids=lv(d.bids,"bid").sort((a,b)=>b.px-a.px),asks=lv(d.asks,"ask").sort((a,b)=>a.px-b.px);
    const ref=(info&&info.p)||0;
    if(!bids.length&&!asks.length&&!(ref>0)){c.err="the book is empty";c.errAt=at;return;}
    const mid=bids.length&&asks.length?(bids[0].px+asks[0].px)/2:ref>0?ref:(bids.length?bids[0].px:asks[0].px),dist=x=>Math.abs(x.px-mid)/mid*100;
    /* normally the levels within 5 %; a thin new coin may have none that close, so then its nearest levels (up to 30 %) are taken */
    const band=a=>{let b=a.filter(x=>dist(x)<=5);if(b.length<5)b=a.filter(x=>dist(x)<=30).slice(0,8);return b;};
    const bB=band(bids),aB=band(asks),sd5={bid:bB.reduce((s,x)=>s+x.usd,0),ask:aB.reduce((s,x)=>s+x.usd,0)};
    const m=med([...bB,...aB].map(x=>x.usd)),P=prof(c.sym)||{},T=tierOf(P),B=bars(P,Math.max(sd5.bid,sd5.ask));c.tier=T;c.bars=B;c.err=null;c.thin=bB.length<3||aB.length<3;
    const isWall=x=>x.usd>=Math.max(B.wall,4*m,.10*sd5[x.side]);
    const walls=[...bB,...aB].filter(isWall);
    c.mid=mid;c.sd=sd5;c.at=at;c.snaps++;c.spread=bids.length&&asks.length?(asks[0].px-bids[0].px)/mid*100:null;
    c.px.push({t:at,p:mid});if(c.px.length>240)c.px.shift();
    const book=new Map();for(const x of [...bB,...aB])book.set(x.side+x.px,x);c.book=book;
    /* wall tracker */
    const seenNow=new Set(),fresh=[];
    for(const w of walls){const k=w.side+w.px;seenNow.add(k);let t=c.walls.get(k);
      if(!t){                                                    /* the same wall nudged a tick or two is not a new wall */
        const near=[...c.walls.values()].find(x=>x.side===w.side&&!seenNow.has(x.k)&&Math.abs(x.px-w.px)/w.px<.0006&&w.usd>=.6*x.max&&w.usd<=1.6*x.max);
        if(near){c.walls.delete(near.k);near.k=k;near.px=w.px;near.last=at;near.usd=w.usd;near.max=Math.max(near.max,w.usd);near.dLast=dist(w);near.seen++;near.n=w.n||near.n;c.walls.set(k,near);continue;}
      }
      if(!t){t={k,side:w.side,px:w.px,first:at,last:at,max:w.usd,usd:w.usd,d0:dist(w),dLast:dist(w),n:w.n,seen:1,share:w.usd/Math.max(1,sd5[w.side]),midFirst:mid};c.walls.set(k,t);fresh.push(t);}
      else{t.last=at;t.usd=w.usd;t.max=Math.max(t.max,w.usd);t.dLast=dist(w);t.seen++;t.n=w.n||t.n;t.share=Math.max(t.share,w.usd/Math.max(1,sd5[w.side]));}}
    for(const t of [...c.walls.values()]){
      if(seenNow.has(t.k))continue;
      const cur=book.get(t.k);                                  /* still on the book but shrunk below the wall limit? */
      if(cur&&cur.usd>=.35*t.max){t.last=at;t.usd=cur.usd;continue;}
      c.walls.delete(t.k);resolve(c,t,at,mid,fresh,sd5);
    }
    /* what stays after this snapshot is "now" */
    c.cur=[...c.walls.values()].filter(t=>seenNow.has(t.k));
    /* displayed size history at traded price levels (for the iceberg check) */
    for(const x of c.tape.map(r=>r.key)){const b=book.get(x);let a=c.disp.get(x);if(!a){a=[];c.disp.set(x,a);}a.push({t:at,usd:b?b.usd:0});if(a.length>120)a.shift();}
    power(c);
  }
  /* a tracked wall is gone: filled (price reached it) or pulled? */
  function resolve(c,t,at,mid,fresh,sd5){
    const since=t.last-1500,pxs=c.px.filter(x=>x.t>=since).map(x=>x.p);pxs.push(mid);
    const reached=t.side==="bid"?Math.min(...pxs)<=t.px*1.0004:Math.max(...pxs)>=t.px*.9996;
    const filled=reached||(c.tape.some(r=>r.key===t.k&&r.t>=t.last-2000)&&c.tape.filter(r=>r.key===t.k).reduce((s,r)=>s+r.usd,0)>=.5*t.max);
    if(filled)return;
    const life=(t.last-t.first)/1000,single=t.seen<2;
    if(single&&t.share<.25)return;                                                      /* seen once and not dominant: market-maker noise */
    const approach=t.d0>0?clamp((t.d0-t.dLast)/t.d0,-1,1):0,share=t.share;
    const retreat=fresh.some(f=>f.side===t.side&&Math.abs(f.px-mid)>Math.abs(t.px-mid)&&f.usd>=.6*t.max&&f.usd<=1.4*t.max);
    const rep=evOf(c.sym,"spoof").length;
    const S={size:clamp(share/.35),appr:approach>.25?1:approach>.1?.6:0,life:life<20?1:life<90?.85:life<300?.6:life<1800?.3:.1,near:t.dLast<.15?.3:t.dLast<1.2?1:t.dLast<3?.5:.2,rep:rep>=3?1:rep===2?.6:rep===1?.3:0,one:t.n&&t.n<=2?1:0,ret:retreat?1:0};
    let score=100*(.24*S.size+.26*S.appr+.20*S.life+.10*S.near+.10*S.rep+.05*S.one+.05*S.ret);
    if(single)score=Math.min(score,40);
    const T=c.tier||TIERS[3];score*=T.sm;
    if(score<40)return;
    const why=["wall "+fmt(t.max)+" = "+Math.round(share*100)+"% of the "+(t.side==="bid"?"bid":"ask")+" side","gone after "+(life<1?"<1":Math.round(life))+" s without being traded"];
    if(S.appr>=.6)why.push("price had moved "+Math.round(approach*100)+"% closer to it");
    if(retreat)why.push("a similar wall reappeared farther away");
    if(S.one)why.push("looked like one single order");
    if(rep)why.push("pull #"+(rep+1)+" on this coin in 3 h");
    if(single)why.push("seen once only (slow scan), score capped");
    if(T.sm<1)why.push(T.n+"-cap coin: market makers move big quotes all the time, so the bar is higher");
    emit(c,"spoof",{side:t.side,px:t.px,usd:Math.round(t.max),life:Math.round(life),dist:r1(t.dLast*10)/10,score:Math.round(score),why});
  }
  const fmt=v=>v>=1e6?"$"+(v/1e6).toFixed(2)+"M":v>=1e3?"$"+Math.round(v/1e3)+"k":"$"+Math.round(v);

  /* ---- trades: iceberg evidence ---- */
  function onDeals(c,rows,at){
    if(!Array.isArray(rows))return;const sz=size(c.sym)||1;
    for(const x of rows){const id=x.t+":"+x.p+":"+x.v+":"+x.T;if(c.seenDeal.has(id))continue;c.seenDeal.add(id);
      const px=+x.p,usd=px*(+x.v)*sz,passive=+x.T===1?"ask":"bid";if(!(usd>0))continue;
      c.tape.push({t:+x.t||at,px,usd,v:+x.v,pass:passive,key:passive+px});}
    const lim=at-180000;c.tape=c.tape.filter(r=>r.t>=lim);if(c.seenDeal.size>900)c.seenDeal=new Set(c.tape.map(r=>r.t+":"+r.px+":"+r.v+":"+(r.pass==="ask"?1:2)));
    c.dealsAt=at;
    const tapeSum=c.tape.reduce((s,r)=>s+r.usd,0),by=new Map();for(const r of c.tape){let g=by.get(r.key);if(!g){g={key:r.key,side:r.pass,px:r.px,E:0,vols:new Map()};by.set(r.key,g);}g.E+=r.usd;g.vols.set(r.v,(g.vols.get(r.v)||0)+1);}
    for(const g of by.values()){
      const h=c.disp.get(g.key)||[],Dnow=(c.book&&c.book.get(g.key)?c.book.get(g.key).usd:0),Dmax=Math.max(Dnow,...h.map(z=>z.usd),0);
      let refills=0;for(let i=2;i<h.length;i++)if(h[i-1].usd<.7*h[i-2].usd&&h[i].usd>=1.4*h[i-1].usd)refills++;
      const slice=Math.max(0,...g.vols.values()),sd=c.sd[g.side]||1,Bk=c.bars||bars({},sd),Tt=c.tier||TIERS[3];
      const ok=g.E>=Math.max(Bk.ice,2.2*Dmax)&&g.E>=.05*tapeSum&&(Dnow>=.3*Dmax||refills>=1||slice>=4)&&(Dmax>0||(slice>=8&&g.E>=Math.max(15000,2*Bk.ice)));
      if(!ok)continue;
      const ratio=Dmax>0?g.E/Dmax:6,score=Math.round(100*(.40*clamp((ratio-2)/4)+.25*clamp(refills/3)+.20*(slice>=4?1:0)+.15*clamp(g.E/(.12*sd))));
      let ek=g.key;if(!c.ep.has(ek)){const m=[...c.ep.keys()].find(k=>k.slice(0,3)===g.side&&Math.abs(+k.slice(3)-g.px)/g.px<.0004);if(m)ek=m;}
      let ep=c.ep.get(ek);
      const info={E:g.E,Dmax,Dnow,refills,slice,score};
      if(!ep){if(score<45+Tt.g)continue;
        const why=["traded "+fmt(g.E)+" at this price vs "+(Dmax>0?"only "+fmt(Dmax)+" ever shown":"nothing shown")];
        if(refills)why.push("the level refilled "+refills+"x after being hit");if(slice>=4)why.push("same trade size repeated "+slice+"x (sliced order)");if(Dnow>0)why.push("still resting now: "+fmt(Dnow));why.push("size bar for this coin ("+Tt.n+"-cap): "+fmt(Bk.ice)+", this level took "+Math.round(g.E/Math.max(1,tapeSum)*100)+"% of recent trading");
        const e=emit(c,"ice",{side:g.side,px:g.px,usd:Math.round(g.E+Dnow),vis:Math.round(Dmax),execd:Math.round(g.E),refills,score,why});
        ep={id:e.id,first:at,last:at,e,...info};c.ep.set(ek,ep);
      }else{ep.last=at;Object.assign(ep,info);if(ep.e){ep.e.usd=Math.round(g.E+Dnow);ep.e.execd=Math.round(g.E);ep.e.refills=Math.max(ep.e.refills,refills);ep.e.score=Math.max(ep.e.score,score);ep.e.t=Math.max(ep.e.t,at);dirty=true;}}
    }
    for(const [k,ep] of c.ep)if(at-ep.last>20*60000)c.ep.delete(k);
    power(c);
  }
  /* ---- power % ---- */
  function sus(c,t){
    let s=0;const sp=scoreOf(c.sym,"spoof")/100,ice=c.ep.has(t.k);if(ice)return 0;
    s+=.4*sp;if(t.seen<=2)s+=.2;if(t.dLast>1)s+=.15;if(t.n&&t.n<=2)s+=.1;
    const r=evOf(c.sym,"spoof",30*60000).filter(e=>e.side===t.side&&Math.abs(e.px-t.px)/t.px<.01).length;if(r)s+=.25;
    return clamp(s,0,.85);
  }
  /* order-book pressure per minute (adjusted bid depth vs ask depth, -100..+100), kept 12 h per coin: the chart's Volume Flow type reads it.
     MEXC offers no history of the order book, so this only exists for the time the server has been watching a coin. */
  const IMB=720,imbOf=new Map(),IMBFILE=dataDir+"/flow-imb.json";let imbSaved=0;
  function rec(c,v){let r=imbOf.get(c.sym);if(!r){r={a:new Int8Array(IMB).fill(-128),m:new Uint16Array(IMB),n:new Uint8Array(IMB)};imbOf.set(c.sym,r);}
    const mn=Math.floor(now()/60000),i=mn%IMB,id=mn&0xffff;if(r.m[i]!==id||r.n[i]===0){r.m[i]=id;r.n[i]=0;r.a[i]=0;}
    if(r.n[i]<255)r.n[i]++;r.a[i]=Math.round(r.a[i]+(v*100-r.a[i])/r.n[i]);}
  function imbSeries(sym){const r=imbOf.get(sym),mn=Math.floor(now()/60000);if(!r)return null;const out=new Array(IMB);
    for(let k=0;k<IMB;k++){const m=mn-(IMB-1)+k,i=m%IMB;out[k]=r.n[i]>0&&r.m[i]===(m&0xffff)&&r.a[i]>-128?r.a[i]:null;}return{end:mn*60000,step:60000,v:out};}
  try{const d=JSON.parse(fs.readFileSync(IMBFILE,"utf8")),mn=Math.floor(now()/60000);
    if(d&&d.end&&d.c)for(const[sym,b64]of Object.entries(d.c)){const a=new Int8Array(Buffer.from(b64,"base64")),r={a:new Int8Array(IMB).fill(-128),m:new Uint16Array(IMB),n:new Uint8Array(IMB)};
      for(let k=0;k<IMB;k++){const m=d.end/60000-(IMB-1)+k;if(m>mn-IMB&&a[k]>-128){const i=m%IMB;r.a[i]=a[k];r.m[i]=m&0xffff;r.n[i]=3;}}imbOf.set(sym,r);}}catch{}
  function saveImb(){if(now()-imbSaved<600000)return;imbSaved=now();try{const c={},mn=Math.floor(now()/60000);
      for(const sym of imbOf.keys()){const s=imbSeries(sym);if(s&&s.v.some(x=>x!=null))c[sym]=Buffer.from(Int8Array.from(s.v,x=>x==null?-128:x).buffer).toString("base64");}
      fs.mkdirSync(dataDir,{recursive:true});const tmp=IMBFILE+".tmp";fs.writeFileSync(tmp,JSON.stringify({end:mn*60000,c}));fs.renameSync(tmp,IMBFILE);}catch{}}
  function power(c){
    if(!c.book||!c.mid)return;let bid=0,ask=0,sb=0,sa=0,ib=0,ia=0,wb=0,wa=0;
    for(const x of c.book.values()){const d=Math.abs(x.px-c.mid)/c.mid*100;if(d>2)continue;if(x.side==="bid")bid+=x.usd;else ask+=x.usd;}
    for(const t of c.walls.values()){const d=Math.abs(t.px-c.mid)/c.mid*100;if(d>2||t.last<c.at)continue;const s=sus(c,t);t.sus=s;if(t.side==="bid"){sb+=s*t.usd;wb+=t.usd;}else{sa+=s*t.usd;wa+=t.usd;}}
    for(const [k,ep] of c.ep){if(c.at-ep.last>10*60000)continue;const hid=Math.max(0,ep.E-ep.Dnow);if(k.startsWith("bid"))ib+=hid;else ia+=hid;}
    const rb=bid+ask>0?bid/(bid+ask):.5,ab=Math.max(0,bid-sb+ib),aa=Math.max(0,ask-sa+ia),ad=ab+aa>0?ab/(ab+aa):.5,wl=wb+wa>0?wb/(wb+wa):.5;
    rec(c,ab+aa>0?(ab-aa)/(ab+aa):0);
    c.pw={raw:Math.round(rb*100),adj:Math.round(ad*100),wall:Math.round(wl*100),bid,ask,adjBid:ab,adjAsk:aa,hidBid:ib,hidAsk:ia,susBid:sb,susAsk:sa};
  }

  /* ---- scheduler ---- */
  const interest=(c,info)=>{const sp=scoreOf(c.sym,"spoof")/100,ic=scoreOf(c.sym,"ice")/100;return clamp(Math.max(sp,ic,c.cur.length?.35:0,Math.min(1,Math.abs(info.chg||0)/12)*.5,info.rank<30?.3:0));};
  const period=(c,info)=>clamp(300000/(1+6*interest(c,info)),15000,300000);
  async function scanOne(sym){
    const c=cs(sym);let d;try{d=await depth(sym);}catch(e){c.err=String(e.message||e).slice(0,80);c.errAt=now();throw e;}analyse(c,d,now(),infoOf(sym));
    const hot=c.cur.some(t=>t.dLast<1.2);
    if(hot&&now()-c.dealsAt>45000&&!FOCUS.has(sym)){try{onDeals(c,await deals(sym),now());}catch(e){logErr(e);c.dealsAt=now();}}
  }
  async function tick(){
    if(busy||!ready())return;busy=true;
    try{
      const list=coins(),t=now();let best=null,bp=0;scanned=0;
      for(const info of list){const c=CS.get(info.sym);if(c&&c.snaps)scanned++;
        if(FOCUS.has(info.sym))continue;
        const age=c&&c.at?t-c.at:1e9,per=c?period(c,info):60000,p=Math.min(age,6e5)/per;
        if(p>bp){bp=p;best=info;}}
      if(best&&bp>=.9){cs(best.sym).b=best.b;await scanOne(best.sym);}
      const have=new Set(list.map(i=>i.sym));for(const k of CS.keys())if(!have.has(k))CS.delete(k);
    }catch(e){logErr(e);}finally{busy=false;}
  }
  async function focusTick(){
    if(fbusy||!prioReady())return;fbusy=true;fcount++;
    try{
      const t=now();for(const [s,x] of FOCUS)if(x<t)FOCUS.delete(s);
      for(const sym of [...FOCUS.keys()].slice(-2)){
        const c=cs(sym);try{analyse(c,await depth(sym,true),now(),infoOf(sym));if(fcount%2===0)onDeals(c,await deals(sym,true),now());}catch(e){c.err=String(e.message||e).slice(0,80);c.errAt=now();logErr(e);}
      }
    }catch(e){logErr(e);}finally{fbusy=false;}
  }
  function start(){if(started)return;started=true;setInterval(tick,Math.max(250,1000/rate));setInterval(focusTick,1500);setInterval(save,45000);setInterval(saveImb,60000);}

  /* ---- views ---- */
  const infoOf=sym=>coins().find(i=>i.sym===sym);
  function agg(){const t=now(),lim=t-H3,m=new Map();for(let i=events.length-1;i>=0;i--){const e=events[i];if(e.t<lim)break;let a=m.get(e.sym);if(!a){a={sp:0,ic:0,ns:0,ni:0};m.set(e.sym,a);}const w=e.score/100*Math.pow(.5,(t-e.t)/(1.5*HOUR));if(e.k==="spoof"){a.sp+=w;a.ns++;}else{a.ic+=w;a.ni++;}}return m;}
  function universe(){
    const list=coins(),t=now(),A=agg(),Z={sp:0,ic:0,ns:0,ni:0},sc=p=>Math.round(100*(1-Math.exp(-p/1.2)));let n=0;
    const rows=list.map(i=>{const c=CS.get(i.sym);if(c&&c.snaps)n++;
      return{s:i.sym,b:i.b,p:i.p,c:i.chg,v:i.vol,r:i.rsi,sp:sc((A.get(i.sym)||Z).sp),ic:sc((A.get(i.sym)||Z).ic),bp:c&&c.pw?c.pw.adj:null,rb:c&&c.pw?c.pw.raw:null,w:c?c.cur.length:0,a:c&&c.at?Math.round((t-c.at)/1000):null,ns:(A.get(i.sym)||Z).ns,ni:(A.get(i.sym)||Z).ni};});
    const feed=events.slice(-40).reverse().map(e=>({id:e.id,t:e.t,s:e.sym,b:e.b,k:e.k,side:e.side,px:e.px,usd:e.usd,score:e.score}));
    return{at:t,warm:{scanned:n,total:list.length},focus:[...FOCUS.keys()],coins:rows,feed};
  }
  function coinView(sym,live){
    const info=infoOf(sym);if(!info)return null;
    if(live)FOCUS.set(sym,now()+20000);
    const c=cs(sym);c.b=info.b;
    if(!c.snaps){
      if(live&&!c.kick){c.kick=true;scanOne(sym).catch(e=>{logErr(e);}).finally(()=>{c.kick=false;});}   /* first snapshot right now, not at the scheduler's turn */
      return{symbol:sym,base:info.b,price:info.p,warming:true,err:c.err||null,at:now()};}
    const t=now(),mid=c.mid,wall=[...c.walls.values()].filter(w=>w.last>=c.at-1).map(w=>{const e=[...c.ep.entries()].find(([k])=>k.startsWith(w.side)&&Math.abs(+k.slice(3)-w.px)/w.px<.0003);
      const sp=w.sus!=null?w.sus:sus(c,w);
      return{side:w.side,px:w.px,usd:Math.round(w.usd),share:Math.round(w.share*100),dist:r1(Math.abs(w.px-mid)/mid*1000)/10,age:Math.round((c.at-w.first)/1000),n:w.n||null,sus:Math.round(sp*100),flag:e?"ice":sp>=.5?"spoof":""};}).sort((a,b)=>Math.abs(a.px-mid)-Math.abs(b.px-mid));
    /* icebergs that are not (any more) a wall row */
    const ice=[...c.ep.entries()].filter(([,ep])=>c.at-ep.last<10*60000).map(([k,ep])=>({side:k.slice(0,3),px:ep.e?ep.e.px:+k.slice(3),execd:Math.round(ep.E),vis:Math.round(ep.Dmax),now:Math.round(ep.Dnow),refills:ep.refills,slice:ep.slice,score:ep.score,age:Math.round((c.at-ep.first)/1000)}));
    /* depth curve within 3 %: [dist%, cumulative usd] for each side */
    const curve=side=>{const a=[...c.book.values()].filter(x=>x.side===side&&Math.abs(x.px-mid)/mid<=.03).sort((x,y)=>side==="bid"?y.px-x.px:x.px-y.px);let s=0;return a.map(x=>[x.px,Math.round(s+=x.usd)]);};
    /* the nearest plain levels, so a thin or new coin still shows its book */
    const lvls=side=>[...c.book.values()].filter(x=>x.side===side).sort((x,y)=>side==="bid"?y.px-x.px:x.px-y.px).slice(0,8).map(x=>({side,px:x.px,usd:Math.round(x.usd),dist:r1(Math.abs(x.px-mid)/mid*1000)/10}));
    const ghosts=evOf(sym,"spoof",15*60000).map(e=>({id:e.id,t:e.t,side:e.side,px:e.px,usd:e.usd,score:e.score,life:e.life}));
    const hist=Array.from({length:12},(_,i)=>{const a=t-(11-i)*HOUR,b=a+HOUR;let sp=0,ic=0;for(const e of events)if(e.sym===sym&&e.t>=a&&e.t<b){if(e.k==="spoof")sp++;else ic++;}return[sp,ic];});
    return{symbol:sym,base:info.b,price:info.p,mid,spread:c.spread==null?null:+c.spread.toPrecision(2),thin:!!c.thin,err:c.err||null,tier:c.tier?c.tier.n:null,bar:c.bars?{wall:Math.round(c.bars.wall),ice:Math.round(c.bars.ice)}:null,oi:(prof(sym)||{}).oi||null,mcap:(prof(sym)||{}).mcap||null,at:c.at,age:Math.round((t-c.at)/1000),snaps:c.snaps,live:FOCUS.has(sym),size:size(sym),
      power:c.pw,walls:wall,lvls:[...lvls("bid"),...lvls("ask")],ice,ghosts,bids:curve("bid"),asks:curve("ask"),sp:scoreOf(sym,"spoof"),ic:scoreOf(sym,"ice"),hist,
      events:evOf(sym,null,6*HOUR).slice(0,40),rsi:info.rsi,chg:info.chg,vol:info.vol};
  }
  app.get("/api/flow/universe",(_q,res)=>{res.set("Cache-Control","no-store").json(universe());});
  app.get("/api/flow/imb",(req,res)=>{
    const sym=String(req.query.symbol||"").toUpperCase().replace(/[^A-Z0-9]/g,"").slice(0,24),v=imbSeries(sym);
    if(infoOf(sym))FOCUS.set(sym,now()+60000);   /* a chart is showing this coin: read its book every 1.5 s so the record is dense */
    res.set("Cache-Control","no-store").json(v||{end:Math.floor(now()/60000)*60000,step:60000,v:[]});});
  app.get("/api/flow/coin",(req,res)=>{
    const sym=String(req.query.symbol||"").toUpperCase().replace(/[^A-Z0-9]/g,"").slice(0,24);
    const v=coinView(sym,req.query.live!=="0");if(!v)return res.status(404).json({error:"unknown coin"});res.set("Cache-Control","no-store").json(v);});
  return{start,universe,coinView,tick:(sym,p)=>{const c=cs(sym);c.px.push({t:now(),p});if(c.px.length>240)c.px.shift();},scanOne,analyse,onDeals,cs,events:()=>events,scoreOf,focusTick,save,_tick:tick};
}
