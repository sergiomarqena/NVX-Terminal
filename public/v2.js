/* V2 "lab terminal" extras: the telemetry strip above the top bar (UTC clock, session timer, feed status, an ECG trace) and the boot screen
   shown when V2 is switched on. Everything here is inert unless data-theme="v2" (the CSS hides #v2-strip / #v2-boot otherwise). */
(()=>{
const root=document.documentElement,T0=Date.now(),pad=n=>String(n).padStart(2,"0");
const on=()=>root.getAttribute("data-theme")==="v2";
let strip=null,timer=null;
function build(){
  if(strip)return;
  strip=document.createElement("div");strip.id="v2-strip";strip.setAttribute("aria-hidden","true");
  strip.innerHTML='<span><b>NORDVEX</b> LAB · V2</span><span class="hide-s">UTC <b id="v2-utc">--:--:--</b></span><span class="hide-s">LOCAL <b id="v2-loc">--:--:--</b></span><span>T+<b id="v2-up">00:00:00</b></span><span id="v2-feed"><span class="dot"></span><b>FEED</b></span><span class="sp"></span><span class="hide-s amb">RSI-14 · WILDER</span><svg viewBox="0 0 92 16" preserveAspectRatio="none"><path d="M0 8H18L22 8 25 2 29 14 33 8H50L54 8 57 4 60 11 63 8H92"/></svg>';
  document.body.insertBefore(strip,document.body.firstChild);
}
function tick(){
  if(!on()||!strip)return;
  const n=new Date(),u=Math.floor((Date.now()-T0)/1000),$=id=>document.getElementById(id);
  $("v2-utc").textContent=pad(n.getUTCHours())+":"+pad(n.getUTCMinutes())+":"+pad(n.getUTCSeconds());
  $("v2-loc").textContent=pad(n.getHours())+":"+pad(n.getMinutes())+":"+pad(n.getSeconds());
  $("v2-up").textContent=pad(Math.floor(u/3600))+":"+pad(Math.floor(u/60)%60)+":"+pad(u%60);
  const c=document.getElementById("connection"),t=c?c.textContent.trim():"",live=/live/i.test(t),f=$("v2-feed");
  f.className=live?"on":/connect|load/i.test(t)?"amb":"off";f.lastChild.textContent=(live?"FEED LIVE":t?"FEED "+t.toUpperCase():"FEED —");
}
function sync(){
  if(!on()&&document.body.classList.contains("tab-depth")&&window.NvxSetTab)NvxSetTab("screener");
  if(on()){build();if(!timer)timer=setInterval(tick,1000);tick();}
  else if(timer){clearInterval(timer);timer=null;}
}
const LINES=[["NORDVEX//LAB  V2   — cold boot",0],["<i>[ OK ]</i> mounting market feed ............. MEXC FUTURES",1],["<i>[ OK ]</i> calibrating RSI(14) · Wilder smoothing",1],["<i>[ OK ]</i> loading order-block engine ........ NEXTRA",1],["<i>[ OK ]</i> aligning phosphor display .......... 24 px grid",1],["<u>[ .. ]</u> scientist mode: <u>ON</u>",1],["> READY<em>_</em>",0]];
function boot(){
  if(window.matchMedia&&matchMedia("(prefers-reduced-motion: reduce)").matches)return;
  let el=document.getElementById("v2-boot");if(el)el.remove();
  el=document.createElement("div");el.id="v2-boot";el.className="show";const pre=document.createElement("pre");el.appendChild(pre);document.body.appendChild(el);
  let i=0,done=false;const end=()=>{if(done)return;done=true;el.classList.add("out");setTimeout(()=>el.remove(),380);};
  el.onclick=end;
  (function step(){if(done)return;if(i>=LINES.length){setTimeout(end,520);return;}pre.innerHTML+=(i?"\n":"")+LINES[i][0];i++;setTimeout(step,170);})();
}
window.NvxV2={boot};
window.addEventListener("nvx-theme",sync);sync();
})();
