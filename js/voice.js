// Voice calls: talk with the people in a chat or a game room. The sound goes
// straight between your browsers (WebRTC); the site only helps you find each
// other, over a private channel that only people in the room can join. You
// stay in the call while you look around the site, until you hang up.
//
// A room is named "<kind>:<id>" (chat:…, game:…, party:…, surf:…, table:…).
// In the offline demo, calls work between tabs of the same browser.
import { useEffect, useReducer, useState } from './lib.js';
import * as R from './remote.js';
import { state, REMOTE, ActionError } from './store.js';
import { uid as localId } from './utils.js';
import { soundById, playSound, preloadSounds } from './sounds.js';

export const MAX_VOICE = 8;
// Public servers that help two browsers find a way to each other.
const ICE = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
const fail = (msg) => { throw new ActionError(msg); };

// ------------------------------------------------------------ finding peers ---
// people(list): who's in the call; signal(payload): call setup between two people;
// state(payload): someone muted or deafened.
function remoteTransport(room, me, on) {
  const ch = R.sb.channel('voice:' + room, { config: { private: true, broadcast: { self: false }, presence: { key: me.peer } } });
  ch.on('presence', { event: 'sync' }, () => {
    on.people(Object.entries(ch.presenceState()).map(([peer, metas]) => ({ peer, user: metas[0]?.user, at: metas[0]?.at || 0 })).filter((p) => p.user));
  });
  ch.on('broadcast', { event: 'signal' }, ({ payload }) => on.signal(payload));
  ch.on('broadcast', { event: 'state' }, ({ payload }) => on.state(payload));
  ch.on('broadcast', { event: 'sfx' }, ({ payload }) => on.sfx?.(payload));
  return {
    open: () => new Promise((resolve, reject) => {
      let done = false;
      ch.subscribe(async (status) => {
        if (done) return;
        if (status === 'SUBSCRIBED') {
          done = true;
          if (!me.listenOnly) await ch.track({ user: me.user, at: me.at });
          resolve();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') { done = true; reject(new Error('Couldn’t connect to the call')); }
      });
    }),
    send: (event, payload) => ch.send({ type: 'broadcast', event, payload }).catch(() => {}),
    close: () => R.sb.removeChannel(ch),
  };
}

function demoTransport(room, me, on) {
  const bc = new BroadcastChannel('anarchytext-voice:' + room);
  const peers = new Map(); // peer -> { user, at, seen }
  const list = () => [...(me.listenOnly ? [] : [{ peer: me.peer, user: me.user, at: me.at }]), ...[...peers].map(([peer, p]) => ({ peer, user: p.user, at: p.at }))];
  const post = (t, extra = {}) => bc.postMessage({ t, from: me.peer, user: me.user, at: me.at, ...extra });
  bc.onmessage = ({ data }) => {
    if (!data || data.from === me.peer) return;
    if (data.t === 'hello' || data.t === 'here') {
      const known = peers.has(data.from);
      peers.set(data.from, { user: data.user, at: data.at, seen: Date.now() });
      if (data.t === 'hello' && !me.listenOnly) post('here');
      if (!known) on.people(list());
    } else if (data.t === 'who') { if (!me.listenOnly) post('here'); }
    else if (data.t === 'bye') { if (peers.delete(data.from)) on.people(list()); }
    else if (data.t === 'signal') on.signal(data.payload);
    else if (data.t === 'state') on.state(data.payload);
    else if (data.t === 'sfx') on.sfx?.(data.payload);
  };
  let beat = 0;
  return {
    open: async () => {
      post(me.listenOnly ? 'who' : 'hello');
      beat = setInterval(() => {
        if (!me.listenOnly) post('here');
        const now = Date.now();
        let gone = false;
        for (const [k, p] of peers) if (now - p.seen > 9000) { peers.delete(k); gone = true; }
        if (gone) on.people(list());
      }, 3000);
      on.people(list());
    },
    send: (event, payload) => post(event, { payload }),
    close: () => { clearInterval(beat); if (!me.listenOnly) post('bye'); bc.close(); },
  };
}
const transport = (...a) => (REMOTE ? remoteTransport(...a) : demoTransport(...a));

// ------------------------------------------------------------------ the call ---
class Voice {
  constructor() {
    this.fns = new Set();
    this.levels = new Map();
    this.soundVolume = 0.7;
    try { this.soundsOn = localStorage.getItem('anarchytext.voiceSounds') !== '0'; } catch { this.soundsOn = true; }
    this.reset();
  }
  reset() {
    this.room = null;
    this.title = '';
    this.href = '';
    this.status = 'idle'; // idle | connecting | live
    this.people = [];
    this.peers = new Map(); // peer -> { pc, audio, stream }
    this.states = {}; // peer -> { muted, deafened }
    this.pendingIce = {};
    this.speaking = new Set();
    this.bursts = []; // a sound's emoji floating over who played it: { id, peer, emoji }
    this.big = false; // the full-screen call is open
    this.lastSound = 0;
    this.muted = false;
    this.deafened = false;
    this.me = null;
  }
  emit() { this.fns.forEach((fn) => fn()); }
  get joined() { return this.status !== 'idle'; }
  in(room) { return this.joined && this.room === room; }

  async join(room, { title = '', href = '' } = {}) {
    if (this.in(room)) return;
    if (this.joined) this.leave();
    if (!state.uid) fail('Log in first');
    if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) {
      const inApp = /KAKAOTALK|Instagram|FBAN|FBAV|FB_IAB|Line\/|NAVER\(inapp|DaumApps|everytimeApp|BAND\//i.test(navigator.userAgent || '');
      fail(inApp ? 'This app’s built-in browser can’t use the microphone. Open the page in your browser (Chrome, Safari…).' : 'Voice calls don’t work in this browser');
    }
    Object.assign(this, { room, title, href, status: 'connecting' });
    this.emit();
    try {
      this.local = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
    } catch {
      this.reset();
      this.emit();
      fail('Allow the microphone to join the call');
    }
    if (this.room !== room) { this.local.getTracks().forEach((t) => t.stop()); return; }
    this.me = { peer: localId('p'), user: state.uid, at: Date.now() };
    this.watchLevel('me', this.local);
    this.link = transport(room, this.me, { people: (l) => this.onPeople(l), signal: (p) => this.onSignal(p), state: (p) => this.onState(p), sfx: (p) => this.onSound(p) });
    try {
      await this.link.open();
    } catch (e) {
      this.cleanup();
      fail(e.message || 'Couldn’t connect to the call');
    }
    if (this.room !== room) return;
    this.status = 'live';
    preloadSounds();
    this.emit();
  }
  leave() { this.cleanup(); }
  cleanup() {
    for (const peer of [...this.peers.keys()]) this.dropPeer(peer);
    try { this.link?.close(); } catch { /* already closed */ }
    this.local?.getTracks().forEach((t) => t.stop());
    this.stopLevel('me');
    this.link = null;
    this.local = null;
    this.reset();
    this.emit();
  }

  onPeople(list) {
    if (!this.me) return;
    const sorted = [...list].sort((a, b) => a.at - b.at || (a.peer < b.peer ? -1 : 1));
    // Too many people: the latest to join drop out (calls go person to person, so they're kept small).
    const mine = sorted.findIndex((p) => p.peer === this.me.peer);
    if (mine >= MAX_VOICE) { this.cleanup(); import('./ui.js').then((m) => m.toast('The call is full', { icon: 'alert', kind: 'error' })); return; }
    this.people = sorted.slice(0, MAX_VOICE);
    const here = new Set(this.people.map((p) => p.peer));
    for (const peer of [...this.peers.keys()]) if (!here.has(peer)) this.dropPeer(peer);
    // Of each pair, the one with the smaller id calls the other.
    for (const p of this.people) if (p.peer !== this.me.peer && !this.peers.has(p.peer) && this.me.peer < p.peer) this.call(p.peer);
    this.share();
    this.emit();
  }
  peer(peer) {
    const pc = new RTCPeerConnection({ iceServers: ICE });
    const entry = { pc, audio: null, stream: null };
    this.peers.set(peer, entry);
    this.local.getTracks().forEach((t) => pc.addTrack(t, this.local));
    pc.onicecandidate = (e) => { if (e.candidate) this.send(peer, { candidate: e.candidate.toJSON() }); };
    pc.ontrack = (e) => {
      const s = e.streams[0] || new MediaStream([e.track]);
      entry.stream = s;
      if (!entry.audio) { entry.audio = new Audio(); entry.audio.autoplay = true; }
      entry.audio.srcObject = s;
      entry.audio.muted = this.deafened;
      entry.audio.play().catch(() => {});
      this.watchLevel(peer, s);
      this.emit();
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' && this.peers.get(peer)?.pc === pc) {
        this.dropPeer(peer);
        if (this.me && this.me.peer < peer && this.people.some((p) => p.peer === peer)) setTimeout(() => { if (this.me && !this.peers.has(peer)) this.call(peer); }, 1500);
      }
      this.emit();
    };
    return entry;
  }
  async call(peer) {
    const { pc } = this.peer(peer);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    this.send(peer, { sdp: { type: offer.type, sdp: offer.sdp } });
  }
  send(to, data) { this.link?.send('signal', { to, from: this.me.peer, data }); }
  async onSignal(msg) {
    if (!this.me || !msg || msg.to !== this.me.peer) return;
    const { from, data } = msg;
    let entry = this.peers.get(from);
    try {
      if (data.sdp?.type === 'offer') {
        if (entry) this.dropPeer(from);
        entry = this.peer(from);
        await entry.pc.setRemoteDescription(data.sdp);
        const answer = await entry.pc.createAnswer();
        await entry.pc.setLocalDescription(answer);
        this.send(from, { sdp: { type: answer.type, sdp: answer.sdp } });
        this.flushIce(from);
      } else if (data.sdp?.type === 'answer' && entry) {
        await entry.pc.setRemoteDescription(data.sdp);
        this.flushIce(from);
      } else if (data.candidate) {
        if (entry?.pc.remoteDescription) await entry.pc.addIceCandidate(data.candidate);
        else (this.pendingIce[from] = this.pendingIce[from] || []).push(data.candidate);
      }
    } catch (e) { console.warn('[voice]', e); }
  }
  flushIce(peer) {
    const entry = this.peers.get(peer);
    for (const c of this.pendingIce[peer] || []) entry?.pc.addIceCandidate(c).catch(() => {});
    delete this.pendingIce[peer];
  }
  dropPeer(peer) {
    const e = this.peers.get(peer);
    if (!e) return;
    try { e.pc.close(); } catch { /* closed */ }
    if (e.audio) { e.audio.pause(); e.audio.srcObject = null; }
    this.stopLevel(peer);
    this.peers.delete(peer);
    delete this.states[peer];
  }

  setMuted(on) {
    this.muted = on;
    if (!on && this.deafened) this.deafened = false;
    this.apply();
  }
  setDeafened(on) {
    this.deafened = on;
    for (const e of this.peers.values()) if (e.audio) e.audio.muted = on;
    this.apply();
  }
  apply() {
    this.local?.getAudioTracks().forEach((t) => { t.enabled = !this.muted && !this.deafened; });
    this.share();
    this.emit();
  }
  share() { if (this.me) this.link?.send('state', { peer: this.me.peer, muted: this.muted, deafened: this.deafened }); }
  onState(p) { if (p?.peer) { this.states[p.peer] = { muted: !!p.muted, deafened: !!p.deafened }; this.emit(); } }
  // Soundboard: play a sound effect for everyone in the call (its emoji
  // floats up over your picture, so they know who it was).
  sound(id) {
    const s = soundById(id);
    // Sounds are sent from the full-screen call only.
    if (!this.me || !s || !this.big || Date.now() - this.lastSound < 900) return;
    this.lastSound = Date.now();
    this.link?.send('sfx', { peer: this.me.peer, id });
    if (!this.deafened && this.soundsOn) playSound(id, this.soundVolume);
    this.burst(this.me.peer, s.emoji);
  }
  onSound(p) {
    const s = soundById(p?.id);
    if (!s || !this.people.some((x) => x.peer === p.peer)) return;
    // Someone spamming: one sound a second each.
    const now = Date.now();
    this.heard = this.heard || {};
    if (now - (this.heard[p.peer] || 0) < 800) return;
    this.heard[p.peer] = now;
    if (!this.deafened && this.soundsOn) playSound(s.id, this.soundVolume);
    this.burst(p.peer, s.emoji);
  }
  setBig(on) { this.big = !!on && this.joined; this.emit(); }
  setSoundsOn(on) {
    this.soundsOn = on;
    try { localStorage.setItem('anarchytext.voiceSounds', on ? '1' : '0'); } catch { /* private window */ }
    this.emit();
  }
  burst(peer, emoji) {
    const id = Math.random().toString(36).slice(2);
    this.bursts = [...this.bursts.slice(-11), { id, peer, emoji }];
    this.emit();
    setTimeout(() => { this.bursts = this.bursts.filter((b) => b.id !== id); this.emit(); }, 2200);
  }
  stateOf(peer) { return peer === this.me?.peer ? { muted: this.muted, deafened: this.deafened } : this.states[peer] || {}; }

  // Who's talking: the loudness of each voice, a few times a second.
  watchLevel(key, stream) {
    try {
      this.ctx = this.ctx || new (window.AudioContext || window.webkitAudioContext)();
      this.ctx.resume?.();
      const src = this.ctx.createMediaStreamSource(stream);
      const an = this.ctx.createAnalyser();
      an.fftSize = 512;
      src.connect(an);
      this.stopLevel(key);
      this.levels.set(key, { src, an, buf: new Uint8Array(an.fftSize) });
      if (!this.ticker) this.ticker = setInterval(() => this.measure(), 150);
    } catch { /* no audio context: no speaking rings */ }
  }
  stopLevel(key) {
    const l = this.levels.get(key);
    if (l) { try { l.src.disconnect(); } catch { /* gone */ } this.levels.delete(key); }
    if (!this.levels.size && this.ticker) { clearInterval(this.ticker); this.ticker = 0; }
  }
  measure() {
    const now = new Set();
    for (const [key, l] of this.levels) {
      l.an.getByteTimeDomainData(l.buf);
      let sum = 0;
      for (const v of l.buf) sum += ((v - 128) / 128) ** 2;
      const rms = Math.sqrt(sum / l.buf.length);
      if (rms > 0.035 && !(key === 'me' && (this.muted || this.deafened))) now.add(key === 'me' ? this.me?.peer : key);
    }
    const changed = now.size !== this.speaking.size || [...now].some((k) => !this.speaking.has(k));
    this.speaking = now;
    if (changed) this.emit();
  }
}
export const voice = new Voice();

export function useVoice() {
  const [, force] = useReducer((x) => x + 1, 0);
  useEffect(() => { voice.fns.add(force); return () => voice.fns.delete(force); }, []);
  return voice;
}

// Who's in a room's call, without joining it (for the join button).
export function useVoicePeople(room, enabled = true) {
  const v = useVoice();
  const [people, setPeople] = useState([]);
  const inIt = v.in(room);
  useEffect(() => {
    if (!room || !enabled || !state.uid || inIt) { setPeople([]); return undefined; }
    const me = { peer: localId('w'), user: state.uid, at: Date.now(), listenOnly: true };
    const link = transport(room, me, { people: setPeople, signal: () => {}, state: () => {} });
    link.open().catch(() => {});
    return () => { try { link.close(); } catch { /* closed */ } };
  }, [room, enabled, inIt, state.uid]);
  return inIt ? v.people : people;
}
