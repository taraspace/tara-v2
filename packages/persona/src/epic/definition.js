import {hasPackageFile} from '../platform/pack-reader.js'
import {readAthletic} from './package-reader.js'
import {poseDelta,surfacePreview} from './surface-preview.js'
import {normals,smooth} from '../math/mesh.js'
import {readBodyState} from '../state/binary.js'

// This key belongs to Body Blend alone. Never register it as a character.
export const athleticKey='body:athletic'

export async function loadAthleticBody(body){
  if(import.meta.env?.HUMANOIT_PROFILE_ONLY){
    return body.athletic??null
  }
  if(body.definitionField||!hasPackageFile('BodySources/Athletic.body'))return null
  try{
    const bytes=await readAthletic()
    prepareDefinition(body,bytes)
    return bytes
  }catch(error){
    console.warn(error.message)
    return null
  }
}

// Store only a signed distance per vertex. Matching topology lets each body
// keep its own tangents, proportions and joints while taking local relief.
const fields=new WeakMap()
const bell=(x,width)=>Math.exp(-((x/width)**2))
// A fitted residual only contains what the original solver left out.
// On a different build a crease can otherwise sit on a flat abdomen.
// Supply the broad paired rectus volumes in template metres, with shallow
// separations and a gradual transition into the obliques and lower belly.
function abdominalForm(x,y){
  const t=y-.004*Math.sin((x-.028)*40)
  const mid=smooth(.945,1.016,y)*smooth(1.205,1.165,y)
  const width=.039+.01*smooth(1.02,1.155,y)
  const center=bell(x,.014)
  const pairs=bell(x-width,.036)*(1-.72*center)
  const rows=5.1*bell(t-.993,.037)+6.5*bell(t-1.055,.024)+
    7.2*bell(t-1.108,.022)+5.1*bell(t-1.161,.024)
  const flank=x-.083-.24*(y-1.05)
  const edge=2.6*bell(flank-.025,.023)-2.8*bell(flank,.015)
  return .001*(pairs*rows+mid*(edge-2.55*center))
}
function extract(body,{positions,v,scale,delta}){
  const {offsets,neighbors}=body.topology
  const normal=normals(positions,body.triangles)
  const depth=new Float32Array(body.vertexCount)
  const active=[]
  const {anchor:a,regions:r}=body
  for(let i=0;i<depth.length;i++){
    const k=3*i,x=Math.abs(a[k]),y=a[k+1]
    if(y<.12||y>1.46||x>.49)continue
    depth[i]=(normal[k]*v[k]+normal[k+1]*v[k+1]+normal[k+2]*v[k+2])*scale*delta*.01
    active.push(i)
  }
  // Remove broad differences in body volume and sub-edge scan noise.
  // Diffuse over connected vertices so opposite limbs never bleed together.
  let low=depth.slice(),scratch=depth.slice()
  for(let pass=0;pass<22;pass++){
    for(const i of active){
      let sum=0
      const end=offsets[i+1],count=end-offsets[i]
      for(let j=offsets[i];j<end;j++)sum+=low[neighbors[j]]
      if(count)scratch[i]=.5*(low[i]+sum/count)
    }
    if(pass===0)depth.set(scratch)
    const temp=low;low=scratch;scratch=temp
  }
  for(const i of active){
    const k=3*i,x=Math.abs(a[k]),y=a[k+1],z=a[k+2]
    const core=smooth(.87,.98,y)*smooth(1.206,1.14,y)*smooth(.015,.068,z)*smooth(.17,.112,x)
    const limbs=Math.min(1,r.bicep[i]+r.forearm[i]+r.thigh[i]+r.calf[i]+.5*r.shoulders[i])
    const mask=limbs*smooth(.14,.24,y)*smooth(.46,.36,x)*smooth(1.45,1.36,y)
    const relief=depth[i]-low[i]
    const transfer=.004*Math.tanh(2.2*relief/.004)
    depth[i]=core*(abdominalForm(x,y)+.58*transfer)+mask*transfer
  }
  return depth
}
export function prepareDefinition(body,bytes){
  const field=extract(body,readBodyState(bytes))
  fields.set(body.anchor,field)
  return field
}
export function applyDefinition(body,p,{muscleDefinition:amount}){
  if(!amount)return
  const field=body.definitionField??fields.get(body.anchor)
  if(!field)throw Error('This project requires the local Athletic body data.')
  const direction=normals(p,body.triangles)
  for(let i=0;i<field.length;i++){
    if(!field[i])continue
    const d=field[i]*amount*.01,k=3*i
    p[k]+=d*direction[k]
    p[k+1]+=d*direction[k+1]
    p[k+2]+=d*direction[k+2]
  }
  return direction
}

// During a drag the pose and the fitted body are fixed. Skin the change in
// relief once, excluding joint translations, then scale it from the original
// displayed surface so reversing the slider never accumulates distortion.
export function definitionPreview(body,model,displayed,start=0){
  const field=body.definitionField??fields.get(body.anchor)
  if(!field)throw Error('This project requires the local Athletic body data.')
  const n=model.rest.definitionNormals??model.rest.normals
  const delta=new Float32Array(displayed.length)
  for(let i=0;i<field.length;i++){
    if(!field[i])continue
    const k=i*3,d=field[i]*.01
    delta[k]=d*n[k];delta[k+1]=d*n[k+1];delta[k+2]=d*n[k+2]
  }
  poseDelta(model,delta)
  const preview=surfacePreview(body,displayed,delta)
  return (amount=0)=>preview(amount-start)
}
