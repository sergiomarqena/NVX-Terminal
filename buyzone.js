/* Golden "Buy Zone" engine. Reads the Golden Watchlist (coins your alerts fired on) and, for each coin, works out
   whether it is still pumping (EXTENDED), pulling back into a sensible entry area (BEST BUY ZONE), just worth
   watching, or broken (AVOID), with a 0-100 score, an entry zone, a stop and a target. It also records what each
   coin did 1h / 4h / 24h after the alert and after reaching the zone, so you can see which alerts actually worked.
   It only READS the watchlist and the market data: nothing here can change alerts, rules or the screener.
   State lives in DATA_DIR/buyzone.json. It is a decision aid, not financial advice. */
import fs from "node:fs";
import path from "node:path";

const H=3600000,KEEP=1500;
const DEF={enabled:true,threshold:70,extendedPct:8,avoidPct:3,zoneFrom:30,zoneTo:62,stopBufferPct:1.5,telegram:false,legOn:true,legChasePct:4,btcGuard:true,btcDropPct:1.5};
const clamp=(v,a,b,d)=>{v=Number(v);return Number.isFinite(v)?Math.min(b,Math.max(a,v)):d;};
const r1=x=>x==null||!Number.isFinite(x)?null:Math.round(x*10)/10;
const r2=x=>x==null||!Number.isFinite(x)?null:Math.round(x*100)/100;
const sig=x=>{if(!(x>0))return null;const d=x>=100?2:x>=1?4:x>=.01?6:8;return Number(x.toFixed(d));};

export function createBuyZone({app,coins,calc,rsi,alerts,broadcast,logErr}){
  const DIR=process.env.DATA_DIR||process.env.RAILWAY_VOLUME_MOUNT_PATH||path.join(process.cwd(),"data"),FILE=path.join(DIR,"buyzone.json");
  let db={settings:{...DEF},items:{}};            // items: key -> tracking record (kept for stats even after a coin leaves the watchlist)
  try{const d=JSON.parse(fs.readFileSync(FILE,"utf8"));db={settings:{...DEF,...(d.settings||{})},items:d.items||{}};}catch{}
  let saveT=null,view={items:[],at:0};
  const save=()=>{clearTimeout(saveT);saveT=setTimeout(()=>{try{fs.mkdirSync(DIR,{recursive:true});fs.writeFileSync(FILE+".tmp",JSON.stringify(db));fs.renameSync(FILE+".tmp",FILE);}catch(e){logErr(e);}},500);};
  const S=()=>db.settings;

  /* ---- one coin ---- */
  function metrics(g,c,it){
    const now=c.price,s=S(),hi=Math.max(g.hi||0,now),lo=Math.min(g.lo||Infinity,now);
    if(it.base==null){                                   // pre-pump floor: lowest close of the last 24 bars of the alert's timeframe (taken the first time we see the coin)
      const cl=(c.frames[g.tf||"15m"]||c.frames["15m"]||{}).closes||[];
      const low=cl.length?Math.min(...cl.slice(-24)):g.price;
      it.base=Math.min(low,g.price);
    }
    const base=it.base,range=Math.max(hi-base,0);
    const retr=range>0?(hi-now)/range*100:0,pump=base>0?(hi/base-1)*100:0,ext=g.price>0?(now/g.price-1)*100:0;
    const cl15=(c.frames["15m"]||{}).closes||[],r15=calc(c,"15m"),r15p=cl15.length>16?rsi(cl15.slice(0,-1)):null;
    const r1h=calc(c,"1h"),r4h=calc(c,"4h"),rTf=g.tf?calc(c,g.tf):r15;
    const parts={};
    /* A pullback depth (30) */
    parts.pullback=retr>=s.zoneFrom&&retr<=s.zoneTo?30:(retr>=s.zoneFrom*.6&&retr<s.zoneFrom)||(retr>s.zoneTo&&retr<=s.zoneTo+13)?16:0;
    /* B short timeframe cooled off (20) */
    parts.cooled=r15==null?0:r15>=42&&r15<=62?20:r15>62&&r15<=70?8:r15<42&&r15>=34?8:0;
    /* C higher timeframes still strong (20) */
    parts.trend=(r1h!=null&&r1h>=50?12:r1h!=null&&r1h>=45?6:0)+(r4h!=null&&r4h>=45?8:r4h!=null&&r4h>=40?4:0);
    /* D turning back up (15) */
    parts.turning=r15!=null&&r15p!=null?(r15-r15p>=.5?15:r15-r15p>=-.3?7:0):0;
    /* E holding above the alert price (10) */
    parts.support=now>=g.price*.995?10:now>=g.price*.97?4:0;
    /* F liquidity (5) */
    parts.liquidity=c.quoteVolume>=1e6?5:c.quoteVolume>=2.5e5?3:0;
    const score=Math.round(Object.values(parts).reduce((a,b)=>a+b,0));
    const zHi=hi-range*s.zoneFrom/100,zLo=hi-range*s.zoneTo/100;
    const stop=Math.min(lo,zLo)*(1-s.stopBufferPct/100),t1=hi,t2=hi+range*.618;
    const rr=now>stop&&t1>now?(t1-now)/(now-stop):null;
    /* 2ND LEG: a coin that already pumped, paused for a while (about 8 h of 15m bars), and is now breaking above the pause high
       with RSI rising. Entry area = just above that high (no chasing), stop under the pause low, target = measured move. */
    let leg=null;
    if(s.legOn&&pump>=15&&cl15.length>=40&&r15!=null&&r15p!=null){
      const prior=cl15.slice(-34,-2),pHi=Math.max(...prior),iHi=prior.lastIndexOf(pHi),pLo=Math.min(...prior.slice(iHi)),chase=(now/pHi-1)*100;
      if(iHi<=prior.length-4&&pHi>pLo&&now>pHi*1.002&&chase<=s.legChasePct&&r15>=55&&r15<=76&&r15>r15p&&r1h!=null&&r1h>=55&&r4h!=null&&r4h>=50&&now>=g.price){
        const mv=pHi-pLo;leg={zone:[pHi,pHi*(1+s.legChasePct/100)],stop:pLo*(1-s.stopBufferPct/100),t1:now+mv,t2:now+mv*1.618,chase,pause:(pHi/pLo-1)*100};
      }
    }
    /* a fired 2nd Leg stays on the board for 3 h while price keeps holding the breakout area, so it does not flicker away on the next candle */
    if(!leg&&s.legOn&&it.legAt&&it.legHi&&Date.now()-it.legAt<3*H&&now>=it.legHi*.985&&(r1h==null||r1h>=45)){
      const mv=it.legMv||0,st=it.legStop,lt1=Math.max(it.legT1||0,now);
      leg={zone:[it.legHi,it.legHi*(1+s.legChasePct/100)],stop:st,t1:lt1,t2:lt1+mv*.618,chase:(now/it.legHi-1)*100,pause:it.legPause||0,held:true};
    }
    /* AVOID is only for a broken structure: it gave back most of the pump (> zone end + 13 %), fell under the pre-pump base, or both 1h and 4h momentum are dead.
       A flush below the alert price with the structure intact is a DIP (recovery watch): it waits until price lifts off the flush low and 15m RSI turns up,
       and only then goes through the normal BUY checks. */
    const broken=retr>s.zoneTo+13||now<base*.995||(r1h!=null&&r1h<35&&r4h!=null&&r4h<45);
    const dip=now<g.price*(1-s.avoidPct/100);
    const recovered=dip&&r15!=null&&r15p!=null&&r15-r15p>=.5&&r15>=40&&now>=lo*1.01;
    let status;
    if(leg&&!broken)status="LEG2";
    else if(broken)status="AVOID";
    else if(dip&&!recovered)status="DIP";
    else if((ext>=s.extendedPct&&retr<s.zoneFrom*.6)||(r15!=null&&r15>72)||range<=0)status="EXTENDED";
    else if(score>=s.threshold&&retr>=s.zoneFrom*.6&&retr<=s.zoneTo+13)status="BUY";
    else status=score>=40?"WATCH":"WAIT";
    if(status==="LEG2"){const st=leg.stop,lrr=now>st&&leg.t1>now?(leg.t1-now)/(now-st):null;
      return{now,hi,lo,base,retr,pump,ext,r15,r1h,r4h,rTf,score,parts,zone:leg.zone,stop:st,t1:leg.t1,t2:leg.t2,rr:lrr,status,leg};}
    return{now,hi,lo,base,retr,pump,ext,r15,r1h,r4h,rTf,score,parts,zone:[zLo,zHi],stop,t1,t2,rr,status};
  }
  const out=(it,k,price,ref)=>{if(it[k]||!(ref>0))return;it[k]={p:price,pct:(price/ref-1)*100};};

  /* BTC warning (information only, it never blocks or changes a signal): switches on when BTC is down by the chosen % within about an hour
     (or ~0.6x that within 15 min) and stays on for 45 min after the last trigger. */
  let guardUntil=0,btcInfo=null;
  function btcCheck(map,now){
    const s=S(),b=map.get("BTCUSDT"),cl=b&&(b.frames["15m"]||{}).closes;
    if(!s.btcGuard||!cl||cl.length<6||!(b.price>0)){btcInfo=null;return false;}
    const d1=(b.price/cl[cl.length-5]-1)*100,d15=(b.price/cl[cl.length-2]-1)*100;
    if(d1<=-s.btcDropPct||d15<=-s.btcDropPct*.6)guardUntil=now+45*60000;
    const on=now<guardUntil;btcInfo={on,d1:r2(d1),d15:r2(d15),price:sig(b.price),until:on?guardUntil:null};return on;
  }

  function evaluate(){
    if(!S().enabled)return;
    const list=alerts.golden(),map=coins(),now=Date.now(),rows=[];let dirty=false;const guard=btcCheck(map,now);
    for(const g of list){
      const c=map.get(g.symbol);if(!c||!(c.price>0))continue;
      const key=g.symbol+"|"+g.addedAt;let it=db.items[key];
      if(!it){it=db.items[key]={key,symbol:g.symbol,base:null,addedAt:g.addedAt,rule:g.rule,tf:g.tf||"",entry:g.price};dirty=true;}
      it.gone=false;
      const m=metrics(g,c,it);
      /* outcomes after the alert */
      const age=now-g.addedAt;
      for(const[k,ms]of[["o1h",H],["o4h",4*H],["o24h",24*H]])if(age>=ms&&!it[k]){out(it,k,m.now,g.price);dirty=true;}
      it.peak=r2((Math.max(g.hi||0,m.now)/g.price-1)*100);it.dip=r2((Math.min(g.lo||Infinity,m.now)/g.price-1)*100);
      /* first time in the buy zone */
      if(m.status==="BUY"){
        if(!it.zoneAt){it.zoneAt=now;it.zonePrice=m.now;it.zoneScore=m.score;dirty=true;notify(g,c,m,it);}
      }
      if(it.zoneAt){const za=now-it.zoneAt;for(const[k,ms]of[["z1h",H],["z4h",4*H]])if(za>=ms&&!it[k]){out(it,k,m.now,it.zonePrice);dirty=true;}}
      if(it.zoneAt&&it.zonePrice>0){if(m.now>(it.zonePeak||0)){it.zonePeak=m.now;dirty=true;}if(follow(g,it,"zone",it.zonePrice,it.zonePeak,m.now,now))dirty=true;}
      if(m.status==="LEG2"&&!it.legAt){it.legAt=now;it.legPrice=m.now;it.legHi=m.leg.zone[0];it.legStop=m.leg.stop;it.legT1=m.leg.t1;it.legMv=m.leg.t1-m.now;it.legPause=m.leg.pause;dirty=true;notify(g,c,m,it);}
      if(it.legAt){const la=now-it.legAt;for(const[k,ms]of[["l1h",H],["l4h",4*H]])if(la>=ms&&!it[k]){out(it,k,m.now,it.legPrice);dirty=true;}}
      if(it.legAt&&it.legPrice>0){if(m.now>(it.legPeak||0)){it.legPeak=m.now;dirty=true;}if(follow(g,it,"leg",it.legPrice,it.legPeak,m.now,now))dirty=true;}
      it.status=m.status;
      rows.push({symbol:g.symbol,base:g.base,name:c.mcapName||null,addedAt:g.addedAt,rule:g.rule,tf:g.tf||"",count:g.count||1,manual:!!g.manual,entry:g.price,
        now:sig(m.now),hi:sig(m.hi),lo:sig(m.lo),ext:r2(m.ext),pump:r1(m.pump),retr:r1(m.retr),r15:r1(m.r15),r1h:r1(m.r1h),r4h:r1(m.r4h),rsiTf:r1(m.rTf),
        score:m.score,parts:m.parts,status:m.status,zone:[sig(m.zone[0]),sig(m.zone[1])],stop:sig(m.stop),t1:sig(m.t1),t2:sig(m.t2),rr:r1(m.rr),
        o1h:it.o1h||null,o4h:it.o4h||null,o24h:it.o24h||null,zoneAt:it.zoneAt||null,zonePrice:sig(it.zonePrice),sinceBuy:it.zonePrice>0?r2((m.now/it.zonePrice-1)*100):null,peakBuy:it.zonePrice>0&&it.zonePeak?r2((it.zonePeak/it.zonePrice-1)*100):null,zoneMs:it.zoneMs||0,sinceLeg:it.legPrice>0?r2((m.now/it.legPrice-1)*100):null,peakLeg:it.legPrice>0&&it.legPeak?r2((it.legPeak/it.legPrice-1)*100):null,legMs:it.legMs||0,zoneScore:it.zoneScore||null,z1h:it.z1h||null,z4h:it.z4h||null,legAt:it.legAt||null,legPrice:sig(it.legPrice),l1h:it.l1h||null,l4h:it.l4h||null,pause:m.leg?r1(m.leg.pause):null,quoteVolume:c.quoteVolume||0,guarded:!!m.guarded});
    }
    /* coins that left the watchlist stay in the records (for the stats) but are marked gone */
    const live=new Set(list.map(g=>g.symbol+"|"+g.addedAt));
    for(const k of Object.keys(db.items))if(!live.has(k)&&!db.items[k].gone){db.items[k].gone=true;dirty=true;}
    const keys=Object.keys(db.items);if(keys.length>KEEP){keys.sort((a,b)=>db.items[a].addedAt-db.items[b].addedAt);for(const k of keys.slice(0,keys.length-KEEP))delete db.items[k];dirty=true;}
    const order={BUY:0,LEG2:1,WATCH:2,DIP:3,WAIT:4,EXTENDED:5,AVOID:6};
    rows.sort((a,b)=>order[a.status]-order[b.status]||b.score-a.score||b.addedAt-a.addedAt);
    view={items:rows,at:now};
    if(dirty)save();
  }

  /* After a coin reached BEST BUY (or 2nd Leg): report how far it ran since that signal, at +5 / 10 / 20 / 40 / 80 % (once each, using the
     highest price reached). Old records are initialised silently so a restart never replays old milestones. */
  const MS=[5,10,20,40,80];
  function follow(g,it,kind,p0,peak,nowP,now){
    const key=kind==="leg"?"legMs":"zoneMs",at=kind==="leg"?it.legAt:it.zoneAt,pk=(Math.max(peak||0,nowP)/p0-1)*100;
    const hit=MS.filter(x=>x<=pk).pop()||0;
    if(it[key]===undefined){it[key]=hit;return true;}                                   // first sighting of this record: silent
    if(hit<=it[key])return false;
    it[key]=hit;
    if(now-at>48*H)return true;                                                         // stale signal: record it, no message
    try{broadcast("buyzone",{symbol:g.symbol,base:g.base,kind:"up",pct:hit,from:kind});}catch{}
    if(S().telegram){
      const f=x=>{const v=sig(x);return v==null?"—":String(v);},cur=(nowP/p0-1)*100;
      const msg=[(kind==="leg"?"🚀 2ND LEG":"✦ BEST BUY")+" update · "+g.base,"Up "+hit+"% since the "+(kind==="leg"?"2nd Leg":"BEST BUY")+" signal (now "+(cur>=0?"+":"")+cur.toFixed(1)+"%, highest "+(pk>=0?"+":"")+pk.toFixed(1)+"%)",
        "Signal price "+f(p0)+" → now "+f(nowP)+" · signalled "+Math.round((now-at)/60000)+" min ago","Decision aid only, not financial advice."];
      alerts.sendTelegram(msg.join("\n"),"bestbuy").catch(e=>logErr(e));
    }
    return true;
  }

  /* Telegram + on-page notice when a coin first reaches the buy zone */
  function notify(g,c,m,it){
    try{broadcast("buyzone",{symbol:g.symbol,base:g.base,score:m.score,kind:m.status==="LEG2"?"leg":"buy"});}catch{}
    if(!S().telegram)return;
    const f=x=>{const v=sig(x);return v==null?"—":String(v);};
    const L2=m.status==="LEG2";
    const lines=[(L2?"🚀 2ND LEG · ":"✦ BEST BUY ZONE · ")+g.base,L2?"Breaking above its pause high after a pump · price "+f(m.now):"Score "+m.score+"/100 · price "+f(m.now),
      (L2?"Breakout area ":"Entry zone ")+f(m.zone[0])+" – "+f(m.zone[1]),
      "RSI 15m "+(m.r15==null?"—":m.r15.toFixed(0))+" · 1h "+(m.r1h==null?"—":m.r1h.toFixed(0))+" · 4h "+(m.r4h==null?"—":m.r4h.toFixed(0)),
      (L2?"Paused "+(m.leg.pause).toFixed(0)+"% range, now "+m.leg.chase.toFixed(1)+"% above its high":"Pullback "+m.retr.toFixed(0)+"% of the pump")+" · alert: "+(g.rule||"")+(g.tf?" ("+g.tf+")":""),"Decision aid only, not financial advice."];
    alerts.sendTelegram(lines.join("\n"),"bestbuy").catch(e=>logErr(e));
  }

  /* ---- statistics: did the alerts / the buy zone actually work? ---- */
  function stats(){
    const all=Object.values(db.items),agg=(arr,keys)=>{const o={n:arr.length};for(const k of keys){const v=arr.map(i=>i[k]).filter(Boolean);o[k]={n:v.length,win:v.length?Math.round(v.filter(x=>x.pct>0).length/v.length*100):null,avg:v.length?r2(v.reduce((a,b)=>a+b.pct,0)/v.length):null};}return o;};
    const rules=[...new Set(all.map(i=>i.rule))].sort();
    return{byRule:rules.map(r=>({rule:r,...agg(all.filter(i=>i.rule===r),["o1h","o4h","o24h"]),peak:(()=>{const v=all.filter(i=>i.rule===r&&i.peak!=null).map(i=>i.peak);return v.length?r2(v.reduce((a,b)=>a+b,0)/v.length):null;})()})),
      zone:agg(all.filter(i=>i.zoneAt),["z1h","z4h"]),leg:agg(all.filter(i=>i.legAt),["l1h","l4h"]),total:all.length};
  }

  /* ---- API ---- */
  app.get("/api/buyzone",(_q,res)=>res.json({settings:S(),...view,stats:stats(),market:btcInfo,now:Date.now()}));
  app.put("/api/buyzone/settings",alerts.auth,(req,res)=>{
    const b=req.body||{},s=S();
    if("enabled" in b)s.enabled=!!b.enabled;if("telegram" in b)s.telegram=!!b.telegram;
    s.threshold=clamp(b.threshold??s.threshold,40,95,DEF.threshold);s.extendedPct=clamp(b.extendedPct??s.extendedPct,1,60,DEF.extendedPct);
    if("legOn" in b)s.legOn=!!b.legOn;if("btcGuard" in b)s.btcGuard=!!b.btcGuard;s.btcDropPct=clamp(b.btcDropPct??s.btcDropPct,.3,10,DEF.btcDropPct);s.legChasePct=clamp(b.legChasePct??s.legChasePct,1,15,DEF.legChasePct);
    s.avoidPct=clamp(b.avoidPct??s.avoidPct,1,25,DEF.avoidPct);s.stopBufferPct=clamp(b.stopBufferPct??s.stopBufferPct,.2,10,DEF.stopBufferPct);
    let zf=clamp(b.zoneFrom??s.zoneFrom,10,70,DEF.zoneFrom),zt=clamp(b.zoneTo??s.zoneTo,20,90,DEF.zoneTo);if(zt<=zf+5)zt=Math.min(95,zf+10);s.zoneFrom=zf;s.zoneTo=zt;
    save();evaluate();res.json({ok:true,settings:s});});
  app.post("/api/buyzone/settings/reset",alerts.auth,(_q,res)=>{db.settings={...DEF};save();evaluate();res.json({ok:true,settings:db.settings});});
  app.delete("/api/buyzone/stats",alerts.auth,(_q,res)=>{db.items={};save();evaluate();res.json({ok:true});});

  return{evaluate,settings:S};
}
