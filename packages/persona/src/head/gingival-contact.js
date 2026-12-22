// Estimate tissue proximity in a narrow band in the solved rest pose.
// Store distances in millimetres. Both sides of the interface share
// the same distance samples, including after a crown has been intruded.
export function gingivalContact(positions,tissue,arches){
  const band=1.35,scale=1000/band
  const side=72,plane=side*side
  const first=new Int32Array(plane*48)
  const next=new Int32Array(positions.length/3)
  // This grid spans the local dentition only. Padding keeps the 3x3x3
  // query inside it even at maximum shifts and with a short, worn crown.
  const cell=o=>{
    const x=Math.floor(positions[o]*scale)+36
    const y=Math.floor((positions[o+1]-1.536)*scale)+24
    const z=Math.floor((positions[o+2]-.092)*scale)+36
    return x+z*side+y*plane
  }
  for(const {start,gums,wall} of arches){
    first.fill(-1)
    for(let j=gums;j<wall;j++){
      const k=cell(j*3)
      next[j]=first[k]
      first[k]=j
      tissue[j*4+3]=band*band
    }
    for(let i=start;i<gums;i++){
      const a=i*4+3
      let best=band*band
      if(tissue[i*4+1]>.13){
        const off=i*3,k=cell(off)
        const x=positions[off],y=positions[off+1],z=positions[off+2]
        for(let h=k-plane;h<=k+plane;h+=plane){
          for(let w=h-side;w<=h+side;w+=side){
            for(let c=w-1;c<=w+1;c++){
              for(let j=first[c];j>=0;j=next[j]){
                const p=j*3
                const d=((x-positions[p])**2+(y-positions[p+1])**2+(z-positions[p+2])**2)*1e6
                if(d<best)best=d
                const b=j*4+3
                if(d<tissue[b])tissue[b]=d
              }
            }
          }
        }
      }
      tissue[a]=Math.sqrt(best)
    }
    for(let j=gums;j<wall;j++)tissue[j*4+3]=Math.sqrt(tissue[j*4+3])
  }
}
