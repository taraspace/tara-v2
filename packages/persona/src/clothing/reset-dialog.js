import {attr,button,div,icon,info,span} from '../app/ui.js'

export function confirmResetTests(ctx){
  const {s:project,tab,sub,stage}=ctx
  const wardrobe=project.wardrobe
  if(!wardrobe?.items.length||ctx.loading||ctx.pending)return Promise.resolve(false)
  const selected=wardrobe.selected,items=wardrobe.items.slice()
  const {dialog,main,close}=ctx.modal('Reset all tests?',{cls:'pg-project-modal'})
  const title=dialog.querySelector('h2')
  title.classList.add('pg-modal-title')
  title.prepend(span('pg-modal-title-icon danger',icon('TriangleAlert',16)))
  const message=info('This discards unbaked tears and repairs, releases test pins and resets temporary draping across the outfit. Baked damage and drapes stay in place.')
  message.id='reset-tests-message'
  attr(dialog,{'aria-describedby':message.id})
  const cancel=button('Cancel',close,'','secondary')
  const reset=button('Reset all tests',()=>dialog.close('reset'),'RotateCcw','primary danger')
  main.append(message,div('modal-bottom',cancel,reset))
  cancel.focus()

  // Escape, the backdrop and the close button leave the return value empty.
  // An approval applies only to the outfit that was open when we asked.
  return new Promise(resolve=>dialog.addEventListener('close',()=>{
    resolve(dialog.returnValue==='reset'&&!ctx.loading&&!ctx.pending&&ctx.s===project&&ctx.stage===stage&&
      ctx.tab===tab&&ctx.sub===sub&&project.wardrobe===wardrobe&&wardrobe.selected===selected&&
      items.length===wardrobe.items.length&&items.every((item,i)=>item===wardrobe.items[i]))
  },{once:true}))
}
