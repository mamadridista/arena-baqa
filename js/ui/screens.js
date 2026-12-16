// ==================== مدیریت صفحات لابی، انتخاب بین ۶ بازی، تنظیم بازیکنان تک‌گوشی و اتاق‌های اخیر کاربر ====================
import {
  AVATARS,
  GAME_MODES,
  MIN_PLAYERS,
  MAX_PLAYERS,
  toPersianDigits,
  escapeHtml
} from '../config.js';
import {
  state,
  saveProfileToStorage,
  saveLocalScoresToStorage,
  setLocalPlayersCount
} from '../state.js';
import { resetLocalSessionScores } from '../core/scoring.js';
import { haptic } from '../telegram.js';
import { sfx } from '../audio.js';

let toastTimerId = null;

let lobbyHandlers = {
  onCreateRoom: null,
  onJoinRoom: null,
  onStartLocalGame: null
};

// ==================== مدیریت صفحه لودینگ اولیه (Splash) ====================
export function hideSplashScreen() {
  const splash = document.getElementById('splash-screen');
  if (!splash) return;
  splash.classList.add('splash-hidden');
  setTimeout(() => {
    splash.classList.add('hidden');
  }, 320);
}

// ==================== جابه‌جایی تمیز بین صفحات اصلی برنامه ====================
export function showScreen(screenName) {
  state.screen = screenName;

  const screens = {
    lobby: document.getElementById('lobby-screen'),
    online_room: document.getElementById('online-room-screen'),
    game: document.getElementById('game-screen'),
    victory: document.getElementById('victory-screen')
  };

  Object.entries(screens).forEach(([key, el]) => {
    if (!el) return;
    if (key === screenName) {
      el.classList.remove('hidden');
    } else {
      el.classList.add('hidden');
    }
  });
}

// ==================== نمایش پیام بازخورد سریع (Toast) ====================
export function showFeedbackToast(text, type = 'info') {
  const toast = document.getElementById('feedback-toast');
  const textEl = document.getElementById('feedback-toast-text');
  if (!toast || !textEl) return;

  clearTimeout(toastTimerId);
  textEl.textContent = text;

  const styles = {
    success: 'bg-emerald-500 text-slate-950 border border-emerald-300',
    error: 'bg-rose-500 text-white border border-rose-300',
    warning: 'bg-amber-400 text-slate-950 border border-amber-200',
    info: 'bg-slate-800/95 text-cyan-200 border border-cyan-400/40'
  };

  toast.className = `fixed top-14 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-2xl font-black text-xs shadow-xl flex items-center gap-1.5 whitespace-nowrap animate-pop ${
    styles[type] || styles.info
  }`;
  toast.classList.remove('hidden');

  toastTimerId = setTimeout(() => {
    toast.classList.add('hidden');
  }, 2400);
}

// ==================== تغییر تب آنلاین / آفلاین در لابی ====================
export function setLobbyPlayMode(mode) {
  state.lobby.playMode = mode === 'local' ? 'local' : 'online';
  const isOnline = state.lobby.playMode === 'online';

  const tabOnline = document.getElementById('mode-tab-online');
  const tabLocal = document.getElementById('mode-tab-local');
  const onlinePanel = document.getElementById('online-lobby-panel');
  const localPanel = document.getElementById('local-lobby-panel');
  const localStartWrap = document.getElementById('local-start-wrapper');

  if (tabOnline && tabLocal) {
    tabOnline.className = isOnline
      ? 'py-2.5 rounded-xl text-xs font-black bg-emerald-500/20 text-emerald-300 border border-emerald-400/40 transition'
      : 'py-2.5 rounded-xl text-xs font-bold text-slate-400 hover:text-white transition';

    tabLocal.className = !isOnline
      ? 'py-2.5 rounded-xl text-xs font-black bg-cyan-500/20 text-cyan-300 border border-cyan-400/40 transition'
      : 'py-2.5 rounded-xl text-xs font-bold text-slate-400 hover:text-white transition';
  }

  if (onlinePanel) onlinePanel.classList.toggle('hidden', !isOnline);
  if (localPanel) localPanel.classList.toggle('hidden', isOnline);
  if (localStartWrap) localStartWrap.classList.toggle('hidden', isOnline);
}

// ==================== انتخاب نوع بازی در لابی (از بین ۶ بازی) ====================
export function setLobbySelectedGame(gameId) {
  const validGame = GAME_MODES[gameId] ? gameId : 'quiz';
  state.lobby.selectedGame = validGame;
  const gameMeta = GAME_MODES[validGame];

  document.querySelectorAll('.game-mode-card').forEach((card) => {
    const active = card.dataset.game === validGame;
    const subEl = card.querySelector('.game-card-sub');
    card.className = active
      ? 'game-mode-card p-3 rounded-2xl border-2 border-cyan-400 bg-cyan-500/15 flex items-center gap-2.5 transition active:scale-[0.98]'
      : 'game-mode-card p-3 rounded-2xl border border-slate-800/90 bg-slate-900/75 hover:border-slate-700 flex items-center gap-2.5 transition active:scale-[0.98]';
    if (subEl) {
      subEl.className = active
        ? 'game-card-sub text-[10px] font-semibold text-cyan-300 truncate'
        : 'game-card-sub text-[10px] font-medium text-slate-400 truncate';
    }
  });

  const createLabel = document.getElementById('create-room-btn-label');
  if (createLabel && !state.online.inFlightOps.creating) {
    createLabel.textContent = `ساخت اتاق ${gameMeta.name}`;
  }

  const startLabel = document.getElementById('start-btn-label');
  if (startLabel) {
    startLabel.textContent = `شروع ${gameMeta.name}`;
  }
}

// ==================== همگام‌سازی ورودی پروفایل آنلاین در لابی ====================
export function syncOnlineProfileInputs() {
  const avatarBtn = document.getElementById('online-my-avatar-btn');
  const nameInput = document.getElementById('online-my-name-input');
  if (avatarBtn) avatarBtn.textContent = state.myAvatar || '🦁';
  if (nameInput && nameInput.value !== state.myName) {
    nameInput.value = state.myName || '';
  }
}

// ==================== رندر لیست بازیکنان حالت تک‌گوشی / ربات (نمایش شفاف ۰ امتیاز) ====================
export function renderLocalPlayersSetup() {
  const count = state.lobby.localPlayersCount;
  const listEl = document.getElementById('players-setup-list');
  const countLabel = document.getElementById('player-count-label');
  const decBtn = document.getElementById('dec-players-btn');
  const incBtn = document.getElementById('inc-players-btn');
  const resetScoresBtn = document.getElementById('local-reset-scores-btn');

  if (countLabel) countLabel.textContent = `${toPersianDigits(count)} نفر`;
  if (decBtn) decBtn.disabled = count <= MIN_PLAYERS;
  if (incBtn) incBtn.disabled = count >= MAX_PLAYERS;

  const activePlayers = state.localSetupPlayers.slice(0, count);
  const hasAnyScore = activePlayers.some((p) => Number(p.sessionScore || 0) > 0);
  if (resetScoresBtn) {
    resetScoresBtn.classList.toggle('hidden', !hasAnyScore);
  }

  if (!listEl) return;
  listEl.innerHTML = activePlayers
    .map((p, idx) => {
      const score = Math.max(0, Number(p.sessionScore || 0));
      const scoreBadge =
        score > 0
          ? `<span class="text-[10px] font-black px-1.5 py-0.5 rounded-md bg-amber-500/20 text-amber-300 shrink-0">${toPersianDigits(score)} امتیاز</span>`
          : `<span class="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-slate-900 text-slate-400 shrink-0">۰ امتیاز</span>`;

      const typeBtn =
        idx === 0
          ? `<span class="px-2.5 py-1.5 rounded-xl bg-cyan-500/15 border border-cyan-400/35 text-[11px] font-black text-cyan-300 shrink-0">شما</span>`
          : `<button type="button" data-action="toggle-bot" data-idx="${idx}" class="px-2.5 py-1.5 rounded-xl border text-[11px] font-black shrink-0 transition active:scale-95 ${
              p.isBot
                ? 'bg-amber-500/15 border-amber-400/40 text-amber-300'
                : 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
            }">${p.isBot ? '🤖 ربات' : '👤 بازیکن'}</button>`;

      return `
        <div class="flex items-center gap-2 bg-slate-950/80 border border-slate-800/90 rounded-2xl p-2">
          <button type="button" data-action="cycle-avatar" data-idx="${idx}" class="w-10 h-10 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xl flex items-center justify-center shrink-0 transition active:scale-90">
            ${escapeHtml(p.avatar)}
          </button>
          <input
            type="text"
            maxlength="16"
            data-action="edit-name"
            data-idx="${idx}"
            value="${escapeHtml(p.name)}"
            class="flex-1 min-w-0 bg-transparent border-b border-transparent focus:border-cyan-400 px-1.5 py-1 text-xs font-bold text-white outline-none"
          />
          ${scoreBadge}
          ${typeBtn}
        </div>
      `;
    })
    .join('');
}

// ==================== رندر فقط اتاق‌های فعال و قبلی خود کاربر در لابی ====================
export function renderOpenRoomsList(rooms = []) {
  const wrapper = document.getElementById('open-rooms-wrapper');
  const listEl = document.getElementById('open-rooms-list');
  if (!wrapper || !listEl) return;

  if (!Array.isArray(rooms) || rooms.length === 0) {
    wrapper.classList.add('hidden');
    listEl.innerHTML = '';
    return;
  }

  const headerTitle = wrapper.querySelector('div');
  if (headerTitle) {
    headerTitle.textContent = 'اتاق‌های فعال اخیر شما';
  }

  wrapper.classList.remove('hidden');
  listEl.innerHTML = rooms
    .map((r) => {
      const gameMeta = GAME_MODES[r.game] || GAME_MODES.quiz;
      const statusText = r.status === 'playing' ? 'در حال بازی' : 'منتظر شروع';
      return `
        <button type="button" data-join-code="${escapeHtml(r.code)}" class="w-full flex items-center justify-between gap-2 rounded-xl bg-slate-950/90 hover:bg-slate-900 border border-slate-800 hover:border-cyan-400/50 px-3 py-2 text-right transition active:scale-[0.99]">
          <div class="flex items-center gap-2 min-w-0">
            <span class="text-base shrink-0">${gameMeta.icon}</span>
            <div class="min-w-0">
              <div class="text-xs font-black text-white truncate">اتاق ${escapeHtml(r.hostName)}</div>
              <div class="text-[10px] font-bold text-slate-400">${gameMeta.name} • ${statusText} (${toPersianDigits(r.playersCount)}/${toPersianDigits(r.maxPlayers)} نفر)</div>
            </div>
          </div>
          <span dir="ltr" class="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-400/35 text-xs font-black text-emerald-300 tracking-wider shrink-0">بازگشت (${escapeHtml(r.code)})</span>
        </button>
      `;
    })
    .join('');
}

// ==================== مدیریت حالت Loading دکمه‌های ساخت و ورود به اتاق ====================
export function setLobbyJoinLoading(isLoading) {
  const joinBtn = document.getElementById('join-room-btn');
  const codeInput = document.getElementById('join-room-code-input');
  const recentBtns = document.querySelectorAll('#open-rooms-list button[data-join-code]');

  if (joinBtn) {
    joinBtn.disabled = isLoading || state.connection.status !== 'connected';
    joinBtn.textContent = isLoading ? '⏳ ...' : 'ورود';
  }
  if (codeInput) {
    codeInput.disabled = isLoading;
  }
  recentBtns.forEach((b) => {
    b.disabled = isLoading;
    b.classList.toggle('opacity-50', isLoading);
  });
}

// ==================== اتصال تمام رویدادهای صفحه لابی ====================
export function bindLobbyEvents({ onCreateRoom, onJoinRoom, onStartLocalGame } = {}) {
  lobbyHandlers.onCreateRoom = typeof onCreateRoom === 'function' ? onCreateRoom : null;
  lobbyHandlers.onJoinRoom = typeof onJoinRoom === 'function' ? onJoinRoom : null;
  lobbyHandlers.onStartLocalGame = typeof onStartLocalGame === 'function' ? onStartLocalGame : null;

  document.getElementById('close-referral-banner')?.addEventListener('click', () => {
    document.getElementById('referral-banner')?.classList.add('hidden');
  });

  document.getElementById('mode-tab-online')?.addEventListener('click', () => {
    sfx.click();
    haptic('light');
    setLobbyPlayMode('online');
  });
  document.getElementById('mode-tab-local')?.addEventListener('click', () => {
    sfx.click();
    haptic('light');
    setLobbyPlayMode('local');
  });

  document.getElementById('game-selector-grid')?.addEventListener('click', (e) => {
    const card = e.target.closest('.game-mode-card');
    if (!card) return;
    sfx.click();
    haptic('light');
    setLobbySelectedGame(card.dataset.game);
  });

  document.getElementById('online-my-avatar-btn')?.addEventListener('click', () => {
    const curIdx = AVATARS.indexOf(state.myAvatar);
    state.myAvatar = AVATARS[(curIdx + 1) % AVATARS.length];
    if (state.localSetupPlayers[0]) state.localSetupPlayers[0].avatar = state.myAvatar;
    saveProfileToStorage();
    syncOnlineProfileInputs();
    renderLocalPlayersSetup();
    sfx.click();
    haptic('light');
  });

  document.getElementById('online-my-name-input')?.addEventListener('input', (e) => {
    const val = String(e.target.value || '').trim().slice(0, 16);
    state.myName = val || 'بازیکن';
    if (state.localSetupPlayers[0]) state.localSetupPlayers[0].name = state.myName;
    saveProfileToStorage();
  });

  // ساخت اتاق با Loading و قفل جلوگیری از کلیک تکراری
  document.getElementById('create-room-btn')?.addEventListener('click', async () => {
    const btn = document.getElementById('create-room-btn');
    const label = document.getElementById('create-room-btn-label');
    if (!btn || btn.disabled || state.online.inFlightOps.creating) return;

    sfx.click();
    haptic('medium');
    btn.disabled = true;
    if (label) label.textContent = '⏳ در حال ساخت اتاق...';

    try {
      if (lobbyHandlers.onCreateRoom) {
        await lobbyHandlers.onCreateRoom(state.lobby.selectedGame);
      }
    } finally {
      btn.disabled = state.connection.status !== 'connected';
      const gameMeta = GAME_MODES[state.lobby.selectedGame] || GAME_MODES.quiz;
      if (label) label.textContent = `ساخت اتاق ${gameMeta.name}`;
    }
  });

  // ورود به اتاق با کد و غیرفعال کردن دکمه در حین درخواست
  document.getElementById('join-room-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (state.online.inFlightOps.joining) return;

    const input = document.getElementById('join-room-code-input');
    const code = String(input?.value || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{4,8}$/.test(code)) {
      showFeedbackToast('کد اتاق باید ۴ تا ۸ کاراکتر انگلیسی/عدد باشد', 'warning');
      return;
    }

    sfx.click();
    haptic('medium');
    setLobbyJoinLoading(true);
    try {
      if (lobbyHandlers.onJoinRoom) {
        await lobbyHandlers.onJoinRoom(code);
      }
    } finally {
      setLobbyJoinLoading(false);
    }
  });

  // ورود مجدد به اتاق‌های فعال اخیر خود کاربر
  document.getElementById('open-rooms-list')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-join-code]');
    if (!btn || btn.disabled || state.online.inFlightOps.joining) return;

    const code = btn.dataset.joinCode;
    sfx.click();
    haptic('medium');
    setLobbyJoinLoading(true);
    try {
      if (lobbyHandlers.onJoinRoom) {
        await lobbyHandlers.onJoinRoom(code);
      }
    } finally {
      setLobbyJoinLoading(false);
    }
  });

  document.getElementById('dec-players-btn')?.addEventListener('click', () => {
    setLocalPlayersCount(state.lobby.localPlayersCount - 1);
    renderLocalPlayersSetup();
    sfx.click();
    haptic('light');
  });

  document.getElementById('inc-players-btn')?.addEventListener('click', () => {
    setLocalPlayersCount(state.lobby.localPlayersCount + 1);
    renderLocalPlayersSetup();
    sfx.click();
    haptic('light');
  });

  document.getElementById('local-reset-scores-btn')?.addEventListener('click', () => {
    resetLocalSessionScores();
    renderLocalPlayersSetup();
    sfx.click();
    showFeedbackToast('امتیازات صفر شد', 'info');
  });

  const setupList = document.getElementById('players-setup-list');
  if (setupList) {
    setupList.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action]');
      if (!btn) return;
      const idx = Number(btn.dataset.idx);
      const player = state.localSetupPlayers[idx];
      if (!player) return;

      if (btn.dataset.action === 'cycle-avatar') {
        const cur = AVATARS.indexOf(player.avatar);
        player.avatar = AVATARS[(cur + 1) % AVATARS.length];
        if (idx === 0) {
          state.myAvatar = player.avatar;
          saveProfileToStorage();
          syncOnlineProfileInputs();
        }
        renderLocalPlayersSetup();
        sfx.click();
        haptic('light');
      } else if (btn.dataset.action === 'toggle-bot') {
        player.isBot = !player.isBot;
        renderLocalPlayersSetup();
        sfx.click();
        haptic('light');
      }
    });

    setupList.addEventListener('input', (e) => {
      const input = e.target.closest('input[data-action="edit-name"]');
      if (!input) return;
      const idx = Number(input.dataset.idx);
      const player = state.localSetupPlayers[idx];
      if (!player) return;
      const val = String(input.value || '').trim().slice(0, 16);
      player.name = val || `بازیکن ${idx + 1}`;
      if (idx === 0) {
        state.myName = player.name;
        saveProfileToStorage();
        syncOnlineProfileInputs();
      }
      saveLocalScoresToStorage();
    });
  }

  document.getElementById('start-game-btn')?.addEventListener('click', () => {
    sfx.click();
    haptic('medium');
    const activePlayers = state.localSetupPlayers
      .slice(0, state.lobby.localPlayersCount)
      .map((p, idx) => ({
        ...p,
        name: String(p.name || '').trim() || `بازیکن ${idx + 1}`
      }));

    if (lobbyHandlers.onStartLocalGame) {
      lobbyHandlers.onStartLocalGame(state.lobby.selectedGame, activePlayers);
    }
  });
}