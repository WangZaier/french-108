export const webDelivery=typeof __PAGES__!=='undefined'&&__PAGES__
let transferred=0,reused=0
const amounts=new Map(),pending=new Map()
export function received(){return transferred}
export function reusedBytes(){return reused}
function account(name,n,disk=false){
 const prev=amounts.get(name)||0
 if(n<=prev)return
 amounts.set(name,n);transferred+=n-prev
 if(disk)reused+=n-prev
}

// Cache only completed immutable binary files of this one release. Never
// store HTML or scripts with the model. Cache Storage can be unavailable.
const revision='c7b80106e67372aa'
let cache,quota=false
function storageName(){
 return 'french-108'+new URL('./house/',location.href).pathname+revision
}
export async function cachePresent(){
 try{return webDelivery && await caches.has(storageName())}catch{return false}
}
export async function forgetScene(){
 // Only this application, this URL path and this immutable release.
 // The loaded WebGPU resources are independent of Cache Storage.
 await caches.delete(storageName())
 cache=null
}
async function openCache(){
 if(quota)return
 try{
   return await (cache??=caches.open(storageName()))
 }catch{quota=true}
}
async function packed(name,signal,background=false){
 const url='./house/'+name
 const store=await openCache()
 const key=new URL(url,location.href).href
 if(store){
   try{
     const file=await store.match(key)
     if(file){
       const data=await file.arrayBuffer()
       if(data.byteLength&&data.byteLength===Number(file.headers.get('x-scene-length'))){
         account(name,data.byteLength,true)
         return data
       }
     }
   }catch{/* Reload this object from the original source. */}
 }
 let partial=null,count=0,etag=''
 for(let attempt=0;attempt<5;attempt++){
   signal?.throwIfAborted()
   const stop=new AbortController(),halt=()=>stop.abort()
   signal?.addEventListener('abort',halt,{once:true})
   let watchdog=setTimeout(halt,90000)
   try{
      // Resume only a known immutable entity and only in this session.
      // Without a strong validator a retry must start at zero.
      const resume=partial&&count>0&&count<partial.length&&etag
      const headers=resume?{Range:'bytes='+count+'-','If-Range':etag}:{}
      const res=await fetch(url,{signal:stop.signal,headers,priority:background?'low':'auto',cache:attempt?'reload':'default'})
      if(!res.body)throw Error('HTTP '+res.status)
      if(res.status===206&&resume){
         const range=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(res.headers.get('Content-Range')||'')
         if(!range||+range[1]!==count||+range[3]!==partial.length||+range[2]!==partial.length-1||res.headers.get('ETag')!==etag){
            partial=null;count=0;halt();throw Error('续传响应不匹配')
         }
      }else if(res.status===200){
         const size=Number(res.headers.get('Content-Length'))
         const fixed=!res.headers.has('Content-Encoding')&&Number.isSafeInteger(size)&&size>0&&size<=67108864
         partial=fixed?new Uint8Array(size):null;count=0
         const tag=res.headers.get('ETag')
         etag=fixed&&tag?.startsWith('"')&&res.headers.get('Accept-Ranges')==='bytes'?tag:''
      }else{
         if(res.status===416){partial=null;count=0}
         throw Error('HTTP '+res.status)
      }
      // Cancel a stalled connection, not one which has just taken more
      // than two minutes to deliver a large light field on a slow link.
      const reader=res.body.getReader(),chunks=[]
      while(true){
         const {value:bytes,done}=await reader.read()
         if(done)break
         clearTimeout(watchdog);watchdog=setTimeout(halt,90000)
         if(partial)partial.set(bytes,count)
         else chunks.push(bytes)
         count+=bytes.length;account(name,count)
      }
      clearTimeout(watchdog)
      if(partial&&count!==partial.length)throw Error('分块传输中断')
      const data=partial?.buffer??await new Blob(chunks).arrayBuffer()
      if(!data.byteLength)throw Error('内容为空')
      if(name.endsWith('-pack.bin')){
         const head=new Uint8Array(data,0,Math.min(3,data.byteLength))
         if(head[0]!==31||head[1]!==139||head[2]!==8)throw Error('分块格式错误')
      }
      if(store&&!quota){
         try{await store.put(key,new Response(data,{headers:{'x-scene-length':String(count)}}))}
         catch{quota=true}
      }
      return data
   }catch(e){
      if(signal?.aborted)throw e
      if(attempt===4)throw Error(name+' · '+(stop.signal.aborted?'网络长时间无响应':e.message))
      await new Promise(resolve=>setTimeout(resolve,500*2**attempt))
   }finally{clearTimeout(watchdog);signal?.removeEventListener('abort',halt)}
 }
}
// A small lookahead overlaps transfer with the two active AVIF decoders.
// Only the compressed representation stays queued. Decode at point of use.
export function readAhead(name,signal){
 if(!webDelivery||signal?.aborted||pending.has(name)||amounts.has(name))return
 const job=packed(name,signal,true).then(data=>({data}),error=>({error}))
 pending.set(name,job)
 signal?.addEventListener('abort',()=>pending.delete(name),{once:true})
}
async function member(name,signal){
 if(webDelivery&&!name.endsWith('.json')){
   const staged=pending.get(name)
   pending.delete(name)
   const {data,error}=staged?await staged:{data:await packed(name,signal)}
   if(error)throw error
   signal?.throwIfAborted()
   if(!name.endsWith('-pack.bin'))return data
   try{
     return await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
   }catch{
     const store=await openCache()
     try{await store?.delete(new URL('./house/'+name,location.href).href)}catch{}
     throw Error(name+' · 压缩分块损坏，请重新载入')
   }
 }
  const attempts=webDelivery?5:3
  for(let attempt=0;attempt<attempts;attempt++){
    let stage=webDelivery?'连接场景资源':'连接本地服务'
    const stop=new AbortController()
    const halt=()=>stop.abort()
    signal?.addEventListener('abort',halt,{once:true})
    if(signal?.aborted)stop.abort()
    let watchdog=setTimeout(halt,webDelivery?120000:55000)
    try{
      const res=await fetch('./house/'+name,{signal:stop.signal,cache:!webDelivery?'no-store':attempt?'reload':'default'})
      if(!res.ok)throw Error('HTTP '+res.status)
      stage='接收分块'
      if(name.endsWith('.json'))return await res.json()
      const data=await res.arrayBuffer()
      if(!data.byteLength)throw Error('读取结果为空，HTTP '+res.status)
      if(!name.endsWith('-pack.bin'))return data
      const head=new Uint8Array(data,0,Math.min(3,data.byteLength))
      if(head[0]!==31||head[1]!==139||head[2]!==8)throw Error('压缩数据格式错误 ('+head.join(',')+')')
      stage='解压分块'
      const gunzip=new DecompressionStream('gzip')
      return await new Response(new Blob([data]).stream().pipeThrough(gunzip)).arrayBuffer()
    }catch(e){
      if(signal?.aborted)throw e
      console.warn('资源读取失败',name,stage,e.message)
      if(attempt===attempts-1)throw Error(name+' · '+stage+' · '+e.message)
      await new Promise(resolve=>setTimeout(resolve,webDelivery?500*2**attempt:(attempt+1)*220))
    }finally{clearTimeout(watchdog);signal?.removeEventListener('abort',halt)}
  }
}
const split=/^(?:base(?:Lite)?|detail(?:Lite)?|fine-color|fine-detail)\.bin$|^(?:tree|precise-rays|optics)\.z$/
let table
export async function readScene(name,signal,receive,update){
 if(!split.test(name))return member(name,signal)
 const meta=(await (table??=member('parts-v4.json',signal)))[name]
 const full=receive?null:new Uint8Array(meta.size)
 let next=0,done=0
 async function read(){
   while(next<meta.pieces.length){
     const i=next++,off=i*4194304
     const part=await member(meta.pieces[i],signal)
     if(part.byteLength!==Math.min(4194304,meta.size-off))throw Error(meta.pieces[i]+' 文件不完整')
     if(full)full.set(new Uint8Array(part),off)
     else await receive(part,off)
     update?.(++done/meta.pieces.length)
   }
 }
 await Promise.all(Array.from({length:webDelivery?Math.min(6,meta.pieces.length):3},read))
 return full?.buffer
}
export function meshReader(manifest,signal){
  return item=>readScene(item.file+'-pack.bin',signal)
}
