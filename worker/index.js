import { CARDS } from './cards.js';
import { PAGE } from './page.js'; // build generates PAGE from index.html
const TTL=12*60*60*1000;
const CODE_CHARS='23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const ROUND_OPTIONS=[3,5,10,15,20], TIME_OPTIONS=[30,45,60,90,120];
const nrm=s=>String(s??'').normalize('NFKC').toLowerCase().replace(/[\u064B-\u065F\u0670\u0640]/g,'').replace(/[أإآٱ]/g,'ا').replace(/ى/g,'ي').replace(/ة/g,'ه').replace(/[^\p{L}\p{N}]/gu,'').trim();
const key=(s,letter)=>{let k=nrm(s),l=nrm(letter);return l!=='ا'&&k.startsWith('ال'+l)?k.slice(2):k;};
const shuffle=a=>{let b=[...a];for(let i=b.length-1;i>0;i--){let j=crypto.getRandomValues(new Uint32Array(1))[0]%(i+1);[b[i],b[j]]=[b[j],b[i]];}return b;};
const cardOf=r=>CARDS.find(c=>c.id===r.deck[r.roundIndex]);
const token=()=>crypto.randomUUID()+crypto.randomUUID();
const code=()=>Array.from(crypto.getRandomValues(new Uint8Array(8)),v=>CODE_CHARS[v%CODE_CHARS.length]).join('');
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}});
class HttpError extends Error{constructor(status,message){super(message);this.status=status;}}
function bad(msg,status=400){throw new HttpError(status,msg);}
function reqName(s){let name=String(s??'').trim().replace(/\s+/g,' ');if(name.length<1||name.length>22||!/[\p{L}\p{N}]/u.test(name))bad('اكتب اسمًا صالحًا من ١ إلى ٢٢ حرفًا.');return name;}
function config(b){let rounds=Number(b.rounds),duration=Number(b.duration);if(!ROUND_OPTIONS.includes(rounds)||!TIME_OPTIONS.includes(duration))bad('إعدادات الجولة غير صالحة.');return{rounds,duration};}
function player(name){return{id:crypto.randomUUID(),token:token(),name,total:0,answers:[],submitted:false};}
function cleanAnswers(a,n){if(!Array.isArray(a)||a.length!==n)bad('عدد الإجابات غير صحيح.');return a.map(x=>{if(typeof x!=='string'||x.length>60)bad('الإجابة طويلة جدًا.');return x.trim();});}
export function classify(card,answersByPlayer){
  return answersByPlayer.map((answers,pi)=>card.questions.map((q,qi)=>{
    const raw=answers[qi]||''; const k=key(raw,card.letter);
    if(!k)return {answer:raw,points:0,status:'empty'};
    const id=q.answers.findIndex(a=>a.some(alias=>key(alias,card.letter)===k));
    if(id<0)return {answer:raw,points:0,status:'invalid'};
    const group=q.answers[id];const count=answersByPlayer.filter(a=>group.some(alias=>key(alias,card.letter)===key(a[qi],card.letter))).length;
    return {answer:raw,points:count>1?0:10,status:count>1?'duplicate':'unique',canonical:group[0]};
  }));
}
function freshRound(r,now){
  let c=cardOf(r);r.phase='playing';r.deadline=now+r.config.duration*1000;
  for(let p of r.players){p.answers=c.questions.map(()=> '');p.submitted=false;}
  r.result=null;r.roundId=crypto.randomUUID();r.startedAt=now;
}
function finalize(r,now){
 if(r.phase!=='playing')return false;
 if(now<r.deadline&&!r.players.every(p=>p.submitted))return false;
 let c=cardOf(r), matrix=classify(c,r.players.map(p=>p.answers)),scores=matrix.map(a=>a.reduce((sum,x)=>sum+x.points,0));
 r.result={cardId:c.id,letter:c.letter,title:c.title,questions:c.questions.map((q,i)=>({prompt:q.prompt,accepted:q.answers.map(a=>a[0]),answers:r.players.map((p,pi)=>({id:p.id,name:p.name,...matrix[pi][i]}))})),scores:r.players.map((p,i)=>({id:p.id,name:p.name,points:scores[i]}))};
 r.players.forEach((p,i)=>{p.total+=scores[i];p.submitted=true;});
 r.history.push({number:r.roundIndex+1,letter:c.letter,title:c.title,scores:r.result.scores});
 r.phase=r.roundIndex+1>=r.config.rounds?'finished':'results';
 r.deadline=null;return true;
}
function view(r,p,now){
 const c=r.phase==='playing'?cardOf(r):null;
 return {code:r.code,phase:r.phase,serverNow:now,round:r.roundIndex+1,roundId:r.roundId,rounds:r.config.rounds,duration:r.config.duration,
   deadline:r.deadline,startedAt:r.startedAt??null,hostId:r.hostId,me:p.id,players:r.players.map(x=>({id:x.id,name:x.name,total:x.total,submitted:x.submitted})),
   card:c?{id:c.id,title:c.title,letter:c.letter,questions:c.questions.map(q=>q.prompt)}:null,
   myAnswers:r.phase==='playing'?[...p.answers]:[],mySubmitted:p.submitted,
   result:r.phase==='results'||r.phase==='finished'?r.result:null,history:r.history};
}
async function readRoom(db,c){return await db.prepare('SELECT revision, body, expires FROM rooms WHERE code = ?').bind(c).first();}
async function mutate(db,c,fn){
 for(let n=0;n<10;n++){
  let row=await readRoom(db,c),now=Date.now();
  if(!row||row.expires<now)bad('الغرفة غير موجودة أو انتهت صلاحيتها.',404);
  let r=JSON.parse(row.body),before=JSON.stringify(r),out=fn(r,now);
  let after=JSON.stringify(r);
  if(after===before)return out;
  let wr=await db.prepare('UPDATE rooms SET revision=revision+1, body=?, expires=? WHERE code=? AND revision=? AND expires>=?').bind(after,now+TTL,c,row.revision,now).run();
  if(wr.meta?.changes===1)return out;
 }
 bad('الغرفة مشغولة قليلًا. حاول مرة أخرى.',409);
}
function authenticate(r,t){let p=r.players.find(p=>p.token===t);if(!p)bad('هذه الجلسة غير صالحة. انضم إلى الغرفة مجددًا.',401);return p;}
function host(r,p){if(r.hostId!==p.id)bad('هذا الزر لصاحب الغرفة فقط.',403);}
async function create(db,b,ctx){
 const name=reqName(b.name),cfg=config(b),p=player(name);
 for(let i=0;i<5;i++){let c=code(),now=Date.now(),r={code:c,phase:'lobby',hostId:p.id,config:cfg,players:[p],deck:[],roundIndex:-1,roundId:null,deadline:null,history:[],result:null};
 let wr=await db.prepare('INSERT OR IGNORE INTO rooms(code,revision,body,expires) VALUES(?,0,?,?)').bind(c,JSON.stringify(r),now+TTL).run();
 if(wr.meta?.changes===1){if(ctx?.waitUntil)ctx.waitUntil(db.prepare('DELETE FROM rooms WHERE expires < ?').bind(now).run().catch(()=>{}));return {token:p.token,state:view(r,p,now)};}}
 bad('تعذر إنشاء الغرفة. حاول مرة أخرى.',503);
}
async function handle(request,env,ctx){
 const u=new URL(request.url);
 if(u.pathname==='/'&&request.method==='GET')return new Response(PAGE,{headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-cache','x-content-type-options':'nosniff','referrer-policy':'same-origin'}});
 if(u.pathname==='/health'&&request.method==='GET')return json({ok:true,cards:CARDS.length});
 if(!u.pathname.startsWith('/api/')||request.method!=='POST')return json({error:'Not found'},404);
 const db=env.DB;if(!db)bad('خدمة المزامنة غير متاحة مؤقتًا.',503);
 let b;try{let raw=await request.text();if(raw.length>12000)bad('الطلب كبير جدًا.',413);b=JSON.parse(raw);if(!b||typeof b!=='object'||Array.isArray(b))bad('طلب غير صالح.');}catch(e){if(e instanceof HttpError)throw e;bad('طلب غير صالح.');}
 const action=u.pathname.slice(5);
 if(action==='create')return json(await create(db,b,ctx));
 const c=String(b.code??'').trim().toUpperCase().replace(/[^A-Z0-9]/g,'');if(!/^[A-Z2-9]{8}$/.test(c))bad('أدخل رمز الغرفة المكوّن من ٨ خانات.');
 if(action==='join'){
  let name=reqName(b.name),p=player(name);
  return json(await mutate(db,c,(r,now)=>{
   if(r.phase!=='lobby')bad('بدأت اللعبة بالفعل. انتظر حتى ينشئ صاحب الغرفة مباراة جديدة.',409);
   if(r.players.length>=12)bad('الغرفة ممتلئة.',409);
   if(r.players.some(x=>nrm(x.name)===nrm(name)))bad('الاسم مستخدم بالفعل داخل الغرفة.');
   r.players.push(p);return {token:p.token,state:view(r,p,now)};
  }));
 }
 return json(await mutate(db,c,(r,now)=>{
  let p=authenticate(r,String(b.token??''));
  finalize(r,now);
  switch(action){
   case 'state':break;
   case 'start':
    host(r,p);
    if(r.phase!=='lobby')break;
    if(r.players.length<2)bad('تحتاج إلى لاعبين على الأقل.');
    r.deck=shuffle(CARDS.map(c=>c.id)).slice(0,r.config.rounds);r.roundIndex=0;r.history=[];freshRound(r,now);break;
   case 'draft':
   case 'submit':
    if(r.phase!=='playing'||r.roundId!==b.roundId||p.submitted)break;
    if(now>=r.deadline){finalize(r,now);break;}
    p.answers=cleanAnswers(b.answers,cardOf(r).questions.length);
    if(action==='submit'){p.submitted=true;finalize(r,now);}break;
   case 'next':
    host(r,p);
    if(r.phase==='results'&&b.roundId===r.roundId){r.roundIndex++;freshRound(r,now);}break;
   case 'again':
    host(r,p);if(r.phase==='finished'){r.phase='lobby';r.deck=[];r.history=[];r.result=null;r.roundIndex=-1;r.roundId=null;r.deadline=null;for(let x of r.players){x.total=0;x.answers=[];x.submitted=false;}}break;
   case 'remove':
    host(r,p);
    if(r.phase!=='lobby')bad('يمكن حذف لاعب قبل بدء المباراة فقط.');
    if(b.id===p.id)bad('لا يمكن حذف صاحب الغرفة.');
    r.players=r.players.filter(x=>x.id!==b.id);break;
   case 'leave':
    if(r.phase!=='lobby')bad('لا يمكن المغادرة من الخادم أثناء المباراة. يمكنك العودة بنفس الجهاز حتى تنتهي.');
    r.players=r.players.filter(x=>x.id!==p.id);
    if(r.hostId===p.id)r.hostId=r.players[0]?.id??null;
    return {left:true};
   default:bad('الأمر غير معروف.',404);
  }
  return {state:view(r,p,now)};
 }));
}
export default {async fetch(request,env,ctx){try{return await handle(request,env,ctx);}catch(e){if(e instanceof HttpError)return json({error:e.message},e.status);console.error(e?.message??'unknown');return json({error:'تعذر الاتصال بخدمة اللعبة. حاول مجددًا.'},500);}}};
