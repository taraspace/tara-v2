// Optional PIG1 suffix on the local SHF1 transfer only. A little-endian
// 20-byte header and two bytes per original row. No photograph, mask or
// lighting map. The application and Companion validate the same boundaries.
export const maxPigmentBytes=20+2*32768

function luminance(rgb){
  const channel=shift=>{
    const c=((rgb>>shift)&255)/255
    return c<=.04045?c/12.92:((c+.055)/1.055)**2.4
  }
  return .2126*channel(16)+.7152*channel(8)+.0722*channel(0)
}

export function readPortraitPigment(view,offset,count,steps){
  if(view.byteLength===offset)return
  const invalid=()=>{throw Error('Invalid SAFE-Hair portrait colors.')}
  if(!Number.isSafeInteger(offset)||offset<0||!Number.isInteger(count)||count<480||count>32768||
     (steps!==48&&steps!==64)||view.byteLength!==offset+20+count*2||
     view.getUint32(offset,true)!==0x31474950||view.getUint16(offset+16,true)!==count)invalid()
  const base=view.getUint32(offset+4,true),root=view.getUint32(offset+8,true),accent=view.getUint32(offset+12,true)
  const length=view.getUint8(offset+18),feather=view.getUint8(offset+19),light=luminance(base)
  if(base>0xffffff||!root||root>0xffffff||accent>0xffffff||length<4||length>65||feather<6||feather>52||
     light<.1||luminance(root)>.45*light||luminance(accent)>.92*light)invalid()
  const rows=new Uint8Array(view.buffer,view.byteOffset+offset+20,count*2)
  let roots=0,seen=0,dark=0,total=0
  for(let i=0;i<rows.length;i+=2){
    const mm=rows[i],weight=rows[i+1]
    // Zero means unobserved. A known tint uses 1..255 for 0..100%.
    if(mm&&(mm<4||mm>65)||weight&&!accent)invalid()
    if(mm){roots++;total+=mm}
    if(weight)seen++
    if(weight>1)dark++
  }
  // The header contains the mean of the accepted millimetre samples.
  if(roots<24||2*Math.abs(total-length*roots)>roots||accent&&(dark<12||dark>.4*seen))invalid()
  const hex=x=>'#'+x.toString(16).padStart(6,'0')
  return {color:hex(base),rootColor:hex(root),accent:accent?hex(accent):undefined,length,feather,rows}
}
