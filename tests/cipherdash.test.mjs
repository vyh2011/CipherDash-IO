import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ALPHABET,
  SPEEDRUN_PHRASE_COUNT,
  applyDecodedKeyPress,
  decodeA1Z26,
  encodeA1Z26,
  evaluateAnswerProgress,
  evaluateArcadeKeystroke,
  formatStopwatch,
  getAlphabetCoverage,
  letterToNumber,
  numberToLetter,
  parseCipherWords,
  pickNextTrainingLetter,
  validateSpeedrunPhrases,
} from '../js/a1z26.js';
import {
  ALL_DICTIONARY_WORDS,
  CLEAN_ADVANCED_WORDS,
  CLEAN_BEGINNER_WORDS,
  CLEAN_INTERMEDIATE_WORDS,
  DICTIONARY_SET,
} from '../js/dictionary.js';
import {
  generateRoomCode,
  normalizeRoomCode,
  sanitizePlayerHandle,
  validateRemoteRacePhrases,
} from '../js/raceClient.js';
import {
  repairOrSynthesizeSpeedrunPhrases,
  synthesizeSpeedrunPhrases,
  synthesizeTrainPhrases,
} from '../js/wordGenerator.js';

test('letterToNumber and numberToLetter round-trip across A-Z', () => {
  for (let i = 0; i < ALPHABET.length; i++) {
    const ch = ALPHABET[i];
    assert.equal(letterToNumber(ch), i + 1);
    assert.equal(letterToNumber(ch.toLowerCase()), i + 1);
    assert.equal(numberToLetter(i + 1), ch);
  }
  assert.equal(letterToNumber('1'), null);
  assert.equal(numberToLetter(0), null);
  assert.equal(numberToLetter(27), null);
});

test('encodeA1Z26 and decodeA1Z26 round-trip phrases', () => {
  const encoded = encodeA1Z26('CAT DOG');
  assert.equal(encoded, '3 - 1 - 20  /  4 - 15 - 7');
  assert.equal(decodeA1Z26(encoded), 'CAT DOG');
});

test('parseCipherWords produces accurate character indices', () => {
  const words = parseCipherWords('CAT DOG');
  assert.equal(words.length, 2);
  assert.deepEqual(
    words[0].letters.map((l) => [l.letter, l.num, l.charIndex]),
    [
      ['C', 3, 0],
      ['A', 1, 1],
      ['T', 20, 2],
    ]
  );
  assert.deepEqual(
    words[1].letters.map((l) => [l.letter, l.num, l.charIndex]),
    [
      ['D', 4, 4],
      ['O', 15, 5],
      ['G', 7, 6],
    ]
  );
});

test('evaluateAnswerProgress and applyDecodedKeyPress work accurately', () => {
  assert.equal(evaluateAnswerProgress('CAT DOG', 'CAT DOG').isExactMatch, true);
  assert.equal(evaluateAnswerProgress('CAT DOG', 'CAX').mismatchIndex, 2);
  let input = '';
  for (const k of ['c', 'a', 't', ' ', 'd']) {
    input = applyDecodedKeyPress(input, k, 'CAT DOG');
  }
  assert.equal(input, 'CAT D');
  input = applyDecodedKeyPress(input, 'Backspace', 'CAT DOG');
  assert.equal(input, 'CAT ');
});

test('evaluateArcadeKeystroke handles drops, rejections, and autoSkipSpace', () => {
  const ok1 = evaluateArcadeKeystroke('CAT DOG', 'CA', 't');
  assert.equal(ok1.accepted, true);
  assert.equal(ok1.nextMatchedInput, 'CAT');

  const needSpace = evaluateArcadeKeystroke('CAT DOG', 'CAT', 'd');
  assert.equal(needSpace.accepted, false);
  assert.equal(needSpace.reason, 'need_space');
  assert.equal(needSpace.rejectedAtCharIndex, 4);

  const autoSpace = evaluateArcadeKeystroke('CAT DOG', 'CAT', 'd', { autoSkipSpace: true });
  assert.equal(autoSpace.accepted, true);
  assert.equal(autoSpace.nextMatchedInput, 'CAT D');

  const done = evaluateArcadeKeystroke('CAT', 'CA', 't');
  assert.equal(done.isExactMatch, true);
});

test('formatStopwatch and pickNextTrainingLetter behave deterministically', () => {
  assert.equal(formatStopwatch(0), '00:00.00');
  assert.equal(formatStopwatch(65432), '01:05.43');
  const next = pickNextTrainingLetter({ range: 'landmarks', previousLetter: 'A', rng: () => 0 });
  assert.equal(next, 'E');
});

test('curated English dictionary contains valid A-Z words and full alphabet coverage', () => {
  assert.ok(ALL_DICTIONARY_WORDS.length >= 1000);
  for (const word of ALL_DICTIONARY_WORDS) {
    assert.ok(/^[A-Z]{2,14}$/.test(word), `Invalid dictionary entry: ${word}`);
  }
  for (const tier of [CLEAN_BEGINNER_WORDS, CLEAN_INTERMEDIATE_WORDS, CLEAN_ADVANCED_WORDS]) {
    const coverage = getAlphabetCoverage(tier);
    assert.equal(coverage.isComplete, true, `Missing letters in tier: ${coverage.missing.join(',')}`);
  }
});

test('synthesizeTrainPhrases generates unrelated verified dictionary words across all difficulties', () => {
  for (const difficulty of ['beginner', 'intermediate', 'advanced']) {
    for (let wordCount = 1; wordCount <= 6; wordCount++) {
      const batch = synthesizeTrainPhrases({ count: 5, wordCount, difficulty });
      assert.equal(batch.length, 5);
      for (const item of batch) {
        assert.equal(item.wordCount, wordCount);
        assert.equal(decodeA1Z26(item.cipher), item.plain);
        const words = item.plain.split(' ');
        assert.equal(new Set(words).size, words.length);
        for (const word of words) {
          assert.ok(DICTIONARY_SET.has(word), `Expected "${word}" to be in DICTIONARY_SET`);
        }
      }
    }
  }
});

test('synthesizeSpeedrunPhrases produces valid 5-phrase 26-letter dictionary runs across 100 trials', () => {
  for (let i = 0; i < 100; i++) {
    const phrases = synthesizeSpeedrunPhrases();
    assert.equal(phrases.length, SPEEDRUN_PHRASE_COUNT);
    const check = validateSpeedrunPhrases(phrases.map((p) => p.plain));
    assert.equal(check.valid, true, check.reason);
    assert.equal(getAlphabetCoverage(phrases.map((p) => p.plain)).isComplete, true);
    for (const phrase of phrases) {
      const words = phrase.plain.split(' ');
      assert.equal(new Set(words).size, words.length);
      for (const word of words) {
        assert.ok(DICTIONARY_SET.has(word), `Expected "${word}" to be in DICTIONARY_SET`);
      }
    }
  }
});

test('repairOrSynthesizeSpeedrunPhrases filters non-dictionary words and completes 5 phrases covering A-Z', () => {
  const repaired = repairOrSynthesizeSpeedrunPhrases([
    { id: 'fake', plain: 'PLALKELT QUOTTU', cipher: encodeA1Z26('PLALKELT QUOTTU'), wordCount: 2, letterCount: 14 },
    { id: 'g1', plain: 'BLUE SUN', cipher: encodeA1Z26('BLUE SUN'), wordCount: 2, letterCount: 7 },
  ]);
  assert.equal(repaired.some((p) => p.plain.includes('PLALKELT')), false);
  const check = validateSpeedrunPhrases(repaired.map((p) => p.plain));
  assert.equal(check.valid, true, check.reason);
  for (const phrase of repaired) {
    for (const word of phrase.plain.split(' ')) {
      assert.ok(DICTIONARY_SET.has(word), `Expected "${word}" to be in DICTIONARY_SET`);
    }
  }
});

test('1v1 raceClient helpers normalize room codes, sanitize handles, and validate synced phrases', () => {
  assert.equal(normalizeRoomCode(' ab-9*2k! '), 'AB92K');
  assert.equal(normalizeRoomCode('abcdefghij'), 'ABCDEF');
  assert.equal(sanitizePlayerHandle('   ', 'Host'), 'Host');
  assert.equal(sanitizePlayerHandle('  <Alex>  ', 'Host'), '<Alex>');

  for (let i = 0; i < 20; i++) {
    const code = generateRoomCode();
    assert.match(code, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
  }

  const phrases = synthesizeSpeedrunPhrases();
  const validated = validateRemoteRacePhrases(phrases);
  assert.ok(validated);
  assert.equal(validated.length, SPEEDRUN_PHRASE_COUNT);
  assert.equal(validated[0].plain, phrases[0].plain);

  assert.equal(validateRemoteRacePhrases([]), null);
  assert.equal(validateRemoteRacePhrases(phrases.slice(0, 4)), null);
  assert.equal(
    validateRemoteRacePhrases([
      { plain: 'CAT DOG' },
      { plain: 'BLUE SUN' },
      { plain: 'RED HAT' },
      { plain: 'GREEN FOX' },
      { plain: 'BIG OWL' },
    ]),
    null
  );
});
