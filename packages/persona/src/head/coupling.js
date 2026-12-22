import {HEAD,JOINTS,LIDS} from './archive.js'

// Bind each branch to its nearest shared ancestor. Names are authoritative
// because a body and its portrait store the same joints in different orders.
function sharedJoints(db,body){
  const byName=new Map(body.jointNames.map((name,i)=>[name,i]))
  if(byName.size!==body.jointNames.length||db.jointNames.length!==JOINTS)
    throw Error('Invalid joint names in the face or body rig.')
  const root=new Uint16Array(JOINTS),shared=[]
  for(let j=0;j<JOINTS;j++){
    const target=byName.get(db.jointNames[j])
    if(target!==undefined){
      root[j]=j
      shared.push([3*j,3*target])
    }else{
      const parent=db.parents[j]
      if(!(parent>=0&&parent<j))throw Error('Invalid face joint hierarchy.')
      root[j]=root[parent]
    }
  }
  if(shared.length!==27||!byName.has('head'))throw Error('The face and body skeletons do not match.')
  return {shared,root}
}

function smooth(t){
  return t<=0?0:t>=1?1:t*t*(3-2*t)
}

// Two overlapping fades in the unposed template (cm). The throat reaches
// the jaw sooner than the nape reaches the skull. Measuring this once keeps
// the transition fixed as the character changes size or turns their head.
function neckWeights({native},{topology}){
  const weights=new Float32Array(HEAD)
  const {neighbors,offsets}=topology
  for(let v=0;v<HEAD;v++){
    const i=v*3,x=Math.abs(native[i]),y=native[i+1],z=native[i+2]
    const collar=128+.2*x-.1*z
    const height=Math.max(2,23.5-2.85*z-.3*x+.17*z*z)
    const neck=smooth((y-collar)/height)
    const skull=smooth((y-141.5+.33*z-.2*x)/Math.max(2,2.2-.8*z))
    weights[v]=neck+(1-neck)*skull
    // Body triangles sharing an edge with the head own the entire seam.
    for(let k=offsets[v];k<offsets[v+1];k++)if(neighbors[k]>=HEAD){
      weights[v]=0
      break
    }
  }
  return weights
}

// Match the RMS radius of the upper head. Centring both point sets removes
// stature and grounding, and excluding the collar avoids fitting shoulders.
function radius(points,start,mask){
  let x=0,y=0,z=0,sum=0,n=0
  for(let v=0,i=start;v<HEAD;v++,i+=3)if(mask[v]===1){
    const a=points[i],b=points[i+1],c=points[i+2]
    x+=a;y+=b;z+=c
    sum+=a*a+b*b+c*c
    n++
  }
  return Math.sqrt((sum-(x*x+y*y+z*z)/n)/n)
}

function checkCoordinates(points,count){
  for(let i=0;i<count;i++)if(!(Math.abs(points[i])<100))throw Error('Non-finite or extreme body coordinates.')
}

export function createCoupling(db,body){
  const {shared,root}=sharedJoints(db,body)
  const {skinIds,skinOffsets,skinWeights,mean,mask}=db
  const blend=neckWeights(db,body)
  const reference=radius(mean,3*JOINTS,mask)
  const offsets=new Float64Array(3*JOINTS)

  // The existing identity projection includes the authored scale, local
  // details and imported shape. Use it once for both the skin and its pivot.
  // Joints and body vertices are in metres, face coordinates in centimetres.
  function evaluate(joints,positions,projected){
    if(joints.length!==3*body.jointNames.length||positions.length<3*HEAD||projected.length!==mean.length)
      throw Error('Expected a matching body and face in rest pose.')
    checkCoordinates(joints,joints.length)
    checkCoordinates(positions,3*HEAD)
    const bodyScale=100*radius(positions,0,mask)/reference
    if(!(bodyScale>.05&&bodyScale<10))throw Error('Could not align this head and body.')
    const scale=.01*bodyScale
    for(const [j,target] of shared)for(let c=0;c<3;c++)
      offsets[j+c]=joints[target+c]-scale*(mean[j+c]+projected[j+c])
    const vertices=new Float32Array(3*LIDS)
    for(let v=0;v<LIDS;v++){
      const i=v*3,p=i+3*JOINTS
      let x=0,y=0,z=0
      for(let k=skinOffsets[v];k<skinOffsets[v+1];k++){
        const j=3*root[skinIds[k]],w=skinWeights[k]
        x+=offsets[j]*w;y+=offsets[j+1]*w;z+=offsets[j+2]*w
      }
      x+=scale*(mean[p]+projected[p])
      y+=scale*(mean[p+1]+projected[p+1])
      z+=scale*(mean[p+2]+projected[p+2])
      if(v<HEAD&&blend[v]<1){
        const w=blend[v]
        x=positions[i]+w*(x-positions[i])
        y=positions[i+1]+w*(y-positions[i+1])
        z=positions[i+2]+w*(z-positions[i+2])
      }
      vertices[i]=x;vertices[i+1]=y;vertices[i+2]=z
    }
    if(!vertices.every(Number.isFinite))throw Error('Invalid joined face projection.')
    return {vertices,bodyScale}
  }
  return {evaluate}
}
