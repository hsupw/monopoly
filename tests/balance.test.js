/* 平衡測試：以 AI 對戰模擬驗證遊戲長度、公平性與策略多樣性。
 * 門檻留有統計誤差空間；數值由固定種子產生，結果可重現。 */
(function () {
'use strict';
const {test} = T;
const E = MonopolyEngine, AI = MonopolyAI;
const G = {group: 'balance'};
const shortcut = (s, p, d) => d.options.some(o => o.first === E.SHORTCUT) ? E.SHORTCUT : d.options[0].first;
let base = null;
const getBase = async () => base || (base = await Sim.batch(800, {cap: 300, seed0: 20000, leaderRound: 10}));

test('遊戲長度：4 人無回合上限時會在合理時間內分出勝負', async (a, note) => {
  const r = await getBase();
  note(`結束 ${r.ended}/${r.N}，回合數 p10=${r.p10} 中位數=${r.median} p90=${r.p90}`);
  a.ok(r.ended / r.N >= 0.97, '97% 以上在 300 回合內結束');
  a.range(r.median, 35, 75, '中位數回合');
  a.ok(r.p90 <= 130, 'p90 回合');
}, G);

test('公平性：各座位勝率接近 25%（開局另以隨機先手消除差異）', async (a, note) => {
  const r = await getBase();
  note(`座位勝率 ${r.winRate.join(' / ')}`);
  r.winRate.forEach((w, i) => a.range(w, 0.20, 0.31, `座位 ${i}`));
}, G);

test('地產密度與翻盤空間', async (a, note) => {
  const r = await getBase();
  note(`停在可買地產的比例 ${r.buyableLandShare}；第 10 回合領先者最終獲勝 ${r.leaderKeptRate}；走捷徑比例 ${r.shortcutRate}`);
  note('各地產落點 %：' + Object.entries(r.landing).map(([k, v]) => `${k} ${v}`).join('、'));
  a.ok(r.buyableLandShare >= 0.40, '可買地產落點 ≥ 40%');
  a.ok(r.leaderKeptRate <= 0.65, '中期領先者不一定獲勝');
  a.range(r.shortcutRate, 0.3, 0.7, 'AI 兩條路都會選');
  Object.values(r.landing).forEach(v => a.ok(v >= 1.5, '每塊地至少 1.5% 落點'));
}, G);

test('決策有意義：不買地、不蓋房必輸；電腦策略勝過隨機亂選', async (a, note) => {
  const neverBuy = await Sim.strategyWinRate({buy: () => false}, 60);
  const neverBuild = await Sim.strategyWinRate({build: () => 0}, 60);
  let x = 12345;
  const rnd = () => (x = (x * 16807) % 2147483647) / 2147483647;
  const random = {buy: () => rnd() < .5, build: (s, p, d) => Math.floor(rnd() * (d.max + 1)), fork: (s, p, d) => d.options[Math.floor(rnd() * d.options.length)].first, portal: () => rnd() < .5};
  const randomRate = await Sim.strategyWinRate(random, 120);
  note(`不買地 ${neverBuy}、不蓋房 ${neverBuild}、隨機亂選 ${randomRate}`);
  a.ok(neverBuy <= 0.05); a.ok(neverBuild <= 0.08); a.ok(randomRate <= 0.2);
}, G);

test('沒有必勝的單一策略', async (a, note) => {
  const alts = {
    '永遠走外圈': {fork: () => 'T5'},
    '能走捷徑就走': {fork: shortcut},
    '有錢就買': {buy: () => true},
    '能蓋就蓋到滿': {build: (s, p, d) => d.max},
    '一律傳送': {portal: () => true},
    '從不傳送': {portal: () => false},
    '坐牢時一律擲骰': {preRoll: () => 'roll'},
    '坐牢時盡快出獄': {preRoll: (s, p) => !p.jail ? 'roll' : p.cards ? 'card' : p.cash >= E.RULES.bail ? 'bail' : 'roll'}
  };
  const rates = {};
  for (const [name, st] of Object.entries(alts)) rates[name] = await Sim.strategyWinRate(st, 120);
  note(Object.entries(rates).map(([k, v]) => `${k} ${v}`).join('\n'));
  Object.entries(rates).forEach(([k, v]) => a.ok(v <= 0.32, `${k} 勝率 ${v} 過高`));
  a.ok(Math.abs(rates['永遠走外圈'] - rates['能走捷徑就走']) <= 0.08, '外圈與捷徑不應一面倒');
}, G);

test('回合上限與人數：2～4 人、各種起始資金都能正常結束', async (a, note) => {
  const lines = [];
  for (const n of [2, 3, 4]) {
    for (const cash of [15000, 30000]) {
      const r = await Sim.batch(150, {n, cash, rounds: 20, cap: 25, seed0: 60000 + n * 1000 + cash});
      a.eq(r.ended, r.N, `${n} 人 ${cash} 全部在 20 回合結束`);
      const expect = 1 / n;
      r.winRate.slice(0, n).forEach((w, i) => a.range(w, expect - 0.13, expect + 0.13, `${n} 人座位 ${i}`));
      lines.push(`${n} 人 $${cash}：勝率 ${r.winRate.slice(0, n).join(' / ')}`);
    }
  }
  note(lines.join('\n'));
}, G);
})();
