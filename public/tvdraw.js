/* Chart drawing layer: horizontal line, trend line, Fib retracement, Fib extension, box, Long / Short forecast.
   Everything is drawn on one canvas over the chart (so it can glow), is saved per coin in this browser, and can be dragged:
   click a drawing to select it, drag its round handles (or the body) to change it, Delete removes it, Esc cancels. */
(()=>{
const $=id=>document.getElementById(id);
let I=null,cv=null,cx=null,cap=null,raf=0,sig="",ver=0,tool=null,tmp=null,sel=null,hov=null,drag=null,cur=null,W=0,H=0,CW=0,CH=0;
const FIB=[0,.236,.382,.5,.618,.786,1,1.272,1.618];
const FX=[0,.236,.382,.5,.618,.786,1,1.272,1.618,2,2.618];
const LC={0:"#9aa7b8",.236:"#ff5d73",.382:"#ffa94d",.5:"#3ddc97",.618:"#22d3ee",.786:"#7c8cff",1:"#9aa7b8",1.272:"#c084fc",1.618:"#f472b6",2:"#fbbf24",2.618:"#fb7185"};
const NAMES={h:"Horizontal line",t:"Trend line",fib:"Fib retracement",fx:"Fib extension",box:"Box",ls:"Position"};
const HINT={h:"Click where the line should go",t:"Click the first point of the trend line",fib:"Click the start of the move (swing low for an up-move)",fx:"Click the start of the move (point 1 of 3)",box:"Click one corner of the box",long:"Click the ENTRY price of the long",short:"Click the ENTRY price of the short"};
const list=()=>I.P.draw[I.P.sym]||[];
const hex=(c,a)=>{const m=/^#?([0-9a-f]{6})$/i.exec(c||"");if(!m)return c;const n=parseInt(m[1],16);return"rgba("+(n>>16)+","+(n>>8&255)+","+(n&255)+","+a+")";};
const num=v=>v!=null&&isFinite(v);

/* ---- time <-> chart position (works to the right of the last candle too) ---- */
function lg(t){const cs=I.cache(),n=cs.length,s=I.step();if(!n)return null;
  if(t>=cs[n-1].time)return n-1+(t-cs[n-1].time)/s;if(t<=cs[0].time)return(t-cs[0].time)/s;
  let lo=0,hi=n-1;while(hi-lo>1){const m=(lo+hi)>>1;if(cs[m].time<=t)lo=m;else hi=m;}
  const a=cs[lo].time,b=cs[hi].time;return lo+(t-a)/((b-a)||1);}
function tOf(l){const cs=I.cache(),n=cs.length,s=I.step();if(!n)return 0;
  if(l>=n-1)return cs[n-1].time+Math.round(l-(n-1))*s;if(l<=0)return cs[0].time+Math.round(l)*s;
  const i=Math.round(l);return cs[Math.max(0,Math.min(n-1,i))].time;}
const rawX=i=>{try{const v=I.pc().timeScale().logicalToCoordinate(i);return num(v)?v:null;}catch{return null;}};
const X=t=>{const l=lg(t);if(l==null)return null;const f=Math.floor(l);if(f===l)return rawX(l);const a=rawX(f),b=rawX(f+1);return a==null||b==null?null:a+(l-f)*(b-a);};   /* logicalToCoordinate misbehaves on fractions */
const Y=p=>{try{const v=I.main().priceToCoordinate(p);return num(v)?v:null;}catch{return null;}};
const unY=y=>{try{return I.main().coordinateToPrice(y);}catch{return null;}};
function pointAt(x,y){
  let l;try{l=I.pc().timeScale().coordinateToLogical(x);}catch{return null;}let p=unY(y);if(l==null||p==null)return null;
  const cs=I.cache();l=Math.round(l);
  if(I.P.magnet&&cs.length&&l>=0&&l<cs.length){const c=cs[l];let best=p,bd=1e18;for(const v of[c.open,c.high,c.low,c.close]){const yy=Y(v);if(yy!=null&&Math.abs(yy-y)<bd){bd=Math.abs(yy-y);best=v;}}if(bd<14)p=best;}
  return{t:tOf(l),p};}
const pct=(a,b)=>(b/a-1)*100;
const P6=v=>I.fmtP(v);

/* ---- geometry of every drawing (screen pixels) ---- */
function geo(d){
  const g={handles:[]};
  const pt=(n,q)=>{const x=X(q.t),y=Y(q.p);if(x==null||y==null)return null;g.handles.push({n,x,y});return{x,y};};
  if(d.k==="h"){const y=Y(d.p);if(y==null)return null;g.y=y;return g;}
  if(d.k==="t"||d.k==="fib"||d.k==="box"){
    const a=pt("a",d.a),b=pt("b",d.b);if(!a||!b)return null;g.a=a;g.b=b;
    if(d.k==="box"){g.handles.push({n:"ac",x:a.x,y:b.y},{n:"bc",x:b.x,y:a.y});}
    return g;}
  if(d.k==="fx"){const a=pt("a",d.a),b=pt("b",d.b),c=pt("c",d.c);if(!a||!b||!c)return null;g.a=a;g.b=b;g.c=c;return g;}
  if(d.k==="ls"){const x0=X(d.e.t),x1=X(d.t1),ye=Y(d.e.p),yt=Y(d.tp),ys=Y(d.sl);if([x0,x1,ye,yt,ys].some(v=>v==null))return null;
    g.x0=x0;g.x1=Math.max(x1,x0+24);g.ye=ye;g.yt=yt;g.ys=ys;g.handles.push({n:"e",x:x0,y:ye},{n:"tp",x:g.x1,y:yt},{n:"sl",x:g.x1,y:ys},{n:"r",x:g.x1,y:ye});return g;}
  return null;}
const dseg=(px,py,ax,ay,bx,by)=>{const dx=bx-ax,dy=by-ay,l=dx*dx+dy*dy;let t=l?((px-ax)*dx+(py-ay)*dy)/l:0;t=Math.max(0,Math.min(1,t));return Math.hypot(px-(ax+t*dx),py-(ay+t*dy));};
function levelsOf(d){
  if(d.k==="fib")return FIB.map(L=>({L,p:d.b.p+(d.a.p-d.b.p)*L}));
  if(d.k==="fx")return FX.map(L=>({L,p:d.c.p+(d.b.p-d.a.p)*L}));
  return[];}
function hit(x,y,touch){if(I.hide&&I.hide())return null;
  const hr=touch?16:10,L=list();
  /* handles of the selected drawing first */
  if(sel){const d=L.find(q=>q.id===sel);const g=d&&geo(d);if(g)for(const h of g.handles)if(Math.hypot(h.x-x,h.y-y)<=hr)return{d,h:h.n};}
  for(let i=L.length-1;i>=0;i--){
    const d=L[i],g=geo(d);if(!g)continue;
    for(const h of g.handles)if(d.id===sel&&Math.hypot(h.x-x,h.y-y)<=hr)return{d,h:h.n};
    if(d.k==="h"&&Math.abs(y-g.y)<=7)return{d,h:"body"};
    if(d.k==="t"){const far=d.ext?1e5:0;let bx=g.b.x,by=g.b.y;if(d.ext&&g.b.x!==g.a.x){const k=(g.b.y-g.a.y)/(g.b.x-g.a.x),dir=g.b.x>g.a.x?1:-1;bx=g.b.x+dir*far;by=g.b.y+k*dir*far;}if(dseg(x,y,g.a.x,g.a.y,bx,by)<=7)return{d,h:"body"};}
    if(d.k==="box"){const x0=Math.min(g.a.x,g.b.x),x1=Math.max(g.a.x,g.b.x),y0=Math.min(g.a.y,g.b.y),y1=Math.max(g.a.y,g.b.y);if(x>=x0-4&&x<=x1+4&&y>=y0-4&&y<=y1+4)return{d,h:"body"};}
    if(d.k==="fib"||d.k==="fx"){const lv=levelsOf(d),xs=[g.a.x,g.b.x,...(g.c?[g.c.x]:[])],x0=Math.min(...xs),x1=d.ext!==false?1e5:Math.max(...xs);
      if(x>=x0-4&&x<=x1){for(const l of lv){const ly=Y(l.p);if(ly!=null&&Math.abs(ly-y)<=6)return{d,h:"body"};}
        const ys=lv.map(l=>Y(l.p)).filter(num);if(ys.length&&y>=Math.min(...ys)&&y<=Math.max(...ys)&&x<=Math.max(...xs))return{d,h:"body"};}}
    if(d.k==="ls"){const top=Math.min(g.yt,g.ys,g.ye),bot=Math.max(g.yt,g.ys,g.ye);if(x>=g.x0&&x<=g.x1&&y>=top&&y<=bot)return{d,h:"body"};}
  }
  return null;}

/* ---- painting ---- */
function glowOn(d){if(d.g){cx.shadowColor=d.c;cx.shadowBlur=14;}}
function glowOff(){cx.shadowBlur=0;cx.shadowColor="transparent";}
function label(t,x,y,col,al){cx.font="600 10.5px ui-monospace,Menlo,Consolas,monospace";cx.textBaseline="middle";const w=cx.measureText(t).width+8;let bx=al==="r"?x-w:x;
  cx.fillStyle="rgba(8,12,18,.72)";cx.fillRect(bx,y-8,w,16);cx.fillStyle=col;cx.textAlign="left";cx.fillText(t,bx+4,y);}
function paint(d,sel_){
  const g=geo(d);if(!g)return;const c=d.c,w=d.w||2;cx.lineWidth=w;cx.strokeStyle=c;cx.fillStyle=c;cx.setLineDash([]);
  if(d.k==="h"){glowOn(d);cx.lineWidth=sel_?w+1:w;cx.setLineDash(d.dash?[6,5]:[]);cx.beginPath();cx.moveTo(0,g.y);cx.lineTo(CW,g.y);cx.stroke();glowOff();label(P6(d.p),CW-4,g.y-11,c,"r");}
  else if(d.k==="t"){glowOn(d);let bx=g.b.x,by=g.b.y;if(d.ext&&g.b.x!==g.a.x){const k=(g.b.y-g.a.y)/(g.b.x-g.a.x),dir=g.b.x>g.a.x?1:-1;bx=g.b.x+dir*1e4;by=g.b.y+k*dir*1e4;}
    cx.beginPath();cx.moveTo(g.a.x,g.a.y);cx.lineTo(bx,by);cx.stroke();glowOff();
    const p=pct(d.a.p,d.b.p);label((p>=0?"+":"")+p.toFixed(2)+"%",(g.a.x+g.b.x)/2,(g.a.y+g.b.y)/2-12,c);}
  else if(d.k==="box"){const x0=Math.min(g.a.x,g.b.x),x1=Math.max(g.a.x,g.b.x),y0=Math.min(g.a.y,g.b.y),y1=Math.max(g.a.y,g.b.y);
    cx.fillStyle=hex(c,d.g?.16:.12);cx.fillRect(x0,y0,x1-x0,y1-y0);glowOn(d);cx.strokeRect(x0,y0,x1-x0,y1-y0);glowOff();
    const p=pct(d.a.p,d.b.p),bars=Math.round(Math.abs((lg(d.b.t)||0)-(lg(d.a.t)||0)));label((p>=0?"+":"")+p.toFixed(2)+"% · "+bars+" bars",x0+4,y0+11,c);}
  else if(d.k==="fib"||d.k==="fx"){
    const lv=levelsOf(d),xs=[g.a.x,g.b.x,...(g.c?[g.c.x]:[])],x0=Math.min(...xs),x1=d.ext!==false?CW:Math.max(...xs)+2;
    /* the move itself, dotted */
    cx.save();cx.setLineDash([3,4]);cx.lineWidth=1;cx.strokeStyle=hex(c,.7);cx.beginPath();cx.moveTo(g.a.x,g.a.y);cx.lineTo(g.b.x,g.b.y);if(g.c)cx.lineTo(g.c.x,g.c.y);cx.stroke();cx.restore();
    const ys=lv.map(l=>Y(l.p));
    for(let i=0;i<lv.length-1;i++){if(ys[i]==null||ys[i+1]==null)continue;const col=LC[lv[i+1].L]||c;cx.fillStyle=hex(col,.07);cx.fillRect(x0,Math.min(ys[i],ys[i+1]),x1-x0,Math.abs(ys[i+1]-ys[i]));}
    lv.forEach((l,i)=>{const y=ys[i];if(y==null)return;const col=LC[l.L]||c;cx.strokeStyle=col;cx.lineWidth=l.L===0||l.L===1?w:Math.max(1,w-.5);
      if(d.g){cx.shadowColor=col;cx.shadowBlur=12;}cx.beginPath();cx.moveTo(x0,y);cx.lineTo(x1,y);cx.stroke();glowOff();
      label(l.L+" · "+P6(l.p),x0+2,y-9,col);});}
  else if(d.k==="ls"){
    const long=d.tp>d.e.p,gc="#19c992",rc="#ff526c",x0=g.x0,x1=g.x1;
    cx.fillStyle=hex(gc,d.g?.2:.15);cx.fillRect(x0,Math.min(g.ye,g.yt),x1-x0,Math.abs(g.yt-g.ye));
    cx.fillStyle=hex(rc,d.g?.2:.15);cx.fillRect(x0,Math.min(g.ye,g.ys),x1-x0,Math.abs(g.ys-g.ye));
    const line=(y,col)=>{cx.strokeStyle=col;cx.lineWidth=w;if(d.g){cx.shadowColor=col;cx.shadowBlur=12;}cx.beginPath();cx.moveTo(x0,y);cx.lineTo(x1,y);cx.stroke();glowOff();};
    line(g.yt,gc);line(g.ys,rc);line(g.ye,"#cfd8e6");
    const risk=Math.abs(d.e.p-d.sl),rew=Math.abs(d.tp-d.e.p),rr=risk?rew/risk:0;
    label("Target "+P6(d.tp)+" ("+(long?"+":"")+pct(d.e.p,d.tp).toFixed(2)+"%)",x0+4,g.yt+(long?-10:10),gc);
    label("Stop "+P6(d.sl)+" ("+pct(d.e.p,d.sl).toFixed(2)+"%)",x0+4,g.ys+(long?10:-10),rc);
    /* what the candles after the entry did */
    const cs=I.cache(),i0=Math.max(0,Math.round(lg(d.e.t)||0)),i1=Math.round(lg(d.t1)||0);let st="open",at=null;
    for(let i=i0+1;i<cs.length&&i<=i1;i++){const k=cs[i],hitT=long?k.high>=d.tp:k.low<=d.tp,hitS=long?k.low<=d.sl:k.high>=d.sl;if(hitS){st="STOPPED";at=k.time;break;}if(hitT){st="TARGET HIT";at=k.time;break;}}
    const last=cs.length?cs[cs.length-1].close:d.e.p,now=risk?((long?last-d.e.p:d.e.p-last)/risk):0;
    const txt=(long?"LONG":"SHORT")+" · R:R "+rr.toFixed(2)+" · "+(st==="open"?(lg(d.e.t)>=cs.length-1?"waiting":"open "+(now>=0?"+":"")+now.toFixed(2)+"R"):st);
    label(txt,x0+4,g.ye+(long?-0:0),st==="TARGET HIT"?gc:st==="STOPPED"?rc:"#e6edf7");}
  /* handles */
  if(sel_){for(const h of g.handles){cx.beginPath();cx.arc(h.x,h.y,5.5,0,6.283);cx.fillStyle="#0a0e14";cx.fill();cx.lineWidth=2;cx.strokeStyle=d.k==="ls"?"#fff":c;cx.stroke();}
    if(d.k==="h"){cx.beginPath();cx.arc(40,g.y,5.5,0,6.283);cx.fillStyle="#0a0e14";cx.fill();cx.lineWidth=2;cx.strokeStyle=c;cx.stroke();}}
}
function paintPreview(){
  if(!tmp||!cur)return;const d={...tmp,...cur_fill(tmp,cur),id:-1};paint(d,false);}
function cur_fill(t,p){
  if(t.k==="t"||t.k==="fib"||t.k==="box")return{b:p};
  if(t.k==="fx")return t.b?{c:p}:{b:p,c:p};
  if(t.k==="ls"){const r=Math.max(Math.abs(t.e.p-p.p),t.e.p*1e-5);const long=t.side==="long";return{sl:long?t.e.p-r:t.e.p+r,tp:long?t.e.p+2*r:t.e.p-2*r,t1:tOf((lg(t.e.t)||0)+40)};}
  return{};}
function draw(){
  if(!cv||!I.pc())return;const dpr=window.devicePixelRatio||1,pe=$("tv-price-c");if(!pe)return;
  W=pe.clientWidth;H=pe.clientHeight;if(cv.width!==Math.round(W*dpr)||cv.height!==Math.round(H*dpr)){cv.width=Math.round(W*dpr);cv.height=Math.round(H*dpr);cv.style.width=W+"px";cv.style.height=H+"px";}
  let psw=64,tsh=26;try{psw=I.pc().priceScale("right").width()||64;tsh=I.pc().timeScale().height()||26;}catch{}
  CW=W-psw;CH=H-tsh;
  cx.setTransform(dpr,0,0,dpr,0,0);cx.clearRect(0,0,W,H);if(I.hide&&I.hide())return;cx.save();cx.beginPath();cx.rect(0,0,CW,CH);cx.clip();
  for(const d of list())try{paint(d,d.id===sel);}catch{}
  if(tmp&&cur)try{cx.globalAlpha=.85;paintPreview();cx.globalAlpha=1;}catch{}
  cx.restore();
}
function loop(){
  raf=requestAnimationFrame(loop);if(document.hidden||!I||!I.pc()||!I.main())return;
  let s="";try{const r=I.pc().timeScale().getVisibleLogicalRange();s=(r?r.from.toFixed(2)+","+r.to.toFixed(2):"")+"|"+(Y(1)||0).toFixed(1)+","+(Y(1e5)||0).toFixed(1)+"|"+I.cache().length+"|"+(I.cache().at(-1)||{}).close;}catch{}
  const pe=$("tv-price-c");s+="|"+(pe?pe.clientWidth+"x"+pe.clientHeight:"")+"|"+ver;
  if(s!==sig){sig=s;draw();}}

/* ---- mounting ---- */
function mount(){
  const pe=$("tv-price-c");if(!pe||!I||!I.pc())return false;
  if(!cv||!pe.contains(cv)){pe.querySelectorAll("#tv-dw,#tv-dwcap").forEach(e=>e.remove());cv=document.createElement("canvas");cv.id="tv-dw";cv.className="tv-dw";pe.appendChild(cv);cx=cv.getContext("2d");
    cap=document.createElement("div");cap.id="tv-dwcap";cap.className="tv-dwcap";pe.appendChild(cap);wire(pe);}
  if(!raf)raf=requestAnimationFrame(loop);return true;}
function bump(){ver++;}
function capOn(){const on=!!(tool||sel||drag||hov);cap.style.pointerEvents=on?"auto":"none";cap.style.cursor=tool?"crosshair":hov?"pointer":sel?"default":"";cap.style.touchAction=on?"none":"";}
const rel=e=>{const r=$("tv-price-c").getBoundingClientRect();return{x:e.clientX-r.left,y:e.clientY-r.top};};
function wire(pe){
  /* hover over a drawing makes it grabbable (mouse); otherwise the chart keeps its own pan / zoom */
  pe.addEventListener("pointermove",e=>{if(drag||tool||e.pointerType==="touch")return;const q=rel(e),h=hit(q.x,q.y,false);const nh=!!h;if(nh!==hov||(h&&h.d.id!==(hov&&hov.id))){hov=nh?h.d:null;capOn();}});
  cap.addEventListener("pointermove",e=>{
    const q=rel(e);
    if(drag){moveDrag(q);return;}
    if(tool){const p=pointAt(q.x,q.y);if(p){cur=p;bump();const hn=$("tv-hint");if(hn&&tmp){const pr=P6(p.p);hn.dataset.p=pr;}}return;}
    if(e.pointerType!=="touch"){const h=hit(q.x,q.y,false);if(!h&&hov){hov=null;capOn();}}});
  cap.addEventListener("pointerdown",e=>{
    const q=rel(e);cap.setPointerCapture(e.pointerId);
    if(tool){const p=pointAt(q.x,q.y);if(p)place(p);e.preventDefault();return;}
    const h=hit(q.x,q.y,e.pointerType==="touch");
    if(!h){select(null);hov=null;capOn();return;}
    select(h.d.id);const d=h.d,p0=pointAt(q.x,q.y)||{t:0,p:0};
    drag={id:d.id,h:h.h,orig:JSON.parse(JSON.stringify(d)),l0:lg(p0.t),p0:p0.p,moved:false};capOn();e.preventDefault();});
  const up=e=>{if(drag){if(drag.moved)I.save();drag=null;bump();capOn();if(!hov&&!sel)capOn();}try{cap.releasePointerCapture(e.pointerId);}catch{}};
  cap.addEventListener("pointerup",up);cap.addEventListener("pointercancel",up);
  cap.addEventListener("pointerleave",()=>{if(!tool&&!drag&&!sel){hov=null;capOn();}});
  /* let the wheel still zoom the chart while a drawing is being edited */
  cap.addEventListener("wheel",e=>{e.preventDefault();const t=[...pe.querySelectorAll("canvas")].filter(c=>c.id!=="tv-dw"&&c.id!=="tv-ob"&&c.id!=="tv-glow").pop();
    if(t)t.dispatchEvent(new WheelEvent("wheel",{deltaX:e.deltaX,deltaY:e.deltaY,deltaMode:e.deltaMode,clientX:e.clientX,clientY:e.clientY,ctrlKey:e.ctrlKey,bubbles:true,cancelable:true}));},{passive:false});
}
function moveDrag(q){
  const d=list().find(x=>x.id===drag.id);if(!d)return;const p=pointAt(q.x,q.y);if(!p)return;const o=drag.orig;drag.moved=true;
  if(drag.h==="body"){
    const dl=Math.round((lg(p.t)||0)-drag.l0),dp=p.p-drag.p0,sh=pt=>({t:tOf((lg(pt.t)||0)+dl),p:pt.p+dp});
    if(d.k==="h")d.p=o.p+dp;
    else if(d.k==="ls"){d.e=sh(o.e);d.tp=o.tp+dp;d.sl=o.sl+dp;d.t1=tOf((lg(o.t1)||0)+dl);}
    else{for(const k of["a","b","c"])if(o[k])d[k]=sh(o[k]);}}
  else if(d.k==="ls"){
    const long=o.tp>o.e.p;
    if(drag.h==="e"){const dl=(lg(p.t)||0)-(lg(o.e.t)||0),dp=p.p-o.e.p;d.e={t:p.t,p:p.p};d.tp=o.tp+dp;d.sl=o.sl+dp;d.t1=tOf((lg(o.t1)||0)+dl);}
    else if(drag.h==="tp"){d.tp=long?Math.max(p.p,d.e.p*(1+1e-6)):Math.min(p.p,d.e.p*(1-1e-6));}
    else if(drag.h==="sl"){d.sl=long?Math.min(p.p,d.e.p*(1-1e-6)):Math.max(p.p,d.e.p*(1+1e-6));}
    else if(drag.h==="r"){d.t1=tOf(Math.max((lg(d.e.t)||0)+2,lg(p.t)||0));}}
  else if(d.k==="h")d.p=p.p;
  else if(drag.h==="ac"){d.a={t:p.t,p:d.a.p};d.b={t:d.b.t,p:p.p};}
  else if(drag.h==="bc"){d.b={t:p.t,p:d.b.p};d.a={t:d.a.t,p:p.p};}
  else d[drag.h]=p;
  bump();}
function newId(){return Date.now()+Math.floor(Math.random()*1000);}
function add(d){d.id=newId();d.c=d.c||I.P.dcol;d.w=d.w||2;if(d.g==null)d.g=!!I.P.dglow;(I.P.draw[I.P.sym]||(I.P.draw[I.P.sym]=[])).push(d);I.save();select(d.id);bump();count();}
function place(p){
  const hn=$("tv-hint");
  if(tool==="h"){add({k:"h",p:p.p});setTool(null);return;}
  if(!tmp){
    if(tool==="long"||tool==="short"){tmp={k:"ls",side:tool,e:p};cur=p;}
    else if(tool==="t"||tool==="fib"||tool==="box"){tmp={k:tool,a:p};cur=p;}
    else if(tool==="fx"){tmp={k:"fx",a:p};cur=p;}
    if(hn)hn.textContent={t:"Now click the second point",fib:"Now click the end of the move (swing high for an up-move)",box:"Now click the opposite corner",fx:"Now click the end of the move (point 2 of 3)",long:"Now click the STOP price (target is set at 2R, drag it after)",short:"Now click the STOP price (target is set at 2R, drag it after)"}[tool]+" · Esc to cancel";
    bump();return;}
  if(tmp.k==="fx"&&!tmp.b){tmp.b=p;cur=p;if(hn)hn.textContent="Now click where the pullback ends (point 3 of 3) · Esc to cancel";bump();return;}
  let d;
  if(tmp.k==="ls"){const e=tmp.e,r=Math.max(Math.abs(e.p-p.p),e.p*1e-5),long=tmp.side==="long";d={k:"ls",e,sl:long?e.p-r:e.p+r,tp:long?e.p+2*r:e.p-2*r,t1:tOf((lg(e.t)||0)+40)};}
  else if(tmp.k==="fx"){d={k:"fx",a:tmp.a,b:tmp.b,c:p};}
  else{if(p.t===tmp.a.t&&tmp.k!=="box"){p={t:tOf((lg(p.t)||0)+1),p:p.p};}d={k:tmp.k,a:tmp.a,b:p};if(tmp.k==="t")d.ext=false;if(tmp.k==="fib")d.ext=true;}
  tmp=null;add(d);setTool(null);}
function setTool(t){if(t&&I.hide&&I.hide()){const h=$("tv-hint");if(h){h.textContent="Drawing tools work on price charts: switch the chart type to Candles, Line or Area first";h.style.display="block";setTimeout(()=>{if(!tool)h.style.display="none";},3000);}return;}
  tool=tool===t?null:t;tmp=null;cur=null;hov=null;if(tool)select(null);
  document.querySelectorAll("#tv-tools [data-tool]").forEach(b=>b.classList.toggle("on",b.dataset.tool===tool));
  const h=$("tv-hint");if(h){h.textContent=tool?HINT[tool]+" · Esc to cancel":"";h.style.display=tool?"block":"none";}
  if(cap)capOn();bump();}
function select(id){sel=id;bump();editor();if(cap)capOn();}
function remove(id){const L=list(),i=L.findIndex(d=>d.id===id);if(i>=0){L.splice(i,1);I.save();}if(sel===id)select(null);bump();count();}
function count(){const b=$("tv-dn");if(b)b.textContent=list().length||"";}

/* ---- small editor above the chart for the selected drawing ---- */
function editor(){
  let e=$("tv-de");const d=sel&&list().find(x=>x.id===sel);
  if(!d){if(e)e.remove();return;}
  const m=document.querySelector("#tvx-root .tv-main");if(!m)return;
  if(!e){e=document.createElement("div");e.id="tv-de";e.className="tv-de";m.appendChild(e);}
  const canExt=d.k==="t"||d.k==="fib"||d.k==="fx",canDash=d.k==="h";
  e.innerHTML='<b>'+(d.k==="ls"?(d.tp>d.e.p?"Long":"Short")+" position":NAMES[d.k])+'</b><input type="color" id="de-c" value="'+d.c+'" title="Colour">'+
    '<select id="de-w" title="Thickness">'+[1,2,3,4].map(n=>'<option'+(n===(d.w||2)?" selected":"")+' value="'+n+'">'+n+'px</option>').join("")+'</select>'+
    '<button id="de-g" class="'+(d.g?"on":"")+'" title="Glow">✦ Glow</button>'+
    (canExt?'<button id="de-x" class="'+((d.k==="t"?d.ext:d.ext!==false)?"on":"")+'" title="Extend to the right">→ Extend</button>':"")+
    (canDash?'<button id="de-d" class="'+(d.dash?"on":"")+'">┄ Dashed</button>':"")+
    (d.k==="ls"?'<button id="de-f" title="Flip long / short">⇅ Flip</button>':"")+
    '<button id="de-del" title="Delete">🗑</button><button id="de-ok" title="Done">✓</button>';
  const on=(id,ev,f)=>{const el=$(id);if(el)el[ev]=f;},ch=()=>{I.save();bump();};
  on("de-c","oninput",ev=>{d.c=ev.target.value;I.P.dcol=d.c;ch();});
  on("de-w","onchange",ev=>{d.w=+ev.target.value;ch();});
  on("de-g","onclick",()=>{d.g=!d.g;I.P.dglow=d.g;ch();editor();});
  on("de-x","onclick",()=>{d.ext=d.k==="t"?!d.ext:d.ext===false;ch();editor();});
  on("de-d","onclick",()=>{d.dash=!d.dash;ch();editor();});
  on("de-f","onclick",()=>{const r=d.tp-d.e.p,s=d.sl-d.e.p;d.tp=d.e.p-r;d.sl=d.e.p-s;ch();editor();});
  on("de-del","onclick",()=>remove(d.id));on("de-ok","onclick",()=>select(null));
}
document.addEventListener("keydown",e=>{
  if(!I||!$("tv-price-c"))return;const t=e.target;if(t&&/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)&&e.key!=="Escape")return;
  if(e.key==="Escape"){if(tool)setTool(null);else if(sel)select(null);}
  else if((e.key==="Delete"||e.key==="Backspace")&&sel&&!tool){e.preventDefault();remove(sel);}});

/* ---- the list in the Drawings pop-up ---- */
function popHtml(){
  const L=list();
  return'<div class="tv-row"><span>New drawing colour</span><input type="color" id="tp-dc" value="'+I.P.dcol+'"></div>'+
   '<div class="tv-row"><label class="tv-ck"><input type="checkbox" id="tp-dg"'+(I.P.dglow?" checked":"")+'> Glow on new drawings</label></div>'+
   (L.length?'<ul class="tv-dl">'+L.map((d,i)=>'<li><span class="sw" style="background:'+d.c+'"></span><a data-pick="'+d.id+'">'+(d.k==="h"?"Horizontal line · "+P6(d.p):d.k==="ls"?(d.tp>d.e.p?"Long":"Short")+" · entry "+P6(d.e.p):NAMES[d.k]+" · "+P6(d.a.p)+" → "+P6(d.b.p))+'</a><button class="x" data-del="'+i+'" title="Delete">×</button></li>').join("")+'</ul><button class="btn" id="tp-dclear">Clear all on this coin</button>':'<p class="muted">Nothing drawn yet. Pick a tool on the left of the chart: ─ line, ╱ trend, Fib retracement, Fib extension, box, Long / Short. Click a drawing to edit it, drag the round handles to change it.</p>');}

window.NvxDW={
  init(api){I=api;},
  sync(){if(!I)return;if(mount()){count();bump();}},
  detach(){cancelAnimationFrame(raf);raf=0;document.querySelectorAll("#tv-dw,#tv-dwcap").forEach(e=>e.remove());cv=cx=cap=null;tmp=null;sel=null;hov=null;drag=null;tool=null;sig="";const e=$("tv-de");if(e)e.remove();},
  setTool,popHtml,select,remove,count,bump,
  get tool(){return tool;}
};
})();
