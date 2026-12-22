// Only the encoded diagnostic crosses the editor bridge. Keep it separate
// from the artist's matched portraits and label it as candidate evidence.
export function orbitImage({angles},tiles,live){
  const canvas=document.createElement('canvas'),tile=document.createElement('canvas')
  const w=220,h=244
  canvas.width=w*7
  canvas.height=h*6+70
  tile.width=tile.height=320
  const pen=canvas.getContext('2d'),source=tile.getContext('2d')
  pen.fillStyle='#10151c'
  pen.fillRect(0,0,canvas.width,canvas.height)
  pen.fillStyle='#fff'
  pen.font='600 23px system-ui'
  pen.fillText((live?'Current head':'Fit candidate')+'  /  scan depth difference',16,31)
  pen.font='16px system-ui'
  pen.fillStyle='#aec0d1'
  pen.fillText('Orthographic views   ·   yaw / elevation   ·   silhouette overlap   ·   8 mm color limit   ·   single-surface pixels shown at full color',16,57)
  for(const [i,text,color] of [[0,'Closer / extra','#ff5945'],[1,'Aligned','#4dc399'],[2,'Farther / missing','#609aff']]){
    pen.fillStyle=color
    pen.fillText(text,1050+150*i,32)
  }
  angles.forEach(({yaw,tilt,iou,clipped},i)=>{
    const x=i%7*w,y=Math.floor(i/7)*h+70
    source.putImageData(new ImageData(tiles[i],320,320),0,0)
    pen.fillStyle='#1b222b'
    pen.fillRect(x+2,y+2,w-4,h-4)
    pen.drawImage(tile,x,y,w,w)
    pen.fillStyle=clipped||iou==null?'#ffc47b':'#eef4ff'
    pen.fillText(yaw+'° / '+tilt+'°    '+(clipped?'Clipped':iou==null?'No data':(100*iou).toFixed(1)+'%'),x+13,y+h-11)
  })
  return {mimeType:'image/png',data:canvas.toDataURL().split(',')[1]}
}
