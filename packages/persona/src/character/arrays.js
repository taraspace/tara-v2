import {checkRig,composeFaceBind} from './bind.js'
import {bindStudent} from './student.js'

// The local files contain plain numeric spans. Some spans start at unaligned
// offsets, so expose a view when possible and copy only the unaligned span.
const types={f4:Float32Array,f8:Float64Array,u4:Uint32Array,i2:Int16Array,u2:Uint16Array,u1:Uint8Array}
export function readArray(bytes,descriptor){
  if(!Array.isArray(descriptor)||descriptor.length!==3)throw Error('Invalid array description')
  const [type,start,n]=descriptor
  if(!Object.hasOwn(types,type)||!Number.isSafeInteger(start)||start<0||!Number.isSafeInteger(n)||n<0)
    throw Error('Invalid numeric range')
  const Type=types[type],width=Type.BYTES_PER_ELEMENT
  const end=start+n*width
  if(end>bytes.byteLength)throw Error('Truncated numeric data')
  const offset=bytes.byteOffset+start
  if(offset%width)return new Type(bytes.buffer.slice(offset,offset+n*width))
  return new Type(bytes.buffer,offset,n)
}

export function decodeComponent(id,parameters,support){
  const length=new DataView(support.buffer,support.byteOffset,support.byteLength).getUint32(0,true)
  if(length>support.length-4)throw Error('Truncated character header')
  const info=JSON.parse(new TextDecoder().decode(support.subarray(4,4+length)))
  if(info.version!==1||info.id!==id||info.size!==parameters.byteLength)throw Error('Incompatible character component')
  const data=info.meta
  const payload=support.subarray(Math.ceil((4+length)/8)*8)
  for(const [key,range] of Object.entries(info.support))data[key]=readArray(payload,range)
  for(const [key,range] of Object.entries(info.parameters)){
    if(Object.hasOwn(data,key))throw Error('Duplicate character field')
    data[key]=readArray(parameters,range)
  }
  if(info.affineRig){
    if(!Number.isSafeInteger(info.layerBytes)||info.layerBytes<1||info.layerBytes>=parameters.byteLength||
       !info.student||!['body','face'].includes(id))throw Error('Invalid learned rig')
    checkRig(info,data)
    if(id==='face'){
      if(data.bindRot||data.bindOrigin)throw Error('Conflicting face bind')
      composeFaceBind(data)
    }
  }
  if(info.sharedFaceLayers!==undefined&&(id!=='fitting'||!Number.isSafeInteger(info.sharedFaceLayers)||
      info.sharedFaceLayers<=0||info.sharedFaceLayers>=parameters.length))throw Error('Invalid shared face layers')
  const end=info.affineRig?info.layerBytes:info.sharedFaceLayers
  if(info.student)bindStudent(id,data,parameters.subarray(0,end),info.student,readArray)
  if(id==='face'||id==='fitting'){
    for(const [index,p] of data.patches.entries()){
      const ids=data[p.id+'Ids']
      for(let i=0;i<ids.length;i++){
        if(ids[i]%3||ids[i]>=data.mean.length)throw Error('Invalid point index')
      }
      const points=(id==='face'?Uint16Array:Uint32Array).from(ids,x=>x/3)
      if(id==='face')data[p.id+'Ids']=points
      else{
        const origin=[0,0,0]
        for(const v of points)for(let c=0;c<3;c++)origin[c]+=data.mean[3*v+c]/points.length
        Object.assign(p,{index,ids:points,origin,weights:data[p.id+'Weights'],pca:data[p.id+'Pca']})
        for(const suffix of ['Ids','Weights','Pca'])delete data[p.id+suffix]
      }
    }
  }
  return data
}
