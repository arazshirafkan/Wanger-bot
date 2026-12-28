// `api.<method>(params)` → unwrapped result, or throws BotApiError, like the platform's Bot API client.
// On the own server it talks to https://api.telegram.org with the bot's token (configureApi); in the
// tests to the mock Bot API at process.env.TG_MOCK_URL. It uses node:http(s) with explicit imports,
// because the e2e suite removes web globals (fetch, URL, Blob, …) to mimic a bare V8 isolate.
import { Buffer } from 'node:buffer';
import http from 'node:http';
import https from 'node:https';
import { URL } from 'node:url';

export class BotApiError extends Error {
  constructor(code, description, method, parameters) {
    super(description);
    this.code = code;
    this.description = description;
    this.method = method;
    this.parameters = parameters;
  }
}

export class InputFile {
  constructor(bytes, name, { type } = {}) {
    this.bytes = bytes;
    this.name = name;
    this.type = type;
  }
}

let settings = null;

/** The own server: `root` (https://api.telegram.org, or a self-hosted Bot API server) and the bot's token. */
export function configureApi({ root = 'https://api.telegram.org', token }) {
  const u = new URL(root);
  const lib = u.protocol === 'http:' ? http : https;
  settings = { lib, host: u.hostname, port: u.port || undefined, base: `${u.pathname.replace(/\/$/, '')}/bot${token}`, agent: new lib.Agent({ keepAlive: true, maxSockets: 100 }) };
}

function target() {
  if (settings) return settings;
  const [host, port] = process.env.TG_MOCK_URL.replace(/^http:\/\//, '').split(':');
  return { lib: http, host, port: Number(port), base: '/botSERVERLESS' };
}

function post(method, body, contentType, timeoutMs) {
  const { lib, host, port, base, agent } = target();
  return new Promise((resolve, reject) => {
    const req = lib.request(
      { host, port, agent, path: `${base}/${method}`, method: 'POST', headers: { 'content-type': contentType, 'content-length': body.length } },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('error', reject);
        res.on('end', () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
          } catch {
            reject(new Error(`Bot API ${method}: unexpected answer (HTTP ${res.statusCode})`));
          }
        });
      },
    );
    /* only the method's name: the path holds the token */
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`Bot API ${method}: no answer in ${Math.round(timeoutMs / 1000)} s`)));
    req.on('error', reject);
    req.end(body);
  });
}

function multipart(params) {
  const boundary = `----gamebot${Date.now().toString(16)}`;
  const parts = [];
  for (const [k, v] of Object.entries(params)) {
    if (v instanceof InputFile) {
      parts.push(
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"; filename="${v.name}"\r\nContent-Type: ${v.type || 'application/octet-stream'}\r\n\r\n`),
        Buffer.from(v.bytes),
        Buffer.from('\r\n'),
      );
    } else {
      const value = typeof v === 'object' ? JSON.stringify(v) : String(v);
      parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${value}\r\n`));
    }
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return { body: Buffer.concat(parts), type: `multipart/form-data; boundary=${boundary}` };
}

export async function callApi(method, params = {}, timeoutMs = 30000) {
  const hasFile = Object.values(params).some((v) => v instanceof InputFile);
  const { body, type } = hasFile ? multipart(params) : { body: Buffer.from(JSON.stringify(params)), type: 'application/json' };
  const data = await post(method, body, type, timeoutMs);
  if (!data.ok) throw new BotApiError(data.error_code, data.description, method, data.parameters);
  return data.result;
}

export const api = new Proxy({}, { get: (_, method) => (params) => callApi(method, params) });
