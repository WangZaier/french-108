import {readFileSync as read, writeFileSync as write, mkdirSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {navigation} from '../../src/paths.js'
import {instanceTable} from '../../src/joinery.js'
import {finishTable} from '../../src/fitting-rays.js'
import {coffeeView,brewerSlots} from '../../src/espresso.js'
import {fileURLToPath} from 'node:url'
const dir=fileURLToPath(new URL('../../.local/cycles/',import.meta.url))
mkdirSync(dir,{recursive:true})
const house=dir+'../../web/house/'
const meta=JSON.parse(read(house+'interior.json'))
const plan=JSON.parse(read(house+'layout.json'))
const nav=navigation(plan)
const f=gunzipSync(read(dir+'../../web/joinery-v1.bin'))
const header=JSON.parse(f.subarray(4,4+f.readUInt32LE(0)))
const {batches,values}=instanceTable(meta.mesh,{header})
const bases=read(house+'mat.bin'),src=new Float32Array(bases.buffer,bases.byteOffset,bases.byteLength/4)
const table=finishTable(src,header)
const {eye:authored,target,height}=coffeeView
const eye=authored.slice()
if(!nav.allowed(eye[0],eye[1]))[eye[0],eye[1]]=nav.nearest(eye[0],eye[1])
const list=[]
for(const [i,b] of batches.entries()){
  const locations=[]
  for(let k=0;k<b.instances;k++){
    const offset=(b.slot+k)*4
    const p=Array.from(values.slice(offset,offset+4))
    if(p[0]<4.18||p[0]>8.05||p[1]<-5.97||p[1]>.02)continue
    locations.push(p)
  }
  if(!locations.length)continue
  const file=b.part+'-'+i
  list.push({file,part:b.part,locations})
  write(dir+file+'.v',new Uint8Array(b.raw))
  write(dir+file+'.i',b.ids)
}
const ranges=Object.fromEntries(Object.entries(header.chunks).map(([k,v])=>[k,v[2]]))
write(dir+'reference.json',JSON.stringify({list,ranges,brewerSlots,eye,target,authored,height,viewport:[2560,1215],frame:[3840,1823]}))
write(dir+'surfaces.bin',table)
console.log(eye,target,height,'items',list.map(b=>[b.file,b.locations.length]))
