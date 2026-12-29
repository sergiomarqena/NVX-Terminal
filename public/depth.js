/* V2 · DEPTH tab - order-flow HUD: ticker, top movers, the ORDER-FLOW GALAXY (every screener coin, red glow = spoofing suspect, blue glow = iceberg
   suspect), a live big-order book for the chosen coin (spoof walls with a neon flame, icebergs with snow, buy/sell power %), an event feed and a
   ranking table. Click any coin -> full details. Data: /api/flow/universe (every 4 s) and /api/flow/coin?symbol= (every 1.5 s while open).
   All of it is evidence scoring on public depth + trades, not certainty - every flag shows its reasons. */
(()=>{
const $=id=>document.getElementById(id),root=$("dx");if(!root)return;
const esc=s=>String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const usd=v=>v>=1e9?"$"+(v/1e9).toFixed(2)+"B":v>=1e6?"$"+(v/1e6).toFixed(2)+"M":v>=1e3?"$"+(v/1e3).toFixed(v>=1e5?0:1)+"k":"$"+Math.round(v);
const fp=p=>p==null?"—":p>=1000?p.toFixed(1):p>=100?p.toFixed(2):p>=1?p.toFixed(4):p>=.01?p.toFixed(5):p.toPrecision(3);
const ago=s=>s<60?Math.round(s)+"s":s<3600?Math.round(s/60)+"m":Math.round(s/3600)+"h";
const FLAME='<svg class="dx-fl" viewBox="0 0 24 32" aria-hidden="true"><path d="M12 1c1 5-4 7-4 13 0 2 1 3 2 4-1-4 2-6 3-9 2 3 5 5 5 10a7 7 0 0 1-14 0C4 13 9 9 12 1z"/><path class="in" d="M12 17c.5 3-2 4-2 7a2.5 2.5 0 0 0 5 0c0-3-3-4-3-7z"/></svg>';
const SNOW='<svg class="dx-sn" viewBox="0 0 24 24" aria-hidden="true"><g stroke-linecap="round"><path d="M12 2v20M3.3 7l17.4 10M3.3 17L20.7 7"/><path d="M12 5l-2-2m2 2l2-2M12 19l-2 2m2-2l2 2M5 8.5L2.5 9m2.5-.5L4 6M19 15.5l2.5-.5M19 15.5l1 2.5M5 15.5l-2.5-.5M5 15.5L4 18M19 8.5l2.5.5M19 8.5l1-2.5"/></g></svg>';
let U=null,cur=null,sel=localStorage.getItem("nvx-dx-sym")||"BTCUSDT",open=false,shown=false,hist=new Map(),mini=null,flt="all",q="",rot=0,hover=null,lastTs=0,pollU=0,pollC=0,raf=0,nodes=[],lastPrice=0;

root.innerHTML=`<div class="dx-wrap">
<section class="dx-panel dx-tick" id="dx-tick"><div class="dx-tk" id="dx-tk"></div></section>
<div class="dx-grid">
 <aside class="dx-panel dx-left"><h3 class="dx-h"><i></i>TOP MOVERS <small>24h</small></h3><div id="dx-mv" class="dx-mv"></div></aside>
 <section class="dx-panel dx-mid"><div class="dx-mh"><h3 class="dx-h"><i></i>ORDER-FLOW GALAXY <small id="dx-sub">every screener coin</small></h3>
  <div class="dx-leg"><span class="rd">● SPOOFING SUSPECT</span><span class="bl">● ICEBERG SUSPECT</span><span class="pv">● BOTH</span></div>
  <div class="dx-flt" id="dx-flt"><button data-f="all" class="on">ALL</button><button data-f="sp">SPOOF</button><button data-f="ic">ICEBERG</button></div></div>
  <div class="dx-cvw"><canvas id="dx-cv"></canvas><div class="dx-tip" id="dx-tip" hidden></div><div class="dx-warm" id="dx-warm"></div></div></section>
 <aside class="dx-right">
  <section class="dx-panel dx-book" id="dx-book"></section>
  <section class="dx-panel dx-feed"><h3 class="dx-h"><i></i>LIVE EVENTS</h3><div id="dx-feed" class="dx-fd"></div></section>
 </aside>
</div>
<section class="dx-panel dx-tbl"><div class="dx-th"><h3 class="dx-h"><i></i>COIN RANKING <small>spoof / iceberg evidence · last 3 h</small></h3><input id="dx-q" placeholder="⌕ search coin" autocomplete="off"></div>
 <div class="dx-ts"><table><thead><tr><th>#</th><th>COIN</th><th>PRICE</th><th>24H</th><th>RSI 4H</th><th>VOL</th><th>SPOOF</th><th>ICEBERG</th><th>BUY POWER</th><th>EVENTS</th><th>POWER TREND</th></tr></thead><tbody id="dx-rows"></tbody></table></div></section>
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
const flagOf=c=>(c.sp>=25&&c.ic>=25)?"pv":c.sp>=25?"rd":c.ic>=25?"bl":"";

/* ---------------- data ---------------- */
async function jget(u){const r=await fetch(u,{cache:"no-store"});if(!r.ok)throw new Error(u+" "+r.status);return r.json();}
async function loadU(){try{U=await jget("/api/flow/universe");for(const c of U.coins){if(c.bp==null)continue;let a=hist.get(c.s);if(!a){a=[];hist.set(c.s,a);}if(a[a.length-1]!==c.bp||a.length<2)a.push(c.bp);if(a.length>40)a.shift();}drawStatic();}catch(e){console.warn("flow universe:",e.message);}}
async function loadC(){if(!shown)return;try{const d=await jget("/api/flow/coin?symbol="+encodeURIComponent(sel)+"&live=1");if(d.symbol!==sel)return;cur=d;drawBook();if(open)drawModal();}catch(e){const w=$("dx-book");if(w&&!cur)w.innerHTML='<h3 class="dx-h"><i></i>ORDERBOOK</h3><p class="dx-empty">No data for '+esc(sel)+' ('+esc(e.message)+')</p>';}}

/* ---------------- ticker, movers, feed, table ---------------- */
const MAJ=["BTC","ETH","SOL","XRP","DOGE","BNB","ADA","TRX","AVAX","SUI","LINK","TON","LTC","DOT"];
function drawStatic(){
  if(!U)return;const by=new Map(U.coins.map(c=>[c.b,c]));
  const maj=MAJ.map(b=>by.get(b)).filter(Boolean);const tk=(maj.length?maj:U.coins.slice(0,12)).map(c=>'<span><b>'+esc(c.b)+'</b> <em class="'+(c.c>=0?"up":"dn")+'">'+(c.c>=0?"▲":"▼")+(c.c>=0?"+":"")+c.c.toFixed(2)+'%</em></span>').join("");
  const t=$("dx-tk");if(t._h!==tk){t.innerHTML=tk+tk;t._h=tk;}
  const mv=[...U.coins].filter(c=>c.v>=2e5).sort((a,b)=>b.c-a.c).slice(0,12);
  sync($("dx-mv"),mv,c=>c.s,c=>'<span class="av '+flagOf(c)+'">'+esc(c.b.slice(0,2))+'</span><b>'+esc(c.b)+'</b><em class="'+(c.c>=0?"up":"dn")+'">'+(c.c>=0?"+":"")+c.c.toFixed(2)+'%</em>',c=>"dx-mvr"+(c.s===sel?" sel":""));
  const fe=(U.feed||[]).slice(0,14);
  sync($("dx-feed"),fe,e=>String(e.id),e=>(e.k==="spoof"?FLAME:SNOW)+'<b>'+esc(e.b)+'</b><span>'+(e.k==="spoof"?"pulled "+(e.side==="bid"?"BUY":"SELL")+" wall":"iceberg "+(e.side==="bid"?"BUY":"SELL"))+' '+usd(e.usd)+'</span><small>'+ago((U.at-e.t)/1000)+'</small>',e=>"dx-fe "+(e.k==="spoof"?"rd":"bl"));
  const w=$("dx-warm");const p=U.warm.total?U.warm.scanned/U.warm.total:0;w.innerHTML=p<.995?'<div class="bar"><i style="width:'+Math.round(p*100)+'%"></i></div><span>'+(U.run&&!U.run.on?"SCANNER IS OFF on this server (FLOW_OFF=1 is set) · only coins you open are read · ":"SCANNING DEPTH · "+(U.run&&U.run.fail?"("+U.run.ok+" ok / "+U.run.fail+" failed"+(U.run.err?": "+U.run.err:"")+") · ":""))+U.warm.scanned+' / '+U.warm.total+' coins</span>':"";
  $("dx-sub").textContent=U.warm.total+" screener coins · "+U.coins.filter(c=>c.sp>=25).length+" spoof suspects · "+U.coins.filter(c=>c.ic>=25).length+" iceberg suspects";
  let rows=[...U.coins];if(q)rows=rows.filter(c=>c.b.toLowerCase().includes(q));
  if(flt==="sp")rows=rows.filter(c=>c.sp>0);else if(flt==="ic")rows=rows.filter(c=>c.ic>0);
  rows.sort((a,b)=>(Math.max(b.sp,b.ic)-Math.max(a.sp,a.ic))||(b.v-a.v));rows=rows.slice(0,60);
  const body=$("dx-rows");
  /* the table is a real <table>: rows are kept per symbol */
  const have=new Map([...body.children].map(r=>[r.dataset.k,r]));let prev=null;
  rows.forEach((c,i)=>{let tr=have.get(c.s);const h='<td>'+(i+1)+'</td><td class="cn"><span class="av '+flagOf(c)+'">'+esc(c.b.slice(0,2))+'</span>'+esc(c.b)+'</td><td>'+fp(c.p)+'</td><td class="'+(c.c>=0?"up":"dn")+'">'+(c.c>=0?"+":"")+c.c.toFixed(2)+'%</td><td>'+(c.r==null?"—":c.r.toFixed(0))+'</td><td>'+usd(c.v)+'</td>'+
    '<td><div class="sc rd"><i style="width:'+c.sp+'%"></i><b>'+c.sp+'</b></div></td><td><div class="sc bl"><i style="width:'+c.ic+'%"></i><b>'+c.ic+'</b></div></td>'+
    '<td>'+(c.bp==null?"—":'<div class="pw"><i style="width:'+c.bp+'%"></i><b>'+c.bp+'%</b></div>')+'</td><td class="ev"><span class="rd">'+c.ns+'</span> / <span class="bl">'+c.ni+'</span></td><td>'+spark(hist.get(c.s),64,18,c.bp==null||c.bp>=50?"#22e6a0":"#ff3b57")+'</td>';
    if(!tr){tr=document.createElement("tr");tr.dataset.k=c.s;tr.onclick=()=>pick(c.s,true);}else have.delete(c.s);
    if(tr._h!==h){tr.innerHTML=h;tr._h=h;}tr.className=(c.s===sel?"sel ":"")+flagOf(c);
    const nx=prev?prev.nextSibling:body.firstChild;if(nx!==tr)body.insertBefore(tr,nx);prev=tr;});
  for(const tr of have.values())tr.remove();
}
/* the keyed sync above needs a key for table rows too: clicks on the other lists */
$("dx-mv").onclick=e=>{const r=e.target.closest("[data-k]");if(r)pick(r.dataset.k,true);};
$("dx-feed").onclick=e=>{const r=e.target.closest("[data-k]");if(!r||!U)return;const ev=(U.feed||[]).find(x=>String(x.id)===r.dataset.k);if(ev)pick(ev.s,true);};
$("dx-flt").onclick=e=>{const b=e.target.closest("button");if(!b)return;flt=b.dataset.f;[...$("dx-flt").children].forEach(x=>x.classList.toggle("on",x===b));drawStatic();};
$("dx-q").oninput=e=>{q=e.target.value.trim().toLowerCase();drawStatic();};

function pick(sym,openIt){sel=sym;try{localStorage.setItem("nvx-dx-sym",sym);}catch{}cur=null;lastPrice=0;$("dx-book").classList.remove("on");$("dx-book").innerHTML='<h3 class="dx-h"><i></i>ORDERBOOK · BIG ORDERS</h3><p class="dx-empty">loading '+esc(sym.replace("USDT",""))+'…</p>';loadC();drawStatic();if(openIt){open=true;$("dx-modal").hidden=false;drawModal();}}

/* ---------------- the live book ---------------- */
function rowsOf(d){
  const mid=d.mid,out=[],max=Math.max(1,...d.walls.map(w=>w.usd),...d.ice.map(i=>i.execd)),have=w=>d.walls.some(x=>x.side===w.side&&Math.abs(x.px-w.px)/w.px<.0004);
  for(const w of d.walls)out.push({t:w.flag||"wall",side:w.side,px:w.px,usd:w.usd,dist:w.dist,age:w.age,sus:w.sus,share:w.share,n:w.n,max});
  for(const i of d.ice)if(!have({side:i.side,px:i.px}))out.push({t:"ice",side:i.side,px:i.px,usd:Math.max(i.now,i.vis),exec:i.execd,hid:!(i.now||i.vis),dist:Math.abs(i.px-mid)/mid*100,age:i.age,refills:i.refills,max});
  for(const l of d.lvls||[])if(!out.some(x=>x.side===l.side&&Math.abs(x.px-l.px)/l.px<.0004)&&out.filter(x=>x.side===l.side&&x.t!=="ghost").length<5)out.push({t:"lvl",side:l.side,px:l.px,usd:l.usd,dist:l.dist,max});
  for(const g of d.ghosts)out.push({t:"ghost",side:g.side,px:g.px,usd:g.usd,dist:Math.abs(g.px-mid)/mid*100,age:(d.at-g.t)/1000,score:g.score,id:g.id,max});
  return out;
}
function rowHtml(r){
  const ic=r.t==="spoof"||r.t==="ghost"?FLAME:r.t==="ice"?SNOW:"",w=Math.max(4,Math.min(100,(r.usd||r.exec||0)/r.max*100));
  const tag=r.t==="spoof"?'<small class="dxt">SPOOF? '+r.sus+'%</small>':r.t==="ghost"?'<small class="dxt">PULLED '+ago(r.age)+' ago</small>':r.t==="ice"?'<small class="dxt">ICEBERG'+(r.exec?" · traded "+usd(r.exec):"")+(r.refills?" · refilled "+r.refills+"×":"")+'</small>':"";
  return'<span class="ic">'+ic+'</span><span class="px">'+fp(r.px)+'</span><span class="bar"><i style="width:'+w+'%"></i><b>'+(r.hid?'hidden':usd(r.usd))+'</b>'+tag+'</span><span class="ds">'+(r.dist<.1?r.dist.toFixed(2):r.dist.toFixed(1))+'%</span>';
}
const rowKey=r=>r.t==="ghost"?"g"+r.id:r.side+r.px;
function ladder(box,d,big){
  const rs=rowsOf(d),asks=rs.filter(r=>r.side==="ask").sort((a,b)=>b.px-a.px).slice(-(big?10:7)),bids=rs.filter(r=>r.side==="bid").sort((a,b)=>b.px-a.px).slice(0,big?10:7);
  let mid=box.querySelector(".mid");
  const A=box.querySelector(".as")||box.appendChild(Object.assign(document.createElement("div"),{className:"as"}));
  const M=mid||box.appendChild(Object.assign(document.createElement("div"),{className:"mid"}));
  const B=box.querySelector(".bs")||box.appendChild(Object.assign(document.createElement("div"),{className:"bs"}));
  const cls=r=>"dx-r "+r.side+" "+r.t;
  sync(A,asks,rowKey,rowHtml,cls);sync(B,bids,rowKey,rowHtml,cls);
  M.innerHTML='<b class="'+(d.price>=lastPrice?"up":"dn")+'">'+fp(d.mid)+'</b><small>'+(d.spread==null?"one-sided book":"spread "+d.spread+"%")+' · '+(d.tier?d.tier+"-cap · ":"")+(d.thin?"thin book":"big orders")+'</small>';
  if(!asks.length)A.innerHTML='<p class="dx-empty">no resting sell orders</p>';else A.querySelectorAll(".dx-empty").forEach(x=>x.remove());
  if(!bids.length)B.innerHTML='<p class="dx-empty">no resting buy orders</p>';else B.querySelectorAll(".dx-empty").forEach(x=>x.remove());
}
function powerHtml(p){
  if(!p)return"";const b=p.adj,s=100-b,fk=p.susBid+p.susAsk,hid=p.hidBid+p.hidAsk;
  return'<div class="dx-pw"><div class="lb"><span class="g">BUY POWER <b>'+b+'%</b></span><span class="r"><b>'+s+'%</b> SELL POWER</span></div><div class="tr"><i class="g" style="width:'+b+'%"></i><i class="r" style="width:'+s+'%"></i><u></u></div>'+
   '<div class="sm"><span>raw book <b>'+p.raw+'% / '+(100-p.raw)+'%</b></span><span>big orders only <b>'+p.wall+'%</b></span>'+(fk>0?'<span class="rd">− '+usd(fk)+' looks fake</span>':"")+(hid>0?'<span class="bl">+ '+usd(hid)+' hidden (iceberg)</span>':"")+'</div></div>';
}
function drawBook(){
  const w=$("dx-book"),d=cur;if(!d)return;
  if(d.warming){w.innerHTML='<h3 class="dx-h"><i></i>ORDERBOOK <small>'+esc(d.base)+'</small></h3><p class="dx-empty">'+(d.err?'Depth of '+esc(d.base)+' is not available right now ('+esc(d.err)+'). Retrying…':'Reading the first depth snapshot of '+esc(d.base)+'…')+'</p>';return;}
  if(!w.querySelector(".dx-lad")){w.innerHTML='<div class="dx-bh"></div><div id="dx-pwr"></div><div class="dx-lad" id="dx-lad"></div><div class="dx-bf"></div>';w.classList.add("on");}
  const live=d.age<6;
  w.querySelector(".dx-bh").innerHTML='<h3 class="dx-h"><i></i>ORDERBOOK · BIG ORDERS</h3><div class="ttl"><b>'+esc(d.base)+'<small>/USDT</small></b><em class="'+((d.chg||0)>=0?"up":"dn")+'">'+(d.chg>=0?"+":"")+(d.chg||0).toFixed(2)+'%</em><span class="lv '+(live?"on":"")+'"><i></i>'+(live?"LIVE":"STALE "+ago(d.age))+'</span></div>';
  $("dx-pwr").innerHTML=powerHtml(d.power);
  ladder($("dx-lad"),d,false);lastPrice=d.price;
  w.querySelector(".dx-bf").innerHTML='<span class="rd">'+FLAME+'SPOOF '+d.sp+'</span><span class="bl">'+SNOW+'ICEBERG '+d.ic+'</span><span class="dim">click the coin for details</span>';
  w.querySelector(".ttl").onclick=()=>{open=true;$("dx-modal").hidden=false;drawModal();};
}

/* ---------------- full details ---------------- */
function put(id,h){const e=$(id);if(e&&e._h!==h){e.innerHTML=h;e._h=h;}}
function drawModal(){
  const d=cur,box=$("dx-mdc");if(!d||d.warming){if(box.dataset.sym)box.dataset.sym="";box._h="";box.innerHTML='<p class="dx-empty">Reading depth…</p>';return;}
  if(box.dataset.sym!==d.symbol){box.dataset.sym=d.symbol;box.innerHTML='<div class="dx-mt" id="dx-mh"></div><div class="dx-mg"><div class="c"><h4>LIVE BIG-ORDER BOOK <span id="dx-mlv"></span></h4><div id="dx-mpw"></div><div class="dx-lad big" id="dx-lad2"></div></div><div class="c"><h4>SPOOF / ICEBERG PER HOUR · last 12 h</h4><div class="hbs" id="dx-mhs"></div><h4>WHY IT IS FLAGGED · last 6 h</h4><div class="evs" id="dx-mev"></div></div></div><p class="dx-note">Scores are evidence, not proof: a pulled wall can also be a market maker re-pricing, and an iceberg is inferred from trades that exceed what was shown. Depth is read from MEXC futures every ~1.5 s while a coin is open, every 15 s – 5 min otherwise.</p>';
    ["dx-mh","dx-mlv","dx-mpw","dx-mhs","dx-mev"].forEach(i=>{$(i)._h="";});}
  const hs=d.hist,mx=Math.max(1,...hs.map(h=>h[0]+h[1]));
  put("dx-mhs",hs.map((h,i)=>'<div class="hb" title="'+(12-i)+'h ago: '+h[0]+' spoof, '+h[1]+' iceberg"><i class="rd" style="height:'+h[0]/mx*100+'%"></i><i class="bl" style="height:'+h[1]/mx*100+'%"></i></div>').join(""));
  put("dx-mev",d.events.map(e=>'<div class="ev '+(e.k==="spoof"?"rd":"bl")+'">'+(e.k==="spoof"?FLAME:SNOW)+'<div><b>'+(e.k==="spoof"?"SPOOFING SUSPECT":"ICEBERG SUSPECT")+' · '+(e.side==="bid"?"BUY":"SELL")+' '+usd(e.usd)+' @ '+fp(e.px)+'</b><small>'+ago((Date.now()-e.t)/1000)+' ago · score '+e.score+(e.k==="spoof"?" · lived "+e.life+"s":"")+'</small><ul>'+e.why.map(x=>"<li>"+esc(x)+"</li>").join("")+'</ul></div></div>').join("")||'<p class="dx-empty">No spoofing or iceberg evidence on this coin in the last 6 h.</p>');
  put("dx-mh",'<div><h2>'+esc(d.base)+'<small>/USDT PERP</small></h2><span class="'+((d.chg||0)>=0?"up":"dn")+'">'+(d.chg>=0?"+":"")+(d.chg||0).toFixed(2)+'% 24h</span> · RSI 4H '+(d.rsi==null?"—":d.rsi)+' · vol '+usd(d.vol||0)+' · price '+fp(d.price)+'</div>'+
   '<div class="gg"><div class="g rd"><svg viewBox="0 0 36 36"><circle cx="18" cy="18" r="15.5"/><circle class="v" cx="18" cy="18" r="15.5" style="stroke-dasharray:'+d.sp*.974+' 100"/></svg><b>'+d.sp+'</b><small>SPOOF</small></div><div class="g bl"><svg viewBox="0 0 36 36"><circle cx="18" cy="18" r="15.5"/><circle class="v" cx="18" cy="18" r="15.5" style="stroke-dasharray:'+d.ic*.974+' 100"/></svg><b>'+d.ic+'</b><small>ICEBERG</small></div></div>');
  put("dx-mlv",'<span class="lv '+(d.age<6?"on":"")+'"><i></i>'+(d.age<6?"LIVE":"STALE")+'</span>');
  put("dx-mpw",powerHtml(d.power));
  ladder($("dx-lad2"),d,true);
}
$("dx-x").onclick=()=>{open=false;$("dx-modal").hidden=true;};
$("dx-modal").onclick=e=>{if(e.target.id==="dx-modal"){open=false;$("dx-modal").hidden=true;}};
addEventListener("keydown",e=>{if(e.key==="Escape"&&open){open=false;$("dx-modal").hidden=true;}});

/* ---------------- the galaxy ---------------- */
const cv=$("dx-cv"),ctx=cv.getContext("2d");let W=0,H=0,dpr=1;
function sprite(rgb){const c=document.createElement("canvas");c.width=c.height=96;const g=c.getContext("2d"),gr=g.createRadialGradient(48,48,0,48,48,48);gr.addColorStop(0,"rgba("+rgb+",1)");gr.addColorStop(.22,"rgba("+rgb+",.6)");gr.addColorStop(1,"rgba("+rgb+",0)");g.fillStyle=gr;g.fillRect(0,0,96,96);return c;}
const SP={rd:sprite("255,43,77"),bl:sprite("54,169,255"),pv:sprite("170,90,255")};
function size(){dpr=Math.min(2,devicePixelRatio||1);const r=cv.parentNode.getBoundingClientRect();W=Math.max(200,r.width);H=Math.max(220,r.height);cv.width=W*dpr;cv.height=H*dpr;cv.style.width=W+"px";cv.style.height=H+"px";}
function layout(){
  if(!U)return;const list=[...U.coins].sort((a,b)=>b.v-a.v),N=list.length,cx=W/2,cy=H/2,rx=W/2-24,ry=H/2-24;nodes=[];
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
  const pulse=.75+.25*Math.sin(t/260);
  let dots=0;ctx.globalCompositeOperation="source-over";
  for(const n of nodes){const c=n.c,f=flt==="sp"?c.sp>=25:flt==="ic"?c.ic>=25:true,fl=flagOf(c);
    if(fl&&f)continue;const a=fl?.22:.55;ctx.fillStyle="rgba(140,190,255,"+(f?a:.08)+")";ctx.beginPath();ctx.arc(n.x,n.y,1.1+Math.min(1.5,Math.log10(Math.max(1,c.v))/6),0,7);ctx.fill();dots++;}
  ctx.globalCompositeOperation="lighter";
  const lab=[];
  for(const n of nodes){const c=n.c,fl=flagOf(c);if(!fl)continue;if(flt==="sp"&&c.sp<25)continue;if(flt==="ic"&&c.ic<25)continue;
    const sc=Math.max(c.sp,c.ic),s=(22+sc*.55)*(.85+.15*Math.sin(t/320+n.i)),k=fl;
    ctx.globalAlpha=Math.min(1,.45+sc/120)*(fl==="rd"?pulse:1);ctx.drawImage(SP[k],n.x-s/2,n.y-s/2,s,s);
    ctx.globalAlpha=1;ctx.fillStyle=fl==="rd"?"#ff6b85":fl==="bl"?"#8fd4ff":"#d3a8ff";ctx.beginPath();ctx.arc(n.x,n.y,2.4+sc/40,0,7);ctx.fill();lab.push(n);}
  ctx.globalCompositeOperation="source-over";ctx.globalAlpha=1;
  /* labels: strongest flags + selection + hover */
  ctx.font="600 11px Rajdhani,sans-serif";ctx.textBaseline="middle";
  lab.sort((a,b)=>Math.max(b.c.sp,b.c.ic)-Math.max(a.c.sp,a.c.ic));
  const drawn=[];const L=(n,strong)=>{const w=ctx.measureText(n.c.b).width+6;const bx={x:n.x+7,y:n.y-6,w,h:12};if(!strong&&drawn.some(d=>bx.x<d.x+d.w&&bx.x+bx.w>d.x&&bx.y<d.y+d.h&&bx.y+bx.h>d.y))return;drawn.push(bx);ctx.fillStyle=strong?"#fff":"rgba(220,236,255,.85)";ctx.fillText(n.c.b,n.x+9,n.y);};
  lab.slice(0,16).forEach(n=>L(n,false));
  const sn=nodes.find(n=>n.c.s===sel);if(sn){const r=9+3*Math.sin(t/200);ctx.strokeStyle="#fff";ctx.lineWidth=1.4;ctx.beginPath();ctx.arc(sn.x,sn.y,r,0,7);ctx.stroke();ctx.strokeStyle="rgba(255,255,255,.35)";ctx.beginPath();ctx.moveTo(sn.x-20,sn.y);ctx.lineTo(sn.x-12,sn.y);ctx.moveTo(sn.x+12,sn.y);ctx.lineTo(sn.x+20,sn.y);ctx.moveTo(sn.x,sn.y-20);ctx.lineTo(sn.x,sn.y-12);ctx.moveTo(sn.x,sn.y+12);ctx.lineTo(sn.x,sn.y+20);ctx.stroke();L(sn,true);}
  if(hover)L(hover,true);
}
function hit(e){const r=cv.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;let b=null,bd=15*15;for(const n of nodes){const d=(n.x-x)**2+(n.y-y)**2;if(d<bd){bd=d;b=n;}}return{n:b,x,y};}
cv.onmousemove=e=>{const h=hit(e);hover=h.n;cv.style.cursor=h.n?"pointer":"default";const tp=$("dx-tip");
  if(h.n){const c=h.n.c;tp.hidden=false;tp.style.left=Math.min(W-170,h.x+14)+"px";tp.style.top=Math.max(4,h.y-10)+"px";tp.innerHTML='<b>'+esc(c.b)+'</b> '+fp(c.p)+' <em class="'+(c.c>=0?"up":"dn")+'">'+(c.c>=0?"+":"")+c.c.toFixed(2)+'%</em><br><span class="rd">spoof '+c.sp+'</span> · <span class="bl">iceberg '+c.ic+'</span>'+(c.bp!=null?' · buy '+c.bp+'%':"");}else tp.hidden=true;};
cv.onmouseleave=()=>{hover=null;$("dx-tip").hidden=true;};
cv.onclick=e=>{const h=hit(e);if(h.n)pick(h.n.c.s,true);};

/* ---------------- lifecycle ---------------- */
function show(){shown=true;size();if(!raf)raf=requestAnimationFrame(frame);loadU();loadC();clearInterval(pollU);clearInterval(pollC);pollU=setInterval(()=>{if(!document.hidden)loadU();},4000);pollC=setInterval(()=>{if(!document.hidden)loadC();},1500);}
function hide(){shown=false;clearInterval(pollU);clearInterval(pollC);pollU=pollC=0;}
addEventListener("resize",()=>{if(shown)size();});
if(window.ResizeObserver)new ResizeObserver(()=>{if(shown)size();}).observe(cv.parentNode);
window.NvxDX={show,hide,select:sym=>pick(sym,false)};
})();
