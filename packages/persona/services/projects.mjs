import {createHash,randomUUID} from 'node:crypto'
import {constants} from 'node:fs'
import {link,lstat,mkdir,open,readdir,rename,unlink,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {humanoitPaths} from './humanoit-home.mjs'
import {unzipSync} from 'fflate'

import {validateGlb,validAsset,valid,validate,thumbnail,limit,extensions,problem,conflict} from '../src/platform/project-file.js'
import {hairstylesFolder,validHairstyle,hairstylePreview,hairstyleRows,hairstyleLimit,checkHairstyle,
  hairstyleBytes,hairstyleChanged} from '../src/platform/hairstyles.js'
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
// On Windows a path stat can report device 0 where the same open file
// reports its volume serial. A trip to the shelf must not age the book.
const version=s=>digest([process.platform==='win32'?0:s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs].join(':'))
const metadata=(file,s,hasThumbnail)=>({
  file,name:file.replace(extensions,''),updated:Number(s.mtimeMs),size:Number(s.size),version:version(s),hasThumbnail
})
async function inspect(dir,file,read=false){
  const handle=await open(join(dir,file),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  try{
    const s=await handle.stat({bigint:true})
    if(!s.isFile())throw problem(404,'Project not found.')
    if(read&&s.size>limit)throw problem(413,'Choose a project under 256 MB.')
    // The ZIP directory contains all member names. Inspect only the tail
    // for the file picker, without inflating every character in the folder.
    const size=Number(s.size)
    const bytes=read?await handle.readFile():Buffer.alloc(Math.min(size,65536))
    if(!read)await handle.read(bytes,0,bytes.length,size-bytes.length)
    if(read&&version(s)!==version(await handle.stat({bigint:true})))throw conflict()
    return {row:metadata(file,s,bytes.includes('thumbnail.jpg')),bytes}
  }finally{await handle.close()}
}

async function list(dir){
  const projects=[]
  for(const entry of await readdir(dir,{withFileTypes:true})){
    if(!entry.isFile()||!valid(entry.name))continue
    try{projects.push((await inspect(dir,entry.name)).row)}
    catch(e){if(!['ENOENT','ELOOP'].includes(e.code))throw e}
  }
  return projects.sort((a,b)=>b.updated-a.updated||a.file.localeCompare(b.file))
}

async function hairstyles(root,file,preview,expected){
  const dir=join(root,hairstylesFolder)
  const listing=file===null&&!preview
  if(!listing&&!validHairstyle(file))throw problem(400,'Choose a valid .hair filename.')
  // Discovery is strictly read-only, including when the folder is absent.
  for(const path of [root,dir]){
    let stat
    try{stat=await lstat(path)}
    catch(e){
      if(e.code!=='ENOENT')throw e
      if(listing)return {hairstyles:[]}
      throw problem(404,'Hairstyles folder not found.')
    }
    if(!stat.isDirectory())throw problem(403,'Use a local Hairstyles folder.')
  }
  async function inspectStyle(name){
    try{
      const s=await lstat(join(dir,name),{bigint:true})
      if(s.isFile())return {size:Number(s.size),updated:Number(s.mtimeMs),version:version(s)}
    }catch(e){if(!['ENOENT','ELOOP','EACCES'].includes(e.code))throw e}
  }
  if(listing)return {hairstyles:await hairstyleRows(await readdir(dir),inspectStyle)}
  const style=await inspectStyle(file)
  checkHairstyle(style,expected)
  const name=preview?hairstylePreview(file):file
  const selected=preview?await inspectStyle(name):style
  if(!selected)throw problem(404,'Hairstyle thumbnail not found.')
  const handle=await open(join(dir,name),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  try{
    const stat=await handle.stat({bigint:true})
    if(!stat.isFile())throw problem(404,'Hairstyle file not found.')
    if(stat.size>hairstyleLimit(preview))throw problem(413,'Hairstyle file too large.')
    if(version(stat)!==selected.version)throw hairstyleChanged()
    const bytes=Buffer.alloc(Number(stat.size))
    for(let pos=0;pos<bytes.length;){
      const {bytesRead}=await handle.read(bytes,pos,bytes.length-pos,pos)
      if(!bytesRead)throw hairstyleChanged()
      pos+=bytesRead
    }
    if(version(stat)!==version(await handle.stat({bigint:true})))throw hairstyleChanged()
    checkHairstyle(await inspectStyle(file),expected)
    return hairstyleBytes(bytes,preview)
  }finally{await handle.close()}
}

async function save(dir,file,expected,bytes){
  const exporting=file.endsWith('.glb')
  if(exporting){
    if(expected)throw problem(409,'GLB exports require a new filename.')
    validateGlb(file,bytes)
  }
  const hasThumbnail=!exporting&&await validate(bytes,digest)
  const dest=join(dir,file),tmp=join(dir,'.'+randomUUID()+'.tmp')
  await writeFile(tmp,bytes,{flag:'wx',mode:0o600,flush:true}).catch(async e=>{
    if(e.code!=='EEXIST')await unlink(tmp).catch(()=>{})
    throw e
  })
  try{
    if(expected){
      // Dev and preview can be running together. Serialize the version
      // check and replacement across processes using an exclusive link.
      const lock=join(dir,'.'+digest(file.normalize().toLowerCase())+'.lock')
      await link(tmp,lock)
      try{
        const s=await lstat(dest,{bigint:true}).catch(e=>{if(e.code==='ENOENT')throw conflict();throw e})
        if(!s.isFile()||version(s)!==expected)throw conflict()
        await rename(tmp,dest)
      }finally{await unlink(lock)}
    }else{
      // Publish the complete file only if the name is still free.
      await link(tmp,dest)
      await unlink(tmp)
    }
    return metadata(file,await lstat(dest,{bigint:true}),hasThumbnail)
  }catch(e){
    if(e.code==='EEXIST')throw problem(409,'That project name is already in use. Choose a different name.')
    throw e
  }finally{await unlink(tmp).catch(()=>{})}
}

export function projectMiddleware(dir=humanoitPaths().projects){
  return async(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    const json=(value,status=200)=>{
      res.writeHead(status,{'Content-Type':'application/json'})
      res.end(JSON.stringify(value))
    }
    try{
      const {host,origin}=req.headers
      const local=/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host)&&
        ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
      const url=new URL(req.url,'http://localhost')
      const file=url.searchParams.get('file')
      const preview=url.searchParams.get('thumbnail')==='1'&&req.method==='GET'
      const image=url.pathname==='/'&&preview&&req.headers['sec-fetch-site']==='same-origin'&&req.headers['sec-fetch-dest']==='image'
      if(!local||(!image&&req.headers['x-humanoit']!=='projects')||
        ((origin!==undefined||req.method!=='GET')&&origin!==(req.socket.encrypted?'https://':'http://')+host))
        throw problem(403,'Use the local Humanoit editor.')
      if(url.pathname==='/hairstyles'){
        if(req.method!=='GET')throw problem(405,'The Hairstyles folder is read-only.')
        const result=await hairstyles(dir,file,preview,req.headers['x-project-version'])
        if(file===null)return json(result)
        res.setHeader('Content-Type',preview?'image/jpeg':'application/octet-stream')
        return res.end(result)
      }
      if(url.pathname!=='/')throw problem(404,'Unknown project request.')
      const listing=req.method==='GET'&&file===null&&!preview
      const exporting=req.method==='POST'&&file?.endsWith('.glb')&&validAsset(file)
      const mesh=req.method==='GET'&&!preview&&url.searchParams.get('mesh')==='1'
      if(mesh&&!validAsset(file))throw problem(400,'Choose an OBJ or GLB filename.')
      if(!mesh&&!listing&&!exporting&&!valid(file))throw problem(400,'Choose a valid project filename.')
      await mkdir(dir,{recursive:true,mode:0o700})
      if(!(await lstat(dir)).isDirectory())throw problem(403,'Use a local Projects directory.')
      if(listing)return json({projects:await list(dir)})
      if(req.method==='GET'){
        const {row,bytes}=await inspect(dir,file,true)
        res.setHeader('X-Project-Version',row.version)
        res.setHeader('X-Project-Updated',String(row.updated))
        if(preview){
          const jpg=thumbnail(unzipSync(bytes,{filter:f=>f.name==='thumbnail.jpg'&&f.originalSize<=512000}))
          if(!jpg)throw problem(404,'No preview available.')
          res.setHeader('Content-Type','image/jpeg')
          return res.end(jpg)
        }
        res.setHeader('Content-Type','application/octet-stream')
        return res.end(bytes)
      }
      if(req.method!=='POST'||!exporting&&!file.endsWith('.humanoit')||req.headers['content-type']!=='application/octet-stream')
        throw problem(400,'Save as a .humanoit project.')
      const chunks=[]
      let size=0
      for await(const chunk of req){
        size+=chunk.length
        if(size>limit)throw problem(413,'Project exceeds the 256 MB limit.')
        chunks.push(chunk)
      }
      json(await save(dir,file,req.headers['x-project-version'],Buffer.concat(chunks)))
    }catch(e){
      if(res.destroyed)return
      if(e.status)return json({error:e.message},e.status)
      if(['ENOENT','ELOOP'].includes(e.code))return json({error:'Project not found.'},404)
      if(e.code==='ENOSPC')return json({error:'Not enough disk space to save this project.'},507)
      json({error:'Could not access the Humanoit Projects folder.'},500)
    }
  }
}
function setup(server){server.middlewares.use('/api/humanoit/projects',projectMiddleware())}
export const projects={name:'humanoit-projects',configureServer:setup,configurePreviewServer:setup}
