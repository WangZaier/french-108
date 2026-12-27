// All procedural detail is anchored to the model, not the pixel. Limit its
// bandwidth to the pixel footprint both in the still view and while walking.
export const finishWGSL=`
struct Emitter{source:vec4f, tint:vec4f}
@group(0) @binding(14) var<storage,read> lamps:array<Emitter>;
const gold=6.28318530718;
fn hashCell(p:vec2f)->f32 {
 var t=fract(vec3f(p.xyx)*vec3f(.1031,.103,.0973));
 t+=vec3f(dot(t,t.yzx+vec3f(33.33)));
 return fract((t.x+t.y)*t.z);
}
fn fleck(st:vec2f)->f32 {
 let cell=floor(st);let d=fract(st);let k=d*d*(3.-2.*d);
 return mix(mix(hashCell(cell),hashCell(cell+vec2f(1,0)),k.x),
            mix(hashCell(cell+vec2f(0,1)),hashCell(cell+vec2f(1,1)),k.x),k.y)-.5;
}
fn evenUnit(d:vec3f)->vec3f{return d*inverseSqrt(max(dot(d,d),1e-15));}
fn luma(col:vec3f)->f32{return dot(col,vec3f(.2126,.7152,.0722));}
fn worldUV(p:vec3f,n:vec3f)->vec2f{
 let v=abs(n);
 return select(select(p.yz,p.xz,v.y>v.x),p.xy,v.z>max(v.x,v.y));
}
fn perturb(n:vec3f,axis:vec3f,delta:vec2f)->vec3f{
 let across=evenUnit(cross(n,axis));
 return normalize(n+delta.x*cross(across,n)+across*delta.y);
}
fn ggx(n:vec3f,L:vec3f,V:vec3f,rough:f32,f0:vec3f)->vec3f{
 let nv=max(dot(n,V),.006);let nl=satur(dot(n,L));
 let H=evenUnit(L+V);let nh=satur(dot(n,H));
 let a=sq(max(rough,.093));let a2=a*a;
 let visibility=.25*nl/((nv*(1.-a*.5)+a*.5)*(nl*(1.-a*.5)+a*.5));
 let d=a2/max(1e-8,sq((nh*a)*(nh*a)+(1.-nh*nh)));
 let f90=satur(50.*max(max(f0.r,f0.g),f0.b));
 return (f0+(vec3f(f90)-f0)*power5(1.-satur(dot(V,H))))*d*visibility;
}
// Diffuse illumination is already baked with shadowing. Only integrate the
// finite source highlight here, modulated by measured lamp irradiance.
fn cellSpec(xy:vec2u,P:vec3f,N:vec3f,V:vec3f,r:f32,F:vec3f)->vec3f{
 let index=5u*(xy.x+12u*xy.y);
 var sum=vec3f(0.);
 let reflectV=reflect(-V,N);
 let taps=select(4u,2u,f.mode.y>.5||f.mode.z>.5);
 for(var j=0u;j<taps;j++){
   let lamp=lamps[index+j];
   let delta=lamp.source.xyz-P;let d2=dot(delta,delta);
   if(d2>17.5||dot(delta,N)<=.0){continue;}
   let rad=lamp.source.w;let cone=rad*inverseSqrt(.06+d2);
   let alpha=clamp(sqrt(r*r+.51*cone),.115,.96);
   let correction=reflectV*max(.0,dot(reflectV,delta))-delta;
   let l=evenUnit(delta+correction*min(.73,rad/max(length(correction),.01)));
   let falloff=(1.-smoothstep(5.6,17.5,d2))/(.11+d2);
   let power=lamp.tint.w*.031*falloff;
   sum+=lamp.tint.xyz*power*ggx(N,l,V,alpha,F);
 }
 return sum;
}
// Nearest-emitter lists are stored at the centres of metre-wide cells.
// Never switch lists abruptly on a continuous surface. Most fragments
// sample one list. Only a narrow overlap needs the neighbouring cells.
fn roomSpec(P:vec3f,N:vec3f,V:vec3f,r:f32,F:vec3f,indirect:vec3f)->vec3f{
 let e=luma(indirect);
 if(f.options.y<.01||r>=.86||e<.0002){return vec3f(0.);}
 let xy=clamp(vec2f(P.x,-P.y),vec2f(.5),vec2f(11.5,12.5));
 let at=vec2u(xy);
 let d=fract(xy)-.5;
 let w=.5*smoothstep(vec2f(.30),vec2f(.5),abs(d));
 var sum=cellSpec(at,P,N,V,r,F);
 if(w.x+w.y>0.){
   let other=vec2u(vec2i(at)+select(vec2i(-1),vec2i(1),d>vec2f(0.)));
   if(w.x>0.){sum=mix(sum,cellSpec(vec2u(other.x,at.y),P,N,V,r,F),w.x);}
   if(w.y>0.){
     var row=cellSpec(vec2u(at.x,other.y),P,N,V,r,F);
     if(w.x>0.){row=mix(row,cellSpec(other,P,N,V,r,F),w.x);}
     sum=mix(sum,row,w.y);
   }
 }
 let visibility=smoothstep(.0002,.041,e)*(1.-smoothstep(.78,.86,r));
 return min(sum*visibility,vec3f(3.8))*f.options.y;
}
struct Coat{rgb:vec3f,n:vec3f,tr:vec3f,rough:f32,shine:f32}
fn finish(flags:u32,p:vec3f,n:vec3f,dir:vec3f,uv:vec2f,size:f32,c:vec3f,r:f32)->Coat{
  let weave=(flags&32u)!=0u;
  let plank=(flags&256u)!=0u;
  let pt=worldUV(p,n);
  let roll=1.-smoothstep(.001,.010,size);
  let patina=fleck(uv*37.28+pt*8.63);
  let fibers=fleck(pt*461.)*roll;
  let loops=(flags&4096u)!=0u;
  let hide=(flags&8192u)!=0u;
  let plaster=(flags&16384u)!=0u;
  let grain=(flags&32768u)!=0u;
  let wool=(flags&65536u)!=0u;
  let soft=select(.017,.083,weave);
  var delta=vec2f(fibers,fleck(pt*714.+vec2f(71.,54.))*roll)*select(.017,.065,weave);
  var rough=r+patina*select(.026,.061,plank)+fibers*soft;
  var base=c*(1.+.026*patina+fibers*soft);
  var shine=1.;
  if(weave){
    // Thread coordinates follow the settled garment UV. The narrow smoothstep
    // suppresses frequencies whose weave pitch is below the viewing footprint.
    let t=uv*select(select(494.,362.,wool),207.,loops);
    let w=1.-smoothstep(select(.00026,.00058,loops),select(.00093,.0023,loops),size);
    let bias=vec2f(fleck(uv*17.),fleck(uv*41.07))*.194;
    let wave=(t+bias)*gold;
    let weft=cos(wave.x)*cos(wave.y*.5);
    let warp=sin(wave.y)*sin(wave.x*.5);
    let seed=fleck(uv*73.5)*.046;
    let knit=sin(wave.x+.747*cos(wave.y))*.782+.115*weft;
    let fiber=select(weft-warp,knit,loops)*w;
    let slope=select(vec2f(sin(wave.x),cos(wave.y)),vec2f(cos(wave.x+.79*cos(wave.y)),.626*sin(wave.y)),loops);
    delta+=slope*w*select(.056,.13,loops);
    rough=clamp(rough+seed+.069*fiber,.45,.93);
    base*=1.+seed+.088*fiber+.038*fleck(uv*191.)*roll;
    shine=select(.81,.69,loops);
  }else if(hide){
    let sc=uv*vec2f(192.,148.);
    let pores=vec2f(fleck(sc),fleck(1.68*sc+vec2f(31.,4.)));
    let d=1.-smoothstep(.0013,.0063,size);
    delta+=pores*d*.079;
    rough=clamp(.314+.409*rough+.065*pores.x*d+.048*fleck(uv*28.),.391,.641);
    shine=.759;
    base*=1.+pores.x*.059*d;
  }else if(plaster){
    let paint=1.-smoothstep(.00032,.00155,size);
    delta=(delta*.24+vec2f(fleck(pt*539.),fleck(pt*483.13))*.004)*paint;
    base=c*(1.+.003*fleck(pt*5.6)+.005*fibers*paint);
    rough=clamp(r+.009*patina,.74,.94);
    shine=.55;
  }else if(grain){
    let rnd=fleck(uv*vec2f(17.,442.));
    let d=1.-smoothstep(.001,.009,size);
    let pores=.026*d*rnd;
    delta.y+=pores;
    rough+=.047*rnd;
    base*=1.+pores;
  }
  if((flags&262144u)!=0u){
    // Ground aluminium on a turning has fine lines around the dial.
    let polish=1.-smoothstep(.00015,.00164,size);
    let tool=fleck(uv*vec2f(29.,2560.))+.46*fleck(uv*vec2f(82.,1247.));
    delta=vec2f(0.,tool*.009*polish);
    rough=r+.054*tool*polish;
    base=c*(1.+polish*tool*.119);
  }else if((flags&1048576u)!=0u){
    let orangePeel=(fleck(uv*827.)+.39*fleck(uv*1566.))*roll;
    delta=vec2f(orangePeel,fleck(uv*938.)*roll)*.0041;
    rough=r+orangePeel*.043;
    base=c*(1.+.009*orangePeel);
  }else if((flags&(524288u|2097152u|4194304u|131072u|128u|64u))!=0u){
    delta=vec2f(0.);rough=r;base=c;
  }
  return Coat(base,perturb(n,dir,delta),base*.59,clamp(rough,.025,.97),shine);
}
`
