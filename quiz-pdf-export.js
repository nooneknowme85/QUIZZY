/* ============================================================
   Quizzy Shared PDF Export Module
   Provides 3 print-to-PDF modes (ported from custom test.html):
     1. 'paper'     — Question Paper (cover page + 2-column sections)
     2. 'solutions' — Paper + Solutions (4-column answer key + 2-column solutions)
     3. 'summary'   — Performance Summary Report (KPIs + tables + response review)
   Works for:
     - Test Cafe (all tests & Test Cafe custom tests)
     - Question Cafe (custom test builder & post-submit results)
   ============================================================ */
(function () {
    const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

    function esc(val) {
        if (val === null || val === undefined) return '';
        return String(val)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function renderHtml(text) {
        if (text === null || text === undefined || text === '') return '';
        if (typeof window.safeHtml === 'function') return window.safeHtml(text);
        return String(text)
            .replace(/<script[\s\S]*?<\/script>/gi, '')
            .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    }

    function fmtClock(totalSec) {
        const s = Math.max(0, Math.floor(totalSec || 0));
        const h = Math.floor(s / 3600);
        const m = Math.floor((s % 3600) / 60);
        const sec = s % 60;
        return [h, m, sec].map(v => String(v).padStart(2, '0')).join(':');
    }

    function fmtShortDur(ms) {
        const sec = Math.max(0, Math.round((ms || 0) / 1000));
        if (sec < 60) return `${sec}s`;
        const m = Math.floor(sec / 60);
        const rem = sec % 60;
        return rem ? `${m}m ${rem}s` : `${m}m`;
    }

    function fmtPrintDate(ts) {
        const d = ts ? new Date(ts) : new Date();
        const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        return `${String(d.getDate()).padStart(2, '0')}/${months[d.getMonth()]}/${d.getFullYear()}`;
    }

    function getSheet() {
        let sheet = document.getElementById('printSheet');
        if (!sheet) {
            sheet = document.createElement('div');
            sheet.id = 'printSheet';
            document.body.appendChild(sheet);
        }
        return sheet;
    }

    function getQImages(q) {
        const raw = [];
        if (Array.isArray(q.images) && q.images.length) raw.push(...q.images);
        else if (q.image_url || q.image) raw.push(q.image_url || q.image);
        const txt = String(q.question || '');
        if (!txt.includes('<img')) return raw.filter(Boolean);
        return raw.filter(u => {
            if (!u) return false;
            if (typeof window.isImageInText === 'function') return !window.isImageInText(u, txt);
            return !txt.includes(u);
        });
    }

    function getExpImages(q) {
        const raw = [];
        if (Array.isArray(q.explanation_images) && q.explanation_images.length) raw.push(...q.explanation_images);
        else if (q.explanation_image) raw.push(q.explanation_image);
        const txt = String(q.explanation || '');
        if (!txt.includes('<img')) return raw.filter(Boolean);
        return raw.filter(u => {
            if (!u) return false;
            if (typeof window.isImageInText === 'function') return !window.isImageInText(u, txt);
            return !txt.includes(u);
        });
    }

    function getCorrectLabel(q) {
        const t = (q.type || 'mcq').toLowerCase();
        if (t === 'integer' || t === 'paragraph_integer' || t === 'fill_blank' || t === 'subjective') {
            return q.answer !== undefined && q.answer !== null ? String(q.answer) : '—';
        }
        if (Array.isArray(q.correct)) {
            return q.correct.map(i => LETTERS[i] !== undefined ? LETTERS[i] : String(i)).join(', ');
        }
        if (q.correct !== undefined && q.correct !== null) {
            return LETTERS[q.correct] !== undefined ? LETTERS[q.correct] : String(q.correct);
        }
        return '—';
    }

    function getUserAnswerInfo(q, rec) {
        const t = (q.type || 'mcq').toLowerCase();
        const pos = (q.marking && q.marking.correct !== undefined) ? q.marking.correct : 4;
        const neg = (q.marking && q.marking.incorrect !== undefined) ? q.marking.incorrect : -1;

        if (!rec) {
            return { attempted: false, isCorrect: false, label: 'Not Attempted', pillCls: 'skipped', pillText: '— Skipped (0)', marks: 0, selectedArr: [] };
        }

        if (t === 'integer' || t === 'paragraph_integer' || t === 'fill_blank' || t === 'subjective') {
            const val = rec.userAnswer !== undefined && rec.userAnswer !== null ? String(rec.userAnswer).trim() : '';
            if (!val) {
                return { attempted: false, isCorrect: false, label: 'Not Attempted', pillCls: 'skipped', pillText: '— Skipped (0)', marks: 0, selectedArr: [] };
            }
            const ok = val.toLowerCase() === String(q.answer ?? '').trim().toLowerCase();
            return {
                attempted: true,
                isCorrect: ok,
                label: esc(val),
                pillCls: ok ? 'correct' : 'incorrect',
                pillText: ok ? `✔ Correct (+${pos})` : `✘ Wrong (${neg})`,
                marks: ok ? pos : neg,
                selectedArr: []
            };
        }

        if (t === 'multi_mcq') {
            const arr = Array.isArray(rec.selected) ? rec.selected : [];
            if (!arr.length) {
                return { attempted: false, isCorrect: false, label: 'Not Attempted', pillCls: 'skipped', pillText: '— Skipped (0)', marks: 0, selectedArr: [] };
            }
            const corr = Array.isArray(q.correct) ? q.correct : [];
            const ok = corr.length === arr.length && corr.every(x => arr.includes(x));
            const lbl = arr.map(i => `(${LETTERS[i] !== undefined ? LETTERS[i] : i})`).join(', ');
            return {
                attempted: true,
                isCorrect: ok,
                label: lbl,
                pillCls: ok ? 'correct' : 'incorrect',
                pillText: ok ? `✔ Correct (+${pos})` : `✘ Wrong (${neg})`,
                marks: ok ? pos : neg,
                selectedArr: arr
            };
        }

        const sel = rec.selected;
        if (sel === null || sel === undefined || (Array.isArray(sel) && !sel.length)) {
            return { attempted: false, isCorrect: false, label: 'Not Attempted', pillCls: 'skipped', pillText: '— Skipped (0)', marks: 0, selectedArr: [] };
        }
        const selIdx = Array.isArray(sel) ? sel[0] : sel;
        const ok = selIdx === q.correct;
        const lbl = `(${LETTERS[selIdx] !== undefined ? LETTERS[selIdx] : selIdx})`;
        return {
            attempted: true,
            isCorrect: ok,
            label: lbl,
            pillCls: ok ? 'correct' : 'incorrect',
            pillText: ok ? `✔ Correct (+${pos})` : `✘ Wrong (${neg})`,
            marks: ok ? pos : neg,
            selectedArr: [selIdx]
        };
    }

    function parseSyllabusRows(payload) {
        const content = payload.syllabusContent;
        if (content) {
            const rows = [];
            let cur = null;
            String(content).split(/\r?\n/).forEach(raw => {
                const line = raw.trim();
                if (!line) return;
                if (/^📌/.test(line) || (/^[A-Z][A-Za-z\s]+\(\d+/.test(line) && !line.startsWith('•'))) {
                    if (cur) rows.push(cur);
                    const cleanSubj = line.replace(/^📌\s*/, '').replace(/\s*\([^)]*\)\s*$/, '').trim();
                    const pretty = cleanSubj.charAt(0).toUpperCase() + cleanSubj.slice(1).toLowerCase();
                    cur = { subject: pretty, topics: [] };
                } else if (cur) {
                    const topic = line.replace(/^[•\-*]\s*/, '').trim();
                    if (topic) cur.topics.push(topic);
                }
            });
            if (cur) rows.push(cur);
            if (rows.length) return rows;
        }
        return (payload.sections || []).map(sec => {
            const seen = new Set();
            const topics = [];
            (sec.questions || []).forEach(q => {
                const t = q.sub_category || q.topicName || q.topic || '';
                if (t && !seen.has(t)) {
                    seen.add(t);
                    topics.push(t);
                }
            });
            return { subject: sec.name, topics: topics.length ? topics : ['Full Syllabus'] };
        });
    }

    function renderMatchTableHtml(matchLists) {
        if (!matchLists) return '';
        const listI = matchLists.listI || { title: 'Column I', items: [] };
        const listII = matchLists.listII || { title: 'Column II', items: [] };
        const itemsI = listI.items || [];
        const itemsII = listII.items || [];
        const maxLen = Math.max(itemsI.length, itemsII.length);
        if (!maxLen) return '';
        let rows = '';
        for (let i = 0; i < maxLen; i++) {
            const a = itemsI[i] || {};
            const b = itemsII[i] || {};
            rows += `<tr>
                <td style="font-weight:700;width:24px;text-align:center;">${esc(a.label || '')}</td>
                <td>${renderHtml(a.text || a.title || '')}</td>
                <td style="font-weight:700;width:24px;text-align:center;">${esc(b.label || '')}</td>
                <td>${renderHtml(b.text || b.title || '')}</td>
            </tr>`;
        }
        return `<table class="pr-inner-tbl"><thead><tr><th colspan="2">${esc(listI.title || 'Column I')}</th><th colspan="2">${esc(listII.title || 'Column II')}</th></tr></thead><tbody>${rows}</tbody></table>`;
    }

    function renderPrintQuestion(q, mode, rec) {
        const qNo = q.globalNumber || q.question_number || 1;
        const qImgs = getQImages(q);
        const expImgs = getExpImages(q);
        const optImgs = Array.isArray(q.optionImages) ? q.optionImages : [];
        const opts = Array.isArray(q.options) ? q.options : [];
        const t = (q.type || 'mcq').toLowerCase();
        const isNonMcq = t === 'integer' || t === 'paragraph_integer' || t === 'fill_blank' || t === 'subjective';
        const hasTextOpts = opts.some(o => o && !/^[A-F1-6]$/i.test(String(o).trim()));
        const hasOptImgs = optImgs.some(Boolean);
        const showOpts = !isNonMcq && (hasTextOpts || hasOptImgs);
        const isSingleColOpts = showOpts && (hasOptImgs || opts.some(o => String(o || '').replace(/<[^>]*>/g, '').trim().length > 28));

        const ansInfo = getUserAnswerInfo(q, rec);
        const correctLabel = getCorrectLabel(q);
        const correctArr = Array.isArray(q.correct) ? q.correct : (q.correct !== undefined && q.correct !== null ? [q.correct] : []);

        let statusHtml = '';
        if (mode === 'summary') {
            statusHtml = `
                <div class="pr-q-status-row">
                    <span class="pr-status-pill ${ansInfo.pillCls}">${ansInfo.pillText}</span>
                    ${rec && rec.timeMs ? `<span class="pr-q-time">⏱ ${fmtShortDur(rec.timeMs)}</span>` : ''}
                </div>
            `;
        }

        let optsHtml = '';
        if (showOpts) {
            optsHtml = `<div class="pr-opts ${isSingleColOpts ? 'single-col' : ''}">` + opts.map((o, i) => {
                const letter = LETTERS[i] || String(i + 1);
                let cls = '';
                if (mode === 'summary') {
                    if (correctArr.includes(i)) cls = 'is-correct';
                    else if (ansInfo.selectedArr.includes(i)) cls = 'is-wrong';
                } else if (mode === 'solutions' && correctArr.includes(i)) {
                    cls = 'is-correct';
                }
                const oImg = optImgs[i] ? `<img class="pr-opt-img" src="${esc(optImgs[i])}" alt="Opt ${letter}">` : '';
                return `<div class="pr-opt-item ${cls}"><span>(${esc(letter)})</span><span>${renderHtml(o)}${oImg}</span></div>`;
            }).join('') + `</div>`;
        }

        let solHtml = '';
        if (mode === 'solutions' || mode === 'summary') {
            const hasExpTxt = !!(q.explanation && String(q.explanation).trim());
            const keyText = isNonMcq ? esc(correctLabel) : `(${esc(correctLabel)})`;
            let stripHtml = '';
            if (mode === 'summary') {
                const youCls = !ansInfo.attempted ? 'you-skip' : (ansInfo.isCorrect ? 'you-correct' : 'you-wrong');
                stripHtml = `
                    <div class="pr-ans-strip">
                        <span class="pr-ans-chip ${youCls}">Marked by You: ${ansInfo.label}</span>
                        <span>|</span>
                        <span class="pr-ans-chip key">Correct Answer: ${keyText}</span>
                    </div>
                `;
            } else {
                stripHtml = `<div class="pr-ans-strip"><span class="pr-ans-chip key">Ans. ${keyText}</span></div>`;
            }

            solHtml = `
                <div class="pr-sol-box ${mode === 'summary' ? 'summary-mode' : ''}">
                    ${stripHtml}
                    ${hasExpTxt ? `<div class="pr-sol-body"><strong>Sol.</strong> ${renderHtml(q.explanation)}</div>` : ''}
                    ${expImgs.map((u, idx) => `<img class="pr-sol-img" src="${esc(u)}" alt="Sol ${qNo}-${idx + 1}">`).join('')}
                </div>
            `;
        }

        return `
            <div class="pr-q">
                <span class="pr-q-num">${qNo}.</span>
                ${statusHtml}
                ${q.question ? `<div class="pr-q-body">${renderHtml(q.question)}</div>` : ''}
                ${q.matchLists ? renderMatchTableHtml(q.matchLists) : ''}
                ${qImgs.map((u, idx) => `<img src="${esc(u)}" alt="Q${qNo}-${idx + 1}">`).join('')}
                ${optsHtml}
                ${solHtml}
            </div>
        `;
    }

    function buildSectionsHtml(payload, mode, syllabusMap) {
        let html = '';
        let globalCursor = 0;
        const sections = payload.sections || [];
        sections.forEach((sec, si) => {
            const qs = sec.questions || [];
            if (!qs.length) return;
            const startNo = globalCursor + 1;
            const endNo = globalCursor + qs.length;
            const secTopics = syllabusMap && syllabusMap[sec.name] ? syllabusMap[sec.name] : '';
            const newPageCls = si > 0 ? 'new-page' : '';

            html += `<div class="pr-section-page ${newPageCls}">
                <div class="pr-sec-banner">
                    <span class="pr-sec-name">${esc(sec.name)} (Q. ${startNo} – ${endNo})</span>
                    ${secTopics ? `<span class="pr-sec-meta">${esc(secTopics)}</span>` : ''}
                </div>
                <div class="pr-multicol">`;

            qs.forEach(q => {
                const flatQ = { ...q, globalNumber: globalCursor + 1, globalIndex: globalCursor };
                const rec = mode === 'summary' ? (payload.answers && payload.answers[q._answerKey !== undefined ? q._answerKey : globalCursor]) : null;
                html += renderPrintQuestion(flatQ, mode, rec);
                globalCursor++;
            });

            if (si === sections.length - 1) {
                html += `<div class="pr-end-mark">▪ ▪ ▪</div>`;
            }
            html += `</div></div>`;
        });
        return html;
    }

    function setDynamicPageCss(topLeft, topRight) {
        let styleEl = document.getElementById('dynamicPrintPageCss');
        if (!styleEl) {
            styleEl = document.createElement('style');
            styleEl.id = 'dynamicPrintPageCss';
            document.head.appendChild(styleEl);
        }
        const safeL = String(topLeft || '').replace(/"/g, '\\"');
        const safeR = String(topRight || '').replace(/"/g, '\\"');
        styleEl.textContent = `
            @page {
                size: A4 portrait;
                margin: 15mm 11mm 13mm 11mm;
                color: #000;
                @top-left {
                    content: "${safeL}";
                    color: #000;
                    font-family: 'Segoe UI', Arial, sans-serif;
                    font-size: 8.5pt;
                    font-weight: 700;
                    border-bottom: 1.5px solid #000;
                    padding-bottom: 3px;
                    margin-bottom: 4px;
                }
                @top-center {
                    content: "";
                    color: #000;
                    border-bottom: 1.5px solid #000;
                    padding-bottom: 3px;
                    margin-bottom: 4px;
                }
                @top-right {
                    content: "${safeR}";
                    color: #000;
                    font-family: 'Segoe UI', Arial, sans-serif;
                    font-size: 8.5pt;
                    font-weight: 700;
                    border-bottom: 1.5px solid #000;
                    padding-bottom: 3px;
                    margin-bottom: 4px;
                }
                @bottom-center {
                    content: "[" counter(page) "]";
                    color: #000;
                    font-family: 'Times New Roman', Georgia, serif;
                    font-size: 8.5pt;
                    font-weight: 600;
                }
            }
            @page :first {
                margin: 11mm 11mm 11mm 11mm;
                @top-left { content: none; border: none; }
                @top-center { content: none; border: none; }
                @top-right { content: none; border: none; }
                @bottom-center { content: none; }
            }
        `;
    }

    function waitForImages(sheet, timeoutMs = 15000) {
        const imgs = Array.from(sheet.querySelectorAll('img'));
        const pending = imgs.filter(img => !img.complete);
        if (!pending.length) return Promise.resolve();
        return new Promise(resolve => {
            let done = 0;
            const finish = () => { if (++done >= pending.length) { clearTimeout(timer); resolve(); } };
            const timer = setTimeout(resolve, timeoutMs);
            pending.forEach(img => {
                img.addEventListener('load', finish, { once: true });
                img.addEventListener('error', finish, { once: true });
            });
        });
    }

    async function prepareAndPrint(html, btn, topLeft, topRight) {
        const sheet = getSheet();
        const origText = btn ? btn.textContent : '';
        if (btn) {
            btn.disabled = true;
            btn.textContent = '⏳ Preparing PDF...';
        }
        try {
            setDynamicPageCss(topLeft, topRight);
            sheet.innerHTML = html;
            if (typeof window.typesetMath === 'function') {
                await window.typesetMath(sheet, { force: true });
            } else if (window.MathJax && window.MathJax.typesetPromise) {
                await window.MathJax.typesetPromise([sheet]).catch(() => {});
            }
            await waitForImages(sheet);
            await new Promise(r => setTimeout(r, 150));
            window.print();
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.textContent = origText;
            }
        }
    }

    function flattenSections(payload) {
        const flat = [];
        let g = 0;
        (payload.sections || []).forEach(sec => {
            (sec.questions || []).forEach(q => {
                flat.push({ ...q, sectionName: sec.name, globalNumber: g + 1, globalIndex: g });
                g++;
            });
        });
        return flat;
    }

    function exportQuestionPaper(payload, btn) {
        if (!payload || !(payload.sections || []).length) return;
        const flat = flattenSections(payload);
        const totalQs = flat.length;
        if (!totalQs) { alert('No questions available to export.'); return; }

        const posMark = payload.marking ? payload.marking.correct : 4;
        const negMark = Math.abs(payload.marking ? payload.marking.incorrect : -1);
        const maxMarks = flat.reduce((sum, q) => sum + ((q.marking && q.marking.correct !== undefined) ? q.marking.correct : posMark), 0);
        const durationMin = payload.duration || 180;
        const durationHrs = (durationMin / 60) % 1 === 0 ? `${durationMin / 60} hours` : `${durationMin} minutes`;
        const title = payload.title || 'Quizzy Practice Test';
        const subtitle = payload.subtitle || 'Practice Test Paper';
        const syllabusRows = parseSyllabusRows(payload);
        const syllabusMap = {};
        syllabusRows.forEach(r => { syllabusMap[r.subject] = r.topics.join(', '); });

        const coverHtml = `
            <div class="pr-cover">
                <div class="pr-cover-top">
                    <div class="pr-code-wrap">
                        <div class="pr-code-lbl">Test Code</div>
                        <div class="pr-code-box">01</div>
                    </div>
                    <div class="pr-cover-title-wrap">
                        <div class="pr-cover-title">${esc(title)}</div>
                        <div class="pr-cover-subtitle">${esc(subtitle)}</div>
                    </div>
                    <div class="pr-code-wrap">
                        <div class="pr-code-lbl">SET</div>
                        <div class="pr-code-box">01</div>
                    </div>
                </div>

                <div class="pr-cover-banner">
                    <span class="pr-banner-pill">DURATION: ${durationMin} Minutes</span>
                    <span class="pr-banner-mid">PRACTICE TEST PAPER</span>
                    <span class="pr-banner-pill">M. MARKS: ${maxMarks}</span>
                </div>

                <div class="pr-cover-date">DATE: ${fmtPrintDate()}</div>

                <div class="pr-cover-sec-h ul">SYLLABUS</div>
                <table class="pr-syl-table">
                    <tbody>
                        ${syllabusRows.map(r => `
                            <tr>
                                <td class="pr-syl-subj">${esc(r.subject)}:</td>
                                <td class="pr-syl-topics">${esc(r.topics.join(', '))}</td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>

                <div class="pr-cover-sec-h">GENERAL INSTRUCTIONS:</div>
                <ol class="pr-instr-list">
                    <li>Immediately fill in the particulars on this page of the test booklet.</li>
                    <li>The test is of <strong>${durationHrs}</strong> duration and contains <strong>${totalQs} questions</strong>.</li>
                    <li>Each correct answer carries <strong>+${posMark} marks</strong> and each wrong answer carries <strong>−${negMark} mark(s)</strong>. Maximum marks: <strong>${maxMarks}</strong>.</li>
                    <li>No textual material, printed or written, mobile phone, or electronic device is allowed during the test.</li>
                    <li>Verify question numbers carefully while marking your responses.</li>
                </ol>

                <div class="pr-cover-sec-h">OMR INSTRUCTIONS:</div>
                <ol class="pr-instr-list">
                    <li>Use only blue/black dark ballpoint pen.</li>
                    <li>Darken the bubbles completely. Do not put a tick or cross mark.</li>
                    <li>Never use pencils or whiteners on the OMR Sheet.</li>
                    <li>Multiple markings for the same question will be treated as invalid responses.</li>
                    <li><strong>Do not fold or make any stray mark on the Answer Sheet (OMR).</strong></li>
                </ol>

                <div class="pr-dashed-rule"></div>

                <div class="pr-fill-row"><span>Name of the Student (In CAPITALS):</span><span class="pr-fill-line"></span></div>
                <div class="pr-fill-row"><span>Roll Number:</span><span class="pr-fill-line"></span></div>
                <div class="pr-fill-row"><span>OMR Bar Code Number:</span><span class="pr-fill-line"></span></div>
                <div class="pr-sign-row">
                    <div class="pr-fill-row" style="margin-bottom:0;"><span>Student's Signature:</span><span class="pr-fill-line"></span></div>
                    <div class="pr-fill-row" style="margin-bottom:0;"><span>Invigilator's Signature:</span><span class="pr-fill-line"></span></div>
                </div>
            </div>
        `;
        const bodyHtml = buildSectionsHtml(payload, 'paper', syllabusMap);
        return prepareAndPrint(coverHtml + bodyHtml, btn, `${title} | Quizzy`, 'QUESTION PAPER');
    }

    function exportSolutionsPdf(payload, btn) {
        if (!payload || !(payload.sections || []).length) return;
        const flat = flattenSections(payload);
        const totalQs = flat.length;
        if (!totalQs) { alert('No questions available to export.'); return; }

        const posMark = payload.marking ? payload.marking.correct : 4;
        const negMark = Math.abs(payload.marking ? payload.marking.incorrect : -1);
        const maxMarks = flat.reduce((sum, q) => sum + ((q.marking && q.marking.correct !== undefined) ? q.marking.correct : posMark), 0);
        const title = payload.title || 'Quizzy Practice Test';
        const syllabusRows = parseSyllabusRows(payload);
        const syllabusMap = {};
        syllabusRows.forEach(r => { syllabusMap[r.subject] = r.topics.join(', '); });

        const perCol = Math.ceil(totalQs / 4) || 1;
        const colsHtml = [0, 1, 2, 3].map(ci => {
            const slice = flat.slice(ci * perCol, (ci + 1) * perCol);
            return `<div class="pr-ak-col">${slice.map(q => {
                const ans = getCorrectLabel(q);
                return `<div class="pr-ak-item"><span class="pr-ak-no">${q.globalNumber}.</span><span class="pr-ak-ans">(${esc(ans)})</span></div>`;
            }).join('')}</div>`;
        }).join('');

        const akPageHtml = `
            <div class="pr-ak-page">
                <div class="pr-ak-header">
                    <h1>ANSWER KEY — ${esc(title)}</h1>
                    <span>${totalQs} Qs · +${posMark} / -${negMark} · Max: ${maxMarks}</span>
                </div>
                <div class="pr-ak-cols">${colsHtml}</div>
            </div>
        `;
        const solBodyHtml = buildSectionsHtml(payload, 'solutions', syllabusMap);
        return prepareAndPrint(akPageHtml + solBodyHtml, btn, `${title} — Solutions`, 'ANSWER KEY & SOLUTIONS');
    }

    function exportSummaryPdf(payload, btn) {
        if (!payload || !(payload.sections || []).length) return;
        const flat = flattenSections(payload);
        const totalQs = flat.length;
        if (!totalQs) { alert('No questions available to export.'); return; }

        const title = payload.title || 'Quizzy Practice Test';
        const posDefault = payload.marking ? payload.marking.correct : 4;
        const negDefault = payload.marking ? payload.marking.incorrect : -1;

        let score = 0, maxScore = 0, correct = 0, wrong = 0, skipped = 0, posMarks = 0, negMarks = 0, totalTimeMs = 0;
        const secRows = [];
        const topicOrder = [];
        const topicMap = {};

        (payload.sections || []).forEach(sec => {
            const sStat = { name: sec.name, total: 0, correct: 0, wrong: 0, skipped: 0, score: 0, maxScore: 0, timeMs: 0 };
            (sec.questions || []).forEach(q => {
                const rec = payload.answers && payload.answers[q._answerKey !== undefined ? q._answerKey : (q.globalIndex ?? 0)];
                const pos = (q.marking && q.marking.correct !== undefined) ? q.marking.correct : posDefault;
                const neg = (q.marking && q.marking.incorrect !== undefined) ? q.marking.incorrect : negDefault;
                const info = getUserAnswerInfo({ ...q, marking: { correct: pos, incorrect: neg } }, rec);
                const tMs = (rec && rec.timeMs) || 0;

                sStat.total++;
                sStat.maxScore += pos;
                sStat.timeMs += tMs;
                maxScore += pos;
                totalTimeMs += tMs;

                const tName = q.sub_category || q.topicName || q.topic || 'General';
                const tKey = `${sec.name}|||${tName}`;
                if (!topicMap[tKey]) {
                    topicMap[tKey] = { subject: sec.name, topic: tName, total: 0, correct: 0, wrong: 0, skipped: 0 };
                    topicOrder.push(topicMap[tKey]);
                }
                const tp = topicMap[tKey];
                tp.total++;

                if (!info.attempted) {
                    skipped++; sStat.skipped++; tp.skipped++;
                } else if (info.isCorrect) {
                    correct++; sStat.correct++; tp.correct++;
                    score += pos; sStat.score += pos; posMarks += pos;
                } else {
                    wrong++; sStat.wrong++; tp.wrong++;
                    score += neg; sStat.score += neg; negMarks += neg;
                }
            });
            secRows.push(sStat);
        });

        const useTimeMs = payload.totalTimeMs !== undefined ? payload.totalTimeMs : totalTimeMs;
        const attempted = correct + wrong;
        const accuracy = attempted ? ((correct / attempted) * 100) : 0;
        const scorePct = maxScore ? ((score / maxScore) * 100).toFixed(1) : '0.0';
        const avgSec = totalQs ? Math.round((useTimeMs / 1000) / totalQs) : 0;
        const submittedStr = new Date(payload.submittedAt || Date.now()).toLocaleString();
        const durationMin = payload.duration || Math.max(1, Math.round(useTimeMs / 60000));

        const sumPageHtml = `
            <div class="pr-sum-page">
                <div class="pr-sum-header">
                    <div>
                        <h1 class="pr-sum-title">TEST PERFORMANCE SUMMARY</h1>
                        <div class="pr-sum-sub">${esc(title)} · ${totalQs} Questions · Marking: +${posDefault} / ${negDefault}</div>
                    </div>
                    <div class="pr-sum-date">
                        <div>Submitted: ${esc(submittedStr)}</div>
                        <div>Duration: ${durationMin} min · Time Taken: ${fmtClock(useTimeMs / 1000)}</div>
                    </div>
                </div>

                <div class="pr-sum-cards">
                    <div class="pr-sum-card score">
                        <div class="pr-sum-card-v">${score}/${maxScore}</div>
                        <div class="pr-sum-card-l">Total Score</div>
                        <div class="pr-sum-card-s">${scorePct}% overall</div>
                    </div>
                    <div class="pr-sum-card">
                        <div class="pr-sum-card-v">${accuracy.toFixed(1)}%</div>
                        <div class="pr-sum-card-l">Accuracy</div>
                        <div class="pr-sum-card-s">${attempted}/${totalQs} attempted</div>
                    </div>
                    <div class="pr-sum-card correct">
                        <div class="pr-sum-card-v pr-c-green">${correct}</div>
                        <div class="pr-sum-card-l">Correct</div>
                        <div class="pr-sum-card-s">+${posMarks} marks</div>
                    </div>
                    <div class="pr-sum-card wrong">
                        <div class="pr-sum-card-v pr-c-red">${wrong}</div>
                        <div class="pr-sum-card-l">Wrong</div>
                        <div class="pr-sum-card-s">${negMarks} marks</div>
                    </div>
                    <div class="pr-sum-card">
                        <div class="pr-sum-card-v pr-c-muted">${skipped}</div>
                        <div class="pr-sum-card-l">Skipped</div>
                        <div class="pr-sum-card-s">0 marks</div>
                    </div>
                    <div class="pr-sum-card">
                        <div class="pr-sum-card-v">${fmtClock(useTimeMs / 1000)}</div>
                        <div class="pr-sum-card-l">Time Taken</div>
                        <div class="pr-sum-card-s">Avg ${avgSec}s / Q</div>
                    </div>
                </div>

                <div class="pr-sum-h2">Subject-wise Summary</div>
                <table class="pr-sum-table">
                    <thead>
                        <tr>
                            <th>Subject</th>
                            <th class="num">Total Qs</th>
                            <th class="num">Attempted</th>
                            <th class="num">Correct</th>
                            <th class="num">Wrong</th>
                            <th class="num">Skipped</th>
                            <th class="num">Accuracy</th>
                            <th class="num">Time</th>
                            <th class="num">Score</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${secRows.map(s => {
                            const sAtt = s.correct + s.wrong;
                            const sAcc = sAtt ? ((s.correct / sAtt) * 100).toFixed(1) + '%' : '—';
                            return `<tr>
                                <td><strong>${esc(s.name)}</strong></td>
                                <td class="num">${s.total}</td>
                                <td class="num">${sAtt}</td>
                                <td class="num pr-c-green">${s.correct}</td>
                                <td class="num pr-c-red">${s.wrong}</td>
                                <td class="num pr-c-muted">${s.skipped}</td>
                                <td class="num"><strong>${sAcc}</strong></td>
                                <td class="num">${fmtShortDur(s.timeMs)}</td>
                                <td class="num"><strong>${s.score}</strong> / ${s.maxScore}</td>
                            </tr>`;
                        }).join('')}
                        <tr class="total-row">
                            <td>Total</td>
                            <td class="num">${totalQs}</td>
                            <td class="num">${attempted}</td>
                            <td class="num pr-c-green">${correct}</td>
                            <td class="num pr-c-red">${wrong}</td>
                            <td class="num">${skipped}</td>
                            <td class="num">${accuracy.toFixed(1)}%</td>
                            <td class="num">${fmtClock(useTimeMs / 1000)}</td>
                            <td class="num">${score} / ${maxScore}</td>
                        </tr>
                    </tbody>
                </table>

                <div class="pr-sum-h2">Topic-wise Breakdown</div>
                <table class="pr-sum-table pr-sum-topic-table">
                    <thead>
                        <tr>
                            <th>Subject</th>
                            <th>Topic</th>
                            <th class="num">Total</th>
                            <th class="num">Correct</th>
                            <th class="num">Wrong</th>
                            <th class="num">Skipped</th>
                            <th class="num">Accuracy</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${topicOrder.map(t => {
                            const tAtt = t.correct + t.wrong;
                            const tAcc = tAtt ? ((t.correct / tAtt) * 100).toFixed(1) + '%' : '—';
                            return `<tr>
                                <td>${esc(t.subject)}</td>
                                <td>${esc(t.topic)}</td>
                                <td class="num">${t.total}</td>
                                <td class="num pr-c-green">${t.correct}</td>
                                <td class="num pr-c-red">${t.wrong}</td>
                                <td class="num pr-c-muted">${t.skipped}</td>
                                <td class="num"><strong>${tAcc}</strong></td>
                            </tr>`;
                        }).join('')}
                    </tbody>
                </table>
            </div>
        `;

        const reviewBodyHtml = buildSectionsHtml(payload, 'summary', null);
        return prepareAndPrint(sumPageHtml + reviewBodyHtml, btn, `${title} — Summary & Solutions`, 'RESPONSE & SOLUTIONS');
    }

    // ==================== ADAPTERS ====================
    function buildTestCafePayload(usePending) {
        const test = (usePending && typeof pendingTest !== 'undefined' && pendingTest)
            ? pendingTest
            : (typeof TS !== 'undefined' && TS.test ? TS.test : null);
        if (!test) return null;

        let g = 0;
        const sections = (test.sections || []).map(sec => ({
            name: sec.name || 'Section',
            questions: (sec.questions || []).map(q => {
                const idx = g++;
                return {
                    ...q,
                    _answerKey: idx,
                    marking: q.marking || sec.marking || test.marking || { correct: 4, incorrect: -1 }
                };
            })
        }));

        const answers = (!usePending && typeof TS !== 'undefined' && TS.answers) ? TS.answers : {};
        const r = (!usePending && typeof TS !== 'undefined' && TS.result) ? TS.result : null;
        return {
            title: test.displayName || test.name || 'Quizzy Test',
            subtitle: 'Test Cafe Practice Paper',
            duration: test.duration || 180,
            marking: test.marking || { correct: 4, incorrect: -1 },
            syllabusContent: test.syllabus && test.syllabus.content ? test.syllabus.content : '',
            sections,
            answers,
            totalTimeMs: r ? r.totalTimeMs : undefined,
            submittedAt: (r && r.submittedAt) || (typeof TS !== 'undefined' && TS.endedAt) || Date.now()
        };
    }

    function exportFromTestCafe(mode, btn, usePending) {
        const payload = buildTestCafePayload(usePending);
        if (!payload) { alert('No test loaded to export.'); return; }
        if (mode === 'paper') return exportQuestionPaper(payload, btn);
        if (mode === 'solutions') return exportSolutionsPdf(payload, btn);
        if (mode === 'summary') return exportSummaryPdf(payload, btn);
    }

    function groupQuestionsBySection(qsList) {
        const map = new Map();
        (qsList || []).forEach((q, idx) => {
            const secName = q.chapterName || q.chapter || q.subject || (typeof currentChapter !== 'undefined' && currentChapter ? currentChapter.name : 'Questions');
            if (!map.has(secName)) map.set(secName, []);
            map.get(secName).push({
                ...q,
                _answerKey: idx,
                marking: q.marking || { correct: 4, incorrect: -1 }
            });
        });
        return Array.from(map.entries()).map(([name, qs]) => ({ name, questions: qs }));
    }

    function exportFromQuestionCafe(mode, btn) {
        const qs = (typeof questions !== 'undefined' && Array.isArray(questions)) ? questions : [];
        if (!qs.length) { alert('No questions available to export.'); return; }
        const title = (typeof currentChapter !== 'undefined' && currentChapter && currentChapter.name) || 'Quizzy Custom Test';
        const durMin = (typeof testTimeLimit !== 'undefined' && testTimeLimit) ? Math.max(1, Math.round(testTimeLimit / 60)) : 30;
        const elapsedMs = (typeof testStartTime !== 'undefined' && testStartTime) ? Math.max(0, Date.now() - testStartTime) : 0;
        const payload = {
            title,
            subtitle: 'Question Cafe Test Paper',
            duration: durMin,
            marking: { correct: 4, incorrect: -1 },
            sections: groupQuestionsBySection(qs),
            answers: (typeof userAnswers !== 'undefined' && userAnswers) ? userAnswers : {},
            totalTimeMs: elapsedMs,
            submittedAt: Date.now()
        };
        if (mode === 'paper') return exportQuestionPaper(payload, btn);
        if (mode === 'solutions') return exportSolutionsPdf(payload, btn);
        if (mode === 'summary') return exportSummaryPdf(payload, btn);
    }

    function exportFromCustomBuilder(mode, btn) {
        if (typeof buildCustomTestQuestions !== 'function') {
            alert('Custom test builder is not ready.');
            return;
        }
        const qs = buildCustomTestQuestions();
        if (!qs.length) { alert('Please select at least one topic with questions.'); return; }
        const drawerTimer = document.getElementById('ctDrawerTimerInput');
        const mainTimer = document.getElementById('ctTimerInput');
        let mins = 30;
        if (drawerTimer && drawerTimer.value) mins = parseInt(drawerTimer.value, 10) || 30;
        else if (mainTimer && mainTimer.value) mins = parseInt(mainTimer.value, 10) || 30;
        const topicCount = (typeof customTestSelection !== 'undefined' && customTestSelection) ? Object.keys(customTestSelection).length : 0;
        const payload = {
            title: topicCount ? `Custom Test (${topicCount} topics)` : 'Quizzy Custom Test',
            subtitle: 'Question Cafe Custom Test',
            duration: Math.max(1, mins),
            marking: { correct: 4, incorrect: -1 },
            sections: groupQuestionsBySection(qs),
            answers: {},
            submittedAt: Date.now()
        };
        if (mode === 'paper') return exportQuestionPaper(payload, btn);
        if (mode === 'solutions') return exportSolutionsPdf(payload, btn);
    }

    window.QuizzyPdfExport = {
        exportQuestionPaper,
        exportSolutionsPdf,
        exportSummaryPdf,
        exportFromTestCafe,
        exportFromQuestionCafe,
        exportFromCustomBuilder
    };
})();
