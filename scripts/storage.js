/**
 * YouTube Subscription Folders - Storage Helper
 * Provides unified access to chrome.storage.local with pre-bundled fallback data.
 * Enhanced with intelligent channel deduplication (prioritizing categorized channels).
 */

const YTFolderStorage = (() => {
  const STORAGE_KEYS = {
    FOLDERS: 'yt_folders',
    CHANNELS: 'yt_channels',
    SETTINGS: 'yt_settings',
    INITIALIZED: 'yt_initialized',
    UNDO_HISTORY: 'yt_undo_history'
  };

  const MAX_UNDO_HISTORY = 10;

  function isForbiddenKey(key) {
    return key === '__proto__' || key === 'constructor' || key === 'prototype';
  }

  function cloneDefaultSettings() {
    return {
      ...DEFAULT_SETTINGS,
      selectedFeedFolderIds: [],
      mutedFeedFolderIds: [],
      expandedFolders: {}
    };
  }

  function deepCloneSimple(val) {
    if (val === null || val === undefined || typeof val !== 'object') return val;
    if (Array.isArray(val)) return val.map(deepCloneSimple);
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      if (!isForbiddenKey(k)) out[k] = deepCloneSimple(v);
    }
    return out;
  }

  const DEFAULT_SETTINGS = {
    hideWatched: false,
    hideShorts: false,
    onlyLive: false,
    onlyShowLive: false,
    showInSidebar: true,
    showFeedFilter: true,
    activeFeedFolderId: 'all',
    selectedFeedFolderIds: [],
    mutedFeedFolderIds: [],
    feedDurationFilter: 'all',
    feedFilterExpanded: false,
    expandedFolders: {},
    dismissedOnboarding: false,
    seededDefaultKeywords: false
  };

  function normalizeHandle(h) {
    if (!h) return '';
    return String(h).trim().toLowerCase().replace(/^@/, '');
  }

  function checkSystemActionTitle(title) {
    if (!title) return false;
    if (typeof isSystemActionTitle === 'function') {
      return isSystemActionTitle(title);
    }
    if (typeof globalThis !== 'undefined' && typeof globalThis.isSystemActionTitle === 'function') {
      return globalThis.isSystemActionTitle(title);
    }
    if (typeof YT_INITIAL_DATA !== 'undefined' && typeof YT_INITIAL_DATA.isSystemActionTitle === 'function') {
      return YT_INITIAL_DATA.isSystemActionTitle(title);
    }
    if (typeof require !== 'undefined') {
      try {
        const initData = require('./initial_data.js');
        if (typeof initData.isSystemActionTitle === 'function') {
          return initData.isSystemActionTitle(title);
        }
      } catch (e) {}
    }
    return false;
  }

  const ALLOWED_AVATAR_HOSTS = [
    'yt3.ggpht.com',
    'yt3.googleusercontent.com',
    'lh3.googleusercontent.com',
    'ytimg.com',
    'youtube.com',
    'gstatic.com'
  ];

  function isSafeRegexPattern(pattern, flags = '') {
    if (typeof YTFolderUtils !== 'undefined' && YTFolderUtils && typeof YTFolderUtils.isSafeRegexPattern === 'function') {
      return YTFolderUtils.isSafeRegexPattern(pattern, flags);
    }
    if (typeof globalThis !== 'undefined' && globalThis.YTFolderUtils && typeof globalThis.YTFolderUtils.isSafeRegexPattern === 'function') {
      return globalThis.YTFolderUtils.isSafeRegexPattern(pattern, flags);
    }
    if (!pattern || typeof pattern !== 'string' || pattern.length > 80) return false;
    if (flags && !/^[imu]{0,3}$/.test(flags)) return false;
    if (/\\[1-9]|\\[k]<|\(\?[=!<]/.test(pattern)) return false;

    const stack = [];
    let inCharClass = false;
    let totalQuantifiers = 0;
    let unboundedWildcards = 0;

    for (let i = 0; i < pattern.length; i++) {
      const ch = pattern[i];
      if (ch === '\\') { i++; continue; }
      if (ch === '[' && !inCharClass) { inCharClass = true; continue; }
      if (ch === ']' && inCharClass) { inCharClass = false; continue; }
      if (inCharClass) continue;

      if (ch === '(') {
        if (stack.length >= 3) return false;
        stack.push({ hasQuantifier: false, hasAlternation: false });
      } else if (ch === '|') {
        if (stack.length > 0) stack[stack.length - 1].hasAlternation = true;
      } else if (ch === ')') {
        if (stack.length === 0) return false;
        const frame = stack.pop();
        const next = pattern[i + 1];
        const groupIsQuantified = next === '*' || next === '+' || next === '?' || next === '{';
        if (groupIsQuantified && (frame.hasQuantifier || frame.hasAlternation)) {
          return false;
        }
        if (stack.length > 0 && (frame.hasQuantifier || groupIsQuantified)) {
          stack[stack.length - 1].hasQuantifier = true;
        }
      } else if (ch === '*' || ch === '+' || ch === '{') {
        totalQuantifiers++;
        if (totalQuantifiers > 3) return false;
        if (i > 0 && pattern[i - 1] === '.' && (ch === '*' || ch === '+')) {
          unboundedWildcards++;
          if (unboundedWildcards > 2) return false;
        }
        if (stack.length > 0) stack[stack.length - 1].hasQuantifier = true;
      }
    }
    return !inCharClass && stack.length === 0;
  }

  const COMPILED_REGEX_CACHE = new Map();
  const MAX_REGEX_CACHE_SIZE = 500;

  /**
   * Returns a memoized, ReDoS-vetted stateless RegExp instance (or null if unsafe/invalid).
   * Evicts oldest entry (FIFO) when cache reaches MAX_REGEX_CACHE_SIZE.
   */
  function getCompiledSafeRegex(pattern, flags = '') {
    if (!pattern || typeof pattern !== 'string') return null;
    const rawFlagsStr = String(flags || '');
    const safeFlags = (rawFlagsStr.includes('g') || rawFlagsStr.includes('y'))
      ? rawFlagsStr.replace(/[gy]/g, '')
      : rawFlagsStr;
    const cacheKey = `${pattern}///${safeFlags}`;
    if (COMPILED_REGEX_CACHE.has(cacheKey)) {
      const hit = COMPILED_REGEX_CACHE.get(cacheKey);
      COMPILED_REGEX_CACHE.delete(cacheKey);
      COMPILED_REGEX_CACHE.set(cacheKey, hit);
      return hit;
    }

    let compiled = null;
    if (isSafeRegexPattern(pattern, safeFlags)) {
      try {
        compiled = new RegExp(pattern, safeFlags);
      } catch (e) {
        compiled = null;
      }
    }

    if (COMPILED_REGEX_CACHE.size >= MAX_REGEX_CACHE_SIZE) {
      const oldestKey = COMPILED_REGEX_CACHE.keys().next().value;
      if (oldestKey !== undefined) {
        COMPILED_REGEX_CACHE.delete(oldestKey);
      }
    }
    COMPILED_REGEX_CACHE.set(cacheKey, compiled);
    return compiled;
  }

  function sanitizeAvatarUrl(url) {
    if (typeof YTFolderUtils !== 'undefined' && YTFolderUtils && typeof YTFolderUtils.sanitizeAvatarUrl === 'function') {
      return YTFolderUtils.sanitizeAvatarUrl(url);
    }
    if (typeof globalThis !== 'undefined' && globalThis.YTFolderUtils && typeof globalThis.YTFolderUtils.sanitizeAvatarUrl === 'function') {
      return globalThis.YTFolderUtils.sanitizeAvatarUrl(url);
    }
    if (!url || typeof url !== 'string') return '';
    let trimmed = url.trim();
    if (!trimmed || trimmed.length > 2048 || /[\s<>"'`\\]/.test(trimmed)) return '';
    if (typeof YT_DEFAULT_AVATAR !== 'undefined' && trimmed === YT_DEFAULT_AVATAR) {
      return trimmed;
    }
    if (/^\/\/(?:yt3\.googleusercontent\.com|yt3\.ggpht\.com)\//i.test(trimmed)) {
      trimmed = 'https:' + trimmed;
    }
    if (/^https?:\/\//i.test(trimmed)) {
      try {
        const parsed = new URL(trimmed);
        if (parsed.username || parsed.password) return '';
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
          const host = parsed.hostname.toLowerCase();
          if (ALLOWED_AVATAR_HOSTS.some(h => host === h || host.endsWith('.' + h))) {
            parsed.protocol = 'https:';
            return parsed.toString();
          }
        }
      } catch (e) {}
    }
    return '';
  }

  function sanitizeFolderColor(color) {
    if (!color || typeof color !== 'string') return '#2196f3';
    const trimmed = color.trim();
    return /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(trimmed) ? trimmed : '#2196f3';
  }

  function sanitizeFolderIcon(icon) {
    if (!icon || typeof icon !== 'string') return '📁';
    const clean = icon.replace(/[<>"'&]/g, '').trim();
    if (!clean) return '📁';
    return Array.from(clean).slice(0, 10).join('');
  }

  const LEADING_EMOJI_RE = /^((?:[\u{1F1E6}-\u{1F1FF}]{2})|(?:(?:\p{Extended_Pictographic}|\p{Emoji_Presentation})(?:\uFE0F)?(?:\u200D(?:\p{Extended_Pictographic}|\p{Emoji_Presentation})(?:\uFE0F)?)*))\s*/u;

  function normalizeFolderIconAndName(rawName, rawIcon) {
    let name = String(rawName || '').trim();
    let icon = sanitizeFolderIcon(rawIcon);
    const hasExplicitCustomIcon = Boolean(rawIcon && String(rawIcon).trim() && sanitizeFolderIcon(rawIcon) !== '📁');

    const match = name.match(LEADING_EMOJI_RE);
    if (match) {
      const leadEmoji = match[1];
      if (!hasExplicitCustomIcon || icon === leadEmoji) {
        icon = sanitizeFolderIcon(leadEmoji);
      }
      if (icon === leadEmoji) {
        while (true) {
          const m = name.match(LEADING_EMOJI_RE);
          if (m && m[1] === leadEmoji) {
            const stripped = name.slice(m[0].length).trim();
            if (stripped.length > 0) {
              name = stripped;
              continue;
            }
          }
          break;
        }
      }
    }

    if (icon && name.startsWith(icon)) {
      const stripped = name.slice(icon.length).trim();
      if (stripped.length > 0) {
        name = stripped;
      } else if (name === icon) {
        name = '未命名分組';
      }
    }

    return { icon, name };
  }

  function sanitizeSettings(incoming) {
    if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) return {};
    const clean = {};
    const validKeys = ['hideWatched', 'hideShorts', 'onlyLive', 'onlyShowLive', 'showInSidebar', 'showFeedFilter', 'activeFeedFolderId', 'feedFilterExpanded', 'expandedFolders', 'dismissedOnboarding', 'seededDefaultKeywords'];
    for (const key of validKeys) {
      if (Object.prototype.hasOwnProperty.call(incoming, key) && key !== '__proto__' && key !== 'constructor' && key !== 'prototype') {
        if (key === 'expandedFolders') {
          if (incoming.expandedFolders && typeof incoming.expandedFolders === 'object' && !Array.isArray(incoming.expandedFolders)) {
            clean.expandedFolders = {};
            for (const [k, v] of Object.entries(incoming.expandedFolders)) {
              if (k !== '__proto__' && k !== 'constructor' && k !== 'prototype') {
                clean.expandedFolders[String(k).slice(0, 64)] = Boolean(v);
              }
            }
          }
        } else if (typeof incoming[key] === typeof DEFAULT_SETTINGS[key]) {
          clean[key] = incoming[key];
        }
      }
    }

    if (Object.prototype.hasOwnProperty.call(incoming, 'selectedFeedFolderIds') && Array.isArray(incoming.selectedFeedFolderIds)) {
      clean.selectedFeedFolderIds = Array.from(
        new Set(
          incoming.selectedFeedFolderIds
            .filter(id => typeof id === 'string' && id.trim().length > 0)
            .map(id => id.trim())
        )
      ).slice(0, 200);
    }

    if (Object.prototype.hasOwnProperty.call(incoming, 'mutedFeedFolderIds') && Array.isArray(incoming.mutedFeedFolderIds)) {
      clean.mutedFeedFolderIds = Array.from(
        new Set(
          incoming.mutedFeedFolderIds
            .filter(id => typeof id === 'string' && id.trim().length > 0)
            .map(id => id.trim())
        )
      ).slice(0, 200);
    }

    if (Object.prototype.hasOwnProperty.call(incoming, 'feedDurationFilter') && ['all', 'short', 'medium', 'long'].includes(incoming.feedDurationFilter)) {
      clean.feedDurationFilter = incoming.feedDurationFilter;
    }

    return clean;
  }

  // Cross-context mutex via Web Locks API (with FIFO Promise fallback for Node.js tests)
  let storageMutex = Promise.resolve();

  function withStorageLock(taskFn) {
    if (typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function') {
      return navigator.locks.request('yt_folders_storage_lock', { mode: 'exclusive' }, () => taskFn());
    }
    const next = storageMutex.then(() => taskFn(), () => taskFn());
    storageMutex = next.catch(() => {});
    return next;
  }

  async function getRaw(keys) {
    return new Promise((resolve, reject) => {
      chrome.storage.local.get(keys, (res) => {
        if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.lastError) {
          reject(new Error(`STORAGE_GET_FAILED: ${chrome.runtime.lastError.message}`));
        } else {
          resolve(res || {});
        }
      });
    });
  }

  async function setRaw(items) {
    return new Promise((resolve, reject) => {
      chrome.storage.local.set(items, () => {
        if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.lastError) {
          reject(new Error(`STORAGE_SET_FAILED: ${chrome.runtime.lastError.message}`));
        } else {
          resolve(true);
        }
      });
    });
  }

  function getFallbackData() {
    if (typeof YT_INITIAL_DATA !== 'undefined' && YT_INITIAL_DATA) {
      return YT_INITIAL_DATA;
    }
    return { channels: [], folders: [] };
  }

  // Unlocked initialization logic
  async function _initUnlocked(force = false) {
    const raw = await getRaw([STORAGE_KEYS.INITIALIZED, STORAGE_KEYS.FOLDERS, STORAGE_KEYS.CHANNELS]);

    // If already initialized once and not force-resetting, respect existing user data (even if empty)
    if (!force && raw[STORAGE_KEYS.INITIALIZED]) {
      return;
    }

    try {
      const data = getFallbackData();

      const channelsMap = {};
      if (Array.isArray(data.channels)) {
        for (const ch of data.channels) {
          if (ch && (ch.id || ch.handle)) {
            const id = ch.id || ch.handle;
            if (!isForbiddenKey(id)) {
              channelsMap[id] = {
                id: id,
                name: ch.name || ch.handle || '',
                handle: ch.handle || '',
                avatarUrl: sanitizeAvatarUrl(ch.avatarUrl),
                description: typeof ch.description === 'string' ? ch.description.trim().slice(0, 500) : '',
                isSubscribed: ch.isSubscribed !== false
              };
            }
          }
        }
      }

      const folders = [];
      const defaultColors = [
        '#f44336', '#e91e63', '#9c27b0', '#673ab7', '#3f51b5',
        '#2196f3', '#009688', '#4caf50', '#ff9800', '#795548'
      ];

      if (Array.isArray(data.folders)) {
        data.folders.forEach((f, idx) => {
          const normalized = normalizeFolderIconAndName(f.name || `Folder ${idx + 1}`, f.icon);
          folders.push({
            id: f.id || `folder_${Date.now()}_${idx}`,
            name: normalized.name,
            description: f.description || '',
            icon: normalized.icon,
            color: defaultColors[idx % defaultColors.length],
            autoKeywords: Array.isArray(f.autoKeywords) ? f.autoKeywords : [],
            channels: Array.isArray(f.channels) ? f.channels : []
          });
        });
      }

      await setRaw({
        [STORAGE_KEYS.FOLDERS]: folders,
        [STORAGE_KEYS.CHANNELS]: channelsMap,
        [STORAGE_KEYS.SETTINGS]: cloneDefaultSettings(),
        [STORAGE_KEYS.INITIALIZED]: true
      });
      console.log(`[YTFolderStorage] Initialized ${folders.length} folders & ${Object.keys(channelsMap).length} channels.`);
    } catch (err) {
      console.error('[YTFolderStorage] Error initializing data:', err);
    }
  }

  // Initialize data from bundled YT_INITIAL_DATA
  async function init(force = false) {
    return withStorageLock(() => _initUnlocked(force));
  }

  async function _getFoldersUnlocked(prefetchedRaw = null) {
    const hasPrefetched = Boolean(prefetchedRaw && typeof prefetchedRaw === 'object');
    let raw = hasPrefetched
      ? prefetchedRaw
      : await getRaw([STORAGE_KEYS.FOLDERS, STORAGE_KEYS.INITIALIZED]);
    let folders = raw[STORAGE_KEYS.FOLDERS];
    if (!raw[STORAGE_KEYS.INITIALIZED] && (!folders || !Array.isArray(folders))) {
      await _initUnlocked(false);
      raw = await getRaw([STORAGE_KEYS.FOLDERS, STORAGE_KEYS.CHANNELS, STORAGE_KEYS.SETTINGS, STORAGE_KEYS.INITIALIZED]);
      if (hasPrefetched) {
        Object.assign(prefetchedRaw, raw);
      }
      folders = raw[STORAGE_KEYS.FOLDERS] || [];
    }
    if (!Array.isArray(folders)) return [];

    // Auto-heal any stored folders that have duplicate leading emoji in name/icon
    let mutated = false;
    for (const f of folders) {
      if (!f || typeof f !== 'object') continue;
      const normalized = normalizeFolderIconAndName(f.name, f.icon);
      if (normalized.name !== f.name || normalized.icon !== f.icon) {
        f.name = normalized.name;
        f.icon = normalized.icon;
        mutated = true;
      }
      if (!Array.isArray(f.autoKeywords)) {
        if (typeof f.autoKeywords === 'string' && f.autoKeywords.trim()) {
          f.autoKeywords = f.autoKeywords.split(/[,，\n]/).map(k => k.trim()).filter(Boolean);
          mutated = true;
        } else {
          f.autoKeywords = [];
        }
      }
    }

    if (hasPrefetched) {
      prefetchedRaw[STORAGE_KEYS.FOLDERS] = folders;
    }
    if (mutated) {
      await setRaw({ [STORAGE_KEYS.FOLDERS]: folders });
    }

    return folders;
  }

  async function getFolders() {
    return await _getFoldersUnlocked();
  }

  async function _setFoldersUnlocked(folders) {
    await setRaw({ [STORAGE_KEYS.FOLDERS]: folders });
    notifyChange();
  }

  async function setFolders(folders) {
    return withStorageLock(() => _setFoldersUnlocked(folders));
  }

  async function _getChannelsUnlocked(prefetchedRaw = null) {
    const hasPrefetched = Boolean(prefetchedRaw && typeof prefetchedRaw === 'object');
    let raw = hasPrefetched
      ? prefetchedRaw
      : await getRaw([STORAGE_KEYS.CHANNELS, STORAGE_KEYS.INITIALIZED]);
    let channels = raw[STORAGE_KEYS.CHANNELS];
    let migratedOrInvalid = false;

    // Auto-migrate array storage into dictionary format if needed
    if (Array.isArray(channels)) {
      const map = {};
      channels.forEach(ch => {
        if (ch && (ch.id || ch.handle)) {
          const cid = ch.id || ch.handle;
          if (!isForbiddenKey(cid)) {
            map[cid] = {
              id: cid,
              name: ch.name || ch.handle || cid,
              handle: ch.handle || '',
              avatarUrl: sanitizeAvatarUrl(ch.avatarUrl),
              description: typeof ch.description === 'string' ? ch.description.trim().slice(0, 500) : '',
              isSubscribed: ch.isSubscribed !== false
            };
          }
        }
      });
      channels = map;
      migratedOrInvalid = true;
    }

    if (!raw[STORAGE_KEYS.INITIALIZED] && (!channels || typeof channels !== 'object')) {
      await _initUnlocked(false);
      raw = await getRaw([STORAGE_KEYS.FOLDERS, STORAGE_KEYS.CHANNELS, STORAGE_KEYS.SETTINGS, STORAGE_KEYS.INITIALIZED]);
      if (hasPrefetched) {
        Object.assign(prefetchedRaw, raw);
      }
      channels = raw[STORAGE_KEYS.CHANNELS] || {};
      migratedOrInvalid = false;
    }

    // Auto-sanitize channels against non-channel system action titles (e.g. "Create post", "Settings", etc.)
    if (channels && typeof channels === 'object') {
      let hasInvalid = false;
      for (const [key, ch] of Object.entries(channels)) {
        if (!ch) continue;
        const testName = ch.name || '';
        const testHandle = ch.handle || '';
        if (checkSystemActionTitle(testName) || checkSystemActionTitle(key) || checkSystemActionTitle(testHandle)) {
          delete channels[key];
          hasInvalid = true;
        }
      }
      if (hasInvalid) {
        migratedOrInvalid = true;
      }
    }

    const cleanChannels = (channels && typeof channels === 'object') ? channels : {};
    if (hasPrefetched) {
      prefetchedRaw[STORAGE_KEYS.CHANNELS] = cleanChannels;
    }
    if (migratedOrInvalid) {
      await setRaw({ [STORAGE_KEYS.CHANNELS]: cleanChannels });
    }

    return cleanChannels;
  }

  async function getChannels() {
    return await _getChannelsUnlocked();
  }

  async function _setChannelsUnlocked(channels) {
    await setRaw({ [STORAGE_KEYS.CHANNELS]: channels });
    notifyChange();
  }

  async function setChannels(channels) {
    return withStorageLock(() => _setChannelsUnlocked(channels));
  }

  function _mergeSettingsFromRaw(storedSettings) {
    const stored = (storedSettings && typeof storedSettings === 'object' && !Array.isArray(storedSettings))
      ? storedSettings
      : {};
    const merged = cloneDefaultSettings();
    for (const [k, v] of Object.entries(stored)) {
      if (isForbiddenKey(k)) continue;
      if (k === 'expandedFolders' && v && typeof v === 'object' && !Array.isArray(v)) {
        merged.expandedFolders = deepCloneSimple(v);
      } else if ((k === 'selectedFeedFolderIds' || k === 'mutedFeedFolderIds') && Array.isArray(v)) {
        merged[k] = [...v];
      } else {
        merged[k] = v;
      }
    }
    if (stored.onlyShowLive !== undefined && stored.onlyLive === undefined) {
      merged.onlyLive = Boolean(stored.onlyShowLive);
    } else if (stored.onlyLive !== undefined && stored.onlyShowLive === undefined) {
      merged.onlyShowLive = Boolean(stored.onlyLive);
    }
    return merged;
  }

  async function _buildNextUndoHistoryUnlocked(label, folders, channels, settings = null, existingHistory = null) {
    try {
      let history;
      if (Array.isArray(existingHistory)) {
        history = existingHistory.slice();
      } else {
        const raw = await getRaw([STORAGE_KEYS.UNDO_HISTORY]);
        history = Array.isArray(raw[STORAGE_KEYS.UNDO_HISTORY]) ? raw[STORAGE_KEYS.UNDO_HISTORY].slice() : [];
      }
      const snapshot = {
        id: `undo_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        label: String(label || '操作'),
        timestamp: Date.now(),
        folders: deepCloneSimple(folders),
        channels: deepCloneSimple(channels)
      };
      if (settings && typeof settings === 'object') {
        snapshot.settings = deepCloneSimple(settings);
      }
      history.push(snapshot);
      if (history.length > MAX_UNDO_HISTORY) {
        history.splice(0, history.length - MAX_UNDO_HISTORY);
      }
      return history;
    } catch (err) {
      console.warn('[YTFolderStorage] Failed to build undo snapshot:', err);
      return null;
    }
  }

  async function getUndoHistory() {
    const raw = await getRaw([STORAGE_KEYS.UNDO_HISTORY]);
    const history = Array.isArray(raw[STORAGE_KEYS.UNDO_HISTORY]) ? raw[STORAGE_KEYS.UNDO_HISTORY] : [];
    return history.map(s => ({ id: s.id, label: s.label, timestamp: s.timestamp }));
  }

  async function undoLastAction() {
    return withStorageLock(async () => {
      const raw = await getRaw([STORAGE_KEYS.UNDO_HISTORY]);
      const history = Array.isArray(raw[STORAGE_KEYS.UNDO_HISTORY]) ? raw[STORAGE_KEYS.UNDO_HISTORY] : [];
      if (history.length === 0) {
        return { success: false, reason: 'EMPTY_UNDO_HISTORY' };
      }
      const snapshot = history.pop();
      const payload = {
        [STORAGE_KEYS.UNDO_HISTORY]: history,
        [STORAGE_KEYS.FOLDERS]: Array.isArray(snapshot.folders) ? snapshot.folders : [],
        [STORAGE_KEYS.CHANNELS]: (snapshot.channels && typeof snapshot.channels === 'object') ? snapshot.channels : {}
      };
      if (snapshot.settings && typeof snapshot.settings === 'object') {
        payload[STORAGE_KEYS.SETTINGS] = _mergeSettingsFromRaw(snapshot.settings);
      }
      await setRaw(payload);
      notifyChange(false);
      return { success: true, label: snapshot.label, timestamp: snapshot.timestamp };
    });
  }

  async function getSettings() {
    const raw = await getRaw([STORAGE_KEYS.SETTINGS]);
    return _mergeSettingsFromRaw(raw[STORAGE_KEYS.SETTINGS]);
  }

  async function updateSettings(partial) {
    return withStorageLock(async () => {
      const current = await getSettings();
      const sanitized = sanitizeSettings(partial);
      if ('onlyShowLive' in sanitized && !('onlyLive' in sanitized)) {
        sanitized.onlyLive = sanitized.onlyShowLive;
      } else if ('onlyLive' in sanitized && !('onlyShowLive' in sanitized)) {
        sanitized.onlyShowLive = sanitized.onlyLive;
      }
      const updated = Object.assign({}, current, sanitized);
      if (JSON.stringify(current) === JSON.stringify(updated)) {
        return current;
      }
      await setRaw({ [STORAGE_KEYS.SETTINGS]: updated });
      notifyChange(true);
      return updated;
    });
  }

  async function addFolder({ name, icon = '📁', color = '#2196f3', description = '', autoKeywords = [] }) {
    return withStorageLock(async () => {
      const folders = await _getFoldersUnlocked();
      const normalized = normalizeFolderIconAndName(name, icon);
      const safeKeywords = Array.isArray(autoKeywords)
        ? autoKeywords.map(k => String(k).trim()).filter(Boolean)
        : (typeof autoKeywords === 'string' ? autoKeywords.split(/[,，\n]/).map(k => k.trim()).filter(Boolean) : []);
      const newFolder = {
        id: `folder_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        name: normalized.name,
        icon: normalized.icon,
        color: sanitizeFolderColor(color),
        description: String(description || '').trim(),
        autoKeywords: safeKeywords,
        channels: [],
        updatedAt: Date.now()
      };
      folders.push(newFolder);
      await _setFoldersUnlocked(folders);
      return newFolder;
    });
  }

  async function updateFolder(id, changes) {
    return withStorageLock(async () => {
      const folders = await _getFoldersUnlocked();
      const idx = folders.findIndex(f => f.id === id);
      if (idx === -1) return null;
      const safeChanges = {};
      if (changes && typeof changes === 'object') {
        for (const [k, v] of Object.entries(changes)) {
          if (k === 'id' || isForbiddenKey(k)) continue;
          if (k === 'channels') {
            if (Array.isArray(v)) {
              safeChanges.channels = Array.from(new Set(v.filter(c => typeof c === 'string' && c.trim() && !isForbiddenKey(c)).map(c => c.trim())));
            }
            continue;
          }
          safeChanges[k] = v;
        }
      }
      if (safeChanges.color !== undefined) safeChanges.color = sanitizeFolderColor(safeChanges.color);
      if (safeChanges.description !== undefined) safeChanges.description = String(safeChanges.description).trim();
      if (safeChanges.autoKeywords !== undefined) {
        safeChanges.autoKeywords = Array.isArray(safeChanges.autoKeywords)
          ? safeChanges.autoKeywords.map(k => String(k).trim()).filter(Boolean)
          : (typeof safeChanges.autoKeywords === 'string' ? safeChanges.autoKeywords.split(/[,，\n]/).map(k => k.trim()).filter(Boolean) : []);
      }
      if (safeChanges.name !== undefined || safeChanges.icon !== undefined) {
        const nextRawName = safeChanges.name !== undefined ? safeChanges.name : folders[idx].name;
        const nextRawIcon = safeChanges.icon !== undefined ? safeChanges.icon : folders[idx].icon;
        const normalized = normalizeFolderIconAndName(nextRawName, nextRawIcon);
        safeChanges.name = normalized.name;
        safeChanges.icon = normalized.icon;
      }
      safeChanges.updatedAt = Date.now();
      folders[idx] = Object.assign({}, folders[idx], safeChanges);
      await _setFoldersUnlocked(folders);
      return folders[idx];
    });
  }

  async function deleteFolder(id) {
    return withStorageLock(async () => {
      const raw = await getRaw([STORAGE_KEYS.FOLDERS, STORAGE_KEYS.CHANNELS, STORAGE_KEYS.SETTINGS, STORAGE_KEYS.INITIALIZED]);
      const folders = await _getFoldersUnlocked(raw);
      const target = folders.find(f => f.id === id);
      if (!target) return false;
      const channels = await _getChannelsUnlocked(raw);
      const settings = _mergeSettingsFromRaw(raw[STORAGE_KEYS.SETTINGS]);
      const nextUndoHistory = await _buildNextUndoHistoryUnlocked(`刪除分組「${target.name || id}」`, folders, channels, settings);
      const filtered = folders.filter(f => f.id !== id);
      let settingsChanged = false;
      if (settings.activeFeedFolderId === id) {
        settings.activeFeedFolderId = 'all';
        settingsChanged = true;
      }
      if (Array.isArray(settings.selectedFeedFolderIds) && settings.selectedFeedFolderIds.includes(id)) {
        settings.selectedFeedFolderIds = settings.selectedFeedFolderIds.filter(fid => fid !== id);
        settingsChanged = true;
      }
      if (Array.isArray(settings.mutedFeedFolderIds) && settings.mutedFeedFolderIds.includes(id)) {
        settings.mutedFeedFolderIds = settings.mutedFeedFolderIds.filter(fid => fid !== id);
        settingsChanged = true;
      }
      if (settings.expandedFolders && Object.prototype.hasOwnProperty.call(settings.expandedFolders, id)) {
        delete settings.expandedFolders[id];
        settingsChanged = true;
      }
      const payload = { [STORAGE_KEYS.FOLDERS]: filtered };
      if (settingsChanged) {
        payload[STORAGE_KEYS.SETTINGS] = settings;
      }
      if (nextUndoHistory) {
        payload[STORAGE_KEYS.UNDO_HISTORY] = nextUndoHistory;
      }
      await setRaw(payload);
      notifyChange(false);
      return true;
    });
  }

  async function reorderFolders(newOrderIds) {
    if (!Array.isArray(newOrderIds)) return await getFolders();
    return withStorageLock(async () => {
      const folders = await _getFoldersUnlocked();
      const folderMap = new Map(folders.map(f => [f.id, f]));
      const reordered = [];
      for (const id of newOrderIds) {
        if (folderMap.has(id)) {
          reordered.push(folderMap.get(id));
          folderMap.delete(id);
        }
      }
      for (const remaining of folderMap.values()) {
        reordered.push(remaining);
      }
      await _setFoldersUnlocked(reordered);
      return reordered;
    });
  }

  // ---------------------------------------------------------------------------
  // Core Deduplication Engine
  // ---------------------------------------------------------------------------
  function deduplicateData({
    folders = [],
    channels = [],
    uncategorizedChannels = [],
    options = {}
  }) {
    const singleFolderMode = options.singleFolderMode !== false; // default true
    const prioritizeCategorized = options.prioritizeCategorized !== false; // default true

    // 1. Gather all raw channel objects
    const rawChannelsList = [];
    function addRaw(item) {
      if (!item) return;
      if (Array.isArray(item)) {
        item.forEach(addRaw);
      } else if (typeof item === 'object') {
        if (item.id || item.handle || item.name) {
          if (!checkSystemActionTitle(item.name) && !checkSystemActionTitle(item.handle) && !checkSystemActionTitle(item.id)) {
            rawChannelsList.push(item);
          }
        } else {
          Object.values(item).forEach(addRaw);
        }
      }
    }

    addRaw(channels);
    addRaw(uncategorizedChannels);

    folders.forEach(f => {
      if (Array.isArray(f.channels)) {
        f.channels.forEach(chItem => {
          if (typeof chItem === 'object' && chItem !== null) {
            addRaw(chItem);
          }
        });
      }
    });

    // 2. Build Canonical Channel Registry (O(1) hash-indexed merging)
    const canonicalList = [];
    const canonicalByKey = new Map();
    const aliasToCanonicalId = {};

    function registerCanonicalKeys(canon, rawId = '', rawHandle = '') {
      const candidates = [canon.id, canon.handle, rawId, rawHandle];
      for (const token of candidates) {
        if (!token) continue;
        const lower = String(token).trim().toLowerCase();
        const norm = normalizeHandle(lower);
        if (lower) canonicalByKey.set(lower, canon);
        if (norm) {
          canonicalByKey.set(norm, canon);
          canonicalByKey.set('@' + norm, canon);
        }
      }
    }

    function findCanonical(item) {
      if (!item) return null;
      const idStr = item.id ? String(item.id).trim().toLowerCase() : '';
      const idNorm = normalizeHandle(idStr);
      const hStr = normalizeHandle(item.handle);

      if (idStr && canonicalByKey.has(idStr)) return canonicalByKey.get(idStr);
      if (hStr && canonicalByKey.has(hStr)) return canonicalByKey.get(hStr);
      if (hStr && canonicalByKey.has('@' + hStr)) return canonicalByKey.get('@' + hStr);
      if (idNorm && canonicalByKey.has(idNorm)) return canonicalByKey.get(idNorm);
      return null;
    }

    for (const raw of rawChannelsList) {
      const rawId = raw.id ? String(raw.id).trim() : '';
      const rawHandle = raw.handle ? String(raw.handle).trim() : '';
      const rawName = raw.name ? String(raw.name).trim() : '';
      const rawAvatar = raw.avatarUrl || '';
      const rawDesc = typeof raw.description === 'string' ? raw.description.trim().slice(0, 500) : '';

      if (!rawId && !rawHandle && !rawName) continue;
      const derivedId = rawId || (rawHandle ? (rawHandle.startsWith('@') ? rawHandle : '@' + rawHandle) : `name:${rawName.toLowerCase().slice(0, 64)}`);

      let canon = findCanonical(raw);
      if (!canon) {
        canon = {
          id: derivedId,
          handle: rawHandle ? (rawHandle.startsWith('@') ? rawHandle : '@' + rawHandle) : '',
          name: rawName || rawHandle || rawId,
          avatarUrl: sanitizeAvatarUrl(rawAvatar),
          description: rawDesc,
          isSubscribed: raw.isSubscribed !== false
        };
        canonicalList.push(canon);
      } else {
        // Merge attributes: prioritize real UC channel ID
        const prevCanonId = canon.id;
        if (rawId && rawId.startsWith('UC') && (!canon.id || !canon.id.startsWith('UC'))) {
          canon.id = rawId;
          // Remap any previously registered alias pointers from prevCanonId to the upgraded UC ID
          const prevLower = String(prevCanonId || '').toLowerCase();
          if (prevLower && prevLower !== rawId.toLowerCase()) {
            for (const ak of Object.keys(aliasToCanonicalId)) {
              if (String(aliasToCanonicalId[ak] || '').toLowerCase() === prevLower) {
                aliasToCanonicalId[ak] = rawId;
              }
            }
            aliasToCanonicalId[prevLower] = rawId;
          }
        }
        if (!canon.handle && rawHandle) {
          canon.handle = rawHandle.startsWith('@') ? rawHandle : '@' + rawHandle;
        }
        if (!canon.avatarUrl && rawAvatar) {
          canon.avatarUrl = sanitizeAvatarUrl(rawAvatar);
        }
        if (!canon.description && rawDesc) {
          canon.description = rawDesc;
        }
        if (rawName && (!canon.name || canon.name.startsWith('@') || canon.name.startsWith('UC'))) {
          canon.name = rawName;
        }
        if (raw.isSubscribed === true) {
          canon.isSubscribed = true;
        } else if (raw.isSubscribed === false && canon.isSubscribed !== true) {
          canon.isSubscribed = false;
        }
      }

      registerCanonicalKeys(canon, rawId, rawHandle);

      if (rawId) {
        aliasToCanonicalId[rawId.toLowerCase()] = canon.id;
      }
      if (rawHandle) {
        const nh = normalizeHandle(rawHandle);
        aliasToCanonicalId[nh] = canon.id;
        aliasToCanonicalId['@' + nh] = canon.id;
      }
    }

    function resolveToCanonicalId(ref) {
      if (!ref) return null;
      if (typeof ref === 'object') {
        const direct = findCanonical(ref);
        const resolvedId = direct ? direct.id : (ref.id || ref.handle);
        if (checkSystemActionTitle(resolvedId) || checkSystemActionTitle(ref.name) || checkSystemActionTitle(ref.handle)) {
          return null;
        }
        return resolvedId;
      }
      const str = String(ref).trim();
      if (checkSystemActionTitle(str)) return null;
      const lower = str.toLowerCase();
      if (aliasToCanonicalId[lower]) return aliasToCanonicalId[lower];
      const nh = normalizeHandle(str);
      if (aliasToCanonicalId[nh]) return aliasToCanonicalId[nh];
      if (aliasToCanonicalId['@' + nh]) return aliasToCanonicalId['@' + nh];

      const direct = findCanonical({ id: str, handle: str });
      return direct ? direct.id : str;
    }

    // 3. Process Folders & Deduplicate Channel References
    let dupInSameFolder = 0;
    let dupAcrossFolders = 0;
    const seenInAnyFolder = new Set();
    const cleanFolders = [];

    for (const f of folders) {
      const fChannels = [];
      const seenInThisFolder = new Set();
      const rawRefs = Array.isArray(f.channels) ? f.channels : [];

      for (const rawRef of rawRefs) {
        const canonId = resolveToCanonicalId(rawRef);
        if (!canonId) continue;

        const canonKey = canonId.toLowerCase();

        // Check duplicate within the same folder
        if (seenInThisFolder.has(canonKey)) {
          dupInSameFolder++;
          continue;
        }

        // Check duplicate across folders (if singleFolderMode is enabled)
        if (singleFolderMode && seenInAnyFolder.has(canonKey)) {
          dupAcrossFolders++;
          continue; // Prioritize keeping in the first folder, delete redundant subsequent assignment
        }

        seenInThisFolder.add(canonKey);
        seenInAnyFolder.add(canonKey);
        fChannels.push(canonId);

        // Ensure canonicalList has this channel (O(1) via canonicalByKey)
        if (!canonicalByKey.has(canonKey)) {
          const newCanon = {
            id: canonId,
            handle: canonId.startsWith('@') ? canonId : '',
            name: canonId,
            avatarUrl: '',
            description: '',
            isSubscribed: true
          };
          canonicalList.push(newCanon);
          registerCanonicalKeys(newCanon, canonId, newCanon.handle);
        }
      }

      const rawFolderId = String(f.id || '').trim();
      const safeFolderId = (!rawFolderId || rawFolderId === '__proto__' || rawFolderId === 'constructor' || rawFolderId === 'prototype')
        ? `folder_${Date.now()}_${cleanFolders.length}`
        : rawFolderId;
      const safeAutoKeywords = Array.isArray(f.autoKeywords)
        ? f.autoKeywords.map(k => String(k).trim()).filter(Boolean).slice(0, 100)
        : (typeof f.autoKeywords === 'string'
            ? f.autoKeywords.split(/[,，\n]/).map(k => k.trim()).filter(Boolean).slice(0, 100)
            : []);
      const normalizedFolder = normalizeFolderIconAndName(f.name || `Folder ${cleanFolders.length + 1}`, f.icon);
      cleanFolders.push({
        id: safeFolderId,
        name: normalizedFolder.name,
        icon: normalizedFolder.icon,
        color: sanitizeFolderColor(f.color),
        description: String(f.description || '').trim(),
        autoKeywords: safeAutoKeywords,
        channels: fChannels
      });
    }

    // 4. Build Clean Channels Dictionary (keyed by canonical ID)
    const cleanChannelsMap = {};
    for (const c of canonicalList) {
      if (!c.id || c.id === '__proto__' || c.id === 'constructor' || c.id === 'prototype') continue;
      cleanChannelsMap[c.id] = c;
    }

    // 5. Deduplicate Uncategorized Channels
    // Channels categorized in any folder are prioritized; redundant uncategorized copies are deleted.
    let dupUncategorizedRemoved = 0;
    const cleanUncategorized = [];
    const seenUncategorized = new Set();

    for (const u of uncategorizedChannels) {
      const uId = resolveToCanonicalId(u.id || u.handle || u);
      if (!uId) continue;
      const uKey = uId.toLowerCase();

      if (prioritizeCategorized && seenInAnyFolder.has(uKey)) {
        dupUncategorizedRemoved++;
      } else if (!seenUncategorized.has(uKey)) {
        seenUncategorized.add(uKey);
        const chObj = cleanChannelsMap[uId] || {
          id: uId,
          name: u.name || uId,
          handle: u.handle || '',
          avatarUrl: sanitizeAvatarUrl(u.avatarUrl),
          description: typeof u.description === 'string' ? u.description.trim().slice(0, 500) : '',
          isSubscribed: u.isSubscribed !== false
        };
        cleanUncategorized.push(chObj);
      } else {
        dupUncategorizedRemoved++;
      }
    }

    const totalRemoved = dupInSameFolder + dupAcrossFolders + dupUncategorizedRemoved;

    return {
      cleanFolders,
      cleanChannelsMap,
      cleanUncategorized,
      removedCount: totalRemoved,
      stats: {
        dupInSameFolder,
        dupAcrossFolders,
        dupUncategorizedRemoved
      }
    };
  }

  // ---------------------------------------------------------------------------
  // Channel CRUD & Management
  // ---------------------------------------------------------------------------
  async function _addChannelToFolderUnlocked(folderId, channelInfo, prefetchedRaw = null) {
    const raw = (prefetchedRaw && typeof prefetchedRaw === 'object')
      ? prefetchedRaw
      : await getRaw([STORAGE_KEYS.FOLDERS, STORAGE_KEYS.CHANNELS, STORAGE_KEYS.INITIALIZED]);
    const folders = await _getFoldersUnlocked(raw);
    const channels = await _getChannelsUnlocked(raw);

    const folder = folders.find(f => f.id === folderId);
    if (!folder) return false;

    const chId = channelInfo.id || channelInfo.handle;
    if (!chId || isForbiddenKey(chId)) return false;

    // Check if channel already exists under an alias or handle (O(1) via direct key or lookup index)
    let canonicalId = chId;
    let foundOldKey = null;
    const chIdLower = String(chId).toLowerCase();
    const chNorm = normalizeHandle(channelInfo.handle || chId);
    let existing = Object.prototype.hasOwnProperty.call(channels, chId) ? channels[chId] : null;
    if (existing) {
      foundOldKey = chId;
    } else {
      const channelIndex = _buildChannelLookupIndex(channels);
      existing = channelIndex.get(chIdLower) ||
                 (chNorm ? (channelIndex.get(chNorm) || channelIndex.get('@' + chNorm)) : null) ||
                 null;
      if (existing && existing.id && Object.prototype.hasOwnProperty.call(channels, existing.id)) {
        foundOldKey = existing.id;
      }
    }
    if (existing) {
      if (chId.startsWith('UC') && (!existing.id || !String(existing.id).startsWith('UC'))) {
        canonicalId = chId;
      } else {
        canonicalId = existing.id || chId;
      }
    }
    if (isForbiddenKey(canonicalId)) return false;

    if (!Array.isArray(folder.channels)) {
      folder.channels = [];
    }

    // Ensure no duplicate in this folder
    const canonLower = String(canonicalId).toLowerCase();
    const existingHandleNorm = existing?.handle ? normalizeHandle(existing.handle) : '';
    const incomingHandleNorm = channelInfo.handle ? normalizeHandle(channelInfo.handle) : '';
    const alreadyInFolder = folder.channels.some(id => {
      if (!id) return false;
      const idLower = String(id).toLowerCase();
      const idNorm = normalizeHandle(id);
      return idLower === canonLower ||
        idLower === chIdLower ||
        (existingHandleNorm && idNorm === existingHandleNorm) ||
        (incomingHandleNorm && idNorm === incomingHandleNorm);
    });

    let foldersChanged = false;
    if (!alreadyInFolder) {
      folder.channels.push(canonicalId);
      foldersChanged = true;
    }

    let deletedOldKey = false;
    if (foundOldKey && foundOldKey !== canonicalId && canonicalId.startsWith('UC') && !foundOldKey.startsWith('UC')) {
      delete channels[foundOldKey];
      deletedOldKey = true;
    }

    const incomingDesc = typeof channelInfo.description === 'string' ? channelInfo.description.trim().slice(0, 500) : '';
    const nextChannel = {
      id: canonicalId,
      name: channelInfo.name || existing?.name || canonicalId,
      handle: channelInfo.handle || existing?.handle || (canonicalId.startsWith('@') ? canonicalId : ''),
      avatarUrl: sanitizeAvatarUrl(channelInfo.avatarUrl) || sanitizeAvatarUrl(existing?.avatarUrl) || '',
      description: incomingDesc || existing?.description || '',
      isSubscribed: channelInfo.isSubscribed !== undefined ? Boolean(channelInfo.isSubscribed) : (existing?.isSubscribed !== false)
    };

    const existingCanon = Object.prototype.hasOwnProperty.call(channels, canonicalId) ? channels[canonicalId] : null;
    const channelChanged = deletedOldKey || !existingCanon ||
      existingCanon.id !== nextChannel.id ||
      existingCanon.name !== nextChannel.name ||
      existingCanon.handle !== nextChannel.handle ||
      (existingCanon.avatarUrl || '') !== nextChannel.avatarUrl ||
      (existingCanon.description || '') !== nextChannel.description ||
      existingCanon.isSubscribed !== nextChannel.isSubscribed;

    if (!foldersChanged && !channelChanged) {
      return true;
    }

    if (channelChanged) {
      channels[canonicalId] = nextChannel;
    }

    const payload = {};
    if (foldersChanged) payload[STORAGE_KEYS.FOLDERS] = folders;
    if (channelChanged) payload[STORAGE_KEYS.CHANNELS] = channels;
    await setRaw(payload);
    notifyChange(false);
    return true;
  }

  async function addChannelToFolder(folderId, channelInfo) {
    return withStorageLock(() => _addChannelToFolderUnlocked(folderId, channelInfo));
  }

  async function _removeChannelFromFolderUnlocked(folderId, channelId, prefetchedRaw = null, channelHandle = '') {
    const raw = (prefetchedRaw && typeof prefetchedRaw === 'object')
      ? prefetchedRaw
      : await getRaw([STORAGE_KEYS.FOLDERS, STORAGE_KEYS.CHANNELS, STORAGE_KEYS.INITIALIZED]);
    const folders = await _getFoldersUnlocked(raw);
    const channels = await _getChannelsUnlocked(raw);
    const folder = folders.find(f => f.id === folderId);
    if (!folder || !Array.isArray(folder.channels)) return false;

    const channelIndex = _buildChannelLookupIndex(channels);
    const targetLower = String(channelId || '').trim().toLowerCase();
    const normTarget = normalizeHandle(channelHandle || channelId);
    const normHandleOnly = normalizeHandle(channelHandle);
    const prevLen = folder.channels.length;

    folder.channels = folder.channels.filter(id => {
      if (!id) return false;
      const idStr = String(id).trim();
      const idLower = idStr.toLowerCase();
      const idNorm = normalizeHandle(idStr);
      if (idStr === channelId) return false;
      if (targetLower && idLower === targetLower) return false;
      if (normTarget && idNorm === normTarget) return false;
      if (normHandleOnly && idNorm === normHandleOnly) return false;

      // Cross-reference via channels dictionary & normalized lookup index
      const ch = (Object.prototype.hasOwnProperty.call(channels, idStr) ? channels[idStr] : null) ||
                 channelIndex.get(idLower) ||
                 (idNorm ? (channelIndex.get(idNorm) || channelIndex.get('@' + idNorm)) : null);
      if (ch) {
        if (targetLower && ch.id && String(ch.id).trim().toLowerCase() === targetLower) return false;
        if (normTarget && ch.handle && normalizeHandle(ch.handle) === normTarget) return false;
        if (normHandleOnly && ch.handle && normalizeHandle(ch.handle) === normHandleOnly) return false;
      }
      return true;
    });

    if (folder.channels.length !== prevLen) {
      await _setFoldersUnlocked(folders);
    }
    return true;
  }

  async function removeChannelFromFolder(folderId, channelId, channelHandle = '') {
    return withStorageLock(() => _removeChannelFromFolderUnlocked(folderId, channelId, null, channelHandle));
  }

  function _setIndexEntry(index, token, ch) {
    if (!token) return;
    const existing = index.get(token);
    if (existing && existing.id && String(existing.id).startsWith('UC') && (!ch.id || !String(ch.id).startsWith('UC'))) {
      return;
    }
    index.set(token, ch);
  }

  function _buildChannelLookupIndex(channelsObj) {
    const index = new Map();
    if (!channelsObj || typeof channelsObj !== 'object') return index;
    const entries = Array.isArray(channelsObj)
      ? channelsObj.map((ch, i) => [String(ch?.id || i), ch])
      : Object.entries(channelsObj);
    for (const [key, ch] of entries) {
      if (!ch || typeof ch !== 'object') continue;
      if (key && key !== '__proto__' && key !== 'constructor' && key !== 'prototype') {
        _setIndexEntry(index, String(key).trim().toLowerCase(), ch);
      }
      if (ch.id) {
        const idLower = String(ch.id).trim().toLowerCase();
        if (idLower) _setIndexEntry(index, idLower, ch);
        if (idLower.startsWith('@')) {
          const idNh = normalizeHandle(idLower);
          if (idNh) {
            _setIndexEntry(index, idNh, ch);
            _setIndexEntry(index, '@' + idNh, ch);
          }
        }
      }
      if (ch.handle) {
        const nh = normalizeHandle(ch.handle);
        if (nh) {
          _setIndexEntry(index, nh, ch);
          _setIndexEntry(index, '@' + nh, ch);
        }
      }
    }
    return index;
  }

  function _buildChannelMatcher(channelKeys, channels, prebuiltIndex = null) {
    const lowerIds = new Set();
    const normHandles = new Set();
    const channelIndex = prebuiltIndex || _buildChannelLookupIndex(channels);

    channelKeys.forEach(k => {
      if (!k) return;
      const strK = String(k).trim();
      if (!strK) return;
      const lowerK = strK.toLowerCase();
      lowerIds.add(lowerK);
      const nh = normalizeHandle(strK);
      if (nh) normHandles.add(nh);

      // O(1) cross-reference via channelIndex
      const ch = (channels && Object.prototype.hasOwnProperty.call(channels, strK) ? channels[strK] : null) ||
                 channelIndex.get(lowerK) ||
                 (nh ? (channelIndex.get(nh) || channelIndex.get('@' + nh)) : null);
      if (ch) {
        if (ch.id) lowerIds.add(String(ch.id).trim().toLowerCase());
        if (ch.handle) {
          const cnh = normalizeHandle(ch.handle);
          if (cnh) normHandles.add(cnh);
        }
      }
    });

    const isMatch = (cid) => {
      if (!cid) return false;
      const cStr = String(cid).trim();
      if (!cStr) return false;
      const cLower = cStr.toLowerCase();
      if (lowerIds.has(cLower)) return true;
      const cNormH = normalizeHandle(cStr);
      if (cNormH && normHandles.has(cNormH)) return true;

      const ch = (channels && Object.prototype.hasOwnProperty.call(channels, cStr) ? channels[cStr] : null) ||
                 channelIndex.get(cLower) ||
                 (cNormH ? (channelIndex.get(cNormH) || channelIndex.get('@' + cNormH)) : null);
      if (ch) {
        if (ch.id && lowerIds.has(String(ch.id).trim().toLowerCase())) return true;
        if (ch.handle && normHandles.has(normalizeHandle(ch.handle))) return true;
      }
      return false;
    };

    return { lowerIds, normHandles, isMatch };
  }

  /**
   * Atomically moves a batch of channels into a target folder and optionally removes them from source folder.
   */
  async function batchMoveChannels(sourceFolderId, targetFolderId, channelKeys) {
    if (!targetFolderId || !Array.isArray(channelKeys) || channelKeys.length === 0) {
      return { success: false, movedCount: 0 };
    }
    return withStorageLock(async () => {
      const raw = await getRaw([STORAGE_KEYS.FOLDERS, STORAGE_KEYS.CHANNELS, STORAGE_KEYS.INITIALIZED]);
      const folders = await _getFoldersUnlocked(raw);
      const channels = await _getChannelsUnlocked(raw);
      const targetFolder = folders.find(f => f.id === targetFolderId);
      if (!targetFolder) return { success: false, movedCount: 0 };
      if (!Array.isArray(targetFolder.channels)) targetFolder.channels = [];

      const sourceFolder = (sourceFolderId && sourceFolderId !== '__uncategorized__')
        ? folders.find(f => f.id === sourceFolderId)
        : null;

      const channelIndex = _buildChannelLookupIndex(channels);
      const { isMatch } = _buildChannelMatcher(channelKeys, channels, channelIndex);

      const targetExistingSet = new Set();
      const registerTargetEntry = (rawEntry) => {
        if (!rawEntry) return;
        const s = String(rawEntry).trim();
        if (!s) return;
        const sLower = s.toLowerCase();
        targetExistingSet.add(sLower);
        const nh = normalizeHandle(s);
        if (nh && s.startsWith('@')) {
          targetExistingSet.add(nh);
          targetExistingSet.add('@' + nh);
        }
        const canon = canonicalizeChannelId(s, channels, channelIndex);
        if (canon) {
          targetExistingSet.add(canon.toLowerCase());
        }
        const chObj = (channels && Object.prototype.hasOwnProperty.call(channels, s) ? channels[s] : null) ||
                      channelIndex.get(sLower) ||
                      (nh ? (channelIndex.get(nh) || channelIndex.get('@' + nh)) : null);
        if (chObj) {
          if (chObj.id) targetExistingSet.add(String(chObj.id).trim().toLowerCase());
          if (chObj.handle) {
            const cnh = normalizeHandle(chObj.handle);
            if (cnh) {
              targetExistingSet.add(cnh);
              targetExistingSet.add('@' + cnh);
            }
          }
        }
      };

      for (const existingCid of targetFolder.channels) {
        registerTargetEntry(existingCid);
      }

      let movedCount = 0;
      for (const k of channelKeys) {
        if (!k) continue;
        const strK = String(k).trim();
        if (!strK) continue;
        const lowerK = strK.toLowerCase();
        const nh = normalizeHandle(strK);
        const ch = (channels && Object.prototype.hasOwnProperty.call(channels, strK) ? channels[strK] : null) ||
                   channelIndex.get(lowerK) ||
                   (nh ? (channelIndex.get(nh) || channelIndex.get('@' + nh)) : null);
        const canonicalId = (ch && ch.id && String(ch.id).startsWith('UC'))
          ? String(ch.id).trim()
          : (ch && ch.id ? String(ch.id).trim() : strK);
        const canonLower = canonicalId.toLowerCase();
        const chHandleNorm = ch && ch.handle ? normalizeHandle(ch.handle) : (strK.startsWith('@') ? nh : '');

        const existsInTarget =
          targetExistingSet.has(canonLower) ||
          targetExistingSet.has(lowerK) ||
          (chHandleNorm ? (targetExistingSet.has(chHandleNorm) || targetExistingSet.has('@' + chHandleNorm)) : false);

        if (!existsInTarget) {
          targetFolder.channels.push(canonicalId);
          registerTargetEntry(canonicalId);
          movedCount++;
        }
      }

      let sourceRemoved = 0;
      if (sourceFolder && sourceFolder.id !== targetFolder.id && Array.isArray(sourceFolder.channels)) {
        const prevSrc = sourceFolder.channels.length;
        sourceFolder.channels = sourceFolder.channels.filter(cid => !isMatch(cid));
        sourceRemoved = prevSrc - sourceFolder.channels.length;
      }

      if (movedCount > 0 || sourceRemoved > 0) {
        await _setFoldersUnlocked(folders);
      }
      return { success: true, movedCount, sourceRemoved };
    });
  }

  /**
   * Atomically removes a batch of channels from a single folder.
   */
  async function batchRemoveChannelsFromFolder(folderId, channelKeys) {
    if (!folderId || !Array.isArray(channelKeys) || channelKeys.length === 0) {
      return { success: false, removedCount: 0 };
    }
    return withStorageLock(async () => {
      const raw = await getRaw([STORAGE_KEYS.FOLDERS, STORAGE_KEYS.CHANNELS, STORAGE_KEYS.INITIALIZED]);
      const folders = await _getFoldersUnlocked(raw);
      const channels = await _getChannelsUnlocked(raw);
      const folder = folders.find(f => f.id === folderId);
      if (!folder || !Array.isArray(folder.channels)) return { success: false, removedCount: 0 };

      const { isMatch } = _buildChannelMatcher(channelKeys, channels);

      const prevCount = folder.channels.length;
      const nextChannels = folder.channels.filter(cid => !isMatch(cid));
      const removedCount = prevCount - nextChannels.length;

      if (removedCount > 0) {
        const nextUndoHistory = await _buildNextUndoHistoryUnlocked(`自「${folder.name || folderId}」移出 ${removedCount} 個頻道`, folders, channels);
        folder.channels = nextChannels;
        const payload = { [STORAGE_KEYS.FOLDERS]: folders };
        if (nextUndoHistory) {
          payload[STORAGE_KEYS.UNDO_HISTORY] = nextUndoHistory;
        }
        await _setStorageUnlocked(payload);
      }
      return { success: true, removedCount };
    });
  }

  /**
   * Helper to determine if two channel representations are conclusively distinct entities
   * (e.g. they possess two different verified UC IDs or two different non-empty handles).
   */
  function isDistinctChannel(targetId, targetHandle, candidateId, candidateHandle) {
    const tId = String(targetId || '').trim();
    const cId = String(candidateId || '').trim();
    if (tId && cId && tId.startsWith('UC') && cId.startsWith('UC') && tId.toLowerCase() !== cId.toLowerCase()) {
      return true; // Two distinct verified UC IDs
    }
    const tH = normalizeHandle(targetHandle || (tId.startsWith('@') ? tId : ''));
    const cH = normalizeHandle(candidateHandle || (cId.startsWith('@') ? cId : ''));
    if (tH && cH && tH !== cH) {
      return true; // Two distinct handles
    }
    return false;
  }

  /**
   * Checks if a channel name or handle matches any defined folder autoKeywords
   */
  function matchesAutoKeywords(channelOrName, channelHandleOrKeywords, maybeKeywords) {
    let channelName = '';
    let channelHandle = '';
    let rawKeywords = null;
    let channelDesc = '';

    if (channelOrName && typeof channelOrName === 'object') {
      channelName = channelOrName.name || channelOrName.title || '';
      channelHandle = channelOrName.handle || '';
      channelDesc = channelOrName.description || '';
      rawKeywords = channelHandleOrKeywords;
    } else {
      channelName = channelOrName || '';
      channelHandle = channelHandleOrKeywords || '';
      rawKeywords = maybeKeywords;
    }

    const keywords = Array.isArray(rawKeywords)
      ? rawKeywords
      : (typeof rawKeywords === 'string' ? rawKeywords.split(/[,，\n]/).map(k => k.trim()).filter(Boolean) : []);

    if (keywords.length === 0) return false;
    const safeName = String(channelName || '').slice(0, 300);
    const safeHandle = String(channelHandle || '').slice(0, 150);
    const safeDesc = String(channelDesc || '').slice(0, 500);
    const nameStr = safeName.toLowerCase();
    const handleLower = safeHandle.toLowerCase();
    const handleStr = handleLower.startsWith('@') ? handleLower.slice(1) : handleLower;
    const descStr = safeDesc.toLowerCase();

    for (let i = 0; i < keywords.length; i++) {
      const kw = keywords[i];
      if (!kw || typeof kw !== 'string') continue;
      const cleanKw = kw.trim();
      if (!cleanKw) continue;
      if (cleanKw.charCodeAt(0) === 47) {
        const lastSlash = cleanKw.lastIndexOf('/');
        if (lastSlash > 1) {
          const pattern = cleanKw.slice(1, lastSlash);
          const rawFlags = cleanKw.slice(lastSlash + 1) || 'i';
          const re = getCompiledSafeRegex(pattern, rawFlags);
          if (re && (re.test(safeName) || re.test(safeHandle) || re.test(safeDesc))) return true;
          continue;
        }
      }
      const kwLower = cleanKw.toLowerCase();
      if (nameStr.includes(kwLower) || handleStr.includes(kwLower) || (descStr && descStr.includes(kwLower))) {
        return true;
      }
    }
    return false;
  }

  /**
   * Splits folder keyword rules into positive/negative plain substrings and compiled safe RegExp instances.
   * Supports negative exclude rules prefixed with `-` (e.g., `-shorts`, `-clips`).
   */
  function _compileKeywordRules(kwList) {
    const keywords = Array.isArray(kwList)
      ? kwList
      : (typeof kwList === 'string' ? kwList.split(/[,，\n]/).map(k => k.trim()).filter(Boolean) : []);
    const plainKeywords = [];
    const regexRules = [];
    const excludePlainKeywords = [];
    const excludeRegexRules = [];
    for (let i = 0; i < keywords.length; i++) {
      const kw = keywords[i];
      if (!kw || typeof kw !== 'string') continue;
      let cleanKw = kw.trim();
      if (!cleanKw) continue;
      let isExclude = false;
      if (cleanKw.length > 1 && cleanKw.charCodeAt(0) === 45) {
        isExclude = true;
        cleanKw = cleanKw.slice(1).trim();
        if (!cleanKw) continue;
      }
      if (cleanKw.charCodeAt(0) === 47) {
        const lastSlash = cleanKw.lastIndexOf('/');
        if (lastSlash > 1) {
          const pattern = cleanKw.slice(1, lastSlash);
          const rawFlags = cleanKw.slice(lastSlash + 1) || 'i';
          const re = getCompiledSafeRegex(pattern, rawFlags);
          if (re) {
            if (isExclude) excludeRegexRules.push({ re, raw: kw.trim() });
            else regexRules.push({ re, raw: kw.trim() });
          }
          continue;
        }
      }
      if (isExclude) excludePlainKeywords.push(cleanKw.toLowerCase());
      else plainKeywords.push(cleanKw.toLowerCase());
    }
    return { plainKeywords, regexRules, excludePlainKeywords, excludeRegexRules };
  }

  /**
   * Pre-normalizes channel name, handle, and description once prior to multi-folder rule evaluation.
   */
  function _prepareChannelMatchTarget(name, handle, desc) {
    const safeName = String(name || '').slice(0, 300);
    const safeHandle = String(handle || '').slice(0, 150);
    const safeDesc = String(desc || '').slice(0, 500);
    const nameLower = safeName.toLowerCase();
    const handleLower = safeHandle.toLowerCase();
    const handleBareLower = handleLower.startsWith('@') ? handleLower.slice(1) : handleLower;
    const descLower = safeDesc.toLowerCase();
    return { safeName, safeHandle, safeDesc, nameLower, handleBareLower, descLower };
  }

  /**
   * Evaluates precompiled keyword rules against a pre-normalized channel target.
   * Returns matched rule string or null (supports exclude rules prefixed with `-`).
   */
  function _matchCompiledRuleDetail(target, compiled) {
    if (!target || !compiled) return null;
    const { plainKeywords, regexRules, excludePlainKeywords, excludeRegexRules } = compiled;

    let matchedRule = null;
    for (let i = 0; i < plainKeywords.length; i++) {
      const kw = plainKeywords[i];
      if (
        target.nameLower.includes(kw) ||
        target.handleBareLower.includes(kw) ||
        (target.descLower && target.descLower.includes(kw))
      ) {
        matchedRule = kw;
        break;
      }
    }
    if (!matchedRule) {
      for (let i = 0; i < regexRules.length; i++) {
        const entry = regexRules[i];
        const re = entry.re || entry;
        if (
          re.test(target.safeName) ||
          re.test(target.safeHandle) ||
          re.test(target.safeDesc)
        ) {
          matchedRule = entry.raw || String(re);
          break;
        }
      }
    }
    if (!matchedRule) return null;

    if (excludePlainKeywords && excludePlainKeywords.length > 0) {
      for (let i = 0; i < excludePlainKeywords.length; i++) {
        const ekw = excludePlainKeywords[i];
        if (
          target.nameLower.includes(ekw) ||
          target.handleBareLower.includes(ekw) ||
          (target.descLower && target.descLower.includes(ekw))
        ) {
          return null;
        }
      }
    }
    if (excludeRegexRules && excludeRegexRules.length > 0) {
      for (let i = 0; i < excludeRegexRules.length; i++) {
        const entry = excludeRegexRules[i];
        const re = entry.re || entry;
        if (
          re.test(target.safeName) ||
          re.test(target.safeHandle) ||
          re.test(target.safeDesc)
        ) {
          return null;
        }
      }
    }
    return matchedRule;
  }

  function _matchesCompiledRules(target, compiled) {
    return _matchCompiledRuleDetail(target, compiled) !== null;
  }

  /**
   * Pre-parses folder autoKeywords, precompiles rules, and initializes O(1) normalized channel membership Sets
   * prior to batch channel loops.
   */
  function _prepareKeywordFolders(folders) {
    const prepared = [];
    if (!Array.isArray(folders)) return prepared;
    for (const folder of folders) {
      if (!folder || typeof folder !== 'object') continue;
      const kwList = Array.isArray(folder.autoKeywords)
        ? folder.autoKeywords
        : (typeof folder.autoKeywords === 'string'
            ? folder.autoKeywords.split(/[,，\n]/).map(k => k.trim()).filter(Boolean)
            : []);
      if (kwList.length === 0) continue;
      const compiled = _compileKeywordRules(kwList);
      if (compiled.plainKeywords.length === 0 && compiled.regexRules.length === 0) continue;
      if (!Array.isArray(folder.channels)) {
        folder.channels = [];
      }
      const channelSet = new Set();
      for (const existingRef of folder.channels) {
        if (!existingRef) continue;
        const s = String(existingRef).trim();
        channelSet.add(s);
        channelSet.add(s.toLowerCase());
        const nh = normalizeHandle(s);
        if (nh && s.startsWith('@')) {
          channelSet.add(nh);
          channelSet.add('@' + nh);
        }
      }
      prepared.push({
        folder,
        kwList,
        compiled,
        channelSet
      });
    }
    return prepared;
  }

  /**
   * Synchronously removes a channel from all folders and marks it as unsubscribed.
   * Matches across folder lists by canonical ID, @handle, aliases, and channel registry.
   */
  async function removeChannelFromAllFolders(channelId, channelHandle = '', channelName = '', { purgeFromStorage = false } = {}) {
    if (!channelId && !channelHandle && !channelName) return { success: false, removedCount: 0, affectedFolderIds: [] };

    return withStorageLock(async () => {
      const raw = await getRaw([STORAGE_KEYS.FOLDERS, STORAGE_KEYS.CHANNELS, STORAGE_KEYS.INITIALIZED]);
      const folders = await _getFoldersUnlocked(raw);
      const channels = await _getChannelsUnlocked(raw);

      const normTargetHandle = normalizeHandle(channelHandle || channelId);
      const targetLower = (channelId || '').trim().toLowerCase();
      const handleLower = (channelHandle || '').trim().toLowerCase();
      const nameLower = (channelName || '').trim().toLowerCase();

      // Identify all matching aliases/keys representing this channel
      const matchingIds = new Set();
      if (targetLower) matchingIds.add(targetLower);
      if (handleLower) {
        matchingIds.add(handleLower);
        if (!handleLower.startsWith('@')) matchingIds.add('@' + handleLower);
      }
      if (normTargetHandle) {
        matchingIds.add(normTargetHandle);
        matchingIds.add('@' + normTargetHandle);
      }

      // Pass 1: Fixed-point alias expansion across channels dictionary (order-independent)
      const matchedKeys = new Set();
      const channelEntries = Object.entries(channels);
      let expanded = true;
      let passCount = 0;
      while (expanded && passCount < 4) {
        expanded = false;
        passCount++;
        for (const [key, ch] of channelEntries) {
          if (!ch || matchedKeys.has(key)) continue;
          const kLower = key.toLowerCase();
          const kNorm = normalizeHandle(key);
          const chIdLower = (ch.id || '').toLowerCase();
          const chHandleNorm = normalizeHandle(ch.handle || '');
          const chHandleLower = (ch.handle || '').toLowerCase();
          const chNameLower = (ch.name || '').trim().toLowerCase();

          const isMatch = (
            matchingIds.has(kLower) ||
            (kNorm && matchingIds.has(kNorm)) ||
            (chIdLower && matchingIds.has(chIdLower)) ||
            (chHandleNorm && matchingIds.has(chHandleNorm)) ||
            (chHandleLower && matchingIds.has(chHandleLower)) ||
            (nameLower && chNameLower && chNameLower === nameLower && !isDistinctChannel(channelId, channelHandle, ch.id, ch.handle))
          );

          if (isMatch) {
            matchedKeys.add(key);
            expanded = true;
            matchingIds.add(kLower);
            if (ch.id) matchingIds.add(ch.id.toLowerCase());
            if (ch.handle) {
              matchingIds.add(ch.handle.toLowerCase());
              const hNorm = normalizeHandle(ch.handle);
              if (hNorm) {
                matchingIds.add(hNorm);
                matchingIds.add('@' + hNorm);
              }
            }
          }
        }
      }

      // Pass 2: Filter each folder BEFORE deleting/mutating channel dictionary entries
      let totalRemoved = 0;
      const affectedFolderIds = [];
      const channelsSnapshot = channels;
      const nextFolders = folders.map(f => ({ ...f, channels: Array.isArray(f.channels) ? [...f.channels] : [] }));

      for (const folder of folders) {
        if (!Array.isArray(folder.channels) || folder.channels.length === 0) continue;

        const prevLen = folder.channels.length;
        folder.channels = folder.channels.filter(id => {
          if (!id) return false;
          const idLower = String(id).trim().toLowerCase();
          const idNorm = normalizeHandle(id);

          if (matchingIds.has(idLower)) return false;
          if (idNorm && matchingIds.has(idNorm)) return false;

          const ch = channelsSnapshot[id];
          if (ch) {
            if (ch.id && matchingIds.has(ch.id.toLowerCase())) return false;
            if (ch.handle) {
              if (matchingIds.has(ch.handle.toLowerCase())) return false;
              const hNorm = normalizeHandle(ch.handle);
              if (hNorm && matchingIds.has(hNorm)) return false;
            }
            if (nameLower && ch.name && ch.name.trim().toLowerCase() === nameLower && !isDistinctChannel(channelId, channelHandle, ch.id, ch.handle)) return false;
          }

          return true;
        });

        const removedInFolder = prevLen - folder.channels.length;
        if (removedInFolder > 0) {
          totalRemoved += removedInFolder;
          affectedFolderIds.push(folder.id);
        }
      }

      let channelStateChanged = false;
      let nextUndoHistory = null;
      if (totalRemoved > 0 || matchedKeys.size > 0) {
        nextUndoHistory = await _buildNextUndoHistoryUnlocked(`移除頻道「${channelName || channelHandle || channelId}」`, nextFolders, channels);
      }
      for (const k of matchedKeys) {
        if (purgeFromStorage) {
          delete channels[k];
          channelStateChanged = true;
        } else if (channels[k] && channels[k].isSubscribed !== false) {
          channels[k].isSubscribed = false;
          channelStateChanged = true;
        }
      }

      if (totalRemoved > 0 || channelStateChanged) {
        const payload = {
          [STORAGE_KEYS.FOLDERS]: folders,
          [STORAGE_KEYS.CHANNELS]: channels
        };
        if (nextUndoHistory) {
          payload[STORAGE_KEYS.UNDO_HISTORY] = nextUndoHistory;
        }
        await setRaw(payload);
        notifyChange(false);
      }

      return {
        success: true,
        removedCount: totalRemoved,
        affectedFolderIds
      };
    });
  }

  /**
   * Atomically removes a batch of unsubscribed channels across all folders and purges them from channels registry.
   */
  async function batchRemoveUnsubscribedChannels(channelsList = [], { purgeFromStorage = true } = {}) {
    if (!Array.isArray(channelsList) || channelsList.length === 0) {
      return { success: true, removedChannelsCount: 0, totalFolderEntriesRemoved: 0, affectedFolderIds: [] };
    }

    return withStorageLock(async () => {
      const raw = await getRaw([STORAGE_KEYS.FOLDERS, STORAGE_KEYS.CHANNELS, STORAGE_KEYS.INITIALIZED]);
      const folders = await _getFoldersUnlocked(raw);
      const channels = await _getChannelsUnlocked(raw);

      // 1. Build a comprehensive set of tokens/IDs/handles to remove
      const matchingIds = new Set();
      const namesToPurgeMap = new Map();

      for (const item of channelsList) {
        if (!item) continue;
        const id = typeof item === 'string' ? item : (item.id || '');
        const handle = typeof item === 'object' ? (item.handle || '') : '';
        const name = typeof item === 'object' ? (item.name || '') : '';

        const targetLower = (id || '').toLowerCase().trim();
        const handleLower = (handle || '').toLowerCase().trim();
        const normHandle = normalizeHandle(handle || id);
        const nameLower = (name || '').toLowerCase().trim();

        if (targetLower) matchingIds.add(targetLower);
        if (handleLower) {
          matchingIds.add(handleLower);
          if (!handleLower.startsWith('@')) matchingIds.add('@' + handleLower);
        }
        if (normHandle) {
          matchingIds.add(normHandle);
          matchingIds.add('@' + normHandle);
        }
        if (nameLower && nameLower !== targetLower) {
          let bucket = namesToPurgeMap.get(nameLower);
          if (!bucket) {
            bucket = [];
            namesToPurgeMap.set(nameLower, bucket);
          }
          bucket.push(item);
        }
      }

      const matchesNameBucket = (chNameLower, ch) => {
        if (!chNameLower) return false;
        const bucket = namesToPurgeMap.get(chNameLower);
        if (!bucket) return false;
        for (let i = 0; i < bucket.length; i++) {
          const item = bucket[i];
          if (!isDistinctChannel(item.id, item.handle, ch.id, ch.handle)) {
            return true;
          }
        }
        return false;
      };

      // 2. Fixed-point alias expansion across channels dictionary (order-independent)
      const matchedKeys = new Set();
      const channelEntries = Object.entries(channels);
      let expanded = true;
      let passCount = 0;
      while (expanded && passCount < 4) {
        expanded = false;
        passCount++;
        for (const [key, ch] of channelEntries) {
          if (!ch || matchedKeys.has(key)) continue;
          const kLower = key.toLowerCase();
          const kNorm = normalizeHandle(key);
          const chIdLower = (ch.id || '').toLowerCase();
          const chHandleNorm = normalizeHandle(ch.handle || '');
          const chHandleLower = (ch.handle || '').toLowerCase();
          const chNameLower = (ch.name || '').trim().toLowerCase();

          const isNameMatched = matchesNameBucket(chNameLower, ch);

          const isMatch = (
            matchingIds.has(kLower) ||
            (kNorm && matchingIds.has(kNorm)) ||
            (chIdLower && matchingIds.has(chIdLower)) ||
            (chHandleNorm && matchingIds.has(chHandleNorm)) ||
            (chHandleLower && matchingIds.has(chHandleLower)) ||
            isNameMatched
          );

          if (isMatch) {
            matchedKeys.add(key);
            expanded = true;
            matchingIds.add(kLower);
            if (ch.id) matchingIds.add(ch.id.toLowerCase());
            if (ch.handle) {
              matchingIds.add(ch.handle.toLowerCase());
              const hNorm = normalizeHandle(ch.handle);
              if (hNorm) {
                matchingIds.add(hNorm);
                matchingIds.add('@' + hNorm);
              }
            }
          }
        }
      }

      // 3. Filter all folders BEFORE mutating/deleting channel entries
      const prevFoldersSnapshot = folders.map(f => ({ ...f, channels: Array.isArray(f.channels) ? [...f.channels] : [] }));
      let totalFolderEntriesRemoved = 0;
      const affectedFolderIds = [];

      for (const folder of folders) {
        if (!Array.isArray(folder.channels) || folder.channels.length === 0) continue;

        const prevLen = folder.channels.length;
        folder.channels = folder.channels.filter(id => {
          if (!id) return false;
          const idLower = String(id).trim().toLowerCase();
          const idNorm = normalizeHandle(id);

          if (matchingIds.has(idLower)) return false;
          if (idNorm && matchingIds.has(idNorm)) return false;

          const ch = channels[id];
          if (ch) {
            if (ch.id && matchingIds.has(ch.id.toLowerCase())) return false;
            if (ch.handle) {
              if (matchingIds.has(ch.handle.toLowerCase())) return false;
              const hNorm = normalizeHandle(ch.handle);
              if (hNorm && matchingIds.has(hNorm)) return false;
            }
            if (ch.name && matchesNameBucket(ch.name.trim().toLowerCase(), ch)) {
              return false;
            }
          }

          return true;
        });

        const removedInFolder = prevLen - folder.channels.length;
        if (removedInFolder > 0) {
          totalFolderEntriesRemoved += removedInFolder;
          affectedFolderIds.push(folder.id);
        }
      }

      const affectedChannelsCount = matchedKeys.size;
      let nextUndoHistory = null;
      if (affectedChannelsCount > 0 || totalFolderEntriesRemoved > 0) {
        nextUndoHistory = await _buildNextUndoHistoryUnlocked(`批次清理 ${affectedChannelsCount || totalFolderEntriesRemoved} 個已退訂頻道`, prevFoldersSnapshot, channels);
      }

      let channelsChanged = false;
      for (const k of matchedKeys) {
        if (purgeFromStorage) {
          delete channels[k];
          channelsChanged = true;
        } else if (channels[k] && channels[k].isSubscribed !== false) {
          channels[k].isSubscribed = false;
          channelsChanged = true;
        }
      }

      if (channelsChanged || totalFolderEntriesRemoved > 0) {
        const payload = {
          [STORAGE_KEYS.FOLDERS]: folders,
          [STORAGE_KEYS.CHANNELS]: channels
        };
        if (nextUndoHistory) {
          payload[STORAGE_KEYS.UNDO_HISTORY] = nextUndoHistory;
        }
        await setRaw(payload);
        notifyChange(false);
      }

      return {
        success: true,
        removedChannelsCount: affectedChannelsCount,
        totalFolderEntriesRemoved,
        affectedFolderIds
      };
    });
  }

  function _resolveDefaultFolderKeywords() {
    if (typeof YTFolderUtils !== 'undefined' && YTFolderUtils && YTFolderUtils.DEFAULT_FOLDER_KEYWORDS) {
      return YTFolderUtils.DEFAULT_FOLDER_KEYWORDS;
    }
    if (typeof globalThis !== 'undefined') {
      if (globalThis.DEFAULT_FOLDER_KEYWORDS) return globalThis.DEFAULT_FOLDER_KEYWORDS;
      if (globalThis.YTFolderUtils && globalThis.YTFolderUtils.DEFAULT_FOLDER_KEYWORDS) {
        return globalThis.YTFolderUtils.DEFAULT_FOLDER_KEYWORDS;
      }
    }
    if (typeof YT_INITIAL_DATA !== 'undefined' && YT_INITIAL_DATA && Array.isArray(YT_INITIAL_DATA.folders)) {
      const map = {};
      for (const f of YT_INITIAL_DATA.folders) {
        if (f && f.id && Array.isArray(f.autoKeywords) && f.autoKeywords.length > 0) {
          map[f.id] = f.autoKeywords;
        }
      }
      if (Object.keys(map).length > 0) return map;
    }
    if (typeof require !== 'undefined') {
      try {
        const initData = require('./initial_data.js');
        if (initData && initData.DEFAULT_FOLDER_KEYWORDS) {
          return initData.DEFAULT_FOLDER_KEYWORDS;
        }
        if (initData && initData.YTFolderUtils && initData.YTFolderUtils.DEFAULT_FOLDER_KEYWORDS) {
          return initData.YTFolderUtils.DEFAULT_FOLDER_KEYWORDS;
        }
        if (initData && Array.isArray(initData.folders)) {
          const map = {};
          for (const f of initData.folders) {
            if (f && f.id && Array.isArray(f.autoKeywords) && f.autoKeywords.length > 0) {
              map[f.id] = f.autoKeywords;
            }
          }
          if (Object.keys(map).length > 0) return map;
        }
      } catch (e) {}
    }
    return {};
  }

  /**
   * One-time migration for upgraded v1.4.0 installations: seeds starter autoKeywords
   * into empty default folders when no folders have any keywords yet.
   */
  async function seedDefaultFolderKeywordsIfEmpty() {
    return withStorageLock(async () => {
      const raw = await getRaw([STORAGE_KEYS.FOLDERS, STORAGE_KEYS.SETTINGS, STORAGE_KEYS.INITIALIZED]);
      const initialSettings = _mergeSettingsFromRaw(raw[STORAGE_KEYS.SETTINGS]);
      if (initialSettings.seededDefaultKeywords === true) {
        return { seeded: false, updatedFoldersCount: 0 };
      }

      const folders = await _getFoldersUnlocked(raw);
      const settings = _mergeSettingsFromRaw(raw[STORAGE_KEYS.SETTINGS]);
      const defaultKeywordsMap = _resolveDefaultFolderKeywords();

      const hasAnyKeywords = folders.some(f => f && Array.isArray(f.autoKeywords) && f.autoKeywords.length > 0);
      let updatedFoldersCount = 0;

      if (!hasAnyKeywords && defaultKeywordsMap && typeof defaultKeywordsMap === 'object') {
        for (const f of folders) {
          if (!f || !f.id) continue;
          const starter = Object.prototype.hasOwnProperty.call(defaultKeywordsMap, f.id)
            ? defaultKeywordsMap[f.id]
            : null;
          const hasEmptyKeywords = !Array.isArray(f.autoKeywords) || f.autoKeywords.length === 0;
          const hasNoChannels = !f.channels || f.channels.length === 0;
          if (Array.isArray(starter) && starter.length > 0 && hasEmptyKeywords && hasNoChannels) {
            f.autoKeywords = [...starter];
            updatedFoldersCount++;
          }
        }
      }

      settings.seededDefaultKeywords = true;
      const payload = { [STORAGE_KEYS.SETTINGS]: settings };
      if (updatedFoldersCount > 0) {
        payload[STORAGE_KEYS.FOLDERS] = folders;
      }
      await setRaw(payload);
      if (updatedFoldersCount > 0) {
        notifyChange();
      }

      return {
        seeded: updatedFoldersCount > 0,
        updatedFoldersCount
      };
    });
  }

  /**
   * Enriches stored channels metadata (avatarUrl, name, handle, description) from live YouTube subscription data.
   * When `options.onlyUncategorized === true`, skips auto-categorization for channels already in any folder.
   */
  async function enrichChannelsMetadata(liveChannelsList = [], options = {}) {
    if (!Array.isArray(liveChannelsList) || liveChannelsList.length === 0) {
      return { updatedCount: 0, newChannelsCount: 0, autoCategorizedCount: 0 };
    }

    const onlyUncategorized = Boolean(options && options.onlyUncategorized);

    return withStorageLock(async () => {
      const raw = await getRaw([STORAGE_KEYS.FOLDERS, STORAGE_KEYS.CHANNELS, STORAGE_KEYS.INITIALIZED]);
      const folders = await _getFoldersUnlocked(raw);
      const channels = await _getChannelsUnlocked(raw);
      let updatedCount = 0;
      let newChannelsCount = 0;
      let autoCategorizedCount = 0;
      let foldersChanged = false;

      // Pre-parse autoKeywords and build O(1) membership sets once before channel loop
      const preparedKeywordFolders = _prepareKeywordFolders(folders);

      // Build O(1) lookup index for existing channels once (reused for lookup & categorization checks)
      const keyByIdOrHandle = new Map();
      const setKeyIndex = (token, key, ch) => {
        if (!token) return;
        const existingKey = keyByIdOrHandle.get(token);
        if (existingKey) {
          const existingCh = channels[existingKey];
          if (existingCh && existingCh.id && String(existingCh.id).startsWith('UC') && (!ch.id || !String(ch.id).startsWith('UC'))) {
            return;
          }
        }
        keyByIdOrHandle.set(token, key);
      };
      for (const [key, ch] of Object.entries(channels)) {
        if (!ch || typeof ch !== 'object') continue;
        if (key && key !== '__proto__' && key !== 'constructor' && key !== 'prototype') {
          const kLower = String(key).trim().toLowerCase();
          if (kLower) setKeyIndex(kLower, key, ch);
          const kNorm = normalizeHandle(key);
          if (kNorm) {
            setKeyIndex(kNorm, key, ch);
            if (kLower.startsWith('@')) setKeyIndex('@' + kNorm, key, ch);
          }
        }
        if (ch.id) {
          const idLower = String(ch.id).trim().toLowerCase();
          if (idLower) setKeyIndex(idLower, key, ch);
          if (idLower.startsWith('@')) {
            const idNh = normalizeHandle(idLower);
            if (idNh) {
              setKeyIndex(idNh, key, ch);
              setKeyIndex('@' + idNh, key, ch);
            }
          }
        }
        if (ch.handle) {
          const chH = normalizeHandle(ch.handle);
          if (chH) {
            setKeyIndex(chH, key, ch);
            setKeyIndex('@' + chH, key, ch);
          }
        }
      }

      // Build O(1) set of already-categorized channel tokens when onlyUncategorized is enabled
      let alreadyCategorizedTokens = null;
      if (onlyUncategorized) {
        alreadyCategorizedTokens = new Set();
        for (const f of folders) {
          if (!f || !Array.isArray(f.channels)) continue;
          for (const chRef of f.channels) {
            if (!chRef) continue;
            const refStr = String(chRef).trim();
            if (!refStr) continue;
            const refLower = refStr.toLowerCase();
            alreadyCategorizedTokens.add(refLower);
            const nh = normalizeHandle(refStr);
            if (nh) {
              alreadyCategorizedTokens.add(nh);
              alreadyCategorizedTokens.add('@' + nh);
            }
            const resolvedKey = Object.prototype.hasOwnProperty.call(channels, refStr)
              ? refStr
              : (keyByIdOrHandle.get(refLower) ||
                 (nh ? (keyByIdOrHandle.get(nh) || keyByIdOrHandle.get('@' + nh)) : null));
            const chObj = resolvedKey ? channels[resolvedKey] : null;
            if (chObj) {
              if (chObj.id) {
                const cidLower = String(chObj.id).trim().toLowerCase();
                if (cidLower) alreadyCategorizedTokens.add(cidLower);
              }
              if (chObj.handle) {
                const chH = normalizeHandle(chObj.handle);
                if (chH) {
                  alreadyCategorizedTokens.add(chH);
                  alreadyCategorizedTokens.add('@' + chH);
                }
              }
            }
          }
        }
      }

      for (const liveCh of liveChannelsList) {
        if (!liveCh) continue;
        const lId = liveCh.id ? String(liveCh.id).trim() : '';
        const lHandle = liveCh.handle ? String(liveCh.handle).trim() : '';
        const lNormHandle = normalizeHandle(lHandle);
        const lName = liveCh.name ? String(liveCh.name).trim() : '';
        const lAvatar = sanitizeAvatarUrl(liveCh.avatarUrl);
        const lDesc = (liveCh.description && typeof liveCh.description === 'string')
          ? liveCh.description.trim().slice(0, 500)
          : '';

        if (!lId && !lHandle) continue;
        if (checkSystemActionTitle(lName) || checkSystemActionTitle(lHandle) || checkSystemActionTitle(lId)) continue;

        const foundKey = (lId && keyByIdOrHandle.get(lId.toLowerCase())) ||
                         (lNormHandle && keyByIdOrHandle.get(lNormHandle)) ||
                         null;

        let targetObj = null;
        if (foundKey && channels[foundKey]) {
          const target = channels[foundKey];
          let changed = false;

          if (lAvatar && (!target.avatarUrl || target.avatarUrl.includes('default_avatar'))) {
            target.avatarUrl = lAvatar;
            changed = true;
          }
          if (lName && (!target.name || target.name === target.id || target.name.startsWith('UC') || target.name === target.handle)) {
            target.name = lName;
            changed = true;
          }
          if (lHandle && !target.handle) {
            target.handle = lHandle.startsWith('@') ? lHandle : `@${lHandle}`;
            changed = true;
          }
          if (lId && lId.startsWith('UC') && (!target.id || !target.id.startsWith('UC'))) {
            target.id = lId;
            changed = true;
          }
          if (lDesc && target.description !== lDesc) {
            target.description = lDesc;
            changed = true;
          }
          if (target.isSubscribed !== true) {
            target.isSubscribed = true;
            changed = true;
          }
          if (lId && lId.startsWith('UC') && !isForbiddenKey(lId) && foundKey !== lId && !channels[lId]) {
            channels[lId] = target;
            if (!foundKey.startsWith('UC')) {
              delete channels[foundKey];
              // Rewrite folder references pointing to old @handle/non-UC key -> canonical UC ID
              const oldLower = String(foundKey).trim().toLowerCase();
              for (const f of folders) {
                if (!f || !Array.isArray(f.channels)) continue;
                let fModified = false;
                for (let fi = 0; fi < f.channels.length; fi++) {
                  const ref = f.channels[fi];
                  if (ref && String(ref).trim().toLowerCase() === oldLower) {
                    f.channels[fi] = lId;
                    fModified = true;
                  }
                }
                if (fModified) {
                  f.channels = Array.from(new Set(f.channels));
                  foldersChanged = true;
                }
              }
            }
            keyByIdOrHandle.set(lId.toLowerCase(), lId);
            if (lNormHandle) {
              keyByIdOrHandle.set(lNormHandle, lId);
              keyByIdOrHandle.set('@' + lNormHandle, lId);
            }
            const oldKeyLower = String(foundKey).trim().toLowerCase();
            keyByIdOrHandle.set(oldKeyLower, lId);
            changed = true;
          } else if (lNormHandle) {
            keyByIdOrHandle.set(lNormHandle, foundKey);
            keyByIdOrHandle.set('@' + lNormHandle, foundKey);
          }

          if (changed) updatedCount++;
          targetObj = target;
        } else if (lId && !isForbiddenKey(lId)) {
          // Channel exists in live YouTube subs but not in local channels dictionary; add it
          const newCh = {
            id: lId,
            name: lName || lHandle || lId,
            handle: lHandle ? (lHandle.startsWith('@') ? lHandle : `@${lHandle}`) : '',
            avatarUrl: lAvatar || '',
            isSubscribed: true
          };
          if (lDesc) {
            newCh.description = lDesc;
          }
          channels[lId] = newCh;
          keyByIdOrHandle.set(lId.toLowerCase(), lId);
          if (lNormHandle) {
            keyByIdOrHandle.set(lNormHandle, lId);
            keyByIdOrHandle.set('@' + lNormHandle, lId);
          }
          updatedCount++;
          newChannelsCount++;
          targetObj = newCh;
        }

        // Phase 4.1: Smart Auto-Categorization based on precompiled rules & Set membership
        if (targetObj && preparedKeywordFolders.length > 0) {
          const evalId = targetObj.id || lId;
          const evalIdLower = evalId ? String(evalId).trim().toLowerCase() : '';
          const lIdLower = lId ? lId.toLowerCase() : '';
          const evalHandle = targetObj.handle || lHandle;
          const evalHandleNorm = normalizeHandle(evalHandle);
          const isAlreadyCategorized = onlyUncategorized && alreadyCategorizedTokens && (
            (evalIdLower && alreadyCategorizedTokens.has(evalIdLower)) ||
            (lIdLower && alreadyCategorizedTokens.has(lIdLower)) ||
            (evalHandleNorm && (alreadyCategorizedTokens.has(evalHandleNorm) || alreadyCategorizedTokens.has('@' + evalHandleNorm)))
          );

          if (!isAlreadyCategorized) {
            const evalName = targetObj.name || lName;
            const evalDesc = lDesc || targetObj.description || '';
            const matchTarget = _prepareChannelMatchTarget(evalName, evalHandle, evalDesc);
            let matchedAnyFolder = false;
            for (let i = 0; i < preparedKeywordFolders.length; i++) {
              const entry = preparedKeywordFolders[i];
              const evalIdNorm = evalHandleNorm;
              if (
                entry.channelSet.has(evalId) ||
                (evalIdLower && entry.channelSet.has(evalIdLower)) ||
                (lIdLower && entry.channelSet.has(lIdLower)) ||
                (evalIdNorm && (entry.channelSet.has(evalIdNorm) || entry.channelSet.has('@' + evalIdNorm)))
              ) continue;
              if (_matchesCompiledRules(matchTarget, entry.compiled)) {
                entry.folder.channels.push(evalId);
                entry.channelSet.add(evalId);
                if (evalIdLower) entry.channelSet.add(evalIdLower);
                if (evalIdNorm) {
                  entry.channelSet.add(evalIdNorm);
                  entry.channelSet.add('@' + evalIdNorm);
                }
                foldersChanged = true;
                matchedAnyFolder = true;
              }
            }
            if (matchedAnyFolder) {
              autoCategorizedCount++;
              if (alreadyCategorizedTokens) {
                if (evalIdLower) alreadyCategorizedTokens.add(evalIdLower);
                if (lIdLower) alreadyCategorizedTokens.add(lIdLower);
                if (evalHandleNorm) {
                  alreadyCategorizedTokens.add(evalHandleNorm);
                  alreadyCategorizedTokens.add('@' + evalHandleNorm);
                }
              }
            }
          }
        }
      }

      if (updatedCount > 0 || foldersChanged) {
        const payload = { [STORAGE_KEYS.CHANNELS]: channels };
        if (foldersChanged) {
          payload[STORAGE_KEYS.FOLDERS] = folders;
        }
        await setRaw(payload);
        notifyChange(false);
      }

      return { updatedCount, newChannelsCount, autoCategorizedCount };
    });
  }

  async function toggleChannelInFolder(folderId, channelInfo) {
    return withStorageLock(async () => {
      const raw = await getRaw([STORAGE_KEYS.FOLDERS, STORAGE_KEYS.CHANNELS, STORAGE_KEYS.INITIALIZED]);
      const folders = await _getFoldersUnlocked(raw);
      const channels = await _getChannelsUnlocked(raw);
      const folder = folders.find(f => f.id === folderId);
      if (!folder) return false;

      const channelIndex = _buildChannelLookupIndex(channels);
      const chId = channelInfo.id || channelInfo.handle || '';
      const chHandle = channelInfo.handle || '';
      const chNorm = normalizeHandle(chHandle || chId);
      const chLower = chId.toLowerCase();

      const exists = Array.isArray(folder.channels) && folder.channels.some(id => {
        if (!id) return false;
        const idStr = String(id).trim();
        const idLower = idStr.toLowerCase();
        if (chLower && idLower === chLower) return true;
        if (chNorm && normalizeHandle(idStr) === chNorm) return true;

        // Cross-reference via channels dictionary & lookup index
        const ch = (Object.prototype.hasOwnProperty.call(channels, idStr) ? channels[idStr] : null) ||
                   channelIndex.get(idLower) ||
                   null;
        if (ch) {
          if (chLower && ch.id && String(ch.id).trim().toLowerCase() === chLower) return true;
          if (chNorm && ch.handle && normalizeHandle(ch.handle) === chNorm) return true;
        }
        return false;
      });

      if (exists) {
        await _removeChannelFromFolderUnlocked(folderId, chId, raw, chHandle);
        return false; // Removed
      } else {
        await _addChannelToFolderUnlocked(folderId, channelInfo, raw);
        return true; // Added
      }
    });
  }

  async function getFoldersByChannel(channelId, channelHandle = '') {
    const raw = await getRaw([STORAGE_KEYS.FOLDERS, STORAGE_KEYS.CHANNELS, STORAGE_KEYS.INITIALIZED]);
    const folders = await _getFoldersUnlocked(raw);
    const channels = await _getChannelsUnlocked(raw);
    const matchedFolderIds = [];

    const channelIndex = _buildChannelLookupIndex(channels);
    const normHandle = normalizeHandle(channelHandle);
    const normId = channelId ? String(channelId).trim().toLowerCase() : '';

    for (const folder of folders) {
      if (!Array.isArray(folder.channels)) continue;

      let matched = false;
      for (const chRef of folder.channels) {
        if (!chRef) continue;
        const refStr = String(chRef).trim();
        const refLower = refStr.toLowerCase();
        const refNorm = normalizeHandle(refStr);

        if (normId && refLower === normId) {
          matched = true;
          break;
        }
        if (normHandle && (refNorm === normHandle || refLower === '@' + normHandle)) {
          matched = true;
          break;
        }

        // Check via channels dictionary & lookup index
        const ch = (Object.prototype.hasOwnProperty.call(channels, refStr) ? channels[refStr] : null) ||
                   channelIndex.get(refLower) ||
                   (refNorm ? (channelIndex.get(refNorm) || channelIndex.get('@' + refNorm)) : null);
        if (ch) {
          if (normId && ch.id && String(ch.id).trim().toLowerCase() === normId) {
            matched = true;
            break;
          }
          if (normHandle && ch.handle && normalizeHandle(ch.handle) === normHandle) {
            matched = true;
            break;
          }
        }
      }

      if (matched) {
        matchedFolderIds.push(folder.id);
      }
    }
    return matchedFolderIds;
  }

  /**
   * Pure in-memory calculation of uncategorized subscribed channels using O(1) hash indexing.
   */
  function computeUncategorizedChannels(folders = [], channels = {}) {
    const safeFolders = Array.isArray(folders) ? folders : [];
    const safeChannels = (channels && typeof channels === 'object') ? channels : {};
    const assignedTokens = new Set();

    const channelByToken = _buildChannelLookupIndex(safeChannels);
    const isDict = !Array.isArray(safeChannels);
    const channelList = Array.isArray(safeChannels) ? safeChannels : Object.values(safeChannels);

    for (const f of safeFolders) {
      if (!f || !Array.isArray(f.channels)) continue;
      for (const chRef of f.channels) {
        if (!chRef) continue;
        const refStr = String(chRef).trim();
        if (!refStr) continue;
        const refLower = refStr.toLowerCase();
        assignedTokens.add(refLower);
        const nh = normalizeHandle(refStr);
        if (nh) {
          assignedTokens.add(nh);
          assignedTokens.add('@' + nh);
        }

        const chObj = (isDict && Object.prototype.hasOwnProperty.call(safeChannels, refStr) ? safeChannels[refStr] : null) ||
                      channelByToken.get(refLower) ||
                      (nh ? (channelByToken.get(nh) || channelByToken.get('@' + nh)) : null);
        if (chObj) {
          if (chObj.id) assignedTokens.add(String(chObj.id).trim().toLowerCase());
          if (chObj.handle) {
            const chH = normalizeHandle(chObj.handle);
            if (chH) {
              assignedTokens.add(chH);
              assignedTokens.add('@' + chH);
            }
          }
        }
      }
    }

    const uncategorized = [];
    for (const ch of channelList) {
      if (!ch) continue;
      const idStr = ch.id ? String(ch.id).trim().toLowerCase() : '';
      const handleStr = ch.handle ? normalizeHandle(ch.handle) : '';

      const isAssigned = (idStr && assignedTokens.has(idStr)) ||
                         (handleStr && (assignedTokens.has(handleStr) || assignedTokens.has('@' + handleStr)));

      if (!isAssigned && ch.isSubscribed !== false) {
        if (!checkSystemActionTitle(ch.name) && !checkSystemActionTitle(ch.handle) && !checkSystemActionTitle(ch.id)) {
          uncategorized.push(ch);
        }
      }
    }
    return uncategorized;
  }

  async function getUncategorizedChannels() {
    const raw = await getRaw([STORAGE_KEYS.FOLDERS, STORAGE_KEYS.CHANNELS, STORAGE_KEYS.INITIALIZED]);
    const folders = await _getFoldersUnlocked(raw);
    const channels = await _getChannelsUnlocked(raw);
    return computeUncategorizedChannels(folders, channels);
  }

  async function batchAddChannels(channelsArray) {
    if (!Array.isArray(channelsArray) || channelsArray.length === 0) {
      return { total: 0, newCount: 0 };
    }
    return withStorageLock(async () => {
      const raw = await getRaw([STORAGE_KEYS.FOLDERS, STORAGE_KEYS.CHANNELS, STORAGE_KEYS.INITIALIZED]);
      const channels = await _getChannelsUnlocked(raw);
      const folders = await _getFoldersUnlocked(raw);
      let newCount = 0;
      let changedCount = 0;
      let foldersChanged = false;

      // Pre-parse autoKeywords and build O(1) membership sets once before channel loop
      const preparedKeywordFolders = _prepareKeywordFolders(folders);

      // Build O(1) lookup index
      const keyByToken = new Map();
      for (const [k, ch] of Object.entries(channels)) {
        keyByToken.set(k.toLowerCase(), k);
        if (ch?.id) keyByToken.set(String(ch.id).toLowerCase(), k);
        if (ch?.handle) {
          const nh = normalizeHandle(ch.handle);
          if (nh) keyByToken.set(nh, k);
        }
      }

      for (const ch of channelsArray) {
        if (!ch || typeof ch !== 'object') continue;
        const rawId = ch.id ? String(ch.id).trim() : '';
        const rawHandle = ch.handle ? String(ch.handle).trim() : '';
        const id = rawId || rawHandle;
        if (!id || isForbiddenKey(id)) continue;
        if (checkSystemActionTitle(ch.name) || checkSystemActionTitle(rawHandle) || checkSystemActionTitle(id)) {
          continue;
        }

        const normH = normalizeHandle(rawHandle || id);
        const existingKey = keyByToken.get(String(id).toLowerCase()) || (normH ? keyByToken.get(normH) : undefined);

        let targetKey = existingKey || id;
        const existingCh = existingKey ? channels[existingKey] : null;
        if (!existingKey) {
          newCount++;
        } else if (rawId.startsWith('UC') && !String(existingKey).startsWith('UC') && !isForbiddenKey(rawId) && !channels[rawId]) {
          // Upgrade @handle key -> canonical UC key
          delete channels[existingKey];
          targetKey = rawId;
        }

        const resolvedId = (rawId.startsWith('UC')) ? rawId : (existingCh?.id || id);
        const incomingDesc = typeof ch.description === 'string' ? ch.description.trim().slice(0, 500) : '';
        channels[targetKey] = {
          id: resolvedId,
          name: ch.name || existingCh?.name || targetKey,
          handle: rawHandle || existingCh?.handle || '',
          avatarUrl: sanitizeAvatarUrl(ch.avatarUrl) || sanitizeAvatarUrl(existingCh?.avatarUrl) || '',
          description: incomingDesc || existingCh?.description || '',
          isSubscribed: ch.isSubscribed !== undefined ? Boolean(ch.isSubscribed) : (existingCh?.isSubscribed !== false)
        };
        changedCount++;

        keyByToken.set(String(targetKey).toLowerCase(), targetKey);
        if (normH) keyByToken.set(normH, targetKey);

        // Smart Auto-Categorization based on precompiled rules & normalized Set membership
        if (preparedKeywordFolders.length > 0) {
          const savedCh = channels[targetKey];
          const evalName = savedCh.name || targetKey;
          const evalHandle = savedCh.handle || '';
          const evalDesc = savedCh.description || '';
          const targetLower = String(targetKey).toLowerCase();
          const evalHandleNorm = normalizeHandle(evalHandle);
          const matchTarget = _prepareChannelMatchTarget(evalName, evalHandle, evalDesc);
          for (let i = 0; i < preparedKeywordFolders.length; i++) {
            const entry = preparedKeywordFolders[i];
            if (
              entry.channelSet.has(targetKey) ||
              entry.channelSet.has(targetLower) ||
              (evalHandleNorm && (entry.channelSet.has(evalHandleNorm) || entry.channelSet.has('@' + evalHandleNorm)))
            ) continue;
            if (_matchesCompiledRules(matchTarget, entry.compiled)) {
              entry.folder.channels.push(targetKey);
              entry.channelSet.add(targetKey);
              entry.channelSet.add(targetLower);
              if (evalHandleNorm) {
                entry.channelSet.add(evalHandleNorm);
                entry.channelSet.add('@' + evalHandleNorm);
              }
              foldersChanged = true;
            }
          }
        }
      }

      if (changedCount > 0 || foldersChanged) {
        const savePayload = { [STORAGE_KEYS.CHANNELS]: channels };
        if (foldersChanged) {
          savePayload[STORAGE_KEYS.FOLDERS] = folders;
        }
        await setRaw(savePayload);
        notifyChange(false);
      }
      return { total: Object.keys(channels).length, newCount };
    });
  }

  async function setChannelSubscribed(channelId, isSubscribed = true) {
    return withStorageLock(async () => {
      const channels = await _getChannelsUnlocked();
      let ch = (channelId && Object.prototype.hasOwnProperty.call(channels, channelId))
        ? channels[channelId]
        : null;
      if (!ch && channelId) {
        const targetLower = String(channelId).trim().toLowerCase();
        const normH = normalizeHandle(channelId);
        const channelIndex = _buildChannelLookupIndex(channels);
        ch = channelIndex.get(targetLower) ||
             (normH ? (channelIndex.get(normH) || channelIndex.get('@' + normH)) : null) ||
             null;
      }
      if (ch) {
        ch.isSubscribed = Boolean(isSubscribed);
        await _setChannelsUnlocked(channels);
        return true;
      }
      return false;
    });
  }

  async function batchUpdateChannels(updates) {
    if (!Array.isArray(updates) || updates.length === 0) return;
    return withStorageLock(async () => {
      const channels = await _getChannelsUnlocked();
      let updatedCount = 0;
      for (const u of updates) {
        if (!u || typeof u !== 'object') continue;
        const id = u.id || u.handle;
        if (!id || isForbiddenKey(id)) continue;
        if (checkSystemActionTitle(u.name) || checkSystemActionTitle(u.handle) || checkSystemActionTitle(id)) {
          continue;
        }
        const prev = channels[id] || {};
        const nextDesc = u.description !== undefined
          ? String(u.description || '').trim().slice(0, 500)
          : (prev.description || '');
        channels[id] = {
          id: String(u.id || prev.id || id).trim(),
          name: String(u.name || prev.name || id).trim(),
          handle: String(u.handle !== undefined ? u.handle : (prev.handle || '')).trim(),
          avatarUrl: u.avatarUrl !== undefined ? sanitizeAvatarUrl(u.avatarUrl) : sanitizeAvatarUrl(prev.avatarUrl),
          description: nextDesc,
          isSubscribed: u.isSubscribed !== undefined ? Boolean(u.isSubscribed) : (prev.isSubscribed !== false)
        };
        updatedCount++;
      }
      if (updatedCount > 0) {
        await _setChannelsUnlocked(channels);
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Backup Export, Import & Clean Duplicates
  // ---------------------------------------------------------------------------
  async function exportData() {
    const raw = await getRaw([
      STORAGE_KEYS.FOLDERS,
      STORAGE_KEYS.CHANNELS,
      STORAGE_KEYS.SETTINGS,
      STORAGE_KEYS.INITIALIZED
    ]);
    const folders = await _getFoldersUnlocked(raw);
    const channels = await _getChannelsUnlocked(raw);
    const settings = _mergeSettingsFromRaw(raw[STORAGE_KEYS.SETTINGS]);
    return JSON.stringify({
      version: 2,
      exportedAt: new Date().toISOString(),
      folders,
      channels,
      settings
    }, null, 2);
  }

  async function importData(jsonString, options = {}) {
    return withStorageLock(async () => {
      const parsed = typeof jsonString === 'string' ? JSON.parse(jsonString) : jsonString;
      if (!parsed || typeof parsed !== 'object' || (!Array.isArray(parsed.folders) && !parsed.channels && !Array.isArray(parsed))) {
        throw new Error('無效的備份格式');
      }

      const mergeWithExisting = Boolean(options.mergeWithExisting);
      const singleFolderMode = options.singleFolderMode !== false; // default true
      const prioritizeCategorized = options.prioritizeCategorized !== false; // default true

      let incomingFolders = [];
      let incomingChannels = [];
      let incomingUncategorized = [];

      if (Array.isArray(parsed)) {
        incomingChannels = parsed;
      } else {
        incomingFolders = Array.isArray(parsed.folders) ? parsed.folders : [];
        incomingChannels = parsed.channels || [];
        incomingUncategorized = Array.isArray(parsed.uncategorizedChannels) ? parsed.uncategorizedChannels : [];
      }

      const existingRaw = await getRaw([
        STORAGE_KEYS.FOLDERS,
        STORAGE_KEYS.CHANNELS,
        STORAGE_KEYS.SETTINGS,
        STORAGE_KEYS.INITIALIZED
      ]);
      const existingFolders = await _getFoldersUnlocked(existingRaw);
      const existingChannels = await _getChannelsUnlocked(existingRaw);
      const currentSettings = _mergeSettingsFromRaw(existingRaw[STORAGE_KEYS.SETTINGS]);

      let nextUndoHistory = null;
      if (!mergeWithExisting) {
        nextUndoHistory = await _buildNextUndoHistoryUnlocked('覆蓋匯入備份前', existingFolders, existingChannels, currentSettings);
      }

      let foldersToProcess = incomingFolders;
      let channelsToProcess = incomingChannels;

      if (mergeWithExisting) {
        // Pre-index existing folders by normalized name for O(1) merge lookup (avoids O(F_in * F_ex) regex scans)
        const mergedFoldersMap = new Map();
        const mergedFoldersByName = new Map();
        existingFolders.forEach(f => {
          const cloned = { ...f, channels: Array.isArray(f.channels) ? [...f.channels] : [] };
          mergedFoldersMap.set(f.id, cloned);
          const normName = normalizeFolderIconAndName(f.name || '', f.icon).name.toLowerCase();
          if (normName && !mergedFoldersByName.has(normName)) {
            mergedFoldersByName.set(normName, cloned);
          }
        });

        incomingFolders.forEach((f, idx) => {
          if (!f || typeof f !== 'object') return;
          const rawFId = String(f.id || '').trim();
          const safeFId = (!rawFId || isForbiddenKey(rawFId))
            ? `folder_${Date.now()}_${idx}`
            : rawFId;
          const fChList = Array.isArray(f.channels) ? f.channels : [];
          const incKw = Array.isArray(f.autoKeywords)
            ? f.autoKeywords.map(k => String(k).trim()).filter(Boolean)
            : (typeof f.autoKeywords === 'string' ? f.autoKeywords.split(/[,，\n]/).map(k => k.trim()).filter(Boolean) : []);
          if (mergedFoldersMap.has(safeFId)) {
            const ex = mergedFoldersMap.get(safeFId);
            ex.channels = [...ex.channels, ...fChList];
            if (incKw.length > 0) {
              const exKw = Array.isArray(ex.autoKeywords) ? ex.autoKeywords : [];
              ex.autoKeywords = Array.from(new Set([...exKw, ...incKw])).slice(0, 100);
            }
          } else {
            const incNormName = normalizeFolderIconAndName(f.name || '', f.icon).name.toLowerCase();
            const matchByName = incNormName ? mergedFoldersByName.get(incNormName) : null;
            if (matchByName) {
              matchByName.channels = [...matchByName.channels, ...fChList];
              if (incKw.length > 0) {
                const exKw = Array.isArray(matchByName.autoKeywords) ? matchByName.autoKeywords : [];
                matchByName.autoKeywords = Array.from(new Set([...exKw, ...incKw])).slice(0, 100);
              }
            } else {
              const created = { ...f, id: safeFId, autoKeywords: incKw.slice(0, 100), channels: [...fChList] };
              mergedFoldersMap.set(safeFId, created);
              if (incNormName && !mergedFoldersByName.has(incNormName)) {
                mergedFoldersByName.set(incNormName, created);
              }
            }
          }
        });

        foldersToProcess = Array.from(mergedFoldersMap.values());
        channelsToProcess = [existingChannels, incomingChannels];
      }

      const dedupResult = deduplicateData({
        folders: foldersToProcess,
        channels: channelsToProcess,
        uncategorizedChannels: incomingUncategorized,
        options: { singleFolderMode, prioritizeCategorized }
      });

      const safeIncomingSettings = sanitizeSettings(parsed.settings);
      if ('onlyShowLive' in safeIncomingSettings && !('onlyLive' in safeIncomingSettings)) {
        safeIncomingSettings.onlyLive = safeIncomingSettings.onlyShowLive;
      } else if ('onlyLive' in safeIncomingSettings && !('onlyShowLive' in safeIncomingSettings)) {
        safeIncomingSettings.onlyShowLive = safeIncomingSettings.onlyLive;
      }
      const settings = Object.assign({}, currentSettings, safeIncomingSettings);

      const importPayload = {
        [STORAGE_KEYS.FOLDERS]: dedupResult.cleanFolders,
        [STORAGE_KEYS.CHANNELS]: dedupResult.cleanChannelsMap,
        [STORAGE_KEYS.SETTINGS]: settings,
        [STORAGE_KEYS.INITIALIZED]: true
      };
      if (nextUndoHistory) {
        importPayload[STORAGE_KEYS.UNDO_HISTORY] = nextUndoHistory;
      }
      await setRaw(importPayload);

      notifyChange(false);

      return {
        folderCount: dedupResult.cleanFolders.length,
        channelCount: Object.keys(dedupResult.cleanChannelsMap).length,
        channelsList: Object.values(dedupResult.cleanChannelsMap),
        cleanFolders: dedupResult.cleanFolders,
        removedDuplicates: dedupResult.removedCount,
        stats: dedupResult.stats
      };
    });
  }

  // Standalone duplicate cleaner for current storage
  async function cleanDuplicates(singleFolderMode = true) {
    return withStorageLock(async () => {
      const raw = await getRaw([STORAGE_KEYS.FOLDERS, STORAGE_KEYS.CHANNELS, STORAGE_KEYS.INITIALIZED]);
      const folders = await _getFoldersUnlocked(raw);
      const channels = await _getChannelsUnlocked(raw);

      const dedupResult = deduplicateData({
        folders,
        channels,
        options: { singleFolderMode, prioritizeCategorized: true }
      });

      const foldersChanged = JSON.stringify(folders) !== JSON.stringify(dedupResult.cleanFolders);
      const channelsChanged = JSON.stringify(channels) !== JSON.stringify(dedupResult.cleanChannelsMap);
      if (dedupResult.removedCount > 0 || foldersChanged || channelsChanged) {
        const nextUndoHistory = await _buildNextUndoHistoryUnlocked(`清理 ${dedupResult.removedCount} 筆重複資料`, folders, channels);
        const payload = {
          [STORAGE_KEYS.FOLDERS]: dedupResult.cleanFolders,
          [STORAGE_KEYS.CHANNELS]: dedupResult.cleanChannelsMap
        };
        if (nextUndoHistory) {
          payload[STORAGE_KEYS.UNDO_HISTORY] = nextUndoHistory;
        }
        await setRaw(payload);
        notifyChange(false);
      }

      return {
        folderCount: dedupResult.cleanFolders.length,
        channelCount: Object.keys(dedupResult.cleanChannelsMap).length,
        removedCount: dedupResult.removedCount,
        stats: dedupResult.stats
      };
    });
  }

  // ---------------------------------------------------------------------------
  // Phase 4.3: Zero-Server Cross-Device Sync Skeleton (chrome.storage.sync)
  // ---------------------------------------------------------------------------
  async function exportSyncSkeleton(prefetchedFolders = null) {
    const folders = Array.isArray(prefetchedFolders) ? prefetchedFolders : await _getFoldersUnlocked();
    return {
      version: 1,
      timestamp: Date.now(),
      folders: folders.map(f => ({
        id: f.id,
        name: f.name,
        icon: f.icon,
        color: f.color,
        description: f.description || '',
        autoKeywords: Array.isArray(f.autoKeywords) ? f.autoKeywords : [],
        channels: Array.isArray(f.channels) ? [...f.channels] : [],
        updatedAt: Number.isFinite(f.updatedAt) ? f.updatedAt : 0
      }))
    };
  }

  const SYNC_META_KEY = 'yt_sync_meta';
  const CHUNK_PREFIX = 'yt_sync_c_';
  const MAX_CHUNK_UTF8_BYTES = 7000;
  const MAX_SYNC_TOTAL_BYTES = 95000;
  const MAX_SYNC_CHUNKS = 32;
  const LEGACY_SYNC_KEY = 'yt_folders_sync_skeleton';
  const SHARED_UTF8_ENCODER = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

  function _measureSerializedUtf8Bytes(str) {
    const serialized = JSON.stringify(str);
    if (SHARED_UTF8_ENCODER) {
      return SHARED_UTF8_ENCODER.encode(serialized).length;
    }
    if (typeof Buffer !== 'undefined') {
      return Buffer.byteLength(serialized, 'utf8');
    }
    return unescape(encodeURIComponent(serialized)).length;
  }

  /**
   * Zero-allocation O(N) UTF-8 + JSON-escape byte-accurate chunker.
   * Computes exact serialized UTF-8 byte cost per Unicode code point via arithmetic
   * (handling lone surrogates as 6-byte \uXXXX escapes) and slices `str`
   * directly on code point boundaries so Emoji surrogate pairs are never split.
   */
  function _splitUtf8SafeChunks(str, maxBytes) {
    const chunks = [];
    const len = str.length;
    if (len === 0) return [''];

    let chunkStart = 0;
    let currentBytes = 0;

    for (let i = 0; i < len; ) {
      const cp = str.codePointAt(i);
      const step = cp > 0xFFFF ? 2 : 1;
      let chBytes;

      if (cp <= 0x7F) {
        if (cp === 0x22 || cp === 0x5C) {
          chBytes = 2; // \" or \\
        } else if (cp < 0x20) {
          chBytes = (cp === 0x08 || cp === 0x09 || cp === 0x0A || cp === 0x0C || cp === 0x0D) ? 2 : 6;
        } else {
          chBytes = 1;
        }
      } else if (cp >= 0xD800 && cp <= 0xDFFF) {
        chBytes = 6; // Lone surrogate serialized as \uXXXX
      } else if (cp <= 0x7FF) {
        chBytes = 2;
      } else if (cp <= 0xFFFF) {
        chBytes = 3; // CJK BMP characters
      } else {
        chBytes = 4; // Surrogate pair (Emoji)
      }

      if (currentBytes + chBytes > maxBytes && i > chunkStart) {
        chunks.push(str.slice(chunkStart, i));
        chunkStart = i;
        currentBytes = chBytes;
      } else {
        currentBytes += chBytes;
      }
      i += step;
    }

    if (chunkStart < len || chunks.length === 0) {
      chunks.push(str.slice(chunkStart));
    }
    return chunks;
  }

  async function _writeSyncSkeleton(skeleton) {
    const json = JSON.stringify(skeleton);
    const totalSerializedBytes = _measureSerializedUtf8Bytes(json);
    if (totalSerializedBytes > MAX_SYNC_TOTAL_BYTES) {
      throw new Error(`SYNC_QUOTA_EXCEEDED: ${totalSerializedBytes} bytes exceeds ${MAX_SYNC_TOTAL_BYTES}`);
    }

    let prevChunks = 0;
    try {
      const prevMeta = await new Promise((resolve, reject) => {
        chrome.storage.sync.get([SYNC_META_KEY], (res) => {
          if (chrome.runtime?.lastError) reject(chrome.runtime.lastError);
          else resolve(res || {});
        });
      });
      if (Number.isInteger(prevMeta?.[SYNC_META_KEY]?.chunks)) {
        prevChunks = prevMeta[SYNC_META_KEY].chunks;
      }
    } catch (err) {
      console.warn('[YTFolderStorage] Failed to read previous sync metadata:', err);
    }

    const chunks = _splitUtf8SafeChunks(json, MAX_CHUNK_UTF8_BYTES);
    const chunkCount = chunks.length;
    if (chunkCount > MAX_SYNC_CHUNKS) {
      throw new Error(`SYNC_CHUNK_LIMIT_EXCEEDED: ${chunkCount} chunks exceeds ${MAX_SYNC_CHUNKS}`);
    }

    const items = {
      [SYNC_META_KEY]: {
        version: 2,
        timestamp: skeleton.timestamp || Date.now(),
        chunks: chunkCount,
        folderCount: skeleton.folders ? skeleton.folders.length : 0,
        channelCount: skeleton.folders ? skeleton.folders.reduce((acc, f) => acc + (f.channels?.length || 0), 0) : 0
      }
    };
    for (let i = 0; i < chunkCount; i++) {
      items[`${CHUNK_PREFIX}${i}`] = chunks[i];
    }

    // 1. Write new chunks and metadata atomically BEFORE removing any obsolete keys
    await new Promise((resolve, reject) => {
      chrome.storage.sync.set(items, () => {
        if (chrome.runtime?.lastError) reject(chrome.runtime.lastError);
        else resolve();
      });
    });

    // 2. Only after set() succeeds, clean up obsolete trailing chunks & deprecated legacy key
    const obsoleteKeys = [LEGACY_SYNC_KEY];
    if (prevChunks > chunkCount) {
      for (let i = chunkCount; i < Math.min(prevChunks, MAX_SYNC_CHUNKS); i++) {
        obsoleteKeys.push(`${CHUNK_PREFIX}${i}`);
      }
    }
    if (obsoleteKeys.length > 0 && typeof chrome.storage.sync.remove === 'function') {
      try {
        await new Promise((resolve, reject) => {
          chrome.storage.sync.remove(obsoleteKeys, () => {
            if (chrome.runtime?.lastError) reject(chrome.runtime.lastError);
            else resolve();
          });
        });
      } catch (err) {
        console.warn('[YTFolderStorage] Non-fatal error cleaning obsolete sync keys:', err);
      }
    }
  }

  async function _readSyncSkeleton() {
    const meta = await new Promise((resolve, reject) => {
      chrome.storage.sync.get([SYNC_META_KEY, LEGACY_SYNC_KEY], (res) => {
        if (chrome.runtime?.lastError) reject(chrome.runtime.lastError);
        else resolve(res || {});
      });
    });
    const rawNumChunks = meta?.[SYNC_META_KEY]?.chunks;
    if (Number.isInteger(rawNumChunks) && rawNumChunks >= 1 && rawNumChunks <= MAX_SYNC_CHUNKS) {
      const keys = Array.from({ length: rawNumChunks }, (_, i) => `${CHUNK_PREFIX}${i}`);
      const chunksData = await new Promise((resolve, reject) => {
        chrome.storage.sync.get(keys, (res) => {
          if (chrome.runtime?.lastError) reject(chrome.runtime.lastError);
          else resolve(res || {});
        });
      });
      let fullJson = '';
      for (let i = 0; i < rawNumChunks; i++) {
        const piece = chunksData[`${CHUNK_PREFIX}${i}`];
        if (typeof piece !== 'string') {
          throw new Error(`SYNC_CHUNK_MISSING: Missing chunk ${i} of ${rawNumChunks}`);
        }
        fullJson += piece;
      }
      const parsed = JSON.parse(fullJson);
      if (parsed && Array.isArray(parsed.folders)) return parsed;
      throw new Error('SYNC_PAYLOAD_INVALID: Sharded sync payload missing folders array');
    }
    if (meta && meta[LEGACY_SYNC_KEY] && Array.isArray(meta[LEGACY_SYNC_KEY].folders)) {
      return meta[LEGACY_SYNC_KEY];
    }
    return null;
  }

  function sanitizeRemoteFolder(rf, fallbackIdx = 0) {
    if (!rf || typeof rf !== 'object' || Array.isArray(rf)) return null;
    const rawId = typeof rf.id === 'string' ? rf.id.trim() : String(rf.id || '').trim();
    if (!rawId || rawId === '__proto__' || rawId === 'constructor' || rawId === 'prototype') {
      return null;
    }
    const normalized = normalizeFolderIconAndName(rf.name || `Folder ${fallbackIdx + 1}`, rf.icon);
    const safeAutoKeywords = Array.isArray(rf.autoKeywords)
      ? Array.from(new Set(rf.autoKeywords.map(k => String(k || '').trim()).filter(Boolean))).slice(0, 100)
      : (typeof rf.autoKeywords === 'string'
          ? Array.from(new Set(rf.autoKeywords.split(/[,，\n]/).map(k => k.trim()).filter(Boolean))).slice(0, 100)
          : []);
    const safeChannels = Array.isArray(rf.channels)
      ? Array.from(new Set(
          rf.channels
            .filter(c => typeof c === 'string')
            .map(c => c.trim())
            .filter(c => c.length > 0 && c !== '__proto__' && c !== 'constructor' && c !== 'prototype' && !checkSystemActionTitle(c))
        ))
      : [];
    return {
      id: rawId.slice(0, 128),
      name: normalized.name,
      icon: normalized.icon,
      color: sanitizeFolderColor(rf.color),
      description: String(rf.description || '').trim().slice(0, 500),
      autoKeywords: safeAutoKeywords,
      channels: safeChannels,
      updatedAt: Number.isFinite(rf.updatedAt) ? rf.updatedAt : 0
    };
  }

  function _mergeRemoteFolderIntoLocal(ex, cleanRf) {
    const existingSafeChannels = Array.isArray(ex.channels)
      ? ex.channels.filter(c => typeof c === 'string' && c.trim() && !isForbiddenKey(c) && !checkSystemActionTitle(c))
      : [];
    const seenTokens = new Set();
    const mergedChannels = [];
    for (const chRef of [...existingSafeChannels, ...cleanRf.channels]) {
      const s = String(chRef).trim();
      const lower = s.toLowerCase();
      if (seenTokens.has(lower)) continue;
      seenTokens.add(lower);
      mergedChannels.push(s);
    }
    ex.channels = mergedChannels;

    const remoteTs = Number.isFinite(cleanRf.updatedAt) ? cleanRf.updatedAt : 0;
    const localTs = Number.isFinite(ex.updatedAt) ? ex.updatedAt : 0;
    if (remoteTs > localTs) {
      ex.name = cleanRf.name;
      ex.icon = cleanRf.icon;
      ex.color = cleanRf.color;
      ex.description = cleanRf.description;
      ex.updatedAt = remoteTs;
    }

    if (cleanRf.autoKeywords.length > 0) {
      const existingKw = Array.isArray(ex.autoKeywords)
        ? ex.autoKeywords.map(k => String(k || '').trim()).filter(Boolean)
        : [];
      ex.autoKeywords = Array.from(new Set([...existingKw, ...cleanRf.autoKeywords])).slice(0, 100);
    }
  }

  async function syncWithCloud(directionOrData = 'auto') {
    if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.sync) {
      return { success: false, reason: 'STORAGE_SYNC_UNAVAILABLE' };
    }
    return withStorageLock(async () => {
      const direction = typeof directionOrData === 'string' ? directionOrData : 'upload';
      const customData = (typeof directionOrData === 'object' && directionOrData) ? directionOrData : null;

      if (customData) {
        try {
          await _writeSyncSkeleton(customData);
          const channelCount = (customData.folders || []).reduce((acc, f) => acc + (f.channels?.length || 0), 0);
          return { success: true, direction: 'upload', count: customData.folders?.length || 0, channelIdCount: channelCount };
        } catch (err) {
          return { success: false, error: err.message };
        }
      }

      if (direction === 'upload') {
        const skeleton = await exportSyncSkeleton();
        try {
          await _writeSyncSkeleton(skeleton);
          const channelCount = skeleton.folders.reduce((acc, f) => acc + (f.channels?.length || 0), 0);
          return { success: true, direction: 'upload', count: skeleton.folders.length, channelIdCount: channelCount };
        } catch (err) {
          return { success: false, error: err.message };
        }
      }

      if (direction === 'download') {
        try {
          const remote = await _readSyncSkeleton();
          if (!remote || !Array.isArray(remote.folders)) {
            return { success: false, reason: 'NO_REMOTE_DATA' };
          }
          const localFolders = await _getFoldersUnlocked();
          const folderMap = new Map(localFolders.map(f => [f.id, f]));
          for (let i = 0; i < remote.folders.length; i++) {
            const cleanRf = sanitizeRemoteFolder(remote.folders[i], localFolders.length + i);
            if (!cleanRf) continue;
            if (folderMap.has(cleanRf.id)) {
              _mergeRemoteFolderIntoLocal(folderMap.get(cleanRf.id), cleanRf);
            } else {
              localFolders.push(cleanRf);
              folderMap.set(cleanRf.id, cleanRf);
            }
          }
          await _setFoldersUnlocked(localFolders);
          const channelCount = localFolders.reduce((acc, f) => acc + (f.channels?.length || 0), 0);
          return { success: true, direction: 'download', count: localFolders.length, channelIdCount: channelCount };
        } catch (err) {
          return { success: false, error: err.message };
        }
      }

      // 'auto' mode: Bi-directional synchronization
      try {
        const remote = await _readSyncSkeleton();
        const localFolders = await _getFoldersUnlocked();

        if (!remote || !Array.isArray(remote.folders) || remote.folders.length === 0) {
          // No remote data -> perform initial upload (reuse in-memory localFolders)
          const skeleton = await exportSyncSkeleton(localFolders);
          await _writeSyncSkeleton(skeleton);
          const channelCount = skeleton.folders.reduce((acc, f) => acc + (f.channels?.length || 0), 0);
          return { success: true, direction: 'upload', count: skeleton.folders.length, channelIdCount: channelCount };
        }

        // Merge remote with local (two-way union with timestamped metadata propagation)
        const folderMap = new Map(localFolders.map(f => [f.id, f]));
        for (let i = 0; i < remote.folders.length; i++) {
          const cleanRf = sanitizeRemoteFolder(remote.folders[i], localFolders.length + i);
          if (!cleanRf) continue;
          if (folderMap.has(cleanRf.id)) {
            _mergeRemoteFolderIntoLocal(folderMap.get(cleanRf.id), cleanRf);
          } else {
            localFolders.push(cleanRf);
            folderMap.set(cleanRf.id, cleanRf);
          }
        }

        // Save locally and write updated union back to cloud (reuse in-memory localFolders)
        await _setFoldersUnlocked(localFolders);
        const mergedSkeleton = await exportSyncSkeleton(localFolders);
        await _writeSyncSkeleton(mergedSkeleton);
        const channelCount = localFolders.reduce((acc, f) => acc + (f.channels?.length || 0), 0);
        return { success: true, direction: 'merge', count: localFolders.length, channelIdCount: channelCount };
      } catch (err) {
        return { success: false, error: err.message };
      }
    });
  }

  async function _setStorageUnlocked(items) {
    await setRaw(items);
    notifyChange();
  }

  async function setStorage(items) {
    return withStorageLock(() => _setStorageUnlocked(items));
  }

  function canonicalizeChannelId(rawId, subscribedChannels = {}, prebuiltIndex = null) {
    if (!rawId) return '';
    const strId = String(rawId).trim();
    if (!strId) return '';
    if (subscribedChannels && typeof subscribedChannels === 'object' && !Array.isArray(subscribedChannels)) {
      const direct = Object.prototype.hasOwnProperty.call(subscribedChannels, strId) ? subscribedChannels[strId] : null;
      if (direct && direct.id) {
        return String(direct.id).trim();
      }
    }
    if (prebuiltIndex instanceof Map) {
      const lowerId = strId.toLowerCase();
      const normH = normalizeHandle(strId);
      const hit = prebuiltIndex.get(lowerId) || (normH ? (prebuiltIndex.get(normH) || prebuiltIndex.get('@' + normH)) : null);
      if (hit) {
        return String(hit.id || strId).trim();
      }
      return strId;
    }
    if (subscribedChannels && typeof subscribedChannels === 'object') {
      const lowerId = strId.toLowerCase();
      const normH = normalizeHandle(strId);
      const list = Array.isArray(subscribedChannels) ? subscribedChannels : Object.values(subscribedChannels);
      for (const ch of list) {
        if (!ch) continue;
        if (ch.id && String(ch.id).trim().toLowerCase() === lowerId) {
          return String(ch.id).trim();
        }
        if (normH && ch.handle && normalizeHandle(ch.handle) === normH) {
          return String(ch.id || strId).trim();
        }
      }
    }
    return strId;
  }

  async function getAllData() {
    let raw = await getRaw([
      STORAGE_KEYS.FOLDERS,
      STORAGE_KEYS.CHANNELS,
      STORAGE_KEYS.SETTINGS,
      STORAGE_KEYS.INITIALIZED
    ]);
    const missingFolders = !Array.isArray(raw[STORAGE_KEYS.FOLDERS]);
    const missingChannels = !raw[STORAGE_KEYS.CHANNELS] || typeof raw[STORAGE_KEYS.CHANNELS] !== 'object';
    if (!raw[STORAGE_KEYS.INITIALIZED] && (missingFolders || missingChannels)) {
      await _initUnlocked(false);
      raw = await getRaw([
        STORAGE_KEYS.FOLDERS,
        STORAGE_KEYS.CHANNELS,
        STORAGE_KEYS.SETTINGS,
        STORAGE_KEYS.INITIALIZED
      ]);
    }
    const folders = await _getFoldersUnlocked(raw);
    const subscribedChannels = await _getChannelsUnlocked(raw);
    const settings = _mergeSettingsFromRaw(raw[STORAGE_KEYS.SETTINGS]);
    const uncategorizedChannels = computeUncategorizedChannels(folders, subscribedChannels);
    return {
      folders,
      channels: subscribedChannels,
      subscribedChannels,
      uncategorizedChannels,
      settings
    };
  }

  async function runAutoCategorization(options = {}) {
    const includeCategorized = !!(options && options.includeCategorized);
    const dryRun = !!(options && options.dryRun);
    const singleFolderMode = !!(options && options.singleFolderMode);
    const filterFolderIds = (options && Array.isArray(options.folderIds) && options.folderIds.length > 0)
      ? new Set(options.folderIds)
      : null;
    const customKeywordsByFolder = (options && options.customKeywordsByFolder && typeof options.customKeywordsByFolder === 'object')
      ? options.customKeywordsByFolder
      : null;

    const execute = async () => {
      const raw = await getRaw([
        STORAGE_KEYS.FOLDERS,
        STORAGE_KEYS.CHANNELS,
        STORAGE_KEYS.INITIALIZED
      ]);
      const folders = await _getFoldersUnlocked(raw);
      const subscribedChannels = await _getChannelsUnlocked(raw);
      const channelIndex = _buildChannelLookupIndex(subscribedChannels);

      let candidateChannels = [];
      if (!includeCategorized) {
        const categorizedSet = new Set();
        for (const f of folders) {
          if (!f || !Array.isArray(f.channels)) continue;
          for (const cid of f.channels) {
            if (!cid) continue;
            const rawStr = String(cid).trim();
            if (rawStr) {
              categorizedSet.add(rawStr);
              categorizedSet.add(rawStr.toLowerCase());
              const nh = normalizeHandle(rawStr);
              if (nh && rawStr.startsWith('@')) {
                categorizedSet.add(nh);
                categorizedSet.add('@' + nh);
              }
            }
            const canonId = canonicalizeChannelId(cid, subscribedChannels, channelIndex);
            if (canonId) {
              categorizedSet.add(canonId);
              categorizedSet.add(canonId.toLowerCase());
            }
          }
        }
        candidateChannels = Object.values(subscribedChannels).filter(ch => {
          if (!ch || !ch.id || ch.isSubscribed === false) return false;
          const rawId = String(ch.id).trim();
          const canonId = canonicalizeChannelId(rawId, subscribedChannels, channelIndex);
          const chNormH = ch.handle ? normalizeHandle(ch.handle) : '';
          if (chNormH && (categorizedSet.has(chNormH) || categorizedSet.has('@' + chNormH))) return false;
          return !categorizedSet.has(rawId) &&
                 !categorizedSet.has(rawId.toLowerCase()) &&
                 !categorizedSet.has(canonId) &&
                 !categorizedSet.has(canonId.toLowerCase());
        });
      } else {
        candidateChannels = Object.values(subscribedChannels).filter(ch => ch && ch.id && ch.isSubscribed !== false);
      }

      const keywordFolderEntries = [];
      for (const f of folders) {
        if (!f || !f.id) continue;
        if (filterFolderIds && !filterFolderIds.has(f.id)) continue;
        const kwSource = (customKeywordsByFolder && Object.prototype.hasOwnProperty.call(customKeywordsByFolder, f.id))
          ? customKeywordsByFolder[f.id]
          : f.autoKeywords;
        if (!kwSource || (Array.isArray(kwSource) && kwSource.length === 0)) continue;
        const compiled = _compileKeywordRules(kwSource);
        if (compiled.plainKeywords.length === 0 && compiled.regexRules.length === 0) continue;
        if (!Array.isArray(f.channels)) {
          f.channels = [];
        }
        const canonSet = new Set();
        for (const existingId of f.channels) {
          if (!existingId) continue;
          const s = String(existingId).trim();
          canonSet.add(s);
          canonSet.add(s.toLowerCase());
          const nh = normalizeHandle(s);
          if (nh && s.startsWith('@')) {
            canonSet.add(nh);
            canonSet.add('@' + nh);
          }
          const canon = canonicalizeChannelId(existingId, subscribedChannels, channelIndex);
          if (canon) {
            canonSet.add(canon);
            canonSet.add(canon.toLowerCase());
          }
        }
        keywordFolderEntries.push({ folder: f, compiled, canonSet });
      }

      let matchedChannelsCount = 0;
      let totalAssignments = 0;
      const affectedFolderIdSet = new Set();
      const preview = dryRun ? [] : null;
      const prevFoldersSnapshot = (!dryRun && keywordFolderEntries.length > 0)
        ? folders.map(f => ({ ...f, channels: Array.isArray(f.channels) ? [...f.channels] : [] }))
        : null;

      if (keywordFolderEntries.length > 0) {
        for (const ch of candidateChannels) {
          if (
            !ch || !ch.id ||
            checkSystemActionTitle(ch.name) ||
            checkSystemActionTitle(ch.handle) ||
            checkSystemActionTitle(ch.id)
          ) {
            continue;
          }
          const targetId = canonicalizeChannelId(ch.id, subscribedChannels, channelIndex);
          if (!targetId) continue;
          const targetLower = targetId.toLowerCase();
          const chIdLower = String(ch.id).trim().toLowerCase();
          const chNormH = ch.handle ? normalizeHandle(ch.handle) : '';

          const matchTarget = _prepareChannelMatchTarget(ch.name || ch.title || '', ch.handle || '', ch.description || '');
          let channelMatchedAny = false;
          for (let i = 0; i < keywordFolderEntries.length; i++) {
            const { folder, compiled, canonSet } = keywordFolderEntries[i];
            if (
              canonSet.has(targetId) ||
              canonSet.has(targetLower) ||
              canonSet.has(ch.id) ||
              canonSet.has(chIdLower) ||
              (chNormH && (canonSet.has(chNormH) || canonSet.has('@' + chNormH)))
            ) continue;
            const matchedRule = _matchCompiledRuleDetail(matchTarget, compiled);
            if (!matchedRule) continue;
            if (!dryRun) {
              folder.channels.push(targetId);
              canonSet.add(targetId);
              canonSet.add(targetLower);
              canonSet.add(ch.id);
              canonSet.add(chIdLower);
              if (chNormH) {
                canonSet.add(chNormH);
                canonSet.add('@' + chNormH);
              }
            } else {
              preview.push({
                channelId: targetId,
                channelName: ch.name || ch.handle || targetId,
                folderId: folder.id,
                folderName: folder.name,
                matchedRule
              });
            }
            totalAssignments++;
            affectedFolderIdSet.add(folder.id);
            channelMatchedAny = true;
            if (singleFolderMode) break;
          }
          if (channelMatchedAny) {
            matchedChannelsCount++;
          }
        }
      }

      if (!dryRun && totalAssignments > 0) {
        const payload = { [STORAGE_KEYS.FOLDERS]: folders };
        if (prevFoldersSnapshot) {
          const nextUndoHistory = await _buildNextUndoHistoryUnlocked(`智慧自動歸類 ${matchedChannelsCount} 個頻道`, prevFoldersSnapshot, subscribedChannels);
          if (nextUndoHistory) {
            payload[STORAGE_KEYS.UNDO_HISTORY] = nextUndoHistory;
          }
        }
        await _setStorageUnlocked(payload);
      }

      const result = {
        success: true,
        dryRun,
        matchedChannelsCount,
        totalAssignments,
        affectedFolderIds: Array.from(affectedFolderIdSet)
      };
      if (dryRun) {
        result.preview = preview;
      }
      return result;
    };

    return dryRun ? execute() : withStorageLock(execute);
  }

  function notifyChange(settingsOnly = false) {
    if (typeof window !== 'undefined' && window.dispatchEvent) {
      window.dispatchEvent(new CustomEvent('yt-folders-storage-updated', {
        detail: { settingsOnly: Boolean(settingsOnly) }
      }));
    }
    if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
      try {
        const p = chrome.runtime.sendMessage({ action: 'STORAGE_UPDATED' });
        if (p && typeof p.catch === 'function') {
          p.catch(() => {});
        }
      } catch (e) {}
    }
  }

  return {
    init,
    getFolders,
    setFolders,
    getChannels,
    setChannels,
    getSettings,
    updateSettings,
    setStorage,
    getAllData,
    addFolder,
    updateFolder,
    deleteFolder,
    reorderFolders,
    addChannelToFolder,
    removeChannelFromFolder,
    batchMoveChannels,
    batchRemoveChannelsFromFolder,
    removeChannelFromAllFolders,
    batchRemoveUnsubscribedChannels,
    seedDefaultFolderKeywordsIfEmpty,
    enrichChannelsMetadata,
    toggleChannelInFolder,
    getFoldersByChannel,
    getUncategorizedChannels,
    computeUncategorizedChannels,
    batchAddChannels,
    setChannelSubscribed,
    batchUpdateChannels,
    deduplicateData,
    cleanDuplicates,
    exportData,
    importData,
    exportSyncSkeleton,
    syncWithCloud,
    runAutoCategorization,
    getUndoHistory,
    undoLastAction,
    canonicalizeChannelId,
    matchesAutoKeywords,
    getCompiledSafeRegex,
    isSafeRegexPattern,
    ALLOWED_AVATAR_HOSTS,
    sanitizeAvatarUrl,
    sanitizeFolderColor,
    sanitizeFolderIcon,
    normalizeFolderIconAndName,
    sanitizeSettings,
    normalizeHandle,
    checkSystemActionTitle,
    STORAGE_KEYS,
    DEFAULT_SETTINGS
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = YTFolderStorage;
}

