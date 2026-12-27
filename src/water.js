// Rain is solved on the six exterior panes in metres, independent of the
// observer, the pixel density, and the quality level. y goes down the pane.
const grid=.026
export const waterCapacity=16*262144
function generator(seed){
  return ()=>{seed=Math.imul(1664525,seed)+1013904223|0;return (seed>>>0)/4294967296}
}
const clamp=(x,lo,hi)=>Math.min(hi,Math.max(lo,x))
function waterOnPane(desc,offset,n){
  const {min:a,max:b}=desc
  const width=b[0]-a[0],height=b[2]-a[2],sign=a[1]<-8?1:-1
  const columns=Math.ceil(width/grid),rows=Math.ceil(height/grid)
  const info=[a[0],b[2],sign>0?a[1]:b[1],sign,width,height,offset,columns]
  const rand=generator(235159+n*9271)
  const cells=new Int32Array(columns*rows)
  const density=sign>0?1:.803
  const area=width*height*density
  const beads=[],streaks=[]
  let precipitation=0
  function deposit(startup){
     const x=width*rand(),y=height*rand()
     const r=.00061+.00264*Math.pow(rand(),2.38)
     const side=.76+.44*rand()
     // Local surface contamination produces a different depinning volume
     // for each bead. Large drops do not all break loose in the same frame.
     const limit=.00268+rand()*.0012
     const life=12+rand()*21
     const phase=rand()*6.283185
     const mobile=startup&&rand()<.021
     const rad=mobile?limit*1.07:Math.min(r,limit*.976)
     beads.push({x,y,r:rad,side,limit,life,phase,age:startup?.25+rand()*life:0,
        vx:0,vy:mobile?.102:0,trailX:x,trailY:y,next:-1})
  }
  function start(){
     if(beads.length)return
     for(let i=0;i<area*1020;++i)deposit(true)
     // A mature wet pane also has a few stationary runnels.
     for(let i=0;i<area*4.5;i++){
        let x=rand()*width,y=height*rand(),phase=rand()*6.28
        const len=.038+.207*rand()
        for(let j=0;j<len;j+=.006){
           const z=x+.0014*Math.sin(phase+48*j)+j*.038
           if(y+j>height)break
           streaks.push({x:z,y:y+j,r:.00043+.00058*rand(),ry:.0059,
             tilt:.038+.067*Math.cos(phase+48*j),age:rand()*.64,life:1.8+rand()})
        }
     }
  }
  function advance(dt,clock,gust){
     for(let i=streaks.length-1;i>=0;--i){
        const s=streaks[i];s.age+=dt
        if(s.age>=s.life){streaks[i]=streaks[streaks.length-1];streaks.pop()}
     }
     precipitation+=area*dt*(69+12*Math.sin(1.1*clock+n))
     while(precipitation>=1){
        precipitation--
        if(beads.length<Math.ceil(1690*area))deposit(false)
     }
     cells.fill(-1)
     for(let i=beads.length-1;i>=0;i--){
        const d=beads[i]
        d.age+=dt
        if(d.y-d.r>height||d.x<0||d.x>width||d.r<=0||(d.age>d.life&&d.vy<.003)){
           beads[i]=beads[beads.length-1];beads.pop();continue
        }
     }
     for(let i=0;i<beads.length;++i){
        const d=beads[i]
        const k=Math.floor(d.x/grid)+columns*Math.min(rows-1,Math.floor(d.y/grid))
        d.next=cells[k];cells[k]=i
     }
     // Gravity, contact-angle hysteresis and quadratic drag. A moving bead
     // collects the pinned droplets it sweeps up. Combine volumes, not radii.
     for(let i=0;i<beads.length;++i){
        const d=beads[i]
        if(d.r<=0)continue
        if(d.vy<.003&&d.r<d.limit&&d.age>.083){
           d.r+=dt*.000029*(1+.37*Math.sin(d.phase+d.age))
           continue
        }
        const col=Math.floor(d.x/grid),row=Math.floor(d.y/grid)
        for(let yy=Math.max(0,row-1);yy<=Math.min(rows-1,row+1);yy++){
           for(let xx=Math.max(0,col-1);xx<=Math.min(columns-1,col+1);xx++){
              for(let j=cells[yy*columns+xx];j>=0;j=beads[j].next){
                 const q=beads[j]
                 if(i===j||q.r<=0)continue
                 const x=q.x-d.x,y=q.y-d.y
                 if(x*x+y*y>.88*(q.r+d.r)**2)continue
                 const v=d.r**3,m=q.r**3,k=m/(v+m)
                 d.x+=x*k;d.y+=y*k;d.vy+=k*(q.vy-d.vy)
                 d.r=Math.cbrt(v+m);q.r=0
              }
           }
        }
        if(d.vy<.003&&d.r<d.limit){d.vy=0;continue}
        const over=clamp(d.r/d.limit-.79,-.4,1.3)
        d.vy=clamp(d.vy+dt*(over*3.65-3.71*d.vy-16*d.vy*d.vy),0,.39)
        const drift=.035+.104*Math.sin(d.phase+43*d.y)+.054*Math.cos(164*d.y+2*d.phase)
        d.vx+=(d.vy*(drift+.041*gust)-d.vx)*Math.min(1,dt*21)
        d.x+=d.vx*dt;d.y+=d.vy*dt
        // Water adheres to the glass behind the drop. Deposit a tapered,
        // continuous film along the actual path, and subtract that volume.
        if(d.y-d.trailY>.0031){
           const count=Math.ceil((d.y-d.trailY)/.006)
           const tail=(d.y-d.trailY)/count
           const tilt=(d.x-d.trailX)/(d.y-d.trailY)
           const r=Math.min(.00182,d.r*(.32+rand()*.143))
           for(let j=0;j<count;j++){
              const dy=tail*(j+.5)
              streaks.push({x:d.trailX+tilt*dy,y:d.trailY+dy,r,ry:tail*.94+.001,tilt,
                 age:0,life:1.82+rand()*2.16})
           }
           const left=Math.max(0,d.r**3-r*r*(d.y-d.trailY)*.143)
           d.r=Math.min(.0049,Math.cbrt(left))
           d.trailX=d.x;d.trailY=d.y
        }
     }
  }
  function project(add){
     for(const d of beads){
        if(d.r<=0)continue
        const wet=clamp(d.age*14,0,1)
        const r=d.r*(.36+.64*wet)*(1+Math.exp(-d.age*14)*.17*Math.sin(d.age*67))
        const speed=d.vy*1.68,lean=d.vy>.01?clamp(d.vx/d.vy,-.26,.26):.149*Math.sin(d.phase)
        const wid=r*d.side*(1-speed*.245)
        const len=r/d.side*(1+.103*d.r/.0022+speed)
        const capHeight=.535+.164*Math.sin(2*d.phase)+.071*wet
        add(wid,len,d.x,d.y,lean,capHeight,info)
     }
     for(const s of streaks){
        const left=1-s.age/s.life
        add(s.r*Math.sqrt(left),s.ry,s.x,s.y,s.tilt,-(.18+.266*left),info)
     }
  }
  return {info,start,advance,project,count:cells.length}
}

export function wetPanes(manifest,floats,base){
  // Keep the metadata in draw order. No table indexed by camera poses.
  const glass=manifest.mesh.filter(m=>m.clear&&m.g.startsWith('room-01-')&&m.max[1]-m.min[1]<.006)
  if(glass.length!==6)throw Error('外窗与雨滴网格不一致')
  let cellCount=0
  const panes=glass.map((p,i)=>{
     const pane=waterOnPane(p,cellCount,i)
     floats.set(pane.info,132+i*8);cellCount+=pane.count
     return pane
  })
  floats[125]=base;floats[126]=grid
  const data=new ArrayBuffer(waterCapacity),u=new Uint32Array(data),v=new Float32Array(data)
  let last=-1,clock=0,acc=0,write=0,seeded=false
  const add=(rx,ry,x,y,slope,height,info)=>{
     if(rx<.000092||ry<.0001)return
     const [, , , , ,h,offset,cols]=info
     const px=rx+Math.abs(slope)*ry+.0011,py=ry+.0011
     const l=Math.max(0,Math.floor((x-px)/grid)),r=Math.min(cols-1,Math.floor((x+px)/grid))
     const minY=Math.max(0,Math.floor((y-py)/grid)),maxY=Math.min(Math.ceil(h/grid)-1,Math.floor((y+py)/grid))
     for(let b=minY;b<=maxY;b++)for(let a=l;a<=r;a++){
        if(write+8>u.length)throw Error('雨滴光学缓冲区不足')
        const at=4*(offset+b*cols+a)
        v[write]=x;v[write+1]=y;v[write+2]=rx;v[write+3]=ry
        v[write+4]=slope;v[write+5]=height;u[write+6]=u[at];u[write+7]=0
        u[at]=write/4;write+=8
     }
  }
  return function update(g,b,now,on,paused,gust){
     if(!on){last=-1;return}
     if(!seeded){for(const pane of panes)pane.start()}
     if(!paused&&last>=0)acc+=clamp((now-last)/1000,0,.135)
     last=now
     const step=1/90
     if(seeded&&(paused||acc<step))return
     while(acc>=step){
        clock+=step;acc-=step
        for(const pane of panes)pane.advance(step,clock,+gust)
     }
     floats[124]=clock%1024
     u.fill(0,0,cellCount*4);write=cellCount*4
     for(const pane of panes)pane.project(add)
     g.queue.writeBuffer(b,base*16,data,0,write*4)
     seeded=true
  }
}
