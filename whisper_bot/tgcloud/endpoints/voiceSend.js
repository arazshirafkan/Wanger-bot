// The Mini App's voice page sends a recording it already disguised in the visitor's own client
// (lib/voice.js): it goes on as an anonymous voice to the link they are writing to, like any other.
import { EndpointError } from 'sdk';
import { voiceInit, voiceSend } from '../lib/voice.js';

export default async function (input, ctx) {
  const user = ctx && ctx.initData && ctx.initData.user;
  if (!user || !user.id) throw new EndpointError('Open this from the bot', { code: 'NO_USER' });
  const r = input && input.op === 'init' ? await voiceInit(Number(user.id), input) : await voiceSend(Number(user.id), input || {}, { trace: [] });
  if (r.error) throw new EndpointError(r.message || 'Not sent', { code: r.error });
  return r;
}
