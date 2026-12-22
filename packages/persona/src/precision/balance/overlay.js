import {rfMarks} from './rf.js'
import {landmarks,links} from './geometry.js'

// Vector interpretation of the supplied MBA RF illustration. Keep one half
// and reflect it, preserving the construction lines separately from outlines.
const half='M250 54H170L71 125V240L55 290L71 344V383L98 465L143 523L207 575H250 M71 240L114 210L207 240L233 277V359L223 390L250 397 M71 240L114 227L157 241L198 254L224 290V390L250 409 M71 240L119 276L131 259L157 251L197 282L157 296L114 281 M120 282L120 275 M197 282L157 251L173 265V275L164 285H151L141 274L142 261L150 253 M157 241L198 269L210 290H197 M224 290L164 335 M224 290L192 335L208 384L224 336 M55 290L143 450L87 290L108 275 M71 344L83 371L143 450L183 464L201 365 M89 434L143 450L174 545 M143 450L201 365 M143 450L183 464L233 448L250 453 M224 390L208 384L207 401L224 406L183 464L163 480L183 510L174 524L183 554 M220 393L250 414 M234 407L233 448L224 478L234 492L183 510H250 M183 464H208L233 461L250 470 M183 464L222 492H250 M214 510L193 541L201 570 M217 575L209 546L224 523L250 515 M233 575L250 561'
const dashed='M141 76L212 100L250 111 M90 113L114 183L71 240H207L181 204H250 M114 183L181 204L212 100 M120 282H197 M114 282L145 304H167L197 282 M87 290V336L143 395H181 M78 407L143 450'
const n=x=>x.toFixed(2)
function template(origin,right,down,alpha){
  const [x,y]=right,[u,v]=down
  return '<g class="rf-mask" opacity="'+alpha+'" transform="matrix('+[x,y,u,v,...origin].join(' ')+') translate(-250 -268)">'+
    ['', ' transform="translate(500 0) scale(-1 1)"'].map(t=>'<g'+t+'><path d="'+half+'"/><path stroke-dasharray="3 4" d="'+dashed+'"/><circle cx="157" cy="268" r="5"/></g>').join('')+'</g>'
}
export function drawGuide(point,mirror,{projectBase=point,target,enabled,mask,opacity,frame,baseline,showErrors,brows=[]}){
  const {eyes,origin,chin,marks,cheeks}=landmarks(point,mirror)
  const [a,b]=eyes,dx=b[0]-a[0],dy=b[1]-a[1],dist=Math.hypot(dx,dy)
  if(dist<12||dx<=0)return ''
  let c=dx/dist,s=dy/dist
  const along=p=>(p[0]-origin[0])*c+(p[1]-origin[1])*s
  const across=p=>(p[1]-origin[1])*c-(p[0]-origin[0])*s
  let w=along(cheeks[1])-along(cheeks[0]),h=across(chin)
  // A frontal stencil is misleading in profile. Test foreshortening using
  // landmarks so this also follows head pose, pan, roll and camera projection.
  if(h<30||w/h<.94||w/h>1.78||Math.abs(along(point(17088)))>.10*w||
    Math.abs(along(chin))>.12*w||along(point(3896))<along(point(4009)))return ''
  // Reproject the original outer eye corners for pan, roll and zoom. Their distance in the
  // frozen neutral pose converts template millimetres to screen pixels.
  let base=origin
  if(frame&&baseline){
    const i=3896,j=mirror(i),a=projectBase(j),b=projectBase(i)
    const length=Math.hypot(b[0]-a[0],b[1]-a[1])
    const mm=1000*Math.hypot(baseline[i*3]-baseline[j*3],baseline[i*3+1]-baseline[j*3+1])
    if(length<10||mm<1)return ''
    const px=length/mm
    c=(b[0]-a[0])/length;s=(b[1]-a[1])/length
    const x=px*(frame.x-500*(baseline[i*3]+baseline[j*3]))
    const y=px*(500*(baseline[i*3+1]+baseline[j*3+1])-frame.y)
    base=[(a[0]+b[0])/2+c*x-s*y,(a[1]+b[1])/2+s*x+c*y]
    w=387*frame.unit*px;h=307*frame.unit*px
  }
  const at=(u,v)=>[base[0]+u*c-v*s,base[1]+u*s+v*c]
  const coord=p=>n(p[0])+' '+n(p[1])
  const line=(a,b)=>'M'+coord(a)+'L'+coord(b)
  let actual='',ticks='',guides=''
  const dot=p=>actual+='<circle cx="'+n(p[0])+'" cy="'+n(p[1])+'" r="2.7"/>'
  for(const {key,vertical} of links){
    if(!enabled.has(key))continue
    const mark=marks[key]
    if(vertical){
      const y=h*target[key]
      dot(mark)
      ticks+=line(at(-10,y),at(10,y))
      guides+=line(at(-.31*w,y),at(.31*w,y))
    }else{
      const level={eyeSpace:0,noseWidth:116,mouthWidth:196,jawWidth:197}
      const y=frame?level[key]*h/307:(across(mark[0])+across(mark[1]))/2,u=w*target[key]/2
      for(const sign of [-1,1]){
        ticks+=line(at(sign*u,y-6),at(sign*u,y+6))
        if(key==='eyeSpace')guides+=line(at(sign*u,-.18*h),at(sign*u,.73*h))
      }
      guides+=line(at(-u,y),at(u,y))
      mark.forEach(dot)
    }
  }
  let gaps='',dots=''
  if(frame&&showErrors){
    const mm=(x,y)=>at((x-frame.x)*w/387/frame.unit,(frame.y-y)*h/307/frame.unit)
    for(const {x,top,bottom,tx,upper,lower} of brows){
      const dy=enabled.has('brows')?0:.5*(top+bottom-upper-lower)
      const dr=enabled.has('thickness')?0:.5*(top-bottom-upper+lower)
      for(const [y,goal] of [[top,upper+dy+dr],[bottom,lower+dy-dr]]){
        const p=mm(x,y)
        gaps+=line(p,mm(enabled.has('brows')?tx:x,goal))
        dots+='<circle class="brow-edge" cx="'+n(p[0])+'" cy="'+n(p[1])+'" r="1.6"/>'
      }
    }
    for(const {id,x,y} of rfMarks(enabled,mirror)){
      const p=point(id),dx=p[0]-base[0],dy=p[1]-base[1]
      const q=at(x===null?dx*c+dy*s:x*w/387,y===null?dy*c-dx*s:y*h/307)
      gaps+=line(p,q)
      dots+='<circle cx="'+n(p[0])+'" cy="'+n(p[1])+'" r="2.1"/>'
    }
  }
  const stencil=mask?template(base,[c*w/387,s*w/387],[-s*h/307,c*h/307],.88):''
  return '<g class="balance-svg" opacity="'+opacity/100+'">'+stencil+
    '<path class="balance-grid" d="'+guides+'"/><path class="balance-goal" d="'+ticks+'"/>'+
    '<path class="balance-errors" d="'+gaps+'"/><g class="balance-detail">'+dots+'</g>'+
    '<g class="balance-live">'+actual+'</g></g>'
}
