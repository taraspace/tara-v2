// One content-addressed attachment contains the UHV1 solve and the original
// audio bytes. Channel names keep the clip independent of the current face.
export const voiceRate=16000,voiceFps=50,maxVoiceSeconds=600,maxVoiceBytes=64*1024*1024
export const voiceSlot=key=>/^voice_[0-9a-f]{64}$/.test(key)
export function checkVoice(slot,item){
  if(slot!=='voice_'+item.id||typeof item.name!=='string'||!item.name.trim()||item.name.length>144||
     !Number.isFinite(item.duration)||item.duration<.02||item.duration>maxVoiceSeconds||
     typeof item.mime!=='string'||!/^audio\/[a-z0-9.+_-]{1,64}$/i.test(item.mime)||
     !Array.isArray(item.peaks)||item.peaks.length!==96||item.peaks.some(p=>!Number.isInteger(p)||p<0||p>100))
    throw Error('Invalid voice recording.')
}
export function waveform(samples){
  const peaks=new Array(96).fill(0)
  let top=0
  for(let i=0;i<samples.length;i++){
    const j=Math.floor(i*peaks.length/samples.length)
    peaks[j]=Math.max(peaks[j],Math.abs(samples[i]))
    top=Math.max(top,peaks[j])
  }
  if(!Number.isFinite(top)||top===0)throw Error('The recording is silent. Choose a file with speech.')
  return peaks.map(v=>Math.round(100*Math.sqrt(v/top)))
}
export function readVoice(bytes,names,meta=null){
  const check=ok=>{if(!ok)throw Error('The voice bake is incomplete or incompatible. Import the recording again.')}
  check(bytes.length>=16)
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  const samples=view.getUint32(4,true),size=view.getUint32(8,true),width=view.getUint32(12,true)
  const frames=Math.floor(samples/320),length=samples/voiceRate
  const start=16+size,end=start+2*frames*width
  check(view.getUint32(0)===0x55485631&&size<=16384&&frames>=1&&length<=maxVoiceSeconds&&width<=names.length)
  check(meta?length===meta.duration&&bytes.length>end&&bytes.length-end<=maxVoiceBytes:bytes.length===end)
  const channels=JSON.parse(new TextDecoder().decode(bytes.subarray(16,start)))
  check(Array.isArray(channels)&&channels.length===width&&new Set(channels).size===width)
  const ids=channels.map(k=>names.indexOf(k))
  check(ids.every(i=>i>=0&&i<263))
  const face={frames,fps:voiceFps,length}
  return {...face,face,id:'Voice',audioBytes:bytes.subarray(end),sampler(){
    const raw=new Float32Array(263)
    return t=>{
      const pos=Math.max(0,Math.min(frames-1,t*voiceFps)),i=Math.floor(pos),f=pos-i
      const a=start+i*width*2,b=Math.min(a+width*2,end-width*2)
      for(let j=0;j<width;j++){
        const u=view.getUint16(a+2*j,true),v=view.getUint16(b+2*j,true)
        raw[ids[j]]=(u+(v-u)*f)/65535
      }
      return {raw}
    }
  }}
}
