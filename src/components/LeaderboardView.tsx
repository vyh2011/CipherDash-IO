import { RefreshCw, Trophy } from 'lucide-react';
import type { LeaderboardEntry } from '../types/cipher';
import { formatStopwatch } from '../utils/a1z26';

interface LeaderboardViewProps {
  entries: LeaderboardEntry[];
  isLoading: boolean;
  error: string | null;
  highlightEntryId?: string | null;
  onRefresh: () => void;
  onStartSpeedrun?: () => void;
  compact?: boolean;
}

export function LeaderboardView({
  entries,
  isLoading,
  error,
  highlightEntryId,
  onRefresh,
  onStartSpeedrun,
  compact = false,
}: LeaderboardViewProps) {
  const visibleEntries = compact ? entries.slice(0, 5) : entries.slice(0, 12);

  return (
    <section
      aria-label="Global Speedrun Leaderboard"
      className="flex h-full min-h-0 w-full flex-col rounded-2xl border-2 border-[#BFDBFE] bg-white p-3 sm:p-4 shadow-[0_4px_0_#DBEAFE]"
    >
      <div className="flex shrink-0 items-start justify-between gap-2 border-b-2 border-[#EFF6FF] pb-2">
        <div className="min-w-0">
          <h2 className="font-display text-sm sm:text-base font-bold text-[#0B2545]">
            {compact ? 'Top Global Times' : 'Global Speedrun Leaderboard'}
          </h2>
          <p className={`mt-0.5 text-[11px] sm:text-xs text-[#3B5978] ${compact ? 'hidden sm:block' : ''}`}>
            5 balanced phrases · 2–4 words each · Full A–Z coverage
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={onRefresh}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 rounded-xl border-2 border-[#DBEAFE] bg-[#F4F9FF] px-2.5 py-1 sm:py-1.5 text-xs font-bold text-[#0B2545] transition-colors hover:border-[#60A5FA] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          {onStartSpeedrun && !compact && (
            <button
              type="button"
              onClick={onStartSpeedrun}
              className="rounded-xl bg-[#2563EB] px-3 py-1.5 text-xs font-bold text-white shadow-[0_3px_0_#1E40AF] transition-all hover:bg-[#3B82F6] active:translate-y-[1px] active:shadow-[0_2px_0_#1E40AF] whitespace-nowrap shrink-0"
            >
              New Speedrun
            </button>
          )}
        </div>
      </div>

      {error ? (
        <div className="mt-3 rounded-xl border-2 border-[#FCA5A5] bg-[#FEF2F2] p-3 text-xs text-[#991B1B]">
          {error}
        </div>
      ) : isLoading && entries.length === 0 ? (
        <div className="my-auto py-4 text-center text-sm text-[#3B5978]">
          Loading global rankings…
        </div>
      ) : visibleEntries.length === 0 ? (
        <div className="my-auto flex flex-col items-center justify-center py-3 text-center">
          <Trophy className="h-5 w-5 text-[#60A5FA]" />
          <p className="mt-1.5 text-xs sm:text-sm font-bold text-[#0B2545]">
            No speedrun times recorded yet
          </p>
          <p className="mt-0.5 max-w-sm text-[11px] sm:text-xs text-[#3B5978]">
            Complete a 5-phrase speedrun challenge to claim the #1 spot on the global leaderboard.
          </p>
        </div>
      ) : (
        <div className="mt-1.5 flex-1 min-h-0 overflow-hidden">
          <table className="w-full border-collapse text-left text-xs sm:text-sm">
            <thead>
              <tr className="border-b-2 border-[#EFF6FF] text-[11px] sm:text-xs font-bold text-[#3B5978]">
                <th className="py-1.5 pr-1.5 sm:pr-3">Rank</th>
                <th className="py-1.5 px-1.5 sm:px-3">Player</th>
                <th className="py-1.5 px-1.5 sm:px-3">Time</th>
                <th className="py-1.5 px-1.5 sm:px-3">Speed</th>
                <th className="py-1.5 pl-1.5 sm:px-3">Accuracy</th>
                {!compact && <th className="hidden sm:table-cell py-1.5 pl-3 text-right">Date</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFF6FF]">
              {visibleEntries.map((entry, idx) => {
                const isHighlighted = highlightEntryId === entry.id;
                const formattedDate = new Date(entry.createdAt).toLocaleDateString(undefined, {
                  month: 'short',
                  day: 'numeric',
                  year: 'numeric',
                });
                const rowPad = compact ? 'py-1 sm:py-1.5' : 'py-2';
                const mobileCompactHide = compact && idx >= 4 ? 'hidden sm:table-row' : '';
                return (
                  <tr
                    key={entry.id}
                    className={`${mobileCompactHide} ${isHighlighted ? 'bg-[#EFF6FF]' : 'hover:bg-[#F4F9FF]'}`}
                  >
                    <td className={`${rowPad} pr-1.5 sm:pr-3 font-mono text-xs font-bold tabular-nums text-[#2563EB] whitespace-nowrap`}>
                      #{idx + 1}
                    </td>
                    <td className={`${rowPad} px-1.5 sm:px-3 font-semibold text-[#0B2545] truncate max-w-[88px] sm:max-w-none`}>
                      {entry.playerName}
                      {isHighlighted && (
                        <span className="ml-1 text-[11px] sm:text-xs font-bold text-[#1D4ED8]">(You)</span>
                      )}
                    </td>
                    <td className={`${rowPad} px-1.5 sm:px-3 font-mono text-xs sm:text-sm font-extrabold tabular-nums text-[#0B2545] whitespace-nowrap`}>
                      {formatStopwatch(entry.elapsedMs)}
                    </td>
                    <td className={`${rowPad} px-1.5 sm:px-3 font-mono text-[11px] sm:text-xs tabular-nums text-[#3B5978] whitespace-nowrap`}>
                      {entry.charsPerSec.toFixed(2)} ch/s
                    </td>
                    <td className={`${rowPad} pl-1.5 sm:px-3 font-mono text-[11px] sm:text-xs tabular-nums text-[#3B5978] whitespace-nowrap`}>
                      {entry.accuracy.toFixed(1)}%
                    </td>
                    {!compact && (
                      <td className={`hidden sm:table-cell ${rowPad} pl-3 text-right text-xs text-[#3B5978] tabular-nums whitespace-nowrap`}>
                        {formattedDate}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
