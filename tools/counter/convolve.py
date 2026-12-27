"""GGX prefilter, with independent sky and local emitter irradiance.
Consumes scene-linear Cycles measurements, writes shared-exponent RGB pairs.
"""
from pathlib import Path
import math,struct,gzip
import numpy as np
from scipy.ndimage import gaussian_filter, median_filter
D=Path(__file__).resolve().parents[2]/'.local'/'cycles'
field=np.load(D/'bands.npy')
n=field.shape[1]
assert field.shape==(6,n,n,2,3)
# Clip sub-pixel light filaments, preserving the colour of the light. Keep
# the softer emitter contribution and use the geometric light for hot glints.
energy=np.maximum(field.max(-1,keepdims=True),.00001)
cap=1.75+.87*np.log1p(np.maximum(energy-1.75,0))
field=np.maximum(field,0)*np.minimum(1.,cap/energy)
field=field.reshape(-1,6)
f=np.vstack((np.eye(3),-np.eye(3)))[[0,3,1,4,2,5]].astype('f4')
up=np.concatenate([np.repeat([[0.,0.,1.]],4,0),np.repeat([[0.,1.,0.]],2,0)]).astype('f4')
u=np.cross(f,up)
def surf(d):
    ab=np.abs(d)
    axis=np.argmax(ab,axis=-1)
    side=np.take_along_axis(d,axis[...,None],axis=-1)[...,0]
    face=axis*2+np.int32(side<0)
    step=(n*.5)/np.abs(side)
    x=((n-1)*.5+np.einsum('...i,...i->...',d,u[face])*step).clip(0,n-1.0001)
    y=((n-1)*.5+np.einsum('...i,...i->...',d,up[face])*step).clip(0,n-1.0001)
    j=np.int32(x);k=np.int32(y)
    index=face*n*n+k*n+j
    dx=(x-j.astype('f4'))[...,None];dy=(y-k.astype('f4'))[...,None]
    return (field[index]*(1.-dx)+field[index+1]*dx)*(1.-dy)+(field[index+n]*(1.-dx)+field[index+n+1]*dx)*dy
def prefilter(size,r,taps):
    grid=(np.arange(size,dtype='f4')+.5)/size*2-1
    nrm=(f[:,None,None,:]+u[:,None,None,:]*grid[None,None,:,None]+up[:,None,None,:]*grid[None,:,None,None]).reshape(-1,3)
    nrm/=np.linalg.norm(nrm,axis=-1,keepdims=True)
    if r==0:return field.copy()
    sample=(np.arange(taps,dtype='f4')+.5)/taps
    phi=2.*math.pi*(np.arange(taps)*.61803398874989485%1.).astype('f4')
    if r<0:
        mu=np.sqrt(1.-sample);w=mu*0.+1
    else:
        mu=2.*(1.-sample)/(1.+(r**4-1.)*sample)-1.
        w=np.maximum(0.,mu)
    w=w/w.sum()
    tangent=np.sqrt(1.-mu*mu)
    samples=np.stack([tangent*np.cos(phi),tangent*np.sin(phi),mu],axis=-1).astype('f4')
    values=[]
    for start in range(0,len(nrm),max(64,150000//taps)):
        c=nrm[start:start+max(64,150000//taps)]
        a=np.cross(c,np.array([.149,.613,.72],dtype='f4'))
        a=a/np.linalg.norm(a,axis=-1,keepdims=True)
        b=np.cross(c,a)
        light=samples@np.stack((a,b,c),axis=1)
        accum=np.einsum('ijk,j->ik',surf(light),w)
        values.append(accum)
    return np.concatenate(values)
slices=[]
for level in [(160,0,1),(80,.171,120),(48,.292,384),(32,.435,768),(16,-1,1152)]:
 a=prefilter(*level)
 print(level,a.shape,a.mean(0),flush=True)
 slices.append(a)
# The two perpendicular sheets share the same Y coordinates. No mixing
# through the join or across an occlusion edge as the sampler moves.
planes=np.load(D/'receivers.npy')
assert planes.shape==(400,640,2,3)
for panel in (planes[:152],planes[160:]):
    level=panel.mean(axis=-1,keepdims=True)
    middle=median_filter(level,size=(3,3,1,1))
    panel*=np.minimum(1.,(middle*1.8+.023)/np.maximum(.00001,level))
    # Small-scale variance of the lamp estimate should not become a
    # permanent part of the marble. Use the gradients of a robust pilot
    # to retain the contact at the feet, out of the broad diffuse lobes.
    pilot=gaussian_filter(middle,(1.1,1.1,0,0))
    gx,gy=np.gradient(pilot,axis=(0,1))
    gradient=np.hypot(gx,gy)/(.042+pilot)
    edge=np.clip((gradient-.029)/.104,0,1)
    edge=gaussian_filter(edge*edge*(3.-2.*edge),(.82,.82,0,0))
    tight=gaussian_filter(panel,(1.0,1.0,0,0))
    broad=gaussian_filter(panel,(4.75,4.75,0,0))
    panel[:]=tight*edge+broad*(1.-edge)
    panel[:]=np.clip(panel,0.,3.85)
pixels=np.concatenate([np.concatenate(slices).reshape(-1,2,3),planes.reshape(-1,2,3)])
exponent=np.ceil(np.log2(np.maximum(np.max(pixels,axis=-1,keepdims=True),2**-23)))
words=np.concatenate([np.rint(pixels*np.exp2(-exponent)*255),exponent+32],axis=-1)
payload=b'HDR3'+struct.pack('<I',len(pixels))+words.astype('u1').tobytes()
out=D/'counter-v1.bin'
out.write_bytes(gzip.compress(payload,compresslevel=9,mtime=0))
print(out.stat().st_size,'bytes',len(pixels),'pairs')
