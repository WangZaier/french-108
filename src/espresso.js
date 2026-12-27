// The interactive camera and the Blender comparison use the same lens.
export const coffeeView={
  title:'咖啡机',eye:[6.796,3.292,1.214],target:[7.451,3.137,1.07],height:.534,minWidth:.59
}

// A millimetre-scale assembly on the dining counter. Local X runs along
// the counter to the right, Y is up and Z points out of the machine.
// Y=0 is the worktop. The original printed cup is centred on (-50,69,80).
// Values are scene-linear reflectance, roughness, emission and metalness.
const materials={
  brushed: [.561,.584,.594,.296,0,0,0,.93],
  nickel:  [.757,.769,.757,.132,0,0,0,.956],
  iron:    [.023,.024,.025,.356,0,0,0,.38],
  neoprene:[.011,.010,.009,.517],
  ebony:   [.021,.017,.014,.234,0,0,0,.035],
  walnut:  [.146,.056,.019,.344],
  dial:    [.875,.788,.60,.395],
  ink:     [.008,.011,.010,.463],
  red:     [.433,.035,.011,.321],
  pilot:   [.73,.345,.067,.203,2.18,.847,.14,0],
  teal:    [.024,.169,.115,.422],
  china:   [.912,.883,.83,.215],
  milk:    [.895,.805,.651,.408],
  crema:   [.192,.074,.016,.185],
  gunmetal:[.09,.093,.092,.261,0,0,0,.84],
  inlay:   [.839,.797,.681,.467],
  copper:  [.628,.319,.126,.252,0,0,0,.907]
}
export const brewerSlots=Object.fromEntries(Object.keys(materials).map((key,i)=>[key,129+i]))
export const brewerPalette=Object.values(materials)
const PI=Math.PI, TAU=2*PI
const {sin,cos}=Math
const move=(a,d,t=1)=>[a[0]+d[0]*t,a[1]+d[1]*t,a[2]+d[2]*t]
const cross=([x,y,z],[u,v,w])=>[y*w-z*v,z*u-x*w,x*v-y*u]
const unit=v=>{const len=Math.hypot(...v)||1;return v.map(x=>x/len)}
const up=[0,1,0],down=[0,-1,0],front=[0,0,1],right=[1,0,0]
const basis=axis=>{
  const z=unit(axis)
  const x=unit(cross(Math.abs(z[1])>.98?[0,0,-z[1]]:up,z))
  const y=cross(z,x)
  return ([a,b,c])=>[a*x[0]+b*y[0]+c*z[0],a*x[1]+b*y[1]+c*z[1],a*x[2]+b*y[2]+c*z[2]]
}
function bezier(a,b,c,d,steps=9){
  return Array.from({length:steps+1},(_,i)=>{
    const t=i/steps,s=1-t
    return a.map((x,k)=>s*s*s*x+3*s*s*t*b[k]+3*s*t*t*c[k]+t*t*t*d[k])
  })
}

export function brewStation(b,lathe){
  const triangle=(a,c,d)=>b.ids.push(a,c,d)
  const quad=(a,c,d,e)=>b.ids.push(a,c,d,a,d,e)
  // Sampled radiance originates on a front-facing area of the original
  // case. Integrate occlusion under the group and the side return separately.
  function vert(p,n,m,gain=1,u=0,v=0){
    const [x,y,z]=p
    const sky=.52+.45*Math.max(0,n[2])+.24*Math.max(0,n[1])-.28*Math.max(0,-n[1])
    const opening=Math.min(1,Math.max(0,(z+8)/155))
    const inside=y>38&&y<262?(.37+.63*opening):1
    const light=sky*inside*gain
    return b.add([x,y-192,z],n,m,light,u,v)
  }
  function turn(center,axis,profile,steps=48,gain=1){
    const basisAt=basis(axis)
    const add=(p,n,m,g,u,v)=>vert(move(center,basisAt(p)),basisAt(n),m,g*gain,u,v)
    lathe({add,ids:b.ids},profile,steps)
  }
  function disc(p,axis,r,h,m,steps=40,round=.25,g=1){
    const f=Math.min(h*.49,r*.39,round)
    turn(p,axis,[[0,0],[r-f,0,m],[r-.293*f,.293*f,m],[r,f,m],[r,h-f,m],
      [r-.293*f,h-.293*f,m],[r-f,h,m],[0,h,m]],steps,g)
  }
  // Rounded corner in the face plane and a rolled shoulder through the
  // thickness. All normals in a flat panel stay parallel up to its bevel.
  function block(c,width,height,depth,r,roll,m,gain=1,axis=front,count=7){
    const rotate=basis(axis),x=width/2,y=height/2,z=depth/2
    r=Math.min(r,x-.001,y-.001)
    const bead=Math.min(roll,r-.0001,z-.0001)
    const point=(v,n)=>vert(move(c,rotate(v)),rotate(n),m,gain,v[0]*.001,v[1]*.001)
    const sides=bead>.72?3:2
    let previous
    for(const h of [-1,1]){
      for(let i=0;i<=sides;i++){
        const tilt=(h<0?i/sides-1:i/sides)*PI*.5
        const rad=r-bead*(1-cos(tilt)),z1=h*(z-bead)+bead*sin(tilt)
        const ring=[]
        for(let k=0;k<4;k++){
          const sx=k===0||k===3?1:-1, sy=k<2?1:-1
          for(let j=0;j<=count;j++){
            const a=(k+j/count)*PI*.5
            ring.push(point([sx*(x-r)+rad*cos(a),sy*(y-r)+rad*sin(a),z1],
              [cos(a)*cos(tilt),sin(a)*cos(tilt),sin(tilt)]))
          }
        }
        if(previous){
          for(let k=0;k<ring.length;k++){
            const j=(k+1)%ring.length
            quad(previous[k],previous[j],ring[j],ring[k])
          }
        }
        if(h===1&&i===sides||h===-1&&i===0){
          const center=point([0,0,z1],[0,0,h])
          for(let k=0;k<ring.length;k++){
            const j=(k+1)%ring.length
            if(h<0)triangle(center,ring[j],ring[k]);else triangle(center,ring[k],ring[j])
          }
        }
        previous=ring
      }
    }
  }
  // Parallel-transport the section along a curved handle or stainless tube.
  function tube(points,r,m,steps=16,gain=1){
    let e,prev,travel=0
    for(let i=0;i<points.length;i++){
      const p=points[i]
      const t=unit(move(points[Math.min(i+1,points.length-1)],points[Math.max(0,i-1)],-1))
      if(!e)e=unit(cross(t,Math.abs(t[2])>.91?up:front))
      const f=unit(cross(t,e));e=unit(cross(f,t))
      if(i)travel+=Math.hypot(...move(p,points[i-1],-1))
      const ring=[]
      for(let j=0;j<steps;j++){
        const a=TAU*j/steps,n=move(e.map(x=>x*cos(a)),f,sin(a))
        ring.push(vert(move(p,n,r),n,m,gain,j/steps,travel*.001))
      }
      if(prev)for(let j=0;j<steps;j++){
        const k=(j+1)%steps
        quad(prev[j],prev[k],ring[k],ring[j])
      }
      prev=ring
    }
  }
  // Raised or printed marks share the dial's actual coordinate system.
  // They are geometric in the primary and the reflection acceleration trees.
  function line(x1,y1,x2,y2,z,w,m){
    const a=Math.atan2(y2-y1,x2-x1), dx=-sin(a)*w/2,dy=cos(a)*w/2
    const p=(x,y)=>vert([x,y,z],front,m)
    quad(p(x1-dx,y1-dy),p(x2-dx,y2-dy),p(x2+dx,y2+dy),p(x1+dx,y1+dy))
  }
  function trace(x,y,z,points,w,m){
    for(let i=1;i<points.length;i++){
      const [u,v]=points[i-1],[xx,yy]=points[i]
      line(x+u,y+v,x+xx,y+yy,z,w,m)
    }
  }
  function arc(x,y,z,r,start,end,w,m,segments=32){
    const p=(a,d)=>vert([x+d*cos(a),y+d*sin(a),z],front,m)
    let a,c
    for(let i=0;i<=segments;i++){
      const t=start+(end-start)*i/segments
      const j=p(t,r-w*.5),k=p(t,r+w*.5)
      if(i)quad(a,c,k,j)
      a=j;c=k
    }
  }

  // Plinth, rubber anti-vibration shoes and removable drip tray.
  for(const x of [-130,130])for(const z of [-135,132]){
    turn([x,0,z],up,[[0,0],[16,0,'neoprene'],[18,1.3,'neoprene'],[18,6,'neoprene'],
      [17,6.5,'gunmetal'],[17,11,'gunmetal'],[0,11,'iron']],28,.55)
  }
  block([0,25.2,0],330,350,27,18,4.3,'iron',.84,up)
  block([0,38,-.5],327,353,3.8,18,1.12,'gunmetal',.9,up)
  block([0,44,79.5],336,191,20,14,3.5,'brushed',.85,up)
  block([0,53.95,80],331,188,1.7,11,.62,'nickel',.77,up)
  block([0,54.7,79],317,167,1.8,7,.5,'neoprene',.24,up,4)
  for(let i=-13;i<=13;i++){
    block([i*11.47,56.9,79.5],7.7,164,3.2,3.78,.77,'brushed',.93,up,3)
  }
  for(const x of [-157.9,157.9])block([x,56.6,79],9.4,166,3.7,3,.93,'nickel',.78,up,3)
  block([0,56.6,165],316,10.5,3.7,4,1.07,'nickel',.86,up,4)
  block([0,56.6,0],320,8,3.7,3,1.,'brushed',.73,up,4)
  // Back case nestled into the casing, with a removable panel and side caps.
  block([0,151,-94],328,232,165,14,4,'iron',.87)
  block([0,156,-9],283,213,7,7,2,'gunmetal',.64)
  block([0,156,-4],270,204,4.9,5,1.6,'brushed',.52)
  for(const side of [-1,1]){
    block([side*153.5,152,-74],23,231,199,10,4.4,'brushed',.79)
    block([side*153.5,157,26],20,194,3,6,1.1,'nickel',.68)
    for(const y of [79,227])disc([side*121,y,-2],front,2.9,1.15,'nickel',16)
  }
  // Rolled outer jacket, thin reveal, and separate instrument fascia.
  block([0,309,-11],339,106,331,19.5,6,'brushed',.85)
  block([0,309,154],337.6,104.6,5,18.6,1.5,'neoprene',.93)
  block([0,309,161.7],339,105.2,12.4,18.7,4.85,'brushed',1.03)
  block([0,362,-17],316,259,6.4,12,2.4,'iron',.8,up)
  block([0,365.6,-17],302,242,3.3,9.7,1.55,'brushed',.73,up)
  for(let i=-6;i<=6;i++)block([i*20,367.8,-17],4,184,1.47,1.98,.65,'nickel',.63,up,3)
  const rail=side=>[
    [side*147,365,71],
    ...bezier([side*147,373,71],[side*147,378.52,71],[side*147,383,66.52],[side*147,383,61],8),
    ...bezier([side*147,383,-109],[side*147,383,-119.5],[side*138.5,383,-128],[side*128,383,-128],10)
  ]
  const guard=[...rail(-1),...rail(1).reverse()]
  tube(guard,2.5,'nickel',16)
  for(const x of [-147,147])for(const z of [71,-100]){
    disc([x,360,z],up,4.6,7,'gunmetal',20,.5,.68)
    if(z<0)disc([x,365,z],up,2.6,18,'nickel',18)
  }

  // Controls. The button faces are engraved, with one warm power pilot.
  const stroke='inlay'
  const drawCup=(x,y,z,k)=>{
    const points=[[-4,2],[-3.8,-.3],[-3,-1.7],[-2.2,-2.3],[2.2,-2.3],[3.2,-1.5],[4,2],[-4.2,2]]
    trace(x,y,z,points.map(p=>p.map(v=>v*k)),.60*k,stroke)
    arc(x+4.1*k,y+.49*k,z,1.2*k,-1.97,1.63,.57*k,stroke,9)
    line(x-4.8*k,y-3.75*k,x+4.8*k,y-3.75*k,z,.57*k,stroke)
  }
  for(const [i,x] of [-127,-85,-43].entries()){
    const y=308
    turn([x,y,167.5],front,[[0,0],[16,0,'neoprene'],[16,.89,'neoprene'],[15.7,1.48,'gunmetal'],
      [14.9,1.98,'nickel'],[14.2,2.2,'nickel'],[13.3,2.2,'brushed'],[12.7,1.47,'gunmetal'],
      [12.1,1.12,'neoprene'],[11.9,3.75,'iron'],[11.8,4.75,'ebony'],[11.33,5.35,'ebony'],
      [10.2,5.7,'ebony'],[0,5.7,'ebony']],56)
    // Filled light pipes run into a metal sleeve rather than sitting on top.
    turn([x,331.1,167.6],front,[[0,0],[2.53,.0,'gunmetal'],[2.5,.84,'nickel'],
      [2.08,1.1,'nickel'],[1.83,.9,'neoprene'],[1.71,1.16,i===0?'pilot':'ebony'],
      [.91,1.62,i===0?'pilot':'ebony'],[0,1.67,i===0?'pilot':'ebony']],28)
    const z=173.41
    if(i===0){
      arc(x,y-.53,z,4.96,2.14,TAU+.99,.95,stroke)
      line(x,y+.15,x,y+5.72,z,.96,stroke)
    }else if(i===1)drawCup(x-.54,y+.5,z,1.22)
    else for(const offset of [-3.97,3.95])drawCup(x+offset-.4,y+.47,z,.79)
  }
  for(const x of [-152,152])for(const y of [272.6,345.5]){
    disc([x,y,167.5],front,2.73,.84,'gunmetal',23)
    disc([x,y,168],front,2.34,.61,'nickel',24,.25,.9)
    const dx=x>0?1.52:1.13,dy=y>305?.84:-1.22
    line(x-dx,y-dy,x+dx,y+dy,168.78,.58,'ink')
  }
  // Analogue manometer. The old black circle is now a separate dial,
  // rolled bezel, graduations, needle and pivot at their own depths.
  const gx=32.5,gy=309.5
  turn([gx,gy,167.5],front,[[0,0],[32.2,0,'neoprene'],[32.2,1.4,'neoprene'],
    [31.57,2.5,'gunmetal'],[31.4,4.6,'nickel'],[31.1,5.85,'nickel'],[30.4,6.7,'nickel'],
    [29.2,7.2,'brushed'],[28.55,7.15,'nickel'],[28.29,6.75,'nickel'],[27.8,6.5,'gunmetal'],
    [27.6,5.92,'copper'],[27.1,5.45,'copper'],[26.46,4.91,'ebony'],[26.1,2.15,'ebony'],
    [25.8,1.88,'iron'],[0,1.88,'dial']],96)
  const angle=p=>PI*(1.245-1.49*p/15)
  arc(gx,gy,169.71,21.53,angle(10.8),angle(8.2),2.23,'teal',18)
  arc(gx,gy,169.71,21.53,angle(15),angle(13),2.23,'red',12)
  for(let i=0;i<=60;i++){
    const a=angle(i*.25),r=i%4===0?18.9:i%2===0?20.74:21.72
    line(gx+r*cos(a),gy+r*sin(a),gx+23.23*cos(a),gy+23.23*sin(a),169.99,i%4===0?.64:.29,'ink')
  }
  const glyph={
    '0':[[0,.64],[.12,.85],[.5,1],[.88,.85],[1,.64],[1,.35],[.87,.11],[.5,0],[.13,.11],[0,.35],[0,.66]],
    '1':[[.18,.74],[.61,1],[.61,0]],
    '2':[[.02,.78],[.18,.92],[.5,1],[.84,.94],[1,.8],[.89,.62],[.09,.02],[1.05,.02]],
    '3':[[0,.89],[.35,.99],[.77,.97],[.98,.8],[.86,.6],[.49,.52],[.84,.43],[1,.25],[.87,.07],[.42,0],[0,.10]],
    '5':[[1,.98],[.12,.98],[.03,.55],[.66,.56],[.94,.41],[.96,.17],[.7,.02],[.31,0],[0,.11]],
    '6':[[.91,.95],[.58,1],[.26,.91],[.04,.69],[0,.26],[.17,.06],[.56,.01],[.9,.09],[1,.3],[.83,.49],[.53,.55],[0,.47]],
    '9':[[.09,.05],[.43,0],[.74,.09],[.94,.31],[1,.70],[.81,.92],[.53,.99],[.16,.92],[.01,.7],[.13,.52],[.44,.45],[.96,.5]],
    'b':[[.03,1],[.03,0],[.58,0],[.98,.11],[.99,.34],[.56,.47],[.09,.47],[.58,.47],[.94,.62],[.93,.86],[.59,1],[0,1]],
    'a':[[0,0],[.5,1],[1,0],[.84,.32],[.15,.32]],
    'r':[[0,0],[0,1],[.66,1],[.97,.83],[.93,.61],[.69,.5],[0,.5],[.54,.5],[1,0]]
  }
  function mark(value,x,y,h){
    const step=h*.79
    for(const [j,c] of [...value].entries()){
      const points=glyph[c].map(([u,v])=>[(u-.5)*h*.54,(v-.5)*h])
      trace(x+(j-(value.length-1)*.5)*step,y,169.92,points,h*.112,'ink')
    }
  }
  for(let k=0;k<=15;k+=3)mark(String(k),gx+15.41*cos(angle(k)),gy+15.41*sin(angle(k)),3.32)
  mark('bar',gx,gy-11.56,2.92)
  const pointer=angle(8.85)
  const pin=(r,w)=>vert([gx+r*cos(pointer)-w*sin(pointer),gy+r*sin(pointer)+w*cos(pointer),171.65],front,'red')
  quad(pin(-6,-1.03),pin(20,-.22),pin(20,.22),pin(-6,1.03))
  disc([gx,gy,169.68],front,2.8,2.36,'iron',29,.61)
  disc([gx,gy,171.96],front,1.64,.53,'nickel',22)
  // Steam selector with rounded axial ribs, a small inlaid index and stops.
  const sx=112.5,sy=309.5
  turn([sx,sy,167.61],front,[[0,0],[28,0,'neoprene'],[27.6,1.94,'iron'],[26.7,3.2,'nickel'],
    [25.8,3.76,'brushed'],[24.22,3.95,'nickel'],[23.5,3.42,'neoprene'],[20.94,3.2,'neoprene'],
    [21.1,5.63,'ebony'],[22.1,6.90,'iron'],[22.32,8.42,'ebony'],[22.32,21.38,'ebony'],
    [22.15,22.33,'ebony'],[21.6,23.32,'ebony'],[20.55,24.1,'ebony'],[18.38,24.6,'ebony'],
    [16.67,24.7,'ebony'],[16.33,24.45,'brushed'],[15.9,24.4,'nickel'],[15.5,24.31,'iron'],
    [15.13,24.12,'ebony'],[0,23.55,'ebony']],80)
  for(let i=0;i<52;i++){
    const a=i*TAU/52
    const c=(r,z)=>[sx+r*cos(a),sy+r*sin(a),z]
    tube([c(21.38,174.3),c(22.3,176.84),c(22.3,188.68),c(21.54,190.6)],.67,'ebony',6,.79)
  }
  for(let i=0;i<=20;i++){
    const a=PI*(1.16-1.32*i/20)
    const r=i%5===0?29.77:31.8
    line(sx+r*cos(a),sy+r*sin(a),sx+33.44*cos(a),sy+33.44*sin(a),168.18,i%5===0?1.04:.52,'ink')
  }
  line(sx-5.7,sy+9.25,sx-10.62,sy+17.67,192.51,1.5,'inlay')
  disc([sx-15.55,sy+26.6,167.95],front,1.21,.49,'copper',16)

  // Group, shower screen, locking lugs and detachable portafilter.
  const group=[-50,256.9,80]
  turn(group,down,[[0,0],[63,0,'gunmetal'],[62.6,2,'gunmetal'],[59.6,4.9,'brushed'],
    [56.2,5.2,'nickel'],[56.2,11.6,'brushed'],[54.2,13,'gunmetal'],[53.6,18,'iron'],
    [55.6,18.5,'nickel'],[55.7,26.8,'nickel'],[54.4,28.1,'nickel'],[51.6,28.2,'gunmetal'],
    [51.1,31,'neoprene'],[48.1,31.1,'nickel'],[48.4,34.95,'nickel'],[49.2,35.5,'brushed'],
    [49.3,44.4,'brushed'],[48.4,45.21,'gunmetal'],[48.21,46.2,'gunmetal'],[48.68,47.36,'nickel'],
    [48.2,50.2,'nickel'],[46.3,53.3,'brushed'],[42.5,56.9,'nickel'],[35.1,58.5,'nickel'],
    [22,59,'brushed'],[12,60,'gunmetal'],[12,62.6,'nickel'],[9,64,'nickel'],[0,64,'nickel']],84,.92)
  for(const i of [-1,1]){
    const path=bezier([-50,194,80],[-50+19*i,191,80],[-50+14*i,188,80],[-50+15*i,178,80])
    tube(path,5.43,'nickel',20,.86)
    turn(path.at(-1),down,[[5.5,-1],[5.48,2.7,'nickel'],[5.08,3.45,'nickel'],
      [3.77,3.45,'brushed'],[3.45,3,'iron'],[3.45,.3,'neoprene'],[0,.3,'neoprene']],24,.8)
  }
  const tilt=unit([-.76,-.069,.623])
  const pivot=[-50,216.6,80]
  turn(pivot,tilt,[[17,39],[16,50,'brushed'],[14.4,54,'nickel'],[12.8,61,'nickel'],
    [11.3,70,'nickel'],[10.4,81,'brushed'],[10.5,88,'brushed'],[13.2,89,'nickel'],
    [14.5,92,'nickel'],[14.5,99,'brushed'],[15,100,'ebony'],
    [15,103,'iron'],[15.25,104.6,'copper'],[15.42,106,'copper'],[15.2,107,'walnut'],
    [15.5,110,'walnut'],[16.8,114,'walnut'],[17.4,122,'walnut'],[17.1,131,'walnut'],
    [16.6,143,'walnut'],[16.4,161,'walnut'],[17.8,187,'walnut'],[19.3,207,'walnut'],
    [20.1,221,'walnut'],[20.3,233,'walnut'],[20.1,236.1,'walnut'],[19.25,237.5,'ebony'],
    [19.72,238.7,'walnut'],[19.5,242.1,'walnut'],[18.3,245.1,'walnut'],
    [16.7,247,'walnut'],[14.2,248.1,'walnut'],[11.3,248.4,'walnut'],
    [10.6,248.56,'copper'],[10.5,249,'copper'],[9.6,249.3,'nickel'],[0,249.4,'brushed']],56,1.15)

  // The cup's base is at 69 mm. The dished saucer bears on a turned
  // foot ring at the exact 58.5 mm height of the removable slats.
  const cup=[-50,0,80]
  turn(cup,up,[[0,63.44],[28.5,63.44,'china'],[29.8,62.35,'china'],[30,59,'china'],
    [30.45,58.5,'china'],[33.85,58.5,'china'],[34.7,59.11,'china'],[35.6,62.12,'china'],
    [37.6,63.75,'china'],[45,64.05,'china'],[54.5,65.10,'china'],[62,66.47,'china'],
    [70,68.7,'china'],[74,70.4,'china'],[76.1,71.8,'china'],[76.7,72.65,'china'],
    [76.8,73.28,'copper'],[76.25,73.8,'bead'],[75.46,73.87,'bead'],[74.8,73.66,'china'],
    [72.14,72.85,'china'],[65.9,71.53,'china'],[60,70.64,'china'],[53,70.36,'china'],
    [43.6,70.29,'china'],[36.3,70.31,'china'],[34.1,70.11,'china'],[32.5,69.08,'china',.68],
    [29,68.94,'china',.47],[0,68.94,'china',.37]],96,1.41)
  turn(cup,up,[[44.39,133.4],[45.32,133.87,'bead'],[45.28,135.07,'copper'],
    [44.8,135.92,'bead'],[43.7,136.26,'bead'],[42,136.3,'bead'],[41.63,135.96,'bead'],
    [41.29,135.3,'copper'],[41.01,134.8,'copper'],[42.1,134.81,'china']],88,1.1)
  const a1=bezier([-9.5,124.4,80],[7.6,134,80],[22.5,127,80],[23.54,113.6,80],14)
  const a2=bezier(a1.at(-1),[25.4,94.5,80],[.5,79.5,80],[-15.6,86.65,80],18)
  tube([...a1,...a2.slice(1)],4.1,'china',18,1.11)
  turn(cup,up,[[0,123.8],[41.98,123.8,'crema'],[41.89,126.75,'crema'],
    [41.52,126.6,'crema'],[41.05,125.97,'crema'],[40.3,125.83,'crema'],[0,125.81,'crema']],88,1.16)

  // Hollow stainless pitcher: rolled lip, pulled pouring beak, dark
  // interior return, actual milk surface and a curved handle.
  const pitcher=[85.5,58.5,91]
  const jugProfile=[[0,0],[33,0],[36,.96],[37.9,3.25],[39.35,9.41],[39.7,19],[39.1,34],
    [37.14,51],[34.3,73],[32.95,88],[32.55,96],[32.6,102.57],[32.92,103.71],
    [33.07,104.51],[32.72,105.17],[32.03,105.47],[31.41,105.14],[31.16,104.48],
    [31.25,102.11],[31.4,96],[31.8,89],[33.1,73],[36,51],[37.86,33],[38.39,17],[36.33,4],[0,3]]
  const jugPoint=([r,h],a)=>{
    const pull=(Math.max(0,(h-74)/31.5)**2)*Math.max(0,-cos(a))**23
    return move(pitcher,[r*cos(a)-14*pull,h+5.1*pull,-r*sin(a)+3.2*pull])
  }
  const count=80
  for(let i=0;i<jugProfile.length-1;i++){
    const m=i<11?'brushed':i<19?'nickel':'gunmetal'
    const gain=i>17?.58:1
    const points=(k,a)=>{
      const p=jugPoint(jugProfile[k],a)
      if(!jugProfile[k][0])return vert(p,k?up:down,m,gain)
      const t=move(jugPoint(jugProfile[k],a+.002),jugPoint(jugProfile[k],a-.002),-1)
      const h=move(jugPoint(jugProfile[k+1],a),jugPoint(jugProfile[k-1],a),-1)
      return vert(p,unit(cross(t,h)),m,gain,a/TAU,jugProfile[k][1]*.001)
    }
    let lower,upper
    for(let j=0;j<=count;j++){
      const a=j/count*TAU
      const lo=points(i,a),hi=points(i+1,a)
      if(j){
        if(jugProfile[i][0])triangle(lower,lo,upper)
        if(jugProfile[i+1][0])triangle(lo,hi,upper)
      }
      lower=lo;upper=hi
    }
  }
  const grip=bezier([116,146.8,91],[148,154.4,91],[151,146.3,91],[150,128,91],12)
  const lowGrip=bezier(grip.at(-1),[149,104,91],[141,93,91],[123,93,91],12)
  tube([...grip,...lowGrip.slice(1)],3.72,'nickel',14)
  for(const y of [147,93])disc([y>110?115:121,y,91],right,6.4,3.5,'brushed',28)
  turn(pitcher,up,[[0,68],[33,68,'milk'],[33.6,71.9,'milk'],[32.15,71.31,'milk'],[0,71.15,'milk']],56,1.11)

  const wand=[112.5,257.2,87]
  turn(wand,down,[[0,0],[18,0,'neoprene'],[17.5,4.6,'iron'],[15.8,6.3,'nickel'],
    [14,7.2,'nickel'],[11.7,8.2,'neoprene'],[11.8,13,'brushed'],[10.2,17,'nickel'],
    [7.6,19.3,'nickel'],[0,20,'nickel']],52)
  const neck=bezier([112.5,200,87],[112.5,182,87],[95.4,181,91],[95.4,157,91])
  tube([[112.5,244,87],...neck,[95.4,116,91]],4.7,'nickel',24,.87)
  turn(wand,down,[[6.2,25],[8.6,26,'neoprene'],[9.7,28,'neoprene'],[9.7,32,'neoprene'],
    [7.5,34,'neoprene'],[7.5,45,'neoprene'],[9.5,46,'neoprene'],[9.5,50,'neoprene'],
    [8.15,51.85,'neoprene'],[4.2,53,'neoprene']],32)
  disc([95.4,127,91],down,5.82,16,'nickel',24)
}

// Use the same material constants in the primary and secondary passes.
// Only sub-millimetre directional finish and clearcoat vary at the eye.
export const brewerWGSL=`
fn machineFinish(m:u32,p:vec3f,n:vec3f,uv:vec2f,pitch:f32,c:vec3f,r:f32)->Coat{
  let local=vec3f(-p.y-3.17,p.z-.881,7.547-p.x);
  let xy=worldUV(p,n);
  var tone=c;var roughness=r;var N=n;
  let present=1.-smoothstep(.00016,.00093,pitch);
  let close=1.-smoothstep(.000085,.00048,pitch);
  if(m==129u||m==130u||m==143u){
    // Ground along the fascia, turned around the pitcher. Suppress
    // frequencies finer than the true footprint of the primary sample.
    let along=select(xy,vec2f(local.x,local.y),abs(n.x)>.70);
    let a=fleck(along*vec2f(8.,1020.));
    let b=fleck(along*vec2f(29.,2690.)+5.7);
    let c0=fleck(along*vec2f(118.,6720.)+9.8);
    let polished=m==130u;
    let grain=(a*.59*present+b*.65*close+c0*.36*close*close)*select(1.,.135,polished);
    let broad=fleck(xy*26.)+.4*fleck(xy*61.);
    tone*=1.+.038*grain+.008*broad;
    roughness+=.039*grain+.009*broad;
    N=normalize(n+vec3f(0.,0.,.0038*grain));
  }else if(m==134u){
    // Walnut grain follows the portafilter axis around its turning.
    let phase=uv.x*46.+1.8*fleck(uv*vec2f(9.,6.1))+.77*fleck(uv*vec2f(17.,14.));
    let band=sin(phase+.8*sin(phase*1.38));
    let grain=fleck(vec2f(phase*1.7,uv.y*54.));
    let pore=fleck(uv*vec2f(241.,161.))*present;
    let amount=.074*band+.37*grain+.24*pore;
    tone=c*(1.+amount)+vec3f(.017,.006,.001)*band;
    roughness=r+.06*amount+.038*pore;
  }else if(m==142u||m==141u){
    let v=local.xz-select(vec2f(.0855,.091),vec2f(-.050,.080),m==142u);
    let f=fleck(v*47.31+vec2f(.42,27.6));
    let eddy=fleck(v*182.+f*2.2);
    let bubbles=fleck(v*1426.)*present;
    if(m==142u){
      let edge=smoothstep(.033,.042,length(v)+.002*f);
      let layer=smoothstep(-.29,.29,f+.54*eddy+.16*bubbles);
      tone=mix(vec3f(.061,.017,.003),vec3f(.49,.217,.062),.23+.57*layer+.2*edge);
      roughness=.227+.093*layer+.077*bubbles;
    }else{tone*=1.+.016*bubbles;}
  }else if(m==135u||m==136u||m==137u||m==139u){
    // One continuous gently domed crystal over the dial and its print.
    let radial=local.xy-vec2f(.0325,.3095);
    if(length(radial)<.0264){
      N=normalize(n+vec3f(0.,-radial.x,radial.y)*3.21);
      roughness=.154;
    }
  }
  return Coat(tone,N,tone*.58,roughness,1.);
}

fn machineContact(p:vec3f)->f32{
  let q=abs(p.xy-vec2f(7.547,-3.17));
  let e=q-vec2f(.156,.147);
  let edge=length(max(e,vec2f(0.)))+min(max(e.x,e.y),0.)-.017;
  let plinth=1.-smoothstep(-.045,.028,edge);
  let foot=1.-smoothstep(.016,.029,length(q-vec2f(.134,.130)));
  return (1.-plinth*.56)*(1.-foot*.78);
}

// Contact with the emitting hemisphere is lost at the foot of the two
// vessels. Integrate their near-field occlusion on the actual support
// planes. The dimensions below refer to the turned profiles above, in mm.
fn brewerContact(p:vec3f,style:u32)->f32{
  let q=vec3f(-p.y-3.17,p.z-.881,7.547-p.x)*1000.;
  let cup=length(q.xz-vec2f(-50.,80.));
  let jug=length(q.xz-vec2f(85.5,91.));
  if(q.y>50.&&q.y<58.54&&q.z> -13.5&&abs(q.x)<162.9){
    // The back of the tray sees a narrow wedge between the group, the
    // worktop and the rim. The saucer shades a larger area than its foot.
    let opening=.53+.39*smoothstep(83.,179.,q.z)+.08*smoothstep(106.,157.,abs(q.x));
    let shadowPlate=.728*(1.-smoothstep(67.,100.,cup))+.19*(1.-smoothstep(32.,65.,cup));
    let shadowJug=.58*(1.-smoothstep(35.,44.,jug))+.17*(1.-smoothstep(38.,64.,jug));
    return opening*(1.-shadowPlate)*(1.-shadowJug);
  }
  if(q.y>=58.54&&q.y<78.&&jug<41.&&style==129u){
    return .59+.41*smoothstep(58.5,70.5,q.y);
  }
  if(q.y<78.&&q.y>65.&&cup<75.&&style==140u){
    return .43+.33*smoothstep(27.,36.,cup)+.24*smoothstep(30.,57.,cup);
  }
  if(q.z>167.8&&q.z<168.08&&style==129u){
    let dial=length(q.xy-vec2f(32.5,309.5))-32.2;
    let selector=length(q.xy-vec2f(112.5,309.5))-28.;
    let x=round(clamp((q.x+127.)/42.,0.,2.))*42.-127.;
    let key=length(q.xy-vec2f(x,308.))-16.;
    let falloff=min(min(dial,selector),key);
    let shade=1.-smoothstep(-.9,3.7,falloff);
    let overhang=1.-smoothstep(22.,35.,length(q.xy-vec2f(112.5,302.2)));
    return (1.-.43*shade)*(1.-.19*overhang);
  }
  // Restrict the return shadow to the back plate itself. Its plane
  // crosses both case sides and would otherwise darken a vertical band.
  if(q.z< -1.49&&q.z> -3.4&&abs(q.x)<135.1&&q.y>53.9&&q.y<258.1&&style==129u){
    let span=min(134.-abs(q.x),min(q.y-54.,256.-q.y));
    return .55+.45*smoothstep(0.,37.,span);
  }
  return 1.;
}
`
