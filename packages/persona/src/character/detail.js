import {readArray} from './arrays.js'

export function detailPredictor(mean,axes,inputs){
  const n=mean.length,rank=axes.length/n,count=inputs.length/rank
  if(!Number.isSafeInteger(rank)||rank<=0||!Number.isSafeInteger(count)||count<=0||
     !mean.every(Number.isFinite)||!inputs.every(Number.isFinite))throw Error('Invalid detail model')
  function evaluate(index){
    if(!Number.isInteger(index)||index<0||index>=count)throw Error('Unknown detail option')
    const out=Float64Array.from(mean)
    for(let k=0;k<rank;k++){
      const gain=inputs[index*rank+k]
      for(let j=0,t=k*n;j<n;j++)out[j]+=gain*axes[t+j]
    }
    return Float32Array.from(out)
  }
  return {evaluate,count}
}

export function attachDetail(head,body,info,bytes){
  const get=name=>readArray(bytes,info[name])
  const model=id=>detailPredictor(get(id+'Mean'),get(id+'Axes'),get(id+'Inputs'))
  const skin=model('skin'),lash=model('lash')
  const ids=get('active'),gains=get('response')
  const size=head.mask.length
  if(ids.length!==gains.length||ids.some(i=>i>=size)||get('skinMean').length!==ids.length*3||
     get('lashMean').length!==head.assetLashes.length||!gains.every(Number.isFinite))
    throw Error('Detail dimensions do not match character')
  const adjacent=Array.from({length:size},()=>new Set())
  const q=body.quads
  for(let i=0;i<body.headEnd/6*4;i+=4)for(let j=0;j<4;j++){
    const a=q[i+j],b=q[i+(j+1)%4]
    adjacent[a].add(b)
    adjacent[b].add(a)
  }
  const row=new Uint32Array(size+1)
  for(let i=0;i<size;i++)row[i+1]=row[i]+adjacent[i].size
  const col=new Uint16Array(row[size])
  for(let i=0;i<size;i++)col.set([...adjacent[i]].sort((a,b)=>a-b),row[i])
  const variant=new Float32Array(lash.count*head.assetLashes.length)
  for(let i=0;i<lash.count;i++)variant.set(lash.evaluate(i),i*head.assetLashes.length)
  Object.assign(head,{reliefModel:skin,reliefCount:skin.count,reliefIds:ids,reliefMask:gains,reliefIndex:col,reliefRow:row,
    lashModes:variant,lashModesScale:new Float32Array(lash.count).fill(1)})
}
