import { createDecipheriv } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, renameSync, unlinkSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const [backupArg, targetArg, overwriteArg] = process.argv.slice(2);
if (!backupArg || !targetArg) throw new Error('Usage: node standalone/restore.mjs <backup-file> <target.sqlite> [--overwrite]');
const backupPath = resolve(backupArg), targetPath = resolve(targetArg);
const keyHex = process.env.BACKUP_ENCRYPTION_KEY || '';
if (!/^[a-f0-9]{64}$/i.test(keyHex)) throw new Error('BACKUP_ENCRYPTION_KEY must be 64 hexadecimal characters.');
if (!existsSync(backupPath)) throw new Error('Backup file does not exist.');
if (existsSync(targetPath) && overwriteArg !== '--overwrite') throw new Error('Target exists; pass --overwrite only after making a separate copy.');
const file = readFileSync(backupPath);
if (file.length < 33 || file.subarray(0,5).toString() !== 'WGBK1') throw new Error('Unsupported or corrupt backup format.');
const iv=file.subarray(5,17), tag=file.subarray(17,33), ciphertext=file.subarray(33);
const decipher=createDecipheriv('aes-256-gcm',Buffer.from(keyHex,'hex'),iv);
decipher.setAuthTag(tag);
const plaintext=Buffer.concat([decipher.update(ciphertext),decipher.final()]);
mkdirSync(dirname(targetPath),{recursive:true});
const temp=targetPath+`.restore-${process.pid}.tmp`;
try {
  writeFileSync(temp,plaintext,{mode:0o600,flag:'wx'});
  const check=new DatabaseSync(temp,{readOnly:true});
  const result=check.prepare('PRAGMA integrity_check').get();
  check.close();
  if (result.integrity_check !== 'ok') throw new Error('Restored database failed integrity_check.');
  renameSync(temp,targetPath);
  console.log('Backup restored and SQLite integrity check passed.');
} finally {
  if (existsSync(temp)) unlinkSync(temp);
}
