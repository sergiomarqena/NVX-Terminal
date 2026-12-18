/* Early Pump Radar (Golden tab). Looks at every coin for the START of a pump: a quiet stretch, then price rising fast
   while the traded volume per minute jumps well above its normal rate. It does not need the coin to be in your alerts.
   It samples price + 24h quote volume every ~30 s (kept in memory, about 65 minutes), so after a server restart it needs
   ~20 minutes to warm up. Hits are saved (radar.json) with what the price did 15 min / 1 h / 4 h later.
   Nothing here touches the screener, alerts or the Buy Zone engine. Decision aid only, not financial advice. */
import fs from "node:fs";
import path from "node:path";

const MIN=60000,H=3600000,KEEP=400,SAMPLE_MS=14000,MAXS=310,WARM_MIN=15;
/* "big coins" preset the radar can skip: majors, large caps, memes everyone knows, stablecoins and wrapped assets */
export const BIG="BTC ETH BNB SOL XRP ADA DOGE TRX TON AVAX LINK DOT POL MATIC LTC BCH SHIB PEPE XLM ATOM UNI NEAR ETC FIL APT ARB OP HBAR ICP INJ SUI AAVE ALGO VET XMR CRO TAO RENDER RNDR FET WIF BONK FLOKI TIA SEI IMX GRT MKR LDO STX THETA FTM S RUNE EGLD XTZ EOS KAS TRUMP WLD JUP ENA PENDLE ONDO PYTH JTO STRK XAUT PAXG USDC USDT FDUSD TUSD DAI USDE USD1 USDD WBTC WETH STETH WSTETH CBBTC".split(" ");
const DEF={enabled:true,telegram:false,movePct:2,volMult:3,minQuoteVolume:300000,maxHourPct:15,cooldownH:6,excludeBig:true,maxMcap:1500000000,excludeList:[],maxPerHour:6,burstOn:true,burstMult:8,burstMovePct:1.5,relOn:true,relMin:1.5,clusterMax:3};
const clamp=(v,a,b,d)=>{v=Number(v);return Number.isFinite(v)?Math.min(b,Math.max(a,v)):d;};
const r1=x=>x==null||!Number.isFinite(x)?null:Math.round(x*10)/10;
const r2=x=>x==null||!Number.isFinite(x)?null:Math.round(x*100)/100;
const sig=x=>{if(!(x>0))return null;const d=x>=100?2:x>=1?4:x>=.01?6:8;return Number(x.toFixed(d));};

export function createRadar({app,coins,calc,alerts,logErr,broadcast=()=>{},daily=null}){
  const DIR=process.env.DATA_DIR||process.env.RAILWAY_VOLUME_MOUNT_PATH||path.join(process.cwd(),"data"),FILE=path.join(DIR,"radar.json");
  let db={settings:{...DEF},events:[]};
  try{const d=JSON.parse(fs.readFileSync(FILE,"utf8"));db={settings:{...DEF,...(d.settings||{})},events:Array.isArray(d.events)?d.events:[]};}catch{}
  const hist=new Map();                                  // symbol -> {t:[],p:[],q:[]}
  /* the sampling history is saved every few minutes (and on shutdown), so a redeploy does not cost 15 minutes of warm-up */
  const HFILE=path.join(DIR,"radar-hist.json");
  try{const d=JSON.parse(fs.readFileSync(HFILE,"utf8"));if(d&&Date.now()-d.savedAt<12*MIN)for(const[k,v]of Object.entries(d.h||{}))if(v&&v.t&&v.t.length&&v.t.length===v.p.length&&v.t.length===v.q.length&&v.t[v.t.length-1]>Date.now()-12*MIN)hist.set(k,v);}catch{}
  function flushHist(sync){
    try{const h={},s=db.settings,map=coins();
      for(const[k,v]of hist){const c=map.get(k);if(!c||(c.quoteVolume||0)<s.minQuoteVolume||v.t.length<4)continue;const t=[],p=[],q=[];for(let i=v.t.length%2?0:1;i<v.t.length;i+=2){t.push(v.t[i]);p.push(v.p[i]);q.push(Math.round(v.q[i]));}h[k]={t,p,q};}
      fs.mkdirSync(DIR,{recursive:true});fs.writeFileSync(HFILE+".tmp",JSON.stringify({savedAt:Date.now(),h}));fs.renameSync(HFILE+".tmp",HFILE);}catch(e){if(!sync)logErr(e);}
  }
  setInterval(()=>flushHist(false),4*MIN).unref?.();
  let saveT=null,view={items:[],at:0},firstAt=0,sent=[],heldMkt=new Map();
  const bigSet=new Set(BIG);
  /* "big coin" = market cap above the limit (circulating supply x live price). Coins whose market cap is unknown fall back to the fixed big-coin list. */
  const isBig=(c,s=db.settings)=>{const b=String(c.base||"").toUpperCase();return c.mcap>0?c.mcap>s.maxMcap:bigSet.has(b);};
  const skipped=(c,s)=>{const b=String(c.base||"").toUpperCase();return (s.excludeBig&&isBig(c,s))||(s.excludeList||[]).includes(b);};
  const S=()=>db.settings;
  const save=()=>{clearTimeout(saveT);saveT=setTimeout(()=>{try{fs.mkdirSync(DIR,{recursive:true});fs.writeFileSync(FILE+".tmp",JSON.stringify(db));fs.renameSync(FILE+".tmp",FILE);}catch(e){logErr(e);}},500);};

  /* value at (or just after) `ms` ago; null when we do not have history that far back */
  const at=(h,key,ago,now)=>{const target=now-ago;for(let i=0;i<h.t.length;i++)if(h.t[i]>=target)return h.t[0]>target+SAMPLE_MS*2?null:h[key][i];return null;};

  /* the numbers behind a hit (also used by the "why wasn't this coin caught?" checker); fails with a plain reason */
  function measure(c,h,now){
    const n=h?h.t.length:0;if(n<4)return{why:"not enough samples yet"};
    const age=(now-h.t[0])/MIN;if(age<WARM_MIN)return{why:"radar is still warming up ("+Math.floor(age)+" of "+WARM_MIN+" min of history)"};
    const p=c.price,p5=at(h,"p",5*MIN,now),p10=at(h,"p",10*MIN,now);if(!(p>0)||!(p5>0)||!(p10>0))return{why:"no price 5 / 10 minutes ago"};
    const move=(p/p10-1)*100,move5=(p/p5-1)*100;
    /* the quiet stretch before the move (35 -> 10 min ago, or as far back as we have) */
    let hi=0,lo=Infinity;for(let i=0;i<n;i++){const a=now-h.t[i];if(a>=10*MIN&&a<=35*MIN){hi=Math.max(hi,h.p[i]);lo=Math.min(lo,h.p[i]);}}
    const range=hi>0?(hi/lo-1)*100:null;
    const p60=(now-h.t[0]>62*MIN?at(h,"p",60*MIN,now):null)??h.p[0],hour=(p/p60-1)*100;
    /* volume per minute: last 5 min against the stretch before it */
    const q=c.quoteVolume||0,q5=at(h,"q",5*MIN,now),long=now-h.t[0]>37*MIN,q35=(long?at(h,"q",35*MIN,now):null)??h.q[0];
    let surge=null;
    if(q5>=0){const baseMin=((long?35*MIN:now-h.t[0])-5*MIN)/MIN;if(baseMin>=10){const recent=Math.max(0,(q-q5)/5),base=Math.max(0,(q5-q35)/baseMin,q/1440*.3);if(base>0)surge=recent/base;}}
    return{move,move5,range,hour,surge,rising:p>p5,r15:calc(c,"15m"),p5};
  }
  /* what the whole market did over the same minutes: the median 5 / 10 min move of every scanned coin. A coin that only rises because everything rises is not an early pump of its own. */
  let mkt={m10:0,m5:0,n:0};
  function marketMove(map,now){
    const a=[],b=[];
    for(const c of map.values()){const h=hist.get(c.symbol);if(!h||h.t.length<6||!(c.price>0)||(c.quoteVolume||0)<S().minQuoteVolume)continue;const p10=at(h,"p",10*MIN,now),p5=at(h,"p",5*MIN,now);if(p10>0)a.push((c.price/p10-1)*100);if(p5>0)b.push((c.price/p5-1)*100);}
    const med=v=>{if(v.length<20)return 0;v.sort((x,y)=>x-y);return v[v.length>>1];};
    mkt={m10:med(a),m5:med(b),n:a.length};
  }
  function detect(c,h,now){
    const s=S(),m=measure(c,h,now);if(m.why)return null;
    if(!m.rising||m.range==null||m.range>5||m.hour>s.maxHourPct||m.surge==null)return null;
    if(m.r15!=null&&m.r15>78)return null;
    let kind=null;
    if(m.move>=s.movePct&&m.surge>=s.volMult)kind="move";
    else if(s.burstOn&&m.move5>=s.burstMovePct&&m.surge>=s.burstMult)kind="burst";   // a huge volume candle out of a dead-quiet base, even before +2% in 10 min
    if(!kind)return null;
    const mv=kind==="burst"?m.move5:m.move,rel=mv-(kind==="burst"?mkt.m5:mkt.m10);
    if(s.relOn&&rel<s.relMin){heldMkt.set(c.symbol,now);return null;}                      // moves with the market, not on its own
    return{kind,move:mv,rel,mkt:kind==="burst"?mkt.m5:mkt.m10,surge:m.surge,hour:m.hour,r15:m.r15,p5:m.p5};
  }
  /* why a coin did / did not get flagged: every gate with its value */
  function explain(c){
    const s=S(),now=Date.now(),b=String(c.base||"").toUpperCase(),gates=[];
    const add=(ok,name,detail)=>gates.push({ok,name,detail});
    add(s.enabled,"Radar switched on",s.enabled?"yes":"the radar is off in its settings");
    const big=s.excludeBig&&isBig(c,s);add(!big,"Not a big coin",big?("skipped: market cap "+(c.mcap>0?"$"+Math.round(c.mcap/1e6)+"M":"unknown (fixed big-coin list)")+" is above your limit of $"+Math.round(s.maxMcap/1e6)+"M"):"market cap "+(c.mcap>0?"$"+Math.round(c.mcap/1e6)+"M":"unknown")+", under the limit");
    const ex=(s.excludeList||[]).includes(b);add(!ex,"Not on your exclude list",ex?"it is on the list":"no");
    add((c.quoteVolume||0)>=s.minQuoteVolume,"24h volume above the minimum","$"+Math.round((c.quoteVolume||0)/1000)+"K vs minimum $"+Math.round(s.minQuoteVolume/1000)+"K");
    let fo=false;try{fo=!!alerts.settings().futuresOnly;}catch{}
    add(!(fo&&!c.hasFutures),"Passes the Futures only switch",fo?(c.hasFutures?"Futures only is ON and this coin has futures":"Futures only is ON and this coin has NO futures contract"):"Futures only is off");
    const m=measure(c,hist.get(c.symbol),now);
    if(m.why){add(false,"Enough history",m.why);}
    else{
      add(m.range!=null&&m.range<=5,"Quiet before the move (range 35 to 10 min ago at most 5%)",m.range==null?"no history in that window":m.range.toFixed(1)+"%");
      add(m.rising,"Price rising over the last 5 min",m.move5.toFixed(2)+"% in 5 min");
      add(m.move>=s.movePct,"Move over 10 min at least "+s.movePct+"%",m.move.toFixed(2)+"%");
      add(m.surge!=null&&m.surge>=s.volMult,"Volume per minute at least "+s.volMult+"× normal",m.surge==null?"unknown":m.surge.toFixed(1)+"×");
      if(s.burstOn)add(m.move5>=s.burstMovePct&&m.surge!=null&&m.surge>=s.burstMult,"Or: burst (+"+s.burstMovePct+"% in 5 min with volume "+s.burstMult+"× normal)",m.move5.toFixed(2)+"% / "+(m.surge==null?"?":m.surge.toFixed(1)+"×"));
      add(m.hour<=s.maxHourPct,"Not already up more than "+s.maxHourPct+"% in the last hour",m.hour.toFixed(1)+"%");
      add(!(m.r15!=null&&m.r15>78),"RSI 15m not already above 78",m.r15==null?"n/a":m.r15.toFixed(0));
    }
    const ev=db.events.filter(e=>e.symbol===c.symbol).slice(-3).map(e=>({at:e.at,price:e.price,move:e.move,kind:e.kind||"move"}));
    return{gates,hits:ev};
  }

  function evaluate(){
    if(!S().enabled)return;
    const map=coins(),now=Date.now(),s=S();let dirty=false;if(!firstAt)firstAt=now;
    let futOnly=false;try{futOnly=!!alerts.settings().futuresOnly;}catch{}
    marketMove(map,now);for(const[k,t]of heldMkt)if(now-t>=24*H)heldMkt.delete(k);
    for(const c of map.values()){
      if(!(c.price>0)||skipped(c,s))continue;
      let h=hist.get(c.symbol);if(!h){h={t:[],p:[],q:[]};hist.set(c.symbol,h);}
      if(h.t.length&&now-h.t[h.t.length-1]<SAMPLE_MS)continue;                       // one sample per ~30 s
      h.t.push(now);h.p.push(c.price);h.q.push(c.quoteVolume||0);
      if(h.t.length>MAXS){h.t.shift();h.p.shift();h.q.shift();}
      if((c.quoteVolume||0)<s.minQuoteVolume||(futOnly&&!c.hasFutures))continue;
      if(daily&&!daily.allows(c.symbol,"radar"))continue;                              // Daily Base gate: only coins that sit in / just left a daily base
      const d=detect(c,h,now);if(!d)continue;
      if(db.events.some(e=>e.symbol===c.symbol&&now-e.at<s.cooldownH*H))continue;
      if(s.clusterMax>0&&db.events.filter(e=>now-e.at<3*MIN).length>=s.clusterMax){heldMkt.set(c.symbol,now);continue;}   // a burst of hits in the same minutes is one market move, not several pumps
      const ev={id:c.symbol+"|"+now,symbol:c.symbol,base:c.base,name:c.mcapName||null,at:now,kind:d.kind,price:c.price,move:r2(d.move),surge:r1(d.surge),rel:r1(d.rel),mkt:r1(d.mkt),hour:r1(d.hour),r15:r1(d.r15),qv:Math.round(c.quoteVolume||0),peak:0};
      db.events.push(ev);dirty=true;notify(ev);
      try{broadcast("radar",{id:ev.id,symbol:ev.symbol,base:ev.base,move:ev.move,surge:ev.surge});}catch{}
    }
    /* drop history of coins that vanished */
    if(hist.size>map.size+50)for(const k of hist.keys())if(!map.has(k))hist.delete(k);
    /* outcomes */
    for(const e of db.events){
      const c=map.get(e.symbol);if(!c||!(c.price>0))continue;
      const age=now-e.at,pc=(c.price/e.price-1)*100;
      if(age<=4*H&&pc>e.peak){e.peak=r2(pc);dirty=true;}
      for(const[k,ms]of[["o15",15*MIN],["o1h",H],["o4h",4*H]])if(age>=ms&&e[k]==null){e[k]=r2(pc);dirty=true;}
    }
    if(db.events.length>KEEP){db.events=db.events.slice(-KEEP);dirty=true;}
    /* what the page shows: the last 60 hits, newest first, with the live price */
    view={at:now,items:db.events.slice(-60).reverse().map(e=>{const c=map.get(e.symbol);return{...e,price:sig(e.price),now:c?sig(c.price):null,since:c&&c.price>0?r2((c.price/e.price-1)*100):null,quoteVolume:c?c.quoteVolume||0:e.qv};})};
    if(dirty)save();
  }

  function notify(e){
    if(!S().telegram)return;
    const cap=S().maxPerHour,now=Date.now();sent=sent.filter(t=>now-t<H);
    if(cap>0&&sent.length>=cap){e.muted=true;return;}                                  // hourly Telegram cap reached: still listed on the page, no message
    sent.push(now);
    const f=x=>{const v=sig(x);return v==null?"—":String(v);};
    const lines=[(e.kind==="burst"?"⚡ VOLUME BURST · ":"🛰 EARLY PUMP · ")+e.base,"+"+e.move.toFixed(1)+"% in "+(e.kind==="burst"?"5":"10")+" min · volume "+e.surge.toFixed(1)+"× its normal rate","Price "+f(e.price)+" · up "+e.hour.toFixed(1)+"% in the last hour"+(e.r15!=null?" · RSI 15m "+e.r15.toFixed(0):""),
      "Early flag only: it may still fade. Check the chart, use a stop. Not financial advice."];
    alerts.sendTelegram(lines.join("\n"),"radar").catch(x=>logErr(x));
  }

  function stats(){
    const ev=db.events,agg=k=>{const v=ev.map(e=>e[k]).filter(x=>x!=null);return{n:v.length,win:v.length?Math.round(v.filter(x=>x>0).length/v.length*100):null,avg:v.length?r2(v.reduce((a,b)=>a+b,0)/v.length):null};};
    const pk=ev.filter(e=>e.o4h!=null).map(e=>e.peak);
    const agg2=(f,k)=>{const v=ev.filter(f).map(e=>e[k]).filter(x=>x!=null);return{n:v.length,win:v.length?Math.round(v.filter(x=>x>0).length/v.length*100):null,avg:v.length?r2(v.reduce((a,b)=>a+b,0)/v.length):null};};
    /* hits grouped by how much the coin beat the market when it fired (older hits have no value: shown separately) */
    const own=e=>e.rel!=null&&e.rel>=3,mk=e=>e.rel!=null&&e.rel<3,old=e=>e.rel==null;
    return{total:ev.length,o15:agg("o15"),o1h:agg("o1h"),o4h:agg("o4h"),peak:pk.length?r2(pk.reduce((a,b)=>a+b,0)/pk.length):null,
      split:{own:{o1h:agg2(own,"o1h"),o4h:agg2(own,"o4h")},mkt:{o1h:agg2(mk,"o1h"),o4h:agg2(mk,"o4h")},old:{o1h:agg2(old,"o1h"),o4h:agg2(old,"o4h")}},heldByMarket:heldMkt.size,market:{m10:r2(mkt.m10),n:mkt.n}};
  }
  const warm=()=>{let best=0;for(const h of hist.values())if(h.t.length)best=Math.max(best,(Date.now()-h.t[0])/MIN);return Math.min(WARM_MIN,Math.floor(best));};

  app.get("/api/radar",(_q,res)=>res.json({settings:S(),bigList:BIG,...view,stats:stats(),warm:warm(),warmNeed:WARM_MIN,now:Date.now()}));
  app.put("/api/radar/settings",alerts.auth,(req,res)=>{
    const b=req.body||{},s=S();
    if("enabled" in b)s.enabled=!!b.enabled;if("telegram" in b)s.telegram=!!b.telegram;
    s.movePct=clamp(b.movePct??s.movePct,.5,20,DEF.movePct);s.volMult=clamp(b.volMult??s.volMult,1.5,30,DEF.volMult);
    s.minQuoteVolume=clamp(b.minQuoteVolume??s.minQuoteVolume,0,5e7,DEF.minQuoteVolume);s.maxHourPct=clamp(b.maxHourPct??s.maxHourPct,3,100,DEF.maxHourPct);
    s.cooldownH=clamp(b.cooldownH??s.cooldownH,.5,48,DEF.cooldownH);
    if("excludeBig" in b)s.excludeBig=!!b.excludeBig;
    s.maxMcap=clamp(b.maxMcap??s.maxMcap,1e7,1e12,DEF.maxMcap);
    if("burstOn" in b)s.burstOn=!!b.burstOn;s.burstMult=clamp(b.burstMult??s.burstMult,2,50,DEF.burstMult);s.burstMovePct=clamp(b.burstMovePct??s.burstMovePct,.5,10,DEF.burstMovePct);
    if("excludeList" in b){const raw=Array.isArray(b.excludeList)?b.excludeList:String(b.excludeList||"").split(/[\s,;]+/);s.excludeList=[...new Set(raw.map(x=>String(x).toUpperCase().replace(/USDT$/,"").replace(/[^A-Z0-9]/g,"")).filter(Boolean))].slice(0,200);}
    if("relOn" in b)s.relOn=!!b.relOn;s.relMin=clamp(b.relMin??s.relMin,0,20,DEF.relMin);s.clusterMax=Math.round(clamp(b.clusterMax??s.clusterMax,0,20,DEF.clusterMax));
    s.maxPerHour=Math.round(clamp(b.maxPerHour??s.maxPerHour,0,60,DEF.maxPerHour));
    save();res.json({ok:true,settings:s});});
  app.post("/api/radar/settings/reset",alerts.auth,(_q,res)=>{db.settings={...DEF};save();res.json({ok:true,settings:db.settings});});
  app.delete("/api/radar/log",alerts.auth,(_q,res)=>{db.events=[];view={items:[],at:Date.now()};save();res.json({ok:true});});

  return{purge:ex=>{const n0=db.events.length;db.events=db.events.filter(e=>!ex(e.symbol));for(const k of [...hist.keys()])if(ex(k))hist.delete(k);if(db.events.length!==n0)save();return n0-db.events.length;},evaluate,explain,flush:()=>flushHist(true),settings:S,isBig,skipped:c=>skipped(c,db.settings),measureOf:c=>measure(c,hist.get(c.symbol),Date.now()),symbols:()=>view.items.slice(0,20).map(e=>e.symbol)};
}
