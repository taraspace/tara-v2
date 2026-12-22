// Three rigid attachment points on each jaw supply its moving coordinate
// system. Find them on the shared face binding, independent of crown shapes.
// The native mouth topology is otherwise needed only for tongue and throat.
import {Matrix4,Vector3} from 'three'
import {slidingContact} from './occlusion.js'
import {editedCrowns} from './dental-identity.js'
import {HEAD,TEETH} from './archive.js'

function basis(points,ids){
  const [a,b,c]=ids.map(i=>new Vector3().fromArray(points,3*i))
  const x=b.clone().sub(a),mid=a.lerp(b,.5),forward=c.clone().sub(mid)
  const width=x.length(),depth=forward.length()
  x.normalize()
  const y=forward.cross(x).normalize(),z=x.clone().cross(y)
  return {matrix:new Matrix4().makeBasis(x,y,z).setPosition(c),width,depth}
}
export function dentalFrames(db,base){
  const edited=editedCrowns(db,3*HEAD,TEETH)
  return ['Upper','Lower'].map((name,index)=>{
    const bone=db.jointNames.indexOf('FACIAL_C_Teeth'+name)
    const y=index?1.526:1.55
    const ids=[[-.024,.079],[.024,.079],[0,.114]].map(([x,z])=>{
      let best=Infinity,id=-1
      for(let i=0;i<TEETH;i++){
        const j=db.skinOffsets[HEAD+i]
        if(edited.has(i)||db.skinIds[j]!==bone||db.skinWeights[j]<.9999)continue
        const distance=(base[3*i]-x)**2+(base[3*i+1]-y)**2+(base[3*i+2]-z)**2
        if(distance<best){best=distance;id=i}
      }
      if(id<0)throw Error('Missing rigid jaw attachment · '+name)
      return id
    })
    const {matrix,width,depth}=basis(base,ids)
    return {ids,inverse:matrix.invert().elements,width,depth}
  })
}
export function jawMatrix(frame,points){
  const {matrix,width,depth}=basis(points,frame.ids)
  const x=width/frame.width,z=depth/frame.depth
  return matrix.scale(new Vector3(x,(x+z)*.5,z)).multiply(new Matrix4().fromArray(frame.inverse))
}

// The normal opening arc moves back and away from the opposing row. A
// forward or lateral excursion can climb onto an opposing cusp. Apply
// clearance in upper-jaw space, preserving the posed lower arch as a unit.
export function posedJaws(head,points,shape){
  const jaws=head.layout.jaws.map(f=>jawMatrix(f,points))
  const [upper,lower]=jaws
  const relative=upper.clone().invert().multiply(lower)
  const rest=new Matrix4()
  if(head.dentition?.closedFrame)rest.fromArray(head.dentition.closedFrame)
  const edge=new Vector3(0,1.536,.111)
  const motion=edge.clone().applyMatrix4(relative).sub(edge.applyMatrix4(rest))
  const opening=Math.max(0,-motion.y)
  const tilt=Math.abs(relative.elements[1]-rest.elements[1])
  if(motion.y<=.00001&&motion.z<=.00001&&Math.abs(motion.x)<=.00002+.024*opening&&tilt<=.0001+opening)return jaws
  const drop=slidingContact(shape,relative)
  for(let k=0;k<3;k++)lower.elements[12+k]-=upper.elements[4+k]*drop
  return jaws
}
