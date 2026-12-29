/* Snow & Ice chart theme: the weather follows the market.
   Pumping coin  -> snowfall (heavier the harder it pumps).
   Dumping coin  -> water drops falling, with ripples where they land.
   Frost along the top edge. Purely decorative: it never touches the data and is switched off by "reduce motion". */
(()=>{
const $=id=>document.getElementById(id);
let I=null,cv=null,cx=null,raf=0,last=0,W=0,H=0,flakes=[],drops=[],rips=[],mood=0,moodAt=0,ice=[];
const rnd=(a,b)=>a+Math.random()*(b-a);
const reduce=()=>{try{return matchMedia("(prefers-reduced-motion: reduce)").matches;}catch{return false;}};
function readMood(){
  const now=Date.now();if(now-moodAt<1500)return;moodAt=now;const cs=I.cache(),n=cs.length;if(n<3){mood=0;return;}
  const k=Math.min(n-1,24),a=cs[n-1-k].close,b=cs[n-1].close,net=(b/a-1)*100,body=(cs[n-1].close/cs[n-1].open-1)*100;
  /* the last 24 candles decide, the live candle nudges: -1 (hard dump) .. +1 (hard pump) */
  mood=Math.max(-1,Math.min(1,Math.tanh(net/(I.step()>=3600?4:1.4))*.8+Math.tanh(body/.6)*.2));}
function mkIce(){ice=[];const n=Math.max(10,Math.round(W/46));for(let i=0;i<n;i++)ice.push({x:(i+rnd(.1,.9))*W/n,h:rnd(8,26),w:rnd(5,11)});}
function spawn(dt){
  const m=mood,pump=m>=0,inten=Math.abs(m);
  if(pump){const want=Math.round(30+inten*130);while(flakes.length<want)flakes.push({x:rnd(0,W),y:rnd(-20,H*.6),r:rnd(1,3.2),v:rnd(18,46)*(1+inten),s:rnd(0,6.28),a:rnd(.5,1)});}
  else{const want=Math.round(14+inten*60);while(flakes.length>want*.4)flakes.pop();}
  if(!pump){const rate=(6+inten*38)*dt;let c=rate;while(c>0&&drops.length<160){if(Math.random()<Math.min(1,c))drops.push({x:rnd(0,W),y:rnd(-40,0),v:rnd(260,520)*(.7+inten),l:rnd(8,18),r:rnd(1,2.2)});c--;}}
}
function frame(t){
  raf=requestAnimationFrame(frame);if(document.hidden||!I||!I.pc())return;if(t-last<33)return;const dt=Math.min(.08,(t-last)/1000);last=t;
  const pe=$("tv-price-c");if(!pe||!cv)return;const dpr=Math.min(2,window.devicePixelRatio||1);
  if(pe.clientWidth!==W||pe.clientHeight!==H){W=pe.clientWidth;H=pe.clientHeight;cv.width=Math.round(W*dpr);cv.height=Math.round(H*dpr);cv.style.width=W+"px";cv.style.height=H+"px";mkIce();}
  let psw=64,tsh=26;try{psw=I.pc().priceScale("right").width()||64;tsh=I.pc().timeScale().height()||26;}catch{}
  const CW=W-psw,CH=H-tsh;cx.setTransform(dpr,0,0,dpr,0,0);cx.clearRect(0,0,W,H);cx.save();cx.beginPath();cx.rect(0,0,CW,CH);cx.clip();
  readMood();const still=reduce();
  /* frost along the top edge and a faint cold light in the corners */
  const g=cx.createLinearGradient(0,0,0,70);g.addColorStop(0,"rgba(220,245,255,.16)");g.addColorStop(1,"rgba(220,245,255,0)");cx.fillStyle=g;cx.fillRect(0,0,CW,70);
  cx.fillStyle="rgba(226,247,255,.5)";for(const q of ice){if(q.x>CW)continue;cx.beginPath();cx.moveTo(q.x-q.w/2,0);cx.lineTo(q.x+q.w/2,0);cx.lineTo(q.x,q.h);cx.closePath();cx.fill();}
  if(!still){
    spawn(dt);
    cx.fillStyle="#fff";
    for(const f of flakes){f.y+=f.v*dt;f.s+=dt*1.6;f.x+=Math.sin(f.s)*14*dt;if(f.y>CH+6){if(mood>=0){f.y=rnd(-30,-4);f.x=rnd(0,CW);}else f.y=1e9;}
      cx.globalAlpha=f.a*(mood>=0?1:.4);cx.beginPath();cx.arc(f.x,f.y,f.r,0,6.283);cx.fill();}
    flakes=flakes.filter(f=>f.y<1e8);cx.globalAlpha=1;
    cx.lineCap="round";
    for(const d of drops){d.y+=d.v*dt;
      if(d.y>=CH-2){rips.push({x:d.x,y:CH-3,r:1,a:.7});d.dead=true;continue;}
      const gr=cx.createLinearGradient(d.x,d.y-d.l,d.x,d.y);gr.addColorStop(0,"rgba(90,160,255,0)");gr.addColorStop(1,"rgba(120,190,255,.9)");cx.strokeStyle=gr;cx.lineWidth=d.r*1.6;cx.beginPath();cx.moveTo(d.x,d.y-d.l);cx.lineTo(d.x,d.y);cx.stroke();
      cx.fillStyle="rgba(170,215,255,.95)";cx.beginPath();cx.arc(d.x,d.y,d.r*1.1,0,6.283);cx.fill();}
    drops=drops.filter(d=>!d.dead);
    for(const r of rips){r.r+=60*dt;r.a-=1.3*dt;if(r.a<=0){r.dead=true;continue;}cx.strokeStyle="rgba(140,200,255,"+r.a.toFixed(2)+")";cx.lineWidth=1.2;cx.beginPath();cx.ellipse(r.x,r.y,r.r,r.r*.28,0,0,6.283);cx.stroke();}
    rips=rips.filter(r=>!r.dead).slice(-80);
    if(mood>=0)drops.length=0;else if(flakes.length>40)flakes.length=40;
  }
  cx.restore();
}
/* the chart is rebuilt but its container stays, so an old snow canvas would be left behind (frozen icicles and drops): always remove every one */
function wipe(){document.querySelectorAll("canvas.tv-snow").forEach(e=>e.remove());}
function sync(){
  if(!I)return;const on=!!(I.colors().ice&&I.pc()),pe=$("tv-price-c");
  const root=$("tvx-root");if(root)root.classList.toggle("tv-ice",!!I.colors().ice);
  if(!on||!pe){wipe();cv=cx=null;cancelAnimationFrame(raf);raf=0;return;}
  if(!cv||!pe.contains(cv)){wipe();cv=document.createElement("canvas");cv.id="tv-snow";cv.className="tv-snow";pe.appendChild(cv);cx=cv.getContext("2d");W=H=0;flakes=[];drops=[];rips=[];}
  if(!raf)raf=requestAnimationFrame(frame);}
window.NvxSnow={init(api){I=api;},sync,detach(){cancelAnimationFrame(raf);raf=0;wipe();cv=cx=null;}};
})();
