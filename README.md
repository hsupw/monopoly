# 大富翁

本機搬遷已完成。請先閱讀 [本機使用說明](本機使用說明.md)，雙擊「開啟大富翁.command」啟動；開發修改根目錄原始碼，網站成品位於 dist/。完整對話位於 conversations/，雲端原版及版本紀錄備份位於 archive/。

從 `monopoly-static.zip` 匯入的純靜態網站，保留玩法、AI、Web Audio 音效、瀏覽器存檔與五個主題。

## 原始碼

- `index.html`：遊戲頁面。
- `js/engine.js`：規則、狀態與存檔驗證。
- `js/ai.js`：電腦玩家策略。
- `js/app.js`：互動、動畫、音效與儲存。
- `js/theme.js`：主題載入與原版回退。
- `themes/catalog.json`：手動主題清單。
- `themes/README.md`：新增主題說明。
- `tests/`：原有規則、平衡與主題測試。

## 驗證與發布

```sh
node tests/run.cjs
node scripts/prepare-static.cjs
```

`dist/` 是產生的網站成品，原始碼與測試保存在本專案以供後續修改。發布前重新產生 `dist/`，再發布該目錄。

## 存檔

存檔保存在目前網址的瀏覽器本機儲存空間；換裝置、換瀏覽器或換網址不會自動轉移舊存檔。請透過 HTTP/HTTPS 開啟網站，避免直接開啟檔案造成 JSON 載入失敗。

## 搜尋引擎設定

首頁以「猴雞狗豬大富翁」為網站名稱，包含靜態遊戲介紹、搜尋摘要、canonical、社群分享資訊及 WebSite／VideoGame JSON-LD。`robots.txt` 開放爬取，`sitemap.xml` 列出正式首頁；準備靜態檔案時會一併複製。主題切換保留網站名稱。

首頁以「猴雞狗豬大富翁」為網站名稱，包含靜態遊戲介紹、搜尋摘要及 WebSite／VideoGame JSON-LD。`robots.txt` 開放爬取；目前尚未設定正式網址，確定新網址後，再補上首頁 canonical、分享及結構化資料網址。保持公開存取才可供搜尋引擎爬取。SEO 設定不保證收錄、排名或收錄時間。
