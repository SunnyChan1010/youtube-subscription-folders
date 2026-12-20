/**
 * YouTube Subscription Folders - Popup Logic
 */

document.addEventListener('DOMContentLoaded', async () => {
  const DEFAULT_AVATAR = (typeof YT_DEFAULT_AVATAR !== 'undefined' ? YT_DEFAULT_AVATAR : "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PGNpcmNsZSBjeD0iMTIiIGN5PSIxMiIgcj0iMTIiIGZpbGw9IiMyODI4MjgiLz48Y2lyY2xlIGN4PSIxMiIgY3k9IjgiIHI9IjMuNiIgZmlsbD0iI2FhYWFhYSIvPjxwYXRoIGQ9Ik0xMiAxMy41Yy0zIDAtNi41IDEuNS02LjUgMy41djEuNWgxM3YtMS41YzAtMi0zLjUtMy41LTYuNS0zLjV6IiBmaWxsPSIjYWFhYWFhIi8+PC9zdmc+");

  // Safe image error fallback (replaces inline onerror CSP violation)
  document.addEventListener('error', (e) => {
    if (e.target && e.target.tagName === 'IMG') {
      if (e.target.src !== DEFAULT_AVATAR) {
        e.target.src = DEFAULT_AVATAR;
      }
    }
  }, true);

  const folderListEl = document.getElementById('folder-list');
  const statsTextEl = document.getElementById('stats-text');
  const btnUncatShortcut = document.getElementById('btn-uncat-shortcut');
  const searchInput = document.getElementById('search-input');
  const chkHideWatched = document.getElementById('chk-hide-watched');
  const chkHideShorts = document.getElementById('chk-hide-shorts');
  const chkOnlyLive = document.getElementById('chk-only-live');
  const btnOpenFeed = document.getElementById('btn-open-feed');
  const btnOpenOptions = document.getElementById('btn-open-options');
  const btnSyncSubs = document.getElementById('btn-sync-subs');
  const btnAddFolder = document.getElementById('btn-add-folder');
  const btnManageAll = document.getElementById('btn-manage-all');

  let allFolders = [];
  let allChannels = {};
  let currentSettings = {};
  let foldersByChannelToken = new Map();
  let popupIndexDirty = true;
  let cachedSearchableChannels = null;
  let searchDebounceTimer = null;
  let searchComposing = false;
  let isPopupSyncing = false;
  let popupToastTimer = null;

  function showPopupToast(msg) {
    let el = document.getElementById('popup-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'popup-toast';
      el.className = 'popup-toast';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.style.display = 'block';
    if (popupToastTimer) clearTimeout(popupToastTimer);
    popupToastTimer = setTimeout(() => {
      el.style.display = 'none';
    }, 2200);
  }

  function openOptionsToFolder(folderId = '') {
    const path = folderId
      ? `options/options.html?folder=${encodeURIComponent(folderId)}`
      : 'options/options.html';
    if (typeof chrome !== 'undefined' && chrome.tabs && typeof chrome.tabs.create === 'function' && chrome.runtime?.getURL) {
      chrome.tabs.create({ url: chrome.runtime.getURL(path) });
    } else if (typeof chrome !== 'undefined' && chrome.runtime?.openOptionsPage) {
      chrome.runtime.openOptionsPage();
    }
  }

  function normalizePopupHandle(h) {
    if (!h) return '';
    return String(h).trim().toLowerCase().replace(/^@/, '');
  }

  function rebuildPopupFolderIndex() {
    const nextIndex = new Map();
    const channelByToken = new Map();

    if (allChannels && typeof allChannels === 'object') {
      for (const [k, ch] of Object.entries(allChannels)) {
        if (!ch || typeof ch !== 'object') continue;
        if (k && k !== '__proto__' && k !== 'constructor' && k !== 'prototype') {
          channelByToken.set(String(k).trim().toLowerCase(), ch);
        }
        if (ch.id) {
          const idLower = String(ch.id).trim().toLowerCase();
          if (idLower) channelByToken.set(idLower, ch);
        }
        if (ch.handle) {
          const nh = normalizePopupHandle(ch.handle);
          if (nh) {
            channelByToken.set(nh, ch);
            channelByToken.set('@' + nh, ch);
          }
        }
      }
    }

    const addFolderToken = (token, folder, seenTokens) => {
      if (!token || seenTokens.has(token)) return;
      seenTokens.add(token);
      let bucket = nextIndex.get(token);
      if (!bucket) {
        bucket = [];
        nextIndex.set(token, bucket);
      }
      bucket.push(folder);
    };

    for (const f of allFolders) {
      if (!f || !Array.isArray(f.channels) || f.channels.length === 0) continue;
      const seenTokens = new Set();
      for (const cid of f.channels) {
        if (!cid) continue;
        const cidStr = String(cid).trim();
        if (!cidStr) continue;
        const cidLower = cidStr.toLowerCase();
        const cidNormH = normalizePopupHandle(cidLower);

        addFolderToken(cidLower, f, seenTokens);
        if (cidNormH) {
          addFolderToken(cidNormH, f, seenTokens);
          addFolderToken('@' + cidNormH, f, seenTokens);
        }

        const linkedCh = (Object.prototype.hasOwnProperty.call(allChannels, cidStr) ? allChannels[cidStr] : null) ||
          channelByToken.get(cidLower) ||
          (cidNormH ? channelByToken.get(cidNormH) : null);
        if (linkedCh) {
          if (linkedCh.id) {
            const linkedIdLower = String(linkedCh.id).trim().toLowerCase();
            addFolderToken(linkedIdLower, f, seenTokens);
          }
          if (linkedCh.handle) {
            const linkedNh = normalizePopupHandle(linkedCh.handle);
            if (linkedNh) {
              addFolderToken(linkedNh, f, seenTokens);
              addFolderToken('@' + linkedNh, f, seenTokens);
            }
          }
        }
      }
    }

    foldersByChannelToken = nextIndex;
  }

  function ensurePopupSearchIndex() {
    if (popupIndexDirty) {
      rebuildPopupFolderIndex();
      popupIndexDirty = false;
    }
    if (!cachedSearchableChannels) {
      const list = [];
      for (const ch of Object.values(allChannels || {})) {
        if (!ch || typeof ch !== 'object') continue;
        list.push({
          ch,
          nameLower: ch.name ? String(ch.name).toLowerCase() : '',
          handleLower: ch.handle ? String(ch.handle).toLowerCase() : '',
          idLower: ch.id ? String(ch.id).toLowerCase() : ''
        });
      }
      cachedSearchableChannels = list;
    }
  }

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

  async function selectFeedFolderInStorage(folderId) {
    const nextFolderId = folderId || 'all';
    const nextSelected = nextFolderId === 'all' ? [] : [nextFolderId];
    const nextMuted = Array.isArray(currentSettings.mutedFeedFolderIds)
      ? currentSettings.mutedFeedFolderIds.filter(id => id !== nextFolderId)
      : [];
    currentSettings.activeFeedFolderId = nextFolderId;
    currentSettings.selectedFeedFolderIds = nextSelected;
    currentSettings.mutedFeedFolderIds = nextMuted;
    await YTFolderStorage.updateSettings({
      activeFeedFolderId: nextFolderId,
      selectedFeedFolderIds: nextSelected,
      mutedFeedFolderIds: nextMuted
    });
  }

  async function refreshData() {
    const data = await YTFolderStorage.getAllData();
    allFolders = Array.isArray(data.folders) ? data.folders : [];
    allChannels = data.channels || {};
    const settings = data.settings || {};
    currentSettings = settings;
    popupIndexDirty = true;
    cachedSearchableChannels = null;

    if (chkHideWatched) chkHideWatched.checked = Boolean(settings.hideWatched);
    if (chkHideShorts) chkHideShorts.checked = !!settings.hideShorts;
    if (chkOnlyLive) chkOnlyLive.checked = !!settings.onlyShowLive || !!settings.onlyLive;

    const uniqueAssigned = new Set();
    for (const f of allFolders) {
      if (!f || !Array.isArray(f.channels)) continue;
      for (const cid of f.channels) {
        if (cid) uniqueAssigned.add(String(cid).trim().toLowerCase());
      }
    }
    const totalAssigned = uniqueAssigned.size;
    const uncatCount = Array.isArray(data.uncategorizedChannels)
      ? data.uncategorizedChannels.length
      : (typeof YTFolderStorage.computeUncategorizedChannels === 'function'
          ? YTFolderStorage.computeUncategorizedChannels(allFolders, allChannels).length
          : 0);
    statsTextEl.textContent = `${allFolders.length} 個分組 · ${totalAssigned} 已歸類`;
    if (btnUncatShortcut) {
      if (uncatCount > 0) {
        btnUncatShortcut.style.display = 'inline-block';
        btnUncatShortcut.textContent = `${uncatCount} 未分類`;
      } else {
        btnUncatShortcut.style.display = 'none';
      }
    }

    renderList(searchInput.value);
  }

  async function handlePopupSync() {
    if (isPopupSyncing) return;
    isPopupSyncing = true;
    const originalBtnText = btnSyncSubs ? btnSyncSubs.textContent : '🔄';
    if (btnSyncSubs) {
      btnSyncSubs.disabled = true;
      btnSyncSubs.textContent = '⏳';
    }
    const emptyCtaBtn = document.getElementById('popup-empty-sync-cta');
    if (emptyCtaBtn) {
      emptyCtaBtn.disabled = true;
      const metaEl = emptyCtaBtn.querySelector('.folder-card-meta');
      if (metaEl) metaEl.textContent = '正在同步 YouTube 訂閱頻道...';
    }
    if (statsTextEl) {
      statsTextEl.textContent = '⏳ 正在同步 YouTube 訂閱...';
    }

    try {
      await YTFolderStorage.seedDefaultFolderKeywordsIfEmpty?.();
      const subsData = await YTSubscriptionService.fetchSubscribedChannels(true);
      const liveList = Array.isArray(subsData?.channelsList) ? subsData.channelsList : [];
      if (!subsData || !subsData.isLoggedIn || liveList.length === 0) {
        if (statsTextEl) {
          statsTextEl.textContent = subsData?.diagnosticHint || '同步失敗：請確認已登入 YouTube';
        }
        if (emptyCtaBtn) {
          emptyCtaBtn.disabled = false;
          const metaEl = emptyCtaBtn.querySelector('.folder-card-meta');
          if (metaEl) metaEl.textContent = subsData?.diagnosticHint || '點擊重試同步訂閱頻道';
        }
        return;
      }

      await YTFolderStorage.enrichChannelsMetadata(liveList, { onlyUncategorized: true });
      await refreshData();
    } catch (err) {
      if (statsTextEl) {
        statsTextEl.textContent = `同步失敗：${err?.message || '未知錯誤'}`;
      }
      if (emptyCtaBtn) {
        emptyCtaBtn.disabled = false;
        const metaEl = emptyCtaBtn.querySelector('.folder-card-meta');
        if (metaEl) metaEl.textContent = '點擊重試同步 YouTube 訂閱並自動分類';
      }
    } finally {
      isPopupSyncing = false;
      if (btnSyncSubs) {
        btnSyncSubs.disabled = false;
        btnSyncSubs.textContent = originalBtnText;
      }
    }
  }

  function createFolderCardEl(folder) {
    const count = folder.channels ? folder.channels.length : 0;
    const card = document.createElement('div');
    card.className = 'folder-card';
    card.setAttribute('role', 'button');
    card.setAttribute('tabindex', '0');
    card.dataset.folderId = folder.id;
    card.innerHTML = `
      <div class="folder-card-main">
        <span class="folder-card-icon">${escapeHtml(folder.icon || '📁')}</span>
        <div class="folder-card-info">
          <div class="folder-card-name">${escapeHtml(folder.name)}</div>
          <div class="folder-card-meta">${count} 個頻道</div>
        </div>
      </div>
      <button type="button" class="folder-card-feed-btn" data-feed-folder-id="${escapeHtml(folder.id)}" title="在 YouTube 動態牆只看此分組">
        <span>📺 睇動態</span>
      </button>
    `;
    return card;
  }

  let listDelegationBound = false;
  function ensureListDelegation() {
    if (listDelegationBound || !folderListEl) return;
    listDelegationBound = true;

    folderListEl.addEventListener('click', async (e) => {
      if (e.target.closest('#popup-empty-sync-cta')) {
        handlePopupSync();
        return;
      }
      if (e.target.closest('.popup-search-more-btn')) {
        openOptionsToFolder('__uncategorized__');
        return;
      }
      const feedBtn = e.target.closest('.folder-card-feed-btn');
      if (feedBtn) {
        e.stopPropagation();
        const fId = feedBtn.dataset.feedFolderId;
        if (fId) {
          await selectFeedFolderInStorage(fId);
          await openOrSwitchToFeed(fId);
        }
        return;
      }
      const tag = e.target.closest('.search-folder-tag[data-folder-id]');
      if (tag) {
        e.stopPropagation();
        const fId = tag.dataset.folderId;
        await selectFeedFolderInStorage(fId);
        await openOrSwitchToFeed(fId);
        return;
      }
      const goBtn = e.target.closest('.btn-go-channel');
      if (goBtn) {
        e.stopPropagation();
        const targetUrl = goBtn.dataset.channelUrl;
        if (targetUrl && targetUrl !== '#') {
          chrome.tabs.create({ url: targetUrl });
        }
        return;
      }
      const card = e.target.closest('.folder-card[data-folder-id]');
      if (card && !e.target.closest('select, button')) {
        openOptionsToFolder(card.dataset.folderId);
      }
    });

    folderListEl.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      if (e.isComposing || e.keyCode === 229) return;
      const card = e.target.closest('.folder-card[data-folder-id]');
      if (card && !e.target.closest('button, select')) {
        e.preventDefault();
        openOptionsToFolder(card.dataset.folderId);
        return;
      }
      const tag = e.target.closest('.search-folder-tag[data-folder-id]');
      if (tag) {
        e.preventDefault();
        const fId = tag.dataset.folderId;
        selectFeedFolderInStorage(fId).then(() => openOrSwitchToFeed(fId));
      }
    });

    folderListEl.addEventListener('change', async (e) => {
      const sel = e.target.closest('.popup-quick-assign');
      if (!sel || !sel.value) return;
      const targetFolderId = sel.value;
      const chId = sel.dataset.chId || '';
      const chHandle = sel.dataset.chHandle || '';
      const chName = sel.dataset.chName || chHandle || chId;
      const chAvatar = sel.dataset.chAvatar || '';
      if (!chId && !chHandle) return;
      sel.disabled = true;
      try {
        await YTFolderStorage.addChannelToFolder(targetFolderId, {
          id: chId || chHandle,
          handle: chHandle,
          name: chName,
          avatarUrl: chAvatar
        });
        const f = allFolders.find(item => item.id === targetFolderId);
        showPopupToast(`已將「${chName}」加入「${f?.name || '分組'}」`);
        await refreshData();
      } catch (err) {
        sel.disabled = false;
        showPopupToast('指派失敗，請重試');
      }
    });
  }

  function renderList(searchQuery = '') {
    ensureListDelegation();
    const query = searchQuery.trim().toLowerCase();
    folderListEl.innerHTML = '';
    const fragment = document.createDocumentFragment();

    if (!query) {
      if (Object.keys(allChannels).length === 0) {
        const ctaCard = document.createElement('button');
        ctaCard.type = 'button';
        ctaCard.id = 'popup-empty-sync-cta';
        ctaCard.className = 'folder-card';
        ctaCard.style.cssText = 'width: 100%; text-align: left; color: var(--text-primary); font-family: inherit; border: 1px dashed rgba(255, 0, 51, 0.5); background: rgba(255, 0, 51, 0.08); margin-bottom: 4px;';
        ctaCard.innerHTML = `
          <div class="folder-card-main">
            <span class="folder-card-icon">🔄</span>
            <div class="folder-card-info">
              <div class="folder-card-name">尚未同步訂閱頻道</div>
              <div class="folder-card-meta">點擊立即同步 YouTube 訂閱並自動分類</div>
            </div>
          </div>
        `;
        fragment.appendChild(ctaCard);
      }

      allFolders.forEach(folder => {
        fragment.appendChild(createFolderCardEl(folder));
      });
      folderListEl.appendChild(fragment);
      return;
    }

    ensurePopupSearchIndex();

    // Search Mode
    const matchedFolders = allFolders.filter(f =>
      (f.name && f.name.toLowerCase().includes(query)) ||
      (f.icon && f.icon.toLowerCase().includes(query)) ||
      (f.description && f.description.toLowerCase().includes(query))
    );

    const matchedChannels = [];
    for (let i = 0; i < cachedSearchableChannels.length; i++) {
      const entry = cachedSearchableChannels[i];
      if (
        entry.nameLower.includes(query) ||
        entry.handleLower.includes(query) ||
        entry.idLower.includes(query)
      ) {
        matchedChannels.push(entry.ch);
      }
    }

    if (matchedFolders.length === 0 && matchedChannels.length === 0) {
      folderListEl.innerHTML = `
        <div style="text-align: center; padding: 40px 10px; color: var(--text-secondary); font-size: 13px;">
          沒有找到符合「${escapeHtml(query)}」的分組或頻道
        </div>
      `;
      return;
    }

    if (matchedFolders.length > 0) {
      const secTitle = document.createElement('div');
      secTitle.style.cssText = 'font-size: 12px; font-weight: 600; color: var(--text-secondary); padding: 4px 0 2px 0;';
      secTitle.textContent = `📁 符合的分組 (${matchedFolders.length})`;
      fragment.appendChild(secTitle);

      matchedFolders.forEach(folder => {
        fragment.appendChild(createFolderCardEl(folder));
      });
    }

    if (matchedChannels.length > 0) {
      const secTitle = document.createElement('div');
      secTitle.style.cssText = 'font-size: 12px; font-weight: 600; color: var(--text-secondary); padding: 10px 0 4px 0;';
      secTitle.textContent = `📺 符合的頻道及所屬分組 (${matchedChannels.length})`;
      fragment.appendChild(secTitle);

      const defaultAvatar = DEFAULT_AVATAR;
      const folderOptionsHtml = allFolders
        .map(f => `<option value="${escapeHtml(f.id)}">${escapeHtml(f.icon || '📁')} ${escapeHtml(f.name)}</option>`)
        .join('');

      matchedChannels.slice(0, 25).forEach(ch => {
        const normHandle = normalizePopupHandle(ch.handle);
        const chLower = String(ch.id || '').trim().toLowerCase();
        const byId = chLower ? foldersByChannelToken.get(chLower) : null;
        const byHandle = normHandle
          ? (foldersByChannelToken.get(normHandle) || foldersByChannelToken.get('@' + normHandle))
          : null;

        let inFolders = [];
        if (byId && byHandle && byId !== byHandle) {
          const seenFolders = new Set(byId);
          inFolders = byId.slice();
          for (const f of byHandle) {
            if (!seenFolders.has(f)) {
              seenFolders.add(f);
              inFolders.push(f);
            }
          }
        } else if (byId) {
          inFolders = byId;
        } else if (byHandle) {
          inFolders = byHandle;
        }

        const item = document.createElement('div');
        item.className = 'search-result-item';

        let foldersHtml = '';
        if (inFolders.length > 0) {
          foldersHtml = inFolders.map(f =>
            `<span class="search-folder-tag" role="button" tabindex="0" data-folder-id="${escapeHtml(f.id)}" title="點擊在動態牆只看此分組">${escapeHtml(f.icon || '📁')} ${escapeHtml(f.name)}</span>`
          ).join('');
        } else {
          foldersHtml = `<span class="search-folder-tag unassigned">尚未加入任何分組</span>`;
        }

        const hasTarget = Boolean(ch.handle || ch.id);
        const rawUrl = ch.handle
          ? `https://www.youtube.com/${encodeURIComponent(ch.handle).replace(/^%40/, '@')}`
          : (ch.id ? `https://www.youtube.com/channel/${encodeURIComponent(ch.id)}` : '#');
        const safeTarget = hasTarget ? sanitizeUrl(rawUrl) : '#';
        const safeAvatar = sanitizeAvatarUrl(ch.avatarUrl) || defaultAvatar;

        item.innerHTML = `
          <div class="search-result-top">
            <img class="search-result-avatar" src="${escapeHtml(safeAvatar)}" data-default-src="${escapeHtml(defaultAvatar)}" loading="lazy" decoding="async" alt="" />
            <div class="search-result-info">
              <div class="search-result-name">${escapeHtml(ch.name || ch.handle || ch.id)}</div>
              <div class="search-result-handle">${escapeHtml(ch.handle || ch.id)}</div>
            </div>
          </div>
          <div class="search-result-folders-wrap">
            <span style="font-size: 11px; color: var(--text-secondary); margin-right: 2px;">所屬分組:</span>
            ${foldersHtml}
          </div>
          <div class="search-result-actions">
            ${safeTarget !== '#' ? `<button type="button" class="btn-search-action btn-go-channel" data-channel-url="${escapeHtml(rawUrl)}" title="在 YouTube 打開此頻道"><span>🔗 前往頻道</span></button>` : ''}
            ${allFolders.length > 0 && hasTarget ? `<select class="popup-quick-assign" aria-label="加入分組" data-ch-id="${escapeHtml(ch.id || '')}" data-ch-handle="${escapeHtml(ch.handle || '')}" data-ch-name="${escapeHtml(ch.name || ch.handle || ch.id || '')}" data-ch-avatar="${escapeHtml(safeAvatar)}"><option value="">＋加入分組...</option>${folderOptionsHtml}</select>` : ''}
          </div>
        `;

        fragment.appendChild(item);
      });

      if (matchedChannels.length > 25) {
        const moreBtn = document.createElement('button');
        moreBtn.type = 'button';
        moreBtn.className = 'popup-search-more-btn';
        moreBtn.textContent = `顯示前 25 / ${matchedChannels.length} 筆 — 在管理頁面檢視全部 →`;
        fragment.appendChild(moreBtn);
      }
    }

    folderListEl.appendChild(fragment);
  }

  async function openOrSwitchToFeed(folderId = null) {
    try {
      const tabs = await chrome.tabs.query({ url: 'https://www.youtube.com/*' });
      const feedTab = Array.isArray(tabs) ? tabs.find(t => t.url && t.url.includes('/feed/subscriptions')) : null;
      if (feedTab) {
        await chrome.tabs.update(feedTab.id, { active: true });
        if (feedTab.windowId !== undefined && chrome.windows?.update) {
          try { await chrome.windows.update(feedTab.windowId, { focused: true }); } catch (e) {}
        }
        try {
          await chrome.tabs.sendMessage(feedTab.id, { action: 'SET_FILTER_FOLDER', folderId });
        } catch (err) {
          try { await chrome.tabs.reload(feedTab.id); } catch (e) {}
        }
      } else {
        await chrome.tabs.create({ url: 'https://www.youtube.com/feed/subscriptions' });
      }
    } catch (e) {
      try { chrome.tabs.create({ url: 'https://www.youtube.com/feed/subscriptions' }); } catch (err) {}
    } finally {
      window.close();
    }
  }

  searchInput.addEventListener('compositionstart', () => { searchComposing = true; });
  searchInput.addEventListener('compositionend', () => {
    searchComposing = false;
    renderList(searchInput.value);
  });
  searchInput.addEventListener('input', () => {
    if (searchComposing) return;
    if (searchDebounceTimer) {
      clearTimeout(searchDebounceTimer);
      searchDebounceTimer = null;
    }
    if (searchInput.value === '') {
      renderList('');
      return;
    }
    searchDebounceTimer = setTimeout(() => {
      searchDebounceTimer = null;
      renderList(searchInput.value);
    }, 100);
  });

  chkHideWatched.addEventListener('change', async (e) => {
    currentSettings.hideWatched = e.target.checked;
    await YTFolderStorage.updateSettings({ hideWatched: e.target.checked });
  });

  if (chkHideShorts) {
    chkHideShorts.addEventListener('change', async () => {
      currentSettings.hideShorts = chkHideShorts.checked;
      await YTFolderStorage.updateSettings({ hideShorts: chkHideShorts.checked });
    });
  }

  if (chkOnlyLive) {
    chkOnlyLive.addEventListener('change', async () => {
      currentSettings.onlyShowLive = chkOnlyLive.checked;
      currentSettings.onlyLive = chkOnlyLive.checked;
      await YTFolderStorage.updateSettings({ onlyShowLive: chkOnlyLive.checked, onlyLive: chkOnlyLive.checked });
    });
  }

  if (btnUncatShortcut) {
    btnUncatShortcut.addEventListener('click', () => {
      openOptionsToFolder('__uncategorized__');
    });
  }

  btnOpenFeed.addEventListener('click', () => {
    openOrSwitchToFeed();
  });

  if (btnSyncSubs) {
    btnSyncSubs.addEventListener('click', handlePopupSync);
  }

  btnOpenOptions.addEventListener('click', () => {
    openOptionsToFolder();
  });

  btnManageAll.addEventListener('click', () => {
    openOptionsToFolder();
  });

  const popupInlineAdd = document.getElementById('popup-inline-add');
  const inputNewFolderName = document.getElementById('input-new-folder-name');
  const btnSubmitNewFolder = document.getElementById('btn-submit-new-folder');
  const btnCancelNewFolder = document.getElementById('btn-cancel-new-folder');

  function showInlineAddFolder() {
    if (!popupInlineAdd) return;
    popupInlineAdd.style.display = 'flex';
    if (inputNewFolderName) {
      inputNewFolderName.value = '';
      inputNewFolderName.focus();
    }
  }

  function hideInlineAddFolder() {
    if (!popupInlineAdd) return;
    popupInlineAdd.style.display = 'none';
    if (inputNewFolderName) {
      inputNewFolderName.value = '';
    }
  }

  async function handleCreateFolder() {
    const name = inputNewFolderName ? inputNewFolderName.value.trim() : '';
    if (!name) return;
    await YTFolderStorage.addFolder({ name });
    hideInlineAddFolder();
    await refreshData();
    showPopupToast(`已建立分組「${name}」`);
    if (folderListEl) {
      folderListEl.scrollTop = folderListEl.scrollHeight;
    }
  }

  btnAddFolder.addEventListener('click', () => {
    if (!popupInlineAdd) return;
    if (popupInlineAdd.style.display === 'none' || !popupInlineAdd.style.display) {
      showInlineAddFolder();
    } else {
      hideInlineAddFolder();
    }
  });

  if (btnSubmitNewFolder) {
    btnSubmitNewFolder.addEventListener('click', handleCreateFolder);
  }

  if (btnCancelNewFolder) {
    btnCancelNewFolder.addEventListener('click', hideInlineAddFolder);
  }

  if (inputNewFolderName) {
    inputNewFolderName.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        if (e.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        handleCreateFolder();
      } else if (e.key === 'Escape') {
        if (e.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        hideInlineAddFolder();
      }
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const ae = document.activeElement;
      if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT')) return;
      e.preventDefault();
      if (searchInput) searchInput.focus();
    }
  });

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === 'local' && (changes.yt_folders || changes.yt_channels || changes.yt_settings)) {
        refreshData();
      }
    });
  }

  await refreshData();
});
