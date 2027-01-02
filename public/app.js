const TF=["1m","5m","15m","1h","4h","12h","1d","2d","3d","1w"];
const $=id=>document.getElementById(id);
const fmt=n=>{n=Number(n||0);return n>=1e9?(n/1e9).toFixed(2)+"B":n>=1e6?(n/1e6).toFixed(2)+"M":n>=1e3?(n/1e3).toFixed(1)+"K":n.toFixed(2);};
const money=n=>{n=Number(n||0);return n>=1000?n.toLocaleString(undefined,{maximumFractionDigits:2}):n.toLocaleString(undefined,{maximumFractionDigits:6});};
const zone=v=>v==null?"loading":v>=70?"overbought":v>=60?"strong":v<=30?"oversold":v<=40?"weak":"neutral";
const cls=v=>v>=70?"rsi-high":v>=60?"rsi-mid":v<=40?"rsi-low":"";
let coins=new Map(),universe=[],ws=null,selected=null,activeZones=new Set(),tableFilters=new Set(),scanProgress=0,renderTimer=null,tableLimit=100,health=null;
let watchlist=new Set(JSON.parse(localStorage.getItem("nvx-watchlist")||"[]"));
function marketFilter(list){const m=$("market").value;if(m==="top")return list.slice(0,60);if(m.startsWith("oi")){const n=Number(m.slice(2));return list.filter(c=>c.oiRank&&c.oiRank<=n);}return list;}
const BUILD=(document.querySelector('meta[name="nvx-build"]')||{}).content||"";
const note=(m,ms=7000)=>{if(window.NvxSound)NvxSound.toast("<b>"+m+"</b>",null,ms);};
/* a newer deploy than this page: reload once so the website and the installed app never run different versions */
function checkBuild(b){if(!b||!BUILD)return;let n=0;try{n=+sessionStorage.getItem("nvx-reload")||0;}catch{}
  if(b===BUILD){try{sessionStorage.removeItem("nvx-reload");}catch{}return;}
  if(n>=2)return;try{sessionStorage.setItem("nvx-reload",String(n+1));}catch{}note("New version available — updating…",3000);setTimeout(()=>location.reload(),1200);}
/* ---- Futures only: ONE switch (this toolbar button). The server stores it, so the screener, table, stats and every alert follow it, on every device ---- */
let futuresOnly=false;try{futuresOnly=localStorage.getItem("nvx-fut")==="1";}catch{}
function paintFut(){const b=$("fut");if(!b)return;b.classList.toggle("on",futuresOnly);b.setAttribute("aria-pressed",String(futuresOnly));b.textContent=futuresOnly?"✓ Futures only":"Futures only";}
function applyFutures(v){v=!!v;if(v===futuresOnly){paintFut();return;}futuresOnly=v;try{localStorage.setItem("nvx-fut",v?"1":"0");}catch{}paintFut();resetView();renderAll();}
let serverCfg={};
function paintSrc(){const b=$("src");if(!b)return;const f=(serverCfg.dataSource||"futures")!=="spot";b.classList.toggle("on",f);b.setAttribute("aria-pressed",String(f));b.textContent=f?"Data: Futures":"Data: Spot";}
async function toggleSource(){
  const to=(serverCfg.dataSource||"futures")==="spot"?"futures":"spot";let pin="";try{pin=localStorage.getItem("nvx-pin")||"";}catch{}
  if(serverCfg.alertsLocked){note("Set ALERT_PIN on the server to switch the data source.");return;}
  if(!pin){pin=(prompt("Enter your alert PIN once to switch the data source:")||"").trim();if(!pin)return;}
  if(!confirm("Switch the whole screener to "+(to==="spot"?"SPOT":"FUTURES (USDT perpetuals)")+" data? The RSI history reloads for a few minutes.")) return;
  try{const r=await fetch("/api/alerts/settings",{method:"PUT",headers:{"content-type":"application/json","x-alert-pin":pin},body:JSON.stringify({source:to})});
    if(r.status===401){try{localStorage.removeItem("nvx-pin");}catch{}note("Wrong PIN — data source not changed.");return;}
    if(!r.ok)throw Error("HTTP "+r.status);try{localStorage.setItem("nvx-pin",pin);}catch{}serverCfg.dataSource=to;paintSrc();note("Switching to "+to+" data — history reloading…");setTimeout(()=>location.reload(),1500);}
  catch{note("Could not reach the server — data source not changed.");}}
async function toggleFutures(){
  const want=!futuresOnly;let pin="";try{pin=localStorage.getItem("nvx-pin")||"";}catch{}
  if(serverCfg.alertsLocked){applyFutures(want);return;}                              // no alert PIN on the server: it can only be a view filter
  if(!pin){pin=(prompt("Enter your alert PIN once to change the Futures filter (it also controls your alerts):")||"").trim();if(!pin)return;}
  applyFutures(want);
  try{const r=await fetch("/api/alerts/settings",{method:"PUT",headers:{"content-type":"application/json","x-alert-pin":pin},body:JSON.stringify({futuresOnly:want})});
    if(r.status===401){applyFutures(!want);try{localStorage.removeItem("nvx-pin");}catch{}note("Wrong PIN — Futures filter not changed.");return;}
    if(!r.ok)throw Error("HTTP "+r.status);try{localStorage.setItem("nvx-pin",pin);}catch{}}
  catch{applyFutures(!want);note("Could not reach the server — Futures filter not changed.");}}
window.NvxFutures={get:()=>futuresOnly,apply:applyFutures};
/* ---- extra filters: market cap tier, minimum 24h volume, 24h move ---- */
const MC={mega:[1e10,0],large:[1e9,1e10],mid:[1e8,1e9],small:[1e7,1e8],micro:[0,1e7]};
const xf={mcap:"any",vol:0,chg:"any"};
function readFilters(){xf.mcap=$("f-mcap").value;xf.vol=Number($("f-vol").value)||0;xf.chg=$("f-chg").value;}
function passX(c){
  if(xf.mcap==="none"){if(c.mcap>0)return false;}
  else if(xf.mcap!=="any"){if(!(c.mcap>0))return false;const[lo,hi]=MC[xf.mcap];if(c.mcap<lo||(hi&&c.mcap>=hi))return false;}
  if(xf.vol&&(c.quoteVolume||0)<xf.vol)return false;
  if(xf.chg!=="any"){const g=c.change24h,t=Number(xf.chg.slice(1)),k=xf.chg[0];if(g==null||Number.isNaN(g))return false;if(k==="u"&&!(g>=t))return false;if(k==="d"&&!(g<=-t))return false;if(k==="m"&&!(Math.abs(g)>=t))return false;}
  return true;}
const filtersActive=()=>xf.mcap!=="any"||xf.vol>0||xf.chg!=="any";
/* ---- auto-save: every screen setting is remembered on this device and restored on the next visit ---- */
const PREF_KEY="nvx-prefs-v1";let prefT=0;
function savePrefs(){try{localStorage.setItem(PREF_KEY,JSON.stringify({tf:$("tf").value,market:$("market").value,xaxis:$("xaxis").value,mcap:$("f-mcap").value,vol:$("f-vol").value,chg:$("f-chg").value,zones:[...activeZones],table:[...tableFilters],sort:sortState}));}catch{}}
const savePrefsSoon=()=>{clearTimeout(prefT);prefT=setTimeout(savePrefs,150);};
function syncTableChips(){document.querySelectorAll("[data-table]").forEach(x=>x.classList.toggle("active",x.dataset.table==="all"?tableFilters.size===0:tableFilters.has(x.dataset.table)));}
function loadPrefs(){let p=null;try{p=JSON.parse(localStorage.getItem(PREF_KEY)||"null");}catch{}if(!p)return;
  const setSel=(id,v)=>{const el=$(id);if(el&&v!=null&&[...el.options].some(o=>o.value===String(v)||o.text===String(v)))el.value=[...el.options].find(o=>o.value===String(v)||o.text===String(v)).value;};
  setSel("tf",p.tf);setSel("market",p.market);setSel("xaxis",p.xaxis);setSel("f-mcap",p.mcap);setSel("f-vol",p.vol);setSel("f-chg",p.chg);
  const zs=["overbought","strong","neutral","weak","oversold"];activeZones=new Set((p.zones||[]).filter(z=>zs.includes(z)));
  const ts=["overbought","oversold","confluence","watchlist","golden"];tableFilters=new Set((p.table||[]).filter(t=>ts.includes(t)));
  if(p.sort&&(p.sort.key===null||COLS.some(c=>c.k===p.sort.key)))sortState={key:p.sort.key,dir:p.sort.dir===1?1:-1};
  readFilters();syncZoneChips();syncTableChips();document.querySelectorAll(".active-tf").forEach(x=>x.textContent=$("tf").value.toUpperCase());}
function coinList(){return marketFilter([...coins.values()].filter(c=>(!futuresOnly||c.hasFutures)&&passX(c)).sort((a,b)=>(b.quoteVolume||0)-(a.quoteVolume||0)));}
function visibleCoins(){let list=coinList();const tf=$("tf").value,q=$("search").value.trim().toUpperCase();if(q)list=list.filter(c=>c.symbol.includes(q)||c.base.includes(q));if(activeZones.size)list=list.filter(c=>activeZones.has(zone(c.rsis?.[tf])));return list;}
function setStatus(text,live=false){$("connection").classList.toggle("live",live);$("connection").innerHTML="<i></i> "+text;}
let lastMsg=Date.now();
function connect(){if(ws&&ws.readyState<=1)return;const proto=location.protocol==="https:"?"wss":"ws";ws=new WebSocket(proto+"://"+location.host+"/ws");ws.onopen=()=>{lastMsg=Date.now();setStatus("LIVE · WebSocket",true);};ws.onclose=()=>{setStatus("RECONNECTING");setTimeout(connect,2500);};ws.onerror=()=>ws.close();ws.onmessage=e=>{lastMsg=Date.now();let p;try{p=JSON.parse(e.data);}catch{return;}if(p.type==="hello"){checkBuild(p.data.build);if(p.data.settings)applyFutures(p.data.settings.futuresOnly);}if(p.type==="settings")applyFutures(p.data.futuresOnly);if(p.type==="listing"&&window.NvxTL)NvxTL.onListing(p.data.events||[]);if(p.type==="golden"&&window.NvxGolden)NvxGolden.onPush(p.data);if(p.type==="ai"&&window.NvxAI)NvxAI.onPush(p.data);if(p.type==="buyzone"&&window.NvxBZ)NvxBZ.onPush(p.data);if(p.type==="radar"&&window.NvxBZ)NvxBZ.onRadar(p.data);if(p.type==="market"){if(!p.data.delta){const keep=new Set((p.data.coins||[]).map(c=>c.symbol));for(const k of[...coins.keys()])if(!keep.has(k))coins.delete(k);}for(const k of p.data.removed||[])coins.delete(k);for(const c of p.data.coins||[])coins.set(c.symbol,c);setStatus(String(p.data.status||"").startsWith("LIVE")?"LIVE · MEXC "+((serverCfg.dataSource||"futures")==="spot"?"Spot":"Futures"):p.data.status,true);scheduleRender(true);}if(p.type==="coin"){coins.set(p.data.coin.symbol,p.data.coin);scheduleRender();}if(p.type==="alert"&&window.onServerAlert)window.onServerAlert(p.data);if(p.type==="tickers"){for(const t of p.data){const c=coins.get(t.symbol);if(c)coins.set(t.symbol,{...c,price:t.price,change24h:t.change24h,quoteVolume:t.quoteVolume,high24h:t.high24h,low24h:t.low24h,updatedAt:p.at});}renderTable();$("updated").textContent="Live "+new Date(p.at).toLocaleTimeString();}if(p.type==="newcoin"&&window.onNewCoins)window.onNewCoins(p.data.coins||[]);if(p.type==="progress"){scanProgress=p.data.percent; $("scan-meta").textContent="Loading RSI history "+scanProgress+"%";}if(p.type==="status")setStatus(p.data.status,String(p.data.status||"").startsWith("LIVE"));if(p.type==="connection")setStatus(p.data.status==="CONNECTED"?"LIVE · MEXC feed":"RECONNECTING…",p.data.status==="CONNECTED");if(p.type==="error")setStatus("FEED ERROR");};}
async function loadInitial(){const [u,s]=await Promise.all([fetch("/api/market/universe"),fetch("/api/market/snapshot")]);if(!u.ok||!s.ok)throw Error("Could not load market feed");const ud=await u.json(),sd=await s.json();universe=ud.symbols||[];{const keep=new Set((sd.coins||[]).map(c=>c.symbol));for(const k of[...coins.keys()])if(!keep.has(k))coins.delete(k);}for(const c of sd.coins||[])coins.set(c.symbol,c);$("scan-meta").textContent=(coins.size||0)+" live RSI markets · "+universe.length+" listed USDT pairs";renderAll();}
async function loadHealth(){try{const r=await fetch("/api/health");health=await r.json();renderMetrics();}catch{}}
function renderAll(plot=true){renderMetrics();if(plot)renderPlot();renderTable();if(selected&&$("detail").classList.contains("open"))renderDetail(selected);}
let renderPlotNext=false;function scheduleRender(plot=false){renderPlotNext=renderPlotNext||plot;if(renderTimer)return;renderTimer=setTimeout(()=>{renderTimer=null;const p=renderPlotNext;renderPlotNext=false;renderAll(p);},plot?500:350);}
function renderMetrics(){const tf=$("tf").value,list=coinList().filter(c=>Number.isFinite(c.rsis?.[tf]));if(!list.length)return;const vals=list.map(c=>c.rsis[tf]),avg=vals.reduce((a,b)=>a+b,0)/vals.length;const counts={overbought:0,strong:0,neutral:0,weak:0,oversold:0};vals.forEach(v=>counts[zone(v)]++);$("avg").textContent=avg.toFixed(0);$("avg-big").textContent=avg.toFixed(1);$("avg-zone").textContent=zone(avg).toUpperCase()+" ZONE";$("z-oversold").style.width=(counts.oversold/vals.length*100)+"%";$("z-neutral").style.width=((counts.weak+counts.neutral+counts.strong)/vals.length*100)+"%";$("z-overbought").style.width=(counts.overbought/vals.length*100)+"%";$("oversold-pct").textContent=(counts.oversold/vals.length*100).toFixed(1)+"%";$("neutral-pct").textContent=((counts.weak+counts.neutral+counts.strong)/vals.length*100).toFixed(1)+"%";$("overbought-pct").textContent=(counts.overbought/vals.length*100).toFixed(1)+"%";$("above50").textContent=(vals.filter(v=>v>50).length/vals.length*100).toFixed(0)+"%";$("above-count").textContent=vals.filter(v=>v>50).length+" / "+vals.length+" coins";for(const t of ["1h","4h","1d"]){const a=coinList().map(c=>c.rsis?.[t]).filter(Number.isFinite),p=a.length?a.filter(v=>v>50).length/a.length*100:0;$("bar-"+t).style.width=p+"%";$("pct-"+t).textContent=p.toFixed(0)+"%";}const sorted=[...list].sort((a,b)=>b.rsis[tf]-a.rsis[tf]);$("strongest").innerHTML=sorted.slice(0,3).map(c=>'<div class="strong" data-symbol="'+c.symbol+'">'+c.base+' <span>'+c.rsis[tf].toFixed(1)+'</span></div>').join("");$("weakest").innerHTML=sorted.slice(-3).reverse().map(c=>'<div class="weak" data-symbol="'+c.symbol+'">'+c.base+' <span>'+c.rsis[tf].toFixed(1)+'</span></div>').join("");$("bullish").textContent=coinList().filter(c=>c.divergence==="BULLISH").length;$("bearish").textContent=coinList().filter(c=>c.divergence==="BEARISH").length;document.querySelectorAll(".active-tf").forEach(x=>x.textContent=tf.toUpperCase());for(const z of Object.keys(counts))$("count-"+z).textContent=counts[z];$("count-all").textContent=vals.length;$("scan-meta").textContent=vals.length+" live RSI markets · "+universe.length+" listed USDT pairs"+(health?.openInterest?.matched?" · OI on "+health.openInterest.matched:"")+(health?.progress&&health.progress.percent<100?" · history "+health.progress.percent+"%":"");document.querySelectorAll("[data-symbol]").forEach(el=>{if(el.closest(".leaders"))el.onclick=()=>openDetail(el.dataset.symbol);});}
const PLOT_HINT="Zones: oversold ≤30 · weak 30–40 · neutral 40–60 · strong 60–70 · overbought ≥70";
const usdTick=v=>"$"+(v>=1e9?+(v/1e9).toFixed(2)+"B":v>=1e6?+(v/1e6).toFixed(2)+"M":v>=1e3?+(v/1e3).toFixed(2)+"K":+v.toFixed(2));
/* ---- scatter view: zoom / pan --------------------------------------------------------------
   `view` is the visible window as fractions of the full plot (x: data domain, y: RSI/100). Zooming is
   semantic: dots keep their size and labels are re-placed, so more names appear as you zoom in. */
const PL={W:1200,H:470,L:45,R:25,T:18,B:32};PL.iw=PL.W-PL.L-PL.R;PL.ih=PL.H-PL.T-PL.B;
let view={x0:0,x1:1,y0:0,y1:1},plotPts=[],plotRaf=0;
function clampView(){const f=(a,b)=>{const w=Math.min(1,b-a);a=Math.max(0,Math.min(a,1-w));return[a,a+w];};[view.x0,view.x1]=f(view.x0,view.x1);[view.y0,view.y1]=f(view.y0,view.y1);}
function schedulePlot(){if(!plotRaf)plotRaf=requestAnimationFrame(()=>{plotRaf=0;renderPlot();});}
/* ax/ay = anchor inside the plot area (0..1 from the left / top); f>1 zooms in */
function zoomView(ax,ay,f){const w=view.x1-view.x0,h=view.y1-view.y0,nw=Math.min(1,Math.max(.012,w/f)),nh=Math.min(1,Math.max(.02,h/f)),px=view.x0+ax*w,py=view.y1-ay*h;view.x0=px-ax*nw;view.x1=view.x0+nw;view.y1=py+ay*nh;view.y0=view.y1-nh;clampView();schedulePlot();}
/* dx/dy = finger movement as a fraction of the plot area */
function panView(dx,dy){const w=view.x1-view.x0,h=view.y1-view.y0;view.x0-=dx*w;view.x1-=dx*w;view.y0+=dy*h;view.y1+=dy*h;clampView();schedulePlot();}
function resetView(){view={x0:0,x1:1,y0:0,y1:1};schedulePlot();}
const hash01=t=>{let h=2166136261;for(let i=0;i<t.length;i++){h^=t.charCodeAt(i);h=Math.imul(h,16777619);}return(h>>>0)/4294967296;};
const niceStep=(span,target=8)=>{const raw=span/target,p=10**Math.floor(Math.log10(raw)),m=raw/p;return(m<1.5?1:m<3.5?2:m<7.5?5:10)*p;};
function renderPlot(){
  const svg=$("plot"),tf=$("tf").value,axis=$("xaxis").value,{W,H,L,R,T,B,iw,ih}=PL;
  let list=visibleCoins().filter(c=>Number.isFinite(c.rsis?.[tf])),noOi=[];
  const gapFn=axis==="oi"?c=>!(c.openInterest>0):axis==="mcap"?c=>!(c.mcap>0):null,gapName=axis==="mcap"?"MCAP":"OI";
  if(gapFn){noOi=list.filter(gapFn);list=list.filter(c=>!gapFn(c));}
  $("plot-hint").textContent=noOi.length?noOi.length+(axis==="mcap"?" coins have no market-cap data":" coins have no MEXC futures open interest")+" — they sit in the “No "+gapName+"” column on the left":PLOT_HINT;
  /* x scale: log10 for volume / open interest, robust to the long tail of tiny pairs (1st-99th percentile) */
  const rankMap=new Map([...coins.values()].sort((a,b)=>(b.quoteVolume||0)-(a.quoteVolume||0)).map((c,i)=>[c.symbol,i+1]));
  const xv=c=>axis==="change"?Number(c.change24h||0):axis==="rank"?rankMap.get(c.symbol)||1:axis==="oi"?Math.log10(Math.max(1,c.openInterest)):axis==="mcap"?Math.log10(Math.max(1,c.mcap||1)):Math.log10(Math.max(1,c.quoteVolume||1));
  let vals=list.map(xv);const sorted=[...vals].sort((a,b)=>a-b),q=p=>sorted.length?sorted[Math.min(sorted.length-1,Math.floor(p*(sorted.length-1)))]:0,logAxis=axis==="volume"||axis==="oi"||axis==="mcap";
  let min,max;
  if(axis==="change"){min=Math.min(-10,q(.01));max=Math.max(10,q(.99));}else if(axis==="rank"){min=1;max=Math.max(80,sorted.at(-1)||80);}else{min=q(.01)-.15;max=(sorted.at(-1)||12)+.15;if(max-min<1.5){min-=.75;max+=.75;}}
  /* coins that have no futures contract get their own column left of the real OI range (spread by a stable hash) */
  let band=null;
  if(noOi.length){const bw=Math.max(.9,(max-min)*.09),b0=min-bw-.25;band={b0,b1:b0+bw,oiMin:min};min=b0;list=list.concat(noOi);vals=vals.concat(noOi.map(c=>b0+bw*(.1+.8*hash01(c.symbol))));}
  const vw=view.x1-view.x0,vh=view.y1-view.y0,zoomed=vw<.999||vh<.999;
  const sx=f=>L+(f-view.x0)/vw*iw,sy=f=>T+(view.y1-f)/vh*ih,fxOf=v=>Math.max(0,Math.min(1,(v-min)/(max-min||1)));
  let out='<defs><clipPath id="plot-clip"><rect x="'+L+'" y="0" width="'+iw+'" height="'+(T+ih)+'"/></clipPath></defs><g clip-path="url(#plot-clip)">',axisOut="";
  const LT=document.documentElement.dataset.theme==="light",GRID=LT?"#a9b6c8":"#34404d",bands=[[70,100,"#ff4568","OVERBOUGHT"],[60,70,"#a85cf0","STRONG"],[40,60,LT?"#8795a8":"#35404c","NEUTRAL"],[30,40,LT?"#14a99b":"#0d7770","WEAK"],[0,30,LT?"#0e8c80":"#0b4945","OVERSOLD"]];
  for(const[a,b,color,label]of bands){const y0=sy(b/100),y1=sy(a/100),va=Math.max(T,y0),vb=Math.min(T+ih,y1);out+='<rect x="'+L+'" y="'+y0.toFixed(1)+'" width="'+iw+'" height="'+(y1-y0).toFixed(1)+'" fill="'+color+'" opacity=".19"/>';if(vb-va>16)out+='<text x="'+(W-R-8)+'" y="'+((va+vb)/2+4).toFixed(1)+'" text-anchor="end" class="plot-zone" fill="'+color+'">'+label+"</text>";}
  const ys=niceStep(vh*100,8);
  for(let v=Math.ceil(view.y0*100/ys-1e-9)*ys;v<=view.y1*100+1e-9;v+=ys){const y=sy(v/100).toFixed(1);out+='<line x1="'+L+'" x2="'+(W-R)+'" y1="'+y+'" y2="'+y+'" stroke="'+GRID+'" stroke-opacity=".48"/>';axisOut+='<text x="8" y="'+(+y+4)+'" class="plot-label">'+(+v.toFixed(1))+"</text>";}
  const dv0=min+view.x0*(max-min),dv1=min+view.x1*(max-min),ticks=[];
  if(logAxis){const span=dv1-dv0,mults=span>2.5?[1]:span>1?[1,2,5]:[1,2,3,4,5,6,7,8,9];for(let k=Math.floor(dv0);k<=Math.ceil(dv1);k++)for(const m of mults){const v=k+Math.log10(m);if(v>=dv0&&v<=dv1&&(!band||v>=band.oiMin))ticks.push([v,usdTick(m*10**k)]);}}
  else{const st=niceStep(dv1-dv0,8);for(let v=Math.ceil(dv0/st-1e-9)*st;v<=dv1+1e-9;v+=st)ticks.push([v,axis==="rank"?"#"+Math.round(v):(v>0?"+":"")+(+v.toFixed(2))+"%"]);}
  for(const[v,label]of ticks){const x=sx(fxOf(v)).toFixed(1);out+='<line x1="'+x+'" x2="'+x+'" y1="'+T+'" y2="'+(H-B)+'" stroke="'+GRID+'" stroke-opacity=".25"/>';axisOut+='<text x="'+x+'" y="'+(H-B+15)+'" text-anchor="middle" class="plot-label">'+label+"</text>";}
  if(band){const xa=sx(fxOf(band.b0)),xb=sx(fxOf(band.oiMin-.06)),lx=Math.max(L,xa),rx=Math.min(W-R,xb);if(rx>lx){out+='<rect x="'+lx.toFixed(1)+'" y="'+T+'" width="'+(rx-lx).toFixed(1)+'" height="'+ih+'" fill="#8da2bd" opacity=".07"/><line x1="'+xb.toFixed(1)+'" x2="'+xb.toFixed(1)+'" y1="'+T+'" y2="'+(H-B)+'" stroke="#8da2bd" stroke-opacity=".35" stroke-dasharray="4 4"/>';const cx=(lx+rx)/2;if(rx-lx>34)axisOut+='<text x="'+cx.toFixed(1)+'" y="'+(H-B+15)+'" text-anchor="middle" class="plot-label">No '+gapName+'</text>';}}
  const avg=list.length?list.reduce((a,c)=>a+c.rsis[tf],0)/list.length:50,ay=sy(avg/100),avgVisible=ay>=T&&ay<=T+ih;
  if(avgVisible)out+='<line x1="'+L+'" x2="'+(W-R)+'" y1="'+ay.toFixed(1)+'" y2="'+ay.toFixed(1)+'" stroke="'+(LT?"#4a5a70":"#d3dbe5")+'" stroke-dasharray="6 5"/><text x="'+(W-R-8)+'" y="'+(ay-7).toFixed(1)+'" text-anchor="end" class="plot-label">Average RSI: '+avg.toFixed(1)+"</text>";
  if(!list.length)out+='<text x="'+(W/2)+'" y="'+(H/2)+'" text-anchor="middle" class="plot-label">'+(coins.size?"No coins match this view yet":"Loading RSI history…")+"</text>";
  const pts=list.map((c,i)=>({c,x:sx(fxOf(vals[i])),y:sy(c.rsis[tf]/100),v:c.rsis[tf]})).filter(p=>p.x>=L-6&&p.x<=W-R+6&&p.y>=T-6&&p.y<=T+ih+6),dense=pts.length>150;
  /* greedy collision-free labelling: selected, extreme-RSI and most liquid coins get names first */
  const pri=p=>(p.c.symbol===selected?-1e9:0)+((p.v>=80||p.v<=25)?-1e6:0)+(rankMap.get(p.c.symbol)||9999),boxes=avgVisible?[{x1:W-R-150,x2:W-R-4,y1:ay-20,y2:ay+2}]:[],labeled=new Set(),maxLabels=dense?95:220;/* keep the Average RSI caption clear */
  for(const p of [...pts].sort((a,b)=>pri(a)-pri(b))){if(labeled.size>=maxLabels)break;const w=p.c.base.length*6.2+6,bx={x1:p.x-w/2,x2:p.x+w/2,y1:p.y-21,y2:p.y-6};if(bx.x2>W-4||bx.x1<L-4||bx.y1<2)continue;if(boxes.some(b=>bx.x1<b.x2&&bx.x2>b.x1&&bx.y1<b.y2&&bx.y2>b.y1))continue;boxes.push(bx);labeled.add(p.c.symbol);}
  const color=v=>{const z=zone(v);return z==="overbought"?"#ff4568":z==="strong"?"#c47dff":z==="weak"||z==="oversold"?"#25c4b7":LT?"#8493a8":"#a3afbf";};
  const gold=sym=>window.NvxGolden&&NvxGolden.has(sym),dot=(p,pulse)=>{const c=p.c,r=c.symbol===selected?8:dense?3.6:5.5;return '<circle class="plot-dot'+(pulse?" pulse":"")+'"'+(window.freshSymbols&&freshSymbols.has(c.symbol)?' stroke="#ffd447" stroke-width="2.2"':"")+' cx="'+p.x.toFixed(1)+'" cy="'+p.y.toFixed(1)+'" r="'+r+'" fill="'+color(p.v)+'"/>';};
  const lab=pts.filter(p=>labeled.has(p.c.symbol));
  if(dense)for(const p of pts)if(!labeled.has(p.c.symbol))out+=dot(p,false);
  for(const p of lab)out+='<line x1="'+p.x.toFixed(1)+'" x2="'+p.x.toFixed(1)+'" y1="'+(p.y+7)+'" y2="'+(H-B)+'" stroke="'+color(p.v)+'" opacity=".12" stroke-dasharray="3 4"/>';
  lab.forEach((p,i)=>{out+=dot(p,i<40)+'<text x="'+p.x.toFixed(1)+'" y="'+(p.y-10).toFixed(1)+'" text-anchor="middle" class="plot-label'+(gold(p.c.symbol)?" gold":"")+'">'+(gold(p.c.symbol)?"✦ ":"")+p.c.base+"</text>";});
  if(!dense)for(const p of pts)if(!labeled.has(p.c.symbol))out+=dot(p,false);
  svg.innerHTML=out+"</g>"+axisOut;plotPts=pts;
  $("zoom-level").textContent=(+(1/vw).toFixed(1))+"×";svg.classList.toggle("zoomed",zoomed);svg.style.touchAction=zoomed?"none":"pan-y";}
/* gestures: wheel / pinch zoom, drag to move, tap (or click) the nearest dot to open it */
(function bindPlotGestures(){
  const svg=$("plot"),pointers=new Map();let drag=null,pinch=null,moved=0,dragging=false;
  const geom=()=>{const r=svg.getBoundingClientRect();return{r,s:r.width/PL.W};};
  const toFrac=(cx,cy)=>{const{r,s}=geom();return{ax:Math.min(1,Math.max(0,((cx-r.left)/s-PL.L)/PL.iw)),ay:Math.min(1,Math.max(0,((cy-r.top)/s-PL.T)/PL.ih))};};
  svg.addEventListener("wheel",e=>{e.preventDefault();const{ax,ay}=toFrac(e.clientX,e.clientY);zoomView(ax,ay,Math.exp(-e.deltaY*(e.ctrlKey?.012:.0016)));},{passive:false});
  svg.addEventListener("dblclick",e=>{const{ax,ay}=toFrac(e.clientX,e.clientY);zoomView(ax,ay,2.2);});
  svg.addEventListener("pointerdown",e=>{if(e.pointerType==="mouse"&&e.button!==0)return;try{svg.setPointerCapture(e.pointerId);}catch{}pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(pointers.size===1){drag={x:e.clientX,y:e.clientY};moved=0;dragging=false;}
    else if(pointers.size===2){const[a,b]=[...pointers.values()];pinch={d:Math.hypot(a.x-b.x,a.y-b.y)||1,mx:(a.x+b.x)/2,my:(a.y+b.y)/2};drag=null;moved=99;}});
  svg.addEventListener("pointermove",e=>{if(!pointers.has(e.pointerId))return;pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});const{s}=geom();
    if(pointers.size>=2&&pinch){const[a,b]=[...pointers.values()],d=Math.hypot(a.x-b.x,a.y-b.y)||1,mx=(a.x+b.x)/2,my=(a.y+b.y)/2,{ax,ay}=toFrac(mx,my);zoomView(ax,ay,d/pinch.d);panView((mx-pinch.mx)/(s*PL.iw),(my-pinch.my)/(s*PL.ih));pinch={d,mx,my};}
    else if(drag){const dx=e.clientX-drag.x,dy=e.clientY-drag.y;moved+=Math.abs(dx)+Math.abs(dy);if(moved>6)dragging=true;if(dragging){panView(dx/(s*PL.iw),dy/(s*PL.ih));svg.classList.add("dragging");}drag.x=e.clientX;drag.y=e.clientY;}});
  const end=e=>{if(!pointers.has(e.pointerId))return;pointers.delete(e.pointerId);if(pointers.size<2)pinch=null;
    if(pointers.size===0){if(e.type==="pointerup"&&!dragging&&moved<=6)tapAt(e.clientX,e.clientY);drag=null;dragging=false;svg.classList.remove("dragging");}
    else if(pointers.size===1){const[p]=[...pointers.values()];drag={x:p.x,y:p.y};dragging=true;}};
  svg.addEventListener("pointerup",end);svg.addEventListener("pointercancel",end);
  function tapAt(cx,cy){const{r,s}=geom(),x=(cx-r.left)/s,y=(cy-r.top)/s;let best=null,bd=(18/s)**2;for(const p of plotPts){const d=(p.x-x)**2+(p.y-y)**2;if(d<bd){bd=d;best=p;}}if(best)openDetail(best.c.symbol);}
  /* mouse hover: rich card for the dot under the pointer (touch screens keep tap-to-open) */
  const hov=e=>{if(!window.NvxHover)return;if(e.pointerType!=="mouse"||e.buttons){NvxHover.hide();return;}const{r,s}=geom(),x=(e.clientX-r.left)/s,y=(e.clientY-r.top)/s;let best=null,bd=(13/s)**2;for(const p of plotPts){const d=(p.x-x)**2+(p.y-y)**2;if(d<bd){bd=d;best=p;}}best?NvxHover.show(best.c,e.clientX,e.clientY,$("tf").value):NvxHover.hide();};
  svg.addEventListener("pointermove",hov);svg.addEventListener("pointerleave",()=>window.NvxHover&&NvxHover.hide());svg.addEventListener("wheel",()=>window.NvxHover&&NvxHover.hide(),{passive:true});
  $("zoom-in").onclick=()=>zoomView(.5,.5,1.7);$("zoom-out").onclick=()=>zoomView(.5,.5,1/1.7);$("zoom-fit").onclick=resetView;
})();
const COLS=[{k:"rank",t:"#"},{k:"coin",t:"Coin"},{k:"price",t:"Price"},{k:"chg1h",t:"1h %"},{k:"chg24",t:"24h %"},{k:"oi",t:"Open interest"},{k:"mcap",t:"MCAP"},...TF.map(tf=>({k:"rsi:"+tf,t:"RSI "+(tf.endsWith("m")?tf:tf.toUpperCase())}))];
let sortState={key:null,dir:-1},fastCoins={};
const sortVal=(c,k)=>k==="coin"?c.base:k==="price"?c.price:k==="chg1h"?c.change1h:k==="chg24"?c.change24h:k==="oi"?c.openInterest:k==="mcap"?c.mcap:k.startsWith("rsi:")?c.rsis?.[k.slice(4)]:null;
/* click a header: highest first -> lowest first -> back to default (text columns start A-Z) */
function setSort(k){const first=k==="coin"?1:-1;if(sortState.key!==k)sortState={key:k,dir:first};else if(sortState.dir===first)sortState={key:k,dir:-first};else sortState={key:null,dir:-1};NvxChart.clearPreferred();tableLimit=100;renderHead();renderTable();savePrefs();}
function renderHead(){$("thead-row").innerHTML=COLS.map(c=>c.k==="rank"?"<th>#</th>":'<th data-sort="'+c.k+'" class="'+(sortState.key===c.k?"sorted":"")+'" title="Click: highest first · again: lowest first · again: clear">'+c.t+'<span class="arr">'+(sortState.key===c.k?(sortState.dir<0?"▼":"▲"):"")+"</span></th>").join("");}
$("thead-row").onclick=e=>{const th=e.target.closest("th[data-sort]");if(th)setSort(th.dataset.sort);};
let tableKey="";
function renderTable(){
  const q=$("search").value.trim().toUpperCase(),key=q+"|"+[...tableFilters].sort().join("+")+"|"+$("market").value+"|"+xf.mcap+xf.vol+xf.chg+futuresOnly;if(key!==tableKey){tableKey=key;tableLimit=100;}
  let list=coinList();if(q)list=list.filter(c=>c.symbol.includes(q)||c.base.includes(q));
  /* chips combine: Overbought + Oversold = either zone; Confluence and Watchlist narrow the result further */
  {const ob=tableFilters.has("overbought"),os=tableFilters.has("oversold");if(ob||os)list=list.filter(c=>(ob&&c.rsis?.["4h"]>=70)||(os&&c.rsis?.["4h"]<=30));if(tableFilters.has("confluence"))list=list.filter(c=>c.confluence==="BULLISH"||c.confluence==="BEARISH");if(tableFilters.has("watchlist"))list=list.filter(c=>watchlist.has(c.symbol));if(tableFilters.has("golden"))list=list.filter(c=>window.NvxGolden&&NvxGolden.has(c.symbol));}
  list=list.filter(c=>c.rsis&&Object.values(c.rsis).some(Number.isFinite));
  const sk=sortState.key;
  if(sk){const dir=sortState.dir;list.sort((a,b)=>{const x=sortVal(a,sk),y=sortVal(b,sk),nx=x==null||Number.isNaN(x),ny=y==null||Number.isNaN(y);if(nx&&ny)return 0;if(nx)return 1;if(ny)return-1;return(typeof x==="string"?x.localeCompare(y):x-y)*dir;});}
  else if($("market").value.startsWith("oi"))list.sort((a,b)=>(a.oiRank||1e9)-(b.oiRank||1e9));
  const total=list.length,shown=list.slice(0,tableLimit),sc=k=>sk===k?" col-sorted":"";
  $("rows").innerHTML=shown.map((c,i)=>{const rsiCells=TF.map(tf=>{const v=c.rsis?.[tf];return '<td class="rsi-cell '+(v==null?"":cls(v))+sc("rsi:"+tf)+'">'+(v==null?"—":v.toFixed(1))+'<i><span style="width:'+(v||0)+'%"></span></i></td>';}).join("");return '<tr><td>'+(i+1)+'</td><td><div class="coin-cell" data-symbol="'+c.symbol+'"><button class="star '+(watchlist.has(c.symbol)?"on":"")+'" data-star="'+c.symbol+'">★</button><b>'+c.base+'</b><small>'+c.symbol+'</small></div></td><td class="price'+sc("price")+'">'+money(c.price)+'</td><td class="'+(c.change1h>=0?"pos":"neg")+sc("chg1h")+'">'+(c.change1h==null?"—":c.change1h.toFixed(2)+"%")+'</td><td class="'+(c.change24h>=0?"pos":"neg")+sc("chg24")+'">'+(c.change24h||0).toFixed(2)+'%</td><td class="'+sc("oi").trim()+'">'+(c.openInterest?"$"+fmt(c.openInterest):"—")+'</td><td class="'+sc("mcap").trim()+'">'+(c.mcap?"$"+fmt(c.mcap):"—")+"</td>"+rsiCells+"</tr>";}).join("")||'<tr><td colspan="16" class="empty">Waiting for RSI history or no coins match this filter.</td></tr>';
  let meta=total+" live coins · 10 timeframes · MEXC "+((serverCfg.dataSource||"futures")==="spot"?"Spot":"Futures");
  if(sk){const col=COLS.find(c=>c.k===sk);meta+=" · sorted by "+col.t+(sortState.dir<0?" ▼ high→low":" ▲ low→high");}
  if(total>shown.length)meta+=" · showing "+shown.length;$("table-meta").textContent=meta;
  const more=$("more-rows");more.hidden=total<=shown.length;more.textContent="Show "+Math.min(100,total-shown.length)+" more";
  $("rows").querySelectorAll("[data-symbol]").forEach(n=>n.addEventListener("click",()=>openDetail(n.dataset.symbol)));$("rows").querySelectorAll("[data-star]").forEach(n=>n.addEventListener("click",e=>{e.stopPropagation();const s=n.dataset.star;watchlist.has(s)?watchlist.delete(s):watchlist.add(s);localStorage.setItem("nvx-watchlist",JSON.stringify([...watchlist]));renderTable();}));}
renderHead();
/* The drawer shell is built once per coin; only #detail-top is refreshed on every market update so the
   chart, the backtest result and the buttons survive live re-renders. */
let detailSymbol=null;
function renderDetail(symbol){const c=coins.get(symbol),top=$("detail-top");if(!c||!top)return;
  top.innerHTML='<h2>'+c.base+' <small>'+symbol+'</small></h2><div class="detail-price">'+money(c.price)+'</div><p class="'+(c.change24h>=0?"pos":"neg")+'">'+(c.change24h||0).toFixed(2)+'% · 24h</p><div class="detail-grid"><div class="detail-box"><small>24h quote volume</small><b>$'+fmt(c.quoteVolume)+'</b></div><div class="detail-box"><small>Open interest</small><b>'+(c.openInterest?"$"+fmt(c.openInterest):"—")+'</b></div><div class="detail-box"><small>Market cap'+(c.mcapRank?" · #"+c.mcapRank:"")+'</small><b>'+(c.mcap?"$"+fmt(c.mcap):"—")+'</b></div></div><h3>RSI 14 by timeframe</h3>'+TF.map(tf=>{const v=c.rsis?.[tf];return '<div class="mini-bars"><div><span>'+tf+'</span><i><b style="width:'+(v||0)+'%;background:'+(v>=70?"#ff4568":v<=30?"#25c4b7":"#91a0b4")+'"></b></i><em>'+(v==null?"—":v.toFixed(1))+'</em></div></div>';}).join("")+'<p class="muted">Structure: '+c.confluence+' · Divergence: '+c.divergence+'</p>';
  const w=$("detail-watch");if(w)w.textContent=(watchlist.has(symbol)?"Remove from":"Add to")+" watchlist ★";
  const g=$("detail-golden");if(g)g.textContent=(window.NvxGolden&&NvxGolden.has(symbol)?"In Golden ✦ · remove":"Add to Golden ✦");}
function buildDetailShell(symbol){
  $("detail-body").innerHTML='<div id="detail-top"></div><div class="detail-actions"><button class="btn primary" id="detail-watch"></button><button class="btn btn-gold" id="detail-golden" type="button"></button><button class="btn" id="run-backtest">Run RSI backtest</button></div><div id="backtest-result" class="backtest-result" hidden></div><div id="chart-box" class="chart-box"></div>';
  $("detail-golden").onclick=()=>{if(window.NvxGolden)NvxGolden.toggle(symbol);};
  $("detail-watch").onclick=()=>{watchlist.has(symbol)?watchlist.delete(symbol):watchlist.add(symbol);localStorage.setItem("nvx-watchlist",JSON.stringify([...watchlist]));renderDetail(symbol);renderTable();};
  $("run-backtest").onclick=async()=>{const box=$("backtest-result");box.hidden=false;box.textContent="Running historical simulation…";try{const r=await fetch("/api/backtest?symbol="+encodeURIComponent(symbol)+"&timeframe=4h");const d=await r.json();if(!r.ok)throw Error(d.error||"Backtest failed");box.innerHTML="<b>"+d.trades+" trades · "+(d.winRate==null?"—":d.winRate.toFixed(1)+"% win rate")+"</b><p>Net: "+d.netReturnPct.toFixed(2)+"% · Max drawdown: "+d.maxDrawdownPct.toFixed(2)+"%</p><small>"+d.disclaimer+"</small>";}catch(e){box.textContent=e.message;}};}
/* chart interval: a button you picked > the RSI column you are sorting by > the screener timeframe */
function pickChartInterval(){const ok=["1m","5m","15m","1h","4h","1d","1w"],map={"12h":"4h","2d":"1d","3d":"1d"},sorted=sortState.key?.startsWith("rsi:")?sortState.key.slice(4):null;let tf=NvxChart.preferred()||sorted||$("tf").value;tf=map[tf]||tf;return ok.includes(tf)?tf:"15m";}
function openDetail(s){selected=s;$("detail").classList.add("open");if(detailSymbol!==s){detailSymbol=s;buildDetailShell(s);NvxChart.show(s,pickChartInterval());}renderDetail(s);renderPlot();}
function closeDetail(){$("detail").classList.remove("open");selected=null;detailSymbol=null;NvxChart.hide();renderPlot();}
$("tf").onchange=()=>{NvxChart.clearPreferred();renderAll();savePrefs();};$("search").oninput=()=>renderAll();$("market").onchange=()=>{resetView();renderAll();savePrefs();};$("xaxis").onchange=()=>{resetView();savePrefs();};$("view").onchange=renderPlot;$("more-rows").onclick=()=>{tableLimit+=100;renderTable();};$("refresh").onclick=async()=>{ $("refresh").textContent="Refreshing…";try{await loadInitial();}catch(e){$("scan-meta").textContent=e.message;}finally{$("refresh").textContent="↻ Refresh";}};$("reset").onclick=()=>{$("search").value="";$("xaxis").value="volume";$("market").value="all";$("tf").value="4h";$("f-mcap").value="any";$("f-vol").value="0";$("f-chg").value="any";readFilters();activeZones.clear();tableFilters.clear();syncTableChips();syncZoneChips();sortState={key:null,dir:-1};renderHead();resetView();renderAll();savePrefs();};$("close-detail").onclick=closeDetail;/* zone chips are toggles: tap Strong, then Overbought to see both; "All" (or deselecting everything) clears */
function syncZoneChips(){document.querySelectorAll("[data-zone]").forEach(x=>x.classList.toggle("active",x.dataset.zone==="all"?activeZones.size===0:activeZones.has(x.dataset.zone)));}
document.querySelectorAll("[data-zone]").forEach(b=>b.onclick=()=>{const z=b.dataset.zone;if(z==="all")activeZones.clear();else activeZones.has(z)?activeZones.delete(z):activeZones.add(z);syncZoneChips();renderPlot();savePrefs();});
document.querySelectorAll("[data-table]").forEach(b=>b.onclick=()=>{const k=b.dataset.table;if(k==="all")tableFilters.clear();else tableFilters.has(k)?tableFilters.delete(k):tableFilters.add(k);document.querySelectorAll("[data-table]").forEach(x=>x.classList.toggle("active",x.dataset.table==="all"?tableFilters.size===0:tableFilters.has(x.dataset.table)));renderTable();savePrefs();});$("copy").onclick=async()=>{try{const blob=new Blob([$("plot").outerHTML],{type:"image/svg+xml"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="nordvex-rsi-heatmap.svg";a.click();URL.revokeObjectURL(url);$("copy").textContent="Saved SVG";setTimeout(()=>$("copy").textContent="▣ Export SVG",1500);}catch{$("copy").textContent="Export failed";}};
for(const id of["f-mcap","f-vol","f-chg"])$(id).onchange=()=>{readFilters();resetView();renderAll();savePrefs();};
$("f-clear").onclick=()=>{$("f-mcap").value="any";$("f-vol").value="0";$("f-chg").value="any";readFilters();resetView();renderAll();savePrefs();};
loadPrefs();renderHead();
$("fut").onclick=toggleFutures;paintFut();$("src").onclick=toggleSource;paintSrc();
/* phones and installed web apps freeze background tabs: when the page comes back, or the feed went quiet, re-sync instead of showing stale/blank RSI */
setInterval(()=>{if(ws&&ws.readyState===1&&Date.now()-lastMsg>45000)try{ws.close();}catch{}},10000);
document.addEventListener("visibilitychange",()=>{if(document.hidden)return;if(!ws||ws.readyState>1)connect();if(Date.now()-lastMsg>20000||!ws||ws.readyState!==1){loadInitial().catch(()=>{});try{if(ws&&ws.readyState===1&&Date.now()-lastMsg>45000)ws.close();}catch{}}});
addEventListener("online",()=>{if(!ws||ws.readyState>1)connect();loadInitial().catch(()=>{});});
(async()=>{connect();try{const cfg=await fetch("/api/config").then(r=>r.json());serverCfg=cfg;paintSrc();checkBuild(cfg.build);if(typeof cfg.futuresOnly==="boolean")applyFutures(cfg.futuresOnly);fastCoins=cfg.fastCoins||{};await loadInitial();await loadHealth();setInterval(loadHealth,15000);
  const want=(new URLSearchParams(location.search).get("coin")||"").toUpperCase();if(want&&coins.has(want)){openDetail(want);try{history.replaceState(null,"",location.pathname);}catch{}}}catch(e){setStatus("WAITING FOR DATA");$("scan-meta").textContent=e.message;setTimeout(loadInitial,5000);}})();
