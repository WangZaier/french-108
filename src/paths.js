// Plan coordinates in metres. Treat doors and cabinet approaches as continuous floor.
const step=.0375, cols=304, rows=324, size=cols*rows
const coord=i=>[(i%cols)*step,Math.floor(i/cols)*step]
export function navigation(layout){
 const rect=layout.walls.concat(layout.furniture)
 const radius=.166
 function allowed(x,y,r=radius){
   if(!(x>.09&&y>.085&&x<11.2&&y<12.0))return false
   if(x<1.7&&y<2.2||x>7.89&&(y<5.75||y>10.5))return false
   for(const [x0,x1,y0,y1] of rect){
     if(x<x0-r||x>x1+r||y<y0-r||y>y1+r)continue
     const dx=Math.max(x0-x,x-x1,0),dy=Math.max(y0-y,y-y1,0)
     if(dx*dx+dy*dy<r*r)return false
   }
   return true
 }
 const free=new Uint8Array(size),ids=[]
 for(let i=0;i<size;i++){let [x,y]=coord(i);if(allowed(x,y,radius+.011)){free[i]=1;ids.push(i)}}
 function closest(x,y,valid=()=>true){
   let best=Infinity,at=-1
   for(let i of ids){
     const d=((i%cols)*step-x)**2+(Math.floor(i/cols)*step-y)**2
     if(d<best&&valid(i)){best=d;at=i}
   }
   return at
 }
 const root=closest(5.27,5.83),connected=new Uint8Array(size)
 const flood=[root];connected[root]=1
 for(let id of flood)for(let j of [id-1,id+1,id-cols,id+cols]){
   if(free[j]&&!connected[j]){flood.push(j);connected[j]=1}
 }
 const anchor=(x,y)=>closest(x,y,i=>connected[i])
 function nearest(x,y){return coord(anchor(x,y))}
 function visible([x,y],[X,Y]){
   let k=Math.ceil(Math.hypot(X-x,Y-y)/.021)
   for(let n=1;n<=k;n++)if(!allowed(x+(X-x)*n/k,y+(Y-y)*n/k,radius+.002))return false
   return true
 }
 function route(x,y,X,Y,precision=.435){
   const from=anchor(x,y),to=anchor(X,Y),end=coord(to)
   if(Math.hypot(end[0]-X,end[1]-Y)>precision||Math.hypot(X-x,Y-y)<.05)return []
   if(visible([x,y],end))return [end]
   const prev=new Int32Array(size);prev.fill(-1);prev[from]=from
   const fifo=[from]
   for(const i of fifo){
     if(i===to)break
     for(let inc of [-cols,cols,1,-1,1+cols,-1-cols,-1+cols,1-cols]){
        let n=i+inc
        if(!connected[n]||prev[n]!=-1)continue
        if(Math.abs(inc)>1&&Math.abs(inc)!==cols&&(!free[i+Math.sign(inc)*cols]||!free[i+inc-Math.sign(inc)*cols]))continue
        prev[n]=i;fifo.push(n)
     }
   }
   if(prev[to]===-1)return []
   const trail=[]
   for(let i=to;i!==from;i=prev[i])trail.push(coord(i))
   const smooth=[];let start=[x,y]
   for(let k=trail.length-1;k>=0;){
      let p=0
      while(p<k&&!visible(start,trail[p]))p++
      start=trail[p];smooth.push(start);k=p-1
   }
   return smooth
 }
 function stride(x,y,a,b){
   const count=Math.ceil(Math.hypot(a,b)/.03)
   if(count===0)return [x,y]
   const dx=a/count,dy=b/count
   for(let k=0;k<count;k++){
     if(allowed(x+dx,y+dy)){x+=dx;y+=dy;continue}
     if(allowed(x+dx,y))x+=dx
     if(allowed(x,y+dy))y+=dy
   }
   return [x,y]
 }
 return {nearest,allowed,route,stride,visible}
}
export function region(x,y){
 if(y>10.49)return x<3.638?'balcony':'wash'
 if(x>7.888)return 'guest'
 if(y>5.71)return x<3.70?'main':'living'
 if(x<1.8)return 'bath'
 if(y<3.11&&x>1.8&&x<5.21)return 'study'
 if(x>=5.20&&y<2.51)return 'kitchen'
 if(x>=5.2&&y<4.55)return 'table'
 if(x>=5.34)return 'entry'
 if(x<3.38&&y<4.17)return 'vanity'
 return 'hall'
}
