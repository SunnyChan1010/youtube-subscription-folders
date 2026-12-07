# 📜 變更日誌 (Changelog)

本專案遵循 [Semantic Versioning 2.0.0](https://semver.org/lang/zh-TW/) 語意化版本規範，並採用 [Keep a Changelog](https://keepachangelog.com/zh-TW/1.0.0/) 格式記錄變更。

---

## [1.4.3] - 2026-12-07

### ✨ 訂閱動態牆頂部篩選列 v2：混合工作台重構 (UX & UI)
- **雙列吸頂混合工作台 (`scripts/content.js` / `styles/content.css` / `scripts/storage.js`)**：
  - 外層 `#yt-org-feed-filter-container` 改為 `position: sticky`（`top: var(--ytd-masthead-height, 56px)`），掛載時自動將上層非捲動 `overflow: hidden` 容器轉換為 `overflow: clip` 防止吸頂失效，並完整支援 YouTube 淺色與深色（`html[dark]`）主題。
  - **Row 1（精簡控制列）**：整合「📁 全部資料夾 (N)」選擇器按鈕、動態標題／頻道即時搜尋框、`篩選條件 (N)` 收斂按鈕（帶啟用計數徽章）、`展開全列 / 收合單列` 原位切換按鈕（狀態以 `feedFilterExpanded` 持久化）與一鍵 `重設` 按鈕。
  - **Row 2（全寬分組軌道 / 多列展開雲）**：隱藏原生細捲軸（`scrollbar-width: none`），改用左右圓形捲動箭頭（`‹` / `›`）、動態 Alpha `mask-image` 邊緣淡出與桌面滑鼠滾輪橫向捲動（自動保留觸控板 `deltaX` 手勢並於起迄邊界透傳垂直捲動）；單列收合時長雙語分組名稱適度截斷省略，點擊展開全列即時切換為多列晶片雲顯示全名。
  - **Row 3（動態生效條件列 `#yt-org-active-pills-row`）**：套用任何篩選或屏蔽時即時浮現，支援單項 `×` 移除與「重設全部」，並維持本地自我設定回聲抑制（不重建 `#yt-org-feed-filter-bar`）。
  - **原生 Top Layer Popover（`popover="auto"` 含相容降級）**：新增可即時搜尋（含 CJK IME 組字防護）、支援左側 Checkbox 多選聯集與右側 `⊘` 屏蔽的資料夾選擇器（`#yt-org-popover-folders`），以及收斂片長下拉選單與「隱藏已看／隱藏 Shorts／僅看直播」開關的篩選條件面板（`#yt-org-popover-filters`），同時保留主列晶片 `Ctrl/Shift+點擊` 多選與右鍵／`Alt+點擊` 屏蔽。

### 🛡️ 安全加固、穩定性與架構最佳化 (Security & Hardening)
- **ReDoS 狀態機防護 (`initial_data.js` / `storage.js`)**：升級 `isSafeRegexPattern()` 攔截巢狀量詞、重疊交替與回溯繞過模式（`< 5ms` 內拒絕）。
- **`chrome.storage.sync` UTF-8 分片與原子安全 (`storage.js`)**：精確計算中文字／Emoji UTF-8 位元組上限（`< 8192 bytes`），且寫入失敗時絕不預先刪除舊分片備份；`withStorageLock` 整合 Web Locks API (`navigator.locks`) 跨 Context 互斥鎖並正確傳遞 `chrome.runtime.lastError`。
- **URL 與頭像消毒強化 (`initial_data.js` / `storage.js`)**：`sanitizeUrl()` 阻擋 `/\evil.com` 反斜線 Open Redirect 與含帳密 URL；`sanitizeAvatarUrl()` 僅允許內建 `YT_DEFAULT_AVATAR` SVG 並設 2048 字元上限。
- **最小權限與頁面防護 (`manifest.json` / `youtube_api.js` / `content.js` / `options/*`)**：移除 `manifest.json` 非必要 `tabs` 權限；強化 `isYouTubePageContext()` 嚴格 Hostname 驗證與 `CANONICAL_CHANNEL_ID_RE` IPC 校驗；移除無條件 `setInterval` 輪詢；優化管理後台版面與外部連結 `rel="noopener noreferrer"`。

### 🧪 測試驗證 (Tests)
- 新增 `test/test_feed_filter_bar_v2.js`、`test/test_audit_v143_hardening.js` 與 `test/test_storage_invariants.js` 並納入 `npm test`（全部 10 大測試套件與 SAST Rules 1–10 100% 通過）。

---

## [1.4.2] - 2026-11-29

### 🐛 動態牆分組過濾與無限滾動核心修復 (Fixed)
- **修復 `card.closest('.yt-org-hidden')` 永久隱藏 Bug (`scripts/content.js` / `styles/content.css`)**：
  - 將推薦／Shorts 橫列隱藏類別獨立為 `.yt-org-hidden-shelf`，卡片過濾入口僅檢查父層 `card.parentElement?.closest('.yt-org-hidden-shelf')`，避免卡片被自身 `.yt-org-hidden` 誤鎖；同步統一為 `.yt-org-card-hidden`。
  - 徹底解決「直接從分組 A 切換至分組 B 時卡片無法重新顯示」以及「Polymer 延遲渲染作者連結造成新片永久消失」的問題（加入 Pending-Author Guard，未完成水合時標記 `authorPending = true` 不寫入 `filterKey`，待作者節點插入立即重評還原）。
- **新增新版 YouTube 鎖定卡片作者選擇器**：於 `YT_DOM_SELECTORS.authorLinks` 擴充 `yt-lockup-metadata-view-model` 與 `yt-avatar-stack-view-model` 選擇器，防止新版版面影片被誤隱藏。
- **收合空白網格行 (`syncGridRowVisibility`)**：為 `ytd-rich-grid-row` 自動切換 `.yt-org-empty-row`（不搬移 Polymer 子節點），消除隱藏全部卡片後的大片空白留白。

### ⚡ 增量過濾與底部智能續載效能重構 (Performance & UX)
- **增量 $O(\Delta N)$ 動態牆過濾 + `WeakMap` 元資料快取**：
  - 以 `cardEvalCache`（`WeakMap`）取代寫入 9 個 `card.dataset.ytOrg*` 屬性並快取 `isWatched` 狀態。
  - 重構 `setupFeedObserver()`（保留防抖機制）與 `applyFeedFilters()`，正常向下滾動僅處理新增／待水合／未看變更卡片（1,500 張既有卡片下連續 20×30 張增量掃描僅耗時 **`6.38ms`**，既有卡片重複查詢 **`0`** 次），徹底消除滾動越深越卡頓的主線程阻塞。
- **底部感知智能續載引擎與進度狀態列 (`#yt-org-feed-pump-status`)**：
  - 取代原 `visibleCardsCount >= 6` 即停機的舊設計，改用 `IntersectionObserver`（`rootMargin: '600px 0px'`）限定掃描目前可見訂閱容器內之 `ytd-continuation-item-renderer`（避開背景 `[hidden]` SPA 頁），支援首屏（目標 8 部／上限 10 批）與滾底波次續載（每波 +6 部／上限 8 批）。
  - 具備 Spinner 載入感知（`1500ms` 等待不浪費配額）、`2500ms` 停滯熔斷（最多連續 2 次）及非搶佔式觸發；底部顯示即時掃描批數與影片數，並提供「暫停掃描 / 繼續掃描更多 / 檢視全部動態」控制按鈕。
- **消除自我設定回聲與雙重初始化**：加入 `500ms` `suppressSettingsOnlyEchoUntil` 抑制本地設定寫入引發的冗餘側邊欄／篩選列重建（跨分頁／彈窗變更照常即時同步），並以 `80ms` `schedulePageUpdate()` 合併連續 SPA 導航事件與修復 `Alt+0..9` 快捷鍵即時高亮側邊欄。

### 🧪 測試驗證 (Tests)
- 新增 `test/test_feed_scroll_perf.js`（涵蓋 F-01～F-06 靜態合約、延遲水合還原、跨分組切換、空行收合、底部續載狀態機、回聲抑制及 1,500 卡增量效能基準），並納入 `npm test` 強制把關。

---

## [1.4.1] - 2026-11-29

### 🐛 關鍵修復與訂閱同步增強 (Fixed & Added)
- **修復 InnerTube 訂閱清單解析歸零 (`extractChannelsFromBrowseData`)**：修正對標題命中黑名單之容器節點（如 `tabRenderer`「訂閱內容 / Subscriptions」）提前剪枝導致讀取 0 個頻道的致命問題，僅於錄入頻道節點時過濾系統按鈕，並新增新版 `lockupViewModel` / `channelViewModel` 與 `descriptionSnippet` 解析。
- **完整多帳號／品牌帳戶（Brand Account）與 HTML 降級備援**：
  - 全頁掃描 `<script>` 提取數字／字串 `SESSION_INDEX` 與 `DELEGATED_SESSION_ID`（`X-Goog-PageId`），優先取用活躍 YouTube 分頁，並組合簽發 `SAPISIDHASH` / `SAPISID1PHASH` / `SAPISID3PHASH`。
  - 新增 `extractChannelsFromHtml()`，當 InnerTube `FEchannels` 失敗或傳回 0 筆時自動降級抓取 `/feed/channels` HTML `ytInitialData` 與後續分頁，並輸出明確繁體中文診斷提示（`diagnosticHint`）。
- **一鍵同步與首次自動同步體驗 (Options / Popup / Content)**：
  - 於管理後台頂部（`#btn-sync-subscriptions`）、彈窗（`#btn-sync-subs`）及空狀態視圖補齊「🔄 同步 YouTube 訂閱」入口；首次開啟後台且本地頻道數為 0 時自動觸發同步並切入「未分類頻道」（不再誤報「全部已分組」）。
  - 升級 `/feed/channels` 同步橫幅優先走 InnerTube 完整分頁（含 DOM 降級）；強化側邊欄被動抓取支援 `lh3.googleusercontent.com` 與最多 3 次重試。
- **預設分組關鍵字與非破壞性寫入**：為 5 個預設分組加入常用中英文 `autoKeywords`（`DEFAULT_FOLDER_KEYWORDS`）與一次性升級補植 `seedDefaultFolderKeywordsIfEmpty()`；UI 同步透過 `enrichChannelsMetadata(..., { onlyUncategorized: true })` 僅新增與自動歸類未分類頻道，絕不覆蓋已手動整理的分組。

### ⚡ 全層級效能最佳化 (Performance)
- **資料與規則引擎 (`storage.js`)**：新增 `_compileKeywordRules()`、`_prepareChannelMatchTarget()` 與 `_matchesCompiledRules()` 預編譯規則與預正規化頻道文本（1,000 頻道 × 20 分組 × 10 關鍵字實測：`enrich` `47.26ms → 19.28ms`、`runAutoCategorization` `32.53ms → 17.60ms`）；合併雙重索引建構；以 `namesToPurgeMap` 分桶消除 `batchRemoveUnsubscribedChannels()` 之 $O(C \times M)$ 名稱掃描（`8.98ms → 5.20ms`）。
- **InnerTube 解析層 (`youtube_api.js`)**：單遍歷同時擷取頻道與 `continuationToken`（500 頻道 × 20 次 `48.87ms → 31.77ms`）、移除節點級陣列分配、`resolvedChannelCache` 加入 4,000 筆 FIFO 上限、共用 `SHARED_TEXT_ENCODER` 並以 `Promise.all()` 並行計算三重 SAPISID 雜湊。
- **YouTube 頁面注入層 (`content.js`)**：側邊欄收合分組懶渲染（`data-hydrated="0"`）+ 100ms 防抖 $O(1)$ 搜尋 + 容器事件委派 + 頭像 `loading="lazy"`；動態牆過濾集合快取與 `ytOrgIsLive` `dataset` 快取；背景分頁（`document.hidden`）停用 800ms 輪詢與 `visibilitychange` 補檢；合併連續 Storage 更新通知。
- **管理後台與彈窗 (`options.js` / `options.css` / `popup.js`)**：`.channel-card` 啟用 `content-visibility: auto`；後台實作 120 筆漸進式分批渲染（`IntersectionObserver`）、`<select>` 選項延遲注水（`data-hydrated="0"`）、`channelsGridEl` 單一事件委派、$O(1)/O(\text{range})$ 勾選同步及消除同步後雙重重繪；Popup 搜尋反向索引延遲建構（`ensurePopupSearchIndex()`）。

### 🧪 測試與品質守衛 (Tests & SAST)
- 新增 `test/test_subscription_sync.js` 與 `test/test_perf_benchmarks.js` 並納入 `npm test`；強化 `scripts/audit_code_rules.js` CJK IME `Enter` 組字防誤觸與 `CHROMEWEBSTORE.md` 隱私邊界檢查。

---

## [1.4.0] - 2026-11-12

### 🚀 新增功能 (Added)
- **訂閱動態牆即時關鍵字快篩與片長區間篩選**：於 `/feed/subscriptions` 新增 `#yt-org-feed-search-input`（150ms 防抖）與 `#yt-org-feed-duration-select`（全部 / `< 5m` 短片 / `5–20m` 中長片 / `> 20m` 長片）。
- **既有未分類頻道「✨ 智慧自動歸類」 (`runAutoCategorization`)**：於 Options 未分類視圖與頂部工具列新增一鍵智慧歸類按鈕，依各分組 `autoKeywords` 自動掃描並歸類既有未分類頻道。
- **多分組並集與專注靜音跨重整持久化**：於 `DEFAULT_SETTINGS` 新增 `selectedFeedFolderIds`、`mutedFeedFolderIds` 與 `feedDurationFilter`，跨重新整理與跨分頁完整保留動態牆過濾狀態。
- **Popup 三合一快速過濾開關**：於 Popup 新增「👁️ 隱藏已看 / 🚫 隱藏 Shorts / 🔴 僅看直播」即時切換開關。

### 🛡️ 資訊安全加固與資料完整性修復 (Security & Reliability — C-01 ~ L-01)
- **[C-01] 自動歸類引擎 ReDoS 防護 (`isSafeRegexPattern`)**：攔截巢狀量詞與多重萬用字元回溯（`< 0.1ms`），自動剝除狀態型旗標 `g`/`y`，並對比對字串實施安全長度截斷。
- **[H-01] 修復 `deduplicateData()` 遺失 `autoKeywords` 與強化 `syncWithCloud()` 消毒**：確保「清理重複頻道」與「匯入備份」100% 保留 `autoKeywords`，並新增 `sanitizeRemoteFolder()` 防禦雲端髒資料與原型鏈污染鍵名（`__proto__` / `constructor`）。
- **[H-02] 嚴格頭像與連結網域白名單 (`ALLOWED_AVATAR_HOSTS`)**：阻絕外部追蹤信標（Tracking Pixel）與非 YouTube 釣魚網址，並自動將 `http:` 頭像升級為 `https:`。
- **[M-01 / L-01] 嚴格 Fail-Closed 訊息驗證與分頁完整性透傳**：`content.js` 強制驗證 `!sender || sender.id !== chrome.runtime.id`，`setStorage()` 納入 `withStorageLock()`，修復 `EXEC_FETCH_SUBSCRIBED_CHANNELS` 透傳 `isComplete` 旗標，並統一委派 `YTFolderUtils` 共用消毒函式。

### ⚡ 深度效能最佳化與 O(1) 架構重構 (Performance — P-01 ~ P-04)
- **[P-01] 單一 IPC 批次讀取與自癒寫回 (`getAllData` & `computeUncategorizedChannels`)**：將各端 `loadData()` 由 3～4 次序列式 `chrome.storage.local.get` 合併為單次 IPC 批次讀取（`0.92ms`），讀取自癒僅一次性寫回 Storage。
- **[P-02] 正規表示式預編譯快取池 (`COMPILED_REGEX_CACHE`) 與 $O(1)$ 自動歸類**：新增 `getCompiledSafeRegex()` 與 `_prepareKeywordFolders()`，消除數萬次重複 `new RegExp()` 編譯與 `Array.includes` 線性查找（1,000 頻道 × 20 分組共 20,000 次評估僅需 `46.04ms`）。
- **[P-03] 前景 $O(1)$ 反向索引與動態牆卡片 `dataset` 快取 (`rebuildInMemoryIndices` & `getCardAuthorMetadata`)**：將輪詢與選單之頻道/分組查找降為 $O(1)$，並快取卡片作者與 Shorts 狀態至 `card.dataset`，搭配 `findFirstActionElement()` 短路選擇器查詢。
- **[P-04] 迴圈不變量外提 (LICM) 與 Popup 反向索引防抖**：於 `options.js` 將 `<option>` 字串組裝外提至迴圈外（$O(F)$ 取代 $O(N \times F)$），並於 `popup.js` 建立 `foldersByChannelToken` 反向索引與 `100ms` 搜尋防抖。

---

## [1.3.0] - 2026-11-01

### 🚀 新增功能 (Added)
- **智慧自動歸類引擎 (`autoKeywords`)**：
  - 分組支援設定關鍵字清單（例如 `AI, LLM, GPT`），新同步頻道時自動比對頻道標題與 Handle，純本地 0 延遲自動歸類，大幅降低新訂閱整理負擔。
- **動態牆多分組並集過濾與專注屏蔽模式 (Multi-Folder Union & Focus Mute Mode)**：
  - 動態牆頂部 Chips 支援多選分組聯集顯示，並可將特定分組設為「屏蔽（Muted）」，徹底淨化訂閱動態牆。
  - 切換過濾條件時自動重置滾動推進狀態計數器（`pumpAttempts = 0`），徹底杜絕不同分組間的飢餓判定污染。
- **緊湊分片雲端同步 (Compact Sharded Cloud Sync)**：
  - 透過 `chrome.storage.sync` 實作自動分片骨架（`<8KB` 分片單元），支援跨設備跨瀏覽器同步分組配置與頻道映射，並具備縮容清理（Purge Obsolete Chunks）自癒機制。
  - 同步彈窗確認流程升級：點擊取消（Cancel）時安全終止流程，杜絕誤操作覆蓋。
- **後台批次操作工具列 (Options Bulk Action Bar)**：
  - 支援核取方塊全選與 `Shift + Click` 連續選取多個頻道，提供「批次移動至分組」與「批次自當前分組移出」浮動操作列。
  - 切換分組資料夾時自動清空歷史勾選集合，杜絕幽靈選取跨組誤傷。
- **Popup 工具列行內非阻塞快速建組**：
  - 徹底移除阻塞式的 `window.prompt()`，改為行內平滑輸入框，支援 `Enter` 快速建組與 `Escape` 取消。

### 🛡️ 架構重構與防禦加固 (Architectural Resilience)
- **可重入非同步互斥鎖 (`withStorageLock`) 全面守護**：
  - 將所有存儲讀寫操作（包括批量添加、移動、刪除、雲端同步等）納入 FIFO 互斥佇列，徹底根除並發 Read-Modify-Write 競爭丟失問題。
- **分頁中斷防禦守衛 (`isComplete`) 與超時熔斷**：
  - 在 `extractAllSubscribedChannels` 引入 `isComplete` 嚴格旗標，當 YouTube InnerTube API 網路中斷或分頁異常時，嚴禁以殘缺數據覆蓋未分類頻道列表。
  - 全專案網路請求全面受 `fetchWithTimeout`（10s~60s）嚴密守護，徹底消除無限掛死。
- **集中式 DOM 選擇器登錄檔 (`YT_DOM_SELECTORS`)**：
  - 收斂 `content.js` 零散選擇器至頂層單一真相來源，增強對 YouTube 改版之容錯防禦與快速適配能力。
- **標籤注入解耦防禦**：
  - 拔除頻道標籤注入器（Tagger）對退訂頻道的被動隱式刪除，避免因 YouTube DOM 延遲渲染或元件回收而誤刪真實訂閱。
- **獨立全域圖片錯誤防禦**：
  - 圖片降級監聽器獨立掛載，404 時自動平滑降級至本地高解析 SVG Data URI，不再依賴外部 CDN。

### ⚡ 效能與代碼減負 (Performance & Doing Subtraction)
- **刪除冗餘資產 `scripts/initial_data.json`**：
  - 遵循減法原則，刪除重複的 JSON 靜態檔案，由 `scripts/initial_data.js` 的 `YTFolderUtils` 統一維護核心消毒與常數單一真相源。
- **跨別名 (`@handle` 與 `UC...`) 雙向索引原子操作**：
  - 於 `batchMoveChannels` 與 `batchRemoveChannelsFromFolder` 建立雙向查詢雜湊表，單次批次處理僅需 **1 次原子磁碟寫入**，徹底告別 N+1 磁碟寫入風暴。

---

## [1.2.0] - 2026-10-14

### 🛡️ 架構重構與穩定性防線 (Architectural Resilience)
- **修復跨頁狀態失聯（`chrome.storage.onChanged` 鍵名對齊）**：
  - 修正 `content.js` 與 `options.js` 中對錯誤鍵名（`_v1` 後綴）的檢查，精確對齊 `storage.js` 的 `yt_folders`、`yt_channels`、`yt_settings`，並引入 120ms~150ms 防抖，徹底消除跨分頁編輯導致的陳舊快照覆蓋（Lost Update）。
- **側邊欄單雙擊 DOM 衝突修復與捲動位置保留**：
  - 在 `renderSidebarContent()` 前後自動記錄並還原 `scrollTop`，切換分組時不再彈回頂部。
  - 分離箭頭展開（0ms）與資料夾點擊，加入 180ms 單雙擊區分計時器與 `suppressNextStorageSidebarRebuild` 旗標，雙擊跳轉 `/feed/subscriptions` 時穩定合成原生事件，不再因 `updateSettings` 寫入導致節點銷毀重建。
  - 拔除側邊欄阻塞式 `window.prompt()`，改為優雅的非阻塞行內快速輸入框（`#yt-org-sidebar-new-folder-box`，支援 `Enter` 建立與 `Escape` 取消）。
- **消除批次訂閱/退訂之 N+1 儲存寫入雪崩**：
  - 於批次退訂與自動訂閱期間停用逐筆 Storage 寫入，批次完成後一次性原子呼叫 `batchRemoveUnsubscribedChannels` / `batchUpdateChannels`，將原先 50 筆操作的 150 次磁碟寫入與廣播壓縮為嚴格的 **1 次**。
- **網路請求超時防線與重度用戶分頁同步保護**：
  - 為 `youtube_api.js` 所有 6 處 `fetch` 加上統一的 `fetchWithTimeout()`（`AbortController` 超時防禦），防止網路掛起造成無限轉圈。
  - 將分頁委託同步超時從 15 秒調升至 **60 秒**，徹底杜絕 >800 頻道的重度用戶在 15 秒時觸發的雙倍請求風暴。
- **多帳號與品牌頻道（Brand Account）認證支援**：
  - 於 `getAuthSession` 與 `content.js` 動態提取 `SESSION_INDEX` (`X-Goog-AuthUser`) 與 `DELEGATED_SESSION_ID` (`X-Goog-PageId`)，並在 InnerTube API 遭遇 401/403 時自動清理快取自癒重試 1 次。
- **@handle 本地雙層快取與消除殘留 $O(F \times C^2)$ 線性掃描**：
  - `resolveChannelDetails` 優先查詢記憶體快取與本地 `YTFolderStorage.getChannels()`，已存在的 Handle 享 **0 網路請求** 即時解析，省去 90%+ 的 2MB 網頁 HTML 下載。
  - `handleCheckUnsubscribedChannels` 預先建立 `channelByToken` `Map` 索引，降至 $O(F + C)$。

---

## [1.1.1] - 2026-10-14

### 🛡️ 安全性強化 (Security)
- **修補 DOM XSS 與屬性注入弱點**：
  - 於 `popup.js` 與 `options.js` 的搜尋無結果狀態中強制對查詢字串執行 `escapeHtml(query)` 轉義，並在所有頻道寫入端點強制執行 `sanitizeAvatarUrl()` 與 `sanitizeUrl()`。
  - 收緊 `sanitizeFolderColor()` 正規表達式，僅允許標準 3/4/6/8 碼 Hex 色碼（`#RGB` / `#RGBA` / `#RRGGBB` / `#RRGGBBAA`）。
- **防禦 SSRF 與路徑穿越 (`buildSafeYouTubeChannelUrl`)**：
  - 於 `youtube_api.js` 與 `options.js` 新增嚴格 YouTube 官方網域白名單（`www.youtube.com` / `youtube.com` / `m.youtube.com`）與頻道路徑格式校驗，阻絕外部主機請求與路徑穿越。
- **擴充套件訊息邊界驗證**：
  - 於 `background.js` 與 `content.js` 的 `chrome.runtime.onMessage` 強制驗證 `sender.id === chrome.runtime.id` 與特權指令發起端來源。
- **最小權限與純淨打包**：
  - 移除 `manifest.json` 中未使用的 `web_accessible_resources` 項目，並重構 `release.js` 僅將執行期必要檔案打包入 Release ZIP。

### 🐛 問題修復與穩定性提升 (Fixed)
- **解決可重入非同步互斥鎖 (`withStorageLock`) 並發競爭條件**：
  - 序列化 `storage.js` 所有 `chrome.storage.local` 的 Read-Modify-Write 操作，徹底根除快速連續點擊分組或背景同步同時觸發時的資料覆蓋遺失（Lost Update）。
- **修復新同步與去重後「未分類頻道」被隱藏的問題**：
  - 修正 `batchAddChannels()` 與 `deduplicateData()` 中 `isSubscribed` 預設值為 `true`（`raw.isSubscribed !== false`），並於 `/feed/channels` 一鍵同步時顯式標記 `isSubscribed: true`。
- **跨分頁即時狀態同步 (`chrome.storage.onChanged`)**：
  - 於 `background.js`、`content.js` 與 `options.js` 補齊 `STORAGE_UPDATED` 廣播與 `chrome.storage.onChanged` 監聽，確保多開分頁與管理後台即時同步。
- **移除無效分頁 Fallback 與死碼**：
  - 移除 `acquireExecutionTab()` 對無回應 YouTube 分頁的盲目回退，並清理 `options.js` 重複綁定的事件處理器。

### ⚡ 效能最佳化 (Changed)
- **$O(N)$ 雜湊索引取代 $O(N^2)$ 線性掃描**：
  - 重構 `deduplicateData()`、`getUncategorizedChannels()`、`enrichChannelsMetadata()` 與 `batchAddChannels()`，預先建立 `Map` / `Set` 索引，大幅提升數百個訂閱頻道下的去重與檢索速度。
- **YouTube DOM 查詢範圍收斂與 Fast-Path**：
  - 於 `checkAndInjectChannelTagger()` 新增 `dataset.urlKey` 快速返回守衛，並將 `applyFeedFilters()` 查詢範圍限制於活躍的 `ytd-browse` 容器。

---

## [1.1.0] - 2026-10-11

### 🚀 新增功能 (Added)
- **動態牆自動推進機制 (Scroll Pump Engine)**：
  - 徹底解決冷門分組與強過濾條件下的「分頁飢餓 / 滾動卡死 (Feed Starvation)」問題。
  - 當過濾後可視影片數量小於 6 部且 YouTube 底部 continuation 載入哨兵存在時，自動發起安全且限額（上限 5 次）的自動推進滾動，確保頻道歷史影片正常載入。
- **🚫 隱藏 Shorts 短片專屬過濾開關**：
  - 於訂閱動態牆頂部 Chips 區域加入「🚫 隱藏 Shorts」獨立快捷按鈕，即時過濾動態牆中所有的 Shorts 短片卡片及 Shorts 推薦貨架。
- **🔴 直播中節目快篩開關**：
  - 新增「🔴 僅顯示直播」開關，即時掃描並篩選出正在進行實況直播的頻道，方便快速追蹤熱門動態。
- **側邊欄分組即時搜尋框 (`#yt-org-sidebar-search-input`)**：
  - 於左側邊欄「📁 分組訂閱」頂部加入緊湊搜尋列，輸入關鍵字即時篩選分組名稱與所屬頻道，並自動展開匹配分組之子頻道列表。
- **鍵盤快捷鍵切換 (`Alt + 0~9`)**：
  - 在 `/feed/subscriptions` 頁面支援快捷鍵導航：`Alt + 0` 快速切換至「全部動態」，`Alt + 1` 至 `Alt + 9` 快速切換前 9 個分組，具備操作 Toast 視覺反饋。
- **Options 管理後台功能強化**：
  - 左側邊欄新增分組即時搜尋框 (`#input-search-folders`)，方便快速篩選查找大量分組。
  - 正常分組視圖新增 `select-folder-move` 一鍵跨組遷移選單，可直接將頻道移動至其他分組，免去手動刪除重新添加的步驟。
- **自適應容錯 DOM 選擇器引擎 (Resilient Fallback Selectors)**：
  - 支援 `yt-lockup-view-model`、`.yt-core-attributed-string a` 等 YouTube 最新 Web Components / Polymer 節點結構，大幅提升抗改版穩定性。

### ⚡ 效能極致優化 (Changed)
- **消除 800ms 磁碟 I/O 輪詢 (Zero-I/O Polling Loop)**：
  - 實作純記憶體快取解析 `getCachedFolderIdsByChannel`，在觀看影片及頻道頁面時完全隔絕頻繁的 `chrome.storage.local.get` 磁碟讀取，每小時節省逾 4,500 次磁碟存取；並加入訂閱狀態防抖守衛，大幅降低 CPU 與記憶體負擔。

### 🐛 問題修復 (Fixed)
- **YouTube SPA 內部導航狀態保持 (Sidebar State Persistence)**：
  - 修復點擊 YouTube 影片或頻道跳轉時邊欄分組展開狀態自動摺疊問題，點擊展開即時持久化至 `settings.expandedFolders`，並保留邊欄搜尋關鍵字與過濾結果。
- **消除重複事件監聽器與記憶體洩漏風險 (Idempotent Event Listeners)**：
  - 為浮動選單全域事件引入冪等保護標誌，統一圖片錯誤降級監聽器，防止多重註冊。

---

## [1.0.4] - 2026-09-23

### 🐛 問題修復 (Fixed)
- **徹底過濾與清理 YouTube 系統 UI 操作按鈕（如 "Create post" / "建立貼文" 等）**：
  - **根本原因排查**：在透過 YouTube InnerTube API 獲取已訂閱頻道清單（`browseId: 'FEchannels'`）時，YouTube 回傳之 JSON 結構頂層包含導覽列與頂部操作選單（`topbar`）。該選單內含有指向使用者自身頻道社群分頁的「建立貼文」（`Create post` / `建立貼文`）按鈕，過去的遞迴遍歷無差別掃描整個 JSON，導致該按鈕名稱被誤識別為頻道名稱並存入本地儲存，最終出現在「未分類頻道」中。
  - **API 提取防護**：於 `extractChannelsFromBrowseData` 中全面忽略 `topbar`、`header`、`masthead`、`guide` 及 `responseContext`，並在收集頻道前嚴格校驗標題與 Handle，徹底阻絕非頻道操作按鈕。
  - **儲存層自動淨化 (Auto-Sanitization)**：在 `getChannels()` 讀取時自動過濾並刪除已污染的系統操作按鈕（包括 `Create post`, `Upload video`, `Settings`, `建立貼文`, `上傳影片`, `設定` 等繁簡日英名稱），同時在 `getUncategorizedChannels()`、`batchAddChannels()`、`deduplicateData()` 與 `options.js` 中實施多層安全過濾，杜絕任何幽靈按鈕卡片。

---

## [1.0.3] - 2026-09-23

### 🚀 新增功能 (Added)
- **「🔍 檢查退訂頻道」一鍵檢測與批量清理**：
  - 於管理頁面（Options）頂部操作列新增「**🔍 檢查退訂頻道**」專屬按鈕。
  - 即時連線 YouTube InnerTube 比對當前真實訂閱狀態，精準篩選出已在 YouTube 取消訂閱但仍留在擴充功能分組中的頻道。
  - 提供專屬清理確認視窗（`#cleanup-unsubscribed-modal`），顯示頻道頭像、名稱、Handle 及目前所屬分組標籤，支援全選/反選，一鍵自所有分組徹底清除。
- **頻道頭像與元數據自動補全 (Channel Metadata Enrichment)**：
  - 比對訂閱清單時，自動將 YouTube 回傳之最新真實高畫質頭像 (`avatarUrl`) 與頻道名稱補全至本地儲存，解決 Takeout 匯入頻道只有 `UC...` 原始 ID 且無頭像之問題。

### 🐛 問題修復 (Fixed)
- **修復預設頭像 404 破圖問題**：
  - 原先使用的預設頭像 URL `https://www.gstatic.com/youtube/img/creator/avatar/default_avatar_72.png` 伺服器端已返回 404 Not Found。
  - 改用現代深色 YouTube 風格人像剪影 SVG（Base64 Data URI），完全**本地端運作、零網路請求、永不失效**。
  - 加入全域 Capture 階段圖片加載錯誤事件監聽器，確保任何圖片載入異常時自動平滑降級，徹底杜絕破圖圖示。
- **修復退訂頻道流入「未分類」問題**：
  - 修正 `YTFolderStorage.getUncategorizedChannels()`，嚴格過濾排除 `isSubscribed === false` 的頻道，防止已退訂頻道意外出現在未分類頻道列表中。

### ⚡ 效能與架構優化 (Changed)
- **原子化批次寫入 (`batchRemoveUnsubscribedChannels`)**：
  - 批次移除多個已退訂頻道時改採單次原子寫入，避免多次頻繁觸發 `chrome.storage.local` I/O。

---

## [1.0.2] - 2026-09-23

### 🐛 問題修復 (Fixed)
- **未訂閱頻道即時狀態偵測與分組強制同步清理**：
  - 強化即時監聽與攔截 YouTube 退訂行為，確保頻道退訂時立即同步將該頻道自所有分組中移除。

---

## [1.0.1] - 2026-09-23

### 🚀 新增功能 (Added)
- **取消訂閱頻道時同步取消分組**：
  - 增加即時監聽使用者在 YouTube 點擊取消訂閱時的事件，自動觸發資料庫分組清理。

---

## [1.0.0] - 2026-09-22

### 🚀 新增功能 (Added)
- **自訂訂閱分組管理**：
  - 支援建立、重新命名、自訂 Emoji 圖示與色標的分組資料夾。
  - 內建 10 大預設分類結構（遊戲、時事、科技、日韓文化、體育、思維學習等）。
- **YouTube 側邊欄原生整合**：
  - 在 YouTube 左側導覽列無縫注入「📁 分組訂閱」區塊。
  - 支援資料夾樹狀收合、頻道計數徽章與快捷新增按鈕。
- **訂閱動態牆即時過濾 (`/feed/subscriptions`)**：
  - 動態牆頂部自動注入分組 Filter Chips，支援一鍵切換特定分組的影片動態。
  - 加入「👁️ 隱藏已看」過濾按鈕，自動過濾已觀看過之影片卡片。
- **頻道頁面與影片播放頁快捷標籤**：
  - 頻道主頁訂閱按鈕旁注入「📁 加入分組 ▼」浮動選單。
  - 影片播放器下方作者資訊旁同步注入分組選單，支援影片觀看中即時歸類。
- **一鍵全頻道同步 (`/feed/channels`)**：
  - 於 YouTube 訂閱頻道清單頁面注入同步橫幅，一鍵掃描所有已訂閱之頻道、Handle 與高畫質頭像。
- **智慧備份與還原**：
  - 支援完整 JSON 匯出與拖曳匯入。
  - 匯入時提供「多餘訂閱頻道檢測」，可自動對比並批次取消訂閱已自備份中移除的頻道。

### 🔒 安全性與穩定性 (Security & Reliability)
- **零依賴純原生架構 (Zero-Dependency)**：
  - 全面採用原生 ES2022+，移除任何前端打包與編譯黑盒，安裝體積低於 500KB。
- **嚴格 CSP 合規 (Strict MV3 CSP)**：
  - 移除所有行內事件處理器（`onerror`, `onclick`），改採全域 Capture 事件與事件委派，Chrome 擴充狀態為 0 錯誤、0 警告。
- **無秘密外洩防護 (Zero Exposed Secrets)**：
  - 徹底移除硬編碼金鑰，全面改用 YouTube 第一方會話動態憑證提取。
- **混合上下文執行路由 (Hybrid Execution Routing)**：
  - 解決擴充後台跨域 Cookie 隔離問題，自動路由至 YouTube 前端執行訂閱操作。
- **深層 InnerTube 回應驗證**：
  - 杜絕 HTTP 200 假成功，深入驗證 `updateSubscribeButtonAction` 與過期彈窗狀態。

---

## 版本發布規則 (Versioning Guidelines)

- **MAJOR (主版本號)**：當有不相容的存儲結構變更或重大架構重構時遞增（如 `2.0.0`）。
- **MINOR (次版本號)**：當有向下相容的新功能或介面改進時遞增（如 `1.1.0`）。
- **PATCH (修訂號)**：當有向下相容的 Bug 修復或相容性修訂時遞增（如 `1.0.1`）。
