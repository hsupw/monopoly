/* 規則引擎單元測試 */
(function () {
'use strict';
const {test} = T;
const E = MonopolyEngine, AI = MonopolyAI, {RULES, CELL} = E;

/* ---------- 工具 ---------- */
function setup({n = 2, cash = 20000, rounds = 0, first = 0, decide, seed = 7} = {}) {
  const s = E.createState({seed, cash, rounds, first, players: Array.from({length: n}, (_, i) => ({name: 'P' + i, ai: false}))});
  const events = [], asked = [];
  const g = new E.Game(s, {
    emit: (t, d) => { events.push([t, d]); },
    decide: (k, p, d) => { asked.push([k, p.id, d]); return decide ? decide(k, p, d) : (k === 'fork' ? d.options[0].first : k === 'build' ? 0 : false); }
  });
  return {s, g, events, asked};
}
const die = v => (v - 0.5) / 6;
const segU = (kind, i) => { const W = E.WHEELS[kind]; let c = 0; for (let k = 0; k < i; k++) c += W.segs[k].w; return (c + W.segs[i].w / 2) / W.total; };
function script(g, vals) {
  const q = [...vals];
  g.rand = () => { if (!q.length) throw new Error('亂數佇列用完了'); return q.shift(); };
  return q;
}
async function rollWith(g, a, b, extra = []) { const q = script(g, [die(a), die(b), ...extra]); await g.roll(); return q; }
const segIndex = (kind, fx, extra = {}) => E.WHEELS[kind].segs.findIndex(s => s.fx === fx && Object.keys(extra).every(k => s[k] === extra[k]));

/* ---------- 棋盤與資料 ---------- */
test('棋盤：外圈 26 格可繞回起點，捷徑 5 步接回「出事了」', a => {
  let pos = 'B0';
  for (let i = 0; i < 26; i++) { const nx = CELL[pos].next; pos = Array.isArray(nx) ? nx[0] : nx; a.ok(CELL[pos], `第 ${i} 步格子存在`); }
  a.eq(pos, 'B0', '繞一圈回到起點');
  a.eq(E.peek('M1', 5).to, 'B4', '捷徑');
  a.eq(CELL.CJ.next, 'T2');
  a.deep(CELL.T4.next, ['T5', 'M1']);
  E.CELLS.forEach(c => { if (c.price) { a.ok(E.GROUPS[c.group], c.id + ' 有色組'); a.ok(c.color); } });
  Object.values(E.GROUP_CELLS).forEach(ids => a.ok(ids.length >= 2, '每個色組至少兩格'));
  a.eq(E.BUYABLE.length, 14, '可購買格數');
});

test('亂數：同一個種子產生相同序列，且狀態可序列化', a => {
  const s1 = {rng: 123}, s2 = {rng: 123};
  const x = Array.from({length: 50}, () => E.rngNext(s1)), y = Array.from({length: 50}, () => E.rngNext(s2));
  a.deep(x, y);
  a.ok(x.every(v => v >= 0 && v < 1));
  a.eq(s1.rng, s2.rng);
  a.ok(Number.isInteger(s1.rng) && s1.rng >= 0 && s1.rng <= 0xFFFFFFFF);
});

test('輪盤：抽選機率符合權重，轉動角度讓指針停在抽中的扇形', a => {
  Object.entries(E.WHEELS).forEach(([kind, W]) => {
    const cnt = W.segs.map(() => 0), st = {rng: 99}, N = 60000;
    for (let i = 0; i < N; i++) cnt[E.pickSegment(W, E.rngNext(st))]++;
    W.segs.forEach((sg, i) => a.range(cnt[i] / N, sg.w / W.total - 0.012, sg.w / W.total + 0.012, `${kind}#${i} 機率`));
    W.segs.forEach((sg, i) => {
      a.eq(E.pickSegment(W, segU(kind, i)), i, 'segU 對應');
      for (const j of [-0.35, 0, 0.35]) {
        const ang = E.wheelAngle(sg, j * sg.span), under = ((360 - ang % 360) % 360 + 360) % 360;
        a.ok(under >= sg.start && under < sg.start + sg.span, `${kind}#${i} 偏移 ${j} 時指針角度 ${under}`);
      }
    });
  });
});

test('訊息：玩家轉成參照、空字串略過', a => {
  const p = {id: 1, alive: true};
  a.deep(E.msg`${p} 得到 ${5}${''}元`, [{p: 1}, ' 得到 ', '5', '元']);
});

/* ---------- 移動與格子效果 ---------- */
test('經過起點領薪水', async a => {
  const {s, g} = setup();
  s.players[0].pos = 'B1';
  await rollWith(g, 1, 2);            // B0 → L4 → L3
  a.eq(s.players[0].pos, 'L3');
  a.eq(s.players[0].cash, 20000 + RULES.goSalary);
  a.eq(s.phase, 'end');
});

test('購買、雙骰再擲、過路費轉給地主', async a => {
  const {s, g, asked} = setup({decide: (k) => k === 'buy'});
  const [p0, p1] = s.players;
  p0.pos = 'B1';
  await rollWith(g, 1, 1);            // B0(+2000) → L4 購買
  a.eq(s.owners.L4.owner, 0);
  a.eq(p0.cash, 20000 + 2000 - 4000);
  a.eq(s.phase, 'roll', '雙骰可再擲');
  a.ok(s.extraRoll);
  a.eq(asked[0][0], 'buy');
  await rollWith(g, 2, 3);            // L4 → T1 購買
  a.eq(s.owners.T1.owner, 0);
  a.eq(s.phase, 'end');
  a.ok(!s.extraRoll);
  await g.nextTurn();
  a.eq(s.turn, 1);
  p1.pos = 'B1';
  await rollWith(g, 1, 1);            // P1 停在 L4
  const rent = Math.round(4000 * RULES.rentMult[0] / 10) * 10;
  a.eq(p1.cash, 20000 + 2000 - rent);
  a.eq(p0.cash, 20000 + 2000 - 4000 - 3000 + rent);
});

test('過路費：同色加成與機場數量', a => {
  const {s} = setup();
  s.owners.L4 = {owner: 0, level: 0};
  a.eq(E.rentOf(s, 'L4'), 1200);
  s.owners.L3 = {owner: 0, level: 0}; s.owners.B1 = {owner: 0, level: 0};
  a.ok(E.hasSet(s, 'L4'));
  a.eq(E.rentOf(s, 'L4'), 1800, '同色 ×1.5');
  s.owners.B1.owner = 1;
  a.ok(!E.hasSet(s, 'L4'));
  s.owners.T7 = {owner: 1, level: 0};
  a.eq(E.rentOf(s, 'T7'), RULES.airRent[0]);
  s.owners.B6 = {owner: 1, level: 0};
  a.eq(E.rentOf(s, 'T7'), RULES.airRent[1]);
  s.owners.L4.level = 4;
  a.eq(E.rentOf(s, 'L4'), 4000 * RULES.rentMult[4]);
});

test('加蓋：一次最多兩層，受現金與旅館上限限制', async a => {
  let want = 5;
  const {s, g, asked} = setup({decide: (k) => k === 'build' ? want : false});
  const p = s.players[0];
  s.owners.L4 = {owner: 0, level: 0};
  p.pos = 'B1';
  await rollWith(g, 1, 1);
  a.eq(s.owners.L4.level, 2, '要求 5 層只蓋 2 層');
  a.eq(p.cash, 20000 + 2000 - 2 * 2000);
  a.eq(asked.find(x => x[0] === 'build')[2].max, 2);
  // 現金只夠一層
  s.phase = 'roll'; s.extraRoll = false; p.pos = 'B1'; p.cash = 500; want = true;
  await rollWith(g, 1, 1);            // 經過 GO 後有 2500 元 → 最多 1 層
  a.eq(asked.filter(x => x[0] === 'build').pop()[2].max, 1);
  a.eq(s.owners.L4.level, 3);
  // 旅館上限
  s.phase = 'roll'; p.pos = 'B1'; p.cash = 50000; p.doubles = 0; want = 2;
  await rollWith(g, 1, 1);
  a.eq(s.owners.L4.level, 4, '最多到旅館');
});

test('付不起：先變賣建築再賣地，仍不足則破產並結束遊戲', async a => {
  const {s, g} = setup();
  const [p0, p1] = s.players;
  s.owners.L4 = {owner: 0, level: 4};  // 過路費 24000
  s.owners.B1 = {owner: 1, level: 2};  // 每層變賣 1250，地 2500
  s.turn = 1; p1.pos = 'B1'; p1.cash = 100;
  await rollWith(g, 1, 1);            // B0(+2000) → L4 旅館
  // 經過 GO +2000，現金 2100 → 變賣兩層 +2500、賣地 +2500 → 7100 全部付給地主
  a.ok(!p1.alive, 'P1 破產');
  a.eq(p1.cash, 0);
  a.eq(p0.cash, 20000 + 7100);
  a.ok(!s.owners.B1, 'P1 的地產收回');
  a.eq(s.phase, 'over');
  a.deep(s.ranking, [0, 1]);
});

test('付得起：只變賣需要的部分', async a => {
  const {s, g} = setup();
  const p1 = s.players[1];
  s.owners.B1 = {owner: 1, level: 1};
  p1.cash = 0;
  const ok = await g.pay(p1, 1000, s.players[0]);
  a.ok(ok);
  a.ok(s.owners.B1, '地還在');
  a.eq(s.owners.B1.level, 0, '賣掉一層就夠');
  a.eq(p1.cash, 1250 - 1000);
  a.eq(s.players[0].cash, 21000);
});

test('監獄：失敗兩次後第三次強制保釋並前進', async a => {
  const {s, g} = setup();
  const p = s.players[0];
  p.pos = 'L2';
  await rollWith(g, 1, 1);            // L1 → T0 入獄
  a.eq(p.pos, 'T0'); a.deep(p.jail, {cell: 'T0', turns: 0});
  const next = async (x, y) => { await g.nextTurn(); await rollWith(g, 1, 3); await g.nextTurn(); await rollWith(g, x, y); };
  s.players[1].pos = 'M2';            // P1 只在捷徑上安全移動
  await next(1, 2);
  a.eq(p.jail.turns, 1);
  s.players[1].pos = 'M2';
  await next(2, 1);
  a.eq(p.jail.turns, 2);
  s.players[1].pos = 'M2';
  await next(2, 2);                   // 4 點，第三次失敗
  a.eq(p.jail, null);
  a.eq(p.cash, 20000 - RULES.bail);
  a.eq(p.pos, 'T4', '前進 4 格到岔路');
  a.eq(s.phase, 'end', '監獄中的雙骰不能再擲');
});

test('監獄：擲出門檻即出獄；保釋與出獄許可', async a => {
  const {s, g} = setup();
  const p = s.players[0];
  p.pos = 'T0'; p.jail = {cell: 'T0', turns: 0};
  await rollWith(g, 3, 3);            // 6 點：T1 T2 T3 T4 (岔路選 T5) T5 T6
  a.eq(p.jail, null);
  a.eq(p.pos, 'T6');
  a.eq(s.phase, 'end');

  const b = setup();
  const q = b.s.players[0];
  q.pos = 'CJ'; q.jail = {cell: 'CJ', turns: 1};
  a.ok(b.g.canBail());
  await b.g.payBail();
  a.eq(q.jail, null); a.eq(q.cash, 20000 - RULES.bail);
  a.eq(b.s.phase, 'roll', '保釋後仍可擲骰');
  q.jail = {cell: 'CJ', turns: 0}; q.cash = 500;
  a.ok(!b.g.canBail(), '錢不夠不能保釋');
  a.ok(!b.g.canUseCard());
  q.cards = 1;
  await b.g.useCard();
  a.eq(q.jail, null); a.eq(q.cards, 0);
  await rollWith(b.g, 1, 2);          // 從中央監獄出發：T2 T3 T4
  a.eq(q.pos, 'T4');
});

test('連續三次雙骰送進中央監獄', async a => {
  const {s, g} = setup();
  const p = s.players[0];
  p.pos = 'B7';
  await rollWith(g, 1, 1);            // B5（不買）
  a.eq(p.pos, 'B5'); a.ok(s.extraRoll);
  await rollWith(g, 2, 2);            // B1（不買）
  a.eq(p.pos, 'B1'); a.ok(s.extraRoll);
  await rollWith(g, 3, 3);
  a.eq(p.pos, 'CJ'); a.deep(p.jail, {cell: 'CJ', turns: 0});
  a.ok(!s.extraRoll); a.eq(s.phase, 'end');
  await g.nextTurn();
  a.eq(s.players[1].doubles, 0);
});

test('岔路：提示的落點與實際一致，走捷徑付通行費', async a => {
  let seen;
  const {s, g} = setup({decide: (k, p, d) => { if (k === 'fork') { seen = d; return 'M1'; } return false; }});
  const p = s.players[0];
  p.pos = 'T3';
  await rollWith(g, 2, 3);
  a.eq(seen.remain, 4);
  const short = seen.options.find(o => o.first === 'M1'), outer = seen.options.find(o => o.first === 'T5');
  a.eq(outer.to, 'T8'); a.eq(outer.toll, 0);
  a.eq(short.to, 'M4'); a.eq(short.toll, RULES.shortcutToll);
  a.eq(p.pos, short.to);
  a.eq(p.cash, 20000 - RULES.shortcutToll);

  // 付不起通行費時不詢問，直接走外圈
  const b = setup({decide: (k, p2, d) => { if (k === 'fork') throw new Error('不該詢問'); return false; }});
  const q = b.s.players[0];
  q.pos = 'T3'; q.cash = RULES.shortcutToll - 1;
  await rollWith(b.g, 1, 2);          // T4 → 岔路 → T5 → T6
  a.eq(q.pos, 'T6');
});

test('傳送門、出事了、直達 GO', async a => {
  const {s, g} = setup({decide: k => k === 'portal'});
  const p = s.players[0];
  p.pos = 'L4';
  await rollWith(g, 1, 1);            // L3 L2 → 傳送到 R4
  a.eq(p.pos, 'R4'); a.eq(p.cash, 20000, '沒有經過起點');
  s.phase = 'roll'; s.extraRoll = false; p.pos = 'B6';
  await rollWith(g, 1, 2);            // B5 B4 B3 → 直達 GO
  a.eq(p.pos, 'B0'); a.eq(p.cash, 20000 + CELL.B3.amount);
  s.phase = 'roll'; p.pos = 'B6';
  await rollWith(g, 1, 1);            // B5 B4 → 罰款
  a.eq(p.pos, 'B4'); a.eq(p.cash, 20000 + CELL.B3.amount - CELL.B4.amount);
});

test('輪盤效果：加減錢、坐牢、前往 1024、出獄許可、回到 GO', async a => {
  const at = async (kind, fx, extra) => {
    const t = setup({decide: () => false});
    const p = t.s.players[0];
    p.pos = kind === 'chance' ? 'B5' : 'T0';   // B5 +3 → B2(機會)；T0 +2 → T2(命運)
    await rollWith(t.g, 1, kind === 'chance' ? 2 : 1, [segU(kind, segIndex(kind, fx, extra))]);
    return t;
  };
  let t = await at('chance', 'cash', {v: 3000});
  a.eq(t.s.players[0].pos, 'B2'); a.eq(t.s.players[0].cash, 23000);
  t = await at('chance', 'cash', {v: -3000});
  a.eq(t.s.players[0].cash, 17000);
  t = await at('chance', 'jail');
  a.eq(t.s.players[0].pos, 'CJ'); a.ok(t.s.players[0].jail);
  t = await at('chance', 'goto');
  a.eq(t.s.players[0].pos, 'B1');
  a.ok(t.asked.some(x => x[0] === 'buy' && x[2].cell === 'B1'), '前往後觸發購買');
  t = await at('chance', 'card');
  a.eq(t.s.players[0].cards, 1);
  t = await at('fate', 'go');
  a.eq(t.s.players[0].pos, 'B0'); a.eq(t.s.players[0].cash, 22000);
  t = await at('fate', 'none');
  a.eq(t.s.players[0].pos, 'T2'); a.eq(t.s.players[0].cash, 20000);
});

/* ---------- 回合流程 ---------- */
test('回合數：從隨機先手輪回先手才加一；破產的先手也照算', async a => {
  const {s, g} = setup({n: 3, first: 1});
  a.eq(s.turn, 1);
  const order = [];
  for (let i = 0; i < 6; i++) {
    s.phase = 'end';
    await g.nextTurn();
    order.push([s.turn, s.round]);
  }
  a.deep(order, [[2, 1], [0, 1], [1, 2], [2, 2], [0, 2], [1, 3]]);
  s.players[1].alive = false; s.players[1].out = 1;
  for (let i = 0; i < 3; i++) { s.phase = 'end'; await g.nextTurn(); }
  a.deep([s.turn, s.round], [2, 4], '跳過已破產的先手時也算新回合');
});

test('回合上限到了依總資產排名', async a => {
  const {s, g} = setup({n: 3, rounds: 2});
  s.players[2].cash = 50000;
  s.owners.M3 = {owner: 1, level: 4};  // 1 號總資產 30000+10000+4×5000 = 60000
  s.players[1].cash = 30000;
  for (let i = 0; i < 6 && s.phase !== 'over'; i++) { s.phase = 'end'; await g.nextTurn(); }
  a.eq(s.phase, 'over');
  a.eq(s.round, 2);
  a.deep(s.ranking, [1, 2, 0]);
});

test('忙碌中重複操作會被忽略；中止後拋出 GameAborted', async a => {
  const {s, g} = setup();
  script(g, [die(1), die(2), die(1), die(2)]);
  const r1 = g.roll(), r2 = g.roll();
  a.eq(await r2, false);
  await r1;
  a.eq(s.phase, 'end');
  a.eq(await g.roll(), false, 'end 階段不能擲骰');

  let release;
  const h = new E.Game(E.createState({seed: 1, cash: 20000, players: [{name: 'a'}, {name: 'b'}]}), {
    emit: (t) => t === 'dice' ? new Promise(r => { release = r; }) : undefined
  });
  const p = h.roll();
  h.abort(); release();
  await a.rejects(() => p, E.GameAborted);
  await a.rejects(() => h.run(async () => {}), E.GameAborted);
});

/* ---------- 存檔 ---------- */
test('存檔驗證：正常狀態通過，各種損毀都會被拒絕', async a => {
  const r = await Sim.simulate({seed: 3, n: 4, cap: 6});
  const good = JSON.parse(JSON.stringify(r.s));
  if (good.phase === 'over') throw new Error('測試局太早結束');
  a.ok(E.validateState(good), '進行中的遊戲');
  a.ok(E.validateState(E.createState({seed: 1, cash: 15000, players: [{name: 'a'}, {name: 'b'}]})), '新遊戲');
  const bad = {
    '版本': s => { s.v = 1; },
    '未知格子': s => { s.players[0].pos = 'ZZ'; },
    '負現金': s => { s.players[0].cash = -1; },
    '非整數現金': s => { s.players[0].cash = 1.5; },
    '地主不存在': s => { s.owners.L4 = {owner: 9, level: 0}; },
    '不可買的格子': s => { s.owners.L2 = {owner: 0, level: 0}; },
    '建築等級過高': s => { s.owners.L4 = {owner: 0, level: 5}; },
    '機場蓋房': s => { s.owners.T7 = {owner: 0, level: 1}; },
    '擲骰階段輪到破產玩家': s => { s.phase = 'roll'; s.extraRoll = false; s.players[s.turn].alive = false; },
    '顏色被竄改': s => { s.players[0].color = 'red;background:url(x)'; },
    '名字過長': s => { s.players[0].name = 'x'.repeat(30); },
    '階段錯誤': s => { s.phase = 'busy'; },
    'end 階段卻可再擲': s => { s.phase = 'end'; s.extraRoll = true; },
    '先手錯誤': s => { s.first = 8; },
    '回合超過上限': s => { s.maxRounds = 3; s.round = 4; },
    '監獄位置不符': s => { s.players[0].jail = {cell: 'T0', turns: 0}; s.players[0].pos = 'B0'; },
    '亂數狀態錯誤': s => { s.rng = -5; },
    '只剩一人': s => { s.players.forEach((p, i) => { if (i !== s.turn) p.alive = false; }); }
  };
  Object.entries(bad).forEach(([name, fn]) => {
    const s = JSON.parse(JSON.stringify(good));
    fn(s);
    a.ok(!E.validateState(s), '應拒絕：' + name);
  });
  a.ok(!E.validateState(null)); a.ok(!E.validateState('x')); a.ok(!E.validateState({}));
  // 目前玩家剛破產、等待換人的 end 階段是合法存檔點
  const dead = JSON.parse(JSON.stringify(good));
  const others = dead.players.filter((p, i) => i !== dead.turn && p.alive);
  if (others.length >= 2) {
    dead.phase = 'end'; dead.extraRoll = false; dead.players[dead.turn].alive = false; dead.players[dead.turn].out = 1;
    Object.keys(dead.owners).forEach(id => { if (dead.owners[id].owner === dead.turn) delete dead.owners[id]; });
    a.ok(E.validateState(dead), '破產後等待換人');
  }
});

test('存檔位置：拒絕原型屬性與非字串格子，正常存檔仍可讀取', a => {
  const fresh = () => E.createState({seed: 17, cash: 20000, rounds: 20, players: [{name: '甲'}, {name: '乙'}]});
  a.ok(E.validateState(JSON.parse(JSON.stringify(fresh()))));
  for (const pos of [...Object.getOwnPropertyNames(Object.prototype), ['B0'], null, 0, {}]) {
    const s = fresh(); s.players[0].pos = pos;
    a.ok(!E.validateState(JSON.parse(JSON.stringify(s))), '應拒絕位置：' + JSON.stringify(pos));
  }
});

test('讀檔後結果完全相同（重新整理無法重擲骰子）', async a => {
  const io = s => ({decide: (k, p, d) => AI.decide(s, k, p, d)});
  const s = E.createState({seed: 2024, cash: 20000, players: [0, 1, 2].map(i => ({name: 'P' + i, ai: true}))});
  const g = new E.Game(s, io(s));
  const step = async game => {
    const gs = game.s;
    if (gs.phase === 'roll') {
      const c = AI.preRoll(gs, game.cur);
      if (c === 'card') await game.useCard(); else if (c === 'bail') await game.payBail();
      await game.roll();
    } else await game.nextTurn();
  };
  for (let i = 0; i < 25; i++) await step(g);
  const saved = JSON.parse(JSON.stringify(s));
  a.ok(E.validateState(saved));
  const s2 = JSON.parse(JSON.stringify(saved)), g2 = new E.Game(s2, io(s2));
  for (let i = 0; i < 60 && s.phase !== 'over'; i++) { await step(g); await step(g2); }
  a.eq(JSON.stringify(s2), JSON.stringify(s));
});

/* ---------- 電腦玩家 ---------- */
test('電腦玩家：決定都在合法範圍', a => {
  const s = E.createState({seed: 5, cash: 20000, players: [{name: 'a', ai: true}, {name: 'b', ai: true}]});
  const p = s.players[0];
  a.eq(AI.decide(s, 'buy', p, {cell: 'M3', price: 10000}), true);
  p.cash = 11000;
  a.eq(AI.decide(s, 'buy', p, {cell: 'M3', price: 10000}), false, '買了會剩太少');
  s.owners.L4 = {owner: 0, level: 0};
  p.cash = 50000;
  a.eq(AI.decide(s, 'build', p, {cell: 'L4', cost: 2000, level: 0, max: 2}), 2);
  p.cash = 2500;
  a.eq(AI.decide(s, 'build', p, {cell: 'L4', cost: 2000, level: 0, max: 1}), 0);
  const opts = ['T5', 'M1'].map(first => Object.assign({first, toll: first === 'M1' ? RULES.shortcutToll : 0}, E.peek(first, 6)));
  a.ok(['T5', 'M1'].includes(AI.decide(s, 'fork', p, {cell: 'T4', remain: 6, options: opts})));
  a.eq(typeof AI.decide(s, 'portal', p, {cell: 'L2', target: 'R4', fee: 0}), 'boolean');
  p.jail = {cell: 'T0', turns: 0}; p.pos = 'T0'; p.cards = 1;
  a.eq(AI.preRoll(s, p), 'card', '前期有許可就出獄');
  E.BUYABLE.forEach(id => { s.owners[id] = {owner: 1, level: 0}; });
  a.eq(AI.preRoll(s, p), 'roll', '後期寧可待在牢裡');
});

/* ---------- 隨機壓力測試 ---------- */
test('隨機決策壓力測試：300 局不變量都成立', async (a, note) => {
  let seedR = 1;
  const rnd = () => { seedR = (seedR * 16807) % 2147483647; return seedR / 2147483647; };
  const check = (s, where) => {
    s.players.forEach(p => {
      a.ok(Number.isInteger(p.cash) && p.cash >= 0, `${where} 現金 ${p.cash}`);
      if (p.alive) a.ok(CELL[p.pos], `${where} 位置`);
      if (!p.alive) a.ok(!Object.values(s.owners).some(o => o.owner === p.id), `${where} 破產者無地產`);
      if (p.jail) a.eq(p.jail.cell, p.pos, `${where} 監獄位置`);
    });
    Object.entries(s.owners).forEach(([id, o]) => {
      a.ok(CELL[id].price && s.players[o.owner].alive, `${where} 地主`);
      a.ok(o.level >= 0 && o.level <= (CELL[id].type === 'prop' ? 4 : 0), `${where} 等級`);
    });
    if (s.phase !== 'over') a.ok(E.validateState(JSON.parse(JSON.stringify(s))), `${where} 可存檔`);
  };
  let over = 0, rounds = 0, total = 0;
  for (let gi = 0; gi < 300; gi++) {
    const n = 2 + (gi % 3), maxRounds = gi % 4 === 0 ? 15 : 0;
    const s = E.createState({seed: 9000 + gi, cash: [15000, 20000, 30000][gi % 3], rounds: maxRounds, first: gi % n,
      players: Array.from({length: n}, (_, i) => ({name: 'R' + i}))});
    const g = new E.Game(s, {decide: (k, p, d) => {
      if (k === 'fork') return d.options[Math.floor(rnd() * d.options.length)].first;
      if (k === 'build') return Math.floor(rnd() * (d.max + 1));
      return rnd() < 0.6;
    }});
    let guard = 0;
    while (s.phase !== 'over' && s.round <= 200) {
      if (s.phase === 'roll') {
        const x = rnd();
        if (x < 0.1) await g.payBail(); else if (x < 0.2) await g.useCard();
        await g.roll();
      } else await g.nextTurn();
      check(s, `seed ${9000 + gi}`);
      if (++guard > 5000) throw new Error('卡住了');
    }
    if (maxRounds) a.eq(s.phase, 'over', '有回合上限一定會結束');
    if (s.phase === 'over') { over++; a.eq(s.ranking.length, n); }
    rounds += s.round; total++;
  }
  note(`結束 ${over}/${total} 局，平均 ${Math.round(rounds / total)} 回合`);
});
})();
