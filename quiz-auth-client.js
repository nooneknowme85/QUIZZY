/* ============================================================
   Quizzy Client Auth, Turnstile Captcha & Reference Sync Helper
   - Enforces login before browsing (redirects to auth.html)
   - Automatically opens Cloudflare Turnstile modal on HTTP 429 captcha_required
   - Provides window.QuizzyAuth.fetchQuestionsBatch(file, chapter, topic, offset, limit)
   - Provides reference-based multi-device sync (bookmarks, history, notes, prefs)
   ============================================================ */
(function () {
    const PUBLIC_PAGES = ['/auth.html', '/auth', '/admin.html', '/admin', '/privacy.html', '/about.html', '/contact.html'];
    let _currentUser = null;
    let _turnstileLoaded = false;

    function isLocalDev() {
        return location.hostname === 'localhost' || location.hostname === '127.0.0.1' || location.protocol === 'file:';
    }

    function isPublicPath() {
        const p = location.pathname.replace(/\/+$/, '') || '/';
        return PUBLIC_PAGES.some(pub => p === pub || p.startsWith(pub + '/'));
    }

    function redirectToLogin() {
        const next = encodeURIComponent(location.pathname + location.search + location.hash);
        location.href = `/auth.html?next=${next}`;
    }

    function loadTurnstileScript() {
        if (_turnstileLoaded || window.turnstile) return Promise.resolve();
        _turnstileLoaded = true;
        return new Promise((resolve) => {
            const s = document.createElement('script');
            s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
            s.async = true;
            s.defer = true;
            s.onload = () => resolve();
            s.onerror = () => resolve();
            document.head.appendChild(s);
        });
    }

    async function showTurnstileChallenge(siteKey, reason) {
        await loadTurnstileScript();
        return new Promise((resolve, reject) => {
            let overlay = document.getElementById('qzTurnstileOverlay');
            if (!overlay) {
                overlay = document.createElement('div');
                overlay.id = 'qzTurnstileOverlay';
                overlay.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,0.75);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:1rem;';
                document.body.appendChild(overlay);
            }
            overlay.innerHTML = `
                <div style="background:var(--bg-elevated,#1e293b);border:1px solid var(--border,#334155);border-radius:14px;padding:1.5rem;max-width:380px;width:100%;text-align:center;color:var(--text-primary,#f8fafc);">
                    <h3 style="margin:0 0 0.45rem;">🛡️ Quick Human Check</h3>
                    <p style="font-size:0.84rem;color:var(--text-muted,#94a3b8);margin:0 0 1rem;">${String(reason || 'Unusually fast activity detected. Please confirm you are human to continue.')}</p>
                    <div id="qzTurnstileWidget" style="display:flex;justify-content:center;min-height:66px;"></div>
                    <div id="qzTurnstileErr" style="color:#ef4444;font-size:0.8rem;margin-top:0.6rem;"></div>
                </div>
            `;
            overlay.style.display = 'flex';

            const renderWidget = () => {
                if (!window.turnstile) {
                    document.getElementById('qzTurnstileErr').textContent = 'Could not load captcha. Please refresh the page.';
                    return;
                }
                window.turnstile.render('#qzTurnstileWidget', {
                    sitekey: siteKey,
                    callback: async (token) => {
                        try {
                            const r = await fetch('/api/verify-captcha', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                credentials: 'include',
                                body: JSON.stringify({ token }),
                            });
                            const d = await r.json();
                            if (!r.ok) throw new Error(d.error || 'Verification failed.');
                            overlay.style.display = 'none';
                            overlay.innerHTML = '';
                            resolve(true);
                        } catch (err) {
                            document.getElementById('qzTurnstileErr').textContent = err.message;
                            reject(err);
                        }
                    },
                });
            };
            renderWidget();
        });
    }

    async function apiFetch(url, opts = {}) {
        const resp = await fetch(url, { credentials: 'include', ...opts });
        if (resp.status === 401 && !isLocalDev() && !isPublicPath()) {
            redirectToLogin();
            throw new Error('auth_required');
        }
        if (resp.status === 429) {
            const data = await resp.clone().json().catch(() => null);
            if (data && data.error === 'captcha_required' && data.siteKey) {
                await showTurnstileChallenge(data.siteKey, data.reason);
                return fetch(url, { credentials: 'include', ...opts });
            }
        }
        if (resp.status === 403) {
            const data = await resp.clone().json().catch(() => null);
            if (data && data.error === 'banned') {
                alert(`Account banned: ${data.message || 'Contact admin'}`);
                redirectToLogin();
                throw new Error('banned');
            }
        }
        return resp;
    }

    async function ensureAuthenticated() {
        if (isLocalDev() || isPublicPath()) return null;
        try {
            const resp = await fetch('/api/auth/me', { credentials: 'include' });
            const data = await resp.json();
            if (!data.authenticated || !data.user || data.user.is_banned || data.user.needs_setup) {
                redirectToLogin();
                return null;
            }
            _currentUser = data.user;
            return _currentUser;
        } catch {
            return null;
        }
    }

    async function fetchQuestionsBatch(file, chapter, topic, offset = 0, limit = 2) {
        const qs = new URLSearchParams({
            file: String(file || ''),
            chapter: String(chapter || ''),
            topic: String(topic || ''),
            offset: String(offset),
            limit: String(Math.min(2, limit)),
        });
        const resp = await apiFetch(`/api/questions?${qs.toString()}`);
        if (!resp.ok) {
            const err = await resp.json().catch(() => ({}));
            throw new Error(err.message || err.error || `HTTP ${resp.status}`);
        }
        return resp.json();
    }

    async function pushSync(payload) {
        if (isLocalDev() || !_currentUser) return false;
        const resp = await apiFetch('/api/sync', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload || {}),
        });
        return resp.ok;
    }

    async function pullSync() {
        if (isLocalDev() || !_currentUser) return null;
        const resp = await apiFetch('/api/sync');
        if (!resp.ok) return null;
        return resp.json();
    }

    async function logout() {
        await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
        location.href = '/auth.html';
    }

    window.QuizzyAuth = {
        get user() { return _currentUser; },
        ensureAuthenticated,
        apiFetch,
        fetchQuestionsBatch,
        pushSync,
        pullSync,
        logout,
        showTurnstileChallenge,
    };

    if (!isLocalDev() && !isPublicPath()) {
        ensureAuthenticated();
    }
})();
