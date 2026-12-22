import {layout} from '../conform/topology.js'
import {bitmap,textureSlots} from '../studio/overrides.js'
import {paintChart} from './paint-transfer.js'
import {transferPlan} from './texture-transfer.js'

function planFor(body,template,tile,size){
  const {base,triangles,headEnd,indices,uv}=body
  const start=tile?headEnd:0,end=tile?triangles.length:headEnd
  const source=paintChart(template,triangles,start,end,tile)
  const target={indices:indices.subarray(start,end),uv:Float32Array.from(uv,(x,i)=>i%2?x:2*x-tile)}
  return transferPlan(source,target,size,4,null,{positions:base,triangles:triangles.subarray(start,end)})
}

// Keep original assets and project files intact. Publish new attachment
// references together only when every image has been saved successfully.
export async function migrateTextureMaps(body,state,read,save){
  const pending=textureSlots.filter(k=>state.attachments[k]&&!state.attachments[k].chart)
  if(!pending.length)return
  const template=await layout('combined')
  const updates={}
  for(const tile of [0,1]){
    let plan,previous
    for(const slot of pending){
      if(Number(slot.startsWith('mapBody'))!==tile)continue
      const file=state.attachments[slot]
      const image=await bitmap(await read(file.id))
      const {width,height}=image
      const size=Math.max(512,Math.min(4096,Math.max(width,height)))
      const canvas=document.createElement('canvas')
      canvas.width=width;canvas.height=height
      const ctx=canvas.getContext('2d',{willReadFrequently:true})
      try{ctx.drawImage(image,0,0)}finally{image.close()}
      const {data}=ctx.getImageData(0,0,width,height)
      if(previous!==size){
        plan=planFor(body,template,tile,size)
        previous=size
      }
      const collar=slot.startsWith('mapChest')
      const out=plan({data,size:width,height,channels:4,collar,
        normal:slot.endsWith('Normal'),directX:state.look.textureDirectX})
      canvas.width=canvas.height=size
      ctx.putImageData(new ImageData(new Uint8ClampedArray(out.data.buffer),size,size),0,0)
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'))
      canvas.width=canvas.height=1
      if(!blob||blob.size>40e6)throw Error('Cannot save converted texture '+slot)
      const name=(file.name||slot).replace(/\.[^.]*$/,'')+'.png'
      updates[slot]=await save(new Uint8Array(await blob.arrayBuffer()),name,{width:size,height:size,chart:'petite-v1',collar})
    }
  }
  Object.assign(state.attachments,updates)
}
