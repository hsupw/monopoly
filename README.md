# 猴雞狗豬大富翁

免費網頁桌遊，純靜態網站，保留玩法、AI、Web Audio 音效、瀏覽器存檔與六個主題。

正式網站：https://hsupw.github.io/monopoly/ （GitHub Pages，main 分支根目錄）

## 原始碼

- `index.html`：遊戲頁面。
- `js/engine.js`：規則、狀態與存檔驗證。
- `js/ai.js`：電腦玩家策略。
- `js/app.js`：互動、動畫、音效與儲存。
- `js/theme.js`：主題載入與原版回退。
- `js/bootstrap.js`：載入主題與遊戲程式。
- `themes/catalog.json`：手動主題清單。
- `themes/README.md`：新增主題說明。
- `tests/`：原有規則、平衡與主題測試。

## 驗證與發布

修改後執行 `node tests/run.cjs` 驗證；推到 main 分支後，GitHub Pages 會自動更新正式網站。

## 存檔

存檔保存在目前網址的瀏覽器本機儲存空間；換裝置、換瀏覽器或換網址不會自動轉移舊存檔。請透過 HTTP/HTTPS 開啟網站，避免直接開啟檔案造成 JSON 載入失敗。

## 搜尋引擎設定

首頁以「猴雞狗豬大富翁」為網站名稱，包含靜態遊戲介紹、搜尋摘要及 WebSite／VideoGame JSON-LD。`robots.txt` 開放爬取；目前尚未設定正式網址，確定新網址後，再補上首頁 canonical、分享及結構化資料網址。保持公開存取才可供搜尋引擎爬取。SEO 設定不保證收錄、排名或收錄時間。
