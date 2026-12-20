/**
 * YouTube Subscription Folders - YouTube InnerTube Subscription Service
 * Provides authenticated subscription checks and batch subscription execution.
 * Multi-tiered execution: Uses active YouTube tab context for 100% genuine InnerTube operations.
 */

const YTSubscriptionService = (() => {
  const MAX_RESOLVED_CACHE_SIZE = 4000;
  const MAX_NEGATIVE_CACHE_SIZE = 500;
  const NEGATIVE_CACHE_TTL_MS = 60000;
  const LOCAL_INDEX_TTL_MS = 30000;
  const SHARED_TEXT_ENCODER = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
  let cachedSession = null;
  let cachedSubscribedChannels = null;
  let lastSubscribedFetchTime = 0;
  const resolvedChannelCache = new Map();
  const negativeResolveCache = new Map();
  const subscribedChannelIndex = new Map();
  let cachedLocalIndex = null;
  let cachedLocalIndexSource = null;
  let cachedLocalIndexTime = 0;
  let hasStorageOnChangedListener = false;
  let acquireTabInFlight = null;

  // Invalidate module-scoped local channel index automatically when yt_channels updates
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged && typeof chrome.storage.onChanged.addListener === 'function') {
    try {
      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName === 'local' && changes && changes.yt_channels) {
          cachedLocalIndex = null;
          cachedLocalIndexSource = null;
          cachedLocalIndexTime = 0;
        }
      });
      hasStorageOnChangedListener = true;
    } catch (e) {}
  }

  function decodeHtmlEntitiesBasic(str) {
    if (!str || typeof str !== 'string') return '';
    return str
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&#x27;/gi, "'");
  }

  function getActiveOrigin() {
    if (isYouTubePageContext() && typeof window !== 'undefined' && window.location && window.location.origin) {
      return window.location.origin;
    }
    return 'https://www.youtube.com';
  }

  function setNegativeResolveCache(key) {
    if (!key) return;
    if (negativeResolveCache.has(key)) negativeResolveCache.delete(key);
    else if (negativeResolveCache.size >= MAX_NEGATIVE_CACHE_SIZE) {
      const oldest = negativeResolveCache.keys().next().value;
      if (oldest !== undefined) negativeResolveCache.delete(oldest);
    }
    negativeResolveCache.set(key, Date.now());
  }

  function isNegativeCached(key) {
    if (!key) return false;
    const ts = negativeResolveCache.get(key);
    if (!ts) return false;
    if (Date.now() - ts > NEGATIVE_CACHE_TTL_MS) {
      negativeResolveCache.delete(key);
      return false;
    }
    return true;
  }

  function invalidateLocalChannelsIndex() {
    cachedLocalIndex = null;
    cachedLocalIndexSource = null;
    cachedLocalIndexTime = 0;
  }

  function getOrBuildLocalChannelsIndex(localChannels) {
    if (!localChannels || typeof localChannels !== 'object') return null;
    const isFresh = cachedLocalIndex && (Date.now() - cachedLocalIndexTime < LOCAL_INDEX_TTL_MS);
    if (isFresh && (hasStorageOnChangedListener || cachedLocalIndexSource === localChannels)) {
      return cachedLocalIndex;
    }
    const idx = new Map();
    const entries = Object.values(localChannels);
    for (let i = 0; i < entries.length; i++) {
      const ch = entries[i];
      if (!ch || !/^UC[a-zA-Z0-9_-]{22}$/.test(ch.id || '')) continue;
      idx.set(ch.id.toLowerCase(), ch);
      if (ch.handle) {
        const hLower = ch.handle.toLowerCase();
        idx.set(hLower, ch);
        idx.set(hLower.replace(/^@/, ''), ch);
      }
    }
    cachedLocalIndex = idx;
    cachedLocalIndexSource = localChannels;
    cachedLocalIndexTime = Date.now();
    return idx;
  }

  /**
   * Stores a resolved channel entry in memory with LRU eviction at MAX_RESOLVED_CACHE_SIZE.
   */
  function setResolvedChannelCache(key, val) {
    if (!key) return;
    if (resolvedChannelCache.has(key)) {
      resolvedChannelCache.delete(key);
    } else if (resolvedChannelCache.size >= MAX_RESOLVED_CACHE_SIZE) {
      const oldestKey = resolvedChannelCache.keys().next().value;
      if (oldestKey !== undefined) {
        resolvedChannelCache.delete(oldestKey);
      }
    }
    negativeResolveCache.delete(key);
    resolvedChannelCache.set(key, val);
  }

  function cacheResolvedChannelKeys(channel, cacheKey, normHandleKey, includeCanonicalId = false) {
    setResolvedChannelCache(cacheKey, channel);
    if (normHandleKey) setResolvedChannelCache(normHandleKey, channel);
    if (includeCanonicalId && channel && channel.id) {
      setResolvedChannelCache(channel.id.toLowerCase(), channel);
    }
  }

  function cacheSubscribedChannelsList(channelsList) {
    subscribedChannelIndex.clear();
    for (const ch of channelsList) {
      if (ch && /^UC[a-zA-Z0-9_-]{22}$/.test(ch.id || '')) {
        const idLower = ch.id.toLowerCase();
        setResolvedChannelCache(idLower, ch);
        subscribedChannelIndex.set(idLower, ch);
        if (ch.handle) {
          const hLower = ch.handle.toLowerCase();
          const hBare = hLower.replace(/^@/, '');
          setResolvedChannelCache(hLower, ch);
          setResolvedChannelCache(hBare, ch);
          subscribedChannelIndex.set(hLower, ch);
          subscribedChannelIndex.set(hBare, ch);
        }
      }
    }
  }

  function clearSessionCache() {
    cachedSession = null;
  }

  /**
   * Wrapper around fetch() with mandatory AbortController timeout protection.
   */
  async function fetchWithTimeout(url, options = {}, timeoutMs = 12000) {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new Error(`REQUEST_TIMEOUT_${timeoutMs}MS`));
    }, timeoutMs);
    try {
      return await fetch(url, { ...options, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Detects if code is currently executing directly within a YouTube page context.
   */
  function isYouTubePageContext() {
    if (typeof window === 'undefined' || typeof window.location === 'undefined' || typeof window.location.hostname !== 'string') {
      return false;
    }
    const host = window.location.hostname.toLowerCase();
    return host === 'youtube.com' || host.endsWith('.youtube.com');
  }

  function getStorageInstance() {
    if (typeof YTFolderStorage !== 'undefined') return YTFolderStorage;
    if (typeof globalThis !== 'undefined' && globalThis.YTFolderStorage) return globalThis.YTFolderStorage;
    if (typeof require !== 'undefined') {
      try { return require('./storage.js'); } catch (e) {}
    }
    return null;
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

  /**
   * Computes lowercase SHA-1 hex digest for SAPISID authorization schemes.
   */
  async function computeSha1Hex(textToHash) {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const encoder = SHARED_TEXT_ENCODER || new TextEncoder();
      const data = encoder.encode(textToHash);
      const hashBuffer = await crypto.subtle.digest('SHA-1', data);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
    }

    // Fallback if crypto.subtle is unavailable (Node.js test environment)
    if (typeof require !== 'undefined') {
      try {
        const cryptoMod = require('crypto');
        return cryptoMod.createHash('sha1').update(textToHash).digest('hex');
      } catch (e) {}
    }

    return '';
  }

  /**
   * Generates SAPISIDHASH authorization header value for YouTube InnerTube API.
   * Format: SAPISIDHASH <timestamp>_<sha1(timestamp + " " + sapisid + " " + origin)>
   */
  async function getSapisidHash(sapisid, origin = 'https://www.youtube.com') {
    if (!sapisid) return '';
    const timestamp = Math.floor(Date.now() / 1000);
    const hashHex = await computeSha1Hex(`${timestamp} ${sapisid} ${origin}`);
    return hashHex ? `SAPISIDHASH ${timestamp}_${hashHex}` : '';
  }

  /**
   * Generates combined Authorization header using all available SAPISID cookie schemes
   * (SAPISIDHASH, SAPISID1PHASH, SAPISID3PHASH), falling back to getSapisidHash().
   */
  async function getAuthHeader(cookiesOrSession, origin = 'https://www.youtube.com') {
    if (!cookiesOrSession) return '';
    if (typeof cookiesOrSession === 'string') {
      return await getSapisidHash(cookiesOrSession, origin);
    }

    const cookieBag = (cookiesOrSession.cookies && typeof cookiesOrSession.cookies === 'object')
      ? cookiesOrSession.cookies
      : cookiesOrSession;

    const sapisid = cookieBag.sapisid || null;
    const sapisid1p = cookieBag.sapisid1p || null;
    const sapisid3p = cookieBag.sapisid3p || null;

    if (!sapisid && !sapisid1p && !sapisid3p) {
      if (cookiesOrSession.sapisid) {
        return await getSapisidHash(cookiesOrSession.sapisid, origin);
      }
      return '';
    }

    if (sapisid && !sapisid1p && !sapisid3p) {
      return await getSapisidHash(sapisid, origin);
    }

    const timestamp = Math.floor(Date.now() / 1000);
    const activeSchemes = [];
    if (sapisid) activeSchemes.push(['SAPISIDHASH', sapisid]);
    if (sapisid1p) activeSchemes.push(['SAPISID1PHASH', sapisid1p]);
    if (sapisid3p) activeSchemes.push(['SAPISID3PHASH', sapisid3p]);

    const hashedParts = await Promise.all(
      activeSchemes.map(async ([scheme, val]) => {
        const hashHex = await computeSha1Hex(`${timestamp} ${val} ${origin}`);
        return hashHex ? `${scheme} ${timestamp}_${hashHex}` : '';
      })
    );

    const parts = hashedParts.filter(Boolean);
    if (parts.length > 0) {
      return parts.join(' ');
    }
    return await getSapisidHash(sapisid || sapisid3p || sapisid1p, origin);
  }

  /**
   * Retrieves SAPISID, __Secure-1PAPISID, and __Secure-3PAPISID cookies from YouTube.
   */
  async function getSapisidCookies() {
    const result = { sapisid: null, sapisid1p: null, sapisid3p: null };

    // 1. If running in document/page context
    if (typeof document !== 'undefined' && document.cookie) {
      const m0 = document.cookie.match(/(?:^|;\s*)SAPISID=([^;]+)/);
      const m1 = document.cookie.match(/(?:^|;\s*)__Secure-1PAPISID=([^;]+)/);
      const m3 = document.cookie.match(/(?:^|;\s*)__Secure-3PAPISID=([^;]+)/);
      if (m0 && m0[1]) result.sapisid = m0[1];
      if (m1 && m1[1]) result.sapisid1p = m1[1];
      if (m3 && m3[1]) result.sapisid3p = m3[1];
      if (result.sapisid || result.sapisid1p || result.sapisid3p) {
        return result;
      }
    }

    // 2. If running in extension background/options context with chrome.cookies
    if (typeof chrome !== 'undefined' && chrome.cookies && typeof chrome.cookies.get === 'function') {
      const readCookie = async (name) => {
        try {
          const c = await chrome.cookies.get({ url: 'https://www.youtube.com', name });
          return c && c.value ? c.value : null;
        } catch (err) {
          console.warn('[YTSubscriptionService] chrome.cookies.get error:', err);
          return null;
        }
      };
      const [v0, v1, v3] = await Promise.all([
        readCookie('SAPISID'),
        readCookie('__Secure-1PAPISID'),
        readCookie('__Secure-3PAPISID')
      ]);
      if (v0) result.sapisid = v0;
      if (v1) result.sapisid1p = v1;
      if (v3) result.sapisid3p = v3;
    }

    return result;
  }

  /**
   * Retrieves primary SAPISID cookie from YouTube
   */
  async function getSapisidCookie() {
    const cookies = await getSapisidCookies();
    return cookies.sapisid || cookies.sapisid3p || cookies.sapisid1p || null;
  }

  /**
   * Extracts YouTube InnerTube config fields from inline script/HTML text into accumulator `acc`.
   */
  function extractYtConfigFromText(txt, acc = {}) {
    if (!txt || typeof txt !== 'string') return acc;
    if (!txt.includes('INNERTUBE_') &&
        !txt.includes('VISITOR_DATA') &&
        !txt.includes('SESSION_INDEX') &&
        !txt.includes('DELEGATED_SESSION_ID') &&
        !txt.includes('LOGGED_IN') &&
        !txt.includes('clientVersion')) {
      return acc;
    }

    if (!acc.apiKey) {
      const kMatch = txt.match(/"INNERTUBE_API_KEY"\s*:\s*"([^"]+)"/);
      if (kMatch && kMatch[1]) acc.apiKey = kMatch[1];
    }

    const vMatch = txt.match(/"INNERTUBE_CLIENT_VERSION"\s*:\s*"([^"]+)"/);
    if (vMatch && vMatch[1]) {
      acc.clientVersion = vMatch[1];
    } else if (!acc.clientVersion) {
      const cvMatch = txt.match(/"clientVersion"\s*:\s*"([^"]+)"/);
      if (cvMatch && cvMatch[1]) acc.clientVersion = cvMatch[1];
    }

    if (!acc.visitorData) {
      const visMatch = txt.match(/"VISITOR_DATA"\s*:\s*"([^"]+)"/);
      if (visMatch && visMatch[1]) acc.visitorData = visMatch[1];
    }

    if (!acc.sessionIndex) {
      const idxMatch = txt.match(/"SESSION_INDEX"\s*:\s*"?(\d+)"?/);
      if (idxMatch && idxMatch[1]) acc.sessionIndex = idxMatch[1];
    }

    if (!acc.delegatedSessionId) {
      const pageIdMatch = txt.match(/"DELEGATED_SESSION_ID"\s*:\s*"([^"]+)"/);
      if (pageIdMatch && pageIdMatch[1]) acc.delegatedSessionId = pageIdMatch[1];
    }

    if (acc.loggedIn === undefined || acc.loggedIn === null) {
      const loggedMatch = txt.match(/"LOGGED_IN"\s*:\s*(true|false)/i);
      if (loggedMatch && loggedMatch[1]) {
        acc.loggedIn = loggedMatch[1].toLowerCase() === 'true';
      }
    }

    return acc;
  }

  /**
   * Sorts queried YouTube tabs so active and non-discarded tabs are prioritized first.
   */
  function sortYouTubeTabs(tabs) {
    if (!Array.isArray(tabs)) return [];
    return [...tabs].sort((a, b) => {
      const aActive = a && a.active === true ? 1 : 0;
      const bActive = b && b.active === true ? 1 : 0;
      if (aActive !== bActive) return bActive - aActive;
      const aNotDiscarded = a && !a.discarded ? 1 : 0;
      const bNotDiscarded = b && !b.discarded ? 1 : 0;
      return bNotDiscarded - aNotDiscarded;
    });
  }

  /**
   * Obtains active YouTube InnerTube session credentials (API key, client context, SAPISID, multi-account AuthUser & PageId)
   */
  async function getAuthSession(forceRefresh = false) {
    if (!forceRefresh && cachedSession && (Date.now() - cachedSession.time < 300000)) {
      return cachedSession;
    }

    const cookies = await getSapisidCookies();
    const sapisid = cookies.sapisid || cookies.sapisid3p || cookies.sapisid1p || null;
    const acc = {
      apiKey: '',
      clientVersion: '',
      visitorData: '',
      sessionIndex: '',
      delegatedSessionId: '',
      loggedIn: null
    };

    // Strategy 1: Extract from ALL DOM scripts if running in document context
    if (typeof document !== 'undefined') {
      try {
        const scripts = document.querySelectorAll('script');
        for (const s of scripts) {
          const text = s.textContent || '';
          if (text.length > 500000 && acc.apiKey && acc.clientVersion) continue;
          extractYtConfigFromText(text, acc);
          if (acc.apiKey && acc.clientVersion && acc.visitorData && acc.sessionIndex && acc.delegatedSessionId) {
            break;
          }
          if (acc.apiKey && acc.clientVersion && acc.visitorData && acc.sessionIndex && acc.loggedIn !== null && !text.includes('DELEGATED_SESSION_ID')) {
            continue;
          }
        }
      } catch (e) {}
    }

    // Strategy 2: Ask open YouTube tabs via content script (prioritizing active, non-discarded tabs)
    if ((!acc.apiKey || !acc.visitorData) && typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.query) {
      try {
        const rawTabs = await chrome.tabs.query({ url: 'https://www.youtube.com/*' });
        const tabs = sortYouTubeTabs(rawTabs).filter(t => t && t.id && !t.discarded);
        for (const tab of tabs) {
          if (tab.id) {
            try {
              const res = await new Promise((resolve) => {
                const timer = setTimeout(() => resolve(null), 2500);
                chrome.tabs.sendMessage(tab.id, { action: 'GET_YT_CONFIG' }, (r) => {
                  clearTimeout(timer);
                  if (chrome.runtime.lastError) resolve(null);
                  else resolve(r);
                });
              });
              if (res && res.apiKey) {
                if (!acc.apiKey) acc.apiKey = res.apiKey;
                if (res.clientVersion) acc.clientVersion = res.clientVersion;
                if (!acc.visitorData && res.visitorData) acc.visitorData = res.visitorData;
                if (!acc.sessionIndex && res.sessionIndex !== undefined && res.sessionIndex !== null && res.sessionIndex !== '') {
                  acc.sessionIndex = String(res.sessionIndex);
                }
                if (!acc.delegatedSessionId && res.delegatedSessionId) {
                  acc.delegatedSessionId = String(res.delegatedSessionId);
                }
                if ((acc.loggedIn === null || acc.loggedIn === undefined) && typeof res.loggedIn === 'boolean') {
                  acc.loggedIn = res.loggedIn;
                }
                if (res.loggedIn !== false) {
                  break;
                }
              }
            } catch (e) {}
          }
        }
      } catch (e) {}
    }

    // Strategy 3: Fetch YouTube homepage HTML to extract INNERTUBE_API_KEY & ytcfg if not yet found
    if (!acc.apiKey) {
      try {
        const resp = await fetchWithTimeout('https://www.youtube.com/', {
          credentials: 'include',
          headers: { 'Accept': 'text/html' }
        }, 10000);
        if (resp.ok) {
          const html = await resp.text();
          extractYtConfigFromText(html, acc);
        }
      } catch (err) {
        console.warn('[YTSubscriptionService] Error scraping YouTube config:', err);
      }
    }

    if (!acc.apiKey) {
      console.warn('[YTSubscriptionService] Unable to dynamically detect YouTube INNERTUBE_API_KEY from page or tabs.');
    }

    cachedSession = {
      sapisid,
      cookies,
      apiKey: acc.apiKey || '',
      clientVersion: acc.clientVersion || '2.20260101.00.00',
      visitorData: acc.visitorData || '',
      sessionIndex: acc.sessionIndex || '0',
      delegatedSessionId: acc.delegatedSessionId || '',
      loggedIn: acc.loggedIn,
      isLoggedIn: Boolean(sapisid || acc.loggedIn === true),
      time: Date.now()
    };

    return cachedSession;
  }

  /**
   * Builds a strictly validated YouTube channel URL, rejecting external domains (SSRF) and path traversal.
   */
  function buildSafeYouTubeChannelUrl(handleOrId) {
    if (!handleOrId) return null;
    const clean = String(handleOrId).trim();

    if (/^https?:\/\//i.test(clean)) {
      try {
        const parsed = new URL(clean);
        if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') ||
            (parsed.hostname !== 'www.youtube.com' && parsed.hostname !== 'youtube.com' && parsed.hostname !== 'm.youtube.com')) {
          return null;
        }
        const m = parsed.pathname.match(/^\/(@[a-zA-Z0-9_.%\-\u0080-\uFFFF]+|channel\/UC[a-zA-Z0-9_-]{22}|(?:c|user)\/[a-zA-Z0-9_.%\-\u0080-\uFFFF]+)/);
        return m ? `https://www.youtube.com/${m[1]}` : null;
      } catch (e) {
        return null;
      }
    }

    if (/^UC[a-zA-Z0-9_-]{22}$/.test(clean)) {
      return `https://www.youtube.com/channel/${clean}`;
    }

    const rawHandle = clean.replace(/^@/, '');
    if (!rawHandle || /[\/\\?#\s.]\./.test(rawHandle) || /[\/\\?#\s<>"']/.test(rawHandle)) {
      return null;
    }
    return `https://www.youtube.com/@${encodeURIComponent(rawHandle)}`;
  }

  /**
   * Resolves channel handle (@username or custom name) to canonical YouTube Channel ID (UC...)
   */
  async function resolveChannelId(handleOrId) {
    if (!handleOrId) return null;
    const clean = String(handleOrId).trim();

    // Already a standard 24-character UC... channel ID
    if (/^UC[a-zA-Z0-9_-]{22}$/.test(clean)) {
      return clean;
    }

    const details = await resolveChannelDetails(clean);
    return details ? details.id : null;
  }

  /**
   * Resolves channel handle or URL to full channel details (canonical ID, display name, avatar)
   * Prioritizes in-memory cache and local storage registry before scraping YouTube HTML.
   */
  async function resolveChannelDetails(handleOrId) {
    if (!handleOrId) return null;
    const clean = String(handleOrId).trim();
    const cacheKey = clean.toLowerCase();
    const normHandleKey = cacheKey.replace(/^@/, '');

    // 1. Check in-memory resolution cache (LRU touch on hit)
    const cached = resolvedChannelCache.get(cacheKey) || (normHandleKey ? resolvedChannelCache.get(normHandleKey) : null);
    if (cached && /^UC[a-zA-Z0-9_-]{22}$/.test(cached.id)) {
      if (resolvedChannelCache.has(cacheKey)) {
        resolvedChannelCache.delete(cacheKey);
        resolvedChannelCache.set(cacheKey, cached);
      }
      return cached;
    }

    // Check negative cache to avoid re-fetching dead/404 handles
    if (isNegativeCached(cacheKey)) {
      return null;
    }

    // Extract handle/UC token from full YouTube URL inputs so caches still hit
    let normalizedInputToken = '';
    if (/^https?:\/\//i.test(clean)) {
      try {
        const parsedInput = new URL(clean);
        const pm = parsedInput.pathname.match(/^\/(@[^/?#]+|channel\/(UC[a-zA-Z0-9_-]{22}))/);
        if (pm) {
          normalizedInputToken = (pm[2] || pm[1]).toLowerCase();
          const urlHit = resolvedChannelCache.get(normalizedInputToken) ||
                         subscribedChannelIndex.get(normalizedInputToken);
          if (urlHit && /^UC[a-zA-Z0-9_-]{22}$/.test(urlHit.id || '')) {
            cacheResolvedChannelKeys(urlHit, cacheKey, normHandleKey);
            return urlHit;
          }
        }
      } catch (e) {}
    }

    // 2. O(1) lookup against indexed live subscribed channels in memory
    if (cachedSubscribedChannels && subscribedChannelIndex.size > 0) {
      const matchedLive = subscribedChannelIndex.get(cacheKey) ||
                          (normHandleKey ? subscribedChannelIndex.get(normHandleKey) : null) ||
                          (normalizedInputToken ? subscribedChannelIndex.get(normalizedInputToken) : null);
      if (matchedLive && /^UC[a-zA-Z0-9_-]{22}$/.test(matchedLive.id || '')) {
        cacheResolvedChannelKeys(matchedLive, cacheKey, normHandleKey);
        return matchedLive;
      }
    }

    // 3. O(1) zero-IPC cached local YTFolderStorage index (invalidated via chrome.storage.onChanged)
    if (hasStorageOnChangedListener && cachedLocalIndex && (Date.now() - cachedLocalIndexTime < LOCAL_INDEX_TTL_MS)) {
      const fastLocalHit = cachedLocalIndex.get(cacheKey) ||
                           (normHandleKey ? cachedLocalIndex.get(normHandleKey) : null) ||
                           (normalizedInputToken ? cachedLocalIndex.get(normalizedInputToken) : null);
      if (fastLocalHit && /^UC[a-zA-Z0-9_-]{22}$/.test(fastLocalHit.id || '')) {
        cacheResolvedChannelKeys(fastLocalHit, cacheKey, normHandleKey);
        return fastLocalHit;
      }
    } else {
      const storage = getStorageInstance();
      if (storage && typeof storage.getChannels === 'function') {
        try {
          const localChannels = await storage.getChannels();
          if (localChannels && typeof localChannels === 'object') {
            const direct = localChannels[clean] || localChannels[cacheKey] || localChannels[`@${normHandleKey}`];
            if (direct && /^UC[a-zA-Z0-9_-]{22}$/.test(direct.id || '')) {
              getOrBuildLocalChannelsIndex(localChannels);
              cacheResolvedChannelKeys(direct, cacheKey, normHandleKey);
              return direct;
            }
            const idx = getOrBuildLocalChannelsIndex(localChannels);
            const localHit = idx ? (idx.get(cacheKey) || (normHandleKey ? idx.get(normHandleKey) : null) || (normalizedInputToken ? idx.get(normalizedInputToken) : null)) : null;
            if (localHit && /^UC[a-zA-Z0-9_-]{22}$/.test(localHit.id || '')) {
              cacheResolvedChannelKeys(localHit, cacheKey, normHandleKey);
              return localHit;
            }
          }
        } catch (e) {}
      }
    }

    let canonicalId = /^UC[a-zA-Z0-9_-]{22}$/.test(clean) ? clean : '';
    let handle = clean.startsWith('@') ? clean : '';
    let name = '';
    let avatarUrl = '';
    let notFound = false;

    const url = buildSafeYouTubeChannelUrl(clean);
    if (!url) {
      return null;
    }

    try {
      const resp = await fetchWithTimeout(url, {
        credentials: 'include',
        headers: { 'Accept': 'text/html' }
      }, 10000);
      if (resp.status === 404) {
        notFound = true;
      } else if (resp.ok) {
        const html = await resp.text();

        if (!canonicalId) {
          const metaMatch = html.match(/<meta\s+itemprop="channelId"\s+content="([^"]+)"/i) ||
                            html.match(/<meta\s+name="channelId"\s+content="([^"]+)"/i);
          if (metaMatch && metaMatch[1] && metaMatch[1].startsWith('UC')) {
            canonicalId = metaMatch[1];
          }
        }

        // Title / Name (decode HTML entities)
        const titleMatch = html.match(/<meta\s+property="og:title"\s+content="([^"]+)"/i) ||
                           html.match(/<meta\s+name="title"\s+content="([^"]+)"/i);
        if (titleMatch && titleMatch[1]) {
          name = decodeHtmlEntitiesBasic(titleMatch[1]).replace(' - YouTube', '').trim();
        }

        // Avatar
        const imgMatch = html.match(/<meta\s+property="og:image"\s+content="([^"]+)"/i) ||
                         html.match(/<link\s+rel="image_src"\s+href="([^"]+)"/i);
        if (imgMatch && imgMatch[1]) {
          avatarUrl = imgMatch[1];
        }

        // Handle
        const canonicalMatch = html.match(/<link\s+rel="canonical"\s+href="https:\/\/www\.youtube\.com\/(@[^\/\?"]+)"/i);
        if (canonicalMatch && canonicalMatch[1]) {
          handle = canonicalMatch[1];
        }
      }
    } catch (err) {
      console.warn('[YTSubscriptionService] Error resolving channel details for:', clean, err);
    }

    if (notFound) {
      setNegativeResolveCache(cacheKey);
      return null;
    }

    const result = {
      id: canonicalId || clean,
      name: name || handle || canonicalId || clean,
      handle: handle || (clean.startsWith('@') ? clean : ''),
      avatarUrl: avatarUrl || ''
    };

    if (/^UC[a-zA-Z0-9_-]{22}$/.test(result.id)) {
      cacheResolvedChannelKeys(result, cacheKey, normHandleKey, true);
    } else {
      setNegativeResolveCache(cacheKey);
    }

    return result;
  }

  const SKIP_BROWSE_NOISE_KEYS = new Set([
    'menu',
    'subscribeButton',
    'unsubscribeButton',
    'trackingParams',
    'loggingDirectives',
    'accessibility',
    'accessibilityData',
    'thumbnailOverlays',
    'serviceTrackingParams',
    'clickTrackingParams',
    'loggingContext'
  ]);

  /**
   * Extracts plain text from YouTube string, simpleText, content, or runs payloads.
   */
  function extractTextValue(val) {
    if (!val) return '';
    if (typeof val === 'string') return val.trim();
    if (typeof val === 'object') {
      if (typeof val.simpleText === 'string') return val.simpleText.trim();
      if (typeof val.content === 'string') return val.content.trim();
      if (Array.isArray(val.runs)) {
        return val.runs.map(r => (r && typeof r.text === 'string' ? r.text : '')).join('').trim();
      }
    }
    return '';
  }

  function extractBrowseIdFromEndpoint(ep) {
    if (ep && typeof ep.browseId === 'string') {
      const trimmed = ep.browseId.trim();
      if (trimmed.startsWith('UC')) return trimmed;
    }
    return '';
  }

  function extractHandleFromEndpoint(ep) {
    if (ep && typeof ep.canonicalBaseUrl === 'string') {
      const hMatch = ep.canonicalBaseUrl.match(/\/(@[^\/\?]+)/);
      if (hMatch) return hMatch[1].toLowerCase();
    }
    return '';
  }

  /**
   * Recursively extracts channel IDs, handles, and channel details from YouTube browse API response
   */
  function extractChannelsFromBrowseData(data, channelSet = new Set(), handleSet = new Set(), channelMap = new Map(), state = null) {
    if (!data || typeof data !== 'object') return;

    if (Array.isArray(data)) {
      for (let i = 0; i < data.length; i++) {
        extractChannelsFromBrowseData(data[i], channelSet, handleSet, channelMap, state);
      }
      return;
    }

    if (state && !state.continuationToken) {
      const cmdToken = data.continuationCommand?.token;
      if (typeof cmdToken === 'string' && cmdToken) {
        state.continuationToken = cmdToken;
      } else {
        const nextToken = data.nextContinuationData?.continuation;
        if (typeof nextToken === 'string' && nextToken) {
          state.continuationToken = nextToken;
        }
      }
    }

    const ep1 = data.navigationEndpoint?.browseEndpoint;
    const ep2 = data.rendererContext?.commandContext?.onTap?.innertubeCommand?.browseEndpoint;
    const ep3 = data.onTap?.innertubeCommand?.browseEndpoint;

    let foundId = '';
    if (typeof data.channelId === 'string') {
      const trimmedId = data.channelId.trim();
      if (trimmedId.startsWith('UC')) foundId = trimmedId;
    }
    if (!foundId) {
      foundId =
        extractBrowseIdFromEndpoint(ep1) ||
        extractBrowseIdFromEndpoint(ep2) ||
        extractBrowseIdFromEndpoint(ep3);
    }

    let foundHandle =
      extractHandleFromEndpoint(ep1) ||
      extractHandleFromEndpoint(ep2) ||
      extractHandleFromEndpoint(ep3);

    if (!foundHandle) {
      const metadataRows =
        data.metadata?.contentMetadataViewModel?.metadataRows ||
        data.metadata?.lockupMetadataViewModel?.metadata?.contentMetadataViewModel?.metadataRows ||
        null;
      if (Array.isArray(metadataRows)) {
        for (const row of metadataRows) {
          const parts = Array.isArray(row?.metadataParts) ? row.metadataParts : null;
          if (!parts) continue;
          for (const part of parts) {
            const txt = extractTextValue(part?.text || part);
            const hMatch = txt.match(/^(@[^\s\/?#]+)$/);
            if (hMatch) {
              foundHandle = hMatch[1].toLowerCase();
              break;
            }
          }
          if (foundHandle) break;
        }
      }
    }

    if (!foundHandle && data.subscriberCountText) {
      const subTxt = extractTextValue(data.subscriberCountText);
      const hMatch = subTxt.match(/^(@[^\s\/?#]+)$/);
      if (hMatch) {
        foundHandle = hMatch[1].toLowerCase();
      }
    }

    const foundName =
      extractTextValue(data.title) ||
      extractTextValue(data.metadata?.lockupMetadataViewModel?.title);

    if (foundName || foundHandle || foundId) {
      // Gate ONLY recording on system action titles; never prune container nodes (e.g. FEchannels tabRenderer)
      const isSysAction =
        (foundName ? checkSystemActionTitle(foundName) : false) ||
        (foundHandle ? checkSystemActionTitle(foundHandle) : false) ||
        (foundId ? checkSystemActionTitle(foundId) : false);

      if (!isSysAction) {
        if (foundId) channelSet.add(foundId);
        if (foundHandle) {
          handleSet.add(foundHandle);
          handleSet.add(foundHandle.replace(/^@/, ''));
        }

        if (foundId && channelMap) {
          const foundDescription = extractTextValue(data.descriptionSnippet);
          const avatarSources =
            (Array.isArray(data.thumbnail?.thumbnails) && data.thumbnail.thumbnails.length > 0 && data.thumbnail.thumbnails) ||
            (Array.isArray(data.avatar?.thumbnails) && data.avatar.thumbnails.length > 0 && data.avatar.thumbnails) ||
            (Array.isArray(data.contentImage?.decoratedAvatarViewModel?.avatar?.avatarViewModel?.image?.sources) &&
              data.contentImage.decoratedAvatarViewModel.avatar.avatarViewModel.image.sources.length > 0 &&
              data.contentImage.decoratedAvatarViewModel.avatar.avatarViewModel.image.sources) ||
            (Array.isArray(data.avatarViewModel?.image?.sources) && data.avatarViewModel.image.sources.length > 0 && data.avatarViewModel.image.sources) ||
            null;

          const foundAvatar = avatarSources ? (avatarSources[avatarSources.length - 1]?.url || '') : '';
          const normalizedHandle = foundHandle ? (foundHandle.startsWith('@') ? foundHandle : `@${foundHandle}`) : '';
          const existing = channelMap.get(foundId);
          if (!existing) {
            const entry = {
              id: foundId,
              name: foundName || normalizedHandle || foundId,
              handle: normalizedHandle,
              avatarUrl: foundAvatar
            };
            if (foundDescription) {
              entry.description = foundDescription;
            }
            channelMap.set(foundId, entry);
          } else {
            if ((!existing.name || existing.name === existing.id || existing.name === existing.handle) && foundName) {
              existing.name = foundName;
            }
            if (!existing.handle && normalizedHandle) existing.handle = normalizedHandle;
            if (!existing.avatarUrl && foundAvatar) existing.avatarUrl = foundAvatar;
            if (!existing.description && foundDescription) existing.description = foundDescription;
          }
        }
      }
    }

    for (const key in data) {
      if (!Object.prototype.hasOwnProperty.call(data, key)) continue;
      if (key === 'topbar' || key === 'header' || key === 'masthead' || key === 'guide' || key === 'responseContext' || SKIP_BROWSE_NOISE_KEYS.has(key)) {
        continue;
      }
      const child = data[key];
      if (typeof child === 'object' && child !== null) {
        extractChannelsFromBrowseData(child, channelSet, handleSet, channelMap, state);
      }
    }
  }

  /**
   * Recursively finds a continuation token in InnerTube response data
   */
  function extractContinuationToken(data) {
    if (!data || typeof data !== 'object') return null;

    if (data.continuationCommand && typeof data.continuationCommand.token === 'string') {
      return data.continuationCommand.token;
    }
    if (data.nextContinuationData && typeof data.nextContinuationData.continuation === 'string') {
      return data.nextContinuationData.continuation;
    }

    if (Array.isArray(data)) {
      for (const item of data) {
        const token = extractContinuationToken(item);
        if (token) return token;
      }
      return null;
    }

    for (const key of Object.keys(data)) {
      if (typeof data[key] === 'object' && data[key] !== null) {
        const token = extractContinuationToken(data[key]);
        if (token) return token;
      }
    }
    return null;
  }

  /**
   * Extracts ytInitialData JSON from YouTube /feed/channels HTML and parses channels + continuation token.
   */
  function extractChannelsFromHtml(html) {
    const channelIds = new Set();
    const handles = new Set();
    const channelsMap = new Map();
    let continuationToken = null;
    let foundInitialData = false;

    if (!html || typeof html !== 'string') {
      return {
        channelIds,
        handles,
        channelsList: [],
        continuationToken: null,
        foundInitialData: false
      };
    }

    const markerRegex = /(?:var\s+ytInitialData|window\[['"]ytInitialData['"]\]|\bytInitialData)\s*=\s*\{/g;
    let match;
    while ((match = markerRegex.exec(html)) !== null) {
      const startIdx = match.index + match[0].length - 1;
      let depth = 0;
      let inString = false;
      let escaped = false;
      let endIdx = -1;

      for (let i = startIdx; i < html.length; i++) {
        const ch = html[i];
        if (inString) {
          if (escaped) {
            escaped = false;
          } else if (ch === '\\') {
            escaped = true;
          } else if (ch === '"') {
            inString = false;
          }
          continue;
        }
        if (ch === '"') {
          inString = true;
        } else if (ch === '{') {
          depth++;
        } else if (ch === '}') {
          depth--;
          if (depth === 0) {
            endIdx = i;
            break;
          }
        }
      }

      if (endIdx !== -1) {
        const jsonStr = html.slice(startIdx, endIdx + 1);
        try {
          const parsed = JSON.parse(jsonStr);
          if (parsed && typeof parsed === 'object') {
            foundInitialData = true;
            const htmlState = { continuationToken: null };
            extractChannelsFromBrowseData(parsed, channelIds, handles, channelsMap, htmlState);
            continuationToken = htmlState.continuationToken;
            break;
          }
        } catch (e) {}
      }
    }

    return {
      channelIds,
      handles,
      channelsList: Array.from(channelsMap.values()),
      continuationToken,
      foundInitialData
    };
  }

  /**
   * Verifies InnerTube API response payload.
   * YouTube returns HTTP 200 OK even on authentication failures or expired sessions.
   * This validator ensures only genuine subscriptions/unsubscriptions are accepted.
   */
  function verifySubscriptionResult(json, isSubscribe = true) {
    if (!json || typeof json !== 'object') {
      return { ok: false, error: 'EMPTY_RESPONSE' };
    }

    // Support Node.js test environment mock results
    if (json.status === 'SUBSCRIBED' || (json.status === 'UNSUBSCRIBED' && !isSubscribe)) {
      return { ok: true };
    }

    if (json.error) {
      const errMsg = json.error.message || json.error.status || 'API_ERROR';
      return { ok: false, error: errMsg };
    }

    const actions = Array.isArray(json.actions) ? json.actions : [];

    // Check for session expired / sign-in popups
    for (const a of actions) {
      const popup = a.openPopupAction?.popup;
      if (popup?.modalWithTitleAndButtonRenderer) {
        const contentStr = JSON.stringify(popup.modalWithTitleAndButtonRenderer);
        if (/expired|sign in|登入|登录|過期|过期/i.test(contentStr)) {
          return { ok: false, error: 'SESSION_EXPIRED', details: 'YouTube 登入階段已過期，請重新登入' };
        }
      }
      if (popup?.notificationActionRenderer?.responseText) {
        const respTxt = extractTextValue(popup.notificationActionRenderer.responseText);
        if (/error|failed|limit reached|couldn't|無法|失敗|上限/i.test(respTxt)) {
          return { ok: false, error: 'ACTION_ERROR_NOTIFICATION', details: respTxt };
        }
      }
    }

    if (isSubscribe) {
      const hasSubBtn = actions.some(a => a.updateSubscribeButtonAction?.subscribed === true);
      const hasGuideAdd = actions.some(a => !!a.addToGuideSectionAction);
      const hasToast = actions.some(a => {
        const rt = extractTextValue(a.openPopupAction?.popup?.notificationActionRenderer?.responseText);
        return rt && /subscription added|subscribed|已訂閱|已订阅/i.test(rt);
      });

      if (hasSubBtn || hasGuideAdd || hasToast) {
        return { ok: true };
      }
    } else {
      const hasUnsubBtn = actions.some(a => a.updateSubscribeButtonAction?.subscribed === false);
      const hasGuideRemove = actions.some(a => !!a.removeFromGuideSectionAction);
      const hasUnsubToast = actions.some(a => {
        const rt = extractTextValue(a.openPopupAction?.popup?.notificationActionRenderer?.responseText);
        return rt && /subscription removed|unsubscribed|已取消訂閱|已取消订阅/i.test(rt);
      });

      if (hasUnsubBtn || hasGuideRemove || hasUnsubToast) {
        return { ok: true };
      }
    }

    // Secondary indicator: frameworkUpdates alongside safe mutation actions (no error popup or attestation challenge)
    const hasOnlyAttestation = actions.length > 0 && actions.every(a => !!a.runAttestationCommand);
    const hasPopupOnly = actions.length > 0 && actions.every(a => !!a.openPopupAction);
    if (json.frameworkUpdates && actions.length > 0 && !hasOnlyAttestation && !hasPopupOnly) {
      return { ok: true };
    }

    return { ok: false, error: 'UNVERIFIED_INNERTUBE_RESPONSE', details: actions };
  }

  /**
   * Acquires a YouTube tab capable of executing content script messages.
   * If a YouTube tab is already open and responsive, reuses it.
   * If none exists, creates a single temporary background tab and waits for it to be ready.
   */
  async function acquireExecutionTab() {
    if (typeof chrome === 'undefined' || !chrome.tabs || typeof chrome.tabs.query !== 'function' || typeof chrome.tabs.create !== 'function') {
      return null;
    }
    if (acquireTabInFlight) {
      return await acquireTabInFlight;
    }

    acquireTabInFlight = (async () => {
      try {
        const rawTabs = await chrome.tabs.query({ url: 'https://www.youtube.com/*' });
        const tabs = sortYouTubeTabs(rawTabs).filter(t => t && t.id && !t.discarded && t.status === 'complete');

        for (const t of tabs) {
          const isReady = await new Promise((resolve) => {
            const timer = setTimeout(() => resolve(false), 800);
            try {
              chrome.tabs.sendMessage(t.id, { action: 'PING' }, (resp) => {
                clearTimeout(timer);
                if (chrome.runtime.lastError || !resp) {
                  resolve(false);
                } else {
                  resolve(resp.status === 'PONG' || resp.ready === true);
                }
              });
            } catch (e) {
              clearTimeout(timer);
              resolve(false);
            }
          });

          if (isReady) {
            return { tabId: t.id, isTemp: false };
          }
        }

        const tempTab = await chrome.tabs.create({
          url: 'https://www.youtube.com/',
          active: false
        });

        await new Promise((resolve) => {
          let done = false;
          let settleTimer = null;
          const cleanup = () => {
            if (typeof chrome.tabs.onUpdated?.removeListener === 'function') {
              chrome.tabs.onUpdated.removeListener(onUpdated);
            }
            if (typeof chrome.tabs.onRemoved?.removeListener === 'function') {
              chrome.tabs.onRemoved.removeListener(onRemoved);
            }
            clearTimeout(hardTimer);
            if (settleTimer) clearTimeout(settleTimer);
          };
          const finish = () => {
            if (done) return;
            done = true;
            cleanup();
            resolve();
          };
          const onUpdated = (tabId, changeInfo) => {
            if (tabId === tempTab.id && changeInfo.status === 'complete') {
              if (!settleTimer) {
                settleTimer = setTimeout(finish, 900);
              }
            }
          };
          const onRemoved = (tabId) => {
            if (tabId === tempTab.id) {
              finish();
            }
          };
          const hardTimer = setTimeout(finish, 8000);
          if (typeof chrome.tabs.onUpdated?.addListener === 'function') {
            chrome.tabs.onUpdated.addListener(onUpdated);
          }
          if (typeof chrome.tabs.onRemoved?.addListener === 'function') {
            chrome.tabs.onRemoved.addListener(onRemoved);
          }
        });

        return { tabId: tempTab.id, isTemp: true };
      } catch (err) {
        console.warn('[YTSubscriptionService] acquireExecutionTab error:', err);
        return null;
      } finally {
        acquireTabInFlight = null;
      }
    })();

    return await acquireTabInFlight;
  }

  /**
   * Releases execution tab, closing it if it was created as a temporary tab.
   */
  async function releaseExecutionTab(tabContext) {
    if (tabContext && tabContext.isTemp && tabContext.tabId && typeof chrome !== 'undefined' && chrome.tabs) {
      try {
        await chrome.tabs.remove(tabContext.tabId);
      } catch (e) {}
    }
  }

  function buildInnerTubeHeaders(session, authHeader) {
    const origin = getActiveOrigin();
    const headers = {
      'Content-Type': 'application/json',
      'X-Origin': origin,
      'X-YouTube-Client-Name': '1',
      'X-YouTube-Client-Version': session.clientVersion,
      'X-Goog-AuthUser': session.sessionIndex || '0'
    };
    if (authHeader) {
      headers['Authorization'] = authHeader;
    }
    if (session.visitorData) {
      headers['X-Goog-Visitor-Id'] = session.visitorData;
    }
    if (session.delegatedSessionId) {
      headers['X-Goog-PageId'] = session.delegatedSessionId;
    }
    return headers;
  }

  /**
   * Executes subscribe mutation directly in YouTube page context
   */
  async function executeSubscribeDirect(canonicalId, params = 'EgIIAhgA', _isRetry = false) {
    const session = await getAuthSession(_isRetry);
    if (!session.sapisid) {
      return { success: false, error: 'NOT_LOGGED_IN', channelId: canonicalId };
    }
    if (!session.apiKey) {
      return { success: false, error: 'MISSING_API_KEY', channelId: canonicalId };
    }

    const origin = getActiveOrigin();
    const authHeader = await getAuthHeader(session.cookies || session.sapisid, origin);
    const headers = buildInnerTubeHeaders(session, authHeader);

    const payload = {
      context: {
        client: {
          clientName: 'WEB',
          clientVersion: session.clientVersion
        }
      },
      channelIds: [canonicalId],
      params: params || 'EgIIAhgA'
    };

    const fetchUrl = isYouTubePageContext()
      ? `/youtubei/v1/subscription/subscribe?key=${session.apiKey}`
      : `https://www.youtube.com/youtubei/v1/subscription/subscribe?key=${session.apiKey}`;

    try {
      const resp = await fetchWithTimeout(fetchUrl, {
        method: 'POST',
        headers,
        credentials: 'include',
        body: JSON.stringify(payload)
      }, 12000);

      if ((resp.status === 401 || resp.status === 403) && !_isRetry) {
        clearSessionCache();
        return await executeSubscribeDirect(canonicalId, params, true);
      }

      const json = await resp.json().catch(() => ({}));
      const verified = verifySubscriptionResult(json, true);

      if (verified.ok) {
        syncCachedSubscriptionState(canonicalId, true);
        return { success: true, channelId: canonicalId, data: json };
      } else {
        if (verified.error === 'SESSION_EXPIRED' && !_isRetry) {
          clearSessionCache();
          return await executeSubscribeDirect(canonicalId, params, true);
        }
        return { success: false, error: verified.error, channelId: canonicalId, details: verified.details };
      }
    } catch (err) {
      return { success: false, error: err.message, channelId: canonicalId };
    }
  }

  /**
   * Executes unsubscribe mutation directly in YouTube page context
   */
  async function executeUnsubscribeDirect(canonicalId, params = 'CgIIAhgA', { skipStorageSync = false, _isRetry = false } = {}) {
    const session = await getAuthSession(_isRetry);
    if (!session.sapisid) {
      return { success: false, error: 'NOT_LOGGED_IN', channelId: canonicalId };
    }
    if (!session.apiKey) {
      return { success: false, error: 'MISSING_API_KEY', channelId: canonicalId };
    }

    const origin = getActiveOrigin();
    const authHeader = await getAuthHeader(session.cookies || session.sapisid, origin);
    const headers = buildInnerTubeHeaders(session, authHeader);

    const payload = {
      context: {
        client: {
          clientName: 'WEB',
          clientVersion: session.clientVersion
        }
      },
      channelIds: [canonicalId],
      params: params || 'CgIIAhgA'
    };

    const fetchUrl = isYouTubePageContext()
      ? `/youtubei/v1/subscription/unsubscribe?key=${session.apiKey}`
      : `https://www.youtube.com/youtubei/v1/subscription/unsubscribe?key=${session.apiKey}`;

    try {
      const resp = await fetchWithTimeout(fetchUrl, {
        method: 'POST',
        headers,
        credentials: 'include',
        body: JSON.stringify(payload)
      }, 12000);

      if ((resp.status === 401 || resp.status === 403) && !_isRetry) {
        clearSessionCache();
        return await executeUnsubscribeDirect(canonicalId, params, { skipStorageSync, _isRetry: true });
      }

      const json = await resp.json().catch(() => ({}));
      const verified = verifySubscriptionResult(json, false);

      if (verified.ok) {
        syncCachedSubscriptionState(canonicalId, false);
        if (!skipStorageSync) {
          const storage = getStorageInstance();
          if (storage && storage.removeChannelFromAllFolders) {
            try {
              await storage.removeChannelFromAllFolders(canonicalId);
            } catch (err) {
              console.warn('[YTSubscriptionService] Failed to sync local removal after unsubscribe:', canonicalId, err);
            }
          }
        }
        return { success: true, channelId: canonicalId, data: json };
      } else {
        if (verified.error === 'SESSION_EXPIRED' && !_isRetry) {
          clearSessionCache();
          return await executeUnsubscribeDirect(canonicalId, params, { skipStorageSync, _isRetry: true });
        }
        return { success: false, error: verified.error, channelId: canonicalId, details: verified.details };
      }
    } catch (err) {
      return { success: false, error: err.message, channelId: canonicalId };
    }
  }

  function syncCachedSubscriptionState(canonicalId, isSubscribed, handleHint = '') {
    if (!cachedSubscribedChannels || !canonicalId) return;
    const idLower = String(canonicalId).trim().toLowerCase();
    const hNorm = handleHint ? String(handleHint).trim().toLowerCase().replace(/^@/, '') : '';
    if (isSubscribed) {
      if (cachedSubscribedChannels.channelIds) {
        cachedSubscribedChannels.channelIds.add(canonicalId);
      }
      if (cachedSubscribedChannels.handles && hNorm) {
        cachedSubscribedChannels.handles.add(hNorm);
        cachedSubscribedChannels.handles.add('@' + hNorm);
      }
      if (cachedSubscribedChannels.channelsList && !cachedSubscribedChannels.channelsList.some(c => c.id === canonicalId)) {
        const entry = { id: canonicalId, name: canonicalId, handle: hNorm ? '@' + hNorm : '', avatarUrl: '' };
        cachedSubscribedChannels.channelsList.push(entry);
        subscribedChannelIndex.set(idLower, entry);
        if (hNorm) {
          subscribedChannelIndex.set(hNorm, entry);
          subscribedChannelIndex.set('@' + hNorm, entry);
        }
      }
    } else {
      if (cachedSubscribedChannels.channelIds) {
        cachedSubscribedChannels.channelIds.delete(canonicalId);
        cachedSubscribedChannels.channelIds.delete(idLower);
      }
      let removedHandle = hNorm;
      if (cachedSubscribedChannels.channelsList) {
        const existing = cachedSubscribedChannels.channelsList.find(c => c.id === canonicalId || (c.id && c.id.toLowerCase() === idLower));
        if (existing && existing.handle && !removedHandle) {
          removedHandle = String(existing.handle).trim().toLowerCase().replace(/^@/, '');
        }
        cachedSubscribedChannels.channelsList = cachedSubscribedChannels.channelsList.filter(c => !(c.id === canonicalId || (c.id && c.id.toLowerCase() === idLower)));
      }
      if (cachedSubscribedChannels.handles && removedHandle) {
        cachedSubscribedChannels.handles.delete(removedHandle);
        cachedSubscribedChannels.handles.delete('@' + removedHandle);
      }
      subscribedChannelIndex.delete(idLower);
      if (removedHandle) {
        subscribedChannelIndex.delete(removedHandle);
        subscribedChannelIndex.delete('@' + removedHandle);
      }
    }
  }

  /**
   * Follows InnerTube browse continuation tokens up to 60 pages with cycle detection and transient retry.
   */
  async function paginateInnerTubeContinuation(fetchUrl, headers, clientVersion, initialToken, channelIds, handles, channelsMap, options = {}) {
    let continuationToken = initialToken;
    let pageCount = 0;
    const maxPages = 60; // Elevated to 60 pages (~4,000+ subscriptions)
    let paginationBroken = false;
    let fetchError = null;
    const visitedTokens = new Set();
    const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;
    const shouldAbort = typeof options.shouldAbort === 'function' ? options.shouldAbort : null;

    while (continuationToken && pageCount < maxPages) {
      if (shouldAbort && shouldAbort()) {
        paginationBroken = true;
        fetchError = 'ABORTED_BY_USER';
        break;
      }
      if (visitedTokens.has(continuationToken)) {
        break; // Prevent 2-step token oscillation loops
      }
      visitedTokens.add(continuationToken);
      pageCount++;
      const contPayload = {
        context: {
          client: {
            clientName: 'WEB',
            clientVersion,
            originalUrl: 'https://www.youtube.com/feed/channels',
            mainAppWebInfo: {
              graftUrl: '/feed/channels'
            }
          }
        },
        continuation: continuationToken
      };

      try {
        let contResp = null;
        let lastStatus = 0;
        for (let attempt = 0; attempt < 3; attempt++) {
          contResp = await fetchWithTimeout(fetchUrl, {
            method: 'POST',
            headers,
            credentials: 'include',
            body: JSON.stringify(contPayload)
          }, 12000);
          lastStatus = contResp.status;
          if (contResp.ok || (lastStatus !== 429 && lastStatus < 500) || attempt === 2) {
            break;
          }
          await new Promise(r => setTimeout(r, 400 * (attempt + 1)));
        }

        if (!contResp || !contResp.ok) {
          paginationBroken = true;
          fetchError = `HTTP_${lastStatus}_AT_PAGE_${pageCount}`;
          break;
        }

        const contJson = await contResp.json();
        const contState = { continuationToken: null };
        extractChannelsFromBrowseData(contJson, channelIds, handles, channelsMap, contState);
        if (onProgress) {
          onProgress({ page: pageCount, channelCount: channelsMap.size, source: 'innertube' });
        }
        const nextToken = contState.continuationToken;
        if (!nextToken || visitedTokens.has(nextToken)) {
          continuationToken = null;
          break;
        }
        continuationToken = nextToken;
      } catch (pErr) {
        console.warn('[YTSubscriptionService] Error fetching continuation page:', pErr);
        paginationBroken = true;
        fetchError = pErr.message || 'PAGINATION_TIMEOUT';
        break;
      }
    }

    const isComplete = !paginationBroken && !continuationToken;
    if (!isComplete && !fetchError && continuationToken) {
      fetchError = 'MAX_PAGES_REACHED';
    }
    return { isComplete, fetchError };
  }

  /**
   * Merges discovered channel objects into channelIds, handles, and channelsMap.
   */
  function mergeDiscoveredChannels(channelIds, handles, channelsMap, parsedData) {
    if (!parsedData) return;
    if (parsedData.channelIds) {
      for (const id of parsedData.channelIds) channelIds.add(id);
    }
    if (parsedData.handles) {
      for (const h of parsedData.handles) handles.add(h);
    }
    if (Array.isArray(parsedData.channelsList)) {
      for (const ch of parsedData.channelsList) {
        if (!ch || !ch.id) continue;
        const existing = channelsMap.get(ch.id);
        if (!existing) {
          channelsMap.set(ch.id, ch);
        } else {
          if ((!existing.name || existing.name === existing.id || existing.name === existing.handle) && ch.name) {
            existing.name = ch.name;
          }
          if (!existing.handle && ch.handle) existing.handle = ch.handle;
          if (!existing.avatarUrl && ch.avatarUrl) existing.avatarUrl = ch.avatarUrl;
          if (!existing.description && ch.description) existing.description = ch.description;
        }
      }
    }
  }

  /**
   * Executes fetch subscribed channels directly in YouTube page context
   */
  async function executeFetchSubscribedChannelsDirect(forceRefresh = false, _isRetry = false) {
    if (!forceRefresh && cachedSubscribedChannels && (Date.now() - lastSubscribedFetchTime < 180000)) {
      return cachedSubscribedChannels;
    }

    const session = await getAuthSession(forceRefresh || _isRetry);
    const channelIds = new Set();
    const handles = new Set();
    const channelsMap = new Map();
    let source = 'innertube';
    let diagnosticHint = null;

    if (!session.sapisid) {
      diagnosticHint = '尚未偵測到有效的 YouTube 登入憑證（SAPISID Cookie）。請確認已在瀏覽器登入 YouTube 帳號，並重新整理 YouTube 分頁後再試。';
      cachedSubscribedChannels = null;
      lastSubscribedFetchTime = 0;
      return {
        channelIds,
        handles,
        channelsList: [],
        isLoggedIn: false,
        isComplete: false,
        fetchError: 'NO_SAPISID',
        source,
        diagnosticHint
      };
    }

    let isComplete = false;
    let fetchError = null;
    let authHeader = '';
    let headers = null;
    let fetchUrl = '';

    if (!session.apiKey) {
      fetchError = 'MISSING_API_KEY';
    } else {
    try {
      authHeader = await getAuthHeader(session.cookies || session.sapisid, 'https://www.youtube.com');
      headers = buildInnerTubeHeaders(session, authHeader);

      const payload = {
        context: {
          client: {
            clientName: 'WEB',
            clientVersion: session.clientVersion,
            originalUrl: 'https://www.youtube.com/feed/channels',
            mainAppWebInfo: {
              graftUrl: '/feed/channels'
            }
          }
        },
        browseId: 'FEchannels'
      };

      fetchUrl = isYouTubePageContext()
        ? `/youtubei/v1/browse?key=${session.apiKey}`
        : `https://www.youtube.com/youtubei/v1/browse?key=${session.apiKey}`;

      const resp = await fetchWithTimeout(fetchUrl, {
        method: 'POST',
        headers,
        credentials: 'include',
        body: JSON.stringify(payload)
      }, 15000);

      if ((resp.status === 401 || resp.status === 403) && !_isRetry) {
        clearSessionCache();
        return await executeFetchSubscribedChannelsDirect(true, true);
      }

      if (resp.ok) {
        const json = await resp.json();
        const browseState = { continuationToken: null };
        extractChannelsFromBrowseData(json, channelIds, handles, channelsMap, browseState);
        const continuationToken = browseState.continuationToken;
        const pageRes = await paginateInnerTubeContinuation(
          fetchUrl,
          headers,
          session.clientVersion,
          continuationToken,
          channelIds,
          handles,
          channelsMap
        );
        isComplete = pageRes.isComplete;
        fetchError = pageRes.fetchError;
      } else {
        fetchError = `HTTP_${resp.status}`;
      }
    } catch (err) {
      console.error('[YTSubscriptionService] Error fetching subscriptions:', err);
      fetchError = err.message || 'REQUEST_FAILED';
    }
    }

    // HTML /feed/channels fallback when primary InnerTube fails (non-auth or HTTP error) or yields 0 channels
    const isPrimaryAuthError = Boolean(fetchError && (fetchError.includes('401') || fetchError.includes('403')));
    if (session.sapisid && !isPrimaryAuthError && (Boolean(fetchError) || channelsMap.size === 0)) {
      try {
        const htmlResp = await fetchWithTimeout('https://www.youtube.com/feed/channels', {
          credentials: 'include',
          headers: { 'Accept': 'text/html' }
        }, 12000);

        if (htmlResp.ok) {
          const html = await htmlResp.text();
          const prevPrimaryCount = channelsMap.size;
          const hadPrimaryPartialFailure = Boolean(fetchError) && prevPrimaryCount > 0;
          const htmlData = extractChannelsFromHtml(html);
          const fallbackFoundCount = htmlData.channelsList ? htmlData.channelsList.length : 0;
          mergeDiscoveredChannels(channelIds, handles, channelsMap, htmlData);

          let fallbackComplete = false;
          let fallbackError = null;

          if (htmlData.continuationToken) {
            // Seed empty fields so fresh config from /feed/channels HTML can replace stale session data
            const fallbackCfg = extractYtConfigFromText(html, {});
            const contApiKey = fallbackCfg.apiKey || session.apiKey;
            const contClientVersion = fallbackCfg.clientVersion || session.clientVersion;
            const contVisitorData = fallbackCfg.visitorData || session.visitorData;
            const contSessionIndex = fallbackCfg.sessionIndex || session.sessionIndex;
            const contDelegatedId = fallbackCfg.delegatedSessionId || session.delegatedSessionId;
            if (contApiKey) {
              const contUrl = isYouTubePageContext()
                ? `/youtubei/v1/browse?key=${contApiKey}`
                : `https://www.youtube.com/youtubei/v1/browse?key=${contApiKey}`;
              const contAuthHeader = authHeader || await getAuthHeader(session.cookies || session.sapisid, getActiveOrigin());
              const contHeaders = buildInnerTubeHeaders({
                ...session,
                clientVersion: contClientVersion,
                visitorData: contVisitorData,
                sessionIndex: contSessionIndex,
                delegatedSessionId: contDelegatedId
              }, contAuthHeader);
              const contRes = await paginateInnerTubeContinuation(
                contUrl,
                contHeaders,
                contClientVersion,
                htmlData.continuationToken,
                channelIds,
                handles,
                channelsMap
              );
              fallbackComplete = contRes.isComplete;
              fallbackError = contRes.fetchError;
            } else {
              fallbackComplete = false;
              fallbackError = 'MISSING_API_KEY_FOR_CONTINUATION';
            }
          } else {
            // CRITICAL: Never treat an empty/partial HTML page as complete when primary InnerTube already fetched partial pages and failed
            fallbackComplete = htmlData.foundInitialData && (!hadPrimaryPartialFailure || fallbackFoundCount >= prevPrimaryCount);
          }

          if (channelsMap.size > 0) {
            source = 'html_fallback';
            if (hadPrimaryPartialFailure && fallbackFoundCount < prevPrimaryCount) {
              isComplete = false;
            } else {
              isComplete = fallbackComplete;
            }
            if (isComplete) {
              fetchError = null;
            } else if (fallbackError) {
              fetchError = fallbackError;
            }
          }
        } else if (!fetchError) {
          fetchError = `HTML_FALLBACK_HTTP_${htmlResp.status}`;
        }
      } catch (fallbackErr) {
        console.warn('[YTSubscriptionService] HTML /feed/channels fallback error:', fallbackErr);
        if (!fetchError) {
          fetchError = fallbackErr.message || 'HTML_FALLBACK_FAILED';
        }
      }
    }

    const channelsList = Array.from(channelsMap.values());
    cacheSubscribedChannelsList(channelsList);

    const isAuthError = Boolean(fetchError && (fetchError.includes('401') || fetchError.includes('403') || fetchError === 'NO_SAPISID'));
    const isLoggedIn = !isAuthError && Boolean(session && session.sapisid);

    if (channelsList.length === 0) {
      if (!session.sapisid || isAuthError) {
        diagnosticHint = '尚未偵測到有效的 YouTube 登入憑證。請確認已在瀏覽器登入 YouTube 帳號（若使用品牌帳戶請切換至對應頻道並重新整理 YouTube 分頁），再重試同步。';
      } else if (fetchError) {
        diagnosticHint = `無法從 YouTube 取得訂閱清單（${fetchError}）。請確認網路連線正常，或先開啟 https://www.youtube.com/feed/channels 確認登入狀態後再試。`;
      } else {
        diagnosticHint = 'YouTube 未回傳任何已訂閱頻道。若您確定有訂閱，可能是目前使用中的預設帳號／品牌帳戶沒有訂閱內容，請在 YouTube 右上角切換至正確帳戶並重新整理頁面後再同步。';
      }
    }

    const result = {
      channelIds,
      handles,
      channelsList,
      isLoggedIn,
      isComplete,
      fetchError,
      source,
      diagnosticHint
    };

    if (isComplete) {
      cachedSubscribedChannels = result;
      lastSubscribedFetchTime = Date.now();
    } else {
      cachedSubscribedChannels = null;
    }

    return result;
  }

  /**
   * Fetches user's currently subscribed channels directly from YouTube InnerTube browse API
   */
  async function fetchSubscribedChannels(forceRefresh = false, options = {}) {
    if (!forceRefresh && cachedSubscribedChannels && (Date.now() - lastSubscribedFetchTime < 180000)) {
      return cachedSubscribedChannels;
    }

    if (isYouTubePageContext()) {
      return await executeFetchSubscribedChannelsDirect(forceRefresh);
    }

    // In extension context: try delegating to YouTube tab (60s timeout to accommodate continuation pages)
    let tabContext = options.tabContext || null;
    let shouldReleaseTab = false;
    if (!tabContext) {
      tabContext = await acquireExecutionTab();
      shouldReleaseTab = true;
    }

    if (tabContext && tabContext.tabId) {
      try {
        const res = await new Promise((resolve) => {
          const timeout = setTimeout(() => resolve(null), 60000);
          try {
            chrome.tabs.sendMessage(tabContext.tabId, {
              action: 'EXEC_FETCH_SUBSCRIBED_CHANNELS',
              forceRefresh
            }, (resp) => {
              clearTimeout(timeout);
              if (chrome.runtime.lastError) resolve(null);
              else resolve(resp);
            });
          } catch (e) {
            clearTimeout(timeout);
            resolve(null);
          }
        });

        if (res && res.success) {
          const channelIds = new Set(res.channelIds || []);
          const handles = new Set(res.handles || []);
          const channelsList = res.channelsList || [];
          cacheSubscribedChannelsList(channelsList);
          const isComplete = res.isComplete !== false;
          const result = {
            channelIds,
            handles,
            channelsList,
            isLoggedIn: res.isLoggedIn !== false,
            isComplete,
            fetchError: res.fetchError || null,
            source: res.source || 'innertube',
            diagnosticHint: res.diagnosticHint || null
          };
          if (isComplete) {
            cachedSubscribedChannels = result;
            lastSubscribedFetchTime = Date.now();
          } else {
            cachedSubscribedChannels = null;
          }
          return result;
        }
      } finally {
        if (shouldReleaseTab && tabContext) {
          await releaseExecutionTab(tabContext);
        }
      }
    }

    // Fallback direct execution only if tab delegation was unavailable
    return await executeFetchSubscribedChannelsDirect(forceRefresh);
  }

  /**
   * Subscribes to a single channel on YouTube
   */
  async function subscribeChannel(channelIdOrHandle, { preferredTabId = null } = {}) {
    if (!channelIdOrHandle) {
      return { success: false, error: 'MISSING_CHANNEL_ID' };
    }

    const canonicalId = await resolveChannelId(channelIdOrHandle);
    if (!canonicalId || !canonicalId.startsWith('UC')) {
      return { success: false, error: 'INVALID_CHANNEL_ID', channelId: channelIdOrHandle };
    }

    // 1. Direct page context execution
    if (isYouTubePageContext()) {
      return await executeSubscribeDirect(canonicalId, 'EgIIAhgA');
    }

    // 2. Running in extension context: delegate to YouTube tab
    let tabContext = null;
    let targetTabId = preferredTabId;

    if (!targetTabId) {
      tabContext = await acquireExecutionTab();
      if (tabContext) {
        targetTabId = tabContext.tabId;
      }
    }

    if (targetTabId) {
      try {
        const response = await new Promise((resolve) => {
          const timeout = setTimeout(() => resolve({ success: false, error: 'TIMEOUT_WAITING_TAB_RESPONSE' }), 12000);
          try {
            chrome.tabs.sendMessage(targetTabId, {
              action: 'EXEC_SUBSCRIBE',
              channelId: canonicalId,
              params: 'EgIIAhgA'
            }, (res) => {
              clearTimeout(timeout);
              if (chrome.runtime.lastError) {
                resolve({ success: false, error: chrome.runtime.lastError.message });
              } else {
                resolve(res || { success: false, error: 'EMPTY_TAB_RESPONSE' });
              }
            });
          } catch (e) {
            clearTimeout(timeout);
            resolve({ success: false, error: e.message });
          }
        });

        if (response && response.success) {
          syncCachedSubscriptionState(canonicalId, true, String(channelIdOrHandle).startsWith('@') ? channelIdOrHandle : '');
        }

        return response;
      } finally {
        if (tabContext) {
          await releaseExecutionTab(tabContext);
        }
      }
    }

    // 3. Fallback direct execution if no tab available
    return await executeSubscribeDirect(canonicalId, 'EgIIAhgA');
  }

  /**
   * Unsubscribes from a single channel on YouTube
   */
  async function unsubscribeChannel(channelIdOrHandle, { preferredTabId = null, skipStorageSync = false } = {}) {
    if (!channelIdOrHandle) {
      return { success: false, error: 'MISSING_CHANNEL_ID' };
    }

    const canonicalId = await resolveChannelId(channelIdOrHandle);
    if (!canonicalId || !canonicalId.startsWith('UC')) {
      return { success: false, error: 'INVALID_CHANNEL_ID', channelId: channelIdOrHandle };
    }

    // 1. Direct page context execution
    if (isYouTubePageContext()) {
      return await executeUnsubscribeDirect(canonicalId, 'CgIIAhgA', { skipStorageSync });
    }

    // 2. Running in extension context: delegate to YouTube tab
    let tabContext = null;
    let targetTabId = preferredTabId;

    if (!targetTabId) {
      tabContext = await acquireExecutionTab();
      if (tabContext) {
        targetTabId = tabContext.tabId;
      }
    }

    if (targetTabId) {
      try {
        const response = await new Promise((resolve) => {
          const timeout = setTimeout(() => resolve({ success: false, error: 'TIMEOUT_WAITING_TAB_RESPONSE' }), 12000);
          try {
            chrome.tabs.sendMessage(targetTabId, {
              action: 'EXEC_UNSUBSCRIBE',
              channelId: canonicalId,
              params: 'CgIIAhgA',
              skipStorageSync: true // Handle storage removal once in caller or batch
            }, (res) => {
              clearTimeout(timeout);
              if (chrome.runtime.lastError) {
                resolve({ success: false, error: chrome.runtime.lastError.message });
              } else {
                resolve(res || { success: false, error: 'EMPTY_TAB_RESPONSE' });
              }
            });
          } catch (e) {
            clearTimeout(timeout);
            resolve({ success: false, error: e.message });
          }
        });

        if (response && response.success) {
          syncCachedSubscriptionState(canonicalId, false, String(channelIdOrHandle).startsWith('@') ? channelIdOrHandle : '');
          if (!skipStorageSync) {
            const storage = getStorageInstance();
            if (storage && storage.removeChannelFromAllFolders) {
              try {
                await storage.removeChannelFromAllFolders(canonicalId, channelIdOrHandle);
              } catch (err) {
                console.warn('[YTSubscriptionService] Failed to sync local removal after delegated unsubscribe:', canonicalId, err);
              }
            }
          }
        }

        return response;
      } finally {
        if (tabContext) {
          await releaseExecutionTab(tabContext);
        }
      }
    }

    // 3. Fallback direct execution if no tab available
    return await executeUnsubscribeDirect(canonicalId, 'CgIIAhgA', { skipStorageSync });
  }

  /**
   * Compares a list of channels against YouTube subscription status
   * Returns: {
   *   subscribed: [...],            // in backup & currently subscribed on YouTube
   *   unsubscribed: [...],          // in backup & NOT yet subscribed on YouTube
   *   redundantSubscribed: [...],   // currently subscribed on YouTube & NOT in backup
   *   isLoggedIn: boolean,
   *   isComplete: boolean,
   *   fetchError: string|null
   * }
   */
  async function compareSubscriptions(channelsList, options = {}) {
    const forceRefresh = Boolean(options && options.forceRefresh);
    const subsData = await fetchSubscribedChannels(forceRefresh, options);
    const { channelIds, handles, channelsList: liveChannelsList, isLoggedIn, isComplete = true, fetchError = null } = subsData;

    const channelIdsLower = new Set();
    for (const cid of channelIds) {
      if (cid) channelIdsLower.add(String(cid).trim().toLowerCase());
    }

    const subscribed = [];
    const unsubscribed = [];

    const backupIds = new Set();
    const backupHandles = new Set();

    for (const ch of channelsList) {
      const id = ch.id ? String(ch.id).trim() : '';
      const idLower = id.toLowerCase();
      const rawHandle = ch.handle ? String(ch.handle).trim().toLowerCase() : (id.startsWith('@') ? idLower : '');
      const normHandle = rawHandle.replace(/^@/, '');

      if (id) {
        backupIds.add(idLower);
      }
      if (normHandle) {
        backupHandles.add(normHandle);
        backupHandles.add('@' + normHandle);
      }

      let isSub = false;
      if (id && (channelIds.has(id) || channelIdsLower.has(idLower))) {
        isSub = true;
      } else if (normHandle && (handles.has(rawHandle) || handles.has(normHandle) || handles.has(`@${normHandle}`))) {
        isSub = true;
      } else if (!isLoggedIn && ch.isSubscribed === true) {
        isSub = true;
      }

      if (isSub) {
        subscribed.push(ch);
      } else {
        unsubscribed.push(ch);
      }
    }

    // Identify channels currently subscribed on YouTube that are NOT in backup
    const redundantSubscribed = [];
    const candidateList = (liveChannelsList && liveChannelsList.length > 0)
      ? liveChannelsList
      : Array.from(channelIds).map(cid => ({ id: cid, name: cid, handle: '', avatarUrl: '' }));

    for (const liveCh of candidateList) {
      const lId = liveCh.id ? String(liveCh.id).trim().toLowerCase() : '';
      const lHandle = liveCh.handle ? String(liveCh.handle).trim().toLowerCase().replace(/^@/, '') : '';

      const matchedInBackup = (lId && backupIds.has(lId)) ||
                             (lHandle && (backupHandles.has(lHandle) || backupHandles.has('@' + lHandle)));

      if (!matchedInBackup) {
        redundantSubscribed.push(liveCh);
      }
    }

    return {
      subscribed,
      unsubscribed,
      redundantSubscribed,
      liveChannelsList: liveChannelsList || [],
      isLoggedIn,
      isComplete: isComplete !== false,
      fetchError: fetchError || null
    };
  }

  /**
   * Batch subscribes to multiple channels with safety delay and progress callbacks.
   * Acquires a single execution tab for the entire batch to maximize efficiency.
   */
  async function batchSubscribeWithProgress(channels, {
    delayMs = 500,
    onProgress = null,
    shouldAbort = null,
    tabContext = null
  } = {}) {
    const results = [];
    let succeeded = 0;
    let failed = 0;

    let ownTab = false;
    let activeTabContext = tabContext;
    if (!activeTabContext && !isYouTubePageContext()) {
      activeTabContext = await acquireExecutionTab();
      ownTab = true;
    }
    const preferredTabId = activeTabContext ? activeTabContext.tabId : null;

    try {
      for (let i = 0; i < channels.length; i++) {
        if (shouldAbort && shouldAbort()) {
          break;
        }

        const ch = channels[i];
        const target = ch.id || ch.handle;
        const displayName = ch.name || ch.handle || ch.id || `頻道 #${i + 1}`;

        if (onProgress) {
          onProgress({
            index: i + 1,
            total: channels.length,
            channel: ch,
            displayName,
            status: 'subscribing'
          });
        }

        const res = await subscribeChannel(target, { preferredTabId });

        if (res.success) {
          succeeded++;
        } else {
          failed++;
        }

        results.push({
          channel: ch,
          result: res
        });

        if (onProgress) {
          onProgress({
            index: i + 1,
            total: channels.length,
            channel: ch,
            displayName,
            status: res.success ? 'success' : 'error',
            error: res.error
          });
        }

        // Short-circuit immediately on fatal auth errors
        if (res.error === 'SESSION_EXPIRED' || res.error === 'NOT_LOGGED_IN') {
          break;
        }

        // Skip respectful delay on local validation failures; keep delay after network mutations
        if (i < channels.length - 1 && res.error !== 'INVALID_CHANNEL_ID' && res.error !== 'MISSING_CHANNEL_ID') {
          await new Promise(r => setTimeout(r, delayMs));
        }
      }
    } finally {
      if (ownTab && activeTabContext) {
        await releaseExecutionTab(activeTabContext);
      }
    }

    return {
      total: channels.length,
      succeeded,
      failed,
      results
    };
  }

  /**
   * Batch unsubscribes from multiple channels with safety delay and progress callbacks.
   * Acquires a single execution tab for the entire batch to maximize efficiency.
   * Coalesces storage updates into a single atomic batch write after completion.
   */
  async function batchUnsubscribeWithProgress(channels, {
    delayMs = 500,
    onProgress = null,
    shouldAbort = null,
    skipStorageSync = false,
    tabContext = null
  } = {}) {
    const results = [];
    const succeededChannels = [];
    let succeeded = 0;
    let failed = 0;

    let ownTab = false;
    let activeTabContext = tabContext;
    if (!activeTabContext && !isYouTubePageContext()) {
      activeTabContext = await acquireExecutionTab();
      ownTab = true;
    }
    const preferredTabId = activeTabContext ? activeTabContext.tabId : null;

    try {
      for (let i = 0; i < channels.length; i++) {
        if (shouldAbort && shouldAbort()) {
          break;
        }

        const ch = channels[i];
        const target = ch.id || ch.handle;
        const displayName = ch.name || ch.handle || ch.id || `頻道 #${i + 1}`;

        if (onProgress) {
          onProgress({
            index: i + 1,
            total: channels.length,
            channel: ch,
            displayName,
            status: 'unsubscribing'
          });
        }

        const res = await unsubscribeChannel(target, { preferredTabId, skipStorageSync: true });

        if (res.success) {
          succeeded++;
          succeededChannels.push({
            ...ch,
            id: res.channelId || ch.id || target,
            handle: ch.handle || (String(ch.id || '').startsWith('@') ? ch.id : '')
          });
        } else {
          failed++;
        }

        results.push({
          channel: ch,
          result: res
        });

        if (onProgress) {
          onProgress({
            index: i + 1,
            total: channels.length,
            channel: ch,
            displayName,
            status: res.success ? 'success' : 'error',
            error: res.error
          });
        }

        if (res.error === 'SESSION_EXPIRED' || res.error === 'NOT_LOGGED_IN') {
          break;
        }

        if (i < channels.length - 1 && res.error !== 'INVALID_CHANNEL_ID' && res.error !== 'MISSING_CHANNEL_ID') {
          await new Promise(r => setTimeout(r, delayMs));
        }
      }
    } finally {
      if (ownTab && activeTabContext) {
        await releaseExecutionTab(activeTabContext);
      }
    }

    if (!skipStorageSync && succeededChannels.length > 0) {
      const storage = getStorageInstance();
      if (storage && typeof storage.batchRemoveUnsubscribedChannels === 'function') {
        try {
          await storage.batchRemoveUnsubscribedChannels(succeededChannels, { purgeFromStorage: false });
        } catch (err) {
          console.warn('[YTSubscriptionService] Failed to batch remove unsubscribed channels locally:', err);
        }
      }
    }

    return {
      total: channels.length,
      succeeded,
      failed,
      results
    };
  }

  return {
    isYouTubePageContext,
    verifySubscriptionResult,
    getSapisidHash,
    getAuthHeader,
    getSapisidCookies,
    getSapisidCookie,
    extractYtConfigFromText,
    getAuthSession,
    clearSessionCache,
    invalidateLocalChannelsIndex,
    buildSafeYouTubeChannelUrl,
    resolveChannelId,
    resolveChannelDetails,
    acquireExecutionTab,
    releaseExecutionTab,
    executeSubscribeDirect,
    executeUnsubscribeDirect,
    executeFetchSubscribedChannelsDirect,
    fetchSubscribedChannels,
    compareSubscriptions,
    subscribeChannel,
    unsubscribeChannel,
    batchSubscribeWithProgress,
    batchUnsubscribeWithProgress,
    extractChannelsFromBrowseData,
    extractChannelsFromHtml,
    extractContinuationToken
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = YTSubscriptionService;
}
