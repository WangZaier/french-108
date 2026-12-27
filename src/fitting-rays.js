// A second, rigid tree follows the exported BVH in the same stackless
// address space. Reuse each lathed/mitred source mesh, including its actual
// normals. Cloth refits can continue to address every original triangle.
import {layout} from './joinery.js'
import {brewerPalette} from './espresso.js'
const unit=[65535/12.25,65535/13.5,65535/3.25]
const origin=[-.5,-12.5,-.25]
const firstStyle=114,styleIndex=192,holeIndex=256

// RGB and roughness in scene-linear units, optional emissive RGB and
// metalness. Both the camera and the secondary rays use this palette.
const finishes=[
  [.578,.281,.088,.267,0,0,0,.85],
  [.682,.386,.149,.197,0,0,0,.85],
  [.251,.099,.026,.32,0,0,0,.79],
  [.808,.769,.693,.345],
  [.681,.476,.242,.285,0,0,0,.85],
  [.024,.019,.016,.346,0,0,0,.13],
  [.392,.306,.208,.228,.12,.074,.034,.91],
  [.669,.634,.554,.376,3.82,2.83,1.7,0],
  [.785,.754,.691,.382],
  [.068,.062,.053,.504,0,0,0,.13],
  [.853,.815,.747,.31],
  [.018,.015,.013,.68,0,0,0,.13],
  [.042,.034,.027,.61,0,0,0,.13],
  [.794,.774,.732,.338,2.23,1.55,.9,0],
  [.794,.774,.732,.38,1.29,.89,.5,0],
  ...brewerPalette
]

export function finishTable(base,header){
  if(base.length>styleIndex*16)throw Error('材质槽不匹配')
  const holes=[...header.spots,...header.vents]
  const mt=new Float32Array((holeIndex+holes.length)*16)
  mt.set(base)
  finishes.forEach((data,i)=>{
    const at=16*(styleIndex+i)
    mt.set(data,at)
    mt[at+13]=mt[at+15]=-1
  })
  // These records only contain the location and half-size of a through-cut.
  // Its surrounding optical triangles keep their original plaster material.
  holes.forEach(([x,y],i)=>mt.set(i<header.spots.length?[x,y,.0378,0]:[x,y,.941,.038],16*(holeIndex+i)))
  return mt
}

export function removePriorFittings(binary,header,meta){
  const {source,remove,openings}=header.rays
  if(source.triangles!==meta.triangles||source.nodes!==meta.nodes)throw Error('光追数据版本不符')
  const a=new Uint32Array(binary)
  // Collapse one edge of a retired triangle. Its box stays conservative
  // and the original dynamic indices and their ancestors stay unchanged.
  for(let k=0;k<remove.length;k+=2){
    if(remove[k+1]>meta.triangles)throw Error('旧五金索引越界')
    for(let t=remove[k]*12;t<remove[k+1]*12;t+=12){
      a[t+1]=a[t]
      const z=a[t+3]&65535
      a[t+3]=z|(z<<16)
    }
  }
  openings.forEach((faces,j)=>{
    for(const face of faces){
      const k=12*face+4
      if(((a[k]>>>16)&1023)!==28)throw Error('吊顶孔位与光追数据不匹配')
      a[k]=(a[k]&0xfc00ffff)|0x80000000|((holeIndex+j)<<16)
    }
  })
}

// The two meshes have different tessellations. Paired optical corners
// can reuse their primary sky samples, lamp colour and the four solar
// responses. Keep this separate from the dynamic cloth and water tail.
export function installReflectedLight({header,payload},facets,meta){
  const [start,faces,count]=header.rays.field
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(faces)||!Number.isSafeInteger(count)||
     start<0||faces<=0||count<=0||4*(start+4*faces+5*count)!==payload.length){
    throw Error('反射光照文件不完整')
  }
  const src=new Uint32Array(payload.buffer,payload.byteOffset+start*4)
  const dst=new Uint32Array(facets)
  const at=faces*4,sites=new Uint32Array(faces)
  let face=0
  for(let i=0;i<faces;i++){
    face+=src[i]
    if(face>=meta.triangles||(i&&!src[i]))throw Error('反射光照面索引越界')
    sites[i]=face
    const address=12*face+8
    for(let j=0;j<3;j++){
      const entry=src[(1+j)*faces+i]
      if(entry>=count)throw Error('反射光照采样越界')
      dst[address+j]=src[at+entry]
    }
    // This bit is outside the old RGB24 irradiance. It selects the new
    // per-corner field without changing the material or UV packing.
    dst[address+3]=0x80000000
  }
  return {count,write(sky,base){
    sky.set(src.subarray(at+count),4*base)
    for(let i=0;i<faces;i++){
      const p=4*sites[i]
      sky[p]=base+src[faces+i]
      sky[p+1]=base+src[2*faces+i]
      sky[p+2]=base+src[3*faces+i]
      sky[p+3]=0
    }
  }}
}

// Median split once per profile, not once per instance. Children precede
// the skip target, like the flattened world-space BVH read by the tracer.
function split(items,limit){
  const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity]
  for(const item of items)for(let j=0;j<3;j++){
    lo[j]=Math.min(lo[j],item.lo[j]);hi[j]=Math.max(hi[j],item.hi[j])
  }
  if(items.length<=limit)return {lo,hi,items,n:1}
  let axis=0
  for(let j=1;j<3;j++)if(hi[j]-lo[j]>hi[axis]-lo[axis])axis=j
  items.sort((a,b)=>(a.lo[axis]+a.hi[axis])-(b.lo[axis]+b.hi[axis]))
  const mid=items.length>>1
  const left=split(items.slice(0,mid),limit),right=split(items.slice(mid),limit)
  return {lo,hi,left,right,n:1+left.n+right.n}
}

function geometry({raw,ids,scale}){
  const v=new Int16Array(raw),list=[]
  for(let j=0;j<ids.length;j+=3){
    const i0=ids[j]*24,i1=ids[j+1]*24,i2=ids[j+2]*24
    const lo=[],hi=[]
    for(let k=0;k<3;k++){
      lo.push(Math.min(v[i0+k],v[i1+k],v[i2+k])*scale)
      hi.push(Math.max(v[i0+k],v[i1+k],v[i2+k])*scale)
    }
    list.push({lo,hi,i0,i1,i2})
  }
  return split(list,6)
}
function encodePoint(x,i){return Math.round((x-origin[i])*unit[i])}
const oct=(v,i)=>(v[i+4]&65535)|(v[i+5]<<16)
const encodeIrradiance=n=>Math.round(255*Math.min(1,n/5)**.45)
const pack=(a,k,g)=>encodeIrradiance(a[k]*g)|(encodeIrradiance(a[k+1]*g)<<8)|(encodeIrradiance(a[k+2]*g)<<16)
const season=(a,k)=>a[k]|(a[k+1]<<8)|(a[k+2]<<16)

export function fixtureTree(fixtures,header,meta){
  const instances=[]
  let triangles=0,subnodes=0
  const samples=header.lighting
  for(const source of fixtures.batches){
    const batch=source.optical?{...source,...source.optical}:source
    const model=geometry(batch)
    for(let j=0;j<batch.instances;j++){
      const id=batch.slot+j
      const offset=Array.from(fixtures.values.subarray(4*id,4*id+3))
      const loc=q=>q.map((v,k)=>v+offset[k])
      instances.push({lo:loc(model.lo),hi:loc(model.hi),offset,id,batch,model})
      triangles+=batch.ids.length/3
      subnodes+=model.n
    }
  }
  const root=split(instances,1)
  const nodes=root.n-instances.length+subnodes
  const tree=new Uint32Array(nodes*4),facets=new Uint32Array(triangles*12)
  const fields=new Uint32Array(triangles*4),sun=new Uint32Array(triangles*4)
  let cursor=0,face=0
  function visit(q,obj){
    if(!obj&&q.items){emit(q.items[0]);return}
    const here=4*cursor++
    const offset=obj?.offset
    for(let k=0;k<3;k++){
      const t=offset?offset[k]:0
      const l=encodePoint(q.lo[k]+t,k),h=encodePoint(q.hi[k]+t,k)
      tree[here+k]=Math.max(0,l-1)|(Math.min(65535,h+1)<<16)
    }
    if(!q.items){
      visit(q.left,obj);visit(q.right,obj)
      tree[here+3]=meta.nodes+cursor
      return
    }
    tree[here+3]=(q.items.length<<24)|(meta.triangles+face)
    const {v,xy,z,light,sky,electric}=obj
    for(const {i0:a,i1:b,i2:c} of q.items){
      const f=face*12,u=face*4
      const style=v[a+3]>>>8&255
      facets[f]=xy[a];facets[f+1]=xy[b];facets[f+2]=xy[c]
      facets[f+3]=z[a]|(z[b]<<16)
      facets[f+4]=z[c]|((styleIndex+style-firstStyle)<<16)
      facets[f+8]=sky[a];facets[f+9]=sky[b];facets[f+10]=sky[c]
      facets[f+11]=electric[a]
      fields[u]=oct(v,a);fields[u+1]=oct(v,b);fields[u+2]=oct(v,c)
      // No texture derivatives on the constant secondary material.
      fields[u+3]=0x3c003c00
      sun[u]=season(light,8);sun[u+1]=season(light,11)
      sun[u+2]=season(light,14);sun[u+3]=season(light,17)
      face++
    }
  }
  // Reuse scratch storage for the largest profile. Index by the packed
  // vertex offset so optical normals and primary vertices cannot drift.
  const capacity=Math.max(...fixtures.batches.map(b=>b.raw.byteLength/2))
  const xy=new Uint32Array(capacity),z=new Uint16Array(capacity)
  const sky=new Uint32Array(capacity),electric=new Uint32Array(capacity)
  function emit(obj){
    const {batch,id,offset}=obj
    const v=new Int16Array(batch.raw),bytes=new Uint8Array(batch.raw)
    const ib=id-layout.sections
    const start=(layout.sections+instances.length+6*ib)*4
    for(let a=0;a<v.length;a+=24){
      const x=encodePoint(v[a]*batch.scale+offset[0],0)
      const y=encodePoint(v[a+1]*batch.scale+offset[1],1)
      xy[a]=x|(y<<16);z[a]=encodePoint(v[a+2]*batch.scale+offset[2],2)
      const gain=bytes[a*2+20]/160
      const style=v[a+3]>>>8&255
      const opal=style===127||style===128
      sky[a]=pack(fixtures.values,start,gain*(opal?.48:1))
      electric[a]=pack(fixtures.values,start+4,gain*(opal?.066:1))
    }
    Object.assign(obj,{v,xy,z,light:samples[ib],sky,electric})
    visit(obj.model,obj)
  }
  visit(root,null)
  if(cursor!==nodes||face!==triangles||meta.nodes+nodes>=0x1000000)throw Error('细部光追空间索引错误')
  return {tree,facets,fields,sun,triangles,nodes}
}
