import {createPatch,reconstruct} from '../dynamics/refine.js'
import {layerTree} from '../clothing/cloth-contact.js'
import {smooth} from '../math/mesh.js'
import {createNailSeats} from './nail-seat.js'
import {toes} from './controls.js'

// Rounding is limited to 0.35 mm. Two pads can approach by twice that.
// Nail plates are rigid, but their fold changes with the pose. Refit the
// local box and test both entire parent triangles against each box axis.
// The padded plane that separates all their corners also separates the
// new midpoints and child triangles. Only a clear edge can move.
const limit=.00035
function faceClearance(plate,p,face){
  const m=plate.matrix.elements,{min,max}=plate.geometry.boundingBox
  let gap=0
  for(let axis=0;axis<3;axis++){
    const j=4*axis,u=m[j],v=m[j+1],w=m[j+2]
    const center=u*m[12]+v*m[13]+w*m[14]
    let lo=Infinity,hi=-Infinity
    for(let i=0;i<face.length;i++){
      const a=face[i]
      const d=u*p[a]+v*p[a+1]+w*p[a+2]-center
      lo=Math.min(lo,d);hi=Math.max(hi,d)
    }
    gap=Math.max(gap,min.getComponent(axis)-hi,lo-max.getComponent(axis))
    if(gap>=2*limit)break
  }
  return gap
}

function bind(body,active){
  const {triangles,anchor,nailMask,jointNames,offsets,jointIds}=body
  const count=anchor.length/3,mask=new Uint8Array(count),part=new Uint8Array(count)
  // Keep the ball and shared webbing in a separate collider. Otherwise
  // excluding a digit from its own proximity query also excludes the
  // surface that the same digit approaches in a tight curl.
  const groups=[null,[]],sides=[0,0]
  const regions=jointNames.map(name=>{
    const [digit,bone,side]=name.split('_')
    if(!toes.includes(digit))return digit==='ball'||digit==='foot'?1:0
    const bit=side==='l'?1:2
    if(bone!=='02'||(side!=='l'&&side!=='r')||!(active&bit))return 1
    sides.push(bit)
    groups.push([])
    return groups.length-1
  })
  const ids=[]
  for(let i=0;i<count;i++){
    const region=regions[jointIds[offsets[i]]]
    part[i]=region
    if(region>1&&!nailMask[i]){mask[i]=1;ids.push(i)}
  }
  if(!ids.length)return {active,update:()=>null}
  // An edge may have two skin endpoints opposite a feathered nail
  // vertex. Keep the original triangles attached to that edge so a
  // wider plate or shifted cuticle remains supported after posing.
  const support=new Map()
  const edge=(a,b)=>Math.min(a,b)*count+Math.max(a,b)
  function protect(a,b,c){
    if(!mask[a]||!mask[b])return
    const key=edge(a,b)
    if(!support.has(key))support.set(key,[3*a,3*b])
    support.get(key).push(3*c)
  }
  for(let j=0;j<triangles.length;j+=3){
    const a=triangles[j],b=triangles[j+1],c=triangles[j+2]
    if(!(part[a]||part[b]||part[c]))continue
    const region=part[a]===part[b]&&part[b]===part[c]?part[a]:1
    groups[region].push(a,b,c)
    protect(a,b,c);protect(b,c,a);protect(c,a,b)
  }
  const patch=createPatch(body,1)(mask)
  const {positions:p,parents,base}=patch
  const corners=Array.from({length:parents.length/2},(_,j)=>support.get(edge(parents[2*j],parents[2*j+1])))
  const nearBed=Uint8Array.from(corners,face=>face.some(i=>nailMask[i/3]))
  const raised=new Uint8Array(groups.length)
  const fade=new Float32Array(count)
  const colliders=[]
  for(let i=1;i<groups.length;i++)if(groups[i].length)
    colliders.push({region:i,positions:p,indices:Uint32Array.from(groups[i])})

  function update(frame,plates,left,right){
    for(const i of ids){
      const gain=sides[part[i]]===1?left:right
      fade[i]=gain*smooth(limit,limit+.0015,frame.positions[3*i+1])
    }
    reconstruct(patch,frame.positions,frame.normals,fade)
    for(const c of colliders){
      if(c.tree)c.tree.refit()
      else c.tree=layerTree(c)
    }
    raised.fill(0)
    for(const plate of plates){
      plate.geometry.computeBoundingBox()
      const region=regions[jointNames.indexOf(plate.userData.toeJoint)]
      if(region>1)raised[region]=1
    }
    for(let i=base,j=0;i<patch.count;i++,j+=2){
      if(!patch.weights[i])continue
      const A=parents[j],B=parents[j+1],a=3*A,b=3*B,k=3*i
      const x=.5*(p[a]+p[b]),y=.5*(p[a+1]+p[b+1]),z=.5*(p[a+2]+p[b+2])
      const dx=p[k]-x,dy=p[k+1]-y,dz=p[k+2]-z
      // When there is no separate plate, preserve every triangle used
      // by the body material to draw the nail, including its soft edge.
      let w=0
      const face=corners[j/2]
      if(part[A]===part[B]&&(raised[part[A]]||!nearBed[j/2])){
        let gap=4*limit
        for(const {region,tree} of colliders){
          if(region===part[A])continue
          if(tree.closest(x,y,z,gap))gap=Math.sqrt(tree.dx**2+tree.dy**2+tree.dz**2)
        }
        for(const plate of plates){
          if(gap<=2*limit)break
          gap=Math.min(gap,2*faceClearance(plate,p,face))
        }
        const d2=dx*dx+dy*dy+dz*dz
        w=smooth(2*limit,4*limit,gap)/Math.sqrt(1+d2/limit**2)
      }
      p[k]=x+w*dx;p[k+1]=y+w*dy;p[k+2]=z+w*dz
    }
    return patch
  }
  return {active,update}
}

// Viewport only. Never attach this render patch to the simulation frame,
// since the pressure cache, export and clothing use the fitted vertex IDs.
export function createToeRefinement(body){
  const seats=createNailSeats(body)
  let bound
  function smoothTips(frame,look,plates){
    if(frame.refinement)return frame.refinement
    const detail=look.footDetail
    const left=Math.min(100,detail?.left?.tipSmoothness||0)*.01
    const right=Math.min(100,detail?.right?.tipSmoothness||0)*.01
    const active=(left>0?1:0)|(right>0?2:0)
    if(!active||body.engine!=='epic'||!body.nailMask||look.shade==='wire'||
       (look.clothing!==false&&(look.stockings>0||look.fittedStockings||look.closedFootwear))){
      bound=null
      return null
    }
    if(bound?.active!==active)bound=bind(body,active)
    return bound.update(frame,plates?.children??[],left,right)
  }
  function update(frame,look,plates){
    return seats.update(frame,plates,smoothTips(frame,look,plates))
  }
  return {update,dispose(){bound=null;seats.dispose()}}
}
