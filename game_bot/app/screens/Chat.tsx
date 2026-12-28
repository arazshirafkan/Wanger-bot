// The room's chat: a bar under the board with the latest message; it opens a panel with the whole
// conversation, ready-made phrases (each reader sees them in their own language) and a text field. While
// the panel is closed, a new message appears for a moment at the top. Works in the lobby, during the game
// and after it (also from the result sheet).
import { useEffect, useRef, useState } from 'preact/hooks';
import { CHAT_MAX, CHAT_PHRASES } from '../../tgcloud/lib/config.js';
import { n, t } from '../i18n';
import { haptic } from '../tg';
import { Avatar, Icon } from '../ui';
import type { ChatState, Message } from '../useRoom';

const EMOJI = ['😂', '😍', '😎', '😭', '😡', '👏', '🔥', '❤️'];
const textOf = (m: Message) => (m.phrase >= 0 ? t(`chat_q${m.phrase}`) : m.text);

const MUTE_KEY = 'chat-muted';
const muted = () => {
  try {
    return localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
};

export function ChatBar({ chat, onOpen }: { chat: ChatState; onOpen: () => void }) {
  const last = chat.list[chat.list.length - 1];
  return (
    <button class={`chat-bar${chat.unread ? ' fresh' : ''}`} onClick={() => { haptic.tap(); onOpen(); }} aria-label={t('chat')}>
      <Icon name="chat" size={18} />
      <span class="ellipsis">{last ? <><b>{last.me ? t('lobby_you') : last.name}:</b> <bdi>{textOf(last)}</bdi></> : t('chat_hint')}</span>
      {chat.unread > 0 && <i class="badge">{n(chat.unread)}</i>}
    </button>
  );
}

/* A new message, for a moment, while the panel is closed. */
export function ChatBubble({ chat, open }: { chat: ChatState; open: boolean }) {
  const [shown, setShown] = useState<Message | null>(null);
  const seen = useRef<number | null>(null);
  useEffect(() => {
    const last = chat.list[chat.list.length - 1];
    if (!chat.ready) return undefined;
    const before = seen.current;
    seen.current = last ? last.id : 0;
    if (before === null || !last || last.id <= before || last.me || open || muted()) return undefined;
    setShown(last);
    haptic.soft();
    const id = window.setTimeout(() => setShown(null), 4200);
    return () => window.clearTimeout(id);
  }, [chat.list, chat.ready]);
  if (!shown || open) return null;
  return (
    <div class="chat-bubble" key={shown.id}>
      <Avatar name={shown.name} size="sm" seed={shown.name + shown.seat} />
      <div><b class="ellipsis">{shown.name}</b><span><bdi>{textOf(shown)}</bdi></span></div>
    </div>
  );
}

export function ChatPanel({ chat, canWrite, onClose }: { chat: ChatState; canWrite: boolean; onClose: () => void }) {
  const [text, setText] = useState('');
  const [quiet, setQuiet] = useState(muted());
  const [sending, setSending] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    chat.read();
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [chat.list.length]);

  async function send(m: { text?: string; phrase?: number }) {
    if (sending) return;
    setSending(true);
    const ok = await chat.send(m);
    setSending(false);
    if (ok) {
      haptic.tap();
      if (m.text === text.trim()) setText('');
    }
  }
  const mute = () => {
    const v = !quiet;
    setQuiet(v);
    haptic.select();
    try {
      localStorage.setItem(MUTE_KEY, v ? '1' : '0');
    } catch { /* storage blocked: only until the panel closes */ }
  };

  return (
    <div class="overlay chat-overlay" onClick={onClose}>
      <div class="chat-panel" role="dialog" aria-label={t('chat')} onClick={(e) => e.stopPropagation()}>
        <header>
          <h2>{t('chat')}</h2>
          <div class="spacer" />
          <button class="icon-btn" onClick={mute} aria-pressed={quiet} aria-label={t(quiet ? 'chat_unmute' : 'chat_mute')}><Icon name={quiet ? 'belloff' : 'bell'} size={18} /></button>
          <button class="icon-btn" onClick={() => { haptic.tap(); onClose(); }} aria-label={t('close')}><Icon name="x" size={18} /></button>
        </header>
        <div class="chat-list" ref={list}>
          {!chat.list.length && <p class="hint center chat-empty">{t('chat_empty')}</p>}
          {chat.list.map((m, i) => {
            const first = i === 0 || chat.list[i - 1].name !== m.name || chat.list[i - 1].me !== m.me;
            return (
              <div key={m.id} class={`msg${m.me ? ' me' : ''}${first ? ' first' : ''}`}>
                {!m.me && (first ? <Avatar name={m.name} size="sm" seed={m.name + m.seat} /> : <i class="msg-gap" />)}
                <div class="msg-box">
                  {!m.me && first && <b class="ellipsis">{m.name}</b>}
                  <p dir="auto">{textOf(m)}</p>
                </div>
              </div>
            );
          })}
        </div>
        {canWrite && (
          <>
            <div class="chat-quick">
              {EMOJI.map((e) => <button key={e} class="chip emoji" onClick={() => send({ text: e })}>{e}</button>)}
              {Array.from({ length: CHAT_PHRASES }, (_, i) => <button key={i} class="chip" onClick={() => send({ phrase: i })}>{t(`chat_q${i}`)}</button>)}
            </div>
            <form class="chat-form" onSubmit={(e) => { e.preventDefault(); if (text.trim()) send({ text: text.trim() }); }}>
              <input dir="auto" value={text} maxLength={CHAT_MAX} placeholder={t('chat_write')} enterKeyHint="send" autoComplete="off" onInput={(e) => setText((e.target as HTMLInputElement).value)} />
              <button type="submit" class="chat-send" disabled={!text.trim() || sending} aria-label={t('chat_send')}><Icon name="send" size={20} /></button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
