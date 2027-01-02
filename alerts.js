/* Custom alert engine: user-defined RSI rules (+ optional volume filter), evaluated server-side so they fire
   while the phone is locked. Delivery: Telegram, Web Push (installed web-app notifications) and the open page.
   Rules, push subscriptions and the recent-alert log live in DATA_DIR/alerts.json. Every management endpoint
   needs the ALERT_PIN (the site itself is public, so nobody else may create rules or message your Telegram). */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import * as webpush from "web-push";

const VOL_TFS=["1m","5m","15m","1h","4h","1d","1w"];
const SCOPES=["all","oi50","oi100","oi200","top60","symbols"];
const clamp=(v,a,b,d)=>{v=Number(v);return Number.isFinite(v)?Math.min(b,Math.max(a,v)):d;};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const fmtPrice=p=>!(p>0)?"—":p>=100?p.toFixed(2):p>=1?p.toFixed(4):String(+p.toPrecision(4));

export function createAlerts(ctx){
  const{app,coins,calc,rsi,TF,TF_MS,klines,broadcast,logErr,ready}=ctx;
  const DIR=process.env.DATA_DIR||process.env.RAILWAY_VOLUME_MOUNT_PATH||path.join(process.cwd(),"data"),FILE=path.join(DIR,"alerts.json");
  const durable=!!(process.env.DATA_DIR||process.env.RAILWAY_VOLUME_MOUNT_PATH);
  const SITE=(process.env.PUBLIC_URL||(process.env.RAILWAY_PUBLIC_DOMAIN?"https://"+process.env.RAILWAY_PUBLIC_DOMAIN:"")).replace(/\/$/,"");
  const TG_API=(process.env.TELEGRAM_API_URL||"https://api.telegram.org").replace(/\/$/,"");
  let db={rules:[],subs:[],log:[],golden:[],hits:{},vapid:null,settings:{futuresOnly:false,goldenExpireH:0,source:"futures",gate:{on:true,minScore:85,minConfirm:2},learn:{on:true,target:60,good:8,fiz:2}},gateStat:{pass:0,block:0,since:Date.now()},tg:{pausedUntil:0,off:{},mute:{}}};
  try{const d=JSON.parse(fs.readFileSync(FILE,"utf8"));db={...db,...d,rules:d.rules||[],subs:d.subs||[],log:d.log||[],golden:Array.isArray(d.golden)?d.golden:[],hits:d.hits&&typeof d.hits==='object'?d.hits:{},settings:{futuresOnly:false,goldenExpireH:0,source:"futures",gate:{on:true,minScore:85,minConfirm:2},...(d.settings||{})},gateStat:d.gateStat||db.gateStat};}catch{}
  /* the per-alert "futures only" checkbox is gone: one global switch (the toolbar button) covers every alert */
  if(db.rules.some(r=>r.futuresOnly))db.settings.futuresOnly=true;db.rules.forEach(r=>{delete r.futuresOnly;});
  let saveT=null;
  function save(){if(saveT)return;saveT=setTimeout(()=>{saveT=null;try{fs.mkdirSync(DIR,{recursive:true});const tmp=FILE+".tmp";fs.writeFileSync(tmp,JSON.stringify(db));fs.renameSync(tmp,FILE);}catch(e){logErr(e);}},300);}

  /* ---- web push keys --------------------------------------------------------------------------- */
  let vapid=process.env.VAPID_PUBLIC_KEY&&process.env.VAPID_PRIVATE_KEY?{publicKey:process.env.VAPID_PUBLIC_KEY.trim(),privateKey:process.env.VAPID_PRIVATE_KEY.trim()}:db.vapid;
  if(!vapid){vapid=webpush.generateVAPIDKeys();db.vapid=vapid;save();console.warn("VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY not set: generated temporary keys (push subscriptions break on every redeploy). Set them in Railway Variables.");}
  let pushOk=true;
  try{webpush.setVapidDetails(process.env.VAPID_SUBJECT||SITE||"mailto:alerts@nordvex.local",vapid.publicKey,vapid.privateKey);}catch(e){pushOk=false;logErr(e);}

  /* ---- delivery -------------------------------------------------------------------------------- */
  const last={telegram:null,whatsapp:null,push:null};
  const stamp=(ch,ok,error)=>{last[ch]={ok,error:error||null,at:Date.now()};};
  const tgConfigured=()=>!!(process.env.TELEGRAM_BOT_TOKEN&&process.env.TELEGRAM_CHAT_ID);
  const waConfigured=()=>!!(process.env.WHATSAPP_ACCESS_TOKEN&&process.env.WHATSAPP_PHONE_NUMBER_ID&&process.env.WHATSAPP_TO);
  /* ---- Telegram control center: one master pause, one switch (optionally timed) per source, and a 24 h count of what was sent / held back ---- */
  const TG_SRC={rules:"Screener alerts (your RSI / volume rules)",bestbuy:"Golden BEST BUY / 2nd Leg",radar:"Early Pump Radar",setups:"Early Pump Setups (S+ / A / B)",nextra:"NEXTRA signals",other:"Everything else"};
  const tgLog=[];                                                                 // {t,src,rule,held}
  const tgCfg=()=>{if(!db.tg||typeof db.tg!=="object")db.tg={pausedUntil:0,off:{},mute:{}};db.tg.off=db.tg.off||{};db.tg.mute=db.tg.mute||{};return db.tg;};
  function tgHeld(src,now=Date.now()){
    const c=tgCfg();if(c.pausedUntil&&now<c.pausedUntil)return"paused";
    if(c.off[src])return"off";
    if(c.mute[src]&&now<c.mute[src])return"muted";
    if(c.cap>0){let n=0;for(let i=tgLog.length-1;i>=0&&now-tgLog[i].t<3600000;i--)if(!tgLog[i].held)n++;if(n>=c.cap)return"cap";}
    return null;
  }
  const tgKeep=()=>{const cut=Date.now()-24*3600000;while(tgLog.length&&tgLog[0].t<cut)tgLog.shift();if(tgLog.length>30000)tgLog.splice(0,tgLog.length-30000);};
  async function sendTelegram(text,src="other",meta={}){
    if(src!=="test"){const why=tgHeld(src);tgLog.push({t:Date.now(),src,rule:meta.rule||null,held:!!why});tgKeep();if(why)return;}
    if(!tgConfigured())throw Error("Telegram is not configured: set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in Railway Variables.");
    const token=process.env.TELEGRAM_BOT_TOKEN.trim(),chat=process.env.TELEGRAM_CHAT_ID.trim();
    try{
      const r=await fetch(TG_API+"/bot"+token+"/sendMessage",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({chat_id:chat,text,disable_web_page_preview:true}),signal:AbortSignal.timeout(12000)});
      const d=await r.json().catch(()=>({}));
      if(!r.ok||!d.ok){let m=d.description||("Telegram HTTP "+r.status);
        if(/chat not found/i.test(m))m+=" — open your bot in Telegram, press Start, and check TELEGRAM_CHAT_ID is YOUR chat id (not the bot's).";
        else if(r.status===401||r.status===404)m+=" — the TELEGRAM_BOT_TOKEN looks wrong.";
        throw Error(m);}
      stamp("telegram",true);
    }catch(e){stamp("telegram",false,e.message);throw e;}
  }
  async function sendWhatsApp(text){
    if(!waConfigured())throw Error("WhatsApp is not configured.");
    try{const r=await fetch("https://graph.facebook.com/v21.0/"+process.env.WHATSAPP_PHONE_NUMBER_ID+"/messages",{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+process.env.WHATSAPP_ACCESS_TOKEN},body:JSON.stringify({messaging_product:"whatsapp",to:process.env.WHATSAPP_TO,type:"text",text:{body:text}}),signal:AbortSignal.timeout(12000)});
      const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error?.message||"WhatsApp HTTP "+r.status);stamp("whatsapp",true);}
    catch(e){stamp("whatsapp",false,e.message);throw e;}
  }
  async function sendPush(payload,only){
    if(!pushOk)throw Error("Web push is not available (invalid VAPID keys).");
    const body=JSON.stringify(payload),targets=only?db.subs.filter(s=>s.endpoint===only):db.subs,dead=[];let ok=0,lastErr=null;
    await Promise.all(targets.map(async s=>{try{await webpush.sendNotification({endpoint:s.endpoint,keys:s.keys},body,{TTL:3600,urgency:"high"});ok++;}catch(e){if(e.statusCode===404||e.statusCode===410)dead.push(s.endpoint);else lastErr=e;}}));
    if(dead.length){db.subs=db.subs.filter(s=>!dead.includes(s.endpoint));save();}
    if(targets.length)stamp("push",ok>0,ok>0?null:(lastErr?lastErr.message:"subscription expired"));
    return{ok,total:targets.length,removed:dead.length};
  }

  /* ---- rules ----------------------------------------------------------------------------------- */
  const short=n=>n>=1e9?+(n/1e9).toFixed(2)+"B":n>=1e6?+(n/1e6).toFixed(2)+"M":n>=1e3?+(n/1e3).toFixed(1)+"K":String(n);
  const describe=r=>r.tf+" RSI "+(r.op==="above"?"crosses above ":r.op==="below"?"crosses below ":"crosses ")+r.level+(r.mode==="close"?" · bar close":" · live")+(r.also&&r.also.length?" · + "+r.also.map(a=>a.tf+(a.op==="above"?" ≥ ":" ≤ ")+a.level).join(", "):"")+(r.vol.on?" · vol > "+(r.vol.mult!==1?r.vol.mult+"× ":"")+"avg("+r.vol.len+") "+r.vol.tf:"")+(r.minMcap?" · mcap ≥ $"+short(r.minMcap):"")+(r.maxMcap?" · mcap ≤ $"+short(r.maxMcap):"");
  function clean(b,id){
    b=b||{};const tf=String(b.tf||"");if(!TF.includes(tf))throw Error("Pick a timeframe.");
    const level=Number(b.level);if(!(level>0&&level<100))throw Error("RSI level must be between 1 and 99.");
    const scope=SCOPES.includes(b.scope)?b.scope:"all";let symbols=[];
    if(scope==="symbols"){symbols=String(Array.isArray(b.symbols)?b.symbols.join(","):b.symbols||"").toUpperCase().split(/[\s,;]+/).map(s=>s.replace(/[^A-Z0-9]/g,"")).map(s=>s.length>4&&s.endsWith("USDT")?s.slice(0,-4):s).filter(Boolean).slice(0,100);if(!symbols.length)throw Error("Enter at least one coin, e.g. BTC, ETH, SOL.");}
    const v=b.vol||{},r={id:id||crypto.randomBytes(5).toString("hex"),enabled:b.enabled!==false,tf,op:["above","below","either"].includes(b.op)?b.op:"above",level:+level.toFixed(2),
      mode:b.mode==="close"?"close":"live",scope,symbols,minMcap:clamp(b.minMcap,0,1e13,0),maxMcap:clamp(b.maxMcap,0,1e13,0),
      also:(Array.isArray(b.also)?b.also:[]).slice(0,3).map(a=>({tf:String(a&&a.tf),op:a&&a.op==="below"?"below":"above",level:+Number(a&&a.level).toFixed(2)})).filter(a=>TF.includes(a.tf)&&a.level>0&&a.level<100),minQuoteVolume:clamp(b.minQuoteVolume,0,1e12,0),cooldownMin:Math.round(clamp(b.cooldownMin,1,1440,30)),
      vol:{on:!!v.on,tf:VOL_TFS.includes(v.tf)?v.tf:(VOL_TFS.includes(tf)?tf:"1h"),len:Math.round(clamp(v.len,2,200,20)),mult:+clamp(v.mult,.1,20,1).toFixed(2)},
      gate:b.gate!==false,
      flow:(f=>({tf:VOL_TFS.includes(f.tf)?f.tf:(VOL_TFS.includes(tf)?tf:"5m"),len:Math.round(clamp(f.len,2,200,20)),runOn:!!f.runOn,run:Math.round(clamp(f.run,2,12,3)),dOn:!!f.dOn,dmin:+clamp(f.dmin,-100,100,10).toFixed(1),oiOn:!!f.oiOn,oimin:+clamp(f.oimin,-50,500,2).toFixed(1)}))(b.flow||{}),
      mom:(m=>({m60On:!!m.m60On,m60:+clamp(m.m60,-50,500,2).toFixed(2),rngOn:!!m.rngOn,rng:+clamp(m.rng,0,50,.95).toFixed(2),lowOn:!!m.lowOn,low:+clamp(m.low,0,500,4.5).toFixed(2)}))(b.mom||{}),
      channels:{telegram:b.channels?.telegram!==false,push:b.channels?.push!==false,whatsapp:!!b.channels?.whatsapp},golden:b.golden!==false,createdAt:Date.now()};
    if(r.maxMcap&&r.minMcap&&r.maxMcap<r.minMcap)throw Error("Max market cap must be larger than min market cap.");
    r.name=String(b.name||"").trim().slice(0,40)||describe(r);return r;
  }
  function forget(id){for(const k of mem.keys())if(k.startsWith(id+"|"))mem.delete(k);for(const k of cool.keys())if(k.startsWith(id+"|"))cool.delete(k);}
  const inScope=(r,c,set)=>r.scope==="all"?true:r.scope==="top60"?c.rank<60:r.scope==="symbols"?set.has(c.base)||set.has(c.symbol):!!(c.oiRank&&c.oiRank<=Number(r.scope.slice(2)));

  /* ---- evaluation ------------------------------------------------------------------------------ */
  const mem=new Map(),cool=new Map();
  const rv=x=>x==null?null:Math.round(x*10)/10;
  const crossed=(r,p,v)=>(r.op!=="below"&&p<r.level&&v>=r.level)?"up":(r.op!=="above"&&p>r.level&&v<=r.level)?"down":null;
  /* called after every ticker refresh (15s) */
  function evaluate(){
    if(ready())try{trackGolden();}catch(e){logErr(e);}
    if(!ready()||!db.rules.some(r=>r.enabled))return;
    const now=Date.now(),all=[...coins().values()];
    for(const r of db.rules){if(!r.enabled)continue;const set=new Set(r.symbols),hits=[];
      for(const c of all){
        if(!inScope(r,c,set)||(c.quoteVolume||0)<r.minQuoteVolume||(db.settings.futuresOnly&&!c.hasFutures)||(r.minMcap&&c.mcap>0&&c.mcap<r.minMcap)||(r.maxMcap&&c.mcap>0&&c.mcap>r.maxMcap))continue;
        const f=c.frames[r.tf];if(!f||!f.closes||!f.closes.length)continue;
        const key=r.id+"|"+c.symbol,st=mem.get(key);
        if(r.mode==="live"){
          const v=calc(c,r.tf);if(v==null)continue;
          if(!st){mem.set(key,{v});continue;}
          const p=st.v;st.v=v;const dir=crossed(r,p,v),al=dir?alsoCheck(r,c):null;if(dir&&al)hits.push({c,dir,v,p,also:al});
        }else{
          const barT=f.times[f.times.length-1];
          if(!st){mem.set(key,{barT});continue;}
          if(st.barT===barT)continue;
          if(!f.tick&&(f.synth||0)>0&&now-barT<45000)continue; /* wait for the real candle of the bar that just closed */
          st.barT=barT;const cl=f.closes;if(cl.length<17)continue;
          const v=rv(rsi(cl.slice(0,-1))),p=rv(rsi(cl.slice(0,-2)));if(v==null||p==null)continue;
          const dir=crossed(r,p,v),al=dir?alsoCheck(r,c):null;if(dir&&al)hits.push({c,dir,v,p,also:al});
        }
      }
      if(hits.length)handleHits(r,hits).catch(logErr);
    }
  }

  /* ---- alert hit history per coin (time + price of every alert that fired), used by the chart to draw a green circle on each alert candle
     and a horizontal line from the first alert to the right. Kept 14 days, at most 60 hits per coin. Coins already on the Golden Watchlist
     before this existed are seeded from it (first alert and latest alert). ---- */
  const HIT_KEEP=14*86400000,HIT_PER=60,HIT_COINS=500;
  function recordHit(it,r,at){
    if(!(it.price>0))return;
    const a=db.hits[it.symbol]||(db.hits[it.symbol]=[]);
    a.push({t:at,p:it.price,tf:r.tf||"",rule:r.name||"",...(it.gate&&!it.gate.skipped&&!it.gate.ok?{held:1}:{}),...(it.learn?{lp:Math.round(it.learn.p*100)}:{})});
    if(a.length>HIT_PER)a.splice(0,a.length-HIT_PER);
  }
  function pruneHits(){
    const cut=Date.now()-HIT_KEEP;
    for(const k of Object.keys(db.hits)){const a=db.hits[k].filter(h=>h.t>=cut);if(a.length)db.hits[k]=a;else delete db.hits[k];}
    const keys=Object.keys(db.hits);
    if(keys.length>HIT_COINS){keys.sort((x,y)=>db.hits[x].at(-1).t-db.hits[y].at(-1).t);for(const k of keys.slice(0,keys.length-HIT_COINS))delete db.hits[k];}
  }
  for(const g of db.golden){if(db.hits[g.symbol]||!(g.price>0))continue;const a=[{t:g.addedAt,p:g.price,tf:g.tf||"",rule:g.rule||""}];if((g.count||1)>1&&g.lastAt>g.addedAt&&g.lastPrice>0)a.push({t:g.lastAt,p:g.lastPrice,tf:g.lastTf||"",rule:g.lastRule||""});db.hits[g.symbol]=a;}
  setInterval(()=>{try{pruneHits();}catch{}},3600000).unref?.();
  /* ---- Golden Watchlist: every coin an alert fires on is added the moment the alert fires (kept on the server, so it fills while you are away) ---- */
  const GOLD_MAX=300;let goldDirtyAt=0,goldSavedAt=0;
  const goldPublic=()=>({list:db.golden,expireH:db.settings.goldenExpireH||0,gate:db.settings.gate||null,gateStat:db.gateStat,now:Date.now()});
  function addGolden(r,items){
    const now=Date.now();let changed=false;
    for(const it of items){if(!(it.price>0))continue;
      const e=db.golden.find(g=>g.symbol===it.symbol);
      if(e){e.lastAt=now;e.count=(e.count||1)+1;e.lastRule=r.name;e.lastRsi=it.rsi;e.lastTf=r.tf;e.lastPrice=it.price;if(it.learn)e.lp=Math.round(it.learn.p*100);e.hi=Math.max(e.hi||0,it.price);e.lo=Math.min(e.lo||Infinity,it.price);db.golden.splice(db.golden.indexOf(e),1);db.golden.unshift(e);}
      else db.golden.unshift({symbol:it.symbol,base:it.base,addedAt:now,lastAt:now,count:1,rule:r.name,tf:r.tf,dir:it.dir,rsi:it.rsi,price:it.price,hi:it.price,lo:it.price,lastRule:r.name,lastRsi:it.rsi,lastTf:r.tf,lastPrice:it.price,...(it.learn?{lp:Math.round(it.learn.p*100)}:{})});
      changed=true;}
    if(!changed)return;
    if(db.golden.length>GOLD_MAX)db.golden.length=GOLD_MAX;
    save();goldSavedAt=now;broadcast("golden",goldPublic());
  }
  /* every ticker refresh: remember the highest / lowest price since each coin joined, and drop coins older than the expiry setting */
  function trackGolden(){
    if(!db.golden.length)return;
    const now=Date.now(),map=coins(),exp=(db.settings.goldenExpireH||0)*3600000;let changed=false,gone=false;
    if(exp){const keep=db.golden.filter(g=>now-g.addedAt<exp);if(keep.length!==db.golden.length){db.golden=keep;gone=true;}}
    for(const g of db.golden){const c=map.get(g.symbol);if(!c||!(c.price>0))continue;if(c.price>(g.hi||0)){g.hi=c.price;changed=true;}if(c.price<(g.lo||Infinity)){g.lo=c.price;changed=true;}}
    if(gone){save();goldSavedAt=now;broadcast("golden",goldPublic());}
    else if(changed&&now-goldSavedAt>60000){save();goldSavedAt=now;}
  }
  /* extra conditions of the same alert (all must hold right now): e.g. 5m crosses 80 AND 1h RSI >= 60 */
  function alsoCheck(r,c){const out=[];for(const a of r.also||[]){const v=calc(c,a.tf);if(v==null||(a.op==="above"?v<a.level:v>a.level))return null;out.push({tf:a.tf,op:a.op,level:a.level,v});}return out;}
  /* a restored/refreshed candle series must not look like a fresh crossing */
  function reseed(symbol,tf){for(const r of db.rules)if(r.tf===tf)mem.delete(r.id+"|"+symbol);}

  let active=0;const waiters=[];
  async function limited(fn){if(waiters.length>200)throw Error("volume checks busy");if(active>=4)await new Promise(res=>waiters.push(res));active++;try{return await fn();}finally{active--;const w=waiters.shift();if(w)w();}}
  /* volume filter: the last CLOSED bar of the chosen timeframe must exceed mult x SMA(len) of volume (same maths as the chart's MA line) */
  async function volCheck(symbol,v){
    const rows=await limited(()=>klines(symbol,v.tf,v.len+4)),ms=TF_MS[v.tf],now=Date.now(),closed=rows.candles.filter(x=>x[0]+ms<=now);
    if(closed.length<v.len)return{ok:false,reason:"not enough history"};
    const bar=closed[closed.length-1],win=closed.slice(-v.len),avg=win.reduce((a,x)=>a+x[5],0)/v.len;
    return{ok:avg>0&&bar[5]>v.mult*avg,ratio:avg>0?bar[5]/avg:0,volume:bar[5],avg};
  }
  /* volume flow checks (all must hold, on closed bars): volume above its own average for N bars in a row, estimated buy/sell delta of the last 6 bars, futures open-interest change over 1 h */
  const flowOn=r=>!!(r.flow&&(r.flow.runOn||r.flow.dOn||r.flow.oiOn));
  /* momentum: is the coin already moving? (same measurements the Hunt report uses, taken from the latest closed 5m bars; a coin with too little history passes) */
  const momOn=r=>!!(r.mom&&(r.mom.m60On||r.mom.rngOn||r.mom.lowOn));
  async function momCheck(c,m){
    if(!ctx.momentum)return{ok:true};
    const f=await ctx.momentum(c);if(!f)return{ok:true,txt:"too new for a momentum check"};
    if(m.m60On&&!(f.m60>=m.m60))return{ok:false,reason:"last 60 min move "+f.m60+"% under "+m.m60+"%"};
    if(m.rngOn&&!(f.rng>=m.rng))return{ok:false,reason:"candle size "+f.rng+"% under "+m.rng+"%"};
    if(m.lowOn&&!(f.low3>=m.low))return{ok:false,reason:"only "+f.low3+"% above the 3 h low, needs "+m.low+"%"};
    return{ok:true,txt:"60 min "+(f.m60>=0?"+":"")+f.m60+"% · candle "+f.rng+"% · "+f.low3+"% above 3 h low"};
  }
  async function flowCheck(c,fl){
    const info=[];
    if(fl.oiOn){if(c.oi1h==null)return{ok:false,reason:"no OI history yet"};if(c.oi1h<fl.oimin)return{ok:false,reason:"OI 1h "+c.oi1h+"% under "+fl.oimin+"%"};info.push("OI 1h "+(c.oi1h>=0?"+":"")+c.oi1h+"%");}
    if(fl.runOn||fl.dOn){
      const rows=await limited(()=>klines(c.symbol,fl.tf,fl.len+16)),ms=TF_MS[fl.tf],now=Date.now(),k=rows.candles.filter(x=>x[0]+ms<=now),n=k.length;
      if(n<fl.len+2)return{ok:false,reason:"not enough history"};
      const sma=i=>{let s=0;for(let j=i-fl.len+1;j<=i;j++)s+=k[j][5];return s/fl.len;};
      if(fl.runOn){let run=0;for(let i=n-1;i>=fl.len-1&&run<12;i--){if(k[i][5]>sma(i))run++;else break;}if(run<fl.run)return{ok:false,reason:"volume above its average for "+run+" bars, needs "+fl.run};info.push("volume above average "+run+" bars in a row");}
      if(fl.dOn){let sv=0,sd=0;for(let i=Math.max(0,n-6);i<n;i++){const x=k[i],rg=x[2]-x[3],clv=rg>0?((x[4]-x[3])-(x[2]-x[4]))/rg:0;sv+=x[5];sd+=x[5]*clv;}const d=sv>0?sd/sv*100:0;if(d<fl.dmin)return{ok:false,reason:"buy/sell delta "+d.toFixed(0)+"% under "+fl.dmin+"%"};info.push("delta (est.) "+(d>=0?"+":"")+d.toFixed(0)+"%");}
    }
    return{ok:true,txt:info.join(" · ")};
  }
  async function handleHits(r,found){
    const now=Date.now(),hits=[];
    const fresh=found.filter(h=>now-(cool.get(r.id+"|"+h.c.symbol)||0)>=r.cooldownMin*60000);
    const checked=await Promise.all(fresh.map(async h=>{if(!r.vol.on&&!flowOn(r)&&!momOn(r))return h;try{if(r.vol.on){const x=await volCheck(h.c.symbol,r.vol);if(!x.ok)return null;h.vol=x;}if(flowOn(r)){const y=await flowCheck(h.c,r.flow);if(!y.ok)return null;h.flow=y;}if(momOn(r)){const z=await momCheck(h.c,r.mom);if(!z.ok)return null;h.mom=z;}return h;}catch(e){logErr(e);return null;}}));
    for(const h of checked)if(h){cool.set(r.id+"|"+h.c.symbol,Date.now());hits.push(h);}
    if(!hits.length)return;
    hits.sort((a,b)=>(b.c.quoteVolume||0)-(a.c.quoteVolume||0));
    const items=hits.map(h=>({symbol:h.c.symbol,base:h.c.base,price:h.c.price,change24h:h.c.change24h,rsi:h.v,prev:h.p,dir:h.dir,tf:r.tf,level:r.level,volRatio:h.vol?+h.vol.ratio.toFixed(2):null,flow:h.flow?h.flow.txt:null,mom:h.mom?h.mom.txt:null,also:(h.also||[]).map(a=>({tf:a.tf,op:a.op,level:a.level,v:a.v}))}));
    /* quality gate: only coins that look like the pumps Pump Lab learned from (score) and have independent confirmations (volume, delta, OI, funding) go to Telegram, push and the Golden list.
       Everything else is still logged and still gets its green circle on the chart, marked "held back". A gate that cannot be evaluated lets the alert through (never silence by accident). */
    const gc=db.settings.gate||{};
    if(gc.on!==false&&r.gate!==false&&ctx.gate){
      await Promise.all(items.map(async it=>{try{const c=coins().get(it.symbol),g=c?await ctx.gate(c):null;
        if(!g||!g.hasModel||g.score==null){it.gate={ok:true,skipped:true};return;}
        const why=[];if(g.score<gc.minScore)why.push("score "+g.score+" under "+gc.minScore);if(g.confirm<gc.minConfirm)why.push("only "+g.confirm+" of "+gc.minConfirm+" confirmations ("+(g.conf.join(", ")||"none")+")");
        it.gate={ok:!why.length,score:g.score,confirm:g.confirm,conf:g.conf,why:why.join(" · ")};}catch(e){logErr(e);it.gate={ok:true,skipped:true};}}));
    }
    /* learned filter: the Alert Learner (hunt.js) scores every alert by how much it looks like the alerts that really pumped. Only used once it has proven itself
       on alerts it had never seen; it then decides in place of the hand-set score/confirmation gate. Cannot be evaluated -> the normal gate decides. */
    const lc=db.settings.learn||{};
    if(lc.on!==false&&r.gate!==false&&ctx.learn){
      await Promise.all(items.map(async it=>{try{const c=coins().get(it.symbol),l=c?await ctx.learn(c):null;if(!l||!l.valid)return;
        const ok=l.p>=l.thr;it.learn={p:l.p,thr:l.thr,ok};
        it.gate={ok,score:it.gate&&it.gate.score,confirm:it.gate&&it.gate.confirm,conf:(it.gate&&it.gate.conf)||[],why:ok?"":"learned chance "+Math.round(l.p*100)+"% under the "+Math.round(l.thr*100)+"% cut-off",learned:true};}catch(e){logErr(e);}}));
    }
    for(const it of items){if(it.gate&&!it.gate.skipped){if(it.gate.ok)db.gateStat.pass++;else db.gateStat.block++;}}
    for(const it of items.slice(0,40)){db.log.unshift({at:Date.now(),rule:r.name,...it});}
    db.log.length=Math.min(db.log.length,80);save();
    {const at=Date.now();for(const it of items)recordHit(it,r,at);}
    const sent=items.filter(it=>!it.gate||it.gate.ok);
    if(!sent.length)return;
    if(r.golden!==false)addGolden(r,sent);
    broadcast("alert",{rule:r.name,tf:r.tf,items:sent.slice(0,10),total:sent.length});
    const digest=sent.length>3,texts=digest?[digestText(r,sent)]:sent.map(it=>oneText(r,it)),pushes=digest?[digestPush(r,sent)]:sent.map(it=>onePush(r,it));
    if(r.channels.telegram&&tgConfigured())(async()=>{for(const t of texts){try{await sendTelegram(t,"rules",{rule:r.id});}catch(e){logErr(e);}await sleep(500);}})();
    if(r.channels.whatsapp&&waConfigured())sendWhatsApp(texts[0]).catch(logErr);
    if(r.channels.push&&db.subs.length)(async()=>{for(const p of pushes){try{await sendPush(p);}catch(e){logErr(e);}}})();
  }
  const dirWord=it=>it.dir==="up"?"↑":"↓";
  function oneText(r,it){return["🔔 NORDVEX · "+it.base+"/USDT",it.tf+" RSI "+dirWord(it)+" "+it.level+"  →  "+it.rsi.toFixed(1),"Price "+fmtPrice(it.price)+" · 24h "+(it.change24h>=0?"+":"")+(+it.change24h||0).toFixed(2)+"%",
    ...(it.also||[]).map(a=>"Also ✓ "+a.tf+" RSI "+a.v.toFixed(1)+(a.op==="above"?" ≥ ":" ≤ ")+a.level),it.flow?"Flow ✓ "+it.flow:null,it.mom?"Momentum ✓ "+it.mom:null,it.learn&&it.learn.ok?"Learned ✓ "+Math.round(it.learn.p*100)+"% chance of a real pump":null,it.gate&&!it.gate.skipped&&!it.learn&&it.gate.score!=null?"Quality ✓ Pump Lab "+it.gate.score+" · "+it.gate.conf.join(", "):null,it.volRatio!=null?"Volume ✓ "+r.vol.tf+" bar "+it.volRatio.toFixed(2)+"× its "+r.vol.len+"-bar average":null,"Rule: "+r.name,SITE?SITE+"/?coin="+it.symbol:null].filter(Boolean).join("\n");}
  function digestText(r,items){return["🔔 NORDVEX · "+items.length+" coins · "+r.name,...items.slice(0,25).map(it=>"• "+it.base+"  "+it.rsi.toFixed(1)+" "+dirWord(it)+"  "+fmtPrice(it.price)+(it.volRatio!=null?"  vol "+it.volRatio.toFixed(1)+"×":"")),items.length>25?"+ "+(items.length-25)+" more":null,SITE||null].filter(Boolean).join("\n");}
  const onePush=(r,it)=>({title:"NORDVEX · "+it.base+"/USDT",body:it.tf+" RSI "+dirWord(it)+" "+it.level+" → "+it.rsi.toFixed(1)+" · "+fmtPrice(it.price)+(it.also&&it.also.length?" · "+it.also.map(a=>a.tf+" "+a.v.toFixed(0)).join(", "):"")+(it.volRatio!=null?" · vol "+it.volRatio.toFixed(1)+"× avg":""),tag:r.id+":"+it.symbol,url:"/?coin="+it.symbol});
  const digestPush=(r,items)=>({title:"NORDVEX · "+items.length+" coins · "+r.name,body:items.slice(0,6).map(it=>it.base+" "+it.rsi.toFixed(0)).join(", ")+(items.length>6?" +"+(items.length-6)+" more":""),tag:r.id+":digest",url:"/"});

  /* ---- HTTP ------------------------------------------------------------------------------------ */
  const fails=new Map();
  function auth(req,res,next){
    const pin=process.env.ALERT_PIN;if(!pin)return res.status(503).json({error:"Alerts are locked: set ALERT_PIN in Railway Variables.",locked:true});
    const ip=req.ip||"?",now=Date.now(),f=fails.get(ip);
    if(f&&now<f.reset&&f.n>=8)return res.status(429).json({error:"Too many wrong PIN attempts — try again in a few minutes."});
    const a=Buffer.from(String(req.get("x-alert-pin")||"")),b=Buffer.from(pin);
    if(!(a.length===b.length&&crypto.timingSafeEqual(a,b))){const g=f&&now<f.reset?f:{n:0,reset:now+600000};g.n++;fails.set(ip,g);return res.status(401).json({error:"Wrong PIN.",pinRequired:true});}
    fails.delete(ip);next();
  }
  setInterval(()=>{const n=Date.now();for(const[k,v]of fails)if(n>v.reset)fails.delete(k);},60000).unref();
  const status=()=>({settings:db.settings,gateStat:db.gateStat,rules:db.rules,log:db.log.slice(0,40),telegram:{configured:tgConfigured(),last:last.telegram},whatsapp:{configured:waConfigured(),last:last.whatsapp},push:{subscribers:db.subs.length,last:last.push,ok:pushOk},durable,ready:ready(),site:SITE});
  app.get("/api/push/key",(_q,res)=>res.json({key:vapid.publicKey}));
  /* master switch (also driven by the "Futures only" toggle on the screener): applies to every alert */
  app.put("/api/alerts/settings",auth,(req,res)=>{const b=req.body||{};
    if("futuresOnly" in b)db.settings.futuresOnly=!!b.futuresOnly;
    if(b.gate&&typeof b.gate==="object"){const g=db.settings.gate||{};db.settings.gate={on:b.gate.on!==undefined?!!b.gate.on:g.on!==false,minScore:Math.round(clamp(b.gate.minScore,0,100,g.minScore??85)),minConfirm:Math.round(clamp(b.gate.minConfirm,0,5,g.minConfirm??2))};}
    if(b.learn&&typeof b.learn==="object"){const l=db.settings.learn||{};db.settings.learn={on:b.learn.on!==undefined?!!b.learn.on:l.on!==false,target:Math.round(clamp(b.learn.target,30,95,l.target??60)),good:Math.round(clamp(b.learn.good,2,50,l.good??8)),fiz:clamp(b.learn.fiz,.5,20,l.fiz??2),feats:Array.isArray(b.learn.feats)?b.learn.feats.map(String).slice(0,40):(l.feats||null),auto:b.learn.auto!==undefined?!!b.learn.auto:!!l.auto};if(ctx.onLearnSettings)ctx.onLearnSettings();}
    if("source" in b)db.settings.source=b.source==="spot"?"spot":"futures";
    if("goldenExpireH" in b){const h=Number(b.goldenExpireH);db.settings.goldenExpireH=[0,24,72,168,720].includes(h)?h:0;trackGolden();}
    save();broadcast("settings",db.settings);res.json({ok:true,...status()});});
  /* Golden Watchlist: reading is public (same data the live alert pop-ups already broadcast); changing it needs the PIN */
  app.get("/api/golden",(_q,res)=>res.json(goldPublic()));
  app.post("/api/golden/:symbol",auth,(req,res)=>{const sym=String(req.params.symbol||"").toUpperCase(),c=coins().get(sym);if(!c)return res.status(404).json({error:"Unknown coin."});
    if(db.golden.some(g=>g.symbol===sym))return res.json({ok:true,...goldPublic()});
    const now=Date.now(),p=c.price;db.golden.unshift({symbol:sym,base:c.base,addedAt:now,lastAt:now,count:1,rule:"Added manually",tf:"",dir:"",rsi:null,price:p,hi:p,lo:p,lastRule:"Added manually",lastRsi:null,lastTf:"",lastPrice:p,manual:true});
    if(db.golden.length>GOLD_MAX)db.golden.length=GOLD_MAX;save();broadcast("golden",goldPublic());res.json({ok:true,...goldPublic()});});
  app.delete("/api/golden/:symbol",auth,(req,res)=>{const sym=String(req.params.symbol||"").toUpperCase();db.golden=db.golden.filter(g=>g.symbol!==sym);save();broadcast("golden",goldPublic());res.json({ok:true,...goldPublic()});});
  app.delete("/api/golden",auth,(_q,res)=>{db.golden=[];save();broadcast("golden",goldPublic());res.json({ok:true,...goldPublic()});});
  app.get("/api/alerts",auth,(_q,res)=>res.json(status()));
  /* why did / didn't the alert rules fire on this coin? (used by the "why wasn't this coin caught?" checker) */
  function explain(c){
    return db.rules.map(r=>{
      const set=new Set(r.symbols),blocks=[],v=calc(c,r.tf),op=r.op||"above";
      if(!r.enabled)blocks.push("this alert is switched off");
      if(!inScope(r,c,set))blocks.push("the coin is outside this alert's coin scope");
      if((c.quoteVolume||0)<r.minQuoteVolume)blocks.push("24h volume $"+Math.round((c.quoteVolume||0)/1000)+"K is under this alert's minimum $"+Math.round(r.minQuoteVolume/1000)+"K");
      if(db.settings.futuresOnly&&!c.hasFutures)blocks.push("Futures only is ON and this coin has no futures contract");
      if(r.minMcap&&c.mcap>0&&c.mcap<r.minMcap)blocks.push("market cap is under this alert's minimum");
      if(r.maxMcap&&c.mcap>0&&c.mcap>r.maxMcap)blocks.push("market cap is above this alert's maximum");
      let note="";
      if(v!=null){
        if(op!=="below"&&v>=r.level)note="RSI "+tfLabel(r)+" is "+rv(v)+", already above "+r.level+". The alert only fires when RSI CROSSES "+r.level+" from below, so while it stays above it stays quiet.";
        else if(op!=="above"&&v<=r.level)note="RSI is "+rv(v)+", already below "+r.level+" (fires on a cross only).";
        else note="RSI "+tfLabel(r)+" is "+rv(v)+": it has not crossed "+r.level+" yet.";
      }
      if(flowOn(r)){const f=r.flow,p=[];if(f.runOn)p.push("volume above its "+f.len+"-bar average for "+f.run+"+ "+f.tf+" bars in a row");if(f.dOn)p.push("buy/sell delta ≥ "+f.dmin+"%");if(f.oiOn)p.push("OI 1h ≥ "+f.oimin+"%"+(c.oi1h!=null?" (now "+c.oi1h+"%)":" (no OI history for this coin)"));note+=" Also needs: "+p.join(", ")+" at the moment of the cross.";}
      if(momOn(r)){const m=r.mom,p=[];if(m.m60On)p.push("last 60 min move ≥ "+m.m60+"%");if(m.rngOn)p.push("candle size ≥ "+m.rng+"%");if(m.lowOn)p.push("≥ "+m.low+"% above the 3 h low");note+=" Also needs momentum: "+p.join(", ")+".";}
      if(r.vol&&r.vol.on)note+=" Also needs a volume check ("+(r.vol.tf||"")+" bar above its average) to pass at the moment of the cross.";
      const hs=(db.hits[c.symbol]||[]).filter(h=>h.rule===r.name).slice(-3).map(h=>({t:h.t,p:h.p}));
      return{rule:r.name,tf:r.tf,level:r.level,op,enabled:!!r.enabled,rsi:rv(v),blocks,note,hits:hs};
    });
  }
  const tfLabel=r=>String(r.tf||"").toUpperCase();
  /* public, read-only: the time and price of every alert that fired on one coin (the chart draws them) */
  app.get("/api/alerts/hits",(req,res)=>{const s=String(req.query.symbol||"").toUpperCase();if(!/^[A-Z0-9]{4,24}$/.test(s))return res.status(400).json({error:"Invalid symbol."});res.json({symbol:s,hits:(db.hits[s]||[]).map(h=>({t:h.t,p:h.p,tf:h.tf,held:!!h.held}))});});
  app.post("/api/alerts/rules",auth,(req,res)=>{try{if(db.rules.length>=30)throw Error("Maximum 30 alerts — delete one first.");const r=clean(req.body);db.rules.push(r);save();res.json({ok:true,rule:r,...status()});}catch(e){res.status(400).json({error:e.message});}});
  app.put("/api/alerts/rules/:id",auth,(req,res)=>{try{const i=db.rules.findIndex(r=>r.id===req.params.id);if(i<0)return res.status(404).json({error:"Alert not found."});const old=db.rules[i],b=req.body||{};
    /* a bare {enabled} body just toggles; anything else replaces the rule */
    const r=Object.keys(b).length===1&&"enabled" in b?{...old,enabled:!!b.enabled}:{...clean(b,old.id),createdAt:old.createdAt,...(old.managed?{managed:old.managed}:{})};forget(old.id);db.rules[i]=r;save();res.json({ok:true,rule:r,...status()});}catch(e){res.status(400).json({error:e.message});}});
  app.delete("/api/alerts/rules/:id",auth,(req,res)=>{const n=db.rules.length;db.rules=db.rules.filter(r=>r.id!==req.params.id);forget(req.params.id);save();res.json({ok:db.rules.length<n,...status()});});
  /* after a redeploy without a volume the file is gone: the browser re-sends its backup copy of the rules */
  app.post("/api/alerts/restore",auth,(req,res)=>{try{if(db.rules.length)return res.json({ok:true,restored:0,...status()});const list=Array.isArray(req.body?.rules)?req.body.rules.slice(0,30):[];let n=0;for(const x of list){try{db.rules.push({...clean(x),enabled:x.enabled!==false});n++;}catch{}}if(n)save();res.json({ok:true,restored:n,...status()});}catch(e){res.status(400).json({error:e.message});}});
  app.post("/api/alerts/test",auth,async(req,res)=>{
    const ch=req.body?.channel;
    try{
      if(ch==="telegram"){await sendTelegram("✅ NORDVEX test alert — Telegram is connected.","test");return res.json({ok:true,message:"Telegram test delivered — check your chat."});}
      if(ch==="whatsapp"){await sendWhatsApp("NORDVEX test alert — WhatsApp connected.");return res.json({ok:true,message:"WhatsApp test accepted."});}
      if(ch==="push"){if(!db.subs.length)return res.status(400).json({error:"No device is subscribed yet — tap “Enable notifications on this device” first."});
        const r=await sendPush({title:"NORDVEX test",body:"Notifications are working on this device ✅",tag:"nvx-test",url:"/"},req.body?.endpoint);
        if(!r.total)return res.status(400).json({error:"This device is not subscribed — tap “Enable notifications on this device”."});
        if(!r.ok)return res.status(502).json({error:last.push?.error||"The push service rejected the message."});
        return res.json({ok:true,message:"Test notification sent to "+r.ok+" device"+(r.ok>1?"s":"")+"."});}
      res.status(400).json({error:"Unknown channel."});
    }catch(e){res.status(502).json({error:e.message});}});
  app.post("/api/push/subscribe",auth,(req,res)=>{const s=req.body?.subscription||{};
    if(typeof s.endpoint!=="string"||!/^https:\/\//.test(s.endpoint)||s.endpoint.length>800||typeof s.keys?.p256dh!=="string"||typeof s.keys?.auth!=="string")return res.status(400).json({error:"Invalid push subscription."});
    const rec={endpoint:s.endpoint,keys:{p256dh:s.keys.p256dh,auth:s.keys.auth},ua:String(req.get("user-agent")||"").slice(0,120),at:Date.now()},i=db.subs.findIndex(x=>x.endpoint===s.endpoint);
    if(i>=0)db.subs[i]=rec;else{if(db.subs.length>=20)db.subs.shift();db.subs.push(rec);}save();res.json({ok:true,subscribers:db.subs.length});});
  app.post("/api/push/unsubscribe",auth,(req,res)=>{db.subs=db.subs.filter(x=>x.endpoint!==req.body?.endpoint);save();res.json({ok:true,subscribers:db.subs.length});});

  function upsertManaged(key,body){const old=db.rules.find(r=>r.managed===key);const r={...clean(body,old&&old.id),managed:key,createdAt:old?old.createdAt:Date.now(),enabled:old?old.enabled:true};
    if(old){forget(old.id);db.rules[db.rules.indexOf(old)]=r;}else{if(db.rules.length>=30)throw Error("Maximum 30 alerts.");db.rules.push(r);}save();return r;}
  function tgView(){
    const c=tgCfg(),now=Date.now();tgKeep();
    const cnt=(f,h)=>tgLog.filter(x=>f(x)&&now-x.t<h*3600000);
    const src=Object.entries(TG_SRC).map(([k,label])=>({key:k,label,off:!!c.off[k],muteUntil:c.mute[k]&&c.mute[k]>now?c.mute[k]:0,sent1h:cnt(x=>x.src===k&&!x.held,1).length,sent24h:cnt(x=>x.src===k&&!x.held,24).length,held24h:cnt(x=>x.src===k&&x.held,24).length}));
    const rules=db.rules.map(r=>({id:r.id,name:r.name,tf:r.tf,enabled:!!r.enabled,telegram:!!(r.channels&&r.channels.telegram),sent24h:cnt(x=>x.src==="rules"&&x.rule===r.id&&!x.held,24).length,sent1h:cnt(x=>x.src==="rules"&&x.rule===r.id&&!x.held,1).length}));
    return{configured:tgConfigured(),last:last.telegram,pausedUntil:c.pausedUntil&&c.pausedUntil>now?c.pausedUntil:0,sources:src,cap:c.cap||0,rules,total1h:cnt(x=>!x.held,1).length,total24h:cnt(x=>!x.held,24).length,held24h:cnt(x=>x.held,24).length,now};
  }
  app.get("/api/tg",auth,(_q,res)=>res.json(tgView()));
  app.put("/api/tg",auth,(req,res)=>{
    const b=req.body||{},c=tgCfg(),now=Date.now();
    if("pauseMin" in b){const m=Number(b.pauseMin);c.pausedUntil=m>0?now+Math.min(m,60*24*30)*60000:0;}
    if("cap" in b)c.cap=Math.max(0,Math.min(5000,Math.round(Number(b.cap)||0)));
    if(b.source&&TG_SRC[b.source]){
      if("on" in b){c.off[b.source]=!b.on;if(b.on)delete c.mute[b.source];}
      if("muteMin" in b){const m=Number(b.muteMin);if(m>0)c.mute[b.source]=now+Math.min(m,60*24*30)*60000;else delete c.mute[b.source];}
    }
    if(b.rule){const r=db.rules.find(x=>x.id===b.rule);if(r&&"telegram" in b){r.channels={...(r.channels||{}),telegram:!!b.telegram};}if(r&&"enabled" in b)r.enabled=!!b.enabled;}
    if(b.allRulesTelegram!==undefined)for(const r of db.rules)r.channels={...(r.channels||{}),telegram:!!b.allRulesTelegram};
    save();res.json(tgView());});
  return{sendPush,purge:ex=>{let n=0;const bad=g=>ex(g.symbol||g.sym);const g0=db.golden.length;db.golden=db.golden.filter(g=>!bad(g));n+=g0-db.golden.length;for(const k of Object.keys(db.hits))if(ex(k)){delete db.hits[k];n++;}const l0=db.log.length;db.log=db.log.filter(x=>!ex(x.symbol));n+=l0-db.log.length;if(n){save();try{broadcast("golden",goldPublic());}catch{}}return n;},evaluate,reseed,explain,status,upsertManaged,rules:()=>db.rules,settings:()=>db.settings,sendTelegram,auth,golden:()=>db.golden,allHits:()=>db.hits,hitsOf:s=>(db.hits[s]||[]).map(h=>({t:h.t,p:h.p,tf:h.tf,held:!!h.held,rule:h.rule}))};
}
