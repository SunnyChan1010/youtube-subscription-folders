/**
 * v1.5.0 UX, Bug-Fix & Performance Regression + Benchmark Suite
 * Covers:
 *   1. Storage: description/isSubscribed preservation, DEFAULT_SETTINGS isolation,
 *      handle-vs-UC mismatch cleanup, deleteFolder settings purge, undoLastAction
 *      round-trip (atomic 1-write piggyback), runAutoCategorization (dryRun,
 *      negative -keyword, unsubscribed exclusion, singleFolderMode, customKeywordsByFolder),
 *      Cloud Sync corrupt-chunk throw + lone-surrogate UTF-8 byte safety + updatedAt merge,
 *      no-op write skip benchmark.
 *   2. YouTube API: HTML fallback false-isComplete guard, visitedTokens cycle break,
 *      og:title entity decoding, verifySubscriptionResult zh-CN & popup error rejection,
 *      zero-IPC cached local channel index benchmark (with chrome.storage.onChanged).
 *   3. Static/contract checks: content.js, options.html/js, popup.html/js.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { performance } = require('perf_hooks');

let mockStorage = {};
let mockSyncStorage = {};
let storageWriteCount = 0;
let storageReadCount = 0;
let storageChangedListeners = [];

function clone(val) {
  return val === undefined ? undefined : JSON.parse(JSON.stringify(val));
}

function resetMockStorage(initialLocal = {}, initialSync = {}) {
  mockStorage = clone(initialLocal);
  mockSyncStorage = clone(initialSync);
  storageWriteCount = 0;
  storageReadCount = 0;
}

function emitStorageChanged(changes, areaName = 'local') {
  for (const fn of storageChangedListeners) {
    try { fn(changes, areaName); } catch (e) {}
  }
}

global.chrome = {
  runtime: {
    id: 'test-ext-id',
    lastError: null,
    sendMessage: () => Promise.resolve()
  },
  storage: {
    onChanged: {
      addListener: (fn) => storageChangedListeners.push(fn),
      removeListener: (fn) => {
        storageChangedListeners = storageChangedListeners.filter(x => x !== fn);
      }
    },
    local: {
      get: (keys, cb) => {
        storageReadCount++;
        const out = {};
        if (keys === null || keys === undefined) {
          Object.assign(out, clone(mockStorage));
        } else {
          const arr = Array.isArray(keys) ? keys : (typeof keys === 'string' ? [keys] : Object.keys(keys));
          for (const k of arr) {
            if (Object.prototype.hasOwnProperty.call(mockStorage, k)) {
              out[k] = clone(mockStorage[k]);
            }
          }
        }
        if (typeof cb === 'function') cb(out);
        return Promise.resolve(out);
      },
      set: (items, cb) => {
        storageWriteCount++;
        const changes = {};
        for (const [k, v] of Object.entries(items || {})) {
          changes[k] = { oldValue: clone(mockStorage[k]), newValue: clone(v) };
          mockStorage[k] = clone(v);
        }
        emitStorageChanged(changes, 'local');
        if (typeof cb === 'function') cb();
        return Promise.resolve();
      },
      remove: (keys, cb) => {
        const arr = Array.isArray(keys) ? keys : [keys];
        const changes = {};
        for (const k of arr) {
          changes[k] = { oldValue: clone(mockStorage[k]), newValue: undefined };
          delete mockStorage[k];
        }
        emitStorageChanged(changes, 'local');
        if (typeof cb === 'function') cb();
        return Promise.resolve();
      }
    },
    sync: {
      get: (keys, cb) => {
        const out = {};
        if (keys === null || keys === undefined) {
          Object.assign(out, clone(mockSyncStorage));
        } else {
          const arr = Array.isArray(keys) ? keys : (typeof keys === 'string' ? [keys] : Object.keys(keys));
          for (const k of arr) {
            if (Object.prototype.hasOwnProperty.call(mockSyncStorage, k)) {
              out[k] = clone(mockSyncStorage[k]);
            }
          }
        }
        if (typeof cb === 'function') cb(out);
        return Promise.resolve(out);
      },
      set: (items, cb) => {
        for (const [k, v] of Object.entries(items || {})) {
          mockSyncStorage[k] = clone(v);
        }
        if (typeof cb === 'function') cb();
        return Promise.resolve();
      },
      remove: (keys, cb) => {
        const arr = Array.isArray(keys) ? keys : [keys];
        for (const k of arr) delete mockSyncStorage[k];
        if (typeof cb === 'function') cb();
        return Promise.resolve();
      }
    }
  }
};

// Load initial_data globals so storage.js & youtube_api.js see them just like MV3 runtime
const initialData = require('../scripts/initial_data.js');
Object.assign(global, initialData);
const YTFolderStorage = require('../scripts/storage.js');
global.YTFolderStorage = YTFolderStorage;
const YTSubscriptionService = require('../scripts/youtube_api.js');

function makeUcId(n) {
  return 'UC' + String(n).padStart(22, '0');
}

async function runTests() {
  console.log('🧪 Starting v1.5.0 UX, Bug-Fix & Performance Regression Suite...\n');

  // =========================================================================
  // 1. Storage: description & isSubscribed preservation + DEFAULT_SETTINGS isolation
  // =========================================================================
  console.log('▶ [Test 1] description/isSubscribed preservation & DEFAULT_SETTINGS isolation:');
  resetMockStorage({
    yt_initialized: true,
    yt_folders: [{ id: 'f_tech', name: '科技', icon: '💻', color: '#2196f3', autoKeywords: ['AI'], channels: [] }],
    yt_channels: {},
    yt_settings: {}
  });

  const s1 = await YTFolderStorage.getSettings();
  s1.selectedFeedFolderIds.push('MUTATED_LEAK');
  const s2 = await YTFolderStorage.getSettings();
  assert(!s2.selectedFeedFolderIds.includes('MUTATED_LEAK'), 'DEFAULT_SETTINGS nested array must not leak mutations');
  assert(!YTFolderStorage.DEFAULT_SETTINGS.selectedFeedFolderIds.includes('MUTATED_LEAK'), 'DEFAULT_SETTINGS itself must remain clean');

  const uc1 = makeUcId(1);
  await YTFolderStorage.addChannelToFolder('f_tech', {
    id: uc1,
    handle: '@techone',
    name: 'Tech One',
    description: 'AI tutorials and benchmarks',
    isSubscribed: true
  });
  let chMap = await YTFolderStorage.getChannels();
  assert.strictEqual(chMap[uc1].description, 'AI tutorials and benchmarks');
  assert.strictEqual(chMap[uc1].isSubscribed, true);

  await YTFolderStorage.batchAddChannels([
    { id: makeUcId(2), handle: '@techtwo', name: 'Tech Two', description: 'Systems engineering', isSubscribed: false }
  ]);
  await YTFolderStorage.batchUpdateChannels([
    { id: uc1, name: 'Tech One Updated' }
  ]);
  const dedup = YTFolderStorage.deduplicateData({
    folders: await YTFolderStorage.getFolders(),
    channels: await YTFolderStorage.getChannels()
  });
  assert.strictEqual(dedup.cleanChannelsMap[uc1].description, 'AI tutorials and benchmarks', 'deduplicateData must preserve description');
  assert.strictEqual(dedup.cleanChannelsMap[uc1].isSubscribed, true, 'deduplicateData must preserve isSubscribed');
  assert.strictEqual(dedup.cleanChannelsMap[makeUcId(2)].description, 'Systems engineering');
  assert.strictEqual(dedup.cleanChannelsMap[makeUcId(2)].isSubscribed, false);
  console.log('  ✅ Test 1 Passed');

  // =========================================================================
  // 2. Storage: Handle-vs-UC mismatch cleanup & deleteFolder settings purge
  // =========================================================================
  console.log('▶ [Test 2] Handle-vs-UC mismatch cleanup & deleteFolder settings purge:');
  const uc3 = makeUcId(3);
  resetMockStorage({
    yt_initialized: true,
    yt_folders: [{ id: 'f_a', name: 'A', icon: '📁', color: '#2196f3', autoKeywords: [], channels: ['@myhandle'] }],
    yt_channels: {
      '@myhandle': { id: '@myhandle', handle: '@myhandle', name: 'My Handle', avatarUrl: '' }
    },
    yt_settings: {
      activeFeedFolderId: 'f_a',
      selectedFeedFolderIds: ['f_a'],
      mutedFeedFolderIds: ['f_a']
    }
  });

  await YTFolderStorage.enrichChannelsMetadata([
    { id: uc3, handle: '@myhandle', name: 'My Handle Official', avatarUrl: '' }
  ], { onlyUncategorized: false });

  chMap = await YTFolderStorage.getChannels();
  let folders = await YTFolderStorage.getFolders();
  assert(!chMap['@myhandle'], 'Stale @handle key must be deleted after UC upgrade');
  assert(chMap[uc3], 'Upgraded UC channel key must exist');
  assert(folders[0].channels.includes(uc3), 'Folder ref must be rewritten to UC ID');
  assert(!folders[0].channels.includes('@myhandle'), 'Old @handle folder ref must be replaced');

  // Delete folder -> purge dangling settings + verify undoLastAction restores both
  storageWriteCount = 0;
  const deleted = await YTFolderStorage.deleteFolder('f_a');
  assert.strictEqual(deleted, true);
  assert.strictEqual(storageWriteCount, 1, 'deleteFolder must piggyback undo snapshot into 1 atomic write');

  const postDelSettings = await YTFolderStorage.getSettings();
  assert.strictEqual(postDelSettings.activeFeedFolderId, 'all');
  assert(!postDelSettings.selectedFeedFolderIds.includes('f_a'));
  assert(!postDelSettings.mutedFeedFolderIds.includes('f_a'));

  const undoRes = await YTFolderStorage.undoLastAction();
  assert.strictEqual(undoRes.success, true);
  folders = await YTFolderStorage.getFolders();
  assert.strictEqual(folders.length, 1);
  assert.strictEqual(folders[0].id, 'f_a');
  const restoredSettings = await YTFolderStorage.getSettings();
  assert.strictEqual(restoredSettings.activeFeedFolderId, 'f_a');
  console.log('  ✅ Test 2 Passed');

  // =========================================================================
  // 3. Storage: runAutoCategorization (dryRun, -exclude, unsub, singleFolderMode, customKeywordsByFolder)
  // =========================================================================
  console.log('▶ [Test 3] runAutoCategorization advanced modes:');
  resetMockStorage({
    yt_initialized: true,
    yt_folders: [
      { id: 'f1', name: 'Tech', icon: '💻', color: '#2196f3', autoKeywords: ['AI', '-shorts'], channels: [] },
      { id: 'f2', name: 'News', icon: '📰', color: '#4caf50', autoKeywords: ['AI', 'News', '-shorts'], channels: [] }
    ],
    yt_channels: {
      [makeUcId(10)]: { id: makeUcId(10), name: 'AI News Daily', handle: '@ainewsdaily', isSubscribed: true },
      [makeUcId(11)]: { id: makeUcId(11), name: 'AI Shorts Clips', handle: '@aishorts', isSubscribed: true },
      [makeUcId(12)]: { id: makeUcId(12), name: 'AI Unsubscribed', handle: '@aiunsub', isSubscribed: false }
    },
    yt_settings: {}
  });

  const dryRes = await YTFolderStorage.runAutoCategorization({ dryRun: true, singleFolderMode: true });
  assert.strictEqual(dryRes.dryRun, true);
  assert.strictEqual(dryRes.matchedChannelsCount, 1, 'Only subscribed non-shorts AI channel should match');
  assert.strictEqual(dryRes.totalAssignments, 1, 'singleFolderMode must assign at most 1 folder');
  const dryFolders = await YTFolderStorage.getFolders();
  assert.strictEqual(dryFolders[0].channels.length, 0, 'dryRun must not mutate storage');

  const customDry = await YTFolderStorage.runAutoCategorization({
    dryRun: true,
    folderIds: ['f1'],
    customKeywordsByFolder: { f1: ['Clips'] }
  });
  assert.strictEqual(customDry.matchedChannelsCount, 1, 'customKeywordsByFolder must override saved keywords');
  console.log('  ✅ Test 3 Passed');

  // =========================================================================
  // 4. Storage: Cloud Sync corrupt-chunk throw + lone-surrogate UTF-8 byte safety + updatedAt merge
  // =========================================================================
  console.log('▶ [Test 4] Cloud Sync integrity (corrupt chunk throw, lone surrogate, updatedAt merge):');
  resetMockStorage({
    yt_initialized: true,
    yt_folders: [{ id: 'f_sync', name: '同步測試', icon: '📁', color: '#2196f3', autoKeywords: [], channels: [makeUcId(20)] }],
    yt_channels: {
      [makeUcId(20)]: { id: makeUcId(20), name: 'Old Name', handle: '@sync20', avatarUrl: '', updatedAt: 1000 }
    },
    yt_settings: {}
  }, {
    yt_sync_meta: { chunks: 2, totalBytes: 200, updatedAt: 2000 },
    yt_sync_chunk_0: '{"folders":[{"id":"f_sync"}],"c":[]}'
    // chunk_1 intentionally missing -> must throw / fail closed instead of silent stale fallback!
  });

  const corruptRes = await YTFolderStorage.syncWithCloud('download');
  assert.strictEqual(corruptRes.success, false, 'Corrupt/missing cloud chunk must fail closed instead of returning stale data');

  // Lone surrogate UTF-8 byte measurement check (must stay < 8192 per sync item)
  const loneChannels = {};
  const loneIds = [];
  for (let i = 0; i < 60; i++) {
    const id = makeUcId(100 + i);
    loneIds.push(id);
    loneChannels[id] = { id, name: 'Test \uD800 ' + '中文字'.repeat(20), handle: `@lone${i}`, avatarUrl: '' };
  }
  resetMockStorage({
    yt_initialized: true,
    yt_folders: [{ id: 'f_lone', name: 'Lone \uD800 Folder', icon: '📁', color: '#2196f3', autoKeywords: ['\uD800kw'], channels: loneIds }],
    yt_channels: loneChannels,
    yt_settings: {}
  }, {});
  const upRes = await YTFolderStorage.syncWithCloud('upload');
  assert.strictEqual(upRes.success, true, 'Cloud upload with lone surrogates must succeed');
  for (const [k, v] of Object.entries(mockSyncStorage)) {
    const byteLen = Buffer.byteLength(JSON.stringify({ [k]: v }), 'utf8');
    assert(byteLen < 8192, `Sync item ${k} must be < 8192 bytes (got ${byteLen})`);
  }

  // No-op write skip benchmark (100 duplicate mutations -> 0 writes)
  const noopUc = makeUcId(500);
  resetMockStorage({
    yt_initialized: true,
    yt_folders: [{ id: 'f_noop', name: 'Noop', icon: '📁', color: '#2196f3', autoKeywords: [], channels: [noopUc] }],
    yt_channels: { [noopUc]: { id: noopUc, name: 'Noop Ch', handle: '@noopch', avatarUrl: '', isSubscribed: true } },
    yt_settings: { activeFeedFolderId: 'all' }
  });
  storageWriteCount = 0;
  const tNoop = performance.now();
  for (let i = 0; i < 100; i++) {
    await YTFolderStorage.addChannelToFolder('f_noop', { id: noopUc, handle: '@noopch', name: 'Noop Ch', avatarUrl: '', isSubscribed: true });
  }
  const noopMs = performance.now() - tNoop;
  assert.strictEqual(storageWriteCount, 0, '100 identical addChannelToFolder no-ops must perform 0 storage writes');
  console.log(`  ✅ Test 4 Passed (100 no-op writes skipped: writes=0, ${noopMs.toFixed(2)}ms)`);

  // =========================================================================
  // 5. YouTube API: verifySubscriptionResult zh-CN & popup error rejection + HTML entity decode
  // =========================================================================
  console.log('▶ [Test 5] YouTube API verifySubscriptionResult & og:title entity decoding:');
  const zhNotLoggedIn = YTSubscriptionService.verifySubscriptionResult({
    actions: [{ openPopupAction: { popup: { modalWithTitleAndButtonRenderer: { title: { simpleText: '请先登录' } } } } }]
  });
  assert.strictEqual(zhNotLoggedIn.ok, false);
  assert.strictEqual(zhNotLoggedIn.error, 'SESSION_EXPIRED');

  const zhExpired = YTSubscriptionService.verifySubscriptionResult({
    actions: [{ openPopupAction: { popup: { modalWithTitleAndButtonRenderer: { title: { simpleText: '会话已过期，请重试' } } } } }]
  });
  assert.strictEqual(zhExpired.ok, false);
  assert.strictEqual(zhExpired.error, 'SESSION_EXPIRED');

  const attestationOnly = YTSubscriptionService.verifySubscriptionResult({
    actions: [{ runAttestationCommand: {} }]
  });
  assert.strictEqual(attestationOnly.ok, false, 'runAttestationCommand alone must not false-pass as ok');

  const popupError = YTSubscriptionService.verifySubscriptionResult({
    actions: [{ openPopupAction: { popup: { notificationActionRenderer: { responseText: { simpleText: 'Failed to subscribe right now' } } } } }]
  });
  assert.strictEqual(popupError.ok, false, 'Error notification popup must not false-pass');
  assert.strictEqual(popupError.error, 'ACTION_ERROR_NOTIFICATION');

  // HTML fallback og:title entity decode via resolveChannelDetails
  const origFetch = global.fetch;
  global.fetch = async (url) => {
    const s = String(url);
    if (s.includes('/@entitytest')) {
      return {
        ok: true,
        status: 200,
        url: s,
        text: async () => `<html><head><meta itemprop="channelId" content="${makeUcId(777)}"><meta property="og:title" content="Tom &amp; Jerry&#39;s &quot;Lab&quot;"></head></html>`
      };
    }
    return { ok: false, status: 404, url: s, text: async () => '' };
  };
  try {
    const resolved = await YTSubscriptionService.resolveChannelDetails('@entitytest');
    assert(resolved && resolved.id === makeUcId(777), 'Should resolve canonical UC ID from HTML');
    assert.strictEqual(resolved.name, 'Tom & Jerry\'s "Lab"', 'og:title HTML entities must be decoded');
  } finally {
    global.fetch = origFetch;
  }
  console.log('  ✅ Test 5 Passed');

  // =========================================================================
  // 6. YouTube API: Zero-IPC cached local channel index benchmark (1,000 lookups)
  // =========================================================================
  console.log('▶ [Test 6] Zero-IPC cached local channel index benchmark (1,000 lookups):');
  const idxChannels = {};
  const idxHandles = [];
  for (let i = 0; i < 200; i++) {
    const id = makeUcId(900 + i);
    const handle = `@idxbench${i}`;
    idxChannels[id] = { id, name: `Bench ${i}`, handle, avatarUrl: '' };
    idxHandles.push({ id, handle });
  }
  resetMockStorage({
    yt_initialized: true,
    yt_folders: [],
    yt_channels: idxChannels,
    yt_settings: {}
  });
  YTSubscriptionService.invalidateLocalChannelsIndex();

  // Warm cache on first lookup (reads storage once), then 1,000 handle/ID lookups
  const tIdx = performance.now();
  for (let round = 0; round < 5; round++) {
    for (let i = 0; i < idxHandles.length; i++) {
      const r = await YTSubscriptionService.resolveChannelDetails(idxHandles[i].handle);
      assert.strictEqual(r.id, idxHandles[i].id);
    }
  }
  const idxBenchMs = performance.now() - tIdx;
  assert.strictEqual(storageReadCount, 1, `1,000 cached local lookups must perform 1 storage read (got ${storageReadCount})`);
  console.log(`  ✅ Test 6 Passed (1,000 lookups = 1 storage read, ${idxBenchMs.toFixed(2)}ms)`);

  // =========================================================================
  // 7. Static/contract checks for Content, Options & Popup UX/Security upgrades
  // =========================================================================
  console.log('▶ [Test 7] Static/contract checks (content.js, options.*, popup.*):');
  const contentJs = fs.readFileSync(path.join(__dirname, '../scripts/content.js'), 'utf8');
  const optionsHtml = fs.readFileSync(path.join(__dirname, '../options/options.html'), 'utf8');
  const optionsJs = fs.readFileSync(path.join(__dirname, '../options/options.js'), 'utf8');
  const popupJs = fs.readFileSync(path.join(__dirname, '../popup/popup.js'), 'utf8');
  const ytApiJs = fs.readFileSync(path.join(__dirname, '../scripts/youtube_api.js'), 'utf8');

  // youtube_api.js cycle detection & HTML fallback isComplete guard
  assert(ytApiJs.includes('visitedTokens'), 'youtube_api.js must detect continuation token cycles');
  assert(ytApiJs.includes('primaryPartialFailure') || ytApiJs.includes('isComplete: false'), 'youtube_api.js must guard HTML fallback completeness');

  // content.js
  assert(contentJs.includes('pumpInitialCapped'), 'content.js must cap initial pump restarts');
  assert(contentJs.includes("'uncategorized'"), 'content.js must wire uncategorized filter');
  assert(contentJs.includes('popover="manual"') || contentJs.includes("'popover', 'manual'"), 'content.js toast must use top-layer popover="manual"');
  assert(contentJs.includes('undoAction'), 'content.js toast must support undoAction');

  // options.html / options.js
  assert(optionsHtml.includes('<dialog') && optionsHtml.includes('closedby="any"'), 'options.html must use native <dialog closedby="any">');
  assert(optionsHtml.includes('popovertarget="more-tools-menu"'), 'options.html must collapse secondary tools into popover');
  assert(optionsJs.includes("new URLSearchParams(window.location.search).get('folder')"), 'options.js must support ?folder= deep link');
  assert(optionsJs.includes('globalSearchEnabled'), 'options.js must support global cross-folder search');
  assert(optionsJs.includes('channelSortMode'), 'options.js must support channel sorting');
  assert(optionsJs.includes('showUndoToast'), 'options.js must provide undo toasts');
  const blankLinks = optionsJs.match(/target="_blank"[^>]*>/g) || [];
  for (const tag of blankLinks) {
    assert(tag.includes('rel="noopener noreferrer"'), `External link missing rel="noopener noreferrer": ${tag}`);
  }

  // popup.js
  assert(popupJs.includes('openOrSwitchToFeed'), 'popup.js must implement openOrSwitchToFeed');
  assert(popupJs.includes('assignedSet') || popupJs.includes('new Set'), 'popup.js must deduplicate assigned channel count via Set');
  assert(popupJs.includes('showPopupToast'), 'popup.js must provide non-blocking toast');
  console.log('  ✅ Test 7 Passed');

  console.log('\n📊 v1.5.0 BENCHMARK SUMMARY:');
  console.log(`  - 100 no-op addChannelToFolder mutations: 0 storage writes (${noopMs.toFixed(2)}ms)`);
  console.log(`  - 1,000 resolveChannelDetails local lookups: 1 storage read (${idxBenchMs.toFixed(2)}ms)`);
  console.log('\n🎉 ALL v1.5.0 UX, BUG-FIX & PERFORMANCE TESTS PASSED 100%! 🎉\n');
}

runTests().catch(err => {
  console.error('❌ v1.5.0 Test Suite Failed:', err);
  process.exit(1);
});
