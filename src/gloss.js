import {frameBlock,layoutBlock,triangleBlock} from './daylight.js'
import {wetOptics,rainPass} from './raindrop.js'
const colorResponse=`
fn film(x:vec3f)->vec3f{
 let ac=mat3x3f(vec3f(.842479,.042328,.042375),vec3f(.078434,.878469,.078434),vec3f(.079223,.079166,.879142))*(x*f.options.x*exp2(eyeMeter.x));
 let q=clamp((log2(max(ac,vec3f(1.e-7)))+vec3f(12.47393))/16.5,vec3f(0.),vec3f(1.));
 let t=q*q;
 var a=15.5*t*t*t-40.14*t*t*q+31.96*t*t-6.868*t*q+.4298*t+.1191*q-vec3f(.00232);
 a=clamp((a-vec3f(.49))*1.144+vec3f(.49),vec3f(0.),vec3f(1.));
 a=mat3x3f(vec3f(1.196879,-.052896,-.052969),vec3f(-.09802,1.1519,-.09804),vec3f(-.099029,-.09896,1.15107))*a;
 return clamp(mix(vec3f(dot(a,vec3f(.213,.715,.072))),a,1.015),vec3f(0.),vec3f(1.));
}
`
// A compute workgroup traces 8 by 8 camera hits. The stackless tree has a skip
// address on each inner node. Its content includes geometry outside the viewport.
// Meter linear radiance and the central depth entirely on the WebGPU device.
// The first camera sample is pinhole. Its focus stays fixed while integrating
// a stationary lens so the accumulated image cannot ghost as focus changes.
export const meterWGSL=frameBlock+`
@group(0) @binding(1) var lightTex:texture_2d<f32>;
@group(0) @binding(2) var hitTex:texture_2d<f32>;
@group(0) @binding(3) var<storage,read_write> state:vec4f;
var<workgroup> sums:array<vec4f,256>;
@compute @workgroup_size(16,16)
fn meter(@builtin(local_invocation_id) position:vec3u, @builtin(local_invocation_index) idx:u32){
 let q=(vec2f(position.xy)+.5)/16.;
 let xy=vec2i(q*f.extent.xy);
 let g=textureLoad(hitTex,xy,0);
 let light=textureLoad(lightTex,xy,0).rgb*f.options.x*exp2(-f.optical.x);
 let ev=log2(clamp(dot(light,vec3f(.2126,.7152,.0722)),.018,1.78));
 let delta=q-vec2f(.5);
 let weight=(1.-dot(delta,delta)*1.28)*select(.21,1.,g.w>.01);
 let center=textureLoad(hitTex,vec2i((.5+delta*vec2f(.112,.13))*f.extent.xy),0).w;
 let depthWeight=select(0.,exp(-8.*dot(delta,delta)),center>.07);
 sums[idx]=vec4f(ev*weight,weight,depthWeight/clamp(center,.16,32.),depthWeight);
 workgroupBarrier();
 for(var stride=128u;stride>0u;stride>>=1u){
   if(idx<stride){sums[idx]+=sums[idx+stride];}
   workgroupBarrier();
 }
 if(idx==0u){
   let sum=sums[0];
   // Small exposure corrections prevent a white cupboard, a dark door
   // or a bright window entering the frame from dimming the whole room.
   let goal=clamp((-2.29-sum.x/max(sum.y,.01))*.17,-.145,.29);
   let computed=clamp(sum.w/max(sum.z,.002),.21,26.);
   let focus=select(select(12.,computed,sum.w>1.),f.optical.z,f.optical.z>.02);
   let instant=f.optical.y>.5||state.z<.01||f.camera.w<.5;
   let rate=select(1.-exp(-f.camera.x*select(2.91,4.0,goal<state.x)),1.,instant);
   let speed=select(1.-exp(-f.camera.x*7.4),1.,instant||f.mode.x<.5);
   let fd=select(state.y,mix(state.y,focus,speed),f.options.z<.5||instant);
   state=vec4f(mix(state.x,goal,rate),fd,1.,goal);
 }
}
`

export const reflectionShader=frameBlock+layoutBlock+`
@group(0) @binding(6) var<storage,read> boxes:array<vec4u>;
@group(0) @binding(7) var<storage,read> facetsA:array<vec4u>;
@group(0) @binding(8) var<storage,read> facetsB:array<vec4u>;
@group(0) @binding(9) var pointMap:texture_2d<f32>;
@group(0) @binding(10) var weightMap:texture_2d<f32>;
@group(0) @binding(11) var lastSpec:texture_2d<f32>;
@group(0) @binding(12) var nextSpec:texture_storage_2d<rgba16float,write>;

@group(0) @binding(13) var diffuseMap:texture_2d<f32>;
@group(0) @binding(14) var primaryMap:texture_2d<f32>;
const metric=vec3f(12.25,13.5,3.25)/65535.;
const origin=vec3f(-.5,-12.5,-.25);
const tau=6.28318530718;
fn facet(i:u32)->vec4u{
 if(i<f.limits.y){return facetsA[i];}
 return facetsB[i-f.limits.y];
}
fn noise(p:vec2f)->f32{
  var a=fract(p.xyx*vec3f(.1031,.1030,.0973));
  a+=vec3f(dot(a,a.yzx+vec3f(33.33)));
  return fract((a.x+a.y)*a.z);
}
fn unpackLight(v:u32)->vec3f{
 return 5.*pow(unpack4x8unorm(v).xyz,vec3f(2.222222));
}
fn posOf(a:u32,z:u32)->vec3f{
 return vec3f(f32(a&65535u),f32(a>>16u),f32(z))*metric+origin;
}
struct RayFinish{layers:vec4f, tint:vec4f, base:vec4f, gloss:vec4f}
@group(0) @binding(16) var color1:texture_2d_array<f32>;
@group(0) @binding(17) var color2:texture_2d_array<f32>;
@group(0) @binding(18) var color4:texture_2d_array<f32>;
@group(0) @binding(19) var<storage,read> rayCoats:array<RayFinish>;
@group(0) @binding(20) var priorResolve:texture_2d<f32>;
@group(0) @binding(21) var previousActivity:texture_2d<f32>;
// Match the author normals and metric texture density at a ray hit.
// Three octahedrally packed vertex normals and the two principal UV rates.
@group(0) @binding(22) var<storage,read> fields:array<vec4u>;
@group(0) @binding(23) var color8:texture_2d_array<f32>;
@group(0) @binding(24) var normals4:texture_2d_array<f32>;
@group(0) @binding(25) var normals8:texture_2d_array<f32>;
@group(0) @binding(26) var colorCloth:texture_2d_array<f32>;
@group(0) @binding(27) var<storage,read> sunlight:array<vec4u>;
fn uvScale(m:vec4u)->f32{return f32(1u<<((m.x>>26u)&31u));}
fn materialOf(m:vec4u)->u32{
 let id=(m.x>>16u)&1023u;
 return select(id,28u,id>=256u);
}
fn hitUV(m:vec4u,b:vec3f)->vec2f{
  return unpack2x16unorm(m.y)+(unpack2x16snorm(m.z)*b.y+unpack2x16snorm(m.w)*b.z)*uvScale(m);
}
fn unpackN(bits:u32)->vec3f{
  let a=unpack2x16snorm(bits);
  let z=1.-abs(a.x)-abs(a.y);
  let xy=a-select(vec2f(-1.),vec2f(1.),a>=vec2f(0.))*max(0.,-z);
  return normalize(vec3f(xy,z));
}
fn shadingN(field:vec4u,b:vec3f,d:vec3f)->vec3f{
  let n=b.x*unpackN(field.x)+b.y*unpackN(field.y)+b.z*unpackN(field.z);
  let v=select(-d,n*inverseSqrt(max(1e-12,dot(n,n))),dot(n,n)>.00001);
  return select(v,-v,dot(v,d)>0.);
}
fn rateAt(packed:u32)->f32{
  let rate=unpack2x16float(packed&0x7fffffffu);
  // Limit the loss of detail from long, oblique texture footprints.
  return sqrt(rate.x*max(rate.y,rate.x*.125));
}
fn coneWidth(distance:f32,travel:f32,r:f32)->f32{
  let pixel=f.mode.w*(distance+travel)/f.extent.x;
  // A pixel on a mirror has no extra spread. Rough indirect paths
  // integrate larger areas; their ray angles are also Monte Carlo sampled.
  return max(.000002,pixel*.78+min(.029,max(0.,r*r-.005)*travel*.029));
}
fn hitColor(uv:vec2f,mid:u32,footprint:f32)->vec3f{
  let mt=surfaces[mid];
  if(mid>=192u){return mt.base.rgb;}
  let rc=rayCoats[mid];let m=rc.layers.x;
  if(m>.5){
    var col=vec3f(1.);
    let k=i32(rc.layers.y);
    let lod=max(0.,log2(max(footprint*m,.0001)));
    if(m==8000.){col=textureSampleLevel(colorCloth,linearRepeat,uv,k,lod).rgb;}
    else if(m>6000.){col=textureSampleLevel(color8,linearRepeat,uv,k,lod).rgb;}
    else if(m>3000.){col=textureSampleLevel(color4,linearRepeat,uv,k,lod).rgb;}
    else if(m>1600.){col=textureSampleLevel(color2,linearRepeat,uv,k,lod).rgb;}
    else{col=textureSampleLevel(color1,linearRepeat,uv,k,lod).rgb;}
    let dye=select(col,vec3f(dot(col,vec3f(.2126,.7152,.0722))),rc.gloss.w>.5);
    return clamp(select(mix(rc.base.rgb,dye*rc.tint.rgb,rc.tint.w),col,rc.gloss.z>.5),vec3f(0.),vec3f(1.));
  }
  if(mt.config.w>=0.){
     let lod=max(0.,log2(max(.001,footprint*f32(textureDimensions(tiles).x))));
     return textureSampleLevel(tiles,linearRepeat,uv,i32(mt.config.w),lod).rgb;
  }
  return mt.base.rgb;
}
// Match the same sky, lamp and time-of-day interpolation as the eye,
// including the occlusion at a wall edge. Each optical corner references
// a shared 16-byte sample. The sky triple remains in the triangle itself.
fn fieldIrradiance(skyValue:u32,index:u32)->vec4f{
  let cell=sunlight[index];
  let lamp=unpack4x8unorm(cell.x);
  let u=unpack4x8unorm(cell.y);let v=unpack4x8unorm(cell.z);let w=unpack4x8unorm(cell.w);
  let old=u.xyz*u.xyz;
  let now=select(select(vec3f(u.w,v.xy),vec3f(v.zw,w.x),f.weather.w>1.5),w.yzw,f.weather.w>2.5);
  let base=pow(unpack4x8unorm(skyValue).xyz,vec3f(2.222222))*2.40964;
  let ambient=max(base*.075,base-old*f.referenceSun.rgb);
  let electric=pow(lamp.xyz,vec3f(2.222222))*1.81818;
  return vec4f(ambient*f.fill.rgb+now*now*f.solar.rgb+electric*f.options.y*.936, lamp.w);
}
fn incomingAt(t:u32,bary:vec3f,width:f32)->vec3f{
  let m=facet(t+1u);let li=facet(t+2u);
  let uv=hitUV(m,bary);
  let mid=materialOf(m);let mt=surfaces[mid];
  let flags=u32(mt.config.x);
  var color=hitColor(uv,mid,rateAt(fields[t/3u].w)*width);
  if((flags&16384u)!=0u){
    color=mix(mt.base.rgb,color,select(.22,.123,mid==28u||mid==29u));
  }
  let seasons=sunlight[t/3u];
  var d=vec3f(0.);var occlusion=0.;
  if((li.w&0x80000000u)!=0u){
    let field=fieldIrradiance(li.x,seasons.x)*bary.x+
              fieldIrradiance(li.y,seasons.y)*bary.y+
              fieldIrradiance(li.z,seasons.z)*bary.z;
    occlusion=field.w;
    d=field.xyz+vec3f(.011,.011,.013)*(.21+occlusion*.79)*f.fill.w;
  }else{
    let base=unpackLight(li.x)*bary.x+unpackLight(li.y)*bary.y+unpackLight(li.z)*bary.z;
    let before=unpack4x8unorm(seasons.x);
    let after=unpack4x8unorm(seasons[u32(f.weather.w)]);
    let old=before*before;
    let lit=after*after;
    let ambient=max(base*.052,base-(old.rgb+old.w)*f.referenceSun.rgb);
    d=ambient*f.fill.rgb+(lit.rgb+lit.w)*f.solar.rgb+unpackLight(li.w)*f.options.y;
  }
  if(mid<192u&&mt.lamp.r<.01&&(flags&139u)==0u){
    d=roomIrradiance(d,occlusion,(flags&1064960u)!=0u,mt.lamp.w);
  }
  if((mid==8u||mid==41u)&&counterActive()){
    let tri=facet(t);
    let p=posOf(tri.x,tri.w&65535u)*bary.x+posOf(tri.y,tri.w>>16u)*bary.y+posOf(tri.z,m.x&65535u)*bary.z;
    if(onCounter(mid,p)){
      d=mix(d,counterSheet(p,mid==41u),mix(.488,.936,f.options.y));
    }
  }
  if((flags&2u)!=0u){d=.38*d+vec3f(.265,.25,.22)*f.fill.rgb;}
  if((flags&128u)!=0u){return vec3f(.11,.095,.08);}
  if(mid==32u||mid==88u){
    return d*vec3f(.193,.187,.179)+mt.lamp.rgb*f.options.y*select(.58,.45,mid==88u);
  }
  let emission=select(mt.lamp.rgb,mt.lamp.rgb*color*2.18,(flags&1024u)!=0u);
  return max(vec3f(0.),color*(d*(1.-.55*mt.lamp.w)+vec3f(.095*mt.lamp.w))+emission*f.options.y);
}
struct Intersection{ index:u32, distance:f32, bary:vec3f }
fn traceHit(p:vec3f,rd:vec3f,farLimit:f32,maxTests:u32)->Intersection{
 let inv=vec3f(1.)/(select(sign(rd),vec3f(1.),abs(rd)<vec3f(1e-7))*max(vec3f(1e-7),abs(rd)));
 let stepSize=inv*metric;let os=(origin-p)*inv;
 // Test the compact fittings tree first. A short contact ray near a
 // handle or a cup can otherwise spend its budget in the room envelope.
 var cursor=f.limits.w;var end=f.limits.x;
 var answer=Intersection(0xffffffffu,farLimit,vec3f(0.));
 for(var it=0u;it<maxTests;it++){
   if(cursor>=end){
     if(end==f.limits.w){break;}
     end=f.limits.w;cursor=0u;
   }
   let box=boxes[cursor];
   let num=box.w>>24u;
   let next=box.w&0xffffffu;
   let bottom=vec3f(box.xyz&vec3u(65535u))*stepSize+os;
   let top=vec3f(box.xyz>>vec3u(16u))*stepSize+os;
   let lo=min(bottom,top);let hi=max(bottom,top);
   let d0=max(max(lo.x,lo.y),max(lo.z,.00054));
   let d1=min(min(hi.x,hi.y),min(hi.z,answer.distance));
   if(d0>d1+.001){cursor=select(cursor+1u,next,num==0u);continue;}
   cursor++;
   if(num==0u){continue;}
   for(var j=0u;j<num;j++){
      let root=(next+j)*3u;
      let t=facet(root);
      let more=facet(root+1u);
      let a=posOf(t.x,t.w&65535u);
      let e1=posOf(t.y,t.w>>16u)-a;
      let e2=posOf(t.z,more.x&65535u)-a;
      let h=cross(rd,e2);let det=dot(e1,h);
      if(abs(det)<1e-11){continue;}
      let k=1./det;let off=p-a;
      let v=dot(off,h)*k;
      if(v<0.||v>1.){continue;}
      let q=cross(off,e1);let w=dot(rd,q)*k;
      if(w<0.||w+v>1.){continue;}
      let d=dot(q,e2)*k;
      if(d<.00082||d>answer.distance){continue;}
      let bary=vec3f(1.-v-w,v,w);
      if((more.x>>31u)!=0u){
        let code=(more.x>>16u)&1023u;
        if(code>=256u){
           // The same through-holes let a reflected ray see the real
           // recessed optic or the inside of a linear diffuser.
           let cut=surfaces[code].base;
           let dc=abs(p.xy+rd.xy*d-cut.xy);
           if(select(all(dc<cut.zw),dot(dc,dc)<cut.z*cut.z,cut.w==0.)){continue;}
        }else{
           let mt=surfaces[code];
           let uv=hitUV(more,bary);
           if(mt.config.w>=0.&&textureSampleLevel(tiles,linearRepeat,uv,i32(mt.config.w),1.34).a<.32){continue;}
        }
      }
      answer=Intersection(root,d,bary);
   }
 }
 return answer;
}
`+wetOptics+colorResponse+rainPass+`

// Paired, hollow 112 mm glass canisters on the walnut worktop. The house
// BVH omits transparent surfaces. Analytically traverse the two walls
// (air, glass, air, glass, air) before tracing the opaque surroundings.
fn crossWall(p:vec3f,v:vec3f,r:f32,back:bool)->f32{
  let a=max(.000001,dot(v.xy,v.xy));
  let b=dot(p.xy,v.xy);
  let delta=b*b-a*(dot(p.xy,p.xy)-r*r);
  if(delta<0.){return -1.;}
  return (select(-1.,1.,back)*sqrt(delta)-b)/a;
}
fn transmitJar(at:vec3f,rd:vec3f,primary:vec3f,strength:f32)->vec3f{
   let axis=vec3f(jarAxis(at.y),0.);
   let v=at-axis;
   let outN=normalize(vec3f(v.xy,.0000001));
   let p=vec3f(outN.xy*.056,v.z);
   let shell=refract(rd,outN,1./1.475);
   let t=crossWall(p,shell,.0534,false);
   if(t<=0.){return -primary*.44;}
   let enter=p+t*shell;
   let air=refract(shell,normalize(vec3f(enter.xy,0.)),1.475);
   if(dot(air,air)<.01){return -primary*.32;}
   let t2=crossWall(enter,air,.0534,true);
   let leave=enter+air*t2;
   var sampleOrigin=leave;
   var sampleDir=air;
   var floorF=0.;var rolling=0.;
   if(leave.z>.891&&leave.z<1.066){
      let outer=refract(air,-normalize(vec3f(leave.xy,0.)),1./1.475);
      sampleOrigin=leave+outer*crossWall(leave,outer,.056,true);
      sampleDir=refract(outer,-normalize(vec3f(sampleOrigin.xy,0.)),1.475);
   }else if(air.z< -.001&&enter.z>.891){
      // The inner floor and base are parallel. Only the lateral shift
      // survives, so begin just above the base and look towards the wood.
      sampleOrigin=enter+air*((.891-enter.z)/air.z);
      let distance=.0534-length(sampleOrigin.xy);
      let foot=1.-smoothstep(.0,.0014,abs(distance));
      let bevel=1.-smoothstep(.0011,.0048,abs(distance));
      let fresnel=.037+.963*power5(1.-satur(-air.z));
      floorF=min(.79,(1.83-.79*fresnel)*fresnel+.25*bevel);
      rolling=.047*bevel-.44*foot;
      sampleOrigin+=refract(air,vec3f(0,0,1),1./1.475)*.005;
   }else{
      sampleOrigin=enter;
   }
   if(dot(sampleDir,sampleDir)<.01){return -primary*.21;}
   let h=traceHit(axis+sampleOrigin,sampleDir,3.,select(1758u,520u,f.mode.z>.5));
   if(h.index==0xffffffffu){return vec3f(0.);}
   let seen=incomingAt(h.index,h.bary,.00037+h.distance*.00053);
   let tint=vec3f(.884,.806,.732);
   let thickness=1.-smoothstep(.890,.8916,at.z);
   let contact=1.-smoothstep(.881,.8835,at.z);
   let weight=.61+.29*smoothstep(.025,.18,length(sampleDir-rd));
   let filtered=min(seen*tint,primary*2.6+vec3f(.08));
   var transmitted=mix(primary,filtered,weight);
   if(counterActive()&&(floorF+thickness)>.001){
     let returns=incidentLight(reflect(air,vec3f(0,0,1)),.116);
     transmitted=mix(transmitted,returns*.176,floorF);
     let wave=.42+.35*satur((at.z-.881)/.009);
     transmitted=mix(transmitted,transmitted*wave+returns*.021,thickness);
   }
   let lip=1.-smoothstep(.0,.013,1.066-at.z);
   transmitted*=(1.+rolling-.51*contact)*(1.-.27*lip);
   return (transmitted-primary)*(1.-strength);
}
// Sample GGX visible normals on the stretched upper spherical cap.
// Sampling the cap facing the eye keeps grazing highlights coherent.
fn lobe(d:vec3f,n:vec3f,x:f32,y:f32,alpha:f32)->vec3f{
 let r=reflect(d,n);
 let tangent=normalize(cross(n,select(vec3f(0.,0.,1.),vec3f(0.,1.,0.),abs(n.z)>.88)));
 let across=cross(n,tangent);
 let v=normalize(vec3f(-alpha*dot(d,tangent),-alpha*dot(d,across),max(.00001,-dot(d,n))));
 let z=1.-min(.99998,y)*(1.+v.z);let phi=tau*x;
 let disk=sqrt(max(0.,1.-z*z));
 let m=v+vec3f(disk*cos(phi),disk*sin(phi),z);
 let h=normalize(n*max(m.z,1.e-6)+alpha*(tangent*m.x+across*m.y));
 let sampleDir=reflect(d,h);
 return select(r,sampleDir,dot(sampleDir,n)>.0001);
}
// Integrate a second lobe for reflected chrome, lacquer, glass backs,
// polished stone and mirrors. Baked diffuse transport is the terminal hit.
fn reflectedLight(hit:Intersection,startAt:vec3f,d:vec3f,x:f32,y:f32,cone:f32)->vec3f{
 let t=hit.index;
 let packed=facet(t+1u);let mid=materialOf(packed);
 let coatHit=surfaces[mid];
 let color=incomingAt(t,hit.bary,cone);
 var rough=coatHit.base.w;let metal=coatHit.lamp.w;
 if(rough>.59||f.mode.z>.5||f.mode.x>.5){return color;}
 let tri=facet(t);
 let a=posOf(tri.x,tri.w&65535u);
 let ab=posOf(tri.y,tri.w>>16u)-a;
 let ac=posOf(tri.z,packed.x&65535u)-a;
 let face=cross(ab,ac);
 let gn=normalize(select(face,-face,dot(d,face)>0.));
 let field=fields[t/3u];
 var n=shadingN(field,hit.bary,d);
 if(dot(n,gn)<.08){n=gn;}
 let rc=rayCoats[select(mid,0u,mid>=192u)];
 if(mid<192u&&rc.layers.x>=4096.&&rc.layers.z>=0.){
    let uv=hitUV(packed,hit.bary);
    let texel=cone*rateAt(field.w)*rc.layers.x;
    let lod=max(0.,log2(max(.00001,texel)));
    var b=vec3f(.5,.5,.0);
    if(rc.layers.x>8000.){b=textureSampleLevel(normals8,linearRepeat,uv,i32(rc.layers.z),lod).xyz;}
    else{b=textureSampleLevel(normals4,linearRepeat,uv,i32(rc.layers.z),lod).xyz;}
    rough=clamp(b.z*rc.gloss.x+rc.gloss.y,.017,.982);
    let du=unpack2x16snorm(packed.z);let dv=unpack2x16snorm(packed.w);
    let det=du.x*dv.y-dv.x*du.y;
    if(abs(det)>1.e-13){
       let t1=normalize((ab*dv.y-ac*du.y)*sign(det));
       let t2=normalize((ac*du.x-ab*dv.x)*sign(det));
       let m=(2.*b.xy-vec2f(1.))*rc.layers.w;
       let sn=normalize(n*sqrt(max(.08,1.-dot(m,m)))+.78*(t1*m.x+t2*m.y));
       n=select(n,sn,dot(sn,d)< -.001);
    }
 }
 if(rough>.44){return color;}
 let at=startAt+hit.distance*d+gn*.00069;
 var q=reflect(d,n);
 if(rough>.066){q=lobe(d,n,fract(x+.7193),fract(y+.3721),rough*rough);}
 if(dot(q,gn)<.0005){q=reflect(d,gn);}
 let second=traceHit(at,q,27.,select(692u,1664u,rough<.14||metal>.48));
 var lux=vec3f(0.);
 if(second.index!=0xffffffffu){
    let width=cone+coneWidth(0.,second.distance,rough);
    lux=incomingAt(second.index,second.bary,width);
 }else{lux=windowRadiance(at,q,cone)*.34;}
 let f0=mix(vec3f(.039),coatHit.base.rgb,metal);
 let F=f0+(vec3f(1.)-f0)*power5(1.-satur(-dot(d,n)));
 let weight=min(vec3f(.965),F*(1.-rough*rough*.84));
 return mix(color,min(lux,vec3f(5.3)),weight);
}
fn contact(p:vec3f,n:vec3f,depth:f32,r:f32,h:f32,at:vec2f)->f32{
 let radius=clamp(.124/(depth*f.mode.w),.004,.184);
 var occ=0.;
 let t=r*tau;var d=vec2f(cos(t),sin(t));
 let taps=select(20,8,f.mode.x>.5||f.mode.y>.5||f.mode.z>.5);
 for(var j=0;j<taps;j++){
    d=vec2f(-.737369*d.x-.67549*d.y,.67549*d.x-.737369*d.y);
    let k=(f32(j)+.6+.45*h)/f32(taps);
    let q=at+d*((k*k*.91+.09*k)*radius)*vec2f(1.,f.extent.x/f.extent.y);
    if(any(q<vec2f(0.))||any(q>=vec2f(1.))){continue;}
    let v=textureLoad(pointMap,vec2i(q*f.extent.xy),0);
    let delta=ray(q)*v.w-p;let d2=max(.000001,dot(delta,delta));
    let horizon=satur((dot(n,delta)-.00064-.00036*depth)*inverseSqrt(d2)-.06);
    occ+=horizon*(1.-smoothstep(.0028,.017,d2));
 }
 return 1.-min(.45,occ*(1.12/f32(taps)));
}
fn specularOrigin(depth:f32,n:vec3f,rd:vec3f,coat:vec4f)->vec3f{
  let angle=satur(-dot(n,rd));
  if(coat.w== -2.25){
    let along=(coat.x+coat.y)/(64.*max(1.e-6,angle));
    return pupilEye()+rd*along+n*.00031;
  }
  let rounding=exp2(floor(log2(max(depth,.001)))-11.);
  return pupilEye()+rd*depth+n*clamp(.00042+rounding*angle,.00081,.0073);
}
// An already converged room should not be resampled with an unrelated
// random lobe when a curtain moves. Evaluate the *same* narrow ray before
// and after the refit, then add only its light difference to the film.
fn clearSpec(g:vec4f,uv:vec2f,mat:vec4f,coat:vec4f)->vec3f{
  let rd=ray(uv);let n=normalize(g.xyz);
  let p=specularOrigin(g.w,n,rd,coat);
  var d=reflect(rd,n);
  if(dot(d,n)<.01){d=normalize(d+n*(.018-dot(d,n)));}
  let hit=traceHit(p,d,48.,select(3264u,861u,f.mode.z>.5));
  var col=vec3f(0.);
  if(hit.index==0xffffffffu){col=windowRadiance(p,d,coneWidth(g.w,2.,mat.w))*.34;}
  else{col=incomingAt(hit.index,hit.bary,coneWidth(g.w,hit.distance,mat.w));}
  return mat.xyz*min(col,vec3f(select(1.5,4.8,mat.w<.094)));
}
@compute @workgroup_size(8,8,1)
fn illuminate(@builtin(global_invocation_id) entry:vec3u){
 let pos=vec2i(entry.xy);
 if(any(entry.xy>=vec2u(f.extent.zw))){return;}
 let xy=pos;
 let g=textureLoad(pointMap,xy,0);
 if(g.w<.025||g.w>70.){textureStore(nextSpec,pos,vec4f(0,0,0,1));return;}
 let moving=f.mode.x>.5;let phone=f.mode.z>.5;
 // Read exactly the same surface as the primary pass, also while moving.
 let centerUV=(vec2f(xy)+.5)/f.extent.xy;
 let n=normalize(g.xyz);let rd=ray(centerUV);
 let p=rd*g.w;let mat=textureLoad(weightMap,xy,0);
 let iter=f.options.z;
 let coat=textureLoad(diffuseMap,xy,0);
 let reactive=coat.w>1.5&&coat.w<3.5;
 let nearby=coat.w>3.5;
 let history=textureLoad(previousActivity,xy,0).r;
 // Converged primary colours stay locked, but a polished surface can
 // acquire a new garment reflection when the garment moves into its ray.
 let energy=max(max(mat.x,mat.y),mat.z);
 let mirrorProbe=f.optical.w>.5&&energy>.012&&(mat.w<.125||(mat.w<.195&&energy>.19));
 let locked=f.stability.x>.5&&!nearby&&!reactive&&history<=0.;
 let sameHit=textureLoad(priorResolve,xy,0).a==g.w;
 let fixed=f.stability.x>.5&&!reactive&&history<=0.&&sameHit;
 if(f.eye.w>1.5||(fixed&&f.eye.w>.5)){
    // Store direct lighting too: moving curtains can cast a soft shadow on
    // an otherwise perfectly static panel. Preserve its integrated print.
    var radiance=textureLoad(primaryMap,xy,0).rgb;
    if(mirrorProbe){
       let transmission=1.-smoothstep(.10,.21,mat.w);
       radiance+=clearSpec(g,centerUV,mat,coat)*transmission;
    }
    textureStore(nextSpec,pos,vec4f(radiance,select(-2.,g.w,f.eye.w>1.5)));
    return;
 }
 if(locked&&!mirrorProbe){
    textureStore(nextSpec,pos,textureLoad(lastSpec,pos,0));
    return;
 }
 let stride=u32(f.jitterStep.w);
 if(stride>0u&&!reactive&&!mirrorProbe&&history<=0.&&iter>0.&&f.previousEye.w>.5){
   // Keep a full-resolution secondary buffer while the camera is still.
   // A newly visible surface bypasses the tile budget, even between phases.
   let block=entry.xy/vec2u(8u);
   let selected=(block.x+5u*block.y+u32(f.camera.z))%max(1u,stride);
   let oldDepth=textureLoad(priorResolve,xy,0).a;
   if(selected!=0u&&abs(oldDepth-g.w)<.002+.0014*g.w){
      textureStore(nextSpec,pos,textureLoad(lastSpec,pos,0));
      return;
   }
 }
 // Stratify by trace visits, not by the number of primary frames.
 // Repeatedly skipping 3 or 4 frames must not lock the noise to a grid.
 let sequence=select(iter+f.jitterStep.z,floor(f.camera.z/f32(max(1u,stride))),stride>0u);
 var a=fract(noise(vec2f(entry.xy))+sequence*.75487766);
 var b=fract(noise(vec2f(entry.yx)+vec2f(52.5))+sequence*.56984029);
 let glossy=energy>.125&&mat.w>.081&&mat.w<.481;
 if(glossy){
    // Hammersley strata spread the first reflected samples across each
    // 4x4 neighbourhood. The phase rotates with each actual trace visit.
    let k=(entry.x&3u)+((entry.y&3u)<<2u);
    let cell=floor(vec2f(entry.xy)*.25);
    let phase=vec2f(noise(cell),noise(cell.yx+vec2f(13.33)));
    a=fract((f32(k)+.5)/16.+phase.x+sequence*.75487766);
    b=fract((f32(reverseBits(k)>>28u)+.5)/16.+phase.y+sequence*.56984029);
 }
 var ao=1.;
 var reflectedMotion=false;
 var spec=vec3f(0.);
 // Half depth is rounded to a millimetre at appliance distances.
 // Offset just beyond its local quantisation bound to avoid self hits.
 let originAt=specularOrigin(g.w,n,rd,coat);
 let inside=true;
 let floorColor=select(vec3f(.24,.26,.285),vec3f(.138,.115,.09),inside)*(.58*f.fill.rgb+.42*f.options.y);
 if(energy>.0024&&(!moving||energy>select(.032,.078,phone)||(mat.w<.31&&!phone))){
    let r=reflect(rd,n);
    let width=mat.a*mat.a*select(1.,select(.31,.68,glossy),moving);
    let mirror=mat.w<.073;
    var d=r;
    if(!mirror){d=lobe(rd,n,a,b,width);}
    if(dot(d,n)<.01){d=normalize(d+n*(.018-dot(d,n)));}
    let testLimit=select(f.limits.z,select(select(4590u,2150u,moving),860u,phone),mirror||energy>.331);
    let hit=traceHit(originAt,d,48.,testLimit);
    var radiance=vec3f(0.);
    if(hit.index!=0xffffffffu){
       reflectedMotion=mirrorProbe&&(fields[hit.index/3u].w&0x80000000u)!=0u;
       if(locked&&!reflectedMotion){
         textureStore(nextSpec,pos,textureLoad(lastSpec,pos,0));
         return;
       }
       let cone=coneWidth(g.w,hit.distance,mat.w);
       if(!moving&&!phone&&(energy>.144||mat.w<.236)){
         radiance=reflectedLight(hit,originAt,d,a,b,cone);
       }else{radiance=incomingAt(hit.index,hit.bary,cone);}
    }
    else{radiance=windowRadiance(originAt,d,coneWidth(g.w,2.,mat.w))*select(1.,.34,inside);}
    // Nearby parts (cup, wand, handle, tray) still intersect the scene.
    // A far ray uses the local Cycles field for its missing bounces.
    // Project its smooth centre towards the hit, preserving the parallax
    // of the counter without scattering the HDR lights a second time.
    if(mat.w<.439&&counterBounds(originAt)&&counterActive()){
       let range=hit.distance;
       let distant=smoothstep(.34,.72,range);
       let contact=smoothstep(.055,.19,range);
       let inCupboard=smoothstep(7.06,7.21,originAt.x)*
         (1.-smoothstep(.45,.66,abs(originAt.y+3.42)))*
         (1.-smoothstep(.198,.25,abs(originAt.z-1.084)));
       let w=(distant*.768+contact*.124)*inCupboard;
       if(w>.0001){
          let centre=r*clamp(range,.67,2.9)+originAt-counterOrigin;
          let light=incidentLight(centre,mat.w);
          radiance=mix(radiance,.84*light,w);
       }
    }
    let bound=select(select(1.073,2.1,energy>.12),select(2.65,8.,mirror),mat.w<.12);
    spec=mat.xyz*mix(min(vec3f(bound),radiance),floorColor,select(.098,.29,moving)*smoothstep(.28,.54,mat.w));
 }else if(moving){spec=mat.xyz*floorColor;}
 if(locked&&!reflectedMotion){
    textureStore(nextSpec,pos,textureLoad(lastSpec,pos,0));
    return;
 }
 ao=contact(p,n,g.w,a,b,centerUV);
 // One cosine-weighted diffuse path into the local scene. The hit stores
 // sunlight, indirect and lamp terms separately. Blend into the irradiance
 // already present at vertices, replacing its low-frequency estimate within
 // reach of the hit. This avoids adding the same bounce twice.
 let primary=textureLoad(primaryMap,xy,0).rgb;
 let share=max(.0,coat.w-select(select(0.,4.,nearby),2.,reactive));
 let matte=max(coat.r,max(coat.g,coat.b));
 let near=1.-smoothstep(5.,select(15.,8.,phone),g.w);
 if(!moving&&!reactive&&near>.002&&matte>.006&&share>.003&&(!phone||iter>1.)){
    let phi=tau*fract(b+.5123);
    let s=fract(a+.339);
    let tang=normalize(cross(n,select(vec3f(0,0,1),vec3f(0,1,0),abs(n.z)>.94)));
    let dr=n*sqrt(1.-s)+sqrt(s)*(tang*cos(phi)+cross(n,tang)*sin(phi));
    let maxD=select(select(1.64,2.42,inside),.7,phone);
    let hit=traceHit(originAt+dr*.00126,dr,maxD,select(422u,149u,phone));
    if(hit.index!=0xffffffffu){
      let local=near*(1.-smoothstep(.18,maxD,hit.distance));
      let lux=incomingAt(hit.index,hit.bary,max(.002,coneWidth(g.w,hit.distance,1.)));
      let albedo=coat.rgb;
      let low=primary*share;
      let limit=vec3f(select(.128,.076,inside))+low*1.45;
      let incoming=min(albedo*lux,limit);
      let quality=smoothstep(0.,7.,iter);
      // On smooth paint a single random bounce should not overwhelm the
      // integrated field. Keep the local contact at the lamp and wall.
      let broad=mat.w>1.||(mat.w>.45&&energy<.055);
      let gain=select(.435,mix(.287,.113,smoothstep(.025,.29,hit.distance)),broad);
      let strength=select(.37,gain,inside)*select(1.,.54,phone)*mix(.34,1.,quality);
      spec+=(incoming-low)*local*strength;
      let occluded=1.-smoothstep(.007,.127,hit.distance);
      ao*=1.-mix(.104,.197,quality)*occluded*near;
    }
 }
 if(coat.w== -1.75){
    spec+=transmitJar(pupilEye()+p,rd,primary,energy);
    ao=1.;
 }
 if(coat.w< -2.5){
    // Tempered lens in the door. Exit refraction at a parallel interface
    // nearly restores the original direction, but retains lateral parallax.
    let insideRay=refract(rd,n,1./1.486);
    let begin=pupilEye()+p+insideRay*(.007/max(.23,-dot(n,insideRay)));
    let exitRay=refract(insideRay,n,1.486);
    let transDir=normalize(mix(rd,exitRay,.989));
    let drum=traceHit(begin,transDir,2.6,select(1912u,768u,phone));
    if(drum.index!=0xffffffffu){
       let footprint=coneWidth(g.w,drum.distance,.038);
       var light=incomingAt(drum.index,drum.bary,footprint);
       if(!moving&&!phone){light=mix(light,reflectedLight(drum,begin,transDir,a,b,footprint),.42);}
       let throughGlass=coat.rgb*min(light,vec3f(1.85))*(1.-energy)*.605;
       spec+=(throughGlass-primary)*.825;
    }
    ao=1.;
 }
 // Refraction is limited to actual optical glass and bottles. Architectural
 // flat panes keep a parallel transmitted ray. The original scene is already
 // visible under the alpha-blended pass, so apply only the refractive delta.
 if(!moving&&coat.w<-.5&&coat.w> -1.5&&mat.w<.34&&g.w<9.){
    let rayIn=refract(rd,n,.673);
    let tRay=normalize(mix(rd,rayIn,.58));
    let transHit=traceHit(pupilEye()+p+tRay*.017,tRay,14.,select(540u,245u,phone));
    if(transHit.index!=0xffffffffu){
       let tint=pow(clamp(coat.rgb,vec3f(.012),vec3f(1.)),vec3f(.36));
       let transLight=incomingAt(transHit.index,transHit.bary,coneWidth(g.w,transHit.distance,mat.w))*tint;
       spec+=(min(transLight,primary*2.+vec3f(.21))-primary)*.38*(1.-energy);
    }
    ao=mix(ao,1.,.82);
 }
 ao=mix(1.,ao,.265+.489*share);
 var sampleValue=vec4f(spec,ao);
 // Keep a short reconstruction history for secondary rays. The final
 // camera resolve already averages all frames. Averaging two full histories
 // would give noisy early hits disproportionate weight.
 if(iter>0.&&!reactive&&!reflectedMotion){
    let oldDistance=textureLoad(priorResolve,xy,0).a;
    if(abs(oldDistance-g.w)<.0015+.0016*g.w){
       let last=textureLoad(lastSpec,pos,0);
       let previous=vec4f(last.rgb,abs(last.w));
       // A short variance-reduction step on secondary light only.
       // Do not move the primary edges or reuse samples from lifted cloth.
       let smoothness=select(.71,.52,stride>0u);
       let portion=mix(1.,smoothness,smoothstep(.046,.227,mat.w));
       sampleValue=mix(previous,sampleValue,portion);
    }
 }
 // Signed AO is an optical-motion flag, not an extra texture lookup.
 if(reflectedMotion){sampleValue.w= -sampleValue.w;}
 textureStore(nextSpec,pos,sampleValue);
}
`

export const toneShader=frameBlock+triangleBlock+`
@group(0) @binding(1) var baseLit:texture_2d<f32>;
@group(0) @binding(2) var normalDepth:texture_2d<f32>;
@group(0) @binding(3) var weights:texture_2d<f32>;
@group(0) @binding(4) var bounce:texture_2d<f32>;
@group(0) @binding(5) var priorFrame:texture_2d<f32>;
@group(0) @binding(6) var bilinear:sampler;
@group(0) @binding(7) var glow:texture_2d<f32>;
@group(0) @binding(8) var coverage:texture_2d<f32>;
@group(0) @binding(9) var priorMask:texture_2d<f32>;
@group(0) @binding(10) var stillRay:texture_2d<f32>;
@group(0) @binding(11) var stillRoom:texture_2d<f32>;
`+colorResponse+`
// Filter only the noisy secondary lobe, in scene-linear space. Compare
// depth on the actual tangent plane (not a constant screen depth), so a
// slanted steel fascia can borrow samples without crossing a raised rim.
// Direct light, paint, printed marks and the primary normal stay untouched.
fn gatherGloss(uv:vec2f,xy:vec2i,g:vec4f,w:vec4f,center:vec4f)->vec4f{
  let n=normalize(g.xyz);
  let p=ray(uv)*g.w;
  let spread=smoothstep(.086,.314,w.w);
  let early=1.-smoothstep(1.,22.,f.options.z);
  let taps=select(24,12,f.mode.x>.5||f.mode.z>.5||f.mode.y>.5);
  let radius=mix(1.66,4.37,spread)*(.94+.38*early);
  let spin=2.39996323*(f.options.z+f.jitterStep.z);
  var dir=vec2f(cos(spin),sin(spin));
  let sensitivity=.00046+.00081*g.w;
  let planeStep=g.w*f.mode.w/f.extent.x;
  let cone=.00047+.083*sq(w.w);
  var sum=1.;
  var accum=center;
  let extent=vec2i(f.extent.xy);
  for(var i=0;i<taps;i++){
    let r=radius*sqrt((f32(i)+.5)/f32(taps));
    let at=xy+vec2i(round(dir*max(.897,r)));
    dir=vec2f(-.7373689*dir.x-.6754903*dir.y,.6754903*dir.x-.7373689*dir.y);
    if(any(at<vec2i(0))||any(at>=extent)){continue;}
    let v=textureLoad(normalDepth,at,0);
    let m=textureLoad(weights,at,0);
    let diff=m.rgb-w.rgb;
    let err=dot(diff,diff)*83.+sq(m.w-w.w)*264.;
    if(err>5.||v.w<.02||abs(v.w-g.w)>.0018+g.w*.002+7.*r*planeStep){continue;}
    let separation=dot(ray((vec2f(at)+.5)/f.extent.xy)*v.w-p,n);
    let normalErr=max(.0,1.-dot(normalize(v.xyz),n))/cone;
    let edge=err+normalErr+sq(separation/(sensitivity+.095*planeStep*r));
    if(edge>6.){continue;}
    let sample=textureLoad(bounce,at,0);
    if(sample.w< -1.5){continue;}
    let kernel=exp2(-edge-1.36*sq(r/radius));
    accum+=vec4f(sample.rgb,abs(sample.w))*kernel;
    sum+=kernel;
  }
  let share=mix(.63,.962,spread)+(.36-.337*spread)*early;
  return mix(center,accum/sum,share);
}
fn shaded(uv:vec2f,xy:vec2i)->vec3f{
 let g=textureLoad(normalDepth,xy,0);
 let direct=textureLoad(baseLit,xy,0).rgb;
 if(g.w<=.01){return direct;}
 let w=textureLoad(weights,xy,0);
 // The secondary buffer is pixel aligned. Cross-bilateral filtering
 // affects only secondary radiance, never the material or its direct light.
 let baseRay=textureLoad(bounce,xy,0);
 let center=vec4f(baseRay.rgb,abs(baseRay.w));
 if(w.w<.082){return max(direct*center.w+center.xyz*sqrt(center.w),vec3f(.0));}
 if(w.w<.481&&max(w.r,max(w.g,w.b))>.125){
   let filtered=gatherGloss(uv,xy,g,w,center);
   let ambient=clamp(filtered.w,.49,1.);
   return max(direct*ambient+filtered.rgb*sqrt(ambient),vec3f(0.));
 }
 let n=normalize(g.xyz);
 let paint=w.w>1.||(w.w>.45&&max(w.r,max(w.g,w.b))<.055);
 var sum=select(2.52,.84,paint);
 var accum=center*sum;
 let taps=select(12,4,f.mode.x>.5||f.mode.y>.5||f.mode.z>.5);
 let offsets=array<vec2i,12>(vec2i(1,0),vec2i(-1,0),vec2i(0,1),vec2i(0,-1),
     vec2i(1,-1),vec2i(1,1),vec2i(-1,-1),vec2i(-1,1),
     vec2i(2,0),vec2i(-2,0),vec2i(0,2),vec2i(0,-2));
 let tail=1.-smoothstep(1.,17.,f.options.z);
 let lum=dot(w.xyz,vec3f(.2126,.7152,.0722));
 for(var i=0;i<taps;i++){
   let step=select(1,select(2,3,i>=8),paint&&i>=4);
   let at=clamp(xy+offsets[i]*step,vec2i(0),vec2i(f.extent.xy)-1);
   let v=textureLoad(normalDepth,at,0);
   let other=textureLoad(weights,at,0);
   let c0=satur(dot(v.xyz,n));let d=abs(g.w-v.w);
   let l=satur(1.-d/(.0035+.008*g.w));
   let specChange=abs(dot(other.xyz,vec3f(.2126,.7152,.0722))-lum);
   let same=satur(1.-abs(w.w-other.w)*8.-specChange*5.);
   let radial=select(select(select(1.,.59,i>=4),.34*tail,i>=8),select(.91,.59,i>=4),paint);
   let weight=radial*same*l*sq(sq(sq(sq(sq(c0)))));
   let adjacent=textureLoad(bounce,at,0);
   if(adjacent.w< -1.5){continue;}
   accum+=vec4f(adjacent.rgb,abs(adjacent.w))*weight;
   sum+=weight;
 }
 accum/=sum;
 let spec=mix(center.xyz,accum.xyz,select(smoothstep(.082,.275,w.w)*mix(.43,.85,tail),.985,paint));
 let ao=clamp(mix(center.w,accum.w,select(.84,.975,paint)),.49,1.);
 return max(direct*ao+spec*sqrt(ao),vec3f(.0));
}
// Reproject a visible surface in world space. Alpha of the resolved target
// stores eye distance, so disocclusions can reject the previous radiance.
// Very glossy materials, edge motion and high-contrast changes trust less
// history. No temporal reuse on cuts, light toggles or resolution changes.
fn trackSurface(uv:vec2f,xy:vec2i,depth:f32,rgb:vec3f)->vec3f{
 if(f.previousEye.w<.5||depth<.04){return rgb;}
 let p=pupilEye()+ray(uv)*depth;
 let q=f.previousVP*vec4f(p,1.);
 if(q.w<.03){return rgb;}
 let st=q.xy/q.w*vec2f(.5,-.5)+.5+f.jitterStep.xy/f.extent.xy;
 if(any(st<=vec2f(.001))||any(st>=vec2f(.999))){return rgb;}
 let old=textureSampleLevel(priorFrame,bilinear,st,0.);
 let error=abs(length(p-f.previousEye.xyz)-abs(old.w));
 let transfer=1.-smoothstep(.0022+.0016*depth,.008+.0062*depth,error);
 let motion=length((st-uv)*f.extent.xy);
 let material=textureLoad(weights,xy,0);
 let rough=smoothstep(.04,.52,material.w);
 let gain=mix(.074,.39,rough)*transfer*(1.-smoothstep(14.,94.,motion));
 let difference=old.rgb-rgb;
 let contrast=max(abs(difference.r),max(abs(difference.g),abs(difference.b)));
 let bound=mix(.062,.036,smoothstep(1.4,52.,motion));
 return rgb+gain*(1.-smoothstep(.08,.233,contrast))*clamp(difference,vec3f(-bound),vec3f(bound));
}
struct Resolved{
 @location(0) rgba:vec4f,
 @location(1) activity:f32
}
@fragment fn combine(@builtin(position) p:vec4f)->Resolved{
 let uv=p.xy/f.extent.xy;
 let xy=vec2i(p.xy);
 let iter=f.options.z;
 let weight=textureLoad(coverage,xy,0).w;
 let last=textureLoad(priorFrame,xy,0);
 let previous=select(0.,textureLoad(priorMask,xy,0).r,iter>0.);
 // Reprojection is unnecessary for fixed pixels. Keep their actual
 // converged colour untouched through a gust and through a release.
 let opticalHit=textureLoad(bounce,xy,0);
 if(f.eye.w>.5&&opticalHit.w< -1.5){
    let background=textureLoad(stillRoom,xy,0);
    let baseline=textureLoad(stillRay,xy,0);
    // A garment may uncover a different surface, even after its motion
    // mask expires. Never reuse foreground depth on that newly exposed pixel.
    if(baseline.w!=textureLoad(normalDepth,xy,0).w){return Resolved(last,0.);}
    let delta=opticalHit.rgb-baseline.rgb;
    if(dot(delta,delta)<1.e-10){return Resolved(background,0.);}
    let correction=film(opticalHit.rgb)-film(baseline.rgb);
    return Resolved(vec4f(clamp(background.rgb+correction,vec3f(0.),vec3f(1.)),background.a),0.);
 }
 let inReflection=f.optical.w>.5&&opticalHit.w<0.&&opticalHit.w> -1.5;
 if(f.stability.x>.5&&previous<=0.&&weight<1.5&&!inReflection){
    return Resolved(last,0.);
 }
 let veil=textureSampleLevel(glow,bilinear,uv,0.).rgb;
 let vignette=satur(dot(uv-.5,uv-.5));
 var color=film((shaded(uv,xy)+veil*.077)*(1.026-.142*vignette));
 let depth=textureLoad(normalDepth,xy,0).w;
 let reacting=inReflection||(f.pupil.z>.5&&weight>1.5&&weight<3.5);
 let attenuation=ceil(255./f.stability.z)/255.;
 let afterShadow=select(0.,.293,weight>3.5&&f.pupil.z>.5&&f.stability.w>.5);
 var mask=select(max(afterShadow,previous-attenuation),1.,reacting);
 var rate=1./(iter+1.);
 if(iter>0.){
   if(reacting){
      let delta=abs(color-last.rgb);
      let change=smoothstep(.032,.162,max(delta.r,max(delta.g,delta.b)));
      let gap=abs(last.a-depth);
      let uncovered=smoothstep(.002+.0015*depth,.012+.0031*depth,gap);
      rate=select(max(.672,max(uncovered,change)),max(.164,max(uncovered,.53*change)),inReflection);
   }else if(previous>0.){
      // An exposed pixel starts with a clean first sample and integrates
      // independently as long as the old cloth is no longer over it.
      let age=round((1.-previous)/attenuation);
      rate=max(rate,1./(1.+age));
   }else if(weight>3.5&&f.stability.w>.5){
      let delta=abs(color-last.rgb);
      let change=smoothstep(.035,.176,max(delta.r,max(delta.g,delta.b)));
      rate=max(rate,.075*change);
      if(f.stability.y>.5){rate=max(rate,1./(3.+f.stability.y));}
   }
   color=mix(last.rgb,color,rate);
 }else if(f.mode.x>.5){color=trackSurface(uv,xy,depth,color);}
 let grain=fract(52.982*fract(dot(p.xy,vec2f(.06711056,.00583715))))-.5;
 return Resolved(vec4f(clamp(color+vec3f(grain*.00067*rate),vec3f(0.),vec3f(1.)),depth),mask);
}
`
export const displayShader=frameBlock+triangleBlock+`
@group(0) @binding(1) var photo:texture_2d<f32>;
@group(0) @binding(2) var clampLinear:sampler;
@group(0) @binding(3) var<uniform> destination:vec2f;
fn intensity(c:vec3f)->f32{return dot(c,vec3f(.299,.587,.114));}
fn readColor(uv:vec2f)->vec3f{return textureSampleLevel(photo,clampLinear,uv,0.).rgb;}
@vertex fn outVertex(@builtin(vertex_index) id:u32)->@builtin(position) vec4f{
 let q=vec2f(f32(id&1u)*2.,f32(id>>1u)*2.);
 return vec4f(q*2.-1.,0.,1.);
}
// Native presentation is independent of PNG readback. Reconstruct at the
// physical pixel centres instead of letting the compositor scale the image.
fn precisePixel(uv:vec2f,px:vec2f)->vec3f{
 let position=uv*f.extent.xy;
 let anchor=floor(position-.5)+.5;
 let t=position-anchor;
 let t2=t*t;let t3=t2*t;
 let l=-.5*t+t2-.5*t3;
 let c=1.-2.5*t2+1.5*t3;
 let d=.5*t+2.*t2-1.5*t3;
 let h=-.5*t2+.5*t3;
 let cc=c+d;
 let a=(anchor-1.)*px;
 let b=(anchor+d/cc)*px;
 let e=(anchor+2.)*px;
 let s0=readColor(a)*l.x+readColor(vec2f(b.x,a.y))*cc.x+readColor(vec2f(e.x,a.y))*h.x;
 let s1=readColor(vec2f(a.x,b.y))*l.x+readColor(b)*cc.x+readColor(vec2f(e.x,b.y))*h.x;
 let s2=readColor(vec2f(a.x,e.y))*l.x+readColor(vec2f(b.x,e.y))*cc.x+readColor(e)*h.x;
 return clamp(s0*l.y+s1*cc.y+s2*h.y,vec3f(0.),vec3f(1.));
}
@fragment fn display(@builtin(position) position:vec4f)->@location(0) vec4f{
 let uv=position.xy/destination;
 let px=vec2f(1.)/f.extent.xy;
 let displayPix=vec2f(1.)/destination;
 let scale=max(displayPix.x/px.x,displayPix.y/px.y);
 // Native and PNG outputs bypass bilinear sampling. Only filter down.
 var rgb=textureLoad(photo,min(vec2i(position.xy),vec2i(f.extent.xy)-1),0).rgb;
 if(any(f.extent.xy>destination)){
    let interpolated=precisePixel(uv,px);
    let ring=readColor(uv+displayPix*vec2f(.37,.37))+readColor(uv+displayPix*vec2f(-.37,.37))+
             readColor(uv+displayPix*vec2f(.37,-.37))+readColor(uv-displayPix*.37);
    rgb=mix(interpolated,ring*.25,min(.48,.294*(scale-1.)));
 }
 // Limit spatial AA to jagged edges in the lowest movement tier. Refined
 // frames use temporal subpixel samples, including when a window is moving.
 if(f.mode.x>.5&&(f.mode.y>.5||f.mode.z>.5)){
   let a=intensity(readColor(uv+px*vec2f(-.68,-.68)));
   let b=intensity(readColor(uv+px*vec2f( .68,-.68)));
   let c=intensity(readColor(uv+px*vec2f(-.68, .68)));
   let d=intensity(readColor(uv+px*vec2f( .68, .68)));
   let dark=min(min(a,b),min(c,d));let light=max(max(a,b),max(c,d));
   let contrast=light-dark;
   if(contrast>max(.045,.115*light)){
     let grad=vec2f(c+d-a-b,a+c-b-d);
     let dir=grad/(max(abs(grad.x),abs(grad.y))+.012);
     let mid=.5*(readColor(uv-dir*px*.50)+readColor(uv+dir*px*.50));
     rgb=mix(rgb,mid,.32);
   }
 }
 // Restore visible microcontrast in luminance. We bound the correction
 // relative to neighbouring values to avoid white ringing on black trim.
 if(f.pupil.w>.001){
   let p=max(px,displayPix);
   let dx=vec2f(p.x,0);let dy=vec2f(0,p.y);
   let left=intensity(readColor(uv-dx));
   let right=intensity(readColor(uv+dx));
   let top=intensity(readColor(uv-dy));
   let bottom=intensity(readColor(uv+dy));
   let mu=(left+right+top+bottom)*.25;
   let hi=max(max(left,right),max(top,bottom));
   let lo=min(min(left,right),min(top,bottom));
   let lum=intensity(rgb);
   let soft=intensity(readColor(uv+vec2f(-1.7,1.7)*p)+readColor(uv+vec2f(1.7,-1.7)*p)
            +readColor(uv+1.7*p)+readColor(uv-1.7*p))*.25;
   let gain=f.pupil.w*mix(1.04,.31,smoothstep(.066,.32,hi-lo))*select(1.,.69,f.mode.x>.5);
   let delta=((lum-mu)*1.03+(mu-soft)*.281)*gain;
   let maxOut=mix(.035,.079,f.pupil.w);
   let limit=min(maxOut,.011+.47*(hi-lo)+.12*abs(soft-mu));
   let isolated=smoothstep(.11,.32,abs(lum-mu))*(1.-smoothstep(.026,.133,hi-lo));
   let add=clamp(delta,-min(limit,lum*.284),min(limit,(1.-lum)*.33));
   rgb=mix(rgb+vec3f(add),rgb+vec3f(mu-lum),.12*isolated);
 }
 return vec4f(clamp(rgb,vec3f(0.),vec3f(1.)),1.);
}
`

export const lensShader=triangleBlock+`
// Extract scene-referred lamp energy before tone mapping. This keeps the warm
// glow attached to luminous surfaces and leaves neutral walls and windows alone.
@group(0) @binding(0) var image:texture_2d<f32>;
@group(0) @binding(1) var lensSampler:sampler;
@fragment fn lampEnergy(@builtin(position) frag:vec4f)->@location(0) vec4f{
 var energy=vec3f(0.);
 let originPx=vec2i(frag.xy)*4;
 for(var y=0;y<4;y++){
   for(var x=0;x<4;x++){
     let c=textureLoad(image,originPx+vec2i(x,y),0).rgb;
     let luminance=dot(c,vec3f(.213,.715,.072));
     let fraction=clamp((luminance-2.85)/max(luminance,.1),0.,1.);
     energy+=min(c*fraction,vec3f(26.,19.,11.));
   }
 }
 return vec4f(energy/16.,1.);
}
fn blur(p:vec2f,dir:vec2f)->vec4f{
 let pixelScale=vec2f(textureDimensions(image));
 let uv=p/pixelScale;
 let stretch=clamp(max(pixelScale.x,pixelScale.y)/540.,.61,1.6);
 let stepUV=stretch*dir/pixelScale;
 var glow=textureSampleLevel(image,lensSampler,uv,0.).rgb*.151;
 for(var i=1;i<=7;i++){
   let off=stepUV*f32(i);
   let weight=.151*exp(-.069*f32(i*i));
   glow+=weight*(textureSampleLevel(image,lensSampler,uv+off,0.).rgb+textureSampleLevel(image,lensSampler,uv-off,0.).rgb);
 }
 return vec4f(glow,1.);
}
@fragment fn blurX(@builtin(position) p:vec4f)->@location(0) vec4f{return blur(p.xy,vec2f(1,0));}
@fragment fn blurY(@builtin(position) p:vec4f)->@location(0) vec4f{return blur(p.xy,vec2f(0,1));}
`
