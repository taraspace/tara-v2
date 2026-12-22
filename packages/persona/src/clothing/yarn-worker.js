import {woolPixels} from './shader-wool.js'
import {ribPixels} from './night/knitCrew-yarn.js'

const wool=woolPixels(),rib=ribPixels()
self.postMessage({wool,rib},[wool.buffer,rib.buffer])
