// Position changes are measured from the collision-settled garment. One
// fixed step reads only the previous tick. No asynchronous writes to neighbours.
export const dynamicsWGSL=`
struct VertexRest {
 p: vec4f, // rest position and free fraction
 grid: vec4u, // first node, columns, rows, panel number
 field: vec4f, // grid u/v, textile class, half-window width code
 support:vec4u, blend:vec4f
}
struct Node { d:vec4f, velocity:vec4f }
struct Interaction {
 clock:vec4f, // simulation time, air, dt, damping
 hit:vec4f, // anchor in world space and picked group
 pull:vec4f, // world offset and weight
 extra:vec4f // grip location in grid coordinates, pressure falloff, final blend
}
struct Driven {d:vec4f,twist:vec4f}
@group(0) @binding(0) var<storage,read> rest:array<VertexRest>;
@group(0) @binding(1) var<storage,read> current:array<Node>;
@group(0) @binding(2) var<storage,read_write> updated:array<Node>;
@group(0) @binding(3) var<uniform> drive:Interaction;
@group(0) @binding(4) var<storage,read_write> pose:array<Driven>;
fn edgeSpring(i:u32,j:u32,d:vec3f,stiff:f32)->vec3f{
 let r=rest[j].p.xyz-rest[i].p.xyz;
 let s=current[j].d.xyz-d;
 let link=r+s;
 let len=length(r);
 // The distance spring resists stretch. The much smaller translation
 // spring is the bending response to a change in neighbouring offsets.
 return stiff*(link*(1.-len*inverseSqrt(max(1e-10,dot(link,link))))+.159*s);
}
fn normalise(x:vec3f)->vec3f{return x*inverseSqrt(max(1e-13,dot(x,x)));}
@compute @workgroup_size(128)
fn clothStep(@builtin(global_invocation_id) gid:vec3u){
 let i=gid.x;if(i>=arrayLength(&rest)){return;}
 let seed=rest[i];let mobility=seed.p.w;
 if(mobility<.001){updated[i]=Node(vec4f(0),vec4f(0));return;}
 let base=seed.p.xyz;let col=seed.grid.y;let row=seed.grid.z;
 let id=i-seed.grid.x;let u=id%col;let v=id/col;
 let kind=u32(seed.field.z);let curtain=kind<=1u;let sheer=kind==0u;
 let x=seed.field.x;let y=seed.field.y;
 let now=drive.clock.x;let dt=drive.clock.z;
 let me=current[i];var d=me.d.xyz;var speed=me.velocity.xyz;
 let k=select(select(1580.,1330.,kind==4u),1080.,curtain);
 var tension=vec3f(0.);
 if(u>0u){tension+=edgeSpring(i,i-1u,d,k);}
 if(u+1u<col){tension+=edgeSpring(i,i+1u,d,k);}
 if(v>0u){tension+=edgeSpring(i,i-col,d,k*1.11);}
 if(v+1u<row){tension+=edgeSpring(i,i+col,d,k*1.11);}
 if(u>0u&&v>0u){tension+=edgeSpring(i,i-1u-col,d,k*.36);}
 if(u+1u<col&&v>0u){tension+=edgeSpring(i,i+1u-col,d,k*.36);}
 if(u>0u&&v+1u<row){tension+=edgeSpring(i,i-1u+col,d,k*.36);}
 if(u+1u<col&&v+1u<row){tension+=edgeSpring(i,i+1u+col,d,k*.36);}
 // The thick stitched shell carries tension across more than one cell.
 // The three-cell springs span 4–5 cm, while the immediate links carry
 // short creases. Free edges use only the links that actually exist.
 if(kind>=2u&&kind<=4u){
   let k2=select(1320.,1060.,kind!=2u);
   let stride=3u*col;
   if(u>=3u){tension+=edgeSpring(i,i-3u,d,k2);}
   if(u+3u<col){tension+=edgeSpring(i,i+3u,d,k2);}
   if(v>=3u){tension+=edgeSpring(i,i-stride,d,k2);}
   if(v+3u<row){tension+=edgeSpring(i,i+stride,d,k2);}
   if(v>=3u&&u>=3u){tension+=edgeSpring(i,i-stride-3u,d,k2*.36);}
   if(v>=3u&&u+3u<col){tension+=edgeSpring(i,i-stride+3u,d,k2*.36);}
   if(v+3u<row&&u>=3u){tension+=edgeSpring(i,i+stride-3u,d,k2*.36);}
   if(v+3u<row&&u+3u<col){tension+=edgeSpring(i,i+stride+3u,d,k2*.36);}
 }
 // Responses are from the rest equilibrium, so supported gravity is
 // cancelled until cloth comes off the mattress / arm or the hem lifts.
 var force=tension-d*select(56.,19.,curtain);
 if(curtain){
   let phase=base.x*1.81+base.z*.874+sin(base.x*1.26-base.z*1.17);
   let puff=.58+.284*sin(2.47*now-phase)+.104*cos(4.52*now+2.32*phase);
   let swirl=sin(now*2.13+base.x*1.824-base.z*1.18)+.402*sin(3.37*now+phase);
   let weight=select(.287,1.,sheer);
   let pressure=20.7*weight*drive.clock.y*(.054+.946*y*y)*(.22+.86*x)*puff;
   force+=vec3f(.32*swirl,1.,.106)*pressure;
   force.z-=max(0.,d.z)*84.;
 }else{
   force.z-=min(max(0.,d.z)*478.,9.81);
   if(kind==5u){
     let wind=drive.clock.y*smoothstep(.57,1.,x)*sin(3.292*now+3.1*base.y);
     force+=vec3f(.74,.64,.028)*wind;
   }
 }
 let grabbed=u32(drive.hit.w)==seed.grid.w;
 let overlap=drive.pull.w>.001&&grabbed;
 if(overlap){
   let dist=base-drive.hit.xyz;
   let r=drive.extra.z;
   let bedding=kind>=2u&&kind<=4u;
   // Grasp a short line, like two fingertips pinching the cover. The
   // remainder moves through warp, weft and shear tension, not a sphere.
   let along=normalize(drive.pull.xy+vec2f(.044127,-.013135));
   let crossDir=vec2f(-along.y,along.x);
   let metric=select(dist,vec3f(1.42*dot(dist.xy,along),.822*dot(dist.xy,crossDir),.76*dist.z),bedding);
   let proximity=exp(-dot(metric,metric)/(r*r))*drive.pull.w;
   if(bedding){
      let planar=dist.xy;
      let radius=length(planar);
      let pinch=exp(-radius*radius/select(.094,.062,kind==4u));
      let travel=drive.pull.z;
      let fromContact=planar/max(.021,radius);
      let gather=min(.081,.475*travel)*smoothstep(.015,.105,radius)*pinch;
      let bias=fromContact+.46*crossDir*dot(crossDir,fromContact);
      let xy=-bias*gather+.39*drive.pull.xy*pinch;
      let fold=175.*pinch*(xy-d.xy);
      force+=drive.pull.w*vec3f(fold,0.);
      // The fingertips hold a narrow region. Outer points are drawn in
      // horizontally but remain free to fold in the vertical direction.
      let local=drive.pull.xyz-vec3f(.29*gather*bias,0.);
      force+=proximity*(1080.*(local-d)-speed*42.);
   }else{
      force+=proximity*(select(666.,411.,kind==5u)*(drive.pull.xyz-d)-speed*36.);
   }
 }
 let damping=select(9.9,4.82,curtain)+drive.clock.w;
 speed=(speed+force*dt)*max(.08,1.-damping*dt)*(.72+.28*mobility);
 speed*=min(1.,2.39/max(.000001,length(speed)));
 d+=speed*dt;
 d*=1.-sqc(1.-mobility)*.415;
 let old=d;
 if(curtain){
   let spread=select(.083,.241,sheer);
   d.x=clamp(d.x,-spread,spread);
   // Normal is +Y towards the room for all three window bays.
   let local=base.y+select(11.98,10.38,base.x>8.);
   let gap=abs(base.x-seed.field.w);
   let split=smoothstep(.25,.53,gap);
   let maxIn=select(.414,mix(.327,.117,split),sheer);
   let clearance=select(.119,.013,sheer);
   d.y=clamp(d.y,min(0.,clearance-local),max(0.,maxIn-local));
   d.z=clamp(d.z,-.029,.102);
 }else if(kind==5u){
   d=clamp(d,vec3f(-.144,-.144,-.003),vec3f(.144,.144,.087));
 }else{
   let sideTravel=.017+.082*smoothstep(.001,.100,d.z);
   d=clamp(d,vec3f(-sideTravel,-sideTravel,0.),vec3f(sideTravel,sideTravel,.257));
 }
 d.z=max(d.z,.004-base.z);
 speed=select(speed,vec3f(0.),abs(d-old)>vec3f(.000001));
 updated[i]=Node(vec4f(d,0.),vec4f(speed,0.));
}
fn sqc(x:f32)->f32{return x*x;}
// Sub-grid folds come from cloth running short in the direction tangent to
// a grasp. Zero measured excess length -> no added relief. Sample in
// material coordinates so the weave, hem and local frame deform together.
@group(0) @binding(5) var<storage,read_write> bends:array<vec4f>;
@compute @workgroup_size(128)
fn wrinkleCloth(@builtin(global_invocation_id) gid:vec3u){
 let i=gid.x;if(i>=arrayLength(&rest)){return;}
 let c=rest[i];let k=u32(c.field.z);
 let d=current[i].d.xyz;
 if(k<2u||k>4u||u32(drive.hit.w)!=c.grid.w||length(d)<.0002){
   bends[i]=vec4f(d,0.);return;
 }
 let w=c.grid.y;let h=c.grid.z;let id=i-c.grid.x;
 let x=id%w;let y=id/w;
 let l=i-min(x,2u);let r=i+min(w-1u-x,2u);
 let b=i-min(y,2u)*w;let t=i+min(h-1u-y,2u)*w;
 let span=vec2f(f32(r-l),f32((t-b)/w));
 let pitch=select(vec2f(.0167,.0155),vec2f(.0152,.0125),k!=2u);
 let offset=(vec2f(f32(x),f32(y))-drive.extra.xy)*pitch;
 let radial=length(offset);
 let crossGrain=vec2f(-offset.y,offset.x)/(max(.00001,radial)*span*pitch);
 let idle=(rest[r].p.xyz-rest[l].p.xyz)*crossGrain.x+(rest[t].p.xyz-rest[b].p.xyz)*crossGrain.y;
 let change=(current[r].d.xyz-current[l].d.xyz)*crossGrain.x+(current[t].d.xyz-current[b].d.xyz)*crossGrain.y;
 let slack=clamp(length(idle)/max(.2,length(idle+change)) - 1.,0.,.44);
 // Arc-length surplus of a bent strip is approximately (pi*A/lambda)^2.
 // The filled cover resists tighter bending than the thin cotton turn-back.
 let ribs=select(5.,7.,k!=2u);
 let wavelength=clamp(radial*6.283185/ribs,.061,select(.196,.144,k!=2u));
 let amplitude=sqrt(slack)*wavelength*.263;
 let angle=atan2(offset.y+1e-8,offset.x);
 let turn=angle*ribs+.741*cos(angle*2.-1.18)+.581*sin(3.*angle+1.82)+radial*5.3+drive.extra.y*.59;
 let shape=cos(turn)-.15*cos(2.*turn);
 let useFold=smoothstep(.035,.111,radial)*(1.-smoothstep(.189,.369,radial))*smoothstep(.001,.036,length(d));
 let added=useFold*amplitude*(.62+.86*shape);
 bends[i]=vec4f(d.xy,max(0.,d.z+added),0.);
}
fn supported(i:u32)->vec3f{
 let seed=rest[i];let k=u32(seed.field.z);
 var d=bends[i].xyz;
 if(k==3u||k==4u){
   let q=seed.support;
   let lift=bends[q.x].xyz*seed.blend.x+bends[q.y].xyz*seed.blend.y+
            bends[q.z].xyz*seed.blend.z+bends[q.w].xyz*seed.blend.w;
   d+=lift;
 }
 return d;
}
// Account for near-field occlusion as the normal and the surrounding
// silhouette both change. The baked lighting already includes the rest
// horizon, so subtract it in the same eight directions in cloth space.
fn changedHorizon(i:u32,du:i32,dv:i32,v0:vec3f,v1:vec3f,disp:vec3f)->f32{
 let cell=rest[i];let w=i32(cell.grid.y);
 let ij=i32(i-cell.grid.x);
 var first=0.;var second=0.;
 for(var k=0;k<4;k++){
   let span=2+k*(k+2);
   let u=ij%w+du*span;let v=ij/w+dv*span;
   if(u<0||u>=w||v<0||v>=i32(cell.grid.z)){break;}
   let j=cell.grid.x+u32(v*w+u);
   let a=rest[j].p.xyz-cell.p.xyz;
   let b=a+supported(j)*drive.extra.w-disp;
   let atten=1.-.12*f32(k);
   first=max(first,dot(normalise(a),v0)*atten);
   second=max(second,dot(normalise(b),v1)*atten);
 }
 return second*second-first*first;
}
fn fabricCavity(i:u32,n0:vec3f,n1:vec3f,shift:vec3f)->f32{
 var change=0.;
 for(var k=0;k<8;k++){
   let a=f32(k)*.7853981634;
   change+=changedHorizon(i,i32(round(cos(a))),i32(round(sin(a))),-n0,-n1,shift);
 }
 return clamp(-change*.104,-.41,.19);
}
@compute @workgroup_size(128)
fn fitCloth(@builtin(global_invocation_id) gid:vec3u){
 let i=gid.x;if(i>=arrayLength(&rest)){return;}
 let seed=rest[i];let w=seed.grid.y;let h=seed.grid.z;
 let a=i-seed.grid.x;let u=a%w;let v=a/w;
 let l=i-min(u,1u);let r=i+min(w-1u-u,1u);
 let b=i-min(v,1u)*w;let t=i+min(h-1u-v,1u)*w;
 let dx=rest[r].p.xyz-rest[l].p.xyz;
 let dy=rest[t].p.xyz-rest[b].p.xyz;
 let weight=drive.extra.w;
 let nx=dx+(supported(r)-supported(l))*weight;
 let ny=dy+(supported(t)-supported(b))*weight;
 let n0=normalise(cross(dx,dy));let n1=normalise(cross(nx,ny));
 // Shortest rotation from undeformed to displaced frame, carried by
 // both the front and back panels, selvedge, piping and suspended yarns.
 let shift=supported(i)*weight;
 var cavity=0.;
 if(seed.field.z>=2.&&seed.field.z<=4.&&length(shift)>.00001){
    cavity=fabricCavity(i,n0,n1,shift)*smoothstep(.00001,.003,length(shift));
 }
 pose[i]=Driven(vec4f(shift,cavity),vec4f(cross(n0,n1),max(-.67,dot(n0,n1))));
}
`
export const motionShader=`
struct Driven{d:vec4f,twist:vec4f}
@group(0) @binding(21) var<storage,read> posed:array<Driven>;
@group(0) @binding(22) var<storage,read> stitches:array<vec4u>;
fn deformCloth(code:u32)->Driven{
 let header=stitches[(code>>24u)-1u];
 let uv=vec2f(f32(code&4095u),f32((code>>12u)&4095u))*(1./4095.);
 let pixel=uv*vec2f(header.yz-vec2u(1u));
 let a=min(vec2u(pixel),header.yz-vec2u(2));
 let st=pixel-vec2f(a);
 let j=header.x+a.y*header.y+a.x;
 let p0=posed[j];let p1=posed[j+1u];let p2=posed[j+header.y];let p3=posed[j+header.y+1u];
 return Driven(mix(mix(p0.d,p1.d,st.x),mix(p2.d,p3.d,st.x),st.y),
   mix(mix(p0.twist,p1.twist,st.x),mix(p2.twist,p3.twist,st.x),st.y));
}
`
