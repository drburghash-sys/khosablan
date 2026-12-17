import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import {CARDS} from '../worker/cards.js';
import app,{classify} from '../dist/server/index.js';
const normalize=s=>s.normalize('NFKC').replace(/[\u064B-\u065F\u0670\u0640]/g,'').replace(/[أإآٱ]/g,'ا').replace(/ى/g,'ي').replace(/ة/g,'ه').replace(/[^\p{L}\p{N}]/gu,'');
const key=(s,l)=>{let a=normalize(s);return l!=='ا'&&a.startsWith('ال'+l)?a.slice(2):a;};
assert.equal(CARDS.length,20);assert.equal(CARDS.flatMap(c=>c.questions).length,100);
assert.equal(new Set(CARDS.map(c=>c.id)).size,20);
for(const c of CARDS)for(const q of c.questions){
 assert.ok(q.answers.length>=1&&q.answers.length<=5,'Answer bank must have 1–5 choices: '+q.prompt);
 let seen=new Map();q.answers.forEach((g,i)=>g.forEach(a=>{let k=key(a,c.letter);assert.ok(k.startsWith(c.letter),c.id+' '+a+' not in letter '+c.letter);assert.ok(!seen.has(k)||seen.get(k)===i,'Alias collision '+a);seen.set(k,i);}));
}
// Alias-based duplicate cancellation and blank/invalid.
const card={letter:'م',questions:[{prompt:'مدينة',answers:[['مكة','مكة المكرمة'],['المدينة','المدينة المنورة'],['المجمعة']]}]};
assert.deepEqual(classify(card,[['مكة'],['مكة المكرمة'],['المدينة'],['موز'],['']]).map(x=>x[0].points),[0,0,10,0,0]);
assert.deepEqual(classify(card,[['مكة'],['مكة المكرمة'],['مكة']]).map(x=>x[0].status),['duplicate','duplicate','duplicate']);
const db=new DatabaseSync(':memory:');db.exec(readFileSync('drizzle/0000_rooms.sql','utf8'));
const DB={prepare(sql){return{bind(...params){return{async first(){return db.prepare(sql).get(...params)},async run(){let res=db.prepare(sql).run(...params);return{meta:{changes:Number(res.changes)}}}}}}}};
async function call(action,b={},expected=200){let res=await app.fetch(new Request('https://game.example/api/'+action,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)}),{DB},{});let j=await res.json();assert.equal(res.status,expected,action+': '+JSON.stringify(j));return j;}
const h=await call('create',{name:'أبو ريان',rounds:3,duration:30});
const a=await call('join',{name:'جنى',code:h.state.code});const b=await call('join',{name:'جمانة',code:h.state.code});
const H={code:h.state.code,token:h.token},A={code:h.state.code,token:a.token},B={code:h.state.code,token:b.token};
await call('start',A,403);await call('state',{code:H.code,token:'fake'},401);
let s=(await call('start',H)).state;assert.equal(s.players.length,3);assert.equal(s.phase,'playing');
assert.equal(s.card.questions.length,5);assert.equal(s.card.answers,undefined);assert.ok(!JSON.stringify(s).includes(a.token));
await call('join',{code:H.code,name:'لاعب متأخر'},409);
const c=CARDS.find(x=>x.id===s.card.id);const answers=c.questions.map(q=>q.answers[0][0]),alt=c.questions.map(q=>q.answers[0].at(-1)),unique=c.questions.map(q=>q.answers[1]?.[0]??'');
await call('draft',{...H,roundId:s.roundId,answers});
let other=(await call('state',A)).state;assert.deepEqual(other.myAnswers,['','','','','']);assert.equal(other.result,null);
await Promise.all([call('submit',{...H,roundId:s.roundId,answers}),call('submit',{...A,roundId:s.roundId,answers:alt}),call('submit',{...B,roundId:s.roundId,answers:unique})]);
let r=(await call('state',H)).state;assert.equal(r.phase,'results');
assert.deepEqual(r.players.map(p=>p.total),[0,0,unique.filter(Boolean).length*10]);assert.ok(r.result.questions[0].answers[0].status==='duplicate');
let after=(await call('next',{...H,roundId:r.roundId})).state;assert.equal(after.round,2);assert.notEqual(after.card.id,s.card.id);
await call('draft',{...A,roundId:after.roundId,answers:Array(5).fill('شيء')});
assert.deepEqual((await call('state',A)).state.myAnswers,Array(5).fill('شيء'));
assert.equal((await call('state',H)).state.myAnswers[0],'');
// Simulate deadline passing and verify the server, not the clients, finalizes.
let row=db.prepare('SELECT body FROM rooms WHERE code=?').get(H.code);let room=JSON.parse(row.body);room.deadline=Date.now()-1;db.prepare('UPDATE rooms SET body=? WHERE code=?').run(JSON.stringify(room),H.code);
let rr=(await call('state',A)).state;assert.equal(rr.phase,'results');assert.equal(rr.result.questions[0].answers[1].answer,'شيء');
let third=(await call('next',{...H,roundId:rr.roundId})).state;assert.equal(third.round,3);assert.ok(![s.card.id,after.card.id].includes(third.card.id));
let empty=Array(5).fill('');await Promise.all([call('submit',{...H,roundId:third.roundId,answers:empty}),call('submit',{...A,roundId:third.roundId,answers:empty}),call('submit',{...B,roundId:third.roundId,answers:empty})]);
let finished=(await call('state',H)).state;assert.equal(finished.phase,'finished');assert.equal(finished.history.length,3);
assert.equal((await call('again',H)).state.phase,'lobby');
assert.equal((await call('leave',A)).left,true);
assert.equal((await call('state',H)).state.players.length,2);
console.log('PASS: 20 cards / 100 original questions; bounded answers, aliases; room creation/join with separate tokens, hidden drafts, simultaneous submissions, duplicates cancel all, countdown, recovery, host authorization, 3 rounds, rematch and exit.');
