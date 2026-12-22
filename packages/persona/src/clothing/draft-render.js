import {sampleEdge,edgeLength} from './pattern.js'
import {panelBounds,reversedSeam} from './draft-tools.js'

export function svgElement(tag,attrs={},label=null){
  const node=document.createElementNS('http://www.w3.org/2000/svg',tag)
  for(const [name,value] of Object.entries(attrs))node.setAttribute(name,value)
  if(label!=null)node.textContent=label
  return node
}

const seamColors=['#79d1c7','#93b8ff','#de98df','#c2d27a','#eeb26e','#77c9ef']
const accent='#ffab77',muted='#a3b4ce'

export function drawDraft(svg,{pattern,view,selection:sel,mode,drawn,pending,cursor,hover}) {
  const s=view.scale
  const px=p=>view.x+p.x*s,py=p=>view.y+p.y*s,coord=p=>px(p)+' '+py(p)
  // Keep strokes and handles in screen pixels at every zoom level.
  const content=document.createDocumentFragment(),target=svgElement('g'),handles=svgElement('g')
  const line=(p,q,color=muted,dash='',width=1)=>svgElement('line',{x1:px(p),y1:py(p),x2:px(q),y2:py(q),stroke:color,'stroke-width':width,'stroke-dasharray':dash})
  const dot=(p,r,fill,stroke=fill)=>svgElement('circle',{cx:px(p),cy:py(p),r,fill,stroke,'stroke-width':1.3})
  const text=(x,y,t,fill)=>svgElement('text',{x,y,fill,'text-anchor':'middle',class:'draft-text'},t)
  function hit(el,panel,type,index,tip) {
    el.dataset.panel=panel.id;el.dataset[type]=index
    el.append(svgElement('title',{},tip))
    return el
  }
  const sewn=new Map(pattern.panels.map(p=>[p.id,new Set()]))
  for(const {a,b} of pattern.seams)for(const q of [a,b])sewn.get(q.panel).add(q.edge)
  const width=svg.clientWidth
  const panels=pattern.panels.slice().sort((a,b)=>Number(a.id===sel.panel)-Number(b.id===sel.panel))
  for(const p of panels){
    const active=p.id===sel.panel,box=panelBounds(p),center={x:box.x+box.w/2,y:box.y+box.h/2}
    const paths=p.points.map((q,i)=>{
      const end=coord(p.points[(i+1)%p.points.length])
      return q.cx==null?'L'+end:'Q'+coord({x:q.cx,y:q.cy})+' '+end
    })
    const shape=svgElement('path',{d:'M'+coord(p.points[0])+paths.join('')+'Z',class:'draft-shape'+(active?' active':'')})
    shape.dataset.panel=p.id
    content.append(shape)
    const tag=p.name||p.id
    if(box.w*s>70&&box.h*s>35) {
      const angle=(p.grain||0)*Math.PI/180,dx=Math.sin(angle),dy=-Math.cos(angle)
      const len=.34*Math.min(box.w/(Math.abs(dx)||1e-6),box.h/(Math.abs(dy)||1e-6))
      const a={x:center.x+dx*len,y:center.y+dy*len},b={x:center.x-dx*len,y:center.y-dy*len}
      if(len*s>24){
        content.append(line(a,b,'#91a1baaa','4 4'))
        for(const sign of [-1,1])content.append(line(a,{x:a.x-(dx*7+dy*4*sign)/s,y:a.y-(dy*7-dx*4*sign)/s},'#91a1baaa'))
      }
      const short=tag.length*6.3>box.w*s-12?tag.slice(0,Math.max(4,Math.floor(box.w*s/6.3)-3))+'…':tag
      content.append(text(px(center),py(center)+4,short,active?'#f9e9d9':'#c5d1e4'))
    }
    for(let i=0;i<p.points.length;i++){
      const point=p.points[i],next=p.points[(i+1)%p.points.length]
      const d='M'+coord(point)+paths[i]
      const specific=active&&sel.edge===i
      const focused=specific||(pending?.panel===p.id&&pending.edge===i)||(hover?.panel===p.id&&hover.edge===i)
      const seam=sewn.get(p.id).has(i)
      const distance=edgeLength(p,i),mid=sampleEdge(p,i,.5)
      if(point.elastic?.enabled)content.append(svgElement('path',{d,fill:'none',stroke:'#ffc56a66','stroke-width':8}))
      if(focused)content.append(svgElement('path',{d,fill:'none',stroke:accent,'stroke-width':3.5}))
      if((specific||active&&mode==='edit'&&distance*s>120)&&!pending){
        const dx=next.x-point.x,dy=next.y-point.y,len=Math.hypot(dx,dy)||1
        const offset=Math.abs(dy)>Math.abs(dx)?34:point.cx!=null?22:15
        const sign=(dx*(mid.y-center.y)-dy*(mid.x-center.x))<0?-1:1
        const x=px(mid)-dy*offset*sign/len,y=py(mid)+dx*offset*sign/len+4
        content.append(text(Math.max(31,Math.min(width-31,x)),y,Number(distance.toFixed(1))+' mm',specific?accent:'#c0cddd'))
      }
      const path=svgElement('path',{d,class:'draft-edge'})
      target.append(hit(path,p,'edge',i,tag+' · '+distance.toFixed(1)+' mm'+(seam?' · Sewn':'')))
      if(mode!=='sew'&&mode!=='curve'&&mode!=='draw'){
        const chosen=active&&sel.point===i
        handles.append(dot(point,chosen?4.8:active?3.7:2.8,chosen?accent:'#1a2029',active?accent:muted))
        handles.append(hit(dot(point,6.2,'transparent'),p,'point',i,'Point '+(i+1)+(point.pin?' · Pinned':'')))
      }
      if(point.pin)handles.append(line(point,{x:point.x,y:point.y-9/s},'#ffc879','',2),dot({x:point.x,y:point.y-9/s},2.9,'#ffc879'))
      if(specific&&point.cx!=null&&['curve','edit'].includes(mode)){
        const c={x:point.cx,y:point.cy}
        content.append(line(point,c,accent,'3 4'),line(c,next,accent,'3 4'))
        handles.append(dot(c,4,accent,'#212533'),hit(dot(c,8,'transparent'),p,'handle',i,'Drag curve control'))
      }
    }
  }
  const lookup=new Map(panels.map(p=>[p.id,p]))
  const at=(span,t)=>sampleEdge(lookup.get(span.panel),span.edge,span.start+t*(span.end-span.start))
  pattern.seams.forEach(({a,b},i)=>{
    const chosen=i===sel.seam
    const color=seamColors[i%seamColors.length]
    for(const q of [a,b]){
      const pts=Array.from({length:25},(_,j)=>coord(at(q,j/24))).join(' ')
      content.append(svgElement('polyline',{points:pts,fill:'none',stroke:color,'stroke-width':chosen?3:1.8,'stroke-dasharray':'5 3'}))
      const m=at(q,.45),n=at(q,.55)
      if(chosen||mode==='sew'){
        const angle=Math.atan2(n.y-m.y,n.x-m.x)*180/Math.PI
        content.append(svgElement('path',{transform:'translate('+coord(n)+') rotate('+angle+')',d:'M-7 -4L1 0L-7 4Z',fill:color}))
      }
    }
    if(chosen){
      for(const t of [0,1]){
        const p=at(a,t),q=at(b,t)
        content.append(line(p,q,color,'3 5'),dot(p,3,color),dot(q,3,color))
      }
    }
  })
  content.append(target,handles)
  ;(pattern.pins||[]).forEach((p,i)=>{
    const selected=sel.pin===i
    const marker=svgElement('g',{class:'draft-pin'})
    marker.append(dot(p,selected?5:4,'#ffd78d','#282737'),dot(p,1.1,'#3c3027'))
    marker.append(hit(dot(p,8,'transparent'),lookup.get(p.panel),'pin',i,'Pin '+(i+1)))
    content.append(marker)
  })
  if(mode==='draw'&&drawn.length){
    const points=cursor?[...drawn,cursor]:drawn
    content.append(svgElement('polyline',{points:points.map(coord).join(' '),fill:'#efa06d19',stroke:accent,'stroke-width':1.7}))
    const a=drawn.at(-1)
    if(cursor)content.append(text((px(cursor)+px(a))/2,(py(cursor)+py(a))/2-12,Math.hypot(cursor.x-a.x,cursor.y-a.y).toFixed(1)+' mm',accent))
    drawn.forEach((p,i)=>content.append(dot(p,i?3:6,i?accent:'#1d232d',accent)))
  }
  if(mode==='cut'&&pending){
    const a=sampleEdge(lookup.get(pending.panel),pending.edge,pending.t)
    content.append(dot(a,4,accent))
    if(cursor)content.append(line(a,cursor,accent,'5 4',1.8))
  }
  if(mode==='sew'&&pending&&cursor){
    const p=lookup.get(pending.panel)
    const other=hover?.edge!=null&&lookup.get(hover.panel)
    const flip=other&&reversedSeam(p,pending.edge,other,hover.edge)
    for(const t of [0,1]){
      const q=other?sampleEdge(other,hover.edge,flip?1-t:t):cursor
      content.append(line(sampleEdge(p,pending.edge,t),q,accent,'4 4'))
    }
  }
  svg.replaceChildren(content)
}
