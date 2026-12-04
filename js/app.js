import {
  fetchGlobalLeaderboardEntries,
  getCurrentGlobalUser,
  initGlobalLeaderboard,
  onGlobalAuthChange,
  signInWithGoogleForLeaderboard,
  signOutFromLeaderboard,
} from './globalLeaderboard.js';
import { renderLeaderboardView } from './leaderboardView.js';
import { normalizeRoomCode } from './raceClient.js';
import { mountSpeedrunMode } from './speedrunMode.js';
import { loadLeaderboardEntries, savePlayerName } from './storage.js';
import { mountTrainMode } from './trainMode.js';

function getInitialRoute() {
  const params = new URLSearchParams(window.location.search);
  const paramMode = params.get('mode');
  const autostart = params.get('autostart') === '1';
  const room = normalizeRoomCode(params.get('room') ?? '');
  if (room.length >= 4) {
    return { mode: 'speedrun', autostart: false, initialRoomCode: room };
  }
  if (paramMode === 'speedrun' || paramMode === 'leaderboard') {
    return { mode: paramMode, autostart, initialRoomCode: '' };
  }
  if (autostart) {
    return { mode: 'speedrun', autostart: true, initialRoomCode: '' };
  }
  return { mode: 'train', autostart: false, initialRoomCode: '' };
}

function initApp() {
  const appShellEl = document.getElementById('app-shell');
  const headerEl = document.getElementById('app-header');
  const mainEl = document.getElementById('app-main');
  const brandBtn = document.getElementById('brand-home-btn');
  const ctaWrap = document.getElementById('header-cta-wrap');
  const ctaBtn = document.getElementById('header-cta-btn');
  const navButtons = Array.from(document.querySelectorAll('[data-nav-mode]'));

  const initial = getInitialRoute();
  let mode = initial.mode;
  let isSpeedrunActive = false;
  let isFocusMode = false;

  let leaderboardScope = 'global'; // 'global' | 'local'
  let localLeaderboard = loadLeaderboardEntries();
  let globalLeaderboard = [];
  let isGlobalLoading = true;
  let globalError = null;
  let currentUser = getCurrentGlobalUser();
  let recentEntryId = null;

  let cleanupCurrentView = null;
  let activeSpeedrunCtrl = null;

  function syncFocusShell() {
    const focusActive = mode === 'speedrun' && isFocusMode;
    appShellEl.classList.toggle('is-focus-mode', focusActive);
    document.body.classList.toggle('is-focus-mode', focusActive);
  }

  function syncHeaderVisibility() {
    const hideHeader = mode === 'speedrun' && isSpeedrunActive;
    headerEl.classList.toggle('hidden', hideHeader);
    syncFocusShell();
  }

  function syncHeaderControls() {
    navButtons.forEach((btn) => {
      const active = btn.dataset.navMode === mode;
      btn.classList.toggle('is-active', active);
      if (active) {
        btn.setAttribute('aria-current', 'page');
      } else {
        btn.removeAttribute('aria-current');
      }
    });

    const hideJoinBtn = mode === 'speedrun';
    ctaBtn.textContent = 'Join Game';
    ctaBtn.classList.toggle('hidden', hideJoinBtn);
    ctaBtn.disabled = hideJoinBtn;
    ctaWrap?.classList.toggle('is-hidden-cta', hideJoinBtn);
    if (hideJoinBtn) {
      ctaWrap?.setAttribute('aria-hidden', 'true');
    } else {
      ctaWrap?.removeAttribute('aria-hidden');
    }
    syncHeaderVisibility();
  }

  function getLeaderboardState() {
    return {
      scope: leaderboardScope,
      entries: leaderboardScope === 'global' ? globalLeaderboard : localLeaderboard,
      isLoading: leaderboardScope === 'global' ? isGlobalLoading : false,
      error: leaderboardScope === 'global' ? globalError : null,
      currentUser,
    };
  }

  function paintActiveLeaderboard() {
    if (mode === 'leaderboard') {
      renderLeaderboardMode();
    } else if (mode === 'speedrun' && activeSpeedrunCtrl) {
      activeSpeedrunCtrl.refreshLeaderboard();
    }
  }

  async function refreshGlobalLeaderboard() {
    isGlobalLoading = true;
    globalError = null;
    paintActiveLeaderboard();
    try {
      const entries = await fetchGlobalLeaderboardEntries(50);
      globalLeaderboard = entries;
      globalError = null;
    } catch {
      globalError = 'Could not reach the global leaderboard right now. Showing local view is still available.';
    } finally {
      isGlobalLoading = false;
      paintActiveLeaderboard();
    }
  }

  function refreshLeaderboard() {
    localLeaderboard = loadLeaderboardEntries();
    if (leaderboardScope === 'global') {
      void refreshGlobalLeaderboard();
    } else {
      paintActiveLeaderboard();
    }
  }

  function setLeaderboardScope(nextScope) {
    leaderboardScope = nextScope === 'local' ? 'local' : 'global';
    if (leaderboardScope === 'local') {
      localLeaderboard = loadLeaderboardEntries();
      paintActiveLeaderboard();
    } else {
      void refreshGlobalLeaderboard();
    }
  }

  async function handleGlobalSignIn() {
    try {
      globalError = null;
      await signInWithGoogleForLeaderboard();
      paintActiveLeaderboard();
    } catch (err) {
      globalError = err instanceof Error ? err.message : 'Google sign-in failed.';
      paintActiveLeaderboard();
    }
  }

  async function handleGlobalSignOut() {
    try {
      await signOutFromLeaderboard();
      paintActiveLeaderboard();
    } catch {
      // ignore sign-out errors
    }
  }

  function renderLeaderboardMode() {
    mainEl.innerHTML = '<div class="leaderboard-page-wrap" data-lb-page-mount></div>';
    const mount = mainEl.querySelector('[data-lb-page-mount]');
    const lb = getLeaderboardState();
    renderLeaderboardView(mount, {
      entries: lb.entries,
      highlightEntryId: recentEntryId,
      scope: lb.scope,
      onScopeChange: setLeaderboardScope,
      isLoading: lb.isLoading,
      error: lb.error,
      currentUser: lb.currentUser,
      onSignIn: handleGlobalSignIn,
      onSignOut: handleGlobalSignOut,
      onRefresh: refreshLeaderboard,
      onStartSpeedrun: () => setMode('speedrun', { autoStartSpeedrun: true }),
      compact: false,
    });
  }

  function setMode(
    nextMode,
    { autoStartSpeedrun = false, initialRoomCode = '', openRaceModal = false, openRaceTab = 'join' } = {}
  ) {
    if (cleanupCurrentView) {
      cleanupCurrentView();
      cleanupCurrentView = null;
    }
    activeSpeedrunCtrl = null;
    mode = nextMode;
    if (nextMode !== 'speedrun') {
      isSpeedrunActive = false;
      isFocusMode = false;
    }
    syncHeaderControls();

    if (mode === 'train') {
      cleanupCurrentView = mountTrainMode(mainEl, {
        onResetUserData: () => {
          recentEntryId = null;
          savePlayerName('');
        },
      });
    } else if (mode === 'speedrun') {
      const ctrl = mountSpeedrunMode(mainEl, {
        getLeaderboardState,
        onLeaderboardScopeChange: setLeaderboardScope,
        onRefreshLeaderboard: refreshLeaderboard,
        onLeaderboardUpdated: ({ globalEntries, localEntries, newId, scope }) => {
          if (Array.isArray(globalEntries)) globalLeaderboard = globalEntries;
          if (Array.isArray(localEntries)) localLeaderboard = localEntries;
          if (scope) leaderboardScope = scope;
          if (newId) recentEntryId = newId;
          paintActiveLeaderboard();
        },
        autoStart: autoStartSpeedrun,
        initialRoomCode,
        openRaceModal,
        openRaceTab,
        onActiveChange: (active) => {
          isSpeedrunActive = active;
          syncHeaderVisibility();
        },
        onFocusModeChange: (focus) => {
          isFocusMode = Boolean(focus);
          syncFocusShell();
        },
      });
      activeSpeedrunCtrl = ctrl;
      cleanupCurrentView = ctrl.destroy;
    } else {
      renderLeaderboardMode();
    }
  }

  brandBtn.addEventListener('click', () => setMode('train'));

  navButtons.forEach((btn) => {
    btn.addEventListener('click', () => setMode(btn.dataset.navMode));
  });

  ctaBtn.addEventListener('click', () => {
    setMode('speedrun', { openRaceModal: true, openRaceTab: 'join' });
  });

  onGlobalAuthChange((user) => {
    currentUser = user;
    if (activeSpeedrunCtrl) {
      activeSpeedrunCtrl.onAuthChanged?.(user);
    }
    paintActiveLeaderboard();
  });

  void initGlobalLeaderboard().then(() => refreshGlobalLeaderboard());

  setMode(initial.mode, {
    autoStartSpeedrun: initial.autostart,
    initialRoomCode: initial.initialRoomCode,
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initApp);
} else {
  initApp();
}
