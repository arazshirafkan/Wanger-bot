import { useEffect, useState } from 'preact/hooks';

const COPY: Record<string, Record<string,string>> = {
  en:{title:'Your next game starts here',subtitle:'A game platform that works without Telegram.',login:'Sign in',register:'Create account',forgot:'Forgot password',reset:'Set a new password',forgotLink:'Forgot your password?',backLogin:'Back to sign in',resetSent:'If the account exists, a reset link has been sent.',passwordChanged:'Password updated. Sign in with your new password.',name:'Display name',email:'Email address',password:'Password',submitLogin:'Sign in',submitRegister:'Create account',switchLogin:'Already have an account? Sign in',switchRegister:'New here? Create an account',verify:'Check your inbox for a verification link.',verifying:'Verifying your email…',verified:'Email verified. Opening Wanger Game…',verifyFailed:'This verification link is invalid or has expired.',passwordHint:'Use at least 12 characters.',error:'Something went wrong. Please try again.',loading:'Please wait…'},
  fa:{title:'بازی بعدی تو از اینجا شروع می‌شود',subtitle:'یک پلتفرم بازی مستقل، بدون نیاز به تلگرام.',login:'ورود',register:'ساخت حساب',forgot:'فراموشی رمز عبور',reset:'تعیین رمز عبور جدید',forgotLink:'رمز عبورت را فراموش کرده‌ای؟',backLogin:'بازگشت به ورود',resetSent:'اگر این حساب وجود داشته باشد، لینک بازیابی ارسال شده است.',passwordChanged:'رمز عبور تغییر کرد. دوباره وارد شو.',name:'نام نمایشی',email:'ایمیل',password:'رمز عبور',submitLogin:'ورود به حساب',submitRegister:'ساخت حساب کاربری',switchLogin:'قبلاً حساب داری؟ وارد شو',switchRegister:'حساب نداری؟ ثبت‌نام کن',verify:'لینک تأیید را در ایمیلت بررسی کن.',verifying:'در حال تأیید ایمیل…',verified:'ایمیل تأیید شد. در حال ورود…',verifyFailed:'این لینک تأیید نامعتبر است یا منقضی شده.',passwordHint:'رمز عبور باید حداقل ۱۲ نویسه داشته باشد.',error:'مشکلی پیش آمد. دوباره تلاش کن.',loading:'لطفاً صبر کن…'},
  fr:{title:'Votre prochaine partie commence ici',subtitle:'Une plateforme de jeu indépendante de Telegram.',login:'Connexion',register:'Créer un compte',forgot:'Mot de passe oublié',reset:'Nouveau mot de passe',forgotLink:'Mot de passe oublié ?',backLogin:'Retour à la connexion',resetSent:'Si ce compte existe, un lien de réinitialisation a été envoyé.',passwordChanged:'Mot de passe modifié. Connectez-vous.',name:'Nom affiché',email:'Adresse e-mail',password:'Mot de passe',submitLogin:'Se connecter',submitRegister:'Créer le compte',switchLogin:'Vous avez déjà un compte ? Connexion',switchRegister:'Nouveau ici ? Créer un compte',verify:'Consultez votre boîte mail pour le lien de vérification.',verifying:'Vérification de votre e-mail…',verified:'E-mail vérifié. Ouverture du jeu…',verifyFailed:'Ce lien est invalide ou a expiré.',passwordHint:'12 caractères minimum.',error:'Une erreur est survenue. Réessayez.',loading:'Veuillez patienter…'},
  ru:{title:'Ваша следующая игра начинается здесь',subtitle:'Игровая платформа, которой не нужен Telegram.',login:'Войти',register:'Создать аккаунт',forgot:'Забыли пароль',reset:'Новый пароль',forgotLink:'Забыли пароль?',backLogin:'Вернуться ко входу',resetSent:'Если аккаунт существует, ссылка для сброса отправлена.',passwordChanged:'Пароль обновлён. Войдите снова.',name:'Отображаемое имя',email:'Электронная почта',password:'Пароль',submitLogin:'Войти',submitRegister:'Создать аккаунт',switchLogin:'Уже есть аккаунт? Войти',switchRegister:'Впервые здесь? Создать аккаунт',verify:'Проверьте почту: мы отправили ссылку подтверждения.',verifying:'Подтверждаем почту…',verified:'Почта подтверждена. Открываем игру…',verifyFailed:'Ссылка недействительна или срок её действия истёк.',passwordHint:'Не менее 12 символов.',error:'Что-то пошло не так. Попробуйте ещё раз.',loading:'Подождите…'}
};
const locale = (() => { const l=(navigator.language||'en').slice(0,2).toLowerCase(); return COPY[l]?l:'en'; })();

export function Auth() {
  const [mode,setMode]=useState<'login'|'register'|'forgot'|'reset'>('login');
  const [name,setName]=useState('');
  const [email,setEmail]=useState('');
  const [password,setPassword]=useState('');
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const t=(key:string)=>COPY[locale][key]||COPY.en[key]||key;

  useEffect(()=>{
    const token=new URLSearchParams(location.search).get('token');
    if(!token)return;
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

  return <main class="auth-shell" lang={locale} dir={locale==='fa'?'rtl':'ltr'}>
    <section class="auth-card">
      <div class="auth-brand"><span class="auth-mark">W</span><span>WANGER GAME</span></div>
      <span class="auth-eyebrow">PLAY BEYOND LIMITS</span>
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
      <p class="auth-foot">TELEGRAM IS OPTIONAL. YOUR ACCOUNT IS YOURS.</p>
    </section>
  </main>;
}
