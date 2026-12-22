import {attr,div,h,icon,span} from './ui.js'
import {researchHair} from '../hair-studio/export-terms.js'
import {preference} from './preferences.js'

const link=(title,href)=>attr(h('a','',title),{href,target:'_blank',rel:'noopener noreferrer'})

export function assetTerms(ctx){
  const {engine,look,wardrobe}=ctx.s
  const epic=engine==='epic'
  const studio=ctx.stage.figure.studio
  const groom=look.hair==='studio'&&look.groom
  const portrait=researchHair(groom,studio?.asset,studio?.assetId)
  const stocking=look.clothing!==false&&wardrobe?.items.some(item=>item.type==='stocking'&&item.visible!==false)
  const warning=portrait||stocking
  const summary=h('summary','',icon(warning?'TriangleAlert':'FileText',15),
    span('',warning?'Review restricted assets':epic?'MetaHuman assets · Export terms':'Asset terms'),icon('ChevronDown',14))
  const rows=div('terms-rows')
  const row=(label,...text)=>rows.append(h('strong','',label),div('',...text))
  if(epic){
    row('GLB & OBJ','Both use Epic geometry, even after a custom fit. GLB also includes a rig and materials.')
    row('Unity',link('Epic allows other engines','https://www.metahuman.com/license'),'. Check the ',
      link('agreement','./licenses/Unreal-Engine.txt'),' for commercial distribution.')
    row('Other files','Textures, Creator states, templates and assemblies use Epic data. The measurements CSV contains numbers and labels only.')
  }else row('Body & rig',link('Momentum Human Rig','./body/NOTICE.txt'),' · ',link('Apache 2.0','./body/LICENSE.txt'))
  if(portrait)row('SAFE-Hair',link('Internal noncommercial research only.','./licenses/SAFE-Hair.txt'),
    preference('hideResearchHair')?' Remove this style to export the character.':' Replace this style before commercial use.')
  if(stocking)row('Stockings','Distribution rights for the detail maps are under review.')
  row('Credits','Check imported clothing, hair and textures separately. ',link('Licenses and credits','./licenses/index.html#exports'))
  const details=h('details','asset-terms',summary,rows)
  details.open=!!warning
  return details
}
