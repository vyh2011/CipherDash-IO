export const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('') as readonly string[];

export interface CipherLetterToken {
  type: 'letter';
  num: number;
  letter: string;
  wordIndex: number;
  charIndex: number;
}

export interface CipherWord {
  wordIndex: number;
  letters: CipherLetterToken[];
  cipherText: string;
  plainText: string;
}

export interface ProgressEvaluation {
  normalizedInput: string;
  target: string;
  isExactMatch: boolean;
  hasMismatch: boolean;
  mismatchIndex: number | null;
  matchedChars: number;
  nextExpectedChar: string | null;
}

export interface AlphabetCoverage {
  coveredCount: number;
  covered: string[];
  missing: string[];
  isComplete: boolean;
}

export function letterToNumber(char: string): number | null {
  const upper = char.toUpperCase();
  if (upper.length !== 1) return null;
  const code = upper.charCodeAt(0);
  if (code < 65 || code > 90) return null;
  return code - 64;
}

export function numberToLetter(num: number): string | null {
  if (!Number.isInteger(num) || num < 1 || num > 26) return null;
  return String.fromCharCode(64 + num);
}

export function normalizePhraseText(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function encodeA1Z26(phrase: string): string {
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

export function decodeA1Z26(cipher: string): string {
  const trimmed = cipher.trim();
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

export function parseCipherWords(phraseOrCipher: string, isCipher = false): CipherWord[] {
  const plain = isCipher ? decodeA1Z26(phraseOrCipher) : normalizePhraseText(phraseOrCipher);
  if (!plain) return [];
  let charIndex = 0;
  return plain.split(' ').map((word, wordIndex) => {
    const letters: CipherLetterToken[] = word.split('').map((letter) => {
      const token: CipherLetterToken = {
        type: 'letter',
        num: letterToNumber(letter) ?? 1,
        letter,
        wordIndex,
        charIndex,
      };
      charIndex += 1;
      return token;
    });
    // Account for space between words in plain text indexing
    charIndex += 1;
    return {
      wordIndex,
      letters,
      cipherText: letters.map((l) => l.num).join(' - '),
      plainText: word,
    };
  });
}

export function sanitizeAnswerInput(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z ]/g, '')
    .replace(/ {2,}/g, ' ')
    .replace(/^ /, '');
}

export function evaluateAnswerProgress(targetPlain: string, rawInput: string): ProgressEvaluation {
  const target = normalizePhraseText(targetPlain);
  const normalizedInput = sanitizeAnswerInput(rawInput);

  let mismatchIndex: number | null = null;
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

export function applyDecodedKeyPress(
  currentInput: string,
  key: string,
  targetPlain: string
): string {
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

export interface ArcadeKeystrokeOutcome {
  accepted: boolean;
  nextMatchedInput: string;
  expectedChar: string | null;
  attemptedKey: string;
  rejectedAtCharIndex: number | null;
  isExactMatch: boolean;
  reason?: 'wrong_letter' | 'need_space' | 'ignored';
}

export function evaluateArcadeKeystroke(
  targetPlain: string,
  matchedInput: string,
  key: string,
  options?: { autoSkipSpace?: boolean }
): ArcadeKeystrokeOutcome {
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

    if (options?.autoSkipSpace && pos + 1 < target.length) {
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

export function getAlphabetCoverage(phrases: string[]): AlphabetCoverage {
  const seen = new Set<string>();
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

export const SPEEDRUN_PHRASE_COUNT = 5;

export function validateSpeedrunPhrases(phrases: string[]): {
  valid: boolean;
  reason?: string;
  missingLetters: string[];
} {
  if (phrases.length !== SPEEDRUN_PHRASE_COUNT) {
    return {
      valid: false,
      reason: `Expected ${SPEEDRUN_PHRASE_COUNT} phrases, received ${phrases.length}.`,
      missingLetters: getAlphabetCoverage(phrases).missing,
    };
  }
  for (let i = 0; i < phrases.length; i++) {
    const normalized = normalizePhraseText(phrases[i]);
    const words = normalized ? normalized.split(' ') : [];
    if (words.length < 2 || words.length > 4) {
      return {
        valid: false,
        reason: `Phrase ${i + 1} must be 2–4 words long (got ${words.length}).`,
        missingLetters: getAlphabetCoverage(phrases).missing,
      };
    }
  }
  const coverage = getAlphabetCoverage(phrases);
  if (!coverage.isComplete) {
    return {
      valid: false,
      reason: `Missing letters: ${coverage.missing.join(', ')}`,
      missingLetters: coverage.missing,
    };
  }
  return { valid: true, missingLetters: [] };
}

export function formatStopwatch(elapsedMs: number): string {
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

export type LetterPoolRange = 'all' | '1-13' | '14-26' | 'landmarks' | 'weakest';

export function pickNextTrainingLetter(options: {
  range: LetterPoolRange;
  weakLetters?: string[];
  previousLetter?: string | null;
  rng?: () => number;
}): string {
  const rng = options.rng ?? Math.random;
  let pool: string[];

  switch (options.range) {
    case '1-13':
      pool = ALPHABET.slice(0, 13);
      break;
    case '14-26':
      pool = ALPHABET.slice(13, 26);
      break;
    case 'landmarks':
      // Classic cognitive anchors: A(1), E(5), J(10), M(13), O(15), T(20), Z(26)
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
