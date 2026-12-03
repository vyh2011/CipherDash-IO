import { useCallback, useEffect, useState } from 'react';
import type { AppMode, LeaderboardEntry } from './types/cipher';
import { TrainMode } from './components/TrainMode';
import { SpeedrunMode } from './components/SpeedrunMode';
import { LeaderboardView } from './components/LeaderboardView';
import { apiGetJson } from './utils/api';

export default function App() {
  const [mode, setMode] = useState<AppMode>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const paramMode = params.get('mode');
      if (paramMode === 'speedrun' || paramMode === 'leaderboard') {
        return paramMode;
      }
      if (params.get('autostart') === '1') {
        return 'speedrun';
      }
    }
    return 'train';
  });

  const [speedrunAutoStartCount, setSpeedrunAutoStartCount] = useState<number>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('autostart') === '1') return 1;
    }
    return 0;
  });

  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [leaderboardLoading, setLeaderboardLoading] = useState<boolean>(false);
  const [leaderboardError, setLeaderboardError] = useState<string | null>(null);
  const [recentEntryId, setRecentEntryId] = useState<string | null>(null);
  const [userResetSignal, setUserResetSignal] = useState<number>(0);
  const [isSpeedrunActive, setIsSpeedrunActive] = useState<boolean>(false);

  useEffect(() => {
    if (mode !== 'speedrun') {
      setIsSpeedrunActive(false);
    }
  }, [mode]);

  const handleResetUserData = useCallback(() => {
    setRecentEntryId(null);
    setUserResetSignal((n) => n + 1);
    try {
      localStorage.removeItem('cipher26_player_name_v1');
    } catch {
      // Ignore storage errors
    }
  }, []);

  const fetchLeaderboard = useCallback(async () => {
    setLeaderboardLoading(true);
    setLeaderboardError(null);
    try {
      const data = await apiGetJson<{ entries?: LeaderboardEntry[] }>('/api/leaderboard');
      if (!data.entries) {
        throw new Error('Could not load global leaderboard.');
      }
      setLeaderboard(data.entries);
    } catch (err) {
      setLeaderboardError(err instanceof Error ? err.message : 'Failed to load leaderboard.');
    } finally {
      setLeaderboardLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchLeaderboard();
  }, [fetchLeaderboard]);

  const handleStartSpeedrunFromHeader = () => {
    setMode('speedrun');
    setSpeedrunAutoStartCount((n) => n + 1);
  };

  const showHeader = !(mode === 'speedrun' && isSpeedrunActive);

  return (
    <div className="game-canvas-bg flex h-dvh w-full flex-col overflow-hidden text-[#0B2545]">
      {/* Strict 3-Zone Game Top Bar (temporarily hidden during active speedrun) */}
      {showHeader && (
        <header className="shrink-0 overflow-x-hidden border-b-2 border-[#1E3A8A] bg-[#0B2545]">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-1 px-2.5 py-2 sm:gap-8 sm:px-6 sm:py-3">
          {/* Zone 1: Single-element brand wordmark with geometric tile emblem */}
          <button
            type="button"
            onClick={() => setMode('train')}
            className="inline-flex items-center gap-1 font-display text-[13px] font-extrabold tracking-tight text-white whitespace-nowrap shrink-0 sm:gap-2 sm:text-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#38BDF8]"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 28 28"
              className="h-4 w-4 shrink-0 sm:h-6 sm:w-6"
              fill="none"
            >
              <rect x="2" y="2" width="24" height="24" rx="7" fill="#2563EB" stroke="#60A5FA" strokeWidth="2" />
              <path d="M9 17.5H19" stroke="#38BDF8" strokeWidth="2.5" strokeLinecap="round" />
              <path d="M11.5 13.5L14 8.5L16.5 13.5" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M12.2 12.2H15.8" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" />
            </svg>
            <span>CipherDash.IO</span>
          </button>

          {/* Zone 2: Clean single-line navigation links */}
          <nav aria-label="Primary Modes" className="flex items-center gap-2 text-[11px] font-semibold sm:gap-7 sm:text-sm">
            {(
              [
                { id: 'train', label: 'Train' },
                { id: 'speedrun', label: 'Speedrun' },
                { id: 'leaderboard', label: 'Leaderboard' },
              ] as const
            ).map((item) => {
              const active = mode === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setMode(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`border-b-2 py-1 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#38BDF8] ${
                    active
                      ? 'border-[#38BDF8] font-bold text-white'
                      : 'border-transparent text-[#93C5FD] hover:text-white'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 primary action */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={
                mode === 'speedrun'
                  ? () => setMode('train')
                  : handleStartSpeedrunFromHeader
              }
              className="rounded-xl border border-[#60A5FA]/40 bg-[#2563EB] px-2.5 py-1.5 text-[11px] font-bold text-white shadow-[0_3px_0_#1E40AF] transition-all hover:bg-[#3B82F6] active:translate-y-[1px] active:shadow-[0_2px_0_#1E40AF] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#38BDF8] whitespace-nowrap shrink-0 sm:px-4 sm:py-2 sm:text-xs"
            >
              {mode === 'speedrun' ? (
                'Train'
              ) : (
                <>
                  <span className="sm:hidden">Dash</span>
                  <span className="hidden sm:inline">Start Speedrun</span>
                </>
              )}
            </button>
          </div>
        </div>
        </header>
      )}

      <main className="flex-1 min-h-0 overflow-hidden px-3 py-2.5 sm:px-5 sm:py-3.5">
        {mode === 'train' && <TrainMode onResetUserData={handleResetUserData} />}

        {mode === 'speedrun' && (
          <SpeedrunMode
            leaderboard={leaderboard}
            leaderboardLoading={leaderboardLoading}
            leaderboardError={leaderboardError}
            onRefreshLeaderboard={() => void fetchLeaderboard()}
            onLeaderboardUpdated={(entries, entryId) => {
              setLeaderboard(entries);
              setRecentEntryId(entryId);
            }}
            autoStartSignal={speedrunAutoStartCount}
            userResetSignal={userResetSignal}
            onActiveChange={setIsSpeedrunActive}
          />
        )}

        {mode === 'leaderboard' && (
          <div className="mx-auto h-full min-h-0 max-w-6xl">
            <LeaderboardView
              entries={leaderboard}
              isLoading={leaderboardLoading}
              error={leaderboardError}
              highlightEntryId={recentEntryId}
              onRefresh={() => void fetchLeaderboard()}
              onStartSpeedrun={handleStartSpeedrunFromHeader}
            />
          </div>
        )}
      </main>
    </div>
  );
}
