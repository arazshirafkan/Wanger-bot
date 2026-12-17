// Phase 7: a sticker from a sentence. The server's AiProvider (Cloudflare Workers AI, once the owner
// adds its keys) draws a sticker-style picture; the static editor then cuts the subject out.
import { useState } from 'react';
import { call } from './api';
import type { makeT } from './i18n';

type T = ReturnType<typeof makeT>;
const IDEAS = ['ai_idea_1', 'ai_idea_2', 'ai_idea_3', 'ai_idea_4'] as const;

export function AiScreen({ t, onImage, onBack }: { t: T; onImage: (b: Blob) => void; onBack: () => void }) {
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const go = async () => {
    setBusy(true);
    setErr('');
    try {
      const r = await call<{ image: string; format: string }>('ai_generate', { prompt: prompt.trim() });
      const bin = atob(r.image);
      onImage(new Blob([Uint8Array.from(bin, (c) => c.charCodeAt(0))], { type: r.format === 'png' ? 'image/png' : 'image/jpeg' }));
    } catch (e) {
      setErr((e as Error).message || 'error');
      setBusy(false);
    }
  };
  return (
    <main className="studio">
      <h2>{t('ai_title')}</h2>
      <p className="hint">{t('ai_hint')}</p>
      <textarea dir="auto" rows={3} maxLength={200} placeholder={t('ai_placeholder')} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
      <div className="row chips">{IDEAS.map((k) => <button key={k} onClick={() => setPrompt(t(k))}>{t(k)}</button>)}</div>
      <button className="primary" disabled={busy || !prompt.trim()} onClick={() => void go()}>{busy ? t('ai_working') : t('ai_go')}</button>
      {err && <p className="note">{t('error', { msg: err })}</p>}
      <button onClick={onBack}>{t('close')}</button>
    </main>
  );
}
