'use strict';
(function () {
  const app = document.getElementById('app');
  const LETTERS = 'ABCDEFGHIJKL';
  const NAV_PAGE = 50;

  // ------------------------------------------------------------------ utils
  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    if (attrs) for (const k in attrs) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style') el.style.cssText = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (typeof v === 'boolean') el[k] = v;
      else el.setAttribute(k, v);
    }
    for (const c of children.flat(Infinity)) {
      if (c == null || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }
  const mount = (...nodes) => app.replaceChildren(...nodes.flat(Infinity).filter(Boolean));
  const shuffle = (a) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const clampInt = (v, lo, hi) => { const n = parseInt(v, 10); return isNaN(n) ? lo : Math.max(lo, Math.min(hi, n)); };
  const fmt = (n) => (Math.round(n * 10) / 10).toString().replace('.', ',');
  const range = (n) => [...Array(n).keys()];
  function plural(n, one, few, many) {
    const a = n % 10, b = n % 100;
    if (a === 1 && b !== 11) return one;
    if (a >= 2 && a <= 4 && (b < 10 || b >= 20)) return few;
    return many;
  }
  const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
  function toast(msg, type) {
    const t = h('div', { class: 'toast ' + (type || '') }, msg);
    document.getElementById('toasts').append(t);
    setTimeout(() => t.remove(), type === 'err' ? 5000 : 2600);
  }
  function lightbox(src) {
    const o = h('div', { class: 'lightbox', onclick: () => o.remove() }, h('img', { src }));
    document.body.append(o);
  }
  const loading = (text) => h('div', { class: 'loading' }, h('div', { class: 'spinner' }), text || 'Загрузка…');
  const imagesBlock = (imgs) => (imgs && imgs.length ? h('div', { class: 'imgs' }, imgs.map((src) => h('img', { src, onclick: () => lightbox(src) }))) : null);
  const textBlock = (text, cls) => h('div', { class: 'qtext ' + (cls || '') }, text);
  function autosize(el) { el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight + 2, 900) + 'px'; }
  const backLink = (hash, text) => h('a', { class: 'back', href: hash }, '← ' + text);
  function typeBadge(t) {
    return t.type === 'closed' ? h('span', { class: 'badge closed' }, 'Закрытый тест') : h('span', { class: 'badge open' }, 'Открытый экзамен');
  }
  function pager(pages, page, onGo) {
    if (pages <= 1) return null;
    const btn = (label, p, opts = {}) => h('button', { class: p === page && !opts.nav ? 'active' : '', disabled: opts.disabled, onclick: () => onGo(p) }, label);
    const items = [btn('‹', page - 1, { nav: true, disabled: page === 0 })];
    const set = new Set([0, pages - 1]);
    for (let i = page - 2; i <= page + 2; i++) if (i >= 0 && i < pages) set.add(i);
    let last = -1;
    [...set].sort((a, b) => a - b).forEach((p) => {
      if (p - last > 1) items.push(h('span', { class: 'muted' }, '…'));
      items.push(btn(String(p + 1), p));
      last = p;
    });
    items.push(btn('›', page + 1, { nav: true, disabled: page >= pages - 1 }));
    return h('div', { class: 'pager' }, items);
  }

  // ------------------------------------------------------------------ api
  const api = {
    token: localStorage.getItem('ep_token'),
    setToken(t) { this.token = t; if (t) localStorage.setItem('ep_token', t); else localStorage.removeItem('ep_token'); },
    async req(method, url, body, raw) {
      const headers = {};
      if (this.token) headers.Authorization = 'Bearer ' + this.token;
      let b;
      if (raw) { headers['Content-Type'] = 'application/octet-stream'; b = body; }
      else if (body !== undefined) { headers['Content-Type'] = 'application/json'; b = JSON.stringify(body); }
      let r;
      try { r = await fetch(url, { method, headers, body: b }); }
      catch (e) { throw new Error('Нет связи с сервером'); }
      let j = {};
      try { j = await r.json(); } catch (e) { /* ignore */ }
      if (!r.ok) { const e = new Error(j.error || 'Ошибка ' + r.status); e.status = r.status; throw e; }
      return j;
    },
  };
  const testCache = new Map();
  async function getTest(id) {
    if (testCache.has(id)) return testCache.get(id);
    const t = await api.req('GET', '/api/tests/' + id);
    testCache.set(id, t);
    return t;
  }

  // ------------------------------------------------------------------ router
  let guardMsg = null, ignoreNext = false, currentHash = location.hash, keyHandler = null;
  const setGuard = (m) => { guardMsg = m; };
  const clearGuard = () => { guardMsg = null; };
  window.addEventListener('beforeunload', (e) => { if (guardMsg) { e.preventDefault(); e.returnValue = ''; } });
  document.addEventListener('keydown', (e) => { if (keyHandler) keyHandler(e); });
  function goto(hash) { if (location.hash === hash) route(); else location.hash = hash; }

  const routes = [
    [/^#?\/?$/, renderHome],
    [/^#\/view$/, renderSubjects],
    [/^#\/test\/([a-z0-9]+)$/, renderTestMenu],
    [/^#\/read\/([a-z0-9]+)$/, renderRead],
    [/^#\/admin$/, renderAdmin],
    [/^#\/admin\/new$/, () => renderEditor(null)],
    [/^#\/admin\/edit\/([a-z0-9]+)$/, renderEditor],
  ];
  async function route() {
    if (ignoreNext) { ignoreNext = false; return; }
    if (guardMsg && !confirm(guardMsg)) {
      if (location.hash !== currentHash) { ignoreNext = true; location.hash = currentHash; }
      return;
    }
    guardMsg = null; keyHandler = null; currentHash = location.hash;
    window.scrollTo(0, 0);
    const hash = location.hash || '#/';
    for (const [re, fn] of routes) {
      const m = hash.match(re);
      if (m) {
        try { await fn(...m.slice(1)); }
        catch (e) {
          console.error(e);
          mount(h('div', { class: 'card empty' }, h('h3', {}, '😕 Ошибка'), h('p', {}, e.message), h('a', { class: 'btn', href: '#/' }, 'На главную')));
        }
        return;
      }
    }
    mount(h('div', { class: 'card empty' }, 'Страница не найдена. ', h('a', { href: '#/' }, 'На главную')));
  }
  window.addEventListener('hashchange', route);

  // ------------------------------------------------------------------ home
  function renderHome() {
    const card = (icon, title, text, hash) => h('a', { class: 'card mode-card', href: hash }, h('div', { class: 'icon' }, icon), h('h2', {}, title), h('p', { class: 'muted' }, text));
    mount(h('div', { class: 'hero' },
      h('h1', {}, 'Подготовка к экзаменам'),
      h('p', { class: 'muted' }, 'Тесты, билеты и ИИ-экзаменатор для нашей группы'),
      h('div', { class: 'mode-grid' },
        card('👀', 'Режим просмотра', 'Для одногруппников: читать тесты, тренироваться, сдавать билеты ИИ-экзаменатору.', '#/view'),
        card('🛠️', 'Режим создателя', 'Добавление и редактирование тестов из .docx (вход по паролю).', '#/admin'))));
  }

  // ------------------------------------------------------------------ subjects
  async function renderSubjects() {
    mount(loading());
    const list = await api.req('GET', '/api/tests');
    const search = h('input', { class: 'input', placeholder: '🔍 Поиск предмета…', oninput: () => draw() });
    const body = h('div');
    const subjCard = (t) => h('a', { class: 'card subj ' + t.type, href: '#/test/' + t.id },
      typeBadge(t),
      h('h3', {}, t.name),
      h('div', { class: 'muted small' },
        t.type === 'closed'
          ? `${t.questionCount} ${plural(t.questionCount, 'вопрос', 'вопроса', 'вопросов')}`
          : (t.hasTickets
            ? `${t.ticketCount} ${plural(t.ticketCount, 'билет', 'билета', 'билетов')} · ${t.questionCount} ${plural(t.questionCount, 'вопрос', 'вопроса', 'вопросов')}`
            : `${t.questionCount} ${plural(t.questionCount, 'вопрос', 'вопроса', 'вопросов')} (без билетов)`)));
    const section = (title, cls, items) => [
      h('div', { class: 'sec-head ' + cls }, h('span', { class: 'bar' }), h('h2', {}, title), h('span', { class: 'badge gray' }, items.length)),
      items.length ? h('div', { class: 'subj-grid' }, items.map(subjCard)) : h('div', { class: 'empty' }, 'Пока нет предметов'),
    ];
    function draw() {
      const q = search.value.trim().toLowerCase();
      const f = (a) => a.filter((t) => t.name.toLowerCase().includes(q));
      body.replaceChildren(...section('🔒 Закрытые тесты', 'closed', f(list.filter((t) => t.type === 'closed'))),
        ...section('📝 Открытые экзамены', 'open', f(list.filter((t) => t.type === 'open'))));
    }
    draw();
    mount(h('div', { class: 'page-head' }, backLink('#/', 'Главная'), h('h1', {}, 'Предметы')), search, body);
  }

  // ------------------------------------------------------------------ test menu
  async function renderTestMenu(id) {
    mount(loading());
    const t = await getTest(id);
    const head = h('div', { class: 'page-head' }, backLink('#/view', 'К предметам'), h('h1', {}, t.name), typeBadge(t));
    mount(head, t.type === 'closed' ? closedMenu(t) : openMenu(t));
  }
  const action = (icon, title, text, onclick) => h('div', { class: 'card action', onclick }, h('div', { class: 'ic' }, icon), h('h3', {}, title), h('p', {}, text));

  function closedMenu(t) {
    const N = t.questions.length;
    if (!N) return h('div', { class: 'empty' }, 'В тесте нет вопросов');
    const all = range(N);
    const shuf = h('input', { type: 'checkbox', checked: t.closedMode !== 'bold' });
    const auto = h('input', { type: 'checkbox' });
    const opts = () => ({ shuffleOptions: shuf.checked, autoNext: auto.checked });
    const countIn = h('input', { type: 'number', class: 'input sm', min: 1, max: N, value: String(Math.min(25, N)) });
    const fromIn = h('input', { type: 'number', class: 'input sm', min: 1, max: N, value: '1' });
    const toIn = h('input', { type: 'number', class: 'input sm', min: 1, max: N, value: String(Math.min(50, N)) });
    const rangeShuf = h('input', { type: 'checkbox' });
    return h('div', {},
      h('div', { class: 'menu-grid' },
        action('📖', 'Читать тест', `Все ${N} вопросов с правильными ответами`, () => goto('#/read/' + t.id)),
        action('▶️', 'Все подряд', `${N} вопросов по порядку`, () => startClosed(t, all, opts())),
        action('🔀', 'Вперемешку', 'Все вопросы в случайном порядке', () => startClosed(t, shuffle(all), opts())),
        h('div', { class: 'card action static' }, h('div', { class: 'ic' }, '🎯'), h('h3', {}, 'Своё количество'),
          h('div', { class: 'row' }, 'Случайные', countIn, 'вопр.',
            h('button', { class: 'btn primary sm', onclick: () => startClosed(t, shuffle(all).slice(0, clampInt(countIn.value, 1, N)), opts()) }, 'Начать')),
          h('div', { class: 'row' }, 'С №', fromIn, 'по №', toIn),
          h('div', { class: 'row' }, h('label', {}, rangeShuf, ' вперемешку'),
            h('button', { class: 'btn primary sm', onclick: () => {
              let a = clampInt(fromIn.value, 1, N), b = clampInt(toIn.value, 1, N);
              if (a > b) [a, b] = [b, a];
              let idx = all.slice(a - 1, b);
              if (rangeShuf.checked) idx = shuffle(idx);
              startClosed(t, idx, opts());
            } }, 'Начать')))),
      h('div', { class: 'card settings', style: 'margin-top:16px' },
        h('h3', {}, '⚙️ Настройки тренировки'),
        h('label', {}, shuf, 'Перемешивать варианты ответов'),
        h('label', {}, auto, 'Автоматически переходить к следующему вопросу после верного ответа'),
        h('div', { class: 'muted small' }, `За каждый верный ответ: ${fmt(t.points || 1)} ${plural(Math.round(t.points || 1), 'балл', 'балла', 'баллов')}`)));
  }

  function ticketNumbers(t) { return [...new Set(t.questions.map((q) => q.ticket || 0))].filter((n) => n > 0).sort((a, b) => a - b); }
  const ticketQs = (t, n) => t.questions.filter((q) => q.ticket === n);

  function questionPicker(t, onPick) {
    const filter = h('input', { class: 'input', placeholder: 'Поиск вопроса…' });
    const sel = h('select', { class: 'input', size: 1 });
    const fill = () => {
      const q = filter.value.trim().toLowerCase();
      sel.replaceChildren(...t.questions.map((x, i) => ({ x, i })).filter(({ x }) => !q || x.text.toLowerCase().includes(q))
        .map(({ x, i }) => h('option', { value: String(i) }, `${t.hasTickets && x.ticket ? 'Б' + x.ticket + ' · ' : ''}№${i + 1}. ${cut(x.text.replace(/\s+/g, ' '), 110)}`)));
    };
    filter.addEventListener('input', fill);
    fill();
    return h('div', { class: 'stack' }, filter, sel,
      h('button', { class: 'btn primary', onclick: () => { if (sel.value === '') return toast('Ничего не найдено', 'err'); onPick(t.questions[+sel.value]); } }, 'Ответить на вопрос'));
  }

  function openMenu(t) {
    if (!t.questions.length) return h('div', { class: 'empty' }, 'Нет вопросов');
    const pts = t.points || 10;
    const single = (q) => startOpen(t, [q], 'Отдельный вопрос');
    const singleCard = h('div', { class: 'card action static' }, h('div', { class: 'ic' }, '❓'), h('h3', {}, 'Спросить отдельный вопрос'),
      h('p', {}, 'Выберите любой вопрос из списка — ИИ проверит ответ'), questionPicker(t, single));
    const tickets = ticketNumbers(t);
    let cards;
    if (t.hasTickets && tickets.length) {
      const randomTicket = () => { const n = tickets[Math.floor(Math.random() * tickets.length)]; startOpen(t, ticketQs(t, n), `Билет №${n}`, randomTicket); };
      const sel = h('select', { class: 'input', style: 'width:auto' }, tickets.map((n) => h('option', { value: String(n) }, 'Билет №' + n)));
      cards = [
        action('📖', 'Читать билеты', `${tickets.length} ${plural(tickets.length, 'билет', 'билета', 'билетов')} с эталонными ответами`, () => goto('#/read/' + t.id)),
        action('🎲', 'Случайный билет', `Ответьте на все вопросы билета, максимум ${fmt(pts * (ticketQs(t, tickets[0]).length || 5))} баллов`, randomTicket),
        h('div', { class: 'card action static' }, h('div', { class: 'ic' }, '🔢'), h('h3', {}, 'Билет по номеру'), h('p', {}, 'Выберите конкретный билет'),
          h('div', { class: 'row' }, sel, h('button', { class: 'btn primary', onclick: () => { const n = +sel.value; startOpen(t, ticketQs(t, n), `Билет №${n}`); } }, 'Начать'))),
        singleCard,
      ];
    } else {
      const random5 = () => startOpen(t, shuffle(t.questions).slice(0, 5), '5 случайных вопросов', random5);
      cards = [
        action('📖', 'Читать вопросы', `${t.questions.length} вопросов с эталонными ответами`, () => goto('#/read/' + t.id)),
        action('🎲', '5 случайных вопросов', `Как билет: максимум ${fmt(pts * Math.min(5, t.questions.length))} баллов`, random5),
        singleCard,
      ];
    }
    return h('div', {}, h('div', { class: 'menu-grid' }, cards),
      h('p', { class: 'muted small', style: 'margin-top:16px' }, `🤖 Ответы проверяет ИИ-экзаменатор. Один вопрос — до ${fmt(pts)} баллов.`));
  }

  // ------------------------------------------------------------------ reading
  async function renderRead(id) {
    mount(loading());
    const t = await getTest(id);
    const head = h('div', { class: 'page-head' }, backLink('#/test/' + t.id, t.name), h('h1', {}, '📖 ' + t.name), typeBadge(t));
    if (t.type === 'closed') return readClosed(t, head);
    if (t.hasTickets && ticketNumbers(t).length) return readTickets(t, head);
    return readOpenList(t, head);
  }

  function readPaged(t, head, per, cardFn, textOf) {
    let page = 0;
    const search = h('input', { class: 'input', placeholder: '🔍 Поиск по тексту…', oninput: () => { page = 0; draw(); } });
    const top = h('div'), list = h('div'), bottom = h('div'), info = h('div', { class: 'muted small', style: 'margin:8px 0' });
    function draw() {
      const q = search.value.trim().toLowerCase();
      const items = t.questions.map((x, i) => ({ x, i })).filter(({ x }) => !q || textOf(x).toLowerCase().includes(q));
      const pages = Math.max(1, Math.ceil(items.length / per));
      page = Math.min(page, pages - 1);
      info.textContent = `Найдено: ${items.length}. Страница ${page + 1} из ${pages}`;
      const go = (p) => { page = p; draw(); window.scrollTo(0, 0); };
      top.replaceChildren(pager(pages, page, go) || '');
      bottom.replaceChildren(pager(pages, page, go) || '');
      list.replaceChildren(...items.slice(page * per, page * per + per).map(({ x, i }) => cardFn(x, i)));
      if (!items.length) list.append(h('div', { class: 'empty' }, 'Ничего не найдено'));
    }
    draw();
    mount(head, search, info, top, list, bottom);
  }

  function readClosed(t, head) {
    readPaged(t, head, 20, (q, i) => h('div', { class: 'card' },
      h('div', { class: 'qmeta' }, '№ ' + (i + 1)),
      textBlock(q.text, 'big'), imagesBlock(q.images),
      h('div', { style: 'margin-top:8px' }, q.options.map((o, k) => h('div', { class: 'read-opt' + (k === q.correct ? ' correct' : '') },
        h('span', { class: 'l' }, LETTERS[k] + ')'), h('span', {}, o), k === q.correct ? h('span', {}, ' ✓') : null)))),
    (q) => q.text + ' ' + q.options.join(' '));
  }

  function answerView(q, hidden) {
    const content = [q.answer ? h('div', { class: 'answer-box' }, q.answer) : h('div', { class: 'muted small' }, 'Эталонный ответ не указан'), imagesBlock(q.answerImages)];
    return hidden ? h('details', {}, h('summary', {}, 'Показать ответ'), content) : h('div', {}, content);
  }

  function readOpenList(t, head) {
    const hide = h('input', { type: 'checkbox' });
    let redraw;
    hide.addEventListener('change', () => redraw());
    const wrap = h('label', { class: 'row', style: 'margin-bottom:10px' }, hide, 'Скрывать ответы (для самопроверки)');
    redraw = () => readPaged(t, [head, wrap], 10, (q, i) => h('div', { class: 'card' },
      h('div', { class: 'qmeta' }, 'Вопрос ' + (i + 1)), textBlock(q.text, 'big'), imagesBlock(q.images), answerView(q, hide.checked)),
    (q) => q.text + ' ' + (q.answer || ''));
    redraw();
  }

  function readTickets(t, head) {
    const tickets = ticketNumbers(t);
    let idx = 0;
    const hide = h('input', { type: 'checkbox', onchange: () => draw() });
    const sel = h('select', { class: 'input', style: 'width:auto', onchange: () => { idx = +sel.value; draw(); } },
      tickets.map((n, i) => h('option', { value: String(i) }, 'Билет №' + n)));
    const prev = h('button', { class: 'btn', onclick: () => { idx--; draw(); } }, '← Предыдущий');
    const next = h('button', { class: 'btn', onclick: () => { idx++; draw(); } }, 'Следующий →');
    const body = h('div');
    function draw() {
      sel.value = String(idx);
      prev.disabled = idx === 0; next.disabled = idx === tickets.length - 1;
      const n = tickets[idx];
      body.replaceChildren(h('h2', {}, `Билет №${n}`), ...ticketQs(t, n).map((q, i) => h('div', { class: 'card' },
        h('div', { class: 'qmeta' }, `Вопрос ${i + 1}`), textBlock(q.text, 'big'), imagesBlock(q.images), answerView(q, hide.checked))));
      window.scrollTo(0, 0);
    }
    keyHandler = (e) => {
      if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      if (e.key === 'ArrowRight' && idx < tickets.length - 1) { idx++; draw(); }
      if (e.key === 'ArrowLeft' && idx > 0) { idx--; draw(); }
    };
    mount(head, h('div', { class: 'card row space' }, h('div', { class: 'row' }, prev, sel, next), h('label', { class: 'row' }, hide, 'Скрывать ответы')), body);
    draw();
  }

  // ------------------------------------------------------------------ closed session
  function startClosed(t, idx, opts) {
    if (!idx.length) return toast('Нет вопросов', 'err');
    const S = {
      t, opts, cur: 0, navPage: null, done: false,
      items: idx.map((i) => {
        const q = t.questions[i];
        const order = range(q.options.length);
        return { q, num: i + 1, order: opts.shuffleOptions ? shuffle(order) : order, chosen: null };
      }),
    };
    setGuard('Тест ещё не завершён. Выйти? Прогресс будет потерян.');
    window.scrollTo(0, 0);
    drawClosed(S);
  }

  function closedStats(S) {
    let right = 0, wrong = 0;
    for (const x of S.items) if (x.chosen != null) { if (x.chosen === x.q.correct) right++; else wrong++; }
    return { right, wrong, answered: right + wrong };
  }

  function drawClosed(S) {
    const N = S.items.length, it = S.items[S.cur], q = it.q, pts = S.t.points || 1;
    const { right, wrong } = closedStats(S);
    const go = (i) => { if (i < 0 || i >= N) return; S.cur = i; S.navPage = null; drawClosed(S); };
    const choose = (oi) => {
      if (it.chosen != null) return;
      it.chosen = oi;
      drawClosed(S);
      if (oi === q.correct && S.opts.autoNext && S.cur < N - 1) setTimeout(() => { if (!S.done && S.items[S.cur] === it) go(S.cur + 1); }, 700);
    };
    const np = S.navPage != null ? S.navPage : Math.floor(S.cur / NAV_PAGE);
    const pages = Math.ceil(N / NAV_PAGE);
    const tabs = pages > 1 ? h('div', { class: 'nav-tabs' }, range(pages).map((p) => h('button', {
      class: 'tab' + (p === np ? ' active' : ''), onclick: () => { S.navPage = p; drawClosed(S); },
    }, `${p * NAV_PAGE + 1}–${Math.min(N, (p + 1) * NAV_PAGE)}`))) : null;
    const grid = h('div', { class: 'nav-grid' }, S.items.slice(np * NAV_PAGE, (np + 1) * NAV_PAGE).map((x, k) => {
      const i = np * NAV_PAGE + k;
      let cls = 'nb';
      if (x.chosen != null) cls += x.chosen === x.q.correct ? ' ok' : ' bad';
      if (i === S.cur) cls += ' cur';
      return h('button', { class: cls, onclick: () => go(i) }, i + 1);
    }));
    const optsEl = h('div', { class: 'options' }, it.order.map((oi, k) => {
      let cls = 'opt';
      if (it.chosen != null) cls += oi === q.correct ? ' correct' : oi === it.chosen ? ' wrong' : ' dim';
      return h('button', { class: cls, disabled: it.chosen != null, onclick: () => choose(oi) },
        h('span', { class: 'letter' }, LETTERS[k]), h('span', {}, q.options[oi]));
    }));
    let feedback = null;
    if (it.chosen != null) {
      feedback = it.chosen === q.correct
        ? h('div', { class: 'feedback ok' }, '✓ Верно!')
        : h('div', { class: 'feedback bad' }, `✗ Неверно. Правильный ответ: ${LETTERS[it.order.indexOf(q.correct)]}) ${q.options[q.correct]}`);
    }
    mount(
      h('div', { class: 'session-bar' },
        h('div', { class: 'sb-title' }, S.t.name),
        h('div', { class: 'chips' }, h('span', { class: 'chip ok' }, '✓ ' + right), h('span', { class: 'chip bad' }, '✗ ' + wrong),
          h('span', { class: 'chip' }, 'Баллы: ' + fmt(right * pts)), h('span', { class: 'chip' }, 'Осталось: ' + (N - right - wrong))),
        h('div', { class: 'row' }, h('button', { class: 'btn danger sm', onclick: () => finishClosed(S) }, '🏁 Завершить'),
          h('button', { class: 'btn ghost sm', onclick: () => goto('#/test/' + S.t.id) }, 'Выйти'))),
      h('div', { class: 'card' }, tabs, grid),
      h('div', { class: 'card' },
        h('div', { class: 'qmeta' }, `Вопрос ${S.cur + 1} из ${N}`, it.num !== S.cur + 1 ? h('span', {}, ` · №${it.num} в тесте`) : null),
        textBlock(q.text, 'big'), imagesBlock(q.images), optsEl, feedback),
      h('div', { class: 'qnav' },
        h('button', { class: 'btn', disabled: S.cur === 0, onclick: () => go(S.cur - 1) }, '← Назад'),
        h('span', { class: 'muted hint' }, 'Клавиши: ← → и 1–5'),
        S.cur < N - 1 ? h('button', { class: 'btn primary', onclick: () => go(S.cur + 1) }, 'Далее →')
          : h('button', { class: 'btn primary', onclick: () => finishClosed(S) }, '🏁 Завершить тест')));
    keyHandler = (e) => {
      if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      if (e.key === 'ArrowRight') go(S.cur + 1);
      else if (e.key === 'ArrowLeft') go(S.cur - 1);
      else if (/^[1-9]$/.test(e.key)) { const k = +e.key - 1; if (k < it.order.length) choose(it.order[k]); }
    };
  }

  function finishClosed(S) {
    const N = S.items.length, { answered } = closedStats(S);
    if (answered < N && !confirm(`Вы ответили на ${answered} из ${N} вопросов. Завершить досрочно?`)) return;
    S.done = true; clearGuard(); keyHandler = null;
    window.scrollTo(0, 0);
    drawClosedResult(S);
  }

  function drawClosedResult(S) {
    const t = S.t, N = S.items.length, pts = t.points || 1;
    const { right, wrong, answered } = closedStats(S);
    const wrongItems = S.items.filter((x) => x.chosen != null && x.chosen !== x.q.correct);
    const skipped = S.items.filter((x) => x.chosen == null);
    const pct = Math.round((right / N) * 100);
    const wrongCard = (x) => h('div', { class: 'card' },
      h('div', { class: 'qmeta' }, '№ ' + x.num), textBlock(x.q.text, 'big'), imagesBlock(x.q.images),
      x.chosen != null ? h('div', { class: 'ans-line bad' }, '✗ Ваш ответ: ' + x.q.options[x.chosen]) : null,
      h('div', { class: 'ans-line ok' }, '✓ Правильно: ' + x.q.options[x.q.correct]));
    mount(
      h('div', { class: 'card result-hero' },
        h('div', { class: 'muted' }, t.name),
        h('div', { class: 'score-big' }, `${fmt(right * pts)} / ${fmt(N * pts)}`),
        h('div', { class: 'muted' }, 'баллов · ' + pct + '%'),
        h('div', { class: 'stats' },
          h('div', { class: 'stat' }, h('b', { style: 'color:var(--ok)' }, right), 'верно'),
          h('div', { class: 'stat' }, h('b', { style: 'color:var(--bad)' }, wrong), 'неверно'),
          h('div', { class: 'stat' }, h('b', {}, N - answered), 'без ответа')),
        h('div', { class: 'row', style: 'justify-content:center' },
          wrongItems.length ? h('button', { class: 'btn primary', onclick: () => startClosed(t, wrongItems.map((x) => x.num - 1), S.opts) }, `🔁 Проработать ошибки (${wrongItems.length})`) : null,
          h('button', { class: 'btn', onclick: () => startClosed(t, S.items.map((x) => x.num - 1), S.opts) }, 'Пройти ещё раз'),
          h('button', { class: 'btn', onclick: () => goto('#/test/' + t.id) }, 'К предмету'))),
      wrongItems.length ? [h('h2', {}, '❌ Ошибки'), wrongItems.map(wrongCard)] : h('div', { class: 'empty' }, '🎉 Ни одной ошибки!'),
      skipped.length ? h('details', { class: 'card' }, h('summary', {}, `Вопросы без ответа (${skipped.length})`), skipped.map(wrongCard)) : null);
  }

  // ------------------------------------------------------------------ open session (AI)
  function startOpen(t, questions, title, again) {
    if (!questions.length) return toast('Нет вопросов', 'err');
    const S = { t, questions, title, again, answers: questions.map(() => '') };
    setGuard('Ответы не отправлены на проверку. Выйти?');
    window.scrollTo(0, 0);
    drawOpen(S);
  }

  function drawOpen(S) {
    const t = S.t;
    const btn = h('button', { class: 'btn primary lg' }, '✅ Завершить и проверить');
    btn.addEventListener('click', () => submitOpen(S, btn));
    mount(
      h('div', { class: 'session-bar' }, h('div', { class: 'sb-title' }, `${t.name} — ${S.title}`),
        h('div', { class: 'chips' }, h('span', { class: 'chip' }, `Максимум: ${fmt((t.points || 10) * S.questions.length)} баллов`)),
        h('button', { class: 'btn ghost sm', onclick: () => goto('#/test/' + t.id) }, 'Выйти')),
      S.questions.map((q, i) => {
        const ta = h('textarea', { class: 'input answer', placeholder: 'Напишите развёрнутый ответ…', value: S.answers[i] });
        ta.addEventListener('input', () => { S.answers[i] = ta.value; autosize(ta); });
        setTimeout(() => autosize(ta));
        return h('div', { class: 'card' }, h('div', { class: 'qmeta' }, S.questions.length > 1 ? `Вопрос ${i + 1} из ${S.questions.length}` : 'Вопрос'),
          textBlock(q.text, 'big'), imagesBlock(q.images), ta);
      }),
      h('div', { style: 'text-align:center;margin-top:10px' }, btn));
  }

  async function submitOpen(S, btn) {
    const filled = S.answers.filter((a) => a.trim()).length;
    if (!filled) return toast('Напишите хотя бы один ответ', 'err');
    if (filled < S.answers.length && !confirm(`Заполнено ${filled} из ${S.answers.length}. Пустые ответы получат 0. Отправить?`)) return;
    btn.disabled = true;
    const ov = h('div', { class: 'overlay' }, h('div', { class: 'box' }, h('div', { class: 'spinner' }), '🤖 ИИ-экзаменатор проверяет ответы…', h('div', { class: 'muted small' }, 'Обычно это занимает 5–30 секунд')));
    document.body.append(ov);
    try {
      const res = await api.req('POST', '/api/grade', { testId: S.t.id, items: S.questions.map((q, i) => ({ qid: q.id, answer: S.answers[i] })) });
      S.result = res;
      clearGuard();
      window.scrollTo(0, 0);
      drawOpenResult(S);
    } catch (e) {
      toast(e.message, 'err');
      btn.disabled = false;
    } finally { ov.remove(); }
  }

  function drawOpenResult(S) {
    const t = S.t, r = S.result;
    const pct = r.max ? r.total / r.max : 0;
    const grade = pct >= 0.9 ? 'Отлично' : pct >= 0.75 ? 'Хорошо' : pct >= 0.5 ? 'Удовлетворительно' : 'Неудовлетворительно';
    const color = (s) => (s >= 8 ? 'var(--ok)' : s >= 5 ? 'var(--warn)' : 'var(--bad)');
    const block = (cls, title, items) => (items && items.length ? h('div', { class: 'fb-block ' + cls }, h('h4', {}, title), h('ul', { class: 'fb-list' }, items.map((s) => h('li', {}, s)))) : null);
    mount(
      h('div', { class: 'card result-hero' },
        h('div', { class: 'muted' }, `${t.name} — ${S.title}`),
        h('div', { class: 'score-big' }, `${fmt(r.total)} / ${fmt(r.max)}`),
        h('div', { style: 'font-weight:700' }, grade),
        r.overall ? h('p', { style: 'max-width:700px;margin:14px auto 0;text-align:left' }, r.overall) : null,
        h('div', { class: 'row', style: 'justify-content:center;margin-top:16px' },
          S.again ? h('button', { class: 'btn primary', onclick: () => S.again() }, S.title.startsWith('Билет') ? '🎲 Другой случайный билет' : '🎲 Ещё случайные вопросы') : null,
          h('button', { class: 'btn', onclick: () => startOpen(t, S.questions, S.title, S.again) }, '🔁 Ответить заново'),
          h('button', { class: 'btn', onclick: () => goto('#/test/' + t.id) }, 'К предмету'))),
      S.questions.map((q, i) => {
        const res = r.results.find((x) => x.qid === q.id) || { score: 0, points: 0, maxPoints: t.points || 10 };
        return h('div', { class: 'card' },
          h('div', { class: 'row space' }, h('div', { class: 'qmeta' }, S.questions.length > 1 ? `Вопрос ${i + 1}` : 'Вопрос'),
            h('span', { class: 'score-pill', style: 'background:' + color(res.score) }, `${res.score} / 10` + (res.maxPoints !== 10 ? ` · ${fmt(res.points)} балл.` : ''))),
          textBlock(q.text, 'big'), imagesBlock(q.images),
          res.verdict ? h('p', {}, res.verdict) : null,
          block('ok', '✅ Что сказано верно', res.correct),
          block('bad', '❌ Ошибки', res.mistakes),
          block('warn', '⚠️ Что упущено', res.missed),
          block('info', '📚 Что подучить', res.study),
          h('details', {}, h('summary', {}, 'Ваш ответ'), h('div', { class: 'answer-box' }, S.answers[i] || '(пусто)')),
          h('details', {}, h('summary', {}, 'Эталонный ответ'), answerView(q, false)));
      }));
  }

  // ------------------------------------------------------------------ admin
  async function renderAdmin() {
    if (!api.token) return drawLogin();
    mount(loading());
    try { await api.req('GET', '/api/check'); }
    catch (e) { if (e.status === 401) { api.setToken(null); return drawLogin(); } throw e; }
    const list = await api.req('GET', '/api/tests');
    const row = (t) => h('div', { class: 'trow' },
      h('div', { class: 'name' }, t.name, h('div', { class: 'muted small' },
        `${t.questionCount} вопр.` + (t.type === 'open' && t.hasTickets ? ` · ${t.ticketCount} билетов` : '') +
        (t.type === 'closed' ? (t.closedMode === 'bold' ? ' · ответ выделен жирным' : ' · ответ всегда A') : ''))),
      typeBadge(t),
      h('a', { class: 'btn sm', href: '#/test/' + t.id }, '👀 Открыть'),
      h('a', { class: 'btn sm', href: '#/admin/edit/' + t.id }, '✏️ Изменить'),
      h('button', { class: 'btn sm danger', onclick: async () => {
        if (!confirm(`Удалить «${t.name}»? Это действие нельзя отменить.`)) return;
        try { await api.req('DELETE', '/api/tests/' + t.id); testCache.delete(t.id); toast('Удалено', 'ok'); renderAdmin(); }
        catch (e) { toast(e.message, 'err'); }
      } }, '🗑'));
    mount(
      h('div', { class: 'page-head row space' }, h('h1', {}, '🛠️ Режим создателя'),
        h('div', { class: 'row' }, h('a', { class: 'btn primary', href: '#/admin/new' }, '＋ Добавить тест'),
          h('button', { class: 'btn ghost', onclick: () => { api.setToken(null); goto('#/'); } }, 'Выйти'))),
      h('div', { class: 'card' }, list.length ? list.map(row) : h('div', { class: 'empty' }, 'Тестов пока нет — нажмите «Добавить тест»')));
  }

  function drawLogin() {
    const pw = h('input', { type: 'password', class: 'input', placeholder: 'Пароль' });
    const form = h('form', { class: 'card login' }, h('h2', {}, '🔐 Режим создателя'), h('p', { class: 'muted' }, 'Введите пароль'), pw,
      h('button', { class: 'btn primary', type: 'submit', style: 'width:100%' }, 'Войти'));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      try { const r = await api.req('POST', '/api/login', { password: pw.value }); api.setToken(r.token); renderAdmin(); }
      catch (err) { toast(err.message, 'err'); pw.select(); }
    });
    mount(form);
    pw.focus();
  }

  // ------------------------------------------------------------------ editor
  async function renderEditor(id) {
    if (!api.token) return goto('#/admin');
    let E = { id: null, name: '', type: 'closed', closedMode: 'A', nOpts: 5, points: 1, hasTickets: true, perTicket: 5, qDetect: 'auto', questions: [] };
    if (id) {
      mount(loading());
      const t = await api.req('GET', '/api/tests/' + id);
      E = Object.assign(E, t, { questions: t.questions.map((q) => ({ ...q, confirmed: true })) });
    }
    Object.assign(E, { file: null, fileName: '', page: 0, onlyIssues: false, edited: false, ticketsFromHeaders: false });
    const PER = 20;
    const markDirty = () => setGuard('Есть несохранённые изменения. Выйти без сохранения?');
    const changed = () => { E.edited = true; markDirty(); };

    const settingsBox = h('div');
    const summary = h('div');
    const listBox = h('div');
    const fileLabel = h('div', { class: 'muted small' }, 'Поддерживается только .docx');

    const seg = (opts, cur, onPick) => h('div', { class: 'seg' }, opts.map(([v, label]) => h('button', { type: 'button', class: v === cur ? 'active' : '', onclick: () => onPick(v) }, label)));
    const numField = (label, val, min, max, step, on) => h('div', { class: 'field' }, h('span', { class: 'lbl' }, label),
      h('input', { type: 'number', class: 'input sm', min, max, step, value: String(val), onchange: (e) => on(e.target.value) }));

    function drawSettings() {
      const parts = [
        h('div', { class: 'field' }, h('span', { class: 'lbl' }, 'Тип экзамена'),
          seg([['closed', '🔒 Закрытый тест'], ['open', '📝 Открытый экзамен']], E.type, (v) => {
            if (v === E.type) return;
            if (E.questions.length && !confirm('Смена типа удалит текущие вопросы. Продолжить?')) return;
            E.type = v; E.questions = []; E.points = v === 'closed' ? 1 : 10; markDirty();
            drawSettings(); reparse(true);
          })),
      ];
      if (E.type === 'closed') {
        parts.push(
          h('div', { class: 'field' }, h('span', { class: 'lbl' }, 'Где правильный ответ?'),
            seg([['A', 'Всегда вариант A (первый)'], ['bold', 'Перемешанный — выделен жирным']], E.closedMode, (v) => { E.closedMode = v; markDirty(); drawSettings(); reparse(); })),
          h('div', { class: 'row' },
            numField('Вариантов ответа в вопросе', E.nOpts, 2, 10, 1, (v) => { E.nOpts = clampInt(v, 2, 10); markDirty(); reparse(); }),
            numField('Баллов за 1 вопрос', E.points, 0.1, 100, 0.5, (v) => { E.points = Math.max(0.1, parseFloat(v) || 1); markDirty(); })));
      } else {
        parts.push(
          h('div', { class: 'field' }, h('span', { class: 'lbl' }, 'Билеты'),
            seg([[true, '🎫 Вопросы разбиты на билеты'], [false, 'Билетов нет, только вопросы']], E.hasTickets, (v) => { E.hasTickets = v; markDirty(); drawSettings(); retick(); })),
          h('div', { class: 'row' },
            E.hasTickets ? numField('Вопросов в одном билете', E.perTicket, 1, 20, 1, (v) => { E.perTicket = clampInt(v, 1, 20); markDirty(); retick(); }) : null,
            numField('Баллов за 1 вопрос', E.points, 0.1, 100, 1, (v) => { E.points = Math.max(0.1, parseFloat(v) || 10); markDirty(); })),
          h('div', { class: 'field' }, h('span', { class: 'lbl' }, 'Как найти вопросы в документе'),
            h('select', { class: 'input', style: 'width:auto', onchange: (e) => { E.qDetect = e.target.value; markDirty(); reparse(); } },
              [['auto', 'Автоматически'], ['numbered', 'Вопросы пронумерованы (1. 2. 3.)'], ['bold', 'Вопросы выделены жирным'], ['list', 'Нумерованный список Word']]
                .map(([v, l]) => h('option', { value: v, selected: v === E.qDetect }, l)))));
      }
      settingsBox.replaceChildren(...parts);
    }

    async function parseFile(force) {
      if (!E.file) return;
      const p = new URLSearchParams(E.type === 'closed'
        ? { type: 'closed', mode: E.closedMode, nOpts: E.nOpts }
        : { type: 'open', hasTickets: E.hasTickets ? '1' : '0', perTicket: E.perTicket, qDetect: E.qDetect });
      summary.replaceChildren(loading('Распознаю документ…'));
      try {
        const r = await api.req('POST', '/api/parse?' + p.toString(), E.file, true);
        E.questions = r.questions;
        E.ticketsFromHeaders = !!r.ticketsFromHeaders;
        E.page = 0; E.edited = false; markDirty();
        if (!r.questions.length) toast('Не удалось найти вопросы. Проверьте настройки или формат документа.', 'err');
        else toast(`Найдено вопросов: ${r.questions.length}`, 'ok');
      } catch (e) {
        if (e.status === 401) { api.setToken(null); toast('Сессия истекла, войдите снова', 'err'); return goto('#/admin'); }
        toast(e.message, 'err');
      }
      drawList();
    }
    function reparse(force) {
      if (!E.file) { drawList(); return; }
      if (E.edited && !force && !confirm('Перераспознать документ с новыми настройками? Ваши ручные правки будут потеряны.')) return;
      parseFile();
    }
    function retick() {
      E.questions.forEach((q, i) => {
        q.ticket = !E.hasTickets ? 0 : (E.ticketsFromHeaders && q.hTicket) ? q.hTicket : Math.floor(i / E.perTicket) + 1;
      });
      drawList();
    }
    async function handleFile(file) {
      if (!file) return;
      if (!/\.docx$/i.test(file.name)) return toast('Нужен файл .docx (старый .doc пересохраните в Word как .docx)', 'err');
      if (E.questions.length && !confirm('Заменить текущие вопросы вопросами из нового файла?')) return;
      E.file = await file.arrayBuffer();
      E.fileName = file.name;
      fileLabel.textContent = '📄 ' + file.name;
      parseFile();
    }

    function closedIssue(q) {
      if (!q.text || !q.text.trim()) return 'Пустой текст вопроса';
      if (q.options.length < 2) return 'Меньше двух вариантов ответа';
      if (!q.confirmed && q.issue === 'none') return 'Жирный ответ не найден — отметьте правильный';
      if (!q.confirmed && q.issue === 'multiple') return 'Жирным выделено несколько — проверьте';
      if (!q.confirmed && q.options.length !== E.nOpts) return `Вариантов: ${q.options.length} (ожидалось ${E.nOpts})`;
      return '';
    }
    function openIssue(q) {
      if (!q.text || !q.text.trim()) return 'Пустой текст вопроса';
      if (!q.answer || !q.answer.trim()) return 'Нет эталонного ответа (ИИ будет оценивать по своим знаниям)';
      return '';
    }
    const issueOf = (q) => (E.type === 'closed' ? closedIssue(q) : openIssue(q));

    function imageEditor(obj, key, label) {
      obj[key] = obj[key] || [];
      const input = h('input', { type: 'file', accept: 'image/*', style: 'display:none' });
      input.addEventListener('change', () => {
        const f = input.files[0];
        if (!f) return;
        if (f.size > 4 * 1024 * 1024) return toast('Картинка больше 4 МБ', 'err');
        const rd = new FileReader();
        rd.onload = () => { obj[key].push(rd.result); changed(); drawList(); };
        rd.readAsDataURL(f);
      });
      return h('div', { class: 'thumbs' },
        obj[key].map((src, k) => h('div', { class: 'thumb' }, h('img', { src, onclick: () => lightbox(src) }),
          h('button', { type: 'button', title: 'Удалить', onclick: () => { obj[key].splice(k, 1); changed(); drawList(); } }, '✕'))),
        h('button', { type: 'button', class: 'btn ghost sm', onclick: () => input.click() }, '🖼 ' + label), input);
    }
    const ta = (val, rows, on, ph) => {
      const el = h('textarea', { class: 'input', rows, value: val || '', placeholder: ph || '' });
      el.addEventListener('input', () => { on(el.value); changed(); });
      setTimeout(() => autosize(el));
      return el;
    };

    function closedCard(q, i) {
      const issue = closedIssue(q);
      return h('div', { class: 'card ecard' + (issue ? ' warn' : '') },
        h('div', { class: 'ehead' }, h('b', {}, '№ ' + (i + 1)), issue ? h('span', { class: 'warn-badge' }, '⚠ ' + issue) : null, h('span', { class: 'sp' }),
          h('button', { type: 'button', class: 'btn ghost sm danger', onclick: () => { E.questions.splice(i, 1); changed(); drawList(); } }, '🗑 Удалить вопрос')),
        ta(q.text, 2, (v) => { q.text = v; }, 'Текст вопроса'),
        imageEditor(q, 'images', 'Картинка'),
        h('div', { class: 'muted small' }, 'Отметьте кружком правильный ответ:'),
        q.options.map((o, k) => {
          const inp = h('input', { class: 'input', value: o });
          inp.addEventListener('input', () => { q.options[k] = inp.value; changed(); });
          return h('div', { class: 'eopt' + (k === q.correct ? ' is-correct' : '') },
            h('input', { type: 'radio', name: 'c_' + q.id, checked: k === q.correct, title: 'Правильный ответ', onchange: () => { q.correct = k; q.confirmed = true; changed(); drawList(); } }),
            h('span', { class: 'letter' }, LETTERS[k]), inp,
            h('button', { type: 'button', class: 'btn ghost sm', title: 'Удалить вариант', onclick: () => {
              q.options.splice(k, 1);
              if (k < q.correct || q.correct >= q.options.length) q.correct = Math.max(0, q.correct - 1);
              changed(); drawList();
            } }, '✕'));
        }),
        h('div', { class: 'row', style: 'margin-top:8px' },
          h('button', { type: 'button', class: 'btn ghost sm', onclick: () => { q.options.push(''); changed(); drawList(); } }, '＋ вариант'),
          issue && q.options.length >= 2 ? h('button', { type: 'button', class: 'btn ghost sm', onclick: () => { q.confirmed = true; changed(); drawList(); } }, '✓ Всё верно') : null));
    }

    function openCard(q, i) {
      const issue = openIssue(q);
      const tIn = h('input', { type: 'number', class: 'input xs', min: 1, value: String(q.ticket || 1) });
      tIn.addEventListener('change', () => { q.ticket = clampInt(tIn.value, 1, 9999); changed(); drawSummary(); });
      return h('div', { class: 'card ecard' + (issue ? ' warn' : '') },
        h('div', { class: 'ehead' }, h('b', {}, '№ ' + (i + 1)),
          E.hasTickets ? h('label', { class: 'row' }, 'Билет №', tIn) : null,
          issue ? h('span', { class: 'warn-badge' }, '⚠ ' + issue) : null, h('span', { class: 'sp' }),
          h('button', { type: 'button', class: 'btn ghost sm danger', onclick: () => { E.questions.splice(i, 1); changed(); drawList(); } }, '🗑 Удалить')),
        h('div', { class: 'muted small' }, 'Вопрос'),
        ta(q.text, 2, (v) => { q.text = v; }, 'Текст вопроса'),
        imageEditor(q, 'images', 'Картинка к вопросу'),
        h('div', { class: 'muted small' }, 'Эталонный ответ'),
        ta(q.answer, 4, (v) => { q.answer = v; }, 'Эталонный ответ (по нему ИИ проверяет студента)'),
        imageEditor(q, 'answerImages', 'Картинка к ответу'));
    }

    function drawSummary() {
      const qs = E.questions;
      if (!qs.length) { summary.replaceChildren(); return; }
      const issues = qs.filter((q) => issueOf(q)).length;
      const tickets = E.type === 'open' && E.hasTickets ? new Set(qs.map((q) => q.ticket)).size : 0;
      const only = h('input', { type: 'checkbox', checked: E.onlyIssues, onchange: () => { E.onlyIssues = only.checked; E.page = 0; drawList(); } });
      summary.replaceChildren(h('div', { class: 'summary row space' },
        h('span', {}, `Вопросов: ${qs.length}` + (tickets ? ` · билетов: ${tickets}` : '') + (issues ? ` · ⚠ требуют проверки: ${issues}` : ' · ✓ проблем не найдено')),
        h('div', { class: 'row' },
          issues ? h('label', { class: 'row' }, only, 'Только проблемные') : null,
          E.type === 'open' && E.hasTickets ? h('button', { type: 'button', class: 'btn sm', onclick: () => { E.ticketsFromHeaders = false; retick(); changed(); } }, `Разбить по ${E.perTicket} в билете`) : null)));
    }

    function drawList() {
      drawSummary();
      const items = E.questions.map((q, i) => ({ q, i })).filter(({ q }) => !E.onlyIssues || issueOf(q));
      const pages = Math.max(1, Math.ceil(items.length / PER));
      E.page = Math.min(E.page, pages - 1);
      const go = (p) => { E.page = p; drawList(); listBox.scrollIntoView(); };
      const addBtn = h('button', { type: 'button', class: 'btn', onclick: () => {
        const last = E.questions[E.questions.length - 1];
        E.questions.push(E.type === 'closed'
          ? { id: 'n' + Math.random().toString(36).slice(2, 10), text: '', images: [], options: Array(E.nOpts).fill(''), correct: 0, confirmed: true }
          : { id: 'n' + Math.random().toString(36).slice(2, 10), text: '', images: [], answer: '', answerImages: [], ticket: last ? last.ticket || 1 : 1 });
        E.onlyIssues = false; E.page = Math.ceil(E.questions.length / PER) - 1; changed(); drawList();
      } }, '＋ Добавить вопрос вручную');
      listBox.replaceChildren(
        pager(pages, E.page, go) || '',
        ...items.slice(E.page * PER, E.page * PER + PER).map(({ q, i }) => (E.type === 'closed' ? closedCard(q, i) : openCard(q, i))),
        pager(pages, E.page, go) || '',
        h('div', { style: 'text-align:center;margin:10px 0' }, addBtn));
    }

    async function save(btn) {
      if (!E.name.trim()) return toast('Введите название предмета', 'err');
      if (!E.questions.length) return toast('Нет ни одного вопроса', 'err');
      const issues = E.type === 'closed' ? E.questions.filter((q) => closedIssue(q)).length : 0;
      if (issues && !confirm(`${issues} вопросов требуют проверки. Сохранить всё равно?`)) return;
      const payload = { name: E.name, type: E.type, closedMode: E.closedMode, nOpts: E.nOpts, points: E.points,
        hasTickets: E.hasTickets, perTicket: E.perTicket, qDetect: E.qDetect, questions: E.questions };
      btn.disabled = true; btn.textContent = 'Сохранение…';
      try {
        const r = E.id ? await api.req('PUT', '/api/tests/' + E.id, payload) : await api.req('POST', '/api/tests', payload);
        testCache.delete(r.id);
        clearGuard();
        toast('Сохранено ✓', 'ok');
        goto('#/admin');
      } catch (e) {
        toast(e.message, 'err');
        btn.disabled = false; btn.textContent = '💾 Сохранить';
      }
    }

    const nameIn = h('input', { class: 'input', value: E.name, placeholder: 'Например: Мультикультурализм' });
    nameIn.addEventListener('input', () => { E.name = nameIn.value; markDirty(); });
    const fileIn = h('input', { type: 'file', accept: '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    fileIn.addEventListener('change', () => { handleFile(fileIn.files[0]); fileIn.value = ''; });
    const drop = h('label', { class: 'dropzone' }, fileIn, h('div', { style: 'font-size:2rem' }, '📄'),
      h('b', {}, 'Нажмите или перетащите сюда .docx файл'), fileLabel);
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); handleFile(e.dataTransfer.files[0]); });
    const saveBtn = h('button', { type: 'button', class: 'btn primary' }, '💾 Сохранить');
    saveBtn.addEventListener('click', () => save(saveBtn));

    const help = h('details', { class: 'help' }, h('summary', {}, 'Какие форматы документов понимает сайт?'),
      h('ul', {},
        h('li', {}, 'Закрытые: «1. Вопрос» + 5 строк вариантов (с буквами A) B) … или без них), автонумерация Word, формат <question> / <variant>.'),
        h('li', {}, 'Режим «Всегда A»: правильный — первый вариант. На тренировке варианты перемешиваются.'),
        h('li', {}, 'Режим «Перемешанный»: правильный — вариант, выделенный жирным шрифтом.'),
        h('li', {}, 'Открытые: «1. Вопрос», далее текст эталонного ответа до следующего вопроса. Можно писать «Ответ:» перед ответом.'),
        h('li', {}, 'Билеты: либо заголовки «Билет №1», либо подряд по N вопросов (по умолчанию 5).'),
        h('li', {}, 'Картинки из документа сохраняются автоматически. После распознавания всё можно исправить вручную.')));

    drawSettings();
    mount(
      h('div', { class: 'page-head' }, backLink('#/admin', 'К списку тестов'), h('h1', {}, E.id ? '✏️ Редактирование' : '＋ Новый тест')),
      h('div', { class: 'card' },
        h('div', { class: 'field' }, h('span', { class: 'lbl' }, 'Название предмета'), nameIn),
        settingsBox),
      h('div', { class: 'card' }, h('h3', {}, '📥 Загрузка документа'), drop, help),
      summary, listBox,
      h('div', { class: 'save-bar' }, h('span', { class: 'muted small' }, 'Не забудьте сохранить изменения'), h('span', { class: 'sp' }),
        h('a', { class: 'btn ghost', href: '#/admin' }, 'Отмена'), saveBtn));
    drawList();
  }

  route();
})();
