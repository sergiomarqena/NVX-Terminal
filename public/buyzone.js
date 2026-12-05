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
let accent="70,200,255",RD=null,D=null,filter="all",tab="screener",off=0,fx=null;
const LABEL={BUY:"BEST BUY",LEG2:"🚀 2ND LEG",WATCH:"WATCH",WAIT:"WAIT",EXTENDED:"EXTENDED · wait",AVOID:"AVOID"};

/* ---------- tabs ---------- */
function setTab(t,save){
  tab=t==="golden"?"golden":"screener";
  document.body.classList.toggle("tab-golden",tab==="golden");
  $("gz").hidden=tab!=="golden";
  document.querySelectorAll("#tabs .tab").forEach(b=>b.classList.toggle("on",b.dataset.tab===tab));
  if(save){try{localStorage.setItem("nvx-tab",tab);}catch{}try{history.replaceState(null,"",tab==="golden"?"#golden":location.pathname+location.search);}catch{}}
  if(tab==="golden"){load();startFx();}else{stopFx();if(typeof schedulePlot==="function")setTimeout(schedulePlot,30);dispatchEvent(new Event("resize"));}
}
document.querySelectorAll("#tabs .tab").forEach(b=>b.onclick=()=>setTab(b.dataset.tab,true));

/* ---------- data ---------- */
/* a good coin showed up -> golden light + chime + voice (de-duplicated, because the server push and the poll can both see it) */
const firedKey=new Map();
function good(kind,items){
  const fresh=items.filter(x=>{const k=kind+"|"+x.symbol,t=firedKey.get(k);if(t&&Date.now()-t<10*60000)return false;firedKey.set(k,Date.now());return true;});
  if(!fresh.length||!window.NvxFx)return;
  NvxFx.good(kind,fresh);
  note({buy:"✦ BEST BUY: ",leg:"🚀 2ND LEG: ",radar:"🛰 EARLY PUMP: "}[kind]+fresh.slice(0,3).map(x=>x.base).join(", "));
}
let prevStatus=null,seenRadar=null;
function watchGood(){
  if(D){const cur=new Map(D.items.map(i=>[i.symbol,i.status]));
    if(prevStatus){for(const kind of[["BUY","buy"],["LEG2","leg"]]){const n=D.items.filter(i=>i.status===kind[0]&&prevStatus.get(i.symbol)!==kind[0]);if(n.length)good(kind[1],n);}}
    prevStatus=cur;}
  if(D&&window.NvxFx)NvxFx.setHold(D.items.some(i=>i.status==="BUY"||i.status==="LEG2")?.22:0);
  if(RD){const ids=new Set((RD.items||[]).map(e=>e.id));
    if(seenRadar){const n=(RD.items||[]).filter(e=>!seenRadar.has(e.id)&&Date.now()-e.at<5*60000);if(n.length)good("radar",n);}
    seenRadar=ids;}
}
async function load(){
  try{const r=await fetch("/api/buyzone",{cache:"no-store"});if(!r.ok)return;D=await r.json();off=Date.now()-D.now;render();}catch{}
  try{const r=await fetch("/api/radar",{cache:"no-store"});if(r.ok){RD=await r.json();renderRadar();}}catch{}
  watchGood();
}
function why(r){
  const p=r.parts||{};
  if(r.guarded)return"BTC is dumping, signal paused";
  if(r.status==="BUY"){const g=[];if(p.pullback>=30)g.push("healthy pullback");if(p.cooled>=20)g.push("RSI cooled");if(p.trend>=12)g.push("higher timeframes strong");if(p.turning>=15)g.push("turning up");return g.join(" · ");}
  if(r.status==="LEG2")return"paused "+(r.pause==null?"":r.pause.toFixed(0)+"% range · ")+"breaking its high, RSI rising";
  if(r.status==="EXTENDED")return r.ext>=8||r.ext>0?"still pumping ("+pct(r.ext)+" since alert)":"RSI very hot, wait for it to cool";
  if(r.status==="AVOID")return r.ext<0?"below the alert price ("+pct(r.ext)+")":"1h RSI weak";
  const m=[];if(p.pullback===0)m.push("waiting for a pullback");if(p.cooled===0)m.push("RSI not cooled");if(p.turning<15)m.push("not turning up yet");if(p.trend<20)m.push("higher timeframe weak");return m.slice(0,2).join(" · ");
}
function inZone(r){return r.now!=null&&r.zone[0]!=null&&r.now>=r.zone[0]&&r.now<=r.zone[1];}
function render(){
  if(!D)return;
  const s=D.settings,items=D.items||[],c={BUY:0,LEG2:0,WATCH:0,WAIT:0,EXTENDED:0,AVOID:0};items.forEach(r=>c[r.status]++);
  {const g=$("gz-guard"),m=D.market;if(g){if(m&&m.on){g.hidden=false;g.innerHTML="<b>⚠ BTC is dumping</b> (BTC "+pct(m.d1)+" in about 1 h"+(m.d15<0?", "+pct(m.d15)+" in 15 min":"")+"). BEST BUY and 2nd Leg signals are paused until it calms down — most coins follow BTC when it falls.";}else g.hidden=true;}}
  accent=(c.BUY||c.LEG2)?"40,224,168":"70,200,255";
  const tb=$("tab-bz");if(tb){tb.hidden=!(c.BUY+c.LEG2);tb.textContent=c.BUY+c.LEG2;}
  $("gz-sub").textContent=s.enabled?"Coins from your alerts, scored on whether now is a sensible place to buy · refreshes every few seconds":"Engine is OFF — turn it on in Settings";
  $("gz-sum").innerHTML=[["all","All",items.length],["BUY","BEST BUY",c.BUY],["LEG2","2nd Leg",c.LEG2],["WATCH","Watch",c.WATCH],["WAIT","Wait",c.WAIT],["EXTENDED","Extended",c.EXTENDED],["AVOID","Avoid",c.AVOID]]
    .map(([k,l,n])=>'<button type="button" class="gz-chip s-'+k+(filter===k?" on":"")+'" data-f="'+k+'">'+l+' <b>'+n+'</b></button>').join("");
  document.querySelectorAll("#gz-sum [data-f]").forEach(b=>b.onclick=()=>{filter=b.dataset.f;render();});
  renderTable(items);renderStats();if($("gz-settings").hidden)fillSettings();
}
function renderTable(items){
  const body=$("gz-body"),rows=items.filter(r=>filter==="all"||r.status===filter);
  if(!items.length){body.innerHTML='<p class="g-empty">No coins yet. When one of your alerts fires on a coin it appears here with a buy-zone score.<br><small>Make sure “Add to Golden Watchlist” is ticked on your alerts.</small></p>';return;}
  if(!rows.length){body.innerHTML='<p class="g-empty">No coins in this group right now.</p>';return;}
  body.innerHTML='<div class="g-scroll gz-scroll"><table class="g-table gz-table"><thead><tr><th>Coin</th><th>Status</th><th>Score</th><th>Price now</th><th>Entry zone</th><th>Stop</th><th>Target</th><th>R:R</th><th>Pullback</th><th>Since alert</th><th>RSI 15m·1h·4h</th><th>Alert</th><th>After alert</th></tr></thead><tbody>'+
  rows.map(r=>{
    const z=inZone(r),parts=r.parts||{},tip="Pullback "+parts.pullback+"/30 · RSI cooled "+parts.cooled+"/20 · Trend "+parts.trend+"/20 · Turning up "+parts.turning+"/15 · Holding "+parts.support+"/10 · Liquidity "+parts.liquidity+"/5";
    const after=[["1h",r.o1h],["4h",r.o4h],["24h",r.o24h]].map(([l,o])=>'<span class="'+(o?(o.pct>=0?"pos":"neg"):"muted")+'">'+l+" "+(o?pct(o.pct):"…")+'</span>').join(" ");
    return '<tr data-sym="'+esc(r.symbol)+'" class="gz-r s-'+r.status+'">'+
    '<td class="g-coin"><b>'+esc(r.base)+'</b>'+(r.count>1?' <span class="g-x">×'+r.count+'</span>':"")+(r.name?'<small class="gz-nm">'+esc(r.name)+'</small>':"")+'</td>'+
    '<td class="gz-st"><span class="gz-badge s-'+r.status+'">'+LABEL[r.status]+'</span><small>'+esc(why(r))+'</small></td>'+
    '<td class="gz-score" title="'+esc(tip)+'"><div class="gz-bar"><i style="width:'+r.score+'%"></i></div><b>'+r.score+'</b></td>'+
    '<td><b>'+px(r.now)+'</b>'+(z?'<small class="gz-in">IN ZONE</small>':"")+'</td>'+
    '<td>'+px(r.zone[0])+' – '+px(r.zone[1])+'</td><td class="neg">'+px(r.stop)+'</td><td class="pos">'+px(r.t1)+'</td><td>'+(r.rr==null?"—":r.rr.toFixed(1))+'</td>'+
    '<td>'+(r.retr==null?"—":r.retr.toFixed(0)+"%")+'</td><td class="'+(r.ext>=0?"pos":"neg")+'">'+pct(r.ext)+'</td>'+
    '<td>'+[r.r15,r.r1h,r.r4h].map(v=>v==null?"—":Math.round(v)).join(" · ")+'</td>'+
    '<td class="g-when"><b>'+esc(r.rule||"")+'</b><small>'+esc(clock(r.addedAt))+'</small></td><td class="gz-after">'+after+'</td></tr>';}).join("")+'</tbody></table></div>';
  body.querySelectorAll("tr[data-sym]").forEach(tr=>tr.onclick=()=>{if(typeof openDetail==="function")openDetail(tr.dataset.sym);});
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
function renderRadar(){
  const el=$("gz-rd-body");if(!el||!RD)return;
  const s=RD.settings,items=RD.items||[];
  $("gz-rd-sub").textContent=s.enabled?"Coins that just started moving with a volume jump · any coin, not only your alerts":"Radar is OFF (turn it on in Settings)";
  if(!items.length){el.innerHTML='<p class="g-empty gz-rd-warm">'+(!s.enabled?"Radar is off.":RD.warm<RD.warmNeed?"Warming up: collecting price and volume history ("+RD.warm+" / "+RD.warmNeed+" min). Hits appear here after that.":"No coin is starting a pump right now. Needs +"+s.movePct+"% in 10 min with volume "+s.volMult+"× normal after a quiet stretch.")+"</p>";}
  else el.innerHTML='<div class="g-scroll"><table class="g-table gz-table"><thead><tr><th>Coin</th><th>Detected</th><th>Move 10m</th><th>Volume</th><th>At hit</th><th>Now</th><th>Since hit</th><th>After 15m · 1h · 4h</th><th></th></tr></thead><tbody>'+items.map(e=>{
    const fresh=Date.now()-e.at<20*60000,after=[["15m",e.o15],["1h",e.o1h],["4h",e.o4h]].map(([l,v])=>'<span class="'+(v==null?"muted":v>=0?"pos":"neg")+'">'+l+" "+(v==null?"…":pct(v))+'</span>').join(" ");
    return '<tr data-sym="'+esc(e.symbol)+'" class="gz-r'+(fresh?" gz-rd-new":"")+'"><td class="g-coin"><b>'+esc(e.base)+'</b>'+(e.name?'<small class="gz-nm">'+esc(e.name)+'</small>':"")+'</td>'+
    '<td class="g-when"><b>'+hms(e.at)+'</b><small>'+ago(Date.now()-e.at)+'</small></td><td class="pos"><b>'+pct(e.move)+'</b></td><td>'+e.surge.toFixed(1)+'×</td>'+
    '<td>'+px(e.price)+'</td><td><b>'+px(e.now)+'</b></td><td class="'+(e.since>=0?"pos":"neg")+'">'+pct(e.since)+'</td><td class="gz-after">'+after+'</td>'+
    '<td><button class="btn gz-rd-btn" type="button" data-gold="'+esc(e.symbol)+'">'+(window.NvxGolden&&NvxGolden.has(e.symbol)?"In Golden ✦":"+ Golden ✦")+'</button></td></tr>';}).join("")+'</tbody></table></div>';
  el.querySelectorAll("tr[data-sym]").forEach(tr=>tr.onclick=ev=>{if(ev.target.closest("[data-gold]"))return;if(typeof openDetail==="function")openDetail(tr.dataset.sym);});
  el.querySelectorAll("[data-gold]").forEach(b=>b.onclick=()=>{if(window.NvxGolden)NvxGolden.toggle(b.dataset.gold);setTimeout(renderRadar,600);});
  const st=RD.stats,se=$("gz-rd-stats");
  se.innerHTML=st&&st.total?'<p class="muted gz-note">Radar record ('+st.total+' hits): after 15 min '+cell1(st.o15)+' · after 1 h '+cell1(st.o1h)+' · after 4 h '+cell1(st.o4h)+(st.peak!=null?' · average peak '+pct(st.peak):"")+'. Past results do not guarantee future ones.</p>':"";
}
function fillRadar(){
  if(!RD)return;const r=RD.settings;
  $("gz-rd-on").checked=!!r.enabled;$("gz-rd-tg").checked=!!r.telegram;$("gz-rd-move").value=r.movePct;$("gz-rd-vol").value=r.volMult;$("gz-rd-minv").value=r.minQuoteVolume;
  $("gz-rd-cap").value=r.maxHourPct;$("gz-rd-cd").value=r.cooldownH;$("gz-rd-max").value=r.maxPerHour;$("gz-rd-big").checked=r.excludeBig!==false;$("gz-rd-excl").value=(r.excludeList||[]).join(" ");
  if(RD.bigList)$("gz-rd-biglist").textContent=RD.bigList.slice(0,22).join(", ")+" … ("+RD.bigList.length+" coins incl. stablecoins)";
}
$("gz-rd-cfg").onclick=()=>{const f=$("gz-rd-set");f.hidden=!f.hidden;if(!f.hidden)fillRadar();};
$("gz-rd-save").onclick=async()=>{
  const d=await call("PUT","/api/radar/settings",{enabled:$("gz-rd-on").checked,telegram:$("gz-rd-tg").checked,movePct:$("gz-rd-move").value,volMult:$("gz-rd-vol").value,minQuoteVolume:$("gz-rd-minv").value,maxHourPct:$("gz-rd-cap").value,cooldownH:$("gz-rd-cd").value,maxPerHour:$("gz-rd-max").value,excludeBig:$("gz-rd-big").checked,excludeList:$("gz-rd-excl").value});
  if(d){$("gz-rd-msg").textContent="Saved ✓";setTimeout(()=>$("gz-rd-msg").textContent="",2500);await load();fillRadar();}
};
$("gz-rd-defaults").onclick=async()=>{if(!confirm("Reset the Early Pump Radar settings to the defaults?"))return;const d=await call("POST","/api/radar/settings/reset");if(d){await load();fillRadar();}};
const cell1=a=>!a||!a.n?"…":a.win+"% up (avg "+pct(a.avg)+", "+a.n+" coins)";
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

window.NvxBZ={onPush(d){load();},onRadar(d){load();}};
let init="screener";try{init=location.hash==="#golden"?"golden":localStorage.getItem("nvx-tab")||"screener";}catch{}
setTab(init,false);load();
setInterval(()=>{if(tab==="golden"&&!document.hidden)load();},5000);
setInterval(()=>{if(tab!=="golden"&&!document.hidden)load();},15000);
})();
