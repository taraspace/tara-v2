// Retain only source coordinates and mesh/joint IDs. There is no detector
// state in history, project archives or the rendering loop.
export function correspondences(view,item,face){
  return {id:item.id,flip:item.flip,
    contour:view.outline?.samples.map(({x,y})=>({x,y})),
    rows:view.marks.map(({id,photo,origin,vertex})=>({
      id,x:photo.x,y:photo.y,vertex:face||!!origin||!!vertex
    }))}
}

export function drawMatches(pair,model,project,face,enabled){
  const {matches,markers,unit,cx,floor}=pair,item=pair.item()
  if(!enabled||!item||matches?.id!==item.id||matches.flip!==item.flip){
    if(markers.firstChild)markers.replaceChildren()
    return
  }
  const r=face?-(item.rotation??0)*Math.PI/180:0
  const c=Math.cos(r),s=Math.sin(r),h=item.height*unit
  const x=cx+item.x*unit,y=floor-item.y*unit-(face?0:h/2)
  const lines=[],photos=[],points=[]
  for(const p of matches.rows){
    const ax=(x+h*(p.x*c-p.y*s)).toFixed(1),ay=(y-h*(p.x*s+p.y*c)).toFixed(1)
    const [u,v]=project(p.vertex?model.positions:model.joints,p.id)
    const bx=u.toFixed(1),by=v.toFixed(1)
    lines.push('M'+ax+','+ay+'L'+bx+','+by)
    photos.push('<circle cx="'+ax+'" cy="'+ay+'" r="3.4"/>')
    points.push('<circle cx="'+bx+'" cy="'+by+'" r="2.1"/>')
  }
  const edge=(matches.contour??[]).map(p=>{
    const u=(x+h*(p.x*c-p.y*s)).toFixed(1),v=(y-h*(p.x*s+p.y*c)).toFixed(1)
    return '<circle cx="'+u+'" cy="'+v+'" r="1.7"/>'
  })
  const next='<g class="match-edge">'+edge.join('')+'</g><path d="'+lines.join('')+'"/><g class="match-photo">'+photos.join('')+
    '</g><g class="match-model">'+points.join('')+'</g>'
  if(markers.dataset.draw!==next||!markers.firstChild){
    markers.innerHTML=next
    markers.dataset.draw=next
  }
}
