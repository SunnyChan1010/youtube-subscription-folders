/**
 * YouTube Subscription Folders - Options Page Controller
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

  let allFolders = [];
  let allChannels = {};
  let activeFolderId = null;
  let editingFolderId = null;
  let uncategorizedChannels = [];
  let cachedChannelLookupByToken = new Map();
  let cachedChannelFolderNames = new Map();
  let cachedSearchMetaByKey = new Map();
  let suppressOwnStorageEchoUntil = 0;
  let lastBulkSelectSig = '';
  let globalSearchEnabled = false;
  let channelSortMode = 'default';
  let isCheckingUnsubscribed = false;
  let isCloudSyncing = false;
  let isImporting = false;
  let searchFoldersComposing = false;
  let searchChannelsComposing = false;
  let draggedFolderId = null;
  let draggedChannelKeys = [];

  function markLocalStorageWrite() {
    suppressOwnStorageEchoUntil = Date.now() + 450;
  }

  function openDialog(dlg) {
    if (!dlg) return;
    if (typeof dlg.showModal === 'function') {
      if (!dlg.open) dlg.showModal();
    } else {
      dlg.classList.add('show');
    }
  }

  function closeDialog(dlg) {
    if (!dlg) return;
    if (typeof dlg.close === 'function') {
      if (dlg.open) dlg.close();
    } else {
      dlg.classList.remove('show');
    }
  }

  function setupDialogLightDismiss(dlg) {
    if (!dlg || 'closedBy' in (typeof HTMLDialogElement !== 'undefined' ? HTMLDialogElement.prototype : {})) return;
    dlg.addEventListener('click', (e) => {
      if (e.target !== dlg) return;
      const rect = dlg.getBoundingClientRect();
      const inside = rect.top <= e.clientY && e.clientY <= rect.bottom && rect.left <= e.clientX && e.clientX <= rect.right;
      if (!inside) closeDialog(dlg);
    });
  }

  function normalizeHandle(h) {
    if (typeof YTFolderUtils !== 'undefined' && YTFolderUtils && typeof YTFolderUtils.normalizeHandle === 'function') {
      return YTFolderUtils.normalizeHandle(h);
    }
    if (!h) return '';
    return String(h).trim().toLowerCase().replace(/^@/, '');
  }

  function buildSafeExternalChannelUrl(ch) {
    if (!ch) return '#';
    if (ch.handle) {
      const clean = encodeURIComponent(String(ch.handle).trim()).replace(/^%40/, '@');
      return `https://www.youtube.com/${clean}`;
    }
    if (ch.id) {
      return `https://www.youtube.com/channel/${encodeURIComponent(String(ch.id).trim())}`;
    }
    return '#';
  }

  // DOM Elements
  const foldersListEl = document.getElementById('folders-list-el');
  const folderCountBadge = document.getElementById('folder-count-badge');
  const inputSearchFolders = document.getElementById('input-search-folders');
  const channelsGridEl = document.getElementById('channels-grid-el');
  const headerFolderIcon = document.getElementById('header-folder-icon');
  const headerFolderName = document.getElementById('header-folder-name');
  const headerFolderDesc = document.getElementById('header-folder-desc');
  const inputSearchChannels = document.getElementById('input-search-channels');
  const chkGlobalSearch = document.getElementById('chk-global-search');
  const selectChannelSort = document.getElementById('select-channel-sort');
  const inputAddChannelHandle = document.getElementById('input-add-channel-handle');
  const btnAddChannelSubmit = document.getElementById('btn-add-channel-submit');
  const btnCreateFolder = document.getElementById('btn-create-folder');
  const btnEditActiveFolder = document.getElementById('btn-edit-active-folder');
  const btnDeleteActiveFolder = document.getElementById('btn-delete-active-folder');
  const btnExportBackup = document.getElementById('btn-export-backup');
  const btnImportBackup = document.getElementById('btn-import-backup');
  const btnCleanDuplicates = document.getElementById('btn-clean-duplicates');
  const btnCheckUnsubscribed = document.getElementById('btn-check-unsubscribed');
  const btnCloudSync = document.getElementById('btn-cloud-sync');
  const btnAutoCategorize = document.getElementById('btn-auto-categorize');
  const btnSyncSubscriptions = document.getElementById('btn-sync-subscriptions');
  const btnMoreTools = document.getElementById('btn-more-tools');
  const moreToolsMenu = document.getElementById('more-tools-menu');
  let isSyncingSubscriptions = false;
  let lastSyncDiagnostic = '';

  if (btnMoreTools && moreToolsMenu) {
    let focusFirstItemOnOpen = false;
    const getMenuItems = () => Array.from(moreToolsMenu.querySelectorAll('.opt-menu-item:not(:disabled)'));

    moreToolsMenu.addEventListener('toggle', (e) => {
      const isOpen = e.newState === 'open';
      btnMoreTools.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      if (isOpen && focusFirstItemOnOpen) {
        focusFirstItemOnOpen = false;
        const firstItem = getMenuItems()[0];
        if (firstItem) firstItem.focus();
      }
    });

    btnMoreTools.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (!moreToolsMenu.matches(':popover-open')) {
          focusFirstItemOnOpen = true;
          if (typeof moreToolsMenu.showPopover === 'function') {
            moreToolsMenu.showPopover({ source: btnMoreTools });
          }
        } else {
          const firstItem = getMenuItems()[0];
          if (firstItem) firstItem.focus();
        }
      }
    });

    moreToolsMenu.addEventListener('click', (e) => {
      if (e.target.closest('.opt-menu-item') && typeof moreToolsMenu.hidePopover === 'function') {
        moreToolsMenu.hidePopover();
      }
    });

    // Fallback for Chromium builds without Invoker Commands API (commandfor/command)
    if (!('commandForElement' in (typeof HTMLButtonElement !== 'undefined' ? HTMLButtonElement.prototype : {}))) {
      btnMoreTools.addEventListener('click', () => {
        if (typeof moreToolsMenu.togglePopover === 'function') {
          try { moreToolsMenu.togglePopover(); } catch (err) {}
        }
      });
    }

    if (!('focusGroup' in HTMLElement.prototype)) {
      const menuGroup = moreToolsMenu.querySelector('[focusgroup~="menu"]');
      if (menuGroup) {
        menuGroup.setAttribute('role', 'menu');
        getMenuItems().forEach(item => item.setAttribute('role', 'menuitem'));
        menuGroup.addEventListener('keydown', (e) => {
          if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
          const items = getMenuItems();
          if (items.length === 0) return;
          const current = items.indexOf(document.activeElement);
          let next = 0;
          if (e.key === 'End') {
            next = items.length - 1;
          } else if (e.key === 'ArrowUp') {
            next = current >= 0 ? (current - 1 + items.length) % items.length : items.length - 1;
          } else if (e.key === 'ArrowDown') {
            next = current >= 0 ? (current + 1) % items.length : 0;
          }
          e.preventDefault();
          items[next].focus({ preventScroll: true });
        });
      }
    }
  }

  // Bulk Action Bar Elements
  const bulkActionBar = document.getElementById('bulk-action-bar');
  const bulkSelectAll = document.getElementById('bulk-select-all');
  const bulkSelectionCount = document.getElementById('bulk-selection-count');
  const bulkFolderSelect = document.getElementById('bulk-folder-select');
  const bulkBtnApplyFolder = document.getElementById('bulk-btn-apply-folder');
  const bulkBtnRemoveSelected = document.getElementById('bulk-btn-remove-selected');
  let selectedChannelKeys = new Set();
  let activeSharedTabContext = null;

  // Modals (Native <dialog>)
  const folderModal = document.getElementById('folder-modal');
  const folderModalForm = document.getElementById('folder-modal-form');
  const modalFolderTitle = document.getElementById('modal-folder-title');
  const modalInputName = document.getElementById('modal-input-name');
  const modalInputIcon = document.getElementById('modal-input-icon');
  const modalInputColor = document.getElementById('modal-input-color');
  const modalEmojiChips = document.getElementById('modal-emoji-chips');
  const modalInputDesc = document.getElementById('modal-input-desc');
  const modalInputKeywords = document.getElementById('modal-input-keywords');
  const modalKeywordsPreview = document.getElementById('modal-keywords-preview');
  const modalChkAutoApply = document.getElementById('modal-chk-auto-apply');
  const modalBtnCancel = document.getElementById('modal-btn-cancel');
  const modalBtnSave = document.getElementById('modal-btn-save');

  const importModal = document.getElementById('import-modal');
  const importFileInput = document.getElementById('import-file-input');
  const importTextarea = document.getElementById('import-textarea');
  const importBtnCancel = document.getElementById('import-btn-cancel');
  const importBtnConfirm = document.getElementById('import-btn-confirm');

  // Subscribe Progress Modal
  const subscribeProgressModal = document.getElementById('subscribe-progress-modal');
  const progressModalTitle = document.getElementById('progress-modal-title');
  const progressModalChannelName = document.getElementById('progress-modal-channel-name');
  const progressModalCounter = document.getElementById('progress-modal-counter');
  const progressModalTrack = document.getElementById('progress-modal-track');
  const progressModalBar = document.getElementById('progress-modal-bar');
  const progressModalBtnCancel = document.getElementById('progress-modal-btn-cancel');
  let isSubscribeAborted = false;

  // Unsubscribe Confirmation Modal (Import)
  const unsubscribeConfirmModal = document.getElementById('unsubscribe-confirm-modal');
  const unsubBtnSelectAll = document.getElementById('unsub-btn-select-all');
  const unsubBtnDeselectAll = document.getElementById('unsub-btn-deselect-all');
  const unsubSelectedCounter = document.getElementById('unsub-selected-counter');
  const unsubChannelsListEl = document.getElementById('unsub-channels-list');
  const unsubModalBtnSkip = document.getElementById('unsub-modal-btn-skip');
  const unsubModalBtnConfirm = document.getElementById('unsub-modal-btn-confirm');

  // Check & Clean Unsubscribed Channels Modal
  const cleanupUnsubscribedModal = document.getElementById('cleanup-unsubscribed-modal');
  const cleanupBtnSelectAll = document.getElementById('cleanup-btn-select-all');
  const cleanupBtnDeselectAll = document.getElementById('cleanup-btn-deselect-all');
  const cleanupSelectedCounter = document.getElementById('cleanup-selected-counter');
  const cleanupChannelsListEl = document.getElementById('cleanup-channels-list');
  const cleanupModalBtnCancel = document.getElementById('cleanup-modal-btn-cancel');
  const cleanupModalBtnConfirm = document.getElementById('cleanup-modal-btn-confirm');

  // Reusable Confirm / Summary Dialog
  const confirmDialog = document.getElementById('confirm-dialog');
  const confirmDialogTitle = document.getElementById('confirm-dialog-title');
  const confirmDialogMessage = document.getElementById('confirm-dialog-message');
  const confirmDialogCancel = document.getElementById('confirm-dialog-cancel');
  const confirmDialogOk = document.getElementById('confirm-dialog-ok');

  [folderModal, importModal, unsubscribeConfirmModal, cleanupUnsubscribedModal, confirmDialog].forEach(setupDialogLightDismiss);

  function showConfirmDialog({ title = '確認操作', message = '', okText = '確定', cancelText = '取消', isAlert = false, isDanger = false }) {
    if (!confirmDialog || typeof confirmDialog.showModal !== 'function') {
      if (isAlert) {
        alert(message);
        return Promise.resolve(true);
      }
      return Promise.resolve(confirm(message));
    }
    return new Promise((resolve) => {
      confirmDialogTitle.textContent = title;
      confirmDialogMessage.textContent = message;
      confirmDialogOk.textContent = okText;
      confirmDialogOk.className = isDanger ? 'btn btn-primary opt-btn-danger-solid' : 'btn btn-primary';
      confirmDialogCancel.textContent = cancelText;
      confirmDialogCancel.style.display = isAlert ? 'none' : 'inline-flex';

      let settled = false;
      const done = (val) => {
        if (settled) return;
        settled = true;
        confirmDialogOk.onclick = null;
        confirmDialogCancel.onclick = null;
        confirmDialog.removeEventListener('close', onClose);
        closeDialog(confirmDialog);
        resolve(val);
      };
      const onClose = () => done(false);
      confirmDialogOk.onclick = () => done(true);
      confirmDialogCancel.onclick = () => done(false);
      confirmDialog.addEventListener('close', onClose, { once: true });
      openDialog(confirmDialog);
    });
  }

  function showInfoDialog(title, message) {
    return showConfirmDialog({ title, message, okText: '知道了', isAlert: true });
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

  function debounce(fn, delay = 120) {
    let timer = null;
    return function (...args) {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        fn.apply(this, args);
      }, delay);
    };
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

  let toastTimer = null;
  function showToast(msg, typeOrDuration = 2500, customDuration, options = null) {
    let toast = document.getElementById('opt-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'opt-toast';
      toast.className = 'opt-toast-bar';
      toast.setAttribute('role', 'status');
      toast.setAttribute('aria-live', 'polite');
      if (typeof toast.setAttribute === 'function') {
        toast.setAttribute('popover', 'manual');
      }
      document.body.appendChild(toast);
    }
    const isStringType = typeof typeOrDuration === 'string';
    const toastType = isStringType ? typeOrDuration : 'info';
    const opts = (customDuration && typeof customDuration === 'object') ? customDuration : options;
    const duration = typeof typeOrDuration === 'number'
      ? typeOrDuration
      : (typeof customDuration === 'number' ? customDuration : (opts && typeof opts.undoAction === 'function' ? 5500 : 3200));

    toast.style.borderLeftColor = toastType === 'success' ? '#4caf50' : (toastType === 'error' ? '#ff4d4f' : '#2196f3');
    toast.textContent = '';

    const msgSpan = document.createElement('span');
    msgSpan.textContent = String(msg || '');
    toast.appendChild(msgSpan);

    if (opts && typeof opts.undoAction === 'function') {
      const undoBtn = document.createElement('button');
      undoBtn.type = 'button';
      undoBtn.className = 'opt-toast-undo-btn';
      undoBtn.textContent = opts.undoLabel || '復原';
      undoBtn.addEventListener('click', async () => {
        if (toastTimer) {
          clearTimeout(toastTimer);
          toastTimer = null;
        }
        toast.classList.remove('show');
        if (typeof toast.hidePopover === 'function') {
          try { toast.hidePopover(); } catch (err) {}
        }
        try {
          await opts.undoAction();
        } catch (err) {
          showToast('復原失敗：' + (err?.message || '未知錯誤'), 'error');
        }
      });
      toast.appendChild(undoBtn);
    }

    toast.classList.add('show');
    if (typeof toast.showPopover === 'function') {
      try {
        if (!toast.matches?.(':popover-open')) toast.showPopover();
      } catch (err) {}
    }
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.classList.remove('show');
      if (typeof toast.hidePopover === 'function') {
        try { toast.hidePopover(); } catch (err) {}
      }
    }, duration);
  }

  function showUndoToast(msg, type = 'success') {
    showToast(msg, type, {
      undoLabel: '復原',
      undoAction: async () => {
        if (typeof YTFolderStorage.undoLastAction !== 'function') return;
        markLocalStorageWrite();
        const res = await YTFolderStorage.undoLastAction();
        if (res && res.success) {
          await loadData();
          showToast(`已復原「${res.label}」`, 'info');
        }
      }
    });
  }

  function parseYouTubeChannelInput(input) {
    if (!input) return null;
    const trimmed = String(input).trim();

    // Support full YouTube URLs
    try {
      if (trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.includes('youtube.com/')) {
        const urlObj = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
        const host = urlObj.hostname.toLowerCase();
        if (host !== 'www.youtube.com' && host !== 'youtube.com' && host !== 'm.youtube.com') {
          return null;
        }
        const path = urlObj.pathname;

        const handleMatch = path.match(/^\/(@[^\/\?]+)/);
        if (handleMatch) {
          return { id: handleMatch[1], handle: handleMatch[1] };
        }

        const channelMatch = path.match(/^\/channel\/(UC[a-zA-Z0-9_-]{22})/);
        if (channelMatch) {
          return { id: channelMatch[1], handle: '' };
        }

        const customMatch = path.match(/^\/(?:c|user)\/([^\/\?]+)/);
        if (customMatch) {
          return { id: `@${customMatch[1]}`, handle: `@${customMatch[1]}` };
        }
        return null;
      }
    } catch (e) {}

    if (trimmed.startsWith('@')) {
      return { id: trimmed, handle: trimmed };
    }
    if (/^UC[a-zA-Z0-9_-]{22}$/.test(trimmed)) {
      return { id: trimmed, handle: '' };
    }

    const cleanHandle = trimmed.startsWith('@') ? trimmed : `@${trimmed}`;
    return { id: cleanHandle, handle: cleanHandle };
  }

  function rebuildChannelLookupCache() {
    const nextMap = new Map();
    const nextSearch = new Map();
    if (allChannels && typeof allChannels === 'object') {
      for (const [k, c] of Object.entries(allChannels)) {
        if (!c || typeof c !== 'object') continue;
        if (k && k !== '__proto__' && k !== 'constructor' && k !== 'prototype') {
          nextMap.set(String(k).trim().toLowerCase(), c);
        }
        if (c.id) {
          nextMap.set(String(c.id).trim().toLowerCase(), c);
        }
        if (c.handle) {
          const nh = normalizeHandle(c.handle);
          if (nh) {
            nextMap.set(nh, c);
            nextMap.set('@' + nh, c);
          }
        }
        const key = c.id || c.handle || k;
        nextSearch.set(key, {
          nameLower: c.name ? String(c.name).toLowerCase() : '',
          handleLower: c.handle ? String(c.handle).toLowerCase() : '',
          idLower: c.id ? String(c.id).toLowerCase() : ''
        });
      }
    }
    const nextFolderNames = new Map();
    for (const f of allFolders) {
      if (!f || !Array.isArray(f.channels)) continue;
      for (const cid of f.channels) {
        if (!cid) continue;
        const lower = String(cid).trim().toLowerCase();
        let arr = nextFolderNames.get(lower);
        if (!arr) {
          arr = [];
          nextFolderNames.set(lower, arr);
        }
        if (!arr.includes(f.name)) arr.push(f.name);
      }
    }
    cachedChannelLookupByToken = nextMap;
    cachedSearchMetaByKey = nextSearch;
    cachedChannelFolderNames = nextFolderNames;
  }

  function updateSidebarFolderCountBadge(folderId, newCount) {
    const item = foldersListEl.querySelector(`.folder-item[data-folder-id="${CSS.escape ? CSS.escape(folderId) : folderId}"]`);
    if (!item) return;
    const meta = item.querySelector('.folder-item-meta');
    if (meta) {
      meta.textContent = folderId === '__uncategorized__'
        ? `${newCount} 個尚未分類`
        : `${newCount} 個頻道`;
    }
  }

  function setActiveSidebarItemInPlace(folderId) {
    foldersListEl.querySelectorAll('.folder-item').forEach(el => {
      el.classList.toggle('active', el.dataset.folderId === folderId);
    });
  }

  async function loadData({ skipRender = false } = {}) {
    const data = await YTFolderStorage.getAllData();
    allFolders = Array.isArray(data.folders) ? data.folders : [];
    allChannels = data.channels || {};
    uncategorizedChannels = Array.isArray(data.uncategorizedChannels)
      ? data.uncategorizedChannels
      : await YTFolderStorage.getUncategorizedChannels();

    rebuildChannelLookupCache();

    if (!activeFolderId && allFolders.length > 0) {
      activeFolderId = allFolders[0].id;
    } else if (activeFolderId && activeFolderId !== '__uncategorized__' && !allFolders.find(f => f.id === activeFolderId)) {
      activeFolderId = allFolders.length > 0 ? allFolders[0].id : null;
    }

    if (!skipRender) {
      renderFolders(inputSearchFolders ? inputSearchFolders.value : '');
      renderActiveFolderChannels(inputSearchChannels ? inputSearchChannels.value : '');
    }
  }

  function renderFolders(searchQuery) {
    folderCountBadge.textContent = `${allFolders.length} 個分組`;
    foldersListEl.innerHTML = '';

    const rawQuery = (searchQuery !== undefined && searchQuery !== null)
      ? searchQuery
      : (inputSearchFolders ? inputSearchFolders.value : '');
    const q = String(rawQuery || '').trim().toLowerCase();

    // 1. Normal Folders (Filtered if query present)
    const filteredFolders = q
      ? allFolders.filter(f => (f.name && f.name.toLowerCase().includes(q)) || (f.icon && f.icon.toLowerCase().includes(q)) || (f.description && f.description.toLowerCase().includes(q)))
      : allFolders;

    // Prebuild O(1) index lookup instead of O(F^2) findIndex per folder
    const folderIndexMap = new Map(allFolders.map((f, idx) => [f.id, idx]));
    const fragment = document.createDocumentFragment();

    filteredFolders.forEach((folder) => {
      const realIdx = folderIndexMap.get(folder.id) ?? -1;
      const count = folder.channels ? folder.channels.length : 0;
      const isActive = folder.id === activeFolderId;

      const item = document.createElement('div');
      item.className = `folder-item ${isActive ? 'active' : ''}`;
      item.dataset.folderId = folder.id;
      item.setAttribute('role', 'button');
      item.setAttribute('tabindex', '0');
      item.draggable = !q;
      item.innerHTML = `
        <div class="folder-item-left">
          <span class="folder-item-icon">${escapeHtml(folder.icon || '📁')}</span>
          <div class="folder-item-details">
            <div class="folder-item-name">${escapeHtml(folder.name)}</div>
            <div class="folder-item-meta">${count} 個頻道</div>
          </div>
        </div>
        <div class="folder-item-actions">
          <button type="button" class="btn-icon-sm btn-move-up" title="上移分組順序" aria-label="上移分組" ${(realIdx <= 0 || q) ? 'disabled style="opacity:0.3;"' : ''}>▲</button>
          <button type="button" class="btn-icon-sm btn-move-down" title="下移分組順序" aria-label="下移分組" ${(realIdx < 0 || realIdx === allFolders.length - 1 || q) ? 'disabled style="opacity:0.3;"' : ''}>▼</button>
          <button type="button" class="btn-icon-sm btn-edit" title="編輯分組" aria-label="編輯分組">✏️</button>
          <button type="button" class="btn-icon-sm btn-delete" title="刪除分組" aria-label="刪除分組">🗑️</button>
        </div>
      `;

      const selectFolder = () => {
        if (activeFolderId === folder.id) return;
        activeFolderId = folder.id;
        setActiveSidebarItemInPlace(folder.id);
        renderActiveFolderChannels(inputSearchChannels ? inputSearchChannels.value : '');
      };

      item.onclick = selectFolder;
      item.onkeydown = (e) => {
        if (e.target !== item) return;
        if (e.key === 'Enter' || e.key === ' ') {
          if (e.isComposing || e.keyCode === 229) return;
          e.preventDefault();
          selectFolder();
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          const next = item.nextElementSibling;
          if (next && next.classList.contains('folder-item')) next.focus();
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          const prev = item.previousElementSibling;
          if (prev && prev.classList.contains('folder-item')) prev.focus();
        }
      };

      // Drag-and-drop: reorder folders OR drop channel cards onto folder
      item.addEventListener('dragstart', (e) => {
        if (q) { e.preventDefault(); return; }
        draggedFolderId = folder.id;
        draggedChannelKeys = [];
        item.classList.add('dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', `folder:${folder.id}`);
        }
      });
      item.addEventListener('dragend', () => {
        draggedFolderId = null;
        item.classList.remove('dragging');
        foldersListEl.querySelectorAll('.drag-over').forEach(el => el.classList.remove('drag-over'));
      });
      item.addEventListener('dragover', (e) => {
        if ((draggedChannelKeys.length > 0 && folder.id !== activeFolderId) || (draggedFolderId && draggedFolderId !== folder.id)) {
          e.preventDefault();
          item.classList.add('drag-over');
        }
      });
      item.addEventListener('dragleave', () => item.classList.remove('drag-over'));
      item.addEventListener('drop', async (e) => {
        e.preventDefault();
        item.classList.remove('drag-over');
        if (draggedChannelKeys.length > 0 && folder.id !== activeFolderId) {
          const keys = draggedChannelKeys.slice();
          draggedChannelKeys = [];
          markLocalStorageWrite();
          const res = await YTFolderStorage.batchMoveChannels(activeFolderId, folder.id, keys);
          const countMoved = (res && typeof res.movedCount === 'number') ? res.movedCount : 0;
          selectedChannelKeys.clear();
          lastSelectedChannelIndex = -1;
          showToast(`已將 ${countMoved || keys.length} 個頻道拖曳至「${folder.name}」`, 'success');
          await loadData();
          return;
        }
        if (draggedFolderId && draggedFolderId !== folder.id) {
          const fromIdx = allFolders.findIndex(f => f.id === draggedFolderId);
          const toIdx = allFolders.findIndex(f => f.id === folder.id);
          draggedFolderId = null;
          if (fromIdx >= 0 && toIdx >= 0) {
            const [moved] = allFolders.splice(fromIdx, 1);
            allFolders.splice(toIdx, 0, moved);
            markLocalStorageWrite();
            await YTFolderStorage.reorderFolders(allFolders.map(f => f.id));
            renderFolders(inputSearchFolders ? inputSearchFolders.value : '');
            showToast('已更新分組順序', 'info');
          }
        }
      });

      item.querySelector('.btn-move-up').onclick = async (e) => {
        e.stopPropagation();
        if (realIdx > 0) {
          const temp = allFolders[realIdx];
          allFolders[realIdx] = allFolders[realIdx - 1];
          allFolders[realIdx - 1] = temp;
          markLocalStorageWrite();
          await YTFolderStorage.reorderFolders(allFolders.map(f => f.id));
          renderFolders(inputSearchFolders ? inputSearchFolders.value : '');
        }
      };

      item.querySelector('.btn-move-down').onclick = async (e) => {
        e.stopPropagation();
        if (realIdx >= 0 && realIdx < allFolders.length - 1) {
          const temp = allFolders[realIdx];
          allFolders[realIdx] = allFolders[realIdx + 1];
          allFolders[realIdx + 1] = temp;
          markLocalStorageWrite();
          await YTFolderStorage.reorderFolders(allFolders.map(f => f.id));
          renderFolders(inputSearchFolders ? inputSearchFolders.value : '');
        }
      };

      item.querySelector('.btn-edit').onclick = (e) => {
        e.stopPropagation();
        openEditFolderModal(folder);
      };

      item.querySelector('.btn-delete').onclick = (e) => {
        e.stopPropagation();
        confirmDeleteFolder(folder);
      };

      fragment.appendChild(item);
    });

    if (filteredFolders.length === 0 && q) {
      const emptyNote = document.createElement('div');
      emptyNote.style.cssText = 'padding: 16px 12px; font-size: 12.5px; color: var(--text-secondary); text-align: center;';
      emptyNote.textContent = `無符合「${q}」的分組`;
      fragment.appendChild(emptyNote);
    }

    // 2. Smart "未分類頻道" Item (show if no query or matches query)
    if (!q || '未分類頻道'.includes(q)) {
      const uncatItem = document.createElement('div');
      const isUncatActive = activeFolderId === '__uncategorized__';
      uncatItem.className = `folder-item ${isUncatActive ? 'active' : ''}`;
      uncatItem.dataset.folderId = '__uncategorized__';
      uncatItem.setAttribute('role', 'button');
      uncatItem.setAttribute('tabindex', '0');
      uncatItem.style.borderTop = '1px dashed var(--border)';
      uncatItem.style.marginTop = '8px';
      uncatItem.innerHTML = `
        <div class="folder-item-left">
          <span class="folder-item-icon">📂</span>
          <div class="folder-item-details">
            <div class="folder-item-name">未分類頻道</div>
            <div class="folder-item-meta">${uncategorizedChannels.length} 個尚未分類</div>
          </div>
        </div>
      `;
      const selectUncat = () => {
        if (activeFolderId === '__uncategorized__') return;
        activeFolderId = '__uncategorized__';
        setActiveSidebarItemInPlace('__uncategorized__');
        renderActiveFolderChannels(inputSearchChannels ? inputSearchChannels.value : '');
      };
      uncatItem.onclick = selectUncat;
      uncatItem.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          if (e.isComposing || e.keyCode === 229) return;
          e.preventDefault();
          selectUncat();
        }
      };
      fragment.appendChild(uncatItem);
    }

    foldersListEl.appendChild(fragment);
  }

  const CHANNEL_RENDER_BATCH_SIZE = 120;
  let bulkBarListenersBound = false;
  let gridDelegationBound = false;
  let currentlyDisplayedChannels = [];
  let lastSelectedChannelIndex = -1;
  let channelsIntersectionObserver = null;
  let renderedCount = 0;
  let renderedCheckboxesByIndex = [];
  let currentGridRenderMode = 'none';
  let currentGridOptionsHtml = '';
  let currentGridHasOtherFolders = false;
  let currentActiveFolderObj = null;
  let currentRenderSessionId = 0;

  function disconnectChannelsObserver() {
    if (channelsIntersectionObserver) {
      channelsIntersectionObserver.disconnect();
      channelsIntersectionObserver = null;
    }
  }

  function hydrateChannelCardSelect(selectEl) {
    if (!selectEl || selectEl.dataset.hydrated === '1') return;
    if (currentGridOptionsHtml) {
      selectEl.insertAdjacentHTML('beforeend', currentGridOptionsHtml);
    }
    selectEl.dataset.hydrated = '1';
  }

  function syncCheckboxAtIndex(i, checked) {
    if (i < 0 || i >= renderedCount) return;
    const cb = renderedCheckboxesByIndex[i] ||
      channelsGridEl.querySelector(`.channel-card[data-card-index="${i}"] .channel-card-checkbox`);
    if (cb) cb.checked = checked;
  }

  function setupChannelsGridDelegation() {
    if (gridDelegationBound || !channelsGridEl) return;
    gridDelegationBound = true;

    channelsGridEl.addEventListener('pointerdown', (e) => {
      const sel = e.target.closest('.select-folder-assign, .select-folder-move');
      if (sel) hydrateChannelCardSelect(sel);
    });

    channelsGridEl.addEventListener('focusin', (e) => {
      const sel = e.target.closest('.select-folder-assign, .select-folder-move');
      if (sel) hydrateChannelCardSelect(sel);
    });

    channelsGridEl.addEventListener('dragstart', (e) => {
      const card = e.target.closest('.channel-card');
      if (!card) return;
      const chKey = card.dataset.channelKey;
      if (!chKey) return;
      draggedFolderId = null;
      draggedChannelKeys = selectedChannelKeys.has(chKey)
        ? Array.from(selectedChannelKeys)
        : [chKey];
      card.classList.add('dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', draggedChannelKeys.join(','));
      }
    });

    channelsGridEl.addEventListener('dragend', (e) => {
      const card = e.target.closest('.channel-card');
      if (card) card.classList.remove('dragging');
      draggedChannelKeys = [];
      foldersListEl.querySelectorAll('.drag-over').forEach(el => el.classList.remove('drag-over'));
    });

    channelsGridEl.addEventListener('click', async (e) => {
      if (e.target.closest('#btn-load-more-channels')) {
        appendNextChannelBatch(currentRenderSessionId);
        return;
      }

      const card = e.target.closest('.channel-card');
      if (!card) return;

      const idx = Number(card.dataset.cardIndex);
      if (!Number.isInteger(idx) || idx < 0 || idx >= currentlyDisplayedChannels.length) return;
      const ch = currentlyDisplayedChannels[idx];
      if (!ch) return;

      const chk = e.target.closest('.channel-card-checkbox');
      if (chk) {
        e.stopPropagation();
        handleChannelSelection(idx, chk.checked, e.shiftKey);
        return;
      }

      const removeBtn = e.target.closest('.btn-remove-channel');
      if (removeBtn) {
        e.stopPropagation();
        if (!currentActiveFolderObj) return;
        const removeKey = ch.id || ch.handle;
        if (!removeKey) return;
        removeBtn.disabled = true;
        try {
          markLocalStorageWrite();
          await YTFolderStorage.removeChannelFromFolder(currentActiveFolderObj.id, removeKey, ch.handle || '');
          selectedChannelKeys.delete(removeKey);
          lastSelectedChannelIndex = -1;
          currentActiveFolderObj.channels = (currentActiveFolderObj.channels || []).filter(cid => {
            const cl = String(cid || '').toLowerCase();
            return cl !== String(removeKey).toLowerCase() && !(ch.handle && normalizeHandle(cid) === normalizeHandle(ch.handle));
          });
          card.remove();
          currentlyDisplayedChannels = currentlyDisplayedChannels.filter(item => (item.id || item.handle) !== removeKey);
          rebuildChannelLookupCache();
          updateSidebarFolderCountBadge(currentActiveFolderObj.id, currentActiveFolderObj.channels.length);
          updateBulkActionBar(currentlyDisplayedChannels);
          showToast(`已自「${currentActiveFolderObj.name}」移除「${ch.name || ch.handle || ch.id}」`, 'info');
        } catch (err) {
          removeBtn.disabled = false;
          showToast('移除頻道失敗：' + (err?.message || '未知錯誤'), 'error');
        }
        return;
      }

      if (e.target.closest('a, button, select, input')) return;
      const chKey = card.dataset.channelKey || ch.id || ch.handle || '';
      const isNowChecked = !selectedChannelKeys.has(chKey);
      syncCheckboxAtIndex(idx, isNowChecked);
      handleChannelSelection(idx, isNowChecked, e.shiftKey);
    });

    channelsGridEl.addEventListener('change', async (e) => {
      const assignSelect = e.target.closest('.select-folder-assign');
      if (assignSelect) {
        const card = assignSelect.closest('.channel-card');
        if (!card) return;
        const idx = Number(card.dataset.cardIndex);
        const ch = currentlyDisplayedChannels[idx];
        const targetFolderId = assignSelect.value;
        if (ch && targetFolderId) {
          assignSelect.disabled = true;
          try {
            markLocalStorageWrite();
            await YTFolderStorage.addChannelToFolder(targetFolderId, ch);
            const targetFolder = allFolders.find(f => f.id === targetFolderId);
            const chKey = ch.id || ch.handle;
            selectedChannelKeys.delete(chKey);
            lastSelectedChannelIndex = -1;
            if (targetFolder && Array.isArray(targetFolder.channels)) {
              targetFolder.channels.push(chKey);
              updateSidebarFolderCountBadge(targetFolder.id, targetFolder.channels.length);
            }
            uncategorizedChannels = uncategorizedChannels.filter(item => (item.id || item.handle) !== chKey);
            updateSidebarFolderCountBadge('__uncategorized__', uncategorizedChannels.length);
            headerFolderDesc.textContent = `共 ${uncategorizedChannels.length} 個尚未指派分組的頻道，可在下方快速指派分組！`;
            card.remove();
            currentlyDisplayedChannels = currentlyDisplayedChannels.filter(item => (item.id || item.handle) !== chKey);
            updateBulkActionBar(currentlyDisplayedChannels);
            showToast(`已將「${ch.name || ch.handle || ch.id}」指派至「${targetFolder?.name || '分組'}」`, 'success');
          } catch (err) {
            assignSelect.disabled = false;
            showToast('指派頻道失敗：' + (err?.message || '未知錯誤'), 'error');
          }
        }
        return;
      }

      const moveSelect = e.target.closest('.select-folder-move');
      if (moveSelect) {
        const card = moveSelect.closest('.channel-card');
        if (!card) return;
        const idx = Number(card.dataset.cardIndex);
        const ch = currentlyDisplayedChannels[idx];
        const targetFolderId = moveSelect.value;
        if (ch && currentActiveFolderObj && targetFolderId) {
          moveSelect.disabled = true;
          try {
            const targetFolder = allFolders.find(f => f.id === targetFolderId);
            const chKey = ch.id || ch.handle;
            markLocalStorageWrite();
            await YTFolderStorage.batchMoveChannels(currentActiveFolderObj.id, targetFolderId, [chKey]);
            selectedChannelKeys.delete(chKey);
            lastSelectedChannelIndex = -1;
            showToast(`已將「${ch.name || ch.handle || ch.id}」移至「${targetFolder?.name || '分組'}」`, 'success');
            await loadData();
          } catch (err) {
            moveSelect.disabled = false;
            showToast('移動頻道失敗：' + (err?.message || '未知錯誤'), 'error');
          }
        }
      }
    });
  }

  function updateBulkActionBar(displayedChannels) {
    if (!bulkActionBar) return;
    if (!displayedChannels || displayedChannels.length === 0) {
      bulkActionBar.style.display = 'none';
      selectedChannelKeys.clear();
      lastSelectedChannelIndex = -1;
      return;
    }

    // Prune stale/hidden selections whenever displayed list changes
    const visibleKeySet = new Set();
    for (let i = 0; i < displayedChannels.length; i++) {
      const k = displayedChannels[i]?.id || displayedChannels[i]?.handle;
      if (k) visibleKeySet.add(k);
    }
    for (const key of Array.from(selectedChannelKeys)) {
      if (!visibleKeySet.has(key)) {
        selectedChannelKeys.delete(key);
      }
    }

    bulkActionBar.style.display = 'flex';
    const count = selectedChannelKeys.size;
    const total = displayedChannels.length;
    const isUncat = !activeFolderId || activeFolderId === '__uncategorized__';

    if (bulkSelectionCount) {
      bulkSelectionCount.textContent = count > 0
        ? `已選擇 ${count} / ${total} 個頻道 (Shift 連選 / 拖曳至左側分組)`
        : `全選所有頻道 (0 / ${total})`;
    }
    if (bulkSelectAll) {
      bulkSelectAll.checked = count === total && total > 0;
      bulkSelectAll.indeterminate = count > 0 && count < total;
    }
    if (bulkFolderSelect) {
      const availableFolders = allFolders.filter(f => f.id !== activeFolderId);
      const sig = `${activeFolderId || ''}|${availableFolders.map(f => `${f.id}:${f.icon}:${f.name}`).join(',')}`;
      if (lastBulkSelectSig !== sig) {
        lastBulkSelectSig = sig;
        const currentVal = bulkFolderSelect.value;
        bulkFolderSelect.innerHTML = `<option value="">${isUncat ? '指派至分組...' : '移動至分組...'}</option>` +
          availableFolders.map(f => `<option value="${escapeHtml(f.id)}">${escapeHtml(f.icon || '📁')} ${escapeHtml(f.name)}</option>`).join('');
        if (currentVal && availableFolders.some(f => f.id === currentVal)) {
          bulkFolderSelect.value = currentVal;
        }
      }
    }
    if (bulkBtnApplyFolder) {
      bulkBtnApplyFolder.textContent = isUncat ? '指派' : '移動';
      bulkBtnApplyFolder.disabled = count === 0;
      bulkBtnApplyFolder.style.opacity = count === 0 ? '0.5' : '1';
    }
    if (bulkBtnRemoveSelected) {
      bulkBtnRemoveSelected.style.display = isUncat ? 'none' : 'inline-block';
      bulkBtnRemoveSelected.disabled = count === 0;
      bulkBtnRemoveSelected.style.opacity = count === 0 ? '0.5' : '1';
    }
  }

  function handleChannelSelection(index, isChecked, isShift) {
    if (!currentlyDisplayedChannels || currentlyDisplayedChannels.length === 0) return;
    if (isShift && lastSelectedChannelIndex >= 0 && lastSelectedChannelIndex < currentlyDisplayedChannels.length) {
      const start = Math.min(lastSelectedChannelIndex, index);
      const end = Math.max(lastSelectedChannelIndex, index);
      for (let i = start; i <= end; i++) {
        const item = currentlyDisplayedChannels[i];
        const k = item ? (item.id || item.handle) : null;
        if (k) {
          if (isChecked) selectedChannelKeys.add(k);
          else selectedChannelKeys.delete(k);
        }
      }
      const domStart = Math.max(0, start);
      const domEnd = Math.min(end, renderedCount - 1);
      for (let i = domStart; i <= domEnd; i++) {
        const item = currentlyDisplayedChannels[i];
        const k = item ? (item.id || item.handle) : null;
        syncCheckboxAtIndex(i, k ? selectedChannelKeys.has(k) : isChecked);
      }
    } else {
      const item = currentlyDisplayedChannels[index];
      const k = item ? (item.id || item.handle) : null;
      if (k) {
        if (isChecked) selectedChannelKeys.add(k);
        else selectedChannelKeys.delete(k);
      }
      syncCheckboxAtIndex(index, k ? selectedChannelKeys.has(k) : isChecked);
    }
    lastSelectedChannelIndex = index;

    updateBulkActionBar(currentlyDisplayedChannels);
  }

  function setupBulkActionBarListeners() {
    if (bulkBarListenersBound) return;
    bulkBarListenersBound = true;

    if (bulkSelectAll) {
      bulkSelectAll.onchange = () => {
        if (bulkSelectAll.checked) {
          currentlyDisplayedChannels.forEach(ch => {
            const k = ch.id || ch.handle;
            if (k) selectedChannelKeys.add(k);
          });
        } else {
          selectedChannelKeys.clear();
        }
        lastSelectedChannelIndex = -1;
        for (let i = 0; i < renderedCount; i++) {
          const cb = renderedCheckboxesByIndex[i];
          if (cb) cb.checked = bulkSelectAll.checked;
        }
        updateBulkActionBar(currentlyDisplayedChannels);
      };
    }

    if (bulkBtnApplyFolder) {
      bulkBtnApplyFolder.onclick = async () => {
        const targetFolderId = bulkFolderSelect?.value;
        if (!targetFolderId) {
          showToast('請先選擇要移入的目標分組', 'info');
          return;
        }
        if (selectedChannelKeys.size === 0) return;

        const keys = Array.from(selectedChannelKeys);
        const targetFolder = allFolders.find(f => f.id === targetFolderId);
        const actionWord = (!activeFolderId || activeFolderId === '__uncategorized__') ? '指派' : '移動';
        bulkBtnApplyFolder.disabled = true;
        try {
          markLocalStorageWrite();
          const res = await YTFolderStorage.batchMoveChannels(activeFolderId, targetFolderId, keys);
          if (!res || res.success === false) {
            showToast(`批次${actionWord}失敗`, 'error');
            return;
          }
          const movedCount = typeof res.movedCount === 'number' ? res.movedCount : 0;
          showToast(`已${actionWord} ${movedCount} 個頻道至「${targetFolder?.name || '目標分組'}」`, 'success');
          selectedChannelKeys.clear();
          lastSelectedChannelIndex = -1;
          await loadData();
        } catch (err) {
          showToast(`批次${actionWord}發生錯誤：` + (err?.message || '未知錯誤'), 'error');
        } finally {
          bulkBtnApplyFolder.disabled = selectedChannelKeys.size === 0;
        }
      };
    }

    if (bulkBtnRemoveSelected) {
      bulkBtnRemoveSelected.onclick = async () => {
        if (!activeFolderId || activeFolderId === '__uncategorized__') return;
        if (selectedChannelKeys.size === 0) return;

        const folder = allFolders.find(f => f.id === activeFolderId);
        const keys = Array.from(selectedChannelKeys);
        bulkBtnRemoveSelected.disabled = true;
        try {
          markLocalStorageWrite();
          const res = await YTFolderStorage.batchRemoveChannelsFromFolder(activeFolderId, keys);
          if (!res || res.success === false) {
            showToast('批次移除失敗', 'error');
            return;
          }
          const removedCount = typeof res.removedCount === 'number' ? res.removedCount : 0;
          selectedChannelKeys.clear();
          lastSelectedChannelIndex = -1;
          await loadData();
          if (removedCount > 0) {
            showUndoToast(`已自「${folder?.name || '此分組'}」移除 ${removedCount} 個頻道`, 'success');
          } else {
            showToast('沒有頻道被移除', 'info');
          }
        } catch (err) {
          showToast('批次移除發生錯誤：' + (err?.message || '未知錯誤'), 'error');
        } finally {
          bulkBtnRemoveSelected.disabled = selectedChannelKeys.size === 0;
        }
      };
    }
  }

  function buildChannelCardHtml(ch, defaultAvatar, mode, hasOtherFolders) {
    const safeAvatar = sanitizeAvatarUrl(ch.avatarUrl) || defaultAvatar;
    const chKey = ch.id || ch.handle || '';
    const chUrl = buildSafeExternalChannelUrl(ch);
    const globalFolderBadges = (mode === 'global')
      ? (cachedChannelFolderNames.get(String(chKey).toLowerCase()) || [])
          .slice(0, 3)
          .map(fn => `<span class="opt-global-folder-badge">${escapeHtml(fn)}</span>`).join(' ')
      : '';

    let actionsHtml = '';
    if (mode === 'uncategorized') {
      actionsHtml = `
        <div class="channel-card-actions">
          <select class="select-folder-assign input-text opt-card-select-assign" data-hydrated="0" aria-label="指派分組">
            <option value="">＋指派...</option>
          </select>
        </div>
      `;
    } else if (mode === 'folder') {
      actionsHtml = `
        <div class="channel-card-actions">
          ${hasOtherFolders ? `
            <select class="select-folder-move input-text opt-card-select-move" data-hydrated="0" aria-label="移動至其他分組" title="移動至其他分組">
              <option value="">移至...</option>
            </select>
          ` : ''}
          <button type="button" class="btn-icon-sm btn-remove-channel" title="自此分組移除" aria-label="自此分組移除">✕</button>
        </div>
      `;
    }

    return `
      <input type="checkbox" class="channel-card-checkbox opt-checkbox" data-channel-key="${escapeHtml(chKey)}" aria-label="選取 ${escapeHtml(ch.name || ch.handle || ch.id)}" ${selectedChannelKeys.has(chKey) ? 'checked' : ''} />
      <img class="channel-card-avatar" src="${escapeHtml(safeAvatar)}" data-default-src="${escapeHtml(defaultAvatar)}" loading="lazy" decoding="async" alt="" />
      <div class="channel-card-info">
        <a class="channel-card-title" href="${sanitizeUrl(chUrl)}" target="_blank" rel="noopener noreferrer" title="在 YouTube 開啟此頻道">${escapeHtml(ch.name || ch.handle || ch.id)}</a>
        <div class="channel-card-handle">${escapeHtml(ch.handle || ch.id)}</div>
        ${globalFolderBadges ? `<div>${globalFolderBadges}</div>` : ''}
      </div>
      ${actionsHtml}
    `;
  }

  function appendNextChannelBatch(renderSessionId) {
    if (renderSessionId !== currentRenderSessionId) return;

    const oldSentinel = document.getElementById('channels-load-more-sentinel');
    if (oldSentinel) {
      if (channelsIntersectionObserver) {
        channelsIntersectionObserver.unobserve(oldSentinel);
      }
      oldSentinel.remove();
    }

    const total = currentlyDisplayedChannels.length;
    const start = renderedCount;
    const end = Math.min(total, start + CHANNEL_RENDER_BATCH_SIZE);
    if (start >= end) {
      disconnectChannelsObserver();
      return;
    }

    const fragment = document.createDocumentFragment();
    const defaultAvatar = DEFAULT_AVATAR;

    for (let idx = start; idx < end; idx++) {
      const ch = currentlyDisplayedChannels[idx];
      const chKey = ch.id || ch.handle || '';
      const card = document.createElement('div');
      card.className = 'channel-card';
      card.draggable = currentGridRenderMode !== 'global';
      card.setAttribute('data-card-index', String(idx));
      card.setAttribute('data-channel-key', chKey);
      card.innerHTML = buildChannelCardHtml(ch, defaultAvatar, currentGridRenderMode, currentGridHasOtherFolders);
      renderedCheckboxesByIndex[idx] = card.querySelector('.channel-card-checkbox');
      fragment.appendChild(card);
    }

    renderedCount = end;
    channelsGridEl.appendChild(fragment);

    if (total > renderedCount) {
      const remaining = total - renderedCount;
      const sentinel = document.createElement('div');
      sentinel.id = 'channels-load-more-sentinel';
      sentinel.style.cssText = 'grid-column: 1 / -1; text-align: center; padding: 16px; color: var(--text-secondary); font-size: 13px;';
      sentinel.innerHTML = `
        <button type="button" class="btn btn-secondary" id="btn-load-more-channels">
          載入更多頻道（尚餘 ${remaining} 個）
        </button>
      `;
      channelsGridEl.appendChild(sentinel);

      if (typeof IntersectionObserver === 'function') {
        if (!channelsIntersectionObserver) {
          const scrollRoot = channelsGridEl.closest('.channels-grid-container') || null;
          channelsIntersectionObserver = new IntersectionObserver((entries) => {
            if (renderSessionId !== currentRenderSessionId) {
              disconnectChannelsObserver();
              return;
            }
            if (entries.some(entry => entry.isIntersecting)) {
              appendNextChannelBatch(currentRenderSessionId);
            }
          }, { root: scrollRoot, rootMargin: '250px' });
        }
        channelsIntersectionObserver.observe(sentinel);
      }
    } else {
      disconnectChannelsObserver();
    }
  }

  let lastActiveFolderId = null;

  function renderActiveFolderChannels(searchQuery) {
    setupBulkActionBarListeners();
    setupChannelsGridDelegation();
    disconnectChannelsObserver();
    currentRenderSessionId++;
    renderedCount = 0;
    renderedCheckboxesByIndex = [];

    const effectiveQuery = typeof searchQuery === 'string'
      ? searchQuery
      : (inputSearchChannels ? inputSearchChannels.value : '');
    const query = effectiveQuery.trim().toLowerCase();
    const totalLocalChannels = Object.keys(allChannels || {}).length;

    if (lastActiveFolderId !== activeFolderId) {
      selectedChannelKeys.clear();
      lastSelectedChannelIndex = -1;
      lastActiveFolderId = activeFolderId;
    }

    const sortChannelsList = (list) => {
      if (channelSortMode === 'name') {
        return [...list].sort((a, b) => String(a.name || a.handle || a.id || '').localeCompare(String(b.name || b.handle || b.id || ''), 'zh-Hant'));
      }
      if (channelSortMode === 'handle') {
        return [...list].sort((a, b) => String(a.handle || a.id || a.name || '').localeCompare(String(b.handle || b.id || b.name || ''), 'en'));
      }
      return list;
    };

    const matchesSearchMeta = (ch) => {
      if (!query) return true;
      const chKey = String(ch.id || ch.handle || '').toLowerCase();
      const meta = cachedSearchMetaByKey.get(chKey);
      if (meta !== undefined) return meta.includes(query);
      return (ch.name && ch.name.toLowerCase().includes(query)) ||
        (ch.handle && ch.handle.toLowerCase().includes(query)) ||
        (ch.id && ch.id.toLowerCase().includes(query));
    };

    // Global cross-folder search mode
    if (globalSearchEnabled && query) {
      headerFolderIcon.textContent = '🔎';
      headerFolderName.textContent = '全部範圍搜尋';
      btnEditActiveFolder.style.display = 'none';
      btnDeleteActiveFolder.style.display = 'none';
      inputAddChannelHandle.style.display = 'none';
      btnAddChannelSubmit.style.display = 'none';

      const seenGlobalKeys = new Set();
      let displayed = [];
      for (const ch of Object.values(allChannels || {})) {
        if (!ch) continue;
        const chKey = String(ch.id || ch.handle || '').toLowerCase();
        if (!chKey || seenGlobalKeys.has(chKey)) continue;
        if (typeof isSystemActionTitle === 'function' && (isSystemActionTitle(ch.name) || isSystemActionTitle(ch.handle) || isSystemActionTitle(ch.id))) continue;
        if (!matchesSearchMeta(ch)) continue;
        seenGlobalKeys.add(chKey);
        displayed.push(ch);
      }
      displayed = sortChannelsList(displayed);
      headerFolderDesc.textContent = `跨全部分組搜尋「${effectiveQuery.trim()}」，找到 ${displayed.length} 個頻道`;

      currentlyDisplayedChannels = displayed;
      channelsGridEl.innerHTML = '';
      if (displayed.length === 0) {
        currentGridRenderMode = 'none';
        currentActiveFolderObj = null;
        currentGridOptionsHtml = '';
        currentGridHasOtherFolders = false;
        channelsGridEl.innerHTML = `
          <div style="grid-column: 1 / -1; text-align: center; padding: 60px 0; color: var(--text-secondary); font-size: 14px;">
            全部範圍中找不到符合「${escapeHtml(query)}」的頻道
          </div>
        `;
        updateBulkActionBar([]);
        return;
      }

      updateBulkActionBar(displayed);
      currentGridRenderMode = 'global';
      currentActiveFolderObj = null;
      currentGridHasOtherFolders = false;
      currentGridOptionsHtml = allFolders
        .map(f => `<option value="${escapeHtml(f.id)}">${escapeHtml(f.icon || '📁')} ${escapeHtml(f.name)}</option>`)
        .join('');
      appendNextChannelBatch(currentRenderSessionId);
      return;
    }

    // Handling Smart "Uncategorized" Folder
    if (activeFolderId === '__uncategorized__') {
      headerFolderIcon.textContent = '📂';
      headerFolderName.textContent = '未分類頻道';
      headerFolderDesc.textContent = `共 ${uncategorizedChannels.length} 個尚未指派分組的頻道，可在下方快速指派分組！`;
      btnEditActiveFolder.style.display = 'none';
      btnDeleteActiveFolder.style.display = 'none';
      inputAddChannelHandle.style.display = 'none';
      btnAddChannelSubmit.style.display = 'none';

      let displayed = uncategorizedChannels.filter(ch =>
        typeof isSystemActionTitle !== 'function' || (!isSystemActionTitle(ch.name) && !isSystemActionTitle(ch.handle) && !isSystemActionTitle(ch.id))
      );
      if (query) {
        displayed = displayed.filter(matchesSearchMeta);
      }
      displayed = sortChannelsList(displayed);

      currentlyDisplayedChannels = displayed;
      channelsGridEl.innerHTML = '';
      if (displayed.length === 0) {
        currentGridRenderMode = 'none';
        currentActiveFolderObj = null;
        currentGridOptionsHtml = '';
        currentGridHasOtherFolders = false;
        if (query) {
          channelsGridEl.innerHTML = `
            <div style="grid-column: 1 / -1; text-align: center; padding: 60px 0; color: var(--text-secondary); font-size: 14px;">
              找不到符合「${escapeHtml(query)}」的未分類頻道
            </div>
          `;
        } else if (totalLocalChannels === 0) {
          channelsGridEl.innerHTML = `
            <div style="grid-column: 1 / -1; text-align: center; padding: 48px 24px; background: rgba(255,255,255,0.03); border: 1px dashed var(--border); border-radius: 12px; margin: 12px 0;">
              <div style="font-size: 32px; margin-bottom: 10px;">📭</div>
              <div style="font-size: 16px; font-weight: 600; color: var(--text-primary); margin-bottom: 8px;">尚未同步任何 YouTube 訂閱頻道</div>
              <div style="font-size: 13px; color: var(--text-secondary); max-width: 520px; margin: 0 auto 14px; line-height: 1.5;">
                點擊下方按鈕立即從目前登入的 YouTube 帳號擷取所有訂閱頻道，並依關鍵字自動歸入分組。
              </div>
              ${lastSyncDiagnostic ? `<div style="font-size: 12.5px; color: #ff8a80; background: rgba(255, 77, 79, 0.1); border: 1px solid rgba(255, 77, 79, 0.25); border-radius: 8px; padding: 10px 14px; max-width: 520px; margin: 0 auto 16px; line-height: 1.5;">${escapeHtml(lastSyncDiagnostic)}</div>` : ''}
              <div style="display: flex; gap: 10px; justify-content: center; flex-wrap: wrap;">
                <button type="button" class="btn btn-primary" id="btn-empty-sync-subs" ${isSyncingSubscriptions ? 'disabled' : ''}>${isSyncingSubscriptions ? '⏳ 同步中...' : '🔄 立即同步 YouTube 訂閱'}</button>
                <a class="btn btn-secondary" href="https://www.youtube.com/feed/channels" target="_blank" rel="noopener noreferrer">前往 YouTube 訂閱清單</a>
              </div>
            </div>
          `;
          const emptySyncBtn = document.getElementById('btn-empty-sync-subs');
          if (emptySyncBtn) {
            emptySyncBtn.addEventListener('click', () => {
              syncYouTubeSubscriptions({ isAutoFirstSync: false });
            });
          }
        } else {
          channelsGridEl.innerHTML = `
            <div style="grid-column: 1 / -1; text-align: center; padding: 60px 0; color: #4caf50; font-size: 15px;">
              🎉 太棒了！所有頻道都已經被妥善分組，沒有未分類頻道。
            </div>
          `;
        }
        updateBulkActionBar([]);
        return;
      }

      updateBulkActionBar(displayed);

      currentGridRenderMode = 'uncategorized';
      currentActiveFolderObj = null;
      currentGridHasOtherFolders = false;
      // Hoist folder option list HTML outside channel loop: O(F) once instead of O(N * F)
      currentGridOptionsHtml = allFolders
        .map(f => `<option value="${escapeHtml(f.id)}">${escapeHtml(f.icon || '📁')} ${escapeHtml(f.name)}</option>`)
        .join('');

      appendNextChannelBatch(currentRenderSessionId);
      return;
    }

    // Normal Folder View
    btnEditActiveFolder.style.display = 'inline-flex';
    btnDeleteActiveFolder.style.display = 'inline-flex';
    inputAddChannelHandle.style.display = 'block';
    btnAddChannelSubmit.style.display = 'inline-flex';

    const folder = allFolders.find(f => f.id === activeFolderId);
    if (!folder) {
      headerFolderIcon.textContent = '📁';
      headerFolderName.textContent = '未選擇分組';
      headerFolderDesc.textContent = '請從左側點選一個分組進行管理';
      channelsGridEl.innerHTML = `
        <div style="grid-column: 1 / -1; text-align: center; padding: 60px 0; color: var(--text-secondary);">
          請在左側點選或建立一個分組
        </div>
      `;
      currentGridRenderMode = 'none';
      currentActiveFolderObj = null;
      currentGridOptionsHtml = '';
      currentGridHasOtherFolders = false;
      updateBulkActionBar([]);
      return;
    }

    headerFolderIcon.textContent = folder.icon || '📁';
    headerFolderName.textContent = folder.name;
    headerFolderDesc.textContent = folder.description || `包含 ${folder.channels ? folder.channels.length : 0} 個頻道`;

    const channelIds = folder.channels || [];
    let displayedChannels = channelIds.map(id => {
      if (Object.prototype.hasOwnProperty.call(allChannels, id)) return allChannels[id];
      const idStr = String(id || '').trim();
      if (!idStr) return { id, name: id, handle: '', avatarUrl: '' };
      const idLower = idStr.toLowerCase();
      const normH = idLower.replace(/^@/, '');
      return cachedChannelLookupByToken.get(idLower) || (normH ? cachedChannelLookupByToken.get(normH) : null) || { id, name: id, handle: '', avatarUrl: '' };
    });

    if (query) {
      displayedChannels = displayedChannels.filter(matchesSearchMeta);
    }
    displayedChannels = sortChannelsList(displayedChannels);

    currentlyDisplayedChannels = displayedChannels;
    channelsGridEl.innerHTML = '';

    if (displayedChannels.length === 0) {
      currentGridRenderMode = 'none';
      currentActiveFolderObj = null;
      currentGridOptionsHtml = '';
      currentGridHasOtherFolders = false;
      if (query) {
        channelsGridEl.innerHTML = `
          <div style="grid-column: 1 / -1; text-align: center; padding: 60px 0; color: var(--text-secondary);">
            找不到符合「${escapeHtml(query)}」的頻道
          </div>
        `;
      } else if (totalLocalChannels === 0) {
        channelsGridEl.innerHTML = `
          <div style="grid-column: 1 / -1; text-align: center; padding: 48px 24px; color: var(--text-secondary);">
            <div style="margin-bottom: 12px;">尚未同步任何 YouTube 訂閱頻道，您可以先同步所有訂閱頻道或手動在上方輸入 handle 加入！</div>
            ${lastSyncDiagnostic ? `<div style="font-size: 12.5px; color: #ff8a80; max-width: 500px; margin: 0 auto 14px; line-height: 1.5;">${escapeHtml(lastSyncDiagnostic)}</div>` : ''}
            <button type="button" class="btn btn-primary" id="btn-folder-empty-sync-subs" ${isSyncingSubscriptions ? 'disabled' : ''}>${isSyncingSubscriptions ? '⏳ 同步中...' : '🔄 立即同步 YouTube 訂閱'}</button>
          </div>
        `;
        const folderEmptySyncBtn = document.getElementById('btn-folder-empty-sync-subs');
        if (folderEmptySyncBtn) {
          folderEmptySyncBtn.addEventListener('click', () => {
            syncYouTubeSubscriptions({ isAutoFirstSync: false });
          });
        }
      } else {
        channelsGridEl.innerHTML = `
          <div style="grid-column: 1 / -1; text-align: center; padding: 60px 0; color: var(--text-secondary);">
            此分組目前尚無頻道，可在上方輸入 handle (@handle) 或 ID 加入！
          </div>
        `;
      }
      updateBulkActionBar([]);
      return;
    }

    updateBulkActionBar(displayedChannels);

    currentGridRenderMode = 'folder';
    currentActiveFolderObj = folder;
    // Hoist move option list HTML outside channel loop: O(F) once instead of O(C * F)
    const otherFolders = allFolders.filter(f => f.id !== folder.id);
    currentGridHasOtherFolders = otherFolders.length > 0;
    currentGridOptionsHtml = currentGridHasOtherFolders
      ? otherFolders.map(f => `<option value="${escapeHtml(f.id)}">${escapeHtml(f.icon || '📁')} ${escapeHtml(f.name)}</option>`).join('')
      : '';

    appendNextChannelBatch(currentRenderSessionId);
  }

  // ---------------------------------------------------------------------------
  // Folder Creation & Editing Modal
  // ---------------------------------------------------------------------------
  const updateKeywordsPreview = debounce(async () => {
    if (!modalKeywordsPreview || !modalInputKeywords) return;
    const raw = modalInputKeywords.value.trim();
    if (!raw) {
      modalKeywordsPreview.textContent = '';
      return;
    }
    const keywords = raw.split(/[,，\n]/).map(k => k.trim()).filter(Boolean);
    if (keywords.length === 0) {
      modalKeywordsPreview.textContent = '';
      return;
    }
    try {
      let matchedCount = 0;
      if (editingFolderId && typeof YTFolderStorage.runAutoCategorization === 'function') {
        const res = await YTFolderStorage.runAutoCategorization({
          dryRun: true,
          folderIds: [editingFolderId],
          customKeywordsByFolder: { [editingFolderId]: keywords },
          includeCategorized: false
        });
        matchedCount = res?.matchedChannelsCount || 0;
      } else if (typeof YTFolderStorage.matchesAutoKeywords === 'function') {
        for (const ch of uncategorizedChannels) {
          if (YTFolderStorage.matchesAutoKeywords(ch, keywords)) matchedCount++;
        }
      }
      modalKeywordsPreview.textContent = matchedCount > 0
        ? `預覽：可自動配對 ${matchedCount} 個未分類頻道`
        : '預覽：目前沒有未分類頻道符合此關鍵字';
    } catch (err) {
      modalKeywordsPreview.textContent = '';
    }
  }, 180);

  if (modalEmojiChips) {
    modalEmojiChips.addEventListener('click', (e) => {
      const chip = e.target.closest('.opt-emoji-chip');
      if (!chip || !modalInputIcon) return;
      modalInputIcon.value = chip.dataset.emoji || '📁';
    });
  }

  if (modalInputKeywords) {
    modalInputKeywords.addEventListener('input', updateKeywordsPreview);
  }

  function openCreateFolderModal() {
    editingFolderId = null;
    modalFolderTitle.textContent = '建立新分組';
    modalInputName.value = '';
    modalInputIcon.value = '📁';
    if (modalInputColor) modalInputColor.value = '#2196f3';
    modalInputDesc.value = '';
    if (modalInputKeywords) modalInputKeywords.value = '';
    if (modalKeywordsPreview) modalKeywordsPreview.textContent = '';
    if (modalChkAutoApply) modalChkAutoApply.checked = true;
    openDialog(folderModal);
    modalInputName.focus();
  }

  function openEditFolderModal(folder) {
    editingFolderId = folder.id;
    modalFolderTitle.textContent = '編輯分組';
    modalInputName.value = folder.name || '';
    modalInputIcon.value = folder.icon || '📁';
    if (modalInputColor) modalInputColor.value = folder.color || '#2196f3';
    modalInputDesc.value = folder.description || '';
    if (modalInputKeywords) {
      modalInputKeywords.value = Array.isArray(folder.autoKeywords) ? folder.autoKeywords.join(', ') : '';
    }
    if (modalKeywordsPreview) modalKeywordsPreview.textContent = '';
    if (modalChkAutoApply) modalChkAutoApply.checked = false;
    openDialog(folderModal);
    modalInputName.focus();
    updateKeywordsPreview();
  }

  modalBtnCancel.onclick = () => {
    closeDialog(folderModal);
  };

  async function saveFolderFromModal() {
    const name = modalInputName.value.trim();
    const icon = modalInputIcon.value.trim() || '📁';
    const color = modalInputColor ? modalInputColor.value : undefined;
    const description = modalInputDesc.value.trim();
    const keywordsRaw = modalInputKeywords ? modalInputKeywords.value : '';
    const autoKeywords = keywordsRaw.split(/[,，\n]/).map(k => k.trim()).filter(Boolean);
    const shouldAutoApply = !!(modalChkAutoApply && modalChkAutoApply.checked && autoKeywords.length > 0);

    if (!name) {
      showToast('請輸入分組名稱', 'error');
      modalInputName.focus();
      return;
    }

    const payload = { name, icon, description, autoKeywords };
    if (color) payload.color = color;

    let savedFolderId = editingFolderId;
    try {
      markLocalStorageWrite();
      if (editingFolderId) {
        await YTFolderStorage.updateFolder(editingFolderId, payload);
      } else {
        const newFolder = await YTFolderStorage.addFolder(payload);
        savedFolderId = newFolder.id;
        activeFolderId = newFolder.id;
      }

      let autoMatched = 0;
      if (shouldAutoApply && savedFolderId && typeof YTFolderStorage.runAutoCategorization === 'function') {
        const catRes = await YTFolderStorage.runAutoCategorization({
          folderIds: [savedFolderId],
          includeCategorized: false
        });
        autoMatched = catRes?.matchedChannelsCount || 0;
      }

      closeDialog(folderModal);
      await loadData();
      if (autoMatched > 0) {
        showUndoToast(`已儲存「${name}」，並自動歸入 ${autoMatched} 個未分類頻道`, 'success');
      } else {
        showToast(editingFolderId ? `已更新分組「${name}」` : `已建立分組「${name}」`, 'success');
      }
    } catch (err) {
      showToast('儲存分組失敗：' + (err?.message || '未知錯誤'), 'error');
    }
  }

  if (folderModalForm) {
    folderModalForm.addEventListener('submit', (e) => {
      e.preventDefault();
      saveFolderFromModal();
    });
  } else if (modalBtnSave) {
    modalBtnSave.onclick = saveFolderFromModal;
  }

  async function confirmDeleteFolder(folder) {
    const ok = await showConfirmDialog({
      title: '刪除分組',
      message: `確定要刪除分組「${folder.name}」嗎？\n此動作不會取消訂閱頻道，僅移除此分組標籤。`,
      okText: '刪除',
      cancelText: '取消',
      isDanger: true
    });
    if (!ok) return;
    try {
      markLocalStorageWrite();
      await YTFolderStorage.deleteFolder(folder.id);
      await loadData();
      showUndoToast(`已刪除分組「${folder.name}」`, 'success');
    } catch (err) {
      showToast('刪除分組失敗：' + (err?.message || '未知錯誤'), 'error');
    }
  }

  // ---------------------------------------------------------------------------
  // Add Channel to Active Folder
  // ---------------------------------------------------------------------------
  async function handleAddChannel() {
    if (!activeFolderId || activeFolderId === '__uncategorized__') {
      showToast('請先選擇一個自訂分組', 'info');
      return;
    }

    const inputVal = inputAddChannelHandle.value.trim();
    if (!inputVal) return;

    const parsed = parseYouTubeChannelInput(inputVal);
    if (!parsed) {
      showToast('無法辨識的頻道格式，請輸入 @handle、UC 頻道 ID 或 YouTube 頻道網址', 'error');
      return;
    }

    let { id, handle } = parsed;

    // Cross-reference with existing channels dictionary (O(1) cached lookup)
    const normH = handle ? handle.replace(/^@/, '').toLowerCase() : '';
    const normId = id ? id.toLowerCase() : '';

    const existingCh = (normId ? cachedChannelLookupByToken.get(normId) : null) ||
      (normH ? cachedChannelLookupByToken.get(normH) : null) ||
      null;

    let channelName = existingCh?.name || handle || id;
    let avatarUrl = existingCh?.avatarUrl || '';

    // If channel is not yet in our dictionary, resolve canonical metadata
    if (!existingCh) {
      inputAddChannelHandle.disabled = true;
      btnAddChannelSubmit.disabled = true;
      btnAddChannelSubmit.textContent = '解析中...';
      try {
        if (typeof YTSubscriptionService !== 'undefined' && YTSubscriptionService.resolveChannelDetails) {
          const details = await YTSubscriptionService.resolveChannelDetails(parsed.handle || parsed.id);
          if (details) {
            if (details.id) id = details.id;
            if (details.name) channelName = details.name;
            if (details.handle) handle = details.handle;
            if (details.avatarUrl) avatarUrl = details.avatarUrl;
          }
        }
      } catch (err) {
        console.warn('[Options] Error resolving channel details:', err);
      } finally {
        inputAddChannelHandle.disabled = false;
        btnAddChannelSubmit.disabled = false;
        btnAddChannelSubmit.textContent = '加入頻道';
      }
    } else {
      id = existingCh.id || id;
      handle = existingCh.handle || handle;
    }

    const folder = allFolders.find(f => f.id === activeFolderId);
    markLocalStorageWrite();
    await YTFolderStorage.addChannelToFolder(activeFolderId, {
      id,
      handle: handle ? (handle.startsWith('@') ? handle : `@${handle}`) : '',
      name: channelName,
      avatarUrl
    });

    inputAddChannelHandle.value = '';
    showToast(`已將「${channelName}」加入「${folder?.name || '分組'}」！`, 'success');
    await loadData();
  }

  btnAddChannelSubmit.onclick = handleAddChannel;
  inputAddChannelHandle.onkeydown = (e) => {
    if (e.key === 'Enter') {
      if (e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      handleAddChannel();
    }
  };

  if (inputSearchFolders) {
    const debouncedFolderSearch = debounce((val) => renderFolders(val), 120);
    inputSearchFolders.addEventListener('compositionstart', () => { searchFoldersComposing = true; });
    inputSearchFolders.addEventListener('compositionend', (e) => {
      searchFoldersComposing = false;
      debouncedFolderSearch(e.target.value);
    });
    inputSearchFolders.addEventListener('input', (e) => {
      if (searchFoldersComposing || e.isComposing) return;
      debouncedFolderSearch(e.target.value);
    });
  }

  if (inputSearchChannels) {
    const debouncedChannelSearch = debounce((val) => renderActiveFolderChannels(val), 120);
    inputSearchChannels.addEventListener('compositionstart', () => { searchChannelsComposing = true; });
    inputSearchChannels.addEventListener('compositionend', (e) => {
      searchChannelsComposing = false;
      debouncedChannelSearch(e.target.value);
    });
    inputSearchChannels.addEventListener('input', (e) => {
      if (searchChannelsComposing || e.isComposing) return;
      debouncedChannelSearch(e.target.value);
    });
  }

  if (chkGlobalSearch) {
    chkGlobalSearch.addEventListener('change', () => {
      globalSearchEnabled = !!chkGlobalSearch.checked;
      renderActiveFolderChannels(inputSearchChannels ? inputSearchChannels.value : '');
    });
  }

  if (selectChannelSort) {
    selectChannelSort.addEventListener('change', () => {
      channelSortMode = selectChannelSort.value || 'default';
      renderActiveFolderChannels(inputSearchChannels ? inputSearchChannels.value : '');
    });
  }

  async function syncYouTubeSubscriptions({ isAutoFirstSync = false } = {}) {
    if (isSyncingSubscriptions) return;
    isSyncingSubscriptions = true;
    const originalBtnHtml = btnSyncSubscriptions ? btnSyncSubscriptions.innerHTML : '';
    if (btnSyncSubscriptions) {
      btnSyncSubscriptions.disabled = true;
      btnSyncSubscriptions.innerHTML = '<span>⏳</span><span>同步中...</span>';
    }
    const emptySyncBtn = document.getElementById('btn-empty-sync-subs');
    if (emptySyncBtn) {
      emptySyncBtn.disabled = true;
      emptySyncBtn.textContent = '⏳ 同步中...';
    }
    const folderEmptySyncBtn = document.getElementById('btn-folder-empty-sync-subs');
    if (folderEmptySyncBtn) {
      folderEmptySyncBtn.disabled = true;
      folderEmptySyncBtn.textContent = '⏳ 同步中...';
    }

    try {
      await YTFolderStorage.seedDefaultFolderKeywordsIfEmpty?.();
      const subsData = await YTSubscriptionService.fetchSubscribedChannels(true);
      const liveList = Array.isArray(subsData?.channelsList) ? subsData.channelsList : [];

      if (!subsData || !subsData.isLoggedIn || liveList.length === 0) {
        if (!subsData || !subsData.isLoggedIn) {
          lastSyncDiagnostic = subsData?.diagnosticHint || subsData?.fetchError || '無法取得 YouTube 登入狀態，請先在 Chrome 開啟 YouTube 並登入您的帳號後重試。';
        } else {
          lastSyncDiagnostic = subsData?.diagnosticHint || subsData?.fetchError || '未能從目前 YouTube 帳號讀取到已訂閱頻道，請確認切換的帳號或開啟訂閱清單頁面後再試。';
        }
        showToast(lastSyncDiagnostic, 'error', 5000);
        isSyncingSubscriptions = false;
        renderActiveFolderChannels(inputSearchChannels ? inputSearchChannels.value : '');
        return;
      }

      lastSyncDiagnostic = '';
      markLocalStorageWrite();
      const enrichRes = await YTFolderStorage.enrichChannelsMetadata(liveList, { onlyUncategorized: true });
      await loadData({ skipRender: true });

      const activeFolderChannelCount = allFolders.find(f => f.id === activeFolderId)?.channels?.length || 0;
      if (uncategorizedChannels.length > 0 && (isAutoFirstSync || activeFolderId === '__uncategorized__' || activeFolderChannelCount === 0)) {
        activeFolderId = '__uncategorized__';
      }
      renderFolders(inputSearchFolders ? inputSearchFolders.value : '');
      renderActiveFolderChannels(inputSearchChannels ? inputSearchChannels.value : '');

      const newCount = enrichRes?.newChannelsCount ?? 0;
      const autoCatCount = enrichRes?.autoCategorizedCount ?? 0;
      const uncatCount = uncategorizedChannels.length;
      let summary = `✅ 同步完成！共掃描 ${liveList.length} 個訂閱頻道（新增 ${newCount} 個、自動歸類 ${autoCatCount} 個、未分類 ${uncatCount} 個）`;
      if (subsData.isComplete === false) {
        summary += ' ⚠️ 部分分頁載入未完整，建議稍後再同步一次。';
      }
      showToast(summary, subsData.isComplete === false ? 'info' : 'success', 4500);
    } catch (err) {
      lastSyncDiagnostic = err?.message || '同步過程發生未預期錯誤';
      showToast(`❌ 同步訂閱失敗：${lastSyncDiagnostic}`, 'error', 5000);
      isSyncingSubscriptions = false;
      renderActiveFolderChannels(inputSearchChannels ? inputSearchChannels.value : '');
    } finally {
      isSyncingSubscriptions = false;
      if (btnSyncSubscriptions) {
        btnSyncSubscriptions.disabled = false;
        btnSyncSubscriptions.innerHTML = originalBtnHtml;
      }
    }
  }

  if (btnSyncSubscriptions) {
    btnSyncSubscriptions.addEventListener('click', () => {
      syncYouTubeSubscriptions({ isAutoFirstSync: false });
    });
  }

  if (btnAutoCategorize) {
    btnAutoCategorize.addEventListener('click', async () => {
      if (Object.keys(allChannels || {}).length === 0) {
        showToast('ℹ️ 目前尚未同步任何頻道，請先點擊上方「🔄 同步 YouTube 訂閱」！', 'info', 3500);
        return;
      }
      btnAutoCategorize.disabled = true;
      try {
        markLocalStorageWrite();
        const res = await YTFolderStorage.runAutoCategorization({ includeCategorized: false });
        await loadData();
        if (res && res.matchedChannelsCount > 0) {
          showUndoToast(`✨ 智慧歸類完成！已將 ${res.matchedChannelsCount} 個頻道歸入 ${res.affectedFolderIds.length} 個資料夾（共新增 ${res.totalAssignments} 筆歸類）`, 'success');
        } else {
          showToast('ℹ️ 目前沒有符合自動關鍵字的未分類頻道（請先在資料夾設定自動歸類關鍵字）', 'info');
        }
      } finally {
        btnAutoCategorize.disabled = false;
      }
    });
  }

  btnCreateFolder.onclick = openCreateFolderModal;
  btnEditActiveFolder.onclick = () => {
    const folder = allFolders.find(f => f.id === activeFolderId);
    if (folder) openEditFolderModal(folder);
  };
  btnDeleteActiveFolder.onclick = () => {
    const folder = allFolders.find(f => f.id === activeFolderId);
    if (folder) confirmDeleteFolder(folder);
  };

  // ---------------------------------------------------------------------------
  // Backup Export & Import
  // ---------------------------------------------------------------------------
  btnExportBackup.onclick = async () => {
    try {
      const jsonStr = await YTFolderStorage.exportData();
      let folderCount = allFolders.length;
      let channelCount = Object.keys(allChannels || {}).length;
      try {
        const parsed = JSON.parse(jsonStr);
        if (Array.isArray(parsed.folders)) folderCount = parsed.folders.length;
        if (parsed.channels && typeof parsed.channels === 'object') {
          channelCount = Array.isArray(parsed.channels) ? parsed.channels.length : Object.keys(parsed.channels).length;
        }
      } catch (e) {}
      const dateStr = new Date().toISOString().split('T')[0];
      const filename = `youtube_subscription_folders_backup_${dateStr}.json`;

      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      showToast(`💾 備份匯出成功！已下載 ${filename}（包含 ${folderCount} 個分組、${channelCount} 個頻道）`, 'success', 3500);
    } catch (err) {
      console.error('[Options] Export backup error:', err);
      showToast('❌ 匯出備份失敗，請稍後重試。', 'error', 3000);
    }
  };

  if (btnCheckUnsubscribed) {
    btnCheckUnsubscribed.onclick = handleCheckUnsubscribedChannels;
  }

  if (btnCloudSync) {
    btnCloudSync.onclick = async () => {
      if (isCloudSyncing) return;
      if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.sync) {
        await showInfoDialog('不支援雲端同步', '此瀏覽器環境不支援 chrome.storage.sync 雲端同步。');
        return;
      }
      const choice = await showConfirmDialog({
        title: 'Chrome 雲端分組骨架同步',
        message: '確定要立即與 Chrome 雲端雙向合併同步？\n系統將自動合併本機與雲端最新分組與頻道，保持多裝置一致。',
        okText: '立即同步',
        cancelText: '取消'
      });
      if (!choice) return;

      isCloudSyncing = true;
      btnCloudSync.disabled = true;
      showToast('☁️ 正在與 Chrome 雲端雙向同步分組骨架...', 'info');
      try {
        markLocalStorageWrite();
        const res = await YTFolderStorage.syncWithCloud('auto');
        if (res && res.success) {
          await loadData();
          showToast(`☁️ 成功完成雲端同步！共 ${res.count} 個分組 (${res.channelIdCount || 0} 個頻道標識)`, 'success');
        } else {
          await showInfoDialog('雲端同步失敗', res?.error || res?.reason || '超出配額或儲存錯誤');
        }
      } catch (err) {
        await showInfoDialog('雲端同步發生錯誤', err?.message || '未知錯誤');
      } finally {
        isCloudSyncing = false;
        btnCloudSync.disabled = false;
      }
    };
  }

  const MAX_BACKUP_FILE_BYTES = 20 * 1024 * 1024;
  function loadBackupFileIntoTextarea(file) {
    if (!file) return;
    if (file.name && !/\.json$/i.test(file.name)) {
      showToast('請選擇 .json 格式的備份檔案', 'error');
      return;
    }
    if (file.size > MAX_BACKUP_FILE_BYTES) {
      showToast('備份檔案過大（超過 20 MB）', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = (event) => {
      importTextarea.value = String(event.target?.result || '');
      showToast(`已載入備份檔案：${file.name}`, 'info');
    };
    reader.onerror = () => {
      showToast('讀取備份檔案失敗，請重試', 'error');
    };
    reader.readAsText(file);
  }

  btnImportBackup.onclick = () => {
    importFileInput.value = '';
    importTextarea.value = '';
    openDialog(importModal);
  };

  importBtnCancel.onclick = () => {
    closeDialog(importModal);
  };

  importFileInput.onchange = (e) => {
    loadBackupFileIntoTextarea(e.target.files?.[0]);
  };

  // Prevent browser from navigating away when dropping a file outside the dropzone
  document.addEventListener('dragover', (e) => {
    if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
  });
  document.addEventListener('drop', (e) => {
    if (e.dataTransfer?.files?.length) e.preventDefault();
  });

  // Drag-and-drop support for JSON backup files
  ['dragenter', 'dragover'].forEach(eventName => {
    importTextarea.addEventListener(eventName, (e) => {
      e.preventDefault();
      e.stopPropagation();
      importTextarea.style.borderColor = '#2196f3';
      importTextarea.style.background = 'rgba(33, 150, 243, 0.08)';
    });
  });

  ['dragleave', 'drop'].forEach(eventName => {
    importTextarea.addEventListener(eventName, (e) => {
      e.preventDefault();
      e.stopPropagation();
      importTextarea.style.borderColor = '';
      importTextarea.style.background = '';
    });
  });

  importTextarea.addEventListener('drop', (e) => {
    loadBackupFileIntoTextarea(e.dataTransfer?.files?.[0]);
  });

  /**
   * Prompts user with a modal to select which unsubscribed channels to clean from all folders
   */
  function promptCleanupUnsubscribed(unsubscribedChannels) {
    return new Promise((resolve) => {
      if (!cleanupUnsubscribedModal || !cleanupChannelsListEl) {
        resolve([]);
        return;
      }

      cleanupChannelsListEl.innerHTML = '';
      const selectedMap = new Map();
      unsubscribedChannels.forEach((ch, idx) => {
        const key = ch.id || ch.handle || `ch_${idx}`;
        selectedMap.set(key, false);
      });

      function updateUI() {
        let count = 0;
        for (const val of selectedMap.values()) {
          if (val) count++;
        }
        if (cleanupSelectedCounter) {
          cleanupSelectedCounter.textContent = `已選擇 ${count} / ${unsubscribedChannels.length} 個頻道`;
        }
        if (cleanupModalBtnConfirm) {
          cleanupModalBtnConfirm.textContent = `確認自所有分組清除 (${count})`;
          cleanupModalBtnConfirm.disabled = count === 0;
          cleanupModalBtnConfirm.style.opacity = count === 0 ? '0.5' : '1';
        }
      }

      const defaultAvatar = DEFAULT_AVATAR;
      const frag = document.createDocumentFragment();
      unsubscribedChannels.forEach((ch, idx) => {
        const row = document.createElement('div');
        row.className = 'unsub-channel-item';
        const safeAvatar = sanitizeAvatarUrl(ch.avatarUrl) || defaultAvatar;
        const chKey = ch.id || ch.handle || `ch_${idx}`;
        const chUrl = buildSafeExternalChannelUrl(ch);
        const foldersBadges = (ch.inFolders || []).map(fName =>
          `<span style="display: inline-block; font-size: 11px; padding: 2px 6px; border-radius: 4px; background: rgba(255,255,255,0.08); color: var(--text-secondary); margin-right: 4px;">${escapeHtml(fName)}</span>`
        ).join('');

        row.innerHTML = `
          <input type="checkbox" class="unsub-channel-checkbox" id="cleanup-chk-${idx}" />
          <img class="unsub-channel-avatar" src="${escapeHtml(safeAvatar)}" data-default-src="${escapeHtml(defaultAvatar)}" loading="lazy" decoding="async" alt="" />
          <div class="unsub-channel-info">
            <div style="display: flex; align-items: center; justify-content: space-between;">
              <a class="unsub-channel-name" href="${sanitizeUrl(chUrl)}" target="_blank" rel="noopener noreferrer" title="在 YouTube 開啟此頻道">${escapeHtml(ch.name || ch.handle || ch.id)}</a>
            </div>
            <div class="unsub-channel-handle">${escapeHtml(ch.handle || ch.id)}</div>
            <div style="margin-top: 4px;">${foldersBadges}</div>
          </div>
        `;

        const checkbox = row.querySelector('.unsub-channel-checkbox');
        checkbox.onchange = () => {
          selectedMap.set(chKey, checkbox.checked);
          updateUI();
        };

        frag.appendChild(row);
      });
      cleanupChannelsListEl.appendChild(frag);

      if (cleanupBtnSelectAll) {
        cleanupBtnSelectAll.onclick = () => {
          unsubscribedChannels.forEach((ch, idx) => {
            selectedMap.set(ch.id || ch.handle || `ch_${idx}`, true);
            const el = document.getElementById(`cleanup-chk-${idx}`);
            if (el) el.checked = true;
          });
          updateUI();
        };
      }

      if (cleanupBtnDeselectAll) {
        cleanupBtnDeselectAll.onclick = () => {
          unsubscribedChannels.forEach((ch, idx) => {
            selectedMap.set(ch.id || ch.handle || `ch_${idx}`, false);
            const el = document.getElementById(`cleanup-chk-${idx}`);
            if (el) el.checked = false;
          });
          updateUI();
        };
      }

      let settled = false;
      function cleanupAndClose(result) {
        if (settled) return;
        settled = true;
        cleanupUnsubscribedModal.removeEventListener('close', onDialogClose);
        closeDialog(cleanupUnsubscribedModal);
        if (cleanupModalBtnConfirm) cleanupModalBtnConfirm.onclick = null;
        if (cleanupModalBtnCancel) cleanupModalBtnCancel.onclick = null;
        if (cleanupBtnSelectAll) cleanupBtnSelectAll.onclick = null;
        if (cleanupBtnDeselectAll) cleanupBtnDeselectAll.onclick = null;
        resolve(result);
      }

      function onDialogClose() {
        cleanupAndClose([]);
      }
      cleanupUnsubscribedModal.addEventListener('close', onDialogClose, { once: true });

      if (cleanupModalBtnConfirm) {
        cleanupModalBtnConfirm.onclick = () => {
          const selected = unsubscribedChannels.filter((ch, idx) => selectedMap.get(ch.id || ch.handle || `ch_${idx}`));
          cleanupAndClose(selected);
        };
      }

      if (cleanupModalBtnCancel) {
        cleanupModalBtnCancel.onclick = () => {
          cleanupAndClose([]);
        };
      }

      updateUI();
      openDialog(cleanupUnsubscribedModal);
    });
  }

  /**
   * Checks all channels in folders & uncategorized against active YouTube subscriptions.
   * Prompts user with a modal to clean up any channels they have unsubscribed from.
   */
  async function handleCheckUnsubscribedChannels() {
    if (isCheckingUnsubscribed) return;
    isCheckingUnsubscribed = true;
    if (btnCheckUnsubscribed) btnCheckUnsubscribed.disabled = true;
    showToast('🔍 正在連線 YouTube 比對即時訂閱狀態...', 'info');

    try {
      let subsData;
      try {
        subsData = await YTSubscriptionService.fetchSubscribedChannels(true);
      } catch (err) {
        console.warn('[Options] Failed to fetch subscribed channels:', err);
      }

      if (!subsData || !subsData.isLoggedIn) {
        await showInfoDialog('尚未登入 YouTube', '未能檢測到 YouTube 登入狀態。\n請確認您已在瀏覽器中登入 YouTube，或於新分頁開啟 YouTube 後重試。');
        return;
      }

      // Task 2 Integrity Guard: Abort if pagination was incomplete to protect user data from accidental purging
      if (subsData.isComplete === false) {
        await showInfoDialog('訂閱清單不完整', 'YouTube 訂閱清單載入不完整（可能因網路超時或分頁中斷）。\n為保護您的分組資料避免誤刪，已安全中止退訂檢查，請稍後重試。');
        return;
      }

      // 1. Enrich existing channels' avatars and names with live data
      if (subsData.channelsList && subsData.channelsList.length > 0) {
        try {
          markLocalStorageWrite();
          const enriched = await YTFolderStorage.enrichChannelsMetadata(subsData.channelsList, { onlyUncategorized: true });
          if (enriched.updatedCount > 0) {
            await loadData();
          }
        } catch (e) {
          console.warn('[Options] Auto metadata enrichment error:', e);
        }
      }

      // 2. Reuse already-loaded in-memory snapshot and lookup map
      const folders = Array.isArray(allFolders) ? allFolders : [];
      const channels = allChannels || {};
      const uncategorized = Array.isArray(uncategorizedChannels) ? uncategorizedChannels : [];
      const channelByToken = cachedChannelLookupByToken;

      const channelMap = new Map(); // id/key -> { ch, folders: [folderName...] }

      folders.forEach(f => {
        if (Array.isArray(f.channels)) {
          f.channels.forEach(chRef => {
            if (!chRef) return;
            const refStr = String(chRef);
            const refLower = refStr.toLowerCase();
            const refNorm = normalizeHandle(refStr);
            const chObj = channels[refStr] ||
              channelByToken.get(refLower) ||
              (refNorm ? channelByToken.get(refNorm) : null) ||
              { id: refStr, name: refStr, handle: '', avatarUrl: '' };

            const key = (chObj.id || chObj.handle || refStr).toLowerCase();
            if (!channelMap.has(key)) {
              channelMap.set(key, { ch: chObj, folders: [f.name] });
            } else {
              const entry = channelMap.get(key);
              if (!entry.folders.includes(f.name)) {
                entry.folders.push(f.name);
              }
            }
          });
        }
      });

      uncategorized.forEach(ch => {
        const key = (ch.id || ch.handle || '').toLowerCase();
        if (key && !channelMap.has(key)) {
          channelMap.set(key, { ch, folders: ['未分類'] });
        }
      });

      // 3. Find channels in channelMap that are NOT subscribed on YouTube
      const unsubscribedFound = [];
      for (const [, entry] of channelMap.entries()) {
        const ch = entry.ch;
        const id = ch.id ? String(ch.id).trim() : '';
        const handle = ch.handle ? String(ch.handle).trim().toLowerCase() : '';
        const normHandle = handle.replace(/^@/, '');

        let isSub = false;
        const isInvalidSystemTitle = typeof isSystemActionTitle === 'function' &&
          (isSystemActionTitle(ch.name) || isSystemActionTitle(handle) || isSystemActionTitle(id));

        if (!isInvalidSystemTitle) {
          if (id && (subsData.channelIds.has(id) || subsData.channelIds.has(id.toLowerCase()))) {
            isSub = true;
          } else if (normHandle && (subsData.handles.has(normHandle) || subsData.handles.has('@' + normHandle))) {
            isSub = true;
          }
        }

        if (!isSub) {
          unsubscribedFound.push({
            ...ch,
            inFolders: entry.folders
          });
        }
      }

      if (unsubscribedFound.length === 0) {
        showToast('🎉 太棒了！所有分組內的頻道均在 YouTube 正常訂閱中，未發現已退訂的頻道。', 'success');
        return;
      }

      // 4. Open cleanup modal
      const toRemove = await promptCleanupUnsubscribed(unsubscribedFound);
      if (!toRemove || toRemove.length === 0) {
        showToast('已取消清除，保留所有頻道分組。', 'info');
        return;
      }

      showToast(`正在自所有分組與儲存庫清除 ${toRemove.length} 個已退訂頻道...`, 'info');
      try {
        markLocalStorageWrite();
        await YTFolderStorage.batchRemoveUnsubscribedChannels(toRemove, { purgeFromStorage: true });
        await loadData();
        showUndoToast(`✅ 已成功自所有分組中清除 ${toRemove.length} 個已退訂頻道！`, 'success');
      } catch (err) {
        console.error('[Options] Failed to batch remove unsubscribed channels:', err);
        await showInfoDialog('清除失敗', '清除頻道時發生錯誤，請重試。');
      }
    } finally {
      isCheckingUnsubscribed = false;
      if (btnCheckUnsubscribed) btnCheckUnsubscribed.disabled = false;
    }
  }

  /**
   * Prompts user with a modal to select which redundant channels to unsubscribe from
   */
  function promptUnsubscribeSelection(redundantChannels) {
    return new Promise((resolve) => {
      if (!unsubscribeConfirmModal || !unsubChannelsListEl) {
        resolve([]);
        return;
      }

      unsubChannelsListEl.innerHTML = '';
      const defaultAvatar = DEFAULT_AVATAR;

      // Default: select all
      const selectedMap = new Map();
      redundantChannels.forEach((ch, idx) => {
        const key = ch.id || ch.handle || `ch_${idx}`;
        selectedMap.set(key, true);
      });

      function updateUI() {
        let count = 0;
        for (const val of selectedMap.values()) {
          if (val) count++;
        }
        if (unsubSelectedCounter) {
          unsubSelectedCounter.textContent = `已選擇 ${count} / ${redundantChannels.length} 個頻道`;
        }
        if (unsubModalBtnConfirm) {
          unsubModalBtnConfirm.textContent = `確認取消所選訂閱 (${count})`;
          unsubModalBtnConfirm.disabled = count === 0;
          unsubModalBtnConfirm.style.opacity = count === 0 ? '0.5' : '1';
        }
      }

      const unsubFrag = document.createDocumentFragment();
      redundantChannels.forEach((ch, idx) => {
        const row = document.createElement('div');
        row.className = 'unsub-channel-item';
        const safeAvatar = sanitizeAvatarUrl(ch.avatarUrl) || defaultAvatar;
        const chKey = ch.id || ch.handle || `ch_${idx}`;
        const chUrl = buildSafeExternalChannelUrl(ch);

        row.innerHTML = `
          <input type="checkbox" class="unsub-channel-checkbox" id="unsub-chk-${idx}" checked />
          <img class="unsub-channel-avatar" src="${escapeHtml(safeAvatar)}" data-default-src="${escapeHtml(defaultAvatar)}" loading="lazy" decoding="async" alt="" />
          <div class="unsub-channel-info">
            <a class="unsub-channel-name" href="${sanitizeUrl(chUrl)}" target="_blank" rel="noopener noreferrer" title="在 YouTube 開啟此頻道">${escapeHtml(ch.name || ch.handle || ch.id)}</a>
            <div class="unsub-channel-handle">${escapeHtml(ch.handle ? ch.handle : (ch.id || ''))}</div>
          </div>
        `;

        const checkbox = row.querySelector('.unsub-channel-checkbox');
        checkbox.onchange = () => {
          selectedMap.set(chKey, checkbox.checked);
          updateUI();
        };

        unsubFrag.appendChild(row);
      });
      unsubChannelsListEl.appendChild(unsubFrag);

      if (unsubBtnSelectAll) {
        unsubBtnSelectAll.onclick = () => {
          redundantChannels.forEach((ch, idx) => {
            selectedMap.set(ch.id || ch.handle || `ch_${idx}`, true);
            const el = document.getElementById(`unsub-chk-${idx}`);
            if (el) el.checked = true;
          });
          updateUI();
        };
      }

      if (unsubBtnDeselectAll) {
        unsubBtnDeselectAll.onclick = () => {
          redundantChannels.forEach((ch, idx) => {
            selectedMap.set(ch.id || ch.handle || `ch_${idx}`, false);
            const el = document.getElementById(`unsub-chk-${idx}`);
            if (el) el.checked = false;
          });
          updateUI();
        };
      }

      let settled = false;
      function cleanupAndClose(result) {
        if (settled) return;
        settled = true;
        unsubscribeConfirmModal.removeEventListener('close', onDialogClose);
        closeDialog(unsubscribeConfirmModal);
        if (unsubModalBtnConfirm) unsubModalBtnConfirm.onclick = null;
        if (unsubModalBtnSkip) unsubModalBtnSkip.onclick = null;
        if (unsubBtnSelectAll) unsubBtnSelectAll.onclick = null;
        if (unsubBtnDeselectAll) unsubBtnDeselectAll.onclick = null;
        resolve(result);
      }

      function onDialogClose() {
        cleanupAndClose([]);
      }
      unsubscribeConfirmModal.addEventListener('close', onDialogClose, { once: true });

      if (unsubModalBtnConfirm) {
        unsubModalBtnConfirm.onclick = () => {
          const selected = redundantChannels.filter((ch, idx) => selectedMap.get(ch.id || ch.handle || `ch_${idx}`));
          cleanupAndClose(selected);
        };
      }

      if (unsubModalBtnSkip) {
        unsubModalBtnSkip.onclick = () => {
          cleanupAndClose([]);
        };
      }

      updateUI();
      openDialog(unsubscribeConfirmModal);
    });
  }

  importBtnConfirm.onclick = async () => {
    if (isImporting) return;
    const content = importTextarea.value.trim();
    if (!content) {
      showToast('請選擇檔案或貼上 JSON 內容', 'error');
      return;
    }

    isImporting = true;
    importBtnConfirm.disabled = true;

    const modeEl = document.querySelector('input[name="import-mode"]:checked');
    const importMode = modeEl ? modeEl.value : 'overwrite';
    const optDedupCategorized = document.getElementById('import-opt-dedup-categorized')?.checked !== false;
    const optSingleFolder = document.getElementById('import-opt-single-folder')?.checked !== false;
    const optAutoSubscribe = document.getElementById('import-opt-auto-subscribe')?.checked !== false;
    const optCheckUnsubscribed = document.getElementById('import-opt-check-unsubscribed')?.checked !== false;

    const setProgressPercent = (pct) => {
      if (progressModalBar) progressModalBar.style.width = `${pct}%`;
      if (progressModalTrack) progressModalTrack.setAttribute('aria-valuenow', String(pct));
    };

    try {
      // 1. First import and deduplicate data into storage (automatically adding them to folders)
      markLocalStorageWrite();
      const res = await YTFolderStorage.importData(content, {
        mergeWithExisting: importMode === 'merge',
        prioritizeCategorized: optDedupCategorized,
        singleFolderMode: optSingleFolder
      });

      closeDialog(importModal);

      let autoSubSummary = '';
      let unsubSummary = '';

      // 2. If Auto-Subscribe or Check-Unsubscribed is enabled, compare with YouTube subscriptions
      const shouldCheckSubs = (optAutoSubscribe || optCheckUnsubscribed);
      if (shouldCheckSubs) {
        if (subscribeProgressModal) {
          isSubscribeAborted = false;
          progressModalTitle.textContent = '🔔 正在比對 YouTube 訂閱狀態';
          progressModalChannelName.textContent = '連線 YouTube 查詢現有訂閱清單...';
          progressModalCounter.textContent = '分析中，請稍候...';
          progressModalBtnCancel.textContent = '中斷處理';
          setProgressPercent(15);
          openDialog(subscribeProgressModal);

          progressModalBtnCancel.onclick = () => {
            isSubscribeAborted = true;
            progressModalChannelName.textContent = '正在取消/中斷處理...';
          };
        }

        try {
          if (typeof YTSubscriptionService !== 'undefined' && typeof YTSubscriptionService.acquireExecutionTab === 'function') {
            activeSharedTabContext = await YTSubscriptionService.acquireExecutionTab();
          }

          // Compare against live YouTube subscriptions reusing shared execution tab
          const cmp = await YTSubscriptionService.compareSubscriptions(res.channelsList || [], { tabContext: activeSharedTabContext });

          if (!cmp.isLoggedIn) {
            autoSubSummary = `\n• YouTube 訂閱同步：未檢測到登入狀態，頻道已全部成功加入分組，但未能自動於 YouTube 同步訂閱（登入後可使用「一鍵同步」）。`;
          } else {
            // --- Part A: Auto-subscribe to missing channels in backup ---
            if (optAutoSubscribe && !isSubscribeAborted) {
              if (cmp.unsubscribed.length === 0) {
                autoSubSummary = `\n• YouTube 訂閱同步：備份內所有頻道 (${cmp.subscribed.length} 個) 均已在 YouTube 訂閱中。`;
              } else {
                progressModalTitle.textContent = `🔔 正在自動加入 YouTube 訂閱 (${cmp.unsubscribed.length} 個未訂閱頻道)`;
                progressModalBtnCancel.textContent = '中斷訂閱';
                setProgressPercent(0);

                const batchResult = await YTSubscriptionService.batchSubscribeWithProgress(cmp.unsubscribed, {
                  delayMs: 500,
                  shouldAbort: () => isSubscribeAborted,
                  tabContext: activeSharedTabContext,
                  onProgress: ({ index, total, displayName, status }) => {
                    const pct = Math.round((index / total) * 100);
                    setProgressPercent(pct);
                    progressModalCounter.textContent = `${index} / ${total} (${pct}%)`;
                    if (status === 'subscribing') {
                      progressModalChannelName.textContent = `正在訂閱：${displayName}`;
                    } else if (status === 'success') {
                      progressModalChannelName.textContent = `✅ 已成功訂閱：${displayName}`;
                    } else {
                      progressModalChannelName.textContent = `⚠️ 略過/處理中：${displayName}`;
                    }
                  }
                });

                // Mark newly subscribed channels in local storage with a single atomic write
                const newlySubscribedUpdates = batchResult.results
                  .filter(r => r.result && r.result.success && (r.channel?.id || r.channel?.handle))
                  .map(r => ({
                    ...r.channel,
                    id: r.result.channelId || r.channel.id,
                    isSubscribed: true
                  }));
                if (newlySubscribedUpdates.length > 0) {
                  markLocalStorageWrite();
                  await YTFolderStorage.batchUpdateChannels(newlySubscribedUpdates);
                }

                autoSubSummary = `\n• YouTube 訂閱同步：\n  - 原已訂閱：${cmp.subscribed.length} 個\n  - 本次自動新增訂閱：${batchResult.succeeded} 個`;
                if (batchResult.failed > 0) {
                  autoSubSummary += `\n  - 略過或未完成：${batchResult.failed} 個`;
                  const hasAuthError = batchResult.results.some(r => r.result && (r.result.error === 'SESSION_EXPIRED' || r.result.error === 'NOT_LOGGED_IN'));
                  if (hasAuthError) {
                    autoSubSummary += ` (原因：YouTube 登入階段已過期或未登入，請先於 YouTube 登入帳號)`;
                  }
                }
                if (isSubscribeAborted) {
                  autoSubSummary += ` (用戶已中斷剩餘訂閱)`;
                }
              }
            }

            // --- Part B: Check redundant subscriptions (absent from backup, still subscribed on YouTube) ---
            if (optCheckUnsubscribed && !isSubscribeAborted) {
              if (cmp.isComplete === false) {
                unsubSummary = `\n• YouTube 訂閱清理：⚠️ YouTube 訂閱清單載入不完整（可能因網路超時或分頁中斷），為保護您的訂閱安全，已自動略過取消訂閱步驟。`;
              } else if (cmp.redundantSubscribed.length === 0) {
                unsubSummary = `\n• YouTube 訂閱清理：已訂閱頻道全部與備份一致，無已刪除之多餘訂閱。`;
              } else {
                // Temporarily hide progress modal to let user choose channels to unsubscribe
                closeDialog(subscribeProgressModal);

                // Show confirmation modal and await user decision
                const channelsToUnsubscribe = await promptUnsubscribeSelection(cmp.redundantSubscribed);

                if (channelsToUnsubscribe && channelsToUnsubscribe.length > 0) {
                  // User chose to unsubscribe from selected channels
                  if (subscribeProgressModal) {
                    isSubscribeAborted = false;
                    progressModalTitle.textContent = `⚠️ 正在取消 YouTube 訂閱 (${channelsToUnsubscribe.length} 個頻道)`;
                    progressModalBtnCancel.textContent = '中斷退訂';
                    setProgressPercent(0);
                    progressModalCounter.textContent = `0 / ${channelsToUnsubscribe.length}`;
                    progressModalChannelName.textContent = '準備執行取消訂閱...';
                    openDialog(subscribeProgressModal);
                  }

                  const unsubBatchResult = await YTSubscriptionService.batchUnsubscribeWithProgress(channelsToUnsubscribe, {
                    delayMs: 500,
                    shouldAbort: () => isSubscribeAborted,
                    tabContext: activeSharedTabContext,
                    onProgress: ({ index, total, displayName, status }) => {
                      const pct = Math.round((index / total) * 100);
                      setProgressPercent(pct);
                      progressModalCounter.textContent = `${index} / ${total} (${pct}%)`;
                      if (status === 'unsubscribing') {
                        progressModalChannelName.textContent = `正在取消訂閱：${displayName}`;
                      } else if (status === 'success') {
                        progressModalChannelName.textContent = `✅ 已成功取消訂閱：${displayName}`;
                      } else {
                        progressModalChannelName.textContent = `⚠️ 略過/處理中：${displayName}`;
                      }
                    }
                  });

                  unsubSummary = `\n• YouTube 訂閱清理（取消訂閱）：\n  - 備份已刪除之訂閱頻道：${cmp.redundantSubscribed.length} 個\n  - 本次成功取消訂閱：${unsubBatchResult.succeeded} 個`;
                  if (unsubBatchResult.failed > 0) {
                    unsubSummary += `\n  - 略過或未完成：${unsubBatchResult.failed} 個`;
                    const hasUnsubAuthError = unsubBatchResult.results.some(r => r.result && (r.result.error === 'SESSION_EXPIRED' || r.result.error === 'NOT_LOGGED_IN'));
                    if (hasUnsubAuthError) {
                      unsubSummary += ` (原因：YouTube 登入階段已過期或未登入，請先於 YouTube 登入帳號)`;
                    }
                  }
                  if (isSubscribeAborted) {
                    unsubSummary += ` (用戶已中斷剩餘處理)`;
                  }
                } else {
                  unsubSummary = `\n• YouTube 訂閱清理：已保留現有 ${cmp.redundantSubscribed.length} 個未在備份中的訂閱頻道。`;
                }
              }
            }
          }
        } catch (subErr) {
          console.error('[Options] Subscription sync error:', subErr);
          autoSubSummary = `\n• YouTube 訂閱同步：比對時發生問題 (${subErr.message})，頻道已成功匯入分組。`;
        } finally {
          if (activeSharedTabContext && typeof YTSubscriptionService.releaseExecutionTab === 'function') {
            await YTSubscriptionService.releaseExecutionTab(activeSharedTabContext);
            activeSharedTabContext = null;
          }
          closeDialog(subscribeProgressModal);
        }
      }

      let msg = `• 模式：${importMode === 'merge' ? '與現有分組合併' : '覆蓋現有分組'}\n`;
      msg += `• 分組總數：${res.folderCount} 組\n`;
      msg += `• 頻道總數：${res.channelCount} 個\n`;

      if (res.removedDuplicates > 0) {
        msg += `• 自動清理重複：${res.removedDuplicates} 個（已分類頻道優先保留）\n`;
        if (res.stats) {
          if (res.stats.dupUncategorizedRemoved > 0) {
            msg += `  - 清理已分類之未分類重複：${res.stats.dupUncategorizedRemoved} 個\n`;
          }
          if (res.stats.dupAcrossFolders > 0) {
            msg += `  - 清理跨分組重複：${res.stats.dupAcrossFolders} 個\n`;
          }
          if (res.stats.dupInSameFolder > 0) {
            msg += `  - 清理同分組內重複：${res.stats.dupInSameFolder} 個\n`;
          }
        }
      } else {
        msg += `• 重複檢查：無多餘重複頻道。\n`;
      }

      if (autoSubSummary) {
        msg += autoSubSummary + '\n';
      }
      if (unsubSummary) {
        msg += unsubSummary + '\n';
      }

      await loadData();
      await showInfoDialog('備份匯入成功', msg.trim());
    } catch (err) {
      await showInfoDialog('匯入失敗', '請確認 JSON 格式是否正確：' + (err?.message || '未知錯誤'));
    } finally {
      isImporting = false;
      importBtnConfirm.disabled = false;
    }
  };

  if (btnCleanDuplicates) {
    btnCleanDuplicates.onclick = async () => {
      const ok = await showConfirmDialog({
        title: '清理重複頻道',
        message: '確定要檢查並清理目前儲存庫中的重複頻道嗎？\n\n清理規則：\n1. 優先保留已加入分組（已分類）的頻道\n2. 自動清除同分組與跨分組的重複頻道項目\n3. 自動清除未分類頻道中已被歸類的重複項',
        okText: '開始清理',
        cancelText: '取消'
      });
      if (!ok) return;
      try {
        markLocalStorageWrite();
        const res = await YTFolderStorage.cleanDuplicates(true);
        let msg = `• 目前分組數：${res.folderCount} 組\n• 頻道總數：${res.channelCount} 個\n`;
        if (res.removedCount > 0) {
          msg += `• 共清理了 ${res.removedCount} 個重複項目：\n`;
          if (res.stats.dupUncategorizedRemoved > 0) msg += `  - 刪除已分類之未分類重複：${res.stats.dupUncategorizedRemoved} 個\n`;
          if (res.stats.dupAcrossFolders > 0) msg += `  - 刪除跨分組重複：${res.stats.dupAcrossFolders} 個\n`;
          if (res.stats.dupInSameFolder > 0) msg += `  - 刪除同分組內重複：${res.stats.dupInSameFolder} 個\n`;
        } else {
          msg += `• 檢查完畢：未發現任何重複頻道。`;
        }
        await loadData();
        if (res.removedCount > 0) {
          showUndoToast(`已清理 ${res.removedCount} 個重複頻道`, 'success');
        }
        await showInfoDialog('清理完成', msg.trim());
      } catch (err) {
        await showInfoDialog('清理失敗', '清理過程中發生錯誤：' + (err?.message || '未知錯誤'));
      }
    };
  }

  // Global keyboard shortcuts (/ or Ctrl+K focus search, Ctrl+A select all cards, Escape clear selection)
  document.addEventListener('keydown', (e) => {
    const active = document.activeElement;
    const isEditingText = active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT' || active.isContentEditable);
    const anyDialogOpen = [folderModal, importModal, unsubscribeConfirmModal, cleanupUnsubscribedModal, subscribeProgressModal, confirmDialog].some(d => d && (d.open || d.classList.contains('show')));
    if (anyDialogOpen) return;

    if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') || (!isEditingText && e.key === '/')) {
      if (inputSearchChannels) {
        e.preventDefault();
        inputSearchChannels.focus();
        inputSearchChannels.select?.();
      }
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && !isEditingText && currentlyDisplayedChannels.length > 0) {
      e.preventDefault();
      currentlyDisplayedChannels.forEach(ch => {
        const k = ch.id || ch.handle;
        if (k) selectedChannelKeys.add(k);
      });
      for (let i = 0; i < renderedCount; i++) {
        const cb = renderedCheckboxesByIndex[i];
        if (cb) cb.checked = true;
      }
      updateBulkActionBar(currentlyDisplayedChannels);
      return;
    }

    if (e.key === 'Escape' && !isEditingText && selectedChannelKeys.size > 0) {
      selectedChannelKeys.clear();
      lastSelectedChannelIndex = -1;
      for (let i = 0; i < renderedCount; i++) {
        const cb = renderedCheckboxesByIndex[i];
        if (cb) cb.checked = false;
      }
      updateBulkActionBar(currentlyDisplayedChannels);
    }
  });

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
    let optionsReloadTimer = null;
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === 'local' && (changes.yt_folders || changes.yt_channels || changes.yt_settings)) {
        if (Date.now() < suppressOwnStorageEchoUntil) return;
        if (optionsReloadTimer) clearTimeout(optionsReloadTimer);
        optionsReloadTimer = setTimeout(() => {
          optionsReloadTimer = null;
          loadData();
        }, 150);
      }
    });
  }

  window.addEventListener('pagehide', () => {
    isSubscribeAborted = true;
    if (activeSharedTabContext && typeof YTSubscriptionService !== 'undefined' && typeof YTSubscriptionService.releaseExecutionTab === 'function') {
      YTSubscriptionService.releaseExecutionTab(activeSharedTabContext);
      activeSharedTabContext = null;
    }
  });

  // Initial Load with optional ?folder=<id> deep-link
  const initialFolderParam = (() => {
    try {
      return new URLSearchParams(window.location.search).get('folder') || '';
    } catch (e) {
      return '';
    }
  })();
  if (initialFolderParam) {
    activeFolderId = initialFolderParam;
  }

  await loadData();
  if (Object.keys(allChannels || {}).length === 0 && !initialFolderParam) {
    await syncYouTubeSubscriptions({ isAutoFirstSync: true });
  }
});
