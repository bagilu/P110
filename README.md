# P110 SmoothRide V1

**中文名稱：** P110 優良駕駛  
**中文副標：** 手機感測式乘車舒適度與派車品質紀錄系統  
**English Title：** P110 SmoothRide  
**English Subtitle：** A Smartphone-Based Ride Comfort and Dispatch Quality Recording System  
**Slogan：** 每一次平穩抵達，都是服務品質。  
**English Slogan：** Every smooth ride is a measure of service quality.

## 1. V1 定位

本版本是 Web App / PWA 原型，用於驗證手機感測資料是否能反映乘車舒適度。它適合 GitHub Pages 展示、課堂專題、初步道路測試與概念驗證。

正式派車紀錄、長照接送、校車或監理訓練場景，後續建議發展為 Android App 或跨平台 App，以取得更穩定的背景紀錄、GPS 與感測器權限。

## 2. 主要功能

- 手機端讀取加速度資料。
- 支援 iOS 的 DeviceMotionEvent 授權按鈕。
- 支援 GPS 速度讀取。
- 可設定駕駛代號、車輛代號、任務類型。
- 可選擇手機固定方式。
- 可校正靜止基準。
- 即時顯示前後向、左右向、垂直向加速度與 jerk。
- 偵測急加速、急煞、急轉、顛簸／路面事件。
- 區分事件來源：driver、road、mixed。
- 行程結束後產生 JSON 報告。
- 本機 localStorage 保存最近 20 筆報告。
- 可選擇啟用 Supabase 上傳行程摘要與事件紀錄。

## 3. 重要限制

1. Web App 不適合正式長時間背景紀錄。螢幕關閉或切到背景後，感測器可能停止或不穩定。
2. 第一版應要求手機固定在車架或車內固定位置。
3. V1 不全程上傳高頻原始資料，只保存行程摘要與事件紀錄。
4. 事件門檻值仍需實測校正。
5. 不建議直接用於正式監理或派車考核。

## 4. 部署方式

### GitHub Pages

1. 將本資料夾內容上傳到 GitHub repository。
2. 到 Settings → Pages。
3. Source 選擇 main branch / root。
4. 開啟 GitHub Pages 網址。
5. 使用手機瀏覽器開啟。

GitHub Pages 具備 HTTPS，符合感測器與定位 API 的安全來源要求。

## 5. Supabase 設定

第一版可以完全不連 Supabase，照樣可本機測試。

若要啟用 Supabase：

1. 到 Supabase 建立專案。
2. 執行 `supabase_schema.sql`。
3. 複製 `config.sample.js` 為 `config.js`。
4. 填入：

```js
window.P110_CONFIG = {
  SUPABASE_URL: "https://你的專案.supabase.co",
  SUPABASE_ANON_KEY: "你的 anon key",
  ENABLE_SUPABASE: true
};
```

5. 重新部署網站。

## 6. 建議測試流程

1. 用手機開啟網站。
2. 按「啟用感測器」。
3. 將手機固定在車架或車內固定位置。
4. 按「校正靜止基準」。
5. 輸入駕駛代號與車輛代號。
6. 選擇任務類型。
7. 按「開始紀錄」。
8. 完成短程測試後按「停止並產生報告」。
9. 下載 JSON 或檢查 Supabase 資料。

## 7. 後續版本建議

### V2 Android App

- 背景紀錄。
- 鎖螢幕後持續紀錄。
- 穩定 GPS 與感測器頻率。
- 駕駛登入與車輛綁定。
- 防止中途關閉紀錄。

### V3 派車管理平台

- 派車單位管理介面。
- 駕駛、車輛、路線比較。
- 長照接送與校車服務品質儀表板。
- 路況顛簸熱點地圖。
- 路況應對分數。


## V1.1 視覺化更新：乘坐衝擊雷達圖

本版新增「乘坐衝擊雷達圖 Ride Impact Radar」，放置於「加速度即時波形」之前。

- 上方代表煞車減速度。
- 下方代表加速／暴衝。
- 左右代表側向加速度。
- 同心圓代表衝擊程度，由中心向外依序為輕微、中等、強烈、嚴重。
- 最新亮點最明亮，近期殘影會逐漸淡化。
- 同一區域若反覆出現衝擊，會形成較大的模糊熱區，用來表示該方向的衝擊頻率較高。
- Z 軸垂直衝擊改以側邊柱狀圖呈現，避免與前後左右平面衝擊混在同一張圖中。

這個雷達圖主要用於即時理解「乘客被往哪個方向推」，波形圖則保留作為工程檢查與數值觀察。
