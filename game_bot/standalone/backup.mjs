import { createCipheriv, randomBytes } from 'node:crypto';
import { mkdirSync, existsSync, readdirSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { resolve, join, basename, dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const databasePath = resolve(process.env.GAME_DB_PATH || './data/wanger-game.sqlite');
const backupDir = resolve(process.env.BACKUP_DIR || join(dirname(databasePath), 'backups'));
const keyHex = process.env.BACKUP_ENCRYPTION_KEY || '';
const keep = Number(process.env.BACKUP_KEEP || 14);
if (!existsSync(databasePath)) throw new Error('Database file does not exist; refusing to create an empty backup.');
if (!/^[a-f0-9]{64}$/i.test(keyHex)) throw new Error('BACKUP_ENCRYPTION_KEY must be 64 hexadecimal characters.');
if (!Number.isInteger(keep) || keep < 1 || keep > 365) throw new Error('BACKUP_KEEP must be an integer from 1 to 365.');

mkdirSync(backupDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const tempSnapshot = join(backupDir, `.snapshot-${process.pid}.sqlite`);
const tempEncrypted = join(backupDir, `.backup-${process.pid}.tmp`);
const output = join(backupDir, `wanger-game-${stamp}-${randomBytes(3).toString('hex')}.sqlite.enc`);
let database;
try {
  database = new DatabaseSync(databasePath);
  database.exec('PRAGMA busy_timeout=10000; PRAGMA wal_checkpoint(FULL);');
  database.prepare('VACUUM INTO ?').run(tempSnapshot);
  database.close();
  database = null;

  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), iv);
  const plaintext = readFileSync(tempSnapshot);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const file = Buffer.concat([Buffer.from('WGBK1'), iv, cipher.getAuthTag(), ciphertext]);
  writeFileSync(tempEncrypted, file, { mode: 0o600, flag: 'wx' });
  renameSync(tempEncrypted, output);

  const backups = readdirSync(backupDir).filter((name) => /^wanger-game-.*\.sqlite\.enc$/.test(name)).sort().reverse();
  for (const old of backups.slice(keep)) unlinkSync(join(backupDir, old));
  console.log(`Encrypted backup created: ${basename(output)} (${file.length} bytes)`);
} finally {
  if (database) database.close();
  for (const file of [tempSnapshot, tempEncrypted]) if (existsSync(file)) unlinkSync(file);
}
