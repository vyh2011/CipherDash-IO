import test from 'node:test';
import assert from 'node:assert/strict';
import { validateSpeedrunPhrases } from './a1z26.ts';
import {
  repairOrSynthesizeSpeedrunPhrases,
  synthesizeSpeedrunPhrases,
  synthesizeTrainPhrases,
} from './phraseSynthesizer.ts';

test('synthesizeTrainPhrases generates exact word counts across all difficulties', () => {
  const difficulties = ['beginner', 'intermediate', 'advanced'] as const;
  for (const difficulty of difficulties) {
    for (let wordCount = 1; wordCount <= 6; wordCount++) {
      const items = synthesizeTrainPhrases({ count: 5, wordCount, difficulty });
      assert.equal(items.length, 5);
      for (const item of items) {
        assert.equal(item.wordCount, wordCount);
        assert.match(item.plain, /^[A-Z ]+$/);
        assert.ok(item.cipher.includes('-') || wordCount > 1 || item.letterCount === 1);
      }
    }
  }
});

test('synthesizeTrainPhrases prioritizes requested weak focusLetters', () => {
  const items = synthesizeTrainPhrases({
    count: 5,
    wordCount: 2,
    difficulty: 'intermediate',
    focusLetters: ['Z', 'Q'],
  });
  assert.equal(items.length, 5);
  const combined = items.map((i) => i.plain).join(' ');
  assert.ok(combined.includes('Z') || combined.includes('Q'));
});

test('synthesizeSpeedrunPhrases produces valid 5-phrase 26-letter runs across 100 trials', () => {
  const sets = new Set<string>();
  for (let i = 0; i < 100; i++) {
    const phrases = synthesizeSpeedrunPhrases();
    const validation = validateSpeedrunPhrases(phrases.map((p) => p.plain));
    assert.equal(validation.valid, true, validation.reason);
    assert.equal(phrases.length, 5);
    sets.add(phrases.map((p) => p.plain).join('|'));
  }
  assert.ok(sets.size > 90, 'Speedrun phrases should be randomized across runs');
});

test('repairOrSynthesizeSpeedrunPhrases completes partial Gemini lists to 5 phrases covering A-Z', () => {
  const partial = [
    { id: '1', plain: 'RED SUN', cipher: '', wordCount: 2, letterCount: 6 },
    { id: '2', plain: 'BLUE CAT', cipher: '', wordCount: 2, letterCount: 7 },
  ];
  const repaired = repairOrSynthesizeSpeedrunPhrases(partial);
  const validation = validateSpeedrunPhrases(repaired.map((p) => p.plain));
  assert.equal(validation.valid, true, validation.reason);
  assert.equal(repaired.length, 5);
  const plains = repaired.map((p) => p.plain);
  assert.ok(plains.includes('RED SUN'));
  assert.ok(plains.includes('BLUE CAT'));
});
