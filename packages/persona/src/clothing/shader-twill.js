import {DataTexture,LinearFilter,LinearMipmapLinearFilter,RepeatWrapping} from 'three'

// Random fields on a torus keep the dye continuous over tile boundaries.
export function textileDye(size,first,noise){
  const dye=new Float32Array(size*size)
  for(let n=first;n<=size;n*=2){
    const grid=Float32Array.from({length:n*n},noise)
    for(let y=0;y<size;y++)for(let x=0;x<size;x++){
      const a=x*n/size,b=y*n/size,i=Math.floor(a),j=Math.floor(b)
      const u=a-i,v=b-j,r=(i+1)%n,t=(j+1)%n
      dye[y*size+x]+=(1-v)*((1-u)*grid[j*n+i]+u*grid[j*n+r])+v*((1-u)*grid[t*n+i]+u*grid[t*n+r])
    }
  }
  return dye
}

// Seamless 2/2 twill. Each pick shifts the crossing by one end. Store slopes,
// yarn brightness and mottled dye separately so filtering preserves the
// broad colour variation after the actual threads become subpixel.
function twillTile(){
  const size=512,threads=64,step=size/threads
  let seed=0x3fc44
  const noise=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)-.5
  const heights=new Float32Array(size*size)
  const data=new Uint8ClampedArray(4*size*size)
  const index=(x,y)=>(y+size)%size*size+(x+size)%size
  const dye=textileDye(size,8,noise)
  const warp=Float32Array.from({length:threads},noise)
  const weft=Float32Array.from({length:threads},noise)
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const k=index(x,y),i=Math.floor(x/step),j=Math.floor(y/step)
    const u=(x+.5)/step-i-.5,v=(y+.5)/step-j-.5
    const over=(i-j+threads)%4<2
    const a=over?u:v,b=over?v:u
    const thread=over?warp[i]:weft[j]
    const twist=Math.sin(16*a+6.283*b+thread*5)
    const crown=Math.sqrt(Math.max(0,1-4*a*a))
    const bend=Math.sin((i-j+u-v+.5)*Math.PI*.5)
    const h=.61*crown+.39*Math.abs(bend)
    heights[k]=h+.045*twist+.13*noise()
    data[4*k+2]=127+203*(h-.73)+24*twist+48*thread+62*noise()+(over?17:-17)
    data[4*k+3]=127+78*dye[k]
  }
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const k=index(x,y)
    data[4*k]=127.5+202*(heights[index(x-1,y)]-heights[index(x+1,y)])
    data[4*k+1]=127.5+202*(heights[index(x,y-1)]-heights[index(x,y+1)])
  }
  const tile=new DataTexture(new Uint8Array(data.buffer),size,size)
  tile.name='Pleated twill'
  tile.wrapS=tile.wrapT=RepeatWrapping
  tile.minFilter=LinearMipmapLinearFilter
  tile.magFilter=LinearFilter
  tile.generateMipmaps=true
  tile.anisotropy=8
  tile.needsUpdate=true
  return tile
}

let tile,users=0
export function bindTwill(material,uniform,enabled,couture=false){
  if(Boolean(uniform.value)===enabled)return
  if(enabled){
    uniform.value=tile??=twillTile()
    users++
    material.defines[couture?'CLOTH_COUTURE':'CLOTH_TWILL']=1
  }else{
    uniform.value=null
    delete material.defines.CLOTH_TWILL
    delete material.defines.CLOTH_COUTURE
    users--
    if(users===0){tile.dispose();tile=null}
  }
  material.needsUpdate=true
}

// x follows one warp yarn, y advances five columns per knife pleat, z is
// the fraction pressed open. None of these depend on the live camera.
export const twillSurface=/* glsl */`
  vec2 tileUV=clothUV*vec2(15.,18.)*(g_weaveTiling/7.5);
  // Small changes in yarn spacing break up the diagonal at grazing angles.
  vec2 drift=vec2(texture2D(g_twill,tileUV*.31).a,texture2D(g_twill,tileUV*.37).a)-.5;
  vec4 yarn=texture2D(g_twill,tileUV+.009*drift);
  float dye=texture2D(g_twill,tileUV*.43).a-.5;
  float nap=yarn.a-.5;
  float pick=yarn.b-.5;
  vec2 slope=(yarn.rg-.5)*(.86*relieved);
  float microLoop=2.64*pick+2.23*nap+2.62*dye;
  float h=1000.*vFabricUV.y;
  float aa=max(.055,.54*fwidth(h));
  float stripe=0.;
  float seam=0.;
  if(g_stripedHem){
    float offset=h-g_stripeOffset-.5*g_stripeWidth;
    float pitch=g_stripeWidth+g_stripeGap;
    float nearest=offset-step(.5*pitch,offset)*pitch;
    float border=abs(nearest)-.5*g_stripeWidth;
    // Dye changes on the yarn boundary. Pull a little dark warp through
    // the pale weft, and seat the two bands against a narrow recessed edge.
    float edge=border-.38*pick-.24*nap;
    stripe=1.-smoothstep(-aa,aa,edge);
    seam=exp(-abs(border-.23)/(.38+aa))*.55/(.55+aa);
    float interlace=smoothstep(.06,.34,-pick);
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.87,.93,1.04)*g_stripeColor,stripe*(1.-.49*interlace));
    microLoop=mix(microLoop,1.67*pick+.52*nap+.52*dye,stripe);
    slope+=vec2(sc,-cc)*sign(nearest)*seam*.11;
  }
  // The turned edge catches grazing light. Use a low contrast lockstitch
  // in the cloth dye so that it disappears cleanly at outfit distance.
  float lip=exp(-h/(.43+aa))*.54/(.54+aa);
  float turn=(1.-smoothstep(0.,5.+aa,h))*(1.-stripe);
  float line=exp(-abs(h-1.45)/(.16+aa))*.32/(.32+aa);
  float dash=.5+.5*cos(2327.*vPleatGrain.x)*clothResolved(vec2(vPleatGrain.x*370.,0.));
  slope+=vec2(-sc,cc)*(.42*lip-.13*line);
  diffuseColor.rgb*=1.-.38*seam+1.8*lip+.3*turn+line*(.56*dash-.29);
  roughnessFactor+=.11*nap-.045*stripe;

  // Column 2 is the outside press, 3 the hidden valley. The return
  // shades the next face, while a narrow roll catches the key at the lip.
  float phase=mod(vPleatGrain.y,5.);
  float exposure=vPleatGrain.z*smoothstep(.032,.094,vFabricRegion.z);
  float footprint=max(.002,fwidth(vPleatGrain.y));
  float ridge=abs(phase-2.);
  float roll=exp(-ridge/(.043+.42*footprint))*.043/(.043+.42*footprint);
  float valley=mod(phase+2.,5.);
  float cavity=exp(-2.12*valley);
  if(phase>=2.&&phase<3.)cavity=.38+.62*(phase-2.);
  float edgeLight=exposure*roll*(1.-.76*stripe);
  slope+=vec2(cc,sc)*sign(2.-phase)*.35*edgeLight;
  float twillShade=(1.-exposure*.77*cavity)*(1.-.18*seam);
  // A pressed edge compresses the nap. At a raking angle, the fibres on
  // the exposed side pick up a thin broken line of light.
  float pressed=exposure*exp(-ridge/(.017+.42*footprint))*.017/(.017+.42*footprint);
  float fiber=clamp(1.+1.6*pick+nap,.25,1.75);
  twillShade*=1.+pressed*(.65-.81*stripe)*fiber+.45*lip*fiber;
  twillShade*=1.+.16*exposure*cavity*(fiber-1.);
  twillShade*=1.-.15*smoothstep(20.,132.,h);
  twillShade*=max(.08,1.+g_weaveContrast*(.82*nap+.92*dye+.56*pick)*(1.-.58*stripe));
  diffuseColor.rgb*=mix(vec3(.90,.94,.81),vec3(1.),stripe)*(1.+.85*edgeLight+.22*grazing*grazing);
`
