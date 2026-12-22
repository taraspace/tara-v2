import {smooth} from '../math/mesh.js'
import {pref} from '../app/preferences.js'

// Preview and export have separate browser preferences. Neither edits an outfit.
const validColor=value=>typeof value==='string'&&/^#[a-f0-9]{6}$/i.test(value)
export const defaultTint={color:'#ffffff',opacity:50}
function readTint(value){
  return validColor(value?.color)&&Number.isInteger(value.opacity)&&value.opacity>=0&&value.opacity<=100
    ?{color:value.color,opacity:value.opacity}:defaultTint
}
export let studioTint=readTint(pref('studioOnePiece'))


const stored=pref('baseLayerColor')
export let baseColor=validColor(stored)?stored:null
// The dialog can preview both fabrics without committing browser preferences.
export function previewLayers(tint,hex){
  studioTint=readTint(tint)
  baseColor=validColor(hex)?hex:null
}

// Knit bridges small hollows. Diffuse only the shading normals in the
// front panel, leaving the posed mesh and measurements exactly intact.
export function knitNormals(body,seat=false){
  if(!body.topology)return source=>source
  const {offsets,neighbors}=body.topology,{anchor}=body
  const ids=[],weights=[]
  for(let j=0;j<anchor.length;j+=3){
    const x=Math.abs(anchor[j]),y=anchor[j+1],z=anchor[j+2]
    const w=seat?smooth(.195,.124,x)*smooth(.002,-.053,z)*smooth(.725,.79,y)*smooth(1.04,.968,y):
      smooth(.161,.114,x)*smooth(.045,.10,z)*smooth(1.13,1.19,y)*smooth(1.38,1.31,y)
    if(w>0&&offsets[j/3+1]>offsets[j/3]){ids.push(j/3);weights.push(w)}
  }
  const out=new Float32Array(anchor.length),next=new Float32Array(ids.length*3)
  return source=>{
    out.set(source)
    for(let pass=0;pass<(seat?14:18);pass++){
      for(let h=0;h<ids.length;h++){
        const v=ids[h],start=offsets[v],end=offsets[v+1]
        let x=0,y=0,z=0
        for(let k=start;k<end;k++){
          const j=3*neighbors[k]
          x+=out[j];y+=out[j+1];z+=out[j+2]
        }
        const w=.82*weights[h],a=w/(end-start),b=1-w
        next[3*h]=out[3*v]*b+x*a
        next[3*h+1]=out[3*v+1]*b+y*a
        next[3*h+2]=out[3*v+2]*b+z*a
      }
      for(let h=0;h<ids.length;h++){
        const j=ids[h]*3,i=h*3
        out[j]=next[i];out[j+1]=next[i+1];out[j+2]=next[i+2]
      }
    }
    for(const v of ids){
      const j=v*3,r=Math.hypot(out[j],out[j+1],out[j+2])||1
      out[j]/=r;out[j+1]/=r;out[j+2]/=r
    }
    return out
  }
}

export const baseLayerGLSL=`
uniform bool baseLayer,momentum,tailored;
uniform float seamTension;
uniform vec3 baseTint;
// The live studio material draws the one-piece through studioCut(); the
// pattern fitting below is only used by the UV baker and exports.
#ifndef STUDIO_PREVIEW
// Distances on the unposed body in metres. The sleeve runs along the
// forearm, independently of the crop hem, even when the wrists hang low.
void fittingSet(vec3 p,out float suit,out float seam,out vec3 fabric){
 float x=abs(p.x),y=p.y,z=p.z;
 float arm=smoothstep(.19,.285,x);
 float collar=1.416+.049*smoothstep(.002,.116,x)+.025*(1.-smoothstep(-.065,.06,z))-y;
 float cuff=momentum?dot(vec3(.526,1.115,.123)-vec3(x,y,z),vec3(.69,-.54,.48)):
                     dot(vec3(.456,1.001,.129)-vec3(x,y,z),vec3(.53,-.61,.59));
 float crop=y-1.108+.28*arm+.005*cos(21.*x);
 float upper=min(collar,min(crop,cuff));
 float hip=smoothstep(.01,.175,x);
 float waist=.964+.028*hip-y;
 float side=abs(z-.034);
 float split=exp(-side*32.)*smoothstep(.138,.185,x);
 float hem=y-.739-.014*hip-.046*split;
 if(tailored){
   // Level band at the back, curving around the iliac crest. The two
   // cuffs return up the side seam and stay attached to their legs.
   waist=1.003+.008*(1.-hip)-y;
   hem=y-.757-.008*hip-.033*exp(-abs(z+.006)*21.)*smoothstep(.121,.19,x)+.005*(1.-smoothstep(.012,.072,x));
 }
 float lower=min(min(waist,hem),.235-x);
 suit=aaPositive(max(upper,lower));
 float top=aaPositive(upper),pants=aaPositive(lower);
 float binding=piping(collar-.006,.006)+piping(crop-.008,.008)+piping(cuff-.012,.012);
 float raglan=x-.104-.56*(1.438-y);
 // Run the front stitch down the side panel, outside the moving fold.
 // Keep the rear stitch and sleeve in their own material coordinates.
 float rear=x-.099-.039*smoothstep(1.1,1.31,y);
 float panel=mix(rear,.051-z+.18*(x-.141),smoothstep(-.012,.036,z)*(1.-smoothstep(.19,.26,x)));
 float panels=mix(panel,raglan,smoothstep(1.255,1.37,y));
 float stitching=piping(panels,.0012)+piping(cuff-.022,.0013)+piping(crop-.014,.0011)+piping(collar-.011,.0011);
 float belt=piping(waist-.017,.017);
 float tape=max(piping(hem-.006,.006),piping(side,.005)*smoothstep(.14,.177,x)*aaPositive(waist-.033));
 float seams=piping(waist-.033,.0018)+piping(hem-.012,.0012)+piping(x,.0013)*aaPositive(waist-.034);
 // Shallow folds at the inside of each elbow and along the hip crease.
 float crease=cuff+.22*z+.014*sin(45.*y+21.*z);
 float sleeve=sin(crease*194.)*sin(crease*57.)*arm*smoothstep(.024,.10,cuff);
 float diagonal=y-.38*x+.009*sin(24.*x);
 vec2 fold=(diagonal-vec2(.795,.852)) / vec2(.013,.02);
 vec2 ridges=fold*exp(-fold*fold);
 float pleat=dot(ridges,vec2(2.8,1.55))*smoothstep(.038,.11,z)
            *smoothstep(.009,.072,x)*smoothstep(.014,.052,hem)*smoothstep(.04,.09,waist);
 float drape=sin(187.*(crop+.011*cos(41.*x)))*smoothstep(.09,.15,z)
            *smoothstep(.018,.05,crop)*(1.-smoothstep(.05,.106,crop));
 float folds=(.74*sleeve+.34*drape)*top+.74*pleat*pants;
 seam=top*(binding+.65*stitching)+pants*(belt+1.8*tape+.6*seams)+folds*1.7;
 fabric=baseTint;
 fabric*=1.-top*(.20*binding+.26*stitching)-pants*(.13*belt+.32*seams)+.075*folds;
 fabric=mix(fabric,baseTint*1.32+.026,.84*tape*pants);
 if(tailored){
   float back=1.-smoothstep(-.065,-.005,z);
   float crotch=back*smoothstep(.01,.04,hem)*(1.-smoothstep(.785,.854,y));
   // Short folds radiate from the inseam and lose tension toward the side.
   float dist=hem-.022-.095*x+.004*sin(x*53.);
   vec2 f=vec2(dist,dist-.015+.12*x)/vec2(.004,.005);
   vec2 ripple=f*exp(-f*f);
   float gathers=dot(ripple,vec2(1.,.55))*crotch*seamTension*
     smoothstep(.009,.034,x)*(1.-smoothstep(.045,.103,x));
   float joinLine=aaPositive(waist-.031)*(back+smoothstep(.04,.095,z)*.48);
   float center=joinLine*(piping(x,.0013)+.32*piping(x-.0028,.00055));
   float band=piping(waist-.031,.0014)+.4*piping(waist-.027,.00065);
   float cuffEdge=piping(hem-.004,.0038)+.65*piping(hem-.01,.0008);
   float selvedge=piping(z+.006,.003)*smoothstep(.128,.174,x)*aaPositive(waist-.03);
   float pressure=joinLine*exp(-x*79.)*seamTension;
   float under=back*(1.-smoothstep(.76,.836,y))*smoothstep(.002,.022,hem);
   float stitch=piping(hem-.009,.0007)+piping(waist-.028,.0007);
   float thread=stitch*(.55+.45*sin(1700.*x))*(1.-smoothstep(.0008,.002,fwidth(x)));
   float gusset=smoothstep(.039,.085,z)*(1.-smoothstep(.78,.87,y))*smoothstep(.012,.036,hem);
   float dart=exp(-abs(x-.009-.27*hem)*170.)*gusset*seamTension;
   seam=top*(binding+.65*stitching+folds)+pants*(band+cuffEdge+.32*center+selvedge+3.8*gathers+.45*thread-.7*dart);
   float knit=1.-.1*belt-.2*band-.12*center-.08*pressure-.37*under-.15*gathers+.51*cuffEdge+.43*selvedge+.27*thread-.10*dart;
   fabric=baseTint*mix(1.-.18*binding-.15*stitching+.07*folds,knit,pants);
 }
}
#endif
`
