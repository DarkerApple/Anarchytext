import { html, raw, t, tx, useState, useRef, useEffect } from '../lib.js';
import { Icon } from '../icons.js';
import { Avatar, AutoTextarea, CharRing, cx, UserName, RichText, Time, Pic } from './common.js';
import {
  me, getPost, getUser, createPost, editPost, addMedia, userClubs, getClub, POST_LIMIT, allTags, state,
} from '../store.js';
import { toast, errorToast, closeLayer, openMenu } from '../ui.js';
import { navigate } from '../router.js';
import { compressImage, graphemeLength, HOUR, DAY } from '../utils.js';
import { QuoteEmbed } from './PostCard.js';
import { canEdit, editPicked } from './ImageEditor.js';

const EMOJI = ['😊', '🥹', '😂', '🥲', '😍', '🤔', '😴', '😭', '😤', '🫠', '🥳', '😎', '🙌', '👏', '👍', '🫶', '💖', '💛', '💚', '💙', '💜', '🤍', '✨', '🌸', '🌷', '🍀', '🌙', '⭐', '☁️', '🌈', '🔥', '🎉', '🍓', '🍰', '🧋', '☕', '🍜', '🐰', '🐱', '🐻', '🐶', '🐸', '🎮', '🎨', '🎧', '📚', '💻', '📸'];
const KAOMOJI = ['(◕‿◕)', '(｡•̀ᴗ-)✧', '(づ｡◕‿‿◕｡)づ', '(╥﹏╥)', '(ノ´ヮ`)ノ*: ･ﾟ', '( ˘ω˘ )', '(=^･ω･^=)', 'ʕ•ᴥ•ʔ', '(￣▽￣)ノ', '(⁄ ⁄•⁄ω⁄•⁄ ⁄)', '٩(◕‿◕)۶', '(・_・;)', '¯\\_(ツ)_/¯', '(ง •̀_•́)ง', '(っ˘ڡ˘ς)', '♡(˃͈ દ ˂͈ ༶ )'];

export function EmojiPanel({ onPick }) {
  const [tab, setTab] = useState('emoji');
  return html`<div class="emoji-panel" onClick=${(e) => e.stopPropagation()}>
    <div class="emoji-tabs">
      <button type="button" class=${cx('chip', tab === 'emoji' && 'on')} onClick=${() => setTab('emoji')}>Emoji</button>
      <button type="button" class=${cx('chip', tab === 'kao' && 'on')} onClick=${() => setTab('kao')}>Kaomoji</button>
    </div>
    <div class=${cx('emoji-grid', tab === 'kao' && 'kao')}>
      ${(tab === 'emoji' ? EMOJI : KAOMOJI).map((e) => html`<button type="button" class="emoji-btn" onClick=${() => onPick(e)}>${e}</button>`)}
    </div>
  </div>`;
}

// Textarea with @mention and #tag suggestions.
export function MentionTextarea({ value, setValue, inputRef, onSubmit, ...rest }) {
  const local = useRef();
  const ref = inputRef || local;
  const [sug, setSug] = useState(null); // {kind, start, items, active}
  const compute = (text, caret) => {
    const before = text.slice(0, caret);
    const m = before.match(/(^|[\s(])([@#])([\p{L}\p{N}_]{0,30})$/u);
    if (!m) return setSug(null);
    const kind = m[2];
    const q = m[3].toLowerCase();
    let items;
    if (kind === '@') {
      items = Object.values(state.db.users)
        .filter((u) => u.handle.includes(q) || u.name.toLowerCase().includes(q))
        .slice(0, 5).map((u) => ({ value: u.handle, user: u }));
    } else {
      if (!q) return setSug(null);
      items = allTags().filter(([t]) => t.startsWith(q) && t !== q).slice(0, 5).map(([t, n]) => ({ value: t, count: n }));
    }
    if (!items.length) return setSug(null);
    setSug({ kind, start: caret - q.length, caret, items, active: 0 });
  };
  const choose = (item) => {
    const el = ref.current;
    const text = value;
    const insert = item.value + ' ';
    const next = text.slice(0, sug.start) + insert + text.slice(sug.caret);
    setValue(next);
    setSug(null);
    requestAnimationFrame(() => { if (el) { el.focus(); const pos = sug.start + insert.length; el.setSelectionRange(pos, pos); } });
  };
  const onKeyDown = (e) => {
    if (sug) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setSug({ ...sug, active: (sug.active + 1) % sug.items.length }); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setSug({ ...sug, active: (sug.active - 1 + sug.items.length) % sug.items.length }); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); choose(sug.items[sug.active]); return; }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setSug(null); return; }
    }
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && onSubmit) { e.preventDefault(); onSubmit(); }
  };
  return html`<div class="mention-wrap">
    <${AutoTextarea} inputRef=${ref} value=${value} onKeyDown=${onKeyDown}
      onInput=${(e) => { setValue(e.currentTarget.value); compute(e.currentTarget.value, e.currentTarget.selectionStart); }}
      onClick=${(e) => compute(e.currentTarget.value, e.currentTarget.selectionStart)}
      onBlur=${() => setTimeout(() => setSug(null), 150)} ...${rest}/>
    ${sug ? html`<div class="suggest" role="listbox">
      ${sug.items.map((it, i) => html`<button type="button" role="option" aria-selected=${i === sug.active} class=${cx('suggest-item', i === sug.active && 'active')}
        onMouseDown=${(e) => { e.preventDefault(); choose(it); }}>
        ${it.user ? html`<${Avatar} user=${it.user} size=${28} link=${false}/><span class="suggest-name">${raw(it.user.name)}</span><span class="muted">${raw('@' + it.user.handle)}</span>`
          : html`<span class="suggest-hash">#</span><span class="suggest-name">${it.value}</span><span class="muted">${it.count} posts</span>`}
      </button>`)}
    </div>` : null}
  </div>`;
}

export function insertAtCursor(el, value, text, setValue) {
  if (!el) { setValue(value + text); return; }
  const s = el.selectionStart ?? value.length, e = el.selectionEnd ?? value.length;
  const next = value.slice(0, s) + text + value.slice(e);
  setValue(next);
  requestAnimationFrame(() => { el.focus(); el.setSelectionRange(s + text.length, s + text.length); });
}

export async function pickImages(files, current, max) {
  const out = [];
  const list = Array.from(files || []).slice(0, Math.max(0, max - current));
  if (files && files.length > max - current) toast(t('You can add up to {n} images', { n: max }), { icon: 'image' });
  for (const f of list) {
    // Keep the original file so the picture can be cropped later without losing quality.
    try { out.push({ ...(await compressImage(f)), file: f, key: Math.random().toString(36).slice(2) }); } catch (e) { errorToast(e); }
  }
  return out;
}

const DURATIONS = [[HOUR, '1 hour'], [6 * HOUR, '6 hours'], [DAY, '1 day'], [3 * DAY, '3 days'], [7 * DAY, '7 days']];

export function Composer({ replyTo = null, quoteOf = null, clubId = null, inline = false, autoFocus = false, layerId, placeholder, draftKey, onPosted }) {
  const u = me();
  const draftId = draftKey ? 'anarchytext:draft:' + draftKey + ':' + (u?.id || '') : null;
  const [text, setText] = useState(() => { try { return (draftId && localStorage.getItem(draftId)) || ''; } catch { return ''; } });
  const [images, setImages] = useState([]);
  const [poll, setPoll] = useState(null);
  const [sensitive, setSensitive] = useState(false);
  const [audience, setAudience] = useState(clubId);
  const [emoji, setEmoji] = useState(false);
  const [busy, setBusy] = useState(false);
  const [focused, setFocused] = useState(autoFocus);
  const [drag, setDrag] = useState(false);
  const taRef = useRef();
  const fileRef = useRef();

  useEffect(() => { if (autoFocus) setTimeout(() => taRef.current && taRef.current.focus(), 60); }, []);
  useEffect(() => {
    if (!draftId) return;
    const t = setTimeout(() => { try { text ? localStorage.setItem(draftId, text) : localStorage.removeItem(draftId); } catch { /* ignore */ } }, 300);
    return () => clearTimeout(t);
  }, [text]);
  useEffect(() => {
    if (!emoji) return;
    const close = () => setEmoji(false);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [emoji]);

  if (!u) return null;
  const len = graphemeLength(text);
  const pollValid = !poll || poll.options.filter((o) => o.trim()).length >= 2;
  const canPost = !busy && len <= POST_LIMIT && pollValid && (text.trim() || images.length || (poll && pollValid) || quoteOf);
  const expanded = !inline || focused || text || images.length || poll;
  const audienceClub = audience ? getClub(audience) : null;
  const myClubs = userClubs(u.id);

  const addFiles = async (files) => {
    if (poll) { toast('Remove the poll to add images', { icon: 'image' }); return; }
    const imgs = await pickImages(files, images.length, 4);
    setImages((cur) => [...cur, ...imgs].slice(0, 4));
  };
  const editAt = async (img) => {
    try {
      const next = await editPicked(img);
      if (next !== img) setImages((cur) => cur.map((x) => (x === img ? next : x)));
    } catch (e) { errorToast(e); }
  };

  const submit = async () => {
    if (!canPost) return;
    setBusy(true);
    try {
      const media = [];
      for (const img of images) media.push(await addMedia({ src: img.src, w: img.w, h: img.h }));
      const p = createPost({
        text, media, replyTo, quoteOf, sensitive, clubId: replyTo ? null : audience,
        poll: poll ? { options: poll.options.filter((o) => o.trim()), duration: poll.duration } : null,
      });
      setText(''); setImages([]); setPoll(null); setSensitive(false); setFocused(false);
      if (draftId) try { localStorage.removeItem(draftId); } catch { /* ignore */ }
      if (layerId) closeLayer(layerId);
      toast(replyTo ? 'Reply sent' : 'Your post was sent', { icon: 'check', action: 'View', onAction: () => navigate('#/post/' + p.id) });
      onPosted && onPosted(p);
    } catch (e) {
      errorToast(e);
    } finally {
      setBusy(false);
    }
  };

  const chooseAudience = (e) => {
    openMenu(e.currentTarget, [
      { label: 'Everyone', icon: 'globe', checked: !audience, onClick: () => setAudience(null) },
      ...myClubs.map((c) => ({ label: c.name, pic: c, checked: audience === c.id, onClick: () => setAudience(c.id) })),
      myClubs.length ? null : { label: 'Join a club to post there', icon: 'users', onClick: () => navigate('#/clubs') },
    ].filter(Boolean), { align: 'left', title: 'Choose audience' });
  };

  return html`<div class=${cx('composer', inline && 'inline', expanded && 'expanded', drag && 'dragging')}
    onDragOver=${(e) => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); setDrag(true); } }}
    onDragLeave=${() => setDrag(false)}
    onDrop=${(e) => { e.preventDefault(); setDrag(false); addFiles(e.dataTransfer.files); }}>
    <div class="composer-row">
      <${Avatar} user=${u} size=${42} link=${false}/>
      <div class="composer-main">
        ${!replyTo && expanded ? html`<button type="button" class="audience-btn" onClick=${chooseAudience}>
          ${audienceClub ? html`<${Pic} item=${audienceClub} size=${16}/> ${raw(audienceClub.name)}` : html`<${Icon} name="globe" size=${14}/> Everyone`}<${Icon} name="chevronDown" size=${14}/>
        </button>` : null}
        <${MentionTextarea} value=${text} setValue=${setText} inputRef=${taRef} onSubmit=${submit}
          placeholder=${placeholder || (replyTo ? 'Post your reply' : quoteOf ? 'Add a comment' : 'What’s happening?')}
          class="composer-input" minRows=${inline && !expanded ? 1 : 2} maxLength=${POST_LIMIT * 2} autofocus=${autoFocus || undefined}
          onFocus=${() => setFocused(true)} aria-label="Post text"/>
        ${images.length ? html`<div class=${cx('composer-media', 'n' + images.length)}>
          ${images.map((img, i) => html`<div class="cm-item" key=${img.key}><img src=${img.src} alt=""/>
            ${canEdit(img) ? html`<button type="button" class="cm-edit" aria-label="Crop and resize image" onClick=${() => editAt(img)}><${Icon} name="crop" size=${15}/> Edit</button>` : null}
            <button type="button" class="cm-remove" aria-label="Remove image" onClick=${() => setImages(images.filter((_, j) => j !== i))}><${Icon} name="x" size=${16}/></button></div>`)}
        </div>` : null}
        ${poll ? html`<div class="poll-editor">
          ${poll.options.map((o, i) => html`<div class="poll-edit-row">
            <input class="input" value=${o} maxLength="40" placeholder=${'Choice ' + (i + 1) + (i > 1 ? ' (optional)' : '')}
              onInput=${(e) => { const opts = [...poll.options]; opts[i] = e.currentTarget.value; setPoll({ ...poll, options: opts }); }}/>
            ${i > 1 ? html`<button type="button" class="icon-btn" aria-label="Remove choice" onClick=${() => setPoll({ ...poll, options: poll.options.filter((_, j) => j !== i) })}><${Icon} name="x" size=${16}/></button>` : null}
          </div>`)}
          <div class="poll-edit-foot">
            ${poll.options.length < 4 ? html`<button type="button" class="btn btn-ghost btn-sm" onClick=${() => setPoll({ ...poll, options: [...poll.options, ''] })}><${Icon} name="plus" size=${16}/> Add choice</button>` : html`<span></span>`}
            <label class="poll-duration">Ends in
              <select class="select" value=${poll.duration} onChange=${(e) => setPoll({ ...poll, duration: Number(e.currentTarget.value) })}>
                ${DURATIONS.map(([v, l]) => html`<option value=${v}>${l}</option>`)}
              </select>
            </label>
            <button type="button" class="btn btn-ghost btn-sm danger-text" onClick=${() => setPoll(null)}>Remove poll</button>
          </div>
        </div>` : null}
        ${quoteOf ? html`<${QuoteEmbed} id=${quoteOf}/>` : null}
        ${expanded ? html`<div class="composer-tools">
          <div class="tools-left">
            <button type="button" class="icon-btn accent" aria-label="Add images" title="Add images" disabled=${images.length >= 4 || !!poll} onClick=${() => fileRef.current.click()}><${Icon} name="image"/></button>
            <input ref=${fileRef} type="file" accept="image/*" multiple hidden onChange=${(e) => { addFiles(e.currentTarget.files); e.currentTarget.value = ''; }}/>
            ${!replyTo ? html`<button type="button" class="icon-btn accent" aria-label="Add poll" title="Poll" disabled=${!!poll || images.length > 0} onClick=${() => setPoll({ options: ['', ''], duration: DAY })}><${Icon} name="poll"/></button>` : null}
            <span class="emoji-anchor">
              <button type="button" class="icon-btn accent" aria-label="Emoji" title="Emoji" onClick=${(e) => { e.stopPropagation(); setEmoji(!emoji); }}><${Icon} name="smile"/></button>
              ${emoji ? html`<${EmojiPanel} onPick=${(em) => insertAtCursor(taRef.current, text, em, setText)}/>` : null}
            </span>
            <button type="button" class=${cx('icon-btn accent', sensitive && 'on')} aria-pressed=${sensitive} aria-label="Mark as sensitive" title="Mark as sensitive" onClick=${() => setSensitive(!sensitive)}><${Icon} name=${sensitive ? 'eyeOff' : 'eye'}/></button>
          </div>
          <div class="tools-right">
            <${CharRing} count=${len} max=${POST_LIMIT}/>
            <button type="button" class="btn btn-primary" disabled=${!canPost} onClick=${submit}>${busy ? 'Posting…' : replyTo ? 'Reply' : 'Post'}</button>
          </div>
        </div>` : null}
      </div>
    </div>
    ${drag ? html`<div class="drop-hint"><${Icon} name="image" size=${28}/> Drop images to attach</div>` : null}
  </div>`;
}

export function ComposeModal({ replyTo, quoteOf, clubId, layerId }) {
  const parent = replyTo ? getPost(replyTo) : null;
  const pa = parent ? getUser(parent.authorId) : null;
  return html`<div class="compose-modal">
    <div class="modal-top">
      <button class="icon-btn" onClick=${() => closeLayer(layerId)} aria-label="Close"><${Icon} name="x"/></button>
      <strong>${replyTo ? 'Reply' : quoteOf ? 'Quote post' : 'New post'}</strong>
      <span></span>
    </div>
    ${parent ? html`<div class="reply-parent">
      <div class="post-side"><${Avatar} user=${pa} size=${40} link=${false}/><span class="thread-line"></span></div>
      <div>
        <div class="post-head"><${UserName} user=${pa} link=${false}/><span class="dot">·</span><${Time} ts=${parent.createdAt}/></div>
        <${RichText} text=${parent.text.length > 280 ? parent.text.slice(0, 280) + '…' : parent.text} class="post-text"/>
        <div class="replying">${tx('Replying to {handle}', { handle: html`<strong>${raw('@' + pa.handle)}</strong>` })}</div>
      </div>
    </div>` : null}
    <${Composer} replyTo=${replyTo} quoteOf=${quoteOf} clubId=${clubId} autoFocus layerId=${layerId} draftKey=${!replyTo && !quoteOf ? 'post' : null}/>
  </div>`;
}

export function EditPostModal({ postId, layerId }) {
  const p = getPost(postId);
  const [text, setText] = useState(p?.text || '');
  if (!p) return null;
  const len = graphemeLength(text);
  const save = () => {
    try { editPost(postId, text); toast('Post updated', { icon: 'check' }); closeLayer(layerId); } catch (e) { errorToast(e); }
  };
  return html`<div class="compose-modal">
    <div class="modal-top">
      <button class="icon-btn" onClick=${() => closeLayer(layerId)} aria-label="Close"><${Icon} name="x"/></button>
      <strong>Edit post</strong><span></span>
    </div>
    <div class="composer"><div class="composer-row"><${Avatar} user=${me()} size=${42} link=${false}/><div class="composer-main">
      <${MentionTextarea} value=${text} setValue=${setText} class="composer-input" onSubmit=${save} autoFocus/>
      <div class="composer-tools"><div class="tools-left muted small-text">Edits are marked on the post.</div>
      <div class="tools-right"><${CharRing} count=${len} max=${POST_LIMIT}/><button class="btn btn-primary" disabled=${len > POST_LIMIT || !text.trim()} onClick=${save}>Save</button></div></div>
    </div></div></div>
  </div>`;
}
