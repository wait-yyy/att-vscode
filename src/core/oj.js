'use strict';

// 多 OJ 识别与解析：URL → 题目定位信息；爬取输入 → 抓取计划；各 OJ 提交页地址与语言映射。
// 纯函数，不依赖 vscode，可单测。

const OJ_META = {
  codeforces: { label: 'Codeforces', short: 'CF', autoSubmit: true },
  luogu: { label: '洛谷', short: 'LG', autoSubmit: true },
  atcoder: { label: 'AtCoder', short: 'AT', autoSubmit: true },
  nowcoder: { label: '牛客', short: 'NC', autoSubmit: true },
  vjudge: { label: 'VJudge', short: 'VJ', autoSubmit: false },
  qoj: { label: 'QOJ', short: 'QOJ', autoSubmit: true },
  hdu: { label: 'HDU', short: 'HDU', autoSubmit: true },
};

const OJ_ORDER = ['codeforces', 'luogu', 'atcoder', 'nowcoder', 'vjudge', 'qoj', 'hdu'];

function ojLabel(oj) {
  return (OJ_META[oj] && OJ_META[oj].label) || '其他';
}

function detectOjByUrl(url) {
  const text = String(url || '');
  if (!text) return null;
  if (/codeforces\.(?:com|ru)/i.test(text)) return 'codeforces';
  if (/luogu\.(?:com\.cn|com)/i.test(text)) return 'luogu';
  if (/atcoder\.jp/i.test(text)) return 'atcoder';
  if (/nowcoder\.com/i.test(text)) return 'nowcoder';
  if (/vjudge\.net/i.test(text)) return 'vjudge';
  if (/qoj\.ac/i.test(text)) return 'qoj';
  if (/acm\.hdu\.edu\.cn|hdu\.edu\.cn/i.test(text)) return 'hdu';
  return null;
}

function stripHash(url) {
  return String(url || '').replace(/#.*$/, '');
}

function firstMatch(text, regexes) {
  for (const re of regexes) {
    const m = re.exec(text);
    if (m) return m;
  }
  return null;
}

/**
 * 解析题目 URL → 定位信息。
 * @param {string} rawUrl
 * @returns {null | { oj: string, url: string, [key: string]: any }}
 */
function parseProblemUrl(rawUrl) {
  const url = stripHash(String(rawUrl || '').trim());
  if (!url) return null;
  let m;

  // ---- Codeforces ----
  if (/codeforces\.(?:com|ru)/i.test(url)) {
    m = /codeforces\.(?:com|ru)\/(contest|gym)\/(\d+)\/problem\/([A-Za-z0-9]+)/i.exec(url);
    if (m) {
      const kind = m[1].toLowerCase();
      return {
        oj: 'codeforces',
        url: `https://codeforces.com/${kind}/${m[2]}/problem/${m[3]}`,
        contestId: m[2],
        index: m[3].toUpperCase().replace(/^([A-Za-z]+)(\d*)$/, (_, a, b) => a.toUpperCase() + b),
        kind,
      };
    }
    m = /codeforces\.(?:com|ru)\/group\/([A-Za-z0-9]+)\/contest\/(\d+)\/problem\/([A-Za-z0-9]+)/i.exec(url);
    if (m) {
      return {
        oj: 'codeforces',
        url: `https://codeforces.com/group/${m[1]}/contest/${m[2]}/problem/${m[3]}`,
        contestId: m[2],
        index: m[3].toUpperCase(),
        kind: 'group',
        groupId: m[1],
      };
    }
    m = /codeforces\.(?:com|ru)\/problemset\/problem\/(\d+)\/([A-Za-z0-9]+)/i.exec(url);
    if (m) {
      return {
        oj: 'codeforces',
        url: `https://codeforces.com/problemset/problem/${m[1]}/${m[2]}`,
        contestId: m[1],
        index: m[2].toUpperCase(),
        kind: 'problemset',
      };
    }
    return null;
  }

  // ---- 洛谷 ----
  if (/luogu\.(?:com\.cn|com)/i.test(url)) {
    m = /luogu\.(?:com\.cn|com)\/problem\/([PU]?\d+)/i.exec(url);
    if (m) {
      const pid = m[1].toUpperCase();
      return { oj: 'luogu', url: `https://www.luogu.com.cn/problem/${pid}`, pid, prefix: pid[0], problemId: pid.replace(/^[PU]/, '') };
    }
    return null;
  }

  // ---- AtCoder ----
  if (/atcoder\.jp/i.test(url)) {
    m = /atcoder\.jp\/contests\/([^/?#]+)\/tasks\/([^/?#]+)/i.exec(url);
    if (m) {
      return { oj: 'atcoder', url: `https://atcoder.jp/contests/${m[1]}/tasks/${m[2]}`, contest: m[1], task: m[2], taskKey: m[2] };
    }
    return null;
  }

  // ---- 牛客 ----
  if (/nowcoder\.com/i.test(url)) {
    m = /nowcoder\.com\/acm\/problem\/(\d+)/i.exec(url);
    if (m) return { oj: 'nowcoder', url: `https://ac.nowcoder.com/acm/problem/${m[1]}`, problemId: m[1] };
    m = /nowcoder\.com\/acm\/contest\/(\d+)\/([A-Za-z0-9]+)/i.exec(url);
    if (m) {
      const index = m[2].toUpperCase();
      return { oj: 'nowcoder', url: `https://ac.nowcoder.com/acm/contest/${m[1]}/${index}`, contestId: m[1], index };
    }
    m = /nowcoder\.com\/acm\/problem\/\?.*?id=(\d+)/i.exec(url);
    if (m) return { oj: 'nowcoder', url: `https://ac.nowcoder.com/acm/problem/${m[1]}`, problemId: m[1] };
    return null;
  }

  // ---- VJudge ----
  if (/vjudge\.net/i.test(url)) {
    m = /vjudge\.net\/problem\/([A-Za-z0-9_.-]+)/i.exec(url);
    if (m) {
      const handle = m[1].replace(/[?#].*$/, '');
      return { oj: 'vjudge', url: `https://vjudge.net/problem/${handle}`, handle };
    }
    return null;
  }

  // ---- QOJ ----
  if (/qoj\.ac/i.test(url)) {
    m = /qoj\.ac\/problem\/(\d+)/i.exec(url);
    if (m) return { oj: 'qoj', url: `https://qoj.ac/problem/${m[1]}`, problemId: m[1] };
    m = /qoj\.ac\/contest\/(\d+)\/problem\/(\d+)/i.exec(url);
    if (m) return { oj: 'qoj', url: `https://qoj.ac/problem/${m[2]}`, problemId: m[2], contestId: m[1] };
    m = /qoj\.ac\/contest\/(\d+)\?[^#]*problem=(\d+)/i.exec(url);
    if (m) return { oj: 'qoj', url: `https://qoj.ac/problem/${m[2]}`, problemId: m[2], contestId: m[1] };
    return null;
  }

  // ---- HDU ----
  if (/hdu\.edu\.cn/i.test(url)) {
    m = /[?&]pid=(\d+)/i.exec(url);
    if (m) return { oj: 'hdu', url: `https://acm.hdu.edu.cn/showproblem.php?pid=${m[1]}`, pid: m[1] };
    m = /\/problem\/(\d+)/i.exec(url);
    if (m) return { oj: 'hdu', url: `https://acm.hdu.edu.cn/showproblem.php?pid=${m[1]}`, pid: m[1] };
    return null;
  }

  return null;
}

/**
 * 爬取输入解析：URL 或平台简写 → 抓取计划。
 * 返回值中 target 决定 crawl() 调用哪个爬虫。
 */
function parseCrawlInput(raw) {
  const text = String(raw == null ? '' : raw).trim();
  if (!text) return null;
  let m;

  // ---- 多 OJ 的 URL 解析（优先按 URL 精确识别单题 / 题单）----
  if (/^https?:\/\//i.test(text)) {
    const ref = parseProblemUrl(text);
    if (ref) {
      if (ref.oj === 'codeforces') return { target: 'cf-single', url: ref.url };
      if (ref.oj === 'atcoder') return { target: 'atcoder-single', url: ref.url, contest: ref.contest, task: ref.task };
      if (ref.oj === 'nowcoder') return { target: 'nc-single', url: ref.url };
      if (ref.oj === 'vjudge') return { target: 'vj-single', handle: ref.handle, url: ref.url };
      if (ref.oj === 'qoj') return { target: 'qoj-single', problemId: ref.problemId, url: ref.url, contestId: ref.contestId };
      if (ref.oj === 'hdu') return { target: 'hdu-single', pid: ref.pid, url: ref.url };
      if (ref.oj === 'luogu') return { target: 'lg-single', pid: ref.pid };
    }
    // Codeforces 团队比赛页（整场）
    if ((m = /codeforces\.(?:com|ru)\/group\/([A-Za-z0-9]+)\/contest\/(\d+)\/?(?:[?#].*)?$/i.exec(text))) {
      return { target: 'cf-group-contest', groupId: m[1], contestId: m[2] };
    }
    // Codeforces 比赛主页（整场）
    if ((m = /codeforces\.(?:com|ru)\/gym\/(\d+)\/?(?:[?#].*)?$/i.exec(text))) {
      return { target: 'cf-contest', contestId: m[1], gym: true };
    }
    if ((m = /codeforces\.(?:com|ru)\/contest\/(\d+)\/?(?:[?#].*)?$/i.exec(text))) {
      return { target: 'cf-contest', contestId: m[1] };
    }
    // AtCoder 比赛主页
    if ((m = /atcoder\.jp\/contests\/([^/?#]+)\/?(?:[?#].*)?$/i.exec(text))) {
      return { target: 'atcoder-contest', contest: m[1] };
    }
    // 牛客比赛主页（无题目序号，整场）
    if ((m = /nowcoder\.com\/acm\/contest\/(\d+)\/?(?:[?#].*)?$/i.exec(text))) {
      return { target: 'nc-contest', contestId: m[1] };
    }
    // 洛谷题单 / 训练
    if ((m = /luogu\.(?:com\.cn|com)\/(training|problemSet|list)\/(\d+)/i.exec(text))) {
      return { target: 'lg-set', psId: m[2], kind: m[1].toLowerCase() === 'training' ? 'training' : 'set' };
    }
    // QOJ 比赛页
    if ((m = /qoj\.ac\/contest\/(\d+)\/?(?:[?#].*)?$/i.exec(text))) {
      return { target: 'qoj-contest', contestId: m[1] };
    }
    // VJudge 比赛页
    if ((m = /vjudge\.net\/contest\/(\d+)/i.exec(text))) {
      return { target: 'vj-contest', contestId: m[1] };
    }
    // HDU 题单（Problem Set Vol）
    if ((m = /hdu\.edu\.cn\/[^\s]*[?&]vol=(\d+)/i.exec(text))) {
      return { target: 'hdu-volume', vol: m[1] };
    }
  }

  // ---- Codeforces 原有规则 ----
  if ((m = /codeforces\.(?:com|ru)\/(?:contest|gym|group\/[^/\s]+\/contest)\/\d+\/problem\/[A-Za-z0-9]+/i.exec(text))) {
    const ref = parseProblemUrl(text);
    return { target: 'cf-single', url: ref ? ref.url : `https://${m[0]}` };
  }
  if ((m = /codeforces\.(?:com|ru)\/problemset\/problem\/\d+\/[A-Za-z0-9]+/i.exec(text))) {
    const ref = parseProblemUrl(text);
    return { target: 'cf-single', url: ref ? ref.url : `https://${m[0]}` };
  }
  if ((m = /codeforces\.(?:com|ru)\/group\/([A-Za-z0-9]+)\/contest\/(\d+)/i.exec(text))) {
    return { target: 'cf-group-contest', groupId: m[1], contestId: m[2] };
  }
  if ((m = /codeforces\.(?:com|ru)\/(contest|gym)\/(\d+)/i.exec(text))) {
    return { target: 'cf-contest', contestId: m[2], ...(m[1].toLowerCase() === 'gym' ? { gym: true } : {}) };
  }
  if ((m = /luogu\.(?:com\.cn|com)\/problem\/([PU]?\d+)/i.exec(text))) {
    return { target: 'lg-single', pid: m[1].toUpperCase() };
  }
  if ((m = /luogu\.(?:com\.cn|com)\/(?:training|problemSet|list)\/(\d+)/i.exec(text))) {
    return { target: 'lg-set', psId: m[1], kind: 'set' };
  }

  // ---- 简写 ----
  if (/^cf:?\d+$/i.test(text)) return { target: 'cf-contest', contestId: text.replace(/\D/g, '') };
  if (/^ps:?\d+$/i.test(text)) return { target: 'lg-set', psId: text.replace(/\D/g, ''), kind: 'set' };
  if (/^\d+$/.test(text)) return { target: 'cf-contest', contestId: text };
  if (/^P\d+$/i.test(text)) return { target: 'lg-single', pid: text.toUpperCase() };
  // AtCoder：at:abc402 或 at:abc402_a
  if ((m = /^(?:at|atcoder):([a-z0-9_-]+)(?:\/([a-z0-9_-]+))?$/i.exec(text))) {
    const first = m[1].toLowerCase();
    if (m[2]) {
      const task = /^[a-z0-9_-]*_/.test(m[2]) ? m[2].toLowerCase() : `${first}_${m[2].toLowerCase()}`;
      return { target: 'atcoder-single', contest: first, task };
    }
    // at:abc402_a（题面 screen name）自动拆成 比赛 abc402 + 题目 abc402_a
    const underscore = first.indexOf('_');
    if (underscore > 0) return { target: 'atcoder-single', contest: first.slice(0, underscore), task: first };
    return { target: 'atcoder-contest', contest: first };
  }
  // 牛客：nc:16692（题库单题）/ nc:5657/A（比赛单题）/ ncc:16692（整场比赛）
  if ((m = /^ncc:(\d+)$/i.exec(text))) return { target: 'nc-contest', contestId: m[1] };
  if ((m = /^(?:nc|nowcoder):(\d+)(?:\/([A-Za-z0-9]+))?$/i.exec(text))) {
    if (m[2]) return { target: 'nc-single', url: `https://ac.nowcoder.com/acm/contest/${m[1]}/${m[2].toUpperCase()}` };
    return { target: 'nc-single', url: `https://ac.nowcoder.com/acm/problem/${m[1]}` };
  }
  // VJudge：vj:CodeForces-1A（单题）/ vjc:123（比赛）
  if ((m = /^vjc:(\d+)$/i.exec(text))) return { target: 'vj-contest', contestId: m[1] };
  if ((m = /^(?:vj|vjudge):([A-Za-z0-9_.]+-[A-Za-z0-9_]+)$/i.exec(text))) {
    return { target: 'vj-single', handle: m[1], url: `https://vjudge.net/problem/${m[1]}` };
  }
  // QOJ：qoj:9 或 q:9；qojc:123 比赛
  if ((m = /^(?:qoj|q):(\d+)$/i.exec(text))) return { target: 'qoj-single', problemId: m[1], url: `https://qoj.ac/problem/${m[1]}` };
  if ((m = /^qojc:(\d+)$/i.exec(text))) return { target: 'qoj-contest', contestId: m[1] };
  // HDU：hdu:1000（单题）/ hdu:vol:1 或 hduvol:1（题单 Vol）
  if ((m = /^(?:hdu:vol:|hduvol:)(\d+)$/i.exec(text))) return { target: 'hdu-volume', vol: m[1] };
  if ((m = /^hdu:?(\d+)$/i.exec(text))) return { target: 'hdu-single', pid: m[1], url: `https://acm.hdu.edu.cn/showproblem.php?pid=${m[1]}` };

  return null;
}

// 哪些抓取计划属于「题单 / 整场比赛」（返回 problems 数组）
const LIST_TARGETS = ['cf-contest', 'cf-group-contest', 'lg-set', 'atcoder-contest', 'nc-contest', 'vj-contest', 'qoj-contest', 'hdu-volume'];

/** 判断抓取计划是单题还是题单（比赛 / 训练 / 题单 / Vol）。 */
function isListPlan(plan) {
  return !!(plan && LIST_TARGETS.includes(plan.target));
}

/** 抓取计划对应的 OJ（用于取登录 Cookie）。 */
function planOj(plan) {
  if (!plan) return '';
  const map = {
    'cf-single': 'codeforces',
    'cf-contest': 'codeforces',
    'cf-group-contest': 'codeforces',
    'lg-single': 'luogu',
    'lg-set': 'luogu',
    'atcoder-single': 'atcoder',
    'atcoder-contest': 'atcoder',
    'nc-single': 'nowcoder',
    'nc-contest': 'nowcoder',
    'vj-single': 'vjudge',
    'vj-contest': 'vjudge',
    'qoj-single': 'qoj',
    'qoj-contest': 'qoj',
    'hdu-single': 'hdu',
    'hdu-volume': 'hdu',
  };
  return map[plan.target] || '';
}

/** 人类可读的抓取计划说明（用于进度标题）。 */
function describeCrawlPlan(plan) {
  if (!plan) return '';
  const map = {
    'cf-single': '正在抓取 Codeforces 题目…',
    'cf-contest': '正在抓取 Codeforces 整场比赛…',
    'cf-group-contest': '正在抓取 Codeforces 团队比赛…',
    'lg-single': '正在抓取洛谷题目…',
    'lg-set': '正在抓取洛谷题单…',
    'atcoder-single': '正在抓取 AtCoder 题目…',
    'atcoder-contest': '正在抓取 AtCoder 整场比赛…',
    'nc-single': '正在抓取牛客题目…',
    'vj-single': '正在抓取 VJudge 题目…',
    'qoj-single': '正在抓取 QOJ 题目…',
    'qoj-contest': '正在抓取 QOJ 整场比赛…',
    'hdu-single': '正在抓取 HDU 题目…',
    'nc-contest': '正在抓取牛客比赛题目列表…',
    'vj-contest': '正在抓取 VJudge 比赛题目列表…',
    'hdu-volume': '正在抓取 HDU 题单…',
  };
  return map[plan.target] || '正在抓取题目…';
}

/** 各 OJ 的「浏览器提交」页面地址（无 Cookie 时的半自动回退）。 */
function submitPageUrl(ref) {
  if (!ref || !ref.oj) return '';
  switch (ref.oj) {
    case 'codeforces': {
      if (ref.kind === 'gym') return `https://codeforces.com/gym/${ref.contestId}/submit`;
      if (ref.kind === 'group') return `https://codeforces.com/group/${ref.groupId}/contest/${ref.contestId}/submit`;
      return `https://codeforces.com/contest/${ref.contestId}/submit`;
    }
    case 'luogu':
      return `https://www.luogu.com.cn/problem/${ref.pid}#submit`;
    case 'atcoder':
      return `https://atcoder.jp/contests/${ref.contest}/submit?taskScreenName=${encodeURIComponent(ref.task)}`;
    case 'nowcoder':
      return ref.url;
    case 'vjudge':
      return ref.url;
    case 'qoj':
      return `https://qoj.ac/problem/${ref.problemId}`;
    case 'hdu':
      return `https://acm.hdu.edu.cn/submit.php?pid=${ref.pid}`;
    default:
      return ref.url || '';
  }
}

/** 题目在 OJ 上的展示名（用于提示与提交记录匹配）。 */
function problemToken(ref) {
  if (!ref) return '';
  switch (ref.oj) {
    case 'codeforces':
      return `${ref.contestId}${ref.index}`;
    case 'luogu':
      return ref.pid;
    case 'atcoder':
      return `${ref.contest}/${ref.task}`;
    case 'nowcoder':
      return ref.contestId ? `${ref.contestId}/${ref.index}` : ref.problemId;
    case 'vjudge':
      return ref.handle;
    case 'qoj':
      return ref.problemId;
    case 'hdu':
      return ref.pid;
    default:
      return '';
  }
}

// ===== 提交语言映射 =====

const LUOGU_LANG = { cpp: 28, c: 2, python: 7, java: 8 };
const HDU_LANG = { cpp: 1, c: 2, java: 6 };
const NOWCODER_LANG = {
  cpp: { id: '2', name: 'C++' },
  c: { id: '1', name: 'C' },
  python: { id: '11', name: 'Python 3' },
  java: { id: '4', name: 'Java' },
};

// 从页面下拉框中按关键字挑选语言（按优先级从前到后匹配）
const LANG_KEYWORDS = {
  codeforces: {
    cpp: ['GNU G++23', 'GNU G++20', 'GNU G++17', 'G++', 'C++'],
    c: ['GNU GCC C11', 'GNU GCC', 'C11', 'C (GCC'],
    python: ['Python 3', 'PyPy 3'],
    java: ['Java 21', 'Java 17', 'Java 11', 'Java 8'],
  },
  atcoder: {
    cpp: ['C++ 23 (gcc', 'C++ 20 (gcc', 'C++17 (GCC', 'C++ (GCC', 'C++'],
    c: ['C (gcc', 'C (Clang', 'C11'],
    python: ['Python (CPython', 'Python (PyPy', 'Python'],
    java: ['Java (OpenJDK', 'Java (Sun', 'Java'],
  },
  qoj: {
    cpp: ['C++ 23', 'C++ 20', 'C++ 17', 'C++ 14'],
    c: ['C 11', 'C 99'],
    python: ['Python 3 (CPython', 'Python 3 (PyPy', 'Python 3'],
    java: ['Java 21', 'Java 17', 'Java 11', 'Java 8'],
  },
};

const LOCAL_LANG_NAMES = { cpp: 'C++', c: 'C', python: 'Python', java: 'Java' };

/**
 * 提交用语言参数。
 * @param {string} oj
 * @param {string} language cpp|c|python|java
 * @returns {{ id?: string|number, name?: string, keywords?: string[], label: string } | null}
 */
function languageSpecFor(oj, language) {
  const lang = String(language || '').toLowerCase();
  if (!lang) return null;
  if (oj === 'luogu') {
    if (LUOGU_LANG[lang] == null) return null;
    return { id: LUOGU_LANG[lang], label: LOCAL_LANG_NAMES[lang] };
  }
  if (oj === 'hdu') {
    if (HDU_LANG[lang] == null) return null;
    return { id: HDU_LANG[lang], label: LOCAL_LANG_NAMES[lang] };
  }
  if (oj === 'nowcoder') {
    const spec = NOWCODER_LANG[lang];
    return spec ? { id: spec.id, name: spec.name, label: spec.name } : null;
  }
  if (LANG_KEYWORDS[oj]) {
    if (!LANG_KEYWORDS[oj][lang]) return null;
    return { keywords: LANG_KEYWORDS[oj][lang], label: LOCAL_LANG_NAMES[lang] };
  }
  return null;
}

/** 是否支持「Cookie 自动提交」（VJudge 目前仅半自动）。 */
function supportsAutoSubmit(oj) {
  return !!(OJ_META[oj] && OJ_META[oj].autoSubmit);
}

// ===== 公共：从 HTML <option> 里按关键字匹配语言 =====

/**
 * 解析 `<select>` 中的 `<option value="...">文本</option>` 列表。
 * @param {string} html
 * @param {string} selectName 选择器匹配：name="..." 或 id="..."（传子串）
 * @returns {{ value: string, text: string }[]}
 */
function parseSelectOptions(html, selectName) {
  const source = String(html || '');
  const selectRe = new RegExp(`<select[^>]*(?:name|id)\\s*=\\s*["']?[^"'>]*${selectName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^"'>]*["']?[^>]*>([\\s\\S]*?)</select>`, 'i');
  const m = selectRe.exec(source);
  if (!m) return [];
  return parseOptionsHtml(m[1]);
}

function parseOptionsHtml(inner) {
  const list = [];
  const re = /<option\b[^>]*\bvalue\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/option>/gi;
  let m;
  while ((m = re.exec(inner))) {
    const value = String(m[1] != null ? m[1] : m[2] != null ? m[2] : m[3] != null ? m[3] : '').trim();
    const text = m[4]
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/\s+/g, ' ')
      .trim();
    if (value) list.push({ value, text });
  }
  return list;
}

function pickOptionByKeywords(options, keywords) {
  if (!Array.isArray(options) || !options.length) return null;
  for (const kw of keywords || []) {
    const needle = String(kw).toLowerCase();
    const hit = options.find((opt) => String(opt.text).toLowerCase().includes(needle));
    if (hit) return hit;
  }
  return null;
}

module.exports = {
  OJ_META,
  OJ_ORDER,
  ojLabel,
  detectOjByUrl,
  parseProblemUrl,
  parseCrawlInput,
  isListPlan,
  planOj,
  LIST_TARGETS,
  describeCrawlPlan,
  submitPageUrl,
  problemToken,
  languageSpecFor,
  supportsAutoSubmit,
  parseSelectOptions,
  parseOptionsHtml,
  pickOptionByKeywords,
  LUOGU_LANG,
  HDU_LANG,
  NOWCODER_LANG,
  LANG_KEYWORDS,
};
