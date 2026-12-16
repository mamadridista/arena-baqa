// ==================== ربات تلگرام + اعتبارسنجی امنیتی Telegram initData + Rate Limiting سمت سرور ====================

const BOT_TOKEN = 'توکن_ربات_از_BotFather';
const MINI_APP_URL = 'https://USERNAME.github.io/survival-arena/';
const BOT_USERNAME = 'SurvivalArenaGameBot'; // بدون @
const APP_SHORT_NAME = 'play'; // نام کوتاه مینی‌اپ در BotFather (اگر ندارید خالی بگذارید: '')

// حافظه Rate Limiter سمت Worker (محدودیت نرخ درخواست بر اساس IP / شناسه کاربر و نوع عملیات)
const rateLimitStore = new Map();
const RATE_LIMIT_POLICIES = {
  create_room: { max: 5, windowMs: 60_000 },
  join_room: { max: 12, windowMs: 60_000 },
  invalid_code: { max: 6, windowMs: 60_000 },
  start_match: { max: 10, windowMs: 60_000 },
  submit_answer: { max: 45, windowMs: 60_000 },
  admin_action: { max: 15, windowMs: 60_000 },
  verify_tg: { max: 20, windowMs: 60_000 }
};

function checkServerRateLimit(key, action = 'verify_tg') {
  const policy = RATE_LIMIT_POLICIES[action] || RATE_LIMIT_POLICIES.verify_tg;
  const now = Date.now();
  const bucketKey = `${action}:${key}`;
  const entry = rateLimitStore.get(bucketKey);

  if (!entry || now - entry.windowStart >= policy.windowMs) {
    rateLimitStore.set(bucketKey, { windowStart: now, count: 1 });
    return { allowed: true, remaining: policy.max - 1 };
  }

  if (entry.count >= policy.max) {
    return {
      allowed: false,
      retryAfterSec: Math.ceil((policy.windowMs - (now - entry.windowStart)) / 1000)
    };
  }

  entry.count += 1;
  return { allowed: true, remaining: policy.max - entry.count };
}

// ==================== اعتبارسنجی رمزنگاری‌شده امضای Telegram WebApp initData (HMAC-SHA256) ====================
async function verifyTelegramInitData(initDataRaw, botToken, maxAgeSec = 86400) {
  if (!initDataRaw || typeof initDataRaw !== 'string') {
    return { valid: false, reason: 'MISSING_INIT_DATA' };
  }

  const params = new URLSearchParams(initDataRaw);
  const hash = params.get('hash');
  if (!hash) {
    return { valid: false, reason: 'MISSING_HASH' };
  }

  const authDate = Number(params.get('auth_date') || 0);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!authDate || nowSec - authDate > maxAgeSec) {
    return { valid: false, reason: 'EXPIRED_INIT_DATA' };
  }

  params.delete('hash');
  const dataCheckString = Array.from(params.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');

  const encoder = new TextEncoder();
  const secretKeyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode('WebAppData'),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const secretKeyBytes = await crypto.subtle.sign(
    'HMAC',
    secretKeyMaterial,
    encoder.encode(botToken)
  );

  const signingKey = await crypto.subtle.importKey(
    'raw',
    secretKeyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const signatureBytes = await crypto.subtle.sign(
    'HMAC',
    signingKey,
    encoder.encode(dataCheckString)
  );

  const computedHash = Array.from(new Uint8Array(signatureBytes))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  if (computedHash !== hash.toLowerCase()) {
    return { valid: false, reason: 'INVALID_SIGNATURE' };
  }

  let tgUser = null;
  try {
    tgUser = JSON.parse(params.get('user') || 'null');
  } catch (e) {}

  return {
    valid: true,
    telegramUserId: tgUser?.id ? String(tgUser.id) : null,
    user: tgUser,
    authDate
  };
}

function corsJsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    }
  });
}

function buildDirectMiniAppLink(startParam = '') {
  const base = APP_SHORT_NAME
    ? `https://t.me/${BOT_USERNAME}/${APP_SHORT_NAME}`
    : `https://t.me/${BOT_USERNAME}`;
  return startParam ? `${base}?startapp=${encodeURIComponent(startParam)}` : base;
}

async function callTelegram(method, payload) {
  const url = `https://api.telegram.org/bot${BOT_TOKEN}/${method}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  return res.json();
}

function getWelcomeResponse(firstName, startPayload = '') {
  const safeName = firstName || 'دوست عزیز';

  if (startPayload.startsWith('room_')) {
    const roomCode = startPayload.slice(5).trim().toUpperCase();
    const roomUrl = `${MINI_APP_URL}?tgWebAppStartParam=room_${encodeURIComponent(roomCode)}`;
    return {
      text:
        `💣 <b>سلام ${safeName}!</b>\n\n` +
        `به اتاق <code>${roomCode}</code> در <b>آرنا بقا</b> دعوت شدی.\n` +
        `روی دکمه زیر بزن تا مستقیم وارد اتاق بشی:`,
      reply_markup: {
        inline_keyboard: [
          [{ text: `🚪 ورود به اتاق ${roomCode}`, web_app: { url: roomUrl } }],
          [{ text: '💣 منوی اصلی آرنا بقا', web_app: { url: MINI_APP_URL } }]
        ]
      }
    };
  }

  return {
    text:
      `💣 <b>سلام ${safeName}، به «آرنا بقا» خوش اومدی!</b>\n\n` +
      `یه بمب ۳۰ ثانیه‌ای بین بازیکنا می‌چرخه؛ قبل از اینکه دستت منفجر بشه جواب بده و پاسش بده به نفر بعدی!\n\n` +
      `🎮 <b>۶ چالش سرعتی:</b>\n` +
      `🧠 کوییز  •  🔤 کلمات  •  🔢 ریاضی\n` +
      `🎨 رنگ‌ها  •  🕵️ جاسوس کلمات  •  ⚡ الگو نوری\n\n` +
      `هم می‌تونی <b>آنلاین با بچه‌های گروه</b> بازی کنی، هم <b>تک‌گوشی و با ربات</b>:`,
    reply_markup: {
      inline_keyboard: [
        [{ text: '💣 ورود به آرنا بقا', web_app: { url: MINI_APP_URL } }],
        [
          { text: '➕ بازی در گروه', switch_inline_query: 'بیا آرنا بقا!' },
          { text: '📜 قوانین کوتاه', callback_data: 'show_rules' }
        ]
      ]
    }
  };
}

function getGroupPlayResponse() {
  const directLink = buildDirectMiniAppLink();
  return {
    text:
      `💣 <b>رقابت گروهی «آرنا بقا»</b>\n\n` +
      `روی دکمه زیر بزنید، وارد بازی بشید و یک اتاق بسازید تا بقیه بچه‌های گروه هم وارد بشن:`,
    reply_markup: {
      inline_keyboard: [
        [{ text: '🚀 شروع بازی در آرنا بقا', url: directLink }]
      ]
    }
  };
}

function getRulesResponse() {
  return {
    text:
      `📜 <b>قوانین خلاصه آرنا بقا</b>\n\n` +
      `1️⃣ <b>بمب ۳۰ ثانیه‌ای:</b> زمان بین نوبت‌ها ریست نمیشه؛ بمب دست هر کی بترکه یا جواب غلط بده، از اون راند حذف میشه.\n` +
      `2️⃣ <b>قانون ۳ ثانیه طلایی:</b> اگه زیر ۳ ثانیه مونده باشه و جواب درست بدی، زمان نفر بعدی روی ۳ ثانیه تنظیم میشه.\n` +
      `3️⃣ <b>امتیازدهی:</b> نفر اول <b>۱۰۰</b>، نفر دوم <b>۵۰</b> و نفر سوم <b>۳۰</b> امتیاز می‌گیرن.`,
    reply_markup: {
      inline_keyboard: [
        [{ text: '💣 بزن بریم بازی!', web_app: { url: MINI_APP_URL } }]
      ]
    }
  };
}

function getHelpResponse() {
  return {
    text:
      `💡 <b>راهنمای سریع</b>\n\n` +
      `• <b>بازی با دوستان در تلگرام:</b> وارد مینی‌اپ شو ← <i>ساخت اتاق</i> ← دکمه <i>ارسال به گروه</i> رو بزن.\n` +
      `• <b>بازی دونفره یا تک‌نفره:</b> از تب <i>تک‌گوشی / ربات</i> استفاده کن.\n\n` +
      `📌 <b>دستورات ربات:</b>\n` +
      `/start — شروع و ورود به بازی\n` +
      `/play — ارسال دعوت‌نامه بازی در گروه\n` +
      `/rules — مشاهده قوانین مسابقه\n` +
      `/help — راهنمای استفاده`,
    reply_markup: {
      inline_keyboard: [
        [{ text: '💣 باز کردن مینی‌اپ', web_app: { url: MINI_APP_URL } }]
      ]
    }
  };
}

export default {
  async fetch(request) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return corsJsonResponse({ ok: true }, 200);
    }

    // مسیر API برای اعتبارسنجی رمزنگاری‌شده Telegram initData و کنترل Rate Limit سمت سرور
    if (request.method === 'POST' && url.pathname === '/api/verify-telegram') {
      const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown';
      try {
        const body = await request.json();
        const action = String(body?.action || 'verify_tg');
        const rl = checkServerRateLimit(clientIp, action);
        if (!rl.allowed) {
          return corsJsonResponse(
            { ok: false, error: 'RATE_LIMITED', retryAfterSec: rl.retryAfterSec },
            429
          );
        }

        const verification = await verifyTelegramInitData(body?.initData, BOT_TOKEN);
        if (!verification.valid) {
          return corsJsonResponse({ ok: false, error: verification.reason }, 401);
        }

        return corsJsonResponse({
          ok: true,
          telegramUserId: verification.telegramUserId,
          user: verification.user
        });
      } catch (e) {
        return corsJsonResponse({ ok: false, error: 'INVALID_REQUEST' }, 400);
      }
    }

    // مسیر کمکی برای ست کردن خودکار Webhook و لیست دستورات ربات
    if (request.method === 'GET' && url.pathname === '/setup') {
      const webhookUrl = `${url.origin}/webhook`;
      const whRes = await callTelegram('setWebhook', { url: webhookUrl });
      const cmdRes = await callTelegram('setMyCommands', {
        commands: [
          { command: 'start', description: '💣 ورود به بازی آرنا بقا' },
          { command: 'play', description: '🎮 دعوت گروه به بازی' },
          { command: 'rules', description: '📜 قوانین کوتاه بازی' },
          { command: 'help', description: '💡 راهنمای استفاده' }
        ]
      });
      return new Response(JSON.stringify({ webhook: whRes, commands: cmdRes }, null, 2), {
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
      });
    }

    if (request.method !== 'POST') {
      return new Response('Arena Baqa Bot is running.', { status: 200 });
    }

    try {
      const update = await request.json();

      if (update.message && update.message.text) {
        const chatId = update.message.chat.id;
        const chatType = update.message.chat.type;
        const firstName = update.message.from?.first_name || '';
        const rawText = update.message.text.trim();

        const parts = rawText.split(/\s+/);
        const cmd = parts[0].split('@')[0].toLowerCase();
        const payload = parts[1] || '';

        if (cmd === '/start' || cmd === '/play') {
          const resp =
            chatType === 'private'
              ? getWelcomeResponse(firstName, cmd === '/start' ? payload : '')
              : getGroupPlayResponse();
          await callTelegram('sendMessage', {
            chat_id: chatId,
            text: resp.text,
            parse_mode: 'HTML',
            reply_markup: resp.reply_markup
          });
        } else if (cmd === '/rules') {
          const resp = getRulesResponse();
          await callTelegram('sendMessage', {
            chat_id: chatId,
            text: resp.text,
            parse_mode: 'HTML',
            reply_markup: chatType === 'private' ? resp.reply_markup : undefined
          });
        } else if (cmd === '/help') {
          const resp = getHelpResponse();
          await callTelegram('sendMessage', {
            chat_id: chatId,
            text: resp.text,
            parse_mode: 'HTML',
            reply_markup: chatType === 'private' ? resp.reply_markup : undefined
          });
        }
      }

      if (update.callback_query) {
        const cq = update.callback_query;
        await callTelegram('answerCallbackQuery', { callback_query_id: cq.id });

        if (cq.data === 'show_rules' && cq.message) {
          const resp = getRulesResponse();
          await callTelegram('sendMessage', {
            chat_id: cq.message.chat.id,
            text: resp.text,
            parse_mode: 'HTML',
            reply_markup: resp.reply_markup
          });
        }
      }

      if (update.inline_query) {
        const iq = update.inline_query;
        const directLink = buildDirectMiniAppLink();

        await callTelegram('answerInlineQuery', {
          inline_query_id: iq.id,
          cache_time: 10,
          results: [
            {
              type: 'article',
              id: 'arena_invite_card',
              title: '💣 دعوت به بازی گروهی آرنا بقا',
              description: 'ارسال کارت دعوت برای رقابت با دوستان در گروه',
              input_message_content: {
                message_text:
                  `💣 <b>بیا تو «آرنا بقا» رقابت کنیم!</b>\n\n` +
                  `۶ بازی سرعتی با بمب ۳۰ ثانیه‌ای (کوییز، کلمات، ریاضی، رنگ‌ها، جاسوس کلمات، الگو نوری)\n` +
                  `روی دکمه زیر بزن تا وارد بشی:`,
                parse_mode: 'HTML'
              },
              reply_markup: {
                inline_keyboard: [
                  [{ text: '🚀 ورود به آرنا بقا', url: directLink }]
                ]
              }
            }
          ]
        });
      }
    } catch (err) {
      console.error('Bot webhook error:', err);
    }

    return new Response('OK', { status: 200 });
  }
};