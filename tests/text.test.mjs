import assert from 'node:assert/strict';
import test from 'node:test';
import { checkTyped, chunkItems, compareSpeech, diffTyped, normalize, numberToItalian, sameSentence, takeSentences } from '../static/js/text.js';

test('numbers are spelled the Italian way', () => {
  const cases = { 0: 'zero', 21: 'ventuno', 28: 'ventotto', 32: 'trentadue', 100: 'cento',
    265: 'duecentosessantacinque', 1265: 'milleduecentosessantacinque', 2020: 'duemilaventi' };
  for (const [n, word] of Object.entries(cases)) {
    assert.equal(numberToItalian(Number(n)), word);
  }
});

test('digits from the transcript match spelled-out numbers', () => {
  assert.equal(compareSpeech('Ho trentadue anni.', 'Ho 32 anni.').score, 1);
  assert.equal(compareSpeech('Sono le otto e mezza.', 'Sono le 8:30.').score, 1);
  assert.equal(compareSpeech('al terzo piano', 'al 3° piano').score, 1);
  assert.equal(normalize("Ho vent'anni"), normalize('Ho 20 anni'));
});

test('a repaired sentence must include the article', () => {
  assert.ok(sameSentence('Il caffè è buono.', 'il caffe è buono'));
  assert.ok(!sameSentence('Il caffè è buono.', 'caffè è buono'));
});

test('punctuation, case and apostrophe style do not matter', () => {
  assert.equal(compareSpeech("Com'è l'acqua?", 'com’è l’acqua').score, 1);
});

test('speech marks wrong, missing and extra words', () => {
  const wrong = compareSpeech('Ieri sono andato al mare', 'ieri ho andato al mare');
  assert.deepEqual(wrong.words[1], { word: 'sono', status: 'wrong', heard: 'ho' });
  assert.equal(wrong.score, 0.8);
  assert.equal(compareSpeech('Vorrei un caffè', 'vorrei caffè').words[1].status, 'missing');
  assert.deepEqual(compareSpeech('Vorrei un caffè', 'vorrei un bel caffè').extra, ['bel']);
  assert.equal(compareSpeech('Ciao', '').score, 0);
});

test('low confidence words are flagged as unclear', () => {
  const words = [{ word: 'gli', p: 0.2 }, { word: 'gnocchi.', p: 0.9 }];
  assert.deepEqual(compareSpeech('gli gnocchi', 'gli gnocchi.', words).words.map((w) => w.status), ['unclear', 'ok']);
});

test('typed answers forgive accents and a left-out article, not a wrong one', () => {
  assert.equal(checkTyped('il caffè', 'il caffe').ok, true);
  assert.equal(checkTyped('la casa', 'casa').ok, true);
  assert.equal(checkTyped('la casa', 'il casa').ok, false);
  assert.equal(checkTyped("l'acqua", 'acqua').ok, true);
  assert.equal(checkTyped('sono', 'siamo').ok, false);
  assert.equal(checkTyped('sono', '').ok, false);
});

test('sentences are cut from a stream only when complete', () => {
  assert.deepEqual(takeSentences('Ciao! Come stai? Io s'), { sentences: ['Ciao!', 'Come stai?'], rest: 'Io s' });
  assert.deepEqual(takeSentences('Ciao'), { sentences: [], rest: 'Ciao' });
});

test('chunkItems balances sets without tiny orphan chunks', () => {
  assert.deepEqual(chunkItems([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14], 5).map((c) => c.length), [5, 5, 4]);
  assert.deepEqual(chunkItems([1, 2, 3, 4, 5, 6], 5).map((c) => c.length), [3, 3]);
  assert.deepEqual(chunkItems([], 5), []);
});

test('diffTyped highlights wrong, missing, and extra words', () => {
  assert.deepEqual(diffTyped('Vorrei un caffè', 'vorrei una caffe'), [
    { text: 'Vorrei', status: 'ok' },
    { text: 'un', got: 'una', status: 'wrong' },
    { text: 'caffè', status: 'ok' },
  ]);
  assert.deepEqual(diffTyped('il mio amico', 'il amico')[1], { text: 'mio', status: 'missing' });
});
