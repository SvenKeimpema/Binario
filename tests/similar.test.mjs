import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { relatedMeanings, setMeaningLanguage, similarItalian, similarMeanings } from '../static/js/similar.js';

const read = (name) => readFileSync(new URL(`../content/${name}`, import.meta.url), 'utf8').replace(/\r/g, '');
const levels = ['a1', 'a2', 'b1', 'b2'].map((level) => {
  const text = read(`${level}.txt`);
  return [...text.matchAll(/^words:\n([\s\S]*?)^phrases:/gm)].flatMap((m) => m[1].trim().split('\n'))
    .map((line) => { const [it, en] = line.split(' = '); return { it, en }; });
});

test('every course word has three wrong answers close in meaning', () => {
  const missing = levels.flat().filter((w) => relatedMeanings(w.en).length < 3).map((w) => w.en);
  assert.deepEqual(missing, []);
});

test('buonasera is offered with other greetings', () => {
  const word = { it: 'buonasera', en: 'good evening' };
  const greetings = ['good morning, good day', 'good night', 'goodbye', 'see you tomorrow'];
  for (const en of similarMeanings(word, levels[0])) assert.ok(greetings.includes(en), en);
  const italian = similarItalian(word, levels[0]);
  assert.ok(italian.includes('buongiorno') && italian.includes('arrivederci'));
});

test('options are distinct and never include the answer', () => {
  for (const pool of levels) {
    for (const word of pool) {
      for (const [options, right] of [[similarMeanings(word, pool), word.en], [similarItalian(word, pool), word.it]]) {
        assert.equal(new Set([right, ...options]).size, 4, word.it);
      }
    }
  }
});

test('Dutch meanings get Dutch wrong answers', (t) => {
  setMeaningLanguage('nl');
  t.after(() => setMeaningLanguage('en'));
  const dutch = ['a1', 'a2', 'b1', 'b2'].map((level, i) => {
    const meanings = new Map(read(`nl/${level}.txt`).split('\n').map((line) => line.split(' = ')));
    return levels[i].map((w) => ({ it: w.it, en: meanings.get(w.it) }));
  });
  assert.deepEqual(dutch.flat().filter((w) => relatedMeanings(w.en).length < 3).map((w) => w.en), []);
  for (const pool of dutch) {
    for (const word of pool) {
      for (const [options, right] of [[similarMeanings(word, pool), word.en], [similarItalian(word, pool), word.it]]) {
        assert.equal(new Set([right, ...options]).size, 4, word.it);
      }
    }
  }
  const greetings = ['goedemorgen, goedendag', 'goedenacht', 'tot ziens', 'tot morgen'];
  for (const nl of similarMeanings({ it: 'buonasera', en: 'goedenavond' }, dutch[0])) assert.ok(greetings.includes(nl), nl);
});

test('words without a group prefer options that look alike', () => {
  const pool = [{ it: 'a', en: 'Where is the station?' }, { it: 'b', en: 'I like coffee.' }, { it: 'c', en: 'We are tired.' }];
  assert.equal(similarMeanings({ it: 'd', en: 'Where is the hotel?' }, pool, 1)[0], 'Where is the station?');
});
