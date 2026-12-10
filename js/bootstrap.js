/* Load presentation before starting the unchanged game loop. */
(async function () {
'use strict';
const scriptUrl = document.currentScript.src;
const root = new URL('../',scriptUrl);
const loadScript = path => new Promise((resolve,reject) => {
  const script = document.createElement('script');
  script.src = new URL(path,root).href;
  script.onload = resolve; script.onerror = () => reject(new Error('無法載入遊戲程式'));
  document.head.appendChild(script);
});
try {
  await MonopolyTheme.init(new URL('themes/',root));
  if (document.body.dataset.testPage === 'true') {
    for (const path of ['js/engine.js','js/ai.js','tests/harness.js','tests/sim.js','tests/engine.test.js','tests/balance.test.js']) await loadScript(path);
    await T.runAll(new URLSearchParams(location.search).get('g'));
  } else {
    for (const path of ['js/engine.js?v=20261015-fixes','js/ai.js?v=20260922-theme','js/app.js?v=20261015-drag-bounds']) await loadScript(path);
  }
} catch (error) {
  console.error(error);
  const box = document.getElementById('bootStatus') || document.getElementById('summary');
  if (box) { box.hidden = false; box.textContent = '遊戲載入失敗，請確認預設主題檔案完整後重新整理。'; }
}
})();
