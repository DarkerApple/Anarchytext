import { html, useState } from '../lib.js';
import { Icon } from '../icons.js';
import { PageHeader, Field, Toggle, cx, Empty, CategoryChip } from '../components/common.js';
import { navigate } from '../router.js';
import {
  me, boardBySlug, createBoard, updateBoard, deleteBoard, addCategory, updateCategory, removeCategory, moveCategory,
  DEFAULT_CATEGORIES, CATEGORY_COLORS, validateSlug, boardThreadList, isBoardManager,
} from '../store.js';
import { toast, errorToast, confirmDialog } from '../ui.js';
import { slugify } from '../utils.js';
import { useTitle } from './util.js';

export const ICON_CHOICES = ['💬', '🛋️', '🎮', '🎨', '📚', '📺', '🎧', '🍰', '🐱', '🐶', '🌸', '🌙', '⭐', '🔥', '💡', '🧪', '🧵', '📷', '🎬', '⚽', '🏀', '🎤', '🧸', '🍜', '☕', '🌿', '🚀', '🛠️', '💻', '📝', '🪴', '🍓', '🦊', '🐸', '🐧', '🌈', '🎲', '🧩', '🎹', '✈️'];
export const COLOR_CHOICES = ['#ffc7d9', '#ffd8c2', '#fff0b3', '#d6f5c9', '#c9f0e4', '#c9e8ff', '#c7d2ff', '#e4d4ff', '#f3c7ff', '#e8ddd2', '#d9d9e3', '#ffb3b3'];

export function IconPicker({ value, onChange }) {
  const [custom, setCustom] = useState('');
  return html`<div class="icon-picker">
    ${ICON_CHOICES.map((e) => html`<button type="button" class=${cx('icon-choice', value === e && 'on')} onClick=${() => onChange(e)} aria-label=${'Icon ' + e}>${e}</button>`)}
    <input class="input icon-custom" value=${custom} maxLength="4" placeholder="Other" aria-label="Custom emoji"
      onInput=${(e) => { const v = e.currentTarget.value.trim(); setCustom(v); if (v) onChange(Array.from(v).slice(0, 2).join('')); }}/>
  </div>`;
}

export function ColorPicker({ value, onChange, choices = COLOR_CHOICES }) {
  return html`<div class="swatches">
    ${choices.map((c) => html`<button type="button" class=${cx('swatch', value === c && 'on')} style=${{ background: c }} onClick=${() => onChange(c)} aria-label=${'Color ' + c}></button>`)}
    <label class="swatch custom" title="Custom color" style=${{ background: choices.includes(value) ? undefined : value }}>
      <input type="color" value=${value} onInput=${(e) => onChange(e.currentTarget.value)} aria-label="Custom color"/>
      ${choices.includes(value) ? html`<${Icon} name="plus" size=${14}/>` : null}
    </label>
  </div>`;
}

export function BoardCreatePage() {
  const u = me();
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [description, setDescription] = useState('');
  const [icon, setIcon] = useState('💬');
  const [color, setColor] = useState(COLOR_CHOICES[0]);
  const [cats, setCats] = useState(DEFAULT_CATEGORIES.map((n) => ({ name: n, on: true })));
  const [extra, setExtra] = useState('');
  const [busy, setBusy] = useState(false);
  useTitle('New board');
  if (!u) return html`<div><${PageHeader} title="New board" backTo="#/threads"/><${Empty} title="Log in to create a board" action=${html`<a class="btn btn-primary" href="#/login">Log in</a>`}/></div>`;
  const effSlug = slugTouched ? slug : slugify(name);
  const slugErr = effSlug ? validateSlug(effSlug, 'board') : null;
  const addExtra = () => {
    const n = extra.trim().slice(0, 16);
    if (!n || cats.some((c) => c.name.toLowerCase() === n.toLowerCase())) { setExtra(''); return; }
    setCats([...cats, { name: n, on: true }]);
    setExtra('');
  };
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const b = await createBoard({ name, slug: effSlug, description, icon, color, categories: cats.filter((c) => c.on).map((c) => c.name) });
      toast(`${b.name} is live!`, { icon: 'check' });
      navigate('#/b/' + b.slug, { replace: true });
    } catch (err) { errorToast(err); }
    setBusy(false);
  };
  return html`<form class="form-page" onSubmit=${submit}>
    <${PageHeader} title="New board" backTo="#/threads"/>
    <div class="form-body">
      <div class="board-preview" style=${{ '--board': color }}>
        <span class="board-icon big">${icon}</span>
        <div><strong>${name || 'Board name'}</strong><div class="muted small-text">${location.host}/#/b/${effSlug || 'address'}</div></div>
      </div>
      <${Field} label="Name" count=${name.length} max=${40}><input class="input" value=${name} maxLength="40" onInput=${(e) => setName(e.currentTarget.value)} placeholder="e.g. Plant Parents" required/></${Field}>
      <${Field} label="Address" error=${slugErr} hint="Lowercase letters, numbers and dashes.">
        <div class="input-prefix"><span>#/b/</span><input class="input" value=${effSlug} maxLength="31" onInput=${(e) => { setSlugTouched(true); setSlug(e.currentTarget.value.toLowerCase().replace(/[^a-z0-9-]/g, '')); }}/></div>
      </${Field}>
      <${Field} label="Description" count=${description.length} max=${200}><textarea class="input" rows="3" maxLength="200" value=${description} onInput=${(e) => setDescription(e.currentTarget.value)} placeholder="What is this board about?"></textarea></${Field}>
      <div class="field"><span class="field-label">Icon</span><${IconPicker} value=${icon} onChange=${setIcon}/></div>
      <div class="field"><span class="field-label">Color</span><${ColorPicker} value=${color} onChange=${setColor}/></div>
      <div class="field">
        <span class="field-label">Categories</span>
        <div class="cat-picker">
          ${cats.map((c, i) => html`<button type="button" class=${cx('cat-chip', c.on && 'active')} style=${{ '--cat': CATEGORY_COLORS[i % CATEGORY_COLORS.length] }}
            onClick=${() => setCats(cats.map((x, j) => (j === i ? { ...x, on: !x.on } : x)))} aria-pressed=${c.on}>
            ${c.on ? html`<${Icon} name="check" size=${12}/>` : html`<span class="cat-dot"></span>`}${c.name}</button>`)}
        </div>
        <div class="row-gap mt-sm">
          <input class="input" value=${extra} maxLength="16" placeholder="Add a category" onInput=${(e) => setExtra(e.currentTarget.value)} onKeyDown=${(e) => { if (e.key === 'Enter') { e.preventDefault(); addExtra(); } }}/>
          <button type="button" class="btn btn-soft btn-sm" onClick=${addExtra}>Add</button>
        </div>
        <span class="field-hint">You can change these any time from Manage.</span>
      </div>
      <div class="write-foot"><a class="btn btn-ghost" href="#/threads">Cancel</a><button class="btn btn-primary btn-lg" disabled=${busy || !name.trim() || !!slugErr || !cats.some((c) => c.on)}>Create board</button></div>
    </div>
  </form>`;
}

export function BoardManagePage({ slug }) {
  const u = me();
  const b = boardBySlug(slug);
  const [name, setName] = useState(b?.name || '');
  const [description, setDescription] = useState(b?.description || '');
  const [newCat, setNewCat] = useState('');
  const [editing, setEditing] = useState(null);
  useTitle('Manage board');
  if (!b) return html`<div><${PageHeader} title="Manage" backTo="#/threads"/><${Empty} mood="sad" title="Board not found"/></div>`;
  if (!isBoardManager(b)) return html`<div><${PageHeader} title="Manage" backTo=${'#/b/' + b.slug}/><${Empty} mood="sad" title="Only the board manager can see this"/></div>`;
  const run = (fn, msg) => { try { fn(); if (msg) toast(msg, { icon: 'check' }); } catch (e) { errorToast(e); } };
  const usage = {};
  for (const t of boardThreadList(b.id)) usage[t.categoryId] = (usage[t.categoryId] || 0) + 1;

  return html`<div class="form-page" style=${{ '--board': b.color }}>
    <${PageHeader} title="Manage board" sub=${b.name} backTo=${'#/b/' + b.slug}/>
    <div class="form-body">
      <section class="card pad">
        <h2 class="card-title">Basics</h2>
        <${Field} label="Name"><input class="input" value=${name} maxLength="40" onInput=${(e) => setName(e.currentTarget.value)}/></${Field}>
        <${Field} label="Description"><textarea class="input" rows="3" maxLength="200" value=${description} onInput=${(e) => setDescription(e.currentTarget.value)}></textarea></${Field}>
        <div class="field"><span class="field-label">Icon</span><${IconPicker} value=${b.icon} onChange=${(v) => run(() => updateBoard(b.id, { icon: v }))}/></div>
        <div class="field"><span class="field-label">Color</span><${ColorPicker} value=${b.color} onChange=${(v) => run(() => updateBoard(b.id, { color: v }))}/></div>
        <button class="btn btn-primary" disabled=${name === b.name && description === b.description} onClick=${() => run(() => updateBoard(b.id, { name: name.trim(), description: description.trim() }), 'Board updated')}>Save changes</button>
      </section>

      <section class="card pad">
        <h2 class="card-title">Categories</h2>
        <p class="muted small-text">These show up as filters on your board and when people write threads. Removing one moves its threads to “Chatting” (or the first category).</p>
        <div class="cat-manage">
          ${b.categories.map((c, i) => html`<div class="cat-manage-row" key=${c.id}>
            <label class="swatch sm" style=${{ background: c.color }} title="Change color"><input type="color" value=${c.color} onInput=${(e) => run(() => updateCategory(b.id, c.id, { color: e.currentTarget.value }))} aria-label=${'Color for ' + c.name}/></label>
            ${editing === c.id
              ? html`<input class="input" value=${c.name} maxLength="16" autofocus onKeyDown=${(e) => { if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur(); }}
                  onBlur=${(e) => { run(() => updateCategory(b.id, c.id, { name: e.currentTarget.value })); setEditing(null); }}/>`
              : html`<button class="cat-manage-name" onClick=${() => setEditing(c.id)} title="Rename"><${CategoryChip} cat=${c}/></button>`}
            <span class="muted small-text">${usage[c.id] || 0} threads</span>
            <span class="cat-manage-actions">
              <button class="icon-btn sm" disabled=${i === 0} onClick=${() => run(() => moveCategory(b.id, c.id, -1))} aria-label="Move up"><${Icon} name="chevronUp" size=${16}/></button>
              <button class="icon-btn sm" disabled=${i === b.categories.length - 1} onClick=${() => run(() => moveCategory(b.id, c.id, 1))} aria-label="Move down"><${Icon} name="chevronDown" size=${16}/></button>
              <button class="icon-btn sm" onClick=${() => setEditing(c.id)} aria-label="Rename"><${Icon} name="edit" size=${16}/></button>
              <button class="icon-btn sm danger-text" onClick=${async () => {
                if (await confirmDialog({ title: `Remove “${c.name}”?`, body: usage[c.id] ? `${usage[c.id]} threads will move to another category.` : 'No threads use this category.', confirm: 'Remove', danger: true })) run(() => removeCategory(b.id, c.id), 'Category removed');
              }} aria-label="Remove"><${Icon} name="trash" size=${16}/></button>
            </span>
          </div>`)}
        </div>
        <div class="row-gap mt-sm">
          <input class="input" value=${newCat} maxLength="16" placeholder="New category name" onInput=${(e) => setNewCat(e.currentTarget.value)}
            onKeyDown=${(e) => { if (e.key === 'Enter') { e.preventDefault(); run(() => { addCategory(b.id, newCat); setNewCat(''); }, 'Category added'); } }}/>
          <button class="btn btn-soft btn-sm" disabled=${!newCat.trim()} onClick=${() => run(() => { addCategory(b.id, newCat); setNewCat(''); }, 'Category added')}>Add</button>
        </div>
      </section>

      <section class="card pad">
        <h2 class="card-title">Rules</h2>
        <${Toggle} checked=${b.allowUserCategories} onChange=${(v) => run(() => updateBoard(b.id, { allowUserCategories: v }))} label="Let anyone add categories" desc="People can create a new category while writing a thread."/>
        <div class="toggle-row">
          <span class="toggle-text"><span class="toggle-label">Best threshold</span><span class="toggle-desc">Upvotes needed to land in the Best tab.</span></span>
          <input class="input input-num" type="number" min="1" max="999" value=${b.bestThreshold}
            onChange=${(e) => run(() => updateBoard(b.id, { bestThreshold: Math.max(1, Math.min(999, Number(e.currentTarget.value) || 10)) }), 'Saved')}/>
        </div>
      </section>

      <section class="card pad danger-zone">
        <h2 class="card-title">Danger zone</h2>
        <p class="muted small-text">Deleting the board removes every thread and comment in it.</p>
        <button class="btn btn-danger" onClick=${async () => {
          if (await confirmDialog({ title: `Delete ${b.name}?`, body: 'This removes all threads and comments in the board. It can’t be undone.', confirm: 'Delete board', danger: true })) {
            run(() => { deleteBoard(b.id); navigate('#/threads', { replace: true }); }, 'Board deleted');
          }
        }}>Delete board</button>
      </section>
    </div>
  </div>`;
}
