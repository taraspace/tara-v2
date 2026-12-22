import {projectStore} from '../app/project-catalog.js'
import {preference} from '../app/preferences.js'
import {hairPackages,installed} from '../content/character-library.js'
import {cuts,settings,stride,validateGroom} from '../hair-studio/curves.js'
import {researchHair} from '../hair-studio/export-terms.js'
import {readPackageHair,readHairFile,setHairStyle} from '../hair-studio/library.js'
import {detailDefaults} from '../hair-studio/strand-detail.js'
import {cutBounds} from '../hair-studio/trim.js'
import {validHairstyle} from '../platform/hairstyles.js'
import {digest} from '../platform/web/projects.js'
import {CommandError} from './errors.js'
import {commitCurl,curlStroke} from '../hair-studio/lock-curl.js'
import {settingNames} from './groom-protocol.js'

const zones=['all','fringe','sides','back']
const revisions=new WeakMap()

// Revisions are local to the mounted character. Never send asset IDs, source
// archives or brush history to the assistant to implement optimistic edits.
function revision({s}){
  const {hair,hairColor,groom,head,showHair}=s.look
  const key=JSON.stringify([hair,hairColor,groom,head,showHair,s.attachments.groom?.id])
  if(revisions.get(s)?.key!==key)revisions.set(s,{key,id:crypto.randomUUID()})
  return revisions.get(s).id
}

function current(ctx){
  const {look,attachments}=ctx.s
  const studio=ctx.stage.figure.studio
  const groom=look.hair==='studio'?look.groom:null
  const editable=groom&&!groom.pending
  const bounds=editable&&groom.strandOnly&&studio.asset?.fibers&&cutBounds(studio.asset)
  const values=editable&&{...settings(groom.cut),...detailDefaults,strandDetail:false,...groom}
  return {
    revision:revision(ctx),groups:groom?.lockGroups?.map(g=>g.name)??[],cut:groom?.cut??look.hair,visible:look.hair==='studio'?!!studio.root.visible:
      look.hair!=='none'&&look.showHair!==false&&(!look.head||look.head==='none'||look.clothing===false),
    color:look.hair==='none'?null:look.hairColor,
    trim:bounds&&bounds.max>bounds.min?{mm:(groom.endHeight??bounds.min)-bounds.min,maxMm:bounds.max-bounds.min}:null,
    researchOnly:researchHair(groom,studio.asset,attachments.groom?.id),
    settings:editable?Object.fromEntries(settingNames.map(key=>[key,values[key]])):null,
    zones:Object.fromEntries(zones.slice(1).map((zone,i)=>[zone,editable?{...groom.zones[i+1]}:{}]))
  }
}

function check(ctx,expected,guard){
  guard()
  if(ctx.motion?.active||ctx.motion?.dynamic)throw new CommandError('Pause playback before editing hair.')
  if(expected!==revision(ctx))throw new CommandError('Hair changed. List hairstyles again before editing.')
}

// The client can select a current version but cannot supply a file path.
async function catalog(signal){
  const styles=[{id:'none',name:'Remove hair',source:'preset'},
    ...Object.entries(cuts).map(([cut,name])=>({id:'preset:'+cut,name,source:'preset',cut}))]
  let packagesAvailable=true,workspaceAvailable=false
  for(const item of hairPackages){
    try{
      if(await installed(item,signal))styles.push({id:'package:'+item.id,name:item.title,source:'package',item})
    }catch{packagesAvailable=false}
    signal.throwIfAborted()
  }
  if(projectStore&&projectStore.connected!==false){
    let rows
    try{rows=await projectStore.listHairstyles()}catch{/* Keep procedural cuts available. */}
    signal.throwIfAborted()
    if(Array.isArray(rows)){
      workspaceAvailable=true
      const valid=rows.filter(row=>validHairstyle(row?.file)&&row.version&&row.folderId===projectStore.id)
      const encoder=new TextEncoder()
      styles.push(...await Promise.all(valid.map(async row=>{
        const key=JSON.stringify([row.folderId,row.file,row.version])
        const id='workspace:'+await digest(encoder.encode(key))
        return {id,name:row.file.slice(0,-5),source:'workspace',row}
      })))
    }
  }
  return {styles,workspaceAvailable,packagesAvailable}
}

async function loadStyle(choice,signal,color){
  if(choice.row){
    const {file,folderId}=choice.row
    const bytes=await projectStore.readHairstyle(choice.row)
    signal.throwIfAborted()
    const style=await readHairFile(new File([bytes],file))
    return {...style,id:'folder:'+(folderId??'local')+':'+file}
  }
  if(choice.item)return readPackageHair(choice.item,signal)
  return {name:choice.name,groom:settings(choice.cut),color}
}

async function apply(ctx,choice,expected,{signal,guard,progress}){
  if(!choice)throw new CommandError('Hairstyle unavailable or changed. List hairstyles again.')
  const remove=choice.id==='none'
  let style
  if(!remove){
    progress('Reading the hairstyle…')
    try{style=await loadStyle(choice,signal,ctx.s.look.hairColor)}
    catch{throw new CommandError('Could not read this hairstyle. Check the file or installed package and list hairstyles again.')}
    if(!style||choice.row&&choice.row.folderId!==projectStore.id)throw new CommandError('The hairstyle source changed.')
    if(researchHair(style.groom,undefined,style.item?.id)&&preference('hideResearchHair'))
      throw new CommandError('Research-only hair is hidden. Choose another style or review Settings → Export → Asset use.')
  }
  check(ctx,expected,guard)
  const next=ctx.snapshot()
  if(remove){
    Object.assign(next.look,{hair:'none',showHair:true})
    delete next.look.groom
    delete next.attachments.groom
  }else{
    setHairStyle(next,style)
    // The library UI normally removes headwear. A hair edit should not
    // silently undo a choice made by the apparel branch.
    next.look.head=ctx.s.look.head
  }
  const applied=await ctx.task('Applying hairstyle…',()=>ctx.replace(next,{fit:false,keep:true,id:ctx.saveId}))
  if(!applied)throw new CommandError('The editor could not apply this hairstyle. Check editor warnings.')
}

// A broad stroke uses the same guide hits as the Hair Studio comb. Root
// bindings, collision settling and follower generation stay in the renderer.
function combStroke(studio,zone,{deltaMm,t,side}){
  const {styled,base}=studio
  if(!studio.root.visible||!base||!styled)throw new CommandError('Show the applied hairstyle before combing.')
  const hits=[]
  for(const [i,region] of styled.zones.entries()){
    if(zone&&region!==zone)continue
    const x=base.src[i*stride+15]
    if(side&&(side==='left'?x>=0:x<0))continue
    hits.push([i,1])
  }
  if(!hits.length)throw new CommandError('No guides in this area. Try a different zone.')
  return {op:'Comb',hits,t,delta:deltaMm.map(v=>v/1000)}
}

function groom(ctx,{changes,comb,zone,trimMm}){
  const {look,attachments}=ctx.s
  if(look.hair!=='studio'||!look.groom||look.groom.pending)
    throw new CommandError('Apply a finished Hair Studio style first.')
  const next=structuredClone(look.groom)
  const index=zones.indexOf(zone)
  if(changes)Object.assign(index?(next.zones[index]??={}):next,changes)
  const studio=ctx.stage.figure.studio
  if(trimMm!==undefined){
    if(!next.strandOnly||!studio.asset?.fibers)throw new CommandError('Trim requires a finished strand-only hairstyle.')
    const {min,max}=cutBounds(studio.asset)
    if(trimMm>max-min)throw new CommandError('Trim exceeds the safe length. Check current.trim.maxMm.')
    if(trimMm)next.endHeight=min+trimMm
    else delete next.endHeight
  }
  if(comb)next.edits.push(combStroke(studio,index,comb))
  validateGroom(next,!!attachments.groom)
  ctx.edit(s=>{s.look.groom=next},'commit',{panel:true})
  if(ctx.s.look.groom!==next)throw new CommandError('The editor rejected this groom edit.')
}

export async function run(ctx,name,args,options){
  if(ctx.s.engine!=='epic')throw new CommandError('Hair Studio requires the MetaHuman body.')
  const {guard,signal}=options
  if(name==='humanoit_curl_hair'){
    check(ctx,args.expected,guard)
    const {look,attachments}=ctx.s,studio=ctx.stage.figure.studio
    if(look.hair!=='studio'||!look.groom||look.groom.pending||!studio.root.visible||!studio.styled||studio.source?.visible)
      throw new CommandError('Show the applied hairstyle before curling.')
    if(researchHair(look.groom,studio.asset,attachments.groom?.id)&&preference('hideResearchHair'))
      throw new CommandError('Research-only hair is hidden.')
    const next=structuredClone(look.groom)
    let edit
    try{
      edit=curlStroke(studio.styled,next.lockGroups,args.curl,{zone:zones.indexOf(args.zone)})
      commitCurl(next,edit.stroke)
      validateGroom(next,!!attachments.groom)
    }catch(error){throw new CommandError(error.message)}
    ctx.edit(s=>{s.look.groom=next},'commit',{panel:true})
    if(ctx.s.look.groom!==next)throw new CommandError('The editor rejected the curl edit.')
    return {current:current(ctx),changed:edit.changed,limited:edit.limited}
  }
  if(name==='humanoit_groom_hair'){
    check(ctx,args.expected,guard)
    groom(ctx,args)
  }else{
    if(name==='humanoit_apply_hairstyle')check(ctx,args.expected,guard)
    const {styles,...availability}=await catalog(signal)
    guard()
    if(name==='humanoit_list_hairstyles'){
      const start=args.offset??0,end=start+100
      return {current:current(ctx),...availability,nextOffset:end<styles.length?end:null,
        styles:styles.slice(start,end).map(({id,name,source})=>({id,name,source}))}
    }
    if(name!=='humanoit_apply_hairstyle')throw new CommandError('Unknown hair operation.')
    check(ctx,args.expected,guard)
    await apply(ctx,styles.find(style=>style.id===args.id),args.expected,options)
  }
  return current(ctx)
}
