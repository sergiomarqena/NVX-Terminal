/* Golden "Buy Zone" engine. Reads the Golden Watchlist (coins your alerts fired on) and, for each coin, works out
   whether it is still pumping (EXTENDED), pulling back into a sensible entry area (BEST BUY ZONE), just worth
   watching, or broken (AVOID), with a 0-100 score, an entry zone, a stop and a target. It also records what each
   coin did 1h / 4h / 24h after the alert and after reaching the zone, so you can see which alerts actually worked.
   It only READS the watchlist and the market data: nothing here can change alerts, rules or the screener.
   State lives in DATA_DIR/buyzone.json. It is a decision aid, not financial advice. */
import fs from "node:fs";
import path from "node:path";

const H=3600000,KEEP=1500;
const DEF={enabled:true,threshold:70,extendedPct:8,avoidPct:3,zoneFrom:30,zoneTo:62,stopBufferPct:1.5,telegram:false};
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
    let status;
    if(now<g.price*(1-s.avoidPct/100)||(r1h!=null&&r1h<40))status="AVOID";
    else if((ext>=s.extendedPct&&retr<s.zoneFrom*.6)||(r15!=null&&r15>72)||range<=0)status="EXTENDED";
    else if(score>=s.threshold&&retr>=s.zoneFrom*.6&&retr<=s.zoneTo+13)status="BUY";
    else status=score>=40?"WATCH":"WAIT";
    return{now,hi,lo,base,retr,pump,ext,r15,r1h,r4h,rTf,score,parts,zone:[zLo,zHi],stop,t1,t2,rr,status};
  }
  const out=(it,k,price,ref)=>{if(it[k]||!(ref>0))return;it[k]={p:price,pct:(price/ref-1)*100};};

  function evaluate(){
    if(!S().enabled)return;
    const list=alerts.golden(),map=coins(),now=Date.now(),rows=[];let dirty=false;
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
      it.status=m.status;
      rows.push({symbol:g.symbol,base:g.base,name:c.mcapName||null,addedAt:g.addedAt,rule:g.rule,tf:g.tf||"",count:g.count||1,manual:!!g.manual,entry:g.price,
        now:sig(m.now),hi:sig(m.hi),lo:sig(m.lo),ext:r2(m.ext),pump:r1(m.pump),retr:r1(m.retr),r15:r1(m.r15),r1h:r1(m.r1h),r4h:r1(m.r4h),rsiTf:r1(m.rTf),
        score:m.score,parts:m.parts,status:m.status,zone:[sig(m.zone[0]),sig(m.zone[1])],stop:sig(m.stop),t1:sig(m.t1),t2:sig(m.t2),rr:r1(m.rr),
        o1h:it.o1h||null,o4h:it.o4h||null,o24h:it.o24h||null,zoneAt:it.zoneAt||null,zonePrice:sig(it.zonePrice),zoneScore:it.zoneScore||null,z1h:it.z1h||null,z4h:it.z4h||null,quoteVolume:c.quoteVolume||0});
    }
    /* coins that left the watchlist stay in the records (for the stats) but are marked gone */
    const live=new Set(list.map(g=>g.symbol+"|"+g.addedAt));
    for(const k of Object.keys(db.items))if(!live.has(k)&&!db.items[k].gone){db.items[k].gone=true;dirty=true;}
    const keys=Object.keys(db.items);if(keys.length>KEEP){keys.sort((a,b)=>db.items[a].addedAt-db.items[b].addedAt);for(const k of keys.slice(0,keys.length-KEEP))delete db.items[k];dirty=true;}
    const order={BUY:0,WATCH:1,WAIT:2,EXTENDED:3,AVOID:4};
    rows.sort((a,b)=>order[a.status]-order[b.status]||b.score-a.score||b.addedAt-a.addedAt);
    view={items:rows,at:now};
    if(dirty)save();
  }

  /* Telegram + on-page notice when a coin first reaches the buy zone */
  function notify(g,c,m,it){
    try{broadcast("buyzone",{symbol:g.symbol,base:g.base,score:m.score});}catch{}
    if(!S().telegram)return;
    const f=x=>{const v=sig(x);return v==null?"—":String(v);};
    const lines=["✦ BEST BUY ZONE · "+g.base,"Score "+m.score+"/100 · price "+f(m.now),
      "Entry zone "+f(m.zone[0])+" – "+f(m.zone[1]),"Stop "+f(m.stop)+" · Target "+f(m.t1)+(m.rr?" · R:R "+m.rr.toFixed(1):""),
      "RSI 15m "+(m.r15==null?"—":m.r15.toFixed(0))+" · 1h "+(m.r1h==null?"—":m.r1h.toFixed(0))+" · 4h "+(m.r4h==null?"—":m.r4h.toFixed(0)),
      "Pullback "+m.retr.toFixed(0)+"% of the pump · alert: "+(g.rule||"")+(g.tf?" ("+g.tf+")":""),"Decision aid only, not financial advice."];
    alerts.sendTelegram(lines.join("\n")).catch(e=>logErr(e));
  }

  /* ---- statistics: did the alerts / the buy zone actually work? ---- */
  function stats(){
    const all=Object.values(db.items),agg=(arr,keys)=>{const o={n:arr.length};for(const k of keys){const v=arr.map(i=>i[k]).filter(Boolean);o[k]={n:v.length,win:v.length?Math.round(v.filter(x=>x.pct>0).length/v.length*100):null,avg:v.length?r2(v.reduce((a,b)=>a+b.pct,0)/v.length):null};}return o;};
    const rules=[...new Set(all.map(i=>i.rule))].sort();
    return{byRule:rules.map(r=>({rule:r,...agg(all.filter(i=>i.rule===r),["o1h","o4h","o24h"]),peak:(()=>{const v=all.filter(i=>i.rule===r&&i.peak!=null).map(i=>i.peak);return v.length?r2(v.reduce((a,b)=>a+b,0)/v.length):null;})()})),
      zone:agg(all.filter(i=>i.zoneAt),["z1h","z4h"]),total:all.length};
  }

  /* ---- API ---- */
  app.get("/api/buyzone",(_q,res)=>res.json({settings:S(),...view,stats:stats(),now:Date.now()}));
  app.put("/api/buyzone/settings",alerts.auth,(req,res)=>{
    const b=req.body||{},s=S();
    if("enabled" in b)s.enabled=!!b.enabled;if("telegram" in b)s.telegram=!!b.telegram;
    s.threshold=clamp(b.threshold??s.threshold,40,95,DEF.threshold);s.extendedPct=clamp(b.extendedPct??s.extendedPct,1,60,DEF.extendedPct);
    s.avoidPct=clamp(b.avoidPct??s.avoidPct,1,25,DEF.avoidPct);s.stopBufferPct=clamp(b.stopBufferPct??s.stopBufferPct,.2,10,DEF.stopBufferPct);
    let zf=clamp(b.zoneFrom??s.zoneFrom,10,70,DEF.zoneFrom),zt=clamp(b.zoneTo??s.zoneTo,20,90,DEF.zoneTo);if(zt<=zf+5)zt=Math.min(95,zf+10);s.zoneFrom=zf;s.zoneTo=zt;
    save();evaluate();res.json({ok:true,settings:s});});
  app.post("/api/buyzone/settings/reset",alerts.auth,(_q,res)=>{db.settings={...DEF};save();evaluate();res.json({ok:true,settings:db.settings});});
  app.delete("/api/buyzone/stats",alerts.auth,(_q,res)=>{db.items={};save();evaluate();res.json({ok:true});});

  return{evaluate,settings:S};
}
