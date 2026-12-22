import {lstat,readFile,realpath} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {resolve} from 'node:path'

export async function mountCompatibility(home,routes){
  const prefix='/character/local/'
  const dir=resolve(home,'PrivateAssets/ProjectMigration')
  try{
    if(await realpath(dir)!==dir)throw Error('Unexpected migration directory.')
  }catch(error){
    if(error.code!=='ENOENT')throw error
    // A clean preview has a valid empty inventory.
    routes.set(prefix+'manifest.json',Buffer.from('{}'))
    return
  }
  const index=await readFile(resolve(dir,'manifest.json'))
  const pins=JSON.parse(index)
  for(const {sha256,bytes} of Object.values(pins)){
    if(!/^[a-f0-9]{64}$/.test(sha256)||!Number.isSafeInteger(bytes)||bytes<=0||bytes>64000000)
      throw Error('Invalid migration entry.')
    const path=resolve(dir,sha256),stat=await lstat(path)
    if(!stat.isFile()||stat.nlink!==1||stat.size!==bytes)throw Error('Invalid migration object.')
    const data=await readFile(path)
    if(createHash('sha256').update(data).digest('hex')!==sha256)throw Error('Damaged migration object.')
    routes.set(prefix+sha256,data)
    if(pins['Addons/stockings/contact.txt']?.sha256===sha256)routes.set(prefix+'contact',data)
  }
  routes.set(prefix+'manifest.json',index)
}
