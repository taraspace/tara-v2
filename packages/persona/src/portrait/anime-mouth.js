import * as T from 'three'
import {sat,smooth} from './surface.js'

// Keep the two feathered edges of the painted crease attached to their
// own centre lines. The enamel, cavity, tongue and under-lip shading
// have zero offsets, so the shader leaves their projection untouched.
function lipEdges(mesh,rows,viewport,depth){
  const {geometry}=mesh,{position}=geometry.attributes
  const edge=new T.BufferAttribute(new Float32Array(position.count*4),4).setUsage(T.DynamicDrawUsage)
  geometry.setAttribute('lipEdge',edge)
  const chin=[new T.Vector4(),new T.Vector4()]
  mesh.material.uniforms.chin={value:chin}
  mesh.onBeforeRender=renderer=>renderer.getCurrentViewport(viewport.value)
  function pair(i,step){
    const a=i<rows?i:i-rows,b=i+rows>=position.count?i:i+rows
    const dx=position.getX(b)-position.getX(a)
    const dy=(position.getY(b)-position.getY(a))/dx
    const dz=(position.getZ(b)-position.getZ(a))/dx
    for(let k=0;k<=2;k++){
      const j=i+step*k
      edge.setXYZW(j,position.getY(j)-position.getY(i),position.getZ(j)-position.getZ(i),dy,dz)
    }
  }
  return ()=>{
    // Two horizontal cross sections of the moving chin, sampled from
    // the same analytic skin as the crease. Both halves are symmetric.
    for(let i=0;i<4;i++){
      chin[0].setComponent(i,depth(.035*i,.04))
      chin[1].setComponent(i,depth(.065*i,.10))
    }
    for(let i=0;i<position.count;i+=rows){
      pair(i+2,-1)
      pair(i+12,1)
    }
    edge.needsUpdate=true
  }
}

// Head space has unit crown-to-chin height. Re-sample the posed profile
// under each contour so the marks follow the jaw and the curved upper lip
// in a turn. Every articulation has the same vertex order and connectivity.
function ribbon(group,name,segments,rows,depth,clearance,neutral,halfWidth={value:1}){
  const geometry=new T.BufferGeometry()
  const count=(segments+1)*rows
  const position=new T.BufferAttribute(new Float32Array(count*3),3).setUsage(T.DynamicDrawUsage)
  const color=new T.BufferAttribute(new Float32Array(count*4),4).setUsage(T.DynamicDrawUsage)
  geometry.setAttribute('position',position)
  geometry.setAttribute('color',color)
  const index=[]
  for(let i=0;i<segments;i++)for(let j=0;j<rows-1;j++){
    const k=i*rows+j
    index.push(k,k+1,k+rows,k+1,k+rows+1,k+rows)
  }
  geometry.setIndex(index)
  // A closed mouth reads as two strokes in front and one short stroke
  // at the visible corner in profile. Fade the inner ink into the skin
  // while turning. All marks stay attached to the same moving surface.
  const viewport={value:new T.Vector4()}
  const material=new T.ShaderMaterial({
    vertexColors:true,transparent:true,depthWrite:false,toneMapped:false,
    uniforms:{neutral:neutral??{value:0},halfWidth,viewport},
    vertexShader:`
      uniform float neutral,halfWidth;
      #ifdef LIP_STROKE
      uniform vec4 viewport,chin[2];
      attribute vec4 lipEdge;
      // A depth test hides occluded pixels but passes empty background.
      // Trace the crease ray down to the chin and taper the paint before
      // it crosses the silhouette. Each row is a conservative chord.
      float chinDepth(vec3 p,vec3 eye,float y,float stepSize,vec4 profile){
        vec2 at=p.xz-eye.xz*(p.y-y)/eye.y;
        float x=abs(at.x)/stepSize;
        int i=int(min(x,2.));
        return min((3.-x)*stepSize,mix(profile[i],profile[i+1],x-float(i))-at.y);
      }
      #endif
      varying vec4 pigment;
      void main(){
        vec3 axis=normalize(vec3(modelViewMatrix[0][2],modelViewMatrix[1][2],modelViewMatrix[2][2]));
        float turn=smoothstep(.58,.99,abs(axis.x)/max(.0001,length(axis.xz)));
        float x=abs(position.x);
        // Let the far corner recede behind the cheek before
        // the near corner moves into profile.
        float start=mix(-halfWidth-.092,.118,neutral*turn);
        float end=halfWidth+mix(.008,.096*turn-.006,neutral);
        float visible=smoothstep(start-.007,start+.007,position.x*sign(axis.x))*(1.-smoothstep(end-.008,end+.008,x));
        pigment=color;
        pigment.a*=visible;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        #ifdef LIP_STROKE
        // From above the lip can turn edge-on and reverse winding.
        // Enforce a minimum width perpendicular to the projected crease,
        // with its original centre depth and taper. A distant mouth still
        // shrinks with the head. Leave profiles and speech alone.
        if(neutral>.78&&dot(lipEdge,lipEdge)>0.){
          vec3 c=position-vec3(0.,lipEdge.xy);
          vec4 view=modelViewMatrix*vec4(c,1.);
          vec3 eye=projectionMatrix[2][3]==0.?axis:normalize((vec4(-view.xyz,0.)*modelViewMatrix).xyz);
          float high=smoothstep(.78,.99,neutral)*smoothstep(.2,.55,eye.y)*(1.-smoothstep(.65,.98,turn));
          if(high<=0.)return;
          float inside=max(chinDepth(c,eye,.04,.035,chin[0]),chinDepth(c,eye,.10,.065,chin[1]));
          pigment.a*=mix(1.,smoothstep(.001,.008,inside),high);
          float amount=high*smoothstep(.15,.4,eye.z)*(1.-smoothstep(.2,.9,turn));
          if(lipEdge.x==0.||amount<=0.)return;
          mat4 mvp=projectionMatrix*modelViewMatrix;
          vec4 anchor=projectionMatrix*view;
          vec4 tangent=mvp*vec4(1.,lipEdge.zw,0.);
          vec2 px=.5*viewport.zw;
          vec2 t=(tangent.xy*anchor.w-anchor.xy*tangent.w)*px;
          vec2 up=vec2(-t.y,t.x)/max(length(t),.00001);
          float scale=px.y*projectionMatrix[1][1]*length(modelViewMatrix[1].xyz)/anchor.w;
          // The .00592-unit opaque core covers .95px at portrait size.
          float minimum=lipEdge.x*min(160.,.64*scale);
          vec2 delta=(gl_Position.xy/gl_Position.w-anchor.xy/anchor.w)*px;
          float projected=dot(delta,up)/minimum;
          anchor.xy+=up*minimum*anchor.w/px;
          gl_Position=mix(gl_Position,anchor,amount*(1.-smoothstep(.65,1.,projected)));
        }
        #endif
      }`,
    fragmentShader:`
      varying vec4 pigment;
      void main(){
        gl_FragColor=pigment;
        #include <colorspace_fragment>
      }`
  })
  if(neutral)material.defines={LIP_STROKE:1}
  const mesh=new T.Mesh(geometry,material)
  const updateEdges=neutral&&lipEdges(mesh,rows,viewport,depth)
  mesh.name=name
  group.add(mesh)
  let id=0
  function point(x,y,tint,alpha=1){
    position.setXYZ(id,x,y,depth(x,y)+clearance)
    color.setXYZW(id++,tint.r,tint.g,tint.b,alpha)
  }
  return draw=>{
    id=0
    for(let i=0;i<=segments;i++)draw(2*i/segments-1,point)
    if(neutral?.value>.78)updateEdges()
    position.needsUpdate=color.needsUpdate=true
    geometry.computeBoundingSphere()
  }
}

export function createAnimeMouth(depth){
  const group=new T.Group()
  group.name='Anime articulation'
  const neutral={value:1},halfWidth={value:0}
  // The lip crease is narrower than one skull facet. Leave a small
  // clearance for the difference between analytic and triangulated depth.
  const mouth=ribbon(group,'Mouth · lip line, enamel, cavity and tongue',56,18,depth,.0026,neutral,halfWidth)
  const nose=ribbon(group,'Nose · underside accent',10,5,depth,.0015)
  const ink=new T.Color(0x935949),shade=new T.Color(0xc07968)
  const enamel=new T.Color(0xfff4ec),throat=new T.Color(0x572333)
  const tongue=new T.Color(0xe27f82),root=new T.Color(0xbb5566)
  const upper=new T.Color()
  let lastJaw,lastSmile,lastPucker
  function update({jawOpen=0,smile=0,pucker=0}={}){
    if(lastJaw===jawOpen&&lastSmile===smile&&lastPucker===pucker)return
    lastJaw=jawOpen;lastSmile=smile;lastPucker=pucker
    const jaw=sat(jawOpen),round=sat(pucker),grin=sat(smile)*(1-round)
    const width=.071+.024*grin-.041*round+.002*jaw
    halfWidth.value=width
    const opened=smooth(.01,.18,jaw)
    neutral.value=(1-opened)*(1-grin)*(1-round)
    upper.copy(ink).lerp(throat,.8*opened)
    mouth((u,point)=>{
      // Carry the same closed crease around the dimple, so the
      // profile stroke still lies directly on the cheek when turning.
      const x=(width+.092*neutral.value)*u,t=u*u,falloff=Math.sqrt(1-t)
      const arch=(.003+.014*grin)*t
      const top=.1517+arch+.004*grin-.002*round-.075*jaw*(.13*(1-grin)+.34*round)*(1-falloff)
      const height=.075*jaw*falloff*(1-.38*t*(1-round))
      const bottom=top-height
      const edge=(.0037+.0006*round)*Math.pow(falloff,.64)
      // A neutral mouth has two fine strokes with a light break in
      // the centre. Join them continuously as the jaw starts to move.
      const gap=neutral.value*(1-smooth(.004,.024,Math.abs(x)))
      const weight=(.72+.28*opened)*(1-.91*gap)
      point(x,top+1.8*edge,upper,0)
      point(x,top+.8*edge,upper,weight)
      point(x,top,upper,weight)

      // Taper the enamel into the dark corners and reveal the tongue
      // from below. The strips collapse beneath the ink at full closure.
      const teeth=height*(.16+.18*grin)*(1-round)*(1-smooth(.55,.95,Math.abs(u)))
      point(x,top,enamel,opened)
      point(x,top-teeth,enamel,opened)
      point(x,top-teeth,throat,opened)
      const tip=bottom+height*.42*(1-t*(1-.61*round))
      const high=top-teeth
      point(x,(2*high+tip)/3,throat,opened)
      point(x,(high+2*tip)/3,throat,opened)
      point(x,tip,throat,opened)
      point(x,tip,tongue,opened)
      point(x,(tip+bottom)/2,tongue,opened)
      point(x,bottom,root,opened)
      point(x,bottom,ink,weight)
      point(x,bottom-.8*edge,ink,weight)
      point(x,bottom-1.8*edge,ink,0)

      const low=top-.075*jaw-.029
      point(x,low+.014,shade,0)
      point(x,low,shade,.31*(1-smooth(0,.65,Math.abs(x/width))))
      point(x,low-.013,shade,0)
    })
    nose((u,point)=>{
      const x=.009*u,y=.252-.003*u
      const opacity=.65*(1-u*u)**2
      point(x,y+.025,shade,0)
      point(x,y+.007,shade,opacity*.59)
      point(x,y,ink,opacity)
      point(x,y-.004,shade,opacity*.63)
      point(x,y-.011,shade,0)
    })
  }
  function dispose(){
    for(const mesh of group.children){mesh.geometry.dispose();mesh.material.dispose()}
    group.removeFromParent()
    group.clear()
  }
  update()
  return {group,update,dispose}
}
