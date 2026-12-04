import {
  SPEEDRUN_PHRASE_COUNT,
  SPEEDRUN_TOTAL_LETTERS,
  countPhraseLetters,
  countSessionLetters,
  evaluateArcadeKeystroke,
  formatStopwatch,
  parseCipherWords,
  validateSpeedrunPhrases,
} from './a1z26.js';
import { createUnderlineBoard, renderMobileTouchKeypad, spawnSparkBurst } from './board.js';
import { getCurrentGlobalUser, submitGlobalLeaderboardScore } from './globalLeaderboard.js';
import { ICONS } from './icons.js';
import { renderLeaderboardView } from './leaderboardView.js';
import {
  buildRoomInviteUrl,
  connectRaceRoom,
  generateRoomCode,
  normalizeRoomCode,
  sanitizePlayerHandle,
  validateRemoteRacePhrases,
} from './raceClient.js';
import { playFeedbackTone } from './sound.js';
import {
  loadPlayerName,
  saveLeaderboardScore,
  savePlayerName,
} from './storage.js';
import { generateSpeedrunSession } from './wordGenerator.js';

function isEditableTextTarget(target) {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = target.type.toLowerCase();
    return !['checkbox', 'radio', 'range', 'button', 'submit', 'reset'].includes(type);
  }
  return false;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function createEmptyOpponent(id, name) {
  return {
    id,
    name: sanitizePlayerHandle(name, 'Opponent'),
    connected: true,
    phraseIndex: 0,
    matchedChars: 0,
    totalChars: 0,
    completedPhrases: 0,
    finishedMs: null,
    accuracy: null,
    charsPerSec: null,
    lastSeenAt: Date.now(),
  };
}

export function mountSpeedrunMode(
  container,
  {
    getLeaderboardState,
    onLeaderboardScopeChange,
    onRefreshLeaderboard,
    onLeaderboardUpdated,
    autoStart = false,
    initialRoomCode = '',
    openRaceModal = false,
    openRaceTab = null,
    onActiveChange,
    onFocusModeChange,
  }
) {
  const cleanInitialRoom = normalizeRoomCode(initialRoomCode);
  const initialTab =
    cleanInitialRoom.length >= 4
      ? 'join'
      : openRaceTab === 'join' || openRaceTab === 'create'
        ? openRaceTab
        : 'create';

  const state = {
    // 'IDLE' | 'LOADING' | 'READY' | 'SOLO_COUNTDOWN' | 'RUNNING' | 'COMPLETED' | 'ROOM_CONNECTING' | 'ROOM_LOBBY' | 'ROOM_COUNTDOWN'
    stage: 'IDLE',
    raceMode: 'solo', // 'solo' | 'room'
    genError: null,
    roomError: null,
    session: null,
    phraseIndex: 0,
    matchedInput: '',
    elapsedMs: 0,
    splits: [],
    totalKeystrokes: 0,
    correctKeystrokes: 0,
    rejection: null,
    rejectionSeq: 0,
    playerName: loadPlayerName(),
    joinCodeInput: cleanInitialRoom,
    raceModalOpen: cleanInitialRoom.length >= 4 ? false : Boolean(openRaceModal),
    raceModalTab: initialTab,
    soloCountdownSeconds: 3,
    isSubmittingGlobal: false,
    saveError: null,
    saveNotice: null,
    savedRank: null,
    savedScope: null,
    savedEntryId: null,
    room: null, // { code, role, status, raceId, countdownSeconds, copiedKind, opponent, hostAlert }
  };

  let timerStart = null;
  let lastPhraseStart = null;
  let rafId = null;
  let rejectionTimer = null;
  let fetchAbort = null;
  let preloadAbort = null;
  let preloadedSession = null;
  let preloadPromise = null;
  let raceConn = null;
  let raceConnectAbort = null;
  let joinRetryTimer = null;
  let presenceCheckTimer = null;
  let countdownInterval = null;
  let soloCountdownInterval = null;
  let copiedResetTimer = null;
  let progressThrottleTimer = null;
  let lastProgressSentAt = 0;
  let destroyed = false;

  let activeBoardCtrl = null;
  let previewBoardCtrl = null;
  let lastProgressPhraseIdx = 0;
  let lastOppCompleted = 0;
  let lastSelfCompleted = 0;
  let lastCelebratedRunKey = '';

  container.innerHTML = `
    <div class="speedrun-root">
      <section aria-label="Speedrun Challenge Arena" class="game-card speedrun-arena is-compact" data-sr-arena>
        <div class="stopwatch-header" data-sr-stopwatch-header></div>
        <div aria-label="Phrase progress" data-testid="speedrun-progress-bars" class="speedrun-progress-bars hidden" data-sr-bars></div>
        <div class="speedrun-body-host" data-sr-body></div>
      </section>
      <div class="speedrun-leaderboard-slot" data-sr-leaderboard></div>
    </div>
  `;

  const el = {
    arena: container.querySelector('[data-sr-arena]'),
    stopwatchHeader: container.querySelector('[data-sr-stopwatch-header]'),
    bars: container.querySelector('[data-sr-bars]'),
    body: container.querySelector('[data-sr-body]'),
    leaderboardSlot: container.querySelector('[data-sr-leaderboard]'),
  };

  function syncFocusAndActive() {
    const s = state.stage;
    const active =
      s === 'LOADING' ||
      s === 'READY' ||
      s === 'SOLO_COUNTDOWN' ||
      s === 'RUNNING' ||
      s === 'ROOM_COUNTDOWN';
    const focus =
      s === 'LOADING' ||
      s === 'READY' ||
      s === 'SOLO_COUNTDOWN' ||
      s === 'RUNNING' ||
      s === 'ROOM_CONNECTING' ||
      s === 'ROOM_LOBBY' ||
      s === 'ROOM_COUNTDOWN' ||
      (s === 'IDLE' && state.raceModalOpen);
    onActiveChange?.(active);
    onFocusModeChange?.(focus);
  }

  function setStage(nextStage) {
    state.stage = nextStage;
    syncFocusAndActive();
  }

  function stopTimerLoop() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function startTimerLoop() {
    stopTimerLoop();
    const tick = () => {
      if (destroyed) return;
      if (timerStart !== null) {
        state.elapsedMs = performance.now() - timerStart;
        const sw = el.stopwatchHeader.querySelector('[data-testid="speedrun-stopwatch"]');
        if (sw) sw.textContent = formatStopwatch(state.elapsedMs);
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  }

  function clearRejection() {
    if (rejectionTimer !== null) {
      window.clearTimeout(rejectionTimer);
      rejectionTimer = null;
    }
    state.rejection = null;
  }

  function clearSoloTimers() {
    if (soloCountdownInterval !== null) {
      window.clearInterval(soloCountdownInterval);
      soloCountdownInterval = null;
    }
  }

  function clearRoomTimers() {
    if (joinRetryTimer !== null) {
      window.clearInterval(joinRetryTimer);
      joinRetryTimer = null;
    }
    if (presenceCheckTimer !== null) {
      window.clearInterval(presenceCheckTimer);
      presenceCheckTimer = null;
    }
    if (countdownInterval !== null) {
      window.clearInterval(countdownInterval);
      countdownInterval = null;
    }
    if (progressThrottleTimer !== null) {
      window.clearTimeout(progressThrottleTimer);
      progressThrottleTimer = null;
    }
  }

  function teardownRoom() {
    clearRoomTimers();
    raceConnectAbort?.abort();
    raceConnectAbort = null;
    if (raceConn) {
      raceConn.destroy();
      raceConn = null;
    }
    state.room = null;
    state.raceMode = 'solo';
  }

  function triggerRejection(charIndex, letter, reason = 'wrong_letter') {
    if (rejectionTimer !== null) {
      window.clearTimeout(rejectionTimer);
    }
    state.rejectionSeq += 1;
    state.rejection = {
      charIndex,
      letter,
      id: state.rejectionSeq,
      reason,
    };
    updateActiveBoard();
    rejectionTimer = window.setTimeout(() => {
      state.rejection = null;
      rejectionTimer = null;
      if (!destroyed && state.stage === 'RUNNING') {
        updateActiveBoard();
      }
    }, 380);
  }

  function isValidSpeedrunSession(data) {
    if (!data?.phrases || data.phrases.length !== SPEEDRUN_PHRASE_COUNT) return false;
    return validateSpeedrunPhrases(data.phrases.map((p) => p.plain)).valid;
  }

  function startBackgroundPreload() {
    if (preloadedSession && isValidSpeedrunSession(preloadedSession)) {
      return Promise.resolve(preloadedSession);
    }
    preloadedSession = null;
    if (preloadPromise) return preloadPromise;

    const controller = new AbortController();
    preloadAbort = controller;

    preloadPromise = generateSpeedrunSession()
      .then((data) => {
        if (destroyed || !isValidSpeedrunSession(data)) {
          return null;
        }
        preloadedSession = data;
        return data;
      })
      .catch(() => null)
      .finally(() => {
        if (preloadAbort === controller) {
          preloadPromise = null;
        }
      });

    return preloadPromise;
  }

  function getAccuracyPct() {
    return state.totalKeystrokes > 0
      ? Math.min(100, Math.round((state.correctKeystrokes / state.totalKeystrokes) * 1000) / 10)
      : 100;
  }

  function getSessionTotalLetters() {
    if (!state.session?.phrases) return 0;
    return countSessionLetters(state.session.phrases);
  }

  function getMyProgressSnapshot() {
    if (!state.session?.phrases) {
      return { phraseIndex: 0, matchedChars: 0, totalChars: 0, completedPhrases: 0 };
    }
    let matchedBefore = 0;
    for (let i = 0; i < state.phraseIndex; i++) {
      const p = state.session.phrases[i];
      matchedBefore += p ? (Number.isFinite(p.letterCount) ? p.letterCount : countPhraseLetters(p.plain)) : 0;
    }
    const totalLetters = getSessionTotalLetters();
    const matchedCurrentLetters = state.matchedInput.replace(/[^A-Z]/g, '').length;
    const matchedChars =
      state.stage === 'COMPLETED'
        ? totalLetters
        : Math.min(totalLetters, matchedBefore + matchedCurrentLetters);
    const completedPhrases =
      state.stage === 'COMPLETED' ? state.session.phrases.length : state.phraseIndex;
    return {
      phraseIndex: state.phraseIndex,
      matchedChars,
      totalChars: totalLetters,
      completedPhrases,
    };
  }

  function publishLiveProgress(force = false) {
    if (state.raceMode !== 'room' || !raceConn || !state.room) return;
    const snap = getMyProgressSnapshot();
    const sendNow = () => {
      lastProgressSentAt = performance.now();
      raceConn?.publish('race:progress', {
        raceId: state.room?.raceId,
        ...snap,
      });
    };

    if (force) {
      if (progressThrottleTimer !== null) {
        window.clearTimeout(progressThrottleTimer);
        progressThrottleTimer = null;
      }
      sendNow();
      return;
    }

    const elapsedSinceLast = performance.now() - lastProgressSentAt;
    if (elapsedSinceLast >= 110) {
      if (progressThrottleTimer !== null) {
        window.clearTimeout(progressThrottleTimer);
        progressThrottleTimer = null;
      }
      sendNow();
    } else if (progressThrottleTimer === null) {
      progressThrottleTimer = window.setTimeout(() => {
        progressThrottleTimer = null;
        if (!destroyed && state.raceMode === 'room' && state.stage === 'RUNNING') {
          const latest = getMyProgressSnapshot();
          lastProgressSentAt = performance.now();
          raceConn?.publish('race:progress', {
            raceId: state.room?.raceId,
            ...latest,
          });
        }
      }, Math.max(20, 110 - elapsedSinceLast));
    }
  }

  function renderHeaderAndBars() {
    const isSessionActive =
      state.stage === 'READY' ||
      state.stage === 'SOLO_COUNTDOWN' ||
      state.stage === 'RUNNING' ||
      state.stage === 'COMPLETED' ||
      state.stage === 'ROOM_COUNTDOWN';
    const isExpandedStage =
      state.stage === 'LOADING' ||
      state.stage === 'READY' ||
      state.stage === 'SOLO_COUNTDOWN' ||
      state.stage === 'RUNNING' ||
      state.stage === 'ROOM_CONNECTING' ||
      state.stage === 'ROOM_LOBBY' ||
      state.stage === 'ROOM_COUNTDOWN';

    el.arena.classList.toggle('is-compact', !isExpandedStage);
    el.arena.classList.toggle('is-expanded', isExpandedStage);

    const statusText =
      state.stage === 'IDLE'
        ? 'Solo 3s countdown or 1v1 live race'
        : state.stage === 'LOADING'
          ? `Preparing ${SPEEDRUN_PHRASE_COUNT}-phrase run…`
          : state.stage === 'ROOM_CONNECTING'
            ? `Connecting to room ${state.room?.code ?? ''}…`
            : state.stage === 'ROOM_LOBBY'
              ? `1v1 Live Room · Code ${state.room?.code ?? ''}`
              : state.stage === 'ROOM_COUNTDOWN'
                ? `Race starting in ${state.room?.countdownSeconds ?? 3}…`
                : state.stage === 'READY'
                  ? 'Confirm readiness to start countdown'
                  : state.stage === 'SOLO_COUNTDOWN'
                    ? `Starting in ${state.soloCountdownSeconds}…`
                    : state.stage === 'RUNNING'
                      ? state.raceMode === 'room'
                        ? '1v1 Live Race active'
                        : 'Clock running'
                      : 'Run complete';

    const canLeaveRoom =
      state.raceMode === 'room' &&
      (state.stage === 'ROOM_CONNECTING' ||
        state.stage === 'ROOM_LOBBY' ||
        state.stage === 'ROOM_COUNTDOWN' ||
        state.stage === 'RUNNING');

    el.stopwatchHeader.innerHTML = `
      <div class="stopwatch-left">
        <div
          aria-label="Speedrun Stopwatch"
          data-testid="speedrun-stopwatch"
          class="stopwatch-readout ${
            state.stage === 'RUNNING'
              ? 'is-running'
              : state.stage === 'COMPLETED'
                ? 'is-completed'
                : ''
          }"
        >${formatStopwatch(state.elapsedMs)}</div>
        <span class="stopwatch-status-label">${escapeHtml(statusText)}</span>
      </div>
      ${
        isSessionActive && state.session
          ? `
        <div class="stopwatch-right">
          <div class="speedrun-progress-meta tabular-nums">
            <span style="font-weight:700;color:#0B2545;">
              Phrase ${state.stage === 'COMPLETED' ? SPEEDRUN_PHRASE_COUNT : state.phraseIndex + 1} of ${SPEEDRUN_PHRASE_COUNT}
            </span>
            <span style="margin:0 0.375rem;" aria-hidden="true">·</span>
            <span style="font-weight:600;">Accuracy ${getAccuracyPct().toFixed(0)}%</span>
          </div>
          ${
            state.stage !== 'COMPLETED'
              ? `<button type="button" class="soft-btn" data-sr-abort>${canLeaveRoom ? 'Leave Room' : 'Abort Run'}</button>`
              : ''
          }
        </div>
      `
          : canLeaveRoom
            ? `
        <div class="stopwatch-right">
          <button type="button" class="soft-btn" data-sr-abort>Leave Room</button>
        </div>
      `
            : ''
      }
    `;

    el.stopwatchHeader.querySelector('[data-sr-abort]')?.addEventListener('click', (e) => {
      if (e.detail > 0) e.currentTarget.blur();
      abortRun();
    });

    if (state.stage === 'RUNNING' && state.session) {
      const newlyDoneIdx = state.phraseIndex > lastProgressPhraseIdx ? state.phraseIndex - 1 : -1;
      lastProgressPhraseIdx = state.phraseIndex;
      el.bars.classList.remove('hidden');
      el.bars.innerHTML = state.session.phrases
        .map(
          (_, idx) => `
          <div class="progress-segment ${
            idx < state.phraseIndex
              ? `is-done${idx === newlyDoneIdx ? ' animate-segment-done' : ''}`
              : idx === state.phraseIndex
                ? 'is-current'
                : ''
          }"></div>
        `
        )
        .join('');
    } else {
      lastProgressPhraseIdx = 0;
      el.bars.classList.add('hidden');
      el.bars.innerHTML = '';
    }
  }

  function renderLeaderboardSection() {
    const showLeaderboard = state.stage === 'IDLE' || state.stage === 'COMPLETED';
    el.leaderboardSlot.classList.toggle('hidden', !showLeaderboard);
    if (!showLeaderboard) return;

    const lb = getLeaderboardState?.() || {
      scope: 'global',
      entries: [],
      isLoading: false,
      error: null,
      currentUser: null,
    };

    renderLeaderboardView(el.leaderboardSlot, {
      entries: lb.entries,
      highlightEntryId: state.savedEntryId,
      scope: lb.scope,
      onScopeChange: (nextScope) => onLeaderboardScopeChange?.(nextScope),
      isLoading: lb.isLoading,
      error: lb.error,
      currentUser: lb.currentUser,
      onRefresh: () => onRefreshLeaderboard?.(),
      compact: true,
    });
  }

  function updateOpponentBanner() {
    if (state.raceMode !== 'room' || !state.room) return;
    const banner = el.body.querySelector('[data-sr-opponent-strip]');
    if (!banner) return;

    const myName = sanitizePlayerHandle(state.playerName, state.room.role === 'host' ? 'Host' : 'Challenger');
    const mySnap = getMyProgressSnapshot();
    const myPct = mySnap.totalChars > 0 ? Math.round((mySnap.matchedChars / mySnap.totalChars) * 100) : 0;
    const selfHopped = mySnap.completedPhrases > lastSelfCompleted;
    lastSelfCompleted = mySnap.completedPhrases;

    const opp = state.room.opponent;
    const oppTotal = opp?.totalChars || mySnap.totalChars || 1;
    const oppPct = opp
      ? opp.finishedMs !== null
        ? 100
        : Math.min(100, Math.round((opp.matchedChars / oppTotal) * 100))
      : 0;
    const oppDoneCount = opp?.completedPhrases ?? 0;
    const oppHopped = oppDoneCount > lastOppCompleted;
    lastOppCompleted = oppDoneCount;
    const oppStatus = !opp
      ? 'No opponent'
      : opp.finishedMs !== null
        ? `Finished ${formatStopwatch(opp.finishedMs)}`
        : !opp.connected
          ? 'Disconnected'
          : `Phrase ${Math.min(SPEEDRUN_PHRASE_COUNT, opp.phraseIndex + 1)}/${SPEEDRUN_PHRASE_COUNT} · ${oppPct}%`;

    banner.innerHTML = `
      <div class="race-racer-pill is-self ${selfHopped ? 'animate-racer-hop' : ''}">
        <div class="race-racer-top">
          <span class="race-racer-name">${escapeHtml(myName)} (You)</span>
          <span class="race-racer-stat tabular-nums">Phrase ${Math.min(SPEEDRUN_PHRASE_COUNT, state.phraseIndex + 1)}/${SPEEDRUN_PHRASE_COUNT} · ${myPct}%</span>
        </div>
        <div class="race-mini-track">
          <div class="race-mini-fill is-self" style="width:${myPct}%;"></div>
        </div>
      </div>
      <div class="race-racer-pill is-opponent ${opp && !opp.connected ? 'is-offline' : ''} ${oppHopped ? 'animate-racer-hop' : ''}">
        <div class="race-racer-top">
          <span class="race-racer-name">${escapeHtml(opp?.name ?? 'Opponent')}</span>
          <span class="race-racer-stat tabular-nums">${escapeHtml(oppStatus)}</span>
        </div>
        <div class="race-mini-track">
          <div class="race-mini-fill is-opponent" style="width:${oppPct}%;"></div>
        </div>
      </div>
    `;
  }

  function updateCompletedRaceBanner() {
    if (state.raceMode !== 'room' || !state.room) return;
    const vsSlot = el.body.querySelector('[data-sr-vs-result]');
    if (!vsSlot) return;

    const opp = state.room.opponent;
    const myName = sanitizePlayerHandle(state.playerName, state.room.role === 'host' ? 'Host' : 'Challenger');
    const myAcc = getAccuracyPct();
    const totalChars = getSessionTotalLetters();
    const myCps = state.elapsedMs > 0 ? totalChars / (state.elapsedMs / 1000) : 0;

    if (!opp) {
      vsSlot.innerHTML = `
        <div class="race-result-banner is-waiting">
          <span>Opponent left the room. Your time: <strong class="font-mono tabular-nums">${formatStopwatch(state.elapsedMs)}</strong></span>
        </div>
      `;
      return;
    }

    if (opp.finishedMs === null) {
      const oppTotal = opp.totalChars || totalChars || 1;
      const oppPct = Math.min(100, Math.round((opp.matchedChars / oppTotal) * 100));
      vsSlot.innerHTML = `
        <div class="race-result-banner is-waiting">
          <div class="race-result-head">
            <span>You finished! Watching <strong>${escapeHtml(opp.name)}</strong>…</span>
            <span class="font-mono tabular-nums" style="font-weight:700;">${
              opp.connected
                ? `Phrase ${Math.min(SPEEDRUN_PHRASE_COUNT, opp.phraseIndex + 1)}/${SPEEDRUN_PHRASE_COUNT} (${oppPct}%)`
                : 'Opponent disconnected'
            }</span>
          </div>
          <div class="race-mini-track" style="margin-top:0.375rem;">
            <div class="race-mini-fill is-opponent" style="width:${oppPct}%;"></div>
          </div>
        </div>
      `;
      return;
    }

    const diffMs = Math.abs(state.elapsedMs - opp.finishedMs);
    const diffSec = (diffMs / 1000).toFixed(2);
    const outcome =
      diffMs < 15
        ? 'tie'
        : state.elapsedMs < opp.finishedMs
          ? 'win'
          : 'loss';

    const headline =
      outcome === 'tie'
        ? `Dead heat with ${escapeHtml(opp.name)}!`
        : outcome === 'win'
          ? `You defeated ${escapeHtml(opp.name)} by ${diffSec}s!`
          : `${escapeHtml(opp.name)} finished ${diffSec}s faster`;

    vsSlot.innerHTML = `
      <div class="race-result-banner ${outcome === 'win' ? 'is-win' : outcome === 'loss' ? 'is-loss' : 'is-waiting'}">
        <div class="race-result-headline">
          ${outcome === 'win' ? ICONS.trophy('#059669') : ICONS.flag()}
          <span>${headline}</span>
        </div>
        <div class="race-vs-grid">
          <div class="race-vs-col ${outcome === 'win' ? 'is-winner' : ''}">
            <span class="race-vs-label">${escapeHtml(myName)} (You)</span>
            <span class="race-vs-time font-mono tabular-nums">${formatStopwatch(state.elapsedMs)}</span>
            <span class="race-vs-meta tabular-nums">${myAcc.toFixed(1)}% · ${myCps.toFixed(2)} ch/s</span>
          </div>
          <div class="race-vs-col ${outcome === 'loss' ? 'is-winner' : ''}">
            <span class="race-vs-label">${escapeHtml(opp.name)}</span>
            <span class="race-vs-time font-mono tabular-nums">${formatStopwatch(opp.finishedMs)}</span>
            <span class="race-vs-meta tabular-nums">${(opp.accuracy ?? 100).toFixed(1)}% · ${(opp.charsPerSec ?? 0).toFixed(2)} ch/s</span>
          </div>
        </div>
      </div>
    `;
    if (outcome === 'win') {
      const winKey = `win:${state.room.raceId || state.session?.runId || ''}`;
      if (lastCelebratedRunKey !== winKey) {
        lastCelebratedRunKey = winKey;
        spawnSparkBurst(vsSlot.querySelector('.race-result-banner') || vsSlot, 10);
      }
    }
  }

  function updateActiveBoard() {
    if (!state.session || state.stage !== 'RUNNING') return;
    const currentPhrase = state.session.phrases[state.phraseIndex];
    if (!currentPhrase || !activeBoardCtrl) return;

    const nextExpected =
      state.matchedInput.length < currentPhrase.plain.length
        ? currentPhrase.plain[state.matchedInput.length]
        : null;

    activeBoardCtrl.setWords(parseCipherWords(currentPhrase.plain), {
      matchedCount: state.matchedInput.length,
      rejection: state.rejection,
      showActiveCursor: true,
      nextIsSpace: nextExpected === ' ',
    });

    const liveStatusEl = el.body.querySelector('[data-sr-live-status]');
    const wordCountEl = el.body.querySelector('[data-sr-word-count]');
    if (liveStatusEl) {
      if (state.rejection?.reason === 'need_space') {
        liveStatusEl.innerHTML =
          '<span class="animate-status-shake" style="display:inline-block;color:#DC2626;">Word finished — press Spacebar before the next word!</span>';
      } else if (state.rejection) {
        liveStatusEl.innerHTML = `<span class="animate-status-shake" style="display:inline-block;color:#DC2626;">Rejected ${escapeHtml(state.rejection.letter)} — keep typing!</span>`;
      } else if (nextExpected === ' ') {
        liveStatusEl.innerHTML =
          '<span class="animate-status-pop" style="display:inline-block;color:#1D4ED8;">Word complete · Press Spacebar for next word</span>';
      } else {
        liveStatusEl.innerHTML = `<span class="tabular-nums" style="color:#3B5978;">${state.matchedInput.length} / ${currentPhrase.plain.length} matched</span>`;
      }
    }
    if (wordCountEl) {
      wordCountEl.textContent = `${currentPhrase.wordCount} words`;
    }
    updateOpponentBanner();
  }

  function copyWithFeedback(text, kind) {
    if (copiedResetTimer !== null) window.clearTimeout(copiedResetTimer);
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
    if (state.room) {
      state.room.copiedKind = kind;
      renderStageBody();
      copiedResetTimer = window.setTimeout(() => {
        if (state.room) {
          state.room.copiedKind = null;
          if (state.stage === 'ROOM_LOBBY') renderStageBody();
        }
      }, 1800);
    }
  }

  function closeRaceEntryModal({ restoreFocus = false } = {}) {
    if (!state.raceModalOpen) return;
    state.raceModalOpen = false;
    syncFocusAndActive();
    renderModals();
    const trigger = el.body.querySelector('[data-sr-live-race-btn]');
    if (trigger) {
      trigger.classList.remove('is-open');
      trigger.setAttribute('aria-expanded', 'false');
      if (restoreFocus) trigger.focus();
    }
  }

  function renderModals() {
    const modalRoot = document.getElementById('modal-root');
    if (!modalRoot) return;

    if (state.stage === 'READY' && state.raceMode === 'solo') {
      modalRoot.innerHTML = `
        <div
          id="sr-solo-ready-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sr-solo-ready-title"
          class="modal-backdrop solo-ready-backdrop"
          data-sr-solo-ready-backdrop
        >
          <div class="solo-ready-panel">
            <div class="solo-ready-badge" aria-hidden="true">${ICONS.play()}</div>
            <h2 id="sr-solo-ready-title" class="solo-ready-title">Solo 80-Letter Speedrun</h2>
            <p class="solo-ready-text">
              Solve ${SPEEDRUN_PHRASE_COUNT} A–Z cipher phrases totaling ${SPEEDRUN_TOTAL_LETTERS} letters. Pressing &ldquo;I&rsquo;m Ready!&rdquo; launches a 3-second countdown, then the board appears and the stopwatch begins immediately.
            </p>
            <div class="solo-ready-actions">
              <button type="button" class="primary-btn solo-ready-btn" data-sr-solo-ready>
                I'm Ready!
              </button>
              <button type="button" class="solo-ready-cancel-btn" data-sr-solo-cancel>
                Cancel
              </button>
            </div>
          </div>
        </div>
      `;

      const readyBtn = modalRoot.querySelector('[data-sr-solo-ready]');
      readyBtn?.addEventListener('click', (e) => {
        if (e.detail > 0) e.currentTarget.blur();
        startSoloCountdown();
      });
      modalRoot.querySelector('[data-sr-solo-cancel]')?.addEventListener('click', () => {
        abortRun();
      });
      readyBtn?.focus();
      return;
    }

    if (!state.raceModalOpen || state.stage !== 'IDLE') {
      if (
        modalRoot.querySelector('[data-sr-race-modal-backdrop]') ||
        modalRoot.querySelector('[data-sr-solo-ready-backdrop]')
      ) {
        modalRoot.innerHTML = '';
      }
      return;
    }

    const activeTab = state.raceModalTab === 'join' ? 'join' : 'create';
    const isCreate = activeTab === 'create';

    modalRoot.innerHTML = `
      <div
        id="sr-live-race-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sr-race-modal-title"
        class="modal-backdrop race-modal-backdrop"
        data-sr-race-modal-backdrop
      >
        <div class="race-modal-panel" data-sr-race-modal-panel>
          <div class="race-modal-header">
            <div class="race-modal-heading-group">
              <div class="race-modal-icon-badge" aria-hidden="true">
                ${ICONS.users()}
              </div>
              <div>
                <h2 id="sr-race-modal-title" class="race-modal-title">1v1 Live Race</h2>
                <p class="race-modal-subtitle">
                  Race another player head-to-head on the exact same 5 A–Z phrases using a room code.
                </p>
              </div>
            </div>
            <button
              type="button"
              class="soft-btn race-modal-close-btn"
              aria-label="Close 1v1 Live Race dialog"
              data-sr-race-modal-close
            >
              ${ICONS.x()}
              <span>Close</span>
            </button>
          </div>

          <div role="tablist" aria-label="1v1 Room Mode" class="race-modal-tabs">
            <button
              type="button"
              role="tab"
              aria-selected="${isCreate ? 'true' : 'false'}"
              class="race-modal-tab-btn ${isCreate ? 'is-active' : ''}"
              data-sr-race-tab="create"
            >
              Create Room
            </button>
            <button
              type="button"
              role="tab"
              aria-selected="${!isCreate ? 'true' : 'false'}"
              class="race-modal-tab-btn ${!isCreate ? 'is-active' : ''}"
              data-sr-race-tab="join"
            >
              Join Room
            </button>
          </div>

          ${
            state.roomError
              ? `<div class="race-modal-error animate-status-shake" role="alert">${escapeHtml(state.roomError)}</div>`
              : ''
          }

          <div class="race-modal-body" data-sr-race-tab-panel>
            ${
              isCreate
                ? `
                  <div class="race-modal-pane animate-tab-panel" role="tabpanel" aria-label="Create Room">
                    <div class="race-modal-pane-copy">
                      <h3 class="race-modal-pane-title">Host a Private 1v1 Race Room</h3>
                      <p class="race-modal-pane-desc">
                        Generate an instant 6-character room code and shareable link. Once your challenger joins the lobby, start the synchronized 3-second countdown.
                      </p>
                    </div>

                    <div class="race-modal-highlights">
                      <div class="race-modal-highlight-item">
                        <span class="race-modal-highlight-label">Shared 5-Phrase Seed</span>
                        <span class="race-modal-highlight-sub">Both racers solve the exact same 80-letter A–Z sequence</span>
                      </div>
                      <div class="race-modal-highlight-item">
                        <span class="race-modal-highlight-label">Live Progress Track</span>
                        <span class="race-modal-highlight-sub">Watch your opponent advance word by word in real time</span>
                      </div>
                      <div class="race-modal-highlight-item">
                        <span class="race-modal-highlight-label">Instant Rematch</span>
                        <span class="race-modal-highlight-sub">Compare finish times and launch fresh sets immediately</span>
                      </div>
                    </div>

                    <div class="race-modal-form-card">
                      <label for="sr-modal-name-create" class="race-modal-field-label">Your Racer Name</label>
                      <input
                        id="sr-modal-name-create"
                        type="text"
                        maxlength="24"
                        value="${escapeHtml(state.playerName)}"
                        placeholder="Enter your racer name (optional)"
                        class="text-input race-modal-input"
                        data-sr-race-name
                      />
                      <div class="race-modal-cta-row">
                        <button type="button" class="primary-btn race-modal-primary-btn" data-sr-create-room>
                          ${ICONS.users()}
                          <span>Create Live Room</span>
                        </button>
                      </div>
                    </div>
                  </div>
                `
                : `
                  <form class="race-modal-pane animate-tab-panel" role="tabpanel" aria-label="Join Room" data-sr-join-form>
                    <div class="race-modal-pane-copy">
                      <h3 class="race-modal-pane-title">Join a Friend&rsquo;s Room Code</h3>
                      <p class="race-modal-pane-desc">
                        Enter the 4–6 character room code shared by the host to connect to their live lobby and prepare for the countdown.
                      </p>
                    </div>

                    <div class="race-modal-form-card">
                      <div class="race-modal-fields-grid">
                        <div class="race-modal-field">
                          <label for="sr-modal-name-join" class="race-modal-field-label">Your Racer Name</label>
                          <input
                            id="sr-modal-name-join"
                            type="text"
                            maxlength="24"
                            value="${escapeHtml(state.playerName)}"
                            placeholder="Enter your racer name (optional)"
                            class="text-input race-modal-input"
                            data-sr-race-name
                          />
                        </div>
                        <div class="race-modal-field">
                          <label for="sr-modal-code-join" class="race-modal-field-label">Room Code</label>
                          <input
                            id="sr-modal-code-join"
                            type="text"
                            maxlength="6"
                            value="${escapeHtml(state.joinCodeInput)}"
                            placeholder="AB12CD"
                            autocomplete="off"
                            spellcheck="false"
                            class="text-input race-modal-input race-modal-code-input font-mono"
                            data-sr-join-code
                          />
                        </div>
                      </div>
                      <div class="race-modal-cta-row">
                        <button type="submit" class="primary-btn race-modal-primary-btn" data-sr-join-submit>
                          ${ICONS.play()}
                          <span>Join Live Room</span>
                        </button>
                      </div>
                    </div>
                  </form>
                `
            }
          </div>
        </div>
      </div>
    `;

    const backdrop = modalRoot.querySelector('[data-sr-race-modal-backdrop]');
    const panel = modalRoot.querySelector('[data-sr-race-modal-panel]');
    backdrop?.addEventListener('click', (e) => {
      if (panel && !panel.contains(e.target)) {
        closeRaceEntryModal({ restoreFocus: true });
      }
    });

    modalRoot.querySelector('[data-sr-race-modal-close]')?.addEventListener('click', () => {
      closeRaceEntryModal({ restoreFocus: true });
    });

    modalRoot.querySelectorAll('[data-sr-race-tab]').forEach((tabBtn) => {
      tabBtn.addEventListener('click', (e) => {
        if (e.detail > 0) tabBtn.blur();
        const nextTab = tabBtn.dataset.srRaceTab === 'join' ? 'join' : 'create';
        if (nextTab === state.raceModalTab) return;
        state.raceModalTab = nextTab;
        state.roomError = null;
        renderModals();
      });
    });

    const raceNameInput = modalRoot.querySelector('[data-sr-race-name]');
    raceNameInput?.addEventListener('input', (e) => {
      state.playerName = e.target.value;
    });
    raceNameInput?.addEventListener('blur', () => {
      if (state.playerName.trim()) {
        savePlayerName(state.playerName.trim());
      }
    });

    const joinCodeInput = modalRoot.querySelector('[data-sr-join-code]');
    joinCodeInput?.addEventListener('input', (e) => {
      const clean = normalizeRoomCode(e.target.value);
      state.joinCodeInput = clean;
      if (e.target.value !== clean) e.target.value = clean;
    });

    modalRoot.querySelector('[data-sr-create-room]')?.addEventListener('click', (e) => {
      if (e.detail > 0) e.currentTarget.blur();
      void createRaceRoom();
    });

    modalRoot.querySelector('[data-sr-join-form]')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const code = normalizeRoomCode(state.joinCodeInput);
      if (code.length < 4) {
        state.roomError = 'Enter a valid 4–6 character room code.';
        renderModals();
        modalRoot.querySelector('[data-sr-join-code]')?.focus();
        return;
      }
      void joinRaceRoom(code);
    });

    if (isCreate) {
      raceNameInput?.focus();
    } else {
      joinCodeInput?.focus();
    }
  }

  function renderStageBody() {
    renderHeaderAndBars();
    renderLeaderboardSection();

    if (state.stage === 'IDLE') {
      activeBoardCtrl = null;
      const errBanner = state.roomError || state.genError;
      el.body.innerHTML = `
        <div class="speedrun-idle-grid">
          <div class="idle-left-col">
            <h1 class="idle-title">${SPEEDRUN_PHRASE_COUNT}-Phrase A1Z26 Speedrun</h1>
            <p class="idle-desc">
              Solve ${SPEEDRUN_PHRASE_COUNT} phrases totaling 80 letters: the first 4 phrases are 15–20 letters (3–4 dictionary words) covering all 26 letters A–Z, and the final phrase balances the total to 80. Race solo or challenge a friend live with a room code.
            </p>
            ${
              errBanner
                ? `<div style="margin-top:0.5rem;border-radius:0.75rem;border:2px solid #FCA5A5;background:#FEF2F2;padding:0.4375rem 0.625rem;font-size:0.75rem;font-weight:600;color:#991B1B;">${escapeHtml(errBanner)}</div>`
                : ''
            }
            <div class="idle-actions">
              <button type="button" class="primary-btn idle-action-btn" data-sr-start>
                ${ICONS.play()}
                <span>Solo Speedrun</span>
              </button>
              <button
                type="button"
                class="race-launch-btn idle-action-btn ${state.raceModalOpen ? 'is-open' : ''}"
                data-sr-live-race-btn
                aria-haspopup="dialog"
                aria-expanded="${state.raceModalOpen ? 'true' : 'false'}"
                aria-controls="sr-live-race-dialog"
              >
                ${ICONS.users()}
                <span>1v1 Live Race</span>
              </button>
            </div>
          </div>

          <div class="idle-preview-card">
            <p class="idle-preview-kicker">Underline Board Preview</p>
            <div data-sr-preview-mount></div>
            <p class="idle-preview-caption">
              Each number sits beneath an underline. Spaces separate words — press
              <span class="font-mono" style="font-weight:700;color:#0B2545;">CAT DOG</span> with Spacebar between words.
            </p>
          </div>
        </div>
      `;

      previewBoardCtrl = createUnderlineBoard(el.body.querySelector('[data-sr-preview-mount]'), {
        size: 'compact',
        testId: 'speedrun-preview-board',
      });
      previewBoardCtrl.setWords(parseCipherWords('CAT DOG'), {
        matchedCount: 3,
        showActiveCursor: false,
      });

      el.body.querySelector('[data-sr-start]').addEventListener('click', (e) => {
        if (e.detail > 0) e.currentTarget.blur();
        state.raceModalOpen = false;
        syncFocusAndActive();
        renderModals();
        void generateSpeedrun();
      });

      const liveRaceBtn = el.body.querySelector('[data-sr-live-race-btn]');
      liveRaceBtn?.addEventListener('click', (e) => {
        if (e.detail > 0) e.currentTarget.blur();
        state.raceModalOpen = !state.raceModalOpen;
        syncFocusAndActive();
        liveRaceBtn.classList.toggle('is-open', state.raceModalOpen);
        liveRaceBtn.setAttribute('aria-expanded', state.raceModalOpen ? 'true' : 'false');
        renderModals();
      });

      renderModals();
      return;
    }

    renderModals();

    if (state.stage === 'LOADING') {
      activeBoardCtrl = null;
      el.body.innerHTML = `
        <div class="loading-box">
          ${ICONS.refreshCw('icon icon-spin')}
          <p class="loading-title">Generating ${SPEEDRUN_PHRASE_COUNT}-phrase 80-letter speedrun…</p>
          <p class="loading-sub">Verifying 15–20 letter drills, A–Z coverage in the first 4 phrases, and an exact 80-letter total</p>
        </div>
      `;
      return;
    }

    if (state.stage === 'READY') {
      activeBoardCtrl = null;
      el.body.innerHTML = `
        <div class="loading-box">
          <p class="loading-title">Speedrun Phrases Ready</p>
          <p class="loading-sub">Confirm &ldquo;I&rsquo;m Ready!&rdquo; in the popup to begin your 3-second countdown</p>
        </div>
      `;
      return;
    }

    if (state.stage === 'SOLO_COUNTDOWN') {
      activeBoardCtrl = null;
      el.body.innerHTML = `
        <div class="loading-box">
          <div class="countdown-num font-mono tabular-nums animate-countdown-pop" data-testid="race-countdown-value">
            ${state.soloCountdownSeconds}
          </div>
          <p class="loading-title">Solo Speedrun Starting…</p>
          <p class="loading-sub">${SPEEDRUN_PHRASE_COUNT} phrases · ${SPEEDRUN_TOTAL_LETTERS} letters · Hands on keys!</p>
        </div>
      `;
      return;
    }

    if (state.stage === 'ROOM_CONNECTING' && state.room) {
      activeBoardCtrl = null;
      el.body.innerHTML = `
        <div class="loading-box">
          ${ICONS.refreshCw('icon icon-spin')}
          <p class="loading-title">Connecting to 1v1 Room <span class="font-mono">${escapeHtml(state.room.code)}</span>…</p>
          <p class="loading-sub">Opening live WebSocket channel for real-time race sync</p>
        </div>
      `;
      return;
    }

    if (state.stage === 'ROOM_LOBBY' && state.room) {
      activeBoardCtrl = null;
      const r = state.room;
      const myName = sanitizePlayerHandle(state.playerName, r.role === 'host' ? 'Host' : 'Challenger');
      const opp = r.opponent;
      const canStart = r.role === 'host' && Boolean(opp && opp.connected) && Boolean(state.session);
      const inviteUrl = buildRoomInviteUrl(r.code);

      el.body.innerHTML = `
        <div class="room-lobby-wrap">
          <div class="room-lobby-top">
            <div class="room-code-block">
              <span class="section-kicker" style="font-size:0.6875rem;">Room Code</span>
              <div class="room-code-row">
                <span class="room-code-badge font-mono" data-testid="room-code-display">${escapeHtml(r.code)}</span>
                <button type="button" class="soft-btn" data-sr-copy-code>
                  ${r.copiedKind === 'code' ? ICONS.check() : ICONS.copy()}
                  <span>${r.copiedKind === 'code' ? 'Copied Code' : 'Copy Code'}</span>
                </button>
                <button type="button" class="soft-btn" data-sr-copy-link>
                  ${r.copiedKind === 'link' ? ICONS.check() : ICONS.copy()}
                  <span>${r.copiedKind === 'link' ? 'Copied Link' : 'Copy Invite Link'}</span>
                </button>
              </div>
            </div>
            <div class="room-name-edit">
              <label for="lobby-player-name" class="control-label">Your Racer Name</label>
              <input
                id="lobby-player-name"
                type="text"
                maxlength="24"
                value="${escapeHtml(state.playerName)}"
                placeholder="${escapeHtml(myName)}"
                class="text-input"
                data-sr-lobby-name
              />
            </div>
          </div>

          <div class="room-roster-grid">
            <div class="room-player-card is-ready">
              <div class="room-player-role">${r.role === 'host' ? 'Host · You' : 'Challenger · You'}</div>
              <div class="room-player-name">${escapeHtml(myName)}</div>
              <div class="room-player-status is-ok">Connected &amp; Ready</div>
            </div>
            <div class="room-player-card ${opp && opp.connected ? 'is-ready' : 'is-waiting'}">
              <div class="room-player-role">${r.role === 'host' ? 'Challenger' : 'Host'}</div>
              <div class="room-player-name">${
                opp ? escapeHtml(opp.name) : 'Waiting for opponent…'
              }</div>
              <div class="room-player-status ${opp && opp.connected ? 'is-ok' : 'is-wait'}">${
                opp
                  ? opp.connected
                    ? 'Connected &amp; Ready'
                    : 'Disconnected'
                  : 'Share room code or invite link above'
              }</div>
            </div>
          </div>

          ${
            r.hostAlert
              ? `<p class="room-alert-note">${escapeHtml(r.hostAlert)}</p>`
              : ''
          }

          <div class="room-lobby-actions">
            ${
              r.role === 'host'
                ? `
              <button type="button" class="primary-btn" data-sr-start-race ${canStart ? '' : 'disabled'}>
                ${ICONS.play()}
                <span>${canStart ? 'Start Live 1v1 Race' : 'Waiting for Opponent to Join…'}</span>
              </button>
            `
                : `
              <div class="room-guest-wait">
                ${
                  state.session && opp?.connected
                    ? 'Connected! Waiting for Host to start the countdown…'
                    : 'Looking for Host in room…'
                }
              </div>
            `
            }
            <button type="button" class="soft-btn" data-sr-leave-room>Leave Room</button>
          </div>
        </div>
      `;

      el.body.querySelector('[data-sr-copy-code]')?.addEventListener('click', () => {
        copyWithFeedback(r.code, 'code');
      });
      el.body.querySelector('[data-sr-copy-link]')?.addEventListener('click', () => {
        copyWithFeedback(inviteUrl, 'link');
      });
      el.body.querySelector('[data-sr-leave-room]')?.addEventListener('click', () => {
        abortRun();
      });
      el.body.querySelector('[data-sr-start-race]')?.addEventListener('click', () => {
        startHostCountdown();
      });

      const lobbyNameEl = el.body.querySelector('[data-sr-lobby-name]');
      lobbyNameEl?.addEventListener('input', (e) => {
        state.playerName = e.target.value;
        const nextHandle = sanitizePlayerHandle(state.playerName, r.role === 'host' ? 'Host' : 'Challenger');
        raceConn?.setPlayerName(nextHandle);
        const selfCardName = el.body.querySelector('.room-player-card .room-player-name');
        if (selfCardName) selfCardName.textContent = nextHandle;
      });
      lobbyNameEl?.addEventListener('blur', () => {
        const trimmed = state.playerName.trim();
        if (trimmed) savePlayerName(trimmed);
        const nextHandle = sanitizePlayerHandle(trimmed, r.role === 'host' ? 'Host' : 'Challenger');
        raceConn?.publish('room:ready', { name: nextHandle, ready: true });
      });
      return;
    }

    if (state.stage === 'ROOM_COUNTDOWN' && state.room) {
      activeBoardCtrl = null;
      const oppName = state.room.opponent?.name ?? 'Opponent';
      const myName = sanitizePlayerHandle(state.playerName, state.room.role === 'host' ? 'Host' : 'Challenger');
      el.body.innerHTML = `
        <div class="loading-box">
          <div class="countdown-num font-mono tabular-nums animate-countdown-pop" data-testid="race-countdown-value">
            ${state.room.countdownSeconds}
          </div>
          <p class="loading-title">${escapeHtml(myName)} vs ${escapeHtml(oppName)}</p>
          <p class="loading-sub">Both racers share the same ${SPEEDRUN_PHRASE_COUNT} phrases · Hands on keys!</p>
        </div>
      `;
      return;
    }

    if (state.stage === 'RUNNING' && state.session) {
      if (!el.body.querySelector('[data-sr-active-wrap]')) {
        el.body.innerHTML = `
          <div class="speedrun-active-body" data-sr-active-wrap>
            ${
              state.raceMode === 'room'
                ? '<div class="race-opponent-strip" data-sr-opponent-strip></div>'
                : ''
            }
            <div class="speedrun-board-center">
              <div data-sr-board-mount></div>
              <div class="speedrun-live-footer">
                <div data-sr-live-status></div>
                <span class="tabular-nums" style="color:#3B5978;" data-sr-word-count></span>
              </div>
            </div>
            <div style="flex-shrink:0;" data-sr-keypad-mount></div>
          </div>
        `;
        activeBoardCtrl = createUnderlineBoard(el.body.querySelector('[data-sr-board-mount]'), {
          size: 'arena',
          testId: 'speedrun-cipher-display',
        });
        renderMobileTouchKeypad(
          el.body.querySelector('[data-sr-keypad-mount]'),
          handleKeyPress
        );
      }
      updateActiveBoard();
      return;
    }

    if (state.stage === 'COMPLETED' && state.session) {
      activeBoardCtrl = null;
      const totalChars = getSessionTotalLetters();
      const charsPerSec = state.elapsedMs > 0 ? totalChars / (state.elapsedMs / 1000) : 0;
      const accuracyPct = getAccuracyPct();
      const isRoom = state.raceMode === 'room' && state.room;
      const currentUser = getCurrentGlobalUser();
      const savedScopeLabel = state.savedScope === 'local' ? 'Local Leaderboard' : 'Global Leaderboard';

      el.body.innerHTML = `
        <div class="completed-wrap">
          ${isRoom ? '<div data-sr-vs-result style="margin-bottom:0.625rem;"></div>' : ''}
          <div class="completed-grid">
            <div class="completed-left-col">
              <div class="completed-kicker">
                ${ICONS.flag()}
                <span>All ${SPEEDRUN_PHRASE_COUNT} phrases solved · 26/26 letters covered</span>
              </div>
              <h2 class="completed-title">
                Final Time: <span class="font-mono tabular-nums">${formatStopwatch(state.elapsedMs)}</span>
              </h2>

              <div class="completed-stats-grid">
                <div class="completed-stat-box">
                  <span class="completed-stat-label">Speed</span>
                  <span class="completed-stat-value tabular-nums">${charsPerSec.toFixed(2)} ch/s</span>
                </div>
                <div class="completed-stat-box">
                  <span class="completed-stat-label">Accuracy</span>
                  <span class="completed-stat-value tabular-nums">${accuracyPct.toFixed(1)}%</span>
                </div>
                <div class="completed-stat-box">
                  <span class="completed-stat-label">Letters</span>
                  <span class="completed-stat-value tabular-nums" data-testid="speedrun-total-letters">${totalChars}</span>
                </div>
              </div>

              ${
                state.savedRank !== null
                  ? `
                <div class="save-score-box is-saved">
                  <div class="saved-badge-row">
                    ${ICONS.trophy()}
                    <span>Saved to ${savedScopeLabel} at Rank #${state.savedRank}</span>
                  </div>
                  ${
                    state.saveNotice
                      ? `<p style="margin:0.3125rem 0 0;font-size:0.75rem;font-weight:500;color:#1E3A5F;">${escapeHtml(state.saveNotice)}</p>`
                      : ''
                  }
                </div>
              `
                  : `
                <form class="save-score-box" data-sr-save-form>
                  <label for="leaderboard-player-name" class="control-label">
                    Save your time to the Global Leaderboard
                  </label>
                  <div class="save-form-row">
                    <input
                      id="leaderboard-player-name"
                      type="text"
                      maxlength="24"
                      value="${escapeHtml(state.playerName)}"
                      placeholder="Enter player name or handle"
                      class="text-input"
                      ${state.isSubmittingGlobal ? 'disabled' : ''}
                    />
                    <button type="submit" class="primary-btn" data-sr-save-global ${state.isSubmittingGlobal ? 'disabled' : ''}>
                      ${
                        state.isSubmittingGlobal
                          ? 'Saving…'
                          : currentUser
                            ? 'Save Global Score'
                            : 'Sign in & Save Global'
                      }
                    </button>
                  </div>
                  <div class="save-local-row">
                    <span class="save-local-hint">
                      ${
                        currentUser
                          ? `Signed in as ${escapeHtml(currentUser.displayName || 'Google Racer')}`
                          : 'Google Sign-In prevents fake scores on the global board.'
                      }
                    </span>
                    <button type="button" class="text-link-btn" data-sr-save-local ${state.isSubmittingGlobal ? 'disabled' : ''}>
                      Save Locally Only
                    </button>
                  </div>
                  ${
                    state.saveError
                      ? `<p style="margin:0.375rem 0 0;font-size:0.75rem;font-weight:600;color:#DC2626;">${escapeHtml(state.saveError)}</p>`
                      : ''
                  }
                </form>
              `
              }

              <div style="margin-top:0.625rem;display:flex;flex-wrap:wrap;gap:0.5rem;">
                ${
                  isRoom
                    ? `
                  ${
                    state.room.role === 'host'
                      ? `<button type="button" class="primary-btn" data-sr-rematch>${ICONS.rotateCcw('#ffffff')}<span>Rematch (New Phrases)</span></button>`
                      : '<span class="room-guest-wait" style="padding:0.375rem 0.625rem;">Host can start a rematch</span>'
                  }
                  <button type="button" class="soft-btn" data-sr-leave-room>Leave Room</button>
                `
                    : `
                  <button type="button" class="soft-btn" data-sr-play-again>
                    ${ICONS.rotateCcw('#2563EB')}
                    <span>Play New ${SPEEDRUN_PHRASE_COUNT}-Phrase Run</span>
                  </button>
                `
                }
              </div>
            </div>

            <div class="splits-card">
              <h3 class="section-kicker" style="font-size:0.6875rem;">
                ${SPEEDRUN_PHRASE_COUNT}-Phrase Split Times
              </h3>
              <ol class="splits-list">
                ${state.splits
                  .map(
                    (item, idx) => `
                  <li class="splits-row">
                    <div class="splits-phrase">
                      <span class="font-mono" style="font-weight:700;color:#3B5978;margin-right:0.375rem;">
                        ${String(idx + 1).padStart(2, '0')}.
                      </span>
                      <span class="font-mono" style="font-weight:700;color:#0B2545;">
                        ${escapeHtml(item.phrase.plain)}
                      </span>
                    </div>
                    <span class="font-mono tabular-nums" style="font-weight:700;color:#1D4ED8;flex-shrink:0;">
                      ${(item.splitMs / 1000).toFixed(2)}s
                    </span>
                  </li>
                `
                  )
                  .join('')}
              </ol>
            </div>
          </div>
        </div>
      `;

      if (isRoom) {
        updateCompletedRaceBanner();
      } else {
        const soloKey = `solo:${state.session.runId || state.elapsedMs}`;
        if (lastCelebratedRunKey !== soloKey) {
          lastCelebratedRunKey = soloKey;
          spawnSparkBurst(el.body.querySelector('.completed-title'), 10);
        }
      }

      el.body.querySelector('[data-sr-play-again]')?.addEventListener('click', () => {
        void generateSpeedrun();
      });

      el.body.querySelector('[data-sr-rematch]')?.addEventListener('click', () => {
        void startHostRematch();
      });

      el.body.querySelector('[data-sr-leave-room]')?.addEventListener('click', () => {
        abortRun();
      });

      const saveForm = el.body.querySelector('[data-sr-save-form]');
      const nameInput = el.body.querySelector('#leaderboard-player-name');
      nameInput?.addEventListener('input', (e) => {
        state.playerName = e.target.value;
      });

      el.body.querySelector('[data-sr-save-local]')?.addEventListener('click', () => {
        if (!state.session || state.savedRank !== null || state.isSubmittingGlobal) return;
        const trimmed = state.playerName.trim();
        if (!trimmed) {
          state.saveError = 'Please enter your player name before saving.';
          renderStageBody();
          return;
        }
        savePlayerName(trimmed);
        try {
          const localRes = saveLeaderboardScore({
            playerName: trimmed,
            elapsedMs: Math.round(state.elapsedMs),
            accuracy: accuracyPct,
            totalChars,
          });
          state.savedRank = localRes.rank;
          state.savedEntryId = localRes.entry.id;
          state.savedScope = 'local';
          state.saveError = null;
          state.saveNotice = null;
          onLeaderboardUpdated?.({
            localEntries: localRes.entries,
            newId: localRes.entry.id,
            scope: 'local',
          });
          renderStageBody();
        } catch (err) {
          state.saveError = err instanceof Error ? err.message : 'Failed to save local score.';
          renderStageBody();
        }
      });

      saveForm?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!state.session || state.savedRank !== null || state.isSubmittingGlobal) return;
        const trimmed = state.playerName.trim();
        if (!trimmed) {
          state.saveError = 'Please enter your player name before saving.';
          renderStageBody();
          return;
        }
        savePlayerName(trimmed);
        state.isSubmittingGlobal = true;
        state.saveError = null;
        renderStageBody();

        try {
          const globalRes = await submitGlobalLeaderboardScore({
            playerName: trimmed,
            elapsedMs: Math.round(state.elapsedMs),
            accuracy: accuracyPct,
            totalLetters: totalChars,
            mode: state.raceMode,
          });
          const localRes = saveLeaderboardScore({
            playerName: trimmed,
            elapsedMs: Math.round(state.elapsedMs),
            accuracy: accuracyPct,
            totalChars,
          });
          if (destroyed) return;
          state.isSubmittingGlobal = false;
          state.savedRank = globalRes.rank;
          state.savedEntryId = globalRes.entry.id;
          state.savedScope = 'global';
          state.saveError = null;
          state.saveNotice = null;
          onLeaderboardUpdated?.({
            globalEntries: globalRes.entries,
            localEntries: localRes.entries,
            newId: globalRes.entry.id,
            scope: 'global',
          });
          renderStageBody();
        } catch (err) {
          if (destroyed) return;
          state.isSubmittingGlobal = false;
          state.saveError =
            err instanceof Error
              ? err.message
              : 'Could not save to global leaderboard. You can retry or click Save Locally Only.';
          renderStageBody();
        }
      });
    }
  }

  function resetRunMetrics() {
    stopTimerLoop();
    clearRejection();
    clearSoloTimers();
    timerStart = null;
    lastPhraseStart = null;
    lastProgressPhraseIdx = 0;
    lastOppCompleted = 0;
    lastSelfCompleted = 0;
    lastCelebratedRunKey = '';
    state.phraseIndex = 0;
    state.matchedInput = '';
    state.elapsedMs = 0;
    state.splits = [];
    state.totalKeystrokes = 0;
    state.correctKeystrokes = 0;
    state.soloCountdownSeconds = 3;
    state.isSubmittingGlobal = false;
    state.savedRank = null;
    state.savedScope = null;
    state.savedEntryId = null;
    state.saveError = null;
    state.saveNotice = null;
  }

  function startSoloCountdown(countdownMs = 3000) {
    if (!state.session || state.stage !== 'READY') return;
    clearSoloTimers();

    const totalSec = Math.max(1, Math.round(countdownMs / 1000));
    state.soloCountdownSeconds = totalSec;
    setStage('SOLO_COUNTDOWN');
    renderStageBody();
    playFeedbackTone('correct', true);

    const endAt = performance.now() + countdownMs;
    soloCountdownInterval = window.setInterval(() => {
      if (destroyed || state.stage !== 'SOLO_COUNTDOWN') {
        clearSoloTimers();
        return;
      }
      const remainingMs = endAt - performance.now();
      if (remainingMs <= 0) {
        clearSoloTimers();
        const now = performance.now();
        timerStart = now;
        lastPhraseStart = now;
        setStage('RUNNING');
        playFeedbackTone('phrase', true);
        startTimerLoop();
        renderStageBody();
      } else {
        const nextSec = Math.ceil(remainingMs / 1000);
        if (nextSec !== state.soloCountdownSeconds) {
          state.soloCountdownSeconds = nextSec;
          playFeedbackTone('correct', true);
          const numEl = el.body.querySelector('[data-testid="race-countdown-value"]');
          if (numEl) {
            numEl.textContent = String(nextSec);
            numEl.classList.remove('animate-countdown-pop');
            void numEl.offsetWidth;
            numEl.classList.add('animate-countdown-pop');
          }
          renderHeaderAndBars();
        }
      }
    }, 100);
  }

  function beginCountdownUi(raceId, countdownMs = 3000) {
    if (!state.room || !state.session) return;
    if (countdownInterval !== null) {
      window.clearInterval(countdownInterval);
      countdownInterval = null;
    }

    resetRunMetrics();
    state.room.raceId = raceId;
    if (state.room.opponent) {
      state.room.opponent.phraseIndex = 0;
      state.room.opponent.matchedChars = 0;
      state.room.opponent.totalChars = getSessionTotalLetters();
      state.room.opponent.completedPhrases = 0;
      state.room.opponent.finishedMs = null;
      state.room.opponent.accuracy = null;
      state.room.opponent.charsPerSec = null;
    }

    const totalSec = Math.max(1, Math.round(countdownMs / 1000));
    state.room.countdownSeconds = totalSec;
    setStage('ROOM_COUNTDOWN');
    renderStageBody();
    playFeedbackTone('correct', true);

    const endAt = performance.now() + countdownMs;
    countdownInterval = window.setInterval(() => {
      if (destroyed || state.stage !== 'ROOM_COUNTDOWN' || !state.room) {
        window.clearInterval(countdownInterval);
        countdownInterval = null;
        return;
      }
      const remainingMs = endAt - performance.now();
      if (remainingMs <= 0) {
        window.clearInterval(countdownInterval);
        countdownInterval = null;
        const now = performance.now();
        timerStart = now;
        lastPhraseStart = now;
        setStage('RUNNING');
        playFeedbackTone('phrase', true);
        startTimerLoop();
        renderStageBody();
      } else {
        const nextSec = Math.ceil(remainingMs / 1000);
        if (nextSec !== state.room.countdownSeconds) {
          state.room.countdownSeconds = nextSec;
          playFeedbackTone('correct', true);
          const numEl = el.body.querySelector('[data-testid="race-countdown-value"]');
          if (numEl) {
            numEl.textContent = String(nextSec);
            numEl.classList.remove('animate-countdown-pop');
            void numEl.offsetWidth;
            numEl.classList.add('animate-countdown-pop');
          }
          renderHeaderAndBars();
        }
      }
    }, 100);
  }

  function startHostCountdown() {
    if (!state.room || state.room.role !== 'host' || !state.session || !raceConn) return;
    if (!state.room.opponent || !state.room.opponent.connected) return;
    const raceId = `race-${Date.now().toString(36)}`;
    raceConn.publish('race:countdown', {
      raceId,
      phrases: state.session.phrases,
      countdownMs: 3000,
    });
    beginCountdownUi(raceId, 3000);
  }

  async function startHostRematch() {
    if (!state.room || state.room.role !== 'host' || !raceConn) return;
    const nextSession = await generateSpeedrunSession();
    if (destroyed || !state.room || !raceConn) return;
    state.session = nextSession;
    resetRunMetrics();
    state.room.raceId = null;
    if (state.room.opponent) {
      state.room.opponent.phraseIndex = 0;
      state.room.opponent.matchedChars = 0;
      state.room.opponent.totalChars = getSessionTotalLetters();
      state.room.opponent.completedPhrases = 0;
      state.room.opponent.finishedMs = null;
      state.room.opponent.accuracy = null;
      state.room.opponent.charsPerSec = null;
    }
    const myName = sanitizePlayerHandle(state.playerName, 'Host');
    raceConn.publish('room:rematch', {
      hostId: raceConn.clientId,
      hostName: myName,
      phrases: nextSession.phrases,
    });
    setStage('ROOM_LOBBY');
    renderStageBody();
  }

  function startPresenceMonitor() {
    if (presenceCheckTimer !== null) window.clearInterval(presenceCheckTimer);
    presenceCheckTimer = window.setInterval(() => {
      if (!state.room?.opponent) return;
      const stale = Date.now() - state.room.opponent.lastSeenAt > 12000;
      if (stale && state.room.opponent.connected) {
        state.room.opponent.connected = false;
        if (state.stage === 'ROOM_LOBBY') {
          renderStageBody();
        } else if (state.stage === 'RUNNING') {
          updateOpponentBanner();
        } else if (state.stage === 'COMPLETED') {
          updateCompletedRaceBanner();
        }
      }
    }, 3000);
  }

  function handleRoomEvent(ev) {
    if (destroyed || !state.room || !raceConn) return;
    const r = state.room;
    const p = ev.payload;

    if (ev.type === 'room:join') {
      if (r.role !== 'host') return;
      const myName = sanitizePlayerHandle(state.playerName, 'Host');
      if (r.opponent && r.opponent.id !== ev.senderId && r.opponent.connected) {
        raceConn.publish('room:full', { targetId: ev.senderId });
        return;
      }
      r.opponent = createEmptyOpponent(ev.senderId, p.name);
      r.hostAlert = null;
      raceConn.publish('room:state', {
        hostId: raceConn.clientId,
        hostName: myName,
        guestId: ev.senderId,
        guestName: r.opponent.name,
        phrases: state.session?.phrases ?? [],
      });
      if (state.stage === 'ROOM_LOBBY') renderStageBody();
      return;
    }

    if (ev.type === 'room:full') {
      if (r.role === 'guest' && p.targetId === raceConn.clientId) {
        const fullCode = r.code;
        teardownRoom();
        state.roomError = `Room ${fullCode} already has 2 racers.`;
        setStage('IDLE');
        renderStageBody();
      }
      return;
    }

    if (ev.type === 'room:state') {
      if (r.role !== 'guest') return;
      if (p.guestId && p.guestId !== raceConn.clientId) return;
      const validated = validateRemoteRacePhrases(p.phrases);
      if (!validated) return;

      if (joinRetryTimer !== null) {
        window.clearInterval(joinRetryTimer);
        joinRetryTimer = null;
      }
      state.session = {
        runId: `room-${r.code}`,
        phrases: validated,
        totalLetters: validated.reduce((sum, item) => sum + item.letterCount, 0),
        model: 'room-sync',
      };
      r.opponent = createEmptyOpponent(p.hostId || ev.senderId, p.hostName || 'Host');
      r.hostAlert = null;
      if (state.stage === 'ROOM_LOBBY') renderStageBody();
      return;
    }

    if (ev.type === 'room:rematch') {
      if (r.role !== 'guest') return;
      const validated = validateRemoteRacePhrases(p.phrases);
      if (!validated) return;
      state.session = {
        runId: `room-${r.code}`,
        phrases: validated,
        totalLetters: validated.reduce((sum, item) => sum + item.letterCount, 0),
        model: 'room-sync',
      };
      resetRunMetrics();
      r.raceId = null;
      r.opponent = createEmptyOpponent(p.hostId || ev.senderId, p.hostName || 'Host');
      setStage('ROOM_LOBBY');
      renderStageBody();
      return;
    }

    if (ev.type === 'room:ready') {
      if (r.opponent && r.opponent.id === ev.senderId) {
        r.opponent.name = sanitizePlayerHandle(p.name, r.opponent.name);
        r.opponent.connected = true;
        r.opponent.lastSeenAt = Date.now();
        if (state.stage === 'ROOM_LOBBY') renderStageBody();
      }
      return;
    }

    if (ev.type === 'race:countdown') {
      if (r.role !== 'guest') return;
      const validated = validateRemoteRacePhrases(p.phrases);
      if (!validated) return;
      if (r.raceId && r.raceId === p.raceId) return;
      state.session = {
        runId: `room-${r.code}`,
        phrases: validated,
        totalLetters: validated.reduce((sum, item) => sum + item.letterCount, 0),
        model: 'room-sync',
      };
      if (!r.opponent) {
        r.opponent = createEmptyOpponent(ev.senderId, 'Host');
      }
      beginCountdownUi(String(p.raceId || 'race-1'), Math.min(5000, Math.max(1500, Number(p.countdownMs) || 3000)));
      return;
    }

    if (ev.type === 'race:progress') {
      if (!r.opponent || r.opponent.id !== ev.senderId) return;
      if (r.raceId && p.raceId && p.raceId !== r.raceId) return;
      r.opponent.connected = true;
      r.opponent.lastSeenAt = Date.now();
      r.opponent.phraseIndex = Math.max(0, Math.min(SPEEDRUN_PHRASE_COUNT - 1, Number(p.phraseIndex) || 0));
      r.opponent.matchedChars = Math.max(0, Number(p.matchedChars) || 0);
      r.opponent.totalChars = Math.max(1, Number(p.totalChars) || getSessionTotalLetters());
      r.opponent.completedPhrases = Math.max(0, Math.min(SPEEDRUN_PHRASE_COUNT, Number(p.completedPhrases) || 0));
      if (state.stage === 'RUNNING') updateOpponentBanner();
      else if (state.stage === 'COMPLETED') updateCompletedRaceBanner();
      return;
    }

    if (ev.type === 'race:finish') {
      if (!r.opponent || r.opponent.id !== ev.senderId) return;
      if (r.raceId && p.raceId && p.raceId !== r.raceId) return;
      r.opponent.connected = true;
      r.opponent.lastSeenAt = Date.now();
      r.opponent.finishedMs = Math.max(100, Number(p.elapsedMs) || 100);
      r.opponent.accuracy = Number(p.accuracy) || 100;
      r.opponent.charsPerSec = Number(p.charsPerSec) || 0;
      r.opponent.completedPhrases = SPEEDRUN_PHRASE_COUNT;
      r.opponent.totalChars = Math.max(1, Number(p.totalChars) || getSessionTotalLetters());
      r.opponent.matchedChars = r.opponent.totalChars;
      if (state.stage === 'RUNNING') updateOpponentBanner();
      else if (state.stage === 'COMPLETED') {
        playFeedbackTone('phrase', true);
        updateCompletedRaceBanner();
      }
      return;
    }

    if (ev.type === 'presence:ping') {
      if (r.opponent && r.opponent.id === ev.senderId) {
        const wasOffline = !r.opponent.connected;
        r.opponent.connected = true;
        r.opponent.lastSeenAt = Date.now();
        if (p.name) r.opponent.name = sanitizePlayerHandle(p.name, r.opponent.name);
        if (wasOffline && state.stage === 'ROOM_LOBBY') renderStageBody();
      }
      return;
    }

    if (ev.type === 'presence:leave') {
      if (r.opponent && r.opponent.id === ev.senderId) {
        r.opponent.connected = false;
        if (r.role === 'host' && state.stage === 'ROOM_LOBBY') {
          r.opponent = null;
          r.hostAlert = 'Opponent left the room. Share the code to invite another challenger.';
          renderStageBody();
        } else if (state.stage === 'RUNNING') {
          updateOpponentBanner();
        } else if (state.stage === 'COMPLETED') {
          updateCompletedRaceBanner();
        }
      }
    }
  }

  async function createRaceRoom() {
    teardownRoom();
    fetchAbort?.abort();
    resetRunMetrics();
    state.genError = null;
    state.roomError = null;
    state.raceMode = 'room';

    const cleanName = state.playerName.trim();
    if (cleanName) savePlayerName(cleanName);
    const myName = sanitizePlayerHandle(cleanName, 'Host');
    const code = generateRoomCode();

    state.room = {
      code,
      role: 'host',
      status: 'connecting',
      raceId: null,
      countdownSeconds: 0,
      copiedKind: null,
      opponent: null,
      hostAlert: null,
    };
    state.raceModalOpen = false;
    setStage('ROOM_CONNECTING');
    renderStageBody();

    const controller = new AbortController();
    raceConnectAbort = controller;

    try {
      const [sessionData, conn] = await Promise.all([
        preloadedSession
          ? Promise.resolve(preloadedSession).then((s) => {
              preloadedSession = null;
              return s;
            })
          : generateSpeedrunSession(),
        connectRaceRoom({
          roomCode: code,
          role: 'host',
          playerName: myName,
          signal: controller.signal,
          onStatusChange: (status) => {
            if (state.room) state.room.status = status;
          },
          onEvent: handleRoomEvent,
        }),
      ]);

      if (destroyed || controller.signal.aborted) {
        conn.destroy();
        return;
      }

      state.session = sessionData;
      raceConn = conn;
      setStage('ROOM_LOBBY');
      startPresenceMonitor();
      void startBackgroundPreload();
      renderStageBody();
    } catch (err) {
      if (err?.name === 'AbortError' || destroyed) return;
      teardownRoom();
      state.roomError = err instanceof Error ? err.message : 'Unable to create live race room.';
      setStage('IDLE');
      renderStageBody();
    }
  }

  async function joinRaceRoom(rawCode) {
    const code = normalizeRoomCode(rawCode);
    if (code.length < 4) {
      state.roomError = 'Room code must be 4–6 characters.';
      renderStageBody();
      return;
    }

    teardownRoom();
    fetchAbort?.abort();
    resetRunMetrics();
    state.genError = null;
    state.roomError = null;
    state.raceMode = 'room';
    state.joinCodeInput = code;

    const cleanName = state.playerName.trim();
    if (cleanName) savePlayerName(cleanName);
    const myName = sanitizePlayerHandle(cleanName, 'Challenger');

    state.room = {
      code,
      role: 'guest',
      status: 'connecting',
      raceId: null,
      countdownSeconds: 0,
      copiedKind: null,
      opponent: null,
      hostAlert: null,
    };
    state.raceModalOpen = false;
    state.session = null;
    setStage('ROOM_CONNECTING');
    renderStageBody();

    const controller = new AbortController();
    raceConnectAbort = controller;

    try {
      const conn = await connectRaceRoom({
        roomCode: code,
        role: 'guest',
        playerName: myName,
        signal: controller.signal,
        onStatusChange: (status) => {
          if (state.room) state.room.status = status;
        },
        onEvent: handleRoomEvent,
      });

      if (destroyed || controller.signal.aborted) {
        conn.destroy();
        return;
      }

      raceConn = conn;
      setStage('ROOM_LOBBY');
      startPresenceMonitor();

      const sendJoin = () => {
        const handle = sanitizePlayerHandle(state.playerName, 'Challenger');
        raceConn?.publish('room:join', { name: handle });
      };
      sendJoin();

      let attempts = 0;
      joinRetryTimer = window.setInterval(() => {
        if (destroyed || state.stage !== 'ROOM_LOBBY' || state.session) {
          window.clearInterval(joinRetryTimer);
          joinRetryTimer = null;
          return;
        }
        attempts += 1;
        sendJoin();
        if (attempts === 8 && state.room && !state.session) {
          state.room.hostAlert = `Still waiting for Host in room ${code}. Ask your friend to keep their room open.`;
          renderStageBody();
        }
      }, 1500);

      renderStageBody();
    } catch (err) {
      if (err?.name === 'AbortError' || destroyed) return;
      teardownRoom();
      state.roomError = err instanceof Error ? err.message : 'Unable to join live race room.';
      setStage('IDLE');
      renderStageBody();
    }
  }

  async function generateSpeedrun() {
    teardownRoom();
    state.raceMode = 'solo';
    stopTimerLoop();
    clearRejection();
    clearSoloTimers();
    fetchAbort?.abort();
    const controller = new AbortController();
    fetchAbort = controller;

    resetRunMetrics();
    state.genError = null;
    state.roomError = null;

    const applyReadySession = (data) => {
      state.session = data;
      setStage('READY');
      renderStageBody();
      void startBackgroundPreload();
    };

    if (preloadedSession && isValidSpeedrunSession(preloadedSession)) {
      const ready = preloadedSession;
      preloadedSession = null;
      applyReadySession(ready);
      return;
    }
    preloadedSession = null;

    state.session = null;
    setStage('LOADING');
    renderStageBody();

    try {
      let data = null;
      if (preloadPromise) {
        data = await preloadPromise;
        if (data) preloadedSession = null;
      }
      if (!isValidSpeedrunSession(data)) {
        data = await generateSpeedrunSession();
      }
      if (destroyed || fetchAbort !== controller) return;
      if (!isValidSpeedrunSession(data)) {
        throw new Error(`Could not generate valid ${SPEEDRUN_PHRASE_COUNT}-phrase 80-letter speedrun set.`);
      }
      applyReadySession(data);
    } catch (err) {
      if (err?.name === 'AbortError' || destroyed) return;
      state.genError = err instanceof Error ? err.message : 'Speedrun generation failed.';
      setStage('IDLE');
      renderStageBody();
    }
  }

  function abortRun() {
    fetchAbort?.abort();
    teardownRoom();
    resetRunMetrics();
    state.session = null;
    setStage('IDLE');
    renderStageBody();
  }

  function handleKeyPress(key) {
    if (!state.session) return;
    if (state.stage !== 'RUNNING') return;
    const currentPhrase = state.session.phrases[state.phraseIndex];
    if (!currentPhrase) return;

    const outcome = evaluateArcadeKeystroke(currentPhrase.plain, state.matchedInput, key, {
      autoSkipSpace: false,
    });
    if (outcome.reason === 'ignored') return;

    if (key !== 'Backspace') {
      state.totalKeystrokes += 1;
    }

    if (outcome.accepted) {
      clearRejection();
      if (key !== 'Backspace') {
        state.correctKeystrokes += 1;
      }
      state.matchedInput = outcome.nextMatchedInput;

      if (outcome.isExactMatch) {
        const now = performance.now();
        const phraseStart = lastPhraseStart ?? timerStart ?? now;
        const splitMs = Math.max(0, now - phraseStart);
        lastPhraseStart = now;
        state.splits.push({ phrase: currentPhrase, splitMs });

        if (state.phraseIndex + 1 < state.session.phrases.length) {
          playFeedbackTone('phrase', true);
          state.phraseIndex += 1;
          state.matchedInput = '';
          renderHeaderAndBars();
          updateActiveBoard();
          spawnSparkBurst(el.body.querySelector('[data-sr-board-mount]'), 8);
          publishLiveProgress(true);
        } else {
          stopTimerLoop();
          const finalMs = timerStart !== null ? Math.max(100, now - timerStart) : Math.max(100, splitMs);
          state.elapsedMs = finalMs;
          setStage('COMPLETED');
          playFeedbackTone('finish', true);
          if (state.raceMode === 'room' && raceConn && state.room) {
            const totalChars = getSessionTotalLetters();
            const accuracy = getAccuracyPct();
            const charsPerSec = finalMs > 0 ? Math.round((totalChars / (finalMs / 1000)) * 100) / 100 : 0;
            raceConn.publish('race:finish', {
              raceId: state.room.raceId,
              elapsedMs: Math.round(finalMs),
              accuracy,
              charsPerSec,
              totalChars,
            });
          }
          renderStageBody();
        }
      } else {
        if (key !== 'Backspace') {
          playFeedbackTone('correct', true);
        }
        renderHeaderAndBars();
        updateActiveBoard();
        publishLiveProgress(false);
      }
    } else {
      playFeedbackTone('error', true);
      const slotIdx = outcome.rejectedAtCharIndex ?? state.matchedInput.length;
      const rejectChar = outcome.attemptedKey === ' ' ? '⎵' : outcome.attemptedKey;
      renderHeaderAndBars();
      triggerRejection(slotIdx, rejectChar, outcome.reason);
    }
  }

  function onKeyDown(e) {
    if (state.stage === 'READY' && state.raceMode === 'solo') {
      if (e.key === 'Escape') {
        e.preventDefault();
        abortRun();
      }
      return;
    }
    if (state.raceModalOpen) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeRaceEntryModal({ restoreFocus: true });
      }
      return;
    }
    if (state.stage !== 'RUNNING') return;
    if (!state.session) return;
    if (isEditableTextTarget(e.target)) return;

    if (e.metaKey || e.ctrlKey || e.altKey) {
      const lower = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && (lower === 'a' || lower === 'c' || lower === 'v' || lower === 'x')) {
        e.preventDefault();
      }
      return;
    }

    if (e.repeat && e.key !== 'Backspace') return;

    if (e.key === 'Backspace' || e.key === ' ' || /^[a-zA-Z]$/.test(e.key)) {
      e.preventDefault();
      handleKeyPress(e.key);
    }
  }

  window.addEventListener('keydown', onKeyDown);

  syncFocusAndActive();
  renderStageBody();
  void startBackgroundPreload();
  if (cleanInitialRoom.length >= 4) {
    void joinRaceRoom(cleanInitialRoom);
  } else if (autoStart) {
    void generateSpeedrun();
  }

  return {
    refreshLeaderboard: () => {
      renderLeaderboardSection();
    },
    onAuthChanged: () => {
      if (state.stage === 'COMPLETED' && state.savedRank === null) {
        renderStageBody();
      } else {
        renderLeaderboardSection();
      }
    },
    destroy: () => {
      destroyed = true;
      state.raceModalOpen = false;
      renderModals();
      onActiveChange?.(false);
      onFocusModeChange?.(false);
      window.removeEventListener('keydown', onKeyDown);
      stopTimerLoop();
      clearRejection();
      clearSoloTimers();
      if (copiedResetTimer !== null) window.clearTimeout(copiedResetTimer);
      fetchAbort?.abort();
      preloadAbort?.abort();
      teardownRoom();
    },
  };
}
