import {attr,button,clamp,div,h,pressed,span,tool} from '../app/ui.js'
import './trace-editor.css'

const keys=['upper','innerUpper','innerLower','lower']
const names=['Upper border','Upper opening','Lower opening','Lower border']
const traceColor='#ffcf68',fitColor='#67fff1'
const minWidth=24 // same minimum span as the chart sampler
const copy=t=>t&&structuredClone(t)
const sealed=t=>t.innerUpper.every((p,i)=>Math.abs(p[1]-t.innerLower[i][1])<.01)

// A manual trace starts with closed lips. Keep all four curves on the
// same x grid so interpolation cannot flip a strip inside out.
function template(a,b,height){
  const t={source:'manual',confidence:0}
  const width=b[0]-a[0]
  for(const [k,key] of keys.entries()){
    t[key]=Array.from({length:17},(_,i)=>{
      const u=i/16,arch=i===16?0:Math.sin(Math.PI*u)
      const bow=1-.2*Math.exp(-(((u-.5)/.085)**2))
      const y=a[1]+(b[1]-a[1])*u+width*arch*[-.15*bow,0,0,.17][k]
      return [a[0]+width*u,clamp(y,0,height)]
    })
  }
  return t
}

export function createTraceEditor(image,onChange=()=>{}){
  const iw=image.naturalWidth,ih=image.naturalHeight
  const canvas=attr(h('canvas'),{tabindex:0,'aria-label':'Edit lip trace. Select an anchor with brackets. Move it with arrow keys.'})
  const g=canvas.getContext('2d')
  const status=attr(span('lip-trace-status'),{'aria-live':'polite'})
  const undoButton=tool('Undo2','Undo trace edit',undo)
  const reset=tool('RotateCcw','Reset trace',()=>replace(copy(original)))
  const photo=tool('Maximize','Show full photo',()=>frame(false))
  const focus=tool('Focus','Frame mouth',()=>frame(true))
  const minus=tool('ZoomOut','Zoom out',()=>zoom(.75))
  const plus=tool('ZoomIn','Zoom in',()=>zoom(4/3))
  const traceButton=button('Trace',()=>{show=!show;refresh()},'','secondary small lip-trace-line','Show traced contours')
  const fitButton=button('Fit',()=>{overlay=!overlay;refresh()},'','secondary small lip-trace-fit','Show projected fit')
  const mark=button('Mark corners',()=>replace(null),'','secondary small')
  const close=button('Closed',toggleSeal,'','secondary small','Join or separate the inner borders')
  const root=div('lip-trace-editor',
    div('lip-trace-bar',traceButton,fitButton,span('lip-trace-spacer'),minus,plus,photo,focus),
    canvas,
    div('lip-trace-bar',mark,close,span('lip-trace-spacer'),undoButton,reset),status)
  let trace=null,original=null,fit=null,first=null,drag=null,selected=null
  let disabled=false,show=true,overlay=true
  const history=[]
  let w=0,hgt=0,scale=1,x=0,y=0
  const getTrace=()=>copy(trace)
  const pixel=([u,v])=>[u*scale+x,v*scale+y]
  const source=([u,v])=>[(u-x)/scale,(v-y)/scale]
  const screen=e=>{
    const r=canvas.getBoundingClientRect()
    return [e.clientX-r.left,e.clientY-r.top]
  }

  function draw(){
    if(!w||!hgt)return
    g.clearRect(0,0,w,hgt)
    g.drawImage(image,x,y,iw*scale,ih*scale)
    function stroke(line,color,dashes=[]){
      if(!line?.length)return
      g.beginPath()
      for(const p of line)g.lineTo(...pixel(p))
      g.setLineDash(dashes)
      g.lineWidth=3;g.strokeStyle='#24170580';g.stroke()
      g.lineWidth=1.6;g.strokeStyle=color;g.stroke()
      g.setLineDash([])
    }
    function dot(p,r,color){
      g.beginPath();g.arc(...pixel(p),r,0,2*Math.PI)
      g.fillStyle=color;g.fill()
      g.lineWidth=1.2;g.strokeStyle='#322114';g.stroke()
    }
    if(trace&&show){
      for(const key of keys)stroke(trace[key],traceColor)
      for(const [k,key] of keys.entries())for(const [i,p] of trace[key].entries()){
        const corner=!i||i===trace[key].length-1
        if(corner&&k!==0)continue
        dot(p,corner?4.5:2.5,corner?'#fff':traceColor)
      }
      if(selected)dot(trace[keys[selected.k]][selected.i],5,'#fff')
    }
    if(overlay&&fit&&!drag?.anchor)for(const key of keys)stroke(fit[key],fitColor,[6,4])
    if(first)dot(first,5,traceColor)
  }
  function refresh(){
    pressed(traceButton,show)
    pressed(fitButton,fit&&overlay)
    pressed(close,trace&&sealed(trace))
    focus.disabled=traceButton.disabled=!trace
    fitButton.disabled=!fit
    close.disabled=mark.disabled=disabled||!trace
    reset.disabled=disabled||!history.length&&!first
    undoButton.disabled=disabled||!history.length&&!first
    canvas.style.cursor=trace?'grab':'crosshair'
    status.textContent=!trace?(first?'Mark the right corner of the mouth.':'Mark the left corner of the mouth, then the right.'):
      show?'Drag points to refine the edges. Drag the photo to pan, scroll to zoom.':'Drag to pan, scroll to zoom. Show Trace to edit.'
    draw()
  }
  function frame(mouth){
    if(!w||!hgt)return
    const pts=mouth&&trace?keys.flatMap(k=>trace[k]):[[0,0],[iw,ih]]
    const xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1])
    const l=Math.min(...xs),r=Math.max(...xs),t=Math.min(...ys),b=Math.max(...ys)
    scale=Math.min(w/Math.max(1,r-l),hgt/Math.max(1,b-t))*(mouth&&trace ? .77 : 1)
    x=(w-(l+r)*scale)/2;y=(hgt-(t+b)*scale)/2
    draw()
  }
  function pan(u,v){
    // Allow empty space at the edges to center a mouth near a photo margin.
    const marginX=Math.max(w*.2,(w-iw*scale)/2),marginY=Math.max(hgt*.2,(hgt-ih*scale)/2)
    x=clamp(u,w-iw*scale-marginX,marginX)
    y=clamp(v,hgt-ih*scale-marginY,marginY)
    draw()
  }
  function zoom(factor,[cx,cy]=[w/2,hgt/2]){
    if(drag||!w||!hgt)return
    const [u,v]=source([cx,cy])
    const min=Math.min(w/iw,hgt/ih)
    scale=clamp(scale*factor,min,Math.max(min*64,24))
    pan(cx-u*scale,cy-v*scale)
  }
  const size=new ResizeObserver(()=>{
    const [cx,cy]=source([w/2,hgt/2]),was=w
    w=canvas.clientWidth;hgt=canvas.clientHeight
    const ratio=Math.min(2,window.devicePixelRatio||1)
    canvas.width=Math.round(w*ratio);canvas.height=Math.round(hgt*ratio)
    g.setTransform(ratio,0,0,ratio,0,0)
    if(!was)return frame(!!trace)
    scale*=w/was
    pan(w/2-cx*scale,hgt/2-cy*scale)
  })
  size.observe(canvas)

  function changed(before){
    if(before!==undefined){
      history.push(before)
      if(history.length>50)history.shift()
    }
    fit=null;first=null
    refresh()
    onChange(getTrace())
  }
  function replace(next){
    const before=trace
    trace=next;selected=null;show=true
    frame(!!trace)
    changed(before)
  }
  function undo(){
    if(disabled||drag)return
    if(first){first=null;refresh();return}
    if(!history.length)return
    const manual=!trace
    trace=history.pop();selected=null;show=true
    if(!trace||manual)frame(!!trace)
    changed()
  }
  function toggleSeal(){
    const before=getTrace(),open=sealed(trace)
    const n=trace.upper.length-1
    for(let i=1;i<n;i++){
      const a=trace.innerUpper[i],b=trace.innerLower[i],m=(a[1]+b[1])*.5
      const gap=open ? .15*(trace.lower[i][1]-trace.upper[i][1]):0
      a[1]=Math.max(m-gap,trace.upper[i][1])
      b[1]=Math.min(m+gap,trace.lower[i][1])
    }
    selected=null;show=true
    changed(before)
  }
  function place(p){
    if(p[0]<0||p[1]<0||p[0]>iw||p[1]>ih)return
    p=[Math.min(p[0],iw-1),Math.min(p[1],ih-1)]
    if(!first){first=p;refresh();return}
    if(p[0]-first[0]<minWidth){
      status.textContent='Place the right corner at least '+minWidth+' image pixels to the right of the first.'
      return
    }
    const t=template(first,p,ih-1)
    if(original?.face)t.face=copy(original.face)
    replace(t)
  }
  function hit([u,v],distance){
    if(!show||!trace||disabled)return null
    let found=null
    for(const [k,key] of keys.entries())for(const [i,p] of trace[key].entries()){
      const [a,b]=pixel(p),d=Math.hypot(a-u,b-v)
      if(d<distance){distance=d;found={k,i}}
    }
    return found
  }
  function move(base,{k,i},dx,dy){
    const n=base.upper.length-1
    if(!i||i===n){
      // Spread a new corner position across the mouth. A common offset
      // at each column preserves the ordering and thickness of both lips.
      const left=base.upper[0][0],right=base.upper[n][0],span=right-left
      const min=Math.min(minWidth,span)
      dx=i===0?clamp(dx,-left,span-min):clamp(dx,min-span,iw-1-right)
      for(const key of keys)for(const [j,[a,b]] of base[key].entries()){
        const weight=i===0?(right-a)/span:(a-left)/span
        trace[key][j]=[a+dx*weight,clamp(b+dy*weight,0,ih-1)]
      }
      return
    }
    const [a,b]=base[keys[k]][i],xs=base.upper
    const margin=Math.min(.5,(xs[i+1][0]-xs[i-1][0])/4)
    const col=clamp(a+dx,xs[i-1][0]+margin,xs[i+1][0]-margin)
    const seam=(k===1||k===2)&&sealed(base)
    const above=seam?0:k-1,below=seam?3:k+1
    const row=clamp(b+dy,base[keys[above]]?.[i][1]??0,base[keys[below]]?.[i][1]??(ih-1))
    for(const [j,key] of keys.entries()){
      trace[key][i]=[col,j===k||seam&&(j===1||j===2)?row:base[key][i][1]]
    }
  }
  canvas.onwheel=e=>{
    e.preventDefault()
    zoom(Math.exp(-clamp(e.deltaY,-120,120)*.003),screen(e))
  }
  canvas.onpointerdown=e=>{
    if(drag||e.button!==0)return
    canvas.focus({preventScroll:true})
    const start=screen(e)
    const anchor=hit(start,e.pointerType==='touch'?20:11)
    selected=anchor
    drag={id:e.pointerId,start,x,y,anchor,before:anchor?getTrace():null}
    canvas.setPointerCapture(e.pointerId)
    canvas.style.cursor=anchor?'move':'grabbing'
    draw()
  }
  canvas.onpointermove=e=>{
    const p=screen(e)
    if(!drag){
      canvas.style.cursor=hit(p,11)?'move':trace?'grab':'crosshair'
      return
    }
    if(drag.id!==e.pointerId)return
    const dx=p[0]-drag.start[0],dy=p[1]-drag.start[1]
    if(!drag.moved&&Math.hypot(dx,dy)<2)return
    drag.moved=true
    if(!drag.anchor)return pan(drag.x+dx,drag.y+dy)
    move(drag.before,drag.anchor,dx/scale,dy/scale)
    draw()
  }
  function finish(cancel){
    const d=drag
    if(!d)return
    drag=null
    if(canvas.hasPointerCapture(d.id))canvas.releasePointerCapture(d.id)
    if(d.anchor&&d.moved){
      if(!cancel)return changed(d.before)
      trace=d.before
    }
    refresh()
    if(!cancel&&!d.moved&&!trace&&!disabled)place(source(d.start))
  }
  canvas.onpointerup=e=>{if(drag?.id===e.pointerId)finish(false)}
  canvas.onlostpointercapture=canvas.onpointercancel=e=>{if(drag?.id===e.pointerId)finish(true)}
  canvas.onkeydown=e=>{
    if(disabled||drag)return
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){
      e.preventDefault();e.stopPropagation();undo();return
    }
    if(!trace||!show)return
    if(e.key==='['||e.key===']'){
      const n=trace.upper.length,total=4*n,delta=e.key==='['?-1:1
      const j=((selected?selected.k*n+selected.i:-1)+delta+total)%total
      selected={k:Math.floor(j/n),i:j%n}
      status.textContent=names[selected.k]+' · point '+(selected.i+1)+' of '+n+'. Use arrows to adjust.'
      draw()
    }else{
      const delta={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key]
      if(!selected||!delta)return
      const before=getTrace()
      move(before,selected,...delta.map(v=>v*(e.shiftKey?5:1)/scale))
      changed(before)
    }
    e.preventDefault();e.stopPropagation()
  }
  refresh()
  return {root,getTrace,
    setTrace(t){
      finish(true);history.length=0;first=selected=fit=null
      original=copy(t);trace=copy(t);show=true
      frame(!!trace);refresh()
    },
    setFit(lines){fit=lines;overlay=true;refresh()},
    setDisabled(value){if(disabled!==value){finish(true);disabled=value;refresh()}},
    destroy(){finish(true);size.disconnect();root.remove()}
  }
}
