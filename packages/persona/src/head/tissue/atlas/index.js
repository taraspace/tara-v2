import {directLibrary} from '../../../platform/library-cache.js'
import {featureBytes} from '../../../platform/features.js'
// Orbital and upper facial anatomy from BodyParts3D 4.0. See public/licenses/BodyParts3D.txt for provenance.
// Patient left, superior, anterior. Units are millimetres in the scleral midpoint frame.
import {inflateSync} from 'fflate'
import tables from '../../../epic/tables.js'

// Eyes are fitted sphere centres. Remaining landmarks were estimated from sections of
// the source meshes and serve as registration hints, not clinical observations.
export const skullLandmarks={
  leftEye:[29.814,-.007,.025],rightEye:[-29.814,.007,-.025],
  nasion:[0,14.1,22],glabella:[0,31.9,25.3],
  leftOrbitalSuperior:[29.81,24.26,16.3],rightOrbitalSuperior:[-29.81,24.26,16.33],
  leftOrbitalLateral:[50.49,0,-2.27],rightOrbitalLateral:[-50.42,0,-2.19],
  leftOrbitalInferior:[29.81,-19.83,8.64],rightOrbitalInferior:[-29.81,-19.54,7.45],
  leftZygion:[63.9,-18.03,-26.56],rightZygion:[-63.92,-17.58,-26.23],
  leftInfraorbital:[29.81,-23.69,10.05],rightInfraorbital:[-29.81,-24.04,9.92]
}

let atlas,pending
export function prepareAtlas(){
  if(!directLibrary||atlas)return Promise.resolve()
  return pending??=featureBytes('anatomy').then(bytes=>{
    const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes)
    JSON.parse(text)
    atlas=text
  }).finally(()=>{pending=null})
}
export function skullAtlas(){
  const data=directLibrary?atlas:tables['Addons/anatomy/atlas.json']
  if(!data)throw Error('Tissue simulation needs the Facial anatomy package. See Settings → Packages.')
  const packed=JSON.parse(data)
  const bones={}
  for(const [name,[count,encoded]] of Object.entries(packed)){
    const bytes=inflateSync(Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)))
    const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
    const positions=new Float32Array(3*count),triangles=new Uint32Array(bytes.length/2-3*count)
    for(let j=0;j<positions.length;j++)positions[j]=view.getInt16(2*j,true)/256
    for(let j=0;j<triangles.length;j++)triangles[j]=view.getUint16(6*count+2*j,true)
    bones[name]={positions,triangles}
  }
  return bones
}
