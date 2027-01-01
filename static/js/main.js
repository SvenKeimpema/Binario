import { api, setUnauthorizedHandler } from './api.js';
import { releaseMicrophone, speak, stopSpeaking } from './audio.js';
import { conversation } from './chat.js';
import { choiceItQuestion, choiceQuestion, clozeChoiceQuestion, listenQuestion, runQuestions } from './questions.js';
import { oldDrills, pickReviews, reviewStyle, spread, warmUpCards, wordSteps } from './plan.js';
import { setMeaningLanguage } from './similar.js';
import { checkTyped, chunkItems, compareSpeech, shuffle } from './text.js';
import {
  grammarBlocks,
  guard,
  h,
  icon,
  lessonMicButton,
  lessonTopbar,
  mediaCard,
  meter,
  micButton,
  openGrammarSheet,
  playButton,
  setLessonMode,
  speechResult,
  toast,
} from './ui.js';

const LEVELS = {
  a1: ['Beginner A1', 'First words: introduce yourself, order, ask the way'],
  a2: ['Elementary A2', 'Everyday life: past, future and simple plans'],
  b1: ['Intermediate B1', 'Independent: stories, opinions, work'],
  b2: ['Upper Intermediate B2', 'Fluent: argue, speculate and handle nuance'],
};
// What the Italian is translated into. In course items and cards, `en` is the meaning in this language.
const LANGUAGES = { en: 'English', nl: 'Nederlands (Dutch)' };
const languageOptions = (chosen) => Object.entries(LANGUAGES).map(([k, name]) =>
  h('option', { value: k, selected: k === chosen }, name));
const UNIT_EMBLEMS = [
  '👋', '☕', '🎂', '🏡', '⏰', '🍝', '🛋️', '🗺️', '🎸', '🛒',
  '🚆', '☀️', '🎬', '🧳', '🩺', '🎉', '📱', '🥗', '🏖️', '💼',
  '📰', '🎭', '🌿', '✈️', '🏛️', '💡', '🤝', '📖', '🍷', '🎶',
  '⚖️', '🧠', '🌍', '🎨', '🏛️', '📣', '🔬', '🧭', '✨', '🎓',
];
const STEPS = { learn: 'Learn', words: 'Words', drills: 'Practise', speak: 'Speak', chat: 'Talk' };
const STEP_KEYS = Object.keys(STEPS);
const PASS = 0.8;
const CHAT_TURNS = 5;

const view = document.getElementById('view');
let course;
let courseLang = null;
let state;
let currentUser = null;
let authMeta = { has_users: true, has_legacy_data: false };
let page = new AbortController();

const today = () => new Date().toLocaleDateString('sv'); // yyyy-mm-dd in local time
const dueCards = () => state.cards.filter((c) => c.due <= today());
const unitsOf = (level) => course.units.filter((u) => u.level === level);
const done = (unit) => state.progress[unit.id] ?? {};
const roundsOf = (unit, step) => state.rounds?.[unit.id]?.[step] ?? {};
const passed = (level) => (state.progress[`exam-${level}`]?.exam ?? 0) >= PASS;
const complete = (unit) => STEP_KEYS.every((s) => s in done(unit));
const nextUnit = () => course.units.find((u) => !passed(u.level) && !complete(u));
const nextStepOf = (unit) => STEP_KEYS.find((s) => !(s in done(unit))) ?? 'learn';

function wordSetsOf(unit) {
  const core = chunkItems(unit.words, 5).map((words, i) => ({
    key: `set-${i + 1}`,
    title: `Set ${i + 1}`,
    words,
    core: true,
    minutes: 2,
  }));
  const extra = state.cards.filter((c) => c.unit === unit.id && c.source === 'ai');
  if (extra.length) {
    core.push({ key: 'set-ai', title: 'Bonus AI words', words: extra, core: false, minutes: 2 });
  }
  return core;
}

function unitScene(unit) {
  const idx = Math.max(0, course.units.indexOf(unit));
  return { sceneKey: idx, emblem: UNIT_EMBLEMS[idx % UNIT_EMBLEMS.length] };
}

function drillDistractors(unit) {
  const levelUnits = course.units.filter((u) => u.level === unit.level);
  return [
    ...unit.drills.map((d) => d.answer),
    ...levelUnits.flatMap((u) => u.drills.map((d) => d.answer)),
    ...unit.words.map((w) => w.it.split(/\s+/)[0]),
  ];
}

function drillRoundsOf(unit) {
  const mid = Math.ceil(unit.drills.length / 2);
  const pool = drillDistractors(unit);
  return [
    {
      key: 'gaps-1',
      title: 'Grammar Gaps I',
      desc: 'Listen and complete the sentence with the right word',
      minutes: 1,
      build: () => unit.drills.slice(0, mid).map((d) => clozeChoiceQuestion(d, pool)),
    },
    {
      key: 'gaps-2',
      title: 'Grammar Gaps II',
      desc: 'Type the missing Italian word in real sentences',
      minutes: 1,
      build: () => unit.drills.slice(mid).map((d) => ({ type: 'cloze', ...d })),
    },
    {
      key: 'order',
      title: 'Sentence Builder',
      desc: 'Assemble key phrases word by word',
      minutes: 1,
      build: () => unit.phrases.slice(0, 3).map((p) => ({ type: 'order', ...p })),
    },
    {
      key: 'dictation',
      title: 'Listening Dictation',
      desc: 'Hear Italian spoken and write what you hear',
      minutes: 2,
      build: () => unit.phrases.slice(3, 6).map((p) => ({ type: 'dictation', ...p })),
    },
  ];
}

function lessonsOf(unit) {
  const levelPool = course.units.filter((u) => u.level === unit.level).flatMap((u) => u.words);
  const drillPool = drillDistractors(unit);
  const savedSet = new Set(state.cards.map((c) => c.it.toLowerCase()));
  const introCard = (item, heading) => ({
    type: 'intro',
    it: item.it,
    en: item.en,
    heading,
    saved: savedSet.has(item.it.toLowerCase()),
  });

  const chunks = chunkItems(unit.words, 5);
  const w1 = chunks[0] ?? [];
  const w2 = chunks[1] ?? [];
  const w3 = chunks.slice(2).flat();
  const withGrammar = w3.slice(0, 2);
  const withSpeaking = w3.slice(2);
  const p = unit.phrases;
  const d = unit.drills;
  const { emblem } = unitScene(unit);

  // Every new word is met, recognised a little later, and then written from memory.
  let heard = 0;
  const wordCards = (words, firstHeading = 'New word') => wordSteps(words).map(({ step, item }, i) => {
    if (step === 'intro') return introCard(item, i === 0 ? firstHeading : 'New word');
    if (step === 'produce') return { type: 'write', ...item };
    return heard++ % 2 ? listenQuestion(item, levelPool) : choiceQuestion(item, levelPool);
  });
  // Due words from earlier lessons open the lesson, and the answers count as their review.
  const warmUp = (words) => warmUpCards(state.cards, today(), words).map((card) => {
    const { it, en, reps, id } = card;
    const item = { it, en, cardId: id, old: true };
    return reps ? { type: 'write', ...item } : choiceQuestion(item, levelPool);
  });

  return [
    {
      key: 'learn',
      title: 'First words',
      subtitle: `${w1.slice(0, 3).map((w) => w.it).join(', ')} · ~4 min`,
      emblem,
      minutes: 4,
      wordsToAdd: w1,
      build: () => [
        ...warmUp(w1),
        ...wordCards(w1, `Welcome to ${unit.title}! 🎉`),
        { type: 'speak', ...w1[0] },
      ],
    },
    {
      key: 'words',
      title: 'More vocabulary',
      subtitle: `${w2.slice(0, 3).map((w) => w.it).join(', ')} · ~4 min`,
      emblem: '📚',
      minutes: 4,
      wordsToAdd: w2,
      build: () => [
        ...warmUp(w2),
        ...wordCards(w2),
        { type: 'speak', ...w2[0] },
      ],
    },
    {
      key: 'drills',
      title: unit.grammar.title,
      subtitle: 'Grammar tip, key phrases & fill-in-the-blank · ~4 min',
      emblem: '💡',
      minutes: 4,
      wordsToAdd: withGrammar,
      build: () => {
        const studied = (u) => passed(u.level) || 'drills' in done(u);
        const old = oldDrills(course.units, course.units.indexOf(unit), studied)
          .map((drill) => ({ type: 'cloze', ...drill, old: true }));
        // The new rule on its own first, then mixed with other material and older rules.
        const focused = [
          { type: 'tip', heading: 'Grammar tip', title: unit.grammar.title, lines: unit.grammar.lines },
          clozeChoiceQuestion(d[0], drillPool),
          clozeChoiceQuestion(d[1], drillPool),
        ];
        const mixed = spread([
          introCard(p[0], 'Key phrase'),
          introCard(p[1], 'Key phrase'),
          { type: 'cloze', ...d[2] },
          { type: 'order', ...p[0] },
          introCard(p[2], 'Key phrase'),
          { type: 'cloze', ...d[3] },
          { type: 'order', ...p[1] },
        ], wordCards(withGrammar));
        return [...warmUp(withGrammar), ...focused, ...spread(mixed, old)];
      },
    },
    {
      key: 'speak',
      title: 'Speak & build',
      subtitle: 'Say it from memory, sentence building & listening · ~4 min',
      emblem: '🎙️',
      minutes: 4,
      wordsToAdd: withSpeaking,
      build: () => [
        ...warmUp(withSpeaking),
        ...spread([
          introCard(p[3], 'Key phrase'),
          { type: 'speak', ...p[3] },
          { type: 'say', ...p[0] },
          introCard(p[4], 'Key phrase'),
          { type: 'cloze', ...d[4] },
          { type: 'dictation', ...p[4] },
          introCard(p[5], 'Key phrase'),
          { type: 'order', ...p[2] },
          { type: 'say', ...p[1] },
          { type: 'speak', ...p[5] },
          { type: 'cloze', ...d[5] },
          { type: 'say', ...p[3] },
        ], wordCards(withSpeaking)),
      ],
    },
    {
      key: 'chat',
      title: `Talk with ${unit.chat.name}`,
      subtitle: `${unit.chat.goal} · ${CHAT_TURNS} turns`,
      emblem: '💬',
      minutes: 3,
      wordsToAdd: [],
      isChat: true,
    },
  ];
}

function nextBiteOf(unit) {
  const step = nextStepOf(unit);
  const lesson = lessonsOf(unit).find((l) => l.key === step) ?? lessonsOf(unit)[0];
  return {
    step: lesson.key,
    label: `${unit.title} · ${lesson.title}`,
    meta: `~${lesson.minutes} min`,
    href: `#/unit/${unit.id}/${lesson.key}`,
  };
}

const daysUntil = (due) => Math.round((new Date(due) - new Date(today())) / 864e5);

// Matches SM-2 schedule in app/store.py so review buttons can preview intervals.
function previewInterval(card, grade) {
  if (grade === 0) return 'now';
  if (card.due > today()) return `${daysUntil(card.due)}d`; // Ahead of time: the plan doesn't change.
  const ease = Math.max(1.3, card.ease + ({ 1: -0.15, 2: 0, 3: 0.15 }[grade]));
  let days;
  if (card.reps === 0) days = grade === 3 ? 3 : 1;
  else if (card.reps === 1) days = { 1: 2, 2: 4, 3: 7 }[grade];
  else days = Math.max(card.interval + 1, Math.round(card.interval * ({ 1: 1.2, 2: ease, 3: ease * 1.3 }[grade])));
  days = Math.min(days, 365);
  return days === 1 ? '1d' : `${days}d`;
}

// --- Theme & Shell Chrome ---

function applyTheme(mode) {
  const root = document.documentElement;
  const resolved = mode === 'dark' ? 'dark' : mode === 'light' ? 'light' : (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  root.setAttribute('data-theme', resolved);
  localStorage.setItem('binario-theme', mode);
  const btn = document.getElementById('theme-toggle');
  if (btn) {
    btn.replaceChildren(icon(resolved === 'dark' ? 'sun' : 'moon'));
    btn.title = `Theme: ${mode} (click to switch)`;
  }
}

function initShell() {
  const saved = localStorage.getItem('binario-theme') || 'light';
  applyTheme(saved);
  document.getElementById('theme-toggle')?.addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-theme') || 'light';
    applyTheme(current === 'dark' ? 'light' : 'dark');
  });
  document.querySelector('#streak-pill .stat-icon')?.replaceChildren(icon('flame'));
  document.getElementById('top-review-ic')?.replaceChildren(icon('review'));
  document.getElementById('top-talk-ic')?.replaceChildren(icon('talk'));
  document.querySelectorAll('.tabbar .tab-ic').forEach((el) => {
    el.replaceChildren(icon(el.dataset.icon));
  });
}

const backupStorageKey = () => (currentUser ? `binario-auto-backup:${currentUser.id}` : 'binario-auto-backup');
const exportStorageKey = () => (currentUser ? `binario-last-export:${currentUser.id}` : 'binario-last-export');
let lastMirrorWeight = -1;
let recoveryDismissed = false;

function syncUserChrome() {
  document.body.dataset.auth = currentUser ? 'in' : 'out';
  const pill = document.getElementById('user-pill');
  const avatar = document.getElementById('user-avatar');
  const name = document.getElementById('user-name');
  if (pill && avatar && name) {
    if (currentUser) {
      const label = currentUser.display_name || currentUser.username;
      avatar.textContent = label.trim().charAt(0).toUpperCase() || '?';
      name.textContent = label;
      pill.hidden = false;
    } else {
      pill.hidden = true;
    }
  }
}

function progressWeight(s) {
  const steps = Object.values(s.progress ?? {}).reduce((n, u) => n + Object.keys(u).length, 0);
  const rounds = Object.values(s.rounds ?? {}).reduce(
    (n, u) => n + Object.values(u).reduce((m, r) => m + Object.keys(r).length, 0),
    0,
  );
  return steps + rounds + (s.cards?.length ?? 0);
}

function readLocalBackup() {
  try {
    const raw = localStorage.getItem(backupStorageKey());
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (data?.version !== 1) return null;
    const count = (data.progress?.length ?? 0) + (data.rounds?.length ?? 0) + (data.cards?.length ?? 0);
    return count > 0 ? data : null;
  } catch {
    return null;
  }
}

function mirrorToBrowser() {
  if (!currentUser || !state) return;
  const weight = progressWeight(state);
  if (weight === 0 || weight === lastMirrorWeight) return;
  lastMirrorWeight = weight;
  const key = backupStorageKey();
  api.backup().then((snap) => {
    try { localStorage.setItem(key, JSON.stringify(snap)); } catch { /* quota */ }
  }).catch(() => {});
}

async function refresh() {
  const fresh = await api.state();
  const { lang } = fresh.settings;
  if (lang !== courseLang) {
    course = await api.course(lang);
    courseLang = lang;
    setMeaningLanguage(lang);
  }
  state = fresh;
  if (state.user) currentUser = state.user;
  syncUserChrome();
  const due = dueCards().length;
  for (const id of ['due', 'top-due']) {
    const badge = document.getElementById(id);
    if (badge) {
      badge.textContent = due;
      badge.hidden = !due;
    }
  }
  const streak = computeStreak();
  const streakNum = document.getElementById('streak-count');
  if (streakNum) streakNum.textContent = String(streak);
  const flameIcon = document.querySelector('#streak-pill .stat-icon');
  if (flameIcon) flameIcon.classList.toggle('active', streak > 0);
  mirrorToBrowser();
}

async function saveStep(unit, step, score) {
  await api.progress(unit, step, Math.min(1, Math.max(0, score)));
  await refresh();
}

async function saveRound(unit, step, roundKey, score) {
  await api.roundProgress(unit, step, roundKey, Math.min(1, Math.max(0, score)));
  await refresh();
}

function computeStreak() {
  const activeDays = new Set(state.activity.map((a) => a.day));
  let streak = 0;
  const d = new Date();
  if (!activeDays.has(d.toLocaleDateString('sv'))) d.setDate(d.getDate() - 1);
  while (activeDays.has(d.toLocaleDateString('sv'))) {
    streak++;
    d.setDate(d.getDate() - 1);
  }
  return streak;
}

function buildHeatmap() {
  const counts = {};
  for (const a of state.activity) counts[a.day] = (counts[a.day] ?? 0) + a.n;
  const cells = [];
  const base = new Date();
  for (let offset = 27; offset >= 0; offset--) {
    const d = new Date(base);
    d.setDate(base.getDate() - offset);
    const iso = d.toLocaleDateString('sv');
    const n = counts[iso] ?? 0;
    const cls = n >= 12 ? 'l3' : n >= 4 ? 'l2' : n >= 1 ? 'l1' : null;
    cells.push(h('i', { class: cls, title: `${iso}: ${n} actions` }));
  }
  return h('div', { class: 'heatmap', 'aria-label': 'Last 28 days of activity' }, cells);
}

// --- Path / Learning Track ---

let selectedLevel = null;

function levelPercent(level) {
  if (passed(level)) return 100;
  const units = unitsOf(level);
  const totalSteps = units.length * STEP_KEYS.length;
  if (!totalSteps) return 0;
  const completedSteps = units.reduce((sum, u) => sum + STEP_KEYS.filter((s) => s in done(u)).length, 0);
  return Math.round((completedSteps / totalSteps) * 100);
}

function medallionNode({ href, emblem, tone, pct, isDone, isActive, isFeatured, pill, pillTone, title, subtitle, actionIcon = 'playCircle' }) {
  const ring = h('div', { class: 'medallion' },
    h('div', { class: 'medallion-inner' },
      h('div', { class: `medallion-core tone-${tone % 6}` }, emblem)),
    isDone
      ? h('span', { class: 'medallion-badge', 'aria-label': 'Completed' }, icon('check'))
      : isActive
        ? h('span', { class: 'medallion-badge active', 'aria-label': 'Up next' }, icon('playTriangle'))
        : isFeatured
          ? h('span', { class: 'medallion-badge purple', 'aria-label': 'Featured' }, icon('sparkle'))
          : null);
  ring.style.setProperty('--pct', String(pct));

  const cls = ['lesson-node', isDone ? 'done' : '', isActive ? 'active' : '', isFeatured ? 'featured' : ''].filter(Boolean).join(' ');
  return h('li', { class: cls },
    h('a', { class: 'lesson-row', href },
      h('div', { class: 'node-medallion-col' }, ring),
      h('div', { class: 'node-info' },
        pill ? h('span', { class: `node-pill ${pillTone ?? ''}`.trim() }, icon('sparkle'), pill) : null,
        h('span', { class: 'node-title', lang: 'it' }, title),
        subtitle ? h('span', { class: 'node-sub' }, subtitle) : null),
      h('span', { class: 'node-action', 'aria-hidden': 'true' }, icon(actionIcon))),
    h('div', { class: 'node-stem', 'aria-hidden': 'true' }));
}

function pathView() {
  const { signal } = page;
  const next = nextUnit();
  if (!selectedLevel || !(selectedLevel in LEVELS)) {
    selectedLevel = next?.level ?? 'a1';
  }
  const units = unitsOf(selectedLevel);
  const [levelTitle] = LEVELS[selectedLevel];
  const finished = passed(selectedLevel);
  const doneCount = finished ? units.length : units.filter(complete).length;
  const pct = levelPercent(selectedLevel);
  const activeUnit = next && next.level === selectedLevel ? next : units.find((u) => !complete(u)) ?? units[0];
  const activeBite = activeUnit ? nextBiteOf(activeUnit) : null;

  // Level dropdown switcher
  const menu = h('div', { class: 'level-menu', role: 'listbox', hidden: true });
  const pickerBtn = h('button', {
    type: 'button',
    class: 'level-picker-btn',
    'aria-haspopup': 'listbox',
    'aria-expanded': 'false',
    onclick: (e) => {
      e.stopPropagation();
      const willOpen = menu.hidden;
      menu.hidden = !willOpen;
      pickerBtn.setAttribute('aria-expanded', String(willOpen));
    },
  }, levelTitle, icon('chevronDown'));

  Object.entries(LEVELS).forEach(([lvl, [name, about]]) => {
    const p = levelPercent(lvl);
    menu.append(h('button', {
      type: 'button',
      class: 'level-menu-item',
      role: 'option',
      'aria-selected': String(lvl === selectedLevel),
      onclick: () => {
        selectedLevel = lvl;
        pathView();
      },
    },
    h('span', {}, name, h('small', {}, about)),
    h('span', { class: `badge ${p === 100 ? 'green' : ''}` }, p === 100 ? '✓ Done' : `${p}%`)));
  });

  document.addEventListener('click', (e) => {
    if (!menu.hidden && !menu.contains(e.target) && !pickerBtn.contains(e.target)) {
      menu.hidden = true;
      pickerBtn.setAttribute('aria-expanded', 'false');
    }
  }, { signal });

  // Pill progress bar
  const fill = h('span', { class: 'level-progress-fill' }, `${pct}%`);
  fill.style.width = `${Math.max(pct, 12)}%`;
  const progressBar = h('div', {
    class: 'level-progress-track',
    role: 'progressbar',
    'aria-valuenow': pct,
    'aria-valuemin': 0,
    'aria-valuemax': 100,
    'aria-label': `${levelTitle} progress`,
  }, fill);

  const header = h('section', { class: 'path-header anim-in' },
    h('div', { class: 'level-picker-wrap' }, pickerBtn, menu),
    progressBar,
    h('div', { class: 'path-summary-row' },
      h('p', { class: 'path-completed-label' },
        finished ? `${units.length}/${units.length} units completed ✓` : `${doneCount}/${units.length} units completed`),
      activeBite ? h('a', { class: 'path-next-chip', href: activeBite.href }, `Continue: ${activeBite.label}`, icon('arrowRight')) : null));

  // Build chapter-grouped vertical medallion path (1 tap launches straight into cards!)
  const chapters = [];
  units.forEach((u, idx) => {
    const unitDone = finished || complete(u);
    const unitLessons = lessonsOf(u);
    const stepCount = finished ? unitLessons.length : unitLessons.filter((l) => l.key in done(u)).length;
    const isActiveUnit = !unitDone && u === activeUnit;
    const nextKey = nextStepOf(u);

    const nodes = unitLessons.map((lesson, lIdx) => {
      const isDone = finished || (lesson.key in done(u));
      const isActive = isActiveUnit && lesson.key === nextKey;
      return medallionNode({
        href: `#/unit/${u.id}/${lesson.key}`,
        emblem: lesson.emblem,
        tone: idx + lIdx,
        pct: isDone ? 100 : isActive ? 22 : 0,
        isDone,
        isActive,
        isFeatured: Boolean(lesson.isChat),
        pill: isActive ? `Up next · ~${lesson.minutes} min` : (lesson.isChat ? 'Role-play' : null),
        pillTone: isActive ? 'blue' : '',
        title: lesson.title,
        subtitle: lesson.subtitle,
        actionIcon: isDone ? 'check' : 'playCircle',
      });
    });

    const chapterCard = h('section', { class: `chapter-section anim-in ${isActiveUnit ? 'active' : ''}`.trim() },
      h('div', { class: 'chapter-head' },
        h('div', {},
          h('p', { class: 'chapter-kicker' }, `Chapter ${idx + 1}`),
          h('h2', { class: 'chapter-title', lang: 'it' }, u.title),
          h('p', { class: 'chapter-sub' }, u.subtitle)),
        h('span', { class: `badge ${unitDone ? 'green' : isActiveUnit ? 'accent' : ''}` },
          unitDone ? icon('check') : null,
          `${stepCount}/${unitLessons.length}`)),
      h('ol', { class: 'lesson-path' }, nodes));

    chapters.push(chapterCard);

    // Insert featured Speaking Practice card after the 3rd chapter
    if (idx === 2) {
      chapters.push(h('ol', { class: 'lesson-path anim-in' }, medallionNode({
        href: '#/talk',
        emblem: '🎙️',
        tone: 3,
        pct: 100,
        isDone: false,
        isActive: false,
        isFeatured: true,
        pill: 'Speaking practice',
        title: 'Speaking Italian',
        subtitle: 'Free conversation with Giulia · live corrections',
        actionIcon: 'chevronRight',
      })));
    }
  });

  // Level Skip Test at the bottom of the level
  chapters.push(h('ol', { class: 'lesson-path anim-in' }, medallionNode({
    href: `#/exam/${selectedLevel}`,
    emblem: '🏆',
    tone: 4,
    pct: finished ? 100 : 25,
    isDone: finished,
    isActive: false,
    isFeatured: true,
    pill: 'Level test',
    title: `${levelTitle.split(' ').pop()} Skip Test`,
    subtitle: '20 questions · 80% to pass and unlock next level',
    actionIcon: finished ? 'check' : 'chevronRight',
  })));

  const pathList = h('div', { class: 'chapter-list' }, chapters);

  const savedBackup = !recoveryDismissed && progressWeight(state) === 0 ? readLocalBackup() : null;
  const recoveryBanner = savedBackup
    ? h('section', { class: 'panel recovery-banner anim-in' },
      h('div', { class: 'between' },
        h('div', {},
          h('span', { class: 'badge amber' }, icon('shield'), 'Browser backup available'),
          h('h2', {}, 'Restore your saved progress?'),
          h('p', { class: 'hint' },
            `This browser has a safety backup from ${savedBackup.exported_at?.slice(0, 10) ?? 'earlier'} `
            + `(${savedBackup.cards?.length ?? 0} words, ${savedBackup.progress?.length ?? 0} completed steps).`)),
        h('div', { class: 'row' },
          h('button', {
            type: 'button', class: 'primary',
            onclick: guard(async () => {
              await api.restoreBackup(savedBackup, 'merge');
              await refresh();
              toast('Your progress has been restored!');
              route();
            }),
          }, icon('upload'), 'Restore progress'),
          h('button', {
            type: 'button', class: 'quiet sm-btn',
            onclick: () => { recoveryDismissed = true; route(); },
          }, 'Dismiss'))))
    : null;

  view.replaceChildren(...[recoveryBanner, header, pathList].filter(Boolean));
}

// --- Direct Lesson Launcher (1 tap from Path -> instant Busuu cards, zero tabs!) ---

function nextLessonTarget(unit, stepKey) {
  const stepIdx = STEP_KEYS.indexOf(stepKey);
  if (stepIdx >= 0 && stepIdx < STEP_KEYS.length - 1) {
    const nextKey = STEP_KEYS[stepIdx + 1];
    const nextLesson = lessonsOf(unit).find((l) => l.key === nextKey);
    return {
      href: `#/unit/${unit.id}/${nextKey}`,
      label: `Next: ${nextLesson?.title ?? STEPS[nextKey]}`,
    };
  }
  const unitIdx = course.units.indexOf(unit);
  const nextU = course.units[unitIdx + 1];
  if (nextU) {
    return {
      href: `#/unit/${nextU.id}/learn`,
      label: `Next chapter: ${nextU.title}`,
    };
  }
  return null;
}

function showLessonComplete(unit, lesson, score) {
  setLessonMode(true);
  const pct = Math.round(score * 100);
  const next = nextLessonTarget(unit, lesson.key);

  const topbar = lessonTopbar({
    value: 1,
    max: 1,
    onExit: () => { setLessonMode(false); location.hash = '#/'; },
  });

  const primaryCta = next
    ? h('a', { class: 'lesson-cta good', href: next.href }, next.label, icon('arrowRight'))
    : h('a', { class: 'lesson-cta good', href: '#/' }, 'Back to path');

  const screen = h('div', { class: 'lesson-screen' },
    topbar,
    h('div', { class: 'lesson-body lesson-complete-body anim-in' },
      h('div', { class: 'lesson-complete-medal', 'aria-hidden': 'true' }, score >= PASS ? '🎉' : '💪'),
      h('span', { class: `badge ${score >= PASS ? 'green' : 'amber'}` },
        score >= PASS ? 'Lesson complete' : 'Good practice'),
      h('h2', { class: 'lesson-complete-title' }, `${pct}% right on the first try`),
      h('p', { class: 'lesson-complete-sub' }, `${unit.title} · ${lesson.title}`),
      h('p', { class: 'hint' }, score >= PASS
        ? 'Great work! Your new words come back in Review tomorrow, when recalling them helps most.'
        : 'Nice effort — another quick pass will lock these in.')),
    h('div', { class: 'lesson-dock' },
      primaryCta,
      h('div', { class: 'lesson-dock-sub' },
        h('button', { type: 'button', class: 'quiet sm-btn', onclick: () => route() }, icon('refresh'), 'Practice again'),
        h('a', { class: 'quiet sm-btn', href: '#/' }, 'Back to path'))));

  view.replaceChildren(screen);
  primaryCta.focus();
}

function unitView(id, step = null) {
  const unit = course.units.find((u) => u.id === id);
  if (!unit) { location.hash = '#/'; return; }
  const targetStep = step && step in STEPS ? step : nextStepOf(unit);
  const lesson = lessonsOf(unit).find((l) => l.key === targetStep) ?? lessonsOf(unit)[0];
  const { signal } = page;

  // Role-play chat launches directly with no extra click wall!
  if (lesson.isChat) {
    const idx = course.units.indexOf(unit);
    const next = course.units[idx + 1];
    const body = h('div', { class: 'step' });
    view.replaceChildren(
      h('p', { class: 'unit-crumb' },
        h('a', { href: '#/' }, '← Path'),
        h('span', {}, `${unit.title} · Talk with ${unit.chat.name}`)),
      body);
    conversation(body, {
      unit: unit.id,
      level: unit.level,
      ...unit.chat,
      targetTurns: CHAT_TURNS,
      vocab: [...unit.phrases, ...unit.words],
      nextHref: next ? `#/unit/${next.id}/learn` : '#/',
      nextLabel: next ? `Next chapter: ${next.title}` : 'Back to path',
    }, {
      signal,
      onturn: guard(async (turns) => {
        if (turns !== CHAT_TURNS) return;
        await saveStep(unit.id, 'chat', 1);
        toast('Chapter complete! Keep chatting, or click Finish for your summary.');
      }),
    });
    return;
  }

  // Card lesson launches IMMEDIATELY into the full-screen Busuu player!
  guard(async () => {
    const cards = lesson.build();
    const { sceneKey, emblem } = unitScene(unit);
    const score = await runQuestions(view, cards, {
      signal,
      grammar: unit.grammar,
      title: `${unit.title} · ${lesson.title}`,
      sceneKey: sceneKey * 5 + STEP_KEYS.indexOf(lesson.key),
      emblem: lesson.emblem || emblem,
      onBookmark: async (item, wasSaved) => {
        if (wasSaved) {
          toast('Already saved in your Words deck.');
          return true;
        }
        await api.addCards([{ it: item.it, en: item.en }], unit.id, 'course');
        await refresh();
        toast(`Saved "${item.it}" to your Words.`);
        return true;
      },
      onAnswer: (q, ok) => {
        if (q.cardId) api.review(q.cardId, ok ? 2 : 0).then(refresh).catch(() => {});
      },
      onExit: () => { location.hash = '#/'; },
    });
    if (score === null || signal.aborted) return;
    // Only now: words the learner hasn't been taught yet don't belong in Review.
    if (lesson.wordsToAdd.length) await api.addCards(lesson.wordsToAdd, unit.id, 'course', true);
    await saveStep(unit.id, lesson.key, score);
    if (!signal.aborted) {
      showLessonComplete(unit, lesson, score);
    }
  })();
}

function finished(body, unit, step, score, { title = null, nextAction = null, againAction = null } = {}) {
  const next = STEP_KEYS[STEP_KEYS.indexOf(step) + 1];
  const pct = Math.round(score * 100);
  body.replaceChildren(h('section', { class: 'panel complete-card anim-in' },
    h('span', { class: `badge ${score >= PASS ? 'green' : 'amber'}` }, title ?? (score >= PASS ? 'Step complete' : 'Good practice')),
    h('h2', {}, `${pct}% right on the first try`),
    h('p', {}, score >= PASS ? 'Solid work — locked in. Ready for the next bite?' : 'Another quick pass will make these stick effortlessly.'),
    h('div', { class: 'row' },
      nextAction
        ? h('button', { type: 'button', class: 'primary', onclick: nextAction.onclick }, nextAction.label, icon('arrowRight'))
        : (next ? h('a', { class: 'button primary', href: `#/unit/${unit.id}/${next}` }, `Next: ${STEPS[next]}`, icon('arrowRight')) : null),
      h('button', { type: 'button', onclick: againAction ?? (() => route()) }, againAction ? 'Practice again' : 'Do it again'))));
  body.querySelector('a, button')?.focus();
}

const pairs = (items, { withSlow = false, hideEnglish = false } = {}) => h('ul', { class: `pairs ${hideEnglish ? 'masked' : ''}` }, items.map((p) => {
  const meaning = h('span', { class: 'hint en-cell' }, p.en);
  return h('li', {},
    playButton(p.it),
    withSlow ? playButton(p.it, { slow: true }) : null,
    h('span', { lang: 'it' }, p.it),
    meaning);
}));

// --- Learn Step (Interactive grammar + self-test phrases + 2-question quick check) ---

function learnStep(body, unit) {
  const { signal } = page;
  let hideEnglish = false;
  const phrasesWrap = h('div', {});
  const toggleBtn = h('button', {
    type: 'button',
    class: 'quiet sm-btn',
    onclick: () => {
      hideEnglish = !hideEnglish;
      toggleBtn.replaceChildren(icon('eye'), hideEnglish ? 'Show English' : 'Hide English');
      drawPhrases();
    },
  }, icon('eye'), 'Hide English');

  const drawPhrases = () => {
    phrasesWrap.replaceChildren(pairs(unit.phrases, { withSlow: true, hideEnglish }));
  };
  drawPhrases();

  const startQuickCheck = guard(async () => {
    const pool = course.units.filter((u) => u.level === unit.level).flatMap((u) => u.phrases);
    const questions = [
      clozeChoiceQuestion(unit.drills[0], drillDistractors(unit)),
      choiceQuestion(unit.phrases[0], pool),
    ];
    const score = await runQuestions(body, questions, {
      signal,
      grammar: unit.grammar,
      title: 'Quick check · 2 prompts',
      ...unitScene(unit),
      onExit: () => route(),
    });
    if (score === null || signal.aborted) return;
    await saveStep(unit.id, 'learn', score);
    if (!signal.aborted) {
      finished(body, unit, 'learn', score, { title: 'Grammar check done' });
    }
  });

  body.append(
    h('section', { class: 'panel prose anim-in' },
      h('div', { class: 'grammar-head' },
        h('p', { class: 'kind' }, 'Grammar'),
        h('span', { class: 'hint' }, 'Tap any Italian example to hear it')),
      h('h2', {}, unit.grammar.title),
      grammarBlocks(unit.grammar.lines, { playable: true })),
    h('section', { class: 'panel anim-in' },
      h('div', { class: 'between' },
        h('div', {},
          h('p', { class: 'kind' }, 'Key phrases'),
          h('h2', {}, 'Listen and repeat')),
        toggleBtn),
      phrasesWrap),
    h('section', { class: 'panel callout-card anim-in' },
      h('div', { class: 'between' },
        h('div', {},
          h('p', { class: 'kind' }, 'Lock it in · ~30 sec'),
          h('h3', {}, 'Quick 2-question check'),
          h('p', { class: 'hint' }, 'Test the grammar rule right away before learning the vocabulary sets.')),
        h('div', { class: 'row' },
          h('button', { type: 'button', class: 'primary', onclick: startQuickCheck }, 'Quick check', icon('arrowRight')),
          h('button', {
            type: 'button', class: 'quiet',
            onclick: guard(async () => { await saveStep(unit.id, 'learn', 1); location.hash = `#/unit/${unit.id}/words`; }),
          }, 'Skip to Words')))));
}

// --- Words Step (Chunked into 4-5 word sets: Introduce -> Active Recall) ---

function wordsStep(body, unit) {
  const { signal } = page;
  const sets = wordSetsOf(unit);
  const allWords = sets.flatMap((s) => s.words);
  const levelPool = course.units.filter((u) => u.level === unit.level).flatMap((u) => u.words);
  let tab = 'sets';
  const stage = h('div', {});

  const runSetQuiz = guard(async (setIdx) => {
    const set = sets[setIdx];
    // Add just this set's words to SRS immediately so progress sticks even if user leaves.
    api.addCards(set.words, unit.id, set.core ? 'course' : 'ai').then(() => refresh()).catch(() => {});

    const picked = shuffle(set.words);
    // Scaffolded progression: Recognize (IT->EN & Listen) -> Recall (EN->IT choice) -> Type
    const recognize = picked.map((w, i) => (i % 2 === 1 ? listenQuestion(w, levelPool) : choiceQuestion(w, levelPool)));
    const recallChoice = shuffle(set.words).slice(0, Math.min(3, set.words.length)).map((w) => choiceItQuestion(w, levelPool));
    const writeQs = shuffle(set.words).slice(0, Math.min(3, set.words.length)).map((w) => ({ type: 'write', ...w }));

    // Interleave 1 review word from an earlier set in the same unit for spaced retrieval.
    const earlier = sets.slice(0, setIdx).flatMap((s) => s.words);
    const interleave = earlier.length ? [choiceItQuestion(shuffle(earlier)[0], levelPool)] : [];

    const questions = [...recognize, ...recallChoice, ...interleave, ...writeQs];
    const score = await runQuestions(stage, questions, {
      signal,
      grammar: unit.grammar,
      title: `${set.title} · ${set.words.length} words`,
      ...unitScene(unit),
      onExit: () => renderSets(),
    });
    if (score === null || signal.aborted) return;

    await saveRound(unit.id, 'words', set.key, score);
    const r = roundsOf(unit, 'words');
    const coreSets = sets.filter((s) => s.core);
    if (coreSets.every((s) => s.key in r)) {
      const avg = coreSets.reduce((sum, s) => sum + (r[s.key] ?? 0), 0) / coreSets.length;
      await saveStep(unit.id, 'words', avg);
    }
    if (signal.aborted) return;

    const nextIdx = sets.findIndex((s, i) => i > setIdx && !(s.key in roundsOf(unit, 'words')));
    const fallbackNext = sets.findIndex((s) => !(s.key in roundsOf(unit, 'words')));
    const targetNext = nextIdx >= 0 ? nextIdx : fallbackNext;

    finished(stage, unit, 'words', score, {
      title: `${set.title} complete`,
      nextAction: targetNext >= 0
        ? { label: `Next: ${sets[targetNext].title} (${sets[targetNext].words.length} words · ~2 min)`, onclick: () => runSetIntro(targetNext) }
        : null,
      againAction: () => runSetIntro(setIdx),
    });
  });

  const runSetIntro = (setIdx) => {
    const set = sets[setIdx];
    const { sceneKey, emblem } = unitScene(unit);
    let idx = 0;
    let cardAbort = new AbortController();
    const introAbort = new AbortController();
    const exitIntro = () => {
      cardAbort.abort();
      introAbort.abort();
      stopSpeaking();
      setLessonMode(false);
    };
    signal.addEventListener('abort', exitIntro, { once: true });
    setLessonMode(true);

    const drawCard = () => {
      cardAbort.abort();
      cardAbort = new AbortController();
      const w = set.words[idx];
      const isLast = idx === set.words.length - 1;
      const alreadySaved = state.cards.some((c) => c.it.toLowerCase() === w.it.toLowerCase());

      const topbar = lessonTopbar({
        value: idx + 1,
        max: set.words.length,
        signal: cardAbort.signal,
        menuItems: [
          { icon: 'book', label: `Grammar: ${unit.grammar.title}`, onclick: () => openGrammarSheet(unit.grammar) },
          { icon: 'arrowRight', label: 'Skip to quiz', onclick: () => { exitIntro(); runSetQuiz(setIdx); } },
        ],
        onExit: () => { exitIntro(); renderSets(); },
      });

      const heading = idx === 0 && setIdx === 0
        ? `Welcome to ${unit.title}! 🎉`
        : `${set.title} · Word ${idx + 1} of ${set.words.length}`;

      const card = mediaCard({
        text: w.it,
        sceneKey: sceneKey + idx,
        emblem,
        saved: alreadySaved,
        signal: cardAbort.signal,
        autoPlay: true,
        onBookmark: async (wasSaved) => {
          if (wasSaved) {
            toast('Already saved in your Words deck.');
            return true;
          }
          await api.addCards([w], unit.id, set.core ? 'course' : 'ai');
          await refresh();
          toast(`Saved "${w.it}" to your Words.`);
          return true;
        },
      });

      const nextAction = () => {
        if (isLast) {
          exitIntro();
          runSetQuiz(setIdx);
        } else {
          idx++;
          drawCard();
        }
      };

      const continueBtn = h('button', {
        type: 'button',
        class: 'lesson-cta',
        onclick: nextAction,
      }, isLast ? `Practice these ${set.words.length} words` : 'Continue');

      const backLink = idx > 0
        ? h('button', {
          type: 'button',
          class: 'quiet sm-btn',
          onclick: () => { idx--; drawCard(); },
        }, '← Previous word')
        : null;

      const screen = h('div', { class: 'lesson-screen' },
        topbar,
        h('div', { class: 'lesson-body anim-in' },
          h('h2', { class: 'lesson-heading' }, heading),
          card,
          h('div', { class: 'lesson-intro-copy' },
            h('p', { class: 'lesson-intro-it', lang: 'it' }, w.it),
            h('p', { class: 'lesson-intro-en' }, w.en))),
        h('div', { class: 'lesson-dock' },
          continueBtn,
          backLink ? h('div', { class: 'lesson-dock-sub' }, backLink) : null));

      stage.replaceChildren(screen);
      continueBtn.focus();

      window.addEventListener('keydown', (e) => {
        if (e.target.tagName === 'INPUT' || e.metaKey || e.ctrlKey || e.altKey) return;
        if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); nextAction(); }
        else if (e.key === 'ArrowLeft' && idx > 0) { e.preventDefault(); idx--; drawCard(); }
        else if (e.key.toLowerCase() === 'r') card.play();
      }, { signal: cardAbort.signal });
    };

    drawCard();
  };

  const renderSets = () => {
    const r = roundsOf(unit, 'words');
    const coreSets = sets.filter((s) => s.core);
    const doneCore = coreSets.filter((s) => s.key in r).length;
    const firstUndone = sets.findIndex((s) => !(s.key in r));

    const cards = sets.map((s, i) => {
      const score = r[s.key];
      const isDone = score !== undefined;
      const isNext = i === firstUndone || (firstUndone === -1 && i === 0);
      return h('article', { class: `bite-card ${isDone ? 'done' : ''} ${isNext ? 'recommended' : ''}` },
        h('div', { class: 'between' },
          h('span', { class: `badge ${isDone ? 'green' : isNext ? 'accent' : ''}` },
            isDone ? icon('check') : null,
            isDone ? `${Math.round(score * 100)}%` : isNext ? 'Up next' : `${s.words.length} words`),
          h('span', { class: 'hint bite-time' }, icon('clock'), `~${s.minutes} min`)),
        h('h3', {}, `${s.title} · ${s.words.length} words`),
        h('div', { class: 'word-chips' }, s.words.map((w) => h('span', { lang: 'it' }, w.it))),
        h('div', { class: 'row bite-actions' },
          h('button', {
            type: 'button',
            class: isNext && !isDone ? 'primary' : '',
            onclick: () => runSetIntro(i),
          }, isDone ? 'Practice again' : 'Learn set', icon('arrowRight')),
          h('button', {
            type: 'button', class: 'quiet sm-btn',
            onclick: () => runSetQuiz(i),
          }, 'Quiz only')));
    });

    stage.replaceChildren(
      h('div', { class: 'between q-meta' },
        h('p', { class: 'hint' }, `Learn 4–5 words at a time instead of all ${allWords.length} at once. Progress saves after every set.`),
        h('span', { class: 'badge green' }, `${doneCore} / ${coreSets.length} sets done`)),
      meter(doneCore, coreSets.length),
      h('div', { class: 'bite-grid' }, cards));
  };

  const renderList = () => {
    const more = h('div', {});
    const generate = h('button', {
      type: 'button',
      onclick: guard(async () => {
        generate.disabled = true;
        more.replaceChildren(h('p', { class: 'hint' }, 'Asking local AI for more words…'));
        try {
          const { words: fresh } = await api.moreWords(unit.id);
          if (!fresh.length) { more.replaceChildren(h('p', {}, 'No new words this time. Try again.')); return; }
          const picks = fresh.map(() => h('input', { type: 'checkbox', checked: true }));
          more.replaceChildren(
            h('section', { class: 'panel' },
              h('p', { class: 'hint' }, 'Suggested by your local AI. Untick anything you want to skip.'),
              h('ul', { class: 'pairs' }, fresh.map((w, i) => h('li', {}, playButton(w.it),
                h('label', { class: 'check', lang: 'it' }, picks[i], w.it), h('span', { class: 'hint' }, w.en)))),
              h('button', {
                type: 'button', class: 'primary',
                onclick: guard(async () => {
                  const chosen = fresh.filter((_, i) => picks[i].checked);
                  if (!chosen.length) return;
                  await api.addCards(chosen, unit.id, 'ai');
                  await refresh();
                  route();
                }),
              }, 'Add selected words')));
        } catch (error) {
          more.replaceChildren();
          throw error;
        } finally { generate.disabled = false; }
      }),
    }, icon('sparkle'), 'Suggest more words');

    stage.replaceChildren(
      h('section', { class: 'panel' },
        pairs(allWords, { withSlow: true }),
        h('div', { class: 'row' }, generate)),
      more);
  };

  const tabSets = h('button', { type: 'button', 'aria-pressed': 'true', onclick: () => setTab('sets') }, icon('layers'), `Bite-sized sets (${sets.length})`);
  const tabList = h('button', { type: 'button', 'aria-pressed': 'false', onclick: () => setTab('list') }, `All words (${allWords.length})`);

  const setTab = (nextTab) => {
    tab = nextTab;
    tabSets.setAttribute('aria-pressed', String(tab === 'sets'));
    tabList.setAttribute('aria-pressed', String(tab === 'list'));
    if (tab === 'sets') renderSets();
    else renderList();
  };

  body.append(h('div', { class: 'pills' }, tabSets, tabList), stage);
  renderSets();
}

// --- Practise / Drills Step (4 focused ~1-2 min micro-rounds) ---

function drillsStep(body, unit) {
  const { signal } = page;
  const rounds = drillRoundsOf(unit);

  const runDrillRound = guard(async (idx) => {
    const item = rounds[idx];
    const score = await runQuestions(body, shuffle(item.build()), {
      signal,
      grammar: unit.grammar,
      title: item.title,
      ...unitScene(unit),
      onExit: () => drawPicker(),
    });
    if (score === null || signal.aborted) return;

    await saveRound(unit.id, 'drills', item.key, score);
    const r = roundsOf(unit, 'drills');
    if (rounds.every((x) => x.key in r)) {
      const avg = rounds.reduce((sum, x) => sum + (r[x.key] ?? 0), 0) / rounds.length;
      await saveStep(unit.id, 'drills', avg);
    }
    if (signal.aborted) return;

    const nextIdx = rounds.findIndex((x, i) => i > idx && !(x.key in roundsOf(unit, 'drills')));
    const fallbackIdx = rounds.findIndex((x) => !(x.key in roundsOf(unit, 'drills')));
    const targetNext = nextIdx >= 0 ? nextIdx : fallbackIdx;

    finished(body, unit, 'drills', score, {
      title: `${item.title} complete`,
      nextAction: targetNext >= 0
        ? { label: `Next: ${rounds[targetNext].title} (~${rounds[targetNext].minutes} min)`, onclick: () => runDrillRound(targetNext) }
        : null,
      againAction: () => runDrillRound(idx),
    });
  });

  const runQuickMix = guard(async () => {
    const pool = drillDistractors(unit);
    const questions = shuffle([
      ...shuffle(unit.drills).slice(0, 2).map((d) => clozeChoiceQuestion(d, pool)),
      ...shuffle(unit.phrases).slice(0, 2).map((p) => ({ type: 'order', ...p })),
      ...shuffle(unit.phrases).slice(2, 4).map((p) => ({ type: 'dictation', ...p })),
    ]);
    const score = await runQuestions(body, questions, {
      signal,
      grammar: unit.grammar,
      title: 'Quick mixed round · 6 prompts',
      ...unitScene(unit),
      onExit: () => drawPicker(),
    });
    if (score === null || signal.aborted) return;
    finished(body, unit, 'drills', score, {
      title: 'Mixed round complete',
      nextAction: { label: 'Back to practice rounds', onclick: () => drawPicker() },
      againAction: () => runQuickMix(),
    });
  });

  const drawPicker = () => {
    const r = roundsOf(unit, 'drills');
    const doneCount = rounds.filter((x) => x.key in r).length;
    const firstUndone = rounds.findIndex((x) => !(x.key in r));

    const cards = rounds.map((item, i) => {
      const score = r[item.key];
      const isDone = score !== undefined;
      const isNext = i === firstUndone || (firstUndone === -1 && i === 0);
      return h('article', { class: `bite-card ${isDone ? 'done' : ''} ${isNext ? 'recommended' : ''}` },
        h('div', { class: 'between' },
          h('span', { class: `badge ${isDone ? 'green' : isNext ? 'accent' : ''}` },
            isDone ? icon('check') : null,
            isDone ? `${Math.round(score * 100)}%` : isNext ? 'Up next' : '3 prompts'),
          h('span', { class: 'hint bite-time' }, icon('clock'), `~${item.minutes} min`)),
        h('h3', {}, item.title),
        h('p', { class: 'hint' }, item.desc),
        h('div', { class: 'row bite-actions' },
          h('button', {
            type: 'button',
            class: isNext && !isDone ? 'primary' : '',
            onclick: () => runDrillRound(i),
          }, isDone ? 'Practice again' : 'Start round', icon('arrowRight'))));
    });

    body.replaceChildren(
      h('div', { class: 'between q-meta' },
        h('p', { class: 'hint' }, 'Short, focused rounds so you can practice one skill at a time. Each round saves right away.'),
        h('span', { class: 'badge green' }, `${doneCount} / ${rounds.length} rounds done`)),
      meter(doneCount, rounds.length),
      h('div', { class: 'bite-grid' }, cards),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'quiet', onclick: runQuickMix }, icon('sparkle'), 'Quick mixed refresher (6 prompts)')));
  };

  drawPicker();
}

// --- Speak Step (Full-screen Busuu-style speaking lesson, saves after every phrase) ---

function speakStep(body, unit) {
  const { signal } = page;
  const { sceneKey, emblem } = unitScene(unit);
  const saved = roundsOf(unit, 'speak');
  const best = unit.phrases.map((_, i) => (`p-${i}` in saved ? saved[`p-${i}`] : null));
  const outcomes = unit.phrases.map(() => null);
  const firstTodo = best.findIndex((b) => b === null);
  let active = firstTodo >= 0 ? firstTodo : 0;
  let retrying = false;
  let stepAbort = new AbortController();

  const exitSpeak = () => {
    stepAbort.abort();
    stopSpeaking();
    setLessonMode(false);
  };
  signal.addEventListener('abort', exitSpeak, { once: true });
  setLessonMode(true);

  const draw = () => {
    stepAbort.abort();
    stepAbort = new AbortController();
    stopSpeaking();

    const phrase = unit.phrases[active];
    const doneCount = best.filter((b) => b !== null).length;
    const allDone = doneCount === unit.phrases.length;
    const avg = allDone ? best.reduce((a, b) => a + b, 0) / best.length : 0;
    const outcome = retrying ? null : outcomes[active];
    const alreadySavedCard = state.cards.some((c) => c.it.toLowerCase() === phrase.it.toLowerCase());

    const topbar = lessonTopbar({
      value: Math.max(doneCount, active),
      max: unit.phrases.length,
      signal: stepAbort.signal,
      menuItems: [
        { icon: 'book', label: `Grammar: ${unit.grammar.title}`, onclick: () => openGrammarSheet(unit.grammar) },
        active > 0 ? { icon: 'refresh', label: 'Previous phrase', onclick: () => { active--; retrying = false; draw(); } } : null,
        active < unit.phrases.length - 1 ? { icon: 'arrowRight', label: 'Skip to next phrase', onclick: () => { active++; retrying = false; draw(); } } : null,
      ],
      onExit: () => { exitSpeak(); location.hash = `#/unit/${unit.id}/drills`; },
    });

    const dots = h('div', { class: 'lesson-dots', role: 'tablist', 'aria-label': 'Phrases' },
      unit.phrases.map((_, i) => h('button', {
        type: 'button',
        class: [i === active ? 'active' : '', best[i] !== null ? 'done' : ''].join(' ').trim() || null,
        'aria-label': `Phrase ${i + 1}${best[i] !== null ? ' (saved)' : ''}`,
        onclick: () => { active = i; retrying = false; draw(); },
      }, best[i] !== null ? icon('check') : String(i + 1))));

    const card = mediaCard({
      text: phrase.it,
      sceneKey: sceneKey + active,
      emblem,
      compact: true,
      saved: alreadySavedCard,
      signal: stepAbort.signal,
      autoPlay: !outcome,
      onBookmark: async (wasSaved) => {
        if (wasSaved) {
          toast('Already saved in your Words deck.');
          return true;
        }
        await api.addCards([phrase], unit.id, 'course');
        await refresh();
        toast('Saved phrase to your Words.');
        return true;
      },
    });

    // Phrase area: shows target phrase before speaking, and transforms in-place into color-coded word feedback!
    const phraseBlock = outcome
      ? h('div', { class: 'lesson-speak-phrase' },
        speechResult(outcome),
        h('p', { class: 'lesson-translation' }, phrase.en))
      : h('div', { class: 'lesson-speak-phrase' },
        h('p', { class: 'lesson-phrase', lang: 'it' }, phrase.it),
        h('p', { class: 'lesson-translation' }, phrase.en),
        best[active] !== null
          ? h('p', { class: 'lesson-saved-note' }, `Saved best: ${Math.round(best[active] * 100)}% — speak again to beat it`)
          : null);

    let dockContent;
    if (outcome) {
      const ok = outcome.score >= PASS;
      const pct = Math.round(outcome.score * 100);
      const extra = outcome.extra.length ? ` Extra words: ${outcome.extra.join(' ')}.` : '';
      const isLast = active === unit.phrases.length - 1;

      const continueBtn = allDone && isLast
        ? h('a', {
          class: `lesson-cta ${ok ? 'good' : ''}`.trim(),
          href: `#/unit/${unit.id}/chat`,
          onclick: () => exitSpeak(),
        }, `Continue to Talk (${Math.round(avg * 100)}%)`)
        : h('button', {
          type: 'button',
          class: `lesson-cta ${ok ? 'good' : 'bad'}`,
          onclick: () => {
            if (!isLast) { active++; retrying = false; draw(); }
            else {
              const nextUndone = best.findIndex((b) => b === null);
              if (nextUndone >= 0) { active = nextUndone; retrying = false; draw(); }
              else { exitSpeak(); location.hash = `#/unit/${unit.id}/chat`; }
            }
          },
        }, isLast && !allDone ? 'Next unfinished phrase' : 'Continue');

      const retryBtn = h('button', {
        type: 'button',
        class: 'lesson-cta-secondary',
        onclick: () => { retrying = true; draw(); },
      }, icon('refresh'), 'Try again');

      dockContent = h('div', { class: `lesson-feedback anim-in ${ok ? 'good' : 'bad'}`, role: 'status' },
        h('div', { class: 'lesson-feedback-head' },
          h('span', { class: 'lesson-feedback-ic' }, icon(ok ? 'check' : 'mic')),
          h('strong', {}, ok ? `Great pronunciation · ${pct}%` : `${pct}% understood — almost there`)),
        extra ? h('p', { class: 'lesson-feedback-note' }, extra) : null,
        h('div', { class: 'lesson-feedback-actions' }, retryBtn, continueBtn));
    } else {
      const mic = lessonMicButton({
        label: best[active] !== null ? 'Tap to try again' : 'Tap to speak',
        onresult: guard(async (heard) => {
          const result = compareSpeech(phrase.it, heard.text, heard.words);
          outcomes[active] = result;
          retrying = false;
          best[active] = Math.max(best[active] ?? 0, result.score);
          await saveRound(unit.id, 'speak', `p-${active}`, best[active]);
          if (best.every((b) => b !== null)) {
            const score = best.reduce((a, b) => a + b, 0) / best.length;
            await saveStep(unit.id, 'speak', score);
          }
          draw();
        }),
      });

      const subRow = h('div', { class: 'lesson-dock-sub' },
        active > 0
          ? h('button', { type: 'button', class: 'quiet sm-btn', onclick: () => { active--; retrying = false; draw(); } }, '← Previous')
          : null,
        allDone
          ? h('a', { class: 'quiet sm-btn', href: `#/unit/${unit.id}/chat`, onclick: () => exitSpeak() }, 'Next: Talk →')
          : (active < unit.phrases.length - 1
            ? h('button', { type: 'button', class: 'quiet sm-btn', onclick: () => { active++; retrying = false; draw(); } }, 'Skip for now →')
            : null));

      dockContent = h('div', { class: 'lesson-speak-dock' }, mic, subRow);
    }

    const screen = h('div', { class: 'lesson-screen' },
      topbar,
      dots,
      h('div', { class: 'lesson-body anim-in' },
        h('h2', { class: 'lesson-heading' }, 'Say this out loud.'),
        card,
        phraseBlock),
      h('div', { class: 'lesson-dock' }, dockContent));

    body.replaceChildren(screen);

    window.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key.toLowerCase() === 'r') card.play();
    }, { signal: stepAbort.signal });
  };
  draw();
}

function chatStep(body, unit) {
  const { signal } = page;
  const idx = course.units.findIndex((u) => u.id === unit.id);
  const next = course.units[idx + 1];
  body.append(h('section', { class: 'panel anim-in' },
    h('span', { class: 'badge green' }, `${LEVELS[unit.level][0]} Role-play`),
    h('h2', { lang: 'it' }, unit.chat.name),
    h('p', {}, unit.chat.goal),
    h('p', { class: 'hint' }, `Answer at least ${CHAT_TURNS} times to finish this unit. Tap any word in a reply to look it up, or click "Help me reply" if you get stuck.`),
    h('button', {
      type: 'button', class: 'primary',
      onclick: () => conversation(body, {
        unit: unit.id,
        level: unit.level,
        ...unit.chat,
        targetTurns: CHAT_TURNS,
        vocab: [...unit.phrases, ...unit.words],
        nextHref: next ? `#/unit/${next.id}/learn` : null,
        nextLabel: next ? `Next unit: ${next.title}` : null,
      }, {
        signal,
        onturn: guard(async (turns) => {
          if (turns !== CHAT_TURNS) return;
          await saveStep(unit.id, 'chat', 1);
          toast('Unit complete! Keep chatting, or click Finish for your summary.');
        }),
      }),
    }, 'Start role-play', icon('arrowRight'))));
}

// --- Free talk ---

function talkView() {
  const { signal } = page;
  const level = h('select', { id: 'level' }, Object.entries(LEVELS).map(([k, [name, about]]) =>
    h('option', { value: k, selected: k === state.settings.level }, `${name} — ${about}`)));
  const topic = h('input', { id: 'topic', type: 'text', maxlength: 300, placeholder: 'Weekend plans, cooking pasta, travel…' });
  const ideas = ['Ordering dinner in Rome', 'My weekend plans', 'Italian movies and music', 'Planning a train trip'];
  const chips = h('div', { class: 'row' }, ideas.map((idea) => h('button', {
    type: 'button', class: 'quiet sm-btn',
    onclick: () => { topic.value = idea; topic.focus(); },
  }, idea)));

  view.replaceChildren(h('h1', {}, 'Free Talk'), h('form', {
    class: 'panel fields anim-in',
    onsubmit: guard(async (event) => {
      event.preventDefault();
      const setup = {
        unit: null,
        level: level.value,
        topic: topic.value.trim(),
        name: 'Giulia',
        goal: topic.value.trim() ? `Topic: ${topic.value.trim()}` : 'Free conversation with Giulia from Bologna',
      };
      const box = h('div', { class: 'step' });
      view.replaceChildren(h('h1', {}, 'Free Talk'), box);
      conversation(box, setup, { signal });
      state.settings = await api.settings({ level: setup.level });
    }),
  },
  h('p', {}, 'Practice real spoken Italian with Giulia from Bologna. She adapts to your level, corrects your mistakes, and can suggest replies whenever you get stuck.'),
  h('label', { for: 'level' }, 'Your level'), level,
  h('label', { for: 'topic' }, 'Topic (optional)'), topic,
  chips,
  h('button', { type: 'submit', class: 'primary' }, 'Start talking', icon('arrowRight'))));
}

// --- Review (Spaced Repetition with bite-sized session lengths) ---

function reviewView() {
  const { signal } = page;
  const due = dueCards();
  let mode = localStorage.getItem('binario-review-mode') || 'smart';
  let batchSize = Number(localStorage.getItem('binario-review-size') || '10');

  const startSession = (cards, limit) => {
    const queue = pickReviews(cards, limit);
    const total = queue.length;
    let seen = 0;
    let remembered = 0;
    const attempted = new Set();
    let cardAbort = new AbortController();
    signal.addEventListener('abort', () => cardAbort.abort(), { once: true });

    const show = () => {
      cardAbort.abort();
      cardAbort = new AbortController();
      if (signal.aborted) return;
      const card = queue.shift();
      if (!card) {
        const left = dueCards().length;
        const pct = total ? Math.round((remembered / total) * 100) : 100;
        view.replaceChildren(h('section', { class: 'panel complete-card anim-in' },
          h('span', { class: 'badge green' }, `Session complete · ${pct}% recalled`),
          h('h1', {}, 'Review done!'),
          h('p', {}, left ? `${left} more ${left === 1 ? 'word is' : 'words are'} still due today whenever you're ready for another quick round.`
            : 'All caught up! Your words will come back right before you forget them.'),
          h('div', { class: 'row' },
            left ? h('button', { type: 'button', class: 'primary', onclick: () => route() }, 'Do another quick round') : null,
            h('a', { class: left ? 'button' : 'button primary', href: '#/' }, 'Back to the path'))));
        return;
      }

      const style = mode === 'smart' ? reviewStyle(card) : mode;
      let revealed = false;
      const answer = h('div', { class: 'answer', role: 'status' });
      const gradeCard = (grade, buttons) => guard(async () => {
        buttons.forEach((b) => { b.disabled = true; });
        await api.review(card.id, grade);
        await refresh();
        if (!attempted.has(card.id)) {
          attempted.add(card.id);
          if (grade > 0) remembered++;
        }
        if (grade === 0) queue.push(card); else seen++;
        show();
      });

      const reveal = (suggested, extra) => {
        if (revealed) return;
        revealed = true;
        ask.remove();
        speak(card.it).catch(() => {});
        const defs = [['Forgot', 0], ['Hard', 1], ['Good', 2], ['Easy', 3]];
        const buttons = defs.map(([name, grade], idx) => h('button', {
          type: 'button',
          class: `grade-btn ${grade === suggested ? 'primary' : ''}`,
          onclick: () => gradeCard(grade, buttons)(),
        }, h('span', {}, name), h('small', {}, `${previewInterval(card, grade)} · ${idx + 1}`)));

        answer.replaceChildren(
          h('div', { class: 'row' },
            h('p', { class: 'phrase', lang: 'it' }, card.it),
            playButton(card.it),
            playButton(card.it, { slow: true })),
          h('p', { class: 'lead' }, card.en),
          extra ?? '',
          h('p', { class: 'hint' }, 'How well did you know it?'),
          h('div', { class: 'grade-grid' }, buttons));

        window.addEventListener('keydown', (e) => {
          if (e.metaKey || e.ctrlKey || e.altKey) return;
          if (['1', '2', '3', '4'].includes(e.key)) { e.preventDefault(); gradeCard(Number(e.key) - 1, buttons)(); }
          else if (e.key.toLowerCase() === 'r') speak(card.it).catch(() => {});
        }, { signal: cardAbort.signal });

        (buttons[suggested] ?? buttons[2]).focus();
      };

      const ask = h('div', {});
      if (style === 'type') {
        const input = h('input', { type: 'text', lang: 'it', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: 'Type in Italian…', 'aria-label': 'Your answer' });
        ask.append(
          h('form', {
            onsubmit: (event) => {
              event.preventDefault();
              if (!input.value.trim()) return;
              const result = checkTyped(card.it, input.value);
              reveal(result.ok ? 2 : 0, h('p', { class: 'hint' }, result.ok ? '✓ Correct. ' : `You wrote: ${input.value}. `, result.note));
            },
          }, input, h('button', { type: 'submit', class: 'primary' }, 'Check')),
          h('div', { class: 'row' },
            micButton({
              label: 'Say it',
              onresult: (heard) => {
                const result = compareSpeech(card.it, heard.text, heard.words);
                const ok = result.score >= 0.7 || checkTyped(card.it, heard.text).ok;
                reveal(ok ? 2 : 0, h('p', { class: 'hint' }, `Heard: ${heard.text}`));
              },
            }),
            h('button', { type: 'button', class: 'quiet sm-btn', onclick: () => reveal(0) }, 'Show answer')));
        setTimeout(() => input.focus(), 0);
      } else {
        if (style === 'flip-it') speak(card.it).catch(() => {});
        const flipBtn = h('button', { type: 'button', class: 'primary', onclick: () => reveal(2) }, 'Show answer', h('kbd', {}, 'Space'));
        ask.append(
          h('div', { class: 'row' },
            style === 'flip-it' ? playButton(card.it) : null,
            style === 'flip-it' ? playButton(card.it, { slow: true }) : null,
            flipBtn));
        window.addEventListener('keydown', (e) => {
          if (revealed) return;
          if (e.code === 'Space' || e.key === 'Enter') { e.preventDefault(); reveal(2); }
          else if (e.key.toLowerCase() === 'r' && style === 'flip-it') speak(card.it).catch(() => {});
        }, { signal: cardAbort.signal });
      }

      const frontPrompt = style === 'flip-it' ? card.it : card.en;
      const frontLang = style === 'flip-it' ? 'it' : state.settings.lang;
      const frontKind = style === 'flip-it' ? 'What does this mean?' : 'Say or recall in Italian';

      view.replaceChildren(
        h('div', { class: 'between q-meta' },
          h('span', { class: 'hint' }, `Reviewed ${seen} of ${total}`),
          h('button', { type: 'button', class: 'quiet sm-btn', onclick: () => route() }, icon('close'), 'Exit')),
        meter(seen, total),
        h('section', { class: 'q-card anim-in' },
          h('p', { class: 'kind' }, frontKind),
          h('h1', { class: 'prompt', lang: frontLang }, frontPrompt),
          ask,
          answer));
    };
    show();
  };

  if (!state.cards.length) {
    view.replaceChildren(h('section', { class: 'panel anim-in' },
      h('h1', {}, 'No words to review yet'),
      h('p', {}, 'Start a unit and complete your first 5-word set — those words will automatically appear here right before you forget them.'),
      h('a', { class: 'button primary', href: '#/' }, 'Go to your path', icon('arrowRight'))));
    return;
  }

  const to = state.settings.lang.toUpperCase();
  const modes = [
    ['smart', 'Smart (recommended)'],
    ['flip-it', `Flashcards (IT → ${to})`],
    ['flip-en', `Flashcards (${to} → IT)`],
    ['type', `Type & Speak (${to} → IT)`],
  ];
  const sizes = [
    [5, 'Quick (5)'],
    [10, 'Standard (10)'],
    [20, 'Deep (20)'],
  ];
  const modePicker = h('div', { class: 'pills' });
  const sizePicker = h('div', { class: 'pills' });
  const startBtn = h('button', { type: 'button', class: 'primary' });

  const pool = due.length ? due : state.cards;
  const syncButton = () => {
    const count = Math.min(pool.length, batchSize);
    startBtn.replaceChildren(
      due.length ? `Start review (${count} ${count === 1 ? 'card' : 'cards'})` : `Practice ahead (${count} cards)`,
      icon('arrowRight'),
    );
    startBtn.onclick = () => startSession(pool, count);
  };

  const drawPickers = () => {
    modePicker.replaceChildren(...modes.map(([id, label]) => h('button', {
      type: 'button',
      'aria-pressed': String(mode === id),
      onclick: () => { mode = id; localStorage.setItem('binario-review-mode', id); drawPickers(); },
    }, label)));
    sizePicker.replaceChildren(...sizes.map(([n, label]) => h('button', {
      type: 'button',
      'aria-pressed': String(batchSize === n),
      onclick: () => { batchSize = n; localStorage.setItem('binario-review-size', String(n)); drawPickers(); syncButton(); },
    }, label)));
  };
  drawPickers();
  syncButton();

  view.replaceChildren(
    h('h1', {}, 'Review'),
    h('section', { class: 'panel anim-in' },
      h('span', { class: `badge ${due.length ? 'accent' : 'green'}` }, due.length ? `${due.length} due today` : 'All caught up'),
      h('h2', {}, due.length ? 'Ready for a quick review?' : 'Nothing due right now'),
      h('p', { class: 'kind' }, 'Practice style'),
      modePicker,
      h('p', { class: 'hint' }, 'Smart asks for the meaning of new words, and makes you produce the Italian once you have recalled them.'),
      h('p', { class: 'kind' }, 'Session length'),
      sizePicker,
      h('div', { class: 'row' },
        startBtn,
        h('a', { class: 'button', href: '#/words' }, 'Browse all words'))));
}

// --- Words ---

function wordsView() {
  const dutch = state.settings.lang === 'nl';
  const language = dutch ? 'Dutch' : 'English';
  let filter = 'all';
  const search = h('input', { type: 'search', placeholder: `Search Italian or ${language}…`, 'aria-label': 'Search your words' });
  const list = h('ul', { class: 'pairs' });
  const it = h('input', { id: 'it', type: 'text', lang: 'it', required: true, maxlength: 200, autocomplete: 'off', placeholder: 'e.g. la finestra' });
  const en = h('input', { id: 'en', type: 'text', required: true, maxlength: 200, autocomplete: 'off', placeholder: dutch ? 'e.g. raam' : 'e.g. window' });
  const pills = h('div', { class: 'pills' });

  const masteryOf = (c) => {
    if (c.interval >= 14) return ['Mastered', 'green'];
    if (c.reps > 0) return ['Learning', 'amber'];
    return ['New', ''];
  };

  const drawPills = () => {
    const dueCount = dueCards().length;
    const items = [
      ['all', `All (${state.cards.length})`],
      ['due', `Due (${dueCount})`],
      ['learning', 'Learning'],
      ['mastered', 'Mastered'],
    ];
    pills.replaceChildren(...items.map(([id, label]) => h('button', {
      type: 'button',
      'aria-pressed': String(filter === id),
      onclick: () => { filter = id; drawPills(); draw(); },
    }, label)));
  };

  const draw = () => {
    const term = search.value.toLowerCase();
    const cards = state.cards.filter((c) => {
      if (filter === 'due' && c.due > today()) return false;
      if (filter === 'learning' && (c.reps === 0 || c.interval >= 14)) return false;
      if (filter === 'mastered' && c.interval < 14) return false;
      return `${c.it} ${c.en}`.toLowerCase().includes(term);
    }).sort((a, b) => a.it.localeCompare(b.it, 'it'));

    list.replaceChildren(...cards.map((c) => {
      const [mLabel, mTone] = masteryOf(c);
      const dueText = c.due <= today() ? 'due now' : `in ${daysUntil(c.due)}d`;
      const li = h('li', {});
      const renderRow = () => {
        li.replaceChildren(
          playButton(c.it),
          h('span', { lang: 'it' }, c.it),
          h('span', { class: 'hint' }, c.en),
          h('span', { class: `badge ${mTone}` }, `${mLabel} · ${dueText}`),
          h('button', {
            type: 'button', class: 'quiet sm-btn', 'aria-label': `Edit ${c.it}`,
            onclick: () => renderEdit(),
          }, icon('edit')),
          h('button', {
            type: 'button', class: 'danger-quiet sm-btn', 'aria-label': `Remove ${c.it}`,
            onclick: guard(async () => { await api.deleteCard(c.id); await refresh(); drawPills(); draw(); }),
          }, icon('trash')));
      };
      const renderEdit = () => {
        const editIt = h('input', { type: 'text', value: c.it, lang: 'it', required: true });
        const editEn = h('input', { type: 'text', value: c.en, required: true });
        li.replaceChildren(h('form', {
          class: 'row',
          onsubmit: guard(async (e) => {
            e.preventDefault();
            await api.updateCard(c.id, editIt.value.trim(), editEn.value.trim());
            await refresh();
            draw();
          }),
        }, editIt, editEn, h('button', { type: 'submit', class: 'primary sm-btn' }, 'Save'),
        h('button', { type: 'button', class: 'quiet sm-btn', onclick: renderRow }, 'Cancel')));
        editIt.focus();
      };
      renderRow();
      return li;
    }));

    if (!cards.length) {
      list.append(h('li', {}, h('p', { class: 'hint' },
        state.cards.length ? 'No words match this filter.' : 'No words yet. Start a unit or add your own above.')));
    }
  };

  search.oninput = draw;
  drawPills();
  view.replaceChildren(
    h('h1', {}, 'Words'),
    h('p', { class: 'lead' }, `${state.cards.length} words in your personal deck`),
    h('details', { class: 'panel' },
      h('summary', {}, 'Add your own word', h('span', { class: 'hint' }, '+ New')),
      h('form', {
        class: 'fields',
        onsubmit: guard(async (event) => {
          event.preventDefault();
          const { added } = await api.addCards([{ it: it.value.trim(), en: en.value.trim() }], null, 'own');
          if (!added) { toast('That word is already in your collection.'); return; }
          event.target.reset();
          await refresh();
          drawPills();
          draw();
          it.focus();
        }),
      }, h('label', { for: 'it' }, 'Italian'), it, h('label', { for: 'en' }, language), en, h('button', { type: 'submit', class: 'primary' }, 'Add word'))),
    h('section', { class: 'panel' },
      h('div', { class: 'between' }, pills),
      search,
      list));
  draw();
}

// --- Level test ---

function examView(level) {
  if (!(level in LEVELS)) { location.hash = '#/'; return; }
  const { signal } = page;
  const [name] = LEVELS[level];
  const body = h('div', { class: 'step' });
  view.replaceChildren(h('p', { class: 'kind' }, h('a', { href: '#/' }, 'Path'), ` / ${name}`), h('h1', {}, `${name} Skip Test`), body);
  body.append(h('section', { class: 'panel anim-in' },
    h('p', {}, `20 questions drawn from all ten ${name} units: grammar, vocabulary, listening, and speaking. Score 80% or higher to skip ahead to the next level.`),
    h('p', { class: 'hint' }, 'Checks the material in Binario — not an official CEFR exam.'),
    h('button', {
      type: 'button', class: 'primary',
      onclick: guard(async () => {
        const units = unitsOf(level);
        const words = units.flatMap((u) => u.words);
        const phrases = shuffle(units.flatMap((u) => u.phrases));
        const mix = shuffle(words);
        const questions = shuffle([
          ...shuffle(units.flatMap((u) => u.drills)).slice(0, 7).map((d) => ({ type: 'cloze', ...d })),
          ...mix.slice(0, 3).map((w) => choiceQuestion(w, words)),
          ...mix.slice(3, 6).map((w) => ({ type: 'write', ...w })),
          ...phrases.slice(0, 3).map((p) => ({ type: 'dictation', ...p })),
          ...phrases.slice(3, 7).map((p) => ({ type: 'speak', ...p })),
        ]);
        const score = await runQuestions(body, questions, { retry: false, signal, title: `${name} Skip Test`, onExit: () => route() });
        if (score === null || signal.aborted) return;
        await saveStep(`exam-${level}`, 'exam', score);
        if (signal.aborted) return;
        const ok = score >= PASS;
        body.replaceChildren(h('section', { class: 'panel complete-card anim-in' },
          h('span', { class: `badge ${ok ? 'green' : 'amber'}` }, ok ? 'Passed' : 'Not yet'),
          h('h2', {}, `${Math.round(score * 100)}%: ${ok ? `${name} passed!` : 'keep practicing'}`),
          h('p', {}, ok ? 'Your path now continues at the next level.' : 'Work through a few more units and try again. Questions change every time.'),
          h('a', { class: 'button primary', href: '#/' }, 'Back to the path')));
      }),
    }, 'Start the test', icon('arrowRight'))));
}

// --- Settings ---

function settingsView() {
  const { settings } = state;
  const save = (key, parse = String) => guard(async (event) => {
    state.settings = await api.settings({ [key]: parse(event.target.value) });
    updateStatus();
  });
  const speedBadge = h('span', { class: 'badge green' }, `${Number(settings.speed).toFixed(2)}×`);
  const speedInput = h('input', {
    id: 'speed', type: 'range', min: 0.6, max: 1.2, step: 0.05, value: settings.speed,
    oninput: (e) => { speedBadge.textContent = `${Number(e.target.value).toFixed(2)}×`; },
    onchange: save('speed', Number),
  });
  const model = h('select', { id: 'model', onchange: save('model') }, h('option', { value: settings.model }, settings.model));
  const info = h('p', { class: 'hint' }, 'Checking local models…');

  const currentTheme = localStorage.getItem('binario-theme') || 'system';
  const themePills = h('div', { class: 'pills' });
  const drawThemePills = (active) => {
    themePills.replaceChildren(...[['system', 'System'], ['light', 'Light'], ['dark', 'Dark']].map(([id, label]) => h('button', {
      type: 'button',
      'aria-pressed': String(active === id),
      onclick: () => { applyTheme(id); drawThemePills(id); },
    }, label)));
  };
  drawThemePills(currentTheme);

  let restoreMode = 'merge';
  const modePills = h('div', { class: 'pills' });
  const drawRestorePills = () => {
    modePills.replaceChildren(...[
      ['merge', 'Merge (keep best)'],
      ['replace', 'Replace everything'],
    ].map(([id, label]) => h('button', {
      type: 'button',
      'aria-pressed': String(restoreMode === id),
      onclick: () => { restoreMode = id; drawRestorePills(); },
    }, label)));
  };
  drawRestorePills();

  const applyRestore = guard(async (rawText) => {
    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      toast('That is not valid JSON. Pick a Binario .json backup file.');
      return;
    }
    const { restored } = await api.restoreBackup(parsed, restoreMode);
    await refresh();
    toast(`Restored ${restored.cards} words and ${restored.progress} completed steps!`);
    route();
  });

  const fileInput = h('input', {
    type: 'file',
    accept: 'application/json,.json',
    hidden: true,
    onchange: async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      await applyRestore(await file.text());
    },
  });

  const pasteArea = h('textarea', {
    rows: 4,
    placeholder: 'Paste a Binario backup JSON here…',
    'aria-label': 'Backup JSON',
  });

  const localBackup = readLocalBackup();
  const lastExport = localStorage.getItem(exportStorageKey());
  const totalSteps = Object.values(state.progress).reduce((n, u) => n + Object.keys(u).length, 0);

  const curPw = h('input', { id: 'cur-pw', type: 'password', autocomplete: 'current-password', required: true });
  const newPw = h('input', { id: 'new-pw', type: 'password', autocomplete: 'new-password', minlength: 6, required: true });
  const displayName = currentUser?.display_name || currentUser?.username || 'Learner';
  const accountPanel = h('section', { class: 'panel fields' },
    h('h2', {}, 'Account'),
    h('div', { class: 'account-summary' },
      h('div', { class: 'account-identity' },
        h('span', { class: 'user-avatar', 'aria-hidden': 'true' }, displayName.trim().charAt(0).toUpperCase() || '?'),
        h('div', {},
          h('strong', {}, displayName),
          h('small', {}, `@${currentUser?.username ?? ''}`))),
      h('button', {
        type: 'button',
        class: 'quiet sm-btn',
        onclick: guard(async () => { await signOut(); }),
      }, 'Sign out')),
    h('details', { class: 'backup-details' },
      h('summary', {}, 'Change password'),
      h('form', {
        class: 'fields',
        onsubmit: guard(async (e) => {
          e.preventDefault();
          await api.changePassword(curPw.value, newPw.value);
          e.target.reset();
          toast('Password updated.');
        }),
      },
      h('label', { for: 'cur-pw' }, 'Current password'), curPw,
      h('label', { for: 'new-pw' }, 'New password (at least 6 characters)'), newPw,
      h('button', { type: 'submit', class: 'primary sm-btn' }, 'Update password'))));

  const isPg = state.storage === 'postgres';
  const backupPanel = h('section', { class: 'panel fields' },
    h('div', { class: 'between', style: 'width:100%' },
      h('h2', {}, 'Progress & Backups'),
      h('span', { class: 'badge green' }, icon('shield'), isPg ? 'PostgreSQL' : 'Local SQLite')),
    h('p', { class: 'hint' },
      `Currently saved: ${totalSteps} completed steps · ${state.cards.length} words. `
      + (isPg
        ? 'Your progress is stored durably in PostgreSQL, with a safety copy mirrored in this browser.'
        : 'Daily snapshots are automatically saved in data/backups/, and a safety copy is mirrored in this browser.')),
    lastExport ? h('p', { class: 'hint' }, `Last downloaded backup: ${lastExport}`) : null,
    h('div', { class: 'row' },
      h('a', {
        class: 'button primary',
        href: '/api/backup?download=1',
        download: '',
        onclick: () => { localStorage.setItem(exportStorageKey(), today()); },
      }, icon('download'), 'Download backup (.json)'),
      h('button', {
        type: 'button',
        onclick: guard(async () => {
          const data = await api.backup();
          await navigator.clipboard.writeText(JSON.stringify(data));
          toast('Backup copied to clipboard!');
        }),
      }, 'Copy backup'),
      h('button', {
        type: 'button',
        onclick: () => fileInput.click(),
      }, icon('upload'), 'Restore from file'),
      fileInput),
    h('label', {}, 'When restoring'),
    modePills,
    localBackup ? h('p', { class: 'hint' }, `Browser safety mirror: ${localBackup.exported_at?.slice(0, 10) ?? 'saved'} (${localBackup.cards?.length ?? 0} words)`) : null,
    h('details', { class: 'backup-details' },
      h('summary', {}, 'Or paste a copied backup'),
      h('div', {},
        pasteArea,
        h('div', { class: 'row' },
          h('button', {
            type: 'button', class: 'primary sm-btn',
            onclick: () => { if (pasteArea.value.trim()) applyRestore(pasteArea.value.trim()); },
          }, 'Restore pasted backup')))));

  view.replaceChildren(
    h('h1', {}, 'Settings'),
    accountPanel,
    backupPanel,
    h('section', { class: 'panel fields' },
      h('h2', {}, 'Language'),
      h('label', { for: 'lang' }, 'Show meanings and answers in'),
      h('select', {
        id: 'lang',
        onchange: guard(async (event) => {
          await api.settings({ lang: event.target.value });
          lastMirrorWeight = -1; // The saved words were translated, so the browser copy is out of date.
          await refresh();
          toast(`Meanings are now in ${event.target.selectedOptions[0].textContent}.`);
        }),
      }, languageOptions(settings.lang)),
      h('p', { class: 'hint' }, 'Your saved course words change along. Words you wrote yourself stay as they are.')),
    h('section', { class: 'panel fields' },
      h('h2', {}, 'Voice & AI'),
      h('label', { for: 'voice' }, 'Italian voice'),
      h('div', { class: 'row' },
        h('select', { id: 'voice', onchange: save('voice') }, Object.entries(course.voices).map(([k, v]) =>
          h('option', { value: k, selected: k === settings.voice }, v))),
        h('button', { type: 'button', onclick: guard(() => speak('Ciao! Questa è la mia voce.')) }, icon('play'), 'Try it')),
      h('label', { for: 'speed' }, 'Speaking speed ', speedBadge),
      speedInput,
      h('label', { for: 'model' }, 'AI model (Ollama)'),
      model,
      info),
    h('section', { class: 'panel fields' },
      h('h2', {}, 'Appearance'),
      themePills));

  guard(async () => {
    const { url } = await api.phone();
    if (url) {
      view.append(h('section', { class: 'panel' },
        h('h2', {}, 'Use on your phone'),
        h('p', {}, 'Connect your phone to the same Wi-Fi, scan this code, and accept the local certificate warning once.'),
        h('img', { src: '/api/phone.svg', alt: 'QR code with the phone address', class: 'qr' })));
    }
  })();

  guard(async () => {
    const health = await api.health();
    const names = health.models.includes(settings.model) ? health.models : [settings.model, ...health.models];
    model.replaceChildren(...names.map((m) => h('option', { value: m, selected: m === settings.model }, m)));
    info.textContent = `Speech recognition runs on your ${health.device === 'cuda' ? 'GPU (CUDA)' : health.device === 'cpu' ? 'CPU' : 'computer (loading)'}. Everything stays 100% local.`;
  })();
}

// --- Auth ---

function authView(initialMode) {
  page.abort();
  page = new AbortController();
  stopSpeaking();
  releaseMicrophone();
  view.dataset.page = 'auth';

  let mode = initialMode ?? (authMeta.has_users ? 'login' : 'register');
  const errorBox = h('p', { class: 'auth-error', role: 'alert', hidden: true });
  const tabs = h('div', { class: 'auth-tabs', role: 'tablist' });
  const formWrap = h('div', {});

  const draw = () => {
    errorBox.hidden = true;
    tabs.replaceChildren(
      h('button', {
        type: 'button',
        'aria-pressed': String(mode === 'login'),
        onclick: () => { mode = 'login'; draw(); },
      }, 'Sign in'),
      h('button', {
        type: 'button',
        'aria-pressed': String(mode === 'register'),
        onclick: () => { mode = 'register'; draw(); },
      }, 'Create account'),
    );

    const username = h('input', {
      id: 'auth-user',
      type: 'text',
      autocomplete: 'username',
      placeholder: 'e.g. sven',
      required: true,
      minlength: mode === 'register' ? 2 : 1,
      maxlength: 32,
    });
    const displayName = h('input', {
      id: 'auth-name',
      type: 'text',
      autocomplete: 'name',
      placeholder: 'Optional (defaults to username)',
      maxlength: 40,
    });
    const password = h('input', {
      id: 'auth-pass',
      type: 'password',
      autocomplete: mode === 'register' ? 'new-password' : 'current-password',
      required: true,
      minlength: mode === 'register' ? 6 : 1,
      maxlength: 128,
    });
    const lang = h('select', { id: 'auth-lang' },
      languageOptions(navigator.language?.toLowerCase().startsWith('nl') ? 'nl' : 'en'));
    const submitBtn = h('button', { type: 'submit', class: 'primary' },
      mode === 'register' ? 'Create account & start' : 'Sign in');

    const form = h('form', {
      class: 'fields',
      onsubmit: async (e) => {
        e.preventDefault();
        errorBox.hidden = true;
        submitBtn.disabled = true;
        try {
          const res = mode === 'register'
            ? await api.register(username.value.trim(), password.value, displayName.value.trim() || null, lang.value)
            : await api.login(username.value.trim(), password.value);
          currentUser = res.user;
          authMeta = { has_users: true, has_legacy_data: false };
          selectedLevel = null;
          lastMirrorWeight = -1;
          recoveryDismissed = false;
          await refresh();
          syncUserChrome();
          if (!location.hash || location.hash === '#/') location.hash = '#/';
          route();
          updateStatus();
        } catch (error) {
          errorBox.textContent = error.message;
          errorBox.hidden = false;
        } finally {
          submitBtn.disabled = false;
        }
      },
    },
    h('label', { for: 'auth-user' }, 'Username'), username,
    mode === 'register' ? h('label', { for: 'auth-name' }, 'Display name') : null,
    mode === 'register' ? displayName : null,
    mode === 'register' ? h('label', { for: 'auth-lang' }, 'Show meanings and answers in') : null,
    mode === 'register' ? lang : null,
    h('label', { for: 'auth-pass' }, mode === 'register' ? 'Password (at least 6 characters)' : 'Password'), password,
    errorBox,
    submitBtn);

    formWrap.replaceChildren(form);
    username.focus();
  };

  const legacyCallout = authMeta.has_legacy_data
    ? h('p', { class: 'auth-callout' },
      'Existing progress was found on this server and will be linked to the first account you create.')
    : null;

  view.replaceChildren(
    h('div', { class: 'auth-shell anim-in' },
      h('div', { class: 'auth-hero' },
        h('h1', {}, 'Welcome to Binario'),
        h('p', { class: 'lead' }, 'Sign in or create an account to save your Italian progress, vocabulary cards, and streaks.')),
      legacyCallout,
      h('section', { class: 'panel' }, tabs, formWrap)));
  draw();
}

async function signOut(notifyServer = true) {
  if (notifyServer) {
    try { await api.logout(); } catch { /* ignore */ }
  }
  currentUser = null;
  state = null;
  selectedLevel = null;
  lastMirrorWeight = -1;
  recoveryDismissed = false;
  try {
    const me = await api.me();
    authMeta = { has_users: me.has_users, has_legacy_data: me.has_legacy_data };
  } catch { /* ignore */ }
  syncUserChrome();
  const bar = document.getElementById('status');
  if (bar) bar.hidden = true;
  authView('login');
}

// --- Shell ---

async function updateStatus() {
  const bar = document.getElementById('status');
  if (!currentUser || !state) {
    if (bar) bar.hidden = true;
    return;
  }
  try {
    const health = await api.health();
    const problem = health.speech_error
      ?? (!health.speech ? 'Loading local speech models (takes a few seconds)…'
        : !health.ollama ? "Ollama isn't running, so conversations and corrections are paused. Start the Ollama app."
          : !health.model_ready ? `AI model "${state.settings.model}" isn't installed. Pick another in Settings, or run: ollama pull ${state.settings.model}` : '');
    bar.textContent = problem;
    bar.hidden = !problem;
    if (problem) setTimeout(updateStatus, 3000);
  } catch (error) {
    bar.textContent = error.message;
    bar.hidden = false;
    setTimeout(updateStatus, 5000);
  }
}

function route() {
  setLessonMode(false);
  if (!currentUser || !state) {
    authView();
    return;
  }
  page.abort();
  page = new AbortController();
  stopSpeaking();
  releaseMicrophone();
  const [name = '', ...args] = location.hash.replace(/^#\/?/, '').split('/');
  view.dataset.page = name || 'path';
  const views = { '': pathView, unit: unitView, review: reviewView, talk: talkView, words: wordsView, exam: examView, settings: settingsView };
  (views[name] ?? pathView)(...args);
  document.querySelectorAll('.tabbar a').forEach((a) => {
    const target = a.dataset.nav ?? a.getAttribute('href').slice(2);
    const active = target === name || (target === '' && ['unit', 'exam'].includes(name));
    if (active) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  window.scrollTo(0, 0);
}

initShell();
setUnauthorizedHandler(() => {
  if (currentUser) signOut(false);
});
guard(async () => {
  const me = await api.me();
  authMeta = { has_users: me.has_users, has_legacy_data: me.has_legacy_data };
  currentUser = me.user;
  window.addEventListener('hashchange', route);
  if (currentUser) {
    await refresh();
    syncUserChrome();
    route();
    updateStatus();
  } else {
    syncUserChrome();
    authView(me.has_users ? 'login' : 'register');
  }
})();
