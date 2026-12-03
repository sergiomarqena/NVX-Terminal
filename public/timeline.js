/* Refresh timeline: when each data source last refreshed / refreshes next, and which coins were added to or
   delisted from the MEXC USDT list. Drives the status chip above the chart and the "Refresh timeline" window. */
(()=>{
const $=id=>document.getElementById(id);
const esc=s=>String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
let T=null,off=0;                                    // last /api/timeline reply and (browser clock - server clock)
const nowS=()=>Date.now()-off;
const mmss=ms=>{ms=Math.max(0,Math.round(ms/1000));const m=Math.floor(ms/60),s=ms%60;return m>=60?Math.floor(m/60)+"h "+(m%60)+"m":m+":"+String(s).padStart(2,"0");};
const ago=ms=>{ms=Math.max(0,ms);const s=Math.floor(ms/1000);return s<5?"just now":s<60?s+"s ago":s<3600?Math.floor(s/60)+"m "+(s%60)+"s ago":s<86400?Math.floor(s/3600)+"h "+Math.floor(s%3600/60)+"m ago":Math.floor(s/86400)+"d ago";};
const clock=t=>new Date(t).toLocaleString([],{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit",second:"2-digit"});
const DAY=864e5;

function recent(){return T?T.events.filter(e=>nowS()-e.at<DAY):[];}
function syncFresh(){const set=new Set(recent().filter(e=>e.type==="added").map(e=>e.symbol));const same=window.freshSymbols&&set.size===freshSymbols.size&&[...set].every(x=>freshSymbols.has(x));window.freshSymbols=set;if(!same&&window.schedulePlot)schedulePlot();}

function chip(){
  const el=$("tl-text");if(!el)return;
  if(!T){el.textContent="Coin list · loading…";return;}
  const u=T.universe,r=recent(),add=r.filter(e=>e.type==="added").length,rem=r.filter(e=>e.type==="removed").length;
  const next=u.at?u.at+u.everyMs-nowS():null;
  el.innerHTML='<b>'+u.coins.toLocaleString()+' coins</b><span class="tl-x"> · list updated '+(u.at?ago(nowS()-u.at):"…")+'</span><span class="tl-x"> · next '+(next==null?"…":next>0?"in "+mmss(next):"now")+'</span> · <span class="tl-add">+'+add+'</span> / <span class="tl-rem">−'+rem+'</span><span class="tl-x"> in 24h</span>';
}

function row(name,sub,at,every,extra){
  return '<div class="tl-row"><div><b>'+name+'</b><small>'+sub+'</small></div><div class="tl-when"><span'+(at?' data-ago="'+at+'"':"")+'>'+(at?ago(nowS()-at):"waiting…")+'</span><small'+(!extra&&at?' data-next="'+(at+every)+'"':"")+'>'+(extra||(at?"":""))+'</small></div></div>';
}
function modal(){
  const root=$("tl-root");if(!root||!T)return;
  const u=T.universe,m=T.mcap;
  const mcapSub=(m.source?m.source+" · "+m.matched+" of "+u.coins+" coins matched":"not loaded yet")+(m.error?" · "+esc(m.error):"");
  let h='<div class="tl-sources">'+
    row("Coin list","Listings &amp; delistings · "+u.listed.toLocaleString()+" USDT pairs",u.at,u.everyMs)+
    row("Prices, volume &amp; live RSI","Ticker feed",T.tickers.at,T.tickers.everyMs)+
    row("Open interest","MEXC futures · "+T.oi.matched+" coins",T.oi.at,T.oi.everyMs)+
    row("Market cap",mcapSub,m.updatedAt,m.everyMs,m.updatedAt?null:"first load…")+
    row("RSI history",esc(T.rsi.status||""),T.tickers.at,T.tickers.everyMs,T.rsi.percent+"% loaded")+
  '</div><h3>Coins added / delisted</h3>';
  if(!T.events.length)h+='<p class="muted">No listing changes seen yet. This list fills in the moment MEXC adds or removes a USDT pair (checked every '+mmss(u.everyMs)+'). Tracking since '+clock(T.since)+'.</p>';
  else{
    h+='<div class="tl-events">'+T.events.map(e=>{const live=typeof coins!=="undefined"&&coins.has(e.symbol);return '<div class="tl-ev '+e.type+'" '+(live?'data-symbol="'+esc(e.symbol)+'"':"")+'><i>'+(e.type==="added"?"＋":"−")+'</i><b>'+esc(e.base)+'</b><span>'+(e.type==="added"?"added to the list":"delisted / removed")+'</span><small><span data-ago="'+e.at+'">'+ago(nowS()-e.at)+"</span> · "+clock(e.at)+'</small></div>';}).join("")+'</div><p class="muted tl-foot">Tracking since '+clock(T.since)+' — changes made while the server was offline are not shown. Yellow-ringed dots on the chart were added in the last 24 hours.</p>';
  }
  root.innerHTML=h;
  root.querySelectorAll("[data-symbol]").forEach(n=>n.onclick=()=>{$("tl-modal").classList.remove("open");if(window.openDetail)openDetail(n.dataset.symbol);});
}

async function load(){
  try{const r=await fetch("/api/timeline",{cache:"no-store"});if(!r.ok)return;T=await r.json();off=Date.now()-T.now;syncFresh();chip();if($("tl-modal").classList.contains("open"))modal();}catch{}
}
const open=()=>{$("tl-modal").classList.add("open");modal();load();};
const close=()=>$("tl-modal").classList.remove("open");
$("tl-chip").onclick=open;$("close-tl").onclick=close;$("tl-modal").onclick=e=>{if(e.target.id==="tl-modal")close();};
addEventListener("keydown",e=>{if(e.key==="Escape")close();});

window.NvxTL={
  load,
  onListing(events){
    load();
    const gone=events.filter(e=>e.type==="removed");
    if(gone.length&&window.NvxSound)NvxSound.toast('<b>⚠ Delisted from MEXC</b><span>'+gone.slice(0,4).map(e=>esc(e.base)).join(", ")+(gone.length>4?" +"+(gone.length-4)+" more":"")+" — removed from the screener</span>",open,20000);
  }
};
load();setInterval(load,20000);
/* once a second only the clock texts change — the lists are not rebuilt, so clicks and scrolling are never interrupted */
setInterval(()=>{chip();const root=$("tl-root");if(!$("tl-modal").classList.contains("open"))return;
  root.querySelectorAll("[data-ago]").forEach(n=>{n.textContent=ago(nowS()-Number(n.dataset.ago));});
  root.querySelectorAll("[data-next]").forEach(n=>{const d=Number(n.dataset.next)-nowS();n.textContent=d>0?"next in "+mmss(d):"due now";});},1000);
})();
