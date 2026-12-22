import {useEffect,useRef,useState} from 'react'
import {ArrowRight,ImagePlus,Mic,SendHorizontal,Square,X} from 'lucide-react'
import './composer.css'

const mimeTypes=['image/png','image/jpeg','image/webp']
export function imageError(file){
  if(!mimeTypes.includes(file.type))return 'Choose PNG, JPG or WebP images.'
  if(!file.size)return 'This image file is empty.'
  return file.size>12*1024*1024?'Each image must be 12 MB or smaller.':''
}

function Attachment({file,number,disabled,remove}){
  const [url,setUrl]=useState()
  useEffect(()=>{
    const src=URL.createObjectURL(file)
    setUrl(src)
    return ()=>URL.revokeObjectURL(src)
  },[file])
  return <div className="hw-attachment" title={file.name}>
    <img alt={file.name} src={url} draggable={false}/>
    <span>{number}</span>
    <button type="button" aria-label={'Remove image '+number} disabled={disabled} onClick={remove}><X size={13}/></button>
  </div>
}

const speechErrors={
  'not-allowed':'Allow microphone access in your browser settings to dictate.',
  'service-not-allowed':'Speech recognition is blocked in this browser.',
  'audio-capture':'Check your microphone connection and permissions.',
  'no-speech':'No speech detected. Tap the mic to try again.',
  'network':'Speech recognition could not connect. Check your network.'
}

// Only one card may listen at a time. Never submit a transcript automatically.
let activeMic
function useDictation(setText,setError){
  const current=useRef(null)
  const [listening,setListening]=useState(false)
  const [interim,setInterim]=useState('')
  useEffect(()=>{
    // The workspace can be hidden and restored with the draft intact.
    setListening(false)
    setInterim('')
    function hide(){if(document.hidden)current.current?.stop()}
    document.addEventListener('visibilitychange',hide)
    return ()=>{
      document.removeEventListener('visibilitychange',hide)
      const mic=current.current
      if(!mic)return
      current.current=null
      if(activeMic===mic)activeMic=null
      mic.abort()
    }
  },[])

  function toggle(){
    if(current.current){current.current.stop();return}
    const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition
    if(!Recognition)return setError('This browser cannot dictate. Try Chrome or use your keyboard’s dictation.')
    setError('')
    try{
      activeMic?.stop()
      const mic=new Recognition()
      mic.lang=navigator.language
      mic.continuous=true
      mic.interimResults=true
      mic.onresult=event=>{
        if(current.current!==mic)return
        let draft=''
        for(let i=event.resultIndex;i<event.results.length;i++){
          const result=event.results[i],phrase=result[0].transcript.trim()
          if(!phrase)continue
          if(result.isFinal)setText(text=>text+(text&&!/\s$/.test(text)?' ':'')+phrase)
          else draft+=' '+phrase
        }
        setInterim(draft.trim())
      }
      mic.onend=()=>{
        if(current.current!==mic)return
        current.current=null
        if(activeMic===mic)activeMic=null
        setListening(false)
        setInterim('')
      }
      mic.onerror=event=>{
        if(current.current!==mic)return
        setError(speechErrors[event.error]||'Dictation stopped. Try the microphone again.')
        mic.onend()
      }
      current.current=activeMic=mic
      setListening(true)
      mic.start()
    }catch{
      current.current?.onend()
      setError('Cannot start dictation. Check microphone access and try again.')
    }
  }
  return {listening,interim,toggle}
}

export function Composer({placeholder,submitLabel='Send',onSubmit,requireImages,requireText,disabled,large}){
  const input=useRef(null)
  const [files,setFiles]=useState([])
  const [text,setText]=useState('')
  const [error,setError]=useState('')
  const [drag,setDrag]=useState(false)
  const [sending,setSending]=useState(false)
  const {listening,interim,toggle}=useDictation(setText,setError)
  const locked=disabled||sending
  const hasText=!!text.trim(),hasImages=files.length>0
  const canSend=!locked&&!listening&&(hasText||hasImages)&&(!requireText||hasText)&&(!requireImages||hasImages)
  const micLabel=listening?'Stop dictation':'Dictate with your microphone'
  const shortcut=large?'Ctrl / ⌘ + Enter':'Enter'

  function add(incoming){
    if(locked)return
    const images=Array.from(incoming)
    const valid=images.filter(file=>!imageError(file))
    const rejected=images.find(imageError)
    setError(rejected?imageError(rejected):'')
    setFiles(previous=>previous.concat(valid))
  }

  async function submit(){
    if(!canSend)return
    setSending(true)
    setError('')
    try{
      await onSubmit({text:text.trim(),files})
      setText('')
      setFiles([])
    }catch(e){setError(e.message||'Could not send. Try again.')}
    finally{setSending(false)}
  }

  return <div className={'hw-composer'+(large?' hw-composer-large':'')+(drag?' hw-drag':'')}
    onDragOver={e=>{
      if(!e.dataTransfer.types.includes('Files'))return
      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect=locked?'none':'copy'
      setDrag(!locked)
    }}
    onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget))setDrag(false)}}
    onDrop={e=>{
      if(!e.dataTransfer.types.includes('Files'))return
      e.preventDefault()
      e.stopPropagation()
      setDrag(false)
      add(e.dataTransfer.files)
    }}
    onPaste={e=>{
      if(!e.clipboardData.files.length)return
      e.preventDefault()
      e.stopPropagation()
      add(e.clipboardData.files)
    }}>
    <input ref={input} type="file" multiple hidden disabled={locked} accept={mimeTypes.join(',')}
      onChange={e=>{add(e.target.files);e.target.value=''}}/>
    {large&&!files.length&&<button type="button" className="hw-drop" disabled={locked} onClick={()=>input.current.click()}>
      <ImagePlus size={26} strokeWidth={1.6}/>
      <strong>Drop reference images</strong>
      <span>Browse or paste · PNG, JPG, WebP up to 12 MB each</span>
    </button>}
    {files.length>0&&<div className="hw-attachments">
      {files.map((file,index)=><Attachment key={index} file={file} number={index+1} disabled={locked}
        remove={()=>setFiles(files.filter((_,i)=>i!==index))}/>)}
    </div>}
    <div className="hw-compose-box">
      <textarea aria-label={placeholder||'Message'} placeholder={placeholder} value={text}
        rows={large?3:1} disabled={disabled} readOnly={sending} required={requireText}
        onChange={e=>setText(e.target.value)}
        onKeyDown={e=>{
          if(e.key!=='Enter'||e.shiftKey||e.nativeEvent.isComposing||large&&!e.ctrlKey&&!e.metaKey)return
          e.preventDefault()
          e.stopPropagation()
          submit()
        }}/>
      <div className="hw-compose-tools">
        <button type="button" disabled={locked} className="hw-compose-icon" aria-label="Attach images"
          title="Attach images or paste a screenshot" onClick={()=>input.current.click()}><ImagePlus size={16}/></button>
        <button type="button" disabled={locked&&!listening} className="hw-compose-icon"
          aria-label={micLabel} aria-pressed={listening} onClick={toggle}
          title={listening?micLabel:'Dictate · Your browser may send speech to its transcription service'}>
          {listening?<Square size={12} fill="currentColor"/>:<Mic size={16}/>}
        </button>
        <span role="status">{listening?'Listening…':files.length>0?files.length+(files.length===1?' image':' images'):null}</span>
        <button type="button" className="hw-compose-send" disabled={!canSend} onClick={submit}
          title={submitLabel+' ('+shortcut+')'}>
          {sending?'Sending…':submitLabel}{large?<ArrowRight size={14}/>:<SendHorizontal size={14}/>}
        </button>
      </div>
    </div>
    {interim&&<div className="hw-transcript">{interim}</div>}
    {error&&<div role="alert">{error}</div>}
  </div>
}
