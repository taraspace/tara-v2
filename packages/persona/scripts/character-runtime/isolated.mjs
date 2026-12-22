import {lstat,readFile,readdir,realpath} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {createHash} from 'node:crypto'
import {isolatedModel} from '../../src/character/isolated.js'

const networks=['body','face','skinning','pose','detail']
const inputs=['model.json','calibration.bin',...networks.map(k=>k+'.student')]
export async function loadIsolated(home){
  const root=resolve(home,'PrivateAssets/CharacterRuntime')
  if(await realpath(root)!==root)throw Error('Unexpected model directory')
  const names=await readdir(root)
  if(names.length!==inputs.length+1||!['sha256.json',...inputs].every(n=>names.includes(n)))
    throw Error('Unexpected model inventory')
  async function read(name){
    const path=join(root,name),stat=await lstat(path)
    if(!stat.isFile()||stat.nlink!==1||!stat.size||stat.size>64000000)throw Error('Invalid model file')
    return readFile(path)
  }
  const hashes=JSON.parse(await read('sha256.json')),assets=new Map()
  for(const name of inputs){
    const bytes=await read(name)
    if(createHash('sha256').update(bytes).digest('hex')!==hashes[name])throw Error('Model digest mismatch '+name)
    assets.set(name,bytes)
  }
  const spec=JSON.parse(assets.get('model.json'))
  const weights=Object.fromEntries(networks.map(id=>[id,assets.get(id+'.student')]))
  return {assets,...isolatedModel(spec,assets.get('calibration.bin'),weights)}
}

export async function localModelOnly(home,web=false){
  if(!home)throw Error('Specify a private model home')
  const {assets,body}=await loadIsolated(home)
  const {materialSurface}=await import('./native-surface.mjs')
  const {bakeProfileMaps}=await import('../../services/character-maps/index.mjs')
  const {componentRoute}=await import('../../src/character/components.js')
  assets.set('layout.bin',materialSurface(body).get('layout.bin'))
  const routes=new Map([...assets].map(([k,v])=>[componentRoute+k,v]))
  const {mountMaterials}=await import('./material-routes.mjs')
  const footMap=await mountMaterials(home,routes)
  for(const [name,bytes] of await bakeProfileMaps(body))routes.set(name.slice('Runtime'.length),bytes)
  if(web){
    const files={}
    for(const [path,data] of [...routes]){
      const name=path.startsWith(componentRoute)?path.slice(componentRoute.length):
        path==='/library/'+footMap.sha256?'foot.gz':path.slice(1)
      const sha256=createHash('sha256').update(data).digest('hex')
      files[name]={bytes:data.length,sha256}
      routes.delete(path)
      routes.set('/character/'+sha256,data)
      if(['model.json','calibration.bin','pose.student'].includes(name))routes.set('/character/'+name,data)
    }
    const revision=createHash('sha256').update(JSON.stringify(files)).digest('hex')
    routes.set('/character/manifest.json',Buffer.from(JSON.stringify({version:1,revision,files})))
  }
  const {mountCompatibility}=await import('./local-compatibility.mjs')
  await mountCompatibility(home,routes)
  function character(req,res,next){
    const path=req.url.split('?')[0],bytes=routes.get(path)
    if(!bytes&&!path.startsWith('/character/')&&!path.startsWith('/api/humanoit/')&&!path.startsWith('/studio/epic.')&&
       !path.startsWith('/epic/')&&!path.startsWith('/head/')&&!path.startsWith('/posing/')&&
       !path.startsWith('/footsie2/')&&!path.startsWith('/presets/'))return next()
    const {host,origin}=req.headers
    res.setHeader('Cache-Control','private, no-store')
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    res.setHeader('X-Content-Type-Options','nosniff')
    if(!bytes){res.writeHead(404);return res.end()}
    if(!['GET','HEAD'].includes(req.method)||!['::1','127.0.0.1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)||
      !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)||origin&&origin!=='http://'+host||
      req.headers['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin'){
      res.writeHead(403);return res.end()
    }
    res.writeHead(200,{'Content-Type':path.endsWith('/manifest.json')?'application/json':'application/octet-stream','Content-Length':bytes.length})
    res.end(req.method==='HEAD'?undefined:bytes)
  }
  return {name:'local-model-only',api:{character},config(){
    return {define:{'import.meta.env.HUMANOIT_FOOT_MAP':JSON.stringify(footMap)}}
  },configureServer(server){server.middlewares.use(character)}}
}
