import {surveyReport} from '../survey/index.js'
import {point} from '../survey/slices.js'

// The CSV and the automation bridge share the same ranges, live fitted
// measurements and post-sculpt readings. Nulls are empty cells in the CSV.
export function measurementRows({body:b,s,model:m,bounds},diagnostics){
  const rows=b.controls.map(c=>({
    id:'body.'+c.id,group:c.group,label:c.label,unit:c.metric?'cm':'',
    target:s.targets[c.id]??null,fitted:(m.creatorValues||m.values)[c.id],value:m.values[c.id],
    min:bounds[c.id]?.min??c.min,max:bounds[c.id]?.max??c.max,readOnly:!!c.diagnostic
  }))
  const calculated={target:null,fitted:null,min:null,max:null,readOnly:true}
  if(b.head)for(const g of b.head.measure(m))
    rows.push({...calculated,id:'face.'+g.id,group:'Face',label:g.label,unit:'mm',fitted:g.value,value:g.value})
  if(s.engine==='epic'||s.engine==='tara')for(const r of surveyReport(b,m,{diagnostics}))
    rows.push({...calculated,id:'survey.'+r.id,group:'Survey · '+r.status,label:r.label,unit:r.unit,value:r.value??null})
  return rows
}

export function measurementReport(ctx){
  const diagnostics={},measurements=measurementRows(ctx,diagnostics),landmarks=[]
  const {body,model,library,s}=ctx
  function add(id,label,[x,y,z]){
    landmarks.push({id,label,x,y,z})
  }
  function vertex(id,label,index){
    if(Number.isInteger(index)&&index>=0&&index*3+2<model.positions.length)add(id,label,point(model.positions,index))
  }
  for(const [id,xyz] of Object.entries(diagnostics.landmarks??{}))add('survey.'+id,id,xyz)
  for(const [id,index] of Object.entries(library?.landmarks??{}))vertex('region.'+id,id,index)
  for(const [key,entry] of Object.entries(body.landmarks??{})){
    if(typeof entry==='number')vertex('body.'+key,key,entry)
    else for(const [name,index] of Object.entries(entry))vertex('body.'+key+'.'+name,key+' '+name,index)
  }
  for(const {name,index} of body.keypoints??[])vertex('body.'+name,name,index)
  for(const {id,label,vertex:index} of body.head?.markers(s.head)??[])vertex('face.'+id,label,index)
  return {measurements,landmarks,space:'posed',unit:'mm',up:'Y'}
}
