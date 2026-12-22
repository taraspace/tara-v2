import {problem} from '../project-file.js'
import {hairstylesFolder,validHairstyle,hairstylePreview,hairstyleRows,hairstyleLimit,checkHairstyle,
  hairstyleBytes,hairstyleChanged} from '../hairstyles.js'

// The connected Projects handle is the only source of authority here.
// Do not create directories, request permissions, or use a native route.
async function directory(root){
  let dir
  try{dir=await root.getDirectoryHandle(hairstylesFolder)}
  catch(e){if(e.name==='NotFoundError')return;throw e}
  const path=await root.resolve(dir)
  if(dir.kind!=='directory'||path?.length!==1||path[0]!==hairstylesFolder)
    throw problem(403,'Choose a local Hairstyles folder.')
  return dir
}

async function inspect(dir,name){
  try{
    const handle=await dir.getFileHandle(name)
    const path=await dir.resolve(handle)
    if(handle.kind!=='file'||path?.length!==1||path[0]!==name)return
    return await handle.getFile()
  }catch(e){if(!['NotFoundError','TypeMismatchError','NotReadableError'].includes(e.name))throw e}
}

// A File exposes a metadata snapshot without reading its contents. Keep
// the directory ID separate, since different folders can hold the same file.
const metadata=file=>file&&({updated:file.lastModified,size:file.size,version:file.lastModified+':'+file.size})

export async function listHairstyles({projects,id}){
  const dir=await directory(projects)
  if(!dir)return []
  return hairstyleRows(dir.keys(),async name=>metadata(await inspect(dir,name)),id)
}

export async function readHairstyle({projects},{file,version},preview){
  if(!validHairstyle(file))throw problem(400,'Choose a valid .hair filename.')
  const dir=await directory(projects)
  if(!dir)throw problem(404,'Hairstyles folder not found.')
  const style=await inspect(dir,file)
  checkHairstyle(metadata(style),version)
  const selected=preview?await inspect(dir,hairstylePreview(file)):style
  if(!selected)throw problem(404,'Hairstyle thumbnail not found.')
  if(selected.size>hairstyleLimit(preview))throw problem(413,'Hairstyle file too large.')
  const bytes=new Uint8Array(await selected.arrayBuffer())
  if(bytes.byteLength!==selected.size)throw hairstyleChanged()
  checkHairstyle(metadata(await inspect(dir,file)),version)
  return hairstyleBytes(bytes,preview)
}
