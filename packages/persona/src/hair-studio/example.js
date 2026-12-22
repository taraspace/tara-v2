// A closed, layered bob blockout for trying the actual mesh converter offline.
export function example(){
  const positions=[],indices=[],cols=144,rows=49
  const {sin,cos,PI,max}=Math
  for(let side=0;side<2;side++){
    for(let j=0;j<rows;j++){
      const t=j/(rows-1)
      for(let i=0;i<cols;i++){
        const a=i*2*PI/cols
        const front=max(0,cos(a)), cut=front**4
        const wave=sin(17*a+3*t)*.003+sin(37*a-5*t)*.0015
        const angle=.004+t*(1.96-.91*cut)
        const lift=(side?-.012:.013+wave)*sin(angle)
        const x=(.102+lift)*sin(a)*sin(angle),z=(.114+lift+.014*cut)*cos(a)*sin(angle)
        const y=(.119+(side?-.013:.008))*cos(angle)-.125*(1-cut)*t**4+.012*sin(13*a)*t**8
        positions.push(x,y,z)
        const k=(side*rows+j)*cols+i,r=k+(i+1===cols?1-cols:1)
        if(j){
          if(side)indices.push(k-cols,k,r,r,r-cols,k-cols)
          else indices.push(k-cols,r,k,k-cols,r-cols,r)
        }
        if(side&&(j===0||j===rows-1)){
          const m=rows*cols
          if(j)indices.push(k-m,r-m,k,k,r-m,r)
          else indices.push(k-m,k,r-m,k,r,r-m)
        }
      }
    }
  }
  return {positions:new Float32Array(positions),indices:new Uint32Array(indices)}
}
