// A pattern as a true-size PDF for home printing: a check page, then each piece
// tiled over pages that overlap so they can be taped together. Written by hand
// so printing needs no library. All drawing is in millimetres, +y down.
import {sampleEdge} from './pattern.js'

const PAGE={w:210,h:297}
// The drawing area also survives printing at actual size on US Letter.
export const TILE={x:10,y:21,w:190,h:255,overlap:10}
const PT=72/25.4

const curved=p=>Number.isFinite(p.cx)&&Number.isFinite(p.cy)
const f=n=>String(Math.round(n*1000)/1000)
// The built-in PDF font is Latin only.
const text=s=>String(s).replace(/[^\x20-\x7e]/g,'?').replace(/[\\()]/g,'\\$&')

export function flatten(panel){
  const path=[]
  panel.points.forEach((p,edge)=>{
    const steps=curved(p)?24:1
    for(let i=0;i<steps;i++)path.push(sampleEdge(panel,edge,i/steps))
  })
  return path
}

const winding=path=>Math.sign(path.reduce((sum,a,i)=>{
  const b=path[(i+1)%path.length]
  return sum+a.x*b.y-b.x*a.y
},0))||1

function normal(a,b,side){
  const dx=b.x-a.x,dy=b.y-a.y,l=Math.hypot(dx,dy)||1
  return {x:side*dy/l,y:-side*dx/l}
}

// The cutting line: the sewing line pushed outward by the allowance. Sharp
// corners are bevelled so a point never runs far past the piece.
export function offset(path,distance){
  const side=winding(path),out=[]
  path.forEach((p,i)=>{
    const a=normal(path[(i+path.length-1)%path.length],p,side),b=normal(p,path[(i+1)%path.length],side)
    const dot=1+a.x*b.x+a.y*b.y
    if(dot<.5)for(const n of [a,b])out.push({x:p.x+n.x*distance,y:p.y+n.y*distance})
    else out.push({x:p.x+(a.x+b.x)*distance/dot,y:p.y+(a.y+b.y)*distance/dot})
  })
  return out
}

const draw=(path,close=true)=>path.map((p,i)=>f(p.x)+' '+f(p.y)+(i?' l':' m')).join(' ')+(close?' h S':' S')
const write=(x,y,size,value)=>`BT /F1 ${f(size)} Tf 1 0 0 -1 ${f(x)} ${f(y)} Tm (${text(value)}) Tj ET`

// Both sides of a seam carry the same number, at the middle of the sewn span.
function notches(pattern,panel,allowance){
  const side=winding(flatten(panel)),marks=[]
  pattern.seams.forEach((seam,i)=>{
    for(const span of [seam.a,seam.b]){
      if(span.panel!==panel.id)continue
      const t=((span.start??0)+(span.end??1))/2
      const p=sampleEdge(panel,span.edge,t)
      const n=normal(sampleEdge(panel,span.edge,Math.max(0,t-.001)),sampleEdge(panel,span.edge,Math.min(1,t+.001)),side)
      const out=Math.max(allowance,5)
      marks.push(draw([{x:p.x-n.x*3,y:p.y-n.y*3},{x:p.x+n.x*out,y:p.y+n.y*out}],false))
      marks.push(write(p.x-n.x*9-4,p.y-n.y*9+1.5,4,'S'+(i+1)))
    }
  })
  return marks
}

function piece(pattern,panel,allowance){
  const sew=flatten(panel),cut=allowance>0?offset(sew,allowance):sew
  const xs=cut.map(p=>p.x),ys=cut.map(p=>p.y)
  const box={x:Math.min(...xs),y:Math.min(...ys),w:Math.max(...xs)-Math.min(...xs),h:Math.max(...ys)-Math.min(...ys)}
  const cx=box.x+box.w/2,cy=box.y+box.h/2
  const angle=(panel.grain||0)*Math.PI/180,gx=Math.sin(angle),gy=-Math.cos(angle)
  const half=Math.min(box.w,box.h)*.3
  const top={x:cx+gx*half,y:cy+gy*half},base={x:cx-gx*half,y:cy-gy*half}
  const head=s=>({x:top.x-gx*8+s*gy*4,y:top.y-gy*8-s*gx*4})
  const name=panel.name||panel.id
  const art=['0.35 w [] 0 d',draw(cut)]
  if(allowance>0)art.push('0.2 w [3 2] 0 d',draw(sew),'[] 0 d')
  art.push('0.25 w',draw([base,top],false),draw([head(1),top,head(-1)],false),
    write(cx+4,cy,6,name),write(cx+4,cy+7,3.5,'Cut 1 - arrow follows the fabric grain'),
    ...notches(pattern,panel,allowance))
  return {name,box,art,cut}
}

// Whether any part of the cutting line, or the inside of the piece, is on a tile.
function onTile(cut,x,y,w,h){
  const inside=p=>p.x>=x&&p.x<=x+w&&p.y>=y&&p.y<=y+h
  for(let i=0;i<cut.length;i++){
    const a=cut[i],b=cut[(i+1)%cut.length]
    const steps=Math.max(1,Math.ceil(Math.hypot(b.x-a.x,b.y-a.y)/5))
    for(let k=0;k<steps;k++)if(inside({x:a.x+(b.x-a.x)*k/steps,y:a.y+(b.y-a.y)*k/steps}))return true
  }
  const c={x:x+w/2,y:y+h/2}
  let odd=false
  cut.forEach((a,i)=>{
    const b=cut[(i+1)%cut.length]
    if((a.y>c.y)!==(b.y>c.y)&&c.x<a.x+(b.x-a.x)*(c.y-a.y)/(b.y-a.y))odd=!odd
  })
  return odd
}

export function tiles(cut,box){
  const step={x:TILE.w-TILE.overlap,y:TILE.h-TILE.overlap}
  const count=(size,tile,by)=>Math.max(1,Math.ceil((size-tile)/by)+1)
  // A millimetre of air keeps the cutting line off the edge of the tile.
  const cols=count(box.w+2,TILE.w,step.x),rows=count(box.h+2,TILE.h,step.y),found=[]
  for(let row=0;row<rows;row++)for(let col=0;col<cols;col++){
    const x=box.x-1+col*step.x,y=box.y-1+row*step.y
    if(onTile(cut,x,y,TILE.w,TILE.h))found.push({x,y,row,col,rows,cols})
  }
  return found
}

function assemble(pages){
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
  const kids=[]
  for(const body of pages){
    const stream=`q ${f(PT)} 0 0 ${f(-PT)} 0 ${f(PAGE.h*PT)} cm\n${body}\nQ`
    const id=objects.length+1
    kids.push(id+' 0 R')
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(PAGE.w*PT)} ${f(PAGE.h*PT)}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${id+1} 0 R >>`,
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`)
  }
  objects[1]=`<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${kids.length} >>`
  // Everything is ASCII, so string positions are byte positions.
  let out='%PDF-1.4\n'
  const at=objects.map((body,i)=>{
    const position=out.length
    out+=`${i+1} 0 obj\n${body}\nendobj\n`
    return position
  })
  const xref=out.length
  out+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+at.map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')
  return out+`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
}

export function patternToPDF(pattern,{allowance=10,title='Sewing pattern'}={}){
  if(!pattern?.panels?.length)throw new Error('A pattern needs panels to print.')
  const pieces=pattern.panels.map(panel=>{
    const made=piece(pattern,panel,allowance)
    return {...made,tiles:tiles(made.cut,made.box)}
  })
  const total=pieces.reduce((n,p)=>n+p.tiles.length,0)
  const cover=['0.35 w',write(20,28,8,title),
    write(20,40,4,'Print every page at 100% ("Actual size"), not "Fit to page".'),
    write(20,47,4,'Measure this square before printing the rest: each side must be 100 mm.'),
    '20 55 100 100 re S',write(52,108,5,'100 x 100 mm'),
    write(20,168,4,allowance>0?`Solid line: cut (${allowance} mm seam allowance included). Dashed line: sew.`
      :'Solid line: the sewing line. Add your own seam allowance before cutting.'),
    write(20,175,4,'Tape pages so the dotted overlap strips match. Join edges with the same S number.'),
    write(20,188,5,'Pieces'),
    ...pieces.slice(0,20).map((p,i)=>write(20,196+i*4.5,3.5,
      `${p.name}: ${Math.round(p.box.w)} x ${Math.round(p.box.h)} mm, ${p.tiles.length} page${p.tiles.length===1?'':'s'}`))]
  if(pieces.length>20)cover.push(write(20,196+20*4.5,3.5,`and ${pieces.length-20} more`))
  // The flat pieces are the finished shape; pleat folds are added by the simulation only.
  if(pattern.pleats)cover.push(write(20,32,4,'WARNING: pleat fabric is NOT included. Do not cut pleated pieces from this pattern.'))
  const pages=[cover.join('\n')]
  for(const p of pieces)for(const t of p.tiles){
    const guides=[]
    if(t.col<t.cols-1)guides.push(`${f(TILE.x+TILE.w-TILE.overlap)} ${TILE.y} m ${f(TILE.x+TILE.w-TILE.overlap)} ${TILE.y+TILE.h} l S`)
    if(t.row<t.rows-1)guides.push(`${TILE.x} ${TILE.y+TILE.h-TILE.overlap} m ${TILE.x+TILE.w} ${TILE.y+TILE.h-TILE.overlap} l S`)
    pages.push([
      write(TILE.x,14,4,`${p.name} - row ${t.row+1} of ${t.rows}, column ${t.col+1} of ${t.cols} - page ${pages.length+1} of ${total+1}`),
      '0.15 w [1 1.5] 0 d',`${TILE.x} ${TILE.y} ${TILE.w} ${TILE.h} re S`,...guides,'[] 0 d',
      `q ${TILE.x} ${TILE.y} ${TILE.w} ${TILE.h} re W n 1 0 0 1 ${f(TILE.x-t.x)} ${f(TILE.y-t.y)} cm`,
      ...p.art,'Q'
    ].join('\n'))
  }
  return assemble(pages)
}
