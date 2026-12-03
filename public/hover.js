/* Hover card: point at a dot on the heatmap (mouse) and a small card shows price, change of the running candle,
   market cap, open interest, RSI change and the RSI of every timeframe. The two "change" lines come from
   /api/coin/:symbol/extra and are fetched only while you hover (cached for a few seconds). */
(()=>{
const card=document.getElementById("hover-card");if(!card)return;
const TFS=typeof TF!=="undefined"?TF:["1m","5m","15m","1h","4h","12h","1d","2d","3d","1w"];
const esc=s=>String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const lab=tf=>tf.endsWith("m")?tf:tf.toUpperCase();
const pct=v=>v==null?"—":(v>=0?"+":"")+v.toFixed(2)+"%";
const sgn=v=>v==null?"":v>=0?" pos":" neg";
const zoneOf=v=>v==null?"none":v>=70?"overbought":v>=60?"strong":v<=30?"oversold":v<=40?"weak":"neutral";
const cache=new Map();let cur=null,timer=0,seq=0,mx=0,my=0;

function html(c,tf){
  const ex=(cache.get(c.symbol+"|"+tf)||{}).d||null,rsi=c.rsis&&c.rsis[tf],L=lab(tf);
  const chips=TFS.map(t=>{const v=c.rsis&&c.rsis[t];return '<span class="hc-chip z-'+zoneOf(v)+(t===tf?" cur":"")+'"><small>'+lab(t)+'</small><b>'+(v==null?"—":Math.round(v))+'</b></span>';}).join("");
  const rc=ex&&ex.rsiChange;
  return '<div class="hc-head"><div><b>'+esc(c.base)+'</b>'+(c.name?' <span class="hc-name">'+esc(c.name)+'</span>':"")+'</div><div class="hc-rsi z-'+zoneOf(rsi)+'">'+(rsi==null?"—":rsi.toFixed(1))+'</div></div>'+
    '<div class="hc-rows">'+
    '<div><span>Price</span><b>$'+(typeof money==="function"?money(c.price):c.price)+'</b></div>'+
    '<div><span>Price Change · '+L+'</span><b class="'+sgn(ex&&ex.priceChange).trim()+'">'+(ex?pct(ex.priceChange):"…")+'</b></div>'+
    '<div><span>Market Cap</span><b>'+(c.mcap?"$"+fmt(c.mcap):"—")+'</b></div>'+
    '<div><span>Open Interest</span><b>'+(c.openInterest?"$"+fmt(c.openInterest):"—")+'</b></div>'+
    '<div><span>RSI change · '+L+'</span><b class="'+sgn(rc).trim()+'">'+(ex?(rc==null?"—":(rc>=0?"+":"")+rc.toFixed(1)):"…")+'</b></div></div>'+
    '<div class="hc-chips">'+chips+'</div>'+
    (window.NvxGolden&&NvxGolden.has(c.symbol)?'<div class="hc-gold">✦ In your Golden Watchlist</div>':"");
}
function place(){
  const w=card.offsetWidth,h=card.offsetHeight,vw=innerWidth,vh=innerHeight;
  let x=mx+18,y=my+18;if(x+w>vw-8)x=mx-w-18;if(y+h>vh-8)y=vh-h-8;if(x<8)x=8;if(y<8)y=8;
  card.style.left=x+"px";card.style.top=y+"px";
}
function paint(){if(!cur)return;card.innerHTML=html(cur.c,cur.tf);card.hidden=false;place();}
function fetchExtra(){
  if(!cur)return;const{c,tf}=cur,key=c.symbol+"|"+tf,hit=cache.get(key);
  if(hit&&Date.now()-hit.at<15000)return;
  const tok=++seq;
  fetch("/api/coin/"+encodeURIComponent(c.symbol)+"/extra?tf="+encodeURIComponent(tf),{cache:"no-store"}).then(r=>r.ok?r.json():null).then(d=>{
    if(!d)return;cache.set(key,{d,at:Date.now()});if(cache.size>200)cache.delete(cache.keys().next().value);
    if(cur&&cur.c.symbol===c.symbol&&cur.tf===tf&&tok<=seq)paint();}).catch(()=>{});
}
window.NvxHover={
  show(c,x,y,tf){
    mx=x;my=y;
    const same=cur&&cur.c.symbol===c.symbol&&cur.tf===tf;
    cur={c,tf};
    if(!same){paint();clearTimeout(timer);timer=setTimeout(fetchExtra,90);}else place();
  },
  hide(){cur=null;clearTimeout(timer);card.hidden=true;}
};
addEventListener("blur",()=>NvxHover.hide());
document.addEventListener("keydown",e=>{if(e.key==="Escape")NvxHover.hide();});
})();
