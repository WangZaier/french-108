import {readScene} from './load.js'
// Use independent 8192 and 8000 grids. For the former, existing native
// 4K mips go directly into levels 1..11. The two near-8K fabrics have
// their own conserved-energy chain (8000, 4000, 2000, 1000, 500, ...).
export async function buildLibrary(g,manifest,signal,progress,buffer,enable,native8){
 const inputs=[12,13,16,17,18,19],views={}
 const [map,raw,high,heights]=await Promise.all([
    enable?readScene('loom.json',signal):null,
    enable?readScene('coats.bin',signal):new Float32Array(manifest.materials*16),
    native8?readScene('ultra.json',signal):[],
    native8?readScene('relief.json',signal):[]
 ])
 if(raw.byteLength!==manifest.materials*64)throw Error('高精度材质表与场景不一致')
 const card=new Float32Array(raw)
 const texture=(size,count,kind)=>{
    if(!count)return g.createTexture({size:[1,1,1],format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING})
    return g.createTexture({label:'BC7 '+size+(kind?' relief':' albedo'),size:[size,size,count],
      format:kind?'bc7-rgba-unorm':'bc7-rgba-unorm-srgb',mipLevelCount:Math.floor(Math.log2(size))-1,
      usage:GPUTextureUsage.COPY_DST|GPUTextureUsage.TEXTURE_BINDING})
 }
 const bind=(slot,tex)=>views[slot]=tex.createView({dimension:'2d-array'})
 const exact=high.filter(s=>s.size===8192),cloth=high.filter(s=>s.size===8000)
 if(native8&&(cloth.length!==2||exact.length!==9||high.length!==11))throw Error('缺少高精度源贴图')
 const large=[texture(8192,exact.length,0),texture(8192,exact.length,1)]
 const fabric=[texture(8000,cloth.length,0),texture(8000,cloth.length,1)]
 // BC7 and standard source maps are mutually exclusive. Reuse their
 // binding slots so even a 16-sampled-texture device fits the main pass.
 if(native8){bind(8,fabric[0]);bind(9,fabric[1])}
 bind(28,large[0]);bind(29,large[1])
 const slots=[new Map(),new Map()]
 const touched=new Set()
 if(native8&&(!high.length||high.length>g.limits.maxTextureArrayLayers))throw Error('缺少 8K 近景材质')
 for(const set of high){
   const j=(set.size===8192?exact:cloth).indexOf(set)
   if(j<0||!set.materials.length||set.parts?.length!==2||set.parts.some(x=>!x.length||(set.size===8192&&x.length!==16)))throw Error('8K 材质分块不完整')
   for(const kind of [0,1]){
      if(slots[kind].has(set.base[kind]))throw Error('材质索引重复')
      slots[kind].set(set.base[kind],set.size===8192?j:-1)
   }
   for(const id of set.materials){
      const a=id*16
      if(touched.has(id)||card[a]!==4096||card[a+1]!==set.base[0]||card[a+2]!==set.base[1])throw Error('源纹理与材质编号不匹配')
      touched.add(id)
      card[a]=set.size;card[a+1]=j;card[a+2]=j
      // A negative tag is reserved for non-gloss-map materials with
      // a measured height field. Zero keeps ordinary material behaviour.
      const relief=heights.findIndex(r=>r.source===set.source)
      if(relief>=0){
         if(card[a+14]!==0)throw Error('高度通道与表面类型冲突')
         card[a+14]=-1-relief
      }
   }
 }
 // Remap the remaining 4K layers (for example framed paintings) densely.
 const remap=slots.map((s,k)=>{
   let next=0
   return Array.from({length:map?.[4+k]?.layers??0},(_,i)=>s.has(i)?-1:next++)
 })
 for(let a=0;a<card.length;a+=16){
   if(card[a]!==4096)continue
   for(const k of [0,1]){
      const index=card[a+k+1]
      if(index<0)continue
      const to=remap[k][index]
      if(!(to>=0))throw Error('材质索引缺失')
      card[a+k+1]=to
   }
 }
 views[20]=buffer(g,card,GPUBufferUsage.STORAGE,'PBR recipes')
 const total=(map?.reduce((n,item)=>n+item.parts.length,0)??0)+high.reduce((n,item)=>n+item.parts[0].length+item.parts[1].length,0)+heights.reduce((n,item)=>n+item.parts.length,0)
 let loaded=0
 async function stream(i){
   const def=map?.[i],slot=inputs[i]
   if(!def?.layers){bind(slot,texture(1,0,0));return}
   const n=def.size,layers=def.layers,levels=Math.log2(n)-1
   if(native8&&n===4096&&def.kind===1&&layers!==slots[1].size)throw Error('法线贴图编号需重新匹配')
   const tex=texture(n,n===4096?layers-slots[def.kind].size:layers,def.kind)
   let pos=0,remaining=new Uint8Array(0),pending=[]
   async function flush(){
      if(pos>=def.parts.length)throw Error('材质层被截断')
      while(pending.length<3&&pos+pending.length<def.parts.length){
        const f=def.parts[pos+pending.length]
        pending.push(readScene(f,signal).then(d=>({d}),e=>({e})))
      }
      const {d,e}=await pending.shift()
      if(e)throw e
      pos++
      progress(++loaded/total)
      return new Uint8Array(d)
   }
   for(let layer=0;layer<layers;layer++){
     const slot8=n===4096?slots[def.kind].get(layer):undefined
     const z=slot8??(n===4096?remap[def.kind][layer]:layer)
     const target=slot8===undefined?tex:large[def.kind]
     for(let level=0;level<levels;level++){
       const w=n>>level,len=w*w
       let pixels
       if(remaining.length>=len){
         pixels=remaining.subarray(0,len)
         remaining=remaining.subarray(len)
       }else{
         pixels=new Uint8Array(len)
         let offset=0
         while(offset<len){
           if(!remaining.length)remaining=await flush()
           const k=Math.min(remaining.length,len-offset)
           pixels.set(remaining.subarray(0,k),offset)
           offset+=k
           remaining=remaining.subarray(k)
         }
       }
       if(z>=0)g.queue.writeTexture({texture:target,mipLevel:level+Number(slot8!==undefined),origin:[0,0,z]},pixels,
            {bytesPerRow:w*4,rowsPerImage:w/4},[w,w,1])
     }
     if((layer+1)%(n===4096?2:6)===0)await g.queue.onSubmittedWorkDone()
   }
   if(remaining.length||pos!==def.parts.length)throw Error('材质层的字节数不符')
   bind(slot,tex)
 }
 for(let i=0;i<6;i+=2)await Promise.all([stream(i),stream(i+1)])
 for(const [z,set] of exact.entries()){
   // BC7 is exactly one byte per pixel. Each fetch is 512 complete rows.
   // Never retain a decoded 8192x8192 RGBA plane in the JS heap.
   for(const kind of [0,1]){
     const pieces=set.parts[kind]
     for(let first=0;first<16;first+=4){
        await Promise.all(pieces.slice(first,first+4).map(async(name,index)=>{
           const bytes=await readScene(name,signal)
           if(bytes.byteLength!==4194304)throw Error('8K 源纹理不完整 '+name)
           g.queue.writeTexture({texture:large[kind],origin:[0,(first+index)*512,z]},bytes,
              {bytesPerRow:32768,rowsPerImage:128},[8192,512,1])
           progress(++loaded/total,'载入 8K 色彩、法线与粗糙度')
        }))
     }
     await g.queue.onSubmittedWorkDone()
   }
 }
 // Non-power-of-two levels may end in a partial BC block. The last
 // block contains cyclically padded samples. UVs always cover the real size.
 async function stream8000(tex,z,pieces,pitch,message){
   let part=0
   for(let mipLevel=0;mipLevel<tex.mipLevelCount;mipLevel++){
     const width=((8000>>mipLevel)+3)&~3
     const len=width*width*pitch/4
     const bytes=new Uint8Array(len)
     for(let offset=0;offset<len;){
       const indexes=[]
       for(let k=0;k<3&&offset+k*4194304<len;k++)indexes.push(pieces[part++])
       const data=await Promise.all(indexes.map(name=>readScene(name,signal)))
       for(const buf of data){
          if(buf.byteLength!==Math.min(4194304,len-offset))throw Error('纹理层不完整')
          bytes.set(new Uint8Array(buf),offset)
          offset+=buf.byteLength
          progress(++loaded/total,message)
       }
     }
     g.queue.writeTexture({texture:tex,mipLevel,origin:[0,0,z]},bytes,
          {bytesPerRow:width*pitch,rowsPerImage:width/4},[width,width,1])
   }
   if(part!==pieces.length)throw Error('纹理层级不匹配')
   await g.queue.onSubmittedWorkDone()
 }
 for(const [z,set] of cloth.entries()){
   for(const kind of [0,1])await stream8000(fabric[kind],z,set.parts[kind],4,'载入织物纤维与表面细节')
 }
 if(heights.length){
    // All 4K normal sources are superseded in this variant. The same
    // texture binding now holds the linear micro-displacement field.
    const relief=g.createTexture({label:'Physical relief (BC4)',format:'bc4-r-unorm',
       size:[8000,8000,heights.length],mipLevelCount:11,
       usage:GPUTextureUsage.COPY_DST|GPUTextureUsage.TEXTURE_BINDING})
    for(const [z,set] of heights.entries()){
       await stream8000(relief,z,set.parts,2,'载入微表面高度与遮光')
    }
    bind(19,relief)
 }
 return views
}
export const libraryShader=`
struct ClothFinish{layer:vec4f, pigment:vec4f, base:vec4f, gloss:vec4f}
@group(0) @binding(12) var silk1:texture_2d_array<f32>;
@group(0) @binding(13) var bump1:texture_2d_array<f32>;
@group(0) @binding(16) var silk2:texture_2d_array<f32>;
@group(0) @binding(17) var bump2:texture_2d_array<f32>;
@group(0) @binding(18) var silk4:texture_2d_array<f32>;
@group(0) @binding(19) var bump4:texture_2d_array<f32>;
@group(0) @binding(20) var<storage,read> palette:array<ClothFinish>;
@group(0) @binding(28) var silk8:texture_2d_array<f32>;
@group(0) @binding(29) var bump8:texture_2d_array<f32>;
struct SamplePair{rgb:vec4f,dr:vec4f}
fn fullSource(recipe:ClothFinish,st:vec2f,x:vec2f,y:vec2f)->SamplePair{
 let size=recipe.layer.x;let ia=i32(recipe.layer.y);let ib=i32(recipe.layer.z);
 var a=vec4f(1.);
 var b=vec4f(.5,.5,0.,1.);
 let nx=x*.769;let ny=y*.769;
 if(size==8000.){
   a=textureSampleGrad(highColor,tiled,st,ia,nx,ny);
   b=textureSampleGrad(highRelief,tiled,st,ib,nx,ny);
 }else if(size>6000.){
   a=textureSampleGrad(silk8,tiled,st,ia,nx,ny);
   b=textureSampleGrad(bump8,tiled,st,ib,nx,ny);
 }else if(size>3000.){
   a=textureSampleGrad(silk4,tiled,st,ia,nx,ny);
   if(ib>=0){b=textureSampleGrad(bump4,tiled,st,ib,nx,ny);}
 }else if(size>1600.){
   a=textureSampleGrad(silk2,tiled,st,ia,nx,ny);
   if(ib>=0){b=textureSampleGrad(bump2,tiled,st,ib,nx,ny);}
 }else{
   a=textureSampleGrad(silk1,tiled,st,ia,nx,ny);
   if(ib>=0){b=textureSampleGrad(bump1,tiled,st,ib,nx,ny);}
 }
 let gray=vec3f(dot(a.rgb,vec3f(.2126,.7152,.0722)));
 let dye=select(a.rgb,gray,recipe.gloss.w>.5)*recipe.pigment.rgb;
 let col=select(mix(recipe.base.rgb,dye,recipe.pigment.w),a.rgb,recipe.gloss.z>.5);
 let n=vec2f(.5)+(b.xy-vec2f(.5))*recipe.layer.w;
 let rough=clamp(b.z*recipe.gloss.x+recipe.gloss.y,.017,.982);
 return SamplePair(vec4f(saturate(col),a.w),vec4f(n,rough,b.w*recipe.base.w));
}
`
