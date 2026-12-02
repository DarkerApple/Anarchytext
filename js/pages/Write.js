import { html, raw, useState, useEffect, useRef } from '../lib.js';
import { t } from '../i18n.js';
import { Icon } from '../icons.js';
import { PageHeader, Field, Toggle, cx, Empty, CategoryChip, Pic } from '../components/common.js';
import { MentionTextarea, pickImages, EmojiPanel, insertAtCursor } from '../components/Composer.js';
import { TagInput } from '../components/ThreadBits.js';
import { canEdit, editPicked } from '../components/ImageEditor.js';
import { navigate, back } from '../router.js';
import {
  state, me, boardBySlug, threadByNo, createThread, updateThread, addMedia, addCategory, canAddCategory, mediaSrc,
  allTags, CATEGORY_COLORS, THREAD_TITLE_LIMIT, THREAD_BODY_LIMIT, subscriberCount, canStartThread,
} from '../store.js';
import { toast, errorToast } from '../ui.js';
import { useTitle } from './util.js';

const MAX_IMAGES = 10;

// "Choose a board" with search, for when there are hundreds of them.
// Your boards come first.
function BoardPicker({ boards, value, onChange }) {
  const u = me();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [hi, setHi] = useState(0);
  const ref = useRef();
  const listRef = useRef();
  const inputRef = useRef();
  const cur = boards.find((b) => b.id === value);
  useEffect(() => { if (open) inputRef.current?.focus(); }, [open]);
  useEffect(() => {
    if (!open) return;
    const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);
  useEffect(() => { listRef.current?.querySelector('.hi')?.scrollIntoView({ block: 'nearest' }); }, [hi, open]);
  const term = q.trim().toLowerCase().replace(/^b\//, '');
  const list = (term ? boards.filter((b) => (b.name + ' ' + b.slug + ' ' + (b.description || '')).toLowerCase().includes(term)) : boards).slice(0, 80);
  const subbed = (b) => !!(u && (b.subscribers[u.id] || b.ownerId === u.id));
  const firstOther = list.findIndex((b) => !subbed(b));
  const pick = (b) => { onChange(b.id); setOpen(false); setQ(''); };
  const onKey = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(list.length - 1, h + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (list[hi]) pick(list[hi]); }
  };
  return html`<div class="bpick" ref=${ref} onKeyDown=${(e) => { if (open && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); ref.current?.querySelector('.bpick-btn')?.focus(); } }}>
    <button type="button" class="bpick-btn" aria-haspopup="listbox" aria-expanded=${open} onClick=${() => { setOpen(!open); setHi(Math.max(0, list.findIndex((b) => b.id === value))); }}>
      ${cur ? html`<${Pic} item=${cur} size=${30}/><span class="bpick-name"><strong>${raw(cur.name)}</strong><span class="muted">${raw('b/' + cur.slug)}</span></span>`
        : html`<span class="bpick-name">Choose a board</span>`}
      <${Icon} name="chevronDown" size=${18}/>
    </button>
    ${open ? html`<div class="bpick-pop">
      <label class="bpick-search"><${Icon} name="search" size=${16}/>
        <input ref=${inputRef} class="input" value=${q} placeholder="Search boards" aria-label="Search boards" autocomplete="off"
          onInput=${(e) => { setQ(e.currentTarget.value); setHi(0); }} onKeyDown=${onKey}/></label>
      <ul class="bpick-list" role="listbox" aria-label="Boards" ref=${listRef}>
        ${list.map((b, i) => html`
          ${!term && i === 0 && subbed(b) ? html`<li class="bpick-group" role="presentation">Your boards</li>` : null}
          ${!term && i === firstOther && firstOther >= 0 ? html`<li class="bpick-group" role="presentation">${firstOther ? 'Other boards' : 'Boards'}</li>` : null}
          <li role="option" aria-selected=${b.id === value} class=${cx('bpick-item', i === hi && 'hi', b.id === value && 'on')}
            onMouseEnter=${() => setHi(i)} onClick=${() => pick(b)}>
            <${Pic} item=${b} size=${30}/>
            <span class="bpick-name"><strong>${raw(b.name)}</strong><span class="muted">${raw('b/' + b.slug)} · ${t(subscriberCount(b) === 1 ? '{n} subscriber' : '{n} subscribers', { n: subscriberCount(b) })}</span></span>
            ${b.id === value ? html`<${Icon} name="check" size=${18}/>` : null}
          </li>`)}
        ${!list.length ? html`<li class="bpick-empty muted" role="presentation">No boards match</li>` : null}
      </ul>
    </div>` : null}
  </div>`;
}

export function WritePage({ slug, no }) {
  const u = me();
  const editing = no != null;
  const initialBoard = slug ? boardBySlug(slug) : null;
  const thread = editing && initialBoard ? threadByNo(initialBoard.id, no) : null;
  // Only boards this person may start threads in (e.g. not Announcements).
  const boards = Object.values(state.db.boards).filter(canStartThread)
    .sort((a, b) => (b.subscribers[u?.id] ? 1 : 0) - (a.subscribers[u?.id] ? 1 : 0) || subscriberCount(b) - subscriberCount(a));
  const startBoard = initialBoard && (editing || canStartThread(initialBoard)) ? initialBoard : boards[0];
  const [boardId, setBoardId] = useState(startBoard?.id);
  const board = state.db.boards[boardId];
  const draftKey = !editing && u ? `anarchytext:draft:thread:${u.id}` : null;
  const draft = (() => { try { return draftKey ? JSON.parse(localStorage.getItem(draftKey) || 'null') : null; } catch { return null; } })();

  const [title, setTitle] = useState(thread?.title ?? draft?.title ?? '');
  const [body, setBody] = useState(thread?.body ?? draft?.body ?? '');
  const [tags, setTags] = useState(thread?.tags ?? draft?.tags ?? []);
  const [catId, setCatId] = useState(thread?.categoryId ?? (draft?.boardId === boardId ? draft?.catId : null) ?? null);
  const [nsfw, setNsfw] = useState(thread?.nsfw ?? false);
  const [images, setImages] = useState(() => (thread?.media || []).map((id) => ({ id, ...mediaSrc(id) })).filter((x) => x.src));
  const [newCat, setNewCat] = useState(null); // {name, color}
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState({});
  const [emoji, setEmoji] = useState(false);
  const fileRef = useRef();
  const bodyRef = useRef();
  useTitle(editing ? 'Edit thread' : 'Write thread');

  useEffect(() => {
    if (!draftKey) return;
    const t = setTimeout(() => {
      try {
        if (title || body || tags.length) localStorage.setItem(draftKey, JSON.stringify({ title, body, tags, boardId, catId }));
        else localStorage.removeItem(draftKey);
      } catch { /* ignore */ }
    }, 400);
    return () => clearTimeout(t);
  }, [title, body, tags, boardId, catId]);
  useEffect(() => {
    if (!emoji) return;
    const close = () => setEmoji(false);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [emoji]);

  if (!u) return html`<div><${PageHeader} title="Write thread" backTo="#/threads"/><${Empty} title="Log in to write threads" action=${html`<a class="btn btn-primary" href="#/login">Log in</a>`}/></div>`;
  if (editing && (!thread || thread.authorId !== u.id)) return html`<div><${PageHeader} title="Edit thread" backTo="#/threads"/><${Empty} mood="sad" title="You can’t edit this thread"/></div>`;
  if (!board) return html`<div><${PageHeader} title="Write thread" backTo=${initialBoard ? '#/b/' + initialBoard.slug : '#/threads'}/><${Empty} title="No boards you can post in yet"
    body=${initialBoard ? 'Only this board’s managers can start threads here. You can still comment.' : 'Start your own board, then write the first thread.'}
    action=${html`<a class="btn btn-primary" href="#/boards/new">Create a board</a>`}/></div>`;

  const cat = board.categories.find((c) => c.id === catId) || null;
  const isNsfwCat = cat?.name === 'NSFW';
  const canNew = canAddCategory(board);

  const addFiles = async (files) => {
    const imgs = await pickImages(files, images.length, MAX_IMAGES);
    setImages((cur) => [...cur, ...imgs].slice(0, MAX_IMAGES));
  };
  const editAt = async (img) => {
    try {
      const next = await editPicked(img);
      if (next !== img) setImages((cur) => cur.map((x) => (x === img ? next : x)));
    } catch (e) { errorToast(e); }
  };

  const createCategory = () => {
    try {
      const c = addCategory(board.id, newCat.name, newCat.color);
      setCatId(c.id);
      setNewCat(null);
      toast(t('Category “{cat}” added to {board}', { cat: c.name, board: board.name }), { icon: 'tag' });
    } catch (e) { errorToast(e); }
  };

  const submit = async (e) => {
    e && e.preventDefault();
    const errs = {};
    if (!cat) errs.cat = 'Pick a category';
    if (title.trim().length < 2) errs.title = 'Add a title';
    if (title.length > THREAD_TITLE_LIMIT) errs.title = 'Title is too long';
    if (!body.trim() && !images.length) errs.body = 'Write something in the body';
    setErrors(errs);
    if (Object.keys(errs).length) { document.querySelector('.has-error, .cat-error')?.scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }
    setBusy(true);
    try {
      const media = [];
      for (const img of images) media.push(img.id || await addMedia({ src: img.src, w: img.w, h: img.h }));
      if (editing) {
        updateThread(thread.id, { title, body, tags, categoryId: cat.id, nsfw: nsfw || isNsfwCat, media });
        toast('Thread updated', { icon: 'check' });
        navigate(`#/b/${board.slug}/${thread.no}`, { replace: true });
      } else {
        const t = await createThread({ boardId: board.id, title, body, media, categoryId: cat.id, tags, nsfw: nsfw || isNsfwCat });
        try { localStorage.removeItem(draftKey); } catch { /* ignore */ }
        toast('Thread posted', { icon: 'check' });
        navigate(`#/b/${board.slug}/${t.no}`, { replace: true });
      }
    } catch (err) {
      errorToast(err);
    } finally {
      setBusy(false);
    }
  };

  return html`<form class="write-page" onSubmit=${submit} style=${{ '--board': board.color }}>
    <${PageHeader} title=${editing ? 'Edit thread' : 'Write a thread'} sub=${raw(board.name)} backTo=${'#/b/' + board.slug}
      actions=${html`<button class="btn btn-primary btn-sm" type="submit" disabled=${busy}>${busy ? 'Saving…' : editing ? 'Save' : 'Post'}</button>`}/>
    <div class="write-body">
      ${!editing ? html`<div class="field"><span class="field-label">Board</span>
        <${BoardPicker} boards=${boards} value=${boardId} onChange=${(id) => { if (id !== boardId) { setBoardId(id); setCatId(null); } }}/>
      </div>` : null}

      <div class=${cx('field', errors.cat && 'has-error cat-error')}>
        <span class="field-label">Category</span>
        <div class="cat-picker">
          ${board.categories.map((c) => html`<${CategoryChip} key=${c.id} cat=${c} active=${catId === c.id} onClick=${() => { setCatId(c.id); setErrors({ ...errors, cat: null }); if (c.name === 'NSFW') setNsfw(true); }}/>`)}
          ${canNew && !newCat ? html`<button type="button" class="cat-chip add" onClick=${() => setNewCat({ name: '', color: CATEGORY_COLORS[board.categories.length % CATEGORY_COLORS.length] })}><${Icon} name="plus" size=${14}/> New category</button>` : null}
        </div>
        ${newCat ? html`<div class="new-cat">
          <input class="input" placeholder="Category name" maxLength="16" value=${newCat.name} autofocus
            onInput=${(e) => setNewCat({ ...newCat, name: e.currentTarget.value })}
            onKeyDown=${(e) => { if (e.key === 'Enter') { e.preventDefault(); createCategory(); } if (e.key === 'Escape') setNewCat(null); }}/>
          <div class="swatches small">${CATEGORY_COLORS.map((col) => html`<button type="button" class=${cx('swatch', newCat.color === col && 'on')} style=${{ background: col }} aria-label=${t('Color {c}', { c: col })} onClick=${() => setNewCat({ ...newCat, color: col })}></button>`)}</div>
          <div class="row-gap"><button type="button" class="btn btn-primary btn-sm" disabled=${!newCat.name.trim()} onClick=${createCategory}>Add</button><button type="button" class="btn btn-ghost btn-sm" onClick=${() => setNewCat(null)}>Cancel</button></div>
          <span class="field-hint">${t('New categories are added to {name} for everyone.', { name: board.name })}</span>
        </div>` : null}
        ${errors.cat ? html`<span class="field-error">${errors.cat}</span>` : !canNew ? html`<span class="field-hint">Only the board manager can add categories here.</span>` : null}
      </div>

      <${Field} label="Title" error=${errors.title} count=${title.length} max=${THREAD_TITLE_LIMIT}>
        <input class="input input-lg" value=${title} maxLength=${THREAD_TITLE_LIMIT + 20} placeholder="Give it a clear title"
          onInput=${(e) => { setTitle(e.currentTarget.value); if (errors.title) setErrors({ ...errors, title: null }); }}/>
      </${Field}>

      <div class=${cx('field', errors.body && 'has-error')}>
        <span class="field-label">Body<span class="field-count">${body.length > THREAD_BODY_LIMIT * 0.8 ? `${body.length}/${THREAD_BODY_LIMIT}` : ''}</span></span>
        <div class="body-editor">
          <${MentionTextarea} value=${body} setValue=${(v) => { setBody(v); if (errors.body) setErrors({ ...errors, body: null }); }} inputRef=${bodyRef}
            placeholder="Share the details. @mention people and use #tags." minRows=${8} maxHeight=${900} maxLength=${THREAD_BODY_LIMIT} class="body-input" onSubmit=${submit}/>
          <div class="body-tools">
            <button type="button" class="icon-btn accent" onClick=${() => fileRef.current.click()} disabled=${images.length >= MAX_IMAGES} aria-label="Add images"><${Icon} name="image"/></button>
            <input ref=${fileRef} type="file" accept="image/*" multiple hidden onChange=${(e) => { addFiles(e.currentTarget.files); e.currentTarget.value = ''; }}/>
            <span class="emoji-anchor"><button type="button" class="icon-btn accent" aria-label="Emoji" onClick=${(e) => { e.stopPropagation(); setEmoji(!emoji); }}><${Icon} name="smile"/></button>
              ${emoji ? html`<${EmojiPanel} onPick=${(em) => insertAtCursor(bodyRef.current, body, em, setBody)}/>` : null}</span>
            <span class="muted small-text">${images.length}/${MAX_IMAGES} images</span>
          </div>
        </div>
        ${errors.body ? html`<span class="field-error">${errors.body}</span>` : null}
        ${images.length ? html`<div class="write-images">${images.map((img, i) => html`<div class="cm-item" key=${img.key || img.id || i}><img src=${img.src} alt=""/>
          ${canEdit(img) ? html`<button type="button" class="cm-edit" aria-label="Crop and resize image" onClick=${() => editAt(img)}><${Icon} name="crop" size=${15}/> Edit</button>` : null}
          <button type="button" class="cm-remove" aria-label="Remove image" onClick=${() => setImages(images.filter((_, j) => j !== i))}><${Icon} name="x" size=${16}/></button></div>`)}</div>` : null}
      </div>

      <div class="field">
        <span class="field-label">Tags</span>
        <${TagInput} tags=${tags} setTags=${setTags} suggestions=${allTags().map(([t]) => t)}/>
        <span class="field-hint">Up to 10. Letters, numbers and _ only.</span>
      </div>

      <div class="card pad-sm">
        <${Toggle} checked=${nsfw || isNsfwCat} disabled=${isNsfwCat} onChange=${setNsfw} label="Mark as NSFW"
          desc=${isNsfwCat ? 'Threads in the NSFW category are always marked.' : 'Blurs the thread for people who haven’t opted in.'}/>
      </div>

      <div class="write-foot">
        <button type="button" class="btn btn-ghost" onClick=${() => back('#/b/' + board.slug)}>Cancel</button>
        <button type="submit" class="btn btn-primary btn-lg" disabled=${busy}>${busy ? 'Saving…' : editing ? 'Save changes' : 'Post thread'}</button>
      </div>
      ${draftKey && (title || body) ? html`<p class="muted small-text center">Draft saved on this device.</p>` : null}
    </div>
  </form>`;
}
