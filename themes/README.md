# 遊戲主題

每個主題是一個 `themes/` 下的子資料夾，至少需要 `theme.json`。
遊戲開啟時會讀取 `themes/catalog.json` 產生開局選單。這是純靜態版本，不需要 PHP；新增主題時請手動更新清單。
目前提供 `default`（經典原版）、`halloween`（萬聖節派對）、`christmas`（聖誕嘉年華）、`lunar-new-year`（新春團圓）、`lantern-festival`（元宵燈會）與 `mid-autumn`（中秋月圓）。請保留原版：其他主題缺少的內容會沿用原版。

```text
themes/
  catalog.json           手動維護的主題選單
  default/
    theme.json           名稱、角色對應、配色、輪盤與事件文案
    skin.css             格子與棋盤內部的外觀
    characters/*.svg     四位玩家的角色圖
    icons/*.svg          地產、特殊格子與方向圖示
```

## 新增主題

1. 建立新資料夾。資料夾 ID 只使用小寫英文字母、數字、`-`、`_`，以英文字母或數字開頭，最多 64 字元。
2. 複製 `default` 的內容，修改 `theme.json` 的 `name`，再更換圖片、名稱與文案。
3. 在 `themes/catalog.json` 的 `themes` 陣列增加一筆資料，`id` 必須與資料夾名稱相同；`name` 與 `description` 請和該主題的 `theme.json` 一致：

   ```json
   {"id": "my-theme", "name": "我的主題", "description": "主題介紹"}
   ```

   請注意項目之間的逗號，不要使用註解或尾隨逗號。不要重複 `id`，也不要刪除 `default`。經典原版固定排在最前面，其餘主題依清單順序顯示。
4. 執行 `node tests/run.cjs theme` 檢查清單與主題，重新整理遊戲即可選擇；已發布的網站需要重新發布主題檔案和清單。

只有建立資料夾而沒有加入清單時，主題不會出現在選單。

也可以只放需要覆寫的欄位。最小設定如下：

```json
{
  "schemaVersion": 1,
  "name": "我的主題",
  "description": "主題介紹",
  "cells": {
    "L4": {"name": "新的地產名稱"}
  }
}
```

省略的欄位會沿用原版。圖片路徑相對於「該主題資料夾」，支援 SVG、PNG、WebP、JPG、JPEG、GIF；檔名使用英數字、`-`、`_`、`.`。不接受外部網址、絕對路徑或 `..`。
圖檔不存在時會改用對應的原版圖片。設定檔格式錯誤時，保留目前可用的主題並顯示訊息。

## 欄位

| 欄位 | 用途 |
| --- | --- |
| `schemaVersion` | 固定為 `1` |
| `name`、`description` | 選單名稱與說明 |
| `title` | 頁面與遊戲標題 |
| `logo` | 可選的主題 Logo 圖片路徑，顯示於開局與頁首；建議透明背景、3:1 比例。未設定的非原版主題顯示文字標題；載入失敗則沿用原版 Logo |
| `characters` | 依序對應四位玩家；每項為 `name`、`image`。玩家自行輸入的姓名保持不變 |
| `icons` | 以既有圖示 ID 對應圖檔，例如 `cafe`、`jail`、`up` |
| `cells` | 以固定棋盤格 ID 對應 `name` 與 `icon`；ID 不改變 |
| `groups` | 街區名稱及六位十六進位色碼 `color` |
| `levels` | 五級建築名稱，從空地到最高級 |
| `wheels` | 輪盤標題、符號、各扇區的文字及顏色；保留扇區數量與順序 |
| `palette` | 通用色彩；使用原版列出的鍵與 `#RRGGBB` 格式 |
| `text` | 說明、監獄操作、事件及建築文案 |
| `stylesheet` | 可選的 CSS 檔名，例如 `skin.css`；用於美術外觀，不改布局或操作。未提供時使用原版外觀 |

`text` 內的 `{0}`、`{1}` 等是遊戲提供的動態資料，例如玩家、金額、點數。
可以調整位置，但必須保留原本所有參數，不能寫 JavaScript。
`rules` 文案只允許原版使用的簡單 `ol`、`li`、`b` 與 `p` 格式，不允許腳本、事件屬性或任意 HTML。

名稱與說明是分開的欄位。若將「監獄」改名，請同步修改 `description.jail`、`description.cjail`、`jail.*`、`message.*`、`rules` 與相關輪盤扇區，避免說明仍使用舊情境。

## 規則與存檔

- 地價、租金、格子連結、輪盤機率、事件效果、監獄門檻與 AI 策略仍由 `js/engine.js`、`js/ai.js` 管理。
- 主題載入器只接受指定的呈現欄位，主題中加入 `price`、`rules`、`w` 等欄位不會改變玩法。
- 這一版在開局選單切換主題；選擇後會預覽棋盤與角色。
- 新存檔記錄主題 ID；讀取舊格式存檔時使用原版。存檔主題移除或無法載入時，以原版繼續。
- 清單無法讀取時仍可載入原版；其他主題需要在 `catalog.json` 登記。

## 本機預覽與靜態託管

本機預覽時，將專案放在既有網站伺服器的網站目錄，再透過對應網址開啟。
請透過 HTTP 網址開啟，不要直接雙擊 `index.html`，避免瀏覽器阻擋 JSON 載入。

託管時提供 `index.html`、`manifest.webmanifest`、`css/`、`js/`、`icons/` 與 `themes/`，保留資料夾結構。`tests/` 不需要發布；主機不需要 Node.js 或 PHP。
更換網址後，舊網址的瀏覽器存檔不會自動移轉，新網址仍支援本機儲存與繼續遊戲。

## 驗證

執行 `node tests/run.cjs` 可跑現有規則、平衡與主題測試。
`node tests/run.cjs theme` 只跑主題測試，包含 40 組對局與抽離前的固定種子結果比對。
主題測試也會驗證靜態清單、每個登記主題的設定與圖片／CSS 檔案。
瀏覽器測試頁：`tests/index.html?g=unit`。
