// Standalone browser integration: real HTTP server, auth cookies, Telegram account linking and signed history import.
import assert from 'node:assert/strict';
import { createHash, createHmac, randomUUID, scryptSync } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { createRequire } from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');
const dir=mkdtempSync(join(tmpdir(),'wanger-standalone-ui-'));
const dbPath=join(dir,'game.sqlite');
const botToken='standalone-ui-test-bot-token';
const migrationSecret='0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const telegramUserId='987654321';
const email='standalone-ui@example.test';
const oldPassword='Old-password-123!';
const newPassword='New-password-456!';
const wait=(ms)=>new Promise(resolve=>setTimeout(resolve,ms));
async function freePort(){
  const s=createServer();
  s.listen(0,'127.0.0.1');
  await once(s,'listening');
  const port=s.address().port;
  await new Promise(resolve=>s.close(resolve));
  return port;
}
function passwordHash(password){
  const salt=Buffer.from('0123456789abcdef','hex');
  const hash=scryptSync(password,salt,64,{N:16384,r:8,p:1});
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}
function telegramInitData(){
  const params=new URLSearchParams({
    auth_date:String(Math.floor(Date.now()/1000)),
    query_id:'AAEAAE-standalone-ui-test',
    user:JSON.stringify({id:Number(telegramUserId),first_name:'Standalone',username:'standalone_ui_test',language_code:'en'})
  });
  const check=[...params.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>`${k}=${v}`).join('\n');
  const secret=createHmac('sha256','WebAppData').update(botToken).digest();
  params.set('hash',createHmac('sha256',secret).update(check).digest('hex'));
  return params.toString();
}
const payload={
  version:1,
  telegramUserId,
  exportedAt:Math.floor(Date.now()/1000),
  profile:{lang:'en'},
  stats:[{game:'ttt',played:2,wins:1,losses:1,draws:0,score:7}],
  codeword:[]
};
const envelope={payload,signature:createHmac('sha256',migrationSecret).update(JSON.stringify(payload)).digest('hex')};
const initData=telegramInitData();
let server,db,browser;
try {
  const port=await freePort();
  const origin=`http://127.0.0.1:${port}`;
  server=spawn(process.execPath,['standalone/server.mjs'],{
    cwd:process.cwd(),
    env:{...process.env,NODE_ENV:'test',PORT:String(port),APP_ORIGIN:'',GAME_DB_PATH:dbPath,TELEGRAM_BOT_TOKEN:botToken,MIGRATION_SECRET:migrationSecret},
    stdio:['ignore','pipe','pipe']
  });
  let serverOutput='';
  server.stdout.on('data',x=>serverOutput+=x.toString());
  server.stderr.on('data',x=>serverOutput+=x.toString());
  let ready=false;
  for(let i=0;i<80;i++){
    try { const r=await fetch(origin+'/api/health'); if(r.ok){ready=true;break;} } catch {}
    if(server.exitCode!==null) break;
    await wait(100);
  }
  assert.equal(ready,true,`standalone API failed to start: ${serverOutput}`);

  db=new DatabaseSync(dbPath);
  const userId=randomUUID(), now=Math.floor(Date.now()/1000);
  db.prepare('INSERT INTO users(id,email,name,password_hash,email_verified_at,lang,created_at) VALUES(?,?,?,?,?,?,?)')
    .run(userId,email,'Standalone Tester',passwordHash(oldPassword),now,'en',now);
  const resetToken='standalone-reset-token-123456789';
  db.prepare('INSERT INTO password_resets(token_hash,user_id,expires_at) VALUES(?,?,?)')
    .run(createHash('sha256').update(resetToken).digest('hex'),userId,now+3600);

  browser=await chromium.launch({headless:true,args:['--no-sandbox']});
  const page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:1});
  page.setDefaultTimeout(12000);
  const pageErrors=[];
  page.on('pageerror',e=>pageErrors.push(e.message));
  await page.addInitScript(({initData,telegramUserId,envelope})=>{
    const noop=()=>{};
    const standaloneReset=location.pathname==='/reset'||localStorage.getItem('standalone-ui-reset')==='1';
    window.Telegram={WebApp:{
      initData:standaloneReset?'':initData,
      initDataUnsafe:{user:{id:Number(telegramUserId),first_name:'Standalone',username:'standalone_ui_test',language_code:'en'},query_id:'AAEAAE-standalone-ui-test'},
      platform:'ios',version:'8.0',colorScheme:'dark',themeParams:{},
      ready:noop,expand:noop,onEvent:noop,offEvent:noop,isVersionAtLeast:()=>true,
      setHeaderColor:noop,setBackgroundColor:noop,setBottomBarColor:noop,
      enableVerticalSwipes:noop,disableVerticalSwipes:noop,
      BackButton:{onClick:noop,offClick:noop,show:noop,hide:noop},
      HapticFeedback:{impactOccurred:noop,selectionChanged:noop,notificationOccurred:noop},
      Serverless:{call(name,input,callback){ if(name==='exportMyData') callback(null,envelope); else callback(null,{ok:true}); }}
    }};
  },{initData,telegramUserId,envelope});

  await page.goto(origin+'/?standalone=1');
  await page.waitForSelector('.auth-card');
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(oldPassword);
  await page.locator('.auth-submit').click();
  await page.waitForSelector('.game-card');
  assert.ok(await page.locator('.game-card').count()>0,'standalone login should load the game library');

  await page.locator('.tabbar button').nth(3).click();
  await page.getByText('Link Telegram account',{exact:true}).click();
  for(let i=0;i<40&&!db.prepare("SELECT 1 FROM external_identities WHERE provider='telegram' AND provider_subject=? AND user_id=?").get(telegramUserId,userId);i++) await wait(100);
  const linked=db.prepare("SELECT user_id FROM external_identities WHERE provider='telegram' AND provider_subject=?").get(telegramUserId);
  assert.equal(linked?.user_id,userId,'signed Telegram identity must link to the authenticated standalone account');

  await page.getByText('Import Telegram history',{exact:true}).click();
  for(let i=0;i<40&&!db.prepare('SELECT 1 FROM migration_imports WHERE telegram_user_id=?').get(telegramUserId);i++) await wait(100);
  const imported=db.prepare("SELECT played,wins,losses,score FROM stats WHERE user_id=? AND game='ttt'").get(userId);
  assert.equal(imported?.played,2,'Telegram history should import played count');
  assert.equal(imported?.wins,1,'Telegram history should import wins');
  assert.equal(imported?.losses,1,'Telegram history should import losses');
  assert.equal(imported?.score,7,'Telegram history should import score');

  await page.getByText('Import Telegram history',{exact:true}).click();
  await wait(250);
  const importedAgain=db.prepare("SELECT played,wins,losses,score FROM stats WHERE user_id=? AND game='ttt'").get(userId);
  assert.equal(importedAgain?.played,2,'replaying the same signed export must not double-count stats');
  assert.equal(db.prepare('SELECT count(*) AS n FROM migration_imports WHERE telegram_user_id=?').get(telegramUserId).n,1);

  await page.getByText('↪ Sign out',{exact:true}).click();
  await page.waitForSelector('.auth-card');
  await page.evaluate(()=>localStorage.setItem('standalone-ui-reset','1'));
  await page.goto(origin+`/reset?token=${encodeURIComponent(resetToken)}`);
  await page.waitForSelector('.auth-card');
  await page.locator('input[type="password"]').fill(newPassword);
  await page.locator('.auth-submit').click();
  await page.waitForFunction(()=>document.querySelector('.auth-message')?.textContent?.length>0);
  await wait(1100);
  await page.waitForSelector('.auth-card');
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(newPassword);
  await page.locator('.auth-submit').click();
  await page.waitForSelector('.game-card');
  assert.deepEqual(pageErrors,[],'standalone auth/link/import UI should not throw browser errors');
  console.log('Standalone Chromium login, Telegram linking, signed import, replay protection, sign-out and password reset passed.');
} finally {
  if(browser) await browser.close().catch(()=>{});
  if(db) db.close();
  if(server && server.exitCode===null){
    server.kill('SIGTERM');
    await Promise.race([once(server,'exit'),wait(3000)]);
    if(server.exitCode===null) server.kill('SIGKILL');
  }
  rmSync(dir,{recursive:true,force:true});
}
