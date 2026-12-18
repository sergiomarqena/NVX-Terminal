/* Order-block engine for NEXTRA (pure functions, no network). Works on candle rows [t,o,h,l,c,v,...], oldest first.
   Everything uses only bars up to the bar being judged, so a replay over history (the backtest) sees exactly what the live scan would have seen.
   ORDER BLOCK  = the last opposite candle before a displacement that breaks structure (a close beyond the last swing high / low).
                  demand OB = last down candle before an up-move, supply OB = last up candle before a down-move.
   FRESH        = price has not come back into the zone since it formed.     RETESTED = it came back before, held (left by 1+ ATR), and is now tested again.
   MAJOR        = the move that left the zone was very strong (4+ ATR) or the zone sits at the extreme of the last 100 bars, or a 4h OB overlaps it.
   SWEEP        = a wick takes out a swing high / low (liquidity) and the bar closes back inside: stops were hunted, price rejected.
   A signal needs a REJECTION bar (tags the zone / sweeps the level, closes back out on the right side), a stop beyond the zone / wick, and a target
   (the next opposite zone edge or swing level) that pays at least minRR. A trade against the 4h structure is only taken from a MAJOR zone. */
const PL=5;                                   // pivot length (bars each side)
export const OB_DEF={tf:"1h",fresh:true,retest:true,sweep:true,majorOnly:false,trend:true,minRR:1.5,maxRR:4,holdBars:48,cooldownBars:3,dispMin:2,majorDisp:4,maxAge:300,stopAtr:.25};
const MS={"15m":9e5,"1h":36e5,"4h":144e5,"1d":864e5};
export const HTF={"15m":"1h","1h":"4h","4h":"1d","1d":"1d"};
export const tfMs=tf=>MS[tf]||36e5;

export function atrOf(c,n=14){
  const a=new Array(c.length).fill(0);let s=0;
  for(let i=0;i<c.length;i++){
    const pc=i?c[i-1][4]:c[i][4],tr=Math.max(c[i][2]-c[i][3],Math.abs(c[i][2]-pc),Math.abs(c[i][3]-pc));
    if(i<n){s+=tr;a[i]=s/(i+1);}else a[i]=(a[i-1]*(n-1)+tr)/n;
  }
  return a;
}
/* confirmed pivots: a pivot at p is known from bar p+PL on */
export function pivotsOf(c,L=PL){
  const hi=[],lo=[];
  for(let p=L;p<c.length-L;p++){
    let h=true,l=true;
    for(let k=p-L;k<=p+L;k++){if(k===p)continue;if(c[k][2]>=c[p][2]&&k<p||c[k][2]>c[p][2]&&k>p)h=false;if(c[k][3]<=c[p][3]&&k<p||c[k][3]<c[p][3]&&k>p)l=false;}
    if(h)hi.push({i:p,p:c[p][2],conf:p+L});if(l)lo.push({i:p,p:c[p][3],conf:p+L});
  }
  return{hi,lo};
}
/* 4h (or 1d) structure bias per candle: +1 higher highs and higher lows, -1 lower highs and lower lows, else 0 */
export function biasSeries(c){
  const{hi,lo}=pivotsOf(c,2),out=new Array(c.length).fill(0);
  for(let k=0;k<c.length;k++){
    const h=hi.filter(x=>x.conf<=k).slice(-2),l=lo.filter(x=>x.conf<=k).slice(-2);
    if(h.length<2||l.length<2)continue;
    const up=h[1].p>h[0].p&&l[1].p>l[0].p,dn=h[1].p<h[0].p&&l[1].p<l[0].p;out[k]=up?1:dn?-1:0;
  }
  return out;
}

/* all order blocks of a series, with their life (touch clusters, held bounces, broken bar) worked out causally */
export function buildZones(c,atr,o=OB_DEF){
  const n=c.length,zones=[],P=pivotsOf(c);
  let curH=null,curL=null,ih=0,il=0;
  for(let j=PL*2;j<n;j++){
    while(ih<P.hi.length&&P.hi[ih].conf<=j){curH=P.hi[ih++];}
    while(il<P.lo.length&&P.lo[il].conf<=j){curL=P.lo[il++];}
    const a=atr[j];if(!(a>0))continue;
    if(curH&&c[j][4]>curH.p){                                           // bullish break of structure -> demand OB
      curH=null;let s=j;for(let k=Math.max(0,j-8);k<=j;k++)if(c[k][3]<c[s][3])s=k;
      const disp=(c[j][2]-c[s][3])/a;
      if(disp>=o.dispMin&&c[j][4]-c[j][1]>.5*a){
        let ob=-1;for(let k=Math.min(j-1,s+1);k>=Math.max(0,s-3);k--)if(c[k][4]<c[k][1]){ob=k;break;}if(ob<0)ob=s;
        zones.push(mkZone(c,atr,1,ob,j,disp,o));
      }
    }
    if(curL&&c[j][4]<curL.p){                                           // bearish break -> supply OB
      curL=null;let s=j;for(let k=Math.max(0,j-8);k<=j;k++)if(c[k][2]>c[s][2])s=k;
      const disp=(c[s][2]-c[j][3])/a;
      if(disp>=o.dispMin&&c[j][1]-c[j][4]>.5*a){
        let ob=-1;for(let k=Math.min(j-1,s+1);k>=Math.max(0,s-3);k--)if(c[k][4]>c[k][1]){ob=k;break;}if(ob<0)ob=s;
        zones.push(mkZone(c,atr,-1,ob,j,disp,o));
      }
    }
  }
  /* de-duplicate zones of the same side that sit on the same candles */
  const out=[];for(const z of zones){if(out.some(y=>y.dir===z.dir&&Math.abs(y.ob-z.ob)<=2))continue;out.push(z);}
  for(const z of out)life(c,atr,z,o);
  return out;
}
function mkZone(c,atr,dir,ob,j,disp,o){
  let lo=c[ob][3],hi=c[ob][2];if(hi-lo>2.5*atr[ob]){lo=Math.min(c[ob][1],c[ob][4]);hi=Math.max(c[ob][1],c[ob][4]);}
  let ext=false;
  if(dir>0){let m=Infinity;for(let k=Math.max(0,ob-100);k<=j;k++)m=Math.min(m,c[k][3]);ext=c[ob][3]<=m+.3*atr[j];}
  else{let m=-Infinity;for(let k=Math.max(0,ob-100);k<=j;k++)m=Math.max(m,c[k][2]);ext=c[ob][2]>=m-.3*atr[j];}
  return{dir,lo,hi,mid:(lo+hi)/2,ob,j,disp,ext,major:disp>=o.majorDisp||(ext&&disp>=2.5),clusters:[],brokenAt:null};
}
function life(c,atr,z,o){
  const n=c.length;let cl=null,lastOv=-9;
  for(let k=z.j+1;k<n&&k<=z.j+o.maxAge;k++){
    const a=atr[k]||atr[z.j],b=c[k];
    if(z.dir>0?b[4]<z.lo-.1*a:b[4]>z.hi+.1*a){z.brokenAt=k;break;}
    const ov=b[3]<=z.hi&&b[2]>=z.lo;
    if(cl&&cl.heldAt==null&&k>cl.e){                                      // price left the zone: did it get away by 1 ATR?
      const away=z.dir>0?b[2]-z.hi:z.lo-b[3];if(away>=a)cl.heldAt=k;
    }
    if(ov){
      if(k-lastOv>1){cl={s:k,e:k,trig:null,heldAt:null};z.clusters.push(cl);}else cl.e=k;lastOv=k;
      const rng=b[2]-b[3]||1e-9,rej=z.dir>0?(b[4]>=z.mid&&b[4]>b[1]&&(b[4]-b[3])/rng>=.5):(b[4]<=z.mid&&b[4]<b[1]&&(b[2]-b[4])/rng>=.5);
      if(rej&&cl.trig==null)cl.trig=k;
    }
  }
}
/* swept swing levels: a wick through a confirmed swing point and a close back inside */
export function sweepAt(c,atr,P,i,dir,o=OB_DEF){
  const b=c[i],a=atr[i];if(!(a>0))return null;const rng=b[2]-b[3];if(rng<.8*a)return null;
  const arr=dir>0?P.lo:P.hi;let best=null;
  for(let q=arr.length-1;q>=0;q--){
    const p=arr[q];if(p.conf>=i)continue;if(i-p.i>120)break;
    let free=true;for(let k=p.i+1;k<i;k++){if(dir>0?c[k][3]<p.p:c[k][2]>p.p){free=false;break;}}
    if(!free)continue;
    const through=dir>0?p.p-b[3]:b[2]-p.p;if(through<.1*a)continue;
    const back=dir>0?(b[4]>p.p&&b[4]>b[1]&&(b[4]-b[3])/rng>=.55):(b[4]<p.p&&b[4]<b[1]&&(b[2]-b[4])/rng>=.55);
    if(!back)continue;
    const eq=arr.filter(x=>x!==p&&x.conf<i&&Math.abs(x.p-p.p)/p.p<.002).length;
    if(!best||through>best.through)best={level:p.p,through,eq:eq>0};
  }
  return best;
}

/* the whole context for one series, built once and queried bar by bar */
export function context(c,c4,o=OB_DEF){
  const atr=atrOf(c),zones=buildZones(c,atr,o),P=pivotsOf(c);
  const bias=c4&&c4.length>12?biasSeries(c4):null;
  let z4=[];if(c4&&c4.length>40){const a4=atrOf(c4);z4=buildZones(c4,a4,{...o,maxAge:200});}
  return{c,c4,atr,zones,P,bias,z4};
}
const biasAt=(X,i)=>{if(!X.bias||!X.c4)return 0;const t=X.c[i][0];let k=X.c4.length-1;while(k>0&&X.c4[k][6]!=null&&X.c4[k][6]>t)k--;return X.bias[k]||0;};
const overlap4=(X,z)=>X.z4.some(y=>y.dir===z.dir&&y.lo<=z.hi&&y.hi>=z.lo&&X.c4[y.j][0]<=X.c[z.j][0]+864e5);

/* everything tradeable on bar i (closed bar) */
export function setupsAt(X,i,o=OB_DEF){
  const{c,atr,zones,P}=X,b=c[i],a=atr[i],out=[];if(!(a>0)||i<40)return out;
  const bias=biasAt(X,i);
  for(const dir of[1,-1]){
    const types=[];let zz=null;
    for(const z of zones){
      if(z.dir!==dir||z.j>=i||(z.brokenAt!=null&&z.brokenAt<=i)||i-z.j>o.maxAge)continue;
      const cl=z.clusters.find(x=>x.trig===i);if(!cl)continue;
      const prior=z.clusters.filter(x=>x.e<cl.s),held=prior.filter(x=>x.heldAt!=null&&x.heldAt<i);
      const kind=prior.length===0?"FRESH":held.length>=1&&held.length<=(o.maxTests||3)?"RETESTED":null;if(!kind)continue;
      if(!zz||(z.major&&!zz.z.major)||(kind==="RETESTED"&&zz.kind==="FRESH"))zz={z,kind,held:held.length};
    }
    const sw=o.sweep?sweepAt(c,atr,P,i,dir,o):null;
    if(!zz&&!sw)continue;
    let kind,tags=[],major=false,level=null,zone=null;
    if(zz){
      kind=zz.kind;zone={lo:zz.z.lo,hi:zz.z.hi};major=zz.z.major||overlap4(X,zz.z);
      tags.push(kind+" OB");if(major)tags.push("MAJOR");if(zz.held>1)tags.push("tested "+zz.held+"×");if(sw)tags.push("SWEEP"+(sw.eq?" (equal "+(dir>0?"lows":"highs")+")":""));
      if(kind==="FRESH"&&!o.fresh||kind==="RETESTED"&&!o.retest)continue;
    }else{kind="SWEEP";tags.push("LIQUIDITY SWEEP"+(sw.eq?" (equal "+(dir>0?"lows":"highs")+")":""));
      /* a sweep right at a zone that was touched within the last 3 bars counts as sweep + OB */
    }
    if(!zz&&sw){
      const near=zones.find(z=>z.dir===dir&&z.j<i&&(z.brokenAt==null||z.brokenAt>i)&&(dir>0?b[3]<=z.hi&&b[3]>=z.lo-a:b[2]>=z.lo&&b[2]<=z.hi+a));
      if(near){tags.unshift((near.major?"MAJOR ":"")+"OB + SWEEP");major=near.major;zone={lo:near.lo,hi:near.hi};kind="SWEEP+OB";}
    }
    if(o.majorOnly&&!major)continue;
    if(o.trend&&bias&&bias!==dir&&!major)continue;
    const entry=b[4],stopBase=zone?(dir>0?Math.min(zone.lo,b[3]):Math.max(zone.hi,b[2])):(dir>0?b[3]:b[2]);
    const stop=dir>0?stopBase-o.stopAtr*a:stopBase+o.stopAtr*a,risk=Math.abs(entry-stop);
    if(risk<.3*a||risk>3.2*a)continue;
    /* targets: the near edge of the next opposite zone and swing levels beyond the entry */
    const lv=[];
    for(const z of zones){if(z.dir===-dir&&z.j<i&&(z.brokenAt==null||z.brokenAt>i))lv.push(dir>0?z.lo:z.hi);}
    for(const p of dir>0?P.hi:P.lo){if(p.conf<=i&&i-p.i<250)lv.push(p.p);}
    const ok=lv.filter(v=>dir>0?v>entry:v<entry).sort((x,y)=>dir>0?x-y:y-x);
    let tp=null;for(const v of ok){if(Math.abs(v-entry)/risk>=o.minRR){tp=v;break;}}
    if(tp==null)continue;
    const reach=Math.abs(tp-entry)/risk;if(reach>o.maxRR)tp=entry+dir*o.maxRR*risk;
    out.push({i,t:b[0],dir,kind,tags,major,entry,stop,tp,risk,rr:Math.abs(tp-entry)/risk,zone,atr:a,bias});
  }
  return out;
}

/* replay: one position per series at a time, stop checked before target inside a bar (the cautious way), stop to break-even after +1R */
export function simulate(X,o=OB_DEF,cost=.1,from=60){
  const{c}=X,trades=[];let busy=-1,cd=-1;
  for(let i=from;i<c.length-1;i++){
    if(i<=busy||i<cd)continue;
    const ss=setupsAt(X,i,o);if(!ss.length)continue;
    ss.sort((x,y)=>(y.major-x.major)||(y.rr-x.rr));const s=ss[0];
    let sl=s.stop,be=false,exit=null,why="TIME",k;
    for(k=i+1;k<c.length&&k<=i+o.holdBars;k++){
      const b=c[k];
      if(s.dir>0?b[3]<=sl:b[2]>=sl){exit=sl;why=be?"BREAKEVEN":"STOP";break;}
      if(s.dir>0?b[2]>=s.tp:b[3]<=s.tp){exit=s.tp;why="TARGET";break;}
      if(!be&&(s.dir>0?b[2]>=s.entry+s.risk:b[3]<=s.entry-s.risk)){be=true;sl=s.entry;}
    }
    if(exit==null){k=Math.min(k,c.length-1);exit=c[k][4];}
    const pct=s.dir*(exit/s.entry-1)*100,riskPct=s.risk/s.entry*100;
    trades.push({...s,exit,why,bars:k-i,net:pct-cost,r:(pct-cost)/riskPct});
    busy=k;cd=k+o.cooldownBars;
  }
  return trades;
}
export function summarise(tr){
  const f=a=>{const n=a.length;if(!n)return{n:0,win:null,avgR:null,sumR:0,avg:null};const w=a.filter(x=>x.net>0).length,s=a.reduce((x,y)=>x+y.r,0);
    return{n,win:Math.round(w/n*100),avgR:Math.round(s/n*100)/100,sumR:Math.round(s*10)/10,avg:Math.round(a.reduce((x,y)=>x+y.net,0)/n*100)/100};};
  const by={};
  for(const t of tr){for(const k of new Set([t.kind==="SWEEP+OB"?"SWEEP+OB":t.kind,t.major?"MAJOR":null,t.tags.some(x=>/SWEEP/.test(x))?"HAS SWEEP":null,t.dir>0?"LONG":"SHORT"].filter(Boolean)))(by[k]=by[k]||[]).push(t);}
  const out={all:f(tr),by:{}};for(const[k,a]of Object.entries(by))out.by[k]=f(a);
  let eq=0,pk=0,dd=0;for(const t of tr){eq+=t.r;pk=Math.max(pk,eq);dd=Math.max(dd,pk-eq);}out.maxDD=Math.round(dd*10)/10;
  return out;
}
