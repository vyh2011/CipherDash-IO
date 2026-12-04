import { formatStopwatch } from './a1z26.js';
import { ICONS } from './icons.js';

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderLeaderboardView(
  container,
  {
    entries = [],
    highlightEntryId = null,
    onRefresh,
    onStartSpeedrun,
    compact = false,
    scope = 'global',
    onScopeChange,
    isLoading = false,
    error = null,
    currentUser = null,
    onSignIn,
    onSignOut,
  }
) {
  const isGlobal = scope !== 'local';
  const visibleEntries = compact ? entries.slice(0, 5) : entries.slice(0, 20);

  let bodyHtml = '';
  if (isLoading && visibleEntries.length === 0) {
    bodyHtml = `
      <div class="leaderboard-empty">
        ${ICONS.refreshCw('icon icon-spin')}
        <p class="mt-2 font-display" style="margin:0.5rem 0 0;font-size:0.875rem;font-weight:700;color:#0B2545;">
          Loading global leaderboard…
        </p>
        <p style="margin:0.25rem 0 0;max-width:24rem;font-size:0.75rem;color:#3B5978;">
          Fetching the fastest verified 80-letter speedruns.
        </p>
      </div>
    `;
  } else if (visibleEntries.length === 0) {
    bodyHtml = `
      <div class="leaderboard-empty">
        ${ICONS.trophy('#60A5FA')}
        <p class="mt-2 font-display" style="margin:0.375rem 0 0;font-size:0.875rem;font-weight:700;color:#0B2545;">
          ${isGlobal ? 'No global speedrun times recorded yet' : 'No local speedrun times recorded yet'}
        </p>
        <p style="margin:0.25rem 0 0;max-width:24rem;font-size:0.75rem;color:#3B5978;">
          ${
            isGlobal
              ? 'Complete a 5-phrase, 80-letter speedrun challenge and submit your score to claim #1 worldwide.'
              : 'Complete a 5-phrase speedrun challenge to claim the #1 spot in this browser.'
          }
        </p>
      </div>
    `;
  } else {
    const rowsHtml = visibleEntries
      .map((entry, idx) => {
        const isHighlighted = highlightEntryId === entry.id;
        const formattedDate = new Date(entry.createdAt).toLocaleDateString(undefined, {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        });
        const hideOnMobileCompact = compact && idx >= 4 ? 'leaderboard-mobile-hide' : '';
        return `
          <tr class="${hideOnMobileCompact} ${isHighlighted ? 'is-highlighted' : ''}">
            <td class="col-rank tabular-nums">#${idx + 1}</td>
            <td class="col-player">
              ${escapeHtml(entry.playerName)}
              ${isHighlighted ? '<span style="margin-left:0.25rem;font-size:0.75rem;font-weight:700;color:#1D4ED8;">(You)</span>' : ''}
            </td>
            <td class="col-time tabular-nums">${formatStopwatch(entry.elapsedMs)}</td>
            <td class="col-metric tabular-nums">${Number(entry.charsPerSec).toFixed(2)} ch/s</td>
            <td class="col-metric tabular-nums">${Number(entry.accuracy).toFixed(1)}%</td>
            ${!compact ? `<td class="col-date tabular-nums">${escapeHtml(formattedDate)}</td>` : ''}
          </tr>
        `;
      })
      .join('');

    bodyHtml = `
      <div class="leaderboard-table-wrap">
        <table class="leaderboard-table ${compact ? 'is-compact' : ''}">
          <thead>
            <tr>
              <th>Rank</th>
              <th>Player</th>
              <th>Time</th>
              <th>Speed</th>
              <th>Accuracy</th>
              ${!compact ? '<th class="col-date">Date</th>' : ''}
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;
  }

  const titleText = isGlobal
    ? compact
      ? 'Global Top Times'
      : 'Global Speedrun Leaderboard'
    : compact
      ? 'Local Top Times'
      : 'Local Speedrun Leaderboard';

  const authBtnHtml =
    !compact && isGlobal && (onSignIn || onSignOut)
      ? currentUser
        ? `<button type="button" class="soft-btn" data-lb-signout title="${escapeHtml(currentUser.displayName || 'Signed in')}">Sign Out</button>`
        : `<button type="button" class="soft-btn" data-lb-signin>Sign in with Google</button>`
      : '';

  container.innerHTML = `
    <section aria-label="Global Speedrun Leaderboard" class="game-card leaderboard-card">
      <div class="leaderboard-header">
        <div style="min-width:0;">
          <h2 class="leaderboard-title">${titleText}</h2>
          <p class="leaderboard-subtitle ${compact ? 'desktop-only' : ''}">
            5 balanced phrases · 80 letters total · Full A–Z coverage
          </p>
        </div>
        <div class="leaderboard-actions">
          ${
            onScopeChange
              ? `
            <div class="leaderboard-scope-group" role="group" aria-label="Leaderboard scope">
              <button
                type="button"
                class="leaderboard-scope-btn ${isGlobal ? 'is-active' : ''}"
                data-lb-scope="global"
                aria-pressed="${isGlobal ? 'true' : 'false'}"
              >
                Global
              </button>
              <button
                type="button"
                class="leaderboard-scope-btn ${!isGlobal ? 'is-active' : ''}"
                data-lb-scope="local"
                aria-pressed="${!isGlobal ? 'true' : 'false'}"
              >
                Local
              </button>
            </div>
          `
              : ''
          }
          ${authBtnHtml}
          <button type="button" class="soft-btn" data-lb-refresh ${isLoading ? 'disabled' : ''}>
            ${ICONS.refreshCw(isLoading ? 'icon icon-spin' : 'icon')}
            <span>Refresh</span>
          </button>
          ${
            onStartSpeedrun && !compact
              ? '<button type="button" class="primary-btn" data-lb-start>New Speedrun</button>'
              : ''
          }
        </div>
      </div>
      ${
        error && isGlobal
          ? `<div class="leaderboard-error-note" role="status">${escapeHtml(error)}</div>`
          : ''
      }
      ${bodyHtml}
    </section>
  `;

  container.querySelectorAll('[data-lb-scope]').forEach((btn) => {
    btn.addEventListener('click', () => {
      onScopeChange?.(btn.dataset.lbScope);
    });
  });
  container.querySelector('[data-lb-signin]')?.addEventListener('click', () => onSignIn?.());
  container.querySelector('[data-lb-signout]')?.addEventListener('click', () => onSignOut?.());
  container.querySelector('[data-lb-refresh]')?.addEventListener('click', () => onRefresh?.());
  container.querySelector('[data-lb-start]')?.addEventListener('click', () => onStartSpeedrun?.());
}
