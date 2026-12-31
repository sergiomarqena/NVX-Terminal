/* Chart studies drawn on one canvas over the price pane:
   - Volume profile (visible range): buy / sell volume per price row, POC, value area, high / low volume nodes
   - TPO (market profile) per UTC day: 30-minute letters, POC, value area, initial balance
   - Sessions (Asia / London / New York) and the liquidity they leave behind: session highs and lows that are still untouched, previous day high / low
   Volume per price row is spread evenly over each candle's range, and buy / sell is estimated from where the candle closed inside its range:
   MEXC candles carry no trade-by-trade split, so these are estimates, not exchange data. */
(()=>{
const $=id=>document.getElementById(id);
let I=null,cv=null,cx=null,raf=0,sig="",ver=0,CW=0,CH=0;
const SES=[{n:"ASIA",a:0,b:8,c:"#f5c451"},{n:"LONDON",a:8,b:16,c:"#4aa3ff"},{n:"NEW YORK",a:13,b:21,c:"#ff7a59"}];
const num=v=>v!=null&&isFinite(v);
const hex=(c,a)=>{const m=/^#?([0-9a-f]{6})$/i.exec(c||"");if(!m)return c;const n=parseInt(m[1],16);return"rgba("+(n>>16)+","+(n>>8&255)+","+(n&255)+","+a+")";};
const P6=v=>I.fmtP(v);
function lg(t){const cs=I.cache(),n=cs.length,s=I.step();if(!n)return null;
  if(t>=cs[n-1].time)return n-1+(t-cs[n-1].time)/s;if(t<=cs[0].time)return(t-cs[0].time)/s;
  let lo=0,hi=n-1;while(hi-lo>1){const m=(lo+hi)>>1;if(cs[m].time<=t)lo=m;else hi=m;}
  const a=cs[lo].time,b=cs[hi].time;return lo+(t-a)/((b-a)||1);}
/* logicalToCoordinate misbehaves on fractional positions, so interpolate between the two whole bars */
const rawX=i=>{try{const v=I.pc().timeScale().logicalToCoordinate(i);return num(v)?v:null;}catch{return null;}};
const XI=l=>{const f=Math.floor(l);if(f===l)return rawX(l);const a=rawX(f),b=rawX(f+1);return a==null||b==null?null:a+(l-f)*(b-a);};
const X=t=>{const l=lg(t);return l==null?null:XI(l);};
const Y=p=>{try{const v=I.main().priceToCoordinate(p);return num(v)?v:null;}catch{return null;}};
const buyFrac=c=>{const r=c.high-c.low;return r>0?Math.min(1,Math.max(0,(c.close-c.low)/r)):(c.close>=c.open?.5:.5);};
function label(t,x,y,col,al){cx.font="600 10px ui-monospace,Menlo,Consolas,monospace";cx.textBaseline="middle";cx.textAlign="left";const w=cx.measureText(t).width+8,bx=al==="r"?x-w:x;
  cx.fillStyle="rgba(8,12,18,.7)";cx.fillRect(bx,y-7,w,14);cx.fillStyle=col;cx.fillText(t,bx+4,y);}
function visible(){
  const cs=I.cache(),n=cs.length;if(!n)return null;let r=null;try{r=I.pc().timeScale().getVisibleLogicalRange();}catch{}if(!r)return null;
  const a=Math.max(0,Math.floor(r.from)),b=Math.min(n-1,Math.ceil(r.to));if(b<=a)return null;return{a,b,cs};}

/* ---- volume profile ---- */
/* volume per price row of the candles ia..ib: buy / sell halves (estimated), POC and value area. Also used by the Volume profile drawing tool. */
function calc(cs,a,b,R,vaPct,clv){
  let lo=1e300,hi=-1e300;for(let i=a;i<=b;i++){if(cs[i].low<lo)lo=cs[i].low;if(cs[i].high>hi)hi=cs[i].high;}
  if(!(hi>lo))return null;R=Math.max(12,Math.min(160,R|0||48));const step=(hi-lo)/R,up=new Float64Array(R),dn=new Float64Array(R);
  for(let i=a;i<=b;i++){const c=cs[i],r0=Math.max(0,Math.floor((c.low-lo)/step)),r1=Math.min(R-1,Math.floor((c.high-lo-1e-12)/step)),k=r1-r0+1,bf=clv?buyFrac(c):(c.close>=c.open?1:0);
    for(let j=r0;j<=r1;j++){const share=c.volume/k;up[j]+=share*bf;dn[j]+=share*(1-bf);}}
  const tot=new Float64Array(R);let mx=0,sum=0,poc=0;for(let j=0;j<R;j++){tot[j]=up[j]+dn[j];sum+=tot[j];if(tot[j]>mx){mx=tot[j];poc=j;}}
  if(!(mx>0))return null;
  /* value area: grow from the POC row by the heavier neighbour until the chosen share of the volume is inside */
  let l=poc,h=poc,acc=tot[poc];const goal=sum*Math.min(95,Math.max(50,vaPct||70))/100;
  while(acc<goal&&(l>0||h<R-1)){const dl=l>0?tot[l-1]:-1,dh=h<R-1?tot[h+1]:-1;if(dh>=dl){h++;acc+=tot[h];}else{l--;acc+=tot[l];}}
  return{lo,hi,step,up,dn,tot,mx,sum,poc,l,h};}
function volumeProfile(v){
  const P=I.P,{a,b,cs}=v;const cr=calc(cs,a,b,P.vpRows,P.vpVA,!!P.vpDelta);if(!cr)return;const{lo,step,up,dn,tot,mx,sum,poc,l,h}=cr,R=up.length;
  const mean=sum/R,maxW=CW*Math.min(60,Math.max(8,P.vpW||24))/100,right=P.vpSide==="right",c=I.colors();
  const rowY=j=>Y(lo+j*step),rows=[];
  for(let j=0;j<R;j++){const yb=rowY(j),yt=rowY(j+1);if(yb==null||yt==null)continue;rows.push({j,yt,yb});}
  for(const r of rows){const j=r.j,inVA=j>=l&&j<=h,hgt=Math.max(1,Math.abs(r.yb-r.yt)-1),top=Math.min(r.yt,r.yb),wU=maxW*up[j]/mx,wD=maxW*dn[j]/mx,x0=right?CW-(wU+wD):0;
    const aU=inVA?.75:.34,aD=inVA?.75:.34;
    cx.fillStyle=hex(c.down,aD);cx.fillRect(x0,top,wD,hgt);cx.fillStyle=hex(c.up,aU);cx.fillRect(x0+wD,top,wU,hgt);
    if(j===poc){cx.strokeStyle="#ffd75e";cx.lineWidth=1;cx.strokeRect(x0+.5,top+.5,wU+wD,hgt);}
    else if(tot[j]>mean*1.6){cx.fillStyle="rgba(255,255,255,.55)";cx.fillRect(right?x0-3:x0+wU+wD+1,top,2,hgt);}      /* high volume node */
    else if(tot[j]<mean*.35&&inVA){cx.fillStyle="rgba(150,160,175,.7)";cx.fillRect(right?x0-3:x0+wU+wD+1,top+hgt/2-.5,4,1.2);}}      /* low volume node inside the value area */
  const line=(p,col,dash,t)=>{const y=Y(p);if(y==null)return;cx.save();cx.strokeStyle=col;cx.lineWidth=1;cx.setLineDash(dash);cx.beginPath();cx.moveTo(0,y);cx.lineTo(CW,y);cx.stroke();cx.restore();label(t+" "+P6(p),right?4:maxW+4,y-9,col);};
  line(lo+(poc+.5)*step,"#ffd75e",[],"POC");line(lo+(h+1)*step,"rgba(140,190,255,.9)",[3,4],"VAH");line(lo+l*step,"rgba(140,190,255,.9)",[3,4],"VAL");
}

/* ---- profile columns on the right edge: VOLUME | DELTA | TPO per price row of the visible candles ---- */
function panel(v){
  const P=I.P,{a,b,cs}=v,step=I.step(),cols=[P.pnVol!==false&&"vol",P.pnDelta!==false&&"delta",P.pnTpo!==false&&"tpo"].filter(Boolean);if(!cols.length)return;
  const cr=calc(cs,a,b,P.vpRows,P.vpVA,true);if(!cr)return;const{lo,step:st,up,dn,tot,mx,poc}=cr,R=up.length,c=I.colors();
  const PW=Math.min(CW*.6,Math.max(90,CW*Math.min(50,Math.max(10,P.pnW||24))/100)),x0=CW-PW,cw=PW/cols.length;
  cx.fillStyle=hex(c.bg||"#0a0e14",.62);cx.fillRect(x0-2,0,PW+2,CH);cx.strokeStyle="rgba(160,175,195,.22)";cx.lineWidth=1;cx.beginPath();cx.moveTo(x0-2,0);cx.lineTo(x0-2,CH);cx.stroke();
  cx.font="700 9px ui-monospace,Menlo,Consolas,monospace";cx.textBaseline="top";cx.textAlign="center";cx.fillStyle="rgba(170,185,205,.85)";
  cols.forEach((k,i)=>cx.fillText(k==="vol"?"VOLUME":k==="delta"?"DELTA":"TPO",x0+cw*i+cw/2,4));
  /* TPO: how many 30-minute periods traded at each row */
  let tp=null,tmx=0;
  if(cols.includes("tpo")&&step<=3600){tp=new Int32Array(R);const per=new Map();
    for(let i=a;i<=b;i++){const k=cs[i],t0=Math.floor(k.time/1800),t1=Math.floor((k.time+step-1)/1800);for(let t=t0;t<=t1;t++){const o=per.get(t);if(o){o.lo=Math.min(o.lo,k.low);o.hi=Math.max(o.hi,k.high);}else per.set(t,{lo:k.low,hi:k.high});}}
    for(const o of per.values()){const r0=Math.max(0,Math.floor((o.lo-lo)/st)),r1=Math.min(R-1,Math.floor((o.hi-lo-1e-12)/st));for(let j=r0;j<=r1;j++)tp[j]++;}
    for(let j=0;j<R;j++)tmx=Math.max(tmx,tp[j]);}
  let dmx=0;for(let j=0;j<R;j++)dmx=Math.max(dmx,Math.abs(up[j]-dn[j]));
  for(let j=0;j<R;j++){const yb=Y(lo+j*st),yt=Y(lo+(j+1)*st);if(yb==null||yt==null)continue;const top=Math.min(yt,yb),h=Math.max(1,Math.abs(yb-yt)-1);
    cols.forEach((k,i)=>{const cx0=x0+cw*i+3,aw=cw-6;
      if(k==="vol"){const w=aw*tot[j]/mx;cx.fillStyle=j===poc?"rgba(255,215,94,.85)":"rgba(150,162,180,.62)";cx.fillRect(cx0,top,w,h);}
      else if(k==="delta"){const d=up[j]-dn[j],half=aw/2,w=dmx?half*Math.abs(d)/dmx:0;cx.fillStyle=hex(d>=0?c.up:c.down,.85);cx.fillRect(d>=0?cx0+half:cx0+half-w,top,w,h);}
      else if(tp){const w=tmx?aw*tp[j]/tmx:0;cx.fillStyle=tp[j]===tmx?"rgba(255,215,94,.8)":"rgba(185,195,210,.55)";cx.fillRect(cx0,top,w,Math.max(1,h-.5));}});}
  cols.forEach((k,i)=>{const cx0=x0+cw*i+3;if(k==="delta"){cx.strokeStyle="rgba(200,210,225,.3)";cx.beginPath();cx.moveTo(cx0+(cw-6)/2,16);cx.lineTo(cx0+(cw-6)/2,CH);cx.stroke();}
    if(k==="tpo"&&!tp){cx.fillStyle="rgba(170,185,205,.7)";cx.textAlign="center";cx.font="600 9px ui-monospace,Menlo,Consolas,monospace";cx.fillText("1h or faster",x0+cw*i+cw/2,22);}});
}

/* ---- sessions and liquidity ---- */
function sessions(v){
  const P=I.P,{a,b,cs}=v,step=I.step();if(step>14400)return;
  const hr=t=>new Date(t*1000).getUTCHours()+new Date(t*1000).getUTCMinutes()/60,day=t=>Math.floor(t/86400);
  /* every session instance (a UTC day x a session) with its high, low and where they happened, over the visible days and one earlier */
  const first=Math.max(0,a-Math.round(86400/step)),inst=[];
  for(const s of SES){let cur=null;
    for(let i=first;i<cs.length;i++){const c=cs[i],h=hr(c.time),inS=h>=s.a&&h<s.b;
      if(inS){const d=day(c.time);if(!cur||cur.d!==d){cur={s,d,i0:i,i1:i,hi:c.high,lo:c.low,ih:i,il:i};inst.push(cur);}else{cur.i1=i;if(c.high>cur.hi){cur.hi=c.high;cur.ih=i;}if(c.low<cur.lo){cur.lo=c.low;cur.il=i;}}}
      else cur=null;}}
  const last=cs.length-1;
  if(P.sesShade!==false){for(const q of inst){const x0=XI(q.i0-.5),x1=XI(q.i1+.5);if(x0==null||x1==null||x1<0||x0>CW)continue;
    const k=SES.indexOf(q.s);cx.fillStyle=hex(q.s.c,.045);cx.fillRect(Math.max(0,x0),0,Math.min(CW,x1)-Math.max(0,x0),CH);
    cx.fillStyle=hex(q.s.c,.85);cx.fillRect(Math.max(0,x0),k*4,Math.min(CW,x1)-Math.max(0,x0),3);
    if(x1-x0>46)label(q.s.n,Math.max(2,x0)+2,k*4+14,q.s.c);}}
  if(P.sesBox!==false)for(const q of inst){const x0=XI(q.i0-.5),x1=XI(q.i1+.5),y1=Y(q.hi),y2=Y(q.lo);if([x0,x1,y1,y2].some(z=>z==null)||x1<0||x0>CW)continue;
    cx.strokeStyle=hex(q.s.c,.55);cx.lineWidth=1;cx.setLineDash([2,3]);cx.strokeRect(x0,y1,x1-x0,y2-y1);cx.setLineDash([]);}
  if(P.sesLiq!==false){
    const lines=[];
    for(const q of inst){if(q.i1>=last&&hr(cs[last].time)>=q.s.a&&hr(cs[last].time)<q.s.b&&day(cs[last].time)===q.d)continue;   /* still forming: wait until it is over */
      for(const side of["hi","lo"]){const lv=q[side],from=side==="hi"?q.ih:q.il;let sw=null;
        for(let i=q.i1+1;i<cs.length;i++){if(side==="hi"?cs[i].high>lv:cs[i].low<lv){sw=i;break;}}
        lines.push({q,side,lv,from,sw});}}
    const open=lines.filter(l=>l.sw==null).slice(-12),done=lines.filter(l=>l.sw!=null&&l.sw>=a-2).slice(-14);
    const dr=(l,swept)=>{const x0=XI(l.from),y=Y(l.lv);if(x0==null||y==null)return;const x1=swept?XI(l.sw):CW;if(x1==null||x1<0||x0>CW)return;
      const col=l.q.s.c;cx.save();cx.strokeStyle=hex(col,swept?.35:.9);cx.lineWidth=swept?1:1.4;cx.setLineDash(swept?[2,4]:[6,4]);cx.beginPath();cx.moveTo(Math.max(0,x0),y);cx.lineTo(Math.min(CW,x1),y);cx.stroke();cx.restore();
      if(swept){cx.strokeStyle=hex(col,.9);cx.beginPath();cx.moveTo(x1-3,y-3);cx.lineTo(x1+3,y+3);cx.moveTo(x1+3,y-3);cx.lineTo(x1-3,y+3);cx.stroke();}
      else label(l.q.s.n+(l.side==="hi"?" H ":" L ")+P6(l.lv)+(l.side==="hi"?"  ▲ buy-side":"  ▼ sell-side"),CW-4,y-(l.side==="hi"?9:-9),col,"r");};
    done.forEach(l=>dr(l,true));open.forEach(l=>dr(l,false));
    /* previous UTC day high / low */
    const td=day(cs[last].time);let pdh=-1e300,pdl=1e300,ok=false,dop=null;
    for(let i=0;i<cs.length;i++){const d=day(cs[i].time);if(d===td-1){pdh=Math.max(pdh,cs[i].high);pdl=Math.min(pdl,cs[i].low);ok=true;}if(d===td&&dop==null)dop=cs[i].open;}
    const pl=(p,t,col)=>{const y=Y(p);if(y==null)return;cx.save();cx.strokeStyle=col;cx.lineWidth=1;cx.setLineDash([1,4]);cx.beginPath();cx.moveTo(0,y);cx.lineTo(CW,y);cx.stroke();cx.restore();label(t+" "+P6(p),4,y-9,col);};
    if(ok){pl(pdh,"PDH","rgba(230,237,247,.8)");pl(pdl,"PDL","rgba(230,237,247,.8)");}if(dop!=null)pl(dop,"DAY OPEN","rgba(170,180,195,.7)");}
}

/* ---- TPO / market profile per UTC day ---- */
function tpo(v){
  const P=I.P,{a,b,cs}=v,step=I.step();if(step>3600)return;
  let lo=1e300,hi=-1e300;for(let i=a;i<=b;i++){lo=Math.min(lo,cs[i].low);hi=Math.max(hi,cs[i].high);}if(!(hi>lo))return;
  const rowsN=Math.max(24,Math.min(90,Math.floor(CH/9))),tick=(hi-lo)/rowsN,day=t=>Math.floor(t/86400);
  const days=new Map();for(let i=Math.max(0,a-2);i<=Math.min(cs.length-1,b+2);i++){const d=day(cs[i].time);if(!days.has(d))days.set(d,[]);days.get(d).push(i);}
  const L="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
  for(const[d,idx]of days){
    /* build the 30-minute periods of this day */
    const per=new Map();
    for(const i of idx){const c=cs[i],t0=Math.floor(c.time/1800),t1=Math.floor((c.time+step-1)/1800);for(let t=t0;t<=t1;t++){const o=per.get(t);if(o){o.lo=Math.min(o.lo,c.low);o.hi=Math.max(o.hi,c.high);}else per.set(t,{lo:c.low,hi:c.high});}}
    const keys=[...per.keys()].sort((x,y)=>x-y);if(!keys.length)continue;
    const rows=new Map();keys.forEach((t,pi)=>{const p=per.get(t),r0=Math.floor((p.lo-lo)/tick),r1=Math.floor((p.hi-lo)/tick);for(let r=r0;r<=r1;r++){if(!rows.has(r))rows.set(r,[]);rows.get(r).push(pi);}});
    let poc=-1,pm=0,tot=0;for(const[r,l]of rows){tot+=l.length;if(l.length>pm||(l.length===pm&&Math.abs(r-rowsN/2)<Math.abs(poc-rowsN/2))){pm=l.length;poc=r;}}
    let l0=poc,h0=poc,acc=pm;const goal=tot*Math.min(95,Math.max(50,P.vpVA||70))/100,cnt=r=>(rows.get(r)||[]).length;
    while(acc<goal&&(rows.has(l0-1)||rows.has(h0+1))){const dl=rows.has(l0-1)?cnt(l0-1):-1,dh=rows.has(h0+1)?cnt(h0+1):-1;if(dh>=dl){h0++;acc+=dh;}else{l0--;acc+=dl;}}
    const xs=X(d*86400),xe=X((d+1)*86400-1);if(xs==null||xe==null)continue;const x0=Math.max(0,xs),wDay=Math.max(20,xe-xs);if(xe<0||xs>CW)continue;
    const cw=Math.max(4,Math.min(9,(wDay-6)/Math.max(pm,1))),ch=Math.max(5,Math.abs((Y(lo)||0)-(Y(lo+tick)||0))-.5);
    cx.font="600 "+Math.min(10,Math.max(7,ch+1))+"px ui-monospace,Menlo,Consolas,monospace";cx.textBaseline="middle";cx.textAlign="center";
    for(const[r,l]of rows){const yb=Y(lo+r*tick),yt=Y(lo+(r+1)*tick);if(yb==null||yt==null)continue;const top=Math.min(yb,yt),inVA=r>=l0&&r<=h0;
      if(inVA){cx.fillStyle=r===poc?"rgba(255,215,94,.22)":"rgba(120,160,255,.09)";cx.fillRect(x0,top,Math.min(wDay,l.length*cw+4),ch);}
      l.forEach((pi,k)=>{const px=xs+2+k*cw;if(px<-cw||px>CW)return;cx.fillStyle="hsla("+((pi*17)%300)+",75%,"+(inVA?72:58)+"%,"+(inVA?.95:.7)+")";
        if(cw>=6&&ch>=6)cx.fillText(L[pi%52],px+cw/2,top+ch/2);else cx.fillRect(px,top+1,cw-1,Math.max(1,ch-2));});}
    const py=Y(lo+(poc+.5)*tick);if(py!=null){cx.strokeStyle="rgba(255,215,94,.9)";cx.lineWidth=1;cx.beginPath();cx.moveTo(x0,py);cx.lineTo(Math.min(CW,xs+wDay),py);cx.stroke();cx.textAlign="left";label("TPO POC "+P6(lo+(poc+.5)*tick),x0+2,py-9,"#ffd75e");}
    /* initial balance: the first hour */
    const ib=keys.slice(0,2).map(t=>per.get(t)),ibh=Math.max(...ib.map(p=>p.hi)),ibl=Math.min(...ib.map(p=>p.lo)),yh=Y(ibh),yl=Y(ibl);
    if(yh!=null&&yl!=null){cx.strokeStyle="rgba(160,170,190,.8)";cx.setLineDash([3,3]);cx.lineWidth=1;cx.beginPath();cx.moveTo(x0,yh);cx.lineTo(Math.min(CW,xs+wDay),yh);cx.moveTo(x0,yl);cx.lineTo(Math.min(CW,xs+wDay),yl);cx.stroke();cx.setLineDash([]);}
    cx.textAlign="left";
  }
}

function draw(){
  if(!cv||!I.pc())return;const dpr=window.devicePixelRatio||1,pe=$("tv-price-c");if(!pe)return;
  const W=pe.clientWidth,H=pe.clientHeight;if(cv.width!==Math.round(W*dpr)||cv.height!==Math.round(H*dpr)){cv.width=Math.round(W*dpr);cv.height=Math.round(H*dpr);cv.style.width=W+"px";cv.style.height=H+"px";}
  let psw=64,tsh=26;try{psw=I.pc().priceScale("right").width()||64;tsh=I.pc().timeScale().height()||26;}catch{}
  CW=W-psw;CH=H-tsh;cx.setTransform(dpr,0,0,dpr,0,0);cx.clearRect(0,0,W,H);
  const P=I.P;if(!(P.vpOn||P.tpoOn||P.sesOn||P.pnOn)||(I.hide&&I.hide())||(I.hideInd&&I.hideInd()))return;const v=visible();if(!v)return;
  cx.save();cx.beginPath();cx.rect(0,0,CW,CH);cx.clip();
  try{if(P.sesOn)sessions(v);}catch(e){console.error("ses",e);}
  try{if(P.tpoOn)tpo(v);}catch(e){console.error("tpo",e);}
  try{if(P.vpOn)volumeProfile(v);}catch(e){console.error("vp",e);}
  try{if(P.pnOn)panel(v);}catch(e){console.error("panel",e);}
  cx.restore();
}
function loop(){
  raf=requestAnimationFrame(loop);if(document.hidden||!I||!I.pc()||!I.main())return;const P=I.P;if(!(P.vpOn||P.tpoOn||P.sesOn||P.pnOn)||(I.hideInd&&I.hideInd())){const k="off"+(I.hideInd&&I.hideInd());if(sig!==k){sig=k;draw();}return;}
  let s="";try{const r=I.pc().timeScale().getVisibleLogicalRange();s=(r?r.from.toFixed(2)+","+r.to.toFixed(2):"")+"|"+(Y(1)||0).toFixed(1)+","+(Y(1e5)||0).toFixed(1)+"|"+I.cache().length+"|"+(I.cache().at(-1)||{}).close+"|"+(I.cache().at(-1)||{}).volume;}catch{}
  const pe=$("tv-price-c");s+="|"+(pe?pe.clientWidth+"x"+pe.clientHeight:"")+"|"+ver;
  if(s!==sig){sig=s;draw();}}
function mount(){
  const pe=$("tv-price-c");if(!pe||!I||!I.pc())return false;
  if(!cv||!pe.contains(cv)){pe.querySelectorAll("#tv-st").forEach(e=>e.remove());cv=document.createElement("canvas");cv.id="tv-st";cv.className="tv-st";pe.appendChild(cv);cx=cv.getContext("2d");}
  if(!raf)raf=requestAnimationFrame(loop);return true;}
const bump=()=>{ver++;};

/* ---- the block in the Indicators pop-up ---- */
const ck=(id,on,t)=>'<label class="tv-row"><input type="checkbox" id="'+id+'"'+(on?" checked":"")+'><span>'+t+'</span></label>';
const nm=(id,v,mn,mx)=>'<input type="number" id="'+id+'" value="'+v+'" min="'+mn+'" max="'+mx+'" inputmode="numeric">';
function popHtml(){const P=I.P;
  return'<h4>Volume &amp; market profile</h4>'+
   ck("st-vp",P.vpOn,"Volume profile (visible candles): POC, value area, high / low volume nodes")+
   '<div class="tv-row sub"><span>Rows · width % · value area %</span><span class="two">'+nm("st-vr",P.vpRows,12,160)+nm("st-vw",P.vpW,8,60)+nm("st-vv",P.vpVA,50,95)+'</span></div>'+
   '<div class="tv-row sub"><span>Side · buy/sell split</span><span class="two"><select id="st-vs"><option value="left"'+(P.vpSide!=="right"?" selected":"")+'>Left</option><option value="right"'+(P.vpSide==="right"?" selected":"")+'>Right</option></select><select id="st-vd"><option value="dir"'+(!P.vpDelta?" selected":"")+'>By candle colour</option><option value="clv"'+(P.vpDelta?" selected":"")+'>By close position</option></select></span></div>'+
   ck("st-pn",P.pnOn,"Profile columns on the right edge: VOLUME | DELTA | TPO per price row (visible candles)")+
   '<div class="tv-row sub"><span>Columns · width %</span><span class="two"><label class="tv-ck"><input type="checkbox" id="st-pv"'+(P.pnVol!==false?" checked":"")+'> Vol</label><label class="tv-ck"><input type="checkbox" id="st-pd"'+(P.pnDelta!==false?" checked":"")+'> Delta</label><label class="tv-ck"><input type="checkbox" id="st-pt"'+(P.pnTpo!==false?" checked":"")+'> TPO</label>'+nm("st-pw",P.pnW||24,10,50)+'</span></div>'+
   ck("st-tpo",P.tpoOn,"TPO / market profile per day (letters = 30 min, 15m or faster chart… up to 1h)")+
   ck("st-ses",P.sesOn,"Sessions (Asia · London · New York, UTC) and the liquidity they leave: untouched session highs / lows, previous day high / low")+
   '<div class="tv-row sub"><span>Show</span></div>'+ck("st-ss",P.sesShade!==false,"Session bands")+ck("st-sb",P.sesBox!==false,"Session high / low boxes")+ck("st-sl",P.sesLiq!==false,"Liquidity lines (dashed = still untouched, ✕ = swept)")+
   '<div class="tv-row"><span>Volume bars show</span><select id="st-vm"><option value="vol"'+(P.volMode!=="delta"?" selected":"")+'>Volume</option><option value="delta"'+(P.volMode==="delta"?" selected":"")+'>Delta volume (estimated buy − sell)</option></select></div>'+
   '<p class="muted">MEXC candles have no trade-by-trade buy / sell split, so delta and the buy / sell halves of the profile are estimated from where each candle closed inside its range.</p>';}
function wire(on,hooks){
  const P=I.P,s=()=>{I.save();bump();},g=id=>$(id);
  on("st-vp","change",e=>{P.vpOn=e.target.checked;s();});on("st-pn","change",e=>{P.pnOn=e.target.checked;s();hooks.pn&&hooks.pn();});on("st-pv","change",e=>{P.pnVol=e.target.checked;s();});on("st-pd","change",e=>{P.pnDelta=e.target.checked;s();});on("st-pt","change",e=>{P.pnTpo=e.target.checked;s();});on("st-tpo","change",e=>{P.tpoOn=e.target.checked;s();});on("st-ses","change",e=>{P.sesOn=e.target.checked;s();});
  on("st-ss","change",e=>{P.sesShade=e.target.checked;s();});on("st-sb","change",e=>{P.sesBox=e.target.checked;s();});on("st-sl","change",e=>{P.sesLiq=e.target.checked;s();});
  const n=(id,k,lo,hi)=>on(id,"change",e=>{P[k]=Math.min(hi,Math.max(lo,Math.round(+e.target.value)||lo));e.target.value=P[k];s();});
  n("st-vr","vpRows",12,160);n("st-pw","pnW",10,50);{const w=g("st-pw");if(w)w.addEventListener("change",()=>hooks.pn&&hooks.pn());}n("st-vw","vpW",8,60);n("st-vv","vpVA",50,95);
  on("st-vs","change",e=>{P.vpSide=e.target.value;s();});on("st-vd","change",e=>{P.vpDelta=e.target.value==="clv";s();});
  on("st-vm","change",e=>{P.volMode=e.target.value;s();hooks.volMode();});}

window.NvxST={calc,init(api){I=api;},sync(){if(I&&mount())bump();},detach(){cancelAnimationFrame(raf);raf=0;document.querySelectorAll("#tv-st").forEach(e=>e.remove());cv=cx=null;sig="";},popHtml,wire,bump};
})();
