import {accentMask,guides,stride,style,validateGroom} from './curves.js'
import {commitShape} from './shape-stroke.js'
import {cutSource} from './trim.js'

// A protected group always wins over a selection. Don't silently pick one
// strength for two intersecting groups with different positive weights.
export function groupWeights(groom,weights){
  if(!weights||typeof weights!=='object'||Array.isArray(weights)||!Object.keys(weights).length)
    throw Error('Provide a JSON object of base group names and weights.')
  const selected=new Map(),protectedIds=new Set()
  for(const [name,weight] of Object.entries(weights)){
    const group=groom.lockGroups?.find(g=>g.name===name)
    if(!group||!Number.isFinite(weight)||weight<0||weight>1)
      throw Error('Expected a saved base group and weight in [0,1] for '+name)
    for(const id of group.guides){
      if(!weight)protectedIds.add(id)
      else if(selected.has(id)&&selected.get(id)!==weight)selected.set(id,NaN)
      else selected.set(id,weight)
    }
  }
  for(const id of protectedIds)selected.delete(id)
  for(const [id,w] of selected)if(!Number.isFinite(w))throw Error('Conflicting weights on guide '+id)
  return selected
}

// Keep the current palette. Paint toward the other tint mask, which can
// require either adding or removing accent depending on the original lock.
function mixFinish(groom,other,selected,changed){
  const a=accentMask(groom),b=accentMask(other),tint=[],untint=[]
  for(const [id,w] of selected){
    const width=groom.guideWidths?.[id]??100,offset=groom.rootOffsets?.[id]??0
    const next=Math.round(width+w*((other.guideWidths?.[id]??100)-width))
    const root=offset+w*((other.rootOffsets?.[id]??0)-offset)
    if(width!==next)(groom.guideWidths??=Array(guides).fill(100))[id]=next
    if(offset!==root)(groom.rootOffsets??=Array(guides).fill(0))[id]=root
    if(a[id]<b[id])tint.push([id,w*(b[id]-a[id])/(1-a[id])])
    if(a[id]>b[id])untint.push([id,w*(a[id]-b[id])/a[id]])
    if(width!==next||offset!==root||a[id]!==b[id])changed.add(id)
  }
  for(const [op,hits] of [['Tint',tint],['Untint',untint]])
    if(hits.length)groom.edits.push({op,t:.5,delta:[0,0,0],hits})
}

// Callers verify the common source before this step. Use the base cut for
// both sets of paths. Never import the second file's trim or contact solve.
export function planBlend(asset,base,other,selected,finish=false){
  if(!asset?.strandOnly||!base?.strandOnly||!other?.strandOnly)
    throw Error('Choose two saves of the same strand-only hairstyle.')
  const groom=structuredClone(base),changed=new Set()
  const {src}=cutSource(asset,base),roots=src.filter((_,i)=>i%stride<3)
  const paths=g=>style({src,strandOnly:true},g,roots).out
  const from=paths(base),to=paths(other),hits=[]
  for(const [id,amount] of selected){
    if(!Number.isInteger(id)||id<0||id>=guides||!Number.isFinite(amount)||amount<=0||amount>1)
      throw Error('Invalid guide or blend weight.')
    const offset=id*stride,shift=[1]
    for(let j=offset+3;j<offset+stride;j++)shift.push(Math.round((to[j]-from[j])*amount*1e5))
    if(shift.some((v,i)=>i&&v)){hits.push([id,shift]);changed.add(id)}
  }
  if(hits.length)commitShape(groom,{op:'Shape',hits})
  if(finish)mixFinish(groom,other,selected,changed)
  if(!changed.size)throw Error('No guide changes in this selection at the requested weights.')
  validateGroom(groom,true)
  const result=paths(groom)
  for(let j=0;j<result.length;j++){
    const weight=j%stride<3?0:selected.get(Math.floor(j/stride))??0
    const expected=from[j]+(to[j]-from[j])*weight
    if(!Number.isFinite(result[j])||(weight?Math.abs(result[j]-expected)>.000006:result[j]!==from[j]))
      throw Error('Unexpected guide movement. Check the source edits.')
  }
  return {groom,changed:changed.size}
}
