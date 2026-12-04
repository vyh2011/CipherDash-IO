export const STATS_STORAGE_KEY = 'cipher26_train_letter_stats_v1';
export const PLAYER_NAME_KEY = 'cipher26_player_name_v1';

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
