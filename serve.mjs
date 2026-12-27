import {createServer} from 'node:http'
import {createReadStream} from 'node:fs'
import {stat} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {extname} from 'node:path'
const root=new URL('./web/',import.meta.url)
const port=Number(process.env.PORT||43108)
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.jpg':'image/jpeg','.png':'image/png','.avif':'image/avif','.json':'application/json; charset=utf-8'}
const server=createServer(async(req,res)=>{
 try{
   if(req.method!=='GET'&&req.method!=='HEAD'){res.writeHead(405);return res.end()}
   if(!['127.0.0.1:'+port,'localhost:'+port].includes(req.headers.host)){res.writeHead(403);return res.end()}
   const name=decodeURIComponent(new URL(req.url,'http://localhost').pathname).slice(1)||'index.html'
   if(!/^(?:(?:album|house)\/)?[\w-]+\.(css|html|js|json|svg|jpg|png|avif|bin|z)$/.test(name)){res.writeHead(404);return res.end()}
   const file=fileURLToPath(new URL(name,root)),s=await stat(file)
   if(!s.isFile())throw Error('not found')
   const tag='"'+s.size+'-'+Math.floor(s.mtimeMs)+'"'
   res.setHeader('Cache-Control','private, no-cache')
   res.setHeader('Cross-Origin-Resource-Policy','same-origin')
   res.setHeader('X-Content-Type-Options','nosniff')
   res.setHeader('ETag',tag)
   if(req.headers['if-none-match']===tag){res.writeHead(304);return res.end()}
   res.writeHead(200,{'Content-Type':types[extname(name)]||'application/octet-stream','Content-Length':s.size})
   if(req.method==='HEAD')return res.end()
   const inFile=createReadStream(file)
   res.on('close',()=>inFile.destroy())
   inFile.on('error',()=>res.destroy())
   inFile.pipe(res)
 }catch{res.writeHead(404);res.end()}
})
server.on('error',e=>{console.error(e.message);process.exitCode=1})
server.listen(port,'127.0.0.1',()=>console.log('法式 108㎡   http://127.0.0.1:'+port+'/'))
