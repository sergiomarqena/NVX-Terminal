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
/* ---- sub-lists: New (just added) · Pumped (moved up after the alert) · Watch (not pumped yet, could still go in 1-2 days) ---- */
const WATCH_MAX_H=72,WATCH_MIN_SINCE=-10;
let tab="new",cfg={newH:2,pumpPct:8};
try{const t=localStorage.getItem("nvx-golden-tab");if(["new","pumped","watch","all"].includes(t))tab=t;const c=JSON.parse(localStorage.getItem("nvx-golden-cfg")||"{}");if(c.newH>0)cfg.newH=Math.min(48,Number(c.newH));if(c.pumpPct>0)cfg.pumpPct=Math.min(100,Number(c.pumpPct));}catch{}
const saveCfg=()=>{try{localStorage.setItem("nvx-golden-cfg",JSON.stringify(cfg));localStorage.setItem("nvx-golden-tab",tab);}catch{}};
function metr(g){const c=live(g.symbol),p=c&&c.price>0?c.price:null;if(!(g.price>0))return{p,since:null,peak:null};const hi=Math.max(g.hi||0,p||0);return{p,since:p?(p/g.price-1)*100:null,peak:hi>0?(hi/g.price-1)*100:null};}
/* every coin sits in exactly one of New / Pumped / Watch / Other (Other = dropped hard or older than 3 days, visible under All) */
function catOf(g){const m=metr(g),ageH=(nowS()-g.addedAt)/3600000;if(m.peak!=null&&m.peak>=cfg.pumpPct)return"pumped";if(ageH<cfg.newH)return"new";if(ageH<=WATCH_MAX_H&&(m.since==null||m.since>=WATCH_MIN_SINCE))return"watch";return"other";}
const TABS=[["new","🆕 New"],["pumped","🚀 Pumped"],["watch","👁 Watch 1–2 days"],["all","All"]];
const EMPTY={new:"No coin was added in the last “New” window. When an alert fires, the coin shows up here first.",pumped:"No coin has moved up by the “Pumped” % since its alert yet.",watch:"No coin is waiting right now. Watch = alerted, not pumped yet, older than the New window, still not far below its alert price.",all:""};
let catSig="";
/* ---- "not looked at yet": a red circle on every coin that was added or re-alerted since you last clicked it (this device) ---- */
let seen={},seenInit=false;
try{const x=JSON.parse(localStorage.getItem("nvx-golden-seen")||"null");if(x&&typeof x==="object"){seen=x;seenInit=true;}}catch{}
const stampOf=g=>g.lastAt||g.addedAt||0;
const isUnseen=g=>seenInit&&stampOf(g)>(seen[g.symbol]||0);
const saveSeen=()=>{try{localStorage.setItem("nvx-golden-seen",JSON.stringify(seen));}catch{}};
function syncSeen(){
  if(!seenInit){for(const g of G.list)seen[g.symbol]=stampOf(g);seenInit=true;saveSeen();return;}   /* first run on this device: everything already there counts as seen */
  const keep=new Set(G.list.map(g=>g.symbol));let ch=false;for(const k of Object.keys(seen))if(!keep.has(k)){delete seen[k];ch=true;}if(ch)saveSeen();}
function markSeen(sym){const g=G.list.find(x=>x.symbol===sym);if(!g||!isUnseen(g))return;seen[sym]=stampOf(g);saveSeen();updUnseen();}
function markAllSeen(){for(const g of G.list)seen[g.symbol]=stampOf(g);saveSeen();updUnseen();}
/* only the red marks are touched, so the table keeps its scroll position */
function updUnseen(){
  const body=$("g-body");const cnt={new:0,pumped:0,watch:0,all:0};
  for(const g of G.list){if(!isUnseen(g))continue;cnt.all++;const c=catOf(g);if(cnt[c]!=null)cnt[c]++;}
  if(body){body.querySelectorAll("[data-gtab]").forEach(b=>{const n=cnt[b.dataset.gtab]||0;let u=b.querySelector(".g-un");if(!n){if(u)u.remove();return;}if(!u){u=document.createElement("i");u.className="g-un";b.appendChild(u);}u.textContent=n;});
    body.querySelectorAll("tr[data-sym]").forEach(tr=>{const g=G.list.find(x=>x.symbol===tr.dataset.sym),d=tr.querySelector(".g-dot");if(g&&!isUnseen(g)&&d)d.remove();});
    const all=body.querySelector("#g-seenall");if(all)all.hidden=!cnt.all;}
  let hd=$("g-unh");const cell=$("g-count");
  if(cell){if(!hd){hd=document.createElement("i");hd.id="g-unh";hd.className="g-un";hd.title="Coins you have not opened yet";cell.insertAdjacentElement("afterend",hd);}hd.hidden=!cnt.all;hd.textContent=cnt.all;}}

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
  G={list:[...d.list].sort((a,b)=>(b.lastAt||b.addedAt)-(a.lastAt||a.addedAt)),expireH:d.expireH||0,gate:d.gate||null,gateStat:d.gateStat||null,now:d.now||Date.now()};off=Date.now()-G.now;syms=set();loaded=true;syncSeen();
  render();
  if(typeof renderDetail==="function"&&typeof detailSymbol!=="undefined"&&detailSymbol)renderDetail(detailSymbol);
  if(typeof tableFilters!=="undefined"&&tableFilters.has("golden")&&typeof renderTable==="function")renderTable();
  if(typeof schedulePlot==="function")schedulePlot();
}
async function load(){try{const r=await fetch("/api/golden",{cache:"no-store"});if(r.ok)accept(await r.json());}catch{}}

/* ---- panel ---- */
function render(){
  const body=$("g-body");if(!body)return;
  $("g-count").textContent=G.list.length;updUnseen();
  $("g-sub").textContent=G.list.length?"New · Pumped after the alert · Watch (not pumped yet) · % = move since the first alert":"Coins your alerts fired on — added automatically the moment the alert triggers";
  $("g-exp").value=String(G.expireH);
  if(G.gate){const gt=G.gate;$("g-gate").checked=gt.on!==false;if(document.activeElement!==$("g-gs"))$("g-gs").value=gt.minScore;$("g-gc").value=String(gt.minConfirm);const st=G.gateStat||{};$("g-gstat").textContent=(st.pass||st.block)?"passed "+(st.pass||0)+" · held back "+(st.block||0):"";}$("g-clear").hidden=!G.list.length;
  $("golden-panel").classList.toggle("collapsed",!open);$("g-toggle").textContent=open?"▾ Hide":"▸ Show";$("g-toggle").setAttribute("aria-expanded",String(open));
  if(!open){body.innerHTML="";return;}
  if(!G.list.length){catSig="";body.innerHTML='<p class="g-empty">Nothing here yet. The next time one of your alerts fires on a coin, it appears in this list with the time it was added.<br><small>You can also add a coin yourself: open it and tap “Add to Golden ✦”.</small></p>';return;}
  const cats=G.list.map(g=>[g,catOf(g)]);catSig=cats.map(x=>x[0].symbol+":"+x[1]).join("|");
  const cnt={new:0,pumped:0,watch:0,all:cats.length};cats.forEach(x=>{if(cnt[x[1]]!=null)cnt[x[1]]++;});
  let rows=tab==="all"?cats.map(x=>x[0]):cats.filter(x=>x[1]===tab).map(x=>x[0]);
  if(tab==="pumped")rows=rows.map(g=>[g,metr(g).peak||0]).sort((a,b)=>b[1]-a[1]).map(x=>x[0]);
  if(tab==="watch")rows=rows.map(g=>[g,g.lp==null?-1:g.lp]).sort((a,b)=>b[1]-a[1]||(b[0].addedAt-a[0].addedAt)).map(x=>x[0]);
  const bar='<div class="g-tabs" role="tablist">'+TABS.map(t=>'<button type="button" role="tab" class="chip'+(tab===t[0]?" active":"")+'" data-gtab="'+t[0]+'">'+t[1]+' <b>'+cnt[t[0]]+'</b></button>').join("")+
    '<button type="button" class="chip g-seenall" id="g-seenall" title="Clear every red circle" hidden>✓ mark all seen</button><span class="g-cfg"><label title="Coins added within this many hours are “New”">New = last <input type="number" min="1" max="48" step="1" inputmode="numeric" id="g-cfg-new" value="'+cfg.newH+'"> h</label><label title="A coin is “Pumped” once its highest price since the alert is at least this much above the alert price">Pumped = peak ≥ <input type="number" min="1" max="100" step="1" inputmode="numeric" id="g-cfg-pump" value="'+cfg.pumpPct+'"> %</label></span></div>'+
    (tab==="watch"&&G.expireH>0&&G.expireH<WATCH_MAX_H?'<p class="g-hint">“Remove after” is '+G.expireH+' h, so coins disappear before the 1–2 day watch is over. Set it to 3 days or more to keep them here.</p>':"")+
    (tab==="watch"?'<p class="g-hint">Not pumped yet · older than '+cfg.newH+' h · up to 3 days old · not more than '+(-WATCH_MIN_SINCE)+'% below the alert price. Sorted by the AI % (Alert Learner), then newest.</p>':"")+
    (tab==="pumped"?'<p class="g-hint">Already moved at least '+cfg.pumpPct+'% after the alert — biggest first. Late to buy these; they show what your alerts catch.</p>':"");
  if(!rows.length){body.innerHTML=bar+'<p class="g-empty">'+esc(EMPTY[tab])+'</p>';bindTabs(body);return;}
  body.innerHTML=bar+'<div class="g-scroll"><table class="g-table"><thead><tr><th>Coin</th><th>First alert</th><th>Alert</th><th>RSI then → now</th><th>Price then</th><th>Price now</th><th>Since added</th><th>Peak</th><th>Dip</th><th></th></tr></thead><tbody>'+
    rows.map(g=>{
      const fresh=nowS()-g.addedAt<600000,re=g.count>1&&nowS()-(g.lastAt||0)<600000&&!fresh;
      return '<tr class="'+(fresh?"g-new":re?"g-new g-re":"")+'" data-sym="'+esc(g.symbol)+'">'+
      '<td class="g-coin">'+(isUnseen(g)?'<span class="g-dot" title="'+(g.count>1&&g.lastAt?"Re-alert":"New coin")+' you have not opened yet — click the coin to clear this"></span>':"")+'<b>'+esc(g.base)+'</b>'+(fresh?' <span class="g-x g-b-new">NEW</span>':"")+(re?' <span class="g-x g-b-re">RE-ALERT</span>':"")+(g.lp!=null?' <span class="g-x g-ai" title="Learned chance that this alert is a real pump (Alert Learner)">AI '+g.lp+'%</span>':"")+(g.count>1?' <span class="g-x" title="Fired '+g.count+' times · last '+esc(clock(g.lastAt))+' · '+esc(g.lastRule||"")+'">×'+g.count+'</span>':"")+(g.manual?' <span class="g-x man" title="Added by hand">hand</span>':"")+'</td>'+
      '<td class="g-when"><b>'+esc(clock(g.addedAt))+'</b><small data-ago="'+g.addedAt+'">'+ago(nowS()-g.addedAt)+'</small>'+(g.count>1?'<small class="g-last" title="'+esc(g.lastRule||"")+'">last alert '+esc(clock(g.lastAt))+'</small>':"")+'</td>'+
      '<td class="g-rule"><b>'+esc(g.rule||"")+'</b><small>'+(g.tf?esc(tfLabel(g.tf))+" RSI "+(g.dir==="down"?"↓":"↑"):"manual")+'</small></td>'+
      '<td class="g-rsi">'+(g.rsi==null?"—":g.rsi.toFixed(1))+' → <b data-k="rsi">—</b></td>'+
      '<td>'+price(g.price)+'</td><td data-k="now">—</td><td data-k="since">—</td><td data-k="peak">—</td><td data-k="dip">—</td>'+
      '<td><button class="g-del" type="button" title="Remove from Golden Watchlist" data-del="'+esc(g.symbol)+'">✕</button></td></tr>';}).join("")+'</tbody></table></div>';
  bindTabs(body);updUnseen();
  body.querySelectorAll("tr[data-sym]").forEach(tr=>tr.onclick=e=>{if(e.target.closest("[data-del]"))return;markSeen(tr.dataset.sym);if(typeof openDetail==="function")openDetail(tr.dataset.sym);});
  body.querySelectorAll("[data-del]").forEach(b=>b.onclick=async e=>{e.stopPropagation();const d=await call("DELETE","/api/golden/"+encodeURIComponent(b.dataset.del));if(d)accept(d);});
  refreshLive();
}
function bindTabs(body){
  body.querySelectorAll("[data-gtab]").forEach(b=>b.onclick=()=>{tab=b.dataset.gtab;saveCfg();render();});
  const sa=$("g-seenall");if(sa)sa.onclick=markAllSeen;updUnseen();
  const n=$("g-cfg-new"),pp=$("g-cfg-pump");
  if(n)n.onchange=()=>{const v=Math.round(Number(n.value));if(v>=1&&v<=48){cfg.newH=v;saveCfg();}render();};
  if(pp)pp.onchange=()=>{const v=Number(pp.value);if(v>=1&&v<=100){cfg.pumpPct=v;saveCfg();}render();};
}
/* prices change every few seconds: only the number cells are rewritten, rows and scrolling stay put */
function refreshLive(){
  const body=$("g-body");if(!body||!open)return;
  const byS=new Map(G.list.map(g=>[g.symbol,g]));
  if(G.list.length&&!(document.activeElement&&body.contains(document.activeElement)&&document.activeElement.tagName==="INPUT")&&G.list.map(g=>g.symbol+":"+catOf(g)).join("|")!==catSig){render();return;}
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
  unseen:sym=>{const g=G.list.find(x=>x.symbol===sym);return !!g&&isUnseen(g);},
  seen:markSeen,
  onPush:accept,
  toggle:async sym=>{const d=syms.has(sym)?await call("DELETE","/api/golden/"+encodeURIComponent(sym)):await call("POST","/api/golden/"+encodeURIComponent(sym));if(d)accept(d);},
  list:()=>G.list
};
bind();render();load();
setInterval(load,30000);                           // picks up new highs / lows the server tracked
setInterval(refreshLive,3000);
setInterval(()=>{if(!open)return;const body=$("g-body");if(!body)return;body.querySelectorAll("[data-ago]").forEach(n=>{n.textContent=ago(nowS()-Number(n.dataset.ago));});},1000);
})();
