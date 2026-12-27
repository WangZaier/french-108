// French108 v1.0.0 uses one world space, in metres. Preserve the authored
// lighting, cloth bindings and the original vertex numbering on both targets.
// The small offline corrections are produced by tools/make_finish.py.
import {brewStation,brewerSlots} from './espresso.js'
export const layout={sections:241, knobs:94, lights:17, vents:2, globes:10}
const {sections,knobs,lights,vents,globes}=layout
const mounts=knobs+lights+vents
const count=mounts+globes+3
const kinds={
  brass:114, bead:115, antique:116, porcelain:117, champagne:118, shadow:119,
  cone:120, lens:121, satin:122, graphite:123, edge:124, recessed:125, gasket:126, opal:127,
  dome:128,...brewerSlots
}
const slot={brass:14,bead:14,antique:15,porcelain:5,champagne:14,shadow:6,cone:31,
            lens:32,satin:5,graphite:6,edge:5,recessed:6,gasket:6,opal:32,dome:32}

export async function readJoinery(signal){
  const response=await fetch('./joinery-v1.bin?v=7',{signal})
  if(!response.ok)throw Error('缺少细部构件文件（'+response.status+'）')
  const binary=await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
  const bytes=new Uint8Array(binary)
  const length=new DataView(binary).getUint32(0,true)
  if(length>bytes.length-4||length%4!==0)throw Error('细部构件文件不完整')
  const header=JSON.parse(new TextDecoder().decode(bytes.subarray(4,4+length)))
  const payload=bytes.subarray(4+length)
  if(header.meshCount!==sections||header.knobs.length!==knobs||header.spots.length!==lights||
     header.vents.length!==vents||header.globes?.length!==globes||
     header.lighting.length!==count||!header.rays||header.shade?.length!==1||
     header.arch?.length!==1||header.coffee?.length!==1||header.rays.field?.length!==3)throw Error('细部构件与房间不匹配')
  return {header,payload}
}

// The first 241 transforms remain unchanged. Instanced hardware follows,
// then the separate sky, lamp and four directional indirect-light triples.
export function instanceTable(mesh,{header}){
  if(mesh.length!==sections)throw Error('场景分块与精修数据不匹配')
  const values=mesh.flatMap(d=>[...d.center,d.scale])
  const positions=header.knobs.map(d=>d.slice(2)).concat(header.spots,header.vents,header.globes,header.shade,header.arch,header.coffee)
  // Coordinate precision and conservative half extents in metres.
  const profile={
    knob:[0,-1,.0000015,.05,.05,.05], spot:[2,-1,.0000015,.05,.05,.05],
    grille:[2,-1,.000030,.969,.094,.046], globe:[2,-1,.000003,.075,.075,.075],
    shade:[2,-1,.000006,.176,.176,.106], arch:[1,1,.000012,.365,.011,.365],
    coffee:[0,-1,.000010,.305,.318,.242]
  }
  const batches=[]
  for(let i=0;i<count;i++){
    const part=i<knobs?'knob':i<knobs+lights?'spot':i<mounts?'grille':
      i<mounts+globes?'globe':['shade','arch','coffee'][i-mounts-globes]
    const [axis,sign]=header.knobs[i]??profile[part]
    const [,,scale,...half]=profile[part]
    const at=positions[i]
    values.push(...at,scale)
    let batch=batches.at(-1)
    if(!batch||batch.part!==part||batch.axis!==axis||batch.sign!==sign||part==='grille'){
      batch={part,axis,sign,scale,flap:at[1]<-8?-1:1,slot:sections+i,instances:0,min:[Infinity,Infinity,Infinity],max:[-Infinity,-Infinity,-Infinity]}
      batches.push(batch)
    }
    for(let k=0;k<3;k++){
      batch.min[k]=Math.min(batch.min[k],at[k]-half[k])
      batch.max[k]=Math.max(batch.max[k],at[k]+half[k])
    }
    batch.instances++
  }
  for(const samples of header.lighting){
    const add=(i,gamma,strength)=>values.push(...samples.slice(i,i+3).map(b=>strength*(b/255)**gamma),0)
    add(0,2.222222,2.40964)
    add(4,2.222222,1.81818)
    for(let j=0;j<4;j++)add(8+j*3,2,1)
  }
  for(const b of batches){
    Object.assign(b,generate(b))
    // The 94 turnings share a profile. Secondary rays see the very same
    // beads and normals, sampled on alternate meridians (sagitta <0.14 mm).
    // Keep all 48 meridians for the primary and sun passes.
    if(b.part==='knob')b.optical=generate(b,24)
  }
  return {batches,values:new Float32Array(values)}
}

// Patch the lighting attributes before unmapping, leaving UVs, normals and
// positional data intact. Discard the old fittings in the index stream only.
export function fitSection({header,payload},desc,dst,indices){
  const patch=header.chunks[desc.file]
  if(!patch)return indices
  const [start,n,ranges,vertexCount,indexCount]=patch
  if(desc.n!==vertexCount||desc.i!==indexCount||4*start+n*24>payload.length){
    throw Error('房间细节索引不匹配 '+desc.file)
  }
  if(n){
    const keys=new Uint32Array(payload.buffer,payload.byteOffset+4*start,n)
    const bytes=new Uint8Array(dst.buffer,dst.byteOffset,dst.byteLength)
    const begin=4*(start+n)
    // Byte-wise residuals, laid out by channel in the overlay.
    for(let i=0;i<n;i++){
      const key=keys[i],base=(key&0xffffff)*48
      if(base>=bytes.length)throw Error('材质细节索引越界 '+desc.file)
      bytes[base+7]=key>>>24
      let pos=begin+i
      for(let j=20;j<28;j++,pos+=n)bytes[base+j]+=payload[pos]
      for(let j=36;j<48;j++,pos+=n)bytes[base+j]+=payload[pos]
    }
  }
  let source=0,target=0
  for(let k=0;k<ranges.length;k+=2){
    const a=ranges[k],b=ranges[k+1]
    if(a<source||b<a||b>indices.length||a%3||b%3)throw Error('五金网格分段错误')
    if(source!==target)indices.copyWithin(target,source,a)
    target+=a-source
    source=b
  }
  if(!source)return indices
  indices.copyWithin(target,source)
  return indices.subarray(0,target+indices.length-source)
}

const TAU=2*Math.PI
const normal=(x,y,z)=>{
  const w=Math.hypot(x,y,z)||1
  return [x/w,y/w,z/w]
}
function octahedral(x,y,z){
  const sum=Math.abs(x)+Math.abs(y)+Math.abs(z)||1
  const u=x/sum,v=y/sum
  const a=z>=0?u:(1-Math.abs(v))*(u<0?-1:1)
  const b=z>=0?v:(1-Math.abs(u))*(v<0?-1:1)
  return [Math.round(32767*a),Math.round(32767*b)]
}

// A profile is traced from its back face to the visible centre. Only short
// bends share normals, so even a narrow turned bead catches a distinct highlight.
function lathe(builder,profile,steps){
  const faces=profile.slice(1).map(([r,z],i)=>normal(z-profile[i][1],profile[i][0]-r,0))
  const soft=(i,j)=>{
    const a=faces[i],b=faces[j]
    return b&&a[0]*b[0]+a[1]*b[1]>.58?normal(a[0]+b[0],a[1]+b[1],0):a
  }
  for(let i=0;i<faces.length;i++){
    const [r,z]=profile[i], [rr,zz,material,gain=1]=profile[i+1]
    if(Math.abs(r-rr)+Math.abs(z-zz)<1e-6)continue
    const ni=soft(i,i-1),nj=soft(i,i+1)
    let a,b
    for(let j=0;j<=steps;j++){
      const u=j/steps,cs=Math.cos(u*TAU),sn=Math.sin(u*TAU)
      const h=builder.add([r*cs,r*sn,z],[ni[0]*cs,ni[0]*sn,ni[1]],material,gain,u,r*.001)
      const k=builder.add([rr*cs,rr*sn,zz],[nj[0]*cs,nj[0]*sn,nj[1]],material,gain,u,rr*.001)
      if(j){
        if(r)builder.ids.push(a,h,b)
        if(rr)builder.ids.push(h,k,b)
      }
      a=h;b=k
    }
  }
}
function turnKnob(b,steps){
  // 32 mm turned, lightly aged brass. The foot passes into the front by
  // 2.1 mm to meet both shallow applied beads and the inset wardrobe doors.
  lathe(b,[
    [0,-2.1],[13.35,-2.1,'antique'],[13.35,.08,'antique',.52],
    [13.08,.52,'antique',.63],[12.55,.87,'bead'],[12.02,.96,'bead'],
    [11.87,1.35,'antique',.6],[11.35,1.93,'brass'],[10.96,2.32,'bead'],
    [10.3,2.47,'brass'],[8.8,2.47,'brass'],[8.4,2.06,'antique',.46],
    [7.9,2.06,'antique',.35],[7.52,2.8,'bead'],[7.52,3.9,'brass'],
    [7.17,4.7,'brass'],[6.44,5.14,'brass'],[5.8,5.2,'antique',.76],
    [5.65,6.5,'brass'],[4.65,10.4,'antique',.76],[4.56,12.5,'brass',.72],
    [4.94,14.5,'brass',.72],[6.22,15.32,'brass'],[6.74,16.06,'bead'],
    [6.6,16.85,'brass'],[7.82,17.16,'antique'],[10.93,18.02,'brass'],
    [13.4,19.34,'brass'],[15.08,21.21,'brass'],[15.86,23.41,'brass'],
    [16,24.84,'brass'],[15.82,25.35,'bead'],[15.42,25.92,'antique',.55],
    [15.74,26.38,'bead'],[15.97,27.04,'brass'],[15.91,28.37,'brass'],
    [15.37,30.92,'brass'],[14.17,33.05,'brass'],[12.55,34.88,'brass'],
    [10.5,36.16,'brass'],[8.12,37.1,'brass'],[5.64,37.8,'brass'],
    [3.1,38.14,'brass'],[0,38.27,'brass']
  ],steps)
}
function downlight(b){
  // 86 mm flush surround, cut ceiling, recessed baffle and frosted optic.
  // Positive axial distance is down, towards the room.
  lathe(b,[
    [0,-26],[37,-26,'shadow'],[37,-1.8,'shadow',.34],
    [42.3,-.58,'gasket',.33],[43.05,-.12,'gasket',.36],[43.05,.48,'gasket',.48],
    [42.73,.91,'porcelain'],[42.49,1.76,'porcelain'],[41.99,2.14,'porcelain'],
    [41.13,2.34,'porcelain'],[38.01,2.34,'porcelain'],[37.34,2.21,'porcelain'],
    [36.95,1.78,'porcelain'],[36.7,1.21,'gasket'],[36.34,1.19,'shadow'],
    [36.04,1.94,'champagne'],[35.57,2.27,'champagne'],[34.62,2.25,'champagne'],
    [34.08,2.08,'champagne'],[33.48,1.48,'champagne'],[33.12,.4,'shadow'],
    [32.85,-1.55,'shadow'],[31.1,-3.89,'shadow'],[28.76,-6.07,'cone'],
    [26.15,-9.62,'cone'],[24.74,-11.68,'cone'],[24.18,-12.3,'champagne'],
    [23.48,-12.88,'champagne'],[23.26,-14.0,'shadow'],[22.37,-14.17,'shadow'],
    [22.21,-13.75,'lens'],[21.81,-13.3,'lens'],[19.5,-12.96,'lens'],
    [15,-12.39,'lens'],[9.5,-12.05,'lens'],[4.77,-11.86,'lens'],[0,-11.78,'lens']
  ],48)
}

// Profiles in millimetres. The four mitres are continuous even when seen
// along the surface. A normal belongs to one bevel, never the adjoining face.
function mill(b){
  const quad=(p,q,r,s,material,gain=1)=>{
    const u=q.map((c,k)=>c-p[k]),v=s.map((c,k)=>c-p[k])
    const n=normal(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0])
    const base=[p,q,r,s].map(a=>b.add(a,n,material,gain,a[0]*.001,a[1]*.001))
    b.ids.push(base[0],base[1],base[2],base[0],base[2],base[3])
  }
  function rim(profile,cx=0,cy=0,radius=0){
    const loop=([x,y,z])=>{
      const ring=[]
      const r=Math.min(radius,x,y)
      const steps=r>0?6:0
      for(let k=0;k<4;k++){
        for(let j=0;j<=steps;j++){
          const a=TAU*(k+j/(steps||1))*.25
          ring.push([cx+(k===1||k===2?-1:1)*(x-r)+Math.cos(a)*r,
                     cy+(k<2?1:-1)*(y-r)+Math.sin(a)*r,z])
        }
      }
      return ring
    }
    let from=loop(profile[0])
    for(const level of profile.slice(1)){
      const to=loop(level)
      for(let j=0;j<from.length;j++){
        const k=(j+1)%from.length
        quad(from[j],from[k],to[k],to[j],level[3],level[4])
      }
      from=to
    }
  }
  const surface=(x1,y1,x2,y2,z,m,g)=>quad([x1,y1,z],[x2,y1,z],[x2,y2,z],[x1,y2,z],m,g)
  return {quad,rim,surface}
}

function grille(b){
  // Two narrow slots in a plaster-in flange. The two end plates, recessed
  // directional blades and plenum are visible at different viewing angles.
  const {quad,rim,surface}=mill(b)
  rim([[937,34,-31],[937,34,-1,'recessed',.16],[946,43,-.36,'gasket',.42],
    [946,43,.06,'gasket',.35],[945.55,42.55,.38,'satin',.79],
    [944.8,41.8,.87,'edge',1.01],[944.4,41.4,1.06,'edge'],
    [937.8,34.8,1.06,'porcelain'],[936.77,33.77,.81,'edge',.97],
    [935.71,32.71,.18,'satin',.92],[934.46,31.46,-1.78,'satin',.7],
    [933.65,30.65,-4.24,'satin',.43],[933.62,30.62,-6.6,'graphite',.44],
    [933.5,30.5,-32,'recessed',.31]],0,0,3.3)
  surface(-937,-35,937,35,-31.9,'recessed',.19)
  // One rounded, lacquered centre web. It seats in the end plates, with
  // the black blade hinge hidden behind it rather than laid over the slots.
  const extrude=(section,x=934.9)=>{
    for(let i=0;i<section.length;i++){
      const [y,z]=section[i], [y2,z2,m,g]=section[(i+1)%section.length]
      quad([-x,y,z],[x,y,z],[x,y2,z2],[-x,y2,z2],m,g)
    }
  }
  extrude([[-7.1,-29,'recessed',.22],[-7.1,-6.4,'graphite',.55],
    [-9.12,-3.9,'satin',.53],[-9.12,-1.55,'satin',.72],[-8.8,-.65,'edge',.89],
    [-8.2,-.25,'edge',1.02],[-7.1,-.14,'satin'],[7.1,-.14,'satin'],
    [8.2,-.25,'edge'],[8.8,-.65,'edge',.93],[9.12,-1.55,'satin',.76],
    [9.12,-3.9,'satin',.62],[7.1,-6.4,'graphite',.53],[7.1,-29,'recessed',.26]])
  for(const side of [-1,1]){
    const y=side*19.8,k=b.flap
    extrude([[y-8.3*k,-22.6,'recessed',.29],[y+6.5*k,-12.1,'graphite',.57],
      [y+7.9*k,-11.91,'graphite',.75],[y+8.2*k,-12.5,'graphite',.54],
      [y-7.7*k,-24.3,'recessed',.25]])
  }
}

function pendant(b){
  // The original brass cap still holds the opal shade. The lower face
  // of this small ferrule rolls inward to meet the surface of the glass.
  lathe(b,[[37,-68],[39,-67.4,'antique'],[39.9,-66.9,'brass'],
    [40.4,-66.3,'bead'],[40.4,-65.1,'brass'],[39.8,-64.5,'antique'],
    [39.8,-63.8,'antique'],[41.1,-63.25,'brass'],[41.7,-62.6,'bead'],
    [41.95,-61.85,'brass'],[41.7,-61.3,'antique'],[39,-61,'antique']],64)
  const profile=[]
  for(let i=0;i<=40;i++){
    const a=Math.PI*i/40
    profile.push([i===40?0:74*Math.sin(a),-74*Math.cos(a),'opal'])
  }
  lathe(b,profile,64)
}

function diningShade(b){
  // Tangent-continuous opal bowl on the existing suspension and lower
  // diffuser. Rolled brass around the glass lip, dimensions in mm.
  const bowl=[[0,-102.5],[44,-102.5,'dome'],[60,-99.5,'dome'],[76,-94.8,'dome'],
    [92,-88.2,'dome'],[107,-80.1,'dome'],[121,-70,'dome'],[133,-58.5,'dome'],
    [144,-45.5,'dome'],[153,-31.7,'dome'],[160.5,-17.6,'dome'],[166,-3,'dome'],
    [170.4,12.6,'dome'],[173,28,'dome'],[174,43.2,'dome'],[173.6,58.8,'dome'],
    [171.4,71.4,'dome'],[166.6,82.5,'dome'],[160.2,91.2,'dome'],[152.7,97,'dome'],
    [144.2,100.4,'dome'],[135.4,102.1,'dome'],[130.6,102.3,'dome'],
    [130,103.9,'bead'],[129.1,104.5,'brass'],[125.1,104.5,'brass'],
    [124,103.7,'antique'],[123.7,100.4,'antique']]
  lathe(b,bowl,56)
}

function archHead(b){
  // Tuck the curved head between the black inner glazing bead and the
  // two rectangular jambs. The spring points sit inside the cross rail.
  const profile=[[329,-6.4,.46],[333,-3.1,.68],[334.4,-2.55,.82],[361,-2.55,.77]]
  for(let i=1;i<profile.length;i++){
    const [r,d,g]=profile[i-1], [s,e,h]=profile[i]
    let a,c
    for(let k=0;k<=64;k++){
      const u=k/64, angle=Math.PI*u, x=Math.cos(angle), y=Math.sin(angle)
      const n=normal((d-e)*x,(d-e)*y,s-r)
      const j=b.add([r*x,r*y-2,d],n,'shadow',g,u,r*.001)
      const l=b.add([s*x,s*y-2,e],n,'shadow',h,u,s*.001)
      if(k)b.ids.push(a,c,j,j,c,l)
      a=j;c=l
    }
  }
}

function generate(batch,steps=48){
  // GPU vertex format shared with the house. Front points out from a door
  // or down from the ceiling, and UV coordinates are object-relative.
  const {axis,sign,scale}=batch
  const orient=([x,y,z])=>axis===0?[z*sign,x*sign,y]:axis===1?[-x*sign,z*sign,y]:[x,-y,-z]
  const vertices=[],ids=[]
  const add=(point,n,key,occlusion,u,v)=>{
    const i=vertices.length
    if(!Object.hasOwn(kinds,key))throw Error('未知材质 '+key)
    vertices.push([orient(point),orient(n),(slot[key]??6)+256*kinds[key],occlusion,u,v])
    return i
  }
  const builder={add,ids,flap:batch.flap??1}
  if(batch.part==='knob')turnKnob(builder,steps)
  else if(batch.part==='spot')downlight(builder)
  else if(batch.part==='globe')pendant(builder)
  else if(batch.part==='shade')diningShade(builder)
  else if(batch.part==='arch')archHead(builder)
  else if(batch.part==='coffee')brewStation(builder,lathe)
  else grille(builder)
  const raw=new ArrayBuffer(vertices.length*48)
  const sc=new Int16Array(raw),uv=new Float32Array(raw),bytes=new Uint8Array(raw)
  for(let i=0;i<vertices.length;i++){
    const [p,n,mid,strength,u,v]=vertices[i]
    const xyz=p.map(x=>Math.round(x*.001/scale))
    if(xyz.some(x=>Math.abs(x)>32767))throw Error('五金模型超出局部坐标精度')
    sc.set([...xyz,mid,...octahedral(...n)],i*24)
    uv[i*12+3]=u;uv[i*12+4]=v
    bytes[i*48+20]=Math.max(0,Math.min(255,Math.round(strength*160)))
  }
  return {raw,ids:new Uint32Array(ids)}
}

export function fitHardware(batches,append){
  for(const batch of batches){
    const {raw,ids}=batch
    append(batch,raw,ids)
  }
}

// Original scene slots are followed by the rigid fixtures, then their
// six separate RGB illumination records. No extra sampled texture, storage
// binding or per-frame upload is needed, even on a baseline WebGPU adapter.
export const joineryWGSL=`
const firstMount=${sections}u;
const knobCount=${knobs}u;
const lastSpot=${knobs+lights}u;
const mountCount=${mounts}u;
const fixtureCount=${count}u;

// A shadow at the attachment is reconstructed per surface fragment, not
// linearly interpolated through the long triangles of a lacquered stile.
fn seating(index:u32,world:vec3f,normal:vec3f)->f32{
  if(index==0u||index>mountCount){return 1.;}
  let offset=world-offsets[firstMount+index-1u].xyz;
  if(index<=knobCount){
    let planar=offset-normal*dot(offset,normal);
    let radius=length(planar);
    let collar=1.-smoothstep(.0122,.0156,radius);
    let ao=1.-smoothstep(.012,.026,radius);
    let shadow=1.-smoothstep(.010,.038,length(planar+vec3f(.0,.0,.005)));
    return 1.-.285*collar-.121*ao-.060*shadow;
  }
  if(index<=lastSpot){
    let r=length(offset.xy);
    if(r<.0378){discard;}
    return .88+.12*smoothstep(.042,.048,r);
  }
  let edge=abs(offset.xy)-vec2f(.938,.035);
  let distance=length(max(edge,vec2f(0.)))+min(max(edge.x,edge.y),0.)-.003;
  if(distance<0.){discard;}
  return .89+.11*smoothstep(.004,.0085,distance);
}

// Author-controlled finishes on the new mechanical profiles. Colours are
// scene-linear. Fine turning and brushed bands are filtered by the footprint.
fn fittingCoat(style:u32,uv:vec2f,area:f32)->vec4f{
  let band=1.-smoothstep(.00015,.00105,area);
  let lathe=fleck(uv*vec2f(9.,4150.))*band;
  let drag=fleck(uv*vec2f(7.,2350.))*band;
  let c=surfaces[192u+style-114u].base;
  switch style {
    case 114u:{return vec4f(c.rgb*(1.+.041*lathe),c.w+.045*lathe);}
    case 118u:{return vec4f(c.rgb,c.w+.068*lathe);}
    case 120u:{return vec4f(c.rgb,c.w+.043*lathe);}
    case 122u:{return vec4f(c.rgb*(1.+.025*drag),c.w+.047*drag);}
    default:{return c;}
  }
}
`
