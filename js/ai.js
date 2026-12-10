/* 電腦玩家策略：只讀取狀態、回傳決定，不修改狀態，也不使用亂數（同一局可重現）。 */
(function (root) {
'use strict';
const E = root.MonopolyEngine;
const {RULES, CELL, WHEELS, BUYABLE, GO, rentOf, upCost, peek} = E;

// 輪盤期望值（坐牢以約 -1500 估算）
const WHEEL_EV = {};
Object.keys(WHEELS).forEach(k => {
  const W = WHEELS[k];
  WHEEL_EV[k] = W.segs.reduce((a, s) => a + s.w / W.total *
    (s.fx === 'cash' ? s.v : s.fx === 'jail' ? -1500 : s.fx === 'go' ? RULES.goSalary : s.fx === 'card' ? 500 : 0), 0);
});

// 對手地產目前最高的過路費
function threat(s, p) {
  let max = 0;
  for (const id in s.owners) if (s.owners[id].owner !== p.id) max = Math.max(max, rentOf(s, id));
  return max;
}
// 保留現金：至少 $2,000，並大致能付得起對手最貴的過路費
const reserve = (s, p) => Math.max(2000, Math.round(threat(s, p) * 0.6));

// 停在某格對自己的價值（粗估）
function cellValue(s, p, id) {
  const c = CELL[id], o = s.owners[id];
  switch (c.type) {
    case 'prop': case 'airport':
      if (!o) return p.cash - c.price >= reserve(s, p) ? c.price * 0.4 : 0;
      if (o.owner === p.id) return c.type === 'prop' && o.level < E.MAX_LEVEL && p.cash - upCost(c) >= reserve(s, p) ? upCost(c) * 0.3 : 0;
      return -rentOf(s, id);
    case 'chance': case 'fate': return WHEEL_EV[c.type];
    case 'jail': return -1500;
    case 'tax': return -c.amount;
    case 'bonus': return c.amount;
    default: return 0;
  }
}
// 一段路線的價值：沿途各格平均價值（約 7 步停一次）＋經過起點的薪水
function routeValue(s, p, path) {
  const sum = path.reduce((a, id) => a + cellValue(s, p, id), 0);
  return sum / 7 + (path.includes(GO) ? RULES.goSalary : 0);
}

const AI = {
  threat, reserve, cellValue,

  // 擲骰前（在監獄時）：還有很多空地可買才急著出獄；後期待在牢裡反而安全
  preRoll(s, p) {
    if (!p.jail) return 'roll';
    const unowned = BUYABLE.filter(id => !s.owners[id]).length;
    if (unowned < 3) return 'roll';
    if (p.cards > 0) return 'card';
    if (p.cash >= RULES.bail + reserve(s, p) * 1.5) return 'bail';
    return 'roll';
  },

  decide(s, kind, p, d) {
    switch (kind) {
      case 'buy': {
        const c = CELL[d.cell], left = p.cash - d.price;
        // 能湊齊同色地產時願意多冒一點險
        const completes = E.GROUP_CELLS[c.group].every(id => id === c.id || (s.owners[id] && s.owners[id].owner === p.id));
        return left >= (completes ? reserve(s, p) * 0.6 : reserve(s, p));
      }
      case 'build': {
        // 建築是主要獲利來源：能蓋就蓋，只留一半的保留現金（模擬顯示比保守策略勝率高）
        const keep = Math.max(1000, reserve(s, p) * 0.5);
        let n = 0;
        while (n < d.max && p.cash - d.cost * (n + 1) >= keep) n++;
        return n;
      }
      case 'fork': {
        let best = d.options[0], bestV = -Infinity;
        d.options.forEach(o => {
          const land = cellValue(s, p, o.to) + (o.passGo ? RULES.goSalary : 0);
          const ahead = routeValue(s, p, peek(o.first, 14).path);
          const v = land + ahead * 0.5 - o.toll;
          if (v > bestV) { bestV = v; best = o; }
        });
        return best.first;
      }
      case 'portal': {
        const stay = routeValue(s, p, peek(CELL[d.cell].next, 14).path);
        const go = routeValue(s, p, peek(CELL[d.target].next, 14).path) - d.fee;
        return go > stay + 300;
      }
    }
    return false;
  }
};

root.MonopolyAI = AI;
})(typeof window !== 'undefined' ? window : globalThis);
