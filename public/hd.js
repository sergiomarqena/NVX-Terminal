/* HD view: the screener as a full-screen "market vortex", in the style of the reference video.
   The tunnel animation runs behind; every coin is a glowing node. Default layout: colour = price move over the chosen timeframe (green pump, red dump, white flat),
   size = how big the move is, distance from the centre = momentum (the hotter the coin, the closer to the middle). The old RSI layout (centre oversold, rim overbought) is one click away.
   Mouse wheel zooms at the cursor, drag pans, double-click resets (two-finger pinch on a phone). Angle = spread by volume rank so the field swirls like a vortex. Golden coins carry a gold star.
   HD has its own filters (the ⚙ Filters panel: Futures / Spot only / All, RSI zones, minimum volume, Golden only, hide big coins, search, labels,
   colour and size options, saved in this browser). It only shares the timeframe with the screener. BTC dumping shows as a warning chip, nothing is blocked.
   Hover a node for its card, click to open the chart. Esc closes. */
(()=>{
const $=id=>document.getElementById(id);
const view=$("hd-view"),btn=$("hd");if(!view||!btn)return;
const bgC=$("hd-bg"),cv=$("hd-cv"),ctx=cv.getContext("2d"),card=$("hd-card");
const ZC={overbought:[255,69,104],strong:[196,125,255],neutral:[196,208,228],weak:[48,200,186],oversold:[30,236,200],loading:[120,130,150]};
const GOLD=[255,200,70],TAU=Math.PI*2,GA=2.39996323;
const esc=s=>String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const reduce=matchMedia("(prefers-reduced-motion: reduce)");
let open=false,raf=0,W=0,H=0,dpr=1,tun=null,nodes=[],byId=new Map(),lastBuild=0,hover=null,mx=-1,my=-1,t0=0,hudAt=0,pinned=null,tf="4h",cx=0,cy=0,R0=0,R1=0,Z=1,PX=0,PY=0,Tspin=0,lastNow=0,dragged=false;
const sprites={};
/* ---- HD filters (own, saved in this browser) ---- */
const FDEF={mkt:"all",zones:{overbought:1,strong:1,neutral:1,weak:1,oversold:1},minVol:0,gold:false,hideBig:false,q:"",labels:"auto",colour:"move",sizeBy:"move",layout:"mom",v:2};
let F=JSON.parse(JSON.stringify(FDEF)),bigSet=null,maxMcap=1.5e9,total=0,shown=0,capped=false;
try{const s=JSON.parse(localStorage.getItem("nvx-hd")||"null");if(s&&typeof s==="object"){if(s.v!==2){delete s.colour;delete s.sizeBy;delete s.layout;}F={...F,...s,v:2,zones:{...F.zones,...(s.zones||{})}};}}catch{}
const saveF=()=>{try{localStorage.setItem("nvx-hd",JSON.stringify(F));}catch{}};
async function loadBig(){if(bigSet)return;try{const r=await fetch("/api/radar",{cache:"no-store"});if(r.ok){const d=await r.json();bigSet=new Set(d.bigList||[]);if(d.settings&&d.settings.maxMcap)maxMcap=d.settings.maxMcap;lastBuild=0;}}catch{}}
const lerp3=(a,b,t)=>a.map((v,i)=>Math.round(v+(b[i]-v)*t));
/* move colours: white = flat, green = pump, red = dump; "full" = the % move (per timeframe) that gets the full colour and the biggest dot */
const FULL={"5m":3,"15m":5,"1h":8,"4h":12,"1d":20},WHITE=[238,244,255],UPC=[30,236,120],DNC=[255,59,92],ZMAX=6;
function moveCol(mv,t){if(!Number.isFinite(mv))return ZC.loading;const full=FULL[t]||8,a=Math.abs(mv);if(a<Math.max(.12,full*.04))return WHITE;return lerp3(WHITE,mv>0?UPC:DNC,Math.min(1,.35+a/full*.65));}
const moveSize=(mv,t)=>Number.isFinite(mv)?2.2+6.3*Math.pow(Math.min(1,Math.abs(mv)/(FULL[t]||8)),.6):2;
const chgCol=ch=>!Number.isFinite(ch)?ZC.loading:ch>=0?lerp3(ZC.neutral,[30,236,150],Math.min(1,ch/12)):lerp3(ZC.neutral,[255,69,104],Math.min(1,-ch/12));
function sprite(rgb){const k=rgb.join(","),s=sprites[k];if(s)return s;const c=document.createElement("canvas");c.width=c.height=64;const g=c.getContext("2d"),r=g.createRadialGradient(32,32,0,32,32,32);
  r.addColorStop(0,"rgba("+k+",1)");r.addColorStop(.18,"rgba("+k+",.7)");r.addColorStop(.5,"rgba("+k+",.16)");r.addColorStop(1,"rgba("+k+",0)");g.fillStyle=r;g.fillRect(0,0,64,64);return sprites[k]=c;}

function size(){
  dpr=Math.min(devicePixelRatio||1,2);W=innerWidth;H=innerHeight;cv.width=Math.round(W*dpr);cv.height=Math.round(H*dpr);cv.style.width=W+"px";cv.style.height=H+"px";
  ctx.setTransform(dpr,0,0,dpr,0,0);cx=W/2;cy=H/2+4;R1=Math.min(W*.5,H)*(W<H?.46:.43);R0=R1*.07;
}
const rOf=rsi=>R0+(R1-R0)*Math.max(0,Math.min(100,rsi))/100;
const rM=z=>R0+(R1-R0)*Math.pow(1-Math.min(1,Math.abs(Number.isFinite(z)?z:0)/ZMAX),1.2);   // hotter coin = closer to the centre

/* ---- data -> nodes (rebuilt about every second; each node eases to its new radius so RSI changes glide) ---- */
function build(now){
  if(now-lastBuild<900)return;lastBuild=now;
  tf=$("tf")?$("tf").value:"4h";
  const gold=window.NvxGolden&&NvxGolden.list?new Set((NvxGolden.list()||[]).map(g=>g.symbol)):new Set();
  const q=F.q.trim().toLowerCase();
  let all=[...coins.values()].filter(c=>Number.isFinite(c.rsis&&c.rsis[tf]));total=all.length;
  let list=all.filter(c=>{
    if(F.mkt==="fut"&&!c.hasFutures)return false;if(F.mkt==="spot"&&c.hasFutures)return false;
    if(!F.zones[zone(c.rsis[tf])])return false;
    if((c.quoteVolume||0)<F.minVol)return false;
    if(F.gold&&!gold.has(c.symbol))return false;
    if(F.hideBig&&(c.mcap>0?c.mcap>maxMcap:bigSet&&bigSet.has(String(c.base||"").toUpperCase())))return false;
    if(q&&!(String(c.base||"").toLowerCase().includes(q)||String(c.name||"").toLowerCase().includes(q)))return false;
    return true;}).sort((a,b)=>(b.quoteVolume||0)-(a.quoteVolume||0));
  capped=list.length>900;list=list.slice(0,900);shown=list.length;
  const maxV=Math.max(1,...list.map(c=>c.quoteVolume||0)),seen=new Set();
  nodes=list.map((c,i)=>{
    seen.add(c.symbol);let n=byId.get(c.symbol);
    const m=c.mv&&c.mv[tf];
    if(!n){n={sym:c.symbol,r:0,ph:Math.random()*TAU,fresh:1};byId.set(c.symbol,n);}
    n.c=c;n.base=c.base;n.rsi=c.rsis[tf];n.mvp=m?m[0]:null;n.mz=m?m[1]:null;n.a0=i*GA;n.rank=i;n.z=zone(n.rsi);n.gold=gold.has(c.symbol);
    n.rt=F.layout==="rsi"?rOf(n.rsi):rM(n.mz);if(n.fresh){n.r=n.rt;n.fresh=0;}
    n.col=F.colour==="chg"?chgCol(c.change24h):F.colour==="zone"?ZC[n.z]||ZC.neutral:moveCol(n.mvp,tf);
    n.hit=!!q;
    n.s=F.sizeBy==="d24"?2+Math.min(5.5,Math.abs(Number.isFinite(c.change24h)?c.change24h:0)/20*5.5):F.sizeBy==="vol"?2+Math.min(5.5,Math.log10(1+(c.quoteVolume||0))/Math.log10(1+maxV)*5.5):moveSize(n.mvp,tf);return n;});
  [...nodes].sort((a,b)=>Math.abs(b.mz||0)-Math.abs(a.mz||0)).forEach((n,i)=>n.lr=F.layout==="rsi"?n.rank:i);
  for(const k of byId.keys())if(!seen.has(k))byId.delete(k);
  legend(list);
}
function legend(list){
  const cnt={overbought:0,strong:0,neutral:0,weak:0,oversold:0};list.forEach(c=>cnt[zone(c.rsis[tf])]++);
  const mc={up:0,flat:0,dn:0};nodes.forEach(n=>{const w=moveCol(n.mvp,tf);if(w===WHITE||w===ZC.loading)mc.flat++;else if(n.mvp>0)mc.up++;else mc.dn++;});
  const dot=(c,l,v)=>'<span><i style="background:rgb('+c+');box-shadow:0 0 8px rgb('+c+')"></i>'+l+' <b>'+v+'</b></span>';
  $("hd-legend").innerHTML=(F.colour==="move"?dot(UPC,"PUMPING",mc.up)+dot(WHITE,"FLAT",mc.flat)+dot(DNC,"DUMPING",mc.dn):["overbought","strong","neutral","weak","oversold"].map(z=>dot(ZC[z],z.toUpperCase(),cnt[z])).join(""))+(nodes.some(n=>n.gold)?'<span><i class="gold"></i>GOLDEN ✦</span>':"")+'<span id="hd-zl" class="hd-zl"></span>';
  const up=[...list].filter(c=>Number.isFinite(c.change24h)).sort((a,b)=>b.change24h-a.change24h).slice(0,10);
  const row=up.map(c=>'<span class="'+(c.change24h>=0?"up":"dn")+'"><b>'+esc(c.base)+'</b> '+(c.change24h>=0?"▲ +":"▼ ")+c.change24h.toFixed(1)+'%</span>').join("");
  $("hd-ticker").innerHTML='<div class="hd-tk"><em>TOP 24H</em>'+row+row+'</div>';
}
function hud(now){
  if(now-hudAt<1000)return;hudAt=now;
  const fx=window.NvxFx,m=fx?fx.mood():"neutral",c=fx?fx.rgb():[38,226,190],vals=nodes.map(n=>n.rsi),avg=vals.length?vals.reduce((a,b)=>a+b,0)/vals.length:0;
  view.style.setProperty("--hd","rgb("+c.join(",")+")");
  const bt=fx&&fx.btc?fx.btc():null;
  $("hd-mood").innerHTML='<small>MARKET MOOD</small><b>'+m.toUpperCase()+'</b><span>avg RSI '+avg.toFixed(1)+' · '+tf.toUpperCase()+' · '+shown+' of '+total+' coins'+(capped?' (top 900 by volume)':'')+'</span>'+
    (bt&&bt.on?'<em class="hd-btc">⚠ BTC dumping '+(bt.d1!=null?bt.d1.toFixed(1)+'% in 1 h':'')+' · warning only</em>':'');
  $("hd-clock").textContent=new Date().toLocaleTimeString([],{hour:"2-digit",minute:"2-digit",second:"2-digit"});
  const box=$("hd-tfs");if(!box.dataset.k){box.dataset.k=1;box.innerHTML=["5m","15m","1h","4h","1d"].map(t=>'<button type="button" data-tf="'+t+'">'+t.toUpperCase()+'</button>').join("");
    box.onclick=e=>{const b=e.target.closest("[data-tf]");if(!b)return;const sel=$("tf");sel.value=b.dataset.tf;sel.dispatchEvent(new Event("change",{bubbles:true}));lastBuild=0;};}
  box.querySelectorAll("button").forEach(b=>b.classList.toggle("on",b.dataset.tf===tf));
}

/* ---- drawing ---- */
function pos(n,T){
  const k=1-n.r/R1,a=n.a0+T*(.035+.11*k*k)+k*1.1;                   // inner coins orbit faster, outer arms trail
  return[cx+PX+Math.cos(a)*n.r*Z,cy+PY+Math.sin(a)*n.r*.94*Z];
}
function frame(t){
  raf=0;if(!open)return;
  const zl=$("hd-zl");if(zl){const s=Z!==1||PX||PY?"ZOOM "+Z.toFixed(1)+"× · double-click to reset":"scroll = zoom · drag = move (core stays centred)";if(zl.textContent!==s)zl.textContent=s;}
  const now=performance.now(),dtS=lastNow?Math.min(.1,(now-lastNow)/1000):0;lastNow=now;Tspin+=dtS/Math.max(1,Z*Z*.6);const T=Tspin,fx=window.NvxFx,col=fx?fx.rgb():[38,226,190],boost=fx?fx.boost():1,rgb=col.join(",");
  build(now);hud(now);
  ctx.clearRect(0,0,W,H);
  /* zone rings */
  ctx.lineWidth=1;
  const ox=cx+PX,oy=cy+PY,rings=F.layout==="rsi"?[[rOf(30),"RSI 30 · OVERSOLD","oversold"],[rOf(50),"RSI 50 · NEUTRAL","neutral"],[rOf(70),"RSI 70 · OVERBOUGHT","overbought"]]:[[rM(4.5),"HOT MOMENTUM","overbought"],[rM(2.5),"MOVING","strong"],[rM(1),"CALM","neutral"]];
  for(const[r0,lab,z]of rings){
    const r=r0*Z;ctx.strokeStyle="rgba("+ZC[z]+",.26)";ctx.setLineDash([2,7]);ctx.beginPath();ctx.arc(ox,oy,r,0,TAU);ctx.stroke();ctx.setLineDash([]);
    ctx.fillStyle="rgba("+ZC[z]+",.7)";ctx.font="600 10px ui-monospace,Menlo,Consolas,monospace";ctx.fillText(lab,ox+r*.7071+6,oy-r*.7071-4);
  }
  /* rotating HUD rings */
  for(let i=0;i<3;i++){const r=R1*(1.06+i*.055),dir=i%2?-1:1;ctx.strokeStyle="rgba("+rgb+","+(.5-i*.12)*Math.min(1,boost)+")";ctx.lineWidth=i===0?2:1;
    for(let s=0;s<4;s++){const a=T*.12*dir*(1+i*.4)+s*TAU/4+i;ctx.beginPath();ctx.arc(cx,cy,r,a,a+.8-i*.18);ctx.stroke();}}
  ctx.strokeStyle="rgba("+rgb+",.35)";ctx.lineWidth=1;
  for(let i=0;i<72;i++){const a=i/72*TAU+T*.02,l=i%6===0?10:4;ctx.beginPath();ctx.moveTo(cx+Math.cos(a)*R1*1.2,cy+Math.sin(a)*R1*1.2);ctx.lineTo(cx+Math.cos(a)*(R1*1.2+l),cy+Math.sin(a)*(R1*1.2+l));ctx.stroke();}
  /* centre */
  ctx.beginPath();ctx.arc(ox,oy,(R0*.8+Math.sin(T*2)*2)*Z,0,TAU);ctx.strokeStyle="rgba("+rgb+",.7)";ctx.lineWidth=1.5;ctx.stroke();
  ctx.drawImage(sprite(col),ox-R0*2*Z,oy-R0*2*Z,R0*4*Z,R0*4*Z);
  /* nodes */
  let best=null,bd=18*18;const placed=[];
  ctx.globalCompositeOperation="lighter";
  for(const n of nodes){
    n.r+=(n.rt-n.r)*.06;const[x,y]=pos(n,T);n.x=x;n.y=y;n.sz=n.s*Math.min(2.6,Math.sqrt(Z));
    const c=n.gold?GOLD:n.col||ZC.neutral,pulse=n.gold?1+.35*Math.sin(T*3+n.ph):1+.12*Math.sin(T*1.6+n.ph);
    const gs=n.sz*(n.gold?7:4.2)*pulse;ctx.globalAlpha=Math.min(1,(n.gold?.9:.55)*Math.min(1.4,boost));ctx.drawImage(sprite(c),x-gs,y-gs,gs*2,gs*2);
    const dx=x-mx,dy=y-my,d=dx*dx+dy*dy;if(d<bd){bd=d;best=n;}
  }
  ctx.globalAlpha=1;ctx.globalCompositeOperation="source-over";
  for(const n of nodes){const c=n.gold?GOLD:n.col||ZC.neutral;ctx.fillStyle="rgb("+c+")";ctx.beginPath();ctx.arc(n.x,n.y,n.sz*.55+(n.gold?1:0),0,TAU);ctx.fill();}
  hover=best||null;
  /* labels: golden, the most-traded, RSI extremes, and the hovered / pinned coin */
  ctx.font="600 11px ui-monospace,Menlo,Consolas,monospace";ctx.textBaseline="middle";
  const L=F.labels,zz=Z*Z,mom=F.layout!=="rsi",want=nodes.filter(n=>n===hover||n===pinned||n.hit||(L==="none"?false:L==="gold"?n.gold:L==="few"?n.gold||n.lr<6*zz:L==="many"?n.gold||n.lr<45*zz||(!mom&&(n.rsi>=70||n.rsi<=30)):n.gold||n.lr<16*zz||(!mom&&(n.rsi>=78||n.rsi<=18))));
  want.sort((a,b)=>(b===hover||b===pinned)-(a===hover||a===pinned)||b.gold-a.gold||a.lr-b.lr);
  for(const n of want){const w=ctx.measureText(n.base).width+14,x=n.x+8,y=n.y-9;
    if(!(n===hover||n===pinned)&&placed.some(p=>Math.abs(p[0]-x)<(p[2]+w)/2+4&&Math.abs(p[1]-y)<13))continue;placed.push([x+w/2,y,w]);
    ctx.fillStyle=n.gold?"rgb("+GOLD+")":"rgba(235,242,255,.92)";ctx.shadowColor="rgba(0,0,0,.9)";ctx.shadowBlur=4;ctx.fillText((n.gold?"✦ ":"")+n.base,x,y);ctx.shadowBlur=0;}
  const act=pinned||hover;
  if(act){ctx.strokeStyle="rgba(255,255,255,.9)";ctx.lineWidth=1.5;ctx.beginPath();ctx.arc(act.x,act.y,act.sz+6+Math.sin(T*6)*1.2,0,TAU);ctx.stroke();
    ctx.strokeStyle="rgba("+rgb+",.35)";ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(ox,oy);ctx.lineTo(act.x,act.y);ctx.stroke();}
  showCard(act);
  /* scan sweep + metallic corner brackets */
  const sy=((T%7)/7)*H;const g=ctx.createLinearGradient(0,sy-40,0,sy);g.addColorStop(0,"rgba("+rgb+",0)");g.addColorStop(1,"rgba("+rgb+",.1)");ctx.fillStyle=g;ctx.fillRect(0,sy-40,W,40);
  bracket(14,14,1,1);bracket(W-14,14,-1,1);bracket(14,H-14,1,-1);bracket(W-14,H-14,-1,-1);
  if(reduce.matches){setTimeout(()=>{if(open&&!raf)raf=requestAnimationFrame(frame);},1000);return;}
  raf=requestAnimationFrame(frame);
}
function bracket(x,y,sx,sy){
  const L=Math.min(90,W*.12),g=ctx.createLinearGradient(x,y,x+sx*L,y+sy*L);g.addColorStop(0,"rgba(235,242,255,.95)");g.addColorStop(.5,"rgba(150,165,190,.7)");g.addColorStop(1,"rgba(150,165,190,.1)");
  ctx.strokeStyle=g;ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(x,y+sy*L);ctx.lineTo(x,y);ctx.lineTo(x+sx*L,y);ctx.stroke();
  ctx.lineWidth=1;ctx.strokeStyle="rgba(190,205,230,.45)";for(let i=1;i<6;i++){ctx.beginPath();ctx.moveTo(x+sx*(L+i*7),y-2);ctx.lineTo(x+sx*(L+i*7),y+4);ctx.stroke();ctx.beginPath();ctx.moveTo(x-2,y+sy*(L+i*7));ctx.lineTo(x+4,y+sy*(L+i*7));ctx.stroke();}
}
/* ---- hover / pinned card ---- */
let cardFor=null,cardAt=0;
function showCard(n){
  if(!n){card.hidden=true;cardFor=null;return;}
  const now=performance.now();
  if(cardFor!==n.sym||now-cardAt>1000){cardFor=n.sym;cardAt=now;const c=n.c,chg=c.change24h,rs=c.rsis||{};
    const chips=["5m","15m","1h","4h","1d"].map(t=>{const v=rs[t];return '<span class="z-'+zone(v)+(t===tf?" cur":"")+'"><small>'+t.toUpperCase()+'</small><b>'+(v==null?"—":Math.round(v))+'</b></span>';}).join("");
    card.innerHTML='<div class="hd-ch"><b>'+(n.gold?"✦ ":"")+esc(n.base)+'</b><i class="z-'+n.z+'">'+n.rsi.toFixed(1)+'</i></div>'+(c.name?'<small>'+esc(c.name)+'</small>':"")+
      '<div class="hd-rows"><div><span>Price</span><b>$'+(typeof money==="function"?money(c.price):c.price)+'</b></div><div><span>24h</span><b class="'+(chg>=0?"up":"dn")+'">'+(Number.isFinite(chg)?(chg>=0?"+":"")+chg.toFixed(2)+"%":"—")+'</b></div>'+
      '<div><span>Move ('+tf.toUpperCase()+')</span><b class="'+(n.mvp>=0?"up":"dn")+'">'+(n.mvp==null?"—":(n.mvp>=0?"+":"")+n.mvp.toFixed(2)+"%")+'</b></div><div><span>Momentum</span><b>'+(n.mz==null?"—":Math.abs(n.mz).toFixed(1)+"σ")+'</b></div>'+
      '<div><span>Volume 24h</span><b>'+(typeof usdTick==="function"?usdTick(c.quoteVolume||0):c.quoteVolume)+'</b></div></div><div class="hd-chips">'+chips+'</div><button type="button" class="hd-open" data-open="'+esc(n.sym)+'">Open chart ›</button>';}
  card.hidden=false;const w=card.offsetWidth||230,h=card.offsetHeight||150;
  let x=n.x+16,y=n.y-h/2;if(x+w>W-10)x=n.x-w-16;y=Math.max(70,Math.min(H-h-50,y));card.style.transform="translate("+Math.round(x)+"px,"+Math.round(y)+"px)";
}
card.onclick=e=>{const b=e.target.closest("[data-open]");if(b&&typeof openDetail==="function"){openDetail(b.dataset.open);}};

/* ---- input ---- */
function pt(e){const r=cv.getBoundingClientRect();mx=e.clientX-r.left;my=e.clientY-r.top;}
/* zoom keeps the point under the cursor fixed; drag pans; two fingers pinch; double-click resets */
const clampZ=z=>Math.max(.5,Math.min(16,z));
/* the core stays locked at the centre: zoom is about the centre, and the view can only be dragged as far as the zoom needs (none at 1×) */
function clampPan(){const lim=R1*Math.max(0,Z-1)*.9,d=Math.hypot(PX,PY);if(d>lim){const k=d?lim/d:0;PX*=k;PY*=k;}}
function zoomAt(px,py,nz){nz=clampZ(nz);const k=nz/Z;PX*=k;PY*=k;Z=nz;clampPan();}
const ptrs=new Map();let pinch0=0,z0=1,dragFrom=null;
cv.addEventListener("wheel",e=>{e.preventDefault();pt(e);zoomAt(mx,my,Z*Math.exp(-Math.max(-300,Math.min(300,e.deltaY))*.0011));},{passive:false});
cv.addEventListener("pointermove",e=>{
  pt(e);if(e.pointerType==="mouse"&&!dragFrom)pinned=null;
  if(ptrs.has(e.pointerId))ptrs.set(e.pointerId,[e.clientX,e.clientY]);
  if(ptrs.size===2){const[a,b]=[...ptrs.values()],d=Math.hypot(a[0]-b[0],a[1]-b[1]);if(!pinch0){pinch0=d;z0=Z;}else{const r=cv.getBoundingClientRect();zoomAt((a[0]+b[0])/2-r.left,(a[1]+b[1])/2-r.top,z0*d/pinch0);}dragged=true;return;}
  if(dragFrom&&ptrs.size===1){const dx=e.clientX-dragFrom[0],dy=e.clientY-dragFrom[1];if(dragged||Math.hypot(dx,dy)>5){dragged=true;PX=dragFrom[2]+dx;PY=dragFrom[3]+dy;clampPan();cv.style.cursor="grabbing";}}
});
cv.addEventListener("pointerleave",e=>{if(e.pointerType==="mouse"&&!dragFrom){mx=my=-999;}});
cv.addEventListener("pointerdown",e=>{pt(e);ptrs.set(e.pointerId,[e.clientX,e.clientY]);try{cv.setPointerCapture(e.pointerId);}catch{}if(ptrs.size===1){dragFrom=[e.clientX,e.clientY,PX,PY];dragged=false;}else{dragFrom=null;pinch0=0;}});
const endPtr=e=>{ptrs.delete(e.pointerId);if(ptrs.size<2)pinch0=0;if(!ptrs.size){dragFrom=null;cv.style.cursor="";setTimeout(()=>{dragged=false;},0);}};
cv.addEventListener("pointerup",endPtr);cv.addEventListener("pointercancel",endPtr);
cv.addEventListener("dblclick",()=>{Z=1;PX=0;PY=0;});
cv.addEventListener("click",e=>{pt(e);if(dragged)return;
  const n=hover;if(!n){pinned=null;return;}
  if(e.pointerType==="touch"||e.detail===0||navigator.maxTouchPoints>0&&!matchMedia("(hover:hover)").matches){if(pinned===n&&typeof openDetail==="function")openDetail(n.sym);else pinned=n;}
  else if(typeof openDetail==="function")openDetail(n.sym);});

/* ---- filter panel ---- */
const fp=$("hd-fp"),fbtn=$("hd-f");
const ZN=["overbought","strong","neutral","weak","oversold"],VOLS=[[0,"Any"],[1e5,"$100K+"],[5e5,"$500K+"],[1e6,"$1M+"],[5e6,"$5M+"],[2e7,"$20M+"]];
const seg=(key,opts)=>'<div class="hd-seg">'+opts.map(([v,l])=>'<button type="button" data-k="'+key+'" data-v="'+v+'" class="'+(String(F[key])===String(v)?"on":"")+'">'+l+'</button>').join("")+'</div>';
function paintPanel(){
  fp.innerHTML='<div class="hd-fh"><b>FILTERS</b><span>'+shown+' of '+total+'</span></div>'+
    '<label>Market</label>'+seg("mkt",[["all","All"],["fut","Futures"],["spot","Spot only"]])+
    '<label>RSI zones ('+tf.toUpperCase()+')</label><div class="hd-seg wrap">'+ZN.map(z=>'<button type="button" data-z="'+z+'" class="'+(F.zones[z]?"on":"")+'" style="--zc:rgb('+ZC[z]+')">'+z+'</button>').join("")+'</div>'+
    '<label>Min 24h volume</label>'+seg("minVol",VOLS)+
    '<label>Search</label><input id="hd-q" type="search" placeholder="coin or name" value="'+esc(F.q)+'" autocomplete="off">'+
    '<div class="hd-tg"><button type="button" data-t="gold" class="'+(F.gold?"on":"")+'">✦ Golden only</button><button type="button" data-t="hideBig" class="'+(F.hideBig?"on":"")+'" title="Hides coins above the market-cap limit set in the Early Pump Radar settings">Hide big coins (mcap)</button></div>'+
    '<label>Labels</label>'+seg("labels",[["auto","Auto"],["few","Few"],["many","Many"],["gold","Golden"],["none","None"]])+
    '<label>Layout (distance from centre)</label>'+seg("layout",[["mom","Momentum"],["rsi","RSI"]])+
    '<label>Colour by</label>'+seg("colour",[["move","Pump / dump ("+tf.toUpperCase()+")"],["zone","RSI zone"],["chg","24h move"]])+
    '<label>Size by</label>'+seg("sizeBy",[["move","Move ("+tf.toUpperCase()+")"],["d24","24h move"],["vol","Volume"]])+
    '<button type="button" class="hd-reset" data-reset="1">Reset filters</button>';
  const q=$("hd-q");if(q)q.oninput=()=>{F.q=q.value;saveF();lastBuild=0;const c=fp.querySelector(".hd-fh span");if(c)c.textContent="…";setTimeout(()=>{const s=fp.querySelector(".hd-fh span");if(s)s.textContent=shown+" of "+total;},1100);};
}
fp.onclick=e=>{
  const b=e.target.closest("button");if(!b)return;
  if(b.dataset.k){F[b.dataset.k]=b.dataset.k==="minVol"?Number(b.dataset.v):b.dataset.v;}
  else if(b.dataset.z)F.zones[b.dataset.z]=F.zones[b.dataset.z]?0:1;
  else if(b.dataset.t)F[b.dataset.t]=!F[b.dataset.t];
  else if(b.dataset.reset)F=JSON.parse(JSON.stringify(FDEF));
  else return;
  saveF();lastBuild=0;if(F.hideBig)loadBig();build(performance.now());paintPanel();
};
fbtn.onclick=()=>{fp.hidden=!fp.hidden;if(!fp.hidden)paintPanel();};
['pointerdown','pointermove','click'].forEach(t=>fp.addEventListener(t,e=>e.stopPropagation()));

/* ---- open / close ---- */
function openHD(){
  if(open)return;open=true;view.hidden=false;document.body.classList.add("hd-on");
  try{if(!document.fullscreenElement&&document.documentElement.requestFullscreen)document.documentElement.requestFullscreen({navigationUI:"hide"}).catch(()=>{});}catch{}
  loadBig();size();if(window.NvxTunnel){tun=tun||NvxTunnel.make(bgC,{page:true});if(tun){tun.resize();tun.start();}}
  t0=performance.now();lastBuild=0;hudAt=0;pinned=null;mx=my=-999;Z=1;PX=0;PY=0;lastNow=0;raf=requestAnimationFrame(frame);
}
function closeHD(){
  if(!open)return;open=false;view.hidden=true;document.body.classList.remove("hd-on");card.hidden=true;if(raf)cancelAnimationFrame(raf);raf=0;if(tun)tun.stop();
  try{if(document.fullscreenElement&&document.exitFullscreen)document.exitFullscreen().catch(()=>{});}catch{}
}
btn.onclick=openHD;$("hd-x").onclick=closeHD;
addEventListener("keydown",e=>{if(e.key==="Escape"&&open&&!document.querySelector(".detail-drawer.open"))closeHD();});
addEventListener("resize",()=>{if(open){size();if(tun)tun.resize();}});
document.addEventListener("fullscreenchange",()=>{if(open&&!document.fullscreenElement&&matchMedia("(display-mode: fullscreen)").matches===false){/* leaving fullscreen with Esc keeps HD open */}});
window.NvxHD={open:openHD,close:closeHD,isOpen:()=>open,filters:()=>F,nodes:()=>nodes.map(n=>({sym:n.sym,x:n.x,y:n.y}))};
})();
