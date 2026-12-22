import {drivers} from './solver-data.js'

// Match the *responses* to equivalent driver targets. The two arms keep
// independent activations, so raising only one arm still works. Never mirror
// the final vertices, the pose, or an imported asymmetric neutral body.
const cache=new WeakMap()
function correspondences(data,rows,columns){
  const {jointNames:names,parents}=data
  const slots=new Map()
  for(let k=0;k<rows.length;k++)slots.set(rows[k]*215+columns[k],k)
  const controls=new Map()
  for(const name of ['clavicle','upperarm']){
    const get=side=>drivers.find(d=>names[d[0]]===name+side)
    const left=get('_l'),right=get('_r')
    if(!left||!right||left[6].length!==right[6].length||!left[6].every((v,i)=>v===right[6][i]))
      throw Error('Shoulder targets do not match')
    for(let i=1;i<left[5].length;i++)controls.set(left[5][i],right[5][i])
  }
  const pairs=[]
  for(let k=0;k<rows.length;k++){
    const col=controls.get(columns[k])
    if(col===undefined)continue
    const joint=Math.floor(rows[k]/9),axis=rows[k]%9
    if(!names[joint].endsWith('_l'))continue
    const partner=names.indexOf(names[joint].slice(0,-1)+'r')
    const index=slots.get((9*partner+axis)*215+col)
    if(index===undefined)continue
    // Paired parent frames differ by reflection and a half-turn. Translation
    // reverses all three axes. The shared spine frame has local Z lateral.
    const shared=parents[joint]===parents[partner]
    const sign=axis<3&&(!shared||axis===2)?-1:1
    pairs.push([k,index,sign])
  }
  return pairs
}
export function balanceShoulders(data,rows,columns,values){
  if(!cache.has(data))cache.set(data,correspondences(data,rows,columns))
  for(const [a,b,sign] of cache.get(data)){
    values[a]=(values[a]+sign*values[b])*.5
    values[b]=sign*values[a]
  }
}
