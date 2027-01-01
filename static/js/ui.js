import { api } from './api.js';
import { isSpeakingOwner, onPlaybackState, record, speak, stopSpeaking } from './audio.js';
import { diffTyped } from './text.js';

// h('button', { class: 'x', onclick: fn }, 'text', node). Text is always inserted as text, never as HTML.
export function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value == null || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'value' || key === 'checked') node[key] = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat().filter((c) => c != null && c !== false));
  return node;
}

const ICONS = {
  play: 'M5 9v6h4l5 4V5L9 9H5zm11.5 3a4 4 0 0 0-2-3.5v7a4 4 0 0 0 2-3.5zm-2-7.7v2.1a6 6 0 0 1 0 11.2v2.1a8 8 0 0 0 0-15.4z',
  mic: 'M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.9V22h2v-3.1a7 7 0 0 0 6-6.9h-2z',
  check: 'M9.5 17.5 4 12l1.5-1.5 4 4 9-9L20 7z',
  sun: 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm0-5h-1v3h2V2h-1zm0 17h-1v3h2v-3h-1zM4.22 5.64l1.42-1.42L7.76 6.34 6.34 7.76 4.22 5.64zm12.02 12.02 1.42-1.42 2.12 2.12-1.42 1.42-2.12-2.12zM2 11v2h3v-2H2zm17 0v2h3v-2h-3zM6.34 16.24l1.42 1.42-2.12 2.12-1.42-1.42 2.12-2.12zm11.32-12.02 2.12 2.12-1.42 1.42-2.12-2.12 1.42-1.42z',
  moon: 'M12 3a9 9 0 1 0 9 9c0-.46-.04-.92-.1-1.36a5.39 5.39 0 0 1-4.4 2.26 5.4 5.4 0 0 1-3.14-9.8c-.44-.06-.9-.1-1.36-.1z',
  bulb: 'M9 21c0 .55.45 1 1 1h4c.55 0 1-.45 1-1v-1H9v1zm3-19C8.14 2 5 5.14 5 9c0 2.38 1.19 4.47 3 5.74V17c0 .55.45 1 1 1h6c.55 0 1-.45 1-1v-2.26c1.81-1.27 3-3.36 3-5.74 0-3.86-3.14-7-7-7z',
  book: 'M18 2H6c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zM9 4h2v5l-1-.75L9 9V4zm9 16H6V4h1v9l3-2.25L13 13V4h5v16z',
  arrowRight: 'M12 4l-1.41 1.41L16.17 11H4v2h12.17l-5.58 5.59L12 20l8-8z',
  edit: 'M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z',
  trash: 'M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z',
  sparkle: 'M12 2l2.4 7.2L22 12l-7.6 2.8L12 22l-2.4-7.2L2 12l7.6-2.8L12 2z',
  clock: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 10.4 3.2 1.9-.8 1.3L11 13V7h2v5.4z',
  flame: 'M13.5 2.2c.2 2.4-.9 4.3-2.4 5.7C9.6 9.3 8.5 10.7 8.5 13c0 1.9 1.4 3.5 3.4 3.5 2.1 0 3.6-1.6 3.6-3.9 0-1.2-.4-2.3-1-3.3 2.5 1.3 4 3.6 4 6.4 0 3.7-2.9 6.3-6.5 6.3S5.5 19.3 5.5 15.6c0-4.4 3.4-7.2 5.4-9.5 1.1-1.3 2-2.6 2.6-3.9z',
  layers: 'M12 2 2 7l10 5 10-5-10-5zm0 12.6L4.2 10.7 2 11.8l10 5 10-5-2.2-1.1L12 14.6zm0 4.2-7.8-3.9L2 16l10 5 10-5-2.2-1.1L12 18.8z',
  close: 'M18.3 5.7 12 12l6.3 6.3-1.4 1.4L10.6 13.4 4.3 19.7 2.9 18.3 9.2 12 2.9 5.7 4.3 4.3l6.3 6.3 6.3-6.3z',
  eye: 'M12 5C6.5 5 2.1 8.4 1 12c1.1 3.6 5.5 7 11 7s9.9-3.4 11-7c-1.1-3.6-5.5-7-11-7zm0 11a4 4 0 1 1 0-8 4 4 0 0 1 0 8zm0-6.5A2.5 2.5 0 1 0 14.5 12 2.5 2.5 0 0 0 12 9.5z',
  download: 'M5 20h14v-2H5v2zm7-18v11.17l3.59-3.58L17 11l-5 5-5-5 1.41-1.41L11 13.17V2h1z',
  upload: 'M5 20h14v-2H5v2zm0-10h4v6h6v-6h4l-7-7-7 7z',
  shield: 'M12 2 4 5v6.09c0 5.05 3.41 9.76 8 10.91 4.59-1.15 8-5.86 8-10.91V5l-8-3zm-1 14-3.5-3.5 1.41-1.41L11 13.17l4.59-4.58L17 10l-6 6z',
  learn: 'M21 5c-1.11-.35-2.33-.5-3.5-.5-1.95 0-4.05.4-5.5 1.5-1.45-1.1-3.55-1.5-5.5-1.5S2.45 4.9 1 6v14.65c0 .25.25.5.5.5.1 0 .15-.05.25-.05C3.1 20.45 5.05 20 6.5 20c1.95 0 4.05.4 5.5 1.5 1.35-.85 3.8-1.5 5.5-1.5 1.65 0 3.35.3 4.75 1.05.1.05.15.05.25.05.25 0 .5-.25.5-.5V6c-.6-.45-1.25-.75-2-1zm0 13.5c-1.1-.35-2.3-.5-3.5-.5-1.7 0-4.15.65-5.5 1.5V8c1.35-.85 3.8-1.5 5.5-1.5 1.2 0 2.4.15 3.5.5v11.5z',
  review: 'M19 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zm0 16H5V5h14v14zM7 10h2v7H7v-7zm4-3h2v10h-2V7zm4 6h2v4h-2v-4z',
  talk: 'M20 2H4a2 2 0 0 0-2 2v18l4-4h14a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2zm0 14H5.17L4 17.17V4h16v12z',
  words: 'M17 3H7a2 2 0 0 0-2 2v16l7-3 7 3V5a2 2 0 0 0-2-2zm0 15-5-2.18L7 18V5h10v13z',
  profile: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm0-6a2 2 0 1 1 0 4 2 2 0 0 1 0-4zm0 8c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4zm-6 4c.22-.72 3.31-2 6-2 2.7 0 5.8 1.29 6 2H6z',
  chevronDown: 'M7.41 8.59 12 13.17l4.59-4.58L18 10l-6 6-6-6 1.41-1.41z',
  chevronRight: 'M10 6 8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z',
  playCircle: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 18a8 8 0 1 1 0-16 8 8 0 0 1 0 16zm-2-12.5v9l6.5-4.5-6.5-4.5z',
  playTriangle: 'M8 5.14v14l11-7-11-7z',
  pause: 'M6 5h4v14H6V5zm8 0h4v14h-4V5z',
  stop: 'M6 6h12v12H6V6z',
  moreVert: 'M12 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm0 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm0 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  bookmarkPlus: 'M17 3H7a2 2 0 0 0-2 2v16l7-3 7 3V5a2 2 0 0 0-2-2zm0 15-5-2.18L7 18V5h10v13zm-4-7h2v2h-2v2h-2v-2H9v-2h2V9h2v2z',
  bookmarkCheck: 'M17 3H7a2 2 0 0 0-2 2v16l7-3 7 3V5a2 2 0 0 0-2-2zm-6.5 11L7.5 11l1.4-1.4 1.6 1.6 4.6-4.6L16.5 8l-6 6z',
  refresh: 'M17.65 6.35A7.96 7.96 0 0 0 12 4a8 8 0 1 0 7.45 10.9h-2.1A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z',
  trophy: 'M19 5h-2V3H7v2H5a2 2 0 0 0-2 2v1c0 2.55 1.92 4.63 4.39 4.94A5.01 5.01 0 0 0 11 15.9V19H7v2h10v-2h-4v-3.1a5.01 5.01 0 0 0 3.61-2.96C19.08 12.63 21 10.55 21 8V7a2 2 0 0 0-2-2zM5 8V7h2v3.82C5.84 10.4 5 9.3 5 8zm14 0c0 1.3-.84 2.4-2 2.82V7h2v1z',
};

export function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICONS[name] ?? ICONS.check);
  svg.append(path);
  return svg;
}

export function meter(value, max) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  const fill = h('span', {});
  fill.style.width = `${pct}%`;
  const bar = h('div', { class: 'meter', role: 'progressbar', 'aria-valuenow': value, 'aria-valuemax': max }, fill);
  bar.set = (v, m = max) => {
    const p = m > 0 ? Math.min(100, Math.max(0, (v / m) * 100)) : 0;
    fill.style.width = `${p}%`;
    bar.setAttribute('aria-valuenow', v);
    bar.setAttribute('aria-valuemax', m);
  };
  return bar;
}

// **bold** and *italic* only, for the grammar notes.
// When `playable` is true, italicized Italian examples become clickable audio chips.
export function rich(text, { playable = false } = {}) {
  return text.split(/(\*\*[^*]+\*\*|\*(?:[^*]|\*\*[^*]+\*\*)+\*)/).filter(Boolean).map((part) => {
    if (part.startsWith('**')) return h('strong', {}, part.slice(2, -2));
    if (part.startsWith('*')) {
      const inner = part.slice(1, -1);
      const plain = inner.replace(/\*\*/g, '');
      if (playable) {
        return h('button', {
          type: 'button',
          class: 'inline-play',
          lang: 'it',
          title: `Listen: ${plain}`,
          onclick: guard(() => speak(plain)),
        }, icon('play'), h('em', {}, rich(inner)));
      }
      return h('em', { lang: 'it' }, rich(inner));
    }
    return part;
  });
}

export function grammarBlocks(lines, { playable = true } = {}) {
  const blocks = [];
  for (const line of lines) {
    if (line.startsWith('- ')) {
      if (blocks.at(-1)?.tagName !== 'UL') blocks.push(h('ul', {}));
      blocks.at(-1).append(h('li', {}, rich(line.slice(2), { playable })));
    } else {
      blocks.push(h('p', {}, rich(line, { playable })));
    }
  }
  return blocks;
}

export function typedDiffNode(expected, given) {
  if (!given || !given.trim()) return null;
  const parts = diffTyped(expected, given);
  if (!parts.some((p) => p.status !== 'ok')) return null;
  return h('div', { class: 'typed-diff', 'aria-label': `You wrote ${given}` },
    h('span', { class: 'diff-label' }, 'Comparison: '),
    ...parts.map((p) => {
      if (p.status === 'ok') return h('span', { class: 'diff-ok', lang: 'it' }, p.text);
      if (p.status === 'wrong') {
        return h('span', { class: 'diff-pair', lang: 'it' },
          h('s', { class: 'diff-wrong' }, p.got),
          h('b', { class: 'diff-fix' }, p.text));
      }
      if (p.status === 'missing') return h('b', { class: 'diff-missing', lang: 'it' }, p.text);
      return h('s', { class: 'diff-extra', lang: 'it' }, p.text);
    }));
}

let toastTimer;
export function toast(message) {
  const box = document.getElementById('toast');
  box.textContent = message;
  box.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.remove('show'), 5000);
}

export const guard = (fn) => async (...args) => {
  try {
    return await fn(...args);
  } catch (error) {
    if (error.name !== 'AbortError') toast(error.message);
  }
};

export function playButton(text, { slow = false, label = slow ? 'Slow' : 'Listen' } = {}) {
  return h('button', {
    class: slow ? 'quiet sm-btn' : 'icon',
    type: 'button',
    'aria-label': slow ? `Play slowly: ${text}` : `${label}: ${text}`,
    title: slow ? 'Play slowly' : 'Listen',
    onclick: guard(() => speak(text, slow)),
  }, slow ? label : icon('play'));
}

// A microphone button. Calls onresult({ text, words }) with what was heard.
export function micButton({ onresult, silence, label = 'Speak', onstart = () => {} }) {
  let controller = null;
  let busy = false;
  const caption = h('span', {}, label);
  const button = h('button', { class: 'mic', type: 'button' }, icon('mic'), caption);

  const start = guard(async () => {
    if (busy) return;
    if (controller) { controller.abort(); return; }
    controller = new AbortController();
    try {
      onstart();
      button.classList.add('recording');
      caption.textContent = 'Listening… tap to finish';
      const blob = await record({
        silence, signal: controller.signal, onLevel: (level) => button.style.setProperty('--level', level),
      });
      if (!blob) return;
      busy = true;
      button.classList.remove('recording');
      button.classList.add('busy');
      caption.textContent = 'Transcribing…';
      const heard = await api.stt(blob);
      if (!button.isConnected) return;
      if (heard.text) onresult(heard);
      else toast("I didn't hear any words. Try again, a little closer to the microphone.");
    } finally {
      controller = null;
      busy = false;
      button.classList.remove('recording', 'busy');
      caption.textContent = label;
    }
  });
  button.addEventListener('click', start);
  button.start = start;
  return button;
}

export function speechResult(result) {
  const labels = { ok: 'correct', unclear: 'unclear', wrong: 'not matched', missing: 'missing' };
  return h('p', { class: 'heard', lang: 'it' }, result.words.map((w) => h('span', {
    class: `word ${w.status}`,
    title: w.heard ? `Heard: ${w.heard}` : labels[w.status],
  }, w.word, w.heard ? h('small', {}, w.heard) : null, h('span', { class: 'sr' }, ` (${labels[w.status]})`))));
}

// --- Full-Screen Lesson Chrome (Busuu-style) ---

export function setLessonMode(active) {
  if (active) document.body.dataset.lesson = 'true';
  else delete document.body.dataset.lesson;
}

export function openGrammarSheet(grammar) {
  if (!grammar) return;
  const close = () => { overlay.remove(); };
  const overlay = h('div', {
    class: 'lesson-modal-backdrop anim-in',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': grammar.title,
    onclick: (e) => { if (e.target === overlay) close(); },
  },
  h('div', { class: 'lesson-modal' },
    h('div', { class: 'between lesson-modal-head' },
      h('div', {},
        h('p', { class: 'kind' }, 'Grammar reference'),
        h('h3', {}, grammar.title)),
      h('button', { type: 'button', class: 'lesson-icon-btn', 'aria-label': 'Close', onclick: close }, icon('close'))),
    h('div', { class: 'prose lesson-modal-body' }, grammarBlocks(grammar.lines, { playable: true }))));
  document.body.append(overlay);
}

export function lessonTopbar({ value = 0, max = 1, onExit, menuItems = [], signal = null } = {}) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  const fill = h('span', { class: 'lesson-progress-fill' });
  fill.style.width = `${pct}%`;
  const track = h('div', {
    class: 'lesson-progress-track',
    role: 'progressbar',
    'aria-valuenow': value,
    'aria-valuemin': 0,
    'aria-valuemax': max,
  }, fill);

  const menu = h('div', { class: 'lesson-menu', role: 'menu', hidden: true });
  const closeMenu = () => {
    menu.hidden = true;
    menuBtn.setAttribute('aria-expanded', 'false');
  };

  menuItems.filter(Boolean).forEach((item) => {
    menu.append(h('button', {
      type: 'button',
      role: 'menuitem',
      class: 'lesson-menu-item',
      onclick: () => { closeMenu(); item.onclick?.(); },
    }, item.icon ? icon(item.icon) : null, h('span', {}, item.label)));
  });

  const menuBtn = h('button', {
    type: 'button',
    class: 'lesson-icon-btn',
    'aria-label': 'Lesson options',
    'aria-haspopup': 'menu',
    'aria-expanded': 'false',
    disabled: menuItems.filter(Boolean).length === 0,
    onclick: (e) => {
      e.stopPropagation();
      const willOpen = menu.hidden;
      menu.hidden = !willOpen;
      menuBtn.setAttribute('aria-expanded', String(willOpen));
    },
  }, icon('moreVert'));

  if (menuItems.filter(Boolean).length > 0) {
    document.addEventListener('click', (e) => {
      if (!menu.hidden && !menu.contains(e.target) && !menuBtn.contains(e.target)) closeMenu();
    }, signal ? { signal } : undefined);
  }

  const bar = h('header', { class: 'lesson-topbar' },
    h('button', {
      type: 'button',
      class: 'lesson-icon-btn',
      'aria-label': 'Exit lesson',
      onclick: () => { stopSpeaking(); onExit?.(); },
    }, icon('close')),
    track,
    h('div', { class: 'lesson-menu-wrap' }, menuBtn, menu));

  bar.setProgress = (v, m = max) => {
    const p = m > 0 ? Math.min(100, Math.max(0, (v / m) * 100)) : 0;
    fill.style.width = `${p}%`;
    track.setAttribute('aria-valuenow', v);
    track.setAttribute('aria-valuemax', m);
  };
  return bar;
}

// 8 bespoke Italian scene palettes & architectural silhouettes for the 16:9 lesson media card
const SCENES = [
  { name: 'Napoli', sky: ['#4f8ef7', '#89b9ff', '#ffd7a8'], hill: '#2c4c7e', fg: '#1e3459', accent: '#f59e0b', tag: 'Napoli · Coast' },
  { name: 'Roma', sky: ['#3b78e7', '#7aa9f9', '#ffe1b5'], hill: '#6e4c41', fg: '#4a3129', accent: '#f97316', tag: 'Roma · Piazza' },
  { name: 'Bologna', sky: ['#5267d6', '#95a5f8', '#ffd2b8'], hill: '#8c3b2b', fg: '#63271c', accent: '#fbbf24', tag: 'Bologna · Portici' },
  { name: 'Firenze', sky: ['#2f74d0', '#79b4f2', '#fde2b4'], hill: '#3e6259', fg: '#27423b', accent: '#ea580c', tag: 'Firenze · Hills' },
  { name: 'Venezia', sky: ['#1d6fa5', '#68b2e3', '#d8f1ff'], hill: '#1c4f73', fg: '#12354f', accent: '#38bdf8', tag: 'Venezia · Canale' },
  { name: 'Milano', sky: ['#3b5bdb', '#748ffc', '#dbe4ff'], hill: '#364156', fg: '#212938', accent: '#60a5fa', tag: 'Milano · Binario' },
  { name: 'Amalfi', sky: ['#0ea5e9', '#67c6f5', '#fef3c7'], hill: '#1e5b70', fg: '#133c4c', accent: '#fb923c', tag: 'Amalfi · Mare' },
  { name: 'Torino', sky: ['#4c5fd5', '#8795f2', '#f8d5b8'], hill: '#4b456e', fg: '#312c4d', accent: '#f472b6', tag: 'Torino · Caffè' },
];

function sceneBackdrop(sceneIdx) {
  const s = SCENES[Math.abs(Number(sceneIdx) || 0) % SCENES.length];
  const uid = `sc-${Math.random().toString(36).slice(2, 8)}`;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 640 360');
  svg.setAttribute('preserveAspectRatio', 'xMidYMid slice');
  svg.setAttribute('class', 'media-scene-svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = `
    <defs>
      <linearGradient id="${uid}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${s.sky[0]}"/>
        <stop offset="62%" stop-color="${s.sky[1]}"/>
        <stop offset="100%" stop-color="${s.sky[2]}"/>
      </linearGradient>
    </defs>
    <rect width="640" height="360" fill="url(#${uid})"/>
    <circle cx="515" cy="96" r="46" fill="${s.accent}" opacity="0.28"/>
    <circle cx="515" cy="96" r="24" fill="#fff7ed" opacity="0.82"/>
    <path d="M0 245 Q120 185 260 225 T520 205 T640 230 L640 360 L0 360 Z" fill="${s.hill}" opacity="0.58"/>
    <path d="M0 280 Q150 235 310 265 T640 250 L640 360 L0 360 Z" fill="${s.fg}" opacity="0.88"/>
    <g fill="${s.fg}" opacity="0.92">
      <rect x="44" y="218" width="54" height="86" rx="3"/>
      <polygon points="40,218 71,196 102,218"/>
      <rect x="112" y="232" width="44" height="72" rx="3"/>
      <rect x="172" y="198" width="38" height="106" rx="3"/>
      <path d="M172 198 Q191 174 210 198 Z"/>
      <rect x="478" y="210" width="52" height="94" rx="3"/>
      <rect x="540" y="226" width="58" height="78" rx="3"/>
      <circle cx="191" cy="212" r="5" fill="#fef3c7" opacity="0.75"/>
      <rect x="58" y="236" width="10" height="14" rx="2" fill="#fef3c7" opacity="0.55"/>
      <rect x="76" y="236" width="10" height="14" rx="2" fill="#fef3c7" opacity="0.55"/>
      <rect x="494" y="228" width="10" height="14" rx="2" fill="#fef3c7" opacity="0.55"/>
      <rect x="510" y="228" width="10" height="14" rx="2" fill="#fef3c7" opacity="0.55"/>
    </g>
  `;
  return { svg, tag: s.tag };
}

let mediaOwnerSeq = 0;

export function mediaCard({
  text,
  sceneKey = 0,
  emblem = null,
  saved = false,
  onBookmark = null,
  compact = false,
  signal = null,
  autoPlay = false,
} = {}) {
  const owner = `media-${++mediaOwnerSeq}`;
  let slowMode = false;
  let isSaved = Boolean(saved);

  const { svg, tag } = sceneBackdrop(sceneKey);
  const wave = h('div', { class: 'media-wave', 'aria-hidden': 'true' },
    h('span'), h('span'), h('span'), h('span'), h('span'));

  const playIconWrap = h('span', { class: 'media-play-ic' }, icon('playTriangle'));
  const playBtn = h('button', {
    type: 'button',
    class: 'media-bar-btn',
    'aria-label': `Play: ${text}`,
    onclick: guard(async () => {
      if (isSpeakingOwner(owner)) {
        stopSpeaking();
        return;
      }
      await speak(text, slowMode, owner);
    }),
  }, playIconWrap);

  const progressFill = h('span', { class: 'media-scrub-fill' });
  const thumb = h('span', { class: 'media-scrub-thumb' });
  const scrub = h('div', { class: 'media-scrub', 'aria-hidden': 'true' }, progressFill, thumb);

  const slowBtn = h('button', {
    type: 'button',
    class: 'media-speed-btn',
    'aria-pressed': 'false',
    title: 'Toggle slow speed (0.75×)',
    onclick: guard(async () => {
      slowMode = !slowMode;
      slowBtn.setAttribute('aria-pressed', String(slowMode));
      await speak(text, slowMode, owner);
    }),
  }, '0.75×');

  let bookmarkBtn = null;
  if (onBookmark) {
    const syncBookmark = () => {
      bookmarkBtn.replaceChildren(icon(isSaved ? 'bookmarkCheck' : 'bookmarkPlus'));
      bookmarkBtn.classList.toggle('saved', isSaved);
      bookmarkBtn.setAttribute('aria-label', isSaved ? 'Saved to your words' : 'Save to your words');
      bookmarkBtn.title = isSaved ? 'Saved to your words' : 'Save to your words';
    };
    bookmarkBtn = h('button', {
      type: 'button',
      class: 'media-bookmark-btn',
      onclick: guard(async (e) => {
        e.stopPropagation();
        const next = await onBookmark(isSaved);
        if (typeof next === 'boolean') isSaved = next;
        else isSaved = !isSaved;
        syncBookmark();
      }),
    });
    syncBookmark();
  }

  const stage = h('div', {
    class: 'media-stage',
    onclick: guard(async () => {
      if (isSpeakingOwner(owner)) stopSpeaking();
      else await speak(text, slowMode, owner);
    }),
  },
  svg,
  h('div', { class: 'media-stage-scrim' }),
  h('div', { class: 'media-stage-center' },
    emblem ? h('span', { class: 'media-emblem', 'aria-hidden': 'true' }, emblem) : null,
    wave),
  h('span', { class: 'media-location-tag' }, tag),
  bookmarkBtn);

  const bar = h('div', { class: 'media-bar' }, playBtn, scrub, slowBtn);
  const card = h('div', { class: `media-card ${compact ? 'compact' : ''}`.trim() }, stage, bar);

  const unsub = onPlaybackState((st) => {
    const active = st.owner === owner && st.playing;
    card.classList.toggle('playing', active);
    playIconWrap.replaceChildren(icon(active ? 'pause' : 'playTriangle'));
    playBtn.setAttribute('aria-label', active ? 'Pause' : `Play: ${text}`);
    const pct = st.owner === owner ? Math.round((st.progress || 0) * 100) : 0;
    progressFill.style.width = `${pct}%`;
    thumb.style.left = `${pct}%`;
  });

  if (signal) signal.addEventListener('abort', unsub, { once: true });

  card.play = (slow = slowMode) => {
    slowMode = slow;
    slowBtn.setAttribute('aria-pressed', String(slowMode));
    return speak(text, slowMode, owner).catch(() => {});
  };
  card.destroy = unsub;

  if (autoPlay) {
    setTimeout(() => { if (!signal?.aborted) speak(text, slowMode, owner).catch(() => {}); }, 60);
  }
  return card;
}

// Centered circular blue microphone dock for Busuu-style speaking screens.
export function lessonMicButton({ onresult, silence, label = 'Tap to speak', onstart = () => {} }) {
  let controller = null;
  let busy = false;
  const icWrap = h('span', { class: 'lesson-mic-ic' }, icon('mic'));
  const caption = h('span', { class: 'lesson-mic-caption' }, label);
  const btn = h('button', {
    type: 'button',
    class: 'lesson-mic-btn',
    'aria-label': label,
  }, icWrap);

  const start = guard(async () => {
    if (busy) return;
    if (controller) { controller.abort(); return; }
    controller = new AbortController();
    try {
      onstart();
      btn.classList.add('recording');
      icWrap.replaceChildren(icon('stop'));
      caption.textContent = 'Listening… tap to finish';
      const blob = await record({
        silence,
        signal: controller.signal,
        onLevel: (level) => btn.style.setProperty('--level', level),
      });
      if (!blob) return;
      busy = true;
      btn.classList.remove('recording');
      btn.classList.add('busy');
      icWrap.replaceChildren(icon('mic'));
      caption.textContent = 'Checking pronunciation…';
      const heard = await api.stt(blob);
      if (!btn.isConnected) return;
      if (heard.text) onresult(heard);
      else toast("I didn't hear any words. Try again, a little closer to the microphone.");
    } finally {
      controller = null;
      busy = false;
      btn.classList.remove('recording', 'busy');
      icWrap.replaceChildren(icon('mic'));
      caption.textContent = label;
    }
  });
  btn.addEventListener('click', start);

  const wrap = h('div', { class: 'lesson-mic-wrap' }, btn, caption);
  wrap.button = btn;
  wrap.start = start;
  wrap.setDisabled = (d) => { btn.disabled = d; };
  return wrap;
}
