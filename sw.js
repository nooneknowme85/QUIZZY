// ==================== SERVICE WORKER ====================
// Bump this on every deploy — same-origin files are served cache-first, so a
// stale version here means returning visitors keep the old CSS/JS.
const CACHE_VERSION = 'quizzy-v61';
const APP_SHELL_CACHE = `${CACHE_VERSION}-shell`;
const CDN_CACHE = `${CACHE_VERSION}-cdn`;

async function getOfflineImageFromDB(url) {
    try {
        if (typeof indexedDB === 'undefined') return null;
        // Never create a schema-less QuizzyOfflineDB from the Service Worker before
        // quiz-offline.js initializes its object stores.
        if (typeof indexedDB.databases === 'function') {
            const dbs = await indexedDB.databases();
            if (!dbs || !dbs.some(d => d && d.name === 'QuizzyOfflineDB')) {
                return null;
            }
        }
        return await new Promise((resolve) => {
            try {
                const req = indexedDB.open('QuizzyOfflineDB');
                req.onerror = () => resolve(null);
                req.onblocked = () => resolve(null);
                req.onupgradeneeded = (ev) => {
                    try { ev.target.transaction.abort(); } catch (e) {}
                    resolve(null);
                };
                req.onsuccess = (ev) => {
                    const db = ev.target.result;
                    if (!db.objectStoreNames.contains('images')) {
                        try { db.close(); } catch (e) {}
                        resolve(null);
                        return;
                    }
                    try {
                        const tx = db.transaction('images', 'readonly');
                        const getReq = tx.objectStore('images').get(url);
                        getReq.onsuccess = () => {
                            const rec = getReq.result;
                            resolve(rec && rec.blob ? rec.blob : null);
                        };
                        getReq.onerror = () => resolve(null);
                        tx.oncomplete = () => { try { db.close(); } catch (e) {} };
                        tx.onerror = () => { try { db.close(); } catch (e) {} };
                        tx.onabort = () => { try { db.close(); } catch (e) {} };
                    } catch (err) {
                        try { db.close(); } catch (e) {}
                        resolve(null);
                    }
                };
            } catch (e) {
                resolve(null);
            }
        });
    } catch (e) {
        return null;
    }
}

const APP_SHELL_FILES = [
    './',
    './index.html',
    './manifest.json',
    './question-cafe.html',
    './question-cafe/',
    './question-cafe/index.html',
    './test-cafe.html',
    './test-cafe/',
    './test-cafe/index.html',
    './notes-cafe.html',
    './notes-cafe/',
    './notes-cafe/index.html',
    './about.html',
    './about/',
    './about/index.html',
    './contact.html',
    './contact/',
    './contact/index.html',
    './privacy.html',
    './privacy/',
    './privacy/index.html',
    './bookmarks.html',
    './bookmarks/',
    './bookmarks/index.html',
    './downloads.html',
    './downloads/',
    './downloads/index.html',
    './test-bookmarks.html',
    './test-bookmarks/',
    './test-bookmarks/index.html',
    './style.css',
    './quiz-core.css',
    './quiz-components.css',
    './quiz-pdf-export.css',
    './test-cafe.css',
    './notes-cafe.css',
    './app-shell.js',
    './quiz-core.js',
    './quiz-auth-client.js',
    './quiz-pdf-export.js',
    './quiz-acrolly-render.js',
    './quiz-pyqhub-render.js',
    './quiz-nav.js',
    './quiz-screens.js',
    './quiz-render.js',
    './quiz-test.js',
    './quiz-interact.js',
    './quiz-review.js',
    './quiz-bookmarks.js',
    './quiz-offline.js',
    './quiz-custom-test.js',
    './quiz-history.js',
    './notes-cafe.js',
    './test-engine.js',
    './test-history.js',
    './test-bookmarks.js',
    './test-ui.js',
    './data/manifest.json',
    './data/test-manifest.json',
    './data/notes-manifest.json',
    './data/pretty-ncert.json',
    './vendor/pdf.min.js',
    './vendor/pdf.worker.min.js',
    './icons/icon-512x512.png',
    './icons/quizzy-logo.svg'
];

const CDN_URLS = [
    'https://cdn.jsdelivr.net/npm/mathjax@3/es5/tex-mml-chtml.js',
    'https://cdn.jsdelivr.net/npm/mathjax@3/es5/output/chtml/fonts/woff-v2/MathJax_Main-Regular.woff',
    'https://cdn.jsdelivr.net/npm/mathjax@3/es5/output/chtml/fonts/woff-v2/MathJax_Main-Bold.woff',
    'https://cdn.jsdelivr.net/npm/mathjax@3/es5/output/chtml/fonts/woff-v2/MathJax_Main-Italic.woff',
    'https://cdn.jsdelivr.net/npm/mathjax@3/es5/output/chtml/fonts/woff-v2/MathJax_Math-Italic.woff',
    'https://cdn.jsdelivr.net/npm/mathjax@3/es5/output/chtml/fonts/woff-v2/MathJax_Math-BoldItalic.woff',
    'https://cdn.jsdelivr.net/npm/mathjax@3/es5/output/chtml/fonts/woff-v2/MathJax_Size1-Regular.woff',
    'https://cdn.jsdelivr.net/npm/mathjax@3/es5/output/chtml/fonts/woff-v2/MathJax_Size2-Regular.woff',
    'https://cdn.jsdelivr.net/npm/mathjax@3/es5/output/chtml/fonts/woff-v2/MathJax_AMS-Regular.woff',
    'https://cdn.jsdelivr.net/npm/mathjax@3/es5/input/tex/extensions/noerrors.js',
    'https://cdn.jsdelivr.net/npm/mathjax@3/es5/input/tex/extensions/mhchem.js',
    'https://cdn.jsdelivr.net/npm/mathjax@3/es5/input/tex/extensions/cancel.js',
    'https://cdn.jsdelivr.net/npm/mathjax@3/es5/input/tex/extensions/enclose.js',
    'https://cdn.jsdelivr.net/npm/smiles-drawer@2.4.1/dist/smiles-drawer.min.js'
];

// Install: cache app shell & math typesetting bundle
self.addEventListener('install', (e) => {
    e.waitUntil(
        Promise.all([
            caches.open(APP_SHELL_CACHE).then(cache => {
                const reloadReqs = APP_SHELL_FILES.map(url => new Request(url, { cache: 'reload' }));
                return cache.addAll(reloadReqs).catch(err => {
                    console.warn('Some shell files failed to cache:', err);
                    return Promise.allSettled(
                        reloadReqs.map(req => cache.add(req).catch(() => null))
                    );
                });
            }),
            caches.open(CDN_CACHE).then(cdnCache => {
                return Promise.allSettled(
                    CDN_URLS.map(url => cdnCache.add(url).catch(() => null))
                );
            })
        ]).then(() => {
            // Skip waiting automatically only on initial install; updates wait for user confirmation
            if (!self.registration || !self.registration.active) {
                return self.skipWaiting();
            }
        })
    );
});

async function forceRefreshAppShellCache() {
    const cache = await caches.open(APP_SHELL_CACHE);
    const extraDataUrls = [];
    try {
        const existingReqs = await cache.keys();
        existingReqs.forEach(req => {
            try {
                const u = new URL(req.url);
                if (u.origin === self.location.origin && u.pathname.includes('/data/') && u.pathname.endsWith('.json')) {
                    extraDataUrls.push(req.url);
                }
            } catch (err) {}
        });
    } catch (err) {}

    const targets = Array.from(new Set([...APP_SHELL_FILES, ...extraDataUrls]));
    let updatedCount = 0;
    const results = await Promise.allSettled(targets.map(async (url) => {
        const req = new Request(url, { cache: 'reload' });
        const resp = await fetch(req);
        if (resp && resp.ok && !resp.redirected) {
            await cache.put(url, resp);
            updatedCount++;
        }
    }));
    return { ok: true, updatedCount, total: results.length, version: CACHE_VERSION };
}

self.addEventListener('message', (e) => {
    if (!e.data) return;
    if (e.data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    } else if (e.data.type === 'GET_VERSION' && e.ports && e.ports[0]) {
        e.ports[0].postMessage({ version: CACHE_VERSION });
    } else if (e.data.type === 'FORCE_REFRESH_SHELL') {
        const port = e.ports && e.ports[0];
        const task = forceRefreshAppShellCache()
            .then(info => { if (port) port.postMessage(info); })
            .catch(err => { if (port) port.postMessage({ ok: false, error: err && err.message ? err.message : 'Refresh failed' }); });
        if (typeof e.waitUntil === 'function') e.waitUntil(task);
    }
});

// Activate: clean old caches
self.addEventListener('activate', (e) => {
    e.waitUntil(
        caches.keys().then(keys => {
            return Promise.all(
                keys.filter(key => key !== APP_SHELL_CACHE && key !== CDN_CACHE)
                    .map(key => caches.delete(key))
            );
        }).then(() => self.clients.claim())
    );
});

// Fetch: strategy based on request type
self.addEventListener('fetch', (e) => {
    if (e.request.method !== 'GET') return;
    const url = new URL(e.request.url);
    if (url.hostname.endsWith('.workers.dev')) return;
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/admin') || url.pathname.startsWith('/auth')) return;

    // CDN resources: cache-first with network fallback
    if (url.hostname === 'cdn.jsdelivr.net') {
        e.respondWith(
            caches.open(CDN_CACHE).then(cache => {
                return cache.match(e.request).then(cached => {
                    if (cached) return cached;
                    return fetch(e.request).then(resp => {
                        if (resp.ok) cache.put(e.request, resp.clone());
                        return resp;
                    });
                });
            }).catch(() => caches.match(e.request))
        );
        return;
    }

    // Data JSON files: network-first with cache fallback. ignoreSearch keeps the
    // fallback working even if a caller appends a cache-busting query string.
    if (url.pathname.includes('/data/') && url.pathname.endsWith('.json')) {
        e.respondWith(
            fetch(e.request).then(resp => {
                if (resp.ok) {
                    const clone = resp.clone();
                    caches.open(APP_SHELL_CACHE).then(cache => cache.put(e.request, clone));
                }
                return resp;
            }).catch(() => caches.match(e.request, { ignoreSearch: true }))
        );
        return;
    }

    // Image URLs (S3, CloudFront, Allen CDN, Cloudinary, ibb, etc.): cache-first with network fallback
    if (
        e.request.destination === 'image' ||
        url.hostname.includes('s3') ||
        url.hostname.includes('amazonaws.com') ||
        url.hostname.includes('cloudfront.net') ||
        url.hostname.includes('allen') ||
        url.hostname.includes('cloudinary') ||
        url.hostname.includes('ibb.co') ||
        url.hostname.includes('googleusercontent.com') ||
        /\.(png|jpg|jpeg|gif|webp|svg)($|\?)/i.test(url.pathname)
    ) {
        e.respondWith(
            caches.open(CDN_CACHE).then(cache => {
                return cache.match(e.request, { ignoreSearch: true }).then(cached => {
                    if (cached && cached.type !== 'opaque') return cached;
                    if (cached && cached.type === 'opaque') {
                        try { cache.delete(e.request, { ignoreSearch: true }); } catch (err) {}
                    }
                    return getOfflineImageFromDB(e.request.url).then(async blob => {
                        if (blob) {
                            return new Response(blob, {
                                status: 200,
                                headers: {
                                    'Content-Type': blob.type || 'image/png',
                                    'Cache-Control': 'max-age=31536000'
                                }
                            });
                        }
                        if (url.origin === self.location.origin) {
                            const shellImg = await caches.open(APP_SHELL_CACHE).then(sc => sc.match(e.request, { ignoreSearch: true }));
                            if (shellImg) return shellImg;
                        }
                        return fetch(e.request).then(resp => {
                            // Never store opaque (no-cors, status 0) responses in CacheStorage:
                            // Chrome pads each opaque entry by ~7-14 MB in quota estimates.
                            if (resp && resp.ok && resp.type !== 'opaque') {
                                try { cache.put(e.request, resp.clone()); } catch (err) {}
                            }
                            return resp;
                        }).catch(async () => {
                            if (url.origin === self.location.origin) {
                                const shellImg = await caches.match(e.request, { ignoreSearch: true });
                                if (shellImg) return shellImg;
                            }
                            return new Response('', { status: 404, statusText: 'Offline' });
                        });
                    });
                });
            }).catch(() => caches.match(e.request, { ignoreSearch: true }))
        );
        return;
    }

    // App shell files: cache-first with network fallback
    if (url.origin === self.location.origin) {
        e.respondWith(
            caches.match(e.request, { ignoreSearch: true }).then(cached => {
                if (cached) return cached;
                return fetch(e.request).then(resp => {
                    if (resp && resp.ok && !resp.redirected) {
                        const clone = resp.clone();
                        caches.open(APP_SHELL_CACHE).then(cache => cache.put(e.request, clone));
                    }
                    return resp;
                });
            }).catch(async () => {
                // Route-aware offline fallback so clean directory URLs resolve to their own page
                if (e.request.mode === 'navigate') {
                    return (await getOfflineNavigationResponse(url.pathname)) || Response.error();
                }
                return Response.error();
            })
        );
        return;
    }

    // Default: network-first
    e.respondWith(
        fetch(e.request).catch(() => caches.match(e.request))
    );
});

const OFFLINE_ROUTE_FALLBACKS = [
    ['question-cafe', ['./question-cafe/', './question-cafe/index.html', './question-cafe.html']],
    ['test-bookmarks', ['./test-bookmarks/', './test-bookmarks/index.html', './test-bookmarks.html']],
    ['bookmarks', ['./bookmarks/', './bookmarks/index.html', './bookmarks.html']],
    ['test-cafe', ['./test-cafe/', './test-cafe/index.html', './test-cafe.html']],
    ['notes-cafe', ['./notes-cafe/', './notes-cafe/index.html', './notes-cafe.html']],
    ['downloads', ['./downloads/', './downloads/index.html', './downloads.html']],
    ['about', ['./about/', './about/index.html', './about.html']],
    ['contact', ['./contact/', './contact/index.html', './contact.html']],
    ['privacy', ['./privacy/', './privacy/index.html', './privacy.html']]
];

async function matchFirstCached(candidates) {
    for (const candidate of candidates) {
        const match = await caches.match(candidate, { ignoreSearch: true });
        if (match) return match;
    }
    return null;
}

async function getOfflineNavigationResponse(pathname) {
    const cleanPath = (pathname || '').replace(/\/+$/, '').toLowerCase();
    for (const [slug, candidates] of OFFLINE_ROUTE_FALLBACKS) {
        if (
            cleanPath.endsWith('/' + slug) ||
            cleanPath.endsWith('/' + slug + '.html') ||
            cleanPath.endsWith('/' + slug + '/index.html')
        ) {
            const matched = await matchFirstCached(candidates);
            if (matched) return matched;
        }
    }
    return await matchFirstCached(['./', './index.html', './question-cafe/', './question-cafe.html']);
}
