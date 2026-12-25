// ============================================================
// Quizzy Cloudflare Worker Backend
// - Serves static assets via env.ASSETS
// - Blocks direct public access to /data/* (403 Forbidden)
// - Enforces 2 questions per API call with subject-aware rate limiting
// - Cloudflare Turnstile challenge + strike system + auto-ban
// - Telegram Bot (@QuizzyAuthBot) deep-link login via Webhook
// - Brevo Email OTP (flags dot/alias/non-Gmail WITHOUT normalizing!)
// - Username & Password setup + login (PBKDF2-SHA256)
// - Reference-based multi-device sync via D1
// - Password-protected /admin dashboard API (users, live count, bans, offline toggles)
// ============================================================

const SESSION_COOKIE = 'quizzy_session';
const ADMIN_COOKIE = 'quizzy_admin';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const ADMIN_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const ACTIVE_WINDOW_MS = 15 * 60 * 1000; // 15 min = "currently logged in / active"
const MAX_QUESTIONS_PER_CALL = 2;
const AUTO_BAN_STRIKES = 3;

// Subject-aware anti-bot rate limits (per user, sliding window)
// Note: Biology is more lenient since students often answer 2–5 Bio Qs quickly.
const RATE_RULES = {
  biology:   { windowMs: 90 * 1000,  maxCalls: 60 }, // 120 Bio Qs in 90s
  chemistry: { windowMs: 90 * 1000,  maxCalls: 45 }, // 90 Chem Qs in 90s
  physics:   { windowMs: 90 * 1000,  maxCalls: 35 }, // 70 Physics Qs in 90s
  maths:     { windowMs: 90 * 1000,  maxCalls: 35 }, // 70 Maths Qs in 90s
  default:   { windowMs: 120 * 1000, maxCalls: 50 }, // 100 Qs in 120s
};

// ==================== UTILS ====================
function jsonResp(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    },
  });
}

function randomHex(bytes = 16) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return [...arr].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(str) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(str)));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function hashPassword(password, saltHex) {
  const enc = new TextEncoder();
  const keyMat = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const salt = new Uint8Array(saltHex.match(/.{2}/g).map(h => parseInt(h, 16)));
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
    keyMat,
    256
  );
  return [...new Uint8Array(bits)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function parseCookies(request) {
  const out = {};
  const raw = request.headers.get('Cookie') || '';
  raw.split(';').forEach(part => {
    const idx = part.indexOf('=');
    if (idx === -1) return;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    out[k] = decodeURIComponent(v);
  });
  return out;
}

function buildCookie(name, value, maxAgeSec, request) {
  const isHttps = new URL(request.url).protocol === 'https:';
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${isHttps ? '; Secure' : ''}`;
}

function getClientIp(request) {
  return request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || 'unknown';
}

function sanitizeRelPath(p) {
  if (!p || typeof p !== 'string') return null;
  let clean = p.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^data\/+/i, '');
  if (!clean || clean.includes('..') || clean.includes('\0')) return null;
  return clean;
}

function detectSubject(filePath, topic) {
  const hay = `${filePath || ''} ${topic || ''}`.toLowerCase();
  if (/bio|botany|zoology|ncert-cloze|living|cell|genetics|anatomy|human|plant|ecology/.test(hay)) return 'biology';
  if (/chem|organic|inorganic|mole|redox|solution|iupac|thermo|equilib/.test(hay)) return 'chemistry';
  if (/phys|motion|current|electro|magnet|optic|quantum|kinemat|wave/.test(hay)) return 'physics';
  if (/math|calculus|algebra|trigo|vector|matrix|probab|coord/.test(hay)) return 'maths';
  return 'default';
}

// Keep the EXACT email (NO dot/plus normalization!) — just flag suspicious patterns for admin review.
function inspectEmailFlags(rawEmail) {
  const email = String(rawEmail || '').trim().toLowerCase();
  const parts = email.split('@');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { valid: false, email, flagReason: 'invalid_format' };
  }
  const [local, domain] = parts;
  const flags = [];
  if (domain !== 'gmail.com') flags.push('non_gmail_domain');
  if (local.includes('+')) flags.push('plus_alias');
  const dotCount = (local.match(/\./g) || []).length;
  if (dotCount >= 3) flags.push(`many_dots(${dotCount})`);
  return {
    valid: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email),
    email,
    flagReason: flags.length ? flags.join(', ') : null,
  };
}

async function logSecurityEvent(env, userId, eventType, detail, ip) {
  try {
    await env.DB.prepare(
      'INSERT INTO security_logs (user_id, event_type, detail, ip, created_at) VALUES (?, ?, ?, ?, ?)'
    ).bind(userId || null, eventType, String(detail || '').slice(0, 500), ip || null, Date.now()).run();
  } catch (e) { /* non-fatal */ }
}

// ==================== SESSION HELPERS ====================
async function createSession(env, userId, isAdmin, request) {
  const now = Date.now();
  if (isAdmin) {
    // Ensure system row exists so sessions.user_id foreign key constraint passes in D1
    await env.DB.prepare(
      'INSERT OR IGNORE INTO users (id, username, created_at, last_seen_at) VALUES (?, ?, ?, ?)'
    ).bind('admin', '__system_admin__', now, now).run();
  }
  const rawToken = randomHex(32);
  const tokenHash = await sha256Hex(rawToken + ':' + (env.SESSION_SECRET || 'quizzy'));
  const ttl = isAdmin ? ADMIN_TTL_MS : SESSION_TTL_MS;
  await env.DB.prepare(
    'INSERT INTO sessions (token_hash, user_id, is_admin, created_at, last_seen_at, expires_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).bind(
    tokenHash,
    userId,
    isAdmin ? 1 : 0,
    now,
    now,
    now + ttl,
    getClientIp(request),
    (request.headers.get('User-Agent') || '').slice(0, 200)
  ).run();
  const cookieName = isAdmin ? ADMIN_COOKIE : SESSION_COOKIE;
  return buildCookie(cookieName, rawToken, Math.floor(ttl / 1000), request);
}

async function getSessionUser(env, request) {
  const cookies = parseCookies(request);
  const rawToken = cookies[SESSION_COOKIE];
  if (!rawToken) return null;
  const tokenHash = await sha256Hex(rawToken + ':' + (env.SESSION_SECRET || 'quizzy'));
  const now = Date.now();
  const row = await env.DB.prepare(`
    SELECT u.*, s.token_hash AS session_hash, s.expires_at AS session_expires
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.is_admin = 0 AND s.expires_at > ?
  `).bind(tokenHash, now).first();
  if (!row) return null;

  // Throttle last_seen_at updates to once per 60s to save D1 writes
  if (now - (row.last_seen_at || 0) > 60000) {
    const ip = getClientIp(request);
    await env.DB.batch([
      env.DB.prepare('UPDATE sessions SET last_seen_at = ?, ip = ? WHERE token_hash = ?').bind(now, ip, tokenHash),
      env.DB.prepare('UPDATE users SET last_seen_at = ?, last_ip = ? WHERE id = ?').bind(now, ip, row.id),
    ]);
  }
  return row;
}

async function isAdminAuthenticated(env, request) {
  const cookies = parseCookies(request);
  const rawToken = cookies[ADMIN_COOKIE];
  if (!rawToken) return false;
  const tokenHash = await sha256Hex(rawToken + ':' + (env.SESSION_SECRET || 'quizzy'));
  const row = await env.DB.prepare(
    'SELECT token_hash FROM sessions WHERE token_hash = ? AND is_admin = 1 AND expires_at > ?'
  ).bind(tokenHash, Date.now()).first();
  return Boolean(row);
}

function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    username: u.username || null,
    telegram_username: u.telegram_username || null,
    email: u.email || null,
    needs_setup: !u.username,
    needs_reverify: Boolean(u.needs_reverify),
    is_banned: Boolean(u.is_banned),
    ban_reason: u.ban_reason || null,
    captcha_required: Boolean(u.captcha_required),
    can_download_offline: Boolean(u.can_download_offline),
  };
}

// ==================== EXTERNAL SERVICES ====================
async function sendTelegramMessage(env, chatId, text) {
  if (!env.TELEGRAM_BOT_TOKEN) return;
  try {
    await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML' }),
    });
  } catch (e) { /* non-fatal */ }
}

async function verifyTurnstile(env, token, ip) {
  if (!env.TURNSTILE_SECRET_KEY) return false;
  const form = new URLSearchParams();
  form.set('secret', env.TURNSTILE_SECRET_KEY);
  form.set('response', token || '');
  if (ip) form.set('remoteip', ip);
  const resp = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    body: form,
  });
  const data = await resp.json().catch(() => ({}));
  return Boolean(data && data.success);
}

async function sendBrevoEmail(env, toEmail, subject, htmlContent) {
  if (!env.BREVO_API_KEY || !env.BREVO_SENDER_EMAIL) {
    return { ok: false, notConfigured: true };
  }
  const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'api-key': env.BREVO_API_KEY,
    },
    body: JSON.stringify({
      sender: { name: 'Quizzy', email: env.BREVO_SENDER_EMAIL },
      to: [{ email: toEmail }],
      subject,
      htmlContent,
    }),
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    return { ok: false, error: errText || `Brevo HTTP ${resp.status}` };
  }
  return { ok: true };
}

// ==================== RATE LIMITER (SERVER-SIDE D1) ====================
async function checkAndRecordRateLimit(env, user, subject, endpoint, ip) {
  if (user.is_banned) {
    return { ok: false, status: 403, body: { error: 'banned', message: user.ban_reason || 'Your account has been banned.' } };
  }
  if (user.captcha_required) {
    return {
      ok: false,
      status: 429,
      body: {
        error: 'captcha_required',
        reason: user.captcha_reason || 'Unusually fast activity detected. Please verify you are human.',
        siteKey: env.TURNSTILE_SITE_KEY || '',
      },
    };
  }

  const rule = RATE_RULES[subject] || RATE_RULES.default;
  const now = Date.now();
  const since = now - rule.windowMs;

  const row = await env.DB.prepare(
    'SELECT COUNT(*) AS cnt FROM rate_events WHERE user_id = ? AND created_at > ?'
  ).bind(user.id, since).first();
  const recentCalls = (row && row.cnt) ? row.cnt : 0;

  if (recentCalls >= rule.maxCalls) {
    const newStrikes = (user.strikes || 0) + 1;
    const reason = `Too many ${subject} API calls (${recentCalls + 1} calls in ${Math.round(rule.windowMs / 1000)}s)`;

    if (newStrikes >= AUTO_BAN_STRIKES) {
      await env.DB.prepare(
        'UPDATE users SET is_banned = 1, ban_reason = ?, banned_at = ?, strikes = ?, captcha_required = 0 WHERE id = ?'
      ).bind(`Auto-banned: ${reason}`, now, newStrikes, user.id).run();
      await logSecurityEvent(env, user.id, 'auto_ban', reason, ip);
      return {
        ok: false,
        status: 403,
        body: { error: 'banned', message: `Auto-banned for repeated bot-like activity (${reason}).` },
      };
    }

    await env.DB.prepare(
      'UPDATE users SET captcha_required = 1, captcha_reason = ?, strikes = ? WHERE id = ?'
    ).bind(reason, newStrikes, user.id).run();
    await logSecurityEvent(env, user.id, 'captcha_triggered', `${reason} (strike ${newStrikes}/${AUTO_BAN_STRIKES})`, ip);

    return {
      ok: false,
      status: 429,
      body: {
        error: 'captcha_required',
        reason,
        strikes: newStrikes,
        siteKey: env.TURNSTILE_SITE_KEY || '',
      },
    };
  }

  await env.DB.prepare(
    'INSERT INTO rate_events (user_id, subject, endpoint, count_added, ip, created_at) VALUES (?, ?, ?, 1, ?, ?)'
  ).bind(user.id, subject, endpoint, ip, now).run();

  // Opportunistically prune old rate_events (2% chance per call)
  if (Math.random() < 0.02) {
    await env.DB.prepare('DELETE FROM rate_events WHERE created_at < ?').bind(now - 60 * 60 * 1000).run();
  }
  return { ok: true };
}

// ==================== QUESTION EXTRACTOR ====================
async function readAssetJson(env, request, relPath) {
  const origin = new URL(request.url).origin;
  const resp = await env.ASSETS.fetch(new Request(`${origin}/data/${relPath}`));
  if (!resp.ok) return null;
  return resp.json();
}

function extractQuestionsList(data, chapterId, topicName) {
  const out = [];
  if (Array.isArray(data)) return data;
  if (Array.isArray(data.questions)) return data.questions;
  const chapters = Array.isArray(data.chapters) ? data.chapters : [];
  for (const ch of chapters) {
    if (chapterId && ch.id && ch.id !== chapterId) continue;
    const topics = Array.isArray(ch.topics) ? ch.topics : [];
    for (const t of topics) {
      if (topicName && t.topic && t.topic !== topicName) continue;
      if (Array.isArray(t.questions)) {
        for (const q of t.questions) {
          out.push({ ...q, _chapterId: ch.id, _chapterName: ch.name, _topicName: t.topic });
        }
      }
    }
  }
  return out;
}

// Strip heavy question objects from bookmarks before saving references to D1
function compactBookmarkRefs(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 5000).map(item => {
    if (!item || typeof item !== 'object') return item;
    const { question, options, explanation, explanation_image, image_url, ...rest } = item;
    return rest;
  });
}

// ==================== ROUTE HANDLER ====================
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const ip = getClientIp(request);

    // 1. NEVER expose raw /data/* JSON files directly to browsers/scrapers!
    if (path.startsWith('/data/')) {
      return jsonResp({ error: 'Direct access to /data is disabled. Please use the authenticated API.' }, 403);
    }

    // 2. Serve auth.html and admin.html without triggering auto-trailing-slash redirect loops
    if (path === '/admin' || path === '/admin.html') {
      const target = new URL('/admin', url.origin);
      const res = await env.ASSETS.fetch(new Request(target.toString(), { method: 'GET', headers: request.headers }));
      if (res.status >= 300 && res.status < 400 && res.headers.get('Location')) {
        const loc = new URL(res.headers.get('Location'), url.origin);
        return env.ASSETS.fetch(new Request(loc.toString(), { method: 'GET', headers: request.headers }));
      }
      return res;
    }

    if (path === '/auth' || path === '/auth.html') {
      const target = new URL('/auth', url.origin);
      const res = await env.ASSETS.fetch(new Request(target.toString(), { method: 'GET', headers: request.headers }));
      if (res.status >= 300 && res.status < 400 && res.headers.get('Location')) {
        const loc = new URL(res.headers.get('Location'), url.origin);
        return env.ASSETS.fetch(new Request(loc.toString(), { method: 'GET', headers: request.headers }));
      }
      return res;
    }

    // 3. Route /api/*
    if (path.startsWith('/api/')) {
      try {
        return await handleApi(request, env, url, path, ip);
      } catch (err) {
        return jsonResp({ error: 'server_error', message: err.message || 'Internal error' }, 500);
      }
    }

    // 4. Server-side Auth Gate: block unauthenticated browsing on ALL site pages
    const isPageRequest = path === '/' || path.endsWith('.html') || !/\.[a-z0-9]+$/i.test(path);

    if (isPageRequest) {
      const user = await getSessionUser(env, request);
      if (!user || user.is_banned || !user.username) {
        const next = encodeURIComponent(url.pathname + url.search);
        return Response.redirect(`${url.origin}/auth?next=${next}`, 302);
      }
    }

    // 5. Default static asset serving
    return env.ASSETS.fetch(request);
  },
};

async function handleApi(request, env, url, path, ip) {
  const method = request.method;

  // ---------- PUBLIC CONFIG ----------
  if (method === 'GET' && path === '/api/config') {
    return jsonResp({
      telegramBot: env.TELEGRAM_BOT_USERNAME || 'QuizzyAuthBot',
      turnstileSiteKey: env.TURNSTILE_SITE_KEY || '',
      emailOtpEnabled: Boolean(env.BREVO_API_KEY && env.BREVO_SENDER_EMAIL),
    });
  }

  // ---------- CURRENT SESSION ----------
  if (method === 'GET' && path === '/api/auth/me') {
    const user = await getSessionUser(env, request);
    if (!user) return jsonResp({ authenticated: false }, 200);
    return jsonResp({ authenticated: true, user: publicUser(user) });
  }

  if (method === 'POST' && path === '/api/auth/logout') {
    const cookies = parseCookies(request);
    if (cookies[SESSION_COOKIE]) {
      const tokenHash = await sha256Hex(cookies[SESSION_COOKIE] + ':' + (env.SESSION_SECRET || 'quizzy'));
      await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
    }
    return jsonResp({ ok: true }, 200, { 'Set-Cookie': buildCookie(SESSION_COOKIE, '', 0, request) });
  }

  // ---------- TELEGRAM BOT AUTH (@QuizzyAuthBot) ----------
  if (method === 'POST' && path === '/api/auth/telegram/start') {
    const code = 'qz_' + randomHex(8);
    const now = Date.now();
    await env.DB.prepare(
      'INSERT INTO telegram_challenges (code, status, created_at, expires_at) VALUES (?, ?, ?, ?)'
    ).bind(code, 'pending', now, now + 10 * 60 * 1000).run();
    const bot = env.TELEGRAM_BOT_USERNAME || 'QuizzyAuthBot';
    return jsonResp({ ok: true, code, link: `https://t.me/${bot}?start=${code}`, expiresIn: 600 });
  }

  if (method === 'POST' && path === '/api/auth/telegram/webhook') {
    if (env.TELEGRAM_WEBHOOK_SECRET) {
      const got = request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '';
      if (!timingSafeEqual(got, env.TELEGRAM_WEBHOOK_SECRET)) {
        return jsonResp({ error: 'Forbidden' }, 403);
      }
    }
    const update = await request.json().catch(() => null);
    const msg = update && update.message;
    if (!msg || !msg.text || !msg.from) return jsonResp({ ok: true });

    const match = msg.text.trim().match(/^\/start\s+(qz_[a-f0-9]+)$/i);
    if (!match) {
      await sendTelegramMessage(env, msg.chat.id, '👋 Welcome to <b>Quizzy</b>! Open Quizzy in your browser and tap <b>Login with Telegram</b> to get your login link.');
      return jsonResp({ ok: true });
    }
    const code = match[1];
    const ch = await env.DB.prepare(
      'SELECT * FROM telegram_challenges WHERE code = ? AND expires_at > ?'
    ).bind(code, Date.now()).first();
    if (!ch || ch.status !== 'pending') {
      await sendTelegramMessage(env, msg.chat.id, '⚠️ This login link expired or was already used. Please request a new one on Quizzy.');
      return jsonResp({ ok: true });
    }

    const tgId = String(msg.from.id);
    const tgUser = msg.from.username || msg.from.first_name || `tg_${tgId}`;
    await env.DB.prepare(
      'UPDATE telegram_challenges SET status = ?, telegram_id = ?, telegram_username = ? WHERE code = ?'
    ).bind('verified', tgId, tgUser, code).run();

    await sendTelegramMessage(
      env,
      msg.chat.id,
      `✅ <b>Verified!</b>\nHi ${tgUser}, return to your browser — you are being logged in to Quizzy now.`
    );
    return jsonResp({ ok: true });
  }

  if (method === 'GET' && path === '/api/auth/telegram/poll') {
    const code = url.searchParams.get('code') || '';
    if (!/^qz_[a-f0-9]+$/i.test(code)) return jsonResp({ error: 'Invalid code' }, 400);
    const ch = await env.DB.prepare(
      'SELECT * FROM telegram_challenges WHERE code = ? AND expires_at > ?'
    ).bind(code, Date.now()).first();
    if (!ch) return jsonResp({ status: 'expired' }, 404);
    if (ch.status === 'pending') return jsonResp({ status: 'pending' });
    if (ch.status === 'consumed') return jsonResp({ status: 'consumed' }, 409);

    await env.DB.prepare('UPDATE telegram_challenges SET status = ? WHERE code = ?').bind('consumed', code).run();

    let user = await env.DB.prepare('SELECT * FROM users WHERE telegram_id = ?').bind(ch.telegram_id).first();
    const now = Date.now();
    if (!user) {
      const id = 'u_' + randomHex(10);
      await env.DB.prepare(
        'INSERT INTO users (id, telegram_id, telegram_username, created_at, last_seen_at, last_ip) VALUES (?, ?, ?, ?, ?, ?)'
      ).bind(id, ch.telegram_id, ch.telegram_username, now, now, ip).run();
      user = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
    } else if (user.is_banned) {
      return jsonResp({ error: 'banned', message: user.ban_reason || 'Your account has been banned.' }, 403);
    } else {
      await env.DB.prepare(
        'UPDATE users SET telegram_username = ?, last_seen_at = ?, last_ip = ? WHERE id = ?'
      ).bind(ch.telegram_username, now, ip, user.id).run();
    }

    const cookie = await createSession(env, user.id, false, request);
    return jsonResp({ status: 'verified', user: publicUser(user) }, 200, { 'Set-Cookie': cookie });
  }

  // ---------- EMAIL OTP AUTH VIA BREVO (NO NORMALIZATION — FLAGS ONLY) ----------
  if (method === 'POST' && path === '/api/auth/email/send') {
    if (!env.BREVO_API_KEY || !env.BREVO_SENDER_EMAIL) {
      return jsonResp({ error: 'email_disabled', message: 'Email login will be enabled once the custom domain & Brevo are connected. Please use Telegram or Username/Password.' }, 503);
    }
    const body = await request.json().catch(() => ({}));
    const check = inspectEmailFlags(body.email);
    if (!check.valid) return jsonResp({ error: 'Please enter a valid email address.' }, 400);

    const code = String(Math.floor(100000 + Math.random() * 900000));
    const codeHash = await sha256Hex(code + ':' + check.email + ':' + (env.SESSION_SECRET || 'quizzy'));
    const now = Date.now();
    await env.DB.prepare(
      'INSERT INTO email_otps (id, email, code_hash, purpose, flag_reason, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).bind('otp_' + randomHex(8), check.email, codeHash, 'login', check.flagReason, now, now + 10 * 60 * 1000).run();

    if (check.flagReason) {
      await logSecurityEvent(env, null, 'email_flagged', `${check.email} (${check.flagReason})`, ip);
    }

    const sent = await sendBrevoEmail(
      env,
      check.email,
      `Your Quizzy Login Code: ${code}`,
      `<div style="font-family:sans-serif;padding:16px"><h2>Quizzy Verification Code</h2><p>Your 6-digit login code is:</p><div style="font-size:28px;font-weight:800;letter-spacing:6px;margin:16px 0">${code}</div><p>This code expires in 10 minutes.</p></div>`
    );
    if (!sent.ok) return jsonResp({ error: sent.error || 'Could not send email.' }, 502);
    return jsonResp({ ok: true, flagged: Boolean(check.flagReason) });
  }

  if (method === 'POST' && path === '/api/auth/email/verify') {
    const body = await request.json().catch(() => ({}));
    const check = inspectEmailFlags(body.email);
    const code = String(body.code || '').trim();
    if (!check.valid || !/^\d{6}$/.test(code)) return jsonResp({ error: 'Invalid email or 6-digit code.' }, 400);

    const otp = await env.DB.prepare(
      'SELECT * FROM email_otps WHERE email = ? AND expires_at > ? ORDER BY created_at DESC LIMIT 1'
    ).bind(check.email, Date.now()).first();
    if (!otp) return jsonResp({ error: 'Code expired. Please request a new one.' }, 400);
    if ((otp.attempts || 0) >= 5) return jsonResp({ error: 'Too many wrong attempts. Request a new code.' }, 429);

    const expectedHash = await sha256Hex(code + ':' + check.email + ':' + (env.SESSION_SECRET || 'quizzy'));
    if (!timingSafeEqual(expectedHash, otp.code_hash)) {
      await env.DB.prepare('UPDATE email_otps SET attempts = attempts + 1 WHERE id = ?').bind(otp.id).run();
      return jsonResp({ error: 'Incorrect code.' }, 400);
    }

    await env.DB.prepare('DELETE FROM email_otps WHERE email = ?').bind(check.email).run();

    let user = await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(check.email).first();
    const now = Date.now();
    if (!user) {
      const id = 'u_' + randomHex(10);
      await env.DB.prepare(
        'INSERT INTO users (id, email, email_verified, email_flag_reason, created_at, last_seen_at, last_ip) VALUES (?, ?, 1, ?, ?, ?, ?)'
      ).bind(id, check.email, check.flagReason, now, now, ip).run();
      user = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
    } else if (user.is_banned) {
      return jsonResp({ error: 'banned', message: user.ban_reason || 'Your account has been banned.' }, 403);
    } else {
      await env.DB.prepare(
        'UPDATE users SET email_verified = 1, needs_reverify = 0, email_flag_reason = COALESCE(email_flag_reason, ?), last_seen_at = ?, last_ip = ? WHERE id = ?'
      ).bind(check.flagReason, now, ip, user.id).run();
      user = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first();
    }

    const cookie = await createSession(env, user.id, false, request);
    return jsonResp({ ok: true, user: publicUser(user) }, 200, { 'Set-Cookie': cookie });
  }

  // ---------- USERNAME & PASSWORD SETUP / LOGIN ----------
  if (method === 'POST' && path === '/api/auth/setup-credentials') {
    const user = await getSessionUser(env, request);
    if (!user) return jsonResp({ error: 'Login required.' }, 401);
    const body = await request.json().catch(() => ({}));
    const username = String(body.username || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!/^[a-z0-9_.-]{3,24}$/.test(username)) {
      return jsonResp({ error: 'Username must be 3–24 characters (letters, numbers, _ . -).' }, 400);
    }
    if (password.length < 6) return jsonResp({ error: 'Password must be at least 6 characters.' }, 400);

    const existing = await env.DB.prepare('SELECT id FROM users WHERE username = ? AND id != ?').bind(username, user.id).first();
    if (existing) return jsonResp({ error: 'That username is already taken.' }, 409);

    const salt = randomHex(16);
    const hash = await hashPassword(password, salt);
    await env.DB.prepare(
      'UPDATE users SET username = ?, password_hash = ?, password_salt = ? WHERE id = ?'
    ).bind(username, hash, salt, user.id).run();

    const updated = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first();
    return jsonResp({ ok: true, user: publicUser(updated) });
  }

  if (method === 'POST' && path === '/api/auth/login') {
    const body = await request.json().catch(() => ({}));
    const username = String(body.username || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!username || !password) return jsonResp({ error: 'Enter both username and password.' }, 400);

    const user = await env.DB.prepare('SELECT * FROM users WHERE username = ?').bind(username).first();
    if (!user || !user.password_hash || !user.password_salt) {
      return jsonResp({ error: 'Invalid username or password.' }, 401);
    }
    const calc = await hashPassword(password, user.password_salt);
    if (!timingSafeEqual(calc, user.password_hash)) {
      return jsonResp({ error: 'Invalid username or password.' }, 401);
    }
    if (user.is_banned) {
      return jsonResp({ error: 'banned', message: user.ban_reason || 'Your account has been banned.' }, 403);
    }
    await env.DB.prepare('UPDATE users SET last_seen_at = ?, last_ip = ? WHERE id = ?').bind(Date.now(), ip, user.id).run();
    const cookie = await createSession(env, user.id, false, request);
    return jsonResp({ ok: true, user: publicUser(user) }, 200, { 'Set-Cookie': cookie });
  }

  // ---------- TURNSTILE CAPTCHA VERIFICATION ----------
  if (method === 'POST' && path === '/api/verify-captcha') {
    const user = await getSessionUser(env, request);
    if (!user) return jsonResp({ error: 'Login required.' }, 401);
    const body = await request.json().catch(() => ({}));
    const ok = await verifyTurnstile(env, body.token, ip);
    if (!ok) {
      await logSecurityEvent(env, user.id, 'captcha_failed', 'Turnstile verification failed', ip);
      return jsonResp({ error: 'Captcha verification failed. Please try again.' }, 400);
    }
    await env.DB.prepare('UPDATE users SET captcha_required = 0, captcha_reason = NULL WHERE id = ?').bind(user.id).run();
    await env.DB.prepare('DELETE FROM rate_events WHERE user_id = ?').bind(user.id).run();
    await logSecurityEvent(env, user.id, 'captcha_passed', 'Turnstile solved; rate window reset', ip);
    return jsonResp({ ok: true });
  }

  // ---------- PROTECTED MANIFEST & QUESTION API (2 Qs / CALL) ----------
  if (method === 'GET' && path === '/api/manifest') {
    const user = await getSessionUser(env, request);
    if (!user) return jsonResp({ error: 'auth_required' }, 401);
    if (user.is_banned) return jsonResp({ error: 'banned', message: user.ban_reason || 'Banned' }, 403);

    const type = url.searchParams.get('type') || 'main';
    const map = {
      main: 'manifest.json',
      test: 'test-manifest.json',
      notes: 'notes-manifest.json',
      ncert: 'pretty-ncert.json',
    };
    const fname = map[type];
    if (!fname) return jsonResp({ error: 'Invalid manifest type' }, 400);
    const data = await readAssetJson(env, request, fname);
    if (!data) return jsonResp({ error: 'Manifest not found' }, 404);
    return jsonResp(data);
  }

  if (method === 'GET' && path === '/api/questions') {
    const user = await getSessionUser(env, request);
    if (!user) return jsonResp({ error: 'auth_required' }, 401);

    const file = sanitizeRelPath(url.searchParams.get('file'));
    if (!file) return jsonResp({ error: 'Missing or invalid file parameter' }, 400);

    const chapterId = url.searchParams.get('chapter') || '';
    const topicName = url.searchParams.get('topic') || '';
    const offset = Math.max(0, parseInt(url.searchParams.get('offset') || '0', 10) || 0);
    const requestedLimit = parseInt(url.searchParams.get('limit') || '2', 10) || 2;
    const limit = Math.max(1, Math.min(MAX_QUESTIONS_PER_CALL, requestedLimit));
    const subject = detectSubject(file, topicName);

    const rl = await checkAndRecordRateLimit(env, user, subject, '/api/questions', ip);
    if (!rl.ok) return jsonResp(rl.body, rl.status);

    const data = await readAssetJson(env, request, file);
    if (!data) return jsonResp({ error: 'Question file not found' }, 404);

    const all = extractQuestionsList(data, chapterId, topicName);
    const slice = all.slice(offset, offset + limit);
    return jsonResp({
      ok: true,
      subject,
      total: all.length,
      offset,
      limit,
      hasMore: offset + slice.length < all.length,
      questions: slice,
    });
  }

  // Test Cafe full paper endpoint (kept for logged-in users + PDF export)
  if (method === 'GET' && path === '/api/test-data') {
    const user = await getSessionUser(env, request);
    if (!user) return jsonResp({ error: 'auth_required' }, 401);
    if (user.is_banned) return jsonResp({ error: 'banned', message: user.ban_reason || 'Banned' }, 403);
    const file = sanitizeRelPath(url.searchParams.get('file'));
    if (!file) return jsonResp({ error: 'Missing file' }, 400);

    const rl = await checkAndRecordRateLimit(env, user, 'default', '/api/test-data', ip);
    if (!rl.ok) return jsonResp(rl.body, rl.status);

    const data = await readAssetJson(env, request, file);
    if (!data) return jsonResp({ error: 'Test file not found' }, 404);
    return jsonResp(data);
  }

  // Offline download endpoint — ONLY users with can_download_offline = 1
  if (method === 'GET' && path === '/api/download-file') {
    const user = await getSessionUser(env, request);
    if (!user) return jsonResp({ error: 'auth_required' }, 401);
    if (user.is_banned) return jsonResp({ error: 'banned', message: user.ban_reason || 'Banned' }, 403);
    if (!user.can_download_offline) {
      return jsonResp({ error: 'offline_not_allowed', message: 'Offline downloads are not enabled for your account. Contact admin.' }, 403);
    }
    const file = sanitizeRelPath(url.searchParams.get('file'));
    if (!file) return jsonResp({ error: 'Missing file' }, 400);
    const data = await readAssetJson(env, request, file);
    if (!data) return jsonResp({ error: 'File not found' }, 404);
    return jsonResp(data);
  }

  // ---------- REFERENCE-BASED MULTI-DEVICE SYNC ----------
  if (method === 'GET' && path === '/api/sync') {
    const user = await getSessionUser(env, request);
    if (!user) return jsonResp({ error: 'auth_required' }, 401);
    const row = await env.DB.prepare('SELECT * FROM user_sync_data WHERE user_id = ?').bind(user.id).first();
    if (!row) {
      return jsonResp({
        ok: true,
        bookmarks: [],
        testBookmarks: [],
        history: [],
        notes: {},
        preferences: {},
        updatedAt: 0,
      });
    }
    return jsonResp({
      ok: true,
      bookmarks: JSON.parse(row.bookmarks_json || '[]'),
      testBookmarks: JSON.parse(row.test_bookmarks_json || '[]'),
      history: JSON.parse(row.history_json || '[]'),
      notes: JSON.parse(row.notes_json || '{}'),
      preferences: JSON.parse(row.preferences_json || '{}'),
      updatedAt: row.updated_at || 0,
    });
  }

  if (method === 'POST' && path === '/api/sync') {
    const user = await getSessionUser(env, request);
    if (!user) return jsonResp({ error: 'auth_required' }, 401);
    const body = await request.json().catch(() => ({}));
    const bookmarks = JSON.stringify(compactBookmarkRefs(body.bookmarks));
    const testBookmarks = JSON.stringify(compactBookmarkRefs(body.testBookmarks));
    const history = JSON.stringify(Array.isArray(body.history) ? body.history.slice(0, 500) : []);
    const notes = JSON.stringify(body.notes && typeof body.notes === 'object' ? body.notes : {});
    const prefs = JSON.stringify(body.preferences && typeof body.preferences === 'object' ? body.preferences : {});
    const now = Date.now();

    await env.DB.prepare(`
      INSERT INTO user_sync_data (user_id, bookmarks_json, test_bookmarks_json, history_json, notes_json, preferences_json, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        bookmarks_json = excluded.bookmarks_json,
        test_bookmarks_json = excluded.test_bookmarks_json,
        history_json = excluded.history_json,
        notes_json = excluded.notes_json,
        preferences_json = excluded.preferences_json,
        updated_at = excluded.updated_at
    `).bind(user.id, bookmarks, testBookmarks, history, notes, prefs, now).run();

    return jsonResp({ ok: true, updatedAt: now });
  }

  // ---------- ADMIN API (/api/admin/*) ----------
  if (method === 'POST' && path === '/api/admin/login') {
    if (!env.ADMIN_PASSWORD) return jsonResp({ error: 'ADMIN_PASSWORD secret is not configured.' }, 500);
    const body = await request.json().catch(() => ({}));
    if (!timingSafeEqual(String(body.password || ''), String(env.ADMIN_PASSWORD))) {
      return jsonResp({ error: 'Wrong admin password.' }, 401);
    }
    const cookie = await createSession(env, 'admin', true, request);
    return jsonResp({ ok: true }, 200, { 'Set-Cookie': cookie });
  }

  if (method === 'POST' && path === '/api/admin/logout') {
    const cookies = parseCookies(request);
    if (cookies[ADMIN_COOKIE]) {
      const tokenHash = await sha256Hex(cookies[ADMIN_COOKIE] + ':' + (env.SESSION_SECRET || 'quizzy'));
      await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
    }
    return jsonResp({ ok: true }, 200, { 'Set-Cookie': buildCookie(ADMIN_COOKIE, '', 0, request) });
  }

  if (path.startsWith('/api/admin/')) {
    const ok = await isAdminAuthenticated(env, request);
    if (!ok) return jsonResp({ error: 'admin_auth_required' }, 401);

    if (method === 'GET' && path === '/api/admin/overview') {
      const activeSince = Date.now() - ACTIVE_WINDOW_MS;
      const stats = await env.DB.prepare(`
        SELECT
          COUNT(*) AS total_users,
          SUM(CASE WHEN last_seen_at > ? THEN 1 ELSE 0 END) AS active_users,
          SUM(CASE WHEN is_banned = 1 THEN 1 ELSE 0 END) AS banned_users,
          SUM(CASE WHEN captcha_required = 1 THEN 1 ELSE 0 END) AS flagged_bots,
          SUM(CASE WHEN email_flag_reason IS NOT NULL AND email_flag_reason != '' THEN 1 ELSE 0 END) AS flagged_emails,
          SUM(CASE WHEN can_download_offline = 1 THEN 1 ELSE 0 END) AS offline_users
        FROM users
        WHERE id != 'admin'
      `).bind(activeSince).first();
      const logs = await env.DB.prepare(
        'SELECT * FROM security_logs ORDER BY created_at DESC LIMIT 30'
      ).all();
      return jsonResp({ ok: true, stats: stats || {}, logs: (logs && logs.results) || [] });
    }

    if (method === 'GET' && path === '/api/admin/users') {
      const filter = url.searchParams.get('filter') || 'all';
      const q = (url.searchParams.get('q') || '').trim().toLowerCase();
      const activeSince = Date.now() - ACTIVE_WINDOW_MS;
      let where = "id != 'admin'";
      const params = [];
      if (filter === 'active') { where = 'last_seen_at > ?'; params.push(activeSince); }
      else if (filter === 'banned') { where = 'is_banned = 1'; }
      else if (filter === 'bots') { where = '(captcha_required = 1 OR strikes > 0)'; }
      else if (filter === 'flagged_emails') { where = "(email_flag_reason IS NOT NULL AND email_flag_reason != '')"; }
      else if (filter === 'offline') { where = 'can_download_offline = 1'; }

      if (q) {
        where += ' AND (LOWER(COALESCE(username,"")) LIKE ? OR LOWER(COALESCE(email,"")) LIKE ? OR LOWER(COALESCE(telegram_username,"")) LIKE ?)';
        const like = `%${q}%`;
        params.push(like, like, like);
      }

      const stmt = env.DB.prepare(`
        SELECT id, username, telegram_id, telegram_username, email, email_verified, email_flag_reason,
               needs_reverify, is_banned, ban_reason, banned_at, strikes, captcha_required, captcha_reason,
               can_download_offline, created_at, last_seen_at, last_ip
        FROM users WHERE ${where}
        ORDER BY last_seen_at DESC
        LIMIT 200
      `);
      const res = await stmt.bind(...params).all();
      return jsonResp({ ok: true, users: (res && res.results) || [] });
    }

    if (method === 'POST' && path === '/api/admin/users/ban') {
      const body = await request.json().catch(() => ({}));
      if (!body.userId) return jsonResp({ error: 'userId required' }, 400);
      const reason = String(body.reason || 'Banned by admin').slice(0, 200);
      await env.DB.prepare(
        'UPDATE users SET is_banned = 1, ban_reason = ?, banned_at = ?, captcha_required = 0 WHERE id = ?'
      ).bind(reason, Date.now(), body.userId).run();
      await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(body.userId).run();
      await logSecurityEvent(env, body.userId, 'admin_ban', reason, ip);
      return jsonResp({ ok: true });
    }

    if (method === 'POST' && path === '/api/admin/users/unban') {
      const body = await request.json().catch(() => ({}));
      if (!body.userId) return jsonResp({ error: 'userId required' }, 400);
      await env.DB.prepare(
        'UPDATE users SET is_banned = 0, ban_reason = NULL, banned_at = NULL, strikes = 0, captcha_required = 0, captcha_reason = NULL WHERE id = ?'
      ).bind(body.userId).run();
      await env.DB.prepare('DELETE FROM rate_events WHERE user_id = ?').bind(body.userId).run();
      await logSecurityEvent(env, body.userId, 'admin_unban', 'Unbanned by admin', ip);
      return jsonResp({ ok: true });
    }

    if (method === 'POST' && path === '/api/admin/users/offline') {
      const body = await request.json().catch(() => ({}));
      if (!body.userId) return jsonResp({ error: 'userId required' }, 400);
      const allow = body.allow ? 1 : 0;
      await env.DB.prepare('UPDATE users SET can_download_offline = ? WHERE id = ?').bind(allow, body.userId).run();
      return jsonResp({ ok: true, can_download_offline: Boolean(allow) });
    }

    if (method === 'POST' && path === '/api/admin/users/reverify') {
      const body = await request.json().catch(() => ({}));
      if (!body.userId) return jsonResp({ error: 'userId required' }, 400);
      const user = await env.DB.prepare('SELECT id, email FROM users WHERE id = ?').bind(body.userId).first();
      if (!user || !user.email) return jsonResp({ error: 'User has no email address.' }, 400);
      if (!env.BREVO_API_KEY || !env.BREVO_SENDER_EMAIL) {
        return jsonResp({ error: 'Brevo is not configured yet. Add BREVO_API_KEY & BREVO_SENDER_EMAIL in Cloudflare.' }, 503);
      }
      const code = String(Math.floor(100000 + Math.random() * 900000));
      const codeHash = await sha256Hex(code + ':' + user.email + ':' + (env.SESSION_SECRET || 'quizzy'));
      const now = Date.now();
      await env.DB.prepare(
        'INSERT INTO email_otps (id, email, code_hash, purpose, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).bind('otp_' + randomHex(8), user.email, codeHash, 'reverify', now, now + 24 * 60 * 60 * 1000).run();
      await env.DB.prepare('UPDATE users SET needs_reverify = 1 WHERE id = ?').bind(user.id).run();

      const sent = await sendBrevoEmail(
        env,
        user.email,
        'Quizzy — Please Re-verify Your Email',
        `<div style="font-family:sans-serif;padding:16px"><h2>Email Re-verification Required</h2><p>Please re-verify your Quizzy account using this code:</p><div style="font-size:28px;font-weight:800;letter-spacing:6px;margin:16px 0">${code}</div><p>Enter this code on the Quizzy login page under <b>Email OTP</b>.</p></div>`
      );
      if (!sent.ok) return jsonResp({ error: sent.error || 'Failed to send email' }, 502);
      await logSecurityEvent(env, user.id, 'reverify_sent', `Sent re-verification code to ${user.email}`, ip);
      return jsonResp({ ok: true });
    }
  }

  return jsonResp({ error: 'API route not found' }, 404);
}
