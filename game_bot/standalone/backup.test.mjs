import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { createDecipheriv } from 'node:crypto';

const dir=mkdtempSync(join(tmpdir(),'wanger-backup-'));
const dbPath=join(dir,'source.sqlite'), backupDir=join(dir,'backups'), key='abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';
const db=new DatabaseSync(dbPath);
db.exec('CREATE TABLE sample(id INTEGER PRIMARY KEY,value TEXT NOT NULL); INSERT INTO sample(value) VALUES (\'persistent game data\');');
db.close();
const env={...process.env,GAME_DB_PATH:dbPath,BACKUP_DIR:backupDir,BACKUP_ENCRYPTION_KEY:key,BACKUP_KEEP:'1'};
try {
  execFileSync(process.execPath,['standalone/backup.mjs'],{env,stdio:'pipe'});
  execFileSync(process.execPath,['standalone/backup.mjs'],{env,stdio:'pipe'});
  const backups=readdirSync(backupDir).filter((x)=>x.endsWith('.sqlite.enc'));
  assert.equal(backups.length,1,'retention keeps only the configured newest backup');
  const bytes=readFileSync(join(backupDir,backups[0]));
  assert.equal(bytes.subarray(0,5).toString(),'WGBK1');
  const decipher=createDecipheriv('aes-256-gcm',Buffer.from(key,'hex'),bytes.subarray(5,17));
  decipher.setAuthTag(bytes.subarray(17,33));
  const plain=Buffer.concat([decipher.update(bytes.subarray(33)),decipher.final()]);
  const restoredPath=join(dir,'restored.sqlite');
  const restoreInput=join(dir,'restore.sqlite.enc');
  writeFileSync(restoreInput,bytes);
  execFileSync(process.execPath,['standalone/restore.mjs',restoreInput,restoredPath],{env,stdio:'pipe'});
  const restored=new DatabaseSync(restoredPath,{readOnly:true});
  assert.equal(restored.prepare('SELECT value FROM sample').get().value,'persistent game data');
  assert.equal(restored.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  restored.close();
  const tampered=Buffer.from(bytes);tampered[tampered.length-1]^=1;
  const tamperedPath=join(dir,'tampered.sqlite.enc');writeFileSync(tamperedPath,tampered);
  assert.throws(()=>execFileSync(process.execPath,['standalone/restore.mjs',tamperedPath,join(dir,'tampered.sqlite')],{env,stdio:'pipe'}),undefined,'tampered backup authentication must fail');
  const wrongKeyEnv={...env,BACKUP_ENCRYPTION_KEY:'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff'};
  assert.throws(()=>execFileSync(process.execPath,['standalone/restore.mjs',restoreInput,join(dir,'wrong-key.sqlite')],{env:wrongKeyEnv,stdio:'pipe'}),undefined,'wrong backup key must fail');
  console.log('Encrypted standalone backup, retention, tamper rejection and restore checks passed.');
} finally { rmSync(dir,{recursive:true,force:true}); }
