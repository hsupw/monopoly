# 大富翁專案維護

- 本專案是純靜態 HTML/CSS/JavaScript 網站，不需要 PHP 或後端。
- 以根目錄原始碼為準；`dist/` 由 `node scripts/prepare-static.cjs` 產生，不要直接修改。
- 保留既有玩法、AI 策略、Web Audio 音效與瀏覽器存檔相容性。
- 保留五個既有主題。主題選單由 `themes/catalog.json` 手動維護；新增主題依照 `themes/README.md`。
- 修改遊戲或主題後執行 `node tests/run.cjs`；發布前重新產生 `dist/`。
- 不再使用 ChatGPT Sites，發布時使用產生的 `dist/`。
