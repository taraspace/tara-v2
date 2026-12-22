import * as T from 'three'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
import {registerSkull} from '../head/tissue/skull.js'
import {createTissue} from '../head/tissue/index.js'
import {browMuscles} from '../head/brow-muscles.js'
import {h,attr,div,tool,choose,select,pressed,span} from './ui.js'
import './tissue-view.css'

// Inspect a detached simulation of the current identity. Only the named
// activations are passed to the volume, leaving global pose and gaze alone.
export function tissueView(ctx){
  const {body}=ctx,rig=body.head,settings=ctx.s.head
  const neutral=rig.apply({positions:body.anchor},{...settings,expression:{},rawExpression:{}}).head
  const parts=[neutral.anchor,neutral.teeth,neutral.eyeLeft,neutral.eyeRight]
  const rest=new Float32Array(parts.reduce((n,p)=>n+p.length,0))
  let offset=0
  for(const p of parts){rest.set(p,offset);offset+=p.length}
  const skull=registerSkull(rest,body.triangles)
  const tissue=createTissue(body)
  const current=typeof settings.expression==='string'?rig.expressionPresets[settings.expression]?.values:settings.expression
  const samples={current:['As edited',current||{}],lift:['Raise both brows',{frontalMedialL:1,frontalMedialR:1,frontalLateralL:1,frontalLateralR:1}],
    gather:['Furrow',rig.expressionPresets.browFurrow.values],query:['Question',rig.expressionPresets.browQuery.values],
    ring:['Orbital squeeze',{orbitalSqueezeL:1,orbitalSqueezeR:1}]}
  for(const [id,label] of browMuscles)samples[id]=[label,{[id]:1}]
  let action=browMuscles.some(([id])=>current?.[id])?'current':'query'
  const renderer=new T.WebGLRenderer({antialias:true,alpha:true})
  renderer.setPixelRatio(Math.min(devicePixelRatio,2))
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-110,110,80,-80,.1,1500)
  const orbit=new OrbitControls(camera,renderer.domElement)
  camera.position.set(65,18,440);orbit.target.set(0,24,72)
  orbit.minZoom=.65;orbit.maxZoom=4;orbit.update()
  scene.add(new T.HemisphereLight(0xdceaff,0xf1bfab,1.35))
  for(const [x,y,z,gain] of [[-100,170,190,2.15],[140,30,-60,1.8]]){
    const l=new T.DirectionalLight(0xfff3e2,gain)
    l.position.set(x,y,z);scene.add(l)
  }
  const mesh=(positions,index,material)=>{
    const g=new T.BufferGeometry()
    g.setAttribute('position',new T.BufferAttribute(positions,3))
    g.setIndex(new T.BufferAttribute(index,1))
    g.computeVertexNormals()
    const m=new T.Mesh(g,material)
    scene.add(m)
    return m
  }
  const boneMat=new T.MeshStandardMaterial({color:0xb1a89b,roughness:.86,side:T.DoubleSide})
  for(const b of Object.values(skull.bones))mesh(b.positions,b.triangles,boneMat)
  const first=tissue.inspect(rest,{}),length=first.p.length
  const shell=mesh(new Float32Array(length),first.surface.map(i=>i/3),
    new T.MeshBasicMaterial({color:0x95dfdf,wireframe:true,transparent:true,opacity:.35,depthWrite:false}))
  shell.frustumCulled=false
  const geo=new T.CylinderGeometry(1,1,1,9)
  const fibres=new T.InstancedMesh(geo,new T.MeshStandardMaterial({roughness:.72}),first.fibres.length*24)
  fibres.frustumCulled=false;scene.add(fibres)
  const axis=new T.Vector3(0,1,0),a=new T.Vector3(),b=a.clone(),dir=a.clone(),frame=new T.Object3D()
  const activeColor=new T.Color(0xff582c),passiveColor=new T.Color(0x84423b),color=new T.Color()
  const draw=()=>renderer.render(scene,camera)
  const activation=attr(h('input'),{type:'range',min:0,max:100,value:100,'aria-label':'Muscle drive'})
  const amount=h('output')
  function update(){
    const t=activation.valueAsNumber/100
    amount.textContent=activation.value+'%'
    const weights=Object.fromEntries(Object.entries(samples[action][1]).map(([k,v])=>[k,v*t]))
    const {p,fibres:links}=tissue.inspect(rest,weights)
    shell.geometry.attributes.position.array.set(p)
    shell.geometry.attributes.position.needsUpdate=true
    let i=0
    for(const f of links)for(let j=3;j<f.route.length;j+=3){
      a.fromArray(f.route,j-3);b.fromArray(f.route,j);dir.subVectors(b,a)
      frame.position.lerpVectors(a,b,.5)
      frame.scale.set(.86,dir.length(),.86)
      frame.quaternion.setFromUnitVectors(axis,dir.normalize())
      frame.updateMatrix();fibres.setMatrixAt(i,frame.matrix)
      fibres.setColorAt(i++,color.lerpColors(passiveColor,activeColor,f.activation))
    }
    fibres.count=i
    fibres.instanceMatrix.needsUpdate=true;fibres.instanceColor.needsUpdate=true
    draw()
  }
  const viewport=div('tissue-canvas',renderer.domElement)
  const layers=choose('Visible anatomy',[['bone','Bone'],['fibres','Muscle paths'],['shell','Tissue mesh']],'fibres',id=>{
    for(const b of layers.children)pressed(b,b.dataset.id===id)
    shell.visible=id==='shell';fibres.visible=id!=='bone'
    draw()
  })
  shell.visible=false
  const selection=select('Simulated action',Object.entries(samples).map(([k,[label]])=>[k,label]),action,v=>{action=v;update()})
  const credit=attr(h('a','','BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International'),{href:'./licenses/BodyParts3D.txt',target:'_blank',rel:'noopener'})
  const modal=attr(h('dialog','tissue-view',
    div('tissue-line',h('h2','','Upper face'),layers,tool('X','Close anatomy',()=>modal.close())),
    viewport,div('tissue-line',selection,span('','Drive'),activation,amount),
    h('p','','Drag to rotate and scroll to zoom. Orange paths show activation. Preview only.'),
    h('p','','Estimated anatomy fitted to this face. ',credit)
  ),{'aria-label':'Upper face simulation'})
  const observer=new ResizeObserver(()=>{
    const w=viewport.clientWidth,h=viewport.clientHeight
    if(!w||!h)return
    const y=Math.max(86,104*h/w)
    Object.assign(camera,{left:-y*w/h,right:y*w/h,top:y,bottom:-y})
    camera.updateProjectionMatrix()
    renderer.setSize(w,h,false);draw()
  })
  modal.onclose=()=>{
    observer.disconnect();orbit.dispose()
    scene.traverse(o=>{o.geometry?.dispose();o.material?.dispose();if(o.isInstancedMesh)o.dispose()})
    renderer.dispose();modal.remove()
  }
  modal.onkeydown=e=>e.stopPropagation()
  activation.oninput=update
  orbit.addEventListener('change',draw)
  document.body.append(modal);modal.showModal();observer.observe(viewport)
  update()
}
