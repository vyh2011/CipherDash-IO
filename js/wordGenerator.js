import {
  ALPHABET,
  SPEEDRUN_PHRASE_COUNT,
  encodeA1Z26,
  getAlphabetCoverage,
  normalizePhraseText,
  validateSpeedrunPhrases,
} from './a1z26.js';
import {
  ALL_DICTIONARY_WORDS,
  DICTIONARY_SET,
  getWordsForDifficulty,
} from './dictionary.js';

function makeId(prefix = 'phrase') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function buildPhraseItem(rawPlain, prefix = 'phrase') {
  const plain = normalizePhraseText(rawPlain);
  if (!plain) return null;
  const words = plain.split(' ').filter(Boolean);
  const letterCount = plain.replace(/\s+/g, '').length;
  if (words.length === 0 || letterCount === 0) return null;
  return {
    id: makeId(prefix),
    plain,
    cipher: encodeA1Z26(plain),
    wordCount: words.length,
    letterCount,
  };
}

function isDictionaryVerifiedPhrase(plain) {
  const words = plain.split(' ').filter(Boolean);
  if (words.length === 0) return false;
  return words.every((w) => DICTIONARY_SET.has(w));
}

function pickRandom(items, rng) {
  const idx = Math.floor(rng() * items.length);
  return items[Math.min(items.length - 1, Math.max(0, idx))];
}

function shuffleArray(items, rng) {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function pickDictionaryWord({
  pool,
  targetLetters = [],
  excludedWords = new Set(),
  rng = Math.random,
}) {
  const available = pool.filter((w) => !excludedWords.has(w));
  const candidates = available.length > 0 ? available : pool;

  if (targetLetters.length > 0) {
    const scored = [];
    let bestHits = 0;
    for (const word of candidates) {
      let hits = 0;
      for (const ch of targetLetters) {
        if (word.includes(ch)) hits++;
      }
      if (hits > 0) {
        scored.push({ word, hits });
        if (hits > bestHits) bestHits = hits;
      }
    }
    if (scored.length > 0) {
      const minThreshold = Math.max(1, bestHits - 1);
      const top = scored.filter((entry) => entry.hits >= minThreshold);
      return pickRandom(top, rng).word;
    }
  }

  return pickRandom(candidates, rng);
}

function buildUnrelatedPhrase(wordCount, difficulty, focusLetters, rng) {
  const pool = getWordsForDifficulty(difficulty);
  const usedInPhrase = new Set();
  const remainingFocus = [...focusLetters];
  const words = [];

  for (let i = 0; i < wordCount; i++) {
    const targets = remainingFocus.length > 0 ? remainingFocus.slice(0, 3) : [];
    const word = pickDictionaryWord({
      pool,
      targetLetters: targets,
      excludedWords: usedInPhrase,
      rng,
    });
    usedInPhrase.add(word);
    words.push(word);

    for (let j = remainingFocus.length - 1; j >= 0; j--) {
      if (word.includes(remainingFocus[j])) {
        remainingFocus.splice(j, 1);
      }
    }
  }

  return words.join(' ');
}

export function synthesizeTrainPhrases({
  count = 5,
  wordCount = 2,
  difficulty = 'beginner',
  focusLetters = [],
  rng = Math.random,
} = {}) {
  const safeCount = Math.min(10, Math.max(1, Number(count) || 5));
  const safeWordCount = Math.min(6, Math.max(1, Number(wordCount) || 2));
  const cleanFocus = (focusLetters ?? [])
    .map((l) => String(l).toUpperCase().replace(/[^A-Z]/g, ''))
    .filter((l) => l.length === 1);

  const items = [];
  const seen = new Set();
  let guard = 0;

  while (items.length < safeCount && guard < 180) {
    guard++;
    const plain = buildUnrelatedPhrase(safeWordCount, difficulty, cleanFocus, rng);
    if (seen.has(plain)) continue;
    const item = buildPhraseItem(plain, 'train');
    if (!item || item.wordCount !== safeWordCount) continue;
    seen.add(item.plain);
    items.push(item);
  }

  return items;
}

function buildSpeedrunCandidate(missingLetters, rng = Math.random, forcedLen) {
  const targetLen =
    forcedLen ??
    (missingLetters.length >= 6
      ? rng() < 0.75
        ? 4
        : 3
      : 2 + Math.floor(rng() * 3));

  const remaining = [...missingLetters];
  const usedInPhrase = new Set();
  const words = [];

  for (let i = 0; i < targetLen; i++) {
    const word = pickDictionaryWord({
      pool: ALL_DICTIONARY_WORDS,
      targetLetters: remaining,
      excludedWords: usedInPhrase,
      rng,
    });
    usedInPhrase.add(word);
    words.push(word);

    for (let j = remaining.length - 1; j >= 0; j--) {
      if (word.includes(remaining[j])) {
        remaining.splice(j, 1);
      }
    }
  }

  return buildPhraseItem(words.join(' '), 'sr');
}

export function repairOrSynthesizeSpeedrunPhrases(seedPhrases = [], rng = Math.random) {
  const selected = [];
  const seen = new Set();

  for (const item of seedPhrases) {
    const plain = normalizePhraseText(item?.plain);
    const words = plain ? plain.split(' ') : [];
    if (words.length < 2 || words.length > 4) continue;
    if (!isDictionaryVerifiedPhrase(plain)) continue;
    if (new Set(words).size !== words.length) continue;
    if (seen.has(plain)) continue;
    seen.add(plain);
    selected.push({
      id: item.id ?? makeId('sr'),
      plain,
      cipher: encodeA1Z26(plain),
      wordCount: words.length,
      letterCount: plain.replace(/\s+/g, '').length,
    });
    if (selected.length === SPEEDRUN_PHRASE_COUNT) break;
  }
  const seedCount = selected.length;

  let guard = 0;
  while (selected.length < SPEEDRUN_PHRASE_COUNT && guard < 180) {
    guard++;
    const coverage = getAlphabetCoverage(selected.map((p) => p.plain));
    const slotsLeft = SPEEDRUN_PHRASE_COUNT - selected.length;
    const forcedLen = slotsLeft <= 2 && coverage.missing.length > 4 ? 4 : undefined;
    const candidate = buildSpeedrunCandidate(coverage.missing, rng, forcedLen);
    if (!candidate || seen.has(candidate.plain)) continue;
    seen.add(candidate.plain);
    selected.push(candidate);
  }

  let coverage = getAlphabetCoverage(selected.map((p) => p.plain));
  let swapGuard = 0;
  while (!coverage.isComplete && swapGuard < 200) {
    swapGuard++;

    const slotOrder = selected
      .map((_, idx) => {
        const without = selected.filter((__, j) => j !== idx).map((p) => p.plain);
        const needed = getAlphabetCoverage(without).missing;
        return { idx, needed };
      })
      .sort(
        (a, b) =>
          (a.idx < seedCount ? 1 : 0) - (b.idx < seedCount ? 1 : 0) ||
          a.needed.length - b.needed.length
      );

    let improved = false;
    for (const slot of slotOrder) {
      const candidate = buildSpeedrunCandidate(slot.needed, rng, 4);
      if (!candidate || seen.has(candidate.plain)) continue;

      const nextList = selected.map((p, idx) => (idx === slot.idx ? candidate.plain : p.plain));
      if (getAlphabetCoverage(nextList).coveredCount > coverage.coveredCount) {
        seen.delete(selected[slot.idx].plain);
        seen.add(candidate.plain);
        selected[slot.idx] = candidate;
        coverage = getAlphabetCoverage(selected.map((p) => p.plain));
        improved = true;
        break;
      }
    }

    if (!improved) {
      const slot = slotOrder[0];
      const uniqueFromSlot = slot.needed.filter((ch) => !coverage.missing.includes(ch));
      const combinedNeeded = Array.from(new Set([...coverage.missing, ...uniqueFromSlot]));
      const used = new Set();
      const words = [];
      const rem = [...combinedNeeded];

      while (words.length < 4 && rem.length > 0) {
        const w = pickDictionaryWord({
          pool: ALL_DICTIONARY_WORDS,
          targetLetters: rem,
          excludedWords: used,
          rng,
        });
        used.add(w);
        words.push(w);
        for (let i = rem.length - 1; i >= 0; i--) {
          if (w.includes(rem[i])) rem.splice(i, 1);
        }
      }
      while (words.length < 2) {
        const extra = pickDictionaryWord({
          pool: ALL_DICTIONARY_WORDS,
          excludedWords: used,
          rng,
        });
        used.add(extra);
        words.push(extra);
      }

      const forced = buildPhraseItem(words.join(' '), 'sr');
      if (forced && !seen.has(forced.plain)) {
        const nextList = selected.map((p, idx) => (idx === slot.idx ? forced.plain : p.plain));
        if (getAlphabetCoverage(nextList).coveredCount > coverage.coveredCount) {
          seen.delete(selected[slot.idx].plain);
          seen.add(forced.plain);
          selected[slot.idx] = forced;
          coverage = getAlphabetCoverage(selected.map((p) => p.plain));
        }
      }
    }
  }

  for (const ch of ALPHABET) {
    if (!getAlphabetCoverage(selected.map((p) => p.plain)).covered.includes(ch)) {
      const lastIdx = selected.length - 1;
      const baseWords = selected[lastIdx].plain.split(' ').slice(0, 3);
      const used = new Set(baseWords);
      const matchingWords = ALL_DICTIONARY_WORDS.filter((w) => w.includes(ch) && !used.has(w));
      if (matchingWords.length > 0) {
        const extraWord = pickRandom(matchingWords, rng);
        const extra = buildPhraseItem([...baseWords, extraWord].join(' '), 'sr');
        if (extra && extra.wordCount >= 2 && extra.wordCount <= 4) {
          selected[lastIdx] = extra;
        }
      }
    }
  }

  return shuffleArray(selected, rng);
}

export function synthesizeSpeedrunPhrases(rng = Math.random) {
  return repairOrSynthesizeSpeedrunPhrases([], rng);
}

export async function generateTrainBatch({
  count = 5,
  wordCount = 2,
  difficulty = 'beginner',
  focusLetters = [],
} = {}) {
  const safeCount = Math.min(10, Math.max(1, Number(count) || 5));
  const safeWordCount = Math.min(6, Math.max(1, Number(wordCount) || 2));
  const cleanFocus = (focusLetters ?? [])
    .map((l) => String(l).toUpperCase().replace(/[^A-Z]/g, ''))
    .filter((l) => l.length === 1)
    .slice(0, 8);

  return {
    phrases: synthesizeTrainPhrases({
      count: safeCount,
      wordCount: safeWordCount,
      difficulty,
      focusLetters: cleanFocus,
    }),
    model: 'dictionary',
  };
}

export async function generateSpeedrunSession() {
  let selected = synthesizeSpeedrunPhrases();

  const finalValidation = validateSpeedrunPhrases(selected.map((p) => p.plain));
  if (!finalValidation.valid) {
    selected = synthesizeSpeedrunPhrases();
  }

  const finalCoverage = getAlphabetCoverage(selected.map((p) => p.plain));
  const totalLetters = selected.reduce((sum, p) => sum + p.letterCount, 0);

  return {
    runId: makeId('run'),
    phrases: selected,
    coveredLetters: finalCoverage.covered,
    totalLetters,
    model: 'dictionary',
  };
}
