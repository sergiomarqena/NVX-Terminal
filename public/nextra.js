/* NEXTRA terminal: one big coin, BUY / SELL, a heartbeat while the paper trade runs, golden lights when it closes in profit, then WAITING FOR NEW COIN.
   Data comes from /api/nextra (polled every ~1.2 s while this tab is open). Click the coin or "History" for past trades. */
(()=>{
const root=document.getElementById("nx");if(!root)return;
const $=id=>document.getElementById(id),esc=s=>String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const note=m=>{if(window.NvxSound)NvxSound.toast("<b>"+esc(m)+"</b>",null,6000);};
const pct=(v,d=2)=>v==null||!Number.isFinite(v)?"—":(v>=0?"+":"")+v.toFixed(d)+"%";
const price=p=>p>=100?p.toFixed(2):p>=1?p.toFixed(4):p>=.01?p.toFixed(5):Number(p).toPrecision(4);
const dur=s=>{s=Math.max(0,Math.round(s));return s>=60?Math.floor(s/60)+"m "+String(s%60).padStart(2,"0")+"s":s+"s";};
let S=null,off=0,poll=null,frame=null,vis=false,snd=true,cur={mode:"wait"},demo=null,first=true,busy=false,shownRes=null,disp=0;
try{snd=localStorage.getItem("nvx-nx-snd")!=="0";}catch{}

/* ---- sound (tiny synth beeps; browsers only allow it after a first click) ---- */
let ac=null;
function tone(seq){if(!snd)return;try{ac=ac||new(window.AudioContext||window.webkitAudioContext)();let t=ac.currentTime+.02;for(const[f,d,v,ty]of seq){const o=ac.createOscillator(),g=ac.createGain();o.type=ty||"sine";o.frequency.value=f;g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(v||.12,t+.02);g.gain.exponentialRampToValueAtTime(.0001,t+d);o.connect(g);g.connect(ac.destination);o.start(t);o.stop(t+d+.02);t+=d*.8;}}catch{}}
const snd_={long:()=>tone([[520,.14,.1,"triangle"],[780,.2,.12,"triangle"]]),short:()=>tone([[640,.14,.1,"triangle"],[400,.22,.12,"triangle"]]),win:()=>tone([[660,.16],[880,.16],[1320,.5,.12]]),loss:()=>tone([[300,.3,.08,"sine"]])};

/* ---- DOM ---- */
root.innerHTML='<canvas class="nx-fx" id="nx-fx"></canvas><i class="nx-c a"></i><i class="nx-c b"></i><i class="nx-c c"></i><i class="nx-c d"></i><div class="nx-gold"></div><div class="nx-flash"></div>'+
'<div class="nx-hud"><span><span class="nx-led"></span><b>NEXTRA</b> // fast long·short terminal · MEXC futures · <span id="nx-st">connecting…</span></span><span class="nx-btns"><button id="nx-pw" title="Switch NEXTRA on / off">⏻ Off</button><button id="nx-hb" title="Past trades">History</button><button id="nx-sb">Settings</button><button id="nx-db" title="Preview the screen">▶ Demo</button><button id="nx-sn" title="Sound">🔊</button></span></div>'+
'<div class="nx-stage" id="nx-stage" hidden><i class="nx-ring"></i><i class="nx-ring r2"></i><i class="nx-ring r3"></i><div class="nx-side" id="nx-side">BUY</div><div class="nx-coin" id="nx-coin">—</div><div class="nx-sub" id="nx-sub"></div>'+
'<svg class="nx-ecg" viewBox="0 0 300 60" preserveAspectRatio="none"><path pathLength="100" d="M0 30H70L82 30L92 8L104 52L114 30H168L178 30L188 22L198 30H300"/><path class="hot" pathLength="100" d="M0 30H70L82 30L92 8L104 52L114 30H168L178 30L188 22L198 30H300"/></svg><div class="nx-pnl" id="nx-pnl">+0.00%</div>'+
'<div class="nx-met"><span>Entry<b id="nx-en">—</b></span><span>Now<b id="nx-no">—</b></span><span>Time<b id="nx-ti">—</b></span><span>Best<b id="nx-be">—</b></span></div>'+
'<div class="nx-gauge"><i id="nx-gp"></i></div><div class="nx-gl"><span id="nx-gs">STOP</span><span id="nx-gt">TARGET</span></div><div class="nx-oth" id="nx-oth"></div></div>'+
'<div class="nx-wait" id="nx-wait"><div class="nx-rw"><div class="nx-radar"></div></div><h2>WAITING FOR NEW COIN</h2><p id="nx-wp"></p></div>'+
'<div class="nx-res" id="nx-res" hidden><div class="t1" id="nx-r1"></div><div class="t2" id="nx-r2"></div><div class="t3" id="nx-r3"></div></div>'+
'<div class="nx-off" id="nx-off" hidden><h2>NEXTRA IS OFF</h2><p>Scans every MEXC USDT perpetual about every 2 seconds and gives a fast BUY (long) or SELL (short) the moment a coin starts to move with a volume jump. Every signal is a paper trade - nothing is ever ordered on MEXC - so the win rate you see is the real measured one, after fees and slippage.</p><button id="nx-on">Switch NEXTRA on</button></div>'+
'<aside class="nx-pn" id="nx-hist" hidden></aside><aside class="nx-pn" id="nx-set" hidden></aside>';

/* ---- golden sparks ---- */
const cv=$("nx-fx"),cx=cv.getContext("2d");let parts=[],raf=0;
function burst(){const r=root.getBoundingClientRect(),dp=Math.min(2,devicePixelRatio||1);cv.width=r.width*dp;cv.height=r.height*dp;parts=[];
  for(let i=0;i<140;i++){const a=Math.random()*Math.PI*2,s=(2+Math.random()*7)*dp;parts.push({x:cv.width/2,y:cv.height/2,vx:Math.cos(a)*s,vy:Math.sin(a)*s-1.2*dp,l:1,d:.006+Math.random()*.012,r:(1+Math.random()*2.6)*dp,h:42+Math.random()*14});}
  cancelAnimationFrame(raf);const go=()=>{cx.clearRect(0,0,cv.width,cv.height);parts=parts.filter(p=>p.l>0);for(const p of parts){p.x+=p.vx;p.y+=p.vy;p.vy+=.04*dp;p.vx*=.992;p.l-=p.d;cx.globalAlpha=Math.max(0,p.l);cx.fillStyle="hsl("+p.h+",100%,"+(58+p.l*22)+"%)";cx.shadowColor="#ffd24a";cx.shadowBlur=10*dp;cx.beginPath();cx.arc(p.x,p.y,p.r,0,7);cx.fill();}
    if(parts.length)raf=requestAnimationFrame(go);else cx.clearRect(0,0,cv.width,cv.height);};go();}

/* ---- modes ---- */
const setMode=(m,extra={})=>{cur={mode:m,...extra};root.dataset.mode=m;root.dataset.side=extra.t?(extra.t.side==="LONG"?"long":"short"):"";
  $("nx-stage").hidden=m!=="trade";$("nx-wait").hidden=m!=="wait";$("nx-res").hidden=m!=="result";if(m!=="result")root.dataset.res="";};
function startTrade(t){setMode("trade",{id:t.id,t});disp=t.net||0;$("nx-side").textContent=t.side==="LONG"?"BUY":"SELL";$("nx-coin").textContent=t.base;
  $("nx-sub").textContent=t.base+"/USDT PERP"+(t.strength?" · strength "+t.strength:"");$("nx-en").textContent=price(t.entry);
  $("nx-gs").textContent="STOP −"+t.sl+"%";$("nx-gt").textContent="TARGET +"+t.tp+"%";(t.side==="LONG"?snd_.long:snd_.short)();}
function showResult(c){const win=c.net>0;setMode("result",{id:c.id,until:Date.now()+7200});root.dataset.res=win?"win":"loss";
  $("nx-r1").textContent=win?"PROFIT BOOKED":"TRADE CLOSED";$("nx-r2").textContent=pct(c.net);
  $("nx-r3").textContent=c.base+" "+(c.side==="LONG"?"BUY":"SELL")+" · "+String(c.reason||"").toLowerCase()+" · "+dur(c.dur||0);
  void root.offsetWidth;if(win){burst();snd_.win();}else snd_.loss();}
const setWait=()=>{setMode("wait");};

/* ---- one server answer ---- */
function apply(d){
  S=d;off=d.serverTime-Date.now();const set=d.settings,st=d.status;
  root.dataset.live=set.enabled&&st.running?"1":"0";
  $("nx-off").hidden=!!set.enabled;$("nx-pw").textContent=set.enabled?"⏻ On":"⏻ Off";$("nx-pw").classList.toggle("on",!!set.enabled);
  $("nx-st").textContent=!set.enabled?"switched off":st.error?"error: "+st.error:st.note?st.note:(st.watching||0)+" coins · "+(st.since==null?"…":st.since+"s ago")+" · "+(st.signals||0)+" signals";
  const w=d.watch||[];
  $("nx-wp").textContent=set.enabled?(w.length?"confirming "+w.map(x=>x.base+" "+(x.side==="LONG"?"↑":"↓")+" "+Math.min(x.age,x.dec)+"/"+x.dec+"s").join(" · ")+" — only entries that hold are traded":"scanning "+(st.watching||0)+" perpetuals · "+(d.stats.day.n?d.stats.day.n+" trades in 24 h · "+d.stats.day.win+"% won":"no trades yet")):"";
  if(demo)return;
  const open=d.open;
  if(cur.mode==="trade"){const t=open.find(x=>x.id===cur.id);if(t)cur.t=t;else{const c=d.lastClosed&&d.lastClosed.id===cur.id?d.lastClosed:{...cur.t,net:cur.t.net,reason:"closed",dur:(Date.now()+off-cur.t.t0)/1000};shownRes=c.id;showResult(c);}}
  if(cur.mode==="wait"){
    if(open.length)startTrade(open[0]);
    else if(first&&d.lastClosed&&d.serverTime-d.lastClosed.t1<9000&&shownRes!==d.lastClosed.id){shownRes=d.lastClosed.id;showResult(d.lastClosed);}
  }
  if(cur.mode==="result"&&Date.now()>cur.until)open.length?startTrade(open[0]):setWait();
  first=false;
  const oth=$("nx-oth");oth.innerHTML=cur.mode==="trade"?open.filter(x=>x.id!==cur.id).map(x=>'<button class="'+(x.side==="LONG"?"l":"s")+'" data-id="'+esc(x.id)+'">'+esc(x.base)+" "+(x.side==="LONG"?"BUY":"SELL")+" "+pct(x.net)+"</button>").join(""):"";
}
async function load(){if(busy)return;busy=true;try{const r=await fetch("/api/nextra",{cache:"no-store"});if(r.ok)apply(await r.json());}catch{}busy=false;}

/* ---- animation frame: clock, easing, gauge ---- */
function tick(){
  const t=demo?demo.t:cur.t;
  if(cur.mode==="trade"&&t){
    const now=Date.now()+off,tgt=t.net;disp+=(tgt-disp)*.12;const el=$("nx-pnl");el.textContent=pct(disp);el.classList.toggle("neg",disp<0);el.classList.toggle("pos",disp>=0);
    $("nx-no").textContent=price(t.now);$("nx-ti").textContent=dur((demo?demo.el:(now-t.t0)/1000))+(t.maxHold?" / "+Math.round(t.maxHold/60)+"m":"");$("nx-be").textContent=pct(t.mfe);
    const lo=-t.sl,hi=t.tp,x=Math.max(0,Math.min(1,(t.gross-lo)/(hi-lo)));$("nx-gp").style.left=(x*100)+"%";
  }
  if(cur.mode==="result"&&!demo&&Date.now()>cur.until&&S){S.open.length?startTrade(S.open[0]):setWait();}
  frame=requestAnimationFrame(tick);
}

/* ---- demo (client side only) ---- */
function runDemo(){
  if(demo)return;const seqs=[{base:"SOL",side:"LONG",entry:142.31,path:[0,.05,.14,.22,.31,.52,.74,.92],sl:.5,tp:.8,strength:81},{base:"DOGE",side:"SHORT",entry:.18342,path:[0,.08,.18,.3,.46,.61,.88],sl:.5,tp:.8,strength:74}];
  let i=0;const next=()=>{if(i>=seqs.length){demo=null;setWait();load();return;}
    const q=seqs[i++],t={id:"demo"+i,base:q.base,side:q.side,t0:0,entry:q.entry,now:q.entry,net:0,gross:0,mfe:0,mae:0,tp:q.tp,sl:q.sl,strength:q.strength,maxHold:900};
    demo={t,el:0};startTrade(t);let k=0;const iv=setInterval(()=>{if(!demo){clearInterval(iv);return;}
      const g=q.path[Math.min(k,q.path.length-1)];t.gross=g;t.net=g-.08;t.mfe=Math.max(t.mfe,g);t.now=q.entry*(1+(q.side==="LONG"?g:-g)/100);demo.el+=1.3;k++;
      if(k>=q.path.length+1){clearInterval(iv);showResult({id:t.id,base:t.base,side:t.side,net:t.net,reason:"target",dur:demo.el});setTimeout(next,7600);}},1300);};
  next();}

/* ---- panels ---- */
const closePanels=()=>{$("nx-hist").hidden=true;$("nx-set").hidden=true;};
const tm=t=>new Date(t).toLocaleString("en-GB",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit",second:"2-digit"});
const mini=a=>!a||!a.n?"—":a.n+" spikes · "+a.win+"% won · avg "+pct(a.avg);
function learnBox(L){
  if(!L)return"";const T=L.tune;let h='<h3>Self-learning</h3><p class="note"><b>'+L.tracked+'</b> confirmed spikes tracked (need '+L.need+' for the first full study) · '+L.active+' being watched now · '+L.rejected+' rejected by the confirmation filter so far.</p>';
  if(T){h+='<p class="note">'+esc(T.msg||"")+'</p>';
    if(T.cur)h+='<p class="note">Current settings → old part: '+mini(T.cur.train)+' · unseen newest part: '+mini(T.cur.test)+'</p>';
    if(T.best){const b=T.best;h+='<p class="note">Best found → old part: '+mini(b.train)+' · <b>unseen newest part: '+mini(b.test)+'</b></p><p class="note">move ≥'+b.set.minMove+'% · z ≥'+b.set.minZ+' · volume ≥'+b.set.minVolx+'× · pullback ≤'+b.set.maxPull+' · continuation ≥'+b.set.minCont+'% · turnover ≥ $'+Math.round(b.set.minVol/1000)+'K · target '+b.set.tp+'% · stop '+b.set.sl+'% · max '+b.set.maxHoldMin+' min</p>'+(T.proven?'<p class="note"><b>✓ Proven on unseen data.</b></p>':"");}
    h+='<p class="note">Studied '+tm(T.t)+(T.applied?' · applied '+tm(T.applied):'')+'.</p>';}
  else h+='<p class="note">Not studied yet. It runs by itself every ~25 min once enough spikes are tracked.</p>';
  if(L.recent&&L.recent.length)h+='<p class="note">Latest spikes NOT traded: '+L.recent.map(x=>esc(x.base)+' '+(x.side==="LONG"?"↑":"↓")+' '+pct(x.r60)+' — '+esc(x.why||"")).join(' · ')+'</p>';
  return h+'<p><button class="go" id="nx-lrn">'+(L.tuning?'Studying…':'Learn now')+'</button> '+(T&&T.best?'<button class="go" id="nx-app">Apply best setting</button>':'')+'</p>';
}
async function openHistory(){
  closePanels();const p=$("nx-hist");p.hidden=false;p.innerHTML='<button class="nx-x" data-x>Close</button><h3>History</h3><p class="note">Loading…</p>';
  try{const d=await(await fetch("/api/nextra/history?limit=120",{cache:"no-store"})).json(),s=d.stats;
    const card=(t,a)=>'<div><span>'+t+'</span><b>'+(a.n?a.win+'% won':'—')+'</b><span>'+a.n+' trades · avg '+(a.avg==null?'—':pct(a.avg))+' · total '+pct(a.sum,1)+'</span></div>';
    p.innerHTML='<button class="nx-x" data-x>Close</button><h3>History · paper trades</h3><div class="nx-st">'+card("Last 24 h",s.day)+card("All time",s.all)+card("BUY (long)",s.long)+card("SELL (short)",s.short)+'</div>'+
      '<p class="note">Net = after fees and slippage (set in Settings). These are simulated trades from the live data: they show what the signals really did, not a promise of what comes next. Judge it after 100+ trades.</p>'+
      learnBox(S&&S.learn)+(d.insights.length?'<h3>What the data says so far</h3>'+d.insights.map(i=>'<p class="note">• '+esc(i.label)+' ≥ <b>'+i.th+'</b>: '+i.hi.win+'% won (avg '+pct(i.hi.avg)+', '+i.hi.n+' trades) vs '+i.lo.win+'% below (avg '+pct(i.lo.avg)+', '+i.lo.n+')</p>').join(""):"")+
      (d.closed.length?'<div class="tw"><table><thead><tr><th>Time</th><th>Coin</th><th></th><th>In</th><th>Out</th><th>Net</th><th>Why</th><th>Held</th></tr></thead><tbody>'+d.closed.map(c=>'<tr><td>'+tm(c.t1)+'</td><td><b>'+esc(c.base)+'</b></td><td class="'+(c.side==="LONG"?"lg":"sh")+'">'+(c.side==="LONG"?"BUY":"SELL")+'</td><td>'+price(c.entry)+'</td><td>'+price(c.exit)+'</td><td class="'+(c.net>0?"p":"n")+'">'+pct(c.net)+'</td><td>'+esc(String(c.reason).toLowerCase())+'</td><td>'+dur(c.dur)+'</td></tr>').join("")+'</tbody></table></div>':'<p class="note">No closed trades yet.</p>');
  }catch{p.innerHTML='<button class="nx-x" data-x>Close</button><h3>History</h3><p class="note">Could not load.</p>';}
}
const FORM=[["Switch"],["enabled","NEXTRA is ON","","b"],["telegram","Telegram: new signal","","b"],["tgClose","Telegram: when a trade closes","","b"],["maxPerHour","Max Telegram signals per hour","0 = no limit","n"],["auto","Learner applies a setting by itself when it is proven on unseen data","max once per 3 h","b"],
["What counts as a signal"],["long","BUY (long) signals","","b"],["short","SELL (short) signals","","b"],["majors","Include BTC and ETH","","b"],["minVol","Min 24h turnover ($)","skips thin coins","n"],["minMove","Min move in the last 60 s (%)","","n"],["majorScale","…for BTC / ETH use this share of it","0.4 = 40 %","n"],["minZ","Move vs the coin's normal wiggle (z)","higher = fewer, stronger","n"],["minVolx","Volume jump (× its normal)","","n"],["maxPre","Max run-up in the minutes before (%)","lower = earlier only","n"],["minCont","Confirmation: still moved at least (%) after 16 s","0 = must not have reversed","n"],["maxPull","Confirmation: max pullback share of the spike","0.35 = gave back at most 35 %","n"],
["How a paper trade closes"],["tp","Take profit (%)","","n"],["sl","Stop (%)","","n"],["fadeArm","Trailing exit starts after +(%)","","n"],["fadeFrac","Close if it gives back this share of its best","0.45 = 45 %","n"],["stallSec","No follow-through after (s)","","n"],["maxHoldMin","Max hold (min)","","n"],["cost","Fees + slippage, round trip (%)","","n"],
["Limits"],["cooldownMin","Same coin again after (min)","","n"],["maxOpen","Max open trades","","n"],["maxPerMin","Max new trades per minute","","n"],["pollMs","Check every (ms)","1000 - 10000","n"]];
function openSettings(){
  closePanels();const p=$("nx-set"),s=S&&S.settings||{};p.hidden=false;
  p.innerHTML='<button class="nx-x" data-x>Close</button><h3>NEXTRA settings</h3><div class="nx-fm">'+FORM.map(f=>f.length===1?'<h4>'+f[0]+'</h4>':'<label for="nxs-'+f[0]+'">'+f[1]+(f[2]?'<small>'+f[2]+'</small>':'')+'</label><input id="nxs-'+f[0]+'" '+(f[3]==="b"?'type="checkbox"'+(s[f[0]]?' checked':''):'type="number" step="any" value="'+(s[f[0]]??'')+'"')+'>').join("")+
    '</div><button class="go" id="nx-save">Save</button><span class="nx-msg" id="nx-sm"></span><p class="note">Changing settings needs your alert PIN. Nothing here ever places a real order.</p>';
}
async function save(body){
  if(!window.NvxCall){note("Open the Golden tab once, then try again.");return null;}
  const d=await window.NvxCall("PUT","/api/nextra/settings",body);if(d){apply(d);}return d;}
root.addEventListener("click",async e=>{
  const t=e.target;
  if(t.closest("[data-x]")){closePanels();return;}
  if(t.closest("#nx-pw")){if(S)await save({enabled:!S.settings.enabled});return;}
  if(t.closest("#nx-on")){await save({enabled:true});return;}
  if(t.closest("#nx-hb")){openHistory();return;}
  if(t.closest("#nx-lrn")){if(!window.NvxCall){note("Open the Golden tab once, then try again.");return;}t.closest("#nx-lrn").textContent="Studying…";const d=await window.NvxCall("POST","/api/nextra/tune");if(d)apply(d);openHistory();return;}
  if(t.closest("#nx-app")){const d=window.NvxCall?await window.NvxCall("POST","/api/nextra/tune/apply"):null;if(d){apply(d);note("Learned setting applied.");}openHistory();return;}
  if(t.closest("#nx-sb")){openSettings();return;}
  if(t.closest("#nx-db")){runDemo();return;}
  if(t.closest("#nx-sn")){snd=!snd;try{localStorage.setItem("nvx-nx-snd",snd?"1":"0");}catch{}$("nx-sn").textContent=snd?"🔊":"🔇";if(snd)snd_.long();return;}
  if(t.closest("#nx-save")){const b={};for(const f of FORM){if(f.length===1)continue;const el=$("nxs-"+f[0]);if(!el)continue;b[f[0]]=f[3]==="b"?el.checked:Number(el.value);}
    const d=await save(b);if(d){const m=$("nx-sm");if(m){m.textContent="Saved ✓";setTimeout(()=>{m.textContent="";},2500);}}return;}
  const o=t.closest(".nx-oth button");if(o&&S){const x=S.open.find(y=>y.id===o.dataset.id);if(x)startTrade(x);return;}
  if(t.closest("#nx-stage")){openHistory();}
});
$("nx-sn").textContent=snd?"🔊":"🔇";

/* ---- show / hide (the tab only polls while it is open) ---- */
window.NvxNX={show(){if(vis)return;vis=true;first=true;load();if(innerWidth<700)setTimeout(()=>root.scrollIntoView({block:"start"}),60);poll=setInterval(load,1200);frame=requestAnimationFrame(tick);},
  hide(){vis=false;clearInterval(poll);cancelAnimationFrame(frame);cancelAnimationFrame(raf);closePanels();}};
setWait();
})();
