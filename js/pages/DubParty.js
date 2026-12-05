// An Overdub party: lobby (everyone drops the same pack, the host casts the
// characters), recording (everyone at once, then the green room), the
// premiere together, the vote for the best voice, and the results.
import { html, raw, t, tx, useState, useEffect } from '../lib.js';
import { Icon } from '../icons.js';
import { PageHeader, Spinner, Avatar, Empty, cx } from '../components/common.js';
import { me, getUser, state } from '../store.js';
import { useRoute } from '../router.js';
import { toast, errorToast, shareLink } from '../ui.js';
import { VoiceButton } from '../components/Voice.js';
import { closePack, loadTr, saveTr, searchUrl } from '../dub.js';
import { useDubParty, dubInvite } from '../dubParty.js';
import { Drop, Booth, LineList, Premiere, KoreanCard, lineText } from './Dub.js';
import { getLang } from '../i18n.js';

const nameOf = (id) => getUser(id)?.name || t('Someone');

export function DubPartyPage({ id }) {
  const party = useDubParty(id);
  useRoute();
  const g = party.game;
  const [ko, setKo] = useState(getLang() === 'ko');
  const [editing, setEditing] = useState(false);
  const [myTr, setMyTr] = useState({});
  // When the pack changes (or you leave), let go of the old one's files.
  useEffect(() => { const p = party.pack; return () => closePack(p); }, [party.pack]);
  useEffect(() => { document.title = (party.room?.name || t('Overdub')) + ' · Anarchytext'; }, [party.room?.name]);
  useEffect(() => { if (party.pack) setMyTr(loadTr(party.pack.id)); }, [party.pack?.id]);

  if (!me()) return html`<div><${PageHeader} title="Overdub" backTo="games/dub"/><${Empty} icon="mic" title="Log in to join the dub room" action=${html`<a class="btn btn-primary" href=${'login?next=' + encodeURIComponent('games/dub/' + id)}>Log in</a>`}/></div>`;
  if (party.room === undefined && !party.error) return html`<div><${PageHeader} title="Overdub" backTo="games/dub"/><div class="center pad"><${Spinner}/></div></div>`;
  if (!party.room || party.room.endedAt || party.error) {
    return html`<div><${PageHeader} title="Overdub" backTo="games/dub"/>
      <${Empty} mood="sad" title=${party.error ? party.error.message : t('This room has closed')} action=${html`<a class="btn btn-primary" href="games/dub">${t('Back to Overdub')}</a>`}/></div>`;
  }
  const host = party.isHost;
  // The host's translations are the party's; the host edits their own.
  const tr = host ? myTr : g.tr || {};
  const setTr = (m) => { setMyTr(m); if (party.pack) saveTr(party.pack.id, m); party.shareTranslation(m); };
  const phaseLabel = { lobby: t('Getting ready'), recording: t('Recording'), premiere: t('Premiere'), voting: t('Vote'), results: t('Results') }[g.phase];

  return html`<div class="dub-page dub-party">
    <${PageHeader} title=${raw(party.room.name)} backTo="games/dub" sub=${html`<span>${raw(phaseLabel)}${g.pack ? html`<span class="dot">·</span>${raw(g.pack.title)}` : null}</span>`}
      actions=${html`<${VoiceButton} room=${'dub:' + id} title=${party.room.name} href=${'games/dub/' + id}/>
        <button class="icon-btn" aria-label="Invite" title="Invite" onClick=${() => shareLink(dubInvite(id), { title: party.room.name })}><${Icon} name="share" size=${20}/></button>`}/>
    <div class="settings-body stack">
      <${Members} party=${party}/>
      ${g.phase === 'lobby' ? html`<${Lobby} party=${party} tr=${tr} setTr=${setTr} ko=${ko} setKo=${setKo} editing=${editing} setEditing=${setEditing}/>`
        : !party.pack || party.pack.id !== g.pack?.id ? html`<${NeedPack} party=${party}/>`
          : g.phase === 'recording' ? html`<${Recording} party=${party} tr=${tr} ko=${ko}/>`
            : g.phase === 'premiere' ? html`<${PartyPremiere} party=${party} tr=${tr} ko=${ko}/>`
              : g.phase === 'voting' ? html`<${Vote} party=${party}/>`
                : html`<${Results} party=${party}/>`}
    </div>
  </div>`;
}

function Members({ party }) {
  const g = party.game;
  const status = (m) => (g.phase === 'lobby' ? (party.hasPack(m.user) ? t('Has the pack') : g.pack ? t('Needs the pack') : t('Here'))
    : g.phase === 'recording' ? (party.done[m.user] ? t('Done') : party.linesOf(m.user).length ? t('Recording…') : t('Watching'))
      : g.phase === 'voting' ? (party.votes[m.user] ? t('Voted') : t('Voting…')) : t('Here'));
  return html`<section class="card pad dub-members">
    ${party.members.map((m) => { const u = getUser(m.user); const ok = (g.phase === 'lobby' && party.hasPack(m.user)) || (g.phase === 'recording' && party.done[m.user]) || (g.phase === 'voting' && party.votes[m.user]);
      return html`<span key=${m.peer} class=${cx('dub-member', ok && 'ok')}>
        ${u ? html`<${Avatar} user=${u} size=${36} link=${false}/>` : html`<span class="voice-blank"><${Icon} name="user" size=${16}/></span>`}
        <span class="dub-member-text"><strong>${raw(u ? u.name : t('Someone'))}${m.user === party.hostId ? html` <${Icon} name="crown" size=${12}/>` : null}</strong><span class="muted small-text">${status(m)}</span></span>
      </span>`; })}
    <button class="btn btn-outline btn-sm" onClick=${() => shareLink(dubInvite(party.id), { title: party.room.name })}><${Icon} name="userPlus" size=${15}/> ${t('Invite')}</button>
  </section>`;
}

function NeedPack({ party }) {
  const g = party.game;
  return html`<${Drop} onPack=${(p) => { if (g.pack && p.id !== g.pack.id) { closePack(p); errorToast(new Error(t('That’s a different pack. Drop “{title}”.', { title: g.pack.title }))); return; } party.usePack(p); }}
    title=${g.pack ? tx('Drop “{title}” to play', { title: g.pack.title }) : t('Waiting for the host to pick a pack')}
    hint=${html`${t('Everyone needs the same pack on their device.')} ${g.pack ? html`<a class="link" href=${searchUrl(g.pack.title)} target="_blank" rel="noopener noreferrer">${t('Find it on GameBanana')}</a>` : null}`}/>`;
}

function Lobby({ party, tr, setTr, ko, setKo, editing, setEditing }) {
  const g = party.game;
  const host = party.isHost;
  const ready = g.pack && Object.values(g.cast).filter(Boolean).every((u) => party.hasPack(u)) && Object.values(g.cast).some(Boolean);
  if (!party.pack || (g.pack && party.pack.id !== g.pack.id)) {
    return host && !g.pack ? html`<${Drop} onPack=${(p) => party.usePack(p)} title=${t('Pick the scene: drop a Dub Mode pack')} hint=${t('Everyone else drops the same pack on their device. Nothing is uploaded.')}/>`
      : html`<${NeedPack} party=${party}/>`;
  }
  const pack = party.pack;
  const lines = (c) => pack.lines.filter((l) => l.who === c).length;
  return html`<section class="card pad">
      <h2 class="card-title"><${Icon} name="users" size=${18}/> ${t('Cast')}</h2>
      <div class="dub-cast">${pack.characters.map((c) => html`<label key=${c} class="dub-role">
        <strong>${raw(c)} <span class="muted small-text">${t(lines(c) === 1 ? '{n} line' : '{n} lines', { n: lines(c) })}</span></strong>
        ${host ? html`<select class="input" value=${g.cast[c] || ''} onChange=${(e) => party.cast(c, e.currentTarget.value)} aria-label=${tx('Who voices {name}', { name: c })}>
            <option value="">${t('Nobody (original voice)')}</option>
            ${party.members.map((m) => html`<option value=${m.user}>${raw(nameOf(m.user))}</option>`)}
          </select>`
          : html`<span class="dub-cast-who">${g.cast[c] ? raw(nameOf(g.cast[c])) : t('Nobody (original voice)')}</span>`}
      </label>`)}</div>
      ${host ? html`<div class="row-gap">
        <button class="btn btn-outline btn-sm" onClick=${() => party.shuffleCast()}><${Icon} name="shuffle" size=${15}/> ${t('Shuffle the cast')}</button>
        <button class="btn btn-ghost btn-sm" onClick=${() => party.usePack(null) || party.setGame({ pack: null, cast: {} })}><${Icon} name="x" size=${15}/> ${t('Pick another pack')}</button>
      </div>` : null}
    </section>
    <${KoreanCard} pack=${pack} tr=${tr} setTr=${setTr} ko=${ko} setKo=${setKo} editing=${editing} setEditing=${setEditing} readOnly=${!host}/>
    ${editing && host ? html`<${LineList} lines=${pack.lines} takes=${{}} tr=${tr} ko=${ko} editing setTr=${setTr}/>` : null}
    <section class="card pad dub-final">
      ${host ? html`<button class="btn btn-primary btn-lg" onClick=${() => party.startRecording()} disabled=${!ready}><${Icon} name="mic" size=${17}/> ${t('Start recording')}</button>
        ${!ready ? html`<span class="muted small-text">${t('Waiting for everyone in the cast to drop the pack.')}</span>` : null}`
        : html`<span class="muted">${t('Waiting for the host to start…')}</span>`}
    </section>`;
}

function Recording({ party, tr, ko }) {
  const mine = party.myLines();
  const [at, setAt] = useState(0);
  const [, setTick] = useState(0);
  const [sending, setSending] = useState(false);
  const done = party.done[state.uid];
  const recorded = mine.filter((l) => party.myTakes[l.key]).length;
  const everyone = party.members.filter((m) => party.linesOf(m.user).length);
  const allDone = everyone.every((m) => party.done[m.user]);
  const send = async () => { setSending(true); try { await party.finish(); } catch (e) { errorToast(e); } setSending(false); };
  const host = party.isHost;
  if (!mine.length || done) {
    return html`<section class="card pad dub-green">
      <${Icon} name="headphones" size=${30}/>
      <strong>${mine.length ? t('You’re done! Waiting in the green room…') : t('You’re watching this one. Waiting for the others…')}</strong>
      <span class="muted small-text">${tx('{n} of {total} done', { n: everyone.filter((m) => party.done[m.user]).length, total: everyone.length })}</span>
      ${host ? html`<button class="btn btn-primary" onClick=${() => party.premiere()} disabled=${!allDone}><${Icon} name="play" size=${16}/> ${t('Start the premiere')}</button>
        ${!allDone ? html`<button class="btn btn-ghost btn-sm" onClick=${() => party.premiere()}>${t('Start without the rest')}</button>` : null}` : null}
    </section>`;
  }
  return html`<${Booth} key=${mine[at].key} lines=${mine} index=${at} take=${party.myTakes[mine[at].key]} who=${me().name} solo text=${lineText(mine[at], tr, ko)}
      onTake=${(tk) => { party.myTakes[mine[at].key] = tk; setTick((x) => x + 1); }} go=${(i) => setAt(Math.max(0, Math.min(mine.length - 1, i)))}/>
    <${LineList} lines=${mine} at=${at} setAt=${setAt} takes=${party.myTakes} tr=${tr} ko=${ko} title=${t('Your lines')}/>
    <section class="card pad dub-final">
      <button class="btn btn-primary btn-lg" onClick=${send} disabled=${sending || !recorded}>${sending ? html`<${Spinner} size=${16}/>` : html`<${Icon} name="check" size=${17}/>`} ${tx('I’m done ({n} of {total} recorded)', { n: recorded, total: mine.length })}</button>
      <span class="muted small-text">${t('Lines you skip use the original voice.')}</span>
    </section>`;
}

function PartyPremiere({ party, tr, ko }) {
  const takes = party.allTakes();
  return html`<${Premiere} key=${party.game.round + ':' + party.game.premiereAt} pack=${party.pack} takes=${takes} originals tr=${tr} ko=${ko} startAt=${party.game.premiereAt}
    speaker=${(l) => (takes[l.key] ? { name: nameOf(takes[l.key].by), user: takes[l.key].by } : null)}
    onDone=${party.isHost ? () => party.toVoting() : null} doneLabel=${t('On to the vote')}/>`;
}

function Vote({ party }) {
  const pool = party.tally().map((x) => x.user);
  const mine = party.votes[state.uid];
  const voted = Object.keys(party.votes).length;
  return html`<section class="card pad dub-vote">
    <h2 class="card-title"><${Icon} name="trophy" size=${18}/> ${t('Who had the best voice?')}</h2>
    <div class="dub-vote-grid">${pool.map((u) => html`<button key=${u} class=${cx('dub-vote-btn', mine === u && 'on')} onClick=${() => party.vote(u)} disabled=${u === state.uid}>
      ${getUser(u) ? html`<${Avatar} user=${getUser(u)} size=${52} link=${false}/>` : null}<strong>${raw(nameOf(u))}</strong>${u === state.uid ? html`<span class="muted small-text">${t('You')}</span>` : null}
    </button>`)}</div>
    <span class="muted small-text">${tx('{n} voted', { n: voted })}</span>
    ${party.isHost ? html`<button class="btn btn-primary" onClick=${() => party.results()}><${Icon} name="chart" size=${16}/> ${t('Show the results')}</button>` : null}
  </section>`;
}

function Results({ party }) {
  const rows = party.tally();
  const top = rows[0]?.votes || 0;
  return html`<section class="card pad dub-results">
    <h2 class="card-title"><${Icon} name="trophy" size=${18}/> ${t('Results')}</h2>
    <ol class="dub-ranks">${rows.map((r, i) => html`<li key=${r.user} class=${cx(r.votes === top && top > 0 && 'win')}>
      <span class="wander-step">${raw(String(i + 1))}</span>
      ${getUser(r.user) ? html`<${Avatar} user=${getUser(r.user)} size=${36} link=${false}/>` : null}
      <span class="dub-rank-text"><strong>${raw(nameOf(r.user))}</strong><span class="muted small-text">${r.votes === top && top > 0 ? t('Best voice of the night') : t(r.lines === 1 ? '{n} line' : '{n} lines', { n: r.lines })}</span></span>
      <span class="dub-rank-votes">${tx(r.votes === 1 ? '{n} vote' : '{n} votes', { n: r.votes })}</span>
    </li>`)}</ol>
    ${party.isHost ? html`<button class="btn btn-primary" onClick=${() => { party.backToLobby(); toast(t('Back in the lobby. Pick the next scene or go again!'), { icon: 'mic' }); }}><${Icon} name="refresh" size=${16}/> ${t('Next scene')}</button>`
      : html`<span class="muted small-text">${t('Waiting for the host…')}</span>`}
  </section>`;
}
