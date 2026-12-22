// Data picked by the user stays distinct from the installed models. Decode
// the bytes using the requested codec, never resolve a supplied filename.
export {stateType} from '../state/binary.js'
export {fingerprint} from '../state/source.js'

export async function dnaKind(bytes){
  const {sniffDNA}=await import('../dna/index.js')
  return await sniffDNA(bytes)==='face'?'face':'body'
}

// Accept legacy projects with no format tag. The codecs verify topology,
// layers and template versions before exposing any fitted measurements.
export async function readIdentity(root,kind,bytes,metadata={}){
  if(kind!=='face'&&kind!=='body')throw Error('Unknown character identity type.')
  if(kind==='face'&&metadata.format==='humanoit-face-fit')
    return (await import('../state/scan-face.js')).importScanFace(root,bytes,metadata)
  if(metadata.format==='creator-'+kind){
    if(kind==='face')return (await import('../state/face.js')).importCreatorFace(root,bytes,metadata)
    return (await import('../state/body.js')).importCreatorBody(root,bytes,metadata)
  }
  if(kind==='face')return (await import('../dna/face.js')).importFaceDNA(root,bytes)
  return (await import('../dna/index.js')).importBodyDNA(root,bytes)
}
