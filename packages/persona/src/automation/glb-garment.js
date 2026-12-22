import {CommandError} from './errors.js'
import {ready} from './garment-import.js'
import {maxBytes} from './glb-garment-protocol.js'
import {versionOf} from './outfit.js'

const maxEncoded=Math.ceil(maxBytes/3)*4
const transfers=new WeakMap()

// The shared collect() helper has a fixed 32 MB native-garment ceiling. Keep
// its single-transfer discipline here, but use the UI's 128 MB GLB ceiling.
function collect(transfer,{s,origin},{version,format,id,region,chunk}){
  const {offset,data,final}=chunk
  const key=JSON.stringify([version,format,id,region])
  const upload=offset?transfers.get(transfer):{key,s,origin,parts:[],offset:0,chunks:0}
  transfers.delete(transfer)
  if(upload?.key!==key||upload.s!==s||upload.origin!==origin||upload.offset!==offset)
    throw new CommandError('GLB upload changed or interrupted. Start again at offset 0.')
  upload.offset+=data.length
  upload.chunks++
  if(upload.offset>maxEncoded||upload.chunks>8192)
    throw new CommandError('Use a GLB file up to 128 MB and no more than 8192 chunks.')
  if(!final&&data.endsWith('='))throw new CommandError('Only the final chunk can contain base64 padding.')
  upload.parts.push(data)
  if(!final){
    transfers.set(transfer,upload)
    return {version,nextOffset:upload.offset}
  }
  if(upload.offset%4)throw new CommandError('Incomplete GLB upload. Supply the full base64 file.')
  const binary=atob(upload.parts.join(''))
  if(binary.length>maxBytes)throw new CommandError('Choose a GLB garment file up to 128 MB.')
  const bytes=new Uint8Array(binary.length)
  for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i)
  return bytes
}

function receipt(ctx,args,fileName,{version,nextOffset,final}){
  const attachment=final?ctx.s.attachments?.[args.slot]:null
  const details=attachment?.info&&typeof attachment.info==='object'?attachment.info:attachment
  const meshes=Number.isInteger(details?.meshes)&&details.meshes>=0?details.meshes:0
  const vertices=Number.isInteger(details?.vertices)&&details.vertices>=0?details.vertices:0
  const name=attachment?.name||fileName
  let info='GLB upload in progress. No garment has been committed.'
  if(final){
    info=`Fitted ${name} as ${args.slot} with ${args.fit} fit.`
    info+=meshes?` ${meshes} meshes, ${vertices} vertices.`:' Mesh counts unavailable.'
  }
  return {
    meshes,vertices,slot:args.slot,fit:args.fit,name,version,
    ...(nextOffset!==undefined&&{nextOffset}),info
  }
}

export async function run(ctx,name,args,{signal,progress,guard,files,transfer=ctx}){
  const fileName=args.name||'garment.glb'
  try{
    const version=versionOf(ctx)
    ready(ctx,version)
    const bytes=collect(transfer,ctx,{
      version,format:'glb',id:fileName,region:args.slot+':'+args.fit,chunk:args.chunk
    })
    if(!(bytes instanceof Uint8Array))
      return receipt(ctx,args,fileName,{version,nextOffset:bytes.nextOffset,final:false})

    signal.throwIfAborted()
    guard()
    ready(ctx,version)
    progress('Fitting GLB garment…')
    await ctx.addGarment(args.slot,{
      name:fileName,size:bytes.length,arrayBuffer:()=>Promise.resolve(bytes.buffer)
    },args.fit)
    signal.throwIfAborted()
    if(ctx.s.attachments&&!ctx.s.attachments[args.slot])
      throw new CommandError('The editor could not fit this GLB. Check the file and editor warnings.')
    return receipt(ctx,args,fileName,{version:versionOf(ctx),final:true})
  }catch(error){
    transfers.delete(transfer)
    signal.throwIfAborted()
    if(error instanceof CommandError)throw error
    throw new CommandError('Could not import the GLB garment. Use an embedded GLB 2.0 file and upload again from offset 0.')
  }
}
