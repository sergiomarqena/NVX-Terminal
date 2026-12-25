/* Builds public/theme-v2.css (the V2 "lab terminal" theme) from public/styles.css + public/nextra.css.
   Every colour is mapped by role instead of being written by hand: cool blue/grey surfaces, borders and text are re-tinted to a deep
   teal "oscilloscope" palette, the blue accent becomes phosphor cyan, and the meaning colours (green up / red down / amber / violet STRONG) are kept.
   Hand-written V2 rules (monospace type, sharp corners, scan-lines, corner brackets, telemetry strip, boot screen) live in tools/v2-extra.css.
     npm i --no-save postcss && node tools/gen-v2-theme.mjs */
import fs from "node:fs";
import postcss from "postcss";
const SRCS=["../public/styles.css","../public/nextra.css"].map(p=>new URL(p,import.meta.url)),EXTRA=new URL("./v2-extra.css",import.meta.url),OUT=new URL("../public/theme-v2.css",import.meta.url);
const clamp=(x,a=0,b=1)=>Math.min(b,Math.max(a,x));
function parse(tok){
  tok=tok.trim().toLowerCase();let m;
  if(tok==="white")return{r:255,g:255,b:255,a:1};if(tok==="black")return{r:0,g:0,b:0,a:1};
  if(m=tok.match(/^#([0-9a-f]{3,8})$/)){let h=m[1];if(h.length===3||h.length===4)h=[...h].map(c=>c+c).join("");if(h.length!==6&&h.length!==8)return null;
    return{r:parseInt(h.slice(0,2),16),g:parseInt(h.slice(2,4),16),b:parseInt(h.slice(4,6),16),a:h.length===8?parseInt(h.slice(6,8),16)/255:1};}
  if(m=tok.match(/^rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:[ ,/]+([\d.]+%?))?\s*\)$/)){const a=m[4]==null?1:m[4].endsWith("%")?parseFloat(m[4])/100:parseFloat(m[4]);return{r:+m[1],g:+m[2],b:+m[3],a};}
  return null;
}
function toHsl({r,g,b}){r/=255;g/=255;b/=255;const mx=Math.max(r,g,b),mn=Math.min(r,g,b),l=(mx+mn)/2;let h=0,s=0;if(mx!==mn){const d=mx-mn;s=l>.5?d/(2-mx-mn):d/(mx+mn);h=mx===r?(g-b)/d+(g<b?6:0):mx===g?(b-r)/d+2:(r-g)/d+4;h*=60;}return{h,s,l};}
function fromHsl({h,s,l}){h=((h%360)+360)%360/360;const f=(p,q,t)=>{if(t<0)t+=1;if(t>1)t-=1;return t<1/6?p+(q-p)*6*t:t<1/2?q:t<2/3?p+(q-p)*(2/3-t)*6:p;};
  let r,g,b;if(s===0)r=g=b=l;else{const q=l<.5?l*(1+s):l+s-l*s,p=2*l-q;r=f(p,q,h+1/3);g=f(p,q,h);b=f(p,q,h-1/3);}return{r:Math.round(r*255),g:Math.round(g*255),b:Math.round(b*255)};}
const lin=c=>{c/=255;return c<=.03928?c/12.92:((c+.055)/1.055)**2.4;};
const lum=({r,g,b})=>.2126*lin(r)+.7152*lin(g)+.0722*lin(b);
const contrastWhite=c=>1.05/(lum(c)+.05);
const hex=({r,g,b,a=1})=>"#"+[r,g,b].map(v=>v.toString(16).padStart(2,"0")).join("")+(a<1?Math.round(a*255).toString(16).padStart(2,"0"):"");
const rgba=({r,g,b,a})=>a<1?`rgba(${r},${g},${b},${+a.toFixed(3)})`:hex({r,g,b});
const COLOR_RE=/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|\bwhite\b|\bblack\b/g;
const PROP_RE=/^(color|background|background-color|background-image|border|border-(top|right|bottom|left)(-color)?|border-color|outline|outline-color|box-shadow|text-shadow|fill|stroke|caret-color)$/;
const roleOf=p=>/^(color|caret-color|fill|stroke)$/.test(p)?"text":/^(border|outline)/.test(p)?"border":/shadow/.test(p)?"shadow":"surface";
const TEAL=222;
function mapColor(tok,prop){
  const c=parse(tok);if(!c||c.a<.01)return tok;const h=toHsl(c),role=roleOf(prop);
  const saturated=h.s>=.35&&h.l>=.22&&h.l<=.9;
  if(saturated){
    if(h.h>=195&&h.h<=262)return rgba({...fromHsl({h:208+(h.h-222)*.25,s:Math.min(1,Math.max(.9,h.s)),l:Math.min(.66,h.l+.1)}),a:c.a});   // blue accent -> electric blue
    return tok;                                                                                                              // green / red / amber / violet keep their meaning
  }
  if(h.l>.93&&h.s<.3)return role==="text"?rgba({...fromHsl({h:TEAL,s:.7,l:.93}),a:c.a}):tok;                                  // white
  const cool=h.s<.4||(h.h>=190&&h.h<=270);if(!cool)return tok;
  if(role==="text")return rgba({...fromHsl({h:TEAL,s:Math.min(.5,.25+h.s*.35),l:h.l<.4?h.l*.95+.04:Math.min(.93,h.l+.04)}),a:c.a});
  if(role==="shadow")return tok;
  if(role==="border")return rgba({...fromHsl({h:TEAL,s:.6,l:Math.min(.5,h.l*.85)}),a:c.a});
  return rgba({...fromHsl({h:TEAL,s:Math.min(.6,.45+h.s*.3),l:h.l<.25?h.l*.55:h.l*.8}),a:c.a});                                // surfaces: darker, teal-tinted
}
const out=[];
const prefix=sel=>sel.split(/,(?![^(]*\))/).map(s=>s.trim()).filter(s=>s&&!/^(:root|html|\*)$/.test(s)).map(s=>'html[data-theme="v2"] '+s).join(",");
const STATE_RE=/(:checked|:hover|:focus|:active|:disabled|\.on\b|\.active\b|\.sel\b|\.open\b|\.cur\b|\.sorted|\.up\b|\.down\b|\[aria-)/;
function ruleDecls(rule){
  const sel=prefix(rule.selector);if(!sel)return null;const decls=[];
  rule.walkDecls(d=>{if(!PROP_RE.test(d.prop))return;const v=d.value.replace(COLOR_RE,m=>mapColor(m,d.prop));
    if(v!==d.value||STATE_RE.test(rule.selector))decls.push(`${d.prop}:${v}${d.important?" !important":""}`);});
  return decls.length?`${sel}{${decls.join(";")}}\n`:null;
}
for(const src of SRCS){
  const root=postcss.parse(fs.readFileSync(src,"utf8"));
  root.each(child=>{
    if(child.type==="atrule"){if(/keyframes|font-face/.test(child.name))return;const inner=[];child.walkRules(r=>{const d=ruleDecls(r);if(d)inner.push(d);});if(inner.length)out.push(`@${child.name} ${child.params}{${inner.join("")}}\n`);return;}
    if(child.type==="rule"){const d=ruleDecls(child);if(d)out.push(d);}
  });
}
const extra=fs.existsSync(EXTRA)?fs.readFileSync(EXTRA,"utf8"):"";
fs.writeFileSync(OUT,"/* GENERATED by tools/gen-v2-theme.mjs from styles.css + nextra.css — V2 lab-terminal theme. Edit tools/v2-extra.css for hand-written rules. */\n"+out.join("")+"\n/* ---- hand-written V2 rules ---- */\n"+extra);
console.log("rules:",out.length,"bytes:",fs.statSync(OUT).size);
