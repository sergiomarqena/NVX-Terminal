/* Night / Day / GL (glass) theme. The choice is remembered on this device; Night is the default. index.html sets the saved
   theme before the first paint (no flash), this file owns the toolbar button and tells the chart to repaint. */
(()=>{
const root=document.documentElement,btn=document.getElementById("theme");
const cur=()=>{const t=root.getAttribute("data-theme");return t==="light"||t==="glass"?t:"dark";};
const NEXT={dark:"light",light:"glass",glass:"dark"};
function paint(){
  const c=cur();
  if(btn){btn.textContent={dark:"☀ Day",light:"◈ GL",glass:"🌙 Night"}[c];btn.title={dark:"Switch to Day theme",light:"Switch to GL (glass) theme",glass:"Switch to Night theme"}[c];}
  const m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute("content",{dark:"#080a0e",light:"#eef2f7",glass:"#050810"}[c]);
}
function apply(t,save){
  root.setAttribute("data-theme",t==="light"||t==="glass"?t:"dark");
  if(save){try{localStorage.setItem("nvx-theme",t);}catch{}}
  paint();
  if(window.NvxChartTheme)NvxChartTheme();
  if(typeof schedulePlot==="function")schedulePlot();
  window.dispatchEvent(new Event("nvx-theme"));
}
if(btn)btn.onclick=()=>apply(NEXT[cur()],true);
window.NvxTheme={get:cur,set:t=>apply(t,true)};
paint();
})();
