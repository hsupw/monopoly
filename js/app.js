/* 大富翁介面層：負責畫面、動畫、音效、存檔與玩家輸入。規則全部在 engine.js。 */
(function () {
'use strict';
const E = window.MonopolyEngine, AI = window.MonopolyAI, Theme = window.MonopolyTheme;
const {RULES, CELL, CELLS, WHEELS, LV_NAME, GROUPS, GROUP_CELLS, fmt, msg, upCost, rentAt, rentOf, hasSet, ownedBy, totalAssets, buildLabel} = E;

const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, m => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[m]));
const nameHtml = p => `<b style="color:${p.color}">${esc(p.name)}</b>`;
// 標題列擠不下完整金額時的縮寫：$20,500 → 20.5k（手機上寧可縮寫，也不要把金額整個收掉）
// 標籤列用的縮寫金額：不管數字多大都維持 3~4 個字元，才不會愈有錢標籤愈寬。
// 129500 → 130k（不是 129.5k）、1250000 → 1.3M。精確金額在玩家面板與標籤的完整模式看得到。
const fmtShort = n => {
  const a = Math.round(Math.abs(n)), sign = n < 0 ? '-' : '';
  if (a < 1000) return sign + a;                                 // 999
  if (a < 10000) return sign + +(a / 1000).toFixed(1) + 'k';     // 9.9k
  if (a < 1e6) return sign + Math.round(a / 1000) + 'k';         // 130k
  if (a < 1e7) return sign + +(a / 1e6).toFixed(1) + 'M';        // 1.3M
  return sign + Math.round(a / 1e6) + 'M';                       // 13M
};
// Theme assets are external images; no theme JavaScript is executed.
let PANIMAL = Theme.data.characters.map(c => c.name);
const avatar = i => Theme.image(Theme.data.characters[typeof i === 'object' ? i.id : i]?.image);

/* ================= 儲存（Claude 預覽用 window.storage，其他環境用 localStorage） ================= */
const Store = {
  writeFailures: new Set(),
  reportWrite(k, ok) {
    if (ok) this.writeFailures.delete(k); else this.writeFailures.add(k);
    const status = $('#saveStatus');
    if (status) {
      status.hidden = this.writeFailures.size === 0;
      const message = status.hidden ? '' : this.writeFailures.has(SAVE_KEY) ?
        '目前無法儲存遊戲進度；關閉或重新整理頁面後，可能無法保留最新進度。' :
        '目前無法儲存遊戲設定；關閉頁面後，設定可能無法保留。';
      if (status.textContent !== message) status.textContent = message;
    }
    return ok;
  },
  async get(k) {
    if (window.storage) { try { const r = await window.storage.get(k, false); return r ? r.value : null; } catch (e) { return null; } }
    try { return localStorage.getItem(k); } catch (e) { return null; }
  },
  async set(k, v) {
    try {
      if (window.storage) await window.storage.set(k, v, false);
      else localStorage.setItem(k, v);
      return this.reportWrite(k, true);
    } catch (e) { return this.reportWrite(k, false); }
  },
  async del(k) {
    try {
      if (window.storage) await window.storage.delete(k, false);
      else localStorage.removeItem(k);
      return this.reportWrite(k, true);
    } catch (e) { return this.reportWrite(k, false); }
  }
};
const SAVE_KEY = 'monopoly-save', CFG_KEY = 'monopoly-cfg', SND_KEY = 'monopoly-sound', SPD_KEY = 'monopoly-speed', THEME_KEY = 'monopoly-theme';

/* ================= 音效（Web Audio 即時合成） ================= */
const Sound = {
  on: true, ctx: null, wheelBus: null, noiseBuf: null,
  init() {
    if (this.ctx) return this.ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try { this.ctx = new AC(); } catch (e) { this.ctx = null; }
    return this.ctx;
  },
  unlock() { const c = this.init(); if (c && c.state === 'suspended') c.resume().catch(() => {}); },
  tone(f, dur, o = {}) {
    const c = this.ctx, t = c.currentTime + (o.at || 0);
    const osc = c.createOscillator(), g = c.createGain();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(f, t);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(o.vol || .18, t + .008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g); g.connect(o.bus || c.destination);
    osc.start(t); osc.stop(t + dur + .02);
  },
  // 共用一段 1 秒白噪音，每次隨機取一段並以增益包絡淡出
  noise(dur, o = {}) {
    const c = this.ctx, t = c.currentTime + (o.at || 0);
    if (!this.noiseBuf) {
      const len = c.sampleRate, buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.noiseBuf = buf;
    }
    const src = c.createBufferSource(), fl = c.createBiquadFilter(), g = c.createGain();
    src.buffer = this.noiseBuf; fl.type = o.ftype || 'bandpass'; fl.frequency.value = o.freq || 2000;
    g.gain.setValueAtTime(o.vol || .15, t);
    g.gain.linearRampToValueAtTime(0, t + dur);
    src.connect(fl); fl.connect(g); g.connect(o.bus || c.destination);
    src.start(t, Math.random() * (1 - dur), dur);
  },
  play(name, arg) {
    if (!this.on) return;
    const c = this.init(); if (!c) return;
    try { SFX[name] && SFX[name].call(this, arg); } catch (e) {}
  },
  stopWheel() { if (this.wheelBus) { try { this.wheelBus.disconnect(); } catch (e) {} this.wheelBus = null; } }
};
const SFX = {
  rattle() { this.noise(.05, {freq: 2600 + Math.random() * 1200, vol: .09}); },
  diceStop() { this.tone(170, .12, {to: 90, vol: .3}); this.noise(.04, {freq: 1200, vol: .12}); },
  step() { this.tone(880, .05, {type: 'triangle', vol: .12}); },
  coin() { [988, 1319, 1760].forEach((f, i) => this.tone(f, .16, {type: 'square', vol: .05, at: i * .07})); },
  lose() { this.tone(520, .28, {type: 'triangle', to: 220, vol: .16}); },
  buy() { this.tone(1568, .12, {vol: .14}); this.tone(2093, .35, {vol: .14, at: .09}); this.noise(.05, {freq: 5000, vol: .05}); },
  build(n = 1) { for (let k = 0; k < n * 2; k++) { const a = k * .16; this.tone(220, .09, {to: 120, vol: .3, at: a}); this.noise(.05, {freq: 900, vol: .15, at: a}); } },
  double() { [523, 659, 784, 1047].forEach((f, i) => this.tone(f, .14, {type: 'triangle', vol: .13, at: i * .06})); },
  jail() { this.tone(110, .45, {type: 'sawtooth', to: 70, vol: .12}); this.noise(.25, {ftype: 'lowpass', freq: 500, vol: .3}); },
  portal() { this.tone(300, .55, {to: 1600, vol: .12}); this.tone(450, .55, {type: 'triangle', to: 2400, vol: .06, at: .05}); },
  wheel(dur) {  // 越轉越慢的滴答聲，對應輪盤減速
    const c = this.ctx; this.stopWheel();
    const bus = c.createGain(); bus.connect(c.destination); this.wheelBus = bus;
    const N = 44;
    for (let k = 1; k <= N; k++) this.tone(1500, .03, {type: 'square', vol: .035, at: (1 - Math.pow(1 - k / N, 1 / 3)) * dur, bus});
  },
  ding() { this.tone(1760, .5, {vol: .16}); this.tone(2637, .4, {vol: .06, at: .01}); },
  bankrupt() { [523, 440, 349, 262].forEach((f, i) => this.tone(f, .3, {type: 'triangle', vol: .15, at: i * .22})); },
  win() { [[523, 0, .14], [659, .14, .14], [784, .28, .14], [1047, .42, .6]].forEach(([f, a, d]) => { this.tone(f, d, {type: 'square', vol: .06, at: a}); this.tone(f / 2, d, {type: 'triangle', vol: .1, at: a}); }); }
};

/* ================= 節奏：速度、暫停、中止 ================= */
// 所有等待（計時或等玩家按鈕）都登記在 pending；中止遊戲時一次放行，引擎隨即丟出 GameAborted
const Pace = {
  fast: false, paused: false, pending: new Set(),
  wait(ms, scale = true) {
    return new Promise(res => {
      const w = {done: res, t: 0};
      const tick = () => {
        if (this.paused) { w.t = setTimeout(tick, 100); return; }
        this.pending.delete(w); res();
      };
      this.pending.add(w);
      w.t = setTimeout(tick, scale && this.fast ? ms * 0.3 : ms);
    });
  },
  hold(setup) {  // 等待使用者操作：setup(resolve) 負責把 resolve 綁到按鈕上
    return new Promise(res => {
      const w = {done: res, t: 0};
      this.pending.add(w);
      setup(v => { this.pending.delete(w); res(v); });
    });
  },
  // 等 ms（同 wait），但使用者可以提前結束：bind(finish) 掛上監聽並回傳解除監聽的函式
  waitOrAct(ms, bind, scale = true) {
    return new Promise(res => {
      let off = null;
      const w = {t: 0, done: () => { if (off) { off(); off = null; } res(); }};
      const tick = () => {
        if (this.paused) { w.t = setTimeout(tick, 100); return; }
        this.pending.delete(w); w.done();
      };
      this.pending.add(w);
      w.t = setTimeout(tick, scale && this.fast ? ms * 0.3 : ms);
      off = bind(() => { clearTimeout(w.t); this.pending.delete(w); w.done(); });
    });
  },
  gen: 0,
  cancelAll() {
    this.gen++;
    this.pending.forEach(w => { clearTimeout(w.t); w.done(); });
    this.pending.clear(); this.paused = false;
  }
};

/* ================= 圖示 ================= */
let ICON = Object.fromEntries(Object.entries(Theme.data.icons).map(([key, path]) => [key, Theme.image(path)]));
const SND_ICON = on => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/>${on ? '<path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/>' : '<path d="M17 9l5 6M22 9l-5 6"/>'}</svg>`;
const SPD_ICON = `<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M3 6l8 6-8 6zM12 6l8 6-8 6z"/></svg>`;

/* ================= 文字 ================= */
const partsHtml = (parts, s) => parts.map(x => typeof x === 'string' ? esc(x) : (s.players[x.p] ? nameHtml(s.players[x.p]) : '')).join('');

function rulesHtml() {
  const [c1, c2] = [CELL.T0.min, CELL.CJ.min];
  return Theme.text('rules', [fmt(RULES.goSalary), fmt(RULES.shortcutToll), RULES.buildPerVisit, RULES.setBonus, fmt(RULES.airRent[0]), fmt(RULES.airRent[1]), c1, c2, fmt(RULES.bail), RULES.jailTries, fmt(CELL.B4.amount), fmt(CELL.B3.amount)]);
}

function desc(c) {
  switch (c.type) {
    case 'go': return Theme.text('description.go', [fmt(RULES.goSalary)]);
    case 'chance': return Theme.text('description.chance');
    case 'fate': return Theme.text('description.fate');
    case 'jail': return Theme.text('description.jail', [c.min, fmt(RULES.bail)]);
    case 'cjail': return Theme.text('description.cjail', [c.min]);
    case 'rest': return Theme.text('description.rest');
    case 'fork': return Theme.text('description.fork', [fmt(RULES.shortcutToll)]);
    case 'path': return Theme.text('description.path', [fmt(RULES.shortcutToll)]);
    case 'portal': return Theme.text('description.portal', [c.fee ? Theme.text('portal.pay', [fmt(c.fee)]) : Theme.text('portal.free'), Theme.text(CELL[c.target].r === 2 ? 'portal.left' : 'portal.right')]);
    case 'tax': return Theme.text('description.tax', [fmt(c.amount)]);
    case 'bonus': return Theme.text('description.bonus', [fmt(c.amount)]);
  }
  return '';
}

// 某格對玩家的簡短提示（岔路選擇用）
function cellHint(s, p, id) {
  const c = CELL[id], o = s.owners[id];
  if (c.price) {
    if (!o) return p.cash >= c.price ? `空地，可買 ${fmt(c.price)}` : `空地（${fmt(c.price)}，錢不夠）`;
    if (o.owner === p.id) return c.type === 'prop' && o.level < E.MAX_LEVEL ? '自己的地，可加蓋' : '自己的地';
    return `<span class="neg">要付過路費 ${fmt(rentOf(s, id))}</span>`;
  }
  return {chance: esc(Theme.text('hint.chance')), fate: esc(Theme.text('hint.fate')), jail: `<span class="neg">${esc(Theme.text('hint.jail'))}</span>`, tax: `<span class="neg">罰 ${fmt(c.amount)}</span>`,
    bonus: `<span class="pos">${esc(Theme.text('hint.bonus', [fmt(c.amount)]))}</span>`, portal: esc(Theme.text('hint.portal')), go: esc(Theme.text('hint.go'))}[c.type] || esc(Theme.text('hint.rest'));
}

function fxText(s) {
  switch (s.fx) {
    case 'none': return Theme.text('effect.none');
    case 'cash': return s.v > 0 ? Theme.text('effect.cashGain', [fmt(s.v)]) : Theme.text('effect.cashPay', [fmt(-s.v)]);
    case 'jail': return Theme.text('effect.jail');
    case 'goto': return Theme.text('effect.goto', [CELL[s.to].name]);
    case 'go': return Theme.text('effect.go', [fmt(RULES.goSalary)]);
    case 'card': return Theme.text('effect.card');
  }
  return '';
}

/* ================= 輪盤 SVG ================= */
function wheelSVG(kind) {
  const R = 94, pt = (r, a) => { const t = a * Math.PI / 180; return [(100 + r * Math.sin(t)).toFixed(2), (100 - r * Math.cos(t)).toFixed(2)]; };
  let g = '';
  WHEELS[kind].segs.forEach(s => {
    const [x0, y0] = pt(R, s.start), [x1, y1] = pt(R, s.start + s.span);
    g += `<path d="M100 100L${x0} ${y0}A${R} ${R} 0 ${s.span > 180 ? 1 : 0} 1 ${x1} ${y1}Z" fill="${s.col}" stroke="#1d2140" stroke-width="2.5" stroke-linejoin="round"/>`;
  });
  WHEELS[kind].segs.forEach(s => {
    const big = s.span >= 90, [tx, ty] = pt(big ? R * .5 : R * .58, s.mid);
    const rot = s.mid <= 180 ? s.mid - 90 : s.mid + 90;
    g += `<text x="${tx}" y="${ty}" transform="rotate(${rot.toFixed(1)} ${tx} ${ty})" text-anchor="middle" dominant-baseline="central" font-size="${big ? 22 : (s.t.length > 5 ? 11.5 : 13.5)}" font-weight="900" fill="#1d2140" font-family="Noto Sans TC,PingFang TC,Microsoft JhengHei,sans-serif">${esc(s.t)}</text>`;
  });
  g += `<circle class="wheel-rim" cx="100" cy="100" r="95" fill="none" stroke="#1d2140" stroke-width="7"/><circle class="wheel-rim-light" cx="100" cy="100" r="95" fill="none" stroke="#f5ce78" stroke-width="3"/>`;
  for (let a = 0; a < 360; a += 30) {
    const [x,y] = pt(95,a);
    g += `<circle cx="${x}" cy="${y}" r="1.4" fill="#fff6d1"/>`;
  }
  g += `<circle class="wheel-hub" cx="100" cy="100" r="12" fill="#ffe3a0" stroke="#243e4d" stroke-width="2.5"/><text x="100" y="101" text-anchor="middle" dominant-baseline="central" font-size="17" font-weight="900" fill="#243e4d">${esc(WHEELS[kind].mark)}</text>`;
  return `<svg class="wheel-art wheel-${kind}" viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${g}</svg>`;
}

/* ================= 狀態 ================= */
const ROWS = 6, COLS = 9;
let game = null;        // 進行中的 E.Game
let view = null;        // 畫面顯示的狀態（遊戲中 = game.s；開局前是預覽）
let cellEls = {};
let tokenEls = {};      // pid → 棋子元素；棋子活在棋盤上方的獨立圖層，靠 transform 滑動
const ui = {rolling: false, action: null};  // action：等待真人按鈕時的 resolve
const setupCfg = {cash: 20000, rounds: 20, count: 3, players: [{name: '玩家一', ai: false}, {name: '玩家二', ai: false}, {name: '玩家三', ai: false}, {name: '玩家四', ai: false}]};
const inGame = () => !!game && view === game.s;
const previewState = () => E.createState({players: setupCfg.players.slice(0, setupCfg.count), cash: setupCfg.cash, rounds: setupCfg.rounds, seed: 1});

/* ================= 操作區拖曳 ================= */
function createTurnDrag(box, card, boundary) {
  const offset = {x: 0, y: 0};
  let drag = null;
  const interactive = 'button, a, input, select, textarea, [role="button"], [contenteditable], .actions';
  function range(size, viewport, start, end) {
    // Oversized panels must be movable far enough to reveal either edge.
    if (size > viewport - 16) return [viewport - size - 8, 8];
    const min = Math.min(Math.max(0, start) + 8, Math.max(8, viewport - size - 8));
    return [min, Math.max(min, Math.min(viewport, end) - size - 8)];
  }
  function fit(x = offset.x, y = offset.y) {
    if (!box.classList.contains('show')) return;
    const rect = box.getBoundingClientRect(), area = boundary.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const [minX, maxX] = range(rect.width, document.documentElement.clientWidth, area.left, area.right);
    const [minY, maxY] = range(rect.height, innerHeight, area.top, area.bottom);
    const left = rect.left + x - offset.x, top = rect.top + y - offset.y;
    offset.x = x + Math.max(minX, Math.min(maxX, left)) - left;
    offset.y = y + Math.max(minY, Math.min(maxY, top)) - top;
    box.style.setProperty('--turn-x', offset.x + 'px');
    box.style.setProperty('--turn-y', offset.y + 'px');
  }
  function cancel() {
    if (!drag) return;
    const id = drag.id; drag = null;
    card.classList.remove('dragging');
    if (card.hasPointerCapture?.(id)) card.releasePointerCapture(id);
  }
  card.addEventListener('pointerdown', e => {
    // Buttons keep their native tap/click behavior and never capture a drag.
    if (drag || !box.classList.contains('show') || e.button !== 0 || e.isPrimary === false || e.target.closest(interactive)) return;
    drag = {id: e.pointerId, x: e.clientX, y: e.clientY, startX: offset.x, startY: offset.y, moving: false};
    card.setPointerCapture?.(e.pointerId);
  });
  card.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    if (e.pointerType === 'mouse' && e.buttons === 0) { cancel(); return; }
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moving && Math.hypot(dx, dy) < 6) return;
    drag.moving = true; card.classList.add('dragging');
    e.preventDefault();
    fit(drag.startX + dx, drag.startY + dy);
  });
  const finish = e => { if (drag && e.pointerId === drag.id) cancel(); };
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) card.addEventListener(event, finish);
  window.addEventListener('blur', cancel);
  return {fit, cancel};
}
const TurnDrag = createTurnDrag($('#diceFloat'), $('#turn'), $('#boardWrap'));

/* ================= 棋盤 ================= */
function cellInner(c) {
  switch (c.type) {
    case 'prop': case 'airport':
      return `<div class="band" style="--bc:${c.color}">${fmt(c.price)}</div><div class="ico">${ICON[c.icon]}</div><div class="nm">${esc(c.name)}</div>`;
    case 'chance': return `<div class="mark">${esc(WHEELS.chance.mark)}</div><div class="nm sm">${esc(c.name)}</div>`;
    case 'fate':   return `<div class="mark">${esc(WHEELS.fate.mark)}</div><div class="nm sm">${esc(c.name)}</div>`;
    case 'go':     return `<div class="go-word">${esc(Theme.text('board.go'))}</div><div class="nm sm">+${fmt(RULES.goSalary)}</div><div class="go-arrow rot">${ICON.up}</div>`;
    case 'jail':   return `<div class="ico">${ICON.jail}</div><div class="nm">${esc(c.name)}</div><div class="sub">${esc(Theme.text('jail.exitHint', [c.min]))}</div>`;
    case 'rest':   return `<div class="ico">${ICON.ban}</div><div class="nm sm">${esc(c.name)}</div>`;
    case 'fork':   return `<div class="ico rot">${ICON.fork}</div><div class="nm sm">${esc(c.name)}</div>`;
    case 'path':   return `<div class="ico rot">${ICON.down}</div><div class="nm sm">${esc(c.name)}</div><div class="sub">通行費 ${fmt(RULES.shortcutToll)}</div>`;
    case 'portal': return `<div class="ico">${ICON.tv}</div><div class="nm sm">${esc(c.name)}</div><div class="sub">${c.fee ? fmt(c.fee) : '免費'}</div>`;
    case 'tax':    return `<div class="ico">${ICON.warn}</div><div class="nm sm">${esc(c.name)}</div><div class="sub neg">-${fmt(c.amount)}</div>`;
    case 'bonus':  return `<div class="ico">${ICON.coin}</div><div class="nm sm">${esc(c.name)}</div><div class="sub pos">+${fmt(c.amount)}</div>`;
  }
  return '';
}

function makeCellButton(el, id, label) {
  el.tabIndex = 0;
  el.setAttribute('role', 'button');
  el.setAttribute('aria-label', label);
  el.addEventListener('click', () => showInfo(id));
  el.addEventListener('keydown', e => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target === el) { e.preventDefault(); if (!e.repeat) showInfo(id); }
  });
}

function buildBoard() {
  const b = $('#board'); b.innerHTML = ''; cellEls = {}; tokenEls = {};
  CELLS.forEach(c => {
    if (c.type === 'cjail') return;
    const el = document.createElement('div');
    el.className = 'cell t-' + c.type;
    el.dataset.r = c.r; el.dataset.c = c.c;
    el.innerHTML = cellInner(c);
    makeCellButton(el, c.id, c.price ? `${c.name}，地價 ${fmt(c.price)}` : c.name);
    b.appendChild(el); cellEls[c.id] = el;
  });
  const L = document.createElement('div');
  L.className = 'interior in-left'; L.dataset.area = '1,4,1,3';
  L.innerHTML = `<div class="cjail"><div class="cj-text"><b>${esc(CELL.CJ.name)}</b><span>${esc(Theme.text('jail.exitHint', [CELL.CJ.min]))}</span></div></div>
    <div class="wheel-mini">${wheelSVG('chance')}</div><div class="deck"><span class="dmark chance">${esc(WHEELS.chance.mark)}</span>${esc(WHEELS.chance.title)}</div>`;
  const R = document.createElement('div');
  R.className = 'interior in-right'; R.dataset.area = '1,4,5,7';
  R.innerHTML = `<div class="wheel-mini">${wheelSVG('fate')}</div><div class="deck"><span class="dmark fate">${esc(WHEELS.fate.mark)}</span>${esc(WHEELS.fate.title)}</div>`;
  b.append(L, R);
  cellEls.CJ = L.querySelector('.cjail');
  makeCellButton(cellEls.CJ, 'CJ', CELL.CJ.name);
  const exit = document.createElement('div');
  exit.className = 'cj-exit'; exit.setAttribute('aria-hidden', 'true');
  b.appendChild(exit);
  // 棋子放在覆蓋整個棋盤的圖層，換格時只改 transform，就能補間滑動
  const layer = document.createElement('div');
  layer.className = 'token-layer'; layer.id = 'tokenLayer';
  b.appendChild(layer);
}

function placeAll() {
  const b = $('#board'), portrait = b.classList.contains('portrait');
  b.querySelectorAll('[data-r]').forEach(el => {
    const r = +el.dataset.r, c = +el.dataset.c;
    el.style.gridRow = portrait ? c + 1 : r + 1;
    el.style.gridColumn = portrait ? ROWS - r : c + 1;
  });
  b.querySelectorAll('[data-area]').forEach(el => {
    const [r1, r2, c1, c2] = el.dataset.area.split(',').map(Number);
    if (portrait) { el.style.gridRow = `${c1 + 1} / ${c2 + 2}`; el.style.gridColumn = `${ROWS - r2} / ${ROWS - r1 + 1}`; }
    else { el.style.gridRow = `${r1 + 1} / ${r2 + 2}`; el.style.gridColumn = `${c1 + 1} / ${c2 + 2}`; }
  });
}

const MIN_U = 44, MIN_U_PORTRAIT = 30;   // 格子下限；直向較矮的手機允許再小一點，換整個棋盤看得完
// 地主標記裡的動物 = 格子的 15%，格子小於這個尺寸就只剩輪廓，不如單純顯示顏色
const OWNDOT_ICON_MIN_U = 80;

// The passage belongs to the board so the interior's overflow cannot clip it.
function placeJailExit() {
  const board = $('#board'), exit = board.querySelector('.cj-exit');
  if (!exit) return;
  const jail = cellEls.CJ.getBoundingClientRect();
  const target = cellEls[CELL.CJ.next].getBoundingClientRect();
  const rect = board.getBoundingClientRect();
  const x = rect.left + board.clientLeft, y = rect.top + board.clientTop;
  const neck = Math.max(10, parseFloat(board.style.getPropertyValue('--u')) * .22);
  const portrait = board.classList.contains('portrait');
  // Join the centre of each existing border with tangent curves, not square caps.
  const length = Math.max(6, portrait ? target.left - jail.right + .25 : jail.top - target.bottom + .25);
  const radius = Math.min(5, length / 3), span = neck + radius * 2;
  const left = `M0 0 Q${radius} 0 ${radius} ${radius} V${length-radius} Q${radius} ${length} 0 ${length}`;
  const right = `M${span} 0 Q${span-radius} 0 ${span-radius} ${radius} V${length-radius} Q${span-radius} ${length} ${span} ${length}`;
  const fill = `M0 -2 H${span} V0 Q${span-radius} 0 ${span-radius} ${radius} V${length-radius} Q${span-radius} ${length} ${span} ${length} V${length+2} H0 V${length} Q${radius} ${length} ${radius} ${length-radius} V${radius} Q${radius} 0 0 0 Z`;
  const arrow = Math.min(3, neck / 5, length / 4);
  exit.innerHTML = `<svg viewBox="0 0 ${portrait ? length : span} ${portrait ? span : length}" aria-hidden="true"><g${portrait ? ' transform="translate(' + length + ' 0) rotate(90)"' : ''}><path class="cj-passage-fill" d="${fill}"/><path class="cj-passage-edge" d="${left} ${right}"/><path class="cj-passage-arrow" d="M${span/2-arrow} ${length/2+arrow/2} l${arrow} -${arrow} ${arrow} ${arrow}"/></g></svg>`;
  Object.assign(exit.style, portrait ? {
    left: (jail.right - x - 1.25) + 'px', top: ((target.top + target.bottom - span) / 2 - y) + 'px',
    width: length + 'px', height: span + 'px'
  } : {
    left: ((target.left + target.right - span) / 2 - x) + 'px', top: (target.bottom - y + 1) + 'px',
    width: span + 'px', height: length + 'px'
  });
}

// 版面二選一。玩家詳情在任何裝置上都是浮動面板（由標題列標籤叫出），沒有常駐側欄，
// 所以棋盤每種裝置都吃得到整個寬度。
//   portrait  直向：棋盤直立置中，操作列浮在棋盤中央
//   landscape 橫向：棋盤置中，操作列浮在棋盤中央
const chooseLayout = (vw, vh) => vh > vw * 1.05 ? 'portrait' : 'landscape';

function layout() {
  TurnDrag.cancel();
  const vw = document.documentElement.clientWidth, vh = innerHeight;
  const mode = chooseLayout(vw, vh);
  const portrait = mode === 'portrait', body = document.body;
  body.dataset.layout = mode;
  const b = $('#board');
  b.classList.toggle('portrait', portrait);
  const cols = portrait ? ROWS : COLS, rows = portrait ? COLS : ROWS;
  const headH = $('.top').offsetHeight, wrapW = $('#boardWrap').clientWidth;
  document.documentElement.style.setProperty('--head-h', headH + 'px');
  const availW = wrapW - 6 - 2 * (cols - 1);
  // 擲骰卡浮在棋盤上，不占版面高度，只要先把內容畫好即可
  renderPanel();
  // 棋盤下方的玩家標籤列：高度由 CSS 的 --chips-h 決定，直接讀值不量元素，版面才不會互相牽動
  const chipsH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--chips-h')) || 56;
  // 34 = .layout 上下留白 4+16 與棋盤到標籤列的 gap 14；6 = 棋盤外框
  const availH = vh - headH - chipsH - 34 - 6 - 2 * (rows - 1);
  const floor = portrait ? MIN_U_PORTRAIT : MIN_U;
  const u = Math.floor(Math.min(availW / cols, Math.max(availH / rows, floor)));
  b.style.setProperty('--u', u + 'px');
  b.classList.toggle('mini-own', u < OWNDOT_ICON_MIN_U);   // 小格子：地主標記只留顏色
  b.style.gridTemplateColumns = `repeat(${cols}, ${u}px)`;
  b.style.gridTemplateRows = `repeat(${rows}, ${u}px)`;
  placeAll();
  placeJailExit();
  // 標題列與玩家標籤列都對齊棋盤的左右邊界，不超出棋盤的寬度範圍
  document.documentElement.style.setProperty('--board-w', b.offsetWidth + 'px');
  // 操作區預設位置由 CSS 決定，拖曳偏移會在版面更新後重新校正。
  // 兩列的可用寬度都跟著棋盤變，重新決定精簡程度（高度固定，不會反過來影響棋盤）。
  // --board-w 剛寫進去，瀏覽器不一定已經把新的 max-width 算到元素上，下一幀再確認一次。
  fitTop();
  fitChips();
  requestAnimationFrame(() => { fitTop(); fitChips(); });
  renderTokens(null, true);   // 格子位置變了，棋子直接就位
  Popover.all.forEach(p => { if (p.isOpen) p.position(); });
  TurnDrag.fit();
}

/* ================= 繪製 ================= */
// 每位玩家一個長駐元素，改變 transform 讓它滑到目標格；snap = 立刻就位不補間
function renderTokens(movingId, snap) {
  const s = view, layer = $('#tokenLayer');
  if (!layer) return;
  if (!inGame()) { layer.innerHTML = ''; tokenEls = {}; return; }
  const board = $('#board'), br = board.getBoundingClientRect();
  const u = parseFloat(board.style.getPropertyValue('--u')) || 80;
  const size = Math.max(18, u * 0.32), gap = size * 0.72;
  const here = {};   // 同一格上的棋子並排，不互相遮住
  s.players.forEach(p => { if (p.alive) (here[p.pos] = here[p.pos] || []).push(p); });
  s.players.forEach(p => {
    let t = tokenEls[p.id];
    if (!p.alive) { if (t) { t.remove(); delete tokenEls[p.id]; } return; }
    if (!t) {
      t = document.createElement('div');
      t.className = 'token snap';    // 新棋子直接出現在起點，不要從左上角飛過來
      t.innerHTML = '<span class="token-in"></span>';
      layer.appendChild(t);
      tokenEls[p.id] = t;
    }
    const inner = t.firstElementChild, box = cellEls[p.pos];
    t.style.setProperty('--c', p.color);
    t.style.width = t.style.height = size + 'px';
    t.style.fontSize = (size * 0.74) + 'px';   // 頭像 SVG 以 1em 為邊長，留一圈白邊才看得出是圓形棋子
    if (inner.dataset.av !== String(p.id)) { inner.innerHTML = avatar(p); inner.dataset.av = p.id; }
    t.classList.toggle('active', p.id === s.turn && s.phase !== 'over');
    t.classList.toggle('moving', p.id === movingId);
    if (p.id === movingId) { inner.classList.remove('hop'); void inner.offsetWidth; inner.classList.add('hop'); }
    else inner.classList.remove('hop');
    if (!box) return;
    // 圖層對齊棋盤的內距框，所以要扣掉棋盤邊框的厚度
    const r = box.getBoundingClientRect(), mates = here[p.pos];
    const x = r.left - br.left - board.clientLeft + r.width / 2 + (mates.indexOf(p) - (mates.length - 1) / 2) * gap - size / 2;
    const y = r.top - br.top - board.clientTop + r.height - size - u * 0.05;
    if (snap) t.classList.add('snap');
    t.style.transform = `translate(${x}px, ${y}px)`;
  });
  // 位置寫完再解除 snap，下一幀起才恢復補間
  const snapped = Object.values(tokenEls).filter(t => t.classList.contains('snap'));
  if (snapped.length) requestAnimationFrame(() => snapped.forEach(t => t.classList.remove('snap')));
}

// 傳送／入獄是瞬移，不該讓棋子橫越整個棋盤：直接就位並縮放一下
function warpToken(pid) {
  const t = tokenEls[pid]; if (!t) return;
  const inner = t.firstElementChild;
  inner.classList.remove('warp'); void inner.offsetWidth; inner.classList.add('warp');
  inner.addEventListener('animationend', () => inner.classList.remove('warp'), {once: true});
}

function renderOwnership() {
  const s = view;
  E.BUYABLE.forEach(id => {
    const c = CELL[id], el = cellEls[id], band = el.querySelector('.band'), o = s.owners[id];
    if (o) {
      const ow = s.players[o.owner];
      el.classList.add('owned'); el.style.setProperty('--own', ow.color);
      const bld = c.type === 'prop' ? (o.level === E.MAX_LEVEL ? '<i class="hotel"></i>' : '<i></i>'.repeat(o.level)) : '';
      band.innerHTML = `<span class="own-dot" title="${esc(PANIMAL[ow.id])}：${esc(ow.name)}">${avatar(ow)}</span>${bld}${hasSet(s, id) ? '<span class="star">★</span>' : ''}`;
    } else {
      el.classList.remove('owned'); band.textContent = fmt(c.price);
    }
  });
}

function renderPlayers() {
  const s = view, live = inGame();
  $('#playerList').innerHTML = s.players.map(p => {
    const props = ownedBy(s, p.id).map(id => {
      const c = CELL[id], o = s.owners[id];
      return `<span class="chip" style="--bc:${c.color}">${c.type === 'airport' ? '✈' : ''}${esc(c.name)}${o.level ? ' ' + (o.level === E.MAX_LEVEL ? esc(LV_NAME[E.MAX_LEVEL]) : '▲'.repeat(o.level)) : ''}${hasSet(s, id) ? '★' : ''}</span>`;
    }).join('');
    const badges = (p.ai ? '<span class="badge">電腦</span>' : '') + (p.jail ? `<span class="badge jail">${esc(Theme.text('jail.status'))}</span>` : '') +
      (p.cards ? `<span class="badge">${esc(Theme.text('jail.card'))} ×${p.cards}</span>` : '') + (!p.alive ? '<span class="badge">破產</span>' : '');
    const active = live && p.id === s.turn && s.phase !== 'over';
    return `<div class="pl ${active ? 'active' : ''} ${p.alive ? '' : 'dead'}" id="pl-${p.id}" style="--c:${p.color}">
      <div class="tok" style="--c:${p.color}">${avatar(p)}</div>
      <div class="pl-main"><div class="pl-name">${esc(p.name)}${badges}</div><div class="pl-props">${props || '<span class="muted">尚無地產</span>'}</div></div>
      <div class="pl-money"><div class="pl-cash">${fmt(p.cash)}</div>${live && p.alive ? `<div class="pl-assets">總資產 ${fmt(totalAssets(s, p))}</div>` : ''}</div></div>`;
  }).join('');
  renderChips();
}

// 棋盤下方的玩家標籤：玩家組成不變時只更新內容，避免鍵盤焦點被重建打斷
function renderChips() {
  const s = view, live = inGame(), box = $('#pchips');
  const sig = s.players.map(p => `${p.id}:${p.name}:${p.color}`).join('|');
  if (box.dataset.sig !== sig) {
    if (playersPop.isOpen) playersPop.close(false);
    box.dataset.sig = sig;
    box.innerHTML = s.players.map(p => `<button type="button" class="pchip" id="chip-${p.id}" data-pid="${p.id}" style="--c:${p.color}" aria-controls="players" aria-expanded="false">
      <span class="tok">${avatar(p)}</span><span class="pc-name">${esc(p.name)}</span><span class="pc-jail" hidden>${ICON.jail}</span><span class="pc-cash"></span><span class="pc-cash s"></span></button>`).join('');
    box.querySelectorAll('.pchip').forEach(chip => chip.addEventListener('click', onChipClick));
  }
  s.players.forEach(p => {
    const chip = document.getElementById('chip-' + p.id);
    const active = live && p.id === s.turn && s.phase !== 'over';
    chip.classList.toggle('active', active);
    chip.classList.toggle('dead', !p.alive);
    const tokEl = chip.querySelector('.tok');
    if (tokEl.dataset.av !== String(p.id)) { tokEl.innerHTML = avatar(p); tokEl.dataset.av = p.id; }
    chip.querySelector('.pc-cash:not(.s)').textContent = p.alive ? fmt(p.cash) : '破產';
    chip.querySelector('.pc-cash.s').textContent = p.alive ? fmtShort(p.cash) : '破產';
    chip.querySelector('.pc-jail').hidden = !p.jail;
    chip.setAttribute('aria-label', `${p.name}${p.ai ? '（電腦）' : ''}，${p.alive ? '現金 ' + fmt(p.cash) : '已破產'}${p.jail ? '，' + Theme.text('jail.status') : ''}${active ? '，目前回合' : ''}`);
  });
  fitChips();
  if (playersPop.isOpen) playersPop.position();  // 標籤寬度可能變了，箭頭重新對齊
}

/* 一列放不下時要精簡到什麼程度，取決於人數、名字長短與金額位數，光看視窗寬度猜不準，
 * 所以改成量實際寬度逐級套用。每一級改完都重新讀一次 scrollWidth（會強制重新排版），
 * 而且每次都先把所有等級清掉從頭量，由窄變寬時才收得回來。 */
const CHIP_STEPS = ['hide-name', 'short-cash', 'tight'];
const CHIP_MIN_SCALE = 0.72;               // 再小就看不清楚了，寧可讓它稍微超出
// 橫向排列的元素置中時，向左溢出的部分不會算進 scrollWidth，量了會低估，
// 所以直接加總每個子元素的寬度（offsetWidth 不受 transform 影響）。陰影再留 4px。
function rowWidth(box, sel) {
  const items = box.querySelectorAll(sel);
  if (!items.length) return 0;
  const gap = parseFloat(getComputedStyle(box).columnGap) || 0;
  let w = gap * (items.length - 1) + 4;
  items.forEach(c => { w += c.offsetWidth; });
  return w;
}
// 容器扣掉左右內距後真正能放內容的寬度
function innerWidth_(box) {
  const cs = getComputedStyle(box);
  return box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
}
const chipsWidth = box => rowWidth(box, '.pchip');
function fitChips() {
  const box = $('#pchips');
  box.classList.remove(...CHIP_STEPS);
  box.style.removeProperty('--chips-scale');
  const avail = box.clientWidth;
  if (avail < 40) return;                  // 還沒排版（或被藏起來）就先不動
  for (const step of CHIP_STEPS) {
    if (chipsWidth(box) <= avail) return;
    box.classList.add(step);
  }
  // 四人同時坐牢又都是六位數金額這種極端情況，收到最小仍排不下：整排等比縮小。
  // scale 不影響 offsetWidth，所以不會回過頭來改變量到的結果。
  const need = chipsWidth(box);
  if (need > avail) box.style.setProperty('--chips-scale', Math.max(CHIP_MIN_SCALE, avail / need).toFixed(3));
}

/* 標題列同樣量寬度逐級精簡。它的寬度對齊棋盤，最窄只有 300px，
 * 但高度由 CSS 的 --top-h 固定，所以精簡到第幾級都不會影響棋盤能用的高度。 */
const TOP_STEPS = ['t1', 't2', 't3', 't4'];
function fitTop() {
  const top = $('.top');
  top.classList.remove(...TOP_STEPS);
  top.style.removeProperty('--top-scale');
  const avail = innerWidth_(top);
  if (avail < 40) return;
  for (const step of TOP_STEPS) {
    if (rowWidth(top, ':scope > *') <= avail) return;
    top.classList.add(step);
  }
  const need = rowWidth(top, ':scope > *');
  if (need > avail) top.style.setProperty('--top-scale', Math.max(CHIP_MIN_SCALE, avail / need).toFixed(3));
}

// 點標籤才打開玩家詳情（所有裝置都一樣），並捲到、閃一下被點的那位
function onChipClick(e) {
  const chip = e.currentTarget, pid = +chip.dataset.pid;
  if (playersPop.toggle(chip)) {
    const row = document.getElementById('pl-' + pid), list = $('#playerList');
    if (row) {
      list.scrollTop = Math.max(0, row.offsetTop - list.offsetTop - 4);
      row.classList.remove('focus'); void row.offsetWidth; row.classList.add('focus');
    }
  }
  if (e.detail) chip.blur();  // 滑鼠點擊後不留焦點，空白鍵仍可擲骰
}

function renderPanel() {
  const s = view, live = inGame();
  const p = s.phase === 'over' && s.ranking ? s.players[s.ranking[0]] : s.players[s.turn];  // 結束時顯示贏家
  document.documentElement.style.setProperty('--cur', p.color);
  const tok = $('#curTok'); tok.style.setProperty('--c', p.color);
  if (tok.dataset.av !== String(p.id)) { tok.innerHTML = avatar(p); tok.dataset.av = p.id; }
  $('#curName').innerHTML = esc(p.name) + (p.ai ? ' <span class="badge">電腦</span>' : '');
  let st;
  if (!live) st = '設定完成後開始遊戲';
  else if (s.phase === 'over') st = '遊戲結束';
  else if (ui.rolling) st = '擲骰中…';
  else if (game.busy) st = '行動中…';
  else if (s.phase === 'end') st = '回合結束，換下一位…';
  else if (p.jail) st = Theme.text('jail.wait', [CELL[p.jail.cell].name, p.jail.turns]);
  else if (s.extraRoll) st = '兩顆骰子點數相同，可以再擲一次！';
  else st = `位於「${CELL[p.pos].name}」，請擲骰`;
  $('#curStatus').textContent = st;
  // 窄螢幕只顯示「3/20」，文字「第…回合」由 CSS 隱藏
  $('#roundBadge').innerHTML = `<span class="rb-word">第 </span>${s.round}${s.maxRounds ? `<span class="rb-sep">/</span>${s.maxRounds}` : ''}<span class="rb-word"> 回合</span>`;
  $('#roundBadge').setAttribute('aria-label', `第 ${s.round}${s.maxRounds ? ' / ' + s.maxRounds : ''} 回合`);

  // 擲骰卡浮在棋盤正中央，只在真人要操作或正在擲骰時出現，其他時間不擋著盤面
  const show = live && s.phase !== 'over' && (ui.rolling || !!ui.action);
  $('#diceFloat').classList.toggle('show', show);
  if (!show) TurnDrag.cancel();
  requestAnimationFrame(() => TurnDrag.fit());

  const A = $('#actions'); A.innerHTML = '';
  const add = (t, v, primary, dis) => {
    const b = document.createElement('button');
    b.className = 'btn' + (primary ? ' primary' : ''); b.innerHTML = t; b.disabled = !!dis;
    b.onclick = () => act(v);
    A.appendChild(b);
  };
  if (!live || s.phase === 'over') return;
  if (p.ai) { A.innerHTML = `<div class="thinking"><span></span><span></span><span></span><b>　電腦行動中</b></div>`; return; }
  if (!ui.action) return;
  if (p.jail) {
    add(Theme.text('jail.roll', [CELL[p.jail.cell].min]), 'roll', true);
    add(Theme.text('jail.bail', [fmt(RULES.bail)]), 'bail', false, !game.canBail());
    if (p.cards > 0) add(Theme.text('jail.useCard', [p.cards]), 'card', false);
  } else {
    add(s.extraRoll ? '🎲 兩顆同點數！再擲一次' : '🎲 擲骰子', 'roll', true);
  }
}

function renderAll() { renderOwnership(); renderTokens(); renderPlayers(); renderPanel(); }

function act(v) {
  const res = ui.action;
  if (!res) return;
  ui.action = null;
  res(v);
}

/* ================= 浮動面板（玩家資訊） ================= */
// 非強制視窗：不暫停遊戲；點按鈕、點面板外、按 Esc、按 × 或跳出其他視窗時收起；同時只開一個
class Popover {
  constructor(panelSel, onOpen) {
    this.sel = panelSel; this.onOpen = onOpen;
    this.anchor = null; this.isOpen = false;
    Popover.all.push(this);
  }
  get panel() { return $(this.sel); }
  // 面板對齊觸發按鈕下方（下方放不下就改往上展開），並確保不超出畫面左右邊界
  position() {
    if (!this.anchor) return;
    const b = this.anchor.getBoundingClientRect(), vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    const w = Math.min(360, vw - 24);
    const right = Math.min(Math.max(12, vw - b.right - 6), vw - w - 12);
    const arrow = (vw - right) - (b.left + b.width / 2) - 9;
    const panel = this.panel, h = panel.offsetHeight;
    // 往下放不下、而往上放得下時才翻面（visibility:hidden 仍量得到高度）
    const up = b.bottom + 12 + h > vh - 8 && b.top - 12 - h > 8;
    panel.classList.toggle('up', up);
    const st = panel.style;
    st.setProperty('--pop-top', ((up ? b.top - 12 - h : b.bottom + 12) + scrollY) + 'px');
    st.setProperty('--pop-right', right + 'px');
    st.setProperty('--pop-arrow', Math.max(10, Math.min(w - 30, arrow)) + 'px');
  }
  open(anchor) {
    if (topOverlay()) return false;
    Popover.all.forEach(p => { if (p !== this) p.close(false); });
    if (this.anchor && this.anchor !== anchor) this.anchor.setAttribute('aria-expanded', 'false');
    this.anchor = anchor;
    this.position();
    this.isOpen = true;
    this.panel.classList.add('open');
    anchor.setAttribute('aria-expanded', 'true');
    if (this.onOpen) this.onOpen(anchor);
    return true;
  }
  close(restoreFocus) {
    if (!this.isOpen) return;
    const panel = this.panel, hadFocus = panel.contains(document.activeElement);
    this.isOpen = false;
    panel.classList.remove('open');
    if (this.anchor) this.anchor.setAttribute('aria-expanded', 'false');
    if (hadFocus) {
      if (restoreFocus && this.anchor && this.anchor.isConnected) this.anchor.focus({preventScroll: true});
      else document.activeElement.blur();
    }
  }
  // 點同一個按鈕切換；點另一個按鈕則改對齊到新按鈕
  toggle(anchor) {
    if (this.isOpen && this.anchor === anchor) { this.close(true); return false; }
    return this.open(anchor);
  }
  contains(el) { return this.panel.contains(el) || (!!this.anchor && this.anchor.contains(el)); }
  static closeAll() { Popover.all.forEach(p => p.close(false)); }
}
Popover.all = [];

const playersPop = new Popover('#players');

function toast(html) {
  const box = $('#toasts'), t = document.createElement('div');
  t.className = 'toast'; t.innerHTML = html; box.appendChild(t);
  while (box.children.length > 3) box.firstChild.remove();
  setTimeout(() => t.classList.add('out'), 2200);
  setTimeout(() => t.remove(), 2600);
}
// 金額飄字：從棋盤下方該玩家的標籤往上飄（玩家列表平常是收起來的）
function flash(pid, d) {
  let el = document.getElementById('chip-' + pid);
  if (!el) return;
  const cash = el.querySelector('.pc-cash:not(.s)'), shortCash = el.querySelector('.pc-cash.s');
  if (cash && cash.offsetWidth) el = cash;
  else if (shortCash && shortCash.offsetWidth) el = shortCash;
  const r = el.getBoundingClientRect();
  const s = document.createElement('div');
  s.className = 'money-fly ' + (d > 0 ? 'pos' : 'neg');
  s.textContent = (d > 0 ? '+' : '-') + fmt(Math.abs(d));
  s.style.left = r.left + 'px'; s.style.top = (r.top - 20) + 'px';
  document.body.appendChild(s); setTimeout(() => s.remove(), 1200);
}
function flashCell(id) {
  const el = cellEls[id]; if (!el) return;
  el.classList.remove('land'); void el.offsetWidth; el.classList.add('land');
}
// 勝利彩帶：一次性的 DOM 碎紙，飄完就自己移除
function confetti(winColor) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const cols = [winColor, ...E.PCOLORS, '#ffe45c', '#8fe3bb', '#cdbdff', '#ff8a73'];
  const box = document.createElement('div');
  box.className = 'confetti'; box.setAttribute('aria-hidden', 'true');
  let html = '';
  for (let i = 0; i < 90; i++) {
    const round = Math.random() < .35, w = 7 + Math.random() * 6;
    html += `<i style="left:${(Math.random() * 100).toFixed(1)}%;width:${w.toFixed(1)}px;height:${(w * (round ? 1 : 1.5)).toFixed(1)}px` +
      `;background:${cols[i % cols.length]}${round ? ';border-radius:50%' : ''}` +
      `;--dx:${((Math.random() - .5) * 200).toFixed(0)}px;--rot:${(Math.random() * 360).toFixed(0)}deg` +
      `;--spin:${Math.random() < .5 ? '-' : ''}${(540 + Math.random() * 720).toFixed(0)}deg` +
      `;animation-delay:${(Math.random() * .7).toFixed(2)}s;animation-duration:${(2 + Math.random() * 1.6).toFixed(2)}s"></i>`;
  }
  box.innerHTML = html;
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 4600);
}

/* ================= 視窗（焦點鎖定、鍵盤） ================= */
const OVERLAYS = ['#info', '#setup', '#modal', '#wheelModal'];  // 由上而下的疊放順序
function topOverlay() {
  for (const sel of OVERLAYS) { const o = $(sel); if (o.classList.contains('show')) return o; }
  return null;
}
function syncInert() {
  const top = topOverlay();
  $('.top').inert = $('main').inert = !!top;
  OVERLAYS.forEach(sel => { const o = $(sel); o.inert = o.classList.contains('show') && o !== top; });
}
function openOverlay(el, focusEl) {
  Popover.closeAll();  // 有視窗跳出時收起浮動面板
  el.classList.add('show'); el.dataset.openedAt = performance.now();
  syncInert();
  const f = focusEl || el.querySelector('[data-def]') || el.querySelector('.btn.primary') || el.querySelector('.btn');
  if (f) f.focus({preventScroll: true});
}
function closeOverlay(el) {
  if (el.contains(document.activeElement)) document.activeElement.blur();  // 焦點不留在隱藏的視窗裡
  el.classList.remove('show'); syncInert();
}

// buttons: [{t, v, primary, def}]；def 為鍵盤預設（未指定時用 primary）
function ask(title, body, buttons) {
  const gen = Pace.gen;
  return Pace.wait(0, false).then(() => gen !== Pace.gen ? undefined : Pace.hold(done => {  // 暫停中不開新視窗；遊戲已中止則不開
    const m = $('#modal');
    m.querySelector('.m-title').innerHTML = title;
    m.querySelector('.m-body').innerHTML = body;
    const bx = m.querySelector('.m-btns'); bx.innerHTML = '';
    buttons.forEach(b => {
      const el = document.createElement('button');
      el.className = 'btn' + (b.primary ? ' primary' : ''); el.innerHTML = b.t;
      if (b.def) el.dataset.def = '1';
      el.onclick = () => { closeOverlay(m); done(b.v); };
      bx.appendChild(el);
    });
    openOverlay(m);
  }));
}
function waitBtn(box, label) {
  return Pace.hold(done => {
    box.innerHTML = '';
    const b = document.createElement('button');
    b.className = 'btn primary'; b.textContent = label;
    b.onclick = () => { box.innerHTML = ''; done(); };
    box.appendChild(b); b.focus({preventScroll: true});
    box.closest('.overlay').dataset.openedAt = performance.now();
  });
}
// 結果已經顯示完了：等 ms 後自動關閉，期間點畫面或按鍵可立即關閉
function autoDismiss(overlay, ms) {
  overlay.dataset.openedAt = performance.now();
  // 剛顯示結果的瞬間忽略操作，避免上一個按鈕的連點直接把結果跳掉
  const settled = () => performance.now() - (+overlay.dataset.openedAt || 0) >= 300;
  return Pace.waitOrAct(ms, done => {
    const onPoint = () => { if (settled()) done(); };
    const onKey = e => {
      if (e.key !== ' ' && e.key !== 'Enter' && e.key !== 'Escape') return;
      if (e.repeat || !settled()) return;
      e.preventDefault();
      done();
    };
    overlay.addEventListener('pointerdown', onPoint);
    document.addEventListener('keydown', onKey);
    return () => {
      overlay.removeEventListener('pointerdown', onPoint);
      document.removeEventListener('keydown', onKey);
    };
  });
}
function openInfo(title, body) {
  $('#iTitle').innerHTML = title; $('#iBody').innerHTML = body;
  openOverlay($('#info'), $('#iClose'));
}

function propCard(c, s, hl) {
  const o = s.owners[c.id], owner = o ? s.players[o.owner] : null;
  let head, rows;
  if (c.type === 'prop') {
    const sel = hl != null ? hl : (o ? o.level : -1), set = !!o && hasSet(s, c.id);
    head = `<tr class="th"><td>建築</td><td>過路費</td><td>湊齊同色</td></tr>`;
    rows = LV_NAME.map((n, i) => `<tr class="${sel === i ? 'hl' : ''}"><td>${esc(n)}</td><td class="${set ? 'dim' : ''}">${fmt(rentAt(c, i))}</td><td class="${set ? '' : 'dim'}">${fmt(rentAt(c, i, {set: true}))}</td></tr>`).join('') +
      `<tr><td>每層加蓋費用</td><td colspan="2">${fmt(upCost(c))}</td></tr>`;
  } else {
    head = `<tr class="th"><td>條件</td><td colspan="2">過路費</td></tr>`;
    rows = RULES.airRent.map((r, i) => `<tr><td>擁有 ${i + 1} 座機場</td><td colspan="2">${fmt(r)}</td></tr>`).join('');
  }
  const g = GROUPS[c.group], mates = GROUP_CELLS[c.group].map(id => {
    const mo = s.owners[id];
    return `<span class="mate" style="--own:${mo ? s.players[mo.owner].color : 'transparent'}">${esc(CELL[id].name)}</span>`;
  }).join('');
  return `<div class="pcard"><div class="pcard-band" style="--bc:${c.color}"><div class="pcard-ico">${ICON[c.icon]}</div><b>${esc(c.name)}</b>
    <small>地價 ${fmt(c.price)}　${owner ? '地主：' + esc(owner.name) : '尚未售出'}</small></div>
    <table>${head}${rows}</table><div class="pcard-group">${esc(g.name)}：${mates}</div></div>`;
}

function showInfo(id) {
  const c = CELL[id], s = view;
  let body = c.price ? propCard(c, s) : `<p>${desc(c)}</p>`;
  if (inGame()) {
    const here = s.players.filter(p => p.alive && p.pos === id).map(nameHtml).join('、');
    if (here) body += `<p class="muted">目前在這裡：${here}</p>`;
  }
  openInfo(esc(c.name), body);
}

/* ================= 骰子 ================= */
const PIPS = {1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8]};
function drawDie(el, v) {
  el.innerHTML = Array.from({length: 9}, (_, i) => `<i class="${PIPS[v].includes(i) ? 'on' : ''}"></i>`).join('');
  el.setAttribute('aria-label', `${v} 點`);
}

/* ================= 引擎事件 → 畫面 ================= */
const Handlers = {
  async dice({dice: [a, b]}, g) {
    const gen = Pace.gen;
    const active = () => !g.aborted && gen === Pace.gen;
    if (!active()) return;
    ui.rolling = true; renderPanel();
    const d1 = $('#die1'), d2 = $('#die2');
    d1.classList.add('rolling'); d2.classList.add('rolling');
    for (let i = 0; i < 9; i++) {
      drawDie(d1, 1 + Math.floor(Math.random() * 6)); drawDie(d2, 1 + Math.floor(Math.random() * 6));
      if (i % 2 === 0) Sound.play('rattle');
      await Pace.wait(60);
      if (!active()) return;
    }
    d1.classList.remove('rolling'); d2.classList.remove('rolling');
    drawDie(d1, a); drawDie(d2, b); Sound.play('diceStop');
    await Pace.wait(800);  // 顯示點數後收起擲骰卡
    if (!active()) return;
    ui.rolling = false; renderPanel();
  },
  // 走遠路不該等更久：前 3 步看得清楚，之後加快；棋子的滑行時間跟著同步
  async step({pid, i}) {
    const ms = (i || 0) < 3 ? 190 : 90;
    $('#tokenLayer').style.setProperty('--tok-ms', (Pace.fast ? ms * 0.3 : ms) + 'ms');
    renderTokens(pid); Sound.play('step');
    await Pace.wait(ms);
  },
  async teleport({pid, to, kind}) {
    renderTokens(pid, true); warpToken(pid); flashCell(to);
    if (kind === 'portal') Sound.play('portal');
    await Pace.wait(350);
  },
  async jail({pid, cell}) {
    renderTokens(pid, true); warpToken(pid); flashCell(cell); renderPlayers();
    Sound.play('jail'); await Pace.wait(300);
  },
  free() { renderPlayers(); },
  cash({pid, delta, reason}) {
    renderPlayers(); flash(pid, delta);
    if (delta > 0 && reason !== 'sell') Sound.play('coin');
    else if (reason === 'pay' || reason === 'bail' || reason === 'toll') Sound.play('lose');
  },
  async land({cell}) { flashCell(cell); await Pace.wait(150); },
  // 翻牌：地產轉到側面時才換上地主的顏色，像把牌翻過來
  async buy({cell}) {
    Sound.play('buy'); renderPlayers();
    const el = cellEls[cell];
    if (!el) { renderOwnership(); return; }
    el.classList.remove('flip'); void el.offsetWidth; el.classList.add('flip');
    await Pace.wait(190);
    renderOwnership();
    await Pace.wait(230);
    el.classList.remove('flip');
  },
  build({levels}) { Sound.play('build', levels); renderOwnership(); renderPlayers(); },
  async sell() { renderOwnership(); renderPlayers(); await Pace.wait(400); },
  card({used}) { if (used) Sound.play('ding'); renderPlayers(); },
  double() { Sound.play('double'); },
  toast({m}) { toast(partsHtml(m, view)); },
  state() { renderAll(); },
  async turn({pid}, g) { renderAll(); toast(`輪到 ${nameHtml(g.s.players[pid])}`); },

  async wheel({pid, kind, index}, g) {
    const p = g.s.players[pid], W = WHEELS[kind], seg = W.segs[index];
    const m = $('#wheelModal'), rot = $('#wRot'), btns = $('#wBtns'), res = $('#wResult');
    m.dataset.kind = kind;
    $('#wTitle').innerHTML = `<span class="dmark ${kind}">${esc(W.mark)}</span>${esc(W.title)}`;
    rot.innerHTML = wheelSVG(kind);
    rot.style.transition = 'none'; rot.style.transform = 'rotate(0deg)';
    res.innerHTML = p.ai ? `${nameHtml(p)} 正在轉輪盤…` : `${nameHtml(p)}，轉動輪盤吧！`;
    btns.innerHTML = '';
    openOverlay(m, m.querySelector('.mcard'));
    if (p.ai) await Pace.wait(500); else await waitBtn(btns, '轉動輪盤');
    if (g.aborted) return;
    void rot.offsetWidth;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const dur = reduce ? 0.3 : Pace.fast ? 1.2 : 3.2;
    rot.style.transition = `transform ${dur}s cubic-bezier(.17,.85,.25,1)`;
    rot.style.transform = `rotate(${E.wheelAngle(seg, (Math.random() - .5) * seg.span * .7)}deg)`;
    if (!reduce) Sound.play('wheel', dur);
    await Pace.wait(dur * 1000 + 100, false);
    if (g.aborted) return;
    Sound.play('ding');
    res.innerHTML = `<b>${esc(seg.t)}</b>${fxText(seg)}`;
    // 結果已經看得到了，不必再按一次「確定」：自動關閉，等不及就點一下
    btns.innerHTML = '<p class="tap-hint">點一下繼續</p>';
    await autoDismiss(m, p.ai ? 1300 : 2200);
    btns.innerHTML = '';
    closeOverlay(m);
  },

  async bankrupt({pid, amount}, g) {
    const s = g.s, p = s.players[pid];
    Sound.play('bankrupt'); renderAll();
    if (s.players.some(x => x.alive && !x.ai)) await ask('破產了！', `<p>${nameHtml(p)} 付不出 ${fmt(amount)}，宣告破產出局。</p>`, [{t: '知道了', v: 1, primary: true}]);
    else { toast(`${nameHtml(p)} 破產出局！`); await Pace.wait(800); }
  },

  gameover({reason, ranking}, g) {
    const s = g.s;
    clearSave(); Sound.play('win'); renderAll();
    const medals = ['🥇', '🥈', '🥉', '4'], w = s.players[ranking[0]];
    const html = ranking.map((id, i) => {
      const p = s.players[id];
      return `<div class="rank${i ? '' : ' win'}"><span class="medal">${medals[i]}</span><div class="tok" style="--c:${p.color}">${avatar(p)}</div><b>${esc(p.name)}</b><span class="rk-v">${p.alive ? fmt(totalAssets(s, p)) : '破產'}</span></div>`;
    }).join('');
    document.documentElement.style.setProperty('--cur', w.color);
    confetti(w.color);
    const why = reason === 'rounds' ? `${s.maxRounds} 回合結束，依總資產（現金＋地產＋建築）排名` : '其他玩家都破產了';
    const trophy = '<svg class="victory-cup" viewBox="0 0 40 44" aria-hidden="true"><g fill="#f4c85f" stroke="#655330" stroke-width="2.5" stroke-linejoin="round"><path d="M10 5H3v9q0 9 12 9M30 5h7v9q0 9-12 9" fill="none"/><path d="M10 3h20v13c0 14-20 14-20 0Z"/><path d="M20 27v9m-10 5h20l-3-5H13Z"/></g><path d="M15 8v8" stroke="#fff1b0" stroke-width="3" stroke-linecap="round"/></svg>';
    const hero = `<div class="victory-hero"><div class="victory-avatar"><div class="tok" style="--c:${w.color}">${avatar(w)}</div>${trophy}</div><div class="victory-name">${esc(w.name)}</div><div class="victory-total">總資產 ${fmt(totalAssets(s,w))}</div></div>`;
    ask('本局冠軍', `${hero}<p class="muted">${why}</p>${html}`, [{t: '再玩一次', v: 1, primary: true}]).then(v => { if (v && g === game) openSetup(); });
  }
};

// 真人的決定
const Human = {
  fork(p, d, s) {
    const label = {T5: esc(Theme.text('route.outerLabel')), M1: esc(Theme.text('route.shortcutLabel'))};
    const opts = d.options.map(o => `<div><b>${label[o.first]}</b>會停在「${esc(CELL[o.to].name)}」<small>${cellHint(s, p, o.to)}${o.passGo ? '<br><span class="pos">途中經過起點</span>' : ''}${o.toll ? `<br><span class="neg">通行費 ${fmt(o.toll)}</span>` : ''}</small></div>`).join('');
    return ask('岔路口', `<p>還要走 <b>${d.remain}</b> 步，要往哪裡走？</p><div class="fork-opts">${opts}</div>`,
      [{t: Theme.text('route.outer'), v: 'T5', primary: true}, {t: Theme.text('route.shortcut', [fmt(RULES.shortcutToll)]), v: 'M1'}]);
  },
  buy(p, d, s) {
    const c = CELL[d.cell];
    const completes = GROUP_CELLS[c.group].every(id => id === c.id || (s.owners[id] && s.owners[id].owner === p.id));
    return ask(`購買 ${esc(c.name)}？`, propCard(c, s) +
      `<p class="after">${completes && c.type === 'prop' ? '<span class="pos">買下就湊齊同色地產！</span>　' : ''}購買後剩下 <b>${fmt(p.cash - d.price)}</b></p>`,
      [{t: '不買', v: false}, {t: `購買 ${fmt(d.price)}`, v: true, primary: true}]);
  },
  build(p, d, s) {
    const c = CELL[d.cell];
    const btns = [{t: '不用了', v: 0}, {t: `${buildLabel(d.level)} ${fmt(d.cost)}`, v: 1, primary: true}];
    if (d.max >= 2) btns.push({t: Theme.text('build.two', [LV_NAME[d.level + 2], fmt(d.cost * 2)]), v: 2});
    return ask(`${esc(c.name)}：要加蓋嗎？`, propCard(c, s, d.level + 1) +
      `<p class="after">蓋 1 層後剩下 <b>${fmt(p.cash - d.cost)}</b>${d.max >= 2 ? `；蓋 2 層後剩下 <b>${fmt(p.cash - d.cost * 2)}</b>` : ''}</p>`, btns);
  },
  portal(p, d) {
    const back = CELL[d.target].c === 0;
    return ask(esc(CELL[d.cell].name), `<p>${esc(Theme.text('portal.question', [d.fee ? Theme.text('portal.pay', [fmt(d.fee)]) : Theme.text('portal.free')]))}</p>
      <p class="muted">${esc(Theme.text(back ? 'portal.backHint' : 'portal.forwardHint'))}</p>`,
      [{t: '留在原地', v: false}, {t: '傳送', v: true, primary: true}]);
  }
};

const io = {
  async emit(type, d, g) { const h = Handlers[type]; if (h) await h(d, g); },
  async decide(kind, p, d, g) {
    if (p.ai) { await Pace.wait(kind === 'fork' ? 250 : 400); return AI.decide(g.s, kind, p, d); }
    return Human[kind](p, d, g.s);
  }
};

/* ================= 主流程 ================= */
async function runGame(g) {
  try {
    while (g.s.phase !== 'over') {
      g.check();
      saveGame(g);
      const s = g.s, p = g.cur;
      if (s.phase === 'roll') {
        if (p.ai) {
          renderPanel();
          await Pace.wait(650); g.check();
          const choice = AI.preRoll(s, p);
          if (choice === 'card') await g.useCard();
          else if (choice === 'bail') await g.payBail();
          if (choice !== 'roll') { await Pace.wait(300); g.check(); }
          await g.roll();
        } else {
          const choice = await Pace.hold(res => { ui.action = res; renderPanel(); });
          g.check();
          if (choice === 'bail') await g.payBail();
          else if (choice === 'card') await g.useCard();
          else await g.roll();
        }
      } else {
        renderPanel();
        await Pace.wait(p.ai ? 400 : 1000); g.check();
        await g.nextTurn();
      }
    }
  } catch (e) {
    if (!(e instanceof E.GameAborted)) { console.error(e); toast('發生錯誤，請重新開始遊戲'); }
  }
}

function stopGame() {
  if (game) game.abort();
  game = null; ui.action = null; ui.rolling = false;
  Pace.cancelAll(); Sound.stopWheel();
  ['#modal', '#wheelModal'].forEach(sel => closeOverlay($(sel)));
  document.querySelectorAll('.rolling, .cell.flip').forEach(el => el.classList.remove('rolling', 'flip'));
  document.querySelectorAll('.confetti').forEach(el => el.remove());
  syncInert();
}

function beginGame(s, note) {
  stopGame();
  game = new E.Game(s, io); view = s;
  closeOverlay($('#setup'));
  drawDie($('#die1'), 5); drawDie($('#die2'), 2);
  renderAll(); layout();
  toast(partsHtml(note, s));   // 開局／讀檔的說明，用跑馬訊息帶過
  runGame(game);
}

/* ================= 存檔 / 讀檔 ================= */
let savedGame = null, savedThemeId = 'default', themeBusy = true;
function saveGame(g) {
  if (!g || g !== game || g.busy || g.s.phase === 'over') return;
  savedGame = JSON.parse(JSON.stringify(g.s));
  savedThemeId = Theme.data.id;
  Store.set(SAVE_KEY, JSON.stringify({themeId:savedThemeId, state:savedGame}));
}
function clearSave() { savedGame = null; Store.del(SAVE_KEY); }

function renderResume() {
  const b = $('#btnResume');
  b.hidden = !savedGame;
  if (savedGame) b.innerHTML = `▶ 繼續上次的遊戲 <small>（第 ${savedGame.round} 回合・${savedGame.players.length} 人）</small>`;
}
async function resumeGame() {
  if (themeBusy) return;
  if (!savedGame || !E.validateState(savedGame)) { clearSave(); renderResume(); return; }
  Sound.unlock();
  await chooseTheme(savedThemeId, false);
  const s = JSON.parse(JSON.stringify(savedGame));
  beginGame(s, msg`📂 讀取存檔，繼續第 ${s.round} 回合`);
  toast(`繼續遊戲，輪到 ${nameHtml(s.players[s.turn])}`);
}

/* ================= 開局設定 ================= */
function themeControls(busy) {
  themeBusy = busy;
  document.querySelectorAll('#setup input, #setup button, #setup select').forEach(el => { el.disabled = busy; });
}
function renderThemeMenu() {
  const select = $('#themeSelect'); select.replaceChildren();
  Theme.catalog.forEach(t => {
    const option = document.createElement('option'); option.value = t.id; option.textContent = t.name;
    select.appendChild(option);
  });
  select.value = Theme.data.id;
  $('#themeDescription').textContent = Theme.data.description;
}
async function chooseTheme(id, remember = true) {
  themeControls(true);
  $('#themeStatus').textContent = '正在套用主題…';
  let notice = '';
  if (!Theme.catalog.some(t => t.id === id)) { id = 'default'; notice = '原先的主題已不存在，改用經典原版。'; }
  try {
    notice = (await Theme.select(id)) || notice;
  } catch (e) {
    console.warn('Theme load failed:', e);
    notice = '主題載入失敗，已保留目前主題。';
    // A save must never pick up an unrelated theme selected on the setup screen.
    if (!remember && Theme.data.id !== 'default') {
      Theme.data = Theme.normalize(Theme.base,Theme.base,'default',Theme.rootUrl); Theme.apply();
      notice = '存檔主題無法載入，改用經典原版。';
    }
  }
  PANIMAL = Theme.data.characters.map(c => c.name);
  ICON = Object.fromEntries(Object.entries(Theme.data.icons).map(([key,path]) => [key,Theme.image(path)]));
  buildBoard();
  // Player chips cache their markup; a theme change also changes their portraits.
  $('#pchips').replaceChildren();
  delete $('#pchips').dataset.sig;
  delete $('#curTok').dataset.av;
  renderAll(); renderSetup(); renderThemeMenu(); layout();
  $('#themeStatus').textContent = notice;
  if (remember) Store.set(THEME_KEY,Theme.data.id);
  themeControls(false);
  return notice;
}

function renderSetup() {
  $('#setupPlayers').innerHTML = setupCfg.players.slice(0, setupCfg.count).map((pp, i) => `<div class="sp">
    <div class="tok" style="--c:${E.PCOLORS[i]}" title="${esc(PANIMAL[i])}棋子">${avatar(i)}</div>
    <input maxlength="8" value="${esc(pp.name)}" aria-label="玩家 ${i + 1} 名稱">
    <div class="seg" data-p="${i}" role="group" aria-label="玩家 ${i + 1} 類型"><button data-v="0" aria-pressed="${!pp.ai}" class="${pp.ai ? '' : 'on'}">真人</button><button data-v="1" aria-pressed="${pp.ai}" class="${pp.ai ? 'on' : ''}">電腦</button></div>
  </div>`).join('');
  document.querySelectorAll('#setupPlayers .seg').forEach(seg => {
    seg.querySelectorAll('button').forEach(b => b.onclick = () => {
      setSeg(seg, b);
      setupCfg.players[+seg.dataset.p].ai = b.dataset.v === '1';
    });
  });
}
function setSeg(seg, on) {
  seg.querySelectorAll('button').forEach(x => { x.classList.toggle('on', x === on); x.setAttribute('aria-pressed', x === on); });
}
function syncSetupSegs() {
  document.querySelectorAll('#setup .seg[data-name]').forEach(seg => {
    const on = [...seg.querySelectorAll('button')].find(x => +x.dataset.v === setupCfg[seg.dataset.name]);
    if (on) setSeg(seg, on);
  });
}
function openSetup() {
  stopGame();
  clearSave();
  view = previewState();
  renderAll(); renderSetup(); syncSetupSegs(); renderResume();
  openOverlay($('#setup'), $('#btnStart'));
}
function saveSetupNames() {
  document.querySelectorAll('#setupPlayers input').forEach((inp, i) => {
    setupCfg.players[i].name = (inp.value.trim() || `玩家${'一二三四'[i]}`).slice(0, 8);
  });
}
function startGame() {
  if (themeBusy) return;
  saveSetupNames();
  Sound.unlock();
  Store.set(CFG_KEY, JSON.stringify(setupCfg));
  const players = setupCfg.players.slice(0, setupCfg.count);
  const s = E.createState({players, cash: setupCfg.cash, rounds: setupCfg.rounds, first: Math.floor(Math.random() * players.length)});
  const first = s.players[s.turn];
  beginGame(s, msg`🎉 遊戲開始！每人起始資金 ${fmt(setupCfg.cash)}，由 ${first} 先開始`);
  toast(`擲骰決定由 ${nameHtml(first)} 先開始`);
}

async function loadStored() {
  try {
    const c = JSON.parse(await Store.get(CFG_KEY) || 'null');
    if (c && Array.isArray(c.players) && c.players.length === 4) {
      if ([2, 3, 4].includes(c.count)) setupCfg.count = c.count;
      if ([15000, 20000, 30000].includes(c.cash)) setupCfg.cash = c.cash;
      if ([0, 15, 20, 30].includes(c.rounds)) setupCfg.rounds = c.rounds;
      c.players.forEach((pp, i) => {
        setupCfg.players[i].name = String((pp && pp.name) || setupCfg.players[i].name).slice(0, 8);
        setupCfg.players[i].ai = !!(pp && pp.ai);
      });
    }
  } catch (e) {}
  try {
    const stored = JSON.parse(await Store.get(SAVE_KEY) || 'null');
    const loaded = Theme.readSave(stored,E.validateState);
    savedThemeId = loaded.themeId;
    savedGame = loaded.state;
    if (stored && !savedGame) Store.del(SAVE_KEY);
  } catch (e) { savedGame = null; }
  if (await Store.get(SND_KEY) === '0') Sound.on = false;
  Pace.fast = await Store.get(SPD_KEY) === '1';
  const preferredTheme = await Store.get(THEME_KEY);
  if (preferredTheme && preferredTheme !== 'default') await chooseTheme(preferredTheme, false);
  renderThemeMenu();
  if (!$('#themeStatus').textContent) $('#themeStatus').textContent = Theme.notice;
  themeControls(false);
  renderToggles();
  if (!game && $('#setup').classList.contains('show')) {
    view = previewState();
    renderSetup(); syncSetupSegs(); renderResume(); renderAll();
  }
}

function renderToggles() {
  const b = $('#btnSound'); b.innerHTML = SND_ICON(Sound.on);
  b.setAttribute('aria-label', Sound.on ? '音效：開' : '音效：關'); b.setAttribute('aria-pressed', Sound.on);
  const f = $('#btnSpeed'); f.innerHTML = SPD_ICON;
  f.setAttribute('aria-label', Pace.fast ? '快速模式：開' : '快速模式：關'); f.setAttribute('aria-pressed', Pace.fast);
}

/* ================= 事件綁定 ================= */
document.querySelectorAll('#setup .seg[data-name]').forEach(seg => {
  seg.querySelectorAll('button').forEach(b => b.onclick = () => {
    setSeg(seg, b);
    if (seg.dataset.name === 'count') saveSetupNames();
    setupCfg[seg.dataset.name] = +b.dataset.v;
    if (seg.dataset.name === 'count') renderSetup();
    if (!game) { view = previewState(); renderAll(); }
  });
});
$('#btnStart').onclick = startGame;
$('#btnResume').onclick = resumeGame;
$('#themeSelect').onchange = async () => {
  if (themeBusy) return;
  saveSetupNames();
  await chooseTheme($('#themeSelect').value);
};
$('#btnSound').onclick = () => {
  Sound.on = !Sound.on; renderToggles();
  Store.set(SND_KEY, Sound.on ? '1' : '0');
  if (Sound.on) { Sound.unlock(); Sound.play('ding'); } else Sound.stopWheel();
};
$('#btnSpeed').onclick = () => {
  Pace.fast = !Pace.fast; renderToggles();
  Store.set(SPD_KEY, Pace.fast ? '1' : '0');
  toast(Pace.fast ? '⏩ 快速模式：動畫加快' : '一般速度');
};
document.addEventListener('pointerdown', () => Sound.unlock(), {once: true});
$('#setupRules').onclick = () => openInfo('遊戲規則', rulesHtml());
$('#btnRules').onclick = () => openInfo('遊戲規則', rulesHtml());
$('#playersClose').onclick = e => playersPop.close(!e.detail);
// 點面板外面收起；點其他玩家標籤交給 onChipClick 切換對齊
document.addEventListener('pointerdown', e => {
  Popover.all.forEach(p => {
    if (!p.isOpen || p.contains(e.target)) return;
    if (p === playersPop && e.target.closest && e.target.closest('.pchip')) return;
    p.close(false);
  });
}, true);
$('#iClose').onclick = () => closeOverlay($('#info'));
$('#info').addEventListener('click', e => { if (e.target.id === 'info') closeOverlay($('#info')); });
$('#btnRestart').onclick = async () => {
  if (inGame() && game.s.phase !== 'over') {
    const g = game;
    Pace.paused = true;  // 確認期間暫停遊戲
    const ok = await Pace.hold(done => {
      const m = $('#modal');
      m.querySelector('.m-title').textContent = '重新開始？';
      m.querySelector('.m-body').innerHTML = '<p>目前的遊戲進度會消失。</p>';
      const bx = m.querySelector('.m-btns'); bx.innerHTML = '';
      [['取消', false, true], ['重新開始', true, false]].forEach(([t, v, def]) => {
        const el = document.createElement('button');
        el.className = 'btn' + (v ? ' primary' : ''); el.textContent = t;
        if (def) el.dataset.def = '1';
        el.onclick = () => { closeOverlay(m); done(v); };
        bx.appendChild(el);
      });
      openOverlay(m);
    });
    Pace.paused = false;
    if (!ok || g !== game) return;
  }
  openSetup();
};

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if ($('#info').classList.contains('show')) { e.preventDefault(); closeOverlay($('#info')); }
    else {
      const open = Popover.all.find(p => p.isOpen);
      if (open) { e.preventDefault(); open.close(true); }
    }
    return;
  }
  if ((e.key !== ' ' && e.key !== 'Enter') || e.defaultPrevented) return;
  if (e.repeat) { e.preventDefault(); return; }  // 按住不放不連續觸發
  const a = document.activeElement;
  if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT')) return;
  const press = b => { e.preventDefault(); if (b && !b.disabled) b.click(); };
  const top = topOverlay();
  if (top) {
    // 視窗剛出現的瞬間忽略按鍵，避免連按時誤觸
    if (performance.now() - (+top.dataset.openedAt || 0) < 350) { e.preventDefault(); return; }
    if (a && top.contains(a) && a.matches('button')) return press(a);  // 已選取的按鈕
    return press(top.querySelector('.btn[data-def]') || top.querySelector('.btn.primary') || top.querySelector('.btn'));
  }
  if (a && a !== document.body && a.matches('button') && !a.closest('.overlay')) return press(a);
  const b = $('#diceFloat.show #actions .btn.primary:not(:disabled)');
  if (b) press(b);
});
let rsT; const relayout = () => { clearTimeout(rsT); rsT = setTimeout(layout, 80); };
addEventListener('resize', relayout);
// resize 事件不是每種情況都會來（例如捲軸出現／消失、瀏覽器分頁列變化），
// 棋盤容器的寬度一變就重算，免得棋盤沿用舊寬度算出來的格子大小。
if (window.ResizeObserver) {
  let lastWrapW = 0;
  new ResizeObserver(es => {
    const w = Math.round(es[0].contentRect.width);
    if (w && w !== lastWrapW) { lastWrapW = w; relayout(); }
  }).observe($('#boardWrap'));
  // 標籤列的可用寬度一變就重算精簡等級。列寬由版面決定、跟標籤內容無關，
  // 所以 fitChips() 不會反過來改變被監看的寬度，不會形成迴圈。
  let lastChipsW = 0;
  new ResizeObserver(es => {
    const w = Math.round(es[0].contentRect.width);
    if (w && w !== lastChipsW) { lastChipsW = w; fitChips(); }
  }).observe($('#pchips'));
  let lastTopW = 0;
  new ResizeObserver(es => {
    const w = Math.round(es[0].contentRect.width);
    if (w && w !== lastTopW) { lastTopW = w; fitTop(); }
  }).observe($('.top'));
}

/* 初始化：先畫出棋盤當背景 */
view = previewState();
buildBoard();
drawDie($('#die1'), 5); drawDie($('#die2'), 2);
renderAll(); renderSetup(); renderToggles(); layout();
themeControls(true);
openOverlay($('#setup'), $('#btnStart'));
$('#bootStatus').hidden = true;
loadStored();
if (document.fonts && document.fonts.ready) document.fonts.ready.then(layout);

// 除錯用：在主控台以 __monopoly.game 檢視目前狀態
window.__monopoly = {get game() { return game; }, get view() { return view; }, Pace, Sound};
})();
