// Protocol 1 predates explicit service revisions. Its existing endpoints are
// revision 1. Raise a floor only when the caller needs a new native contract.
// The startup check concerns the workspace, never optional solvers or guides.
const minimumApi={packages:1,wizard:1,mcp:1}
const minimumSecurity=1
const revision=value=>value===undefined?1:Number.isSafeInteger(value)&&value>=0?value:0

export function requiresUpdate(key,service){
  if(!service)return false
  return revision(service.api)<(minimumApi[key]??1)||
    (key==='packages'&&revision(service.security)<minimumSecurity)
}
