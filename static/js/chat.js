import { api } from './api.js';
import { speak, speechQueue, stopSpeaking } from './audio.js';
import { sameSentence, takeSentences } from './text.js';
import { guard, h, icon, meter, micButton, playButton, toast } from './ui.js';

// A spoken conversation with the local AI.
// `setup` is { unit, level, topic, name, goal, targetTurns?, vocab?, nextHref?, nextLabel? }.
export function conversation(root, setup, options = {}) {
  const { signal, onturn = () => {}, onfinish } = options;
  const history = [];
  const corrections = [];
  let handsFree = false;
  let busy = false;
  let turns = 0;

  const turnBadge = setup.targetTurns
    ? h('span', { class: 'badge' }, `0 / ${setup.targetTurns} turns`)
    : h('span', { class: 'badge green' }, setup.level.toUpperCase());
  const progressBar = setup.targetTurns ? meter(0, setup.targetTurns) : null;

  const banner = h('div', { class: 'chat-banner' },
    h('div', { class: 'between' },
      h('div', {},
        h('div', { class: 'row' },
          h('strong', { lang: 'it' }, setup.name),
          h('span', { class: 'badge green' }, setup.level.toUpperCase())),
        setup.goal ? h('p', { class: 'hint' }, setup.goal) : null),
      turnBadge),
    progressBar);

  const vocabDrawer = setup.vocab?.length
    ? h('details', { class: 'panel cheat-sheet' },
      h('summary', {}, h('span', { class: 'row' }, icon('book'), 'Unit phrases & words'), h('span', { class: 'hint' }, 'Peek')),
      h('ul', { class: 'pairs' }, setup.vocab.map((p) => h('li', {}, playButton(p.it), h('span', { lang: 'it' }, p.it), h('span', { class: 'hint' }, p.en)))))
    : null;

  const log = h('div', { class: 'log', 'aria-live': 'polite', 'aria-label': 'Conversation' });
  const hintsBox = h('div', { class: 'hint-chips', hidden: true });
  const input = h('input', {
    type: 'text', lang: 'it', autocomplete: 'off', maxlength: 1000,
    placeholder: 'Type in Italian, or use the mic…', 'aria-label': 'Type a message',
  });
  const mic = micButton({ silence: 2400, onresult: (heard) => say(heard.text) });
  const hintBtn = h('button', {
    type: 'button', class: 'quiet sm-btn',
    onclick: guard(async () => {
      if (busy) return;
      hintBtn.disabled = true;
      hintsBox.hidden = false;
      hintsBox.replaceChildren(h('span', { class: 'hint' }, 'Thinking of natural replies…'));
      try {
        const { hints } = await api.hint({ unit: setup.unit, level: setup.level, topic: setup.topic ?? '', history });
        if (!hints.length) {
          hintsBox.replaceChildren(h('span', { class: 'hint' }, 'No suggestions right now. Try saying anything simple!'));
          return;
        }
        hintsBox.replaceChildren(
          h('div', { class: 'between' },
            h('span', { class: 'kind' }, 'Ideas you can say or tap'),
            h('button', { type: 'button', class: 'quiet sm-btn', onclick: () => { hintsBox.hidden = true; } }, 'Hide')),
          ...hints.map((item) => h('button', {
            type: 'button', class: 'hint-chip',
            onclick: () => {
              input.value = item.it;
              input.focus();
              speak(item.it).catch(() => {});
            },
          }, h('span', {}, h('strong', { lang: 'it' }, item.it), h('small', {}, item.en)), icon('play'))));
      } catch (error) {
        hintsBox.hidden = true;
        throw error;
      } finally {
        hintBtn.disabled = false;
      }
    }),
  }, icon('bulb'), 'Help me reply');

  const finish = h('button', { type: 'button', class: 'quiet sm-btn', onclick: () => summary() }, 'Finish');
  const controls = h('div', { class: 'controls' },
    hintsBox,
    h('div', { class: 'controls-main' },
      mic,
      h('form', {
        onsubmit: (event) => {
          event.preventDefault();
          const text = input.value.trim();
          if (!text || busy) return;
          input.value = '';
          say(text);
        },
      }, input, h('button', { type: 'submit', class: 'primary' }, 'Send'))),
    h('div', { class: 'controls-sub' },
      h('label', { class: 'check hint' }, h('input', { type: 'checkbox', onchange: (e) => { handsFree = e.target.checked; } }),
        'Hands-free (auto-listen after reply)'),
      h('div', { class: 'row' }, hintBtn, finish)));

  root.replaceChildren(h('div', { class: 'chat-shell' }, banner, vocabDrawer, log, controls));

  signal.addEventListener('abort', stopSpeaking, { once: true });
  const setBusy = (on) => { busy = on; mic.disabled = on; hintBtn.disabled = on; };
  const scroll = () => log.lastElementChild?.scrollIntoView({ block: 'end', behavior: 'smooth' });

  const updateTurns = () => {
    if (!setup.targetTurns) return;
    progressBar.set(turns, setup.targetTurns);
    if (turns >= setup.targetTurns) {
      turnBadge.className = 'badge green';
      turnBadge.textContent = `Complete (${turns} turns)`;
    } else {
      turnBadge.textContent = `${turns} / ${setup.targetTurns} turns`;
    }
  };

  const say = guard(async (text) => {
    if (busy) return;
    hintsBox.hidden = true;
    const question = history.at(-1)?.content ?? '';
    history.push({ role: 'user', content: text });
    const note = h('div', { class: 'note' });
    log.append(h('div', { class: 'turn me' }, h('p', { lang: 'it' }, text), note));
    turns++;
    updateTurns();
    onturn(turns);
    const { spoken } = await reply();
    checkSentence(text, question, note);
    if (await spoken && handsFree && !signal.aborted && !busy) mic.start();
  });

  // Streams the answer onto the page and speaks each sentence as soon as it is complete.
  async function reply() {
    setBusy(true);
    const bubble = h('p', { lang: 'it' }, '…');
    const turn = h('div', { class: 'turn them' }, h('span', { class: 'who' }, setup.name), bubble);
    log.append(turn);
    scroll();
    const queue = speechQueue();
    let text = '';
    let queued = 0;
    try {
      const response = await api.chat({ unit: setup.unit, level: setup.level, topic: setup.topic ?? '', history }, signal);
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      for (let part = await reader.read(); !part.done; part = await reader.read()) {
        text += part.value;
        bubble.textContent = text;
        const { sentences, rest } = takeSentences(text.slice(queued));
        sentences.forEach((s) => queue.add(s));
        queued = text.length - rest.length;
      }
      text = text.trim();
      if (!text) throw new Error('The AI gave no answer. Try again.');
      if (text.length > queued) queue.add(text.slice(queued).trim());
      history.push({ role: 'assistant', content: text });
      turn.replaceChildren(h('span', { class: 'who' }, setup.name), clickable(text), tools(text));
      scroll();
    } catch (error) {
      turn.remove();
      if (error.name !== 'AbortError' && history.at(-1)?.role === 'user') {
        log.append(h('button', { type: 'button', onclick: (e) => { e.target.remove(); guard(reply)(); } }, 'Try again'));
      }
      throw error;
    } finally {
      setBusy(false);
    }
    const finished = queue.finished().catch((error) => { toast(error.message); return false; });
    return { spoken: finished };
  }

  function tools(text) {
    const translation = h('p', { class: 'hint', hidden: true });
    const button = h('button', {
      type: 'button', class: 'quiet',
      onclick: guard(async () => {
        if (!translation.hidden) { translation.hidden = true; button.textContent = 'Translate'; return; }
        if (translation.textContent) { translation.hidden = false; button.textContent = 'Hide translation'; return; }
        button.disabled = true;
        try {
          translation.textContent = (await api.translate(text)).en;
          translation.hidden = false;
          button.textContent = 'Hide translation';
        } finally { button.disabled = false; }
      }),
    }, 'Translate');
    return h('div', { class: 'tools' },
      h('button', { type: 'button', class: 'quiet', onclick: guard(() => speak(text)) }, 'Replay'),
      h('button', { type: 'button', class: 'quiet', onclick: guard(() => speak(text, true)) }, 'Slower'),
      button, translation);
  }

  // Every word in a reply can be looked up and saved.
  function clickable(text) {
    return h('p', { lang: 'it' }, text.split(/([\p{L}]+['’]?)/u).filter(Boolean).map((part) => (/\p{L}/u.test(part)
      ? h('button', { type: 'button', class: 'lookup', onclick: (e) => lookup(e.currentTarget, part, text) }, part)
      : part)));
  }

  const lookup = guard(async (anchor, word, sentence) => {
    const holder = anchor.closest('.turn');
    holder.querySelector('.entry')?.remove();
    const entry = h('div', { class: 'entry', role: 'status' }, 'Looking up…');
    holder.append(entry);
    try {
      const found = await api.lookup(word, sentence);
      const save = h('button', {
        type: 'button', class: 'sm-btn',
        onclick: guard(async () => {
          const { added } = await api.addCards([found], setup.unit ?? null, 'chat');
          save.replaceWith(h('span', { class: 'hint' }, added ? 'Saved!' : 'Already saved'));
        }),
      }, 'Save word');
      entry.replaceChildren(
        playButton(found.it),
        h('strong', { lang: 'it' }, found.it),
        h('span', {}, `— ${found.en}`),
        save);
    } catch (error) {
      entry.remove();
      throw error;
    }
  });

  async function checkSentence(text, question, note) {
    note.textContent = 'Checking your Italian…';
    try {
      const result = await api.feedback(text, question);
      if (!result.has_errors) { note.replaceChildren(h('span', { class: 'fine' }, '✓ Natural Italian')); return; }
      const entry = { text, fixed: false, ...result };
      corrections.push(entry);
      selfCorrect(entry, note);
    } catch {
      note.textContent = 'Could not check this sentence.';
    }
  }

  // Points at the mistake and lets the learner repair it before showing the answer.
  function selfCorrect(entry, note) {
    const spots = entry.notes.map((n) => n.wrong).filter(Boolean);
    const attempt = h('input', {
      type: 'text', lang: 'it', autocomplete: 'off', maxlength: 1000, value: entry.text,
      'aria-label': 'Your corrected sentence',
    });
    const show = (said) => {
      entry.fixed = said !== undefined && sameSentence(said, entry.corrected);
      note.replaceChildren(...[
        entry.fixed ? h('p', { class: 'fine', role: 'status' }, '✓ You fixed it yourself') : null,
        correction(entry),
      ].filter(Boolean));
    };
    note.replaceChildren(h('form', {
      class: 'self-correct',
      onsubmit: (event) => {
        event.preventDefault();
        if (attempt.value.trim()) show(attempt.value);
      },
    },
    h('p', {}, spots.length ? 'Nearly! Look again at: ' : 'Nearly! Something is missing. Can you fix it?',
      spots.flatMap((spot, i) => [i ? ', ' : '', h('b', { lang: 'it' }, spot)])),
    attempt,
    h('div', { class: 'row' },
      h('button', { type: 'submit', class: 'sm-btn' }, 'Check my fix'),
      h('button', { type: 'button', class: 'quiet sm-btn', onclick: () => show() }, 'Show correction'))));
    note.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  // Corrected sentences go into Review, so the same mistake comes up again in a few days.
  const saveCorrections = () => {
    const button = h('button', {
      type: 'button',
      onclick: guard(async () => {
        button.disabled = true;
        try {
          const words = [];
          for (const { corrected } of corrections) {
            if (corrected.length > 200) continue;
            const { en } = await api.translate(corrected);
            words.push({ it: corrected, en: en.slice(0, 200) });
          }
          if (!words.length) throw new Error('These sentences are too long for a review card.');
          await api.addCards(words, setup.unit ?? null, 'chat', true);
          button.replaceWith(h('span', { class: 'badge green' }, 'Saved to Review'));
        } finally { button.disabled = false; }
      }),
    }, icon('review'), 'Add these to Review');
    return button;
  };

  const correction = (result, withAudio = false) => h('div', { class: 'correction' },
    h('div', { class: 'row' },
      withAudio ? playButton(result.corrected) : null,
      h('p', { lang: 'it' }, result.corrected)),
    h('ul', {}, result.notes.map((n) => h('li', {}, h('s', { lang: 'it' }, n.wrong), ' → ', h('b', { lang: 'it' }, n.right), ` — ${n.why}`))));

  function summary() {
    stopSpeaking();
    onfinish?.(turns);
    const again = corrections.map((c) => h('li', {},
      h('p', { class: 'hint', lang: 'it' }, `You said: ${c.text}`),
      c.fixed ? h('p', { class: 'fine' }, '✓ You fixed it yourself') : null,
      correction(c, true)));
    root.replaceChildren(h('section', { class: 'panel' },
      h('h2', {}, turns ? `Great session — ${turns} ${turns === 1 ? 'turn' : 'turns'}` : 'Conversation ended'),
      corrections.length
        ? [h('p', {}, 'Listen to these corrected sentences and say them out loud once more:'), h('ul', { class: 'plain' }, again), saveCorrections()]
        : h('p', {}, turns ? 'Zero grammar corrections this time!' : 'Start again whenever you like.'),
      turns ? h('p', { class: 'hint' }, 'Having the same conversation again makes you more fluent: the ideas are ready, so you can focus on the Italian.') : null,
      h('div', { class: 'row' },
        turns ? h('button', { type: 'button', onclick: () => conversation(root, setup, options) }, icon('refresh'), 'Talk it through again') : null,
        setup.nextHref ? h('a', { class: 'button primary', href: setup.nextHref }, setup.nextLabel ?? 'Next unit', icon('arrowRight')) : null,
        h('a', { class: setup.nextHref ? 'button' : 'button primary', href: '#/' }, 'Back to the path'))));
  }

  guard(async () => {
    const { spoken } = await reply();
    if (await spoken && handsFree && !signal.aborted && !busy) mic.start();
  })();
}
