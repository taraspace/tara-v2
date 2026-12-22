import {CommandError} from './errors.js'
import {proposeSeams,seamMismatches,sewWithMismatches} from './auto-sew.js'
import {proposeArrangement,applyArrangement} from './auto-arrange.js'
import {diagnosePattern} from './garment-blocks.js'
import {dxfToPattern,patternToDXF} from '../clothing/dxf.js'

const message=e=>String(e?.message||e).slice(0,180)

export function run(ctx,name,args,{signal}={}){
  signal?.throwIfAborted?.()
  try{
    switch(name){
      case 'humanoit_auto_sew_pattern':{
        const proposal=proposeSeams(args.pattern,args.options??{})
        const mismatches=seamMismatches(args.pattern)
        if(!args.apply)return {proposal,mismatches}
        const pattern=sewWithMismatches(args.pattern,proposal.seams)
        return {proposal,mismatches,pattern,diagnostics:diagnosePattern(pattern)}
      }
      case 'humanoit_auto_arrange_pattern':{
        const arrangement=proposeArrangement(args.pattern,args.options??{})
        if(!args.apply)return {arrangement}
        const pattern=applyArrangement(args.pattern,arrangement)
        return {arrangement,pattern,diagnostics:diagnosePattern(pattern)}
      }
      case 'humanoit_import_dxf':{
        const result=dxfToPattern(args.text,{name:args.name,spacing:args.spacing,mmScale:args.mmScale})
        const pattern={...(result.pattern??result)}
        delete pattern.name
        return {pattern,diagnostics:diagnosePattern(pattern),unitsMm:result.unitsMm??1,
          bounds:result.bounds??{},panelCount:pattern.panels.length,warnings:result.warnings??[]}
      }
      case 'humanoit_export_dxf':{
        const dxf=patternToDXF(args.pattern)
        return {dxf,bytes:dxf.length,panels:args.pattern.panels.length}
      }
      default:throw new CommandError('Unknown auto tool.')
    }
  }catch(error){
    if(error instanceof CommandError)throw error
    throw new CommandError(message(error))
  }
}
