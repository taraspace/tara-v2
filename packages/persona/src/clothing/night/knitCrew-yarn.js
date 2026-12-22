import {DataTexture,LinearFilter,LinearMipmapLinearFilter,RepeatWrapping} from 'three'

// A single pronounced knit V between purl channels. Rasterize short round
// sections of spun yarn into a small, tileable height field. The two legs
// pass in front of the loop below, then dive beneath the next course.
const n=576
function rasterize(){
  const dx=n/12,dy=n/18,count=n*n
  const height=new Float32Array(count).fill(-14),fleck=new Float32Array(count)
  const data=new Uint8ClampedArray(count*4)
  let seed=56832
  const noise=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)-.5
  const index=(x,y)=>(y+n)%n*n+(x+n)%n
  function ball(x,y,z,r,angle,twist,dye){
    const nx=Math.cos(angle),ny=Math.sin(angle)
    for(let j=Math.ceil(y-r);j<y+r;j++)
      for(let i=Math.ceil(x-r);i<x+r;i++){
        const a=i-x,b=j-y,k=index(i,j),d=r*r-a*a-b*b
        if(d<0)continue
        const ply=Math.sin(twist+.68*(nx*a+ny*b))
        const depth=z+Math.sqrt(d)+.56*ply
        if(height[k]>=depth)continue
        height[k]=depth
        fleck[k]=dye+ply*.14
      }
  }
  for(let i=0;i<12;i++)for(let j=0;j<18;j++){
    const cx=dx*(i+.083*noise()),cy=dy*(j+.25*noise())
    for(const sign of [-1,1]){
      const phase=6.28*noise(),dye=noise()*.42
      const radius=8.1+2.1*noise()
      for(let k=0;k<=23;k++){
        const t=k/23,a=Math.PI*t
        ball(cx+sign*(3.6+12.9*t+.45*Math.sin(a)),cy+dy*(t-.5)*1.28,
          11.2*Math.sin(a)-6,radius,sign*-.26,phase+9.5*t,dye)
        ball(cx+sign*(8+19*t),cy+dy*(sign*.27+.22*Math.sin(a)),
          -8-1.1*Math.cos(a),7,1.54,phase+8*t,dye)
      }
    }
  }
  // Tiny flyaway fibres cross the deeper channels, and soften the gaps
  // between individual plies as the loop recedes into shadow.
  for(let i=0;i<22500;i++){
    let x=n*(noise()+.5),y=n*(noise()+.5)
    const angle=noise()*6.28,d=noise()*.07,shade=.53*noise()
    for(let j=0;j<18;j++){
      fleck[index(Math.round(x),Math.round(y))]+=shade*Math.sin(Math.PI*j/18)
      x+=Math.sin(angle+d*j)
      y+=Math.cos(angle+d*j)
    }
  }
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const k=index(x,y),a=(height[index(x-1,y)]-height[index(x+1,y)])*.5
    const b=(height[index(x,y-1)]-height[index(x,y+1)])*.5
    const f=fleck[k]+.27*noise(),l=1/Math.hypot(a,b,1)
    data[4*k]=128+121*a*l+f*52
    data[4*k+1]=128+121*b*l+f*58
    data[4*k+2]=87+height[k]*9.5+l*22+f*75
    data[4*k+3]=125+f*205+noise()*27
  }
  return new Uint8Array(data.buffer)
}

let pixels
export function ribPixels(prepared){return pixels??=prepared??rasterize()}
function cardiganRib(){
  const map=new DataTexture(ribPixels(),n,n)
  map.name='Crew knit • loop relief'
  map.wrapS=map.wrapT=RepeatWrapping
  map.generateMipmaps=true
  map.magFilter=LinearFilter
  map.minFilter=LinearMipmapLinearFilter
  map.anisotropy=4
  map.needsUpdate=true
  return map
}

let loops,users=0
export function finish(material,region,{precompile}={}){
  const compile=material.onBeforeCompile,key=material.customProgramCacheKey()
  let texture
  material.customProgramCacheKey=()=>key+'-crew-knit-rib'
  material.onBeforeCompile=shader=>{
    compile(shader)
    if(!material.defines.CLOTH_WOOL)return
    if(!precompile&&!texture){
      texture=loops??=cardiganRib()
      users++
    }
    shader.uniforms.crewLoops={value:texture??null}
    shader.fragmentShader='uniform sampler2D crewLoops;\n'+shader.fragmentShader.replace(
      'if(g_woolGradient){',`
      // Follow the physical rest grain, including any rotation the artist
      // adds. Tiny changes in yarn tension offset the individual wales.
      vec2 courses=vec2(stitch.x,8.*stitch.y);
      vec2 slub=vec2(sin(.94*courses.x+.22*courses.y)+sin(1.86*courses.x-.43*courses.y),
                     cos(.9*courses.x+.82*courses.y)+cos(2.7*courses.x-.45*courses.y));
      // Small lateral shifts in an individual ply. Use the coarse
      // heather in a different direction to avoid a comb of parallel ribs.
      vec2 spin=texture2D(crewLoops,courses.yx*vec2(.009,.016)).rg-.5;
      courses+=vec2(.042,.084)*slub+vec2(.102,.15)*spin;
      vec2 wale=courses/vec2(12.,18.);
      vec4 loop=texture2D(crewLoops,wale);
      float dye=texture2D(crewLoops,vec2(wale.y,-wale.x)*.193).a-.5;

      // A rib has two plies facing out, and a recessed purl channel.
      // Self-occlusion in those channels attenuates the environment as
      // well as the diffuse response. Fade the carrier before aliasing.
      float pitch=max(length(vec2(dFdx(courses.x),dFdy(courses.x))),.001);
      float resolve=1.-smoothstep(.22,.5,pitch);
      float phase=6.2831853*courses.x;
      float crown=cos(phase);
      float waleTop=smoothstep(-.96,.62,crown);
      float cavityWidth=smoothstep(-.26,.3,loop.b-.64);
      float visibility=.31*waleTop+.69*cavityWidth;
      // Just where the previous row crosses underneath, the purl
      // opens and the two plies cast a deeper shadow.
      float coursePhase=6.2831853*courses.y;
      float nib=cos(coursePhase+.46*crown+.52*slub.x);
      float courseWidth=length(vec2(dFdx(courses.y),dFdy(courses.y)));
      visibility+=.16*nib*max(0.,1.-smoothstep(.28,.52,courseWidth));
      float crewOcclusion=mix(.76,.21+.945*visibility,resolve);
      crewOcclusion=mix(1.,crewOcclusion,g_weaveContrast);
      vec2 normalYarn=(loop.rg*2.-1.);
      slope=(normalYarn*1.03+vec2(.44*resolve*sin(phase),0.)+.08*(yarn.rg*2.-1.))*relieved;
      microLoop=1.28*(loop.b-.59)+1.28*g_woolHeather*(loop.a-.5+.76*dye);
      if(!g_roughnessMapSet)roughnessFactor+=.21*(loop.a-.5)-.11*(loop.b-.58);
      if(g_woolGradient){`).replace('#include <opaque_fragment>',`
      #ifdef CLOTH_WOOL
        outgoingLight*=crewOcclusion;
      #endif
      #include <opaque_fragment>`)
  }
  material.addEventListener('dispose',()=>{
    if(texture&&!--users){loops.dispose();loops=null}
    texture=null
  })
}
