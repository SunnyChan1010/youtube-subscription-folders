/**
 * Regression Test Suite: Security, Stability, Performance & Architecture Hardening
 * Verifies all Critical, High, Medium, and Low audit fixes.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { performance } = require('perf_hooks');

const rootDir = path.resolve(__dirname, '..');
const initData = require(path.join(rootDir, 'scripts', 'initial_data.js'));
const { YTFolderUtils, YT_DEFAULT_AVATAR } = initData;

// Setup global context for storage.js and youtube_api.js
global.YT_INITIAL_DATA = initData.YT_INITIAL_DATA;
global.YT_DEFAULT_AVATAR = YT_DEFAULT_AVATAR;
global.YTFolderUtils = YTFolderUtils;
global.isSystemActionTitle = initData.isSystemActionTitle;

let mockLocal = {};
let mockSync = {};
let simulatedLocalSetError = null;
let simulatedSyncSetError = null;
let lastSyncRemovedKeys = [];

global.chrome = {
  runtime: {
    id: 'test-ext-id',
    lastError: null,
    sendMessage: () => Promise.resolve()
  },
  storage: {
    local: {
      get: (keys, cb) => {
        global.chrome.runtime.lastError = null;
        const out = {};
        const arr = Array.isArray(keys) ? keys : (typeof keys === 'string' ? [keys] : Object.keys(mockLocal));
        for (const k of arr) {
          if (Object.prototype.hasOwnProperty.call(mockLocal, k)) out[k] = mockLocal[k];
        }
        cb(out);
      },
      set: (items, cb) => {
        if (simulatedLocalSetError) {
          global.chrome.runtime.lastError = { message: simulatedLocalSetError };
          cb();
          global.chrome.runtime.lastError = null;
          return;
        }
        global.chrome.runtime.lastError = null;
        Object.assign(mockLocal, items);
        cb();
      }
    },
    sync: {
      get: (keys, cb) => {
        global.chrome.runtime.lastError = null;
        const out = {};
        const arr = Array.isArray(keys) ? keys : (typeof keys === 'string' ? [keys] : Object.keys(mockSync));
        for (const k of arr) {
          if (Object.prototype.hasOwnProperty.call(mockSync, k)) out[k] = mockSync[k];
        }
        cb(out);
      },
      set: (items, cb) => {
        if (simulatedSyncSetError) {
          global.chrome.runtime.lastError = { message: simulatedSyncSetError };
          cb();
          global.chrome.runtime.lastError = null;
          return;
        }
        global.chrome.runtime.lastError = null;
        Object.assign(mockSync, items);
        cb();
      },
      remove: (keys, cb) => {
        const arr = Array.isArray(keys) ? keys : [keys];
        lastSyncRemovedKeys.push(...arr);
        for (const k of arr) delete mockSync[k];
        global.chrome.runtime.lastError = null;
        cb();
      }
    }
  }
};

const YTFolderStorage = require(path.join(rootDir, 'scripts', 'storage.js'));
const YTSubscriptionService = require(path.join(rootDir, 'scripts', 'youtube_api.js'));

async function runTests() {
  console.log('🔒 Starting Audit Hardening Regression Tests...\n');

  // -------------------------------------------------------------------------
  // [Critical-1] ReDoS Bypass Protection (Token/Stack State Machine)
  // -------------------------------------------------------------------------
  console.log('▶ [Critical-1] ReDoS bypass patterns rejected in < 5ms:');
  const evilPatterns = [
    '((a+))+',
    '(?:(a+))+',
    '(a|aa)+$',
    '(a|a)+$',
    '(a{1,5}b)+',
    '\\w+\\w+\\w+\\w+\\w+!',
    '(a)\\1+',
    '(?=a+)a+'
  ];
  for (const pat of evilPatterns) {
    assert.strictEqual(YTFolderUtils.isSafeRegexPattern(pat, 'i'), false, `YTFolderUtils must reject ReDoS pattern: ${pat}`);
    assert.strictEqual(YTFolderStorage.isSafeRegexPattern(pat, 'i'), false, `YTFolderStorage must reject ReDoS pattern: ${pat}`);
  }
  const t0 = performance.now();
  const res = YTFolderStorage.matchesAutoKeywords(
    { name: 'a'.repeat(40) + '!' },
    evilPatterns.map(p => `/${p}/i`)
  );
  const elapsed = performance.now() - t0;
  assert.strictEqual(res, false, 'All evil ReDoS patterns must evaluate to false');
  assert(elapsed < 10, `ReDoS evaluation must finish in < 10ms (took ${elapsed.toFixed(2)}ms)`);

  // Ensure legitimate patterns still pass
  assert.strictEqual(YTFolderUtils.isSafeRegexPattern('^(tech|ai)\\b', 'i'), true, 'Legitimate alternation without outer quantifier must pass');
  assert.strictEqual(YTFolderUtils.isSafeRegexPattern('gaming|esports', 'i'), true, 'Simple alternation must pass');
  console.log(`  ✅ Critical-1 Passed (${elapsed.toFixed(2)}ms)`);

  // -------------------------------------------------------------------------
  // [Critical-2] chrome.storage.sync UTF-8 CJK Chunking & Atomic Write Order
  // -------------------------------------------------------------------------
  console.log('▶ [Critical-2] UTF-8 CJK/Emoji sync chunking < 8192 bytes & atomic failure safety:');
  mockLocal = { yt_initialized: true, yt_channels: {}, yt_settings: { ...YTFolderStorage.DEFAULT_SETTINGS } };
  mockSync = {};
  const cjkFolders = [];
  for (let i = 0; i < 12; i++) {
    cjkFolders.push({
      id: `folder_zh_${i}`,
      name: `繁體中文分類測試資料夾名稱_${i}_🎬🔥`,
      icon: '🎬',
      color: '#2196f3',
      description: '這是一段包含繁體中文與 Emoji 的長描述用來驗證 UTF-8 位元組分片上限不會超過 Chrome 配額🚀',
      autoKeywords: Array.from({ length: 20 }, (_, k) => `中文關鍵字測試_${i}_${k}`),
      channels: Array.from({ length: 15 }, (_, c) => `UC_CJK_${i}_${c}_1234567890`)
    });
  }
  await YTFolderStorage.setStorage({ yt_folders: cjkFolders });
  const uploadCjk = await YTFolderStorage.syncWithCloud('upload');
  assert.strictEqual(uploadCjk.success, true, 'CJK heavy upload must succeed');
  assert(mockSync.yt_sync_meta.chunks >= 2, 'CJK heavy payload must split into multiple UTF-8 chunks');
  assert.strictEqual(mockSync.yt_folders_sync_skeleton, undefined, 'Legacy duplicate key must not be written');

  for (const [k, v] of Object.entries(mockSync)) {
    const itemBytes = Buffer.byteLength(JSON.stringify({ [k]: v }), 'utf8');
    assert(itemBytes < 8192, `Sync item ${k} (${itemBytes} UTF-8 bytes) exceeded Chrome 8192-byte quota!`);
  }

  // Simulate set() failure when shrinking: existing chunks must NOT be deleted before set() succeeds
  const snapshotBeforeFailure = JSON.parse(JSON.stringify(mockSync));
  lastSyncRemovedKeys = [];
  await YTFolderStorage.setStorage({ yt_folders: [{ id: 'tiny', name: 'Tiny', icon: '📁', color: '#2196f3', channels: ['UC_TINY'] }] });
  simulatedSyncSetError = 'QUOTA_BYTES_PER_ITEM quota exceeded';
  const failedUpload = await YTFolderStorage.syncWithCloud('upload');
  simulatedSyncSetError = null;
  assert.strictEqual(failedUpload.success, false, 'Simulated sync.set failure must return success: false');
  assert.deepStrictEqual(lastSyncRemovedKeys, [], 'Obsolete chunks must NOT be removed when sync.set fails');
  assert.deepStrictEqual(mockSync, snapshotBeforeFailure, 'Existing cloud backup must remain completely intact after failed upload');
  console.log('  ✅ Critical-2 Passed');

  // -------------------------------------------------------------------------
  // [High-1] Web Locks Cross-Context Mutex & Storage lastError Propagation
  // -------------------------------------------------------------------------
  console.log('▶ [High-1] Web Locks API integration & chrome.runtime.lastError rejection:');
  let webLockCalls = 0;
  const origNavigator = global.navigator;
  Object.defineProperty(global, 'navigator', {
    value: {
      locks: {
        request: async (name, opts, cb) => {
          assert.strictEqual(name, 'yt_folders_storage_lock');
          assert.strictEqual(opts.mode, 'exclusive');
          webLockCalls++;
          return await cb();
        }
      }
    },
    configurable: true
  });
  await YTFolderStorage.addFolder({ name: 'WebLock Test' });
  assert(webLockCalls >= 1, 'withStorageLock must acquire navigator.locks exclusive lock when available');
  Object.defineProperty(global, 'navigator', { value: origNavigator, configurable: true });

  simulatedLocalSetError = 'QUOTA_BYTES quota exceeded';
  let caughtWriteErr = null;
  try {
    await YTFolderStorage.setFolders([]);
  } catch (err) {
    caughtWriteErr = err;
  } finally {
    simulatedLocalSetError = null;
  }
  assert(caughtWriteErr && caughtWriteErr.message.includes('STORAGE_SET_FAILED'), 'setRaw must reject when chrome.runtime.lastError is set');
  console.log('  ✅ High-1 Passed');

  // -------------------------------------------------------------------------
  // [High-2] sanitizeUrl Backslash Open Redirect & sanitizeAvatarUrl SVG Cap
  // -------------------------------------------------------------------------
  console.log('▶ [High-2] sanitizeUrl backslash blocking & sanitizeAvatarUrl strict SVG/length guard:');
  assert.strictEqual(YTFolderUtils.sanitizeUrl('/\\evil.com'), '#', 'Must block /\\evil.com protocol-relative open redirect');
  assert.strictEqual(YTFolderUtils.sanitizeUrl('\\\\evil.com'), '#', 'Must block \\\\evil.com');
  assert.strictEqual(YTFolderUtils.sanitizeUrl('/foo\\bar'), '#', 'Must block backslash in relative URL');
  assert.strictEqual(YTFolderUtils.sanitizeUrl('https://user:pass@www.youtube.com/@x'), '#', 'Must block credentials in URL');
  assert.strictEqual(YTFolderUtils.sanitizeUrl('/@valid_handle'), '/@valid_handle', 'Valid relative handle must pass');

  assert.strictEqual(YTFolderUtils.sanitizeAvatarUrl('data:image/svg+xml;base64,PHN2Zz48c2NyaXB0PmFsZXJ0KDEpPC9zY3JpcHQ+PC9zdmc+'), '', 'Arbitrary SVG data URI must be rejected');
  assert.strictEqual(YTFolderStorage.sanitizeAvatarUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='), '', 'storage.sanitizeAvatarUrl must reject non-default SVG data URI');
  assert.strictEqual(YTFolderUtils.sanitizeAvatarUrl(YT_DEFAULT_AVATAR), YT_DEFAULT_AVATAR, 'Built-in YT_DEFAULT_AVATAR must remain allowed');
  assert.strictEqual(YTFolderUtils.sanitizeAvatarUrl('https://yt3.ggpht.com/' + 'a'.repeat(2100)), '', 'Oversized >2048 avatar URL must be rejected');
  console.log('  ✅ High-2 Passed');

  // -------------------------------------------------------------------------
  // [High-3 & Medium-1 & Low-1] Manifest Least-Privilege, Hostname Check, Polling Guard
  // -------------------------------------------------------------------------
  console.log('▶ [High-3 / Medium-1 / Low-1] Manifest permissions, hostname validation & polling guard:');
  const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, 'manifest.json'), 'utf8'));
  assert(!manifest.permissions.includes('tabs'), 'manifest.json must not request broad "tabs" permission');

  const origWindow = global.window;
  global.window = { location: { hostname: 'evil-youtube.com' } };
  assert.strictEqual(YTSubscriptionService.isYouTubePageContext(), false, 'evil-youtube.com must NOT match isYouTubePageContext');
  global.window = { location: { hostname: 'www.youtube.com' } };
  assert.strictEqual(YTSubscriptionService.isYouTubePageContext(), true, 'www.youtube.com must match isYouTubePageContext');
  global.window = origWindow;

  const contentSrc = fs.readFileSync(path.join(rootDir, 'scripts', 'content.js'), 'utf8');
  assert(!/setInterval\s*\([\s\S]{0,120}runPeriodicDomCheck/.test(contentSrc), 'content.js must not run unconditional setInterval polling for runPeriodicDomCheck');
  assert(contentSrc.includes('CANONICAL_CHANNEL_ID_RE'), 'content.js IPC must validate canonical channel IDs');
  assert(contentSrc.includes('loggedIn'), 'content.js GET_YT_CONFIG must extract and return loggedIn');

  const optionsSrc = fs.readFileSync(path.join(rootDir, 'options', 'options.js'), 'utf8');
  assert(optionsSrc.includes('rel="noopener noreferrer"'), 'options.js external target="_blank" link must include rel="noopener noreferrer"');
  console.log('  ✅ High-3 / Medium-1 / Low-1 Passed');

  console.log('\n🎉 ALL AUDIT HARDENING REGRESSION TESTS PASSED 100%! 🎉');
}

runTests().catch(err => {
  console.error('❌ Audit hardening test failed:', err);
  process.exit(1);
});
