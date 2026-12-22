// Vertex IDs refer to the neutral SKM_Face. Paired features are listed on
// the character's left. The editor projects their real right-side partners.
export const groups={
  Eyes:[
    [3896,'Outer corner',22],[4009,'Inner corner',17],[4050,'Upper lid',16],[7636,'Lower lid',16],
    [7547,'Inner crease',11],[7518,'Outer crease',12],[4032,'Inner lash line',10],[3988,'Upper lash line',10],[3913,'Outer lash line',10],[3952,'Inner lower rim',11],[3899,'Outer lower rim',10]],
  Brows:[[5117,'Brow head',22],[5120,'Brow arch',26],[5118,'Brow tail',23],[16044,'Glabella',22],[2949,'Forehead',55],[2947,'Forehead curve',56],[2943,'Brow ridge',34],[23051,'Temple',46]],
  Nose:[[2935,'Bridge',25],[9819,'Root',18],[22588,'Sidewall',26],[17064,'Dorsum',24],[17088,'Tip',22],[7171,'Nostril rim',15],[11233,'Wing base',19],[11424,'Wing',19],[17148,'Base',18]],
  Lips:[[6135,'Corner',24],[12104,'Cupid’s bow',14],[6155,'Bow peak',13],[6099,'Upper contour',15],[6405,'Lip line',16],[12691,'Lip seal',17],[3121,'Lower contour',16],[12071,'Lower lip',18],[15046,'Chin fold',34],[7260,'Dimple',24]],
  Contour:[[5111,'Upper cheek',46],[9921,'Cheek width',51],[3667,'Smile line',30],[5369,'Lower cheek',47],[9318,'Mid cheek',38],[10376,'Cheek contour',38],[23185,'Jaw edge',55],[23430,'Jaw slope',55],[10895,'Chin curve',55],[2977,'Chin base',56],[5339,'Jaw angle',63],[10985,'Jawline',51],[5542,'Chin side',39],[16958,'Chin tip',42],[2982,'Under chin',38]],
  Ears:[[8143,'Upper helix',34],[8020,'Lower helix',24],[22111,'Tragus',17],[4384,'Lobe',22]]
}
export const curves={
  Eyes:[[4009,4032,3988,3913,3896,3899,7636,3952,4009],[7547,7518]],
  Brows:[[5117,5120,5118]],Nose:[[2935,17064,17088,17148],[9819,22588,11424,17148]],
  Lips:[[12104,6155,6099,6135,3121,12071],[12691,6405,6135]],
  Contour:[[9921,5111,5369,5339,23185,10985,23430,10895,2977]],Ears:[[8143,8020,4384]]
}
export const definition=new Map(Object.values(groups).flat().map(([id,label,r])=>[id,{label,r}]))
// Sample each side independently. A mirrored Add should also preserve
// asymmetry in an existing sculpt until the artist actually moves a point.
export function newPoints(head,layer,id,mirror){
  const other=head.mirrorVertex(id)
  const radius=definition.get(id)?.r??definition.get(other)?.r??22
  const ids=mirror&&id!==other?[id,other]:[id]
  const added={}
  for(const i of ids)if(!layer?.points?.[i])added[i]=[...head.precisionOffset(layer,i),radius]
  return added
}
export function locationName(head,id){
  const pair=head.mirrorVertex(id)
  const d=definition.get(id)??definition.get(pair)
  return d?d.label+(id===pair?'':definition.has(id)?' · L':' · R'):'Surface '+id
}
