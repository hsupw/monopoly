/* 極簡測試執行器：test(name, fn) 註冊，runAll() 依序執行並把結果畫在頁面上。 */
(function (root) {
'use strict';
const tests = [];
function test(name, fn, opts = {}) { tests.push({name, fn, group: opts.group || 'unit'}); }

class AssertError extends Error {}
const show = v => { try { return JSON.stringify(v); } catch (e) { return String(v); } };
const assert = {
  ok(v, m) { if (!v) throw new AssertError(m || `expected truthy, got ${show(v)}`); },
  eq(a, b, m) { if (a !== b) throw new AssertError(`${m || 'eq'}: expected ${show(b)}, got ${show(a)}`); },
  deep(a, b, m) { if (show(a) !== show(b)) throw new AssertError(`${m || 'deep'}: expected ${show(b)}, got ${show(a)}`); },
  range(v, lo, hi, m) { if (!(v >= lo && v <= hi)) throw new AssertError(`${m || 'range'}: ${show(v)} not in [${lo}, ${hi}]`); },
  async rejects(fn, Type, m) {
    try { await fn(); } catch (e) { if (!Type || e instanceof Type) return; throw new AssertError(`${m || 'rejects'}: wrong error ${e}`); }
    throw new AssertError(`${m || 'rejects'}: did not throw`);
  }
};

async function runAll(filter) {
  const out = document.getElementById('out'), results = [];
  const groups = filter ? filter.split(',') : null;
  for (const t of tests) {
    if (groups && !groups.includes(t.group)) continue;
    const li = document.createElement('li');
    li.textContent = `… ${t.name}`; out.appendChild(li);
    const t0 = performance.now(), notes = [];
    try {
      await t.fn(assert, n => notes.push(n));
      results.push({name: t.name, group: t.group, ok: true, notes, ms: Math.round(performance.now() - t0)});
      li.className = 'pass'; li.textContent = `✔ ${t.name}`;
    } catch (e) {
      results.push({name: t.name, group: t.group, ok: false, error: String(e && e.stack || e), notes});
      li.className = 'fail'; li.textContent = `✘ ${t.name} — ${e && e.message}`;
    }
    if (notes.length) { const pre = document.createElement('pre'); pre.textContent = notes.join('\n'); li.appendChild(pre); }
    await new Promise(r => setTimeout(r, 0));
  }
  const failed = results.filter(r => !r.ok).length;
  document.getElementById('summary').textContent = `${results.length - failed} / ${results.length} 通過` + (failed ? `，${failed} 失敗` : '');
  document.body.dataset.done = failed ? 'fail' : 'pass';
  root.__testResults = results;
  return results;
}

root.T = {test, assert, runAll};
})(window);
