/* Drawer chart: candlesticks + volume, with an RSI(14) pane underneath (TradingView Lightweight Charts).
   Candles come from /api/klines (cached and rate-limited on the server) and refresh every 5s. */
(()=>{
const IVS=["1m","5m","15m","1h","4h","1d","1w"],IV_SEC={"1m":60,"5m":300,"15m":900,"1h":3600,"4h":14400,"1d":86400,"1w":604800};
const UP="#19c992",DOWN="#ff526c";
let symbol=null,interval="15m",manual=null,priceChart=null,rsiChart=null,cSeries=null,vSeries=null,mSeries=null,rSeries=null,timer=null,lastTime=0,token=0,syncing=false,volLen=20,cache=[];
try{manual=localStorage.getItem("nvx-chart-iv");if(!IVS.includes(manual))manual=null;volLen=Math.min(200,Math.max(2,Math.round(Number(localStorage.getItem("nvx-vol-ma")))||20));}catch{}

/* Wilder RSI over all candles; the first 14 points are whitespace so both panes share the same time index */
function rsiData(cs){const out=cs.map(c=>({time:c.time})),n=14;if(cs.length<=n)return out;let g=0,l=0;for(let i=1;i<=n;i++){const d=cs[i].close-cs[i-1].close;g+=Math.max(d,0);l+=Math.max(-d,0);}g/=n;l/=n;
  const val=()=>l===0?(g===0?50:100):100-100/(1+g/l);out[n].value=val();
  for(let i=n+1;i<cs.length;i++){const d=cs[i].close-cs[i-1].close;g=(g*13+Math.max(d,0))/14;l=(l*13+Math.max(-d,0))/14;out[i].value=val();}return out;}
/* simple moving average of volume (same maths the alert volume filter uses); first len-1 points are whitespace */
function smaData(cs,len){let sum=0;return cs.map((c,i)=>{sum+=c.volume;if(i>=len)sum-=cs[i-len].volume;return i>=len-1?{time:c.time,value:sum/len}:{time:c.time};});}
const kfmt=n=>n>=1e9?(n/1e9).toFixed(2)+"B":n>=1e6?(n/1e6).toFixed(2)+"M":n>=1e3?(n/1e3).toFixed(1)+"K":n.toFixed(0);
function legend(){const el=document.getElementById("vma-val");if(!el||!cache.length)return;const last=cache[cache.length-1],m=smaData(cache.slice(-volLen),volLen).pop();el.textContent="Vol "+kfmt(last.volume)+(m&&m.value?" · MA "+kfmt(m.value)+" ("+(last.volume/m.value).toFixed(2)+"×)":"");}
const local=t=>new Date(t*1000);
const precisionFor=p=>p>0?Math.max(2,Math.min(10,4-Math.floor(Math.log10(p)))):2;
/* chart colours follow the Day / Night theme */
const pal=()=>document.documentElement.getAttribute("data-theme")==="v2"?{bg:"#04090c",text:"#7fb4c0",grid:"#0a1a20",border:"#17353d",rsi:"#3df2ff",ma:"#ffb347"}:document.documentElement.getAttribute("data-theme")==="glass"?{bg:"#0a1220",text:"#a7b8d2",grid:"#16233b",border:"#28395a",rsi:"#9fc0ff",ma:"#ffc65a"}:document.documentElement.getAttribute("data-theme")==="light"?{bg:"#ffffff",text:"#586579",grid:"#e8edf4",border:"#d2dae6",rsi:"#2f62d6",ma:"#d08a00"}:{bg:"#0d1219",text:"#8d9aab",grid:"#161e29",border:"#232d3a",rsi:"#8fb2ff",ma:"#f5b83d"};
const baseOpts=(h)=>({autoSize:true,layout:{background:{type:"solid",color:pal().bg},textColor:pal().text,fontSize:11,attributionLogo:false},
  grid:{vertLines:{color:pal().grid},horzLines:{color:pal().grid}},crosshair:{mode:0},rightPriceScale:{borderColor:pal().border},
  localization:{timeFormatter:t=>local(t).toLocaleString([],{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit",hour12:false})},
  timeScale:{borderColor:pal().border,timeVisible:true,secondsVisible:false,rightOffset:4,tickMarkFormatter:(t,type)=>{const d=local(t);return type>=3?d.toLocaleTimeString([],{hour:"2-digit",minute:"2-digit",hour12:false}):type===2?d.toLocaleDateString([],{month:"short",day:"numeric"}):type===1?d.toLocaleDateString([],{month:"short"}):String(d.getFullYear());}}});

function retheme(){const p=pal();for(const c of[priceChart,rsiChart]){try{c&&c.applyOptions({layout:{background:{type:"solid",color:p.bg},textColor:p.text},grid:{vertLines:{color:p.grid},horzLines:{color:p.grid}},rightPriceScale:{borderColor:p.border},timeScale:{borderColor:p.border}});}catch{}}try{rSeries&&rSeries.applyOptions({color:p.rsi});mSeries&&mSeries.applyOptions({color:p.ma});}catch{}}
window.NvxChartTheme=retheme;
/* alert marks: a green circle on every candle an alert fired on, and a horizontal line at the FIRST alert's price running to the right */
let hits=[],hitsSym="",hitsAt=0,hLines=[];
function clearHLines(){for(const l of hLines){try{priceChart.removeSeries(l);}catch{}}hLines=[];}
async function loadHits(force){
  if(!force&&symbol===hitsSym&&Date.now()-hitsAt<20000)return;
  const sym=symbol;hitsAt=Date.now();
  try{const r=await fetch("/api/alerts/hits?symbol="+encodeURIComponent(sym),{cache:"no-store"});if(!r.ok)return;const d=await r.json();if(sym!==symbol)return;hits=d.hits||[];hitsSym=sym;drawHits();}catch{}
}
function drawHits(){
  if(!cSeries||!cache.length)return;
  const t0=cache[0].time,tN=cache.at(-1).time,GREEN="#19d68f";
  const hs=(hits||[]).filter(h=>h.p>0).sort((a,b)=>a.t-b.t);
  /* the candle a moment falls in = the last candle that opened at or before it (works for any interval) */
  const candleOf=ms=>{const s=ms/1000;if(s<t0||s>tN+(cache.length>1?cache[1].time-cache[0].time:3600))return null;let lo=0,hi=cache.length-1;while(lo<hi){const m=(lo+hi+1)>>1;if(cache[m].time<=s)lo=m;else hi=m-1;}return cache[lo].time;};
  try{
    if(!hs.length){cSeries.setMarkers([]);clearHLines();return;}
    const seen=new Set(),mk=[];
    const held=new Map();for(const h of hs){const s=candleOf(h.t);if(s==null)continue;held.set(s,(held.has(s)?held.get(s):true)&&!!h.held);}
    for(const[s,hd]of[...held].sort((a,b)=>a[0]-b[0])){seen.add(s);mk.push({time:s,position:"inBar",shape:"circle",color:hd?"#7f8ea3":GREEN,size:2});}
    cSeries.setMarkers(mk);
    /* one level line per 24 h (the first alert of each day-window), not one per re-alert; the newest 7 windows are drawn */
    clearHLines();const groups=[];
    for(const h of hs){const g=groups[groups.length-1];if(!g||h.t-g.t>=864e5)groups.push({t:h.t,p:h.p});}
    groups.slice(-7).forEach((g,i,a)=>{const from=candleOf(g.t)??t0,ln=priceChart.addLineSeries({color:GREEN,lineWidth:i===a.length-1?2:1,lineStyle:i===a.length-1?0:2,priceLineVisible:false,lastValueVisible:i===a.length-1,crosshairMarkerVisible:false,title:i===a.length-1?"alert":""});
      ln.setData(from<tN?[{time:from,value:g.p},{time:tN,value:g.p}]:[{time:tN,value:g.p}]);hLines.push(ln);});
  }catch{}
}
function destroy(){clearInterval(timer);timer=null;token++;for(const c of[priceChart,rsiChart]){try{c&&c.remove();}catch{}}priceChart=rsiChart=cSeries=vSeries=mSeries=rSeries=null;hLines=[];lastTime=0;cache=[];hits=[];hitsSym="";}
function build(box){
  box.innerHTML='<div class="chart-bar"><b id="chart-title"></b><button type="button" class="iv" id="chart-full" title="Open this coin in the full Chart tab" style="margin-left:6px">↗ Full chart</button><span class="vma"><i></i><label>Vol MA <input id="vma-len" type="number" inputmode="numeric" min="2" max="200" value="'+volLen+'"></label><span id="vma-val"></span></span><span class="ivs">'+IVS.map(v=>'<button class="iv" data-iv="'+v+'">'+v+"</button>").join("")+'</span></div><div class="chart-wrap"><div id="chart-price"></div><div id="chart-rsi"></div><div class="chart-msg" id="chart-msg">Loading chart…</div></div>';
  const pe=box.querySelector("#chart-price"),re=box.querySelector("#chart-rsi"),L=window.LightweightCharts;
  priceChart=L.createChart(pe,{...baseOpts(),timeScale:{...baseOpts().timeScale,visible:false}});
  cSeries=priceChart.addCandlestickSeries({upColor:UP,downColor:DOWN,borderUpColor:UP,borderDownColor:DOWN,wickUpColor:UP,wickDownColor:DOWN,priceLineColor:"#7f8da1"});
  vSeries=priceChart.addHistogramSeries({priceFormat:{type:"volume"},priceScaleId:"vol"});mSeries=priceChart.addLineSeries({color:pal().ma,lineWidth:2,priceScaleId:"vol",priceLineVisible:false,lastValueVisible:false,crosshairMarkerVisible:false,priceFormat:{type:"volume"}});priceChart.priceScale("vol").applyOptions({scaleMargins:{top:.82,bottom:0}});
  rsiChart=L.createChart(re,{...baseOpts(),rightPriceScale:{borderColor:pal().border,scaleMargins:{top:.08,bottom:.08}}});
  rSeries=rsiChart.addLineSeries({color:pal().rsi,lineWidth:2,priceLineVisible:false,lastValueVisible:true,autoscaleInfoProvider:()=>({priceRange:{minValue:0,maxValue:100}})});
  for(const[p,c,s]of[[70,"#ff4568",2],[50,"#5b6778",3],[30,"#25c4b7",2]])rSeries.createPriceLine({price:p,color:c,lineWidth:1,lineStyle:s,axisLabelVisible:p!==50,title:""});
  /* keep both panes scrolled/zoomed together */
  const link=(a,b)=>a.timeScale().subscribeVisibleLogicalRangeChange(r=>{if(syncing||!r)return;syncing=true;try{b.timeScale().setVisibleLogicalRange(r);}catch{}syncing=false;});
  link(priceChart,rsiChart);link(rsiChart,priceChart);
  const vin=box.querySelector("#vma-len");vin.onchange=()=>{volLen=Math.min(200,Math.max(2,Math.round(Number(vin.value))||20));vin.value=volLen;try{localStorage.setItem("nvx-vol-ma",String(volLen));}catch{}if(mSeries&&cache.length){mSeries.setData(smaData(cache,volLen));legend();}};
  box.querySelectorAll(".iv").forEach(b=>b.onclick=()=>{manual=b.dataset.iv;try{localStorage.setItem("nvx-chart-iv",manual);}catch{}interval=manual;mark();load(true);});
  const fb=box.querySelector("#chart-full");if(fb){fb.classList.remove("iv");fb.onclick=()=>{if(window.NvxTV)NvxTV.open(symbol,interval);};}
  mark();
}
function mark(){document.querySelectorAll("#chart-box .iv").forEach(b=>b.classList.toggle("on",b.dataset.iv===interval));const t=document.getElementById("chart-title");if(t)t.textContent=(symbol||"").replace(/USDT$/,"")+"/USDT · "+interval.toUpperCase();}
function msg(text){const m=document.getElementById("chart-msg");if(m){m.textContent=text||"";m.style.display=text?"flex":"none";}}

async function load(full){
  const my=++token,sym=symbol,iv=interval;if(!priceChart)return;
  try{
    const r=await fetch("/api/klines?symbol="+encodeURIComponent(sym)+"&interval="+iv+"&limit=300"),d=await r.json();
    if(my!==token||!priceChart)return;
    if(!r.ok)throw Error(d.error||"Chart data unavailable");
    const cs=d.candles.map(x=>({time:x[0]/1000,open:x[1],high:x[2],low:x[3],close:x[4],volume:x[5]})),vol=c=>({time:c.time,value:c.volume,color:c.close>=c.open?"#19c99244":"#ff526c44"});
    if(!cs.length)throw Error("No candles returned for this pair");
    const rs=rsiData(cs),ma=smaData(cs,volLen);cache=cs;
    if(full||!lastTime){const pr=precisionFor(cs.at(-1).close);cSeries.applyOptions({priceFormat:{type:"price",precision:pr,minMove:1/10**pr}});cSeries.setData(cs);vSeries.setData(cs.map(vol));mSeries.setData(ma);rSeries.setData(rs);priceChart.timeScale().fitContent();rsiChart.timeScale().fitContent();priceChart.timeScale().scrollToPosition(4,false);}
    else cs.forEach((c,i)=>{if(c.time>=lastTime){cSeries.update(c);vSeries.update(vol(c));mSeries.update(ma[i]);rSeries.update(rs[i]);}});
    lastTime=cs.at(-1).time;msg("");legend();loadHits(full);drawHits();
  }catch(e){if(my===token)msg(e.message);}
}

window.NvxChart={
  show(sym,iv){const box=document.getElementById("chart-box");if(!box)return;destroy();symbol=sym;interval=iv;
    if(!window.LightweightCharts){box.innerHTML='<p class="muted">The chart library could not be loaded.</p>';return;}
    build(box);load(true);timer=setInterval(()=>{if(!document.hidden)load(false);},5000);},
  hide(){destroy();symbol=null;},
  preferred(){return manual;},
  clearPreferred(){manual=null;try{localStorage.removeItem("nvx-chart-iv");}catch{}}
};
})();
