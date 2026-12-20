/**
 * YouTube Subscription Folders - Content Script
 * Injected into YouTube to provide:
 * 1. Left Sidebar Folder List with expandable channels
 * 2. Subscriptions Feed Top Filter Chip Bar with "Hide Watched" & Empty State
 * 3. Channel Page & Video Watch Page Quick "Add to Folder" Button
 * 4. Subscriptions List (/feed/channels) One-Click Sync
 */

(() => {
  let cachedFolders = [];
  let cachedChannels = {};
  let cachedChannelByToken = new Map();
  let cachedChannelByName = new Map();
  let cachedFolderIdsByToken = new Map();
  let cachedFolderOrderMap = new Map();
  let cachedFolderById = new Map();
  let dataRevision = 0;
  let cachedFeedFilterSets = {
    key: '',
    isFiltering: false,
    allowedIds: new Set(),
    allowedHandles: new Set(),
    allowedNames: new Set(),
    mutedIds: new Set(),
    mutedHandles: new Set(),
    mutedNames: new Set()
  };
  let cachedSettings = {
    hideWatched: false,
    hideShorts: false,
    onlyLive: false,
    activeFeedFolderId: 'all',
    selectedFeedFolderIds: [],
    mutedFeedFolderIds: [],
    feedDurationFilter: 'all',
    feedFilterExpanded: false
  };
  let activeFilterFolderId = 'all';
  let selectedFilterFolderIds = new Set();
  let mutedFilterFolderIds = new Set();
  let feedSearchQuery = '';
  let feedDurationFilter = 'all';
  let feedFilterExpanded = false;
  let feedSearchDebounceTimer = null;
  let feedChipsResizeObserver = null;
  let folderPickerSearchQuery = '';
  let feedFoldersPopoverEl = null;
  let feedFiltersPopoverEl = null;
  let feedPopoverListenersBound = false;
  let feedNavigateStartBound = false;
  let feedObserver = null;
  let observedFeedContentsEl = null;
  let isFilterRafScheduled = false;
  let isApplyingFilter = false;
  let pendingApplyFilterForce = false;
  let reapplyFilterAfterCurrent = false;
  let suppressSettingsOnlyEchoUntil = 0;

  // F-03: WeakMap card evaluation cache & incremental O(delta N) tracking
  const cardEvalCache = new WeakMap();
  const pendingFeedCards = new Set();
  const pendingShelfSections = new Set();
  let lastAppliedFilterStateKey = '';
  let lastAppliedFeedRoot = null;
  let cachedActiveFeedRoot = null;
  let cachedFeedContentsEl = null;
  let cachedFeedEmptyStateEl = null;
  let cachedFeedPumpStatusEl = null;
  let cachedScopedContinuation = null;
  let continuationCacheDirty = true;
  let lastContinuationSearchRoot = null;
  let hasCompletedInitialFullPass = false;
  let needsVisibleRecount = false;
  let currentVisibleCardCount = 0;
  let lastFeedBatchAddedAt = 0;

  // Global floating dropdown element attached to document.body
  let globalFloatingDropdown = null;
  let currentDropdownChannelInfo = null;
  let currentDropdownTriggerBtn = null;

  // Phase 3.1: Centralized DOM Selector Registry with fallback priority chains
  const YT_DOM_SELECTORS = {
    subscribeButtons: [
      'yt-subscribe-button-view-model button',
      'subscribe-button-view-model button',
      '#owner #subscribe-button button',
      'ytd-subscribe-button-renderer button',
      '#subscribe-button button'
    ],
    feedRoot: [
      'ytd-browse[page-subtype="subscriptions"]',
      'ytd-browse:not([hidden])'
    ],
    videoCards: [
      'ytd-rich-item-renderer',
      'ytd-grid-video-renderer',
      'ytd-video-renderer',
      'ytm-shorts-lockup-view-model',
      'ytm-shorts-lockup-view-model-v2'
    ],
    shelfSections: [
      'ytd-rich-section-renderer',
      'ytd-reel-shelf-renderer',
      'grid-shelf-view-model'
    ],
    authorLinks: [
      'ytd-channel-name a',
      '#channel-name a',
      'a#avatar-link',
      '#avatar-container a',
      'yt-content-metadata-view-model a[href*="/@"]',
      'yt-content-metadata-view-model a[href*="/channel/"]',
      'yt-content-metadata-view-model a[href*="/c/"]',
      'yt-content-metadata-view-model a[href*="/user/"]',
      'yt-decorated-avatar-view-model a',
      'yt-avatar-shape a',
      'yt-lockup-metadata-view-model a[href*="/@"]',
      'yt-lockup-metadata-view-model a[href*="/channel/"]',
      'yt-avatar-stack-view-model a[href*="/@"]',
      'yt-avatar-stack-view-model a[href*="/channel/"]'
    ],
    continuation: [
      'ytd-continuation-item-renderer'
    ],
    gridRow: [
      'ytd-rich-grid-row'
    ],
    sidebarGuide: [
      'ytd-guide-renderer #sections',
      '#guide-inner-content #sections',
      'tp-yt-app-drawer #sections',
      '#sections.ytd-guide-renderer'
    ]
  };

  // Pre-joined selector strings & pre-compiled RegExps for hot card-evaluation paths
  const JOINED_SELECTORS = {
    videoCards: YT_DOM_SELECTORS.videoCards.join(', '),
    shelfSections: YT_DOM_SELECTORS.shelfSections.join(', '),
    authorLinks: YT_DOM_SELECTORS.authorLinks.join(', '),
    continuation: YT_DOM_SELECTORS.continuation.join(', '),
    gridRow: YT_DOM_SELECTORS.gridRow.join(', ')
  };
  const DURATION_BADGE_SELECTOR =
    'ytd-thumbnail-overlay-time-status-renderer #text, badge-shape .yt-badge-shape__text, .ytd-thumbnail-overlay-time-status-renderer, yt-thumbnail-overlay-badge-view-model .yt-badge-shape__text';
  const DURATION_TIME_RE = /^\s*(\d+:)?\d{1,2}:\d{2}\s*$/;
  const CONTROL_US_RE = /\u001f/g;
  const CHANNEL_HANDLE_PATH_RE = /\/@([^\/\?]+)/;
  const CHANNEL_ID_PATH_RE = /\/channel\/([^\/\?]+)/;

  const DEFAULT_AVATAR = (typeof YT_DEFAULT_AVATAR !== 'undefined' ? YT_DEFAULT_AVATAR : "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PGNpcmNsZSBjeD0iMTIiIGN5PSIxMiIgcj0iMTIiIGZpbGw9IiMyODI4MjgiLz48Y2lyY2xlIGN4PSIxMiIgY3k9IjgiIHI9IjMuNiIgZmlsbD0iI2FhYWFhYSIvPjxwYXRoIGQ9Ik0xMiAxMy41Yy0zIDAtNi41IDEuNS02LjUgMy41djEuNWgxM3YtMS41YzAtMi0zLjUtMy41LTYuNS0zLjV6IiBmaWxsPSIjYWFhYWFhIi8+PC9zdmc+");

  // Only handle image fallback for our extension's elements with data-default-src to avoid hijacking YouTube thumbnails
  document.addEventListener('error', (e) => {
    if (e.target && e.target.tagName === 'IMG' && e.target.dataset && e.target.dataset.defaultSrc) {
      const defaultSrc = e.target.dataset.defaultSrc;
      if (e.target.src !== defaultSrc) {
        e.target.src = defaultSrc;
      }
    }
  }, true);

  function escapeHtml(str) {
    if (typeof YTFolderUtils !== 'undefined' && YTFolderUtils && typeof YTFolderUtils.escapeHtml === 'function') {
      return YTFolderUtils.escapeHtml(str);
    }
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function sanitizeUrl(url) {
    if (!url) return '#';
    const trimmed = String(url).trim();
    if (!trimmed || trimmed === '#') return '#';
    if (/^[/\\]{2}/.test(trimmed) || /^(?:javascript|data|vbscript|blob|file):/i.test(trimmed)) {
      return '#';
    }
    if (typeof YTFolderUtils !== 'undefined' && YTFolderUtils && typeof YTFolderUtils.sanitizeUrl === 'function') {
      return YTFolderUtils.sanitizeUrl(trimmed);
    }
    if (/^\/(?![/\\])[^\s\\<>'"`\x00-\x1F]*$/.test(trimmed)) {
      return escapeHtml(trimmed);
    }
    if (/^https?:\/\//i.test(trimmed)) {
      try {
        const parsed = new URL(trimmed);
        if (parsed.username || parsed.password) return '#';
        const host = parsed.hostname.toLowerCase();
        if (host === 'youtube.com' || host.endsWith('.youtube.com')) {
          return escapeHtml(trimmed);
        }
      } catch (e) {}
    }
    return '#';
  }

  function sanitizeAvatarUrl(url) {
    if (typeof YTFolderStorage !== 'undefined' && YTFolderStorage && typeof YTFolderStorage.sanitizeAvatarUrl === 'function') {
      return YTFolderStorage.sanitizeAvatarUrl(url);
    }
    if (typeof YTFolderUtils !== 'undefined' && YTFolderUtils && typeof YTFolderUtils.sanitizeAvatarUrl === 'function') {
      return YTFolderUtils.sanitizeAvatarUrl(url);
    }
    if (!url || typeof url !== 'string') return '';
    let trimmed = url.trim();
    if (!trimmed || trimmed.length > 2048 || /[\s<>"'`\\]/.test(trimmed)) return '';
    if (trimmed === DEFAULT_AVATAR) {
      return trimmed;
    }
    if (/^\/\/(?:yt3\.googleusercontent\.com|yt3\.ggpht\.com)\//i.test(trimmed)) {
      trimmed = 'https:' + trimmed;
    }
    if (/^https?:\/\//i.test(trimmed)) {
      try {
        const parsed = new URL(trimmed);
        if (parsed.username || parsed.password) return '';
        const host = parsed.hostname.toLowerCase();
        const allowedHosts = ['yt3.ggpht.com', 'yt3.googleusercontent.com', 'lh3.googleusercontent.com', 'ytimg.com', 'youtube.com', 'gstatic.com'];
        if (allowedHosts.some(h => host === h || host.endsWith('.' + h))) {
          parsed.protocol = 'https:';
          return parsed.toString();
        }
      } catch (e) {}
    }
    return '';
  }

  function getFolderDisplay(folder) {
    if (!folder) return { icon: '📁', name: '' };
    if (typeof YTFolderStorage !== 'undefined' && typeof YTFolderStorage.normalizeFolderIconAndName === 'function') {
      return YTFolderStorage.normalizeFolderIconAndName(folder.name, folder.icon);
    }
    if (typeof YTFolderUtils !== 'undefined' && typeof YTFolderUtils.normalizeFolderIconAndName === 'function') {
      return YTFolderUtils.normalizeFolderIconAndName(folder.name, folder.icon);
    }
    const icon = folder.icon || '📁';
    let name = String(folder.name || '').trim();
    if (icon && name.startsWith(icon)) {
      const stripped = name.slice(icon.length).trim();
      if (stripped) name = stripped;
    }
    return { icon, name };
  }

  let hasHarvestedSidebarThisSession = false;
  let sidebarHarvestAttempts = 0;

  async function harvestSidebarSubscriptions() {
    if (hasHarvestedSidebarThisSession || sidebarHarvestAttempts >= 3) return;
    sidebarHarvestAttempts++;
    const sidebarEl = document.getElementById('yt-org-sidebar-section');
    const guideRoot = (sidebarEl && sidebarEl.parentElement) ||
                      document.querySelector('#guide-inner-content #sections, ytd-guide-renderer #sections');
    if (!guideRoot || typeof guideRoot.querySelectorAll !== 'function') return;
    const entries = guideRoot.querySelectorAll('ytd-guide-section-renderer ytd-guide-entry-renderer');
    if (!entries || entries.length === 0) return;

    const discovered = [];
    entries.forEach(el => {
      const a = el.querySelector('a#endpoint');
      if (!a) return;
      const href = a.getAttribute('href') || '';
      if (!href.startsWith('/@') && !href.startsWith('/channel/')) return;

      const img = el.querySelector('yt-img-shadow img, img')?.src || '';
      // Only harvest real channel entries that have a YouTube channel avatar (skipping system items like "你的頻道" or "音樂")
      if (!img || (!img.includes('yt3.ggpht.com') && !img.includes('yt3.googleusercontent.com') && !img.includes('lh3.googleusercontent.com'))) return;

      let id = '';
      let handle = '';
      const hMatch = href.match(/\/@([^\/\?]+)/);
      if (hMatch) handle = `@${hMatch[1]}`;
      const idMatch = href.match(/\/channel\/([^\/\?]+)/);
      if (idMatch) id = idMatch[1];

      const title = el.querySelector('yt-formatted-string.title')?.textContent?.trim() || a.getAttribute('title') || '';
      const finalName = title || handle || id;
      if (!id && !handle) return;
      if (typeof isSystemActionTitle === 'function' && (isSystemActionTitle(finalName) || isSystemActionTitle(handle) || isSystemActionTitle(id))) {
        return;
      }

      discovered.push({
        id: id || handle,
        name: finalName,
        handle,
        avatarUrl: img,
        isSubscribed: true
      });
    });

    if (discovered.length > 0 && typeof YTFolderStorage !== 'undefined' && typeof YTFolderStorage.enrichChannelsMetadata === 'function') {
      hasHarvestedSidebarThisSession = true;
      try {
        const res = await YTFolderStorage.enrichChannelsMetadata(discovered, { onlyUncategorized: true });
        if (res && res.updatedCount > 0) {
          cachedChannels = await YTFolderStorage.getChannels();
          rebuildInMemoryIndices();
        }
      } catch (e) {}
    }
  }

  // ---------------------------------------------------------------------------
  // In-Memory O(1) Reverse Indices & Data Loading
  // ---------------------------------------------------------------------------
  function setChannelIndexToken(map, token, ch) {
    if (!token) return;
    const prev = map.get(token);
    if (!prev) {
      map.set(token, ch);
    } else if (
      !(prev.id && String(prev.id).startsWith('UC')) &&
      ch.id && String(ch.id).startsWith('UC')
    ) {
      map.set(token, ch);
    }
  }

  function rebuildInMemoryIndices() {
    const nextChannelByToken = new Map();
    const nextChannelByName = new Map();
    const nextFolderIdsByToken = new Map();
    const nextFolderOrderMap = new Map();
    const nextFolderById = new Map();

    for (const [k, ch] of Object.entries(cachedChannels || {})) {
      if (!ch || typeof ch !== 'object') continue;
      const kLower = String(k).toLowerCase().trim();
      if (kLower) {
        setChannelIndexToken(nextChannelByToken, kLower, ch);
        if (kLower.startsWith('@')) {
          setChannelIndexToken(nextChannelByToken, kLower.slice(1), ch);
        }
      }
      if (ch.id) {
        const idLower = String(ch.id).toLowerCase().trim();
        if (idLower) {
          setChannelIndexToken(nextChannelByToken, idLower, ch);
          if (idLower.startsWith('@')) {
            setChannelIndexToken(nextChannelByToken, idLower.slice(1), ch);
          }
        }
      }
      if (ch.handle) {
        const hLower = String(ch.handle).toLowerCase().trim();
        const hBare = hLower.replace(/^@/, '');
        if (hLower) setChannelIndexToken(nextChannelByToken, hLower, ch);
        if (hBare) {
          setChannelIndexToken(nextChannelByToken, hBare, ch);
          setChannelIndexToken(nextChannelByToken, '@' + hBare, ch);
        }
      }
      if (ch.name) {
        const nameLower = String(ch.name).trim().toLowerCase();
        if (nameLower && !nextChannelByName.has(nameLower)) {
          nextChannelByName.set(nameLower, ch);
        }
      }
    }

    if (Array.isArray(cachedFolders)) {
      cachedFolders.forEach((folder, folderIdx) => {
        if (!folder || !folder.id) return;
        nextFolderById.set(folder.id, folder);
        nextFolderOrderMap.set(folder.id, folderIdx);
        if (!Array.isArray(folder.channels)) return;

        const folderTokens = new Set();
        for (const rawId of folder.channels) {
          if (rawId === null || rawId === undefined) continue;
          const rawLower = String(rawId).toLowerCase().trim();
          if (!rawLower) continue;
          const rawBare = rawLower.replace(/^@/, '');
          folderTokens.add(rawLower);
          if (rawBare) {
            folderTokens.add(rawBare);
          }

          const ch = (cachedChannels && cachedChannels[rawId]) ||
                     nextChannelByToken.get(rawLower) ||
                     (rawBare ? nextChannelByToken.get(rawBare) : null);
          if (ch) {
            if (ch.id) {
              const chIdLower = String(ch.id).toLowerCase().trim();
              const chIdBare = chIdLower.replace(/^@/, '');
              if (chIdLower) folderTokens.add(chIdLower);
              if (chIdBare) folderTokens.add(chIdBare);
            }
            if (ch.handle) {
              const chHLower = String(ch.handle).toLowerCase().trim();
              const chHBare = chHLower.replace(/^@/, '');
              if (chHLower) folderTokens.add(chHLower);
              if (chHBare) {
                folderTokens.add(chHBare);
                folderTokens.add('@' + chHBare);
              }
            }
          }
        }

        for (const token of folderTokens) {
          let list = nextFolderIdsByToken.get(token);
          if (!list) {
            list = [];
            nextFolderIdsByToken.set(token, list);
          }
          if (list[list.length - 1] !== folder.id && !list.includes(folder.id)) {
            list.push(folder.id);
          }
        }
      });
    }

    cachedChannelByToken = nextChannelByToken;
    cachedChannelByName = nextChannelByName;
    cachedFolderIdsByToken = nextFolderIdsByToken;
    cachedFolderOrderMap = nextFolderOrderMap;
    cachedFolderById = nextFolderById;
    dataRevision++;
  }

  async function loadData() {
    if (typeof YTFolderStorage.getAllData === 'function') {
      const allData = await YTFolderStorage.getAllData();
      cachedFolders = Array.isArray(allData.folders) ? allData.folders : [];
      cachedChannels = allData.channels || {};
      cachedSettings = allData.settings || {};
    } else {
      await YTFolderStorage.init();
      cachedFolders = await YTFolderStorage.getFolders();
      cachedChannels = await YTFolderStorage.getChannels();
      cachedSettings = await YTFolderStorage.getSettings();
    }
    rebuildInMemoryIndices();
    activeFilterFolderId = cachedSettings.activeFeedFolderId || 'all';
    selectedFilterFolderIds = new Set(
      Array.isArray(cachedSettings.selectedFeedFolderIds)
        ? cachedSettings.selectedFeedFolderIds.filter(id => id === 'uncategorized' || cachedFolderOrderMap.has(id))
        : []
    );
    mutedFilterFolderIds = new Set(
      Array.isArray(cachedSettings.mutedFeedFolderIds)
        ? cachedSettings.mutedFeedFolderIds.filter(id => cachedFolderOrderMap.has(id))
        : []
    );
    feedDurationFilter = ['all', 'short', 'medium', 'long'].includes(cachedSettings.feedDurationFilter)
      ? cachedSettings.feedDurationFilter
      : 'all';
    feedFilterExpanded = Boolean(cachedSettings.feedFilterExpanded);
    if (activeFilterFolderId === 'multi' && selectedFilterFolderIds.size === 0) {
      activeFilterFolderId = 'all';
    }
  }

  function updateLocalSettingsWithEchoSuppression(partialSettings) {
    suppressSettingsOnlyEchoUntil = Date.now() + 500;
    try {
      const p = YTFolderStorage.updateSettings(partialSettings);
      if (p && typeof p.catch === 'function') {
        p.catch((err) => console.warn('[YT-Folders] Failed to update settings:', err));
      }
      return p;
    } catch (err) {
      return Promise.resolve();
    }
  }

  function safeSendRuntimeMessage(payload) {
    try {
      const p = chrome.runtime.sendMessage(payload);
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch (e) {}
  }

  function persistFeedFilterFolderState() {
    cachedSettings.selectedFeedFolderIds = Array.from(selectedFilterFolderIds);
    cachedSettings.mutedFeedFolderIds = Array.from(mutedFilterFolderIds);
    cachedSettings.activeFeedFolderId = activeFilterFolderId;
    return updateLocalSettingsWithEchoSuppression({
      activeFeedFolderId: activeFilterFolderId,
      selectedFeedFolderIds: cachedSettings.selectedFeedFolderIds,
      mutedFeedFolderIds: cachedSettings.mutedFeedFolderIds
    });
  }

  let toastTimer = null;
  function showToast(msg, options = null) {
    let toast = document.getElementById('yt-org-global-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'yt-org-global-toast';
      toast.className = 'yt-org-toast';
      toast.setAttribute('role', 'status');
      toast.setAttribute('aria-live', 'polite');
      if (typeof toast.setAttribute === 'function') {
        toast.setAttribute('popover', 'manual');
      }
      document.body.appendChild(toast);
    }

    toast.textContent = '';
    const msgSpan = document.createElement('span');
    msgSpan.className = 'yt-org-toast-msg';
    msgSpan.textContent = String(msg || '');
    toast.appendChild(msgSpan);

    const hasUndo = Boolean(options && typeof options.undoAction === 'function');
    if (hasUndo) {
      const undoBtn = document.createElement('button');
      undoBtn.type = 'button';
      undoBtn.className = 'yt-org-toast-undo-btn';
      undoBtn.textContent = options.undoLabel || '復原';
      undoBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (toastTimer) {
          clearTimeout(toastTimer);
          toastTimer = null;
        }
        toast.classList.remove('show');
        if (typeof toast.hidePopover === 'function') {
          try { toast.hidePopover(); } catch (err) {}
        }
        try {
          await options.undoAction();
        } catch (err) {}
      });
      toast.appendChild(undoBtn);
    }

    toast.classList.add('show');
    if (typeof toast.showPopover === 'function') {
      try {
        if (!toast.matches?.(':popover-open')) toast.showPopover();
      } catch (e) {}
    }
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.classList.remove('show');
      if (typeof toast.hidePopover === 'function') {
        try { toast.hidePopover(); } catch (e) {}
      }
    }, hasUndo ? 5000 : 2500);
  }

  // ---------------------------------------------------------------------------
  // 1. Sidebar Injection
  // ---------------------------------------------------------------------------
  function injectSidebarSection() {
    if (cachedSettings && cachedSettings.showInSidebar === false) {
      const existing = document.getElementById('yt-org-sidebar-section');
      if (existing) existing.remove();
      return;
    }

    const guideSections = document.querySelector('#guide-inner-content #sections') ||
                          document.querySelector('ytd-guide-renderer #sections');
    if (!guideSections) return;

    let existingSection = document.getElementById('yt-org-sidebar-section');
    if (!existingSection) {
      existingSection = document.createElement('div');
      existingSection.id = 'yt-org-sidebar-section';

      const allSections = guideSections.querySelectorAll('ytd-guide-section-renderer');
      if (allSections.length > 1) {
        guideSections.insertBefore(existingSection, allSections[1]);
      } else {
        guideSections.appendChild(existingSection);
      }
    }

    renderSidebarContent(existingSection);
    harvestSidebarSubscriptions();
  }

  let suppressNextStorageSidebarRebuild = false;
  let sidebarSearchDebounceTimer = null;
  let folderRowClickTimer = null;
  let lastSidebarRenderSig = '';
  let sidebarSectionCollapsed = false;
  let sidebarSearchComposing = false;
  let feedSearchComposing = false;
  let pickerSearchComposing = false;
  let foldersPopoverOpenOnPointerDown = false;
  let filtersPopoverOpenOnPointerDown = false;
  const stickyFixedAncestors = new WeakSet();
  let popoverRepositionRaf = false;
  let railScrollStateRaf = false;

  function buildSidebarSublistHtml(folder) {
    if (!folder) return '';
    const parts = [];
    if (folder.channels && folder.channels.length > 0) {
      const defaultAvatar = DEFAULT_AVATAR;
      const safeDefaultAvatar = escapeHtml(defaultAvatar);
      for (let i = 0; i < folder.channels.length; i++) {
        const chId = folder.channels[i];
        const ch = cachedChannels[chId] ||
                   cachedChannelByToken.get(String(chId).toLowerCase()) ||
                   { id: chId, name: chId, handle: '', avatarUrl: '' };
        const link = ch.handle ? `/${ch.handle}` : (ch.id ? `/channel/${ch.id}` : '#');
        const safeAvatar = sanitizeAvatarUrl(ch.avatarUrl) || defaultAvatar;
        const safeChTitle = escapeHtml(ch.name || ch.handle || '頻道');
        const safeChTooltip = escapeHtml(ch.name || ch.handle || '');
        parts.push(
          '<li>',
            `<a href="${sanitizeUrl(link)}" class="yt-org-channel-item" title="${safeChTooltip}">`,
              `<img class="yt-org-channel-avatar" src="${escapeHtml(safeAvatar)}" data-default-src="${safeDefaultAvatar}" loading="lazy" decoding="async" alt="" />`,
              `<span class="yt-org-channel-title">${safeChTitle}</span>`,
            '</a>',
          '</li>'
        );
      }
    } else {
      parts.push(
        '<li class="yt-org-empty-folder-hint" title="點擊開啟管理後台指派頻道或匯入備份" style="padding: 6px 12px 6px 36px; font-size: 12px; opacity: 0.65; cursor: pointer;">(尚無頻道 · 點此管理)</li>'
      );
    }
    return parts.join('');
  }

  function hydrateSidebarSublist(sublist, folder) {
    if (!sublist || !folder) return;
    if (sublist.dataset.hydrated !== '1') {
      sublist.innerHTML = buildSidebarSublistHtml(folder);
      sublist.dataset.hydrated = '1';
    }
  }

  function renderSidebarContent(container, force = false) {
    const isSubFeed = window.location.pathname.startsWith('/feed/subscriptions');
    const totalCategorizedChannels = cachedFolders.reduce((sum, f) => sum + (f.channels ? f.channels.length : 0), 0);
    const showOnboardingCard = totalCategorizedChannels === 0 && (!cachedSettings || !cachedSettings.dismissedOnboarding);
    const sidebarSig = `${dataRevision}|${isSubFeed ? 1 : 0}|${showOnboardingCard ? 1 : 0}|${sidebarSectionCollapsed ? 1 : 0}|${cachedFolders.map(f => `${f.id}:${f.channels ? f.channels.length : 0}:${cachedSettings.expandedFolders?.[f.id] ? 1 : 0}`).join(',')}`;
    if (!force && container.dataset.sidebarSig === sidebarSig && container.querySelector('.yt-org-folder-list')) {
      updateSidebarActiveClassesInPlace();
      return;
    }
    container.dataset.sidebarSig = sidebarSig;

    if (sidebarSearchDebounceTimer) {
      clearTimeout(sidebarSearchDebounceTimer);
      sidebarSearchDebounceTimer = null;
    }
    if (folderRowClickTimer) {
      clearTimeout(folderRowClickTimer);
      folderRowClickTimer = null;
    }

    const existingSearchInput = container.querySelector('#yt-org-sidebar-search-input');
    const prevSearchQuery = existingSearchInput ? existingSearchInput.value : '';
    const existingList = container.querySelector('.yt-org-folder-list');
    const prevListScrollTop = existingList ? existingList.scrollTop : 0;
    const prevContainerScrollTop = container.scrollTop || 0;

    const parts = [
      `<div class="yt-org-sidebar-header ${sidebarSectionCollapsed ? 'is-collapsed' : ''}" id="yt-org-sidebar-header" title="點擊展開/收合分組" role="button" tabindex="0" aria-expanded="${!sidebarSectionCollapsed}">`,
        '<div class="yt-org-header-title">',
          '<span>📁 分組訂閱</span>',
          `<span class="yt-org-folder-badge">${cachedFolders.length} 組</span>`,
        '</div>',
        '<div class="yt-org-header-actions">',
          '<button type="button" class="yt-org-btn-icon" id="yt-org-btn-new-folder" title="新增分組" aria-label="新增分組">➕</button>',
          '<button type="button" class="yt-org-btn-icon" id="yt-org-btn-open-options" title="開啟管理設定" aria-label="開啟管理設定">⚙️</button>',
        '</div>',
      '</div>',
      `<div class="yt-org-sidebar-body" id="yt-org-sidebar-body" style="${sidebarSectionCollapsed ? 'display: none;' : ''}">`,
      '<div class="yt-org-sidebar-new-folder-box" id="yt-org-sidebar-new-folder-box" style="display: none; padding: 6px 12px; gap: 6px; align-items: center;">',
        '<input type="text" class="yt-org-sidebar-search-input" id="yt-org-sidebar-new-folder-input" placeholder="新分組名稱 (例如: 🎮 遊戲)..." maxlength="50" style="flex: 1;" />',
        '<button type="button" class="yt-org-btn-icon" id="yt-org-sidebar-new-folder-submit" title="建立" aria-label="建立分組">✔️</button>',
      '</div>',
      '<div class="yt-org-sidebar-search-container">',
        `<input type="search" class="yt-org-sidebar-search-input" id="yt-org-sidebar-search-input" placeholder="🔍 搜尋分組或頻道..." aria-label="搜尋分組或頻道" value="${escapeHtml(prevSearchQuery)}" />`,
      '</div>'
    ];

    if (showOnboardingCard) {
      parts.push(
        '<div class="yt-org-onboarding-card" id="yt-org-onboarding-card">',
          '<div class="yt-org-onboarding-header">',
            '<span>🚀 新手快速開始</span>',
            '<button type="button" class="yt-org-onboarding-dismiss" id="yt-org-onboarding-dismiss" title="關閉提示" aria-label="關閉提示">✕</button>',
          '</div>',
          '<div class="yt-org-onboarding-desc">',
            '目前分組尚無頻道。可前往管理後台一鍵同步訂閱或匯入備份，或在頻道／影片頁點擊「➕ 分類」。',
          '</div>',
          '<button type="button" class="yt-org-onboarding-cta" id="yt-org-onboarding-open-options">🔄 同步並整理訂閱頻道</button>',
        '</div>'
      );
    }

    parts.push('<ul class="yt-org-folder-list">');

    for (let i = 0; i < cachedFolders.length; i++) {
      const folder = cachedFolders[i];
      const channelCount = folder.channels ? folder.channels.length : 0;
      const isFilterActive = isSubFeed && (
        selectedFilterFolderIds.has(folder.id) ||
        (selectedFilterFolderIds.size === 0 && activeFilterFolderId === folder.id)
      );
      const isExpanded = Boolean(cachedSettings.expandedFolders && cachedSettings.expandedFolders[folder.id]);
      const display = getFolderDisplay(folder);
      const safeDesc = escapeHtml(folder.description || display.name);
      const safeFolderName = escapeHtml(display.name);
      const safeFolderId = escapeHtml(folder.id);

      parts.push(
        `<li class="yt-org-folder-item" data-folder-id="${safeFolderId}">`,
          `<div class="yt-org-folder-row ${isFilterActive ? 'yt-org-active' : ''}" role="button" tabindex="0" aria-expanded="${isExpanded}" title="${safeDesc}（點擊過濾訂閱動態，點箭頭展開頻道）">`,
            `<span class="yt-org-folder-icon">${escapeHtml(display.icon)}</span>`,
            `<span class="yt-org-folder-name">${safeFolderName}</span>`,
            `<span class="yt-org-folder-badge">${channelCount}</span>`,
            `<span class="yt-org-folder-chevron ${isExpanded ? 'expanded' : ''}" aria-label="${isExpanded ? '收合' : '展開'}">▶</span>`,
          '</div>'
      );

      if (isExpanded) {
        parts.push(
          `<ul class="yt-org-channels-sublist expanded" id="yt-org-sublist-${safeFolderId}" data-folder-id="${safeFolderId}" data-hydrated="1">`,
            buildSidebarSublistHtml(folder),
          '</ul>'
        );
      } else {
        parts.push(
          `<ul class="yt-org-channels-sublist" id="yt-org-sublist-${safeFolderId}" data-folder-id="${safeFolderId}" data-hydrated="0"></ul>`
        );
      }

      parts.push('</li>');
    }

    parts.push('</ul></div>');
    container.innerHTML = parts.join('');

    const sidebarHeaderEl = container.querySelector('#yt-org-sidebar-header');
    const sidebarBodyEl = container.querySelector('#yt-org-sidebar-body');
    if (sidebarHeaderEl && sidebarBodyEl) {
      const toggleSidebarCollapsed = () => {
        sidebarSectionCollapsed = !sidebarSectionCollapsed;
        sidebarHeaderEl.classList.toggle('is-collapsed', sidebarSectionCollapsed);
        sidebarHeaderEl.setAttribute('aria-expanded', String(!sidebarSectionCollapsed));
        sidebarBodyEl.style.display = sidebarSectionCollapsed ? 'none' : '';
      };
      sidebarHeaderEl.addEventListener('click', (e) => {
        if (e.target.closest('.yt-org-header-actions')) return;
        toggleSidebarCollapsed();
      });
      sidebarHeaderEl.addEventListener('keydown', (e) => {
        if (e.target.closest('.yt-org-header-actions')) return;
        if (e.key === 'Enter' || e.key === ' ') {
          if (e.isComposing || e.keyCode === 229) return;
          e.preventDefault();
          toggleSidebarCollapsed();
        }
      });
    }

    const newList = container.querySelector('.yt-org-folder-list');
    if (newList && prevListScrollTop > 0) {
      newList.scrollTop = prevListScrollTop;
    }
    if (prevContainerScrollTop > 0) {
      container.scrollTop = prevContainerScrollTop;
    }

    const onboardingOpenBtn = container.querySelector('#yt-org-onboarding-open-options');
    if (onboardingOpenBtn) {
      onboardingOpenBtn.onclick = (e) => {
        e.stopPropagation();
        safeSendRuntimeMessage({ action: 'OPEN_OPTIONS' });
      };
    }

    const onboardingDismissBtn = container.querySelector('#yt-org-onboarding-dismiss');
    if (onboardingDismissBtn) {
      onboardingDismissBtn.onclick = async (e) => {
        e.stopPropagation();
        const card = container.querySelector('#yt-org-onboarding-card');
        if (card) card.style.display = 'none';
        cachedSettings.dismissedOnboarding = true;
        await updateLocalSettingsWithEchoSuppression({ dismissedOnboarding: true });
      };
    }

    function applySidebarSearch(rawQuery) {
      const query = (rawQuery || '').trim().toLowerCase();
      const folderItems = container.querySelectorAll('.yt-org-folder-item');
      folderItems.forEach(item => {
        const folderId = item.dataset.folderId;
        const folder = cachedFolderById.get(folderId);
        if (!folder) return;

        const folderNameMatch = (folder.name || '').toLowerCase().includes(query) ||
                                (folder.icon || '').toLowerCase().includes(query) ||
                                (folder.description || '').toLowerCase().includes(query);

        const sublist = item.querySelector('.yt-org-channels-sublist');
        const chevron = item.querySelector('.yt-org-folder-chevron');

        let hasMatchingChannel = false;
        if (query && Array.isArray(folder.channels) && folder.channels.length > 0) {
          for (let i = 0; i < folder.channels.length; i++) {
            const chId = folder.channels[i];
            const ch = cachedChannels[chId] ||
                       cachedChannelByToken.get(String(chId).toLowerCase()) ||
                       { id: chId, name: chId, handle: '', avatarUrl: '' };
            const chTitleLower = (ch.name || ch.handle || '頻道').toLowerCase();
            if (chTitleLower.includes(query)) {
              hasMatchingChannel = true;
              break;
            }
          }
        }

        if (hasMatchingChannel && sublist && sublist.dataset.hydrated !== '1') {
          hydrateSidebarSublist(sublist, folder);
        }

        const channelLis = (sublist && sublist.dataset.hydrated === '1')
          ? sublist.querySelectorAll('li')
          : [];

        if (!query) {
          item.style.display = '';
          channelLis.forEach(li => { li.style.display = ''; });
          const wasExpanded = Boolean(cachedSettings.expandedFolders && cachedSettings.expandedFolders[folder.id]);
          if (sublist && !sublist.classList.contains('user-expanded') && !wasExpanded) {
            sublist.classList.remove('expanded');
            chevron?.classList.remove('expanded');
          }
        } else {
          if (channelLis.length > 0) {
            channelLis.forEach(li => {
              if (folderNameMatch && !hasMatchingChannel) {
                li.style.display = '';
              } else {
                const chTitle = li.querySelector('.yt-org-channel-title')?.textContent?.toLowerCase() || '';
                li.style.display = chTitle.includes(query) ? '' : 'none';
              }
            });
          }
          if (folderNameMatch || hasMatchingChannel) {
            item.style.display = '';
            if (hasMatchingChannel && sublist) {
              sublist.classList.add('expanded');
              chevron?.classList.add('expanded');
            }
          } else {
            item.style.display = 'none';
          }
        }
      });
    }

    const searchInput = container.querySelector('#yt-org-sidebar-search-input');
    if (searchInput) {
      searchInput.onkeydown = (e) => e.stopPropagation();
      searchInput.onkeyup = (e) => e.stopPropagation();
      searchInput.onkeypress = (e) => e.stopPropagation();
      searchInput.addEventListener('compositionstart', () => { sidebarSearchComposing = true; });
      searchInput.addEventListener('compositionend', () => {
        sidebarSearchComposing = false;
        applySidebarSearch(searchInput.value);
      });
      searchInput.oninput = (e) => {
        if (sidebarSearchComposing) return;
        const val = e.target.value;
        if (sidebarSearchDebounceTimer) clearTimeout(sidebarSearchDebounceTimer);
        sidebarSearchDebounceTimer = setTimeout(() => {
          sidebarSearchDebounceTimer = null;
          applySidebarSearch(val);
        }, 100);
      };

      if (prevSearchQuery) {
        applySidebarSearch(prevSearchQuery);
      }
    }

    const newFolderBtn = container.querySelector('#yt-org-btn-new-folder');
    const newFolderBox = container.querySelector('#yt-org-sidebar-new-folder-box');
    const newFolderInput = container.querySelector('#yt-org-sidebar-new-folder-input');
    const newFolderSubmit = container.querySelector('#yt-org-sidebar-new-folder-submit');

    async function submitInlineNewFolder() {
      const name = (newFolderInput?.value || '').trim();
      if (!name) return;
      try {
        await YTFolderStorage.addFolder({ name });
        if (newFolderInput) newFolderInput.value = '';
        if (newFolderBox) newFolderBox.style.display = 'none';
        showToast(`已建立分組「${name}」`);
      } catch (err) {
        showToast(err.message || '建立分組失敗');
      }
    }

    if (newFolderBtn && newFolderBox && newFolderInput) {
      newFolderBtn.onclick = (e) => {
        e.stopPropagation();
        const isHidden = newFolderBox.style.display === 'none';
        newFolderBox.style.display = isHidden ? 'flex' : 'none';
        if (isHidden) {
          newFolderInput.focus();
        }
      };
      newFolderInput.onkeydown = (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          if (e.isComposing || e.keyCode === 229) return;
          e.preventDefault();
          submitInlineNewFolder();
        } else if (e.key === 'Escape') {
          if (e.isComposing || e.keyCode === 229) return;
          newFolderBox.style.display = 'none';
        }
      };
      newFolderInput.onkeyup = (e) => e.stopPropagation();
      newFolderInput.onkeypress = (e) => e.stopPropagation();
      if (newFolderSubmit) {
        newFolderSubmit.onclick = (e) => {
          e.stopPropagation();
          submitInlineNewFolder();
        };
      }
    }

    const optionsBtn = container.querySelector('#yt-org-btn-open-options');
    if (optionsBtn) {
      optionsBtn.onclick = (e) => {
        e.stopPropagation();
        safeSendRuntimeMessage({ action: 'OPEN_OPTIONS' });
      };
    }

    async function toggleExpandState(folderItem, row, folderId) {
      const sublist = folderItem?.querySelector('.yt-org-channels-sublist');
      const chevron = row?.querySelector('.yt-org-folder-chevron');
      if (sublist && chevron) {
        const willExpand = !sublist.classList.contains('expanded');
        if (willExpand) {
          hydrateSidebarSublist(sublist, cachedFolderById.get(folderId));
        }
        const isExp = sublist.classList.toggle('expanded');
        chevron.classList.toggle('expanded', isExp);
        sublist.classList.toggle('user-expanded', isExp);
        if (row && typeof row.setAttribute === 'function') {
          row.setAttribute('aria-expanded', String(isExp));
        }
        if (!cachedSettings.expandedFolders) cachedSettings.expandedFolders = {};
        cachedSettings.expandedFolders[folderId] = isExp;
        await updateLocalSettingsWithEchoSuppression({ expandedFolders: cachedSettings.expandedFolders });
      }
    }

    async function navigateAndFilterFolder(row, folderId) {
      selectedFilterFolderIds.clear();
      selectedFilterFolderIds.add(folderId);
      mutedFilterFolderIds.delete(folderId);
      activeFilterFolderId = folderId;
      await persistFeedFilterFolderState();
      if (!window.location.pathname.startsWith('/feed/subscriptions')) {
        const nativeSubLink = document.querySelector('ytd-guide-entry-renderer a#endpoint[href="/feed/subscriptions"], ytd-mini-guide-entry-renderer a#endpoint[href="/feed/subscriptions"]');
        if (nativeSubLink && typeof nativeSubLink.click === 'function') {
          nativeSubLink.click();
        } else {
          window.location.href = '/feed/subscriptions';
        }
      } else {
        container.querySelectorAll('.yt-org-folder-row').forEach(r => r.classList.remove('yt-org-active'));
        row.classList.add('yt-org-active');
        updateFeedFilterChipsUI();
        applyFeedFilters();
      }
    }

    if (newList) {
      newList.addEventListener('click', (e) => {
        const hintEl = e.target.closest('.yt-org-empty-folder-hint');
        if (hintEl && newList.contains(hintEl)) {
          e.stopPropagation();
          safeSendRuntimeMessage({ action: 'OPEN_OPTIONS' });
          return;
        }

        const row = e.target.closest('.yt-org-folder-row');
        if (!row || !newList.contains(row)) return;
        const folderItem = row.closest('.yt-org-folder-item');
        const folderId = folderItem?.dataset.folderId;
        if (!folderId) return;

        if (e.target.closest('.yt-org-folder-chevron')) {
          e.stopPropagation();
          toggleExpandState(folderItem, row, folderId);
          return;
        }

        navigateAndFilterFolder(row, folderId);
      });

      newList.addEventListener('keydown', (e) => {
        const row = e.target.closest('.yt-org-folder-row');
        if (!row || !newList.contains(row)) return;
        const folderItem = row.closest('.yt-org-folder-item');
        const folderId = folderItem?.dataset.folderId;
        if (!folderId) return;
        if (e.key === 'Enter' || e.key === ' ') {
          if (e.isComposing || e.keyCode === 229) return;
          e.preventDefault();
          navigateAndFilterFolder(row, folderId);
        }
      });

      newList.addEventListener('dblclick', (e) => {
        const row = e.target.closest('.yt-org-folder-row');
        if (!row || !newList.contains(row)) return;
        const folderItem = row.closest('.yt-org-folder-item');
        const folderId = folderItem?.dataset.folderId;
        if (!folderId) return;

        e.preventDefault();
        e.stopPropagation();
        toggleExpandState(folderItem, row, folderId);
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 2. Subscriptions Feed Filtering (/feed/subscriptions)
  // ---------------------------------------------------------------------------
  const INITIAL_FILL_TARGET_VISIBLE = 8;
  const INITIAL_FILL_MAX_BATCHES = 10;
  const SCROLL_WAVE_ADD_VISIBLE = 6;
  const SCROLL_WAVE_MAX_BATCHES = 8;
  const PUMP_INFLIGHT_WAIT_MS = 1500;
  const PUMP_STALL_TIMEOUT_MS = 2500;
  const PUMP_MAX_CONSECUTIVE_STALLS = 2;

  let isPumping = false;
  let pumpMode = 'idle'; // 'idle' | 'initial' | 'wave'
  let pumpStatusState = 'idle'; // 'idle' | 'scanning' | 'paused' | 'stalled' | 'exhausted' | 'target_reached'
  let pumpBatchesSent = 0;
  let pumpTargetVisible = INITIAL_FILL_TARGET_VISIBLE;
  let pumpMaxBatches = INITIAL_FILL_MAX_BATCHES;
  let pumpInitialCapped = false;
  let pumpInFlight = false;
  let pumpInFlightStartedAt = 0;
  let pumpConsecutiveStalls = 0;
  let pumpSpinnerWaitCount = 0;
  let pumpUserPaused = false;
  let pumpExhausted = false;
  let lastPumpKey = '';
  let lastPumpedFolderId = null;
  let pumpTimer = null;
  let continuationObserver = null;
  let observedContinuationEl = null;
  let scrollFallbackBound = false;
  let scrollFallbackRafPending = false;
  let lastScrollY = 0;
  let isScrollingUp = false;

  function hasHiddenAncestor(el) {
    if (!el) return true;
    if (typeof el.closest === 'function' && el.closest('[hidden], ytd-browse[hidden]')) {
      return true;
    }
    let cur = el;
    while (cur) {
      if (cur.hidden === true || (typeof cur.hasAttribute === 'function' && cur.hasAttribute('hidden'))) {
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  }

  function findClosestMatchingAncestor(el, selector) {
    if (!el || !selector) return null;
    if (typeof el.closest === 'function') {
      return el.closest(selector);
    }
    let cur = el;
    while (cur) {
      if (typeof cur.matches === 'function' && cur.matches(selector)) {
        return cur;
      }
      cur = cur.parentElement || cur.parentNode;
    }
    return null;
  }

  function getActiveSubscriptionsFeedRoot() {
    if (
      cachedActiveFeedRoot &&
      cachedActiveFeedRoot.isConnected !== false &&
      (!document.contains || document.contains(cachedActiveFeedRoot)) &&
      !hasHiddenAncestor(cachedActiveFeedRoot)
    ) {
      return cachedActiveFeedRoot;
    }
    const candidates = [
      'ytd-browse[page-subtype="subscriptions"]:not([hidden]) ytd-rich-grid-renderer',
      'ytd-browse[page-subtype="subscriptions"]:not([hidden]) ytd-two-column-browse-results-renderer #primary',
      'ytd-browse[page-subtype="subscriptions"]:not([hidden]) ytd-section-list-renderer',
      'ytd-browse[page-subtype="subscriptions"]:not([hidden])',
      'ytd-browse:not([hidden]) ytd-rich-grid-renderer',
      'ytd-rich-grid-renderer'
    ];
    for (let i = 0; i < candidates.length; i++) {
      const list = document.querySelectorAll(candidates[i]);
      for (let j = 0; j < list.length; j++) {
        if (!hasHiddenAncestor(list[j])) {
          cachedActiveFeedRoot = list[j];
          return cachedActiveFeedRoot;
        }
      }
    }
    cachedActiveFeedRoot = null;
    return null;
  }

  function findScopedContinuation(feedRoot) {
    if (
      cachedScopedContinuation &&
      cachedScopedContinuation.isConnected !== false &&
      !hasHiddenAncestor(cachedScopedContinuation)
    ) {
      if (!feedRoot || feedRoot === document || !feedRoot.contains || feedRoot.contains(cachedScopedContinuation)) {
        return cachedScopedContinuation;
      }
    }

    const effectiveRoot = feedRoot || document;
    // O(1) fast checks at typical YouTube continuation positions
    const contentsEl = cachedFeedContentsEl || (effectiveRoot.querySelector ? effectiveRoot.querySelector('#contents') : null);
    if (contentsEl && contentsEl.lastElementChild && contentsEl.lastElementChild.tagName === 'YTD-CONTINUATION-ITEM-RENDERER') {
      if (!hasHiddenAncestor(contentsEl.lastElementChild)) {
        cachedScopedContinuation = contentsEl.lastElementChild;
        continuationCacheDirty = false;
        lastContinuationSearchRoot = effectiveRoot;
        return cachedScopedContinuation;
      }
    }
    if (effectiveRoot.lastElementChild && effectiveRoot.lastElementChild.tagName === 'YTD-CONTINUATION-ITEM-RENDERER') {
      if (!hasHiddenAncestor(effectiveRoot.lastElementChild)) {
        cachedScopedContinuation = effectiveRoot.lastElementChild;
        continuationCacheDirty = false;
        lastContinuationSearchRoot = effectiveRoot;
        return cachedScopedContinuation;
      }
    }

    if (!continuationCacheDirty && lastContinuationSearchRoot === effectiveRoot) {
      return cachedScopedContinuation && cachedScopedContinuation.isConnected !== false && !hasHiddenAncestor(cachedScopedContinuation)
        ? cachedScopedContinuation
        : null;
    }

    const selector = YT_DOM_SELECTORS.continuation.join(', ');
    const searchRoots = [];
    if (feedRoot && feedRoot !== document) {
      searchRoots.push(feedRoot);
      const subBrowse = findClosestMatchingAncestor(feedRoot, 'ytd-browse[page-subtype="subscriptions"]');
      if (subBrowse && !hasHiddenAncestor(subBrowse) && !searchRoots.includes(subBrowse)) {
        searchRoots.push(subBrowse);
      }
    } else {
      const activeSubBrowse = document.querySelector('ytd-browse[page-subtype="subscriptions"]:not([hidden])');
      if (activeSubBrowse && !hasHiddenAncestor(activeSubBrowse)) {
        searchRoots.push(activeSubBrowse);
      } else {
        searchRoots.push(document);
      }
    }

    continuationCacheDirty = false;
    lastContinuationSearchRoot = effectiveRoot;
    for (let i = 0; i < searchRoots.length; i++) {
      const root = searchRoots[i];
      if (!root || typeof root.querySelectorAll !== 'function') continue;
      const candidates = root.querySelectorAll(selector);
      for (let j = 0; j < candidates.length; j++) {
        if (!hasHiddenAncestor(candidates[j])) {
          cachedScopedContinuation = candidates[j];
          return cachedScopedContinuation;
        }
      }
    }
    cachedScopedContinuation = null;
    return null;
  }

  function isAnyFeedFilterActive() {
    const hasFolderOrMute =
      selectedFilterFolderIds.size > 0 ||
      (activeFilterFolderId !== 'all' && activeFilterFolderId !== 'multi') ||
      mutedFilterFolderIds.size > 0;
    return Boolean(
      hasFolderOrMute ||
      cachedSettings.hideWatched ||
      cachedSettings.hideShorts ||
      cachedSettings.onlyLive ||
      feedDurationFilter !== 'all' ||
      feedSearchQuery.length > 0
    );
  }

  function isFeedPopoverOpen(popEl) {
    if (!popEl) return false;
    if (popEl.classList.contains('yt-org-popover-open')) return true;
    if (typeof popEl.matches === 'function') {
      try {
        if (popEl.matches(':popover-open')) return true;
      } catch (e) {}
    }
    return false;
  }

  function closeFeedPopover(popEl) {
    if (!popEl) return;
    popEl.classList.remove('yt-org-popover-open');
    if (typeof popEl.hidePopover === 'function') {
      try {
        popEl.hidePopover();
      } catch (e) {}
    }
  }

  function closeAllFeedPopovers() {
    closeFeedPopover(feedFoldersPopoverEl);
    closeFeedPopover(feedFiltersPopoverEl);
  }

  function positionFeedPopover(popEl, anchorEl) {
    if (!popEl || !anchorEl || typeof anchorEl.getBoundingClientRect !== 'function') return;
    const anchorRect = anchorEl.getBoundingClientRect();
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const popRect = typeof popEl.getBoundingClientRect === 'function' ? popEl.getBoundingClientRect() : null;
    const popWidth = (popRect && popRect.width > 0) ? popRect.width : (popEl.offsetWidth || 280);
    const popHeight = (popRect && popRect.height > 0) ? popRect.height : (popEl.offsetHeight || 260);

    const margin = 8;
    const gap = 6;
    let left = anchorRect.left;
    if (left + popWidth > vw - margin) {
      left = anchorRect.right - popWidth;
    }
    left = Math.max(margin, Math.min(left, Math.max(margin, vw - popWidth - margin)));

    let top = anchorRect.bottom + gap;
    const spaceBelow = vh - anchorRect.bottom - margin;
    const spaceAbove = anchorRect.top - margin;
    if (spaceBelow < popHeight && spaceAbove > spaceBelow) {
      top = Math.max(margin, anchorRect.top - popHeight - gap);
    } else {
      top = Math.max(margin, Math.min(top, Math.max(margin, vh - popHeight - margin)));
    }

    popEl.style.left = `${Math.round(left)}px`;
    popEl.style.top = `${Math.round(top)}px`;
  }

  function openFeedPopover(popEl, anchorEl) {
    if (!popEl) return;
    if (popEl === feedFoldersPopoverEl) {
      closeFeedPopover(feedFiltersPopoverEl);
    } else if (popEl === feedFiltersPopoverEl) {
      closeFeedPopover(feedFoldersPopoverEl);
    }

    if (typeof popEl.showPopover === 'function') {
      try {
        popEl.showPopover();
      } catch (e) {
        popEl.classList.add('yt-org-popover-open');
      }
    } else {
      popEl.classList.add('yt-org-popover-open');
    }
    positionFeedPopover(popEl, anchorEl);
    if (anchorEl && typeof anchorEl.setAttribute === 'function') {
      anchorEl.setAttribute('aria-expanded', 'true');
    }
    if (popEl === feedFoldersPopoverEl) {
      const searchEl = popEl.querySelector('#yt-org-folder-picker-search');
      if (searchEl && typeof searchEl.focus === 'function') {
        setTimeout(() => {
          try { searchEl.focus(); } catch (e) {}
        }, 0);
      }
    }
  }

  function toggleFeedPopover(popEl, anchorEl) {
    if (!popEl) return;
    const wasOpenOnDown = popEl === feedFoldersPopoverEl
      ? foldersPopoverOpenOnPointerDown
      : (popEl === feedFiltersPopoverEl ? filtersPopoverOpenOnPointerDown : false);
    if (popEl === feedFoldersPopoverEl) foldersPopoverOpenOnPointerDown = false;
    if (popEl === feedFiltersPopoverEl) filtersPopoverOpenOnPointerDown = false;
    if (wasOpenOnDown || isFeedPopoverOpen(popEl)) {
      closeFeedPopover(popEl);
      if (anchorEl && typeof anchorEl.setAttribute === 'function') {
        anchorEl.setAttribute('aria-expanded', 'false');
      }
    } else {
      openFeedPopover(popEl, anchorEl);
    }
  }

  function ensureStickyAncestorClipping(filterContainer) {
    if (!filterContainer || typeof window.getComputedStyle !== 'function') return;
    const supportsClip = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('overflow', 'clip');
    if (!supportsClip) return;

    const toClipY = [];
    const toClipX = [];
    let cur = filterContainer.parentElement;
    while (cur && cur.tagName !== 'HTML' && cur.tagName !== 'BODY') {
      if (!stickyFixedAncestors.has(cur)) {
        try {
          const cs = window.getComputedStyle(cur);
          if (cs) {
            const isScrollingY = cs.overflowY === 'auto' || cs.overflowY === 'scroll';
            const isScrollingX = cs.overflowX === 'auto' || cs.overflowX === 'scroll';
            if (!isScrollingY && cs.overflowY === 'hidden') toClipY.push(cur);
            if (!isScrollingX && cs.overflowX === 'hidden') toClipX.push(cur);
          }
          stickyFixedAncestors.add(cur);
        } catch (e) {}
      }
      if (cur.tagName === 'YTD-BROWSE') break;
      cur = cur.parentElement;
    }
    for (let i = 0; i < toClipY.length; i++) toClipY[i].style.overflowY = 'clip';
    for (let i = 0; i < toClipX.length; i++) toClipX[i].style.overflowX = 'clip';
  }

  function updateChipsRailScrollStateNow() {
    const bar = document.getElementById('yt-org-feed-filter-bar');
    if (!bar) return;
    const railWrap = bar.querySelector('.yt-org-chips-rail-wrap');
    const rail = bar.querySelector('.yt-org-chips-scroll');
    if (!railWrap || !rail) return;

    if (feedFilterExpanded) {
      railWrap.setAttribute('data-scroll-start', '0');
      railWrap.setAttribute('data-scroll-end', '0');
      return;
    }

    const scrollWidth = rail.scrollWidth || 0;
    const clientWidth = rail.clientWidth || 0;
    if (scrollWidth <= clientWidth + 2) {
      railWrap.setAttribute('data-scroll-start', '0');
      railWrap.setAttribute('data-scroll-end', '0');
      return;
    }

    const scrollLeft = rail.scrollLeft || 0;
    const canScrollLeft = scrollLeft > 2;
    const canScrollRight = scrollLeft + clientWidth < scrollWidth - 2;
    railWrap.setAttribute('data-scroll-start', canScrollLeft ? '1' : '0');
    railWrap.setAttribute('data-scroll-end', canScrollRight ? '1' : '0');
  }

  function updateChipsRailScrollState() {
    if (typeof requestAnimationFrame !== 'function') {
      updateChipsRailScrollStateNow();
      return;
    }
    if (railScrollStateRaf) return;
    railScrollStateRaf = true;
    requestAnimationFrame(() => {
      railScrollStateRaf = false;
      updateChipsRailScrollStateNow();
    });
  }

  function teardownFeedFilterAndPump(options) {
    if (options && options.clearHiddenClasses) {
      const clearRoot = lastAppliedFeedRoot || document;
      if (clearRoot && typeof clearRoot.querySelectorAll === 'function') {
        clearRoot.querySelectorAll(YT_DOM_SELECTORS.shelfSections.join(', ')).forEach(shelf => {
          shelf.classList.remove('yt-org-hidden-shelf', 'yt-org-hidden');
        });
        clearRoot.querySelectorAll(YT_DOM_SELECTORS.videoCards.join(', ')).forEach(card => {
          card.classList.remove(
            'yt-org-hidden',
            'yt-org-hidden-card',
            'yt-org-card-hidden',
            'yt-org-hidden-watched',
            'yt-org-hidden-shorts',
            'yt-org-hidden-nonlive',
            'yt-org-hidden-live',
            'yt-org-hidden-duration',
            'yt-org-hidden-search'
          );
          cardEvalCache.delete(card);
        });
        clearRoot.querySelectorAll(YT_DOM_SELECTORS.gridRow.join(', ')).forEach(row => {
          row.classList.remove('yt-org-empty-row');
        });
      }
    }

    closeAllFeedPopovers();
    if (feedFoldersPopoverEl) {
      feedFoldersPopoverEl.remove();
      feedFoldersPopoverEl = null;
    }
    if (feedFiltersPopoverEl) {
      feedFiltersPopoverEl.remove();
      feedFiltersPopoverEl = null;
    }
    if (feedChipsResizeObserver) {
      try { feedChipsResizeObserver.disconnect(); } catch (e) {}
      feedChipsResizeObserver = null;
    }
    if (feedSearchDebounceTimer) {
      clearTimeout(feedSearchDebounceTimer);
      feedSearchDebounceTimer = null;
    }
    folderPickerSearchQuery = '';

    const existingBar = document.getElementById('yt-org-feed-filter-bar');
    if (existingBar) existingBar.remove();
    const existingContainer = document.getElementById('yt-org-feed-filter-container');
    if (existingContainer) existingContainer.remove();
    const emptyState = document.getElementById('yt-org-feed-empty-state');
    if (emptyState) emptyState.remove();
    const pumpStatusEl = document.getElementById('yt-org-feed-pump-status');
    if (pumpStatusEl) pumpStatusEl.remove();

    if (feedMutationDebounceTimer) {
      clearTimeout(feedMutationDebounceTimer);
      feedMutationDebounceTimer = null;
    }
    if (feedObserver) {
      feedObserver.disconnect();
      feedObserver = null;
    }
    observedFeedContentsEl = null;
    cachedActiveFeedRoot = null;
    cachedFeedContentsEl = null;
    cachedFeedEmptyStateEl = null;
    cachedFeedPumpStatusEl = null;
    cachedScopedContinuation = null;
    continuationCacheDirty = true;
    lastContinuationSearchRoot = null;
    pendingFeedCards.clear();
    pendingShelfSections.clear();
    hasCompletedInitialFullPass = false;
    lastAppliedFilterStateKey = '';
    lastAppliedFeedRoot = null;
    needsVisibleRecount = false;
    currentVisibleCardCount = 0;

    teardownFeedPump();
  }

  function checkAndInjectFeedFilter() {
    if (cachedSettings && cachedSettings.showFeedFilter === false) {
      teardownFeedFilterAndPump({ clearHiddenClasses: true });
      return;
    }

    const isFeedPage = window.location.pathname.startsWith('/feed/subscriptions');
    if (!isFeedPage) {
      teardownFeedFilterAndPump({ clearHiddenClasses: false });
      return;
    }

    const feedGrid = getActiveSubscriptionsFeedRoot();
    if (!feedGrid) return;

    let filterContainer = document.getElementById('yt-org-feed-filter-container');
    if (!filterContainer) {
      filterContainer = document.createElement('div');
      filterContainer.id = 'yt-org-feed-filter-container';

      const contents = feedGrid.querySelector('#contents') || feedGrid.querySelector('#primary') || feedGrid.firstElementChild;
      if (contents) {
        contents.parentNode.insertBefore(filterContainer, contents);
      } else {
        feedGrid.prepend(filterContainer);
      }
    }

    ensureStickyAncestorClipping(filterContainer);
    renderFeedFilterBar(filterContainer);
    setupFeedObserver(feedGrid);
    applyFeedFilters();
  }

  function syncFeedToggleButtonsDOM() {
    const hideWatchedBtn = document.getElementById('yt-org-btn-hide-watched');
    if (hideWatchedBtn) {
      const val = Boolean(cachedSettings.hideWatched);
      hideWatchedBtn.classList.toggle('active', val);
      hideWatchedBtn.innerHTML = `<span>${val ? '👁️‍🗨️ 已隱藏已看' : '👁️ 隱藏已看'}</span>`;
    }
    const hideShortsBtn = document.getElementById('yt-org-btn-hide-shorts');
    if (hideShortsBtn) {
      const val = Boolean(cachedSettings.hideShorts);
      hideShortsBtn.classList.toggle('active', val);
      hideShortsBtn.innerHTML = `<span>${val ? '🚫 已隱藏 Shorts' : '🚫 隱藏 Shorts'}</span>`;
    }
    const onlyLiveBtn = document.getElementById('yt-org-btn-only-live');
    if (onlyLiveBtn) {
      const val = Boolean(cachedSettings.onlyLive);
      onlyLiveBtn.classList.toggle('active', val);
      onlyLiveBtn.innerHTML = `<span>${val ? '🔴 僅顯示直播' : '📡 僅看直播'}</span>`;
    }
    const durationSelect = document.getElementById('yt-org-feed-duration-select');
    if (durationSelect && durationSelect.value !== feedDurationFilter) {
      durationSelect.value = feedDurationFilter;
    }
  }

  function updateFeedToggleButtonsUI() {
    updateFeedFilterControlsUI();
  }

  function getActiveSelectedFolderIdsList() {
    if (selectedFilterFolderIds.size > 0) {
      return Array.from(selectedFilterFolderIds);
    }
    if (activeFilterFolderId !== 'all' && activeFilterFolderId !== 'multi') {
      return [activeFilterFolderId];
    }
    return [];
  }

  function getSecondaryFilterCount() {
    let count = 0;
    if (feedDurationFilter !== 'all') count++;
    if (cachedSettings.hideWatched) count++;
    if (cachedSettings.hideShorts) count++;
    if (cachedSettings.onlyLive) count++;
    return count;
  }

  function commitFeedFilterFolderChange() {
    persistFeedFilterFolderState();
    updateFeedFilterControlsUI();
    updateSidebarActiveClassesInPlace();
    applyFeedFilters();
  }

  function toggleFolderMute(folderId) {
    if (!folderId || folderId === 'all') return;
    const display = getFolderDisplay(cachedFolderById.get(folderId) || cachedFolders.find(f => f.id === folderId));
    const folderName = display ? display.name : folderId;
    if (mutedFilterFolderIds.has(folderId)) {
      mutedFilterFolderIds.delete(folderId);
      showToast(`已取消屏蔽「${folderName}」分組`);
    } else {
      mutedFilterFolderIds.add(folderId);
      selectedFilterFolderIds.delete(folderId);
      if (activeFilterFolderId === folderId) {
        activeFilterFolderId = selectedFilterFolderIds.size > 0
          ? (selectedFilterFolderIds.size === 1 ? Array.from(selectedFilterFolderIds)[0] : 'multi')
          : 'all';
      } else if (selectedFilterFolderIds.size === 1) {
        activeFilterFolderId = Array.from(selectedFilterFolderIds)[0];
      } else if (selectedFilterFolderIds.size === 0 && activeFilterFolderId === 'multi') {
        activeFilterFolderId = 'all';
      }
      showToast(`🚫 已屏蔽「${folderName}」分組的影片`);
    }
    commitFeedFilterFolderChange();
  }

  function resetSecondaryFeedFilters() {
    feedDurationFilter = 'all';
    cachedSettings.feedDurationFilter = 'all';
    cachedSettings.hideWatched = false;
    cachedSettings.hideShorts = false;
    cachedSettings.onlyLive = false;
    updateLocalSettingsWithEchoSuppression({
      feedDurationFilter: 'all',
      hideWatched: false,
      hideShorts: false,
      onlyLive: false
    });
    updateFeedFilterControlsUI();
    applyFeedFilters();
    showToast('已重設進階篩選條件');
  }

  function resetAllFeedFilters() {
    if (feedSearchDebounceTimer) {
      clearTimeout(feedSearchDebounceTimer);
      feedSearchDebounceTimer = null;
    }
    folderPickerSearchQuery = '';
    selectedFilterFolderIds.clear();
    mutedFilterFolderIds.clear();
    activeFilterFolderId = 'all';
    feedSearchQuery = '';
    feedDurationFilter = 'all';
    cachedSettings.activeFeedFolderId = 'all';
    cachedSettings.selectedFeedFolderIds = [];
    cachedSettings.mutedFeedFolderIds = [];
    cachedSettings.feedDurationFilter = 'all';
    cachedSettings.hideWatched = false;
    cachedSettings.hideShorts = false;
    cachedSettings.onlyLive = false;
    updateLocalSettingsWithEchoSuppression({
      activeFeedFolderId: 'all',
      selectedFeedFolderIds: [],
      mutedFeedFolderIds: [],
      feedDurationFilter: 'all',
      hideWatched: false,
      hideShorts: false,
      onlyLive: false
    });
    const searchInputEl = document.getElementById('yt-org-feed-search-input');
    if (searchInputEl) searchInputEl.value = '';
    const pickerSearchEl = document.getElementById('yt-org-folder-picker-search');
    if (pickerSearchEl) pickerSearchEl.value = '';
    const durationSelectEl = document.getElementById('yt-org-feed-duration-select');
    if (durationSelectEl) durationSelectEl.value = 'all';
    updateFeedFilterControlsUI();
    updateSidebarActiveClassesInPlace();
    applyFeedFilters();
  }

  function renderFoldersPopoverList() {
    if (!feedFoldersPopoverEl) return;
    const listEl = feedFoldersPopoverEl.querySelector('#yt-org-folder-picker-list');
    if (!listEl) return;

    const selectedSet = new Set(getActiveSelectedFolderIdsList());
    const q = folderPickerSearchQuery;
    const matchingFolders = cachedFolders.filter(folder => {
      if (!q) return true;
      const display = getFolderDisplay(folder);
      const nameLower = (display.name || '').toLowerCase();
      const idLower = String(folder.id || '').toLowerCase();
      return nameLower.includes(q) || idLower.includes(q);
    });

    if (matchingFolders.length === 0) {
      listEl.innerHTML = `<div class="yt-org-picker-empty">${q ? `找不到符合「${escapeHtml(q)}」的資料夾` : '尚未建立任何分組'}</div>`;
      return;
    }

    listEl.innerHTML = matchingFolders.map(folder => {
      const display = getFolderDisplay(folder);
      const count = folder.channels ? folder.channels.length : 0;
      const isChecked = selectedSet.has(folder.id);
      const isMuted = mutedFilterFolderIds.has(folder.id);
      return `
        <div class="yt-org-picker-row ${isMuted ? 'is-muted' : ''}" data-folder-id="${escapeHtml(folder.id)}">
          <label class="yt-org-picker-label">
            <input type="checkbox" class="yt-org-picker-checkbox" data-folder-id="${escapeHtml(folder.id)}" ${isChecked ? 'checked' : ''} />
            <span class="yt-org-picker-icon">${escapeHtml(display.icon)}</span>
            <span class="yt-org-picker-name">${escapeHtml(display.name)}</span>
            <span class="yt-org-picker-count">(${count})</span>
          </label>
          <button type="button" class="yt-org-picker-mute-btn ${isMuted ? 'active' : ''}" data-folder-id="${escapeHtml(folder.id)}" title="${isMuted ? '取消屏蔽此分組' : '屏蔽此分組'}">⊘</button>
        </div>
      `;
    }).join('');
  }

  function renderActiveFilterPills() {
    const pillsRow = document.getElementById('yt-org-active-pills-row');
    if (!pillsRow) return;

    const anyActive = isAnyFeedFilterActive();
    if (!anyActive) {
      pillsRow.style.display = 'none';
      pillsRow.innerHTML = '';
      return;
    }

    const pills = [];
    const selectedList = getActiveSelectedFolderIdsList();
    selectedList.forEach(fid => {
      if (fid === 'uncategorized') {
        pills.push({ type: 'folder', folderId: 'uncategorized', muted: false, label: '📂 未分類頻道' });
        return;
      }
      const folder = cachedFolderById.get(fid) || cachedFolders.find(f => f.id === fid);
      const display = getFolderDisplay(folder || { id: fid, name: fid, icon: '📁' });
      pills.push({
        type: 'folder',
        folderId: fid,
        muted: false,
        label: `${display.icon} ${display.name}`
      });
    });

    mutedFilterFolderIds.forEach(fid => {
      const folder = cachedFolderById.get(fid) || cachedFolders.find(f => f.id === fid);
      const display = getFolderDisplay(folder || { id: fid, name: fid, icon: '📁' });
      pills.push({
        type: 'muted',
        folderId: fid,
        muted: true,
        label: `⊘ ${display.name}`
      });
    });

    if (feedSearchQuery.length > 0) {
      pills.push({
        type: 'search',
        muted: false,
        label: `🔍 ${feedSearchQuery}`
      });
    }

    if (feedDurationFilter !== 'all') {
      const durationLabels = {
        short: '⚡ < 5 分鐘',
        medium: '🎬 5-20 分鐘',
        long: '🍿 > 20 分鐘'
      };
      pills.push({
        type: 'duration',
        muted: false,
        label: durationLabels[feedDurationFilter] || feedDurationFilter
      });
    }

    if (cachedSettings.hideWatched) {
      pills.push({ type: 'hideWatched', muted: false, label: '👁️‍🗨️ 隱藏已看' });
    }
    if (cachedSettings.hideShorts) {
      pills.push({ type: 'hideShorts', muted: false, label: '🚫 隱藏 Shorts' });
    }
    if (cachedSettings.onlyLive) {
      pills.push({ type: 'onlyLive', muted: false, label: '🔴 僅看直播' });
    }

    if (pills.length === 0) {
      pillsRow.style.display = 'none';
      pillsRow.innerHTML = '';
      return;
    }

    const pillsHtml = pills.map(p => `
      <span class="yt-org-active-pill ${p.muted ? 'yt-org-active-pill-muted' : ''}" data-pill-type="${escapeHtml(p.type)}" ${p.folderId ? `data-folder-id="${escapeHtml(p.folderId)}"` : ''}>
        <span class="yt-org-active-pill-text">${escapeHtml(p.label)}</span>
        <button type="button" class="yt-org-active-pill-remove" aria-label="移除篩選條件">×</button>
      </span>
    `).join('');

    pillsRow.innerHTML = `
      <span class="yt-org-active-pills-label">生效條件：</span>
      ${pillsHtml}
      <button type="button" class="yt-org-active-pills-reset">重設全部</button>
    `;
    pillsRow.style.display = 'flex';
  }

  function ensureFeedFilterPopovers() {
    const body = document.body || document.documentElement;
    if (!body) return;

    if (!feedFoldersPopoverEl || feedFoldersPopoverEl.isConnected === false || (body.contains && !body.contains(feedFoldersPopoverEl))) {
      const pop = document.createElement('div');
      pop.id = 'yt-org-popover-folders';
      pop.className = 'yt-org-popover';
      pop.setAttribute('popover', 'auto');
      pop.innerHTML = `
        <div class="yt-org-popover-header">
          <span class="yt-org-popover-title">選擇資料夾</span>
        </div>
        <div class="yt-org-popover-search-wrap">
          <input type="search" id="yt-org-folder-picker-search" class="yt-org-picker-search" placeholder="🔍 搜尋資料夾..." aria-label="搜尋資料夾" />
        </div>
        <div id="yt-org-folder-picker-list" class="yt-org-picker-list"></div>
        <div class="yt-org-popover-footer">
          <button type="button" id="yt-org-picker-select-all" class="yt-org-picker-footer-btn">全部顯示</button>
          <button type="button" id="yt-org-picker-clear-mute" class="yt-org-picker-footer-btn">清除屏蔽</button>
        </div>
      `;
      body.appendChild(pop);
      feedFoldersPopoverEl = pop;

      pop.addEventListener('toggle', (e) => {
        if (e && e.newState === 'closed') {
          pop.classList.remove('yt-org-popover-open');
        }
      });

      const pickerSearch = pop.querySelector('#yt-org-folder-picker-search');
      if (pickerSearch) {
        pickerSearch.value = folderPickerSearchQuery;
        pickerSearch.addEventListener('keydown', (e) => {
          e.stopPropagation();
          if (e.key === 'Enter') {
            if (e.isComposing || e.keyCode === 229) return;
            e.preventDefault();
          }
        });
        pickerSearch.addEventListener('keyup', (e) => e.stopPropagation());
        pickerSearch.addEventListener('keypress', (e) => e.stopPropagation());
        pickerSearch.addEventListener('compositionstart', () => { pickerSearchComposing = true; });
        pickerSearch.addEventListener('compositionend', () => {
          pickerSearchComposing = false;
          folderPickerSearchQuery = pickerSearch.value.trim().toLowerCase();
          renderFoldersPopoverList();
        });
        pickerSearch.addEventListener('input', () => {
          if (pickerSearchComposing) return;
          folderPickerSearchQuery = pickerSearch.value.trim().toLowerCase();
          renderFoldersPopoverList();
        });
      }

      const pickerList = pop.querySelector('#yt-org-folder-picker-list');
      if (pickerList) {
        pickerList.addEventListener('change', (e) => {
          const chk = findClosestMatchingAncestor(e.target, '.yt-org-picker-checkbox');
          if (!chk) return;
          const folderId = chk.dataset.folderId;
          if (!folderId) return;
          if (selectedFilterFolderIds.size === 0 && activeFilterFolderId !== 'all' && activeFilterFolderId !== 'multi') {
            selectedFilterFolderIds.add(activeFilterFolderId);
          }
          if (chk.checked) {
            selectedFilterFolderIds.add(folderId);
            mutedFilterFolderIds.delete(folderId);
          } else {
            selectedFilterFolderIds.delete(folderId);
          }
          if (selectedFilterFolderIds.size === 0) {
            activeFilterFolderId = 'all';
          } else if (selectedFilterFolderIds.size === 1) {
            activeFilterFolderId = Array.from(selectedFilterFolderIds)[0];
          } else {
            activeFilterFolderId = 'multi';
          }
          commitFeedFilterFolderChange();
        });

        pickerList.addEventListener('click', (e) => {
          const muteBtn = findClosestMatchingAncestor(e.target, '.yt-org-picker-mute-btn');
          if (!muteBtn) return;
          e.preventDefault();
          e.stopPropagation();
          toggleFolderMute(muteBtn.dataset.folderId);
        });
      }

      const selectAllBtn = pop.querySelector('#yt-org-picker-select-all');
      if (selectAllBtn) {
        selectAllBtn.addEventListener('click', () => {
          selectedFilterFolderIds.clear();
          activeFilterFolderId = 'all';
          commitFeedFilterFolderChange();
        });
      }

      const clearMuteBtn = pop.querySelector('#yt-org-picker-clear-mute');
      if (clearMuteBtn) {
        clearMuteBtn.addEventListener('click', () => {
          if (mutedFilterFolderIds.size > 0) {
            mutedFilterFolderIds.clear();
            commitFeedFilterFolderChange();
            showToast('已清除所有分組屏蔽');
          }
        });
      }
    }

    if (!feedFiltersPopoverEl || feedFiltersPopoverEl.isConnected === false || (body.contains && !body.contains(feedFiltersPopoverEl))) {
      const pop = document.createElement('div');
      pop.id = 'yt-org-popover-filters';
      pop.className = 'yt-org-popover';
      pop.setAttribute('popover', 'auto');
      pop.innerHTML = `
        <div class="yt-org-popover-header">
          <span class="yt-org-popover-title">篩選條件</span>
          <button type="button" id="yt-org-popover-reset-secondary" class="yt-org-popover-reset-link">重設條件</button>
        </div>
        <div class="yt-org-popover-section">
          <label class="yt-org-popover-section-label" for="yt-org-feed-duration-select">影片長度</label>
          <select id="yt-org-feed-duration-select" class="yt-org-feed-duration-select" aria-label="依影片長度篩選">
            <option value="all">⏱️ 全部片長</option>
            <option value="short">⚡ &lt; 5 分鐘</option>
            <option value="medium">🎬 5-20 分鐘</option>
            <option value="long">🍿 &gt; 20 分鐘</option>
          </select>
        </div>
        <div class="yt-org-popover-section yt-org-popover-toggles">
          <button type="button" class="yt-org-popover-toggle-row ${cachedSettings.hideWatched ? 'active' : ''}" id="yt-org-btn-hide-watched" title="在動態牆隱藏已看過的影片"></button>
          <button type="button" class="yt-org-popover-toggle-row ${cachedSettings.hideShorts ? 'active' : ''}" id="yt-org-btn-hide-shorts" title="在動態牆隱藏 Shorts 短片"></button>
          <button type="button" class="yt-org-popover-toggle-row ${cachedSettings.onlyLive ? 'active' : ''}" id="yt-org-btn-only-live" title="在動態牆僅顯示直播中的頻道與節目"></button>
        </div>
      `;
      body.appendChild(pop);
      feedFiltersPopoverEl = pop;

      pop.addEventListener('toggle', (e) => {
        if (e && e.newState === 'closed') {
          pop.classList.remove('yt-org-popover-open');
        }
      });

      const resetSecBtn = pop.querySelector('#yt-org-popover-reset-secondary');
      if (resetSecBtn) {
        resetSecBtn.addEventListener('click', resetSecondaryFeedFilters);
      }

      const durationSelect = pop.querySelector('#yt-org-feed-duration-select');
      if (durationSelect) {
        durationSelect.value = feedDurationFilter;
        durationSelect.addEventListener('change', () => {
          feedDurationFilter = durationSelect.value;
          cachedSettings.feedDurationFilter = feedDurationFilter;
          updateLocalSettingsWithEchoSuppression({ feedDurationFilter });
          updateFeedFilterControlsUI();
          applyFeedFilters();
        });
      }

      const hideWatchedBtn = pop.querySelector('#yt-org-btn-hide-watched');
      if (hideWatchedBtn) {
        hideWatchedBtn.addEventListener('click', async () => {
          const newVal = !cachedSettings.hideWatched;
          cachedSettings.hideWatched = newVal;
          await updateLocalSettingsWithEchoSuppression({ hideWatched: newVal });
          updateFeedFilterControlsUI();
          applyFeedFilters();
          showToast(newVal ? '已開啟：自動隱藏已觀看影片' : '已關閉：顯示所有影片');
        });
      }

      const hideShortsBtn = pop.querySelector('#yt-org-btn-hide-shorts');
      if (hideShortsBtn) {
        hideShortsBtn.addEventListener('click', async () => {
          const newVal = !cachedSettings.hideShorts;
          cachedSettings.hideShorts = newVal;
          await updateLocalSettingsWithEchoSuppression({ hideShorts: newVal });
          updateFeedFilterControlsUI();
          applyFeedFilters();
          showToast(newVal ? '已開啟：自動隱藏 Shorts 短片' : '已關閉：顯示 Shorts 短片');
        });
      }

      const onlyLiveBtn = pop.querySelector('#yt-org-btn-only-live');
      if (onlyLiveBtn) {
        onlyLiveBtn.addEventListener('click', async () => {
          const newVal = !cachedSettings.onlyLive;
          cachedSettings.onlyLive = newVal;
          await updateLocalSettingsWithEchoSuppression({ onlyLive: newVal });
          updateFeedFilterControlsUI();
          applyFeedFilters();
          showToast(newVal ? '已開啟：僅顯示直播中節目' : '已關閉：顯示所有影片');
        });
      }
    }

    if (!feedPopoverListenersBound) {
      feedPopoverListenersBound = true;
      document.addEventListener('click', (e) => {
        const foldersTrigger = document.getElementById('yt-org-btn-all-folders');
        const filtersTrigger = document.getElementById('yt-org-btn-filters');
        if (
          (foldersTrigger && foldersTrigger.contains && foldersTrigger.contains(e.target)) ||
          (filtersTrigger && filtersTrigger.contains && filtersTrigger.contains(e.target)) ||
          (feedFoldersPopoverEl && feedFoldersPopoverEl.contains && feedFoldersPopoverEl.contains(e.target)) ||
          (feedFiltersPopoverEl && feedFiltersPopoverEl.contains && feedFiltersPopoverEl.contains(e.target))
        ) {
          return;
        }
        closeAllFeedPopovers();
      });

      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          closeAllFeedPopovers();
        }
      });

      const repositionOpenPopovers = () => {
        if (popoverRepositionRaf) return;
        const run = () => {
          popoverRepositionRaf = false;
          if (isFeedPopoverOpen(feedFoldersPopoverEl)) {
            positionFeedPopover(feedFoldersPopoverEl, document.getElementById('yt-org-btn-all-folders'));
          }
          if (isFeedPopoverOpen(feedFiltersPopoverEl)) {
            positionFeedPopover(feedFiltersPopoverEl, document.getElementById('yt-org-btn-filters'));
          }
        };
        if (typeof requestAnimationFrame === 'function') {
          popoverRepositionRaf = true;
          requestAnimationFrame(run);
        } else {
          run();
        }
      };
      window.addEventListener('resize', repositionOpenPopovers, { passive: true });
      window.addEventListener('scroll', repositionOpenPopovers, { passive: true });
    }
  }

  function syncFeedChipsDOM() {
    const container = document.getElementById('yt-org-feed-filter-container');
    if (!container) return;
    const isAllActive = selectedFilterFolderIds.size === 0 && activeFilterFolderId === 'all';
    container.querySelectorAll('.yt-org-chip').forEach(btn => {
      const fid = btn.dataset.folderId;
      if (fid === 'all') {
        btn.classList.toggle('active', isAllActive);
      } else {
        const isAct = selectedFilterFolderIds.has(fid) || (selectedFilterFolderIds.size === 0 && activeFilterFolderId === fid);
        const isMut = mutedFilterFolderIds.has(fid);
        btn.classList.toggle('active', isAct && !isMut);
        btn.classList.toggle('muted', isMut);
      }
    });
  }

  function updateFeedFilterControlsUI() {
    syncFeedChipsDOM();
    syncFeedToggleButtonsDOM();

    const bar = document.getElementById('yt-org-feed-filter-bar');
    if (bar) {
      const allFoldersBtn = bar.querySelector('#yt-org-btn-all-folders');
      if (allFoldersBtn) {
        const selectedList = getActiveSelectedFolderIdsList();
        let labelText = `📁 全部資料夾 (${cachedFolders.length})`;
        if (selectedList.length === 1) {
          if (selectedList[0] === 'uncategorized') {
            labelText = '📂 未分類頻道';
          } else {
            const folder = cachedFolderById.get(selectedList[0]) || cachedFolders.find(f => f.id === selectedList[0]);
            if (folder) {
              const display = getFolderDisplay(folder);
              labelText = `${display.icon} ${display.name}`;
            }
          }
        } else if (selectedList.length > 1) {
          labelText = `📁 已選 ${selectedList.length} 個分組`;
        }
        const mutedCount = mutedFilterFolderIds.size;
        const mutedBadgeHtml = mutedCount > 0 ? ` <span class="yt-org-muted-count-badge">⊘${mutedCount}</span>` : '';
        allFoldersBtn.innerHTML = `<span class="yt-org-ctrl-label">${escapeHtml(labelText)}</span>${mutedBadgeHtml} <span class="yt-org-ctrl-caret">▾</span>`;
        allFoldersBtn.classList.toggle('active', selectedList.length > 0 || mutedCount > 0);
      }

      const filtersBtn = bar.querySelector('#yt-org-btn-filters');
      if (filtersBtn) {
        const secCount = getSecondaryFilterCount();
        const badgeHtml = secCount > 0 ? ` <span class="yt-org-filter-count-badge">${secCount}</span>` : '';
        filtersBtn.innerHTML = `<span class="yt-org-ctrl-label">篩選條件</span>${badgeHtml} <span class="yt-org-ctrl-caret">▾</span>`;
        filtersBtn.classList.toggle('active', secCount > 0);
      }

      const expandBtn = bar.querySelector('#yt-org-btn-expand-chips');
      if (expandBtn) {
        expandBtn.textContent = feedFilterExpanded ? '收合單列 ▴' : '展開全列 ▾';
        expandBtn.classList.toggle('active', feedFilterExpanded);
      }

      const railWrap = bar.querySelector('.yt-org-chips-rail-wrap');
      if (railWrap) {
        railWrap.classList.toggle('yt-org-expanded', feedFilterExpanded);
      }

      const resetBtn = bar.querySelector('#yt-org-btn-reset-filters');
      if (resetBtn) {
        resetBtn.style.display = isAnyFeedFilterActive() ? '' : 'none';
      }

      const searchInput = bar.querySelector('#yt-org-feed-search-input');
      if (searchInput && document.activeElement !== searchInput) {
        if (searchInput.value.trim().toLowerCase() !== feedSearchQuery) {
          searchInput.value = feedSearchQuery;
        }
      }
    }

    renderActiveFilterPills();
    renderFoldersPopoverList();
    updateChipsRailScrollStateNow();
  }

  function renderFeedFilterBar(container) {
    const foldersSig = cachedFolders
      .map(f => `${f.id}\u001f${f.icon || ''}\u001f${f.name || ''}\u001f${f.channels ? f.channels.length : 0}`)
      .join('\u001e');
    const existingBar = container.querySelector('#yt-org-feed-filter-bar');
    if (existingBar && existingBar.dataset.foldersSig === foldersSig) {
      ensureFeedFilterPopovers();
      updateFeedFilterControlsUI();
      return;
    }

    const prevSearchEl = document.getElementById('yt-org-feed-search-input');
    const wasSearchFocused = Boolean(prevSearchEl && document.activeElement === prevSearchEl);
    const prevSelectionStart = wasSearchFocused ? prevSearchEl.selectionStart : null;
    const prevSelectionEnd = wasSearchFocused ? prevSearchEl.selectionEnd : null;

    if (feedChipsResizeObserver) {
      try { feedChipsResizeObserver.disconnect(); } catch (e) {}
      feedChipsResizeObserver = null;
    }

    const isAllActive = selectedFilterFolderIds.size === 0 && activeFilterFolderId === 'all';
    let folderChipsHtml = '';
    cachedFolders.forEach(folder => {
      const count = folder.channels ? folder.channels.length : 0;
      const isActive = selectedFilterFolderIds.has(folder.id) || (selectedFilterFolderIds.size === 0 && activeFilterFolderId === folder.id);
      const isMuted = mutedFilterFolderIds.has(folder.id);
      const display = getFolderDisplay(folder);
      folderChipsHtml += `
        <button type="button" class="yt-org-chip ${isActive && !isMuted ? 'active' : ''} ${isMuted ? 'muted' : ''}" data-folder-id="${escapeHtml(folder.id)}" title="點擊過濾；Shift/Ctrl+點擊多選聯集；Alt/右鍵點擊切換屏蔽模式">
          <span class="yt-org-chip-icon">${escapeHtml(display.icon)}</span>
          <span class="yt-org-chip-label">${escapeHtml(display.name)}</span>
          <span class="yt-org-chip-badge">(${count})</span>
        </button>
      `;
    });

    container.innerHTML = `
      <div class="yt-org-feed-filter-wrapper" id="yt-org-feed-filter-bar">
        <div class="yt-org-control-row">
          <div class="yt-org-control-left">
            <button type="button" id="yt-org-btn-all-folders" class="yt-org-ctrl-btn" title="開啟資料夾選擇器"></button>
            <input type="search" id="yt-org-feed-search-input" class="yt-org-feed-search-input" placeholder="🔍 篩選動態標題/頻道..." aria-label="篩選動態標題或頻道" />
          </div>
          <div class="yt-org-control-right">
            <button type="button" id="yt-org-btn-filters" class="yt-org-ctrl-btn" title="開啟進階篩選條件"></button>
            <button type="button" id="yt-org-btn-expand-chips" class="yt-org-ctrl-btn" title="展開或收合分組列"></button>
            <button type="button" id="yt-org-btn-reset-filters" class="yt-org-ctrl-btn yt-org-reset-btn" style="display: none;">重設</button>
          </div>
        </div>
        <div class="yt-org-chips-row">
          <div class="yt-org-chips-rail-wrap ${feedFilterExpanded ? 'yt-org-expanded' : ''}" data-scroll-start="0" data-scroll-end="0">
            <button type="button" id="yt-org-rail-arrow-left" class="yt-org-rail-arrow yt-org-rail-arrow-left" aria-label="向左捲動分組">‹</button>
            <div class="yt-org-chips-scroll">
              <button type="button" class="yt-org-chip ${isAllActive ? 'active' : ''}" data-folder-id="all" title="點擊檢視全部動態">
                <span class="yt-org-chip-label">全部動態</span>
              </button>
              ${folderChipsHtml}
            </div>
            <button type="button" id="yt-org-rail-arrow-right" class="yt-org-rail-arrow yt-org-rail-arrow-right" aria-label="向右捲動分組">›</button>
          </div>
        </div>
        <div id="yt-org-active-pills-row" class="yt-org-active-pills-row" style="display: none;"></div>
      </div>
    `;

    const barEl = container.querySelector('#yt-org-feed-filter-bar');
    if (barEl) {
      barEl.dataset.foldersSig = foldersSig;
    }

    ensureFeedFilterPopovers();

    const searchInput = container.querySelector('#yt-org-feed-search-input');
    if (searchInput) {
      searchInput.value = feedSearchQuery;
      searchInput.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          if (e.isComposing || e.keyCode === 229) return;
          e.preventDefault();
          if (feedSearchDebounceTimer) {
            clearTimeout(feedSearchDebounceTimer);
            feedSearchDebounceTimer = null;
          }
          feedSearchQuery = searchInput.value.trim().toLowerCase();
          applyFeedFilters();
          updateFeedFilterControlsUI();
        }
      });
      searchInput.addEventListener('keyup', (e) => e.stopPropagation());
      searchInput.addEventListener('keypress', (e) => e.stopPropagation());
      searchInput.addEventListener('compositionstart', () => { feedSearchComposing = true; });
      searchInput.addEventListener('compositionend', () => {
        feedSearchComposing = false;
        feedSearchQuery = searchInput.value.trim().toLowerCase();
        applyFeedFilters();
        updateFeedFilterControlsUI();
      });
      searchInput.addEventListener('input', () => {
        if (feedSearchComposing) return;
        if (feedSearchDebounceTimer) clearTimeout(feedSearchDebounceTimer);
        feedSearchDebounceTimer = setTimeout(() => {
          feedSearchDebounceTimer = null;
          feedSearchQuery = searchInput.value.trim().toLowerCase();
          applyFeedFilters();
          updateFeedFilterControlsUI();
        }, 120);
      });

      if (wasSearchFocused) {
        searchInput.focus();
        try {
          if (typeof prevSelectionStart === 'number' && typeof prevSelectionEnd === 'number') {
            searchInput.setSelectionRange(prevSelectionStart, prevSelectionEnd);
          }
        } catch (e) {}
      }
    }

    const allFoldersBtn = container.querySelector('#yt-org-btn-all-folders');
    if (allFoldersBtn) {
      allFoldersBtn.setAttribute('aria-expanded', 'false');
      allFoldersBtn.setAttribute('aria-controls', 'yt-org-popover-folders');
      allFoldersBtn.addEventListener('pointerdown', () => {
        foldersPopoverOpenOnPointerDown = isFeedPopoverOpen(feedFoldersPopoverEl);
      });
      allFoldersBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        ensureFeedFilterPopovers();
        renderFoldersPopoverList();
        toggleFeedPopover(feedFoldersPopoverEl, allFoldersBtn);
      });
    }

    const filtersBtn = container.querySelector('#yt-org-btn-filters');
    if (filtersBtn) {
      filtersBtn.setAttribute('aria-expanded', 'false');
      filtersBtn.setAttribute('aria-controls', 'yt-org-popover-filters');
      filtersBtn.addEventListener('pointerdown', () => {
        filtersPopoverOpenOnPointerDown = isFeedPopoverOpen(feedFiltersPopoverEl);
      });
      filtersBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        ensureFeedFilterPopovers();
        syncFeedToggleButtonsDOM();
        toggleFeedPopover(feedFiltersPopoverEl, filtersBtn);
      });
    }

    const expandBtn = container.querySelector('#yt-org-btn-expand-chips');
    if (expandBtn) {
      expandBtn.addEventListener('click', () => {
        feedFilterExpanded = !feedFilterExpanded;
        cachedSettings.feedFilterExpanded = feedFilterExpanded;
        updateLocalSettingsWithEchoSuppression({ feedFilterExpanded });
        const railWrap = container.querySelector('.yt-org-chips-rail-wrap');
        if (railWrap) {
          railWrap.classList.toggle('yt-org-expanded', feedFilterExpanded);
        }
        expandBtn.textContent = feedFilterExpanded ? '收合單列 ▴' : '展開全列 ▾';
        expandBtn.classList.toggle('active', feedFilterExpanded);
        updateChipsRailScrollStateNow();
      });
    }

    const resetBtn = container.querySelector('#yt-org-btn-reset-filters');
    if (resetBtn) {
      resetBtn.addEventListener('click', resetAllFeedFilters);
    }

    const rail = container.querySelector('.yt-org-chips-scroll');
    const railArrowLeft = container.querySelector('#yt-org-rail-arrow-left');
    const railArrowRight = container.querySelector('#yt-org-rail-arrow-right');

    if (rail) {
      rail.addEventListener('wheel', (e) => {
        if (e.ctrlKey || feedFilterExpanded) return;
        const scrollWidth = rail.scrollWidth || 0;
        const clientWidth = rail.clientWidth || 0;
        if (scrollWidth <= clientWidth + 1) return;
        if (Math.abs(e.deltaX || 0) > Math.abs(e.deltaY || 0)) return;

        let delta = e.deltaY || 0;
        if (e.deltaMode === 1) delta *= 24;
        else if (e.deltaMode === 2) delta *= (clientWidth || 300);
        if (delta === 0) return;

        const scrollLeft = rail.scrollLeft || 0;
        if ((delta < 0 && scrollLeft <= 1) || (delta > 0 && scrollLeft + clientWidth >= scrollWidth - 1)) {
          return;
        }
        e.preventDefault();
        const maxScroll = Math.max(0, scrollWidth - clientWidth);
        rail.scrollLeft = Math.max(0, Math.min(maxScroll, scrollLeft + delta));
        updateChipsRailScrollStateNow();
      }, { passive: false });

      rail.addEventListener('scroll', () => {
        updateChipsRailScrollState();
      }, { passive: true });

      if (typeof ResizeObserver === 'function') {
        feedChipsResizeObserver = new ResizeObserver(() => {
          updateChipsRailScrollStateNow();
        });
        feedChipsResizeObserver.observe(rail);
      }
    }

    if (railArrowLeft) {
      railArrowLeft.addEventListener('click', () => {
        if (!rail) return;
        const step = Math.max(240, Math.round((rail.clientWidth || 0) * 0.65));
        if (typeof rail.scrollBy === 'function') {
          rail.scrollBy({ left: -step, behavior: 'smooth' });
        } else {
          rail.scrollLeft = Math.max(0, (rail.scrollLeft || 0) - step);
        }
        updateChipsRailScrollStateNow();
      });
    }

    if (railArrowRight) {
      railArrowRight.addEventListener('click', () => {
        if (!rail) return;
        const step = Math.max(240, Math.round((rail.clientWidth || 0) * 0.65));
        if (typeof rail.scrollBy === 'function') {
          rail.scrollBy({ left: step, behavior: 'smooth' });
        } else {
          const maxScroll = Math.max(0, (rail.scrollWidth || 0) - (rail.clientWidth || 0));
          rail.scrollLeft = Math.min(maxScroll, (rail.scrollLeft || 0) + step);
        }
        updateChipsRailScrollStateNow();
      });
    }

    const pillsRow = container.querySelector('#yt-org-active-pills-row');
    if (pillsRow) {
      pillsRow.addEventListener('click', (e) => {
        const resetAllEl = findClosestMatchingAncestor(e.target, '.yt-org-active-pills-reset');
        if (resetAllEl) {
          resetAllFeedFilters();
          return;
        }
        const removeBtn = findClosestMatchingAncestor(e.target, '.yt-org-active-pill-remove');
        if (!removeBtn) return;
        const pill = findClosestMatchingAncestor(removeBtn, '.yt-org-active-pill');
        if (!pill) return;
        const pillType = pill.dataset.pillType;
        const folderId = pill.dataset.folderId;

        if (pillType === 'folder' && folderId) {
          if (selectedFilterFolderIds.size > 0) {
            selectedFilterFolderIds.delete(folderId);
          } else if (activeFilterFolderId === folderId) {
            activeFilterFolderId = 'all';
          }
          if (selectedFilterFolderIds.size === 0) {
            activeFilterFolderId = 'all';
          } else if (selectedFilterFolderIds.size === 1) {
            activeFilterFolderId = Array.from(selectedFilterFolderIds)[0];
          } else {
            activeFilterFolderId = 'multi';
          }
          commitFeedFilterFolderChange();
        } else if (pillType === 'muted' && folderId) {
          mutedFilterFolderIds.delete(folderId);
          commitFeedFilterFolderChange();
        } else if (pillType === 'search') {
          if (feedSearchDebounceTimer) {
            clearTimeout(feedSearchDebounceTimer);
            feedSearchDebounceTimer = null;
          }
          feedSearchQuery = '';
          const si = document.getElementById('yt-org-feed-search-input');
          if (si) si.value = '';
          updateFeedFilterControlsUI();
          applyFeedFilters();
        } else if (pillType === 'duration') {
          feedDurationFilter = 'all';
          cachedSettings.feedDurationFilter = 'all';
          updateLocalSettingsWithEchoSuppression({ feedDurationFilter: 'all' });
          updateFeedFilterControlsUI();
          applyFeedFilters();
        } else if (pillType === 'hideWatched') {
          cachedSettings.hideWatched = false;
          updateLocalSettingsWithEchoSuppression({ hideWatched: false });
          updateFeedFilterControlsUI();
          applyFeedFilters();
        } else if (pillType === 'hideShorts') {
          cachedSettings.hideShorts = false;
          updateLocalSettingsWithEchoSuppression({ hideShorts: false });
          updateFeedFilterControlsUI();
          applyFeedFilters();
        } else if (pillType === 'onlyLive') {
          cachedSettings.onlyLive = false;
          updateLocalSettingsWithEchoSuppression({ onlyLive: false });
          updateFeedFilterControlsUI();
          applyFeedFilters();
        }
      });
    }

    container.querySelectorAll('.yt-org-chip').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const folderId = btn.dataset.folderId;
        if (e.altKey && folderId !== 'all') {
          e.preventDefault();
          toggleFolderMute(folderId);
          return;
        }
        if (folderId === 'all') {
          selectedFilterFolderIds.clear();
          activeFilterFolderId = 'all';
        } else if (e.shiftKey || e.ctrlKey || e.metaKey) {
          // Phase 4.2 Multi-folder union toggle
          if (selectedFilterFolderIds.size === 0 && activeFilterFolderId !== 'all' && activeFilterFolderId !== 'multi') {
            selectedFilterFolderIds.add(activeFilterFolderId);
          }
          if (selectedFilterFolderIds.has(folderId)) {
            selectedFilterFolderIds.delete(folderId);
          } else {
            selectedFilterFolderIds.add(folderId);
            mutedFilterFolderIds.delete(folderId);
          }
          if (selectedFilterFolderIds.size === 0) {
            activeFilterFolderId = 'all';
          } else if (selectedFilterFolderIds.size === 1) {
            activeFilterFolderId = Array.from(selectedFilterFolderIds)[0];
          } else {
            activeFilterFolderId = 'multi';
          }
        } else {
          // Single select
          selectedFilterFolderIds.clear();
          selectedFilterFolderIds.add(folderId);
          activeFilterFolderId = folderId;
          mutedFilterFolderIds.delete(folderId);
        }
        commitFeedFilterFolderChange();
      });

      // Phase 4.2 Focus Mute Mode (Right-click contextmenu)
      btn.addEventListener('contextmenu', (e) => {
        const folderId = btn.dataset.folderId;
        if (folderId === 'all') return;
        e.preventDefault();
        toggleFolderMute(folderId);
      });
    });

    updateFeedFilterControlsUI();
  }

  function updateFeedFilterChipsUI() {
    updateFeedFilterControlsUI();
  }

  let feedMutationDebounceTimer = null;
  function setupFeedObserver(gridContainer) {
    if (!gridContainer) return;
    const contentsEl = gridContainer.querySelector('#contents') || gridContainer.querySelector('#primary') || gridContainer;
    cachedFeedContentsEl = contentsEl;
    if (feedObserver && observedFeedContentsEl === contentsEl) {
      return;
    }
    if (feedObserver) {
      feedObserver.disconnect();
    }
    observedFeedContentsEl = contentsEl;
    continuationCacheDirty = true;

    const videoCardSelector = JOINED_SELECTORS.videoCards;
    const shelfSelector = JOINED_SELECTORS.shelfSections;
    const continuationSelector = JOINED_SELECTORS.continuation;

    feedObserver = new MutationObserver((mutations) => {
      let addedCardInBatch = false;
      let hasRelevantChange = false;

      if (Array.isArray(mutations)) {
        for (let i = 0; i < mutations.length; i++) {
          const m = mutations[i];
          if (!m) continue;

          if (m.addedNodes && m.addedNodes.length > 0) {
            for (let j = 0; j < m.addedNodes.length; j++) {
              const node = m.addedNodes[j];
              if (!node || (node.nodeType && node.nodeType !== 1)) continue;
              if (node.id && String(node.id).startsWith('yt-org-')) continue;

              if (node.tagName === 'YTD-RICH-GRID-ROW' && node.children && node.children.length > 0) {
                const rowContainer = (node.children.length === 1 && node.children[0].id === 'contents' && node.children[0].children)
                  ? node.children[0]
                  : node;
                let allDirectCards = rowContainer.children.length > 0;
                for (let k = 0; k < rowContainer.children.length; k++) {
                  const child = rowContainer.children[k];
                  if (child.tagName === 'YTD-RICH-ITEM-RENDERER' || child.tagName === 'YTD-GRID-VIDEO-RENDERER') {
                    pendingFeedCards.add(child);
                    addedCardInBatch = true;
                    hasRelevantChange = true;
                  } else {
                    allDirectCards = false;
                  }
                }
                if (!allDirectCards && typeof node.querySelectorAll === 'function') {
                  const innerShelves = node.querySelectorAll(shelfSelector);
                  for (let k = 0; k < innerShelves.length; k++) {
                    pendingShelfSections.add(innerShelves[k]);
                    hasRelevantChange = true;
                  }
                  const innerCards = node.querySelectorAll(videoCardSelector);
                  for (let k = 0; k < innerCards.length; k++) {
                    pendingFeedCards.add(innerCards[k]);
                    addedCardInBatch = true;
                    hasRelevantChange = true;
                  }
                }
              } else if (typeof node.matches === 'function' && node.matches(videoCardSelector)) {
                pendingFeedCards.add(node);
                addedCardInBatch = true;
                hasRelevantChange = true;
              } else if (typeof node.matches === 'function' && node.matches(shelfSelector)) {
                pendingShelfSections.add(node);
                hasRelevantChange = true;
                if (typeof node.querySelectorAll === 'function') {
                  const innerCards = node.querySelectorAll(videoCardSelector);
                  for (let k = 0; k < innerCards.length; k++) {
                    pendingFeedCards.add(innerCards[k]);
                    addedCardInBatch = true;
                  }
                }
              } else if (typeof node.matches === 'function' && node.matches(continuationSelector)) {
                continuationCacheDirty = true;
                cachedScopedContinuation = node;
                hasRelevantChange = true;
              } else if (typeof node.querySelectorAll === 'function') {
                const innerShelves = node.querySelectorAll(shelfSelector);
                for (let k = 0; k < innerShelves.length; k++) {
                  pendingShelfSections.add(innerShelves[k]);
                  hasRelevantChange = true;
                }
                const innerCards = node.querySelectorAll(videoCardSelector);
                for (let k = 0; k < innerCards.length; k++) {
                  pendingFeedCards.add(innerCards[k]);
                  addedCardInBatch = true;
                  hasRelevantChange = true;
                }
                if (!hasRelevantChange && typeof node.querySelector === 'function' && node.querySelector(continuationSelector)) {
                  continuationCacheDirty = true;
                  cachedScopedContinuation = null;
                  hasRelevantChange = true;
                }
              }
            }
          }

          if (m.removedNodes && m.removedNodes.length > 0) {
            for (let j = 0; j < m.removedNodes.length; j++) {
              const node = m.removedNodes[j];
              if (!node || (node.nodeType && node.nodeType !== 1)) continue;
              if (node.id && String(node.id).startsWith('yt-org-')) continue;
              if (node === cachedScopedContinuation || (typeof node.matches === 'function' && node.matches(continuationSelector))) {
                continuationCacheDirty = true;
                cachedScopedContinuation = null;
                hasRelevantChange = true;
              }
              if (
                (typeof node.matches === 'function' && node.matches(videoCardSelector)) ||
                (typeof node.querySelector === 'function' && node.querySelector(videoCardSelector))
              ) {
                needsVisibleRecount = true;
                hasRelevantChange = true;
              }
            }
          }

          if (m.target === observedFeedContentsEl) continue;

          const isOwnUiMutation = findClosestMatchingAncestor(
            m.target,
            '#yt-org-feed-pump-status, #yt-org-feed-empty-state, #yt-org-feed-filter-container'
          );
          if (isOwnUiMutation) continue;

          // Fast O(depth) tagName climb avoids CSS selector parsing on every hover/preview mutation
          let hostCard = null;
          let isHoverOverlayMutation = false;
          let curEl = m.target && m.target.nodeType === 1 ? m.target : (m.target ? m.target.parentElement : null);
          while (curEl && curEl !== observedFeedContentsEl) {
            const tag = curEl.tagName;
            const cid = curEl.id || '';
            if (
              tag === 'YTD-MOVING-THUMBNAIL-RENDERER' ||
              tag === 'YT-ANIMATED-ROLLING-NUMBER' ||
              cid === 'mouseover-overlay' ||
              cid === 'hover-overlays' ||
              cid === 'video-preview'
            ) {
              isHoverOverlayMutation = true;
            }
            if (tag === 'YTD-RICH-ITEM-RENDERER' || tag === 'YTD-GRID-VIDEO-RENDERER' || tag === 'YTD-VIDEO-RENDERER') {
              hostCard = curEl;
              break;
            }
            curEl = curEl.parentElement;
          }
          if (hostCard) {
            const st = cardEvalCache.get(hostCard);
            if (isHoverOverlayMutation && st && !st.authorPending && st.filterKey) {
              continue; // Skip thumbnail hover previews on already-evaluated cards
            }
            if (st) {
              st.filterKey = '';
              st.isWatched = undefined;
              // Preserve valid cached durationSec so hover preview hiding the time badge won't hide the card
              if (!(typeof st.durationSec === 'number' && st.durationSec >= 0)) {
                st.durationSec = undefined;
              }
              st.isShort = undefined;
              st.isLive = undefined;
              st.searchText = undefined;
            }
            pendingFeedCards.add(hostCard);
            hasRelevantChange = true;
          }
        }
      } else {
        // Fallback if a mock invokes observer with no MutationRecord list
        needsVisibleRecount = true;
        hasRelevantChange = true;
      }

      if (addedCardInBatch) {
        lastFeedBatchAddedAt = Date.now();
      }

      if (!hasRelevantChange) return;
      if (feedMutationDebounceTimer) return;
      feedMutationDebounceTimer = setTimeout(() => {
        feedMutationDebounceTimer = null;
        applyFeedFilters();
      }, 50);
    });
    feedObserver.observe(contentsEl, { childList: true, subtree: true });
  }

  function getCardVideoHref(card, prequeriedAnchors) {
    if (!card) return '';
    const anchors = prequeriedAnchors || (typeof card.querySelectorAll === 'function' ? card.querySelectorAll('a') : null);
    if (anchors) {
      let fallbackHref = '';
      for (let i = 0; i < anchors.length; i++) {
        const a = anchors[i];
        const href = a.getAttribute('href') || '';
        if (!href) continue;
        if (a.id === 'thumbnail' || a.id === 'video-title-link' || a.id === 'video-title') {
          return href;
        }
        if (!fallbackHref && (href.includes('/watch?v=') || href.includes('/shorts/'))) {
          fallbackHref = href;
        }
      }
      return fallbackHref;
    }
    if (typeof card.querySelector === 'function') {
      const linkEl = card.querySelector('a#thumbnail[href], a#video-title-link[href], a#video-title[href], a[href*="/watch?v="], a[href*="/shorts/"]');
      return linkEl ? (linkEl.getAttribute('href') || '') : '';
    }
    return '';
  }

  function getCardEvalState(card, currentHref) {
    let state = cardEvalCache.get(card);
    if (!state) {
      state = {
        href: currentHref || '',
        authorMeta: null,
        authorPending: false,
        isShort: undefined,
        isLive: undefined,
        isWatched: undefined,
        durationSec: undefined,
        searchText: undefined,
        filterKey: '',
        hidden: false,
        countedInVisible: false
      };
      cardEvalCache.set(card, state);
    } else if (currentHref && state.href && state.href !== currentHref) {
      // Polymer recycled this card element for a different video
      state.href = currentHref;
      state.authorMeta = null;
      state.authorPending = false;
      state.isShort = undefined;
      state.isLive = undefined;
      state.isWatched = undefined;
      state.durationSec = undefined;
      state.searchText = undefined;
      state.filterKey = '';
    } else if (currentHref && !state.href) {
      state.href = currentHref;
      state.filterKey = '';
    }
    return state;
  }

  function parseVideoDurationSeconds(card, currentHref) {
    if (!card || typeof card.querySelectorAll !== 'function') return -1;
    const href = currentHref !== undefined ? currentHref : getCardVideoHref(card);
    const state = getCardEvalState(card, href);
    if (typeof state.durationSec === 'number' && state.durationSec >= 0) {
      return state.durationSec;
    }

    const badges = card.querySelectorAll(DURATION_BADGE_SELECTOR);
    for (const badge of badges) {
      const raw = (badge.textContent || '').trim();
      if (DURATION_TIME_RE.test(raw)) {
        const parts = raw.split(':').map(p => parseInt(p.trim(), 10));
        if (parts.some(Number.isNaN)) continue;
        const sec = parts.length === 3
          ? parts[0] * 3600 + parts[1] * 60 + parts[2]
          : parts[0] * 60 + parts[1];
        state.durationSec = sec;
        return sec;
      }
    }
    return -1;
  }

  function isDefaultAuthorAnchor(a, card, rawHref) {
    if (a.id === 'avatar-link') return true;
    const hasChannelHref = Boolean(rawHref && (rawHref.includes('/@') || rawHref.includes('/channel/') || rawHref.includes('/c/') || rawHref.includes('/user/')));
    let cur = a.parentElement;
    while (cur && cur !== card) {
      const tag = cur.tagName;
      if (tag === 'YTD-CHANNEL-NAME' || tag === 'YT-DECORATED-AVATAR-VIEW-MODEL' || tag === 'YT-AVATAR-SHAPE') {
        return true;
      }
      if (cur.id === 'channel-name' || cur.id === 'avatar-container') {
        return true;
      }
      if (
        hasChannelHref &&
        (tag === 'YT-CONTENT-METADATA-VIEW-MODEL' ||
         tag === 'YT-LOCKUP-METADATA-VIEW-MODEL' ||
         tag === 'YT-AVATAR-STACK-VIEW-MODEL')
      ) {
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  }

  function getCardAuthorMetadata(card, currentHref, authorSelector, prequeriedAnchors) {
    if (!card || typeof card.querySelectorAll !== 'function') {
      return { handles: [], ids: [], names: [], rawParts: [] };
    }
    const href = currentHref !== undefined ? currentHref : getCardVideoHref(card, prequeriedAnchors);
    const state = getCardEvalState(card, href);
    if (state.authorMeta && !state.authorPending) {
      return state.authorMeta;
    }

    const handles = [];
    const ids = [];
    const names = [];
    const rawParts = [];
    const allAnchors = prequeriedAnchors || card.querySelectorAll('a');
    const useCustomMatcher = Boolean(authorSelector && authorSelector !== JOINED_SELECTORS.authorLinks);

    for (let i = 0; i < allAnchors.length; i++) {
      const link = allAnchors[i];
      const rawHref = (link.getAttribute('href') || '').replace(CONTROL_US_RE, '');
      const isAuthor = useCustomMatcher
        ? (typeof link.matches !== 'function' || link.matches(authorSelector))
        : isDefaultAuthorAnchor(link, card, rawHref);
      if (!isAuthor) continue;

      const rawText = (link.textContent || '').replace(CONTROL_US_RE, ' ').trim();
      if (rawText) rawParts.push(rawText);
      if (rawHref) rawParts.push(rawHref);

      const lowerHref = rawHref.toLowerCase();
      const text = rawText.toLowerCase();

      const handleMatch = lowerHref.match(CHANNEL_HANDLE_PATH_RE);
      if (handleMatch && handleMatch[1]) {
        handles.push(handleMatch[1]);
      }

      const idMatch = lowerHref.match(CHANNEL_ID_PATH_RE);
      if (idMatch && idMatch[1]) {
        ids.push(idMatch[1]);
      }

      if (text) {
        names.push(text);
      }
    }

    // Fallback for 2025/2026 yt-lockup-view-model non-anchor channel names inside metadata rows
    if (handles.length === 0 && ids.length === 0 && names.length === 0 && typeof card.querySelector === 'function') {
      const metaNameEl = card.querySelector('.yt-content-metadata-view-model__metadata-row span, .ytContentMetadataViewModelMetadataRow span, ytd-channel-name #text');
      const fallbackText = (metaNameEl?.textContent || '').replace(CONTROL_US_RE, ' ').trim();
      if (fallbackText && !/^\d[\d.,KMB萬億]*\s*(views|次觀看|觀看次數)|ago$|前$/i.test(fallbackText)) {
        rawParts.push(fallbackText);
        names.push(fallbackText.toLowerCase());
      }
    }

    const meta = { handles, ids, names, rawParts };
    if (handles.length > 0 || ids.length > 0 || names.length > 0) {
      state.authorMeta = meta;
      state.authorPending = false;
    }
    return meta;
  }

  function syncGridRowVisibility(row) {
    if (!row) return;
    let childCards = null;
    if (row.children && row.children.length > 0) {
      const rowContainer = (row.children.length === 1 && row.children[0].id === 'contents' && row.children[0].children)
        ? row.children[0]
        : row;
      let allDirectCards = rowContainer.children.length > 0;
      for (let i = 0; i < rowContainer.children.length; i++) {
        const tag = rowContainer.children[i].tagName;
        if (tag !== 'YTD-RICH-ITEM-RENDERER' && tag !== 'YTD-GRID-VIDEO-RENDERER') {
          allDirectCards = false;
          break;
        }
      }
      if (allDirectCards) {
        childCards = rowContainer.children;
      }
    }
    if (!childCards) {
      if (typeof row.querySelectorAll !== 'function') return;
      childCards = row.querySelectorAll(YT_DOM_SELECTORS.videoCards.join(', '));
    }
    if (!childCards || childCards.length === 0) {
      row.classList.remove('yt-org-empty-row');
      return;
    }
    let allHidden = true;
    for (let i = 0; i < childCards.length; i++) {
      if (!childCards[i].classList.contains('yt-org-card-hidden')) {
        allHidden = false;
        break;
      }
    }
    row.classList.toggle('yt-org-empty-row', allHidden);
  }

  function ensureCachedFeedFilterSets() {
    const selKey = selectedFilterFolderIds.size === 0
      ? ''
      : (selectedFilterFolderIds.size === 1 ? selectedFilterFolderIds.values().next().value : Array.from(selectedFilterFolderIds).sort().join(','));
    const muteKey = mutedFilterFolderIds.size === 0
      ? ''
      : (mutedFilterFolderIds.size === 1 ? mutedFilterFolderIds.values().next().value : Array.from(mutedFilterFolderIds).sort().join(','));
    const filterSetKey = `${dataRevision}|${activeFilterFolderId}|${selKey}|${muteKey}`;

    if (cachedFeedFilterSets.key === filterSetKey) {
      return cachedFeedFilterSets;
    }

    const allowedIds = new Set();
    const allowedHandles = new Set();
    const allowedNames = new Set();
    const categorizedIds = new Set();
    const categorizedHandles = new Set();
    const categorizedNames = new Set();

    const activeFolders = [];
    let filterUncategorized = false;
    if (selectedFilterFolderIds.size > 0) {
      selectedFilterFolderIds.forEach(fid => {
        if (fid === 'uncategorized') {
          filterUncategorized = true;
          return;
        }
        const folder = cachedFolderById.get(fid);
        if (folder) activeFolders.push(folder);
      });
    } else if (activeFilterFolderId === 'uncategorized') {
      filterUncategorized = true;
    } else if (activeFilterFolderId !== 'all' && activeFilterFolderId !== 'multi') {
      const folder = cachedFolderById.get(activeFilterFolderId);
      if (folder) activeFolders.push(folder);
    }

    if (filterUncategorized) {
      cachedFolders.forEach(folder => {
        if (Array.isArray(folder.channels)) {
          folder.channels.forEach(chId => {
            const rawLower = String(chId).toLowerCase();
            categorizedIds.add(rawLower);
            if (rawLower.startsWith('@')) categorizedHandles.add(rawLower.slice(1));
            const ch = cachedChannels[chId] || cachedChannelByToken.get(rawLower);
            if (ch) {
              if (ch.id) categorizedIds.add(String(ch.id).toLowerCase());
              if (ch.handle) categorizedHandles.add(ch.handle.toLowerCase().replace(/^@/, ''));
              if (ch.name) categorizedNames.add(ch.name.toLowerCase().trim());
            }
          });
        }
      });
    }

    const isFiltering = activeFolders.length > 0 || filterUncategorized;
    if (activeFolders.length > 0) {
      activeFolders.forEach(folder => {
        if (Array.isArray(folder.channels)) {
          folder.channels.forEach(chId => {
            const rawLower = String(chId).toLowerCase();
            allowedIds.add(rawLower);
            if (rawLower.startsWith('@')) {
              allowedHandles.add(rawLower.slice(1));
            }
            const ch = cachedChannels[chId] || cachedChannelByToken.get(rawLower);
            if (ch) {
              if (ch.id) allowedIds.add(String(ch.id).toLowerCase());
              if (ch.handle) allowedHandles.add(ch.handle.toLowerCase().replace(/^@/, ''));
              if (ch.name) allowedNames.add(ch.name.toLowerCase().trim());
            }
          });
        }
      });
    }

    const mutedIds = new Set();
    const mutedHandles = new Set();
    const mutedNames = new Set();
    if (mutedFilterFolderIds.size > 0) {
      mutedFilterFolderIds.forEach(fid => {
        const f = cachedFolderById.get(fid);
        if (f && Array.isArray(f.channels)) {
          f.channels.forEach(chId => {
            const rawLower = String(chId).toLowerCase();
            mutedIds.add(rawLower);
            if (rawLower.startsWith('@')) {
              mutedHandles.add(rawLower.slice(1));
            }
            const ch = cachedChannels[chId] || cachedChannelByToken.get(rawLower);
            if (ch) {
              if (ch.id) mutedIds.add(String(ch.id).toLowerCase());
              if (ch.handle) mutedHandles.add(ch.handle.toLowerCase().replace(/^@/, ''));
              if (ch.name) mutedNames.add(ch.name.toLowerCase().trim());
            }
          });
        }
      });
    }

    cachedFeedFilterSets = {
      key: filterSetKey,
      isFiltering,
      filterUncategorized,
      allowedIds,
      allowedHandles,
      allowedNames,
      categorizedIds,
      categorizedHandles,
      categorizedNames,
      mutedIds,
      mutedHandles,
      mutedNames
    };
    return cachedFeedFilterSets;
  }

  function hasHiddenShelfAncestor(card) {
    let cur = card ? card.parentElement : null;
    while (cur && cur !== observedFeedContentsEl && cur !== lastAppliedFeedRoot) {
      if (cur.classList && cur.classList.contains('yt-org-hidden-shelf')) {
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  }

  function findParentGridRowFast(card, gridRowSelector) {
    const p = card ? card.parentElement : null;
    if (!p) return null;
    if (p.tagName === 'YTD-RICH-GRID-ROW') return p;
    if (p.id === 'contents' && p.parentElement && p.parentElement.tagName === 'YTD-RICH-GRID-ROW') {
      return p.parentElement;
    }
    return findClosestMatchingAncestor(card, gridRowSelector);
  }

  function evaluateSingleCard(card, ctx) {
    const {
      isFiltering,
      filterUncategorized,
      allowedIds,
      allowedHandles,
      allowedNames,
      categorizedIds,
      categorizedHandles,
      categorizedNames,
      hasMuted,
      mutedIds,
      mutedHandles,
      mutedNames,
      hideWatched,
      hideShorts,
      onlyLive,
      durationFilter,
      searchQuery,
      authorSelector,
      fullFilterStateKey,
      allFiltersInactive
    } = ctx;

    // Hidden shelf isolation: inspect parentElement ancestor ONLY (never card itself)
    const inHiddenShelf = hasHiddenShelfAncestor(card);
    const existingState = cardEvalCache.get(card);
    const wasCounted = existingState ? Boolean(existingState.countedInVisible) : false;

    if (inHiddenShelf) {
      const state = existingState || getCardEvalState(card, '');
      card.classList.add('yt-org-card-hidden');
      state.filterKey = '';
      state.hidden = true;
      state.countedInVisible = false;
      return { wasCounted, nowCounted: false, visibilityChanged: wasCounted !== false };
    }

    const anchors = (!existingState || existingState.authorPending || existingState.filterKey !== fullFilterStateKey) &&
      typeof card.querySelectorAll === 'function'
      ? card.querySelectorAll('a')
      : null;
    const currentHref = anchors ? getCardVideoHref(card, anchors) : getCardVideoHref(card);
    const state = getCardEvalState(card, currentHref);

    if (allFiltersInactive) {
      card.classList.remove(
        'yt-org-hidden',
        'yt-org-hidden-card',
        'yt-org-card-hidden',
        'yt-org-hidden-watched',
        'yt-org-hidden-shorts',
        'yt-org-hidden-nonlive',
        'yt-org-hidden-live',
        'yt-org-hidden-duration',
        'yt-org-hidden-search'
      );
      state.authorPending = false;
      state.filterKey = fullFilterStateKey;
      state.hidden = false;
      state.countedInVisible = true;
      return { wasCounted, nowCounted: true, visibilityChanged: wasCounted !== true };
    }

    if (state.filterKey === fullFilterStateKey && !state.authorPending) {
      const nowCounted = !state.hidden;
      state.countedInVisible = nowCounted;
      return { wasCounted, nowCounted, visibilityChanged: wasCounted !== nowCounted };
    }

    // 1. Hide Watched Check (cached, ignore 0% width recycled progress bars)
    let isHiddenWatched = false;
    if (hideWatched) {
      if (state.isWatched === undefined) {
        const progEl = card.querySelector(
          'ytd-thumbnail-overlay-resume-playback-renderer #progress, ytd-thumbnail-overlay-resume-playback-renderer, #progress, [class*="resume-playback"], yt-thumbnail-overlay-progress-bar-view-model .ytThumbnailOverlayProgressBarHostWatchedProgressBarSegment, yt-thumbnail-overlay-progress-bar-view-model'
        );
        let watched = false;
        if (progEl) {
          const wAttr = progEl.style && progEl.style.width ? String(progEl.style.width).trim() : '';
          if (wAttr) {
            watched = parseFloat(wAttr) > 0;
          } else {
            const innerBar = progEl.querySelector ? progEl.querySelector('#progress, [style*="width"]') : null;
            const innerW = innerBar && innerBar.style && innerBar.style.width ? String(innerBar.style.width).trim() : '';
            watched = innerW ? parseFloat(innerW) > 0 : true;
          }
        }
        state.isWatched = watched;
      }
      isHiddenWatched = state.isWatched;
    }
    card.classList.toggle('yt-org-hidden-watched', isHiddenWatched);

    // 2. Hide Shorts Check (cached)
    let isHiddenShorts = false;
    if (hideShorts) {
      if (state.isShort === undefined) {
        state.isShort = Boolean(
          card.querySelector('a[href*="/shorts/"], yt-thumbnail-overlay-badge-view-model [aria-label*="Shorts"], yt-icon[type="shorts"]') ||
          (typeof card.closest === 'function' && card.closest('ytd-rich-shelf-renderer[is-shorts], ytd-reel-shelf-renderer'))
        );
      }
      isHiddenShorts = state.isShort;
    }
    card.classList.toggle('yt-org-hidden-shorts', isHiddenShorts);

    // 3. Only Live Check (cached, word-boundary & multi-locale safe)
    let isHiddenNonLive = false;
    if (onlyLive) {
      if (state.isLive === undefined) {
        let isLiveCard = false;
        if (card.querySelector('.badge-style-type-live-now, .badge-shape--thumbnail-live, .yt-badge-shape--live, [overlay-style="LIVE"], [badge-style="BADGE_STYLE_TYPE_LIVE_NOW"], [aria-label*="直播"], [aria-label*="ライブ"], [aria-label*="라이브"], [aria-label*="EN DIRECT" i], [aria-label*="EN VIVO" i]')) {
          isLiveCard = true;
        } else {
          const ariaLive = card.querySelector('[aria-label*="LIVE" i]');
          if (ariaLive && /\bLIVE\b/i.test(ariaLive.getAttribute('aria-label') || '')) {
            isLiveCard = true;
          }
        }
        if (!isLiveCard) {
          const liveBadges = card.querySelectorAll('.badge, ytd-badge-supported-renderer, .yt-badge, yt-thumbnail-badge-view-model, yt-thumbnail-overlay-badge-view-model');
          for (let i = 0; i < liveBadges.length; i++) {
            const t = (liveBadges[i].textContent || '').trim();
            if (/\bLIVE\b/i.test(t) || t.includes('直播') || t.includes('ライブ') || t.includes('라이브') || /EN DIRECT|EN VIVO/i.test(t)) {
              isLiveCard = true;
              break;
            }
          }
        }
        state.isLive = isLiveCard;
      }
      isHiddenNonLive = !state.isLive;
    }
    card.classList.toggle('yt-org-hidden-nonlive', isHiddenNonLive);

    // 4. Folder Channel Filter & Focus Mute Check + Pending-Author Guard
    let authorMeta = null;
    let matchedMute = false;
    let matchedAllowed = false;
    let isAuthorPending = false;

    if (hasMuted || isFiltering) {
      authorMeta = getCardAuthorMetadata(card, currentHref, authorSelector, anchors);
      const hasAnyAuthorSignal =
        authorMeta.handles.length > 0 ||
        authorMeta.ids.length > 0 ||
        authorMeta.names.length > 0;

      if (!hasAnyAuthorSignal) {
        isAuthorPending = true;
      } else {
        if (hasMuted) {
          matchedMute =
            authorMeta.handles.some(h => mutedHandles.has(h)) ||
            authorMeta.ids.some(cid => mutedIds.has(cid)) ||
            authorMeta.names.some(text => mutedNames.has(text));
        }
        if (!matchedMute && isFiltering) {
          matchedAllowed =
            authorMeta.handles.some(h => allowedHandles.has(h)) ||
            authorMeta.ids.some(cid => allowedIds.has(cid)) ||
            authorMeta.names.some(text => allowedNames.has(text));
          if (!matchedAllowed && filterUncategorized) {
            const inAnyFolder =
              authorMeta.handles.some(h => categorizedHandles.has(h)) ||
              authorMeta.ids.some(cid => categorizedIds.has(cid)) ||
              authorMeta.names.some(text => categorizedNames.has(text));
            matchedAllowed = !inAnyFolder;
          }
        }
      }
    }

    if (isAuthorPending) {
      card.classList.add('yt-org-hidden', 'yt-org-card-hidden');
      state.authorPending = true;
      // Do NOT stamp state.filterKey so late Polymer hydration re-evaluates this card
      state.hidden = true;
      state.countedInVisible = false;
      return { wasCounted, nowCounted: false, visibilityChanged: wasCounted !== false };
    }

    state.authorPending = false;
    const isHiddenFolder = matchedMute || (isFiltering && !matchedAllowed);
    card.classList.toggle('yt-org-hidden', isHiddenFolder);

    // 5a. Duration Filter Check
    let isHiddenDuration = false;
    if (durationFilter !== 'all') {
      const durationSec = parseVideoDurationSeconds(card, currentHref);
      let isDurationMatch = false;
      if (durationFilter === 'short') {
        isDurationMatch = durationSec >= 0 && durationSec < 300;
      } else if (durationFilter === 'medium') {
        isDurationMatch = durationSec >= 300 && durationSec <= 1200;
      } else if (durationFilter === 'long') {
        isDurationMatch = durationSec > 1200;
      }
      isHiddenDuration = !isDurationMatch;
    }
    card.classList.toggle('yt-org-hidden-duration', isHiddenDuration);

    // 5b. In-Feed Search Filter Check
    let isHiddenSearch = false;
    if (searchQuery.length > 0) {
      let searchText = state.searchText || '';
      if (!searchText) {
        const titleEl = card.querySelector('#video-title, #video-title-link, h3 a, .yt-lockup-metadata-view-model__title');
        const titleText = (titleEl?.textContent || titleEl?.getAttribute?.('title') || '').trim();
        if (!authorMeta) {
          authorMeta = getCardAuthorMetadata(card, currentHref, authorSelector, anchors);
        }
        searchText = `${titleText} ${authorMeta.rawParts.join(' ')}`.toLowerCase();
        if (searchText.trim()) {
          state.searchText = searchText;
        }
      }
      isHiddenSearch = !searchText.includes(searchQuery);
    }
    card.classList.toggle('yt-org-hidden-search', isHiddenSearch);

    const nowHidden =
      isHiddenFolder ||
      isHiddenWatched ||
      isHiddenShorts ||
      isHiddenNonLive ||
      isHiddenDuration ||
      isHiddenSearch ||
      card.classList.contains('yt-org-hidden-card') ||
      card.classList.contains('yt-org-hidden-live');

    card.classList.toggle('yt-org-card-hidden', nowHidden);
    state.filterKey = fullFilterStateKey;
    state.hidden = nowHidden;
    const nowCounted = !nowHidden;
    state.countedInVisible = nowCounted;
    return { wasCounted, nowCounted, visibilityChanged: wasCounted !== nowCounted };
  }

  function runApplyFeedFiltersNow(options) {
    const forceFull = Boolean(options && options.forceFull);
    const feedRoot = getActiveSubscriptionsFeedRoot() || document;
    const filterSets = ensureCachedFeedFilterSets();
    const {
      isFiltering,
      filterUncategorized,
      allowedIds,
      allowedHandles,
      allowedNames,
      categorizedIds,
      categorizedHandles,
      categorizedNames,
      mutedIds,
      mutedHandles,
      mutedNames
    } = filterSets;

    const hideWatched = Boolean(cachedSettings.hideWatched);
    const hideShorts = Boolean(cachedSettings.hideShorts);
    const onlyLive = Boolean(cachedSettings.onlyLive);
    const hasMuted = mutedFilterFolderIds.size > 0;
    const allFiltersInactive = !isFiltering && !hasMuted &&
      !hideWatched && !hideShorts && !onlyLive &&
      feedDurationFilter === 'all' && !feedSearchQuery;

    const fullFilterStateKey = `${filterSets.key}|${hideWatched ? 1 : 0}|${hideShorts ? 1 : 0}|${onlyLive ? 1 : 0}|${feedDurationFilter}|${feedSearchQuery}`;
    const shouldHideAllShelves = isFiltering;
    const isShortsShelfEl = (shelf) => {
      if (!shelf) return false;
      const tag = shelf.tagName || '';
      if (tag === 'YTD-REEL-SHELF-RENDERER') return true;
      if (typeof shelf.matches === 'function' && shelf.matches('[is-shorts], ytd-reel-shelf-renderer')) return true;
      if (typeof shelf.querySelector === 'function' && shelf.querySelector('ytd-rich-shelf-renderer[is-shorts], ytd-reel-shelf-renderer, a[href*="/shorts/"]')) return true;
      return false;
    };
    const shouldHideShelf = (shelf) => shouldHideAllShelves || (hideShorts && isShortsShelfEl(shelf));
    const authorSelector = JOINED_SELECTORS.authorLinks;

    const evalCtx = {
      isFiltering,
      filterUncategorized,
      allowedIds,
      allowedHandles,
      allowedNames,
      categorizedIds,
      categorizedHandles,
      categorizedNames,
      hasMuted,
      mutedIds,
      mutedHandles,
      mutedNames,
      hideWatched,
      hideShorts,
      onlyLive,
      durationFilter: feedDurationFilter,
      searchQuery: feedSearchQuery,
      authorSelector,
      fullFilterStateKey,
      allFiltersInactive
    };

    const canRunIncremental =
      hasCompletedInitialFullPass &&
      !forceFull &&
      !needsVisibleRecount &&
      feedRoot === lastAppliedFeedRoot &&
      fullFilterStateKey === lastAppliedFilterStateKey;

    if (canRunIncremental) {
      const shelvesToProcess = Array.from(pendingShelfSections);
      pendingShelfSections.clear();
      const cardsToProcess = Array.from(pendingFeedCards);
      pendingFeedCards.clear();

      for (let i = 0; i < shelvesToProcess.length; i++) {
        const shelf = shelvesToProcess[i];
        if (!shelf || shelf.isConnected === false) continue;
        const wasHiddenShelf = shelf.classList.contains('yt-org-hidden-shelf');
        const hideThisShelf = shouldHideShelf(shelf);
        shelf.classList.toggle('yt-org-hidden-shelf', hideThisShelf);
        if (wasHiddenShelf !== hideThisShelf && typeof shelf.querySelectorAll === 'function') {
          const innerCards = shelf.querySelectorAll(JOINED_SELECTORS.videoCards);
          for (let j = 0; j < innerCards.length; j++) {
            cardsToProcess.push(innerCards[j]);
          }
        }
      }

      const dirtyRows = new Set();
      const seenCards = new Set();
      const gridRowSelector = JOINED_SELECTORS.gridRow;

      for (let i = 0; i < cardsToProcess.length; i++) {
        const card = cardsToProcess[i];
        if (!card || seenCards.has(card)) continue;
        seenCards.add(card);
        if (card.isConnected === false) continue;
        if (feedRoot !== document && typeof feedRoot.contains === 'function' && !feedRoot.contains(card)) {
          continue;
        }

        const hadState = cardEvalCache.has(card);
        const res = evaluateSingleCard(card, evalCtx);
        if (res.wasCounted && !res.nowCounted) {
          currentVisibleCardCount = Math.max(0, currentVisibleCardCount - 1);
        } else if (!res.wasCounted && res.nowCounted) {
          currentVisibleCardCount++;
        }

        if (res.visibilityChanged || !hadState) {
          const row = findParentGridRowFast(card, gridRowSelector);
          if (row) dirtyRows.add(row);
        }
      }

      dirtyRows.forEach(row => syncGridRowVisibility(row));

      if (allFiltersInactive) {
        teardownFeedPump();
      } else {
        onFeedFilterPassCompleted(currentVisibleCardCount, feedRoot);
      }
      handleFeedEmptyState(currentVisibleCardCount, isFiltering || hasMuted, feedRoot);
      return;
    }

    // Full pass (initial load, filter key change, forced refresh, or removed cards recount)
    pendingShelfSections.clear();
    pendingFeedCards.clear();
    continuationCacheDirty = true;

    const shelfSections = feedRoot.querySelectorAll(JOINED_SELECTORS.shelfSections);
    for (let i = 0; i < shelfSections.length; i++) {
      shelfSections[i].classList.toggle('yt-org-hidden-shelf', shouldHideShelf(shelfSections[i]));
    }

    const videoCards = feedRoot.querySelectorAll(JOINED_SELECTORS.videoCards);
    let visibleCardsCount = 0;
    for (let i = 0; i < videoCards.length; i++) {
      const res = evaluateSingleCard(videoCards[i], evalCtx);
      if (res.nowCounted) {
        visibleCardsCount++;
      }
    }

    const gridRows = feedRoot.querySelectorAll(JOINED_SELECTORS.gridRow);
    if (allFiltersInactive) {
      for (let i = 0; i < gridRows.length; i++) {
        gridRows[i].classList.remove('yt-org-empty-row');
      }
    } else {
      for (let i = 0; i < gridRows.length; i++) {
        syncGridRowVisibility(gridRows[i]);
      }
    }

    currentVisibleCardCount = visibleCardsCount;
    lastAppliedFilterStateKey = fullFilterStateKey;
    lastAppliedFeedRoot = feedRoot;
    hasCompletedInitialFullPass = true;
    needsVisibleRecount = false;

    if (allFiltersInactive) {
      teardownFeedPump();
    } else {
      onFeedFilterPassCompleted(currentVisibleCardCount, feedRoot);
    }
    handleFeedEmptyState(currentVisibleCardCount, isFiltering || hasMuted, feedRoot);
  }

  function applyFeedFilters(options) {
    if (options && options.forceFull) {
      pendingApplyFilterForce = true;
    }
    if (isApplyingFilter) {
      reapplyFilterAfterCurrent = true;
      return;
    }
    if (isFilterRafScheduled) {
      return;
    }
    isFilterRafScheduled = true;

    requestAnimationFrame(() => {
      isFilterRafScheduled = false;
      isApplyingFilter = true;
      const forceFull = pendingApplyFilterForce;
      pendingApplyFilterForce = false;
      try {
        runApplyFeedFiltersNow({ forceFull });
      } finally {
        isApplyingFilter = false;
        if (reapplyFilterAfterCurrent) {
          reapplyFilterAfterCurrent = false;
          applyFeedFilters();
        }
      }
    });
  }

  function getCachedEmptyStateEl() {
    if (cachedFeedEmptyStateEl && cachedFeedEmptyStateEl.isConnected !== false) {
      return cachedFeedEmptyStateEl;
    }
    cachedFeedEmptyStateEl = document.getElementById('yt-org-feed-empty-state');
    return cachedFeedEmptyStateEl;
  }

  function handleFeedEmptyState(visibleCount, hasFolderOrMuteFilter, feedRootOverride) {
    const isFiltered = hasFolderOrMuteFilter || cachedSettings.hideWatched || cachedSettings.hideShorts || cachedSettings.onlyLive || feedDurationFilter !== 'all' || Boolean(feedSearchQuery);

    if (isPumping && visibleCount === 0) {
      if (cachedFeedEmptyStateEl && cachedFeedEmptyStateEl.isConnected !== false) {
        cachedFeedEmptyStateEl.style.display = 'none';
      }
      return;
    }

    if (!isFiltered || visibleCount > 0) {
      if (cachedFeedEmptyStateEl && cachedFeedEmptyStateEl.isConnected !== false) {
        cachedFeedEmptyStateEl.style.display = 'none';
      }
      return;
    }

    const richGrid = (feedRootOverride && feedRootOverride !== document) ? feedRootOverride : getActiveSubscriptionsFeedRoot();
    if (!richGrid) return;

    let emptyEl = getCachedEmptyStateEl();
    if (isFiltered && visibleCount === 0) {
      if (!emptyEl) {
        emptyEl = document.createElement('div');
        emptyEl.id = 'yt-org-feed-empty-state';
        cachedFeedEmptyStateEl = emptyEl;
      }
      const statusEl = (cachedFeedPumpStatusEl && cachedFeedPumpStatusEl.isConnected !== false)
        ? cachedFeedPumpStatusEl
        : document.getElementById('yt-org-feed-pump-status');
      const contents = cachedFeedContentsEl || richGrid.querySelector('#contents');
      const targetParent = (statusEl && statusEl.parentNode) || (contents && contents.parentNode) || richGrid;
      if (statusEl && statusEl.parentNode === targetParent) {
        if (emptyEl.parentNode !== targetParent || statusEl.nextSibling !== emptyEl) {
          targetParent.insertBefore(emptyEl, statusEl.nextSibling);
        }
      } else if (contents && contents.parentNode === targetParent) {
        if (emptyEl.parentNode !== targetParent) {
          targetParent.insertBefore(emptyEl, contents.nextSibling);
        }
      } else if (emptyEl.parentNode !== targetParent) {
        targetParent.appendChild(emptyEl);
      }

      let emptyMsg = '目前沒有符合條件的最新影片，或已全部觀看。';
      if (selectedFilterFolderIds.size === 1) {
        const folder = cachedFolders.find(f => selectedFilterFolderIds.has(f.id));
        const display = getFolderDisplay(folder);
        emptyMsg = `${escapeHtml(display.icon)} <strong>「${escapeHtml(display.name)}」</strong> 目前沒有符合條件的最新影片，或已全部觀看。`;
      } else if (selectedFilterFolderIds.size > 1) {
        emptyMsg = `📁 目前所選的 <strong>${selectedFilterFolderIds.size} 個分組</strong> 中沒有符合條件的最新影片。`;
      } else if (activeFilterFolderId !== 'all' && activeFilterFolderId !== 'multi') {
        const folder = cachedFolders.find(f => f.id === activeFilterFolderId);
        const display = getFolderDisplay(folder);
        emptyMsg = `${escapeHtml(display.icon)} <strong>「${escapeHtml(display.name)}」</strong> 目前沒有符合條件的最新影片，或已全部觀看。`;
      } else if (cachedSettings.onlyLive) {
        emptyMsg = `🔴 目前訂閱頻道中尚無正在進行的直播節目。`;
      }

      const emptySignature = `${activeFilterFolderId}|${emptyMsg}`;
      if (emptyEl.dataset.emptySig !== emptySignature) {
        emptyEl.dataset.emptySig = emptySignature;
        emptyEl.innerHTML = `
          <div>${emptyMsg}</div>
          <button type="button" class="yt-org-empty-reset-btn" id="yt-org-empty-reset-btn">重設條件並檢視全部動態</button>
        `;
        const resetBtn = emptyEl.querySelector('#yt-org-empty-reset-btn');
        if (resetBtn) {
          resetBtn.addEventListener('click', resetAllFeedFilters);
        }
      }
      emptyEl.style.display = 'flex';
    }
  }

  // ---------------------------------------------------------------------------
  // Bottom-Aware Continuation Controller (Scroll Pump)
  // ---------------------------------------------------------------------------
  function isContinuationSpinnerActive(feedRoot, continuation) {
    const spinnerSelector = 'tp-yt-paper-spinner[active], tp-yt-paper-spinner-lite[active], yt-spinner, #spinner[active]';
    if (continuation && typeof continuation.querySelector === 'function') {
      const sp = continuation.querySelector(spinnerSelector);
      if (sp && !hasHiddenAncestor(sp)) return true;
    }
    if (feedRoot && typeof feedRoot.querySelector === 'function') {
      const sp = feedRoot.querySelector(spinnerSelector);
      if (sp && !hasHiddenAncestor(sp)) return true;
    }
    return false;
  }

  function ensurePumpStatusElement(feedRoot) {
    if (!feedRoot) return null;
    let statusEl = (cachedFeedPumpStatusEl && cachedFeedPumpStatusEl.isConnected !== false)
      ? cachedFeedPumpStatusEl
      : document.getElementById('yt-org-feed-pump-status');
    if (!statusEl) {
      statusEl = document.createElement('div');
      statusEl.id = 'yt-org-feed-pump-status';
      statusEl.className = 'yt-org-feed-pump-status';

      const textSpan = document.createElement('span');
      textSpan.id = 'yt-org-pump-status-text';
      textSpan.className = 'yt-org-pump-status-text';

      const actionsDiv = document.createElement('div');
      actionsDiv.className = 'yt-org-pump-status-actions';

      const pauseBtn = document.createElement('button');
      pauseBtn.type = 'button';
      pauseBtn.id = 'yt-org-pump-pause-btn';
      pauseBtn.className = 'yt-org-pump-btn yt-org-pump-btn-secondary';
      pauseBtn.textContent = '暫停掃描';
      pauseBtn.addEventListener('click', () => {
        pauseFeedPumpByUser();
      });

      const continueBtn = document.createElement('button');
      continueBtn.type = 'button';
      continueBtn.id = 'yt-org-pump-continue-btn';
      continueBtn.className = 'yt-org-pump-btn yt-org-pump-btn-primary';
      continueBtn.textContent = '繼續掃描更多';
      continueBtn.addEventListener('click', () => {
        startScrollWavePump('manual');
      });

      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.id = 'yt-org-pump-reset-btn';
      resetBtn.className = 'yt-org-pump-btn yt-org-pump-btn-secondary';
      resetBtn.textContent = '檢視全部動態';
      resetBtn.addEventListener('click', () => {
        resetAllFeedFilters();
      });

      actionsDiv.appendChild(pauseBtn);
      actionsDiv.appendChild(continueBtn);
      actionsDiv.appendChild(resetBtn);
      statusEl.appendChild(textSpan);
      statusEl.appendChild(actionsDiv);
      statusEl._pumpRefs = { textEl: textSpan, pauseBtn, continueBtn, resetBtn };
    }
    cachedFeedPumpStatusEl = statusEl;

    const emptyEl = (cachedFeedEmptyStateEl && cachedFeedEmptyStateEl.isConnected !== false) ? cachedFeedEmptyStateEl : null;
    const contents = (cachedFeedContentsEl && cachedFeedContentsEl.isConnected !== false)
      ? cachedFeedContentsEl
      : (typeof feedRoot.querySelector === 'function' ? feedRoot.querySelector('#contents') : null);
    const targetParent = (contents && contents.parentNode) ? contents.parentNode : feedRoot;
    if (emptyEl && emptyEl.parentNode === targetParent) {
      if (statusEl.parentNode !== targetParent || statusEl.nextSibling !== emptyEl) {
        targetParent.insertBefore(statusEl, emptyEl);
      }
    } else if (contents && contents.parentNode === targetParent) {
      if (statusEl.parentNode !== targetParent || contents.nextSibling !== statusEl) {
        targetParent.insertBefore(statusEl, contents.nextSibling);
      }
    } else if (statusEl.parentNode !== targetParent) {
      targetParent.appendChild(statusEl);
    }

    return statusEl;
  }

  function renderPumpStatusBar(feedRoot, visibleCount) {
    if (!window.location.pathname.startsWith('/feed/subscriptions') || !isAnyFeedFilterActive()) {
      const existing = cachedFeedPumpStatusEl || document.getElementById('yt-org-feed-pump-status');
      if (existing) existing.style.display = 'none';
      return;
    }

    const statusEl = ensurePumpStatusElement(feedRoot);
    if (!statusEl) return;
    statusEl.style.display = 'flex';

    const refs = statusEl._pumpRefs;
    const textEl = refs ? refs.textEl : statusEl.querySelector('#yt-org-pump-status-text');
    const pauseBtn = refs ? refs.pauseBtn : statusEl.querySelector('#yt-org-pump-pause-btn');
    const continueBtn = refs ? refs.continueBtn : statusEl.querySelector('#yt-org-pump-continue-btn');

    const countLabel = typeof visibleCount === 'number' ? visibleCount : currentVisibleCardCount;
    if (textEl) {
      if (isPumping) {
        textEl.textContent = `⏳ 正在掃描更多訂閱影片…（目前顯示 ${countLabel} 部）`;
      } else if (pumpUserPaused) {
        textEl.textContent = `⏸️ 已暫停自動掃描（目前顯示 ${countLabel} 部）`;
      } else if (pumpStatusState === 'stalled') {
        textEl.textContent = `⚠️ 暫時沒有載入更多影片（目前顯示 ${countLabel} 部）`;
      } else if (pumpStatusState === 'exhausted') {
        textEl.textContent = `✅ 已掃描至目前訂閱動態底部（共顯示 ${countLabel} 部）`;
      } else {
        textEl.textContent = `📺 目前顯示 ${countLabel} 部符合條件的影片`;
      }
    }

    if (pauseBtn) {
      pauseBtn.style.display = isPumping ? 'inline-flex' : 'none';
    }
    if (continueBtn) {
      continueBtn.style.display = (!isPumping && pumpStatusState !== 'exhausted') ? 'inline-flex' : 'none';
    }
  }

  function pauseFeedPumpByUser() {
    pumpUserPaused = true;
    pumpMode = 'idle';
    pumpInFlight = false;
    isPumping = false;
    pumpStatusState = 'paused';
    if (pumpTimer) {
      clearTimeout(pumpTimer);
      pumpTimer = null;
    }
    const feedRoot = getActiveSubscriptionsFeedRoot() || document;
    renderPumpStatusBar(feedRoot, currentVisibleCardCount);
    handleFeedEmptyState(currentVisibleCardCount, isFilteringOrMutedActive());
  }

  function isFilteringOrMutedActive() {
    return (
      selectedFilterFolderIds.size > 0 ||
      (activeFilterFolderId !== 'all' && activeFilterFolderId !== 'multi') ||
      mutedFilterFolderIds.size > 0
    );
  }

  function onFeedWindowScroll() {
    const curY = (typeof window.scrollY === 'number' ? window.scrollY : window.pageYOffset) || 0;
    isScrollingUp = curY < lastScrollY - 20;
    lastScrollY = curY;

    if (scrollFallbackRafPending) return;
    scrollFallbackRafPending = true;
    const scheduleCheck = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (fn) => setTimeout(fn, 16);
    scheduleCheck(() => {
      scrollFallbackRafPending = false;
      if (!window.location.pathname.startsWith('/feed/subscriptions')) return;
      if (!isAnyFeedFilterActive() || pumpUserPaused || isScrollingUp) return;
      const docEl = document.documentElement;
      const scrollHeight = docEl ? (docEl.scrollHeight || 0) : 0;
      const viewportBottom = ((typeof window.scrollY === 'number' ? window.scrollY : window.pageYOffset) || 0) + (window.innerHeight || 0);
      if (scrollHeight > 0 && viewportBottom >= scrollHeight - 800) {
        startScrollWavePump('scroll');
      }
    });
  }

  function ensureContinuationObservers(feedRoot, continuation) {
    if (typeof IntersectionObserver === 'function') {
      if (!continuationObserver) {
        continuationObserver = new IntersectionObserver((entries) => {
          if (!entries || !entries.length) return;
          for (let i = 0; i < entries.length; i++) {
            const entry = entries[i];
            if (entry && entry.isIntersecting && !hasHiddenAncestor(entry.target)) {
              startScrollWavePump('intersection');
              break;
            }
          }
        }, { root: null, rootMargin: '600px 0px', threshold: 0 });
      }
      if (continuation && observedContinuationEl !== continuation) {
        if (observedContinuationEl && typeof continuationObserver.unobserve === 'function') {
          try { continuationObserver.unobserve(observedContinuationEl); } catch (e) {}
        }
        observedContinuationEl = continuation;
        if (typeof continuationObserver.observe === 'function') {
          continuationObserver.observe(continuation);
        }
      } else if (!continuation && observedContinuationEl) {
        if (typeof continuationObserver.unobserve === 'function') {
          try { continuationObserver.unobserve(observedContinuationEl); } catch (e) {}
        }
        observedContinuationEl = null;
      }
    }

    if (!scrollFallbackBound) {
      window.addEventListener('scroll', onFeedWindowScroll, { passive: true });
      scrollFallbackBound = true;
    }
  }

  function teardownFeedPump() {
    if (pumpTimer) {
      clearTimeout(pumpTimer);
      pumpTimer = null;
    }
    if (continuationObserver) {
      try { continuationObserver.disconnect(); } catch (e) {}
      continuationObserver = null;
    }
    observedContinuationEl = null;
    if (scrollFallbackBound) {
      window.removeEventListener('scroll', onFeedWindowScroll);
      scrollFallbackBound = false;
    }
    isPumping = false;
    pumpMode = 'idle';
    pumpInFlight = false;
    pumpSpinnerWaitCount = 0;
    pumpStatusState = 'idle';
    const statusEl = (cachedFeedPumpStatusEl && cachedFeedPumpStatusEl.isConnected !== false)
      ? cachedFeedPumpStatusEl
      : document.getElementById('yt-org-feed-pump-status');
    if (statusEl) {
      statusEl.style.display = 'none';
    }
  }

  function triggerContinuationLoadNonHijacking(continuation) {
    const curY = (typeof window.scrollY === 'number' ? window.scrollY : window.pageYOffset) || 0;
    const curX = (typeof window.scrollX === 'number' ? window.scrollX : window.pageXOffset) || 0;

    if (typeof continuation.scrollIntoView === 'function' && (pumpMode === 'wave' || (pumpMode === 'initial' && curY < 120))) {
      try {
        continuation.scrollIntoView({ behavior: 'auto', block: 'end' });
        if (pumpMode === 'initial' && typeof window.scrollTo === 'function') {
          const restore = () => {
            try { window.scrollTo(curX, curY); } catch (err) {}
          };
          if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(restore);
          } else {
            restore();
          }
        }
      } catch (e) {}
    }

    if (typeof window.dispatchEvent === 'function' && typeof Event === 'function') {
      try {
        window.dispatchEvent(new Event('scroll'));
      } catch (e) {}
    }

    const docEl = document.documentElement;
    const scrollHeight = docEl ? (docEl.scrollHeight || 0) : 0;
    const nearBottom = scrollHeight > 0 && (curY + (window.innerHeight || 0)) >= scrollHeight - 900;
    if (nearBottom && !isScrollingUp && typeof window.scrollBy === 'function') {
      try {
        window.scrollBy(0, 1);
        window.scrollBy(0, -1);
      } catch (e) {}
    }
  }

  function schedulePumpWatchdog(feedRoot, delayMs) {
    if (pumpTimer) {
      clearTimeout(pumpTimer);
    }
    pumpTimer = setTimeout(() => {
      pumpTimer = null;
      if (!isPumping || pumpUserPaused || pumpMode === 'idle') return;
      if (!window.location.pathname.startsWith('/feed/subscriptions') || !isAnyFeedFilterActive()) {
        teardownFeedPump();
        return;
      }

      const activeRoot = getActiveSubscriptionsFeedRoot() || feedRoot || document;
      const continuation = findScopedContinuation(activeRoot);

      if (pumpInFlight && lastFeedBatchAddedAt > pumpInFlightStartedAt) {
        pumpInFlight = false;
        pumpConsecutiveStalls = 0;
        pumpSpinnerWaitCount = 0;
        applyFeedFilters();
        return;
      }

      if (isContinuationSpinnerActive(activeRoot, continuation)) {
        pumpSpinnerWaitCount++;
        if (pumpSpinnerWaitCount <= 8) {
          schedulePumpWatchdog(activeRoot, PUMP_INFLIGHT_WAIT_MS);
          return;
        }
      }

      // Zero new cards within timeout
      pumpInFlight = false;
      pumpSpinnerWaitCount = 0;
      pumpConsecutiveStalls++;
      if (pumpConsecutiveStalls >= PUMP_MAX_CONSECUTIVE_STALLS) {
        pumpMode = 'idle';
        isPumping = false;
        pumpExhausted = true;
        pumpStatusState = 'stalled';
        renderPumpStatusBar(activeRoot, currentVisibleCardCount);
        handleFeedEmptyState(currentVisibleCardCount, isFilteringOrMutedActive());
        return;
      }

      onFeedFilterPassCompleted(currentVisibleCardCount, activeRoot);
    }, delayMs);
  }

  function stepFeedPump(feedRoot, continuation) {
    if (pumpUserPaused || pumpMode === 'idle') return;
    if (!continuation) {
      pumpMode = 'idle';
      pumpInFlight = false;
      isPumping = false;
      pumpExhausted = true;
      pumpStatusState = 'exhausted';
      renderPumpStatusBar(feedRoot, currentVisibleCardCount);
      handleFeedEmptyState(currentVisibleCardCount, isFilteringOrMutedActive());
      return;
    }

    if (isContinuationSpinnerActive(feedRoot, continuation)) {
      isPumping = true;
      pumpStatusState = 'scanning';
      if (cachedFeedEmptyStateEl && cachedFeedEmptyStateEl.isConnected !== false) {
        cachedFeedEmptyStateEl.style.display = 'none';
      }
      renderPumpStatusBar(feedRoot, currentVisibleCardCount);
      schedulePumpWatchdog(feedRoot, PUMP_INFLIGHT_WAIT_MS);
      return;
    }

    if (pumpInFlight) {
      const elapsed = Date.now() - pumpInFlightStartedAt;
      if (elapsed < PUMP_INFLIGHT_WAIT_MS) {
        return;
      }
    }

    isPumping = true;
    pumpInFlight = true;
    pumpInFlightStartedAt = Date.now();
    pumpSpinnerWaitCount = 0;
    pumpBatchesSent++;
    pumpStatusState = 'scanning';

    if (cachedFeedEmptyStateEl && cachedFeedEmptyStateEl.isConnected !== false) {
      cachedFeedEmptyStateEl.style.display = 'none';
    }
    renderPumpStatusBar(feedRoot, currentVisibleCardCount);
    triggerContinuationLoadNonHijacking(continuation);
    schedulePumpWatchdog(feedRoot, PUMP_STALL_TIMEOUT_MS);
  }

  function startScrollWavePump(source) {
    if (!window.location.pathname.startsWith('/feed/subscriptions')) return;
    if (!isAnyFeedFilterActive()) return;
    if (source !== 'manual' && pumpUserPaused) return;

    if (source === 'manual') {
      pumpUserPaused = false;
      pumpExhausted = false;
      pumpInitialCapped = false;
      pumpConsecutiveStalls = 0;
      continuationCacheDirty = true;
    } else if (pumpExhausted) {
      return;
    }

    const feedRoot = getActiveSubscriptionsFeedRoot() || document;
    const continuation = findScopedContinuation(feedRoot);

    if (!continuation) {
      pumpMode = 'idle';
      pumpInFlight = false;
      isPumping = false;
      pumpExhausted = true;
      pumpStatusState = 'exhausted';
      renderPumpStatusBar(feedRoot, currentVisibleCardCount);
      return;
    }

    if (pumpMode === 'idle') {
      pumpMode = 'wave';
      pumpTargetVisible = currentVisibleCardCount + SCROLL_WAVE_ADD_VISIBLE;
      pumpMaxBatches = SCROLL_WAVE_MAX_BATCHES;
      pumpBatchesSent = 0;
      pumpConsecutiveStalls = 0;
      pumpSpinnerWaitCount = 0;
      pumpStatusState = 'scanning';
      isPumping = true;
      stepFeedPump(feedRoot, continuation);
    } else if (source === 'manual' && !pumpInFlight) {
      stepFeedPump(feedRoot, continuation);
    }
  }

  function onFeedFilterPassCompleted(visibleCount, feedRoot) {
    if (!window.location.pathname.startsWith('/feed/subscriptions') || !isAnyFeedFilterActive()) {
      teardownFeedPump();
      return;
    }

    const selTokens = Array.from(selectedFilterFolderIds).sort().join(',');
    const muteTokens = Array.from(mutedFilterFolderIds).sort().join(',');
    const currentKey = `${activeFilterFolderId}_${selTokens}_${muteTokens}_${cachedSettings.hideShorts}_${cachedSettings.hideWatched}_${cachedSettings.onlyLive}_${feedDurationFilter}_${feedSearchQuery}`;

    if (lastPumpKey !== currentKey) {
      lastPumpKey = currentKey;
      lastPumpedFolderId = activeFilterFolderId;
      lastScrollY = (typeof window.scrollY === 'number' ? window.scrollY : window.pageYOffset) || 0;
      isScrollingUp = false;
      pumpBatchesSent = 0;
      pumpConsecutiveStalls = 0;
      pumpSpinnerWaitCount = 0;
      pumpUserPaused = false;
      pumpExhausted = false;
      pumpInitialCapped = false;
      pumpInFlight = false;
      pumpMode = 'idle';
      isPumping = false;
      pumpStatusState = 'idle';
      if (pumpTimer) {
        clearTimeout(pumpTimer);
        pumpTimer = null;
      }
    }

    const activeRoot = feedRoot || getActiveSubscriptionsFeedRoot() || document;
    const continuation = findScopedContinuation(activeRoot);
    ensureContinuationObservers(activeRoot, continuation);

    if (pumpUserPaused) {
      isPumping = false;
      pumpMode = 'idle';
      pumpStatusState = 'paused';
      renderPumpStatusBar(activeRoot, visibleCount);
      return;
    }

    if (pumpInFlight && lastFeedBatchAddedAt > pumpInFlightStartedAt) {
      pumpInFlight = false;
      pumpConsecutiveStalls = 0;
      pumpSpinnerWaitCount = 0;
      if (pumpTimer) {
        clearTimeout(pumpTimer);
        pumpTimer = null;
      }
    }

    if (pumpMode === 'idle') {
      if (visibleCount < INITIAL_FILL_TARGET_VISIBLE && !pumpExhausted && !pumpInitialCapped && continuation) {
        pumpMode = 'initial';
        pumpTargetVisible = INITIAL_FILL_TARGET_VISIBLE;
        pumpMaxBatches = INITIAL_FILL_MAX_BATCHES;
        pumpBatchesSent = 0;
        pumpConsecutiveStalls = 0;
        pumpSpinnerWaitCount = 0;
        pumpStatusState = 'scanning';
      } else {
        isPumping = false;
        if (!continuation && visibleCount < INITIAL_FILL_TARGET_VISIBLE) {
          pumpExhausted = true;
          pumpStatusState = 'exhausted';
        } else if (pumpStatusState !== 'stalled' && pumpStatusState !== 'exhausted') {
          pumpStatusState = 'target_reached';
        }
        renderPumpStatusBar(activeRoot, visibleCount);
        return;
      }
    }

    // Active 'initial' or 'wave' mode
    if (visibleCount >= pumpTargetVisible) {
      pumpMode = 'idle';
      pumpInFlight = false;
      isPumping = false;
      pumpStatusState = 'target_reached';
      if (pumpTimer) {
        clearTimeout(pumpTimer);
        pumpTimer = null;
      }
      renderPumpStatusBar(activeRoot, visibleCount);
      return;
    }

    if (pumpBatchesSent >= pumpMaxBatches) {
      pumpMode = 'idle';
      pumpInFlight = false;
      isPumping = false;
      pumpInitialCapped = true;
      pumpStatusState = 'target_reached';
      if (pumpTimer) {
        clearTimeout(pumpTimer);
        pumpTimer = null;
      }
      renderPumpStatusBar(activeRoot, visibleCount);
      handleFeedEmptyState(visibleCount, isFilteringOrMutedActive());
      return;
    }

    if (!continuation) {
      pumpMode = 'idle';
      pumpInFlight = false;
      isPumping = false;
      pumpExhausted = true;
      pumpStatusState = 'exhausted';
      if (pumpTimer) {
        clearTimeout(pumpTimer);
        pumpTimer = null;
      }
      renderPumpStatusBar(activeRoot, visibleCount);
      handleFeedEmptyState(visibleCount, isFilteringOrMutedActive());
      return;
    }

    stepFeedPump(activeRoot, continuation);
  }

  // ---------------------------------------------------------------------------
  // Keyboard Shortcuts (Alt + 0~9)
  // ---------------------------------------------------------------------------
  let shortcutsInitialized = false;
  function setupKeyboardShortcuts() {
    if (shortcutsInitialized) return;
    shortcutsInitialized = true;

    document.addEventListener('keydown', (e) => {
      if (!window.location.pathname.startsWith('/feed/subscriptions')) return;
      if (cachedSettings && cachedSettings.showFeedFilter === false) return;

      const activeEl = document.activeElement;
      if (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'SELECT' || activeEl.isContentEditable)) {
        return;
      }

      if (e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey) {
        const codeMatch = typeof e.code === 'string' ? e.code.match(/^Digit([0-9])$/) : null;
        const digit = codeMatch ? codeMatch[1] : e.key;
        if (digit === '0') {
          e.preventDefault();
          selectedFilterFolderIds.clear();
          activeFilterFolderId = 'all';
          persistFeedFilterFolderState();
          updateSidebarActiveClassesInPlace();
          updateFeedFilterChipsUI();
          applyFeedFilters();
          showToast('快捷鍵 Alt+0：切換至【全部動態】');
          return;
        }

        const num = parseInt(digit, 10);
        if (num >= 1 && num <= 9) {
          e.preventDefault();
          const folderIdx = num - 1;
          if (cachedFolders && cachedFolders[folderIdx]) {
            const folder = cachedFolders[folderIdx];
            const display = getFolderDisplay(folder);
            selectedFilterFolderIds.clear();
            selectedFilterFolderIds.add(folder.id);
            mutedFilterFolderIds.delete(folder.id);
            activeFilterFolderId = folder.id;
            persistFeedFilterFolderState();
            updateSidebarActiveClassesInPlace();
            updateFeedFilterChipsUI();
            applyFeedFilters();
            showToast(`快捷鍵 Alt+${num}：切換至【${display.name}】`);
          }
        }
      }
    });
  }

  // ---------------------------------------------------------------------------
  // 3. Global Floating Dropdown Menu (immune to container overflow: hidden)
  // ---------------------------------------------------------------------------
  let floatingDropdownListenersBound = false;
  function getOrCreateFloatingDropdown() {
    if (globalFloatingDropdown && document.body.contains(globalFloatingDropdown)) {
      return globalFloatingDropdown;
    }
    const menu = document.createElement('div');
    menu.id = 'yt-org-global-floating-dropdown';
    menu.className = 'yt-org-floating-dropdown';
    document.body.appendChild(menu);
    globalFloatingDropdown = menu;

    if (!floatingDropdownListenersBound) {
      floatingDropdownListenersBound = true;
      document.addEventListener('click', (e) => {
        if (currentDropdownTriggerBtn && currentDropdownTriggerBtn.contains(e.target)) {
          return;
        }
        if (globalFloatingDropdown && !globalFloatingDropdown.contains(e.target)) {
          globalFloatingDropdown.classList.remove('show');
        }
      });

      window.addEventListener('scroll', (e) => {
        if (globalFloatingDropdown && globalFloatingDropdown.classList.contains('show')) {
          if (e && e.target && globalFloatingDropdown.contains && globalFloatingDropdown.contains(e.target)) {
            return; // Ignore scrolling inside the dropdown itself
          }
          globalFloatingDropdown.classList.remove('show');
        }
      }, { passive: true });

      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && globalFloatingDropdown && globalFloatingDropdown.classList.contains('show')) {
          globalFloatingDropdown.classList.remove('show');
        }
      });
    }

    return menu;
  }

  async function openChannelFolderDropdown(btn, channelInfo) {
    const dropdown = getOrCreateFloatingDropdown();
    // Toggle closed when re-clicking the same trigger button while open
    if (
      dropdown.classList.contains('show') &&
      currentDropdownTriggerBtn === btn &&
      currentDropdownChannelInfo &&
      (currentDropdownChannelInfo.id === channelInfo.id && currentDropdownChannelInfo.handle === channelInfo.handle)
    ) {
      dropdown.classList.remove('show');
      return;
    }

    currentDropdownChannelInfo = channelInfo;
    currentDropdownTriggerBtn = btn;

    const memberFolderIds = getCachedFolderIdsByChannel(channelInfo.id, channelInfo.handle);
    const safeChannelDisplayName = escapeHtml(channelInfo.name || channelInfo.handle);

    dropdown.innerHTML = `
      <div class="yt-org-dropdown-header">
        <span>選擇「${safeChannelDisplayName}」的分組</span>
        <button type="button" class="yt-org-dropdown-close-btn" id="yt-org-floating-dropdown-close" aria-label="關閉選單">關閉 ✕</button>
      </div>
      ${cachedFolders.length > 5 ? `
      <div class="yt-org-dropdown-search-wrap">
        <input type="search" class="yt-org-dropdown-quick-input" id="yt-org-dropdown-filter-input" placeholder="🔍 搜尋分組..." aria-label="搜尋分組" />
      </div>` : ''}
      <div class="yt-org-dropdown-quick-add">
        <input type="text" class="yt-org-dropdown-quick-input" id="yt-org-dropdown-quick-input" placeholder="➕ 快速建立新分組..." />
        <button type="button" class="yt-org-dropdown-quick-btn" id="yt-org-dropdown-quick-btn">建立</button>
      </div>
      <div class="yt-org-dropdown-list">
        ${cachedFolders.length === 0 ? `
          <div style="padding: 12px; text-align: center; font-size: 12px; opacity: 0.7;">尚未建立分組，請在上方輸入名稱新增！</div>
        ` : cachedFolders.map(folder => {
          const isChecked = memberFolderIds.includes(folder.id);
          const display = getFolderDisplay(folder);
          const safeFolderName = escapeHtml(display.name);
          return `
            <label class="yt-org-dropdown-item" data-folder-name="${escapeHtml((display.name || '').toLowerCase())}">
              <input type="checkbox" class="yt-org-floating-folder-checkbox" data-folder-id="${escapeHtml(folder.id)}" ${isChecked ? 'checked' : ''} />
              <span>${escapeHtml(display.icon)}</span>
              <span class="yt-org-dropdown-item-name">${safeFolderName}</span>
            </label>
          `;
        }).join('')}
      </div>
    `;

    // Viewport-aware positioning: flip upward if clipped at bottom & clamp to narrow screens
    const rect = btn.getBoundingClientRect();
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const dropdownWidth = Math.min(300, Math.max(220, vw - 20));
    dropdown.style.width = `${dropdownWidth}px`;
    dropdown.style.left = `${Math.max(10, Math.min(rect.left, vw - dropdownWidth - 10))}px`;
    dropdown.classList.add('show');
    const ddHeight = dropdown.offsetHeight || 280;
    const spaceBelow = vh - rect.bottom - 10;
    const top = (spaceBelow < ddHeight && rect.top > spaceBelow)
      ? Math.max(10, rect.top - ddHeight - 6)
      : Math.max(10, Math.min(rect.bottom + 6, vh - ddHeight - 10));
    dropdown.style.top = `${Math.round(top)}px`;

    dropdown.querySelector('#yt-org-floating-dropdown-close').onclick = () => {
      dropdown.classList.remove('show');
    };

    const filterInput = dropdown.querySelector('#yt-org-dropdown-filter-input');
    if (filterInput) {
      let ddFilterComposing = false;
      const runFilter = () => {
        const q = filterInput.value.trim().toLowerCase();
        dropdown.querySelectorAll('.yt-org-dropdown-item').forEach(item => {
          const fname = item.dataset.folderName || '';
          item.style.display = (!q || fname.includes(q)) ? '' : 'none';
        });
      };
      filterInput.addEventListener('keydown', (e) => e.stopPropagation());
      filterInput.addEventListener('keyup', (e) => e.stopPropagation());
      filterInput.addEventListener('keypress', (e) => e.stopPropagation());
      filterInput.addEventListener('compositionstart', () => { ddFilterComposing = true; });
      filterInput.addEventListener('compositionend', () => { ddFilterComposing = false; runFilter(); });
      filterInput.addEventListener('input', () => { if (!ddFilterComposing) runFilter(); });
    }

    const quickInput = dropdown.querySelector('#yt-org-dropdown-quick-input');
    const quickBtn = dropdown.querySelector('#yt-org-dropdown-quick-btn');
    const handleQuickAddFolder = async () => {
      const name = (quickInput?.value || '').trim();
      if (!name) return;
      try {
        const newFolder = await YTFolderStorage.addFolder({ name });
        if (newFolder && newFolder.id) {
          await YTFolderStorage.addChannelToFolder(newFolder.id, channelInfo);
          showToast(`已建立新分組「${name}」並已將此頻道加入！`);
          await loadData();
          injectSidebarSection();
          updateTaggerButtonAppearance(btn, channelInfo);
          currentDropdownTriggerBtn = null;
          openChannelFolderDropdown(btn, channelInfo);
        }
      } catch (err) {
        showToast('建立分組失敗，請重試');
      }
    };

    if (quickBtn) quickBtn.onclick = handleQuickAddFolder;
    if (quickInput) {
      quickInput.onkeydown = (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          if (e.isComposing || e.keyCode === 229) return;
          e.preventDefault();
          handleQuickAddFolder();
        } else if (e.key === 'Escape') {
          dropdown.classList.remove('show');
        }
      };
      quickInput.onkeyup = (e) => e.stopPropagation();
      quickInput.onkeypress = (e) => e.stopPropagation();
    }

    dropdown.querySelectorAll('.yt-org-floating-folder-checkbox').forEach(chk => {
      chk.onchange = async () => {
        const folderId = chk.dataset.folderId;
        chk.disabled = true;
        try {
          const added = await YTFolderStorage.toggleChannelInFolder(folderId, channelInfo);
          const folder = cachedFolderById.get(folderId);
          showToast(
            added ? `已將頻道加入「${folder?.name || ''}」` : `已自「${folder?.name || ''}」移除頻道`,
            !added && typeof YTFolderStorage.undoLastAction === 'function'
              ? {
                  undoLabel: '復原',
                  undoAction: async () => {
                    await YTFolderStorage.addChannelToFolder(folderId, channelInfo);
                    await loadData();
                    injectSidebarSection();
                    updateTaggerButtonAppearance(btn, channelInfo);
                    showToast(`已復原加入「${folder?.name || ''}」`);
                  }
                }
              : null
          );
          await loadData();
          injectSidebarSection();
          updateTaggerButtonAppearance(btn, channelInfo);
        } catch (err) {
          chk.checked = !chk.checked;
          showToast('更新分組失敗，請重試');
        } finally {
          chk.disabled = false;
        }
      };
    });
  }

  function getCachedFolderIdsByChannel(chId, chHandle) {
    const targetId = (chId || '').toLowerCase().trim();
    const targetHandle = (chHandle || '').toLowerCase().trim().replace(/^@/, '');
    if (!targetId && !targetHandle) return [];

    const byId = targetId ? cachedFolderIdsByToken.get(targetId) : undefined;
    const byHandle = targetHandle
      ? (cachedFolderIdsByToken.get(targetHandle) || cachedFolderIdsByToken.get('@' + targetHandle))
      : undefined;

    if (!byId && !byHandle) return [];
    if (byId && !byHandle) return byId.slice();
    if (!byId && byHandle) return byHandle.slice();
    if (byId === byHandle) return byId.slice();

    const merged = new Set(byId);
    for (const fid of byHandle) {
      merged.add(fid);
    }
    if (merged.size === byId.length) return byId.slice();
    return Array.from(merged).sort(
      (a, b) => (cachedFolderOrderMap.get(a) ?? 0) - (cachedFolderOrderMap.get(b) ?? 0)
    );
  }

  function getPageSubscriptionState() {
    const candidates = document.querySelectorAll(
      YT_DOM_SELECTORS.subscribeButtons.join(', ')
    );
    let subBtn = null;
    for (const btn of candidates) {
      // Isolate hidden DOM containers from SPA cache
      if (btn.closest('[hidden], ytd-browse[hidden], ytd-watch-flexy[hidden]')) continue;
      const rect = btn.getBoundingClientRect();
      if (rect.width > 0 || rect.height > 0) {
        subBtn = btn;
        break;
      }
    }
    if (!subBtn && candidates.length > 0) {
      for (const btn of candidates) {
        if (!btn.closest('[hidden], ytd-browse[hidden], ytd-watch-flexy[hidden]')) {
          subBtn = btn;
          break;
        }
      }
    }
    if (!subBtn) return 'UNKNOWN';

    const text = (subBtn.textContent || '').trim();
    const aria = (subBtn.getAttribute('aria-label') || '').trim();
    const combined = `${text} ${aria}`.toLowerCase();

    // Check for subscribed
    if (combined.includes('已訂閱') || combined.includes('subscribed') || subBtn.closest('[subscribed]') !== null) {
      return 'SUBSCRIBED';
    }

    // Check for unsubscribe button text before generic "subscribe"
    if (combined.includes('unsubscribe') || combined.includes('取消訂閱') || combined.includes('取消订阅')) {
      return 'SUBSCRIBED';
    }

    // Check for definitely unsubscribed ("訂閱" or "subscribe", but not "已訂閱" / "unsubscribe")
    if (combined.includes('訂閱') || combined.includes('订阅') || combined.includes('subscribe')) {
      return 'UNSUBSCRIBED';
    }

    return 'UNKNOWN';
  }

  async function updateTaggerButtonAppearance(btn, channelInfo) {
    if (!btn || !channelInfo) return;

    const memberFolderIds = getCachedFolderIdsByChannel(channelInfo.id, channelInfo.handle);
    const hasFolders = memberFolderIds.length > 0;
    btn.className = `yt-org-channel-tagger-btn ${hasFolders ? 'has-folders' : ''}`;
    let labelHtml = '<span>📁</span><span>加入分組</span>';
    if (hasFolders) {
      const first = cachedFolderById.get(memberFolderIds[0]);
      if (first) {
        const disp = getFolderDisplay(first);
        const suffix = memberFolderIds.length > 1 ? ` +${memberFolderIds.length - 1}` : '';
        labelHtml = `<span>${escapeHtml(disp.icon)}</span><span class="yt-org-tagger-label">${escapeHtml(disp.name)}${suffix}</span>`;
      } else {
        labelHtml = `<span>📁</span><span>已分組 (${memberFolderIds.length})</span>`;
      }
    }
    btn.innerHTML = `${labelHtml}<span style="font-size: 10px; margin-left: 2px;">▼</span>`;
  }

  // ---------------------------------------------------------------------------
  // 4. Channel Page & Video Watch Page Quick Tagger Button
  // ---------------------------------------------------------------------------
  const CHANNEL_TAGGER_SELECTORS = [
    '.ytFlexibleActionsViewModelAction',
    'yt-subscribe-button-view-model',
    'subscribe-button-view-model',
    '.page-header-view-model-wiz__page-header-actions',
    'yt-page-header-view-model .page-header-view-model-wiz__page-header-headline-info',
    'ytd-page-header-renderer #buttons',
    'ytd-c4-tabbed-header-renderer #subscribe-button',
    'ytd-subscribe-button-renderer',
    '#subscribe-button'
  ];

  const WATCH_TAGGER_SELECTORS = [
    'ytd-watch-metadata #owner #subscribe-button',
    '#owner #subscribe-button',
    'ytd-video-owner-renderer #subscribe-button',
    '#owner yt-subscribe-button-view-model',
    '#owner subscribe-button-view-model',
    '#owner ytd-subscribe-button-renderer',
    'ytd-watch-metadata #owner',
    '#owner'
  ];

  function isVisibleActionElement(el) {
    if (!el) return false;
    if (el.closest('[hidden], .skeleton-bg-color, [class*="skeleton"], ytd-browse[hidden], ytd-watch-flexy[hidden]')) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return false;
    return true;
  }

  function findFirstActionElement(selectors) {
    for (const sel of selectors) {
      const nodes = document.querySelectorAll(sel);
      for (const node of nodes) {
        if (isVisibleActionElement(node)) {
          return node;
        }
      }
    }
    return null;
  }

  function checkAndInjectChannelTagger() {
    const pathname = window.location.pathname;
    const isChannelPage = pathname.startsWith('/@') || pathname.startsWith('/channel/') || pathname.startsWith('/c/') || pathname.startsWith('/user/');
    const isWatchPage = pathname.startsWith('/watch');

    const existing = document.getElementById('yt-org-channel-tagger-wrapper');
    if (!isChannelPage && !isWatchPage) {
      if (existing) existing.remove();
      return;
    }

    // Fast-path: If tagger already exists and is visible for the current URL, avoid full DOM scans
    const currentUrlKey = `${pathname}${window.location.search}`;
    if (existing && existing.dataset.urlKey === currentUrlKey) {
      const existingRect = existing.getBoundingClientRect();
      if (existingRect.width > 0 && existingRect.height > 0) {
        const currentSubState = getPageSubscriptionState();
        if (existing.dataset.lastSubState !== currentSubState) {
          existing.dataset.lastSubState = currentSubState;
          const existingBtn = existing.querySelector('#yt-org-tagger-toggle-btn');
          const channelInfo = isChannelPage ? extractCurrentChannelInfo() : extractWatchPageChannelInfo();
          if (existingBtn && channelInfo) {
            updateTaggerButtonAppearance(existingBtn, channelInfo);
          }
        }
        return;
      }
    }

    let actionContainer = null;
    let channelInfo = null;

    if (isChannelPage) {
      actionContainer = findFirstActionElement(CHANNEL_TAGGER_SELECTORS);
      if (!actionContainer) return;
      channelInfo = extractCurrentChannelInfo();
    } else if (isWatchPage) {
      // Under video player on watch page
      actionContainer = findFirstActionElement(WATCH_TAGGER_SELECTORS);
      if (!actionContainer) return;
      channelInfo = extractWatchPageChannelInfo();
    }

    if (!channelInfo || (!channelInfo.id && !channelInfo.handle)) return;

    const channelKey = channelInfo.id || channelInfo.handle;

    if (existing) {
      const existingRect = existing.getBoundingClientRect();
      const isRenderedAndVisible = existing.dataset.channelKey === channelKey && (existingRect.width > 0 && existingRect.height > 0);
      if (isRenderedAndVisible) {
        existing.dataset.urlKey = currentUrlKey;
        const currentSubState = getPageSubscriptionState();
        if (existing.dataset.lastSubState !== currentSubState) {
          existing.dataset.lastSubState = currentSubState;
          const existingBtn = existing.querySelector('#yt-org-tagger-toggle-btn');
          if (existingBtn) {
            updateTaggerButtonAppearance(existingBtn, channelInfo);
          }
        }
        return;
      }
      // Stale or stuck in hidden skeleton -> remove and recreate cleanly
      if (globalFloatingDropdown && globalFloatingDropdown.classList.contains('show')) {
        globalFloatingDropdown.classList.remove('show');
      }
      existing.remove();
    }

    const wrapper = document.createElement('div');
    wrapper.id = 'yt-org-channel-tagger-wrapper';
    wrapper.className = 'yt-org-channel-tagger-container';
    wrapper.dataset.channelKey = channelKey;
    wrapper.dataset.urlKey = currentUrlKey;
    wrapper.dataset.lastSubState = getPageSubscriptionState();

    const btn = document.createElement('button');
    btn.id = 'yt-org-tagger-toggle-btn';
    updateTaggerButtonAppearance(btn, channelInfo);

    btn.onclick = (e) => {
      e.stopPropagation();
      openChannelFolderDropdown(btn, channelInfo);
    };

    wrapper.appendChild(btn);

    if (actionContainer.insertAdjacentElement) {
      actionContainer.insertAdjacentElement('afterend', wrapper);
    } else {
      actionContainer.parentNode.appendChild(wrapper);
    }
  }

  function extractCurrentChannelInfo() {
    let id = '';
    let handle = '';
    let name = '';
    let avatarUrl = '';

    const handleMatch = window.location.pathname.match(/^\/(@[^\/\?]+)/);
    if (handleMatch) {
      handle = handleMatch[1];
      // Resolve canonical ID from O(1) in-memory reverse index if known, avoiding stale <head> meta tag from previous SPA page
      if (cachedChannels) {
        const normH = handle.toLowerCase();
        const existing = cachedChannelByToken.get(normH) || cachedChannelByToken.get(normH.replace(/^@/, ''));
        if (existing && existing.id && existing.id.startsWith('UC')) {
          id = existing.id;
        }
      }
    }

    // Only query <head> meta tags if not already identifiable by @handle
    if (!handle) {
      const channelMeta = document.querySelector('meta[itemprop="channelId"]') ||
                          document.querySelector('meta[name="channelId"]');
      if (channelMeta) {
        id = channelMeta.getAttribute('content');
      }

      if (!id) {
        const canonicalLink = document.querySelector('link[rel="canonical"]');
        const m = canonicalLink?.getAttribute('href')?.match(/channel\/(UC[a-zA-Z0-9_-]{22})/);
        if (m) id = m[1];
      }
    }

    if (!id) {
      const idMatch = window.location.pathname.match(/^\/channel\/([^\/\?]+)/);
      if (idMatch) id = idMatch[1];
    }

    const activeBrowse = document.querySelector('ytd-browse:not([hidden])') || document;
    const titleEl = activeBrowse.querySelector('yt-page-header-view-model .page-header-view-model-wiz__page-header-title, yt-page-header-view-model h1, ytd-page-header-renderer h1, ytd-c4-tabbed-header-renderer #channel-name #text');
    if (titleEl) {
      name = titleEl.textContent?.trim() || '';
    } else {
      name = document.title.replace(' - YouTube', '').trim();
    }

    const avatarEl = activeBrowse.querySelector('yt-page-header-view-model img, ytd-c4-tabbed-header-renderer #avatar img, yt-page-header-renderer img');
    if (avatarEl) {
      avatarUrl = avatarEl.src || '';
    }

    if (!id && !handle) return null;
    const finalName = name || handle || id;
    if (typeof isSystemActionTitle === 'function' && (isSystemActionTitle(finalName) || isSystemActionTitle(handle) || isSystemActionTitle(id))) {
      return null;
    }
    return { id: id || handle, name: finalName, handle, avatarUrl };
  }

  function extractWatchPageChannelInfo() {
    const activeWatchRoot = document.querySelector('ytd-watch-flexy:not([hidden])') || document;
    const ownerEl = activeWatchRoot.querySelector('#owner, ytd-video-owner-renderer');

    let id = '';
    let handle = '';
    let name = '';
    let avatarUrl = '';

    // 1. Direct anchor inside owner
    if (ownerEl) {
      const linkEl = ownerEl.querySelector('a[href*="/@"], a[href*="/channel/"], #channel-name a');
      if (linkEl) {
        const href = linkEl.getAttribute('href') || '';
        const handleMatch = href.match(/\/@([^\/\?]+)/);
        if (handleMatch) {
          handle = `@${handleMatch[1]}`;
          if (cachedChannels) {
            const normH = handle.toLowerCase();
            const existing = cachedChannelByToken.get(normH) || cachedChannelByToken.get(normH.replace(/^@/, ''));
            if (existing && existing.id && existing.id.startsWith('UC')) {
              id = existing.id;
            }
          }
        }
        const idMatch = href.match(/\/channel\/([^\/\?]+)/);
        if (idMatch) {
          id = idMatch[1];
        }
        name = linkEl.textContent?.trim() || '';
      }
    }

    // 2. Only inspect <head> if neither id nor handle was discovered in owner DOM
    if (!id && !handle) {
      const headAuthorLink = document.querySelector('link[itemprop="url"][href*="/channel/"], link[rel="canonical"][href*="/channel/"]');
      if (headAuthorLink) {
        const href = headAuthorLink.getAttribute('href') || '';
        const idMatch = href.match(/\/channel\/([^\/\?]+)/);
        if (idMatch) {
          id = idMatch[1];
        }
      }

      if (!id) {
        const metaId = document.querySelector('meta[itemprop="channelId"]');
        if (metaId && metaId.getAttribute('content')) {
          id = metaId.getAttribute('content');
        }
      }
    }

    // 3. Channel name text
    if (!name) {
      const nameEl = ownerEl?.querySelector('#attributed-channel-name, #channel-name, ytd-channel-name') ||
                     document.querySelector('ytd-watch-metadata #owner #upload-info') ||
                     document.querySelector('link[itemprop="name"]');
      if (nameEl) {
        name = nameEl.getAttribute?.('content') || nameEl.textContent?.trim() || '';
        name = name.replace(/^「|」$/g, '').trim();
      }
    }

    // 4. Avatar image
    if (ownerEl) {
      const imgEl = ownerEl.querySelector('#avatar img, img');
      if (imgEl && imgEl.src) {
        avatarUrl = imgEl.src;
      }
    }
    if (!avatarUrl) {
      const headAvatar = activeWatchRoot.querySelector('#owner img, ytd-video-owner-renderer img');
      if (headAvatar && headAvatar.src) {
        avatarUrl = headAvatar.src;
      }
    }

    if (!id && !handle) return null;
    const finalWatchName = name || handle || id;
    if (typeof isSystemActionTitle === 'function' && (isSystemActionTitle(finalWatchName) || isSystemActionTitle(handle) || isSystemActionTitle(id))) {
      return null;
    }
    return { id: id || handle, name: finalWatchName, handle, avatarUrl };
  }

  // ---------------------------------------------------------------------------
  // 5. Channels Sync Banner on /feed/channels
  // ---------------------------------------------------------------------------
  function checkAndInjectChannelsSyncBanner() {
    if (!window.location.pathname.startsWith('/feed/channels')) {
      const existing = document.getElementById('yt-org-sync-banner');
      if (existing) existing.remove();
      return;
    }

    if (document.getElementById('yt-org-sync-banner')) return;

    const browse = document.querySelector('ytd-browse[page-subtype="channels"]') || document.querySelector('ytd-browse');
    if (!browse) return;

    const banner = document.createElement('div');
    banner.id = 'yt-org-sync-banner';
    banner.innerHTML = `
      <div>📁 <strong>YouTube 訂閱分組管理</strong>：在此頁面可一鍵掃描你的所有 YouTube 訂閱頻道並更新至擴充。</div>
      <button class="yt-org-sync-btn" id="yt-org-btn-sync-action">
        <span>📥 一鍵同步所有已訂閱頻道</span>
      </button>
    `;

    browse.prepend(banner);

    banner.querySelector('#yt-org-btn-sync-action').addEventListener('click', async () => {
      const syncBtn = banner.querySelector('#yt-org-btn-sync-action');
      if (!syncBtn || syncBtn.disabled) return;
      const originalHtml = syncBtn.innerHTML;
      syncBtn.disabled = true;
      syncBtn.innerHTML = '<span>⏳ 同步中...</span>';

      try {
        if (typeof YTFolderStorage !== 'undefined') {
          await YTFolderStorage.seedDefaultFolderKeywordsIfEmpty?.();
        }

        let subsData = null;
        if (typeof YTSubscriptionService !== 'undefined' && typeof YTSubscriptionService.fetchSubscribedChannels === 'function') {
          subsData = await YTSubscriptionService.fetchSubscribedChannels(true);
        }

        let discovered = Array.isArray(subsData?.channelsList) && subsData.channelsList.length > 0
          ? subsData.channelsList
          : [];

        if (discovered.length === 0) {
          const channelNodes = document.querySelectorAll('ytd-channel-renderer, yt-lockup-view-model');
          const domDiscovered = [];
          channelNodes.forEach(node => {
            const link = node.querySelector('a#main-link, a[href*="/@"], a[href*="/channel/"]');
            if (!link) return;
            const href = link.getAttribute('href') || '';
            let id = '';
            let handle = '';
            const hMatch = href.match(/\/@([^\/\?]+)/);
            if (hMatch) handle = `@${hMatch[1]}`;
            const idMatch = href.match(/\/channel\/([^\/\?]+)/);
            if (idMatch) id = idMatch[1];

            const title = node.querySelector('#channel-title #text, #channel-title, yt-lockup-metadata-view-model h3, h3, #title')?.textContent?.trim() || link.getAttribute('title') || '';
            const img = node.querySelector('#avatar img, yt-avatar-shape img, img')?.src || '';

            if (id || handle) {
              const finalNodeName = title || handle || id;
              if (typeof isSystemActionTitle === 'function' && (isSystemActionTitle(finalNodeName) || isSystemActionTitle(handle) || isSystemActionTitle(id))) {
                return;
              }
              domDiscovered.push({
                id: id || handle,
                name: finalNodeName,
                handle,
                avatarUrl: img,
                isSubscribed: true
              });
            }
          });
          discovered = domDiscovered;
        }

        if (discovered.length > 0) {
          const res = await YTFolderStorage.enrichChannelsMetadata(discovered, { onlyUncategorized: true });
          await loadData();
          injectSidebarSection();
          const newCount = res?.newChannelsCount ?? 0;
          const autoCatCount = res?.autoCategorizedCount ?? 0;
          const partialNote = subsData?.isComplete === false ? '（部分分頁未完整，建議稍後再試）' : '';
          showToast(`已成功同步 ${discovered.length} 個訂閱頻道！(新增 ${newCount} 個，自動歸類 ${autoCatCount} 個)${partialNote}`);
        } else {
          showToast(subsData?.diagnosticHint || '未能偵測到訂閱頻道，請確認已登入 YouTube 或向下滾動後再試！');
        }
      } catch (err) {
        showToast(`同步訂閱失敗：${err?.message || '未知錯誤'}`);
      } finally {
        syncBtn.disabled = false;
        syncBtn.innerHTML = originalHtml;
      }
    });
  }

  // ---------------------------------------------------------------------------
  // 6. Automatic Unsubscribe Synchronization
  // When a user unsubscribes anywhere on YouTube (Channel page, Watch page,
  // /feed/channels, or native confirm dialog), synchronously remove the channel
  // from all folders, update the tagger button, and refresh sidebar/filters.
  // ---------------------------------------------------------------------------
  function isChannelPagePath(pathname) {
    return pathname.startsWith('/@') || pathname.startsWith('/channel/') || pathname.startsWith('/c/') || pathname.startsWith('/user/');
  }

  let lastSubscribeActionContext = null;

  // Track clicks on subscribe/unsubscribe action buttons and popup menus
  document.addEventListener('click', (e) => {
    const subTarget = e.target.closest(
      'yt-subscribe-button-view-model, subscribe-button-view-model, #subscribe-button, ytd-subscribe-button-renderer, button[aria-label*="訂閱"], button[aria-label*="订阅"], button[aria-label*="subscribe" i]'
    );
    const menuTarget = !subTarget ? e.target.closest('ytd-menu-service-item-renderer, tp-yt-paper-item') : null;
    if (menuTarget && !/取消訂閱|取消订阅|unsubscribe/i.test((menuTarget.textContent || '').trim())) {
      return;
    }
    if (!subTarget && !menuTarget) return;

    // Check if clicked inside a channel list item (/feed/channels or search)
    const channelRow = e.target.closest('ytd-channel-renderer, ytd-grid-channel-renderer, yt-lockup-view-model');
    if (channelRow) {
      const link = channelRow.querySelector('a#main-link, a[href*="/@"], a[href*="/channel/"]');
      const href = link?.getAttribute('href') || '';
      let id = '';
      let handle = '';
      const hm = href.match(/\/@([^\/\?]+)/);
      if (hm) handle = `@${hm[1]}`;
      const im = href.match(/\/channel\/([^\/\?]+)/);
      if (im) id = im[1];
      const name = channelRow.querySelector('#channel-title, #title, yt-lockup-metadata-view-model h3')?.textContent?.trim() || handle || id;
      if (id || handle) {
        lastSubscribeActionContext = { id: id || handle, handle, name, timestamp: Date.now() };
        return;
      }
    }

    if (isChannelPagePath(window.location.pathname)) {
      lastSubscribeActionContext = { ...extractCurrentChannelInfo(), timestamp: Date.now() };
    } else if (window.location.pathname.startsWith('/watch')) {
      lastSubscribeActionContext = { ...extractWatchPageChannelInfo(), timestamp: Date.now() };
    }
  }, true);

  // Listen for YouTube's native Unsubscribe Confirmation Dialog button click
  document.addEventListener('click', async (e) => {
    // Only trigger when user confirms unsubscription in YouTube's confirmation dialog
    const dialog = e.target.closest('yt-confirm-dialog-renderer, ytd-confirm-dialog-renderer, tp-yt-paper-dialog');
    if (!dialog) return;

    const confirmBtn = e.target.closest('#confirm-button, [dialog-confirm], button');
    if (!confirmBtn) return;

    const btnText = (confirmBtn.textContent || confirmBtn.getAttribute('aria-label') || '').trim();
    if (!/取消訂閱|取消订阅|unsubscribe/i.test(btnText) || /^取消$|^cancel$/i.test(btnText)) return;

    let targetChannel = null;

    // Context from recent subscribe button click (within 60 seconds)
    if (lastSubscribeActionContext && (Date.now() - lastSubscribeActionContext.timestamp < 60000)) {
      targetChannel = lastSubscribeActionContext;
    }

    // Parse from dialog text: e.g. 要取消訂閱「頻道名稱」嗎？ or Unsubscribe from ChannelName?
    const dialogText = dialog.textContent || '';
    let parsedName = '';
    const zhMatch = dialogText.match(/要取消[訂订][閱阅][「「"]([^」」"]+)[」」"]/);
    if (zhMatch) parsedName = zhMatch[1].trim();
    if (!parsedName) {
      const enMatch = dialogText.match(/Unsubscribe from ([^\?]+)\?/i);
      if (enMatch) parsedName = enMatch[1].trim();
    }

    if (!targetChannel) {
      if (isChannelPagePath(window.location.pathname)) {
        targetChannel = extractCurrentChannelInfo();
      } else if (window.location.pathname.startsWith('/watch')) {
        targetChannel = extractWatchPageChannelInfo();
      }
    }

    // Enrich targetChannel and cross-reference parsedName via O(1) in-memory indices
    if (targetChannel && cachedChannels) {
      const tokenKey = String(targetChannel.id || targetChannel.handle || '').toLowerCase().trim();
      const byToken = tokenKey
        ? (cachedChannelByToken.get(tokenKey) || cachedChannelByToken.get(tokenKey.replace(/^@/, '')))
        : null;
      if (byToken) {
        targetChannel = {
          id: byToken.id || targetChannel.id || byToken.handle,
          handle: byToken.handle || targetChannel.handle,
          name: byToken.name || targetChannel.name
        };
      }
    }
    if (parsedName && cachedChannels) {
      const normParsed = parsedName.toLowerCase();
      const matched = cachedChannelByName.get(normParsed) ||
        cachedChannelByToken.get(normParsed) ||
        cachedChannelByToken.get(normParsed.replace(/^@/, ''));
      if (matched) {
        targetChannel = {
          id: matched.id || matched.handle,
          handle: matched.handle,
          name: matched.name
        };
      } else if (targetChannel && !targetChannel.name) {
        targetChannel.name = parsedName;
      }
    }

    if (!targetChannel || (!targetChannel.id && !targetChannel.handle)) return;

    const chId = targetChannel.id || targetChannel.handle;
    const chHandle = targetChannel.handle || '';
    const chName = targetChannel.name || chHandle || chId;

    try {
      const removeRes = await YTFolderStorage.removeChannelFromAllFolders(chId, chHandle, chName);
      await loadData();
      injectSidebarSection();
      if (window.location.pathname.startsWith('/feed/subscriptions')) {
        updateFeedFilterControlsUI();
        applyFeedFilters();
      }

      const taggerBtn = document.getElementById('yt-org-tagger-toggle-btn');
      if (taggerBtn) {
        taggerBtn.className = 'yt-org-channel-tagger-btn';
        taggerBtn.innerHTML = `<span>📁</span><span>加入分組</span><span style="font-size: 10px; margin-left: 2px;">▼</span>`;
      }

      const undoOpts = typeof YTFolderStorage.undoLastAction === 'function'
        ? {
            undoLabel: '復原',
            undoAction: async () => {
              await YTFolderStorage.undoLastAction();
              await loadData();
              injectSidebarSection();
              if (window.location.pathname.startsWith('/feed/subscriptions')) {
                updateFeedFilterControlsUI();
                applyFeedFilters();
              }
              showToast(`已復原「${chName}」的分組設定`);
            }
          }
        : null;

      if (removeRes && removeRes.removedCount > 0) {
        showToast(`已取消訂閱「${chName}」，並已同步自 ${removeRes.removedCount} 個分組移除。`, undoOpts);
      } else {
        showToast(`已取消訂閱「${chName}」，已同步確認自所有分組移除。`);
      }
    } catch (err) {
      showToast(`同步退訂「${chName}」失敗，請稍後在管理頁面確認`);
    }
  }, true);

  // Monitor subscribe button state transitions on channel / watch pages
  let lastMonitoredSubState = null;
  let lastMonitoredChannelKey = null;

  async function monitorChannelSubscribeButtonState() {
    const pathname = window.location.pathname;
    const isChannelPage = isChannelPagePath(pathname);
    const isWatchPage = pathname.startsWith('/watch');
    if (!isChannelPage && !isWatchPage) return;

    const channelInfo = isChannelPage ? extractCurrentChannelInfo() : extractWatchPageChannelInfo();
    if (!channelInfo || (!channelInfo.id && !channelInfo.handle)) return;

    const subState = getPageSubscriptionState();
    const channelKey = (channelInfo.id || channelInfo.handle).toLowerCase();

    // Performance guard: Skip repeated redundant processing if channel and subscription state haven't changed
    if (lastMonitoredSubState === subState && lastMonitoredChannelKey === channelKey) {
      return;
    }
    lastMonitoredSubState = subState;
    lastMonitoredChannelKey = channelKey;

    const taggerBtn = document.getElementById('yt-org-tagger-toggle-btn');
    if (taggerBtn) {
      updateTaggerButtonAppearance(taggerBtn, channelInfo);
    }
  }

  // ---------------------------------------------------------------------------
  // Master Lifecycle Handler
  // ---------------------------------------------------------------------------
  let pageUpdateDebounceTimer = null;
  let isPageUpdating = false;
  let pendingPageUpdate = false;

  async function onPageUpdate() {
    if (isPageUpdating) {
      pendingPageUpdate = true;
      return;
    }
    isPageUpdating = true;
    try {
      lastMonitoredSubState = null;
      lastMonitoredChannelKey = null;
      if (globalFloatingDropdown && globalFloatingDropdown.classList.contains('show')) {
        globalFloatingDropdown.classList.remove('show');
      }
      closeAllFeedPopovers();
      await loadData();
      injectSidebarSection();
      checkAndInjectFeedFilter();
      checkAndInjectChannelTagger();
      checkAndInjectChannelsSyncBanner();
      monitorChannelSubscribeButtonState();
      setupKeyboardShortcuts();
      scheduleDomEnsure(true);
    } finally {
      isPageUpdating = false;
      if (pendingPageUpdate) {
        pendingPageUpdate = false;
        schedulePageUpdate();
      }
    }
  }

  function schedulePageUpdate() {
    if (pageUpdateDebounceTimer) {
      clearTimeout(pageUpdateDebounceTimer);
    }
    pageUpdateDebounceTimer = setTimeout(() => {
      pageUpdateDebounceTimer = null;
      onPageUpdate();
    }, 80);
  }

  if (!feedNavigateStartBound) {
    feedNavigateStartBound = true;
    window.addEventListener('yt-navigate-start', closeAllFeedPopovers);
  }
  window.addEventListener('yt-navigate-finish', schedulePageUpdate);
  window.addEventListener('yt-page-data-updated', schedulePageUpdate);
  window.addEventListener('popstate', schedulePageUpdate);

  let storageReloadDebounceTimer = null;
  let pendingGranularSettingsSync = false;
  let isSyncingFromStorage = false;
  let pendingStorageResync = false;
  let suppressEchoUntil = 0;

  function isNewFolderInputFocusedOrVisible() {
    const newFolderInput = document.getElementById('yt-org-sidebar-new-folder-input');
    if (!newFolderInput) return false;
    if (document.activeElement === newFolderInput) return true;
    const newFolderBox = document.getElementById('yt-org-sidebar-new-folder-box');
    if (newFolderBox) {
      return newFolderBox.style.display !== 'none' && !newFolderBox.hidden &&
             newFolderInput.style.display !== 'none' && !newFolderInput.hidden;
    }
    return newFolderInput.style.display !== 'none' && !newFolderInput.hidden;
  }

  function updateSidebarActiveClassesInPlace() {
    const isSubFeed = window.location.pathname.startsWith('/feed/subscriptions');
    document.querySelectorAll('.yt-org-folder-row').forEach(row => {
      const folderItem = row.closest('.yt-org-folder-item');
      const fid = folderItem ? folderItem.dataset.folderId : row.dataset.folderId;
      const isAct = Boolean(
        isSubFeed && fid && (
          selectedFilterFolderIds.has(fid) ||
          (selectedFilterFolderIds.size === 0 && activeFilterFolderId === fid)
        )
      );
      row.classList.toggle('yt-org-active', isAct);
    });
  }

  async function runStorageSyncRefresh() {
    if (isSyncingFromStorage) {
      pendingStorageResync = true;
      return;
    }
    isSyncingFromStorage = true;
    try {
      await loadData();
      injectSidebarSection();
      if (window.location.pathname.startsWith('/feed/subscriptions')) {
        checkAndInjectFeedFilter();
      }
      const existingBtn = document.getElementById('yt-org-tagger-toggle-btn');
      if (existingBtn) {
        const isChannelPage = isChannelPagePath(window.location.pathname);
        const channelInfo = isChannelPage ? extractCurrentChannelInfo() : extractWatchPageChannelInfo();
        if (channelInfo) updateTaggerButtonAppearance(existingBtn, channelInfo);
      }
    } catch (err) {
      console.warn('[YT-Folders] Storage sync refresh failed:', err);
    } finally {
      isSyncingFromStorage = false;
      if (pendingStorageResync) {
        pendingStorageResync = false;
        syncFromStorageChange({ force: true });
      }
    }
  }

  async function syncFromStorageChange(options) {
    const force = Boolean(options && options.force);
    const settingsOnly = Boolean(options && options.settingsOnly);
    if (force) {
      suppressEchoUntil = 0;
      suppressNextStorageSidebarRebuild = false;
    }
    if (!force && settingsOnly && suppressSettingsOnlyEchoUntil > Date.now()) {
      suppressNextStorageSidebarRebuild = false;
      return;
    }
    if (!force && suppressNextStorageSidebarRebuild) {
      suppressNextStorageSidebarRebuild = false;
      suppressEchoUntil = Date.now() + 200;
      return;
    }
    if (!force && suppressEchoUntil > Date.now()) {
      return;
    }
    if (pendingGranularSettingsSync && isNewFolderInputFocusedOrVisible()) {
      return;
    }
    if (isSyncingFromStorage) {
      pendingStorageResync = true;
      return;
    }
    if (storageReloadDebounceTimer) clearTimeout(storageReloadDebounceTimer);
    storageReloadDebounceTimer = setTimeout(() => {
      storageReloadDebounceTimer = null;
      runStorageSyncRefresh();
    }, 120);
  }

  window.addEventListener('yt-folders-storage-updated', (e) => {
    const hasExplicitDetail = Boolean(e && e.detail && typeof e.detail.settingsOnly === 'boolean');
    const isSettingsOnly = hasExplicitDetail ? e.detail.settingsOnly : true;
    if (isSettingsOnly && suppressSettingsOnlyEchoUntil > Date.now()) {
      suppressNextStorageSidebarRebuild = false;
      return;
    }
    syncFromStorageChange({ settingsOnly: isSettingsOnly });
  });

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === 'local' && (changes.yt_folders || changes.yt_channels || changes.yt_settings)) {
        const hasFolderOrChannelChanges = Boolean(changes.yt_folders || changes.yt_channels);
        const onlySettingsChanged = Boolean(changes.yt_settings && !hasFolderOrChannelChanges);
        if (onlySettingsChanged && suppressSettingsOnlyEchoUntil > Date.now()) {
          suppressNextStorageSidebarRebuild = false;
          return;
        }
        const sameShowInSidebar = changes.yt_settings?.newValue?.showInSidebar === changes.yt_settings?.oldValue?.showInSidebar;
        if (onlySettingsChanged && sameShowInSidebar && isNewFolderInputFocusedOrVisible()) {
          if (suppressNextStorageSidebarRebuild) {
            suppressNextStorageSidebarRebuild = false;
            suppressEchoUntil = Date.now() + 200;
            return;
          }
          if (suppressEchoUntil > Date.now()) {
            return;
          }
          pendingGranularSettingsSync = true;
          if (storageReloadDebounceTimer) clearTimeout(storageReloadDebounceTimer);
          storageReloadDebounceTimer = setTimeout(async () => {
            storageReloadDebounceTimer = null;
            pendingGranularSettingsSync = false;
            await loadData();
            updateSidebarActiveClassesInPlace();
            if (window.location.pathname.startsWith('/feed/subscriptions')) {
              checkAndInjectFeedFilter();
            }
          }, 120);
          return;
        }
        pendingGranularSettingsSync = false;
        syncFromStorageChange({ force: hasFolderOrChannelChanges, settingsOnly: onlySettingsChanged });
      }
    });
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg !== 'object') return false;
    if (!sender || sender.id !== chrome.runtime.id) return false;

    if (msg.action === 'PING') {
      sendResponse({ status: 'PONG', ready: true });
      return false;
    }
    if (msg.action === 'STORAGE_UPDATED') {
      syncFromStorageChange();
      return false;
    }
    if (msg.action === 'SET_FILTER_FOLDER') {
      const nextFolderId = msg.folderId || 'all';
      selectedFilterFolderIds.clear();
      if (nextFolderId !== 'all') {
        selectedFilterFolderIds.add(nextFolderId);
        mutedFilterFolderIds.delete(nextFolderId);
      }
      activeFilterFolderId = nextFolderId;
      persistFeedFilterFolderState();
      updateSidebarActiveClassesInPlace();
      updateFeedFilterChipsUI();
      applyFeedFilters();
      sendResponse({ success: true });
      return false;
    }
    if (msg.action === 'GET_YT_CONFIG') {
      let apiKey = '';
      let clientVersion = '';
      let visitorData = '';
      let sessionIndex = '0';
      let hasSessionIndex = false;
      let delegatedSessionId = '';
      let loggedIn = null;
      const scripts = document.querySelectorAll('script');
      for (const s of scripts) {
        const txt = s.textContent || '';
        if (!txt) continue;
        if (!apiKey && txt.includes('INNERTUBE_API_KEY')) {
          const kMatch = txt.match(/"INNERTUBE_API_KEY"\s*:\s*"([^"]+)"/);
          if (kMatch) apiKey = kMatch[1];
        }
        if (!clientVersion && (txt.includes('INNERTUBE_CLIENT_VERSION') || txt.includes('clientVersion'))) {
          const vMatch = txt.match(/"INNERTUBE_CLIENT_VERSION"\s*:\s*"([^"]+)"/) || txt.match(/"clientVersion"\s*:\s*"([^"]+)"/);
          if (vMatch) clientVersion = vMatch[1];
        }
        if (!visitorData && txt.includes('VISITOR_DATA')) {
          const visMatch = txt.match(/"VISITOR_DATA"\s*:\s*"([^"]+)"/);
          if (visMatch) visitorData = visMatch[1];
        }
        if (!hasSessionIndex && txt.includes('SESSION_INDEX')) {
          const idxMatch = txt.match(/"SESSION_INDEX"\s*:\s*"?(\d+)"?/);
          if (idxMatch) {
            sessionIndex = idxMatch[1];
            hasSessionIndex = true;
          }
        }
        if (!delegatedSessionId && txt.includes('DELEGATED_SESSION_ID')) {
          const pageIdMatch = txt.match(/"DELEGATED_SESSION_ID"\s*:\s*"([^"]+)"/);
          if (pageIdMatch) delegatedSessionId = pageIdMatch[1];
        }
        if (loggedIn === null && txt.includes('LOGGED_IN')) {
          const loggedMatch = txt.match(/"LOGGED_IN"\s*:\s*(true|false)/i);
          if (loggedMatch && loggedMatch[1]) {
            loggedIn = loggedMatch[1].toLowerCase() === 'true';
          }
        }
        if (apiKey && clientVersion && visitorData && hasSessionIndex && delegatedSessionId && loggedIn !== null) {
          break;
        }
      }
      sendResponse({ apiKey, clientVersion, visitorData, sessionIndex, delegatedSessionId, loggedIn });
      return false;
    }
    const CANONICAL_CHANNEL_ID_RE = /^UC[a-zA-Z0-9_-]{22}$/;
    const ALLOWED_SUB_PARAMS = new Set(['EgIIAhgA', 'CgIIAhgA']);
    if (msg.action === 'EXEC_SUBSCRIBE') {
      if (typeof msg.channelId !== 'string' || !CANONICAL_CHANNEL_ID_RE.test(msg.channelId)) {
        sendResponse({ success: false, error: 'INVALID_CHANNEL_ID', channelId: msg.channelId });
        return false;
      }
      const safeParams = ALLOWED_SUB_PARAMS.has(msg.params) ? msg.params : 'EgIIAhgA';
      (async () => {
        try {
          const res = await YTSubscriptionService.executeSubscribeDirect(msg.channelId, safeParams);
          sendResponse(res);
        } catch (err) {
          sendResponse({ success: false, error: err.message, channelId: msg.channelId });
        }
      })();
      return true;
    }
    if (msg.action === 'EXEC_UNSUBSCRIBE') {
      if (typeof msg.channelId !== 'string' || !CANONICAL_CHANNEL_ID_RE.test(msg.channelId)) {
        sendResponse({ success: false, error: 'INVALID_CHANNEL_ID', channelId: msg.channelId });
        return false;
      }
      const safeParams = ALLOWED_SUB_PARAMS.has(msg.params) ? msg.params : 'CgIIAhgA';
      (async () => {
        try {
          const res = await YTSubscriptionService.executeUnsubscribeDirect(msg.channelId, safeParams, {
            skipStorageSync: Boolean(msg.skipStorageSync)
          });
          sendResponse(res);
        } catch (err) {
          sendResponse({ success: false, error: err.message, channelId: msg.channelId });
        }
      })();
      return true;
    }
    if (msg.action === 'EXEC_FETCH_SUBSCRIBED_CHANNELS') {
      (async () => {
        try {
          const res = await YTSubscriptionService.executeFetchSubscribedChannelsDirect(msg.forceRefresh);
          sendResponse({
            success: true,
            channelIds: Array.from(res.channelIds || []),
            handles: Array.from(res.handles || []),
            channelsList: res.channelsList || [],
            channels: res.channels || [],
            totalExpected: res.totalExpected || 0,
            isLoggedIn: res.isLoggedIn,
            isComplete: res.isComplete !== false,
            fetchError: res.fetchError || null,
            source: res.source || 'innertube',
            diagnosticHint: res.diagnosticHint || null
          });
        } catch (err) {
          sendResponse({
            success: false,
            error: err.message,
            isComplete: false,
            fetchError: err.message,
            source: 'innertube',
            diagnosticHint: null
          });
        }
      })();
      return true;
    }
    return false;
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', onPageUpdate);
  } else {
    onPageUpdate();
  }

  function runPeriodicDomCheck() {
    if (document.hidden) return;
    if (cachedSettings?.showInSidebar !== false && !document.getElementById('yt-org-sidebar-section')) {
      injectSidebarSection();
    } else if (!hasHarvestedSidebarThisSession && sidebarHarvestAttempts < 3 && document.getElementById('yt-org-sidebar-section')) {
      harvestSidebarSubscriptions();
    }
    if (cachedSettings?.showFeedFilter !== false && window.location.pathname.startsWith('/feed/subscriptions') &&
        (!lastAppliedFeedRoot || lastAppliedFeedRoot.isConnected === false) &&
        !document.getElementById('yt-org-feed-filter-container')) {
      checkAndInjectFeedFilter();
    }
    const pathname = window.location.pathname;
    const isChannelOrWatch = isChannelPagePath(pathname) || pathname.startsWith('/watch');
    if (isChannelOrWatch) {
      checkAndInjectChannelTagger();
      monitorChannelSubscribeButtonState();
    }
    if (pathname.startsWith('/feed/channels') && !document.getElementById('yt-org-sync-banner')) {
      checkAndInjectChannelsSyncBanner();
    }
  }

  // Bounded exponential backoff DOM ensure (replaces unconditional 800ms setInterval)
  let domEnsureTimer = null;
  let domEnsureAttempts = 0;
  const MAX_DOM_ENSURE_ATTEMPTS = 8;

  function isCurrentRouteInjected() {
    const sidebarOk = cachedSettings?.showInSidebar === false || Boolean(document.getElementById('yt-org-sidebar-section'));
    const harvestOk = hasHarvestedSidebarThisSession || sidebarHarvestAttempts >= 3;
    const pathname = window.location.pathname;
    if (pathname.startsWith('/feed/subscriptions')) {
      const feedOk = cachedSettings?.showFeedFilter === false || Boolean(document.getElementById('yt-org-feed-filter-container'));
      return sidebarOk && harvestOk && feedOk;
    }
    if (isChannelPagePath(pathname) || pathname.startsWith('/watch')) {
      return sidebarOk && harvestOk && Boolean(document.getElementById('yt-org-tagger-toggle-btn'));
    }
    if (pathname.startsWith('/feed/channels')) {
      return sidebarOk && harvestOk && Boolean(document.getElementById('yt-org-sync-banner'));
    }
    return sidebarOk && harvestOk;
  }

  function scheduleDomEnsure(reset = false) {
    if (reset) domEnsureAttempts = 0;
    if (domEnsureTimer) {
      clearTimeout(domEnsureTimer);
      domEnsureTimer = null;
    }
    if (document.hidden || isCurrentRouteInjected() || domEnsureAttempts >= MAX_DOM_ENSURE_ATTEMPTS) {
      return;
    }
    const delay = Math.min(Math.round(350 * Math.pow(1.6, domEnsureAttempts)), 4000);
    domEnsureAttempts++;
    domEnsureTimer = setTimeout(() => {
      domEnsureTimer = null;
      if (document.hidden) return;
      runPeriodicDomCheck();
      scheduleDomEnsure(false);
    }, delay);
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      runPeriodicDomCheck();
      scheduleDomEnsure(true);
    }
  });

})();
