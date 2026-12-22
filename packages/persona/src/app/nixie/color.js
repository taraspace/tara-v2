// Adapted from NixieFX ColorPicker and DraggableFloatingPanel. Native color
// inputs remain the binding, so presets, undo and skin previews stay in sync.
import {attr,button,clamp,div,h,span,tool} from '../ui.js'
let copied
export function bindColors(root){
  for(const input of root.querySelectorAll('input[type=color]')){
    input.onclick=e=>{
      if(!HTMLElement.prototype.showPopover)return
      e.preventDefault()
      openPicker(input)
    }
  }
}
function openPicker(input){
  const title=input.getAttribute('aria-label')
  const pop=attr(div('pg-floating-panel'),{popover:'auto',role:'dialog','aria-label':title})
  const preview=div('color-preview')
  const head=div('pg-panel-chrome',preview,span('',title),tool('X','Close picker',()=>pop.hidePopover()))
  const svCursor=div('pg-color-sv-cursor'),hueCursor=div('pg-color-hue-cursor')
  const sv=div('pg-color-sv',svCursor),hue=div('pg-color-hue',hueCursor)
  const field=(label,type)=>attr(h('input','pg-input mono'),{type,'aria-label':label,autocomplete:'off',spellcheck:false})
  const hex=field('Hex color','text')
  const rgb=['Red','Green','Blue'].map(name=>attr(field(name,'number'),{min:0,max:255}))
  const labels=div('pg-color-labelrow',span('','Hex'),div('pg-color-rgblabel',['R','G','B'].map(c=>span('',c))))
  const fields=div('pg-color-fields',labels,div('pg-color-field',hex),div('pg-color-rgb',rgb))
  const start=input.value
  const copy=button('Copy',()=>{copied=input.value;paste.disabled=false;copy.lastChild.textContent='Copied'},'Copy','pg-btn')
  const paste=button('Paste',()=>apply(copied),'','pg-btn')
  paste.disabled=!copied
  const revert=button('Original',()=>apply(start),'RotateCcw','pg-btn')
  pop.append(head,div('pg-color-inline',sv,hue,fields),div('color-actions',copy,paste,revert))
  const container=input.closest('dialog')||document.body
  container.append(pop)
  const position=(x,y)=>{
    pop.style.left=clamp(x,5,innerWidth-pop.offsetWidth-5)+'px'
    pop.style.top=clamp(y,5,innerHeight-pop.offsetHeight-5)+'px'
  }
  pop.onkeydown=e=>e.stopPropagation()
  pop.ontoggle=()=>{if(!pop.matches(':popover-open'))pop.remove()}
  pop.showPopover()
  const rect=input.getBoundingClientRect()
  position(rect.left-pop.offsetWidth-8,rect.top-36)
  head.onpointerdown=e=>{
    if(e.target.closest('button'))return
    const x=e.clientX-pop.offsetLeft,y=e.clientY-pop.offsetTop
    head.setPointerCapture(e.pointerId)
    head.onpointermove=move=>position(move.clientX-x,move.clientY-y)
    head.onlostpointercapture=()=>{head.onpointermove=null}
  }
  let hsv=hexToHsv(start)
  function paint(){
    sv.style.backgroundColor='hsl('+hsv.h+' 100% 50%)'
    svCursor.style.left=hsv.s*100+'%'
    svCursor.style.top=(1-hsv.v)*100+'%'
    hueCursor.style.top=hsv.h/3.6+'%'
    preview.style.background=input.value
    hex.value=input.value.slice(1).toUpperCase()
    rgb.forEach((el,i)=>el.value=parseInt(hex.value.slice(i*2,i*2+2),16))
  }
  function apply(color,drag=false){
    copy.lastChild.textContent='Copy'
    if(!drag)hsv=hexToHsv(color)
    input.value=color;paint()
    input.dispatchEvent(new Event('input',{bubbles:true}))
    if(!drag)commit()
  }
  function commit(){input.dispatchEvent(new Event('change',{bubbles:true}))}
  for(const el of [hex,...rgb]){
    el.onkeydown=e=>{if(e.key==='Enter')el.blur()}
    el.onchange=()=>{
      const text=hex.value.trim().replace(/^#/,'')
      if(el===hex&&/^[0-9a-f]{6}$/i.test(text))apply('#'+text)
      else if(el!==hex&&el.value!=='')apply(rgbToHex(rgb.map(f=>+f.value/255)))
      else paint()
    }
  }
  for(const el of [sv,hue]){
    el.onpointerdown=e=>{
      if(e.button||!e.isPrimary)return
      el.setPointerCapture(e.pointerId)
      const r=el.getBoundingClientRect()
      el.onpointermove=move=>{
        const y=clamp((move.clientY-r.top)/r.height,0,1)
        if(el===sv){hsv.s=clamp((move.clientX-r.left)/r.width,0,1);hsv.v=1-y}
        else hsv.h=y*360
        apply(rgbToHex(hsvToRgb(hsv)),true)
      }
      el.onlostpointercapture=()=>{el.onpointermove=null;commit()}
      el.onpointermove(e)
    }
  }
  paint()
}
function hexToRgb(hex) {
  const value = hex.replace("#", "");
  if (!/^[0-9a-fA-F]{6}$/.test(value)) return [1, 1, 1];
  return [
    Number.parseInt(value.slice(0, 2), 16) / 255,
    Number.parseInt(value.slice(2, 4), 16) / 255,
    Number.parseInt(value.slice(4, 6), 16) / 255,
  ];
}

function rgbToHex(rgb) {
  const channel = (value) =>
    Math.round(clamp(value, 0, 1) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${channel(rgb[0] ?? 0)}${channel(rgb[1] ?? 0)}${channel(rgb[2] ?? 0)}`;
}

function hexToHsv(hex) {
  return rgbToHsv(hexToRgb(hex));
}

function rgbToHsv(rgb) {
  const r = rgb[0] ?? 0;
  const g = rgb[1] ?? 0;
  const b = rgb[2] ?? 0;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const v = max;
  const s = max <= 0 ? 0 : delta / max;
  let h = 0;
  if (delta > 0) {
    if (max === r) h = ((g - b) / delta) % 6;
    else if (max === g) h = (b - r) / delta + 2;
    else h = (r - g) / delta + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s, v };
}

function hsvToRgb(hsv) {
  const c = hsv.v * hsv.s;
  const hh = hsv.h / 60;
  const x = c * (1 - Math.abs((hh % 2) - 1));
  let r = 0;
  let g = 0;
  let b = 0;
  if (hh >= 0 && hh < 1) {
    r = c;
    g = x;
  } else if (hh < 2) {
    r = x;
    g = c;
  } else if (hh < 3) {
    g = c;
    b = x;
  } else if (hh < 4) {
    g = x;
    b = c;
  } else if (hh < 5) {
    r = x;
    b = c;
  } else {
    r = c;
    b = x;
  }
  const m = hsv.v - c;
  return [clamp(r + m, 0, 1), clamp(g + m, 0, 1), clamp(b + m, 0, 1)];
}
