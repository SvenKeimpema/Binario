import { speak, stopSpeaking } from './audio.js';
import { checkTyped, compareSpeech, shuffle, tokens } from './text.js';
import {
  grammarBlocks,
  h,
  icon,
  lessonMicButton,
  lessonTopbar,
  mediaCard,
  openGrammarSheet,
  setLessonMode,
  speechResult,
  typedDiffNode,
} from './ui.js';

// Every question renders into `box` and optional `dock`, and calls answer(ok, solution, note, extra) once.

function maskHint(expected, revealedChars) {
  const words = expected.split(' ');
  return words.map((w) => {
    const clean = [...w];
    return clean.map((ch, i) => (i < revealedChars || /['’.,!?-]/.test(ch) ? ch : '_')).join('');
  }).join('   ');
}

function typed(box, dock, { expected, solution = expected, answer, label = 'Your answer', allowHint = true }) {
  let done = false;
  let hintLevel = 0;
  const input = h('input', {
    type: 'text',
    class: 'lesson-input',
    lang: 'it',
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
    placeholder: 'Type in Italian…',
    'aria-label': label,
  });
  const hintBox = h('div', { class: 'hint-box', hidden: true });
  const checkBtn = h('button', { type: 'submit', class: 'lesson-cta', disabled: true }, 'Check');

  const submitAnswer = () => {
    if (done || !input.value.trim()) return;
    const result = checkTyped(expected, input.value);
    const diff = result.ok ? null : typedDiffNode(expected, input.value);
    finish(result.ok, result.note, diff);
  };

  const finish = (ok, note, extra = null) => {
    if (done) return;
    done = true;
    input.disabled = true;
    checkBtn.disabled = true;
    accents.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    extras.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    answer(ok, solution, note, extra);
  };

  input.addEventListener('input', () => {
    checkBtn.disabled = !input.value.trim();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      submitAnswer();
    }
  });

  const accents = h('div', { class: 'accents' }, ['à', 'è', 'é', 'ì', 'ò', 'ù'].map((c) => h('button', {
    type: 'button',
    'aria-label': `Insert ${c}`,
    onclick: () => {
      input.setRangeText(c, input.selectionStart, input.selectionEnd, 'end');
      checkBtn.disabled = !input.value.trim();
      input.focus();
    },
  }, c)));

  const extras = h('div', { class: 'lesson-inline-actions' },
    allowHint ? h('button', {
      type: 'button',
      class: 'quiet sm-btn',
      onclick: () => {
        hintLevel++;
        hintBox.hidden = false;
        hintBox.textContent = maskHint(expected, hintLevel);
        input.focus();
      },
    }, icon('bulb'), 'Hint') : null,
    h('button', {
      type: 'button',
      class: 'quiet sm-btn',
      onclick: () => finish(false, 'Revealed — you will see this one again.'),
    }, "I don't know"));

  checkBtn.onclick = (e) => {
    e.preventDefault();
    submitAnswer();
  };

  box.append(h('div', { class: 'lesson-input-wrap' }, input, accents, hintBox, extras));
  dock.replaceChildren(checkBtn);
  setTimeout(() => input.focus(), 20);
}

const types = {
  intro(box, dock, q, advance, ctx) {
    const card = mediaCard({
      text: q.it,
      sceneKey: ctx.sceneKey,
      emblem: ctx.emblem,
      saved: Boolean(q.saved),
      signal: ctx.signal,
      autoPlay: true,
      onBookmark: ctx.onBookmark ? (wasSaved) => ctx.onBookmark(q, wasSaved) : null,
    });

    const go = h('button', {
      type: 'button',
      class: 'lesson-cta',
      onclick: () => advance(),
    }, q.cta || 'Continue');

    box.append(
      h('h2', { class: 'lesson-heading' }, q.heading || 'New word'),
      card,
      h('div', { class: 'lesson-intro-copy' },
        h('p', { class: 'lesson-intro-it', lang: 'it' }, q.it),
        h('p', { class: 'lesson-intro-en' }, q.en)));
    dock.replaceChildren(go);
    go.focus();

    window.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Enter' || e.key === 'ArrowRight') { e.preventDefault(); advance(); }
      else if (e.key.toLowerCase() === 'r') card.play();
    }, { signal: ctx.signal });
  },

  tip(box, dock, q, advance, ctx) {
    const go = h('button', {
      type: 'button',
      class: 'lesson-cta',
      onclick: () => advance(),
    }, q.cta || 'Got it, continue');

    box.append(
      h('h2', { class: 'lesson-heading' }, q.heading || 'Grammar tip'),
      h('section', { class: 'lesson-tip-card' },
        h('div', { class: 'lesson-tip-head' },
          h('span', { class: 'lesson-tip-ic' }, icon('bulb')),
          h('h3', {}, q.title)),
        h('div', { class: 'prose' }, grammarBlocks(q.lines, { playable: true })),
        h('p', { class: 'hint lesson-tip-foot' }, 'Tap any Italian example to hear it')));
    dock.replaceChildren(go);
    go.focus();

    window.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Enter' || e.key === 'ArrowRight') { e.preventDefault(); advance(); }
    }, { signal: ctx.signal });
  },

  choice(box, dock, q, answer, ctx) {
    let done = false;
    const card = mediaCard({
      text: q.it,
      sceneKey: ctx.sceneKey,
      emblem: ctx.emblem,
      compact: true,
      signal: ctx.signal,
      autoPlay: true,
    });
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
    const isShort = q.options.every((o) => o.length <= 24);
    const buttons = q.options.map((option, i) => h('button', {
      type: 'button',
      class: 'lesson-tile',
      onclick: () => pick(option),
    }, h('span', { class: 'tile-key' }, String(i + 1)), h('span', {}, option)));

    box.append(
      h('h2', { class: 'lesson-heading' }, 'What does this mean?'),
      card,
      h('p', { class: 'lesson-phrase', lang: 'it' }, q.it),
      h('div', { class: `lesson-tiles ${isShort ? 'grid-2' : 'stack'}` }, buttons));
    dock.replaceChildren();

    window.addEventListener('keydown', (e) => {
      if (done || e.metaKey || e.ctrlKey || e.altKey) return;
      const idx = Number(e.key) - 1;
      if (idx >= 0 && idx < q.options.length) { e.preventDefault(); pick(q.options[idx]); }
      else if (e.key.toLowerCase() === 'r') card.play();
    }, { signal: ctx.signal });
  },

  choice_it(box, dock, q, answer, ctx) {
    let done = false;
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
    const isShort = q.options.every((o) => o.length <= 24);
    const buttons = q.options.map((option, i) => h('button', {
      type: 'button',
      class: 'lesson-tile',
      onclick: () => pick(option),
    }, h('span', { class: 'tile-key' }, String(i + 1)), h('span', { lang: 'it' }, option)));

    box.append(
      h('h2', { class: 'lesson-heading' }, 'Choose the Italian.'),
      h('p', { class: 'lesson-phrase' }, q.en),
      h('div', { class: `lesson-tiles ${isShort ? 'grid-2' : 'stack'}` }, buttons));
    dock.replaceChildren();

    window.addEventListener('keydown', (e) => {
      if (done || e.metaKey || e.ctrlKey || e.altKey) return;
      const idx = Number(e.key) - 1;
      if (idx >= 0 && idx < q.options.length) { e.preventDefault(); pick(q.options[idx]); }
    }, { signal: ctx.signal });
  },

  listen_choice(box, dock, q, answer, ctx) {
    let done = false;
    const card = mediaCard({
      text: q.it,
      sceneKey: ctx.sceneKey,
      emblem: ctx.emblem,
      signal: ctx.signal,
      autoPlay: true,
    });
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
    const isShort = q.options.every((o) => o.length <= 24);
    const buttons = q.options.map((option, i) => h('button', {
      type: 'button',
      class: 'lesson-tile',
      onclick: () => pick(option),
    }, h('span', { class: 'tile-key' }, String(i + 1)), h('span', {}, option)));

    box.append(
      h('h2', { class: 'lesson-heading' }, 'Listen and choose.'),
      card,
      h('div', { class: `lesson-tiles ${isShort ? 'grid-2' : 'stack'}` }, buttons));
    dock.replaceChildren();

    window.addEventListener('keydown', (e) => {
      if (done || e.metaKey || e.ctrlKey || e.altKey) return;
      const idx = Number(e.key) - 1;
      if (idx >= 0 && idx < q.options.length) { e.preventDefault(); pick(q.options[idx]); }
      else if (e.key.toLowerCase() === 'r') card.play();
    }, { signal: ctx.signal });
  },

  // Say it from memory: only the English is shown, the Italian comes after the attempt.
  say(box, dock, q, answer) {
    let done = false;
    const result = h('div', { class: 'lesson-speak-phrase' });
    const finish = (...a) => {
      if (done) return;
      done = true;
      speak(q.it).catch(() => {});
      answer(...a);
    };
    const mic = lessonMicButton({
      label: 'Tap and say it in Italian',
      onresult: (heard) => {
        if (done) return;
        const match = compareSpeech(q.it, heard.text, heard.words);
        mic.setDisabled(true);
        result.replaceChildren(speechResult(match));
        finish(match.score >= 0.8, q.it, match.extra.length ? `Extra words: ${match.extra.join(' ')}` : '');
      },
    });
    const typeBtn = h('button', {
      type: 'button',
      class: 'quiet sm-btn',
      onclick: () => typed(box, dock, { expected: q.it, answer: finish }),
    }, 'Type it instead');
    const skipBtn = h('button', {
      type: 'button',
      class: 'quiet sm-btn',
      onclick: () => finish(false, q.it, 'Revealed — you will see this one again.'),
    }, "I don't know");

    box.append(
      h('h2', { class: 'lesson-heading' }, 'How do you say this in Italian?'),
      h('p', { class: 'lesson-phrase' }, q.en),
      result);
    dock.replaceChildren(h('div', { class: 'lesson-speak-dock' }, mic,
      h('div', { class: 'lesson-dock-sub' }, typeBtn, skipBtn)));
    mic.button.focus();
  },

  write(box, dock, q, answer) {
    box.append(
      h('h2', { class: 'lesson-heading' }, 'Write it in Italian.'),
      h('p', { class: 'lesson-phrase' }, q.en));
    typed(box, dock, {
      expected: q.it,
      allowHint: !q.cardId, // The answer sets the review date, so it has to come from memory.
      answer: (...a) => { speak(q.it).catch(() => {}); answer(...a); },
    });
  },

  cloze(box, dock, q, answer, ctx) {
    const full = (q.before + q.answer + q.after).replace(/' /g, "'");
    const blank = h('span', { class: 'lesson-blank', 'aria-label': 'missing word' }, '\u00a0');

    // Tile-based "Complete the sentence." (matches Busuu's fill-in-the-blank screen!)
    if (Array.isArray(q.options) && q.options.length >= 2) {
      let done = false;
      const card = mediaCard({
        text: full,
        sceneKey: ctx.sceneKey,
        emblem: ctx.emblem,
        signal: ctx.signal,
        autoPlay: true,
      });
      const pick = (option) => {
        if (done) return;
        done = true;
        blank.textContent = option;
        blank.classList.add('filled', option === q.answer ? 'right' : 'wrong');
        buttons.forEach((b, idx) => {
          b.disabled = true;
          if (q.options[idx] === q.answer) b.classList.add('right');
        });
        if (option !== q.answer) buttons[q.options.indexOf(option)].classList.add('wrong');
        answer(option === q.answer, full, q.en);
      };
      const buttons = q.options.map((option) => h('button', {
        type: 'button',
        class: 'lesson-chip-tile',
        lang: 'it',
        onclick: () => pick(option),
      }, option));

      box.append(
        h('h2', { class: 'lesson-heading' }, 'Complete the sentence.'),
        card,
        h('p', { class: 'lesson-cloze-line', lang: 'it' }, q.before, blank, q.after),
        h('p', { class: 'lesson-translation' }, q.en),
        h('div', { class: 'lesson-chip-bank' }, buttons));
      dock.replaceChildren();

      window.addEventListener('keydown', (e) => {
        if (done || e.metaKey || e.ctrlKey || e.altKey) return;
        const idx = Number(e.key) - 1;
        if (idx >= 0 && idx < q.options.length) { e.preventDefault(); pick(q.options[idx]); }
        else if (e.key.toLowerCase() === 'r') card.play();
      }, { signal: ctx.signal });
      return;
    }

    // Typed cloze
    box.append(
      h('h2', { class: 'lesson-heading' }, 'Complete the sentence.'),
      h('p', { class: 'lesson-cloze-line', lang: 'it' }, q.before, blank, q.after),
      h('p', { class: 'lesson-translation' }, q.en));
    typed(box, dock, {
      expected: q.answer,
      solution: full,
      answer: (ok, sol, note, extra) => {
        blank.textContent = q.answer;
        blank.classList.add('filled', ok ? 'right' : 'wrong');
        speak(full).catch(() => {});
        answer(ok, sol, note, extra);
      },
    });
  },

  dictation(box, dock, q, answer, ctx) {
    const card = mediaCard({
      text: q.it,
      sceneKey: ctx.sceneKey,
      emblem: ctx.emblem,
      signal: ctx.signal,
      autoPlay: true,
    });
    box.append(
      h('h2', { class: 'lesson-heading' }, 'Listen and write.'),
      card);
    typed(box, dock, {
      expected: q.it,
      answer: (ok, s, note, extra) => answer(ok, s, note || q.en, extra),
    });
    window.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT') return;
      if (e.key.toLowerCase() === 'r') card.play();
    }, { signal: ctx.signal });
  },

  order(box, dock, q, answer) {
    let done = false;
    const words = q.it.replace(/[.!?,;:]/g, '').trim().split(/\s+/);
    const chosen = [];
    const line = h('div', { class: 'lesson-order-line', 'aria-label': 'Your sentence', 'aria-live': 'polite' });
    const bank = h('div', { class: 'lesson-chip-bank' });
    const check = h('button', { type: 'button', class: 'lesson-cta', disabled: true }, 'Check');
    const clear = h('button', {
      type: 'button',
      class: 'quiet sm-btn',
      disabled: true,
      onclick: () => {
        while (chosen.length) bank.append(chosen.shift());
        check.disabled = true;
        clear.disabled = true;
      },
    }, 'Clear');
    const skip = h('button', {
      type: 'button',
      class: 'quiet sm-btn',
      onclick: () => {
        if (done) return;
        done = true;
        [...tiles, check, clear, skip].forEach((b) => { b.disabled = true; });
        speak(q.it).catch(() => {});
        answer(false, q.it, 'Revealed — you will see this one again.');
      },
    }, "I don't know");

    const tiles = shuffle(words).map((word) => {
      const tile = h('button', { type: 'button', class: 'lesson-chip-tile', lang: 'it' }, word);
      tile.onclick = () => {
        if (done) return;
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

    box.append(
      h('h2', { class: 'lesson-heading' }, 'Put the words in order.'),
      h('p', { class: 'lesson-phrase' }, q.en),
      line,
      bank,
      h('div', { class: 'lesson-inline-actions' }, clear, skip));
    dock.replaceChildren(check);
  },

  speak(box, dock, q, answer, ctx) {
    let done = false;
    const card = mediaCard({
      text: q.it,
      sceneKey: ctx.sceneKey,
      emblem: ctx.emblem,
      compact: true,
      signal: ctx.signal,
      autoPlay: true,
    });
    const phraseWrap = h('div', { class: 'lesson-speak-phrase' },
      h('p', { class: 'lesson-phrase', lang: 'it' }, q.it),
      h('p', { class: 'lesson-translation' }, q.en));

    const mic = lessonMicButton({
      label: 'Tap to speak',
      onresult: (heard) => {
        if (done) return;
        done = true;
        mic.setDisabled(true);
        const result = compareSpeech(q.it, heard.text, heard.words);
        // Transform the target phrase in-place into word-by-word pronunciation feedback!
        phraseWrap.replaceChildren(
          speechResult(result),
          h('p', { class: 'lesson-translation' }, `${Math.round(result.score * 100)}% understood · ${q.en}`));
        answer(result.score >= 0.8, q.it, result.extra.length ? `Extra words: ${result.extra.join(' ')}` : '');
      },
    });

    const skipBtn = h('button', {
      type: 'button',
      class: 'quiet sm-btn',
      onclick: () => {
        if (done) return;
        done = true;
        mic.setDisabled(true);
        answer(false, q.it, 'Skipped.');
      },
    }, "Can't speak now");

    box.append(
      h('h2', { class: 'lesson-heading' }, 'Say this out loud.'),
      card,
      phraseWrap);
    dock.replaceChildren(h('div', { class: 'lesson-speak-dock' }, mic, skipBtn));
    mic.button.focus();

    window.addEventListener('keydown', (e) => {
      if (done || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key.toLowerCase() === 'r') card.play();
    }, { signal: ctx.signal });
  },
};

// Runs the cards/questions one by one in a full-screen Busuu-style lesson shell.
// Supports ungraded teaching cards (`intro`, `tip`) mixed seamlessly with graded questions.
// Missed graded ones come back once at the end when `retry` is on.
// Cards marked `old` come from earlier lessons: they are practised, but don't count for the score.
// Resolves to the share of graded cards answered correctly the first time (or null if exited early).
export function runQuestions(root, questions, {
  retry = true,
  signal,
  grammar = null,
  title = null,
  sceneKey = 0,
  emblem = null,
  onBookmark = null,
  onExit = null,
  onAnswer = null,
} = {}) {
  return new Promise((resolve) => {
    const isTeaching = (q) => q.type === 'intro' || q.type === 'tip';
    const gradedTotal = questions.filter((q) => !isTeaching(q) && !q.old).length;
    const queue = questions.map((q) => ({ q, first: true }));
    let right = 0;
    let streak = 0;
    let position = 0;
    let qAbort = new AbortController();

    setLessonMode(true);
    const cleanup = () => {
      qAbort.abort();
      stopSpeaking();
      setLessonMode(false);
    };
    signal?.addEventListener('abort', cleanup, { once: true });

    const next = () => {
      qAbort.abort();
      qAbort = new AbortController();
      stopSpeaking();
      if (signal?.aborted) return;
      if (position === queue.length) {
        setLessonMode(false);
        resolve(gradedTotal > 0 ? right / gradedTotal : 1);
        return;
      }
      const { q, first } = queue[position++];
      const teaching = isTeaching(q);

      const menuItems = [
        grammar ? { icon: 'book', label: `Grammar: ${grammar.title}`, onclick: () => openGrammarSheet(grammar) } : null,
      ];

      const topbar = lessonTopbar({
        value: teaching ? position : position - 1,
        max: queue.length,
        signal: qAbort.signal,
        menuItems,
        onExit: () => {
          cleanup();
          resolve(null);
          onExit?.();
        },
      });

      const metaBadges = h('div', { class: 'lesson-submeta' },
        title ? h('span', { class: 'lesson-tag' }, title) : null,
        q.old ? h('span', { class: 'badge accent' }, icon('review'), 'From earlier') : null,
        !first ? h('span', { class: 'badge amber' }, 'Reviewing missed') : null,
        streak >= 2 ? h('span', { class: 'badge green' }, icon('flame'), `${streak} in a row`) : null);

      const box = h('div', { class: 'lesson-body anim-in' });
      const dock = h('div', { class: 'lesson-dock' });
      const screen = h('div', { class: 'lesson-screen' },
        topbar,
        metaBadges.childNodes.length ? metaBadges : null,
        box,
        dock);

      root.replaceChildren(screen);

      const ctx = { signal: qAbort.signal, sceneKey: sceneKey + position - 1, emblem, onBookmark };

      if (teaching) {
        types[q.type](box, dock, q, next, ctx);
        return;
      }

      types[q.type](box, dock, q, (ok, solution, note, extra) => {
        if (ok) {
          streak++;
          if (first && !q.old) right++;
        } else {
          streak = 0;
          if (first && retry) queue.push({ q, first: false });
        }
        onAnswer?.(q, ok);
        topbar.setProgress(position, queue.length);

        const go = h('button', {
          type: 'button',
          class: `lesson-cta ${ok ? 'good' : 'bad'}`,
          onclick: next,
        }, 'Continue');

        const feedback = h('div', { class: `lesson-feedback anim-in ${ok ? 'good' : 'bad'}`, role: 'status' },
          h('div', { class: 'lesson-feedback-head' },
            h('span', { class: 'lesson-feedback-ic' }, icon(ok ? 'check' : 'close')),
            h('strong', {}, ok ? 'Correct!' : 'Not quite')),
          extra ?? null,
          h('p', { class: 'lesson-feedback-sol', lang: 'it' }, solution),
          note ? h('p', { class: 'lesson-feedback-note' }, note) : null,
          go);

        dock.replaceChildren(feedback);
        go.focus();

        window.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.altKey) {
            e.preventDefault();
            next();
          }
        }, { signal: qAbort.signal });
      }, ctx);
    };

    next();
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

export function clozeChoiceQuestion(drill, pool) {
  const others = shuffle([...new Set(pool)].filter((a) => a && a.toLowerCase() !== drill.answer.toLowerCase())).slice(0, 3);
  return { type: 'cloze', ...drill, options: shuffle([drill.answer, ...others]) };
}
