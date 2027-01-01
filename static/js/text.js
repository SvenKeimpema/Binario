// Comparing what the learner said or typed with the expected Italian. No DOM in here.

const UNITS = ['zero', 'uno', 'due', 'tre', 'quattro', 'cinque', 'sei', 'sette', 'otto', 'nove', 'dieci',
  'undici', 'dodici', 'tredici', 'quattordici', 'quindici', 'sedici', 'diciassette', 'diciotto', 'diciannove'];
const TENS = ['', '', 'venti', 'trenta', 'quaranta', 'cinquanta', 'sessanta', 'settanta', 'ottanta', 'novanta'];
const ORDINALS = ['', 'primo', 'secondo', 'terzo', 'quarto', 'quinto', 'sesto', 'settimo', 'ottavo', 'nono', 'decimo'];

export function numberToItalian(n) {
  if (n < 20) return UNITS[n];
  if (n < 100) {
    const tens = TENS[Math.floor(n / 10)];
    const unit = n % 10;
    if (!unit) return tens;
    return (unit === 1 || unit === 8 ? tens.slice(0, -1) : tens) + UNITS[unit];
  }
  if (n < 1000) {
    const hundreds = Math.floor(n / 100);
    return (hundreds > 1 ? UNITS[hundreds] : '') + 'cento' + (n % 100 ? numberToItalian(n % 100) : '');
  }
  if (n < 1_000_000) {
    const thousands = Math.floor(n / 1000);
    return (thousands > 1 ? numberToItalian(thousands) + 'mila' : 'mille') + (n % 1000 ? numberToItalian(n % 1000) : '');
  }
  return String(n);
}

// Whisper writes numbers as digits ("32 anni", "8:30"), the course spells them out.
export function normalize(text) {
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[’‘`´]/g, "'")
    .replace(/(\d)\.(\d{3})\b/g, '$1$2')
    .replace(/\b(\d{1,2})[:.]30\b/g, '$1 e mezza')
    .replace(/\b(\d{1,2})[:.](\d{2})\b/g, '$1 e $2')
    .replace(/\b(10|[1-9])[°º]/g, (_, n) => ORDINALS[n])
    .replace(/€/g, ' euro ')
    .replace(/\d+/g, (n) => ` ${numberToItalian(Number(n))} `)
    .replace(/vent'anni/g, 'venti anni')
    .replace(/([ae]nt)'anni/g, '$1a anni')
    .replace(/[^\p{L}\p{N}'\s]/gu, ' ')
    .replace(/'/g, "' ")
    .replace(/\s+/g, ' ')
    .trim();
}

export const tokens = (text) => normalize(text).split(' ').filter((t) => /[\p{L}\p{N}]/u.test(t));
const stripAccents = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const stripArticle = (text) => text.replace(/^(il|lo|la|i|gli|le|un|uno|una) |^(l|un)' /, '');

export function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

// Typed answers: { ok, note }. Small slips pass, with a note about what to watch.
export function checkTyped(expected, given) {
  const want = normalize(expected);
  const got = normalize(given);
  if (!got) return { ok: false, note: '' };
  if (want === got) return { ok: true, note: '' };
  if (stripAccents(want) === stripAccents(got)) return { ok: true, note: 'Right, but mind the accent.' };
  if (stripArticle(want) === stripArticle(got)) {
    return got === stripArticle(got)
      ? { ok: true, note: 'Right. Learn it together with its article.' }
      : { ok: false, note: 'Right word, wrong article.' };
  }
  return { ok: false, note: distance(want, got) === 1 ? 'Very close: one letter is off.' : '' };
}

// Did the learner repair the whole sentence? Unlike checkTyped, a missing article still counts as wrong.
export const sameSentence = (a, b) => stripAccents(normalize(a)) === stripAccents(normalize(b));

// Spoken answers: aligns the transcript with the target and marks every target word.
export function compareSpeech(target, heard, heardWords = []) {
  const want = tokens(target);
  const got = heardWords.length
    ? heardWords.flatMap((w) => tokens(w.word).map((text) => ({ text, p: w.p })))
    : tokens(heard).map((text) => ({ text, p: 1 }));
  const same = (a, b) => stripAccents(a) === stripAccents(b);

  const cost = Array.from({ length: want.length + 1 }, (_, i) =>
    Array.from({ length: got.length + 1 }, (_, j) => (i ? (j ? 0 : i) : j)));
  for (let i = 1; i <= want.length; i++) {
    for (let j = 1; j <= got.length; j++) {
      cost[i][j] = Math.min(
        cost[i - 1][j - 1] + (same(want[i - 1], got[j - 1].text) ? 0 : 1),
        cost[i - 1][j] + 1,
        cost[i][j - 1] + 1);
    }
  }
  const words = [];
  const extra = [];
  let i = want.length;
  let j = got.length;
  while (i || j) {
    const match = i && j && same(want[i - 1], got[j - 1].text);
    if (i && j && cost[i][j] === cost[i - 1][j - 1] + (match ? 0 : 1)) {
      const { text, p } = got[j - 1];
      words.unshift(match
        ? { word: want[i - 1], status: p < 0.45 ? 'unclear' : 'ok' }
        : { word: want[i - 1], status: 'wrong', heard: text });
      i--; j--;
    } else if (i && cost[i][j] === cost[i - 1][j] + 1) {
      words.unshift({ word: want[i - 1], status: 'missing' });
      i--;
    } else {
      extra.unshift(got[j - 1].text);
      j--;
    }
  }
  const hits = words.filter((w) => w.status === 'ok' || w.status === 'unclear').length;
  const total = Math.max(want.length, 1) + extra.length * 0.5;
  return { words, extra, score: hits / total };
}

// Cuts finished sentences off a growing stream so they can be spoken straight away.
export function takeSentences(buffer) {
  const sentences = [];
  const end = /[.!?…]+["»”]?\s+/g;
  let from = 0;
  while (end.exec(buffer)) {
    const sentence = buffer.slice(from, end.lastIndex).trim();
    if (sentence.length < 3) continue;
    sentences.push(sentence);
    from = end.lastIndex;
  }
  return { sentences, rest: buffer.slice(from) };
}

export function shuffle(list, random = Math.random) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// Splits a list into balanced bite-sized chunks (e.g. 14 -> [5, 5, 4]) with no tiny orphan tail.
export function chunkItems(items, maxSize = 5) {
  if (!items.length) return [];
  const count = Math.ceil(items.length / maxSize);
  const base = Math.floor(items.length / count);
  const extra = items.length % count;
  const chunks = [];
  let at = 0;
  for (let i = 0; i < count; i++) {
    const size = base + (i < extra ? 1 : 0);
    chunks.push(items.slice(at, at + size));
    at += size;
  }
  return chunks;
}

// Aligns what the learner typed against the expected Italian at the word level for clear error feedback.
export function diffTyped(expected, given) {
  const want = expected.trim().split(/\s+/).filter(Boolean);
  const got = given.trim().split(/\s+/).filter(Boolean);
  const same = (a, b) => stripAccents(normalize(a)) === stripAccents(normalize(b));
  const dp = Array.from({ length: want.length + 1 }, (_, i) =>
    Array.from({ length: got.length + 1 }, (_, j) => (i ? (j ? 0 : i) : j)));
  for (let i = 1; i <= want.length; i++) {
    for (let j = 1; j <= got.length; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j - 1] + (same(want[i - 1], got[j - 1]) ? 0 : 1),
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1);
    }
  }
  const parts = [];
  let i = want.length;
  let j = got.length;
  while (i || j) {
    if (i && j && same(want[i - 1], got[j - 1]) && dp[i][j] === dp[i - 1][j - 1]) {
      parts.unshift({ text: want[i - 1], status: 'ok' });
      i--; j--;
    } else if (i && j && dp[i][j] === dp[i - 1][j - 1] + 1) {
      parts.unshift({ text: want[i - 1], got: got[j - 1], status: 'wrong' });
      i--; j--;
    } else if (i && dp[i][j] === dp[i - 1][j] + 1) {
      parts.unshift({ text: want[i - 1], status: 'missing' });
      i--;
    } else {
      parts.unshift({ text: got[j - 1], status: 'extra' });
      j--;
    }
  }
  return parts;
}
