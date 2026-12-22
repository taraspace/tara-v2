import {dirname,join,relative,resolve,sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {humanoitPaths} from './humanoit-home.mjs'
import {addonPaths} from './package-catalog.mjs'
import assets from './epic-runtime.json' with {type:'json'}
import tables from './epic-tables.json' with {type:'json'}

export const {models:modelRoot,epic:epicRoot}=humanoitPaths()
const root=dirname(dirname(fileURLToPath(import.meta.url)))
function resolver(source,folder,entries){
  const base=join(root,source),keys=new Set(entries)
  return path=>{
    const absolute=path instanceof URL?fileURLToPath(path):resolve(root,path)
    const key=relative(base,absolute).split(sep).join('/')
    if(source==='public'&&addonPaths.has(key))return join(epicRoot,addonPaths.get(key))
    return keys.has(key)?join(epicRoot,folder,key):absolute
  }
}
export const resolveAsset=resolver('public','Runtime',assets)
export const resolveTable=resolver('src','Tables',tables)
