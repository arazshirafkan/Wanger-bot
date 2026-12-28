import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir=mkdtempSync(join(tmpdir(),'wanger-standalone-'));
process.env.GAME_DB_PATH=join(dir,'test.sqlite');
const {database}=await import('./lib/db.js');
const {ensureRoom,mutate,joinChange,moveChange,view,RoomError}=await import('./lib/rooms.js');
const {codeword,fusionGame}=await import('./lib/solo.js');
const {userStats}=await import('./lib/store.js');
const now=()=>Math.floor(Date.now()/1000);
const a={id:'user-a',first_name:'Araz',lang:'en'};
const b={id:'user-b',first_name:'Player B',lang:'en'};
database.prepare('INSERT INTO users(id,email,name,password_hash,created_at,email_verified_at) VALUES(?,?,?,?,?,?)').run(a.id,'a@example.test',a.first_name,'test',now(),now());
database.prepare('INSERT INTO users(id,email,name,password_hash,created_at,email_verified_at) VALUES(?,?,?,?,?,?)').run(b.id,'b@example.test',b.first_name,'test',now(),now());
try {
  const roomId='AbCdEf123456';
  await ensureRoom({id:roomId,game:'ttt',creator:a.id,lang:'en'});
  await mutate(roomId,joinChange(a,null,Math.random,now()));
  let result=await mutate(roomId,joinChange(b,null,Math.random,now()));
  assert.equal(result.room.status,'playing','two independent web identities start a room');
  let state=view(result.room,a.id,now());
  assert.equal(state.you,0);
  result=await mutate(roomId,moveChange(a.id,{type:'mark',cell:0},state.ver,Math.random,now(),{}));
  state=view(result.room,b.id,now());
  result=await mutate(roomId,moveChange(b.id,{type:'mark',cell:1},state.ver,Math.random,now(),{}));
  assert.equal(result.room.state.b.slice(0,2),'XO');
  await assert.rejects(()=>mutate(roomId,moveChange(a.id,{type:'mark',cell:2},state.ver,Math.random,now(),{})),e=>e instanceof RoomError&&e.code==='STALE');
  const cw=await codeword({action:'state',mode:'daily',lang:'en'},{user:{user_id:a.id,lang:'en'},now:now(),chat:null});
  assert.equal(cw.guesses.length,0);
  assert.equal(cw.answer,null,'daily answer is not leaked before game end');
  const run=await fusionGame({action:'start'},{user:{user_id:a.id,lang:'en'},now:now(),chat:null});
  assert.ok(Number.isInteger(run.run)&&Number.isInteger(run.seed));
  assert.equal((await userStats(a.id)).length,0);
  console.log('Standalone API domain checks passed: identity, multiplayer room, move validation, stale-write rejection, Codeword secrecy, Fusion seed issuance.');
} finally {
  database.close();
  rmSync(dir,{recursive:true,force:true});
}
