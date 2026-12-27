// Published room geometry, relit from the dining counter. Two independent
// scene-linear Cycles fields, no camera colour, depth or screen coordinates.
// Each texel contains an RGBE day sample and an RGBE lamp sample.
const width=[160,80,48,32,16]
const offsets=width.map((_,i)=>6*width.slice(0,i).reduce((s,w)=>s+w*w,0))
const directional=offsets.at(-1)+6*width.at(-1)**2
const count=directional+640*400
const start=288

export async function readCounterLight(signal){
  try{
    const r=await fetch('./counter-v1.bin?v=4',{signal})
    if(!r.ok)throw Error('HTTP '+r.status)
    const data=await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
    const bytes=new Uint8Array(data)
    if(bytes.length!==8+count*8||new DataView(data).getUint32(4,true)!==count||
       new TextDecoder().decode(bytes.subarray(0,4))!=='HDR3')throw Error('餐边反射数据版本不匹配')
    for(let i=11;i<bytes.length;i+=4){
      if(bytes[i]<8||bytes[i]>40)throw Error('餐边光照数据越界')
    }
    return bytes.subarray(8)
  }catch(e){
    if(signal?.aborted)throw e
    console.warn('餐边灯光未载入，继续使用场景光追',e)
    return null
  }
}

// Reuse the existing material storage binding. Both pipelines already
// reach minimum WebGPU texture/buffer counts on portable adapters.
export function lightTail(materials,bytes){
  const padding=start*16-materials.length
  if(padding<16)throw Error('材质槽与局部光照数据重叠')
  const tail=new Float32Array(padding+(bytes?.length??0)/4)
  if(!bytes)return tail
  if(bytes.length!==count*8)throw Error('餐边光照长度不符')
  tail[padding-16]=1
  // The high byte is a biased exponent in [8,40]. The underlying f32
  // lanes are always finite normal numbers, including for black pixels.
  new Uint8Array(tail.buffer,padding*4).set(bytes)
  return tail
}

export const counterWGSL=`
const counterOrigin=vec3f(7.335,-3.170,1.142);
const counterSize=array<u32,5>(${width.map(n=>n+'u').join(',')});
const counterOffset=array<u32,5>(${offsets.map(n=>n+'u').join(',')});
fn counterActive()->bool{return surfaces[${start-1}u].base.r>.5;}
fn counterBounds(p:vec3f)->bool{
  return all(abs(p-vec3f(7.469,-3.42,1.084))<vec3f(.39,.673,.254));
}
fn counterSample(i:u32)->vec3f{
  let a=surfaces[${start}u+(i>>3u)];
  let odd=(i&2u)!=0u;
  let lane=select(select(a.base,a.lamp,odd),select(a.layer,a.config,odd),(i&4u)!=0u);
  let words=bitcast<vec2u>(select(lane.xy,lane.zw,(i&1u)!=0u));
  let scales=exp2(vec2f(words>>vec2u(24u))-vec2f(32.));
  let sky=unpack4x8unorm(words.x).rgb*scales.x;
  let bulb=unpack4x8unorm(words.y).rgb*scales.y;
  // The captured window colour and strength are for a cloudy evening.
  let relative=f.fill.rgb/vec3f(.213894,.248066,.338243);
  return sky*relative+bulb*f.options.y;
}
// Lighting on the countertop and backsplash in world space. The
// albedo, bump, direct sun, reflection and viewing angle remain live.
fn onCounter(id:u32,p:vec3f)->bool{
  if(abs(p.y+3.52)>.905){return false;}
  if(id==41u){return p.z>.875&&p.z<.882&&abs(p.x-7.57)<.217;}
  return id==8u&&abs(p.x-7.734)<.002&&p.z>.880&&p.z<1.541;
}
fn counterSheet(p:vec3f,top:bool)->vec3f{
  let v=select((p.z-.881)/.66,(p.x-7.359)/.421,top);
  let size=vec2f(640.,select(240.,152.,top));
  let tc=vec2f((-2.615-p.y)/1.81,v);
  let pixel=clamp(size*tc-.5,vec2f(0),size-1.0001);
  let ij=vec2u(pixel);let xy=fract(pixel);
  let j=${directional}u+ij.x+(ij.y+select(160u,0u,top))*640u;
  let row=mix(counterSample(j),counterSample(j+1u),xy.x);
  let next=mix(counterSample(j+640u),counterSample(j+641u),xy.x);
  return mix(row,next,xy.y)*select(.898,.768,top);
}
fn counterLevel(side:u32,uv:vec2f,level:u32)->vec3f{
  let res=counterSize[level];
  let p=clamp(uv*f32(res)-.5,vec2f(0),vec2f(f32(res)-1.0001));
  let q=vec2u(p);let t=fract(p);
  let a=counterOffset[level]+(side*res+q.y)*res+q.x;
  return mix(mix(counterSample(a),counterSample(a+1u),t.x),
             mix(counterSample(a+res),counterSample(a+res+1u),t.x),t.y);
}
// Local tangent bases match the six cameras. Faces are ordered +X,-X,
// +Y,-Y,+Z,-Z. Average irradiance is the last level, only for diffuse.
fn incidentLight(d:vec3f,rough:f32)->vec3f{
  let a=abs(d);let dim=max(a.x,max(a.y,a.z));
  var xy=vec2f(0.);var face=0u;
  if(a.x>=max(a.y,a.z)){
    face=select(0u,1u,d.x<0.);xy=vec2f(-sign(d.x)*d.y,d.z);
  }else if(a.y>=a.z){
    face=select(2u,3u,d.y<0.);xy=vec2f(sign(d.y)*d.x,d.z);
  }else{
    face=select(4u,5u,d.z<0.);xy=vec2f(-sign(d.z)*d.x,d.y);
  }
  let tc=xy*(.5/max(dim,.00001))+.5;
  if(rough<0.){return counterLevel(face,tc,4u);}
  let k=select(select(0u,1u,rough>.171),2u,rough>.292);
  let r=array<f32,4>(.047,.171,.292,.435);
  let w=satur((rough-r[k])/(r[k+1u]-r[k]));
  return mix(counterLevel(face,tc,k),counterLevel(face,tc,k+1u),w);
}
fn canister(p:vec3f)->bool{
  return all(abs(p-vec3f(7.554,-3.691,.977))<vec3f(.058,.124,.099));
}
fn jarAxis(y:f32)->vec2f{return vec2f(7.554,select(-3.625,-3.757,y< -3.691));}
`
