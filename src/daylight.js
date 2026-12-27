import {finishWGSL} from './finish.js'
import {motionShader} from './dynamics.js'
import {libraryShader} from './loom.js'
// All color and light values stay scene-linear until the final display pass.
// Matrices come from the same Three.js camera in the original Z-up world.
export const frameBlock=`
struct Frame {
  vp : mat4x4f, lightVP : mat4x4f,
  eye : vec4f, right : vec4f, up : vec4f, forward : vec4f, sun : vec4f,
  extent : vec4f, // G-buffer (xy) and trace (zw)
  options : vec4f, // exposure, switched lights, sample number, quality phase
  mode : vec4f, // moving, reduced motion cost, phone, horizontal spread
  limits : vec4u, // escape BVH count, split point, iteration budget, image layers
  solar : vec4f, // incident power divided by pi
  camera : vec4f, // delta t, aperture, wind phase, motion enabled
  optical : vec4f, // exposure bias, reset, centre focus, reserved
  pupil : vec4f,
  previousVP:mat4x4f, previousEye:vec4f, jitterStep:vec4f,
  stability:vec4f, // locked rigid frame, local pass, recovery length, fabric activity
  fill:vec4f, outside:vec4f, weather:vec4f, drops:vec4f,
  referenceSun:vec4f, panes:array<vec4f,12>,
}
@group(0) @binding(15) var<storage,read> eyeMeter:vec4f;
fn lensDelta()->vec2f{
 // Normal focal distances remain crisp. Open up only for close examination.
 let focus=max(.21,eyeMeter.y);
 let nearField=1.-smoothstep(.72,2.64,focus);
 // Stop down for macro work so neighbouring florets resolve as well.
 return f.pupil.xy*(.00032+mix(.00154,.0049,smoothstep(.35,.92,focus))*nearField)*f.camera.y;
}
fn pupilEye()->vec3f{
 let lens=lensDelta();
 return f.eye.xyz+f.right.xyz*lens.x+f.up.xyz*lens.y;
}
fn projectLens(p:vec3f)->vec4f{
 let clip=f.vp*vec4f(p,1.);
 let shift=lensDelta()*(clip.w/max(.21,eyeMeter.y)-1.);
 return glClip(vec4f(clip.xy+shift,clip.zw));
}
@group(0) @binding(0) var<uniform> f:Frame;
fn satur(x:f32)->f32{return clamp(x,0.0,1.0);}
fn sq(x:f32)->f32{return x*x;}
fn power5(x:f32)->f32{return x*x*x*x*x;}
fn ray(uv:vec2f)->vec3f{
  let delta=lensDelta()/max(.21,eyeMeter.y);
  return normalize(f.forward.xyz+f.right.xyz*(uv.x*2.-1.-delta.x)+f.up.xyz*(1.-uv.y*2.-delta.y));
}
fn glClip(v:vec4f)->vec4f{
  return vec4f(v.xy,(v.z+v.w)*.5,v.w);
}
`
export const layoutBlock=`
struct Material{
  base:vec4f, lamp:vec4f, layer:vec4f, config:vec4f
}
@group(0) @binding(1) var<storage, read> surfaces:array<Material>;
@group(0) @binding(2) var tiles:texture_2d_array<f32>;
@group(0) @binding(3) var tiled:sampler;
@group(0) @binding(4) var panorama:texture_2d<f32>;
@group(0) @binding(5) var linearRepeat:sampler;
fn sky(d:vec3f)->vec3f{
  let uv=vec2f(.5-(atan2(d.y,d.x)+.43)*.159154943,acos(clamp(d.z,-1.,1.))*.318309886);
  let packedLight=textureSampleLevel(panorama,linearRepeat,uv,0.).rgb;
  let original=select(packedLight,packedLight*packedLight*4.608,f.sun.w>.5);
  let cloud=f.weather.x;let wet=f.weather.y;
  let l=satur(dot(f.sun.xyz,d));
  let horizon=exp(-8.8*abs(d.z));
  let h=smoothstep(-.048,.114,d.z);
  let Y=dot(original,vec3f(.2126,.7152,.0722));
  let upper=smoothstep(.32,1.14,Y)*smoothstep(-.106,.046,d.z);
  let air=vec3f(.41,.644,1.05)+vec3f(.383,.27,.11)*horizon;
  let skyTint=mix(air,vec3f(.873,.916,.99),cloud);
  let sunSide=satur(dot(normalize(vec3f(d.xy,.001)),normalize(vec3f(f.sun.xy,.001))));
  let haze=f.weather.z*pow(sunSide,3.8);
  let twilight=f.weather.z*horizon;
  let glow=f.solar.xyz*(.27*pow(l,64.)+.81*pow(l,1080.)+15.*smoothstep(.999975,.999992,l));
  let mist=cloud*.061*horizon+wet*(.029+.123*horizon);
  var radiance=mix(vec3f(Y),original,f.outside.w);
  // Keep the high-frequency mountain and treeline contours. Cloud colour
  // and low-sun Mie-like forward scatter change by direction in world space.
  radiance*=mix(vec3f(1.),skyTint,upper);
  radiance*=mix(vec3f(1.),vec3f(1.08,.845,.63),satur(f.weather.z*.7)*(1.-upper));
  radiance=mix(radiance,vec3f(.483,.588,.71),mist);
  radiance*=f.outside.rgb;
  radiance+=vec3f(.75,.328,.073)*haze*(.186+.745*horizon)*(.1+.74*upper+.16*h);
  radiance+=vec3f(.231,.063,.014)*twilight*upper;
  return max(vec3f(0),radiance+glow);
}
`
export const triangleBlock=`
@vertex fn fullscreen(@builtin(vertex_index) v:u32)->@builtin(position) vec4f {
  return vec4f(f32(v&1u)*4.-1.,f32(v>>1u)*4.-1.,0.,1.);
}
`
export const mipShader=`
@group(0) @binding(0) var sourceTex:texture_2d_array<f32>;
@group(0) @binding(1) var nextTex:texture_storage_2d_array<rgba8unorm,write>;
override gamma:bool;
@compute @workgroup_size(8,8,1)
fn down(@builtin(global_invocation_id) id:vec3u){
 if(any(id.xy>=textureDimensions(nextTex))){return;}
 let k=i32(id.z);let p=vec2i(id.xy)*2;
 let linear=.25*(textureLoad(sourceTex,p,k,0)+textureLoad(sourceTex,p+vec2i(1,0),k,0)+textureLoad(sourceTex,p+vec2i(0,1),k,0)+textureLoad(sourceTex,p+vec2i(1,1),k,0));
 var value=linear;
 if(gamma){
   value=vec4f(select(linear.rgb*12.92,1.055*pow(linear.rgb,vec3f(1./2.4))-vec3f(.055),linear.rgb>vec3f(.0031308)),linear.a);
 }
 textureStore(nextTex,vec2i(id.xy),k,value);
}
`
export const surfaceShader=frameBlock+layoutBlock+triangleBlock+motionShader+libraryShader+`
@group(0) @binding(23) var<storage,read> hiddenLight:array<vec4u>;
@group(0) @binding(24) var<storage,read> lining:array<vec2u>;
@group(0) @binding(25) var planarLight:texture_2d_array<f32>;
@group(0) @binding(26) var<uniform> lightPlanes:array<vec4f,12>;
@group(0) @binding(27) var sunlightVeil:texture_2d<f32>;
@group(0) @binding(6) var<storage,read> offsets:array<vec4f>;
@group(0) @binding(7) var relief:texture_2d_array<f32>;
@group(0) @binding(8) var highColor:texture_2d_array<f32>;
@group(0) @binding(9) var highRelief:texture_2d_array<f32>;
@group(0) @binding(10) var shadow:texture_depth_2d_array;
@group(0) @binding(11) var depthCheck:sampler_comparison;
struct Vertex{
 @location(0) pos:vec4i,
 @location(1) norm:vec2f,
 @location(2) uv:vec2f,
 @location(3) fromSun:vec4f,
 @location(4) fromLamp:vec4f,
 @location(5) stitch:u32,
 @location(6) reveal:u32,
 @location(7) rebound:vec3u,
 @builtin(instance_index) id:u32,
 @builtin(vertex_index) vertex:u32
}
struct Surface{
 @builtin(position) pos:vec4f,
 @location(0) world:vec3f, @location(1) normal:vec3f,
 @location(2) uv:vec2f, @location(3) day:vec4f, @location(4) bulb:vec4f,
 @location(5) @interpolate(flat) mid:u32,
 @location(6) responseShift:f32, @location(7) textileRegion:f32,
 @location(8) referenceEnergy:vec3f, @location(9) sunReturn:vec3f
}
struct GBuffer{
 @location(0) color:vec4f,
 @location(1) surface:vec4f,
 @location(2) weight:vec4f,
 @location(3) diffuse:vec4f,
}
struct DepthResult{
 @builtin(position) pos:vec4f, @location(0) uv:vec2f, @location(1) @interpolate(flat) mid:u32
 ,@location(2) world:vec3f
}
`+finishWGSL+`
@vertex fn sunVertex(a:Vertex)->DepthResult{
 let t=offsets[a.id];
 var p=vec3f(a.pos.xyz)*t.w+t.xyz;
 if(a.stitch!=0u&&f.optical.w>.5){p+=deformCloth(a.stitch).d.xyz;}
 return DepthResult(glClip(f.lightVP*vec4f(p,1.)),a.uv,u32(a.pos.w),p);
}
@fragment fn sunVeil(a:DepthResult)->@location(0) vec4f{
 let n=evenUnit(cross(dpdx(a.world),dpdy(a.world)));
 let cloth=surfaces[a.mid];
 let angle=max(.235,abs(dot(n,f.sun.xyz)));
 let density=.112+.18*cloth.layer.x;
 // Crossing the same folded sheer twice should transmit less energy.
 let thru=exp(-density/angle);
 return vec4f(thru,thru,thru,1.);
}
@fragment fn sunDepth(a:DepthResult){
 let cfg=surfaces[a.mid].config;let flags=u32(cfg.x);
 if((flags&3u)!=0u){discard;}
 if((flags&4u)!=0u&&cfg.w>=0.){
   let v=textureSampleLevel(tiles,linearRepeat,a.uv,i32(cfg.w),.65).w;
   if(v<select(.36,.32,(flags&512u)!=0u)){discard;}
 }
}
@vertex fn solidVertex(a:Vertex)->Surface{
 let t=offsets[a.id];
 var s:Surface;
 s.world=vec3f(a.pos.xyz)*t.w+t.xyz;
 let z=1.-abs(a.norm.x)-abs(a.norm.y);
 let planar=a.norm-select(vec2f(-1.),vec2f(1.),a.norm>=vec2f(0.))*max(-z,0.);
 s.normal=normalize(vec3f(planar,z));
 s.responseShift=0.;
 s.textileRegion=select(0.,1.,a.stitch!=0u||a.reveal!=0u);
 var moved=vec3f(0.);
 var changeDay=1.;var changeLamp=1.;
 if(a.stitch!=0u&&f.optical.w>.5){
   let changes=deformCloth(a.stitch);
   moved=changes.d.xyz;
   s.world+=moved;
   s.responseShift=length(moved);
   let initial=s.normal;
   let rr=changes.twist.xyz;
   let rad=cross(rr,s.normal);
   s.normal=normalize(s.normal+rad+cross(rr,rad)/max(.18,1.+changes.twist.w));
   // The baked indirect component is fixed in the room, not to the cloth.
   // Transport the broad southern window and overhead lamp lobes relative
   // to each vertex's resting normal. Add change in local sky visibility.
   let family=stitches[(a.stitch>>24u)-1u].w;
   let p=s.world-moved;
   let center=select(select(1.904,5.558,p.x>3.62),9.599,p.x>8.);
   let window=vec3f(center,select(-11.97,-10.385,p.x>8.),1.602);
   let key=normalize(window-p);
   let up=vec3f(.0,.0,1.);
   let face=select(-1.,1.,dot(s.normal,pupilEye()-s.world)>=0.);
   let sky0=face*dot(key,initial);let sky1=face*dot(key,s.normal);
   let loft0=face*dot(up,initial);let loft1=face*dot(up,s.normal);
   let cavity=changes.d.w;
   let aDay=.34+.80*max(.0,sky0)+.20*max(.0,loft0);
   let bDay=.34+.80*max(.0,sky1)+.20*max(.0,loft1);
   let response=select(.355,.884,family>=2u);
   changeDay=clamp(mix(1.,bDay/aDay,response)*(1.+cavity),.34,1.64);
   changeLamp=clamp((.58+.42*max(.0,loft1))/(.58+.42*max(.0,loft0))*(1.+cavity),.47,1.39);
 }
 s.pos=projectLens(s.world);
 s.uv=a.uv;s.mid=u32(a.pos.w);
 s.day=pow(a.fromSun,vec4f(2.222222))*vec4f(2.40964,2.40964,2.40964,1.);
 s.bulb=pow(a.fromLamp,vec4f(2.222222))*vec4f(1.81818,1.81818,1.81818,1.);
 // For a fold seen from inside-out, its inner and outer irradiance
 // can differ by two orders of magnitude. The reverse bake uses the
 // same vertex ordering, including the sewn band and the cuff lining.
 var backRatio=0.;
 if(a.stitch!=0u){
   let header=lining[a.id];
   let other=lining[header.x+a.vertex];
   let eye=normalize(pupilEye()-s.world);
   let facing=dot(s.normal,eye);
   let family=stitches[(a.stitch>>24u)-1u].w;
   // Filled quilts and throws have distinct inner and outer surfaces.
   // Don't fade in the dark inner bake at an exterior grazing angle.
   let thick=family>=2u;
   backRatio=1.-select(smoothstep(-.162,.162,facing),smoothstep(-.344,-.019,facing),thick);
   let through=select(0.,.026,family<2u);
   let ratio=mix(through,1.-through,backRatio);
   let behindDay=pow(unpack4x8unorm(other.x),vec4f(2.222222))*vec4f(2.40964,2.40964,2.40964,1.);
   let behindLamp=pow(unpack4x8unorm(other.y),vec4f(2.222222))*vec4f(1.81818,1.81818,1.81818,1.);
   s.day=mix(s.day,behindDay,ratio);s.bulb=mix(s.bulb,behindLamp,ratio);
 }
 if(a.reveal!=0u&&f.optical.w>.5){
    let alt=hiddenLight[a.reveal];
    let gap=select(deformCloth(alt.x).d.xyz-moved,moved,alt.w==1u);
    let away=length(gap);
    if(a.stitch!=0u){s.responseShift=max(away,s.responseShift);}
    let bedding=a.stitch!=0u && s.world.z<.995 && s.world.y> -10.01;
    let reach=select(.141,.086,bedding);
    let reveal=smoothstep(.003,reach,away)*select(.783,.44,alt.w==1u);
    // Only soften the inner face if the raised edge can admit light.
    let rim=select(0.,backRatio*smoothstep(.005,.074,away),bedding&&alt.w==1u);
    let openDay=pow(unpack4x8unorm(alt.y),vec4f(2.222222))*vec4f(2.40964,2.40964,2.40964,1.);
    let openBulb=pow(unpack4x8unorm(alt.z),vec4f(2.222222))*vec4f(1.81818,1.81818,1.81818,1.);
    s.day=mix(s.day,max(s.day,openDay),reveal);
    s.bulb=mix(s.bulb,max(s.bulb,openBulb),reveal);
    s.day=vec4f(max(s.day.rgb,vec3f(.118,.104,.090)*rim),s.day.w);
    s.bulb=vec4f(max(s.bulb.rgb,vec3f(.046,.028,.017)*rim),s.bulb.w);
 }
 s.day=vec4f(s.day.xyz*changeDay,s.day.w);
 s.bulb=vec4f(s.bulb.xyz*changeLamp,s.bulb.w);
 // The first triplet encodes the indirect response to the old light.
 // Unpack three other RGB triples from 12 bytes, square before interpolation.
 let u=unpack4x8unorm(a.rebound.x);
 let v=unpack4x8unorm(a.rebound.y);
 let w=unpack4x8unorm(a.rebound.z);
 let bounce=select(select(vec3f(u.w,v.xy),vec3f(v.zw,w.x),f.weather.w>1.5),w.yzw,f.weather.w>2.5);
 s.referenceEnergy=u.xyz*u.xyz*f.referenceSun.xyz*changeDay;
 s.sunReturn=bounce*bounce*f.solar.xyz*changeDay;
 return s;
}
@fragment fn horizon(@builtin(position) p:vec4f)->GBuffer{
 // Alpha carries the real accumulated occlusion between the eye and sky.
 // Opaque mullions set it to one. Sheer curtains transmit only their share.
 return GBuffer(vec4f(sky(ray(p.xy/f.extent.xy)),0.),vec4f(0),vec4f(0),vec4f(0));
}
fn visibility(p:vec3f,n:vec3f,nl:f32,indoor:bool)->f32{
 let q=f.lightVP*vec4f(p,1.);
 let uv=q.xy*vec2f(.5,-.5)+vec2f(.5);
 if(any(uv<vec2f(.006))||any(uv>vec2f(.994))){return -1.;}
 if(nl<=.0001){return 0.;}
 let mobile=f.mode.z>.5;
 let sheer=textureSampleLevel(sunlightVeil,linearRepeat,uv,0.).r;
 let texel=vec2f(1.)/vec2f(textureDimensions(shadow));
 let z=.5*q.z+.5-(.000032+.000092*(1.-abs(dot(n,f.sun.xyz))))*select(1.,2.26,mobile);
 if((!indoor&&f.mode.x>.5)||f.mode.y>.5||(mobile&&f.mode.x>.5)){
   return sheer*textureSampleCompareLevel(shadow,depthCheck,uv,0,z);
 }
 var span=0.;var occluders=0.;
 let probes=select(5,3,mobile);
 for(var i=0;i<probes;i++){
    let a=f32(i)*2.39996;
    let sampleUV=uv+vec2f(cos(a),sin(a))*texel*f32(i)*1.23;
    let v=textureLoad(shadow,vec2i(sampleUV/texel),0,0);
    if(z-v>.00028){span+=z-v;occluders+=1.;}
 }
 let maxRadius=select(6.6,7.5,indoor);
 let radius=clamp(.89+span*64./max(occluders,1.),.89,maxRadius)*select(1.,.52,mobile);
 var sum=0.;
 let taps=select(select(12,18,f.options.w>=0.&&indoor),5,f.mode.x>.5||mobile);
 for(var i=0;i<taps;i++){
   let a=f32(i)*2.39996+f.options.w*1.917;
   let tweak=vec2f(cos(a),sin(a))*sqrt((f32(i)+.43)/f32(taps));
   let tap=uv+tweak*texel*radius;
   sum+=textureSampleCompareLevel(shadow,depthCheck,tap,0,z-.000014*radius)*textureSampleLevel(sunlightVeil,linearRepeat,tap,0.).r;
 }
 return sum/f32(taps);
}
// Only mark objects in the footprint of the current cloth shadows. Static
// occluders are in BOTH light maps, even during a simulation tick.
fn seesWindow(p:vec3f,nl:f32)->bool{
 if(f.pupil.z<.5||nl<.0001){return false;}
 let q=f.lightVP*vec4f(p,1.);
 let uv=q.xy*vec2f(.5,-.5)+.5;
 if(any(uv<vec2f(.005))||any(uv>vec2f(.995))){return false;}
 let xy=vec2i(uv*vec2f(textureDimensions(shadow)));
 let opaqueZ=textureLoad(shadow,xy,1,0);
 let nearZ=textureLoad(shadow,xy,0,0);
 let depth=.5*q.z+.5;
 let curtain=textureLoad(sunlightVeil,xy,0).r<.999;
 return (curtain||(nearZ<opaqueZ-.000065&&nearZ<depth-.00002))&&opaqueZ>=depth-.000225;
}
fn normalBump(n:vec3f,xy:vec2f,e:vec3f,g:vec3f,s:vec2f,t:vec2f)->vec3f{
 let det=s.x*t.y-s.y*t.x;
 if(abs(det)<1e-15){return n;}
 let dir=evenUnit((e*t.y-g*s.y)*sign(det));
 let b=evenUnit((g*s.x-e*t.x)*sign(det));
 return normalize(n*sqrt(max(.08,1.-dot(xy,xy)))+.78*(dir*xy.x+b*xy.y));
}
// Intersection with the measured surface height in local UV space. The
// two reciprocal tangent vectors convert a WORLD-METRE offset to UV at
// this fragment, including after the cloth stretches or folds.
fn reliefHit(recipe:ClothFinish,flags:u32,tex:vec2f,du:vec2f,dv:vec2f,
             ex:vec3f,ey:vec3f,n:vec3f,eye:vec3f)->vec3f{
 let flat=vec3f(tex,1.);
 if(recipe.gloss.z>=0.||(flags&3u)!=0u){return flat;}
 let field=i32(-recipe.gloss.z)-1;
 let fabric=(flags&32u)!=0u;
 let loopedYarn=(flags&4096u)!=0u;
 let wool=(flags&65536u)!=0u;
 let leather=(flags&8192u)!=0u;
 let wood=(flags&32768u)!=0u;
 let wall=(flags&16384u)!=0u;
 // Assumed peak-to-trough heights (metres), independent of UV tiling.
 let yarn=select(select(.00056,.00083,wool),.00146,loopedYarn);
 let grain=select(select(.000047,.00016,wood||wall),.00039,leather);
 let amplitude=select(grain,yarn,fabric);
 let nx=length(ex);let ny=length(ey);let footprint=max(nx,ny);
 let nv=satur(dot(n,eye));
 let determinant=dot(cross(ex,ey),n);
 let strength=(1.-smoothstep(.00096,.0036,footprint))*smoothstep(.114,.48,nv);
 if(strength<.002||abs(determinant)<1.e-13||footprint>amplitude*6.){return flat;}
 let gradX=cross(ey,n)/determinant;
 let gradY=cross(n,ex)/determinant;
 let sx=du*dot(gradX,eye)+dv*dot(gradY,eye);
 let extent=amplitude*strength;
 let stride=sx*(extent/max(.36,nv));
 let footprintUV=max(length(du),length(dv));
 let lod=max(0.,log2(max(footprintUV*6900.,.0001)));
 var u=tex;
 var h=textureSampleLevel(bump4,linearRepeat,u,field,lod).r;
 if(length(stride)*8000.>.18){
    let steps=select(select(5,9,length(stride)*8000.>3.),3,f.mode.x>.5||f.mode.y>.5);
    let step=1./f32(steps);
    var travel=0.;
    var atFront=1.;
    // Step from the nearest shell to the farthest, then interpolate
    // between the last two samples for continuous detail during a drag.
    for(var i=0;i<=steps;i++){
      let q=tex+stride*(.5-travel);
      let level=textureSampleLevel(bump4,linearRepeat,q,field,lod).r;
      let signedHeight=1.-travel-level;
      if(signedHeight<=0.||i==steps){
         travel-=step*satur((-signedHeight)/max(1.e-6,atFront-signedHeight));
         h=satur(1.-travel);u=tex+stride*(.5-travel);
         break;
      }
      atFront=signedHeight;travel+=step;
    }
 }
 // Short horizon towards the window. The darkening is local to crevices,
 // independent of the broad visibility computed by the sun and GI passes.
 let L=normalize(.78*f.sun.xyz+vec3f(0.,0.,.44));
 let lx=du*dot(gradX,L)+dv*dot(gradY,L);
 let q=lx*extent;
 let a=textureSampleLevel(bump4,linearRepeat,u+q*.51,field,lod).r;
 let b=textureSampleLevel(bump4,linearRepeat,u-q*.47,field,lod).r;
 let ao=max(0.,.5*(a+b)-h-.016);
 let shadow=satur((a-h-max(.024,.41*dot(n,L)))*1.73);
 let cavity=min(.156,(ao*.29+shadow*.11)*strength);
 return vec3f(u,1.-cavity);
}
@fragment fn shade(s:Surface)->GBuffer{
 let mt=surfaces[s.mid];let cfg=mt.config;let flags=u32(cfg.x);
 let leaf=(flags&8u)!=0u;let glass=(flags&1u)!=0u;let sheer=(flags&2u)!=0u;
 let dx=dpdx(s.uv);let dy=dpdy(s.uv);
 let a=dpdx(s.world);let b=dpdy(s.world);
 var c=vec4f(mt.base.rgb,1.);
 var detail=vec4f(.5,.5,mt.base.w,mt.lamp.w);
 let raw=palette[s.mid];
 let wo=normalize(pupilEye()-s.world);
 var geo=normalize(s.normal);
 if(dot(geo,wo)<0.){geo= -geo;}
 var materialUV=s.uv;
 if(raw.layer.x>.5){
    let recessed=reliefHit(raw,flags,s.uv,dx,dy,a,b,geo,wo);
    materialUV=recessed.xy;
    let nativePair=fullSource(raw,materialUV,dx,dy);
    c=vec4f(nativePair.rgb.rgb*recessed.z,nativePair.rgb.a);detail=nativePair.dr;
 }else if(cfg.y>=0.){
   c=textureSampleGrad(highColor,tiled,s.uv,i32(cfg.y),dx*.74,dy*.74);
   detail=textureSampleGrad(highRelief,tiled,s.uv,i32(cfg.y),dx,dy);
 }else if(cfg.w>=0.){
   c=textureSampleGrad(tiles,tiled,s.uv,i32(cfg.w),dx*.79,dy*.79);
   detail=textureSampleGrad(relief,tiled,s.uv,i32(cfg.w),dx,dy);
 }
 if((flags&4u)!=0u){
   var cut=select(.36,.305,(flags&512u)!=0u);
   if(c.a<cut){discard;}
 }
 let id=s.mid;var tile=c.rgb;let p=s.world;
 var geomN=normalBump(geo,detail.xy*2.-vec2f(1.),a,b,dx,dy);
 let area=max(length(a),length(b));
 let axis0=a*dy.y-b*dx.y;
 let dir=select(evenUnit(axis0),select(vec3f(1,0,0),vec3f(0,1,0),abs(geomN.x)>.88),dot(axis0,axis0)<1.e-18);
 let dist=length(pupilEye()-p);
 let coat=finish(flags,p,geomN,dir,materialUV,area,tile,detail.z);
 tile=coat.rgb;
 // Front-silvered planes and flat architectural glass cannot inherit
 // the procedural grain of painted surfaces. Even tiny perturbations
 // at grazing angles magnify into several pixels at the far door frame.
 let flatMirror=(flags&128u)!=0u;
 let coatedGlass=(flags&131072u)!=0u;
 let polished=(flags&524288u)!=0u;
 let clean=flatMirror||coatedGlass||polished||(flags&64u)!=0u;
 let n=select(coat.n,geo,clean);
 let nv=satur(dot(n,wo));
 let refl=reflect(-wo,n);
 if(glass){
   if(coatedGlass){
      // A thin lens with a matched internal surface. Keep one optical
      // interface here. Trace the open drum and reflected room separately.
      if(dot(wo,s.normal)<0.){discard;}
      // Effective reflectance of the two air/glass interfaces. The inner
      // reflection loses energy crossing the (tinted) cover twice.
      let pane=.039+.961*power5(1.-nv);
      let fr=pane+(1.-pane)*pane*.73;
      return GBuffer(vec4f(vec3f(.010,.015,.016),.146+fr*.88),vec4f(geo,dist),
           vec4f(vec3f(fr),.038),vec4f(vec3f(.665,.791,.836),-3.));
   }
   let win=(flags&64u)!=0u;
   if(win&&dot(wo,s.normal)<0.){discard;}
   let fresnel=.027+.74*power5(1.-nv);
   let density=1.-luma(tile);
   let fluted=(flags&2048u)!=0u;
   let opacity=select(select(.073+.45*density+.55*detail.z,.013,win),.24+.26*power5(1.-nv),fluted);
   let alpha=clamp(opacity+fresnel*.52,.019,.92);
   let tint=tile*(.031+.26*detail.z+.165*density)*(.38+.62*f.fill.w)+.009*sky(refl)+select(vec3f(0),vec3f(.078,.058,.037)*nv,fluted);
   let reflected=min(.48,fresnel*select(1.30,.82,win));
   return GBuffer(vec4f(tint,alpha),vec4f(n,dist),vec4f(vec3f(reflected),detail.z),vec4f(tile,select(-1.,-2.,win)));
 }
 let indoor=true;
 var day=s.day.rgb;var bulb=s.bulb.rgb;var ao=s.bulb.w;
 if(cfg.z<-.5&&abs(geo.x)>.99995){
   // Bilinear irradiance in the physical surface's own (Y,Z) coordinates.
   // The ring, switches, glass, drum, shadows and pigment remain 3D.
   let code=u32(-cfg.z);
   let first=code>>4u;
   for(var j=0u;j<(code&15u);j++){
      let k=first+j;
      let plane=lightPlanes[k];
      if(abs(plane.x-p.x)>.000063){continue;}
      let tc=((p.yz-plane.yz)*plane.w+.5)/vec2f(textureDimensions(planarLight));
      if(any(tc<=vec2f(0.))||any(tc>=vec2f(1.))){continue;}
      let natural=textureSampleLevel(planarLight,linearRepeat,tc,i32(2u*k),0.);
      let electric=textureSampleLevel(planarLight,linearRepeat,tc,i32(2u*k+1u),0.);
      day=mix(day,2.40964*pow(natural.rgb,vec3f(2.222222)),natural.a);
      bulb=mix(bulb,1.81818*pow(electric.rgb,vec3f(2.222222)),natural.a);
      ao=mix(ao,electric.a,natural.a);
      break;
   }
 }
 let lightOn=f.options.y;
 day=max(day*.075,day-s.referenceEnergy)*f.fill.rgb+s.sunReturn;
 var d=day+bulb*lightOn*.936+vec3f(.011,.011,.013)*(.21+ao*.79)*f.fill.w;
 let sun=f.sun.xyz;
 let sunlight=f.solar.xyz;
 let cosine=dot(n,sun);
 let nl=select(max(cosine,0.),abs(cosine),leaf||sheer);
 var shine=0.;
 if(sunlight.r>.0001){shine=visibility(p,geo,nl,indoor||sheer);}
 let direct=vec3f(max(0.,shine));
 let beam=direct*nl;
 if(sheer){
   let fold=satur(abs(dot(geo,vec3f(.31,.86,.2))));
   let hem=1.-smoothstep(.00045,.0011,area);
   let texel=.5+.25*(sin(s.uv.x*1244.)+sin(s.uv.y*1221.));
   let alpha=clamp(.115+mt.layer.x*.262+.214*pow(1.-nv,1.7)+.055*fleck(s.uv*193.)+.065*hem*texel,.139,.577);
   let cloth=tile*(.47*d+vec3f(.47,.464,.431)*(.50+.67*fold)*f.fill.rgb+sunlight*(.33*beam));
   return GBuffer(vec4f(cloth,alpha),vec4f(geo,dist),vec4f(0,0,0,1),vec4f(0,0,0,select(4.,2.,s.responseShift>.00014)));
 }
 let key=sunlight*beam;
 let fabric=(flags&32u)!=0u;
 var f0=mix(vec3f(.04+.019*mt.layer.w),tile,detail.w);
 if(leaf){f0=vec3f(.028);}
 if(fabric){f0=vec3f(.016);}
 let rough=select(select(coat.rough,mt.base.w,polished),.019,flatMirror);
 let fr=power5(1.-nv);
 let fresnel=f0+(vec3f(1.)-f0)*fr;
 var reflectWeight=fresnel*(1.-.82*rough*rough)*coat.shine;
 if(leaf){reflectWeight*=.57;}
 if(fabric){reflectWeight*=.51;}
 let diffuse=tile*(1.-detail.w)*(vec3f(1.)-fresnel*.49);
 var diffuseLight=diffuse*d;
 var color=diffuseLight+diffuse*key;
 if(leaf){
   let forwardScatter=power5(satur(dot(-wo,sun)));
   let back=smoothstep(-.05,.24,-cosine);
   let side=mix(diffuse,coat.tr*(1.+.67*forwardScatter),back);
   let rim=pow(1.-nv,2.1);
   let thinSky=coat.tr*d*vec3f(.12,.135,.097);
   color=diffuseLight+thinSky+side*key+rim*.07*tile*d;
 }
 if(fabric){
   // Charlie microfibre distribution with Neubelt visibility. The broad
   // diffuse horizon accounts for grazing reflection from the thread lobes.
   let H=evenUnit(wo+sun);
   let invR=1./max(.085,rough*rough);
   let charlie=(2.+invR)*pow(max(1.e-5,1.-sq(satur(dot(n,H)))),.5*invR)*.5;
   let vis=1./max(.1,4.*(nl+nv-nl*nv));
   let threads=pow(1.-nv,2.18);
   let strength=select(.913,1.135,(flags&4096u)!=0u);
   let scatter=sqrt(tile)*(.094+mt.layer.z*.694)*strength;
   color+=scatter*(d*(.095+threads*.914)+key*(.045+min(.69,charlie*vis)));
   let weaveResponse=clamp(.76*(dot(n,sun)-dot(geo,sun))+.28*dot(n-geo,wo),-.183,.188);
   color+=diffuseLight*weaveResponse*(1.-.89*f.weather.x);
 }
 if(shine>0.&&cosine>0.&&nv>0.){
   // Finite solar disc and a pixel footprint cap keep tiny reflective
   // leaves from becoming high-energy single-pixel flashes.
   let footprint=select(0.,.127*smoothstep(.002,.028,area),leaf);
   let spec=ggx(n,sun,wo,max(.142,rough+footprint),f0);
   let ceiling=select(select(3.45,.065,fabric),.17,leaf);
   color+=sunlight*shine*min(spec,vec3f(ceiling))*coat.shine;
 }
 if(indoor&&!leaf&&dist<12.&&mt.lamp.r<.01){
   color+=roomSpec(p,n,wo,rough,f0,bulb)*coat.shine;
 }
 if(detail.w>.55&&(flags&128u)==0u){reflectWeight*=.84;}
 var amount=1.-smoothstep(.42,.67,rough);
 if(detail.w>.3||mt.layer.w>.16){amount=1.;}
 if(leaf){amount=.52*(1.-smoothstep(3.6,9.5,dist));}
 if((flags&8192u)!=0u){amount*=.68;}
 if(fabric){amount=0.;}
 let emission=select(mt.lamp.rgb,mt.lamp.rgb*tile*2.18,(flags&1024u)!=0u);
 color+=reflectWeight*d*(1.-amount)+emission*lightOn;
 if(detail.w>.3&&(flags&128u)==0u){
   let gradient=mix(vec3f(.04,.024,.012),vec3f(.22,.18,.135),refl.z*.5+.5);
   color+=reflectWeight*(d*.047+.053*gradient+.026*bulb*lightOn);
 }
 // Store material reflectivity and the indirect share for contact and
 // bounce corrections, so direct light is not darkened a second time.
 let share=satur(luma(diffuseLight)/max(.0001,luma(color)));
 let response=select(diffuse,vec3f(0.),leaf||mt.lamp.r>.1);
 let local=s.textileRegion>0.||seesWindow(p,nl);
 // Indirect share occupies 0..1. Moving textiles and lit neighbours use
 // distinct ranges so a changing shadow doesn't discard fine surface detail.
 let responseClass=select(select(0.,4.,local),2.,s.responseShift>.00014);
 return GBuffer(vec4f(max(color,vec3f(0)),1.),vec4f(n,dist),vec4f(reflectWeight*amount,rough),vec4f(response,share+responseClass));
}`
