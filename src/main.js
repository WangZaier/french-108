import * as T from 'three'
import {startWebGPU} from './gpu.js'
import {navigation,region} from './paths.js'
import {by,icon,rooms,extra,pinPoints,drawPlan} from './view.js'
import {readScene,received,reusedBytes,webDelivery,cachePresent,forgetScene} from './load.js'
import {initialClimate,lighting} from './climate.js'
import {coffeeView} from './espresso.js'
const canvas=by('view'),options=new URLSearchParams(location.search)
const phone=matchMedia('(pointer: coarse) and (max-width: 1100px)').matches
let quality=options.has('quality')?Math.max(0,Math.min(phone?2:3,Math.round(Number(options.get('quality'))||0))):phone?1:3
const session={x:5.31,y:5.899,height:1.37,yaw:Math.PI,pitch:-.05,angle:88,ev:0,lamp:1,cut:0,acuity:.55}
let climate=initialClimate(options)
const reduced=matchMedia('(prefers-reduced-motion: reduce)')
let rainPaused=reduced.matches
const weatherName={sunny:'晴天',cloudy:'阴天',rain:'雨天'}
const timeName={morning:'早晨',noon:'正午',evening:'傍晚'}
const panePose={title:'窗边',eye:[5.113,11.41,1.345],target:[5.623,12.09,1.228],lens:27,shift:0}
// Shareable inspection angles around the apartment. These are ordinary
// first-person starts, with the same navigation, light and weather controls.
const detailViews={
  coffee:coffeeView,
  mirror:{title:'盥洗镜',eye:[2.754,3.738,1.341],target:[2.567,1.986,2.4],angle:43},
  joinery:{title:'阳台转角',eye:[5.79,11.22,1.37],target:[4.28,10.39,1.40],angle:86},
  knob:{title:'拉手',eye:[4.57,11.49,1.086],target:[4.01,11.314,1.013],angle:42},
  vent:{title:'风口',eye:[5.92,10.88,1.61],target:[5.998,10.076,2.4],angle:90},
  ceiling:{title:'吊顶',eye:[5.83,10.79,1.51],target:[5.965,9.27,2.54],angle:99},
  reveal:{title:'柜侧',eye:[5.19,11.34,1.36],target:[4.26,10.658,1.39],angle:62},
  cabinet:{title:'高柜',eye:[6.56,11.25,1.214],target:[4.,11.25,1.207],height:2.82},
  soffit:{title:'边吊',eye:[5.625,9.7875,1.74],target:[5.112,8.929,2.035],angle:104.8},
  spot:{title:'筒灯',eye:[5.21,9.75,1.76],target:[4.425,9.38,2.4],angle:36}
}
const closeup=k=>Object.hasOwn(detailViews,k)?detailViews[k]:null
let currentDetail='',framedAngle=0
const camera=new T.PerspectiveCamera(65,1,.026,70)
camera.up.set(0,0,1)
const Z=180/Math.PI,clamp=(x,a,b)=>Math.max(a,Math.min(b,x)),entryList=[...rooms,...extra]
const keys=new Set(),thumb=[0,0],V=T.Vector3,touches=new Map()
const current=()=>document.querySelector('dialog[open]')
let grabbing=false
const details=['duvet','cove','veil','reading','laundry']
let deck,plan,nav,gpu,sample=0,interactive=false,moving=false,dirty=true,raf=0,before=0
let startingWithPhoto=false,selected='',pinned='',pointer=null,stick=null,idleTimer=0,route=[],target='',lastName='',tipId=0,photo=0,autoTurning=false
let cameraW=0,cameraH=0,frameTimeout=0,previousArrow=''
let resizeTimer=0
let loadingMeter
// The viewport lives in physical pixels. Keep the old surface at its true
// scale throughout a window drag; never blow it up to fill a larger window.
const viewport=canvas.parentElement
let physicalBox=null,actualWindow=''
const pageKey=()=>[innerWidth,innerHeight,devicePixelRatio].join('|')
function panel(){
 const key=pageKey()
 if(physicalBox?.key===key)return physicalBox
 const rect=viewport.getBoundingClientRect()
 return {w:Math.max(1,Math.round(rect.width*devicePixelRatio)),h:Math.max(1,Math.round(rect.height*devicePixelRatio))}
}
function windowSize(){
 const {w,h}=panel()
 return [w,h,devicePixelRatio].join('|')
}
function keepPixelPitch(){
 if(!cameraW)return
 canvas.style.width=canvas.width/devicePixelRatio+'px'
 canvas.style.height=canvas.height/devicePixelRatio+'px'
}
const blocked=()=>document.hidden||!interactive||(current()&&!by('settings').open)
function tips(str,ms=3200){
 clearTimeout(tipId);by('hint').textContent=str
 if(ms)tipId=setTimeout(()=>by('hint').textContent='',ms)
}
let taskProgress=0,taskName=''
function load(value=taskProgress,msg=taskName){
 if(!by('recovery').hidden)return
 taskProgress=value;taskName=msg
 if(webDelivery&&value<.99){
    const approx=phone?578:options.get('materials')==='standard'?618:886
    value=Math.max(value*.36,Math.min(.94,received()/(approx*1e6)*.9+value*.05))
 }
 value=Math.max(by('loader').querySelector('progress').value,value)
 by('loader').querySelector('progress').value=value
 const label=msg+'  '+Math.round(value*100)+'%'
 if(by('state').textContent!==label)by('state').textContent=label
 if(by('photos').open&&!interactive&&webDelivery)photoAction()
}
function release(){
  gpu?.cloth.release()
  canvas.classList.remove('pulling')
}
function toggleGrab(on){
  release()
  grabbing=on
  canvas.classList.toggle('pull-mode',on)
  by('fabric').setAttribute('aria-pressed',String(on))
  tips(on?'按住布面向上拖动，松手回落':'已恢复环顾',2200)
  wake(false)
}
function breeze(){
  if(!gpu)return
  const on=!gpu.cloth.wind
  gpu.cloth.gust(on)
  by('breeze').setAttribute('aria-pressed',String(on))
  tips(on?'微风已开，窗边可看垂摆':'风停了',2100)
  wake(false)
}
function stop(){
 release()
 keys.clear();touches.clear();thumb.fill(0);pointer=null;stick=null
 by('knob').style.transform=''
}
function halt(){
 route=[];target='';autoTurning=false;by('walking').hidden=true
}
function fail(e){
 clearInterval(loadingMeter)
 by('transfer').hidden=true
 console.error('Appartement',e)
 stop();halt()
 interactive=false
 by('controls').hidden=true;by('loader').hidden=false
 by('loader').querySelector('progress').hidden=true
 by('state').textContent='漫游暂时无法显示。'+String(e?.message||e).slice(0,228)
 by('recovery').hidden=false;by('albumOnly').hidden=!deck
 if(by('photos').open)photoAction()
 const tier=options.get('materials')
 by('lessMemory').hidden=!navigator.gpu||phone||tier==='standard'||!deck
 by('lessMemory').textContent=tier==='4k'?'使用标准材质':'使用 4K 材质'
 if(gpu){gpu.dispose();gpu=null}
}
function nearRoom(){
 return pinned||region(session.x,session.y)
}
function updateUI(){
 const k=nearRoom()
 if(k!==lastName){
   by('where').textContent=deck[k].title
   for(const el of document.querySelectorAll('button[data-room]'))el.setAttribute('aria-current',String(k===el.dataset.room))
   lastName=k
 }
 const arrow=`translate(${session.x.toFixed(4)} ${session.y.toFixed(4)}) rotate(${(session.yaw*Z).toFixed(2)})`
 if(previousArrow!==arrow){
   previousArrow=arrow
   by('tinyArrow').setAttribute('transform',arrow)
 }
}
function sync(){
 by('eye').value=session.height;by('zoom').value=session.angle;by('ev').value=session.ev
 by('acuity').value=Math.round(session.acuity*100)
 by('acuityText').textContent=Math.round(session.acuity*100)+'%'
 by('zoomText').textContent=Math.round(session.angle)+'°'
 by('evText').textContent=(session.ev>0?'+':'')+session.ev.toFixed(1)+' EV'
 by('eyeText').textContent=session.height.toFixed(2)+' m'
 by('circuit').setAttribute('aria-pressed',String(!!session.lamp))
 by('circuit').querySelector('span').textContent=session.lamp?'灯已开':'灯已关'
 for(const b of document.querySelectorAll('[data-q]')){
   const check=Number(b.dataset.q)===quality
   b.setAttribute('aria-pressed',String(check))
   if(check)by('qualityLabel').textContent=b.textContent
 }
}
function makePose(k){
 const detail=closeup(k)
 const {eye:[x,y,z],target:[tx,ty,tz],lens=36,shift=0}=detail??(k==='window'?panePose:deck[k])
 const [px,py]=nav.allowed(x,y)?[x,y]:nav.nearest(x,y)
 const broad=clamp(innerWidth/innerHeight/1.6,1,1.21)
 const aspect=innerWidth/innerHeight
 const height=Math.max(detail?.height??0,(detail?.minWidth??0)/aspect)
 const hfov=detail?.height?Math.min(104,2*Z*Math.atan(height*.5*Math.max(1.03,aspect)/Math.hypot(tx-x,ty-y)))
   :detail?.angle??clamp(2*Math.atan(18*broad/lens)*Z,k==='window'||details.includes(k)?45:70,104)
 return {x:px,y:py,height:z,yaw:Math.atan2(tx-x,y-ty),pitch:Math.atan2(tz-z,Math.hypot(tx-x,ty-y)),offset:shift*(36/lens),angle:hfov}
}
function cancelFrame(){
 if(raf)cancelAnimationFrame(raf)
 if(frameTimeout)clearTimeout(frameTimeout)
 frameTimeout=raf=0
}
function wake(reset=true){
 if(reset)dirty=true
 if(raf||blocked())return
 raf=requestAnimationFrame(tick)
 // Some visible Chrome windows intermittently stop producing vsync callbacks.
 // A short fallback keeps active controls responsive. Never draw a hidden tab.
 frameTimeout=setTimeout(tick,keys.size||route.length||stick!==null||pointer||moving ? 17 : 36)
}
function jump(k){
 currentDetail=closeup(k)?k:''
 if(!currentDetail&&!deck[k]&&k!=='window')k='living'
 halt();stop()
 Object.assign(session,makePose(k))
 framedAngle=closeup(k)?.height?session.angle:0
 if(currentDetail)k=region(session.x,session.y)
 for(const el of document.querySelectorAll('[data-detail]')){
   if(el.dataset.detail===currentDetail)el.setAttribute('aria-current','location')
   else el.removeAttribute('aria-current')
 }
 session.cut++
 selected=k;pinned=({sofa:'living',suite:'main',vista:'wash',tea:'table',shower:'bath',duvet:'main',cove:'balcony',veil:'balcony',reading:'living',laundry:'wash'})[k]||k
 if(k==='window')pinned='wash'
 if(interactive||options.has('album')){
   const url=new URL(location.href)
   url.searchParams.set('room',k)
   for(const key of ['album','walk','fov','detail'])url.searchParams.delete(key)
   if(currentDetail)url.searchParams.set('detail',currentDetail)
   history.replaceState(null,'',url)
 }
 sync();updateUI();wake()
}
function travel(x,y,dest=''){
 halt();stop()
 const path=nav.route(session.x,session.y,x,y)
 if(!path.length){
    if(dest)jump(dest);else tips('请点击附近的空地',1500)
    return
 }
 before=performance.now()
 route=path;target=dest;autoTurning=!!dest
 pinned=''
 tips('',0)
 by('walking').querySelector('span').textContent=dest?'前往'+(closeup(dest)??deck[dest]).title:'停止步行'
 by('walking').hidden=false;wake()
}
function switchTo(k,along=false){
 if(current())current().close()
 if(along){let p=makePose(k);travel(p.x,p.y,k)}
 else jump(k)
}
// With a long lens, camera rotation should still follow a short drag.
const focusSpeed=()=>Math.min(1,Math.tan(session.angle*.5/Z)/.7)
function advance(dt){
 const is=k=>+keys.has(k)
 const ahead=is('KeyW')-is('KeyS')+thumb[1],side=is('KeyD')-is('KeyA')+thumb[0]
 const turn=is('ArrowRight')-is('ArrowLeft'),pitch=is('ArrowUp')-is('ArrowDown')
 const lift=is('KeyE')-is('KeyQ')
 let changed=false
 if(turn||pitch||lift){
   session.yaw+=dt*turn*1.42*focusSpeed()
   session.pitch=clamp(session.pitch+dt*1.03*pitch*focusSpeed(),-1.52,1.52)
   session.height=clamp(session.height+.59*lift*dt,.87,1.92)
   changed=true
 }
 if(ahead||side){
   halt();pinned=''
   const pace=(keys.has('ShiftLeft')||keys.has('ShiftRight')?2.46:1.39)*dt/Math.max(1,Math.hypot(ahead,side))
   const s=Math.sin(session.yaw),c=Math.cos(session.yaw)
   const [x,y]=nav.stride(session.x,session.y,(ahead*s+side*c)*pace,(-ahead*c+side*s)*pace)
   changed=true
   session.x=x;session.y=y
 }else if(route.length){
    const [ex,ey]=route[0],dx=ex-session.x,dy=ey-session.y
    let distance=Math.hypot(dx,dy),travelStep=Math.min(distance,dt*1.28)
    let angle=Math.atan2(dx,-dy)
    if(target&&route.length===1&&distance<.87)angle=makePose(target).yaw
    const a=angle-session.yaw,delta=Math.atan2(Math.sin(a),Math.cos(a))
    if(autoTurning){
       session.yaw+=clamp(delta,-dt*2.25,dt*2.25)
       session.pitch+=(-.088-session.pitch)*Math.min(1,dt*3)
       if(Math.abs(delta)>.9&&distance>.88)travelStep*=.27
    }
    if(distance<.016)route.shift()
    else{
       const [x,y]=nav.stride(session.x,session.y,dx/distance*travelStep,dy/distance*travelStep)
       if(travelStep>.001&&Math.hypot(session.x-x,session.y-y)<.00001){
          halt();tips('前面有遮挡，请换个位置')
       }
       session.x=x;session.y=y
    }
    changed=true
    if(!route.length){
       const dest=target
       halt()
       if(dest)jump(dest)
    }
 }
 return changed
}
function integrate(now){
 let dt=clamp((now-before)*.001,0,.42)
 before=now
 if(!keys.size&&!route.length&&!thumb[0]&&!thumb[1])return false
 let changed=false
 while(dt>0){
    const step=Math.min(1/60,dt)
    if(advance(step))changed=true
    dt-=step
 }
 if(changed){dirty=true;idleTimer=now+98;updateUI()}
 return changed
}
function optics(){
 const {w,h}=panel(),aspect=w/h
 camera.aspect=aspect
 camera.fov=2*Z*Math.atan(Math.tan(session.angle/2/Z)/Math.max(aspect,1.03))
 camera.updateProjectionMatrix()
 // These limits bound *extra* samples. A native pixel cannot be removed,
 // even when the panel itself is larger than a 3840 × 2160 target.
 const maxImage=gpu.renderer.backend.device.limits.maxTextureDimension2D
 if(w>maxImage||h>maxImage)throw Error('当前屏幕超过显卡单张图像上限 '+maxImage+' 像素，请缩小窗口后重试。')
 const extra=quality===3?Math.min(3840/Math.max(w,h),Math.sqrt(8294400/(w*h))):
      quality===2&&!phone?Math.min(1.26,3560/Math.max(w,h),Math.sqrt(6800000/(w*h))):1
 const scale=Math.max(1,Math.min(extra,maxImage/Math.max(w,h)))
 const sw=Math.max(w,Math.round(w*scale)),sh=Math.max(h,Math.round(h*scale))
 if(cameraW!==sw||cameraH!==sh||canvas.width!==w||canvas.height!==h||windowSize()!==actualWindow){
   cameraW=sw;cameraH=sh;actualWindow=windowSize()
   if(gpu.renderer.getPixelRatio()!==1)gpu.renderer.setPixelRatio(1)
   if(canvas.width!==w||canvas.height!==h)gpu.renderer.setSize(w,h,false)
   if(canvas.width!==w||canvas.height!==h)throw Error('显示缓冲区与物理像素不匹配')
   keepPixelPitch()
   by('framePixels').textContent=sw+' × '+sh+'  PNG'
 }
 camera.position.set(session.x,-session.y,session.height)
 const s=Math.sin(session.yaw),c=Math.cos(session.yaw),p=Math.cos(session.pitch)
 const forward=new V(s*p,c*p,Math.sin(session.pitch))
 camera.lookAt(new V().copy(camera.position).add(forward));camera.updateMatrixWorld()
 const r=Math.tan(camera.fov/2/Z)
 const offset=(session.offset||0)*Math.cos(session.pitch)
 camera.projectionMatrix.elements[9]+=offset/r
 camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
 const right=new V().setFromMatrixColumn(camera.matrixWorld,0).multiplyScalar(r*aspect)
 const up=new V().setFromMatrixColumn(camera.matrixWorld,1).multiplyScalar(r)
 forward.addScaledVector(up,offset/r)
 return {sw,sh,acuity:session.acuity,eye:camera.position.toArray(),forward:forward.toArray(),right:right.toArray(),up:up.toArray(),lamp:session.lamp,exposure:session.ev+.385,manualEV:session.ev,dof:0,cut:session.cut,subject:0,climate,rainPaused}
}
function sampleLimit(){return (phone?[6,12,20]:[6,24,64,96])[quality]}
function detailFeedback(){
 const info=by('detailStatus')
 if(!by('settings').open)return
 const active=gpu?.resolution()
 if(active){
    const {view,trace}=active
    const dims=canvas.width+'×'+canvas.height
    const line='屏幕 '+dims+'　'+(view===dims?'原生像素':'超采样')+'\n主画面 '+view+'　光追 '+trace
    if(by('pixelInfo').textContent!==line)by('pixelInfo').textContent=line
 }
 const n=sampleLimit()
 const returning=gpu?.cloth.moving&&!gpu.cloth.wind&&!gpu.cloth.held
 const label=sample<n?(sample<=0?'视角停稳后细化':'正在细化静态区域　'+sample+' / '+n):
    returning?'布料正在回落，固定区域已细化':gpu?.settling()?'固定区域已保留，正在细化布料':'静态区域已细化，可保存'
 if(info.textContent!==label)info.textContent=label
}
function tick(){
 cancelFrame()
 if(blocked())return
 if(resizeTimer&&cameraW>0)return
 const now=performance.now()
 const changed=integrate(now)
 if(!gpu.canDraw()){wake(false);return}
 const walking=!!(changed||keys.size||route.length||now<idleTimer)
 const clothActive=gpu.cloth.moving
 const limit=sampleLimit()
 try{
   if(walking||moving||dirty||sample<limit||clothActive||gpu.settling()){
     sample=gpu.render(camera,optics(),walking,quality,quality===0,clothActive)
     moving=!!(walking||clothActive);dirty=false;detailFeedback()
     updateUI()
   }else if(climate.rain&&!rainPaused)gpu.rainOnly(now)
   if(sample<limit||walking||keys.size||route.length||clothActive||gpu.cloth.moving||gpu.settling()||(climate.rain&&!rainPaused))wake(false)
 }catch(e){fail(e)}
}
function mapView(){
 const art=new Image()
 art.alt='法式 108㎡ 室内剖切俯视图'
 art.id='section'
 art.width=2100;art.height=2310
 art.fetchPriority='low';art.decoding='async'
 art.onload=async()=>{
   // Keep the working line plan visible until the cutaway can be painted.
   try{await art.decode()}catch{return}
   by('mapTools').hidden=false
   by('plan').classList.add('ready')
 }
 art.src='house/section.png'
 by('plan').prepend(art)
 by('mapMode').onclick=()=>{
    const ink=by('plan').classList.toggle('ink')
    by('mapMode').textContent=ink?'看俯视图':'看线稿'
 }
 for(const k of rooms){
    const name=deck[k].title
    const el=document.createElement('button');el.dataset.room=k;el.innerHTML=`<img alt="" fetchpriority="low" decoding="async" width="52" height="44" src="album/nav-${k}.jpg"><span>${name}</span>`
    by('roomList').append(el)
    const [x,y]=pinPoints[k],pin=document.createElement('button')
    pin.dataset.room=k;pin.textContent=name;pin.tabIndex=-1
    pin.style.left=100*(x+.35)/12+'%';pin.style.top=100*(y+.8)/13.2+'%'
    by('plan').append(pin)
 }
}
function modal(key){
 if(current())return
 closeWeather()
 halt();stop();sync()
 if(key==='navigator')by('planArrow').setAttribute('transform',previousArrow)
 by(key).showModal();detailFeedback()
}
function photoAction(){
 const action=by('enterRoom')
 const loading=webDelivery&&!interactive&&!startingWithPhoto&&by('recovery').hidden
 action.hidden=!loading&&!interactive&&!startingWithPhoto
 action.disabled=loading
 const text=loading?'漫游 '+Math.round(100*by('loader').querySelector('progress').value)+'%':'进入漫游'
 if(action.textContent!==text)action.textContent=text
}
function showPhoto(k){
 let i=typeof k==='string'?entryList.indexOf(k):k
 if(!Number.isFinite(i))i=0
 photo=(i+entryList.length)%entryList.length
 let room=entryList[photo],label=deck[room].title
 const url='album/'+room+'.jpg'
 by('still').alt=label+' · Cycles 室内渲染';by('still').src=url
 by('counter').textContent='Cycles 图册　'+(photo+1)+' / '+entryList.length
 by('savePhoto').href=url;by('sceneName').textContent=label
 photoAction()
 if(!current())modal('photos')
}
function circuit(){
 session.lamp=1-session.lamp
 sync();tips(session.lamp?'自然光与室内灯':'仅保留自然光',1250);wake()
}
async function full(){
 try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen()}
 catch{tips('浏览器未允许全屏显示')}
}
function aimAtFloor(clientX,clientY){
 const box=canvas.getBoundingClientRect()
 const dir=new V((clientX-box.left)*2/box.width-1,1-(clientY-box.top)*2/box.height,.25).unproject(camera).sub(camera.position).normalize()
 if(dir.z>-.096){tips('点击地面行走，拖动环顾四周',1600);return}
 const d=Math.min(-session.height/dir.z,6.5)
 travel(session.x+dir.x*d,session.y-dir.y*d)
}
async function capture(){
 if(!gpu||!interactive||by('capture').disabled)return
 const label=by('capture').querySelector('span')
 by('capture').disabled=true;label.textContent='正在保存'
 const name=selected&&pinned?(currentDetail||selected):nearRoom()
 try{
   const blob=await gpu.exportView()
   const link=document.createElement('a')
   const url=URL.createObjectURL(blob)
   link.href=url
   link.download='法式108㎡-'+timeName[climate.time]+'-'+weatherName[climate.weather]+'-'+name+'-'+new Date().toISOString().replace(/[-:]/g,'').slice(0,15)+'.png'
   document.body.append(link);link.click();link.remove()
   setTimeout(()=>URL.revokeObjectURL(url),30000)
   tips('已生成当前视角的 PNG',1800)
 }catch(e){tips('当前画面未保存，请稍后重试');console.warn(e)}
 finally{by('capture').disabled=false;label.textContent='保存当前画面'}
}
const panelWeather=by('climate'),trigger=by('conditions')
const nativePopover=typeof panelWeather.showPopover==='function'
function weatherOpen(){
 return nativePopover?panelWeather.matches(':popover-open'):!panelWeather.hidden
}
function closeWeather(){
 if(!weatherOpen())return
 if(nativePopover)panelWeather.hidePopover()
 else {panelWeather.hidden=true;trigger.setAttribute('aria-expanded','false')}
}
function climateStatus(){
 const label=weatherName[climate.weather]+' · '+timeName[climate.time]
 by('conditionsText').textContent=label
 trigger.setAttribute('aria-label','天气与时段，'+label)
 trigger.title='天气与时段 · '+label+' · T'
 by('outsideIcon').innerHTML=icon(({sunny:'sun',cloudy:'cloud',rain:'rain'})[climate.weather])
 const direction=({morning:'东南',noon:'正南',evening:'西南'})[climate.time]
 by('sunPath').textContent=climate.rain?'雨云遮日 · 漫射天光':direction+' · 太阳高度 '+climate.elevation+'°'+(climate.cloud?' · 弱光':'')
 for(const el of panelWeather.querySelectorAll('input'))el.checked=climate[el.name]===el.value
 const btn=by('rainPause')
 btn.hidden=!climate.rain
 btn.querySelector('span').textContent=rainPaused?'继续雨滴':'暂停雨滴'
 btn.querySelector('i').innerHTML=icon(rainPaused?'play':'pause')
}
function weatherControls(){
 function opened(on){
   trigger.setAttribute('aria-expanded',String(on))
   if(on){stop();halt();wake(false)}
 }
 if(nativePopover){
    panelWeather.addEventListener('toggle',()=>opened(weatherOpen()))
    if(!('commandForElement' in HTMLButtonElement.prototype)){
       trigger.removeAttribute('command');trigger.removeAttribute('commandfor')
       trigger.setAttribute('popovertarget','climate')
    }
 }else{
    panelWeather.hidden=true
    trigger.setAttribute('aria-controls','climate')
    trigger.onclick=()=>{panelWeather.hidden=!panelWeather.hidden;opened(!panelWeather.hidden)}
    document.addEventListener('pointerdown',e=>{
      if(!panelWeather.contains(e.target)&&!trigger.contains(e.target))closeWeather()
    },true)
 }
 panelWeather.addEventListener('change',e=>{
   const el=e.target
   if(el.type!=='radio'||!el.checked)return
   climate=lighting(el.name==='time'?el.value:climate.time,el.name==='weather'?el.value:climate.weather)
   session.cut++
   climateStatus()
   const url=new URL(location.href)
   url.searchParams.set('time',climate.time);url.searchParams.set('weather',climate.weather)
   history.replaceState(null,'',url)
   wake()
 })
 by('rainPause').onclick=()=>{rainPaused=!rainPaused;climateStatus();wake(false)}
 reduced.addEventListener('change',event=>{rainPaused=event.matches;climateStatus();wake(false)})
 by('visitWindow').onclick=()=>{
   closeWeather()
   switchTo('window')
   canvas.focus({preventScroll:true})
 }
 climateStatus()
}
function listen(){
 weatherControls()
 by('ultra').hidden=phone
 by('capture').onclick=capture
 by('breeze').onclick=breeze
 by('fabric').onclick=()=>toggleGrab(!grabbing)
 by('circuit').onclick=circuit;by('help').onclick=()=>modal('guide')
 by('quality').onclick=()=>modal('settings')
 by('rooms').onclick=by('minimap').onclick=()=>modal('navigator')
 by('walking').onclick=halt
 by('gallery').onclick=()=>showPhoto(selected&&pinned&&selected!=='window'?selected:nearRoom())
 by('full').onclick=full;by('full').hidden=!document.fullscreenEnabled
 by('previous').onclick=()=>switchTo(rooms[(rooms.indexOf(nearRoom())+rooms.length-1)%rooms.length])
 by('next').onclick=()=>switchTo(rooms[(rooms.indexOf(nearRoom())+1)%rooms.length])
 by('reset').onclick=()=>{
   if(grabbing)toggleGrab(false)
   if(gpu?.cloth.wind)breeze()
   jump(nearRoom())
 }
 document.addEventListener('fullscreenchange',()=>{
   by('full').innerHTML=icon(document.fullscreenElement?'shrink':'expand')
   by('full').setAttribute('aria-label',document.fullscreenElement?'退出全屏':'全屏')
   wake()
 })
 by('along').oninput=()=>by('destination').textContent=by('along').checked?'手动移动可中断步行':'选择房间即可到达'
 for(const el of document.querySelectorAll('[data-room]'))el.onclick=()=>switchTo(el.dataset.room,by('along').checked)
 for(const el of document.querySelectorAll('[data-detail]'))el.onclick=()=>switchTo(el.dataset.detail,by('along').checked)
 for(const el of document.querySelectorAll('[data-q]'))el.onclick=()=>{
    if(quality===Number(el.dataset.q))return
    quality=Number(el.dataset.q);sync();wake()
 }
 by('acuity').oninput=e=>{
    session.acuity=Number(e.target.value)/100;sync()
    if(gpu)gpu.retone(session.acuity)
 }
 by('eye').oninput=e=>{session.height=Number(e.target.value);sync();wake()}
 by('zoom').oninput=e=>{session.angle=Number(e.target.value);sync();wake()}
 by('ev').oninput=e=>{session.ev=Number(e.target.value);sync();wake()}
 by('standard').onclick=()=>{session.angle=88;session.height=1.45;session.ev=0;session.acuity=.55;quality=phone?1:3;sync();wake()}
 for(const d of document.querySelectorAll('dialog')){
    d.querySelector('.close').onclick=()=>d.close()
    d.addEventListener('close',()=>{before=performance.now();stop();wake(false)})
    d.addEventListener('click',e=>{
      if(e.target!==d)return
      const r=d.getBoundingClientRect()
      if(e.clientX<r.x||e.clientX>r.right||e.clientY<r.y||e.clientY>r.bottom)d.close()
    })
 }
 by('nextPhoto').onclick=()=>showPhoto(photo+1)
 by('backPhoto').onclick=()=>showPhoto(photo-1)
 by('enterRoom').onclick=()=>{
    if(startingWithPhoto)by('photos').close('enter')
    else switchTo(entryList[photo])
 }
 by('still').addEventListener('error',()=>{by('still').alt='这张图暂时无法显示';by('sceneName').textContent='请查看其他角度'})
 let swipe
 by('still').onpointerdown=e=>{swipe=e.clientX}
 by('still').onpointerup=e=>{if(e.pointerType!=='mouse'&&Math.abs(swipe-e.clientX)>40)showPhoto(photo+Math.sign(swipe-e.clientX))}
 addEventListener('keydown',e=>{
    if(e.metaKey||e.ctrlKey||e.altKey)return
    if(current()){
      if(by('photos').open&&['ArrowLeft','ArrowRight'].includes(e.code)){e.preventDefault();showPhoto(photo+(e.code==='ArrowLeft'?-1:1))}
      return
    }
    if(!interactive)return
    const c=e.code
    if(c==='KeyT'&&!e.repeat){e.preventDefault();trigger.click();return}
    if(weatherOpen()){
      if(c==='Escape'&&!nativePopover){closeWeather();trigger.focus()}
      return
    }
    if(['KeyW','KeyS','KeyA','KeyD','KeyE','KeyQ','ShiftLeft','ShiftRight','ArrowLeft','ArrowRight','ArrowDown','ArrowUp'].includes(c)){
      if(!e.repeat){
        halt();tips('',0)
        integrate(performance.now())
        keys.add(c);wake(false)
      }
      e.preventDefault();return
    }
    if(e.repeat)return
    if(c==='Space'&&route.length){e.preventDefault();halt()}
    if(c==='KeyR')by('reset').click()
    if(c==='KeyB')breeze()
    if(c==='KeyG')toggleGrab(!grabbing)
    if(c==='KeyP')capture()
    if(c==='KeyF')full()
    if(c==='KeyL')circuit()
    if(c==='KeyM')modal('navigator')
    if(c==='Slash')modal('guide')
    if(c==='Escape'){halt();if(grabbing)toggleGrab(false);else if(gpu.cloth.wind)breeze()}
 })
 addEventListener('keyup',e=>{
   if(!keys.has(e.code))return
   integrate(performance.now());keys.delete(e.code);wake()
 })
 addEventListener('blur',()=>{stop();halt();wake(false)})
 // A transient resize can pass through several backing-store sizes.
 // Wait for the actual display size and avoid destroying a converged pass
 // if the browser has already restored the original viewport and scale.
 function sizeChanged(){
   keepPixelPitch()
   clearTimeout(resizeTimer)
   resizeTimer=setTimeout(()=>{
     resizeTimer=0
     if(windowSize()!==actualWindow){
       // Preserve a manual zoom, but keep both the steam dial and long
       // handle in frame when rotating an untouched portrait close-up.
       if(pinned&&currentDetail&&session.angle===framedAngle){
         session.angle=framedAngle=makePose(currentDetail).angle
         sync()
       }
       wake()
     }
     else{
       if(interactive&&gpu&&!blocked())gpu.show()
       wake(false)
     }
   },86)
 }
 addEventListener('resize',sizeChanged)
 const watchScale=()=>{
    const scale=matchMedia('(resolution: '+devicePixelRatio+'dppx)')
    scale.addEventListener('change',()=>{physicalBox=null;sizeChanged();watchScale()},{once:true})
 }
 watchScale()
 if('ResizeObserver' in window){
   const observer=new ResizeObserver(([e])=>{
     const box=e.devicePixelContentBoxSize?.[0]
     const w=Math.max(1,Math.round(e.contentRect.width*devicePixelRatio))
     const h=Math.max(1,Math.round(e.contentRect.height*devicePixelRatio))
     // Some display transitions report the previous monitor's scale
     // here. Trust the snapped box only if it agrees to a single pixel.
     const match=box?.inlineSize&&box?.blockSize&&Math.abs(w-box.inlineSize)<=1&&Math.abs(h-box.blockSize)<=1
     physicalBox={w:match?box.inlineSize:w,h:match?box.blockSize:h,key:pageKey()}
     if(interactive&&windowSize()!==actualWindow)sizeChanged()
   })
   try{observer.observe(viewport,{box:'device-pixel-content-box'})}catch{observer.observe(viewport)}
 }
 addEventListener('pagehide',e=>{
    if(e.persisted)return
    interactive=false;cancelFrame();gpu?.dispose()
 })
 document.addEventListener('visibilitychange',()=>{
    if(document.hidden){stop();halt();cancelFrame()}
    else{before=performance.now();wake(windowSize()!==actualWindow)}
 })
 canvas.oncontextmenu=e=>e.preventDefault()
 let gap=0
 async function tryCloth(p,explicit){
    if(pointer!==p||p.moved)return
    const rect=canvas.getBoundingClientRect()
    p.probing=true
    try{
       const hit=await gpu.clothHit(camera,(p.sx-rect.left)/rect.width,(p.sy-rect.top)/rect.height)
       if(pointer!==p||touches.size!==1||blocked())return
       if(!hit?.movable){
          p.probing=false
          if(explicit)tips(hit?'这里已固定，请拉松开的部分':'靠近窗帘、被子或搭毯再轻拉',1900)
          return
       }
       p.fabric=true;p.probing=false
       gpu.cloth.begin(hit,camera)
       gpu.cloth.move((p.x-p.sx)/rect.height,(p.y-p.sy)/rect.height)
       canvas.classList.add('pulling')
       tips(hit.name+'　·　松手回落',1200)
       wake(false)
    }catch(err){
       p.probing=false
       if(pointer===p)tips('暂不能轻拉，请松开后再试')
       console.warn(err)
    }
 }
 canvas.addEventListener('pointerdown',e=>{
   if(!interactive)return
   halt()
   canvas.focus({preventScroll:true})
   e.preventDefault()
   canvas.setPointerCapture(e.pointerId)
   touches.set(e.pointerId,[e.clientX,e.clientY])
   if(touches.size===2){
      const [[x,y],[a,b]]=[...touches.values()];gap=Math.hypot(x-a,y-b);release();pointer=null;return
   }
   pointer={id:e.pointerId,x:e.clientX,y:e.clientY,sx:e.clientX,sy:e.clientY,moved:false,
      pick:!!(grabbing||e.shiftKey||e.button===2)}
   const targetPointer=pointer
   if(pointer.pick)tryCloth(pointer,true)
   else if(e.pointerType==='touch')setTimeout(()=>tryCloth(targetPointer,false),412)
 })
 canvas.onpointermove=e=>{
   if(!touches.has(e.pointerId))return
   touches.set(e.pointerId,[e.clientX,e.clientY])
   if(touches.size===2){
     const [[x,y],[a,b]]=[...touches.values()],d=Math.hypot(x-a,y-b)
     if(gap>0&&d>0){session.angle=clamp(session.angle*gap/d,18,105);idleTimer=performance.now()+88;wake()}
     gap=d;return
   }
   if(!pointer||pointer.id!==e.pointerId)return
   if(pointer.fabric||pointer.probing){
      pointer.x=e.clientX;pointer.y=e.clientY;pointer.moved=true
      if(pointer.fabric){gpu.cloth.move((e.clientX-pointer.sx)/innerHeight,(e.clientY-pointer.sy)/innerHeight);wake(false)}
      return
   }
   if(!pointer.moved&&Math.hypot(e.clientX-pointer.sx,e.clientY-pointer.sy)<3)return
   pointer.moved=true;tips('',0)
   const sign=e.pointerType==='touch'?-1:1
   const gain=clamp(2.17/Math.min(innerWidth,innerHeight),.00172,.00405)*focusSpeed()
   session.yaw+=(e.clientX-pointer.x)*sign*gain
   session.pitch=clamp(session.pitch-(e.clientY-pointer.y)*sign*gain,-1.524,1.524)
   pointer.x=e.clientX;pointer.y=e.clientY
   idleTimer=performance.now()+104;wake()
 }
 canvas.onpointerup=e=>{
   if(pointer?.fabric){release();wake(false)}
   else if(pointer?.id===e.pointerId&&!pointer.pick&&!pointer.probing&&!pointer.moved&&e.button===0)aimAtFloor(e.clientX,e.clientY)
   touches.delete(e.pointerId);pointer=null
 }
 canvas.onpointercancel=canvas.onlostpointercapture=e=>{
    touches.delete(e.pointerId)
    if(pointer?.id===e.pointerId){release();pointer=null;wake(false)}
 }
 canvas.addEventListener('wheel',e=>{
   e.preventDefault()
   session.angle=clamp(session.angle+clamp(e.deltaY*.037,-4,4),18,105)
   idleTimer=performance.now()+95;wake()
 },{passive:false})
 const pad=by('pad')
 function steer(e){
   if(e.pointerId!==stick)return
   integrate(performance.now())
   const r=pad.getBoundingClientRect(),x=(e.clientX-r.left-r.width/2)/(r.width*.328),y=(e.clientY-r.top-r.height/2)/(r.height*.328)
   const m=Math.max(1,Math.hypot(x,y))
   thumb[0]=x/m;thumb[1]=-y/m
   by('knob').style.transform=`translate(${thumb[0]*84}%,${-thumb[1]*84}%)`
   wake(false)
 }
 pad.onpointerdown=e=>{
    e.preventDefault();halt();stick=e.pointerId
    pad.setPointerCapture(stick);steer(e)
 }
 pad.onpointermove=steer
 pad.onpointerup=pad.onpointercancel=pad.onlostpointercapture=e=>{
   if(e.pointerId===stick){integrate(performance.now());thumb.fill(0);stick=null;by('knob').style.transform='';wake()}
 }
 for(const b of document.querySelectorAll('[data-dir]'))b.onclick=e=>{
   if(e.detail)return
   halt();before=performance.now();keys.add(b.dataset.dir);wake(false)
   setTimeout(()=>{integrate(performance.now());keys.delete(b.dataset.dir);wake()},235)
 }
}
async function init(){
 by('retry').onclick=()=>location.reload()
 by('lessMemory').onclick=()=>{
   const url=new URL(location.href)
   url.searchParams.set('materials',options.get('materials')==='4k'?'standard':'4k')
   location.replace(url.href)
 }
 by('albumOnly').onclick=()=>showPhoto('living')
 plan=await readScene('layout.json')
 nav=navigation(plan);deck=plan.cameras
 by('tiny').innerHTML=drawPlan(plan,true);by('plan').innerHTML=drawPlan(plan,false)
 mapView();listen()
 let k=options.get('room')
 const detailKey=options.get('detail')
 const detail=options.has('album')?null:closeup(detailKey)
 if(detail)k=region(...detail.eye)
 if(k!=='window'&&!Object.hasOwn(deck,k))k='living'
 const photoKey=options.get('album')
 if(photoKey&&Object.hasOwn(deck,photoKey)){
    startingWithPhoto=true
    showPhoto(photoKey)
    await new Promise(resolve=>by('photos').addEventListener('close',resolve,{once:true}))
    if(by('photos').returnValue==='enter')k=entryList[photo]
    startingWithPhoto=false
 }
 const poster=by('loader').querySelector('.poster')
 if(k!=='living'&&k!=='window'){poster.src='album/'+k+'.jpg';poster.alt=deck[k].title+' · Cycles 室内渲染'}
 jump(detail?detailKey:k)
 const fov=Number(options.get('fov'))
 if(fov>0&&Number.isFinite(fov))session.angle=clamp(fov,18,105)
 if(options.has('light'))session.lamp=options.get('light')==='off'?0:1
 sync()
 load(.01,'准备室内漫游')
 if(webDelivery){
    by('transfer').hidden=false
    by('lookFirst').href='./?album='+(k==='window'?'living':k)+'&weather='+climate.weather+'&time='+climate.time
    by('lookFirst').onclick=e=>{
       if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return
       e.preventDefault()
       showPhoto(k==='window'?'living':k)
    }
    const counter=by('received')
    loadingMeter=setInterval(()=>{
       const bytes=received()
       if(bytes>0){
          const local=Math.floor(reusedBytes()/1e6)
          const detail='已载入 '+Math.round(bytes/1e6)+' MB'+(local?'，复用 '+local+' MB':'')
          if(counter.textContent!==detail)counter.textContent=detail
          load()
       }
    },450)
 }
 gpu=await startWebGPU(canvas,phone,load,fail)
 clearInterval(loadingMeter)
 const source=gpu.native8?'8K 近景材质':gpu.nativeBC?'4K 材质':'标准材质'
 by('mode').textContent='WebGPU · '+source+' · '+(gpu.skyWidth/1024)+'K 环境图'
 load(.99,'进入'+(k==='window'?panePose.title:deck[k].title))
 interactive=true
 if(by('photos').open)photoAction()
 before=performance.now()
 tick(before)
 await gpu.renderer.backend.device.queue.onSubmittedWorkDone()
 if(!interactive)return
 by('loader').hidden=true;by('controls').hidden=false
 if(webDelivery)cachePresent().then(available=>{
    if(!available)return
    by('cacheTools').hidden=false
    const clear=by('clearScene')
    clear.onclick=async()=>{
       clear.disabled=true
       try{
          await forgetScene()
          by('cacheNote').textContent='已清除，当前漫游可继续'
          clear.hidden=true
       }catch{
          by('cacheNote').textContent='暂时无法清除，请重试'
          clear.disabled=false
       }
    }
 })
 if(!current())canvas.focus({preventScroll:true})
 if(options.has('walk')&&rooms.includes(options.get('walk'))){const next=options.get('walk');switchTo(next,true)}
 else tips(phone?'拖动画面环顾，长按织物轻拉':'W A S D 行走　·　拖动环顾　·　按 B 吹风　·　按 G 轻拉',5100)
}
init().catch(fail)
