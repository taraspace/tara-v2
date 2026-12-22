// Bake both vertex maps locally from the verified body archive.
import {lstat,mkdir,open,unlink} from 'node:fs/promises'
import {endianness} from 'node:os'
import {dirname,isAbsolute,resolve} from 'node:path'
import {probes} from './bake.mjs'
import {gunzipSync} from 'node:zlib'
import {normals} from '../../src/math/mesh.js'
import {validate} from '../package-store.mjs'
import files from '../pack-files.json' with {type:'json'}
import recipe from './recipe.json' with {type:'json'}

const [aoKey,skinKey]=recipe.outputs

export async function checkMaps({signal}={}){
  signal?.throwIfAborted()
  if(endianness()!=='LE')return {available:false,reason:'The shading bake requires a little-endian machine.'}
  return {available:true}
}

function bodyMesh(body){
  validate(body,files['Runtime/epic/form-v1.bin'])
  const raw=gunzipSync(body,{maxOutputLength:23428560})
  const size=raw.readUInt32LE(4),header=JSON.parse(raw.toString('utf8',8,8+size))
  if(raw.toString('ascii',0,4)!=='FRMA'||header.version!==1)throw Error('Unsupported body archive.')
  const start=raw.byteOffset+8+((size+3)&~3)
  function array(key,Type){
    const [,offset,count]=header.arrays[key]
    return new Type(raw.buffer,start+offset,count)
  }
  const base=array('base',Float32Array)
  const index=array('baseIndex',Uint32Array),quads=array('quads',Uint32Array)
  const diagonal=array('diagonal',Uint8Array)
  return shadingMesh({base,quads,diagonal,baseIndex:index})
}

function shadingMesh({base,quads,diagonal,baseIndex:index}){
  const p=Float32Array.from(base,x=>x*.01)
  function triangles(skin){
    // The two historical bakes differ in how they split 219 quads. Occlusion
    // used the shortest diagonal, skin uses the archive's quality split.
    const t=new Uint32Array(quads.length/4*6)
    for(let i=0,j=0;i<quads.length;i+=4){
      const a=index[quads[i]],b=index[quads[i+1]],c=index[quads[i+2]],d=index[quads[i+3]]
      const flip=skin?diagonal[i/4]:distance(base,a,c)>distance(base,b,d)
      t[j++]=a;t[j++]=b;t[j++]=flip?d:c
      t[j++]=flip?b:a;t[j++]=c;t[j++]=d
    }
    return t
  }
  return {p,triangles}
}

function distance(v,i,j){
  const a=i*3,b=j*3
  return Math.hypot(v[a]-v[b],v[a+1]-v[b+1],v[a+2]-v[b+2])
}

// Curvature is the local change in normal per unit length, smoothed twice
// across distinct neighbors to reduce triangulation artifacts.
function curvature(p,n,t){
  const neighbors=Array.from({length:p.length/3},()=>new Set())
  for(let i=0;i<t.length;i+=3){
    const a=t[i],b=t[i+1],c=t[i+2]
    neighbors[a].add(b).add(c)
    neighbors[b].add(c).add(a)
    neighbors[c].add(a).add(b)
  }
  let values=Float32Array.from(neighbors,(ring,i)=>{
    let change=0,length=0
    for(const j of ring){
      change+=distance(n,i,j)
      length+=distance(p,i,j)
    }
    return Math.min(1,change/Math.max(.00001,500*length))
  })
  for(let k=0;k<2;k++)values=values.map((v,i)=>{
    let sum=0
    for(const j of neighbors[i])sum+=values[j]
    return (sum+2*v)/(2+neighbors[i].size)
  })
  return values
}

async function bake({p,triangles},skin,signal){
  const t=triangles(skin),n=normals(p,t)
  const data=await probes(p,n,t,skin,signal)
  if(skin){
    const values=curvature(p,n,t)
    for(let i=0;i<values.length;i++)data[2*i]=Math.round(values[i]*255)
  }
  return validate(data,files[skin?skinKey:aoKey])
}

// Reuse the local baker on a reconstructed welded surface. The catalog
// digests verify that both diagonal conventions still match the editor.
export async function bakeProfileMaps(surface,signal){
  const mesh=shadingMesh(surface)
  const ao=await bake(mesh,false,signal)
  const skin=await bake(mesh,true,signal)
  return new Map([[aoKey,ao],[skinKey,skin]])
}

export async function convertMaps({body,outputs,signal,progress=()=>{}}){
  function step(message){
    signal?.throwIfAborted()
    progress(message)
    signal?.throwIfAborted()
  }
  step('Checking body geometry for skin shading')
  const targets=new Set()
  for(const key of recipe.outputs){
    const path=outputs?.[key]
    if(!path||!isAbsolute(path)||targets.has(resolve(path))||
      await lstat(path).catch(e=>{if(e.code!=='ENOENT')throw e}))
      throw Error('Expected a new, distinct absolute path for '+key)
    targets.add(resolve(path))
  }
  const mesh=bodyMesh(body)
  const status=await checkMaps({signal})
  if(!status.available)throw Error(status.reason)
  const created=[]
  try{
    step('Baking ambient occlusion and cavities')
    const ao=await bake(mesh,false,signal)
    step('Baking skin thickness and curvature')
    const skin=await bake(mesh,true,signal)
    step('Writing verified skin shading maps')
    for(const [key,data] of [[aoKey,ao],[skinKey,skin]]){
      const path=outputs[key]
      await mkdir(dirname(path),{mode:0o700,recursive:true})
      const file=await open(path,'wx',0o600)
      created.push(path)
      try{await file.writeFile(data,{signal})}
      finally{await file.close()}
    }
    signal?.throwIfAborted()
  }catch(error){
    await Promise.all(created.map(path=>unlink(path)))
    throw error
  }
}
