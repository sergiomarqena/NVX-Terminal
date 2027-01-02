/* Chart tab: a full-size TradingView-style chart (TradingView Lightweight Charts) with a customisable theme.
   - any coin (search or watchlist), 1m–1w, candles / hollow / Heikin Ashi / bars / line / area
   - volume + volume MA, RSI pane (resizable), your alert marks (green sent, grey held back) and first-alert line
   - drawing tools (tvdraw.js): line, trend, Fib retracement / extension, box, long / short forecast, glow (saved per coin in this browser)
   - theme: presets + every colour editable, saved on this device; export / import as text
   Candles come from /api/klines (shared server cache); nothing here is sent anywhere. */
(()=>{
const $=id=>document.getElementById(id);
const esc=s=>String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const IVS=["1m","5m","15m","1h","4h","1d","1w"],IVSEC={"1m":60,"5m":300,"15m":900,"1h":3600,"4h":14400,"1d":86400,"1w":604800};
const TYPES=[["candles","Candles"],["hollow","Hollow candles"],["ha","Heikin Ashi"],["bars","Bars (OHLC)"],["line","Line"],["area","Area"]];
const PRESETS={
  night:{name:"Night",bg:"#0a0e14",grid:"#151c27",text:"#9fb0c7",up:"#19c992",down:"#ff526c",cross:"#7f8da1",ma:"#ffc65a",rsi:"#9fc0ff",border:"#243040"},
  tvdark:{name:"TradingView Dark",bg:"#131722",grid:"#1e222d",text:"#b2b5be",up:"#26a69a",down:"#ef5350",cross:"#758696",ma:"#ff9800",rsi:"#7e57c2",border:"#2a2e39"},
  tvlight:{name:"TradingView Light",bg:"#ffffff",grid:"#f0f3fa",text:"#434651",up:"#089981",down:"#f23645",cross:"#9598a1",ma:"#ff6d00",rsi:"#7e57c2",border:"#e0e3eb"},
  midnight:{name:"Midnight blue",bg:"#070b1a",grid:"#10173a",text:"#8aa0d6",up:"#3ddc97",down:"#ff5d7a",cross:"#5b6fb8",ma:"#ffd166",rsi:"#8ab4ff",border:"#1c2757"},
  terminal:{name:"Terminal green",bg:"#000000",grid:"#0a1f12",text:"#39d98a",up:"#00ff88",down:"#ff3355",cross:"#1f8f5a",ma:"#e6ff4d",rsi:"#00e0ff",border:"#0f3a22"},
  mono:{name:"Mono",bg:"#101010",grid:"#1c1c1c",text:"#bdbdbd",up:"#f2f2f2",down:"#6e6e6e",cross:"#8a8a8a",ma:"#ffffff",rsi:"#d0d0d0",border:"#2a2a2a"},
  neon:{name:"Full black · glow",bg:"#000000",grid:"#080c0a",text:"#7fd9b5",up:"#00ffa3",down:"#ff2d6f",cross:"#3a6f5a",ma:"#ffe14d",rsi:"#00d9ff",border:"#0d1a14",glow:true},
  ice:{name:"❄ Snow & Ice",bg:"#071a2b",bg2:"#02070d",grid:"#12304a",text:"#b5dcf5",up:"#d2f6ff",down:"#2f78ff",cross:"#7fd3ff",ma:"#9fe8ff",rsi:"#bfefff",border:"#1c4466",glow:true,ice:true},
  gold:{name:"Gold on black",bg:"#0b0905",grid:"#1c1708",text:"#c8b27a",up:"#ffd75e",down:"#c2412d",cross:"#8a7020",ma:"#ffffff",rsi:"#ffd75e",border:"#2e2610"}
};
const SITE={v2:{...PRESETS.night,name:"Site",bg:"#03080b",grid:"#0a181e",text:"#7fb4c0",up:"#2df5a1",down:"#ff4d6d",cross:"#3df2ff",ma:"#ffb347",rsi:"#3df2ff",border:"#17353d"},dark:PRESETS.night,glass:{...PRESETS.night,name:"Site",bg:"#0a1220",grid:"#16233b",text:"#a7b8d2",border:"#28395a"},light:{...PRESETS.tvlight,name:"Site"}};
const COLKEYS=[["bg","Background"],["grid","Grid"],["text","Text"],["up","Up candle"],["down","Down candle"],["cross","Crosshair"],["ma","Volume MA"],["rsi","RSI line"]];
const DEF={sym:"BTCUSDT",iv:"15m",type:"candles",preset:"night",over:{},gridV:true,gridH:true,wm:true,fs:11,volOn:true,volOp:30,maOn:true,maLen:20,rsiOn:true,rsiLen:14,rsiHi:70,rsiLo:30,rsiH:150,marks:true,scale:0,magnet:false,utc:false,wl:true,wlTab:"gold",draw:{},dcol:"#ffd75e",dglow:false,vpOn:false,vpRows:48,vpW:24,vpVA:70,vpSide:"left",vpDelta:false,tpoOn:false,sesOn:false,volMode:"vol",nxOb:false,nxZ:true,nxS:true,nxG:true};
let P={...DEF};
try{const s=JSON.parse(localStorage.getItem("nvx-tv")||"null");if(s&&typeof s==="object")P={...DEF,...s,over:{...(s.over||{})},draw:{...(s.draw||{})}};}catch{}
if(P.type==="vflow")P.type="candles";   /* the Volume Flow type was removed */
const save=()=>{try{localStorage.setItem("nvx-tv",JSON.stringify(P));}catch{}};
/* "hide all": the eye buttons switch indicators / drawings off for a clean chart without touching any setting (not saved) */
const HIDE={ind:false,draw:false};
/* the profile columns sit on the right edge: leave that much empty room after the newest candle so they never cover it */
function panelOffset(){
  if(!P.pnOn||HIDE.ind)return 6;const pe=$("tv-price-c"),w=Math.max(300,(pe?pe.clientWidth:innerWidth)-64),pct=Math.min(50,Math.max(10,P.pnW||24)),pw=Math.min(w*.6,Math.max(90,w*pct/100));
  let bs=innerWidth<700?6:8;try{bs=priceChart.timeScale().options().barSpacing||bs;}catch{}
  return 6+Math.ceil(pw/Math.max(2,bs));}
function applyOffset(){try{for(const ch of[priceChart,rsiChart])ch&&ch.timeScale().applyOptions({rightOffset:panelOffset()});}catch{}}
const vOn=()=>P.volOn&&!HIDE.ind,rOn=()=>P.rsiOn&&!HIDE.ind,mkOn=()=>P.marks&&!HIDE.ind,nxOn=()=>P.nxOb&&!HIDE.ind;
const siteKey=()=>{const t=document.documentElement.getAttribute("data-theme");return t==="glass"||t==="light"||t==="v2"?t:"dark";};
const colors=()=>({...(P.preset==="site"||(P.preset==="night"&&siteKey()==="v2")?SITE[siteKey()]:PRESETS[P.preset]||PRESETS.night),...P.over});
const rgba=(hex,a)=>{const m=/^#?([0-9a-f]{6})$/i.exec(hex||"");if(!m)return hex;const n=parseInt(m[1],16);return"rgba("+(n>>16)+","+(n>>8&255)+","+(n&255)+","+a+")";};
const kfmt=n=>n>=1e9?(n/1e9).toFixed(2)+"B":n>=1e6?(n/1e6).toFixed(2)+"M":n>=1e3?(n/1e3).toFixed(1)+"K":n.toFixed(0);
const precisionFor=p=>p>0?Math.max(2,Math.min(10,4-Math.floor(Math.log10(p)))):2;
const fmtP=v=>v==null||!isFinite(v)?"—":v.toFixed(precisionFor(Math.abs(v)||1));

let root=null,priceChart=null,rsiChart=null,main=null,vSeries=null,mSeries=null,rSeries=null,hLines=[],timer=null,tick=null,token=0,syncing=false;
let xs=false,rsiMap=new Map(),cache=[],byTime=new Map(),lastTime=0,hits=[],hitsSym="",hitsAt=0,tool=null,pending=null,drawRefs=[],snap=[],goldSyms=[],snapAt=0,isOpen=false,wlQ="";

/* ---------- indicators ---------- */
function rsiData(cs,n){const out=cs.map(c=>({time:c.time}));if(cs.length<=n)return out;let g=0,l=0;for(let i=1;i<=n;i++){const d=cs[i].close-cs[i-1].close;g+=Math.max(d,0);l+=Math.max(-d,0);}g/=n;l/=n;
  const val=()=>l===0?(g===0?50:100):100-100/(1+g/l);out[n].value=val();
  for(let i=n+1;i<cs.length;i++){const d=cs[i].close-cs[i-1].close;g=(g*(n-1)+Math.max(d,0))/n;l=(l*(n-1)+Math.max(-d,0))/n;out[i].value=val();}return out;}
/* estimated buy - sell volume of a candle, from where it closed inside its range (the exchange candles carry no trade split) */
const dlt=x=>{const r=x.high-x.low;return r>0?x.volume*(((x.close-x.low)-(x.high-x.close))/r):0;};
const vOf=c=>P.volMode==="delta"?dlt(c):c.volume;
function smaVol(cs,len){let sum=0;return cs.map((c,i)=>{sum+=vOf(c);if(i>=len)sum-=vOf(cs[i-len]);return i>=len-1?{time:c.time,value:sum/len}:{time:c.time};});}
function haData(cs){let po=0,pc=0;return cs.map((c,i)=>{const cl=(c.open+c.high+c.low+c.close)/4,op=i?(po+pc)/2:(c.open+c.close)/2;po=op;pc=cl;return{time:c.time,open:op,high:Math.max(c.high,op,cl),low:Math.min(c.low,op,cl),close:cl};});}
const mainData=cs=>P.type==="ha"?haData(cs):P.type==="line"||P.type==="area"?cs.map(c=>({time:c.time,value:c.close})):cs.map(c=>({time:c.time,open:c.open,high:c.high,low:c.low,close:c.close}));
const volData=cs=>{const c=colors(),a=(P.volOp/100).toFixed(2);if(P.volMode==="delta")return cs.map(x=>{const d=dlt(x);return{time:x.time,value:d,color:rgba(d>=0?c.up:c.down,a)};});return cs.map(x=>({time:x.time,value:x.volume,color:rgba(x.close>=x.open?c.up:c.down,a)}));};

/* ---------- chart construction ---------- */
const fmtTime=t=>new Date(t*1000).toLocaleString([],{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit",hour12:false,...(P.utc?{timeZone:"UTC"}:{})})+(P.utc?" UTC":"");
function baseOpts(){const c=colors();return{autoSize:true,layout:{background:c.ice?{type:"gradient",topColor:c.bg,bottomColor:c.bg2}:{type:"solid",color:c.bg},textColor:c.text,fontSize:P.fs,attributionLogo:false,fontFamily:"Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif"},
  grid:{vertLines:{color:c.grid,visible:P.gridV},horzLines:{color:c.grid,visible:P.gridH}},
  crosshair:{mode:P.magnet?1:0,vertLine:{color:c.cross,labelBackgroundColor:c.cross},horzLine:{color:c.cross,labelBackgroundColor:c.cross}},
  rightPriceScale:{borderColor:c.border},localization:{timeFormatter:fmtTime},
  timeScale:{borderColor:c.border,timeVisible:true,secondsVisible:false,rightOffset:panelOffset(),barSpacing:innerWidth<700?6:8,tickMarkFormatter:(t,type)=>{const d=new Date(t*1000),o=P.utc?{timeZone:"UTC"}:{};
    return type>=3?d.toLocaleTimeString([],{hour:"2-digit",minute:"2-digit",hour12:false,...o}):type===2?d.toLocaleDateString([],{day:"numeric",month:"short",...o}):type===1?d.toLocaleDateString([],{month:"short",...o}):String(d.getUTCFullYear());}}};}
function mkMain(){
  shown=null;gl++;   /* a new series type must not glide from the old type's values */
  const c=colors(),L=priceChart;if(main){try{L.removeSeries(main);}catch{}main=null;}
  const pf=cache.length?precisionFor(cache.at(-1).close):2,fmt={priceFormat:{type:"price",precision:pf,minMove:1/10**pf},priceLineColor:c.cross};
  if(P.type==="line")main=L.addLineSeries({...fmt,color:c.up,lineWidth:2});
  else if(P.type==="area")main=L.addAreaSeries({...fmt,lineColor:c.up,topColor:rgba(c.up,.35),bottomColor:rgba(c.up,.02),lineWidth:2});
  else if(P.type==="bars")main=L.addBarSeries({...fmt,upColor:c.up,downColor:c.down});
  else if(c.ice)main=L.addCandlestickSeries({...fmt,upColor:rgba(c.up,.3),downColor:rgba(c.down,.55),borderUpColor:"#f0fcff",borderDownColor:"#7fb2ff",wickUpColor:"#e4faff",wickDownColor:"#6aa6ff"});   /* frozen: glassy bodies, bright icy edges */
  else main=L.addCandlestickSeries({...fmt,upColor:P.type==="hollow"?"rgba(0,0,0,0)":c.up,downColor:c.down,borderUpColor:c.up,borderDownColor:c.down,wickUpColor:c.up,wickDownColor:c.down});
}
function margins(){priceChart.priceScale("right").applyOptions({scaleMargins:{top:.08,bottom:vOn()?.24:.06},mode:P.scale});priceChart.priceScale("vol").applyOptions({scaleMargins:{top:.8,bottom:0},visible:false});}
const scb=()=>{const b=$("tv-body");if(b)b.style.setProperty("--scb",(rOn()?P.rsiH+15:36)+"px");};
function buildCharts(){
  destroyCharts();const L=window.LightweightCharts,c=colors();if(!L){msg("The chart library could not be loaded.");return;}
  const pe=$("tv-price-c"),re=$("tv-rsi-c");
  priceChart=L.createChart(pe,{...baseOpts(),timeScale:{...baseOpts().timeScale,visible:!rOn()},watermark:{visible:P.wm,fontSize:46,horzAlign:"center",vertAlign:"center",color:rgba(c.text,.07),text:P.sym.replace(/USDT$/,"")+" · "+P.iv}});
  mkMain();
  vSeries=priceChart.addHistogramSeries({priceFormat:{type:"volume"},priceScaleId:"vol",visible:vOn(),lastValueVisible:false,priceLineVisible:false});
  mSeries=priceChart.addLineSeries({color:c.ma,lineWidth:2,priceScaleId:"vol",priceLineVisible:false,lastValueVisible:false,crosshairMarkerVisible:false,visible:vOn()&&P.maOn});
  margins();
  scb();re.style.display=rOn()?"block":"none";$("tv-split").style.display=rOn()?"block":"none";re.style.height=P.rsiH+"px";
  if(rOn()){
    rsiChart=L.createChart(re,{...baseOpts(),rightPriceScale:{borderColor:c.border,scaleMargins:{top:.08,bottom:.08}}});
    rSeries=rsiChart.addLineSeries({color:c.rsi,lineWidth:2,priceLineVisible:false,lastValueVisible:true,autoscaleInfoProvider:()=>({priceRange:{minValue:0,maxValue:100}})});
    for(const[p,col,s]of[[P.rsiHi,"#ff4568",2],[50,rgba(c.text,.45),3],[P.rsiLo,"#25c4b7",2]])rSeries.createPriceLine({price:p,color:col,lineWidth:1,lineStyle:s,axisLabelVisible:p!==50,title:""});
    const link=(a,b)=>a.timeScale().subscribeVisibleLogicalRangeChange(r=>{if(syncing||!r)return;syncing=true;try{b.timeScale().setVisibleLogicalRange(r);}catch{}syncing=false;});
    link(priceChart,rsiChart);link(rsiChart,priceChart);
    priceChart.timeScale().subscribeVisibleLogicalRangeChange(r=>{if(r&&r.from<25)loadOlder();});
    rsiChart.subscribeCrosshairMove(p=>{if(xs)return;xs=true;try{if(p&&p.time){const c=byTime.get(p.time);if(c)priceChart.setCrosshairPosition(c.close,p.time,main);}else priceChart.clearCrosshairPosition();}catch{}xs=false;});
  }
  priceChart.subscribeCrosshairMove(p=>{legend(p&&p.time?p.time:null);if(xs||!rsiChart)return;xs=true;try{if(p&&p.time){const v=rsiMap.get(p.time);if(v!=null)rsiChart.setCrosshairPosition(v,p.time,rSeries);}else rsiChart.clearCrosshairPosition();}catch{}xs=false;});
  priceChart.subscribeClick(onClick);
}
/* smooth candles: the newest bar glides from what is shown to the new open / high / low / close (and volume) instead of jumping, and a fresh bar grows out of its open - like an exchange chart */
let shown=null,gl=0;
const lerp=(a,b,k)=>a+(b-a)*k,easeOut=k=>1-Math.pow(1-k,3);
function glide(tm,tv){
  const my=++gl,reduce=window.matchMedia&&matchMedia("(prefers-reduced-motion: reduce)").matches;
  const apply=(m,v)=>{try{main.update(m);vSeries.update(v);}catch{}};
  const same=shown&&shown.m.time===tm.time;
  if(reduce||document.hidden||!main||!vSeries){apply(tm,tv);shown={m:tm,v:tv};return;}
  const o=tm.open!==undefined?tm.open:tm.value;
  const from=same?shown:{m:tm.open!==undefined?{...tm,high:o,low:o,close:o}:{...tm,value:o},v:{...tv,value:0}};
  const t0=performance.now(),dur=LIVE.on()?380:1100;
  const step=now=>{
    if(my!==gl||!main)return;
    const k=easeOut(Math.min(1,(now-t0)/dur));
    const m=tm.open!==undefined?{...tm,high:lerp(from.m.high,tm.high,k),low:lerp(from.m.low,tm.low,k),close:lerp(from.m.close,tm.close,k)}:{...tm,value:lerp(from.m.value,tm.value,k)};
    const v={...tv,value:lerp(from.v.value||0,tv.value||0,k)};
    apply(m,v);shown={m,v};
    if(k<1)requestAnimationFrame(step);else shown={m:tm,v:tv};
  };
  requestAnimationFrame(step);
}
function clearHLines(){for(const l of hLines){try{priceChart.removeSeries(l);}catch{}}hLines=[];}
function destroyCharts(){if(window.NvxDW)NvxDW.detach();if(window.NvxST)NvxST.detach();if(window.NvxSnow)NvxSnow.detach();gl++;shown=null;for(const c of[priceChart,rsiChart]){try{c&&c.remove();}catch{}}priceChart=rsiChart=main=vSeries=mSeries=rSeries=null;hLines=[];drawRefs=[];lastTime=0;}

/* ---------- data ---------- */
function msg(t){const m=$("tv-msg");if(m){m.textContent=t||"";m.style.display=t?"flex":"none";}}
/* the host sometimes answers a request with a plain-text "upstream connect error" page instead of JSON: retry quietly instead of showing a parser error */
async function jget(url,tries=3){
  let last=null;
  for(let i=0;i<tries;i++){
    try{const r=await fetch(url,{signal:AbortSignal.timeout(10000)}),t=await r.text();let d=null;try{d=JSON.parse(t);}catch{}
      if(d&&(r.ok||r.status<500))return{r,d};last=Error(d&&d.error?d.error:"Connection hiccup");}
    catch(e){last=e;}
    await new Promise(z=>setTimeout(z,250*(i+1)));
  }
  const e=last||Error("Connection hiccup");e.soft=true;throw e;
}
let older=[],oldBusy=false,oldDone=false,oldKey="";
/* scrolling left past the first candle loads 500 older ones (until the exchange has no more) */
async function loadOlder(){
  if(oldBusy||oldDone||!priceChart||!base.length)return;oldBusy=true;const my=token,sym=P.sym,iv=P.iv,first=(older.length?older[0]:base[0]).time;
  try{const{r,d}=await jget("/api/klines?symbol="+encodeURIComponent(sym)+"&interval="+iv+"&limit=500&before="+Math.round(first*1000-1));
    if(my!==token||sym!==P.sym||iv!==P.iv||!priceChart)return;if(!r.ok)throw Error(d.error||"");
    const add=d.candles.map(x=>({time:x[0]/1000,open:x[1],high:x[2],low:x[3],close:x[4],volume:x[5]})).filter(c=>c.time<first);
    if(add.length<5){oldDone=true;return;}
    const vr=priceChart.timeScale().getVisibleLogicalRange();older=add.concat(older);if(older.length>6000)older=older.slice(-6000);
    const cs=older.concat(base);cache=cs;byTime=new Map(cs.map(c=>[c.time,c]));
    const md=mainData(cs),vd=volData(cs),ma=smaVol(cs,P.maLen),rs=rSeries?rsiData(cs,P.rsiLen):null;
    if(rs)rsiMap=new Map(rs.filter(x=>x.value!=null).map(x=>[x.time,x.value]));
    gl++;main.setData(md);vSeries.setData(vd);mSeries.setData(ma);if(rSeries)rSeries.setData(rs);shown={m:md[md.length-1],v:vd[vd.length-1]};
    if(vr)try{priceChart.timeScale().setVisibleLogicalRange({from:vr.from+add.length,to:vr.to+add.length});}catch{}
    drawMarks();renderDrawings();
  }catch(e){try{console.warn("older candles:",e.message);}catch{}}finally{oldBusy=false;}
}
let base=[];
async function load(full){
  const my=++token,sym=P.sym,iv=P.iv;if(!priceChart)return;if(full){older=[];oldDone=false;oldBusy=false;}
  try{
    /* a refresh only asks for the newest 40 candles and splices them in; opening a chart / switching coin asks for 500 */
    let inc=!full&&lastTime&&base.length>=100;
    let{r,d}=await jget("/api/klines?symbol="+encodeURIComponent(sym)+"&interval="+iv+"&limit="+(inc?40:500));
    if(my!==token||!priceChart)return;
    if(!r.ok)throw Error(d.error||"Chart data unavailable");
    let cs=d.candles.map(x=>({time:x[0]/1000,open:x[1],high:x[2],low:x[3],close:x[4],volume:x[5]}));
    if(!cs.length)throw Error("No candles returned for this pair");
    if(inc){if(cs[0].time>base.at(-1).time){({r,d}=await jget("/api/klines?symbol="+encodeURIComponent(sym)+"&interval="+iv+"&limit=500"));if(my!==token||!priceChart)return;if(!r.ok)throw Error(d.error||"Chart data unavailable");cs=d.candles.map(x=>({time:x[0]/1000,open:x[1],high:x[2],low:x[3],close:x[4],volume:x[5]}));}
      else cs=base.filter(c=>c.time<cs[0].time).concat(cs);}
    LIVE.keep(cs);
    base=cs;if(older.length){const f=cs[0].time;const o=older.filter(c=>c.time<f);if(o.length!==older.length)older=o;cs=older.concat(cs);}
    cache=cs;byTime=new Map(cs.map(c=>[c.time,c]));
    const md=mainData(cs),vd=volData(cs),ma=smaVol(cs,P.maLen),rs=rSeries?rsiData(cs,P.rsiLen):null;
    if(rs)rsiMap=new Map(rs.filter(x=>x.value!=null).map(x=>[x.time,x.value]));
    if(full||!lastTime){
      const pf=precisionFor(cs.at(-1).close);for(const s of[main])s.applyOptions({priceFormat:{type:"price",precision:pf,minMove:1/10**pf}});
      gl++;main.setData(md);vSeries.setData(vd);mSeries.setData(ma);if(rSeries)rSeries.setData(rs);shown={m:md[md.length-1],v:vd[vd.length-1]};
      const n=cs.length,span=innerWidth<700?70:130;priceChart.timeScale().setVisibleLogicalRange({from:Math.max(-2,n-span),to:n+6});
      renderDrawings();drawMarks();
    }else cs.forEach((c,i)=>{if(c.time>=lastTime){
      if(i===cs.length-1)glide(md[i],vd[i]);else{main.update(md[i]);vSeries.update(vd[i]);}
      mSeries.update(ma[i]);if(rSeries)rSeries.update(rs[i]);}});
    lastTime=cs.at(-1).time;msg("");legend(null);head();loadHits(full);if(nxOn())nxFx();LIVE.sub();
  }catch(e){if(my!==token)return;if(e.soft&&cache.length)return;msg(e.soft?"Reconnecting to the data feed…":e.message);}
}
function head(){const s=snap.find(x=>x.symbol===P.sym),p=$("tv-px"),c=$("tv-chg");if(!p)return;const last=cache.at(-1);p.textContent=last?fmtP(last.close):"—";
  if(s&&Number.isFinite(s.change24h)){c.textContent=(s.change24h>=0?"+":"")+s.change24h.toFixed(2)+"% 24h";c.className=s.change24h>=0?"up":"dn";}else{c.textContent="";}}
function legend(t){
  const el=$("tv-leg");if(!el||!cache.length)return;const c=(t&&byTime.get(t))||cache.at(-1),i=cache.indexOf(c),prev=i>0?cache[i-1].close:c.open,ch=(c.close-prev)/prev*100,col=c.close>=c.open?"up":"dn";
  const m=cache.length>=P.maLen?smaVol(cache.slice(Math.max(0,i-P.maLen+1),i+1),P.maLen).pop():null;
  el.innerHTML='<b>'+esc(P.sym.replace(/USDT$/,""))+'/USDT</b> · '+P.iv+' · MEXC<span class="'+col+'"> O <i>'+fmtP(c.open)+'</i> H <i>'+fmtP(c.high)+'</i> L <i>'+fmtP(c.low)+'</i> C <i>'+fmtP(c.close)+'</i> <i>'+(ch>=0?"+":"")+ch.toFixed(2)+'%</i></span>'+
    '<span class="v">'+(P.volMode==="delta"?' Δ vol <i>'+(dlt(c)>=0?"+":"−")+kfmt(Math.abs(dlt(c)))+'</i>':' Vol <i>'+kfmt(c.volume)+'</i>')+(m&&m.value&&vOn()&&P.maOn?' · MA <i>'+kfmt(m.value)+'</i>':'')+'</span><span class="cd" id="tv-cd"></span>';
  countdown();
}
function cdLabel(){
  glowFx();
  const pe=$("tv-price-c");if(!pe||!main||!priceChart||!cache.length||!lastTime)return;
  let el=$("tv-cdl");if(!el){el=document.createElement("div");el.id="tv-cdl";el.className="tv-cdl";pe.appendChild(el);}
  const last=cache.at(-1);let y=null;try{y=main.priceToCoordinate(last.close);}catch{}
  if(y==null||!isFinite(y)){el.style.display="none";return;}
  const left=Math.max(0,Math.floor(lastTime+IVSEC[P.iv]-Date.now()/1000)),h=Math.floor(left/3600),m=Math.floor(left%3600/60),sec=left%60,c=colors();
  el.textContent=(h?h+":"+String(m).padStart(2,"0"):m)+":"+String(sec).padStart(2,"0");
  let w=64;try{w=priceChart.priceScale("right").width()||64;}catch{}
  el.style.cssText="display:block;width:"+w+"px;top:"+Math.round(y+11)+"px;background:"+(last.close>=last.open?c.up:c.down);
}
function countdown(){cdLabel();const e=$("tv-cd");if(!e||!lastTime)return;const left=Math.max(0,lastTime+IVSEC[P.iv]-Date.now()/1000),h=Math.floor(left/3600),m=Math.floor(left%3600/60),s=Math.floor(left%60);e.textContent=" · next candle "+(h?h+":":"")+String(m).padStart(h?2:1,"0")+":"+String(s).padStart(2,"0");}

/* ---------- alert marks ---------- */
async function loadHits(force){
  if(!force&&P.sym===hitsSym&&Date.now()-hitsAt<20000)return;
  const sym=P.sym;hitsAt=Date.now();
  try{const r=await fetch("/api/alerts/hits?symbol="+encodeURIComponent(sym),{cache:"no-store"});if(!r.ok)return;const d=await r.json();if(sym!==P.sym)return;hits=d.hits||[];hitsSym=sym;drawMarks();}catch{}
}
function candleOf(ms){const s=ms/1000,t0=cache[0].time,tN=cache.at(-1).time,step=cache.length>1?cache[1].time-cache[0].time:3600;if(s<t0||s>tN+step)return null;let lo=0,hi=cache.length-1;while(lo<hi){const m=(lo+hi+1)>>1;if(cache[m].time<=s)lo=m;else hi=m-1;}return cache[lo].time;}
function drawMarks(){
  if(!main||!cache.length)return;
  try{
    const hs=mkOn()?(hits||[]).filter(h=>h.p>0).sort((a,b)=>a.t-b.t):[];
    if(!hs.length){main.setMarkers([]);clearHLines();return;}
    const held=new Map();for(const h of hs){const s=candleOf(h.t);if(s==null)continue;held.set(s,(held.has(s)?held.get(s):true)&&!!h.held);}
    main.setMarkers([...held].sort((a,b)=>a[0]-b[0]).map(([s,hd])=>({time:s,position:"inBar",shape:"circle",color:hd?"#7f8ea3":"#19d68f",size:2})));
    /* one level line per 24 h (the first alert of each day-window), not one per re-alert; the newest 7 windows are drawn */
    clearHLines();const tN=cache.at(-1).time,groups=[];
    for(const h of hs){const g=groups[groups.length-1];if(!g||h.t-g.t>=864e5)groups.push({t:h.t,p:h.p});}
    groups.slice(-7).forEach((g,i,a)=>{const from=candleOf(g.t)??cache[0].time,ln=priceChart.addLineSeries({color:"#19d68f",lineWidth:i===a.length-1?2:1,lineStyle:i===a.length-1?0:2,priceLineVisible:false,lastValueVisible:i===a.length-1,crosshairMarkerVisible:false,title:i===a.length-1?"alert":""});
      ln.setData(from<tN?[{time:from,value:g.p},{time:tN,value:g.p}]:[{time:tN,value:g.p}]);hLines.push(ln);});
  }catch{}
}

/* ---------- drawings (saved per coin) ---------- */
const mine=()=>P.draw[P.sym]||[];
const addDraw=d=>{(P.draw[P.sym]||(P.draw[P.sym]=[])).push(d);};
const snapT=t=>{if(!cache.length)return t;if(t<=cache[0].time)return cache[0].time;if(t>=cache.at(-1).time)return cache.at(-1).time;let lo=0,hi=cache.length-1;while(lo<hi){const m=(lo+hi+1)>>1;if(cache[m].time<=t)lo=m;else hi=m-1;}return cache[lo].time;};
function renderDrawings(){
  for(const r of drawRefs){try{r.kind==="h"?main.removePriceLine(r.ref):priceChart.removeSeries(r.ref);}catch{}}drawRefs=[];if(!main)return;
  if(window.NvxSnow)NvxSnow.sync();
  if(window.NvxST)NvxST.sync();
  if(window.NvxDW)NvxDW.sync();   /* every drawing is painted by tvdraw.js on its own canvas */
  const b=$("tv-dn");if(b)b.textContent=mine().length||"";
}
function setTool(t){if(window.NvxDW)NvxDW.setTool(t);}
function onClick(){}   /* clicks are handled by the drawing layer */


/* ---------- NEXTRA order-block layer: zones, sweeps, what the rules would have traded, and where the next signal could come from ---------- */
let nx=null,nxKey="",nxAt=0,nxBusy=false,nxErr="",nxRaf=0,nxDraw=0;
async function loadNx(force){
  if(!nxOn()||nxBusy)return;const key=P.sym+"|"+P.iv;
  if(!force&&key===nxKey&&Date.now()-nxAt<30000)return;
  nxBusy=true;const my=key;if(key!==nxKey)nxErr="";
  try{const{r,d}=await jget("/api/nextra/ob/chart?sym="+encodeURIComponent(P.sym)+"&tf="+encodeURIComponent(P.iv),2);
    if(my!==P.sym+"|"+P.iv)return;
    if(r.ok){nx=d;nxErr="";}else{nx=null;nxErr=d.error||"not available";if(d.syms)nxErr+=": "+d.syms.join(", ");}
    nxKey=key;nxAt=Date.now();
  }catch(e){if(!nx)nxErr="loading…";nxAt=Date.now()-20000;}
  finally{nxBusy=false;}
}
function nxFx(){
  const pe=$("tv-price-c");if(!pe)return;let g=$("tv-ob");
  if(!nxOn()){if(g)g.remove();nx=null;nxKey="";return;}
  if(!g){g=document.createElement("canvas");g.id="tv-ob";g.className="tv-ob";pe.appendChild(g);}
  loadNx(false);if(!nxRaf)nxRaf=requestAnimationFrame(nxLoop);
}
/* the candle canvases of the chart itself (inside its table), never our own overlays (drawings, studies, glow, order blocks, snow): those are
   appended to the same container and, after a rebuild, can come first in the DOM; the glow then copied an indicator layer instead of the candles */
function chartCanvases(pe){
  let cv=[...pe.querySelectorAll("table canvas")];
  if(!cv.length)cv=[...pe.querySelectorAll("canvas")].filter(c=>!/^(tv-glow|tv-ob|tv-dw|tv-dwcap|tv-st|tv-snow)/.test(c.id)&&!/tv-(glow|ob|snow)/.test(c.className));
  return cv.filter(c=>c.width>150&&c.height>100);}
function nxLoop(t){
  nxRaf=0;const pe=$("tv-price-c"),g=$("tv-ob");if(!pe||!g||!nxOn()||!priceChart)return;
  nxRaf=requestAnimationFrame(nxLoop);if(t-nxDraw<60)return;nxDraw=t;
  const cv=chartCanvases(pe);if(!cv.length)return;
  const W=Math.max(...cv.map(c=>c.width)),H=Math.max(...cv.map(c=>c.height)),src=cv.filter(c=>c.width===W&&c.height===H)[0],pr=pe.getBoundingClientRect(),r=src.getBoundingClientRect();
  if(g.width!==W||g.height!==H){g.width=W;g.height=H;}
  g.style.cssText="left:"+(r.left-pr.left)+"px;top:"+(r.top-pr.top)+"px;width:"+r.width+"px;height:"+r.height+"px";
  const x=g.getContext("2d"),k=W/Math.max(1,r.width);x.setTransform(k,0,0,k,0,0);x.clearRect(0,0,r.width,r.height);
  if(Date.now()-nxAt>30000)loadNx(false);
  nxPaint(x,r.width,r.height);
}
const nxP=p=>{try{const v=main.priceToCoordinate(p);return v==null||!isFinite(v)?null:v;}catch{return null;}};
const nxX=t=>{if(!cache.length)return null;if(t<cache[0].time)return-4;try{const v=priceChart.timeScale().timeToCoordinate(snapT(t));return v==null||!isFinite(v)?null:v;}catch{return null;}};
function nxPaint(x,w,h){
  const f=n=>fmtP(n);x.font="600 "+(w<520?9:10)+"px ui-monospace,Menlo,Consolas,monospace";x.textBaseline="middle";
  const note=t=>{x.fillStyle="rgba(8,12,18,.78)";const tw=x.measureText(t).width+14;x.fillRect(8,30,tw,20);x.fillStyle="#ffcf5a";x.fillText(t,15,40);};
  if(!nx||nxKey!==P.sym+"|"+P.iv){note("NEXTRA OB · "+(nxErr||"loading…"));return;}
  const d=nx,GR="25,214,143",RD="255,69,104";
  /* zones */
  if(P.nxZ)for(const z of d.zones){
    const a=nxX(z.t0),b=z.t1!=null?nxX(z.t1):w;if(a==null||b==null)continue;
    const y1=nxP(z.hi),y2=nxP(z.lo);if(y1==null||y2==null)continue;const x0=Math.max(-2,a),x1=Math.min(w,b);if(x1<=0||x0>=w)continue;
    const col=z.dir>0?GR:RD,gone=z.state==="broken",top=Math.min(y1,y2),hh=Math.max(2,Math.abs(y2-y1));
    x.fillStyle="rgba("+col+","+(gone?.05:z.major?.24:.15)+")";x.fillRect(x0,top,x1-x0,hh);
    x.strokeStyle="rgba("+(gone?"150,160,175":col)+","+(gone?.45:.85)+")";x.lineWidth=z.major&&!gone?2:1;x.setLineDash(gone?[4,4]:[]);x.strokeRect(x0+.5,top+.5,x1-x0,hh);x.setLineDash([]);
    const lab=(z.dir>0?"DEMAND ":"SUPPLY ")+(gone?"mitigated":(z.major?"MAJOR ":"")+(z.state==="fresh"?"FRESH":"RETESTED "+z.held+"×"));
    if(x1-x0>60){x.fillStyle="rgba("+(gone?"170,180,195":col)+",.95)";x.fillText(lab,Math.max(x0,0)+5,top+(hh>16?9:-7));}
  }
  /* liquidity sweeps */
  if(P.nxS)for(const s of d.sweeps){
    const px=nxX(s.t),py=nxP(s.level);if(px==null||py==null||px<0||px>w)continue;
    const col=s.dir>0?GR:RD;x.strokeStyle="rgba("+col+",.9)";x.fillStyle="rgba("+col+",.95)";x.lineWidth=1.5;x.setLineDash([3,3]);x.beginPath();x.moveTo(px-26,py);x.lineTo(px+26,py);x.stroke();x.setLineDash([]);
    x.beginPath();x.arc(px,py,3.2,0,6.283);x.fill();x.fillText((s.dir>0?"▲ ":"▼ ")+"SWEEP"+(s.eq?" =":""),px+6,py+(s.dir>0?12:-12));
  }
  /* what the rules would have traded (and how it ended) */
  if(P.nxG){
    for(const t of d.trades){
      const px=nxX(t.t),py=nxP(t.entry);if(px==null||py==null||px<-30||px>w+30)continue;
      const win=t.r>0.05,col=win?GR:t.r<-0.05?RD:"150,160,175",ex=nxX(t.t1),ey=nxP(t.exit);
      if(ex!=null&&ey!=null){x.strokeStyle="rgba("+col+",.7)";x.lineWidth=1.2;x.setLineDash([2,3]);x.beginPath();x.moveTo(px,py);x.lineTo(ex,ey);x.stroke();x.setLineDash([]);x.fillStyle="rgba("+col+",.95)";x.beginPath();x.arc(ex,ey,2.5,0,6.283);x.fill();x.fillText((t.r>=0?"+":"")+t.r+"R "+t.why.toLowerCase(),ex+5,ey);}
      nxArrow(x,px,py,t.dir,t.dir>0?GR:RD,(t.dir>0?"BUY ":"SELL ")+t.tags.filter(q=>!/tested/.test(q)).join(" · "));
    }
    for(const t of d.pending){
      const px=nxX(t.t),py=nxP(t.entry);if(px==null||py==null)continue;const col=t.dir>0?GR:RD;
      for(const[p2,lab,c2]of[[t.stop,"STOP",RD],[t.tp,"TARGET "+t.rr+"R",GR]]){const yy=nxP(p2);if(yy==null)continue;x.strokeStyle="rgba("+c2+",.9)";x.lineWidth=1.2;x.setLineDash([6,4]);x.beginPath();x.moveTo(px,yy);x.lineTo(w,yy);x.stroke();x.setLineDash([]);x.fillStyle="rgba("+c2+",1)";x.textAlign="right";x.fillText(lab+" "+f(p2),w-6,yy-7);x.textAlign="left";}
      nxArrow(x,px,py,t.dir,col,"NEW "+(t.dir>0?"BUY ":"SELL ")+t.tags.join(" · "),true);
    }
  }
  /* where the next signal can come from */
  const L=["NEXTRA OB · "+P.iv.toUpperCase()+" · "+d.base+" · 4h trend "+(d.bias>0?"UP":d.bias<0?"DOWN":"sideways")];
  const nb=d.next.buy,ns=d.next.sell;
  L.push(nb?"BUY watch  "+f(nb.lo)+" – "+f(nb.hi)+"  ("+(nb.dist<=0?"inside":"−"+nb.dist+"%")+") "+(nb.major?"MAJOR ":"")+(nb.state==="fresh"?"FRESH":"RETESTED "+nb.held+"×"):"BUY watch  none close");
  L.push(ns?"SELL watch "+f(ns.lo)+" – "+f(ns.hi)+"  ("+(ns.dist<=0?"inside":"+"+ns.dist+"%")+") "+(ns.major?"MAJOR ":"")+(ns.state==="fresh"?"FRESH":"RETESTED "+ns.held+"×"):"SELL watch none close");
  if(d.pending.length)L.push("● signal on the last closed candle: "+d.pending.map(q=>(q.dir>0?"BUY ":"SELL ")+q.tags[0]).join(" / "));
  for(let i=0;i<L.length;i++){let q=L[i];while(q.length>8&&x.measureText(q).width>w-34)q=q.slice(0,-2);if(q!==L[i])q=q.trimEnd()+"…";L[i]=q;}
  const tw=Math.max(...L.map(q=>x.measureText(q).width))+16;x.fillStyle="rgba(8,12,18,.78)";x.fillRect(8,30,tw,L.length*15+8);
  L.forEach((q,i)=>{x.fillStyle=i===0?"#cfe3ff":q.startsWith("BUY")?"#19d68f":q.startsWith("SELL")?"#ff6b86":"#ffcf5a";x.fillText(q,15,39+i*15);});
}
function nxArrow(x,px,py,dir,col,label,big){
  const s=big?7:5;x.fillStyle="rgb("+col+")";x.beginPath();
  if(dir>0){x.moveTo(px,py+2);x.lineTo(px-s,py+2+s*1.6);x.lineTo(px+s,py+2+s*1.6);}else{x.moveTo(px,py-2);x.lineTo(px-s,py-2-s*1.6);x.lineTo(px+s,py-2-s*1.6);}
  x.closePath();x.fill();x.fillStyle="rgba("+col+",1)";x.fillText(label,px-s,py+(dir>0?s*1.6+14:-s*1.6-14));
}

/* ---------- hide all indicators / drawings ---------- */
function toggleHide(k,v){
  HIDE[k]=v==null?!HIDE[k]:v;
  const b=$(k==="ind"?"tv-hi":"tv-hd");if(b)b.classList.toggle("on",HIDE[k]);
  if(!priceChart)return;
  if(k==="ind"){
    vSeries.applyOptions({visible:vOn()});mSeries.applyOptions({visible:vOn()&&P.maOn});
    if(!!rsiChart!==rOn()){rebuild();}else{margins();drawMarks();nxFx();legend(null);applyOffset();}
    if(window.NvxST)NvxST.bump();
  }else if(window.NvxDW){if(HIDE.draw)NvxDW.select(null);NvxDW.bump();}
}

/* ---------- "/" opens the coin search ---------- */
let qsOpen=false,qsIdx=0,qsList=[];
function qsClose(){qsOpen=false;const e=$("tv-qs");if(e)e.remove();}
function qsItems(q){
  q=q.trim().toUpperCase();let l;
  if(q){const st=snap.filter(c=>c.base.toUpperCase().startsWith(q)),ct=snap.filter(c=>!c.base.toUpperCase().startsWith(q)&&(c.base.toUpperCase().includes(q)||c.symbol.includes(q)));l=[...st,...ct];}
  else{const gs=new Set(goldSyms);l=[...snap.filter(c=>gs.has(c.symbol)),...[...snap].sort((a,b)=>(b.vol||0)-(a.vol||0)).filter(c=>!gs.has(c.symbol))];}
  return l.slice(0,12);}
function qsDraw(){const ul=$("tv-qs-l");if(!ul)return;const gs=new Set(goldSyms);
  ul.innerHTML=qsList.length?qsList.map((c,i)=>'<li data-s="'+esc(c.symbol)+'" class="'+(i===qsIdx?"on":"")+'"><b>'+esc(c.base)+'</b>'+(gs.has(c.symbol)?'<small class="g">✦ Golden</small>':"")+(c.fut?"":'<small>spot</small>')+'<span>'+fmtP(c.price)+'</span><em class="'+(c.change24h>=0?"up":"dn")+'">'+(Number.isFinite(c.change24h)?(c.change24h>=0?"+":"")+c.change24h.toFixed(1)+"%":"")+'</em></li>').join(""):'<li class="none">No coin found: Enter opens “'+esc($("tv-qs-i").value.trim().toUpperCase())+'” anyway</li>';
  ul.querySelectorAll("[data-s]").forEach(li=>{li.onmousedown=e=>{e.preventDefault();qsPick(li.dataset.s);};li.onmousemove=()=>{const i=[...ul.children].indexOf(li);if(i!==qsIdx){qsIdx=i;ul.querySelectorAll("li").forEach((x,j)=>x.classList.toggle("on",j===i));}};});}
function qsPick(sym){qsClose();if(sym)setSym(sym);}
function qsOpenBox(){
  if(qsOpen||!root||!$("tvx-root"))return;qsOpen=true;qsIdx=0;
  const d=document.createElement("div");d.id="tv-qs";d.className="tv-qs";
  d.innerHTML='<div class="tv-qs-b"><input id="tv-qs-i" placeholder="Type a coin, e.g. SOL  ·  ↑ ↓ Enter  ·  Esc" autocomplete="off" autocapitalize="characters" spellcheck="false"><ul id="tv-qs-l"></ul></div>';
  $("tvx-root").appendChild(d);const i=$("tv-qs-i");qsList=qsItems("");qsDraw();i.focus();
  i.oninput=()=>{qsIdx=0;qsList=qsItems(i.value);qsDraw();};
  i.onkeydown=e=>{
    if(e.key==="Escape"){e.stopPropagation();qsClose();}
    else if(e.key==="ArrowDown"||e.key==="ArrowUp"){e.preventDefault();if(qsList.length){qsIdx=(qsIdx+(e.key==="ArrowDown"?1:-1)+qsList.length)%qsList.length;qsDraw();}}
    else if(e.key==="Enter"){e.preventDefault();const c=qsList[qsIdx];qsPick(c?c.symbol:i.value.trim());}};
  d.onmousedown=e=>{if(e.target===d)qsClose();};
}
document.addEventListener("keydown",e=>{
  if(!isOpen||e.ctrlKey||e.metaKey||e.altKey)return;const t=e.target;if(t&&/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)||(t&&t.isContentEditable))return;
  if(e.key==="/"){e.preventDefault();qsOpenBox();}
  else if(e.shiftKey&&e.key==="I"){e.preventDefault();toggleHide("ind");}
  else if(e.shiftKey&&e.key==="D"){e.preventDefault();toggleHide("draw");}
});

/* ---------- clean full-screen view: double-click / double-tap the chart ---------- */
let focusFs=false;
function focusOn(){return !!root&&root.classList.contains("tv-focus");}
function focusMode(on){
  if(!root)return;if(on==null)on=!focusOn();if(on===focusOn())return;
  root.classList.toggle("tv-focus",on);document.documentElement.classList.toggle("tv-focus-lock",on);
  const b=$("tv-body");if(b)b.classList.toggle("wl-on",!on&&P.wl&&innerWidth>=860);
  if(on){
    if(!document.fullscreenElement){try{const r=(root.requestFullscreen||root.webkitRequestFullscreen);if(r){r.call(root);focusFs=true;}else root.classList.add("tv-fs");}catch{root.classList.add("tv-fs");}}
    placeTools();showBar(true);clearTimeout(barT);barT=setTimeout(()=>showBar(false),1800);
  }else{
    showBar(false);closePop();
    if(focusFs&&document.fullscreenElement){try{document.exitFullscreen();}catch{}}focusFs=false;if(!document.fullscreenElement)root.classList.remove("tv-fs");
    const t=$("tv-tools");if(t){t.style.left=t.style.top="";}
  }
  setTimeout(fit,150);setTimeout(fit,500);
}
let barT=0;
function showBar(v){const bar=$("tv-bar");if(bar)bar.classList.toggle("peek",!!v);}
/* the toolbar floats and can be dragged anywhere; the place is remembered */
function placeTools(){const t=$("tv-tools"),m=document.querySelector("#tvx-root .tv-main");if(!t||!m)return;
  const r=m.getBoundingClientRect(),pp=P.toolPos||{x:.02,y:.1};
  const x=Math.min(Math.max(0,pp.x*r.width),Math.max(0,r.width-t.offsetWidth-4)),y=Math.min(Math.max(0,pp.y*r.height),Math.max(0,r.height-t.offsetHeight-4));
  t.style.left=x+"px";t.style.top=y+"px";}
function wireFocus(){
  const pe=$("tv-price-c"),mn=document.querySelector("#tvx-root .tv-main"),tools=$("tv-tools"),grip=$("tv-grip");
  /* double-click (mouse) or double-tap (touch) on the plot area, not on the price / time axis and not while drawing */
  let lt=0,lx=0,ly=0;
  const inPlot=(x,y)=>{let psw=64,tsh=26;try{psw=priceChart.priceScale("right").width()||64;tsh=priceChart.timeScale().height()||26;}catch{}const r=pe.getBoundingClientRect();return x-r.left<r.width-psw&&y-r.top<r.height-tsh;};
  const idle=()=>!(window.NvxDW&&(NvxDW.tool||NvxDW.busy&&NvxDW.busy()));
  pe.addEventListener("dblclick",e=>{if(!idle()||!inPlot(e.clientX,e.clientY))return;focusMode();});
  pe.addEventListener("pointerup",e=>{if(e.pointerType!=="touch")return;const n=Date.now();if(n-lt<320&&Math.hypot(e.clientX-lx,e.clientY-ly)<26&&idle()&&inPlot(e.clientX,e.clientY)){lt=0;focusMode();}else{lt=n;lx=e.clientX;ly=e.clientY;}});
  /* the top bar slides in when the pointer goes to the top edge */
  const zone=document.createElement("div");zone.id="tv-topzone";zone.className="tv-topzone";mn.parentElement.parentElement.insertBefore(zone,mn.parentElement);
  const bar=$("tv-bar");
  const peek=()=>{if(!focusOn())return;clearTimeout(barT);showBar(true);};
  const unpeek=()=>{if(!focusOn())return;clearTimeout(barT);barT=setTimeout(()=>{if(!popKey&&!document.activeElement?.closest?.("#tv-bar"))showBar(false);},900);};
  zone.addEventListener("pointerenter",peek);zone.addEventListener("pointerdown",peek);bar.addEventListener("pointerenter",peek);bar.addEventListener("pointerleave",unpeek);
  document.addEventListener("pointermove",e=>{if(focusOn()&&e.pointerType!=="touch"&&e.clientY<6)peek();});
  /* drag the floating toolbar by its grip */
  let dr=null;
  grip.addEventListener("pointerdown",e=>{const m=mn.getBoundingClientRect();dr={dx:e.clientX-tools.getBoundingClientRect().left,dy:e.clientY-tools.getBoundingClientRect().top,m};grip.setPointerCapture(e.pointerId);e.preventDefault();});
  grip.addEventListener("pointermove",e=>{if(!dr)return;const m=mn.getBoundingClientRect();
    const x=Math.min(Math.max(0,e.clientX-m.left-dr.dx),m.width-tools.offsetWidth),y=Math.min(Math.max(0,e.clientY-m.top-dr.dy),m.height-tools.offsetHeight);tools.style.left=x+"px";tools.style.top=y+"px";});
  const end=e=>{if(!dr)return;const m=mn.getBoundingClientRect();P.toolPos={x:(parseFloat(tools.style.left)||0)/m.width,y:(parseFloat(tools.style.top)||0)/m.height};save();dr=null;};
  grip.addEventListener("pointerup",end);grip.addEventListener("pointercancel",end);
}

/* ---------- popovers ---------- */
const chk=(id,on,txt)=>'<label class="tv-row"><input type="checkbox" id="'+id+'"'+(on?" checked":"")+'><span>'+txt+'</span></label>';
const num=(id,v,mn,mx)=>'<input type="number" id="'+id+'" value="'+v+'" min="'+mn+'" max="'+mx+'" inputmode="numeric">';
function popIndicators(){return'<h4>Indicators</h4>'+chk("tp-vol",P.volOn,"Volume")+
  '<div class="tv-row sub"><span>Opacity</span><input type="range" id="tp-vop" min="10" max="100" value="'+P.volOp+'"></div>'+
  chk("tp-ma",P.maOn,"Volume moving average")+'<div class="tv-row sub"><span>Length (bars)</span>'+num("tp-mal",P.maLen,2,200)+'</div>'+
  chk("tp-rsi",P.rsiOn,"RSI pane")+'<div class="tv-row sub"><span>Length</span>'+num("tp-rl",P.rsiLen,2,100)+'</div>'+
  '<div class="tv-row sub"><span>Levels (high / low)</span><span class="two">'+num("tp-rh",P.rsiHi,50,95)+num("tp-rlo",P.rsiLo,5,50)+'</span></div>'+
  chk("tp-mk",P.marks,"Your alert marks (green = sent, grey = held back) and first-alert line")+
  '<h4>NEXTRA order blocks</h4>'+chk("tp-nx",P.nxOb,"NEXTRA OB layer (BTC, ETH, SOL, BNB, XRP, DOGE, gold · 15m / 1h / 4h / 1d)")+
  '<div class="tv-row sub"><span>Show</span></div>'+chk("tp-nxz",P.nxZ,"Demand / supply zones (FRESH · RETESTED · MAJOR)")+chk("tp-nxs",P.nxS,"Liquidity sweeps")+chk("tp-nxg",P.nxG,"Signals the rules would have taken, with how they ended")+'<p class="muted">Top-left box = where the next BUY / SELL signal can come from. A signal fires on the candle that closes back out of a zone.</p>'+(window.NvxST?NvxST.popHtml():'');}
function popDraw(){return'<h4>Drawings on '+esc(P.sym.replace(/USDT$/,""))+'</h4>'+(window.NvxDW?NvxDW.popHtml():'');}
function popSet(){return'<h4>Chart settings</h4>'+
  '<div class="tv-row"><span>Price scale</span><select id="tp-sc"><option value="0">Normal</option><option value="1">Logarithmic</option><option value="2">Percentage</option><option value="3">Indexed to 100</option></select></div>'+
  chk("tp-mg",P.magnet,"Magnet crosshair (snaps to the candle)")+chk("tp-utc",P.utc,"Show time in UTC (off = your local time)")+
  '<div class="tv-row"><span>Chart type</span><select id="tp-ty">'+TYPES.map(([k,n])=>'<option value="'+k+'">'+n+'</option>').join("")+'</select></div>';}
function popTheme(){const c=colors();return'<h4>Chart theme</h4><div class="tv-chips" id="tp-pre">'+[["site","Follow site"],...Object.entries(PRESETS).map(([k,v])=>[k,v.name])].map(([k,n])=>'<button data-pre="'+k+'" class="'+(P.preset===k?"on":"")+'">'+esc(n)+'</button>').join("")+'</div>'+
  '<div class="tv-cols">'+COLKEYS.map(([k,n])=>'<label><span>'+n+'</span><input type="color" data-col="'+k+'" value="'+c[k]+'"></label>').join("")+'</div>'+
  chk("tp-gv",P.gridV,"Vertical grid lines")+chk("tp-gh",P.gridH,"Horizontal grid lines")+chk("tp-wm",P.wm,"Big faint coin name behind the chart")+
  '<div class="tv-row"><span>Text size</span><input type="range" id="tp-fs" min="9" max="16" value="'+P.fs+'"></div>'+
  '<div class="tv-row"><button class="btn" id="tp-reset">Reset colours</button><button class="btn" id="tp-exp">Copy my theme</button><button class="btn" id="tp-imp">Paste a theme</button></div><p class="muted" id="tp-note">Saved on this device. Pick a preset, then change any colour.</p>';}
const POPS={ind:popIndicators,draw:popDraw,set:popSet,theme:popTheme};let popKey=null;
function openPop(k){if(popKey===k){closePop();return;}popKey=k;const p=$("tv-pop");p.innerHTML='<button class="tv-close" id="tp-x" aria-label="Close">×</button>'+POPS[k]();p.hidden=false;
  document.querySelectorAll("#tv-bar [data-pop]").forEach(b=>b.classList.toggle("on",b.dataset.pop===k));wirePop(k);}
function closePop(){popKey=null;const p=$("tv-pop");if(p)p.hidden=true;document.querySelectorAll("#tv-bar [data-pop]").forEach(b=>b.classList.remove("on"));}
function rebuild(){buildCharts();load(true);}
/* "Full black · glow": a blurred, brightened copy of the candle layer drawn on top with screen blending, so every candle gets a halo in its own colour */
let glowRaf=0,glowAt=0;
function glowDraw(t){
  glowRaf=0;const pe=$("tv-price-c"),g=$("tv-glow");if(!pe||!g||!colors().glow)return;
  glowRaf=requestAnimationFrame(glowDraw);if(t-glowAt<45)return;glowAt=t;
  const cv=chartCanvases(pe);if(!cv.length)return;
  const W=Math.max(...cv.map(c=>c.width)),H=Math.max(...cv.map(c=>c.height)),src=cv.filter(c=>c.width===W&&c.height===H)[0],pr=pe.getBoundingClientRect(),r=src.getBoundingClientRect();
  if(g.width!==W||g.height!==H){g.width=W;g.height=H;}
  g.style.cssText="left:"+(r.left-pr.left)+"px;top:"+(r.top-pr.top)+"px;width:"+r.width+"px;height:"+r.height+"px";
  const x=g.getContext("2d"),k=W/Math.max(1,r.width);x.clearRect(0,0,W,H);
  x.filter="blur("+(3*k)+"px) brightness(1.5) saturate(1.6)";x.drawImage(src,0,0);
  x.filter="blur("+(10*k)+"px) brightness(1.4) saturate(1.8)";x.globalAlpha=.8;x.drawImage(src,0,0);x.globalAlpha=1;x.filter="none";
}
function glowFx(){
  const pe=$("tv-price-c");if(!pe)return;let g=$("tv-glow");const on=!!colors().glow&&("filter" in CanvasRenderingContext2D.prototype);
  if(!on){if(g)g.remove();return;}
  if(!g){g=document.createElement("canvas");g.id="tv-glow";g.className="tv-glow";pe.appendChild(g);}
  if(!glowRaf)glowRaf=requestAnimationFrame(glowDraw);
}
function applyLook(recolorSeries){
  if(!priceChart)return;const c=colors(),o=baseOpts();glowFx();
  for(const ch of[priceChart,rsiChart]){if(!ch)continue;try{ch.applyOptions({layout:o.layout,grid:o.grid,crosshair:o.crosshair});ch.priceScale("right").applyOptions({borderColor:c.border});ch.timeScale().applyOptions({borderColor:c.border});}catch{}}
  try{priceChart.applyOptions({watermark:{visible:P.wm,color:rgba(c.text,.07),text:P.sym.replace(/USDT$/,"")+" · "+P.iv}});}catch{}
  mSeries&&mSeries.applyOptions({color:c.ma});rSeries&&rSeries.applyOptions({color:c.rsi});
  if(window.NvxSnow)NvxSnow.sync();renderWL();
  if(recolorSeries&&cache.length){mkMain();main.setData(mainData(cache));drawMarks();renderDrawings();vSeries.setData(volData(cache));}
  const w=$("tvx-root");if(w){w.style.setProperty("--tvbg",c.bg);w.style.setProperty("--tvbd",c.border);w.style.setProperty("--tvtx",c.text);w.style.setProperty("--tvup",c.up);w.style.setProperty("--tvdn",c.down);}
}
function wirePop(k){
  const g=id=>$(id),on=(id,ev,fn)=>{const e=g(id);if(e)e.addEventListener(ev,fn);};
  on("tp-x","click",closePop);
  if(k==="ind"){
    on("tp-vol","change",e=>{P.volOn=e.target.checked;save();vSeries.applyOptions({visible:vOn()});mSeries.applyOptions({visible:vOn()&&P.maOn});margins();legend(null);});
    on("tp-vop","input",e=>{P.volOp=+e.target.value;save();vSeries.setData(volData(cache));});
    on("tp-ma","change",e=>{P.maOn=e.target.checked;save();mSeries.applyOptions({visible:vOn()&&P.maOn});legend(null);});
    on("tp-mal","change",e=>{P.maLen=Math.min(200,Math.max(2,Math.round(+e.target.value)||20));e.target.value=P.maLen;save();mSeries.setData(smaVol(cache,P.maLen));legend(null);});
    on("tp-rsi","change",e=>{P.rsiOn=e.target.checked;save();rebuild();});
    on("tp-nx","change",e=>{P.nxOb=e.target.checked;save();nxFx();});on("tp-nxz","change",e=>{P.nxZ=e.target.checked;save();});on("tp-nxs","change",e=>{P.nxS=e.target.checked;save();});on("tp-nxg","change",e=>{P.nxG=e.target.checked;save();});
    on("tp-rl","change",e=>{P.rsiLen=Math.min(100,Math.max(2,Math.round(+e.target.value)||14));e.target.value=P.rsiLen;save();if(rSeries)rSeries.setData(rsiData(cache,P.rsiLen));});
    const lv=()=>{P.rsiHi=Math.min(95,Math.max(50,Math.round(+g("tp-rh").value)||70));P.rsiLo=Math.min(50,Math.max(5,Math.round(+g("tp-rlo").value)||30));g("tp-rh").value=P.rsiHi;g("tp-rlo").value=P.rsiLo;save();rebuild();};
    on("tp-rh","change",lv);on("tp-rlo","change",lv);
    on("tp-mk","change",e=>{P.marks=e.target.checked;save();drawMarks();});
    if(window.NvxST)NvxST.wire(on,{pn:applyOffset,volMode:()=>{if(!vSeries)return;vSeries.setData(volData(cache));mSeries.setData(smaVol(cache,P.maLen));margins();legend(null);}});
  }
  if(k==="draw"&&window.NvxDW)NvxDW.wirePop(on,openPopRefresh,{toggleHide:()=>toggleHide("draw")});
  if(k==="set"){
    g("tp-sc").value=String(P.scale);g("tp-ty").value=P.type;
    on("tp-sc","change",e=>{setScale(+e.target.value);});
    on("tp-mg","change",e=>{P.magnet=e.target.checked;save();for(const ch of[priceChart,rsiChart])ch&&ch.applyOptions({crosshair:{mode:P.magnet?1:0}});});
    on("tp-utc","change",e=>{P.utc=e.target.checked;save();for(const ch of[priceChart,rsiChart])ch&&ch.applyOptions({localization:{timeFormatter:fmtTime},timeScale:{tickMarkFormatter:baseOpts().timeScale.tickMarkFormatter}});});
    on("tp-ty","change",e=>setType(e.target.value));
  }
  if(k==="theme"){
    document.querySelectorAll("#tp-pre [data-pre]").forEach(b=>b.onclick=()=>{P.preset=b.dataset.pre;P.over={};save();applyLook(true);openPopRefresh();});
    document.querySelectorAll("#tv-pop [data-col]").forEach(i=>i.addEventListener("input",()=>{P.over[i.dataset.col]=i.value;save();applyLook(true);}));
    on("tp-gv","change",e=>{P.gridV=e.target.checked;save();applyLook(false);});on("tp-gh","change",e=>{P.gridH=e.target.checked;save();applyLook(false);});
    on("tp-wm","change",e=>{P.wm=e.target.checked;save();applyLook(false);});on("tp-fs","input",e=>{P.fs=+e.target.value;save();applyLook(false);});
    on("tp-reset","click",()=>{P.over={};save();applyLook(true);openPopRefresh();});
    on("tp-exp","click",async()=>{const t=JSON.stringify({preset:P.preset,over:P.over,gridV:P.gridV,gridH:P.gridH,wm:P.wm,fs:P.fs,volOp:P.volOp});try{await navigator.clipboard.writeText(t);g("tp-note").textContent="Copied. Paste it on another device with “Paste a theme”.";}catch{g("tp-note").innerHTML='Select and copy:<br><textarea readonly rows="3">'+esc(t)+'</textarea>';}});
    on("tp-imp","click",()=>{const t=prompt("Paste a theme you copied from this chart:");if(!t)return;try{const o=JSON.parse(t);if(typeof o!=="object"||!o)throw 0;P.preset=PRESETS[o.preset]||o.preset==="site"?o.preset:P.preset;P.over={};for(const[kk]of COLKEYS)if(/^#[0-9a-f]{6}$/i.test((o.over||{})[kk]||""))P.over[kk]=o.over[kk];
      for(const f of["gridV","gridH","wm"])if(typeof o[f]==="boolean")P[f]=o[f];if(+o.fs>=9&&+o.fs<=16)P.fs=+o.fs;if(+o.volOp>=10&&+o.volOp<=100)P.volOp=+o.volOp;save();applyLook(true);openPopRefresh();}catch{g("tp-note").textContent="That does not look like a theme from this chart.";}});
  }
}
const openPopRefresh=()=>{const k=popKey;popKey=null;if(k)openPop(k);};
function setScale(m){P.scale=m;save();try{priceChart.priceScale("right").applyOptions({mode:m,autoScale:true});}catch{}document.querySelectorAll("#tv-sc [data-sc]").forEach(b=>b.classList.toggle("on",+b.dataset.sc===m&&m!==0));}
function setType(t){P.type=t;save();if(window.NvxDW)NvxDW.bump();if(window.NvxST)NvxST.bump();const s=$("tv-type");if(s)s.value=t;if(!priceChart)return;mkMain();if(cache.length){main.setData(mainData(cache));drawMarks();renderDrawings();}}

/* ---------- symbol, intervals, watchlist ---------- */
const norm=s=>{s=String(s||"").toUpperCase().replace(/[^A-Z0-9]/g,"");if(!s)return"";return/USDT$/.test(s)?s:s+"USDT";};
function setSym(s,keepIv){s=norm(s);if(!s)return;P.sym=s;save();hits=[];hitsSym="";pending=null;const q=$("tv-q");if(q)q.value=s.replace(/USDT$/,"");paintIvs();renderWL();if(priceChart){cache=[];lastTime=0;msg("Loading "+s.replace(/USDT$/,"")+" "+P.iv+" …");applyLook(false);load(true);LIVE.sub();}}
function paintIvs(){document.querySelectorAll("#tv-ivs [data-iv]").forEach(b=>b.classList.toggle("on",b.dataset.iv===P.iv));}
async function loadSnap(){
  if(Date.now()-snapAt<14000)return;snapAt=Date.now();
  try{const[a,b]=await Promise.all([fetch("/api/market/snapshot",{cache:"no-store"}),fetch("/api/golden",{cache:"no-store"})]);
    if(a.ok){const d=await a.json();snap=(d.coins||[]).map(c=>({symbol:c.symbol,base:c.base,price:c.price,change24h:c.change24h,vol:c.quoteVolume,fut:!!c.hasFutures,mon:!!c.monitor}));
      const dl=$("tv-dl");if(dl&&!dl.children.length)dl.innerHTML=snap.map(c=>'<option value="'+esc(c.base)+'">').join("");}
    if(b.ok){const g=await b.json();goldSyms=(g.list||[]).map(x=>x.symbol);}
    renderWL();head();}catch{}
}
function renderWL(){
  const el=$("tv-wl-body");if(!el)return;document.querySelectorAll("#tv-wl [data-wt]").forEach(b=>b.classList.toggle("on",b.dataset.wt===P.wlTab));
  let l=snap;const q=wlQ.trim().toUpperCase();
  if(q)l=l.filter(c=>c.base.toUpperCase().includes(q)||c.symbol.includes(q));
  else if(P.wlTab==="gold"){const m=new Map(snap.map(c=>[c.symbol,c]));l=goldSyms.map(s=>m.get(s)).filter(Boolean);}
  else if(P.wlTab==="gain")l=[...snap].filter(c=>Number.isFinite(c.change24h)).sort((a,b)=>b.change24h-a.change24h).slice(0,60);
  else if(P.wlTab==="mon")l=[...snap].filter(c=>c.mon).sort((a,b)=>(b.vol||0)-(a.vol||0));
  else if(P.wlTab==="vol")l=[...snap].sort((a,b)=>(b.vol||0)-(a.vol||0)).slice(0,60);
  else l=[...snap].sort((a,b)=>a.base.localeCompare(b.base)).slice(0,120);
  const IC=colors().ice,gs=new Set(goldSyms),gift='<svg class="tv-gift" viewBox="0 0 16 16" width="15" height="15" aria-label="Golden coin"><rect x="2" y="7" width="12" height="8" rx="1" fill="#e5383b"/><rect x="1.5" y="5" width="13" height="3" rx="1" fill="#ff5a5f"/><rect x="7" y="5" width="2" height="10" fill="#ffd75e"/><path d="M8 5C6 1 2.6 2.6 4.6 4.4 5.4 5 7 5 8 5ZM8 5C10 1 13.4 2.6 11.4 4.4 10.6 5 9 5 8 5Z" fill="none" stroke="#ffd75e" stroke-width="1.3"/></svg>';
  el.innerHTML=l.length?l.slice(0,150).map(c=>'<button class="tv-wr'+(c.symbol===P.sym?" on":"")+(IC?(c.change24h>=0?" pu":" pd"):"")+'" data-s="'+esc(c.symbol)+'"><b>'+(IC&&gs.has(c.symbol)?gift:"")+esc(c.base)+(c.mon?'<small class="tv-mon" title="On MEXC monitoring list">⚠</small>':'')+'</b>'+(c.fut?'':'<small>spot</small>')+'<span>'+fmtP(c.price)+'</span><em class="'+(c.change24h>=0?"up":"dn")+'">'+(Number.isFinite(c.change24h)?(c.change24h>=0?"+":"")+c.change24h.toFixed(1)+"%":"—")+'</em></button>').join(""):'<p class="muted">'+(P.wlTab==="gold"&&!q?"No Golden coins yet — they appear here when your alerts fire.":P.wlTab==="mon"&&!q?"No coin is on MEXC's futures monitoring (assessment) list right now. Coins MEXC flags for possible delisting show up here while they are still tradeable.":"Nothing found.")+'</p>';
  el.querySelectorAll("[data-s]").forEach(b=>b.onclick=()=>{setSym(b.dataset.s);if(innerWidth<860)toggleWL(false);});
}
function toggleWL(v){P.wl=v==null?!P.wl:v;save();const b=$("tv-body");if(b)b.classList.toggle("wl-on",P.wl);}

/* ---------- layout ---------- */
function fit(){const b=$("tv-body");if(!b)return;if(focusOn()){b.style.height=innerHeight+"px";placeTools();return;}const r=b.getBoundingClientRect(),fs=document.fullscreenElement===root;
  b.style.height=Math.max(innerWidth<700?420:480,innerHeight-(fs?r.top:Math.max(r.top,0))-(fs?10:18))+"px";}
function screenshot(){
  if(!priceChart)return;try{const a=priceChart.takeScreenshot(),b=rsiChart?rsiChart.takeScreenshot():null,cv=document.createElement("canvas");cv.width=a.width;cv.height=a.height+(b?b.height:0);
    const x=cv.getContext("2d");x.drawImage(a,0,0);{const dw=$("tv-dw");if(dw&&dw.width>0)x.drawImage(dw,0,0,a.width,a.height);}if(b)x.drawImage(b,0,a.height);
    cv.toBlob(bl=>{const u=URL.createObjectURL(bl),l=document.createElement("a");l.href=u;l.download=P.sym+"-"+P.iv+".png";l.click();setTimeout(()=>URL.revokeObjectURL(u),2000);});}catch{msg("Could not save the picture in this browser.");setTimeout(()=>msg(""),2500);}}
function fullscreen(){try{if(document.fullscreenElement)document.exitFullscreen();else (root.requestFullscreen||root.webkitRequestFullscreen).call(root);}catch{root.classList.toggle("tv-fs");}setTimeout(fit,150);}

function skeleton(){
  root.innerHTML='<div class="tvx-in" id="tvx-root"><div class="tv-bar" id="tv-bar"><div class="tv-sym"><input id="tv-q" list="tv-dl" placeholder="Coin, e.g. BTC" autocomplete="off" autocapitalize="characters" spellcheck="false" value="'+esc(P.sym.replace(/USDT$/,""))+'"><datalist id="tv-dl"></datalist><b id="tv-px"></b><span id="tv-chg"></span></div>'+
    '<div class="tv-ivs" id="tv-ivs">'+IVS.map(i=>'<button data-iv="'+i+'">'+i.toUpperCase()+'</button>').join("")+'</div>'+
    '<select id="tv-type" title="Chart type">'+TYPES.map(([k,n])=>'<option value="'+k+'">'+n+'</option>').join("")+'</select>'+
    '<button data-pop="ind">ƒ Indicators</button><button data-pop="draw">✎ Drawings <b id="tv-dn"></b></button><button data-pop="theme">🎨 Theme</button><button id="tv-ice" title="Snow &amp; Ice theme (snowfall on pumps, water drops on dumps)">❄</button><button data-pop="set" title="Settings">⚙</button><button id="tv-hi" title="Hide / show all indicators: volume, RSI, profiles, marks (Shift+I)">👁 Ind.</button><button id="tv-hd" title="Hide / show all drawings (Shift+D)">👁 Draw</button>'+
    '<button id="tv-shot" title="Save the chart as a picture">📷</button><button id="tv-fs" title="Full screen">⛶</button><button id="tv-wlb" title="Coin list">☰</button></div>'+
    '<div class="tv-pop" id="tv-pop" hidden></div>'+
    '<div class="tv-body wl-on" id="tv-body"><div class="tv-tools" id="tv-tools"><span class="tv-grip" id="tv-grip" title="Drag to move this toolbar">⠿</span><button data-tool="h" title="Horizontal line">─</button><button data-tool="t" title="Trend line">╱</button><button data-tool="fib" title="Fib retracement" class="tx">Fib</button><button data-tool="fx" title="Fib extension (3 points)" class="tx">FX</button><button data-tool="box" title="Box">▭</button><button data-tool="vp" title="Volume profile: click the start and the end of a period" class="tx">VP</button><button data-tool="long" title="Long forecast (entry, stop, target)" class="lg">▲</button><button data-tool="short" title="Short forecast (entry, stop, target)" class="sh">▼</button><button id="tv-fit" title="Fit all candles / reset view">⤢</button><button id="tv-xf" class="tv-xf" title="Leave the clean full-screen view (Esc)">✕</button></div>'+
    '<div class="tv-main"><div class="tv-leg" id="tv-leg"></div><div class="tv-hint" id="tv-hint" style="display:none"></div><div id="tv-price-c" class="tv-pc"></div><div class="tv-split" id="tv-split" title="Drag to resize the RSI pane"></div><div id="tv-rsi-c" class="tv-rc"></div>'+
    '<div class="tv-sc" id="tv-sc"><button data-sc="0" title="Auto-fit the price scale">Auto</button><button data-sc="1" title="Logarithmic price scale">log</button><button data-sc="2" title="Percentage price scale">%</button></div><div class="tv-msg" id="tv-msg" style="display:none"></div></div>'+
    '<aside class="tv-wl" id="tv-wl"><div class="tv-wh"><input id="tv-wq" placeholder="Search coins" autocomplete="off"><button class="tv-wx" id="tv-wx" aria-label="Close list">×</button></div><div class="tv-wt"><button data-wt="gold">Golden ✦</button><button data-wt="gain">Gainers</button><button data-wt="mon" title="Coins MEXC has put on its futures assessment (monitoring) list: still tradeable, but they can be delisted">Monitoring</button><button data-wt="vol">Volume</button><button data-wt="all">All</button></div><div class="tv-wb" id="tv-wl-body"></div></aside></div></div>';
  const q=$("tv-q"),go=()=>{const v=q.value.trim();if(v)setSym(v);q.blur();};
  q.addEventListener("keydown",e=>{if(e.key==="Enter")go();});q.addEventListener("change",go);q.addEventListener("focus",()=>q.select());
  $("tv-ivs").onclick=e=>{const b=e.target.closest("[data-iv]");if(!b)return;P.iv=b.dataset.iv;save();paintIvs();cache=[];lastTime=0;msg("Loading "+P.sym.replace(/USDT$/,"")+" "+P.iv+" …");applyLook(false);load(true);LIVE.sub();};
  $("tv-type").value=P.type;$("tv-type").onchange=e=>setType(e.target.value);
  document.querySelectorAll("#tv-bar [data-pop]").forEach(b=>b.onclick=()=>openPop(b.dataset.pop));
  document.querySelectorAll("#tv-tools [data-tool]").forEach(b=>b.onclick=()=>setTool(b.dataset.tool));
  $("tv-fit").onclick=()=>{try{priceChart.timeScale().fitContent();priceChart.priceScale("right").applyOptions({autoScale:true});}catch{}};
  $("tv-ice").onclick=()=>{if(P.preset==="ice"){P.preset=P.prePreset&&P.prePreset!=="ice"?P.prePreset:"site";}else{P.prePreset=P.preset;P.preset="ice";}P.over={};save();applyLook(true);$("tv-ice").classList.toggle("on",P.preset==="ice");};$("tv-ice").classList.toggle("on",P.preset==="ice");
  $("tv-hi").onclick=()=>toggleHide("ind");$("tv-hd").onclick=()=>toggleHide("draw");$("tv-xf").onclick=()=>focusMode(false);wireFocus();
  $("tv-shot").onclick=screenshot;$("tv-fs").onclick=fullscreen;$("tv-wlb").onclick=()=>toggleWL();$("tv-wx").onclick=()=>toggleWL(false);
  $("tv-sc").onclick=e=>{const b=e.target.closest("[data-sc]");if(!b)return;const v=+b.dataset.sc;setScale(v===0?0:(P.scale===v?0:v));};
  $("tv-wl").querySelectorAll("[data-wt]").forEach(b=>b.onclick=()=>{P.wlTab=b.dataset.wt;save();renderWL();});$("tv-wq").oninput=e=>{wlQ=e.target.value;renderWL();};
  /* drag the splitter to resize the RSI pane */
  const sp=$("tv-split");let dy=null,h0=0;
  sp.addEventListener("pointerdown",e=>{dy=e.clientY;h0=P.rsiH;sp.setPointerCapture(e.pointerId);});
  sp.addEventListener("pointermove",e=>{if(dy==null)return;const max=Math.round($("tv-body").clientHeight*.6);P.rsiH=Math.max(70,Math.min(max,h0-(e.clientY-dy)));$("tv-rsi-c").style.height=P.rsiH+"px";scb();});
  const end=()=>{if(dy!=null){dy=null;save();}};sp.addEventListener("pointerup",end);sp.addEventListener("pointercancel",end);
  $("tv-body").classList.toggle("wl-on",P.wl&&innerWidth>=860);
}
document.addEventListener("keydown",e=>{if(!isOpen)return;if(e.key==="Escape"){if(qsOpen)return;if(tool)setTool(null);else if(popKey)closePop();else if(focusOn())focusMode(false);}});
document.addEventListener("click",e=>{if(!isOpen||!popKey||!e.target.isConnected)return;if(e.target.closest("#tv-pop,#tv-bar [data-pop]"))return;closePop();});
addEventListener("resize",()=>{if(isOpen)fit();});
document.addEventListener("fullscreenchange",()=>{if(!isOpen)return;if(!document.fullscreenElement&&focusOn()&&focusFs){focusFs=false;focusMode(false);}setTimeout(fit,100);});


/* ---------- live candle feed (/live): the exchange's own push of the running candle, so a 1m bar moves like on the exchange.
   Without it (or if it drops) the chart polls as before. The REST candles only reconcile; they never pull a live bar backwards. ---------- */
let restAt=0;
const LIVE=(()=>{
  let ws=null,key="",at=0,pend=null,pt=0,retry=0,rt=0,closed=true,lastBar=0;
  const fresh=()=>Date.now()-at<6000,on=()=>fresh();
  function open(){closed=false;if(ws&&ws.readyState<=1)return;
    try{ws=new WebSocket((location.protocol==="https:"?"wss://":"ws://")+location.host+"/live");}catch{return;}
    ws.onopen=()=>{retry=0;key="";sub();};
    ws.onmessage=e=>{let m;try{m=JSON.parse(e.data);}catch{return;}if(!m.k||m.s!==P.sym||m.iv!==P.iv)return;pend=m;if(!pt)pt=setTimeout(flush,110);};
    ws.onclose=()=>{ws=null;key="";if(!closed){clearTimeout(rt);rt=setTimeout(open,Math.min(15000,1500*2**Math.min(retry++,4)));}};
    ws.onerror=()=>{try{ws.close();}catch{}};}
  function close(){closed=true;clearTimeout(rt);clearTimeout(pt);pt=0;pend=null;try{ws&&ws.close();}catch{}ws=null;key="";at=0;}
  function sub(){if(!ws||ws.readyState!==1||!isOpen)return;const k=P.sym+"|"+P.iv;if(k===key)return;key=k;at=0;try{ws.send(JSON.stringify({s:P.sym,iv:P.iv}));}catch{}}
  /* keep the bar we are drawing live if a REST refresh brings an older version of the same bar */
  function keep(cs){const lb=cache.at(-1),L=cs.at(-1);if(fresh()&&lb&&lb.lv&&L&&L.time===lb.time)cs[cs.length-1]=lb;}
  function flush(){pt=0;const m=pend;pend=null;if(!m||!priceChart||!main||!cache.length||m.s!==P.sym||m.iv!==P.iv)return;
    const t=m.k[0]/1000,last=cache.at(-1);if(t<last.time)return;at=Date.now();
    const c={time:t,open:m.k[1],high:m.k[2],low:m.k[3],close:m.k[4],volume:m.k[5]||(t===last.time?last.volume:0),lv:1};
    if(t===last.time){c.volume=Math.max(c.volume,0)||last.volume;cache[cache.length-1]=c;if(base.length&&base.at(-1).time===t)base[base.length-1]=c;}
    else{cache.push(c);base.push(c);if(cache.length>6500)cache.shift();setTimeout(()=>{restAt=Date.now();load(false);},1200);}
    byTime.set(t,c);
    const w=cache.slice(-260),md=mainData(w),vd=volData(w),i=md.length-1;
    try{glide(md[i],vd[i]);const ma=smaVol(w,P.maLen);mSeries.update(ma[i]);
      if(rSeries){const rs=rsiData(w,P.rsiLen);rSeries.update(rs[i]);rsiMap.set(t,rs[i].value);}}catch{}
    lastTime=t;head();legend(null);}
  return{open,close,sub,fresh,on,keep};
})();

window.NvxTV={
  show(){root=$("cx");if(!root)return;isOpen=true;
    {const api={hideInd:()=>HIDE.ind,hideDraw:()=>HIDE.draw,unhideDraw:()=>{if(HIDE.draw)toggleHide("draw",false);},get P(){return P;},pc:()=>priceChart,main:()=>main,cache:()=>cache,step:()=>IVSEC[P.iv]||60,save,fmtP,colors};if(window.NvxDW)NvxDW.init(api);if(window.NvxST)NvxST.init(api);if(window.NvxSnow)NvxSnow.init(api);}
    if(!root.firstChild)skeleton();
    const want=new URLSearchParams(location.search).get("chart");if(want)P.sym=norm(want);
    $("tv-body").classList.toggle("wl-on",P.wl&&innerWidth>=860);
    if(innerWidth<700){try{root.scrollIntoView({block:"start"});}catch{}}
    paintIvs();buildCharts();fit();load(true);loadSnap();renderWL();
    document.querySelectorAll("#tv-sc [data-sc]").forEach(b=>b.classList.toggle("on",+b.dataset.sc===P.scale&&P.scale!==0));
    applyLook(false);
    LIVE.open();clearInterval(timer);timer=setInterval(()=>{if(!document.hidden){if(!LIVE.fresh()||Date.now()-restAt>20000){restAt=Date.now();load(false);}loadSnap();}},5000);
    clearInterval(tick);tick=setInterval(countdown,250);setTimeout(fit,200);},
  hide(){if(focusOn())focusMode(false);qsClose();isOpen=false;LIVE.close();clearInterval(timer);clearInterval(tick);timer=tick=null;token++;closePop();destroyCharts();},
  open(sym,iv){if(iv&&IVS.includes(iv)){P.iv=iv;}P.sym=norm(sym)||P.sym;save();if(typeof window.NvxSetTab==="function")window.NvxSetTab("chart");}
};
})();
