// Stable garment types and preset IDs. Recipes remain separate from the private
// character mesh, so the same collection can be fitted on each installation.
const piece=(type,name,slot,id=type)=>({id,type,name,slot})
export const nightPresets=[
  piece('motoJacket','Onyx moto jacket','coat'),
  piece('knitCrew','Slouch knit','top'),
  piece('plaidMini','Heather plaid skirt','bottom'),
  piece('plaidMini','Ink plaid skirt','bottom','plaidInk'),
  piece('checkShirt','Plum flannel','coat'),
  piece('slipDress','Lace slip dress','dress'),
  piece('hoodie','Washed hoodie','top'),
  piece('cutoff','Denim cutoffs','bottom'),
  piece('longTee','Black long sleeve','base'),
  piece('plaidDress','Handkerchief dress','dress'),
  piece('meshTop','Mesh long sleeve','base'),
  piece('tourTee','Tour tee','top'),
  piece('laceTie','Floral tie top','top'),
  piece('cargo','Cargo jeans','bottom'),
  piece('boots','Lace-up boots','feet'),
  piece('buckles','Double-buckle boots','feet'),
  piece('strider','Harness boots','feet'),
  piece('highTops','Canvas high-tops','feet'),
  piece('beanie','Ribbed beanie','hat'),
  piece('glasses','Black frames','eyes'),
  piece('choker','Loop choker','collar'),
  piece('velvetBand','Velvet choker','collar'),
  piece('pendant','Drop pendant','neck'),
  piece('crossChain','Cross chains','neck'),
  piece('lockChain','Lock necklace','neck'),
  piece('hipChain','Chain belt','belt'),
  piece('eyeletBelt','Eyelet belt','belt')
]

// A look is a list of editable presets, in dressing order. The last piece
// stays selected. Preserve reference numbers when styles share a cut. The
// fifth sheet is Heather with Front tuck at 100, accessible on the same knit.
export const nightLooks=[
  {ref:1,name:'Heather',ids:['tights','plaidMini','boots','choker','glasses','beanie','knitCrew']},
  {ref:2,name:'Plum',ids:['tights','buckles','glasses','velvetBand','pendant','slipDress','checkShirt']},
  {ref:3,name:'Washed',ids:['tights','cutoff','strider','glasses','choker','hoodie']},
  {ref:4,name:'Bias',ids:['tights','longTee','highTops','glasses','choker','crossChain','plaidDress']},
  {ref:6,name:'Tour',ids:['tights','plaidInk','meshTop','boots','glasses','choker','lockChain','hipChain','tourTee']},
  {ref:7,name:'Midnight',ids:['boots','cargo','eyeletBelt','glasses','choker','crossChain','laceTie']}
]
