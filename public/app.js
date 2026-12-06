/* 词卡 · 前端逻辑：翻转自测 / 间隔复习 / 选择与听写 */

const S = {
  deckId: localStorage.getItem('wm.deck') || 'taste',
  decks: [],
  words: [],
  stats: null,
  queue: [],
  i: 0,
  peek: null,
  reviewLog: new Map(),
  revealed: false,
  shownAt: 0,
  done: 0,
  wrong: [],
  busy: false,
  view: 'learn',
  quiz: null,
  mode: localStorage.getItem('wm.mode') === 'wrong' ? 'wrong' : 'all',
  quizScore: { right: 0, total: 0 },
  quizSeen: new Set(),
  quizWrong: new Set(),
  quizHistory: [],
  quizPos: -1,
  quizReview: false,
  quizTotal: 0,
  quizOnly: [],
  quizMode: 'all',
  quizBankId: '',
  quizStale: false,
  quizBanks: [],
  bankEditId: '',
  bankEditTitle: '',
  bankEditWords: [],
  bankPool: [],
  bankQuery: '',
  adminTab: 'words',
  wordPick: new Set(),
  adminPageIds: [],
  quizDone: false,
  spellHint: false,
  answered: false,
  mastery: false,
  round: 1,
  roundWrong: [],
  roundsLog: [],
  modalWordId: null,
  ai: { enabled: false, model: '' },
  wrongWords: [],
  wrongPage: 1,
  wrongFilterDeck: 'all',
  wrongFilterDate: 'all',
  wordQuery: '',
  wordPage: 1,
  deckQuery: '',
  deckPage: 1,
  overview: [],
};

const WRONG_PAGE_SIZE = 10;

// 学习页选中翻译
const translateCache = new Map();
let translateSeq = 0;
let translateSource = '';
let translateRect = null;
let translateGuardUntil = 0;


const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) =>
  String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
  });
  if (!res.ok) {
    let msg = `请求失败（${res.status}）`;
    try {
      const data = await res.json();
      if (data?.error) msg = data.error;
    } catch {}
    throw new Error(msg);
  }
  return res.json();
}

/* ---------------- 学习页选中翻译 ---------------- */

function hideTranslate() {
  const el = $('#ai-translate');
  if (!el) return;
  el.hidden = true;
  translateSeq++;
  translateSource = '';
  translateRect = null;
}

function selectionInCard() {
  if (S.view !== 'learn') return null;
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const text = sel.toString().replace(/\s+/g, ' ').trim();
  if (!text || !/[A-Za-z\u4e00-\u9fa5]/.test(text)) return null;
  const range = sel.getRangeAt(0);
  const node = range.commonAncestorContainer;
  const el = node.nodeType === 1 ? node : node.parentElement;
  if (!el) return null;
  if (el.closest('#ai-translate')) return { own: true, text, range };
  const wrap = $('#card-wrap');
  if (!wrap || !wrap.contains(el)) return null;
  return { own: false, text, range };
}

function positionTranslate(rect) {
  const el = $('#ai-translate');
  if (!el || !rect) return;
  const pad = 10;
  const w = el.offsetWidth || 320;
  const h = el.offsetHeight || 120;
  let left = rect.left + rect.width / 2 - w / 2;
  left = Math.max(pad, Math.min(left, window.innerWidth - w - pad));
  let top = rect.top - h - 10;
  if (top < pad) top = Math.min(rect.bottom + 10, window.innerHeight - h - pad);
  el.style.left = `${Math.round(left)}px`;
  el.style.top = `${Math.round(Math.max(pad, top))}px`;
}

function showTranslateMessage(message) {
  const out = $('#ai-translate-out');
  if (!out) return;
  out.className = 'ai-translate-out error';
  out.textContent = message;
  positionTranslate(translateRect);
}

function renderTranslate(text, translation, error) {
  const out = $('#ai-translate-out');
  if (!out) return;
  out.className = 'ai-translate-out';
  out.textContent = '';
  if (error) {
    out.classList.add('error');
    out.textContent = `翻译失败：${error}`;
    const retry = document.createElement('button');
    retry.className = 'ai-translate-retry';
    retry.textContent = '重试';
    retry.addEventListener('click', () => requestTranslation(text));
    out.append(retry);
  } else {
    out.textContent = translation;
  }
  positionTranslate(translateRect);
}

function requestTranslation(text) {
  const cached = translateCache.get(text);
  if (cached) {
    renderTranslate(text, cached, '');
    return;
  }
  const out = $('#ai-translate-out');
  if (!out) return;
  const seq = ++translateSeq;
  out.className = 'ai-translate-out loading';
  out.textContent = '翻译中…';
  positionTranslate(translateRect);
  api('/api/ai/translate', {
    method: 'POST',
    body: JSON.stringify({ text }),
  })
    .then(({ translation }) => {
      if (seq !== translateSeq) return;
      if (translateCache.size >= 60) {
        translateCache.delete(translateCache.keys().next().value);
      }
      translateCache.set(text, translation);
      renderTranslate(text, translation, '');
    })
    .catch((e) => {
      if (seq !== translateSeq) return;
      renderTranslate(text, '', e.message || '翻译失败');
    });
}

function showTranslate(text, range) {
  const el = $('#ai-translate');
  if (!el) return;
  const rect = range.getBoundingClientRect();
  if (!rect || (!rect.width && !rect.height)) return;
  translateSource = text;
  translateRect = rect;
  translateGuardUntil = Date.now() + 400;

  const src = $('#ai-translate-src');
  if (src) src.textContent = text.length > 160 ? `${text.slice(0, 160)}…` : text;
  el.hidden = false;
  el.style.visibility = 'hidden';
  positionTranslate(rect);
  el.style.visibility = '';

  if (!S.ai.enabled) {
    showTranslateMessage('还没有配置 DeepSeek key，去管理页看看配置方法。');
  } else if (text.length > 300) {
    showTranslateMessage('选中内容太长，最多 300 字。');
  } else {
    requestTranslation(text);
  }
}

function checkSelection() {
  const info = selectionInCard();
  if (!info) return;
  if (info.own) return;
  const el = $('#ai-translate');
  if (info.text === translateSource && el && !el.hidden) return;
  showTranslate(info.text, info.range);
}

/* ---------------- 初始化 ---------------- */

async function init() {
  const savedQuizMode = localStorage.getItem('wm.quizMode') || localStorage.getItem('wm.mode');
  S.quizMode = ['all', 'wrong', 'bank'].includes(savedQuizMode) ? savedQuizMode : 'all';
  const savedAdminTab = localStorage.getItem('wm.adminTab');
  S.adminTab = ['words', 'banks', 'wrong', 'data'].includes(savedAdminTab) ? savedAdminTab : 'words';
  S.quizBankId = localStorage.getItem('wm.quizBank') || '';
  try {
    const state = await api(`/api/state?deck=${encodeURIComponent(S.deckId)}`);
    if (!state.decks.some((d) => d.id === S.deckId)) S.deckId = state.decks[0].id;
    S.decks = state.decks;
    S.words = state.words;
    S.stats = state.stats;
    renderDecks();
    renderToday();
    await loadAiStatus();
    await loadWrong();
    await loadQuizBanks();
    renderModeBar();
    await startSession();
    const initial = location.hash.replace('#', '');
    if (initial.startsWith('print/')) {
      const [, kind, id] = initial.split('/');
      if (kind === 'wrong') openPrint('wrong', null, 'admin');
      else if (kind === 'deck' && id) openPrint('deck', decodeURIComponent(id), 'decks');
      return;
    }
    if (['quiz', 'stats', 'admin', 'decks'].includes(initial)) switchView(initial);
  } catch (err) {
    console.error(err);
    const network = err instanceof TypeError || /fetch|network|load failed/i.test(err.message || '');
    $('#card-wrap').innerHTML = network
      ? `<div class="done"><h2>服务没连上</h2><p>请确认 server.js 正在运行。</p></div>`
      : `<div class="done"><h2>页面出错了</h2><p>${esc(err.message || err)}</p></div>`;
  }
}

function recentDecks() {
  const list = [...S.decks].sort((a, b) => {
    const ta = a.lastOpenedAt || '';
    const tb = b.lastOpenedAt || '';
    if (ta !== tb) return tb.localeCompare(ta);
    return (b.sort ?? 0) - (a.sort ?? 0);
  });
  const top = list.slice(0, 3);
  if (!top.some((d) => d.id === S.deckId)) {
    const current = S.decks.find((d) => d.id === S.deckId);
    if (current) top.unshift(current);
  }
  return top;
}

function renderDecks() {
  const recent = recentDecks();
  $('#decks').innerHTML =
    recent
      .map(
        (d) =>
          `<button class="deck ${d.id === S.deckId ? 'active' : ''}" data-deck="${esc(d.id)}">${esc(
            d.title
          )}<span style="opacity:.5"> · ${d.total}</span></button>`
      )
      .join('') +
    `<button class="deck deck-all" data-decks-page="1">全部 ${S.decks.length} 个 →</button>`;
}

function renderToday() {
  updateModeBar();
  const s = S.stats;
  if (!s || !s.todayReviews) {
    $('#today').textContent = '今天还没开始';
    return;
  }
  $('#today').textContent = `今日 ${s.todayReviews} 次 · 正确率 ${s.accuracy}%`;
}

/* ---------------- 学习 ---------------- */

async function startSession() {
  S.mastery = false;
  S.round = 1;
  S.roundWrong = [];
  S.roundsLog = [];
  S.peek = null;
  S.reviewLog = new Map();
  S.i = 0;
  S.done = 0;
  S.wrong = [];
  S.busy = false;

  if (S.mode === 'wrong') {
    await loadWrong();
    S.queue = filteredWrong();
    renderToday();
    updateSessionBar(S.queue.length, 0);
    if (!S.queue.length) {
      renderIdle();
      return;
    }
    renderCard();
    return;
  }

  const q = await api(`/api/queue?deck=${encodeURIComponent(S.deckId)}&limit=60`);
  S.queue = q.items;
  S.stats = q.stats;
  renderToday();
  if (!S.queue.length) {
    renderIdle();
    updateSessionBar(0, 0);
    return;
  }
  renderCard();
  updateSessionBar(S.queue.length, 0);
}

function updateSessionBar(total, done) {
  $('#session-count').textContent = `${done} / ${total}`;
  $('#session-fill').style.width = total ? `${(done / total) * 100}%` : '0%';
  $('#session-label').textContent = S.mastery
    ? `第 ${S.round} 轮闯关`
    : S.mode === 'wrong'
      ? '错题模式'
      : total
        ? '今日复习'
        : '今日任务';
}

function renderCard(index = null) {
  hideTranslate();
  const peeking = Number.isInteger(index);
  const idx = peeking ? index : S.i;
  const w = S.queue[idx];
  if (!w) return;
  S.peek = peeking ? idx : null;
  S.revealed = peeking;
  S.shownAt = Date.now();
  $('#actions').style.display = peeking ? 'none' : 'flex';
  $('#btn-forgot').disabled = true;
  $('#btn-got').disabled = true;

  const chunks = (w.chunks || []).map((c) => `<span class="chunk">${esc(c)}</span>`).join('');
  const extracts = (w.extracts || []).map((e) => `<span>${esc(e)}</span>`).join('');

  $('#card-wrap').innerHTML = `
    <div class="card" id="card">
      <div class="card-inner">
        <div class="face front">
          ${w.pos || w.progress.wrongCount >= 2 ? `<div class="pos">${esc(w.pos || '')}${
            w.progress.wrongCount >= 2 ? ' <span class="hard-badge">难词</span>' : ''
          }</div>` : ''}
          <h1 class="word">${esc(w.word)}</h1>
          <div class="ipa">${esc(w.ipa)}
            <button class="speak" data-say="${esc(w.word)}" title="听发音 (S)">🔊</button>
            <button class="speak speak-slow" data-say="${esc(w.word)}" data-slow="1" title="慢速再听一遍">🐢</button>
          </div>
          <div class="front-def">
            <span class="label">英文解释</span>
            <p>${esc(w.enDef || '待补齐')}</p>
          </div>
          <div class="front-hint">看英文解释，回想中文意思</div>
          <div class="flip-hint">点卡片或按空格翻面</div>
        </div>
        <div class="face back">
          <div class="back-top">
            <span class="cn">${esc(w.cn || '待补齐')}${w.deckTitle ? `<span class="deck-tag">${esc(w.deckTitle)}</span>` : ''}</span>
            ${w.pos ? `<span class="pos">${esc(w.pos)}</span>` : ''}
            ${w.image ? `<img class="back-thumb" src="${esc(w.image)}" alt="" />` : ''}
            <button class="speak back-speak" data-say="${esc(w.word)}" title="听发音 (S)">🔊</button>
          </div>
          <div class="back-body ${w.image ? 'has-image' : ''}">
            ${
              w.image
                ? `<figure class="card-image"><img src="${esc(w.image)}" alt="${esc(w.word)} 的配图" /></figure>`
                : ''
            }
            <div class="col">
              <div class="def-block">
                <span class="label">英文解释</span>
                <p>${esc(w.enDef || '待补齐')}</p>
              </div>
              <div class="hook-block">
                <span class="label">主钩</span>
                <p>${esc(w.hook || '还没有主钩，去管理页点 AI 补齐')}</p>
              </div>
              ${w.altHook ? `<div class="row"><span class="label">备钩</span><p>${esc(w.altHook)}</p></div>` : ''}
            </div>
            <div class="col">
              <div class="row"><span class="label">音节</span><p>${esc(w.syllables)}</p></div>
              <div class="row"><span class="label">词块</span><p>${chunks}</p></div>
              ${w.family ? `<div class="row"><span class="label">词族</span><p>${esc(w.family)}</p></div>` : ''}
              <div class="example">${esc(w.example)}</div>
              <div class="extract">${extracts}</div>
            </div>
          </div>
        </div>
      </div>
    </div>`;

  const card = $('#card');
  card.addEventListener('click', (e) => {
    if (e.target.closest('.speak')) return;
    if (String(window.getSelection()?.toString() || '').trim()) return;
    if (Date.now() < translateGuardUntil) return;
    if (!S.revealed) flip();
  });
  card.querySelectorAll('.speak').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      speak(w.word, btn.dataset.slow ? 0.62 : 1);
    });
  });
  preloadAudio(w.word);
  preloadAudio(S.queue[S.i + 1]?.word);

  if (peeking) card.classList.add('flipped');

  const peekBar = $('#peek-bar');
  if (peekBar) peekBar.classList.toggle('hidden', !peeking);
  const prevChip = $('#btn-prev-card');
  if (prevChip) prevChip.disabled = S.i === 0 && !peeking;

  if (peeking) {
    const remembered = S.reviewLog.get(w.id);
    $('#peek-info').textContent = `第 ${idx + 1} / ${S.queue.length} 张 · ${
      remembered === undefined ? '未评' : remembered ? '记住了' : '没记住'
    }`;
    $('#peek-prev').disabled = idx <= 0;
    $('#peek-next').disabled = false;
  }
}

function renderCurrent() {
  if (S.i >= S.queue.length) renderDone();
  else renderCard();
}

function flip() {
  if (S.revealed) return;
  S.revealed = true;
  $('#card')?.classList.add('flipped');
  $('#btn-forgot').disabled = false;
  $('#btn-got').disabled = false;
}

function syncProgress(wordId, p) {
  const w = S.words.find((x) => x.id === wordId);
  if (!w || !p) return;
  w.progress = {
    ...w.progress,
    box: p.box,
    dueAt: p.due_at,
    total: p.total,
    correct: p.correct,
    wrongCount: p.wrong_count,
    lastResult: p.last_result,
    lastReviewedAt: p.last_reviewed_at,
  };
}

async function review(remembered) {
  if (!S.revealed || S.busy || S.peek !== null) return;
  const w = S.queue[S.i];
  S.busy = true;
  $('#btn-forgot').disabled = true;
  $('#btn-got').disabled = true;
  try {
    const res = await api(`/api/review?deck=${encodeURIComponent(S.deckId)}`, {
      method: 'POST',
      body: JSON.stringify({
        wordId: w.id,
        remembered,
        mode: 'flip',
        elapsedMs: Date.now() - S.shownAt,
      }),
    });
    S.stats = res.stats;
    syncProgress(w.id, res.progress);
    S.reviewLog.set(w.id, remembered);
    S.peek = null;
    loadWrong();
    renderToday();
    S.done++;
    if (!remembered) {
      S.wrong.push(w);
      if (S.mastery) S.roundWrong.push(w);
    }
    S.i++;
    updateSessionBar(S.queue.length, S.done);
    if (S.i >= S.queue.length) {
      if (S.mastery) endRound();
      else renderDone();
    } else renderCard();
  } catch (err) {
    console.error(err);
    toast('保存失败，检查服务');
  } finally {
    S.busy = false;
  }
}

function renderDone() {
  $('#actions').style.display = 'none';
  $('#peek-bar')?.classList.add('hidden');
  const prevChip = $('#btn-prev-card');
  if (prevChip) prevChip.disabled = S.i === 0;
  const total = S.queue.length;
  const wrong = S.wrong.length;
  const right = total - wrong;
  $('#card-wrap').innerHTML = `
    <div class="done">
      <h2>这一轮完了</h2>
      <p>${wrong ? '有 ' + wrong + ' 个词需要再练一遍。' : '全部记住了，明天会按间隔再考你一次。'}</p>
      <div class="done-stats">
        <div><b>${total}</b><span>复习</span></div>
        <div><b>${right}</b><span>记住</span></div>
        <div><b>${wrong}</b><span>没记住</span></div>
      </div>
      <div class="done-actions">
        ${wrong ? `<button class="btn primary" id="again">再练没记住的 ${wrong} 个</button>` : ''}
        <button class="btn ghost" id="to-quiz">去自测</button>
      </div>
    </div>`;
  $('#again')?.addEventListener('click', () => {
    S.queue = S.wrong.slice();
    S.i = 0;
    S.done = 0;
    S.wrong = [];
    renderCard();
    updateSessionBar(S.queue.length, 0);
  });
  $('#to-quiz').addEventListener('click', () => switchView('quiz'));
}

function renderIdle() {
  const next = nextDue();
  const wrongMode = S.mode === 'wrong';
  $('#actions').style.display = 'none';
  $('#card-wrap').innerHTML = `
    <div class="done">
      <h2>${wrongMode ? '没有符合条件的错词' : '今天的词都过完了'}</h2>
      <p>${
        wrongMode
          ? '换个词库或时间试试，或者切回全部模式。'
          : next
            ? `下一次复习在 ${next}。`
            : '去自测里再练几轮吧。'
      }</p>
      <div class="done-actions">
        ${
          wrongMode
            ? '<button class="btn primary" id="to-all">切到全部模式</button>'
            : '<button class="btn primary" id="to-quiz">去自测</button>'
        }
        <button class="btn ghost" id="to-stats">看进度</button>
      </div>
    </div>`;
  $('#to-all')?.addEventListener('click', () => setMode('all'));
  $('#to-quiz')?.addEventListener('click', () => switchView('quiz'));
  $('#to-stats').addEventListener('click', () => switchView('stats'));
}

function nextDue() {
  const now = Date.now();
  const times = S.words
    .map((w) => new Date(w.progress.dueAt).getTime())
    .filter((t) => t > now)
    .sort((a, b) => a - b);
  return times.length ? relTime(new Date(times[0]).toISOString()) : null;
}

function relTime(iso) {
  const diff = new Date(iso).getTime() - Date.now();
  if (diff <= 0) return '现在';
  const min = Math.round(diff / 60000);
  if (min < 60) return `${min} 分钟后`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} 小时后`;
  const d = Math.round(h / 24);
  return `${d} 天后`;
}

/* ---------------- 自测 ---------------- */

async function loadQuiz() {
  S.answered = false;
  S.spellHint = false;
  try {
    const data = await api(`/api/quiz?${quizParams().toString()}`);
    if (data.done) {
      S.quiz = null;
      renderQuizDone();
      return;
    }
    S.quiz = data;
    S.quizTotal = data.total || S.quizTotal;
    S.quizSeen.add(data.wordId);
    S.quizHistory.push({ quiz: data, answered: false, correct: null, result: null, userAnswer: '' });
    S.quizPos = S.quizHistory.length - 1;
    S.quizReview = false;
    S.quizDone = false;
    renderQuizScore();
    renderQuiz();
  } catch (err) {
    console.error(err);
    toast('出题失败');
  }
}

function quizParams(extra = {}) {
  const params = new URLSearchParams({ deck: S.deckId, type: 'spell' });
  if (S.quizOnly.length) {
    // 只测错的等临时子集：直接按 ID 出题
    params.set('scope', 'custom');
    params.set('only', S.quizOnly.join(','));
  } else if (S.quizMode === 'bank') {
    params.set('scope', 'bank');
    if (S.quizBankId) params.set('bank', S.quizBankId);
  } else {
    params.set('scope', S.quizMode);
    if (S.quizMode === 'wrong') {
      const since = wrongSince();
      if (since) params.set('since', since);
      if (S.wrongFilterDeck !== 'all') params.set('wrongDeck', S.wrongFilterDeck);
    }
  }
  if (S.quizSeen.size) params.set('exclude', [...S.quizSeen].join(','));
  for (const [key, value] of Object.entries(extra)) {
    if (value) params.set(key, String(value));
  }
  return params;
}

function resetQuizState() {
  S.quiz = null;
  S.quizHistory = [];
  S.quizPos = -1;
  S.quizReview = false;
  S.quizSeen = new Set();
  S.quizWrong = new Set();
  S.quizScore = { right: 0, total: 0 };
  S.quizTotal = 0;
  S.quizOnly = [];
  S.quizDone = false;
  const score = $('#quiz-score');
  if (score) score.textContent = '0 / 0';
}

function startQuizRound(only = []) {
  resetQuizState();
  S.quizOnly = only.slice();
  updateModeBar();
  if (S.quizMode === 'bank' && !S.quizBankId) {
    S.quiz = null;
    S.quizDone = true;
    S.quizTotal = 0;
    S.quizScore = { right: 0, total: 0 };
    renderQuizDone();
    return;
  }
  return loadQuiz();
}

function renderQuizDone() {
  S.quizDone = true;
  const prevBtn = $('#quiz-prev');
  if (prevBtn) prevBtn.disabled = true;
  const nextBtn = $('#quiz-next');
  if (nextBtn) nextBtn.disabled = true;
  const total = S.quizScore.total;
  if (!total) {
    if (S.quizMode === 'bank') {
      const bank = S.quizBanks.find((b) => b.id === S.quizBankId);
      const noBank = !bank;
      const empty = !bank || !bank.total;
      $('#quiz-score').textContent = '0 / 0';
      $('#quiz-body').innerHTML = `
        <div class="done">
          <h2>${
            noBank ? '还没有自测题库' : empty ? `「${esc(bank.title)}」还没有单词` : '这个题库暂时没有可测的词'
          }</h2>
          <p>去管理页的「自测题库」里创建题库、添加单词，再回来自测。</p>
          <div class="done-actions">
            <button class="btn primary" id="quiz-bank-go-admin">去管理题库</button>
            <button class="btn ghost" id="quiz-empty-back">去学习</button>
          </div>
        </div>`;
      $('#quiz-bank-go-admin').addEventListener('click', openBankAdmin);
      $('#quiz-empty-back').addEventListener('click', () => switchView('learn'));
      return;
    }
    if (S.quizMode === 'all') {
      $('#quiz-score').textContent = '0 / 0';
      $('#quiz-body').innerHTML = `
        <div class="done">
          <h2>这个词库还没有可测的单词</h2>
          <p>先去管理页添加单词，或者切到自选模式挑一个题库。</p>
          <div class="done-actions">
            <button class="btn primary" id="quiz-empty-admin">去管理页</button>
            <button class="btn ghost" id="quiz-empty-back">去学习</button>
          </div>
        </div>`;
      $('#quiz-empty-admin').addEventListener('click', () => switchView('admin'));
      $('#quiz-empty-back').addEventListener('click', () => switchView('learn'));
      return;
    }
    $('#quiz-score').textContent = '0 / 0';
    $('#quiz-body').innerHTML = `
      <div class="done">
        <h2>没有可测的错题</h2>
        <p>${
          S.wrongFilterDeck !== 'all' || S.wrongFilterDate !== 'all'
            ? '当前筛选下没有错题，换个词库或时间试试。'
            : '错词本是空的。先去学几个词，答错的会自动进来。'
        }</p>
        <div class="done-actions">
          <button class="btn primary" id="quiz-empty-back">去学习</button>
        </div>
      </div>`;
    $('#quiz-empty-back').addEventListener('click', () => switchView('learn'));
    return;
  }
  const right = S.quizScore.right;
  const wrong = S.quizWrong.size;
  const rate = total ? Math.round((right / total) * 100) : 0;
  $('#quiz-score').textContent = `${total} / ${total}`;
  $('#quiz-body').innerHTML = `
    <div class="done">
      <h2>这一组测完了</h2>
      <p>${total} 个词都过了一遍，${wrong ? `有 ${wrong} 个没答对` : '全部答对'}。</p>
      <div class="done-stats">
        <div><b>${total}</b><span>题</span></div>
        <div><b>${right}</b><span>答对</span></div>
        <div><b>${rate}%</b><span>正确率</span></div>
      </div>
      <div class="done-actions">
        ${wrong ? `<button class="btn primary" id="quiz-wrong">只测错的 ${wrong} 个</button>` : ''}
        <button class="btn ${wrong ? 'ghost' : 'primary'}" id="quiz-again">再来一轮</button>
        <button class="btn ghost" id="quiz-back">去学习</button>
      </div>
    </div>`;
  $('#quiz-wrong')?.addEventListener('click', () => startQuizRound([...S.quizWrong]));
  $('#quiz-again').addEventListener('click', () => startQuizRound());
  $('#quiz-back').addEventListener('click', () => switchView('learn'));
}

function renderQuiz() {
  const q = S.quiz;
  if (!q) return;
  S.quizReview = false;
  updateQuizNav();
  const body = $('#quiz-body');

  if (q.type === 'spell') {
    body.innerHTML = `
      <div class="q-card">
        <div class="q-kicker">听音写词 · 先听再写</div>
        ${
          q.enDef
            ? `<div class="def-block spell-def">
                 <span class="label">英文解释</span>
                 <p>${esc(q.enDef)}</p>
                 <p>${esc(q.prompt)} · ${esc(q.ipa)}</p>
               </div>`
            : ''
        }
        ${
          q.sentence
            ? `<div class="def-block">
                 <span class="label">例句填空</span>
                 <p class="cloze-sentence" style="margin:0">${esc(q.sentence)}</p>
               </div>`
            : ''
        }
        <div class="listen-row">
          <button class="btn small" id="play-big">🔊 再听一遍</button>
          <button class="link-btn" id="play-slow">🐢 慢速</button>
          <button class="link-btn" id="toggle-hint">${S.spellHint ? '隐藏提示' : '看提示'}</button>
        </div>
        <div class="spell-hint ${S.spellHint ? '' : 'hidden'}" id="spell-hint">
          <span class="q-sub" style="margin:0">${esc(q.prompt)} · ${esc(q.ipa)}</span>
          ${q.image ? `<img class="hint-img" src="${esc(q.image)}" alt="词义提示图" />` : ''}
        </div>
        <div class="spell-box">
          <input class="spell-input" id="spell-input" autocomplete="off" autocapitalize="off"
                 spellcheck="false" placeholder="听到什么就写什么" />
        </div>
        <button class="btn primary" id="check" style="width:100%">检查</button>
        <div id="q-fb"></div>
      </div>`;
    const input = $('#spell-input');
    input.focus();
    const play = () => speak(q.answer || '');
    preloadAudio(q.answer || '');
    $('#play-big').addEventListener('click', play);
    $('#play-slow').addEventListener('click', () => speak(q.answer || '', 0.62));
    $('#toggle-hint').addEventListener('click', () => {
      S.spellHint = !S.spellHint;
      $('#spell-hint').classList.toggle('hidden', !S.spellHint);
      $('#toggle-hint').textContent = S.spellHint ? '隐藏提示' : '看提示';
    });
    $('#check').addEventListener('click', submitSpell);
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.shiftKey) return;
      e.preventDefault();
      e.stopPropagation();
      submitSpell();
    });
    // setTimeout(play, 250);
    return;
  }


}


async function submitSpell() {
  if (S.answered) return;
  const input = $('#spell-input');
  const value = input.value.trim();
  if (!value) return;
  S.answered = true;
  $('#check').disabled = true;
  try {
    const res = await api(`/api/quiz/answer?deck=${encodeURIComponent(S.deckId)}`, {
      method: 'POST',
      body: JSON.stringify({ wordId: S.quiz.wordId, type: S.quiz.type, answer: value }),
    });
    S.stats = res.stats;
    syncProgress(S.quiz.wordId, res.progress);
    loadWrong();
    renderToday();
    S.quizScore.total++;
    if (res.correct) S.quizScore.right++;
    else S.quizWrong.add(S.quiz.wordId);
    const entryS = S.quizHistory[S.quizPos];
    if (entryS) {
      entryS.answered = true;
      entryS.correct = res.correct;
      entryS.result = res;
      entryS.userAnswer = value;
    }
    renderQuizScore();
    input.disabled = true;
    input.style.borderColor = res.correct ? 'var(--accent)' : 'var(--warn)';
    showFeedback(res);
  } catch (err) {
    console.error(err);
    toast('判定失败');
  }
}

function feedbackImage(src) {
  return src ? `<img class="feedback-img" src="${esc(src)}" alt="单词配图" />` : '';
}

function showFeedback(res) {
  const fb = $('#q-fb');
  fb.className = `feedback ${res.correct ? 'ok' : 'no'}`;
  const text = res.correct
    ? `✓ 对了 —— <b>${esc(res.answer)}</b> ${esc(res.cn)}<br>${esc(res.example)}`
    : `✗ 正确答案是 <b>${esc(res.answer)}</b>（${esc(res.cn)}）<br>${esc(res.hook)}`;
  fb.innerHTML = `<div class="feedback-text">${text}</div>${feedbackImage(res.image)}`;
  updateQuizNav();
}

function updateQuizNav() {
  const prev = $('#quiz-prev');
  if (prev) prev.disabled = S.quizPos <= 0;
  const next = $('#quiz-next');
  if (next) {
    if (S.quizDone) next.disabled = true;
    else if (S.quizReview) next.disabled = false;
    else next.disabled = !S.answered;
  }
}

function quizGoTo(pos) {
  if (pos < 0 || pos >= S.quizHistory.length) return;
  S.quizPos = pos;
  const entry = S.quizHistory[pos];
  if (entry.answered) renderQuizReview(entry);
  else {
    S.quiz = entry.quiz;
    S.quizReview = false;
    S.answered = false;
    renderQuiz();
  }
}

function renderQuizReview(entry) {
  const q = entry.quiz;
  const r = entry.result || {};
  const kind = '听写';
  const prompt = q.prompt;

  S.quizReview = true;
  updateQuizNav();
  $('#quiz-body').innerHTML = `
    <div class="q-card">
      <div class="q-kicker">回看第 ${S.quizPos + 1} 题 · ${kind}</div>
      <h2 class="q-prompt">${esc(prompt)}</h2>
      ${q.ipa ? `<p class="q-sub">${esc(q.ipa)}</p>` : ''}
      <div class="feedback ${entry.correct ? 'ok' : 'no'}">
        <div class="feedback-text">
          ${entry.correct ? '✓ 答对了' : `✗ 正确答案是 <b>${esc(r.answer || '')}</b>`}
          ${entry.userAnswer ? `<br>你的答案：${esc(entry.userAnswer)}` : ''}
          ${r.cn ? `<br>${esc(r.cn)}` : ''}
          ${r.example ? `<br>${esc(r.example)}` : ''}
        </div>
        ${feedbackImage(r.image)}
      </div>
      <div class="next-row">
        <button class="btn primary small" id="rv-last" ${S.quizPos >= S.quizHistory.length - 1 ? 'disabled' : ''}>回到最新</button>
      </div>
    </div>`;
  $('#rv-last').addEventListener('click', () => quizGoTo(S.quizHistory.length - 1));
}

function renderQuizScore() {
  const total = S.quizTotal || 0;
  const seen = Math.min(S.quizSeen.size, total || S.quizSeen.size);
  $('#quiz-score').textContent = total
    ? `${seen} / ${total} · 对 ${S.quizScore.right}`
    : `对 ${S.quizScore.right}`;
}

/* ---------------- 进度 ---------------- */

function renderStats() {
  const s = S.stats;
  if (!s) return;
  $('#stat-grid').innerHTML = `
    <div class="stat"><b>${s.mastered}</b><span>已掌握</span></div>
    <div class="stat"><b>${s.learning}</b><span>学习中</span></div>
    <div class="stat"><b>${s.fresh}</b><span>待开始</span></div>
    <div class="stat"><b>${s.accuracy == null ? '—' : s.accuracy + '%'}</b><span>今日正确率</span></div>`;

  const max = Math.max(...s.boxes, 1);
  const names = ['0 天', '1 天', '2 天', '4 天', '7 天', '15 天'];
  $('#boxes').innerHTML = s.boxes
    .map(
      (n, i) => `
      <div class="boxrow">
        <span class="label" title="第 ${i} 箱">${names[i]}</span>
        <div class="track"><i style="width:${(n / max) * 100}%"></i></div>
        <span class="n">${n}</span>
      </div>`
    )
    .join('');

  $('#word-table').innerHTML = `
    <div class="trow head"><span>单词</span><span>中文</span><span>箱</span><span>下次</span><span>状态</span></div>
    ${S.words
      .map((w) => {
        const p = w.progress;
        const status = p.total === 0 ? '新词' : p.box >= 4 ? '已掌握' : '学习中';
        const cls = p.total === 0 ? 'fresh' : p.box >= 4 ? 'mastered' : '';
        return `<div class="trow">
          <span class="w">${esc(w.word)}</span>
          <span class="muted">${esc(w.cn)}</span>
          <span>${p.box}</span>
          <span class="due">${esc(relTime(p.dueAt))}</span>
          <span class="pill ${cls}">${status}</span>
        </div>`;
      })
      .join('')}`;

  const deck = S.decks.find((d) => d.id === S.deckId);
  const story = deck?.story || '';
  $('#story').innerHTML = story
    ? story.replace(/\b([a-zA-Z']+)\b/g, (m) => `<b>${m}</b>`)
    : '<span class="hint">还没有故事，点右上角「AI 串联」生成一个。</span>';
  $('#scene').textContent = deck?.scene || '';
  const aiBtn = $('#story-ai');
  if (aiBtn) {
    aiBtn.disabled = !S.ai.enabled;
    aiBtn.title = S.ai.enabled ? '用当前词库的单词生成一个故事' : '先在管理页配置 DeepSeek key';
  }
}

/* ---------------- 视图切换 ---------------- */

function switchView(view) {
  hideTranslate();
  closeWordBankPicker();
  S.view = view;
  if (['learn', 'quiz', 'stats', 'admin', 'decks'].includes(view)) {
    const target = `#${view}`;
    if (location.hash !== target) history.replaceState(null, '', target);
  }
  $$('.view').forEach((v) => v.classList.toggle('hidden', v.id !== `view-${view}`));
  const modeBar = $('#mode-bar');
  if (modeBar) modeBar.classList.toggle('hidden', view !== 'learn' && view !== 'quiz');
  renderModeBar();
  $$('#tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  if (view === 'stats') {
    api(`/api/state?deck=${encodeURIComponent(S.deckId)}`)
      .then((r) => {
        S.words = r.words;
        S.stats = r.stats;
        renderToday();
        renderStats();
      })
      .catch(() => {});
  }
  if (view === 'quiz') {
    if (S.quizStale) {
      S.quizStale = false;
      startQuizRound();
    } else if (!S.quiz && !S.quizDone) {
      startQuizRound();
    }
  }
  if (view === 'admin') {
    renderAdmin();
    switchAdminTab(S.adminTab);
  }
  if (view === 'decks') loadDecksOverview();
}

/* ---------------- 工具 ---------------- */

/* ---------------- 发音 ---------------- */

// 默认英音；想要美音，控制台执行 localStorage.setItem('wm.accent','us') 后刷新
const ACCENT = localStorage.getItem('wm.accent') === 'us' ? 'us' : 'uk';
const ACCENT_LANG = ACCENT === 'us' ? 'en-US' : 'en-GB';

const audioCache = new Map(); // 单词 -> 预加载好的 <audio>
const AUDIO_CACHE_MAX = 30;
let curAudio = null;

function audioUrl(word) {
  return `/api/audio?w=${encodeURIComponent(word)}&accent=${ACCENT}`;
}

// 缓存只留最近的 30 条，免得翻几百张卡时越攒越多
function trimAudioCache() {
  for (const key of [...audioCache.keys()]) {
    if (audioCache.size <= AUDIO_CACHE_MAX) break;
    const el = audioCache.get(key);
    if (el === curAudio) continue;
    audioCache.delete(key);
    try {
      el.pause();
      el.removeAttribute('src');
      el.load();
    } catch {}
  }
}

// 提前把录音拉进内存，点的时候几乎零延迟
function preloadAudio(word) {
  const w = String(word || '').trim();
  if (!w || typeof Audio === 'undefined' || audioCache.has(w)) return;
  const el = new Audio(audioUrl(w));
  el.preload = 'auto';
  audioCache.set(w, el);
  el.load();
  trimAudioCache();
}

// 录音是真人朗读，按原速播；慢速靠降速不变调
function playRecorded(word, rate) {
  return new Promise((resolve, reject) => {
    const w = String(word || '').trim();
    if (!w || typeof Audio === 'undefined') return reject(new Error('no audio support'));
    let el = audioCache.get(w);
    if (!el) {
      el = new Audio(audioUrl(w));
      el.preload = 'auto';
      audioCache.set(w, el);
      trimAudioCache();
    }
    if (curAudio && curAudio !== el) {
      try {
        curAudio.pause();
      } catch {}
    }
    curAudio = el;
    el.preservesPitch = true;
    el.webkitPreservesPitch = true;
    el.playbackRate = rate;
    el.volume = 1;

    const timer = setTimeout(() => reject(new Error('timeout')), 5000);
    el.onerror = () => {
      clearTimeout(timer);
      audioCache.delete(w);
      reject(new Error('audio unavailable'));
    };
    if (el.readyState >= 2 && el.currentTime > 0) {
      try {
        el.currentTime = 0;
      } catch {}
    }
    el.play().then(
      () => {
        clearTimeout(timer);
        resolve(true);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

let preferredVoice = null;

function refreshVoice() {
  if (!('speechSynthesis' in window)) return;
  const voices = speechSynthesis.getVoices();
  if (!voices.length) return;
  const en = voices.filter((v) => /^en([-_]|$)/i.test(v.lang));
  if (!en.length) return;

  // 优先挑「读得清楚」的那几款：在线神经语音 > 系统增强音 > 普通音
  const wanted = [
    'google us english',
    'google uk english female',
    'microsoft aria online',
    'microsoft jenny online',
    'microsoft zira',
    'ava',
    'allison',
    'samantha',
    'serena',
    'daniel',
    'karen',
    'moira',
    'tessa',
    'alex',
  ];
  for (const name of wanted) {
    const hit = en.find((v) => v.name.toLowerCase().includes(name));
    if (hit) {
      preferredVoice = hit;
      return;
    }
  }
  const lang = ACCENT_LANG.toLowerCase();
  preferredVoice =
    en.find((v) => v.lang.toLowerCase().replace('_', '-') === lang && v.localService) ||
    en.find((v) => /en[-_]GB/i.test(v.lang) && v.localService) ||
    en.find((v) => /en[-_]US/i.test(v.lang) && v.localService) ||
    en.find((v) => v.localService) ||
    en[0];
}

if ('speechSynthesis' in window) {
  refreshVoice();
  speechSynthesis.addEventListener?.('voiceschanged', refreshVoice);
}

// 录音拿不到（断网 / 服务没起来）时的兜底：系统朗读
function speakFallback(text, rate) {
  if (!('speechSynthesis' in window)) {
    toast('这个浏览器发不出声音');
    return;
  }
  if (!preferredVoice) refreshVoice();
  const u = new SpeechSynthesisUtterance(text);
  if (preferredVoice) u.voice = preferredVoice;
  u.lang = preferredVoice?.lang || ACCENT_LANG;
  u.rate = rate < 1 ? 0.6 : 0.9;
  u.pitch = 1;
  u.volume = 1;
  speechSynthesis.cancel();
  // Chrome 在 cancel 之后立刻 speak 会吞掉开头，隔一拍再播
  setTimeout(() => speechSynthesis.speak(u), 60);
}

function speak(text, rate = 1) {
  const word = String(text || '').trim();
  if (!word) return;
  playRecorded(word, rate).catch(() => speakFallback(word, rate));
}

let toastTimer = null;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 1800);
}

/* ---------------- 事件绑定 ---------------- */

$('#decks').addEventListener('click', async (e) => {
  if (e.target.closest('[data-decks-page]')) {
    switchView('decks');
    return;
  }
  const btn = e.target.closest('[data-deck]');
  if (!btn || btn.dataset.deck === S.deckId) return;
  S.deckId = btn.dataset.deck;
  localStorage.setItem('wm.deck', S.deckId);
  resetQuizState();
  const state = await api(`/api/state?deck=${encodeURIComponent(S.deckId)}`);
  S.decks = state.decks;
  S.words = state.words;
  S.stats = state.stats;
  renderDecks();
  renderToday();
  renderAdmin();
  if (S.view === 'decks') renderDecksPage();
  renderStats();
  await startSession();
});

$('#tabbar').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-view]');
  if (btn) switchView(btn.dataset.view);
});

$('#btn-forgot').addEventListener('click', () => review(false));
$('#btn-got').addEventListener('click', () => review(true));

function setMode(mode) {
  if (S.view === 'quiz') {
    if (mode === 'bank') {
      if (S.quizMode === 'bank') return;
      S.quizMode = 'bank';
      localStorage.setItem('wm.quizMode', 'bank');
      if (!S.quizBankId && S.quizBanks.length) {
        S.quizBankId = S.quizBanks[0].id;
        localStorage.setItem('wm.quizBank', S.quizBankId);
      }
      updateModeBar();
      startQuizRound();
      return;
    }
    if (mode === S.quizMode) return;
    S.quizMode = mode;
    localStorage.setItem('wm.quizMode', mode);
    updateModeBar();
    startQuizRound();
    return;
  }
  if (mode === 'bank' || mode === S.mode) return;
  S.mode = mode;
  localStorage.setItem('wm.mode', mode);
  updateModeBar();
  startSession();
}

function onModeFilterChange() {
  S.wrongPage = 1;
  renderWrongFilters();
  if (S.view === 'admin') renderWrongList();
  if (S.view === 'learn') startSession();
  else if (S.view === 'quiz') startQuizRound();
}

$('#mode-switch').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-mode]');
  if (btn) setMode(btn.dataset.mode);
});

$('#mode-deck').addEventListener('change', (e) => {
  S.wrongFilterDeck = e.target.value;
  onModeFilterChange();
});

$('#mode-date').addEventListener('change', (e) => {
  S.wrongFilterDate = e.target.value;
  onModeFilterChange();
});

$('#quiz-prev').addEventListener('click', () => quizGoTo(S.quizPos - 1));
$('#quiz-next').addEventListener('click', () => {
  if (S.quizReview) {
    if (S.quizPos < S.quizHistory.length - 1) quizGoTo(S.quizPos + 1);
    else loadQuiz();
  } else if (S.answered) loadQuiz();
});

$('#quiz-bank').addEventListener('change', (e) => {
  const id = e.target.value;
  if (!id) return;
  S.quizBankId = id;
  localStorage.setItem('wm.quizBank', id);
  renderQuizBankSelect();
  if (S.view === 'quiz' && S.quizMode === 'bank') startQuizRound();
});

$('#quiz-bank-manage').addEventListener('click', openBankAdmin);

$('#reset').addEventListener('click', async () => {
  if (!confirm('清空本词库的复习记录？词不会删，但所有进度归零。')) return;
  await api('/api/reset', {
    method: 'POST',
    body: JSON.stringify({ deck: S.deckId }),
  });
  const state = await api(`/api/state?deck=${encodeURIComponent(S.deckId)}`);
  S.words = state.words;
  S.stats = state.stats;
  renderToday();
  renderStats();
  await startSession();
  toast('已重置');
});

document.addEventListener('keydown', (e) => {
  const tag = (e.target.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea') {
    if (S.view === 'quiz' && S.answered && e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      loadQuiz();
    }
    return;
  }
  if (S.view === 'learn') {
    if (e.code === 'Space' || e.key === 'Enter') {
      e.preventDefault();
      flip();
    } else if (e.key === 'ArrowLeft') {
      if (S.revealed) review(false);
    } else if (e.key === 'ArrowRight') {
      if (S.revealed) review(true);
    } else if (e.key.toLowerCase() === 's') {
      speak(S.queue[S.i]?.word);
    }
  } else if (S.view === 'quiz' && S.quizReview) {
    if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      if (S.quizPos < S.quizHistory.length - 1) quizGoTo(S.quizPos + 1);
      else loadQuiz();
    } else if (e.key === 'ArrowLeft') quizGoTo(S.quizPos - 1);
  } else if (S.view === 'quiz' && S.answered) {
    if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      loadQuiz();
    }
  }
});


/* ---------------- 全对闯关 ---------------- */

function wrongWords() {
  return S.wrongWords || [];
}

async function loadWrong() {
  try {
    const r = await api('/api/wrong');
    S.wrongWords = r.items || [];
  } catch {
    S.wrongWords = [];
  }
  updateModeBar();
}

function updateModeBar() {
  const bar = $('#mode-bar');
  if (!bar) return;
  const inQuiz = S.view === 'quiz';
  const active = inQuiz ? S.quizMode : S.mode;
  $$('#mode-switch button').forEach((b) => {
    b.classList.toggle('active', b.dataset.mode === active);
    if (b.dataset.mode === 'bank') b.classList.toggle('hidden', !inQuiz);
  });
  const errorFilter = $('#mode-filter');
  if (errorFilter) errorFilter.hidden = active !== 'wrong';
  const bankFilter = $('#bank-filter');
  if (bankFilter) bankFilter.hidden = !(inQuiz && active === 'bank');
  if (inQuiz && active === 'bank') renderQuizBankSelect();
  const count = $('#mode-count');
  if (count) count.textContent = active === 'wrong' ? `错词 ${filteredWrong().length} 个` : '';
}

function renderModeBar() {
  fillFilterSelect($('#mode-deck'), $('#mode-date'));
  updateModeBar();
}

/* ---------------- 自测题库 ---------------- */

async function loadQuizBanks() {
  const selectedBefore = S.quizBanks.find((b) => b.id === S.quizBankId)?.total;
  try {
    const r = await api('/api/quiz-banks');
    S.quizBanks = r.banks || [];
  } catch {
    S.quizBanks = [];
  }
  if (!S.quizBanks.some((b) => b.id === S.quizBankId)) {
    S.quizBankId = S.quizBanks[0]?.id || '';
    localStorage.setItem('wm.quizBank', S.quizBankId);
  }
  const selectedAfter = S.quizBanks.find((b) => b.id === S.quizBankId)?.total;
  if (S.quizMode === 'bank' && selectedBefore !== selectedAfter) S.quizStale = true;
  if (S.bankEditId && !S.quizBanks.some((b) => b.id === S.bankEditId)) closeBankEditor();
  renderQuizBankSelect();
  renderQuizBanks();
  updateModeBar();
}

async function refreshBankEditor() {
  if (!S.bankEditId) return;
  try {
    const [detail, overview] = await Promise.all([
      api(`/api/quiz-banks/${encodeURIComponent(S.bankEditId)}`),
      api('/api/overview'),
    ]);
    S.bankEditWords = detail.words || [];
    S.bankPool = [];
    for (const deck of overview.decks || []) {
      for (const w of deck.words || []) {
        S.bankPool.push({ ...w, deckId: deck.id, deckTitle: deck.title });
      }
    }
    renderBankEditor();
  } catch {
    closeBankEditor();
  }
}

let wordBankWords = [];
let wordBankMembers = new Map();
let wordBankFromSelection = false;

async function openWordBankPicker(wordIds, fromSelection = false) {
  wordBankFromSelection = Boolean(fromSelection);
  const ids = Array.isArray(wordIds) ? wordIds : [wordIds];
  wordBankWords = ids.map((id) => S.words.find((w) => w.id === id)).filter(Boolean);
  if (!wordBankWords.length) return;
  wordBankMembers = new Map();
  const title = $('#word-bank-title');
  if (title) {
    title.textContent =
      wordBankWords.length === 1
        ? `「${wordBankWords[0].word}」`
        : `已选 ${wordBankWords.length} 个单词`;
  }
  const note = $('#word-bank-modal .panel-note');
  if (note) {
    note.textContent =
      wordBankWords.length === 1
        ? '选一个题库就会把这个词加进去；一个词可以同时在多个题库。'
        : `选一个题库会把这 ${wordBankWords.length} 个词加进去；已经在里面的不会重复。`;
  }
  const list = $('#word-bank-list');
  if (list) list.innerHTML = '<div class="hint" style="padding:12px 0">加载中…</div>';
  $('#word-bank-modal').hidden = false;
  try {
    const results = await Promise.all(
      wordBankWords.map((w) => api(`/api/words/${w.id}/quiz-banks`))
    );
    const banks = results[0]?.banks || [];
    S.quizBanks = banks.map(({ member, ...b }) => b);
    wordBankMembers = new Map();
    for (const r of results) {
      for (const b of r.banks || []) {
        if (b.member) wordBankMembers.set(b.id, (wordBankMembers.get(b.id) || 0) + 1);
      }
    }
    renderWordBankPicker();
    renderQuizBanks();
    renderQuizBankSelect();
  } catch (e) {
    if (list) list.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}

function renderWordBankPicker() {
  const list = $('#word-bank-list');
  if (!list || !wordBankWords.length) return;
  if (!S.quizBanks.length) {
    list.innerHTML = '<div class="empty">还没有自测题库，先去管理页新建一个。</div>';
    return;
  }
  const total = wordBankWords.length;
  list.innerHTML = S.quizBanks
    .map((b) => {
      const joined = wordBankMembers.get(b.id) || 0;
      const allJoined = joined >= total;
      return `<div class="word-bank-row">
        <span class="w">${esc(b.title)}</span>
        <span class="hint">${b.total} 个词</span>
        ${
          allJoined
            ? '<span class="added">已加入</span>'
            : `<button class="mini" data-word-bank-add="${esc(b.id)}"${
                joined ? ` title="已有 ${joined} / ${total}"` : ''
              }>加入</button>`
        }
      </div>`;
    })
    .join('');
}

async function addWordsToBank(bankId, btn) {
  const words = wordBankWords;
  if (!words.length) return;
  if (btn) {
    btn.disabled = true;
    btn.textContent = '加入中…';
  }
  try {
    const r = await api(`/api/quiz-banks/${encodeURIComponent(bankId)}/words`, {
      method: 'POST',
      body: JSON.stringify({ wordIds: words.map((w) => w.id) }),
    });
    S.quizBanks = r.banks || S.quizBanks;
    wordBankMembers.set(bankId, words.length);
    if (S.quizBankId === bankId) S.quizStale = true;
    if (S.bankEditId === bankId && r.words) {
      S.bankEditWords = r.words;
      renderBankEditor();
    }
    if (wordBankFromSelection) {
      clearWordPick();
      wordBankFromSelection = false;
    }
    renderWordBankPicker();
    renderQuizBanks();
    renderQuizBankSelect();
    const bank = S.quizBanks.find((b) => b.id === bankId);
    const label = words.length === 1 ? `「${words[0].word}」` : `${words.length} 个词`;
    const suffix = r.added && r.added < words.length ? `（新增 ${r.added} 个）` : '';
    toast(
      r.added
        ? `${label}已加入「${bank?.title || '题库'}」${suffix}`
        : `${label}已经在这个题库里了`
    );
  } catch (e) {
    toast(e.message);
    if (btn) {
      btn.disabled = false;
      btn.textContent = '加入';
    }
  }
}

function closeWordBankPicker() {
  const modal = $('#word-bank-modal');
  if (modal) modal.hidden = true;
  const list = $('#word-bank-list');
  if (list) list.innerHTML = '';
  wordBankWords = [];
  wordBankMembers = new Map();
  wordBankFromSelection = false;
}

function renderQuizBankSelect() {
  const sel = $('#quiz-bank');
  if (!sel) return;
  if (!S.quizBanks.length) {
    sel.innerHTML = '<option value="">还没有题库</option>';
    sel.disabled = true;
  } else {
    if (!S.quizBanks.some((b) => b.id === S.quizBankId)) {
      S.quizBankId = S.quizBanks[0].id;
      localStorage.setItem('wm.quizBank', S.quizBankId);
    }
    sel.disabled = false;
    sel.innerHTML = S.quizBanks
      .map((b) => `<option value="${esc(b.id)}">${esc(b.title)} · ${b.total}</option>`)
      .join('');
    sel.value = S.quizBankId;
  }
  const count = $('#bank-count');
  if (count) {
    const bank = S.quizBanks.find((b) => b.id === S.quizBankId);
    count.textContent = bank ? `共 ${bank.total} 个词` : '先去管理页创建题库';
  }
}

function renderQuizBanks() {
  const list = $('#quiz-bank-list');
  if (!list) return;
  const count = $('#quiz-bank-count');
  if (count) count.textContent = S.quizBanks.length ? `· ${S.quizBanks.length} 个` : '';
  list.innerHTML = S.quizBanks.length
    ? S.quizBanks
        .map(
          (b) => `<div class="bank-row">
            <span class="w">${esc(b.title)}</span>
            <span class="hint">${b.total} 个词</span>
            <span class="ops">
              <button class="mini" data-bank-edit="${esc(b.id)}">管理单词</button>
              <button class="mini" data-bank-rename="${esc(b.id)}">重命名</button>
              <button class="mini danger" data-bank-del="${esc(b.id)}">删除</button>
            </span>
          </div>`
        )
        .join('')
    : `<div class="empty">还没有自测题库，上面新建一个。</div>`;
}

function openBankAdmin() {
  const bankId = S.quizBankId;
  switchView('admin');
  switchAdminTab('banks');
  setTimeout(() => {
    $('#quiz-bank-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (bankId && S.quizBanks.some((b) => b.id === bankId)) openBankEditor(bankId);
    else $('#quiz-bank-title')?.focus();
  }, 80);
}

async function createQuizBankFlow() {
  const input = $('#quiz-bank-title');
  const title = input?.value.trim();
  if (!title) return toast('先写个题库名');
  try {
    const r = await api('/api/quiz-banks', {
      method: 'POST',
      body: JSON.stringify({ title }),
    });
    if (input) input.value = '';
    if (S.quizMode === 'bank') S.quizStale = true;
    await loadQuizBanks();
    await openBankEditor(r.id);
    toast('题库已创建，可以添加单词');
  } catch (e) {
    toast(e.message);
  }
}

async function renameQuizBankFlow(id) {
  const bank = S.quizBanks.find((b) => b.id === id);
  const title = prompt('新的题库名', bank?.title || '');
  if (!title || title === bank?.title) return;
  try {
    await api(`/api/quiz-banks/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ title }),
    });
    await loadQuizBanks();
    if (S.bankEditId === id) {
      S.bankEditTitle = title;
      renderBankEditor();
    }
    toast('已改名');
  } catch (e) {
    toast(e.message);
  }
}

async function deleteQuizBankFlow(id) {
  const bank = S.quizBanks.find((b) => b.id === id);
  if (!confirm(`删除题库「${bank?.title || ''}」？只删题库，不影响单词本身。`)) return;
  try {
    if (id === S.quizBankId) S.quizStale = true;
    await api(`/api/quiz-banks/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (S.bankEditId === id) closeBankEditor();
    await loadQuizBanks();
    toast('题库已删除');
  } catch (e) {
    toast(e.message);
  }
}

async function openBankEditor(id) {
  try {
    const [detail, overview] = await Promise.all([
      api(`/api/quiz-banks/${encodeURIComponent(id)}`),
      api('/api/overview'),
    ]);
    S.bankEditId = id;
    S.bankEditTitle = detail.bank?.title || '';
    S.bankEditWords = detail.words || [];
    S.bankPool = [];
    for (const deck of overview.decks || []) {
      for (const w of deck.words || []) {
        S.bankPool.push({ ...w, deckId: deck.id, deckTitle: deck.title });
      }
    }
    S.bankQuery = '';
    const search = $('#bank-word-search');
    if (search) search.value = '';
    $('#quiz-bank-editor').hidden = false;
    renderBankEditor();
    $('#quiz-bank-editor')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (e) {
    toast(e.message);
  }
}

function closeBankEditor() {
  S.bankEditId = '';
  S.bankEditTitle = '';
  S.bankEditWords = [];
  S.bankQuery = '';
  const box = $('#quiz-bank-editor');
  if (box) box.hidden = true;
}

function renderBankEditor() {
  const box = $('#quiz-bank-editor');
  if (!box) return;
  if (!S.bankEditId) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  const title = $('#bank-editor-title');
  if (title) title.textContent = `管理「${S.bankEditTitle || ''}」`;
  const count = $('#bank-word-count');
  if (count) count.textContent = `· ${S.bankEditWords.length} 个`;

  const selected = new Set(S.bankEditWords.map((w) => w.id));
  const q = S.bankQuery.trim().toLowerCase();
  const results = $('#bank-word-results');
  if (results) {
    if (!q) {
      results.innerHTML = '<div class="hint">输入单词或中文，搜索要加入题库的词。</div>';
    } else {
      const hits = S.bankPool
        .filter(
          (w) =>
            !selected.has(w.id) &&
            ((w.word || '').toLowerCase().includes(q) || (w.cn || '').toLowerCase().includes(q))
        )
        .slice(0, 20);
      results.innerHTML = hits.length
        ? hits
            .map(
              (w) => `<div class="bank-result-row">
                <span class="w">${esc(w.word)}</span>
                <span class="cn">${esc(w.cn || '待补齐')}</span>
                <span class="deck-tag">${esc(w.deckTitle || '')}</span>
                <button class="mini" data-bank-add="${w.id}">＋ 加入</button>
              </div>`
            )
            .join('')
        : '<div class="empty">没有匹配的单词</div>';
    }
  }

  const list = $('#bank-word-list');
  if (list) {
    list.innerHTML = S.bankEditWords.length
      ? S.bankEditWords
          .map(
            (w) => `<div class="bank-word-row">
              <span class="w">${esc(w.word)}</span>
              <span class="cn">${esc(w.cn || '待补齐')}</span>
              <span class="deck-tag">${esc(w.deckTitle || '')}</span>
              <button class="mini danger" data-bank-remove="${w.id}">移除</button>
            </div>`
          )
          .join('')
      : '<div class="empty">题库还是空的，从上面搜索添加。</div>';
  }
}

async function addBankWord(wordId) {
  if (!S.bankEditId) return;
  try {
    const r = await api(`/api/quiz-banks/${encodeURIComponent(S.bankEditId)}/words`, {
      method: 'POST',
      body: JSON.stringify({ wordIds: [wordId] }),
    });
    S.bankEditWords = r.words || [];
    S.quizBanks = r.banks || S.quizBanks;
    if (S.bankEditId === S.quizBankId) S.quizStale = true;
    renderQuizBanks();
    renderQuizBankSelect();
    renderBankEditor();
    toast('已加入题库');
  } catch (e) {
    toast(e.message);
  }
}

async function removeBankWord(wordId) {
  if (!S.bankEditId) return;
  try {
    const r = await api(
      `/api/quiz-banks/${encodeURIComponent(S.bankEditId)}/words/${Number(wordId)}`,
      { method: 'DELETE' }
    );
    S.bankEditWords = r.words || [];
    S.quizBanks = r.banks || S.quizBanks;
    if (S.bankEditId === S.quizBankId) S.quizStale = true;
    renderQuizBanks();
    renderQuizBankSelect();
    renderBankEditor();
    toast('已移除');
  } catch (e) {
    toast(e.message);
  }
}

function startMastery(words) {
  if (!words.length) return toast('这一组没有词');
  const restart = S.mastery;
  S.mastery = true;
  S.round = 1;
  S.roundsLog = [];
  S.roundWrong = [];
  S.queue = words.slice();
  S.i = 0;
  S.done = 0;
  S.wrong = [];
  S.peek = null;
  S.reviewLog = new Map();
  switchView('learn');
  renderCard();
  updateSessionBar(S.queue.length, 0);
  toast(
    restart
      ? `重新开始：${words.length} 个词，一路答对才算过`
      : `开始闯关：${words.length} 个词，全部答对才算过`
  );
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function endRound() {
  updateSessionBar(S.queue.length, S.queue.length);
  const total = S.queue.length;
  const wrong = S.roundWrong.length;
  S.roundsLog.push({ round: S.round, total, wrong });
  if (wrong === 0) renderVictory();
  else renderRoundEnd(wrong);
}

function renderRoundEnd(wrong) {
  $('#actions').style.display = 'none';
  $('#card-wrap').innerHTML = `
    <div class="done">
      <h2>第 ${S.round} 轮 · 还差 ${wrong} 个</h2>
      <p>把这一轮错的再背一遍，直到一轮全对为止。</p>
      <div class="done-stats">
        <div><b>${S.queue.length}</b><span>本轮</span></div>
        <div><b>${S.queue.length - wrong}</b><span>背对</span></div>
        <div><b>${wrong}</b><span>还错</span></div>
      </div>
      <div class="done-actions">
        <button class="btn primary" id="next-round">进入第 ${S.round + 1} 轮（${wrong} 个）</button>
        <button class="btn ghost" id="quit-mastery">退出闯关</button>
      </div>
    </div>`;
  $('#next-round').addEventListener('click', () => {
    S.round++;
    S.queue = S.roundWrong.slice();
    S.roundWrong = [];
    S.i = 0;
    S.done = 0;
    renderCard();
    updateSessionBar(S.queue.length, 0);
  });
  $('#quit-mastery').addEventListener('click', () => {
    S.mastery = false;
    startSession();
  });
}

function renderVictory() {
  $('#actions').style.display = 'none';
  $('#card-wrap').innerHTML = `
    <div class="done">
      <h2>全部背对了</h2>
      <p>${S.round} 轮闯关完成，这一组没有漏网的词。</p>
      <div class="done-stats">
        <div><b>${S.round}</b><span>轮数</span></div>
        <div><b>${S.roundsLog.reduce((a, r) => a + r.wrong, 0)}</b><span>累计错次</span></div>
      </div>
      <div class="done-actions">
        <button class="btn primary" id="again-mastery">再来一遍</button>
        <button class="btn ghost" id="back-learn">回到今日复习</button>
      </div>
    </div>`;
  $('#again-mastery').addEventListener('click', () => startMastery(S.words));
  $('#back-learn').addEventListener('click', () => startSession());
}

/* ---------------- 词库 ---------------- */

function deckCardHtml(d, words = d.words || []) {
  const st = d.stats || {};
  return `<div class="deck-card ${d.id === S.deckId ? 'current' : ''}">
    <div class="deck-card-head">
      <div class="deck-title">
        <b>${esc(d.title)}</b>
        <span class="hint">${d.total} 词 · 已掌握 ${st.mastered ?? 0} · 待复习 ${st.due ?? 0}${
          st.wrong ? ` · 错词 ${st.wrong}` : ''
        }</span>
      </div>
      <div class="deck-ops">
        <button class="mini" data-open="${esc(d.id)}">学习</button>
        <button class="mini" data-manage="${esc(d.id)}">管理</button>
        <button class="mini" data-print="${esc(d.id)}">打印</button>
        <button class="mini" data-rename="${esc(d.id)}">重命名</button>
        <button class="mini danger" data-del="${esc(d.id)}">删除</button>
      </div>
    </div>
    <div class="deck-words">
      ${
        words.length
          ? words
              .map(
                (w) =>
                  `<span class="word-chip ${w.wrongCount ? 'bad' : ''}">${esc(w.word)}<i>${esc(
                    w.cn || '待补齐'
                  )}</i></span>`
              )
              .join('')
          : '<span class="hint">还没有单词</span>'
      }
    </div>
  </div>`;
}

async function loadDecksOverview() {
  try {
    const { decks } = await api('/api/overview');
    S.overview = decks;
  } catch (e) {
    toast(e.message);
  }
  renderDecksPage();
}

function renderDecksPage() {
  const decks = S.overview || [];
  const q = (S.deckQuery || '').trim().toLowerCase();
  const matchWord = (w) =>
    (w.word || '').toLowerCase().includes(q) || (w.cn || '').toLowerCase().includes(q);

  const items = [];
  for (const d of decks) {
    const titleHit = (d.title || '').toLowerCase().includes(q);
    let words = d.words || [];
    if (q && !titleHit) words = words.filter(matchWord);
    if (!q || titleHit || words.length) items.push({ deck: d, words });
  }

  const per = 3;
  const totalPages = Math.max(1, Math.ceil(items.length / per));
  S.deckPage = Math.min(Math.max(1, S.deckPage), totalPages);
  const start = (S.deckPage - 1) * per;
  const pageItems = items.slice(start, start + per);

  const search = $('#deck-search');
  if (search && search.value !== S.deckQuery) search.value = S.deckQuery;

  $('#decks-count').textContent =
    items.length === decks.length
      ? `· ${decks.length} 个`
      : `· ${items.length} / ${decks.length} 个`;

  $('#deck-list').innerHTML = pageItems.length
    ? pageItems.map((x) => deckCardHtml(x.deck, x.words)).join('')
    : `<div class="empty">${q ? '没有匹配的词库或单词' : '还没有词库，点右上角新建一个。'}</div>`;

  const pager = $('#deck-pager');
  if (pager) {
    pager.innerHTML =
      totalPages > 1
        ? `<div class="pager">
             <button class="mini" data-deck-page="prev" ${S.deckPage <= 1 ? 'disabled' : ''}>上一页</button>
             <span class="hint">第 ${S.deckPage} / ${totalPages} 页 · 共 ${items.length} 个</span>
             <button class="mini" data-deck-page="next" ${S.deckPage >= totalPages ? 'disabled' : ''}>下一页</button>
           </div>`
        : '';
  }
}

async function openDeck(id, view) {
  S.deckId = id;
  localStorage.setItem('wm.deck', id);
  S.wordPick.clear();
  resetQuizState();
  const state = await api(`/api/state?deck=${encodeURIComponent(id)}`);
  S.decks = state.decks;
  S.words = state.words;
  S.stats = state.stats;
  renderDecks();
  renderToday();
  await startSession();
  switchView(view);
}

async function renameDeckFlow(id) {
  const deck = S.decks.find((d) => d.id === id);
  const title = prompt('新的词库名', deck?.title || '');
  if (!title || title === deck?.title) return;
  const r = await api(`/api/decks/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ title }),
  });
  S.decks = r.decks;
  renderDecks();
  loadDecksOverview();
  toast('已改名');
}

async function deleteDeckFlow(id) {
  const deck = S.decks.find((d) => d.id === id);
  if (!confirm(`删除词库「${deck?.title || id}」？里面的单词和复习记录都会一起删除。`)) return;
  const r = await api(`/api/decks/${encodeURIComponent(id)}`, { method: 'DELETE' });
  S.decks = r.decks;
  if (S.deckId === id) {
    const next = S.decks[0]?.id || null;
    S.deckId = next;
    if (next) {
      localStorage.setItem('wm.deck', next);
      const state = await api(`/api/state?deck=${encodeURIComponent(next)}`);
      S.words = state.words;
      S.stats = state.stats;
      await startSession();
    } else {
      S.words = [];
      S.stats = null;
    }
  }
  renderDecks();
  loadDecksOverview();
  await loadQuizBanks();
  await refreshBankEditor();
  toast('已删除');
}

async function createDeckFlow() {
  const title = prompt('新词库名称，例如：五年级下册 Unit 2');
  if (!title) return;
  const r = await api('/api/decks', { method: 'POST', body: JSON.stringify({ title }) });
  S.decks = r.decks;
  renderDecks();
  await openDeck(r.id, 'admin');
  toast('词库已创建');
}

/* ---------------- 打印 ---------------- */

async function openPrint(kind, deckId, backView, presetWords) {
  try {
    let data;
    if (kind === 'wrong') {
      const words = Array.isArray(presetWords) ? presetWords : (await api('/api/wrong')).items || [];
      data = { kind: 'wrong', title: '错题本', words };
    } else {
      const r = await api(`/api/decks/${encodeURIComponent(deckId)}/words`);
      data = { kind: 'deck', title: r.deck.title, words: r.words || [] };
    }
    S.print = data;
    S.printBack = backView || S.view;
    S.printStory = null;
    $('#print-ai').classList.toggle('hidden', kind !== 'wrong');
    renderPrintSheet();
    $('#print-overlay').hidden = false;
    document.body.classList.add('printing');
    history.replaceState(null, '', kind === 'wrong' ? '#print/wrong' : `#print/deck/${deckId}`);
  } catch (e) {
    toast(e.message);
  }
}

function renderPrintSheet() {
  const p = S.print;
  if (!p) return;
  const opt = {
    def: $('#opt-def').checked,
    hook: $('#opt-hook').checked,
    example: $('#opt-example').checked,
    cn: $('#opt-cn').checked,
  };
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const title = p.kind === 'wrong' ? '错题本' : p.title;

  $('#print-title').textContent = p.kind === 'wrong' ? '打印预览 · 错题本' : `打印预览 · ${p.title}`;
  $('#print-sub').textContent = `${p.words.length} 个词`;

  const items = p.words
    .map(
      (w) => `<article class="sheet-item">
        <div class="sheet-line">
          <span class="sheet-word">${esc(w.word)}</span>
          <span class="sheet-ipa">${esc(w.ipa || '')}</span>
          ${opt.cn ? `<span class="sheet-cn">${esc(w.cn || '')}</span>` : ''}
        </div>
        ${opt.def && w.enDef ? `<div class="sheet-meta"><b>英</b>${esc(w.enDef)}</div>` : ''}
        ${opt.hook && w.hook ? `<div class="sheet-meta"><b>钩</b>${esc(w.hook)}</div>` : ''}
        ${opt.example && w.example ? `<div class="sheet-meta"><b>例</b>${esc(w.example)}</div>` : ''}
        ${
          p.kind === 'wrong'
            ? `<div class="sheet-tag">错 ${w.progress?.wrongCount || 0} 次 · ${esc(w.deckTitle || '')}</div>`
            : ''
        }
      </article>`
    )
    .join('');

  const storyBlock =
    S.printStory && p.kind === 'wrong'
      ? `<section class="sheet-story">
          <div class="sheet-story-head">错题小故事</div>
          <p>${esc(S.printStory.story)}</p>
          ${S.printStory.scene ? `<p class="sheet-story-scene">画面：${esc(S.printStory.scene)}</p>` : ''}
        </section>`
      : '';

  $('#print-sheet').innerHTML = `
    <header class="sheet-head">
      <h1>${esc(title)}</h1>
      <span>${p.words.length} 个词 · ${date}</span>
    </header>
    ${storyBlock}
    ${p.words.length ? `<div class="sheet-grid">${items}</div>` : '<div class="sheet-empty">没有内容</div>'}`;
}

function closePrint() {
  $('#print-overlay').hidden = true;
  document.body.classList.remove('printing');
  S.print = null;
  history.replaceState(null, '', '#' + (S.printBack || 'learn'));
}

/* ---------------- 单词语音输入 ---------------- */

let wordRecognition = null;
let wordListening = false;

function getSpeechRecognition() {
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

function cleanSpeechWord(text) {
  return String(text || '')
    .replace(/[^A-Za-z' .\-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.'\- ]+|[.'\- ]+$/g, '')
    .slice(0, 60);
}

function updateMicButton() {
  const mic = $('#word-mic');
  if (!mic) return;
  const supported = Boolean(getSpeechRecognition());
  mic.classList.toggle('listening', wordListening);
  mic.classList.toggle('unsupported', !supported);
  mic.textContent = wordListening ? '■' : '🎤';
  mic.title = !supported
    ? '当前浏览器不支持语音输入（建议用 Chrome）'
    : wordListening
      ? '正在听，点击停止'
      : '语音输入单词';
  mic.setAttribute('aria-pressed', wordListening ? 'true' : 'false');
}

function stopWordSpeech() {
  const rec = wordRecognition;
  wordRecognition = null;
  wordListening = false;
  updateMicButton();
  if (rec) {
    try {
      rec.abort();
    } catch {}
  }
}

function createWordRecognition() {
  const Ctor = getSpeechRecognition();
  if (!Ctor) return null;
  const rec = new Ctor();
  rec.lang = ACCENT_LANG;
  rec.continuous = false;
  rec.interimResults = false;
  rec.maxAlternatives = 3;

  rec.onstart = () => {
    wordListening = true;
    updateMicButton();
  };
  rec.onend = () => {
    wordListening = false;
    if (wordRecognition === rec) wordRecognition = null;
    updateMicButton();
  };
  rec.onerror = (event) => {
    wordListening = false;
    updateMicButton();
    const err = event?.error || '';
    if (err === 'aborted') return;
    const messages = {
      'not-allowed': '麦克风权限被拒绝了，允许后再试',
      'service-not-allowed': '浏览器不允许使用语音识别',
      'no-speech': '没听到声音，再试一次',
      'audio-capture': '没有找到麦克风',
      network: '语音识别服务连不上',
    };
    toast(messages[err] || `语音识别失败：${err || '未知错误'}`);
  };
  rec.onresult = (event) => {
    let text = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i];
      if (result.isFinal) text += result[0]?.transcript || '';
    }
    const word = cleanSpeechWord(text);
    if (!word) {
      toast('没听清，再试一次');
      try {
        rec.stop();
      } catch {}
      return;
    }
    const input = $('#word-form [data-k="word"]');
    if (input) {
      input.value = word;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.focus();
      input.setSelectionRange(word.length, word.length);
    }
    try {
      rec.stop();
    } catch {}
  };
  return rec;
}

function toggleWordSpeech() {
  if (!getSpeechRecognition()) {
    toast('当前浏览器不支持语音输入，建议用 Chrome');
    return;
  }
  if (wordListening) {
    stopWordSpeech();
    return;
  }
  if (!wordRecognition) wordRecognition = createWordRecognition();
  if (!wordRecognition) return;
  wordListening = true;
  updateMicButton();
  try {
    wordRecognition.start();
  } catch {
    wordListening = false;
    wordRecognition = null;
    updateMicButton();
    toast('语音识别启动失败，稍后再试');
  }
}

/* ---------------- 管理 ---------------- */

const FORM_FIELDS = [
  { key: 'word', label: '单词 *', type: 'text' },
  { key: 'ipa', label: '音标', type: 'text' },
  { key: 'cn', label: '中文 *', type: 'text' },
  { key: 'enDef', label: '英文解释', type: 'text' },
  { key: 'pos', label: '词性', type: 'text' },
  { key: 'syllables', label: '音节', type: 'text' },
  { key: 'chunks', label: '词块（逗号分隔）', type: 'text' },
  { key: 'family', label: '词族', type: 'text' },
  { key: 'synonyms', label: '近义', type: 'text' },
  { key: 'antonyms', label: '反义', type: 'text' },
  { key: 'example', label: '例句', type: 'text', full: true },
  { key: 'hook', label: '主钩', type: 'textarea', full: true },
  { key: 'altHook', label: '备钩', type: 'textarea', full: true },
  { key: 'extracts', label: '提取题（每行一个）', type: 'textarea', full: true },
];

async function loadAiStatus() {
  try {
    S.ai = await api('/api/ai/status');
  } catch {
    S.ai = { enabled: false, model: '' };
  }
  renderAiStatus();
}

function renderAiStatus() {
  const on = S.ai.enabled;
  const state = $('#ai-state');
  state.textContent = on ? `已启用 · ${S.ai.model}` : '未配置 · 仅手动录入';
  state.className = `hint ${on ? 'ok' : ''}`;
  $('#ai-test').disabled = !on;
  $('#ai-hint').textContent = on
    ? '添加单词后会自动补全空字段，缺配图会一起生成；已有内容不会被覆盖。也可以点每行的 AI 单独补齐。'
    : '没有检测到 API key。在 config.json 里填 deepseek.apiKey，或设置环境变量 DEEPSEEK_API_KEY，然后重启服务。';
}

async function enrichOne(id, quiet = false) {
  const res = await api(
    `/api/words/${id}/enrich?deck=${encodeURIComponent(S.deckId)}`,
    { method: 'POST' }
  );
  await reloadState();
  if (!quiet) {
    const textCount = (res.filled || []).filter((k) => k !== 'image').length;
    if (res.imageError) toast(`${textCount ? '文字补齐了，' : ''}配图失败：${res.imageError}`);
    else if (textCount) toast(`补齐了 ${textCount} 个字段${res.imageGenerated ? '和配图' : ''}`);
    else if (res.imageGenerated) toast('已补齐配图');
    else toast('字段已经齐了');
  }
  return res;
}

async function enrichMany(ids, base = '') {
  const total = ids.length;
  const queue = ids.slice();
  let ok = 0;
  let failed = 0;
  let done = 0;
  let firstError = '';
  let imageFailed = 0;
  let firstImageError = '';
  const prefix = base ? `${base} · ` : '';

  const worker = async () => {
    while (queue.length) {
      const id = queue.shift();
      try {
        const res = await enrichOne(id, true);
        ok++;
        if (res?.imageError) {
          imageFailed++;
          if (!firstImageError) firstImageError = res.imageError;
        }
      } catch (e) {
        failed++;
        if (!firstError) firstError = e.message;
      }
      done++;
      $('#bulk-msg').textContent = `${prefix}AI 补齐中 ${done}/${total}…`;
    }
  };

  await Promise.all([worker(), worker(), worker()]);
  await reloadState();
  $('#bulk-msg').textContent =
    `${prefix}AI 补齐 ${ok} 个` +
    (failed ? `，失败 ${failed} 个${firstError ? `（${firstError}）` : ''}` : '') +
    (imageFailed ? `，配图失败 ${imageFailed} 个${firstImageError ? `（${firstImageError}）` : ''}` : '');
}

async function reloadState() {
  const state = await api(`/api/state?deck=${encodeURIComponent(S.deckId)}`);
  S.decks = state.decks;
  S.words = state.words;
  S.stats = state.stats;
  renderDecks();
  renderToday();
  renderAdmin();
  await loadWrong();
  if (S.view === 'stats') renderStats();
}

function switchAdminTab(tab) {
  const allowed = ['words', 'banks', 'wrong', 'data'];
  S.adminTab = allowed.includes(tab) ? tab : 'words';
  localStorage.setItem('wm.adminTab', S.adminTab);
  $$('#admin-tabs button').forEach((b) => {
    const active = b.dataset.adminTab === S.adminTab;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  $$('.admin-tab-panel').forEach((p) => {
    p.hidden = p.dataset.adminPanel !== S.adminTab;
  });
}

function updateWordPickBar() {
  const bar = $('#word-pick-bar');
  if (bar) bar.hidden = S.wordPick.size === 0;
  const count = $('#word-pick-count');
  if (count) count.textContent = String(S.wordPick.size);
  const all = $('#word-pick-all');
  if (all) {
    const page = S.adminPageIds || [];
    const picked = page.filter((id) => S.wordPick.has(id)).length;
    all.checked = page.length > 0 && picked === page.length;
    all.indeterminate = picked > 0 && picked < page.length;
  }
}

function clearWordPick() {
  S.wordPick.clear();
  $$('#admin-table [data-pick-word]').forEach((cb) => {
    cb.checked = false;
  });
  const all = $('#word-pick-all');
  if (all) {
    all.checked = false;
    all.indeterminate = false;
  }
  updateWordPickBar();
}

function renderAdmin() {
  updateModeBar();
  const q = (S.wordQuery || '').trim().toLowerCase();
  const all = S.words;
  const list = q
    ? all.filter(
        (w) =>
          (w.word || '').toLowerCase().includes(q) || (w.cn || '').toLowerCase().includes(q)
      )
    : all;

  const per = 10;
  const totalPages = Math.max(1, Math.ceil(list.length / per));
  S.wordPage = Math.min(Math.max(1, S.wordPage), totalPages);
  const start = (S.wordPage - 1) * per;
  const pageItems = list.slice(start, start + per);
  S.adminPageIds = pageItems.map((w) => w.id);
  const validIds = new Set(all.map((w) => w.id));
  for (const id of [...S.wordPick]) {
    if (!validIds.has(id)) S.wordPick.delete(id);
  }

  const search = $('#word-search');
  if (search && search.value !== S.wordQuery) search.value = S.wordQuery;

  $('#word-count').textContent =
    list.length === all.length ? `· ${all.length} 个` : `· ${list.length} / ${all.length} 个`;

  const rows = pageItems
    .map(
      (w) => `<div class="atrow">
        <span class="pick"><input type="checkbox" data-pick-word="${w.id}" ${
          S.wordPick.has(w.id) ? 'checked' : ''
        } aria-label="选择 ${esc(w.word)}" /></span>
        <span class="w">${
          w.image ? `<img class="thumb-mini" src="${esc(w.image)}" alt="" />` : ''
        }${esc(w.word)}</span>
        <span class="hint">${esc(w.cn || '待补齐')}</span>
        <span class="wrong ${w.progress.wrongCount || w.progress.lastResult === 0 ? 'badge-wrong' : 'hint'}">${
          w.progress.wrongCount || (w.progress.lastResult === 0 ? '!' : '—')
        }</span>
        <span class="box">${w.progress.box}</span>
        <span class="ops">
          <button class="mini op-ai" data-enrich="${w.id}" ${S.ai.enabled ? '' : 'disabled'}>AI</button>
          <button class="mini op-bank" data-word-bank="${w.id}" title="加入自测题库">＋题库</button>
          <button class="mini" data-edit="${w.id}">编辑</button>
          <button class="mini op-reset" data-reset="${w.id}">重置</button>
          <button class="mini danger" data-del="${w.id}">删除</button>
        </span>
      </div>`
    )
    .join('');

  $('#admin-table').innerHTML =
    `<div class="atrow head"><span class="pick"><input type="checkbox" id="word-pick-all" aria-label="全选本页" /></span><span>单词</span><span>中文</span><span class="wrong">错</span><span class="box">箱</span><span style="text-align:right">操作</span></div>` +
    (rows ||
      `<div class="empty">${q ? '没有匹配的单词' : '这个词库还没有词，用上面的快速录入加几个。'}</div>`);

  updateWordPickBar();

  const pager = $('#word-pager');
  if (pager) {
    pager.innerHTML =
      totalPages > 1
        ? `<div class="pager">
             <button class="mini" data-word-page="prev" ${S.wordPage <= 1 ? 'disabled' : ''}>上一页</button>
             <span class="hint">第 ${S.wordPage} / ${totalPages} 页 · 共 ${list.length} 个</span>
             <button class="mini" data-word-page="next" ${S.wordPage >= totalPages ? 'disabled' : ''}>下一页</button>
           </div>`
        : '';
  }

  renderWrongList();
  renderQuizBanks();
  if (S.bankEditId) renderBankEditor();
}

function filteredWrong() {
  const now = Date.now();
  return wrongWords().filter((w) => {
    if (S.wrongFilterDeck !== 'all' && w.deckId !== S.wrongFilterDeck) return false;
    const key = S.wrongFilterDate;
    if (key === 'all') return true;
    if (!w.lastWrongAt) return false;
    const t = new Date(w.lastWrongAt).getTime();
    if (key === 'today') return new Date(t).toDateString() === new Date().toDateString();
    if (key === '3d') return now - t <= 3 * 86400000;
    if (key === '7d') return now - t <= 7 * 86400000;
    return true;
  });
}

function wrongSince() {
  const key = S.wrongFilterDate;
  if (key === 'all') return '';
  const now = new Date();
  if (key === 'today') {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    return d.toISOString();
  }
  if (key === '3d') return new Date(now.getTime() - 3 * 86400000).toISOString();
  if (key === '7d') return new Date(now.getTime() - 7 * 86400000).toISOString();
  return '';
}

function fillFilterSelect(deckSel, dateSel) {
  if (deckSel) {
    deckSel.innerHTML =
      '<option value="all">全部词库</option>' +
      S.decks.map((d) => `<option value="${esc(d.id)}">${esc(d.title)}</option>`).join('');
    const valid = S.wrongFilterDeck === 'all' || S.decks.some((d) => d.id === S.wrongFilterDeck);
    deckSel.value = valid ? S.wrongFilterDeck : 'all';
    if (!valid) S.wrongFilterDeck = 'all';
  }
  if (dateSel) dateSel.value = S.wrongFilterDate;
}

function renderWrongFilters() {
  fillFilterSelect($('#wrong-deck'), $('#wrong-date'));
  fillFilterSelect($('#mode-deck'), $('#mode-date'));
  updateModeBar();
}

function renderWrongList() {
  renderWrongFilters();
  const all = wrongWords();
  const list = filteredWrong();
  const totalPages = Math.max(1, Math.ceil(list.length / WRONG_PAGE_SIZE));
  if (S.wrongPage > totalPages) S.wrongPage = totalPages;
  if (S.wrongPage < 1) S.wrongPage = 1;

  const start = (S.wrongPage - 1) * WRONG_PAGE_SIZE;
  const pageItems = list.slice(start, start + WRONG_PAGE_SIZE);

  $('#wrong-count').textContent =
    list.length === all.length ? `· ${all.length} 个` : `· ${list.length} / ${all.length} 个`;
  $('#practice-wrong').disabled = list.length === 0;
  $('#clear-wrong').disabled = list.length === 0;

  if (!list.length) {
    const msg = all.length ? '当前筛选没有错词，换个条件试试。' : '没有错词，继续保持。';
    $('#wrong-list').innerHTML = `<div class="empty">${msg}</div>`;
    return;
  }

  const rows = pageItems
    .map(
      (w) => `<div class="wrong-item">
        <span class="w">${esc(w.word)}</span>
        <span class="cn">${esc(w.cn || '待补齐')}${w.deckTitle ? `<span class="deck-tag">${esc(w.deckTitle)}</span>` : ''}</span>
        <span class="badge-wrong">${w.progress.wrongCount ? `错 ${w.progress.wrongCount} 次` : '上次没记住'} · 第 ${w.progress.box} 箱</span>
        <button class="mini" data-reset="${w.id}">重置</button>
      </div>`
    )
    .join('');

  const pager =
    totalPages > 1
      ? `<div class="pager">
          <button class="mini" data-page="prev" ${S.wrongPage <= 1 ? 'disabled' : ''}>上一页</button>
          <span class="hint">第 ${S.wrongPage} / ${totalPages} 页 · 共 ${list.length} 个</span>
          <button class="mini" data-page="next" ${S.wrongPage >= totalPages ? 'disabled' : ''}>下一页</button>
        </div>`
      : '';

  $('#wrong-list').innerHTML = rows + pager;
}

function setModalImage(src) {
  const value = String(src || '');
  const data = $('#modal-image-data');
  if (data) data.value = value;
  const box = $('#modal-image-preview');
  if (box) {
    box.innerHTML = value
      ? `<img src="${esc(value)}" alt="单词配图预览" />`
      : '<span class="image-empty">还没有配图</span>';
  }
  $('#modal-image-clear')?.classList.toggle('hidden', !value);
  const gen = $('#modal-image-gen');
  if (gen && !gen.disabled) gen.textContent = value ? '重新生成' : 'AI 配图';
}

function modalImagePayload(word) {
  return {
    word,
    cn: $('#word-form [data-k="cn"]')?.value.trim() || '',
    enDef: $('#word-form [data-k="enDef"]')?.value.trim() || '',
    chunks: $('#word-form [data-k="chunks"]')?.value.trim() || '',
    example: $('#word-form [data-k="example"]')?.value.trim() || '',
    hook: $('#word-form [data-k="hook"]')?.value.trim() || '',
  };
}

function openWordModal(word) {
  stopWordSpeech();
  S.modalWordId = word ? word.id : null;
  $('#modal-title').textContent = word ? `编辑 · ${word.word}` : '新增单词';
  $('#word-form').innerHTML = FORM_FIELDS.map((f) => {
    const value = word
      ? f.key === 'chunks'
        ? (word.chunks || []).join('，')
        : f.key === 'extracts'
          ? (word.extracts || []).join('\n')
          : (word[f.key] ?? '')
      : '';
    const input =
      f.type === 'textarea'
        ? `<textarea data-k="${f.key}" rows="2">${esc(value)}</textarea>`
        : `<input class="input" data-k="${f.key}" value="${esc(value)}" />`;
    const control =
      f.key === 'word'
        ? `<div class="input-with-mic">${input}<button type="button" class="mic-btn" id="word-mic" title="语音输入单词" aria-label="语音输入单词" aria-pressed="false">🎤</button></div>`
        : input;
    return `<label class="${f.full ? 'full' : ''}"><span>${f.label}</span>${control}</label>`;
  }).join('');
  updateMicButton();
  setModalImage(word?.image || '');
  $('#modal-image-msg').textContent = '';
  $('#word-error').hidden = true;
  $('#word-error').textContent = '';
  const gen = $('#modal-image-gen');
  gen.disabled = !S.ai.enabled;
  gen.textContent = word?.image ? '重新生成' : 'AI 配图';
  gen.title = S.ai.enabled ? '' : '先在 config.json 或环境变量里配置 DeepSeek key';
  const saveBtn = $('#modal-save');
  if (saveBtn) {
    saveBtn.disabled = false;
    saveBtn.textContent = '保存';
  }
  $('#modal').hidden = false;
  $('#modal-ai').classList.toggle('hidden', !S.ai.enabled);
  if (S.ai.enabled) {
    const label = $('#word-form [data-k="cn"]')?.closest('label')?.querySelector('span');
    if (label) label.textContent = '中文（可留空，AI 会补）';
  }
  $('#word-form [data-k="word"]')?.focus();
}

function closeModal() {
  stopWordSpeech();
  $('#modal').hidden = true;
  S.modalWordId = null;
}

function collectForm() {
  const data = {};
  for (const f of FORM_FIELDS) {
    const el = $(`#word-form [data-k="${f.key}"]`);
    data[f.key] = el ? el.value.trim() : '';
  }
  data.chunks = data.chunks
    .split(/[,，;；]/)
    .map((s) => s.trim())
    .filter(Boolean);
  data.extracts = data.extracts
    .split(/\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  data.image = $('#modal-image-data')?.value || '';
  return data;
}

async function saveWord() {
  stopWordSpeech();
  const data = collectForm();
  if (!data.word) return toast('单词不能为空');
  if (!data.cn && !S.ai.enabled) return toast('中文不能为空（没配置 AI 时必填）');
  const isEdit = Boolean(S.modalWordId);
  const saveBtn = $('#modal-save');
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.textContent = '校验中…';
  }
  try {
    let created = null;
    if (S.modalWordId) {
      await api(`/api/words/${S.modalWordId}`, {
        method: 'PUT',
        body: JSON.stringify({ ...data, deck: S.deckId }),
      });
    } else {
      created = await api('/api/words', {
        method: 'POST',
        body: JSON.stringify({ ...data, deck: S.deckId }),
      });
    }
    const warn = created?.warning ? `${created.warning}；` : '';
    closeModal();
    await reloadState();
    if (created && S.ai.enabled) {
      toast('已添加，AI 补齐中…');
      const res = await enrichOne(created.word.id, true);
      toast(warn + (res.imageError ? `已添加并补齐文字，配图失败：${res.imageError}` : '已添加并补齐'));
    } else {
      toast(warn + (isEdit ? '已更新' : '已添加'));
    }
  } catch (e) {
    const msg = e.message.replace(/^\d+\s*/, '');
    toast(msg);
    const err = $('#word-error');
    if (err) {
      err.textContent = msg;
      err.hidden = false;
    }
    if (msg.includes('不是有效的英语单词')) {
      $('#word-form [data-k="word"]')?.focus();
      $('#word-form [data-k="word"]')?.select();
    }
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = '保存';
    }
  }
}

async function deleteWord(id) {
  const w = S.words.find((x) => x.id === id);
  if (!confirm(`删除「${w?.word || ''}」？它的复习记录也会一起删掉。`)) return;
  await api(`/api/words/${id}`, { method: 'DELETE' });
  await reloadState();
  await loadQuizBanks();
  await refreshBankEditor();
  toast('已删除');
}

async function resetOne(id) {
  await api(`/api/words/${id}/reset`, { method: 'POST' });
  await reloadState();
  toast('已重置');
}

async function bulkAdd() {
  const text = $('#bulk').value.trim();
  if (!text) return toast('先粘贴几行单词');
  const btn = $('#bulk-add');
  btn.disabled = true;
  try {
    const r = await api('/api/words/import', {
      method: 'POST',
      body: JSON.stringify({ deck: S.deckId, text }),
    });
    $('#bulk').value = '';
    await reloadState();

    const parts = [`新增 ${r.added}`];
    if (r.updated) parts.push(`更新 ${r.updated}`);
    if (r.skipped) parts.push(`跳过 ${r.skipped}`);
    const base = parts.join(' · ');
    $('#bulk-msg').textContent =
      base +
      (r.warning ? ` · ${r.warning}` : '') +
      (r.errors?.length ? `（${r.errors[0]}）` : '');
    const notes = [];
    if (r.errors?.length) notes.push(r.errors.slice(0, 2).join('；'));
    if (r.warning) notes.push(r.warning);
    if (notes.length) toast(notes.join('；'));

    const ids = r.ids || [];
    if (S.ai.enabled && ids.length) await enrichMany(ids, base);
  } catch (e) {
    toast(e.message);
  } finally {
    btn.disabled = false;
  }
}

async function generateMissingImages() {
  if (!S.ai.enabled) return toast('先配置 DeepSeek key 才能生成配图');
  const missing = S.words.filter((w) => !w.image);
  if (!missing.length) return toast('当前词库的单词都有配图了');
  if (!confirm(`给当前词库还缺图的 ${missing.length} 个单词生成配图？每个词会调用一次 DeepSeek，可能需要一会儿。`)) {
    return;
  }

  const btn = $('#image-all');
  const msg = $('#image-msg');
  btn.disabled = true;
  const total = missing.length;
  const queue = missing.slice();
  let done = 0;
  let ok = 0;
  let failed = 0;
  let firstError = '';

  const worker = async () => {
    while (queue.length) {
      const w = queue.shift();
      try {
        await api(`/api/words/${w.id}/image`, { method: 'POST' });
        ok++;
      } catch (e) {
        failed++;
        if (!firstError) firstError = e.message;
      }
      done++;
      if (msg) msg.textContent = `配图 ${done}/${total}…`;
    }
  };

  try {
    await Promise.all([worker(), worker()]);
  } finally {
    btn.disabled = false;
  }
  await reloadState();
  if (msg) msg.textContent = `配图 ${ok} 个${failed ? `，失败 ${failed}` : ''}`;
  toast(
    failed
      ? `配图完成 ${ok} 个，${failed} 个失败${firstError ? `（${firstError}）` : ''}`
      : `配图完成 ${ok} 个`
  );
}

async function createNewDeck() {
  const title = $('#new-deck').value.trim();
  if (!title) return toast('先写个词库名');
  const r = await api('/api/decks', { method: 'POST', body: JSON.stringify({ title }) });
  $('#new-deck').value = '';
  S.deckId = r.id;
  localStorage.setItem('wm.deck', r.id);
  await reloadState();
  await startSession();
  toast('词库已创建');
}

function exportDeck() {
  const payload = {
    title: S.decks.find((d) => d.id === S.deckId)?.title || S.deckId,
    words: S.words.map((w) => ({
      word: w.word,
      ipa: w.ipa,
      pos: w.pos,
      cn: w.cn,
      enDef: w.enDef,
      syllables: w.syllables,
      chunks: w.chunks,
      hook: w.hook,
      altHook: w.altHook,
      family: w.family,
      example: w.example,
      extracts: w.extracts,
      synonyms: w.synonyms,
      antonyms: w.antonyms,
      image: w.image || '',
    })),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `words-${S.deckId}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

async function importDeck(file) {
  try {
    const text = await file.text();
    const data = JSON.parse(text);
    const words = Array.isArray(data) ? data : data.words;
    const r = await api('/api/words/import', {
      method: 'POST',
      body: JSON.stringify({ deck: S.deckId, words }),
    });
    await reloadState();
    toast(`导入 ${r.added} 个，跳过 ${r.skipped} 个`);
  } catch (e) {
    toast('导入失败：文件不是合法 JSON');
  }
}

/* ---------------- 管理事件 ---------------- */

$('#btn-prev-card').addEventListener('click', () => {
  if (S.i <= 0) return;
  renderCard(S.i - 1);
});

$('#peek-prev').addEventListener('click', () => {
  if (S.peek === null || S.peek <= 0) return;
  renderCard(S.peek - 1);
});

$('#peek-next').addEventListener('click', () => {
  if (S.peek === null) return;
  if (S.peek < S.i - 1) renderCard(S.peek + 1);
  else {
    S.peek = null;
    renderCurrent();
  }
});

$('#peek-back').addEventListener('click', () => {
  S.peek = null;
  renderCurrent();
});

$('#btn-mastery').addEventListener('click', () =>
  startMastery(S.mode === 'wrong' ? filteredWrong() : S.words)
);

$('#admin-table').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  if (btn.dataset.enrich) {
    btn.disabled = true;
    btn.textContent = '…';
    enrichOne(Number(btn.dataset.enrich))
      .catch((e) => toast(e.message))
      .finally(() => {
        btn.disabled = false;
        btn.textContent = 'AI';
      });
  } else if (btn.dataset.wordBank) openWordBankPicker(Number(btn.dataset.wordBank));
  else if (btn.dataset.edit) openWordModal(S.words.find((w) => w.id === Number(btn.dataset.edit)));
  else if (btn.dataset.reset) resetOne(Number(btn.dataset.reset));
  else if (btn.dataset.del) deleteWord(Number(btn.dataset.del));
});

$('#admin-table').addEventListener('change', (e) => {
  if (e.target.id === 'word-pick-all') {
    const checked = e.target.checked;
    for (const id of S.adminPageIds || []) {
      if (checked) S.wordPick.add(id);
      else S.wordPick.delete(id);
    }
    $$('#admin-table [data-pick-word]').forEach((cb) => {
      cb.checked = checked;
    });
    updateWordPickBar();
    return;
  }
  const cb = e.target.closest('[data-pick-word]');
  if (!cb) return;
  const id = Number(cb.dataset.pickWord);
  if (cb.checked) S.wordPick.add(id);
  else S.wordPick.delete(id);
  updateWordPickBar();
});

$('#word-pick-bank').addEventListener('click', () => {
  if (S.wordPick.size) openWordBankPicker([...S.wordPick], true);
});

$('#word-pick-clear').addEventListener('click', clearWordPick);

$('#admin-tabs').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-admin-tab]');
  if (btn) switchAdminTab(btn.dataset.adminTab);
});

$('#wrong-deck').addEventListener('change', (e) => {
  S.wrongFilterDeck = e.target.value;
  S.wrongPage = 1;
  renderWrongList();
});

$('#wrong-date').addEventListener('change', (e) => {
  S.wrongFilterDate = e.target.value;
  S.wrongPage = 1;
  renderWrongList();
});

$('#wrong-list').addEventListener('click', (e) => {
  const pager = e.target.closest('[data-page]');
  if (pager) {
    S.wrongPage += pager.dataset.page === 'next' ? 1 : -1;
    renderWrongList();
    return;
  }
  const btn = e.target.closest('button[data-reset]');
  if (btn) resetOne(Number(btn.dataset.reset));
});

$('#word-search').addEventListener('input', (e) => {
  S.wordQuery = e.target.value;
  S.wordPage = 1;
  S.wordPick.clear();
  renderAdmin();
});

$('#word-pager').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-word-page]');
  if (!btn) return;
  S.wordPage += btn.dataset.wordPage === 'next' ? 1 : -1;
  S.wordPick.clear();
  renderAdmin();
});

$('#deck-search').addEventListener('input', (e) => {
  S.deckQuery = e.target.value;
  S.deckPage = 1;
  renderDecksPage();
});

$('#deck-pager').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-deck-page]');
  if (!btn) return;
  S.deckPage += btn.dataset.deckPage === 'next' ? 1 : -1;
  renderDecksPage();
});

$('#deck-list').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  const d = btn.dataset;
  if (d.open) openDeck(d.open, 'learn');
  else if (d.manage) openDeck(d.manage, 'admin');
  else if (d.print) openPrint('deck', d.print, 'decks');
  else if (d.rename) renameDeckFlow(d.rename);
  else if (d.del) deleteDeckFlow(d.del);
});

$('#decks-new').addEventListener('click', createDeckFlow);

$('#story-ai').addEventListener('click', async () => {
  const deck = S.decks.find((d) => d.id === S.deckId);
  if (!deck) return;
  if (!confirm(deck.story ? '重新生成会覆盖当前故事，继续？' : '用这个词库的单词串一个故事？')) return;
  const btn = $('#story-ai');
  btn.disabled = true;
  btn.textContent = '生成中…';
  try {
    const r = await api(`/api/decks/${encodeURIComponent(S.deckId)}/story`, { method: 'POST' });
    deck.story = r.story;
    deck.scene = r.scene;
    renderStats();
    toast(
      r.missing?.length ? `已生成，但没用到：${r.missing.join('、')}` : '故事已生成'
    );
  } catch (e) {
    toast(e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'AI 串联';
  }
});

$('#backup-export').addEventListener('click', () => {
  $('#backup-msg').textContent = '正在导出…';
  window.location.href = '/api/backup/export';
  setTimeout(() => {
    if ($('#backup-msg')) $('#backup-msg').textContent = '';
  }, 4000);
});

$('#backup-import').addEventListener('click', () => $('#backup-file').click());

$('#backup-file').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  if (!confirm('导入会覆盖当前所有词库和复习进度，建议先导出备份。继续？')) return;
  const btn = $('#backup-import');
  btn.disabled = true;
  $('#backup-msg').textContent = '正在导入…';
  try {
    const buf = await file.arrayBuffer();
    const r = await fetch('/api/backup/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: buf,
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || '导入失败');
    $('#backup-msg').textContent = `已导入 ${data.decks} 个词库 / ${data.words} 个词`;
    toast('导入成功，正在刷新…');
    setTimeout(() => location.assign('/'), 900);
  } catch (err) {
    $('#backup-msg').textContent = '';
    toast(err.message);
  } finally {
    btn.disabled = false;
  }
});
$('#print-wrong').addEventListener('click', () => openPrint('wrong', null, 'admin', filteredWrong()));
$('#print-ai').addEventListener('click', async () => {
  if (!S.print || S.print.kind !== 'wrong') return;
  const btn = $('#print-ai');
  btn.disabled = true;
  btn.textContent = '生成中…';
  try {
    const r = await api('/api/ai/story', {
      method: 'POST',
      body: JSON.stringify({
        title: '错题本',
        words: S.print.words.map((w) => ({ word: w.word, cn: w.cn })),
      }),
    });
    S.printStory = { story: r.story, scene: r.scene };
    renderPrintSheet();
    toast(r.missing?.length ? `已生成，但没用到：${r.missing.join('、')}` : '故事已生成');
  } catch (e) {
    toast(e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'AI 串联';
  }
});
$('#print-close').addEventListener('click', closePrint);
$('#print-go').addEventListener('click', () => window.print());
['opt-def', 'opt-hook', 'opt-example', 'opt-cn'].forEach((id) => {
  $('#' + id).addEventListener('change', renderPrintSheet);
});

$('#add-word').addEventListener('click', () => openWordModal(null));
$('#image-all').addEventListener('click', generateMissingImages);

$('#word-bank-close').addEventListener('click', closeWordBankPicker);
$('#word-bank-done').addEventListener('click', closeWordBankPicker);
$('#word-bank-modal').addEventListener('click', (e) => {
  if (e.target.id === 'word-bank-modal') closeWordBankPicker();
});
$('#word-bank-list').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-word-bank-add]');
  if (btn) addWordsToBank(btn.dataset.wordBankAdd, btn);
});
$('#word-bank-manage').addEventListener('click', () => {
  closeWordBankPicker();
  openBankAdmin();
});

$('#quiz-bank-create').addEventListener('click', createQuizBankFlow);
$('#quiz-bank-title').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  createQuizBankFlow();
});
$('#quiz-bank-list').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  const d = btn.dataset;
  if (d.bankEdit) openBankEditor(d.bankEdit);
  else if (d.bankRename) renameQuizBankFlow(d.bankRename);
  else if (d.bankDel) deleteQuizBankFlow(d.bankDel);
});
$('#bank-editor-close').addEventListener('click', closeBankEditor);
$('#bank-word-search').addEventListener('input', (e) => {
  S.bankQuery = e.target.value;
  renderBankEditor();
});
$('#bank-word-results').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-bank-add]');
  if (btn) addBankWord(Number(btn.dataset.bankAdd));
});
$('#bank-word-list').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-bank-remove]');
  if (btn) removeBankWord(Number(btn.dataset.bankRemove));
});

$('#ai-test').addEventListener('click', async () => {
  const btn = $('#ai-test');
  btn.disabled = true;
  btn.textContent = '测试中…';
  try {
    await api('/api/ai/test', { method: 'POST' });
    toast('连接正常');
  } catch (e) {
    toast(e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = '测试连接';
  }
});

$('#bulk-add').addEventListener('click', bulkAdd);
$('#create-deck').addEventListener('click', createNewDeck);
$('#export-deck').addEventListener('click', exportDeck);
$('#import-deck').addEventListener('click', () => $('#import-file').click());
$('#import-file').addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (file) importDeck(file);
  e.target.value = '';
});
$('#practice-wrong').addEventListener('click', () => startMastery(filteredWrong()));
$('#clear-wrong').addEventListener('click', async () => {
  if (!confirm('清除所有词库的错误标记？复习进度不会变。')) return;
  await api('/api/wrong/clear', { method: 'POST', body: JSON.stringify({}) });
  await loadWrong();
  await reloadState();
  toast('错误标记已清除');
});

$('#modal-image-gen').addEventListener('click', async () => {
  const word = $('#word-form [data-k="word"]')?.value.trim();
  if (!word) return toast('先填单词');
  const btn = $('#modal-image-gen');
  const msg = $('#modal-image-msg');
  btn.disabled = true;
  btn.textContent = '画图中…';
  msg.textContent = 'DeepSeek 正在画，可能要 10–30 秒…';
  try {
    const { image } = await api('/api/ai/image', {
      method: 'POST',
      body: JSON.stringify(modalImagePayload(word)),
    });
    setModalImage(image);
    msg.textContent = '已生成，点「保存」后生效';
  } catch (e) {
    msg.textContent = '';
    toast(e.message);
  } finally {
    btn.disabled = !S.ai.enabled;
    btn.textContent = $('#modal-image-data')?.value ? '重新生成' : 'AI 配图';
  }
});

$('#modal-image-clear').addEventListener('click', () => {
  setModalImage('');
  $('#modal-image-msg').textContent = '保存后移除配图';
});

$('#modal-ai').addEventListener('click', async () => {
  const word = $('#word-form [data-k="word"]')?.value.trim();
  if (!word) return toast('先填单词');
  const btn = $('#modal-ai');
  const msg = $('#modal-image-msg');
  msg.textContent = '';
  btn.disabled = true;
  btn.textContent = '补齐中…';
  try {
    const { fields } = await api('/api/ai/fill', {
      method: 'POST',
      body: JSON.stringify({
        word,
        cn: $('#word-form [data-k="cn"]')?.value.trim() || '',
        pos: $('#word-form [data-k="pos"]')?.value.trim() || '',
      }),
    });
    for (const f of FORM_FIELDS) {
      const el = $(`#word-form [data-k="${f.key}"]`);
      if (!el) continue;
      const current = el.value.trim();
      if (current) continue; // 不覆盖已经写的
      const value = f.key === 'chunks' ? (fields.chunks || []).join('，') : f.key === 'extracts' ? (fields.extracts || []).join('\n') : fields[f.key] || '';
      if (value) el.value = value;
    }

    // 顺道补缺图；已经有图的不覆盖
    const hasImage = Boolean($('#modal-image-data')?.value);
    let imageError = '';
    if (!hasImage) {
      btn.textContent = '配图中…';
      try {
        const { image } = await api('/api/ai/image', {
          method: 'POST',
          body: JSON.stringify(modalImagePayload(word)),
        });
        setModalImage(image);
      } catch (e) {
        imageError = e.message;
      }
    }
    if (imageError) msg.textContent = `配图失败：${imageError}`;
    toast(
      imageError
        ? `文字已补齐，配图失败：${imageError}`
        : hasImage
          ? '已补齐，可以改完再保存'
          : '已补齐文字和配图，可以改完再保存'
    );
  } catch (e) {
    toast(e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'AI 补齐';
  }
});

$('#word-form').addEventListener('input', (e) => {
  if (e.target.dataset.k === 'word') $('#word-error').hidden = true;
});

$('#word-form').addEventListener('click', (e) => {
  if (!e.target.closest('#word-mic')) return;
  e.preventDefault();
  toggleWordSpeech();
});

$('#modal-close').addEventListener('click', closeModal);
$('#modal-cancel').addEventListener('click', closeModal);
$('#modal-save').addEventListener('click', saveWord);
$('#modal').addEventListener('click', (e) => {
  if (e.target.id === 'modal') closeModal();
});
$('#ai-translate-close').addEventListener('click', hideTranslate);

document.addEventListener('mouseup', (e) => {
  if (e.target.closest('#ai-translate')) return;
  setTimeout(checkSelection, 0);
});

document.addEventListener('touchend', (e) => {
  if (e.target.closest('#ai-translate')) return;
  setTimeout(checkSelection, 450);
});

document.addEventListener('mousedown', (e) => {
  if (!e.target.closest('#ai-translate')) hideTranslate();
});

window.addEventListener('scroll', hideTranslate, true);
window.addEventListener('resize', () => {
  if ($('#ai-translate') && !$('#ai-translate').hidden) positionTranslate(translateRect);
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!$('#print-overlay').hidden) closePrint();
  else if (!$('#modal').hidden) closeModal();
  else if (!$('#word-bank-modal').hidden) closeWordBankPicker();
  else if (!$('#ai-translate').hidden) hideTranslate();
});

window.addEventListener('hashchange', () => {
  if (!$('#print-overlay').hidden) return;
  const h = location.hash.replace('#', '');
  if (['learn', 'quiz', 'stats', 'admin', 'decks'].includes(h) && h !== S.view) {
    switchView(h);
  }
});

init();

