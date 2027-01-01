import { api } from './api.js';
import { record, speak } from './audio.js';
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
