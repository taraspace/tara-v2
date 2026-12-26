# The forest on the landing page. Needs Blender 5.2 and a graphics card:
#   blender -b --factory-startup -P scene.py -- <out folder> <width> <height> <samples> <light>:<place> ...
#   lights: morning autumn rain night; places: wide floor up stump. Shipped: wide at 2240x1400x160, the rest 1760x1100x120,
#   then saved as webp, each with a 1000 wide `-small` copy.
import bpy,math,random,sys
from mathutils import Vector,noise,Matrix
arg=sys.argv[sys.argv.index('--')+1:]; OUT=arg[0]; W,H,SPP=map(int,arg[1:4]); JOBS=[j.split(':') for j in arg[4:]]
random.seed(7); R=random.uniform
bpy.ops.wm.read_factory_settings(use_empty=True)
S=bpy.context.scene; C=S.collection
P=bpy.context.preferences.addons['cycles'].preferences if 'cycles' in bpy.context.preferences.addons else None
if P is None:
    bpy.ops.preferences.addon_enable(module='cycles'); P=bpy.context.preferences.addons['cycles'].preferences
S.render.engine='CYCLES'
for t in('OPTIX','CUDA'):
    try: P.compute_device_type=t; P.get_devices(); break
    except Exception as e: print(e)
for d in P.devices: d.use=d.type!='CPU'
S.cycles.device='GPU'
def mesh(n,v,f,m=None,smooth=True,mats=None):
    me=bpy.data.meshes.new(n); me.from_pydata(v,[],f); me.update()
    for p in me.polygons: p.use_smooth=smooth
    for x in ([m] if m else []): me.materials.append(x)
    return me
def put(me,loc,rot=(0,0,0),s=1):
    o=bpy.data.objects.new(me.name,me); o.location=loc; o.rotation_euler=rot; o.scale=(s,s,s) if not hasattr(s,'__len__') else s; C.objects.link(o); return o
def mat(n): 
    m=bpy.data.materials.new(n); m.use_nodes=True; return m,m.node_tree,m.node_tree.nodes['Principled BSDF']
def nz(t,scale,detail=6,stretch=None,obj=True):
    tc=t.nodes.new('ShaderNodeTexCoord'); mp=t.nodes.new('ShaderNodeMapping'); n=t.nodes.new('ShaderNodeTexNoise')
    if stretch: mp.inputs['Scale'].default_value=stretch
    t.links.new(tc.outputs['Object'],mp.inputs[0]); t.links.new(mp.outputs[0],n.inputs['Vector']); n.inputs['Scale'].default_value=scale; n.inputs['Detail'].default_value=detail; return n
def ramp(t,src,stops):
    r=t.nodes.new('ShaderNodeValToRGB'); e=r.color_ramp.elements
    while len(e)<len(stops): e.new(.5)
    for x,(p,c) in zip(e,stops): x.position=p; x.color=(*c,1)
    t.links.new(src,r.inputs[0]); return r
def bump(t,b,src,s,d):
    n=t.nodes.new('ShaderNodeBump'); n.inputs['Strength'].default_value=s; n.inputs['Distance'].default_value=d; t.links.new(src,n.inputs['Height']); t.links.new(n.outputs[0],b.inputs['Normal'])
# bark: furrowed, with moss climbing from the foot
Mbark,t,b=mat('bark'); n1=nz(t,3.2,9,(1,1,.18)); bark=ramp(t,n1.outputs[0],[(.32,(.012,.009,.006)),(.55,(.07,.05,.033)),(.75,(.17,.13,.095))])
n2=nz(t,2.1,8); geo=t.nodes.new('ShaderNodeNewGeometry'); sx=t.nodes.new('ShaderNodeSeparateXYZ'); t.links.new(geo.outputs['Position'],sx.inputs[0])
ma=t.nodes.new('ShaderNodeMath'); ma.operation='MULTIPLY_ADD'; ma.inputs[1].default_value=-.28; ma.inputs[2].default_value=.5; t.links.new(sx.outputs['Z'],ma.inputs[0])
ad=t.nodes.new('ShaderNodeMath'); t.links.new(ma.outputs[0],ad.inputs[0]); t.links.new(n2.outputs[0],ad.inputs[1]); mk=ramp(t,ad.outputs[0],[(.62,(0,0,0)),(.8,(1,1,1))])
barkmoss=t.nodes.new('ShaderNodeRGB'); mx=t.nodes.new('ShaderNodeMixRGB'); t.links.new(mk.outputs[0],mx.inputs[0]); t.links.new(bark.outputs[0],mx.inputs[1]); t.links.new(barkmoss.outputs[0],mx.inputs[2]); t.links.new(mx.outputs[0],b.inputs['Base Color']); b.inputs['Roughness'].default_value=.9; bump(t,b,n1.outputs[0],1,.35)
Mst2,t2,b2=mat('stumpbark'); h=nz(t2,9,9,(1,1,.16)); h2=nz(t2,5,8); rb=ramp(t2,h.outputs[0],[(.32,(.02,.013,.008)),(.55,(.13,.085,.05)),(.75,(.3,.22,.15))]); rm=ramp(t2,h2.outputs[0],[(.46,(0,0,0)),(.56,(1,1,1))]); mm=t2.nodes.new('ShaderNodeMixRGB'); sm=t2.nodes.new('ShaderNodeRGB'); t2.links.new(rm.outputs[0],mm.inputs[0]); t2.links.new(rb.outputs[0],mm.inputs[1]); t2.links.new(sm.outputs[0],mm.inputs[2]); t2.links.new(mm.outputs[0],b2.inputs['Base Color']); b2.inputs['Roughness'].default_value=.95; bump(t2,b2,h.outputs[0],1,.05)
# ground: moss and litter
Mgr,t,b=mat('ground'); g1=nz(t,.9,8); g2=nz(t,14,8); gr=ramp(t,g1.outputs[0],[(.36,(.03,.02,.01)),(.52,(.05,.08,.015)),(.7,(.1,.17,.03))]); t.links.new(gr.outputs[0],b.inputs['Base Color']); b.inputs['Roughness'].default_value=1; bump(t,b,g2.outputs[0],1,.07)
def leafmat(n,tr):
    m,t,b=mat(n); oi=t.nodes.new('ShaderNodeObjectInfo'); r=ramp(t,oi.outputs['Random'],[(0,(.05,.12,.02)),(1,(.15,.26,.04))]); tb=t.nodes.new('ShaderNodeBsdfTranslucent'); ms=t.nodes.new('ShaderNodeMixShader'); ms.inputs[0].default_value=tr
    t.links.new(r.outputs[0],b.inputs['Base Color']); t.links.new(r.outputs[0],tb.inputs[0]); b.inputs['Roughness'].default_value=.5; t.links.new(b.outputs[0],ms.inputs[1]); t.links.new(tb.outputs[0],ms.inputs[2]); t.links.new(ms.outputs[0],t.nodes['Material Output'].inputs[0]); return m,r
Mleaf,Rleaf=leafmat('leaf',.55); Mfern,Rfern=leafmat('fern',.4); Mgrass,Rgrass=leafmat('grass',.35); Mlit,Rlit=leafmat('litter',.1)
def plain(n,c,r=.6,ss=0):
    m,t,b=mat(n); b.inputs['Base Color'].default_value=(*c,1); b.inputs['Roughness'].default_value=r; return m
Mcap=plain('cap',(.5,.09,.03),.35); Mstem=plain('stem',(.75,.66,.5)); Mwood,t,b=mat('wood')
wv=nz(t,1,4); tc=t.nodes.new('ShaderNodeTexCoord'); w=t.nodes.new('ShaderNodeTexWave'); w.wave_type='RINGS'; w.rings_direction='Z'; w.inputs['Scale'].default_value=7; w.inputs['Distortion'].default_value=2.2; t.links.new(tc.outputs['Object'],w.inputs[0]); wr=ramp(t,w.outputs[0],[(0,(.13,.075,.035)),(1,(.4,.26,.14))]); t.links.new(wr.outputs[0],b.inputs['Base Color']); b.inputs['Roughness'].default_value=.75; bump(t,b,w.outputs[0],.3,.02)
def gz(x,y): return .5*noise.noise(Vector((x*.16,y*.16,3)))+.13*noise.noise(Vector((x*.7,y*.7,9)))+.035*noise.noise(Vector((x*2.6,y*2.6,1)))+max(0,abs(x)-4.5)*.07
N=230; v=[]; f=[]
for j in range(N):
    for i in range(N):
        x=-20+40*i/(N-1); y=-9+46*j/(N-1); v.append((x,y,gz(x,y)))
for j in range(N-1):
    for i in range(N-1): a=j*N+i; f.append((a,a+1,a+N+1,a+N))
put(mesh('ground',v,f,Mgr),(0,0,0))
def trunk(r,h,seed,lean=0,top=.45,seg=40,cut=False,flare=1.1):
    v=[];f=[];rings=46
    for k in range(rings):
        q=k/(rings-1); z=-.4+(h+.4)*q**1.6
        for s in range(seg):
            a=2*math.pi*s/seg; lob=1+.5*math.sin(a*5+seed)+.25*math.sin(a*3+seed*2)
            rr=r*(1-(1-top)*q)*(1+flare*lob*math.exp(-max(z,-.1)/(.55*max(r/.3,.7)))*.55)*(1+.13*noise.noise(Vector((math.cos(a)*1.6,math.sin(a)*1.6,z*.6+seed*9))))
            cx=lean*z*z*.03+.12*noise.noise(Vector((seed,z*.25,0)))*z*.4; v.append((cx+rr*math.cos(a),rr*math.sin(a),z))
    for k in range(rings-1):
        for s in range(seg): f.append((k*seg+s,k*seg+(s+1)%seg,(k+1)*seg+(s+1)%seg,(k+1)*seg+s))
    if cut: f.append(tuple((rings-1)*seg+s for s in range(seg)))
    return v,f
kinds=[mesh(f'trunk{i}',*trunk(1,13,i*3.7,R(-.6,.6)),Mbark) for i in range(5)]
# hand placed frame trees, then the wood behind
trees=[(-4.7,1.6,.62),(5.3,2.6,.72),(-7.4,5.5,.5),(8.2,6.5,.55),(-3.9,9.5,.36),(4.4,10.5,.4)]
while len(trees)<62:
    y=R(8,36); x=R(-1,1)*(6+y*.55)
    if abs(x)<1.2+.03*y and y<24: continue
    if min((x-a)**2+(y-b)**2 for a,b,_ in trees)<1.7: continue
    trees.append((x,y,R(.16,.4)))
for x,y,r in trees: 
    put(random.choice(kinds),(x,y,gz(x,y)),(0,0,R(0,6.3)),(r,r,R(.95,1.25)))
def leafq(v,f,p,d,u,l,w):
    s=d.cross(u).normalized()*w; i=len(v); m=p+d*l*.45
    v+= [tuple(p),tuple(m+s+u*l*.08),tuple(p+d*l-u*l*.1),tuple(m-s+u*l*.08)]; f+=[(i,i+1,i+2),(i,i+2,i+3)]
def rv(): 
    while 1:
        q=Vector((R(-1,1),R(-1,1),R(-1,1)))
        if .05<q.length<1: return q
crowns=[]
SUN=Vector((math.sin(-.6)*math.cos(.72),math.cos(-.6)*math.cos(.72),math.sin(.72)))
SPOTS=[((1.1,.8,.5),1.7),((-1.6,2.2,0),1.6),((.3,5.5,0),1.5),((-2.6,8,0),1.4),((3,9,0),1.4),((-3.6,.2,0),1.2),((3.4,.6,0),1.2)]
for k in range(4):
    v=[];f=[]
    for _ in range(1500):
        p=rv(); p.z*=.45; d=rv().normalized(); d.z-=.35; d.normalize(); u=(rv()+Vector((0,0,1.6))).normalized(); leafq(v,f,p*1.5,d,u,R(.11,.2),R(.035,.06))
    crowns.append(mesh(f'crown{k}',v,f,Mleaf,False))
for _ in range(330):
    y=R(-3,32); x=R(-1,1)*(9+y*.35); z=R(6.2,12.5)
    if any((Vector((x,y,z))-Vector(p)-SUN*((Vector((x,y,z))-Vector(p)).dot(SUN))).length<w for p,w in SPOTS): continue
    put(random.choice(crowns),(x,y,z),(R(-.3,.3),R(-.3,.3),R(0,6.3)),R(.8,1.5))
for _ in range(26):   # low sprays, near the eye, at the sides only
    y=R(1.5,14); s=random.choice((-1,1)); put(random.choice(crowns),(s*R(3.6+y*.22,7+y*.3),y,R(3.1,5.5)),(R(-.3,.3),R(-.3,.3),R(0,6.3)),R(.45,.8))
def frond(v,f,ang,L,tilt):
    o=Vector((math.cos(ang),math.sin(ang),0)); up=Vector((0,0,1)); n=26; prev=Vector((0,0,0))
    for i in range(1,n):
        q=i/n; p=o*L*q*(.75+.25*q)+up*L*tilt*(1.7*q-1.75*q*q); d=(p-prev).normalized(); side=d.cross(up).normalized(); nn=side.cross(d); l=L*.27*math.sin(math.pi*min(1,.14+q*.86))**.8
        for s in(-1,1): leafq(v,f,p,(side*s+d*.45-nn*.12).normalized(),nn,l,l*.15)
        j=len(v); wd=side*.006; v+=[tuple(prev-wd),tuple(prev+wd),tuple(p+wd),tuple(p-wd)]; f.append((j,j+1,j+2,j+3)); prev=p
ferns=[]
for k in range(4):
    v=[];f=[]; m=random.randint(9,13)
    for i in range(m): frond(v,f,2*math.pi*i/m+R(-.2,.2),R(.6,1),R(.45,.95))
    ferns.append(mesh(f'fern{k}',v,f,Mfern,False))
def clear(x,y): return abs(x-.1)<1.5+.05*y and -3<y<9
n=0
while n<300:
    y=R(-2.5,24); x=R(-1,1)*(4.5+y*.45)
    if clear(x,y): continue
    put(random.choice(ferns),(x,y,gz(x,y)-.02),(0,0,R(0,6.3)),R(.45,1.05)); n+=1
tufts=[]
for k in range(4):
    v=[];f=[]
    for _ in range(60):
        a=R(0,6.3); r=R(0,.16); p=Vector((r*math.cos(a),r*math.sin(a),0)); h=R(.05,.17); b=Vector((R(-1,1),R(-1,1),0))*h*.5; s=Vector((math.cos(a+1.5),math.sin(a+1.5),0))*.0035; i=len(v)
        v+=[tuple(p-s),tuple(p+s),tuple(p+b*.4+s*.8+Vector((0,0,h*.6))),tuple(p+b*.4-s*.8+Vector((0,0,h*.6))),tuple(p+b+Vector((0,0,h)))]; f+=[(i,i+1,i+2,i+3),(i+3,i+2,i+4)]
    tufts.append(mesh(f'tuft{k}',v,f,Mgrass,False))
for _ in range(5200):
    y=-4+R(0,1)**1.5*22; x=R(-1,1)*(3.6+max(y,0)*.5)
    put(random.choice(tufts),(x,y,gz(x,y)-.01),(R(-.2,.2),R(-.2,.2),R(0,6.3)),R(.5,1.25))
lits=[]
for k in range(3):
    c1=R(.15,.4); L=.12; pr=[(0,.002),(.12,.018),(.3,.034),(.5,.036),(.7,.026),(.88,.011),(1,.001)]; v=[]; f=[]
    for q,w0 in pr: v+=[(q*L,-w0,c1*w0+.03*math.sin(q*3+k)),(q*L,0,.03*math.sin(q*3+k)),(q*L,w0,c1*w0+.03*math.sin(q*3+k))]
    for q in range(6): f+=[(q*3,q*3+3,q*3+4,q*3+1),(q*3+1,q*3+4,q*3+5,q*3+2)]
    lits.append(mesh(f'lit{k}',v,f,Mlit,False))
for _ in range(2600):
    y=-4+R(0,1)**1.4*16; x=R(-1,1)*(3.5+max(y,0)*.5); put(random.choice(lits),(x,y,gz(x,y)+R(.012,.05)),(R(-.5,.5),R(-.5,.5),R(0,6.3)),R(.6,1.2))
# the stump Buddy sits on
SX,SY=1.15,.9; sz=gz(SX,SY); put(mesh('stump',*trunk(.42,.5,2.2,0,.92,90,flare=.5),Mst2),(SX,SY,sz))
me=bpy.data.objects['stump'].data; rim=[me.vertices[45*90+k].co.copy() for k in range(90)]
for k in range(90): me.vertices[45*90+k].co.z+=.012+.02*noise.noise(Vector((k*.5,0,4)))
v=[(0,0,.495)]+[(p.x*.955,p.y*.955,.497) for p in rim]; put(mesh('stumptop',v,[(0,k+1,(k+1)%90+1) for k in range(90)],Mwood),(SX,SY,sz))
for _ in range(420):
    a=R(0,6.3); h=R(0,1)**1.7*.42; rr=.42*(1+.5*.55*math.exp(-h/.4)); 
    if noise.noise(Vector((math.cos(a)*1.3,math.sin(a)*1.3,h*3)))<-.05: continue
    put(random.choice(tufts),(SX+rr*math.cos(a),SY+rr*math.sin(a),sz+h),(R(-.4,.4)-math.sin(a)*.9,R(-.4,.4)+math.cos(a)*.9,0),R(.3,.55))
def lathe(n,pr,m):
    v=[];f=[]; g=28
    for r,z in pr: v+=[(r*math.cos(2*math.pi*s/g),r*math.sin(2*math.pi*s/g),z) for s in range(g)]
    for k in range(len(pr)-1):
        for s in range(g): f.append((k*g+s,k*g+(s+1)%g,(k+1)*g+(s+1)%g,(k+1)*g+s))
    return mesh(n,v,f,m)
stem=lathe('stem',[(.022,-.05),(.017,.05),(.014,.12),(.016,.15)],Mstem); cap=lathe('cap',[(.012,.135),(.07,.125),(.078,.135),(.07,.165),(.045,.19),(.02,.2),(.0005,.202)],Mcap)
for x,y,s in[(.45,.35,1),(.56,.5,.65),(.36,.55,.8),(1.75,.35,1.1),(1.88,.5,.7),(-1.3,.5,1.2),(-1.45,.75,.8),(-1.15,.8,.6),(-.5,2.6,1.2)]:
    r=(R(-.15,.15),R(-.15,.15),0); put(stem,(x,y,gz(x,y)),r,s); put(cap,(x,y,gz(x,y)),r,s)
# mossy stones
Mst=Mgr
for x,y,s in[(-1.9,1.1,.4),(-2.35,.7,.25),(2.35,2.1,.5),(-1.2,4.2,.45),(1.9,5.5,.5),(2.6,.2,.28)]:
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=5,location=(x,y,gz(x,y)+s*.1)); o=bpy.context.object; o.scale=(s*1.3,s,s*.7)
    for q in o.data.vertices: q.co*=1+.28*noise.noise(q.co*1.4+Vector((x,y,0)))+.06*noise.noise(q.co*5)
    o.data.materials.append(Mst); [setattr(p,'use_smooth',True) for p in o.data.polygons]
# fireflies, night only
Mfly,t,b=mat('fly'); b.inputs['Emission Color'].default_value=(1,.75,.2,1); b.inputs['Emission Strength'].default_value=60; bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2,radius=.009); fo=bpy.context.object; fo.data.materials.append(Mfly); fm=fo.data; flies=[fo]
for _ in range(90): y=R(-1,14); x=R(-1,1)*(2.5+y*.4); flies.append(put(fm,(x,y,gz(x,y)+R(.15,2.4))))
# air
bpy.ops.mesh.primitive_cube_add(size=1,location=(0,14,6)); a=bpy.context.object; a.scale=(46,54,14.5); ma=bpy.data.materials.new('air'); ma.use_nodes=True; t=ma.node_tree; t.nodes.clear(); vs=t.nodes.new('ShaderNodeVolumeScatter'); vs.inputs['Anisotropy'].default_value=.55; t.links.new(vs.outputs[0],t.nodes.new('ShaderNodeOutputMaterial').inputs['Volume']); a.data.materials.append(ma)
sun=bpy.data.objects.new('sun',bpy.data.lights.new('sun','SUN')); C.objects.link(sun)
S.world=bpy.data.worlds.new('w'); S.world.use_nodes=True; bg=S.world.node_tree.nodes['Background']
def cam(loc,at,lens,fs=None,focus=None):
    c=bpy.data.cameras.new('c'); o=bpy.data.objects.new('c',c); C.objects.link(o); o.location=loc; o.rotation_euler=(Vector(at)-Vector(loc)).to_track_quat('-Z','Y').to_euler(); c.lens=lens
    if fs: c.dof.use_dof=True; c.dof.aperture_fstop=fs; c.dof.focus_distance=focus or (Vector(at)-Vector(loc)).length
    return o
cams={'wide':cam((0,-5.6,1.45),(0,6,1.95),27),'stump':cam((SX-.2,SY-2.75,sz+1.12),(SX-.62,SY,sz+.55),40,1.8,2.8),'up':cam((.2,3.4,1.0),(-1.6,7.6,9),17),'floor':cam((-1.0,.9,3.0),(-1.0,1.7,0),24)}
def sc(r,stops):
    for e,c in zip(r.color_ramp.elements,stops): e.color=(*c,1)
T={ # sun dir (elev,azim), strength, colour, sky, sky strength, air, leaf lo/hi, fern lo/hi, ground 3, moss, litter 2, exposure
'morning':dict(e=41,a=-34,s=30,c=(1,.86,.62),k=(.72,.86,.42),ks=.62,d=.0135,L=((.05,.13,.015),(.2,.33,.04)),F=((.05,.14,.02),(.13,.27,.04)),G=((.03,.02,.01),(.05,.085,.015),(.11,.19,.03)),m=(.06,.12,.015),l=((.2,.09,.03),(.33,.2,.05)),x=.75),
'autumn':dict(e=41,a=-34,s=30,c=(1,.68,.36),k=(.95,.72,.42),ks=.62,d=.0135,L=((.42,.1,.012),(.62,.33,.03)),F=((.2,.11,.02),(.36,.22,.04)),G=((.07,.03,.012),(.15,.065,.018),(.11,.11,.025)),m=(.09,.1,.015),l=((.5,.1,.015),(.65,.32,.03)),x=.6),
'rain':dict(e=62,a=10,s=5,c=(.8,.95,1),k=(.55,.72,.75),ks=1.15,d=.026,L=((.02,.1,.05),(.06,.2,.09)),F=((.02,.12,.04),(.06,.24,.08)),G=((.015,.018,.014),(.02,.06,.025),(.04,.13,.04)),m=(.03,.12,.03),l=((.1,.06,.04),(.18,.12,.06)),x=.55),
'night':dict(e=41,a=-34,s=6,c=(.5,.7,1),k=(.1,.2,.42),ks=.3,d=.017,L=((.02,.07,.05),(.05,.14,.09)),F=((.02,.09,.06),(.05,.17,.1)),G=((.012,.014,.016),(.02,.045,.035),(.03,.09,.06)),m=(.03,.09,.05),l=((.08,.06,.05),(.13,.11,.07)),x=1.15)}
c=S.cycles; c.use_adaptive_sampling=True; c.adaptive_threshold=.03; c.samples=SPP; c.use_denoising=True; c.denoiser='OPTIX' if P.compute_device_type=='OPTIX' else 'OPENIMAGEDENOISE'
c.max_bounces=7; c.transparent_max_bounces=6; c.volume_bounces=1; c.sample_clamp_indirect=6; c.caustics_reflective=c.caustics_refractive=False; S.render.use_persistent_data=True
S.view_settings.view_transform='AgX'; S.view_settings.look='AgX - Medium High Contrast'
r=S.render; r.resolution_x,r.resolution_y=W,H; r.image_settings.file_format='PNG'
import time
for theme,cm in JOBS:
    q=T[theme]; e,a=math.radians(q['e']),math.radians(q['a']); d=Vector((math.sin(a)*math.cos(e),math.cos(a)*math.cos(e),math.sin(e))); sun.rotation_euler=d.to_track_quat('Z','Y').to_euler(); sun.data.energy=q['s']; sun.data.color=q['c']; sun.data.angle=math.radians(.7)
    bg.inputs[0].default_value=(*q['k'],1); bg.inputs[1].default_value=q['ks']; vs.inputs['Density'].default_value=q['d']; vs.inputs['Color'].default_value=(1,1,1,1)
    sc(Rleaf,q['L']); sc(Rfern,q['F']); sc(Rgrass,q['F']); sc(Rlit,q['l']); sc(gr,q['G']); barkmoss.outputs[0].default_value=sm.outputs[0].default_value=(*q['m'],1); S.view_settings.exposure=q['x']
    for o in flies: o.hide_render=theme!='night'
    S.camera=cams[cm]; r.filepath=f'{OUT}/{theme}-{cm}-{W}.png'
    s=time.time(); bpy.ops.render.render(write_still=True); print('DONE',theme,cm,round(time.time()-s),'s',flush=True)
