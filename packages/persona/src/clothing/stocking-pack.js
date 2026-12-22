// Shared by rendering, placement, and pose workers. Load data, never JS,
// from the optional local pack. Each span is skip, count, data.
import tables from '../epic/tables.js'
import {workerContact} from '../character/compatibility.js'
const data=tables['Addons/stockings/contact.txt']??workerContact()
export const stockingDetail=!!data
export const tearMasksLow=new Uint8Array(7*128*128*4)
if(data){
  const spans=atob(data)
  for(let c=0,p=0;c<4;c++){
    let index=c
    while(index<tearMasksLow.length){
      if(p+2>spans.length)throw Error('Invalid stocking contact data.')
      index+=4*spans.charCodeAt(p++)
      for(let count=spans.charCodeAt(p++);count>0;count--){
        tearMasksLow[index]=spans.charCodeAt(p++)
        index+=4
      }
    }
  }
}
