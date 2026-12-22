import {Quaternion,Vector3} from 'three'

// The poser lowers the single lowest vertex to the floor. That alone
// cannot tell us if the other heel has lifted, or both feet are on edge.
export function supportFeet(body,m,views){
  const free={planted:false,prior:()=>[],valid:()=>true}
  const front=views.filter(v=>v.angle!=='Side')
  // An explicit step or raised knee must remain possible. In a profile
  // the far ankle is often occluded, so rely on the starting support.
  if(front.some(v=>{
    const pos=k=>v.marks.find(r=>r.key===k)?.photo
    return [25,27].some(k=>pos(k)&&pos(k+1)&&Math.abs(pos(k).y-pos(k+1).y)>.055)
  }))return free
  const ids=['foot_l','foot_r'].map(name=>body.jointNames.indexOf(name))
  if(ids.includes(-1)||!m.rotations||!m.restRotations||!body.anchor)return free
  const soles=[[],[]]
  for(let i=0;i<body.anchor.length;i+=3){
    if(body.anchor[i+1]<.12)soles[+(body.anchor[i]<0)].push(i+1)
  }
  function read(model){
    return ids.map((id,i)=>{
      const q=new Quaternion().fromArray(model.rotations,4*id).normalize()
        .multiply(new Quaternion().fromArray(model.restRotations,4*id).normalize().invert())
      const up=new Vector3(0,1,0).applyQuaternion(q)
      let floor=Infinity
      for(const j of soles[i])floor=Math.min(floor,model.positions[j])
      return {up,floor,z:model.joints[3*id+2]}
    })
  }
  const start=read(m)
  if(start.some(p=>p.floor>.006||p.up.y<.996))return free
  const profile=views.some(v=>v.angle==='Side')
  return {planted:true,
    prior(model){
      return read(model).flatMap(({up,floor,z},i)=>{
        const p=start[i]
        return [(up.x-p.up.x)*110,(up.z-p.up.z)*110,(floor-p.floor)*600,
          (z-p.z)*(profile?35:160)]
      })
    },
    valid(model){
      return read(model).every(({up,floor,z},i)=>floor<=.004&&
        up.angleTo(start[i].up)<=Math.PI/180&&(profile||Math.abs(z-start[i].z)<.025))
    }}
}
