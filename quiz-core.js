// ==================== DATA CONFIG ====================
// subjects are now handled via manifest.json
let currentDirectory = []; // Breadcrumb navigation stack
let manifestRoot = null; // Root manifest node

// ==================== STATE ====================
let currentSubject = null;
let currentChapter = null;
let currentMode = null; 
let questions = [];
let topics = [];
let currentQIndex = 0;
let userAnswers = {};
let isGridOpen = false;
let isBookmarkSession = false;
let selectedTopics = [];
let subjectData = null; 
let topicQuestionCounts = {}; 
let currentFileName = null; // Currently loaded file name
let loadedFiles = {}; // Cache of loaded & normalized file data

let testStartTime = null;
let testSubmitted = false; // gates correct/wrong grid coloring so a live test never leaks answers
let testTimerInterval = null;
let testTimeLimit = 30 * 60; 
let testQuestionCount = 10; 
let reviewFilter = 'all';

// Bilingual Language State ('en' or 'hi')
let currentLanguage = 'en';
try {
    const savedLang = localStorage.getItem('quizzy-language');
    if (savedLang === 'hi' || savedLang === 'en') currentLanguage = savedLang;
} catch (e) { /* ignore */ }

function updateHeaderLangPills() {
    const hasHi = typeof questions !== 'undefined' && questions && questions.some(q => q.translations && q.translations.hi);
    ['headerLangPills', 'fullHeaderLangPills', 'testHeaderLangPills'].forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            el.style.display = hasHi ? 'inline-flex' : 'none';
        }
    });
    document.querySelectorAll('.header-lang-pill').forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-lang') === currentLanguage);
    });
}
window.updateHeaderLangPills = updateHeaderLangPills;

function setQuizLanguage(lang) {
    if (lang !== 'en' && lang !== 'hi') return;
    currentLanguage = lang;
    try { localStorage.setItem('quizzy-language', currentLanguage); } catch (e) { /* ignore */ }
    updateHeaderLangPills();
    const activeScreen = document.querySelector('.screen.active');
    const screenId = activeScreen ? activeScreen.id : '';
    if (screenId === 'screenFullQuiz' && typeof renderFullQuiz === 'function') {
        renderFullQuiz();
    } else if (screenId === 'screenTestMode' && typeof renderTestMode === 'function') {
        renderTestMode();
    } else if (screenId === 'screenReview' && typeof renderReview === 'function') {
        renderReview();
    } else if (screenId === 'screenBookmarks' && typeof renderBookmarks === 'function') {
        renderBookmarks();
    } else if (typeof renderQuestion === 'function') {
        renderQuestion();
    }
    if (typeof renderQuestionGrid === 'function') {
        renderQuestionGrid();
    }
}

function toggleQuestionLanguage() {
    setQuizLanguage(currentLanguage === 'en' ? 'hi' : 'en');
}

// ==================== UTILS ====================
function escapeHtml(text) {
    if (!text) return '';
    if (typeof document !== 'undefined') {
        const div = document.createElement('div');
        div.textContent = String(text);
        return div.innerHTML;
    }
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function escapeHtmlAttr(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

/**
 * resolveImageUrl(src)
 * Returns trimmed image URL string.
 */
function resolveImageUrl(src) {
    if (!src) return '';
    return String(src).trim();
}
if (typeof window !== 'undefined') window.resolveImageUrl = resolveImageUrl;

/**
 * safeHtml(text)
 * Cleans and formats question bodies, options, and explanations.
 * - Resolves image URLs
 * - Extracts LaTeX from <img alt="...">
 * - Fixes rogue $ around tags and common words
 * - Normalizes nested minus in superscripts ({$-$1} -> {-1})
 * - Converts markdown headers and bold/italic
 * - Protects math blocks ($$, \[\], \(\), and inline $)
 * - Preserves HTML formatting without KaTeX error pollution
 */
function safeHtml(text) {
    if (!text) return '';
    let s = String(text);

    // -1. Convert OOXML / Word MathML namespace tags (<m:omath>, <m:r>, <m:ssup> …)
    //     into LaTeX before any other processing. These appear when questions are
    //     exported from MS Word / OOXML and not yet converted to LaTeX.
    if (s.includes('<m:omath') || s.includes('&lt;m:omath')) {
        // Decode HTML-entity-encoded OOXML if needed
        if (s.includes('&lt;m:omath')) {
            s = s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
        }
        // Inner helper: strip all XML tags from a fragment and return plain text
        function ooExtract(xml) {
            return (xml || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
        }
        // Convert each <m:omath>...</m:omath> block to \(...\)
        s = s.replace(/<m:omath[^>]*>([\s\S]*?)<\/m:omath>/gi, function(_, inner) {
            var latex = inner;
            // Superscript:  <m:sSup><m:e>base</m:e><m:sup>exp</m:sup></m:sSup>
            latex = latex.replace(/<m:sSup[^>]*>([\s\S]*?)<\/m:sSup>/gi, function(__, c) {
                var base = (c.match(/<m:e[^>]*>([\s\S]*?)<\/m:e>/i) || [])[1] || '';
                var sup  = (c.match(/<m:sup[^>]*>([\s\S]*?)<\/m:sup>/i) || [])[1] || '';
                return ooExtract(base) + '^{' + ooExtract(sup) + '}';
            });
            // Subscript:  <m:sSub>
            latex = latex.replace(/<m:sSub[^>]*>([\s\S]*?)<\/m:sSub>/gi, function(__, c) {
                var base = (c.match(/<m:e[^>]*>([\s\S]*?)<\/m:e>/i) || [])[1] || '';
                var sub  = (c.match(/<m:sub[^>]*>([\s\S]*?)<\/m:sub>/i) || [])[1] || '';
                return ooExtract(base) + '_{' + ooExtract(sub) + '}';
            });
            // SubSup
            latex = latex.replace(/<m:sSubSup[^>]*>([\s\S]*?)<\/m:sSubSup>/gi, function(__, c) {
                var base = (c.match(/<m:e[^>]*>([\s\S]*?)<\/m:e>/i) || [])[1] || '';
                var sub  = (c.match(/<m:sub[^>]*>([\s\S]*?)<\/m:sub>/i) || [])[1] || '';
                var sup  = (c.match(/<m:sup[^>]*>([\s\S]*?)<\/m:sup>/i) || [])[1] || '';
                return ooExtract(base) + '_{' + ooExtract(sub) + '}^{' + ooExtract(sup) + '}';
            });
            // Fraction:  <m:f><m:num>...</m:num><m:den>...</m:den></m:f>
            latex = latex.replace(/<m:f[^>]*>([\s\S]*?)<\/m:f>/gi, function(__, c) {
                var num = (c.match(/<m:num[^>]*>([\s\S]*?)<\/m:num>/i) || [])[1] || '';
                var den = (c.match(/<m:den[^>]*>([\s\S]*?)<\/m:den>/i) || [])[1] || '';
                return '\\frac{' + ooExtract(num) + '}{' + ooExtract(den) + '}';
            });
            // Square root:  <m:rad>
            latex = latex.replace(/<m:rad[^>]*>([\s\S]*?)<\/m:rad>/gi, function(__, c) {
                var e = (c.match(/<m:e[^>]*>([\s\S]*?)<\/m:e>/i) || [])[1] || '';
                return '\\sqrt{' + ooExtract(e) + '}';
            });
            // Strip any remaining m: namespace tags, keeping their text content
            latex = latex.replace(/<\/?m:[a-zA-Z]+[^>]*>/g, '');
            return '\\(' + latex.replace(/\s+/g, ' ').trim() + '\\)';
        });
        // Strip any leftover m: namespace tags outside <m:omath>
        s = s.replace(/<\/?m:[a-zA-Z]+[^>]*>/g, '');
    }

    // 0. Clean up triple-escaped JSON artifacts and excessive backslashes
    if (s.includes('\\\\\\\"')) s = s.replace(/\\\\\\"/g, '"');
    if (s.includes('\\\\\"')) s = s.replace(/\\\\"/g, '"');
    s = s.replace(/\\\\([a-zA-Z]+)/g, '\\$1');

    // 0.1. Fix nested minus signs in superscripts (e.g. s^{$-$1} -> s^{-1})
    s = s.replace(/\{\s*\$\s*-\s*\$\s*([0-9]+)\s*\}/g, '{-$1}');
    s = s.replace(/\$\s*-\s*\$/g, '-');
    s = s.replace(/\{\s*-\s*\$\s*([0-9]+)\s*\}/g, '{-$1}');

    // 0.2. Extract LaTeX from <img alt="..."> (handles World B formulas trapped in image tags)
    s = s.replace(/<img[^>]+alt="([\\$][^"]+)"[^>]*\/?>/gi, (match, alt) => {
        let cleanLatex = alt.replace(/\\\\/g, '\\').trim();
        if (cleanLatex.startsWith('$') && cleanLatex.endsWith('$')) return cleanLatex;
        return `$${cleanLatex}$`;
    });

    // 0.3. Protect all math blocks ($$, \[\], \(\), and inline $) BEFORE any tag/markdown manipulation!
    const mathTokens = [];
    s = s.replace(/(\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|\$[^$\n]+?\$)/g, (match) => {
        let clean = match.replace(/<br\s*\/?>/gi, ' ');
        // If a $$...$$ block is single-line without multiline environments, treat as inline \(...\)
        if (clean.startsWith('$$') && clean.endsWith('$$') && !clean.includes('\n') && !clean.includes('\\begin{') && !clean.includes('\\\\')) {
            clean = '\\(' + clean.slice(2, -2).trim() + '\\)';
        }
        const token = `QQQMATHTOKEN${mathTokens.length}QQQ`;
        mathTokens.push(clean);
        return token;
    });

    // 0.4. Clean rogue isolated dollars around empty block containers and standard keywords
    s = s.replace(/\$\s*(Match|Assume|Which|Choose|Select|Following|Given|Statement|Assertion|Reason)\s*\$/gi, '$1');

    // 0.5. Clean broken markdown bold closing
    s = s.replace(/\*\*([^*<]+)<\/strong>/gi, '<strong>$1</strong>');

    // 0.6. Convert markdown headers (e.g. ### Detailed Solution)
    s = s.replace(/^###\s+(.+)$/gm, '<h4 style="margin:0.8rem 0 0.35rem; font-size:1.02rem; font-weight:700; color:var(--text-primary);">$1</h4>');
    s = s.replace(/^##\s+(.+)$/gm, '<h3 style="margin:1rem 0 0.45rem; font-size:1.15rem; font-weight:700; color:var(--text-primary);">$1</h3>');
    s = s.replace(/^#\s+(.+)$/gm, '<h2 style="margin:1.2rem 0 0.55rem; font-size:1.25rem; font-weight:700; color:var(--text-primary);">$1</h2>');

    // 1. Convert **bold** markdown to <strong>
    s = s.replace(/\*\*([^*]+?)\*\*/g, '<strong>$1</strong>');
    // 2. Convert *italic* markdown to <em> only at real word/markup boundaries (never inside math like a*b*c or 880*250)
    s = s.replace(/(^|[\s(\[{"'‘“>])\*([^\s*](?:[^*\n]*?[^\s*])?)\*(?=$|[\s)\]}"'’”.,;:!?<])/g, '$1<em>$2</em>');

    // 3. Allowed tag names (case-insensitive) - including MathML for offline math formulas
    const ALLOWED = new Set([
        'b', 'strong', 'i', 'em', 'u', 'sup', 'sub', 'br', 'hr',
        'p', 'ul', 'ol', 'li',
        'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
        'img', 'span', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'code', 'pre',
        'math', 'mrow', 'mi', 'mo', 'mn', 'mfrac', 'msup', 'msub', 'msubsup',
        'msqrt', 'mroot', 'mspace', 'mtext', 'mtable', 'mtr', 'mtd', 'mover',
        'munder', 'munderover', 'semantics', 'annotation', 'menclose',
        'mfenced', 'mstyle', 'mmultiscripts', 'mprescripts', 'mpadded'
    ]);

    // 4. Strip dangerous/garbage tags entirely (script, style, comments, and quillbot extension tags)
    s = s.replace(/<script[\s\S]*?<\/script>/gi, '');
    s = s.replace(/<style[\s\S]*?<\/style>/gi, '');
    s = s.replace(/&lt;style[\s\S]*?&lt;\/style&gt;/gi, '');
    s = s.replace(/<iframe[\s\S]*?<\/iframe>/gi, '');
    s = s.replace(/<!--[\s\S]*?-->/g, '');
    s = s.replace(/&lt;!--[\s\S]*?--&gt;/g, '');
    s = s.replace(/<quillbot[\w-]*[\s\S]*?<\/quillbot[\w-]*>/gi, '');
    s = s.replace(/<quillbot[\w-]*[^>]*\/?>/gi, '');
    s = s.replace(/&lt;quillbot[\w-]*[\s\S]*?&lt;\/quillbot[\w-]*&gt;/gi, '');
    s = s.replace(/&lt;quillbot[\w-]*[^&]*&gt;/gi, '');

    // 5. For any remaining tag: allow if whitelisted, strip if not
    s = s.replace(/<(\/?)([\w-]+)([^<>]*)>/g, (match, slash, tag, attrs) => {
        const t = tag.toLowerCase();
        if (!ALLOWED.has(t)) return ''; // strip unknown/dangerous tags
        // For img tags: resolve source, preserve explicit dimensions, and use skeleton wrapper for diagrams
        if (t === 'img') {
            let src = (attrs.match(/src\s*=\s*["']([^"']*)["']/i) || [])[1] || '';
            const alt = (attrs.match(/alt\s*=\s*["']([^"']*)["']/i) || [])[1] || '';
            const cls = (attrs.match(/class\s*=\s*["']([^"']*)["']/i) || [])[1] || 'question-image';
            src = resolveImageUrl(src);
            if (!src) return '';

            const wAttr = (attrs.match(/\bwidth\s*=\s*["']?(\d+)(?:px)?["']?/i) || [])[1];
            const wStyle = (attrs.match(/width\s*:\s*(\d+)px/i) || [])[1];
            const explicitWidth = parseInt(wAttr || wStyle || '0', 10) || 0;

            const hAttr = (attrs.match(/\bheight\s*=\s*["']?(\d+)(?:px)?["']?/i) || [])[1];
            const hStyle = (attrs.match(/height\s*:\s*(\d+)px/i) || [])[1];
            const explicitHeight = parseInt(hAttr || hStyle || '0', 10) || 0;

            const isSmallInline = (explicitHeight > 0 && explicitHeight <= 44) ||
                /\b(inline|formula|equation|math)\b/i.test(cls);

            if (!isSmallInline && typeof window !== 'undefined' && typeof window.renderQuestionImageWrapHtml === 'function') {
                return window.renderQuestionImageWrapHtml(src, alt, 'inline-question-img-wrap', {
                    width: explicitWidth,
                    height: explicitHeight,
                    explicitWidth: explicitWidth
                });
            }

            const sizeStyle = explicitWidth
                ? `width:${explicitWidth}px;max-width:100%;${explicitHeight ? `height:${explicitHeight}px;` : 'height:auto;'}`
                : 'max-width:100%;height:auto;';
            const dimAttrs = `${explicitWidth ? ` width="${explicitWidth}"` : ''}${explicitHeight ? ` height="${explicitHeight}"` : ''}`;
            return `<img src="${src}" alt="${escapeHtml(alt)}" class="${escapeHtml(cls)}"${dimAttrs} loading="eager" data-original-url="${src}" onerror="handleImageError(this)" style="${sizeStyle}display:inline-block;vertical-align:middle;margin:0.2rem 0.15rem;">`;
        }
        // For table tags: auto-wrap in .table-scroll-wrap for horizontal scrolling and attach match-table class
        if (t === 'table') {
            if (!slash) {
                let tableAttrs = attrs;
                // Remove restrictive inline width and height from table attributes
                tableAttrs = tableAttrs.replace(/\s*(?:width|height)\s*=\s*["'][^"']*["']/gi, '');
                // Clean fixed width/height from inline style attribute if present
                tableAttrs = tableAttrs.replace(/style\s*=\s*["']([^"']*)["']/gi, (m, st) => {
                    const cleanStyle = st.replace(/(?:width|height)\s*:[^;]+;?/gi, '').trim();
                    return cleanStyle ? ` style="${cleanStyle}"` : '';
                });
                if (!/class\s*=\s*["'][^"']*["']/i.test(tableAttrs)) {
                    tableAttrs += ' class="match-table"';
                } else if (!tableAttrs.includes('match-table')) {
                    tableAttrs = tableAttrs.replace(/class\s*=\s*["']([^"']*)["']/i, 'class="$1 match-table"');
                }
                return `<div class="table-scroll-wrap"><table${tableAttrs}>`;
            } else {
                return `</table></div>`;
            }
        }
        // For all other tags: strip any event handlers (onclick, onerror, etc.)
        const cleanAttrs = attrs
            .replace(/\s+on\w+\s*=\s*["'][^"']*["']/gi, '')
            .replace(/\s+on\w+\s*=\s*[^\s>]*/gi, '')
            .replace(/href\s*=\s*["']javascript:[^"']*["']/gi);
        return `<${slash}${t}${cleanAttrs}>`;
    });

    // 5.1. Escape any unclosed '<' followed by a tag-like name (e.g. "Ns<Np", "D<C<B<A",
    //      "Species <Genus <Family") so the browser HTML parser never treats comparison
    //      operators as open HTML tags and swallows closing tags like </span>.
    s = s.replace(/<(?=[a-zA-Z](?![^<>]*>))/g, '&lt;');

    // 5.5. Auto-enhance table label cells and empty headers for matching tables
    const LABEL_REGEX = /^\s*(?:\([a-zA-Z0-9]{1,4}\)|\[[a-zA-Z0-9]{1,4}\]|(?:[a-dA-D1-9]|[p-tP-T]|i{1,3}|iv|vi{0,3}|ix|x)\.?)\s*$/i;
    s = s.replace(/<th(\s*[^>]*)>\s*<\/th>/gi, '<th$1 class="th-empty"></th>');
    s = s.replace(/<td(\s*[^>]*)>([\s\S]*?)<\/td>/gi, (match, attrs, content) => {
        if (LABEL_REGEX.test(content.trim())) {
            const cleanAttrs = attrs.replace(/\s*class\s*=\s*["'][^"']*["']/i, '');
            return `<td${cleanAttrs} class="td-label">${content}</td>`;
        }
        return match;
    });

    // 6. Smart newline normalization on plain text only (never inside math or block HTML!)
    const hasBlockHtml = /<(ul|ol|table|tbody|thead|tr|li|p|div)/i.test(s);
    if (!hasBlockHtml) {
        s = s.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
        s = s.replace(/\n{2,}/g, '___PARABREAK___');

        const lines = s.split('\n');
        if (lines.length > 1) {
            const result = [lines[0]];
            const LIST_OR_STMT_REGEX = /^\s*(?:Statement|Assertion|Reason|List|Question|\([a-zA-Z0-9ivxIVX]+\)|\[[a-zA-Z0-9]+\]|[0-9]+[\.\)]|[a-zA-Z][\.\)]|[•\-\*]|=|\\Rightarrow|\\therefore|\\implies|Given)/i;
            for (let i = 1; i < lines.length; i++) {
                const prev = result[result.length - 1];
                const curr = lines[i];
                if (prev.trim().endsWith(':') || LIST_OR_STMT_REGEX.test(curr) || /<\/(?:h[1-6]|p|div)>\s*$/i.test(prev.trim())) {
                    result.push(curr);
                } else {
                    result[result.length - 1] = prev + ' ' + curr;
                }
            }
            s = result.join('<br>');
        }
        s = s.replace(/___PARABREAK___/g, '<br><br>');
    } else {
        // For block HTML (p, div, tables): collapse whitespace/newlines between tags and around br to avoid pre-wrap gaps
        s = s.replace(/<br\s*\/?>\s*[\r\n]+/gi, '<br>');
        s = s.replace(/[\r\n]+\s*(?=<br\s*\/?>)/gi, '');
        s = s.replace(/(<\/(?:p|div|table|ul|ol|h[1-6])>)\s*(?:<br\s*\/?>\s*)+/gi, '$1');
        s = s.replace(/(?:<br\s*\/?>\s*)+(<(?:p|div|table|ul|ol|h[1-6]))/gi, '$1');
        for (let pass = 0; pass < 5; pass++) {
            s = s.replace(/(<\/?(?:table|thead|tbody|tfoot|tr|ul|ol)[^>]*>)\s+(<\/?(?:table|thead|tbody|tfoot|tr|td|th|li)[^>]*>)/gi, '$1$2');
            s = s.replace(/(<\/(?:td|th)>)\s+(<(?:td|th)[^>]*>)/gi, '$1$2');
            s = s.replace(/(<\/(?:p|div|h[1-6])>)\s+(<(?:p|div|h[1-6]|table|ul|ol)[^>]*>)/gi, '$1$2');
            s = s.replace(/\s*[\r\n]+\s*(<\/(?:tr|tbody|thead|tfoot|table|td|th)>)/gi, '$1');
            s = s.replace(/(<(?:tr|tbody|thead|tfoot|table|td|th)[^>]*>)\s*[\r\n]+\s*/gi, '$1');
        }
        s = s.replace(/<p>\s*(?:&nbsp;)?\s*<\/p>\s*$/gi, '');
    }

    // 7. Restore all protected math tokens
    s = s.replace(/QQQMATHTOKEN(\d+)QQQ/g, (match, idx) => {
        return mathTokens[parseInt(idx, 10)] || match;
    });

    // 7.6. Clean spacing around headings and display math
    s = s.replace(/(<\/(?:h[1-6]|p)>)(?:\s*<br\s*\/?>)+/gi, '$1');
    s = s.replace(/(?:<br\s*\/?>\s*)+(?=\$\$|\\\[)/gi, '');
    s = s.replace(/(?<=\$\$|\\\])(?:\s*<br\s*\/?>)+/gi, '');

    // 7.7. Ensure \begin{aligned|gathered|matrix|cases} blocks are properly enclosed in $$ ... $$
    s = s.replace(/(^|[^$])\\begin\{(aligned|gathered|matrix|cases)\}([\s\S]*?)\\end\{\2\}\$\$?/g, '$1$$\\begin{$2}$3\\end{$2}$$');
    s = s.replace(/(^|[^$])\\begin\{(aligned|gathered|matrix|cases)\}([\s\S]*?)\\end\{\2\}(?!\$)/g, '$1$$\\begin{$2}$3\\end{$2}$$');

    return s.trim();
}

// ==================== MATHJAX 3 TYPESETTING QUEUE ====================
let mathJaxQueue = Promise.resolve();

/**
 * Returns true if `root` contains raw, un-typeset TeX delimiters outside
 * already-rendered <mjx-container>, <code>, <pre>, <script>, or <style> tags.
 */
function _hasPendingMath(root) {
    if (!root) return false;
    const texRe = /\$|\\\(|\\\[|\\begin\{/;
    if (!document.createTreeWalker || typeof NodeFilter === 'undefined') {
        return texRe.test(root.textContent || '');
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
            if (!node.nodeValue || !texRe.test(node.nodeValue)) return NodeFilter.FILTER_SKIP;
            let p = node.parentNode;
            while (p && p !== root) {
                const tag = p.tagName;
                if (tag === 'MJX-CONTAINER' || tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEXTAREA' || tag === 'CODE' || tag === 'PRE') {
                    return NodeFilter.FILTER_REJECT;
                }
                p = p.parentNode;
            }
            return NodeFilter.FILTER_ACCEPT;
        }
    });
    return Boolean(walker.nextNode());
}

/**
 * typesetMath(el, opts)
 * High-performance, queue-safe MathJax 3 typesetter for dynamic DOM updates.
 * Skips already-typeset subtrees so clicks/navigation never blink existing math.
 */
function typesetMath(el, opts) {
    if (!el) return Promise.resolve();
    const force = Boolean(opts && opts.force);
    const hasMjx = Boolean(el.querySelector && el.querySelector('mjx-container'));

    if (!force && el.__mjxDone && hasMjx) {
        return Promise.resolve();
    }
    if (!force && !hasMjx && !_hasPendingMath(el)) {
        el.__mjxDone = true;
        return Promise.resolve();
    }

    if (window.MathJax && window.MathJax.typesetPromise) {
        if (force && hasMjx && window.MathJax.typesetClear) {
            try { window.MathJax.typesetClear([el]); } catch (e) { /* ignore */ }
        }
        mathJaxQueue = mathJaxQueue
            .then(() => {
                if (!el.isConnected && !document.contains(el)) {
                    // Buffered off-DOM/attached element still gets typeset safely if in DOM tree
                }
                if (window.MathJax && window.MathJax.typesetPromise) {
                    return window.MathJax.typesetPromise([el]);
                }
            })
            .then(() => {
                el.__mjxDone = true;
            })
            .catch(err => console.warn('MathJax typeset error:', err));
        return mathJaxQueue;
    } else {
        if (el._mjxPollTimer) return Promise.resolve();
        let tries = 0;
        el._mjxPollTimer = setInterval(() => {
            tries++;
            if (window.MathJax && window.MathJax.typesetPromise) {
                clearInterval(el._mjxPollTimer);
                el._mjxPollTimer = null;
                typesetMath(el, opts);
            } else if (tries >= 120) {
                clearInterval(el._mjxPollTimer);
                el._mjxPollTimer = null;
            }
        }, 50);
        return Promise.resolve();
    }
}

/**
 * Single source of truth for option badge keys across Question Cafe & Test Cafe.
 * Never renders brackets: `(1)` -> `1`, `(a)`/`(A)` -> `A`, `(i)` -> `i`,
 * empty/`Option N` -> `A`..`F`. Only blanks bare digits/letters when the whole
 * option array uses placeholder keys (preserving real numeric choices like ["0","1","2","3"]).
 */
const _SHARED_OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
const _WRAPPED_OPT_KEY_RE = /^\s*\(\s*([1-6a-fA-F]|i{1,3}|iv|vi{0,3}|ix|x)\s*\)\s*$/i;
const _OPTION_WORD_RE = /^\s*Option(?:\s*([1-6a-fA-F]))?\s*$/i;
const _BARE_OPT_KEY_RE = /^\s*([1-6a-fA-F]|i{1,3}|iv|vi{0,3}|ix|x)\s*\.?\s*$/i;

function _cleanOptKeyToken(token, index) {
    if (!token) return _SHARED_OPTION_LETTERS[index] || String(index + 1);
    const t = String(token).trim().replace(/\.$/, '');
    if (/^[1-6]$/.test(t)) return t;
    if (/^(?:i{1,3}|iv|vi{0,3}|ix|x)$/i.test(t) && t.length > 0 && t.toUpperCase() !== 'A' && t.toUpperCase() !== 'C' && t.toUpperCase() !== 'D') {
        return t === 'I' ? 'I' : t.toLowerCase();
    }
    if (/^[a-f]$/i.test(t)) return t.toUpperCase();
    return _SHARED_OPTION_LETTERS[index] || String(index + 1);
}

function _isSequentialPlaceholderList(list) {
    if (!Array.isArray(list) || list.length === 0) return false;
    const expectedAlpha = ['A', 'B', 'C', 'D', 'E', 'F'];
    const expectedNum = ['1', '2', '3', '4', '5', '6'];
    const expectedRoman = ['i', 'ii', 'iii', 'iv', 'v', 'vi'];

    const tokens = list.map(o => {
        const s = (o === null || o === undefined) ? '' : String(o).trim();
        if (!s || _OPTION_WORD_RE.test(s)) return '';
        const w = s.match(_WRAPPED_OPT_KEY_RE);
        if (w) return w[1].trim().replace(/\.$/, '');
        const b = s.match(_BARE_OPT_KEY_RE);
        if (b) return b[1].trim().replace(/\.$/, '');
        return null;
    });

    if (tokens.some(t => t === null)) return false;
    const nonEmpty = tokens.filter(Boolean);
    if (nonEmpty.length === 0) return true;

    const matchSeq = (expected, transform) =>
        tokens.every((t, i) => !t || transform(t) === expected[i]);

    return matchSeq(expectedAlpha, t => t.toUpperCase())
        || matchSeq(expectedNum, t => t)
        || matchSeq(expectedRoman, t => t.toLowerCase());
}

function parseOptionBadge(rawOpt, index, allOpts) {
    const rawStr = (rawOpt === null || rawOpt === undefined) ? '' : String(rawOpt).trim();
    const defaultLetter = _SHARED_OPTION_LETTERS[index] || String(index + 1);

    if (!rawStr || _OPTION_WORD_RE.test(rawStr)) {
        return { isBlank: true, badge: defaultLetter };
    }
    if (Array.isArray(allOpts)) {
        if (_isSequentialPlaceholderList(allOpts)) {
            return { isBlank: true, badge: defaultLetter };
        }
        return { isBlank: false, badge: defaultLetter };
    }
    const wrapped = rawStr.match(_WRAPPED_OPT_KEY_RE);
    if (wrapped) {
        return { isBlank: true, badge: defaultLetter };
    }
    return { isBlank: false, badge: defaultLetter };
}

if (typeof window !== 'undefined') {
    window.safeHtml = safeHtml;
    window.typesetMath = typesetMath;
    window.tcTypeset = typesetMath;
    window.parseOptionBadge = parseOptionBadge;
    window.renderMathInElement = function(el, opts) {
        return typesetMath(el, opts);
    };
}

/**
 * initTableScrollHints(root)
 * Scans all .table-scroll-wrap elements inside `root` (defaults to document)
 * and adds .is-scrollable only when the inner table genuinely overflows the
 * wrapper width. This prevents showing a scroll hint — or forcing scroll —
 * on small 2-column tables that fit just fine on mobile.
 *
 * Uses ResizeObserver so it re-evaluates on orientation change / panel resize.
 */
function initTableScrollHints(root) {
    const scope = root || document;
    const wrappers = scope.querySelectorAll('.table-scroll-wrap');
    if (!wrappers.length) return;

    const markOverflow = (wrap) => {
        // scrollWidth > clientWidth means the content overflows and needs scroll
        const overflows = wrap.scrollWidth > wrap.clientWidth + 1;
        wrap.classList.toggle('is-scrollable', overflows);
    };

    wrappers.forEach(wrap => {
        markOverflow(wrap);
        // Re-evaluate whenever the container width changes (e.g. orientation flip)
        if (window.ResizeObserver) {
            const ro = new ResizeObserver(() => markOverflow(wrap));
            ro.observe(wrap);
        }
    });
}

if (typeof window !== 'undefined') {
    window.initTableScrollHints = initTableScrollHints;

    // Auto-run after every likely DOM mutation that adds table-scroll-wrap elements
    if (window.MutationObserver) {
        const _tableHintObserver = new MutationObserver((mutations) => {
            let shouldCheck = false;
            for (const m of mutations) {
                for (const node of m.addedNodes) {
                    if (node.nodeType === 1) {
                        if (node.classList && node.classList.contains('table-scroll-wrap')) {
                            shouldCheck = true; break;
                        }
                        if (node.querySelector && node.querySelector('.table-scroll-wrap')) {
                            shouldCheck = true; break;
                        }
                    }
                }
                if (shouldCheck) break;
            }
            if (shouldCheck) {
                // Small delay to let layout settle after innerHTML assignment
                requestAnimationFrame(() => initTableScrollHints());
            }
        });
        _tableHintObserver.observe(document.body || document.documentElement, {
            childList: true, subtree: true
        });
    }
}

if (typeof global !== 'undefined') {
    global.safeHtml = safeHtml;
}

// ==================== ACTIVE EXERCISE PERSISTENCE ====================
const ACTIVE_EXERCISE_KEY = 'quizzy-active-exercise';

function saveActiveExercise() {
    try {
        if (!currentChapter || !currentFileName || currentMode === 'bookmark' || (typeof isBookmarkSession !== 'undefined' && isBookmarkSession)) {
            return;
        }
        const activeScreen = document.querySelector('.screen.active');
        const screenId = activeScreen ? activeScreen.id : '';
        if (screenId !== 'screenQuiz' && screenId !== 'screenFullQuiz' && screenId !== 'screenTestMode' && screenId !== 'screenReview') {
            return;
        }
        const payload = {
            file: currentFileName,
            chapterId: currentChapter.id,
            chapterName: currentChapter.name,
            mode: currentMode || 'onebyone',
            screenId: screenId,
            qIndex: typeof currentQIndex === 'number' ? currentQIndex : 0,
            userAnswers: userAnswers || {},
            selectedTopics: Array.isArray(selectedTopics) ? selectedTopics : [],
            topicQuestionCounts: topicQuestionCounts || {},
            practiceOrder: (typeof currentPracticeOrder !== 'undefined' ? currentPracticeOrder : 'topic'),
            timestamp: Date.now()
        };
        localStorage.setItem(ACTIVE_EXERCISE_KEY, JSON.stringify(payload));
    } catch (e) {
        // quota exceeded or private mode
    }
}

function clearActiveExercise() {
    try {
        localStorage.removeItem(ACTIVE_EXERCISE_KEY);
    } catch (e) { /* ignore */ }
}

window.saveActiveExercise = saveActiveExercise;
window.clearActiveExercise = clearActiveExercise;
