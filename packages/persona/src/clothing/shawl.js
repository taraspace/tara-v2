export const shawlCourses=12

// A single rectangular shawl. Each station runs across the fabric from
// the plain selvage to the gold one. Follow the FIRST column down the
// table to trace the short end, brow, jaw, chest, nape and nose in order.
// Coordinates are fitting guides (mm), not cuts in the flat pattern.
const passes=[
  // Short end falls inside the wrap on the wearer's left.
  [[30,1463,98],[46,1434,80],[64,1398,70],[90,1362,84],[113,1342,76],[126,1311,93],[114,1282,128],[114,1245,138],[110,1222,146]],
  [[49,1500,92],[60,1481,67],[73,1452,55],[89,1428,47],[116,1405,40],[138,1388,38],[163,1360,43],[185,1317,42],[199,1267,45]],
  [[62,1550,83],[72,1535,59],[79,1521,33],[81,1503,7],[84,1471,-22],[104,1439,-52],[136,1414,-68],[168,1396,-69],[194,1373,-64]],
  // Over the crown. The far edge fans down over the back.
  [[63,1581,84],[76,1580,68],[86,1579,44],[91,1573,8],[88,1543,-40],[94,1490,-67],[110,1433,-96],[144,1387,-112],[184,1284,-121]],
  [[52,1608,96],[66,1612,80],[78,1617,54],[84,1620,11],[77,1594,-47],[75,1523,-80],[86,1446,-102],[99,1353,-117],[110,1254,-138]],
  [[31,1627,105],[39,1642,97],[49,1665,67],[54,1679,14],[48,1642,-50],[41,1557,-88],[43,1462,-109],[49,1368,-125],[55,1250,-146]],
  [[0,1645,110],[0,1658,102],[0,1679,69],[0,1699,12],[0,1670,-53],[0,1571,-92],[0,1465,-112],[0,1372,-126],[0,1240,-141]],
  [[-31,1626,105],[-39,1642,97],[-49,1665,67],[-54,1679,14],[-48,1642,-50],[-41,1557,-88],[-43,1462,-109],[-49,1368,-125],[-55,1236,-146]],
  [[-52,1607,96],[-66,1612,80],[-78,1617,54],[-84,1620,11],[-77,1594,-47],[-75,1523,-80],[-86,1446,-102],[-99,1353,-117],[-110,1244,-136]],
  [[-63,1581,84],[-75,1580,67],[-86,1579,44],[-91,1573,8],[-88,1543,-40],[-94,1490,-67],[-112,1426,-90],[-139,1354,-113],[-151,1244,-124]],
  [[-62,1550,83],[-74,1541,68],[-86,1533,43],[-91,1516,16],[-100,1490,-20],[-118,1452,-53],[-150,1421,-76],[-180,1400,-86],[-203,1355,-105]],
  [[-48,1500,82],[-66,1482,67],[-81,1454,55],[-99,1436,48],[-120,1404,37],[-142,1386,32],[-162,1372,26],[-197,1353,22],[-232,1290,53]],
  // Across the chest. The loose edge hangs lower under the long arm.
  [[-26,1468,94],[-53,1437,84],[-72,1400,77],[-99,1362,71],[-126,1342,79],[-150,1309,89],[-210,1253,96],[-232,1219,109],[-264,1171,113]],
  [[6,1452,102],[-22,1424,104],[-48,1388,106],[-65,1347,119],[-93,1320,123],[-114,1295,135],[-137,1277,147],[-160,1243,147],[-197,1197,138]],
  [[41,1459,92],[21,1420,103],[-4,1375,117],[-14,1335,123],[-28,1323,129],[-46,1299,143],[-63,1277,161],[-82,1257,163],[-100,1234,171]],
  [[62,1470,85],[55,1433,86],[45,1396,103],[41,1347,118],[34,1326,129],[21,1307,140],[6,1283,145],[-10,1264,156],[-32,1256,173]],
  [[76,1484,66],[83,1448,79],[91,1410,86],[95,1370,107],[88,1355,110],[85,1337,132],[76,1320,142],[60,1295,153],[34,1275,168]],
  [[86,1499,41],[99,1467,53],[111,1440,59],[129,1418,60],[136,1396,79],[142,1372,93],[141,1351,109],[121,1318,137],[103,1290,140]],
  [[100,1518,9],[109,1492,11],[129,1461,15],[159,1436,17],[176,1417,22],[178,1379,55],[193,1328,79],[214,1307,76],[231,1281,91]],
  // Low turn around the nape, outside the descending crown fabric.
  [[98,1528,-35],[110,1501,-41],[139,1468,-52],[169,1446,-58],[193,1417,-64],[212,1389,-70],[229,1362,-83],[229,1318,-55],[237,1234,-60]],
  [[71,1536,-91],[85,1505,-102],[107,1471,-121],[127,1438,-133],[149,1405,-144],[170,1368,-151],[187,1333,-155],[199,1292,-162],[205,1241,-143]],
  [[0,1539,-122],[0,1508,-136],[3,1471,-155],[6,1430,-162],[10,1393,-171],[12,1352,-179],[17,1313,-189],[21,1267,-198],[23,1215,-201]],
  [[-73,1545,-93],[-87,1513,-106],[-111,1479,-122],[-129,1445,-134],[-151,1406,-144],[-168,1374,-153],[-183,1340,-164],[-194,1301,-167],[-198,1235,-179]],
  [[-101,1552,-32],[-103,1525,-35],[-127,1486,-45],[-146,1455,-56],[-172,1429,-73],[-197,1399,-84],[-219,1374,-92],[-222,1331,-81],[-236,1285,-83]],
  [[-96,1565,34],[-101,1528,25],[-111,1492,21],[-133,1455,17],[-153,1431,9],[-193,1421,-8],[-213,1402,-9],[-227,1396,-8],[-243,1387,16]],
  // Return over the nose. The slack first sinks below the chin then
  // doubles back up to the clasp. Keep the fold open in depth.
  [[-73,1564,85],[-81,1522,88],[-88,1482,85],[-97,1441,87],[-119,1426,98],[-133,1417,112],[-151,1401,133],[-179,1372,110],[-198,1371,110]],
  [[-63,1562,89],[-60,1524,95],[-62,1486,100],[-82,1444,108],[-106,1407,117],[-128,1387,126],[-147,1382,154],[-157,1364,158],[-167,1337,159]],
  [[-39,1561,105],[-40,1525,111],[-42,1485,115],[-55,1443,121],[-83,1397,131],[-109,1374,138],[-123,1370,169],[-137,1356,175],[-131,1323,174]],
  [[-16,1563,119],[-15,1526,126],[-18,1489,128],[-28,1443,133],[-47,1399,143],[-75,1378,152],[-95,1373,190],[-99,1347,191],[-99,1309,188]],
  [[0,1565,129],[5,1530,135],[4,1491,137],[-4,1454,138],[-19,1419,144],[-37,1395,154],[-57,1389,197],[-63,1344,194],[-61,1304,196]],
  [[18,1563,118],[20,1532,127],[23,1496,128],[20,1465,133],[10,1441,141],[1,1420,142],[-12,1414,192],[-21,1348,190],[-25,1301,194]],
  [[39,1562,105],[36,1533,111],[32,1507,114],[30,1488,121],[29,1473,130],[22,1449,128],[24,1465,169],[11,1365,180],[1,1305,193]],
  [[58,1564,94],[52,1544,100],[46,1525,103],[44,1518,105],[44,1512,111],[46,1493,114],[42,1519,139],[30,1391,168],[32,1317,196]],
  [[70,1569,84],[68,1558,91],[67,1549,94],[65,1540,96],[63,1531,98],[62,1523,100],[61,1538,118],[51,1424,160],[55,1334,210]],
  [[79,1580,75],[79,1572,78],[79,1566,80],[78,1560,81],[78,1554,83],[77,1547,86],[75,1555,97],[81,1449,168],[89,1361,204]],
  // Tail of the long end, fanning out behind the brooch.
  [[88,1580,62],[89,1570,64],[89,1560,67],[89,1551,68],[88,1541,71],[89,1530,74],[98,1500,112],[117,1391,176],[32,1218,185]],
  [[94,1575,47],[96,1559,49],[97,1540,52],[99,1521,55],[101,1500,60],[105,1476,71],[119,1438,115],[135,1382,157],[137,1361,142]],
  [[99,1568,29],[104,1548,31],[109,1525,33],[115,1501,37],[124,1474,39],[140,1450,57],[159,1425,99],[174,1400,108],[203,1394,104]],
  [[103,1560,10],[111,1534,10],[121,1507,10],[135,1483,10],[140,1477,8],[152,1450,9],[170,1429,13],[189,1417,16],[220,1410,28]],
]
// Binding stations at the loose shoulder. The facing rolls back into
// the shadow of the upper turn, then flares out into the long point.
// These are points on the *same* outer selvage, in cloth order.
const returnEdge=[
  [28,1316,194],[35,1319,196],[41,1321,199],[47,1324,207],[52,1327,217],[56,1332,226],
  [60,1338,235],[66,1347,242],[74,1355,246],[84,1361,246],[94,1364,242],[100,1363,237],
  [102,1359,231],[100,1353,226],[91,1343,219],[81,1335,212],[85,1325,208],[88,1305,205],
  [84,1286,204],[73,1268,204],[62,1248,201],[54,1222,195],[55,1246,189],[55,1268,184],
  [68,1290,182],[88,1318,182],[94,1339,181],[99,1352,179],[105,1371,171],[121,1382,168],
  [143,1380,154],[163,1381,138],[184,1390,119],
  [202,1401,97],[215,1407,75],[221,1401,54],[215,1372,29]
]
// Open the second turn over the upper arm. The inner pleat tucks
// under the return and the next spills over it towards the elbow.
const sleeveEdge=[
  [78,1325,155],[93,1342,152],[106,1339,149],[122,1333,149],[139,1326,142],[148,1324,130],
  [147,1316,119],[149,1304,114],[156,1290,121],[170,1282,138],[192,1275,148],[219,1268,144],
  [256,1262,129],[280,1257,105],[286,1253,75],[274,1250,25],[253,1247,-55]
]
const boundEdge=passes.map(q=>q[8])
const {exp,abs,sin,cos,max,min}=Math
const bell=t=>exp(-t*t)
function ramp(x){
  const t=max(0,min(1,x))
  return t*t*(3-2*t)
}
// Catmull-Rom between guide courses. The four surrounding stations are
// interpolated at the same fabric coordinate, even across a fold.
function spline(points,t){
  const n=points.length-1,i=min(n-1,Math.floor(t)),v=t-i
  const a=points[max(i-1,0)],b=points[i],c=points[i+1],d=points[min(n,i+2)]
  return b.map((x,k)=>x+(c[k]-x)*ramp(v)+.5*v*(1-v)*((1-v)*(c[k]-a[k])-v*(d[k]-x)))
}
export function drapeShawl(profile,height){
  const edge=(height-50)*.19
  const end=passes.length-1
  function sample(t,v){
    const f=Math.floor(t),p=[]
    for(let i=f-1;i<=f+2;i++)p.push(spline(passes[max(0,min(i,end))],v*8))
    let [x,y,z]=spline(p,1+t-f)
    const crown=ramp(t-2)*ramp(10-t),face=ramp(t-24)
    const forehead=bell((t-6)/2.9)
    // Turn the leading edge in. Raise narrow folds running over the
    // temples and two ridges on the bias as the cloth crosses the bust.
    const brim=8*v+.16*abs(t-6)+.065*(t-6)
    const tuck=3.2*bell((brim-1.23)/.22)-1.7*bell((brim-1.56)/.18)+
      3.8*bell((brim-2.15)/.32)-1.7*bell((brim-2.55)/.2)
    const lift=crown*tuck*1.36
    y+=lift*forehead
    x+=lift*(6-t)*.23
    z+=lift*.7
    const wave=sin(3.45*t+v*2)+.46*sin(5.9*t-v*3+.6)+.16*cos(t*9+v*4)
    const fullness=ramp((1515-y)/180)
    const fan=bell((t-25.24+v*1.1)/.27)*8-bell((t-24.86+v*1.1)/.31)*8
    const gather=fan*ramp(v*5)*ramp((.94-v)*5)+(2+4*fullness)*wave*ramp(v*5)*(1-face)
    const radius=max(1,Math.hypot(x,z))
    x+=gather*x/radius
    z+=gather*z/radius
    y+=fullness*wave*2*(1-face)
    // Radial ridges fan from the fastening. One crease rolls under
    // the neighbouring fold as the lower border turns toward the arm.
    // Draw the long side diagonally upward through the temple pin.
    // The hanging width is gathered beneath it on a bias, leaving
    // sloping pleats from the cheek to the opposite arm.
    const crossing=ramp(t-11)*ramp(18-t)*ramp((v-.15)/.69)
    const pleatLine=t+1.24*v
    z+=crossing*(10*cos(pleatLine*4.4)+2*sin(pleatLine*9.2))
    const drape=ramp((1545-y)/170)
    const crease=t+1.9*drape-.7*v
    const flutes=bell((crease-34.2)/.39)*19-bell((crease-33.56)/.38)*15+
      bell((crease-35.7)/.39)*15-bell((crease-35.04)/.39)*11
    z+=flutes*drape*ramp((v-.67)/.24)*ramp(35-t)
    if(face){
      const pleat=t-26.65-v*1.37
      z+=ramp(v*5)*ramp((.76-v)*4)*(3.4*bell(pleat/.63)-2.1*bell((pleat+.57)/.67))
      const returnFold=ramp((v-.76)/.21)
      const column=t+returnFold*1.76
      const depth=bell((column-32.6)/.46)*12-bell((column-31.94)/.51)*12+
        bell((column-31.25)/.55)*10-bell((column-30.53)/.58)*6
      const pull=ramp(v*4)*(1-ramp((v-.44)/.24))
      const sag=bell((v-.52)/.18)*bell((t-29)/2.2)
      y+=edge*ramp((.36-v)/.24)*ramp(34-t)+face*(-6*sag)
      z+=face*(returnFold*depth*1.05+pull*(1.36*wave-4*sag)+fullness*1.25*wave)
      // Only the leading turn bears on the bridge. Bridge the hollows
      // beside the nose, then release the cloth clear of the mouth.
      if(abs(x)<75&&y>1505&&y<1578){
        const contact=ramp((75-abs(x))/11)*ramp((y-1505)/20)
        const bridge=bell((t-29.05)/1.34)*bell((y-1541)/36)
          z+=contact*(max(0,profile(x,y)+3.6-z)+5.8*bridge)
      }
    }
    // The upper turn settles into a smaller U under the chin, behind
    // the more pronounced diagonal fold that climbs to the brooch.
    const chin=bell((t-29.4)/2.05)
    const arc=v-.34+.043*(t-29.4)**2
    z+=chin*(5.7*bell(arc/.11)-3.4*bell((arc-.091)/.08))*ramp(v*7)
    const swing=ramp((v-.83)/.17)
    x-=swing*bell((t-31)/2.9)*3
    // Fold the free corner back on itself over the shoulder.
    y+=swing*(bell((t-34)/.83)*10-bell((t-35.2)/.5)*7)
    // A long diagonal valley runs from the brooch into the folded hem.
    const bias=t-33.45+2.57*ramp((v-.73)/.28)
    const spread=ramp((v-.71)/.15)
    z+=spread*(15*bell((bias-.58)/.42)-16*bell(bias/.44))
    const left=ramp(v*4)*ramp((.93-v)*4)
    z+=left*(6*bell((t-25.9-v*.33)/.29)-3*bell((t-25.53-v*.36)/.29))
    const fold=bell((t-35.67)/.36)*ramp((v-.65)/.35)
    y-=fold*3
    z+=fold*11
    // The gold binding is stiffer than the cloth. Its catenary
    // spans the flutes instead of inheriting each tiny corrugation.
    if(t>=25){
      const hem=spline(boundEdge,t)
      const binding=ramp((v-.86)/.14)*ramp(t-25)
      y+=(hem[1]-y)*binding*.64
    }
    // Ridges running from both side fasteners toward the shoulders.
    const fall=ramp((1560-y)/235)
    const edgeFold=ramp(t-22)*ramp(27-t)+ramp(t-35)
    x+=Math.sign(x)*edgeFold*3*sin(9*v)*fall*(1-ramp((v-.66)/.34))
    const longFold=ramp(t-24)*ramp(38-t)*ramp((v-.7)/.28)
    z+=longFold*8*sin(3.2*t+v*4.6)
    // Break the return over the shoulder into a folded-back point
    // and an outer lip. Both edges belong to the same gold selvage.
    const pinch=ramp((v-.57)/.36)
    const fanAxis=t-.48*v
    z+=pinch*(22*bell((fanAxis-33.55)/.30)-6*bell((fanAxis-34.18)/.34)+
      ramp((v-.74)/.19)*(16*bell((fanAxis-34.7)/.30)-6*bell((fanAxis-35.2)/.34)))
    const slope=.65*bell((t-26.3)/1.6)*ramp((v-.18)/.48)
    z+=slope*(13*bell((t-26+v*.64)/.38)-9*bell((t-26.56+v*.64)/.39))
    // Ease the under-fold over the gathers at the bust.
    z+=crossing*(14+12*bell((t-14)/.78))
    // Draw the exposed selvage across the supporting shoulder rather
    // than under it. The fold alternates between roll and hollow.
    const biasEnd=ramp((v-.74)/.26)
    x+=biasEnd*(bell((t-35.34)/.39)*34+bell((t-34.45)/.41)*25)
    z+=biasEnd*(bell((t-35.17)/.64)*17-16*bell((t-34.58)/.35))
    const roll=bell((t-11.55)/.53)*ramp((v-.69)/.28)
    z+=roll*8
    // Tension across the nape makes the diagonals from the crown to
    // each shoulder span the hollow between the jaw and clavicle.
    const nape=ramp(t-17)*ramp(27-t)+ramp(t-35)
    const diagonal=bell((y-1480)/50)*ramp((1550-y)/78)
    x-=Math.sign(x)*nape*diagonal*1.2
    y+=nape*diagonal*6
    // Roll the fabric from the lower jaw across the near shoulder.
    const shoulder=bell((y-1392)/52)*ramp((abs(x)-140)/65)
    x-=Math.sign(x)*shoulder*8
    y-=shoulder*12
    // The loose welt forms the undercut of the cowl and rolls
    // toward the viewer as it climbs to the brooch.
    const cowl=ramp(t-25)*ramp(33-t)*bell((v-.742)/.065)
    z+=cowl*22
    y+=cowl*1.5
    // Turn the leading edge in at the temple, then let the fabric
    // fan from the chin in two increasingly broad folds.
    const temple=bell((t-25)/.95)*bell(v/.38)
    x+=temple*1.2
    const returnLip=ramp(t-26)*ramp(34-t)*ramp((v-.78)/.18)
    z+=returnLip*(14*bell((t-30.1+1.52*(v-.92))/.63)-11*bell((t-29.28+1.6*(v-.92))/.67))
    // Long, tensioned crease below the return at the brooch.
    const creaseLine=t-32.96+2.39*ramp((v-.78)/.24)
    z+=ramp((v-.74)/.17)*(10*bell((creaseLine-.23)/.39)-9*bell((creaseLine+.36)/.36))
    const back=ramp(t-18)*ramp(24-t)*ramp(v*3)
    z+=back*(7*sin(5*t+v*3)+4*sin(10*t-v*2))
    // Draw in the side folds against the jaw. Release them at the
    // clavicle so the lower, wider turn lies over the shoulder.
    const jaw=ramp((1582-y)/79)*ramp((y-1368)/130)
    x*=1-jaw*.094
    const sideFold=ramp((abs(x)-70)/24)*ramp((y-1430)/109)
    x-=Math.sign(x)*sideFold*6*ramp((z+45)/100)
    x*=1-.022*bell((y-1558)/16)*ramp((abs(x)-62)/26)*ramp((z-8)/45)
    const jawLine=ramp((y-1374)/85)*ramp((1520-y)/102)*ramp(35-t)
    z-=jawLine*ramp((z-74)/30)*12
    // A second, softer fold runs from the pinned corner down the outside.
    const turn=ramp(t-34)*ramp(38-t)*ramp((v-.77)/.23)
    z+=turn*(12*bell((t-35.85+.48*v)/.33)-10*bell((t-36.32+.5*v)/.33))
    // Tension runs from the roots of the folds into the arm.
    const upperArm=ramp(t-16)*ramp(19-t)*ramp((v-.32)/.52)
    const rib=t-.63*(1-v)
    const channel=upperArm*(16*bell((rib-17.13)/.23)-18*bell((rib-17.6)/.21)+21*bell((rib-18.02)/.27))
    x+=channel*.39
    z+=channel
    const diagonalLip=bell((v-.74)/.11)*ramp(t-26)*ramp(33-t)
    y+=diagonalLip*(3*bell((t-30)/1.45))
    z+=diagonalLip*(4*bell((t-29.4)/1.45))
    // The under-turn gathers at the clavicle. Pull up the middle
    // and let a small flounce break over the outside of the arm.
    if(t>14&&t<18.6){
      const high=ramp((1400-y)/156)*ramp((z-32)/63)
      y+=high*(41*bell((x-116)/64)+23*bell((x-151)/48))
    }
    x-=9.5*bell((t-16.73)/.29)*bell((y-1362)/43)
    if(t>16.67&&t<19.33&&v>.48){
      const f=ramp((v-.48)/.39)*ramp((t-16.67)*1.64)*ramp((19.33-t)*3)
      const [a,b,c]=spline(sleeveEdge,t*6-100)
      x+=f*(a-x-(a-128)*1.14*(1-v))
      y+=f*(b-y+(1427-b)*1.32*(1-v))
      z+=f*(c-z-(c-51)*1.45*(1-v))
      const roll=ramp((v-.37)/.36)
      const flute=t+.54*(1-v)
      const fullness=roll*(6*bell((flute-17.57)/.18)-9*bell((flute-17.84)/.18)+
        13*bell((flute-18.26)/.25)-10*bell((flute-18.63)/.19))
      x+=fullness*.34
      z+=fullness
      y-=fullness*.4
    }
    if(t>32&&v>.62){
      const [sx,sy,sz]=spline(returnEdge,(t-32)*6)
      const weight=ramp((t-32)*1.6)
      const height=sy+(1440-sy)*(1-v)*3.98+93*bell((t-32.88)/.698)*bell((v-.71)/.131)
      const lift=ramp((v-.62-.13*ramp(t-36))/.164)*weight
      const tilt=ramp((height-1340)/115)
      const drop=ramp((1296-height)/94)
      const fx=sx+(91-sx)*tilt*(.55-.32*ramp(t-36.5))-29*drop+(13*bell((height-1295)/42)-3*bell((height-1347)/21))*ramp(t-34)
      const fz=sz-(sz-127)*tilt*.79*(1-ramp(t-36.6))+8*drop+6.5*tilt*bell((t-34)/.61)
      x+=(fx-x)*lift
      y+=(height-y)*lift
      z+=(fz-z)*lift
      // A soft, slightly twisted flute down the long point. An
      // indentation behind the turned lip catches the reflected light.
      const across=fx+29*drop-13*bell((height-1295)/42)
      const lip=ramp((t-33.78)*4)*ramp((36.74-t)*3)
      z+=lip*lift*ramp((1430-y)/115)*(20*bell((across-68)/10)+7)
      const fan=ramp((t-36.58)*4)*ramp((38.1-t)*2)
      z+=fan*lift*(12*bell((t-36.98+.63*(1-v))/.165)-10*bell((t-36.78+.51*(1-v))/.15))
      y+=fan*lift*(1.5*bell((t-37.06)/.2)-1.7*bell((t-37.26)/.21))
    }
    if(t>16.8&&t<20){
      const tuck=ramp((t-16.8)/1.2)*ramp(20-t)*ramp((v-.55)/.34)
      const u=t+.54*(1-v)
      const pleat=tuck*(9*bell((u-18.35)/.21)-10*bell((u-18.78)/.21)+17*bell((u-19.13)/.18))
      x+=pleat*(1-.81*ramp((v-.72)/.24))
      z+=pleat*.27
      y-=pleat*.2
    }
    // The high turn folds in behind the neck before opening at the
    // base of the shoulder. Pleats lie along the bias across the arms.
    const shortEnd=ramp((v-.35)/.45)*ramp(1.39-t)
    z+=shortEnd*(6*bell((t-.32+.18*v)/.11)-4*bell((t-.49+.17*v)/.14))
    const tucked=bell((t-1.98)/.73)*ramp((v-.54)/.4)
    x-=tucked*18
    z+=tucked*8
    const napeSide=ramp((42-z)/90)*bell((y-1464)/92)*ramp((1541-y)/49)
    x*=1-.062*napeSide
    z*=1-.222*napeSide
    const room=ramp((1450-y)/107)
    const rear=ramp((-z-38)/70)*room
    const a=Math.atan2(x,-z)
    const pleats=rear*(.078*sin(12*a+2*v)+.05*sin(21*a+1.8*v+.9))
    x*=1+pleats
    z*=1+pleats
    const hanging=ramp(t-19)*ramp(23-t)*ramp((v-.47)/.48)
    y-=hanging*(29*bell((t-21.24)/1.2)+5*sin(t*7))
    z-=hanging*(10+7*bell((t-21.24)/1.2))
    const collar=ramp((t-18.2)/1.8)*ramp((24-t)/1.9)*ramp((.37-v)/.37)
    y-=collar*(15+8*bell((t-20.5)/.72)+4*sin(t*4.3))
    z-=collar*3*sin(v*18)
    const fallLine=ramp((abs(x)-60)/47)*bell((y-1445)/48)
    x+=Math.sign(x)*fallLine*12
    const biasDrape=bell((y-1468)/62)*ramp((1536-y)/68)
    const wing=ramp(t-18.6)*ramp(25.78-t)+ramp(t-35.7)
    x+=Math.sign(x)*wing*biasDrape*13
    const blade=bell((t-36.65-.28*v)/.28)*ramp((v-.39)/.42)
    z-=blade*11
    const rip=t-37.39+.76*(1-v)
    z+=ramp((v-.46)/.34)*ramp((1.05-v)/.26)*(22*bell((rip+.14)/.21)-17*bell((rip-.16)/.21))
    const twist=ramp((v-.64)/.24)*ramp((1.04-v)/.11)
    z+=ramp((v-.67)/.28)*ramp((37.9-t)*3)*ramp((t-36.55)*4)*
      (13*bell((t-37.18+.94*(1-v))/.24)-9*bell((t-37.46+1.05*(1-v))/.17))
    z+=twist*(9*bell((t-33.56+.48*(1-v))/.19)-4*bell((t-33.25)/.16))
    const sideRoll=ramp(t-18)*ramp(20-t)*room*(1-.8*ramp((v-.81)/.19))
    const sweep=t+.37*(v-1)
    const sideRidge=sideRoll*(9*bell((sweep-18.51)/.19)-8*bell((sweep-18.88)/.21)+12*bell((sweep-19.17)/.21))
    x+=sideRidge;z+=sideRidge*.42
    // A longer free corner on the side opposite the brooch.
    const loose=ramp((v-.61)/.37)*bell((t-11.64)/.66)
    x-=loose*13
    y-=loose*9
    const around=ramp((v-.35)/.63)*bell((t-11.68)/1.28)
    z-=around*z*.442*ramp((t-10.16)/.67)
    x-=around*(5+9*bell((t-11.94)/.44))
    y+=around*(28*bell((t-12.46)/.56)+6*bell((t-11.7)/.23))
    const facing=ramp((v-.46)/.39)*ramp(t-17.65)*ramp(19.63-t)
    const line=t-.73*(1-v)
    z+=facing*(10*bell((line-18.2)/.2)-6*bell((line-18.59)/.22)+8*bell((line-18.82)/.2))
    x-=facing*5*bell((line-19.13)/.4)
    const spoke=t+1.37*(1-v)
    const bellows=ramp(t-17.58)*ramp(19.16-t)*ramp((v-.53)/.31)
    const folds=bellows*(27*bell((spoke-18.55)/.16)-19*bell((spoke-18.79)/.17)+16*bell((spoke-19.06)/.24))
    x+=folds*.39
    z+=folds
    y+=folds*.15
    const outside=t+.67*(1-v)
    const biasRibs=ramp((v-.42)/.33)*(16*bell((outside-18.68)/.13)-18*bell((outside-18.88)/.117)+18*bell((outside-19.08)/.133))
    const easeLip=1-.92*ramp((v-.76)/.209)
    x+=biasRibs*easeLip
    z+=biasRibs*.53*easeLip
    y-=biasRibs*.25*easeLip
    y+=ramp((v-.77)/.22)*(1.5*bell((t-29.7)/1.3)-3.1*bell((t-31.9)/.96))
    // A pair of bias flutes spreads from under the upper facing over
    // the arm. Keep their ridges continuous down to the outer fold.
    // Carry the inside of the return with the outer lip. Bringing a
    // single layer in by itself would push it through the adjacent pleat.
    const apex=ramp(t-14)*ramp(20-t)*ramp((x-79)/58)*ramp((231-x)/60)*ramp((y-1274)/74)*ramp((1460-y)/76)*
      ramp((z-20)/39)*ramp((164-z)/54)
    x-=apex*18
    y+=apex*18
    z+=apex*9
    const armFold=ramp((v-.44)/.24)*ramp((t-17.39)/.47)*ramp((19.08-t)/.64)
    const ray=t-18.26+.75*(1-v)
    const fans=armFold*(9.5*bell(ray/.129)-6*bell((ray+.143)/.115)+7*bell((ray-.34)/.146))
    z+=fans
    x+=fans*.28
    y-=fans*.17
    const templeTurn=ramp((-x-65)/36)*ramp((y-1458)/86)*ramp((1620-y)/69)
    x+=templeTurn*5.9*ramp((z-5)/48)
    // Take the slack up behind the temple. The outer brow pass
    // continues to cover the inner one as the side folds fan out.
    const liftSide=ramp((t-22.5)/.6)*ramp((24.10-t)/.59)*ramp((y-1466)/70)
    x+=liftSide*2.4
    y+=liftSide*5.5
    const shoulderTurn=ramp((t-23)/.69)*ramp((26-t)/.68)*ramp(v/.59)
    const ridge=t-24.7+.3*(1-v)
    z+=shoulderTurn*(13*bell(ridge/.18)-10*bell((ridge-.31)/.24)+8*bell((ridge+.53)/.23))
    const cowlTurn=ramp((t-24.38)/.81)*ramp((27.89-t)/.88)
    z-=cowlTurn*ramp(v/.39)*ramp((.72-v)/.34)*5
    y-=cowlTurn*3*bell((v-.56)/.2)
    const spill=ramp((t-18.0)/.91)*ramp((19.96-t)/.62)*ramp((v-.61)/.39)
    x+=spill*31
    y+=spill*(13*bell((t-19.21)/.29)-6*bell((t-18.69)/.46))
    z+=spill*7
    // The inner edge turns close to the cheek and drops across
    // the chin. Slack below it rolls over the outer pass on the bias.
    const underChin=bell((t-29.18)/2.05)*ramp((.61-v)/.22)*ramp((v-.06)/.21)
    const lineChin=v-.336+.051*(t-29.22)**2
    z+=underChin*(7.8*bell(lineChin/.063)-3*bell((lineChin-.095)/.06))
    const outerTuck=ramp((v-.25)/.36)*ramp((.84-v)/.11)
    const pleatRun=t-25.63-v*1.79
    z+=outerTuck*(14*bell(pleatRun/.29)-6*bell((pleatRun+.51)/.32))
    const liftHem=ramp((v-.65)/.32)*ramp((t-26.2)/1.1)*ramp((32.48-t)/1.3)
    const ridgeT=t-30.8+4.9*(v-.77)
    z+=liftHem*(9*bell((ridgeT+.26)/.42)-12*bell((ridgeT-.27)/.44))
    // Sweep the lower lip across the chest before turning it up.
    // Distribute the ease across the whole width of the hanging fold.
    const easing=ramp((v-.777)/.245)*bell((t-31.33)/3.62)*ramp((t-24)/2.9)*ramp((33.66-t)/1.93)
    x-=easing*54
    z+=easing*19
    y+=easing*.5
    const tuckRun=t-32.56+3.7*(v-.756)
    const innerRidge=ramp((v-.70)/.15)*ramp((1.07-v)/.22)
    z+=innerRidge*(11*bell((tuckRun-.26)/.42)-5*bell((tuckRun+.37)/.37))
    // The lower face pass is pulled back against the left temple.
    x+=5.6*bell((t-25.48)/.55)*bell((v-.085)/.216)*ramp((t-24.77)/.55)
    const tassel=ramp((y-1415)/94)*ramp((1556-y)/72)
    x+=Math.sign(x)*tassel*(21*bell((t-23.7)/.72)+16*bell((t-37.8)/.84))
    const ripple=ramp((v-.28)/.35)*ramp((t-35.8)/1.2)
    z+=ripple*(11*bell((t-37.25+1.18*(1-v))/.29)-7*bell((t-36.86+.8*(1-v))/.25))
    const endRoll=ramp((t-37.12)/.88)*ramp((v-.58)/.39)
    x+=endRoll*16
    z-=endRoll*39
    y-=endRoll*12
    // The lower turn is held under the upper flounce, then opens
    // over the arm. A paired flute starts at the hidden seam.
    const dartLine=t-18.39+1.21*(1-v)
    const pleatDepth=ramp((v-.41)/.235)*ramp((1.16-v)/.29)
    const cuff=pleatDepth*(19*bell(dartLine/.116)-10*bell((dartLine+.17)/.126)+
      8*bell((dartLine-.31)/.16))
    z+=cuff
    x-=cuff*.2
    y+=cuff*.23
    const cuffEnd=ramp((t-17.72)/.64)*ramp((19.56-t)/.71)*ramp((v-.72)/.28)
    y-=cuffEnd*(15-12*ramp((t-18.86)/.35))
    z+=cuffEnd*4
    const returnFan=ramp((v-.53)/.29)*ramp((1.07-v)/.18)
    const flute=t-37.08+.93*(1-v)
    z+=returnFan*(13*bell(flute/.19)-8*bell((flute-.215)/.146))
    const underArm=ramp((.83-t)/.83)*ramp((v-.5)/.48)
    y-=underArm*6
    x-=underArm*9
    return [x,y,z]
  }
  function shade(t,v){
    const under=ramp(t-25)*ramp(35-t)
    if(t<1.8)return ramp(1.8-t)*ramp(v*4)*(.42+.24*cos(15*t+3*v))
    const cheek=bell((t-26.1-v*1.37)/.46)*ramp(v*6)*ramp((.77-v)*4)
    const diagonal=bell((t+v*2.2-33.45)/.37)*ramp(v*4)
    const chin=ramp(v*9)*bell((t-29.4)/2.05)*bell((v-.39+.043*(t-29.4)**2)/.074)
    const bias=t-33.45+2.57*ramp((v-.73)/.28)
    const left=bell((t-25.53-v*.36)/.32)*ramp(v*4)*ramp((.93-v)*4)
    const lengthwise=t+1.24*v
    const valley=ramp(t-11)*ramp(18-t)*ramp((v-.15)/.65)*(.22-.21*cos(lengthwise*4.4))
    const ridge=ramp((v-.57)/.36)*(.48*bell((t-.48*v-34.18)/.32)+.39*bell((t-.48*v-35.2)/.28))
    const overlap=ramp(t-10)*ramp(20-t)*ramp((.92-v)/.27)*ramp((v-.23)/.30)
    const lower=bell((t-29.4)/1.8)*bell((v-.38-.026*(t-29.4))/.082)
    const valleyFold=.10*lower+ramp(t-24)*ramp(38-t)*ramp((v-.57)/.18)*
      (.45*bell((t-33.2+v*.7)/.28)+.31*bell((t-35.9+v*.39)/.41))
    const line=bell((t-29.28+1.6*(v-.92))/.67)*ramp((v-.78)/.18)
    const below=bell((v-.29+.033*(t-29)**2)/.10)*bell((t-29)/2.4)*ramp(v*8)
    const roll=ramp((v-.45)/.42)*bell((t+.54*(1-v)-17.92)/.19)
    const lap=ramp(t-26)*ramp(33-t)*bell((v-.823)/.067)*(.42+.26*bell((t-28)/1.55))
    const dart=.89*ramp((v-.36)/.37)*bell((t+.54*(1-v)-18.73)/.2)
    const hollow=ramp((v-.72)*7)*ramp((t-33.8)*4)*ramp((36.97-t)*3)
    const scroll=.90*bell((v-.878)/.062)*bell((t-34.97)/.7)+.42*bell((t-35.49)/.32)+.45*bell((t-34.4)/.25)
    const armShadow=bell((t-.37*(1-v)-18.86)/.20)*ramp((v-.35)/.48)
    const sleeveValley=(bell((t-36.78+.51*(1-v))/.135)+.58*bell((t-37.28+.06*(1-v))/.15))*ramp((v-.56)/.3)
    const shoulderRib=bell((t-18.79+1.37*(1-v))/.17)*ramp((v-.35)/.42)
    const armCrease=bell((t+.67*(1-v)-18.88)/.14)*ramp((v-.34)/.3)
    const base=min(.96,.64*armCrease+.82*shoulderRib+.87*armShadow+.56*bell((t+.29*v-18.77)/.18)*ramp((v-.35)/.3)+hollow*scroll+.7*sleeveValley+lap+dart+.81*roll+.35*ramp((v-.43)/.39)*bell((t-18.05)/.29)+.41*line+.22*below+valleyFold+.51*overlap+ridge+valley+.61*left+.72*bell(bias/.41)*ramp((v-.73)/.17)+.16*chin+.14*cheek+.18*diagonal+under*(.79*bell((v-.651)/.081)+.21*bell((t-32.5)/.4)*ramp(v*2))+
      .23*bell((t+1.2*ramp((v-.75)/.25)-33.2)/.47)*ramp((v-.7)/.16)+
      .28*bell((t+1.6*ramp((v-.7)/.25)-32)/.49)*ramp((v-.68)/.18)+
      .31*bell((v-.034)/.025)*ramp(t-2)*ramp(10-t)+
      .25*bell((t-14)/3)*ramp((.96-v)/.13))
    // The folded point turns its face to the light again under the
    // lip. Only the root of the roll sits in deep shadow.
    const lip=ramp((t-32.22)*1.2)*ramp((36.6-t)*2.1)*ramp((v-.68)*9)
    const creases=.75*bell((t-33.08+.59*(1-v))/.22)+.48*bell((t-33.89)/.15)
    const lining=1.07*bell((t-34.58)/.29)*ramp((1.09-v)/.14)+
      .89*bell((t-35.29)/.24)*ramp((1.04-v)/.17)+.56*bell((t-35.91)/.18)
    const rim=.52*bell((t-34.48)/.38)*ramp((v-.82)/.17)
    const lit=base+(min(.97,creases+lining+rim)-base)*lip
    const flutes=ramp((t-16.88)/.52)*ramp((18.95-t)/.40)*ramp((v-.45)/.23)
    const ray=t-18.26+.75*(1-v)
    const shadow=.07+.87*bell((ray+.143)/.106)+.84*bell((ray-.26)/.116)+.62*bell((ray+.46)/.117)
    const shoulderTurn=ramp((t-23)/.69)*ramp((26-t)/.68)*ramp(v/.59)
    const contour=bell((t-25.01+.3*(1-v))/.21)+.73*bell((t-24.43+.35*(1-v))/.26)
    const jawArc=v-.40+.046*(t-29.22)**2
    const jawShadow=.29*bell(jawArc/.058)*ramp((v-.08)/.22)*bell((t-29.2)/2.36)
    const inset=ramp((v-.06)/.5)*ramp((.80-v)/.14)
    const channel=inset*(.74*bell((t-25.25-v*1.79)/.36)+.5*bell((t-26.77-v*1.36)/.40))
    const biasBand=ramp((v-.64)/.24)*ramp((t-26.2)/1.35)*ramp((32.48-t)/1.3)
    const biasLine=bell((t-31.83+2.03*(v-.77))/.46)
    const lowerTurn=t-18.39+1.21*(1-v)
    const pleat=ramp((v-.46)/.23)*(.68*bell((lowerTurn+.17)/.093)+.51*bell((lowerTurn-.19)/.111))
    const returnFan=ramp((v-.52)/.28)*(.42*bell((t-37.30+.93*(1-v))/.124))
    return min(.98,pleat+returnFan+lit*(1-.87*flutes)+flutes*shadow*.87+shoulderTurn*(.12+.44*contour)+jawShadow+channel+.92*biasBand*biasLine)
  }
  // Overlap the dye zones so changing the colour of the face turn
  // never draws a rectangular patch on the otherwise continuous cloth.
  const faceDye=(t,v)=>ramp((t-22)/5)*ramp((38-t)/4)*ramp((.8-v)/.34)
  const brocade=(t,v)=>ramp((v-.59)/.26)*(.073*bell((t-33.61+.37*(1-v))/.128)+
    .173*bell((t-35.06)/.10)+.093*bell((t-34.59)/.127))+
    .069*ramp((v-.73)/.27)*ramp((t-17.67)/.42)*ramp(20-t)+
    .07*ramp((v-.53)/.31)*bell((t-18.39+1.21*(1-v))/.081)+
    .055*ramp((v-.52)/.41)*bell((t-37.08+.93*(1-v))/.106)+
    .038*ramp((v-.55)/.22)*bell((t-17.90+.62*(1-v))/.061)+
    .026*ramp((v-.70)/.29)*ramp(t-35.9)+ramp((t-30.55)/1.34)*ramp((34.16-t)/.29)*
    (.17*ramp((v-.93)/.06)+.13*ramp((v-.896)/.07)*ramp((t-31.55)/1.8))
  return {sample,shade,faceDye,brocade,end}
}

// Long wraps need more material along the outside of a turn. Lay out
// straight grain lines on the flat cloth, allocating each interval by
// the longest span across the neutral guide. The shorter, inside paths
// gather into that allowance. Never re-cut against the posed body.
const layouts=new Map()
export function longWrapLayout(w,h){
  const key=w+'x'+h
  if(layouts.has(key))return layouts.get(key)
  const {sample,end}=drapeShawl(()=>0,50)
  const u=new Float64Array(w+1),v=new Float64Array(h+1)
  const prev=[]
  const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2])
  for(let j=0;j<=h;j++)for(let i=0;i<=w;i++){
    const p=sample(end*i/w,j/h)
    if(i)u[i]=max(u[i],distance(p,prev[i-1]))
    if(j)v[j]=max(v[j],distance(p,prev[i]))
    prev[i]=p
  }
  for(const [grain,length] of [[u,4.4],[v,.90]]){
    for(let i=1;i<grain.length;i++)grain[i]+=grain[i-1]
    const ratio=length/grain.at(-1)
    for(let i=1;i<grain.length;i++)grain[i]*=ratio
  }
  const result={u,v}
  layouts.set(key,result)
  return result
}
