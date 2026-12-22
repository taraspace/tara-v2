import * as T from 'three'

// Estimate the light blocked by adjacent and opposing teeth at each vertex.
// Near the bite only a few neighbours subtend a large angle. Their influence
// falls off with distance as the jaw opens. No lighting is baked into the mesh.
export function crownShadows(){
  const centres=[],spheres=Array.from({length:28},()=>new T.Vector4()),point=new T.Vector3()
  const radius=new Float32Array(28)
  function fit(g,shape){
    const {crowns,positions,tissue}=shape
    if(!g.hasAttribute('crownId')){
      const ids=new Int8Array(g.attributes.position.count).fill(-1)
      crowns.forEach(({start,end},i)=>ids.fill(i,start,end))
      g.setAttribute('crownId',new T.BufferAttribute(ids,1))
    }
    // Measure the body between the tip and the neck. The index ranges
    // stay fixed under all identity edits, including substantial wear.
    const box=new T.Box3()
    for(const [i,{start,end}] of crowns.entries()){
      box.makeEmpty()
      for(let j=start;j<end;j++){
        const level=tissue[j*4+1]
        if(level>.15&&level<.55)box.expandByPoint(point.fromArray(positions,3*j))
      }
      const c=centres[i]??=new T.Vector3()
      box.getCenter(c)
      box.getSize(point)
      radius[i]=.47*Math.max(point.x,point.z)
    }
  }
  function pose(jaws){
    const upper=Math.cbrt(Math.abs(jaws[0].determinant()))
    const lower=Math.cbrt(Math.abs(jaws[1].determinant()))
    for(let i=0;i<centres.length;i++){
      point.copy(centres[i]).applyMatrix4(jaws[i<14?0:1])
      const r=radius[i]*(i<14?upper:lower)
      spheres[i].set(point.x,point.y,point.z,r)
    }
  }
  function compile(p){
    p.uniforms.crowns={value:spheres}
    p.vertexShader=`
      attribute float crownId;
      uniform vec4 crowns[28];
      varying float blocked;
      float solidAngle(int i,vec3 n){
        vec4 ball=crowns[i];
        vec3 d=ball.xyz-position;
        float d2=max(dot(d,d),1e-10);
        float coverage=min(1.,ball.w*ball.w/d2);
        float exposure=clamp(.297+.703*dot(d,n)*inversesqrt(d2),0.,1.);
        return exposure*coverage*coverage;
      }
    `+p.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
      blocked=0.;
      if(crownId>=0.){
        int i=int(crownId);
        int start=i<14?0:14;
        int opposite=14-start;
        int index=i-start;
        vec3 n=normal*inversesqrt(max(dot(normal,normal),1e-12));
        if(index>0)blocked+=solidAngle(i-1,n);
        if(index<13)blocked+=solidAngle(i+1,n);
        for(int j=-2;j<=2;j++){
          int k=index+j;
          if(k>=0&&k<14)blocked+=solidAngle(opposite+k,n);
        }
        blocked=1.-exp(-2.8*blocked);
      }
    `)
  }
  return {fit,pose,compile}
}
