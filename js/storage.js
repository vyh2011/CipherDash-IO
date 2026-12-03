export const STATS_STORAGE_KEY = 'cipher26_train_letter_stats_v1';
export const PLAYER_NAME_KEY = 'cipher26_player_name_v1';
export const LEADERBOARD_STORAGE_KEY = 'cipherdash_leaderboard_v1';
export const GEMINI_KEY_STORAGE_KEY = 'cipherdash_gemini_api_key_v1';

export function loadLetterStats() {
  try {
    const raw = localStorage.getItem(STATS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveLetterStats(stats) {
  try {
    if (!stats || Object.keys(stats).length === 0) {
      localStorage.removeItem(STATS_STORAGE_KEY);
    } else {
      localStorage.setItem(STATS_STORAGE_KEY, JSON.stringify(stats));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function loadPlayerName() {
  try {
    return localStorage.getItem(PLAYER_NAME_KEY) ?? '';
  } catch {
    return '';
  }
}

export function savePlayerName(name) {
  try {
    if (!name) {
      localStorage.removeItem(PLAYER_NAME_KEY);
    } else {
      localStorage.setItem(PLAYER_NAME_KEY, name);
    }
  } catch {
    // Ignore storage errors
  }
}

export function loadGeminiApiKey() {
  try {
    return (localStorage.getItem(GEMINI_KEY_STORAGE_KEY) ?? '').trim();
  } catch {
    return '';
  }
}

export function saveGeminiApiKey(key) {
  try {
    const trimmed = String(key ?? '').trim();
    if (!trimmed) {
      localStorage.removeItem(GEMINI_KEY_STORAGE_KEY);
    } else {
      localStorage.setItem(GEMINI_KEY_STORAGE_KEY, trimmed);
    }
  } catch {
    // Ignore storage errors
  }
}

export function loadLeaderboardEntries() {
  try {
    const raw = localStorage.getItem(LEADERBOARD_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (entry) =>
          entry &&
          typeof entry === 'object' &&
          typeof entry.id === 'string' &&
          typeof entry.playerName === 'string' &&
          typeof entry.elapsedMs === 'number' &&
          entry.elapsedMs > 0
      )
      .sort((a, b) => a.elapsedMs - b.elapsedMs)
      .slice(0, 50);
  } catch {
    return [];
  }
}

function generateId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function saveLeaderboardScore({ playerName, elapsedMs, accuracy, totalChars }) {
  const cleanName = String(playerName ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 24);
  if (!cleanName) {
    throw new Error('Please enter your player name before saving.');
  }

  const cleanElapsed = Math.round(Number(elapsedMs));
  if (!Number.isFinite(cleanElapsed) || cleanElapsed < 100 || cleanElapsed > 3600000) {
    throw new Error('Invalid speedrun time.');
  }

  const cleanTotalChars = Math.max(20, Math.min(400, Math.round(Number(totalChars) || 80)));
  const rawAccuracy = Number(accuracy);
  const cleanAccuracy = Number.isFinite(rawAccuracy)
    ? Math.max(1, Math.min(100, Math.round(rawAccuracy * 10) / 10))
    : 100;
  const charsPerSec = Math.round((cleanTotalChars / (cleanElapsed / 1000)) * 100) / 100;

  const newEntry = {
    id: generateId(),
    playerName: cleanName,
    elapsedMs: cleanElapsed,
    accuracy: cleanAccuracy,
    charsPerSec,
    totalChars: cleanTotalChars,
    createdAt: new Date().toISOString(),
  };

  const existing = loadLeaderboardEntries();
  const updated = [...existing, newEntry].sort((a, b) => a.elapsedMs - b.elapsedMs).slice(0, 100);
  try {
    localStorage.setItem(LEADERBOARD_STORAGE_KEY, JSON.stringify(updated));
  } catch {
    throw new Error('Unable to save score to browser storage.');
  }

  const rank = updated.findIndex((item) => item.id === newEntry.id) + 1;
  return {
    entry: newEntry,
    rank,
    entries: updated.slice(0, 50),
  };
}
