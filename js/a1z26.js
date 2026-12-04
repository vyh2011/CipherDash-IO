export const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

export const SPEEDRUN_PHRASE_COUNT = 5;
export const SPEEDRUN_TOTAL_LETTERS = 80;
export const SPEEDRUN_MAIN_MIN_LETTERS = 15;
export const SPEEDRUN_MAIN_MAX_LETTERS = 20;

export function letterToNumber(char) {
  if (typeof char !== 'string') return null;
  const upper = char.toUpperCase();
  if (upper.length !== 1) return null;
  const code = upper.charCodeAt(0);
  if (code < 65 || code > 90) return null;
  return code - 64;
}

export function numberToLetter(num) {
  if (!Number.isInteger(num) || num < 1 || num > 26) return null;
  return String.fromCharCode(64 + num);
}

export function normalizePhraseText(raw) {
  return String(raw ?? '')
    .toUpperCase()
    .replace(/[^A-Z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function encodeA1Z26(phrase) {
  const normalized = normalizePhraseText(phrase);
  if (!normalized) return '';
  return normalized
    .split(' ')
    .map((word) =>
      word
        .split('')
        .map((ch) => String(letterToNumber(ch)))
        .join(' - ')
    )
    .join('  /  ');
}

export function decodeA1Z26(cipher) {
  const trimmed = String(cipher ?? '').trim();
  if (!trimmed) return '';
  return trimmed
    .split('/')
    .map((wordChunk) =>
      wordChunk
        .split('-')
        .map((part) => {
          const parsed = Number.parseInt(part.trim(), 10);
          return numberToLetter(parsed) ?? '';
        })
        .join('')
    )
    .filter(Boolean)
    .join(' ');
}

export function parseCipherWords(phraseOrCipher, isCipher = false) {
  const plain = isCipher ? decodeA1Z26(phraseOrCipher) : normalizePhraseText(phraseOrCipher);
  if (!plain) return [];
  let charIndex = 0;
  return plain.split(' ').map((word, wordIndex) => {
    const letters = word.split('').map((letter) => {
      const token = {
        type: 'letter',
        num: letterToNumber(letter) ?? 1,
        letter,
        wordIndex,
        charIndex,
      };
      charIndex += 1;
      return token;
    });
    charIndex += 1;
    return {
      wordIndex,
      letters,
      cipherText: letters.map((l) => l.num).join(' - '),
      plainText: word,
    };
  });
}

export function sanitizeAnswerInput(raw) {
  return String(raw ?? '')
    .toUpperCase()
    .replace(/[^A-Z ]/g, '')
    .replace(/ {2,}/g, ' ')
    .replace(/^ /, '');
}

export function evaluateAnswerProgress(targetPlain, rawInput) {
  const target = normalizePhraseText(targetPlain);
  const normalizedInput = sanitizeAnswerInput(rawInput);

  let mismatchIndex = null;
  const compareLen = Math.min(normalizedInput.length, target.length);
  for (let i = 0; i < compareLen; i++) {
    if (normalizedInput[i] !== target[i]) {
      mismatchIndex = i;
      break;
    }
  }
  if (mismatchIndex === null && normalizedInput.length > target.length) {
    mismatchIndex = target.length;
  }

  const matchedChars = mismatchIndex === null ? normalizedInput.length : mismatchIndex;
  const isExactMatch = normalizedInput === target && target.length > 0;
  const nextExpectedChar =
    mismatchIndex === null && matchedChars < target.length ? target[matchedChars] : null;

  return {
    normalizedInput,
    target,
    isExactMatch,
    hasMismatch: mismatchIndex !== null,
    mismatchIndex,
    matchedChars,
    nextExpectedChar,
  };
}

export function applyDecodedKeyPress(currentInput, key, targetPlain) {
  if (key === 'Backspace') {
    return currentInput.slice(0, -1);
  }

  const target = normalizePhraseText(targetPlain);
  if (!target) return currentInput;

  if (key === ' ') {
    if (currentInput.length === 0) return currentInput;
    if (currentInput.endsWith(' ')) return currentInput;
    if (currentInput.length >= target.length) return currentInput;
    return currentInput + ' ';
  }

  if (/^[a-zA-Z]$/.test(key)) {
    if (currentInput.length >= target.length) return currentInput;
    return currentInput + key.toUpperCase();
  }

  return currentInput;
}

export function evaluateArcadeKeystroke(targetPlain, matchedInput, key, options = {}) {
  const target = normalizePhraseText(targetPlain);
  if (!target) {
    return {
      accepted: false,
      nextMatchedInput: matchedInput,
      expectedChar: null,
      attemptedKey: key,
      rejectedAtCharIndex: null,
      isExactMatch: false,
      reason: 'ignored',
    };
  }

  if (key === 'Backspace') {
    const next = matchedInput.slice(0, -1);
    return {
      accepted: next !== matchedInput,
      nextMatchedInput: next,
      expectedChar: target[next.length] ?? null,
      attemptedKey: key,
      rejectedAtCharIndex: null,
      isExactMatch: false,
      reason: next !== matchedInput ? undefined : 'ignored',
    };
  }

  const pos = matchedInput.length;
  if (pos >= target.length) {
    return {
      accepted: false,
      nextMatchedInput: matchedInput,
      expectedChar: null,
      attemptedKey: key,
      rejectedAtCharIndex: null,
      isExactMatch: matchedInput === target,
      reason: 'ignored',
    };
  }

  const isLetter = /^[a-zA-Z]$/.test(key);
  const isSpace = key === ' ';
  if (!isLetter && !isSpace) {
    return {
      accepted: false,
      nextMatchedInput: matchedInput,
      expectedChar: target[pos] ?? null,
      attemptedKey: key,
      rejectedAtCharIndex: null,
      isExactMatch: false,
      reason: 'ignored',
    };
  }

  const pressed = isSpace ? ' ' : key.toUpperCase();
  const expected = target[pos];

  if (expected === ' ') {
    if (pressed === ' ') {
      const next = matchedInput + ' ';
      return {
        accepted: true,
        nextMatchedInput: next,
        expectedChar: expected,
        attemptedKey: pressed,
        rejectedAtCharIndex: null,
        isExactMatch: next === target,
      };
    }

    if (options.autoSkipSpace && pos + 1 < target.length) {
      const nextWordChar = target[pos + 1];
      if (pressed === nextWordChar) {
        const next = matchedInput + ' ' + pressed;
        return {
          accepted: true,
          nextMatchedInput: next,
          expectedChar: nextWordChar,
          attemptedKey: pressed,
          rejectedAtCharIndex: null,
          isExactMatch: next === target,
        };
      }
      return {
        accepted: false,
        nextMatchedInput: matchedInput,
        expectedChar: nextWordChar,
        attemptedKey: pressed,
        rejectedAtCharIndex: pos + 1,
        isExactMatch: false,
        reason: 'wrong_letter',
      };
    }

    return {
      accepted: false,
      nextMatchedInput: matchedInput,
      expectedChar: ' ',
      attemptedKey: pressed,
      rejectedAtCharIndex: pos + 1,
      isExactMatch: false,
      reason: 'need_space',
    };
  }

  if (pressed === expected) {
    const next = matchedInput + pressed;
    return {
      accepted: true,
      nextMatchedInput: next,
      expectedChar: expected,
      attemptedKey: pressed,
      rejectedAtCharIndex: null,
      isExactMatch: next === target,
    };
  }

  return {
    accepted: false,
    nextMatchedInput: matchedInput,
    expectedChar: expected,
    attemptedKey: pressed,
    rejectedAtCharIndex: pos,
    isExactMatch: false,
    reason: 'wrong_letter',
  };
}

export function getAlphabetCoverage(phrases) {
  const seen = new Set();
  for (const phrase of phrases) {
    const normalized = normalizePhraseText(phrase);
    for (const ch of normalized) {
      if (ch >= 'A' && ch <= 'Z') {
        seen.add(ch);
      }
    }
  }
  const covered = ALPHABET.filter((ch) => seen.has(ch));
  const missing = ALPHABET.filter((ch) => !seen.has(ch));
  return {
    coveredCount: covered.length,
    covered,
    missing,
    isComplete: missing.length === 0,
  };
}

export function countPhraseLetters(phrase) {
  const normalized = normalizePhraseText(phrase);
  return normalized ? normalized.replace(/\s+/g, '').length : 0;
}

export function countSessionLetters(phrases) {
  if (!Array.isArray(phrases)) return 0;
  return phrases.reduce(
    (sum, item) =>
      sum +
      (typeof item === 'string'
        ? countPhraseLetters(item)
        : Number.isFinite(item?.letterCount)
          ? item.letterCount
          : countPhraseLetters(item?.plain)),
    0
  );
}

export function validateSpeedrunPhrases(phrases) {
  if (!Array.isArray(phrases) || phrases.length !== SPEEDRUN_PHRASE_COUNT) {
    return {
      valid: false,
      reason: `Expected ${SPEEDRUN_PHRASE_COUNT} phrases, received ${Array.isArray(phrases) ? phrases.length : 0}.`,
      missingLetters: getAlphabetCoverage(Array.isArray(phrases) ? phrases : []).missing,
    };
  }

  let totalLetters = 0;
  for (let i = 0; i < phrases.length; i++) {
    const normalized = normalizePhraseText(phrases[i]);
    const words = normalized ? normalized.split(' ') : [];
    const letterCount = normalized.replace(/\s+/g, '').length;
    totalLetters += letterCount;

    if (i < SPEEDRUN_PHRASE_COUNT - 1) {
      if (words.length < 3 || words.length > 4) {
        return {
          valid: false,
          reason: `Phrase ${i + 1} must be 3–4 words long (got ${words.length}).`,
          missingLetters: getAlphabetCoverage(phrases.slice(0, 4)).missing,
        };
      }
      if (letterCount < SPEEDRUN_MAIN_MIN_LETTERS || letterCount > SPEEDRUN_MAIN_MAX_LETTERS) {
        return {
          valid: false,
          reason: `Phrase ${i + 1} must be ${SPEEDRUN_MAIN_MIN_LETTERS}–${SPEEDRUN_MAIN_MAX_LETTERS} letters long (got ${letterCount}).`,
          missingLetters: getAlphabetCoverage(phrases.slice(0, 4)).missing,
        };
      }
    } else if (words.length < 1 || words.length > 4 || letterCount === 0) {
      return {
        valid: false,
        reason: `Final phrase must contain 1–4 words (got ${words.length}).`,
        missingLetters: getAlphabetCoverage(phrases.slice(0, 4)).missing,
      };
    }
  }

  const firstFourCoverage = getAlphabetCoverage(phrases.slice(0, SPEEDRUN_PHRASE_COUNT - 1));
  if (!firstFourCoverage.isComplete) {
    return {
      valid: false,
      reason: `First 4 phrases missing letters: ${firstFourCoverage.missing.join(', ')}`,
      missingLetters: firstFourCoverage.missing,
    };
  }

  if (totalLetters !== SPEEDRUN_TOTAL_LETTERS) {
    return {
      valid: false,
      reason: `Expected ${SPEEDRUN_TOTAL_LETTERS} total letters across all 5 phrases (got ${totalLetters}).`,
      missingLetters: [],
    };
  }

  return { valid: true, missingLetters: [] };
}

export function formatStopwatch(elapsedMs) {
  const clamped = Math.max(0, Math.floor(elapsedMs));
  const totalCentiseconds = Math.floor(clamped / 10);
  const centiseconds = totalCentiseconds % 100;
  const totalSeconds = Math.floor(totalCentiseconds / 100);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60);

  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  const cc = String(centiseconds).padStart(2, '0');
  return `${mm}:${ss}.${cc}`;
}

export function pickNextTrainingLetter(options = {}) {
  const rng = options.rng ?? Math.random;
  let pool;

  switch (options.range) {
    case '1-13':
      pool = ALPHABET.slice(0, 13);
      break;
    case '14-26':
      pool = ALPHABET.slice(13, 26);
      break;
    case 'landmarks':
      pool = ['A', 'E', 'J', 'M', 'O', 'T', 'Z'];
      break;
    case 'weakest':
      pool =
        options.weakLetters && options.weakLetters.length > 0
          ? options.weakLetters.filter((l) => letterToNumber(l) !== null)
          : [...ALPHABET];
      break;
    case 'all':
    default:
      pool = [...ALPHABET];
      break;
  }

  if (pool.length > 1 && options.previousLetter) {
    const filtered = pool.filter((ch) => ch !== options.previousLetter);
    if (filtered.length > 0) pool = filtered;
  }

  const index = Math.floor(rng() * pool.length);
  return pool[index] ?? 'A';
}
