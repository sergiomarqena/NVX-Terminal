/* DEPTH v3 engine ("pulse"). Everything here is built from data the screener already holds, so it adds no MEXC requests:
   - every ~15 s it samples price + 24h quote volume of every coin (kept ~65 min, saved every few minutes so a redeploy does not lose it)
   - LIVE PUMP events: price up fast while the volume per minute jumps well above that coin's normal rate
   - FADING probability: several confirmations that a coin's volume is slowly dying (volume rate, lower highs, momentum rolling over)
   - a per-coin report for the click window (alerts, 6 h volume, 12 h cumulative delta) from ONE 15m candle request, cached
   All numbers are evidence from public data, not certainty. */
import fs from "node:fs";
import path from "node:path";

const MIN=60000,HOUR=3600000,SAMPLE=15000,MAXS=260,KEEP_EV=120;
const r1=x=>x==null||!Number.isFinite(x)?null:Math.round(x*10)/10;
const r2=x=>x==null||!Number.isFinite(x)?null:Math.round(x*100)/100;
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
export const RS_TFS=["5m","15m","1h","4h","12h","1d"];

export function createPulse({app,coins,calc,rows,alerts,logErr,dataDir,power=()=>null,touch=()=>{}}){
  const FILE=path.join(dataDir,"pulse.json");
  const hist=new Map();                 // symbol -> {t:[],p:[],q:[]}
  let events=[];                        // live pump events, oldest first
  const M=new Map();                    // symbol -> latest metrics {fd,why,dd,surge,mv5,mv10}
  let mkt={m10:0,m5:0},lastEval=0,uniCache=null,uniAt=0,saveAt=0;
  try{const d=JSON.parse(fs.readFileSync(FILE,"utf8"));
    if(d&&Date.now()-d.savedAt<12*MIN)for(const[k,v]of Object.entries(d.h||{}))if(v&&v.t&&v.t.length&&v.t.length===v.p.length&&v.t.length===v.q.length)hist.set(k,v);
    if(d&&Array.isArray(d.events))events=d.events.filter(e=>Date.now()-e.t<6*HOUR);}catch{}
  function flush(){
    try{const h={},map=coins();
      for(const[k,v]of hist){const c=map.get(k);if(!c||(c.quoteVolume||0)<2e5||v.t.length<6)continue;const t=[],p=[],q=[];
        for(let i=v.t.length%2?0:1;i<v.t.length;i+=2){t.push(v.t[i]);p.push(v.p[i]);q.push(Math.round(v.q[i]));}h[k]={t,p,q};}
      fs.mkdirSync(dataDir,{recursive:true});fs.writeFileSync(FILE+".tmp",JSON.stringify({savedAt:Date.now(),h,events}));fs.renameSync(FILE+".tmp",FILE);}
    catch(e){logErr(e);}
  }

  /* value at (or just after) `ago` ms back; null when the history does not reach that far */
  const at=(h,key,ago,now)=>{const target=now-ago;if(h.t[0]>target+SAMPLE*2)return null;for(let i=0;i<h.t.length;i++)if(h.t[i]>=target)return h[key][i];return null;};
  /* quote volume traded per minute between `from` and `to` ms ago; null when unknown or when the rolling 24h figure went down (old volume dropped out) */
  const rate=(h,from,to,now)=>{const a=at(h,"q",from,now),b=to===0?h.q[h.q.length-1]:at(h,"q",to,now);if(a==null||b==null)return null;const d=b-a;return d<0?null:d/((from-to)/MIN);};

  function marketMove(map,now){
    const a=[],b=[];
    for(const c of map.values()){const h=hist.get(c.symbol);if(!h||h.t.length<6||!(c.price>0)||(c.quoteVolume||0)<3e5)continue;const p10=at(h,"p",10*MIN,now),p5=at(h,"p",5*MIN,now);if(p10>0)a.push((c.price/p10-1)*100);if(p5>0)b.push((c.price/p5-1)*100);}
    const med=v=>{if(v.length<20)return 0;v.sort((x,y)=>x-y);return v[v.length>>1];};
    mkt={m10:med(a),m5:med(b)};
  }

  /* ---------- fading probability: separate confirmations, each with its own plain-words reason ---------- */
  function fade(c,h,now){
    const why=[];let pts=0,conf=0;const add=(p,t)=>{pts+=p;conf++;why.push(t);};
    const q=c.quoteVolume||0;
    let dead=false,hasVol=false;
    /* volume per candle from the candles the screener already holds (completed candles only; the last one is still forming) */
    const done=tf=>{const f=c.frames&&c.frames[tf];return f&&f.vols&&f.vols.length>=24?f.vols.slice(0,-1):null;};
    const mean=a=>a.length?a.reduce((x,y)=>x+y,0)/a.length:0;
    const v15=done("15m"),v5=done("5m");
    if(v15){hasVol=true;
      const day0=mean(v15.slice(-96)),heated=(day0>0&&Math.max(...v15.slice(-12))>=1.8*day0)||(c.change24h||0)>=8;   /* a calm coin whose volume merely wobbles is not "fading": its volume points count half */
      const addv=(p,t)=>add(heated?p:Math.round(p*.5),t);
      const day=mean(v15.slice(-96)),l3=mean(v15.slice(-3)),p6=mean(v15.slice(-9,-3)),l6=mean(v15.slice(-6)),p12=mean(v15.slice(-18,-6));
      if(p6>0){const x=l3/p6;if(x<.6)addv(x<.35?24:18,"volume of the last 45 min is "+Math.round(x*100)+"% of the 90 min before it");}
      if(p12>0){const x=l6/p12;if(x<.7)addv(14,"the last 90 min traded "+Math.round(x*100)+"% of the 3 h before");}
      if(day>0){const x=l3/day;if(x<.5&&conf>0)addv(10,"volume is only "+Math.round(x*100)+"% of this coin's own 24h average");
        if(mean(v15.slice(-6))<day*.06&&v15.length>=48)dead=true;}}
    if(v5){const l3=mean(v5.slice(-3)),p9=mean(v5.slice(-12,-3));if(p9>0&&l3/p9<.5&&conf>0)add(8,"the last 15 min traded "+Math.round(l3/p9*100)+"% of the hour before");}
    if(q<5e4)dead=true;
    const f=c.frames&&c.frames["15m"],cl=f&&f.closes&&f.closes.length>=14?f.closes.slice(-13):null,p=c.price;
    if(cl&&p>0){
      let hiI=0;for(let i=0;i<cl.length;i++)if(cl[i]>=cl[hiI])hiI=i;const hi=cl[hiI];let lo=Infinity;for(let i=0;i<=hiI;i++)lo=Math.min(lo,cl[i]);
      const run=lo>0?(hi/lo-1)*100:0,off=(1-p/hi)*100;
      if(hiI>0&&run>=4&&off>=1.5)add(12+Math.min(6,off-1.5),"price is "+off.toFixed(1)+"% under its 3h high after a +"+run.toFixed(0)+"% run");
      const a=Math.max(...cl.slice(-4)),b=Math.max(...cl.slice(-8,-4));if(hiI<cl.length-4&&a<b*.998&&run>=2)add(10,"lower highs on the 15m closes");
      if(p<cl[cl.length-5]*.997&&(c.change24h||0)>=8)add(8,"price is down over the last hour while still +"+(c.change24h||0).toFixed(0)+"% on the day");
    }
    const r5=calc(c,"5m"),r15=calc(c,"15m"),r1h=calc(c,"1h");
    if(r15!=null&&r1h!=null&&r15<=48&&r1h>=55)add(12,"RSI 15m "+Math.round(r15)+" rolled under 50 while 1h is still "+Math.round(r1h));
    if(r5!=null&&r5<=40&&r15!=null&&r15<=50)add(6,"RSI 5m "+Math.round(r5)+": short-term momentum is gone");
    if(conf>=2&&(c.change24h||0)>=12){pts+=6;why.push("already +"+(c.change24h).toFixed(0)+"% in 24h, so there is more to give back");}
    let score=Math.min(100,Math.round(pts));if(conf<2)score=Math.min(score,30);
    const ok=!!cl||hasVol;
    return{fd:ok?score:null,why,conf,dead};
  }

  /* ---------- live pump: price rising fast AND volume per minute far above that coin's normal ---------- */
  function pump(c,h,now){
    if(!h||h.t.length<8)return null;
    const span=(now-h.t[0])/MIN;if(span<12)return null;
    const p=c.price,p5=at(h,"p",5*MIN,now),p10=at(h,"p",10*MIN,now);if(!(p>0)||!(p5>0)||!(p10>0))return null;
    const mv5=(p/p5-1)*100,mv10=(p/p10-1)*100,q=c.quoteVolume||0;
    const recent=rate(h,5*MIN,0,now);let base=null;
    const long=span>=36,r35=long?rate(h,35*MIN,5*MIN,now):null;
    base=Math.max(r35!=null?r35:0,q/1440*.3);
    const surge=recent!=null&&base>0?recent/base:null;
    return{mv5,mv10,surge,rising:p>p5};
  }

  function evaluate(){
    const map=coins(),now=Date.now();lastEval=now;
    marketMove(map,now);
    for(const c of map.values()){
      if(!(c.price>0))continue;
      let h=hist.get(c.symbol);if(!h){h={t:[],p:[],q:[]};hist.set(c.symbol,h);}
      if(!h.t.length||now-h.t[h.t.length-1]>=SAMPLE-1500){h.t.push(now);h.p.push(c.price);h.q.push(c.quoteVolume||0);if(h.t.length>MAXS){h.t.shift();h.p.shift();h.q.shift();}}
      const f=fade(c,h,now),pm=pump(c,h,now);
      M.set(c.symbol,{fd:f.fd,why:f.why,conf:f.conf,dd:f.dead,surge:pm?pm.surge:null,mv5:pm?pm.mv5:null,mv10:pm?pm.mv10:null});
      if(pm&&pm.rising&&pm.surge!=null&&(c.quoteVolume||0)>=1.5e5&&(pm.mv10>=1.6||pm.mv5>=.9)&&pm.surge>=2.2){
        const rel=Math.max(pm.mv10-mkt.m10,pm.mv5-mkt.m5);
        if(rel>=.8&&!events.some(e=>e.s===c.symbol&&now-e.t<25*MIN)){
          events.push({id:c.symbol+"|"+now,t:now,s:c.symbol,b:c.base,mv:r2(pm.mv10>=pm.mv5?pm.mv10:pm.mv5),w:pm.mv10>=pm.mv5?10:5,sg:r1(pm.surge),p:c.price,rel:r1(rel)});
          if(events.length>KEEP_EV)events.shift();
        }}
    }
    if(hist.size>map.size+50)for(const k of hist.keys())if(!map.has(k)){hist.delete(k);M.delete(k);}
    events=events.filter(e=>now-e.t<6*HOUR);
    if(now-saveAt>5*MIN){saveAt=now;flush();}
  }

  /* ---------- views ---------- */
  const goldMap=()=>{const m=new Map();try{for(const g of alerts.golden())m.set(g.symbol,g);}catch{}return m;};
  const histMin=()=>{let b=0;const now=Date.now();for(const h of hist.values())if(h.t.length)b=Math.max(b,(now-h.t[0])/MIN);return Math.round(b);};
  const ranked=()=>{
    const map=coins(),G=goldMap(),now=Date.now(),act=new Map();
    for(const e of events)if(now-e.t<30*MIN)act.set(e.s,e);
    const out=[];
    for(const c of map.values()){
      if(!(c.price>0))continue;const m=M.get(c.symbol)||{},g=G.get(c.symbol),pe=act.get(c.symbol);
      let sc=(c.quoteVolume||0)/1e9;
      if(pe)sc=3000+(m.surge||pe.sg||0);else if(g)sc=2000+(g.lastAt||g.addedAt)/1e13;else if(m.fd!=null&&m.fd>=35)sc=1000+m.fd;
      out.push({c,m,g,pe,sc});
    }
    out.sort((a,b)=>b.sc-a.sc);return out;
  };
  const watchSet=()=>{const s=new Set();for(const r of ranked().slice(0,60))s.add(r.c.symbol);return s;};
  function universe(q){
    touch();
    const now=Date.now();if(!q&&uniCache&&now-uniAt<3000)return uniCache;
    const map=coins(),G=goldMap();let R=ranked();
    /* a search shows the matching coins (any coin, not only the top ranked ones) */
    const qs=String(q||"").toUpperCase().replace(/[^A-Z0-9]/g,"").slice(0,12);
    const R0=R;if(qs)R=R.filter(r=>String(r.c.base||"").toUpperCase().includes(qs)).sort((a,b)=>(b.c.quoteVolume||0)-(a.c.quoteVolume||0));
    const all=[];for(const c of map.values())if(c.price>0)all.push([c.symbol,c.base,r2(c.change24h||0),Math.round(c.quoteVolume||0),c.price]);
    const top=R.slice(0,60).map(({c,m,g,pe})=>({s:c.symbol,b:c.base,p:c.price,c:r2(c.change24h||0),v:Math.round(c.quoteVolume||0),
      rs:RS_TFS.map(tf=>{const x=calc(c,tf);return x==null?null:r1(x);}),fd:m.fd==null?null:m.fd,dd:!!m.dd,bp:power(c.symbol),
      pm:pe?{mv:pe.mv,sg:pe.sg,t:pe.t}:null,ga:g?[g.addedAt,g.lastAt||g.addedAt,g.count||1,g.price,g.hi||g.price]:null}));
    /* golden-list coins that are not in the top rows still need a colour in the galaxy */
    const gl=[];for(const [s,g] of G){const c=map.get(s);if(!c||!(c.price>0))continue;gl.push([s,g.addedAt,g.lastAt||g.addedAt,g.count||1,g.price,g.hi||g.price]);}
    const fading=[...M.values()].filter(m=>m.fd!=null&&m.fd>=55).length;
    const out={at:now,n:all.length,all,rows:top,gl,
      feed:events.slice(-40).reverse().map(e=>{const c=map.get(e.s);return{id:e.id,t:e.t,s:e.s,b:e.b,mv:e.mv,w:e.w,sg:e.sg,now:c&&c.price>0&&e.p>0?r2((c.price/e.p-1)*100):null};}),
      stats:{pumping:R0.filter(r=>r.pe).length,fading,golden:G.size},warm:{min:histMin(),need:30}};
    if(!qs){uniCache=out;uniAt=now;}return out;
  }

  /* one 15m candle request per coin per minute at most: 6 h volume + 12 h cumulative delta */
  const repCache=new Map();
  async function report(sym){
    const map=coins(),c=map.get(sym);if(!c)return null;
    const hit=repCache.get(sym);let rep=hit&&Date.now()-hit.at<60000?hit.v:null;
    if(!rep){
      const k=await rows(sym,"15m",52,undefined,true),use=k.slice(-48);
      const amt=r=>r[7]>0?r[7]:r[5]*r[4];
      const hrs=[];for(let i=0;i<12;i++){const seg=use.slice(i*4,i*4+4);hrs.push(Math.round(seg.reduce((a,r)=>a+amt(r),0)));}
      const v6=hrs.slice(6),p6=hrs.slice(0,6),t6=v6.reduce((a,b)=>a+b,0),tp6=p6.reduce((a,b)=>a+b,0);
      let cum=0;const del=use.map(r=>{const rg=r[2]-r[3],d=rg>0?amt(r)*((r[4]-r[3])-(r[2]-r[4]))/rg:0;cum+=d;return Math.round(cum);});
      const buy=del.length?del[del.length-1]:0;
      rep={n:use.length,vol:{hours:v6,total:t6,prev:tp6,ratio:tp6>0?r2(t6/tp6):null,peak:v6.length?v6.indexOf(Math.max(...v6)):null},delta:{series:del,total:buy,first:del[0]||0}};
      repCache.set(sym,{at:Date.now(),v:rep});if(repCache.size>60)repCache.delete(repCache.keys().next().value);
    }
    const m=M.get(sym)||{};
    return{symbol:sym,base:c.base,price:c.price,chg:r2(c.change24h||0),rsi:calc(c,"4h"),v24:Math.round(c.quoteVolume||0),fd:m.fd==null?null:m.fd,why:m.why||[],dead:!!m.dd,
      pump:events.filter(e=>e.s===sym).slice(-3).reverse(),...rep,at:Date.now()};
  }

  app.get("/api/pulse/universe",(req,res)=>{res.set("Cache-Control","no-store").json(universe(req.query.q));});
  app.get("/api/pulse/coin",async(req,res)=>{
    const sym=String(req.query.symbol||"").toUpperCase().replace(/[^A-Z0-9]/g,"").slice(0,24);
    try{touch();const v=await report(sym);if(!v)return res.status(404).json({error:"unknown coin"});res.set("Cache-Control","no-store").json(v);}
    catch(e){logErr(e);res.status(502).json({error:String(e.message||e).slice(0,120)});}
  });
  return{evaluate,flush,watchSet,universe,report,metrics:s=>M.get(s)||null,_hist:hist,_events:()=>events,_mkt:()=>mkt};
}
