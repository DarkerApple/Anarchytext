// Voice call controls: the join button in a chat or game room's header, and
// the bar that stays on screen while you're in a call (who's there, who's
// talking, mute, deafen, hang up).
import { html, raw, t, useState } from '../lib.js';
import { SETS, soundsIn, canSay } from '../sounds.js';
import { getLang } from '../i18n.js';
import { Icon } from '../icons.js';
import { Avatar, cx } from './common.js';
import { getUser } from '../store.js';
import { navigate } from '../router.js';
import { errorToast } from '../ui.js';
import { voice, useVoice, useVoicePeople } from '../voice.js';

export function VoiceButton({ room, title, href }) {
  const v = useVoice();
  const people = useVoicePeople(room);
  const [busy, setBusy] = useState(false);
  const inIt = v.in(room);
  const n = people.length;
  const click = async () => {
    if (inIt) { v.leave(); return; }
    setBusy(true);
    try { await voice.join(room, { title, href }); } catch (e) { errorToast(e); }
    setBusy(false);
  };
  const label = inIt ? t('Leave the call') : n ? t('Join the call ({n} in it)', { n }) : t('Start a call');
  return html`<button class=${cx('icon-btn voice-btn', inIt && 'on', n && !inIt && 'live')} aria-label=${label} title=${label} onClick=${click} disabled=${busy}>
    <${Icon} name=${inIt ? 'phoneOff' : 'headphones'} size=${20}/>${n && !inIt ? html`<span class="voice-count">${raw(String(n))}</span>` : null}
  </button>`;
}

export function VoiceDock() {
  const v = useVoice();
  if (!v.joined) return null;
  if (v.big) return html`<${CallScreen} v=${v}/>`;
  const peers = v.people.length ? v.people : v.me ? [v.me] : [];
  return html`<aside class="voice-dock" aria-label=${t('Voice call')}>
    <div class="voice-top">
      <span class=${cx('voice-status', v.status === 'live' && 'live')}><${Icon} name="headphones" size=${15}/> ${v.status === 'live' ? t('Voice connected') : t('Connecting…')}</span>
      ${v.href ? html`<a class="voice-where" href=${v.href} onClick=${(e) => { e.preventDefault(); navigate(v.href); }}>${raw(v.title || t('Voice call'))}</a>` : html`<span class="voice-where">${raw(v.title)}</span>`}
    </div>
    <div class="voice-people">
      ${peers.map((p) => html`<${Person} key=${p.peer} v=${v} p=${p} size=${30}/>`)}
      ${peers.length <= 1 && v.status === 'live' ? html`<span class="voice-alone muted small-text">${t('Waiting for others to join…')}</span>` : null}
    </div>
    <div class="voice-actions">
      <${Controls} v=${v}/>
      <button class="voice-act" onClick=${() => openBig(v)} aria-label=${t('Full screen (soundboard)')} title=${t('Full screen (soundboard)')}><${Icon} name="maximize" size=${18}/></button>
      <button class="voice-act hang" onClick=${() => v.leave()} aria-label=${t('Leave the call')} title=${t('Leave the call')}><${Icon} name="phoneOff" size=${18}/></button>
    </div>
  </aside>`;
}

function Person({ v, p, size, named }) {
  const u = getUser(p.user);
  const st = v.stateOf(p.peer);
  const talking = v.speaking.has(p.peer);
  return html`<span class=${cx('voice-person', talking && 'talking', named && 'tile')} title=${u ? u.name : t('Someone')}>
    <span class="voice-face">
      ${u ? html`<${Avatar} user=${u} size=${size} link=${false}/>` : html`<span class="voice-blank" style=${{ width: size + 'px', height: size + 'px' }}><${Icon} name="user" size=${Math.round(size / 2)}/></span>`}
      ${v.bursts.filter((b) => b.peer === p.peer).map((b, i) => html`<span key=${b.id} class="voice-burst" style=${{ '--dx': ((i % 3) - 1) * 10 + 'px' }}>${raw(b.emoji)}</span>`)}
      ${st.deafened ? html`<span class="voice-flag"><${Icon} name="headphonesOff" size=${11}/></span>` : st.muted ? html`<span class="voice-flag"><${Icon} name="micOff" size=${11}/></span>` : null}
    </span>
    ${named ? html`<span class="voice-name">${raw(u ? u.name : t('Someone'))}</span>` : null}
  </span>`;
}

function Controls({ v }) {
  return html`
    <button class=${cx('voice-act', v.muted && 'off')} onClick=${() => v.setMuted(!v.muted)} aria-pressed=${v.muted} aria-label=${v.muted ? t('Unmute') : t('Mute')} title=${v.muted ? t('Unmute') : t('Mute')}><${Icon} name=${v.muted ? 'micOff' : 'mic'} size=${18}/></button>
    <button class=${cx('voice-act', v.deafened && 'off')} onClick=${() => v.setDeafened(!v.deafened)} aria-pressed=${v.deafened} aria-label=${v.deafened ? t('Undeafen') : t('Deafen')} title=${v.deafened ? t('Undeafen') : t('Deafen')}><${Icon} name=${v.deafened ? 'headphonesOff' : 'headphones'} size=${18}/></button>`;
}

// The call, full screen: everyone big, and the soundboard (sounds can only
// be sent from here). Uses the browser's full screen where it can.
function openBig(v) {
  v.setBig(true);
  const el = document.documentElement;
  if (el.requestFullscreen && !document.fullscreenElement) el.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
}
function closeBig(v) {
  v.setBig(false);
  if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
}
// Leaving the browser's full screen (Esc) closes the full-screen call too.
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && voice.big) voice.setBig(false); });

function CallScreen({ v }) {
  const [tab, setTab] = useState(() => (getLang() === 'ko' ? 'ko' : 'meme'));
  const peers = v.people.length ? v.people : v.me ? [v.me] : [];
  return html`<section class="voice-screen" role="dialog" aria-modal="true" aria-label=${t('Voice call')}>
    <header class="voice-screen-head">
      <span class=${cx('voice-status', v.status === 'live' && 'live')}><${Icon} name="headphones" size=${16}/> ${v.status === 'live' ? t('Voice connected') : t('Connecting…')}</span>
      <strong>${raw(v.title || t('Voice call'))}</strong>
      <button class="icon-btn" onClick=${() => closeBig(v)} aria-label=${t('Exit full screen')} title=${t('Exit full screen')}><${Icon} name="x" size=${22}/></button>
    </header>
    <div class="voice-tiles">
      ${peers.map((p) => html`<${Person} key=${p.peer} v=${v} p=${p} size=${88} named/>`)}
      ${peers.length <= 1 && v.status === 'live' ? html`<p class="voice-alone muted">${t('Waiting for others to join…')}</p>` : null}
    </div>
    <div class="voice-tabs" role="tablist" aria-label=${t('Soundboard')}>
      ${SETS.map((x) => html`<button key=${x.id} role="tab" aria-selected=${tab === x.id} class=${cx('voice-tab', tab === x.id && 'on')} onClick=${() => setTab(x.id)}>${x.lang ? raw(x.name) : t(x.name)}</button>`)}
    </div>
    <div class="voice-board" role="group" aria-label=${t('Soundboard')}>
      ${soundsIn(tab).map((s) => html`<button key=${s.id} class="voice-sfx" onClick=${() => v.sound(s.id)} title=${s.set ? s.name : t(s.name)}><span>${raw(s.emoji)}</span><span class="voice-sfx-name">${s.set ? raw(s.name) : t(s.name)}</span></button>`)}
      ${tab === 'ko' && !canSay('ko') ? html`<p class="voice-board-note">${t('This device has no Korean voice, so you won’t hear these here (others can).')}</p>` : null}
      <label class="voice-board-opt"><input type="checkbox" checked=${v.soundsOn} onChange=${(e) => v.setSoundsOn(e.currentTarget.checked)}/> ${t('Play sounds from others')}</label>
    </div>
    <div class="voice-actions big">
      <${Controls} v=${v}/>
      <button class="voice-act" onClick=${() => closeBig(v)} aria-label=${t('Exit full screen')} title=${t('Exit full screen')}><${Icon} name="minus" size=${18}/></button>
      <button class="voice-act hang" onClick=${() => { closeBig(v); v.leave(); }} aria-label=${t('Leave the call')} title=${t('Leave the call')}><${Icon} name="phoneOff" size=${18}/></button>
    </div>
  </section>`;
}
