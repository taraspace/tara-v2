// UHP1 reference playback. This file is also exported as plain ES module
// source with the trusted shader strings appended by the bake worker.
// Keep it independent of the editor, authoring groom and simulation.
import * as T from 'three'

const N=24,views=66,blocks=6,laneBit=1048576,supportBytes=81*97*4
function check(ok,part='data'){
  if(!ok)throw Error('Invalid portrait '+part+'.')
}
const integer=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max
const vector=(v,n,lo,hi)=>Array.isArray(v)&&v.length===n&&v.every(x=>Number.isFinite(x)&&x>=lo&&x<=hi)
const formats={u8:Uint8Array,i16:Int16Array,u16:Uint16Array,u32:Uint32Array,f32:Float32Array}

// Never import code, textures, file names or shader strings from this packet.
// Validate dimensions and all GPU indices before allocating any GPU resources.
export function readPortrait(input,manifest){
  check(input instanceof Uint8Array&&input.length>=12&&input.length<=64*1024*1024,'size')
  // Buffer.slice in Node retains the original, possibly unaligned, offset.
  const bytes=input.byteOffset%4?Uint8Array.from(input):input
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.length)
  const length=view.getUint32(4,true),start=(8+length+3)&~3
  check(view.getUint32(0,true)===0x31504855&&length>0&&length<=65536&&start<bytes.length,'header')
  const m=JSON.parse(new TextDecoder().decode(bytes.subarray(8,8+length)))
  const {pose:p,fibers:n,cards:c,vertices:v,triangles:t,size,levels,layout}=m
  const clip=manifest?.motion,desc=manifest?.portrait
  check(m.version===1&&desc?.format==='UHP1'&&desc.bytes===bytes.length&&p&&layout&&clip,'version')
  check(clip.loop===p.loop&&typeof p.loop==='boolean'&&p.clipName===clip.name&&typeof clip.name==='string'&&
    p.keys===clip.frames-Number(p.loop)&&integer(p.keys,2,30001)&&p.fps===clip.fps&&
    Number.isFinite(p.fps)&&p.fps>0&&p.fps<=1000&&Number.isFinite(clip.duration)&&
    Math.abs((clip.frames-1)/p.fps-clip.duration)<1e-5,'clip')
  const locks=p.locks,stations=N*locks
  check(desc.keys===p.keys&&desc.locks===locks&&desc.stations===N&&desc.fixedStations===p.fixed&&
    desc.movingStations===p.stride&&desc.garmentSupport===m.support&&desc.views===views&&desc.cards===c&&
    manifest.source?.fibers===n&&manifest.source?.locks===locks,'manifest')
  check(integer(n,1,20000)&&integer(locks,1,4096)&&p.stations===N&&
    integer(c,1,8192)&&integer(v,4,250000)&&integer(t,2,500000)&&
    [128,256,512,1024,2048].includes(size)&&integer(levels,1,5)&&
    (m.drawCapacity===undefined||integer(m.drawCapacity,0,2*n*blocks))&&
    typeof m.support==='boolean'&&typeof m.scalp==='boolean','dimensions')
  check(integer(p.fixed,0,stations)&&p.stride===stations-p.fixed&&p.samples===p.fixed+p.stride*p.keys&&
    p.width===Math.min(4096,2*p.samples)&&p.height===Math.ceil(p.samples/2048)&&p.height<=4096&&
    vector(p.origin,3,-10,10)&&vector(p.step,3,0,.01)&&vector(m.scale,3,0,.01),'pose')
  check(vector(m.tint,3,0,1)&&vector(m.accent,3,0,1)&&vector(m.finish,4,0,10)&&
    Number.isFinite(m.coverage)&&m.coverage>=0&&m.coverage<=1.5,'material')
  if(m.rootSpan!==undefined||m.rootDye!==undefined)
    check(vector(m.rootDye,3,0,1)&&vector(m.rootSpan,2,0,.12)&&m.rootSpan[1]>=.001&&m.rootSpan[1]<=.08,'root dye')
  if(m.packedDye!==undefined)check(m.packedDye===true&&m.rootSpan,'packed dye')
  if(m.packedWidths!==undefined)check(m.packedWidths===true,'packed widths')
  const a=Object.create(null)
  let next=0
  function read(name,type,count){
    const r=layout[name],Type=formats[type]
    check(r&&r.type===type&&r.count===count&&r.offset===next&&
      start+next+Type.BYTES_PER_ELEMENT*count<=bytes.length,name)
    const data=a[name]=new Type(bytes.buffer,bytes.byteOffset+start+next,count)
    if(type==='f32')check(data.every(Number.isFinite),name)
    next=(next+data.byteLength+3)&~3
    return data
  }
  read('poseData','u16',4*p.width*p.height)
  read('poseIndex','u32',stations)
  let pin=0,moving=p.fixed
  for(const entry of a.poseIndex)check(entry===((entry&1)?2*(moving++)+1:2*pin++),'station lookup')
  check(pin===p.fixed&&moving===stations,'station count')
  for(let i=0;i<p.samples*8;i+=8){
    const d=a.poseData,x=d[i+4]-32767.5,y=d[i+5]-32767.5,z=d[i+6]-32767.5,w=d[i+7]-32767.5
    check(d[i+3]>=256&&Math.abs((x*x+y*y+z*z+w*w)/32767.5**2-1)<.0001,'rotation')
  }
  read('cardLock','u16',v)
  read('position','f32',3*v)
  read('uv','f32',2*v)
  read('path','f32',4*v)
  read('strip','f32',3*v)
  read('direction','i16',3*v)
  read('width','i16',3*v)
  const dye=read('dye',m.packedDye?'f32':'u8',v)
  if(m.packedDye)check(dye.every(x=>integer(x,-16777216,-1)),'card dye')
  read('indices','u32',3*t)
  read('ranges','u32',c+1)
  read('orders','u16',views*c)
  check(a.indices.every(id=>id<v)&&a.cardLock.every(id=>id<locks),'geometry')
  for(let i=3;i<a.path.length;i+=4)check(integer(a.path[i],0,N-1),'rail')
  check(a.ranges[0]===0&&a.ranges[c]===3*t&&a.ranges.every((x,i)=>x%3===0&&(!i||x>a.ranges[i-1])),'strip ranges')
  const seen=new Uint8Array(c)
  for(let i=0;i<a.orders.length;i++){
    const id=a.orders[i],stamp=1+Math.floor(i/c)
    check(id<c&&seen[id]!==stamp,'draw order')
    seen[id]=stamp
  }
  read('visibility','u8',4*stations)
  read('sheen','u8',4*stations)
  read('detail','u16',Math.ceil(n/8)*8*N*4)
  read('info','f32',Math.ceil(n/256)*256*4)
  const counts=new Uint32Array(locks)
  for(let i=0;i<n;i++){
    const binding=a.info[4*i],id=Math.floor(binding)
    check(integer(id,0,locks-1)&&(m.packedWidths||binding===id),'fiber binding')
    if(binding!==id)check(integer((binding-id)*256,50,180),'fiber width')
    const weight=a.info[4*i+2]
    check(m.packedDye?integer(weight,-16777216,-1):weight>=0&&weight<=1,'fiber dye')
    counts[id]++
  }
  read('flags','u8',n*blocks)
  read('cells','u8',8*4*4*2*3)
  const words=Math.ceil(n*blocks/32)
  read('masks','u32',views*words)
  check(a.flags.every(f=>f===0||f===3||f===7)&&a.cells.every(j=>j<views),'sections')
  if((n*blocks)%32)for(let i=1;i<=views;i++)
    check((a.masks[i*words-1]>>>(n*blocks%32))===0,'mask padding')
  if(m.support)read('support','u8',p.keys*supportBytes)
  if(m.scalp)read('scalp','u8',160*96)
  for(let i=0;i<levels;i++){
    const width=size>>i
    read('coverage'+i,'u8',4*width*width)
    read('flow'+i,'u8',4*width*width)
  }
  if(m.packedDye||m.rootSpan?.[0]){
    const arc=read('arcLengths','f32',stations)
    check(arc.every((x,i)=>i%N===0?x===0:x>=arc[i-1]),'root distances')
  }
  check(start+next===bytes.length&&Object.keys(layout).length===Object.keys(a).length,'layout')
  return {m,a,counts}
}

function texture(data,w,h,format=T.RGBAFormat,type=T.UnsignedByteType){
  const t=new T.DataTexture(data,w,h,format,type)
  t.needsUpdate=true
  return t
}
function atlas(a,m,key){
  const tex=texture(a[key+0],m.size,m.size)
  tex.magFilter=T.LinearFilter
  tex.minFilter=T.LinearMipmapLinearFilter
  tex.anisotropy=4
  tex.mipmaps=Array.from({length:m.levels},(_,i)=>({width:m.size>>i,height:m.size>>i,data:a[key+i]}))
  return tex
}

// Upload all the clip's contact keys together. A long clip can need more
// than 256 keys, so stack several 81 x 97 sheets vertically in each layer.
function supportTexture(data,keys){
  const rows=Math.ceil(keys/256),depth=Math.ceil(keys/rows)
  if(data&&data.length<rows*depth*supportBytes){
    const padded=new Uint8Array(rows*depth*supportBytes)
    padded.set(data)
    data=padded
  }
  const tex=data?new T.DataArrayTexture(data,81,97*rows,depth):new T.DataArrayTexture(new Uint8Array(4),1,1,1)
  tex.needsUpdate=true
  return tex
}
// Immutable resources are shared by every character with this cut and clip.
// No texture is regenerated when just the playhead advances.
function maps(m,a){
  const p=m.pose
  const skin=texture(a.scalp||new Uint8Array(1),m.scalp?160:1,m.scalp?96:1,T.RedFormat)
  skin.wrapS=T.RepeatWrapping
  skin.minFilter=skin.magFilter=T.LinearFilter
  return {
    skinRadius:skin,
    supportAtlas:supportTexture(a.support,p.keys),
    poseIndex:texture(a.poseIndex,N,p.locks,T.RedIntegerFormat,T.UnsignedIntType),
    poseData:texture(a.poseData,p.width,p.height,T.RGBAIntegerFormat,T.UnsignedShortType),
    visibilityMap:texture(a.visibility,N,p.locks),
    sheenMap:texture(a.sheen,N,p.locks),
    arcMap:a.arcLengths?texture(a.arcLengths,N,p.locks,T.RedFormat,T.FloatType):texture(new Uint8Array(4),1,1),
    detailPath:texture(a.detail,8*N,Math.ceil(m.fibers/8),T.RGBAIntegerFormat,T.UnsignedShortType),
    fiberInfo:texture(a.info,256,Math.ceil(m.fibers/256),T.RGBAFormat,T.FloatType),
    coverageMap:atlas(a,m,'coverage'),
    flowMap:atlas(a,m,'flow')
  }
}

function cardGeometry(a){
  const g=new T.BufferGeometry()
  for(const [name,data,n,normalize] of [
    ['position',a.position,3],['uv',a.uv,2],['path',a.path,4],['lockId',a.cardLock,1],
    ['rail',a.width,3,true],['strip',a.strip,3],['dyeWeight',a.dye,1,a.dye instanceof Uint8Array],['bakedTangent',a.direction,3,true]
  ])g.setAttribute(name,new T.BufferAttribute(data,n,!!normalize))
  g.setIndex(new T.BufferAttribute(a.indices.slice(),1).setUsage(T.DynamicDrawUsage))
  return g
}
function detailGeometry(){
  const g=new T.InstancedBufferGeometry()
  g.setAttribute('position',new T.BufferAttribute(new Float32Array(30),3))
  g.setIndex([0,1,2,1,3,2,2,3,4,3,5,4,4,5,6,5,7,6,6,7,8,7,9,8])
  g.instanceCount=0
  return g
}

// Only view-cell transitions change the union of exposed four-span blocks.
// The clip can run at a fixed camera without copying or sorting a single path.
function selection(m,a,counts,card,detail){
  const count=m.fibers*blocks,words=Math.ceil(count/32)
  const ids=new Int16Array(3),weights=new Float32Array(3),influence=new Float32Array(8)
  const bins=new Int16Array(3).fill(-2)
  const mass=new Float32Array(counts.length*blocks),hist=new Uint32Array(mass.length*8)
  const represented=texture(mass,blocks,counts.length,T.RedFormat,T.FloatType)
  const rows=Math.max(1,Math.ceil((m.drawCapacity??2*count)/512))
  const instances=new Float32Array(rows*512)
  const drawList=texture(instances,512,rows,T.RedFormat,T.FloatType)
  let order=-1
  function reorder(view){
    if(view===order)return
    order=view
    let offset=0
    const index=card.index.array
    for(let i=0;i<m.cards;i++){
      const s=a.orders[view*m.cards+i],begin=a.ranges[s],end=a.ranges[s+1]
      index.set(a.indices.subarray(begin,end),offset)
      offset+=end-begin
    }
    card.index.needsUpdate=true
  }
  function union(){
    let n=0
    hist.fill(0)
    for(let k=0;k<words;k++){
      const x=bins[0]<0?0:a.masks[bins[0]*words+k]
      const y=bins[1]<0?0:a.masks[bins[1]*words+k]
      const z=bins[2]<0?0:a.masks[bins[2]*words+k]
      for(let b=x|y|z;b;b&=b-1){
        const bit=b&-b,id=k*32+31-Math.clz32(bit),fiber=Math.floor(id/blocks)
        const mask=(x&bit?1:0)|(y&bit?2:0)|(z&bit?4:0)
        const code=id*8+mask,flags=a.flags[id]
        if(flags===7||flags===3&&m.support){
          instances[n++]=code+flags*laneBit
          instances[n++]=code+(flags+1)*laneBit
        }else instances[n++]=code
        hist[8*(Math.floor(a.info[4*fiber])*blocks+id%blocks)+mask]++
      }
    }
    check(n<=instances.length,'draw capacity')
    detail.instanceCount=n
    drawList.needsUpdate=true
  }
  function select(x,y,z){
    const d=Math.abs(x)+Math.abs(y)+Math.abs(z)
    if(!Number.isFinite(d)||d<1e-10)return
    const oct=(x<0?1:0)|(y<0?2:0)|(z<0?4:0)
    const u=4*Math.abs(x)/d,v=4*Math.abs(y)/d
    let i=Math.floor(u),j=Math.floor(v)
    if(i+j>=4){if(i)i--;else j--}
    const f=u-i,g=v-j,h=f+g>1&&i+j<3
    const cell=(((oct*4+i)*4+j)*2+Number(h))*3
    weights[0]=h?f+g-1:Math.max(0,1-f-g)
    weights[1]=h?1-g:f
    weights[2]=h?1-f:g
    const peak=Math.max(...weights)
    let changed=false,primary=0
    for(let k=0;k<3;k++){
      ids[k]=a.cells[cell+k]
      if(weights[k]===peak)primary=ids[k]
      weights[k]=T.MathUtils.smoothstep(weights[k]/peak,.23,.75)
      const bin=weights[k]?ids[k]:-1
      if(bins[k]!==bin){bins[k]=bin;changed=true}
    }
    reorder(primary)
    if(changed)union()
    else if(influence[1]===weights[0]&&influence[2]===weights[1]&&influence[4]===weights[2])return
    for(let k=1;k<8;k++)
      influence[k]=Math.max(k&1?weights[0]:0,k&2?weights[1]:0,k&4?weights[2]:0)
    for(let k=0;k<mass.length;k++){
      let sum=0
      for(let j=1;j<8;j++)sum+=influence[j]*hist[8*k+j]
      mass[k]=sum/(counts[Math.floor(k/blocks)]||1)
    }
    represented.needsUpdate=true
  }
  return {select,represented,drawList,influence}
}

function instance(m,a,shared,counts,programs){
  const root=new T.Group(),p=m.pose
  root.name='Portrait hair'
  const card=cardGeometry(a),detail=detailGeometry(),view=selection(m,a,counts,card,detail)
  const rows=Math.ceil(p.keys/256)
  const uniforms={}
  const {represented,drawList,influence}=view
  for(const [name,value] of Object.entries({...shared,represented,drawList,influence,
    poseKey:0,poseKeys:p.keys,poseStride:p.stride,poseLoop:p.loop,
    poseOrigin:new T.Vector3(...p.origin),poseStep:new T.Vector3(...p.step),
    pathScale:new T.Vector3(...m.scale),skinOrigin:new T.Vector3(0,1.61,.01),
    checkScalp:m.scalp,checkBody:false,checkSupport:m.support,
    supportTiles:new T.Vector4(0,0,0,0),supportMix:0,
    power:1,density:m.coverage,opticalScale:.39,viewportHeight:1,
    detailStride:1,curveDetail:1,showLocks:false,
    tint:new T.Color(...m.tint),accent:new T.Color(...m.accent),
    rootDye:new T.Color(...(m.rootDye??m.tint)),rootSpan:new T.Vector2(...(m.rootSpan??[-1,0])),
    sun:new T.Vector3(-2.45,3.2,3.25).normalize(),finish:new T.Vector4(...m.finish)
  }))uniforms[name]={value}
  function layer(geometry,name,vertexShader,fragmentShader,renderOrder,transparent){
    const material=new T.ShaderMaterial({name,uniforms,vertexShader,fragmentShader,
      defines:{SECTIONS:1,GAME_POSE:1},side:T.DoubleSide,transparent,
      depthWrite:!transparent,forceSinglePass:true})
    const mesh=new T.Mesh(geometry,material)
    mesh.name=name
    mesh.position.set(0,-1.61,-.01)
    mesh.frustumCulled=false
    mesh.renderOrder=renderOrder
    root.add(mesh)
    return mesh
  }
  const core=layer(card,'Portrait coverage',programs.cardVertex,programs.cardFragment,2,false)
  core.material.defines.SOLID=1
  core.castShadow=true
  core.customDepthMaterial=new T.ShaderMaterial({uniforms,defines:{GAME_POSE:1},side:T.DoubleSide,
    vertexShader:programs.shadowVertex,fragmentShader:programs.shadowFragment})
  const fringe=layer(card,'Portrait fringe',programs.cardVertex,programs.cardFragment,3,true)
  const fine=layer(detail,'Portrait fine hairs',programs.detailVertex,programs.detailFragment,4,true)
  const viewport=new T.Vector4(),matrix=new T.Matrix4()
  core.onBeforeRender=(renderer,scene,camera)=>{
    const e=matrix.multiplyMatrices(camera.matrixWorldInverse,root.matrixWorld).elements
    view.select(e[2],e[6],e[10])
    uniforms.viewportHeight.value=renderer.getCurrentViewport(viewport).w
    card.setDrawRange(0,m.coverage*.39>=.45?card.index.count:0)
  }
  core.onAfterRender=()=>card.setDrawRange(0,card.index.count)
  function setTime(seconds){
    let key=seconds*p.fps
    if(!Number.isFinite(seconds)||!Number.isFinite(key))throw Error('Invalid hair playback time.')
    if(p.loop)key=((key%p.keys)+p.keys)%p.keys
    else key=Math.min(p.keys-1,Math.max(0,key))
    uniforms.poseKey.value=key
    if(m.support){
      const i=Math.floor(key),j=p.loop?(i+1)%p.keys:Math.min(i+1,p.keys-1)
      uniforms.supportTiles.value.set(i%rows*97,Math.floor(i/rows),j%rows*97,Math.floor(j/rows))
      uniforms.supportMix.value=key-i
    }
  }
  function setLight(direction,power=1){
    check(Number.isFinite(direction.x+direction.y+direction.z)&&direction.lengthSq()>0&&Number.isFinite(power)&&power>=0,'light')
    uniforms.sun.value.copy(direction).normalize()
    uniforms.power.value=power
  }
  function dispose(){
    root.removeFromParent()
    for(const node of [core,fringe,fine])node.material.dispose()
    core.customDepthMaterial.dispose()
    represented.dispose();drawList.dispose()
    card.dispose();detail.dispose();root.clear()
  }
  return {root,setTime,setLight,dispose}
}

export function createPortraitLoader(programs){
  return async function loadPortrait(bytes,manifest){
    const {m,a,counts}=readPortrait(bytes,manifest)
    const shared=maps(m,a)
    let disposed=false
    return {
      create(){
        if(disposed)throw Error('Portrait resources have already been disposed.')
        return instance(m,a,shared,counts,programs)
      },
      dispose(){
        if(disposed)return
        disposed=true
        for(const t of Object.values(shared))t.dispose()
      }
    }
  }
}
