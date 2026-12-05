// Overdub: open a Dub Mode pack, cast the characters, record every line,
// then watch (and save) your dub.
import { html, raw, t, tx, useState, useEffect, useRef } from '../lib.js';
import { Icon } from '../icons.js';
import { PageHeader, Spinner, Toggle, cx } from '../components/common.js';
import { me } from '../store.js';
import { toast, errorToast } from '../ui.js';
import { useTitle } from './util.js';
import { openPack, closePack, newPacks, modUrl, gameUrl, record, play, mixdown } from '../dub.js';

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const mb = (n) => (n ? (n / 1048576).toFixed(n > 10485760 ? 0 : 1) + ' MB' : '');

export function DubPage() {
  useTitle('Overdub');
  const [pack, setPack] = useState(null);
  useEffect(() => () => closePack(pack), [pack]);
  return html`<div class="dub-page">
    <${PageHeader} title="Overdub" sub="Dub a scene with your own voice" backTo="games"/>
    <div class="settings-body stack">
      ${pack ? html`<${Studio} key=${pack.title} pack=${pack} onClose=${() => setPack(null)}/>`
        : html`<${Drop} onPack=${setPack}/><${NewPacks}/><${How}/>`}
    </div>
  </div>`;
}

// ---------------------------------------------------------- open a pack ---
function Drop({ onPack }) {
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const input = useRef();
  const open = async (file) => {
    if (!file || busy) return;
    if (!/\.zip$/i.test(file.name)) { errorToast(new Error(t('Drop the pack’s .zip file (.rar and .7z can’t be opened here)'))); return; }
    setBusy(true);
    try { onPack(await openPack(file)); } catch (e) { errorToast(e); }
    setBusy(false);
  };
  return html`<section class=${cx('card pad dub-drop', over && 'over')}
    onDragOver=${(e) => { e.preventDefault(); setOver(true); }} onDragLeave=${() => setOver(false)}
    onDrop=${(e) => { e.preventDefault(); setOver(false); open(e.dataTransfer.files?.[0]); }}>
    <span class="dub-drop-icon">${busy ? html`<${Spinner}/>` : html`<${Icon} name="upload" size=${30}/>`}</span>
    <strong>${busy ? t('Opening the pack…') : t('Drop a Dub Mode pack here')}</strong>
    <span class="muted small-text">${t('A .zip from The Choicer Voicer on GameBanana. It opens on your device; nothing is uploaded.')}</span>
    <button type="button" class="btn btn-primary" onClick=${() => input.current?.click()} disabled=${busy}><${Icon} name="upload" size=${16}/> ${t('Choose a file')}</button>
    <input ref=${input} type="file" accept=".zip,application/zip" hidden onChange=${(e) => { open(e.currentTarget.files?.[0]); e.currentTarget.value = ''; }}/>
  </section>`;
}

function NewPacks() {
  const [list, setList] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { newPacks().then(setList).catch(() => { setFailed(true); setList([]); }); }, []);
  return html`<section class="card">
    <h2 class="card-title pad-x party-card-head">${t('New packs on GameBanana')}</h2>
    ${list === null ? html`<div class="center pad"><${Spinner}/></div>`
      : !list.length ? html`<p class="muted small-text pad-x pad-b">${failed ? t('GameBanana didn’t answer. Try again later.') : t('No new packs right now.')}</p>`
        : html`<div class="dub-packs">${list.map((p) => html`<div key=${p.id} class="dub-pack">
          ${p.image ? html`<img class="dub-pack-img" src=${p.image} alt="" loading="lazy" referrerpolicy="no-referrer" onError=${(e) => { e.currentTarget.style.visibility = 'hidden'; }}/>` : html`<span class="dub-pack-img"></span>`}
          <span class="dub-pack-text"><strong>${raw(p.title)}</strong><span class="muted small-text">${p.by ? raw(p.by) : null}${p.size ? html`<span class="dot">·</span>${raw(mb(p.size))}` : null}</span></span>
          <span class="row-gap">
            ${p.download ? html`<a class="btn btn-primary btn-sm" href=${p.download} target="_blank" rel="noopener noreferrer"><${Icon} name="download" size=${14}/> ${t('Download')}</a>` : null}
            <a class="icon-btn sm" href=${modUrl(p.id)} target="_blank" rel="noopener noreferrer" aria-label=${t('Open on GameBanana')} title=${t('Open on GameBanana')}><${Icon} name="external" size=${16}/></a>
          </span>
        </div>`)}</div>`}
    <p class="muted small-text pad-x pad-b">${t('Download a pack, then drop the .zip above.')} <a class="link" href=${gameUrl()} target="_blank" rel="noopener noreferrer">${t('See every pack on GameBanana')}</a></p>
  </section>`;
}

function How() {
  return html`<section class="card pad party-how">
    <h2 class="card-title">How it works</h2>
    <ul>
      <li><${Icon} name="download" size=${18}/><span>${t('Get a Dub Mode pack for The Choicer Voicer from GameBanana and drop it here.')}</span></li>
      <li><${Icon} name="users" size=${18}/><span>${t('Play alone, or with friends passing the mic: give each character to someone.')}</span></li>
      <li><${Icon} name="mic" size=${18}/><span>${t('Record every line. Hear the original first if you like.')}</span></li>
      <li><${Icon} name="play" size=${18}/><span>${t('Watch the scene with your voices, and save it as a sound file.')}</span></li>
    </ul>
  </section>`;
}

// --------------------------------------------------------------- studio ---
function Studio({ pack, onClose }) {
  const [players, setPlayers] = useState(() => [me()?.name || t('You')]);
  const [cast, setCast] = useState(() => Object.fromEntries(pack.characters.map((c) => [c, 0])));
  const [takes, setTakes] = useState({});
  const [at, setAt] = useState(0);
  const [watching, setWatching] = useState(false);
  const [originals, setOriginals] = useState(true);
  useEffect(() => () => Object.values(takes).forEach((x) => URL.revokeObjectURL(x.url)), []);
  const done = pack.lines.filter((l) => takes[l.key]).length;
  const line = pack.lines[at];
  const playerOf = (l) => players[cast[l.who] ?? 0] || players[0];
  const addPlayer = () => {
    const name = prompt(t('Player name'));
    if (name && name.trim()) setPlayers([...players, name.trim().slice(0, 30)]);
  };
  const setTake = (key, take) => setTakes((x) => { if (x[key]) URL.revokeObjectURL(x[key].url); const y = { ...x }; if (take) y[key] = take; else delete y[key]; return y; });

  if (watching) return html`<${Premiere} pack=${pack} takes=${takes} originals=${originals} playerOf=${playerOf} onDone=${() => setWatching(false)}/>`;
  return html`<section class="card pad dub-head">
      <span class="dub-head-text"><strong>${raw(pack.title)}</strong>
        <span class="muted small-text">${pack.authors.length ? html`${raw(pack.authors.join(', '))}<span class="dot">·</span>` : null}${t('{n} lines', { n: pack.lines.length })}<span class="dot">·</span>${t('{n} recorded', { n: done })}</span></span>
      <button class="btn btn-ghost btn-sm" onClick=${onClose}><${Icon} name="x" size=${15}/> ${t('Close pack')}</button>
    </section>
    <section class="card pad">
      <h2 class="card-title"><${Icon} name="users" size=${18}/> ${t('Cast')}</h2>
      <div class="dub-cast">${pack.characters.map((c) => html`<label key=${c} class="dub-role">
        <strong>${raw(c)}</strong>
        <select class="input" value=${cast[c] ?? 0} onChange=${(e) => setCast({ ...cast, [c]: Number(e.currentTarget.value) })} aria-label=${tx('Who voices {name}', { name: c })}>
          ${players.map((p, i) => html`<option value=${i}>${raw(p)}</option>`)}
        </select>
      </label>`)}</div>
      <button type="button" class="btn btn-outline btn-sm" onClick=${addPlayer}><${Icon} name="userPlus" size=${15}/> ${t('Add a player')}</button>
    </section>
    <${Booth} key=${line.key} pack=${pack} line=${line} index=${at} take=${takes[line.key]} player=${playerOf(line)} players=${players.length}
      onTake=${(take) => setTake(line.key, take)} go=${(i) => setAt(Math.max(0, Math.min(pack.lines.length - 1, i)))}
      nextPlayer=${pack.lines[at + 1] ? playerOf(pack.lines[at + 1]) : null}/>
    <section class="card">
      <h2 class="card-title pad-x party-card-head">${t('Lines')}</h2>
      <ol class="dub-lines">${pack.lines.map((l, i) => html`<li key=${l.key} class=${cx(i === at && 'now', takes[l.key] && 'done')}>
        <button type="button" class="dub-line" onClick=${() => setAt(i)}>
          ${l.image ? html`<img src=${l.image} alt=""/>` : html`<span class="dub-noimg"></span>`}
          <span class="dub-line-text"><strong>${raw(l.who)}</strong><span>${raw(l.text)}</span></span>
          <span class="dub-line-meta">${raw(fmt(l.at))}${takes[l.key] ? html`<${Icon} name="check" size=${15}/>` : null}</span>
        </button>
      </li>`)}</ol>
    </section>
    <section class="card pad dub-final">
      <${Toggle} checked=${originals} onChange=${setOriginals} label=${t('Use the original voices for lines nobody recorded')}/>
      <div class="row-gap">
        <button class="btn btn-primary" onClick=${() => setWatching(true)}><${Icon} name="play" size=${16}/> ${t('Watch the dub')}</button>
        <${SaveButton} pack=${pack} takes=${takes} originals=${originals}/>
      </div>
    </section>`;
}

// One line: see it, hear the original, record yours.
function Booth({ pack, line, index, take, player, players, onTake, go, nextPlayer }) {
  const [rec, setRec] = useState(null);
  const [secs, setSecs] = useState(0);
  const audio = useRef(null);
  useEffect(() => () => { rec?.cancel(); audio.current?.pause(); }, [rec]);
  useEffect(() => {
    if (!rec) return undefined;
    const t0 = Date.now();
    const i = setInterval(() => setSecs((Date.now() - t0) / 1000), 100);
    return () => clearInterval(i);
  }, [rec]);
  const listen = (url) => { audio.current?.pause(); if (!url) return; audio.current = new Audio(url); audio.current.play().catch(() => {}); };
  const start = async () => {
    audio.current?.pause();
    try { setSecs(0); setRec(await record()); } catch (e) { errorToast(e); }
  };
  const stop = async () => {
    const r = rec;
    setRec(null);
    const take = await r.stop();
    onTake(take);
    if (index < pack.lines.length - 1) {
      setTimeout(() => go(index + 1), 350);
      if (players > 1 && nextPlayer && nextPlayer !== player) toast(tx('Pass the mic to {name}', { name: nextPlayer }), { icon: 'mic' });
    } else toast(t('That was the last line. Watch your dub!'), { icon: 'check' });
  };
  return html`<section class="card dub-booth">
    <div class="dub-stage">
      ${line.image ? html`<img src=${line.image} alt=""/>` : html`<span class="dub-noimg big"><${Icon} name="mic" size=${40}/></span>`}
      <span class="dub-sub"><strong>${raw(line.who)}</strong> ${raw(line.text)}</span>
    </div>
    <div class="dub-booth-bar">
      <span class="dub-booth-who"><span class="muted small-text">${t('Line {n} of {total}', { n: index + 1, total: pack.lines.length })}</span>
        <strong>${players > 1 ? tx('{name}’s line', { name: player }) : t('Your line')}</strong></span>
      <span class="row-gap">
        <button class="btn btn-outline btn-sm" onClick=${() => listen(line.original)} disabled=${!line.original || !!rec}><${Icon} name="volume" size=${15}/> ${t('Original')}</button>
        ${rec ? html`<button class="btn btn-danger btn-sm dub-rec on" onClick=${stop}><span class="dub-dot"></span> ${t('Stop')} ${raw(secs.toFixed(1) + 's')}</button>`
          : html`<button class="btn btn-primary btn-sm dub-rec" onClick=${start}><span class="dub-dot"></span> ${take ? t('Record again') : t('Record')}</button>`}
        ${take && !rec ? html`<button class="btn btn-outline btn-sm" onClick=${() => listen(take.url)}><${Icon} name="play" size=${14}/> ${t('Yours')}</button>` : null}
      </span>
      <span class="row-gap dub-nav">
        <button class="icon-btn" onClick=${() => go(index - 1)} disabled=${index === 0 || !!rec} aria-label=${t('Previous line')} title=${t('Previous line')}><${Icon} name="chevronLeft" size=${18}/></button>
        <button class="icon-btn" onClick=${() => go(index + 1)} disabled=${index === pack.lines.length - 1 || !!rec} aria-label=${t('Next line')} title=${t('Next line')}><${Icon} name="chevronRight" size=${18}/></button>
      </span>
    </div>
  </section>`;
}

function SaveButton({ pack, takes, originals }) {
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const blob = await mixdown(pack, takes, { originals });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = (pack.title || 'dub').replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 60) + ' (dub).wav';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
    } catch (e) { errorToast(e); }
    setBusy(false);
  };
  return html`<button class="btn btn-outline" onClick=${save} disabled=${busy}>${busy ? html`<${Spinner} size=${16}/>` : html`<${Icon} name="download" size=${16}/>`} ${t('Save as a sound file')}</button>`;
}

// The premiere: the scene (or its pictures) with your voices.
function Premiere({ pack, takes, originals, playerOf, onDone }) {
  const [player, setPlayer] = useState(null);
  const [now, setNow] = useState(0);
  const video = useRef();
  useEffect(() => {
    let alive = true;
    let p = null;
    play(pack, takes, { originals }).then((x) => {
      if (!alive) { x.stop(); return; }
      p = x;
      setPlayer(x);
      const v = video.current;
      if (v) { v.muted = true; v.currentTime = 0; setTimeout(() => v.play().catch(() => {}), Math.max(0, (x.start - x.ctx.currentTime) * 1000)); }
    }).catch((e) => { errorToast(e); onDone(); });
    return () => { alive = false; p?.stop(); };
  }, []);
  useEffect(() => {
    if (!player) return undefined;
    const i = setInterval(() => {
      const s = Math.max(0, player.ctx.currentTime - player.start);
      setNow(s);
      if (s > player.length) { clearInterval(i); }
    }, 100);
    return () => clearInterval(i);
  }, [player]);
  const current = [...pack.lines].reverse().find((l) => l.at <= now + 0.05) || pack.lines[0];
  const speaking = pack.lines.find((l) => now >= l.at && now < l.at + 3.5);
  const ended = player && now > player.length;
  return html`<section class="card dub-premiere">
    <div class="dub-stage big">
      ${pack.video ? html`<video ref=${video} src=${pack.video} playsinline muted></video>` : current?.image ? html`<img src=${current.image} alt=""/>` : null}
      ${speaking && !ended ? html`<span class="dub-sub"><strong>${raw(speaking.who)}</strong> ${raw(speaking.text)}${takes[speaking.key] ? html`<em> — ${raw(playerOf(speaking))}</em>` : null}</span>` : null}
      ${!player ? html`<span class="dub-loading"><${Spinner}/></span>` : null}
      ${ended ? html`<span class="dub-end"><${Icon} name="trophy" size=${30}/><strong>${t('That’s a wrap!')}</strong></span>` : null}
    </div>
    <div class="dub-booth-bar">
      <span class="dub-progress"><span style=${{ width: player ? Math.min(100, (now / player.length) * 100) + '%' : '0%' }}></span></span>
      <span class="muted small-text">${raw(fmt(now))}${player ? raw(' / ' + fmt(player.length)) : null}</span>
      <button class="btn btn-outline btn-sm" onClick=${onDone}><${Icon} name=${ended ? 'arrowLeft' : 'pause'} size=${15}/> ${ended ? t('Back to the booth') : t('Stop')}</button>
    </div>
  </section>`;
}
