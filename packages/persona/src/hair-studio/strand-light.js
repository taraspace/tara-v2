// The rest field is shared by the strand material and the skin/cloth shadow
// receivers. Keep optical mass in R. G records accumulated sky depth before
// the artist's strength adjustment. BA tilt the soft light at lock edges.
export function bakeStrandLight({data,w,h,l,ox,oy,oz,scale}){
  const bytes=new Uint8Array(data.length*4)
  const plane=w*h
  function sample(x,y,z){
    if(x<=0||y<=0||z<=0||x>=w-1||y>=h-1||z>=l-1)return 0
    const i=(x|0)+w*(y|0)+plane*(z|0)
    const u=x-(x|0),v=y-(y|0),f=z-(z|0)
    const near=(1-v)*(data[i]*(1-u)+data[i+1]*u)+v*(data[i+w]*(1-u)+data[i+w+1]*u)
    const far=(1-v)*(data[i+plane]*(1-u)+data[i+plane+1]*u)+
      v*(data[i+plane+w]*(1-u)+data[i+plane+w+1]*u)
    return near*(1-f)+far*f
  }
  for(let z=0,i=0;z<l;z++)for(let y=0;y<h;y++)for(let x=0;x<w;x++,i++){
    const k=i*4
    bytes[k]=Math.min(255,128*data[i]+.5)
    bytes[k+2]=bytes[k+3]=128
    if(!x||!y||!z||x+1===w||y+1===h||z+1===l)continue
    // Ignore the empty space outside the trilinear support of the hair.
    if(!data[i]&&!data[i-1]&&!data[i+1]&&!data[i-w]&&!data[i+w]&&!data[i-plane]&&!data[i+plane])continue
    const px=ox+x/scale,pz=oz+z/scale-.01,py=Math.max(0,oy+y/scale-1.61)
    const up=py+.55*Math.sqrt(px*px+py*py+pz*pz)+1e-7
    const r=1/Math.sqrt(px*px+up*up+pz*pz)
    const dx=px*r,dy=up*r,dz=pz*r
    const depth=.56*sample(x+.32*dx,y+.32*dy,z+.32*dz)+sample(x+1.12*dx,y+1.12*dy,z+1.12*dz)
      +1.38*sample(x+2.35*dx,y+2.35*dy,z+2.35*dz)+1.84*sample(x+3.9*dx,y+3.9*dy,z+3.9*dz)
      +2.25*sample(x+6*dx,y+6*dy,z+6*dz)
    bytes[k+1]=Math.round(255*depth/(1+depth))
    const gx=data[i-1]-data[i+1],gz=data[i-plane]-data[i+plane]
    bytes[k+2]=Math.max(0,Math.min(255,128.5+330*gx))
    bytes[k+3]=Math.max(0,Math.min(255,128.5+330*gz))
  }
  return bytes
}
