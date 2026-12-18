/* Telegram control center: one place for every Telegram message the screener can send.
   Master pause (timed), one switch per source (optionally timed), per-rule switches, optional hourly cap, and a 24 h count. */
(()=>{
const $=id=>document.getElementById(id);
const esc=s=>String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
let T=null,timer=null,busy=false;
const hm=t=>new Date(t).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"});
const left=t=>{const m=Math.max(0,Math.round((t-Date.now())/60000));return m>=60?Math.floor(m/60)+" h "+(m%60)+" min":m+" min";};
function pin(){let p="";try{p=localStorage.getItem("nvx-pin")||"";}catch{}if(!p){p=(prompt("Enter your alert PIN:")||"").trim();}return p;}
async function api(method,body){
  const p=pin();if(!p)return null;
  try{const r=await fetch("/api/tg",{method,headers:{"content-type":"application/json","x-alert-pin":p},body:body?JSON.stringify(body):undefined,cache:"no-store"});
    if(r.status===401){try{localStorage.removeItem("nvx-pin");}catch{}msg("Wrong PIN, nothing changed.");return null;}
    const txt=await r.text();let d=null;try{d=JSON.parse(txt);}catch{}
    if(!r.ok||!d){msg((d&&d.error)||"Server busy, try again in a moment.");return null;}
    try{localStorage.setItem("nvx-pin",p);}catch{}return d;}catch{msg("Could not reach the server.");return null;}
}
const msg=t=>{const m=$("tg-msg");if(m){m.textContent=t;setTimeout(()=>{if(m.textContent===t)m.textContent="";},3500);}};
function render(){
  const root=$("tg-root");if(!root||!T)return;
  const paused=T.pausedUntil>Date.now();
  let h='';
  if(!T.configured)h+='<p class="tg-warn">Telegram is not connected on the server (TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID in Suga Variables).</p>';
  h+='<div class="tg-sum"><span><b>'+T.total1h+'</b> sent in the last hour</span><span><b>'+T.total24h+'</b> in 24 h</span><span><b>'+T.held24h+'</b> held back (24 h)</span></div>';
  h+='<div class="tg-box'+(paused?' tg-paused':'')+'"><div class="tg-bt"><b>'+(paused?'⏸ ALL Telegram messages are paused':'Pause ALL Telegram messages')+'</b><small>'+(paused?'until '+hm(T.pausedUntil)+' ('+left(T.pausedUntil)+' left). Messages sent during the pause are dropped, not delivered later.':'Nothing is sent while paused. Alerts still appear on the site and in the Golden list.')+'</small></div><div class="tg-btns">'+
    [60,180,480,1440].map(m=>'<button class="btn" data-p="'+m+'">'+(m<1440?m/60+' h':'24 h')+'</button>').join('')+
    '<button class="btn" data-p="525600">until I resume</button>'+(paused?'<button class="btn primary" data-p="0">▶ Resume now</button>':'')+'</div></div>';
  h+='<div class="tg-box"><div class="tg-bt"><b>Safety cap</b><small>Maximum Telegram messages per hour in total (0 = no cap). Once reached, the rest are held back until the hour rolls over.</small></div><div class="tg-btns"><input type="number" id="tg-cap" min="0" max="5000" step="5" value="'+T.cap+'"><button class="btn" id="tg-cap-save">Save</button></div></div>';
  h+='<h3 class="tg-h">Sources</h3>';
  h+=T.sources.map(s=>{const m=s.muteUntil>Date.now();return '<div class="tg-row"><div class="tg-l"><b>'+esc(s.label)+'</b><small>'+s.sent1h+' in 1 h · '+s.sent24h+' in 24 h'+(s.held24h?' · '+s.held24h+' held back':'')+(m?' · <span class="tg-mu">muted until '+hm(s.muteUntil)+'</span>':'')+'</small></div><div class="tg-r"><button class="btn tg-mini" data-m="'+s.key+'|60" title="Mute this source for 1 hour">1 h</button><button class="btn tg-mini" data-m="'+s.key+'|360" title="Mute this source for 6 hours">6 h</button>'+(m?'<button class="btn tg-mini" data-m="'+s.key+'|0">unmute</button>':'')+'<label class="tg-sw"><input type="checkbox" data-s="'+s.key+'"'+(s.off?'':' checked')+'><i></i></label></div></div>';}).join('');
  h+='<h3 class="tg-h">Your alert rules <small>Telegram on / off per rule</small></h3>';
  if(T.rules.length){
    h+='<div class="tg-btns tg-all"><button class="btn tg-mini" data-all="0">All rules: Telegram OFF</button><button class="btn tg-mini" data-all="1">All rules: Telegram ON</button></div>';
    h+=T.rules.map(r=>'<div class="tg-row'+(r.enabled?'':' tg-dim')+'"><div class="tg-l"><b>'+esc(r.name||"Rule")+'</b><small>'+esc(r.tf||"")+(r.enabled?'':' · rule is switched off')+' · '+r.sent1h+' in 1 h · '+r.sent24h+' in 24 h</small></div><div class="tg-r"><label class="tg-sw"><input type="checkbox" data-r="'+esc(r.id)+'"'+(r.telegram?' checked':'')+'><i></i></label></div></div>').join('');
  }else h+='<p class="muted">No alert rules yet.</p>';
  h+='<p class="muted tg-note">A source also needs its own Telegram option ON inside its page (Early Pump Radar, Setups, Golden settings, NEXTRA). This center is the extra master switch on top.</p>';
  root.innerHTML=h;
  root.querySelectorAll("[data-p]").forEach(b=>b.onclick=()=>act({pauseMin:Number(b.dataset.p)}));
  root.querySelectorAll("[data-m]").forEach(b=>{const[k,m]=b.dataset.m.split("|");b.onclick=()=>act({source:k,muteMin:Number(m)});});
  root.querySelectorAll("[data-s]").forEach(i=>i.onchange=()=>act({source:i.dataset.s,on:i.checked}));
  root.querySelectorAll("[data-r]").forEach(i=>i.onchange=()=>act({rule:i.dataset.r,telegram:i.checked}));
  root.querySelectorAll("[data-all]").forEach(b=>b.onclick=()=>act({allRulesTelegram:b.dataset.all==="1"}));
  const cs=$("tg-cap-save");if(cs)cs.onclick=()=>act({cap:Number($("tg-cap").value)||0});
}
async function act(body){if(busy)return;busy=true;const d=await api("PUT",body);busy=false;if(d){T=d;render();msg("Saved ✓");}}
async function load(){if(busy)return;const d=await api("GET");if(d){T=d;render();}}
function open(){$("tg-modal").classList.add("open");load();clearInterval(timer);timer=setInterval(()=>{if($("tg-modal").classList.contains("open")){if(!document.activeElement||document.activeElement.id!=="tg-cap")load();}else clearInterval(timer);},6000);}
const close=()=>$("tg-modal").classList.remove("open");
$("tgc").onclick=open;$("close-tg").onclick=close;$("tg-modal").onclick=e=>{if(e.target.id==="tg-modal")close();};
})();
