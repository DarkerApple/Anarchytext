// The Watch Party stage: plays what the party is on, kept in step with
// everyone else. YouTube and plain video/audio files follow the shared
// playhead; other sites' players and plain links can't be steered, so the
// leader (or whoever picked it) moves things along with "Next".
import { html, raw, t, useState, useEffect, useRef } from '../lib.js';
import { Icon } from '../icons.js';
import { cx } from './common.js';
import { playhead, nowPlaying, canControl, canSeek, youtubeId, embedSrc, siteName, itemTitle } from '../party.js';
import { toast, errorToast } from '../ui.js';

export function fmtTime(sec) {
  if (!(sec >= 0) || !isFinite(sec)) return '0:00';
  sec = Math.floor(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0');
}

// Sound settings stay on this device.
const AUDIO_KEY = 'anarchytext-party-audio';
function loadAudio() {
  try { const a = JSON.parse(localStorage.getItem(AUDIO_KEY) || '{}'); return { muted: !!a.muted, volume: a.volume >= 0 && a.volume <= 100 ? a.volume : 100 }; } catch { return { muted: false, volume: 100 }; }
}
function saveAudio(a) { try { localStorage.setItem(AUDIO_KEY, JSON.stringify(a)); } catch { /* private mode */ } }

// The YouTube player's script, loaded once per window: the page's, or the
// pop-out window's (a player has to talk to the window it sits in).
const ytLoads = new WeakMap();
function loadYouTube(win = window) {
  if (win.YT && win.YT.Player) return Promise.resolve(win.YT);
  if (!ytLoads.has(win)) {
    ytLoads.set(win, new Promise((resolve, reject) => {
      const prev = win.onYouTubeIframeAPIReady;
      win.onYouTubeIframeAPIReady = () => { if (prev) prev(); resolve(win.YT); };
      const s = win.document.createElement('script');
      s.src = 'https://www.youtube.com/iframe_api';
      s.async = true;
      s.onerror = () => { ytLoads.delete(win); reject(new Error('blocked')); };
      win.document.head.appendChild(s);
      setTimeout(() => { if (!(win.YT && win.YT.Player)) { ytLoads.delete(win); reject(new Error('timeout')); } }, 15000);
    }));
  }
  return ytLoads.get(win);
}
const winOf = (el) => (el && el.ownerDocument && el.ownerDocument.defaultView) || window;

const SYNCED = new Set(['youtube', 'video', 'audio']);

// Keeps a player at the party's playhead. When someone plays, pauses or
// moves the playhead (or a pick's start time comes), it follows straight
// away; otherwise it checks twice a second and only corrects real drift, not
// too often, since every seek makes the player buffer. Returns a function
// that runs a check now (players call it when their state changes).
function useSync(drv, live, onAutoMute) {
  const tickRef = useRef(null);
  useEffect(() => {
    const st = { lastSeek: 0, stuck: 0, item: null };
    const tick = (force = false) => {
      const d = drv.current;
      const { party, item, audio, failed } = live.current;
      if (!d || !item || failed || !SYNCED.has(item.kind) || !d.ready()) return;
      if (st.item !== item.id) { st.item = item.id; st.stuck = 0; st.lastSeek = 0; }
      const { pos, playing } = playhead(party);
      const dur = d.duration();
      const target = dur > 0 ? Math.min(pos, Math.max(0, dur - 0.25)) : pos;
      const s = d.state();
      if (s === 'ended' && !force) return;
      const now = performance.now();
      const drift = Math.abs(d.time() - target);
      const seek = force ? drift > 0.4
        : playing ? drift > 1.5 && s !== 'buffering' && now - st.lastSeek > 2500
          : drift > 0.75 && now - st.lastSeek > 1000;
      if (seek) { d.seek(target); st.lastSeek = now; }
      if (playing) {
        if (s === 'playing' || s === 'buffering') st.stuck = 0;
        else {
          d.play();
          // Browsers won't start sound without a tap first: start muted instead.
          if (++st.stuck >= 6 && !audio.muted && !d.muted()) { d.mute(); d.play(); onAutoMute(); }
        }
      } else {
        st.stuck = 0;
        if (s === 'playing' || s === 'buffering') d.pause();
      }
    };
    tickRef.current = tick;
    const timer = setInterval(() => tick(), 500);
    return () => clearInterval(timer);
  }, []);
  const p = live.current.party;
  useEffect(() => {
    const tick = tickRef.current;
    if (!tick) return undefined;
    tick(true);
    // Start right on time, not at the next check.
    const { startsIn } = playhead(p);
    if (!(startsIn > 0)) return undefined;
    const timer = setTimeout(() => tick(true), startsIn * 1000 + 20);
    return () => clearTimeout(timer);
  }, [p.nowItem, p.startedAt, p.pausedAt]);
  return (force) => tickRef.current && tickRef.current(force);
}

function YouTubeView({ item, drv, live, onEnded, onDuration, onFail, onState }) {
  const host = useRef(null);
  const player = useRef(null);
  const ready = useRef(false);
  const shown = useRef(item.id);
  const cb = useRef({});
  cb.current = { item, onEnded, onDuration, onFail, onState };
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let dead = false;
    loadYouTube(winOf(host.current)).then((YT) => {
      if (dead || !host.current) return;
      const el = host.current.ownerDocument.createElement('div');
      host.current.appendChild(el);
      const { party, audio } = live.current;
      player.current = new YT.Player(el, {
        host: 'https://www.youtube-nocookie.com',
        videoId: youtubeId(cb.current.item.url),
        width: '100%', height: '100%',
        playerVars: { autoplay: 1, controls: 0, disablekb: 1, fs: 0, iv_load_policy: 3, modestbranding: 1, playsinline: 1, rel: 0, start: Math.floor(playhead(party).pos), origin: location.origin },
        events: {
          onReady: () => {
            const p = player.current;
            ready.current = true;
            if (audio.muted) p.mute(); else p.unMute();
            p.setVolume(audio.volume);
            cb.current.onState(true);
          },
          onStateChange: (e) => {
            const p = player.current;
            if (e.data === 0) cb.current.onEnded(shown.current);
            if (e.data === 1) {
              const live_ = p.getVideoData && p.getVideoData().isLive;
              const dur = p.getDuration();
              if (!live_ && dur > 0) cb.current.onDuration(shown.current, dur);
            }
            // e.g. it started playing during the head start: pause it now, not at the next check.
            if (e.data !== 0) cb.current.onState(false);
          },
          onError: (e) => cb.current.onFail(shown.current, e.data),
        },
      });
      const p = () => player.current;
      // Right after switching videos the player still answers for the old one.
      const current = () => { const v = p().getVideoData && p().getVideoData(); return !!v && v.video_id === youtubeId(cb.current.item.url); };
      drv.current = {
        ready: () => ready.current && !!p().getPlayerState && current(),
        time: () => p().getCurrentTime() || 0,
        state: () => ({ 0: 'ended', 1: 'playing', 2: 'paused', 3: 'buffering' })[p().getPlayerState()] || 'idle',
        play: () => p().playVideo(),
        pause: () => p().pauseVideo(),
        seek: (s) => p().seekTo(s, true),
        duration: () => (current() ? p().getDuration() || 0 : 0),
        muted: () => p().isMuted(),
        mute: () => p().mute(),
        unmute: () => p().unMute(),
        volume: (v) => p().setVolume(v),
      };
    }).catch(() => { if (!dead) setFailed(true); });
    return () => {
      dead = true;
      drv.current = null;
      try { player.current && player.current.destroy(); } catch { /* already gone */ }
    };
  }, []);

  // Next video: reuse the player so sound settings carry over.
  useEffect(() => {
    if (shown.current === item.id) return;
    shown.current = item.id;
    if (ready.current && player.current) player.current.loadVideoById({ videoId: youtubeId(item.url), startSeconds: Math.floor(playhead(live.current.party).pos) });
  }, [item.id]);

  if (failed) return html`<div class="party-cant-wrap"><${CantPlay} item=${item} title="Couldn’t load the YouTube player" body="Something on this device or network is blocking it."/></div>`;
  return html`<div class="party-yt" ref=${host}></div>`;
}

function MediaView({ item, drv, live, onEnded, onDuration, onFail, onAutoMute, onState }) {
  const ref = useRef(null);
  const audioOnly = item.kind === 'audio';
  useEffect(() => {
    const el = ref.current;
    const { audio } = live.current;
    el.muted = audio.muted;
    el.volume = audio.volume / 100;
    drv.current = {
      ready: () => el.readyState >= 1,
      time: () => el.currentTime || 0,
      state: () => (el.ended ? 'ended' : el.paused ? 'paused' : el.readyState < 3 ? 'buffering' : 'playing'),
      play: () => {
        const r = el.play();
        if (r && r.catch) r.catch((err) => { if (err.name === 'NotAllowedError' && !el.muted) { el.muted = true; el.play().catch(() => {}); onAutoMute(); } });
      },
      pause: () => el.pause(),
      seek: (s) => { el.currentTime = s; },
      duration: () => (isFinite(el.duration) ? el.duration : 0),
      muted: () => el.muted,
      mute: () => { el.muted = true; },
      unmute: () => { el.muted = false; },
      volume: (v) => { el.volume = v / 100; },
    };
    return () => { drv.current = null; };
  }, []);
  const props = {
    ref, src: item.url, playsinline: true, preload: 'auto', class: audioOnly ? 'party-audio-el' : 'party-video',
    onEnded: () => onEnded(item.id),
    onLoadedMetadata: (e) => { const d = e.currentTarget.duration; if (isFinite(d) && d > 0) onDuration(item.id, d); onState(true); },
    onCanPlay: () => onState(false),
    onPlaying: () => onState(false),
    onError: () => onFail(item.id, 'media'),
  };
  // Where the browser does it: float the video when you leave the page.
  if (!audioOnly) return html`<video ...${props} autopictureinpicture></video>`;
  return html`<div class="party-audio">
    ${item.thumb ? html`<img class="party-audio-art" src=${item.thumb} alt="" onError=${(e) => { e.currentTarget.hidden = true; }}/>` : html`<span class="party-audio-icon"><${Icon} name="music" size=${44}/></span>`}
    <audio ...${props}></audio>
  </div>`;
}

function EmbedView({ item }) {
  const src = embedSrc(item.url);
  if (!src) return html`<${LinkView} item=${item}/>`;
  return html`<iframe class="party-embed" src=${src} title=${itemTitle(item)} allow="autoplay; encrypted-media; fullscreen; picture-in-picture; clipboard-write"
    referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>`;
}

function LinkView({ item }) {
  return html`<div class="party-linkcard">
    ${item.thumb ? html`<img class="party-linkcard-img" src=${item.thumb} alt="" onError=${(e) => { e.currentTarget.hidden = true; }}/>` : html`<span class="party-linkcard-icon"><${Icon} name="globe" size=${40}/></span>`}
    <div class="party-linkcard-text">
      <strong>${raw(itemTitle(item))}</strong>
      <span class="muted small-text">${raw(siteName(item.url))}</span>
    </div>
    <a class="btn btn-primary" href=${item.url} target="_blank" rel="noopener noreferrer"><${Icon} name="external" size=${16}/> Open</a>
    <p class="muted small-text">This site can’t play here, so everyone opens it in their own tab.</p>
  </div>`;
}

function CantPlay({ item, title, body, children }) {
  return html`<div class="party-cant">
    <${Icon} name="alert" size=${30}/>
    <strong>${title}</strong>
    ${body ? html`<span class="small-text">${body}</span>` : null}
    <a class="btn btn-outline btn-sm" href=${item.url} target="_blank" rel="noopener noreferrer"><${Icon} name="external" size=${15}/> ${item.kind === 'youtube' ? t('Watch on YouTube') : t('Open the link')}</a>
    ${children}
  </div>`;
}

function useTicker(ms, on = true) {
  const [, set] = useState(0);
  useEffect(() => { if (!on) return undefined; const id = setInterval(() => set((x) => x + 1), ms); return () => clearInterval(id); }, [ms, on]);
}

// `mini`: the small floating player (see PartyDock), with its own buttons.
// `pip`: inside the pop-out window. `onPopOut`: opens that window (computers).
export function PartyStage({ room, mini = false, pip = false, onExpand, onClose, onPopOut }) {
  const data = room.data;
  const party = data.party;
  const item = nowPlaying(data);
  const control = canControl(data);
  const seekable = canSeek(data);
  const drv = useRef(null);
  const stageEl = useRef(null);
  const rootEl = useRef(null);
  const [audio, setAudioState] = useState(loadAudio);
  const [autoMuted, setAutoMuted] = useState(false);
  const [fail, setFail] = useState(null); // { id, code }
  const [drag, setDrag] = useState(null);
  const [localDur, setLocalDur] = useState(null); // { id, secs } from the player
  const endedFor = useRef(null);
  const live = useRef({});
  live.current = { party, item, audio, failed: !!(fail && item && fail.id === item.id) };
  const sync = useSync(drv, live, () => setAutoMuted(true));
  useTicker(500, !!item);
  // Get the YouTube player ready before the first pick, so it starts sooner.
  useEffect(() => { loadYouTube(winOf(rootEl.current)).catch(() => {}); }, []);

  // Sound settings follow you from one thing to the next.
  useEffect(() => {
    const d = drv.current;
    if (!d || !d.ready()) return;
    if (audio.muted) d.mute(); else d.unmute();
    d.volume(audio.volume);
  }, [audio.muted, audio.volume]);

  useEffect(() => { setFail(null); setDrag(null); endedFor.current = null; }, [item?.id]);

  // What's playing, for the lock screen and the phone's media controls
  // (music and video files; YouTube's player shows its own).
  useEffect(() => {
    if (pip || !item || !('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({ title: itemTitle(item), artist: party.name, album: 'Anarchytext', artwork: item.thumb ? [{ src: item.thumb }] : [] });
    } catch { /* not supported */ }
  }, [item?.id, party.name]);

  // A video that can't play here: whoever runs playback moves on after a moment.
  useEffect(() => {
    if (!fail || !item || fail.id !== item.id || !control) return undefined;
    const id = item.id;
    const timer = setTimeout(() => {
      room.advance(id).then(() => toast('Skipped something that couldn’t play here', { icon: 'skip' })).catch(() => {});
    }, 6000);
    return () => clearTimeout(timer);
  }, [fail, item?.id, control]);

  const setAudio = (patch) => { const next = { ...audio, ...patch }; setAudioState(next); saveAudio(next); };
  const onEnded = (id) => {
    if (endedFor.current === id) return;
    endedFor.current = id;
    room.advance(id).catch(() => {});
  };
  const onDuration = (id, secs) => { setLocalDur({ id, secs }); room.setDuration(id, secs); };
  const onFail = (id, code) => setFail({ id, code });

  const unmute = () => {
    const d = drv.current;
    if (d) { d.unmute(); d.volume(audio.volume); d.play(); }
    setAutoMuted(false);
    setAudio({ muted: false });
  };
  const toggleMute = () => {
    const d = drv.current;
    const muted = !(audio.muted || autoMuted);
    if (d) { if (muted) d.mute(); else { d.unmute(); d.play(); } }
    setAutoMuted(false);
    setAudio({ muted });
  };
  const run = (p) => p.catch(errorToast);
  const fullscreen = () => {
    const el = stageEl.current;
    if (!el) return;
    if (document.fullscreenElement || document.webkitFullscreenElement) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
    const video = el.querySelector('video');
    if (el.requestFullscreen) el.requestFullscreen().catch(() => {});
    else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
    else if (video && video.webkitEnterFullscreen) video.webkitEnterFullscreen();
  };
  const canFull = !pip && !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
  // Pop out: the whole player where the browser allows it (Chrome, Edge on
  // computers). Elsewhere, phones included, a plain video file can still use
  // the browser's own picture-in-picture; YouTube's player can't.
  const webkitPip = typeof HTMLVideoElement !== 'undefined' && 'webkitSetPresentationMode' in HTMLVideoElement.prototype;
  const videoPip = !onPopOut && !pip && item?.kind === 'video' && (!!document.pictureInPictureEnabled || webkitPip);
  const popOut = onPopOut || (videoPip ? () => {
    const v = stageEl.current && stageEl.current.querySelector('video');
    if (!v) return;
    if (document.pictureInPictureEnabled && v.requestPictureInPicture) v.requestPictureInPicture().catch(errorToast);
    else if (v.webkitSupportsPresentationMode && v.webkitSupportsPresentationMode('picture-in-picture')) v.webkitSetPresentationMode('picture-in-picture'); // older iPhones
  } : null);
  const popBtn = (cls, size) => (popOut && item && item.kind !== 'link' ? html`<button type="button" class=${cls} aria-label="Pop out" title=${t('Pop out: keep it on top of other tabs and apps')} onClick=${popOut}><${Icon} name="pip" size=${size}/></button>` : null);

  const miniBar = (extra) => html`<div class="party-mini-bar">
    <span class="party-mini-title">${item ? raw(itemTitle(item)) : t('Nothing’s playing')}<span class="party-mini-party">${raw(data.party.name)}</span></span>
    <span class="party-mini-btns">${extra}
      ${popBtn('party-mini-btn', 16)}
      <button type="button" class="party-mini-btn" aria-label="Back to the party" title="Back to the party" onClick=${onExpand}><${Icon} name="maximize" size=${16}/></button>
      ${onClose ? html`<button type="button" class="party-mini-btn" aria-label="Close the player" title="Close the player" onClick=${onClose}><${Icon} name="x" size=${17}/></button>` : null}
    </span>
  </div>`;

  if (!item) {
    return html`<div class=${cx('party-stage-wrap', mini && 'mini')} ref=${rootEl}><div class="party-stage idle">
      <span class="party-idle-icon"><${Icon} name="tv" size=${mini ? 26 : 40}/></span>
      <strong>Nothing’s playing</strong>
      ${mini ? miniBar(null) : html`<span class="small-text">${party.mode === 'leader' ? t('Waiting for the party leader to add something.') : t('Add something below — it starts right away.')}</span>`}
    </div></div>`;
  }

  const synced = SYNCED.has(item.kind);
  const head = playhead(party);
  const dur = item.duration || (localDur && localDur.id === item.id ? localDur.secs : 0);
  const pos = drag ?? (dur ? Math.min(head.pos, dur) : head.pos);
  const failed = fail && fail.id === item.id;
  const muted = audio.muted || autoMuted;

  let view;
  if (item.kind === 'youtube') view = html`<${YouTubeView} key="yt" item=${item} drv=${drv} live=${live} onEnded=${onEnded} onDuration=${onDuration} onFail=${onFail} onState=${sync}/>`;
  else if (item.kind === 'video' || item.kind === 'audio') view = html`<${MediaView} key=${item.id} item=${item} drv=${drv} live=${live} onEnded=${onEnded} onDuration=${onDuration} onFail=${onFail} onAutoMute=${() => setAutoMuted(true)} onState=${sync}/>`;
  else if (item.kind === 'embed') view = html`<${EmbedView} key=${item.id} item=${item}/>`;
  else view = html`<${LinkView} key=${item.id} item=${item}/>`;

  const playing = head.playing || head.startsIn;
  return html`<div class=${cx('party-stage-wrap', mini && 'mini')} ref=${rootEl}>
    <div class=${cx('party-stage', 'kind-' + item.kind)} ref=${stageEl}>
      ${view}
      ${synced ? html`<div class="party-shield" aria-hidden="true" onDblClick=${canFull ? fullscreen : undefined}></div>` : null}
      ${synced && head.startsIn > 0 && !failed ? html`<div class="party-badge">Starting…</div>` : null}
      ${synced && party.pausedAt != null && !failed ? html`<div class="party-badge"><${Icon} name="pause" size=${14} filled/> Paused</div>` : null}
      ${autoMuted && !failed ? html`<button class="party-unmute" onClick=${unmute}><${Icon} name="mute" size=${18}/> Tap to unmute</button>` : null}
      ${failed ? html`<div class="party-cant-wrap"><${CantPlay} item=${item} title=${item.kind === 'youtube' ? t('This video can’t be played here') : t('This can’t be played here')}
        body=${control ? t('Skipping it in a few seconds…') : null}>
        ${control ? html`<button class="btn btn-primary btn-sm" onClick=${() => run(room.advance(item.id))}><${Icon} name="skip" size=${15}/> Skip now</button>` : null}
      </${CantPlay}></div>` : null}
      ${mini ? miniBar(html`${synced && control ? html`<button type="button" class="party-mini-btn" aria-label=${playing ? 'Pause' : 'Play'} title=${playing ? 'Pause' : 'Play'}
          onClick=${() => run(room.control(playing ? 'pause' : 'play'))}><${Icon} name=${playing ? 'pause' : 'play'} size=${16} filled/></button>` : null}
        ${synced ? html`<button type="button" class="party-mini-btn" aria-label=${muted ? 'Unmute' : 'Mute'} title=${muted ? 'Unmute' : 'Mute'} onClick=${toggleMute}><${Icon} name=${muted ? 'mute' : 'volume'} size=${16}/></button>` : null}`) : null}
    </div>
    ${mini ? null : html`<div class="party-controls">
      ${synced && control ? html`<button class="icon-btn" aria-label=${head.playing || head.startsIn ? 'Pause' : 'Play'} title=${head.playing || head.startsIn ? 'Pause' : 'Play'}
        onClick=${() => run(room.control(head.playing || head.startsIn ? 'pause' : 'play'))}>
        <${Icon} name=${head.playing || head.startsIn ? 'pause' : 'play'} size=${20} filled/></button>` : null}
      ${synced ? html`<span class="party-time">${fmtTime(pos)}${dur ? ' / ' + fmtTime(dur) : ''}</span>
        <input class="party-seek" type="range" min="0" max=${Math.max(1, Math.round(dur || pos + 1))} step="1" value=${Math.round(pos)}
          disabled=${!seekable || !dur} aria-label="Playback position" title=${seekable ? undefined : t('Only the person who picked this can move the playhead')}
          style=${{ '--pct': dur ? Math.min(100, (pos / dur) * 100) + '%' : '0%' }}
          onInput=${(e) => setDrag(Number(e.currentTarget.value))}
          onChange=${(e) => { const v = Number(e.currentTarget.value); run(room.control('seek', v).finally(() => setDrag(null))); }}/>`
        : html`<span class="party-note small-text">${item.kind === 'link' ? t('Opens in a new tab') : t('Not synced — everyone controls their own player')}</span>`}
      ${control ? html`<button class="icon-btn" aria-label="Next" title="Next" onClick=${() => run(room.advance(item.id))}><${Icon} name="skip" size=${20}/></button>` : null}
      ${synced ? html`<button class="icon-btn" aria-label=${muted ? 'Unmute' : 'Mute'} title=${muted ? 'Unmute' : 'Mute'} onClick=${toggleMute}><${Icon} name=${muted ? 'mute' : 'volume'} size=${20}/></button>
        <input class="party-volume" type="range" min="0" max="100" step="5" value=${muted ? 0 : audio.volume} aria-label="Volume"
          style=${{ '--pct': (muted ? 0 : audio.volume) + '%' }}
          onInput=${(e) => { const v = Number(e.currentTarget.value); const d = drv.current; if (d) { d.volume(v); if (v > 0) d.unmute(); } setAutoMuted(false); setAudio({ volume: v, muted: v === 0 }); }}/>` : null}
      ${popBtn('icon-btn', 19)}
      ${canFull && item.kind !== 'link' ? html`<button class="icon-btn" aria-label="Full screen" title="Full screen" onClick=${fullscreen}><${Icon} name="maximize" size=${19}/></button>` : null}
    </div>`}
  </div>`;
}
