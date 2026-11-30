import { html, raw, useState, useRef } from '../lib.js';
import { Icon } from '../icons.js';
import { Avatar, Banner, Field, Tabs, Toggle, cx, TitlePill, Pic } from './common.js';
import { Creature, AVATAR_PARTS, PART_LABELS, randomAvatar } from '../avatar.js';
import { BANNERS, ACCENT_SWATCHES } from '../themes.js';
import { TITLES, TITLE_COLORS } from '../titles.js';
import { me, updateProfile, setTitle, addMedia, userStats, userClubs, mediaSrc, REMOTE } from '../store.js';
import { closeLayer, toast, errorToast } from '../ui.js';
import { readFileAsDataURL, safeUrl } from '../utils.js';

export async function cropSquare(file, size = 400) {
  const src = await readFileAsDataURL(file);
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Could not read that image')); i.src = src; });
  const s = Math.min(img.naturalWidth, img.naturalHeight);
  const c = document.createElement('canvas');
  c.width = c.height = size;
  c.getContext('2d').drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, size, size);
  return { src: c.toDataURL('image/jpeg', 0.86), w: size, h: size };
}

async function cropBanner(file) {
  const src = await readFileAsDataURL(file);
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Could not read that image')); i.src = src; });
  const W = 1500, H = 500;
  const scale = Math.max(W / img.naturalWidth, H / img.naturalHeight);
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const w = img.naturalWidth * scale, h = img.naturalHeight * scale;
  c.getContext('2d').drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
  return { src: c.toDataURL('image/jpeg', 0.84), w: W, h: H };
}

const TITLE_CLASS = { accent: 't-accent', rose: 't-rose', peach: 't-peach', gold: 't-gold', mint: 't-mint', sky: 't-sky', grape: 't-grape', ink: 't-ink' };

export function AvatarMaker({ value, onChange }) {
  const a = value.type === 'gen' ? value : randomAvatar();
  const set = (patch) => onChange({ ...a, ...patch, type: 'gen' });
  const part = (key) => html`<div class="maker-row">
    <span class="maker-label">${{ ears: 'Shape', eyes: 'Eyes', mouth: 'Mouth', acc: 'Extra' }[key]}</span>
    <div class="maker-options">
      ${AVATAR_PARTS[key].map((v) => html`<button type="button" class=${cx('maker-opt', a[key] === v && 'on')} onClick=${() => set({ [key]: v })} title=${PART_LABELS[key][v]}>
        <${Creature} a=${{ ...a, [key]: v }} size=${40}/><span>${PART_LABELS[key][v]}</span>
      </button>`)}
    </div>
  </div>`;
  return html`<div class="avatar-maker">
    <div class="maker-colors">
      <div class="maker-row"><span class="maker-label">Background</span><div class="swatches small">
        ${AVATAR_PARTS.bg.map((c) => html`<button type="button" class=${cx('swatch', a.bg === c && 'on')} style=${{ background: c }} onClick=${() => set({ bg: c })} aria-label=${'Background ' + c}></button>`)}
      </div></div>
      <div class="maker-row"><span class="maker-label">Color</span><div class="swatches small">
        ${AVATAR_PARTS.body.map((c) => html`<button type="button" class=${cx('swatch', a.body === c && 'on')} style=${{ background: c }} onClick=${() => set({ body: c })} aria-label=${'Body ' + c}></button>`)}
      </div></div>
    </div>
    ${part('ears')}${part('eyes')}${part('mouth')}${part('acc')}
    <${Toggle} checked=${a.blush} onChange=${(v) => set({ blush: v })} label="Rosy cheeks"/>
  </div>`;
}

export function ProfileEditor({ layerId, initialTab = 'profile' }) {
  const u = me();
  const [tab, setTab] = useState(initialTab);
  const [form, setForm] = useState({
    name: u.name, bio: u.bio || '', location: u.location || '', website: u.website || '', pronouns: u.pronouns || '',
    avatar: u.avatar, banner: u.banner || { type: 'grad', value: 0 }, accent: u.accent, featuredClub: u.featuredClub,
  });
  const [title, setTitleState] = useState(u.title);
  const [customText, setCustomText] = useState(u.title?.kind === 'custom' ? u.title.text : '');
  const [customColor, setCustomColor] = useState(u.title?.kind === 'custom' ? u.title.color : 'accent');
  const [pending, setPending] = useState({}); // new uploaded images not saved yet
  const [busy, setBusy] = useState(false);
  const avatarFile = useRef();
  const bannerFile = useRef();
  const stats = userStats(u.id);
  const clubs = userClubs(u.id);
  const set = (patch) => setForm({ ...form, ...patch });
  const previewUser = { ...u, ...form, avatar: pending.avatar ? { type: 'img', media: '__p_avatar' } : form.avatar };

  const save = async () => {
    if (!form.name.trim()) { setTab('profile'); errorToast('Display name can’t be empty'); return; }
    setBusy(true);
    try {
      const patch = { ...form, name: form.name.trim().slice(0, 40), bio: form.bio.trim().slice(0, 160), location: form.location.trim().slice(0, 30), website: safeUrl(form.website) ? form.website.trim() : '', pronouns: form.pronouns.trim().slice(0, 20) };
      if (pending.avatar) patch.avatar = { type: 'img', media: await addMedia(pending.avatar) };
      if (pending.banner) patch.banner = { type: 'img', media: await addMedia(pending.banner) };
      updateProfile(patch);
      if (title?.kind === 'custom') setTitle({ kind: 'custom', text: customText, color: customColor });
      else setTitle(title);
      toast('Profile saved', { icon: 'check' });
      closeLayer(layerId);
    } catch (e) { errorToast(e); }
    setBusy(false);
  };

  const avatarSrc = pending.avatar?.src || (form.avatar?.type === 'img' ? mediaSrc(form.avatar.media)?.src : null);

  return html`<div class="profile-editor">
    <div class="modal-top sticky">
      <button class="icon-btn" onClick=${() => closeLayer(layerId)} aria-label="Close"><${Icon} name="x"/></button>
      <strong>Edit profile</strong>
      <button class="btn btn-primary btn-sm" disabled=${busy} onClick=${save}>${busy ? 'Saving…' : 'Save'}</button>
    </div>
    <div class="pe-preview">
      ${pending.banner ? html`<div class="banner" style=${{ backgroundImage: `url("${pending.banner.src}")` }}></div>` : html`<${Banner} user=${previewUser}/>`}
      <div class="pe-avatar">${avatarSrc ? html`<span class="avatar avatar-ring" style=${{ width: 84, height: 84 }}><img src=${avatarSrc} alt=""/></span>` : html`<${Avatar} user=${previewUser} size=${84} link=${false} ring/>`}</div>
    </div>
    <${Tabs} tabs=${[{ id: 'profile', label: 'Profile' }, { id: 'avatar', label: 'Avatar' }, { id: 'banner', label: 'Banner' }, { id: 'title', label: 'Title' }, { id: 'style', label: 'Style' }]} active=${tab} onChange=${setTab} class="pe-tabs"/>
    <div class="pe-body">
      ${tab === 'profile' ? html`
        <${Field} label="Display name" count=${form.name.length} max=${40}><input class="input" value=${form.name} maxLength="40" onInput=${(e) => set({ name: e.currentTarget.value })}/></${Field}>
        <${Field} label="Bio" count=${form.bio.length} max=${160}><textarea class="input" rows="3" maxLength="160" value=${form.bio} onInput=${(e) => set({ bio: e.currentTarget.value })} placeholder="Say a little about yourself"></textarea></${Field}>
        <div class="grid-2">
          <${Field} label="Location"><input class="input" value=${form.location} maxLength="30" onInput=${(e) => set({ location: e.currentTarget.value })} placeholder="Somewhere cozy"/></${Field}>
          <${Field} label="Pronouns"><input class="input" value=${form.pronouns} maxLength="20" onInput=${(e) => set({ pronouns: e.currentTarget.value })} placeholder="optional"/></${Field}>
        </div>
        <${Field} label="Website" error=${form.website && !safeUrl(form.website) ? 'That doesn’t look like a link' : null}><input class="input" value=${form.website} maxLength="100" onInput=${(e) => set({ website: e.currentTarget.value })} placeholder="yoursite.com"/></${Field}>` : null}

      ${tab === 'avatar' ? html`
        <div class="row-gap wrap">
          <button class=${cx('btn btn-sm', form.avatar?.type === 'gen' && !pending.avatar ? 'btn-primary' : 'btn-outline')} onClick=${() => { setPending({ ...pending, avatar: null }); if (form.avatar?.type !== 'gen') set({ avatar: randomAvatar() }); }}>Creature</button>
          <button class=${cx('btn btn-sm', pending.avatar || form.avatar?.type === 'img' ? 'btn-primary' : 'btn-outline')} onClick=${() => avatarFile.current.click()}><${Icon} name="camera" size=${16}/> Upload photo</button>
          <button class="btn btn-sm btn-ghost" onClick=${() => { setPending({ ...pending, avatar: null }); set({ avatar: randomAvatar() }); }}><${Icon} name="shuffle" size=${16}/> Surprise me</button>
          <input ref=${avatarFile} type="file" accept="image/*" hidden onChange=${async (e) => { const f = e.currentTarget.files[0]; e.currentTarget.value = ''; if (!f) return; try { setPending({ ...pending, avatar: await cropSquare(f) }); } catch (err) { errorToast(err); } }}/>
        </div>
        ${form.avatar?.type === 'gen' && !pending.avatar ? html`<${AvatarMaker} value=${form.avatar} onChange=${(a) => set({ avatar: a })}/>` : html`<p class="muted small-text">${REMOTE ? 'Photos are cropped to a square and visible to everyone.' : 'Photos are cropped to a square and stored only in this browser.'}</p>`}` : null}

      ${tab === 'banner' ? html`
        <div class="banner-grid">
          ${BANNERS.map((g, i) => html`<button type="button" class=${cx('banner-opt', !pending.banner && form.banner.type === 'grad' && form.banner.value === i && 'on')} style=${{ background: g }}
            onClick=${() => { setPending({ ...pending, banner: null }); set({ banner: { type: 'grad', value: i } }); }} aria-label=${'Banner ' + (i + 1)}></button>`)}
        </div>
        <div class="row-gap wrap mt">
          <label class="btn btn-outline btn-sm color-btn">Solid color <input type="color" value=${form.banner.type === 'color' ? form.banner.value : '#ffd6e0'} onInput=${(e) => { setPending({ ...pending, banner: null }); set({ banner: { type: 'color', value: e.currentTarget.value } }); }}/></label>
          <button class="btn btn-outline btn-sm" onClick=${() => bannerFile.current.click()}><${Icon} name="image" size=${16}/> Upload image</button>
          <input ref=${bannerFile} type="file" accept="image/*" hidden onChange=${async (e) => { const f = e.currentTarget.files[0]; e.currentTarget.value = ''; if (!f) return; try { setPending({ ...pending, banner: await cropBanner(f) }); } catch (err) { errorToast(err); } }}/>
        </div>` : null}

      ${tab === 'title' ? html`
        <p class="muted small-text">Your title shows next to your name everywhere. Earn more by being part of the community.</p>
        <button type="button" class=${cx('title-opt', !title && 'on')} onClick=${() => setTitleState(null)}><span class="title-opt-name">No title</span></button>
        <div class=${cx('title-opt custom', title?.kind === 'custom' && 'on')} onClick=${() => setTitleState({ kind: 'custom' })}>
          <div class="title-opt-head"><span class="title-opt-name">Custom title</span>${customText ? html`<span class=${cx('title-pill', TITLE_CLASS[customColor])}>${customText}</span>` : null}</div>
          <input class="input" value=${customText} maxLength="24" placeholder="Write your own (24 characters)" onInput=${(e) => { setCustomText(e.currentTarget.value); setTitleState({ kind: 'custom' }); }}/>
          <div class="title-colors">${Object.entries(TITLE_COLORS).map(([k, l]) => html`<button type="button" class=${cx('title-pill', TITLE_CLASS[k], customColor === k && 'picked')} onClick=${(e) => { e.stopPropagation(); setCustomColor(k); setTitleState({ kind: 'custom' }); }}>${l}</button>`)}</div>
        </div>
        <div class="title-list">
          ${TITLES.map((t) => {
            const unlocked = !!u.unlocked[t.id];
            const [cur, goal] = t.goal ? t.goal(stats) : [unlocked ? 1 : 0, 1];
            return html`<button type="button" class=${cx('title-opt', title?.kind === 'badge' && title.id === t.id && 'on', !unlocked && 'locked')} disabled=${!unlocked}
              onClick=${() => setTitleState({ kind: 'badge', id: t.id })}>
              <div class="title-opt-head"><${TitlePill} title=${{ text: t.name, color: t.color }}/>${unlocked ? null : html`<${Icon} name="lock" size=${14}/>`}</div>
              <span class="title-opt-desc">${t.desc}</span>
              ${!unlocked && t.goal ? html`<span class="progress"><span style=${{ width: Math.min(100, (cur / goal) * 100) + '%' }}></span></span><span class="muted small-text">${Math.min(cur, goal)} / ${goal}</span>` : null}
            </button>`;
          })}
        </div>` : null}

      ${tab === 'style' ? html`
        <div class="field">
          <span class="field-label">Profile color</span>
          <span class="field-hint">Used for buttons and highlights when people visit your profile.</span>
          <div class="swatches">
            <button type="button" class=${cx('swatch theme-default', !form.accent && 'on')} onClick=${() => set({ accent: null })} title="Use theme color" aria-label="Use theme color"><${Icon} name="palette" size=${14}/></button>
            ${ACCENT_SWATCHES.map((c) => html`<button type="button" class=${cx('swatch', form.accent === c && 'on')} style=${{ background: c }} onClick=${() => set({ accent: c })} aria-label=${'Accent ' + c}></button>`)}
            <label class="swatch custom" style=${{ background: form.accent && !ACCENT_SWATCHES.includes(form.accent) ? form.accent : undefined }}><input type="color" value=${form.accent || '#ec5f93'} onInput=${(e) => set({ accent: e.currentTarget.value })} aria-label="Custom color"/>${form.accent && !ACCENT_SWATCHES.includes(form.accent) ? null : html`<${Icon} name="plus" size=${14}/>`}</label>
          </div>
        </div>
        <div class="field">
          <span class="field-label">Featured club</span>
          <span class="field-hint">Its badge appears next to your name.</span>
          ${clubs.length ? html`<div class="club-pick">
            <button type="button" class=${cx('chip', !form.featuredClub && 'on')} onClick=${() => set({ featuredClub: null })}>None</button>
            ${clubs.map((c) => html`<button type="button" class=${cx('chip', form.featuredClub === c.id && 'on')} onClick=${() => set({ featuredClub: c.id })}><${Pic} item=${c} size=${18}/> ${raw(c.name)}</button>`)}
          </div>` : html`<p class="muted small-text">Join a club first. <a class="link" href="#/clubs">Browse clubs</a></p>`}
        </div>` : null}
    </div>
  </div>`;
}
