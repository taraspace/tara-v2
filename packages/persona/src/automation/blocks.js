import {CommandError} from './errors.js'
import {describeBlocks,diagnosePattern,generateBlock} from './garment-blocks.js'

function message(error){
  return String(error?.message||error).slice(0,180)
}

export function run(ctx,name,args,{signal}={}){
  signal?.throwIfAborted?.()
  switch(name){
    case 'humanoit_list_blocks':return {blocks:describeBlocks()}
    case 'humanoit_draft_garment':{
      let draft
      try{draft=generateBlock(args.block,args.params??{})}
      catch(error){throw new CommandError(message(error))}
      return {block:draft.id,name:args.name??draft.name,kind:draft.kind,pattern:draft.pattern,
        diagnostics:diagnosePattern(draft.pattern),
        ...(args.fabric?{fabric:args.fabric}:{}),...(args.color?{color:args.color}:{}),
        ...(args.baseCoverage?{baseCoverage:args.baseCoverage}:{})}
    }
    case 'humanoit_validate_pattern':{
      let pattern=args.pattern
      if(!pattern){
        try{pattern=generateBlock(args.block,args.params??{}).pattern}
        catch(error){throw new CommandError(message(error))}
      }
      return {diagnostics:diagnosePattern(pattern)}
    }
    default:return import('./auto-tools.js').then(module=>module.run(ctx,name,args,{signal}))
  }
}
