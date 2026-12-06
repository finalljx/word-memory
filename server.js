import http from 'node:http';
import fsSync from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getDb,
  listDecks,
  getWords,
  getWord,
  getQueue,
  applyReview,
  getStats,
  resetProgress,
  makeQuiz,
  answerQuiz,
  createWord,
  updateWord,
  deleteWord,
  importWords,
  parseImportItems,
  listQuizBanks,
  getQuizBank,
  createQuizBank,
  renameQuizBank,
  deleteQuizBank,
  listQuizBankWords,
  getQuizBankWordIds,
  getWordQuizBankIds,
  addQuizBankWords,
  removeQuizBankWord,
  createDeck,
  getWrongWords,
  resetWord,
  clearWrong,
  touchDeck,
  renameDeck,
  deleteDeck,
  getOverview,
  DB_PATH,
  isValidDbFile,
  replaceDbFromFile,
  saveDeckStory,
} from './db.js';
import { loadAiConfig, enrichWord, testConnection, generateStory, generateWordImage, translateText, checkWords } from './llm.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT) || 4610;
const HOST = process.env.HOST || '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function json(res, code, data) {
  const body = JSON.stringify(data);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

/* ---------------- 发音 ---------------- */
// 浏览器自带的语音合成质量参差，前台默认用词典的真人录音；
// 录音拉一次就落到 data/audio/，之后完全离线、点开即响。
const AUDIO_DIR = process.env.AUDIO_DIR || path.join(path.dirname(DB_PATH), 'audio');
const AUDIO_ACCENT_TYPE = { uk: 1, us: 2 }; // 有道词典：1 英音、2 美音
const AUDIO_SOURCES = [
  (word, type) => `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(word)}&type=${type}`,
];

async function fetchAudio(word, accent) {
  const type = AUDIO_ACCENT_TYPE[accent] || AUDIO_ACCENT_TYPE.uk;
  let lastErr = null;
  for (const build of AUDIO_SOURCES) {
    try {
      const resp = await fetch(build(word, type), {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36',
          Referer: 'https://dict.youdao.com/',
        },
        signal: AbortSignal.timeout(6000),
      });
      if (!resp.ok) throw new Error(`上游 ${resp.status}`);
      const buf = Buffer.from(await resp.arrayBuffer());
      // 失败时上游会回一段很小的 html，按大小挡掉
      if (buf.length < 1500) throw new Error('音频内容异常');
      return buf;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('没有可用的发音源');
}

async function handleAudio(res, searchParams) {
  const word = String(searchParams.get('w') || '').trim().slice(0, 60);
  if (!/^[A-Za-z][A-Za-z' .\-]{0,59}$/.test(word)) {
    return json(res, 400, { error: '单词不合法' });
  }
  const accent = searchParams.get('accent') === 'us' ? 'us' : 'uk';
  const key = crypto
    .createHash('sha1')
    .update(`${accent}:${word.toLowerCase()}`)
    .digest('hex')
    .slice(0, 20);
  const file = path.join(AUDIO_DIR, `${key}.mp3`);

  let buf = null;
  try {
    buf = fsSync.readFileSync(file);
  } catch {
    buf = null;
  }
  if (!buf || buf.length < 1500) {
    try {
      buf = await fetchAudio(word, accent);
      fsSync.mkdirSync(AUDIO_DIR, { recursive: true });
      fsSync.writeFileSync(`${file}.tmp`, buf);
      fsSync.renameSync(`${file}.tmp`, file);
    } catch (e) {
      console.warn(`[audio] ${word} (${accent}): ${e.message}`);
      return json(res, 502, { error: '发音拉取失败' });
    }
  }

  res.writeHead(200, {
    'Content-Type': 'audio/mpeg',
    'Content-Length': buf.length,
    'Cache-Control': 'public, max-age=2592000',
  });
  res.end(buf);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (c) => {
      raw += c;
      if (raw.length > 1e6) req.destroy();
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

async function serveStatic(res, pathname) {
  const rel = pathname === '/' ? '/index.html' : pathname;
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  try {
    const data = await readFile(file);
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
  }
}

const reEscape = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 模型出的是 SVG 源码，落库前统一转成自包含的 base64 data URI */
function svgToDataUri(svg) {
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
}

/** 没配 AI 时的兜底格式检查：只挡明显不是英文的输入，挡不住拼写错误 */
function basicWordFormatProblem(word) {
  const s = String(word || '').trim();
  if (!s) return '单词不能为空';
  if (s.length > 60) return '单词太长（最多 60 个字符）';
  if (!/^[A-Za-z][A-Za-z' .\-]*$/.test(s)) return '只能输入英文字母、空格、连字符和撇号';
  return '';
}

/** 把模型返回的无效词条目整理成给用户看的中文提示 */
function invalidWordMessage(item, fallback = '') {
  const word = String(item?.word || fallback || '').trim();
  const reason = String(item?.reason || '')
    .replace(/[。；;，,]+$/, '')
    .replace(/(，|,)?\s*不是(有效的)?英语单词$/, '');
  const suggestion = String(item?.suggestion || '').trim();
  let msg = `「${word}」不是有效的英语单词${reason ? `：${reason}` : ''}。`;
  if (suggestion && suggestion.toLowerCase() !== word.toLowerCase()) {
    msg += `建议改成「${suggestion}」。`;
  } else {
    msg += '请检查拼写后再添加。';
  }
  return msg;
}

function chunkList(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** 配图提示词用的单词上下文：优先让模型画例句里的场景 */
function imagePromptInfo(word) {
  return {
    cn: word.cn,
    enDef: word.enDef,
    chunks: (word.chunks || []).join('、'),
    example: word.example,
    hook: word.hook,
  };
}

function missingWordsInStory(story, words) {
  const lower = String(story).toLowerCase();
  return words
    .filter((w) => !new RegExp(`(^|[^a-z])${reEscape(w.word.toLowerCase())}([^a-z]|$)`).test(lower))
    .map((w) => w.word);
}

async function handleApi(req, res, url) {
  const db = getDb();
  const { pathname, searchParams } = url;
  const deckId = searchParams.get('deck') || 'taste';

  if (req.method === 'GET' && pathname === '/api/audio') {
    return handleAudio(res, searchParams);
  }

  if (req.method === 'GET' && pathname === '/api/state') {
    touchDeck(db, deckId);
    return json(res, 200, {
      deckId,
      decks: listDecks(db),
      words: getWords(db, deckId),
      stats: getStats(db, deckId),
      now: new Date().toISOString(),
    });
  }

  if (req.method === 'GET' && pathname === '/api/backup/export') {
    const tmp = path.join(os.tmpdir(), `wm-export-${Date.now()}.db`);
    try {
      db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
      const stat = fsSync.statSync(tmp);
      const name = `word-memory-${new Date().toISOString().slice(0, 10)}.db`;
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${name}"`,
        'Content-Length': stat.size,
        'Cache-Control': 'no-store',
      });
      const stream = fsSync.createReadStream(tmp);
      stream.pipe(res);
      stream.on('close', () => fsSync.unlink(tmp, () => {}));
    } catch (e) {
      fsSync.unlink(tmp, () => {});
      return json(res, 500, { error: '导出失败：' + e.message });
    }
    return;
  }

  if (req.method === 'POST' && pathname === '/api/backup/import') {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 200 * 1024 * 1024) return json(res, 413, { error: '文件太大（上限 200MB）' });
      chunks.push(chunk);
    }
    const buf = Buffer.concat(chunks);
    if (!buf.length) return json(res, 400, { error: '没有收到文件' });

    const tmp = path.join(os.tmpdir(), `wm-import-${Date.now()}.db`);
    fsSync.writeFileSync(tmp, buf);
    try {
      if (!isValidDbFile(tmp)) {
        return json(res, 400, { error: '这不是词卡导出的 .db 备份文件' });
      }
      replaceDbFromFile(tmp);
      const decks = listDecks(getDb());
      return json(res, 200, {
        ok: true,
        decks: decks.length,
        words: decks.reduce((n, d) => n + d.total, 0),
        deckList: decks,
      });
    } finally {
      fsSync.unlink(tmp, () => {});
    }
  }

  if (req.method === 'GET' && pathname === '/api/overview') {
    return json(res, 200, { decks: getOverview(db) });
  }

  if (req.method === 'GET' && pathname === '/api/queue') {
    const limit = Math.min(Number(searchParams.get('limit')) || 50, 100);
    const exclude = (searchParams.get('exclude') || '')
      .split(',')
      .map(Number)
      .filter(Boolean);
    const items = getQueue(db, deckId, limit, exclude);
    return json(res, 200, { items, stats: getStats(db, deckId) });
  }

  if (req.method === 'POST' && pathname === '/api/review') {
    const body = await readBody(req);
    const wordId = Number(body.wordId);
    if (!wordId) return json(res, 400, { error: 'wordId required' });
    const progress = applyReview(
      db,
      wordId,
      Boolean(body.remembered),
      String(body.mode || 'flip').slice(0, 20),
      Number(body.elapsedMs) || 0
    );
    return json(res, 200, { progress, stats: getStats(db, deckId) });
  }

  if (req.method === 'GET' && pathname === '/api/ai/status') {
    const cfg = loadAiConfig(__dirname);
    let host = '';
    try {
      host = new URL(cfg.baseUrl).host;
    } catch {}
    return json(res, 200, {
      enabled: cfg.enabled,
      model: cfg.model,
      baseUrl: host,
      hint: cfg.enabled ? '' : '在 config.json 或环境变量 DEEPSEEK_API_KEY 中配置 key',
    });
  }

  if (req.method === 'POST' && pathname === '/api/ai/story') {
    const cfg = loadAiConfig(__dirname);
    if (!cfg.enabled) return json(res, 400, { error: '还没有配置 API key' });
    const body = await readBody(req);
    const words = Array.isArray(body.words)
      ? body.words
          .map((w) => ({ word: String(w?.word || '').trim(), cn: String(w?.cn || '').trim() }))
          .filter((w) => w.word)
          .slice(0, 40)
      : [];
    if (words.length < 2) return json(res, 400, { error: '至少需要 2 个单词' });
    try {
      const { story, scene } = await generateStory(cfg, body.title || '错题本', words);
      return json(res, 200, { story, scene, missing: missingWordsInStory(story, words) });
    } catch (e) {
      return json(res, 502, { error: e.message || '生成失败' });
    }
  }

  if (req.method === 'POST' && pathname === '/api/ai/fill') {
    const cfg = loadAiConfig(__dirname);
    if (!cfg.enabled) return json(res, 400, { error: '还没有配置 API key' });
    const body = await readBody(req);
    const word = String(body.word || '').trim();
    if (!word) return json(res, 400, { error: '先填单词' });
    try {
      const fields = await enrichWord(
        cfg,
        word,
        { cn: body.cn || '', pos: body.pos || '' },
        ['ipa', 'pos', 'cn', 'enDef', 'syllables', 'chunks', 'hook', 'altHook', 'family', 'example', 'extracts', 'synonyms', 'antonyms']
      );
      return json(res, 200, { fields });
    } catch (e) {
      return json(res, 502, { error: e.message || '调用 DeepSeek 失败' });
    }
  }

  if (req.method === 'POST' && pathname === '/api/ai/test') {
    const cfg = loadAiConfig(__dirname);
    if (!cfg.enabled) return json(res, 400, { error: '还没有配置 API key' });
    const result = await testConnection(cfg);
    return json(res, result.ok ? 200 : 502, result);
  }

  // 学习页选中文字后的翻译：只读、不落库
  if (req.method === 'POST' && pathname === '/api/ai/translate') {
    const cfg = loadAiConfig(__dirname);
    if (!cfg.enabled) return json(res, 400, { error: '还没有配置 API key' });
    const body = await readBody(req);
    const text = String(body.text || '').trim();
    if (!text) return json(res, 400, { error: '没有选中内容' });
    if (text.length > 300) return json(res, 400, { error: '选中内容太长，最多 300 字' });
    try {
      const { translation } = await translateText(cfg, text);
      return json(res, 200, { translation });
    } catch (e) {
      return json(res, 502, { error: e.message || '翻译失败' });
    }
  }

  // 只生成、不落库：给新增/编辑弹窗预览用，用户点保存才写进 words.image
  if (req.method === 'POST' && pathname === '/api/ai/image') {
    const cfg = loadAiConfig(__dirname);
    if (!cfg.enabled) return json(res, 400, { error: '还没有配置 API key' });
    const body = await readBody(req);
    const word = String(body.word || '').trim();
    if (!/^[A-Za-z][A-Za-z' .\-]{0,59}$/.test(word)) {
      return json(res, 400, { error: '先填英文单词' });
    }
    try {
      const chunks = Array.isArray(body.chunks)
        ? body.chunks.map((c) => String(c || '').trim()).filter(Boolean).slice(0, 3).join('、')
        : String(body.chunks || '').trim().slice(0, 100);
      const { svg } = await generateWordImage(cfg, word, {
        cn: String(body.cn || '').slice(0, 80),
        enDef: String(body.enDef || '').slice(0, 160),
        chunks,
        example: String(body.example || '').slice(0, 160),
        hook: String(body.hook || '').slice(0, 220),
      });
      return json(res, 200, { image: svgToDataUri(svg) });
    } catch (e) {
      return json(res, 502, { error: e.message || '生成配图失败' });
    }
  }

  if (req.method === 'GET' && pathname === '/api/stats') {
    return json(res, 200, { stats: getStats(db, deckId) });
  }

  if (req.method === 'GET' && pathname === '/api/quiz') {
    const exclude = (searchParams.get('exclude') || '')
      .split(',')
      .map(Number)
      .filter(Boolean);
    let only = (searchParams.get('only') || '')
      .split(',')
      .map(Number)
      .filter(Boolean);
    const typeParam = searchParams.get('type');
    const scopeParam = searchParams.get('scope');
    let range = scopeParam === 'wrong' ? 'wrong' : scopeParam === 'custom' ? 'custom' : 'all';
    if (scopeParam === 'bank') {
      const bank = getQuizBank(db, searchParams.get('bank') || '');
      if (!bank) return json(res, 404, { error: '题库不存在' });
      only = getQuizBankWordIds(db, bank.id);
      range = 'custom';
    }
    const quiz = makeQuiz(
      db,
      deckId,
      ['spell', 'cloze'].includes(typeParam) ? typeParam : 'spell',
      exclude,
      only,
      range,
      searchParams.get('since') || '',
      searchParams.get('wrongDeck') || '',
      Number(searchParams.get('word')) || 0
    );
    if (!quiz) return json(res, 404, { error: 'not enough words' });
    return json(res, 200, quiz);
  }

  if (req.method === 'POST' && pathname === '/api/quiz/answer') {
    const body = await readBody(req);
    const answerType = ['spell', 'cloze'].includes(body.type) ? body.type : 'spell';
    const result = answerQuiz(db, Number(body.wordId), answerType, body.answer);
    if (!result) return json(res, 404, { error: 'word not found' });
    return json(res, 200, { ...result, stats: getStats(db, deckId) });
  }

  if (req.method === 'GET' && pathname === '/api/wrong') {
    const onlyDeck = searchParams.get('deck');
    return json(res, 200, { items: getWrongWords(db, onlyDeck || null) });
  }

  if (req.method === 'POST' && pathname === '/api/wrong/clear') {
    const body = await readBody(req);
    clearWrong(db, body.deck || null);
    return json(res, 200, { ok: true });
  }

  if (req.method === 'POST' && pathname === '/api/words') {
    const body = await readBody(req);
    const target = body.deck || deckId;
    const cfg = loadAiConfig(__dirname);
    const wordText = String(body.word || '').trim();
    let warning = '';

    // 重复词直接报，省一次校验调用
    if (wordText) {
      const dup = db
        .prepare('SELECT id FROM words WHERE deck_id = ? AND word = ?')
        .get(target, wordText);
      if (dup) {
        return json(res, 409, {
          error: `「${wordText}」已经在这个词库里了`,
          code: 'DUPLICATE',
        });
      }
    }

    // 新增前先确认这是真实存在的英语单词/短语，避免把错拼、拼音硬存进去
    if (cfg.enabled) {
      try {
        const { invalid } = await checkWords(cfg, [wordText]);
        if (invalid.length) {
          return json(res, 400, {
            error: invalidWordMessage(invalid[0], wordText),
            code: 'NOT_A_WORD',
            suggestion: invalid[0].suggestion || '',
          });
        }
      } catch (e) {
        warning = `拼写校验暂时不可用（${e.message}），已按原样添加`;
      }
    } else {
      const problem = basicWordFormatProblem(wordText);
      if (problem) return json(res, 400, { error: `「${wordText}」${problem}`, code: 'NOT_A_WORD' });
      warning = '没有配置 AI，只做了基本格式检查，请自行确认拼写';
    }

    try {
      const word = createWord(db, target, body, { allowEmptyCn: cfg.enabled });
      return json(res, 201, { word, stats: getStats(db, target), warning: warning || undefined });
    } catch (e) {
      return json(res, e.code === 'DUPLICATE' ? 409 : 400, { error: e.message, code: e.code });
    }
  }

  if (req.method === 'POST' && pathname === '/api/words/import') {
    const body = await readBody(req);
    const target = body.deck || deckId;
    const cfg = loadAiConfig(__dirname);
    const items = parseImportItems(body.words ?? body.text ?? '');
    const wordOf = (item) => String(item?.word || '').trim();
    const existing = new Set(getWords(db, target).map((w) => w.word));
    const candidates = [
      ...new Set(
        items
          .filter((item) => item && !item.error && wordOf(item) && !existing.has(wordOf(item)))
          .map(wordOf)
      ),
    ];

    // 只校验真正的新词；已有词走更新，不浪费 token
    const bad = new Map();
    let warning = '';
    if (candidates.length) {
      if (cfg.enabled) {
        try {
          for (const part of chunkList(candidates, 40)) {
            const { invalid } = await checkWords(cfg, part);
            for (const item of invalid) {
              bad.set(item.word.toLowerCase(), invalidWordMessage(item, item.word));
            }
          }
        } catch (e) {
          warning = `拼写校验中途不可用（${e.message}），未校验的部分按原样导入`;
        }
      } else {
        for (const word of candidates) {
          const problem = basicWordFormatProblem(word);
          if (problem) bad.set(word.toLowerCase(), `「${word}」${problem}`);
        }
        warning = '没有配置 AI，只做了基本格式检查，请自行确认拼写';
      }
    }

    const payload = bad.size
      ? items.filter((item) => {
          const w = wordOf(item);
          return !(item && !item.error && w && bad.has(w.toLowerCase()));
        })
      : items;
    const result = importWords(db, target, payload, { aiEnabled: cfg.enabled });
    for (const message of bad.values()) {
      result.skipped++;
      result.errors.push(message);
    }
    return json(res, 200, {
      ...result,
      warning: warning || undefined,
      stats: getStats(db, target),
    });
  }

  if (req.method === 'GET' && pathname === '/api/quiz-banks') {
    return json(res, 200, { banks: listQuizBanks(db) });
  }

  if (req.method === 'POST' && pathname === '/api/quiz-banks') {
    const body = await readBody(req);
    try {
      const id = createQuizBank(db, body.title);
      return json(res, 201, { id, banks: listQuizBanks(db) });
    } catch (e) {
      const code = e.code === 'DUPLICATE' ? 409 : 400;
      return json(res, code, { error: e.message, code: e.code });
    }
  }

  const bankWordDelMatch = pathname.match(/^\/api\/quiz-banks\/([^/]+)\/words\/(\d+)$/);
  if (req.method === 'DELETE' && bankWordDelMatch) {
    const id = decodeURIComponent(bankWordDelMatch[1]);
    try {
      const removed = removeQuizBankWord(db, id, Number(bankWordDelMatch[2]));
      return json(res, 200, {
        removed,
        bank: getQuizBank(db, id),
        words: listQuizBankWords(db, id),
        banks: listQuizBanks(db),
      });
    } catch (e) {
      return json(res, e.code === 'NOT_FOUND' ? 404 : 400, { error: e.message, code: e.code });
    }
  }

  const bankWordsMatch = pathname.match(/^\/api\/quiz-banks\/([^/]+)\/words$/);
  if (req.method === 'POST' && bankWordsMatch) {
    const id = decodeURIComponent(bankWordsMatch[1]);
    const body = await readBody(req);
    const wordIds = Array.isArray(body.wordIds)
      ? body.wordIds
      : body.wordId
        ? [body.wordId]
        : [];
    try {
      const added = addQuizBankWords(db, id, wordIds);
      return json(res, 200, {
        added,
        bank: getQuizBank(db, id),
        words: listQuizBankWords(db, id),
        banks: listQuizBanks(db),
      });
    } catch (e) {
      return json(res, e.code === 'NOT_FOUND' ? 404 : 400, { error: e.message, code: e.code });
    }
  }

  const bankMatch = pathname.match(/^\/api\/quiz-banks\/([^/]+)$/);
  if (bankMatch) {
    const id = decodeURIComponent(bankMatch[1]);
    if (req.method === 'GET') {
      const bank = getQuizBank(db, id);
      if (!bank) return json(res, 404, { error: '题库不存在' });
      return json(res, 200, { bank, words: listQuizBankWords(db, id) });
    }
    if (req.method === 'PATCH') {
      const body = await readBody(req);
      try {
        renameQuizBank(db, id, body.title);
        return json(res, 200, { banks: listQuizBanks(db) });
      } catch (e) {
        return json(res, e.code === 'NOT_FOUND' ? 404 : e.code === 'DUPLICATE' ? 409 : 400, {
          error: e.message,
          code: e.code,
        });
      }
    }
    if (req.method === 'DELETE') {
      try {
        deleteQuizBank(db, id);
        return json(res, 200, { banks: listQuizBanks(db) });
      } catch (e) {
        return json(res, e.code === 'NOT_FOUND' ? 404 : 400, { error: e.message, code: e.code });
      }
    }
  }

  const enrichMatch = pathname.match(/^\/api\/words\/(\d+)\/enrich$/);
  if (req.method === 'POST' && enrichMatch) {
    const cfg = loadAiConfig(__dirname);
    if (!cfg.enabled) {
      return json(res, 400, {
        error: '还没有配置 DeepSeek key：在 config.json 里填 deepseek.apiKey，或设置环境变量 DEEPSEEK_API_KEY',
      });
    }
    const id = Number(enrichMatch[1]);
    const current = getWord(db, id);
    if (!current) return json(res, 404, { error: 'word not found' });

    const missingMap = wordMissingFields(current);
    const missing = Object.keys(missingMap).filter((k) => missingMap[k]);
    const needImage = !current.image;
    if (!missing.length && !needImage) {
      return json(res, 200, { word: current, filled: [], imageGenerated: false, message: '字段已经齐了' });
    }

    let filledKeys = [];
    if (missing.length) {
      try {
        const filled = await enrichWord(
          cfg,
          current.word,
          { cn: current.cn, pos: current.pos },
          missing
        );
        const patch = {};
        for (const key of missing) {
          const value = filled[key];
          const ok = Array.isArray(value) ? value.length > 0 : Boolean(value);
          if (ok) patch[key] = value;
        }
        if (Object.keys(patch).length) {
          updateWord(db, id, patch);
          filledKeys = Object.keys(patch);
        }
      } catch (e) {
        return json(res, 502, { error: e.message || '调用 DeepSeek 失败' });
      }
    }

    // 文字补齐后（或本来就齐）再顺道补一张缺的配图；已有配图不动
    let imageGenerated = false;
    let imageError = '';
    const updated = getWord(db, id) || current;
    if (!updated.image) {
      try {
        const { svg } = await generateWordImage(cfg, updated.word, imagePromptInfo(updated));
        updateWord(db, id, { image: svgToDataUri(svg) });
        imageGenerated = true;
        filledKeys.push('image');
      } catch (e) {
        imageError = e.message || '配图生成失败';
      }
    }

    return json(res, 200, {
      word: getWord(db, id),
      filled: filledKeys,
      imageGenerated,
      imageError,
      stats: getStats(db, deckId),
    });
  }

  const wordBanksMatch = pathname.match(/^\/api\/words\/(\d+)\/quiz-banks$/);
  if (req.method === 'GET' && wordBanksMatch) {
    const id = Number(wordBanksMatch[1]);
    if (!getWord(db, id)) return json(res, 404, { error: 'word not found' });
    const members = new Set(getWordQuizBankIds(db, id));
    return json(res, 200, {
      wordId: id,
      banks: listQuizBanks(db).map((b) => ({ ...b, member: members.has(b.id) })),
    });
  }

  const imageMatch = pathname.match(/^\/api\/words\/(\d+)\/image$/);
  if (imageMatch) {
    const id = Number(imageMatch[1]);
    const current = getWord(db, id);
    if (!current) return json(res, 404, { error: 'word not found' });

    if (req.method === 'DELETE') {
      const word = updateWord(db, id, { image: '' });
      return json(res, 200, { word });
    }

    if (req.method === 'POST') {
      const cfg = loadAiConfig(__dirname);
      if (!cfg.enabled) return json(res, 400, { error: '还没有配置 API key' });
      try {
        const { svg } = await generateWordImage(cfg, current.word, imagePromptInfo(current));
        const word = updateWord(db, id, { image: svgToDataUri(svg) });
        return json(res, 200, { word, image: word.image });
      } catch (e) {
        return json(res, 502, { error: e.message || '生成配图失败' });
      }
    }
  }

  const wordMatch = pathname.match(/^\/api\/words\/(\d+)$/);
  if (wordMatch) {
    const id = Number(wordMatch[1]);
    if (req.method === 'PUT') {
      const body = await readBody(req);
      try {
        const word = updateWord(db, id, body);
        return json(res, 200, { word, stats: getStats(db, body.deck || deckId) });
      } catch (e) {
        return json(res, e.code === 'DUPLICATE' ? 409 : 400, { error: e.message, code: e.code });
      }
    }
    if (req.method === 'DELETE') {
      deleteWord(db, id);
      return json(res, 200, { ok: true, stats: getStats(db, deckId) });
    }
  }

  const resetMatch = pathname.match(/^\/api\/words\/(\d+)\/reset$/);
  if (req.method === 'POST' && resetMatch) {
    resetWord(db, Number(resetMatch[1]));
    return json(res, 200, { ok: true, stats: getStats(db, deckId) });
  }

  const storyMatch = pathname.match(/^\/api\/decks\/([^/]+)\/story$/);
  if (req.method === 'POST' && storyMatch) {
    const cfg = loadAiConfig(__dirname);
    if (!cfg.enabled) {
      return json(res, 400, { error: '还没有配置 DeepSeek key，无法生成故事' });
    }
    const id = decodeURIComponent(storyMatch[1]);
    const deck = listDecks(db).find((d) => d.id === id);
    if (!deck) return json(res, 404, { error: '词库不存在' });
    const words = getWords(db, id);
    if (words.length < 2) return json(res, 400, { error: '至少要有 2 个单词才能编故事' });

    try {
      const { story, scene } = await generateStory(cfg, deck.title, words);
      saveDeckStory(db, id, story, scene);
      return json(res, 200, { story, scene, missing: missingWordsInStory(story, words) });
    } catch (e) {
      return json(res, 502, { error: e.message || '生成失败' });
    }
  }

  const deckWordsMatch = pathname.match(/^\/api\/decks\/([^/]+)\/words$/);
  if (req.method === 'GET' && deckWordsMatch) {
    const id = decodeURIComponent(deckWordsMatch[1]);
    const deck = listDecks(db).find((d) => d.id === id);
    if (!deck) return json(res, 404, { error: '词库不存在' });
    return json(res, 200, {
      deck: { id: deck.id, title: deck.title },
      words: getWords(db, id),
    });
  }

  const deckMatch = pathname.match(/^\/api\/decks\/([^/]+)$/);
  if (deckMatch) {
    const deckIdParam = decodeURIComponent(deckMatch[1]);
    if (req.method === 'PATCH') {
      const body = await readBody(req);
      try {
        renameDeck(db, deckIdParam, body.title);
        return json(res, 200, { decks: listDecks(db) });
      } catch (e) {
        return json(res, 400, { error: e.message });
      }
    }
    if (req.method === 'DELETE') {
      deleteDeck(db, deckIdParam);
      return json(res, 200, { decks: listDecks(db) });
    }
  }

  if (req.method === 'POST' && pathname === '/api/decks') {
    const body = await readBody(req);
    try {
      const id = createDeck(db, body.title);
      return json(res, 201, { id, decks: listDecks(db) });
    } catch (e) {
      return json(res, 400, { error: e.message });
    }
  }

  if (req.method === 'POST' && pathname === '/api/reset') {
    const body = await readBody(req);
    resetProgress(db, body.deck || null);
    return json(res, 200, { ok: true, stats: getStats(db, body.deck || null) });
  }

  return json(res, 404, { error: 'unknown endpoint' });
}

function wordMissingFields(w) {
  const hasList = (v) => Array.isArray(v) && v.length > 0;
  return {
    ipa: !w.ipa,
    pos: !w.pos,
    cn: !w.cn,
    enDef: !w.enDef,
    syllables: !w.syllables,
    chunks: !hasList(w.chunks),
    hook: !w.hook,
    altHook: !w.altHook,
    family: !w.family,
    example: !w.example,
    extracts: !hasList(w.extracts),
    synonyms: !w.synonyms,
    antonyms: !w.antonyms,
  };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
    } else {
      await serveStatic(res, decodeURIComponent(url.pathname));
    }
  } catch (err) {
    console.error(err);
    if (!res.headersSent) json(res, 500, { error: 'server error' });
    else res.end();
  }
});

server.listen(PORT, HOST, () => {
  console.log(`词卡 running at http://${HOST}:${PORT}`);
});
