import {resolve} from 'node:path'
import {webObjects} from './feature-objects.mjs'
import {readVerified} from './package-store.mjs'

// Supply the same contract as the object host without exposing a folder.
export function localObjects(home){
  const root=resolve(home,'PrivateAssets/Library')
  return function library(path,method){
    const record=webObjects.get(path)
    if(!record)return
    const response=readVerified(root,record.sha256,record).then(data=>
      new Response(method==='HEAD'?null:data,{headers:{'Content-Length':String(data.length)}}))
    return {bytes:record.bytes,response}
  }
}

export function libraryPreview(home){
  const root=resolve(home,'PrivateAssets/Library')
  return {name:'library-preview',configureServer(server){
    server.middlewares.use(async(req,res,next)=>{
      const path=req.url.split('?')[0].slice(1)
      if(!path.startsWith('library/'))return next()
      const record=webObjects.get(path)
      if(!record||!['GET','HEAD'].includes(req.method))return res.writeHead(404).end()
      try{
        const bytes=await readVerified(root,record.sha256,record)
        res.writeHead(200,{'Content-Length':record.bytes,'Cache-Control':'no-store',
          'Content-Type':'application/octet-stream','Cross-Origin-Resource-Policy':'same-origin'})
        res.end(req.method==='HEAD'?undefined:bytes)
      }catch{res.writeHead(404).end()}
    })
  }}
}
