/* Day / Night theme. The choice is remembered on this device; Night is the default. index.html sets the saved
   theme before the first paint (no flash), this file owns the toolbar button and tells the chart to repaint. */
(()=>{
const root=document.documentElement,btn=document.getElementById("theme");
const cur=()=>root.getAttribute("data-theme")==="light"?"light":"dark";
function paint(){
  const light=cur()==="light";
  if(btn){btn.textContent=light?"🌙 Night":"☀ Day";btn.title=light?"Switch to Night theme":"Switch to Day theme";}
  const m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute("content",light?"#eef2f7":"#080a0e");
}
function apply(t,save){
  root.setAttribute("data-theme",t==="light"?"light":"dark");
  if(save){try{localStorage.setItem("nvx-theme",t);}catch{}}
  paint();
  if(window.NvxChartTheme)NvxChartTheme();
  if(typeof schedulePlot==="function")schedulePlot();
  window.dispatchEvent(new Event("nvx-theme"));
}
if(btn)btn.onclick=()=>apply(cur()==="light"?"dark":"light",true);
window.NvxTheme={get:cur,set:t=>apply(t,true)};
paint();
})();
