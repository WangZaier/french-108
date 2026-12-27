export const webDelivery=typeof __PAGES__!=='undefined'&&__PAGES__
let transferred=0
const amounts=new Map()
export function received(){return transferred}
async function member(name,signal){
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
      if(webDelivery&&!amounts.has(name)){amounts.set(name,data.byteLength);transferred+=data.byteLength}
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
 await Promise.all([read(),read(),read()])
 return full?.buffer
}
export function meshReader(manifest,signal){
  return item=>readScene(item.file+'-pack.bin',signal)
}
