/* "Why wasn't this coin alerted?" replay.
   Takes the candles of one coin and replays every RSI crossing of each enabled alert over the last ~36 h, then evaluates every extra gate of
   that alert (also-conditions, bar volume, volume flow, momentum, cooldown) with the numbers that existed at that moment. So for a pump you
   missed it says: "5m RSI crossed 60 at 23:05 - blocked by Momentum: candle size 0.31% under 0.95%".
   Pure functions (no network): the server fetches the candles and passes them in.
   Approximation, stated in the UI: the live engine watches the price tick by tick, the replay uses each bar's high/low, so a crossing that
   lasted only a few seconds can differ by a bar. Not replayable: 24h volume / market cap at that time, futures open interest history, the
   Pump Lab quality gate (these only exist as "now" values). */
import {featsAt} from "./hunt.js";

const MS={"1m":6e4,"5m":3e5,"15m":9e5,"1h":36e5,"4h":144e5,"1d":864e5,"1w":6048e5};
const P=14;
const val=(g,l)=>l===0?(g===0?50:100):100-100/(1+g/l);
/* Wilder RSI state (avg gain, avg loss) after every bar - same maths as the screener's rsi() */
function states(cl){
  const n=cl.length,st=new Array(n).fill(null);if(n<P+1)return st;
  let g=0,l=0;for(let i=1;i<=P;i++){const d=cl[i]-cl[i-1];g+=Math.max(d,0);l+=Math.max(-d,0);}g/=P;l/=P;st[P]=[g,l];
  for(let i=P+1;i<n;i++){const d=cl[i]-cl[i-1];g=(g*(P-1)+Math.max(d,0))/P;l=(l*(P-1)+Math.max(-d,0))/P;st[i]=[g,l];}
  return st;
}
const rsiAt=(st,i)=>st[i]?val(st[i][0],st[i][1]):null;
/* RSI of bar i if it were trading at `price` (state of the bar before + this price) */
function rsiLive(st,cl,i,price){const s=st[i-1];if(!s)return null;const d=price-cl[i-1];return val((s[0]*(P-1)+Math.max(d,0))/P,(s[1]*(P-1)+Math.max(-d,0))/P);}
const r1=x=>x==null||!Number.isFinite(x)?null:Math.round(x*10)/10;
const r2=x=>x==null||!Number.isFinite(x)?null:Math.round(x*100)/100;
const mean=a=>a.length?a.reduce((s,x)=>s+x,0)/a.length:0;

/* candles of timeframe tf that were already closed at time T (oldest first) */
const closedAt=(A,tf,T)=>{const ms=MS[tf];let k=A.length;while(k>0&&A[k-1][0]+ms>T)k--;return A.slice(0,k);};

/* rows: {tf: candles [[t,o,h,l,c,v],...] oldest first}; rules: enabled alert rules; hits: [{t,rule,held}] real alerts of this coin; opts: {now,hours} */
export function replay(rows,rules,hits,opts={}){
  const now=opts.now||Date.now(),from=now-(opts.hours||36)*3600000,out=[];
  for(const r of rules){
    const A=rows[r.tf],res={rule:r.name,tf:r.tf,level:r.level,op:r.op||"above",mode:r.mode||"live",crossings:[]};out.push(res);
    if(!A||A.length<P+3){res.note="Not enough "+r.tf+" candles to replay this alert.";continue;}
    const ms=MS[r.tf],cl=A.map(x=>x[4]),st=states(cl),R5=(rows["5m"]||[]).map(x=>({t:x[0],o:x[1],h:x[2],l:x[3],c:x[4],v:x[5]}));
    let lastFire=0;
    for(let i=P+2;i<A.length;i++){
      const t=A[i][0];if(t+ms<from)continue;
      const prev=rsiAt(st,i-1);if(prev==null)continue;
      let dir=null,v=null;
      if(r.mode==="close"){const c=rsiAt(st,i);if(c==null||i===A.length-1&&t+ms>now)continue;
        if(r.op!=="below"&&prev<r.level&&c>=r.level){dir="up";v=c;}else if(r.op!=="above"&&prev>r.level&&c<=r.level){dir="down";v=c;}}
      else{
        const hi=rsiLive(st,cl,i,A[i][2]),lo=rsiLive(st,cl,i,A[i][3]);
        if(r.op!=="below"&&prev<r.level&&hi>=r.level){dir="up";v=hi;}else if(r.op!=="above"&&prev>r.level&&lo<=r.level){dir="down";v=lo;}
      }
      if(!dir)continue;
      const px=dir==="up"?A[i][2]:A[i][3],T=r.mode==="close"?t+ms:t,gates=[];
      /* other-timeframe RSI conditions ("also") */
      for(const a of r.also||[]){
        const B=rows[a.tf];if(!B||B.length<P+3){gates.push({name:"Also "+a.tf+" RSI "+(a.op==="above"?"≥ ":"≤ ")+a.level,ok:true,detail:"no "+a.tf+" candles to check",unknown:true});continue;}
        let k=B.length-1;while(k>0&&B[k][0]>T)k--;
        const cb=B.map(x=>x[4]),sb=states(cb),x=rsiLive(sb,cb,k,px),ok=x!=null&&(a.op==="above"?x>=a.level:x<=a.level);
        gates.push({name:"Also "+a.tf+" RSI "+(a.op==="above"?"≥ ":"≤ ")+a.level,ok,detail:a.tf+" RSI was "+r1(x)});
      }
      /* bar volume filter */
      if(r.vol&&r.vol.on){
        const V=rows[r.vol.tf];
        if(!V)gates.push({name:"Bar volume "+r.vol.tf+" ≥ "+r.vol.mult+"× avg("+r.vol.len+")",ok:true,detail:"no candles",unknown:true});
        else{const k=closedAt(V,r.vol.tf,T);
          if(k.length<r.vol.len)gates.push({name:"Bar volume "+r.vol.tf,ok:false,detail:"not enough history"});
          else{const bar=k[k.length-1],avg=mean(k.slice(-r.vol.len).map(x=>x[5])),ratio=avg>0?bar[5]/avg:0;
            gates.push({name:"Bar volume "+r.vol.tf+" > "+r.vol.mult+"× its "+r.vol.len+"-bar average",ok:avg>0&&bar[5]>r.vol.mult*avg,detail:"last closed bar was "+r2(ratio)+"× its average"});}}
      }
      /* volume flow: volume run, buy/sell delta (open interest history is not available for the past) */
      const fl=r.flow;
      if(fl&&(fl.runOn||fl.dOn||fl.oiOn)){
        if(fl.runOn||fl.dOn){
          const F=rows[fl.tf];
          if(!F)gates.push({name:"Volume flow "+fl.tf,ok:true,detail:"no candles",unknown:true});
          else{const k=closedAt(F,fl.tf,T),n=k.length;
            if(n<fl.len+2)gates.push({name:"Volume flow "+fl.tf,ok:false,detail:"not enough history"});
            else{
              const sma=i2=>{let s=0;for(let j=i2-fl.len+1;j<=i2;j++)s+=k[j][5];return s/fl.len;};
              if(fl.runOn){let run=0;for(let i2=n-1;i2>=fl.len-1&&run<12;i2--){if(k[i2][5]>sma(i2))run++;else break;}
                gates.push({name:"Volume above its average for "+fl.run+"+ "+fl.tf+" bars in a row",ok:run>=fl.run,detail:"was above for "+run+" bars"});}
              if(fl.dOn){let sv=0,sd=0;for(let i2=Math.max(0,n-6);i2<n;i2++){const x=k[i2],rg=x[2]-x[3],clv=rg>0?((x[4]-x[3])-(x[2]-x[4]))/rg:0;sv+=x[5];sd+=x[5]*clv;}
                const d=sv>0?sd/sv*100:0;gates.push({name:"Buy/sell delta ≥ "+fl.dmin+"%",ok:d>=fl.dmin,detail:"estimated delta was "+Math.round(d)+"%"});}
            }}
        }
        if(fl.oiOn)gates.push({name:"Open interest +"+fl.oimin+"% in 1 h",ok:true,detail:"cannot be replayed (no OI history)",unknown:true});
      }
      /* momentum (same numbers as the Hunt report: latest closed 5m bars) */
      const m=r.mom;
      if(m&&(m.m60On||m.rngOn||m.lowOn)){
        const k5=closedAt(rows["5m"]||[],"5m",T),j=k5.length-1;
        const f=j>=62?featsAt(R5.slice(0,k5.length),j,{}):null;
        if(!f)gates.push({name:"Momentum",ok:true,detail:"coin too new for a momentum check (the engine lets it through)",unknown:true});
        else{
          if(m.rngOn)gates.push({name:"Candle size ≥ "+m.rng+"% of price",ok:f.rng>=m.rng,detail:"average high-low of the last hour was "+r2(f.rng)+"%"});
          if(m.m60On)gates.push({name:"Price up ≥ "+m.m60+"% in the last 60 min",ok:f.m60>=m.m60,detail:"60 min move was "+(f.m60>=0?"+":"")+r2(f.m60)+"%"});
          if(m.lowOn)gates.push({name:"≥ "+m.low+"% above the 3 h low",ok:f.low3>=m.low,detail:"was "+r2(f.low3)+"% above"});
        }
      }
      const failed=gates.filter(g=>!g.ok);
      let verdict="pass",why="";
      if(failed.length){verdict="blocked";why=failed.map(g=>g.name+" ("+g.detail+")").join(" · ");}
      else if(lastFire&&T-lastFire<(r.cooldownMin||30)*60000){verdict="cooldown";why="another alert on this coin fired less than "+(r.cooldownMin||30)+" min before";}
      else lastFire=T;
      const real=hits.find(h=>h.rule===r.name&&h.t>=t-ms&&h.t<=t+2*ms);
      res.crossings.push({t,dir,rsi:r1(v),prev:r1(prev),price:px,verdict,why,gates,fired:real?(real.held?"held":"sent"):null});
    }
    res.crossings=res.crossings.slice(-(opts.max||12)).reverse();
  }
  return out;
}
