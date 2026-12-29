import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const dir=mkdtempSync(join(tmpdir(),'wanger-api-smoke-'));
const port=18000+Math.floor(Math.random()*10000);
const child=spawn(process.execPath,['standalone/server.mjs'],{env:{...process.env,NODE_ENV:'test',PORT:String(port),GAME_DB_PATH:join(dir,'smoke.sqlite'),APP_ORIGIN:'',TRUST_PROXY:'false',TELEGRAM_BOT_TOKEN:'test-token-for-unit-tests-only',MIGRATION_SECRET:'0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'},stdio:['ignore','pipe','pipe']});
let logs='';
child.stdout.on('data',d=>{logs+=d.toString()});
child.stderr.on('data',d=>{logs+=d.toString()});
try {
  let response;
  for(let i=0;i<60;i+=1) {
    if(child.exitCode!==null) throw new Error('Standalone server exited: '+logs);
    try { response=await fetch('http://127.0.0.1:'+port+'/api/health'); if(response.ok)break; } catch {}
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  assert.ok(response?.ok,'standalone API health endpoint must become ready');
  const data=await response.json();
  assert.equal(data.service,'wanger-game-api');
  assert.equal(data.ok,true);
  console.log('Standalone HTTP smoke test passed.');
  const guard = spawn(process.execPath,['standalone/server.mjs'],{env:{...process.env,NODE_ENV:'production',PORT:String(port+1),GAME_DB_PATH:join(dir,'production-guard.sqlite'),APP_ORIGIN:''},stdio:['ignore','pipe','pipe']});
  const guardExit = await once(guard,'exit');
  assert.notEqual(guardExit[0],0,'production server must refuse to start without APP_ORIGIN');
  console.log('Production origin configuration guard passed.');

  const db = new DatabaseSync(join(dir,'smoke.sqlite'));
  const userA = randomUUID(), userB = randomUUID();
  const tokenA = randomBytes(32).toString('base64url'), tokenB = randomBytes(32).toString('base64url');
  const resetToken = randomBytes(32).toString('base64url'), verifyToken = randomBytes(32).toString('base64url');
  const hash = (value) => createHash('sha256').update(value).digest('hex');
  const timestamp = Math.floor(Date.now()/1000);
  for (const [id,email,token] of [[userA,'a@example.test',tokenA],[userB,'b@example.test',tokenB]]) {
    db.prepare('INSERT INTO users(id,email,name,password_hash,email_verified_at,created_at) VALUES(?,?,?,?,?,?)').run(id,email,'Player','test-hash',timestamp,timestamp);
    db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(hash(token),id,timestamp+3600);
  }
  db.prepare('INSERT INTO password_resets(token_hash,user_id,expires_at) VALUES(?,?,?)').run(hash(resetToken),userA,timestamp+3600);
  db.prepare('INSERT INTO email_verifications(token_hash,user_id,expires_at) VALUES(?,?,?)').run(hash(verifyToken),userB,timestamp+3600);
  const roomId = 'SmokeRoom001';
  const seats = JSON.stringify([{id:userA,name:'Player A',here:true,at:timestamp},null]);
  db.prepare("INSERT INTO rooms(id,game,status,creator,seats,opts,meta,ver,lang,created_at,updated_at) VALUES(?,?, 'waiting', ?, ?, '{}','{}',0,'en',?,?)").run(roomId,'ttt',userA,seats,timestamp,timestamp);
  db.close();
  const missingOrigin = await fetch('http://127.0.0.1:'+port+'/api/getState',{method:'POST',headers:{'content-type':'application/json','cookie':'wanger_session='+encodeURIComponent(tokenA)},body:JSON.stringify({room:roomId,since:0})});
  assert.equal(missingOrigin.status,403,'cookie-authenticated mutations require an Origin header');
  const unauthorized = await fetch('http://127.0.0.1:'+port+'/api/getState',{method:'POST',headers:{'content-type':'application/json','origin':'http://127.0.0.1:'+port,'cookie':'wanger_session='+encodeURIComponent(tokenB)},body:JSON.stringify({room:roomId,since:0})});
  assert.equal(unauthorized.status,404,'a signed-in non-player must not read a private room');
  const authorized = await fetch('http://127.0.0.1:'+port+'/api/getState',{method:'POST',headers:{'content-type':'application/json','origin':'http://127.0.0.1:'+port,'cookie':'wanger_session='+encodeURIComponent(tokenA)},body:JSON.stringify({room:roomId,since:0})});
  assert.equal(authorized.status,200,'a seated player can read the room');
  const origin='http://127.0.0.1:'+port;
  const botToken='test-token-for-unit-tests-only';
  function signedInitData(telegramUser) {
    const params=new URLSearchParams({auth_date:String(timestamp),query_id:'test-query',user:JSON.stringify(telegramUser)});
    const check=[...params.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([key,value])=>key+'='+value).join('\n');
    const secret=createHmac('sha256','WebAppData').update(botToken).digest();
    params.set('hash',createHmac('sha256',secret).update(check).digest('hex'));
    return params.toString();
  }
  const telegramUser={id:987654321,first_name:'Telegram Player',username:'telegram_player'};
  const validInitData=signedInitData(telegramUser);
  const tampered=new URLSearchParams(validInitData);tampered.set('user',JSON.stringify({...telegramUser,id:987654322}));
  const badLink=await fetch(origin+'/api/auth/link-telegram',{method:'POST',headers:{'content-type':'application/json','origin':origin,'cookie':'wanger_session='+encodeURIComponent(tokenB)},body:JSON.stringify({initData:tampered.toString()})});
  assert.equal(badLink.status,401,'tampered Telegram init data is rejected');
  const linked=await fetch(origin+'/api/auth/link-telegram',{method:'POST',headers:{'content-type':'application/json','origin':origin,'cookie':'wanger_session='+encodeURIComponent(tokenB)},body:JSON.stringify({initData:validInitData})});
  assert.equal(linked.status,200,'a valid Telegram proof links to the signed-in standalone account');
  const linkReplay=await fetch(origin+'/api/auth/link-telegram',{method:'POST',headers:{'content-type':'application/json','origin':origin,'cookie':'wanger_session='+encodeURIComponent(tokenB)},body:JSON.stringify({initData:validInitData})});
  assert.equal(linkReplay.status,200,'repeating the same identity link is idempotent');
  const collision=await fetch(origin+'/api/auth/link-telegram',{method:'POST',headers:{'content-type':'application/json','origin':origin,'cookie':'wanger_session='+encodeURIComponent(tokenA)},body:JSON.stringify({initData:validInitData})});
  assert.equal(collision.status,409,'one Telegram identity cannot be claimed by two standalone accounts');
  const secondTelegram=signedInitData({id:987654322,first_name:'Another Telegram'});
  const accountCollision=await fetch(origin+'/api/auth/link-telegram',{method:'POST',headers:{'content-type':'application/json','origin':origin,'cookie':'wanger_session='+encodeURIComponent(tokenB)},body:JSON.stringify({initData:secondTelegram})});
  assert.equal(accountCollision.status,409,'one standalone account cannot link multiple Telegram identities');
  const migrationPayload={version:1,telegramUserId:String(telegramUser.id),exportedAt:timestamp,profile:{lang:'en'},stats:[{game:'ttt',played:4,wins:3,losses:1,draws:0,score:9}],codeword:[]};
  const migrationSignature=createHmac('sha256','0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef').update(JSON.stringify(migrationPayload)).digest('hex');
  const imported=await fetch(origin+'/api/auth/import-telegram',{method:'POST',headers:{'content-type':'application/json','origin':origin,'cookie':'wanger_session='+encodeURIComponent(tokenB)},body:JSON.stringify({payload:migrationPayload,signature:migrationSignature})});
  assert.equal(imported.status,200,'a signed export for the linked Telegram identity imports');
  const importResult=await imported.json();
  assert.equal(importResult.imported.stats,1);
  const replayImport=await fetch(origin+'/api/auth/import-telegram',{method:'POST',headers:{'content-type':'application/json','origin':origin,'cookie':'wanger_session='+encodeURIComponent(tokenB)},body:JSON.stringify({payload:migrationPayload,signature:migrationSignature})});
  assert.equal(replayImport.status,200,'replaying the same import is idempotent');
  assert.equal((await replayImport.json()).alreadyImported,true);
  const verifyDb = new DatabaseSync(join(dir,'smoke.sqlite'));
  const importedStats=verifyDb.prepare("SELECT played,wins,score FROM stats WHERE user_id=? AND game='ttt'").get(userB);
  verifyDb.close();
  assert.equal(importedStats.played,4,'imported played count is committed');
  assert.equal(importedStats.wins,3,'imported win count is committed');
  assert.equal(importedStats.score,9,'imported score is committed');
  const tamperedPayload={...migrationPayload,stats:[{game:'ttt',played:400,wins:400,losses:0,draws:0,score:999}]};
  const tamperedImport=await fetch(origin+'/api/auth/import-telegram',{method:'POST',headers:{'content-type':'application/json','origin':origin,'cookie':'wanger_session='+encodeURIComponent(tokenB)},body:JSON.stringify({payload:tamperedPayload,signature:migrationSignature})});
  assert.equal(tamperedImport.status,401,'tampered migration data is rejected');
  const resetBody={token:resetToken,password:'a-new-test-password-long-enough'};
  const resetResponse=await fetch(origin+'/api/auth/reset-password',{method:'POST',headers:{'content-type':'application/json','origin':origin},body:JSON.stringify(resetBody)});
  assert.equal(resetResponse.status,200,'a valid password reset token is accepted once');
  const replayReset=await fetch(origin+'/api/auth/reset-password',{method:'POST',headers:{'content-type':'application/json','origin':origin},body:JSON.stringify(resetBody)});
  assert.equal(replayReset.status,400,'a password reset token cannot be replayed');
  const revokedSession=await fetch(origin+'/api/auth/me',{headers:{'cookie':'wanger_session='+encodeURIComponent(tokenA)}});
  assert.equal(revokedSession.status,401,'password reset revokes existing sessions');
  const verifyResponse=await fetch(origin+'/api/auth/verify',{method:'POST',headers:{'content-type':'application/json','origin':origin,'x-forwarded-proto':'https'},body:JSON.stringify({token:verifyToken})});
  assert.equal(verifyResponse.status,200,'a valid verification token is accepted once');
  assert.ok(!(verifyResponse.headers.get('set-cookie')||'').includes('; Secure'),'an untrusted forwarded-proto header must not mark cookies Secure');
  const replayVerify=await fetch(origin+'/api/auth/verify',{method:'POST',headers:{'content-type':'application/json','origin':origin},body:JSON.stringify({token:verifyToken})});
  assert.equal(replayVerify.status,400,'an email verification token cannot be replayed');
  console.log('Auth token replay and session revocation checks passed.');
} finally {
  child.kill('SIGTERM');
  await Promise.race([once(child,'exit'),new Promise(resolve=>setTimeout(resolve,1500))]);
  rmSync(dir,{recursive:true,force:true});
}
