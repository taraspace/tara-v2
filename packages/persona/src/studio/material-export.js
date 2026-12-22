import {epicExportNotice} from '../epic/export-terms.js'
import {zipSync,strToU8} from 'fflate'
import {catalog,materialSlot} from './material-slots.js'
import {exportGeometry,bakeOutfit} from './bake.js'

const maps=[
  ['BaseColor',0,null,'sRGB'],['Normal',2,null,'linear'],['Roughness',1,1,'linear'],
  ['Cavity',3,1,'linear'],['Occlusion',3,0,'linear'],['GarmentMask',3,2,'linear']
]
// gl.readPixels starts at the lower left. PNGs start at the upper left.
// Keep padding and use neutral values outside painted/expanded chart edges.
export function tilePixels(source,w,h,name,component){
  const data=new Uint8ClampedArray(4*w*h)
  for(let row=0;row<h;row++){
    let s=(h-1-row)*w*4
    for(let k=row*w*4,end=k+w*4;k<end;k+=4,s+=4){
      if(!source[s+3]){
        if(name==='Normal'){data[k]=128;data[k+1]=128;data[k+2]=255}
        else if(name==='Roughness'||name==='Occlusion'||name==='Cavity'){
          data[k]=data[k+1]=data[k+2]=name==='Roughness'?128:255
        }
      }else if(component===null){
        data[k]=source[s];data[k+1]=source[s+1];data[k+2]=source[s+2]
      }else data[k]=data[k+1]=data[k+2]=source[s+component]
      data[k+3]=255
    }
  }
  return data
}
async function encode(canvas,data,w,h){
  canvas.getContext('2d',{alpha:false}).putImageData(new ImageData(data,w,h),0,0)
  const png=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('PNG encoding failed.')),'image/png'))
  return new Uint8Array(await png.arrayBuffer())
}
export async function textureBundle(stage,size,{faceOnly=false,progress=()=>{}}={}){
  await stage.figure.surface.library.ready()
  if(stage.figure.body.engine!=='epic')throw Error('Use the MetaHuman topology to bake individual tiles.')
  const geometry=exportGeometry(stage.figure)
  const canvas=document.createElement('canvas')
  const files={}
  const descriptor={format:'Humanoit surface',version:1,normal:'OpenGL +Y',uv:'bottom-left',tiles:[]}
  const look=stage.look
  if(look?.creatorMaterials){
    const settings=structuredClone(look.creatorMaterials)
    if(faceOnly)delete settings.items.Body
    descriptor.materialOverrides={...settings,bindings:Object.fromEntries(Object.keys(settings.items).map(k=>[k,catalog[k].slot]))}
  }
  try{
    for(const tile of faceOnly?[0]:[0,1]){
      const region=tile?'Body':'Face',id=1001+tile
      progress('Baking '+region.toLowerCase()+' textures…')
      await new Promise(r=>requestAnimationFrame(r))
      const {maps:images,w,h}=bakeOutfit(stage,geometry,size,{tile})
      const item={region,id,width:w,height:h,maps:{}}
      descriptor.tiles.push(item)
      canvas.width=w;canvas.height=h
      const metal=look&&materialSlot(look,region)?.metal>0||(!tile&&stage.figure.surface.makeup?.enabled)
      const channels=metal?[...maps,['Metallic',1,2,'linear']]:maps
      for(const [name,index,component,colorSpace] of channels){
        if(!tile&&name==='GarmentMask')continue
        const filename=region+'/'+name+'.'+id+'.png'
        item.maps[name]={filename,colorSpace}
        progress('Encoding '+region.toLowerCase()+' · '+name)
        files[filename]=await encode(canvas,tilePixels(images[index],w,h,name,component),w,h)
      }
    }
    files['materials.json']=strToU8(JSON.stringify(descriptor,null,2))
    files['README.txt']=strToU8([
      'Humanoit surface maps','',
      'Use these with the matching neutral OBJ templates or DNA UVs.',
      'The face occupies tile 1001. The body occupies tile 1002 when included.',
      'Use sRGB for BaseColor. Treat all other PNGs as linear data.',
      'Normals use the OpenGL positive green convention. Flip green in a DirectX material.',
      'Cavity contains local creases, occlusion contains the longer-range baked shadow.',
      'The garment mask identifies the integrated outfit. Separate wardrobe meshes are in the GLB.',
      'The display shader also uses view-dependent effects that are absent from static maps.',
      ...epicExportNotice
    ].join('\n'))
    return zipSync(files,{level:0})
  }finally{canvas.width=canvas.height=1;geometry.dispose();stage.render()}
}
