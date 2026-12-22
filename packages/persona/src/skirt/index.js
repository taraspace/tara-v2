import * as T from 'three'
import { normals } from '../math/mesh.js'
import { TAU, basis, makeFit, smooth } from './fit.js'

// A single knife pleat unrolled. The horizontal coordinate passes the next
// pleat, curls around the pressed edge, then folds back under the face.
const fold=[
  [0,.052,.39],[.028,.022,.36],[.108,.055,.41],[.19,.119,.45],[.248,.191,.52],
  [.291,.292,.71],[.383,.407,.89],[.547,.544,.976],[.737,.677,1],
  [.918,.784,1.031],[1.078,.878,1.038],[1.176,.949,1.034],
  [1.206,.965,1.061],[1.228,.957,1.106],[1.243,.91,1.036],
  [1.244,.846,.82],[1.227,.742,.62],[1.159,.51,.53],[1.058,.269,.43],
  [1.009,.144,.401]
]
const pleats=18,width=pleats*fold.length+1
const {sin,cos,min,max}=Math
const defaults={color:new T.Color('#343441'),trim:new T.Color('#a6a3aa')}
const clay=new T.Color('#b3aba4'), wire=new T.Color('#7e7b8a')

// Tangent-space cotton twill with a small diagonal float in every fourth
// pick. The texture is local, mipmapped, and survives a normal glTF export.
function twill(){
  const size=256,bytes=new Uint8Array(4*size*size),grain=new Uint8Array(bytes.length)
  let seed=1337
  const fuzz=()=>((seed=Math.imul(seed,1664525)+1013904223|0)>>>0)/4294967296-.5
  const shade=Float32Array.from({length:size/4},fuzz)
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const k=(x+size*y)*4
    const float=((x>>2)+(y>>2))%4<2
    const warp=x*TAU/4+.25*sin(y*TAU/16),weft=y*TAU/4+.25*cos(x*TAU/16)
    const a=sin(warp)*(float?.51:.18)+.12*fuzz()
    const b=cos(weft)*(float?.18:.51)+.12*fuzz()
    bytes[k]=128+116*a;bytes[k+1]=128+116*b
    bytes[k+2]=128+127*Math.sqrt(1-a*a-b*b)
    bytes[k+3]=255
    // Thread dye is coherent along each yarn. Random per-fibre brightness
    // gives the pressed lips and the tape the same woven surface.
    const yarn=float?shade[x>>2]:shade[y>>2]
    const light=float?cos(warp):sin(weft)
    const fiber=min(255,235+10*light+8*yarn+22*fuzz()+(float?6:-6))
    grain[k]=grain[k+1]=grain[k+2]=fiber
    grain[k+3]=255
  }
  const normalMap=new T.DataTexture(bytes,size,size)
  const map=new T.DataTexture(grain,size,size)
  normalMap.name='Twill weave'
  map.name='Spun thread'
  map.colorSpace=T.SRGBColorSpace
  for(const tex of [map,normalMap]){
    tex.wrapS=tex.wrapT=T.RepeatWrapping
    tex.minFilter=T.LinearMipmapLinearFilter
    tex.magFilter=T.LinearFilter
    tex.anisotropy=4
    tex.generateMipmaps=true
    tex.needsUpdate=true
  }
  return {map,normalMap}
}

// Rows in metres from the waist, then fractional body panels, then metres
// from the hem. Close pairs at each edge roll the narrow contrasting bands.
function pattern(){
  const rows=[]
  const mm=(s,h=0,value=1,stripe=0)=>rows.push({s:s*.001,h:h*.001,value,stripe})
  mm(0,.1,.68);mm(.8,1.4,.97);mm(2.4,1.7,1.13);mm(3.1,1.37,.87)
  mm(4.7,1.22,.9);mm(5.3,1.03,.74);mm(6.2,1.31,1.19)
  mm(9,1.52,1.01);mm(23,1.66,.94);mm(35,1.56,.91)
  mm(38,1.19,.8);mm(38.6,1.44,1.16);mm(39.4,1.15,.83)
  mm(42,1.47,1.01);mm(43.5,.74,.86);mm(44.1,.05,.62)
  rows.push({s:.045,h:0,value:.84,stripe:0})
  for(let i=1;i<=23;i++)rows.push({panel:i/24,h:0,value:1,stripe:0})
  mm(-40);mm(-35);mm(-33.8,.05,.74)
  mm(-33.2,.12,.9);mm(-32.74,.23,.96,1);mm(-31.9,.31,1.06,1)
  mm(-25,.31,.994,1);mm(-24.43,.13,.91,1);mm(-24,.03,.77)
  mm(-22.2,0,.907);mm(-19.2,0,.92);mm(-18.3,.02,.8)
  mm(-17.89,.18,.93,1);mm(-17.25,.31,1.042,1)
  mm(-10.23,.26,1,1);mm(-9.72,.12,.85,1);mm(-9.28,0,.77)
  mm(-7.4,.12,.85);mm(-5.7,.22,.97);mm(-5.1,.11,.67)
  mm(-4.5,.38,1.27);mm(-2,.63,.97);mm(-.8,.51,.85);mm(-.01,.03,.44)
  return rows
}
const rows=pattern(),count=width*rows.length

function build(){
  const g=new T.BufferGeometry()
  for(const [key,n,kind] of [['position',3],['normal',3],['color',3],['uv',2],['skinIndex',4,1],['skinWeight',4]]){
    const data=kind?new Uint16Array(n*count):new Float32Array(n*count)
    g.setAttribute(key,new T.BufferAttribute(data,n).setUsage(T.DynamicDrawUsage))
  }
  const tri=[]
  for(let y=0;y<rows.length-1;y++)for(let x=0;x<width-1;x++){
    const a=y*width+x,b=a+width
    tri.push(a,b,a+1,a+1,b,b+1)
  }
  g.setIndex(tri)
  return g
}

export function createSkirt(body){
  const group=new T.Group()
  group.name='Pleated dance skirt'
  const bones=Object.fromEntries(body.jointNames.map((name,i)=>[name,i]))
  const fit=makeFit(body,bones),axes=basis()
  const geometry=build(),surface=twill()
  const mat=new T.MeshPhysicalMaterial({
    name:'Graphite twill and twin woven stripes',vertexColors:true,
    roughness:.713,metalness:.007,side:T.DoubleSide,
    sheen:.26,sheenRoughness:.69,sheenColor:new T.Color('#797888'),
    ...surface,normalScale:new T.Vector2(.39,.39)
  })
  const mesh=new T.Mesh(geometry,mat)
  mesh.name='Knife pleats'
  mesh.castShadow=mesh.receiveShadow=true
  group.add(mesh)
  const {position,normal,color:colors,uv,skinIndex,skinWeight}=geometry.attributes
  const p=position.array
  const tone=new T.Color(),normalVec=new T.Vector3()

  function update(m,style={}){
    const {mode='studio',color=defaults.color,trim=defaults.trim}=style
    const length=max(-1,min(1,style.length??0))
    const profile=fit.update(m,length)
    const {span,scale}=profile
    mat.wireframe=mode==='wire'
    mat.normalScale.setScalar(mode==='studio'?.39:0)
    mat.sheen=mode==='studio'?.26:.1
    const cloth=mode==='studio'?color:mode==='wire'?wire:clay
    const band=mode==='studio'?trim:cloth
    for(let j=0;j<rows.length;j++){
      const {s,h,panel,value,stripe}=rows[j]
      const t=panel?(.045*scale+panel*(span-.085*scale))/span:s<0?1+s*scale/span:s*scale/span
      const drop=max(0,(t*span-.045*scale)/(span-.045*scale))
      const ease=smooth(0,.28,drop)
      const spread=ease*(.312+.679*smooth(.08,1,drop))
      const loose=smooth(.31,1,drop)
      const under=smooth(.2,.96,t)*.858
      const spine=.89*(1-smooth(.021,.456,t))
      tone.copy(cloth).lerp(band,stripe).multiplyScalar(1.2)
      for(let i=0;i<width;i++){
        const k=j*width+i, panelId=Math.floor(i/fold.length),f=i%fold.length
        const [across,depth,ao]=fold[f]
        const flat=f/fold.length
        const phase=panelId+flat+(across-flat)*ease-.706
        const a=phase*TAU/pleats
        const drift=sin(3*a+.51)+.53*sin(5*a-1.39)+.35*cos(8*a+.74)
        // Each tucked face and its neighbour share the same broad waves.
        // Interleave a little diagonal bias near the lips of the pleats.
        const ripple=.54*sin(6*a+.91+1.6*t)+.32*cos(8*a-1.33*t+.5)+.22*sin(11*a+2.57*t)
        const sway=.52*sin(4*a-3.5*t+.75)+.35*cos(6*a+2.04*t)+.13*cos(9*a+1.3*t)
        const lift=scale*((.0076*drift+.0041*cos(2*a+.74)+.005*(depth-.51))*drop*drop+
          (.006*ripple+.0042*sin(3*a+1.42*t)+.007*(depth-.51)*cos(6*a-1.1))*loose)
        const level=t+lift/span
        const twist=(.028*sin(2*a+2.34*t)-.022*cos(3*a-.6))*drop+(.052*sway+.023*sin(3*a+1.12*t))*loose
        const angle=a+twist
        const depthFactor=spread*(.901+.112*sin(5*a+.6)+.095*cos(3*a-.66)+.098*sway*loose)
        const r=fit.radial(level,angle,depth*depthFactor)+scale*h
        const {o,x,z}=profile.frame(level,axes)
        const right=r*sin(angle),front=r*cos(angle)
        p[3*k]=o.x+right*x.x+front*z.x
        p[3*k+1]=o.y+right*x.y+front*z.y
        p[3*k+2]=o.z+right*x.z+front*z.z
        const shadow=(1+(ao-1)*ease)*value
        colors.setXYZ(k,min(1,tone.r*shadow),min(1,tone.g*shadow),min(1,tone.b*shadow))
        uv.setXY(k,18*i/(width-1),-t*span/.082)
        const left=smooth(-.45,.45,sin(angle))
        skinIndex.setXYZW(k,bones.pelvis,bones.spine_03,bones.thigh_l,bones.thigh_r)
        skinWeight.setXYZW(k,1-spine-under,spine,under*left,under*(1-left))
      }
    }
    normals(p,geometry.index.array,normal.array)
    for(let j=0;j<rows.length;j++){
      const a=j*width,b=a+width-1
      normalVec.set(normal.getX(a)+normal.getX(b),normal.getY(a)+normal.getY(b),normal.getZ(a)+normal.getZ(b)).normalize()
      normal.setXYZ(a,normalVec.x,normalVec.y,normalVec.z)
      normal.setXYZ(b,normalVec.x,normalVec.y,normalVec.z)
    }
    for(const attr of Object.values(geometry.attributes))attr.needsUpdate=true
    geometry.computeBoundingBox()
    geometry.computeBoundingSphere()
  }
  function dispose(){
    group.remove(mesh)
    geometry.dispose();surface.map.dispose();surface.normalMap.dispose();mat.dispose()
  }
  return {group,update,dispose}
}
