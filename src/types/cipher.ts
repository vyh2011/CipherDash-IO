export type AppMode = 'train' | 'speedrun' | 'leaderboard';

export type TrainDifficulty = 'letters' | 'beginner' | 'intermediate' | 'advanced';

export interface CipherPhraseItem {
  id: string;
  plain: string;
  cipher: string;
  wordCount: number;
  letterCount: number;
}

export interface SpeedrunSessionPayload {
  runId: string;
  phrases: CipherPhraseItem[];
  coveredLetters: string[];
  totalLetters: number;
  model: string;
}

export interface LeaderboardEntry {
  id: string;
  playerName: string;
  elapsedMs: number;
  accuracy: number;
  charsPerSec: number;
  totalChars: number;
  createdAt: string;
}

export interface TrainGenerateRequest {
  count: number;
  wordCount: number;
  difficulty: Exclude<TrainDifficulty, 'letters'>;
  focusLetters?: string[];
}
