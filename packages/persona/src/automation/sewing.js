import {edgeLength} from '../clothing/pattern.js'
import {weld} from '../clothing/pattern-weld.js'
import {checkPattern} from './pattern.js'
import {CommandError} from './errors.js'

// Count support after welding. A cuff can share a pinned vertex without
// carrying a pin of its own. Tacks support an island without welding it.
export function inspectSewing(item,version){
  const pattern=item?.pattern
  if(!pattern)throw new CommandError('Choose a sewn pattern layer.')
  const {mesh,seamSamples}=checkPattern(item,true)
  const {map,groups}=weld(mesh)
  const fixed=new Set(mesh.pins.map(i=>map[i]))
  const panels=pattern.panels.map(p=>({
    id:p.id,vertices:0,pinEdges:p.points.flatMap((q,i)=>q.pin?[i]:[]),
    pointPins:pattern.pins.filter(q=>q.panel===p.id).length,pinnedVertices:0,joinedTo:[]
  }))
  const links=panels.map(()=>new Set())
  function connect(i,j){
    const a=mesh.panelIds[i],b=mesh.panelIds[j]
    if(a===b)return
    links[a].add(b);links[b].add(a)
  }
  for(const [i,j,s] of mesh.seams)if(s?.strength!==0)connect(i,j)
  for(const [i,j,,strength] of mesh.tacks??[])if(strength>0)connect(i,j)
  for(let i=0;i<map.length;i++){
    const p=panels[mesh.panelIds[i]]
    p.vertices++
    if(fixed.has(map[i]))p.pinnedVertices++
  }
  const visited=new Map(),components=[],isolatedPanels=[]
  for(const [i,p] of panels.entries()){
    p.joinedTo=Array.from(links[i],j=>panels[j].id)
    p.fullyPinned=p.pinnedVertices===p.vertices
    if(!p.joinedTo.length&&panels.length>1)isolatedPanels.push(p.id)
    if(visited.has(i))continue
    const component={panels:[],pinnedParticles:0},queue=new Set([i])
    for(const j of queue){
      visited.set(j,component)
      component.panels.push(panels[j].id)
      for(const neighbor of links[j])queue.add(neighbor)
    }
    components.push(component)
  }
  for(const id of fixed)visited.get(mesh.panelIds[groups[id][0]]).pinnedParticles++
  const unsupportedPanels=components.flatMap(c=>c.pinnedParticles?[]:c.panels)
  const byId=new Map(pattern.panels.map(p=>[p.id,p]))
  const length=s=>edgeLength(byId.get(s.panel),s.edge,s.start,s.end)
  const seams=pattern.seams.map(({a,b,ease},index)=>{
    const joined=new Set()
    for(const id of mesh.seamPairs[index]){
      const [i,j]=mesh.seams[id]
      if(map[i]===map[j])joined.add(id)
    }
    const aMm=length(a),bMm=length(b),active=joined.size>0
    return {index,a:a.panel,b:b.panel,aMm,bMm,ratioAtoB:bMm?aMm/bMm:null,differenceMm:Math.abs(aMm-bMm),
      plannedSamples:seamSamples[index],samples:joined.size,active,gathered:active?ease?.side:undefined}
  })
  return {version,id:item.id,particles:groups.length,pinnedParticles:fixed.size,
    panels,components,isolatedPanels,unsupportedPanels,seams}
}
