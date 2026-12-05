import { html, raw, t, tx, useState, useEffect } from '../lib.js';
import { LANGUAGES, getLangPref, setLanguage } from '../i18n.js';
import { Icon, Wordmark } from '../icons.js';
import { Avatar, Field, cx, Mascot, FollowButton, Pic } from '../components/common.js';
import { Creature, randomAvatar } from '../avatar.js';
import { useRoute, navigate } from '../router.js';
import {
  state, me, signup, login, validateHandle, deviceAccounts, sessionAccounts, switchAccount, suggestedUsers, subscriberCount,
  toggleSubscribe, saveAppearance, REMOTE, sendPasswordReset, resendConfirmation,
} from '../store.js';
import { THEMES, applyAppearance, loadDeviceAppearance } from '../themes.js';
import { openModal, closeLayer, toast, errorToast } from '../ui.js';
import { compact } from '../utils.js';
import { useTitle } from './util.js';

// Where to go after logging in: a page of this app (from ?next=), or home.
export function safeNext(v) {
  const s = String(v || '');
  return /^\/?[a-z][\w\-./?=&%]*$/i.test(s) && !s.includes('//') && !/^\/?(login|signup)\b/.test(s) ? s : './';
}
// The ?next= part to carry between the log-in and sign-up pages.
const carry = (add, next) => {
  const q = new URLSearchParams();
  if (add) q.set('add', '1');
  if (next !== './') q.set('next', next);
  const qs = q.toString();
  return qs ? '?' + qs : '';
};

export function AuthPage({ mode }) {
  const route = useRoute();
  const adding = !!route.query.add;
  const next = safeNext(route.query.next);
  const u = me();
  useTitle(mode === 'signup' ? 'Create account' : 'Log in');
  useEffect(() => { if (u && !adding) navigate(next, { replace: true }); }, []);
  return html`<div class="auth">
    <div class="auth-art" aria-hidden="true">
      <div class="auth-art-inner">
        <div class="auth-bubbles">
          ${[1, 2, 3, 4, 5].map((i) => html`<div class=${'auth-bubble b' + i}><${Creature} a=${randomAvatar(i * 7)} size=${i === 1 ? 92 : 58}/></div>`)}
        </div>
        <h2>${tx('Posts and threads{br}for your people.', { br: html`<br/>` })}</h2>
        <ul>
          <li><${Icon} name="feather" size=${18}/> Quick posts with polls and photos</li>
          <li><${Icon} name="threads" size=${18}/> Boards with categories, tags and up/down votes</li>
          <li><${Icon} name="palette" size=${18}/> Themes, titles and a creature avatar of your own</li>
        </ul>
      </div>
    </div>
    <div class="auth-panel">
      <a class="auth-brand" href="./" aria-label="Anarchytext"><${Wordmark} size=${40}/></a>
      ${mode === 'signup' ? html`<${SignupForm} adding=${adding} next=${next}/>` : html`<${LoginForm} adding=${adding} next=${next} expired=${!!route.query.expired}/>`}
      <a class="link small-text auth-skip" href="./">${u ? 'Back to Anarchytext' : 'Browse as a guest'} →</a>
      <div class="auth-lang"><${LanguageSelect}/></div>
    </div>
  </div>`;
}

function LoginForm({ adding, next, expired }) {
  const [handle, setHandle] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  // Not confirmed yet (the link expired, got lost, or never came): offer a new link.
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [askResend, setAskResend] = useState(false);
  const [resent, setResent] = useState(null);
  const [resendErr, setResendErr] = useState(null);
  const [resending, setResending] = useState(false);
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(handle.trim());
  const resend = async () => {
    setResending(true); setResendErr(null);
    try { await resendConfirmation(handle); setResent(handle.trim()); } catch (err) { setResendErr(err.message); }
    setResending(false);
  };
  const signedIn = sessionAccounts();
  const others = deviceAccounts();
  const cur = me();
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const u = await login(handle, password);
      toast(t('Welcome back, {name}!', { name: u.name }), { icon: 'sparkle' });
      navigate(next, { replace: true });
    } catch (err) { setError(err.message); setUnconfirmed(!!err.unconfirmed); }
    setBusy(false);
  };
  const forgot = async () => {
    setError(null);
    try { await sendPasswordReset(handle); setResetSent(true); } catch (err) { setError(err.message); }
  };
  if (resent) {
    return html`<div class="auth-form">
      <${Mascot} size=${80}/>
      <h1>Check your inbox</h1>
      <p class="muted">${tx('If {email} is waiting to be confirmed, we sent it a new link. Open it soon (links stop working after a while), then log in.', { email: html`<strong>${raw(resent)}</strong>` })}</p>
      <button class="btn btn-primary btn-lg btn-block" onClick=${() => { setResent(null); setUnconfirmed(false); setAskResend(false); setError(null); }}>Back to log in</button>
      <p class="center muted small-text">No email? Check spam, or wait a minute and try again.</p>
    </div>`;
  }
  const showResend = REMOTE && (expired || unconfirmed || askResend);
  if (resetSent) {
    return html`<div class="auth-form">
      <${Mascot} size=${80}/>
      <h1>Check your inbox</h1>
      <p class="muted">${tx('If an account uses {email}, we sent a link to set a new password. Open it in this browser.', { email: html`<strong>${raw(handle)}</strong>` })}</p>
      <button class="btn btn-outline btn-lg btn-block" onClick=${() => setResetSent(false)}>Back to log in</button>
    </div>`;
  }
  return html`<form class="auth-form" onSubmit=${submit}>
    <h1>${adding ? 'Add an account' : 'Welcome back'}</h1>
    <p class="muted">${adding ? 'Log in to another account on this device.' : 'Log in to keep posting.'}</p>
    ${showResend ? html`<div class="auth-notice" role="status">
      <${Icon} name="mail" size=${20}/>
      <div class="auth-notice-text">
        <strong>${unconfirmed ? t('Your email isn’t confirmed yet') : expired ? t('That link has expired') : t('Need a new confirmation link?')}</strong>
        <span>${expired && !unconfirmed ? t('It may have run out or been used already. If you already confirmed, just log in. If not, enter your email below to get a new link.') : t('Enter your email below and we’ll send a new link to confirm it.')}</span>
        <button type="button" class="btn btn-primary btn-sm" onClick=${resend} disabled=${resending || !emailOk}>${resending ? t('Sending…') : t('Send a new confirmation link')}</button>
        ${resendErr ? html`<span class="field-error" role="alert">${resendErr}</span>` : null}
      </div>
    </div>` : null}
    ${signedIn.filter((a) => a.id !== cur?.id).length ? html`<div class="saved-accounts">
      <span class="field-label">Signed in on this device</span>
      ${signedIn.filter((a) => a.id !== cur?.id).map((a) => html`<button type="button" class="saved-account" onClick=${() => { switchAccount(a.id); toast(t('Switched to @{handle}', { handle: a.handle }), { icon: 'userCheck' }); navigate(next, { replace: true }); }}>
        <${Avatar} user=${a} size=${36} link=${false}/><span><strong>${raw(a.name)}</strong><span class="muted">${raw('@' + a.handle)}</span></span><${Icon} name="chevronRight" size=${18}/></button>`)}
    </div>` : null}
    ${REMOTE ? html`<${Field} label="Email">
      <input class="input" type="email" value=${handle} autocomplete="email" autocapitalize="none" spellcheck="false" onInput=${(e) => setHandle(e.currentTarget.value)} autofocus required/>
    </${Field}>` : html`<${Field} label="Handle">
      <div class="input-prefix"><span>@</span><input class="input" value=${handle} autocomplete="username" autocapitalize="none" spellcheck="false" onInput=${(e) => setHandle(e.currentTarget.value.replace(/^@/, ''))} autofocus required/></div>
    </${Field}>`}
    ${others.length && !handle ? html`<div class="chip-row wrap">${others.filter((a) => a.id !== cur?.id).slice(0, 4).map((a) => html`<button type="button" class="chip" onClick=${() => setHandle(a.handle)}><${Avatar} user=${a} size=${18} link=${false}/> ${raw('@' + a.handle)}</button>`)}</div>` : null}
    <${Field} label="Password" error=${error}>
      <div class="input-suffix"><input class="input" type=${show ? 'text' : 'password'} value=${password} autocomplete="current-password" onInput=${(e) => setPassword(e.currentTarget.value)} required/>
      <button type="button" class="icon-btn sm" onClick=${() => setShow(!show)} aria-label=${show ? 'Hide password' : 'Show password'}><${Icon} name=${show ? 'eyeOff' : 'eye'} size=${18}/></button></div>
    </${Field}>
    ${REMOTE ? html`<div class="auth-links">
      <button type="button" class="link-btn small-text forgot-link" onClick=${forgot}>Forgot your password?</button>
      ${showResend ? null : html`<button type="button" class="link-btn small-text" onClick=${() => setAskResend(true)}>Didn’t get a confirmation email?</button>`}
    </div>` : null}
    <button class="btn btn-primary btn-lg btn-block" disabled=${busy || !handle || !password}>${busy ? 'Logging in…' : 'Log in'}</button>
    <p class="center muted">New here? <a class="link" href=${'signup' + carry(adding, next)}>Create an account</a></p>
    ${REMOTE ? null : html`<p class="center muted small-text">Demo mode: accounts live in this browser only, so there’s no password reset — keep your password somewhere safe.</p>`}
  </form>`;
}

function SignupForm({ adding, next }) {
  const [name, setName] = useState('');
  const [handle, setHandle] = useState('');
  const [email, setEmail] = useState('');
  const [touched, setTouched] = useState(false);
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [avatar, setAvatar] = useState(() => randomAvatar());
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState(null);
  const [again, setAgain] = useState(0); // when you can ask again
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (again <= now) return undefined; const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id); }, [again, now]);
  const sendAgain = async () => {
    try { await resendConfirmation(sentTo); toast('Sent a new link', { icon: 'mail' }); setAgain(Date.now() + 60000); setNow(Date.now()); } catch (err) { errorToast(err); }
  };
  const suggested = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 20);
  const eff = touched ? handle : (suggested.length >= 3 ? suggested : handle);
  const handleErr = eff ? validateHandle(eff) : null;
  const pwErr = password && password.length < 6 ? 'At least 6 characters' : null;
  const emailOk = !REMOTE || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const res = await signup({ name, handle: eff, password, avatar, email });
      if (res && res.needsConfirm) { setSentTo(res.email); setBusy(false); return; }
      navigate(next, { replace: true });
      setTimeout(() => openModal(Onboarding, {}, { size: 'md', label: 'Welcome' }), 120);
    } catch (err) { setError(err.message); }
    setBusy(false);
  };
  if (sentTo) {
    return html`<div class="auth-form">
      <${Mascot} size=${80}/>
      <h1>Confirm your email</h1>
      <p class="muted">${tx('We sent a link to {email}. Open it to finish creating {handle}, then log in.', { email: html`<strong>${raw(sentTo)}</strong>`, handle: html`<strong>${raw('@' + eff)}</strong>` })}</p>
      <a class="btn btn-primary btn-lg btn-block" href=${'login' + carry(false, next)}>Go to log in</a>
      <button class="btn btn-outline btn-lg btn-block" onClick=${sendAgain} disabled=${again > now}>${again > now ? t('Send it again in {n}s', { n: Math.ceil((again - now) / 1000) }) : t('Send it again')}</button>
      <p class="center muted small-text">No email? Check spam. The link stops working after a while, so open it soon.</p>
    </div>`;
  }
  return html`<form class="auth-form" onSubmit=${submit}>
    <h1>Create your account</h1>
    <p class="muted">${REMOTE ? 'Takes about ten seconds.' : 'Takes about ten seconds. No email needed.'}</p>
    <div class="signup-avatar">
      <button type="button" class="signup-avatar-btn" onClick=${() => setAvatar(randomAvatar())} aria-label="Shuffle avatar"><${Creature} a=${avatar} size=${84}/><span class="shuffle-badge"><${Icon} name="shuffle" size=${14}/></span></button>
      <span class="muted small-text">Tap to shuffle. You can fine-tune it later.</span>
    </div>
    <${Field} label="Display name" count=${name.length} max=${40}><input class="input" value=${name} maxLength="40" onInput=${(e) => setName(e.currentTarget.value)} placeholder="What should we call you?" autofocus required/></${Field}>
    <${Field} label="Handle" error=${eff && handleErr} hint=${eff && !handleErr ? html`<span class="ok-text"><${Icon} name="check" size=${14}/> ${t('@{handle} is available', { handle: eff })}</span>` : 'Letters, numbers and _'}>
      <div class="input-prefix"><span>@</span><input class="input" value=${eff} maxLength="20" autocapitalize="none" spellcheck="false" autocomplete="username"
        onInput=${(e) => { setTouched(true); setHandle(e.currentTarget.value.toLowerCase().replace(/[^a-z0-9_]/g, '')); }} required/></div>
    </${Field}>
    ${REMOTE ? html`<${Field} label="Email" hint="Used to log in and reset your password. Never shown publicly.">
      <input class="input" type="email" value=${email} autocomplete="email" autocapitalize="none" spellcheck="false" onInput=${(e) => setEmail(e.currentTarget.value)} required/>
    </${Field}>` : null}
    <${Field} label="Password" error=${pwErr || error}>
      <div class="input-suffix"><input class="input" type=${show ? 'text' : 'password'} value=${password} autocomplete="new-password" onInput=${(e) => setPassword(e.currentTarget.value)} required/>
      <button type="button" class="icon-btn sm" onClick=${() => setShow(!show)} aria-label=${show ? 'Hide password' : 'Show password'}><${Icon} name=${show ? 'eyeOff' : 'eye'} size=${18}/></button></div>
    </${Field}>
    <button class="btn btn-primary btn-lg btn-block" disabled=${busy || !name.trim() || !eff || !!handleErr || password.length < 6 || !emailOk}>${busy ? 'Creating…' : 'Create account'}</button>
    <p class="center muted">Already have one? <a class="link" href=${'login' + carry(adding, next)}>Log in</a></p>
    <p class="center muted small-text">${REMOTE ? 'By joining you agree to be kind. Posts you make are public.' : 'Demo mode: your account is stored only in this browser.'}</p>
  </form>`;
}

// Compact language menu for the log-in and sign-up pages.
function LanguageSelect() {
  const [pref, setPref] = useState(getLangPref());
  return html`<label class="auth-lang-label"><span class="sr-only">Language</span>
    <select value=${pref} aria-label="Language" onChange=${(e) => { const v = e.currentTarget.value; setPref(v); setLanguage(v); }}>
      <option value="auto">${t('Language')}: ${t('Auto')}</option>
      ${LANGUAGES.map((l) => html`<option value=${l.code}>${raw(l.name)}</option>`)}
    </select></label>`;
}

export function Onboarding({ layerId }) {
  const [step, setStep] = useState(0);
  const [app, setApp] = useState(loadDeviceAppearance);
  const [boards] = useState(() => Object.values(state.db.boards).filter((b) => b.postPolicy !== 'staff').sort((a, b) => subscriberCount(b) - subscriberCount(a)).slice(0, 6));
  const [, redraw] = useState(0);
  const [people] = useState(() => suggestedUsers(5));
  const pick = (patch) => { const next = applyAppearance({ ...app, ...patch, customized: true }); setApp(next); saveAppearance(next); };
  // Skip the boards step while there are none to subscribe to.
  const steps = ['vibe', boards.length ? 'boards' : null, people.length ? 'people' : null].filter(Boolean);
  const titles = { vibe: 'Pick a vibe', boards: 'Pick some boards', people: 'Follow some people' };
  const subbed = (b) => !!(me() && b.subscribers[me().id]);
  const cur = steps[step];
  const last = step >= steps.length - 1;
  return html`<div class="onboarding">
    <div class="ob-progress">${steps.map((_, i) => html`<span class=${cx(i <= step && 'on')}></span>`)}</div>
    <h2>${titles[cur]}</h2>
    ${cur === 'vibe' ? html`<div>
      <p class="muted">You can change this any time in Settings → Appearance.</p>
      <div class="theme-grid compact">${Object.entries(THEMES).map(([id, t]) => html`<button type="button" class=${cx('theme-dot', (t.dark ? app.dark === id && app.mode === 'dark' : app.light === id && app.mode !== 'dark') && 'on')}
        style=${{ background: t.bg, borderColor: t.border }} onClick=${() => pick(t.dark ? { dark: id, mode: 'dark' } : { light: id, mode: 'light' })} title=${t.name}>
        <span style=${{ background: t.accent }}></span><em style=${{ color: t.text }}>${t.name}</em></button>`)}</div>
    </div>` : null}
    ${cur === 'boards' ? html`<div class="ob-list">${boards.map((b) => html`<div class="ob-row">
      <${Pic} item=${b} size=${40}/><div class="ob-row-main"><strong>${raw(b.name)}</strong><span class="muted small-text">${raw('b/' + b.slug)} · ${t(subscriberCount(b) === 1 ? '{n} subscriber' : '{n} subscribers', { n: compact(subscriberCount(b)) })}</span></div>
      <button class=${cx('btn btn-sm', subbed(b) ? 'btn-outline' : 'btn-primary')} onClick=${() => { try { toggleSubscribe(b.id); redraw((x) => x + 1); } catch (e) { errorToast(e); } }}>${subbed(b) ? 'Subscribed' : 'Subscribe'}</button>
    </div>`)}</div>` : null}
    ${cur === 'people' ? html`<div class="ob-list">${people.map((p) => html`<div class="ob-row">
      <${Avatar} user=${p} size=${40} link=${false}/><div class="ob-row-main"><strong>${raw(p.name)}</strong><span class="muted small-text">${raw(p.bio)}</span></div><${FollowButton} user=${p} small/>
    </div>`)}</div>` : null}
    <div class="ob-foot">
      <button class="btn btn-ghost" onClick=${() => closeLayer(layerId)}>Skip</button>
      <button class="btn btn-primary" onClick=${() => (!last ? setStep(step + 1) : (closeLayer(layerId), toast('You’re all set!', { icon: 'sparkle' })))}>${!last ? 'Next' : 'Done'}</button>
    </div>
  </div>`;
}
