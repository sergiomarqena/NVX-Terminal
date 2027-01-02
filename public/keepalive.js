/* Keeps alerts, voice and sound working while the window is in the background or minimised.
   Browsers slow normal timers of hidden pages to about 1 a minute and a page that polls only when visible sees nothing, so:
   - NvxBg.every(ms,fn): a timer that runs inside a Web Worker (workers are not throttled like page timers)
   - a Web Lock so the browser does not freeze / discard the page while it is open
   - sound + voice are resumed whenever the page changes state, and before each alert
   - NvxBg.notify(): a system notification when something good happens while the page is hidden */
(()=>{
let worker=null,seq=0;const cbs=new Map();
function boot(){
  if(worker||!window.Worker||!window.Blob||!window.URL)return;
  try{const src="const T=new Map();onmessage=e=>{const d=e.data;if(d.a==='s'){T.set(d.id,setInterval(()=>postMessage(d.id),d.ms));}else if(d.a==='c'){clearInterval(T.get(d.id));T.delete(d.id);}};";
    const u=URL.createObjectURL(new Blob([src],{type:"text/javascript"}));worker=new Worker(u);URL.revokeObjectURL(u);
    worker.onmessage=e=>{const f=cbs.get(e.data);if(f)try{f();}catch(err){}};worker.onerror=()=>{worker=null;};}catch{worker=null;}
}
function every(ms,fn){
  boot();
  if(!worker){const t=setInterval(fn,ms);return()=>clearInterval(t);}
  const id=++seq;cbs.set(id,fn);worker.postMessage({a:"s",id,ms});
  return()=>{cbs.delete(id);try{worker&&worker.postMessage({a:"c",id});}catch{}};
}
/* one shared heartbeat: anything that needs to run while hidden can hook it */
const beats=[];let beatOn=false;
function onBeat(fn){beats.push(fn);if(!beatOn){beatOn=true;every(5000,()=>{for(const f of beats)try{f();}catch{}});}}
try{if(navigator.locks&&navigator.locks.request)navigator.locks.request("nvx-keepalive",()=>new Promise(()=>{}));}catch{}
function wake(){
  try{if(window.NvxSound&&NvxSound.unlock)NvxSound.unlock();}catch{}
  try{if("speechSynthesis"in window){speechSynthesis.getVoices();if(speechSynthesis.paused)speechSynthesis.resume();}}catch{}
}
document.addEventListener("visibilitychange",wake);addEventListener("focus",wake);addEventListener("pageshow",wake);
try{if("speechSynthesis"in window){speechSynthesis.getVoices();speechSynthesis.addEventListener&&speechSynthesis.addEventListener("voiceschanged",()=>{});}}catch{}
onBeat(()=>{try{if("speechSynthesis"in window&&speechSynthesis.paused&&!speechSynthesis.speaking)speechSynthesis.resume();}catch{}});
async function notify(title,body,tag,url){
  try{if(!document.hidden||!("Notification"in window)||Notification.permission!=="granted")return false;
    const reg=await navigator.serviceWorker.ready;await reg.showNotification(title,{body,icon:"/icons/icon-192.png",tag:tag||("nvx-"+Date.now()),renotify:true,data:{url:url||"/"}});return true;}catch{return false;}
}
window.NvxBg={every,onBeat,notify,wake,hidden:()=>document.hidden};
})();
