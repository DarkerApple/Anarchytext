import { html, raw, useState } from '../lib.js';
import { Icon } from '../icons.js';
import { PageHeader, Tabs, Empty, Avatar, InfiniteList, UserRow, Field, cx, withAuth, ClubIcon, RichText, Pic } from '../components/common.js';
import { PostCard } from '../components/PostCard.js';
import { Composer } from '../components/Composer.js';
import { usePageRefresh } from '../components/PullToRefresh.js';
import { ImagePicker, ColorPicker } from './Boards.js';
import { t } from '../i18n.js';
import { useRoute, setQuery, navigate } from '../router.js';
import {
  state, me, clubBySlug, memberCount, isMember, toggleJoin, createClub, updateClub, deleteClub, getUser, getIndex,
  visiblePost, validateSlug, getPost, isClubManager,
} from '../store.js';
import { openModal, closeLayer, toast, errorToast, confirmDialog } from '../ui.js';
import { compact, slugify, monthYear } from '../utils.js';
import { useTitle } from './util.js';

function JoinButton({ club, small }) {
  const joined = isMember(club);
  const owner = me()?.id === club.ownerId;
  const [hover, setHover] = useState(false);
  if (owner) return html`<span class="owner-tag"><${Icon} name="crown" size=${14}/> Owner</span>`;
  return html`<button class=${cx('btn', joined ? (hover ? 'btn-danger-outline' : 'btn-outline') : 'btn-primary', small && 'btn-sm')}
    onMouseEnter=${() => setHover(true)} onMouseLeave=${() => setHover(false)}
    onClick=${(e) => { e.preventDefault(); e.stopPropagation(); setHover(false); withAuth(() => {
      const on = toggleJoin(club.id);
      if (on) toast(t('Welcome to {name}!', { name: club.name }), { icon: 'sparkle' });
      else toast(t('Left {name}', { name: club.name }), { icon: 'logout', action: 'Undo', onAction: () => toggleJoin(club.id) });
    }, 'join clubs'); }}>
    ${joined ? (hover ? 'Leave' : 'Joined') : 'Join'}
  </button>`;
}

function ClubCard({ club }) {
  const members = Object.keys(club.members).slice(0, 4).map(getUser).filter(Boolean);
  return html`<a class="club-card" href=${'#/c/' + club.slug} style=${{ '--club': club.color }}>
    <div class="club-card-top"><${ClubIcon} club=${club} size=${52}/><${JoinButton} club=${club} small/></div>
    <h3>${raw(club.name)}</h3>
    <p>${raw(club.description)}</p>
    <div class="club-card-foot">
      <span class="avatar-stack">${members.map((m) => html`<${Avatar} user=${m} size=${24} link=${false}/>`)}</span>
      <span class="muted small-text">${compact(memberCount(club))} members</span>
    </div>
  </a>`;
}

export function ClubsPage() {
  const route = useRoute();
  const u = me();
  const tab = route.query.tab === 'joined' && u ? 'joined' : 'discover';
  useTitle('Clubs');
  usePageRefresh(() => null);
  const all = Object.values(state.db.clubs).sort((a, b) => memberCount(b) - memberCount(a));
  const list = tab === 'joined' ? all.filter((c) => isMember(c)) : all;
  return html`<div>
    <${PageHeader} title="Clubs" sub="Find your people"
      actions=${html`<button class="btn btn-primary btn-sm" onClick=${() => withAuth(() => openModal(ClubForm, {}, { size: 'md', full: true, label: 'New club' }), 'create clubs')}><${Icon} name="plus" size=${16}/> New club</button>`}>
      ${u ? html`<${Tabs} tabs=${[{ id: 'discover', label: 'Discover' }, { id: 'joined', label: 'Joined' }]} active=${tab} onChange=${(id) => setQuery({ tab: id === 'discover' ? '' : id })}/>` : null}
    </${PageHeader}>
    ${list.length ? html`<div class="club-grid">${list.map((c) => html`<${ClubCard} key=${c.id} club=${c}/>`)}</div>`
      : html`<${Empty} title="You haven’t joined any clubs" body="Clubs are small communities with their own feed and badge." action=${html`<a class="btn btn-primary" href="#/clubs">Discover clubs</a>`}/>`}
  </div>`;
}

export function ClubPage({ slug }) {
  const route = useRoute();
  const club = clubBySlug(slug);
  const u = me();
  const tab = ['posts', 'members', 'about'].includes(route.query.tab) ? route.query.tab : 'posts';
  useTitle(club ? club.name : 'Club');
  usePageRefresh(() => null);
  if (!club) return html`<div><${PageHeader} title="Club" backTo="#/clubs"/><${Empty} mood="sad" title="Club not found" action=${html`<a class="btn btn-primary" href="#/clubs">All clubs</a>`}/></div>`;
  const joined = isMember(club);
  const owner = club.ownerId ? getUser(club.ownerId) : null;
  const posts = (getIndex().clubPosts[club.id] || []).map(getPost).filter(visiblePost).sort((a, b) => b.createdAt - a.createdAt).map((p) => ({ key: p.id, postId: p.id }));
  const members = Object.entries(club.members).sort((a, b) => a[1] - b[1]).map(([id]) => getUser(id)).filter(Boolean);
  return html`<div class="club-page" style=${{ '--club': club.color }}>
    <${PageHeader} title=${raw(club.name)} sub=${t('{n} members', { n: compact(memberCount(club)) })} backTo="#/clubs"
      actions=${isClubManager(club) ? html`<button class="btn btn-outline btn-sm" onClick=${() => openModal(ClubForm, { clubId: club.id }, { size: 'md', full: true, label: 'Edit club' })}>Edit</button>` : null}/>
    <section class="club-hero">
      <div class="club-hero-bg"></div>
      <div class="club-hero-main">
        <${ClubIcon} club=${club} size=${76}/>
        <div class="club-hero-text">
          <h2>${raw(club.name)}</h2>
          <p>${raw(club.description)}</p>
          <div class="muted small-text">${t('{n} members', { n: compact(memberCount(club)) })} · ${owner ? html`${t('Started by')} <a href=${'#/u/' + owner.handle}>${raw(owner.name)}</a>` : 'An official Anarchytext club'}</div>
        </div>
        <${JoinButton} club=${club}/>
      </div>
    </section>
    <${Tabs} tabs=${[{ id: 'posts', label: 'Posts' }, { id: 'members', label: 'Members' }, { id: 'about', label: 'About' }]} active=${tab} onChange=${(t) => setQuery({ tab: t === 'posts' ? '' : t })} sticky/>
    ${tab === 'posts' ? html`
      ${joined ? html`<div class="desktop-only"><${Composer} inline clubId=${club.id} placeholder=${t('Share something with {name}', { name: club.name })}/></div>`
        : html`<div class="club-join-cta"><span>Join to post in this club’s feed.</span><${JoinButton} club=${club} small/></div>`}
      <${InfiniteList} items=${posts} cacheKey=${'club-' + club.id} render=${(it) => html`<${PostCard} key=${it.key} postId=${it.postId}/>`}
        empty=${html`<${Empty} title="No posts yet" body=${joined ? 'Be the first to post here!' : 'Join and start the conversation.'}/>`}/>` : null}
    ${tab === 'members' ? html`<div class="list">${members.map((m) => html`<${UserRow} key=${m.id} user=${m} sub=${m.id === club.ownerId ? html`<span class="owner-tag small"><${Icon} name="crown" size=${12}/> Owner</span>` : undefined}/>`)}
      ${club.baseMembers ? html`<p class="muted center small-text pad">${t('+ {n} more members', { n: compact(club.baseMembers) })}</p>` : null}</div>` : null}
    ${tab === 'about' ? html`<div class="pad">
      <section class="card pad"><h3 class="card-title">About</h3><p>${raw(club.description)}</p>
        <div class="muted small-text">Created ${monthYear(club.createdAt)}</div></section>
      ${club.rules ? html`<section class="card pad mt"><h3 class="card-title"><${Icon} name="shield" size=${18}/> Club rules</h3><${RichText} text=${club.rules}/></section>` : null}
    </div>` : null}
  </div>`;
}

export function ClubForm({ clubId, layerId }) {
  const existing = clubId ? state.db.clubs[clubId] : null;
  const [name, setName] = useState(existing?.name || '');
  const [slug, setSlug] = useState(existing?.slug || '');
  const [touched, setTouched] = useState(!!existing);
  const [description, setDescription] = useState(existing?.description || '');
  const [rules, setRules] = useState(existing?.rules || '');
  const [image, setImage] = useState(existing?.image || 'preset:sparkle');
  const [color, setColor] = useState(existing?.color || '#ffc7d9');
  const effSlug = touched ? slug : slugify(name);
  const slugErr = effSlug ? validateSlug(effSlug, 'club', clubId) : null;
  const save = async () => {
    try {
      if (existing) {
        updateClub(clubId, { name: name.trim(), slug: effSlug, description: description.trim(), rules: rules.trim(), image, color });
        toast('Club updated', { icon: 'check' });
        closeLayer(layerId);
        if (effSlug !== existing.slug) setTimeout(() => navigate('#/c/' + effSlug, { replace: true }), 60);
      } else {
        const c = await createClub({ name, slug: effSlug, description, image, color, rules, icon: '🌷' });
        toast(t('{name} is ready!', { name: c.name }), { icon: 'sparkle' });
        closeLayer(layerId);
        setTimeout(() => navigate('#/c/' + c.slug), 60);
      }
    } catch (e) { errorToast(e); }
  };
  const del = async () => {
    if (await confirmDialog({ title: t('Delete {name}?', { name: existing.name }), body: 'Posts stay on people’s profiles but leave the club.', confirm: 'Delete club', danger: true })) {
      try { deleteClub(clubId); toast('Club deleted', { icon: 'trash' }); closeLayer(layerId); setTimeout(() => navigate('#/clubs', { replace: true }), 60); } catch (e) { errorToast(e); }
    }
  };
  return html`<div class="form-modal">
    <div class="modal-top sticky">
      <button class="icon-btn" onClick=${() => closeLayer(layerId)} aria-label="Close"><${Icon} name="x"/></button>
      <strong>${existing ? 'Edit club' : 'New club'}</strong>
      <button class="btn btn-primary btn-sm" disabled=${!name.trim() || !!slugErr} onClick=${save}>${existing ? 'Save' : 'Create'}</button>
    </div>
    <div class="form-body">
      <div class="board-preview" style=${{ '--board': color }}><${Pic} item=${{ image }} size=${48}/><div><strong>${name ? raw(name) : 'Club name'}</strong><div class="muted small-text">#/c/${effSlug || 'address'}</div></div></div>
      <${Field} label="Name" count=${name.length} max=${40}><input class="input" value=${name} maxLength="40" onInput=${(e) => setName(e.currentTarget.value)} placeholder="e.g. Rainy Day Readers" autofocus/></${Field}>
      <${Field} label="Address" error=${slugErr}><div class="input-prefix"><span>#/c/</span><input class="input" value=${effSlug} maxLength="31" onInput=${(e) => { setTouched(true); setSlug(e.currentTarget.value.toLowerCase().replace(/[^a-z0-9-]/g, '')); }}/></div></${Field}>
      <${Field} label="Description" count=${description.length} max=${200}><textarea class="input" rows="2" maxLength="200" value=${description} onInput=${(e) => setDescription(e.currentTarget.value)} placeholder="Who is this club for?"></textarea></${Field}>
      <div class="field"><span class="field-label">Picture</span><${ImagePicker} value=${image} onChange=${(v, p) => { setImage(v); if (p) setColor(p.color); }}/></div>
      <div class="field"><span class="field-label">Color</span><${ColorPicker} value=${color} onChange=${setColor}/></div>
      <${Field} label="Rules (optional)" count=${rules.length} max=${600}><textarea class="input" rows="3" maxLength="600" value=${rules} onInput=${(e) => setRules(e.currentTarget.value)} placeholder="Keep it kind…"></textarea></${Field}>
      ${existing ? html`<button class="btn btn-danger-outline mt" onClick=${del}>Delete club</button>` : null}
    </div>
  </div>`;
}
