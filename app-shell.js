/* ============================================================
   Quizzy — shared app shell
   Theme + hamburger menu logic used by EVERY page.
   Load this in <head> (before <body>) so the theme is applied
   before first paint and there is no light/dark flash.
   ============================================================ */

var QUIZZY_THEME_KEY = 'studycafe-theme';
var QUIZZY_LAST_ROUTE_KEY = 'quizzy-last-route';
var QUIZZY_SESSION_ALIVE_KEY = 'quizzy_session_alive';

var QUIZZY_RESTORABLE_ROUTES = {
    '': true,
    'question-cafe/': true,
    'test-cafe/': true,
    'notes-cafe/': true,
    'downloads/': true,
    'bookmarks/': true,
    'test-bookmarks/': true
};

function isQuizzyPwaMode() {
    try {
        if (window.matchMedia && (
            window.matchMedia('(display-mode: standalone)').matches ||
            window.matchMedia('(display-mode: fullscreen)').matches ||
            window.matchMedia('(display-mode: minimal-ui)').matches ||
            window.matchMedia('(display-mode: window-controls-overlay)').matches
        )) {
            return true;
        }
        if (typeof navigator !== 'undefined' && navigator.standalone === true) {
            return true;
        }
        if (typeof document !== 'undefined' && document.referrer &&
            document.referrer.indexOf('android-app://') === 0) {
            return true;
        }
    } catch (e) {}
    return false;
}
window.isQuizzyPwaMode = isQuizzyPwaMode;

function _getQuizzyBaseRootUrl() {
    try {
        var base = (typeof document !== 'undefined' && document.baseURI) ? document.baseURI : window.location.href;
        return new URL('./', base);
    } catch (e) {
        return null;
    }
}

function _normalizeQuizzyRouteFromUrl(urlStr) {
    try {
        var rootUrl = _getQuizzyBaseRootUrl();
        if (!rootUrl) return null;
        var target = new URL(urlStr || window.location.href, rootUrl.href);
        if (target.origin !== rootUrl.origin) return null;
        var rootPath = rootUrl.pathname || '/';
        if (!rootPath.endsWith('/')) rootPath += '/';
        var p = target.pathname || '/';
        if (p.indexOf(rootPath) !== 0) return null;
        var rel = p.slice(rootPath.length);
        rel = rel.replace(/^index\.html$/i, '')
                 .replace(/\/index\.html$/i, '/')
                 .replace(/\.html$/i, '/');
        if (rel === 'index/') rel = '';
        if (rel && !rel.endsWith('/')) rel += '/';
        return rel;
    } catch (e) {
        return null;
    }
}

function saveQuizzyLastRoute() {
    try {
        var route = _normalizeQuizzyRouteFromUrl(window.location.href);
        if (route === null || !QUIZZY_RESTORABLE_ROUTES[route]) return;
        localStorage.setItem(QUIZZY_LAST_ROUTE_KEY, JSON.stringify({
            route: route,
            ts: Date.now()
        }));
    } catch (e) {}
}

function markLeavingActiveSession(targetHref) {
    try {
        var curRoute = _normalizeQuizzyRouteFromUrl(window.location.href);
        var nextRoute = targetHref ? _normalizeQuizzyRouteFromUrl(targetHref) : null;
        if (nextRoute === null) return;

        // If leaving Question Cafe for another page OR clicking Question Cafe explicitly
        // from the menu/home CTA, clear active exercise auto-resume so it won't hijack later.
        if (curRoute === 'question-cafe/' && nextRoute !== 'question-cafe/') {
            localStorage.removeItem('quizzy-active-exercise');
        }
        if (nextRoute === 'question-cafe/' && (!curRoute || curRoute !== 'question-cafe/' || (targetHref && targetHref.indexOf('#') === -1))) {
            localStorage.removeItem('quizzy-active-exercise');
            localStorage.removeItem('quizzy-qc-last-dir');
        }

        // If leaving Test Cafe runner (or navigating to Test Cafe root explicitly),
        // park the unfinished test in the Resume banner instead of force-resuming it.
        if (nextRoute !== 'test-cafe/' || curRoute !== 'test-cafe/' || (targetHref && targetHref.indexOf('#') === -1)) {
            var rawTest = localStorage.getItem('quizzy-test-inprogress');
            if (rawTest) {
                var parsed = JSON.parse(rawTest);
                if (parsed && parsed.autoResume !== false) {
                    parsed.autoResume = false;
                    localStorage.setItem('quizzy-test-inprogress', JSON.stringify(parsed));
                }
            }
            if (nextRoute === 'test-cafe/' && curRoute !== 'test-cafe/') {
                localStorage.removeItem('quizzy-tc-last-dir');
            }
        }
    } catch (e) {}
}
window.markLeavingActiveSession = markLeavingActiveSession;

/* ---- 0. Keep root homepage URL clean (/ instead of /index.html) ---- */
(function stripRootIndexHtml() {
    try {
        if (window.location && window.location.pathname === '/index.html') {
            var cleanUrl = '/' + window.location.search + window.location.hash;
            window.history.replaceState(window.history.state, '', cleanUrl);
        }
    } catch (e) { /* ignore */ }
})();

/* ---- 0.5 Cold PWA launch: open where the user actually left off ---- */
(function restoreLastRouteOnColdLaunch() {
    var isColdLaunch = false;
    try {
        isColdLaunch = !sessionStorage.getItem(QUIZZY_SESSION_ALIVE_KEY);
        sessionStorage.setItem(QUIZZY_SESSION_ALIVE_KEY, '1');
    } catch (e) {}

    if (!isColdLaunch) return;
    try {
        if (window.self !== window.top) return;
    } catch (e) { return; }
    if (!isQuizzyPwaMode()) return;

    // Respect explicit deep links (share links, offline launches, history hashes, browse=1, etc.)
    if (window.location.hash && window.location.hash !== '#') return;
    if (window.location.search && window.location.search !== '?pwa=1') return;

    var curRoute = _normalizeQuizzyRouteFromUrl(window.location.href);
    // Only redirect when PWA starts at an entry point (root `/` or legacy `start_url` `question-cafe/`).
    if (curRoute !== '' && curRoute !== 'question-cafe/') return;

    try {
        var raw = localStorage.getItem(QUIZZY_LAST_ROUTE_KEY);
        if (!raw) return;
        var saved = JSON.parse(raw);
        if (!saved || typeof saved.route !== 'string' || !QUIZZY_RESTORABLE_ROUTES[saved.route]) return;
        if (saved.ts && (Date.now() - saved.ts) > 30 * 86400000) return;
        if (saved.route === curRoute) return;

        var rootUrl = _getQuizzyBaseRootUrl();
        if (!rootUrl) return;
        var destUrl = new URL(saved.route || './', rootUrl.href).href;
        window.location.replace(destUrl);
    } catch (e) {}
})();

/* ---- 1. Apply saved theme immediately (runs during head parse) ---- */
(function applySavedThemeNow() {
    var saved = null;
    try { saved = localStorage.getItem(QUIZZY_THEME_KEY); } catch (e) { /* private mode */ }
    if (saved !== 'light' && saved !== 'dark') {
        saved = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    document.documentElement.setAttribute('data-theme', saved);
})();

function getTheme() {
    return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
}

function updateToggleIcon(theme) {
    var icon = document.getElementById('themeIcon');
    var text = document.getElementById('themeText');
    var sw = document.getElementById('themeSwitch');
    if (icon) icon.textContent = theme === 'dark' ? '🌙' : '☀️';
    if (text) text.textContent = theme === 'dark' ? 'Dark Mode' : 'Light Mode';
    if (sw) sw.classList.toggle('on', theme === 'light');
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#1e2028' : '#f2f1ee');
}

function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    try { localStorage.setItem(QUIZZY_THEME_KEY, theme); } catch (e) { /* ignore */ }
    updateToggleIcon(theme);
}

function toggleTheme() {
    applyTheme(getTheme() === 'dark' ? 'light' : 'dark');
}

/* ---- 2. Slide-out menu ---- */
function setMenuOpen(open) {
    var toggle = document.getElementById('menuToggle');
    var menu = document.getElementById('mobileMenu');
    var overlay = document.getElementById('overlay');
    if (!menu) return;
    if (toggle) toggle.classList.toggle('active', open);
    menu.classList.toggle('active', open);
    if (overlay) overlay.classList.toggle('active', open);
    if (toggle) toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
}

function toggleMenu() {
    var menu = document.getElementById('mobileMenu');
    setMenuOpen(!(menu && menu.classList.contains('active')));
}

function closeMenu() { setMenuOpen(false); }

function syncNavHeight() {
    var nb = document.querySelector('.navbar');
    if (nb) {
        var h = nb.getBoundingClientRect().height;
        if (h > 0) {
            document.documentElement.style.setProperty('--nav-h', Math.round(h) + 'px');
        }
    }
}
window.addEventListener('resize', syncNavHeight);

/* ---- 3. Wire up once the DOM exists ---- */
document.addEventListener('DOMContentLoaded', function () {
    syncNavHeight();
    updateToggleIcon(getTheme());

    // Highlight the link for the page we are on (handles both clean URLs and .html).
    function normRoutePath(p) {
        return (p || '/').replace(/\/index\.html$/i, '/').replace(/\.html$/i, '/').replace(/\/+$/, '') || '/';
    }
    var herePath = normRoutePath(location.pathname);
    document.querySelectorAll('.mobile-menu a[href]').forEach(function (a) {
        try {
            var rawHref = a.getAttribute('href') || '';
            if (!rawHref || rawHref.charAt(0) === '#' || rawHref.indexOf('javascript:') === 0) return;
            var targetPath = normRoutePath(new URL(a.href, location.href).pathname);
            if (targetPath === herePath) a.classList.add('current');
        } catch (e) {}
    });

    // Admin-only links stay hidden until the manifest editor has been unlocked.
    if (!isAdminUnlocked()) {
        document.querySelectorAll('[data-admin-only]').forEach(function (el) { el.remove(); });
    }

    // Auto-inject Search Question into hamburger menu if not present
    var menu = document.getElementById('mobileMenu');
    if (menu && !document.getElementById('menuSearchQuestion')) {
        var firstSection = menu.querySelector('.menu-section');
        var searchLink = document.createElement('a');
        searchLink.id = 'menuSearchQuestion';
        searchLink.href = '#';
        searchLink.innerHTML = '<span class="mi-ico">🔍</span> Search Question';
        searchLink.onclick = function (e) {
            e.preventDefault();
            openQuestionSearch();
            return false;
        };
        if (firstSection && firstSection.nextSibling) {
            menu.insertBefore(searchLink, firstSection.nextSibling);
        } else {
            menu.appendChild(searchLink);
        }
    }

    // Auto-inject Offline Downloads into hamburger menu under Saved section if not present
    var alreadyHasOfflineDl = menu && (
        document.getElementById('menuOfflineDownloads') ||
        menu.querySelector('a[href="downloads/"]') ||
        menu.querySelector('a[href="downloads.html"]') ||
        Array.prototype.slice.call(menu.querySelectorAll('a')).some(function (a) {
            return a.textContent.indexOf('Offline Downloads') !== -1;
        })
    );
    if (menu && !alreadyHasOfflineDl) {
        var sections = menu.querySelectorAll('.menu-section');
        var savedSec = null;
        for (var i = 0; i < sections.length; i++) {
            if (sections[i].textContent.trim() === 'Saved') { savedSec = sections[i]; break; }
        }
        if (savedSec) {
            var dlLink = document.createElement('a');
            dlLink.id = 'menuOfflineDownloads';
            dlLink.href = 'downloads/';
            dlLink.innerHTML = '<span class="mi-ico">📥</span> Offline Downloads';
            savedSec.parentNode.insertBefore(dlLink, savedSec.nextSibling);
        }
    }

    // Auto-inject Full View (fullscreen) button directly left of menu-close (✕)
    // Only shown in regular browser tabs; hidden in installed PWA standalone mode.
    var menuHead = menu ? menu.querySelector('.menu-head') : null;
    var menuCloseBtn = menuHead ? menuHead.querySelector('.menu-close') : null;
    var existingFsBtn = document.getElementById('menuFullscreenBtn');
    if (isQuizzyPwaMode() && !_fvInFrame) {
        if (existingFsBtn) existingFsBtn.remove();
    } else if (menuHead && menuCloseBtn && !existingFsBtn) {
        var fsBtn = document.createElement('button');
        fsBtn.type = 'button';
        fsBtn.id = 'menuFullscreenBtn';
        fsBtn.className = 'menu-fullscreen-btn';
        fsBtn.setAttribute('aria-label', 'Toggle Full View');
        fsBtn.title = 'Full View';
        fsBtn.textContent = '⛶';
        fsBtn.onclick = function (ev) {
            ev.stopPropagation();
            toggleQuizzyFullscreen();
        };
        menuHead.insertBefore(fsBtn, menuCloseBtn);
        updateFullscreenMenuBtn();
    }

    // Auto-inject "Update to Latest" button into hamburger menu on every page
    if (menu && !document.getElementById('menuUpdateLatest')) {
        var updLink = document.createElement('a');
        updLink.id = 'menuUpdateLatest';
        updLink.href = '#';
        updLink.innerHTML = '<span class="mi-ico">🔄</span> Update to Latest';
        updLink.onclick = function (e) {
            e.preventDefault();
            forceQuizzyUpdateLatest(updLink);
            return false;
        };
        var menuSections = menu.querySelectorAll('.menu-section');
        var appearanceSec = null;
        for (var j = 0; j < menuSections.length; j++) {
            if (menuSections[j].textContent.trim() === 'Appearance') { appearanceSec = menuSections[j]; break; }
        }
        var menuFoot = menu.querySelector('.menu-foot');
        if (appearanceSec && appearanceSec.parentNode) {
            appearanceSec.parentNode.insertBefore(updLink, appearanceSec);
        } else if (menuFoot && menuFoot.parentNode) {
            menuFoot.parentNode.insertBefore(updLink, menuFoot);
        } else {
            menu.appendChild(updLink);
        }
    }

    initPersistentFullView();
    saveQuizzyLastRoute();
    runQuizzyDataMigrations();
    initQuizzyServiceWorkerUpdates();
    handleUrlImportOnLoad();
    scheduleVaultBackgroundSync();
    scheduleQuizzyVisitPing();
});

window.addEventListener('pageshow', saveQuizzyLastRoute);
window.addEventListener('pagehide', saveQuizzyLastRoute);
document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') saveQuizzyLastRoute();
});

var _fvInFrame = (function () {
    try { return window.self !== window.top && Boolean(window.top && window.top.document); }
    catch (e) { return false; }
})();

function isQuizzyFullscreen() {
    try {
        var doc = _fvInFrame ? window.top.document : document;
        return Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
    } catch (e) {
        return false;
    }
}

function _requestNativeFullscreen() {
    var targetDoc = _fvInFrame ? window.top.document : document;
    var el = targetDoc.documentElement;
    if (el.requestFullscreen) {
        try {
            return Promise.resolve(el.requestFullscreen({ navigationUI: 'hide' })).catch(function () {
                try { return Promise.resolve(el.requestFullscreen()); } catch (err) {}
            });
        } catch (e) {
            try { return Promise.resolve(el.requestFullscreen()); } catch (err) {}
        }
    } else if (el.webkitRequestFullscreen) {
        try { el.webkitRequestFullscreen(); } catch (e) {}
    }
    return Promise.resolve();
}

function _exitNativeFullscreen() {
    var targetDoc = _fvInFrame ? window.top.document : document;
    var exitFn = targetDoc.exitFullscreen || targetDoc.webkitExitFullscreen;
    if (exitFn) {
        try { Promise.resolve(exitFn.call(targetDoc)).catch(function () {}); } catch (e) {}
    }
}

function updateFullscreenMenuBtn() {
    var fsBtn = document.getElementById('menuFullscreenBtn');
    var active = isQuizzyFullscreen();
    if (fsBtn) {
        fsBtn.classList.toggle('active', active);
        fsBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
        fsBtn.title = active ? 'Exit Full View' : 'Full View';
    }
}

function openInFullscreenShell(url) {
    if (!url || _fvInFrame) return false;
    if (!isQuizzyFullscreen()) return false;
    try {
        var target = new URL(url, window.location.href);
        if (target.origin !== window.location.origin) return false;
        markLeavingActiveSession(target.href);
        closeMenu();
        var frame = document.getElementById('quizzyFvFrame');
        if (!frame) {
            frame = document.createElement('iframe');
            frame.id = 'quizzyFvFrame';
            frame.className = 'quizzy-fv-frame';
            frame.setAttribute('allowfullscreen', '');
            document.documentElement.style.overflow = 'hidden';
            document.body.appendChild(frame);
        }
        frame.src = target.href;
        return true;
    } catch (e) {
        return false;
    }
}

function quizzyNavigate(url) {
    if (!url) return;
    markLeavingActiveSession(url);
    if (openInFullscreenShell(url)) return;
    window.location.href = url;
}
window.quizzyNavigate = quizzyNavigate;

function toggleQuizzyFullscreen() {
    closeMenu();
    if (_fvInFrame) {
        try {
            if (window.top && typeof window.top.exitQuizzyFullViewFromChild === 'function') {
                window.top.exitQuizzyFullViewFromChild(window.location.href);
                return;
            }
        } catch (e) {}
    }
    if (isQuizzyFullscreen()) {
        _exitNativeFullscreen();
        return;
    }
    _requestNativeFullscreen().then(function () {
        updateFullscreenMenuBtn();
    });
    updateFullscreenMenuBtn();
}

window.exitQuizzyFullViewFromChild = function (childUrl) {
    window._fvPendingExitUrl = childUrl || '';
    _exitNativeFullscreen();
};

function initPersistentFullView() {
    document.addEventListener('click', function (e) {
        var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
        if (!a) return;
        var href = a.getAttribute('href') || '';
        if (!href || href.charAt(0) === '#' || href.indexOf('javascript:') === 0 || a.hasAttribute('download') || a.target === '_blank') {
            return;
        }
        markLeavingActiveSession(a.href);
        if (!_fvInFrame && isQuizzyFullscreen() && openInFullscreenShell(a.href)) {
            e.preventDefault();
        }
    }, true);

    if (_fvInFrame) {
        updateFullscreenMenuBtn();
    }
}

function handleFullscreenChange() {
    updateFullscreenMenuBtn();
    if (_fvInFrame) return;
    if (!isQuizzyFullscreen()) {
        var frame = document.getElementById('quizzyFvFrame');
        if (frame) {
            var destUrl = window._fvPendingExitUrl || '';
            window._fvPendingExitUrl = '';
            if (!destUrl) {
                try { destUrl = frame.contentWindow.location.href; } catch (e) {}
            }
            frame.remove();
            document.documentElement.style.overflow = '';
            if (destUrl && destUrl !== window.location.href) {
                window.location.replace(destUrl);
            }
        } else {
            document.documentElement.style.overflow = '';
        }
    }
}

document.addEventListener('fullscreenchange', handleFullscreenChange);
document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
if (_fvInFrame) {
    try {
        window.top.document.addEventListener('fullscreenchange', updateFullscreenMenuBtn);
        window.top.document.addEventListener('webkitfullscreenchange', updateFullscreenMenuBtn);
    } catch (e) {}
}

document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { closeCurrentOverlay(); }
});

/* ---- Universal Modal / Overlay Detector & Closer for Mobile Back Navigation ---- */
function hasOpenOverlay() {
    var dlPanel = document.getElementById('offlineDownloadsPanel');
    if (dlPanel && dlPanel.classList.contains('active')) return 'offlineDownloads';

    var shareModal = document.getElementById('quizzyLinkModalOverlay');
    if (shareModal && shareModal.classList.contains('active')) return 'quizzyLinkModal';

    var qSearch = document.getElementById('questionSearchModal');
    if (qSearch && qSearch.classList.contains('active')) return 'questionSearch';

    var vidModal = document.getElementById('videoPlayerModal');
    if (vidModal && vidModal.classList.contains('active')) return 'videoModal';

    var menu = document.getElementById('mobileMenu');
    if (menu && menu.classList.contains('active')) return 'menu';

    var data = document.getElementById('dataPanel');
    if (data && data.classList.contains('active')) return 'dataPanel';

    var syl = document.getElementById('syllabusPanel');
    if (syl && syl.classList.contains('active')) return 'syllabus';

    var gridPanel = document.getElementById('gridPanel');
    if (gridPanel && gridPanel.classList.contains('active')) return 'quizGrid';

    var solModal = document.getElementById('solutionModal');
    if (solModal && (solModal.classList.contains('active') || solModal.style.display === 'flex' || solModal.style.display === 'block')) return 'quizSolution';

    var customModal = document.getElementById('customTestModal');
    if (customModal && customModal.classList.contains('active')) return 'customTestModal';

    var tcSide = document.getElementById('trSide');
    if (tcSide && tcSide.classList.contains('open')) return 'tcGrid';

    var tcModal = document.getElementById('tcModal');
    if (tcModal && tcModal.classList.contains('active')) return 'tcSubmitModal';

    var tbPanel = document.getElementById('tbPanel');
    if (tbPanel && tbPanel.classList.contains('active')) return 'tcBookmarkPanel';

    var notesToc = document.getElementById('notesTocDrawer');
    if (notesToc && notesToc.classList.contains('open')) return 'notesToc';

    return null;
}

function closeCurrentOverlay() {
    var overlay = hasOpenOverlay();
    if (!overlay) return false;
    switch (overlay) {
        case 'offlineDownloads': closeOfflineDownloadsModal(); break;
        case 'quizzyLinkModal': closeQuizzyLinkModal(); break;
        case 'questionSearch': closeQuestionSearch(); break;
        case 'videoModal': if (typeof closeVideoModal === 'function') closeVideoModal(); break;
        case 'menu': closeMenu(); break;
        case 'dataPanel': closeDataPanel(); break;
        case 'syllabus': closeSyllabusModal(); break;
        case 'quizGrid': if (typeof closeGrid === 'function') closeGrid(); break;
        case 'quizSolution': if (typeof closeSolutionModal === 'function') closeSolutionModal(); break;
        case 'customTestModal': if (typeof closeCustomTestModal === 'function') closeCustomTestModal(); break;
        case 'tcGrid': if (typeof closeMobileGrid === 'function') closeMobileGrid(); break;
        case 'tcSubmitModal': if (typeof closeSubmitModal === 'function') closeSubmitModal(); break;
        case 'tcBookmarkPanel': if (typeof closeTestBookmarkPanel === 'function') closeTestBookmarkPanel(); break;
        case 'notesToc': if (typeof toggleNotesTocDrawer === 'function') toggleNotesTocDrawer(false); break;
    }
    return true;
}

/* Follow the OS only while the user has not made an explicit choice. */
if (window.matchMedia) {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function (e) {
        var stored = null;
        try { stored = localStorage.getItem(QUIZZY_THEME_KEY); } catch (err) { /* ignore */ }
        if (stored !== 'light' && stored !== 'dark') {
            document.documentElement.setAttribute('data-theme', e.matches ? 'dark' : 'light');
            updateToggleIcon(getTheme());
        }
    });
}

/* ---- 4. Admin gate (manifest editor) ----
   This is a soft lock: it keeps the tool off the public menus and behind a
   passcode. It is NOT real security — anyone can read this file. The editor
   only builds JSON in the browser, so nothing on the server is exposed. */
var QUIZZY_ADMIN_KEY = 'quizzy-admin';
/* Change this to your own passcode before deploying. */
var QUIZZY_ADMIN_PASSCODE = 'quizzy-admin-2026';

function isAdminUnlocked() {
    try { return localStorage.getItem(QUIZZY_ADMIN_KEY) === QUIZZY_ADMIN_PASSCODE; }
    catch (e) { return false; }
}

function unlockAdmin(code) {
    if (code !== QUIZZY_ADMIN_PASSCODE) return false;
    try { localStorage.setItem(QUIZZY_ADMIN_KEY, QUIZZY_ADMIN_PASSCODE); } catch (e) { /* ignore */ }
    return true;
}

function lockAdmin() {
    try { localStorage.removeItem(QUIZZY_ADMIN_KEY); } catch (e) { /* ignore */ }
}

/* ============================================================
   5. Backup & Restore
   Exports the user's own data — bookmarks, study history, theme —
   as a single JSON file they can carry to another device. Question
   content and downloaded images are NOT included: those live in
   IndexedDB and can be re-downloaded, and copying them would bloat
   the file with material that is not the user's.
   ============================================================ */
var QUIZZY_BACKUP_TYPE = 'quizzy-backup';
var QUIZZY_BACKUP_VERSION = 1;

/* localStorage keys that make up "the user's data". */
var QUIZZY_DATA_KEYS = {
    bookmarks: 'studycafe-bookmarks',
    testBookmarks: 'quizzy-test-bookmarks',
    ncertBookmarks: 'quizzy-ncert-bookmarks',
    ncertHighlights: 'quizzy-ncert-highlights',
    testAttempts: 'quizzy-test-attempts',
    testInProgress: 'quizzy-test-inprogress',
    exerciseAttempts: 'quizzy-exercise-attempts',
    exerciseSessions: 'quizzy-exercise-sessions',
    history: 'quizzy-history',
    customHistory: 'quizzy-custom-history',
    studioFolders: 'quizzy-studio-folders',
    studioQuizzes: 'quizzy-studio-quizzes',
    theme: QUIZZY_THEME_KEY
};

function readJSON(key, fallback) {
    try {
        var raw = localStorage.getItem(key);
        return raw === null ? fallback : JSON.parse(raw);
    } catch (e) {
        return fallback;
    }
}

function buildBackup() {
    return {
        app: 'quizzy',
        type: QUIZZY_BACKUP_TYPE,
        version: QUIZZY_BACKUP_VERSION,
        exportedAt: new Date().toISOString(),
        data: {
            bookmarks: (typeof window !== 'undefined' && window._quizzyVaultBookmarksCache)
                ? window._quizzyVaultBookmarksCache
                : readJSON(QUIZZY_DATA_KEYS.bookmarks, {}),
            testBookmarks: (typeof window !== 'undefined' && window._quizzyVaultTestBookmarksCache)
                ? window._quizzyVaultTestBookmarksCache
                : readJSON(QUIZZY_DATA_KEYS.testBookmarks, {}),
            ncertBookmarks: readJSON(QUIZZY_DATA_KEYS.ncertBookmarks, {}),
            ncertHighlights: readJSON(QUIZZY_DATA_KEYS.ncertHighlights, {}),
            testAttempts: readJSON(QUIZZY_DATA_KEYS.testAttempts, []),
            testInProgress: readJSON(QUIZZY_DATA_KEYS.testInProgress, null),
            exerciseAttempts: readJSON(QUIZZY_DATA_KEYS.exerciseAttempts, []),
            exerciseSessions: readJSON(QUIZZY_DATA_KEYS.exerciseSessions, {}),
            history: readJSON(QUIZZY_DATA_KEYS.history, []),
            customHistory: readJSON(QUIZZY_DATA_KEYS.customHistory, []),
            studioFolders: readJSON(QUIZZY_DATA_KEYS.studioFolders, []),
            studioQuizzes: readJSON(QUIZZY_DATA_KEYS.studioQuizzes, []),
            theme: (function () {
                try { return localStorage.getItem(QUIZZY_DATA_KEYS.theme); } catch (e) { return null; }
            })()
        }
    };
}

/* Normalizes any bookmark store shape into section -> subsection -> [entries].
   Handles legacy flat arrays { "Section": [ ... ] }, single-object entries,
   and standard { "Section": { "Sub": [ ... ] } } or { "Section": { "__direct__": [ ... ] } }. */
function isBookmarkTreeShape(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
    if (raw.__tree__ === 1) return true;
    var keys = Object.keys(raw);
    if (keys.length === 0) return false;
    var hasTreeKeys = (raw.folders && typeof raw.folders === 'object' && !Array.isArray(raw.folders)) || Array.isArray(raw.bookmarks);
    return Boolean(hasTreeKeys && keys.every(function (k) {
        return k === '__tree__' || k === 'folders' || k === 'bookmarks';
    }));
}

function normalizeLegacyBookmarkStore(raw) {
    var out = {};
    if (!raw || typeof raw !== 'object' || isBookmarkTreeShape(raw)) return out;
    Object.keys(raw).forEach(function (sec) {
        if (sec === '__tree__') return;
        var val = raw[sec];
        if (!val) return;
        if (!out[sec]) out[sec] = {};
        if (Array.isArray(val)) {
            out[sec]['__direct__'] = val.filter(Boolean);
        } else if (typeof val === 'object') {
            Object.keys(val).forEach(function (sub) {
                var subVal = val[sub];
                if (Array.isArray(subVal)) {
                    out[sec][sub] = subVal.filter(Boolean);
                } else if (subVal && typeof subVal === 'object') {
                    out[sec][sub] = [subVal];
                }
            });
        }
    });
    return out;
}

function normalizeBookmarkTree(raw) {
    var root = { __tree__: 1, folders: {}, bookmarks: [] };
    if (!raw || typeof raw !== 'object') return root;
    function normNode(n) {
        var out = { folders: {}, bookmarks: [] };
        if (!n || typeof n !== 'object') return out;
        if (Array.isArray(n.bookmarks)) out.bookmarks = n.bookmarks.filter(Boolean);
        if (n.folders && typeof n.folders === 'object') {
            Object.keys(n.folders).forEach(function (k) {
                if (k) out.folders[k] = normNode(n.folders[k]);
            });
        }
        return out;
    }
    if (isBookmarkTreeShape(raw)) {
        var norm = normNode(raw);
        root.folders = norm.folders;
        root.bookmarks = norm.bookmarks;
        return root;
    }
    var legacy = normalizeLegacyBookmarkStore(raw);
    Object.keys(legacy).forEach(function (sec) {
        var secNode = { folders: {}, bookmarks: [] };
        Object.keys(legacy[sec] || {}).forEach(function (sub) {
            var list = Array.isArray(legacy[sec][sub]) ? legacy[sec][sub] : [];
            if (sub === '__direct__') {
                secNode.bookmarks = secNode.bookmarks.concat(list);
            } else {
                secNode.folders[sub] = { folders: {}, bookmarks: list };
            }
        });
        root.folders[sec] = secNode;
    });
    return root;
}

function tallyBookmarkTree(node, tally) {
    if (!node || typeof node !== 'object') return tally;
    if (Array.isArray(node.bookmarks)) tally.marks += node.bookmarks.length;
    if (node.folders && typeof node.folders === 'object') {
        Object.keys(node.folders).forEach(function (k) {
            tally.folders++;
            tallyBookmarkTree(node.folders[k], tally);
        });
    }
    return tally;
}

/* Both bookmark stores share tallying; question bookmarks use recursive tree, test bookmarks use 2-level. */
function tallyBookmarkStore(store, tally) {
    if (store && store.__tree__ === 1) {
        return tallyBookmarkTree(store, tally);
    }
    var norm = normalizeLegacyBookmarkStore(store);
    Object.keys(norm).forEach(function (section) {
        Object.keys(norm[section] || {}).forEach(function (sub) {
            tally.folders++;
            if (Array.isArray(norm[section][sub])) tally.marks += norm[section][sub].length;
        });
    });
    return tally;
}

function countBackup(backup) {
    var d = (backup && backup.data) || {};
    var q = tallyBookmarkStore(d.bookmarks, { marks: 0, folders: 0 });
    var t = tallyBookmarkStore(d.testBookmarks, { marks: 0, folders: 0 });
    var nb = d.ncertBookmarks || {};
    var ncertLines = 0;
    Object.keys(nb).forEach(function (k) {
        if (Array.isArray(nb[k])) ncertLines += nb[k].length;
    });
    var attempts = Array.isArray(d.testAttempts) ? d.testAttempts : [];
    var papers = {};
    attempts.forEach(function (a) { if (a && a.testKey) papers[a.testKey] = true; });

    return {
        bookmarks: q.marks + t.marks + ncertLines,
        questionBookmarks: q.marks,
        testBookmarks: t.marks,
        ncertBookmarks: ncertLines,
        folders: q.folders + t.folders,
        attempts: attempts.length,
        papers: Object.keys(papers).length,
        history: Array.isArray(d.history) ? d.history.length : 0
    };
}

function exportQuizzyData() {
    var finishExport = function (backup) {
        var blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
        var url = URL.createObjectURL(blob);
        var stamp = new Date().toISOString().slice(0, 10);
        var a = document.createElement('a');
        a.href = url;
        a.download = 'quizzy-backup-' + stamp + '.json';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(url); }, 1000);

        var c = countBackup(backup);
        setDataStatus('ok', 'Exported ' + c.bookmarks + ' bookmark(s), ' + c.attempts +
            ' test attempt(s) and ' + c.history + ' session(s).');
    };
    if (typeof buildFullBackupAsync === 'function') {
        buildFullBackupAsync().then(finishExport).catch(function () {
            finishExport(buildBackup());
        });
    } else {
        finishExport(buildBackup());
    }
}

function mergeBookmarkTreeNodes(targetNode, incomingNode) {
    if (!targetNode.folders) targetNode.folders = {};
    if (!Array.isArray(targetNode.bookmarks)) targetNode.bookmarks = [];
    var seen = {};
    targetNode.bookmarks.forEach(function (b) {
        var k = typeof b === 'string' ? b : (b && b.key);
        if (k) seen[k] = true;
    });
    (incomingNode.bookmarks || []).forEach(function (b) {
        var k = typeof b === 'string' ? b : (b && b.key);
        if (!k || !seen[k]) {
            targetNode.bookmarks.push(b);
            if (k) seen[k] = true;
        }
    });
    Object.keys(incomingNode.folders || {}).forEach(function (fname) {
        if (!targetNode.folders[fname]) targetNode.folders[fname] = { folders: {}, bookmarks: [] };
        mergeBookmarkTreeNodes(targetNode.folders[fname], incomingNode.folders[fname]);
    });
}

/* Writes one bookmark store back to localStorage, keeping local entries
   (unless mode is 'replace') and skipping incoming ones already held. */
function mergeBookmarkStore(storageKey, incoming, mode) {
    if (storageKey === QUIZZY_DATA_KEYS.bookmarks || storageKey === QUIZZY_DATA_KEYS.testBookmarks || (incoming && incoming.__tree__ === 1)) {
        var targetTree = mode === 'replace'
            ? { __tree__: 1, folders: {}, bookmarks: [] }
            : normalizeBookmarkTree(readJSON(storageKey, {}));
        var incomingTree = normalizeBookmarkTree(incoming || {});
        mergeBookmarkTreeNodes(targetTree, incomingTree);
        localStorage.setItem(storageKey, JSON.stringify(targetTree));
        return targetTree;
    }

    var target = mode === 'replace' ? {} : normalizeLegacyBookmarkStore(readJSON(storageKey, {}));
    var normIncoming = normalizeLegacyBookmarkStore(incoming || {});

    Object.keys(normIncoming).forEach(function (section) {
        if (!target[section]) target[section] = {};
        Object.keys(normIncoming[section] || {}).forEach(function (sub) {
            if (!Array.isArray(target[section][sub])) target[section][sub] = [];
            var seen = {};
            target[section][sub].forEach(function (b) {
                var k = typeof b === 'string' ? b : (b && b.key);
                if (k) seen[k] = true;
            });
            (normIncoming[section][sub] || []).forEach(function (b) {
                var k = typeof b === 'string' ? b : (b && b.key);
                if (!k || !seen[k]) {
                    target[section][sub].push(b);
                    if (k) seen[k] = true;
                }
            });
        });
    });

    localStorage.setItem(storageKey, JSON.stringify(target));
    return target;
}

/* Merge keeps what is already on this device and adds anything new.
   Replace wipes local data first. */
function applyBackup(backup, mode) {
    var d = backup.data || {};

    // --- both bookmark stores: section -> subsection -> [entries], de-duped by key
    var target = mergeBookmarkStore(QUIZZY_DATA_KEYS.bookmarks, d.bookmarks, mode);
    mergeBookmarkStore(QUIZZY_DATA_KEYS.testBookmarks, d.testBookmarks, mode);

    // --- NCERT Cloze saved lines: chapterId -> [sentenceIds]
    var ncertTarget = mode === 'replace' ? {} : readJSON(QUIZZY_DATA_KEYS.ncertBookmarks, {});
    if (!ncertTarget || typeof ncertTarget !== 'object') ncertTarget = {};
    var incomingNcert = d.ncertBookmarks || {};
    Object.keys(incomingNcert).forEach(function (cid) {
        if (!Array.isArray(ncertTarget[cid])) ncertTarget[cid] = [];
        var seenNcert = {};
        ncertTarget[cid].forEach(function (id) { seenNcert[id] = true; });
        (incomingNcert[cid] || []).forEach(function (sid) {
            if (!seenNcert[sid]) {
                ncertTarget[cid].push(sid);
                seenNcert[sid] = true;
            }
        });
    });
    localStorage.setItem(QUIZZY_DATA_KEYS.ncertBookmarks, JSON.stringify(ncertTarget));

    // --- NCERT Cloze word highlights: chapterId -> { sentenceId: [widx...] }
    var ncertHlTarget = mode === 'replace' ? {} : readJSON(QUIZZY_DATA_KEYS.ncertHighlights, {});
    if (!ncertHlTarget || typeof ncertHlTarget !== 'object') ncertHlTarget = {};
    var incomingNcertHl = d.ncertHighlights || {};
    Object.keys(incomingNcertHl).forEach(function (cid) {
        if (!ncertHlTarget[cid] || typeof ncertHlTarget[cid] !== 'object') ncertHlTarget[cid] = {};
        Object.assign(ncertHlTarget[cid], incomingNcertHl[cid]);
    });
    localStorage.setItem(QUIZZY_DATA_KEYS.ncertHighlights, JSON.stringify(ncertHlTarget));

    // --- test attempts: de-duped by attempt id, newest first
    var attempts = mode === 'replace' ? [] : readJSON(QUIZZY_DATA_KEYS.testAttempts, []);
    if (!Array.isArray(attempts)) attempts = [];
    var seenAttempts = {};
    attempts.forEach(function (a) { if (a && a.id) seenAttempts[a.id] = true; });
    (Array.isArray(d.testAttempts) ? d.testAttempts : []).forEach(function (a) {
        if (a && a.id && !seenAttempts[a.id]) {
            attempts.push(a);
            seenAttempts[a.id] = true;
        }
    });
    attempts.sort(function (a, b) { return (b.endedAt || 0) - (a.endedAt || 0); });
    localStorage.setItem(QUIZZY_DATA_KEYS.testAttempts, JSON.stringify(attempts.slice(0, 400)));

    /* An unfinished test only restores when this device has none of its own —
       overwriting a live attempt with a stale one would lose real work. */
    if (d.testInProgress && (mode === 'replace' || !localStorage.getItem(QUIZZY_DATA_KEYS.testInProgress))) {
        localStorage.setItem(QUIZZY_DATA_KEYS.testInProgress, JSON.stringify(d.testInProgress));
    }

    // --- exercise attempts: de-duped by attempt id, newest first
    var exAttempts = mode === 'replace' ? [] : readJSON(QUIZZY_DATA_KEYS.exerciseAttempts, []);
    if (!Array.isArray(exAttempts)) exAttempts = [];
    var seenExAttempts = {};
    exAttempts.forEach(function (a) { if (a && a.id) seenExAttempts[a.id] = true; });
    (Array.isArray(d.exerciseAttempts) ? d.exerciseAttempts : []).forEach(function (a) {
        if (a && a.id && !seenExAttempts[a.id]) {
            exAttempts.push(a);
            seenExAttempts[a.id] = true;
        }
    });
    exAttempts.sort(function (a, b) { return (b.endedAt || 0) - (a.endedAt || 0); });
    localStorage.setItem(QUIZZY_DATA_KEYS.exerciseAttempts, JSON.stringify(exAttempts.slice(0, 500)));

    // --- exercise sessions: in-progress sessions
    var exSessions = mode === 'replace' ? {} : readJSON(QUIZZY_DATA_KEYS.exerciseSessions, {});
    if (!exSessions || typeof exSessions !== 'object') exSessions = {};
    var incExSessions = d.exerciseSessions || {};
    Object.keys(incExSessions).forEach(function (k) {
        if (!exSessions[k] || (incExSessions[k].updatedAt || 0) > (exSessions[k].updatedAt || 0)) {
            exSessions[k] = incExSessions[k];
        }
    });
    localStorage.setItem(QUIZZY_DATA_KEYS.exerciseSessions, JSON.stringify(exSessions));

    // --- history: newest wins per session id, most recent first
    var hist = mode === 'replace' ? [] : readJSON(QUIZZY_DATA_KEYS.history, []);
    if (!Array.isArray(hist)) hist = [];
    (Array.isArray(d.history) ? d.history : []).forEach(function (entry) {
        if (!entry || !entry.id) return;
        var at = -1;
        for (var i = 0; i < hist.length; i++) {
            if (hist[i] && hist[i].id === entry.id) { at = i; break; }
        }
        if (at === -1) hist.push(entry);
        else if ((entry.updatedAt || 0) > (hist[at].updatedAt || 0)) hist[at] = entry;
    });
    hist.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
    localStorage.setItem(QUIZZY_DATA_KEYS.history, JSON.stringify(hist.slice(0, 40)));

    // --- custom test history: newest wins per session id ---
    var cHist = mode === 'replace' ? [] : readJSON(QUIZZY_DATA_KEYS.customHistory, []);
    if (!Array.isArray(cHist)) cHist = [];
    (Array.isArray(d.customHistory) ? d.customHistory : []).forEach(function (entry) {
        if (!entry || !entry.id) return;
        var at = -1;
        for (var i = 0; i < cHist.length; i++) {
            if (cHist[i] && cHist[i].id === entry.id) { at = i; break; }
        }
        if (at === -1) cHist.push(entry);
        else if ((entry.updatedAt || 0) > (cHist[at].updatedAt || 0)) cHist[at] = entry;
    });
    cHist.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
    localStorage.setItem(QUIZZY_DATA_KEYS.customHistory, JSON.stringify(cHist.slice(0, 40)));

    if (d.theme === 'light' || d.theme === 'dark') applyTheme(d.theme);

    return { bookmarks: target, history: hist };
}

function importQuizzyFile(file, mode) {
    var reader = new FileReader();
    reader.onload = function () {
        var backup;
        try {
            backup = JSON.parse(reader.result);
        } catch (e) {
            setDataStatus('err', 'That file is not valid JSON.');
            return;
        }

        // Support direct bookmark JSON files (exported from Bookmarks or Test Bookmarks)
        var isStructuredBackup = backup && typeof backup === 'object' &&
            (backup.type === QUIZZY_BACKUP_TYPE || backup.type === 'quizzy-folder-share');
        if (backup && typeof backup === 'object' && !isStructuredBackup) {
            var fileName = (file && file.name) ? file.name.toLowerCase() : '';
            var isTreeBm = isBookmarkTreeShape(backup);
            var isTestBm = fileName.indexOf('test-bookmark') !== -1 || backup.store === 'testBookmarks';
            var isQuestBm = isTreeBm || fileName.indexOf('bookmark') !== -1 || fileName.indexOf('studycafe') !== -1;
            var normDirect = isTreeBm ? normalizeBookmarkTree(backup) : normalizeLegacyBookmarkStore(backup);
            var directSecs = isTreeBm ? Object.keys(normDirect.folders || {}) : Object.keys(normDirect);
            if (directSecs.length > 0 || isTestBm || isQuestBm) {
                var wrapped = {
                    app: 'quizzy',
                    type: QUIZZY_BACKUP_TYPE,
                    version: QUIZZY_BACKUP_VERSION,
                    data: isTestBm ? { testBookmarks: normDirect } : { bookmarks: normDirect }
                };
                mergeBackupIntoVaultAndStorage(wrapped, mode).then(function () {
                    var tCount = tallyBookmarkStore(normDirect, { marks: 0, folders: 0 });
                    setDataStatus('ok', (mode === 'replace' ? 'Restored ' : 'Merged in ') +
                        tCount.marks + ' bookmark(s) from ' + (file.name || 'file') + '. Reloading…');
                    setTimeout(function () { location.reload(); }, 1200);
                }).catch(function (bmErr) {
                    setDataStatus('err', 'Could not import bookmarks: ' + (bmErr && bmErr.message ? bmErr.message : 'Storage error'));
                });
                return;
            }
        }

        if (!isStructuredBackup) {
            setDataStatus('err', 'That is not a Quizzy backup file.');
            return;
        }
        if (mode === 'replace' &&
            !confirm('Replace all bookmarks and history on this device with the backup? This cannot be undone.')) {
            return;
        }
        mergeBackupIntoVaultAndStorage(backup, mode).then(function (res) {
            var c = countBackup(backup);
            var extra = (res && res.storageQuotaTrimmed) ? ' (Large backup kept safely in IndexedDB.)' : '';
            setDataStatus('ok', (mode === 'replace' ? 'Restored ' : 'Merged in ') +
                c.bookmarks + ' bookmark(s), ' + c.attempts + ' test attempt(s) and ' +
                c.history + ' session(s).' + extra + ' Reloading…');
            setTimeout(function () { location.reload(); }, 1200);
        }).catch(function (e) {
            setDataStatus('err', 'Import failed: ' + (e && e.message ? e.message : 'Error'));
        });
    };
    reader.onerror = function () { setDataStatus('err', 'Could not read that file.'); };
    reader.readAsText(file);
}

function setDataStatus(kind, msg) {
    var el = document.getElementById('dataStatus');
    if (!el) return;
    el.className = 'data-status ' + (kind || '');
    el.textContent = msg || '';
}

// ---- panel ----
function openDataPanel() {
    closeMenu();
    buildDataPanel();
    var p = document.getElementById('dataPanel');
    var o = document.getElementById('dataOverlay');
    if (p) p.classList.add('active');
    if (o) o.classList.add('active');
}

function closeDataPanel() {
    var p = document.getElementById('dataPanel');
    var o = document.getElementById('dataOverlay');
    if (p) p.classList.remove('active');
    if (o) o.classList.remove('active');
}

/* Injected once, so every page gets the panel without repeating markup. */
function buildDataPanel() {
    if (document.getElementById('dataPanel')) {
        var c = countBackup(buildBackup());
        var s = document.getElementById('dataSummary');
        if (s) {
            var ncertText = c.ncertBookmarks > 0 ? (' · <strong>' + c.ncertBookmarks + '</strong> NCERT saved line' + (c.ncertBookmarks === 1 ? '' : 's')) : '';
            s.innerHTML = '<strong>' + c.questionBookmarks + '</strong> question bookmark' + (c.questionBookmarks === 1 ? '' : 's') +
                ' · <strong>' + c.testBookmarks + '</strong> test bookmark' + (c.testBookmarks === 1 ? '' : 's') + ncertText +
                ' in <strong>' + c.folders + '</strong> folder' + (c.folders === 1 ? '' : 's') +
                '<br><strong>' + c.attempts + '</strong> test attempt' + (c.attempts === 1 ? '' : 's') +
                ' across <strong>' + c.papers + '</strong> test' + (c.papers === 1 ? '' : 's') +
                ' · <strong>' + c.history + '</strong> study session' + (c.history === 1 ? '' : 's');
        }
        setDataStatus('', '');
        return;
    }

    var overlay = document.createElement('div');
    overlay.className = 'data-overlay';
    overlay.id = 'dataOverlay';
    overlay.onclick = closeDataPanel;

    var panel = document.createElement('div');
    panel.className = 'data-panel';
    panel.id = 'dataPanel';
    panel.innerHTML =
        '<div class="data-panel-header">' +
            '<h3>💾 Backup &amp; Restore</h3>' +
            '<button class="menu-close" onclick="closeDataPanel()" aria-label="Close">✕</button>' +
        '</div>' +
        '<div class="data-panel-body">' +
            '<div class="data-summary" id="dataSummary"></div>' +
            '<div class="data-block">' +
                '<h4>⬆️ Export &amp; Share</h4>' +
                '<p>Save your bookmarks, test attempts, study history and theme to one JSON file, or create a 1-hour share link to sync with another device.</p>' +
                '<div class="data-btn-stack">' +
                    '<button class="btn btn-primary" onclick="exportQuizzyData()">Download my data</button>' +
                    '<button class="btn btn-ghost" onclick="shareQuizzyDataLink()">🔗 Share Backup Link (1 hr)</button>' +
                '</div>' +
            '</div>' +
            '<div class="data-block">' +
                '<h4>⬇️ Import</h4>' +
                '<p>Restore from a Quizzy backup file or paste a share link. <strong>Merge</strong> keeps what is already here and adds anything new. <strong>Replace</strong> wipes this device first.</p>' +
                '<input type="file" id="dataImportInput" accept="application/json,.json" style="display:none">' +
                '<div class="data-import-actions">' +
                    '<button class="btn btn-primary" onclick="pickImport(\'merge\')">Merge File</button>' +
                    '<button class="btn btn-ghost" onclick="pickImport(\'replace\')">Replace</button>' +
                '</div>' +
                '<div class="data-paste-row">' +
                    '<input type="text" id="dataShareLinkInput" placeholder="Paste share link (?import=...) or code" onkeydown="if(event.key===\'Enter\') importQuizzyFromLinkInput()">' +
                    '<button class="btn btn-primary" onclick="importQuizzyFromLinkInput()">Import Link</button>' +
                '</div>' +
            '</div>' +
            '<div class="data-status" id="dataStatus"></div>' +
        '</div>';

    document.body.appendChild(overlay);
    document.body.appendChild(panel);

    var input = document.getElementById('dataImportInput');
    input.addEventListener('change', function () {
        if (this.files && this.files[0]) importQuizzyFile(this.files[0], this._mode || 'merge');
        this.value = '';
    });

    buildDataPanel(); // fill in the summary now that the nodes exist
}

function pickImport(mode) {
    var input = document.getElementById('dataImportInput');
    if (!input) return;
    input._mode = mode;
    input.click();
}

/* ---- 5. Universal Syllabus Modal & Handler ---- */
function openSyllabus(syllabusData, contextTitle) {
    if (!syllabusData) return;
    if (typeof syllabusData === 'string') {
        var str = syllabusData.trim();
        if (str.startsWith('http://') || str.startsWith('https://') || str.endsWith('.pdf')) {
            syllabusData = { enabled: true, type: 'pdf', content: str, title: contextTitle || 'Syllabus' };
        } else {
            syllabusData = { enabled: true, type: 'text', content: str, title: contextTitle || 'Syllabus' };
        }
    }

    if (syllabusData.enabled === false) return;

    var type = syllabusData.type || 'text';
    var content = (syllabusData.content || '').trim();
    var title = syllabusData.title || contextTitle || 'Syllabus';

    if (!content) {
        alert('No syllabus details available.');
        return;
    }

    if (type === 'pdf') {
        try {
            var url = new URL(content, window.location.href);
            window.open(url.href, '_blank', 'noopener,noreferrer');
        } catch (e) {
            if (content.startsWith('http://') || content.startsWith('https://') || content.startsWith('/') || content.startsWith('data/')) {
                window.open(content, '_blank', 'noopener,noreferrer');
            } else {
                alert('Invalid syllabus link URL: ' + content);
            }
        }
        return;
    }

    // Text type - display in modal
    buildSyllabusModal();
    var modalTitle = document.getElementById('syllabusModalTitle');
    var modalBody = document.getElementById('syllabusModalBody');
    var overlay = document.getElementById('syllabusOverlay');
    var panel = document.getElementById('syllabusPanel');

    if (modalTitle) modalTitle.textContent = title;
    if (modalBody) modalBody.textContent = content;

    if (overlay) overlay.classList.add('active');
    if (panel) panel.classList.add('active');
}

function closeSyllabusModal() {
    var overlay = document.getElementById('syllabusOverlay');
    var panel = document.getElementById('syllabusPanel');
    if (overlay) overlay.classList.remove('active');
    if (panel) panel.classList.remove('active');
}

function copySyllabusText() {
    var modalBody = document.getElementById('syllabusModalBody');
    if (!modalBody) return;
    var text = modalBody.textContent || '';
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function() {
            var btn = document.getElementById('syllabusCopyBtn');
            if (btn) {
                var orig = btn.textContent;
                btn.textContent = '✓ Copied!';
                setTimeout(function() { btn.textContent = orig; }, 2000);
            }
        }).catch(function() {
            alert('Copied to clipboard');
        });
    } else {
        alert('Syllabus copied');
    }
}

function buildSyllabusModal() {
    if (document.getElementById('syllabusPanel')) return;

    var overlay = document.createElement('div');
    overlay.className = 'syllabus-overlay';
    overlay.id = 'syllabusOverlay';
    overlay.onclick = function(e) {
        if (e.target === overlay) closeSyllabusModal();
    };

    var panel = document.createElement('div');
    panel.className = 'syllabus-panel';
    panel.id = 'syllabusPanel';
    panel.innerHTML =
        '<div class="syllabus-header">' +
            '<h3>📖 <span id="syllabusModalTitle">Syllabus</span></h3>' +
            '<button class="menu-close" onclick="closeSyllabusModal()" aria-label="Close">✕</button>' +
        '</div>' +
        '<div class="syllabus-body" id="syllabusModalBody"></div>' +
        '<div class="syllabus-footer">' +
            '<button class="btn btn-ghost btn-sm" id="syllabusCopyBtn" onclick="copySyllabusText()">📋 Copy Text</button>' +
            '<button class="btn btn-primary btn-sm" onclick="closeSyllabusModal()">Close</button>' +
        '</div>';

    overlay.appendChild(panel);
    document.body.appendChild(overlay);
}

/* ============================================================
   Question Search with Match Percentage
   ============================================================ */

function stripHtml(html) {
    if (!html) return '';
    return String(html)
        .replace(/<[^>]*>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/gi, "'")
        .replace(/\\text\{([^}]*)\}/g, '$1')
        .replace(/\\[a-zA-Z]+/g, ' ')
        .replace(/[\$\{\}\(\)\[\]\\]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function cleanTextForMatching(str) {
    if (!str) return '';
    return String(str)
        .replace(/<[^>]*>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&[a-z0-9#]+;/gi, ' ')
        .replace(/\\text\{([^}]*)\}/g, '$1')
        .replace(/\\[a-zA-Z]+/g, ' ')
        .replace(/[^a-zA-Z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .toLowerCase()
        .trim();
}

function getActiveQuestionsForSearch() {
    // 1. Question Cafe (quiz-core.js questions)
    if (typeof questions !== 'undefined' && Array.isArray(questions) && questions.length > 0) {
        var title = (typeof currentChapter !== 'undefined' && currentChapter && currentChapter.name) ||
                    (typeof currentFileName !== 'undefined' && currentFileName ? currentFileName.replace('.json', '').replace(/[-_]/g, ' ') : null) ||
                    'Active Topic';
        return {
            source: 'question-cafe',
            title: title,
            list: questions
        };
    }
    // 2. Test Cafe (test-ui.js TS.flat)
    if (typeof TS !== 'undefined' && TS && Array.isArray(TS.flat) && TS.flat.length > 0) {
        return {
            source: 'test-cafe',
            title: TS.title || 'Active Test',
            list: TS.flat
        };
    }
    return null;
}

// ==================== QUESTION SEARCH SCOPE & STATE ====================
var _qsScopeMode = 'active'; // 'active' or 'custom'
var _qsManifest = null;
var _qsSubjectGroups = null;
var _qsSelectedSubject = null;
var _qsChapterScope = 'all'; // 'all' or 'select'
var _qsSelectedChapterNames = new Set();
var _qsLoadedPool = null;
var _qsFileCache = {};
var _qsCurrentResults = [];
var _qsIsLoading = false;

function buildQSSubjectGroups(manifest) {
    var groups = [];
    if (!manifest || !manifest.subsections) return groups;

    manifest.subsections.forEach(function(topSec) {
        var topName = topSec.displayName || topSec.name || '';
        var group = { groupName: topName, subjects: [] };

        function findSubjects(node, breadcrumbs) {
            var nodeName = node.displayName || node.name || '';
            var currentBrumbs = breadcrumbs.concat([nodeName]);

            if (node.subsections && node.subsections.length > 0) {
                var isSubject = /(Physics|Chemistry|Botany|Zoology|Math|Biology)/i.test(nodeName) &&
                                node.subsections.every(function(s) {
                                    return (s.files && s.files.length > 0) || (s.subsections && s.subsections.length > 0);
                                });
                if (isSubject) {
                    var chapters = node.subsections.map(function(s) {
                        var chName = s.displayName || s.name || '';
                        var files = (s.files || []).map(function(f) {
                            var p = typeof f === 'object' ? (f.path || f.file) : f;
                            var dName = typeof f === 'object' ? (f.displayName || f.name) : null;
                            return { path: p, displayName: dName, chapterName: chName };
                        }).filter(function(f) { return Boolean(f.path); });
                        return { name: chName, files: files };
                    }).filter(function(c) { return c.files.length > 0; });

                    if (chapters.length > 0) {
                        group.subjects.push({
                            id: currentBrumbs.join(' > '),
                            name: nodeName,
                            category: breadcrumbs.slice(-1)[0] || topName,
                            label: (breadcrumbs.slice(-1)[0] ? breadcrumbs.slice(-1)[0] + ' · ' : '') + nodeName,
                            chapters: chapters
                        });
                        return;
                    }
                }
            }

            if (node.files && node.files.length > 0 && /(Physics|Chemistry|Botany|Zoology|Math|Biology)/i.test(nodeName)) {
                var directChapters = node.files.map(function(f) {
                    var fName = typeof f === 'object' ? (f.displayName || f.name || f.path) : f;
                    var fPath = typeof f === 'object' ? (f.path || f.file) : f;
                    return {
                        name: fName,
                        files: [{ path: fPath, displayName: fName, chapterName: fName }]
                    };
                }).filter(function(c) { return c.files.length > 0 && c.files[0].path; });

                if (directChapters.length > 0) {
                    group.subjects.push({
                        id: currentBrumbs.join(' > '),
                        name: nodeName,
                        category: breadcrumbs.slice(-1)[0] || topName,
                        label: (breadcrumbs.slice(-1)[0] ? breadcrumbs.slice(-1)[0] + ' · ' : '') + nodeName,
                        chapters: directChapters
                    });
                    return;
                }
            }

            if (node.subsections) {
                node.subsections.forEach(function(s) {
                    findSubjects(s, currentBrumbs);
                });
            }
        }

        findSubjects(topSec, []);
        if (group.subjects.length > 0) {
            groups.push(group);
        }
    });

    return groups;
}

function ensureQuestionSearchModal() {
    var modal = document.getElementById('questionSearchModal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'questionSearchModal';
        modal.className = 'qsearch-modal-overlay';
        modal.innerHTML =
            '<div class="qsearch-modal-dialog">' +
                '<div class="qsearch-header">' +
                    '<div class="qsearch-input-wrap">' +
                        '<span class="qsearch-icon">🔍</span>' +
                        '<input type="text" id="qSearchInput" class="qsearch-input" placeholder="Search questions (e.g. keywords, formula, phrase)..." autocomplete="off" spellcheck="false">' +
                        '<button type="button" class="qsearch-clear-btn" id="qSearchClearBtn" onclick="clearQSearch()" title="Clear">✕</button>' +
                    '</div>' +
                    '<button class="qsearch-close-btn" onclick="closeQuestionSearch()">Close</button>' +
                '</div>' +
                '<div class="qsearch-scope-bar">' +
                    '<div class="qsearch-scope-tabs">' +
                        '<button type="button" class="qsearch-tab active" id="qsTabActive" onclick="setQSearchScopeMode(\'active\')">🎯 Active Quiz</button>' +
                        '<button type="button" class="qsearch-tab" id="qsTabCustom" onclick="setQSearchScopeMode(\'custom\')">📚 Subject & Chapters ▾</button>' +
                    '</div>' +
                    '<div class="qsearch-scope-status" id="qsScopeStatus"></div>' +
                '</div>' +
                '<div class="qsearch-custom-panel" id="qsCustomPanel" style="display:none;">' +
                    '<div class="qs-panel-row">' +
                        '<label class="qs-label" for="qsSubjectSelect">Subject:</label>' +
                        '<select id="qsSubjectSelect" class="qs-select" onchange="onQSSubjectChange()"></select>' +
                    '</div>' +
                    '<div class="qs-panel-row qs-mode-row">' +
                        '<div class="qs-radio-group">' +
                            '<label class="qs-radio-label">' +
                                '<input type="radio" name="qsChapterScope" id="qsScopeAll" value="all" checked onchange="onQSChapterScopeToggle(\'all\')">' +
                                '<span>Entire Subject (All Chapters)</span>' +
                            '</label>' +
                            '<label class="qs-radio-label">' +
                                '<input type="radio" name="qsChapterScope" id="qsScopeSelect" value="select" onchange="onQSChapterScopeToggle(\'select\')">' +
                                '<span>Select Specific Chapters (2+)</span>' +
                            '</label>' +
                        '</div>' +
                        '<div class="qs-chapters-action-bar" id="qsChaptersActionBar" style="display:none;">' +
                            '<button type="button" class="qs-mini-btn" onclick="selectAllQSChapters(true)">Select All</button>' +
                            '<button type="button" class="qs-mini-btn" onclick="selectAllQSChapters(false)">Clear</button>' +
                            '<span class="qs-selected-badge" id="qsSelectedCountBadge">0 selected</span>' +
                        '</div>' +
                    '</div>' +
                    '<div class="qs-chapters-checklist-wrap" id="qsChaptersChecklistWrap" style="display:none;">' +
                        '<input type="text" id="qsChapterFilterInput" class="qs-chapter-filter" placeholder="Filter chapters..." oninput="filterQSChapters(this.value)">' +
                        '<div class="qs-chapters-checklist" id="qsChaptersChecklist"></div>' +
                    '</div>' +
                '</div>' +
                '<div class="qsearch-context-bar" id="qSearchContextBar"></div>' +
                '<div class="qsearch-results-list" id="qSearchResultsList"></div>' +
            '</div>';
        modal.addEventListener('click', function(e) {
            if (e.target === modal) closeQuestionSearch();
        });
        document.body.appendChild(modal);

        var input = modal.querySelector('#qSearchInput');
        if (input) {
            var debounceTimer = null;
            input.addEventListener('input', function() {
                clearTimeout(debounceTimer);
                debounceTimer = setTimeout(function() {
                    performQuestionSearch(input.value);
                }, 120);
            });
        }
    }
    return modal;
}

function openQuestionSearch() {
    closeMenu();
    var modal = ensureQuestionSearchModal();
    modal.classList.add('active');
    document.body.classList.add('qsearch-open');

    var activeData = getActiveQuestionsForSearch();
    if (activeData && activeData.list && activeData.list.length > 0) {
        setQSearchScopeMode('active');
    } else {
        setQSearchScopeMode('custom');
    }

    var input = document.getElementById('qSearchInput');
    if (input) {
        setTimeout(function() {
            input.focus();
            if (input.value.trim()) performQuestionSearch(input.value);
        }, 80);
    }
}

function closeQuestionSearch() {
    var modal = document.getElementById('questionSearchModal');
    if (modal) modal.classList.remove('active');
    document.body.classList.remove('qsearch-open');
}

function clearQSearch() {
    var input = document.getElementById('qSearchInput');
    if (input) {
        input.value = '';
        input.focus();
    }
    var resList = document.getElementById('qSearchResultsList');
    if (resList) {
        resList.innerHTML = '<div class="qsearch-prompt-state">Type any keyword or sentence from a question above.</div>';
    }
}

function setQSearchScopeMode(mode) {
    _qsScopeMode = mode;
    var tabActive = document.getElementById('qsTabActive');
    var tabCustom = document.getElementById('qsTabCustom');
    var customPanel = document.getElementById('qsCustomPanel');
    var ctxBar = document.getElementById('qSearchContextBar');
    var input = document.getElementById('qSearchInput');

    if (tabActive) tabActive.classList.toggle('active', mode === 'active');
    if (tabCustom) tabCustom.classList.toggle('active', mode === 'custom');

    if (mode === 'active') {
        if (customPanel) customPanel.style.display = 'none';
        var activeData = getActiveQuestionsForSearch();
        if (activeData && activeData.list && activeData.list.length > 0) {
            if (ctxBar) {
                var safeTitle = typeof escapeHtml === 'function' ? escapeHtml(activeData.title) : activeData.title;
                ctxBar.innerHTML = '<span class="qsearch-pill">🎯 <strong>' + safeTitle + '</strong> (' + activeData.list.length + ' Questions)</span>';
            }
            if (input && input.value.trim()) performQuestionSearch(input.value);
        } else {
            // No active quiz open - switch to custom scope automatically
            setQSearchScopeMode('custom');
            return;
        }
    } else {
        if (customPanel) customPanel.style.display = 'flex';
        initQSSubjects();
    }
}

function initQSSubjects() {
    if (_qsSubjectGroups && _qsSubjectGroups.length > 0) {
        populateQSSubjectSelect();
        return;
    }

    var ctxBar = document.getElementById('qSearchContextBar');
    if (ctxBar) ctxBar.innerHTML = '<span class="qsearch-pill">⏳ Loading subjects & chapters...</span>';

    var manifestPromise = (typeof manifestRoot !== 'undefined' && manifestRoot)
        ? Promise.resolve(manifestRoot)
        : fetch('data/manifest.json').then(function(r) { return r.json(); });

    manifestPromise.then(function(manifest) {
        _qsManifest = manifest;
        _qsSubjectGroups = buildQSSubjectGroups(manifest);
        populateQSSubjectSelect();
    }).catch(function(err) {
        console.error('Failed to load manifest for question search:', err);
        if (ctxBar) ctxBar.innerHTML = '<span class="qsearch-pill empty">⚠️ Failed to load subjects manifest</span>';
    });
}

function populateQSSubjectSelect() {
    var select = document.getElementById('qsSubjectSelect');
    if (!select || !_qsSubjectGroups) return;

    var html = '';
    var savedId = null;
    try {
        savedId = localStorage.getItem('quizzy_last_search_subject');
    } catch (e) {}
    var foundSaved = false;

    _qsSubjectGroups.forEach(function(g) {
        html += '<optgroup label="' + (typeof escapeHtml === 'function' ? escapeHtml(g.groupName) : g.groupName) + '">';
        g.subjects.forEach(function(s) {
            if (savedId && s.id === savedId) {
                foundSaved = true;
            }
            var optLabel = (typeof escapeHtml === 'function' ? escapeHtml(s.label) : s.label) + ' (' + s.chapters.length + ' chapters)';
            html += '<option value="' + encodeURIComponent(s.id) + '">' + optLabel + '</option>';
        });
        html += '</optgroup>';
    });

    select.innerHTML = html;

    if (foundSaved && savedId) {
        select.value = encodeURIComponent(savedId);
    } else if (select.options.length > 0) {
        select.selectedIndex = 0;
    }

    onQSSubjectChange();
}

function findSubjectById(id) {
    if (!_qsSubjectGroups) return null;
    for (var i = 0; i < _qsSubjectGroups.length; i++) {
        var g = _qsSubjectGroups[i];
        for (var j = 0; j < g.subjects.length; j++) {
            if (g.subjects[j].id === id) return g.subjects[j];
        }
    }
    return null;
}

function onQSSubjectChange() {
    var select = document.getElementById('qsSubjectSelect');
    if (!select) return;

    var subjectId = decodeURIComponent(select.value);
    try {
        localStorage.setItem('quizzy_last_search_subject', subjectId);
    } catch (e) {}
    _qsSelectedSubject = findSubjectById(subjectId);
    _qsLoadedPool = null;

    renderQSChaptersChecklist();
    updateQSScopeStatus();

    var input = document.getElementById('qSearchInput');
    if (input && input.value.trim().length >= 2) {
        performQuestionSearch(input.value);
    }
}

function onQSChapterScopeToggle(mode) {
    _qsChapterScope = mode;
    var chListWrap = document.getElementById('qsChaptersChecklistWrap');
    var actBar = document.getElementById('qsChaptersActionBar');

    if (mode === 'select') {
        if (chListWrap) chListWrap.style.display = 'flex';
        if (actBar) actBar.style.display = 'flex';
        // Auto-select first 2 chapters if none selected yet
        if (_qsSelectedChapterNames.size === 0 && _qsSelectedSubject && _qsSelectedSubject.chapters.length > 0) {
            _qsSelectedChapterNames.add(_qsSelectedSubject.chapters[0].name);
            if (_qsSelectedSubject.chapters.length > 1) {
                _qsSelectedChapterNames.add(_qsSelectedSubject.chapters[1].name);
            }
            syncQSCheckboxes();
        }
    } else {
        if (chListWrap) chListWrap.style.display = 'none';
        if (actBar) actBar.style.display = 'none';
    }

    _qsLoadedPool = null;
    updateQSScopeStatus();

    var input = document.getElementById('qSearchInput');
    if (input && input.value.trim().length >= 2) {
        performQuestionSearch(input.value);
    }
}

function renderQSChaptersChecklist() {
    var container = document.getElementById('qsChaptersChecklist');
    if (!container || !_qsSelectedSubject) return;

    _qsSelectedChapterNames.clear();
    // Default to first 2 chapters when in select mode
    if (_qsChapterScope === 'select' && _qsSelectedSubject.chapters.length > 0) {
        _qsSelectedChapterNames.add(_qsSelectedSubject.chapters[0].name);
        if (_qsSelectedSubject.chapters.length > 1) {
            _qsSelectedChapterNames.add(_qsSelectedSubject.chapters[1].name);
        }
    }

    var html = _qsSelectedSubject.chapters.map(function(ch, idx) {
        var isChecked = _qsSelectedChapterNames.has(ch.name);
        var safeName = typeof escapeHtml === 'function' ? escapeHtml(ch.name) : ch.name;
        var filesCount = ch.files.length;
        var filesText = filesCount > 1 ? (filesCount + ' files') : '1 file';

        return (
            '<label class="qs-chapter-item" data-name="' + safeName.toLowerCase() + '">' +
                '<input type="checkbox" value="' + encodeURIComponent(ch.name) + '" ' + (isChecked ? 'checked' : '') + ' onchange="onQSChapterCheckboxChange(this)">' +
                '<span class="qs-chapter-name">' + safeName + '</span>' +
                '<span class="qs-chapter-files-badge">' + filesText + '</span>' +
            '</label>'
        );
    }).join('');

    container.innerHTML = html;
    updateQSSelectedCountBadge();
}

function syncQSCheckboxes() {
    var container = document.getElementById('qsChaptersChecklist');
    if (!container) return;

    var boxes = container.querySelectorAll('input[type="checkbox"]');
    boxes.forEach(function(box) {
        var name = decodeURIComponent(box.value);
        box.checked = _qsSelectedChapterNames.has(name);
    });
    updateQSSelectedCountBadge();
}

function onQSChapterCheckboxChange(cb) {
    var name = decodeURIComponent(cb.value);
    if (cb.checked) {
        _qsSelectedChapterNames.add(name);
    } else {
        _qsSelectedChapterNames.delete(name);
    }
    _qsLoadedPool = null;
    updateQSSelectedCountBadge();
    updateQSScopeStatus();

    var input = document.getElementById('qSearchInput');
    if (input && input.value.trim().length >= 2) {
        performQuestionSearch(input.value);
    }
}

function selectAllQSChapters(selectAll) {
    if (!_qsSelectedSubject) return;
    _qsSelectedChapterNames.clear();
    if (selectAll) {
        _qsSelectedSubject.chapters.forEach(function(c) {
            _qsSelectedChapterNames.add(c.name);
        });
    }
    syncQSCheckboxes();
    _qsLoadedPool = null;
    updateQSScopeStatus();

    var input = document.getElementById('qSearchInput');
    if (input && input.value.trim().length >= 2) {
        performQuestionSearch(input.value);
    }
}

function filterQSChapters(query) {
    var container = document.getElementById('qsChaptersChecklist');
    if (!container) return;
    var clean = (query || '').toLowerCase().trim();
    var items = container.querySelectorAll('.qs-chapter-item');
    items.forEach(function(item) {
        var name = item.getAttribute('data-name') || '';
        item.style.display = (!clean || name.indexOf(clean) !== -1) ? 'flex' : 'none';
    });
}

function updateQSSelectedCountBadge() {
    var badge = document.getElementById('qsSelectedCountBadge');
    if (badge) {
        badge.textContent = _qsSelectedChapterNames.size + ' selected';
    }
}

function updateQSScopeStatus() {
    var statusEl = document.getElementById('qsScopeStatus');
    var ctxBar = document.getElementById('qSearchContextBar');
    if (!_qsSelectedSubject) return;

    var label = _qsSelectedSubject.label;
    var safeLabel = typeof escapeHtml === 'function' ? escapeHtml(label) : label;

    if (_qsChapterScope === 'all') {
        var statusText = '📚 ' + safeLabel + ' (' + _qsSelectedSubject.chapters.length + ' Chapters)';
        if (statusEl) statusEl.innerHTML = '<span>All ' + _qsSelectedSubject.chapters.length + ' chapters</span>';
        if (ctxBar && !_qsIsLoading) {
            ctxBar.innerHTML = '<span class="qsearch-pill">📚 Scope: <strong>' + statusText + '</strong></span>';
        }
    } else {
        var count = _qsSelectedChapterNames.size;
        var statusText = safeLabel + ' · ' + count + ' Chapter' + (count !== 1 ? 's' : '');
        if (statusEl) statusEl.innerHTML = '<span>' + count + ' chapter' + (count !== 1 ? 's' : '') + ' selected</span>';
        if (ctxBar && !_qsIsLoading) {
            ctxBar.innerHTML = '<span class="qsearch-pill">📚 Scope: <strong>' + statusText + '</strong></span>';
        }
    }
}

function extractQuestionsFromFileData(data, filePath, chapterName, moduleName) {
    var qs = [];
    if (!data) return qs;

    if (data.chapters && Array.isArray(data.chapters)) {
        data.chapters.forEach(function(ch) {
            var chTitle = ch.name || chapterName;
            (ch.topics || []).forEach(function(top) {
                var topTitle = top.topic || 'Practice';
                (top.questions || []).forEach(function(q, qi) {
                    qs.push({
                        q: q,
                        index: qi,
                        filePath: filePath,
                        chapterTitle: chTitle,
                        topicTitle: topTitle,
                        moduleName: moduleName
                    });
                });
            });
        });
        if (qs.length > 0) return qs;
    }

    if (Array.isArray(data.questions)) {
        data.questions.forEach(function(q, qi) {
            qs.push({
                q: q,
                index: qi,
                filePath: filePath,
                chapterTitle: data.name || chapterName,
                topicTitle: q.topicName || q.sub_category || q.topic || 'Question',
                moduleName: moduleName
            });
        });
        if (qs.length > 0) return qs;
    }

    if (Array.isArray(data.sections) || Array.isArray(data.subjects)) {
        var secs = data.sections || data.subjects;
        secs.forEach(function(sec) {
            var secTitle = sec.name || sec.title || chapterName;
            (sec.questions || sec.qs || []).forEach(function(q, qi) {
                qs.push({
                    q: q,
                    index: qi,
                    filePath: filePath,
                    chapterTitle: secTitle,
                    topicTitle: q.topic || q.sub_category || 'Question',
                    moduleName: moduleName
                });
            });
        });
    }

    return qs;
}

function loadCustomScopeQuestions(callback) {
    if (!_qsSelectedSubject) {
        callback({ title: 'No Subject Selected', list: [] });
        return;
    }

    var chaptersToUse = _qsSelectedSubject.chapters.filter(function(c) {
        return _qsChapterScope === 'all' || _qsSelectedChapterNames.has(c.name);
    });

    if (chaptersToUse.length === 0) {
        callback({ title: 'No Chapters Selected', list: [] });
        return;
    }

    var poolKey = _qsSelectedSubject.id + '__' + _qsChapterScope + '__' + Array.from(_qsSelectedChapterNames).sort().join('|');
    if (_qsLoadedPool && _qsLoadedPool.key === poolKey) {
        callback(_qsLoadedPool);
        return;
    }

    var filesToLoad = [];
    chaptersToUse.forEach(function(ch) {
        ch.files.forEach(function(f) {
            filesToLoad.push(f);
        });
    });

    if (filesToLoad.length === 0) {
        callback({ title: _qsSelectedSubject.label, list: [] });
        return;
    }

    _qsIsLoading = true;
    var ctxBar = document.getElementById('qSearchContextBar');
    if (ctxBar) {
        ctxBar.innerHTML = '<span class="qsearch-pill">⏳ Loading questions from ' + filesToLoad.length + ' modules...</span>';
    }

    var questionsPool = [];
    var seenIds = new Set();
    var loadedFilesCount = 0;

    // Load files in parallel batches of 8 for high performance without overloading
    var batchSize = 8;
    var fileIdx = 0;

    function processBatch() {
        if (fileIdx >= filesToLoad.length) {
            _qsIsLoading = false;
            _qsLoadedPool = {
                key: poolKey,
                title: _qsSelectedSubject.label + ' (' + chaptersToUse.length + ' Chapters)',
                list: questionsPool
            };
            if (ctxBar) {
                ctxBar.innerHTML = '<span class="qsearch-pill">⚡ Ready: <strong>' + (typeof escapeHtml === 'function' ? escapeHtml(_qsLoadedPool.title) : _qsLoadedPool.title) + '</strong> (' + questionsPool.length + ' Questions loaded)</span>';
            }
            callback(_qsLoadedPool);
            return;
        }

        var currentBatch = filesToLoad.slice(fileIdx, fileIdx + batchSize);
        fileIdx += batchSize;

        var promises = currentBatch.map(function(fileInfo) {
            var filePath = fileInfo.path;
            if (_qsFileCache[filePath]) {
                return Promise.resolve({ info: fileInfo, data: _qsFileCache[filePath] });
            }
            return fetch('data/' + filePath)
                .then(function(res) {
                    if (!res.ok) return null;
                    return res.json();
                })
                .then(function(json) {
                    if (json) _qsFileCache[filePath] = json;
                    return { info: fileInfo, data: json };
                })
                .catch(function() {
                    return { info: fileInfo, data: null };
                });
        });

        Promise.all(promises).then(function(results) {
            results.forEach(function(res) {
                if (res && res.data) {
                    var extracted = extractQuestionsFromFileData(res.data, res.info.path, res.info.chapterName, res.info.displayName);
                    extracted.forEach(function(item) {
                        var dedupeKey = (item.q && item.q.id) ? item.q.id : (cleanTextForMatching(item.q ? (item.q.question || '') : '') || Math.random());
                        if (!seenIds.has(dedupeKey)) {
                            seenIds.add(dedupeKey);
                            questionsPool.push(item);
                        }
                    });
                }
            });

            loadedFilesCount += currentBatch.length;
            if (ctxBar) {
                var pct = Math.round((loadedFilesCount / filesToLoad.length) * 100);
                ctxBar.innerHTML = '<span class="qsearch-pill">⏳ Loading: ' + loadedFilesCount + '/' + filesToLoad.length + ' files (' + pct + '%) · ' + questionsPool.length + ' Qs</span>';
            }

            processBatch();
        });
    }

    processBatch();
}

function performQuestionSearch(rawQuery) {
    var resList = document.getElementById('qSearchResultsList');
    if (!resList) return;

    var qClean = cleanTextForMatching(rawQuery);
    if (!qClean || qClean.length < 2) {
        resList.innerHTML = '<div class="qsearch-prompt-state">Type at least 2 characters to search questions...</div>';
        return;
    }

    if (_qsScopeMode === 'active') {
        var activeData = getActiveQuestionsForSearch();
        if (!activeData || !activeData.list || activeData.list.length === 0) {
            resList.innerHTML = '<div class="qsearch-empty-state"><p>No active quiz open. Switch to <strong>Subject & Chapters</strong> above to search!</p></div>';
            return;
        }
        executeSearchOverList(activeData.list, qClean, rawQuery, activeData.source);
    } else {
        if (_qsLoadedPool) {
            executeSearchOverList(_qsLoadedPool.list, qClean, rawQuery, 'custom');
        } else {
            resList.innerHTML = '<div class="qsearch-prompt-state"><div class="spinner" style="width:24px;height:24px;margin:0 auto 0.5rem;border-width:2px;"></div>Loading questions from selected chapters...</div>';
            loadCustomScopeQuestions(function(pool) {
                var curInput = document.getElementById('qSearchInput');
                var curVal = curInput ? curInput.value : '';
                if (cleanTextForMatching(curVal) === qClean) {
                    executeSearchOverList(pool.list, qClean, rawQuery, 'custom');
                }
            });
        }
    }
}

function executeSearchOverList(rawList, qClean, rawQuery, source) {
    var resList = document.getElementById('qSearchResultsList');
    if (!resList) return;

    if (!rawList || rawList.length === 0) {
        resList.innerHTML = '<div class="qsearch-empty-state"><div class="qsearch-empty-icon">📭</div><div class="qsearch-empty-title">No questions found in this selection</div></div>';
        return;
    }

    var queryTokens = qClean.split(/\s+/).filter(function(t) { return t.length > 1; });
    var stopWords = new Set(['is', 'are', 'was', 'were', 'the', 'a', 'an', 'in', 'on', 'at', 'of', 'for', 'to', 'by', 'with', 'from', 'as', 'that', 'this', 'and', 'or', 'which']);
    var significantTokens = queryTokens.filter(function(t) { return !stopWords.has(t); });
    var tokensToSearch = significantTokens.length > 0 ? significantTokens : queryTokens;

    var results = [];

    rawList.forEach(function(item, idx) {
        var q = item.q || item;
        var qRawText = (q.question || q.questionText || '') + ' ' + (q.translations && q.translations.hi && q.translations.hi.question ? q.translations.hi.question : '');
        var optText = Array.isArray(q.options) ? q.options.join(' ') : '';
        var combinedRaw = qRawText + ' ' + optText;
        var normalizedTarget = cleanTextForMatching(combinedRaw);

        if (!normalizedTarget) return;

        var score = 0;

        // 1. Exact phrase match
        if (normalizedTarget.indexOf(qClean) !== -1) {
            var lengthRatio = Math.min(1, qClean.length / Math.max(qClean.length, normalizedTarget.length));
            score = Math.round(92 + (lengthRatio * 8)); // 92% to 100%
        } else {
            // 2. Token overlap matching
            var matchedCount = 0;
            var partialBonus = 0;

            tokensToSearch.forEach(function(t) {
                if (normalizedTarget.indexOf(t) !== -1) {
                    matchedCount++;
                } else if (t.length > 4) {
                    var stem = t.substring(0, t.length - 2);
                    if (normalizedTarget.indexOf(stem) !== -1) {
                        matchedCount += 0.8;
                        partialBonus += 2;
                    }
                }
            });

            if (matchedCount > 0) {
                var tokenRatio = matchedCount / tokensToSearch.length;
                var base = tokenRatio * 80;

                if (queryTokens.length >= 2) {
                    var firstIdx = normalizedTarget.indexOf(tokensToSearch[0]);
                    var lastIdx = normalizedTarget.indexOf(tokensToSearch[tokensToSearch.length - 1]);
                    if (firstIdx !== -1 && lastIdx !== -1 && lastIdx > firstIdx && (lastIdx - firstIdx) < (qClean.length * 3)) {
                        base += 12;
                    }
                }

                score = Math.min(94, Math.round(base + partialBonus));
            }

            // 3. Consecutive subphrase matching
            if (queryTokens.length >= 3) {
                var longestSubphraseLen = 0;
                for (var i = 0; i < queryTokens.length; i++) {
                    for (var j = i + 2; j <= queryTokens.length; j++) {
                        var subphrase = queryTokens.slice(i, j).join(' ');
                        if (normalizedTarget.indexOf(subphrase) !== -1) {
                            if ((j - i) > longestSubphraseLen) longestSubphraseLen = (j - i);
                        }
                    }
                }
                if (longestSubphraseLen >= 3) {
                    var phraseRatio = longestSubphraseLen / queryTokens.length;
                    var phraseScore = Math.round(75 + (phraseRatio * 23));
                    if (phraseScore > score) score = phraseScore;
                }
            }
        }

        if (score >= 25) {
            results.push({
                index: typeof item.index === 'number' ? item.index : idx,
                q: q,
                score: score,
                rawText: qRawText,
                filePath: item.filePath || null,
                chapterTitle: item.chapterTitle || null,
                topicTitle: item.topicTitle || null,
                moduleName: item.moduleName || null,
                source: source
            });
        }
    });

    results.sort(function(a, b) { return b.score - a.score; });
    _qsCurrentResults = results;

    if (results.length === 0) {
        resList.innerHTML =
            '<div class="qsearch-empty-state">' +
                '<div class="qsearch-empty-icon">🔎</div>' +
                '<div class="qsearch-empty-title">No matching questions found</div>' +
                '<p>Try different keywords, or expand your chapter selection.</p>' +
            '</div>';
        return;
    }

    resList.innerHTML = results.map(function(item, rIdx) {
        var q = item.q;
        var qNum = (typeof q.globalNumber === 'number' ? q.globalNumber : (item.index + 1));
        var cleanSnippet = stripHtml(item.rawText);
        var highlightedSnippet = highlightSearchTokens(cleanSnippet, tokensToSearch);

        var badgeCls = 'fair';
        if (item.score >= 80) badgeCls = 'high';
        else if (item.score >= 55) badgeCls = 'good';

        var chapterBadge = item.chapterTitle || '';
        var topicBadge = item.topicTitle || q.topicName || q.topic || q.sectionName || q.category || 'Question';
        var fullBadge = chapterBadge ? (chapterBadge + ' › ' + topicBadge) : topicBadge;
        var safeBadge = typeof escapeHtml === 'function' ? escapeHtml(fullBadge) : fullBadge;

        var moduleLabel = item.moduleName ? ('<span class="qsearch-module-tag">' + (typeof escapeHtml === 'function' ? escapeHtml(item.moduleName) : item.moduleName) + '</span>') : '';

        return (
            '<div class="qsearch-card" onclick="selectSearchResult(' + rIdx + ')">' +
                '<div class="qsearch-card-header">' +
                    '<div class="qsearch-card-meta">' +
                        '<span class="qsearch-qno">Q. ' + qNum + '</span>' +
                        '<span class="qsearch-topic" title="' + safeBadge + '">' + safeBadge + '</span>' +
                        moduleLabel +
                    '</div>' +
                    '<span class="qsearch-pct ' + badgeCls + '">' + item.score + '% Match</span>' +
                '</div>' +
                '<div class="qsearch-snippet">' + highlightedSnippet + '</div>' +
            '</div>'
        );
    }).join('');
}

function highlightSearchTokens(text, tokens) {
    if (!text) return '';
    var truncated = text.length > 220 ? text.substring(0, 220) + '...' : text;
    var safe = typeof escapeHtml === 'function' ? escapeHtml(truncated) : truncated;

    if (tokens && tokens.length > 0) {
        tokens.forEach(function(tok) {
            if (!tok || tok.length < 2) return;
            var re = new RegExp('(' + tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'gi');
            safe = safe.replace(re, '<mark class="qsearch-hl">$1</mark>');
        });
    }
    return safe;
}

function selectSearchResult(rIdx) {
    closeQuestionSearch();

    var item = _qsCurrentResults && _qsCurrentResults[rIdx] ? _qsCurrentResults[rIdx] : null;
    if (!item) return;

    var targetIndex = item.index || 0;
    var targetFile = item.filePath;

    // Case 1: Result is from custom scope with a specific file path
    if (targetFile) {
        var isQuestionCafe = (typeof loadFile === 'function' && typeof showQuiz === 'function');

        if (isQuestionCafe) {
            // If already on question cafe and file is already loaded
            if (typeof currentFileName !== 'undefined' && currentFileName === targetFile) {
                if (typeof jumpToQuestion === 'function') {
                    jumpToQuestion(targetIndex);
                } else {
                    showQuiz(targetIndex);
                }
                flashQuestionElement(targetIndex);
            } else {
                // Load the target file into Question Cafe
                loadFile(targetFile).then(function() {
                    // Find matching question index in the newly loaded file
                    var qIdx = targetIndex;
                    if (item.q && item.q.id && typeof questions !== 'undefined' && Array.isArray(questions)) {
                        var foundIdx = questions.findIndex(function(q) { return q.id === item.q.id; });
                        if (foundIdx !== -1) qIdx = foundIdx;
                    }
                    if (typeof currentMode !== 'undefined') currentMode = 'onebyone';
                    showQuiz(qIdx);
                    setTimeout(function() { flashQuestionElement(qIdx); }, 200);
                }).catch(function(e) {
                    console.error('Failed to load file on search jump:', e);
                });
            }
            return;
        }

        // If on another page (e.g. index.html or test-cafe.html), navigate to Question Cafe with studycafe-goto
        try {
            sessionStorage.setItem('studycafe-goto', JSON.stringify({
                file: targetFile,
                qIndex: targetIndex,
                qId: (item.q ? item.q.id : null)
            }));
        } catch (e) { /* ignore */ }
        quizzyNavigate('question-cafe/');
        return;
    }

    // Case 2: Result is from active quiz on Question Cafe
    if (typeof jumpToQuestion === 'function') {
        var activeScreen = document.querySelector('.screen.active');
        var screenId = activeScreen ? activeScreen.id : '';
        if (screenId === 'screenQuiz' || screenId === 'screenFullQuiz' || screenId === 'screenTestMode') {
            jumpToQuestion(targetIndex);
        } else if (typeof showQuiz === 'function') {
            showQuiz(targetIndex);
        }
        flashQuestionElement(targetIndex);
        return;
    }

    // Case 3: Result is from active test on Test Cafe
    if (typeof goToQuestion === 'function') {
        goToQuestion(targetIndex);
        var card = document.querySelector('.q-card');
        if (card) {
            card.classList.add('qsearch-jump-flash');
            setTimeout(function() { card.classList.remove('qsearch-jump-flash'); }, 1800);
        }
        return;
    }

    // Fallback:
    quizzyNavigate('question-cafe/');
}

function flashQuestionElement(index) {
    setTimeout(function() {
        var el = document.getElementById('fullQ-' + index) ||
                 document.getElementById('testQ-' + index) ||
                 document.querySelector('#screenQuiz .quiz-card') ||
                 document.getElementById('quizContainer');
        if (el) {
            el.classList.add('qsearch-jump-flash');
            setTimeout(function() { el.classList.remove('qsearch-jump-flash'); }, 1800);
        }
    }, 140);
}

window.stripHtml = stripHtml;
window.cleanTextForMatching = cleanTextForMatching;
window.openQuestionSearch = openQuestionSearch;
window.closeQuestionSearch = closeQuestionSearch;
window.clearQSearch = clearQSearch;
window.performQuestionSearch = performQuestionSearch;
window.selectSearchResult = selectSearchResult;
window.setQSearchScopeMode = setQSearchScopeMode;
window.onQSSubjectChange = onQSSubjectChange;
window.onQSChapterScopeToggle = onQSChapterScopeToggle;
window.onQSChapterCheckboxChange = onQSChapterCheckboxChange;
window.selectAllQSChapters = selectAllQSChapters;
window.filterQSChapters = filterQSChapters;

/* ==================== OFFLINE DOWNLOADS REDIRECT ==================== */
/* Replaced modal popup with dedicated clean downloads/ page. */
function openOfflineDownloadsModal() {
    closeMenu();
    quizzyNavigate('downloads/');
}

function closeOfflineDownloadsModal() {}

window.openOfflineDownloadsModal = openOfflineDownloadsModal;
window.closeOfflineDownloadsModal = closeOfflineDownloadsModal;

// Translate vertical mouse-wheel scrolling into horizontal scrolling on single-line breadcrumbs.
if (!window._quizzyBreadcrumbWheelBound) {
    window._quizzyBreadcrumbWheelBound = true;
    document.addEventListener('wheel', function(e) {
        if (!e.deltaY || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
        var el = e.target && e.target.closest
            ? e.target.closest('.breadcrumb-path, .tc-crumb-path, .tc-crumb-list')
            : null;
        if (!el || el.scrollWidth <= el.clientWidth + 1) return;
        var prev = el.scrollLeft;
        el.scrollLeft += e.deltaY;
        if (el.scrollLeft !== prev) {
            e.preventDefault();
        }
    }, { passive: false });
}

/* ==================== 7. SAFE UPDATE POP-UP & FORWARD SCHEMA MIGRATIONS ==================== */
var QUIZZY_DATA_SCHEMA_VERSION = 2;
var QUIZZY_SCHEMA_KEY = 'quizzy-data-schema-version';

/**
 * Forward-migrates localStorage data structures in place so UI/bug-fix updates
 * never discard user bookmarks, notes, or history across older versions.
 */
function runQuizzyDataMigrations() {
    try {
        var ver = parseInt(localStorage.getItem(QUIZZY_SCHEMA_KEY) || '1', 10) || 1;
        if (ver >= QUIZZY_DATA_SCHEMA_VERSION) return;

        var rawBm = readJSON(QUIZZY_DATA_KEYS.bookmarks, null);
        if (rawBm && typeof rawBm === 'object') {
            var normTree = normalizeBookmarkTree(rawBm);
            function ensureFields(node) {
                if (Array.isArray(node.bookmarks)) {
                    node.bookmarks = node.bookmarks.map(function (b) {
                        if (!b || typeof b !== 'object') return b;
                        if (typeof b.note !== 'string') b.note = b.note ? String(b.note) : '';
                        if (typeof b.id === 'undefined') b.id = null;
                        return b;
                    });
                }
                Object.keys(node.folders || {}).forEach(function (k) {
                    ensureFields(node.folders[k]);
                });
            }
            ensureFields(normTree);
            localStorage.setItem(QUIZZY_DATA_KEYS.bookmarks, JSON.stringify(normTree));
        }

        var cHist = readJSON(QUIZZY_DATA_KEYS.customHistory, null);
        if (cHist !== null && !Array.isArray(cHist)) {
            localStorage.setItem(QUIZZY_DATA_KEYS.customHistory, '[]');
        }

        localStorage.setItem(QUIZZY_SCHEMA_KEY, String(QUIZZY_DATA_SCHEMA_VERSION));
    } catch (e) { /* keep existing data untouched on quota/private errors */ }
}

var _quizzyWaitingWorker = null;
var _quizzySwUpdating = false;
var _quizzyLastUpdateCheckAt = 0;

function showQuizzyUpdateBanner(worker) {
    if (!worker) return;
    _quizzyWaitingWorker = worker;
    if (window._quizzyUpdateDismissedForWorker === worker) return;

    var banner = document.getElementById('quizzyUpdateBanner');
    if (!banner) {
        banner = document.createElement('div');
        banner.id = 'quizzyUpdateBanner';
        banner.className = 'quizzy-update-banner';
        banner.setAttribute('role', 'status');
        banner.setAttribute('aria-live', 'polite');
        banner.innerHTML =
            '<div class="quizzy-update-icon">✨</div>' +
            '<div class="quizzy-update-copy">' +
                '<div class="quizzy-update-title">Quizzy Update Ready</div>' +
                '<div class="quizzy-update-sub">New fixes &amp; layout updates downloaded. Bookmarks, notes &amp; history stay safe.</div>' +
            '</div>' +
            '<div class="quizzy-update-actions">' +
                '<button type="button" class="quizzy-update-btn" id="quizzyUpdateNowBtn" onclick="triggerQuizzyAppUpdate()">Update Now</button>' +
                '<button type="button" class="quizzy-update-close" onclick="dismissQuizzyUpdateBanner()" aria-label="Later" title="Later">✕</button>' +
            '</div>';
        document.body.appendChild(banner);
    }
    requestAnimationFrame(function () {
        banner.classList.add('active');
    });
}

function dismissQuizzyUpdateBanner() {
    window._quizzyUpdateDismissedForWorker = _quizzyWaitingWorker;
    var banner = document.getElementById('quizzyUpdateBanner');
    if (banner) banner.classList.remove('active');
}

function triggerQuizzyAppUpdate() {
    if (_quizzySwUpdating) return;
    _quizzySwUpdating = true;
    var btn = document.getElementById('quizzyUpdateNowBtn');
    if (btn) {
        btn.disabled = true;
        btn.textContent = 'Updating…';
    }

    var doReload = function () {
        if (window._quizzyReloadingForUpdate) return;
        window._quizzyReloadingForUpdate = true;
        try {
            if (_fvInFrame && window.top) {
                window.top.location.reload();
                return;
            }
        } catch (e) {}
        window.location.reload();
    };

    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.addEventListener('controllerchange', doReload, { once: true });
    }

    var activateWorker = function (worker) {
        if (!worker) {
            doReload();
            return;
        }
        try {
            worker.postMessage({ type: 'SKIP_WAITING' });
        } catch (e) {
            doReload();
        }
        setTimeout(doReload, 2200);
    };

    if (_quizzyWaitingWorker) {
        activateWorker(_quizzyWaitingWorker);
    } else if ('serviceWorker' in navigator) {
        navigator.serviceWorker.getRegistration().then(function (reg) {
            activateWorker(reg && reg.waiting ? reg.waiting : null);
        }).catch(doReload);
    } else {
        doReload();
    }
}
window.triggerQuizzyAppUpdate = triggerQuizzyAppUpdate;
window.dismissQuizzyUpdateBanner = dismissQuizzyUpdateBanner;

function _waitForSwControllerChange(timeoutMs) {
    return new Promise(function (resolve) {
        if (!('serviceWorker' in navigator)) { resolve(false); return; }
        var done = false;
        var timer = setTimeout(function () {
            if (!done) { done = true; resolve(false); }
        }, timeoutMs || 2500);
        navigator.serviceWorker.addEventListener('controllerchange', function () {
            if (!done) {
                done = true;
                clearTimeout(timer);
                resolve(true);
            }
        }, { once: true });
    });
}

function _waitForInstallingSw(worker, timeoutMs) {
    return new Promise(function (resolve) {
        if (!worker || worker.state === 'installed' || worker.state === 'activated' || worker.state === 'redundant') {
            resolve(worker ? worker.state : null);
            return;
        }
        var done = false;
        var timer = setTimeout(function () {
            if (!done) { done = true; resolve(worker.state); }
        }, timeoutMs || 8000);
        worker.addEventListener('statechange', function onChange() {
            if (worker.state === 'installed' || worker.state === 'activated' || worker.state === 'redundant') {
                worker.removeEventListener('statechange', onChange);
                if (!done) {
                    done = true;
                    clearTimeout(timer);
                    resolve(worker.state);
                }
            }
        });
    });
}

function _sendSwMessageWithReply(worker, payload, timeoutMs) {
    return new Promise(function (resolve) {
        if (!worker) { resolve(null); return; }
        try {
            var ch = new MessageChannel();
            var done = false;
            var timer = setTimeout(function () {
                if (!done) { done = true; resolve(null); }
            }, timeoutMs || 15000);
            ch.port1.onmessage = function (ev) {
                if (!done) {
                    done = true;
                    clearTimeout(timer);
                    resolve(ev.data || { ok: true });
                }
            };
            worker.postMessage(payload, [ch.port2]);
        } catch (e) {
            resolve(null);
        }
    });
}

async function _fallbackRefreshShellCachesDirect() {
    try {
        await fetch(window.location.href, { cache: 'reload' });
    } catch (e) {}
    if (!('caches' in window)) return;
    try {
        var keys = await caches.keys();
        var shellKeys = keys.filter(function (k) { return k.endsWith('-shell'); });
        for (var i = 0; i < shellKeys.length; i++) {
            var cache = await caches.open(shellKeys[i]);
            var reqs = await cache.keys();
            await Promise.allSettled(reqs.map(async function (req) {
                try {
                    var u = new URL(req.url);
                    if (u.origin !== window.location.origin) return;
                    var fresh = await fetch(new Request(req.url, { cache: 'reload' }));
                    if (fresh && fresh.ok && !fresh.redirected) {
                        await cache.put(req, fresh);
                    }
                } catch (err) {}
            }));
        }
    } catch (e) {}
}

async function forceQuizzyUpdateLatest(linkEl) {
    if (_quizzySwUpdating) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        alert('You are offline. Connect to the internet to update Quizzy to the latest version.');
        return;
    }

    _quizzySwUpdating = true;
    var el = linkEl || document.getElementById('menuUpdateLatest');
    var originalHtml = el ? el.innerHTML : '';
    if (el) {
        el.style.pointerEvents = 'none';
        el.innerHTML = '<span class="mi-ico">⏳</span> Updating to latest…';
    }

    try {
        if ('serviceWorker' in navigator) {
            var reg = await navigator.serviceWorker.getRegistration();
            if (reg) {
                try { await reg.update(); } catch (e) {}
                if (reg.installing) {
                    await _waitForInstallingSw(reg.installing, 8000);
                }
                if (reg.waiting) {
                    var ctrlPromise = _waitForSwControllerChange(2500);
                    try { reg.waiting.postMessage({ type: 'SKIP_WAITING' }); } catch (e) {}
                    await ctrlPromise;
                }
            }
            var controller = navigator.serviceWorker.controller || (reg && reg.active) || null;
            if (controller) {
                var res = await _sendSwMessageWithReply(controller, { type: 'FORCE_REFRESH_SHELL' }, 15000);
                if (!res || res.ok === false) {
                    await _fallbackRefreshShellCachesDirect();
                }
            } else {
                await _fallbackRefreshShellCachesDirect();
            }
        } else {
            await _fallbackRefreshShellCachesDirect();
        }

        if (el) el.innerHTML = '<span class="mi-ico">✅</span> Updated! Reloading…';
    } catch (e) {
        await _fallbackRefreshShellCachesDirect();
    }

    try {
        await fetch(window.location.href, { cache: 'reload' });
    } catch (e) {}

    setTimeout(function () {
        try {
            if (_fvInFrame && window.top) {
                window.top.location.reload();
                return;
            }
        } catch (e) {}
        window.location.reload();
    }, 250);
}
window.forceQuizzyUpdateLatest = forceQuizzyUpdateLatest;

/**
 * Watches the Service Worker on every page and surfaces a non-destructive
 * update banner whenever a new version finishes installing in the background.
 */
function initQuizzyServiceWorkerUpdates() {
    if (!('serviceWorker' in navigator)) return;

    function trackInstallingWorker(worker) {
        if (!worker) return;
        if (worker.state === 'installed' && navigator.serviceWorker.controller) {
            showQuizzyUpdateBanner(worker);
            return;
        }
        worker.addEventListener('statechange', function () {
            if (worker.state === 'installed' && navigator.serviceWorker.controller) {
                showQuizzyUpdateBanner(worker);
            }
        });
    }

    function watchRegistration(reg) {
        if (!reg) return;
        if (reg.waiting && navigator.serviceWorker.controller) {
            showQuizzyUpdateBanner(reg.waiting);
        }
        if (reg.installing) {
            trackInstallingWorker(reg.installing);
        }
        reg.addEventListener('updatefound', function () {
            trackInstallingWorker(reg.installing);
        });
    }

    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(function (reg) {
        watchRegistration(reg);
        function throttledCheck() {
            var now = Date.now();
            if (!navigator.onLine || now - _quizzyLastUpdateCheckAt < 60000) return;
            _quizzyLastUpdateCheckAt = now;
            try { reg.update(); } catch (e) {}
        }
        setTimeout(throttledCheck, 300);
        document.addEventListener('visibilitychange', function () {
            if (document.visibilityState === 'visible') throttledCheck();
        });
        window.addEventListener('online', throttledCheck);
    }).catch(function () {});
}

/* ==================== 8. INDEXEDDB VAULT (>5 MB SAFE) & CLOUDFLARE SHARE LINKS ==================== */
var QUIZZY_VAULT_DB = 'QuizzyUserVault';
var QUIZZY_VAULT_VER = 2;
var QUIZZY_SHARE_WORKER_URL = 'https://quizzy-share.baxoy85989.workers.dev';
var QUIZZY_SHARE_PUBLIC_ORIGIN = 'https://quizzy.linkpc.net';
var QUIZZY_GAME_CAFE_KEY = 'quizzy-game-cafe-url';
var QUIZZY_DEFAULT_GAME_CAFE_URL = 'https://nooneknowme85.github.io/Ai-studio-/';

function openGamingCafe(packUrl) {
    var baseUrl = '';
    try { baseUrl = (localStorage.getItem(QUIZZY_GAME_CAFE_KEY) || QUIZZY_DEFAULT_GAME_CAFE_URL || '').trim(); } catch (e) { baseUrl = QUIZZY_DEFAULT_GAME_CAFE_URL; }
    if (!baseUrl) {
        var entered = typeof prompt === 'function'
            ? prompt('Enter your deployed Gaming Cafe URL (e.g. https://your-game-cafe.app):')
            : '';
        if (!entered || !entered.trim()) return;
        baseUrl = entered.trim();
        try { localStorage.setItem(QUIZZY_GAME_CAFE_KEY, baseUrl); } catch (e) { /* ignore */ }
    }
    try {
        var u = new URL(baseUrl, window.location.origin);
        var returnUrl = window.location.href;
        u.searchParams.set('returnUrl', returnUrl);
        if (packUrl) {
            u.searchParams.set('packUrl', new URL(packUrl, window.location.origin).href);
        } else {
            u.searchParams.set('catalogUrl', new URL('/catalog.json', QUIZZY_SHARE_PUBLIC_ORIGIN).href);
        }
        window.location.href = u.toString();
    } catch (e) {
        window.location.href = baseUrl;
    }
}

function syncQuizStudioToVault(folders, quizzes) {
    if (typeof openQuizzyVault !== 'function') return Promise.resolve();
    return openQuizzyVault().then(function (db) {
        return new Promise(function (resolve) {
            try {
                var tx = db.transaction(['studioFolders', 'studioQuizzes'], 'readwrite');
                var fStore = tx.objectStore('studioFolders');
                var qStore = tx.objectStore('studioQuizzes');
                fStore.clear();
                qStore.clear();
                (Array.isArray(folders) ? folders : []).forEach(function (f) {
                    if (f && f.id) fStore.put(f);
                });
                (Array.isArray(quizzes) ? quizzes : []).forEach(function (q) {
                    if (q && q.id) qStore.put(q);
                });
                tx.oncomplete = function () { resolve(); };
                tx.onerror = function () { resolve(); };
            } catch (err) {
                resolve();
            }
        });
    }).catch(function () { /* ignore */ });
}

function openQuizzyVault() {
    return new Promise(function (resolve, reject) {
        if (typeof indexedDB === 'undefined') {
            reject(new Error('IndexedDB unavailable'));
            return;
        }
        try {
            var req = indexedDB.open(QUIZZY_VAULT_DB, QUIZZY_VAULT_VER);
            req.onupgradeneeded = function (e) {
                var db = e.target.result;
                ['bookmarks', 'testBookmarks'].forEach(function (store) {
                    if (!db.objectStoreNames.contains(store)) db.createObjectStore(store, { keyPath: 'uid' });
                });
                ['testAttempts', 'exerciseAttempts', 'history', 'customHistory', 'studioFolders', 'studioQuizzes'].forEach(function (store) {
                    if (!db.objectStoreNames.contains(store)) db.createObjectStore(store, { keyPath: 'id' });
                });
                if (!db.objectStoreNames.contains('kv')) {
                    db.createObjectStore('kv', { keyPath: 'key' });
                }
            };
            req.onsuccess = function (e) { resolve(e.target.result); };
            req.onerror = function (e) { reject(e.target.error || new Error('IndexedDB open error')); };
        } catch (err) {
            reject(err);
        }
    });
}

function vaultGetAll(db, storeName) {
    return new Promise(function (resolve, reject) {
        try {
            var tx = db.transaction(storeName, 'readonly');
            var req = tx.objectStore(storeName).getAll();
            req.onsuccess = function () { resolve(Array.isArray(req.result) ? req.result : []); };
            req.onerror = function (e) { reject(e.target.error); };
        } catch (err) {
            resolve([]);
        }
    });
}

function vaultGetKV(db, key) {
    return new Promise(function (resolve) {
        try {
            var tx = db.transaction('kv', 'readonly');
            var req = tx.objectStore('kv').get(key);
            req.onsuccess = function () { resolve(req.result ? req.result.value : undefined); };
            req.onerror = function () { resolve(undefined); };
        } catch (err) {
            resolve(undefined);
        }
    });
}

function bookmarkEntryStableId(entry, idx) {
    if (typeof entry === 'string') return 'str:' + entry;
    if (entry && typeof entry === 'object') {
        if (entry.key) return 'k:' + entry.key;
        if (entry.id !== undefined && entry.id !== null && entry.id !== '') return 'id:' + String(entry.id);
        var qTxt = (entry.question || '').slice(0, 80);
        return 'q:' + (entry.chapterId || '') + ':' + (entry.index || 0) + ':' + qTxt;
    }
    return 'idx:' + idx;
}

function flattenBookmarkTreeToRecords(tree) {
    var norm = normalizeBookmarkTree(tree || {});
    var records = [];
    var folderPaths = [];
    function walk(node, pathArr) {
        if (pathArr.length > 0) folderPaths.push(pathArr.slice());
        (node.bookmarks || []).forEach(function (entry, idx) {
            var stable = bookmarkEntryStableId(entry, idx);
            var uid = pathArr.join('\u001f') + '::' + stable;
            records.push({ uid: uid, path: pathArr.slice(), stable: stable, entry: entry });
        });
        Object.keys(node.folders || {}).forEach(function (fname) {
            walk(node.folders[fname], pathArr.concat(fname));
        });
    }
    walk(norm, []);
    return { records: records, folderPaths: folderPaths };
}

function mergeBookmarkEntryPreferRicher(existing, incoming) {
    if (!existing || typeof existing === 'string') return incoming && typeof incoming === 'object' ? incoming : existing;
    if (!incoming || typeof incoming === 'string') return existing;
    var out = Object.assign({}, existing);
    if (!out.id && incoming.id) out.id = incoming.id;
    if ((!out.note || !String(out.note).trim()) && incoming.note && String(incoming.note).trim()) {
        out.note = incoming.note;
    }
    return out;
}

function rebuildBookmarkTreeFromRecords(records, folderPaths) {
    var root = { __tree__: 1, folders: {}, bookmarks: [] };
    function ensurePath(pathArr) {
        var cur = root;
        for (var i = 0; i < pathArr.length; i++) {
            var seg = pathArr[i];
            if (!cur.folders[seg]) cur.folders[seg] = { folders: {}, bookmarks: [] };
            cur = cur.folders[seg];
        }
        return cur;
    }
    (folderPaths || []).forEach(function (p) {
        if (Array.isArray(p) && p.length > 0) ensurePath(p);
    });
    (records || []).forEach(function (rec) {
        if (!rec || !rec.entry) return;
        var node = ensurePath(Array.isArray(rec.path) ? rec.path : []);
        node.bookmarks.push(rec.entry);
    });
    return root;
}

function flattenTestBookmarksToRecords(raw) {
    var norm = normalizeBookmarkTree(raw || {});
    var flat = flattenBookmarkTreeToRecords(norm);
    return {
        records: flat.records,
        folderPaths: flat.folderPaths
    };
}

function normalizeTestBookmarkVaultRecord(r) {
    if (!r || !r.entry) return null;
    if (Array.isArray(r.path)) return r;
    var sec = r.section || '';
    var sub = r.sub || '';
    var pathArr = [];
    if (sec) pathArr.push(sec);
    if (sub && sub !== '__direct__') pathArr.push(sub);
    var stable = r.stable || bookmarkEntryStableId(r.entry, 0);
    return {
        uid: pathArr.join('\u001f') + '::' + stable,
        path: pathArr,
        stable: stable,
        entry: r.entry
    };
}

function rebuildTestBookmarksFromRecords(records, folderPaths) {
    var normRecs = [];
    (records || []).forEach(function (r) {
        var nr = normalizeTestBookmarkVaultRecord(r);
        if (nr) normRecs.push(nr);
    });
    return rebuildBookmarkTreeFromRecords(normRecs, folderPaths || []);
}

function safeSetLocalStorageItem(key, jsonStr) {
    try {
        localStorage.setItem(key, jsonStr);
        return true;
    } catch (e) {
        return false;
    }
}

function syncBackupToLocalStorageSafe(backup) {
    var d = (backup && backup.data) ? backup.data : {};
    var trimmed = false;
    var bookmarksOverflow = false;
    var testBookmarksOverflow = false;

    if (!safeSetLocalStorageItem(QUIZZY_DATA_KEYS.bookmarks, JSON.stringify(normalizeBookmarkTree(d.bookmarks || {})))) {
        trimmed = true;
        bookmarksOverflow = true;
    }
    if (!safeSetLocalStorageItem(QUIZZY_DATA_KEYS.testBookmarks, JSON.stringify(normalizeBookmarkTree(d.testBookmarks || {})))) {
        trimmed = true;
        testBookmarksOverflow = true;
    }
    if (!safeSetLocalStorageItem(QUIZZY_DATA_KEYS.ncertBookmarks, JSON.stringify(d.ncertBookmarks || {}))) trimmed = true;
    if (!safeSetLocalStorageItem(QUIZZY_DATA_KEYS.ncertHighlights, JSON.stringify(d.ncertHighlights || {}))) trimmed = true;
    if (!safeSetLocalStorageItem(QUIZZY_DATA_KEYS.exerciseSessions, JSON.stringify(d.exerciseSessions || {}))) trimmed = true;
    if (d.testInProgress && !safeSetLocalStorageItem(QUIZZY_DATA_KEYS.testInProgress, JSON.stringify(d.testInProgress))) trimmed = true;

    function saveTrimmedArray(storageKey, arr, cap) {
        var list = Array.isArray(arr) ? arr.slice(0, cap) : [];
        if (safeSetLocalStorageItem(storageKey, JSON.stringify(list))) return;
        trimmed = true;
        var sizes = [Math.min(list.length, 100), Math.min(list.length, 30), Math.min(list.length, 10), 0];
        for (var i = 0; i < sizes.length; i++) {
            if (safeSetLocalStorageItem(storageKey, JSON.stringify(list.slice(0, sizes[i])))) return;
        }
    }

    saveTrimmedArray(QUIZZY_DATA_KEYS.testAttempts, d.testAttempts || [], 400);
    saveTrimmedArray(QUIZZY_DATA_KEYS.exerciseAttempts, d.exerciseAttempts || [], 500);
    saveTrimmedArray(QUIZZY_DATA_KEYS.history, d.history || [], 40);
    saveTrimmedArray(QUIZZY_DATA_KEYS.customHistory, d.customHistory || [], 40);
    if (d.theme === 'light' || d.theme === 'dark') applyTheme(d.theme);

    return { trimmed: trimmed, bookmarksOverflow: bookmarksOverflow };
}

/**
 * Normalizes any supported backup / folder share / bookmark JSON into standard backup shape.
 */
function normalizeIncomingBackupObject(rawObj) {
    if (!rawObj || typeof rawObj !== 'object') throw new Error('Invalid JSON payload');
    if (rawObj.type === QUIZZY_BACKUP_TYPE || rawObj.type === 'quizzy-folder-share') {
        return {
            app: 'quizzy',
            type: QUIZZY_BACKUP_TYPE,
            version: QUIZZY_BACKUP_VERSION,
            meta: rawObj.meta || null,
            data: rawObj.data || {}
        };
    }
    if (rawObj.__tree__ === 1 || rawObj.folders || Array.isArray(rawObj.bookmarks)) {
        return {
            app: 'quizzy',
            type: QUIZZY_BACKUP_TYPE,
            version: QUIZZY_BACKUP_VERSION,
            data: { bookmarks: normalizeBookmarkTree(rawObj) }
        };
    }
    if (rawObj.data && typeof rawObj.data === 'object') {
        return {
            app: 'quizzy',
            type: QUIZZY_BACKUP_TYPE,
            version: QUIZZY_BACKUP_VERSION,
            meta: rawObj.meta || null,
            data: rawObj.data
        };
    }
    throw new Error('Unrecognized Quizzy data format');
}

/**
 * Deduplicates and merges incoming Quizzy data into IndexedDB (QuizzyUserVault)
 * and mirrors to localStorage with quota protection for >5 MB datasets.
 */
async function mergeBackupIntoVaultAndStorage(incomingRaw, mode, opts) {
    var options = opts || {};
    var normalized = normalizeIncomingBackupObject(incomingRaw);
    var inc = normalized.data || {};
    var isReplace = mode === 'replace';
    var localNow = isReplace ? null : buildBackup();

    var db;
    try {
        db = await openQuizzyVault();
    } catch (e) {
        if (options.vaultOnly) return { storageQuotaTrimmed: false };
        applyBackup(normalized, mode);
        return { storageQuotaTrimmed: false, addedBookmarks: countBackup(normalized).questionBookmarks };
    }

    var curBm = isReplace ? [] : await vaultGetAll(db, 'bookmarks');
    var curTb = isReplace ? [] : await vaultGetAll(db, 'testBookmarks');
    var curTa = isReplace ? [] : await vaultGetAll(db, 'testAttempts');
    var curEa = isReplace ? [] : await vaultGetAll(db, 'exerciseAttempts');
    var curHist = isReplace ? [] : await vaultGetAll(db, 'history');
    var curCHist = isReplace ? [] : await vaultGetAll(db, 'customHistory');
    var curFolderPaths = isReplace ? [] : ((await vaultGetKV(db, 'folderPaths')) || []);
    var curTbFolderPaths = isReplace ? [] : ((await vaultGetKV(db, 'tbFolderPaths')) || []);
    var curBmOverflow = isReplace ? false : Boolean(await vaultGetKV(db, 'bookmarksOverflow'));
    var curTbOverflow = isReplace ? false : Boolean(await vaultGetKV(db, 'testBookmarksOverflow'));
    var allowReplaceBm = Boolean(options.replaceBookmarksFromLocal && (!curBmOverflow || options.authoritativeBookmarkEdit));
    var allowReplaceTb = Boolean(options.replaceTestBookmarksFromLocal && (!curTbOverflow || options.authoritativeTestBookmarkEdit));
    var curNcertBm = isReplace ? {} : ((await vaultGetKV(db, 'ncertBookmarks')) || {});
    var curNcertHl = isReplace ? {} : ((await vaultGetKV(db, 'ncertHighlights')) || {});
    var curExSess = isReplace ? {} : ((await vaultGetKV(db, 'exerciseSessions')) || {});
    var curTestProg = isReplace ? null : ((await vaultGetKV(db, 'testInProgress')) || null);

    var bmMap = new Map();
    if (!allowReplaceBm) {
        curBm.forEach(function (r) { if (r && r.uid) bmMap.set(r.uid, r); });
    }
    var addedBookmarks = 0;
    var folderPathSet = new Map();
    if (!allowReplaceBm) {
        curFolderPaths.forEach(function (p) { if (Array.isArray(p)) folderPathSet.set(p.join('\u001f'), p); });
    }

    function absorbBookmarkTree(tree, countNew) {
        if (!tree || typeof tree !== 'object') return;
        var flat = flattenBookmarkTreeToRecords(tree);
        flat.folderPaths.forEach(function (p) { folderPathSet.set(p.join('\u001f'), p); });
        flat.records.forEach(function (rec) {
            if (!bmMap.has(rec.uid)) {
                bmMap.set(rec.uid, rec);
                if (countNew) addedBookmarks++;
            } else {
                var prev = bmMap.get(rec.uid);
                bmMap.set(rec.uid, Object.assign({}, prev, {
                    entry: mergeBookmarkEntryPreferRicher(prev.entry, rec.entry)
                }));
            }
        });
    }

    if (localNow && localNow.data && localNow.data.bookmarks) absorbBookmarkTree(localNow.data.bookmarks, false);
    if (inc.bookmarks) absorbBookmarkTree(inc.bookmarks, true);

    var tbMap = new Map();
    if (!allowReplaceTb) {
        curTb.forEach(function (r) {
            var nr = normalizeTestBookmarkVaultRecord(r);
            if (nr && nr.uid) tbMap.set(nr.uid, nr);
        });
    }
    var addedTestBookmarks = 0;
    var tbFolderPathSet = new Map();
    if (!allowReplaceTb) {
        curTbFolderPaths.forEach(function (p) { if (Array.isArray(p)) tbFolderPathSet.set(p.join('\u001f'), p); });
    }

    function absorbTestBookmarkTree(tree, countNew) {
        if (!tree || typeof tree !== 'object') return;
        var flat = flattenTestBookmarksToRecords(tree);
        flat.folderPaths.forEach(function (p) { tbFolderPathSet.set(p.join('\u001f'), p); });
        flat.records.forEach(function (rec) {
            if (!tbMap.has(rec.uid)) {
                tbMap.set(rec.uid, rec);
                if (countNew) addedTestBookmarks++;
            } else {
                var prev = tbMap.get(rec.uid);
                tbMap.set(rec.uid, Object.assign({}, prev, {
                    entry: mergeBookmarkEntryPreferRicher(prev.entry, rec.entry)
                }));
            }
        });
    }

    if (localNow && localNow.data && localNow.data.testBookmarks) absorbTestBookmarkTree(localNow.data.testBookmarks, false);
    if (inc.testBookmarks) absorbTestBookmarkTree(inc.testBookmarks, true);

    function mergeByIdList(curArr, localArr, incArr, sortField) {
        var byId = new Map();
        var added = 0;
        curArr.forEach(function (item) { if (item && item.id) byId.set(String(item.id), item); });
        (Array.isArray(localArr) ? localArr : []).forEach(function (item) {
            if (!item || !item.id) return;
            var k = String(item.id);
            var prev = byId.get(k);
            if (!prev || (item.updatedAt || 0) >= (prev.updatedAt || 0)) byId.set(k, item);
        });
        (Array.isArray(incArr) ? incArr : []).forEach(function (item) {
            if (!item || !item.id) return;
            var k = String(item.id);
            var prev = byId.get(k);
            if (!prev) {
                byId.set(k, item);
                added++;
            } else if ((item.updatedAt || 0) > (prev.updatedAt || 0)) {
                byId.set(k, item);
            }
        });
        var merged = Array.from(byId.values());
        merged.sort(function (a, b) { return (b[sortField] || 0) - (a[sortField] || 0); });
        return { list: merged, added: added };
    }

    var ld = (localNow && localNow.data) ? localNow.data : {};
    var taRes = mergeByIdList(curTa, ld.testAttempts, inc.testAttempts, 'endedAt');
    var eaRes = mergeByIdList(curEa, ld.exerciseAttempts, inc.exerciseAttempts, 'endedAt');
    var histRes = mergeByIdList(curHist, ld.history, inc.history, 'updatedAt');
    var cHistRes = mergeByIdList(curCHist, ld.customHistory, inc.customHistory, 'updatedAt');

    // Merge NCERT bookmarks / highlights / sessions
    function mergeNcertBm(srcObj) {
        Object.keys(srcObj || {}).forEach(function (cid) {
            if (!Array.isArray(curNcertBm[cid])) curNcertBm[cid] = [];
            var seen = {};
            curNcertBm[cid].forEach(function (sid) { seen[sid] = true; });
            (srcObj[cid] || []).forEach(function (sid) {
                if (!seen[sid]) { curNcertBm[cid].push(sid); seen[sid] = true; }
            });
        });
    }
    mergeNcertBm(ld.ncertBookmarks);
    mergeNcertBm(inc.ncertBookmarks);

    function mergeNcertHl(srcObj) {
        Object.keys(srcObj || {}).forEach(function (cid) {
            if (!curNcertHl[cid] || typeof curNcertHl[cid] !== 'object') curNcertHl[cid] = {};
            Object.assign(curNcertHl[cid], srcObj[cid]);
        });
    }
    mergeNcertHl(ld.ncertHighlights);
    mergeNcertHl(inc.ncertHighlights);

    function mergeSessions(srcObj) {
        Object.keys(srcObj || {}).forEach(function (k) {
            if (!curExSess[k] || (srcObj[k].updatedAt || 0) > (curExSess[k].updatedAt || 0)) {
                curExSess[k] = srcObj[k];
            }
        });
    }
    mergeSessions(ld.exerciseSessions);
    mergeSessions(inc.exerciseSessions);

    var mergedTestInProg = curTestProg || ld.testInProgress || null;
    if (!mergedTestInProg && inc.testInProgress) mergedTestInProg = inc.testInProgress;

    var allBookmarks = Array.from(bmMap.values());
    var allFolderPaths = Array.from(folderPathSet.values());
    var allTbFolderPaths = Array.from(tbFolderPathSet.values());
    var allTestBm = Array.from(tbMap.values());

    await new Promise(function (resolve, reject) {
        var tx = db.transaction(
            ['bookmarks', 'testBookmarks', 'testAttempts', 'exerciseAttempts', 'history', 'customHistory', 'kv'],
            'readwrite'
        );
        function rewriteStore(name, arr) {
            var st = tx.objectStore(name);
            st.clear();
            arr.forEach(function (item) { st.put(item); });
        }
        rewriteStore('bookmarks', allBookmarks);
        rewriteStore('testBookmarks', allTestBm);
        rewriteStore('testAttempts', taRes.list);
        rewriteStore('exerciseAttempts', eaRes.list);
        rewriteStore('history', histRes.list);
        rewriteStore('customHistory', cHistRes.list);
        var kv = tx.objectStore('kv');
        kv.put({ key: 'folderPaths', value: allFolderPaths });
        kv.put({ key: 'tbFolderPaths', value: allTbFolderPaths });
        kv.put({ key: 'ncertBookmarks', value: curNcertBm });
        kv.put({ key: 'ncertHighlights', value: curNcertHl });
        kv.put({ key: 'exerciseSessions', value: curExSess });
        if (mergedTestInProg) kv.put({ key: 'testInProgress', value: mergedTestInProg });
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function (e) { reject(e.target.error); };
    });

    var rebuiltBackup = {
        app: 'quizzy',
        type: QUIZZY_BACKUP_TYPE,
        version: QUIZZY_BACKUP_VERSION,
        exportedAt: new Date().toISOString(),
        data: {
            bookmarks: rebuildBookmarkTreeFromRecords(allBookmarks, allFolderPaths),
            testBookmarks: rebuildTestBookmarksFromRecords(allTestBm, allTbFolderPaths),
            ncertBookmarks: curNcertBm,
            ncertHighlights: curNcertHl,
            testAttempts: taRes.list,
            testInProgress: mergedTestInProg,
            exerciseAttempts: eaRes.list,
            exerciseSessions: curExSess,
            history: histRes.list,
            customHistory: cHistRes.list,
            theme: inc.theme || (ld && ld.theme) || null
        }
    };

    var storageQuotaTrimmed = false;
    if (!options.vaultOnly) {
        var syncRes = syncBackupToLocalStorageSafe(rebuiltBackup);
        storageQuotaTrimmed = Boolean(syncRes && syncRes.trimmed);
        if (syncRes && (typeof syncRes.bookmarksOverflow === 'boolean' || typeof syncRes.testBookmarksOverflow === 'boolean')) {
            try {
                await new Promise(function (resolve) {
                    var txOv = db.transaction('kv', 'readwrite');
                    if (typeof syncRes.bookmarksOverflow === 'boolean') {
                        txOv.objectStore('kv').put({ key: 'bookmarksOverflow', value: syncRes.bookmarksOverflow });
                    }
                    if (typeof syncRes.testBookmarksOverflow === 'boolean') {
                        txOv.objectStore('kv').put({ key: 'testBookmarksOverflow', value: syncRes.testBookmarksOverflow });
                    }
                    txOv.oncomplete = function () { resolve(); };
                    txOv.onerror = function () { resolve(); };
                });
            } catch (e) {}
        }
    }

    return {
        addedBookmarks: addedBookmarks,
        addedTestBookmarks: addedTestBookmarks,
        addedAttempts: taRes.added + eaRes.added,
        addedHistory: histRes.added + cHistRes.added,
        totalBookmarks: allBookmarks.length,
        storageQuotaTrimmed: storageQuotaTrimmed,
        rebuiltBookmarksTree: rebuiltBackup.data.bookmarks,
        rebuiltTestBookmarksTree: rebuiltBackup.data.testBookmarks
    };
}

async function buildFullBackupAsync() {
    var local = buildBackup();
    try {
        var res = await mergeBackupIntoVaultAndStorage(local, 'merge', { vaultOnly: true });
        var db = await openQuizzyVault();
        var bmRecs = await vaultGetAll(db, 'bookmarks');
        var folderPaths = (await vaultGetKV(db, 'folderPaths')) || [];
        var tbRecs = await vaultGetAll(db, 'testBookmarks');
        var tbFolderPaths = (await vaultGetKV(db, 'tbFolderPaths')) || [];
        var ta = await vaultGetAll(db, 'testAttempts');
        var ea = await vaultGetAll(db, 'exerciseAttempts');
        var hist = await vaultGetAll(db, 'history');
        var cHist = await vaultGetAll(db, 'customHistory');
        ta.sort(function (a, b) { return (b.endedAt || 0) - (a.endedAt || 0); });
        ea.sort(function (a, b) { return (b.endedAt || 0) - (a.endedAt || 0); });
        hist.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
        cHist.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
        return {
            app: 'quizzy',
            type: QUIZZY_BACKUP_TYPE,
            version: QUIZZY_BACKUP_VERSION,
            exportedAt: new Date().toISOString(),
            data: {
                bookmarks: res && res.rebuiltBookmarksTree ? res.rebuiltBookmarksTree : rebuildBookmarkTreeFromRecords(bmRecs, folderPaths),
                testBookmarks: res && res.rebuiltTestBookmarksTree ? res.rebuiltTestBookmarksTree : rebuildTestBookmarksFromRecords(tbRecs, tbFolderPaths),
                ncertBookmarks: (await vaultGetKV(db, 'ncertBookmarks')) || local.data.ncertBookmarks,
                ncertHighlights: (await vaultGetKV(db, 'ncertHighlights')) || local.data.ncertHighlights,
                testAttempts: ta.length ? ta : local.data.testAttempts,
                testInProgress: (await vaultGetKV(db, 'testInProgress')) || local.data.testInProgress,
                exerciseAttempts: ea.length ? ea : local.data.exerciseAttempts,
                exerciseSessions: (await vaultGetKV(db, 'exerciseSessions')) || local.data.exerciseSessions,
                history: hist.length ? hist : local.data.history,
                customHistory: cHist.length ? cHist : local.data.customHistory,
                theme: local.data.theme
            }
        };
    } catch (e) {
        return local;
    }
}

async function loadBookmarksTreeFromVault() {
    try {
        var db = await openQuizzyVault();
        var bmRecs = await vaultGetAll(db, 'bookmarks');
        var folderPaths = (await vaultGetKV(db, 'folderPaths')) || [];
        if (bmRecs.length === 0 && folderPaths.length === 0) return null;
        return rebuildBookmarkTreeFromRecords(bmRecs, folderPaths);
    } catch (e) {
        return null;
    }
}

async function loadTestBookmarksTreeFromVault() {
    try {
        var db = await openQuizzyVault();
        var tbRecs = await vaultGetAll(db, 'testBookmarks');
        var tbFolderPaths = (await vaultGetKV(db, 'tbFolderPaths')) || [];
        if (tbRecs.length === 0 && tbFolderPaths.length === 0) return null;
        return rebuildTestBookmarksFromRecords(tbRecs, tbFolderPaths);
    } catch (e) {
        return null;
    }
}

function syncLocalToVault(opts) {
    try {
        return mergeBackupIntoVaultAndStorage(buildBackup(), 'merge', Object.assign({ vaultOnly: true }, opts || {}));
    } catch (e) {
        return Promise.resolve(null);
    }
}

function scheduleVaultBackgroundSync() {
    if (typeof indexedDB === 'undefined') return;
    setTimeout(function () { syncLocalToVault(); }, 900);
    window.addEventListener('pagehide', function () { syncLocalToVault(); });
}

window.syncLocalToVault = syncLocalToVault;
window.loadBookmarksTreeFromVault = loadBookmarksTreeFromVault;
window.loadTestBookmarksTreeFromVault = loadTestBookmarksTreeFromVault;

/* ---- Compression & Cloudflare Worker Share helpers ---- */
function uint8ToBase64(u8) {
    var chunks = [];
    var chunkSize = 0x8000;
    for (var i = 0; i < u8.length; i += chunkSize) {
        chunks.push(String.fromCharCode.apply(null, u8.subarray(i, i + chunkSize)));
    }
    return btoa(chunks.join(''));
}

function base64ToUint8(b64) {
    var bin = atob(b64);
    var u8 = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
}

async function encodeShareEnvelope(payloadObj, meta) {
    var jsonStr = JSON.stringify(payloadObj);
    if (typeof CompressionStream === 'function' && jsonStr.length > 1024) {
        try {
            var stream = new Blob([jsonStr]).stream().pipeThrough(new CompressionStream('gzip'));
            var buf = await new Response(stream).arrayBuffer();
            var b64 = uint8ToBase64(new Uint8Array(buf));
            if (b64.length < jsonStr.length) {
                return {
                    app: 'quizzy',
                    type: 'quizzy-share-v1',
                    encoding: 'gzip-base64',
                    meta: meta || null,
                    data: b64
                };
            }
        } catch (e) { /* fall back cleanly to raw JSON */ }
    }
    return Object.assign({}, payloadObj, { app: 'quizzy', meta: meta || payloadObj.meta || null });
}

async function decodeShareEnvelope(envelope) {
    if (!envelope || typeof envelope !== 'object') throw new Error('Invalid share data');
    if (envelope.encoding === 'gzip-base64' && typeof envelope.data === 'string') {
        if (typeof DecompressionStream !== 'function') {
            throw new Error('This browser cannot decompress shared gzip links');
        }
        var u8 = base64ToUint8(envelope.data);
        var stream = new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'));
        var txt = await new Response(stream).text();
        var parsed = JSON.parse(txt);
        if (envelope.meta && !parsed.meta) parsed.meta = envelope.meta;
        return parsed;
    }
    return envelope;
}

function getSharePublicOrigin() {
    var h = (window.location && window.location.hostname) ? window.location.hostname.toLowerCase() : '';
    if (h === 'localhost' || h === '127.0.0.1') return window.location.origin;
    return QUIZZY_SHARE_PUBLIC_ORIGIN;
}

function extractShareCodeFromInput(val) {
    var raw = (val || '').trim();
    if (!raw) return '';
    try {
        if (raw.indexOf('http://') === 0 || raw.indexOf('https://') === 0 || raw.indexOf('?import=') !== -1) {
            var u = new URL(raw, window.location.href);
            var code = u.searchParams.get('import');
            if (code) return code.trim();
        }
    } catch (e) {}
    return raw.replace(/^.*import=/i, '').replace(/[&#].*$/, '').trim();
}

function ensureQuizzyLinkModal() {
    var existing = document.getElementById('quizzyLinkModalOverlay');
    if (existing) return existing;
    var overlay = document.createElement('div');
    overlay.id = 'quizzyLinkModalOverlay';
    overlay.className = 'quizzy-link-modal-overlay';
    overlay.onclick = function (ev) {
        if (ev.target === overlay) closeQuizzyLinkModal();
    };
    overlay.innerHTML =
        '<div class="quizzy-link-modal" role="dialog" aria-modal="true" aria-labelledby="quizzyLinkModalTitle">' +
            '<div class="quizzy-link-modal-head">' +
                '<h3 id="quizzyLinkModalTitle">🔗 Quizzy Share</h3>' +
                '<button type="button" class="menu-close" onclick="closeQuizzyLinkModal()" aria-label="Close">✕</button>' +
            '</div>' +
            '<div class="quizzy-link-modal-body" id="quizzyLinkModalBody"></div>' +
        '</div>';
    document.body.appendChild(overlay);
    return overlay;
}

function closeQuizzyLinkModal() {
    var overlay = document.getElementById('quizzyLinkModalOverlay');
    if (overlay) overlay.classList.remove('active');
}
window.closeQuizzyLinkModal = closeQuizzyLinkModal;

function copyShareModalInput() {
    var inp = document.getElementById('quizzyShareUrlInput');
    var btn = document.getElementById('quizzyShareCopyBtn');
    if (!inp) return;
    inp.select();
    inp.setSelectionRange(0, 99999);
    var done = function () {
        if (btn) {
            var orig = btn.textContent;
            btn.textContent = '✓ Copied!';
            setTimeout(function () { btn.textContent = orig; }, 1800);
        }
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(inp.value).then(done).catch(function () {
            try { document.execCommand('copy'); done(); } catch (e) {}
        });
    } else {
        try { document.execCommand('copy'); done(); } catch (e) {}
    }
}
window.copyShareModalInput = copyShareModalInput;

function nativeShareQuizzyLink() {
    var inp = document.getElementById('quizzyShareUrlInput');
    if (!inp || !navigator.share) return;
    navigator.share({
        title: 'Quizzy Shared Data',
        text: 'Open this Quizzy link to merge shared bookmarks & study data (valid for 1 hour):',
        url: inp.value
    }).catch(function () {});
}
window.nativeShareQuizzyLink = nativeShareQuizzyLink;

async function shareQuizzyBackupPayload(backupObj, meta) {
    var overlay = ensureQuizzyLinkModal();
    var title = document.getElementById('quizzyLinkModalTitle');
    var body = document.getElementById('quizzyLinkModalBody');
    var label = (meta && meta.label) ? meta.label : 'Quizzy Backup';
    if (title) title.textContent = '🔗 Share ' + label;
    if (body) body.innerHTML = '<p>Uploading &amp; compressing your data cleanly…</p>';
    overlay.classList.add('active');

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        if (body) {
            body.innerHTML =
                '<p style="color:var(--error);">Internet connection is needed to create a share link.</p>' +
                '<div class="quizzy-link-modal-actions"><button type="button" class="btn btn-primary" onclick="closeQuizzyLinkModal()">Close</button></div>';
        }
        return;
    }

    try {
        var envelope = await encodeShareEnvelope(backupObj, meta);
        var wireText = JSON.stringify(envelope);
        if (wireText.length > 5 * 1024 * 1024) {
            throw new Error('Compressed backup exceeds the 5 MB link limit. Use Download my data (.json) instead.');
        }

        var resp = await fetch(QUIZZY_SHARE_WORKER_URL + '/share', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: wireText
        });
        var resJson = await resp.json().catch(function () { return {}; });
        if (!resp.ok || !resJson.code) {
            throw new Error(resJson.error || ('Share upload failed (' + resp.status + ')'));
        }

        var shareUrl = getSharePublicOrigin() + '/?import=' + encodeURIComponent(resJson.code);
        var c = countBackup(backupObj);
        var summaryTxt = meta && meta.folderName
            ? ('Folder <strong>' + meta.folderName.replace(/</g, '&lt;') + '</strong> (' + c.questionBookmarks + ' bookmark' + (c.questionBookmarks === 1 ? '' : 's') + ')')
            : (c.questionBookmarks + ' question bookmark(s), ' + c.testBookmarks + ' test bookmark(s), ' + c.attempts + ' attempt(s), ' + c.history + ' study session(s)');

        if (body) {
            var hasNativeShare = Boolean(navigator.share);
            body.innerHTML =
                '<p>' + summaryTxt + '</p>' +
                '<div class="quizzy-share-url-row">' +
                    '<input type="text" id="quizzyShareUrlInput" readonly value="' + shareUrl.replace(/"/g, '&quot;') + '" onclick="this.select()">' +
                '</div>' +
                '<div class="quizzy-share-meta">⏳ Link automatically expires in <strong>1 hour</strong>. Opening it merges cleanly without wiping existing bookmarks.</div>' +
                '<div class="quizzy-link-modal-actions">' +
                    '<button type="button" class="btn btn-primary" id="quizzyShareCopyBtn" onclick="copyShareModalInput()">📋 Copy Link</button>' +
                    (hasNativeShare ? '<button type="button" class="btn btn-ghost" onclick="nativeShareQuizzyLink()">📤 Share</button>' : '') +
                    '<button type="button" class="btn btn-ghost" onclick="closeQuizzyLinkModal()">Done</button>' +
                '</div>';
            copyShareModalInput();
        }
    } catch (err) {
        if (body) {
            var msg = (err && err.message) ? err.message : 'Could not create share link.';
            body.innerHTML =
                '<p style="color:var(--error);">' + msg.replace(/</g, '&lt;') + '</p>' +
                '<div class="quizzy-link-modal-actions"><button type="button" class="btn btn-primary" onclick="closeQuizzyLinkModal()">Close</button></div>';
        }
    }
}
window.shareQuizzyBackupPayload = shareQuizzyBackupPayload;

function shareQuizzyDataLink() {
    closeDataPanel();
    var launch = function (backup) {
        shareQuizzyBackupPayload(backup, { scope: 'full', label: 'Full Backup' });
    };
    buildFullBackupAsync().then(launch).catch(function () {
        launch(buildBackup());
    });
}
window.shareQuizzyDataLink = shareQuizzyDataLink;

async function importShareCode(rawCode, opts) {
    var code = extractShareCodeFromInput(rawCode);
    if (!/^[A-Za-z0-9_-]{8,32}$/.test(code)) {
        if (opts && opts.fromDataPanel) setDataStatus('err', 'Please paste a valid Quizzy share link or code.');
        return;
    }

    var overlay = ensureQuizzyLinkModal();
    var title = document.getElementById('quizzyLinkModalTitle');
    var body = document.getElementById('quizzyLinkModalBody');
    if (title) title.textContent = '📥 Importing Shared Data';
    if (body) body.innerHTML = '<p>Downloading shared data and merging into IndexedDB…</p>';
    overlay.classList.add('active');

    try {
        var resp = await fetch(QUIZZY_SHARE_WORKER_URL + '/share?code=' + encodeURIComponent(code));
        var envelope = await resp.json().catch(function () { return null; });
        if (!resp.ok || !envelope) {
            throw new Error((envelope && envelope.error) || 'Share link expired or not found (links last 1 hour).');
        }

        var decoded = await decodeShareEnvelope(envelope);
        var stats = await mergeBackupIntoVaultAndStorage(decoded, 'merge');
        var folderName = decoded && decoded.meta && decoded.meta.folderName ? decoded.meta.folderName : '';

        if (typeof renderBookmarkManager === 'function') {
            try { renderBookmarkManager(); } catch (e) {}
        }

        var parts = [];
        if (stats.addedBookmarks > 0) parts.push('<strong>+' + stats.addedBookmarks + '</strong> new bookmark' + (stats.addedBookmarks === 1 ? '' : 's'));
        if (stats.addedTestBookmarks > 0) parts.push('<strong>+' + stats.addedTestBookmarks + '</strong> test bookmark' + (stats.addedTestBookmarks === 1 ? '' : 's'));
        if (stats.addedAttempts > 0) parts.push('<strong>+' + stats.addedAttempts + '</strong> attempt' + (stats.addedAttempts === 1 ? '' : 's'));
        if (stats.addedHistory > 0) parts.push('<strong>+' + stats.addedHistory + '</strong> study session' + (stats.addedHistory === 1 ? '' : 's'));

        var summaryLine = parts.length > 0
            ? ('Added ' + parts.join(', ') + ' safely to IndexedDB &amp; local storage.')
            : 'Everything in this link was already saved on this device (0 duplicates added).';
        if (stats.storageQuotaTrimmed) {
            summaryLine += '<br><span class="quizzy-share-meta">Full >5 MB dataset preserved in IndexedDB Vault.</span>';
        }
        var folderHeading = folderName
            ? ('<p>Folder merged: <strong>' + folderName.replace(/</g, '&lt;') + '</strong></p>')
            : '';

        if (title) title.textContent = '✓ Shared Data Merged';
        if (body) {
            var isBookmarksPage = (window.location.pathname || '').toLowerCase().indexOf('bookmarks') !== -1;
            body.innerHTML =
                folderHeading +
                '<p>' + summaryLine + '</p>' +
                '<div class="quizzy-link-modal-actions">' +
                    (!isBookmarksPage ? '<a href="bookmarks/" class="btn btn-primary" style="text-align:center;">🔖 Open Bookmarks</a>' : '') +
                    '<button type="button" class="btn btn-ghost" onclick="closeQuizzyLinkModal()">Done</button>' +
                '</div>';
        }
    } catch (err) {
        if (title) title.textContent = '⚠️ Share Link Unavailable';
        if (body) {
            var msg = (err && err.message) ? err.message : 'Could not fetch shared data.';
            body.innerHTML =
                '<p style="color:var(--error);">' + msg.replace(/</g, '&lt;') + '</p>' +
                '<div class="quizzy-link-modal-actions"><button type="button" class="btn btn-primary" onclick="closeQuizzyLinkModal()">Close</button></div>';
        }
    }
}
window.importShareCode = importShareCode;

function importQuizzyFromLinkInput() {
    var inp = document.getElementById('dataShareLinkInput');
    var code = extractShareCodeFromInput(inp ? inp.value : '');
    if (!code) {
        setDataStatus('err', 'Paste a Quizzy share link or code first.');
        return;
    }
    closeDataPanel();
    importShareCode(code, { fromDataPanel: true });
}
window.importQuizzyFromLinkInput = importQuizzyFromLinkInput;

/**
 * Detects ?import=<code> on load, strips it cleanly from the URL bar with
 * history.replaceState, fetches the shared payload, and deduplicates/merges it.
 */
function handleUrlImportOnLoad() {
    try {
        var params = new URLSearchParams(window.location.search || '');
        var code = params.get('import');
        if (!code) return;

        params.delete('import');
        var qs = params.toString();
        var cleanPath = window.location.pathname === '/index.html' ? '/' : window.location.pathname;
        var cleanUrl = cleanPath + (qs ? ('?' + qs) : '') + (window.location.hash || '');
        try { window.history.replaceState(window.history.state, '', cleanUrl); } catch (e) {}

        importShareCode(code, { autoOpen: true });
    } catch (e) {}
}

/* ==================== 9. ANONYMOUS BROWSER / DEVICE TELEMETRY ====================
   Sends at most 1 lightweight ping per 24 hours per browser (throttled via
   localStorage) to the existing Cloudflare Worker (/visit) so KV write limits
   are protected while tracking unique browsers, phone models, OS, and browser. */
var QUIZZY_VISIT_ID_KEY = 'quizzy-vid';
var QUIZZY_VISIT_PING_KEY = 'quizzy-vping';
var QUIZZY_VISIT_PING_TTL_MS = 24 * 60 * 60 * 1000;

function getOrCreateQuizzyVisitorId() {
    try {
        var existing = localStorage.getItem(QUIZZY_VISIT_ID_KEY);
        if (existing && /^[A-Za-z0-9_-]{6,64}$/.test(existing)) return existing;
        var vid = '';
        if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
            vid = 'v_' + crypto.randomUUID().replace(/-/g, '').slice(0, 20);
        } else {
            vid = 'v_' + Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
        }
        localStorage.setItem(QUIZZY_VISIT_ID_KEY, vid);
        return vid;
    } catch (e) {
        return 'v_' + Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
    }
}

function parseQuizzyUserAgentFallback() {
    var ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
    var maxTouch = (typeof navigator !== 'undefined' && navigator.maxTouchPoints) ? navigator.maxTouchPoints : 0;

    var dt = 'Desktop';
    if (/iPad|Tablet|PlayBook|Silk/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua)) || (/Macintosh/i.test(ua) && maxTouch > 1)) {
        dt = 'Tablet';
    } else if (/Mobi|iPhone|iPod|Android.*Mobile|Windows Phone/i.test(ua)) {
        dt = 'Mobile';
    }

    var os = 'Unknown';
    var mdl = '';
    var m;
    if (/iPhone/i.test(ua)) {
        m = ua.match(/OS (\d+[_\d]*)/i);
        os = 'iOS' + (m ? ' ' + m[1].replace(/_/g, '.') : '');
        mdl = 'iPhone';
    } else if (/iPad/i.test(ua) || (/Macintosh/i.test(ua) && maxTouch > 1)) {
        m = ua.match(/OS (\d+[_\d]*)/i);
        os = 'iPadOS' + (m ? ' ' + m[1].replace(/_/g, '.') : '');
        mdl = 'iPad';
    } else if ((m = ua.match(/Android\s*([0-9.]+)?/i))) {
        os = 'Android' + (m[1] ? ' ' + m[1] : '');
        var dm = ua.match(/Android[^;]*;\s*([^;)]+?)(?:\s+Build\/|\))/i);
        if (dm && dm[1]) {
            var cand = dm[1].trim();
            if (cand && cand !== 'K' && !/^(Linux|U|wv)$/i.test(cand)) mdl = cand;
        }
    } else if (/Windows NT 10\.0/i.test(ua)) {
        os = 'Windows 10/11';
        mdl = 'Windows PC';
    } else if (/Windows NT/i.test(ua)) {
        os = 'Windows';
        mdl = 'Windows PC';
    } else if (/CrOS/i.test(ua)) {
        os = 'ChromeOS';
        mdl = 'Chromebook';
    } else if (/Mac OS X/i.test(ua)) {
        os = 'macOS';
        mdl = 'Mac';
    } else if (/Linux/i.test(ua)) {
        os = 'Linux';
        mdl = 'Linux PC';
    }

    var br = 'Browser';
    if ((m = ua.match(/SamsungBrowser\/(\d+)/i))) br = 'Samsung Internet ' + m[1];
    else if ((m = ua.match(/Edg(?:A|iOS)?\/(\d+)/i))) br = 'Edge ' + m[1];
    else if ((m = ua.match(/OPR\/(\d+)/i))) br = 'Opera ' + m[1];
    else if ((m = ua.match(/CriOS\/(\d+)/i))) br = 'Chrome iOS ' + m[1];
    else if ((m = ua.match(/FxiOS\/(\d+)/i))) br = 'Firefox iOS ' + m[1];
    else if ((m = ua.match(/Firefox\/(\d+)/i))) br = 'Firefox ' + m[1];
    else if ((m = ua.match(/Chrome\/(\d+)/i))) {
        var isBrave = (typeof navigator !== 'undefined' && navigator.brave && typeof navigator.brave.isBrave === 'function');
        br = (isBrave ? 'Brave ' : 'Chrome ') + m[1];
    } else if (/Safari/i.test(ua) && (m = ua.match(/Version\/(\d+)/i))) {
        br = 'Safari ' + m[1];
    }

    return { dt: dt, os: os, mdl: mdl, br: br };
}

async function collectQuizzyDeviceMeta() {
    var base = parseQuizzyUserAgentFallback();
    try {
        if (typeof navigator !== 'undefined' && navigator.userAgentData) {
            if (navigator.userAgentData.mobile && base.dt === 'Desktop') base.dt = 'Mobile';
            if (typeof navigator.userAgentData.getHighEntropyValues === 'function') {
                var hev = await Promise.race([
                    navigator.userAgentData.getHighEntropyValues(['model', 'platform', 'platformVersion']),
                    new Promise(function (res) { setTimeout(function () { res(null); }, 450); })
                ]);
                if (hev) {
                    if (hev.model && String(hev.model).trim()) {
                        base.mdl = String(hev.model).trim();
                    }
                    if (hev.platform) {
                        var pv = hev.platformVersion ? String(hev.platformVersion).split('.')[0] : '';
                        if (hev.platform === 'Windows' && pv) {
                            base.os = (parseInt(pv, 10) >= 13) ? 'Windows 11' : 'Windows 10';
                        } else if (pv && pv !== '0') {
                            base.os = hev.platform + ' ' + pv;
                        } else {
                            base.os = hev.platform;
                        }
                    }
                }
            }
        }
    } catch (e) {}

    var scr = '';
    try {
        if (typeof screen !== 'undefined' && screen.width && screen.height) {
            scr = screen.width + 'x' + screen.height;
        }
    } catch (e) {}

    var pwa = isQuizzyPwaMode() ? 1 : 0;

    var tz = '';
    try {
        tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    } catch (e) {}

    return {
        vid: getOrCreateQuizzyVisitorId(),
        dt: base.dt,
        mdl: base.mdl || base.dt,
        os: base.os,
        br: base.br,
        scr: scr,
        pwa: pwa,
        tz: tz,
        host: (typeof location !== 'undefined' && location.hostname) ? location.hostname : ''
    };
}

async function reportQuizzyVisit(force) {
    try {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
        if (typeof location !== 'undefined') {
            var proto = location.protocol || '';
            var host = (location.hostname || '').toLowerCase();
            if (!force && (proto === 'file:' || host === 'localhost' || host === '127.0.0.1' || host === '')) {
                return false;
            }
        }

        var meta = await collectQuizzyDeviceMeta();
        if (!force) {
            try {
                var lastRaw = localStorage.getItem(QUIZZY_VISIT_PING_KEY);
                if (lastRaw) {
                    var last = JSON.parse(lastRaw);
                    var fresh = last && typeof last.at === 'number' && (Date.now() - last.at) < QUIZZY_VISIT_PING_TTL_MS;
                    var sameShape = last && last.pwa === meta.pwa && last.mdl === meta.mdl;
                    if (fresh && sameShape) return false;
                }
            } catch (e) {}
        }

        var resp = await fetch(QUIZZY_SHARE_WORKER_URL + '/visit', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(meta),
            keepalive: true
        });
        if (resp && resp.ok) {
            try {
                localStorage.setItem(QUIZZY_VISIT_PING_KEY, JSON.stringify({
                    at: Date.now(),
                    pwa: meta.pwa,
                    mdl: meta.mdl
                }));
            } catch (e) {}
            return true;
        }
    } catch (e) {}
    return false;
}

function scheduleQuizzyVisitPing() {
    setTimeout(function () { reportQuizzyVisit(false); }, 1500);
}
window.reportQuizzyVisit = reportQuizzyVisit;


