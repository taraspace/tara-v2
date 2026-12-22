import {memo,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {ChevronRight,Maximize,Minus,Plus} from 'lucide-react'
import {NodeCard,NodeOverview} from './NodeCard.jsx'
import {phases} from './status.js'
import {height,layout,pitch,width} from './graph-layout.js'
import './graph.css'

const zoomStep=.05
const interactive='button,input,textarea,select,summary,label,a,.hw-message p,[contenteditable=true]'
const clamp=(n,min,max)=>Math.max(min,Math.min(max,n))

// Three layered highlights form a tapered sweep on the same rounded path.
// Normalized lengths let one animation carry the entire highlight across corners.
function WorkingEdge(){
  return <svg className="hw-graph-edge" aria-hidden="true">
    <rect width="100%" height="100%" rx="12" pathLength="1000" strokeDasharray="112 888"/>
    <rect width="100%" height="100%" rx="12" pathLength="1000" strokeDasharray="72 928"/>
    <rect width="100%" height="100%" rx="12" pathLength="1000" strokeDasharray="34 966"/>
  </svg>
}

function initialNode(nodes){
  for(const status of ['review','error','working','ready','paused']){
    const node=Object.values(nodes).find(n=>n.status===status)
    if(node)return node.id
  }
  return 'result'
}

function Ports({links,input=false,phase}){
  return links.map(({from,to,start,end})=>{
    const {left,top,spacing}=input?end:start
    const peer=input?from:to
    return <span key={peer} aria-hidden="true" className="hw-graph-port" data-side={input?'in':'out'} data-peer={peer}
      style={{left,top,'--hw-cable':phases[phase[from]].color,maxWidth:spacing*.65}}/>
  })
}

// Keep card contents (including input selection) untouched during camera motion.
const Contents=memo(function Contents({plan,overview,phase,...props}){
  const {nodes}=props.state
  return <>
    <svg className="hw-graph-wires" aria-hidden="true">
      {plan.wires.map(({from,to,d})=><path key={from+':'+to} data-from={from} data-to={to} d={d} data-phase={phase[from]} stroke={phases[phase[from]].color}/>)}
    </svg>
    {plan.cards.map(({id,x,y,inputs,outputs})=><div key={id} className="hw-graph-card" data-node={id} data-phase={phase[id]}
      style={{left:x,top:y,width,height,'--hw-wire':phases[phase[id]].color}}>
      <NodeCard {...props} node={nodes[id]} phase={phase[id]}/>
      {overview&&<NodeOverview state={props.state} pieces={plan.pieces} node={nodes[id]} phase={phase[id]} imageUrl={props.imageUrl}/>}
      {phase[id]==='working'&&<WorkingEdge/>}
      <Ports links={inputs} input phase={phase}/>
      <Ports links={outputs} phase={phase}/>
    </div>)}
  </>
})

function frame(plan,size,id){
  const {w,h}=size
  if(id==='all'){
    return {x:plan.right/2,y:(plan.top+plan.bottom)/2,
      z:Math.min(Math.max(1,w-36)/plan.right,Math.max(1,h-36)/(plan.bottom-plan.top),1)}
  }
  const card=plan.byId[id]||plan.byId.ideation
  const z=clamp(Math.min((w-32)/width,(h-28)/height),.65,1)
  // Open with two full dialogs on desktops and the first dialog on phones.
  const pairZoom=Math.min((w-42)/(width+pitch),z)
  const pair=id==='ideation'&&pairZoom>=.85*z
  return {x:card.x+width/2+(pair?pitch/2:0),y:card.y+height/2,z:pair?pairZoom:z}
}

export function Graph(props){
  const {nodes}=props.state
  const plan=useMemo(()=>layout(nodes),[nodes])
  const {phase}=props
  const viewport=useRef(null),drag=useRef(null)
  const [size,resize]=useState({w:0,h:0})
  const [focus,jump]=useState(()=>initialNode(nodes))
  const [free,move]=useState(null)
  const camera=free&&free.y<=plan.bottom&&free.x<=plan.right?free:frame(plan,size,focus)
  const {x,y,z}=camera,{w,h}=size
  const tx=w/2-x*z,ty=h/2-y*z
  const overview=z<.58
  const dots=Math.max(14,20*z)
  const closest=plan.cards.reduce((a,b)=>{
    const distance=c=>Math.hypot(c.x+width/2-x,c.y+height/2-y)
    return distance(a)<=distance(b)?a:b
  })
  const selected=camera===free?closest.id:focus
  const minimum=Math.min(.15,frame(plan,size,'all').z)
  function go(id){
    jump(id)
    move(null)
  }
  useLayoutEffect(()=>{
    if(!props.navigation)return
    props.navigation.current=go
    return ()=>{props.navigation.current=null}
  },[props.navigation])
  function pan(cx,cy,scale){
    move({x:clamp(cx,0,plan.right),y:clamp(cy,plan.top,plan.bottom),z:scale})
  }
  function zoom(scale,dx=0,dy=0){
    const next=clamp(scale,minimum,1.6)
    pan(x+dx*(1/z-1/next),y+dy*(1/z-1/next),next)
  }
  useLayoutEffect(()=>{
    const target=viewport.current
    const observer=new ResizeObserver(()=>{
      const {clientWidth:w,clientHeight:h}=target
      if(w&&h)resize({w,h})
    })
    observer.observe(target)
    return ()=>observer.disconnect()
  },[])
  useLayoutEffect(()=>{
    if(focus!=='all'&&!plan.byId[focus])go('clothing')
    else if(free&&camera!==free)move(null)
  },[plan,focus,free,camera])
  useLayoutEffect(()=>{
    const target=viewport.current
    function wheel(e){
      // Leave the card's own scroll areas and fields alone. A trackpad
      // pinch arrives as Ctrl-wheel and works anywhere over the graph.
      if(!e.ctrlKey&&!overview){
        if(e.target.closest('.hw-card-controls,.hw-composer,.hw-messages,.hw-outputs,.hw-node-info'))return
        const scroll=e.target.closest('.hw-card-main,.hw-card-intro')
        if(scroll&&scroll.scrollHeight>scroll.clientHeight)return
      }
      e.preventDefault()
      if(drag.current)return
      const unit=e.deltaMode===1?16:e.deltaMode===2?h:1
      if(!e.ctrlKey&&(e.shiftKey||Math.abs(e.deltaX)>Math.abs(e.deltaY))){
        pan(x+(e.deltaX||e.deltaY)*unit/z,y+(e.deltaX?e.deltaY:0)*unit/z,z)
        return
      }
      const rect=target.getBoundingClientRect()
      const delta=clamp(e.deltaY*unit*(e.ctrlKey ? .01 : .001),-.25,.25)
      zoom(z*Math.exp(-delta),e.clientX-rect.left-w/2,e.clientY-rect.top-h/2)
    }
    target.addEventListener('wheel',wheel,{passive:false})
    return ()=>target.removeEventListener('wheel',wheel)
  })
  function start(e){
    if(!e.isPrimary||e.button>1||!e.currentTarget.contains(e.target))return
    const card=e.target.closest('.hw-graph-card')
    if(card&&!overview&&e.button===0&&e.target.closest(interactive))return
    e.preventDefault()
    e.currentTarget.focus({preventScroll:true})
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current={pointer:e.pointerId,mx:e.clientX,my:e.clientY,x,y,card:card?.dataset.node}
  }
  function pointer(e){
    const d=drag.current
    if(!d||d.pointer!==e.pointerId)return
    const dx=e.clientX-d.mx,dy=e.clientY-d.my
    if(!d.moved&&Math.hypot(dx,dy)<4)return
    d.moved=true
    pan(d.x-dx/z,d.y-dy/z,z)
  }
  function release(e){
    const d=drag.current
    if(d?.pointer!==e.pointerId)return
    drag.current=null
    if(!d.moved&&overview&&d.card)go(d.card)
  }
  function reveal(e){
    const card=plan.byId[e.target.closest('.hw-graph-card')?.dataset.node]
    if(!card)return
    const left=card.x*z+tx,top=card.y*z+ty
    if(overview||left+width*z<10||top+height*z<10||left>w-10||top>h-10||
      (e.target.matches(':focus-visible')&&(left<0||top<0||left+width*z>w||top+height*z>h)))go(card.id)
  }
  function key(e){
    if(!e.currentTarget.contains(e.target)||e.ctrlKey||e.metaKey||e.altKey||e.target.closest('input,textarea,select,[contenteditable=true]'))return
    switch(e.key){
      case 'ArrowLeft': pan(x-100/z,y,z);break
      case 'ArrowRight': pan(x+100/z,y,z);break
      case 'ArrowUp': pan(x,y-100/z,z);break
      case 'ArrowDown': pan(x,y+100/z,z);break
      case '+': case '=': zoom(z+zoomStep);break
      case '-': zoom(z-zoomStep);break
      case '0': go('all');break
      default:return
    }
    e.preventDefault()
  }
  return <div className="hw-graph" onKeyDown={key}>
    <nav className="hw-graph-nav" aria-label="Human workflow">
      <div className="hw-graph-steps">
        {plan.cards.filter(({id})=>!id.startsWith('apparel-')).map(({id})=><div key={id}>
          {['previews','body','assembly','result'].includes(id)&&<ChevronRight size={13}/>}
          <button type="button" aria-pressed={selected===id} onClick={()=>go(id)}
            title={nodes[id].title+' · '+phases[phase[id]].label} data-phase={phase[id]}
            style={{'--hw-wire':phases[phase[id]].color}}>
            <span/>
            <b>{nodes[id].title}</b>
          </button>
          {id==='clothing'&&plan.pieces.length>0&&<select aria-label="Jump to garment"
            value={plan.pieces.includes(selected)?selected:''} onChange={e=>go(e.target.value)}>
            <option disabled value="">{plan.pieces.length} {plan.pieces.length===1?'piece':'pieces'}</option>
            {plan.pieces.map(key=><option value={key} key={key}>{nodes[key].title} · {phases[phase[key]].label}</option>)}
          </select>}
        </div>)}
      </div>
      <select aria-label="Jump to node" value={selected} onChange={e=>go(e.target.value)}>
        <option value="all">Workflow</option>
        {plan.cards.map(({id})=><option key={id} value={id}>{nodes[id].title} · {phases[phase[id]].label}</option>)}
      </select>
      <div className="hw-graph-controls">
        <button type="button" aria-label="Zoom out" title="Zoom out (−)" disabled={z<=minimum} onClick={()=>zoom(z-zoomStep)}><Minus size={14}/></button>
        <button type="button" aria-label="Actual size" title="Reset zoom to 100%" onClick={()=>zoom(1)}>{z<.01?(z*100).toFixed(1):Math.round(z*100)}%</button>
        <button type="button" aria-label="Zoom in" title="Zoom in (+)" disabled={z>=1.6} onClick={()=>zoom(z+zoomStep)}><Plus size={14}/></button>
        <button type="button" title="Fit all nodes (0)" onClick={()=>go('all')}><Maximize size={14}/>Fit all</button>
      </div>
    </nav>
    <div ref={viewport} className="hw-graph-viewport" tabIndex={0} role="region"
      aria-label="Workflow canvas. Drag or use arrow keys to pan, scroll or use plus and minus to zoom, zero to fit."
      onPointerDown={start} onPointerMove={pointer} onPointerUp={release}
      onLostPointerCapture={()=>{drag.current=null}} onFocusCapture={reveal}
      style={{backgroundSize:dots+'px '+dots+'px',backgroundPosition:(tx-dots/2)+'px '+(ty-dots/2)+'px'}}>
      {w>0&&h>0&&<div className={'hw-graph-scene'+(overview?' is-overview':'')}
        style={{'--hw-stroke':Math.min(1.6/z,8),'--hw-port-size':clamp(6.5/z,13,32)+'px',
          '--hw-ring':clamp(2.2/z,3,12)+'px','--hw-label':Math.min(72,13/z)+'px',transform:`translate(${tx}px,${ty}px) scale(${z})`}}>
        <Contents plan={plan} overview={overview} phase={phase} {...props}/>
      </div>}
    </div>
  </div>
}
