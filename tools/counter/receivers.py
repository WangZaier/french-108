"""Irradiance receivers for the dining alcove, measured in world metres.
Run from the saved reference blend. The sheet is transient and camera-invisible.
"""
from pathlib import Path
import bpy
import numpy as np
import warnings
warnings.filterwarnings("ignore", category=DeprecationWarning)

# U increases along -Y. V runs from the front edge to the wall on
# the worktop, and from bottom to top on the vertical backsplash.
W,H=640,400
D=Path(__file__).resolve().parents[2]/'.local'/'cycles'
scene=bpy.context.scene
if 'Brewer' not in bpy.data.collections or scene.camera.name!='Coffee inspection':
    raise RuntimeError("Run from the exported coffee reference only")
scene.render.engine='CYCLES'
prefs=bpy.context.preferences.addons['cycles'].preferences
try:
    prefs.compute_device_type='OPTIX'
    prefs.refresh_devices()
    for device in prefs.devices:device.use=device.type=='OPTIX'
    scene.cycles.device='GPU' if any(d.use for d in prefs.devices) else 'CPU'
except Exception:
    scene.cycles.device='CPU'
scene.cycles.samples=176
scene.cycles.use_adaptive_sampling=True
scene.cycles.adaptive_threshold=.009
scene.cycles.adaptive_min_samples=48
scene.cycles.use_denoising=True
scene.cycles.max_bounces=8
scene.cycles.diffuse_bounces=4
scene.cycles.glossy_bounces=4
scene.render.use_persistent_data=True
scene.render.use_simplify=True
if hasattr(scene.cycles,'texture_limit_render'):scene.cycles.texture_limit_render='2048'
scene.render.bake.target='IMAGE_TEXTURES'
scene.render.bake.margin=2
scene.render.bake.use_clear=True
scene.render.bake.use_selected_to_active=False
src=[(7.359,-2.615,.88116),(7.359,-4.425,.88116),(7.78,-4.425,.88116),(7.78,-2.615,.88116),
     (7.73378,-2.615,.881),(7.73378,-4.425,.881),(7.73378,-4.425,1.541),(7.73378,-2.615,1.541)]
mesh=bpy.data.meshes.new('Receiver')
mesh.from_pydata(src,[],[(0,1,2,3),(4,5,6,7)])
mesh.update()
uv=mesh.uv_layers.new(name='Planar irradiance')
for loop,(x,y) in zip(uv.data,[(0,0),(640,0),(640,152),(0,152),(0,160),(640,160),(640,400),(0,400)]):
    loop.uv=(x/W,y/H)
ob=bpy.data.objects.new('Transfer',mesh)
scene.collection.objects.link(ob)
ob.visible_diffuse=False;ob.visible_glossy=False
ob.visible_shadow=False;ob.visible_transmission=False
bpy.ops.object.select_all(action='DESELECT')
ob.select_set(True)
bpy.context.view_layer.objects.active=ob
mat=bpy.data.materials.new('White receiver');mat.use_nodes=True
mesh.materials.append(mat)
mat.node_tree.nodes.clear()
bs=mat.node_tree.nodes.new('ShaderNodeBsdfDiffuse')
bs.inputs['Color'].default_value=(1.,1.,1.,1.)
out=mat.node_tree.nodes.new('ShaderNodeOutputMaterial')
mat.node_tree.links.new(bs.outputs['BSDF'],out.inputs['Surface'])
image=bpy.data.images.new('Room irradiance',width=W,height=H,alpha=False,float_buffer=True)
image.colorspace_settings.name='Non-Color'
target=mat.node_tree.nodes.new('ShaderNodeTexImage')
target.image=image
mat.node_tree.nodes.active=target
lamps=[x for x in scene.objects if x.type=='LIGHT']
bg=scene.world.node_tree.nodes.get('Background')
emit=[]
for material in bpy.data.materials:
    if not material.use_nodes:continue
    for shader in material.node_tree.nodes:
        if shader.type=='BSDF_PRINCIPLED' and shader.inputs['Emission Strength'].default_value>0:
            strength=shader.inputs['Emission Strength']
            emit.append((strength,strength.default_value))
data=np.zeros((H,W,2,3),dtype='<f4')
for layer in (0,1):
    bg.inputs['Strength'].default_value=.37*(1-layer)
    for socket,value in emit:socket.default_value=value*layer
    for lamp in lamps:
        day=lamp.name.startswith(('Living opening','Blue hour'))
        lamp.hide_render=day==bool(layer)
    bpy.context.view_layer.update()
    print('RECEIVER',layer,'device',scene.cycles.device,'visible',[o.name for o in lamps if not o.hide_render],flush=True)
    result=bpy.ops.object.bake(type='DIFFUSE',pass_filter={'DIRECT','INDIRECT'},margin=2,use_clear=True)
    if 'FINISHED' not in result:raise RuntimeError(str(result))
    flat=np.empty(W*H*4,dtype='f4')
    image.pixels.foreach_get(flat)
    field=flat.reshape(H,W,4)[:,:,:3]
    print('worktop',field[:152].mean((0,1)), 'wall',field[160:].mean((0,1)), 'max',field.max(), flush=True)
    if not np.isfinite(field).all() or field[:152].mean()<.0002 or field[160:].mean()<.0002:
        raise ValueError("Empty transfer")
    data[:,:,layer,:]=field
np.save(D/'receivers.npy',data)
