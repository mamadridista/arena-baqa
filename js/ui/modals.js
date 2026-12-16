// ==================== مدیریت مودال‌های سبک: قوانین، دعوت دوستان، جدول امتیازات (۶ بازی + ۰ امتیاز) و تایید عملیات ====================
import {
  getBotConfig,
  saveBotConfig,
  toPersianDigits,
  escapeHtml
} from '../config.js';
import { state } from '../state.js';
import {
  loadLocalLeaderboard,
  clearLocalLeaderboard,
  getSortedLeaderboard,
  getMyTotalScore
} from '../core/scoring.js';
import {
  haptic,
  getInviteLink,
  shareInviteToTelegram,
  copyTextToClipboard
} from '../telegram.js';
import { sfx } from '../audio.js';
import { showFeedbackToast, renderLocalPlayersSetup } from './screens.js';

let pendingConfirmAction = null;

// ==================== کنترل وضعیت باز بودن مودال‌ها (برای دکمه Back تلگرام) ====================
export function isAnyModalOpen() {
  const modalIds = ['confirm-modal', 'leaderboard-modal', 'invite-modal', 'rules-modal'];
  return modalIds.some((id) => {
    const el = document.getElementById(id);
    return el && !el.classList.contains('hidden');
  });
}

export function closeAllModals() {
  closeConfirmModal();
  closeLeaderboardModal();
  closeInviteModal();
  closeRulesModal();
}

// ==================== ۱. مودال تایید عمومی ====================
export function openConfirmModal({ icon = '⚠️', title = 'تایید', desc = '', onConfirm } = {}) {
  const modal = document.getElementById('confirm-modal');
  const iconEl = document.getElementById('confirm-modal-icon');
  const titleEl = document.getElementById('confirm-modal-title');
  const descEl = document.getElementById('confirm-modal-desc');

  if (iconEl) iconEl.textContent = icon;
  if (titleEl) titleEl.textContent = title;
  if (descEl) descEl.textContent = desc;

  pendingConfirmAction = typeof onConfirm === 'function' ? onConfirm : null;

  if (modal) {
    modal.classList.remove('hidden');
  }
}

export function closeConfirmModal() {
  pendingConfirmAction = null;
  document.getElementById('confirm-modal')?.classList.add('hidden');
}

// ==================== ۲. مودال قوانین ====================
export function openRulesModal() {
  document.getElementById('rules-modal')?.classList.remove('hidden');
}

export function closeRulesModal() {
  document.getElementById('rules-modal')?.classList.add('hidden');
}

// ==================== ۳. مودال دعوت دوستان ====================
export function syncInviteModalFields() {
  const linkInput = document.getElementById('invite-link-preview');
  const botInput = document.getElementById('cfg-bot-username');
  const appInput = document.getElementById('cfg-app-shortname');

  const cfg = getBotConfig();
  if (linkInput) linkInput.value = getInviteLink();
  if (botInput) botInput.value = cfg.botUsername;
  if (appInput) appInput.value = cfg.appShortName;
}

export function openInviteModal() {
  syncInviteModalFields();
  document.getElementById('invite-modal')?.classList.remove('hidden');
}

export function closeInviteModal() {
  document.getElementById('invite-modal')?.classList.add('hidden');
}

// ==================== ۴. مودال جدول امتیازات (نمایش شفاف عدد ۰ برای بدون امتیازها) ====================
export function renderLeaderboardModal() {
  const scope = state.leaderboard.scope || 'global';
  const filter = state.leaderboard.filter || 'all';

  document.querySelectorAll('.lb-scope-btn').forEach((btn) => {
    const active = btn.dataset.scope === scope;
    btn.className = active
      ? 'lb-scope-btn py-1.5 rounded-lg text-xs font-black bg-cyan-500/20 text-cyan-300 transition'
      : 'lb-scope-btn py-1.5 rounded-lg text-xs font-bold text-slate-400 hover:text-white transition';
  });

  document.querySelectorAll('.lb-filter-btn').forEach((btn) => {
    const active = btn.dataset.filter === filter;
    btn.className = active
      ? 'lb-filter-btn px-2.5 py-1 rounded-xl text-[11px] font-black bg-amber-500/20 text-amber-300 shrink-0 transition'
      : 'lb-filter-btn px-2.5 py-1 rounded-xl text-[11px] font-bold bg-slate-900 text-slate-400 shrink-0 transition';
  });

  const entries = getSortedLeaderboard(scope, filter);
  const podiumEl = document.getElementById('lb-podium');
  const listEl = document.getElementById('lb-list');
  const myCardEl = document.getElementById('lb-my-card');

  // رندر سکوی ۳ نفر برتر
  if (podiumEl) {
    const slots = [
      { rank: 2, item: entries[1], medal: '🥈', height: 'h-20', border: 'border-slate-500/40 bg-slate-900/90', badge: 'text-slate-300' },
      { rank: 1, item: entries[0], medal: '🥇', height: 'h-24', border: 'border-amber-400/50 bg-amber-500/15', badge: 'text-amber-300' },
      { rank: 3, item: entries[2], medal: '🥉', height: 'h-16', border: 'border-orange-500/40 bg-slate-900/90', badge: 'text-orange-300' }
    ];

    podiumEl.innerHTML = slots
      .map((s) => {
        if (!s.item) {
          return `
            <div class="${s.height} rounded-2xl border border-slate-800/70 bg-slate-950/50 p-2 flex flex-col items-center justify-center text-slate-500 text-xs font-bold">
              <span>${s.medal}</span>
              <span class="text-[10px] mt-0.5">۰</span>
            </div>
          `;
        }

        const scoreVal = Math.max(0, Number(s.item.displayScore || 0));
        return `
          <div class="${s.height} rounded-2xl border ${s.border} p-2 flex flex-col items-center justify-between text-center">
            <div class="flex items-center gap-1">
              <span class="text-sm">${s.medal}</span>
              <span class="text-base">${escapeHtml(s.item.avatar || '🦁')}</span>
            </div>
            <div class="w-full text-[11px] font-black text-white truncate">${escapeHtml(s.item.name || 'بازیکن')}</div>
            <div class="text-[10px] font-black ${s.badge}">${toPersianDigits(scoreVal)}</div>
          </div>
        `;
      })
      .join('');
  }

  // رندر رتبه‌های ۴ به بعد
  if (listEl) {
    if (entries.length === 0) {
      listEl.innerHTML = `
        <div class="text-center py-8 text-xs font-bold text-slate-500">
          هنوز بازیکنی در این بخش ثبت نشده است
        </div>
      `;
    } else if (entries.length <= 3) {
      listEl.innerHTML = '';
    } else {
      listEl.innerHTML = entries
        .slice(3, 50)
        .map((item, idx) => {
          const rank = idx + 4;
          const isMe = item.uid === state.myUid;
          const scoreVal = Math.max(0, Number(item.displayScore || 0));
          const rowCls = isMe
            ? 'border-cyan-400/45 bg-cyan-500/10'
            : 'border-slate-800/90 bg-slate-950/80';

          return `
            <div class="flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2 ${rowCls}">
              <div class="flex items-center gap-2 min-w-0">
                <span class="w-6 text-center text-xs font-black text-slate-400 shrink-0">${toPersianDigits(rank)}</span>
                <span class="text-base shrink-0">${escapeHtml(item.avatar || '🦁')}</span>
                <span class="text-xs font-black text-white truncate">${escapeHtml(item.name || 'بازیکن')}</span>
              </div>
              <span class="text-xs font-black ${scoreVal > 0 ? 'text-amber-300' : 'text-slate-400'} shrink-0">${toPersianDigits(scoreVal)}</span>
            </div>
          `;
        })
        .join('');
    }
  }

  // کارت رتبه و امتیاز کاربر فعلی پایین جدول (نمایش دقیق ۰ در صورت نداشتن امتیاز)
  if (myCardEl) {
    const myIndex = entries.findIndex((item) => item.uid === state.myUid);
    const myRankText = myIndex >= 0 ? `#${toPersianDigits(myIndex + 1)}` : '—';
    const rawMyScore = myIndex >= 0 ? entries[myIndex].displayScore : (filter === 'all' ? getMyTotalScore() : 0);
    const myScore = Math.max(0, Number(rawMyScore || 0));

    myCardEl.innerHTML = `
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2 min-w-0">
          <span class="w-8 h-8 rounded-xl bg-cyan-500/15 border border-cyan-400/40 flex items-center justify-center text-base shrink-0">${escapeHtml(state.myAvatar || '🦁')}</span>
          <div class="min-w-0">
            <div class="text-xs font-black text-white truncate">${escapeHtml(state.myName || 'شما')}</div>
            <div class="text-[10px] font-bold text-cyan-300">رتبه: ${myRankText}</div>
          </div>
        </div>
        <div class="text-sm font-black text-amber-300 shrink-0">${toPersianDigits(myScore)} امتیاز</div>
      </div>
    `;
  }
}

export function openLeaderboardModal() {
  loadLocalLeaderboard();
  renderLeaderboardModal();
  document.getElementById('leaderboard-modal')?.classList.remove('hidden');
}

export function closeLeaderboardModal() {
  document.getElementById('leaderboard-modal')?.classList.add('hidden');
}

// ==================== اتصال رویدادهای تمام مودال‌ها ====================
export function bindModalEvents() {
  document.getElementById('open-rules-btn')?.addEventListener('click', () => {
    sfx.click();
    haptic('light');
    openRulesModal();
  });
  document.getElementById('close-rules-btn')?.addEventListener('click', closeRulesModal);
  document.getElementById('rules-ok-btn')?.addEventListener('click', () => {
    sfx.click();
    closeRulesModal();
  });

  document.getElementById('open-invite-btn')?.addEventListener('click', () => {
    sfx.click();
    haptic('light');
    openInviteModal();
  });
  document.getElementById('close-invite-btn')?.addEventListener('click', closeInviteModal);

  document.getElementById('copy-invite-btn')?.addEventListener('click', async () => {
    const link = getInviteLink();
    const ok = await copyTextToClipboard(link);
    sfx.click();
    haptic('light');
    if (ok) showFeedbackToast('لینک دعوت کپی شد', 'info');
  });

  document.getElementById('send-telegram-invite-btn')?.addEventListener('click', () => {
    sfx.click();
    haptic('medium');
    shareInviteToTelegram();
  });

  document.getElementById('save-bot-cfg-btn')?.addEventListener('click', () => {
    const botVal = document.getElementById('cfg-bot-username')?.value || '';
    const appVal = document.getElementById('cfg-app-shortname')?.value || '';
    saveBotConfig(botVal, appVal);
    syncInviteModalFields();
    sfx.success();
    haptic('success');
    showFeedbackToast('تنظیمات ربات ذخیره شد', 'success');
  });

  document.getElementById('open-leaderboard-btn')?.addEventListener('click', () => {
    sfx.click();
    haptic('light');
    openLeaderboardModal();
  });
  document.getElementById('close-leaderboard-btn')?.addEventListener('click', closeLeaderboardModal);

  document.querySelectorAll('.lb-scope-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.leaderboard.scope = btn.dataset.scope || 'global';
      sfx.click();
      haptic('light');
      renderLeaderboardModal();
    });
  });

  document.querySelectorAll('.lb-filter-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.leaderboard.filter = btn.dataset.filter || 'all';
      sfx.click();
      haptic('light');
      renderLeaderboardModal();
    });
  });

  document.getElementById('open-reset-confirm-btn')?.addEventListener('click', () => {
    sfx.click();
    haptic('warning');
    openConfirmModal({
      icon: '🗑️',
      title: 'پاکسازی آمار محلی',
      desc: 'امتیازات ثبت‌شده روی این دستگاه پاک می‌شوند.',
      onConfirm: () => {
        clearLocalLeaderboard();
        renderLocalPlayersSetup();
        renderLeaderboardModal();
        showFeedbackToast('آمار محلی پاک شد', 'info');
      }
    });
  });

  document.getElementById('confirm-modal-cancel')?.addEventListener('click', () => {
    sfx.click();
    closeConfirmModal();
  });

  document.getElementById('confirm-modal-ok')?.addEventListener('click', async () => {
    const action = pendingConfirmAction;
    closeConfirmModal();
    sfx.click();
    if (typeof action === 'function') {
      await action();
    }
  });

  ['rules-modal', 'invite-modal', 'leaderboard-modal', 'confirm-modal'].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('click', (e) => {
      if (e.target === el) {
        if (id === 'confirm-modal') closeConfirmModal();
        else el.classList.add('hidden');
      }
    });
  });
}