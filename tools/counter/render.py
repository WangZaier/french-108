"""Matched oblique coffee close-up, on the published triangles and the browser's actual fittings.
Run export.mjs first. This is a reconstructed reference. No saved production .blend is required.
"""
import sys, math, gzip, json, time, argparse
from pathlib import Path
import bpy
import numpy as np
from mathutils import Vector
import warnings
warnings.filterwarnings('ignore',category=DeprecationWarning)
SOURCE=Path(__file__).resolve().parent
root=SOURCE.parents[1]
D=root/'.local'/'cycles'
assets=root/'web'/'house'
cfg=json.loads((D/'reference.json').read_text())
meshlist=json.loads((assets/'interior.json').read_bytes())['mesh']
materials=np.fromfile(D/'surfaces.bin','<f4').reshape(-1,16)
coats=np.fromfile(assets/'coats.bin','<f4').reshape(-1,16)
coffee={k-114+192:v for v,k in cfg['brewerSlots'].items()}
book=json.loads((assets/'delivery.json').read_bytes())
parser=argparse.ArgumentParser()
parser.add_argument('name',choices=['dining-coffee','study','probe'])
parser.add_argument('--width',type=int,default=1440)
parser.add_argument('--samples',type=int,default=40)
parser.add_argument('--ev',type=float,default=0.)
parser.add_argument('--save',action='store_true')
args=parser.parse_args(sys.argv[sys.argv.index('--')+1:])
name,width,ns,exposure=args.name,args.width,args.samples,args.ev
if not 160<=width<=7680 or not 1<=ns<=4096:parser.error('Check width and sample count')
start=time.monotonic()
bpy.ops.wm.read_factory_settings(use_empty=True)
scene=bpy.context.scene
def rgb(x):return (*[float(n) for n in x],1.)
def put(item, socket, value):
    if isinstance(value,bpy.types.NodeSocket):links.new(value,item.inputs[socket])
    else:item.inputs[socket].default_value=value
def node(kind,*params):
    q=nodes.new('ShaderNode'+kind)
    for i,v in enumerate(params):
        if v is not None:put(q,i,v)
    return q
def op(operation,a,b):
    q=node('Math')
    q.operation=operation
    put(q,0,a);put(q,1,b)
    return q.outputs[0]
def mix(blend,fac,x,y):
    m=node('MixRGB',fac,x,y)
    m.blend_type=blend;return m.outputs[0]
def vecmul(a,v):
    q=node('VectorMath');q.operation='MULTIPLY'
    put(q,0,a);put(q,1,v)
    return q.outputs[0]
def noise(uv,scale,detail=2,distort=0):
    q=node('TexNoise',uv);put(q,'Scale',scale);put(q,'Detail',detail)
    put(q,'Distortion',distort)
    return q.outputs[0]
def tint(x,a,b):return mix('MIX',x,rgb(a),rgb(b))
images={}
def tex(name,space):
    filepath=assets/name
    if name not in images:
        im=bpy.data.images.load(str(filepath),check_existing=True)
        im.colorspace_settings.name=space
        if not im.size[0]:raise RuntimeError('Missing PBR map '+name)
        im.filepath=str(filepath);images[name]=im
    n=node('TexImage');n.image=images[name]
    n.interpolation='Linear'
    return n.outputs['Color']
mats={}
def material(mid):
    global links,nodes
    mid=int(mid)
    if mid in mats:return mats[mid]
    a=materials[mid]
    label='S%03d '%mid+coffee.get(mid,{8:'Marble return',41:'Veneered counter',64:'Porcelain print',76:'Amber glass',30:'Shelf lamp',11:'Walnut',5:'Lacquer',193:'Brass'}.get(mid,'Interior'))
    m=bpy.data.materials.new(label); m.use_nodes=True; mats[mid]=m
    nodes=m.node_tree.nodes;links=m.node_tree.links
    bs=nodes.get('Principled BSDF')
    def prop(s,v):put(bs,s,v)
    def bump(height,dist,strength):
        k=node('Bump');put(k,'Height',height);put(k,'Distance',dist);put(k,'Strength',strength)
        prop('Normal',k.outputs['Normal'])
    color=rgb(a[:3]);rough=float(a[3]);metal=float(a[7])
    flags=int(a[12]); slot=coffee.get(mid,'')
    pos=node('TexCoord').outputs['Object']
    if mid in (8,41,11,64,89):
        card=coats[mid]
        pair=next((it['maps'] for it in book['materials'] if mid in it['materials']),None)
        if not pair:pair=['finish-2048-0-5.avif',None]
        col=tex(pair[0],'sRGB')
        if card[15]>.5:col=node('RGBToBW',col).outputs[0]
        dye=mix('MULTIPLY',1.,col,rgb(card[4:7]))
        color=col if card[14]>.5 else mix('MIX',float(card[7]),rgb(card[8:11]),dye)
        if pair[1]:
            det=tex(pair[1],'Non-Color')
            channels=node('SeparateColor',det)
            rough=op('ADD',op('MULTIPLY',channels.outputs[2],float(card[12])),float(card[13]))
            normal=node('NormalMap');put(normal,'Strength',float(card[3]))
            # Two-channel encoded tangent normal. Supply an almost flat positive Z.
            xy=node('CombineColor'); put(xy,0,channels.outputs[0]);put(xy,1,channels.outputs[1]);put(xy,2,1.)
            put(normal,'Color',xy.outputs[0])
            prop('Normal',normal.outputs['Normal'])
    if slot in ('brushed','gunmetal','nickel'):
        grain=noise(vecmul(pos,(33.,37.,2905.)),1.,2)
        fine=noise(vecmul(pos,(321.,195.,6570.)),1.,1)
        g=mix('MIX',.37,grain,fine)
        gain=.011 if slot=='nickel' else .076
        rough=op('ADD',rough-gain*.5,op('MULTIPLY',gain,g))
        color=mix('MULTIPLY',.04,color,g)
        prop('Anisotropic',.10 if slot=='nickel' else .24)
        bump(g,.000006,.14 if slot!='nickel' else .045)
    if slot=='walnut':
        # Run the grain along the axis of the wooden handle.
        uv=node('TexCoord').outputs['UV']
        a1=noise(vecmul(uv,(72.,2.,1.)),1.,4,.32)
        a2=noise(vecmul(uv,(374.,19.,1.)),1.,2,.44)
        color=mix('MULTIPLY',.42,tint(a1,[.052,.012,.003],[.339,.131,.041]),a2)
        rough=op('ADD',.245,op('MULTIPLY',.155,a1))
        prop('Coat Weight',.22);prop('Coat Roughness',.287);bump(a2,.000027,.077)
    if slot=='crema':
        swirl=noise(vecmul(pos,(1.,1.,.42)),58.,4,.61)
        froth=noise(pos,935.,2)
        ramp=node('ValToRGB',swirl)
        for s,c in zip(ramp.color_ramp.elements,[[.068,.014,.0015],[.57,.265,.058]]):s.color=rgb(c)
        ramp.color_ramp.elements[0].position=.26;ramp.color_ramp.elements[-1].position=.74
        color=mix('MULTIPLY',.135,ramp.outputs[0],froth);bump(froth,.000031,.13)
        prop('Coat Weight',.39);prop('Coat Roughness',.142)
    if slot in ('ink','red','teal','dial'):
        prop('Coat Weight',.96);prop('Coat Roughness',.085)
    if slot=='china' or mid in (25,64):
        prop('Coat Weight',.27);prop('Coat Roughness',.135)
    if mid==5: rough=.495
    if flags&1:
        prop('Transmission Weight',1.);prop('IOR',1.475)
        color=(.978,.963,.938,1.)
        rough=.065 if mid==76 else .038
    if flags&128:
        color=(.92,.92,.92,1.);rough=.02;metal=1.
    if flags&32:
        prop('Sheen Weight',.33);prop('Sheen Roughness',.65)
    if np.any(a[4:7]):
        prop('Emission Color', rgb(a[4:7]))
        prop('Emission Strength',1.)
    prop('Metallic',metal);prop('Base Color',color);prop('Roughness',rough)
    return m

def normals(n):
    xy=n.astype('f4')/32767.
    z=1.-np.abs(xy).sum(axis=1)
    xyz=np.column_stack((xy-np.where(xy>=0,1,-1)*np.maximum(0,-z)[:,None],z))
    return np.require(xyz/np.linalg.norm(xyz,axis=1)[:,None],dtype='f4',requirements=['C'])
lo=np.array([4.12,-5.96,-.074]);hi=np.array([8.041,.16,2.77])
collections={}
for code in ['Original room','Machined fittings','Brewer','Sources']:
    c=bpy.data.collections.new(code);scene.collection.children.link(c);collections[code]=c
def fmt(msg):print('STAGE',round(time.monotonic()-start,2),msg,flush=True)
facesTotal=0
def addmesh(label,pts,ns,uv,faces,ids,category,locations=None):
    global facesTotal
    if not len(faces):return
    # Retain the split normals of the game geometry and drop unused vertices.
    verts,inv=np.unique(faces.ravel(),return_inverse=True)
    vertices=np.require(pts[verts],dtype='f4',requirements=['C'])
    normals=np.require(ns[verts],dtype='f4',requirements=['C'])
    indices=np.require(inv.ravel(),dtype='i4',requirements=['C'])
    tc=np.require(uv[faces.ravel()],dtype='f4',requirements=['C'])
    tc[:,1]=1-tc[:,1]
    used,slots=np.unique(ids[faces[:,0]],return_inverse=True)
    mesh=bpy.data.meshes.new(label)
    mesh.vertices.add(len(vertices));mesh.loops.add(len(indices));mesh.polygons.add(len(faces))
    mesh.vertices.foreach_set('co',vertices.ravel())
    mesh.loops.foreach_set('vertex_index',indices)
    mesh.polygons.foreach_set('loop_start',np.arange(0,len(indices),3,dtype='i4'))
    for mid in used:mesh.materials.append(material(mid))
    mesh.polygons.foreach_set('material_index',np.asarray(slots,dtype='i4').ravel())
    mesh.polygons.foreach_set('use_smooth',np.ones(len(faces),dtype=bool))
    mesh.update(calc_edges=True)
    layer=mesh.uv_layers.new(name='UVMap',do_init=False)
    layer.uv.foreach_set('vector',tc.ravel())
    mesh.normals_split_custom_set_from_vertices(normals)
    for p in locations or [(0,0,0)]:
        ob=bpy.data.objects.new(label,mesh)
        collections[category].objects.link(ob);ob.location=p[:3]
        facesTotal+=len(faces)
def room():
    for i,d in enumerate(meshlist):
        if np.any(np.array(d['min'])>hi) or np.any(np.array(d['max'])<lo):continue
        raw=gzip.decompress((assets/(d['file']+'-pack.bin')).read_bytes())
        n=d['n']
        xyzw=np.frombuffer(raw,dtype='<i2',count=n*4).reshape(-1,4)
        pts=xyzw[:,:3]*d['scale']+np.array(d['center'])
        uv=np.frombuffer(raw,'<f4',n*2,12*n).reshape(-1,2)
        nn=normals(np.frombuffer(raw,'<i2',n*2,8*n).reshape(-1,2))
        tri=np.frombuffer(raw,'<u4',d['i'],len(raw)-d['i']*4).reshape(-1,3)
        keep=np.all((pts>lo)&(pts<hi),axis=1)[tri].any(1)
        ranges=cfg['ranges'].get(d['file'],[])
        for a,b in zip(ranges[::2],ranges[1::2]): keep[a//3:b//3]=False
        if d['clear']:
            for y in [-3.625,-3.757]:
                center=np.array([7.554,y,.977])
                jar=(xyzw[:,3]==76)&np.all(np.abs(pts-center)<[.058,.058,.099],axis=1)
                if not jar.any():continue
                change=np.clip((pts[jar,2]-.889)/.043,0,1)
                pts[jar,2]-=.00306*(1.-change*change*(3.-2.*change))
                # In the web unfrosted glass gets this return analytically.
                # Use a real reversed interior here, preserving the lid.
                inner=pts.copy()
                inner[jar,:2]=center[:2]+(pts[jar,:2]-center[:2])*(.0534/.056)
                inner[jar,2]=.891+(pts[jar,2]-.88094)*(.175/.18906)
                faces=tri[keep&jar[tri[:,0]]][:,::-1]
                addmesh('Canister inner wall',inner,-nn,uv,faces,xyzw[:,3],'Original room')
        if name=='probe':
            cup=xyzw[tri[:,0],3]==64
            if cup.any():keep[cup&np.all(np.abs(pts[tri[:,0]]-[7.467,-3.120,.981])<.065,axis=1)]=False
        addmesh(d['g']+'_%03d'%i,pts,nn,uv,tri[keep],xyzw[:,3],'Original room')
    fmt(('room faces',facesTotal))
def pieces():
    for item in cfg['list']:
        raw=(D/(item['file']+'.v')).read_bytes()
        stride=np.frombuffer(raw,'<i2').reshape(-1,24)
        nn=normals(stride[:,4:6])
        uv=np.frombuffer(raw,'<f4').reshape(-1,12)[:,3:5]
        xyz=stride[:,:3]*item['locations'][0][-1]
        ids=(stride[:,3].astype('<u2')>>8)+78
        tri=np.fromfile(D/(item['file']+'.i'),'<u4').reshape(-1,3)
        addmesh(item['file'],xyz,nn,uv,tri,ids,'Brewer' if item['part']=='coffee' else 'Machined fittings',item['locations'])
    fmt(('scene faces',facesTotal))
def point_at(ob,direction):
    ob.rotation_euler=Vector(direction).to_track_quat('-Z','Y').to_euler()
def camera():
    cam=bpy.data.cameras.new('Interactive viewpoint')
    eye=np.asarray(cfg['eye'])*[1,-1,1]
    direction=(np.asarray(cfg['target'])-cfg['authored'])*[1,-1,1]
    cam.sensor_fit='HORIZONTAL';cam.sensor_width=36
    cam.lens=36*np.linalg.norm(direction[:2])/cfg['height']/(cfg['viewport'][0]/cfg['viewport'][1])
    cam.clip_start=.026;cam.clip_end=70;cam.dof.use_dof=False
    ob=bpy.data.objects.new('Coffee inspection',cam)
    collections['Sources'].objects.link(ob);scene.camera=ob;ob.location=eye;point_at(ob,direction)
    fmt(('camera',list(ob.location),cam.lens))

def light(name,at,target,power,color,width,height,shape='RECTANGLE',kind='AREA'):
    l=bpy.data.lights.new(name,kind)
    l.energy=power;l.color=color
    if kind=='AREA':
        l.shape=shape;l.size=width
        if l.shape=='RECTANGLE':l.size_y=height
    elif kind=='POINT':
        l.shadow_soft_size=width
    ob=bpy.data.objects.new(name,l);collections['Sources'].objects.link(ob)
    ob.location=at;point_at(ob,np.array(target)-at)
    return ob
def lighting():
    world=scene.world=bpy.data.worlds.new('Cloudy evening')
    world.use_nodes=True
    world.node_tree.nodes.get('Background').inputs['Color'].default_value=(.208,.255,.333,1.)
    world.node_tree.nodes.get('Background').inputs['Strength'].default_value=.37
    # Downward-facing source, long axis parallel to the shelf (world Y).
    # The underside of the opal profile is at 1.5065 m. Keep the emitter
    # just outside it, from -4.392 to -2.648. Power and colour use lamps.bin.
    light('Joinery LED',(7.49,-3.52,1.5058),(7.49,-3.52,.881),6.56,(1,.7230551,.43415365),.023,1.744)
    light('Table down',(5.795,-3.473,1.704),(5.795,-3.473,.74),12.6,(1,.708,.412),.245,.22,'DISK')
    light('Table uplight',(5.795,-3.473,1.919),(5.795,-3.473,2.58),4.33,(1,.730,.418),.18,.18,'DISK')
    for x in [6.035,7.066]:
        light('Hall light',(x,-1.814,2.376),(x,-1.814,.8),8.9,(1,.88,.687),.12,.12,'DISK')
    # Reconstruct radiance entering from parts of the floor plan not loaded here.
    light('Blue hour', (5.75,-.12,1.36),(6.5,-3.27,1.32),63.,(.68,.805,1.),1.83,1.52)
    light('Living opening',(5.97,-5.94,1.43),(7.,-3.0,1.25),40.,(.76,.84,1.),2.74,2.25)
    light('Hallway bounce',(4.18,-3.98,1.18),(7.5,-3.14,1.19),26.,(1.,.795,.639),1.54,2.1)
def setup():
    scene.render.engine='CYCLES'
    addon=bpy.context.preferences.addons['cycles'].preferences
    try:
        addon.compute_device_type='OPTIX';addon.refresh_devices()
        for device in addon.devices:device.use=device.type=='OPTIX'
        scene.cycles.device='GPU' if any(d.use for d in addon.devices) else 'CPU'
        fmt(('devices',[(d.name,d.type) for d in addon.devices if d.use]))
    except Exception as exc:print('CPU render',exc);scene.cycles.device='CPU'
    scene.render.resolution_x=width;scene.render.resolution_y=round(width*cfg['frame'][1]/cfg['frame'][0])
    scene.render.resolution_percentage=100
    scene.render.image_settings.file_format='PNG';scene.render.image_settings.color_mode='RGB'
    scene.render.image_settings.color_depth='16' if width>=3000 else '8'
    scene.render.image_settings.compression=28
    scene.render.film_transparent=False
    scene.cycles.samples=ns;scene.cycles.use_denoising=True;scene.cycles.denoiser='OPENIMAGEDENOISE'
    scene.cycles.denoising_input_passes='RGB_ALBEDO_NORMAL'
    scene.cycles.use_adaptive_sampling=True
    scene.cycles.adaptive_threshold=.0045 if width>2000 else .018
    scene.cycles.adaptive_min_samples=min(42,ns//2)
    scene.cycles.max_bounces=12;scene.cycles.diffuse_bounces=5;scene.cycles.glossy_bounces=7
    scene.cycles.transmission_bounces=9;scene.cycles.transparent_max_bounces=12
    if width>2048 and hasattr(scene.cycles,'use_auto_tile'):
        scene.cycles.use_auto_tile=True
        scene.cycles.tile_size=1024
    scene.cycles.blur_glossy=.37
    scene.cycles.sample_clamp_indirect=6.
    scene.cycles.caustics_reflective=False;scene.cycles.caustics_refractive=False
    scene.view_settings.view_transform='AgX'
    scene.view_settings.look='AgX - Medium High Contrast'
    scene.view_settings.exposure=exposure
    scene.render.filepath=str(D/(name+'.png'))
    scene.render.use_stamp=False
setup();camera();room();pieces();lighting()
if args.save and name!='probe':
    for im in images.values():im.pack()
    # Headless renders need no desktop thumbnail in a user profile.
    if hasattr(bpy.context.preferences.filepaths,'file_preview_type'):
        bpy.context.preferences.filepaths.file_preview_type='NONE'
    bpy.ops.wm.save_as_mainfile(filepath=str(D/'coffee-reference.blend'),compress=True,relative_remap=True)
if name=='probe':
    sys.path.insert(0,str(SOURCE))
    sys.dont_write_bytecode=True
    from probe import bake
    bake(scene,D,fmt)
else:
    fmt(('render',scene.render.filepath))
    bpy.ops.render.render(write_still=True)
fmt(('done',name))
