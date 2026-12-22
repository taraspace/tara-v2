import {browMuscles} from '../brow-muscles.js'
import {folded} from '../../precision/solve/step.js'
import {register,buildCage,plane} from './cage.js'
import {equilibrium,potential,determinant,inverseDiagonal} from './elastic.js'

const amount=(expr,id)=>Math.min(1,Math.max(0,Number(expr?.[id])||0))


function solve(cage,expr){
  const {fibres,rest,edges,tets,normals,fixed}=cage
  const links=new Float64Array(edges.length+4*fibres.length)
  links.set(edges)
  let count=edges.length
  for(const {id,a,b,ratio,stiffness,length} of fibres){
    const drive=amount(expr,id)
    if(!drive)continue
    links.set([a,b,length*(1-ratio*drive),drive*stiffness],count)
    count+=4
  }
  const active=links.subarray(0,count)
  const diag=inverseDiagonal(rest,active,tets,normals.length)
  // A tangent plane alone can cut a curved orbital rim. Map the
  // deep fascia onto the exterior if its tangential slide contacts bone.
  // Differentiate the bilinear support height for the contacting nodes.
  const contact=rest.slice(),slope=new Float64Array(2)
  const crossed=new Uint16Array(plane),slopes=new Float64Array(2*plane)
  function constrain(p){
    contact.set(p)
    let n=0
    for(let i=0;i<normals.length;i+=3){
      if(p[i]===rest[i]&&p[i+1]===rest[i+1])continue
      const z=cage.front(p[i],p[i+1],slope)
      if(z===null||z<=p[i+2])continue
      contact[i+2]=z
      crossed[n]=i
      slopes[2*n]=slope[0];slopes[2*n+1]=slope[1]
      n++
    }
    return n
  }
  const result=equilibrium(rest,diag,(p,g)=>{
    const n=constrain(p)
    let energy=potential(contact,g,edges,tets)
    for(let i=edges.length;i<count;i+=4)
      energy+=cage.measure(contact,links[i],links[i+1],null,g,links[i+2],links[i+3])
    for(let j=0;j<n;j++){
      const i=crossed[j]
      g[i]+=g[i+2]*slopes[2*j]
      g[i+1]+=g[i+2]*slopes[2*j+1]
      g[i+2]=0
    }
    // The deep layer slides along the tangent planes of its local skull
    // supports with a weak retaining spring. Constrain the gradient so
    // every trial step stays in this affine subspace.
    for(let i=0;i<normals.length;i+=3){
      const x=normals[i],y=normals[i+1],z=normals[i+2]
      const dot=x*g[i]+y*g[i+1]+z*g[i+2]
      g[i]-=x*dot;g[i+1]-=y*dot;g[i+2]-=z*dot
      for(let j=i;j<i+3;j++){
        const d=p[j]-rest[j]
        energy+=.5*.15*d*d
        g[j]+=.15*d
      }
    }
    for(const i of fixed)g[i]=g[i+1]=g[i+2]=0
    g.fill(0,12*plane)
    return energy
  })
  result.contactCount=constrain(result.p)
  // Between raster samples a sharp bone ridge can still protrude slightly.
  // Recast on the original atlas at the accepted pose. Backtrack in case
  // clearing the residual contact would invert a simulation element.
  const resolved=result.p.slice()
  for(let step=1;step>=0;step=Math.max(0,step-.125)){
    if(step<1){
      for(let j=0;j<resolved.length;j++)resolved[j]=rest[j]+step*(result.p[j]-rest[j])
      constrain(resolved)
    }
    let correction=0
    for(let i=0;i<normals.length;i+=3){
      const z=cage.cast(contact[i],contact[i+1])
      if(z===null||z<=contact[i+2])continue
      correction=Math.max(correction,z-contact[i+2])
      contact[i+2]=z
    }
    const energy=potential(contact,resolved,edges,tets)
    if(Number.isFinite(energy)){
      result.correction=correction
      result.contactScale=step
      break
    }
    if(!step)throw Error('No valid tissue contact configuration')
  }
  result.p=contact
  return result
}

function displacement(binding,rest,p){
  const {bind,ids,weights}=binding,delta=new Float64Array(bind.length*3)
  for(let i=0;i<bind.length;i++)for(let j=i*16;j<(i+1)*16;j++){
    const v=ids[j]
    for(let k=0;k<3;k++)delta[3*i+k]+=weights[j]*(p[v+k]-rest[v+k])
  }
  return delta
}

function transfer({faces,bind,lidGuard},delta,posed){
  // A valid simulation cell need not guarantee a valid triangle on an
  // exceptionally thin or already displaced face. Keep safety local to
  // this added motion, leaving the eye, jaw and other authored poses intact.
  const out=posed.slice()
  function valid(scale,guard=0){
    for(let i=0;i<bind.length;i++){
      const j=bind[i],weight=scale*(1-guard*(1-lidGuard[i]))
      for(let k=0;k<3;k++)out[j+k]=posed[j+k]+weight*delta[3*i+k]
    }
    return !folded(faces,posed,out)
  }
  let scale=1,guard=0
  if(!valid(1)){
    // Contract the lid transition locally before limiting a whole pose.
    // Search for the smallest extra restraint that clears the fold.
    let lo=0,hi=1
    const local=valid(1,1)
    for(let k=0;k<9;k++){
      const mid=(lo+hi)*.5
      if(local?valid(1,1-mid):valid(mid,1))lo=mid
      else hi=mid
    }
    scale=local?1:lo
    guard=local?1-lo:1
    valid(scale,guard)
  }
  posed.set(out)
  return {scale,guard}
}

export function createTissue(data){
  let binding,cage,lastRest,cache,key
  function evaluate(rest,expression){
    binding??=register(data)
    const same=lastRest&&lastRest.length===rest.length&&lastRest.every((v,i)=>v===rest[i])
    if(!same){
      cage=buildCage(binding,rest)
      lastRest=rest.slice()
      cache=null
    }
    const code=browMuscles.map(([id])=>amount(expression,id)).join('/')
    if(!cache||key!==code){
      cache=solve(cage,expression)
      cache.delta=displacement(binding,cage.rest,cache.p)
      key=code
    }
    return cache
  }
  function deform(rest,posed,expression){
    if(!browMuscles.some(([id])=>amount(expression,id)))return posed
    const {delta}=evaluate(rest,expression)
    transfer(binding,delta,posed)
    return posed
  }
  // Inspection uses copies, so a diagnostic cannot change a later solve.
  function inspect(rest,expression,posed=rest){
    const {p,initial,energy,iterations,residual,delta,contactCount,correction,contactScale}=evaluate(rest,expression)
    const {tets,fibres,surface}=cage
    let minJ=Infinity,maxJ=0,total=0,after=0
    for(let i=0;i<tets.length;i+=6){
      const v=determinant(p,tets[i],tets[i+1],tets[i+2],tets[i+3]),J=v*tets[i+4]
      minJ=Math.min(minJ,J);maxJ=Math.max(maxJ,J)
      total+=1/tets[i+4];after+=v
    }
    const skin=posed.slice(),{scale,guard}=transfer(binding,delta,skin)
    return {p:p.slice(),reference:cage.rest.slice(),skin,surface:surface.slice(),normals:cage.normals.slice(),atlas:cage.atlas.slice(),
      fibres:fibres.map(({id,a,b,length})=>{
        const route=[],travel=cage.measure(p,a,b,route)
        return {id,a,b,route,activation:amount(expression,id),strain:travel/length-1}
      }),
      stats:{contactCount,contactScale,correction,atlasHits:cage.atlas.filter(Number.isFinite).length,initial,energy,iterations,residual,minJ,maxJ,volume:after/total,scale,guard,cells:tets.length/6,vertices:binding.bind.length}}
  }
  return {deform,inspect}
}
