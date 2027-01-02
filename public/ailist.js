/* NEXTRA AI LIST (client): shows the list the server-side AI keeps, plays the in-app alerts (sound, voice, toast, system notification when hidden). */
(()=>{
const $=id=>document.getElementById(id);
const esc=s=>String(s==null?"":s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const ago=ms=>{const s=Math.max(0,Math.floor(ms/1000));return s<60?"just now":s<3600?Math.floor(s/60)+"m ago":s<86400?Math.floor(s/3600)+"h "+Math.floor(s%3600/60)+"m ago":Math.floor(s/86400)+"d ago";};
const hm=t=>new Date(t).toLocaleTimeString("en-GB",{hour:"2-digit",minute:"2-digit",hour12:false});
const pct=v=>v==null?"—":(v>0?"+":"")+v+"%";
let V=null,known=null,seen={};try{seen=JSON.parse(localStorage.getItem("nvx-ai-seen")||"{}")||{};}catch{}
const key=i=>i.symbol+"|"+i.at;
const saveSeen=()=>{try{const k=Object.keys(seen);if(k.length>300)k.slice(0,k.length-300).forEach(x=>delete seen[x]);localStorage.setItem("nvx-ai-seen",JSON.stringify(seen));}catch{}};
const unseen=()=>V?V.list.filter(i=>!seen[key(i)]).length:0;
function badge(){const b=$("gzt-ai");if(!b)return;const n=V?V.list.length:0;b.hidden=!n;b.textContent=n||"";}
function active(){const g=$("gz");return g&&!g.hidden&&g.dataset.t==="ai";}

/* ---- alerts: compare the new list with the last one ---- */
function detect(list){
  const cur=new Map(list.map(i=>[i.symbol+"|"+i.at,i]));
  if(known){
    const added=list.filter(i=>!known.has(i.symbol+"|"+i.at)),up=list.filter(i=>{const o=known.get(i.symbol+"|"+i.at);return o&&o.status!=="BUYZONE"&&i.status==="BUYZONE";});
    const buy=[...added.filter(i=>i.status==="BUYZONE"),...up],wait=added.filter(i=>i.status!=="BUYZONE");
    if(buy.length){if(window.NvxFx)NvxFx.good("ai",buy);if(window.NvxSound)NvxSound.toast&&NvxSound.toast("🤖 <b>AI BUYZONE</b>: "+buy.slice(0,4).map(x=>esc(x.base)).join(", "),()=>{if(window.NvxSetTab)NvxSetTab("golden");gz("ai");});
      if(window.NvxBg)NvxBg.notify("🤖 NEXTRA AI → BUYZONE",buy.slice(0,4).map(x=>x.base+" "+Math.round(x.p*100)+"%").join(", "),"nvx-ai-buy","/");}
    else if(wait.length){if(window.NvxSound)NvxSound.alertChime();if(window.NvxFx)NvxFx.speak("Nextra A I added "+NvxFx.names(wait));
      if(window.NvxSound&&NvxSound.toast)NvxSound.toast("🤖 <b>AI added</b> (WAIT): "+wait.slice(0,4).map(x=>esc(x.base)).join(", "),()=>{if(window.NvxSetTab)NvxSetTab("golden");gz("ai");});
      if(window.NvxBg)NvxBg.notify("🤖 NEXTRA AI added",wait.slice(0,4).map(x=>x.base).join(", "),"nvx-ai-add","/");}
  }
  known=cur;
}
function gz(k){const b=document.querySelector('[data-gzt-go="'+k+'"]');if(b)b.click();}

/* ---- render ---- */
function conf(p){const v=Math.round((p||0)*100);return '<div class="ai-conf"><span><i style="width:'+v+'%"></i></span><b>'+v+'%</b></div>';}
function render(){
  if(!V)return;badge();
  const body=$("ai-body");if(!body)return;
  body.innerHTML=V.list.length?V.list.map(i=>{const un=!seen[key(i)];
    return '<tr data-sym="'+esc(i.symbol)+'" data-k="'+esc(key(i))+'"><td><b>'+(un?'<span class="ai-dot" title="new, not opened yet"></span>':'')+esc(i.base)+'</b><br><small class="muted">'+(i.price>=1?i.price.toFixed(4):i.price.toPrecision(4))+'</small></td>'+
      '<td><b>'+hm(i.at)+'</b><br><small class="muted">'+ago(V.now-i.at+(Date.now()-V.at0))+' · '+esc(i.sess||"")+'</small></td>'+
      '<td><span class="ai-st '+i.status+'">'+(i.status==="BUYZONE"?"BUYZONE":"WAIT")+'</span><br><small class="muted">'+(i.status==="BUYZONE"?"since "+hm(i.sAt):esc(i.wr||"waiting"))+'</small></td>'+
      '<td>'+conf(i.p)+'<small class="muted">'+(i.conf||0)+' confirmations</small></td>'+
      '<td><b class="'+(i.now>=0?"pos":"neg")+'">'+pct(i.now)+'</b><br><small class="muted">peak '+pct(i.peak)+' · dip '+pct(i.dd)+'</small></td>'+
      '<td class="ai-why">'+(i.why||[]).map(w=>'<em>'+esc(w)+'</em>').join("")+(i.fd!=null&&i.fd>=40?'<em style="color:#ff7a7a">fade '+i.fd+'</em>':'')+'</td></tr>';}).join("")
    :'<tr><td colspan="6" class="muted">The AI list is empty right now. It fills itself when a coin scores above its own bar ('+V.stats.thr+'%) with at least one confirmation.</td></tr>';
  body.querySelectorAll("tr[data-sym]").forEach(tr=>tr.onclick=()=>{seen[tr.dataset.k]=1;saveSeen();const d=tr.querySelector(".ai-dot");if(d)d.remove();if(typeof openDetail==="function")openDetail(tr.dataset.sym);});
  const S=V.stats,ses=V.session;
  const hist=V.hist.slice(0,12),wt=S.weights;
  $("ai-sub").textContent="Session now: "+ses.now+" · "+S.scanned+" coins scanned · bar "+S.thr+"% · learned from "+S.learned+" results";
  const hrs='<div class="ai-hours">'+ses.hours.map((v,h)=>'<i class="'+(h===ses.hourUTC?"now":"")+'" style="height:'+Math.max(4,v)+'%" title="'+String(h).padStart(2,"0")+':00 UTC = '+String((h+5)%24).padStart(2,"0")+':00 PKT · '+v+'%"></i>').join("")+'</div><div class="ai-hrl">'+ses.hours.map((v,h)=>'<span>'+(h%3===0?String((h+5)%24).padStart(2,"0"):"")+'</span>').join("")+'</div>';
  let h='<div class="ai-kpis"><div><small>Decided coins</small><b>'+S.decided+'</b></div><div><small>Hit rate (+'+S.win+'% before −'+S.lose+'%)</small><b>'+(S.rate==null?"—":S.rate+"%")+'</b></div><div><small>Last 30</small><b>'+(S.rate30==null?"—":S.rate30+"%")+'</b></div><div><small>Avg peak</small><b>'+(S.avgPeak==null?"—":"+"+S.avgPeak+"%")+'</b></div><div><small>Misses studied</small><b>'+S.missed+'</b></div></div>';
  if(S.decided<15)h+='<p class="muted" style="font-size:12px">⚠ Early days: fewer than 15 coins have been decided, so the hit rate above is not proven yet. It will show the truth as results arrive, good or bad.</p>';
  h+='<div class="ai-box"><h3>🕒 Session habit (PKT hours, green = now)</h3>'+hrs+'<small class="muted">Built from when Pump Lab pumps started plus every miss the AI studied. Coins that pump at a fixed hour (like MAGMA at New York open) get a boost when that hour is near.</small></div>';
  h+='<div class="ai-box"><h3>🔍 Missed pumps → what the AI changed</h3>'+(V.miss.length?'<div class="g-scroll"><table class="g-table ai-small"><thead><tr><th>Coin</th><th>Moved</th><th>Why it was missed</th><th>What the AI changed</th></tr></thead><tbody>'+V.miss.slice(0,10).map(m=>'<tr><td><b>'+esc(m.base)+'</b><br><small class="muted">'+ago(Date.now()-m.at)+'</small></td><td class="pos">+'+m.chg+'%</td><td>'+esc(m.why)+'</td><td>'+esc(m.change)+'</td></tr>').join("")+'</tbody></table></div>':'<span class="muted">Nothing missed yet (a miss = a coin up '+20+'%+ that was not on the list). Each one will be analysed here.</span>')+'</div>';
  h+='<div class="ai-box"><h3>📒 Finished coins</h3>'+(hist.length?'<div class="g-scroll"><table class="g-table ai-small"><thead><tr><th>Coin</th><th>Added</th><th>Result</th><th>Peak / dip</th><th>Why it left</th></tr></thead><tbody>'+hist.map(x=>'<tr><td><b>'+esc(x.base)+'</b></td><td>'+hm(x.at)+'</td><td>'+(x.res==="win"?'<b class="pos">WIN</b>':x.res==="lose"?'<b class="neg">LOSS</b>':'<span class="muted">open</span>')+'</td><td>'+pct(x.peak)+' / '+pct(x.dd)+'</td><td>'+esc(x.reason)+'</td></tr>').join("")+'</tbody></table></div>':'<span class="muted">No finished coins yet.</span>')+'</div>';
  h+='<details class="ai-box"><summary><b>🧠 What it learned</b> (weights, changes as it learns)</summary><div class="ai-why" style="margin-top:8px">'+wt.map(w=>'<em>'+esc(w.label)+': <b>'+w.w+'</b> <span class="muted">(start '+w.prior+')</span></em>').join("")+'</div><div style="margin-top:8px;font-size:12px">'+(V.log.length?V.log.slice(0,14).map(l=>'<div>'+hm(l.at)+' · '+esc(l.t)+'</div>').join(""):'<span class="muted">Nothing learned yet.</span>')+'</div></details>';
  $("ai-stats").innerHTML="";$("ai-more").innerHTML=h;
}
async function load(){
  try{const r=await fetch("/api/ailist",{cache:"no-store"});if(!r.ok)return;V=await r.json();V.at0=Date.now();detect(V.list);render();}catch{}
}
function onPush(d){
  if(!d)return;
  if(d.ev==="tick"&&V){V.list=d.list;V.now=d.at;V.at0=Date.now();detect(d.list);if(active()||!document.hidden)render();else badge();return;}
  if(!V||d.ev==="remove"||d.ev==="add"||d.ev==="buyzone")load();
}
$("ai-seen")&&($("ai-seen").onclick=()=>{if(V){V.list.forEach(i=>seen[key(i)]=1);saveSeen();render();}});
document.addEventListener("click",e=>{if(e.target.closest("[data-gzt-go=ai]"))load();});
load();
if(window.NvxBg)NvxBg.every(45000,()=>{if(!V||document.hidden)load();});else setInterval(load,45000);
window.NvxAI={onPush,load,unseen};
})();
