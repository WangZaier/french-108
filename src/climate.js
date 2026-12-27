import orbit from './sun.json' with {type:'json'}

// Each slot indexes one paired optical transport bake. The central light,
// projected shadow and the solar disc in the panorama share this direction.
const times={
  morning:{index:1,key:[1.14,.782,.458],sky:[.783,.825,.879],world:[.871,.833,.764],warm:.73},
  noon:   {index:2,key:[1.565,1.445,1.267],sky:[1.03,1.087,1.133],world:[1.018,1.055,1.105],warm:0},
  evening:{index:3,key:[1.018,.479,.212],sky:[.306,.329,.409],world:[.35,.334,.409],warm:1.34}
}
const covers={
  sunny:{overcast:0,rain:0,direct:1,sky:[1,1,1],world:[1,1,1],sat:1.03},
  cloudy:{overcast:.83,rain:0,direct:.055,sky:[.699,.754,.827],world:[.669,.743,.822],sat:.79},
  rain:{overcast:1,rain:1,direct:0,sky:[.411,.53,.67],world:[.348,.449,.579],sat:.64}
}
const mul=(v,m)=>v.map((a,i)=>a*m[i])
export function lighting(time,weather){
  const t=times[time],w=covers[weather]
  const {axis,elevation,azimuth}=orbit[time]
  return {time,weather,axis,elevation,azimuth,slot:t.index,
    sun:t.key.map(x=>x*w.direct),tint:mul(t.sky,w.sky),horizon:mul(t.world,w.world),
    warm:t.warm*(1-.78*w.overcast),cloud:w.overcast,rain:w.rain,saturation:w.sat}
}
export function initialClimate(options){
  const value=options.get('weather'),period=options.get('time')
  const weather=value==='rainy'?'rain':value==='clear'?'sunny':value
  return lighting(Object.hasOwn(times,period)?period:'noon',Object.hasOwn(covers,weather)?weather:'sunny')
}

// Only field values change on a switch. No geometry, texture, or camera
// changes are required. The original light's bounce is subtracted first.
export function writeLighting(frame,c){
  frame.set(c.axis,48)
  frame.set([...c.sun,c.slot],68)
  frame.set([...c.tint,Math.max(c.tint[1],.18)],112)
  frame.set([...c.horizon,c.saturation],116)
  frame.set([c.cloud,c.rain,c.warm,c.slot],120)
}
