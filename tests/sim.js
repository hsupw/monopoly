/* 無介面模擬：全部由 AI（或指定策略）操控，跑完一局並統計。 */
(function (root) {
'use strict';
const E = root.MonopolyEngine, AI = root.MonopolyAI;

// strategies[pid] 可覆寫 {buy, build, fork, portal, preRoll}
async function simulate({seed = 1, n = 4, cash = 20000, rounds = 0, cap = 300, strategies = [], onEvent} = {}) {
  const s = E.createState({seed, cash, rounds, players: Array.from({length: n}, (_, i) => ({name: 'P' + i, ai: true}))});
  const stats = {landing: {}, rent: 0, go: 0, bonus: 0, wheelGain: 0, pay: 0, buy: 0, build: 0, bail: 0, toll: 0, forks: {T5: 0, M1: 0}, portals: 0, bankrupt: []};
  const io = {
    emit(type, d) {
      if (type === 'land') stats.landing[d.cell] = (stats.landing[d.cell] || 0) + 1;
      else if (type === 'cash') {
        if (d.reason === 'rent') stats.rent += d.delta;
        else if (d.reason === 'go') stats.go += d.delta;
        else if (d.reason === 'bonus') stats.bonus += d.delta;
        else if (d.reason === 'wheel') stats.wheelGain += d.delta;
        else if (d.reason === 'pay') stats.pay -= d.delta;
        else if (d.reason === 'buy') stats.buy -= d.delta;
        else if (d.reason === 'build') stats.build -= d.delta;
        else if (d.reason === 'bail') stats.bail -= d.delta;
        else if (d.reason === 'toll') stats.toll -= d.delta;
      } else if (type === 'teleport' && d.kind === 'portal') stats.portals++;
      else if (type === 'bankrupt') stats.bankrupt.push({pid: d.pid, round: s.round});
      if (onEvent) onEvent(type, d, s);
    },
    decide(kind, p, d) {
      const st = strategies[p.id];
      const v = st && st[kind] ? st[kind](s, p, d) : AI.decide(s, kind, p, d);
      if (kind === 'fork') stats.forks[v] = (stats.forks[v] || 0) + 1;
      return v;
    }
  };
  const game = new E.Game(s, io);
  let guard = 0;
  while (s.phase !== 'over' && s.round <= cap) {
    if (s.phase === 'roll') {
      const p = game.cur, st = strategies[p.id];
      const act = st && st.preRoll ? st.preRoll(s, p) : AI.preRoll(s, p);
      if (act === 'card') await game.useCard();
      else if (act === 'bail') await game.payBail();
      await game.roll();
    } else {
      await game.nextTurn();
    }
    if (++guard > 200000) throw new Error('simulation stuck at seed ' + seed);
  }
  return {s, game, stats, ended: s.phase === 'over', rounds: s.round, winner: s.ranking ? s.ranking[0] : null};
}

const quantile = (arr, q) => { const a = [...arr].sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, Math.floor(a.length * q))] : null; };

// 跑 N 局並彙整：遊戲長度、各座位勝率、金流、落點分布
async function batch(N, opts = {}) {
  const ends = [], wins = [0, 0, 0, 0], land = {}, flow = {};
  let capped = 0, T5 = 0, M1 = 0, leaderKept = 0, leaderGames = 0;
  for (let i = 0; i < N; i++) {
    let midLeader = null;
    const checkAt = opts.leaderRound || 0;
    const r = await simulate(Object.assign({seed: (opts.seed0 || 1000) + i}, opts, checkAt ? {
      onEvent(type, d, s) {
        if (type === 'turn' && midLeader === null && s.round === checkAt && d.pid === s.players.findIndex(p => p.alive)) {
          midLeader = E.ranking(s)[0].id;
        }
      }
    } : {}));
    if (r.ended) ends.push(r.rounds); else capped++;
    if (r.winner != null) {
      wins[r.winner]++;
      if (midLeader !== null) { leaderGames++; if (midLeader === r.winner) leaderKept++; }
    }
    ['rent', 'go', 'bonus', 'wheelGain', 'pay', 'buy', 'build', 'bail', 'toll', 'portals'].forEach(k => flow[k] = (flow[k] || 0) + r.stats[k]);
    T5 += r.stats.forks.T5; M1 += r.stats.forks.M1;
    for (const k in r.stats.landing) land[k] = (land[k] || 0) + r.stats.landing[k];
  }
  const total = Object.values(land).reduce((a, b) => a + b, 0);
  const share = id => (land[id] || 0) / total;
  return {
    N, ended: ends.length, capped,
    median: quantile(ends, .5), p10: quantile(ends, .1), p90: quantile(ends, .9),
    wins, winRate: wins.map(w => +(w / Math.max(1, wins.reduce((a, b) => a + b, 0))).toFixed(3)),
    leaderKeptRate: leaderGames ? +(leaderKept / leaderGames).toFixed(3) : null,
    perGame: Object.fromEntries(Object.entries(flow).map(([k, v]) => [k, Math.round(v / N)])),
    shortcutRate: +(M1 / Math.max(1, T5 + M1)).toFixed(3),
    buyableLandShare: +E.BUYABLE.reduce((a, id) => a + share(id), 0).toFixed(3),
    landing: Object.fromEntries(E.BUYABLE.map(id => [E.CELL[id].name, +(share(id) * 100).toFixed(1)]))
  };
}

// 一位玩家使用特定策略、其餘為預設 AI；輪流坐四個位置以消除先手影響，回傳該策略勝率（基準 0.25）
async function strategyWinRate(strategy, N = 200, opts = {}) {
  let w = 0, tot = 0;
  for (let seat = 0; seat < 4; seat++) {
    const strategies = []; strategies[seat] = strategy;
    const r = await batch(N, Object.assign({cap: 300}, opts, {strategies, seed0: (opts.seed0 || 40000) + seat * 997}));
    w += r.wins[seat]; tot += r.wins.reduce((a, b) => a + b, 0);
  }
  return +(w / Math.max(1, tot)).toFixed(3);
}

root.Sim = {simulate, batch, quantile, strategyWinRate};
})(window);
