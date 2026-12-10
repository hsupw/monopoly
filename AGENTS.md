# 大富翁專案維護

- 本專案是純靜態 HTML/CSS/JavaScript 網站，不需要 PHP 或後端，也不需要 Node 本機服務。
- 以根目錄原始碼為準；正式網站是 GitHub Pages（main 分支根目錄），網址 https://hsupw.github.io/monopoly/ 。
- 保留既有玩法、AI 策略、Web Audio 音效與瀏覽器存檔相容性。
- 保留六個既有主題。主題選單由 `themes/catalog.json` 手動維護；新增主題依照 `themes/README.md`。
- 修改遊戲或主題後執行 `node tests/run.cjs`；推到 main 分支後，GitHub Pages 會自動更新。
