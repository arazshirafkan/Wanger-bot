import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';

const dir=mkdtempSync(join(tmpdir(),'wanger-api-smoke-'));
const port=18000+Math.floor(Math.random()*10000);
const child=spawn(process.execPath,['standalone/server.mjs'],{env:{...process.env,NODE_ENV:'test',PORT:String(port),GAME_DB_PATH:join(dir,'smoke.sqlite'),APP_ORIGIN:''},stdio:['ignore','pipe','pipe']});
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
  const guard = spawn(process.execPath,['standalone/server.mjs'],{env:{...process.env,NODE_ENV:'production',PORT:String(port+1),GAME_DB_PATH:join(dir,'production-guard.sqlite'),APP_ORIGIN:''},stdio:['ignore','pipe','pipe']});
  const guardExit = await once(guard,'exit');
  assert.notEqual(guardExit[0],0,'production server must refuse to start without APP_ORIGIN');
  console.log('Production origin configuration guard passed.');
} finally {
  child.kill('SIGTERM');
  await Promise.race([once(child,'exit'),new Promise(resolve=>setTimeout(resolve,1500))]);
  rmSync(dir,{recursive:true,force:true});
}
