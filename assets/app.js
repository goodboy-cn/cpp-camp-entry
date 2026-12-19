(() => {
  'use strict';

  // =====================================================================
  // 数据由 data.js 提供（window.COURSE）
  // =====================================================================
  const DATA = window.COURSE || {};
  const CHAPTERS = DATA.chapters || [];
  const LEVELS = DATA.levels || [];
  const QUESTIONS = DATA.questions || [];
  const CODING = DATA.coding || [];
  const REVIEWS = DATA.reviews || [];
  const PLACEMENT_BANDS = DATA.placementBands || [];

  const CHAPTER_BY_ID = new Map(CHAPTERS.map(c => [c.id, c]));
  const LEVEL_BY_ID = new Map(LEVELS.map(l => [l.id, l]));
  const LEVEL_INDEX = new Map(LEVELS.map((l, i) => [l.id, i]));
  const CHAPTER_INDEX = new Map(CHAPTERS.map((c, i) => [c.id, i]));

  // =====================================================================
  // 基础工具
  // =====================================================================
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const pad2 = n => String(n).padStart(2, '0');
  const letter = i => String.fromCharCode(65 + i);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));

  function inlineMd(text) {
    return esc(text).replace(/`([^`]+)`/g, '<code class="inline-code">$1</code>');
  }

  const CPP_KEYWORDS = new Set([
    'int', 'long', 'double', 'char', 'bool', 'string', 'if', 'else', 'for', 'while',
    'return', 'break', 'continue', 'true', 'false', 'void', 'using', 'namespace', 'include',
    'const', 'cin', 'cout', 'cin', 'endl'
  ]);
  const CPP_FUNCTIONS = new Set(['main', 'fact', 'square', 'isPrime', 'gcd', 'setprecision', 'fixed', 'size']);

  function highlightCpp(code) {
    const raw = String(code ?? '');
    const re = /(\/\/[^\n]*)|("(?:[^"\\\n]|\\.)*")|('(?:\\.|[^'\\\n])*')|(\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_]\w*\b)/g;
    let out = '';
    let last = 0;
    for (const m of raw.matchAll(re)) {
      out += esc(raw.slice(last, m.index));
      const tok = m[0];
      let cls = '';
      if (m[1]) cls = 'tok-cm';
      else if (m[2] || m[3]) cls = 'tok-str';
      else if (m[4]) cls = 'tok-num';
      else if (CPP_KEYWORDS.has(tok)) cls = 'tok-kw';
      else if (CPP_FUNCTIONS.has(tok)) cls = 'tok-fn';
      out += cls ? `<span class="${cls}">${esc(tok)}</span>` : esc(tok);
      last = m.index + tok.length;
    }
    out += esc(raw.slice(last));
    return out;
  }

  function localDateKey(d = new Date()) {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }
  function todayKey() { return localDateKey(new Date()); }

  function startOfWeekDate(now = new Date()) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return d;
  }

  function timeAgo(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return '';
    const now = new Date();
    const today0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const that0 = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const dd = Math.round((today0 - that0) / 86400000);
    const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    if (dd === 0) {
      const mins = Math.floor((now - d) / 60000);
      if (mins < 1) return '刚刚';
      if (mins < 60) return `${mins} 分钟前`;
      return `今天 ${hm}`;
    }
    if (dd === 1) return `昨天 ${hm}`;
    if (dd > 1 && dd < 7) return `${dd} 天前`;
    return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
  }

  function toast(message) {
    const el = $('#toast');
    el.textContent = message;
    el.classList.add('is-show');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => el.classList.remove('is-show'), 3000);
  }

  async function api(path, payload) {
    const options = { cache: 'no-store' };
    if (payload !== undefined) {
      options.method = 'POST';
      options.headers = { 'Content-Type': 'application/json' };
      options.body = JSON.stringify(payload);
    }
    const res = await fetch('/api' + path, options);
    if (res.status === 401) {
      location.href = '/login.html';
      throw new Error('请先输入口令。');
    }
    let data;
    try { data = await res.json(); } catch { throw new Error('服务器返回的内容看不懂。'); }
    if (!res.ok) throw new Error(data.message || '请求失败');
    return data;
  }

  // =====================================================================
  // 全局状态（来自本机 server）
  // =====================================================================
  let state = null;
  let myRole = 'student';
  let me = { username: '', name: '', role: 'student' };
  let coachLearners = null;
  let coachSelected = null;
  let coachLoading = false;
  let coachError = '';
  let currentRoute = null;
  let draftTimer = null;
  let draftPending = null;

  function isSolved(id) { return !!(state.levels[id] && state.levels[id].solved); }
  function nextLevelObj() { return LEVELS.find(l => !isSolved(l.id)) || null; }
  function completedCount() { return LEVELS.filter(l => isSolved(l.id)).length; }
  function levelLabel(id) {
    const lv = LEVEL_BY_ID.get(id);
    if (!lv) return '';
    const ch = CHAPTER_BY_ID.get(lv.chapter);
    return `第 ${ch.n} 章 · 第 ${ch.levels.indexOf(id) + 1} 关`;
  }
  function levelShortName(id) {
    const lv = LEVEL_BY_ID.get(id);
    return lv ? lv.title : '';
  }

  function getActiveDaysSet() {
    const set = new Set();
    for (const [k, v] of Object.entries(state.days || {})) {
      if (Number(v) > 0) set.add(k);
    }
    for (const ev of state.events || []) {
      if (['submit', 'run', 'hint', 'solution'].includes(ev.type)) {
        const d = new Date(ev.at);
        if (!isNaN(d)) set.add(localDateKey(d));
      }
    }
    return set;
  }

  function getStats() {
    const completedLevels = LEVELS.filter(l => isSolved(l.id));
    const solved = completedLevels.length;
    const clean = completedLevels.filter(l => state.levels[l.id] && state.levels[l.id].clean).length;
    const active = getActiveDaysSet();
    const now = new Date();
    const weekStart = startOfWeekDate(now);
    const keys = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(weekStart);
      d.setDate(weekStart.getDate() + i);
      keys.push(localDateKey(d));
    }
    const weekKeySet = new Set(keys);
    let weekSeconds = 0;
    for (const k of keys) weekSeconds += Number(state.days && state.days[k] || 0);
    const weekActive = keys.filter(k => active.has(k)).length;
    const events = state.events || [];
    const weekSubmits = events.filter(e => e.type === 'submit' && weekKeySet.has(localDateKey(new Date(e.at)))).length;
    const totalSubmits = events.filter(e => e.type === 'submit').length;
    let streak = 0;
    const cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (!active.has(localDateKey(cursor))) cursor.setDate(cursor.getDate() - 1);
    while (active.has(localDateKey(cursor))) {
      streak++;
      cursor.setDate(cursor.getDate() - 1);
    }
    return {
      solved, clean, active, keys, weekKeySet,
      weekActive,
      weekMinutes: weekSeconds > 0 ? Math.max(1, Math.round(weekSeconds / 60)) : 0,
      weekSubmits, totalSubmits, streak, completedLevels, now,
    };
  }

  // =====================================================================
  // 路由
  // =====================================================================
  const ROUTES = {
    home: { page: 'page-home', crumb: '今日训练' },
    map: { page: 'page-map', crumb: '语法地图' },
    test: { page: 'page-test', crumb: '摸底测试' },
    review: { page: 'page-review', crumb: '复习热身' },
    coach: { page: 'page-coach', crumb: '教练看板' },
  };

  function parseHash() {
    const raw = (location.hash || '#/home').replace(/^#\/?/, '');
    const parts = raw.split('/').filter(Boolean);
    if (parts[0] === 'level') {
      const id = decodeURIComponent(parts[1] || '');
      if (LEVEL_BY_ID.has(id)) return { name: 'level', id };
      return { name: 'home' };
    }
    if (ROUTES[parts[0]]) return { name: parts[0] };
    return { name: 'home' };
  }

  function route() {
    if (!state && myRole !== 'coach') return;
    flushDraft();
    let r = parseHash();
    // 两个身份互不串门：学生进不了教练端，教练也不进入学员页面。
    if (myRole === 'coach' && r.name !== 'coach') {
      if (location.hash !== '#/coach') history.replaceState(null, '', '#/coach');
      r = { name: 'coach' };
    } else if (r.name === 'coach' && myRole !== 'coach') {
      if (location.hash !== '#/home') history.replaceState(null, '', '#/home');
      r = { name: 'home' };
    }
    currentRoute = r;
    const meta = r.name === 'level'
      ? { page: 'page-level', crumb: `第 ${pad2(LEVEL_INDEX.get(r.id) + 1)} 关` }
      : ROUTES[r.name];
    $$('.page').forEach(p => p.classList.toggle('is-active', p.id === meta.page));

    const navKey = r.name === 'level' ? 'map' : r.name;
    $$('.nav-item[data-nav]').forEach(a => {
      const active = a.dataset.nav === navKey;
      a.classList.toggle('is-active', active);
      if (active) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    const isCoach = r.name === 'coach';
    $('#crumb-root').textContent = isCoach ? '教练端' : '学生端';
    $('#crumb-current').textContent = meta.crumb;
    const mode = $('#mode-switch');
    if (isCoach) mode.innerHTML = '← 回学生端';
    else mode.innerHTML = '教练看板 <span aria-hidden="true">→</span>';
    mode.setAttribute('href', isCoach ? '#/home' : '#/coach');
    document.body.dataset.route = r.name;
    document.title = (r.name === 'level' ? `${levelShortName(r.id)} · ${meta.crumb}` : meta.crumb) + ' · C++ 冲关营';

    if (r.name === 'home') renderHome();
    else if (r.name === 'map') renderMap();
    else if (r.name === 'level') renderLevelPage(r.id);
    else if (r.name === 'test') renderTest();
    else if (r.name === 'coach') renderCoach();
    window.scrollTo(0, 0);
  }

  // =====================================================================
  // 首页
  // =====================================================================
  function weekChartHtml(stats) {
    const labels = ['一', '二', '三', '四', '五', '六', '日'];
    const today = todayKey();
    const parts = stats.keys.map((k, i) => {
      const sec = Number(state.days && state.days[k] || 0);
      const has = stats.active.has(k);
      const min = sec / 60;
      const h = has ? Math.max(5, Math.min(26, Math.round(5 + Math.sqrt(Math.max(1, min)) * 3.2))) : 3;
      return `<div class="week-day ${has ? 'has' : ''} ${k === today ? 'is-today' : ''}" style="--h:${h}px" title="${min ? Math.round(min) + ' 分钟' : ''}"><span class="bar"></span>${labels[i]}</div>`;
    }).join('');
    return `<div class="week-chart" aria-hidden="true">${parts}</div>`;
  }

  function renderHome() {
    const stats = getStats();
    const next = nextLevelObj();
    const root = $('#home-root');
    if (!root) return;
    const countText = `已通关 ${stats.solved} / ${LEVELS.length}`;

    let hero = '';
    if (next) {
      const ch = CHAPTER_BY_ID.get(next.chapter);
      const idx = LEVEL_INDEX.get(next.id);
      const inCh = ch.levels.indexOf(next.id) + 1;
      const sample = (next.teach.find(b => typeof b.code === 'string') || {}).code || '';
      const snippet = sample.split('\n').slice(0, 9).join('\n') + (sample.split('\n').length > 9 ? '\n// ……' : '');
      hero = `
        <div class="hero-grid">
          <article class="hero-card">
            <div class="hero-ghost" aria-hidden="true">${pad2(idx + 1)}</div>
            <div class="hero-meta">
              <span class="level-tag">${ch.n} 章 · 第 ${inCh} 关</span>
              <span class="meta-plain">${esc(ch.name)} · ${next.minutes} 分钟</span>
            </div>
            <h2 class="hero-title">${esc(next.title)}</h2>
            <p class="hero-tagline">${esc(next.brief)}</p>
            <p class="hero-desc">${inlineMd(next.statement)}</p>
            <div class="hero-actions">
              <a class="btn btn-primary" href="#/level/${next.id}">${stats.solved ? '继续这一关' : '从这一关开始'} <span aria-hidden="true">→</span></a>
              <a class="btn btn-ghost" href="#/map">看完整地图</a>
            </div>
            <div class="hero-progress">
              <span>基础语法</span>
              <div class="bar" aria-hidden="true"><span style="width:${Math.round(stats.solved / LEVELS.length * 100)}%"></span></div>
              <b>${countText}</b>
            </div>
          </article>
          <aside class="code-window" aria-label="本关示例代码">
            <div class="code-head">
              <span class="win-dot"></span><span class="win-dot"></span><span class="win-dot"></span>
              <span class="file">example.cpp</span>
            </div>
            <pre><code>${highlightCpp(snippet)}</code></pre>
            <div class="code-foot"><span>本关的示例代码</span><span class="out">先看懂，再自己写</span></div>
          </aside>
        </div>`;
    } else {
      hero = `
        <div class="hero-grid">
          <article class="hero-card">
            <div class="hero-ghost" aria-hidden="true">完</div>
            <div class="hero-meta"><span class="level-tag">22 / 22</span><span class="meta-plain">基础语法 · 全部通过</span></div>
            <h2 class="hero-title">全部通关！</h2>
            <p class="hero-tagline">六章 22 关，已经全部通过。</p>
            <p class="hero-desc">可以回到语法地图，挑几关用提示通过的再写一遍；也可以去教练看板看看自己的记录。</p>
            <div class="hero-actions"><a class="btn btn-primary" href="#/map">回到语法地图</a><a class="btn btn-ghost" href="#/coach">看学习看板</a></div>
          </article>
          <aside class="code-window" aria-label="通关提示">
            <div class="code-head"><span class="win-dot"></span><span class="win-dot"></span><span class="win-dot"></span><span class="file">next.cpp</span></div>
            <pre><code><span class="tok-cm">// 学完语法，接下来可以做什么？</span>
<span class="tok-cm">// 1. 把每一步都用快捷键写一遍</span>
<span class="tok-cm">// 2. 从「基础语法」走向真正的算法</span>
<span class="tok-kw">int</span> main() {
    <span class="tok-kw">return</span> <span class="tok-num">0</span>;
}</code></pre>
            <div class="code-foot"><span>后面的路还长</span><span class="out">保持手感</span></div>
          </aside>
        </div>`;
    }

    const submits = (state.events || []).filter(e => e.type === 'submit').slice(-3).reverse();
    const recentHtml = submits.length ? submits.map(e => {
      const title = levelShortName(e.level) || '未知关卡';
      const sub = e.compile ? '编译没有通过' : `测试点 ${e.passed || 0} / ${e.total || 0}`;
      return `<a class="home-recent-item" href="#/level/${e.level}"><strong>${e.ok ? '通过' : '没通过'} · ${esc(title)}</strong><span>${timeAgo(e.at)} · ${sub}</span></a>`;
    }).join('') : `<div class="empty-note">还没有提交记录。第一次提交会出现在这里。</div>`;

    const moduleTiles = CHAPTERS.map(ch => {
      const done = ch.levels.filter(id => isSolved(id)).length;
      const pct = Math.round(done / ch.levels.length * 100);
      return `<a class="stage-tile tone-${ch.id}" href="#/map">
        <span class="stage-top"><span class="stage-code">第 ${ch.n} 章</span><span class="stage-count">${done} / ${ch.levels.length}</span></span>
        <span class="stage-name">${esc(ch.name)}</span>
        <span class="stage-bar" aria-hidden="true"><span style="width:${pct}%"></span></span>
      </a>`;
    }).join('');

    const weekWord = stats.weekActive > 0 ? `${stats.weekActive} 天在学${stats.weekMinutes ? ` · ${stats.weekMinutes} 分钟` : ''}` : '这个星期还没开始';
    const heading = next ? (stats.solved === 0 ? '今天，从第一关开始。' : '今天，接着闯关。') : '22 关，全部通关。';
    const planCard = next ? `
        <section class="info-card" aria-labelledby="plan-h">
          <div class="info-head"><h3 id="plan-h">这一关怎么学</h3><span class="small">大约 ${next.minutes} 分钟</span></div>
          <ul class="plan-list">
            <li><span class="plan-mark" style="color:var(--ink);border-color:var(--line-strong);font-family:var(--display);font-size:9px">1</span><span><span class="plan-title">读题：输入、输出、样例看明白</span><small>先弄清题目要做什么</small></span></li>
            <li><span class="plan-mark" style="color:var(--ink);border-color:var(--line-strong);font-family:var(--display);font-size:9px">2</span><span><span class="plan-title">看讲解：跟着示例代码走一遍</span><small>每段话都说的是这一步在干嘛</small></span></li>
            <li><span class="plan-mark" style="color:var(--ink);border-color:var(--line-strong);font-family:var(--display);font-size:9px">3</span><span><span class="plan-title">自己写：在代码框里写完，运行 → 提交</span><small>全部测试点通过，这一关就过了</small></span></li>
          </ul>
        </section>` : `
        <section class="info-card" aria-labelledby="plan-h">
          <div class="info-head"><h3 id="plan-h">接下来</h3></div>
          <p style="margin:0;color:var(--ink-2);font-size:13px;line-height:1.8">六章 22 关已经全部通过。可以回到语法地图，把用过提示的关卡再写一遍；也可以让教练在教练看板看看记录。</p>
        </section>`;

    root.innerHTML = `
      <div class="home-head">
        <div>
          <div class="eyebrow">WELCOME BACK · 基础语法 · 一题一关</div>
          <h1 class="page-title">${heading}</h1>
        </div>
        <div class="streak-chip">${stats.streak > 0 ? `连续学习 ${stats.streak} 天 · ` : ''}${countText}</div>
      </div>
      ${hero}
      <div class="home-grid">
        ${planCard}

        <section class="info-card" aria-labelledby="recent-h">
          <div class="info-head"><h3 id="recent-h">最近提交</h3><span class="small">${submits.length ? '最近 ' + submits.length + ' 次' : ''}</span></div>
          <div class="home-stack">${recentHtml}</div>
        </section>

        <section class="info-card week-card" aria-labelledby="week-h">
          <div class="info-head"><h3 id="week-h">本周节奏</h3><span class="small">周一到周日</span></div>
          <div class="week-number"><strong>${stats.weekActive}</strong><span>${weekWord}</span></div>
          ${weekChartHtml(stats)}
          <div style="color:var(--muted);font-size:10.5px;line-height:1.55">${stats.streak > 0 ? `已经连续学习 ${stats.streak} 天` : '每天 10 分钟，也算开始'}</div>
        </section>
      </div>

      <section class="home-modules" aria-label="六章进度">
        <div class="home-modules-head">
          <h3>基础语法 · 六章进度</h3>
          <a class="text-link" href="#/map">看全部 22 关 →</a>
        </div>
        ${moduleTiles}
      </section>
      <p class="home-foot">进度、代码草稿和看板数据都保存在这台电脑上（data/learners/）。数据只存这台电脑，不会上传。</p>
    `;
  }

  // =====================================================================
  // 语法地图
  // =====================================================================
  function renderMap() {
    const stats = getStats();
    const next = nextLevelObj();
    const root = $('#map-root');
    if (!root) return;
    const pct = Math.round(stats.solved / LEVELS.length * 100);
    const modulesHtml = CHAPTERS.map(ch => {
      const done = ch.levels.filter(id => isSolved(id)).length;
      const cards = ch.levels.map(id => {
        const lv = LEVEL_BY_ID.get(id);
        const idx = LEVEL_INDEX.get(id);
        const isDone = isSolved(id);
        const isCurrent = next && next.id === id;
        let cls = 'is-upcoming';
        let stateHtml = '<span class="lesson-state">待挑战</span>';
        if (isDone) {
          cls = 'is-done';
          stateHtml = '<span class="lesson-state"><svg class="icon" aria-hidden="true"><use href="#i-check"></use></svg>已完成</span>';
        } else if (isCurrent) {
          cls = 'is-current';
          stateHtml = '<span class="lesson-state">正在学 →</span>';
        }
        const stars = '●'.repeat(lv.difficulty) + '○'.repeat(4 - lv.difficulty);
        return `<button type="button" class="lesson-card ${cls} tone-${ch.id}" data-level="${id}">
          <span class="lesson-no">${pad2(idx + 1)}</span>
          ${stateHtml}
          <h3>${esc(lv.title)}</h3>
          <span class="lesson-meta">${stars} · ${lv.minutes} 分钟</span>
        </button>`;
      }).join('');
      return `<section class="module tone-${ch.id}" aria-labelledby="mod-${ch.id}">
        <header class="module-head">
          <span class="module-code" aria-hidden="true">${pad2(ch.n)}</span>
          <div class="module-title-wrap">
            <h2 id="mod-${ch.id}">${esc(ch.name)}<span>第 ${ch.n} 章 · ${ch.levels.length} 关</span></h2>
            <p>${esc(ch.desc)}</p>
          </div>
          <div class="module-progress"><b>${done}</b> / ${ch.levels.length}</div>
        </header>
        <div class="lesson-grid">${cards}</div>
      </section>`;
    }).join('');
    root.innerHTML = `
      <div class="map-top">
        <div>
          <div class="eyebrow">CURRICULUM · 基础语法</div>
          <h1 class="page-title">语法地图</h1>
          <p class="lede">6 章 · 22 关，一题一关。每关先讲明白，再自己写，运行通过才算过关。</p>
        </div>
        <div class="progress-dial" id="map-dial" role="img" aria-label="已通关 ${stats.solved} / ${LEVELS.length} 关" style="--p:${pct}">
          <div class="dial-inner"><strong>${stats.solved}</strong><span>/ ${LEVELS.length} 关</span></div>
        </div>
      </div>
      <div class="map-legend" aria-label="图例">
        <span class="legend-item"><span class="legend-dot done"></span>已完成</span>
        <span class="legend-item"><span class="legend-dot now"></span>正在学</span>
        <span class="legend-item"><span class="legend-dot locked"></span>待挑战</span>
        <span class="legend-item" style="margin-left:auto">所有关卡都可以点开</span>
      </div>
      <div id="map-modules">${modulesHtml}</div>
      <p class="map-next-note"><b>怎么过关？</b> 读题 → 看讲解 → 在代码框里写 → 先「运行代码」看输出，再「提交评测」。全部测试点通过，这一关就记成「已完成」。卡住了可以看提示，也可以点「这里没懂」留一句话给教练。</p>
      <p class="page-footer-note">${next ? `当前推荐：${levelLabel(next.id)}「${esc(next.title)}」。` : '22 关全部通过。'}</p>
    `;
  }

  // =====================================================================
  // 关卡页
  // =====================================================================
  function gutterFor(code) {
    const n = String(code).split('\n').length;
    const arr = [];
    for (let i = 1; i <= n; i++) arr.push(String(i));
    return arr.join('\n');
  }

  function teachHtml(lv) {
    return lv.teach.map(block => {
      if (typeof block.p === 'string') return `<p>${inlineMd(block.p)}</p>`;
      if (typeof block.code === 'string') {
        return `<div class="teach-code"><div class="code-panel">
          <div class="code-head"><span class="win-dot"></span><span class="win-dot"></span><span class="win-dot"></span><span class="file">示例</span></div>
          <pre><code>${highlightCpp(block.code)}</code></pre>
        </div></div>`;
      }
      if (typeof block.tip === 'string') return `<div class="teach-tip"><b>小提示</b>${inlineMd(block.tip)}</div>`;
      return '';
    }).join('');
  }

  function questionBlockHtml(lv) {
    const qs = (state.questions || []).filter(q => q.level === lv.id).slice(-2);
    const list = qs.map(q => `
      <div class="qa-bubble">
        <div class="qa-meta">你留下的问题 · ${timeAgo(q.at)}</div>
        <p>${esc(q.text)}</p>
      </div>
      ${q.reply ? `<div class="qa-bubble is-reply"><div class="qa-meta">教练的回复</div><p>${esc(q.reply)}</p></div>` : ''}
    `).join('');
    return `
      <section class="help-card ask-card" id="ask-card">
        <h3>这里没懂？给教练留一句</h3>
        <p>把卡住的地方写下来。他会在教练看板看到，回复也会出现在这里。</p>
        ${list}
        <button class="btn btn-ghost btn-sm" type="button" data-action="ask-toggle">写一句</button>
        <form id="ask-form" hidden>
          <label class="sr-only" for="ask-text">你卡在哪儿了</label>
          <textarea id="ask-text" placeholder="比如：为什么 sum 要写在循环外面？"></textarea>
          <div class="ask-actions">
            <button class="btn btn-primary btn-sm" type="submit">发送</button>
            <button class="text-link" type="button" data-action="ask-cancel">取消</button>
          </div>
        </form>
      </section>`;
  }

  function renderLevelPage(lid) {
    const lv = LEVEL_BY_ID.get(lid);
    if (!lv) return;
    const ch = CHAPTER_BY_ID.get(lv.chapter);
    const inCh = ch.levels.indexOf(lid) + 1;
    const idx = LEVEL_INDEX.get(lid);
    const rec = state.levels[lid] || {};
    const solved = !!rec.solved;
    const code = Object.prototype.hasOwnProperty.call(state.drafts || {}, lid) ? state.drafts[lid] : lv.starter;
    const hintCount = Math.min(lv.hints.length, rec.hints || 0);
    const solutionSeen = !!rec.solution_seen;
    const prev = idx > 0 ? LEVELS[idx - 1] : null;
    const next = idx < LEVELS.length - 1 ? LEVELS[idx + 1] : null;
    const root = $('#level-root');
    if (!root) return;

    const miniList = ch.levels.map(id => {
      const l = LEVEL_BY_ID.get(id);
      const cls = id === lid ? 'is-here' : (isSolved(id) ? 'is-passed' : '');
      const dot = isSolved(id) ? '✓' : (id === lid ? '●' : (ch.levels.indexOf(id) + 1));
      return `<li><a class="${cls}" href="#/level/${id}"><span class="mini-dot" aria-hidden="true">${dot}</span>${esc(l.title)}</a></li>`;
    }).join('');

    const hintsHtml = lv.hints.slice(0, hintCount).map((h, i) =>
      `<li><b>提示 ${i + 1}：</b>${inlineMd(h)}</li>`).join('');

    root.innerHTML = `
      <div class="level-back-row">
        <a class="back-link" href="#/map">← 返回语法地图</a>
        <a class="level-chapter-line" href="#/map" style="text-decoration:none">第 ${ch.n} 章 · ${esc(ch.name)} · 共 ${ch.levels.length} 关</a>
      </div>
      <header class="lesson-head level-head">
        <div class="eyebrow">第 ${pad2(ch.n)} 章 · 第 ${inCh} 关</div>
        <h1 class="page-title" id="level-heading">${esc(lv.title)}</h1>
        <p class="lede">${inlineMd(lv.brief)}</p>
        <div class="lesson-meta-row">
          <span class="meta-chip">难度 ${'●'.repeat(lv.difficulty)}${'○'.repeat(4 - lv.difficulty)}</span>
          <span class="meta-chip"><svg class="icon" aria-hidden="true"><use href="#i-clock"></use></svg>${lv.minutes} 分钟</span>
          <span class="meta-chip">全课程第 ${idx + 1} / ${LEVELS.length} 关</span>
          <span class="level-solved-chip" id="level-solved-chip" ${solved ? '' : 'hidden'}>已通过</span>
        </div>
      </header>

      <div class="lesson-layout">
        <article class="lesson-main">
          <section class="problem-card" aria-labelledby="problem-heading">
            <span class="problem-kicker">题目</span>
            <h2 id="problem-heading">${esc(lv.title)}</h2>
            <p class="problem-statement">${inlineMd(lv.statement)}</p>
            <div class="problem-format">
              <div class="format-box"><b>输入</b><span>${inlineMd(lv.input)}</span></div>
              <div class="format-box"><b>输出</b><span>${inlineMd(lv.output)}</span></div>
            </div>
            <div class="sample-pair">
              <div class="sample-box"><span>样例输入</span><code>${esc(lv.sample_in || '（没有输入）')}</code></div>
              <div class="sample-box"><span>样例输出</span><code>${esc(lv.sample_out)}</code></div>
            </div>
            ${lv.sample_note ? `<p class="sample-note">样例解释：${inlineMd(lv.sample_note)}</p>` : ''}
          </section>

          <h2>一步一步讲明白</h2>
          ${teachHtml(lv)}

          <section class="workbench" id="workbench" aria-labelledby="workbench-h">
            <div class="workbench-head">
              <div>
                <h2 id="workbench-h">轮到你写</h2>
                <p>写完后先点「运行代码」看看输出，再点「提交评测」过关。</p>
              </div>
            </div>
            <div class="editor-shell">
              <div class="editor-bar">
                <span class="win-dot"></span><span class="win-dot"></span><span class="win-dot"></span>
                <span class="file">main.cpp</span>
                <div class="editor-tools"><button type="button" class="editor-reset" data-action="reset-code">恢复初始代码</button></div>
              </div>
              <div class="editor-body">
                <pre class="editor-gutter" id="editor-gutter" aria-hidden="true">${gutterFor(code)}</pre>
                <textarea class="code-editor" id="code-editor" spellcheck="false" autocomplete="off" autocorrect="off" autocapitalize="off" wrap="off" aria-label="代码编辑器">${esc(code)}</textarea>
              </div>
            </div>

            <div class="run-inputs">
              <label class="form-label" for="stdin-input">运行输入 <span>${lv.sample_in ? '默认填好的是样例输入，可以改' : '这道题没有输入，留空就行'}</span></label>
              <textarea class="stdin-input" id="stdin-input" rows="2" spellcheck="false" autocomplete="off" aria-label="运行输入" placeholder="${lv.sample_in ? '' : '这道题没有输入，留空就行'}">${esc(lv.sample_in)}</textarea>
            </div>

            <div class="run-row">
              <button class="btn btn-primary" type="button" data-action="run" id="run-btn">▷ 运行代码</button>
              <button class="btn btn-dark" type="button" data-action="submit" id="submit-btn">提交评测</button>
              <span class="run-status" id="run-status" aria-live="polite">还没有运行</span>
            </div>

            <div class="terminal" aria-label="运行结果">
              <div class="terminal-head"><span>运行结果</span><span id="terminal-meta">等待运行</span></div>
              <pre class="terminal-out is-placeholder" id="terminal-out" aria-live="polite">点一下「运行代码」，这里会显示输出。</pre>
            </div>
            <div class="judge-area" id="judge-area" aria-live="polite"></div>
          </section>

          <div class="help-stack">
            <section class="help-card" id="hints-card">
              <h3>卡住了？先看提示</h3>
              <p>提示是一句一句给的，不会一下子把答案倒出来。</p>
              <ul class="hint-list ${hintCount ? 'is-shown' : ''}" id="hint-list">${hintsHtml}</ul>
              <div class="help-actions" style="margin-top:8px">
                <button class="btn btn-ghost btn-sm" type="button" data-action="hint" id="hint-btn" ${hintCount >= lv.hints.length ? 'disabled' : ''}>${hintCount >= lv.hints.length ? '提示已经看完了' : `看提示（${hintCount}/${lv.hints.length}）`}</button>
              </div>
            </section>

            <section class="help-card">
              <h3>看完还是没思路？</h3>
              <p>可以看参考代码，但最好先自己试一遍。看过了也还会记在记录里，不丢人。</p>
              <div class="help-actions">
                <button class="btn btn-ghost btn-sm" type="button" data-action="solution" id="solution-btn" ${solutionSeen ? 'disabled' : ''}>${solutionSeen ? '参考代码已展开' : '看参考代码'}</button>
              </div>
              <div class="reference-wrap" id="solution-wrap" ${solutionSeen ? '' : 'hidden'}>
                <div class="code-panel">
                  <div class="code-head"><span class="win-dot"></span><span class="win-dot"></span><span class="win-dot"></span><span class="file">参考代码</span></div>
                  <pre><code>${highlightCpp(lv.solution)}</code></pre>
                </div>
              </div>
            </section>

            ${questionBlockHtml(lv)}
          </div>

          <div class="level-pager">
            ${prev ? `<a class="btn btn-ghost" href="#/level/${prev.id}">← 上一关</a>` : ''}
            <span class="spacer"></span>
            ${next ? `<a class="btn ${solved ? 'btn-primary' : 'btn-ghost'}" id="next-level-link" href="#/level/${next.id}">下一关：${esc(next.title)} →</a>` : ''}
          </div>
        </article>

        <aside class="lesson-aside">
          <div class="aside-card">
            <div class="eyebrow">本关清单</div>
            <h3>${esc(lv.title)}</h3>
            <ul class="aside-goals">${lv.objectives.map(o => `<li>${inlineMd(o)}</li>`).join('')}</ul>
            <div class="aside-meta"><span>${esc(ch.name)}</span><span>${lv.minutes} 分钟</span></div>
            <div class="aside-rule"></div>
            <div class="eyebrow" style="font-size:10px">本章关卡</div>
            <ul class="mini-level-list">${miniList}</ul>
            <div class="aside-rule"></div>
            <p class="aside-note">进度自动保存在本机。第一次提交就通过、且没看提示，会记为「独立通过」。</p>
          </div>
        </aside>
      </div>
    `;

    attachEditor(lv);
  }

  // =====================================================================
  // 关卡交互：编辑器、运行、提交、提示、参考、提问
  // =====================================================================
  let busyLevel = false;

  function setBusy(on) {
    busyLevel = on;
    ['run-btn', 'submit-btn'].forEach(id => {
      const b = document.getElementById(id);
      if (b) b.disabled = on;
    });
    const st = $('#run-status');
    if (st) {
      st.classList.toggle('is-busy', on);
      if (on) st.textContent = '正在编译运行……';
    }
  }

  function setTerminal({ kind = 'placeholder', text = '', meta = '' }) {
    const out = $('#terminal-out');
    const m = $('#terminal-meta');
    if (!out) return;
    out.classList.remove('is-placeholder', 'is-error', 'is-success');
    if (kind === 'placeholder') out.classList.add('is-placeholder');
    if (kind === 'error') out.classList.add('is-error');
    if (kind === 'success') out.classList.add('is-success');
    out.textContent = text;
    if (m) m.textContent = meta;
  }

  function showRunResult(res) {
    if (!res.ok) {
      setTerminal({ kind: 'error', text: res.message || '运行失败。', meta: '没有跑起来' });
      const st = $('#run-status'); if (st) { st.textContent = '没有跑起来'; st.classList.remove('is-busy'); }
      return;
    }
    if (res.kind === 'compile-error') {
      setTerminal({ kind: 'error', text: res.compileError || '编译没有通过。', meta: '编译失败' });
      const st = $('#run-status'); if (st) st.textContent = '编译没有通过';
      return;
    }
    let text = res.stdout || '';
    let kind = 'success';
    let meta = `运行完成 · ${res.timeMs} ms`;
    if (res.timedOut) {
      kind = 'error'; meta = '运行超时（2 秒）';
      text = (res.message || '程序运行超时。') + (text ? '\n\n在这之前已经输出：\n' + text : '');
    } else if (res.exitCode !== 0) {
      kind = 'error'; meta = `运行出错 · 退出码 ${res.exitCode}`;
      text = (res.message || '程序出错了。') + (text ? '\n\n已经输出：\n' + text : '') + (res.stderr ? '\n错误信息：\n' + res.stderr : '');
    } else if (!text.trim()) {
      text = '（程序结束了，但没有输出任何内容）';
      meta = `运行完成 · ${res.timeMs} ms`;
    } else if (res.stderr && res.stderr.trim()) {
      text += '\n\n[程序的错误输出]\n' + res.stderr;
    }
    setTerminal({ kind, text, meta });
    const st = $('#run-status'); if (st) st.textContent = res.timedOut ? '运行超时' : (res.exitCode === 0 ? '运行完成' : '运行出错');
  }

  function judgeHtml(res, lv) {
    const idx = LEVEL_INDEX.get(lv.id);
    const next = idx < LEVELS.length - 1 ? LEVELS[idx + 1] : null;
    if (res.compileError) {
      return `<div class="judge-card is-fail"><div class="judge-summary"><h3>编译没有通过</h3><p>${esc(res.message || '先把编译错误改好，再提交一次。')}</p></div></div>`;
    }
    const tests = res.tests || [];
    const passedCount = tests.filter(t => t.passed).length;
    if (res.passed) {
      const nextBtn = next ? `<a class="btn btn-primary btn-sm" href="#/level/${next.id}">下一关：${esc(next.title)} →</a>` : `<a class="btn btn-primary btn-sm" href="#/map">回到语法地图</a>`;
      const recNow = state.levels[lv.id] || {};
      const solvedNote = res.firstSolve
        ? (recNow.clean ? '第一次提交就全部通过。' : '全部测试点通过。')
        : '全部测试点通过。';
      return `<div class="judge-card is-pass">
        <div class="judge-summary">
          <h3>这一关过了！</h3>
          <p>${solvedNote}一共 ${res.total} 个测试点。${res.firstSolve ? '进度已保存。' : ''}</p>
        </div>
        <div class="judge-actions">${nextBtn}<button class="btn btn-ghost btn-sm" type="button" data-action="reset-code">再写一遍</button></div>
        <details style="margin-top:11px"><summary style="cursor:pointer;font-size:11.5px;color:var(--muted)">看测试点</summary><ul class="judge-list">${tests.map(t => `<li class="judge-item is-pass"><div class="judge-item-head">✓ 测试点 ${t.i} · 通过</div></li>`).join('')}</ul></details>
      </div>`;
    }
    const failItems = tests.filter(t => !t.passed).map(t => `
      <li class="judge-item is-fail">
        <div class="judge-item-head">✗ 测试点 ${t.i} · 没通过${t.timedOut ? '（超时）' : ''}</div>
        <dl class="judge-detail">
          <dt>输入</dt><dd>${esc(t.input || '（没有输入）')}</dd>
          <dt>期望输出</dt><dd>${esc(t.expected)}</dd>
          <dt>你的输出</dt><dd>${esc(t.actual || '（什么也没有输出）')}</dd>
          ${t.exitCode !== 0 && t.exitCode !== null && !t.timedOut ? `<dt>退出码</dt><dd>${t.exitCode}</dd>` : ''}
        </dl>
      </li>`).join('');
    const passedItems = tests.filter(t => t.passed).map(t => `<li class="judge-item is-pass"><div class="judge-item-head">✓ 测试点 ${t.i} · 通过</div></li>`).join('');
    return `<div class="judge-card is-fail">
      <div class="judge-summary">
        <h3>还差一点</h3>
        <p>通过了 ${passedCount} / ${res.total || tests.length} 个测试点。先看第一个没通过的测试，比较期望输出和你的输出差在哪儿。</p>
      </div>
      <ul class="judge-list">${failItems}${passedItems}</ul>
    </div>`;
  }

  async function doRun(lid) {
    if (busyLevel) return;
    const lv = LEVEL_BY_ID.get(lid);
    const ta = $('#code-editor');
    if (!ta) return;
    if (!ta.value.trim()) { toast('代码框是空的，先写一点代码再运行。'); ta.focus(); return; }
    setBusy(true);
    setTerminal({ kind: 'placeholder', text: '正在编译和运行……', meta: '稍等' });
    try {
      const res = await api('/run', { levelId: lid, code: ta.value, stdin: $('#stdin-input') ? $('#stdin-input').value : lv.sample_in });
      showRunResult(res);
    } catch (e) {
      setTerminal({ kind: 'error', text: '连接不上本地服务。请确认「启动网站.bat」的黑窗口还开着。\n' + e.message, meta: '连接失败' });
    } finally {
      setBusy(false);
    }
  }

  async function doSubmit(lid) {
    if (busyLevel) return;
    const ta = $('#code-editor');
    if (!ta) return;
    if (!ta.value.trim()) { toast('代码框是空的，先写一点代码再提交。'); ta.focus(); return; }
    setBusy(true);
    const st = $('#run-status');
    if (st) st.textContent = '正在评测……';
    try {
      const res = await api('/submit', { levelId: lid, code: ta.value });
      if (res.ok) {
        state = res.state;
        if (state.drafts) state.drafts[lid] = ta.value;
      }
      if (res.compileError) {
        setTerminal({ kind: 'error', text: res.compileError, meta: '编译失败' });
        const st2 = $('#run-status'); if (st2) st2.textContent = '编译没有通过';
        $('#judge-area').innerHTML = judgeHtml(res, LEVEL_BY_ID.get(lid));
        return;
      }
      const tests = res.tests || [];
      const passedCount = tests.filter(t => t.passed).length;
      if (tests.length) {
        const firstFail = tests.find(t => !t.passed);
        // 用第一个失败点或全部通过来更新终端，直观一点
        if (res.passed) {
          setTerminal({ kind: 'success', text: tests.map(t => `✓ 测试点 ${t.i} 通过`).join('\n'), meta: `全部通过 · ${res.total} 个测试点` });
        } else if (firstFail) {
          setTerminal({
            kind: 'error',
            text: `已通过 ${passedCount} / ${res.total} 个测试点。\n\n第一个没通过的测试点：\n输入：${firstFail.input || '（没有输入）'}\n期望输出：${firstFail.expected}\n你的输出：${firstFail.actual || '（什么也没有输出）'}`,
            meta: `通过 ${passedCount} / ${res.total}`,
          });
        }
      }
      if (res.passed) {
        const chip = $('#level-solved-chip'); if (chip) chip.hidden = false;
        const nl = $('#next-level-link'); if (nl) { nl.classList.remove('btn-ghost'); nl.classList.add('btn-primary'); }
      }
      const st2 = $('#run-status'); if (st2) st2.textContent = res.passed ? '全部测试点通过' : `通过 ${passedCount} / ${res.total}`;
      $('#judge-area').innerHTML = judgeHtml(res, LEVEL_BY_ID.get(lid));
      toast(res.message || (res.passed ? '这一关过了！' : '提交完成，看看测试结果。'));
    } catch (e) {
      setTerminal({ kind: 'error', text: '提交失败：' + e.message, meta: '连接失败' });
      toast('提交失败：' + e.message);
    } finally {
      setBusy(false);
    }
  }

  function scheduleDraftSave(lid, value) {
    if (state) state.drafts[lid] = value;
    draftPending = { lid, value };
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      draftTimer = null;
      const p = draftPending;
      draftPending = null;
      if (!p) return;
      fetch('/api/draft', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ levelId: p.lid, code: p.value }),
      }).catch(() => {});
    }, 700);
  }

  function flushDraft() {
    if (draftTimer) {
      clearTimeout(draftTimer);
      draftTimer = null;
    }
    if (draftPending) {
      const p = draftPending;
      draftPending = null;
      try {
        fetch('/api/draft', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ levelId: p.lid, code: p.value }), keepalive: true,
        }).catch(() => {});
      } catch {}
    }
  }

  function attachEditor(lv) {
    const ta = $('#code-editor');
    const gutter = $('#editor-gutter');
    if (!ta || !gutter) return;
    const syncGutter = () => {
      gutter.textContent = gutterFor(ta.value);
      gutter.scrollTop = ta.scrollTop;
    };
    syncGutter();
    ta.addEventListener('input', () => {
      syncGutter();
      scheduleDraftSave(lv.id, ta.value);
    });
    ta.addEventListener('scroll', () => { gutter.scrollTop = ta.scrollTop; });
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        ta.setRangeText('    ', ta.selectionStart, ta.selectionEnd, 'end');
        ta.dispatchEvent(new Event('input', { bubbles: true }));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const start = ta.selectionStart;
        const before = ta.value.slice(0, start);
        const lineStart = before.lastIndexOf('\n') + 1;
        const line = before.slice(lineStart);
        const indent = (line.match(/^\s*/) || [''])[0];
        const extra = /\{\s*$/.test(line) ? '    ' : '';
        ta.setRangeText('\n' + indent + extra, ta.selectionStart, ta.selectionEnd, 'end');
        ta.dispatchEvent(new Event('input', { bubbles: true }));
      } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        doSubmit(lv.id);
      }
    });
    ta.focus = ta.focus.bind(ta);
    ta.scrollTop = 0;
    gutter.scrollTop = 0;
  }

  // =====================================================================
  // 摸底测试
  // =====================================================================
  function freshTest() {
    return { phase: 'intro', idx: 0, answers: Array(QUESTIONS.length).fill(null) };
  }
  let testState = freshTest();

  const norm = value => String(value ?? '').replace(/\s+/g, '');
  function isAnswered(a) {
    if (a === null || a === undefined) return false;
    if (Array.isArray(a)) return a.some(x => String(x ?? '').trim() !== '');
    return String(a).trim() !== '';
  }
  function isCorrect(q, ans) {
    if (q.kind === 'mc') return ans === q.answer;
    if (q.kind === 'output') {
      const n = norm(ans);
      return n !== '' && q.accept.some(a => norm(a) === n);
    }
    if (q.kind === 'blank') {
      if (!Array.isArray(ans)) return false;
      return q.blanks.every((b, i) => {
        const n = norm(ans[i]);
        return n !== '' && b.accept.some(a => norm(a) === n);
      });
    }
    return false;
  }

  function renderTest() {
    const t = testState;
    $('#test-intro').hidden = t.phase !== 'intro';
    $('#test-quiz').hidden = t.phase !== 'quiz';
    $('#test-coding').hidden = t.phase !== 'coding';
    $('#test-result').hidden = t.phase !== 'result';
    if (t.phase === 'quiz') renderTestQuestion();
    if (t.phase === 'coding') renderTestCoding();
    if (t.phase === 'result') renderTestResult();
  }

  function renderTestQuestion() {
    const t = testState;
    const q = QUESTIONS[t.idx];
    const ans = t.answers[t.idx];
    const typeLabel = { mc: '单选题', output: '读程序写结果', blank: '程序填空' }[q.kind];
    let zone = '';
    if (q.kind === 'mc') {
      zone = `<div class="options" role="group" aria-label="选项">` +
        q.options.map((opt, i) =>
          `<button type="button" class="option ${ans === i ? 'is-selected' : ''}" data-opt="${i}" aria-pressed="${ans === i}">
            <span class="opt-letter">${letter(i)}</span><span>${esc(opt)}</span>
          </button>`).join('') + `</div>`;
    } else if (q.kind === 'output') {
      zone = `<div class="answer-zone">
        <label class="sr-only" for="answer-output">你的答案</label>
        <input class="answer-input" id="answer-output" data-output autocomplete="off" spellcheck="false" placeholder="只写程序会输出的内容" value="${esc(ans ?? '')}">
        <p class="answer-hint">只写输出内容，不用加引号；空格和换行不影响判分。</p>
      </div>`;
    } else {
      const arr = Array.isArray(ans) ? ans : [];
      zone = `<div class="blanks">` + q.blanks.map((b, i) =>
        `<div class="blank-row">
          <label class="blank-label" for="blank-${i}">${i === 0 ? '①' : '②'}</label>
          <input class="answer-input" id="blank-${i}" data-blank="${i}" autocomplete="off" spellcheck="false" placeholder="填第 ${i + 1} 空" value="${esc(arr[i] ?? '')}">
        </div>`).join('') + `</div>
        <p class="answer-hint">写代码本身，不用写分号；大小写要和 C++ 一致。</p>`;
    }
    $('#test-question').innerHTML =
      `<div class="q-top"><span class="q-type-tag">${typeLabel}</span><span class="q-points">${q.points} 分${q.kind === 'blank' && q.blanks.length > 1 ? ' · 两空' : ''} · ${esc(q.tag)}</span></div>
      <h2 class="q-stem">${esc(q.stem)}</h2>
      ${q.code ? `<pre class="q-code"><code>${esc(q.code)}</code></pre>` : ''}
      ${zone}`;
    $('#test-idx-label').textContent = `第 ${t.idx + 1} / ${QUESTIONS.length} 题`;
    updateTestCounts();
    $('#test-progress-fill').style.width = `${Math.round((t.idx + 1) / QUESTIONS.length * 100)}%`;
    $('#test-progressbar').setAttribute('aria-valuenow', String(t.idx + 1));
    $('#test-prev').textContent = t.idx === 0 ? '← 回到说明' : '← 上一题';
    $('#test-next').textContent = t.idx === QUESTIONS.length - 1 ? '下一步：编程题 →' : '下一题 →';
  }

  function updateTestCounts() {
    const n = testState.answers.filter(isAnswered).length;
    $('#test-answered').textContent = `已答 ${n} 题`;
  }

  function renderTestCoding() {
    $('#coding-body').innerHTML = CODING.map((p, i) =>
      `<section class="coding-problem">
        <h3>编程 ${i + 1} · ${esc(p.title)} <span class="q-points">（${p.points} 分）</span></h3>
        <p>${esc(p.statement)}</p>
        <p><b>输入：</b>${esc(p.input)}<br><b>输出：</b>${esc(p.output)}</p>
        <div class="sample-pair">
          <div class="sample-box"><span>样例输入</span><code>${esc(p.sample_in)}</code></div>
          <div class="sample-box"><span>样例输出</span><code>${esc(p.sample_out)}</code></div>
        </div>
        <details><summary>看提示</summary><p>${esc(p.hint)}</p></details>
      </section>`).join('') +
      `<div class="coding-note">编程题写在纸上或自己的电脑里都可以。交卷只判前 20 道基础题；这两题把代码给教练，按评分标准看。</div>`;
  }

  function computeResult() {
    const parts = {
      mc: { label: '一、单选题', got: 0, total: 0, right: 0, count: 0 },
      output: { label: '二、读程序写结果', got: 0, total: 0, right: 0, count: 0 },
      blank: { label: '三、程序填空', got: 0, total: 0, right: 0, count: 0 },
    };
    const wrong = [];
    let score = 0;
    QUESTIONS.forEach((q, i) => {
      const part = parts[q.kind];
      part.total += q.points;
      part.count += 1;
      if (isCorrect(q, testState.answers[i])) {
        score += q.points;
        part.got += q.points;
        part.right += 1;
      } else {
        wrong.push(q);
      }
    });
    return { score, wrong, parts };
  }

  function userAnswerText(q, ans) {
    if (q.kind === 'mc') {
      if (ans === null || ans === undefined) return '未作答';
      return `${letter(ans)}. ${q.options[ans]}`;
    }
    if (q.kind === 'output') return isAnswered(ans) ? String(ans) : '未作答';
    if (q.kind === 'blank') {
      if (!Array.isArray(ans) || !isAnswered(ans)) return '未作答';
      return ans.map((v, i) => `${i === 0 ? '①' : '②'} ${String(v || '（空）')}`).join('　');
    }
    return '';
  }

  function renderTestResult() {
    const { score, wrong, parts } = computeResult();
    const tagCount = {};
    wrong.forEach(q => { tagCount[q.tag] = (tagCount[q.tag] || 0) + 1; });
    const tags = Object.entries(tagCount).sort((a, b) => b[1] - a[1]);
    const band = PLACEMENT_BANDS.find(b => score <= b.max) || PLACEMENT_BANDS[PLACEMENT_BANDS.length - 1];
    const ch = CHAPTER_BY_ID.get(band.chapter);
    const firstLevel = LEVEL_BY_ID.get(ch.levels[0]);

    let headline;
    if (score >= 80) headline = score === 100 ? '基础题全对。' : '语言基础很稳。';
    else if (score >= 60) headline = '基础有了，还有几处要补。';
    else if (score >= 40) headline = '走到流程控制了。';
    else headline = '从头开始，正合适。';

    const breakdown = ['mc', 'output', 'blank'].map(k => {
      const p = parts[k];
      return `<div class="break-card"><span>${p.label}</span><strong>${p.got} <small style="font-size:11px;font-weight:500">/ ${p.total}</small></strong><small>答对 ${p.right} / ${p.count} 题</small></div>`;
    }).join('');
    const tagLine = tags.length
      ? `<div class="result-row"><span style="font-size:11.5px;color:var(--muted)">错题考点</span>${tags.map(([t, c]) => `<span class="tag-chip">${esc(t)} × ${c}</span>`).join('')}</div>`
      : '';
    const wrongHtml = wrong.length ? wrong.map(q => {
      const ans = testState.answers[q.n - 1];
      const shortStem = q.stem.length > 32 ? q.stem.slice(0, 32) + '…' : q.stem;
      return `<details class="review-item">
        <summary><span class="ri-no">${q.n}</span><span>${esc(q.tag)} · ${esc(shortStem)}</span></summary>
        <div class="ri-body">
          <p class="ans-line">你的答案：<span class="bad">${esc(userAnswerText(q, ans))}</span>　正确答案：<span class="good">${esc(q.answer_text)}</span></p>
          <p>${esc(q.explain)}</p>
          ${q.pitfall ? `<p>容易错：${esc(q.pitfall)}</p>` : ''}
        </div>
      </details>`;
    }).join('') : `<p style="color:var(--green);font-size:13px;margin:8px 0 0">基础题全对，没有错题。</p>`;

    $('#test-result').innerHTML = `
      <div class="eyebrow">RESULT · 摸底结果</div>
      <div class="result-hero" style="margin-top:12px">
        <div class="result-score"><strong>${score}</strong><span>/ 100</span></div>
        <div class="result-copy">
          <div class="eyebrow">基础题得分</div>
          <h2>${headline}</h2>
          <p>${wrong.length === 0 ? '20 道基础题全部答对。' : `错 ${wrong.length} 道，涉及 ${tags.length} 个考点。没有答的题也按错题算。`}</p>
        </div>
      </div>
      <div class="result-breakdown">${breakdown}</div>
      ${tagLine}
      <div class="result-suggest">
        <div>
          <h3>建议起点：第 ${ch.n} 章 · ${esc(ch.name)}</h3>
          <p>${esc(band.text)}</p>
        </div>
        <a class="btn btn-primary btn-sm" href="#/level/${firstLevel.id}">从第 ${ch.n} 章第 1 关开始 →</a>
      </div>
      <h2 class="result-section-title">错题复盘 · ${wrong.length} 道</h2>
      <div>${wrongHtml}</div>
      <div class="result-coding-note"><b>2 道编程题不在这 100 分里。</b> 写完可以给教练看看。真正的语法练习在「语法地图」里的 22 关。</div>
      <div class="result-actions">
        <a class="btn btn-primary" href="#/map">去语法地图 →</a>
        <button class="btn btn-ghost" type="button" data-action="retest">重新测一次</button>
      </div>
      <p class="page-footer-note">这次摸底不计入学习进度。想开始学，直接去语法地图，或者按上面的建议起点开始。</p>
    `;
  }

  // =====================================================================
  // 复习热身
  // =====================================================================
  const reviewState = REVIEWS.map(() => ({ selected: null, checked: false }));

  function initReviewList() {
    const el = $('#review-list');
    if (!el) return;
    el.innerHTML = REVIEWS.map((r, i) =>
      `<article class="review-card" data-review="${i}">
        <div class="review-top">
          <span class="due-tag">${esc(r.tag)}</span>
          <span class="review-due">${esc(r.label || '')}</span>
        </div>
        <h3>${esc(r.stem)}</h3>
        <div class="options" role="group" aria-label="选项">
          ${r.options.map((o, j) => `<button type="button" class="option" data-review-opt="${j}" data-ri="${i}" aria-pressed="false"><span class="opt-letter">${letter(j)}</span><span>${esc(o)}</span></button>`).join('')}
        </div>
        <div class="review-foot">
          <button type="button" class="btn btn-ghost btn-sm" data-review-check="${i}">检查答案</button>
          <p class="review-feedback" aria-live="polite"></p>
        </div>
      </article>`).join('');
  }

  function updateReviewPassCount() {
    const passed = reviewState.reduce((n, s, i) => n + (s.checked && s.selected === REVIEWS[i].answer ? 1 : 0), 0);
    const el = $('#review-pass-count');
    if (el) el.textContent = `${passed} / ${REVIEWS.length}`;
  }

  // =====================================================================
  // 教练看板
  // =====================================================================
  function eventText(ev) {
    const lid = ev.level;
    const link = lid && LEVEL_BY_ID.has(lid)
      ? `<b>${esc(levelShortName(lid))}</b>` : '';
    if (ev.type === 'submit') {
      if (ev.compile) return `在 ${link || '某一关'} 提交了，<b>没有通过编译</b>`;
      if (ev.ok) return `<b>通过</b>了 ${link}`;
      return `在 ${link || '某一关'} 提交了一次，通过 ${ev.passed || 0} / ${ev.total || 0} 个测试点`;
    }
    if (ev.type === 'hint') return `看了 ${link} 的提示`;
    if (ev.type === 'solution') return `看了 ${link} 的参考代码`;
    if (ev.type === 'question') return `在 ${link || '学习站'} 留了一个问题`;
    if (ev.type === 'reply') return '回复了一个问题';
    if (ev.type === 'run') return `在 ${link || '学习站'} 运行了代码`;
    return '';
  }

  function selectedCoachLearner() {
    return (coachLearners || []).find(l => l.username === coachSelected) || null;
  }

  function coachLearnerSolved(learner) {
    const levels = (learner.state && learner.state.levels) || {};
    return LEVELS.filter(l => levels[l.id] && levels[l.id].solved).length;
  }

  async function loadCoachData() {
    if (coachLoading) return;
    coachLoading = true;
    coachError = '';
    renderCoach();
    try {
      const res = await api('/coach/data');
      if (!res.ok) throw new Error(res.message || '读取学员列表失败');
      coachLearners = res.learners || [];
      if (!coachLearners.length) {
        coachSelected = null;
        state = null;
      } else {
        if (!coachLearners.some(l => l.username === coachSelected)) coachSelected = coachLearners[0].username;
        const sel = selectedCoachLearner();
        state = sel ? sel.state : null;
      }
    } catch (e) {
      coachError = e.message || '读取失败';
    } finally {
      coachLoading = false;
      if (currentRoute && currentRoute.name === 'coach') renderCoach();
      if (coachError) toast('读取学员列表失败：' + coachError);
    }
  }

  function learnerTabHtml(l) {
    const active = l.username === coachSelected;
    const solved = coachLearnerSolved(l);
    return `<button type="button" class="learner-tab ${active ? 'is-active' : ''}" data-coach-learner="${esc(l.username)}" aria-pressed="${active}">
      <span class="learner-tab-avatar" aria-hidden="true">${esc(Array.from(l.name || '学')[0] || '学')}</span>
      <span class="learner-tab-meta"><b>${esc(l.name)}</b><small>@${esc(l.username)} · 已通关 ${solved} / ${LEVELS.length}</small></span>
    </button>`;
  }

  function accountPanelHtml(learners) {
    const rows = learners.map(l => `<div class="account-row">
        <div><b>${esc(l.name)}</b><span class="small">@${esc(l.username)}</span></div>
        <div class="account-actions">
          <button class="btn btn-ghost btn-sm" type="button" data-action="reset-password" data-username="${esc(l.username)}">重置口令</button>
          <button class="danger-link" type="button" data-action="delete-learner" data-username="${esc(l.username)}">删除</button>
        </div></div>`).join('');
    return `<details class="account-box">
      <summary>添加 / 管理学员账号</summary>
      <form class="account-create-form" autocomplete="off">
        <div class="account-form-grid">
          <label class="form-label" for="new-username">用户名</label>
          <input id="new-username" name="username" placeholder="xiaoming" required autocapitalize="none" spellcheck="false">
          <label class="form-label" for="new-name">姓名</label>
          <input id="new-name" name="name" placeholder="小明" required>
          <label class="form-label" for="new-password">初始口令</label>
          <input id="new-password" name="password" placeholder="至少 6 位" required minlength="6">
        </div>
        <div class="account-form-actions"><button class="btn btn-primary btn-sm" type="submit">添加学员</button><span class="small">用户名：小写字母开头，2–20 位小写字母 / 数字 / 底线。</span></div>
      </form>
      <div class="account-list">${rows || '<div class="empty-note">还没有学员账号。</div>'}</div>
    </details>`;
  }

  function renderCoach() {
    const root = $('#coach-root');
    if (!root) return;
    if (!coachLearners) {
      root.innerHTML = `<div class="page-head"><div><div class="eyebrow">COACH VIEW · 教练端</div><h1 class="page-title">学员学习看板</h1><p class="lede">正在读取学员列表……</p></div></div>
        <div class="empty-note">${coachError ? '读取失败：' + esc(coachError) : '正在读取学员列表……'}</div>
        ${coachError ? '<p><button type="button" class="btn btn-primary" data-action="coach-refresh">重试</button></p>' : ''}`;
      if (!coachLoading && !coachError) setTimeout(loadCoachData, 0);
      return;
    }
    const learners = coachLearners;
    let sel = selectedCoachLearner();
    if (!sel && learners.length) {
      coachSelected = learners[0].username;
      sel = selectedCoachLearner();
    }
    state = sel ? sel.state : null;
    if (!sel || !state) {
      root.innerHTML = `<div class="page-head"><div><div class="eyebrow">COACH VIEW · 教练端</div><h1 class="page-title">学员学习看板</h1><p class="lede">还没有学员账号。在下面添加第一个学员。</p></div></div>
        <section class="coach-card coach-learners">${accountPanelHtml(learners)}</section>`;
      return;
    }

    const stats = getStats();
    const next = nextLevelObj();
    const chaptersHtml = CHAPTERS.map(ch => {
      const done = ch.levels.filter(id => isSolved(id)).length;
      const pct = Math.round(done / ch.levels.length * 100);
      return `<div class="mastery-row tone-${ch.id}">
        <div class="mastery-name">${esc(ch.name)}<small>${done} / ${ch.levels.length} 关</small></div>
        <div class="mastery-track"><span style="width:${pct}%;background:var(--tone)"></span></div>
        <div class="mastery-value">${pct}%</div>
      </div>`;
    }).join('');

    const weak = LEVELS.map(l => ({ l, rec: state.levels[l.id] || {} }))
      .filter(x => !x.rec.solved && ((x.rec.attempts || 0) > 0 || (x.rec.hints || 0) > 0))
      .sort((a, b) => ((b.rec.attempts || 0) + (b.rec.hints || 0)) - ((a.rec.attempts || 0) + (a.rec.hints || 0)))
      .slice(0, 3);
    const weakHtml = weak.length ? `<div class="weak-list">${weak.map((x, i) => {
      const c = CHAPTER_BY_ID.get(x.l.chapter);
      const bits = [];
      if (x.rec.attempts) bits.push(`提交 ${x.rec.attempts} 次还没通过`);
      if (x.rec.hints) bits.push(`看了 ${x.rec.hints} 次提示`);
      return `<div class="weak-item">
        <span class="weak-no">${i + 1}</span>
        <div><h3>${esc(x.l.title)}</h3>
        <p>${bits.join(' · ')} · <span class="weak-meta">第 ${c.n} 章 · 第 ${c.levels.indexOf(x.l.id) + 1} 关</span></p></div>
      </div>`;
    }).join('')}</div>` : `<div class="empty-note">${state.events && state.events.length ? '目前没有卡点：做过的关卡都通过了。' : '还没有学习记录，先去做第 1 关吧。'}</div>`;

    const events = (state.events || []).filter(e => ['submit', 'hint', 'solution', 'question', 'reply'].includes(e.type)).slice(-7).reverse();
    const timelineHtml = events.length ? `<ol class="timeline">${events.map((ev, i) =>
      `<li class="${i === 0 ? 'is-fresh' : ''}"><time>${timeAgo(ev.at)}</time><p>${eventText(ev)}</p></li>`).join('')}</ol>`
      : `<div class="empty-note">还没有学习活动。提交一次代码，这里就会出现记录。</div>`;

    const questions = (state.questions || []).slice(-5).reverse();
    const questionsHtml = questions.length ? questions.map(q => {
      const lv = LEVEL_BY_ID.get(q.level);
      const who = lv ? `「${esc(lv.title)}」` : '';
      const replyHtml = q.reply
        ? `<div class="reply-bubble"><b>你的回复</b>${esc(q.reply)}</div>`
        : `<form class="reply-form" data-qid="${esc(q.id)}">
            <label class="sr-only" for="reply-${esc(q.id)}">回复内容</label>
            <textarea id="reply-${esc(q.id)}" placeholder="写一句提示，不用直接给答案……"></textarea>
            <div class="reply-buttons"><button class="btn btn-primary btn-sm" type="submit">发送</button></div>
          </form>`;
      return `<div class="question-card coach-question">
        <div class="question-meta">${who} · ${timeAgo(q.at)}</div>
        <blockquote>“${esc(q.text)}”</blockquote>
        ${replyHtml}
      </div>`;
    }).join('') : `<div class="empty-note">这位学员还没有留下问题。每关下面都有「这里没懂」的按钮，写的话会出现在这里。</div>`;

    let nextTip;
    if (next) {
      const c = CHAPTER_BY_ID.get(next.chapter);
      nextTip = `<div class="next-step"><b>接下来：</b>第 ${c.n} 章「${esc(c.name)}」第 ${c.levels.indexOf(next.id) + 1} 关「${esc(next.title)}」。先看讲解，再自己写，运行通过后提交评测。</div>`;
    } else {
      nextTip = `<div class="next-step"><b>22 关全部通过。</b>可以回头把用过提示的关卡再做一遍，把语法练成手感。</div>`;
    }

    root.innerHTML = `
      <div class="page-head">
        <div>
          <div class="eyebrow">COACH VIEW · 教练端</div>
          <h1 class="page-title">学员学习看板</h1>
          <p class="lede">这里是教练专用。点学员名字，看他的通关、学习时间、卡点和问题；学员端看不到这个页面。</p>
        </div>
        <div class="coach-head-actions">
          <span class="data-stamp">本机数据</span>
          <button type="button" class="btn btn-ghost btn-sm" data-action="coach-refresh" ${coachLoading ? 'disabled' : ''}>${coachLoading ? '刷新中…' : '刷新'}</button>
        </div>
      </div>

      <section class="coach-card coach-learners" aria-labelledby="coach-learners-h">
        <div class="coach-card-head"><h2 id="coach-learners-h">学员</h2><span class="small">共 ${learners.length} 人 · 点名字切换</span></div>
        <div class="learner-tabs" role="group" aria-label="选择学员">${learners.map(learnerTabHtml).join('')}</div>
        ${accountPanelHtml(learners)}
      </section>

      <h2 class="coach-selected-title">${esc(sel.name)}的学习记录 <small>@${esc(sel.username)}</small></h2>

      <div class="stat-grid">
        <div class="stat-card">
          <div class="stat-label">已通关<span class="mini">共 ${LEVELS.length} 关</span></div>
          <div class="stat-value">${stats.solved}<small>/ ${LEVELS.length} 关</small></div>
          <p class="stat-note">${stats.solved === LEVELS.length ? '全部通关' : (next ? `下一关：${esc(next.title)}` : '')}</p>
        </div>
        <div class="stat-card">
          <div class="stat-label">本周学习<span class="mini">周一到今天</span></div>
          <div class="stat-value">${stats.weekActive}<small>天</small></div>
          <p class="stat-note">${stats.weekMinutes ? `共 ${stats.weekMinutes} 分钟` : '还没有学习时长记录'}</p>
        </div>
        <div class="stat-card">
          <div class="stat-label">本周提交<span class="mini">提交评测</span></div>
          <div class="stat-value">${stats.weekSubmits}<small>次</small></div>
          <p class="stat-note">累计提交 ${stats.totalSubmits} 次</p>
        </div>
        <div class="stat-card">
          <div class="stat-label">独立通过<span class="mini">没看提示</span></div>
          <div class="stat-value">${stats.clean}<small>/ ${stats.solved} 关</small></div>
          <p class="stat-note">第一次提交就过，且没看提示</p>
        </div>
      </div>

      <div class="coach-grid">
        <section class="coach-card" aria-labelledby="chapter-progress-h">
          <div class="coach-card-head"><h2 id="chapter-progress-h">六章进度</h2><span class="small">按关卡通过情况算</span></div>
          <p class="sub">每一章过了几关，一眼就能看出来哪里薄。</p>
          <div class="mastery">${chaptersHtml}</div>
        </section>
        <section class="coach-card" aria-labelledby="weak-h">
          <div class="coach-card-head"><h2 id="weak-h">现在的卡点</h2><span class="small">没通过且提交/看提示的关卡</span></div>
          ${weakHtml}
        </section>
      </div>

      <div class="coach-grid">
        <section class="coach-card" aria-labelledby="timeline-h">
          <div class="coach-card-head"><h2 id="timeline-h">最近在做什么</h2><span class="small">真实提交记录</span></div>
          ${timelineHtml}
        </section>
        <div class="coach-side">
          <section class="coach-card" aria-labelledby="question-h">
            <div class="coach-card-head"><h2 id="question-h">学员留下的问题</h2><span class="small">${questions.filter(q => !q.reply).length} 条未回复</span></div>
            ${questionsHtml}
          </section>
          <section class="coach-card" style="margin-top:16px">
            <div class="coach-card-head"><h2>下一步，怎么带</h2></div>
            ${nextTip}
            <p class="coach-note-line" style="margin-top:9px">学员看得到自己的学习记录，但看不到这个教练端。提示和参考代码是正常的学习行为，只记录，不算错。</p>
          </section>
        </div>
      </div>

      <div class="coach-data-foot">
        <span class="coach-note-line">学习记录按账号保存在这台电脑的 data/learners/ 里。备份或换电脑时，复制 data 文件夹。</span>
        <button class="danger-link" type="button" data-action="clear">清空 ${esc(sel.name)} 的学习记录</button>
      </div>
    `;
  }

  // =====================================================================
  // 静态事件绑定
  // =====================================================================
  function bindStaticEvents() {
    // 退出登录：切换账号用
    const logoutBtn = $('#logout-btn');
    if (logoutBtn) logoutBtn.addEventListener('click', async () => {
      logoutBtn.disabled = true;
      flushDraft();
      try {
        await fetch('/api/logout', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
        });
      } catch (e) {}
      location.href = '/login.html';
    });

    // 跳过导航
    const skip = $('.skip-link');
    if (skip) skip.addEventListener('click', (e) => {
      e.preventDefault();
      const main = $('#main');
      main.setAttribute('tabindex', '-1');
      main.focus({ preventScroll: true });
      main.removeAttribute('tabindex');
    });

    // 地图：点任一关
    $('#map-root').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-level]');
      if (!btn) return;
      location.hash = `#/level/${btn.dataset.level}`;
    });

    // 关卡页：按钮、提示、参考、提问
    $('#level-root').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;
      const r = parseHash();
      if (r.name !== 'level') return;
      const lid = r.id;
      const lv = LEVEL_BY_ID.get(lid);
      if (action === 'run') { doRun(lid); return; }
      if (action === 'submit') { doSubmit(lid); return; }
      if (action === 'reset-code') {
        if (!confirm('把代码框恢复成这一关刚开始的样子？你现在写的代码会被替换掉。')) return;
        const ta = $('#code-editor');
        if (ta) { ta.value = lv.starter; ta.dispatchEvent(new Event('input', { bubbles: true })); ta.focus(); }
        return;
      }
      if (action === 'hint') {
        if (btn.disabled) return;
        btn.disabled = true;
        try {
          const res = await api('/hint', { levelId: lid });
          if (res.ok) state = res.state;
          const rec = state.levels[lid] || {};
          const n = Math.min(lv.hints.length, rec.hints || 0);
          const ul = $('#hint-list');
          ul.innerHTML = lv.hints.slice(0, n).map((h, i) => `<li><b>提示 ${i + 1}：</b>${inlineMd(h)}</li>`).join('');
          ul.classList.add('is-shown');
          btn.textContent = n >= lv.hints.length ? '提示已经看完了' : `看提示（${n}/${lv.hints.length}）`;
          btn.disabled = n >= lv.hints.length;
        } catch (err) { btn.disabled = false; toast('获取提示失败：' + err.message); }
        return;
      }
      if (action === 'solution') {
        if (btn.disabled) return;
        btn.disabled = true;
        try {
          const res = await api('/solution', { levelId: lid });
          if (res.ok) state = res.state;
          $('#solution-wrap').hidden = false;
          btn.textContent = '参考代码已展开';
        } catch (err) { btn.disabled = false; toast('加载参考代码失败：' + err.message); }
        return;
      }
      if (action === 'ask-toggle') {
        const form = $('#ask-form');
        if (form) { form.hidden = !form.hidden; if (!form.hidden) $('#ask-text').focus(); }
        return;
      }
      if (action === 'ask-cancel') {
        const form = $('#ask-form');
        if (form) form.hidden = true;
        return;
      }
    });

    $('#level-root').addEventListener('submit', async (e) => {
      const form = e.target.closest('#ask-form');
      if (!form) return;
      e.preventDefault();
      const r = parseHash();
      if (r.name !== 'level') return;
      const text = ($('#ask-text') || {}).value ? $('#ask-text').value.trim() : '';
      if (!text) { toast('先写一句你卡在哪儿了。'); return; }
      try {
        const res = await api('/question', { levelId: r.id, text });
        if (res.ok) {
          state = res.state;
          const old = $('#ask-card');
          if (old) old.outerHTML = questionBlockHtml(LEVEL_BY_ID.get(r.id));
          toast('已经记下了。教练会在教练看板看到。');
        } else toast(res.message || '发送失败');
      } catch (err) { toast('发送失败：' + err.message); }
    });

    // 摸底测试
    $('#test-start').addEventListener('click', () => {
      testState = freshTest();
      testState.phase = 'quiz';
      renderTest();
      window.scrollTo(0, 0);
    });
    $('#test-question').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-opt]');
      if (!btn) return;
      if (testState.phase !== 'quiz') return;
      testState.answers[testState.idx] = Number(btn.dataset.opt);
      $$('#test-question .option').forEach(b => {
        const on = b === btn;
        b.classList.toggle('is-selected', on);
        b.setAttribute('aria-pressed', String(on));
      });
      updateTestCounts();
    });
    $('#test-question').addEventListener('input', (e) => {
      const target = e.target;
      if (!(target instanceof HTMLInputElement)) return;
      if (testState.phase !== 'quiz') return;
      const q = QUESTIONS[testState.idx];
      if (target.hasAttribute('data-output')) {
        testState.answers[testState.idx] = target.value;
      } else if (target.hasAttribute('data-blank')) {
        const arr = Array.isArray(testState.answers[testState.idx]) ? [...testState.answers[testState.idx]] : Array(q.blanks.length).fill('');
        arr[Number(target.dataset.blank)] = target.value;
        testState.answers[testState.idx] = arr;
      }
      updateTestCounts();
    });
    const nextQuestion = () => {
      if (testState.idx < QUESTIONS.length - 1) {
        testState.idx += 1;
        renderTestQuestion();
        window.scrollTo(0, 0);
      } else {
        testState.phase = 'coding';
        renderTest();
        window.scrollTo(0, 0);
      }
    };
    $('#test-next').addEventListener('click', nextQuestion);
    $('#test-skip').addEventListener('click', () => {
      testState.answers[testState.idx] = null;
      nextQuestion();
    });
    $('#test-prev').addEventListener('click', () => {
      if (testState.idx === 0) {
        testState.phase = 'intro';
        renderTest();
        window.scrollTo(0, 0);
      } else {
        testState.idx -= 1;
        renderTestQuestion();
        window.scrollTo(0, 0);
      }
    });
    $('#test-back-quiz').addEventListener('click', () => {
      testState.phase = 'quiz';
      testState.idx = QUESTIONS.length - 1;
      renderTest();
      window.scrollTo(0, 0);
    });
    $('#test-submit').addEventListener('click', () => {
      testState.phase = 'result';
      renderTest();
      window.scrollTo(0, 0);
    });
    $('#test-result').addEventListener('click', (e) => {
      if (e.target.closest('[data-action="retest"]')) {
        testState = freshTest();
        renderTest();
        window.scrollTo(0, 0);
      }
    });

    // 复习热身
    $('#review-list').addEventListener('click', (e) => {
      const opt = e.target.closest('[data-review-opt]');
      if (opt) {
        const i = Number(opt.dataset.ri);
        const st = reviewState[i];
        if (st.checked) return;
        st.selected = Number(opt.dataset.reviewOpt);
        const card = opt.closest('.review-card');
        card.querySelectorAll('[data-review-opt]').forEach(b => {
          const on = b === opt;
          b.classList.toggle('is-selected', on);
          b.setAttribute('aria-pressed', String(on));
        });
        return;
      }
      const chk = e.target.closest('[data-review-check]');
      if (!chk) return;
      const i = Number(chk.dataset.reviewCheck);
      const st = reviewState[i];
      const r = REVIEWS[i];
      if (st.checked) return;
      if (st.selected === null) { toast('先选一个答案，再检查。'); return; }
      st.checked = true;
      const card = chk.closest('.review-card');
      const ok = st.selected === r.answer;
      card.classList.add(ok ? 'is-correct' : 'is-wrong');
      card.querySelectorAll('[data-review-opt]').forEach(b => {
        const j = Number(b.dataset.reviewOpt);
        b.disabled = true;
        b.classList.remove('is-selected');
        if (j === r.answer) b.classList.add('is-correct');
        else if (j === st.selected) b.classList.add('is-wrong');
      });
      const fb = card.querySelector('.review-feedback');
      fb.textContent = (ok ? '对了。' : '还差一点——') + r.explain;
      chk.disabled = true;
      chk.textContent = '已检查';
      updateReviewPassCount();
    });

    // 教练看板：学员切换、回复、清空、账号管理
    $('#coach-root').addEventListener('submit', async (e) => {
      const replyForm = e.target.closest('.reply-form');
      if (replyForm) {
        e.preventDefault();
        const sel = selectedCoachLearner();
        if (!sel) return;
        const ta = replyForm.querySelector('textarea');
        const text = ta ? ta.value.trim() : '';
        if (!text) { toast('回复不能是空的。'); if (ta) ta.focus(); return; }
        try {
          const res = await api('/coach/reply', { username: sel.username, id: replyForm.dataset.qid, text });
          if (res.ok) {
            sel.state = res.state;
            state = res.state;
            renderCoach();
            toast('回复已保存。这位学员下次打开那一关就能看到。');
          } else toast(res.message || '回复失败');
        } catch (err) { toast('回复失败：' + err.message); }
        return;
      }
      const form = e.target.closest('.account-create-form');
      if (!form) return;
      e.preventDefault();
      const fd = new FormData(form);
      const payload = {
        action: 'create',
        username: String(fd.get('username') || '').trim().toLowerCase(),
        name: String(fd.get('name') || '').trim(),
        password: String(fd.get('password') || ''),
      };
      if (!payload.username || !payload.name || !payload.password) { toast('三个空都要填。'); return; }
      try {
        const res = await api('/coach/account', payload);
        if (res.ok) {
          toast(`已添加学员 ${payload.name}。把用户名和口令告诉他。`);
          coachSelected = payload.username;
          coachLearners = null;
          await loadCoachData();
        } else toast(res.message || '添加失败');
      } catch (err) { toast('添加失败：' + err.message); }
    });
    $('#coach-root').addEventListener('click', async (e) => {
      const tab = e.target.closest('[data-coach-learner]');
      if (tab) {
        const username = tab.dataset.coachLearner;
        if (username && username !== coachSelected) {
          coachSelected = username;
          const sel = selectedCoachLearner();
          state = sel ? sel.state : null;
          renderCoach();
          window.scrollTo(0, 0);
        }
        return;
      }
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;
      if (action === 'coach-refresh') {
        coachLearners = null;
        await loadCoachData();
        return;
      }
      const sel = selectedCoachLearner();
      if (action === 'clear') {
        if (!sel) return;
        if (!confirm(`确定清空 ${sel.name} 的全部学习记录吗？他的通关进度、代码草稿、提问和回复都会删掉，不能恢复。`)) return;
        if (!confirm(`再确认一次：真的要清空 ${sel.name} 的学习记录吗？`)) return;
        try {
          const res = await api('/coach/clear', { username: sel.username, confirm: true });
          if (res.ok) { sel.state = res.state; state = res.state; renderCoach(); toast('学习记录已清空。'); }
          else toast(res.message || '清空失败');
        } catch (err) { toast('清空失败：' + err.message); }
        return;
      }
      if (action === 'reset-password') {
        const username = btn.dataset.username;
        const learner = (coachLearners || []).find(l => l.username === username);
        if (!learner) return;
        const pwd = prompt(`给 ${learner.name}（@${username}）设置一个新口令（至少 6 位）：`);
        if (pwd === null) return;
        if (pwd.length < 6) { toast('口令至少要 6 位。'); return; }
        try {
          const res = await api('/coach/account', { action: 'reset_password', username, password: pwd });
          if (res.ok) toast(`已重置 ${learner.name} 的口令。他需要用新口令重新登录。`);
          else toast(res.message || '重置失败');
        } catch (err) { toast('重置失败：' + err.message); }
        return;
      }
      if (action === 'delete-learner') {
        const username = btn.dataset.username;
        const learner = (coachLearners || []).find(l => l.username === username);
        if (!learner) return;
        if (!confirm(`确定删除学员账号 ${learner.name}（@${username}）吗？这个账号的全部学习记录也会一起删掉。`)) return;
        if (!confirm(`再确认一次：真的要删除 ${learner.name} 的账号和学习记录吗？不能恢复。`)) return;
        try {
          const res = await api('/coach/account', { action: 'delete', username, confirm: true });
          if (res.ok) {
            toast('已删除学员账号。');
            if (coachSelected === username) coachSelected = null;
            coachLearners = null;
            await loadCoachData();
          } else toast(res.message || '删除失败');
        } catch (err) { toast('删除失败：' + err.message); }
      }
    });
  }

  // =====================================================================
  // 活跃时间：每 60 秒记一次，只在学生端页面且页面可见时记
  // （免费隧道每个请求都要等一会儿，间隔长一点，别让心跳拖慢网站。）
  // =====================================================================
  function startPulse() {
    setInterval(() => {
      if (document.hidden) return;
      if (!currentRoute || currentRoute.name === 'coach') return;
      fetch('/api/pulse', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ seconds: 60 }),
      }).catch(() => {});
    }, 60000);
    window.addEventListener('pagehide', () => { flushDraft(); });
  }

  // =====================================================================
  // 启动
  // =====================================================================
  function applyUserUI() {
    const name = (me && me.name) || (myRole === 'coach' ? '教练' : '学员');
    const avatar = $('.student-card .avatar');
    const strong = $('.student-meta strong');
    const sub = $('.student-meta span');
    if (avatar) avatar.textContent = Array.from(name)[0] || '学';
    if (strong) strong.textContent = name;
    if (sub) sub.textContent = myRole === 'coach' ? '教练 · 看所有学员' : '基础语法 · 一题一关';
    const brand = $('.brand');
    if (brand) brand.setAttribute('href', myRole === 'coach' ? '#/coach' : '#/home');
    const proto = $('.proto-line');
    if (proto && proto.lastChild) proto.lastChild.textContent = myRole === 'coach' ? '教练端 · 仅教练可见' : '本地学习版 · 进度自动保存';
  }

  async function boot() {
    bindStaticEvents();
    try {
      const res = await fetch('/api/state', { cache: 'no-store' });
      if (res.status === 401) {
        location.href = '/login.html';
        return;
      }
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.message || '读取失败');
      me = data.user || { username: '', name: '', role: 'student' };
      myRole = data.role === 'coach' ? 'coach' : 'student';
      me.role = myRole;
      document.body.dataset.role = myRole;
      applyUserUI();
      state = myRole === 'student' ? data.state : null;
    } catch (e) {
      $('#boot-loading').hidden = true;
      $('#boot-error').hidden = false;
      return;
    }
    $('#boot-loading').hidden = true;
    $('#boot-error').hidden = true;
    if (myRole === 'student') {
      if (!state) state = {};
      if (!state.drafts) state.drafts = {};
      if (!state.levels) state.levels = {};
      if (!state.events) state.events = [];
      if (!state.days) state.days = {};
      if (!state.questions) state.questions = [];
      initReviewList();
    }
    window.addEventListener('hashchange', route);
    if (myRole === 'coach') {
      if (location.hash !== '#/coach') history.replaceState(null, '', '#/coach');
    } else if (!location.hash) {
      history.replaceState(null, '', '#/home');
    }
    route();
    if (myRole === 'student') startPulse();
  }

  boot();
})();
