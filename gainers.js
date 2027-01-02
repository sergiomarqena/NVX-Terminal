/* Daily gainers scorecard. MEXC's futures gainers list resets at 00:00 UTC+8 (9 PM Pakistan time). For every "gainer day" this records each coin's
   best 24h change and the price at that moment, then compares it with the alerts that fired: was the coin caught, how early (how much of the move
   was already done at the first alert, how much was left), or missed (and the Why-wasn't-this-coin-caught box says why). */
import fs from "node:fs";
const DAY=864e5,RESET_UTC_H=16,KEEP_DAYS=14,MIN_PEAK=5;
export function createGainers({app,coins,alerts,logErr}){
  const DIR=process.env.DATA_DIR||"./data",FILE=DIR+"/gainers.json";
  let db={days:{}};
  try{const d=JSON.parse(fs.readFileSync(FILE,"utf8"));if(d&&d.days)db=d;}catch{}
  const dayStart=now=>{const d=new Date(now);let s=Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate(),RESET_UTC_H);if(now>=s)return s;return s-DAY;};
  let lastSave=0;
  function save(force){const now=Date.now();if(!force&&now-lastSave<5*60000)return;lastSave=now;try{fs.mkdirSync(DIR,{recursive:true});fs.writeFileSync(FILE+".tmp",JSON.stringify(db));fs.renameSync(FILE+".tmp",FILE);}catch(e){logErr(e);}}
  function sample(){
    const now=Date.now(),s=dayStart(now),key=String(s),day=db.days[key]||(db.days[key]={start:s,coins:{}});
    for(const c of coins().values()){
      if(!(c.price>0)||!Number.isFinite(c.change24h)||c.change24h<MIN_PEAK)continue;
      const r=day.coins[c.symbol];
      if(!r||c.change24h>r.pk)day.coins[c.symbol]={base:c.base,pk:Math.round(c.change24h*10)/10,pkAt:now,pkPx:c.price,op:c.price/(1+c.change24h/100)};
    }
    const old=Object.keys(db.days).filter(k=>+k<s-KEEP_DAYS*DAY);for(const k of old)delete db.days[k];
    save(false);
  }
  const label=s=>new Date(s).toLocaleString("en-GB",{timeZone:"Asia/Karachi",day:"numeric",month:"short",hour:"2-digit",minute:"2-digit",hour12:false});
  function view(){
    const now=Date.now(),cur=dayStart(now),days=[];
    for(const key of Object.keys(db.days).sort((a,b)=>b-a).slice(0,6)){
      const d=db.days[key],start=d.start,end=start+DAY,rows=[];
      const top=Object.entries(d.coins).sort((a,b)=>b[1].pk-a[1].pk).slice(0,25);
      for(const[sym,r]of top){
        const hs=alerts.hitsOf(sym).filter(h=>h.t>=start-72*3600000&&h.t<=end).sort((a,b)=>a.t-b.t),first=hs[0]||null,prior=!!first&&first.t<start-6*3600000;
        let verdict="missed",done=null,left=null;
        if(first){done=Math.round((first.p/r.op-1)*1000)/10;left=Math.round((r.pkPx/first.p-1)*1000)/10;
          verdict=hs.every(h=>h.held)?"held":prior?"prior":done<=8&&left>=5?"early":left<5?"late":done<=20?"mid":"late";}
        rows.push({symbol:sym,base:r.base,peak:r.pk,peakAt:r.pkAt,verdict,first:first?{t:first.t,p:first.p,rule:first.rule||"",held:!!first.held}:null,alerts:hs.length,done,left});
      }
      const n=rows.length,caught=rows.filter(r=>r.verdict!=="missed").length,early=rows.filter(r=>r.verdict==="early").length,sent=rows.filter(r=>r.verdict!=="missed"&&r.verdict!=="held").length,prior=rows.filter(r=>r.verdict==="prior").length;
      days.push({key,start,end,label:label(start)+" → "+label(end),current:+key===cur,total:n,caught,early,sent,prior,rows});
    }
    return{now,days,resetNote:"The day resets at 9 PM Pakistan time (00:00 UTC+8), like MEXC's gainers list"};
  }
  app.get("/api/gainers",(_q,res)=>res.json(view()));
  return{purge:ex=>{let n=0;for(const d of Object.values(db.days))for(const k of Object.keys(d.coins||{}))if(ex(k)){delete d.coins[k];n++;}if(n)save(true);return n;},sample,view,db:()=>db,flush:()=>save(true)};
}
