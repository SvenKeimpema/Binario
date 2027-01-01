import { speak, stopSpeaking } from './audio.js';
import { checkTyped, compareSpeech, shuffle, tokens } from './text.js';
import { grammarBlocks, guard, h, icon, meter, micButton, playButton, speechResult, typedDiffNode } from './ui.js';

// Every question renders into `box` and calls answer(ok, solution, note, extra) exactly once.

const prompt = (kind, text, lang) => [h('p', { class: 'kind' }, kind), h('h2', { class: 'prompt', lang }, text)];

function maskHint(expected, revealedChars) {
  const words = expected.split(' ');
  return words.map((w) => {
    const clean = [...w];
    return clean.map((ch, i) => (i < revealedChars || /['’.,!?-]/.test(ch) ? ch : '_')).join('');
  }).join('   ');
}

function typed(box, { expected, solution = expected, answer, label = 'Your answer', allowHint = true }) {
  let done = false;
  let hintLevel = 0;
  const input = h('input', {
    type: 'text', lang: 'it', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
    placeholder: 'Type in Italian…', 'aria-label': label,
  });
  const hintBox = h('div', { class: 'hint-box', hidden: true });
  const finish = (ok, note, extra = null) => {
    if (done) return;
    done = true;
    input.disabled = true;
    form.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    extras.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    answer(ok, solution, note, extra);
  };
  const accents = h('div', { class: 'accents' }, ['à', 'è', 'é', 'ì', 'ò', 'ù'].map((c) => h('button', {
    type: 'button', 'aria-label': `Insert ${c}`,
    onclick: () => { input.setRangeText(c, input.selectionStart, input.selectionEnd, 'end'); input.focus(); },
  }, c)));
  const form = h('form', {
    onsubmit: (event) => {
      event.preventDefault();
      if (!input.value.trim()) return;
      const result = checkTyped(expected, input.value);
      const diff = result.ok ? null : typedDiffNode(expected, input.value);
      finish(result.ok, result.note, diff);
    },
  }, input, h('button', { type: 'submit', class: 'primary' }, 'Check'));
  const extras = h('div', { class: 'row' },
    allowHint ? h('button', {
      type: 'button', class: 'quiet sm-btn',
      onclick: () => {
        hintLevel++;
        hintBox.hidden = false;
        hintBox.textContent = maskHint(expected, hintLevel);
        input.focus();
      },
    }, icon('bulb'), 'Hint') : null,
    h('button', {
      type: 'button', class: 'quiet sm-btn',
      onclick: () => finish(false, 'Revealed — you will see this one again.'),
    }, "I don't know"));
  box.append(form, accents, hintBox, extras);
  input.focus();
}

const types = {
  choice(box, q, answer, keySignal) {
    let done = false;
    box.append(...prompt('What does this mean?', q.it, 'it'),
      h('div', { class: 'row' }, playButton(q.it), playButton(q.it, { slow: true })));
    const pick = (option) => {
      if (done) return;
      done = true;
      buttons.forEach((b, idx) => {
        b.disabled = true;
        if (q.options[idx] === q.en) b.classList.add('right');
      });
      if (option !== q.en) buttons[q.options.indexOf(option)].classList.add('wrong');
      answer(option === q.en, `${q.it} = ${q.en}`);
    };
    const buttons = q.options.map((option, i) => h('button', {
      type: 'button',
      onclick: () => pick(option),
    }, h('kbd', {}, String(i + 1)), h('span', {}, option)));
    box.append(h('div', { class: 'options' }, buttons));
    window.addEventListener('keydown', (e) => {
      if (done || e.metaKey || e.ctrlKey || e.altKey) return;
      const idx = Number(e.key) - 1;
      if (idx >= 0 && idx < q.options.length) { e.preventDefault(); pick(q.options[idx]); }
      else if (e.key.toLowerCase() === 'r') speak(q.it).catch(() => {});
    }, { signal: keySignal });
    speak(q.it).catch(() => {});
  },
  choice_it(box, q, answer, keySignal) {
    let done = false;
    box.append(...prompt('Choose the Italian', q.en));
    const pick = (option) => {
      if (done) return;
      done = true;
      buttons.forEach((b, idx) => {
        b.disabled = true;
        if (q.options[idx] === q.it) b.classList.add('right');
      });
      if (option !== q.it) buttons[q.options.indexOf(option)].classList.add('wrong');
      speak(q.it).catch(() => {});
      answer(option === q.it, `${q.it} = ${q.en}`);
    };
    const buttons = q.options.map((option, i) => h('button', {
      type: 'button',
      onclick: () => pick(option),
    }, h('kbd', {}, String(i + 1)), h('span', { lang: 'it' }, option)));
    box.append(h('div', { class: 'options' }, buttons));
    window.addEventListener('keydown', (e) => {
      if (done || e.metaKey || e.ctrlKey || e.altKey) return;
      const idx = Number(e.key) - 1;
      if (idx >= 0 && idx < q.options.length) { e.preventDefault(); pick(q.options[idx]); }
    }, { signal: keySignal });
  },
  listen_choice(box, q, answer, keySignal) {
    let done = false;
    box.append(
      h('p', { class: 'kind' }, 'Listen and pick the meaning'),
      h('div', { class: 'listen-stage' },
        playButton(q.it, { label: 'Listen' }),
        playButton(q.it, { slow: true, label: 'Slow' }),
        h('span', { class: 'hint' }, 'Press R to replay')));
    const pick = (option) => {
      if (done) return;
      done = true;
      buttons.forEach((b, idx) => {
        b.disabled = true;
        if (q.options[idx] === q.en) b.classList.add('right');
      });
      if (option !== q.en) buttons[q.options.indexOf(option)].classList.add('wrong');
      answer(option === q.en, `${q.it} = ${q.en}`);
    };
    const buttons = q.options.map((option, i) => h('button', {
      type: 'button',
      onclick: () => pick(option),
    }, h('kbd', {}, String(i + 1)), h('span', {}, option)));
    box.append(h('div', { class: 'options' }, buttons));
    window.addEventListener('keydown', (e) => {
      if (done || e.metaKey || e.ctrlKey || e.altKey) return;
      const idx = Number(e.key) - 1;
      if (idx >= 0 && idx < q.options.length) { e.preventDefault(); pick(q.options[idx]); }
      else if (e.key.toLowerCase() === 'r') speak(q.it).catch(() => {});
    }, { signal: keySignal });
    speak(q.it).catch(() => {});
  },
  write(box, q, answer) {
    box.append(...prompt('Write it in Italian', q.en));
    typed(box, { expected: q.it, answer: (...a) => { speak(q.it).catch(() => {}); answer(...a); } });
  },
  cloze(box, q, answer) {
    box.append(h('p', { class: 'kind' }, 'Fill the gap'),
      h('h2', { class: 'prompt', lang: 'it' }, q.before, h('span', { class: 'gap', 'aria-label': 'gap' }, '…'), q.after),
      h('p', { class: 'hint' }, q.en));
    const full = (q.before + q.answer + q.after).replace(/' /g, "'");
    typed(box, { expected: q.answer, solution: full, answer: (...a) => { speak(full).catch(() => {}); answer(...a); } });
  },
  dictation(box, q, answer) {
    box.append(h('p', { class: 'kind' }, 'Listen and write what you hear'),
      h('div', { class: 'row' },
        playButton(q.it, { label: 'Play the sentence' }),
        playButton(q.it, { slow: true, label: 'Play slowly' })));
    typed(box, { expected: q.it, answer: (ok, s, note) => answer(ok, s, note || q.en) });
    speak(q.it).catch(() => {});
  },
  order(box, q, answer) {
    let done = false;
    const words = q.it.replace(/[.!?,;:]/g, '').trim().split(/\s+/);
    const chosen = [];
    const line = h('div', { class: 'line', 'aria-label': 'Your sentence', 'aria-live': 'polite' });
    const bank = h('div', { class: 'bank' });
    const check = h('button', { type: 'button', class: 'primary', disabled: true }, 'Check');
    const clear = h('button', {
      type: 'button', class: 'quiet sm-btn', disabled: true,
      onclick: () => {
        while (chosen.length) bank.append(chosen.shift());
        check.disabled = true;
        clear.disabled = true;
      },
    }, 'Clear');
    const skip = h('button', {
      type: 'button', class: 'quiet sm-btn',
      onclick: () => {
        if (done) return;
        done = true;
        [...tiles, check, clear, skip].forEach((b) => { b.disabled = true; });
        speak(q.it).catch(() => {});
        answer(false, q.it, 'Revealed — you will see this one again.');
      },
    }, "I don't know");
    const tiles = shuffle(words).map((word) => {
      const tile = h('button', { type: 'button', lang: 'it' }, word);
      tile.onclick = () => {
        const at = chosen.indexOf(tile);
        if (at >= 0) { chosen.splice(at, 1); bank.append(tile); } else { chosen.push(tile); line.append(tile); }
        check.disabled = chosen.length !== words.length;
        clear.disabled = chosen.length === 0;
        tile.focus();
      };
      return tile;
    });
    bank.append(...tiles);
    check.onclick = () => {
      if (done) return;
      done = true;
      [...tiles, check, clear, skip].forEach((b) => { b.disabled = true; });
      const said = chosen.map((t) => t.textContent).join(' ');
      speak(q.it).catch(() => {});
      answer(tokens(said).join(' ') === tokens(q.it).join(' '), q.it);
    };
    box.append(...prompt('Put the words in order', q.en), line, bank, h('div', { class: 'row' }, check, clear, skip));
  },
  speak(box, q, answer) {
    box.append(...prompt('Say this in Italian', q.en),
      h('div', { class: 'row' }, h('p', { class: 'hint', lang: 'it' }, q.it), playButton(q.it)));
    let done = false;
    const mic = micButton({
      onresult: (heard) => {
        if (done) return;
        done = true;
        mic.disabled = true;
        const result = compareSpeech(q.it, heard.text, heard.words);
        answer(result.score >= 0.8, q.it, '', speechResult(result));
      },
    });
    box.append(h('div', { class: 'row' }, mic, h('button', {
      type: 'button', class: 'quiet sm-btn',
      onclick: () => { if (!done) { done = true; mic.disabled = true; answer(false, q.it, 'Skipped.'); } },
    }, "Can't speak now")));
    mic.focus();
  },
};

// Runs the questions one by one. Missed ones come back once at the end when `retry` is on.
// Resolves to the share answered correctly the first time (or null if exited early).
export function runQuestions(root, questions, { retry = true, signal, grammar = null, title = null, onExit = null } = {}) {
  return new Promise((resolve) => {
    const queue = questions.map((q) => ({ q, first: true }));
    let right = 0;
    let streak = 0;
    let position = 0;
    let qAbort = new AbortController();

    signal?.addEventListener('abort', () => qAbort.abort(), { once: true });

    const cheatSheet = grammar
      ? h('details', { class: 'panel cheat-sheet' },
        h('summary', {}, h('span', { class: 'row' }, icon('book'), `Grammar reference: ${grammar.title}`), h('span', { class: 'hint' }, 'Peek')),
        h('div', { class: 'prose' }, grammarBlocks(grammar.lines)))
      : null;

    const next = () => {
      qAbort.abort();
      qAbort = new AbortController();
      stopSpeaking();
      if (signal?.aborted) return;
      if (position === queue.length) { resolve(right / questions.length); return; }
      const { q, first } = queue[position++];
      const bar = meter(position - 1, queue.length);
      const header = h('div', { class: 'between q-meta' },
        h('div', { class: 'row' },
          title ? h('span', { class: 'badge' }, title) : null,
          h('span', { class: 'hint' }, `${position} of ${queue.length}`),
          !first ? h('span', { class: 'badge amber' }, 'Reviewing missed') : null,
          streak >= 2 ? h('span', { class: 'badge green' }, icon('flame'), `${streak} in a row`) : null),
        onExit ? h('button', {
          type: 'button', class: 'quiet sm-btn',
          onclick: () => { qAbort.abort(); stopSpeaking(); resolve(null); onExit(); },
        }, icon('close'), 'Exit') : null);
      const box = h('section', { class: 'q-card anim-in' });
      const result = h('div', { class: 'result', role: 'status' });
      root.replaceChildren(header, bar, cheatSheet, box, result);
      types[q.type](box, q, (ok, solution, note, extra) => {
        if (ok) {
          streak++;
          if (first) right++;
        } else {
          streak = 0;
          if (first && retry) queue.push({ q, first: false });
        }
        const go = h('button', { type: 'button', class: 'primary', onclick: next }, 'Continue', h('kbd', {}, '↵'));
        result.className = `result anim-in ${ok ? 'good' : 'bad'}`;
        result.append(h('div', { class: 'result-body' },
          h('strong', {}, ok ? 'Correct!' : 'Not quite'),
          extra ?? null,
          h('p', { lang: 'it' }, solution),
          note ? h('p', { class: 'hint' }, note) : null), go);
        bar.set(position, queue.length);
        go.focus();
      }, qAbort.signal);
    };
    guard(async () => next())();
  });
}

export function choiceQuestion(word, pool) {
  const others = shuffle([...new Set(pool.map((w) => w.en))].filter((en) => en !== word.en)).slice(0, 3);
  return { type: 'choice', ...word, options: shuffle([word.en, ...others]) };
}

export function choiceItQuestion(word, pool) {
  const others = shuffle([...new Set(pool.map((w) => w.it))].filter((it) => it !== word.it)).slice(0, 3);
  return { type: 'choice_it', ...word, options: shuffle([word.it, ...others]) };
}

export function listenQuestion(word, pool) {
  const others = shuffle([...new Set(pool.map((w) => w.en))].filter((en) => en !== word.en)).slice(0, 3);
  return { type: 'listen_choice', ...word, options: shuffle([word.en, ...others]) };
}
