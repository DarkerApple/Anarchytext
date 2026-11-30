import { html } from './lib.js';
import { luminance, mix, mulberry32, hashString, pick } from './utils.js';

// Little creature avatars, assembled from a handful of parts.
export const AVATAR_PARTS = {
  bg: ['#ffd6e0', '#ffe6c7', '#fff1b3', '#d4f5e9', '#cfe8ff', '#e4dcff', '#f3e1d3', '#e9e7ef', '#c9f0f5', '#ffe0f0', '#dff3c4', '#2f2c3a'],
  body: ['#ffffff', '#ffb3c7', '#ffcf9f', '#ffe07d', '#a8e6cf', '#9fd3ff', '#c3b5ff', '#d9b38c', '#8c7a6b', '#f6efe4', '#c7c7cf', '#4a4458'],
  ears: ['bunny', 'cat', 'bear', 'sprout', 'antenna', 'none'],
  eyes: ['dot', 'sparkle', 'happy', 'sleepy', 'wink'],
  mouth: ['smile', 'cat', 'o', 'tongue', 'flat'],
  acc: ['none', 'bow', 'flower', 'star', 'glasses', 'crown', 'headphones'],
};

export const PART_LABELS = {
  ears: { bunny: 'Bunny', cat: 'Cat', bear: 'Bear', sprout: 'Sprout', antenna: 'Antenna', none: 'Round' },
  eyes: { dot: 'Dots', sparkle: 'Sparkly', happy: 'Happy', sleepy: 'Sleepy', wink: 'Wink' },
  mouth: { smile: 'Smile', cat: 'Kitty', o: 'Oh!', tongue: 'Bleh', flat: 'Calm' },
  acc: { none: 'None', bow: 'Bow', flower: 'Flower', star: 'Star', glasses: 'Glasses', crown: 'Crown', headphones: 'Headphones' },
};

export function randomAvatar(seed) {
  const rnd = seed == null ? Math.random : mulberry32(typeof seed === 'number' ? seed : hashString(String(seed)));
  const bg = pick(AVATAR_PARTS.bg.slice(0, 11), rnd);
  let body = pick(AVATAR_PARTS.body, rnd);
  if (body === bg) body = '#ffffff';
  return {
    type: 'gen', bg, body,
    ears: pick(AVATAR_PARTS.ears, rnd),
    eyes: pick(AVATAR_PARTS.eyes, rnd),
    mouth: pick(AVATAR_PARTS.mouth, rnd),
    blush: rnd() > 0.25,
    acc: rnd() > 0.55 ? pick(AVATAR_PARTS.acc.slice(1), rnd) : 'none',
  };
}

let seq = 0;

export function Creature({ a, size = 40 }) {
  const id = 'cr' + (++seq);
  const dark = luminance(a.body) < 0.2;
  const ink = dark ? '#fff8f2' : '#2b2230';
  const light = mix(a.body, '#ffffff', 0.5);
  const shade = mix(a.body, '#1f1420', dark ? 0.25 : 0.13);
  const line = dark ? mix(a.body, '#ffffff', 0.22) : mix(a.body, '#4a3340', 0.32);
  const inner = mix(a.body, '#ff9fbd', 0.5);
  const innerShade = mix(inner, '#c2416a', 0.18);
  const bodyFill = `url(#${id}b)`;
  const ol = { stroke: line, 'stroke-width': 1.3, 'stroke-linejoin': 'round' };
  const stroke = { stroke: ink, 'stroke-width': 2.5, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };

  const ears = {
    bunny: html`<g>
      <ellipse cx="37" cy="27" rx="7.6" ry="18.5" transform="rotate(-10 37 27)" fill=${bodyFill} ...${ol}/>
      <ellipse cx="63" cy="27" rx="7.6" ry="18.5" transform="rotate(10 63 27)" fill=${bodyFill} ...${ol}/>
      <ellipse cx="37.4" cy="29.5" rx="3.5" ry="12.5" transform="rotate(-10 37.4 29.5)" fill=${`url(#${id}i)`}/>
      <ellipse cx="62.6" cy="29.5" rx="3.5" ry="12.5" transform="rotate(10 62.6 29.5)" fill=${`url(#${id}i)`}/></g>`,
    cat: html`<g>
      <path d="M21.5 49.5 25.2 21.6c.3-1.9 2.5-2.6 3.8-1.3L46.5 37.6Z" fill=${bodyFill} ...${ol}/>
      <path d="M78.5 49.5 74.8 21.6c-.3-1.9-2.5-2.6-3.8-1.3L53.5 37.6Z" fill=${bodyFill} ...${ol}/>
      <path d="M27.8 41.8 29.6 28.4 39.2 36.6Z" fill=${`url(#${id}i)`}/>
      <path d="M72.2 41.8 70.4 28.4 60.8 36.6Z" fill=${`url(#${id}i)`}/></g>`,
    bear: html`<g>
      <circle cx="27" cy="39" r="10.8" fill=${bodyFill} ...${ol}/><circle cx="73" cy="39" r="10.8" fill=${bodyFill} ...${ol}/>
      <circle cx="27.6" cy="39.6" r="5.4" fill=${`url(#${id}i)`}/><circle cx="72.4" cy="39.6" r="5.4" fill=${`url(#${id}i)`}/></g>`,
    sprout: html`<g>
      <path d="M50 38c0-6 .5-10 1.5-13" stroke="#4f9a60" stroke-width="2.6" fill="none" stroke-linecap="round"/>
      <path d="M51.5 25c-6.4-1.3-10.6.8-11.8 6 6.4 1.2 10.6-.9 11.8-6z" fill="#7ccf8a" stroke="#4f9a60" stroke-width=".9"/>
      <path d="M51.5 25c5.2-3.2 9.6-3.1 12.6 1-5.3 3.2-9.6 3.1-12.6-1z" fill="#9fe0a8" stroke="#4f9a60" stroke-width=".9"/>
      <path d="M44 29.2c2.2-.4 4.4-1.4 6.2-3" stroke="#e3f7e6" stroke-width=".9" fill="none" stroke-linecap="round"/></g>`,
    antenna: html`<g><path d="M50 38 54 21" stroke=${line} stroke-width="2.4" stroke-linecap="round"/>
      <circle cx="54.6" cy="18.6" r="4.6" fill="url(#${id}a)" stroke="#d9567f" stroke-width=".9"/><circle cx="53.2" cy="17.2" r="1.3" fill="#fff" opacity=".85"/></g>`,
    none: null,
  }[a.ears];

  const eyeL = 39, eyeR = 61, ey = 60;
  const eye = (kind, x) => {
    switch (kind) {
      case 'sparkle': return html`<g>
        <ellipse cx=${x} cy=${ey} rx="4.9" ry="5.5" fill=${ink}/>
        ${dark ? html`<ellipse cx=${x + .3} cy=${ey + .5} rx="3.3" ry="3.9" fill="#2b2230"/>` : html`<ellipse cx=${x} cy=${ey + 1.6} rx="3.4" ry="2.9" fill="#7a5cff" opacity=".45"/>`}
        <circle cx=${x + 1.7} cy=${ey - 2} r="1.95" fill="#fff"/><circle cx=${x - 1.6} cy=${ey + 2.2} r=".95" fill="#fff" opacity=".9"/></g>`;
      case 'happy': return html`<path d=${`M${x - 4.2} ${ey + 1.8}Q${x} ${ey - 3.9} ${x + 4.2} ${ey + 1.8}`} ...${stroke}/>`;
      case 'sleepy': return html`<g><path d=${`M${x - 4.1} ${ey - .6}Q${x} ${ey + 3.6} ${x + 4.1} ${ey - .6}`} ...${stroke}/>
        <path d=${x < 50 ? `M${x - 4.1} ${ey - .6}l-1.6-.9` : `M${x + 4.1} ${ey - .6}l1.6-.9`} ...${stroke} stroke-width="1.6"/></g>`;
      default: return html`<g><ellipse cx=${x} cy=${ey} rx="3.9" ry="4.4" fill=${ink}/>
        ${dark ? html`<ellipse cx=${x + .25} cy=${ey + .4} rx="2.5" ry="3" fill="#2b2230"/>` : null}
        <circle cx=${x + 1.35} cy=${ey - 1.6} r="1.45" fill="#fff"/><circle cx=${x - 1.15} cy=${ey + 1.6} r=".65" fill="#fff" opacity=".8"/></g>`;
    }
  };
  const eyes = a.eyes === 'wink'
    ? html`<g>${eye('sparkle', eyeL)}${eye('happy', eyeR)}</g>`
    : html`<g>${eye(a.eyes, eyeL)}${eye(a.eyes, eyeR)}</g>`;

  const nose = ['cat', 'bear', 'bunny'].includes(a.ears)
    ? html`<ellipse cx="50" cy="65.4" rx="1.75" ry="1.15" fill=${dark ? '#ffc2d1' : mix(ink, '#ff7d9c', 0.45)}/>` : null;

  const mouthInside = mix(ink, '#a3304b', dark ? 0.2 : 0.55);
  const mouth = {
    smile: html`<path d="M46 68.6Q50 72.6 54 68.6" ...${stroke} stroke-width="2.2"/>`,
    cat: html`<path d="M45 68.2q2.5 3.1 5 0q2.5 3.1 5 0" ...${stroke} stroke-width="2.1"/>`,
    o: html`<ellipse cx="50" cy="69.6" rx="2.6" ry="3.1" fill=${mouthInside} stroke=${ink} stroke-width="1.5"/>`,
    tongue: html`<g><path d="M45.6 68.1Q50 74.8 54.4 68.1Z" fill=${mouthInside} stroke=${ink} stroke-width="1.6" stroke-linejoin="round"/>
      <ellipse cx="50.6" cy="71.4" rx="2.3" ry="1.5" fill="#ff8aa6"/></g>`,
    flat: html`<path d="M46.6 69.4h6.8" ...${stroke} stroke-width="2.2"/>`,
  }[a.mouth] || null;

  const acc = {
    bow: html`<g transform="translate(69 38.5) rotate(18)">
      <path d="M0 0C-2.6-6.4-11-8-11.4-1.4-11.8 4.8-3.6 4.6 0 0Z" fill=${`url(#${id}p)`} stroke="#d93f72" stroke-width=".9"/>
      <path d="M0 0C2.6-6.4 11-8 11.4-1.4 11.8 4.8 3.6 4.6 0 0Z" fill=${`url(#${id}p)`} stroke="#d93f72" stroke-width=".9"/>
      <path d="M-1.5 1.6-4 8.2M1.5 1.6 4 8.2" stroke="#e0507f" stroke-width="2" stroke-linecap="round"/>
      <circle r="2.9" fill="#ef5a8a" stroke="#d93f72" stroke-width=".9"/><path d="M-6.6-2.4c1.3-1.5 2.9-1.9 4-.9" stroke="#fff" stroke-width=".9" fill="none" opacity=".7" stroke-linecap="round"/></g>`,
    flower: html`<g transform="translate(30 40)">${[0, 72, 144, 216, 288].map((r) => html`<ellipse cx="0" cy="-4.8" rx="3.3" ry="4.4" fill="#fff6c2" stroke="#efc84a" stroke-width=".8" transform=${`rotate(${r})`}/>`)}
      <circle r="3" fill="url(#${id}f)" stroke="#e0912a" stroke-width=".7"/></g>`,
    star: html`<g transform="translate(70 36.5)"><path transform="scale(.55)" d="M0-14 4.1-4.6 14-4.3 6.3 2 9 12 0 6.3-9 12-6.3 2-14-4.3-4.1-4.6Z" fill="url(#${id}s)" stroke="#d99b12" stroke-width="1.8" stroke-linejoin="round"/>
      <circle cx="-1.6" cy="-2.6" r=".9" fill="#fff" opacity=".85"/></g>`,
    glasses: html`<g stroke=${ink} stroke-width="1.8" fill="#ffffff" fill-opacity=".16">
      <circle cx=${eyeL} cy=${ey} r="7.6"/><circle cx=${eyeR} cy=${ey} r="7.6"/><path d="M46.6 59.5q3.4-2 6.8 0" fill="none"/>
      <path d=${`M${eyeL - 4.6} ${ey - 3.4}l2.4-1.8M${eyeR - 4.6} ${ey - 3.4}l2.4-1.8`} stroke="#fff" stroke-width="1.2" stroke-linecap="round" opacity=".85"/></g>`,
    crown: html`<g transform="translate(50 33.5)"><path d="M-11 4-12.4-8.4-5.4-2.6 0-10.2 5.4-2.6 12.4-8.4 11 4Z" fill="url(#${id}c)" stroke="#c98a0c" stroke-width="1.1" stroke-linejoin="round"/>
      <circle cy="-.4" r="1.6" fill="#ff5c8a"/><circle cx="-6.4" cy=".6" r="1.1" fill="#5cc8ff"/><circle cx="6.4" cy=".6" r="1.1" fill="#5cc8ff"/></g>`,
    headphones: html`<g><path d="M16.5 63C16.5 30 83.5 30 83.5 63" fill="none" stroke="#3f3f46" stroke-width="4.2" stroke-linecap="round"/>
      <rect x="10.5" y="55" width="11" height="18" rx="5" fill="#52525b" stroke="#27272a" stroke-width="1"/><rect x="78.5" y="55" width="11" height="18" rx="5" fill="#52525b" stroke="#27272a" stroke-width="1"/>
      <rect x="13" y="58" width="3" height="11" rx="1.5" fill="#a1a1aa" opacity=".7"/><rect x="81" y="58" width="3" height="11" rx="1.5" fill="#a1a1aa" opacity=".7"/></g>`,
    none: null,
  }[a.acc] || null;

  return html`<svg class="creature" width=${size} height=${size} viewBox="0 0 100 100" aria-hidden="true">
    <defs>
      <clipPath id=${id}><circle cx="50" cy="50" r="50"/></clipPath>
      <radialGradient id=${id + 'b'} cx=".36" cy=".26" r=".85"><stop offset="0" stop-color=${light}/><stop offset=".55" stop-color=${a.body}/><stop offset="1" stop-color=${shade}/></radialGradient>
      <linearGradient id=${id + 'i'} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color=${inner}/><stop offset="1" stop-color=${innerShade}/></linearGradient>
      <radialGradient id=${id + 'k'}><stop offset="0" stop-color="#ff7fa0" stop-opacity=".62"/><stop offset="1" stop-color="#ff7fa0" stop-opacity="0"/></radialGradient>
      <linearGradient id=${id + 'g'} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color=${mix(a.bg === 'transparent' ? '#ffffff' : a.bg, '#ffffff', 0.35)}/><stop offset="1" stop-color=${a.bg === 'transparent' ? '#ffffff' : mix(a.bg, '#000000', 0.05)}/></linearGradient>
      <linearGradient id=${id + 'p'} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff9cbc"/><stop offset="1" stop-color="#f0588b"/></linearGradient>
      <linearGradient id=${id + 's'} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe680"/><stop offset="1" stop-color="#ffbf2e"/></linearGradient>
      <linearGradient id=${id + 'c'} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe27a"/><stop offset="1" stop-color="#f2b01e"/></linearGradient>
      <radialGradient id=${id + 'f'}><stop offset="0" stop-color="#ffd27a"/><stop offset="1" stop-color="#ffa53a"/></radialGradient>
      <radialGradient id=${id + 'a'} cx=".35" cy=".35"><stop offset="0" stop-color="#ffc2d4"/><stop offset="1" stop-color="#ff7fa8"/></radialGradient>
    </defs>
    <g clip-path=${`url(#${id})`}>
      ${a.bg !== 'transparent' ? html`<rect width="100" height="100" fill=${`url(#${id}g)`}/>` : null}
      ${ears}
      <ellipse cx="50" cy="69" rx="35" ry="32" fill=${bodyFill} ...${ol} stroke-width="1.4"/>
      <ellipse cx="50" cy="88" rx="19" ry="11" fill=${light} opacity=".6"/>
      <ellipse cx="37" cy="47.5" rx="10" ry="5.2" transform="rotate(-24 37 47.5)" fill="#fff" opacity=${dark ? 0.12 : 0.3}/>
      ${a.blush ? html`<g><ellipse cx="30" cy="67.4" rx="6.6" ry="4.2" fill=${`url(#${id}k)`}/><ellipse cx="70" cy="67.4" rx="6.6" ry="4.2" fill=${`url(#${id}k)`}/></g>` : null}
      ${eyes}${nose}${mouth}${acc}
    </g>
  </svg>`;
}
