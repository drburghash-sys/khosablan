import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import worker from '../dist/server/index.js';
const db=new DatabaseSync(':memory:');db.exec(readFileSync('drizzle/0000_rooms.sql','utf8'));
const DB={prepare(sql){return{bind(...params){return{async first(){return db.prepare(sql).get(...params)},async run(){return{meta:{changes:Number(db.prepare(sql).run(...params).changes)}}}}}}}};
http.createServer(async(req,res)=>{
 try{const chunks=[];for await(const c of req)chunks.push(c);let body=Buffer.concat(chunks);let r=await worker.fetch(new Request('http://localhost'+req.url,{method:req.method,headers:req.headers,body:['GET','HEAD'].includes(req.method)?undefined:body}),{DB},{});res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));}
 catch(e){res.writeHead(500);res.end('Preview error');console.error(e);}
}).listen(Number(process.env.PORT||3000),'0.0.0.0',()=>console.log('Game preview ready'));
