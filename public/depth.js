/* V2 · DEPTH tab (v3) - a live market radar built from data the screener already has (no extra MEXC load):
   ticker, top movers, the GALAXY (every screener coin; red = Golden coin that pumped after its alert, blue = Golden "Watch", purple = Golden "New",
   hollow = avoided), LIVE EVENTS (coins that suddenly started pumping and how many times more volume is trading), a ranking table (fading probability,
   RSI bar, buy power, how many alerts), and a big-orders book for the chosen coin (fire = big resting order, snow = frozen order / dead coin).
   Click any coin for its alert history, quality score, last 6 h volume and last 12 h cumulative delta.
   Data: /api/pulse/universe (every 4 s), /api/pulse/coin (once per open), /api/flow/coin (every 1.5 s while a coin is selected),
   /api/golden + /api/buyzone (every 20 s). Everything is evidence from public data, not certainty. */
(()=>{
const $=id=>document.getElementById(id),root=$("dx");if(!root)return;
const esc=s=>String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const usd=v=>{const a=Math.abs(v),s=v<0?"-":"";return s+(a>=1e9?"$"+(a/1e9).toFixed(2)+"B":a>=1e6?"$"+(a/1e6).toFixed(2)+"M":a>=1e3?"$"+(a/1e3).toFixed(a>=1e5?0:1)+"k":"$"+Math.round(a));};
const fp=p=>p==null?"—":p>=1000?p.toFixed(1):p>=100?p.toFixed(2):p>=1?p.toFixed(4):p>=.01?p.toFixed(5):p.toPrecision(3);
const ago=s=>s<60?Math.max(0,Math.round(s))+"s":s<3600?Math.round(s/60)+"m":s<86400?Math.round(s/3600)+"h":Math.round(s/86400)+"d";
const clock=t=>new Date(t).toLocaleString([],{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit"});
const FLAME='<svg class="dx-fl" viewBox="0 0 24 32" aria-hidden="true"><path d="M12 1c1 5-4 7-4 13 0 2 1 3 2 4-1-4 2-6 3-9 2 3 5 5 5 10a7 7 0 0 1-14 0C4 13 9 9 12 1z"/><path class="in" d="M12 17c.5 3-2 4-2 7a2.5 2.5 0 0 0 5 0c0-3-3-4-3-7z"/></svg>';
const SNOW='<svg class="dx-sn" viewBox="0 0 24 24" aria-hidden="true"><g stroke-linecap="round"><path d="M12 2v20M3.3 7l17.4 10M3.3 17L20.7 7"/><path d="M12 5l-2-2m2 2l2-2M12 19l-2 2m2-2l2 2M5 8.5L2.5 9m2.5-.5L4 6M19 15.5l2.5-.5M19 15.5l1 2.5M5 15.5l-2.5-.5M5 15.5L4 18M19 8.5l2.5.5M19 8.5l1-2.5"/></g></svg>';
const RS=["5m","15m","1h","4h","12h","1d"];
const LNAME={rd:"PUMPING",bl:"WATCHING",pv:"NEW",av:"AVOID"};
let U=null,cur=null,rep=null,repSym="",sel=localStorage.getItem("nvx-dx-sym")||"BTCUSDT",open=false,shown=false,hist=new Map(),flt="all",q="",rot=0,hover=null,lastTs=0,pollU=0,pollC=0,pollG=0,raf=0,nodes=[],lastPrice=0,
    gmap=new Map(),bz=new Map(),all=[],lastRep=0;

root.innerHTML=`<div class="dx-wrap">
<section class="dx-panel dx-tick" id="dx-tick"><div class="dx-tk" id="dx-tk"></div></section>
<div class="dx-grid">
 <aside class="dx-panel dx-left"><h3 class="dx-h"><i></i>TOP MOVERS <small>24h</small></h3><div id="dx-mv" class="dx-mv"></div></aside>
 <section class="dx-panel dx-mid"><div class="dx-mh"><h3 class="dx-h"><i></i>ORDER-FLOW GALAXY <small id="dx-sub">every screener coin</small></h3>
  <div class="dx-leg"><span class="rd">● PUMPING</span><span class="bl">● WATCHING</span><span class="pv">● NEW</span><span class="ao">○ AVOID</span></div>
  <div class="dx-flt" id="dx-flt"><button data-f="all" class="on">ALL</button><button data-f="rd">PUMPING</button><button data-f="bl">WATCHING</button><button data-f="pv">NEW</button></div></div>
  <div class="dx-cvw"><canvas id="dx-cv"></canvas><div class="dx-tip" id="dx-tip" hidden></div><div class="dx-warm" id="dx-warm"></div></div></section>
 <aside class="dx-right">
  <section class="dx-panel dx-book" id="dx-book"></section>
  <section class="dx-panel dx-feed"><h3 class="dx-h"><i></i>LIVE EVENTS <small>coins that just started pumping</small></h3><div id="dx-feed" class="dx-fd"></div></section>
 </aside>
</div>
<section class="dx-panel dx-tbl"><div class="dx-th"><h3 class="dx-h"><i></i>COIN RANKING <small>live pumps first · Golden coins · fading risk</small></h3><input id="dx-q" placeholder="⌕ search coin" autocomplete="off"></div>
 <div class="dx-ts"><table><thead><tr><th>#</th><th>COIN</th><th>PRICE</th><th>24H</th><th>VOL</th><th>FADING</th><th id="dx-rh">RSI 4H</th><th>BUY POWER</th><th>EVENTS</th><th>POWER TREND</th></tr></thead><tbody id="dx-rows"></tbody></table></div></section>
</div>
<div class="dx-modal" id="dx-modal" hidden><div class="dx-md"><button class="dx-x" id="dx-x" aria-label="Close">✕</button><div id="dx-mdc"></div></div></div>`;

/* ---------------- keyed DOM sync (rows keep their animations between refreshes) ---------------- */
function sync(box,items,key,html,cls){
  const have=new Map();for(const e of [...box.children])have.set(e.dataset.k,e);
  let prev=null;
  for(const it of items){const k=key(it),h=html(it);let e=have.get(k);
    if(!e){e=document.createElement("div");e.dataset.k=k;e.className=(typeof cls==="function"?cls(it):cls||"")+" in";e._h="";setTimeout(()=>e.classList.remove("in"),700);}else have.delete(k);
    if(e._h!==h){e.innerHTML=h;e._h=h;}
    if(typeof cls==="function"){const c=cls(it);if(e._c!==c){e.className=c+(e.classList.contains("in")?" in":"");e._c=c;}}
    const nx=prev?prev.nextSibling:box.firstChild;if(nx!==e)box.insertBefore(e,nx);prev=e;}
  for(const e of have.values())e.remove();
}
const spark=(a,w=70,h=18,col="#2aa8ff")=>{if(!a||a.length<2)return'<svg class="dx-sp" width="'+w+'" height="'+h+'"></svg>';const mn=Math.min(...a),mx=Math.max(...a),r=mx-mn||1;
  const p=a.map((v,i)=>(i/(a.length-1)*(w-2)+1).toFixed(1)+","+(h-2-(v-mn)/r*(h-4)).toFixed(1)).join(" ");return'<svg class="dx-sp" width="'+w+'" height="'+h+'"><polyline points="'+p+'" fill="none" stroke="'+col+'" stroke-width="1.4" stroke-linejoin="round" style="filter:drop-shadow(0 0 3px '+col+')"/></svg>';};

/* ---------------- Golden list status (same rules as the Golden tab: Pumped / New / Watch) ---------------- */
function gcfg(){let c={newH:2,pumpPct:8};try{const x=JSON.parse(localStorage.getItem("nvx-golden-cfg")||"{}");if(x.newH>0)c.newH=Math.min(48,Number(x.newH));if(x.pumpPct>0)c.pumpPct=Math.min(100,Number(x.pumpPct));}catch{}return c;}
function listOf(sym,price){
  const g=gmap.get(sym);if(!g)return"";
  const b=bz.get(sym);if(b&&b.status==="AVOID")return"av";
  const cfg=gcfg(),p=price>0?price:null;if(!(g.price>0))return"bl";
  const peak=((Math.max(g.hi||0,p||0))/g.price-1)*100,since=p?(p/g.price-1)*100:null,ageH=(Date.now()-g.addedAt)/3600000;
  if(peak>=cfg.pumpPct)return"rd";if(ageH<cfg.newH)return"pv";if(ageH<=72&&(since==null||since>=-10))return"bl";return"av";
}
const flagOf=c=>c.k==="av"?"":c.k||"";

/* ---------------- data ---------------- */
async function jget(u){const r=await fetch(u,{cache:"no-store"});if(!r.ok)throw new Error(u+" "+r.status);return r.json();}
function tfIdx(){const v=($("tf")||{}).value;const i=RS.indexOf(v);return i<0?3:i;}
async function loadU(){try{U=await jget("/api/pulse/universe"+(q?"?q="+encodeURIComponent(q):""));
  all=U.all.map(a=>({s:a[0],b:a[1],c:a[2],v:a[3],p:a[4],k:""}));classify();
  for(const r of U.rows){if(r.bp==null)continue;let a=hist.get(r.s);if(!a){a=[];hist.set(r.s,a);}if(a[a.length-1]!==r.bp||a.length<2)a.push(r.bp);if(a.length>40)a.shift();}
  drawStatic();}catch(e){console.warn("pulse universe:",e.message);}}
async function loadG(){try{const g=await jget("/api/golden");gmap=new Map((g.list||[]).map(x=>[x.symbol,x]));}catch{}
  try{const b=await jget("/api/buyzone");bz=new Map((b.items||[]).map(x=>[x.symbol,x]));}catch{}
  classify();drawStatic();}
function classify(){for(const c of all)c.k=listOf(c.s,c.p);}
async function loadC(){if(!shown)return;try{const d=await jget("/api/flow/coin?symbol="+encodeURIComponent(sel)+"&live=1");if(d.symbol!==sel)return;cur=d;drawBook();}catch(e){const w=$("dx-book");if(w&&!cur)w.innerHTML='<h3 class="dx-h"><i></i>ORDERBOOK · BIG ORDERS</h3><p class="dx-empty">No data for '+esc(sel)+' ('+esc(e.message)+')</p>';}}
async function loadR(force){if(!open)return;if(!force&&rep&&repSym===sel&&Date.now()-lastRep<30000)return;const s=sel;try{const d=await jget("/api/pulse/coin?symbol="+encodeURIComponent(s));if(s!==sel)return;rep=d;repSym=s;lastRep=Date.now();drawModal();}catch(e){if(s===sel&&!rep){$("dx-mdc").innerHTML='<p class="dx-empty">Could not read '+esc(s)+' ('+esc(e.message)+')</p>';}}}

/* ---------------- ticker, movers, feed, table ---------------- */
const MAJ=["BTC","ETH","SOL","XRP","DOGE","BNB","ADA","TRX","AVAX","SUI","LINK","TON","LTC","DOT"];
function drawStatic(){
  if(!U)return;const by=new Map(all.map(c=>[c.b,c]));
  const maj=MAJ.map(b=>by.get(b)).filter(Boolean);const tk=(maj.length?maj:all.slice(0,12)).map(c=>'<span><b>'+esc(c.b)+'</b> <em class="'+(c.c>=0?"up":"dn")+'">'+(c.c>=0?"▲":"▼")+(c.c>=0?"+":"")+c.c.toFixed(2)+'%</em></span>').join("");
  const t=$("dx-tk");if(t._h!==tk){t.innerHTML=tk+tk;t._h=tk;}
  const mv=[...all].filter(c=>c.v>=2e5).sort((a,b)=>b.c-a.c).slice(0,12);
  sync($("dx-mv"),mv,c=>c.s,c=>'<span class="av '+flagOf(c)+'">'+esc(c.b.slice(0,2))+'</span><b>'+esc(c.b)+'</b><em class="'+(c.c>=0?"up":"dn")+'">'+(c.c>=0?"+":"")+c.c.toFixed(2)+'%</em>',c=>"dx-mvr"+(c.s===sel?" sel":""));
  const fe=(U.feed||[]).slice(0,14);
  sync($("dx-feed"),fe,e=>String(e.id),e=>FLAME+'<b>'+esc(e.b)+'</b><span>+'+e.mv.toFixed(1)+'% in '+e.w+'m · <u>'+e.sg.toFixed(1)+'× volume</u>'+(e.now!=null?' · now '+(e.now>=0?"+":"")+e.now.toFixed(1)+'%':"")+'</span><small>'+ago((U.at-e.t)/1000)+'</small>',e=>"dx-fe rd");
  if(!fe.length)$("dx-feed").innerHTML='<p class="dx-empty">No coin has started a live pump yet.</p>';
  const w=$("dx-warm"),wm=U.warm?U.warm.min:30;w.innerHTML=wm<U.warm.need?'<div class="bar"><i style="width:'+Math.round(wm/U.warm.need*100)+'%"></i></div><span>LEARNING VOLUME RHYTHM · '+wm+' / '+U.warm.need+' min (live-pump alerts need ~12 min)</span>':"";
  $("dx-sub").textContent=U.n+" screener coins · "+U.stats.pumping+" pumping now · "+U.stats.fading+" fading · "+U.stats.golden+" in Golden";
  const ti=tfIdx();$("dx-rh").textContent="RSI "+RS[ti].toUpperCase();
  let rows=[...U.rows];if(flt!=="all")rows=rows.filter(r=>listOf(r.s,r.p)===flt);
  rows=rows.slice(0,60);
  const body=$("dx-rows");
  const have=new Map([...body.children].map(r=>[r.dataset.k,r]));let prev=null;
  rows.forEach((c,i)=>{let tr=have.get(c.s);const k=listOf(c.s,c.p),g=gmap.get(c.s),rsi=c.rs?c.rs[ti]:null,fd=c.fd;
    const nm='<span class="av '+(k==="av"?"":k)+'">'+esc(c.b.slice(0,2))+'</span>'+esc(c.b)+(c.pm?'<i class="ic">'+FLAME+'</i>':"")+(c.dd?'<i class="ic" title="dead coin: almost no trading">'+SNOW+'</i>':"");
    const h='<td>'+(i+1)+'</td><td class="cn">'+nm+'</td><td>'+fp(c.p)+'</td><td class="'+(c.c>=0?"up":"dn")+'">'+(c.c>=0?"+":"")+c.c.toFixed(2)+'%</td><td>'+usd(c.v)+'</td>'+
      '<td>'+(fd==null?"—":'<div class="sc rd"><i style="width:'+fd+'%"></i><b>'+fd+'</b></div>')+'</td><td>'+(rsi==null?"—":'<div class="sc bl"><i style="width:'+Math.min(100,rsi)+'%"></i><b>'+Math.round(rsi)+'</b></div>')+'</td>'+
      '<td>'+(c.bp==null?"—":'<div class="pw"><i style="width:'+c.bp+'%"></i><b>'+c.bp+'%</b></div>')+'</td><td class="ev">'+(g?'<span class="gd">'+(g.count||1)+'×</span> <small>'+ago((Date.now()-(g.lastAt||g.addedAt))/1000)+'</small>':'<small>—</small>')+'</td><td>'+spark(hist.get(c.s),64,18,c.bp==null||c.bp>=50?"#22e6a0":"#ff3b57")+'</td>';
    if(!tr){tr=document.createElement("tr");tr.dataset.k=c.s;tr.onclick=()=>pick(c.s,true);}else have.delete(c.s);
    if(tr._h!==h){tr.innerHTML=h;tr._h=h;}tr.className=(c.s===sel?"sel ":"")+(k==="av"?"":k);
    const nx=prev?prev.nextSibling:body.firstChild;if(nx!==tr)body.insertBefore(tr,nx);prev=tr;});
  for(const tr of have.values())tr.remove();
}
$("dx-mv").onclick=e=>{const r=e.target.closest("[data-k]");if(r)pick(r.dataset.k,true);};
$("dx-feed").onclick=e=>{const r=e.target.closest("[data-k]");if(!r||!U)return;const ev=(U.feed||[]).find(x=>String(x.id)===r.dataset.k);if(ev)pick(ev.s,true);};
$("dx-flt").onclick=e=>{const b=e.target.closest("button");if(!b)return;flt=b.dataset.f;[...$("dx-flt").children].forEach(x=>x.classList.toggle("on",x===b));drawStatic();};
let qT=0;$("dx-q").oninput=e=>{q=e.target.value.trim().toLowerCase();clearTimeout(qT);qT=setTimeout(loadU,250);};
if($("tf"))$("tf").addEventListener("change",()=>{if(shown)drawStatic();});

function pick(sym,openIt){sel=sym;try{localStorage.setItem("nvx-dx-sym",sym);}catch{}cur=null;rep=null;repSym="";lastPrice=0;$("dx-book").classList.remove("on");$("dx-book").innerHTML='<h3 class="dx-h"><i></i>ORDERBOOK · BIG ORDERS</h3><p class="dx-empty">loading '+esc(sym.replace("USDT",""))+'…</p>';loadC();drawStatic();if(openIt){open=true;$("dx-modal").hidden=false;$("dx-mdc").innerHTML='<p class="dx-empty">Reading '+esc(sym.replace("USDT",""))+'…</p>';loadR(true);}}

/* ---------------- the big-orders book: fire = big resting order, snow = frozen order (same size for 15+ min) ---------------- */
const FROZEN_S=900;
function rowsOf(d){
  const mid=d.mid,out=[],max=Math.max(1,...d.walls.map(w=>w.usd));
  for(const w of d.walls)out.push({t:w.age>=FROZEN_S?"frozen":"wall",side:w.side,px:w.px,usd:w.usd,dist:w.dist,age:w.age,share:w.share,max});
  for(const l of d.lvls||[])if(!out.some(x=>x.side===l.side&&Math.abs(x.px-l.px)/l.px<.0004)&&out.filter(x=>x.side===l.side).length<5)out.push({t:"lvl",side:l.side,px:l.px,usd:l.usd,dist:l.dist,max});
  return out;
}
function rowHtml(r){
  const ic=r.t==="wall"?FLAME:r.t==="frozen"?SNOW:"",w=Math.max(4,Math.min(100,(r.usd||0)/r.max*100));
  const tag=r.t==="wall"?'<small class="dxt">BIG ORDER</small>':r.t==="frozen"?'<small class="dxt">FROZEN '+ago(r.age)+'</small>':"";
  return'<span class="ic">'+ic+'</span><span class="px">'+fp(r.px)+'</span><span class="bar"><i style="width:'+w+'%"></i><b>'+usd(r.usd)+'</b>'+tag+'</span><span class="ds">'+(r.dist<.1?r.dist.toFixed(2):r.dist.toFixed(1))+'%</span>';
}
const rowKey=r=>r.side+r.px;
function ladder(box,d,big){
  const rs=rowsOf(d),asks=rs.filter(r=>r.side==="ask").sort((a,b)=>b.px-a.px).slice(-(big?10:7)),bids=rs.filter(r=>r.side==="bid").sort((a,b)=>b.px-a.px).slice(0,big?10:7);
  const A=box.querySelector(".as")||box.appendChild(Object.assign(document.createElement("div"),{className:"as"}));
  const M=box.querySelector(".mid")||box.appendChild(Object.assign(document.createElement("div"),{className:"mid"}));
  const B=box.querySelector(".bs")||box.appendChild(Object.assign(document.createElement("div"),{className:"bs"}));
  const cls=r=>"dx-r "+r.side+" "+r.t;
  sync(A,asks,rowKey,rowHtml,cls);sync(B,bids,rowKey,rowHtml,cls);
  M.innerHTML='<b class="'+(d.price>=lastPrice?"up":"dn")+'">'+fp(d.mid)+'</b><small>'+(d.spread==null?"one-sided book":"spread "+d.spread+"%")+' · '+(d.tier?d.tier+"-cap · ":"")+(d.thin?"thin book":"big orders")+'</small>';
  if(!asks.length)A.innerHTML='<p class="dx-empty">no resting sell orders</p>';else A.querySelectorAll(".dx-empty").forEach(x=>x.remove());
  if(!bids.length)B.innerHTML='<p class="dx-empty">no resting buy orders</p>';else B.querySelectorAll(".dx-empty").forEach(x=>x.remove());
}
function powerHtml(p){
  if(!p)return"";const b=p.adj,s=100-b;
  return'<div class="dx-pw"><div class="lb"><span class="g">BUY POWER <b>'+b+'%</b></span><span class="r"><b>'+s+'%</b> SELL POWER</span></div><div class="tr"><i class="g" style="width:'+b+'%"></i><i class="r" style="width:'+s+'%"></i><u></u></div>'+
   '<div class="sm"><span>raw book <b>'+p.raw+'% / '+(100-p.raw)+'%</b></span><span>big orders only <b>'+p.wall+'%</b></span></div></div>';
}
const deadOf=sym=>{const r=U&&U.rows.find(x=>x.s===sym);return !!(r&&r.dd);};
function drawBook(){
  const w=$("dx-book"),d=cur;if(!d)return;
  if(d.warming){w.innerHTML='<h3 class="dx-h"><i></i>ORDERBOOK <small>'+esc(d.base)+'</small></h3><p class="dx-empty">'+(d.err?'Depth of '+esc(d.base)+' is not available right now ('+esc(d.err)+'). Retrying…':'Reading the first depth snapshot of '+esc(d.base)+'…')+'</p>';return;}
  if(!w.querySelector(".dx-lad")){w.innerHTML='<div class="dx-bh"></div><div id="dx-pwr"></div><div class="dx-lad" id="dx-lad"></div><div class="dx-bf"></div>';w.classList.add("on");}
  const live=d.age<6,dead=deadOf(sel);
  w.querySelector(".dx-bh").innerHTML='<h3 class="dx-h"><i></i>ORDERBOOK · BIG ORDERS</h3><div class="ttl"><b>'+esc(d.base)+'<small>/USDT</small></b><em class="'+((d.chg||0)>=0?"up":"dn")+'">'+(d.chg>=0?"+":"")+(d.chg||0).toFixed(2)+'%</em>'+(dead?'<span class="dead">'+SNOW+'DEAD COIN</span>':"")+'<span class="lv '+(live?"on":"")+'"><i></i>'+(live?"LIVE":"STALE "+ago(d.age))+'</span></div>';
  $("dx-pwr").innerHTML=powerHtml(d.power);
  ladder($("dx-lad"),d,false);lastPrice=d.price;
  const rs=rowsOf(d),nw=rs.filter(r=>r.t==="wall").length,nf=rs.filter(r=>r.t==="frozen").length;
  w.querySelector(".dx-bf").innerHTML='<span class="rd">'+FLAME+'BIG ORDERS '+nw+'</span><span class="bl">'+SNOW+'FROZEN '+nf+'</span><span class="dim">click the coin for details</span>';
  w.querySelector(".ttl").onclick=()=>{open=true;$("dx-modal").hidden=false;if(rep&&repSym===sel)drawModal();else{$("dx-mdc").innerHTML='<p class="dx-empty">Reading '+esc(sel.replace("USDT",""))+'…</p>';loadR(true);}};
}

/* ---------------- coin report (click window) ---------------- */
function ring(cls,val,label){const v=val==null?0:Math.max(0,Math.min(100,val));return'<div class="g '+cls+'"><svg viewBox="0 0 36 36"><circle cx="18" cy="18" r="15.5"/><circle class="v" cx="18" cy="18" r="15.5" style="stroke-dasharray:'+v*.974+' 100"/></svg><b>'+(val==null?"—":val)+'</b><small>'+label+'</small></div>';}
function alertHtml(sym,price){
  const g=gmap.get(sym),k=listOf(sym,price);
  if(!g)return'<div class="al none"><b>No alert has fired on this coin yet.</b><small>When one of your alerts triggers, it is added to the Golden list and its first / recent alert time shows here.</small></div>';
  const since=g.price>0&&price>0?(price/g.price-1)*100:null,last=g.lastPrice>0&&price>0?(price/g.lastPrice-1)*100:null,tf=t=>t?" · "+(t.endsWith("m")?t:t.toUpperCase()):"";
  const sg=v=>v==null?"":' <em class="'+(v>=0?"up":"dn")+'">'+(v>=0?"+":"")+v.toFixed(1)+'% since</em>';
  const b=bz.get(sym);
  return'<div class="al"><span class="chip '+(k||"")+'">'+(LNAME[k]||"IN GOLDEN LIST")+'</span><span class="cnt">'+(g.count||1)+' alert'+((g.count||1)===1?"":"s")+' so far</span></div>'+
   '<div class="alr"><small>FIRST ALERT</small><b>'+clock(g.addedAt)+'</b><span>'+esc(g.rule||"")+tf(g.tf)+' · at '+fp(g.price)+sg(since)+'</span></div>'+
   '<div class="alr"><small>RECENT ALERT</small><b>'+clock(g.lastAt||g.addedAt)+'</b><span>'+esc(g.lastRule||g.rule||"")+tf(g.lastTf||g.tf)+' · at '+fp(g.lastPrice||g.price)+((g.count||1)>1?sg(last):"")+' · '+ago((Date.now()-(g.lastAt||g.addedAt))/1000)+' ago</span></div>'+
   (b?'<div class="alr"><small>BUY ZONE</small><b>'+esc(b.status)+'</b><span>quality score '+b.score+' / 100</span></div>':"");
}
function volHtml(v){
  if(!v)return"";const mx=Math.max(1,...v.hours),d=v.ratio;
  return'<div class="hbs vol">'+v.hours.map((x,i)=>'<div class="hb" title="'+(6-i)+'h ago: '+usd(x)+'"><i class="'+(i===v.peak?"pk":"bl")+'" style="height:'+Math.max(2,x/mx*100)+'%"></i><u>'+usd(x)+'</u></div>').join("")+'</div>'+
   '<div class="kv"><span>6 h total <b>'+usd(v.total)+'</b></span><span>vs the 6 h before <b class="'+(d==null?"":d>=1?"up":"dn")+'">'+(d==null?"—":"×"+d.toFixed(2))+'</b></span><span>busiest hour <b>'+(v.peak==null?"—":(6-v.peak)+"h ago")+'</b></span></div>';
}
function deltaHtml(dl){
  if(!dl||!dl.series.length)return"";const a=dl.series,W=420,H=110,mn=Math.min(0,...a),mx=Math.max(0,...a),r=(mx-mn)||1,y=v=>(H-6-(v-mn)/r*(H-12)).toFixed(1);
  const pts=a.map((v,i)=>(i/(a.length-1)*(W-4)+2).toFixed(1)+","+y(v)).join(" "),z=y(0),up=dl.total>=0,col=up?"#22e6a0":"#ff3b57";
  return'<svg class="dl" viewBox="0 0 '+W+' '+H+'" preserveAspectRatio="none"><line x1="0" x2="'+W+'" y1="'+z+'" y2="'+z+'" stroke="rgba(255,255,255,.3)" stroke-dasharray="4 4"/><polyline points="'+pts+'" fill="none" stroke="'+col+'" stroke-width="2" style="filter:drop-shadow(0 0 4px '+col+')"/></svg>'+
   '<div class="kv"><span>12 h cumulative delta <b class="'+(up?"up":"dn")+'">'+usd(dl.total)+'</b></span><span>'+(up?"buyers ahead":"sellers ahead")+'</span></div>';
}
function drawModal(){
  const box=$("dx-mdc");if(!open)return;
  const d=rep;if(!d||repSym!==sel){return;}
  const k=listOf(sel,d.price),b=bz.get(sel),qual=b?b.score:null;
  box.innerHTML='<div class="dx-mt"><div><h2>'+esc(d.base)+'<small>/USDT PERP</small></h2><span class="'+((d.chg||0)>=0?"up":"dn")+'">'+(d.chg>=0?"+":"")+(d.chg||0).toFixed(2)+'% 24h</span> · RSI 4H '+(d.rsi==null?"—":d.rsi)+' · vol '+usd(d.v24||0)+' · price '+fp(d.price)+(d.dead?' · <span class="dead">'+SNOW+'DEAD COIN</span>':"")+'</div>'+
   '<div class="gg">'+ring("rd",d.fd,"FADING")+ring("bl",qual,"QUALITY")+'</div></div>'+
   '<div class="dx-mg"><div class="c"><h4>ALERTS · QUALITY</h4>'+alertHtml(sel,d.price)+
   '<h4 style="margin-top:18px">WHY IT MAY BE FADING'+(d.fd==null?"":' <small>'+d.fd+'%</small>')+'</h4>'+
   (d.why.length?'<ul class="why">'+d.why.map(x=>"<li>"+esc(x)+"</li>").join("")+'</ul>':'<p class="dx-empty" style="text-align:left;margin:4px 0">'+(d.fd==null?"Not enough candle history yet.":"No fading confirmation right now.")+'</p>')+
   (d.pump&&d.pump.length?'<h4 style="margin-top:18px">RECENT LIVE PUMPS</h4>'+d.pump.map(e=>'<div class="ev rd">'+FLAME+'<div><b>+'+e.mv.toFixed(1)+'% in '+e.w+'m · '+e.sg.toFixed(1)+'× volume</b><small>'+ago((Date.now()-e.t)/1000)+' ago</small></div></div>').join(""):"")+
   '</div><div class="c"><h4>LAST 6 H VOLUME</h4>'+volHtml(d.vol)+'<h4 style="margin-top:18px">LAST 12 H CUMULATIVE DELTA VOLUME</h4>'+deltaHtml(d.delta)+'</div></div>'+
   '<p class="dx-note">Fading, live pumps and quality are evidence scores built from public candles and volume, not certainty. Delta is estimated from where each 15m candle closed inside its range (MEXC gives no buyer/seller split), and the live-pump multiple is trading volume against that coin\'s own normal pace.</p>';
}
$("dx-x").onclick=()=>{open=false;$("dx-modal").hidden=true;};
$("dx-modal").onclick=e=>{if(e.target.id==="dx-modal"){open=false;$("dx-modal").hidden=true;}};
addEventListener("keydown",e=>{if(e.key==="Escape"&&open){open=false;$("dx-modal").hidden=true;}});

/* ---------------- the galaxy ---------------- */
const cv=$("dx-cv"),ctx=cv.getContext("2d");let W=0,H=0,dpr=1;
function sprite(rgb){const c=document.createElement("canvas");c.width=c.height=96;const g=c.getContext("2d"),gr=g.createRadialGradient(48,48,0,48,48,48);gr.addColorStop(0,"rgba("+rgb+",1)");gr.addColorStop(.22,"rgba("+rgb+",.6)");gr.addColorStop(1,"rgba("+rgb+",0)");g.fillStyle=gr;g.fillRect(0,0,96,96);return c;}
const SP={rd:sprite("255,43,77"),bl:sprite("54,169,255"),pv:sprite("170,90,255")};
const COL={rd:"#ff6b85",bl:"#8fd4ff",pv:"#d3a8ff"};
function size(){dpr=Math.min(2,devicePixelRatio||1);const r=cv.parentNode.getBoundingClientRect();W=Math.max(200,r.width);H=Math.max(220,r.height);cv.width=W*dpr;cv.height=H*dpr;cv.style.width=W+"px";cv.style.height=H+"px";}
function layout(){
  if(!all.length)return;const list=[...all].sort((a,b)=>b.v-a.v),N=list.length,cx=W/2,cy=H/2,rx=W/2-24,ry=H/2-24;nodes=[];
  list.forEach((c,i)=>{const r=Math.sqrt((i+.6)/N),a=i*2.39996+rot;nodes.push({c,x:cx+Math.cos(a)*r*rx,y:cy+Math.sin(a)*r*ry,i});});
}
function frame(t){
  raf=requestAnimationFrame(frame);if(!shown||document.hidden||!W)return;
  const dt=Math.min(.05,(t-lastTs)/1000||.016);lastTs=t;if(!hover)rot+=dt*.035;
  layout();ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,W,H);
  const cx=W/2,cy=H/2;
  /* range rings + cross hairs */
  ctx.strokeStyle="rgba(42,168,255,.13)";ctx.lineWidth=1;for(let k=1;k<=4;k++){ctx.beginPath();ctx.ellipse(cx,cy,(W/2-24)*k/4,(H/2-24)*k/4,0,0,7);ctx.stroke();}
  ctx.beginPath();ctx.moveTo(cx,10);ctx.lineTo(cx,H-10);ctx.moveTo(10,cy);ctx.lineTo(W-10,cy);ctx.stroke();
  /* radar sweep */
  const sw=t/2600%(Math.PI*2);if(ctx.createConicGradient){const g=ctx.createConicGradient(sw,cx,cy);g.addColorStop(0,"rgba(42,168,255,.20)");g.addColorStop(.13,"rgba(42,168,255,0)");g.addColorStop(1,"rgba(42,168,255,0)");ctx.fillStyle=g;ctx.beginPath();ctx.ellipse(cx,cy,W/2-24,H/2-24,0,0,7);ctx.fill();}
  const pulse=.75+.25*Math.sin(t/260),live=new Set(U&&U.feed?U.feed.map(e=>e.s):[]);
  ctx.globalCompositeOperation="source-over";
  for(const n of nodes){const c=n.c,fl=flagOf(c),f=flt==="all"?true:c.k===flt;
    if(fl&&f)continue;
    if(c.k==="av"&&f){ctx.strokeStyle="rgba(150,180,220,.35)";ctx.lineWidth=1;ctx.beginPath();ctx.arc(n.x,n.y,2.6,0,7);ctx.stroke();continue;}      /* blank = avoided */
    const a=fl?.22:.55;ctx.fillStyle="rgba(140,190,255,"+(f?a:.08)+")";ctx.beginPath();ctx.arc(n.x,n.y,1.1+Math.min(1.5,Math.log10(Math.max(1,c.v))/6),0,7);ctx.fill();}
  ctx.globalCompositeOperation="lighter";
  const lab=[];
  for(const n of nodes){const c=n.c,fl=flagOf(c);if(!fl)continue;if(flt!=="all"&&c.k!==flt)continue;
    const mv=Math.min(40,Math.abs(c.c)),s=(24+mv*.7)*(.85+.15*Math.sin(t/320+n.i)),k=fl;
    ctx.globalAlpha=Math.min(1,.5+mv/60)*(fl==="rd"?pulse:1);ctx.drawImage(SP[k],n.x-s/2,n.y-s/2,s,s);
    ctx.globalAlpha=1;ctx.fillStyle=COL[fl];ctx.beginPath();ctx.arc(n.x,n.y,2.4+mv/22,0,7);ctx.fill();lab.push(n);}
  /* a soft white ping on coins that are pumping live right now (the LIVE EVENTS list), whatever list they are in */
  ctx.globalCompositeOperation="source-over";ctx.lineWidth=1.2;
  for(const n of nodes){if(!live.has(n.c.s))continue;const ph=(t/900+n.i)%1;ctx.globalAlpha=(1-ph)*.7;ctx.strokeStyle="#fff";ctx.beginPath();ctx.arc(n.x,n.y,4+ph*12,0,7);ctx.stroke();}
  ctx.globalAlpha=1;
  /* labels: Golden coins + selection + hover */
  ctx.font="600 11px Rajdhani,sans-serif";ctx.textBaseline="middle";
  lab.sort((a,b)=>Math.abs(b.c.c)-Math.abs(a.c.c));
  const drawn=[];const L=(n,strong)=>{const w=ctx.measureText(n.c.b).width+6;const bx={x:n.x+7,y:n.y-6,w,h:12};if(!strong&&drawn.some(d=>bx.x<d.x+d.w&&bx.x+bx.w>d.x&&bx.y<d.y+d.h&&bx.y+bx.h>d.y))return;drawn.push(bx);ctx.fillStyle=strong?"#fff":"rgba(220,236,255,.85)";ctx.fillText(n.c.b,n.x+9,n.y);};
  lab.slice(0,16).forEach(n=>L(n,false));
  const sn=nodes.find(n=>n.c.s===sel);if(sn){const r=9+3*Math.sin(t/200);ctx.strokeStyle="#fff";ctx.lineWidth=1.4;ctx.beginPath();ctx.arc(sn.x,sn.y,r,0,7);ctx.stroke();ctx.strokeStyle="rgba(255,255,255,.35)";ctx.beginPath();ctx.moveTo(sn.x-20,sn.y);ctx.lineTo(sn.x-12,sn.y);ctx.moveTo(sn.x+12,sn.y);ctx.lineTo(sn.x+20,sn.y);ctx.moveTo(sn.x,sn.y-20);ctx.lineTo(sn.x,sn.y-12);ctx.moveTo(sn.x,sn.y+12);ctx.lineTo(sn.x,sn.y+20);ctx.stroke();L(sn,true);}
  if(hover)L(hover,true);
}
function hit(e){const r=cv.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;let b=null,bd=15*15;for(const n of nodes){const d=(n.x-x)**2+(n.y-y)**2;if(d<bd){bd=d;b=n;}}return{n:b,x,y};}
cv.onmousemove=e=>{const h=hit(e);hover=h.n;cv.style.cursor=h.n?"pointer":"default";const tp=$("dx-tip");
  if(h.n){const c=h.n.c,r=U&&U.rows.find(x=>x.s===c.s),g=gmap.get(c.s);tp.hidden=false;tp.style.left=Math.min(W-190,h.x+14)+"px";tp.style.top=Math.max(4,h.y-10)+"px";tp.innerHTML='<b>'+esc(c.b)+'</b> '+fp(c.p)+' <em class="'+(c.c>=0?"up":"dn")+'">'+(c.c>=0?"+":"")+c.c.toFixed(2)+'%</em><br><span class="'+(c.k&&c.k!=="av"?c.k:"")+'">'+(c.k?LNAME[c.k]:"not in Golden list")+'</span>'+(g?' · '+(g.count||1)+' alert'+((g.count||1)===1?"":"s"):"")+(r&&r.fd!=null?' · fading '+r.fd+'%':"");}else tp.hidden=true;};
cv.onmouseleave=()=>{hover=null;$("dx-tip").hidden=true;};
cv.onclick=e=>{const h=hit(e);if(h.n)pick(h.n.c.s,true);};

/* ---------------- lifecycle ---------------- */
function show(){shown=true;size();if(!raf)raf=requestAnimationFrame(frame);loadU();loadG();loadC();clearInterval(pollU);clearInterval(pollC);clearInterval(pollG);
  pollU=setInterval(()=>{if(!document.hidden)loadU();},4000);pollC=setInterval(()=>{if(!document.hidden){loadC();if(open)loadR(false);}},1500);pollG=setInterval(()=>{if(!document.hidden)loadG();},20000);}
function hide(){shown=false;clearInterval(pollU);clearInterval(pollC);clearInterval(pollG);pollU=pollC=pollG=0;}
addEventListener("resize",()=>{if(shown)size();});
if(window.ResizeObserver)new ResizeObserver(()=>{if(shown)size();}).observe(cv.parentNode);
window.NvxDX={show,hide,select:sym=>pick(sym,false)};
})();
