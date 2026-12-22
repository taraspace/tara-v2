import * as T from 'three'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
import {readLocalGLB} from '../wardrobe/import.js'
import {button,div,h,info,attr,select,row,titleRow} from '../app/ui.js'
import {sampleBust,isolateHair,bustFit,mannequinYaw,defaultThreshold} from './key.js'

// Ignore the keyed mannequin and use the median to suppress baked highlights.
function baseColor({colors},{mask}){
  return '#'+[0,1,2].map(channel=>{
    const histogram=new Uint32Array(256)
    let count=0
    for(let i=0;i<mask.length;i++)if(!mask[i]){
      histogram[Math.min(255,Math.round(colors[i*3+channel]*255))]++
      count++
    }
    let sum=0
    return histogram.findIndex(n=>(sum+=n)>=count/2).toString(16).padStart(2,'0')
  }).join('')
}

export async function cleanBust(file,key,signal,generated=false,radius){
  if(file.size>96e6)throw Error('Use a textured GLB under 96 MB.')
  const root=await readLocalGLB(file)
  // P2 exports +X forward. Humanoit looks down -Z at the front of the head.
  if(generated)root.rotateY(-Math.PI/2)
  const dispose=o=>o.traverse(child=>{
    if(!child.isMesh)return
    child.geometry.dispose()
    for(const mat of [child.material].flat()){
      for(const t of Object.values(mat))if(t?.isTexture)t.dispose()
      mat.dispose()
    }
  })
  let renderer,orbit,dialog
  const mesh=new T.Mesh(new T.BufferGeometry(),new T.MeshBasicMaterial({side:T.DoubleSide,vertexColors:true}))
  try{
    if(signal.aborted)return
    let samples=sampleBust(root),oriented=generated
    renderer=new T.WebGLRenderer({antialias:true})
    renderer.setSize(640,640,false)
    renderer.setClearColor(0x999999)
    const camera=new T.PerspectiveCamera(34,1,.0001,10000)
    const scene=new T.Scene(),box=new T.Box3().setFromObject(root),size=box.getSize(new T.Vector3()).length()
    if(!size||!Number.isFinite(size))throw Error('Invalid mannequin bounds.')
    orbit=new OrbitControls(camera,renderer.domElement)
    box.getCenter(orbit.target)
    camera.position.copy(orbit.target);camera.position.z+=size*1.46
    orbit.minDistance=size*.08;orbit.maxDistance=size*4;orbit.update()
    const render=()=>renderer.render(scene,camera)
    orbit.addEventListener('change',render)
    const sun=new T.DirectionalLight(0xffffff,1.8)
    sun.position.set(2,3,3)
    scene.add(root,mesh,new T.AmbientLight(0xffffff,2),sun)
    let result,mode='Hair'
    const threshold=attr(h('input'),{type:'range',min:3,max:75,value:defaultThreshold*100,'aria-label':'Color threshold'})
    const message=info('')
    const accept=button('Fit cleaned hair',()=>dialog.close('fit'),'Scan','primary fill')
    const labels=['Raw','Mask','Hair']
    const modes=labels.map(label=>button(label,()=>{mode=label;refresh()},'','secondary'))
    function refresh(){
      result=isolateHair(samples,key,+threshold.value/100)
      if(!oriented&&!result.error){
        const yaw=mannequinYaw(samples,result)
        if(yaw){
          root.rotateY(yaw)
          samples=sampleBust(root)
          result=isolateHair(samples,key,+threshold.value/100)
          box.setFromObject(root).getCenter(orbit.target)
          camera.position.copy(orbit.target);camera.position.z+=size*1.46
          orbit.update()
        }
        oriented=true
      }
      modes.forEach((btn,i)=>btn.setAttribute('aria-pressed',labels[i]===mode))
      mesh.geometry.dispose()
      const geo=mesh.geometry=new T.BufferGeometry()
      root.visible=mode==='Raw'
      mesh.visible=!root.visible
      mesh.material.dispose()
      if(mode==='Mask'){
        const colors=new Float32Array(samples.positions.length)
        result.mask.forEach((discard,i)=>colors.fill(discard?.035:1,i*9,i*9+9))
        geo.setAttribute('position',new T.BufferAttribute(samples.positions,3))
        geo.setAttribute('color',new T.BufferAttribute(colors,3))
        mesh.material=new T.MeshBasicMaterial({vertexColors:true,side:T.DoubleSide})
      }else{
        geo.setAttribute('position',new T.BufferAttribute(result.positions,3))
        geo.setIndex(new T.BufferAttribute(result.indices,1))
        geo.computeVertexNormals()
        mesh.material=new T.MeshStandardMaterial({color:0x453e3c,side:T.DoubleSide})
      }
      message.textContent=result.error||Math.round(result.ratio*100)+'% removed · '+(result.indices.length/3).toLocaleString()+' triangles kept. '+
        (result.warning||'Check the ears, shoulders and tips.')
      accept.disabled=!!result.error
      render()
    }
    threshold.oninput=refresh
    dialog=h('dialog','groom-clean stack',titleRow('Remove mannequin'),renderer.domElement,
      div('groom-row',...modes),row('Key',select('Mannequin color',[['lime','Green'],['magenta','Magenta']],key,v=>{key=v;refresh()})),
      row('Threshold',threshold),message,div('groom-row',button('Cancel',()=>dialog.close(),'X','secondary'),accept))
    dialog.setAttribute('aria-label','Remove mannequin')
    document.body.append(dialog)
    refresh()
    const selected=await new Promise(resolve=>{
      dialog.onclose=()=>resolve(dialog.returnValue==='fit')
      signal.addEventListener('abort',()=>dialog.close(),{once:true})
      dialog.showModal()
    })
    if(selected&&!signal.aborted){
      const {positions,indices,flowMap}=result
      const {registered,...fit}=bustFit(samples,result,radius)
      if(flowMap&&!registered)delete flowMap.coverage
      return {positions,indices,flowMap,color:baseColor(samples,result),fit}
    }
  }finally{
    dialog?.remove();orbit?.dispose();renderer?.dispose()
    dispose(root);dispose(mesh)
  }
}
