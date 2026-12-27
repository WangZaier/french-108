// Unit system matches the authored apartment. The front of each window is
// read from the measured glass mesh. Only parallel, exterior XZ panes are wet.
export const wetOptics=`
fn windowCrossing(eye:vec3f,dir:vec3f)->vec4f{
 var closest=vec4f(0.,0.,99.,-1.);
 if(abs(dir.y)<.021){return closest;}
 let depthSign=select(1.,-1.,dir.y>0.);
 // Air -> 5 mm glass -> the drop. Account for the small lateral shift
 // inside glass, especially at grazing angles when standing near the pane.
 let glassDir=refract(dir,vec3f(0.,depthSign,0.),1./1.516);
 let through=glassDir*(.005/max(.1,abs(glassDir.y)));
 for(var i=0u;i<6u;i++){
   let plane=f.panes[2u*i];
   if(plane.w!=depthSign){continue;}
   let t=(plane.z+.005*plane.w-eye.y)/dir.y;
   if(t<.002||t>=closest.z){continue;}
   let p=eye+dir*t+through;
   let local=vec2f(p.x-plane.x,plane.y-p.z);
   let box=f.panes[2u*i+1u];
   if(all(local>vec2f(0.))&&all(local<box.xy)){closest=vec4f(local,t,f32(i));}
 }
 return closest;
}
fn rainHash(id:vec2f)->vec3f{
 var h=fract(id.xyx*vec3f(.1031,.1030,.0973));
 h+=vec3f(dot(h,h.yxz+vec3f(33.33)));
 return fract((h.xxy+h.yxx)*h.zyx);
}
struct WetSurface{
   normal:vec3f, coverage:f32, point:vec3f, amount:f32
}
// Intersect the water ray with a flattened spherical cap. Work in the
// local ellipsoid frame, then transform its analytic gradient back to world.
fn capHit(q:vec2f,wh:vec2f,tilt:f32,h:f32,inc:vec3f,foot:f32)->WetSurface{
 let inv=1./wh;
 let relative=vec2f(q.x-tilt*q.y,q.y)*inv;
 let len=length(relative);
 let edge=clamp(.48*foot/max(.00012,min(wh.x,wh.y)),.027,.93);
 if(len>=1.+edge){return WetSurface();}
 let amount=smoothstep(-edge,edge,1.-len);
 let mass=satur((wh.x*wh.y*2.92)/max(foot*foot,.00000001));
 let depth=(1.-h*h)/max(.02,2.*h);
 let c=vec3f(relative*min(1.,.998/max(len,.001)),depth);
 let d=vec3f((inc.x-tilt*inc.y)*inv.x,inc.y*inv.y,inc.z*inv.x);
 let a=dot(d,d);let b=dot(c,d);
 let hit=(sqrt(max(0.,b*b+a*(1.+depth*depth-dot(c,c))))-b)/a;
 let z=c+d*hit;
 let outDir=normalize(vec3f(z.x*inv.x,z.y*inv.y-tilt*z.x*inv.x,z.z*inv.x));
 return WetSurface(outDir,amount*mass,inc*hit,hit*amount);
}
fn bead(crossing:vec4f,incident:vec3f,foot:f32)->WetSurface{
 let pane=u32(crossing.w);let info=f.panes[pane*2u+1u];
 let cell=vec2u(crossing.xy/f.drops.z);
 let k=u32(f.drops.y);
 let first=k+u32(info.z)+cell.x+cell.y*u32(info.w);
 var head=sunlight[first].x;
 var result=WetSurface();
 for(var iter=0u;iter<42u;iter++){
   if(head==0u){break;}
   let at=k+head;
   let drop=bitcast<vec4f>(sunlight[at]);
   let data=sunlight[at+1u];head=data.z;
   let delta=crossing.xy-drop.xy;
   if(abs(delta.y)>drop.w+foot||abs(delta.x)>drop.z+foot+drop.w*.29){continue;}
   let tilt=bitcast<f32>(data.x);let height=bitcast<f32>(data.y);
   let runnel=height<0.;
   // Adjacent runnel pieces join with a cylindrical center, two rounded
   // ends and a thin meniscus, preserving the sinuosity of the sliding path.
   let q=select(delta,vec2f(delta.x-tilt*delta.y,sign(delta.y)*max(0.,abs(delta.y)-.65*drop.w)),runnel);
   let shape=select(drop.zw,vec2f(drop.z,max(drop.z,.35*drop.w)),runnel);
   let cap=capHit(q,shape,select(tilt,0.,runnel),abs(height),incident,foot);
   if(cap.amount>result.amount){result=cap;}
 }
 // The finest beads sit in the spaces left by the larger sliding drops.
 // Filter them by projected area before even querying the BVH.
 if(result.coverage<.72&&foot<.0029){
    let metric=(crossing.xy+vec2f(1.321,2.433)*crossing.w)/.0097;
    let seed=rainHash(floor(metric));
    let off=(fract(metric)-(.16+.68*seed.xy))*.0097;
    let r=.00022+.00096*seed.z*seed.z;
    if(dot(off,off)<sq(1.78*r)){
      let cap=capHit(off,vec2f(r,r*(.92+.28*seed.x)),.22*seed.y-.11,.53+.193*seed.y,incident,foot);
      if(cap.coverage>result.coverage){result=cap;}
    }
 }
 return result;
}
fn localToWorld(v:vec3f,ny:f32)->vec3f{return vec3f(v.x,-ny*v.z,-v.y);}
fn capToWorld(p:vec4f,slot:vec4f)->vec3f{
  return vec3f(slot.x+p.x,slot.z,slot.y-p.y);
}
fn airborne(p:vec3f,d:vec3f,foot:f32)->f32{
 // Rain streaks cross depth layers *outside* the pane. The lines stay
 // vertical in world space when the eye tilts. Nearest and distant layers
 // have independent velocity and parallax.
 var scattering=0.;
 let time=f.drops.x;
 for(var i=0;i<3;i++){
   let j=f32(i);
   let t=(.36+.842*j+1.63*j*j)/max(.23,abs(d.y));
   let w=p+d*t;
   let skew=.106+.029*j+.008*sin(time*.79+2.12*j);
   let x=w.x+w.z*skew;
   let scale=.066+.037*j;
   let col=floor(x/scale);
   let speed=2.74+.541*j+rainHash(vec2f(col,j)).x*1.74;
   let spacing=.53+j*.117;
   let field=vec2f(x/scale,(w.z+time*speed)/spacing);
   let h=rainHash(floor(field)+j*4.31);
   let delta=fract(field)-(.12+.76*h.xy);
   let width=clamp((.00046+.00078*h.z+.49*foot+t*f.mode.w/f.extent.x*.42)/scale,.005,.092);
   let fade=1.-smoothstep(.021,.059+.055*h.y,abs(delta.y));
   scattering+=(1.-smoothstep(.0,width,abs(delta.x)))*fade*(.059+.215*h.z)/(1.+.51*j);
 }
 return min(scattering,.31);
}
fn dielectricFresnel(inc:f32,exitCos:f32)->f32{
 let a=(1.333*inc-exitCos)/max(.001,1.333*inc+exitCos);
 let b=(inc-1.333*exitCos)/max(.001,inc+1.333*exitCos);
 return satur(.5*(a*a+b*b));
}
fn dropRay(start:vec3f,dir:vec3f,plane:vec4f,foot:f32,budget:u32)->vec3f{
  let outside=-plane.w*dir.y;
  if(outside>.12){return sky(dir);}
  // A reflected ray which escaped back into the apartment sees its real
  // furnishings and light state, including the refitted cloth triangles.
  let offset=vec3f(0.,plane.w*.0068,0.);
  let behind=select(start+offset,start+dir*.002,outside>0.);
  let hit=traceHit(behind,dir,21.,budget);
  if(hit.index==0xffffffffu){
    return sky(dir)*select(.24,1.,outside>=0.);
  }
  return incomingAt(hit.index,hit.bary,max(.0009,foot*1.39+hit.distance*.0028));
}
fn wetLight(crossing:vec4f,rd:vec3f,reference:vec3f,cone:f32,secondary:bool)->vec3f{
 let plane=f.panes[u32(crossing.w)*2u];
 let glassNormal=vec3f(0.,plane.w,0.);
 let point=capToWorld(crossing,plane);
 let footprint=cone/max(.35,abs(rd.y));
 let wi=refract(rd,glassNormal,1./1.333);
 let local=vec3f(wi.x,-wi.z,-plane.w*wi.y);
 let h=bead(crossing,local,footprint);
 var color=reference;
 if(!secondary){
    let path=airborne(point,rd,footprint);
    let silver=vec3f(1.,1.073,1.136)*f.outside.rgb*1.79;
    color=mix(reference,silver,path);
 }
 if(h.coverage<.006){return color;}
 let outward=localToWorld(h.normal,plane.w);
 let start=point+localToWorld(h.point,plane.w);
 // Water-to-air Fresnel, including total internal reflection on the rim.
 let cosIn=satur(dot(wi,outward));
 let transmitted=refract(wi,-outward,1.333);
 let total=dot(transmitted,transmitted)<.001;
 let fresnel=select(dielectricFresnel(cosIn,abs(dot(outward,transmitted))),1.,total);
 let reflected=reflect(wi,outward);
 // A ray can hit the spherical cap a second time or leave back through
 // the parallel solid slab. Resolve both before testing room geometry.
 let back=refract(reflected,-glassNormal,1.333);
 let n2=normalize(outward+2.*cosIn*reflected);
 let next=refract(reflected,-n2,1.333);
 var bounce=next;
 if(dot(reflected,glassNormal)>.66&&dot(back,back)>.2){bounce=back;}
 if(dot(bounce,bounce)<.2){bounce=reflect(reflected,n2);}
 let budget=select(1120u,486u,f.mode.x>.5||f.mode.z>.5);
 var refracted=vec3f(0.);
 if(!total){
    refracted=dropRay(start,transmitted,plane,footprint,budget);
 }
 var reflectedRoom=vec3f(.066,.071,.072)*f.fill.rgb;
 if(!secondary&&(fresnel>.034||dot(bounce,glassNormal)>.60)){
    reflectedRoom=dropRay(start,bounce,plane,footprint,budget);
 }else if(dot(bounce,glassNormal)<0.){reflectedRoom=sky(bounce);}
 let exitEnergy=select(1.,.871,total);
 let water=mix(refracted,reflectedRoom,fresnel)*exitEnergy;
 return mix(color,max(vec3f(0.),water),h.coverage*.982);
}
fn windowRadiance(p:vec3f,d:vec3f,cone:f32)->vec3f{
 let original=sky(d);
 if(f.weather.y>.5&&cone<.006){
   let point=windowCrossing(p,d);
   if(point.w>=0.){return wetLight(point,d,original,cone,true);}
 }
 return original;
}
`

// Wet glass is evaluated on the same native sample grid as the optics pass.
// The rigid-room accumulation stays intact while the cap intersections move.
export const rainPass=`
@compute @workgroup_size(8,8,1)
fn windowWater(@builtin(global_invocation_id) cell:vec3u){
 if(any(cell.xy>=vec2u(f.extent.xy))){return;}
 let pixel=vec2i(cell.xy);
 let dry=textureLoad(lastSpec,pixel,0);
 let light=textureLoad(primaryMap,pixel,0);
 let transmission=satur(1.-light.w);
 if(transmission<.019){textureStore(nextSpec,pixel,dry);return;}
 let uv=(vec2f(cell.xy)+.5)/f.extent.xy;
 // Subtract the camera integration offset. The water surface is solved
 // independently, so a pinned drop does not vibrate as the scene converges.
 let d=ray(uv-vec2f(f.drops.w,f.referenceSun.w)/f.extent.xy);
 let crossing=windowCrossing(pupilEye(),d);
 if(crossing.w<0.){textureStore(nextSpec,pixel,dry);return;}
 let cone=max(.000011,crossing.z*f.mode.w/f.extent.x);
 let original=sky(d);
 let wet=wetLight(crossing,d,original,cone,false);
 // Radiance behind the glass changes. Indoor lights, etched shade, net
 // curtains, window reflections and their antialiasing remain in the image.
 let illumination=max(light.rgb+(wet-original)*transmission,vec3f(.000003));
 let vignette=1.026-.142*satur(dot(uv-.5,uv-.5));
 let change=film(illumination*vignette)-film(light.rgb*vignette);
 textureStore(nextSpec,pixel,vec4f(clamp(dry.rgb+change,vec3f(0.),vec3f(1.)),dry.a));
}
`
