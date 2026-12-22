import {createExportConsent} from '../epic/export-terms.js'

export const confirmExport=createExportConsent()

export async function download(data,name,type='application/octet-stream',{covered=/\.(?:glb|gltf|obj|zip|face|body|mhb|mha|uhmotion)$/i.test(name)||type==='application/zip'}={}){
  if(/\.dna$/i.test(name))return false
  if(covered&&!await confirmExport())return false
  const blob=data instanceof Blob?data:new Blob([data],{type})
  const a=document.createElement('a')
  a.download=name
  a.href=URL.createObjectURL(blob)
  document.body.append(a);a.click();a.remove()
  setTimeout(()=>URL.revokeObjectURL(a.href),60000)
  return true
}
