"""Separate lighting from clear apertures and switched fixtures into HDR directional fields.
All distances are metres. This stores incoming light, never camera pixels from the walkthrough.
"""
from mathutils import Vector,Matrix
import bpy, numpy as np, math
def bake(scene,D,fmt):
    size=160
    scene.render.resolution_x=size;scene.render.resolution_y=size
    scene.render.use_persistent_data=True
    scene.cycles.samples=88
    scene.cycles.adaptive_threshold=.007
    scene.cycles.adaptive_min_samples=28
    camera=scene.camera
    camera.location=(7.335,-3.17,1.142)
    camera.data.lens=18.;camera.data.clip_start=.004
    camera.rotation_mode='QUATERNION'
    cols=bpy.data.collections
    for obj in cols['Brewer'].objects:obj.hide_render=True
    bg=scene.world.node_tree.nodes.get('Background')
    fixtures=[ob for ob in cols['Sources'].objects if ob.type=='LIGHT']
    emis=[]
    for m in bpy.data.materials:
        if m.use_nodes:
            bs=m.node_tree.nodes.get('Principled BSDF')
            if bs:
                socket=bs.inputs['Emission Strength']
                if socket.default_value>0:emis.append((socket,socket.default_value))
    # Camera visibility for the emitting *area* of each source. These quads
    # carry no shadow, diffuse or indirect energy. Those lobes use actual lights.
    physical=[]
    for ob in fixtures:
        l=ob.data
        w=l.size;h=l.size_y if l.shape=='RECTANGLE' else w
        if l.shape=='DISK':
            angles=np.linspace(0,math.tau,48,endpoint=False)
            pts=[(math.cos(t)*w/2,math.sin(t)*h/2,0.) for t in angles]
            area=w*h*math.pi/4
        else:
            pts=[(-w/2,-h/2,0.),(w/2,-h/2,0.),(w/2,h/2,0.),(-w/2,h/2,0.)]
            area=w*h
        me=bpy.data.meshes.new('Emitter')
        me.from_pydata(pts,[],[list(range(len(pts)))])
        plate=bpy.data.objects.new('Sources to probe',me)
        cols['Sources'].objects.link(plate)
        plate.location=ob.location;plate.rotation_euler=ob.rotation_euler
        for key in ('visible_diffuse','visible_glossy','visible_transmission','visible_volume_scatter','visible_shadow'):
            setattr(plate,key,False)
        m=bpy.data.materials.new('Captured area');m.use_nodes=True
        bs=m.node_tree.nodes.get('Principled BSDF')
        bs.inputs['Base Color'].default_value=(0.,0.,0.,1.)
        bs.inputs['Specular IOR Level'].default_value=0
        bs.inputs['Emission Color'].default_value=(*l.color,1.)
        bs.inputs['Emission Strength'].default_value=l.energy/(area*math.pi)
        me.materials.append(m)
        physical.append((ob,plate))
    # Blender image datablocks expose RGB rows from the bottom up.
    frames=np.zeros((6,size,size,2,3),dtype='<f4')
    scene.render.image_settings.file_format='OPEN_EXR'
    scene.render.image_settings.color_depth='32'
    scene.render.image_settings.color_mode='RGB'
    scene.render.image_settings.exr_codec='ZIP'
    for light in [0,1]:
        for lamp,source in physical:
            sun=lamp.name.startswith(('Blue hour','Living opening'))
            lamp.hide_render=source.hide_render=(sun==bool(light))
        for x,intensity in emis:x.default_value=intensity*light
        bg.inputs['Strength'].default_value=.37*(1-light)
        for face in range(6):
            f=Vector((0.,0.,0.));f[face//2]=1. if face%2==0 else -1.
            ey=Vector((0,0,1) if face<4 else (0,1,0))
            ex=f.cross(ey)
            camera.rotation_quaternion=Matrix((ex,ey,-f)).transposed().to_quaternion()
            scene.render.filepath=str(D/'incident.exr')
            bpy.ops.render.render(write_still=True)
            im=bpy.data.images.load(scene.render.filepath,check_existing=False)
            values=np.empty(4*size*size,dtype='f4')
            im.pixels.foreach_get(values)
            bpy.data.images.remove(im)
            measured=values.reshape((size,size,4))[:,:,:3]
            frames[face,:,:,light,:]=measured
            fmt(('captured',('day','lamps')[light],face,measured.mean((0,1)).round(3),measured.max()))
    if not np.isfinite(frames).all() or frames.min() < -1:raise ValueError('Unexpected incident HDR data')
    np.save(D/'bands.npy',frames)
