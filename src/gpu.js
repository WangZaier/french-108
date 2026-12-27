import {buildLibrary} from './loom.js'
import {refitPipelines,opticalMotion} from './refit.js'
import {buildCloth} from './touch.js'
import {readScene,meshReader,webDelivery,readAhead} from './load.js'
import {onlineTextures} from './online.js'
import * as T from 'three'
import {WebGPURenderer} from 'three/webgpu'
import {writeLighting} from './climate.js'
import {wetPanes,waterCapacity} from './water.js'
import {surfaceShader,mipShader} from './daylight.js'
import {readJoinery,instanceTable,fitSection,fitHardware} from './joinery.js'
import {readCounterLight,lightTail} from './counter-light.js'
import {finishTable,fixtureTree,removePriorFittings,installReflectedLight} from './fitting-rays.js'
import {meterWGSL,reflectionShader,toneShader,displayShader,lensShader} from './gloss.js'

// Use the device and swap chain of Three.WebGPURenderer for all passes.
// A shader/pipeline failure must be visible to the caller, never silently
// presented as a WebGPU session when Three switches to its WebGL backend.
export async function startWebGPU(canvas,phone,progress,fail){
 if(!isSecureContext||!navigator.gpu)throw Error('此页面无法使用 WebGPU，请检查 HTTPS 和浏览器支持')
 const adapter=await navigator.gpu.requestAdapter({powerPreference:phone?'low-power':'high-performance'})
 if(!adapter||adapter.info?.isFallbackAdapter)throw Error('浏览器未提供硬件 WebGPU 适配器')
 const nativeBC=!phone&&adapter.features.has('texture-compression-bc')&&new URLSearchParams(location.search).get('materials')!=='standard'
 const native8=nativeBC&&adapter.limits.maxTextureDimension2D>=8192&&new URLSearchParams(location.search).get('materials')!=='4k'
 const device=await adapter.requestDevice({label:'Appartement / 108',requiredFeatures:nativeBC?['texture-compression-bc']:[],
   requiredLimits:{maxTextureDimension2D:adapter.limits.maxTextureDimension2D}})
 let stopped=false,activated=false,renderer
 const cancel=new AbortController()
 function dispose(){
   if(stopped)return
   stopped=true;cancel.abort()
   if(renderer?.backend?.isWebGPUBackend)renderer.dispose()
   device.destroy()
 }
 function report(reason){
   if(stopped||!activated)return
   dispose();fail(Error(reason?.message||String(reason)))
 }
 device.addEventListener('uncapturederror',evt=>report(evt.error))
 device.lost.then(info=>{if(info.reason!=='destroyed')report(new Error(info.message||'WebGPU 设备已重置'))})
 try{
   const format=navigator.gpu.getPreferredCanvasFormat()
   const control={device,format,phone,nativeBC,native8,progress,report,signal:cancel.signal}
   progress(.018,'准备 WebGPU 光照与材质')
   const [pipeline,resources,refit]=await Promise.all([buildPipelines(control),sceneHeaders(control),refitPipelines(device)])
   pipeline.refit=refit
   device.pushErrorScope('out-of-memory');device.pushErrorScope('validation')
   const state=await initialize(control,pipeline,resources)
   const validation=await device.popErrorScope(),oom=await device.popErrorScope()
   if(validation||oom)throw Error((validation||oom).message)
   renderer=new WebGPURenderer({device,canvas,depth:false,stencil:false,alpha:false,antialias:false})
   renderer.onDeviceLost=info=>{if(info.reason!=='destroyed')report(new Error(info.message))}
   await renderer.init()
   const context=renderer.getContext()
   if(!renderer.backend.isWebGPUBackend||renderer.backend.device!==device||!context?.getCurrentTexture){
     throw Error('Three.js 未能启动 WebGPU 后端')
   }
   activated=true
   return {renderer,context,dispose,nativeBC,native8,adapterName:adapter.info?.description||adapter.info?.vendor||'',...state}
 }catch(e){dispose();throw e}
}

async function buildPipelines({device:g,format,progress}){
 let prepared=0
 const make=async(label,code)=>{
    const m=g.createShaderModule({label,code})
    if(m.getCompilationInfo){
      const issues=(await m.getCompilationInfo()).messages.filter(x=>x.type==='error')
      if(issues.length)throw Error(label+' '+issues.map(x=>x.lineNum+':'+x.linePos+' '+x.message).join(' / '))
    }
    progress(.018+.003*++prepared,'编译 WebGPU 着色器')
    return m
 }
 const [surface,trace,tone,output,mip,lens,meter]=await Promise.all([
   make('Daylight',surfaceShader),make('Specular & contact',reflectionShader),
   make('Film',toneShader),make('Presentation',displayShader),make('Mip filters',mipShader),make('Lens',lensShader),make('Exposure',meterWGSL)
 ])
 const desc=[
   {arrayStride:48,attributes:[
     {shaderLocation:0,offset:0,format:'sint16x4'},
     {shaderLocation:1,offset:8,format:'snorm16x2'},
     {shaderLocation:2,offset:12,format:'float32x2'},
     {shaderLocation:3,offset:20,format:'unorm8x4'},
     {shaderLocation:4,offset:24,format:'unorm8x4'},
     {shaderLocation:5,offset:28,format:'uint32'},
     {shaderLocation:6,offset:32,format:'uint32'},
     {shaderLocation:7,offset:36,format:'uint32x3'}
   ]}
 ]
 const frameFormat='rgba16float',colors=Array(4).fill(frameFormat)
 const targets=colors.map(format=>({format}))
 const alphaTargets=[{format:frameFormat,blend:{
     color:{srcFactor:'src-alpha',dstFactor:'one-minus-src-alpha'},
     alpha:{srcFactor:'one',dstFactor:'one-minus-src-alpha'}
   }},{format:frameFormat},{format:frameFormat},{format:frameFormat}]
 const voileTarget=[{format:'r8unorm',blend:{
   color:{srcFactor:'zero',dstFactor:'src'},alpha:{srcFactor:'zero',dstFactor:'one'}
 }}]
 function raster(module,vs,fs,targets,depth,buffers=[]){
   const depthStencil=depth?{format:'depth32float',depthWriteEnabled:depth===1,depthCompare:depth===3?'always':'less-equal'}:undefined
   return g.createRenderPipelineAsync({label:fs,layout:'auto',vertex:{module,entryPoint:vs,buffers},
     primitive:{topology:'triangle-list',cullMode:'none'},fragment:{module,entryPoint:fs,targets},depthStencil})
 }
 function kernel(module,entryPoint,constants){
    return g.createComputePipelineAsync({label:entryPoint,layout:'auto',compute:{module,entryPoint,constants}})
 }
 let completed=0
 const [sun,opaque,clear,sky,lighting,grade,present,mipsRGB,mipsLinear,energy,blurX,blurY,
    meterLight,wetWindow,veilLight]=await Promise.all([
   raster(surface,'sunVertex','sunDepth',[],1,desc),
   raster(surface,'solidVertex','shade',targets,1,desc),
   raster(surface,'solidVertex','shade',alphaTargets,2,desc),
   raster(surface,'fullscreen','horizon',targets,3),
   kernel(trace,'illuminate'),raster(tone,'fullscreen','combine',[{format:frameFormat},{format:'r8unorm'}],0),
   raster(output,'outVertex','display',[{format}],0),
   kernel(mip,'down',{gamma:1}),kernel(mip,'down',{gamma:0}),
   ...['lampEnergy','blurX','blurY'].map(name=>raster(lens,'fullscreen',name,[{format:frameFormat}],0)),
   kernel(meter,'meter'),
   kernel(trace,'windowWater'),
   raster(surface,'sunVertex','sunVeil',voileTarget,0,desc),
 ].map(p=>p.then(value=>{
    progress(.04+.0026*++completed,'建立光追和色彩管线')
    return value
 })))
 return {sun,opaque,clear,sky,lighting,grade,present,mipsRGB,mipsLinear,energy,blurX,blurY,colors,meterLight,wetWindow,veilLight}
}

function newBuffer(g,input,usage,label,tail){
 const bytes=new Uint8Array(input.buffer??input,input.byteOffset||0,input.byteLength)
 const length=bytes.length+(tail?.byteLength||0)
 if(!bytes.length||length>g.limits.maxBufferSize)throw Error('模型容量超出设备限制')
 const b=g.createBuffer({label,size:(length+3)&~3,usage,mappedAtCreation:true})
 const mapped=new Uint8Array(b.getMappedRange())
 mapped.set(bytes)
 if(tail)mapped.set(new Uint8Array(tail.buffer,tail.byteOffset,tail.byteLength),bytes.length)
 b.unmap();return b
}
function group(device,pipeline,items){
 return device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:Object.entries(items).map(([i,e])=>({binding:Number(i),resource:e instanceof GPUBuffer?{buffer:e}:e}))})
}
async function mipArray(g,pipes,file,width,count,gamma,signal,update){
 const levels=1+Math.round(Math.log2(width)),format=gamma?'rgba8unorm-srgb':'rgba8unorm'
 if(count<1)throw Error('材质贴图缺失')
 const tex=g.createTexture({label:gamma?'PBR color':'PBR normals',size:[width,width,count],format:'rgba8unorm',
    usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.COPY_DST,
    mipLevelCount:levels,viewFormats:gamma?[format]:[]})
 const read={format,dimension:'2d-array',usage:GPUTextureUsage.TEXTURE_BINDING}
 if(!file)return tex.createView(read)
 const stride=width*width*4
 let done=0
 await readScene(file,signal,async (bytes,offset)=>{
   const i=offset/stride,n=bytes.byteLength/stride
   if(!Number.isInteger(i)||!Number.isInteger(n)||i+n>count)throw Error('材质分块越界 '+file)
   g.queue.writeTexture({texture:tex,origin:[0,0,i]},new Uint8Array(bytes),
      {bytesPerRow:width*4,rowsPerImage:width},[width,width,n])
   done+=n
   if(i%8===0)await g.queue.onSubmittedWorkDone()
 },update)
 if(done!==count)throw Error('材质分层数量不正确 '+file)
 const pipeline=gamma?pipes.mipsRGB:pipes.mipsLinear
 const cmd=g.createCommandEncoder({label:'Mipmap construction'})
 for(let i=1;i<levels;i++){
    const input=tex.createView({...read,baseMipLevel:i-1,mipLevelCount:1})
    const output=tex.createView({dimension:'2d-array',baseMipLevel:i,mipLevelCount:1,usage:GPUTextureUsage.STORAGE_BINDING})
    const pass=cmd.beginComputePass()
    pass.setPipeline(pipeline)
    pass.setBindGroup(0,group(g,pipeline,[input,output]))
    const n=Math.ceil((width>>i)/8)
    pass.dispatchWorkgroups(n,n,count);pass.end()
 }
 g.queue.submit([cmd.finish()])
 return tex.createView(read)
}

// Plane-selective irradiance is independent from the material texture
// arrays and keeps the fine print and reflections at full resolution.
async function panelBindings(g,mt,request){
 const raw=await request('panel-light-pack.bin')
 const [w,h,count]=new Uint32Array(raw,0,3),texel=new Float32Array(raw,12,1)[0]
 const bytes=16+16*count
 if(count>12||!count||!w||!h||!(texel>0)||raw.byteLength!==bytes+w*h*8*count)throw Error('光照面数据不完整')
 const addresses=new Float32Array(raw,16,count*4),info=new Float32Array(12*4)
 let prev=-1,begin=0
 for(let i=0;i<count;i++){
   const j=4*i,mid=addresses[j]
   if(!Number.isInteger(mid)||mid<0||mid>=mt.length/16||mt[mid*16+15]>=0||mid<prev)throw Error('光照面与材质不匹配')
   if(prev!==mid){prev=mid;begin=i}
   // Negative texture width selects a contiguous run of irradiance
   // planes, only on untextured base coats.
   mt[mid*16+14]=-((begin<<4)+i-begin+1)
   info.set([addresses[j+1],addresses[j+2],addresses[j+3],1/texel],j)
 }
 const tex=g.createTexture({label:'Diffuse transport / enamel',size:[w,h,2*count],format:'rgba8unorm',
    usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST})
 g.queue.writeTexture({texture:tex},new Uint8Array(raw,bytes),{bytesPerRow:4*w,rowsPerImage:h},[w,h,count*2])
 return {25:tex.createView({dimension:'2d-array'}),26:newBuffer(g,info,GPUBufferUsage.UNIFORM,'Diffuse planes')}
}
function indexedDraw(g,b,n,ids,label){
 if(!ids.length){
    const ix=newBuffer(g,new Uint32Array(1),GPUBufferUsage.INDEX,label)
    return {b,ix,format:'uint32',count:0}
 }
 const small=n<=65536
 const ix=newBuffer(g,small?new Uint16Array(ids):ids,GPUBufferUsage.INDEX,label)
 return {b,ix,format:small?'uint16':'uint32',count:ids.length}
}
function uploadMesh(g,raw,d,transport,start,joinery){
 const n=d.n,att=new Uint32Array(raw)
 const b=g.createBuffer({label:d.g,size:48*n,usage:GPUBufferUsage.VERTEX,mappedAtCreation:true})
 const dst=new Uint32Array(b.getMappedRange())
 for(let i=0;i<n;i++){
   const at=i*12
   dst[at]=att[2*i];dst[at+1]=att[2*i+1]
   dst[at+2]=att[2*n+i]
   dst[at+3]=att[3*n+2*i];dst[at+4]=att[3*n+2*i+1]
   dst[at+5]=att[5*n+2*i];dst[at+6]=att[5*n+2*i+1]
   dst[at+7]=d.dynamic?att[7*n+i]:0
   dst[at+8]=d.relight?att[(d.dynamic?8:7)*n+i]:0
   dst[at+9]=transport[3*(start+i)]
   dst[at+10]=transport[3*(start+i)+1]
   dst[at+11]=transport[3*(start+i)+2]
 }
 const ids=fitSection(joinery,d,dst,att.subarray(n*(7+(+d.dynamic)+(+d.relight))))
 b.unmap()
 return indexedDraw(g,b,n,ids,'Indexed surface')
}
function drawMesh(encoder,obj,slot){
 encoder.setVertexBuffer(0,obj.b);encoder.setIndexBuffer(obj.ix,obj.format)
 encoder.drawIndexed(obj.count,obj.instances??1,0,0,slot)
}
// Overlap shader compilation with the small scene headers. All render
// sections, lighting offsets and cloth indices belong to the same variant.
async function sceneHeaders({phone,signal}){
 const request=path=>readScene(path,signal)
 const manifest=await request(phone?'interior.json':'weave.json')
 return Promise.all([manifest,...['tree.json','mat.bin','lamps.bin',
   manifest.relight||'relight-pack.bin',manifest.lining||'lining-pack.bin'].map(request),
   readJoinery(signal),readCounterLight(signal)])
}
// The diffuse transport field is integrated separately. Visible glazing
// and reflected rays use the full camera panorama, with linear HDR values.
async function cameraSky(g,request,large,progress){
 const width=large?16384:4096,rows=large?256:128
 const tex=g.createTexture({label:'Window radiance '+width,size:[width,width/2],
    format:large?'bc6h-rgb-ufloat':'rgba16float',
    usage:GPUTextureUsage.COPY_DST|GPUTextureUsage.TEXTURE_BINDING})
 const chunks=width/2/rows
 let done=0
 for(let first=0;first<chunks;first+=4){
    await Promise.all([0,1,2,3].map(async k=>{
       const i=first+k
       const bytes=await request((large?'window-':'window4-')+i+'.bin')
       if(bytes.byteLength!==4194304)throw Error('窗景辐射纹理不完整')
       g.queue.writeTexture({texture:tex,origin:[0,i*rows,0]},bytes,
         {bytesPerRow:width*(large?4:8),rowsPerImage:large?rows/4:rows},[width,rows,1])
       progress(.08+.027*(++done/chunks),'载入窗景与反射光源')
    }))
 }
 return tex
}
async function initialize({device:g,format,phone,nativeBC,native8,progress,signal,report},pipes,resources){
 const request=path=>readScene(path,signal)
 const [manifest,meta,table,lights,lightBare,lightBack,joinery,counter]=resources
 const readMesh=meshReader(manifest,signal)
 const cloth=await buildCloth(g,manifest,signal,newBuffer,group)
 const ambient=newBuffer(g,lightBare,GPUBufferUsage.STORAGE,'Exposed lining')
 const lining=newBuffer(g,lightBack,GPUBufferUsage.STORAGE,'Interior textile irradiance')
 const mesh=manifest.mesh,mt=new Float32Array(table)
 let hd=0
 for(let k=0;k<manifest.materials;k++)mt[k*16+13]=!webDelivery&&!phone&&!nativeBC&&mt[k*16+14]===1024?hd++:-1
 const planes=await panelBindings(g,mt,request)
 const finishes=finishTable(mt,joinery.header)
 const mBuffer=newBuffer(g,finishes,GPUBufferUsage.STORAGE,'PBR finishes and incident light',lightTail(finishes,counter))
 const lampBuffer=newBuffer(g,lights,GPUBufferUsage.STORAGE,'Local fixtures')
 const sensor=newBuffer(g,new Float32Array([0,5,0,0]),GPUBufferUsage.STORAGE,'Lens state')
 const perFrame=new Float32Array(180),fields=new Uint32Array(perFrame.buffer)
 perFrame[51]=+webDelivery
 const frame=g.createBuffer({size:perFrame.byteLength,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.UNIFORM})
 const fixtures=instanceTable(mesh,joinery)
 const transforms=newBuffer(g,fixtures.values,GPUBufferUsage.STORAGE,'Mesh bounds and fittings')
 const sampler={addressModeU:'repeat',addressModeV:'repeat',minFilter:'linear',magFilter:'linear',mipmapFilter:'linear'}
 const tiled=g.createSampler({...sampler,maxAnisotropy:phone?4:16})
 const linear=g.createSampler(sampler),filter=g.createSampler({magFilter:'linear',minFilter:'linear'})
 const largeSky=nativeBC&&g.limits.maxTextureDimension2D>=16384
 const portable=webDelivery?await onlineTextures(g,signal,newBuffer,group,pipes):null
 readAhead('sun-surfaces-pack.bin',signal)
 if(!phone)readAhead('motion-rays-pack.bin',signal)
 const env=portable?await portable.sky(largeSky,v=>progress(.08+.027*v,'还原窗景与环境光')):await cameraSky(g,request,largeSky,progress)
 const skyMap=env.createView()
 const tex=(file,size,c,color)=>mipArray(g,pipes,file,size,c,color,signal,file==='fine-color.bin'?v=>progress(.14+.05*v,'载入高清材质'):null)
 const diffuse=await tex(phone?'baseLite.bin':'base.bin',phone?256:512,manifest.layers,true)
 progress(.14,'载入表面细节')
 const normals=await tex(phone?'detailLite.bin':'detail.bin',phone?128:256,manifest.layers,false)
 const skip=phone||nativeBC||webDelivery
 const fine=await tex(skip?null:'fine-color.bin',skip?1:1024,skip?1:hd,true)
 progress(.19,'载入织物与木作')
 const micro=await tex(skip?null:'fine-detail.bin',skip?1:512,skip?1:hd,false)
 const coatings=portable?await portable.library(manifest,v=>progress(.19+v*.112,'还原色彩、法线与高度'),nativeBC,native8):
   await buildLibrary(g,manifest,signal,(v,label)=>progress(.19+v*.112,label||'载入原色纹理和微表面'),newBuffer,nativeBC,native8)
 const textureErrors=await g.popErrorScope()
 if(textureErrors)throw Error('材质上传 '+textureErrors.message)
 g.pushErrorScope('validation')
 progress(.306,'准备光线与反射')
 const rigid=fixtureTree(fixtures,joinery.header,meta)
 const tree=await request('tree.z')
 const bounds=newBuffer(g,new Uint8Array(tree,0,meta.nodes*16),GPUBufferUsage.STORAGE,'World BVH',rigid.tree)
 const facets=await request('precise-rays.z')
 const optical=await request('optics.z')
 const align=n=>Math.ceil(n/65536)*65536
 if(align(16*meta.triangles)!==optical.byteLength||align(48*meta.triangles)!==facets.byteLength)throw Error('反射法线与场景不一致')
 removePriorFittings(facets,joinery.header,meta)
 const reflected=installReflectedLight(joinery,facets,meta)
 const rayInfo=newBuffer(g,new Uint8Array(optical,0,meta.triangles*16),GPUBufferUsage.STORAGE,'Optical coordinates & vertex normals',rigid.fields)
 const totalTriangles=meta.triangles+rigid.triangles
 const step=Math.ceil(totalTriangles*3/2)*16
 if(step>g.limits.maxStorageBufferBindingSize||bounds.size>g.limits.maxStorageBufferBindingSize)throw Error('设备反射缓冲上限不足')
 const triangleA=newBuffer(g,new Uint8Array(facets,0,step),GPUBufferUsage.STORAGE,'Ray triangles A')
 const triangleB=newBuffer(g,new Uint8Array(facets,step,meta.triangles*48-step),GPUBufferUsage.STORAGE,'Ray triangles B',rigid.facets)
 rigid.fields=rigid.tree=rigid.facets=null
 const moveRays=opticalMotion(g,pipes.refit,await request('motion-rays-pack.bin'),meta,cloth,frame,bounds,triangleA,triangleB,rayInfo,newBuffer,group)
 fields[64]=meta.nodes+rigid.nodes;fields[65]=step/16;fields[67]=meta.nodes
 const sun=new T.Vector3()
 const light=new T.OrthographicCamera(-8.8,8.8,8.8,-8.8,.1,39)
 const at=new T.Vector3(5.65,-6,1.27)
 light.up.set(0,0,1)
 const lightVP=new T.Matrix4()
 perFrame.set(manifest.sun.radiance,128)
 let currentSun=0
 function directLight(c){
   writeLighting(perFrame,c)
   if(c.slot===currentSun)return false
   currentSun=c.slot
   sun.fromArray(c.axis).normalize()
   light.position.copy(at).addScaledVector(sun,18);light.lookAt(at);light.updateMatrixWorld()
   lightVP.multiplyMatrices(light.projectionMatrix,light.matrixWorldInverse).toArray(perFrame,16)
   return true
 }
 const size=Math.min(phone?2048:4096,g.limits.maxTextureDimension2D)
 // Layer one is the static envelope. Layer zero includes moving fabric.
 // They share one sampled-texture slot, leaving room for sheer transmission.
 const shadow=g.createTexture({size:[size,size,2],format:'depth32float',usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST|GPUTextureUsage.COPY_SRC})
 const shadowView=shadow.createView({dimension:'2d',baseArrayLayer:0,arrayLayerCount:1})
 const fixedShadowView=shadow.createView({dimension:'2d',baseArrayLayer:1,arrayLayerCount:1})
 const transmission=g.createTexture({size:[size,size],format:'r8unorm',usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING}).createView()
 const pcf=g.createSampler({compare:'less-equal',minFilter:'linear',magFilter:'linear'})
 const input=[frame,mBuffer,diffuse,tiled,skyMap,linear]
 const attach={...[...input,transforms,normals,fine,micro,shadow.createView({dimension:'2d-array'}),pcf],14:lampBuffer,15:sensor,...coatings,...cloth.bindings,23:ambient,24:lining,...planes,27:transmission}
 const daylight=group(g,pipes.opaque,attach),glass=group(g,pipes.clear,attach)
 const origSun={0:frame,1:mBuffer,2:diffuse,5:linear,6:transforms,...cloth.bindings}
 const sunBind=group(g,pipes.sun,origSun)
 const veilBind=group(g,pipes.veilLight,{0:frame,1:mBuffer,6:transforms,...cloth.bindings})
 const horizon=group(g,pipes.sky,{0:frame,4:skyMap,5:linear,15:sensor})
 const rendererMesh=new T.Scene()
 function record(d,model){
   const b=g.createRenderBundleEncoder({colorFormats:pipes.colors,depthStencilFormat:'depth32float'})
   b.setPipeline(d.clear?pipes.clear:pipes.opaque)
   b.setBindGroup(0,d.clear?glass:daylight)
   drawMesh(b,model,d.slot)
   return b.finish()
 }
 const layoutError=await g.popErrorScope()
 if(layoutError)throw Error('资源绑定 '+layoutError.message)
 g.pushErrorScope('validation')
 progress(.316,'载入早晨、正午与傍晚的反弹光')
 readAhead('sun-rays-pack.bin',signal)
 const sunOffsets=await request('sun-offsets.json')
 let transport=new Uint32Array(await request('sun-surfaces-pack.bin'))
 if(sunOffsets.length!==mesh.length+1||transport.length!==3*sunOffsets.at(-1))throw Error('日照数据与室内网格不匹配')
 let next=0,ready=0,delivered=performance.now()
 const releaseThread=()=>globalThis.scheduler?.yield?.()??new Promise(resolve=>setTimeout(resolve,0))
 const queue=async()=>{
   while(next<mesh.length){
      const i=next++,d=mesh[i];d.slot=i
      const raw=await readMesh(d)
      if(raw.byteLength!==d.n*(28+4*(+d.dynamic)+4*(+d.relight))+d.i*4)throw Error('三维分块缺少数据')
      const o=new T.Object3D();o.name=d.g;o.matrixAutoUpdate=false
      const info=o.userData
      if(sunOffsets[i+1]-sunOffsets[i]<d.n)throw Error('日光网格缺少数据')
      info.raw=uploadMesh(g,raw,d,transport,sunOffsets[i],joinery)
      info.fine=record(d,info.raw)
      info.slot=i;info.clear=d.clear;info.dynamic=d.dynamic
      info.bounds=new T.Box3(new T.Vector3(...d.min),new T.Vector3(...d.max))
      if(d.dynamic)info.bounds.expandByScalar(.31)
      info.center=info.bounds.getCenter(new T.Vector3())
      info.radius=3.5
      rendererMesh.add(o)
      if(performance.now()-delivered>33){delivered=performance.now();await releaseThread()}
      progress(.32+.61*(++ready)/mesh.length,phone?'载入移动版场景':'载入室内模型')
   }
 }
 await Promise.all(Array.from({length:webDelivery?(phone?5:9):(phone?3:6)},queue))
 transport=null
 // Use the same material, depth, sun and temporal passes as the room.
 // All instances of one profile/orientation share a resident GPU mesh.
 fitHardware(fixtures.batches,(batch,raw,ids)=>{
   const o=new T.Object3D()
   o.name=batch.part;o.matrixAutoUpdate=false
   const d=o.userData
   d.slot=batch.slot;d.dynamic=d.clear=false
   d.bounds=new T.Box3(new T.Vector3(...batch.min),new T.Vector3(...batch.max))
   d.center=d.bounds.getCenter(new T.Vector3())
   const buffer=newBuffer(g,raw,GPUBufferUsage.VERTEX,batch.part)
   d.raw=indexedDraw(g,buffer,raw.byteLength/48,ids,batch.part+' indices')
   d.raw.instances=batch.instances
   d.fine=record(d,d.raw)
   rendererMesh.add(o)
 })
 joinery.payload=null
 progress(.95,'计算窗影与反射')
 const depthPass=view=>({view,depthClearValue:1,depthLoadOp:'clear',depthStoreOp:'store'})
 function project(cmd,target,dynamic){
   const depthStencilAttachment=dynamic?{view:target,depthLoadOp:'load',depthStoreOp:'store'}:depthPass(target)
   const pass=cmd.beginRenderPass({colorAttachments:[],depthStencilAttachment})
   pass.setPipeline(pipes.sun);pass.setBindGroup(0,sunBind)
   for(const o of rendererMesh.children){
     const d=o.userData
     if(d.clear||!!d.dynamic!==dynamic)continue
     drawMesh(pass,d.raw,d.slot)
   }
   pass.end()
 }
 function projectCloth(cmd){
   cmd.copyTextureToTexture({texture:shadow,origin:[0,0,1]},{texture:shadow,origin:[0,0,0]},[size,size,1])
   project(cmd,shadowView,true)
   const pass=cmd.beginRenderPass({label:'Filtered sun through net curtains',
     colorAttachments:[{view:transmission,loadOp:'clear',storeOp:'store',clearValue:[1,1,1,1]}]})
   pass.setPipeline(pipes.veilLight);pass.setBindGroup(0,veilBind)
   for(const o of rendererMesh.children){
     const d=o.userData
     if(d.dynamic&&d.clear)drawMesh(pass,d.raw,d.slot)
   }
   pass.end()
 }
 const solarRays=await request('sun-rays-pack.bin')
 if(solarRays.byteLength!==meta.triangles*16)throw Error('日光反射数据与光追几何体不匹配')
 // One shared address space keeps the WebGPU baseline of eight storage
 // buffers per stage. Only the small tail changes while drops are moving.
 const waterBase=totalTriangles+reflected.count
 if(waterBase*16+waterCapacity>g.limits.maxStorageBufferBindingSize)throw Error('反射光照数据超出显存绑定上限')
 const skyBuffer=g.createBuffer({size:waterBase*16+waterCapacity,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST,
    label:'Directional reflected sunlight and window film',mappedAtCreation:true})
 const skyBytes=new Uint8Array(skyBuffer.getMappedRange())
 skyBytes.set(new Uint8Array(solarRays));skyBytes.set(new Uint8Array(rigid.sun.buffer),solarRays.byteLength)
 reflected.write(new Uint32Array(skyBytes.buffer),totalTriangles)
 skyBuffer.unmap()
 rigid.sun=null
 const drops=wetPanes(manifest,perFrame,waterBase)
 const projectFixed=cmd=>project(cmd,fixedShadowView,false)
 await g.queue.onSubmittedWorkDone()
 const passes=makeFramePass({g,pipes,rendererMesh,horizon,frame,perFrame,fields,input,bounds,triangleA,triangleB,rayInfo,filter,phone,report,signal,sensor,cloth,projectCloth,moveRays,coatings,directLight,projectFixed,skyBuffer,drops})
 return {...passes,skyWidth:env.width}
}

function makeFramePass({g,pipes,rendererMesh,horizon,frame,perFrame,fields,input,bounds,triangleA,triangleB,rayInfo,filter,phone,report,signal,sensor,cloth,projectCloth,moveRays,coatings,directLight,projectFixed,skyBuffer,drops}){
 const viewProj=new T.Matrix4(),frustum=new T.Frustum()
 const dimensions=new T.Vector2()
 const probeFrame=g.createBuffer({label:'Undisturbed specular ray',size:perFrame.byteLength,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
 const pixels=g.createBuffer({label:'Actual swap texture size',size:8,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
 const printPixels=g.createBuffer({label:'Native PNG size',size:8,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
 let printBindings
 let rainScreen=null,rainTime=0
 const opaque=[],translucent=[]
 let current=null,completed=0,count=0,w=0,h=0,currentlyMoving=false
 let textures=[],rayTarget,depth,beauty,normal,roughness,composited,activeMasks,showBindings,smallA,smallB,lensBind
 let inFlight=0,lastStage=-1,indirect,meterBinding
 let recovery=0,converged=false,restImage=null,restValid=false,lastQuality=-1
 const previousPose=new T.Matrix4(),previousProjection=new T.Matrix4()
 let lastTime=0,lastCut=-1,priorCloth=false,priorActive=false,epoch=0,phase=0,lastJX=0,lastJY=0
 function allocate(w,h,format='rgba16float',compute=false){
   const usage=(compute?GPUTextureUsage.STORAGE_BINDING:GPUTextureUsage.RENDER_ATTACHMENT)|GPUTextureUsage.TEXTURE_BINDING
   const t=g.createTexture({size:[w,h],format,usage:usage|(format==='rgba16float'?(GPUTextureUsage.COPY_SRC|GPUTextureUsage.COPY_DST):0)})
   textures.push(t)
   const view=t.createView()
   if(format==='rgba16float')view.texture=t
   return view
 }
 function screen(width,height){
   for(const t of textures)t.destroy()
   textures=[];w=width;h=height;lastStage=-1;count=0;current=null;completed=0;rainScreen=null
   restImage=null;restValid=false
   depth=allocate(w,h,'depth32float')
   beauty=allocate(w,h);normal=allocate(w,h);roughness=allocate(w,h);indirect=allocate(w,h)
    meterBinding=group(g,pipes.meterLight,[frame,beauty,normal,sensor])
   composited=[allocate(w,h),allocate(w,h)]
   activeMasks=[allocate(w,h,'r8unorm'),allocate(w,h,'r8unorm')]
   const downX=Math.ceil(w/4),downY=Math.ceil(h/4)
   smallA=allocate(downX,downY);smallB=allocate(downX,downY)
   lensBind=[group(g,pipes.energy,[beauty]),group(g,pipes.blurX,[smallA,filter]),group(g,pipes.blurY,[smallB,filter])]
   showBindings=composited.map(v=>group(g,pipes.present,[frame,v,filter,pixels]))
   printBindings=composited.map(v=>group(g,pipes.present,[frame,v,filter,printPixels]))
   g.queue.writeBuffer(printPixels,0,new Float32Array([w,h]))
   // Camera visibility, secondary lighting and film share one pixel grid.
   // Walking changes our ray count and path budget, never a texture size.
   const views=[allocate(w,h,'rgba16float',true),allocate(w,h,'rgba16float',true)]
   const traceBindings=(v,i,settings=frame)=>group(g,pipes.lighting,{0:settings,1:input[1],2:input[2],4:input[4],5:input[5],6:bounds,7:triangleA,8:triangleB,9:normal,10:roughness,11:views[1-i],12:v,13:indirect,14:beauty,15:sensor,16:coatings[12],17:coatings[16],18:coatings[18],19:coatings[20],20:composited[1-i],21:activeMasks[1-i],
     22:rayInfo,23:coatings[28],24:coatings[9]??coatings[19],25:coatings[29],26:coatings[8]??coatings[18],27:skyBuffer})
   const lighting=views.map((v,i)=>traceBindings(v,i))
   const resolveBindings=(still,base)=>views.map((v,i)=>group(g,pipes.grade,{0:frame,1:beauty,2:normal,3:roughness,
      4:v,5:composited[1-i],6:filter,7:smallA,8:indirect,9:activeMasks[1-i],10:still,11:base,15:sensor}))
   const pixel=allocate(1,1)
   rayTarget={x:views[0].texture.width,y:views[0].texture.height,lighting,grade:resolveBindings(pixel,pixel),
      addReference(){
        // Allocate the two reference surfaces only after the first actual
        // garment interaction. No full-screen burden in an ordinary tour.
        const home=allocate(w,h),spec=allocate(w,h,'rgba16float',true)
        restImage=home.texture
        this.grade=resolveBindings(spec,home)
        this.before=traceBindings(spec,0,probeFrame)
      }
   }
   if(rayTarget.x!==beauty.texture.width||rayTarget.y!==beauty.texture.height)throw Error('光追与主画面分辨率不一致')
 }
 const attachment=view=>({view,loadOp:'clear',storeOp:'store',clearValue:[0,0,0,0]})
 function drawRain(encoder){
    if(!rainScreen){
      const target=allocate(w,h,'rgba16float',true)
      const wet=composited.map(v=>group(g,pipes.wetWindow,{
        0:frame,1:input[1],2:input[2],4:input[4],5:input[5],6:bounds,7:triangleA,8:triangleB,
        11:v,12:target,14:beauty,15:sensor,16:coatings[12],17:coatings[16],18:coatings[18],
        19:coatings[20],22:rayInfo,23:coatings[28],26:coatings[8]??coatings[18],27:skyBuffer
      }))
      rainScreen={wet,display:group(g,pipes.present,[frame,target,filter,pixels]),print:group(g,pipes.present,[frame,target,filter,printPixels])}
    }
    const wet=encoder.beginComputePass({label:'Rain on exterior glazing · air / glass / water'})
    wet.setPipeline(pipes.wetWindow);wet.setBindGroup(0,rainScreen.wet[completed])
    wet.dispatchWorkgroups(Math.ceil(w/8),Math.ceil(h/8));wet.end()
 }
 function present(encoder,ctx){
    const dest=ctx.getCurrentTexture()
    if(dest.width>w||dest.height>h)throw Error('显示尺寸已变化，无法用较小的画面填充屏幕')
    if(dimensions.x!==dest.width||dimensions.y!==dest.height){
       dimensions.set(dest.width,dest.height)
       g.queue.writeBuffer(pixels,0,new Float32Array([dest.width,dest.height]))
    }
    if(perFrame[121]>.5)drawRain(encoder)
    resolveView(encoder,dest.createView(),showBindings)
 }
 function resolveView(encoder,view,bindings){
    const pass=encoder.beginRenderPass({label:'Screen',colorAttachments:[attachment(view)]})
    const useRain=perFrame[121]>.5&&rainScreen
    pass.setPipeline(pipes.present);pass.setBindGroup(0,useRain?(bindings===printBindings?rainScreen.print:rainScreen.display):bindings[completed]);pass.draw(3);pass.end()
 }
 function submit(cmd){
    g.queue.submit([cmd.finish()])
    const failed=g.popErrorScope()
    failed.then(err=>{if(err&&!signal.aborted)report(err)})
    inFlight++
    const done=()=>{inFlight--}
    g.queue.onSubmittedWorkDone().then(done,done)
 }
 function recordBase(encoder,camera,v,motion,lower,quality){
   frustum.setFromProjectionMatrix(viewProj)
   opaque.length=translucent.length=0
   for(const o of rendererMesh.children){
     const d=o.userData
     if(!frustum.intersectsBox(d.bounds))continue
     const dist=d.bounds.distanceToPoint(camera.position)
     d.bundle=d.fine
     d.sort=d.clear?camera.position.distanceToSquared(d.center):dist
     if(d.clear)translucent.push(d);else opaque.push(d)
   }
   opaque.sort((a,b)=>a.sort-b.sort||a.slot-b.slot)
   translucent.sort((a,b)=>b.sort-a.sort||a.slot-b.slot)
   const pass=encoder.beginRenderPass({label:'Primary visibility and materials',
     colorAttachments:[attachment(beauty),attachment(normal),attachment(roughness),attachment(indirect)],
     depthStencilAttachment:{view:depth,depthLoadOp:'clear',depthClearValue:1,depthStoreOp:'discard'}})
   pass.setPipeline(pipes.sky);pass.setBindGroup(0,horizon);pass.draw(3)
   pass.executeBundles(opaque.concat(translucent).map(d=>d.bundle))
   pass.end()
   for(let i=0;i<3;i++){
      const glow=encoder.beginRenderPass({label:"Lamp bloom",colorAttachments:[attachment(i===1?smallB:smallA)]})
      glow.setPipeline([pipes.energy,pipes.blurX,pipes.blurY][i]);glow.setBindGroup(0,lensBind[i]);glow.draw(3);glow.end()
   }
 }
 return {
    cloth,
    resolution(){
      if(!current)return null
      return {view:beauty.texture.width+'×'+beauty.texture.height,trace:current.x+'×'+current.y}
    },
    async exportView(){
      if(!current||!w||!h||signal.aborted)throw Error('等待本帧显示')
      const width=w,height=h,bytesPerRow=Math.ceil(width*4/256)*256
      const format=navigator.gpu.getPreferredCanvasFormat()
      const dest=g.createTexture({label:'PNG / resolved image',size:[width,height],format,
        usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_SRC})
      const stage=g.createBuffer({size:bytesPerRow*height,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ})
      try{
        const enc=g.createCommandEncoder({label:'Snapshot / main display transform'})
        resolveView(enc,dest.createView(),printBindings)
        enc.copyTextureToBuffer({texture:dest},{buffer:stage,bytesPerRow},[width,height])
        g.queue.submit([enc.finish()])
        await stage.mapAsync(GPUMapMode.READ)
        const bytes=new Uint8Array(stage.getMappedRange()),image=new ImageData(width,height)
        for(let y=0;y<height;y++)image.data.set(bytes.subarray(y*bytesPerRow,y*bytesPerRow+4*width),4*y*width)
        if(format==='bgra8unorm'){
          const m=image.data
          for(let i=0;i<m.length;i+=4){
             const b=m[i];m[i]=m[i+2];m[i+2]=b
          }
        }
        const out=new OffscreenCanvas(width,height)
        out.getContext('2d').putImageData(image,0,0)
        return out.convertToBlob({type:'image/png'})
      }finally{stage.destroy();dest.destroy()}
    },
    async clothHit(camera,u,v){
      if(!normal||!w||!h)return null
      const live=cloth.moving
      let sample=live?null:cloth.select(camera,u,v)
      if(!sample&&!live)return null
      // Test the visible depth, so a click never pulls a duvet through a wall.
      const buf=g.createBuffer({size:256+(live?cloth.poses.size:0),usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ})
      try{
        const enc=g.createCommandEncoder({label:'Test cloth visibility'})
        if(live)enc.copyBufferToBuffer(cloth.poses,0,buf,256,cloth.poses.size)
        enc.copyTextureToBuffer({texture:normal.texture,origin:[Math.max(0,Math.min(w-1,Math.floor(w*u))),Math.max(0,Math.min(h-1,Math.floor(h*v))),0]},
            {buffer:buf,bytesPerRow:256},[1,1,1])
        g.queue.submit([enc.finish()])
        await buf.mapAsync(GPUMapMode.READ)
        const output=buf.getMappedRange()
        if(live)sample=cloth.select(camera,u,v,new Float32Array(output,256))
        if(!sample)return null
        const word=new Uint16Array(output)[3]
        const observed=((word&1023)+1024)*2**(((word>>10)&31)-25)
        return observed>.025&&observed<sample.dist-.136?null:sample
      }finally{buf.destroy()}
    },
    settling(){return recovery>0},
    canDraw(){return !signal.aborted&&inFlight<2},
    rainOnly(now){
      if(!current||signal.aborted||perFrame[121]<.5||now-rainTime<(phone?51:31))return
      rainTime=now
      drops(g,skyBuffer,now,true,false,cloth.wind)
      g.queue.writeBuffer(frame,124*4,perFrame,124,1)
      this.show()
    },
    retone(acuity){
      if(!current||signal.aborted)return
      perFrame[83]=acuity
      g.queue.writeBuffer(frame,83*4,perFrame,83,1)
      this.show()
    },
    show(){
      if(!current||signal.aborted)return
      g.pushErrorScope('validation')
      const enc=g.createCommandEncoder()
      present(enc,this.context);submit(enc)
    },
    render(camera,v,motion,quality,lower,active=false){
      g.pushErrorScope('validation')
      if(v.sw!==w||v.sh!==h)screen(v.sw,v.sh)
      // Changed camera / light invalidates the frame. A curtain coming
      // to rest does not. Give the affected pixels their own short tail.
      const localSteps=phone?6:[6,12,18,28][quality]
      const sameLens=previousPose.equals(camera.matrixWorld)&&previousProjection.equals(camera.projectionMatrix)
      previousPose.copy(camera.matrixWorld);previousProjection.copy(camera.projectionMatrix)
      const valid=!!current&&v.cut===lastCut&&v.lamp===perFrame[57]&&Math.abs(v.manualEV-perFrame[76])<.0001&&quality===lastQuality
      lastQuality=quality
      if(currentlyMoving!==motion||motion||!valid||!sameLens){
        count=0;lastStage=-1;recovery=0;converged=false;restValid=false
      }else if(priorActive&&!active){
        recovery=localSteps;lastStage=-1
      }
      if(active)recovery=0
      currentlyMoving=motion
      priorActive=active
      epoch=(epoch+1)%4096
      const out=rayTarget
      const views=phone?[3,6,10][quality]:v.subject&&v.dof?[6,24,64,64][quality]:[6,12,32,48][quality]
      const maxSamples=(phone?[6,12,20]:[6,24,64,96])[quality]
      if(!motion&&count>=maxSamples)converged=true
      const layer=converged&&active&&lastStage>=0?lastStage:Math.floor((count%maxSamples)*views/maxSamples)
      // Nothing in the rigid room moves merely because one piece of cloth
      // does. Refresh rotating 8x8 tiles of high-resolution indirect light
      // between complete frames. Changed pixels always take new samples.
      const interleave=active&&!motion&&count>0?(phone?8:count<16?2:count<maxSamples?3:4):0
      // Keep separate history and destination images even on frame zero
      // of a moving camera. Never reuse a camera cut or an exposure change.
      const i=1-completed
      const temporal=motion&&quality>0&&!phone
      phase=temporal?(phase+1)%8:0
      // Interlace the subpixel strata instead of sweeping half a pixel from
      // left to right while the camera refines its stationary image.
      const turn=views===48?17:views===32?11:views===64?23:views===24?7:views===12?5:1
      const stratum=(layer*turn+(views>>1))%views
      const jitterX=converged&&active?lastJX:motion?(temporal?((phase+.5)/8-.5)*.67:0):(stratum+.5)/views-.5
      const coeff=views===64?27:views===48?19:views===32?13:views===24?11:views===12?5:views===6?5:views===3?2:3
      const jitterY=converged&&active?lastJY:motion?(temporal?(((phase*3)%8+.5)/8-.5)*.67:0):((stratum*coeff)%views+.5)/views-.5
      perFrame.copyWithin(84,0,16)
      perFrame.copyWithin(100,32,35)
      perFrame[103]=+((temporal||active)&&valid)
      perFrame.set([lastJX-jitterX,lastJY-jitterY,phase,interleave],104)
      lastJX=jitterX;lastJY=jitterY
      // Keep the real camera matrix (including architectural lens shift)
      // intact for pointer picking. Only the per-sample projection jitters.
      viewProj.copy(camera.projectionMatrix)
      viewProj.elements[8]+=2*jitterX/w
      viewProj.elements[9]-=2*jitterY/h
      viewProj.multiply(camera.matrixWorldInverse)
      const {eye,forward,right,up}=v
      viewProj.toArray(perFrame,0);perFrame.set(eye,32);perFrame.set(right,36);perFrame.set(up,40)
      for(let k=0;k<3;k++)perFrame[44+k]=forward[k]+right[k]*(jitterX*2/w)-up[k]*(jitterY*2/h)
      perFrame.set([w,h,out.x,out.y,2**v.exposure,v.lamp,Math.min(count,maxSamples-1),motion?-1:layer,+motion,+lower,+phone,Math.hypot(...right)*2],52)
      fields[66]=phone?(motion?148:310):motion?[204,320,450,678][quality]:[502,868,1506,2760][quality]
      const now=performance.now(),dt=Math.min(.12,(now-lastTime)*.001)
      lastTime=now
      const cmd=g.createCommandEncoder({label:'Appartement / 108'})
      const sunChanged=directLight(v.climate)
      perFrame[127]=jitterX;perFrame[131]=jitterY
      rainTime=now
      drops(g,skyBuffer,now,v.climate.rain,v.rainPaused,cloth.wind)
      const draping=cloth.animate(cmd,now)
      // This is a temporary render target for this exact pose. It never
      // survives camera, size or light changes. When a garment returns to
      // the identical solved rest configuration, every primary ray is
      // identical again. Keep the already integrated result in GPU memory.
      const makeReference=!phone&&converged&&active&&draping&&!priorCloth&&!restValid
      if(makeReference){
        if(!restImage)out.addReference()
        cmd.copyTextureToTexture({texture:composited[completed].texture},{texture:restImage},[w,h])
        restValid=true
      }
      perFrame.set([dt,motion?0:v.dof,epoch,1,v.manualEV,+(v.cut!==lastCut),0,+draping],72)
      lastCut=v.cut
      const a=layer*2.39996323
      const r=!motion&&layer>0&&quality>0&&!phone?Math.sqrt((layer-.5)/(views-1)):0
      perFrame[80]=r*Math.cos(a)/Math.hypot(...right)
      perFrame[81]=r*Math.sin(a)/Math.hypot(...up)
      perFrame[82]=+active;perFrame[83]=v.acuity
      perFrame.set([+(converged&&valid&&(active||recovery>0)),recovery>0?1+localSteps-recovery:0,localSteps,+(active||recovery>0)],108)
      if(makeReference){
         perFrame[35]=2
         g.queue.writeBuffer(probeFrame,0,perFrame)
         const probe=cmd.beginComputePass({label:'Clear reflection before curtain movement'})
         probe.setPipeline(pipes.lighting);probe.setBindGroup(0,out.before)
         probe.dispatchWorkgroups(Math.ceil(w/8),Math.ceil(h/8));probe.end()
      }
      perFrame[35]=+restValid
      g.queue.writeBuffer(frame,0,perFrame)
      if(sunChanged)projectFixed(cmd)
      if((draping&&!cloth.calmGrip)||priorCloth!==draping){
        moveRays(cmd)
      }
      if(sunChanged||(draping&&!cloth.calmGrip)||priorCloth!==draping)projectCloth(cmd)
      priorCloth=draping
      if(lastStage!==layer||motion||active||recovery>0)recordBase(cmd,camera,v,motion,lower,quality)
      lastStage=layer
      if(restValid&&!active&&!draping&&converged){
        cmd.copyTextureToTexture({texture:restImage},{texture:composited[i].texture},[w,h])
        const resetMask=cmd.beginRenderPass({label:'Clear room motion',colorAttachments:[attachment(activeMasks[i])]})
        resetMask.end()
        completed=i;current=out;lastStage=-1
        recovery=0;count=maxSamples;restValid=false
        present(cmd,this.context);submit(cmd)
        return maxSamples
      }
      const pass=cmd.beginComputePass({label:'Reflection, contact, refraction and local bounce'})
      pass.setPipeline(pipes.lighting);pass.setBindGroup(0,out.lighting[i]);pass.dispatchWorkgroups(Math.ceil(out.x/8),Math.ceil(out.y/8));pass.end()
      const meter=cmd.beginComputePass({label:'Photometry and focus'})
      meter.setPipeline(pipes.meterLight);meter.setBindGroup(0,meterBinding)
      meter.dispatchWorkgroups(1);meter.end()
      const film=cmd.beginRenderPass({label:'Resolve',colorAttachments:[attachment(composited[i]),attachment(activeMasks[i])]})
      film.setPipeline(pipes.grade);film.setBindGroup(0,out.grade[i]);film.draw(3);film.end()
      completed=i;current=out
      present(cmd,this.context);submit(cmd)
      if(motion)return 0
      if(recovery>0)recovery--
      count++
      return Math.min(maxSamples,count)
    }
 }
}
