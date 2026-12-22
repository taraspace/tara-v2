import {normals} from '../math/mesh.js'
import {applyLashSlot} from '../studio/material-slots.js'
import {dentition} from './dentition.js'
import {hasHeadMaps,lashTint,lashCards} from './head-material.js'
import {diameter} from './iris.js'
import {lashRoot} from './cornea.js'
import * as T from 'three'
import {random,smooth} from './surface.js'

function refresh(geo){
  geo.attributes.position.needsUpdate=true
  // These are densely packed indexed triangles. Reuse the normal buffer
  // directly when the face changes on every sample.
  const {position}=geo.attributes
  if(!geo.attributes.normal)geo.setAttribute('normal',new T.BufferAttribute(new Float32Array(position.array.length),3).setUsage(T.DynamicDrawUsage))
  const normal=geo.attributes.normal
  normals(position.array,geo.index.array,normal.array)
  normal.needsUpdate=true
  geo.computeBoundingSphere()
  if(geo.boundingBox)geo.computeBoundingBox()
}
function geometry(vertices,triangles,uv,color){
  const g=new T.BufferGeometry()
  g.setIndex(new T.BufferAttribute(triangles,1))
  g.setAttribute('position',new T.BufferAttribute(new Float32Array(vertices.length),3).setUsage(T.DynamicDrawUsage))
  g.setAttribute('uv',new T.BufferAttribute(uv,2))
  if(color)g.setAttribute('color',new T.BufferAttribute(color,3))
  return g
}

function globe(obj,key,layout){
  const original=obj.geometry,backup=obj.position.clone()
  const points=layout[key+'Base'],triangles=layout[key]
  const uv=new Float32Array(points.length*2/3)
  for(let k=0,i=0;k<points.length;k+=3,i+=2){
    uv[i]=.5+(points[k]-backup.x)*1000/diameter
    uv[i+1]=.5+(points[k+1]-backup.y)*1000/diameter
  }
  const g=geometry(points,triangles,uv)
  function reset(){
    obj.geometry=original
    obj.position.copy(backup)
  }
  return {
    update(head){
      if(!head){reset();return}
      obj.geometry=g
      obj.position.set(0,0,0)
      g.attributes.position.array.set(head[key])
      refresh(g)
    },
    dispose(){reset();g.dispose()}
  }
}

function updatePositions(g,vertex,src){
  const dst=g.attributes.position.array
  for(let i=0,k=0;i<vertex.length;i++){
    const v=vertex[i]*3
    dst[k++]=src[v];dst[k++]=src[v+1];dst[k++]=src[v+2]
  }
  refresh(g)
}

// Group close follicles on each lid once in the template. Clusters keep
// their membership through blinking and posing. Each new pose supplies
// the actual centreline, so we never drag roots towards a frozen guide.
function lashClusters(refs,{lashBase,strips},segments){
  if(!lashBase)return ()=>{}
  const groups=[],rand=random(7573)
  const rows=[[],[],[],[]]
  for(const [i,{cursor,across,top}] of refs.entries()){
    const x=lashBase[3*strips[cursor]]*(1-across)+lashBase[3*strips[cursor+1]]*across
    rows[2*top+Number(x>0)].push({x,offset:6*(segments+1)*i})
  }
  for(const row of rows){
    let next=-Infinity,group
    for(const ref of row.sort((a,b)=>a.x-b.x)){
      if(ref.x>next){
        next=ref.x+.00076+.00112*rand()
        group={members:[],reach:.7+.48*rand(),sway:.0016*(rand()-.5)}
        groups.push(group)
      }
      group.members.push({...ref,follow:.72+.26*rand()})
    }
  }
  return (dst,amount)=>{
    if(!amount)return
    for(const {members,reach,sway} of groups){
      for(let axis=0;axis<3;axis++){
        let root=0
        for(const {offset} of members)root+=.5*(dst[offset+axis]+dst[offset+axis+3])/members.length
        for(let j=1;j<=segments;j++){
          const t=j/segments,k=j*6+axis
          let mean=0
          for(const {offset} of members)mean+=.5*(dst[offset+k]+dst[offset+k+3])/members.length
          const target=root+(mean-root)*reach+(axis===0?sway*t:0)
          for(const {offset,follow} of members){
            const i=offset+k
            const move=(target-.5*(dst[i]+dst[i+3]))*amount*follow*t
            dst[i]+=move
            dst[i+3]+=move
          }
        }
      }
    }
  }
}

// Expand the actual two-column eyelash cards into tapered fibres. Each
// strip follows the LOD0 eyelash rig and the selected shape variation.
function lashFibres(group,head){
  const fallback=group.getObjectByName('Lashes')
  const {strips,stripTop,stripCounts}=head.layout
  const rand=random(218782)
  const refs=[],uv=[],index=[],rgb=[]
  const segments=10
  let cursor=0
  for(let s=0;s<stripCounts.length;s++){
    const top=stripTop[s],steps=stripCounts[s]
    const count=top?2+(rand()<.32?1:0):1+(rand()<.49?1:0)
    for(let i=0;i<count;i++){
      const across=(i+.11+rand()*.78)/count
      const drift=(rand()-.5)*.32
      const radius=(.67+.57*rand())*(top ? .000064 : .000032)
      const brightness=(.63+.59*rand())*(top ? .16 : .61)
      const length=.71+.32*rand()
      refs.push({cursor,steps,across,drift,radius,top,length,curl:rand()})
      for(let k=0;k<=segments;k++){
        const v=uv.length/2,t=k/segments
        uv.push(0,t,1,t)
        for(let j=0;j<6;j++)rgb.push(brightness)
        if(k)index.push(v-2,v-1,v,v-1,v+1,v)
      }
    }
    cursor+=steps*2
  }
  const g=geometry(rgb,new Uint16Array(index),new Float32Array(uv),new Float32Array(rgb))
  const cluster=lashClusters(refs,head.layout,segments)
  const obj=new T.Mesh(g,fallback.material)
  obj.name='Articulated lashes'
  obj.receiveShadow=true
  fallback.parent.add(obj)
  return {
    update(current,opts){
      const appearance=opts?.creatorLashes
      fallback.visible=!current
      obj.visible=!!current&&current.lashStyle!=='none'&&(current.lashStyle==='default'||appearance?.bEnableGrooms!==false||!hasHeadMaps())
      if(!obj.visible)return
      if(appearance)lashTint(appearance,obj.material.color)
      obj.material.roughness=appearance?.Roughness??.77
      applyLashSlot(obj.material,opts??{})
      const src=current.lashes,dst=g.attributes.position.array
      const start=new T.Vector3(),end=start.clone(),bend=start.clone(),other=start.clone()
      function read(out,offset,t){
        out.fromArray(src,3*strips[offset]).lerp(other.fromArray(src,3*strips[offset+1]),t)
      }
      let i=0
      for(const {cursor,steps,across,drift,radius,top,length,curl} of refs){
        read(start,cursor,across)
        read(end,cursor+2*(steps-1),across+drift)
        read(bend,cursor+2*Math.floor(steps/2),across+drift*.25)
        // A smooth arc through each sparse card. Preserve the rigged tip
        // motion while reducing the sharp dip of the upper card's fold.
        end.lerp(start,1-length)
        const span=start.distanceTo(end)
        bend.lerp(other.lerpVectors(start,end,.5),.37)
        other.copy(start)
        lashRoot(current.anchor,top,start)
        other.subVectors(start,other)
        end.add(other)
        bend.add(other)
        if(top){
          // The rig rolls the upper edge several millimetres under
          // the skin at closure. Bring the fibres onto the outside arc.
          const blink=current.raw[start.x<0?current.layout.blinkRight:current.layout.blinkLeft]
          const roll=smooth(.32,1,blink)
          const forward=roll*.0032*smooth(.016,.028,Math.abs(start.x))*smooth(.049,.038,Math.abs(start.x))
          start.y+=.00021*roll
          start.z+=forward
          bend.z+=forward
          end.z+=forward
          bend.y-=roll*span*.12
          const lift=span*(.09+.16*curl-.185*roll)
          bend.y+=lift*.32
          end.y+=lift
        }
        const extension=(appearance?.[top?'UpperLength':'LowerLength']??.5)-.5
        const sweep=(appearance?.Fan??.5)-.5
        const curlAmount=(appearance?.Curl??.5)-.5
        end.lerp(start,-extension*1.32)
        bend.lerp(start,-extension*.94)
        end.y+=(top?1:-1)*span*(curlAmount*.92+extension*.56)
        end.x+=Math.sign(start.x)*span*sweep*smooth(.018,.044,Math.abs(start.x))
        bend.z+=span*curlAmount*.3
        // Very short nasal hairs used to disappear under the fold at
        // mid-span and leave detached tips visible at oblique angles.
        const edge=Math.abs(current.anchor[(start.x<0?938:4009)*3])
        const nasal=smooth(.0017,.005,Math.abs(start.x)-edge)
        bend.z=Math.max(bend.z,start.z+.00045*(1-nasal))
        bend.lerp(start,1-nasal)
        end.lerp(start,1-nasal)
        const dx=end.x-start.x,dy=end.y-start.y
        const thickness=(appearance?.FibreWidth??.5)-.5
        const scale=1+thickness*(thickness>0?(top?2.2:5.4):1.36)
        const w=radius*scale*nasal/Math.max(.0001,Math.hypot(dx,dy))
        for(let k=0;k<=segments;k++){
          const t=k/segments,u=1-t
          const x=u*u*start.x+2*u*t*bend.x+t*t*end.x
          const y=u*u*start.y+2*u*t*bend.y+t*t*end.y
          const z=u*u*start.z+2*u*t*bend.z+t*t*end.z
          const width=w*(1-.96*t*t)
          for(let sign=-1;sign<=1;sign+=2){
            dst[i++]=x+sign*width*dy
            dst[i++]=y-sign*width*dx
            dst[i++]=z
          }
        }
      }
      cluster(dst,appearance?.Clumping)
      refresh(g)
    },
    dispose(){obj.removeFromParent();g.dispose()}
  }
}

export function articulation(group){
  let last,parts,lastDental,lastLashes,hadMaterials=false
  return {
    update(head,opts){
      if(!head&&!parts)return
      if(!parts)parts=[
        globe(group.getObjectByName('Right eye'),'eyeRight',head.layout),
        globe(group.getObjectByName('Left eye'),'eyeLeft',head.layout),
        dentition(group,head),lashFibres(group,head)
      ]
      if(parts.length===4&&head?.layout.lashAtlas?.vertex&&hasHeadMaps())parts.push(lashCards(group.getObjectByName('Brows and lashes'),head,updatePositions))
      if(last!==head||lastDental!==opts?.creatorDental||lastLashes!==opts?.creatorLashes||opts?.creatorLashes||opts?.creatorMaterials||hadMaterials){
        hadMaterials=!!opts?.creatorMaterials
        for(const p of parts)p.update(head,opts)
        last=head;lastDental=opts?.creatorDental;lastLashes=opts?.creatorLashes
      }
      group.getObjectByName('Teeth').visible=!!head
    },
    dispose(){
      if(parts)for(const p of parts)p.dispose()
    }
  }
}
