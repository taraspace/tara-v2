// Use the template to pick a cheek once, then track the corresponding
// posed vertex. Orbiting keeps the actual skin contact point centered.
const cheeks=new WeakMap()
export function inspectCheek(stage,view){
  const {figure,camera,orbit}=stage
  const a=figure.body.anchor
  let vertex=cheeks.get(a)
  if(vertex===undefined){
    let best=Infinity
    for(let i=0;i<a.length;i+=3){
      const d=(a[i]-.032)**2+(a[i+1]-1.582)**2+(a[i+2]-.107)**2
      if(d<best){best=d;vertex=i/3}
    }
    cheeks.set(a,vertex)
  }
  const geometry=figure.geometry
  const target=orbit.target.clone().fromBufferAttribute(geometry.attributes.position,vertex).add(figure.group.position)
  const eye=camera.position.clone().fromBufferAttribute(geometry.attributes.normal,vertex)
  eye.normalize().multiplyScalar(Math.max(.17,.14/camera.aspect)).add(target)
  // Restore through the camera tools so a previous crop cannot clip the cheek.
  view.restore({target:target.toArray(),position:eye.toArray()})
}
