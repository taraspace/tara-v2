import {Vector3} from 'three'
import {smooth} from '../math/mesh.js'
import {linearPng} from '../platform/linear-png.js'
import {buildShell,shellSettings} from './fitted-shell.js'
import {growPattern,releaseDamageChart} from './knit-damage.js'
import {stockingDetail} from './stocking-pack.js'

// Keep the yarn directions in the existing stocking chart, in metres.
// Three tiles with nine diamonds each close exactly over the .36 m seam.
let net,density
function diamondMap(){
  if(net)return net
  const size=360,pixels=new Uint8Array(size*size)
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const u=(x+.5)*9/size,v=(y+.5)*7/size
    const a=Math.abs(u+v-Math.round(u+v)),b=Math.abs(u-v-Math.round(u-v))
    const knot=1-smooth(.05,.12,Math.max(a,b))
    const thread=1-smooth(.037,.072,Math.min(a,b)-knot*.025)
    pixels[y*size+x]=Math.round(64+191*thread)
  }
  net='data:image/png;base64,'+btoa(String.fromCharCode(...linearPng(pixels,size,size)))
  return net
}

// The same number of loops spreads farther apart above the knee. V is
// vertical distance in the neutral pattern so the density travels with it.
// Return to full coverage at both tile edges, including under the instep.
function legDensity(){
  if(density)return density
  const rows=256,pixels=new Uint8Array(rows)
  for(let y=0;y<rows;y++){
    const height=1-(y+.5)/rows
    const spread=smooth(.405,.585,height)*(1-smooth(.71,.81,height))
    pixels[y]=Math.round(255-33*spread)
  }
  density='data:image/png;base64,'+btoa(String.fromCharCode(...linearPng(pixels,1,rows)))
  return density
}

// Locate the front of the leg in the same rest chart used by the Tear tool.
// Only the design is constant. The editable anchors belong to this wearer.
function legPoint(shell,side,u,v){
  const {geometry,keys,attrs:{uv},restFaces,baseVertex,ref}=shell
  let face,best=.015**2
  for(const {start,count,materialIndex} of geometry.groups){
    if(keys[materialIndex]!=='leg')continue
    for(let i=start;i<start+count;i+=3){
      const a=restFaces[i],b=restFaces[i+1],c=restFaces[i+2]
      if((side==='l')!==(ref[3*baseVertex[a]]>0))continue
      const dy=(uv[2*a+1]+uv[2*b+1]+uv[2*c+1])/3-v
      if(dy*dy>=best)continue
      const dx=(uv[2*a]+uv[2*b]+uv[2*c])/3-u
      const d=dx*dx+dy*dy
      if(d<best){best=d;face=i}
    }
  }
  if(face===undefined)return
  const center=new Vector3(),point=new Vector3()
  for(let i=face;i<face+3;i++)center.add(point.fromArray(ref,3*baseVertex[restFaces[i]]))
  return center.multiplyScalar(1/3)
}

function placeRuns(body,settings){
  const shell=buildShell(body,null,settings),marks=[]
  try{
    for(const [side,u,v,width,length,hole,angle,run] of [
      ['r',-.012,.654,.085,.085,2,.05,4],
      ['r',.018,.573,.138,.086,5,-.34,1],
      ['r',.008,.508,.161,.132,6,-.02,5],
      ['r',.037,.278,.036,.052,4,.42,1],
      ['l',.022,.657,.126,.085,5,.32,4],
      ['l',.026,.59,.143,.101,6,.12,3],
      ['l',-.018,.214,.106,.135,5,-.07,0],
      ['l',.126,.356,.148,.1,6,.4,1]
    ]){
      const center=legPoint(shell,side,u,v)
      if(!center)continue
      const [mark]=growPattern(shell,[],{center,side,region:'leg'})
      if(!mark)continue
      const tangent=new Vector3().fromArray(mark.tangent)
      tangent.applyAxisAngle(new Vector3().fromArray(mark.normal),angle)
      Object.assign(mark.pattern,{hole,run,stretch:1.06})
      marks.push({...mark,id:marks.length+1,width,length,tangent:tangent.toArray()})
    }
    return marks
  }finally{
    releaseDamageChart(shell)
    shell.geometry.dispose()
  }
}

// Only the neutral chart determines these anchors. Keep its most recent cut
// per body, and give every editable pair its own marks, vectors and patterns.
const placements=new WeakMap()
function addRuns(item,body){
  if(!stockingDetail||!body?.anchor||!body.triangles)return
  const settings=shellSettings(item),key=JSON.stringify(settings)
  let saved=placements.get(body)
  if(saved?.key!==key||saved.anchor!==body.anchor||saved.triangles!==body.triangles){
    saved={key,anchor:body.anchor,triangles:body.triangles,marks:placeRuns(body,settings)}
    placements.set(body,saved)
  }
  if(saved.marks.length)item.damageBake={version:1,chart:1,generator:2,marks:structuredClone(saved.marks)}
}

// Only tune the fitted shell included in the looks. Leave loose hosiery presets untouched.
export function dyeNightTights(item,ids,body){
  const heavy=ids.includes('knitCrew')||ids.includes('knitTuck')
  const netted=ids.includes('cutoff'),runs=ids.includes('slipDress')
  const light=ids.includes('tourTee')||runs
  for(const [key,region] of Object.entries(item.regions)){
    if(region.material.shader!=='hosiery')continue
    const foot=key==='heel'||key==='toe'
    Object.assign(region.material,{
      color:netted?'#0d0808':heavy?'#100b0a':'#170f0d',roughness:.84,specularStrength:heavy?.034:.052,
      pearlStrength:heavy?.022:.03,pearlGlintStrength:.18,rimTransmission:.036,
      opacity:foot?.99:netted?.994:heavy?1:light?.9:.917,
      frostBodyCoverage:netted?.987:heavy?1:light?.9:.926,
      frostFootCoverage:.985,thinningStretch:44
    })
    if(netted&&!foot)Object.assign(region.material,{mapScale:3/.36,opacityMap:diamondMap()})
    if(!netted&&!foot)Object.assign(region.material,{mapScale:1,opacityMap:legDensity()})
  }
  if(runs)addRuns(item,body)
}
