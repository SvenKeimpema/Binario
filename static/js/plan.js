// What to practise, and when. No DOM in here.
import { shuffle } from './text.js';

// How many units back a lesson reaches for old grammar. Widening gaps, so every rule returns
// several times, further apart each time.
const LOOK_BACK = [1, 3, 8];

// The order of steps for a few new words: meet it, recognise it after something else came in
// between, then produce it from memory. Returns [{ step: 'intro' | 'recognise' | 'produce', item }].
export function wordSteps(items) {
  const steps = [];
  items.forEach((item, i) => {
    steps.push({ step: 'intro', item });
    if (i >= 1) steps.push({ step: 'recognise', item: items[i - 1] });
    if (i >= 3) steps.push({ step: 'produce', item: items[i - 3] });
  });
  if (items.length) steps.push({ step: 'recognise', item: items.at(-1) });
  items.slice(Math.max(0, items.length - 3)).forEach((item) => steps.push({ step: 'produce', item }));
  return steps;
}

// Gap sentences from earlier units to mix into the lesson of units[index], a different sentence
// each time a unit returns. `studied` leaves out units the learner hasn't done.
export function oldDrills(units, index, studied = () => true) {
  return LOOK_BACK.flatMap((back, i) => {
    const unit = units[index - back];
    return unit && studied(unit) ? [unit.drills[i % unit.drills.length]] : [];
  });
}

// Puts `extra` between the items of `list`, never first and as evenly as possible.
export function spread(list, extra) {
  const out = [...list];
  extra.forEach((item, i) => {
    const at = Math.round(((i + 1) * list.length) / (extra.length + 1));
    out.splice(Math.max(1, at) + i, 0, item);
  });
  return out;
}

// Words that are due, for the start of a lesson: the most overdue first, without the lesson's own.
export function warmUpCards(cards, today, lessonWords, count = 2) {
  const own = new Set(lessonWords.map((w) => w.it.toLowerCase()));
  return cards
    .filter((c) => c.due <= today && !own.has(c.it.toLowerCase()))
    .sort((a, b) => a.due.localeCompare(b.due))
    .slice(0, count);
}

// Review style for one card: recognise it while it is fragile, produce it once it has stuck.
export const reviewStyle = (card) => (card.reps >= 1 ? 'type' : 'flip-it');

// A review session, oldest due date first, so a backlog can't hide the words closest to forgotten.
export const pickReviews = (cards, count) =>
  shuffle([...cards].sort((a, b) => a.due.localeCompare(b.due)).slice(0, count));
