/* 大富翁規則引擎：純邏輯，不碰 DOM。
 * 狀態（state）是可直接 JSON 序列化的純資料；Game 透過 io 與外界溝通：
 *   io.emit(type, data)          通知事件（介面可回傳 Promise 播放動畫）
 *   io.decide(kind, player, data) 詢問玩家決定（真人開視窗、電腦交給 AI）
 * 亂數由 state.rng 產生（可重現），重新整理頁面無法重擲骰子。
 */
(function (root) {
'use strict';

const Theme = root.MonopolyTheme || (typeof require === 'function' ? require('./theme.js') : null);
if (!Theme || !Theme.data) throw new Error('請先載入預設主題');
const presentation = Theme.data;
const VERSION = 2;

const RULES = {
  goSalary: 2000,
  bail: 1000,
  jailTries: 3,                          // 第 3 次擲骰失敗會強制保釋
  doublesToJail: 3,
  rentMult: [0.3, 1.2, 2.4, 4.0, 6.0],   // 空地、1~3 棟房、旅館（乘以地價）
  setBonus: 1.5,                         // 同色地產全部擁有時過路費倍率
  airRent: [800, 2400],                  // 擁有 1 / 2 座機場
  buildPerVisit: 2,                      // 停在自己地產時，一次最多加蓋幾層
  shortcutToll: 1500                     // 岔路走捷徑的通行費（付給銀行）
};
const MAX_LEVEL = 4;
const LV_NAME = presentation.levels.slice();
const PCOLORS = ['#ec4b3c', '#2f7df6', '#16a36a', '#9b51e0'];
const GO = 'B0', SHORTCUT = 'M1';

const GROUPS = JSON.parse(JSON.stringify(presentation.groups));

/* 棋盤（橫式 9×6，r=列 c=欄） */
const CELLS = [
  {id:'B0', r:5,c:0, type:'go'},
  {id:'L4', r:4,c:0, type:'prop', price:4000,  group:'orange'},
  {id:'L3', r:3,c:0, type:'prop', price:3000,  group:'orange'},
  {id:'L2', r:2,c:0, type:'portal', fee:0, target:'R4'},
  {id:'L1', r:1,c:0, type:'fate'},
  {id:'T0', r:0,c:0, type:'jail', min:6},
  {id:'T1', r:0,c:1, type:'prop', price:3000,  group:'pink'},
  {id:'T2', r:0,c:2, type:'fate'},
  {id:'T3', r:0,c:3, type:'chance'},
  {id:'T4', r:0,c:4, type:'fork'},
  {id:'T5', r:0,c:5, type:'prop', price:4000,  group:'pink'},
  {id:'T6', r:0,c:6, type:'prop', price:4000,  group:'pink'},
  {id:'T7', r:0,c:7, type:'airport', price:3000, group:'air'},
  {id:'T8', r:0,c:8, type:'jail', min:6},
  {id:'R1', r:1,c:8, type:'prop', price:5000,  group:'green'},
  {id:'R2', r:2,c:8, type:'chance'},
  {id:'R3', r:3,c:8, type:'prop', price:6000,  group:'green'},
  {id:'R4', r:4,c:8, type:'portal', fee:0, target:'L2'},
  {id:'B8', r:5,c:8, type:'rest'},
  {id:'B7', r:5,c:7, type:'prop', price:6000,  group:'blue'},
  {id:'B6', r:5,c:6, type:'airport', price:3000, group:'air'},
  {id:'B5', r:5,c:5, type:'prop', price:7000,  group:'blue'},
  {id:'B4', r:5,c:4, type:'tax', amount:3000},
  {id:'B3', r:5,c:3, type:'bonus', amount:3000},
  {id:'B2', r:5,c:2, type:'chance'},
  {id:'B1', r:5,c:1, type:'prop', price:5000,  group:'orange'},
  {id:'M1', r:1,c:4, type:'fate'},
  {id:'M2', r:2,c:4, type:'path'},
  {id:'M3', r:3,c:4, type:'prop', price:10000, group:'purple'},
  {id:'M4', r:4,c:4, type:'prop', price:8000,  group:'purple'},
  {id:'CJ', type:'cjail', min:7}
];
const CELL = {};
CELLS.forEach(c => { c.name = presentation.cells[c.id].name; c.icon = presentation.cells[c.id].icon; CELL[c.id] = c; if (c.group) c.color = GROUPS[c.group].color; });
const OUTER = ['B0','L4','L3','L2','L1','T0','T1','T2','T3','T4','T5','T6','T7','T8','R1','R2','R3','R4','B8','B7','B6','B5','B4','B3','B2','B1'];
OUTER.forEach((id, i) => CELL[id].next = OUTER[(i + 1) % OUTER.length]);
CELL.T4.next = ['T5', 'M1'];
['M1', 'M2', 'M3', 'M4', 'B4'].forEach((id, i, a) => { if (i < a.length - 1) CELL[id].next = a[i + 1]; });
CELL.CJ.next = 'T2';
const BUYABLE = CELLS.filter(c => c.price).map(c => c.id);
const AIRPORTS = CELLS.filter(c => c.type === 'airport').map(c => c.id);
const GROUP_CELLS = {};
BUYABLE.forEach(id => (GROUP_CELLS[CELL[id].group] = GROUP_CELLS[CELL[id].group] || []).push(id));

/* 輪盤：扇形角度在此預先算好（0° 為正上方、順時針） */
const WHEELS = {
  chance: {segs:[
    {fx:'none', w:1},
    {fx:'cash', v:3000,  w:1},
    {fx:'cash', v:-3000, w:1},
    {fx:'jail', w:1},
    {fx:'cash', v:-1000, w:1},
    {fx:'cash', v:2000,  w:1},
    {fx:'goto', to:'B1', w:1},
    {fx:'card', w:1}
  ]},
  fate: {segs:[
    {fx:'go',   w:1},
    {fx:'jail', w:1},
    {fx:'cash', v:1000,  w:1},
    {fx:'cash', v:-3000, w:1},
    {fx:'none', w:4}
  ]}
};
Object.entries(WHEELS).forEach(([kind, W]) => {
  W.title = presentation.wheels[kind].title; W.mark = presentation.wheels[kind].mark;
  W.segs.forEach((s, i) => { s.t = presentation.wheels[kind].segments[i].text; s.col = presentation.wheels[kind].segments[i].color; });
  W.total = W.segs.reduce((a, s) => a + s.w, 0);
  let a = 0;
  W.segs.forEach(s => { s.start = a; s.span = s.w / W.total * 360; s.mid = a + s.span / 2; a += s.span; });
});
// 輪盤要轉到的角度：讓扇形中心（加上小幅偏移）停在正上方指針下
const wheelAngle = (seg, jitter = 0, turns = 6) => 360 * turns + 360 - seg.mid + jitter;
function pickSegment(W, u) {
  let r = u * W.total;
  for (let i = 0; i < W.segs.length; i++) { r -= W.segs[i].w; if (r < 0) return i; }
  return W.segs.length - 1;
}

/* ================= 工具 ================= */
const fmt = n => '$' + Math.round(n).toLocaleString('en-US');
const isInt = n => Number.isInteger(n);
const upCost = c => Math.round(c.price / 2);

// mulberry32：狀態存在 state.rng（uint32）
function rngNext(s) {
  let t = (s.rng = (s.rng + 0x6D2B79F5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const randomSeed = () => (Math.random() * 4294967296) >>> 0;

// 訊息：字串與玩家參照的陣列，交由介面決定如何顯示（避免存 HTML）
function msg(strings, ...vals) {
  const out = [];
  strings.forEach((str, i) => {
    if (str) out.push(str);
    if (i < vals.length) {
      const v = vals[i];
      if (v && typeof v === 'object' && isInt(v.id) && 'alive' in v) out.push({p: v.id});
      else if (v !== '' && v != null) out.push(String(v));
    }
  });
  return out;
}

function themedMessage(key, values) {
  const parts = Theme.parts(key, values);
  return parts.map(v => v && typeof v === 'object' && isInt(v.id) && 'alive' in v ? {p:v.id} : String(v));
}

/* ================= 查詢 ================= */
const ownedBy = (s, pid) => Object.keys(s.owners).filter(id => s.owners[id].owner === pid);
function hasSet(s, id) {
  const o = s.owners[id], g = CELL[id].group;
  return !!o && GROUP_CELLS[g].every(x => s.owners[x] && s.owners[x].owner === o.owner);
}
function rentAt(c, level, opts = {}) {
  if (c.type === 'airport') return RULES.airRent[Math.max(0, (opts.airports || 1) - 1)];
  return Math.round(c.price * RULES.rentMult[level] * (c.rentK || 1) * (opts.set ? RULES.setBonus : 1) / 10) * 10;
}
function rentOf(s, id) {
  const o = s.owners[id], c = CELL[id];
  if (!o) return 0;
  if (c.type === 'airport') return rentAt(c, 0, {airports: AIRPORTS.filter(a => s.owners[a] && s.owners[a].owner === o.owner).length});
  return rentAt(c, o.level, {set: hasSet(s, id)});
}
function assetValue(s, id) {
  const c = CELL[id], o = s.owners[id];
  return c.price + (c.type === 'prop' ? o.level * upCost(c) : 0);
}
const totalAssets = (s, p) => p.cash + ownedBy(s, p.id).reduce((a, id) => a + assetValue(s, id), 0);
function ranking(s) {
  return [...s.players].sort((a, b) =>
    (b.alive - a.alive) || (a.alive ? totalAssets(s, b) - totalAssets(s, a) : (b.out || 0) - (a.out || 0)));
}
// 從 first 開始走 steps 步（第一步即 first），岔路一律走第一條
function peek(first, steps) {
  let pos = first, passGo = pos === GO;
  const path = [first];
  for (let i = 1; i < steps; i++) {
    let nx = CELL[pos].next;
    if (Array.isArray(nx)) nx = nx[0];
    pos = nx; path.push(pos);
    if (pos === GO) passGo = true;
  }
  return {to: pos, passGo, path};
}
const buildLabel = level => level === MAX_LEVEL - 1 ? Theme.text('build.hotel') : Theme.text('build.house', [level + 1]);

/* ================= 建立 / 驗證狀態 ================= */
function createState(cfg) {
  const first = isInt(cfg.first) && cfg.first >= 0 && cfg.first < cfg.players.length ? cfg.first : 0;
  return {
    v: VERSION,
    rng: isInt(cfg.seed) ? cfg.seed >>> 0 : randomSeed(),
    players: cfg.players.map((pp, i) => ({
      id: i, name: String(pp.name).slice(0, 8), color: PCOLORS[i], ai: !!pp.ai,
      cash: cfg.cash, pos: GO, jail: null, cards: 0, doubles: 0, alive: true, out: 0
    })),
    owners: {}, first, turn: first, round: 1, maxRounds: cfg.rounds || 0,
    phase: 'roll', extraRoll: false, ranking: null
  };
}

function validateState(s) {
  try {
    if (!s || s.v !== VERSION || !isInt(s.rng) || s.rng < 0 || s.rng > 0xFFFFFFFF) return false;
    const ps = s.players;
    if (!Array.isArray(ps) || ps.length < 2 || ps.length > 4) return false;
    const knownCell = id => typeof id === 'string' && Object.prototype.hasOwnProperty.call(CELL, id);
    const okPlayer = (p, i) => p && p.id === i && typeof p.name === 'string' && p.name.length <= 8 &&
      p.color === PCOLORS[i] && typeof p.ai === 'boolean' && typeof p.alive === 'boolean' &&
      isInt(p.cash) && p.cash >= 0 && knownCell(p.pos) && isInt(p.cards) && p.cards >= 0 &&
      isInt(p.doubles) && p.doubles >= 0 && p.doubles < RULES.doublesToJail && isInt(p.out) &&
      (p.jail === null || (typeof p.jail === 'object' && knownCell(p.jail.cell) && CELL[p.jail.cell].min &&
        p.jail.cell === p.pos && isInt(p.jail.turns) && p.jail.turns >= 0 && p.jail.turns < RULES.jailTries));
    if (!ps.every(okPlayer)) return false;
    if (ps.filter(p => p.alive).length < 2) return false;
    // 目前玩家剛在自己回合破產時，會停在 end 階段等待換人
    if (!isInt(s.turn) || !ps[s.turn] || (!ps[s.turn].alive && s.phase !== 'end') || !isInt(s.first) || !ps[s.first]) return false;
    if (!isInt(s.maxRounds) || s.maxRounds < 0 || !isInt(s.round) || s.round < 1 || (s.maxRounds && s.round > s.maxRounds)) return false;
    if (s.phase !== 'roll' && s.phase !== 'end') return false;
    if (typeof s.extraRoll !== 'boolean' || (s.extraRoll && s.phase !== 'roll')) return false;
    if (!s.owners || typeof s.owners !== 'object' || Array.isArray(s.owners)) return false;
    for (const id of Object.keys(s.owners)) {
      if (!knownCell(id)) return false;
      const c = CELL[id], o = s.owners[id];
      if (!c || !c.price || !o || !isInt(o.owner) || !ps[o.owner] || !ps[o.owner].alive) return false;
      if (!isInt(o.level) || o.level < 0 || o.level > (c.type === 'prop' ? MAX_LEVEL : 0)) return false;
    }
    return true;
  } catch (e) {
    return false;
  }
}

/* ================= 遊戲流程 ================= */
class GameAborted extends Error {
  constructor() { super('game aborted'); this.name = 'GameAborted'; }
}

class Game {
  constructor(state, io) {
    this.s = state; this.io = io || {};
    this.busy = false; this.aborted = false;
  }
  get cur() { return this.s.players[this.s.turn]; }
  abort() { this.aborted = true; }
  check() { if (this.aborted) throw new GameAborted(); }
  rand() { return rngNext(this.s); }

  async emit(type, data = {}) {
    this.check();
    if (this.io.emit) await this.io.emit(type, data, this);
    this.check();
  }
  async decide(kind, p, data) {
    this.check();
    const v = this.io.decide ? await this.io.decide(kind, p, data, this) : (kind === 'fork' ? data.options[0].first : false);
    this.check();
    return v;
  }
  toast(parts) { return this.emit('toast', {m: parts}); }
  say(parts, toastParts) { return this.toast(toastParts || parts); }

  // 包住一個完整動作：期間 busy，結束後通知重繪
  async run(fn) {
    if (this.busy) return false;
    this.check();
    this.busy = true;
    try { await fn(); } finally { this.busy = false; }
    await this.emit('state');
    return true;
  }

  canRoll() { return !this.busy && this.s.phase === 'roll'; }
  canBail() { return this.canRoll() && !!this.cur.jail && this.cur.cash >= RULES.bail; }
  canUseCard() { return this.canRoll() && !!this.cur.jail && this.cur.cards > 0; }

  roll() {
    if (!this.canRoll()) return Promise.resolve(false);
    return this.run(async () => {
      const s = this.s, p = this.cur;
      s.extraRoll = false;
      const a = 1 + Math.floor(this.rand() * 6), b = 1 + Math.floor(this.rand() * 6);
      await this.emit('dice', {pid: p.id, dice: [a, b]});
      if (p.jail) {
        await this.jailRoll(p, a, b);
      } else {
        const dbl = a === b;
        p.doubles = dbl ? p.doubles + 1 : 0;
        if (p.doubles >= RULES.doublesToJail) {
          await this.say(themedMessage('message.thirdDouble', [p, RULES.doublesToJail]));
          await this.sendToJail(p, 'CJ');
        } else {
          if (dbl) await this.emit('double', {pid: p.id});
          await this.move(p, a + b);
          await this.land(p);
          if (dbl && p.alive && !p.jail && s.phase !== 'over') s.extraRoll = true;
        }
      }
      if (s.phase !== 'over') s.phase = s.extraRoll ? 'roll' : 'end';
    });
  }

  payBail() {
    if (!this.canBail()) return Promise.resolve(false);
    return this.run(async () => {
      const p = this.cur;
      p.cash -= RULES.bail; p.jail = null;
      await this.emit('cash', {pid: p.id, delta: -RULES.bail, reason: 'bail'});
    });
  }

  useCard() {
    if (!this.canUseCard()) return Promise.resolve(false);
    return this.run(async () => {
      const p = this.cur;
      p.cards--; p.jail = null;
      await this.emit('card', {pid: p.id, used: true});
    });
  }

  nextTurn() {
    const s = this.s;
    if (this.busy || s.phase !== 'end') return Promise.resolve(false);
    return this.run(async () => {
      const n = s.players.length;
      let i = s.turn;
      // 輪回先手玩家（即使他已破產）即算新的一回合
      do { i = (i + 1) % n; if (i === s.first) s.round++; } while (!s.players[i].alive);
      if (s.maxRounds && s.round > s.maxRounds) { s.round = s.maxRounds; await this.finish('rounds'); return; }
      s.turn = i; s.phase = 'roll'; s.extraRoll = false; s.players[i].doubles = 0;
      await this.emit('turn', {pid: i});
    });
  }

  async jailRoll(p, a, b) {
    const sum = a + b, min = CELL[p.jail.cell].min;
    p.doubles = 0;
    if (sum >= min) {
      await this.say(themedMessage('message.jailSuccess', [p, sum]));
    } else if (++p.jail.turns >= RULES.jailTries) {
      await this.say(themedMessage('message.forcedBail', [p, sum, RULES.jailTries, fmt(RULES.bail)]));
      if (!await this.pay(p, RULES.bail, null)) return;
    } else {
      await this.say(themedMessage('message.jailFailure', [p, sum, min]), themedMessage('message.jailFailureShort', [min]));
      return;
    }
    p.jail = null;
    await this.emit('free', {pid: p.id});
    await this.move(p, sum);
    await this.land(p);
  }

  async sendToJail(p, id) {
    p.pos = id; p.jail = {cell: id, turns: 0}; p.doubles = 0;
    if (this.cur === p) this.s.extraRoll = false;
    await this.emit('jail', {pid: p.id, cell: id});
  }

  async move(p, n) {
    for (let i = 0; i < n; i++) {
      let nx = CELL[p.pos].next;
      if (Array.isArray(nx)) {
        const remain = n - i, toll = RULES.shortcutToll;
        const options = nx.map(first => Object.assign({first, toll: first === SHORTCUT ? toll : 0}, peek(first, remain)))
          .filter(o => o.toll <= p.cash);
        let pick = options.length > 1 ? await this.decide('fork', p, {cell: p.pos, remain, options}) : options[0].first;
        const opt = options.find(o => o.first === pick) || options[0];
        nx = opt.first;
        if (opt.toll) {
          p.cash -= opt.toll;
          await this.emit('cash', {pid: p.id, delta: -opt.toll, reason: 'toll'});
        }
      }
      p.pos = nx;
      await this.emit('step', {pid: p.id, to: nx, i, n});   // i：第幾步（0 起算）、n：總步數，供介面調整節奏
      if (nx === GO) {
        await this.gain(p, RULES.goSalary, 'go');
      }
    }
  }

  async teleport(p, to, kind) {
    p.pos = to;
    await this.emit('teleport', {pid: p.id, to, kind});
  }

  async land(p) {
    if (!p.alive) return;
    const c = CELL[p.pos];
    await this.emit('land', {pid: p.id, cell: c.id});
    switch (c.type) {
      case 'prop': case 'airport': return this.property(p, c);
      case 'chance': case 'fate': return this.spin(p, c.type);
      case 'jail':
        await this.say(themedMessage('message.enterJail', [p]), themedMessage('message.enterJailShort', [p, c.min]));
        return this.sendToJail(p, c.id);
      case 'tax':
        await this.say(themedMessage('message.tax', [p, fmt(c.amount)]), themedMessage('message.taxShort', [p, fmt(c.amount)]));
        await this.pay(p, c.amount, null);
        return;
      case 'bonus':
        await this.teleport(p, GO, 'bonus');
        await this.gain(p, c.amount, 'bonus');
        return this.say(themedMessage('message.bonus', [p, fmt(c.amount)]));
      case 'portal': return this.portal(p, c);
      default: return;   // 起點、休息站等沒有效果的格子
    }
  }

  async property(p, c) {
    const s = this.s, o = s.owners[c.id];
    if (!o) {
      if (p.cash < c.price) return this.say(themedMessage('message.cannotBuy', [p, c.name]), themedMessage('message.cannotBuyShort', [c.name]));
      if (!await this.decide('buy', p, {cell: c.id, price: c.price})) return;
      p.cash -= c.price;
      s.owners[c.id] = {owner: p.id, level: 0};
      await this.emit('cash', {pid: p.id, delta: -c.price, reason: 'buy'});
      await this.emit('buy', {pid: p.id, cell: c.id});
      return this.say(themedMessage('message.buy', [p, c.name, fmt(c.price)]), themedMessage('message.buyShort', [p, c.name, hasSet(s, c.id) ? Theme.text('group.completed') : '']));
    }
    if (o.owner === p.id) {
      if (c.type !== 'prop' || o.level >= MAX_LEVEL) return;
      const cost = upCost(c);
      const max = Math.min(RULES.buildPerVisit, MAX_LEVEL - o.level, Math.floor(p.cash / cost));
      if (max < 1) return;
      let n = await this.decide('build', p, {cell: c.id, cost, level: o.level, max});
      n = n === true ? 1 : Math.max(0, Math.min(max, Math.floor(Number(n) || 0)));
      if (!n) return;
      p.cash -= cost * n; o.level += n;
      await this.emit('cash', {pid: p.id, delta: -cost * n, reason: 'build'});
      await this.emit('build', {pid: p.id, cell: c.id, levels: n});
      return this.say(themedMessage('message.build', [p, c.name, LV_NAME[o.level], fmt(cost * n)]));
    }
    const ow = s.players[o.owner], rent = rentOf(s, c.id);
    await this.say(themedMessage('message.rent', [p, ow, c.name, fmt(rent)]), themedMessage('message.rentShort', [p, ow, fmt(rent)]));
    await this.pay(p, rent, ow);
  }

  async portal(p, c) {
    if (c.fee && p.cash < c.fee) return;
    if (!await this.decide('portal', p, {cell: c.id, target: c.target, fee: c.fee})) return;
    if (c.fee && !await this.pay(p, c.fee, null)) return;
    await this.teleport(p, c.target, 'portal');
    await this.say(themedMessage('message.portal', [p]));
  }

  async spin(p, kind) {
    const W = WHEELS[kind], index = pickSegment(W, this.rand()), seg = W.segs[index];
    await this.emit('wheel', {pid: p.id, kind, index});
    switch (seg.fx) {
      case 'cash':
        if (seg.v > 0) await this.gain(p, seg.v, 'wheel'); else await this.pay(p, -seg.v, null);
        break;
      case 'jail': await this.sendToJail(p, 'CJ'); break;
      case 'goto': await this.teleport(p, seg.to, 'goto'); await this.land(p); break;
      case 'go': await this.teleport(p, GO, 'go'); await this.gain(p, RULES.goSalary, 'go'); break;
      case 'card': p.cards++; await this.emit('card', {pid: p.id, used: false}); break;
    }
  }

  async gain(p, v, reason) {
    p.cash += v;
    await this.emit('cash', {pid: p.id, delta: v, reason});
  }

  // 付款；現金不足先變賣，仍不足則破產。回傳是否付清
  async pay(p, amount, to) {
    if (p.cash < amount) {
      await this.toast(themedMessage('message.liquidate', [p]));
      await this.liquidate(p, amount);
    }
    const paid = Math.min(p.cash, amount);
    if (paid > 0) {
      p.cash -= paid;
      await this.emit('cash', {pid: p.id, delta: -paid, reason: 'pay'});
      if (to) { to.cash += paid; await this.emit('cash', {pid: to.id, delta: paid, reason: 'rent'}); }
    }
    if (paid >= amount) return true;
    await this.bankrupt(p, amount);
    return false;
  }

  // 依序半價變賣：先賣最便宜的建築，再賣最便宜的地產
  async liquidate(p, need) {
    const s = this.s;
    while (p.cash < need) {
      const mine = ownedBy(s, p.id);
      if (!mine.length) break;
      const built = mine.filter(id => s.owners[id].level > 0).sort((a, b) => upCost(CELL[a]) - upCost(CELL[b]));
      let c, v, parts;
      if (built.length) {
        c = CELL[built[0]]; v = Math.floor(upCost(c) / 2);
        s.owners[c.id].level--;
        parts = themedMessage('message.sellBuilding', [p, c.name, fmt(v)]);
      } else {
        c = CELL[mine.sort((a, b) => CELL[a].price - CELL[b].price)[0]]; v = Math.floor(c.price / 2);
        delete s.owners[c.id];
        parts = themedMessage('message.sellProperty', [p, c.name, fmt(v)]);
      }
      p.cash += v;
      await this.emit('sell', {pid: p.id, cell: c.id});
      await this.emit('cash', {pid: p.id, delta: v, reason: 'sell'});
      await this.say(parts);
    }
  }

  async bankrupt(p, amount) {
    const s = this.s;
    p.alive = false; p.jail = null; p.cash = 0;
    p.out = s.players.filter(x => !x.alive).length;
    ownedBy(s, p.id).forEach(id => delete s.owners[id]);
    if (this.cur === p) s.extraRoll = false;
    await this.emit('bankrupt', {pid: p.id, amount});
    if (s.players.filter(x => x.alive).length <= 1) await this.finish('bankrupt');
  }

  async finish(reason) {
    const s = this.s;
    if (s.phase === 'over') return;
    s.phase = 'over'; s.extraRoll = false;
    s.ranking = ranking(s).map(p => p.id);
    await this.emit('gameover', {reason, ranking: s.ranking});
  }
}

root.MonopolyEngine = {
  VERSION, RULES, MAX_LEVEL, LV_NAME, PCOLORS, GO, SHORTCUT, GROUPS, GROUP_CELLS,
  CELLS, CELL, OUTER, BUYABLE, AIRPORTS, WHEELS,
  fmt, msg, upCost, rngNext, randomSeed, pickSegment, wheelAngle,
  ownedBy, hasSet, rentAt, rentOf, assetValue, totalAssets, ranking, peek, buildLabel,
  createState, validateState, Game, GameAborted
};
})(typeof window !== 'undefined' ? window : globalThis);
