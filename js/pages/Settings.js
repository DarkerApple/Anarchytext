import { html, raw, useState, useEffect, useRef } from '../lib.js';
import { Icon } from '../icons.js';
import { PageHeader, Segmented, Toggle, Field, cx, Empty, Avatar, UserRow, Mascot } from '../components/common.js';
import { PostCard } from '../components/PostCard.js';
import { navigate } from '../router.js';
import {
  state, me, prefs, updatePrefs, saveAppearance, setMutedWords, toggleMute, toggleBlock, getUser, changePassword,
  changeHandle, deleteAccount, logout, sessionAccounts, switchAccount, exportData, importData, resetEverything,
  validateHandle, storage, flushSave, REMOTE,
} from '../store.js';
import { useRoute } from '../router.js';
import { THEMES, FONTS, ACCENT_SWATCHES, applyAppearance, loadDeviceAppearance, themeVars, DEFAULT_APPEARANCE, fontStack, previewFonts } from '../themes.js';
import { toast, errorToast, confirmDialog } from '../ui.js';
import { downloadText, compact } from '../utils.js';
import { useTitle } from './util.js';
import { LANGUAGES, getLangPref, setLanguage, deviceLanguage, locale } from '../i18n.js';
import { t } from '../lib.js';

const SECTIONS = [
  { id: 'account', label: 'Account', icon: 'user', desc: 'Handle, password, accounts on this device' },
  { id: 'appearance', label: 'Appearance', icon: 'palette', desc: 'Themes, colors, fonts and layout' },
  { id: 'language', label: 'Language', icon: 'globe', desc: 'Language, dates and numbers' },
  { id: 'content', label: 'Content & safety', icon: 'shield', desc: 'NSFW, muted words, muted & blocked accounts' },
  { id: 'notifications', label: 'Notifications', icon: 'bell', desc: 'Choose what you hear about' },
  { id: 'demo', label: 'Demo community', icon: 'bot', desc: 'Let demo accounts react to your activity' },
  { id: 'data', label: 'Your data', icon: 'database', desc: 'Backup, restore and storage' },
  { id: 'shortcuts', label: 'Keyboard shortcuts', icon: 'keyboard', desc: 'Move faster on desktop' },
  { id: 'about', label: 'About', icon: 'info', desc: 'How Anarchytext works' },
];

// The demo-community section only makes sense in the offline demo.
const visibleSections = () => SECTIONS.filter((x) => !(REMOTE && x.id === 'demo'))
  .map((x) => (REMOTE && x.id === 'account' ? { ...x, desc: 'Handle, email and password' } : REMOTE && x.id === 'data' ? { ...x, desc: 'Download your data, where it lives' } : x));

export function SettingsPage({ section }) {
  const s = visibleSections().find((x) => x.id === section);
  useTitle(s ? s.label : 'Settings');
  if (!s) {
    return html`<div>
      <${PageHeader} title="Settings"/>
      <nav class="settings-list">
        ${visibleSections().map((x) => html`<a class="settings-link" href=${'settings/' + x.id}>
          <span class="settings-icon"><${Icon} name=${x.icon} size=${20}/></span>
          <span class="settings-text"><span class="settings-label">${x.label}</span><span class="settings-desc">${x.desc}</span></span>
          <${Icon} name="chevronRight" size=${18}/>
        </a>`)}
      </nav>
    </div>`;
  }
  const Body = { account: AccountSettings, appearance: AppearanceSettings, language: LanguageSettings, content: ContentSettings, notifications: NotifSettings, demo: DemoSettings, data: DataSettings, shortcuts: Shortcuts, about: About }[s.id];
  return html`<div class="settings-page">
    <${PageHeader} title=${s.label} backTo="settings"/>
    <div class="settings-body"><${Body}/></div>
  </div>`;
}

function NeedLogin({ what }) {
  return html`<${Empty} title=${t('Log in to change {what}', { what: t(what) })} action=${html`<a class="btn btn-primary" href="login">Log in</a>`}/>`;
}

// ------------------------------------------------------------ account ---
function AccountSettings() {
  const u = me();
  const route = useRoute();
  const recovering = REMOTE && (state.recovery || route.query.recovery === '1');
  const [handle, setHandle] = useState(u?.handle || '');
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [delPw, setDelPw] = useState('');
  if (!u) return html`<${NeedLogin} what="your account"/>`;
  const handleErr = handle !== u.handle ? validateHandle(handle, u.id) : null;
  const others = sessionAccounts().filter((a) => a.id !== u.id);
  return html`<div class="stack">
    <section class="card pad">
      <div class="row-gap"><${Avatar} user=${u} size=${48} link=${false}/><div><strong>${raw(u.name)}</strong><div class="muted">${raw('@' + u.handle)}</div></div></div>
      <a class="btn btn-outline btn-sm mt" href=${'u/' + u.handle}>View profile</a>
    </section>
    <section class="card pad">
      <h2 class="card-title">Handle</h2>
      <${Field} error=${handleErr} hint="3–20 characters: letters, numbers and _">
        <div class="input-prefix"><span>@</span><input class="input" value=${handle} maxLength="20" onInput=${(e) => setHandle(e.currentTarget.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))}/></div>
      </${Field}>
      <button class="btn btn-primary btn-sm" disabled=${handle === u.handle || !!handleErr} onClick=${() => { try { changeHandle(handle); toast('Handle updated', { icon: 'check' }); } catch (e) { errorToast(e); } }}>Save handle</button>
    </section>
    ${REMOTE && state.email ? html`<section class="card pad">
      <h2 class="card-title">Email</h2>
      <p>${state.email}</p>
      <p class="muted small-text">Only you can see this. It’s used to log in and to reset your password.</p>
    </section>` : null}
    <section class=${cx('card pad', recovering && state.recovery && 'highlight-card')} id="password">
      <h2 class="card-title">${recovering && state.recovery ? 'Choose a new password' : 'Password'}</h2>
      ${recovering && state.recovery ? null : html`<${Field} label="Current password"><input class="input" type="password" autocomplete="current-password" value=${cur} onInput=${(e) => setCur(e.currentTarget.value)}/></${Field}>`}
      <${Field} label="New password" hint="At least 6 characters"><input class="input" type="password" autocomplete="new-password" value=${next} onInput=${(e) => setNext(e.currentTarget.value)}/></${Field}>
      <button class="btn btn-primary btn-sm" disabled=${(!cur && !(recovering && state.recovery)) || next.length < 6} onClick=${async () => { try { await changePassword(cur, next); setCur(''); setNext(''); toast('Password changed', { icon: 'lock' }); } catch (e) { errorToast(e); } }}>${recovering && state.recovery ? 'Save new password' : 'Change password'}</button>
    </section>
    ${REMOTE ? html`<section class="card pad">
      <h2 class="card-title">Session</h2>
      <button class="btn btn-outline btn-sm" onClick=${() => { logout(); toast('Logged out', { icon: 'logout' }); navigate('./', { replace: true }); }}><${Icon} name="logout" size=${16}/> Log out</button>
    </section>` : html`<section class="card pad">
      <h2 class="card-title">Accounts on this device</h2>
      ${others.length ? others.map((a) => html`<${UserRow} user=${a} sub=${null} action=${html`<button class="btn btn-outline btn-sm" onClick=${() => { switchAccount(a.id); toast(t('Switched to @{handle}', { handle: a.handle }), { icon: 'userCheck' }); }}>Switch</button>`}/>`) : html`<p class="muted small-text">Only this account is signed in here.</p>`}
      <div class="row-gap mt">
        <a class="btn btn-soft btn-sm" href="login?add=1"><${Icon} name="userPlus" size=${16}/> Add account</a>
        <button class="btn btn-outline btn-sm" onClick=${() => { logout(); toast('Logged out', { icon: 'logout' }); navigate('./', { replace: true }); }}><${Icon} name="logout" size=${16}/> Log out</button>
      </div>
    </section>`}
    <section class="card pad danger-zone">
      <h2 class="card-title">Delete account</h2>
      <p class="muted small-text">${REMOTE ? 'Removes your profile, posts, threads, comments and votes for good. This can’t be undone.' : 'Removes your profile, posts, threads, comments and votes from this browser. This can’t be undone.'}</p>
      <${Field} label="Confirm with your password"><input class="input" type="password" value=${delPw} onInput=${(e) => setDelPw(e.currentTarget.value)}/></${Field}>
      <button class="btn btn-danger btn-sm" disabled=${!delPw} onClick=${async () => {
        if (await confirmDialog({ title: 'Delete your account?', body: 'Everything you made will be removed.', confirm: 'Delete forever', danger: true })) {
          try { await deleteAccount(delPw); toast('Account deleted', { icon: 'trash' }); navigate('./', { replace: true }); } catch (e) { errorToast(e); }
        }
      }}>Delete account</button>
    </section>
  </div>`;
}

// ------------------------------------------------------------ appearance ---
function ThemeSwatch({ id, t, on, onPick }) {
  const v = themeVars(t);
  return html`<button type="button" class=${cx('theme-card', on && 'on')} onClick=${() => onPick(id)} aria-pressed=${on} style=${{ background: t.bg, color: t.text, borderColor: on ? v['--accent'] : t.border }}>
    <span class="theme-mini" style=${{ background: t.surface, borderColor: t.border }}>
      <span class="tm-dot" style=${{ background: t.accent }}></span>
      <span class="tm-lines"><span style=${{ background: t.text, opacity: 0.8 }}></span><span style=${{ background: t.text2, opacity: 0.6 }}></span></span>
      <span class="tm-btn" style=${{ background: t.accent }}></span>
    </span>
    <span class="theme-name">${t.name}</span>
    ${on ? html`<span class="theme-check" style=${{ background: t.accent, color: v['--on-accent'] }}><${Icon} name="check" size=${12} stroke=${3}/></span>` : null}
  </button>`;
}

// Stay on Auto only if the picked theme is the one Auto is showing right now;
// otherwise switch modes so the choice is visible immediately.
const systemDark = () => window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
const keepAuto = (app, pickedDark) => app.mode === 'system' && systemDark() === pickedDark;

function AppearanceSettings() {
  const [app, setApp] = useState(loadDeviceAppearance);
  useEffect(() => { previewFonts(); }, []);
  const set = (patch) => {
    const next = applyAppearance({ ...app, ...patch, customized: true });
    setApp(next);
    saveAppearance(next);
    document.documentElement.dataset.cute = next.cute ? 'on' : 'off';
  };
  const lights = Object.entries(THEMES).filter(([, t]) => !t.dark);
  const darks = Object.entries(THEMES).filter(([, t]) => t.dark);
  const sample = state.db.posts.p08 ? 'p08' : Object.keys(state.db.posts)[0];
  return html`<div class="stack">
    <section class="appearance-preview card">
      ${sample ? html`<${PostCard} postId=${sample} hideActions=${false}/>` : null}
    </section>
    <section class="card pad">
      <h2 class="card-title">Mode</h2>
      <${Segmented} value=${app.mode} onChange=${(v) => set({ mode: v })} label="Color mode"
        options=${[{ value: 'light', label: 'Light', icon: 'sun' }, { value: 'dark', label: 'Dark', icon: 'moon' }, { value: 'system', label: 'Auto', icon: 'monitor' }]}/>
      <h3 class="sub-title">Light theme</h3>
      <div class="theme-grid">${lights.map(([id, t]) => html`<${ThemeSwatch} key=${id} id=${id} t=${t} on=${app.light === id} onPick=${(v) => set({ light: v, mode: keepAuto(app, false) ? 'system' : 'light' })}/>`)}</div>
      <h3 class="sub-title">Dark theme</h3>
      <div class="theme-grid">${darks.map(([id, t]) => html`<${ThemeSwatch} key=${id} id=${id} t=${t} on=${app.dark === id} onPick=${(v) => set({ dark: v, mode: keepAuto(app, true) ? 'system' : 'dark' })}/>`)}</div>
    </section>
    <section class="card pad">
      <h2 class="card-title">Accent color</h2>
      <div class="swatches">
        <button type="button" class=${cx('swatch theme-default', !app.accent && 'on')} onClick=${() => set({ accent: null })} title="Theme default" aria-label="Theme default"><${Icon} name="palette" size=${14}/></button>
        ${ACCENT_SWATCHES.map((c) => html`<button type="button" class=${cx('swatch', app.accent === c && 'on')} style=${{ background: c }} onClick=${() => set({ accent: c })} aria-label=${t('Color {c}', { c })}></button>`)}
        <label class="swatch custom" title="Pick any color" style=${{ background: app.accent && !ACCENT_SWATCHES.includes(app.accent) ? app.accent : undefined }}>
          <input type="color" value=${app.accent || '#ec5f93'} onInput=${(e) => set({ accent: e.currentTarget.value })} aria-label="Custom accent"/>
          ${app.accent && !ACCENT_SWATCHES.includes(app.accent) ? null : html`<${Icon} name="plus" size=${14}/>`}
        </label>
      </div>
      <p class="field-hint">Text on top of your accent is adjusted automatically so it stays readable.</p>
    </section>
    <section class="card pad">
      <h2 class="card-title">Font</h2>
      <div class="font-grid">${Object.entries(FONTS).map(([id, f]) => html`<button type="button" class=${cx('font-card', app.font === id && 'on')} onClick=${() => set({ font: id })} style=${{ fontFamily: fontStack(f), fontSize: (f.scale || 1) + 'em' }}>
        <span class="font-aa">Aa 가</span><span class="font-name">${f.name}</span><span class="muted small-text">${f.sample}</span></button>`)}</div>
      <div class="toggle-row">
        <span class="toggle-text"><span class="toggle-label">Text size</span><span class="toggle-desc">${app.textSize}px</span></span>
        <div class="range-wrap"><span class="small-text">A</span><input type="range" min="13" max="19" step="1" value=${app.textSize} onInput=${(e) => set({ textSize: Number(e.currentTarget.value) })} aria-label="Text size"/><span>A</span></div>
      </div>
    </section>
    <section class="card pad">
      <h2 class="card-title">Shape & layout</h2>
      <div class="toggle-row"><span class="toggle-text"><span class="toggle-label">Corners</span></span>
        <${Segmented} small value=${app.radius} onChange=${(v) => set({ radius: v })} options=${[{ value: 'sharp', label: 'Crisp' }, { value: 'soft', label: 'Soft' }, { value: 'bubbly', label: 'Bubbly' }]}/></div>
      <div class="toggle-row"><span class="toggle-text"><span class="toggle-label">Density</span></span>
        <${Segmented} small value=${app.density} onChange=${(v) => set({ density: v })} options=${[{ value: 'comfy', label: 'Comfy' }, { value: 'compact', label: 'Compact' }]}/></div>
      <div class="toggle-row"><span class="toggle-text"><span class="toggle-label">Thread lists</span><span class="toggle-desc">Cards with previews, compact rows, or a classic table</span></span>
        <${Segmented} small value=${app.threadView} onChange=${(v) => set({ threadView: v })} options=${[{ value: 'cards', label: 'Card' }, { value: 'compact', label: 'Compact' }, { value: 'table', label: 'Table' }]}/></div>
      <div class="toggle-row"><span class="toggle-text"><span class="toggle-label">Animations</span></span>
        <${Segmented} small value=${app.motion} onChange=${(v) => set({ motion: v })} options=${[{ value: 'system', label: 'Auto' }, { value: 'full', label: 'On' }, { value: 'reduce', label: 'Less' }]}/></div>
      <${Toggle} checked=${app.navLabels} onChange=${(v) => set({ navLabels: v })} label="Labels in the bottom bar" desc="On phones"/>
      <${Toggle} checked=${app.cute} onChange=${(v) => set({ cute: v })} label="Mascot in empty states" desc="Turn off for a plainer look"/>
    </section>
    <button class="btn btn-ghost" onClick=${() => { const d = applyAppearance({ ...DEFAULT_APPEARANCE }); setApp(d); saveAppearance(d); document.documentElement.dataset.cute = 'on'; toast('Appearance reset', { icon: 'refresh' }); }}>Reset to defaults</button>
  </div>`;
}

// ----------------------------------------------------------- language ---
export function LanguageList({ onDone }) {
  const [pref, setPref] = useState(getLangPref());
  const [busy, setBusy] = useState(null);
  const device = LANGUAGES.find((l) => l.code === deviceLanguage());
  const pick = async (code) => {
    if (busy) return;
    setPref(code);
    setBusy(code);
    await setLanguage(code);
    setBusy(null);
    onDone && onDone(code);
  };
  const row = (code, name, sub) => html`<button type="button" role="radio" aria-checked=${pref === code} class=${cx('lang-row', pref === code && 'on')} onClick=${() => pick(code)} lang=${code === 'auto' ? undefined : code}>
    <span class="lang-text"><span class="lang-name">${name}</span>${sub ? html`<span class="lang-sub">${sub}</span>` : null}</span>
    ${busy === code ? html`<span class="spinner small"></span>` : pref === code ? html`<${Icon} name="check" size=${18}/>` : null}
  </button>`;
  return html`<div class="lang-list" role="radiogroup" aria-label="Language">
    ${row('auto', t('Same as this device'), device ? device.name : 'English')}
    ${LANGUAGES.map((l) => row(l.code, raw(l.name), l.en ? raw(l.en) : null))}
  </div>`;
}

function LanguageSettings() {
  return html`<div class="stack">
    <section class="card pad">
      <h2 class="card-title">Language</h2>
      <p class="field-hint">Menus, buttons, dates and numbers follow this setting. Posts and threads stay in the language people wrote them in.</p>
      <${LanguageList}/>
    </section>
    <p class="muted small-text center">Saved on this device.</p>
  </div>`;
}

// ------------------------------------------------------------ content ---
function ContentSettings() {
  const u = me();
  const [word, setWord] = useState('');
  if (!u) return html`<${NeedLogin} what="content settings"/>`;
  const p = prefs();
  const setNsfw = async (v) => {
    if (v === 'show' && !(await confirmDialog({ title: 'Show NSFW content?', body: 'Confirm you are 18 or older. NSFW threads and sensitive media will be shown without a blur.', confirm: 'I’m 18+' }))) return;
    updatePrefs({ nsfw: v });
  };
  const addWord = () => {
    const w = word.trim().toLowerCase();
    if (!w || u.mutedWords.includes(w)) { setWord(''); return; }
    setMutedWords([...u.mutedWords, w]);
    setWord('');
  };
  return html`<div class="stack">
    <section class="card pad">
      <h2 class="card-title">NSFW & sensitive media</h2>
      <${Segmented} value=${p.nsfw} onChange=${setNsfw} label="NSFW content" options=${[{ value: 'blur', label: 'Blur' }, { value: 'show', label: 'Show' }, { value: 'hide', label: 'Hide' }]}/>
      <p class="field-hint">${p.nsfw === 'blur' ? 'NSFW threads and sensitive images are blurred until you tap them.' : p.nsfw === 'show' ? 'Everything is shown as-is.' : 'NSFW threads are hidden from lists entirely.'}</p>
    </section>
    <section class="card pad">
      <h2 class="card-title">Muted words</h2>
      <p class="muted small-text">Posts, threads and comments containing these are hidden from your feeds.</p>
      <div class="row-gap"><input class="input" value=${word} maxLength="40" placeholder="Add a word or phrase" onInput=${(e) => setWord(e.currentTarget.value)} onKeyDown=${(e) => { if (e.key === 'Enter') addWord(); }}/><button class="btn btn-soft btn-sm" onClick=${addWord}>Mute</button></div>
      <div class="chip-row wrap mt-sm">${u.mutedWords.map((w) => html`<span class="tag-chip">${raw(w)}<button aria-label=${t('Unmute {word}', { word: w })} onClick=${() => setMutedWords(u.mutedWords.filter((x) => x !== w))}><${Icon} name="x" size=${12}/></button></span>`)}</div>
    </section>
    <section class="card pad">
      <h2 class="card-title">Muted accounts</h2>
      ${u.muted.length ? u.muted.map(getUser).filter(Boolean).map((m) => html`<${UserRow} user=${m} sub=${null} action=${html`<button class="btn btn-outline btn-sm" onClick=${() => toggleMute(m.id)}>Unmute</button>`}/>`) : html`<p class="muted small-text">No muted accounts.</p>`}
    </section>
    <section class="card pad">
      <h2 class="card-title">Blocked accounts</h2>
      ${u.blocked.length ? u.blocked.map(getUser).filter(Boolean).map((m) => html`<${UserRow} user=${m} sub=${null} action=${html`<button class="btn btn-outline btn-sm" onClick=${() => toggleBlock(m.id)}>Unblock</button>`}/>`) : html`<p class="muted small-text">No blocked accounts.</p>`}
    </section>
    <section class="card pad">
      <h2 class="card-title">Threads per page</h2>
      <${Segmented} value=${p.pageSize} onChange=${(v) => updatePrefs({ pageSize: v })} options=${[{ value: 20, label: '20' }, { value: 30, label: '30' }, { value: 50, label: '50' }]}/>
    </section>
  </div>`;
}

function NotifSettings() {
  const u = me();
  if (!u) return html`<${NeedLogin} what="notification settings"/>`;
  const n = prefs().notif;
  const set = (k, v) => updatePrefs({ notif: { ...n, [k]: v } });
  const rows = [['like', 'Likes'], ['repost', 'Reposts'], ['reply', 'Replies'], ['quote', 'Quotes'], ['mention', 'Mentions'], ['follow', 'New followers'], ['comment', 'Comments on your threads'], ['vote', 'Upvotes on your threads'], ['club', 'New subscribers to your boards']];
  return html`<section class="card pad">${rows.map(([k, l]) => html`<${Toggle} checked=${n[k] !== false} onChange=${(v) => set(k, v)} label=${l}/>`)}</section>`;
}

function DemoSettings() {
  const u = me();
  return html`<div class="stack">
    <section class="card pad">
      <p>Anarchytext runs entirely in your browser, so the other people you see are demo accounts. With this on, they’ll occasionally like your posts, upvote your threads and follow you back — handy for trying notifications and the Best tab.</p>
      ${u ? html`<${Toggle} checked=${prefs().demo} onChange=${(v) => updatePrefs({ demo: v })} label="Demo accounts react to me"/>` : html`<p class="muted">Log in to change this.</p>`}
    </section>
    <section class="card pad">
      <h2 class="card-title">Try multiple accounts</h2>
      <p class="muted small-text">Create a second account and switch between them from the account menu to see real replies, mentions and follows between people.</p>
      <a class="btn btn-soft btn-sm" href="signup">Create another account</a>
    </section>
  </div>`;
}

function RemoteDataSettings() {
  const u = me();
  return html`<div class="stack">
    <section class="card pad">
      <h2 class="card-title">Where your data lives</h2>
      <p class="muted small-text">Your profile, posts, threads, comments and images are stored on Anarchytext’s server so everyone sees the same site on any device. Posts, threads, comments, likes and follows are public. Your email, bookmarks, muted words, mutes, blocks, poll and vote choices are private to you.</p>
    </section>
    ${u ? html`<section class="card pad">
      <h2 class="card-title">Download my data</h2>
      <p class="muted small-text">A JSON file with your profile and everything you’ve written.</p>
      <button class="btn btn-primary btn-sm" onClick=${() => { downloadText(`anarchytext-${u.handle}-${new Date().toISOString().slice(0, 10)}.json`, exportData()); toast('Download started', { icon: 'download' }); }}><${Icon} name="download" size=${16}/> Download</button>
    </section>` : null}
    <section class="card pad">
      <h2 class="card-title">This device</h2>
      <p class="muted small-text">Theme and layout choices are also remembered on this device so the site looks right before you log in.</p>
    </section>
  </div>`;
}

function DataSettings() {
  if (REMOTE) return html`<${RemoteDataSettings}/>`;
  const [usage, setUsage] = useState(null);
  const fileRef = useRef();
  useEffect(() => { storage.estimateUsage().then(setUsage); }, []);
  const doExport = () => {
    flushSave();
    downloadText(`anarchytext-backup-${new Date().toISOString().slice(0, 10)}.json`, exportData());
    toast('Backup downloaded', { icon: 'download' });
  };
  const doImport = async (file) => {
    if (!file) return;
    if (!(await confirmDialog({ title: 'Restore from backup?', body: 'This replaces everything currently stored in this browser.', confirm: 'Restore', danger: true }))) return;
    try { await importData(await file.text()); toast('Backup restored', { icon: 'check' }); navigate('./', { replace: true }); } catch (e) { errorToast(e); }
  };
  const counts = { users: Object.values(state.db.users).filter((x) => !x.demo).length, posts: Object.keys(state.db.posts).length, threads: Object.keys(state.db.threads).length, images: state.media.size };
  return html`<div class="stack">
    <section class="card pad">
      <h2 class="card-title">Where your data lives</h2>
      <p class="muted small-text">There is no server. Accounts, posts, threads and images are saved in this browser (${storage.backend === 'indexeddb' ? 'IndexedDB' : storage.backend === 'localstorage' ? 'localStorage' : 'memory only — nothing will be saved'}). Clearing site data or using a different browser starts fresh, so export a backup if something matters to you.</p>
      <div class="stat-row">
        <span><strong>${counts.users}</strong> local accounts</span><span><strong>${counts.posts}</strong> posts</span><span><strong>${counts.threads}</strong> threads</span><span><strong>${counts.images}</strong> images</span>
      </div>
      ${usage ? html`<p class="muted small-text">${t('Using about {used} KB of {total} MB available.', { used: Math.round((usage.usage || 0) / 1024).toLocaleString(locale()), total: Math.round((usage.quota || 0) / 1048576).toLocaleString(locale()) })}</p>` : null}
    </section>
    <section class="card pad">
      <h2 class="card-title">Backup & restore</h2>
      <div class="row-gap wrap">
        <button class="btn btn-primary btn-sm" onClick=${doExport}><${Icon} name="download" size=${16}/> Export backup</button>
        <button class="btn btn-outline btn-sm" onClick=${() => fileRef.current.click()}><${Icon} name="upload" size=${16}/> Restore backup</button>
        <input ref=${fileRef} type="file" accept="application/json,.json" hidden onChange=${(e) => { doImport(e.currentTarget.files[0]); e.currentTarget.value = ''; }}/>
      </div>
      <p class="field-hint">Backups are JSON files you can move to another browser or device.</p>
    </section>
    <section class="card pad">
      <h2 class="card-title">Keep my data</h2>
      <p class="muted small-text">Ask the browser not to clear Anarchytext’s storage when space runs low.</p>
      <button class="btn btn-soft btn-sm" onClick=${async () => toast((await storage.requestPersistence()) ? 'Storage is now persistent' : 'The browser declined (it may decide on its own later)', { icon: 'database' })}>Request persistent storage</button>
    </section>
    <section class="card pad danger-zone">
      <h2 class="card-title">Reset everything</h2>
      <p class="muted small-text">Deletes all accounts, posts and settings in this browser and restores the demo community.</p>
      <button class="btn btn-danger btn-sm" onClick=${async () => {
        if (await confirmDialog({ title: 'Reset Anarchytext?', body: 'Every account, post, thread and image in this browser will be deleted.', confirm: 'Reset everything', danger: true })) {
          await resetEverything(); toast('Fresh start!', { icon: 'sparkle' }); navigate('./', { replace: true });
        }
      }}>Reset all data</button>
    </section>
  </div>`;
}

function Shortcuts() {
  const rows = [['n', 'New post'], ['t', 'Write a thread'], ['/', 'Search'], ['g then h', 'Go home'], ['g then t', 'Go to threads'], ['g then n', 'Go to notifications'], ['g then p', 'Go to your profile'], ['g then s', 'Go to settings'], ['Ctrl + Enter', 'Send post, reply or comment'], ['Esc', 'Close dialogs and menus'], ['?', 'Show this list']];
  return html`<section class="card pad"><div class="kbd-list">${rows.map(([k, l]) => html`<div class="kbd-row"><span>${l}</span><span>${k.split(' ').map((x) => (['then', '+'].includes(x) ? html`<span class="muted small-text"> ${x} </span>` : html`<kbd>${x}</kbd>`))}</span></div>`)}</div></section>`;
}

function About() {
  return html`<div class="stack">
    <section class="card pad center">
      <${Mascot} size=${84}/>
      <h2>Anarchytext</h2>
      <p class="muted">A cozy little social space: quick posts on Home and deeper conversations in Threads.</p>
    </section>
    <section class="card pad">
      <h2 class="card-title">How it works</h2>
      <ul class="plain-list">
        ${REMOTE ? html`
        <li>Posts and threads are shared with everyone, and new posts, threads and comments appear live.</li>
        <li>Pull down (or tap the current tab again) to refresh likes and vote counts.</li>
        <li>No ads, no tracking.</li>` : html`
        <li>Demo mode: no server, no tracking. Everything is stored in your browser.</li>
        <li>Other people you see are demo accounts so the place feels lived in. You can create several real accounts on one device and switch between them.</li>
        <li>Changes from another tab show up when you refresh (pull down, or tap the current tab again).</li>`}
        <li>Installable: use “Add to Home Screen” on your phone for an app-like experience.</li>
      </ul>
    </section>
    <section class="card pad">
      <h2 class="card-title">Credits</h2>
      <p class="muted small-text">Built with Preact, htm and Supabase (MIT/Apache-2.0). Icons adapted from Lucide (ISC). Fonts: Nunito, Pretendard, Lora, Gowun Batang and Gaegu (SIL Open Font License).</p>
    </section>
  </div>`;
}
