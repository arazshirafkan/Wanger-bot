import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const entry = fs.readFileSync(path.join(ROOT, 'app', 'main.tsx'), 'utf8');

assert.ok(!html.includes('telegram.org/js/telegram-web-app.js'), 'HTML shell must not require Telegram JavaScript');
assert.ok(!html.includes('Telegram.WebApp'), 'HTML shell must not inspect Telegram globals');
assert.match(entry, /function isTelegramLaunch\(\)/, 'entry point must detect Telegram launches explicitly');
assert.match(entry, /launch\.has\('tgWebAppData'\)/, 'Telegram launch detection must use signed launch payload presence');
assert.match(entry, /script\.src = 'https:\/\/telegram\.org\/js\/telegram-web-app\.js'/, 'Telegram bridge must be loaded through the optional adapter path');
assert.ok(entry.indexOf('await loadTelegramBridge()') < entry.indexOf("import('./App')"), 'Telegram bridge must load before modules that capture Telegram.WebApp');
assert.ok(!/^import\s+.*from\s+['"]\.\/tg['"]/m.test(entry), 'Telegram adapter must not be evaluated before optional bridge loading');

console.log('✔ platform shell: Telegram JavaScript is optional and loaded only for Telegram launches');
