// Shared by the launcher, body solver and character library. A fitted card
// can reuse a solver input while carrying its own editable contour settings.
import {animeFit} from './anime.js'
import petiteRaw from '../survey/petite.raw.json' with {type:'json'}

export const petite={
  id:'asian',name:'Petite',thumb:'./thumbs/bodies/petite.webp',
  fit:'petite',recommendedFill:'realistic',outfit:['sandShorts','sandTop'],
  sourceRaw:petiteRaw,whiteness:.70,skinBodyDefinition:10,
  detail:{
    length:-57,abdomen:-22,
    survey:{
      neckLift:.6,shoulderLevel:3,throatTop:.6,throatBase:6.6,neckChest:10.2,collarChest:9.4,
      napeTop:-2.6,napeMid:10.3,napeBase:10.2,neckBack:6.1,napeSlope:12.5,trapezius:11.6,shoulderBlade:3.4
    }
  }
}

const anime={
  ...petite,id:'anime',base:petite.id,name:'Anime',thumb:'./thumbs/bodies/anime.webp',
  recommendedFill:'anime',face:'anime',drawingFit:true,
  detail:{
    ...petite.detail,survey:{...petite.detail.survey,...animeFit.survey},
    proportions:animeFit.proportions,localContours:animeFit.localContours
  },
  pose:animeFit.pose,angles:animeFit.angles,digits:animeFit.digits,
  outfit:['boots','choker','crossChain','plaidDress'],
  hair:{
    packageId:'shadow-blonde',color:'#ebd5c0',
    groom:{cut:'waves',density:16000,width:62,frizz:6,gloss:36,roots:41,tips:4,
      rootColor:'#211b17',rootLength:17,rootFeather:22}
  }
}

export const builtInBodies=[petite,anime]
