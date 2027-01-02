/* Golden tab: the Buy Zone table (status, score, entry zone, stop, target), its own settings and the "did past alerts
   work" statistics. Everything here is separate from the screener: the tab only shows data from /api/buyzone. */
(()=>{
const $=id=>document.getElementById(id);
const esc=s=>String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const hms=t=>new Date(t).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"});
const clock=t=>new Date(t).toLocaleString([],{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit"});
const ago=ms=>{const s=Math.max(0,Math.floor(ms/1000));return s<60?"just now":s<3600?Math.floor(s/60)+"m ago":s<86400?Math.floor(s/3600)+"h "+Math.floor(s%3600/60)+"m ago":Math.floor(s/86400)+"d ago";};
const pct=v=>v==null||!isFinite(v)?"—":(v>=0?"+":"")+v.toFixed(2)+"%";
const px=v=>v==null?"—":"$"+(typeof money==="function"?money(v):v);
const note=(m)=>{if(window.NvxSound)NvxSound.toast("<b>"+esc(m)+"</b>",null,6000);};
let accent="70,200,255",RD=null,D=null,PL=null,LAB=null,TOP=null,filter="all",tab="screener",off=0,fx=null;
const LABEL={BUY:"BEST BUY",LEG2:"🚀 2ND LEG",WATCH:"WATCH",WAIT:"WAIT",DIP:"DIP · wait for recovery",EXTENDED:"EXTENDED · wait",AVOID:"AVOID"};

/* ---------- tabs ---------- */
/* sticky bars inside a tab sit just under the sticky top bar; on a phone the top bar is static on these tabs so the chart/tabs get the screen */
function syncTop(){const t=document.querySelector(".topbar");if(!t)return;const st=getComputedStyle(t).position==="sticky";document.documentElement.style.setProperty("--topH",(st?t.offsetHeight:0)+"px");}
addEventListener("resize",syncTop);
function setTab(t,save){
  tab=t==="golden"?"golden":t==="chart"?"chart":t==="nextra"?"nextra":t==="depth"&&document.documentElement.getAttribute("data-theme")==="v2"?"depth":"screener";
  document.body.classList.toggle("tab-golden",tab==="golden");
  document.body.classList.toggle("tab-chart",tab==="chart");
  document.body.classList.toggle("tab-nextra",tab==="nextra");
  document.body.classList.toggle("tab-depth",tab==="depth");
  {const dx=$("dx");if(dx)dx.hidden=tab!=="depth";if(window.NvxDX){if(tab==="depth")NvxDX.show();else NvxDX.hide();}}
  const nx=$("nx");if(nx)nx.hidden=tab!=="nextra";
  if(window.NvxNX){if(tab==="nextra")NvxNX.show();else NvxNX.hide();}
  $("gz").hidden=tab!=="golden";
  const cx=$("cx");if(cx)cx.hidden=tab!=="chart";
  syncTop();
  if(window.NvxTV){if(tab==="chart")NvxTV.show();else NvxTV.hide();}
  document.querySelectorAll("#tabs .tab").forEach(b=>b.classList.toggle("on",b.dataset.tab===tab));
  if(save){try{localStorage.setItem("nvx-tab",tab);}catch{}try{history.replaceState(null,"",tab==="golden"?"#golden":tab==="chart"?"#chart":tab==="nextra"?"#nextra":tab==="depth"?"#depth":location.pathname+location.search);}catch{}}
  if(tab==="golden"){load();startFx();}else{stopFx();if(typeof schedulePlot==="function")setTimeout(schedulePlot,30);dispatchEvent(new Event("resize"));}
}
document.querySelectorAll("#tabs .tab").forEach(b=>b.onclick=()=>setTab(b.dataset.tab,true));

/* ---------- data ---------- */
/* a good coin showed up -> golden light + chime + voice (de-duplicated, because the server push and the poll can both see it) */
const firedKey=new Map();
function good(kind,items){
  const fresh=items.filter(x=>{const k=kind+"|"+x.symbol,t=firedKey.get(k);if(t&&Date.now()-t<10*60000)return false;firedKey.set(k,Date.now());return true;});
  if(!fresh.length||!window.NvxFx)return;
  NvxFx.good(kind==="setup"?"buy":kind,fresh);
  if(window.NvxBg)NvxBg.notify("NORDVEX: "+({buy:"BEST BUY",leg:"2nd Leg",radar:"Early Pump",setup:"S+ Setup"}[kind]||"Good coin"),fresh.slice(0,4).map(x=>x.base).join(", "),"nvx-good-"+kind);
  note({buy:"✦ BEST BUY: ",leg:"🚀 2ND LEG: ",radar:"🛰 EARLY PUMP: ",setup:"🌟 S+ SETUP: "}[kind]+fresh.slice(0,3).map(x=>x.base).join(", "));
}
let prevStatus=null,seenRadar=null,SU=null,seenSetup=null;
function watchGood(){
  if(D){const cur=new Map(D.items.map(i=>[i.symbol,i.status]));
    if(prevStatus){for(const kind of[["BUY","buy"],["LEG2","leg"]]){const n=D.items.filter(i=>i.status===kind[0]&&prevStatus.get(i.symbol)!==kind[0]);if(n.length)good(kind[1],n);}}
    prevStatus=cur;}
  if(D&&window.NvxFx)NvxFx.setHold(D.items.some(i=>i.status==="BUY"||i.status==="LEG2")?.22:0);
  if(RD){const ids=new Set((RD.items||[]).map(e=>e.id));
    if(seenRadar){const n=(RD.items||[]).filter(e=>!seenRadar.has(e.id)&&Date.now()-e.at<5*60000);if(n.length)good("radar",n);}
    seenRadar=ids;}
  if(SU){const sp=(SU.items||[]).filter(x=>x.tier==="sp"),ids=new Set(sp.map(x=>x.symbol));
    if(seenSetup){const n=sp.filter(x=>!seenSetup.has(x.symbol));if(n.length)good("setup",n);}
    seenSetup=ids;}
}
async function load(){
  try{const r=await fetch("/api/buyzone",{cache:"no-store"});if(!r.ok)return;D=await r.json();off=Date.now()-D.now;render();}catch{}
  try{const r=await fetch("/api/radar",{cache:"no-store"});if(r.ok){RD=await r.json();renderRadar();}}catch{}
  try{const r=await fetch("/api/setups",{cache:"no-store"});if(r.ok){SU=await r.json();renderSetups();}}catch{}
  loadDaily();
  watchGood();watchRuns();loadLab();
}
let lastLab=0;
async function loadLab(force){
  const now=Date.now();if(!force&&now-lastLab<(LAB&&LAB.run&&LAB.run.running?3000:20000))return;lastLab=now;
  try{const r=await fetch("/api/pumplab",{cache:"no-store"});if(r.ok){LAB=await r.json();renderLab();}}catch{}
  try{const r=await fetch("/api/pumplab/top",{cache:"no-store"});if(r.ok){TOP=await r.json();renderLab();}}catch{}
  try{const r=await fetch("/api/pumplab/scores",{cache:"no-store"});if(r.ok){PL=await r.json();if(D)renderTable(D.items||[]);if(RD)renderRadar();}}catch{}
}
/* Pump Potential cell: 0-100 = how much the moment looks like the moments before real pumps (learned by the Pump Lab) */
function tagHtml(tags,n){return(tags||[]).slice(0,n||3).map(t=>'<span class="tg tg-'+(t.g===1?"up":t.g===0?"dn":"nu")+'">'+esc(t.t)+'</span>').join("");}
function pp(sym){
  const it=PL&&PL.items&&PL.items[sym];
  if(!it)return'<td class="gz-pp muted" title="'+(PL&&!PL.hasModel?"Run the Pump Lab backfill first":"No score yet")+'">—</td>';
  const k=it.score>=90?"hot":it.score>=70?"warm":"cool",tip=(it.good.length?"Looks like pre-pump: "+it.good.join("; "):"Nothing stands out")+(it.bad.length?" · Against: "+it.bad.join("; "):"");
  return'<td class="gz-pp" title="'+esc(tip)+'"><span class="pp pp-'+k+'">'+it.score+'</span><div class="tgs">'+(it.tags&&it.tags.length?tagHtml(it.tags,3):'<small>'+esc(it.good.slice(0,1).join(""))+'</small>')+'</div></td>';
}
function why(r){
  const p=r.parts||{};
  if(r.status==="BUY"){const g=[];if(p.pullback>=30)g.push("healthy pullback");if(p.cooled>=20)g.push("RSI cooled");if(p.trend>=12)g.push("higher timeframes strong");if(p.turning>=15)g.push("turning up");return g.join(" · ");}
  if(r.status==="LEG2")return"paused "+(r.pause==null?"":r.pause.toFixed(0)+"% range · ")+"breaking its high, RSI rising";
  if(r.status==="EXTENDED")return r.ext>=8||r.ext>0?"still pumping ("+pct(r.ext)+" since alert)":"RSI very hot, wait for it to cool";
  if(r.status==="DIP")return"flushed below the alert price ("+pct(r.ext)+"), structure intact: waiting for it to lift off the low and RSI 15m to turn up";
  if(r.status==="AVOID")return r.retr>75?"gave back most of the pump":r.ext<0?"structure broken (below its pre-pump base)":"1h and 4h momentum both weak";
  const m=[];if(p.pullback===0)m.push("waiting for a pullback");if(p.cooled===0)m.push("RSI not cooled");if(p.turning<15)m.push("not turning up yet");if(p.trend<20)m.push("higher timeframe weak");return m.slice(0,2).join(" · ");
}
/* how far a coin ran after it first became BEST BUY / 2nd Leg (price at that moment -> now, and the highest point since) */
function sinceBuy(r){
  const one=(label,at,p0,now,pk)=>'<div class="gz-sbi"><b class="'+(now>=0?"pos":"neg")+'">'+pct(now)+'</b><small>'+(pk!=null?'high '+pct(pk)+' · ':"")+label+' · '+ago(Date.now()-at)+'</small></div>';
  const parts=[];
  if(r.zoneAt)parts.push(one("✦ BEST BUY",r.zoneAt,r.zonePrice,r.sinceBuy,r.peakBuy));
  if(r.legAt)parts.push(one("🚀 2nd Leg",r.legAt,r.legPrice,r.sinceLeg,r.peakLeg));
  return'<td class="gz-sb">'+(parts.join("")||'<span class="muted">not yet</span>')+'</td>';
}
/* voice + toast when a coin that reached BEST BUY / 2nd Leg keeps running: "STRK is up 10 percent since best buy" */
let msSeen=null;
function watchRuns(){
  if(!D)return;
  const cur={};for(const r of D.items||[]){cur[r.symbol+"|b"]=r.zoneMs||0;cur[r.symbol+"|l"]=r.legMs||0;}
  if(msSeen){
    const ups=[];for(const r of D.items||[]){
      if((r.zoneMs||0)>(msSeen[r.symbol+"|b"]||0))ups.push({base:r.base,pct:r.zoneMs,w:"best buy"});
      if((r.legMs||0)>(msSeen[r.symbol+"|l"]||0))ups.push({base:r.base,pct:r.legMs,w:"second leg"});}
    if(ups.length){
      if(window.NvxFx){NvxFx.flash(5000);if(window.NvxSound)NvxSound.goodChime();NvxFx.speak(ups.slice(0,3).map(u=>u.base.replace(/USDT$/,"")+" is up "+u.pct+" percent since "+u.w).join(". "));}
      if(window.NvxSound)NvxSound.toast("<b>"+ups.slice(0,3).map(u=>esc(u.base)+" +"+u.pct+"% since "+u.w).join(" · ")+"</b>",null,9000);}
  }
  msSeen=cur;
}
function inZone(r){return r.now!=null&&r.zone[0]!=null&&r.now>=r.zone[0]&&r.now<=r.zone[1];}
function render(){
  if(!D)return;
  const s=D.settings,items=D.items||[],c={BUY:0,LEG2:0,WATCH:0,DIP:0,WAIT:0,EXTENDED:0,AVOID:0};items.forEach(r=>c[r.status]++);
  {const g=$("gz-guard"),m=D.market;if(g){if(m&&m.on){g.hidden=false;g.innerHTML="<b>⚠ BTC is dumping</b> (BTC "+pct(m.d1)+" in about 1 h"+(m.d15<0?", "+pct(m.d15)+" in 15 min":"")+"). Just a warning: signals are still shown, but be careful with new entries.";}else g.hidden=true;}}
  accent=(c.BUY||c.LEG2)?"40,224,168":"70,200,255";
  const tb=$("tab-bz");if(tb){tb.hidden=!(c.BUY+c.LEG2);tb.textContent=c.BUY+c.LEG2;}
  $("gz-sub").textContent=s.enabled?"Coins from your alerts, scored on whether now is a sensible place to buy · refreshes every few seconds":"Engine is OFF — turn it on in Settings";
  $("gz-sum").innerHTML=[["all","All",items.length],["BUY","BEST BUY",c.BUY],["LEG2","2nd Leg",c.LEG2],["WATCH","Watch",c.WATCH],["DIP","Dip",c.DIP],["WAIT","Wait",c.WAIT],["EXTENDED","Extended",c.EXTENDED],["AVOID","Avoid",c.AVOID]]
    .map(([k,l,n])=>'<button type="button" class="gz-chip s-'+k+(filter===k?" on":"")+'" data-f="'+k+'">'+l+' <b>'+n+'</b></button>').join("");
  document.querySelectorAll("#gz-sum [data-f]").forEach(b=>b.onclick=()=>{filter=b.dataset.f;render();});
  renderTable(items);renderStats();if($("gz-settings").hidden)fillSettings();
}
function renderTable(items){
  const body=$("gz-body"),rows=items.filter(r=>filter==="all"||r.status===filter);
  if(!items.length){body.innerHTML='<p class="g-empty">No coins yet. When one of your alerts fires on a coin it appears here with a buy-zone score.<br><small>Make sure “Add to Golden Watchlist” is ticked on your alerts.</small></p>';return;}
  if(!rows.length){body.innerHTML='<p class="g-empty">No coins in this group right now.</p>';return;}
  body.innerHTML='<div class="g-scroll gz-scroll"><table class="g-table gz-table"><thead><tr><th>Coin</th><th>Status</th><th>Score</th><th title="How much this looks like the moments before real pumps (Pump Lab)">Pump potential</th><th>Price now</th><th>Entry zone</th><th title="How far the coin ran after it first became BEST BUY (or 2nd Leg), and its highest point since">Since BEST BUY</th><th>Pullback</th><th>Since alert</th><th>RSI 15m·1h·4h</th><th>Alert</th><th>After alert</th></tr></thead><tbody>'+
  rows.map(r=>{
    const z=inZone(r),parts=r.parts||{},tip="Pullback "+parts.pullback+"/30 · RSI cooled "+parts.cooled+"/20 · Trend "+parts.trend+"/20 · Turning up "+parts.turning+"/15 · Holding "+parts.support+"/10 · Liquidity "+parts.liquidity+"/5";
    const after=[["1h",r.o1h],["4h",r.o4h],["24h",r.o24h]].map(([l,o])=>'<span class="'+(o?(o.pct>=0?"pos":"neg"):"muted")+'">'+l+" "+(o?pct(o.pct):"…")+'</span>').join(" ");
    return '<tr data-sym="'+esc(r.symbol)+'" class="gz-r s-'+r.status+'">'+
    '<td class="g-coin">'+(window.NvxGolden&&NvxGolden.unseen&&NvxGolden.unseen(r.symbol)?'<span class="g-dot" title="New alert you have not opened yet — click the coin to clear this"></span>':"")+'<b>'+esc(r.base)+'</b>'+(r.count>1?' <span class="g-x">×'+r.count+'</span>':"")+(r.name?'<small class="gz-nm">'+esc(r.name)+'</small>':"")+'</td>'+
    '<td class="gz-st"><span class="gz-badge s-'+r.status+'">'+LABEL[r.status]+'</span><small>'+esc(why(r))+'</small></td>'+
    '<td class="gz-score" title="'+esc(tip)+'"><div class="gz-bar"><i style="width:'+r.score+'%"></i></div><b>'+r.score+'</b></td>'+pp(r.symbol)+
    '<td><b>'+px(r.now)+'</b>'+(z?'<small class="gz-in">IN ZONE</small>':"")+'</td>'+
    '<td>'+px(r.zone[0])+' – '+px(r.zone[1])+'</td>'+sinceBuy(r)+
    '<td>'+(r.retr==null?"—":r.retr.toFixed(0)+"%")+'</td><td class="'+(r.ext>=0?"pos":"neg")+'">'+pct(r.ext)+'</td>'+
    '<td>'+[r.r15,r.r1h,r.r4h].map(v=>v==null?"—":Math.round(v)).join(" · ")+'</td>'+
    '<td class="g-when"><b>'+esc(r.rule||"")+'</b><small>'+esc(clock(r.addedAt))+'</small></td><td class="gz-after">'+after+'</td></tr>';}).join("")+'</tbody></table></div>';
  body.querySelectorAll("tr[data-sym]").forEach(tr=>tr.onclick=()=>{if(window.NvxGolden&&NvxGolden.seen){NvxGolden.seen(tr.dataset.sym);const d=tr.querySelector(".g-dot");if(d)d.remove();}if(typeof openDetail==="function")openDetail(tr.dataset.sym);});
}
function cell(a){return !a||!a.n?'<span class="muted">…</span>':'<b class="'+(a.win>=50?"pos":"neg")+'">'+a.win+'%</b> <small>'+pct(a.avg)+' · '+a.n+'</small>';}
function renderStats(){
  const st=D.stats,el=$("gz-stats");
  if(!st||!st.total){el.innerHTML='<p class="g-empty">Statistics appear here after your alerts have fired for an hour or more.</p>';return;}
  const z=st.zone,small=st.total<20;
  el.innerHTML='<div class="g-scroll"><table class="g-table gz-stat"><thead><tr><th>Alert</th><th>Coins</th><th>After 1h</th><th>After 4h</th><th>After 24h</th><th>Avg peak</th></tr></thead><tbody>'+
    st.byRule.map(r=>'<tr><td class="g-coin"><b>'+esc(r.rule)+'</b></td><td>'+r.n+'</td><td>'+cell(r.o1h)+'</td><td>'+cell(r.o4h)+'</td><td>'+cell(r.o24h)+'</td><td class="pos">'+pct(r.peak)+'</td></tr>').join("")+
    '<tr class="gz-zrow"><td class="g-coin"><b>✦ BEST BUY ZONE entries</b></td><td>'+z.n+'</td><td>'+cell(z.z1h)+'</td><td>'+cell(z.z4h)+'</td><td class="muted">—</td><td class="muted">—</td></tr>'+
    (st.leg&&st.leg.n?'<tr class="gz-zrow"><td class="g-coin"><b>🚀 2ND LEG signals</b></td><td>'+st.leg.n+'</td><td>'+cell(st.leg.l1h)+'</td><td>'+cell(st.leg.l4h)+'</td><td class="muted">—</td><td class="muted">—</td></tr>':"")+'</tbody></table></div>'+
    '<p class="muted gz-note">Each cell: share of coins that were higher than at that moment · average move · number of coins. '+(small?"<b>Small sample ("+st.total+" coins) — treat these numbers as a rough guide only.</b> ":"")+'Past results do not guarantee future ones.</p>';
}

/* ---------- settings ---------- */
function fillSettings(){
  if(!D)return;const s=D.settings;
  $("gz-enabled").checked=!!s.enabled;$("gz-tg").checked=!!s.telegram;$("gz-th").value=s.threshold;$("gz-ext").value=s.extendedPct;$("gz-zf").value=s.zoneFrom;$("gz-zt").value=s.zoneTo;$("gz-av").value=s.avoidPct;$("gz-sb").value=s.stopBufferPct;$("gz-legon").checked=s.legOn!==false;$("gz-legch").value=s.legChasePct;$("gz-btcon").checked=s.btcGuard!==false;$("gz-btcpct").value=s.btcDropPct;
}
function renderSetups(){
  const el=$("gz-su-body");if(!el||!SU)return;
  const s=SU.settings,items=SU.items||[],en=SU.enrich||{};
  for(const[id,k]of[["gz-su-nsp","sp"],["gz-su-na","a"],["gz-su-nb","b"]]){const b=$(id);if(b&&document.activeElement!==b)b.checked=!!s.notify[k];}
  $("gz-su-sub").textContent=s.enabled?"Coins loading up BEFORE a pump · graded by how many independent confirmations agree · "+(SU.total||0)+" coins scanned":"Setups are OFF (turn them on in Settings)";
  const T=[["sp","S+","S+ SETUPS","most confirmations · highest probability"],["a","A","A SETUPS","strong, a few confirmations missing"],["b","B","B · WATCH ZONE","coiling, not yet confirmed · watch only"]];
  const ck=x=>'<span class="gz-su-ck '+(x.ok===true?"ok":x.ok===false?"no":"na")+'" title="'+esc(x.label+": "+x.v)+'">'+(x.ok===true?"✔ ":x.ok===false?"✘ ":"– ")+esc(x.label)+'</span>';
  let h="";
  for(const[k,badge,title,sub]of T){
    const L=items.filter(x=>x.tier===k);
    h+='<div class="gz-su-tier gz-su-'+k+'"><h3><span class="gz-su-badge">'+badge+'</span>'+title+' <small>'+L.length+' · '+sub+'</small></h3>'+(L.length?'<div class="gz-su-grid">'+L.map(x=>
      '<div class="gz-su-card" data-sym="'+esc(x.symbol)+'"><div class="gz-su-top"><b>'+esc(x.base)+'</b>'+(x.name?'<small class="gz-nm">'+esc(x.name)+'</small>':"")+'<span class="gz-su-sc">'+esc(x.score)+'</span></div>'+
      '<div class="gz-su-meta"><span>'+px(x.price)+'</span><span>seen '+ago(Date.now()-x.since)+(x.move!=null?' · <span class="'+(x.move>=0?"pos":"neg")+'">'+pct(x.move)+'</span> since':'')+'</span>'+(x.h1!=null?'<span>1h '+pct(x.h1)+'</span>':'')+(x.funding!=null?'<span>fund '+x.funding+'%</span>':'')+(x.oi1h!=null?'<span>OI '+pct(x.oi1h)+' 1h</span>':'')+(x.surge!=null?'<span>vol '+x.surge+'×</span>':'')+'</div>'+
      '<div class="gz-su-chips">'+x.checks.map(ck).join("")+'</div><div class="gz-su-act"><button class="btn gz-rd-btn" type="button" data-gold="'+esc(x.symbol)+'">'+(window.NvxGolden&&NvxGolden.has(x.symbol)?"In Golden ✦":"+ Golden ✦")+'</button></div></div>').join("")+'</div>':'<p class="g-empty">'+(k==="sp"?"No S+ setup right now. A real one needs 7+ confirmations including price coiling, rising volume and agreeing order flow.":"None right now.")+'</p>')+'</div>';
  }
  if(!items.length&&en.ok===0&&en.fail>0)h+='<p class="muted gz-note">Order-book / trade data could not be loaded ('+esc(en.lastErr||"")+'). S+ needs it; A and B still work from price, volume, funding and open interest.</p>';
  el.innerHTML=h;
  el.querySelectorAll(".gz-su-card").forEach(c=>c.onclick=ev=>{if(ev.target.closest("[data-gold]"))return;if(typeof openDetail==="function")openDetail(c.dataset.sym);});
  el.querySelectorAll("[data-gold]").forEach(b=>b.onclick=()=>{if(window.NvxGolden)NvxGolden.toggle(b.dataset.gold);setTimeout(renderSetups,600);});
  const st=SU.stats||{};
  $("gz-su-stats").innerHTML='<div class="gz-su-rec">'+T.map(([k,b])=>{const a=st[k]||{};return '<span><b>'+b+'</b> · '+(a.total||0)+' logged · '+(a.resolved?'<b>'+a.hit+'% hit</b> +'+s.hitPct+'% before -'+s.missPct+'% · '+a.miss+'% miss · '+a.flat+'% flat ('+a.resolved+' measured'+(a.minToHit!=null?', median '+a.minToHit+' min to hit':'')+')':'being measured')+'</span>';}).join("")+'</div><p class="muted gz-note">Every graded coin is followed for 4 hours: a hit = +'+s.hitPct+'% reached before -'+s.missPct+'%. This measured record is the real accuracy of each grade, not a promise. Decision aid, not financial advice.</p>';
}
function fillSetups(){const s=SU&&SU.settings;if(!s)return;$("gz-su-on").checked=!!s.enabled;$("gz-su-tg").checked=!!s.telegram;$("gz-su-hit").value=s.hitPct;$("gz-su-miss").value=s.missPct;$("gz-su-tight").value=s.tightPct;$("gz-su-msp").value=s.minSp;$("gz-su-ma").value=s.minA;$("gz-su-mb").value=s.minB;$("gz-su-minv").value=s.minQuoteVolume;$("gz-su-cd").value=s.cooldownH;}
function suNotify(){return{sp:$("gz-su-nsp").checked,a:$("gz-su-na").checked,b:$("gz-su-nb").checked};}
$("gz-su-cfg").onclick=()=>{const f=$("gz-su-set");f.hidden=!f.hidden;if(!f.hidden)fillSetups();};
for(const id of["gz-su-nsp","gz-su-na","gz-su-nb"])$(id).onchange=async()=>{const d=await call("PUT","/api/setups/settings",{notify:suNotify()});if(d&&SU){SU.settings=d.settings;note("Notifications: "+([["sp","S+"],["a","A"],["b","B"]].filter(([k])=>d.settings.notify[k]).map(x=>x[1]).join(" + ")||"none"));}else renderSetups();};
$("gz-su-save").onclick=async()=>{const d=await call("PUT","/api/setups/settings",{enabled:$("gz-su-on").checked,telegram:$("gz-su-tg").checked,notify:suNotify(),hitPct:$("gz-su-hit").value,missPct:$("gz-su-miss").value,tightPct:$("gz-su-tight").value,minSp:$("gz-su-msp").value,minA:$("gz-su-ma").value,minB:$("gz-su-mb").value,minQuoteVolume:$("gz-su-minv").value,cooldownH:$("gz-su-cd").value});
  if(d){$("gz-su-msg").textContent="Saved ✓";setTimeout(()=>$("gz-su-msg").textContent="",2500);await load();fillSetups();}};
$("gz-su-clear").onclick=async()=>{if(!confirm("Clear the setups list and its measured record?"))return;const d=await call("DELETE","/api/setups/log");if(d)load();};

/* ---- Daily Base ---- */
let DL=null;
async function loadDaily(){try{const r=await fetch("/api/daily",{cache:"no-store"});if(r.ok){DL=await r.json();renderDaily();}}catch{}}
function renderDaily(){
  const el=$("gz-dl-body");if(!el||!DL)return;
  const s=DL.settings,st=DL.stats||{},card=(x,k)=>'<div class="gz-su-card" data-sym="'+esc(x.symbol)+'"><div class="gz-su-top"><b>'+esc(x.base)+'</b>'+(x.name?'<small class="gz-nm">'+esc(x.name)+'</small>':"")+'<span class="gz-su-sc">'+(k==="w"?"WAKING":k==="b"?"BASE":k==="r"?"RUNNING":"FADED")+'</span></div>'+
    '<div class="gz-su-meta"><span>'+px(x.price)+'</span>'+(k==="w"?'<span>volume '+x.wakeVol+'× the base</span><span>+'+x.runFromMid+'% from base middle</span>':k==="b"?'<span>volume 3d '+x.vol3+'× the base</span><span>top of the base</span>':'<span>pumped <b class="pos">+'+x.pumped+'%</b></span><span>'+x.daysSince+' d ago</span><span>from peak <span class="'+(x.fromPeak>=-10?"pos":"neg")+'">'+pct(x.fromPeak)+'</span></span>')+(x.bleed!=null&&k!=="r"&&k!=="f"?'<span>bleed '+Math.round(x.bleed)+'% from the 90 d high</span>':'')+'<span>base '+x.baseDays+' d</span></div>'+
    '<div class="gz-su-act"><button class="btn gz-rd-btn" type="button" data-gold="'+esc(x.symbol)+'">'+(window.NvxGolden&&NvxGolden.has(x.symbol)?"In Golden ✦":"+ Golden ✦")+'</button></div></div>';
  const grp=(k,title,sub,L,empty)=>'<div class="gz-su-tier gz-su-'+(k==="w"?"sp":k==="b"?"a":"b")+'"><h3>'+title+' <small>'+L.length+' · '+sub+'</small></h3>'+(L.length?'<div class="gz-su-grid">'+L.map(x=>card(x,k)).join("")+'</div>':'<p class="g-empty">'+empty+'</p>')+'</div>';
  let h="";
  if(!s.enabled)h+='<p class="muted gz-note">Daily Base is OFF.</p>';
  else if(!st.lastRound&&!(DL.waking.length||DL.base.length||DL.running.length||DL.faded.length))h+='<p class="g-empty gz-rd-warm">Reading the daily charts: '+(st.scanned||0)+' / '+(st.total||"…")+' coins. The first full round takes a few minutes; nothing is blocked until it is done.</p>';
  h+=grp("w","🌅 WAKING","volume woke up, price just leaving the base · the early window",DL.waking,"No coin is waking up from a base right now.");
  h+=grp("b","🧱 BASE","coiling at the top of a quiet base, volume starting to rise · watch list",DL.base,"No coin is coiling at the top of a base right now.");
  h+=grp("r","🚀 RUNNING","already pumped from a base in the last 20 days · how much it pumped",DL.running,"None.");
  h+=grp("f","📉 FADED","pumped, then gave most of it back",DL.faded,"None.");
  el.innerHTML=h;
  el.querySelectorAll(".gz-su-card").forEach(c=>c.onclick=ev=>{if(ev.target.closest("[data-gold]"))return;if(typeof openDetail==="function")openDetail(c.dataset.sym);});
  el.querySelectorAll("[data-gold]").forEach(b=>b.onclick=()=>{if(window.NvxGolden)NvxGolden.toggle(b.dataset.gold);setTimeout(renderDaily,600);});
  const bt=DL.bt,g=a=>a&&a.n?a.hit+"% reached +"+bt.hitPct+"% within "+bt.hitDays+" days ("+a.n+" cases, median best "+pct(a.medMax)+", day-"+bt.hitDays+" close avg "+pct(a.avgEnd)+")":"no cases yet";
  $("gz-dl-stats").innerHTML=bt?'<p class="muted gz-note"><b>Measured on '+bt.coins+' coins\' own past daily charts</b> (same rules replayed day by day): WAKING → '+g(bt.waking)+' · BASE → '+g(bt.base)+' · every coin-day → '+g(bt.all)+'. If WAKING / BASE are not clearly above "every coin-day", the pattern has no edge; trust this record, not the pictures of coins that already pumped. Decision aid, not financial advice.</p>':'<p class="muted gz-note">The measured record appears after the first full scan.</p>';
}
function fillDaily(){if(!DL)return;const s=DL.settings;$("gz-dl-gs").checked=!!s.gateSetups;$("gz-dl-gr").checked=!!s.gateRadar;$("gz-dl-wv").value=s.wakeVol;$("gz-dl-run").value=s.maxWakeRun;$("gz-dl-q").value=s.quietRange;$("gz-dl-hit").value=s.hitPct;}
$("gz-dl-cfg").onclick=()=>{const f=$("gz-dl-set");f.hidden=!f.hidden;if(!f.hidden)fillDaily();};
$("gz-dl-save").onclick=async()=>{const d=await call("PUT","/api/daily/settings",{gateSetups:$("gz-dl-gs").checked,gateRadar:$("gz-dl-gr").checked,wakeVol:$("gz-dl-wv").value,maxWakeRun:$("gz-dl-run").value,quietRange:$("gz-dl-q").value,hitPct:$("gz-dl-hit").value});
  if(d){$("gz-dl-msg").textContent="Saved ✓ re-scanning";setTimeout(()=>$("gz-dl-msg").textContent="",3500);loadDaily();}};
function renderRadar(){
  const el=$("gz-rd-body");if(!el||!RD)return;
  const s=RD.settings,items=RD.items||[];
  $("gz-rd-sub").textContent=s.enabled?"Coins that just started moving with a volume jump · any coin, not only your alerts":"Radar is OFF (turn it on in Settings)";
  if(!items.length){el.innerHTML='<p class="g-empty gz-rd-warm">'+(!s.enabled?"Radar is off.":RD.warm<RD.warmNeed?"Warming up: collecting price and volume history ("+RD.warm+" / "+RD.warmNeed+" min). Hits appear here after that.":"No coin is starting a pump right now. Needs +"+s.movePct+"% in 10 min with volume "+s.volMult+"× normal after a quiet stretch.")+"</p>";}
  else el.innerHTML='<div class="g-scroll"><table class="g-table gz-table"><thead><tr><th>Coin</th><th>Detected</th><th>Move 10m</th><th>Volume</th><th title="Pump Lab score">Pump potential</th><th>At hit</th><th>Now</th><th>Since hit</th><th>After 15m · 1h · 4h</th><th></th></tr></thead><tbody>'+items.map(e=>{
    const fresh=Date.now()-e.at<20*60000,after=[["15m",e.o15],["1h",e.o1h],["4h",e.o4h]].map(([l,v])=>'<span class="'+(v==null?"muted":v>=0?"pos":"neg")+'">'+l+" "+(v==null?"…":pct(v))+'</span>').join(" ");
    return '<tr data-sym="'+esc(e.symbol)+'" class="gz-r'+(fresh?" gz-rd-new":"")+'"><td class="g-coin"><b>'+esc(e.base)+'</b>'+(e.name?'<small class="gz-nm">'+esc(e.name)+'</small>':"")+'</td>'+
    '<td class="g-when"><b>'+hms(e.at)+'</b><small>'+ago(Date.now()-e.at)+'</small></td><td class="pos"><b>'+pct(e.move)+'</b>'+(e.kind==='burst'?' <small title="Volume burst: +'+pct(e.move)+' in 5 min">⚡ burst</small>':'')+'</td><td>'+e.surge.toFixed(1)+'×</td>'+pp(e.symbol)+
    '<td>'+px(e.price)+'</td><td><b>'+px(e.now)+'</b></td><td class="'+(e.since>=0?"pos":"neg")+'">'+pct(e.since)+'</td><td class="gz-after">'+after+'</td>'+
    '<td><button class="btn gz-rd-btn" type="button" data-gold="'+esc(e.symbol)+'">'+(window.NvxGolden&&NvxGolden.has(e.symbol)?"In Golden ✦":"+ Golden ✦")+'</button></td></tr>';}).join("")+'</tbody></table></div>';
  el.querySelectorAll("tr[data-sym]").forEach(tr=>tr.onclick=ev=>{if(ev.target.closest("[data-gold]"))return;if(typeof openDetail==="function")openDetail(tr.dataset.sym);});
  el.querySelectorAll("[data-gold]").forEach(b=>b.onclick=()=>{if(window.NvxGolden)NvxGolden.toggle(b.dataset.gold);setTimeout(renderRadar,600);});
  const st=RD.stats,se=$("gz-rd-stats");
  se.innerHTML=st&&st.total?'<p class="muted gz-note">Radar record ('+st.total+' hits): after 15 min '+cell1(st.o15)+' · after 1 h '+cell1(st.o1h)+' · after 4 h '+cell1(st.o4h)+(st.peak!=null?' · average peak '+pct(st.peak):"")+'.'+(st.split&&(st.split.own.o1h.n||st.split.mkt.o1h.n)?'<br>Own move (beat the market by 3%+): 1 h '+cell1(st.split.own.o1h)+' · with the market: 1 h '+cell1(st.split.mkt.o1h):'')+(st.heldByMarket?'<br>Held back in the last 24 h because the coin only moved with the market (or many coins fired in the same minutes): '+st.heldByMarket+'.':'')+' Past results do not guarantee future ones.</p>':"";
}
function fillRadar(){
  if(!RD)return;const r=RD.settings;
  fetch("/api/nextra",{cache:"no-store"}).then(x=>x.ok?x.json():null).then(d=>{if(d&&$("gz-rd-nx"))$("gz-rd-nx").checked=!!d.settings.enabled;}).catch(()=>{});
  $("gz-rd-on").checked=!!r.enabled;$("gz-rd-tg").checked=!!r.telegram;$("gz-rd-move").value=r.movePct;$("gz-rd-vol").value=r.volMult;$("gz-rd-minv").value=r.minQuoteVolume;
  $("gz-rd-cap").value=r.maxHourPct;$("gz-rd-cd").value=r.cooldownH;$("gz-rd-max").value=r.maxPerHour;$("gz-rd-big").checked=r.excludeBig!==false;$("gz-rd-burst").checked=r.burstOn!==false;$("gz-rd-bp").value=r.burstMovePct??1.5;$("gz-rd-bm").value=r.burstMult??8;$("gz-rd-mcap").value=Math.round((r.maxMcap||1.5e9)/1e6);if($("gz-rd-rel"))$("gz-rd-rel").checked=r.relOn!==false;if($("gz-rd-relm"))$("gz-rd-relm").value=r.relMin??1.5;if($("gz-rd-clu"))$("gz-rd-clu").value=r.clusterMax??3;$("gz-rd-excl").value=(r.excludeList||[]).join(" ");
  if(RD.bigList)$("gz-rd-biglist").textContent="Skips every coin whose market cap is above the limit below (BTC, ETH, TRX, DOGE, PEPE and the like). If a coin's market cap is unknown, a fixed list of "+RD.bigList.length+" major coins is used instead.";
}
$("gz-rd-cfg").onclick=()=>{const f=$("gz-rd-set");f.hidden=!f.hidden;if(!f.hidden)fillRadar();};
$("gz-rd-save").onclick=async()=>{
  const d=await call("PUT","/api/radar/settings",{enabled:$("gz-rd-on").checked,telegram:$("gz-rd-tg").checked,movePct:$("gz-rd-move").value,volMult:$("gz-rd-vol").value,minQuoteVolume:$("gz-rd-minv").value,maxHourPct:$("gz-rd-cap").value,cooldownH:$("gz-rd-cd").value,maxPerHour:$("gz-rd-max").value,excludeBig:$("gz-rd-big").checked,maxMcap:Number($("gz-rd-mcap").value)*1e6,burstOn:$("gz-rd-burst").checked,burstMovePct:$("gz-rd-bp").value,burstMult:$("gz-rd-bm").value,relOn:$("gz-rd-rel")?$("gz-rd-rel").checked:undefined,relMin:$("gz-rd-relm")?$("gz-rd-relm").value:undefined,clusterMax:$("gz-rd-clu")?$("gz-rd-clu").value:undefined,excludeList:$("gz-rd-excl").value});
  if(d){$("gz-rd-msg").textContent="Saved ✓";setTimeout(()=>$("gz-rd-msg").textContent="",2500);await load();fillRadar();}
};
$("gz-rd-nx")&&($("gz-rd-nx").onchange=async e=>{const on=e.target.checked,d=await call("PUT","/api/nextra/settings",{enabled:on});if(d)note(on?"NEXTRA is ON - open the ⚡ NEXTRA tab.":"NEXTRA is off.");else e.target.checked=!on;});
$("gz-rd-defaults").onclick=async()=>{if(!confirm("Reset the Early Pump Radar settings to the defaults?"))return;const d=await call("POST","/api/radar/settings/reset");if(d){await load();fillRadar();}};
const cell1=a=>!a||!a.n?"…":a.win+"% up (avg "+pct(a.avg)+", "+a.n+" coins)";
window.NvxCall=(...a)=>call(...a);
async function call(method,url,body){
  let pin="";try{pin=localStorage.getItem("nvx-pin")||"";}catch{}
  if(!pin){pin=(prompt("Enter your alert PIN to change Golden tab settings:")||"").trim();if(!pin)return null;}
  try{const r=await fetch(url,{method,headers:{"content-type":"application/json","x-alert-pin":pin},body:body?JSON.stringify(body):undefined});const d=await r.json().catch(()=>({}));
    if(r.status===401){try{localStorage.removeItem("nvx-pin");}catch{}note("Wrong PIN — nothing changed.");return null;}
    if(!r.ok){note(d.error||"Something went wrong ("+r.status+")");return null;}
    try{localStorage.setItem("nvx-pin",pin);}catch{}return d;}catch{note("Could not reach the server.");return null;}
}
$("gz-set-btn").onclick=()=>{const h=$("gz-settings");h.hidden=!h.hidden;if(!h.hidden)fillSettings();};
$("gz-save").onclick=async()=>{
  const d=await call("PUT","/api/buyzone/settings",{enabled:$("gz-enabled").checked,telegram:$("gz-tg").checked,threshold:$("gz-th").value,extendedPct:$("gz-ext").value,zoneFrom:$("gz-zf").value,zoneTo:$("gz-zt").value,avoidPct:$("gz-av").value,stopBufferPct:$("gz-sb").value,legOn:$("gz-legon").checked,legChasePct:$("gz-legch").value,btcGuard:$("gz-btcon").checked,btcDropPct:$("gz-btcpct").value});
  if(d){$("gz-msg").textContent="Saved ✓";setTimeout(()=>$("gz-msg").textContent="",2500);await load();fillSettings();}
};
$("gz-defaults").onclick=async()=>{if(!confirm("Reset all Golden tab settings to the defaults?"))return;const d=await call("POST","/api/buyzone/settings/reset");if(d){await load();fillSettings();}};
$("gz-rd-clear").onclick=async()=>{if(!confirm("Clear the radar list and its record?"))return;const d=await call("DELETE","/api/radar/log");if(d)load();};
$("gz-reset").onclick=async()=>{if(!confirm("Delete the collected statistics? (Your alerts and watchlist are not touched.)"))return;const d=await call("DELETE","/api/buyzone/stats");if(d)load();};

/* ---------- background animation: the "reactor" from your reference video, redrawn as light canvas code ----------
   calm rotating rings, then every 8 s a burst of radial lines + nodes and a scan line, then calm again.
   Runs only while the Golden tab is open and the page is visible; turns green while a coin is in the BEST BUY zone. */
const ease=x=>1-Math.pow(1-x,3);
function startFx(){
  const cv=$("gz-fx");if(!cv||fx)return;
  const g=cv.getContext("2d"),still=matchMedia("(prefers-reduced-motion: reduce)").matches;
  let W=0,H=0,dpr=1;
  const size=()=>{dpr=Math.min(devicePixelRatio||1,1.5);W=cv.width=Math.round(innerWidth*dpr);H=cv.height=Math.round(innerHeight*dpr);};
  size();
  /* fixed random layout, so the burst looks the same every cycle */
  let seed=7;const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
  const rays=Array.from({length:230},()=>({a:rnd()*6.2832,len:.25+rnd()*.75,node:rnd()<.8,sz:.6+rnd()*1.6,ph:rnd()}));
  const rings=[{r:1,w:.016,gap:[.2,.55,.15],v:.18},{r:.86,w:.03,gap:[.45,.2,.2],v:-.26},{r:.72,w:.012,gap:[.1,.35,.4],v:.34},{r:.58,w:.022,gap:[.3,.3,.3],v:-.45},{r:.4,w:.014,gap:[.5,.1,.3],v:.6}];
  const t0=performance.now();let raf=0,last=0;
  function frame(t){
    const T=(t-t0)/1000,light=document.documentElement.getAttribute("data-theme")==="light",glass=document.documentElement.getAttribute("data-theme")==="glass",rgb=light?"22,104,190":(window.NvxFx?NvxFx.rgb().join(","):accent),k=(light?.8:glass?1.3:1)*(window.NvxFx?NvxFx.boost():1);
    const cx=W/2,cy=H*.46,R=Math.min(W,H)*(glass?.36:.3);
    g.clearRect(0,0,W,H);g.lineCap="round";
    const stroke=(a,w,al)=>{g.lineWidth=w;g.strokeStyle="rgba("+rgb+","+(al*k)+")";g.stroke();};
    /* outer tick ring */
    g.save();g.translate(cx,cy);g.rotate(T*.05);
    for(let i=0;i<120;i++){const a=i/120*6.2832,l=i%10===0?.05:.022;g.beginPath();g.moveTo(Math.cos(a)*R*1.12,Math.sin(a)*R*1.12);g.lineTo(Math.cos(a)*R*(1.12+l),Math.sin(a)*R*(1.12+l));stroke(0,dpr*(i%10===0?1.6:.8),.32);}
    g.restore();
    /* rotating ring arcs (a soft wide stroke under a thin bright one = glow without shadowBlur) */
    for(const rg of rings){
      let a=T*rg.v+rg.r*3;
      for(const part of rg.gap){const len=part*6.2832*.8;
        g.beginPath();g.arc(cx,cy,R*rg.r,a,a+len);stroke(0,R*rg.w*2.6,.07);
        g.beginPath();g.arc(cx,cy,R*rg.r,a,a+len);stroke(0,Math.max(1,R*rg.w*.55),.55);
        a+=part*6.2832;}
    }
    /* centre */
    g.beginPath();g.arc(cx,cy,R*.1+Math.sin(T*2)*R*.006,0,6.2832);stroke(0,dpr*1.4,.5);
    g.beginPath();g.arc(cx,cy,R*.03,0,6.2832);g.fillStyle="rgba("+rgb+","+(.7*k)+")";g.fill();
    /* burst: every 8 s */
    const c=T%8,b=c>2.6&&c<5.6?(c-2.6)/3:0;
    if(b>0){
      const e=ease(b),al=Math.sin(b*3.1416),r0=R*.62;
      for(const p of rays){
        const reach=r0+R*(.15+p.len*1.15)*e,x0=cx+Math.cos(p.a)*r0,y0=cy+Math.sin(p.a)*r0,x1=cx+Math.cos(p.a)*reach,y1=cy+Math.sin(p.a)*reach;
        g.beginPath();g.moveTo(x0,y0);g.lineTo(x1,y1);stroke(0,dpr*.7,.34*al);
        if(p.node){g.beginPath();g.arc(x1,y1,p.sz*dpr*(.6+al),0,6.2832);g.fillStyle="rgba("+rgb+","+(.85*al*k)+")";g.fill();}
      }
      /* scan line */
      const gr=g.createLinearGradient(0,0,W,0);gr.addColorStop(0,"rgba("+rgb+",0)");gr.addColorStop(.5,"rgba("+rgb+","+(.5*al*k)+")");gr.addColorStop(1,"rgba("+rgb+",0)");
      g.fillStyle=gr;g.fillRect(0,cy-dpr,W,dpr*2);
    }
  }
  const tick=t=>{raf=requestAnimationFrame(tick);if(t-last<33)return;last=t;frame(t);};
  const onSize=()=>{size();if(still)frame(t0+3500);};
  addEventListener("resize",onSize);
  if(still)frame(t0+3500);else raf=requestAnimationFrame(tick);
  fx={stop(){cancelAnimationFrame(raf);removeEventListener("resize",onSize);g.clearRect(0,0,W,H);}};
}
function stopFx(){if(fx){fx.stop();fx=null;}}
document.addEventListener("visibilitychange",()=>{if(document.hidden)stopFx();else if(tab==="golden")startFx();});

/* ---------- Pump Lab panel ---------- */
const FNAME={volBuild:"Volume, last 1 h vs normal (×)",volSpike:"Biggest 15m volume bar vs normal (×)",coil:"Price range of the last 8 h (%)",rsi15:"RSI 15m",rsiTurn:"RSI 15m change in 1 h",dropped:"Drop from 6 h ago to its low (%)",recov:"Bounce off the 6 h low (%)",rel4h:"4 h move vs BTC (%)",chg24:"24 h change (%)",posRange:"Position in 24 h range (0 low, 1 high)"};
const nf=v=>v==null?"—":Math.abs(v)>=100?v.toFixed(0):Math.abs(v)>=10?v.toFixed(1):v.toFixed(2);
function binText(e,b){return b===0?"below "+nf(e[0]):b===e.length?"above "+nf(e[e.length-1]):nf(e[b-1])+" to "+nf(e[b]);}
function renderLab(){
  const el=$("gz-lab-body");if(!el||!LAB)return;
  const r=LAB.report,run=LAB.run||{},s=LAB.settings;
  const prog=$("gz-lab-prog");prog.hidden=!run.running;
  if(run.running){$("gz-lab-bar").style.width=Math.round(run.done/Math.max(1,run.total)*100)+"%";$("gz-lab-ptxt").textContent="Backfilling "+run.done+" / "+run.total+" coins ("+(run.phase||"")+"). It runs slowly on purpose so the screener stays fast.";}
  $("gz-lab-run").disabled=!!run.running;
  $("gz-lab-sub").textContent=run.running?"Learning from past pumps…":r&&r.ok?r.events+" pumps found in "+r.coins+" coins · last run "+ago(Date.now()-LAB.lastRun):"Learns from public MEXC candles what coins looked like before they pumped · no API key";
  if(!r){el.innerHTML='<p class="g-empty gz-rd-warm">Not run yet. It starts by itself a few minutes after the screener has loaded, or press <b>Run backfill</b> (needs your PIN). It takes a few minutes.</p>';return;}
  if(!r.ok){el.innerHTML='<p class="g-empty gz-rd-warm">'+esc(r.reason||"Not enough data yet.")+'</p>';return;}
  const v=r.validation,top=v&&v.buckets[0];
  let html=topHtml()+'<p class="gz-note gz-lab-intro">A pump = up <b>'+s.pumpPct+'%</b> within <b>'+s.windowH+' h</b>. Found <b>'+r.events+'</b> ('+r.bigEvents+' of them ≥ '+s.bigPct+'%). At a random moment a coin starts such a pump about <b>'+(r.baseRate==null?"—":r.baseRate+"%")+'</b> of the time. Pump Potential (0–100) says how much a coin\'s last hours look like the hours before those pumps, compared with normal moments.</p>';
  if(v){
    const strong=top&&top.lift>=1.8,weak=!top||top.lift<1.3;
    html+='<div class="g-scroll"><table class="g-table gz-stat"><thead><tr><th>Score group (tested on newer data it did not learn from)</th><th>Pumps in this group</th><th>Normal moments</th><th>Lift</th><th>Rough pump chance</th></tr></thead><tbody>'+
      v.buckets.map(x=>'<tr><td class="g-coin"><b>'+esc(x.label)+'</b></td><td>'+x.share+'% <small>('+x.events+')</small></td><td>'+x.controlShare+'%</td><td><b class="'+(x.lift>=1.3?"pos":x.lift<0.8?"neg":"")+'">'+x.lift+'×</b></td><td>'+(x.rate==null?"—":x.rate+"%")+'</td></tr>').join("")+'</tbody></table></div>'+
      '<p class="gz-note">'+(strong?"<b>The score has a real edge on unseen data</b>: ":weak?"<b>Weak edge so far</b>, do not lean on the score: ":"<b>Some edge</b>: ")+'coins scoring 90+ were '+(top?top.lift:"—")+'× more likely to start a pump than a normal moment ('+v.testEvents+' test pumps, so treat it as a rough guide). It improves as more pumps are collected.</p>';
  }else html+='<p class="gz-note">Not enough pumps yet to test the score on unseen data. It will be validated automatically once more pumps are collected.</p>';
  html+=sourcesHtml();
  html+='<details class="gz-lab-det"><summary>What pumps looked like before they started (vs normal)</summary><div class="g-scroll"><table class="g-table gz-stat"><thead><tr><th>Signal</th><th>Before pumps (median)</th><th>Normal (median)</th><th>Strongest zone</th><th>Lift</th></tr></thead><tbody>'+
    r.features.map(f=>{let bi=0;f.weights.forEach((w,i)=>{if(w>f.weights[bi])bi=i;});const bn=f.bins[bi];
      return'<tr><td class="g-coin"><b>'+esc(FNAME[f.name]||f.name)+'</b></td><td><b>'+nf(f.pumpMedian)+'</b></td><td>'+nf(f.normalMedian)+'</td><td>'+esc(binText(f.edges,bi))+'</td><td><b class="'+(bn.lift>=1.3?"pos":"")+'">'+bn.lift+'×</b></td></tr>';}).join("")+
    '</tbody></table></div><p class="gz-note">Lift = how many times more common that zone is before pumps than at normal moments. All signals are plain price, volume and RSI 15m facts (no moving averages).</p></details>';
  if(r.topPumps&&r.topPumps.length)html+='<p class="gz-note">Biggest pumps found: '+r.topPumps.map(p=>'<b>'+esc(p.s.replace(/USDT$/,""))+'</b> +'+Math.round(p.pk)+'% <small>('+clock(p.t)+')</small>').join(" · ")+'</p>';
  html+='<p class="gz-note">Statistical decision aid only. A high score does not mean a coin will pump, and a pump can fade quickly. Not financial advice.</p>';
  el.innerHTML=html;wireTop(el);
}
function wireTop(el){
  el.querySelectorAll(".gz-top tr[data-sym]").forEach(tr=>tr.onclick=ev=>{if(ev.target.closest("[data-gold]"))return;if(typeof openDetail==="function")openDetail(tr.dataset.sym);});
  el.querySelectorAll(".gz-top [data-gold]").forEach(x=>x.onclick=()=>{if(window.NvxGolden)NvxGolden.toggle(x.dataset.gold);setTimeout(renderLab,600);});
}
/* the market-wide board: coins that look most like the moments before pumps right now (no alert needed) */
function topHtml(){
  if(!TOP||!TOP.hasModel)return"";
  const it=TOP.items||[];
  if(!it.length)return'<p class="gz-note">🔭 <b>Highest Pump Potential right now</b>: scanning the market in batches, the list fills in a few minutes.</p>';
  return'<div class="gz-top"><p class="gz-note"><b>🔭 Highest Pump Potential right now</b> · '+TOP.scanned+' coins scored in the last 25 min · not a prediction, check the chart</p><div class="g-scroll"><table class="g-table gz-table"><thead><tr><th>Coin</th><th>Score</th><th>Why it stands out</th><th>Price</th><th>24h</th><th></th></tr></thead><tbody>'+
    it.map(e=>'<tr data-sym="'+esc(e.symbol)+'" class="gz-r"><td class="g-coin"><b>'+esc(e.base)+'</b>'+(e.name?'<small class="gz-nm">'+esc(e.name)+'</small>':"")+'</td><td><span class="pp pp-'+(e.top1?"hot":e.score>=70?"warm":"cool")+'">'+e.score+'</span>'+(e.top1?' <small>top 1%</small>':"")+'</td><td class="gz-why">'+esc(e.good.slice(0,3).join(" · ")||"nothing stands out")+'<div class="tgs">'+tagHtml(e.tags,5)+'</div></td><td>'+px(e.price)+'</td><td class="'+(e.chg24>=0?"pos":"neg")+'">'+pct(e.chg24)+'</td><td><button class="btn gz-rd-btn" type="button" data-gold="'+esc(e.symbol)+'">'+(window.NvxGolden&&NvxGolden.has(e.symbol)?"In Golden ✦":"+ Golden ✦")+'</button></td></tr>').join("")+'</tbody></table></div></div>';
}
/* what extra data the lab is collecting, and the forward test that decides whether it earns a place in the score */
function sourcesHtml(){
  if(!LAB)return"";
  const d=LAB.delta||{},f=LAB.forward;const oi=LAB.oiCoins||0;
  let h='<p class="gz-note"><b>Data collected for the next step:</b> volume vs its 20-bar average and an estimated delta are already part of the score. '+
    'Real delta (taker buys minus sells from MEXC trades): '+(d.ok===true?'<b class="pos">working</b>':d.ok===false?'<b class="neg">not available</b> ('+esc(d.error||"unknown")+')':'not tried yet')+'. '+
    'OI history: <b>'+oi+'</b> coins have a 1 h change. Live log: <b>'+(LAB.liveRows||0)+'</b> scored moments.</p>';
  if(!f)return h;
  if(!f.ok)return h+'<p class="gz-note">🧪 <b>Forward test</b> (does real delta / OI / volume trend really precede pumps on live data?) is collecting: '+f.done+' of '+f.need+' finished moments (each needs 4 h to finish).</p>';
  h+='<div class="g-scroll"><table class="g-table gz-stat"><thead><tr><th>Forward test on live data ('+f.done+' moments, '+f.pumps+' pumps, '+f.base+'% base)</th><th>Pump rate when HIGH (top third)</th><th>Pump rate when LOW (bottom third)</th><th>Lift when high</th></tr></thead><tbody>'+
    f.items.map(i=>'<tr><td class="g-coin"><b>'+esc(i.name)+'</b><small class="gz-nm">n='+i.n+'</small></td><td>'+i.topRate+'% <small>('+i.topN+')</small></td><td>'+i.botRate+'% <small>('+i.botN+')</small></td><td><b class="'+(i.lift>=1.3?"pos":i.lift<0.8?"neg":"")+'">'+(i.lift==null?"—":i.lift+"×")+'</b></td></tr>').join("")+'</tbody></table></div>'+
    '<p class="gz-note">'+(f.estVsReal?'Estimated delta vs real delta agree with correlation <b>'+f.estVsReal.r+'</b> ('+f.estVsReal.n+' coins): '+(f.estVsReal.r>=.5?"the estimate is a decent stand-in.":"the estimate is a weak stand-in, real delta is the one to trust.")+' ':'')+'A lift above 1.3× on enough pumps means that signal earns a place in the score. Small samples are noisy.</p>';
  return h;
}
function fillLab(){
  if(!LAB)return;const s=LAB.settings;
  $("gz-lab-on").checked=s.enabled!==false;$("gz-lab-big").checked=s.excludeBig!==false;$("gz-lab-fut").checked=s.futuresOnly!==false;$("gz-lab-pump").value=s.pumpPct;$("gz-lab-win").value=s.windowH;$("gz-lab-bigp").value=s.bigPct;
  $("gz-lab-minv").value=s.minQuoteVolume;$("gz-lab-max").value=s.maxCoins;$("gz-lab-pages").value=s.pages;$("gz-lab-ref").value=s.refreshH;
}
$("gz-lab-cfg").onclick=()=>{const f=$("gz-lab-set");f.hidden=!f.hidden;if(!f.hidden)fillLab();};
$("gz-lab-run").onclick=async()=>{const d=await call("POST","/api/pumplab/run");if(d){note("Pump Lab started, it takes a few minutes");loadLab(true);}};
$("gz-lab-save").onclick=async()=>{
  const d=await call("PUT","/api/pumplab/settings",{enabled:$("gz-lab-on").checked,excludeBig:$("gz-lab-big").checked,futuresOnly:$("gz-lab-fut").checked,pumpPct:$("gz-lab-pump").value,windowH:$("gz-lab-win").value,bigPct:$("gz-lab-bigp").value,minQuoteVolume:$("gz-lab-minv").value,maxCoins:$("gz-lab-max").value,pages:$("gz-lab-pages").value,refreshH:$("gz-lab-ref").value});
  if(d){$("gz-lab-msg").textContent="Saved ✓ (applies from the next backfill)";setTimeout(()=>$("gz-lab-msg").textContent="",3500);loadLab(true);}
};
$("gz-lab-reset").onclick=async()=>{if(!confirm("Forget everything the Pump Lab learned? It will have to run the backfill again."))return;const d=await call("DELETE","/api/pumplab/data");if(d)loadLab(true);};

/* ---------- daily gainers scorecard ---------- */
let GN=null,gnDay=0;
const VERD={early:["EARLY","up","caught before most of the move"],mid:["MID","nu","caught after part of the move"],late:["LATE","dn","coin had already moved a lot, or little was left"],prior:["EARLIER","up","alert fired on an earlier day (the coin was already in your Golden list before this day started)"],held:["HELD BACK","nu","alert fired but the quality gate held it back (not sent to Telegram/Golden)"],missed:["MISSED","dn","no alert fired on it"]};
function renderGainers(){
  const out=$("gz-gn-out");if(!out||!GN)return;
  if(!GN.days.length){out.innerHTML='<p class="g-empty">No data yet. The scorecard fills as the market moves: every coin up 5%+ today is recorded.</p>';$("gz-gn-days").innerHTML="";return;}
  gnDay=Math.min(gnDay,GN.days.length-1);const d=GN.days[gnDay];
  $("gz-gn-days").innerHTML=GN.days.map((x,i)=>'<button class="btn'+(i===gnDay?' primary':'')+'" data-gd="'+i+'" type="button">'+(x.current?'Today':new Date(x.start).toLocaleDateString("en-GB",{timeZone:"Asia/Karachi",day:"numeric",month:"short"}))+'</button>').join("");
  $("gz-gn-days").querySelectorAll("[data-gd]").forEach(b=>b.onclick=()=>{gnDay=+b.dataset.gd;renderGainers();});
  const pc=v=>v==null?"—":(v>=0?"+":"")+v.toFixed(1)+"%";
  out.innerHTML='<p class="gz-note"><b>'+esc(d.label)+'</b> (Pakistan time) · top '+d.total+' gainers · alert fired on <b>'+d.caught+'</b> · sent to Telegram/Golden <b>'+d.sent+'</b> · caught <b>EARLY</b> <b>'+d.early+'</b> · missed <b>'+(d.total-d.caught)+'</b>'+(d.current?' · day still running':'')+'</p>'+
    '<div class="g-scroll"><table class="g-table"><thead><tr><th>Coin</th><th>Day peak</th><th>Verdict</th><th>First alert</th><th>Already moved at alert</th><th>Left to peak</th><th>Rule</th><th></th></tr></thead><tbody>'+
    d.rows.map(r=>{const v=VERD[r.verdict]||VERD.missed;return'<tr data-sym="'+esc(r.symbol)+'"><td class="g-coin"><b>'+esc(r.base)+'</b></td><td class="pos">'+pc(r.peak)+'</td><td><span class="tg tg-'+v[1]+'" title="'+esc(v[2])+'">'+v[0]+'</span></td><td>'+(r.first?esc(clock(r.first.t))+(r.alerts>1?' <small>×'+r.alerts+'</small>':''):'—')+'</td><td>'+pc(r.done)+'</td><td>'+pc(r.left)+'</td><td>'+esc(r.first?r.first.rule:"")+'</td><td><button class="btn" data-why="'+esc(r.base)+'" type="button">Why?</button></td></tr>';}).join("")+'</tbody></table></div>'+
    '<p class="gz-note">Peak = the best 24h change MEXC showed for the coin that day. "Already moved" = how far the coin was up from the day\'s start when the first alert fired; "left" = how much more it went after that. Past results do not guarantee future ones.</p>';
  out.querySelectorAll("[data-why]").forEach(b=>b.onclick=()=>{$("gz-dg-q").value=b.dataset.why;runDiag();$("gz-dg-q").scrollIntoView({behavior:"smooth",block:"center"});});
  out.querySelectorAll("tr[data-sym]").forEach(tr=>tr.onclick=e=>{if(e.target.closest("[data-why]"))return;if(typeof openDetail==="function")openDetail(tr.dataset.sym);});
}
async function loadGainers(){try{const r=await fetch("/api/gainers",{cache:"no-store"});if(r.ok){GN=await r.json();renderGainers();}}catch{}}
loadGainers();setInterval(()=>{if(tab==="golden"&&!document.hidden)loadGainers();},60000);

/* ---------- Hunt report ---------- */
let HN=null,hnTimer=null;
const hnPct=v=>v==null?"—":(v>=0?"+":"")+v.toFixed(1)+"%";
function hnRender(){
  const out=$("gz-hn-out");if(!out||!HN)return;const r=HN.report,s=HN.status;
  const run=s.running?'<div class="gz-hn-bar"><i style="width:'+Math.round((s.done/Math.max(1,s.total))*100)+'%"></i></div><p class="gz-note">Measuring alerts… '+s.done+' / '+s.total+(s.startedAt?' · '+Math.max(0,Math.round((Date.now()-s.startedAt)/1000))+'s':'')+(s.failed?' · '+s.failed+' could not be measured'+(s.lastErr?' ('+esc(s.lastErr)+')':''):'')+'</p>':(s.failed&&s.finishedAt?'<p class="gz-note">Last run: '+s.failed+' alerts could not be measured'+(s.lastErr?' ('+esc(s.lastErr)+')':'')+'. They are tried again next time.</p>':"");
  if(!r.total){out.innerHTML=run+'<p class="g-empty">'+(s.running?"":"Nothing measured yet. Press “Measure now”.")+'</p>';return;}
  const m=r.matrix,tot=k=>m.sent[k]+m.held[k],card=(cls,t,k)=>'<div class="gz-hn-card '+cls+'"><span>'+t+'</span><b>'+tot(k)+'</b><span>sent '+m.sent[k]+' · held back '+m.held[k]+'</span></div>';
  const chips=(a,cls)=>a.length?a.map(x=>'<span class="tg tg-'+cls+'" title="'+esc(x.rule)+' · '+new Date(x.t).toLocaleString("en-GB",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"})+'">'+esc(x.sym)+' '+hnPct(x.peak)+'</span>').join(""):'<span class="muted">none</span>';
  let h=run+'<p class="gz-note"><b>'+r.mature+'</b> of '+(s.hits||r.total)+' remembered alerts measured ('+r.pending+' still too fresh to judge'+((s.hits||0)-r.mature-r.pending>0?', '+((s.hits||0)-r.mature-r.pending)+' not measured yet - press Measure now again, it also runs by itself every 30 min':'')+'). Good = coin went up <b>'+r.good+'%+</b> within 4 h after the alert · fizool = under <b>'+r.fiz+'%</b>.</p>'+
    '<div class="gz-hn-grid">'+card("good","Good alerts","good")+card("","In the middle","mid")+card("fiz","Fizool alerts","fiz")+'</div>'+
    '<p class="gz-note"><b>What the quality gate did:</b> of the good alerts it let through <b>'+m.sent.good+'</b> and held back <b>'+m.held.good+'</b>; of the fizool alerts it let through <b>'+m.sent.fiz+'</b> and held back <b>'+m.held.fiz+'</b>. '+
    (r.nGood?'Good alerts sent: <b>'+Math.round(m.sent.good/r.nGood*100)+'%</b> · fizool held back: <b>'+(r.nFiz?Math.round(m.held.fiz/r.nFiz*100):0)+'%</b>.':'')+'</p>'+
    '<p class="gz-note"><b>Good coins the gate held back</b> (biggest first)</p><div class="gz-hn-chips">'+chips(r.examples.goodHeld,"up")+'</div>'+
    '<p class="gz-note"><b>Fizool coins that were sent to you</b> (newest first)</p><div class="gz-hn-chips">'+chips(r.examples.fizSent,"dn")+'</div>';
  h+='<div class="g-scroll"><table class="g-table gz-stat"><thead><tr><th>Alert</th><th>Measured</th><th>Good</th><th>Fizool</th><th>Median best</th><th>Held back</th></tr></thead><tbody>'+
    r.rules.map(x=>'<tr><td><b>'+esc(x.rule)+'</b></td><td>'+x.n+'</td><td class="pos">'+x.good+' ('+Math.round(x.good/x.n*100)+'%)</td><td class="neg">'+x.fiz+' ('+Math.round(x.fiz/x.n*100)+'%)</td><td>'+hnPct(x.medPeak)+'</td><td>'+x.held+'</td></tr>').join("")+'</tbody></table></div>';
  const M=HN.model;
  h+='<div class="gz-hn-box"><b>🧠 Alert Learner</b> (learns from your own alerts; checked only on newer alerts it has never seen)<br>';
  if(!M)h+='Not trained yet. It trains automatically after alerts have been measured.';
  else{
    h+=(M.ok?'<b>Ready.</b> ':'<b>Not allowed to filter yet.</b> ')+esc(M.why||"")+'<br>';
    if(M.test)h+='Trained on <b>'+M.n+'</b> measured alerts ('+M.nGood+' good, '+M.nFiz+' fizool). Unseen test: <b>'+M.test.n+'</b> alerts, <b>'+M.test.goodShare+'%</b> of them good, score quality (AUC) <b>'+M.test.auc+'</b> (0.5 = coin flip).<br>';
    if(M.curve)h+='If you had kept only the best-scored alerts among those unseen ones: '+M.curve.map(c=>'top <b>'+c.top+'%</b> → <b>'+c.prec+'%</b> good').join(' · ')+(M.oldGate&&M.oldGate.prec!=null?'. Your hand-set gate let through <b>'+M.oldGate.prec+'%</b> good ('+M.oldGate.n+' alerts).':'.')+'<br>';
    if(M.top&&M.top.length)h+='<small>It looks mostly at: '+M.top.map(t=>esc(t.label.replace(/ \(.*$/,""))+(t.w>0?" ↑":" ↓")).join(', ')+'.</small><br>';
  }
  h+='<label class="gz-hn-in"><input type="checkbox" id="gz-ln-on"'+(!M||M.on!==false?" checked":"")+'> Use the learned filter in place of the hand-set gate (only when it has proven itself)</label> <label class="gz-hn-in">Passing alerts should be at least <input id="gz-ln-t" type="number" min="30" max="95" step="5" value="'+((M&&M.target)||60)+'">% good</label> <button class="btn" id="gz-ln-save" type="button">Save</button><br><label class="gz-hn-in"><input type="checkbox" id="gz-ln-auto"'+(M&&M.auto?" checked":"")+'> <b>Auto-pilot</b>: keep one alert called “AUTO self-learned” in line with the latest recipe (your own alerts are never touched; changes at most every 12 h)</label>'+
    '<details class="gz-hn-pick"><summary>What the learner may look at (tick / untick)</summary><div class="gz-hn-feats">'+(HN.feats||[]).map(f=>'<label class="gz-hn-in"><input type="checkbox" class="gz-ln-f" value="'+f.k+'"'+(!M||!M.pick||M.pick.includes(f.k)?" checked":"")+'> '+esc(f.label)+'</label>').join("")+'</div></details>'+
    '<small>No daily limit: only the score decides. If it stops proving itself it switches itself off and the normal gate takes over.</small></div>';
  /* recipe + auto-pilot status */
  const RCP=HN.recipe;
  if(RCP){h+='<div class="gz-hn-box"><b>🧪 Recipe from your data</b> '+(RCP.recipe.ok&&RCP.recipe.weak?'<br>'+RCP.recipe.lines.map(l=>'• '+esc(l)).join('<br>')+'<br><b>Too weak to use:</b> on past alerts it only moves the share of good from '+RCP.recipe.expect.precBefore+'% to '+RCP.recipe.expect.precAfter+'%. Wait for more alerts to be measured.':RCP.recipe.ok?'<br>'+RCP.recipe.lines.map(l=>'• '+esc(l)).join('<br>')+'<br>Starts from your <b>'+esc(RCP.recipe.alert.name.startsWith('RECIPE')&&RCP.recipe.base?RCP.recipe.base.rule:'alert')+'</b> ('+RCP.recipe.alert.tf+' RSI '+RCP.recipe.alert.level+').<br>On past alerts it would have kept <b>'+RCP.recipe.expect.goodKeep+'%</b> of the good ones and dropped <b>'+RCP.recipe.expect.fizOut+'%</b> of the fizool ones: share of good <b>'+RCP.recipe.expect.precBefore+'% → '+RCP.recipe.expect.precAfter+'%</b> ('+RCP.recipe.expect.kept+' of '+RCP.recipe.expect.of+' alerts remain). <small>Fitted on past alerts, so watch it for a day before trusting it.</small><br><button class="btn" id="gz-rc-make" type="button">Make this alert</button> <small>creates a new alert with these settings (Telegram + Golden on); edit it in the Alerts panel.</small>':'<br>'+esc(RCP.recipe.why||''))+
    (RCP.auto?'<br><small>Auto-pilot: '+esc(RCP.auto.note||'')+(RCP.auto.changedAt?' · last change '+new Date(RCP.auto.changedAt).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'')+'</small>':'')+'</div>';}
  /* timing study */
  const TM=r.timing;
  if(TM){h+='<p class="gz-note"><b>⏱ Timing - how early can each sign catch the move?</b> Looked at the 90 min before every alert (<b>'+TM.n+'</b> alerts, base rate of good: <b>'+TM.base+'%</b>). The real move had started about <b>'+(TM.lag==null?'—':Math.round(TM.lag))+' min</b> before the alert on good alerts, and the coin was already <b>'+(TM.late==null?'—':(TM.late>=0?'+':'')+TM.late+'%')+'</b> from its low when the alert came.</p>'+
    '<div class="g-scroll"><table class="g-table gz-stat"><thead><tr><th>Early sign (5m / 15m)</th><th>Fired</th><th>Of those good</th><th>Good alerts it caught</th><th>…10+ min before the alert</th><th>Typical lead</th></tr></thead><tbody>'+TM.rows.map(x=>'<tr'+(x.k===TM.best?' class="hit"':'')+'><td>'+esc(x.label)+(x.k===TM.best?' ⭐':'')+'</td><td>'+x.fired+'</td><td class="'+(x.prec>TM.base?'pos':'')+'">'+(x.prec==null?'—':x.prec+'%')+'</td><td>'+x.coverage+'%</td><td>'+x.early10+'%</td><td>'+(x.lead==null?'—':x.lead+' min')+'</td></tr>').join('')+'</tbody></table></div>'+(TM.best?'<p class="gz-note">⭐ = the sign with the best share of real pumps that also came at least 10 min before the alert. Use it as an extra condition or a second, earlier alert.</p>':'<p class="gz-note">No early sign is clearly better than the base rate yet.</p>');}
  else if(r.enough)h+='<p class="gz-note">⏱ Timing study fills in as alerts are measured again (press “Measure now”; older alerts are re-measured for it).</p>';
  if(r.patterns){const P=r.patterns,f=v=>v==null?"—":v;
    h+='<p class="gz-note"><b>How FAST, SLOW and FIZOOL alerts looked just before they fired</b> (typical values). FAST = hit +'+r.good+'% within 1 hour ('+P.n.fast+' alerts), SLOW = got there later within 4 hours ('+P.n.slow+'), FIZOOL = under +'+r.fiz+'% ('+P.n.fiz+'). Biggest differences first.</p><div class="g-scroll"><table class="g-table gz-stat"><thead><tr><th>Measured just before the alert</th><th>FAST</th><th>SLOW</th><th>FIZOOL</th></tr></thead><tbody>'+
      '<tr><td><b>What happened next: best / worst within 4 h</b></td><td class="pos">'+hnPct(P.peak.fast)+' / '+hnPct(P.dip.fast)+'</td><td class="pos">'+hnPct(P.peak.slow)+' / '+hnPct(P.dip.slow)+'</td><td>'+hnPct(P.peak.fiz)+' / '+hnPct(P.dip.fiz)+'</td></tr>'+
      P.rows.slice(0,9).map(x=>'<tr><td>'+esc(x.label)+'</td><td>'+f(x.fast)+'</td><td>'+f(x.slow)+'</td><td>'+f(x.fiz)+'</td></tr>').join("")+'</tbody></table></div>';}
  if(!r.enough)h+='<p class="gz-note">Not enough good and fizool alerts yet to look for filters (needs about 8 of each). Keep alerts running and press “Measure now” again tomorrow.</p>';
  else{
    if(r.combo){const c=r.combo,txt=f=>'<b>'+esc(f.label)+'</b> '+(f.dir==="ge"?"at least ":"at most ")+'<b>'+f.t+'</b>';
      h+='<div class="gz-hn-box"><b>Simplest filter that fits your alerts:</b> keep an alert only if '+c.filters.map(txt).join(" <b>and</b> ")+'.<br>It would have kept <b>'+c.goodKeep+'%</b> of the good alerts and dropped <b>'+c.fizOut+'%</b> of the fizool ones. Share of good alerts among what you see: <b>'+c.precBefore+'% → '+c.precAfter+'%</b>, fizool: <b>'+c.fizBefore+'% → '+c.fizAfter+'%</b> ('+c.kept+' of '+c.of+' alerts would remain).<br><small>Measured on past alerts only, so it may fit them too well. Treat it as a hint and let it run for a few more days before relying on it.</small></div>';}
    h+='<p class="gz-note"><b>What separates good from fizool, feature by feature</b> (best single cut each)</p><div class="g-scroll"><table class="g-table gz-stat"><thead><tr><th>Feature measured just before the alert</th><th>Rule</th><th>Keeps good</th><th>Drops fizool</th></tr></thead><tbody>'+
      r.feats.map(x=>'<tr><td>'+esc(x.label)+'</td><td>'+(x.dir==="ge"?"≥ ":"≤ ")+'<b>'+x.t+'</b></td><td class="pos">'+x.goodKeep+'%</td><td class="neg">'+x.fizOut+'%</td></tr>').join("")+'</tbody></table></div>';
  }
  const keep=HN.touched?{f:[...document.querySelectorAll(".gz-ln-f")].map(x=>[x.value,x.checked]),on:$("gz-ln-on")&&$("gz-ln-on").checked,t:$("gz-ln-t")&&$("gz-ln-t").value,a:$("gz-ln-auto")&&$("gz-ln-auto").checked,open:!!document.querySelector("details.gz-hn-pick[open]")}:null;
  out.innerHTML=h;
  if(keep){const m=new Map(keep.f);document.querySelectorAll(".gz-ln-f").forEach(x=>{if(m.has(x.value))x.checked=m.get(x.value);});if($("gz-ln-on")&&keep.on!=null)$("gz-ln-on").checked=keep.on;if($("gz-ln-t")&&keep.t!=null)$("gz-ln-t").value=keep.t;if($("gz-ln-auto")&&keep.a!=null)$("gz-ln-auto").checked=keep.a;const dt=document.querySelector("details.gz-hn-pick");if(dt&&keep.open)dt.open=true;}
}
async function hnLoad(run){
  try{const g=Math.max(2,+$("gz-hn-g").value||8),f=Math.max(.5,+$("gz-hn-f").value||2),r=await fetch("/api/hunt?good="+g+"&fiz="+f+(run?"&run=1":""),{cache:"no-store"});if(!r.ok)throw Error("HTTP "+r.status);const was=HN&&HN.touched;HN=await r.json();HN.touched=was;HN.offline=0;try{const rr=await fetch("/api/hunt/recipe?good="+g+"&fiz="+f,{cache:"no-store"});if(rr.ok)HN.recipe=await rr.json();}catch{}hnRender();
    clearTimeout(hnTimer);if(HN.status.running)hnTimer=setTimeout(()=>hnLoad(false),2500);}
  catch{/* server restarted or connection dropped: keep trying instead of freezing on the last number */
    if(HN){HN.offline=(HN.offline||0)+1;clearTimeout(hnTimer);if(HN.status&&HN.status.running)hnTimer=setTimeout(()=>hnLoad(false),Math.min(15000,2500*HN.offline));}}
}
$("gz-hn-run")&&($("gz-hn-run").onclick=()=>hnLoad(true));
["gz-hn-g","gz-hn-f"].forEach(i=>$(i)&&$(i).addEventListener("change",()=>hnLoad(false)));
document.addEventListener("click",e=>{const b=e.target.closest("[data-gzt-go=hunt]");if(b&&!HN)hnLoad(false);});
document.addEventListener("click",async e=>{if(!e.target.closest("#gz-rc-make"))return;const a=HN&&HN.recipe&&HN.recipe.recipe&&HN.recipe.recipe.alert;if(!a)return;
  const d=await call("POST","/api/alerts/rules",a);if(d){note("Alert created: "+a.name+". Find it in the Alerts panel.");}});
document.addEventListener("change",e=>{if(HN&&e.target.closest&&e.target.closest("#gz-hn-out")&&e.target.closest(".gz-hn-box"))HN.touched=true;});
document.addEventListener("click",async e=>{if(!e.target.closest("#gz-ln-save"))return;
  const fs=[...document.querySelectorAll(".gz-ln-f")],on=fs.filter(x=>x.checked).map(x=>x.value);if(fs.length&&on.length<3){note("Tick at least 3 things for the learner to look at.");return;}
  const d=await call("PUT","/api/alerts/settings",{learn:{on:$("gz-ln-on").checked,target:Number($("gz-ln-t").value)||60,auto:$("gz-ln-auto")?$("gz-ln-auto").checked:false,feats:on.length===fs.length?[]:on}});if(d){if(HN)HN.touched=false;note("Learner settings saved.");setTimeout(()=>hnLoad(false),1500);}});

/* ---------- "Why wasn't this coin caught?" ---------- */
function replayHtml(rp){
  if(!rp)return"";
  if(rp.error)return'<h3 class="gz-dg-h">Replay</h3><p class="muted">'+esc(rp.error)+'</p>';
  const chip=c=>c.fired==="sent"?'<b class="gz-rp sent">ALERT SENT</b>':c.fired==="held"?'<b class="gz-rp held">FIRED · HELD BY QUALITY GATE</b>':c.verdict==="pass"?'<b class="gz-rp pass">WOULD HAVE FIRED</b>':c.verdict==="cooldown"?'<b class="gz-rp cd">COOLDOWN</b>':'<b class="gz-rp blk">BLOCKED</b>';
  const gl=g=>'<li class="'+(g.unknown?"na":g.ok?"ok":"no")+'"><span>'+(g.unknown?"–":g.ok?"✓":"✗")+'</span><b>'+esc(g.name)+'</b><small>'+esc(g.detail||"")+'</small></li>';
  return'<h3 class="gz-dg-h">Replay · every RSI cross in the last ~36 h</h3><p class="gz-note">Each time the RSI of your alert crossed its level, with the numbers each filter saw at that moment. Approximate (it uses each bar\'s high/low, the live engine watches every tick). Not replayable: 24h volume and market cap back then, open-interest history and the Pump Lab quality gate.</p>'+
    rp.rules.map(r=>'<div class="gz-dg-rule"><b>'+esc(r.rule)+'</b> <small>'+esc(String(r.tf).toUpperCase())+' RSI '+esc(r.op)+' '+r.level+'</small>'+(r.note?'<small class="gz-dg-note">'+esc(r.note)+'</small>':'')+
      (r.crossings.length?r.crossings.map(c=>'<div class="gz-rp-row"><div class="gz-rp-h"><b>'+clock(c.t)+'</b> <small>RSI '+(c.prev==null?"—":c.prev)+' → '+(c.rsi==null?"—":c.rsi)+' · '+px(c.price)+'</small>'+chip(c)+'</div>'+(c.gates.length?'<ul class="gz-dg">'+c.gates.map(gl).join("")+'</ul>':'<small class="gz-dg-note">No extra filters on this alert.</small>')+(c.verdict==="cooldown"?'<small class="gz-dg-note">'+esc(c.why)+'</small>':'')+'</div>').join(""):(r.note?"":'<small class="gz-dg-note">The RSI did not cross the level on this coin in the last ~36 h, so this alert had nothing to fire on.</small>'))+'</div>').join("");
}
function gateHtml(g){return'<li class="'+(g.ok?"ok":"no")+'"><span>'+(g.ok?"✓":"✗")+'</span><b>'+esc(g.name)+'</b><small>'+esc(g.detail||"")+'</small></li>';}
async function runDiag(){
  const q=$("gz-dg-q").value.trim(),out=$("gz-dg-out");if(!q)return;
  out.innerHTML='<p class="g-empty">Checking…</p>';
  try{
    const r=await fetch("/api/diag?symbol="+encodeURIComponent(q),{cache:"no-store"}),d=await r.json();
    if(!r.ok)throw Error(d.error||"Could not check");
    if(!d.found){out.innerHTML='<p class="g-empty gz-rd-warm"><b>'+esc(d.symbol)+'</b> is not in the screener at all. '+esc(d.message||"")+(d.futuresContract?' It does have a MEXC futures contract, so it is a <b>futures-only coin</b>: the screener only follows spot pairs, so it can never alert on it.':'')+'</p>';return;}
    const rs=Object.entries(d.rsis||{}).filter(([,v])=>v!=null).map(([k,v])=>k.toUpperCase()+" "+v.toFixed(0)).join(" · ");
    let h='<p class="gz-note"><b>'+esc(d.base)+'</b> · price '+px(d.price)+' · 24h volume $'+Math.round(d.volume/1000)+'K · '+(d.hasFutures?"has futures":"spot only")+(d.mcap?' · mcap $'+Math.round(d.mcap/1e6)+'M':'')+(d.oi1h!=null?' · OI 1h '+(d.oi1h>=0?"+":"")+d.oi1h+'%':'')+(d.funding!=null?' · funding '+(d.funding>=0?'+':'')+d.funding.toFixed(3)+'%':'')+'<br>RSI now: '+esc(rs)+'<br>'+(d.golden?'On the Golden list (alerted '+d.golden.count+'×).':'Not on the Golden list.')+(d.hits&&d.hits.length?' Recent alerts: '+d.hits.map(x=>clock(x.t)).join(", ")+'.':' No alert has fired on it recently.')+'</p>';
    h+='<h3 class="gz-dg-h">Your alerts</h3>'+(d.alerts.length?d.alerts.map(a=>'<div class="gz-dg-rule"><b>'+esc(a.rule)+'</b> <small>'+esc(String(a.tf).toUpperCase())+' RSI '+esc(a.op)+' '+a.level+'</small>'+(a.blocks.length?'<ul class="gz-dg">'+a.blocks.map(x=>'<li class="no"><span>✗</span><b>'+esc(x)+'</b></li>').join("")+'</ul>':'<ul class="gz-dg"><li class="ok"><span>✓</span><b>Coin passes this alert\'s filters</b></li></ul>')+'<small class="gz-dg-note">'+esc(a.note||"")+'</small></div>').join(""):'<p class="muted">No alerts are set up.</p>');
    h+=replayHtml(d.replay);
    h+='<h3 class="gz-dg-h">Early Pump Radar</h3><ul class="gz-dg">'+d.radar.gates.map(gateHtml).join("")+'</ul>';
    if(d.gate){const g=d.gate,gs=d.gateSettings||{};h+='<h3 class="gz-dg-h">Quality gate (Telegram + Golden)</h3><ul class="gz-dg">'+
      (!g.hasModel?'<li class="no"><span>–</span><b>Pump Lab has no model yet</b><small>the gate lets everything through until the first backfill</small></li>':
        gateHtml({ok:gs.on===false||(g.score!=null&&g.score>=gs.minScore),name:'Pump Lab score '+(g.score==null?'—':g.score),detail:'needs at least '+gs.minScore+(gs.on===false?' (gate is OFF)':'')})+
        gateHtml({ok:gs.on===false||g.confirm>=gs.minConfirm,name:g.confirm+' confirmation'+(g.confirm===1?'':'s')+(g.conf&&g.conf.length?': '+g.conf.join(', '):''),detail:'needs at least '+gs.minConfirm+' of volume, delta, OI, funding, strength vs BTC'}))+'</ul>'+(g.tags&&g.tags.length?'<div class="tgs">'+tagHtml(g.tags,6)+'</div>':'');}
    out.innerHTML=h;
  }catch(e){out.innerHTML='<p class="g-empty gz-rd-warm">'+esc(e.message)+'</p>';}
}
$("gz-dg-go").onclick=runDiag;$("gz-dg-q").addEventListener("keydown",e=>{if(e.key==="Enter")runDiag();});

/* Golden sub-tabs */
const gzEl=$("gz"),gzBtns=[...document.querySelectorAll("[data-gzt-go]")];
function gzGo(k,save=true){if(!gzBtns.some(x=>x.dataset.gztGo===k))k="buy";gzEl.dataset.t=k;gzBtns.forEach(x=>{const on=x.dataset.gztGo===k;x.classList.toggle("on",on);x.setAttribute("aria-selected",on);});if(save){try{localStorage.setItem("nvx-gztab",k);}catch{}}}
gzBtns.forEach(x=>x.onclick=()=>{gzGo(x.dataset.gztGo);const t=$("gz-tabs");if(t&&t.getBoundingClientRect().top<-2)t.scrollIntoView({block:"start"});});
function gzBadges(){const set=(id,n)=>{const e=$(id);if(!e)return;e.hidden=!n;e.textContent=n||"";};set("gzt-radar",document.querySelectorAll("#gz-rd-body tbody tr").length+(SU&&SU.items?SU.items.filter(x=>x.tier!=="b").length:0));set("gzt-buy",document.querySelectorAll("#gz-body tbody tr.s-BUY").length);}
let gz0="buy";try{gz0=localStorage.getItem("nvx-gztab")||"buy";}catch{}gzGo(gz0,false);setInterval(gzBadges,3000);setTimeout(gzBadges,1500);
window.NvxBZ={onPush(d){load();},onRadar(d){load();}};
let init="screener";try{init=location.hash==="#golden"?"golden":location.hash==="#chart"?"chart":location.hash==="#nextra"?"nextra":location.hash==="#depth"?"depth":localStorage.getItem("nvx-tab")||"screener";}catch{}
window.NvxSetTab=t=>setTab(t,true);
setTab(init,false);load();
/* runs in a Worker timer, so it keeps detecting good coins (and the voice / sound / notification follow) while the window is hidden or minimised */
{let n=0;const run=()=>{n++;if(document.hidden){if(n%2===0)load();}else if(tab==="golden")load();else if(n%3===0)load();};
 if(window.NvxBg)NvxBg.every(5000,run);else setInterval(run,5000);}
})();
