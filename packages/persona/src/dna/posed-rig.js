// Read a *validated* rigid re-basing of the 72 bundled RBF solvers. The
// driver ids, output order, kernels, cuts and units remain unchanged.
import {Reader,requireDNA} from './format.js'
import {drivers} from '../posing/solver-data.js'
import {visitGroups} from './rig.js'

function driverRecords(payload,reference){
  const r=new Reader(reference)
  const data=new DataView(payload.buffer,payload.byteOffset,payload.byteLength)
  const skip=()=>r.take(r.u32()*2)
  skip()
  const n=r.u32()
  for(let i=0;i<n;i++)skip()
  r.expect(drivers.length,'RBF solver')
  return drivers.map(([joint,radius,cut,normalize,axis,poses,original])=>{
    const end=r.u32()+r.p
    r.take(r.u32())
    r.expect(4,'RBF input')
    r.take(8)
    r.expect(poses.length,'reference pose')
    for(const id of poses)requireDNA(id===r.u16(),'Unsupported RBF pose order.')
    r.expect(original.length,'RBF quaternion')
    const samples=new Float32Array(original.length)
    for(let k=0;k<samples.length;k++){
      samples[k]=data.getFloat32(r.p)
      requireDNA(Math.abs(r.float()-original[k])<1e-6,'Unsupported RBF driver order.')
    }
    r.take(end-r.p)
    return [joint,radius,cut,normalize,axis,poses,samples]
  })
}
export function readPosedBehavior(layers,table){
  const rows=[],columns=[],values=[]
  // Source writes all columns after re-centering a group. The sparse
  // regression basis omits some previously zero coefficients.
  visitGroups(layers.get('bhvr').payload,(row,col,offset,value)=>{
    rows.push(row)
    columns.push(col)
    values.push(value*(row%9<3?.01:row%9<6?Math.PI/180:1))
  })
  return {drivers:driverRecords(layers.get('rbfb').payload,table.rbfb),
    rows:Uint16Array.from(rows),columns:Uint16Array.from(columns),values:Float64Array.from(values)}
}
