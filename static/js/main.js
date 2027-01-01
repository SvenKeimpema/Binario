import { api } from './api.js';
import { releaseMicrophone, speak, stopSpeaking } from './audio.js';
import { conversation } from './chat.js';
import { choiceQuestion, runQuestions } from './questions.js';
import { checkTyped, compareSpeech, shuffle } from './text.js';
import { grammarBlocks, guard, h, icon, meter, micButton, playButton, speechResult, toast } from './ui.js';

const LEVELS = {
  a1: ['A1', 'First words: introduce yourself, order, ask the way'],
  a2: ['A2', 'Everyday life: past, future and simple plans'],
  b1: ['B1', 'Independent: stories, opinions, work'],
  b2: ['B2', 'Fluent: argue, speculate and handle nuance'],
};
const STEPS = { learn: 'Learn', words: 'Words', drills: 'Practise', speak: 'Speak', chat: 'Talk' };
const STEP_KEYS = Object.keys(STEPS);
const PASS = 0.8;
const CHAT_TURNS = 5;

const view = document.getElementById('view');
let course;
let state;
let page = new AbortController();

const today = () => new Date().toLocaleDateString('sv'); // yyyy-mm-dd in local time
const dueCards = () => state.cards.filter((c) => c.due <= today());
const unitsOf = (level) => course.units.filter((u) => u.level === level);
const done = (unit) => state.progress[unit.id] ?? {};
const passed = (level) => (state.progress[`exam-${level}`]?.exam ?? 0) >= PASS;
const complete = (unit) => STEP_KEYS.every((s) => s in done(unit));
const nextUnit = () => course.units.find((u) => !passed(u.level) && !complete(u));
const nextStepOf = (unit) => STEP_KEYS.find((s) => !(s in done(unit))) ?? 'learn';

// Matches SM-2 schedule in app/store.py so review buttons can preview intervals.
function previewInterval(card, grade) {
  if (grade === 0) return 'now';
  const ease = Math.max(1.3, card.ease + ({ 1: -0.15, 2: 0, 3: 0.15 }[grade]));
  let days;
  if (card.reps === 0) days = grade === 3 ? 3 : 1;
  else if (card.reps === 1) days = { 1: 2, 2: 4, 3: 7 }[grade];
  else days = Math.max(card.interval + 1, Math.round(card.interval * ({ 1: 1.2, 2: ease, 3: ease * 1.3 }[grade])));
  days = Math.min(days, 365);
  return days === 1 ? '1d' : `${days}d`;
}

// --- Theme ---

function applyTheme(mode) {
  const root = document.documentElement;
  if (mode === 'light' || mode === 'dark') root.setAttribute('data-theme', mode);
  else root.removeAttribute('data-theme');
  localStorage.setItem('binario-theme', mode);
  const btn = document.getElementById('theme-toggle');
  if (btn) {
    const isDark = mode === 'dark' || (mode === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
    btn.replaceChildren(icon(isDark ? 'sun' : 'moon'));
    btn.title = `Theme: ${mode} (click to switch)`;
  }
}

function initTheme() {
  const saved = localStorage.getItem('binario-theme') || 'system';
  applyTheme(saved);
  document.getElementById('theme-toggle')?.addEventListener('click', () => {
    const current = localStorage.getItem('binario-theme') || 'system';
    const isDark = current === 'dark' || (current === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
    applyTheme(isDark ? 'light' : 'dark');
  });
}

async function refresh() {
  state = await api.state();
  const due = dueCards().length;
  const badge = document.getElementById('due');
  badge.textContent = due;
  badge.hidden = !due;
}

async function saveStep(unit, step, score) {
  await api.progress(unit, step, Math.min(1, Math.max(0, score)));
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

// --- Path / Dashboard ---

function ticks(unit) {
  const steps = done(unit);
  const count = STEP_KEYS.filter((s) => s in steps).length;
  return h('span', { class: 'ticks', title: `${count} of 5 steps done` },
    STEP_KEYS.map((s) => h('i', { class: s in steps ? 'on' : null })),
    h('span', { class: 'sr' }, `${count} of 5 steps done`));
}

function pathView() {
  const next = nextUnit();
  const due = dueCards().length;
  const started = Object.keys(state.progress).length > 0;
  const streak = computeStreak();
  const spoken = state.activity.filter((a) => a.kind === 'spoken').reduce((n, a) => n + a.n, 0);
  const mastered = state.cards.filter((c) => c.interval >= 14).length;

  let hero;
  if (next) {
    const completedSteps = STEP_KEYS.filter((s) => s in done(next)).length;
    const targetStep = nextStepOf(next);
    hero = h('section', { class: 'dash-hero' },
      h('p', { class: 'kind' }, `${LEVELS[next.level][0]} · ${started ? 'Continue your path' : 'Start here'}`),
      h('h1', { lang: 'it' }, next.title),
      h('p', {}, next.subtitle),
      meter(completedSteps, STEP_KEYS.length),
      h('div', { class: 'row' },
        h('a', { class: 'button primary', href: `#/unit/${next.id}/${targetStep}` },
          completedSteps ? `Continue: ${STEPS[targetStep]}` : 'Start unit', icon('arrowRight')),
        due ? h('a', { class: 'button ghost-white', href: '#/review' }, `Review ${due} due ${due === 1 ? 'word' : 'words'}`) : null));
  } else {
    hero = h('section', { class: 'dash-hero' },
      h('p', { class: 'kind' }, 'Course complete'),
      h('h1', {}, 'You reached B2!'),
      h('p', {}, 'Every unit is complete. Keep your Italian sharp with daily reviews and free conversations.'),
      h('div', { class: 'row' },
        h('a', { class: 'button primary', href: '#/talk' }, 'Talk with Giulia', icon('arrowRight')),
        due ? h('a', { class: 'button ghost-white', href: '#/review' }, `Review ${due} words`) : null));
  }

  const stats = h('section', { class: 'dash-grid' },
    h('div', { class: 'stat-card' },
      h('div', { class: 'between' },
        h('span', { class: 'kind' }, 'Practice streak'),
        h('span', { class: 'badge accent' }, `${spoken} spoken`)),
      h('div', { class: 'stat-num' }, `${streak} ${streak === 1 ? 'day' : 'days'}`),
      buildHeatmap()),
    h('div', { class: 'stat-card' },
      h('div', { class: 'between' },
        h('span', { class: 'kind' }, 'Spaced repetition'),
        h('span', { class: 'badge green' }, `${mastered} mastered`)),
      h('div', { class: 'stat-num' }, due ? `${due} due` : 'All caught up'),
      h('div', { class: 'row' },
        h('a', { class: `button sm-btn ${due ? 'primary' : ''}`, href: '#/review' }, due ? 'Review now' : 'Practice ahead'),
        h('a', { class: 'button quiet sm-btn', href: '#/words' }, `${state.cards.length} words`))),
    h('div', { class: 'stat-card' },
      h('div', { class: 'between' },
        h('span', { class: 'kind' }, 'Free conversation'),
        h('span', { class: 'badge green' }, state.settings.level.toUpperCase())),
      h('p', { class: 'hint' }, 'Chat with Giulia about anything with live grammar feedback and reply hints.'),
      h('a', { class: 'button sm-btn', href: '#/talk' }, 'Start talking', icon('arrowRight'))));

  const levels = Object.entries(LEVELS).map(([level, [name, about]]) => {
    const units = unitsOf(level);
    const finished = passed(level);
    const doneCount = units.filter(complete).length;
    return h('details', { class: 'level', open: next?.level === level },
      h('summary', {},
        h('span', { class: 'sign' }, name),
        h('div', {}, h('strong', {}, about), h('div', { class: 'hint' }, finished ? 'Level passed' : `${doneCount} of ${units.length} units complete`)),
        h('span', { class: `badge ${finished ? 'green' : ''}` }, finished ? '✓ Passed' : `${Math.round((doneCount / units.length) * 100)}%`)),
      h('ol', { class: 'line-map' },
        units.map((u) => h('li', {
          class: [complete(u) || finished ? 'done' : '', u === next ? 'now' : ''].join(' ').trim() || null,
        }, h('a', { href: `#/unit/${u.id}/${nextStepOf(u)}` },
          h('span', {}, h('b', { lang: 'it' }, u.title), h('span', { class: 'hint' }, u.subtitle)), ticks(u)))),
        h('li', { class: finished ? 'done test' : 'test' }, h('a', { href: `#/exam/${level}` },
          h('span', {}, h('b', {}, `${name} skip test`), h('span', { class: 'hint' }, '20 questions · 80% to pass and unlock next level'))))));
  });

  view.replaceChildren(hero, stats, ...levels);
}

// --- Unit ---

function unitView(id, step = 'learn') {
  const unit = course.units.find((u) => u.id === id);
  if (!unit || !(step in STEPS)) { location.hash = '#/'; return; }
  const body = h('div', { class: 'step' });
  const steps = h('nav', { class: 'steps', 'aria-label': 'Steps in this unit' }, Object.entries(STEPS).map(([key, name]) =>
    h('a', { href: `#/unit/${id}/${key}`, 'aria-current': key === step ? 'step' : null },
      key in done(unit) ? icon('check') : null, name)));
  view.replaceChildren(
    h('p', { class: 'kind' }, h('a', { href: '#/' }, 'Path'), ` / ${LEVELS[unit.level][0]} · Unit ${unit.id.slice(-2)}`),
    h('h1', { lang: 'it' }, unit.title), h('p', { class: 'lead' }, unit.subtitle), steps, body);
  ({ learn: learnStep, words: wordsStep, drills: drillsStep, speak: speakStep, chat: chatStep })[step](body, unit);
}

function finished(body, unit, step, score) {
  const next = STEP_KEYS[STEP_KEYS.indexOf(step) + 1];
  const pct = Math.round(score * 100);
  body.replaceChildren(h('section', { class: 'panel' },
    h('span', { class: `badge ${score >= PASS ? 'green' : 'amber'}` }, score >= PASS ? 'Step complete' : 'Good practice'),
    h('h2', {}, `${pct}% right on the first try`),
    h('p', {}, score >= PASS ? 'Solid work. Ready for the next step.' : 'Another round will make these stick even better.'),
    h('div', { class: 'row' },
      next ? h('a', { class: 'button primary', href: `#/unit/${unit.id}/${next}` }, `Next: ${STEPS[next]}`, icon('arrowRight')) : null,
      h('button', { type: 'button', onclick: () => route() }, 'Do it again'))));
  body.querySelector('a, button').focus();
}

const pairs = (items, { withSlow = false } = {}) => h('ul', { class: 'pairs' }, items.map((p) => h('li', {},
  playButton(p.it),
  withSlow ? playButton(p.it, { slow: true }) : null,
  h('span', { lang: 'it' }, p.it),
  h('span', { class: 'hint' }, p.en))));

function learnStep(body, unit) {
  body.append(
    h('section', { class: 'panel prose' },
      h('p', { class: 'kind' }, 'Grammar'),
      h('h2', {}, unit.grammar.title),
      grammarBlocks(unit.grammar.lines)),
    h('section', { class: 'panel' },
      h('p', { class: 'kind' }, 'Key phrases'),
      h('h2', {}, 'Listen and repeat'),
      pairs(unit.phrases, { withSlow: true })),
    h('button', {
      type: 'button', class: 'primary',
      onclick: guard(async () => { await saveStep(unit.id, 'learn', 1); location.hash = `#/unit/${unit.id}/words`; }),
    }, 'Next: Words', icon('arrowRight')));
}

function wordsStep(body, unit) {
  const signal = page.signal;
  const extra = state.cards.filter((c) => c.unit === unit.id && c.source === 'ai');
  const words = [...unit.words, ...extra];
  let mode = 'flashcards';
  const stage = h('div', {});

  const startQuiz = guard(async (quick) => {
    // Save unit words immediately so progress isn't lost if the user leaves mid-quiz.
    api.addCards(unit.words, unit.id, 'course').then(() => refresh()).catch(() => {});
    const pool = course.units.filter((u) => u.level === unit.level).flatMap((u) => u.words);
    const picked = shuffle(words);
    const questions = quick
      ? [
        ...picked.slice(0, 6).map((w) => choiceQuestion(w, pool)),
        ...picked.slice(0, 4).map((w) => ({ type: 'write', ...w })),
      ]
      : [
        ...picked.map((w) => choiceQuestion(w, pool)),
        ...shuffle(picked).slice(0, 8).map((w) => ({ type: 'write', ...w })),
      ];
    const score = await runQuestions(body, questions, { signal });
    await saveStep(unit.id, 'words', score);
    if (!signal.aborted) finished(body, unit, 'words', score);
  });

  const renderFlashcards = () => {
    let idx = 0;
    let flipped = false;
    const cardAbort = new AbortController();
    signal.addEventListener('abort', () => cardAbort.abort(), { once: true });

    const drawCard = () => {
      const w = words[idx];
      const card = h('div', {
        class: `flashcard ${flipped ? 'flipped' : ''}`,
        tabindex: 0,
        role: 'button',
        'aria-label': flipped ? 'Show Italian front' : 'Reveal English meaning',
        onclick: () => { flipped = !flipped; drawCard(); },
      },
      h('span', { class: 'kind' }, flipped ? 'English' : `Italian · ${idx + 1} of ${words.length}`),
      h('div', { class: 'flashcard-main', lang: flipped ? 'en' : 'it' }, flipped ? w.en : w.it),
      flipped ? h('div', { class: 'flashcard-sub', lang: 'it' }, w.it) : h('span', { class: 'hint' }, 'Tap card or press Space to flip'));

      const nav = h('div', { class: 'between' },
        h('button', {
          type: 'button', disabled: idx === 0,
          onclick: () => { idx--; flipped = false; drawCard(); speak(words[idx].it).catch(() => {}); },
        }, '← Previous'),
        h('div', { class: 'row' },
          playButton(w.it),
          playButton(w.it, { slow: true })),
        idx < words.length - 1
          ? h('button', {
            type: 'button', class: 'primary',
            onclick: () => { idx++; flipped = false; drawCard(); speak(words[idx].it).catch(() => {}); },
          }, 'Next →')
          : h('button', { type: 'button', class: 'primary', onclick: () => startQuiz(true) }, 'Start quick quiz', icon('arrowRight')));

      stage.replaceChildren(
        h('div', { class: 'flashcard-stage' },
          meter(idx + 1, words.length),
          card,
          nav,
          h('div', { class: 'row' },
            h('button', { type: 'button', class: 'primary', onclick: () => startQuiz(true) }, 'Quick quiz (10 questions)'),
            h('button', { type: 'button', onclick: () => startQuiz(false) }, `Full mastery (${words.length + Math.min(8, words.length)} questions)`))));
    };

    window.addEventListener('keydown', (e) => {
      if (mode !== 'flashcards' || e.target.tagName === 'INPUT') return;
      if (e.code === 'Space') { e.preventDefault(); flipped = !flipped; drawCard(); }
      else if (e.key === 'ArrowRight' && idx < words.length - 1) { idx++; flipped = false; drawCard(); speak(words[idx].it).catch(() => {}); }
      else if (e.key === 'ArrowLeft' && idx > 0) { idx--; flipped = false; drawCard(); speak(words[idx].it).catch(() => {}); }
      else if (e.key.toLowerCase() === 'r') speak(words[idx].it).catch(() => {});
    }, { signal: cardAbort.signal });

    drawCard();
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
        pairs(words, { withSlow: true }),
        h('div', { class: 'row' },
          h('button', { type: 'button', class: 'primary', onclick: () => startQuiz(true) }, 'Quick quiz (10)'),
          h('button', { type: 'button', onclick: () => startQuiz(false) }, 'Full mastery'),
          generate)),
      more);
  };

  const tabFlash = h('button', { type: 'button', 'aria-pressed': 'true', onclick: () => setMode('flashcards') }, 'Study flashcards');
  const tabList = h('button', { type: 'button', 'aria-pressed': 'false', onclick: () => setMode('list') }, `Word list (${words.length})`);

  const setMode = (nextMode) => {
    mode = nextMode;
    tabFlash.setAttribute('aria-pressed', String(mode === 'flashcards'));
    tabList.setAttribute('aria-pressed', String(mode === 'list'));
    if (mode === 'flashcards') renderFlashcards();
    else renderList();
  };

  body.append(h('div', { class: 'pills' }, tabFlash, tabList), stage);
  renderFlashcards();
}

function drillsStep(body, unit) {
  const signal = page.signal;
  const phrases = shuffle(unit.phrases);
  const questions = [
    ...shuffle(unit.drills).map((d) => ({ type: 'cloze', ...d })),
    ...phrases.slice(0, 3).map((p) => ({ type: 'order', ...p })),
    ...phrases.slice(3, 6).map((p) => ({ type: 'dictation', ...p })),
  ];
  guard(async () => {
    const score = await runQuestions(body, questions, { signal, grammar: unit.grammar });
    await saveStep(unit.id, 'drills', score);
    if (!signal.aborted) finished(body, unit, 'drills', score);
  })();
}

function speakStep(body, unit) {
  const best = unit.phrases.map(() => null);
  const outcomes = unit.phrases.map(() => null);
  let active = 0;

  const draw = () => {
    const phrase = unit.phrases[active];
    const doneCount = best.filter((b) => b !== null).length;
    const allDone = doneCount === unit.phrases.length;
    const avg = allDone ? best.reduce((a, b) => a + b, 0) / best.length : 0;

    const dots = h('div', { class: 'speak-dots', role: 'tablist', 'aria-label': 'Phrases' },
      unit.phrases.map((_, i) => h('button', {
        type: 'button',
        class: [i === active ? 'active' : '', best[i] !== null ? 'done' : ''].join(' ').trim() || null,
        onclick: () => { active = i; draw(); },
      }, best[i] !== null ? `${i + 1} ✓` : String(i + 1))));

    const resultBox = h('div', { role: 'status' });
    if (outcomes[active]) {
      const o = outcomes[active];
      const extra = o.extra.length ? ` Extra words: ${o.extra.join(' ')}.` : '';
      resultBox.append(speechResult(o), h('p', { class: 'hint' }, `${Math.round(o.score * 100)}% understood.${extra}`));
    }

    const mic = micButton({
      label: outcomes[active] ? 'Try again' : 'Speak',
      onresult: guard(async (heard) => {
        const outcome = compareSpeech(phrase.it, heard.text, heard.words);
        outcomes[active] = outcome;
        best[active] = Math.max(best[active] ?? 0, outcome.score);
        if (best.every((b) => b !== null)) {
          const score = best.reduce((a, b) => a + b, 0) / best.length;
          await saveStep(unit.id, 'speak', score);
        }
        draw();
      }),
    });

    const card = h('section', { class: 'q-card' },
      h('p', { class: 'kind' }, `Phrase ${active + 1} of ${unit.phrases.length}`),
      h('p', { class: 'phrase', lang: 'it' }, phrase.it),
      h('p', { class: 'lead' }, phrase.en),
      h('div', { class: 'row' }, playButton(phrase.it), playButton(phrase.it, { slow: true }), mic),
      resultBox);

    const nav = h('div', { class: 'between' },
      h('button', { type: 'button', disabled: active === 0, onclick: () => { active--; draw(); } }, '← Previous'),
      allDone
        ? h('a', { class: 'button primary', href: `#/unit/${unit.id}/chat` }, `Next: Talk (${Math.round(avg * 100)}%)`, icon('arrowRight'))
        : h('button', {
          type: 'button',
          class: outcomes[active] ? 'primary' : null,
          disabled: active === unit.phrases.length - 1,
          onclick: () => { active++; draw(); },
        }, 'Next phrase →'));

    body.replaceChildren(
      h('p', { class: 'hint' }, 'Listen to the phrase, then say it out loud. Green words matched; red words were heard differently.'),
      meter(doneCount, unit.phrases.length),
      dots,
      card,
      nav);
  };
  draw();
}

function chatStep(body, unit) {
  const { signal } = page;
  const idx = course.units.findIndex((u) => u.id === unit.id);
  const next = course.units[idx + 1];
  body.append(h('section', { class: 'panel' },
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
    class: 'panel fields',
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

// --- Review (Spaced Repetition) ---

function reviewView() {
  const { signal } = page;
  const due = dueCards();
  let mode = localStorage.getItem('binario-review-mode') || 'flip-it';

  const startSession = (cards) => {
    const queue = shuffle(cards).slice(0, 30);
    const total = queue.length;
    let seen = 0;
    let cardAbort = new AbortController();
    signal.addEventListener('abort', () => cardAbort.abort(), { once: true });

    const show = () => {
      cardAbort.abort();
      cardAbort = new AbortController();
      if (signal.aborted) return;
      const card = queue.shift();
      if (!card) {
        const left = dueCards().length;
        view.replaceChildren(h('section', { class: 'panel' },
          h('span', { class: 'badge green' }, 'Session complete'),
          h('h1', {}, 'Review done!'),
          h('p', {}, left ? `${left} more ${left === 1 ? 'word is' : 'words are'} still due today.`
            : 'Great job! Your words will come back right before you forget them.'),
          h('div', { class: 'row' },
            left ? h('button', { type: 'button', class: 'primary', onclick: () => route() }, 'Review more') : null,
            h('a', { class: left ? 'button' : 'button primary', href: '#/' }, 'Back to the path'))));
        return;
      }

      let revealed = false;
      const answer = h('div', { class: 'answer', role: 'status' });
      const gradeCard = (grade, buttons) => guard(async () => {
        buttons.forEach((b) => { b.disabled = true; });
        await api.review(card.id, grade);
        await refresh();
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
      if (mode === 'type') {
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
        if (mode === 'flip-it') speak(card.it).catch(() => {});
        const flipBtn = h('button', { type: 'button', class: 'primary', onclick: () => reveal(2) }, 'Show answer', h('kbd', {}, 'Space'));
        ask.append(
          h('div', { class: 'row' },
            mode === 'flip-it' ? playButton(card.it) : null,
            mode === 'flip-it' ? playButton(card.it, { slow: true }) : null,
            flipBtn));
        window.addEventListener('keydown', (e) => {
          if (revealed) return;
          if (e.code === 'Space' || e.key === 'Enter') { e.preventDefault(); reveal(2); }
          else if (e.key.toLowerCase() === 'r' && mode === 'flip-it') speak(card.it).catch(() => {});
        }, { signal: cardAbort.signal });
      }

      const frontPrompt = mode === 'flip-it' ? card.it : card.en;
      const frontLang = mode === 'flip-it' ? 'it' : 'en';
      const frontKind = mode === 'flip-it' ? 'What does this mean?' : 'Say or recall in Italian';

      view.replaceChildren(
        h('div', { class: 'between' },
          h('span', { class: 'hint' }, `Reviewed ${seen} of ${total}`),
          h('button', { type: 'button', class: 'quiet sm-btn', onclick: () => route() }, 'Change mode')),
        meter(seen, total),
        h('section', { class: 'q-card' },
          h('p', { class: 'kind' }, frontKind),
          h('h1', { class: 'prompt', lang: frontLang }, frontPrompt),
          ask,
          answer));
    };
    show();
  };

  if (!state.cards.length) {
    view.replaceChildren(h('section', { class: 'panel' },
      h('h1', {}, 'No words to review yet'),
      h('p', {}, 'Start a unit and study its words — they will automatically appear here right before you forget them.'),
      h('a', { class: 'button primary', href: '#/' }, 'Go to your path', icon('arrowRight'))));
    return;
  }

  const modes = [
    ['flip-it', 'Flashcards (IT → EN)', 'Hear and read Italian, recall English'],
    ['flip-en', 'Flashcards (EN → IT)', 'See English, recall Italian out loud'],
    ['type', 'Type & Speak (EN → IT)', 'Active typing or voice recognition'],
  ];
  const picker = h('div', { class: 'pills' });
  const drawPicker = () => {
    picker.replaceChildren(...modes.map(([id, label]) => h('button', {
      type: 'button',
      'aria-pressed': String(mode === id),
      onclick: () => { mode = id; localStorage.setItem('binario-review-mode', id); drawPicker(); },
    }, label)));
  };
  drawPicker();

  view.replaceChildren(
    h('h1', {}, 'Review'),
    h('section', { class: 'panel' },
      h('span', { class: `badge ${due.length ? 'accent' : 'green'}` }, due.length ? `${due.length} due today` : 'All caught up'),
      h('h2', {}, due.length ? 'Ready for your daily review' : 'Nothing due right now'),
      h('p', { class: 'hint' }, 'Choose how you want to practice:'),
      picker,
      h('div', { class: 'row' },
        due.length
          ? h('button', { type: 'button', class: 'primary', onclick: () => startSession(due) }, `Start review (${Math.min(due.length, 30)} cards)`, icon('arrowRight'))
          : h('button', { type: 'button', class: 'primary', onclick: () => startSession(state.cards.slice(0, 15)) }, 'Practice ahead (15 cards)', icon('arrowRight')),
        h('a', { class: 'button', href: '#/words' }, 'Browse all words'))));
}

// --- Words ---

function wordsView() {
  let filter = 'all';
  const search = h('input', { type: 'search', placeholder: 'Search Italian or English…', 'aria-label': 'Search your words' });
  const list = h('ul', { class: 'pairs' });
  const it = h('input', { id: 'it', type: 'text', lang: 'it', required: true, maxlength: 200, autocomplete: 'off', placeholder: 'e.g. la finestra' });
  const en = h('input', { id: 'en', type: 'text', required: true, maxlength: 200, autocomplete: 'off', placeholder: 'e.g. window' });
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
      const dueText = c.due <= today() ? 'due now' : `in ${Math.round((new Date(c.due) - new Date(today())) / 864e5)}d`;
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
      }, h('label', { for: 'it' }, 'Italian'), it, h('label', { for: 'en' }, 'English'), en, h('button', { type: 'submit', class: 'primary' }, 'Add word'))),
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
  body.append(h('section', { class: 'panel' },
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
        const score = await runQuestions(body, questions, { retry: false, signal });
        await saveStep(`exam-${level}`, 'exam', score);
        if (signal.aborted) return;
        const ok = score >= PASS;
        body.replaceChildren(h('section', { class: 'panel' },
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

  view.replaceChildren(
    h('h1', {}, 'Settings'),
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

// --- Shell ---

async function updateStatus() {
  const bar = document.getElementById('status');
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
  page.abort();
  page = new AbortController();
  stopSpeaking();
  releaseMicrophone();
  const [name = '', ...args] = location.hash.replace(/^#\/?/, '').split('/');
  const views = { '': pathView, unit: unitView, review: reviewView, talk: talkView, words: wordsView, exam: examView, settings: settingsView };
  (views[name] ?? pathView)(...args);
  document.querySelectorAll('.bar nav a').forEach((a) => {
    const target = a.dataset.nav ?? a.getAttribute('href').slice(2);
    const active = target === name || (target === '' && ['unit', 'exam'].includes(name));
    if (active) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  window.scrollTo(0, 0);
}

initTheme();
guard(async () => {
  [course] = await Promise.all([api.course(), refresh()]);
  window.addEventListener('hashchange', route);
  route();
  updateStatus();
})();
