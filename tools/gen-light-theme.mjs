/* Builds public/theme-light.css (the Day theme) from public/styles.css (the Night theme).
   Every dark colour in styles.css is mapped to a light one by role (surface / border / text / accent), so the two
   themes can never drift apart. Run again after editing styles.css:
     npm i --no-save postcss && node tools/gen-light-theme.mjs
   Hand-written Day-only rules live in tools/light-extra.css and are appended to the output. */
import fs from "node:fs";
import postcss from "postcss";
const SRC=new URL("../public/styles.css",import.meta.url),EXTRA=new URL("./light-extra.css",import.meta.url),OUT=new URL("../public/theme-light.css",import.meta.url);

/* ---- colour helpers ---- */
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
/* piecewise-linear lightness curves: dark theme lightness -> light theme lightness */
const curve=(pts,l)=>{if(l<=pts[0][0])return pts[0][1];for(let i=1;i<pts.length;i++)if(l<=pts[i][0]){const[a,x]=pts[i-1],[b,y]=pts[i];return x+(y-x)*(l-a)/(b-a);}return pts.at(-1)[1];};
const SURFACE=[[0,.945],[.05,.955],[.07,.99],[.10,1],[.115,.975],[.14,.958],[.17,.93],[.21,.905],[.27,.87],[.35,.8],[.5,.65],[.7,.35],[1,.06]];
const BORDER=[[0,.9],[.12,.9],[.17,.88],[.22,.85],[.28,.82],[.36,.76],[.5,.62],[.7,.4],[1,.1]];
const TEXT=[[0,.97],[.2,.93],[.4,.62],[.5,.46],[.62,.36],[.8,.17],[.9,.1],[1,.06]];

const isAccent=h=>h.s>=.45&&h.l>=.3&&h.l<=.85;
/* role of a declaration: text (color / fill / stroke of text), border, surface (backgrounds) */
function roleOf(prop){
  if(/^(color|caret-color|fill|stroke|text-decoration-color)$/.test(prop))return"text";
  if(/^(border|outline)/.test(prop))return"border";
  if(/shadow/.test(prop))return"shadow";
  return"surface";
}
/* keepWhite: white used on top of an accent background (buttons, chips, the logo) must stay white */
function mapColor(tok,prop,ctx){
  const c=parse(tok);if(!c)return tok;const role=roleOf(prop),hsl=toHsl(c);
  if(role==="shadow"){ if(hsl.l<.12||c.a<1&&hsl.l<.2)return rgba({...c,a:Math.min(c.a,1)*.4}); return isAccent(hsl)?tok:tok; }
  if(c.a<.01)return tok;
  const white=hsl.l>.93&&hsl.s<.3;
  if(white&&ctx.keepWhite)return tok;
  if(role==="text"){
    if(isAccent(hsl)){let l=hsl.l,out=c;while(contrastWhite(out)<4.4&&l>.15){l-=.02;out=fromHsl({h:hsl.h,s:Math.min(1,hsl.s*1.05),l});}return rgba({...out,a:c.a});}
    const l=clamp(curve(TEXT,hsl.l)),s=clamp(hsl.s*.9,0,.55);return rgba({...fromHsl({h:hsl.h,s,l}),a:c.a});
  }
  /* border / surface */
  if(isAccent(hsl))return tok;                                           // saturated mid-tones (green/red/blue fills, glows) keep their colour
  const tbl=role==="border"?BORDER:SURFACE,l=clamp(curve(tbl,hsl.l)),s=clamp(hsl.s*(hsl.l<.35?.85:.7),0,.65);
  return rgba({...fromHsl({h:hsl.h,s,l}),a:c.a});
}
const COLOR_RE=/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|\bwhite\b|\bblack\b/g;
const PROP_RE=/^(color|background|background-color|background-image|border|border-(top|right|bottom|left)(-color)?|border-color|outline|outline-color|box-shadow|text-shadow|fill|stroke|caret-color)$/;

const css=fs.readFileSync(SRC,"utf8"),root=postcss.parse(css),out=[];
const prefix=sel=>sel.split(/,(?![^(]*\))/).map(s=>{s=s.trim();if(!s)return null;if(/^(:root|html)$/.test(s))return null;if(s==="*")return null;
  return 'html[data-theme="light"] '+(s.startsWith("body")?s:s);}).filter(Boolean).join(",");
const STATE_RE=/(:checked|:hover|:focus|:active|:disabled|\.on\b|\.active\b|\.sel\b|\.open\b|\.cur\b|\.sorted|\.up\b|\.down\b|\[aria-)/;
const KEEP_WHITE_SEL=/(\.sw\b|brand-mark|plot-dot|\.primary|\.btn\.primary|hc-chip|toast|\.al-pill\.on|\.btn\.toggle\.on|\.chip\.active|\.iv\.on|\.iv\.active)/;
function walk(node,wrap){
  node.each(child=>{
    if(child.type==="atrule"){
      if(/keyframes|font-face/.test(child.name))return;
      const inner=[];const sub={ nodes:[] };
      child.walkRules(r=>{const d=ruleDecls(r);if(d)inner.push(d);});
      if(inner.length)out.push(`@${child.name} ${child.params}{${inner.join("")}}`);
      return;
    }
    if(child.type==="rule"&&!wrap){const d=ruleDecls(child);if(d)out.push(d);}
  });
}
function ruleDecls(rule){
  const sel=prefix(rule.selector);if(!sel)return null;
  /* is there an accent background in this rule? then white text stays white */
  let accentBg=false;
  rule.walkDecls(d=>{if(/^(background|background-color)$/.test(d.prop)){for(const m of d.value.match(COLOR_RE)||[]){const c=parse(m);if(c&&c.a>.5){const h=toHsl(c);if(isAccent(h)&&h.l<.6)accentBg=true;}}}});
  const ctx={keepWhite:accentBg||KEEP_WHITE_SEL.test(rule.selector)};
  const decls=[];
  rule.walkDecls(d=>{
    if(!PROP_RE.test(d.prop))return;
    const v=d.value.replace(COLOR_RE,m=>mapColor(m,d.prop,ctx));
    /* state rules (checked / hover / active ...) are emitted even when their colour is unchanged: the prefixed base rule would otherwise out-rank them */
    if(v!==d.value||STATE_RE.test(rule.selector))decls.push(`${d.prop}:${v}${d.important?" !important":""}`);
  });
  return decls.length?`${sel}{${decls.join(";")}}\n`:null;
}
walk(root);
const extra=fs.existsSync(EXTRA)?fs.readFileSync(EXTRA,"utf8"):"";
fs.writeFileSync(OUT,"/* GENERATED by tools/gen-light-theme.mjs from styles.css — Day theme. Edit tools/light-extra.css for hand-written rules. */\n"+out.join("")+"\n/* ---- hand-written Day rules ---- */\n"+extra);
console.log("rules:",out.length,"bytes:",fs.statSync(OUT).size);
