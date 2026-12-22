// Width of an observed repeat (metres), relief, roughness variance,
// micro-cavity contrast. These are grain samples, independent of the print.
const swatches={
  wool:    [.058,.27,.19,.56],
  denim:   [.033,.43,.24,.80],
  canvas:  [.017,.54,.26,.93],
  flannel: [.023,.30,.17,.57],
  woven:   [.022,.35,.20,.63],
  fleece:  [.036,.31,.15,.45],
  jersey:  [.024,.34,.19,.54],
  crepe:   [.019,.32,.21,.38],
  leather: [.071,.31,.27,.35]
}
export function surfaceProfile(type,region,design){
  const panel=design?.regions[region]
  if(!panel||panel.material?.metalness>.2||type==='glasses')return
  let name
  if(type==='highTops'){
    if(['canvas','tongue','piping','whole'].includes(region))name='canvas'
    else if(region==='laces')name='woven'
  }else if(panel.fabric==='leather'){
    if(!['rubber','thread'].includes(region))name='leather'
  }else if(type==='checkShirt')name='flannel'
  else if(type==='slipDress'&&panel.fabric==='jersey')name='crepe'
  else if(type==='hoodie'&&panel.fabric==='jersey'&&region!=='cord')name='fleece'
  else if(Object.hasOwn(swatches,panel.fabric))name=panel.fabric
  if(name)return {name,fabric:panel.fabric,params:swatches[name]}
}
