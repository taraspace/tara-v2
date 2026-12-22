import {Matrix4,Vector3} from 'three'
import {N,stride} from './curves.js'

// Falloff is measured in the view where the artist makes the correction.
// Save only small displacements in head space so the result can be turned,
// edited again, fitted to a different face and played in a baked clip.
export function sculptStroke({out,zones},ui,{w,h},hits,camera,root){
  const {size=52,strength=80,zone,guideFilter,singleGuide,through}=ui
  const part=ui.tool==='Part'
  const visible=new Map(hits.map(hit=>[hit.id,hit]))
  const free=through&&!singleGuide
  const view=new Matrix4().multiplyMatrices(camera.matrixWorldInverse,root.matrixWorld)
  const local=view.clone().invert().elements
  const m=camera.projectionMatrix.elements
  const sx=2/(w*m[0]),sy=-2/(h*m[5])
  const p=new Vector3(),samples=[]
  for(let id=0;id<out.length/stride;id++){
    const hit=visible.get(id)
    if(!free&&!hit||zone&&zones[id]!==zone||guideFilter&&!guideFilter.has(id))continue
    const path=[]
    let length=0
    for(let j=1;j<N;j++){
      const k=id*stride+j*3
      length+=Math.hypot(out[k]-out[k-3],out[k+1]-out[k-2],out[k+2]-out[k-1])
      if(part&&length>=.165)break
      p.fromArray(out,k).applyMatrix4(view)
      const scale=m[15]+p.z*m[11]
      if(scale<=0)continue
      p.applyMatrix4(camera.projectionMatrix)
      // A lock may cross its own projection twice. Protect the other fold
      // in surface mode. Work through every layer only by explicit request.
      const arc=free?1:Math.max(0,1-((j-hit.station)/9)**2)
      const lift=Math.min(1,length/.018)
      // A curl may return to the crown. The part only acts near the root.
      const fall=part?Math.min(1,(.165-length)/.09):1
      path.push({j,x:(p.x+1)*w/2,y:(1-p.y)*h/2,
        weight:scale*arc*arc*lift*lift*(3-2*lift)*fall*fall*(3-2*fall)})
    }
    samples.push({id,path})
  }
  let weighted
  return points=>{
    const start=points[0],end=points.at(-1)
    const move=end.x-start.x,dy=end.y-start.y
    // Both sides converge continuously at the press point. Limit the
    // inward pull so a single pass cannot swap the two banks of hair.
    const dx=part?Math.max(-.25*size,Math.min(.6*size,move)):move
    if(Math.hypot(dx,dy)<.5||!(size>0&&strength>0))return
    if(!weighted){
      weighted=[]
      for(const {id,path} of samples){
        const weights=new Float32Array(N),side=part?new Float32Array(N):null
        let first=N
        for(const {j,x,y,weight} of path){
          const r2=((x-start.x)**2+(y-start.y)**2)/(size*size)
          if(r2>=1||!weight)continue
          first=Math.min(first,j)
          weights[j]=weight*(1-r2)**2
          if(part)side[j]=Math.tanh(3.2*(x-start.x)/size)
        }
        if(first<N)weighted.push({id,first,weights,side})
      }
    }
    const changes=[],across=[],up=[]
    for(let d=0;d<3;d++){
      across.push(local[d]*sx*dx)
      up.push(local[d+4]*sy*dy)
    }
    const distance=Math.hypot(...across.map((v,d)=>v+up[d]))
    for(const {id,first,weights,side} of weighted){
      const shift=[first]
      let changed=false
      for(let j=first;j<N;j++){
        const amount=1e5*Math.min(.18/distance,weights[j]*strength*.01)
        for(let d=0;d<3;d++){
          const units=Math.round((across[d]*(side?.[j]??1)+up[d])*amount)||0
          if(units)changed=true
          shift.push(units)
        }
      }
      if(changed)changes.push([id,shift])
    }
    if(changes.length)return {op:'Shape',hits:changes}
  }
}
