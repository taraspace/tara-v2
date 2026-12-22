// Two-colour poster for a fictional act. Draw in ink space, then break up
// both passes together so the same worn fibres show through every colour.
import {CanvasTexture,SRGBColorSpace} from 'three'

let plate
function poster(){
  const canvas=typeof OffscreenCanvas==='function'?new OffscreenCanvas(768,896):document.createElement('canvas')
  canvas.width=768
  canvas.height=896
  const c=canvas.getContext('2d')
  let seed=516
  const rnd=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296)
  const chalk='#f4f0e6',ash='#706e65',onyx='#141519',rust='#af4742'
  function shape(ink,path){
    c.fillStyle=ink
    c.fill(new Path2D(path),'evenodd')
  }
  function stroke(ink,width,path){
    c.strokeStyle=ink
    c.lineWidth=width
    c.stroke(new Path2D(path))
  }
  // Print grain drift around the silhouettes.
  for(let i=0;i<2700;i++){
    const x=(rnd()-.5)*672,y=rnd()*685+145
    const edge=Math.hypot(x/355,(y-482)/401)
    if(edge>1.23-rnd()*.34)continue
    c.fillStyle=rnd()<.17?chalk:ash
    c.globalAlpha=.04+.38*rnd()
    c.beginPath()
    c.ellipse(x+384,y,1+3*rnd(),1+6*rnd(),rnd()*3,0,Math.PI*2)
    c.fill()
  }
  c.globalAlpha=1

  // Space behind each figure is unprinted. Fine, intermittent contour
  // cuts pick out the coats and strands without outlining whole silhouettes.
  function portrait(x,y,s,tilt,k){
    c.save()
    c.translate(x,y)
    c.rotate(tilt)
    c.scale((k%2?-1:1)*s*(k===0?.76:.815),s)
    const face=k===1?'#afa98b':chalk
    const long=k===0||k===6,wind=k===6?1.5:.95
    shape(onyx,'M-42 38L-70 83 -131 124 -158 278 142 296 120 111 53 69 40 27Z')
    for(let i=0;i<21;i++){
      const side=i%2?1:-1,h=64+rnd()*142
      const offset=side*(h*.40+17+rnd()*48)
      c.globalAlpha=.19+rnd()*.78
      stroke(i%3?ash:chalk,rnd()*9+2,
        'M'+offset+' '+h+'l'+(side*9)+' 6 -4 13 '+(side*rnd()*16)+' '+(rnd()*43))
      c.fillStyle=chalk
      c.fillRect(offset,h,4+rnd()*7,1+rnd()*9)
    }
    c.globalAlpha=1
    shape(onyx,'M-69 25Q-81 -98 0 -95Q72 -100 67 -2L57 72 4 108 -70 68Z')
    if(k===0){
      // Light hair, a half-lit cheek and a dropped lower lip.
      shape(ash,'M-85 75Q-95 -104 -17 -102Q67 -98 68 -11L74 89 44 22 -64 11Z')
      shape(face,'M-49 -40Q-24 -86 31 -68L52 -12 39 33 7 67 -8 68 -43 39Z')
      shape(onyx,'M-53 -14L-38 -27 -16 -23 -4 -14 -22 -4 -41 -4ZM2 -15L16 -27 40 -28 50 -14 36 -6 22 -4ZM-1 -10L7 15 -12 13ZM-20 32L-7 26 12 27 23 34 -3 40 -13 39Z')
      shape(onyx,'M-57 -5L-36 4 -39 21 -22 16 -15 26 -24 31 -8 56 9 58 34 39 18 76 -48 62Z')
      shape(ash,'M-28 43L14 47 -18 50ZM42 0L19 14 21 7 38 3 32 26Z')
      stroke(chalk,4,'M-62 -12Q-45 -89 -27 -77M-70 -16Q-59 -84 -18 -89M0 -88Q37 -77 52 -10')
    }else if(k===2){
      // Cropped fringe and hard side-light.
      shape(face,'M-55 -27L-36 -67 9 -58 29 -74 51 -38 46 8 26 33 2 60 -13 59 -42 36Z')
      shape(ash,'M-62 -24L-30 -66 -40 -35 -33 -12 -20 -20 -36 8 -10 29 -20 45 -41 26Z')
      shape(onyx,'M-58 -14L-34 -23 -7 -9 -6 1 -19 8 -39 1 -41 20ZM3 -6L31 -20 54 -20 38 14 26 18 19 5 13 15ZM-2 -5L4 16 -19 20 -9 10ZM-24 33L-3 24 6 26 22 26 13 40 -9 41Z')
      shape(onyx,'M-67 -61L-32 -96 46 -86 64 -14 38 -37 47 -23 22 -48 35 -18 0 -66 -20 -31 -11 -58 -45 -22Z')
      stroke(onyx,3,'M-27 -52L-32 -22 -14 23M37 -49L28 -22 51 23')
      stroke(chalk,3,'M-25 36L7 32M-5 56L18 47')
    }else if(k===6){
      // Singer, a narrow highlight on the far cheek under a red forelock.
      shape(face,'M-36 -49Q-18 -82 18 -71L45 -36 37 3 29 32 4 67 -14 61 -35 36 -49 -10Z')
      shape(ash,'M-42 -12L-17 -4 -27 9 -17 21 -23 25 -13 39 -21 33 -42 19ZM28 3L41 -3 30 41 11 46 14 28Z')
      shape(onyx,'M-53 -21L-27 -27 -7 -16 -11 -6 -24 -2 -38 -4 -39 12ZM1 -12L13 -22 39 -21 46 -14 31 -5 21 -7 11 1 6 -3ZM-5 -7L-5 6 -15 11 -10 17 3 17 7 13 -2 12ZM-23 33L-11 24 -5 26 0 23 17 32 9 47 -5 48 -14 45Z')
      shape(onyx,'M-57 -64Q-44 -103 7 -89L50 -58 -3 -77 -24 -42 -27 -60 -55 -15Z')
      shape(rust,'M-23 -78Q-57 -63 -42 -7L-39 -39 -32 -30 -8 -72 23 -56 9 -79Z')
      shape(onyx,'M-20 33Q-6 17 13 31L6 49 -9 51 -15 45Z')
      stroke(chalk,4,'M-15 33L7 34M-11 52L2 52')
      stroke(ash,3,'M-28 3L-26 13M-37 -30L-10 -20')
      stroke(onyx,3,'M-22 -66L-34 -48 -44 -6 0 62M11 -69L37 -27 32 6')
    }else{
      // The crowd recedes into the underprint.
      shape(face,'M-50 -44Q-18 -95 37 -57L51 -5 40 34 11 72 -11 67 -46 36Z')
      shape(ash,'M-52 -29L-28 -51 -40 -8 -21 23 -6 18 -17 38 -12 60 15 67 -8 78 -46 42Z')
      shape(onyx,'M-49 -27L-5 -11 -9 8 -25 6 -26 30 -30 14 -38 18 -49 1ZM2 -13L32 -25 52 -25 47 5 28 15 24 6 10 9ZM-2 -6L3 29 -15 26ZM-23 37L-3 34 7 36 23 30 8 47 -13 48Z')
      if(k===4||k===7)shape(rust,'M-66 -50L-36 -76 -44 -36 -38 39 -46 21 -55 80Z')
      shape(onyx,k%3===0?'M-51 -50L20 -69 -8 -34 8 -54 -27 -38 -20 -42 -45 -20Z':
        k%3===1?'M-2 -80L45 -64 61 54 41 27 33 -5 24 -47 18 -20Z':'M-52 -82L52 -76 1 -45 19 -46 -30 -26Z')
      if(k===5)shape(onyx,'M-18 -67L20 -61 -2 -34 19 -11 -6 14 13 18 20 65 -32 70Z')
    }
    for(const side of [-1,1]){
      c.scale(side,1)
      for(let i=0;i<53;i++){
        const start=rnd()*32,flank=61+rnd()*25,end=wind*(44+rnd()*76)
        const length=15+rnd()*(long?177:92)
        c.globalAlpha=.21+rnd()*.62
        stroke(i%(k===0?6:9)===0?(k===0?chalk:k===6&&i%12===0?rust:ash):onyx,1+4*rnd(),
          'M'+start+' '+(-70-rnd()*19)+'Q'+flank+' -77 '+(flank-12)+' -1T'+end+' '+length)
      }
      c.scale(side,1)
    }
    c.restore()
  }
  portrait(396,260,.52,-.13,7)
  portrait(330,355,.68,-.29,1)
  portrait(240,300,1.10,.12,0)
  portrait(440,404,.79,.22,5)
  portrait(522,409,1.12,-.14,2)
  portrait(97,397,.71,-.18,3)
  portrait(680,394,.81,.04,4)
  portrait(309,551,1.14,.067,6)

  // Broken strokes of the pale pass pick out a few of the raised
  // lapels. Leave negative space between the cuts and around the singer.
  shape(chalk,`M111 543L93 552 123 556 130 591 137 577 128 561 143 564 133 541 121 547Z
    M211 470L215 513 185 553 209 535 234 492 222 501Z
    M412 524L422 559 439 570 432 547 460 563 438 532 435 553Z
    M451 572L453 609 433 593 495 656 476 641 474 621 482 618Z
    M609 555L658 521 644 551 657 558 631 559 629 572 635 553Z`)
  stroke(chalk,4,'M142 596L129 574 146 588 187 530M432 588L445 612 437 579M230 465L241 505')
  // Hand-cut spurs, slashed counters and extended descenders.
  c.save()
  c.translate(-6,-14)
  c.scale(1.016,1.08)
  shape(rust,`
    M30 68L112 48 83 64 115 144 135 71 121 61 201 23 164 70 117 267 58 85 12 92Z
    M157 99L219 49 262 96 245 164 194 214 148 157ZM192 106L183 141 211 163 229 109 209 84Z
    M242 77L292 43 326 70 295 76 287 158 303 157 255 230 267 88Z
    M301 41L374 48 433 91 396 175 305 248 324 157 326 70ZM355 84L350 161 392 105Z
    M414 67L478 33 456 113 556 33 487 125 536 226 454 146 430 233 423 189 404 197 433 96Z
    M524 77L577 46 596 66 571 81 561 159 585 151 540 220 532 164 544 88Z
    M561 42L632 58 672 137 689 63 664 57 750 34 717 80 679 255 622 123 594 232 584 178 602 86Z`)
  for(let i=0;i<125;i++){
    c.fillStyle=rnd()<.13?'#e57558':rust
    c.fillRect(55+rnd()*654,55+119*rnd(),rnd()*12,rnd()*13)
  }
  c.restore()
  // Corroded lower border
  for(let i=0;i<2400;i++){
    const x=rnd()*668+50,y=rnd()*164+654
    if(Math.abs(x-384)<108+(760-y)*1.25+61*rnd())continue
    c.fillStyle=i%5===0?chalk:ash
    c.globalAlpha=(.04+rnd()*.46)*Math.min(1,(334-Math.abs(x-384))/80,(804-y)/49)
    c.beginPath()
    c.ellipse(x,y,1+rnd()*5,1+rnd()*8,(rnd()-.5)*1.5,0,Math.PI*2)
    c.fill()
  }
  // Ink crazes at the crease across the lowest third of the plate.
  for(let i=0;i<55;i++){
    const x=68+rnd()*623,y=535+rnd()*203
    if(Math.abs(x-367)<87&&y<676)continue
    c.globalAlpha=.08+.49*rnd()
    stroke(i%3?chalk:ash,1.3+rnd()*2,
      'M'+x+' '+y+'l'+(rnd()-.5)*9+' -3 1 -4 '+(2-rnd()*5)+' -4 -2 -8')
  }
  // A broken baseline of miniature tour lettering and registration lines.
  c.fillStyle=chalk
  c.globalAlpha=.89
  for(let i=0;i<29;i++){
    const x=172+15*i,y=773+3*Math.sin(.31*i)
    if(i===7||i===17||i===21)continue
    c.fillRect(x,y,5,18)
    c.fillRect(x+7,y,4,18)
    c.fillRect(x,y+Math.floor(3*rnd())*6,9,3)
    if(i%2)c.fillRect(x,y+13,8,2)
  }
  c.fillRect(172,794,435,1.5)
  c.globalCompositeOperation='destination-out'
  for(let i=0;i<1650;i++){
    c.globalAlpha=.11+rnd()*.82
    c.fillRect(26+rnd()*718,30+rnd()*184,2+rnd()*5,1+rnd()*9)
  }
  for(let i=0;i<14800;i++){
    c.globalAlpha=.16+rnd()*.84
    c.fillRect(rnd()*768,rnd()*896,rnd()*4,rnd()*5)
  }
  for(let i=0;i<140;i++){
    const x=rnd()*768,y=rnd()*896
    c.globalAlpha=.15+rnd()*.67
    stroke(onyx,rnd()*2,'M'+x+' '+y+'l-2 -5 4 -6 -1 -12 6 -18 -3 -9')
  }
  // Leave a clear selvage so the outer texture samples never smear
  // across the panel beyond the screen.
  c.globalAlpha=1
  for(const [dx,dy] of [[768,0],[0,896]]){
    const border=c.createLinearGradient(0,0,dx,dy)
    for(const [t,opacity] of [[0,1],[.01,1],[.074,0],[.925,0],[.99,1],[1,1]])
      border.addColorStop(t,'rgba(0,0,0,'+opacity+')')
    c.fillStyle=border
    c.fillRect(0,0,768,896)
  }
  return canvas
}

function texture(precompile){
  plate??=poster()
  if(precompile)return null
  const ink=new CanvasTexture(plate)
  ink.colorSpace=SRGBColorSpace
  ink.anisotropy=4
  return ink
}

// One shader per fabric variant. Keep panel decisions uniform across a
// draw so the print and the seams can still use texture derivatives.
const piece={whole:0,front:1,back:2,sleeves:3,trim:4,collar:5}

// The pigment floats over the knit. Age it in panel coordinates, so the
// abrasion moves with the cotton even as folds change shape.
const print=/* glsl */`
  vec2 inkUV=(vFabricUV-vec2(0.,.078))/vec2(.325,.342)+.5;
  float peel=tourNoise(vFabricUV*113.);
  float speck=tourNoise(vFabricUV.yx*294.)*clothResolved(vFabricUV*205.);
  vec2 stray=vec2(peel,speck)+.32*vec2(speck,-peel);
  vec4 pigment=textureGrad(tourPrint,inkUV+.0032*stray,dFdx(inkUV),dFdy(inkUV));
  float grit=tourNoise(vFabricUV*645.)*clothResolved(vFabricUV*350.);
  float chip=clamp(.98+.28*peel+.19*speck+.28*grit,.28,1.);
  // The second (red) pass has worn faster than the pale underbase.
  float red=smoothstep(.084,.234,pigment.r-pigment.g);
  inkMask=pigment.a*mix(.98,.89,red)*chip;
  pigment.rgb*=mix(1.17,.94,red)*(1.+.25*peel+.2*grit);
  diffuseColor.rgb=mix(diffuseColor.rgb,pigment.rgb,inkMask);
`

const fibres=/* glsl */`
uniform int g_tourPiece;
uniform bool g_tourPrintSet;
uniform sampler2D tourPrint;

float tourNoise(vec2 p){
  vec2 i=floor(p),t=fract(p);
  t=t*t*(3.-2.*t);
  return mix(mix(clothRandom(i),clothRandom(i+vec2(1.,0.)),t.x),
             mix(clothRandom(i+vec2(0.,1.)),clothRandom(i+1.),t.x),t.y)-.5;
}
`

const cotton=/* glsl */`
  // Cotton slubs run along a row of stitches. Resolve the thicker flecks
  // first and the paired loop legs only as the camera gets close.
  bool tourCotton=g_kind==FAB_JERSEY||g_kind==FAB_RIB;
  if(tourCotton){
    vec2 clothGrain=clothUV*g_weaveTiling/18.;
    float wash=tourNoise(clothGrain*vec2(73.,62.));
    float slub=tourNoise(clothGrain*vec2(154.,360.))*clothResolved(clothGrain*192.);
    float speckle=tourNoise(clothGrain*vec2(839.,694.))*clothResolved(clothGrain*343.);
    float lint=tourNoise(clothGrain*vec2(1280.,1710.))*clothResolved(clothGrain*732.);
    vec2 row=clothGrain*vec2(880.,1110.);
    float angle=6.283185*row.x+.92*sin(6.283185*row.y)*sin(6.283185*row.x);
    float rib=clothResolved(row);
    float dye=.104*wash+.19*slub+.78*speckle+.51*lint+.21*rib*cos(angle);
    if(!g_colorMapSet)
      diffuseColor.rgb*=max(.24,1.+dye*clamp(7.*g_weaveContrast,0.,1.7))*(1.+1.37*grazing*grazing);
    if(!g_normalMapSet&&!g_weaveNormalMapSet)
      slope+=relieved*(.21*vec2(slub+lint,speckle)+.28*rib*vec2(sin(angle),cos(6.283185*row.y)));
    if(!g_roughnessMapSet)
      roughnessFactor+=.13*slub+.09*speckle-.13*inkMask;
  }
`

// Paired needle holes along the turned edges and a single seam up
// each side. Thread length and channel width are measured in metres.
const topstitch=/* glsl */`
  bool tourTrim=g_tourPiece==${piece.trim};
  bool tourFront=g_tourPiece==${piece.front};
  if(tourCotton&&(tourTrim||tourFront||g_tourPiece==${piece.back})){
    float edge=tourTrim?abs(vFabricUV.y-.0057):
      (tourFront?abs(abs(vFabricUV.x)-.233):abs(vFabricUV.x));
    float course=(tourTrim?vFabricUV.x:vFabricUV.y)*322.;
    float pitch=cos(course*6.283185)*(1.-smoothstep(.21,.74,fwidth(course)));
    float foot=max(fwidth(edge),.00014);
    float bed=1.-smoothstep(.00025,.00148+foot,edge);
    float stitch=1.-smoothstep(.00004,.00048+foot,abs(edge-.00146));
    float yarn=stitch*min(1.,.00062/foot)*(.76+.43*pitch);
    if(!g_colorMapSet)diffuseColor.rgb*=1.-.48*bed*min(1.,.0014/foot)+1.32*yarn;
    if(!g_normalMapSet&&!g_weaveNormalMapSet){
      if(tourTrim)slope.y+=.22*yarn*relieved;
      else slope.x+=.22*yarn*relieved;
    }
  }
`

export function finish(material,region,{precompile}={}){
  const ink=region==='front'&&(typeof OffscreenCanvas!=='undefined'||typeof document!=='undefined')?texture(precompile):null
  const base=material.onBeforeCompile,cache=material.customProgramCacheKey
  material.customProgramCacheKey=()=>cache.call(material)+'-tour-cotton'
  material.onBeforeCompile=(shader,renderer)=>{
    base.call(material,shader,renderer)
    shader.uniforms.g_tourPiece={value:piece[region]??piece.whole}
    shader.uniforms.g_tourPrintSet={value:!!ink}
    shader.uniforms.tourPrint={value:ink}
    const normal='normal=clothUnit(yarnBasis*vec3(slope*g_normalStrength,1.));'
    shader.fragmentShader=shader.fragmentShader
      .replace('void main() {',fibres+'\nvoid main() {')
      .replace('#include <map_fragment>',`#include <map_fragment>
        float inkMask=0.;
        if(g_tourPrintSet){${print}}
      `)
      .replace(normal,cotton+topstitch+'\n'+normal)
      .replace('#include <lights_physical_fragment>',`
        #include <lights_physical_fragment>
        // The brushed surface breaks up the white edge reflection.
        // A worn patch of ink still returns more light than the knit.
        if(tourCotton){
          material.specularColor*=.29+.12*inkMask;
          material.specularF90*=.14+.11*inkMask;
        }
      `)
      .replace('#include <opaque_fragment>',`
        if(tourCotton&&g_diagnostic==0&&(tourTrim||g_tourPiece==${piece.sleeves})){
          outgoingLight*=1.-.61*vOcclusion*vOcclusion;
          if(!gl_FrontFacing)outgoingLight*=.12+.21*grazing;
        }
        #include <opaque_fragment>
      `)
  }
  if(ink)material.addEventListener('dispose',()=>ink.dispose())
}
