# YouTube 訂閱分組管理 (YouTube Subscription Folders)

<p align="center">
  <img src="assets/cover.png" alt="YouTube Subscription Folders Banner" width="100%" style="border-radius: 12px; margin-bottom: 16px;" />
</p>

<p align="center">
  <img src="icons/icon-128.png" alt="Logo" width="96" height="96" style="border-radius: 20px;" />
</p>

<p align="center">
  <strong>一款輕量、高效、注重隱私的 YouTube 訂閱頻道分組與管理 Chrome 擴充套件（Manifest V3）。</strong><br />
  
</p>

<p align="center">
  <a href="https://github.com/SunnyChan1010/youtube-subscription-folders/blob/main/LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License" /></a>
  <img src="https://img.shields.io/badge/Chrome_Extension-Manifest_V3-brightgreen.svg" alt="Manifest V3" />
  <img src="https://img.shields.io/badge/YouTube-Compatible-red.svg" alt="YouTube" />
  <img src="https://img.shields.io/badge/Privacy-100%25_Local-blueviolet.svg" alt="Privacy First" />
</p>

---

## ✨ 核心功能特色

1. **YouTube 左側導覽列原生整合 (Sidebar Guide)**
   - 在 YouTube 左側邊欄自然嵌入「📁 分組訂閱」區塊，支援即時搜尋分組與頻道、行內新增分組與 **`Alt+0~9` 鍵盤快捷鍵**。
   - 點擊展開/收合所屬頻道清單，點擊頻道直達頻道主頁；雙擊分組直接前往過濾動態牆。

2. **訂閱動態牆全功能過濾控制台 (/feed/subscriptions)**
   - **多分組並集與專注屏蔽模式 (Union & Focus Mute)**：支援單選或多選分組並集瀏覽，亦可將特定分組設為「屏蔽（Muted）」過濾干擾內容，篩選狀態跨重新整理自動保留。
   - **關鍵字快篩與片長區間篩選**：即時依關鍵字搜尋動態牆影片，並可依片長（全部 / `< 5m` 短片 / `5–20m` 中長片 / `> 20m` 長片）快速篩選。
   - **三合一內容開關與底部智能續載引擎 (Smart Scroll Pump)**：一鍵切換「👁️ 隱藏已看」、「🚫 隱藏 Shorts」與「🔴 僅看直播」；採用 $O(\Delta N)$ 增量過濾與底部 `IntersectionObserver` 智能續載（附即時掃描進度列與暫停／繼續控制），長清單向下滾動依然流暢不斷檔。

3. **隨處即時加入分組與退訂同步 (Quick Tagger)**
   - **頻道首頁 & 影片播放頁**：在訂閱按鈕或播放器下方提供「📁 加入分組」浮動選單（含行內快速建立新分組），無須跳出當前頁面。
   - **原生退訂同步清理**：於 YouTube 確認取消訂閱時，自動將該頻道同步自所有分組移除，避免殘留失效頻道。

4. **智慧自動歸類引擎 (Smart Auto-Categorization)**
   - 為各分組設定關鍵字或安全正規表達式（`autoKeywords`，內建 5 組預設分組常用中英文關鍵字），新同步頻道自動比對並歸入對應分組；後台亦提供「✨ 智慧自動歸類」一鍵整理既有未分類頻道。

5. **後台全方位管理與工具列彈窗 (Options & Popup)**
   - **管理後台（Options）**：支援一鍵／首次自動「🔄 同步 YouTube 訂閱」（支援多帳號與品牌帳戶）、分組排序、未分類頻道專區、**批次勾選操作列（支援 `Shift + Click` 連選移動／移除）**、「🔍 檢查退訂頻道」、「🧹 清理重複頻道」與 **JSON 備份匯出／匯入（含訂閱狀態比對與批次訂閱）**。
   - **工具列彈窗（Popup）**：支援一鍵同步訂閱、快速搜尋分組/頻道、行內建立新分組，並內建「隱藏已看／隱藏 Shorts／僅看直播」三合一即時開關。

6. **100% 本地優先隱私與零伺服器雲端同步**
   - 所有頻道資料與設定預設全數保存在瀏覽器本機（`chrome.storage.local`），零外部伺服器連線、零廣告、零追蹤代碼。
   - 支援選用 **Chrome 免費分片雲端同步（`chrome.storage.sync`）**，免註冊帳號即可跨裝置同步分組骨架。

---

## 🚀 安裝指南 (Installation)

1. **取得程式碼**：
   ```bash
   git clone https://github.com/SunnyChan1010/youtube-subscription-folders.git
   ```
   （或點擊 GitHub 右上方綠色 **Code** 按鈕下載 ZIP 並解壓縮）

2. **在 Chrome 瀏覽器載入**：
   - 開啟 Google Chrome 或 Microsoft Edge，在網址列輸入：
     ```text
     chrome://extensions/
     ```
   - 開啟右上角 **「開發人員模式 (Developer mode)」**。
   - 點擊左上角 **「載入未封裝項目 (Load unpacked)」**。
   - 選擇剛下載/克隆的 `youtube-subscription-folders` 資料夾。

3. **開始使用**：
   - 開啟 [YouTube](https://www.youtube.com/) 刷新頁面，即可開始建立自訂分組或於動態牆過濾影片！

---

## 📄 License
MIT License. Free for personal and non-commercial use.
