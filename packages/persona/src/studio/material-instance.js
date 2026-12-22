// Data-only reader for tagged, editor-side MaterialInstanceConstant
// packages. The browser never loads a referenced package, shader or URL.
const invalid=()=>{throw Error('Choose an uncooked UE 5.9 material instance with tagged parameters.')}
const check=ok=>{if(!ok)invalid()}
const utf8=new TextDecoder('utf-8',{fatal:true})
const wide=new TextDecoder('utf-16le',{fatal:true})
const limit=32*1024*1024
export const materialFileLimit=limit
export function readInstance(input){
  const bytes=input instanceof Uint8Array?input:new Uint8Array(input)
  const n=bytes.length
  check(n>128&&n<=limit)
  const view=new DataView(bytes.buffer,bytes.byteOffset,n)
  function span(p,len){
    check(Number.isSafeInteger(p)&&p>=0&&len>=0&&p+len<=n)
    return p
  }
  const i=p=>view.getInt32(span(p,4),true)
  const num=p=>{
    const x=view.getFloat32(span(p,4),true)
    check(Number.isFinite(x)&&Math.abs(x)<=1e7)
    return x
  }
  const u64=p=>{check(i(p+4)===0);return i(p)}
  check(view.getUint32(0,true)===0x9e2a83c1&&[-9,-8].includes(i(4)))
  const v=i(4)===-9?0x30:0x18
  check(i(v)>=0&&i(v)<4096)
  let h=(i(4)===-9?0x34:0x20)+i(v)*20
  h+=i(h)+8
  const count=i(h)
  check(count>0&&count<=200000)
  let cursor=i(h+4)
  const names=[]
  for(let j=0;j<count;j++){
    const k=i(cursor),width=k<0?2:1,len=Math.abs(k)*width
    check(len>0&&len<=4096)
    const p=span(cursor+4,len)
    check(bytes[p+len-1]===0)
    names.push((width===2?wide:utf8).decode(bytes.subarray(p,p+len-width)))
    cursor+=len+8
  }
  const name=p=>{
    const idx=i(p),num=i(p+4)
    check(idx>=0&&idx<count&&num>=0)
    return names[idx]+(num?'_'+(num-1):'')
  }
  const table=h+28+i(h+16)
  const ec=i(table),ep=i(table+4),ic=i(table+8),ip=i(table+12)
  check(ec>0&&ec<32768&&ic>0&&ic<65536&&ep===ip+40*ic)
  span(ip,40*ic);span(ep,112*ec)
  function reference(idx){
    if(!idx)return null
    check(idx<0&&idx>=-ic)
    const entry=ip+(-1-idx)*40,object=name(entry+20),parent=i(entry+16)
    check(parent<=0&&parent>=-ic)
    return {type:name(entry+8),name:object,path:parent?name(ip+(-1-parent)*40+20)+'.'+object:object}
  }
  const entries=[]
  for(let k=0;k<ec;k++){
    const e=ep+k*112,idx=i(e)
    if(idx>=0)continue
    const cls=reference(idx)
    if(cls.type==='Class'&&cls.name==='MaterialInstanceConstant')entries.push(e)
  }
  check(entries.length===1)
  const e=entries[0],start=u64(e+36),len=u64(e+28)
  span(start,len)
  check(start>=ep+112*ec&&bytes[start]===0)
  const result={asset:name(e+16),parent:null,parameters:{},textures:{}}
  const tag=(p,end)=>{
    const key=name(p)
    p+=8
    if(key==='None')return {end:p}
    let pending=1
    const types=[]
    while(pending){
      const fields=i(p+8)
      check(fields>=0&&fields<40&&types.length<48)
      types.push(name(p));pending+=fields-1
      p+=12
    }
    const size=i(p),flags=bytes[span(p+4,1)]
    check((flags&~25)===0&&size>=0)
    p+=5+(flags&1?4:0)
    check(p+size<=end)
    return {key,types,start:p,end:p+size,size}
  }
  function fields(p,end,emit){
    for(let j=0;j<16384&&p<end;j++){
      const t=tag(p,end)
      if(!t.key)return t.end
      emit(t)
      p=t.end
    }
    invalid()
  }
  function array(t,kind){
    check(t.types[0]==='ArrayProperty'&&t.types[2]===kind+'ParameterValue')
    const count=i(t.start)
    check(count>=0&&count<=2048)
    let p=t.start+4
    for(let a=0;a<count;a++){
      let key,value
      p=fields(p,t.end,item=>{
        const q=item.start
        if(item.key==='ParameterInfo'){
          const info=tag(q,item.end)
          check(info.key==='Name'&&info.types[0]==='NameProperty'&&info.size===8)
          key=name(info.start)
        }
        if(item.key==='ParameterValue'){
          if(kind==='Scalar'){check(item.types[0]==='FloatProperty'&&item.size===4);value=num(q)}
          if(kind==='Vector'){check(item.types[1]==='LinearColor'&&item.size===16);value=[0,4,8,12].map(offset=>num(q+offset))}
          if(kind==='Texture'){check(item.types[0]==='ObjectProperty'&&item.size===4);value=reference(i(q))?.path??null}
        }
      })
      check(key&&key.length<=512&&value!==undefined&&!['prototype','constructor','__proto__'].includes(key))
      const entries=kind==='Texture'?result.textures:result.parameters
      if(Object.hasOwn(entries,key))throw Error('Layered materials with duplicate parameter names require an Unreal bake.')
      entries[key]=value
    }
    check(p===t.end)
  }
  fields(start+1,start+len,t=>{
    if(t.key==='Parent'){
      check(t.types[0]==='ObjectProperty'&&t.size===4)
      result.parent=reference(i(t.start))?.path??null
    }
    const match=/^(Scalar|Vector|Texture)ParameterValues$/.exec(t.key)
    if(match)array(t,match[1])
  })
  check(result.asset&&result.parent)
  return result
}
