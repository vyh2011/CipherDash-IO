import { renderLeaderboardView } from './leaderboardView.js';
import { mountSpeedrunMode } from './speedrunMode.js';
import { loadLeaderboardEntries, savePlayerName } from './storage.js';
import { mountTrainMode } from './trainMode.js';

import { normalizeRoomCode } from './raceClient.js';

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
  const headerEl = document.getElementById('app-header');
  const mainEl = document.getElementById('app-main');
  const brandBtn = document.getElementById('brand-home-btn');
  const ctaBtn = document.getElementById('header-cta-btn');
  const navButtons = Array.from(document.querySelectorAll('[data-nav-mode]'));

  const initial = getInitialRoute();
  let mode = initial.mode;
  let isSpeedrunActive = false;
  let leaderboard = loadLeaderboardEntries();
  let recentEntryId = null;
  let cleanupCurrentView = null;
  let activeSpeedrunCtrl = null;

  function syncHeaderVisibility() {
    const hideHeader = mode === 'speedrun' && isSpeedrunActive;
    headerEl.classList.toggle('hidden', hideHeader);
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

    if (mode === 'speedrun') {
      ctaBtn.textContent = 'Train';
    } else {
      ctaBtn.innerHTML =
        '<span class="mobile-only">Dash</span><span class="desktop-only">Start Speedrun</span>';
    }
    syncHeaderVisibility();
  }

  function refreshLeaderboard() {
    leaderboard = loadLeaderboardEntries();
    if (mode === 'leaderboard') {
      renderLeaderboardMode();
    } else if (mode === 'speedrun' && activeSpeedrunCtrl) {
      activeSpeedrunCtrl.refreshLeaderboard();
    }
  }

  function renderLeaderboardMode() {
    mainEl.innerHTML = '<div class="leaderboard-page-wrap" data-lb-page-mount></div>';
    const mount = mainEl.querySelector('[data-lb-page-mount]');
    renderLeaderboardView(mount, {
      entries: leaderboard,
      highlightEntryId: recentEntryId,
      onRefresh: refreshLeaderboard,
      onStartSpeedrun: () => setMode('speedrun', { autoStartSpeedrun: true }),
      compact: false,
    });
  }

  function setMode(nextMode, { autoStartSpeedrun = false, initialRoomCode = '' } = {}) {
    if (cleanupCurrentView) {
      cleanupCurrentView();
      cleanupCurrentView = null;
    }
    activeSpeedrunCtrl = null;
    mode = nextMode;
    if (nextMode !== 'speedrun') {
      isSpeedrunActive = false;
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
        getLeaderboard: () => leaderboard,
        onRefreshLeaderboard: refreshLeaderboard,
        onLeaderboardUpdated: (entries, newId) => {
          leaderboard = entries;
          recentEntryId = newId;
        },
        autoStart: autoStartSpeedrun,
        initialRoomCode,
        onActiveChange: (active) => {
          isSpeedrunActive = active;
          syncHeaderVisibility();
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
    if (mode === 'speedrun') {
      setMode('train');
    } else {
      setMode('speedrun', { autoStartSpeedrun: true });
    }
  });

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
