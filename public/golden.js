/* Golden Watchlist: every coin one of your alerts fires on is saved by the server at that moment (so it fills while
   you are away), with the time it was added. This panel shows them with how far each coin has moved since. */
(()=>{
const $=id=>document.getElementById(id);
const esc=s=>String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
let G={list:[],expireH:0,gate:null,gateStat:null,now:Date.now()},off=0,open=true,loaded=false;
try{open=localStorage.getItem("nvx-golden-open")!=="0";}catch{}
const nowS=()=>Date.now()-off;
const note=m=>{if(window.NvxSound)NvxSound.toast("<b>"+esc(m)+"</b>",null,6000);};
const clock=t=>new Date(t).toLocaleString([],{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit",second:"2-digit"});
const ago=ms=>{ms=Math.max(0,ms);const s=Math.floor(ms/1000);return s<5?"just now":s<60?s+"s ago":s<3600?Math.floor(s/60)+"m ago":s<86400?Math.floor(s/3600)+"h "+Math.floor(s%3600/60)+"m ago":Math.floor(s/86400)+"d "+Math.floor(s%86400/3600)+"h ago";};
const pct=v=>v==null||!isFinite(v)?"—":(v>=0?"+":"")+v.toFixed(2)+"%";
const price=p=>"$"+(typeof money==="function"?money(p):p);
const live=sym=>typeof coins!=="undefined"?coins.get(sym):null;
const set=()=>new Set(G.list.map(g=>g.symbol));
let syms=set();
const tfLabel=t=>t?(t.endsWith("m")?t:t.toUpperCase()):"";

/* ---- server calls (changing the list needs the alert PIN, like every alert action) ---- */
async function call(method,url,body){
  let pin="";try{pin=localStorage.getItem("nvx-pin")||"";}catch{}
  if(!pin){pin=(prompt("Enter your alert PIN to change the Golden Watchlist:")||"").trim();if(!pin)return null;}
  try{
    const r=await fetch(url,{method,headers:{"content-type":"application/json","x-alert-pin":pin},body:body?JSON.stringify(body):undefined});
    const d=await r.json().catch(()=>({}));
    if(r.status===401){try{localStorage.removeItem("nvx-pin");}catch{}note("Wrong PIN — nothing changed.");return null;}
    if(r.status===503){note(d.error||"Alerts are locked on the server (no ALERT_PIN).");return null;}
    if(!r.ok){note(d.error||"Something went wrong ("+r.status+")");return null;}
    try{localStorage.setItem("nvx-pin",pin);}catch{}
    return d;
  }catch{note("Could not reach the server.");return null;}
}
function accept(d){
  if(!d||!Array.isArray(d.list))return;
  G={list:[...d.list].sort((a,b)=>(b.lastAt||b.addedAt)-(a.lastAt||a.addedAt)),expireH:d.expireH||0,gate:d.gate||null,gateStat:d.gateStat||null,now:d.now||Date.now()};off=Date.now()-G.now;syms=set();loaded=true;
  render();
  if(typeof renderDetail==="function"&&typeof detailSymbol!=="undefined"&&detailSymbol)renderDetail(detailSymbol);
  if(typeof tableFilters!=="undefined"&&tableFilters.has("golden")&&typeof renderTable==="function")renderTable();
  if(typeof schedulePlot==="function")schedulePlot();
}
async function load(){try{const r=await fetch("/api/golden",{cache:"no-store"});if(r.ok)accept(await r.json());}catch{}}

/* ---- panel ---- */
function render(){
  const body=$("g-body");if(!body)return;
  $("g-count").textContent=G.list.length;
  $("g-sub").textContent=G.list.length?"Latest alert on top (a coin that alerts again jumps back to the top) · first alert time shown · % = move since the first alert":"Coins your alerts fired on — added automatically the moment the alert triggers";
  $("g-exp").value=String(G.expireH);
  if(G.gate){const gt=G.gate;$("g-gate").checked=gt.on!==false;if(document.activeElement!==$("g-gs"))$("g-gs").value=gt.minScore;$("g-gc").value=String(gt.minConfirm);const st=G.gateStat||{};$("g-gstat").textContent=(st.pass||st.block)?"passed "+(st.pass||0)+" · held back "+(st.block||0):"";}$("g-clear").hidden=!G.list.length;
  $("golden-panel").classList.toggle("collapsed",!open);$("g-toggle").textContent=open?"▾ Hide":"▸ Show";$("g-toggle").setAttribute("aria-expanded",String(open));
  if(!open){body.innerHTML="";return;}
  if(!G.list.length){body.innerHTML='<p class="g-empty">Nothing here yet. The next time one of your alerts fires on a coin, it appears in this list with the time it was added.<br><small>You can also add a coin yourself: open it and tap “Add to Golden ✦”.</small></p>';return;}
  body.innerHTML='<div class="g-scroll"><table class="g-table"><thead><tr><th>Coin</th><th>First alert</th><th>Alert</th><th>RSI then → now</th><th>Price then</th><th>Price now</th><th>Since added</th><th>Peak</th><th>Dip</th><th></th></tr></thead><tbody>'+
    G.list.map(g=>{
      const fresh=nowS()-g.addedAt<600000,re=g.count>1&&nowS()-(g.lastAt||0)<600000&&!fresh;
      return '<tr class="'+(fresh?"g-new":re?"g-new g-re":"")+'" data-sym="'+esc(g.symbol)+'">'+
      '<td class="g-coin"><b>'+esc(g.base)+'</b>'+(fresh?' <span class="g-x g-b-new">NEW</span>':"")+(re?' <span class="g-x g-b-re">RE-ALERT</span>':"")+(g.lp!=null?' <span class="g-x g-ai" title="Learned chance that this alert is a real pump (Alert Learner)">AI '+g.lp+'%</span>':"")+(g.count>1?' <span class="g-x" title="Fired '+g.count+' times · last '+esc(clock(g.lastAt))+' · '+esc(g.lastRule||"")+'">×'+g.count+'</span>':"")+(g.manual?' <span class="g-x man" title="Added by hand">hand</span>':"")+'</td>'+
      '<td class="g-when"><b>'+esc(clock(g.addedAt))+'</b><small data-ago="'+g.addedAt+'">'+ago(nowS()-g.addedAt)+'</small>'+(g.count>1?'<small class="g-last" title="'+esc(g.lastRule||"")+'">last alert '+esc(clock(g.lastAt))+'</small>':"")+'</td>'+
      '<td class="g-rule"><b>'+esc(g.rule||"")+'</b><small>'+(g.tf?esc(tfLabel(g.tf))+" RSI "+(g.dir==="down"?"↓":"↑"):"manual")+'</small></td>'+
      '<td class="g-rsi">'+(g.rsi==null?"—":g.rsi.toFixed(1))+' → <b data-k="rsi">—</b></td>'+
      '<td>'+price(g.price)+'</td><td data-k="now">—</td><td data-k="since">—</td><td data-k="peak">—</td><td data-k="dip">—</td>'+
      '<td><button class="g-del" type="button" title="Remove from Golden Watchlist" data-del="'+esc(g.symbol)+'">✕</button></td></tr>';}).join("")+'</tbody></table></div>';
  body.querySelectorAll("tr[data-sym]").forEach(tr=>tr.onclick=e=>{if(e.target.closest("[data-del]"))return;if(typeof openDetail==="function")openDetail(tr.dataset.sym);});
  body.querySelectorAll("[data-del]").forEach(b=>b.onclick=async e=>{e.stopPropagation();const d=await call("DELETE","/api/golden/"+encodeURIComponent(b.dataset.del));if(d)accept(d);});
  refreshLive();
}
/* prices change every few seconds: only the number cells are rewritten, rows and scrolling stay put */
function refreshLive(){
  const body=$("g-body");if(!body||!open)return;
  const byS=new Map(G.list.map(g=>[g.symbol,g]));
  body.querySelectorAll("tr[data-sym]").forEach(tr=>{
    const g=byS.get(tr.dataset.sym);if(!g)return;const c=live(g.symbol),p=c&&c.price>0?c.price:null,q=k=>tr.querySelector('[data-k="'+k+'"]');
    const cell=(k,txt,cls)=>{const n=q(k);if(n){n.textContent=txt;n.className=cls||"";if(k==="rsi")n.className="";}};
    cell("now",p?price(p):"—");
    const since=p&&g.price>0?(p/g.price-1)*100:null,hi=Math.max(g.hi||0,p||0),lo=Math.min(g.lo||Infinity,p||Infinity||0);
    cell("since",pct(since),since==null?"":since>=0?"pos":"neg");
    cell("peak",g.price>0&&hi>0?pct((hi/g.price-1)*100):"—","pos");
    cell("dip",g.price>0&&isFinite(lo)&&lo>0?pct((lo/g.price-1)*100):"—","neg");
    const rv=c&&c.rsis&&g.tf?c.rsis[g.tf]:null;const r=q("rsi");if(r)r.textContent=rv==null?"—":rv.toFixed(1);
  });
}
function bind(){
  $("g-toggle").onclick=()=>{open=!open;try{localStorage.setItem("nvx-golden-open",open?"1":"0");}catch{}render();};
  $("g-clear").onclick=async()=>{if(!confirm("Remove every coin from the Golden Watchlist?"))return;const d=await call("DELETE","/api/golden");if(d)accept(d);};
  const saveGate=async()=>{const d=await call("PUT","/api/alerts/settings",{gate:{on:$("g-gate").checked,minScore:Number($("g-gs").value),minConfirm:Number($("g-gc").value)}});if(d){if(d.settings)G.gate=d.settings.gate;note($("g-gate").checked?"Quality gate on: score ≥ "+$("g-gs").value+" and "+$("g-gc").value+"+ confirmations.":"Quality gate off: every alert goes through.");load();}else load();};
  $("g-gate").onchange=saveGate;$("g-gs").onchange=saveGate;$("g-gc").onchange=saveGate;
  $("g-exp").onchange=async()=>{const h=Number($("g-exp").value),d=await call("PUT","/api/alerts/settings",{goldenExpireH:h});if(!d){$("g-exp").value=String(G.expireH);return;}load();note(h?"Coins are removed "+($("g-exp").selectedOptions[0].text.toLowerCase())+" after they were added.":"Coins stay until you remove them.");};
}
window.NvxGolden={
  has:sym=>syms.has(sym),
  onPush:accept,
  toggle:async sym=>{const d=syms.has(sym)?await call("DELETE","/api/golden/"+encodeURIComponent(sym)):await call("POST","/api/golden/"+encodeURIComponent(sym));if(d)accept(d);},
  list:()=>G.list
};
bind();render();load();
setInterval(load,30000);                           // picks up new highs / lows the server tracked
setInterval(refreshLive,3000);
setInterval(()=>{if(!open)return;const body=$("g-body");if(!body)return;body.querySelectorAll("[data-ago]").forEach(n=>{n.textContent=ago(nowS()-Number(n.dataset.ago));});},1000);
})();
