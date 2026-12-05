// Voice call controls: the join button in a chat or game room's header, and
// the bar that stays on screen while you're in a call (who's there, who's
// talking, mute, deafen, hang up).
import { html, raw, t, useState } from '../lib.js';
import { SOUNDS } from '../sounds.js';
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
  const [board, setBoard] = useState(false);
  if (!v.joined) return null;
  const peers = v.people.length ? v.people : v.me ? [v.me] : [];
  return html`<aside class="voice-dock" aria-label=${t('Voice call')}>
    <div class="voice-top">
      <span class=${cx('voice-status', v.status === 'live' && 'live')}><${Icon} name="headphones" size=${15}/> ${v.status === 'live' ? t('Voice connected') : t('Connecting…')}</span>
      ${v.href ? html`<a class="voice-where" href=${v.href} onClick=${(e) => { e.preventDefault(); navigate(v.href); }}>${raw(v.title || t('Voice call'))}</a>` : html`<span class="voice-where">${raw(v.title)}</span>`}
    </div>
    <div class="voice-people">
      ${peers.map((p) => { const u = getUser(p.user); const st = v.stateOf(p.peer); const talking = v.speaking.has(p.peer); return html`<span key=${p.peer} class=${cx('voice-person', talking && 'talking')} title=${u ? u.name : t('Someone')}>
        ${u ? html`<${Avatar} user=${u} size=${30} link=${false}/>` : html`<span class="voice-blank"><${Icon} name="user" size=${15}/></span>`}
        ${v.bursts.filter((b) => b.peer === p.peer).map((b, i) => html`<span key=${b.id} class="voice-burst" style=${{ '--dx': ((i % 3) - 1) * 10 + 'px' }}>${raw(b.emoji)}</span>`)}
        ${st.deafened ? html`<span class="voice-flag"><${Icon} name="headphonesOff" size=${11}/></span>` : st.muted ? html`<span class="voice-flag"><${Icon} name="micOff" size=${11}/></span>` : null}
      </span>`; })}
      ${peers.length <= 1 && v.status === 'live' ? html`<span class="voice-alone muted small-text">${t('Waiting for others to join…')}</span>` : null}
    </div>
    ${board ? html`<div class="voice-board" role="group" aria-label=${t('Soundboard')}>
      ${SOUNDS.map((s) => html`<button key=${s.id} class="voice-sfx" onClick=${() => v.sound(s.id)} title=${t(s.name)}><span>${raw(s.emoji)}</span><span class="voice-sfx-name">${t(s.name)}</span></button>`)}
      <label class="voice-board-opt"><input type="checkbox" checked=${v.soundsOn} onChange=${(e) => v.setSoundsOn(e.currentTarget.checked)}/> ${t('Play sounds from others')}</label>
    </div>` : null}
    <div class="voice-actions">
      <button class=${cx('voice-act', v.muted && 'off')} onClick=${() => v.setMuted(!v.muted)} aria-pressed=${v.muted} aria-label=${v.muted ? t('Unmute') : t('Mute')} title=${v.muted ? t('Unmute') : t('Mute')}><${Icon} name=${v.muted ? 'micOff' : 'mic'} size=${18}/></button>
      <button class=${cx('voice-act', v.deafened && 'off')} onClick=${() => v.setDeafened(!v.deafened)} aria-pressed=${v.deafened} aria-label=${v.deafened ? t('Undeafen') : t('Deafen')} title=${v.deafened ? t('Undeafen') : t('Deafen')}><${Icon} name=${v.deafened ? 'headphonesOff' : 'headphones'} size=${18}/></button>
      <button class=${cx('voice-act', board && 'on')} onClick=${() => setBoard(!board)} aria-pressed=${board} aria-label=${t('Soundboard')} title=${t('Soundboard')}><${Icon} name="music" size=${18}/></button>
      <button class="voice-act hang" onClick=${() => v.leave()} aria-label=${t('Leave the call')} title=${t('Leave the call')}><${Icon} name="phoneOff" size=${18}/></button>
    </div>
  </aside>`;
}
