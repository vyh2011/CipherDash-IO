import {
  SPEEDRUN_PHRASE_COUNT,
  evaluateArcadeKeystroke,
  formatStopwatch,
  parseCipherWords,
} from './a1z26.js';
import { createUnderlineBoard, renderMobileTouchKeypad } from './board.js';
import { openGeminiKeyModal } from './geminiKeyModal.js';
import { ICONS } from './icons.js';
import { renderLeaderboardView } from './leaderboardView.js';
import { playFeedbackTone } from './sound.js';
import {
  loadGeminiApiKey,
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

export function mountSpeedrunMode(
  container,
  {
    getLeaderboard,
    onRefreshLeaderboard,
    onLeaderboardUpdated,
    autoStart = false,
    onActiveChange,
  }
) {
  const state = {
    stage: 'IDLE', // 'IDLE' | 'LOADING' | 'READY' | 'RUNNING' | 'COMPLETED'
    genError: null,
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
    saveError: null,
    savedRank: null,
    savedEntryId: null,
    geminiKey: loadGeminiApiKey(),
  };

  let timerStart = null;
  let lastPhraseStart = null;
  let rafId = null;
  let rejectionTimer = null;
  let fetchAbort = null;
  let preloadAbort = null;
  let preloadedSession = null;
  let preloadPromise = null;
  let destroyed = false;

  let activeBoardCtrl = null;
  let previewBoardCtrl = null;

  container.innerHTML = `
    <div class="speedrun-root">
      <section aria-label="Speedrun Challenge Arena" class="game-card speedrun-arena is-compact" data-sr-arena>
        <div class="stopwatch-header" data-sr-stopwatch-header></div>
        <div aria-label="Phrase progress" data-testid="speedrun-progress-bars" class="speedrun-progress-bars hidden" data-sr-bars></div>
        <div data-sr-body style="display:flex;flex:1 1 0%;min-height:0;flex-direction:column;"></div>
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

  function setStage(nextStage) {
    state.stage = nextStage;
    const active = nextStage === 'LOADING' || nextStage === 'READY' || nextStage === 'RUNNING';
    onActiveChange?.(active);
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
      if (!destroyed && (state.stage === 'READY' || state.stage === 'RUNNING')) {
        updateActiveBoard();
      }
    }, 380);
  }

  function startBackgroundPreload() {
    if (preloadedSession) return Promise.resolve(preloadedSession);
    if (preloadPromise) return preloadPromise;

    const controller = new AbortController();
    preloadAbort = controller;

    preloadPromise = generateSpeedrunSession({
      apiKey: state.geminiKey,
      signal: controller.signal,
    })
      .then((data) => {
        if (destroyed || !data?.phrases || data.phrases.length !== SPEEDRUN_PHRASE_COUNT) {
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

  function renderHeaderAndBars() {
    const isSessionActive =
      state.stage === 'READY' || state.stage === 'RUNNING' || state.stage === 'COMPLETED';
    const showLeaderboard = state.stage === 'IDLE' || state.stage === 'COMPLETED';

    el.arena.classList.toggle('is-compact', showLeaderboard);
    el.arena.classList.toggle('is-expanded', !showLeaderboard);

    const statusText =
      state.stage === 'IDLE'
        ? 'Stopwatch starts on first pressed letter'
        : state.stage === 'LOADING'
          ? `Preparing ${SPEEDRUN_PHRASE_COUNT}-phrase run…`
          : state.stage === 'READY'
            ? 'Armed · Press first letter key to start clock'
            : state.stage === 'RUNNING'
              ? 'Clock running'
              : 'Run complete';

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
        <span class="stopwatch-status-label">${statusText}</span>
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
              ? '<button type="button" class="soft-btn" data-sr-abort>Abort Run</button>'
              : ''
          }
        </div>
      `
          : ''
      }
    `;

    el.stopwatchHeader.querySelector('[data-sr-abort]')?.addEventListener('click', (e) => {
      if (e.detail > 0) e.currentTarget.blur();
      abortRun();
    });

    if ((state.stage === 'READY' || state.stage === 'RUNNING') && state.session) {
      el.bars.classList.remove('hidden');
      el.bars.innerHTML = state.session.phrases
        .map(
          (_, idx) => `
          <div class="progress-segment ${
            idx < state.phraseIndex ? 'is-done' : idx === state.phraseIndex ? 'is-current' : ''
          }"></div>
        `
        )
        .join('');
    } else {
      el.bars.classList.add('hidden');
      el.bars.innerHTML = '';
    }
  }

  function renderLeaderboardSection() {
    const showLeaderboard = state.stage === 'IDLE' || state.stage === 'COMPLETED';
    el.leaderboardSlot.classList.toggle('hidden', !showLeaderboard);
    if (!showLeaderboard) return;

    renderLeaderboardView(el.leaderboardSlot, {
      entries: getLeaderboard(),
      highlightEntryId: state.savedEntryId,
      onRefresh: () => onRefreshLeaderboard?.(),
      compact: true,
    });
  }

  function updateActiveBoard() {
    if (!state.session || (state.stage !== 'READY' && state.stage !== 'RUNNING')) return;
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
          '<span style="color:#DC2626;">Word finished — press Spacebar before the next word!</span>';
      } else if (state.rejection) {
        liveStatusEl.innerHTML = `<span style="color:#DC2626;">Rejected ${state.rejection.letter} — keep typing!</span>`;
      } else if (nextExpected === ' ') {
        liveStatusEl.innerHTML =
          '<span style="color:#1D4ED8;">Word complete · Press Spacebar for next word</span>';
      } else {
        liveStatusEl.innerHTML = `<span class="tabular-nums" style="color:#3B5978;">${
          state.stage === 'READY'
            ? 'Press the first letter key to start the stopwatch…'
            : `${state.matchedInput.length} / ${currentPhrase.plain.length} matched`
        }</span>`;
      }
    }
    if (wordCountEl) {
      wordCountEl.textContent = `${currentPhrase.wordCount} words`;
    }
  }

  function renderStageBody() {
    renderHeaderAndBars();
    renderLeaderboardSection();

    if (state.stage === 'IDLE') {
      activeBoardCtrl = null;
      el.body.innerHTML = `
        <div class="speedrun-idle-grid">
          <div class="idle-left-col">
            <h1 class="idle-title">${SPEEDRUN_PHRASE_COUNT}-Phrase A1Z26 Speedrun</h1>
            <p class="idle-desc">
              Solve ${SPEEDRUN_PHRASE_COUNT} phrases (2 to 4 words each) as fast as possible with no reference key. Every letter A through Z appears at least once across the run.
            </p>
            <ul class="idle-feature-grid">
              <li class="idle-feature-item">
                <span class="idle-feature-title">One phrase at a time</span>
                <span class="idle-feature-sub">Letters drop onto each underline</span>
              </li>
              <li class="idle-feature-item">
                <span class="idle-feature-title">Zero-latency trigger</span>
                <span class="idle-feature-sub">Clock starts on first key</span>
              </li>
            </ul>
            ${
              state.genError
                ? `<div style="margin-top:0.75rem;border-radius:0.75rem;border:2px solid #FCA5A5;background:#FEF2F2;padding:0.5rem 0.75rem;font-size:0.75rem;font-weight:500;color:#991B1B;">${escapeHtml(state.genError)}</div>`
                : ''
            }
            <div class="idle-actions">
              <button type="button" class="primary-btn" data-sr-start>
                ${ICONS.play()}
                <span>Generate &amp; Ready Run</span>
              </button>
              <button type="button" class="ai-key-pill-btn ${state.geminiKey ? 'is-configured' : ''}" data-sr-ai-key>
                ${ICONS.sparkles()}
                <span>${state.geminiKey ? 'AI Phrases On' : 'Optional AI Key'}</span>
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
        void generateSpeedrun();
      });

      el.body.querySelector('[data-sr-ai-key]').addEventListener('click', (e) => {
        if (e.detail > 0) e.currentTarget.blur();
        openGeminiKeyModal({
          onUpdated: (nextKey) => {
            state.geminiKey = nextKey;
            preloadedSession = null;
            preloadPromise = null;
            preloadAbort?.abort();
            void startBackgroundPreload();
            renderStageBody();
          },
        });
      });
      return;
    }

    if (state.stage === 'LOADING') {
      activeBoardCtrl = null;
      el.body.innerHTML = `
        <div class="loading-box">
          ${ICONS.refreshCw('icon icon-spin')}
          <p class="loading-title">Generating ${SPEEDRUN_PHRASE_COUNT} balanced speedrun phrases…</p>
          <p class="loading-sub">Verifying 2–4 word lengths and complete A–Z alphabet coverage</p>
        </div>
      `;
      return;
    }

    if ((state.stage === 'READY' || state.stage === 'RUNNING') && state.session) {
      if (!el.body.querySelector('[data-sr-active-wrap]')) {
        el.body.innerHTML = `
          <div class="speedrun-active-body" data-sr-active-wrap>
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
      const totalChars = state.session.phrases.reduce((sum, p) => sum + p.plain.length, 0);
      const charsPerSec = state.elapsedMs > 0 ? totalChars / (state.elapsedMs / 1000) : 0;
      const accuracyPct = getAccuracyPct();

      el.body.innerHTML = `
        <div class="completed-wrap">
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
                  <span class="completed-stat-label">Characters</span>
                  <span class="completed-stat-value tabular-nums">${totalChars}</span>
                </div>
              </div>

              ${
                state.savedRank !== null
                  ? `
                <div class="save-score-box is-saved">
                  <div class="saved-badge-row">
                    ${ICONS.trophy()}
                    <span>Saved to Leaderboard at Rank #${state.savedRank}</span>
                  </div>
                </div>
              `
                  : `
                <form class="save-score-box" data-sr-save-form>
                  <label for="leaderboard-player-name" class="control-label">
                    Save your time to the Leaderboard
                  </label>
                  <div class="save-form-row">
                    <input
                      id="leaderboard-player-name"
                      type="text"
                      maxlength="24"
                      value="${escapeHtml(state.playerName)}"
                      placeholder="Enter player name or handle"
                      class="text-input"
                    />
                    <button type="submit" class="primary-btn">Save Score</button>
                  </div>
                  ${
                    state.saveError
                      ? `<p style="margin:0.375rem 0 0;font-size:0.75rem;font-weight:600;color:#DC2626;">${escapeHtml(state.saveError)}</p>`
                      : ''
                  }
                </form>
              `
              }

              <div style="margin-top:0.625rem;">
                <button type="button" class="soft-btn" data-sr-play-again>
                  ${ICONS.rotateCcw('#2563EB')}
                  <span>Play New ${SPEEDRUN_PHRASE_COUNT}-Phrase Run</span>
                </button>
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

      el.body.querySelector('[data-sr-play-again]')?.addEventListener('click', () => {
        void generateSpeedrun();
      });

      const saveForm = el.body.querySelector('[data-sr-save-form]');
      const nameInput = el.body.querySelector('#leaderboard-player-name');
      nameInput?.addEventListener('input', (e) => {
        state.playerName = e.target.value;
      });

      saveForm?.addEventListener('submit', (e) => {
        e.preventDefault();
        if (!state.session || state.savedRank !== null) return;
        const trimmed = state.playerName.trim();
        if (!trimmed) {
          state.saveError = 'Please enter your player name before saving.';
          renderStageBody();
          return;
        }
        savePlayerName(trimmed);
        try {
          const result = saveLeaderboardScore({
            playerName: trimmed,
            elapsedMs: Math.round(state.elapsedMs),
            accuracy: accuracyPct,
            totalChars,
          });
          state.savedRank = result.rank;
          state.savedEntryId = result.entry.id;
          state.saveError = null;
          onLeaderboardUpdated?.(result.entries, result.entry.id);
          renderStageBody();
        } catch (err) {
          state.saveError = err instanceof Error ? err.message : 'Failed to save score.';
          renderStageBody();
        }
      });
    }
  }

  async function generateSpeedrun() {
    stopTimerLoop();
    clearRejection();
    fetchAbort?.abort();
    const controller = new AbortController();
    fetchAbort = controller;

    timerStart = null;
    lastPhraseStart = null;
    state.genError = null;
    state.phraseIndex = 0;
    state.matchedInput = '';
    state.elapsedMs = 0;
    state.splits = [];
    state.totalKeystrokes = 0;
    state.correctKeystrokes = 0;
    state.savedRank = null;
    state.savedEntryId = null;
    state.saveError = null;

    const applyReadySession = (data) => {
      state.session = data;
      setStage('READY');
      renderStageBody();
      void startBackgroundPreload();
    };

    if (preloadedSession) {
      const ready = preloadedSession;
      preloadedSession = null;
      applyReadySession(ready);
      return;
    }

    state.session = null;
    setStage('LOADING');
    renderStageBody();

    try {
      let data = null;
      if (preloadPromise) {
        data = await preloadPromise;
        if (data) preloadedSession = null;
      }
      if (!data) {
        data = await generateSpeedrunSession({
          apiKey: state.geminiKey,
          signal: controller.signal,
        });
      }
      if (destroyed || fetchAbort !== controller) return;
      if (!data?.phrases || data.phrases.length !== SPEEDRUN_PHRASE_COUNT) {
        throw new Error(`Could not generate ${SPEEDRUN_PHRASE_COUNT}-phrase speedrun set.`);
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
    stopTimerLoop();
    clearRejection();
    timerStart = null;
    lastPhraseStart = null;
    state.session = null;
    state.elapsedMs = 0;
    state.matchedInput = '';
    setStage('IDLE');
    renderStageBody();
  }

  function handleKeyPress(key) {
    if (!state.session) return;
    if (state.stage !== 'READY' && state.stage !== 'RUNNING') return;
    const currentPhrase = state.session.phrases[state.phraseIndex];
    if (!currentPhrase) return;

    const outcome = evaluateArcadeKeystroke(currentPhrase.plain, state.matchedInput, key, {
      autoSkipSpace: false,
    });
    if (outcome.reason === 'ignored') return;

    let activeStart = timerStart;
    if (state.stage === 'READY' && /^[a-zA-Z]$/.test(key)) {
      const now = performance.now();
      timerStart = now;
      lastPhraseStart = now;
      activeStart = now;
      setStage('RUNNING');
      startTimerLoop();
      renderHeaderAndBars();
    }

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
        const phraseStart = lastPhraseStart ?? activeStart ?? now;
        const splitMs = Math.max(0, now - phraseStart);
        lastPhraseStart = now;
        state.splits.push({ phrase: currentPhrase, splitMs });

        if (state.phraseIndex + 1 < state.session.phrases.length) {
          playFeedbackTone('phrase', true);
          state.phraseIndex += 1;
          state.matchedInput = '';
          renderHeaderAndBars();
          updateActiveBoard();
        } else {
          stopTimerLoop();
          const finalMs = timerStart !== null ? Math.max(100, now - timerStart) : splitMs;
          state.elapsedMs = finalMs;
          setStage('COMPLETED');
          playFeedbackTone('finish', true);
          renderStageBody();
        }
      } else {
        if (key !== 'Backspace') {
          playFeedbackTone('correct', true);
        }
        renderHeaderAndBars();
        updateActiveBoard();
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
    if (document.querySelector('[data-gemini-backdrop]')) return;
    if (state.stage !== 'READY' && state.stage !== 'RUNNING') return;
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

  renderStageBody();
  void startBackgroundPreload();
  if (autoStart) {
    void generateSpeedrun();
  }

  return {
    refreshLeaderboard: () => {
      renderLeaderboardSection();
    },
    destroy: () => {
      destroyed = true;
      onActiveChange?.(false);
      window.removeEventListener('keydown', onKeyDown);
      stopTimerLoop();
      clearRejection();
      fetchAbort?.abort();
      preloadAbort?.abort();
    },
  };
}
