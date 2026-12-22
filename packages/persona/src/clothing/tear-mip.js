// One level of RGBA8 box filtering. Slice by rows so unpacking a new
// stocking doesn't monopolize an interactive frame.
export async function tearMip(bytes,width,yieldRows){
  const mip=new Uint8Array(bytes.length/4),stride=width*4
  for(let row=0,d=0;row<bytes.length;row+=stride*2){
    if(row%(stride*128)===0&&yieldRows&&!await yieldRows())return null
    for(let i=row;i<row+stride;i+=8)for(let c=i;c<i+4;c++)
      mip[d++]=(bytes[c]+bytes[c+4]+bytes[c+stride]+bytes[c+stride+4]+2)>>2
  }
  return mip
}
