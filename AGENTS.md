# AGENTS.md

给后续接手这个仓库的人 / agent 的项目说明。先读这一页，需要改 LLM 再看 [docs/llm.md](docs/llm.md)。

## 项目是什么

一个给小学五年级（中文母语）用的英语单词记忆 Web 应用：翻转自测 + 间隔复习 + 听写（含例句填空）+ 自测题库 + AI 补词/配图/选中翻译/单词校验/编故事 + 打印。Node.js 单进程，SQLite 落盘，前端原生 JS，无构建步骤、无 npm 依赖。

## 跑起来

```bash
node server.js          # 需要 Node ≥ 22.5（内置 node:sqlite）
# http://127.0.0.1:4610
PORT=5000 node server.js
```

macOS 普通用户走双击：`启动词卡.command`（前台）、`制作桌面图标.command`（生成桌面 App）、`停止词卡.command`。脚本会检查 Node 版本、端口占用，并自动开浏览器；`scripts/serve-bg.sh` 里做了 PATH 兜底，因为 AppleScript 启动时 PATH 很短。

验证改动的基本顺序：

1. `node --check server.js && node --check db.js && node --check llm.js && node --check public/app.js`
2. `curl localhost:4610/api/state?deck=taste`
3. 涉及 UI 时用无头 Chrome 截图（见「测试」）

## 目录

```
server.js     零依赖 HTTP 服务：静态文件 + 全部 /api 路由
db.js         SQLite 建表 / 迁移 / 种子 / 查询 / 复习算法 / 出题
llm.js        DeepSeek 客户端 + 提示词 + 六个能力（补词/配图/选中翻译/单词校验/故事/连通性）
seed.js       两个内置词库（首次建库时写入）
public/       index.html · style.css · app.js（单页，hash 路由）
docs/llm.md   LLM 模块详细说明
config.example.json  AI 配置模板
data/words.db 运行时数据库（.gitignore）
```

## 数据模型

| 表 | 关键列 |
|---|---|
| `decks` | `id, title, story, scene, sort, last_opened_at` |
| `words` | 15 个单词卡字段（含 `image` 配图 data URI）+ `deck_id, sort`，唯一约束 `(deck_id, word)` |
| `progress` | `word_id, box, due_at, streak, total, correct, wrong_count, last_result, last_reviewed_at` |
| `reviews` | 每次复习流水：`word_id, remembered, mode, elapsed_ms, created_at` |
| `quiz_banks` | `id, title, sort, created_at` — 自测题库 |
| `quiz_bank_words` | `bank_id, word_id, sort`，主键 `(bank_id, word_id)`，引用 `words`，删词/删题库级联 |

迁移函数在 `db.js` 顶部（`migrate` / `migrateDeckColumns` / `migrateWordUniqueness` / `migrateWordImage`），启动时自动跑，老库可以直接升级；新增的 `quiz_banks` / `quiz_bank_words` 由 `SCHEMA` 里的 `CREATE TABLE IF NOT EXISTS` 在下次打开时自动补建。

## 核心机制

- **记忆箱**：`BOX_DAYS = [0,1,2,4,7,15]` 天；记住进一箱，没记住回第 0 箱并 1 分钟后可再练
- **难词**：`wrong_count >= 2` 的词记忆箱封顶第 3 箱（4 天），学习卡标「难词」
- **错词本**：全词库共享，`wrong_count > 0 || last_result = 0`
- **全对闯关**：一轮错词进下一轮，直到某轮零错
- **自测**：只有听写一种；`makeQuiz` 的 spell 题返回 `sentence`（例句里把单词挖空），前端同一页展示英文解释 + 例句填空 + 音频 + 输入；不再有 cloze 题型或切换按钮。一轮内用 `exclude` 去重，全部过完给成绩单
- **自测快捷键**：输入框 `回车` = 检查；答题后 `Shift + 回车` = 下一题。输入框的回车会 `preventDefault` + `stopPropagation`，避免和全局快捷键双触发
- **自测布局**：`#view-quiz` 用 `.quiz-shell` 三列（左「上一题」92px + 900px 题卡 + 右「下一题」），两侧按钮垂直居中；≤900px 时移到题卡上方一行。下一题在未答题时禁用，答完启用；在最新回看里点下一题直接出下一道新题
- **学习队列**：`GET /api/queue` 按 `box asc, due_at asc` 取到期词
- **模式**：学习用 `S.mode = all | wrong`；自测用独立的 `S.quizMode = all | wrong | bank`。错题筛选（词库/时间）两边共用；学习 `wrong` 用筛选后的错词，自测 `wrong` 传 `scope=wrong` + `since` / `wrongDeck`
- **自测题库**：`quiz_banks` + `quiz_bank_words`，在管理页维护，可跨词库；自测 `scope=bank&bank=<id>`，服务端取题库 ID 列表复用 `makeQuiz` 的 custom 分支

## 发音

- 前端 `speak(text, rate)` 先播 `/api/audio` 的**词典真人录音**（清晰），失败才退回系统 `speechSynthesis`
- 服务端把录音缓存在 `data/audio/<sha1>.mp3`，第二次起零网络；`AUDIO_DIR` 可覆盖缓存目录
- 默认英音（`uk`，有道 `type=1`）；`localStorage['wm.accent']='us'` 切美音，只是前端请求参数
- 慢速靠 `playbackRate = 0.62` + `preservesPitch`（不变调），不要用降低采样或缩短时长的手段
- 听写题同时返回 `sentence`（例句挖空）和 `answer`；音频直接读 `answer`，不再有单独的例句填空音频按钮
- 学习卡渲染时预加载当前词与下一个词；前端 `audioCache` 上限 30 条

## 配图

- 字段：`words.image`，存 `data:image/svg+xml;base64,…`（自包含，不落磁盘文件）
- 生成：`generateWordImage()` 让 DeepSeek 写 SVG（DeepSeek 没有文生图接口）。输入单词 + 中文 + 例句 + 词块 + 主钩，**优先画例句场景**，不默认画表情/emoji/漂浮头像；服务端 `sanitizeSvg()` 挡脚本/外链后转 base64；上限 120KB
- 写入：`POST /api/words/:id/image` 生成并落库；`POST /api/ai/image` 只预览不落库；`DELETE /api/words/:id/image` 清除。`PUT /api/words/:id`、`POST /api/words` 也接受 `image`
- **AI 补齐会顺带补缺图**：`POST /api/words/:id/enrich` 在文字补齐后检查 `image`，缺就生成；已有图不覆盖。配图失败返回 `imageError`，文字结果已经落库，不回滚
- 展示：学习卡**背面**左侧大图（≤900px 宽时改成标题栏 52px 缩略图，避免挤掉内容）；自测答完后在反馈区右侧显示，听写的「看提示」里也会带图；管理页列表 22px 缩略图、编辑弹窗 132px 预览
- 管理页「AI 配图」只给 `image` 为空的词批量生成，确认后并发 2 个
- **不要**在 `/api/state` 之外塞整张图；`/api/overview` 不带 `image`

## 选中翻译

- 只在学习页生效：选中 `#card-wrap` 里的文字，`mouseup` / `touchend` 后弹浮层
- 走 `POST /api/ai/translate`，输入上限 300 字；英文→中文，中文→英文；前端按文本缓存最多 60 条
- 选中文字后不触发翻卡：卡片 click 里检查当前 selection，并用 `translateGuardUntil` 挡住双击后的那次 click
- 点浮层外、Esc、滚动、切视图、翻卡都会关闭；译文和错误都用 `textContent` 写入
- AI 未配置时只显示提示，不发请求；选中超长也只提示

## 单词校验

- `checkWords(cfg, words)` 判断拼写/存在性；接受英式美式、词形、短语、专有名词，拿不准判有效
- 单条新增在 `POST /api/words` 里先查 1 个，无效返回 400 `NOT_A_WORD`，前端弹表单内错误并给建议拼写
- 批量导入只查新词，每 40 个一批；无效词先剔除再 `importWords`，写进 `errors`
- 校验失败不阻塞：单条带 `warning` 原样添加，批量未校验部分原样导入
- 没配 AI 时只做基本格式检查，不假装能判断拼写

## 自测题库

- 表：`quiz_banks`（题库）+ `quiz_bank_words`（题库↔单词），单词删除或题库删除都会级联清理
- 管理页「自测题库」：新建 / 重命名 / 删除；“管理单词”里搜索全库单词加入或移除；题库只引用单词，不复制
- 单词列表每行有「＋题库」：`GET /api/words/:id/quiz-banks` 返回题库和 `member`，选中加入后直接调 `POST /api/quiz-banks/:id/words`；一个词可进多个题库
- 单词页支持多选：`S.wordPick` 存勾选 ID，`S.adminPageIds` 是本页全选范围；工具栏「加入自测题库」把多个 ID 一次 POST 进去，成功后 `clearWordPick()` 清空多选；已全在题库里的显示「已加入」
- 自测页模式栏：学习页只显示「全部/错题」，自测页多一个「自选模式」；`S.mode` 和 `S.quizMode` 分开记
- 自选模式：`GET /api/quiz?scope=bank&bank=<id>`，服务端取题库的 word_id 列表，复用 `makeQuiz` 的 custom 分支
- 「只测错的」等临时子集仍走 `scope=custom&only=<ids>`；「再来一轮」清空子集，回到当前模式/题库
- 题库为空或所选题库没了：`renderQuizDone` 给「去管理题库」入口；`loadQuizBanks` 会回退到第一个题库
- 持久化：`S.quizMode → wm.quizMode`，`S.quizBankId → wm.quizBank`，题库本身在数据库里

## 单词语音输入

- 新增 / 编辑单词弹窗的单词输入框旁有 🎤（`#word-mic`），用 Web Speech API 的 `SpeechRecognition` / `webkitSpeechRecognition` 把英文读进 word 字段
- 识别语言跟发音口音走（`ACCENT_LANG`，en-GB / en-US）；只取 final transcript，清掉标点、限制 60 字
- 关闭弹窗、保存、重新打开时 `stopWordSpeech()` 会 abort；识别错误给中文 toast；浏览器不支持时按钮置灰，点击提示换 Chrome
- 语音只是填词，保存时仍会走单词存在性校验

## LLM

- 配置在 `config.json` 或环境变量，**每次请求重新读取**（改完刷新页面即可）
- 出网只在 `llm.js` 的 `chat()`，全部要求 `response_format: json_object`
- **最重要的不变量：只补空字段，绝不覆盖用户手写内容**
- key 只在服务端，任何路由都不透传
- 模型输出一律当不可信数据：校验类型 → 截断长度 → 再入库

路由、提示词、错误码、stub 测法、加新能力的步骤，全部在 [docs/llm.md](docs/llm.md)。

## 前端结构（public/app.js）

单文件、无框架，全局状态对象 `S`：

| 字段 | 含义 |
|---|---|
| `deckId / decks / words / stats` | 当前词库与数据 |
| `queue / i / revealed / wrong` | 学习队列与进度 |
| `peek / reviewLog` | 学习页回看：正在看的旧卡下标、每张卡的评分记录 |
| `mastery / round / roundWrong` | 闯关 |
| `mode` | 学习模式：`all` / `wrong` |
| `quiz / quizSeen / quizWrong / quizScore` | 自测一轮的状态 |
| `quizMode / quizBankId / quizBanks` | 自测模式（all/wrong/bank）、选中的题库、题库列表 |
| `quizOnly` | 只测错的等临时子集 ID；为空时按 `quizMode` 出题 |
| `bankEditId / bankEditTitle / bankEditWords / bankPool / bankQuery` | 管理页题库编辑器的状态 |
| `quizHistory / quizPos / quizReview` | 自测回看：题目历史、当前下标、是否在回看 |
| `ai / wrongWords / overview` | AI 状态、全局错词、词库总览 |
| `wordQuery / wordPage`、`deckQuery / deckPage` | 管理页单词搜索/分页、词库页搜索/分页 |
| `adminTab / wordPick / adminPageIds` | 管理页当前 tab、多选单词 ID、本页全选范围 |
| `print / printBack` | 打印预览 |

主要渲染函数：`renderCard`（学习卡）、`renderQuiz`、`renderStats`、`renderAdmin`、`renderDecksPage`、`renderPrintSheet`。

视图通过 `switchView(name)` 切换，hash 路由：`#quiz` `#stats` `#admin` `#decks` `#print/deck/<id>` `#print/wrong`。

管理页用 `#admin-tabs` 分成 `words / banks / wrong / data` 四个 tab（`data-admin-panel` 对应面板），当前 tab 存 `wm.adminTab`；从自测页「管理题库」进来会切到 banks。

## 接口一览

```
GET  /api/state?deck=       GET  /api/queue?deck=&exclude=
GET  /api/overview          GET  /api/stats?deck=
POST /api/review            GET  /api/quiz?deck=&type=spell&scope=&bank=&exclude=&only=&word=
POST /api/quiz/answer       GET  /api/wrong
POST /api/words             PUT/DELETE /api/words/:id
POST /api/words/:id/enrich  POST /api/words/:id/reset
POST /api/words/:id/image   DELETE /api/words/:id/image
POST /api/ai/image          POST /api/ai/translate      POST /api/words/import      POST /api/wrong/clear
POST /api/decks   PATCH/DELETE /api/decks/:id   GET /api/decks/:id/words
POST /api/decks/:id/story   GET  /api/backup/export   POST /api/backup/import
GET  /api/quiz-banks        POST /api/quiz-banks      GET/PATCH/DELETE /api/quiz-banks/:id
GET  /api/words/:id/quiz-banks
POST /api/quiz-banks/:id/words   DELETE /api/quiz-banks/:id/words/:wordId
GET  /api/audio?w=&accent=uk|us
```

## 约定

- 文案统一中文，语气平实，不用感叹号堆情绪
- 新增字段先想清楚「空值语义」，AI 补词依赖「空 = 待补」
- 改表结构必须写迁移，且能对已有 `data/words.db` 平滑升级
- 打印走 `@media print`，页面里只保留 `#print-overlay`，别把新元素漏进去
- 学习页要求一屏不滚动：改布局后至少在 1440×900 / 1366×768 / 390×844 下量一次

## 测试

- 接口：`curl` 直接打，注意 AI 相关用**临时 `DB_PATH`**，不要在线上库上试
- UI：无头 Chrome 截图 + `--dump-dom` 断言，例如

```bash
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --headless=new --no-sandbox --disable-gpu --hide-scrollbars \
  --window-size=1340,1000 --virtual-time-budget=7000 \
  --screenshot=/tmp/shot.png "http://127.0.0.1:4610/#admin"
```

- 注意无头 Chrome 的窗口最小宽度是 500，模拟手机要用 390px 宽的 iframe
- 截图偶发「旧画面」，加 `--run-all-compositor-stages-before-draw` 或延时

## 已知坑

- `node:sqlite` 是实验特性，升级 Node 时先跑一遍冒烟
- 数据库是 WAL 模式，直接拷 `.db` 时最好连同 `-wal/-shm` 一起，或走「导出数据」
- 导入备份会覆盖数据库，代码里已做「先备份再替换 + 失败回滚」，别绕过
- 前端 `esc()` 必须用在所有模型/用户内容上，打印和卡片都在拼接 HTML
