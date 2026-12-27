import * as T from 'three'
import {readScene} from './load.js'
import {dynamicsWGSL} from './dynamics.js'
const vec=T.Vector3
const range=(x,min,max)=>Math.max(min,Math.min(max,x))
const fabrics=['窗纱','厚帘','棉被','翻边','针织毯','搭毯']
export async function buildCloth(g,manifest,signal,buffer,bind){
 const [seedData,pairs]=await Promise.all([readScene('seeds.bin',signal),readScene('holders-pack.bin',signal)])
 const vertices=new Float32Array(seedData)
 const weights=new Uint32Array(pairs)
 const n=vertices.length/4
 const specs=manifest.cloth,headers=[],list=[]
 const cells=new Float32Array(n*20),ids=new Uint32Array(cells.buffer)
 let support=0
 specs.forEach((piece,index)=>{
    const {offset,w,h,kind,name}=piece
    headers.push(offset,w,h,kind)
    const centre=name.includes('second')?9.599:name.includes('main')?1.903:5.558
    const bounds=new T.Box3(),nodes=[]
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
       const j=offset+y*w+x
       cells.set(vertices.subarray(j*4,j*4+4),j*20)
       ids.set([offset,w,h,index+1],j*20+4)
       cells.set([x/(w-1),y/(h-1),kind,centre],j*20+8)
       if(kind===3||kind===4){
         ids.set(weights.subarray(support,support+8),j*20+12)
         support+=8
       }
       const p=new vec().fromArray(vertices,j*4)
       nodes.push(p);bounds.expandByPoint(p)
    }
    list.push({nodes,bounds,index,w,h,kind,offset})
 })
 // The cuff is sewn to the quilt. The throw can leave it but cannot
 // sink through it. Link each sample to four supporting quilt particles.
 if(support!==weights.length||n!==specs.reduce((k,s)=>k+s.w*s.h,0))throw Error('布面支撑数据需要重新加载')
 const storage=GPUBufferUsage.STORAGE
 const rest=buffer(g,cells,storage,'Cloth rest metres')
 const topology=buffer(g,new Uint32Array(headers),storage,'Fabric patch offsets')
 const poses=g.createBuffer({label:'Warp and weft deformation',size:n*32,usage:storage|GPUBufferUsage.COPY_SRC})
 const slides=[0,1].map(()=>g.createBuffer({label:'Cloth states',size:n*32,usage:storage|GPUBufferUsage.COPY_DST}))
 const parameters=g.createBuffer({size:64,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
 const module=g.createShaderModule({label:'Settled cloth / fixed dt response',code:dynamicsWGSL})
 const err=(await module.getCompilationInfo()).messages.filter(m=>m.type==='error')
 if(err.length)throw Error(err.map(m=>'布料 '+m.lineNum+' '+m.message).join(' / '))
 const bends=g.createBuffer({label:'Fabric compression relief',size:n*16,usage:storage})
 const [step,wrinkle,fit]=await Promise.all(['clothStep','wrinkleCloth','fitCloth'].map(entryPoint=>g.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint}})))
 const steps=slides.map((v,i)=>bind(g,step,[rest,v,slides[i^1],parameters]))
 const folds=slides.map(v=>bind(g,wrinkle,{0:rest,1:v,3:parameters,5:bends}))
 const fits=bind(g,fit,{0:rest,3:parameters,4:poses,5:bends})
 const at=new vec(),look=new T.Raycaster()
 let quiet=0,wind=false,held=null,warm=0,fade=0,energy=0,time=0,carry=0,last=0,ping=0,slept=true
 const commands=new Float32Array(16),dt=1/120
 function select(camera,u,v,motion){
   const pa=new vec(),pb=new vec(),pc=new vec(),pd=new vec(),tmp=new vec(),coords=new vec(),bs=new T.Box3()
   function warp(p,base,j){
     p.copy(base)
     if(motion)p.add(tmp.fromArray(motion,j*8))
     return p
   }
   look.setFromCamera(new T.Vector2(u*2-1,1-v*2),camera)
   const ray=look.ray
   let limit=5.8,result=null
   for(const {bounds,nodes,w,h,kind,index,offset} of list){
     if(!ray.intersectsBox(motion?bs.copy(bounds).expandByScalar(.392):bounds))continue
     for(let j=0;j<w*(h-1);j++){
       if(j%w===w-1)continue
       const a=warp(pa,nodes[j],offset+j),b=warp(pb,nodes[j+1],offset+j+1)
       const c=warp(pc,nodes[j+w],offset+j+w),d=warp(pd,nodes[j+w+1],offset+j+w+1)
       const first=!!ray.intersectTriangle(a,c,b,false,at)
       if(!first&&!ray.intersectTriangle(c,d,b,false,at))continue
       const dist=ray.origin.distanceTo(at)
       if(dist>=limit)continue
       const movable=vertices[(offset+j)*4+3]>.12
       limit=dist
       let point=at.clone()
       let gx=j%w,gy=Math.floor(j/w)
       if(T.Triangle.getBarycoord(at,first?a:c,first?c:d,b,coords)){
         gx+=first?coords.z:coords.y+coords.z
         gy+=first?coords.y:coords.x+coords.y
         point.copy(first?nodes[j]:nodes[j+w]).multiplyScalar(coords.x)
         point.addScaledVector(first?nodes[j+w]:nodes[j+w+1],coords.y)
         point.addScaledVector(nodes[j+1],coords.z)
       }
       result={point,index,kind,movable,dist,gx,gy,name:fabrics[kind]}
     }
   }
   return result
 }
 function animate(encoder,now){
   if(held&&!wind&&quiet>=1.18)return true
   if(!wind&&!held&&fade<=0.){
     if(!slept){
       for(const slab of slides)encoder.clearBuffer(slab)
       slept=true
     }
     return false
   }
   const delta=last&&now-last<140?range((now-last)/1000,.001,.1):1/60
   if(slept)carry=dt
   last=now;slept=false
   carry+=delta
   const ticks=Math.min(10,Math.floor(carry/dt))
   carry=Math.max(0,Math.min(carry-ticks*dt,dt))
   const span=ticks*dt
   time+=span
   if(held&&!wind)quiet+=span
   if(held||wind)fade=2.86
   else fade=Math.max(0,fade-span)
   energy+=(+wind-energy)*(1-Math.exp(-span*3.8))
   warm=held?Math.min(1,warm+span*9):0
   commands.set([time,energy,dt,wind||held?0:3.6])
   if(held){
     commands.set([...held.point.toArray(),held.index+1],4)
     commands.set([...held.delta.toArray(),warm],8)
     commands.set([held.gx,held.gy,held.kind<=1?.133:held.kind===5?.126:held.kind===2?.081:held.kind===3?.061:.052,1],12)
   }else{
     commands.fill(0,8,12)
     commands[15]=Math.min(1,fade/.53)
   }
   g.queue.writeBuffer(parameters,0,commands)
   const jobs=Math.ceil(n/128)
   const pass=encoder.beginComputePass({label:'Cloth / 120 Hz'})
   pass.setPipeline(step)
   for(let k=0;k<ticks;k++){
      pass.setBindGroup(0,steps[ping]);pass.dispatchWorkgroups(jobs);ping^=1
   }
   pass.setPipeline(wrinkle);pass.setBindGroup(0,folds[ping]);pass.dispatchWorkgroups(jobs)
   pass.setPipeline(fit);pass.setBindGroup(0,fits);pass.dispatchWorkgroups(jobs)
   pass.end()
   return true
 }
 return {
    bindings:{21:poses,22:topology},
    select,animate,poses,
    get moving(){return wind||(held?quiet<1.18:fade>0)},
    get calmGrip(){return held!==null&&!wind&&quiet>=1.18},
    get wind(){return wind},
    get held(){return held},
    gust(on){wind=on;fade=2.86;quiet=0},
    begin(sample,camera){
       const right=new vec().setFromMatrixColumn(camera.matrixWorld,0)
       held={...sample,right,delta:new vec()}
       this.move(0,0)
    },
    move(dx,dy){
       if(!held)return
       quiet=0
       const lateral=held.right.clone().multiplyScalar(range(dx*1.25,-.19,.19))
       const {kind}=held
       if(kind===5){
         // Pull a nearly vertical shawl away from its support, then upward.
         const seat=specs[held.index].name==='TX_reading-wrap'
         const outward=seat?new vec(-.842,.54,0):new vec(0,1,0)
         const reach=range(.049-dy*.411,.023,.137)
         const side=lateral.addScaledVector(outward,-outward.dot(lateral))
         held.delta.copy(outward).multiplyScalar(reach).addScaledVector(side,.19)
         held.delta.z=range(.016-dy*.18,.004,.068)
       }else if(kind<=1){
         held.delta.set(range(lateral.x,-.181,.181),range(.081-dy*.73,-.032,.24),range(.022-dy*.4,-.018,.093))
       }else{
         held.delta.set(lateral.x*.36,lateral.y*.36,range(.038-dy*.77,.004,kind===3?.063:kind===2?.163:.192))
       }
    },
    release(){if(held){fade=2.86;held=null;warm=0}},
    rest(){held=null;wind=false;fade=0;warm=0;energy=0;carry=0;last=0}
 }
}
