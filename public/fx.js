/* NvxFx: market mood colour (red = bearish, green = bullish, teal = neutral), the golden flash when a good coin shows up,
   and the voice (speaks the coin name when a coin is listed / delisted, and when a good coin appears).
   The animations (scatter, Golden tab, GL page background, HD view) read the colour from here every frame. */
(()=>{
const NEUTRAL=[38,226,190],BULL=[34,236,148],BEAR=[255,72,96],GOLD=[255,196,64];
const $=id=>document.getElementById(id);
const lerp=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);
let mood="neutral",score=50,cur=NEUTRAL.slice(),flashUntil=0,flashLen=1,hold=0,btcDump=false;

/* ---- mood: average RSI (1h and 4h) over every coin (BTC is only shown as a warning, it does not change the mood). Hysteresis keeps it from flickering. ---- */
function readMood(){
  const list=typeof coins!=="undefined"?[...coins.values()]:[];
  let s=0,n=0;for(const c of list){const a=c.rsis&&c.rsis["1h"],b=c.rsis&&c.rsis["4h"];if(Number.isFinite(a)&&Number.isFinite(b)){s+=(a+b)/2;n++;}}
  if(n<30)return;
  score=s/n;
  if(mood==="bearish")mood=score>47?"neutral":"bearish";
  else if(mood==="bullish")mood=score<51?"neutral":"bullish";
  else mood=score<43?"bearish":score>55?"bullish":"neutral";
}
let btcInfo=null;
async function readBtc(){try{const r=await fetch("/api/buyzone",{cache:"no-store"});if(r.ok){const d=await r.json();btcInfo=d.market||null;btcDump=!!(btcInfo&&btcInfo.on);}}catch{}}
const target=()=>mood==="bearish"?BEAR:mood==="bullish"?BULL:NEUTRAL;

/* ---- the colour every animation uses (eased towards the mood colour, pushed towards gold during a flash) ---- */
function flashAmt(){const t=Date.now();return t>=flashUntil?0:Math.pow((flashUntil-t)/flashLen,.6);}
function rgb(){
  cur=lerp(cur,target(),.04);
  const f=Math.max(flashAmt(),hold),c=f>0?lerp(cur,GOLD,Math.min(1,f)):cur;
  return[Math.round(c[0]),Math.round(c[1]),Math.round(c[2])];
}
const boost=()=>1+flashAmt()*.9+hold*.25;

function flash(ms=9000){flashLen=ms;flashUntil=Date.now()+ms;window.dispatchEvent(new Event("nvx-flash"));}

/* ---- voice (browser speech, no files). Needs one tap on the page before browsers allow sound. ---- */
let voiceOn=true;try{voiceOn=localStorage.getItem("nvx-voice")!=="off";}catch{}
const vbtn=$("voice");
function paintVoice(){if(vbtn){vbtn.textContent=voiceOn?"🗣 Voice":"🤐 Voice off";vbtn.classList.toggle("muted-on",!voiceOn);vbtn.title=voiceOn?"Voice on: says the coin name when a coin is listed or delisted, and when a good coin appears (click to mute)":"Voice off (click to turn on)";}}
function speak(text,force){
  if(!voiceOn&&!force)return false;
  try{if(!("speechSynthesis"in window))return false;const u=new SpeechSynthesisUtterance(text);u.lang="en-US";u.rate=.95;u.pitch=1;u.volume=1;
    const q=speechSynthesis;if(q.paused)q.resume();if(q.speaking&&q.pending)q.cancel();q.speak(u);if(q.paused)q.resume();return true;}catch{return false;}
}
const say=(base)=>String(base||"").replace(/[0-9]+/g,m=>" "+m+" ").replace(/([A-Z])(?=[A-Z])/g,"$1 ").trim();   // "PEPE" -> "P E P E" is worse than the word, so only split digits
const names=(items,key="base")=>{const b=items.map(x=>String(x[key]||x).replace(/USDT$/,"")),h=b.slice(0,3).join(", ");return b.length>3?h+" and "+(b.length-3)+" more":b.length===2?b.join(" and "):h;};
if(vbtn)vbtn.onclick=()=>{voiceOn=!voiceOn;try{localStorage.setItem("nvx-voice",voiceOn?"on":"off");}catch{}paintVoice();if(voiceOn)speak("Voice on",true);else try{speechSynthesis.cancel();}catch{}};
paintVoice();

/* coin added / delisted: wrap the existing handlers so their toast + chime keep working */
function hook(){
  const oldNew=window.onNewCoins;
  if(oldNew&&!oldNew.__fx){window.onNewCoins=function(items){oldNew.apply(this,arguments);if(items&&items.length)speak("New coin listed. "+names(items));};window.onNewCoins.__fx=1;}
  const TL=window.NvxTL;
  if(TL&&TL.onListing&&!TL.onListing.__fx){const o=TL.onListing;TL.onListing=function(events){o.apply(this,arguments);const gone=(events||[]).filter(e=>e.type==="removed");if(gone.length)speak("Coin delisted. "+names(gone));};TL.onListing.__fx=1;}
}

/* a good coin appeared (BEST BUY, 2nd Leg or an Early Pump hit): golden light + sound + voice */
function good(kind,items){
  flash(10000);
  if(window.NvxSound)NvxSound.goodChime();
  const w={buy:"Best buy zone",leg:"Second leg",radar:"Early pump",ai:"Nextra A I buy zone",aiadd:"Nextra A I added"}[kind]||"Good coin";
  speak(w+". "+names(items));
}

window.NvxFx={rgb,boost,flash,good,speak,btc:()=>btcInfo,mood:()=>mood,score:()=>score,setHold:v=>{hold=Math.max(0,Math.min(1,v));},names,
  voiceOn:()=>voiceOn,colors:{neutral:NEUTRAL,bull:BULL,bear:BEAR,gold:GOLD}};

addEventListener("load",hook);setTimeout(hook,1500);setTimeout(hook,5000);
setInterval(readMood,4000);setInterval(readBtc,15000);setTimeout(()=>{readMood();readBtc();},2500);
})();
