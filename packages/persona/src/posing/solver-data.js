import {decodeSolver} from './decode-solver.js'
import tables from '../epic/tables.js'
import {direct,readComponent,workerPose} from '../character/direct.js'

const data=!direct?decodeSolver(tables['posing/solver-data.js']):typeof DedicatedWorkerGlobalScope!=='undefined'?workerPose():await readComponent('pose')
export const {drivers,twists,count,rows,columns,basis,packed,predictor}=data
