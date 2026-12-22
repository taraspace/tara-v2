import {scalpRadius} from '../portrait/scalp.js'
import {scalpField} from './scalp-field.js'
import {surfaceFit} from './fit-surface.js'
import * as T from 'three'
import {follower} from '../portrait/surface.js'
import {projector} from '../portrait/attachment.js'
import {N,stride,preset,style,knownCut,children} from './curves.js'
import {cutSource,trimFibers} from './trim.js'
import {lockSession} from './locks/session.js'
import {createLockSolver,lockDt} from './locks/motion.js'
import {createLiveLocks} from './locks/live.js'
import {createLockField} from './locks/field.js'
import {settle} from './settle.js'
import {contactField,garmentSurfaces} from './contact.js'
import {earColliders} from './preview.js'
import {simulate,shakeForce,dt} from './dynamics.js'
import {strands} from './render.js'
import {illustratedLocks} from './anime-locks.js'
import {decodeAsset,fittedGeometry,validateGroomAsset} from './import.js'

// Compare the actual fitted output before retiring a reusable bake. A new
// garment field can differ entirely below the tips, even on the same body.
function identical(a,b){
  if(!a||!b||a.length!==b.length)return false
  for(let i=0;i<a.length;i++)if(a[i]!==b[i])return false
  return true
}

export function hairStudio(body,parent){
  const root=new T.Group()
  root.name='Hair Studio'
  parent.add(root)
  let bind,project,base,asset,key,shapeKey,source,view,current,physics,request,model,look,colliders,canShow,lastHead
  let contact,scalp,fitKey,stats,liveTime=null,liveField,liveUpdate,live
  let shakeWorker,illustration
  let mode='Hybrid',preferred,lastGroom,playing,brushing=false,shakeToken=0
  const session=lockSession(root,()=>{
    const restart=physics&&!playing&&root.visible&&wantsLocks()
    if(restart)stop()
    display()
    if(!root.visible||!look?.groom)return
    if(playing)applyMotion(playing)
    else if(!model.hairPlayback&&wantsLocks()&&(restart||look.groom.wind))shake(false)
    api.render?.()
  })
  const wantsLocks=()=>!brushing&&(mode==='Hybrid'||mode==='Locks')
  const ensureLocks=options=>session.ensure(options)
  function surfaces(m){
    const layers=[{positions:m.positions,index:body.triangles,anchor:body.anchor}]
    if(api.wornLayers&&!m.hairPlayback&&!m.preview&&(look?.clothing===false||model?.preview||model?.routinePreview)){
      layers.push(...api.wornLayers(m))
      return layers
    }
    for(const group of parent.parent?.children??[]){
      if(group.visible&&group.userData.ultrahumanGarment)layers.push(...garmentSurfaces(group))
    }
    return layers
  }
  function releaseView(){
    illustration?.dispose();illustration=null
    view?.dispose();view=null
  }
  function clear(){
    stop()
    session.bind(null);releaseView()
    liveField=liveUpdate=null;brushing=false
    source?.removeFromParent();source?.geometry.dispose();source?.material.dispose()
    contact=scalp=fitKey=stats=liveTime=current=null
    base=key=shapeKey=source=playing=null
  }
  function stop(){
    ++shakeToken
    shakeWorker?.terminate()
    shakeWorker=null
    if(request)cancelAnimationFrame(request)
    request=0
    if(view){
      view.resetMotion()
      if(view.guides.visible)view.paint(current.out)
      view.useContact()
    }
    session.view?.applyMotion(null)
    session.view?.useSupport(null)
    physics=live=null
  }
  function shake(pulse=true,kick=[0,0,0],background=true){
    if(!view||!root.visible||playing)return
    stop()
    if(wantsLocks()&&!session.bake&&typeof Worker!=='undefined'){
      if(!pulse)return
      const token=shakeToken
      ensureLocks().then(()=>{if(token===shakeToken)shake(true,kick)}).catch(()=>{})
      return
    }
    const hybrid=wantsLocks()&&session.view
    // Nothing consumes the strand solver while neither the mesh nor its
    // guides are shown (for example while the editable source is visible).
    if(!hybrid&&!view.mesh.visible&&!view.guides.visible)return
    const interval=hybrid?lockDt:dt
    // Keep a manual strand test off the input thread. Live head motion,
    // visible guide lines and Hybrid have separate synchronous consumers.
    let pose,busy=false,ready=false,sent=0
    if(background&&pulse&&!hybrid&&!model.hairPlayback&&view.mesh.visible&&typeof Worker!=='undefined'){
      try{
        const worker=shakeWorker=new Worker(new URL('./strand-worker.js',import.meta.url),{type:'module',name:'Strand shake'})
        worker.onmessage=({data})=>{pose=data;busy=false;ready=true}
        worker.onerror=worker.onmessageerror=()=>{
          if(worker===shakeWorker)shake(pulse,kick,false)
        }
        const {out,holds}=current
        worker.postMessage({styled:{out,holds},kick,contact:contact.data,scalp:scalp.data})
      }catch{
        shakeWorker?.terminate()
        shakeWorker=null
      }
    }
    const solver=physics=shakeWorker??(hybrid?
      createLockSolver(session.bake.rig,look.groom,{scalp,contact:liveField??contact,colliders:earColliders}):
      simulate(current,look.groom,earColliders,scalp,contact))
    let clock=0,last=performance.now(),acc=0,frameTime=0
    function tick(now){
      if(physics!==solver)return
      // Steady wind used to step and render on every display frame forever.
      // Keep the breeze, but pause it while the tab is hidden or a body drag
      // owns the frame, and refresh at half rate once the shake has played out.
      if(clock>=3.6&&look?.groom?.wind){
        if(document.hidden||look.bodyEditing||model?.bodyEditing){last=now;acc=0;request=requestAnimationFrame(tick);return}
        if(now-frameTime<33){request=requestAnimationFrame(tick);return}
        frameTime=now
      }
      acc+=Math.min(.05,(now-last)/1000);last=now
      let changed=false
      if(clock>=3.6&&!look.groom.wind)acc=0
      while(acc>=interval){
        if(!shakeWorker)solver.step(clock,pulse?shakeForce(clock):0,clock<.09?kick:undefined)
        clock+=interval;acc-=interval;changed=true
      }
      if(shakeWorker)changed=ready
      if(changed){
        ready=false
        if(hybrid)hybrid.applyMotion(solver.delta,solver.fan)
        else{
          view.motion.image.data.set(pose??solver.delta);view.motion.needsUpdate=true
          if(view.guides.visible)view.paint(solver.p)
        }
        // Only the Hybrid core casts shadows. Moving transparent strands
        // or guide lines leaves the existing light-space depth map valid.
        if(!model.hairPlayback)api.render?.(!!hybrid)
      }
      // One request in flight, even if the display runs ahead of the solver.
      // Send the consumed buffer back for reuse and coalesce elapsed steps.
      if(shakeWorker&&!busy&&clock>sent){
        const {stiffness,damping,wind}=look.groom
        shakeWorker.postMessage({until:clock,settings:{stiffness,damping,wind},pose},pose?[pose.buffer]:[])
        sent=clock;busy=true;pose=null
      }
      if(clock<3.6||look.groom.wind||busy)request=requestAnimationFrame(tick)
      else{
        shakeWorker?.terminate()
        shakeWorker=physics=null
      }
    }
    request=requestAnimationFrame(tick)
  }
  function display(v=mode){
    if(v!==mode&&physics)stop()
    mode=v
    if(source){
      source.visible=!!look.groom?.pending||v==='Shape'
      source.material.wireframe=!!look.groom?.wire
    }
    if(!view||!look?.groom)return
    const hybrid=session.view
    if(wantsLocks()&&root.visible)session.schedule()
    view.guides.visible=v==='Guides'
    if(hybrid){
      hybrid.mesh.visible=wantsLocks()&&!source?.visible
      hybrid.setDebug(v)
      if(hybrid.mesh.visible)hybrid.update(look,!!playing||liveTime!==null)
    }
    if(hybrid?.mesh.visible)view.suspend()
    else view.resume()
    view.mesh.visible=!view.guides.visible&&!source?.visible&&!hybrid?.mesh.visible
  }
  function material(dynamic=false){
    if(session.view?.mesh.visible)session.view.update(look,dynamic)
    // The editable source also supplies library thumbnails and brush strokes.
    if(!dynamic||!session.view?.mesh.visible)view.update(look,dynamic)
  }
  function applyMotion(preview){
    const {motion,hairKey}=preview
    if(hairKey&&hairKey!=='strands'){
      // A replacement player can be preparing another fit while this one
      // finishes. Equal-sized palettes can still describe different locks.
      if(hairKey===session.bake?.key){
        session.view.applyMotion(motion,preview.fan)
        session.view.useSupport(preview.supportA,preview.supportB,preview.supportMix)
      }
      return
    }
    view.useContact(preview.contact,preview.contactSlots,preview.strandOrder)
    if(motion&&motion.length!==view.motion.image.data.length)throw Error('Hair guides changed during playback. Rebuild Dynamic.')
    if(motion){
      view.motion.image.data.set(motion)
      view.motion.needsUpdate=true
      if(view.guides.visible){
        const p=view.guidePose??=current.out.slice()
        for(let i=0;i<p.length;i++)p[i]=current.out[i]+motion[i+Math.floor(i/3)]
        view.paint(p)
      }
    }
  }
  function update(m,appearance,visible=true){
    const loadPreview=m.loadPreview&&model?.rest===m.rest
    // Editor controls can delete or replace the groom on the same look object.
    const switched=lastGroom!==appearance.groom
    if(switched&&physics)stop()
    if(!appearance.groom&&lastGroom){
      clear();asset=null;api.assetId=undefined
    }
    model=m;look=appearance;canShow=visible
    const s=lastGroom=appearance.groom
    const target=s?.renderMode==='strands'?'Strands':'Hybrid'
    if(switched||preferred!==target||(m.preview||m.hairPlayback)&&target!==mode){
      preferred=target
      if(!brushing&&s)display(target)
    }
    const canSee=root.visible
    root.visible=!!(visible&&appearance.hair==='studio'&&s)
    if(!root.visible){
      if(physics||playing||canSee)stop()
      playing=null
      // Keep the latest inputs for refresh, but don't touch the fitted
      // buffers until a visible frame or an explicit bake needs them.
      lastHead=null
      return
    }
    // The portrait transform carries the fitted strands with the skull.
    // A load test changes support, without authoring a new scalp or outfit.
    if((appearance.bodyEditing||loadPreview)&&canSee&&view&&!s.pending){
      if(physics||playing)stop()
      lastHead=playing=null
      material(loadPreview)
      return
    }
    const old=parent.quaternion.clone()
    const previous=lastHead
    lastHead=old
    if(m.preview&&playing===m.preview&&view){
      material(true)
      applyMotion(playing)
      return
    }
    // Unrecorded clips drive the live spines continuously. Rasterize the
    // moving outfit at the key rate, decoupled from the display refresh.
    // A live routine is always based on the original fit. Re-showing it
    // must not refit against a posed scalp or replace the in-flight rig.
    if(m.routinePreview&&playing){stop();playing=null}
    if(m.hairPlayback&&(canSee||m.routinePreview)&&view&&!playing){
      const now=performance.now(),hybrid=session.view?.mesh.visible&&session.view
      if(wantsLocks()&&!hybrid&&typeof Worker!=='undefined'){
        // Keep the fitted shape attached to the head until the new lock
        // bake arrives. Never spin up a second, dense solver for this gap.
        session.schedule()
        material(false)
        return
      }
      if(hybrid&&!live){
        stop()
        liveTime=liveField=null
        liveUpdate?.reset?.()
        live=createLiveLocks(session.bake.rig,s,{scalp,colliders:earColliders,contact})
        physics=live.solver
      }
      if(liveTime===null||now-liveTime>=100){
        if(hybrid){
          liveField=(liveUpdate??=createLockField())(surfaces(m),parent.matrix.clone().invert())
          session.view.useSupport(liveField.support())
        }else view.useSurface(contactField(surfaces(m),parent.matrix.clone().invert()))
        liveTime=now
      }
      material(true)
      if(hybrid){
        const steps=physics.stats.steps
        const motion=live.update(parent.matrix,now/1000,liveField)
        if(steps!==physics.stats.steps)hybrid.applyMotion(motion,physics.fan)
      }else if(!physics&&previous?.angleTo(old)>.004)shake(false,[(previous.y-old.y)*200,0,(previous.x-old.x)*160])
      return
    }
    if(liveTime!==null){
      if(live)stop()
      view?.useSurface(contact)
      liveTime=liveField=liveUpdate=null
      session.view?.useSupport(null)
    }
    const leaving=!!playing
    if(playing||m.preview)stop()
    playing=null
    fit(m,s)
    if(s.pending){display();return}
    playing=m.preview
    display()
    if(!playing||!session.view?.mesh.visible)view.update(look,!!playing)
    if(playing){
      applyMotion(playing)
      return
    }
    colliders=earColliders
    const change=leaving?0:previous?.angleTo(old)??0
    if(change>.004&&change<1.4)shake(false,[(previous.y-old.y)*200,0,(previous.x-old.x)*160])
    else if(s.wind&&!physics)shake(false)
  }
  function fit(m,s,matrix=parent.matrix){
    // The portrait parent follows the animated skull. Bind the groom to
    // the fitted scalp once, so each expression keeps the same strands.
    const head=m.preview?.scalp??m.head??m.rest?.head
    if(s.cut==='custom'){
      if(!asset)throw Error('Reopen the project file containing this wig.')
      validateGroomAsset(s,asset)
      const next=asset.strandOnly?'strands':JSON.stringify(s.fit)
      if(shapeKey!==next){
        clear()
        shapeKey=next
        if(!asset.strandOnly){
          source=new T.Mesh(fittedGeometry(asset,s.fit),new T.MeshStandardMaterial({side:T.DoubleSide,roughness:.55,color:0x8d847f}))
          source.name='Wig reference';root.add(source)
        }
      }
      if(s.pending)return
      if(!asset.src)throw Error('Approve this shape before editing strands.')
    }else if(source)clear()
    if(base?.cut!==s.cut){
      base=s.cut==='custom'?{...asset,cut:s.cut}:{...preset(s.cut),cut:s.cut}
      const roots=new Float32Array(base.src.length/N)
      for(let k=0;k<roots.length;k+=3)roots.set(base.src.subarray(k*N,k*N+3),k)
      bind=(project??=projector(body,true,true))(roots)
      base.roots=roots
      if(base.fibers){
        const points=new Float32Array(base.fibers.length/N)
        for(let k=0;k<points.length;k+=3)points.set(base.fibers.subarray(k*N,k*N+3),k)
        base.bindFibers=project(points)
        base.fiberRoots=new Float32Array(points.length)
      }
      key=null
    }
    const roots=new Float32Array(base.roots.length)
    bind(roots,head)
    const {cut,density,length,part,volume,curl,clump,frizz,hold,zones,edits}=s
    if(!Number.isInteger(density)||density<1||density>20000||!knownCut(cut))throw Error('Invalid hair preset or strand count.')
    const geometryEdits=edits.filter(e=>e.op!=='Tint'&&e.op!=='Untint')
    const next=JSON.stringify([cut,density,length,part,volume,curl,clump,frizz,hold,zones,geometryEdits,s.curlGuides,s.endHeight,s.tipVariation])
    const layers=m.preview?null:surfaces(m)
    const signature=layers?surfaceFit(fitKey,layers,matrix):fitKey
    const edited=key!==next||!base.prev||roots.some((x,i)=>Math.abs(x-base.prev[i])>.00001)
    if(!edited&&signature===fitKey)return
    const field=contact&&signature===fitKey?contact:contactField(layers??surfaces(m),matrix.clone().invert())
    if(!edited&&identical(contact?.data,field.data)){fitKey=signature;return}
    base.bindFibers?.(base.fiberRoots,head)
    if(base.strandOnly&&(base.endHeight!==s.endHeight||base.tipVariation!==s.tipVariation)){
      // The cut never moves a root, so existing scalp bindings stay valid.
      base={...base,...cutSource(asset,s),endHeight:s.endHeight,tipVariation:s.tipVariation}
    }
    const styled=style(base,s,roots)
    const fibers=children(base,styled,s)
    const follow=cut==='custom'&&!base.strandOnly&&s.fit?.follow?{base,groom:s}:null
    stats=settle(styled,fibers,field,follow,s.curlGuides)
    trimFibers(base,fibers,s)
    fitKey=signature
    if(!edited&&view&&identical(current.out,styled.out)&&identical(view.fibers.out,fibers.out)){
      // The collision texture can still have changed. Keep both the running
      // solver and any in-flight lock build bound to the same field object.
      contact.data.set(field.data)
      shakeWorker?.postMessage({contact:contact.data})
      view.useSurface(contact)
      session.view?.useSurface(contact)
      return
    }
    stop();releaseView()
    current=styled
    scalp=scalpField(body,head)
    contact=field
    view=strands(base,current,s,scalp,fibers,contact,{
      body:()=>fitKey&&{...fitKey.layers[0],inverse:fitKey.inverse},
      render:()=>{if(root.visible&&view?.mesh.visible)api.render?.(false)}
    })
    root.add(view.mesh,view.guides)
    session.bind({base,current,fibers,scalp,contact})
    key=next;base.prev=roots
    view.guides.visible=mode==='Guides'
    view.mesh.visible=!view.guides.visible&&!source?.visible
  }
  // Playback includes the equipped hairstyle even if it starts hidden.
  // Resolve it once when a job actually needs its guides and followers.
  function fitMotion(frame,settings){
    if(model?.preview&&view&&model.preview.scalp===frame.head&&!api.wornLayers){
      // The original clothing groups are hidden during preview. The previous
      // fitted rest field remains authoritative when editing this same actor.
      fit(model,settings)
    }else if(model&&!model.preview&&!model.hairPlayback&&!model.loadPreview&&model.rest===frame.rest){
      fit(model,settings)
    }else{
      // The previous loop may still be playing during a replacement bake.
      // Use the requested pose's skull transform, never the playhead's.
      const skull=new T.Object3D()
      follower(body.anchor,skull)(frame.positions,frame.head.anchor)
      fit(frame,settings,skull.matrix)
    }
  }
  function prepareMotion(frame,settings){
    fitMotion(frame,settings)
    if(settings.renderMode!=='strands'&&!session.bake)return ensureLocks()
  }
  function bakeInput(frame,settings){
    fitMotion(frame,settings)
    if(settings.renderMode!=='strands'&&typeof Worker!=='undefined'&&!session.bake)
      throw Error('The hairstyle changed during motion setup. Restart Dynamic.')
    if(settings.renderMode!=='strands'&&session.bake){
      const {rig,key:lockKey}=session.bake
      return {settings,rig,lockKey,scale:frame.head.scale}
    }
    const {out,ids,times}=view.fibers
    return {settings,src:base.fibers?base.src.slice():null,scale:frame.head.scale,
      rest:current.out.slice(),fibers:{out,ids,times}}
  }
  // Predict the exact portrait transform without moving the displayed head.
  const nextSkull=new T.Group(),nextWorld=new T.Matrix4(),followNext=follower(body.anchor,nextSkull)
  function prepareOrder(sample,slots){
    if(!playing||!root.visible||!view?.mesh.visible||!parent.parent)return
    followNext(sample.positions[0],sample.positions[1])
    nextWorld.multiplyMatrices(parent.parent.matrixWorld,nextSkull.matrix).multiply(root.matrix).multiply(view.mesh.matrix)
    return view.prepareOrder(nextWorld,sample,slots)
  }
  // The live preview temporarily substitutes a solid illustration. Keep
  // diagnostics and the editable groom independent of the selected style.
  function prepareAnime(pipelineLook){
    if(!root.visible||!view||!look?.groom||source?.visible||mode==='Guides'||mode==='Locks')return
    illustration??=illustratedLocks(base,current,view)
    return illustration.prepare(api,{...look,animeShading:pipelineLook.animeShading??pipelineLook.pipelineSettings?.anime})
  }
  let radius
  const api={root,update,shake,stop,display,prepareMotion,bakeInput,ensureLocks,prepareOrder,prepareAnime,
    watchLocks:session.watch,get lockStatus(){return session.status},
    get locks(){return session.bake},get hybrid(){return session.view},
    brush(active){brushing=active;display();if(view)material(!!playing)},
    dispose(){clear();session.dispose();root.removeFromParent()},
    attach(id,bytes){const next=bytes?decodeAsset(bytes):null;clear();asset=next;api.assetId=id;preferred=undefined;mode='Hybrid'},
    refresh(){if(model){update(model,look,canShow);api.render?.()}},
    refit(){
      fitKey=null
      if(root.visible)api.refresh()
      else if(model&&look.hair==='studio'&&!look.groom?.pending)fit(model,look.groom)
    },
    get scalpRadius(){return radius??=scalpRadius(body)},
    get contact(){return contact},get scalp(){return scalp},get stats(){return stats},
    get source(){return source},get view(){return view},get asset(){return asset},
    get styled(){return current},get base(){return base},get colliders(){return colliders},
    get mode(){return mode},get simulation(){return physics}}
  return api
}
