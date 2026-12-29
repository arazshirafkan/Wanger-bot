import http from 'node:http';
import { randomBytes, randomUUID, scryptSync, timingSafeEqual, createHash, createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { extname, resolve, normalize, sep, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { database } from './lib/db.js';
import { GAMES, ROOM_GAMES } from './lib/config.js';
import { ensureRoom, mutate, newRoomId, joinChange, moveChange, tickChange, actionChange, view, RoomError, validRoomId, loadRoom, seatOf } from './lib/rooms.js';
import { userStats, leaderboard } from './lib/store.js';
import { codeword, fusionGame } from './lib/solo.js';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)));
const DIST = resolve(ROOT, '../dist');
const PORT = Number(process.env.PORT || 8787);
const APP_ORIGIN = process.env.APP_ORIGIN || '';
if (process.env.NODE_ENV === 'production') {
  let origin;
  try { origin = new URL(APP_ORIGIN); } catch { throw new Error('APP_ORIGIN must be set to the public HTTPS origin (without a trailing slash).'); }
  if (origin.protocol !== 'https:' || origin.origin !== APP_ORIGIN) throw new Error('APP_ORIGIN must be a canonical HTTPS origin without a trailing slash.');
  if (!process.env.GAME_DB_PATH || !isAbsolute(process.env.GAME_DB_PATH)) throw new Error('GAME_DB_PATH must be an absolute path on a persistent single-instance volume.');
  if (!process.env.RESEND_API_KEY || !process.env.MAIL_FROM || !/^[^\\s<>]+@[^\\s<>]+\\.[^\\s<>]+$/.test(process.env.MAIL_FROM.replace(/^.*<([^>]+)>.*$/, '$1'))) throw new Error('RESEND_API_KEY and a valid MAIL_FROM address are required for verified account email.');
  if (!!process.env.TELEGRAM_BOT_TOKEN !== !!process.env.MIGRATION_SECRET) throw new Error('TELEGRAM_BOT_TOKEN and MIGRATION_SECRET must be configured together for Telegram linking and history import.');
}
const SESSION_TTL = 60 * 60 * 24 * 30;
const VERIFY_TTL = 60 * 60;
const now = () => Math.floor(Date.now() / 1000);
const sha = (v) => createHash('sha256').update(v).digest('hex');
const cookieName = 'wanger_session';
const mime = { '.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.woff2':'font/woff2' };

class HttpError extends Error { constructor(status, code, message=code) { super(message); this.status=status; this.code=code; } }
const securityHeaders = {'x-content-type-options':'nosniff','referrer-policy':'strict-origin-when-cross-origin','permissions-policy':'camera=(), microphone=(), geolocation=()','content-security-policy':"default-src 'self'; script-src 'self' https://telegram.org; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'"};
const json = (res, status, body, headers={}) => { res.writeHead(status, {'content-type':'application/json; charset=utf-8','cache-control':'no-store',...securityHeaders,...headers}); res.end(JSON.stringify(body)); };
function cookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const item = part.trim();
    if (!item) continue;
    const i = item.indexOf('=');
    if (i < 1) continue;
    try { out[item.slice(0, i)] = decodeURIComponent(item.slice(i + 1)); } catch { /* ignore malformed cookie values */ }
  }
  return out;
}
function sessionCookie(token, secure) { return `${cookieName}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL}${secure?'; Secure':''}`; }
function clearCookie(secure) { return `${cookieName}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure?'; Secure':''}`; }
function body(req) { return new Promise((resolve,reject)=>{let raw='',size=0;req.on('data',chunk=>{size+=chunk.length;if(size>65536){reject(new HttpError(413,'BODY_TOO_LARGE'));req.destroy();return}raw+=chunk.toString('utf8')});req.on('end',()=>{try{resolve(raw?JSON.parse(raw):{})}catch{reject(new HttpError(400,'BAD_JSON'))}});req.on('error',reject)}); }
function passwordHash(password) { const salt=randomBytes(16); const hash=scryptSync(password,salt,64,{N:16384,r:8,p:1}); return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`; }
function verifyPassword(password, encoded) { const [scheme,salt,hash]=String(encoded).split('$'); if(scheme!=='scrypt'||!salt||!hash)return false; const actual=scryptSync(password,Buffer.from(salt,'hex'),64,{N:16384,r:8,p:1}); const expected=Buffer.from(hash,'hex'); return actual.length===expected.length&&timingSafeEqual(actual,expected); }
function newSession(userId) { const token=randomBytes(32).toString('base64url'); database.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(sha(token),userId,now()+SESSION_TTL); return token; }
function currentUser(req) { const token=cookies(req)[cookieName]; if(!token) throw new HttpError(401,'AUTH_REQUIRED'); const row=database.prepare('SELECT u.id,u.email,u.name,u.lang,u.email_verified_at,s.expires_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.revoked_at IS NULL').get(sha(token)); if(!row||row.expires_at<now()) throw new HttpError(401,'AUTH_REQUIRED'); if(!row.email_verified_at) throw new HttpError(403,'EMAIL_NOT_VERIFIED'); return row; }
function publicUser(u) { return {id:u.id,name:u.name,lang:u.lang,owner:false,email:u.email}; }
function verifyTelegramInitData(raw) {
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  if (!botToken) throw new HttpError(503,'TELEGRAM_LINK_NOT_CONFIGURED');
  if (typeof raw !== 'string' || raw.length < 20 || raw.length > 8192) throw new HttpError(400,'INVALID_TELEGRAM_PROOF');
  const params = new URLSearchParams(raw);
  const values = [...params.entries()];
  if (values.length !== new Set(values.map(([key]) => key)).size) throw new HttpError(400,'INVALID_TELEGRAM_PROOF');
  const hash = params.get('hash') || '';
  if (!/^[a-f0-9]{64}$/i.test(hash)) throw new HttpError(401,'INVALID_TELEGRAM_PROOF');
  const authDate = Number(params.get('auth_date'));
  if (!Number.isSafeInteger(authDate) || authDate > now() + 30 || now() - authDate > 900) throw new HttpError(401,'EXPIRED_TELEGRAM_PROOF');
  const check = values.filter(([key]) => key !== 'hash').sort(([a],[b]) => a.localeCompare(b)).map(([key,value]) => key+'='+value).join('\n');
  const secret = createHmac('sha256','WebAppData').update(botToken).digest();
  const expected = createHmac('sha256',secret).update(check).digest();
  const supplied = Buffer.from(hash,'hex');
  if (expected.length !== supplied.length || !timingSafeEqual(expected,supplied)) throw new HttpError(401,'INVALID_TELEGRAM_PROOF');
  let user;
  try { user = JSON.parse(params.get('user') || 'null'); } catch { throw new HttpError(401,'INVALID_TELEGRAM_PROOF'); }
  if (!user || !Number.isSafeInteger(user.id) || user.id <= 0) throw new HttpError(401,'INVALID_TELEGRAM_PROOF');
  return user;
}
async function sendVerification(email, name, token) {
  if(!process.env.RESEND_API_KEY||!process.env.MAIL_FROM) throw new HttpError(503,'EMAIL_DELIVERY_NOT_CONFIGURED','Email verification is not configured on this server.');
  const url=new URL('/verify',APP_ORIGIN||'http://localhost:'+PORT); url.searchParams.set('token',token);
  const safeName=String(name).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\"/g,'&quot;');
  const response=await fetch('https://api.resend.com/emails',{method:'POST',headers:{authorization:'Bearer '+process.env.RESEND_API_KEY,'content-type':'application/json'},body:JSON.stringify({from:process.env.MAIL_FROM,to:[email],subject:'Verify your Wanger Game account',html:`<p>Hello ${safeName}</p><p><a href="${url}">Verify your email address</a>. This link expires in one hour.</p>`})});
  if(!response.ok) throw new HttpError(502,'EMAIL_DELIVERY_FAILED','Could not send verification email.');
}
async function sendPasswordReset(email,name,token) {
  if(!process.env.RESEND_API_KEY||!process.env.MAIL_FROM) throw new HttpError(503,'EMAIL_DELIVERY_NOT_CONFIGURED','Email delivery is not configured on this server.');
  const url=new URL('/reset',APP_ORIGIN||'http://localhost:'+PORT); url.searchParams.set('token',token);
  const safeName=String(name).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\"/g,'&quot;');
  const response=await fetch('https://api.resend.com/emails',{method:'POST',headers:{authorization:'Bearer '+process.env.RESEND_API_KEY,'content-type':'application/json'},body:JSON.stringify({from:process.env.MAIL_FROM,to:[email],subject:'Reset your Wanger Game password',html:`<p>Hello ${safeName}</p><p><a href="${url}">Reset your password</a>. This link expires in one hour.</p>`})});
  if(!response.ok) throw new HttpError(502,'EMAIL_DELIVERY_FAILED','Could not send password reset email.');
}
function rateLimit(req, bucket, limit, windowSec=60) {
  // Trust forwarded IPs only when the configured reverse proxy overwrites this header.
  const forwarded = process.env.TRUST_PROXY === 'true' ? String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() : '';
  const ip=String(forwarded || req.socket.remoteAddress || 'unknown').slice(0,80);
  const key=sha(ip+':'+bucket); const t=now();
  const row=database.prepare('SELECT window_start,hits FROM rate_limits WHERE key=?').get(key);
  if(!row||row.window_start+windowSec<=t) database.prepare('INSERT INTO rate_limits(key,window_start,hits) VALUES(?,?,1) ON CONFLICT(key) DO UPDATE SET window_start=excluded.window_start,hits=1').run(key,t);
  else if(row.hits>=limit) throw new HttpError(429,'RATE_LIMITED','Too many requests. Please wait and try again.');
  else database.prepare('UPDATE rate_limits SET hits=hits+1 WHERE key=?').run(key);
}
function checkOrigin(req) {
  const origin = req.headers.origin;
  const isMutation = !['GET','HEAD','OPTIONS'].includes(req.method || 'GET');
  if (isMutation && !origin) throw new HttpError(403,'ORIGIN_REQUIRED');
  if (origin && APP_ORIGIN && origin !== APP_ORIGIN) throw new HttpError(403,'ORIGIN_NOT_ALLOWED');
  if (origin && !APP_ORIGIN && !['http://localhost:'+PORT,'http://127.0.0.1:'+PORT,'http://localhost:5173'].includes(origin)) throw new HttpError(403,'ORIGIN_NOT_ALLOWED');
  const fetchSite = req.headers['sec-fetch-site'];
  if (isMutation && fetchSite && !['same-origin','none'].includes(fetchSite)) throw new HttpError(403,'CROSS_SITE_REQUEST');
}
async function route(req,res) {
  const url=new URL(req.url,'http://localhost'); const path=url.pathname;
  const secure=!!req.socket.encrypted||(process.env.TRUST_PROXY==='true'&&String(req.headers['x-forwarded-proto']||'').split(',')[0].trim()==='https');
  if(path.startsWith('/api/')) {
    checkOrigin(req);
    if(req.method==='GET'&&path==='/api/health') {
      database.prepare('SELECT 1 AS ok').get();
      return json(res,200,{ok:true,ready:true,service:'wanger-game-api',time:now()});
    }
    const input=['POST','PUT','PATCH'].includes(req.method)?await body(req):{};
    if(path==='/api/auth/register'&&req.method==='POST') {
      rateLimit(req,'register',5,3600);
      const email=String(input.email||'').trim().toLowerCase(), name=String(input.name||'').trim().slice(0,32), password=String(input.password||'');
      if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!name||password.length<12||password.length>200) throw new HttpError(400,'INVALID_REGISTRATION','Use a valid email, a display name and a password of at least 12 characters.');
      if(database.prepare('SELECT 1 FROM users WHERE email=?').get(email)) throw new HttpError(409,'EMAIL_IN_USE');
      const id=randomUUID(); database.prepare('INSERT INTO users(id,email,name,password_hash,created_at) VALUES(?,?,?,?,?)').run(id,email,name,passwordHash(password),now());
      const token=randomBytes(32).toString('base64url'); database.prepare('INSERT INTO email_verifications(token_hash,user_id,expires_at) VALUES(?,?,?)').run(sha(token),id,now()+VERIFY_TTL);
      try { await sendVerification(email,name,token); } catch(e) { database.prepare('DELETE FROM users WHERE id=?').run(id); throw e; }
      return json(res,202,{ok:true,message:'Check your email to verify your account.'});
    }
    if(path==='/api/auth/forgot-password'&&req.method==='POST') {
      rateLimit(req,'forgot-password',4,3600);
      const email=String(input.email||'').trim().toLowerCase();
      const user=database.prepare('SELECT id,email,name FROM users WHERE email=?').get(email);
      if(user) {
        const token=randomBytes(32).toString('base64url');
        database.prepare('INSERT INTO password_resets(token_hash,user_id,expires_at) VALUES(?,?,?)').run(sha(token),user.id,now()+VERIFY_TTL);
        try { await sendPasswordReset(user.email,user.name,token); }
        catch(e) {
          database.prepare('DELETE FROM password_resets WHERE token_hash=?').run(sha(token));
          console.error('password reset delivery failed',e.code||e.name||'EMAIL_ERROR');
        }
      }
      return json(res,202,{ok:true,message:'If the account exists, a reset link has been sent.'});
    }
    if(path==='/api/auth/reset-password'&&req.method==='POST') {
      rateLimit(req,'reset-password',8,3600);
      const token=String(input.token||''), password=String(input.password||'');
      if(password.length<12||password.length>200) throw new HttpError(400,'INVALID_PASSWORD','Use a password of at least 12 characters.');
      let resetUserId;
      database.exec('BEGIN IMMEDIATE');
      try {
        const row=database.prepare('SELECT user_id,expires_at,used_at FROM password_resets WHERE token_hash=?').get(sha(token));
        if(!row||row.used_at||row.expires_at<now()) throw new HttpError(400,'INVALID_OR_EXPIRED_TOKEN');
        database.prepare('UPDATE users SET password_hash=? WHERE id=?').run(passwordHash(password),row.user_id);
        const consumed=database.prepare('UPDATE password_resets SET used_at=? WHERE token_hash=? AND used_at IS NULL AND expires_at>=?').run(now(),sha(token),now());
        if(Number(consumed.changes)!==1) throw new HttpError(400,'INVALID_OR_EXPIRED_TOKEN');
        database.prepare('UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL').run(now(),row.user_id);
        database.prepare('UPDATE password_resets SET used_at=? WHERE user_id=? AND used_at IS NULL').run(now(),row.user_id);
        resetUserId=row.user_id;
        database.exec('COMMIT');
      } catch(e) { database.exec('ROLLBACK'); throw e; }
      return json(res,200,{ok:true},{'set-cookie':clearCookie(secure)});
    }
    if(path==='/api/auth/verify'&&req.method==='POST') {
      rateLimit(req,'verify',12,3600);
      const token=String(input.token||'');
      let session;
      database.exec('BEGIN IMMEDIATE');
      try {
        const row=database.prepare('SELECT user_id,expires_at,used_at FROM email_verifications WHERE token_hash=?').get(sha(token));
        if(!row||row.used_at||row.expires_at<now()) throw new HttpError(400,'INVALID_OR_EXPIRED_TOKEN');
        const consumed=database.prepare('UPDATE email_verifications SET used_at=? WHERE token_hash=? AND used_at IS NULL AND expires_at>=?').run(now(),sha(token),now());
        if(Number(consumed.changes)!==1) throw new HttpError(400,'INVALID_OR_EXPIRED_TOKEN');
        database.prepare('UPDATE users SET email_verified_at=? WHERE id=?').run(now(),row.user_id);
        session=newSession(row.user_id);
        database.exec('COMMIT');
      } catch(e) { database.exec('ROLLBACK'); throw e; }
      return json(res,200,{ok:true},{'set-cookie':sessionCookie(session,secure)});
    }
    if(path==='/api/auth/login'&&req.method==='POST') {
      rateLimit(req,'login',10,900);
      const email=String(input.email||'').trim().toLowerCase(), password=String(input.password||'');
      const user=database.prepare('SELECT * FROM users WHERE email=?').get(email);
      if(!user||!verifyPassword(password,user.password_hash)) throw new HttpError(401,'INVALID_CREDENTIALS');
      if(!user.email_verified_at) throw new HttpError(403,'EMAIL_NOT_VERIFIED');
      const session=newSession(user.id); return json(res,200,{ok:true,user:publicUser(user)},{'set-cookie':sessionCookie(session,secure)});
    }
    if(path==='/api/auth/logout'&&req.method==='POST') {
      const token=cookies(req)[cookieName]; if(token) database.prepare('UPDATE sessions SET revoked_at=? WHERE token_hash=?').run(now(),sha(token));
      return json(res,200,{ok:true},{'set-cookie':clearCookie(secure)});
    }
    if(path==='/api/auth/me'&&req.method==='GET') return json(res,200,{user:publicUser(currentUser(req))});
    const user=currentUser(req);
    rateLimit(req,'user:'+user.id,300,60);
    if(path==='/api/auth/import-telegram'&&req.method==='POST') {
      const secret=process.env.MIGRATION_SECRET;
      if(!secret || secret.length<32) throw new HttpError(503,'MIGRATION_NOT_CONFIGURED');
      const payload=input.payload, signature=String(input.signature||'');
      if(!payload || typeof payload!=='object' || Array.isArray(payload) || signature.length!==64 || !/^[a-f0-9]{64}$/i.test(signature)) throw new HttpError(400,'INVALID_MIGRATION_PAYLOAD');
      const canonical=JSON.stringify(payload);
      const expected=createHmac('sha256',secret).update(canonical).digest();
      const supplied=Buffer.from(signature,'hex');
      if(expected.length!==supplied.length || !timingSafeEqual(expected,supplied)) throw new HttpError(401,'INVALID_MIGRATION_SIGNATURE');
      if(payload.version!==1 || !/^\d{1,20}$/.test(String(payload.telegramUserId||'')) || !Number.isSafeInteger(payload.exportedAt) || payload.exportedAt>now()+60 || now()-payload.exportedAt>30*86400) throw new HttpError(400,'INVALID_MIGRATION_PAYLOAD');
      const identity=database.prepare("SELECT user_id FROM external_identities WHERE provider='telegram' AND provider_subject=?").get(String(payload.telegramUserId));
      if(!identity || identity.user_id!==user.id) throw new HttpError(403,'TELEGRAM_IDENTITY_NOT_LINKED');
      const stats=payload.stats, codewordRows=payload.codeword;
      if(!Array.isArray(stats)||stats.length>20||!Array.isArray(codewordRows)||codewordRows.length>50) throw new HttpError(400,'INVALID_MIGRATION_PAYLOAD');
      const allowedGames=new Set(GAMES);
      for(const row of stats) {
        if(!row||!allowedGames.has(row.game)||!['played','wins','losses','draws','score'].every(k=>Number.isSafeInteger(row[k])&&row[k]>=0&&row[k]<=1000000000)) throw new HttpError(400,'INVALID_MIGRATION_STATS');
      }
      for(const row of codewordRows) {
        if(!row||!['en','fa','fr','ru'].includes(row.lang)||!['daily','free'].includes(row.mode)||!Number.isSafeInteger(row.day)||typeof row.answer!=='string'||row.answer.length>32||typeof row.guesses!=='string'||row.guesses.length>12000||!['play','won','lost'].includes(row.status)||!Number.isSafeInteger(row.updatedAt)) throw new HttpError(400,'INVALID_MIGRATION_CODEWORD');
        try { const guesses=JSON.parse(row.guesses); if(!Array.isArray(guesses)||guesses.length>20) throw new Error('bad guesses'); } catch { throw new HttpError(400,'INVALID_MIGRATION_CODEWORD'); }
      }
      const payloadHash=sha(canonical);
      database.exec('BEGIN IMMEDIATE');
      try {
        const previous=database.prepare('SELECT payload_hash FROM migration_imports WHERE telegram_user_id=?').get(String(payload.telegramUserId));
        if(previous) {
          if(previous.payload_hash!==payloadHash) throw new HttpError(409,'TELEGRAM_DATA_ALREADY_IMPORTED');
          database.exec('COMMIT');
          return json(res,200,{ok:true,alreadyImported:true});
        }
        for(const row of stats) {
          const best=row.game==='fusion';
          database.prepare(`INSERT INTO stats(user_id,game,played,wins,losses,draws,score,updated_at) VALUES(?,?,?,?,?,?,?,?)
            ON CONFLICT(user_id,game) DO UPDATE SET played=stats.played+excluded.played,wins=stats.wins+excluded.wins,losses=stats.losses+excluded.losses,draws=stats.draws+excluded.draws,score=${best?'MAX(stats.score,excluded.score)':'stats.score+excluded.score'},updated_at=excluded.updated_at`).run(user.id,row.game,row.played,row.wins,row.losses,row.draws,row.score,now());
        }
        for(const row of codewordRows) {
          database.prepare("INSERT OR IGNORE INTO codeword(user_id,lang,mode,day,answer,guesses,status,updated_at) VALUES(?,?,?,?,?,?,?,?)").run(user.id,row.lang,row.mode,row.day,row.answer,row.guesses,row.status,row.updatedAt);
        }
        database.prepare('INSERT INTO migration_imports(telegram_user_id,user_id,payload_hash,imported_at) VALUES(?,?,?,?)').run(String(payload.telegramUserId),user.id,payloadHash,now());
        if(payload.profile && ['en','fa','fr','ru'].includes(payload.profile.lang)) database.prepare('UPDATE users SET lang=? WHERE id=?').run(payload.profile.lang,user.id);
        database.exec('COMMIT');
      } catch(e) { database.exec('ROLLBACK'); throw e; }
      return json(res,200,{ok:true,imported:{stats:stats.length,codeword:codewordRows.length}});
    }
    if(req.method!=='POST') throw new HttpError(405,'METHOD_NOT_ALLOWED');
    if(path==='/api/auth/link-telegram') {
      rateLimit(req,'telegram-link:'+user.id,5,3600);
      const telegramUser = verifyTelegramInitData(input.initData);
      const subject = String(telegramUser.id);
      database.exec('BEGIN IMMEDIATE');
      try {
        const byTelegram = database.prepare("SELECT user_id FROM external_identities WHERE provider='telegram' AND provider_subject=?").get(subject);
        if (byTelegram && byTelegram.user_id !== user.id) throw new HttpError(409,'TELEGRAM_ALREADY_LINKED');
        const byAccount = database.prepare("SELECT provider_subject FROM external_identities WHERE provider='telegram' AND user_id=?").get(user.id);
        if (byAccount && byAccount.provider_subject !== subject) throw new HttpError(409,'ACCOUNT_ALREADY_LINKED');
        if (!byTelegram) database.prepare("INSERT INTO external_identities(provider,provider_subject,user_id,linked_at) VALUES('telegram',?,?,?)").run(subject,user.id,now());
        database.exec('COMMIT');
      } catch(e) { database.exec('ROLLBACK'); throw e; }
      return json(res,200,{ok:true,telegram:{id:telegramUser.id,firstName:String(telegramUser.first_name||'').slice(0,64),username:String(telegramUser.username||'').slice(0,64)}});
    }
    if(path==='/api/boot') return json(res,200,{me:publicUser(user),join:{ok:true}});
    if(path==='/api/profile') {
      const rows=await userStats(user.id), games={}; for(const r of rows) games[r.game]={played:Number(r.played),wins:Number(r.wins),losses:Number(r.losses),draws:Number(r.draws),score:Number(r.score)};
      return json(res,200,{games});
    }
    if(path==='/api/leaderboard') {
      if(!GAMES.includes(input.game)) throw new HttpError(400,'BAD_GAME');
      const b=await leaderboard(input.game,user.id);
      return json(res,200,{game:input.game,scope:'global',hasChat:false,me:b.me,rank:b.rank,top:b.top.map(r=>({name:r.name||'Player',score:Number(r.score),me:r.user_id===user.id}))});
    }
    if(path==='/api/setLanguage') {
      const lang=String(input.lang||''); if(!['en','fa','fr','ru'].includes(lang)) throw new HttpError(400,'BAD_LANGUAGE');
      database.prepare('UPDATE users SET lang=? WHERE id=?').run(lang,user.id); return json(res,200,{ok:true});
    }
    const actor={id:user.id,first_name:user.name,lang:user.lang};
    if(path==='/api/createRoom') {
      if(!ROOM_GAMES.includes(input.game)) throw new HttpError(400,'BAD_GAME');
      const id=newRoomId(); await ensureRoom({id,game:input.game,creator:user.id,lang:user.lang});
      const result=await mutate(id,joinChange(actor,null,Math.random,now())); return json(res,200,view(result.room,user.id,now()));
    }
    if(path==='/api/joinRoom') {
      if(!ROOM_GAMES.includes(input.game)||!validRoomId(input.room)) throw new HttpError(400,'BAD_ROOM');
      await ensureRoom({id:input.room,game:input.game,lang:user.lang});
      const result=await mutate(input.room,joinChange(actor,null,Math.random,now())); return json(res,200,view(result.room,user.id,now()));
    }
    if(path==='/api/getState') {
      if (!validRoomId(input.room)) throw new HttpError(400,'BAD_ROOM');
      const room = await loadRoom(input.room);
      if (!room || seatOf(room,user.id) < 0) throw new HttpError(404,'NO_ROOM');
      const result=await mutate(input.room,tickChange(Math.random,now()));
      return json(res,200,result.room.ver===input.since?{same:true,ver:result.room.ver}:view(result.room,user.id,now()));
    }
    if(path==='/api/move') {
      const out={}; const result=await mutate(input.room,moveChange(user.id,input.action,input.ver,Math.random,now(),out));
      if(out.stale) throw new HttpError(409,'STALE'); return json(res,200,view(result.room,user.id,now()));
    }
    if(path==='/api/roomAction') {
      const result=await mutate(input.room,actionChange(user.id,input,Math.random,now())); return json(res,200,view(result.room,user.id,now()));
    }
    if(path==='/api/codeword') {
      const result=await codeword(input,{user:{user_id:user.id,lang:user.lang},now:now(),chat:null});
      return json(res,200,result);
    }
    if(path==='/api/fusion') {
      const result=await fusionGame(input,{user:{user_id:user.id,lang:user.lang},now:now(),chat:null});
      return json(res,200,result);
    }
    if(path==='/api/prepareInvite') {
      if (!validRoomId(input.room)) throw new HttpError(400,'BAD_ROOM');
      const room = await loadRoom(input.room);
      if (!room || seatOf(room,user.id) < 0) throw new HttpError(404,'NO_ROOM');
      const link=new URL('/room/'+encodeURIComponent(input.room),APP_ORIGIN||'http://localhost:'+PORT); link.searchParams.set('game',room.game);
      return json(res,200,{id:null,link:link.toString(),text:'Join my '+room.game+' game on Wanger Game'});
    }
    throw new HttpError(404,'NOT_FOUND');
  }
  if(req.method!=='GET'&&req.method!=='HEAD') throw new HttpError(405,'METHOD_NOT_ALLOWED');
  let file=path==='/'?resolve(DIST,'index.html'):resolve(DIST,'.'+normalize(path));
  if(!file.startsWith(DIST+sep)&&file!==resolve(DIST,'index.html')) throw new HttpError(403,'FORBIDDEN');
  try { const data=await readFile(file); res.writeHead(200,{'content-type':mime[extname(file)]||'application/octet-stream',...securityHeaders}); return res.end(req.method==='HEAD'?undefined:data); }
  catch { if(path.startsWith('/api/')) throw new HttpError(404,'NOT_FOUND'); const data=await readFile(resolve(DIST,'index.html')); res.writeHead(200,{'content-type':mime['.html'],...securityHeaders}); return res.end(data); }
}
const server=http.createServer((req,res)=>{route(req,res).catch(e=>{const status=e.status|| (e instanceof RoomError?400:500);const code=e.code||'INTERNAL_ERROR';if(status>=500)console.error('request failed',code,e);json(res,status,{error:{code,message:status>=500?'The server could not complete the request.':e.message||code}})});});
server.listen(PORT,'0.0.0.0',()=>console.log(`Wanger Game API listening on :${PORT}`));
const cleanup = setInterval(() => {
  const t = now();
  database.prepare('DELETE FROM sessions WHERE expires_at < ? OR revoked_at IS NOT NULL').run(t - 7 * 86400);
  database.prepare('DELETE FROM email_verifications WHERE expires_at < ? OR used_at IS NOT NULL').run(t - 7 * 86400);
  database.prepare('DELETE FROM password_resets WHERE expires_at < ? OR used_at IS NOT NULL').run(t - 7 * 86400);
  database.prepare('DELETE FROM rate_limits WHERE window_start < ?').run(t - 86400);
}, 60 * 60 * 1000);
cleanup.unref();
function shutdown(signal) {
  console.log(`Received ${signal}; closing Wanger Game API.`);
  server.close(() => { cleanup.unref(); database.close(); process.exit(0); });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.once('SIGTERM', () => shutdown('SIGTERM'));
process.once('SIGINT', () => shutdown('SIGINT'));
