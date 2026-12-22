import {gapPatch,skinGap} from './foot-shape-distance.js'
import {clamp,smooth} from '../math/mesh.js'
import {gapKeys,gapFactor} from './foot-shape-controls.js'

const influence=.85
const patches=new WeakMap()

// Extract non-shared skin triangles once. A face crossing the web is part
// of neither free surface. Keep local arrays small even for a full-body mesh.
function patchesFor(site,triangles){
  if(patches.has(site))return patches.get(site)
  const list=site.names.map(()=>({vertices:[],indices:[]}))
  const owners=new Map()
  for(const {k,parts} of site.vertices)for(const [d,w] of parts){
    if(w<influence)continue
    owners.set(k/3,{d,index:list[d].vertices.length})
    list[d].vertices.push(k)
  }
  for(let k=0;k<triangles.length;k+=3){
    const a=owners.get(triangles[k])
    if(!a)continue
    const b=owners.get(triangles[k+1]),c=owners.get(triangles[k+2])
    if(a.d===b?.d&&a.d===c?.d)list[a.d].indices.push(a.index,b.index,c.index)
  }
  const surfaces=list.map(({vertices,indices})=>gapPatch(vertices,indices))
  patches.set(site,surfaces)
  return surfaces
}

// Each free toe moves rigidly, so this one-dimensional inverse solve can
// remeasure a candidate analytically transformed surface without mutating
// the model. Nearest features can change while adjusting a single gap.
function separation(left,right,axis,factor){
  if(!left||!right)return 0
  let step=0,target,best=0,error=Infinity
  for(let i=0;i<7;i++){
    const {distance:dist,slope}=skinGap(left,right,axis,step)
    // Combined width, pulp and length settings may overlap before any
    // gap adjustment. Restore a small clearance before scaling the gap.
    if(!i&&dist<.00004){
      let lo=0,hi=.006
      const clearance=.0001*factor
      for(let n=0;n<12;n++){
        const mid=(lo+hi)*.5
        if(skinGap(left,right,axis,mid).distance<clearance)lo=mid
        else hi=mid
      }
      return hi
    }
    if(dist<1e-6)break
    target??=Math.max(Math.min(dist,.00004),dist*factor)
    const delta=target-dist
    if(Math.abs(delta)>=error)break
    error=Math.abs(delta)
    best=step
    if(error<.000002)break
    // No single closing step can cross the opposing surface. Cap large
    // openings to protect the shared web in widely splayed identities.
    const travel=clamp(delta/Math.max(.25,slope),-.85*dist,.003)
    step=clamp(step+travel,-.003,.003)
    if(Math.abs(step-best)<1e-7)break
  }
  return best
}

export function applyToeGaps(site,c,positions,joints,across,triangles,fitted=false){
  if(!(fitted||c.toeBaseFullness||c.footFat||c.toesLength||c.toesPulp||c.toesFullness||c.toeGapScale||gapKeys.some(key=>c[key])))return
  const surfaces=patchesFor(site,triangles).map(fit=>fit?.(positions))
  const offsets=[0]
  for(let i=0;i<gapKeys.length;i++){
    const factor=gapFactor(c,i)
    offsets.push(offsets[i]+separation(surfaces[i],surfaces[i+1],across,factor))
  }
  // Integrate differences around a shared center so independent pair
  // changes preserve all other distances. Move the toe skeleton with its
  // skin. Only the web blends neighboring translations.
  const center=offsets.reduce((sum,x)=>sum+x,0)/offsets.length
  function move(p,{k,parts}){
    if(!parts.length)return
    let weight=0,delta=0
    for(const [d,w] of parts){
      if(w>=influence){weight=1;delta=offsets[d]-center;break}
      weight+=w
      delta+=w*(offsets[d]-center)
    }
    const shift=delta*smooth(0,influence,weight)/weight
    p[k]+=shift*across.x
    p[k+2]+=shift*across.z
  }
  for(const v of site.vertices)move(positions,v)
  for(const j of site.joints)move(joints,j)
}
