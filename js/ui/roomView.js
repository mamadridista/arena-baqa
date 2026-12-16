// ==================== رندر اتاق انتظار آنلاین: Presence مستقل، Loading عملیات و گزارش خطای واقعی ====================
import {
  AVATARS,
  GAME_MODES,
  MAX_PLAYERS,
  RECONNECT_GRACE_MS,
  HOST_OFFLINE_GRACE_MS,
  toPersianDigits,
  escapeHtml
} from '../config.js';
import { state } from '../state.js';
import { getSyncedNow } from '../core/timer.js';
import {
  getMemberLastSeenMs,
  leaveOnlineRoom,
  deleteOnlineRoomByHost,
  kickPlayerFromRoom,
  addBotToOnlineRoom,
  updateOnlineRoomGame,
  resetOnlineRoomScores,
  togglePlayerReadyInRoom,
  updateMyProfileInRoom
} from '../online/roomService.js';
import {
  haptic,
  getRoomInviteLink,
  shareRoomToTelegram,
  copyTextToClipboard
} from '../telegram.js';
import { sfx } from '../audio.js';
import { showFeedbackToast, showScreen } from './screens.js';

let roomHandlers = {
  onStartOnlineMatch: null,
  onConfirm: null
};

let lastSeenRoomNoticeAt = 0;

// ==================== رندر کامل نمای اتاق انتظار آنلاین ====================
export function renderOnlineRoomView(roomData) {
  const room = roomData || state.online.roomData;
  if (!room) return;

  const isHost = String(room.hostUid) === String(state.myUid);
  state.online.isHost = isHost;

  const players = Array.isArray(room.players) ? room.players : [];
  const me = players.find((p) => String(p.uid) === String(state.myUid)) || null;
  const gameMeta = GAME_MODES[room.game] || GAME_MODES.quiz;
  const now = getSyncedNow();

  if (room.roomNotice && room.roomNotice.text && Number(room.roomNotice.at || 0) > lastSeenRoomNoticeAt) {
    lastSeenRoomNoticeAt = Number(room.roomNotice.at);
    showFeedbackToast(room.roomNotice.text, 'info');
  }

  // ۱. کد اتاق و دکمه حذف اتاق (فقط برای میزبان)
  const codeEl = document.getElementById('room-code-display');
  if (codeEl) codeEl.textContent = room.code || state.online.roomCode || '-----';

  const deleteBtn = document.getElementById('room-delete-btn');
  if (deleteBtn) {
    deleteBtn.classList.toggle('hidden', !isHost);
  }

  // ۲. انتخاب بازی (میزبان) یا نمایش بازی فعلی (مهمان)
  const hostPicker = document.getElementById('room-host-game-picker');
  const guestBadge = document.getElementById('room-game-badge');

  if (hostPicker && guestBadge) {
    if (isHost) {
      hostPicker.classList.remove('hidden');
      guestBadge.classList.add('hidden');

      hostPicker.querySelectorAll('.room-game-btn').forEach((btn) => {
        const gId = btn.dataset.roomGame;
        const gInfo = GAME_MODES[gId] || GAME_MODES.quiz;
        const active = gId === room.game;
        btn.textContent = `${gInfo.icon} ${gInfo.name}`;
        btn.className = active
          ? 'room-game-btn py-2 px-1.5 rounded-xl text-[11px] font-black border border-cyan-400 bg-cyan-500/20 text-cyan-200 transition truncate'
          : 'room-game-btn py-2 px-1.5 rounded-xl text-[11px] font-bold border border-slate-800 bg-slate-900/90 text-slate-300 hover:border-slate-700 transition truncate';
      });
    } else {
      hostPicker.classList.add('hidden');
      guestBadge.classList.remove('hidden');
      guestBadge.innerHTML = `
        <span class="font-black text-cyan-300">${gameMeta.icon} ${gameMeta.name}</span>
        <span class="text-[11px] font-medium text-slate-400 mr-1.5">(${gameMeta.subtitle})</span>
      `;
    }
  }

  // ۳. نوار پروفایل سریع داخل اتاق
  const roomMyAvatarBtn = document.getElementById('room-my-avatar-btn');
  const roomMyNameInput = document.getElementById('room-my-name-input');
  if (roomMyAvatarBtn) {
    roomMyAvatarBtn.textContent = (me && me.avatar) || state.myAvatar || '🦁';
  }
  if (roomMyNameInput && document.activeElement !== roomMyNameInput) {
    roomMyNameInput.value = (me && me.name) || state.myName || '';
  }

  // ۴. شمارنده اعضا و دکمه ریست امتیازات
  const countEl = document.getElementById('room-players-count');
  const readyHumansCount = players.filter((p) => !p.isBot && (p.isHost || p.isReady)).length;
  const totalHumansCount = players.filter((p) => !p.isBot).length;

  if (countEl) {
    const maxP = Number(room.maxPlayers || MAX_PLAYERS);
    const readyHint =
      totalHumansCount > 1
        ? ` • ${toPersianDigits(readyHumansCount)}/${toPersianDigits(totalHumansCount)} آماده`
        : '';
    countEl.textContent = `بازیکنان (${toPersianDigits(players.length)}/${toPersianDigits(maxP)})${readyHint}`;
  }

  const resetScoresBtn = document.getElementById('room-reset-scores-btn');
  if (resetScoresBtn) {
    const hasAnyScore = players.some((p) => Number(p.sessionScore || 0) > 0);
    resetScoresBtn.classList.toggle('hidden', !isHost || !hasAnyScore);
  }

  // ۵. رندر لیست بازیکنان اتاق با وضعیت Presence مستقل
  const listEl = document.getElementById('online-room-players-list');
  if (listEl) {
    listEl.innerHTML = players
      .map((p) => {
        const isMe = String(p.uid) === String(state.myUid);
        const memberIsHost = String(p.uid) === String(room.hostUid);
        const score = Math.max(0, Number(p.sessionScore || 0));
        const presData = state.online.presenceMap?.[String(p.uid)] || null;
        const lastSeen = getMemberLastSeenMs(p, now);
        const ageMs = lastSeen > 0 ? Math.max(0, now - lastSeen) : 0;

        let connBadgeHtml = '';
        if (!p.isBot) {
          if (ageMs <= RECONNECT_GRACE_MS) {
            if (presData?.status === 'background') {
              connBadgeHtml =
                '<span class="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-sky-500/15 text-sky-300" title="در پس‌زمینه تلگرام">🌙 پس‌زمینه</span>';
            } else {
              connBadgeHtml = '<span class="w-2 h-2 rounded-full bg-emerald-400 shrink-0" title="آنلاین"></span>';
            }
          } else if (ageMs <= HOST_OFFLINE_GRACE_MS) {
            connBadgeHtml =
              '<span class="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-amber-500/20 text-amber-300 animate-pulse">🟡 اتصال مجدد...</span>';
          } else {
            connBadgeHtml =
              '<span class="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-rose-500/20 text-rose-300">🔴 آفلاین</span>';
          }
        }

        let roleBadge = '';
        if (memberIsHost) {
          roleBadge = '<span class="text-[10px] font-black px-1.5 py-0.5 rounded-md bg-amber-500/20 text-amber-300">👑 میزبان</span>';
        } else if (p.isBot) {
          roleBadge = '<span class="text-[10px] font-black px-1.5 py-0.5 rounded-md bg-cyan-500/15 text-cyan-300">🤖 ربات</span>';
        } else if (p.isReady) {
          roleBadge = '<span class="text-[10px] font-black px-1.5 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300">✅ آماده</span>';
        } else {
          roleBadge = '<span class="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-slate-800 text-slate-400">⏳ در انتظار</span>';
        }

        const scoreBadge =
          score > 0
            ? `<span class="text-[11px] font-black px-2 py-0.5 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-400/30">${toPersianDigits(score)} امتیاز</span>`
            : `<span class="text-[11px] font-bold px-2 py-0.5 rounded-lg bg-slate-900 text-slate-400 border border-slate-800">۰ امتیاز</span>`;

        const kickBtnHtml =
          isHost && !isMe
            ? `<button type="button" data-kick-uid="${escapeHtml(p.uid)}" data-kick-name="${escapeHtml(p.name)}" class="w-8 h-8 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 border border-rose-500/40 text-rose-300 text-xs font-black flex items-center justify-center shrink-0 transition active:scale-90" title="اخراج">✕</button>`
            : '';

        const rowBorder = isMe ? 'border-cyan-400/50 bg-cyan-500/10' : 'border-slate-800/90 bg-slate-950/75';

        return `
          <div class="flex items-center justify-between gap-2 rounded-2xl border px-3 py-2.5 ${rowBorder}">
            <div class="flex items-center gap-2.5 min-w-0">
              <span class="w-10 h-10 rounded-xl bg-slate-800 border border-slate-700 flex items-center justify-center text-xl shrink-0">${escapeHtml(p.avatar || '🦁')}</span>
              <div class="min-w-0">
                <div class="flex items-center gap-1.5 flex-wrap">
                  ${connBadgeHtml}
                  <span class="text-xs font-black text-white truncate max-w-[115px]">${escapeHtml(p.name)}</span>
                  ${roleBadge}
                </div>
                <div class="mt-1">${scoreBadge}</div>
              </div>
            </div>
            ${kickBtnHtml}
          </div>
        `;
      })
      .join('');
  }

  // ۶. کنترل‌های پایین صفحه
  const hostControls = document.getElementById('room-host-controls');
  const guestWaiting = document.getElementById('room-guest-waiting-msg');
  const addBotBtn = document.getElementById('room-add-bot-btn');
  const startGameBtn = document.getElementById('room-start-game-btn');
  const guestReadyBtn = document.getElementById('room-guest-ready-btn');

  if (hostControls && guestWaiting) {
    if (isHost) {
      hostControls.classList.remove('hidden');
      guestWaiting.classList.add('hidden');

      if (addBotBtn) {
        const isFull = players.length >= Number(room.maxPlayers || MAX_PLAYERS);
        addBotBtn.disabled = isFull;
        addBotBtn.classList.toggle('opacity-40', isFull);
      }

      if (startGameBtn && !state.online.inFlightOps.starting) {
        const canStart = players.length >= 2 && state.connection.status === 'connected';
        startGameBtn.disabled = !canStart;
        const unreadyCount = players.filter((p) => !p.isBot && !p.isHost && !p.isReady).length;
        if (players.length < 2) {
          startGameBtn.textContent = 'حداقل ۲ بازیکن لازم است';
        } else if (state.connection.status !== 'connected') {
          startGameBtn.textContent = '🟡 در حال اتصال به سرور...';
        } else if (unreadyCount > 0) {
          startGameBtn.textContent = `🚀 شروع بازی (${toPersianDigits(unreadyCount)} نفر هنوز آماده نیست)`;
        } else {
          startGameBtn.textContent = '🚀 شروع بازی (همه آماده‌اند!)';
        }
      }
    } else {
      hostControls.classList.add('hidden');
      guestWaiting.classList.remove('hidden');

      if (guestReadyBtn && me && !state.online.inFlightOps.togglingReady) {
        const amIReady = Boolean(me.isReady);
        guestReadyBtn.disabled = state.connection.status !== 'connected';
        guestReadyBtn.textContent = amIReady ? '✅ آماده‌ام (لغو آمادگی)' : '✋ اعلام آمادگی';
        guestReadyBtn.className = amIReady
          ? 'w-full py-3.5 px-4 rounded-2xl bg-emerald-500/20 border-2 border-emerald-400 text-emerald-200 font-black text-sm transition active:scale-[0.98] disabled:opacity-50'
          : 'w-full py-3.5 px-4 rounded-2xl bg-gradient-to-l from-emerald-500 to-cyan-500 text-slate-950 font-black text-sm shadow-lg shadow-emerald-500/20 transition active:scale-[0.98] disabled:opacity-50';
      }
    }
  }
}

// ==================== اتصال رویدادهای اتاق انتظار آنلاین با گزارش خطا و Loading ====================
export function bindRoomViewEvents({ onStartOnlineMatch, onConfirm } = {}) {
  roomHandlers.onStartOnlineMatch =
    typeof onStartOnlineMatch === 'function' ? onStartOnlineMatch : null;
  roomHandlers.onConfirm = typeof onConfirm === 'function' ? onConfirm : null;

  document.getElementById('room-copy-code-btn')?.addEventListener('click', async () => {
    const code = state.online.roomCode || '';
    if (!code) return;
    const ok = await copyTextToClipboard(code);
    sfx.click();
    haptic('light');
    if (ok) showFeedbackToast(`کد اتاق ${code} کپی شد`, 'info');
  });

  document.getElementById('room-copy-link-btn')?.addEventListener('click', async () => {
    const code = state.online.roomCode || '';
    if (!code) return;
    const link = getRoomInviteLink(code);
    const ok = await copyTextToClipboard(link);
    sfx.click();
    haptic('light');
    if (ok) showFeedbackToast('لینک ورود مستقیم به اتاق کپی شد', 'info');
  });

  document.getElementById('room-share-tg-btn')?.addEventListener('click', () => {
    const room = state.online.roomData;
    const code = state.online.roomCode || room?.code;
    if (!code) return;
    const gameName = GAME_MODES[room?.game]?.name || 'آرنا بقا';
    sfx.click();
    haptic('medium');
    shareRoomToTelegram(code, gameName);
  });

  document.getElementById('room-my-avatar-btn')?.addEventListener('click', async () => {
    const curIdx = AVATARS.indexOf(state.myAvatar);
    const nextAvatar = AVATARS[(curIdx + 1) % AVATARS.length];
    sfx.click();
    haptic('light');
    try {
      await updateMyProfileInRoom({ avatar: nextAvatar });
    } catch (err) {
      showFeedbackToast('خطا در تغییر آواتار', 'error');
    }
  });

  let roomNameSaveTimer = null;
  document.getElementById('room-my-name-input')?.addEventListener('input', (e) => {
    clearTimeout(roomNameSaveTimer);
    const val = e.target.value;
    roomNameSaveTimer = setTimeout(async () => {
      try {
        await updateMyProfileInRoom({ name: val });
      } catch (err) {
        showFeedbackToast('خطا در ذخیره نام جدید', 'error');
      }
    }, 450);
  });

  // دکمه اعلام آمادگی مهمان با Loading و اعلام خطا
  document.getElementById('room-guest-ready-btn')?.addEventListener('click', async () => {
    const btn = document.getElementById('room-guest-ready-btn');
    if (!btn || btn.disabled) return;
    sfx.click();
    haptic('medium');

    const prevText = btn.textContent;
    btn.disabled = true;
    btn.textContent = '⏳ در حال ثبت وضعیت...';
    try {
      await togglePlayerReadyInRoom();
    } catch (err) {
      showFeedbackToast('خطا در تغییر وضعیت آمادگی؛ دوباره تلاش کنید', 'error');
      btn.textContent = prevText;
    } finally {
      btn.disabled = false;
      if (state.online.roomData) renderOnlineRoomView(state.online.roomData);
    }
  });

  // انتخاب بازی توسط میزبان
  document.getElementById('room-host-game-picker')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-room-game]');
    if (!btn || !state.online.isHost) return;
    const gameId = btn.dataset.roomGame;
    sfx.click();
    haptic('light');
    try {
      await updateOnlineRoomGame(gameId);
    } catch (err) {
      showFeedbackToast('خطا در تغییر بازی اتاق', 'error');
    }
  });

  // افزودن ربات توسط میزبان
  document.getElementById('room-add-bot-btn')?.addEventListener('click', async () => {
    const btn = document.getElementById('room-add-bot-btn');
    if (!state.online.isHost || !btn || btn.disabled) return;
    sfx.click();
    haptic('light');
    btn.disabled = true;
    btn.textContent = '⏳ در حال افزودن ربات...';
    try {
      await addBotToOnlineRoom();
    } catch (err) {
      showFeedbackToast('خطا در افزودن ربات', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '🤖 افزودن ربات';
    }
  });

  // صفر کردن امتیازات اتاق توسط میزبان
  document.getElementById('room-reset-scores-btn')?.addEventListener('click', () => {
    if (!state.online.isHost) return;
    sfx.click();
    haptic('warning');
    const runReset = async () => {
      try {
        await resetOnlineRoomScores();
        showFeedbackToast('امتیازات اتاق صفر شد', 'info');
      } catch (err) {
        showFeedbackToast('خطا در صفر کردن امتیازات', 'error');
      }
    };
    if (roomHandlers.onConfirm) {
      roomHandlers.onConfirm({
        icon: '🔄',
        title: 'ریست امتیاز اتاق',
        desc: 'امتیاز همه اعضای این اتاق صفر می‌شود.',
        onConfirm: runReset
      });
    } else {
      runReset();
    }
  });

  // اخراج بازیکن با گزارش خطا در صورت شکست
  document.getElementById('online-room-players-list')?.addEventListener('click', (e) => {
    const kickBtn = e.target.closest('button[data-kick-uid]');
    if (!kickBtn || !state.online.isHost) return;

    const targetUid = kickBtn.dataset.kickUid;
    const targetName = kickBtn.dataset.kickName || 'بازیکن';
    sfx.click();
    haptic('warning');

    const runKick = async () => {
      try {
        await kickPlayerFromRoom(targetUid);
        showFeedbackToast(`${targetName} از اتاق خارج شد`, 'info');
      } catch (err) {
        showFeedbackToast('خطا در اخراج بازیکن؛ دوباره تلاش کنید', 'error');
      }
    };

    if (roomHandlers.onConfirm) {
      roomHandlers.onConfirm({
        icon: '🚫',
        title: 'اخراج عضو',
        desc: `«${targetName}» از اتاق حذف شود؟`,
        onConfirm: runKick
      });
    } else {
      runKick();
    }
  });

  // خروج کنترل‌شده عضو از اتاق
  document.getElementById('room-leave-btn')?.addEventListener('click', async () => {
    const btn = document.getElementById('room-leave-btn');
    if (!btn || btn.disabled) return;
    sfx.click();
    haptic('light');
    btn.disabled = true;
    btn.textContent = '...';
    try {
      await leaveOnlineRoom();
      showScreen('lobby');
    } catch (err) {
      showFeedbackToast('خطا در ارتباط با سرور هنگام خروج', 'error');
      showScreen('lobby');
    } finally {
      btn.disabled = false;
      btn.textContent = 'خروج';
    }
  });

  // حذف کامل اتاق توسط میزبان
  document.getElementById('room-delete-btn')?.addEventListener('click', () => {
    if (!state.online.isHost) return;
    sfx.click();
    haptic('warning');

    const runDelete = async () => {
      try {
        await deleteOnlineRoomByHost();
        showScreen('lobby');
        showFeedbackToast('اتاق حذف شد', 'info');
      } catch (err) {
        showFeedbackToast('خطا در حذف اتاق', 'error');
      }
    };

    if (roomHandlers.onConfirm) {
      roomHandlers.onConfirm({
        icon: '🗑️',
        title: 'حذف اتاق',
        desc: 'اتاق برای همه اعضا بسته می‌شود.',
        onConfirm: runDelete
      });
    } else {
      runDelete();
    }
  });

  // شروع مسابقه آنلاین توسط میزبان با Loading و اعلام خطا
  document.getElementById('room-start-game-btn')?.addEventListener('click', async () => {
    const btn = document.getElementById('room-start-game-btn');
    if (!state.online.isHost || !btn || btn.disabled) return;
    sfx.click();
    haptic('medium');

    btn.disabled = true;
    btn.textContent = '⏳ در حال شروع مسابقه...';
    try {
      if (roomHandlers.onStartOnlineMatch) {
        await roomHandlers.onStartOnlineMatch();
      }
    } catch (err) {
      showFeedbackToast('خطا در شروع مسابقه؛ دوباره تلاش کنید', 'error');
      if (state.online.roomData) renderOnlineRoomView(state.online.roomData);
    } finally {
      btn.disabled = false;
    }
  });
}