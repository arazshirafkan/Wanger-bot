import { useEffect, useState } from 'preact/hooks';
import { isRtl, pickLang, t as translate } from '../../tgcloud/lib/i18n/index.js';

const locale = pickLang(navigator.language);
const rtl = isRtl(locale);
const t = (key: string) => translate(locale, 'auth_' + key);

export function Auth() {
  const [mode,setMode]=useState<'login'|'register'|'forgot'|'reset'>('login');
  const [name,setName]=useState('');
  const [email,setEmail]=useState('');
  const [password,setPassword]=useState('');
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');

  useEffect(()=>{
    const token=new URLSearchParams(location.search).get('token');
    if(!token) return;
    if(location.pathname==='/reset'){setMode('reset');return;}
    setBusy(true);setMessage(t('verifying'));
    fetch('/api/auth/verify',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({token})})
      .then(async r=>{const data=await r.json().catch(()=>({}));if(!r.ok)throw new Error(data?.error?.message||data?.error?.code||'verify');setMessage(t('verified'));window.setTimeout(()=>location.replace('/'),600);})
      .catch(()=>{setMessage('');setError(t('verifyFailed'));})
      .finally(()=>setBusy(false));
  },[]);

  async function submit(e:Event) {
    e.preventDefault();if(busy)return;setBusy(true);setError('');setMessage('');
    try {
      const token=new URLSearchParams(location.search).get('token');
      const endpoint=mode==='forgot'?'forgot-password':mode==='reset'?'reset-password':mode;
      const response=await fetch('/api/auth/'+endpoint,{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({name,email,password,token})});
      const data=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(data?.error?.message||data?.error?.code||t('error'));
      if(mode==='register'){setMessage(t('verify'));return;}
      if(mode==='forgot'){setMessage(t('resetSent'));return;}
      if(mode==='reset'){setMessage(t('passwordChanged'));window.setTimeout(()=>location.replace('/'),900);return;}
      location.reload();
    } catch(e) {setError((e as Error).message||t('error'));}
    finally {setBusy(false);}
  }

  return <main class="auth-shell" lang={locale} dir={rtl?'rtl':'ltr'}>
    <section class="auth-card">
      <div class="auth-brand"><span class="auth-mark">W</span><span>WANGER GAME</span></div>
      <span class="auth-eyebrow">{t('brandEyebrow')}</span>
      <h1>{t('title')}</h1><p class="auth-subtitle">{t('subtitle')}</p>
      <div class="auth-tabs"><button type="button" class={mode==='login'?'active':''} onClick={()=>{setMode('login');setError('');setMessage('')}}>{t('login')}</button><button type="button" class={mode==='register'?'active':''} onClick={()=>{setMode('register');setError('');setMessage('')}}>{t('register')}</button></div>
      <form class="auth-form" onSubmit={submit}>
        {mode==='register'&&<label>{t('name')}<input value={name} onInput={e=>setName((e.currentTarget as HTMLInputElement).value)} minLength={1} maxLength={32} autoComplete="name" required /></label>}
        {mode!=='reset'&&<label>{t('email')}<input type="email" value={email} onInput={e=>setEmail((e.currentTarget as HTMLInputElement).value)} autoComplete="email" required /></label>}
        {mode!=='forgot'&&<label>{t('password')}<input type="password" value={password} onInput={e=>setPassword((e.currentTarget as HTMLInputElement).value)} minLength={12} autoComplete={mode==='login'?'current-password':'new-password'} required /></label>}
        {(mode==='register'||mode==='reset')&&<small>{t('passwordHint')}</small>}
        {error&&<p class="auth-error" role="alert">{error}</p>}
        {message&&<p class="auth-message" role="status">{message}</p>}
        <button class="auth-submit" type="submit" disabled={busy}>{busy?t('loading'):mode==='login'?t('submitLogin'):mode==='register'?t('submitRegister'):mode==='forgot'?t('forgot'):t('reset')}</button>
      </form>
      <button class="auth-switch" type="button" onClick={()=>{setMode(mode==='login'?'register':'login');setError('');setMessage('')}}>{mode==='login'?t('switchRegister'):t('switchLogin')}</button>
      {mode==='login'&&<button class="auth-switch" type="button" onClick={()=>{setMode('forgot');setError('');setMessage('')}}>{t('forgotLink')}</button>}
      {(mode==='forgot'||mode==='reset')&&<button class="auth-switch" type="button" onClick={()=>{setMode('login');setError('');setMessage('')}}>{t('backLogin')}</button>}
      <p class="auth-foot">{t('footer')}</p>
    </section>
  </main>;
}
