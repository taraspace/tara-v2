// DNA generation 2, version 5. All lengths, offsets, indices and floats
// in a DNA file are big endian. Never trust an imported vector's length.
const encode=new TextEncoder()
const decode=new TextDecoder('utf-8',{fatal:true})
export const FILE_LIMIT=32*1024*1024
export function requireDNA(ok,message){
  if(!ok)throw new Error('Body DNA · '+message)
}
export function equalBytes(a,b){
  if(a.length!==b.length)return false
  for(let i=0;i<a.length;i++)if(a[i]!==b[i])return false
  return true
}
export async function fileBytes(input){
  if(typeof input?.arrayBuffer==='function'){
    requireDNA(input.size>0&&input.size<=FILE_LIMIT,'Choose a body DNA file under 32 MB.')
    input=await input.arrayBuffer()
  }
  const bytes=ArrayBuffer.isView(input)?new Uint8Array(input.buffer,input.byteOffset,input.byteLength):
    input instanceof ArrayBuffer?new Uint8Array(input):null
  requireDNA(bytes&&bytes.byteLength>0&&bytes.byteLength<=FILE_LIMIT,'Choose a body DNA file under 32 MB.')
  return bytes
}

export class Reader{
  constructor(bytes){
    this.bytes=bytes
    this.view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
    this.p=0
  }
  take(size){
    const end=this.p+size
    requireDNA(end<=this.bytes.length,'Truncated or damaged file.')
    const begin=this.p
    this.p=end
    return this.bytes.subarray(begin,end)
  }
  u16(){
    const p=this.p
    this.p+=2
    if(this.p>this.bytes.length)throw new Error('Body DNA · Missing 16-bit value.')
    return this.view.getUint16(p)
  }
  u32(){
    const p=this.p
    this.p+=4
    if(this.p>this.bytes.length)throw new Error('Body DNA · Missing 32-bit value.')
    return this.view.getUint32(p)
  }
  float(limit=1e4){
    const p=this.p
    this.p+=4
    if(this.p>this.bytes.length)throw new Error('Body DNA · Missing float.')
    const value=this.view.getFloat32(p)
    requireDNA(Math.abs(value)<=limit,'Invalid coordinate, weight or rotation.')
    return value
  }
  text(max=1024){
    const size=this.u32()
    requireDNA(size<=max,'Text entry exceeds the safety limit.')
    return decode.decode(this.take(size))
  }
  expect(n,what='vector'){
    requireDNA(this.u32()===n,'Wrong '+what+' count.')
  }
  xyz(n,limit=1e4){
    const data=new Float32Array(n*3)
    for(let j=0;j<3;j++){
      this.expect(n,'XYZ coordinate')
      for(let i=j;i<data.length;i+=3)data[i]=this.float(limit)
    }
    return data
  }
  done(){
    requireDNA(this.p===this.bytes.length,'Unexpected bytes at end of layer.')
  }
}

export class Writer{
  constructor(size=1024){
    this.bytes=new Uint8Array(size)
    this.view=new DataView(this.bytes.buffer)
    this.p=0
  }
  grow(n){
    if(n+this.p<=this.bytes.length)return
    requireDNA(n+this.p<=FILE_LIMIT,'Result too large.')
    const next=new Uint8Array(Math.max(this.bytes.length*2,this.p+n))
    next.set(this.bytes)
    this.bytes=next
    this.view=new DataView(next.buffer)
  }
  raw(b){this.grow(b.length);this.bytes.set(b,this.p);this.p+=b.length}
  u16(n){this.grow(2);this.view.setUint16(this.p,n);this.p+=2}
  u32(n){this.grow(4);this.view.setUint32(this.p,n);this.p+=4}
  float(v){this.grow(4);this.view.setFloat32(this.p,v);this.p+=4}
  text(t){const x=encode.encode(t);this.u32(x.length);this.raw(x)}
  xyz(v,ids){
    const n=ids?ids.length:v.length/3
    this.grow(12*n+12)
    for(let c=0;c<3;c++){
      this.u32(n)
      for(let i=0;i<n;i++)this.float(v[(ids?ids[i]:i)*3+c])
    }
  }
  result(){return this.bytes.subarray(0,this.p)}
}

export function directory(bytes){
  const r=new Reader(bytes)
  requireDNA(decode.decode(r.take(3))==='DNA','This is not an Epic DNA file.')
  const version=r.u16()+'.'+r.u16()
  requireDNA(version==='2.5','Expected MetaHuman body DNA 2.5. Received '+version+'.')
  const count=r.u32(),layers=new Map()
  requireDNA(count>=4&&count<=32,'Invalid section count.')
  const spans=[]
  for(let i=0;i<count;i++){
    const key=decode.decode(r.take(4)),revision=r.u32(),offset=r.u32(),size=r.u32()
    requireDNA(!layers.has(key)&&/^[a-z0-9]{4}$/.test(key),'Repeated or invalid section.')
    requireDNA(offset>=11+16*count&&offset+size<=bytes.length,'Invalid section offset.')
    spans.push([offset,offset+size])
    layers.set(key,{key,revision,payload:bytes.subarray(offset,offset+size)})
  }
  spans.sort((a,b)=>a[0]-b[0])
  for(let i=1;i<spans.length;i++)requireDNA(spans[i-1][1]<=spans[i][0],'Overlapping sections.')
  for(const key of ['desc','defn','bhvr','geom']){
    requireDNA(layers.get(key)?.revision===0x10001,'Missing or incompatible '+key+' layer.')
  }
  return {version,layers}
}
export function assemble(parts,values){
  let offset=11+16*Object.keys(parts).length
  const w=new Writer(offset+Object.keys(parts).reduce((sum,key)=>sum+values[key].length,0))
  w.raw(encode.encode('DNA'))
  w.u16(2);w.u16(5);w.u32(Object.keys(parts).length)
  for(const [key,rev]of Object.entries(parts)){
    w.raw(encode.encode(key));w.u32(rev);w.u32(offset);w.u32(values[key].length)
    offset+=values[key].length
  }
  for(const key of Object.keys(parts))w.raw(values[key])
  return w.result()
}

export function descriptor(data,expectedLods=4){
  const r=new Reader(data)
  const name=r.text(4096),identity=r.take(6),n=r.u32(),meta=new Map()
  requireDNA(n<=256,'Too many descriptor fields.')
  for(let i=0;i<n;i++){
    const key=r.text(),value=r.text(1024*1024)
    requireDNA(!meta.has(key),'Repeated metadata field.')
    meta.set(key,value)
  }
  const start=r.p
  const units=[r.u16(),r.u16()],axes=[r.u16(),r.u16(),r.u16()]
  const lods=r.u16(),first=r.u16(),complexity=r.text(),database=r.text()
  requireDNA(units.join()==='0,0'&&axes.join()==='0,2,4','Expected centimetres, degrees and Y-up coordinates.')
  requireDNA(lods===expectedLods&&first===0,expectedLods===8?'Expected all eight face LODs.':'This editor needs four body LODs including LOD 0.')
  r.done()
  return {name,identity,meta,units,axes,lods,complexity,database,settings:data.subarray(start)}
}
export function writeDescriptor(source,name,metadata,expectedLods=4){
  const {identity,settings}=descriptor(source,expectedLods)
  const w=new Writer()
  w.text(name)
  w.raw(identity)
  w.u32(metadata.size)
  for(const [key,value] of metadata){w.text(key);w.text(value)}
  w.raw(settings)
  return w.result()
}
