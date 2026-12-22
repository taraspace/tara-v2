// A test belongs to the editor session. It can outlive a layer rebuild, but it
// never enters the wardrobe, history, worker inputs or exported materials.
const intact=Object.freeze([])
export const committedMarks=item=>item?.damageBake?.marks??intact

export function createDamageTest(){
  let baseline,changes,revision=0
  function reset(){
    baseline=changes=undefined
    revision++
  }
  function compatible(item){
    return !changes||baseline===committedMarks(item)||JSON.stringify(baseline)===JSON.stringify(committedMarks(item))
  }
  return {
    get revision(){return revision},
    get dirty(){return !!changes},
    get marks(){return changes},
    compatible,reset,
    apply(item,marks){
      if(!compatible(item))return false
      baseline??=committedMarks(item)
      if(JSON.stringify(baseline)===JSON.stringify(marks))reset()
      else{changes=marks;revision++}
      return true
    }
  }
}

// Mark arrays are replaced atomically. Project and wardrobe writers validate
// the same record, including files imported before this feature existed.
export function damageRecord(marks){
  if(marks?.length)return {version:1,chart:1,generator:marks.some(m=>m.pattern)?2:1,marks:structuredClone(marks)}
}
