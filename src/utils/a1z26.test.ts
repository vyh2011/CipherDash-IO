import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALPHABET,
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
} from './a1z26';

test('letterToNumber and numberToLetter round-trip across A-Z', () => {
  assert.equal(ALPHABET.length, 26);
  ALPHABET.forEach((letter, idx) => {
    const num = idx + 1;
    assert.equal(letterToNumber(letter), num);
    assert.equal(letterToNumber(letter.toLowerCase()), num);
    assert.equal(numberToLetter(num), letter);
  });
  assert.equal(letterToNumber('1'), null);
  assert.equal(numberToLetter(0), null);
  assert.equal(numberToLetter(27), null);
});

test('encodeA1Z26 formats phrases with # - # - #  /  # - # - #', () => {
  assert.equal(encodeA1Z26('cat dog'), '3 - 1 - 20  /  4 - 15 - 7');
  assert.equal(encodeA1Z26('  hello,   world! '), '8 - 5 - 12 - 12 - 15  /  23 - 15 - 18 - 12 - 4');
  assert.equal(decodeA1Z26('3 - 1 - 20  /  4 - 15 - 7'), 'CAT DOG');
});

test('parseCipherWords produces accurate character indices', () => {
  const words = parseCipherWords('HI BY');
  assert.equal(words.length, 2);
  assert.equal(words[0].cipherText, '8 - 9');
  assert.equal(words[0].letters[0].charIndex, 0);
  assert.equal(words[0].letters[1].charIndex, 1);
  // index 2 is space
  assert.equal(words[1].letters[0].charIndex, 3);
  assert.equal(words[1].letters[1].charIndex, 4);
});

test('evaluateAnswerProgress tracks exact match, prefix, and mismatch', () => {
  const partial = evaluateAnswerProgress('CAT DOG', 'cat ');
  assert.equal(partial.isExactMatch, false);
  assert.equal(partial.hasMismatch, false);
  assert.equal(partial.matchedChars, 4);
  assert.equal(partial.nextExpectedChar, 'D');

  const wrong = evaluateAnswerProgress('CAT DOG', 'CAX');
  assert.equal(wrong.isExactMatch, false);
  assert.equal(wrong.hasMismatch, true);
  assert.equal(wrong.mismatchIndex, 2);

  const exact = evaluateAnswerProgress('CAT DOG', 'cat dog');
  assert.equal(exact.isExactMatch, true);
  assert.equal(exact.hasMismatch, false);
  assert.equal(exact.nextExpectedChar, null);
});

test('getAlphabetCoverage and validateSpeedrunPhrases verify 5 phrases and A-Z coverage', () => {
  const fivePhrases = [
    'QUICK BROWN FOX JUMPS',
    'OVER THE LAZY DOG',
    'VIVID JAZZ NOTES ECHO',
    'WARM COZY XENON LIGHT',
    'PACK MY BOX KETTLE',
  ];
  const coverage = getAlphabetCoverage(fivePhrases);
  assert.equal(coverage.coveredCount, 26);
  assert.equal(coverage.isComplete, true);

  const validation = validateSpeedrunPhrases(fivePhrases);
  assert.equal(validation.valid, true);

  const missingZ = validateSpeedrunPhrases(fivePhrases.map((p) => p.replace(/Z/g, 'S')));
  assert.equal(missingZ.valid, false);
  assert.deepEqual(missingZ.missingLetters, ['Z']);

  const badLength = validateSpeedrunPhrases([...fivePhrases.slice(0, 4), 'SINGLE']);
  assert.equal(badLength.valid, false);

  const wrongCount = validateSpeedrunPhrases(fivePhrases.slice(0, 4));
  assert.equal(wrongCount.valid, false);
});

test('formatStopwatch formats milliseconds into MM:SS.cc', () => {
  assert.equal(formatStopwatch(0), '00:00.00');
  assert.equal(formatStopwatch(42189), '00:42.18');
  assert.equal(formatStopwatch(125040), '02:05.04');
});

test('pickNextTrainingLetter respects ranges and avoids immediate repeats', () => {
  const chosen = pickNextTrainingLetter({
    range: '1-13',
    previousLetter: 'A',
    rng: () => 0,
  });
  assert.equal(chosen, 'B');
});

test('applyDecodedKeyPress handles letters, single spaces, backspace, bounds, and non-letter keys', () => {
  const target = 'CAT DOG';
  let value = '';

  // Ignores leading space and non-letter keys
  value = applyDecodedKeyPress(value, ' ', target);
  assert.equal(value, '');
  value = applyDecodedKeyPress(value, 'Enter', target);
  assert.equal(value, '');
  value = applyDecodedKeyPress(value, '1', target);
  assert.equal(value, '');

  // Accepts lowercase/uppercase letters
  value = applyDecodedKeyPress(value, 'c', target);
  value = applyDecodedKeyPress(value, 'a', target);
  value = applyDecodedKeyPress(value, 'T', target);
  assert.equal(value, 'CAT');

  // Accepts one space between words, ignores double space
  value = applyDecodedKeyPress(value, ' ', target);
  assert.equal(value, 'CAT ');
  value = applyDecodedKeyPress(value, ' ', target);
  assert.equal(value, 'CAT ');

  // Handles typo and Backspace recovery
  value = applyDecodedKeyPress(value, 'x', target);
  assert.equal(value, 'CAT X');
  value = applyDecodedKeyPress(value, 'Backspace', target);
  assert.equal(value, 'CAT ');

  // Completes phrase and stops at target length
  value = applyDecodedKeyPress(value, 'd', target);
  value = applyDecodedKeyPress(value, 'o', target);
  value = applyDecodedKeyPress(value, 'g', target);
  assert.equal(value, 'CAT DOG');
  value = applyDecodedKeyPress(value, 's', target);
  assert.equal(value, 'CAT DOG');
});

test('evaluateArcadeKeystroke accepts matching drops, rejects wrong keys with slot index, and supports autoSkipSpace', () => {
  const target = 'CAT DOG';

  // Correct first letter
  const r1 = evaluateArcadeKeystroke(target, '', 'c');
  assert.equal(r1.accepted, true);
  assert.equal(r1.nextMatchedInput, 'C');

  // Wrong letter gets rejected without advancing matchedInput
  const r2 = evaluateArcadeKeystroke(target, 'C', 'z');
  assert.equal(r2.accepted, false);
  assert.equal(r2.nextMatchedInput, 'C');
  assert.equal(r2.rejectedAtCharIndex, 1);
  assert.equal(r2.expectedChar, 'A');
  assert.equal(r2.reason, 'wrong_letter');

  // Missing space between words rejects on next slot with need_space
  const rNeedSpace = evaluateArcadeKeystroke(target, 'CAT', 'd');
  assert.equal(rNeedSpace.accepted, false);
  assert.equal(rNeedSpace.reason, 'need_space');
  assert.equal(rNeedSpace.rejectedAtCharIndex, 4);

  // autoSkipSpace bridges the space when enabled
  const rAutoSpace = evaluateArcadeKeystroke(target, 'CAT', 'd', { autoSkipSpace: true });
  assert.equal(rAutoSpace.accepted, true);
  assert.equal(rAutoSpace.nextMatchedInput, 'CAT D');

  // Backspace steps back cleanly
  const rBack = evaluateArcadeKeystroke(target, 'CAT D', 'Backspace');
  assert.equal(rBack.accepted, true);
  assert.equal(rBack.nextMatchedInput, 'CAT ');

  // Final letter triggers exact match
  const rFinal = evaluateArcadeKeystroke(target, 'CAT DO', 'g');
  assert.equal(rFinal.accepted, true);
  assert.equal(rFinal.isExactMatch, true);
  assert.equal(rFinal.nextMatchedInput, 'CAT DOG');
});
