// HTTPS delivery uses AVIF only on the wire. Re-encode decoded tiles in place
// on WebGPU. No 8K RGBA texture array, no CPU readback and no reduced frame.
import {readScene,readAhead} from './load.js'
const compressor=`
@group(0) @binding(0) var src:texture_2d<f32>;
@group(0) @binding(1) var<storage,read_write> blocks:array<u32>;
override heightOnly:bool;
fn fitCodes(a:vec4f,b:vec4f,px:vec4f)->u32{
  let d=b-a;
  return u32(round(clamp(dot(px-a,d)/max(.00000001,dot(d,d)),0.,1.)*15.));
}
fn endpoint(col:vec4f)->vec4u{
  let c=clamp(col,vec4f(0.),vec4f(1.))*255.;
  let u=vec4u(round(c));
  let parity=u&vec4u(1u);
  let p=select(0u,1u,parity.x+parity.y+parity.z+parity.w>=2u||u.w==255u);
  return vec4u(clamp(round((c-f32(p))*.5),vec4f(0.),vec4f(127.)))*2u+vec4u(p);
}
@compute @workgroup_size(8,8)
fn transcode(@builtin(global_invocation_id) gid:vec3u){
 let extent=textureDimensions(src);
 let num=(extent+3u)/4u;
 if(any(gid.xy>=num)){return;}
 let stride=select(4u,2u,heightOnly);
 let pitch=((num.x*stride+63u)/64u)*64u;
 let addr=gid.y*pitch+gid.x*stride;
 var pix:array<vec4f,16>;
 var mean=vec4f(0);var low=vec4f(1);var high=vec4f(0);
 for(var i=0u;i<16u;i++){
    let coord=gid.xy*4u+vec2u(i&3u,i>>2u);
    let p=textureLoad(src,vec2i(coord%extent),0);
    pix[i]=p; mean+=p; low=min(low,p); high=max(high,p);
 }
 // BC4 unsigned endpoint ramp. Its 48 bits of indices span both words.
 if(heightOnly){
    let h=u32(round(high.r*255.));let l=u32(round(low.r*255.));
    var x=h|(l<<8u);var y=0u;
    if(h!=l){
       for(var i=0u;i<16u;i++){
          let z=u32(round(clamp((high.r-pix[i].x)/(high.r-low.r),0.,1.)*7.));
          let bit=select(z+1u,select(0u,1u,z==7u),z==0u||z==7u);
          let a=16u+i*3u;
          if(a<32u){x|=bit<<a;if(a>29u){y|=bit>>(32u-a);}}
          else{y|=bit<<(a-32u);}
       }
    }
    blocks[addr]=x;blocks[addr+1u]=y;return;
 }
 // One RGBA line per 4x4 block, BC7 mode 6. Fit a principal component,
 // refine both endpoints by least squares, then fix the anchor index.
 mean*=.0625;
 var axis=high-low;
 var cov=mat4x4f();
 for(var i=0u;i<16u;i++){
    let a=pix[i]-mean;
    cov+=mat4x4f(a*a.x,a*a.y,a*a.z,a*a.w);
 }
 if(dot(axis,axis)>.000001){
    let dominant=max(max(axis.x,axis.y),max(axis.z,axis.w));
    axis=select(axis*.377,axis,axis==vec4f(dominant));
    for(var n=0;n<3;n++){
       let next=cov*axis;
       let mag=dot(next,next);
       if(mag>1.e-17){axis=next*inverseSqrt(mag);}
    }
    axis=axis*inverseSqrt(max(1.e-15,dot(axis,axis)));
 }
 var x=0.;var y=0.;
 for(var i=0u;i<16u;i++){let z=dot(pix[i]-mean,axis);x=min(x,z);y=max(y,z);}
 var a=mean+axis*x;var b=mean+axis*y;
 var sum=0.;var sum2=0.;var direct=vec4f(0.);
 for(var i=0u;i<16u;i++){
    let t=f32(fitCodes(a,b,pix[i]))/15.;
    sum+=t;sum2+=t*t;direct+=pix[i]*t;
 }
 let variance=sum2-sum*sum/16.;
 if(variance>.00001){
    let line=(direct-mean*sum)/variance;
    a=mean-line*(sum/16.);b=a+line;
 }
 var A=endpoint(a);var B=endpoint(b);
 if(fitCodes(vec4f(A),vec4f(B),pix[0]*255.)>=8u){let temp=A;A=B;B=temp;}
 let p=A>>vec4u(1u);let q=B>>vec4u(1u);
 blocks[addr]=64u|(p.x<<7u)|(q.x<<14u)|(p.y<<21u)|(q.y<<28u);
 blocks[addr+1u]=(q.y>>4u)|(p.z<<3u)|(q.z<<10u)|(p.w<<17u)|(q.w<<24u)|((A.x&1u)<<31u);
 var ids=vec2u(B.x&1u,0u);
 for(var i=0u;i<16u;i++){
    let k=fitCodes(vec4f(A),vec4f(B),pix[i]*255.);
    ids[i>>3u]|=k<<select((i&7u)*4u,1u,i==0u);
 }
 blocks[addr+2u]=ids.x;blocks[addr+3u]=ids.y;
}
`

// Create a single reusable scratch target. The largest array uses 4 MiB
// page reads on disk and one complete surface at a time in the web codec.
export async function onlineTextures(g,signal,create,group,pipes){
 const module=g.createShaderModule({code:compressor,label:'Surface transport / BC7 and BC4'})
 const issues=(await module.getCompilationInfo()).messages.filter(x=>x.type==='error')
 if(issues.length)throw Error('纹理转码 '+issues.map(x=>x.lineNum+' '+x.message).join(' / '))
 const kernel=heightOnly=>g.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'transcode',constants:{heightOnly}}})
 const [color,height]=await Promise.all([kernel(0),kernel(1)])
 let scratch
 function mips(cmd,tex,level,gamma,count){
   const input=tex.createView({dimension:'2d-array',baseMipLevel:level-1,mipLevelCount:1,
      format:gamma?'rgba8unorm-srgb':'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING})
   const dest=tex.createView({dimension:'2d-array',baseMipLevel:level,mipLevelCount:1,usage:GPUTextureUsage.STORAGE_BINDING})
   const pipe=gamma?pipes.mipsRGB:pipes.mipsLinear
   const pass=cmd.beginComputePass()
   pass.setPipeline(pipe);pass.setBindGroup(0,group(g,pipe,[input,dest]))
   pass.dispatchWorkgroups(Math.ceil(Math.max(1,tex.width>>level)/8),Math.ceil(Math.max(1,tex.height>>level)/8),count)
   pass.end()
 }
 const bitmap=async(job)=>{
   const data=await readScene(job.name,signal)
   const decode={premultiplyAlpha:'none',colorSpaceConversion:'none'}
   if(job.resize)Object.assign(decode,{resizeWidth:job.tex.width,resizeHeight:job.tex.height,resizeQuality:'high'})
   return createImageBitmap(new Blob([data],{type:'image/avif'}),decode)
 }
 async function write(job,img){
   const {tex,z=0,x=0,y=0,kind=0}=job,compressed=tex.format.startsWith('bc')
   if(!compressed){
      g.queue.copyExternalImageToTexture({source:img},{texture:tex,origin:[x,y,z]},[img.width,img.height])
      img.close();return
   }
   const w=img.width,h=img.height
   if(w+x>tex.width||h+y>tex.height||(tex.mipLevelCount>1&&(w!==tex.width||h!==tex.height)))throw Error('材质尺寸不匹配 '+job.name)
   const source=g.createTexture({size:[w,h],mipLevelCount:tex.mipLevelCount,format:'rgba8unorm',
      viewFormats:['rgba8unorm-srgb'],usage:GPUTextureUsage.COPY_DST|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.RENDER_ATTACHMENT})
   g.queue.copyExternalImageToTexture({source:img},{texture:source},[w,h]);img.close()
   const bpb=kind===2?8:16
   const pitch=n=>Math.ceil(Math.ceil(n/4)*bpb/256)*256
   const required=pitch(w)*Math.ceil(h/4)
   if(!scratch||scratch.size<required){
      scratch?.destroy()
      scratch=g.createBuffer({size:required,usage:GPUBufferUsage.COPY_SRC|GPUBufferUsage.STORAGE})
   }
   const cmd=g.createCommandEncoder({label:'Filter and encode '+job.name})
   const pipeline=kind===2?height:color
   for(let k=0;k<tex.mipLevelCount;k++){
     if(k)mips(cmd,source,k,kind===0,1)
     const src=source.createView({baseMipLevel:k,mipLevelCount:1,usage:GPUTextureUsage.TEXTURE_BINDING})
     const pass=cmd.beginComputePass()
     pass.setPipeline(pipeline);pass.setBindGroup(0,group(g,pipeline,[src,scratch]))
     const width=(w>>k),rows=(h>>k)
     pass.dispatchWorkgroups(Math.ceil(width/32),Math.ceil(rows/32))
     pass.end()
     cmd.copyBufferToTexture({buffer:scratch,bytesPerRow:pitch(width)},{texture:tex,mipLevel:k,origin:[x,y,z]},
       [(width+3)&~3,(rows+3)&~3,1])
   }
   g.queue.submit([cmd.finish()]);source.destroy()
   await g.queue.onSubmittedWorkDone()
 }
 async function convert(jobs,report){
   // Keep compressed bytes in flight. Limit decoded RGBA staging to two
   // adjacent images so AVIF does not expand into an entire CPU atlas.
   let next=0,ready=0,start=2
   const worker=async()=>{
      while(next<jobs.length&&!signal.aborted){
         const job=jobs[next++]
         while(start<jobs.length&&start<next+5)readAhead(jobs[start++].name,signal)
         const image=await bitmap(job)
         await write(job,image)
         report(++ready/jobs.length)
      }
   }
   await Promise.all([worker(),worker()])
   scratch?.destroy();scratch=null
 }
 function make(n,kind,count){
   const format=kind===2?'bc4-r-unorm':kind?'bc7-rgba-unorm':'bc7-rgba-unorm-srgb'
   if(!count)return g.createTexture({size:[1,1,1],format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING})
   return g.createTexture({size:[n,n,count],format,mipLevelCount:Math.floor(Math.log2(n))-1,usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST})
 }
 return {
   async sky(large,report){
     const w=large?16384:4096
     const tex=g.createTexture({size:[w,w/2],format:large?'bc7-rgba-unorm':'rgba8unorm',
       usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST|(large?0:GPUTextureUsage.RENDER_ATTACHMENT)})
     const jobs=large?Array.from({length:4},(_,i)=>({name:'view-'+i+'.avif',tex,x:8192*(i%2),y:4096*(i>>1),kind:1})):[{name:'view-small.avif',tex}]
     await convert(jobs,report);return tex
   },
   async library(manifest,report,enable,ultra){
     const views={},jobs=[],book=await readScene('delivery.json',signal)
     const raw=enable?await readScene('coats.bin',signal):new ArrayBuffer(manifest.materials*64)
     const recipes=new Float32Array(raw)
     const bind=(binding,n,kind,depth)=>{
        const tex=make(n,kind,depth)
        views[binding]=tex.createView({dimension:'2d-array'});return tex
     }
     const fine=[12,13,16,17,18,19]
     for(const [i,m] of book.secondary.entries()){
        if(i===5&&ultra)continue
        const layers=[]
        if(enable)for(const [old,name] of m.maps.entries()){
           if(name===null&&ultra)continue
           const index=layers.length
           const source=name||book.materials.find(r=>r.base[m.kind]===old).maps[m.kind]
           layers.push({name:source,z:index,kind:m.kind,resize:!name})
           if(ultra&&m.size===4096&&old!==index){
              for(let j=0;j<manifest.materials;++j)if(recipes[16*j]===m.size&&recipes[16*j+1+m.kind]===old)recipes[16*j+1+m.kind]=index
           }
        }
        const tex=bind(fine[i],m.size,m.kind,layers.length)
        for(const layer of layers)jobs.push({...layer,tex})
     }
     for(const [size,slot] of [[8192,28],[8000,8]]){
        if(!ultra&&slot===8)continue
        const list=ultra?book.materials.filter(e=>e.size===size):[]
        for(const kind of [0,1]){
           const tex=bind(slot+kind,size,kind,list.length)
           for(const [z,def] of list.entries()){
             jobs.push({tex,name:def.maps[kind],kind,z})
             for(const id of def.materials){recipes[id*16]=size;recipes[id*16+1+kind]=z}
           }
        }
     }
     if(ultra){
       const tex=bind(19,8000,2,book.materials.length)
       for(const [z,mat] of book.materials.entries()){
           jobs.push({name:mat.maps[2],kind:2,z,tex})
           for(const id of mat.materials)recipes[id*16+14]=-1-z
       }
     }
     views[20]=create(g,recipes,GPUBufferUsage.STORAGE,'Surface recipes')
     await convert(jobs,report)
     return views
   }
 }
}
