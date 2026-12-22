// Positions are in scene coordinates. Wires and their two sockets share the
// same anchors, so moving or zooming the canvas never changes the alignment.
export const width=420,height=570,pitch=width+130
const row=height+46,clearance=pitch-width
const branches=['body','head','hair','clothing']

export function layout(nodes){
  const pieces=Object.keys(nodes).filter(id=>id.startsWith('apparel-'))
  const cards=[],wires=[]
  const pairs=Math.floor(pieces.length/2)
  const below=pieces[2*pairs]
  const gap=Math.max(clearance,60+16*(pairs-1))
  const column=width+gap
  const center=pitch+column
  const clothingY=pieces.length?row+height+clearance:2*row
  const assemblyX=center+pitch+(pairs?column:0)
  function place(id,x,y){
    cards.push({id,x,y,inputs:[],outputs:[]})
  }
  place('ideation',0,0)
  place('previews',pitch,0)
  branches.forEach((id,i)=>place(id,center,id==='clothing'?clothingY:(i-1)*row))
  const left=[],right=[]
  for(let i=0;i<pairs;i++){
    const y=clothingY+i*row
    left.push(pieces[2*i])
    right.push(pieces[2*i+1])
    place(left[i],center-column,y)
    place(right[i],center+column,y)
  }
  if(below)place(below,center,clothingY+(pairs>1?row:height+clearance))
  place('assembly',assemblyX,0)
  place('result',assemblyX+pitch,0)
  const byId=Object.fromEntries(cards.map(card=>[card.id,card]))
  function link(from,to,startEdge='right',endEdge='left'){
    const wire={from,to,startEdge,endEdge}
    wires.push(wire)
    byId[from].outputs.push(wire)
    byId[to].inputs.push(wire)
  }
  link('ideation','previews')
  for(const id of branches){
    if(id==='clothing'&&pieces.length){
      link('previews',id,'bottom','top')
    }else{
      link('previews',id)
      link(id,'assembly')
    }
  }
  for(const id of left)link('clothing',id,'left','right')
  for(const id of right)link('clothing',id)
  if(below)link('clothing',below,'bottom','top')
  // Follow the perimeter clockwise so the return paths nest without crossing.
  for(const id of right)link(id,'assembly','right','bottom')
  if(below)link(below,'assembly',pairs?'bottom':'right','bottom')
  for(const id of left.reverse())link(id,'assembly','left','bottom')
  link('assembly','result')

  for(const card of cards){
    ports(card,card.inputs,'end')
    ports(card,card.outputs,'start')
  }
  const floor=Math.max(...cards.map(card=>card.y+height))
  const bottom=route(wires,gap,floor)
  return {cards,wires,byId,pieces,right:byId.result.x+width,top:-row,bottom}
}

function ports(card,links,anchor){
  for(const edge of ['left','right','top','bottom']){
    const group=links.filter(wire=>wire[anchor+'Edge']===edge)
    const vertical=edge==='left'||edge==='right'
    const spacing=(vertical?height:width)/(group.length+1)
    group.forEach((wire,i)=>{
      const offset=spacing*(i+1)
      const left=vertical?(edge==='left'?0:width):offset
      const top=vertical?offset:(edge==='top'?0:height)
      wire[anchor]={x:card.x+left,y:card.y+top,left,top,spacing}
    })
  }
}

// Round each orthogonal turn without overshooting a short segment.
function roundedPath(...points){
  const first=points[0],last=points.at(-1)
  let d=`M${first.x} ${first.y}`
  for(let i=1;i<points.length-1;i++){
    const a=points[i-1],b=points[i],c=points[i+1]
    const r=Math.min(65,Math.hypot(a.x-b.x,a.y-b.y)/2,Math.hypot(c.x-b.x,c.y-b.y)/2)
    const near=p=>`${b.x+r*Math.sign(p.x-b.x)} ${b.y+r*Math.sign(p.y-b.y)}`
    d+=` L${near(a)} Q${b.x} ${b.y} ${near(c)}`
  }
  return d+` L${last.x} ${last.y}`
}

function route(wires,gutter,floor){
  let bottom=floor,wrap=0
  const runs=new Map()
  for(const wire of wires){
    const {start:a,end:b}=wire
    if(wire.endEdge==='top'){
      const y=b.y-clearance/2
      wire.d=a.x===b.x?roundedPath(a,b):roundedPath(a,{x:a.x,y},{x:b.x,y},b)
      continue
    }
    if(wire.endEdge==='bottom'){
      if(wire.startEdge==='right'){
        wire.d=roundedPath(a,{x:b.x,y:a.y},b)
      }else{
        const margin=65+wrap++*Math.min(32,b.spacing)
        bottom=floor+margin
        const x=wire.startEdge==='left'?a.x-margin:a.x
        const turns=x===a.x?[]:[{x,y:a.y}]
        wire.d=roundedPath(a,...turns,{x,y:bottom},{x:b.x,y:bottom},b)
      }
      continue
    }
    const gap=b.x-a.x,dy=b.y-a.y
    if(gap>gutter||Math.abs(dy)<height*.3){
      const bend=gap*.5
      wire.d=`M${a.x} ${a.y} C${a.x+bend} ${a.y} ${b.x-bend} ${b.y} ${b.x} ${b.y}`
      continue
    }
    // Tall curves otherwise lie on top of one another in the middle of a
    // gutter. Give each run its own lane, with a smooth turn at each end.
    const key=a.x+':'+Math.sign(dy)
    if(!runs.has(key))runs.set(key,[])
    runs.get(key).push(wire)
  }
  for(const group of runs.values()){
    group.sort((a,b)=>a.start.y-b.start.y)
    group.forEach((wire,i)=>{
      const {start:a,end:b}=wire
      const gap=b.x-a.x,dy=b.y-a.y,sign=Math.sign(dy)
      const step=Math.sign(gap)*Math.min(32,(Math.abs(gap)-60)/Math.max(1,group.length-1))
      const lane=(a.x+b.x)/2+sign*((group.length-1)/2-i)*step
      const turn=sign*Math.min(Math.abs(dy)/2,150)
      wire.d=`M${a.x} ${a.y} C${lane} ${a.y} ${lane} ${a.y+turn*.35} ${lane} ${a.y+turn} `+
        `L${lane} ${b.y-turn} C${lane} ${b.y-turn*.35} ${lane} ${b.y} ${b.x} ${b.y}`
    })
  }
  return bottom
}
