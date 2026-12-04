import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ALPHABET,
  SPEEDRUN_MAIN_MAX_LETTERS,
  SPEEDRUN_MAIN_MIN_LETTERS,
  SPEEDRUN_PHRASE_COUNT,
  SPEEDRUN_TOTAL_LETTERS,
  applyDecodedKeyPress,
  countPhraseLetters,
  countSessionLetters,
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
import { extractGoogleFirstName, sanitizeLeaderboardPayload } from '../js/globalLeaderboard.js';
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

test('synthesizeSpeedrunPhrases produces 80-letter runs with first 4 phrases 15-20 letters (3-4 words) covering A-Z across 300 trials', () => {
  for (let i = 0; i < 300; i++) {
    const phrases = synthesizeSpeedrunPhrases();
    assert.equal(phrases.length, SPEEDRUN_PHRASE_COUNT);

    const check = validateSpeedrunPhrases(phrases.map((p) => p.plain));
    assert.equal(check.valid, true, check.reason);

    let firstFourLetters = 0;
    for (let idx = 0; idx < 4; idx++) {
      const phrase = phrases[idx];
      const words = phrase.plain.split(' ');
      assert.ok(
        words.length >= 3 && words.length <= 4,
        `Phrase ${idx + 1} expected 3-4 words, got ${words.length} ("${phrase.plain}")`
      );
      assert.ok(
        phrase.letterCount >= SPEEDRUN_MAIN_MIN_LETTERS &&
          phrase.letterCount <= SPEEDRUN_MAIN_MAX_LETTERS,
        `Phrase ${idx + 1} expected ${SPEEDRUN_MAIN_MIN_LETTERS}-${SPEEDRUN_MAIN_MAX_LETTERS} letters, got ${phrase.letterCount} ("${phrase.plain}")`
      );
      firstFourLetters += phrase.letterCount;
    }

    assert.equal(
      getAlphabetCoverage(phrases.slice(0, 4).map((p) => p.plain)).isComplete,
      true,
      'First 4 phrases must cover all 26 letters A-Z'
    );

    const finalPhrase = phrases[4];
    assert.equal(finalPhrase.letterCount, SPEEDRUN_TOTAL_LETTERS - firstFourLetters);
    const totalLetters = phrases.reduce((sum, p) => sum + p.letterCount, 0);
    assert.equal(totalLetters, SPEEDRUN_TOTAL_LETTERS);

    for (const phrase of phrases) {
      const words = phrase.plain.split(' ');
      assert.equal(new Set(words).size, words.length);
      for (const word of words) {
        assert.ok(DICTIONARY_SET.has(word), `Expected "${word}" to be in DICTIONARY_SET`);
      }
    }
  }
});

test('repairOrSynthesizeSpeedrunPhrases filters non-dictionary seeds and repairs into valid 80-letter A-Z runs', () => {
  const repaired = repairOrSynthesizeSpeedrunPhrases([
    { id: 'fake', plain: 'PLALKELT QUOTTU ZZZZ', cipher: encodeA1Z26('PLALKELT QUOTTU ZZZZ'), wordCount: 3, letterCount: 18 },
    { id: 'short', plain: 'BLUE SUN', cipher: encodeA1Z26('BLUE SUN'), wordCount: 2, letterCount: 7 },
    { id: 'valid-seed', plain: 'BRIGHT FALCON JUMP', cipher: encodeA1Z26('BRIGHT FALCON JUMP'), wordCount: 3, letterCount: 16 },
  ]);
  assert.equal(repaired.some((p) => p.plain.includes('PLALKELT')), false);
  const check = validateSpeedrunPhrases(repaired.map((p) => p.plain));
  assert.equal(check.valid, true, check.reason);
  const totalLetters = repaired.reduce((sum, p) => sum + p.letterCount, 0);
  assert.equal(totalLetters, SPEEDRUN_TOTAL_LETTERS);
  for (const phrase of repaired) {
    for (const word of phrase.plain.split(' ')) {
      assert.ok(DICTIONARY_SET.has(word), `Expected "${word}" to be in DICTIONARY_SET`);
    }
  }
});

test('validateSpeedrunPhrases and 1v1 raceClient helpers enforce 80-letter and first-4 A-Z rules', () => {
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

  // Reject missing Z in first 4 phrases even when total letters == 80 and phrase 5 has Z
  const missingZCheck = validateSpeedrunPhrases([
    'APPLE BAKER CABIN',
    'DELTA EAGLE FUDGE',
    'HYDRO JOKER MIXER',
    'QUACK SIGHT VOWEL',
    'ZEBRA FANCY PLUME WORD',
  ]);
  assert.equal(missingZCheck.valid, false);
  assert.match(missingZCheck.reason, /First 4 phrases missing letters: Z/);

  // Reject total letters != 80 even when first 4 cover A-Z and are 15-20 letters (3-4 words)
  const wrongTotalCheck = validateSpeedrunPhrases([
    'JUMPY VEXED WALTZ',
    'QUICK BROWN FOXES',
    'GHOSTLY FANCY DRIP',
    'BRAVE STONE CLOCK',
    'DELTA WORD',
  ]);
  assert.equal(wrongTotalCheck.valid, false);
  assert.match(wrongTotalCheck.reason, /Expected 80 total letters/);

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

test('countSessionLetters counts only decoded A-Z letters (80) excluding spaces', () => {
  const sample = [
    'PINKY SIZE JOVIAL',
    'LANDSCAPE BORE VOW SIX',
    'SUNLIGHT MARQUEE OFF',
    'MAKE MOUSE SEDIMENT',
    'THOU ZERO ROB',
  ];
  assert.equal(countPhraseLetters(sample[0]), 15);
  assert.equal(sample.reduce((sum, p) => sum + p.length, 0), 91);
  assert.equal(countSessionLetters(sample), SPEEDRUN_TOTAL_LETTERS);
  assert.equal(validateSpeedrunPhrases(sample).valid, true);

  const generated = synthesizeSpeedrunPhrases();
  assert.equal(countSessionLetters(generated), SPEEDRUN_TOTAL_LETTERS);
  assert.equal(
    countSessionLetters(generated.map((item) => ({ plain: item.plain }))),
    SPEEDRUN_TOTAL_LETTERS
  );
});

test('sanitizeLeaderboardPayload enforces uid, trimmed name, time bounds, and 80-letter rule', () => {
  const valid = sanitizeLeaderboardPayload({
    uid: 'user-abc',
    playerName: '  Cipher   King  ',
    elapsedMs: 40000,
    accuracy: 98.44,
    totalLetters: SPEEDRUN_TOTAL_LETTERS,
    mode: 'room',
  });
  assert.equal(valid.uid, 'user-abc');
  assert.equal(valid.playerName, 'Cipher King');
  assert.equal(valid.elapsedMs, 40000);
  assert.equal(valid.accuracy, 98.4);
  assert.equal(valid.charsPerSec, 2);
  assert.equal(valid.totalLetters, SPEEDRUN_TOTAL_LETTERS);
  assert.equal(valid.mode, 'room');
  assert.equal(valid.isPublic, true);

  assert.throws(() => sanitizeLeaderboardPayload({ uid: '', playerName: 'Ace', elapsedMs: 10000, accuracy: 100 }));
  assert.throws(() => sanitizeLeaderboardPayload({ uid: 'u1', playerName: '   ', elapsedMs: 10000, accuracy: 100 }));
  assert.throws(() => sanitizeLeaderboardPayload({ uid: 'u1', playerName: 'Ace', elapsedMs: 50, accuracy: 100 }));
  assert.throws(() =>
    sanitizeLeaderboardPayload({ uid: 'u1', playerName: 'Ace', elapsedMs: 25000, accuracy: 100, totalLetters: 91 })
  );
});

test('extractGoogleFirstName extracts non-editable first name with email fallback', () => {
  assert.equal(extractGoogleFirstName({ displayName: 'Vincent Hu', email: 'vhu@example.com' }), 'Vincent');
  assert.equal(extractGoogleFirstName({ displayName: '  Alice  Marie  Smith ', email: '' }), 'Alice');
  assert.equal(extractGoogleFirstName({ displayName: '', email: 'jordan.lee@example.com' }), 'Jordan');
  assert.equal(extractGoogleFirstName({ displayName: '', email: '' }), 'Player');
});
