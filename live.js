/* LIVE CANDLES. The REST candle of an exchange can be 10-30 s behind, so a 1m candle seems to "jump" instead of moving.
   This relays the exchange's own push.kline feed (wss .../edge, sub.kline) to the chart tab: one upstream socket per symbol+interval
   that someone is watching (closed again 30 s after the last viewer leaves). Browsers connect to /live and send {s:"BTCUSDT",iv:"1m"}.
   If the upstream is unavailable nothing breaks: the chart simply keeps polling like before. */
import {WebSocketServer,WebSocket} from "ws";
const IV={"1m":"Min1","5m":"Min5","15m":"Min15","30m":"Min30","1h":"Min60","4h":"Hour4","8h":"Hour8","1d":"Day1","1w":"Week1"};
const MAX_UP=40;
export function createLive({server,url,fsymOf,logErr}){
  const wss=new WebSocketServer({noServer:true,perMessageDeflate:false});
  const ups=new Map(); // key -> {ws,viewers:Set,last,idleT,tries,pingT,closed}
  let upgradeOk=0;
  function openUp(key,fsym,iv){
    const u={key,fsym,iv,ws:null,viewers:new Set(),last:null,idleT:null,tries:0,pingT:null,retryT:null,closed:false,at:0};
    ups.set(key,u);connect(u);return u;}
  function connect(u){
    if(u.closed)return;
    let ws;try{ws=new WebSocket(url,{handshakeTimeout:8000,perMessageDeflate:false});}catch(e){logErr(e);return retry(u);}
    u.ws=ws;
    ws.on("open",()=>{u.tries=0;try{ws.send(JSON.stringify({method:"sub.kline",param:{symbol:u.fsym,interval:IV[u.iv]}}));}catch{}
      clearInterval(u.pingT);u.pingT=setInterval(()=>{try{ws.send(JSON.stringify({method:"ping"}));}catch{}},15000);});
    ws.on("message",buf=>{let m;try{m=JSON.parse(String(buf));}catch{return;}
      if(m.channel!=="push.kline"||!m.data)return;const d=m.data;
      const t=Number(d.t),o=Number(d.o),h=Number(d.h),l=Number(d.l),c=Number(d.c);if(!(t>0)||!(c>0))return;
      const k={s:u.key.split("|")[0],iv:u.iv,k:[t*1000,o,h,l,c,Number(d.q)||0],at:Date.now()};u.last=k;u.at=k.at;
      const msg=JSON.stringify(k);for(const v of u.viewers)if(v.readyState===WebSocket.OPEN)v.send(msg);});
    ws.on("close",()=>{clearInterval(u.pingT);if(!u.closed&&u.viewers.size)retry(u);});
    ws.on("error",e=>{try{ws.close();}catch{}});}
  function retry(u){if(u.closed||u.retryT)return;u.tries++;u.retryT=setTimeout(()=>{u.retryT=null;if(!u.closed&&u.viewers.size)connect(u);},Math.min(30000,1000*2**Math.min(u.tries,5)));}
  function closeUp(u){u.closed=true;clearInterval(u.pingT);clearTimeout(u.retryT);clearTimeout(u.idleT);try{u.ws&&u.ws.close();}catch{}ups.delete(u.key);}
  function leave(v){if(!v.up)return;const u=v.up;v.up=null;u.viewers.delete(v);if(!u.viewers.size){clearTimeout(u.idleT);u.idleT=setTimeout(()=>{if(!u.viewers.size)closeUp(u);},30000);}}
  wss.on("connection",v=>{
    v.up=null;
    v.on("message",buf=>{let m;try{m=JSON.parse(String(buf));}catch{return;}
      if(m.unsub){leave(v);return;}
      const sym=String(m.s||"").toUpperCase(),iv=String(m.iv||"");if(!IV[iv]||!/^[A-Z0-9]{3,24}$/.test(sym))return;
      const fsym=fsymOf(sym);if(!fsym){try{v.send(JSON.stringify({err:"no-futures",s:sym}));}catch{}return;}
      const key=sym+"|"+iv;leave(v);
      let u=ups.get(key);if(!u){if(ups.size>=MAX_UP){try{v.send(JSON.stringify({err:"busy",s:sym}));}catch{}return;}u=openUp(key,fsym,iv);}
      clearTimeout(u.idleT);u.viewers.add(v);v.up=u;
      if(u.last&&Date.now()-u.at<60000)try{v.send(JSON.stringify(u.last));}catch{}});
    v.on("close",()=>leave(v));v.on("error",()=>leave(v));
    v.isAlive=true;v.on("pong",()=>{v.isAlive=true;});});
  setInterval(()=>{for(const v of wss.clients){if(!v.isAlive){try{v.terminate();}catch{}continue;}v.isAlive=false;try{v.ping();}catch{}}},25000).unref();
  return{
    handle(req,socket,head){wss.handleUpgrade(req,socket,head,ws=>wss.emit("connection",ws,req));},
    stats:()=>({viewers:wss.clients.size,upstream:[...ups.values()].map(u=>({key:u.key,viewers:u.viewers.size,open:!!(u.ws&&u.ws.readyState===1),ageMs:u.at?Date.now()-u.at:null}))})
  };
}
