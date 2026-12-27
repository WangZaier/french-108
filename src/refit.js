import {motionShader} from './dynamics.js'
import {frameBlock} from './daylight.js'

// Refit the *actual* triangle acceleration structure after each cloth step.
// The 48-byte rest record lives separately from the mutable BVH, so returning
// to equilibrium cannot accumulate quantisation drift.
const refitCode=frameBlock+motionShader+`
struct SewnTriangle {
 position:vec4u,
 attributes:vec4u,
 axisAndIndex:vec4u
}
@group(0) @binding(1) var<storage,read_write> first:array<vec4u>;
@group(0) @binding(2) var<storage,read_write> second:array<vec4u>;
@group(0) @binding(3) var<storage,read_write> normalField:array<vec4u>;
@group(0) @binding(4) var<storage,read> saved:array<SewnTriangle>;
@group(0) @binding(5) var<storage,read_write> tree:array<vec4u>;
@group(0) @binding(6) var<storage,read> jobs:array<u32>;
@group(0) @binding(7) var<uniform> rangeInfo:vec2u;
const scale=vec3f(65535.)/vec3f(12.25,13.5,3.25);
fn fetch(i:u32)->vec4u{
  if(i<f.limits.y){return first[i];}
  return second[i-f.limits.y];
}
fn storeRecord(i:u32,v:vec4u){
  if(i<f.limits.y){first[i]=v;}
  else{second[i-f.limits.y]=v;}
}
fn unpackPoint(xy:u32,z:u32)->vec3u{
  return vec3u(xy&65535u,xy>>16u,z&65535u);
}
fn rotateNormal(bits:u32,twist:vec4f)->u32{
 let a=unpack2x16snorm(bits);
 let z=1.-abs(a.x)-abs(a.y);
 let xy=a-select(vec2f(-1.),vec2f(1.),a>=vec2f(0.))*max(0.,-z);
 let src=vec3f(xy,z);
 let turn=cross(twist.xyz,src);
 let n=src+turn+cross(twist.xyz,turn)/max(.18,1.+twist.w);
 let u=n.xy/max(.00001,abs(n.x)+abs(n.y)+abs(n.z));
 let below=(1.-abs(u.yx))*select(vec2f(-1.),vec2f(1.),u>=vec2f(0.));
 return pack2x16snorm(select(u,below,n.z<0.));
}
@compute @workgroup_size(128)
fn moveTriangle(@builtin(global_invocation_id) thread:vec3u){
 let i=thread.x;
 if(i>=arrayLength(&saved)){return;}
 let rec=saved[i];
 let index=rec.axisAndIndex.w;
 let start=index*3u;
 var geo=rec.position;
 var attr=fetch(start+1u);
 attr.x=rec.attributes.x;
 var axes=vec4u(rec.axisAndIndex.xyz,normalField[index].w&0x7fffffffu);
 if(f.optical.w>.5){
   var zb=vec3u(geo.w&65535u,geo.w>>16u,attr.x&65535u);
   for(var k=0u;k<3u;k++){
     let v=deformCloth(rec.attributes[k+1u]);
     let delta=v.d.xyz;
     let to=vec3u(clamp(vec3f(unpackPoint(geo[k],zb[k]))+round(scale*delta),vec3f(0.),vec3f(65535.)));
     geo[k]=to.x|(to.y<<16u);zb[k]=to.z;
     axes[k]=rotateNormal(axes[k],v.twist);
     if(dot(delta,delta)>1.e-9||dot(v.twist.xyz,v.twist.xyz)>1.e-7){axes.w|=0x80000000u;}
   }
   geo.w=zb.x|(zb.y<<16u);
   attr.x=(attr.x&0xffff0000u)|zb.z;
 }
 storeRecord(start,geo);
 storeRecord(start+1u,attr);
 normalField[index]=axes;
}
@compute @workgroup_size(128)
fn refit(@builtin(global_invocation_id) thread:vec3u){
 if(thread.x>=rangeInfo.y){return;}
 let i=jobs[rangeInfo.x+thread.x];
 let id=tree[i].w;
 var lo=vec3u(65535u);var hi=vec3u(0u);
 let count=id>>24u;
 if(count>0u){
    for(var j=0u;j<count;j++){
       let start=((id&0xffffffu)+j)*3u;
       let p=fetch(start);
       let a=unpackPoint(p.x,p.w);
       let b=unpackPoint(p.y,p.w>>16u);
       let c=unpackPoint(p.z,fetch(start+1u).x);
       lo=min(lo,min(min(a,b),c));hi=max(hi,max(max(a,b),c));
    }
 }else{
    let left=tree[i+1u];
    let right=tree[select(left.w&0xffffffu,i+2u,(left.w>>24u)!=0u)];
    lo=min(left.xyz&vec3u(65535u),right.xyz&vec3u(65535u));
    hi=max(left.xyz>>vec3u(16u),right.xyz>>vec3u(16u));
 }
 tree[i]=vec4u(lo|(hi<<vec3u(16u)),id);
}
`

export async function refitPipelines(g){
  const module=g.createShaderModule({label:'Garment reflection updates',code:refitCode})
  if(module.getCompilationInfo){
    const error=(await module.getCompilationInfo()).messages.filter(m=>m.type==='error')
    if(error.length)throw Error('动态光追 '+error.map(m=>m.lineNum+' '+m.message).join(' / '))
  }
  return Promise.all(['moveTriangle','refit'].map(entryPoint=>g.createComputePipelineAsync({label:entryPoint,layout:'auto',compute:{module,entryPoint}})))
}

export function opticalMotion(g,pipe,raw,meta,cloth,frame,tree,first,second,optical,buffer,group){
  const [count,levels,numNodes,total]=new Uint32Array(raw,0,4)
  const start=16+levels*8,split=start+count*48
  if(total!==meta.triangles||levels<2||levels>64||numNodes>meta.nodes||count>total||raw.byteLength!==split+4*numNodes)throw Error('织物反射数据与模型不符')
  const state=buffer(g,new Uint8Array(raw,start,count*48),GPUBufferUsage.STORAGE,'Rest-state ray mesh')
  const jobs=buffer(g,new Uint8Array(raw,split),GPUBufferUsage.STORAGE,'Dirty leaves and ancestors')
  const [move,refit]=pipe
  const common={0:frame,1:first,2:second}
  const deform=group(g,move,{...common,3:optical,4:state,...cloth.bindings})
  const schedule=[]
  let offset=0
  for(let i=0;i<levels;i++){
     const info=new Uint32Array(raw,16+i*8,2)
     if(info[0]!==offset||!info[1]||offset+info[1]>numNodes)throw Error('动态光追层级不匹配')
     offset+=info[1]
     const range=buffer(g,info,GPUBufferUsage.UNIFORM,'Refit level '+i)
     schedule.push({bind:group(g,refit,{...common,5:tree,6:jobs,7:range}),n:Math.ceil(info[1]/128)})
  }
  if(offset!==numNodes)throw Error('动态光追层级缺失')
  return encoder=>{
     const pass=encoder.beginComputePass({label:'Secondary visibility / drapery'})
     pass.setPipeline(move);pass.setBindGroup(0,deform)
     pass.dispatchWorkgroups(Math.ceil(count/128))
     // One dispatch per dependency level. Every child is complete before its
     // parent reads the bounds. Rigid leaves remain byte-for-byte unchanged.
     pass.setPipeline(refit)
     for(const step of schedule){
        pass.setBindGroup(0,step.bind)
        pass.dispatchWorkgroups(step.n)
     }
     pass.end()
  }
}
