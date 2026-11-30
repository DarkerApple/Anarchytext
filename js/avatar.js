import { html } from './lib.js';
import { luminance, mix, mulberry32, hashString, pick } from './utils.js';

// Little creature avatars, assembled from a handful of parts.
export const AVATAR_PARTS = {
  bg: ['#ffd6e0', '#ffe6c7', '#fff1b3', '#d4f5e9', '#cfe8ff', '#e4dcff', '#f3e1d3', '#e9e7ef', '#c9f0f5', '#ffe0f0', '#dff3c4', '#2f2c3a'],
  body: ['#ffffff', '#ffb3c7', '#ffcf9f', '#ffe07d', '#a8e6cf', '#9fd3ff', '#c3b5ff', '#d9b38c', '#8c7a6b', '#f6efe4', '#c7c7cf', '#4a4458'],
  ears: ['bunny', 'cat', 'bear', 'sprout', 'antenna', 'none'],
  eyes: ['dot', 'sparkle', 'happy', 'sleepy', 'wink'],
  mouth: ['smile', 'cat', 'o', 'tongue', 'flat'],
  acc: ['none', 'bow', 'flower', 'star', 'glasses'],
};

export const PART_LABELS = {
  ears: { bunny: 'Bunny', cat: 'Cat', bear: 'Bear', sprout: 'Sprout', antenna: 'Antenna', none: 'Round' },
  eyes: { dot: 'Dots', sparkle: 'Sparkly', happy: 'Happy', sleepy: 'Sleepy', wink: 'Wink' },
  mouth: { smile: 'Smile', cat: 'Kitty', o: 'Oh!', tongue: 'Bleh', flat: 'Calm' },
  acc: { none: 'None', bow: 'Bow', flower: 'Flower', star: 'Star', glasses: 'Glasses' },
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

let clipSeq = 0;

export function Creature({ a, size = 40 }) {
  const id = 'cl' + (++clipSeq);
  const ink = luminance(a.body) < 0.2 ? '#fff8f2' : '#2b2230';
  const inner = mix(a.body, '#ff9fbd', 0.45);
  const lightBody = mix(a.body, '#ffffff', 0.35);
  const stroke = { stroke: ink, 'stroke-width': 2.6, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };

  const ears = {
    bunny: html`<g><ellipse cx="37" cy="27" rx="7.5" ry="18" transform="rotate(-10 37 27)" fill=${a.body}/>
      <ellipse cx="63" cy="27" rx="7.5" ry="18" transform="rotate(10 63 27)" fill=${a.body}/>
      <ellipse cx="37" cy="29" rx="3.6" ry="12" transform="rotate(-10 37 29)" fill=${inner}/>
      <ellipse cx="63" cy="29" rx="3.6" ry="12" transform="rotate(10 63 29)" fill=${inner}/></g>`,
    cat: html`<g fill=${a.body} stroke=${a.body} stroke-width="6" stroke-linejoin="round">
      <path d="M22 48 27 22 45 37Z"/><path d="M78 48 73 22 55 37Z"/>
      <path d="M28 40 30 29 38 36Z" fill=${inner} stroke=${inner} stroke-width="2"/>
      <path d="M72 40 70 29 62 36Z" fill=${inner} stroke=${inner} stroke-width="2"/></g>`,
    bear: html`<g><circle cx="27" cy="39" r="10.5" fill=${a.body}/><circle cx="73" cy="39" r="10.5" fill=${a.body}/>
      <circle cx="27" cy="39" r="5" fill=${inner}/><circle cx="73" cy="39" r="5" fill=${inner}/></g>`,
    sprout: html`<g><path d="M50 38c0-6 .5-10 1.5-13" stroke="#5aa86b" stroke-width="2.6" fill="none" stroke-linecap="round"/>
      <path d="M51.5 25c-6-1-10 1-11 6 6 1 10-1 11-6z" fill="#7ccf8a"/><path d="M51.5 25c5-3 9-3 12 1-5 3-9 3-12-1z" fill="#95dd9f"/></g>`,
    antenna: html`<g><path d="M50 38 54 21" stroke=${ink} stroke-width="2.4" stroke-linecap="round"/><circle cx="54.6" cy="18.6" r="4.4" fill="#ff8fb3"/></g>`,
    none: null,
  }[a.ears];

  const eyeL = 39, eyeR = 61, ey = 60;
  const eye = (kind, x) => {
    switch (kind) {
      case 'sparkle': return html`<g><circle cx=${x} cy=${ey} r="4.5" fill=${ink}/><circle cx=${x + 1.5} cy=${ey - 1.6} r="1.6" fill="#fff"/></g>`;
      case 'happy': return html`<path d=${`M${x - 4} ${ey + 1.5}Q${x} ${ey - 4.5} ${x + 4} ${ey + 1.5}`} ...${stroke}/>`;
      case 'sleepy': return html`<path d=${`M${x - 4} ${ey - 1}Q${x} ${ey + 3.5} ${x + 4} ${ey - 1}`} ...${stroke}/>`;
      default: return html`<circle cx=${x} cy=${ey} r="3.6" fill=${ink}/>`;
    }
  };
  const eyes = a.eyes === 'wink'
    ? html`<g>${eye('sparkle', eyeL)}${eye('happy', eyeR)}</g>`
    : html`<g>${eye(a.eyes, eyeL)}${eye(a.eyes, eyeR)}</g>`;

  const mouth = {
    smile: html`<path d="M45.5 68Q50 72.5 54.5 68" ...${stroke}/>`,
    cat: html`<path d="M44 68q3 3.4 6 0q3 3.4 6 0" ...${stroke}/>`,
    o: html`<ellipse cx="50" cy="69.5" rx="2.7" ry="3.2" fill=${ink}/>`,
    tongue: html`<g><path d="M47.6 71.2q2.4 4.6 4.8 0" fill="#ff7d9c"/><path d="M45 68Q50 72.5 55 68" ...${stroke}/></g>`,
    flat: html`<path d="M46.5 69.5h7" ...${stroke}/>`,
  }[a.mouth] || null;

  const acc = {
    bow: html`<g transform="translate(69 39) rotate(18)"><path d="M0 0-9-5.5v11z" fill="#ff6f9a"/><path d="M0 0 9-5.5v11z" fill="#ff6f9a"/><circle r="3" fill="#ff4f86"/></g>`,
    flower: html`<g transform="translate(30 40)">${[0, 72, 144, 216, 288].map((r) => html`<circle cx="0" cy="-5" r="4" fill="#fff6a8" transform=${`rotate(${r})`}/>`)}<circle r="3.2" fill="#ffb347"/></g>`,
    star: html`<path transform="translate(70 37) scale(.5)" d="M0-14 4.1-4.6 14-4.3 6.3 2 9 12 0 6.3-9 12-6.3 2-14-4.3-4.1-4.6Z" fill="#ffd24a" stroke="#f2b632" stroke-width="2" stroke-linejoin="round"/>`,
    glasses: html`<g stroke=${ink} stroke-width="2" fill="#ffffff" fill-opacity=".18"><circle cx=${eyeL} cy=${ey} r="7.6"/><circle cx=${eyeR} cy=${ey} r="7.6"/><path d="M46.6 59.5q3.4-2 6.8 0" fill="none"/></g>`,
    none: null,
  }[a.acc] || null;

  return html`<svg class="creature" width=${size} height=${size} viewBox="0 0 100 100" aria-hidden="true">
    <defs><clipPath id=${id}><circle cx="50" cy="50" r="50"/></clipPath></defs>
    <g clip-path=${`url(#${id})`}>
      ${a.bg !== 'transparent' ? html`<rect width="100" height="100" fill=${a.bg}/>` : null}
      ${ears}
      <ellipse cx="50" cy="68" rx="35" ry="32" fill=${a.body}/>
      <ellipse cx="50" cy="84" rx="19" ry="12" fill=${lightBody} opacity=".55"/>
      ${a.blush ? html`<g fill="#ff8fab" opacity=".45"><ellipse cx="30.5" cy="67" rx="5.2" ry="3.2"/><ellipse cx="69.5" cy="67" rx="5.2" ry="3.2"/></g>` : null}
      ${eyes}${mouth}${acc}
    </g>
  </svg>`;
}
