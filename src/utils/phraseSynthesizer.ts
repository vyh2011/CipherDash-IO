import type { CipherPhraseItem, TrainDifficulty } from '../types/cipher.ts';
import {
  ALPHABET,
  SPEEDRUN_PHRASE_COUNT,
  encodeA1Z26,
  getAlphabetCoverage,
  normalizePhraseText,
} from './a1z26.ts';

const BEGINNER_ADJECTIVES = [
  'BLUE', 'BOLD', 'CALM', 'COOL', 'DARK', 'DEEP', 'FAST', 'FINE', 'FIRM', 'FREE',
  'FULL', 'GLAD', 'GOLD', 'GOOD', 'GRAY', 'HIGH', 'JAZZ', 'KEEN', 'KIND', 'LATE',
  'LOUD', 'MILD', 'NEAT', 'NEW', 'NICE', 'OPEN', 'PALE', 'PINK', 'PURE', 'QUICK',
  'QUIET', 'RARE', 'REAL', 'RED', 'RICH', 'SAFE', 'SOFT', 'TALL', 'TRUE', 'VAST',
  'WARM', 'WEST', 'WIDE', 'WILD', 'WISE', 'ZERO',
] as const;

const BEGINNER_NOUNS = [
  'ARCH', 'BEAR', 'BELL', 'BIRD', 'BOAT', 'BOOK', 'CAKE', 'CAMP', 'CARD', 'CAT',
  'CLOUD', 'COIN', 'CROWN', 'DEER', 'DESK', 'DOG', 'DOOR', 'DOVE', 'DRUM', 'DUCK',
  'ECHO', 'EDGE', 'FIRE', 'FISH', 'FLAG', 'FOX', 'FROG', 'GATE', 'GIFT', 'GOAT',
  'HAND', 'HAWK', 'HILL', 'HOME', 'IRON', 'JADE', 'JEEP', 'JOKE', 'KEY', 'KING',
  'KITE', 'LAKE', 'LAMP', 'LEAF', 'LION', 'LOCK', 'LYNX', 'MAP', 'MASK', 'MILK',
  'MINT', 'MOON', 'NEST', 'NOTE', 'OAK', 'ONYX', 'OVAL', 'OWL', 'PARK', 'PATH',
  'PEAK', 'PINE', 'POND', 'PUMA', 'QUIZ', 'RAIN', 'RING', 'ROAD', 'ROCK', 'ROSE',
  'SAIL', 'SAND', 'SEED', 'SHIP', 'SNOW', 'SONG', 'STAR', 'SUN', 'SWAN', 'TENT',
  'TIME', 'TOWN', 'TREE', 'VALE', 'VASE', 'VEST', 'VINE', 'WAVE', 'WIND', 'WOLF',
  'WOOD', 'WORK', 'WREN', 'YARD', 'YARN', 'YAWN', 'ZINC', 'ZONE', 'ZOO',
] as const;

const BEGINNER_VERBS = [
  'CLIMB', 'DANCE', 'DRAW', 'FIND', 'FLY', 'GLOW', 'GROW', 'HELP', 'HIDE', 'HOLD',
  'JUMP', 'KEEP', 'KICK', 'LEAD', 'LEAP', 'LIFT', 'LOOK', 'MAKE', 'MOVE', 'PLAY',
  'PULL', 'PUSH', 'RACE', 'READ', 'RIDE', 'RING', 'RISE', 'RUN', 'SAIL', 'SAVE',
  'SEEK', 'SEND', 'SING', 'SKIP', 'SOAR', 'SPIN', 'STAY', 'SWIM', 'TAKE', 'TURN',
  'VIEW', 'WAIT', 'WALK', 'WASH', 'WAVE', 'WEAR', 'WORK', 'YELL', 'ZOOM',
] as const;

const INTERMEDIATE_ADJECTIVES = [
  'AMBER', 'ANCIENT', 'BRIGHT', 'BRISK', 'BRONZE', 'COBALT', 'COPPER', 'CRISP',
  'CRYSTAL', 'DARING', 'DISTANT', 'EMERALD', 'FIERCE', 'FROSTED', 'GENTLE',
  'GOLDEN', 'GRAND', 'HIDDEN', 'HOLLOW', 'HUMBLE', 'JAGGED', 'JOVIAL', 'LIVELY',
  'LUCID', 'MARBLE', 'MELLOW', 'MISTY', 'MODERN', 'MYSTIC', 'NOBLE', 'NORDIC',
  'ORANGE', 'PATIENT', 'PEACEFUL', 'QUARTZ', 'RADIANT', 'RAPID', 'RUSTIC',
  'SCARLET', 'SERENE', 'SILENT', 'SILVER', 'SMOOTH', 'SOLAR', 'STEADY', 'STORMY',
  'SUMMER', 'SWIFT', 'TIMBER', 'VELVET', 'VIBRANT', 'VIVID', 'WINTER', 'WOODEN',
  'YELLOW', 'ZEALOUS',
] as const;

const INTERMEDIATE_NOUNS = [
  'ANCHOR', 'BEACON', 'BREEZE', 'BRIDGE', 'BROOK', 'CANDLE', 'CANYON', 'CASTLE',
  'CEDAR', 'CITRUS', 'COMPASS', 'CORAL', 'CRATER', 'DESERT', 'DRAGON', 'EAGLE',
  'EMBER', 'ENGINE', 'FALCON', 'FEATHER', 'FOREST', 'FOUNTAIN', 'GALAXY', 'GARDEN',
  'GLACIER', 'HARBOR', 'HORIZON', 'ISLAND', 'JACKET', 'JUNGLE', 'KERNEL', 'KETTLE',
  'LAGOON', 'LANTERN', 'MEADOW', 'MIRROR', 'MONKEY', 'MORNING', 'NEBULA', 'NEEDLE',
  'ORCHARD', 'OYSTER', 'PALACE', 'PARROT', 'PEBBLE', 'PEPPER', 'PLANET', 'POCKET',
  'QUIVER', 'RABBIT', 'RIBBON', 'RIVER', 'ROCKET', 'SADDLE', 'SHADOW', 'SIGNAL',
  'SPIRAL', 'SPRING', 'SUMMIT', 'TEMPLE', 'THUNDER', 'TIGER', 'VALLEY', 'VORTEX',
  'VOYAGE', 'WALNUT', 'WILLOW', 'WINDOW', 'WIZARD', 'ZEPHYR', 'ZIGZAG',
] as const;

const INTERMEDIATE_VERBS = [
  'ADMIRE', 'ANCHOR', 'ASCEND', 'BECKON', 'BLAZE', 'BOUNCE', 'CARRY', 'CHASE',
  'CIRCLE', 'CREATE', 'DRIFT', 'ECHO', 'EMBARK', 'EXPLORE', 'FOLLOW', 'FORGE',
  'GATHER', 'GLIDE', 'GUARD', 'GUIDES', 'HOVER', 'IGNITE', 'INSPIRE', 'JOURNEY',
  'JUGGLE', 'LAUNCH', 'LISTEN', 'MARVEL', 'NAVIGATE', 'ORBIT', 'PADDLE', 'PILOT',
  'PROTECT', 'PURSUE', 'QUENCH', 'REVEAL', 'ROAM', 'SCULPT', 'SEARCH', 'SHIELD',
  'SIGNAL', 'SKETCH', 'SPARK', 'SPRINT', 'STEER', 'STROLL', 'SUMMON', 'TRAVEL',
  'UNFOLD', 'VENTURE', 'WANDER', 'WEAVE', 'WHISPER', 'WITNESS',
] as const;

const ADVANCED_WORDS = [
  'ALCHEMY', 'AMETHYST', 'APEX', 'ASTRAL', 'AVALANCHE', 'AXIAL', 'BAZAAR',
  'BLIZZARD', 'BOXCAR', 'BUNGALOW', 'CASCADE', 'CHIMERA', 'CIPHER', 'COBALT',
  'COMPLEX', 'CONVEX', 'CRUCIBLE', 'CRYPTO', 'CYCLONE', 'DAZZLE', 'DYNAMO',
  'ECLIPSE', 'ENIGMA', 'EPOCH', 'EQUINOX', 'EXODUS', 'EXOTIC', 'FALCONRY',
  'FJORD', 'FLAXEN', 'FLUX', 'FOXTROT', 'FRACTAL', 'FUSION', 'GALAXY',
  'GAZELLE', 'GLYPH', 'GRAPHITE', 'HALCYON', 'HARMONY', 'HAZARD', 'HEXAGON',
  'HORIZON', 'HYBRID', 'INFLUX', 'ISOTOPE', 'IVORY', 'JACKAL', 'JAVELIN',
  'JUBILEE', 'JUNCTION', 'KALEIDOSCOPE', 'KAYAK', 'KESTREL', 'KEYSTONE',
  'KINETIC', 'LABYRINTH', 'LYRIC', 'MAGNETIC', 'MARQUESS', 'MATRIX', 'MERIDIAN',
  'MIRAGE', 'MONOLITH', 'MOSAIC', 'MYRIAD', 'MYSTERY', 'NEXUS', 'NOCTURNE',
  'OBELISK', 'OBLIQUE', 'OCTAVE', 'ODYSSEY', 'ONYX', 'OPAL', 'ORBITAL',
  'OXIDIZE', 'OXYGEN', 'PARADOX', 'PAVILION', 'PENDULUM', 'PHANTOM', 'PHOENIX',
  'PIXEL', 'PLAZA', 'POLYGON', 'PRISM', 'PROTON', 'PYRAMID', 'QUADRANT',
  'QUANTUM', 'QUARRY', 'QUARTZ', 'QUASAR', 'QUENCH', 'QUINTET', 'QUIXOTIC',
  'RADAR', 'RHAPSODY', 'RHYTHM', 'RUBY', 'SAFFRON', 'SAPPHIRE', 'SEQUENCE',
  'SOLSTICE', 'SPECTRUM', 'SPHINX', 'SYMPHONY', 'SYNTAX', 'TEMPEST', 'TOPAZ',
  'TWILIGHT', 'UMBRA', 'UTOPIA', 'VALKYRIE', 'VANGUARD', 'VECTOR', 'VELOCITY',
  'VERDANT', 'VERTEX', 'VORTEX', 'VOYAGER', 'WHIRLWIND', 'XENON', 'XYLOPHONE',
  'YEARBOOK', 'ZEALOT', 'ZENITH', 'ZEPHYR', 'ZODIAC', 'ZYGOTE',
] as const;

const PREPOSITIONS = ['BY', 'IN', 'ON', 'AT', 'TO', 'NEAR', 'OVER', 'PAST', 'WITH'] as const;

function pickRandom<T>(items: readonly T[], rng: () => number): T {
  const idx = Math.floor(rng() * items.length);
  return items[Math.min(items.length - 1, Math.max(0, idx))];
}

function shuffleArray<T>(items: readonly T[], rng: () => number): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function toPhraseItem(plainRaw: string, idPrefix = 'phrase'): CipherPhraseItem | null {
  const plain = normalizePhraseText(plainRaw);
  if (!plain) return null;
  const words = plain.split(' ').filter(Boolean);
  const letterCount = plain.replace(/\s+/g, '').length;
  if (words.length === 0 || letterCount === 0) return null;
  const randSuffix = Math.random().toString(36).slice(2, 10);
  return {
    id: `${idPrefix}-${Date.now().toString(36)}-${randSuffix}`,
    plain,
    cipher: encodeA1Z26(plain),
    wordCount: words.length,
    letterCount,
  };
}

function pickWordMatchingLetters(
  pool: readonly string[],
  targetLetters: string[],
  rng: () => number
): string {
  if (targetLetters.length > 0) {
    const scored = pool
      .map((word) => {
        let hits = 0;
        for (const ch of targetLetters) {
          if (word.includes(ch)) hits++;
        }
        return { word, hits };
      })
      .filter((entry) => entry.hits > 0);
    if (scored.length > 0) {
      const maxHits = Math.max(...scored.map((s) => s.hits));
      const top = scored.filter((s) => s.hits >= Math.max(1, maxHits - 1));
      return pickRandom(top, rng).word;
    }
  }
  return pickRandom(pool, rng);
}

function buildRandomPhrase(
  wordCount: number,
  difficulty: Exclude<TrainDifficulty, 'letters'>,
  focusLetters: string[],
  rng: () => number
): string {
  const adjPool =
    difficulty === 'beginner'
      ? BEGINNER_ADJECTIVES
      : difficulty === 'intermediate'
        ? INTERMEDIATE_ADJECTIVES
        : ADVANCED_WORDS;
  const nounPool =
    difficulty === 'beginner'
      ? BEGINNER_NOUNS
      : difficulty === 'intermediate'
        ? INTERMEDIATE_NOUNS
        : ADVANCED_WORDS;
  const verbPool =
    difficulty === 'beginner'
      ? BEGINNER_VERBS
      : difficulty === 'intermediate'
        ? INTERMEDIATE_VERBS
        : ADVANCED_WORDS;
  const combinedPool = [...adjPool, ...nounPool, ...verbPool];

  const words: string[] = [];
  if (wordCount === 1) {
    words.push(pickWordMatchingLetters(combinedPool, focusLetters, rng));
  } else if (wordCount === 2) {
    words.push(pickWordMatchingLetters(adjPool, focusLetters, rng));
    words.push(pickWordMatchingLetters(nounPool, focusLetters, rng));
  } else if (wordCount === 3) {
    if (rng() < 0.5) {
      words.push(pickWordMatchingLetters(adjPool, focusLetters, rng));
      words.push(pickWordMatchingLetters(nounPool, focusLetters, rng));
      words.push(pickWordMatchingLetters(verbPool, focusLetters, rng));
    } else {
      words.push(pickWordMatchingLetters(verbPool, focusLetters, rng));
      words.push(pickWordMatchingLetters(adjPool, focusLetters, rng));
      words.push(pickWordMatchingLetters(nounPool, focusLetters, rng));
    }
  } else if (wordCount === 4) {
    words.push(pickWordMatchingLetters(adjPool, focusLetters, rng));
    words.push(pickWordMatchingLetters(nounPool, focusLetters, rng));
    words.push(pickRandom(PREPOSITIONS, rng));
    words.push(pickWordMatchingLetters(nounPool, focusLetters, rng));
  } else {
    // 5 or 6 words
    words.push(pickWordMatchingLetters(adjPool, focusLetters, rng));
    words.push(pickWordMatchingLetters(nounPool, focusLetters, rng));
    words.push(pickWordMatchingLetters(verbPool, focusLetters, rng));
    words.push(pickRandom(PREPOSITIONS, rng));
    if (wordCount === 6) {
      words.push(pickWordMatchingLetters(adjPool, focusLetters, rng));
    }
    words.push(pickWordMatchingLetters(nounPool, focusLetters, rng));
  }

  // Ensure no immediate duplicate word within the same phrase
  for (let i = 1; i < words.length; i++) {
    if (words[i] === words[i - 1]) {
      words[i] = pickRandom(nounPool, rng);
    }
  }

  return words.join(' ');
}

export function synthesizeTrainPhrases(options: {
  count: number;
  wordCount: number;
  difficulty: Exclude<TrainDifficulty, 'letters'>;
  focusLetters?: string[];
  rng?: () => number;
}): CipherPhraseItem[] {
  const rng = options.rng ?? Math.random;
  const count = Math.min(10, Math.max(1, options.count));
  const wordCount = Math.min(6, Math.max(1, options.wordCount));
  const focusLetters = (options.focusLetters ?? [])
    .map((l) => l.toUpperCase().replace(/[^A-Z]/g, ''))
    .filter((l) => l.length === 1);

  const items: CipherPhraseItem[] = [];
  const seen = new Set<string>();
  let guard = 0;

  while (items.length < count && guard < 120) {
    guard++;
    const candidatePlain = buildRandomPhrase(wordCount, options.difficulty, focusLetters, rng);
    if (seen.has(candidatePlain)) continue;
    const item = toPhraseItem(candidatePlain, 'train');
    if (!item || item.wordCount !== wordCount) continue;
    seen.add(item.plain);
    items.push(item);
  }

  return items;
}

const SPEEDRUN_ALL_WORDS = Array.from(
  new Set([
    ...BEGINNER_ADJECTIVES,
    ...BEGINNER_NOUNS,
    ...BEGINNER_VERBS,
    ...INTERMEDIATE_ADJECTIVES,
    ...INTERMEDIATE_NOUNS,
    ...INTERMEDIATE_VERBS,
    ...ADVANCED_WORDS,
  ])
);

const SPEEDRUN_ADJ = Array.from(
  new Set([...BEGINNER_ADJECTIVES, ...INTERMEDIATE_ADJECTIVES])
);
const SPEEDRUN_NOUN = Array.from(
  new Set([...BEGINNER_NOUNS, ...INTERMEDIATE_NOUNS])
);
const SPEEDRUN_VERB = Array.from(
  new Set([...BEGINNER_VERBS, ...INTERMEDIATE_VERBS])
);

function buildSpeedrunCandidate(
  missingLetters: string[],
  rng: () => number,
  forcedLen?: number
): CipherPhraseItem | null {
  const targetLen =
    forcedLen ??
    (missingLetters.length >= 6
      ? rng() < 0.75
        ? 4
        : 3
      : 2 + Math.floor(rng() * 3)); // 2, 3, or 4 words
  const words: string[] = [];
  const remainingMissing = [...missingLetters];

  const pickAndConsume = (pool: readonly string[]): string => {
    let picked =
      remainingMissing.length > 0
        ? pickWordMatchingLetters(pool, remainingMissing, rng)
        : pickRandom(pool, rng);
    if (
      remainingMissing.length > 0 &&
      !remainingMissing.some((ch) => picked.includes(ch)) &&
      pool !== SPEEDRUN_ALL_WORDS
    ) {
      picked = pickWordMatchingLetters(SPEEDRUN_ALL_WORDS, remainingMissing, rng);
    }
    for (let i = remainingMissing.length - 1; i >= 0; i--) {
      if (picked.includes(remainingMissing[i])) {
        remainingMissing.splice(i, 1);
      }
    }
    return picked;
  };

  if (targetLen === 2) {
    words.push(pickAndConsume(rng() < 0.65 ? SPEEDRUN_ADJ : SPEEDRUN_ALL_WORDS));
    words.push(pickAndConsume(rng() < 0.65 ? SPEEDRUN_NOUN : SPEEDRUN_ALL_WORDS));
  } else if (targetLen === 3) {
    words.push(pickAndConsume(SPEEDRUN_ADJ));
    words.push(pickAndConsume(SPEEDRUN_NOUN));
    words.push(pickAndConsume(rng() < 0.55 ? SPEEDRUN_VERB : SPEEDRUN_ALL_WORDS));
  } else {
    words.push(pickAndConsume(SPEEDRUN_ADJ));
    words.push(pickAndConsume(SPEEDRUN_NOUN));
    words.push(pickAndConsume(SPEEDRUN_VERB));
    words.push(pickAndConsume(SPEEDRUN_ALL_WORDS));
  }

  return toPhraseItem(words.join(' '), 'sr');
}

export function repairOrSynthesizeSpeedrunPhrases(
  seedPhrases: CipherPhraseItem[],
  rng: () => number = Math.random
): CipherPhraseItem[] {
  const selected: CipherPhraseItem[] = [];
  const seen = new Set<string>();

  for (const item of seedPhrases) {
    const plain = normalizePhraseText(item.plain);
    const words = plain ? plain.split(' ') : [];
    if (words.length < 2 || words.length > 4) continue;
    if (seen.has(plain)) continue;
    seen.add(plain);
    selected.push({
      ...item,
      plain,
      cipher: encodeA1Z26(plain),
      wordCount: words.length,
      letterCount: plain.replace(/\s+/g, '').length,
    });
    if (selected.length === SPEEDRUN_PHRASE_COUNT) break;
  }
  const seedCount = selected.length;

  // Fill up to SPEEDRUN_PHRASE_COUNT phrases targeting missing A-Z letters at every step
  let guard = 0;
  while (selected.length < SPEEDRUN_PHRASE_COUNT && guard < 150) {
    guard++;
    const coverage = getAlphabetCoverage(selected.map((p) => p.plain));
    const slotsLeft = SPEEDRUN_PHRASE_COUNT - selected.length;
    const forcedLen =
      slotsLeft <= 2 && coverage.missing.length > 4 ? 4 : undefined;
    const candidate = buildSpeedrunCandidate(coverage.missing, rng, forcedLen);
    if (!candidate || seen.has(candidate.plain)) continue;
    seen.add(candidate.plain);
    selected.push(candidate);
  }

  // If any letters A-Z are still missing across the 5 phrases, swap slots while preserving unique letters
  let coverage = getAlphabetCoverage(selected.map((p) => p.plain));
  let swapGuard = 0;
  while (!coverage.isComplete && swapGuard < 160) {
    swapGuard++;

    // Find slot whose removal drops the fewest unique letters (preserving overall coverage)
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

      const nextList = selected.map((p, idx) =>
        idx === slot.idx ? candidate.plain : p.plain
      );
      const nextCov = getAlphabetCoverage(nextList).coveredCount;
      if (nextCov > coverage.coveredCount) {
        seen.delete(selected[slot.idx].plain);
        seen.add(candidate.plain);
        selected[slot.idx] = candidate;
        coverage = getAlphabetCoverage(selected.map((p) => p.plain));
        improved = true;
        break;
      }
    }

    if (!improved) {
      // Deterministic direct 4-word construction covering remaining missing + slot's unique letters
      const slot = slotOrder[0];
      const uniqueFromSlot = slot.needed.filter((ch) => !coverage.missing.includes(ch));
      const combinedNeeded = Array.from(new Set([...coverage.missing, ...uniqueFromSlot]));
      const words: string[] = [];
      const rem = [...combinedNeeded];
      while (words.length < 4 && rem.length > 0) {
        const w = pickWordMatchingLetters(SPEEDRUN_ALL_WORDS, rem, rng);
        words.push(w);
        for (let i = rem.length - 1; i >= 0; i--) {
          if (w.includes(rem[i])) rem.splice(i, 1);
        }
      }
      while (words.length < 2) {
        words.push(pickRandom(SPEEDRUN_NOUN, rng));
      }
      const forced = toPhraseItem(words.join(' '), 'sr');
      if (forced && !seen.has(forced.plain)) {
        const nextList = selected.map((p, idx) =>
          idx === slot.idx ? forced.plain : p.plain
        );
        if (getAlphabetCoverage(nextList).coveredCount > coverage.coveredCount) {
          seen.delete(selected[slot.idx].plain);
          seen.add(forced.plain);
          selected[slot.idx] = forced;
          coverage = getAlphabetCoverage(selected.map((p) => p.plain));
        }
      }
    }
  }

  // Final safety check on any remaining letter
  for (const ch of ALPHABET) {
    if (!getAlphabetCoverage(selected.map((p) => p.plain)).covered.includes(ch)) {
      const words = SPEEDRUN_ALL_WORDS.filter((w) => w.includes(ch));
      if (words.length > 0) {
        const lastIdx = selected.length - 1;
        const baseWords = selected[lastIdx].plain.split(' ').slice(0, 3);
        const extra = toPhraseItem([...baseWords, pickRandom(words, rng)].join(' '), 'sr');
        if (extra && extra.wordCount >= 2 && extra.wordCount <= 4) {
          selected[lastIdx] = extra;
        }
      }
    }
  }

  return shuffleArray(selected, rng);
}

export function synthesizeSpeedrunPhrases(
  rng: () => number = Math.random
): CipherPhraseItem[] {
  return repairOrSynthesizeSpeedrunPhrases([], rng);
}
