/* HD view: the screener as a full-screen "market vortex", in the style of the reference video.
   The tunnel animation runs behind; every coin is a glowing node. Distance from the centre = RSI (centre oversold, rim overbought),
   angle = spread by volume rank so the field swirls like a vortex, size = 24h volume, colour = RSI zone. Golden coins carry a gold star.
   It shows the same coins, timeframe and filters as the screener. Hover a node for its card, click to open the chart. Esc closes. */
(()=>{
const $=id=>document.getElementById(id);
const view=$("hd-view"),btn=$("hd");if(!view||!btn)return;
const bgC=$("hd-bg"),cv=$("hd-cv"),ctx=cv.getContext("2d"),card=$("hd-card");
const ZC={overbought:[255,69,104],strong:[255,164,50],neutral:[196,208,228],weak:[48,200,186],oversold:[30,236,200],loading:[120,130,150]};
const GOLD=[255,200,70],TAU=Math.PI*2,GA=2.39996323;
const esc=s=>String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const reduce=matchMedia("(prefers-reduced-motion: reduce)");
let open=false,raf=0,W=0,H=0,dpr=1,tun=null,nodes=[],byId=new Map(),lastBuild=0,hover=null,mx=-1,my=-1,t0=0,hudAt=0,pinned=null,tf="4h",cx=0,cy=0,R0=0,R1=0;
const sprites={};
function sprite(rgb){const k=rgb.join(","),s=sprites[k];if(s)return s;const c=document.createElement("canvas");c.width=c.height=64;const g=c.getContext("2d"),r=g.createRadialGradient(32,32,0,32,32,32);
  r.addColorStop(0,"rgba("+k+",1)");r.addColorStop(.18,"rgba("+k+",.7)");r.addColorStop(.5,"rgba("+k+",.16)");r.addColorStop(1,"rgba("+k+",0)");g.fillStyle=r;g.fillRect(0,0,64,64);return sprites[k]=c;}

function size(){
  dpr=Math.min(devicePixelRatio||1,2);W=innerWidth;H=innerHeight;cv.width=Math.round(W*dpr);cv.height=Math.round(H*dpr);cv.style.width=W+"px";cv.style.height=H+"px";
  ctx.setTransform(dpr,0,0,dpr,0,0);cx=W/2;cy=H/2+4;R1=Math.min(W*.5,H)*(W<H?.46:.43);R0=R1*.07;
}
const rOf=rsi=>R0+(R1-R0)*Math.max(0,Math.min(100,rsi))/100;

/* ---- data -> nodes (rebuilt about every second; each node eases to its new radius so RSI changes glide) ---- */
function build(now){
  if(now-lastBuild<900)return;lastBuild=now;
  tf=$("tf")?$("tf").value:"4h";
  const list=(typeof coinList==="function"?coinList():[...coins.values()]).filter(c=>Number.isFinite(c.rsis&&c.rsis[tf])).slice(0,700);
  const gold=window.NvxGolden&&NvxGolden.list?new Set((NvxGolden.list()||[]).map(g=>g.symbol)):new Set();
  const maxV=Math.max(1,...list.map(c=>c.quoteVolume||0)),seen=new Set();
  nodes=list.map((c,i)=>{
    seen.add(c.symbol);let n=byId.get(c.symbol);
    if(!n){n={sym:c.symbol,r:rOf(c.rsis[tf]),ph:Math.random()*TAU};byId.set(c.symbol,n);}
    n.c=c;n.base=c.base;n.rsi=c.rsis[tf];n.rt=rOf(n.rsi);n.a0=i*GA;n.rank=i;n.z=zone(n.rsi);n.gold=gold.has(c.symbol);
    n.s=2+Math.min(5.5,Math.log10(1+(c.quoteVolume||0))/Math.log10(1+maxV)*5.5);return n;});
  for(const k of byId.keys())if(!seen.has(k))byId.delete(k);
  legend(list);
}
function legend(list){
  const cnt={overbought:0,strong:0,neutral:0,weak:0,oversold:0};list.forEach(c=>cnt[zone(c.rsis[tf])]++);
  $("hd-legend").innerHTML=["overbought","strong","neutral","weak","oversold"].map(z=>'<span><i style="background:rgb('+ZC[z]+');box-shadow:0 0 8px rgb('+ZC[z]+')"></i>'+z.toUpperCase()+' <b>'+cnt[z]+'</b></span>').join("")+(nodes.some(n=>n.gold)?'<span><i class="gold"></i>GOLDEN ✦</span>':"");
  const up=[...list].filter(c=>Number.isFinite(c.change24h)).sort((a,b)=>b.change24h-a.change24h).slice(0,10);
  const row=up.map(c=>'<span class="'+(c.change24h>=0?"up":"dn")+'"><b>'+esc(c.base)+'</b> '+(c.change24h>=0?"▲ +":"▼ ")+c.change24h.toFixed(1)+'%</span>').join("");
  $("hd-ticker").innerHTML='<div class="hd-tk"><em>TOP 24H</em>'+row+row+'</div>';
}
function hud(now){
  if(now-hudAt<1000)return;hudAt=now;
  const fx=window.NvxFx,m=fx?fx.mood():"neutral",c=fx?fx.rgb():[38,226,190],vals=nodes.map(n=>n.rsi),avg=vals.length?vals.reduce((a,b)=>a+b,0)/vals.length:0;
  view.style.setProperty("--hd","rgb("+c.join(",")+")");
  $("hd-mood").innerHTML='<small>MARKET MOOD</small><b>'+m.toUpperCase()+'</b><span>avg RSI '+avg.toFixed(1)+' · '+tf.toUpperCase()+' · '+nodes.length+' coins</span>';
  $("hd-clock").textContent=new Date().toLocaleTimeString([],{hour:"2-digit",minute:"2-digit",second:"2-digit"});
  const box=$("hd-tfs");if(!box.dataset.k){box.dataset.k=1;box.innerHTML=["5m","15m","1h","4h","1d"].map(t=>'<button type="button" data-tf="'+t+'">'+t.toUpperCase()+'</button>').join("");
    box.onclick=e=>{const b=e.target.closest("[data-tf]");if(!b)return;const sel=$("tf");sel.value=b.dataset.tf;sel.dispatchEvent(new Event("change",{bubbles:true}));lastBuild=0;};}
  box.querySelectorAll("button").forEach(b=>b.classList.toggle("on",b.dataset.tf===tf));
}

/* ---- drawing ---- */
function pos(n,T){
  const k=1-n.r/R1,a=n.a0+T*(.035+.11*k*k)+k*1.1;                   // inner coins orbit faster, outer arms trail
  return[cx+Math.cos(a)*n.r,cy+Math.sin(a)*n.r*.94];
}
function frame(t){
  raf=0;if(!open)return;
  const now=performance.now(),T=(now-t0)/1000,fx=window.NvxFx,col=fx?fx.rgb():[38,226,190],boost=fx?fx.boost():1,rgb=col.join(",");
  build(now);hud(now);
  ctx.clearRect(0,0,W,H);
  /* zone rings */
  ctx.lineWidth=1;
  for(const[v,lab,z]of[[30,"30 · OVERSOLD","oversold"],[50,"50 · NEUTRAL","neutral"],[70,"70 · OVERBOUGHT","overbought"]]){
    const r=rOf(v);ctx.strokeStyle="rgba("+ZC[z]+",.26)";ctx.setLineDash([2,7]);ctx.beginPath();ctx.arc(cx,cy,r,0,TAU);ctx.stroke();ctx.setLineDash([]);
    ctx.fillStyle="rgba("+ZC[z]+",.7)";ctx.font="600 10px ui-monospace,Menlo,Consolas,monospace";ctx.fillText("RSI "+lab,cx+r*.7071+6,cy-r*.7071-4);
  }
  /* rotating HUD rings */
  for(let i=0;i<3;i++){const r=R1*(1.06+i*.055),dir=i%2?-1:1;ctx.strokeStyle="rgba("+rgb+","+(.5-i*.12)*Math.min(1,boost)+")";ctx.lineWidth=i===0?2:1;
    for(let s=0;s<4;s++){const a=T*.12*dir*(1+i*.4)+s*TAU/4+i;ctx.beginPath();ctx.arc(cx,cy,r,a,a+.8-i*.18);ctx.stroke();}}
  ctx.strokeStyle="rgba("+rgb+",.35)";ctx.lineWidth=1;
  for(let i=0;i<72;i++){const a=i/72*TAU+T*.02,l=i%6===0?10:4;ctx.beginPath();ctx.moveTo(cx+Math.cos(a)*R1*1.2,cy+Math.sin(a)*R1*1.2);ctx.lineTo(cx+Math.cos(a)*(R1*1.2+l),cy+Math.sin(a)*(R1*1.2+l));ctx.stroke();}
  /* centre */
  ctx.beginPath();ctx.arc(cx,cy,R0*.8+Math.sin(T*2)*2,0,TAU);ctx.strokeStyle="rgba("+rgb+",.7)";ctx.lineWidth=1.5;ctx.stroke();
  ctx.drawImage(sprite(col),cx-R0*2,cy-R0*2,R0*4,R0*4);
  /* nodes */
  let best=null,bd=18*18;const placed=[];
  ctx.globalCompositeOperation="lighter";
  for(const n of nodes){
    n.r+=(n.rt-n.r)*.06;const[x,y]=pos(n,T);n.x=x;n.y=y;
    const c=n.gold?GOLD:ZC[n.z]||ZC.neutral,pulse=n.gold?1+.35*Math.sin(T*3+n.ph):1+.12*Math.sin(T*1.6+n.ph);
    const gs=n.s*(n.gold?7:4.2)*pulse;ctx.globalAlpha=Math.min(1,(n.gold?.9:.55)*Math.min(1.4,boost));ctx.drawImage(sprite(c),x-gs,y-gs,gs*2,gs*2);
    const dx=x-mx,dy=y-my,d=dx*dx+dy*dy;if(d<bd){bd=d;best=n;}
  }
  ctx.globalAlpha=1;ctx.globalCompositeOperation="source-over";
  for(const n of nodes){const c=n.gold?GOLD:ZC[n.z]||ZC.neutral;ctx.fillStyle="rgb("+c+")";ctx.beginPath();ctx.arc(n.x,n.y,n.s*.55+(n.gold?1:0),0,TAU);ctx.fill();}
  hover=best||null;
  /* labels: golden, the most-traded, RSI extremes, and the hovered / pinned coin */
  ctx.font="600 11px ui-monospace,Menlo,Consolas,monospace";ctx.textBaseline="middle";
  const want=nodes.filter(n=>n.gold||n.rank<16||n.rsi>=78||n.rsi<=18||n===hover||n===pinned);
  want.sort((a,b)=>(b===hover||b===pinned)-(a===hover||a===pinned)||b.gold-a.gold||a.rank-b.rank);
  for(const n of want){const w=ctx.measureText(n.base).width+14,x=n.x+8,y=n.y-9;
    if(!(n===hover||n===pinned)&&placed.some(p=>Math.abs(p[0]-x)<(p[2]+w)/2+4&&Math.abs(p[1]-y)<13))continue;placed.push([x+w/2,y,w]);
    ctx.fillStyle=n.gold?"rgb("+GOLD+")":"rgba(235,242,255,.92)";ctx.shadowColor="rgba(0,0,0,.9)";ctx.shadowBlur=4;ctx.fillText((n.gold?"✦ ":"")+n.base,x,y);ctx.shadowBlur=0;}
  const act=pinned||hover;
  if(act){ctx.strokeStyle="rgba(255,255,255,.9)";ctx.lineWidth=1.5;ctx.beginPath();ctx.arc(act.x,act.y,act.s+6+Math.sin(T*6)*1.2,0,TAU);ctx.stroke();
    ctx.strokeStyle="rgba("+rgb+",.35)";ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(cx,cy);ctx.lineTo(act.x,act.y);ctx.stroke();}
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
      '<div><span>Volume 24h</span><b>'+(typeof usdTick==="function"?usdTick(c.quoteVolume||0):c.quoteVolume)+'</b></div></div><div class="hd-chips">'+chips+'</div><button type="button" class="hd-open" data-open="'+esc(n.sym)+'">Open chart ›</button>';}
  card.hidden=false;const w=card.offsetWidth||230,h=card.offsetHeight||150;
  let x=n.x+16,y=n.y-h/2;if(x+w>W-10)x=n.x-w-16;y=Math.max(70,Math.min(H-h-50,y));card.style.transform="translate("+Math.round(x)+"px,"+Math.round(y)+"px)";
}
card.onclick=e=>{const b=e.target.closest("[data-open]");if(b&&typeof openDetail==="function"){openDetail(b.dataset.open);}};

/* ---- input ---- */
function pt(e){const r=cv.getBoundingClientRect();mx=e.clientX-r.left;my=e.clientY-r.top;}
cv.addEventListener("pointermove",e=>{pt(e);if(e.pointerType==="mouse")pinned=null;});
cv.addEventListener("pointerleave",e=>{if(e.pointerType==="mouse"){mx=my=-999;}});
cv.addEventListener("pointerdown",e=>{pt(e);});
cv.addEventListener("click",e=>{pt(e);
  const n=hover;if(!n){pinned=null;return;}
  if(e.pointerType==="touch"||e.detail===0||navigator.maxTouchPoints>0&&!matchMedia("(hover:hover)").matches){if(pinned===n&&typeof openDetail==="function")openDetail(n.sym);else pinned=n;}
  else if(typeof openDetail==="function")openDetail(n.sym);});

/* ---- open / close ---- */
function openHD(){
  if(open)return;open=true;view.hidden=false;document.body.classList.add("hd-on");
  try{if(!document.fullscreenElement&&document.documentElement.requestFullscreen)document.documentElement.requestFullscreen({navigationUI:"hide"}).catch(()=>{});}catch{}
  size();if(window.NvxTunnel){tun=tun||NvxTunnel.make(bgC,{page:true});if(tun){tun.resize();tun.start();}}
  t0=performance.now();lastBuild=0;hudAt=0;pinned=null;mx=my=-999;raf=requestAnimationFrame(frame);
}
function closeHD(){
  if(!open)return;open=false;view.hidden=true;document.body.classList.remove("hd-on");card.hidden=true;if(raf)cancelAnimationFrame(raf);raf=0;if(tun)tun.stop();
  try{if(document.fullscreenElement&&document.exitFullscreen)document.exitFullscreen().catch(()=>{});}catch{}
}
btn.onclick=openHD;$("hd-x").onclick=closeHD;
addEventListener("keydown",e=>{if(e.key==="Escape"&&open&&!document.querySelector(".detail-drawer.open"))closeHD();});
addEventListener("resize",()=>{if(open){size();if(tun)tun.resize();}});
document.addEventListener("fullscreenchange",()=>{if(open&&!document.fullscreenElement&&matchMedia("(display-mode: fullscreen)").matches===false){/* leaving fullscreen with Esc keeps HD open */}});
window.NvxHD={open:openHD,close:closeHD,isOpen:()=>open,nodes:()=>nodes.map(n=>({sym:n.sym,x:n.x,y:n.y}))};
})();
