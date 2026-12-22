// Follow each forearm edge up past the elbow. Flood fill cannot be used
// here because the outline of the arm can meet that of the torso.
function armEdges(view,top,rows,offset){
  const {g,w,stature}=view.ink,{placement}=view
  const step=placement.height/view.ink.h,body=stature/step
  const previous=rows.at(-1),cx=placement.x-view.ink.origin.x-w*step*.5
  let left=(previous.lo-cx)/step,right=(previous.hi-cx)/step
  function follow(x,j){
    const start=Math.floor(x)
    if(start<2||start>=w-2)return
    let i=start
    if(g[w*j+i]>=145){
      for(let k=1;k<=2;k++){
        if(g[w*j+start-k]<145){i=start-k;break}
        if(g[w*j+start+k]<145){i=start+k;break}
      }
    }
    if(g[w*j+i]>=145)return
    let a=i,b=i
    while(a>0&&g[w*j+a-1]<145)a--
    while(b<w-1&&g[w*j+b+1]<145)b++
    if(b-a>body*.006)return
    return .5*(a+b+1)
  }
  const arm=[]
  for(let j=top-1;j>=0&&j>=top-.168*body;j--){
    const a=follow(left,j),b=follow(right,j)
    if(a==null||b==null||b-a<.017*body||b-a>.065*body)break
    left=a;right=b
    // Arm poses can differ. Anchor the hand at the common fingertip,
    // then blend back into the actual side view by the elbow.
    const k=top-j,blend=Math.min(1,k/(.073*body))
    arm.push({y:previous.y+k*step+blend*offset,lo:cx+a*step,hi:cx+b*step,arm:true})
  }
  if(arm.length<body*.065)return false
  rows.push(...arm)
  return true
}

// A hand held against the thigh disappears from the side silhouette.
// Accept a separate ink contour only when it runs down from the forearm,
// ends near the predicted fingertips and shows several finger divisions.
// A disconnected detail, featureless sleeve or ambiguous pair is ignored.
export function handProfile(view,x,y,tip){
  if(!view?.ink)return
  const {w,h,origin,g,stature}=view.ink,{placement}=view
  const unit=placement.height/h,body=stature/unit
  if(body<400)return
  const u=w/2+(origin.x+x-placement.x)/unit,v=h-(origin.y+y-placement.y)/unit
  const x0=Math.max(0,Math.floor(u-.10*body)),x1=Math.min(w,Math.ceil(u+.10*body))
  const y0=Math.max(0,Math.floor(v-.04*body)),y1=Math.min(h,Math.ceil(v+.13*body))
  const width=x1-x0,height=y1-y0
  if(width<=0||height<=0)return
  const ink=new Uint8Array(width*height)
  for(let j=0;j<height;j++)for(let i=0;i<width;i++)
    ink[j*width+i]=+(g[(j+y0)*w+i+x0]<145)
  const queue=new Int32Array(ink.length)
  let result
  for(let root=0;root<width;root++){
    if(!ink[root])continue
    queue[0]=root;ink[root]=0
    let n=1
    const lines=[]
    for(let k=0;k<n;k++){
      const q=queue[k],i=q%width,j=Math.floor(q/width)
      lines[j]??=[]
      lines[j].push(i)
      for(let b=Math.max(0,j-1);b<=Math.min(j+1,height-1);b++)
        for(let a=Math.max(0,i-1);a<=Math.min(i+1,width-1);a++){
          const r=b*width+a
          if(ink[r]){ink[r]=0;queue[n++]=r}
        }
    }
    const end=y0+lines.length
    if(end<v+body*.065||end>v+body*.12||n>body*2)continue
    let divided=0,broad=0,narrow=0
    const rows=lines.reverse().map((line,i)=>{
      line.sort((a,b)=>a-b)
      const runs=[]
      for(const a of line){
        const run=runs.at(-1)
        if(run&&a===run[1]+1)run[1]=a
        else runs.push([a,a])
      }
      const point=([a,b])=>placement.x-origin.x+(x0+(a+b+1-w)*.5)*unit
      const lo=point(runs[0]),hi=point(runs.at(-1))
      if(i<body*.05&&runs.length>=4)divided++
      if(hi-lo>stature*.019&&hi-lo<stature*.07)broad++
      if(i>body*.025&&hi-lo<stature*.012)narrow++
      const row={y:tip+i*unit,lo,hi}
      // At the distal phalanges a shared ink line can separate two
      // fingers, or two lines can straddle a narrow gap. Confirm the
      // sequence using full rows of four fingers. A shorter
      // thumb can precede these four on a left-facing profile.
      if(i<body*.041){
        const centers=[]
        for(let k=1;k<runs.length;k++){
          const a=point(runs[k-1]),b=point(runs[k])
          if(b-a>=.004*stature&&b-a<=.013*stature)centers.push((a+b)/2)
        }
        if(centers.length>=2&&centers.length<=5)row.centers=centers.slice(-4)
      }
      return row
    })
    if(divided<body*.008||broad<rows.length*.69||narrow>rows.length*.06)continue
    const split=rows.filter(r=>r.centers?.length===4)
    if(split.length<body*.009||split.some((row,i)=>i&&
      row.centers.some((c,j)=>Math.abs(c-split[i-1].centers[j])>.004*stature))){
      for(const row of rows)delete row.centers
    }
    // As the cuts climb from the longest fingertip, wait for a
    // persistent 2, 3, then 4 finger sequence. The last few pixels of a
    // rounded fingertip are narrower than a usable shaft measurement.
    const ends=[]
    let count=0
    for(const [i,row] of rows.entries()){
      if(!row.centers)continue
      const n=row.centers.length
      if(n<4&&(n<count||rows[i+1]?.centers?.length!==n)){
        delete row.centers
        continue
      }
      if(n>count&&rows[i+1]?.centers?.length===n){
        if(n===count+1||n===2)ends[n===2?0:n-1]=tip+Math.max(0,i-2)*unit
        count=n
      }
    }
    if(result)return
    // The side drawing may have a different arm angle. Match widths and
    // depth at equivalent heights above the tip. Only front and back
    // provide the standing fingertip and thumb levels.
    const offset=placement.y-origin.y+(h-end+.5)*unit-tip
    const arm=Math.abs(offset)<.03*stature&&armEdges(view,y0,rows,offset)
    result={profile:true,tip,step:unit,rows,ends,arm,bottom:end}
  }
  return result
}
