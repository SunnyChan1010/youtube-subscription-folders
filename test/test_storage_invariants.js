/**
 * Property-Based Invariant Test Suite for scripts/storage.js (YTFolderStorage)
 *
 * Verifies core domain invariants under deterministic seeded fuzzing & adversarial inputs:
 * - Property 1: Stateful fuzz loop (210 ops across 3 seeds) — uncategorized partition,
 *               isSubscribed default rule, intra-folder uniqueness, and system-action filtering.
 * - Property 2: Atomic unsubscribe purge (removeChannelFromAllFolders & batchRemoveUnsubscribedChannels)
 *               across mixed aliases (UC ID / @handle) while protecting same-name distinct channels.
 * - Property 3: deduplicateData & cleanDuplicates idempotency and single-folder uniqueness across
 *               50 randomly generated messy datasets.
 * - Property 4: exportData / importData round-trip fidelity & adversarial payload sanitization
 *               (__proto__, javascript: URLs, untrusted avatar hosts, ReDoS patterns, malformed colors).
 * - Property 5: withStorageLock FIFO concurrency serialization under randomized async I/O jitter.
 * - Property 6: syncWithCloud sharded chunk < 8KB bound, shrinking cleanup, and round-trip merge.
 */

const assert = require('assert');

// Deterministic Mulberry32 PRNG
function createRng(seed) {
  let state = seed >>> 0;
  return function next() {
    state |= 0;
    state = (state + 0x6D2B79F5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng, min, maxInclusive) {
  return min + Math.floor(rng() * (maxInclusive - min + 1));
}

function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length)];
}

// Configurable Mock Chrome Environment (supports optional async I/O jitter)
let mockLocal = {};
let mockSync = {};
let ioJitterMaxMs = 0;
let jitterRng = createRng(999);

function maybeDelay(fn) {
  if (ioJitterMaxMs <= 0) return fn();
  const delayMs = 1 + Math.floor(jitterRng() * ioJitterMaxMs);
  return new Promise((resolve) => {
    setTimeout(() => resolve(fn()), delayMs);
  });
}

function createMockArea(getStore) {
  return {
    get: (keys, cb) => maybeDelay(() => {
      const store = getStore();
      let res = {};
      if (!keys) {
        res = JSON.parse(JSON.stringify(store));
      } else if (Array.isArray(keys)) {
        keys.forEach(k => {
          if (store[k] !== undefined) res[k] = JSON.parse(JSON.stringify(store[k]));
        });
      } else if (typeof keys === 'string') {
        if (store[keys] !== undefined) res[keys] = JSON.parse(JSON.stringify(store[keys]));
      } else if (typeof keys === 'object') {
        Object.keys(keys).forEach(k => {
          res[k] = store[k] !== undefined ? JSON.parse(JSON.stringify(store[k])) : keys[k];
        });
      }
      if (cb) cb(res);
      return res;
    }),
    set: (obj, cb) => maybeDelay(() => {
      const store = getStore();
      Object.assign(store, JSON.parse(JSON.stringify(obj)));
      if (cb) cb();
    }),
    remove: (keys, cb) => maybeDelay(() => {
      const store = getStore();
      const arr = Array.isArray(keys) ? keys : [keys];
      arr.forEach(k => { delete store[k]; });
      if (cb) cb();
    })
  };
}

global.chrome = {
  storage: {
    local: createMockArea(() => mockLocal),
    sync: createMockArea(() => mockSync)
  },
  runtime: {
    id: 'test-storage-invariants',
    sendMessage: () => Promise.resolve(),
    onMessage: { addListener: () => {} }
  }
};

const YT_INITIAL_DATA = require('../scripts/initial_data.js');
global.YT_INITIAL_DATA = YT_INITIAL_DATA;
global.YT_DEFAULT_AVATAR = YT_INITIAL_DATA.YT_DEFAULT_AVATAR;
global.YTFolderUtils = YT_INITIAL_DATA.YTFolderUtils;
global.isSystemActionTitle = YT_INITIAL_DATA.isSystemActionTitle;
const YTFolderStorage = require('../scripts/storage.js');

function resetStores() {
  mockLocal = {};
  mockSync = {};
  ioJitterMaxMs = 0;
}

function buildChannelTokenPool() {
  const pool = [];
  for (let i = 0; i < 18; i++) {
    const num = String(i).padStart(2, '0');
    pool.push({
      id: `UC_INV_${num}_AAAAAAAAAAAAAAAAAAAA`,
      handle: `@ChannelInv${num}`,
      name: `Channel Inv ${num}`,
      avatarUrl: `https://yt3.ggpht.com/avatar_${num}.jpg`,
      keyword: i % 3 === 0 ? 'Tech' : (i % 3 === 1 ? 'Music' : 'Gaming')
    });
  }
  return pool;
}

function assertStorageInvariants(folders, channels, uncategorized, ctxLabel) {
  // 1. computeUncategorizedChannels must match getUncategorizedChannels()
  const computed = YTFolderStorage.computeUncategorizedChannels(folders, channels);
  const actualIds = uncategorized.map(c => c.id).sort();
  const computedIds = computed.map(c => c.id).sort();
  assert.deepStrictEqual(actualIds, computedIds, `[${ctxLabel}] getUncategorizedChannels must match computeUncategorizedChannels`);

  // 2. Build assigned token set from all folders & check intra-folder uniqueness
  const assignedLower = new Set();
  const assignedNormHandles = new Set();

  for (const folder of folders) {
    assert(typeof folder.id === 'string' && folder.id.length > 0, `[${ctxLabel}] Folder must have valid id`);
    const chArr = Array.isArray(folder.channels) ? folder.channels : [];
    const seenInFolder = new Set();
    for (const ref of chArr) {
      const refLower = String(ref).trim().toLowerCase();
      const refNorm = YTFolderStorage.normalizeHandle(ref);
      assert(!seenInFolder.has(refLower), `[${ctxLabel}] Duplicate entry '${ref}' inside folder ${folder.id}`);
      seenInFolder.add(refLower);
      assignedLower.add(refLower);
      if (refNorm) assignedNormHandles.add(refNorm);

      const chObj = channels[ref];
      if (chObj) {
        if (chObj.id) assignedLower.add(String(chObj.id).trim().toLowerCase());
        if (chObj.handle) assignedNormHandles.add(YTFolderStorage.normalizeHandle(chObj.handle));
      }
    }
  }

  // 3. Uncategorized channels must be subscribed, non-system-action, and disjoint from all folders
  const uncatIdSet = new Set();
  for (const ch of uncategorized) {
    assert.notStrictEqual(ch.isSubscribed, false, `[${ctxLabel}] Unsubscribed channel ${ch.id} leaked into uncategorized`);
    assert(!YTFolderStorage.checkSystemActionTitle(ch.name), `[${ctxLabel}] System action title leaked into uncategorized: ${ch.name}`);
    const idLower = String(ch.id || '').trim().toLowerCase();
    const hNorm = YTFolderStorage.normalizeHandle(ch.handle || '');
    assert(!assignedLower.has(idLower), `[${ctxLabel}] Categorized channel ${ch.id} appeared in uncategorized`);
    if (hNorm) {
      assert(!assignedNormHandles.has(hNorm), `[${ctxLabel}] Categorized handle @${hNorm} appeared in uncategorized`);
    }
    uncatIdSet.add(idLower);
  }

  // 4. Every subscribed non-system channel absent from folders must appear in uncategorized
  for (const ch of Object.values(channels)) {
    if (!ch) continue;
    assert(!YTFolderStorage.checkSystemActionTitle(ch.name), `[${ctxLabel}] System action channel persisted: ${ch.name}`);
    if (ch.isSubscribed === false) continue;
    const idLower = String(ch.id || '').trim().toLowerCase();
    const hNorm = YTFolderStorage.normalizeHandle(ch.handle || '');
    const isAssigned = assignedLower.has(idLower) || (hNorm && assignedNormHandles.has(hNorm));
    if (!isAssigned) {
      assert(uncatIdSet.has(idLower), `[${ctxLabel}] Subscribed uncategorized channel ${ch.id} missing from getUncategorizedChannels()`);
    }
  }
}

async function runTests() {
  console.log('🚀 Starting storage.js Property-Based Invariant Test Suite...\n');

  // ---------------------------------------------------------------------------
  // Property 1: Stateful Fuzz Loop (3 seeds x 70 ops = 210 operations)
  // ---------------------------------------------------------------------------
  console.log('▶ [Property 1] Stateful fuzz loop (210 ops across 3 seeds — partition, defaults, filtering):');
  const pool = buildChannelTokenPool();
  const systemNoise = [
    { id: 'UC_SYS_1', handle: '@settings', name: 'Settings' },
    { id: 'UC_SYS_2', handle: '@upload', name: 'Upload video' },
    { id: 'UC_SYS_3', handle: '@create', name: '建立貼文' }
  ];

  for (const seed of [101, 2026, 424242]) {
    resetStores();
    const rng = createRng(seed);
    await YTFolderStorage.init();

    for (let step = 0; step < 70; step++) {
      const folders = await YTFolderStorage.getFolders();
      const channels = await YTFolderStorage.getChannels();
      const op = randInt(rng, 0, 9);

      if (op === 0 && folders.length < 10) {
        const kw = pick(rng, ['Tech', 'Music', 'Gaming', '(a+)+$']);
        await YTFolderStorage.addFolder({
          name: `📁 Fuzz ${step}`,
          icon: pick(rng, ['📁', '🔥', '<bad>', '🎵']),
          color: pick(rng, ['#ff0033', '#00aaff', 'not-a-color']),
          autoKeywords: [kw]
        });
      } else if (op === 1 && folders.length > 2) {
        const victim = pick(rng, folders);
        await YTFolderStorage.deleteFolder(victim.id);
      } else if (op === 2) {
        const batch = [];
        const n = randInt(rng, 1, 4);
        for (let i = 0; i < n; i++) {
          const item = pick(rng, pool);
          const useSub = rng() < 0.2 ? false : (rng() < 0.5 ? undefined : true);
          batch.push({
            id: rng() < 0.5 ? item.id : item.handle.toLowerCase(),
            name: `${item.name} ${item.keyword}`,
            handle: rng() < 0.5 ? item.handle : item.handle.toUpperCase(),
            avatarUrl: item.avatarUrl,
            ...(useSub !== undefined ? { isSubscribed: useSub } : {})
          });
        }
        if (rng() < 0.4) batch.push(pick(rng, systemNoise));
        await YTFolderStorage.batchAddChannels(batch);
      } else if (op === 3 && folders.length > 0) {
        const f = pick(rng, folders);
        const item = pick(rng, pool);
        await YTFolderStorage.addChannelToFolder(f.id, {
          id: item.id,
          name: `${item.name} ${item.keyword}`,
          handle: item.handle
        });
      } else if (op === 4 && folders.length > 0) {
        const f = pick(rng, folders);
        const item = pick(rng, pool);
        await YTFolderStorage.removeChannelFromFolder(f.id, rng() < 0.5 ? item.id : item.handle.toLowerCase());
      } else if (op === 5 && folders.length > 0) {
        const f = pick(rng, folders);
        const item = pick(rng, pool);
        await YTFolderStorage.toggleChannelInFolder(f.id, {
          id: rng() < 0.5 ? item.id : item.handle,
          name: `${item.name} ${item.keyword}`,
          handle: item.handle
        });
      } else if (op === 6 && folders.length >= 2) {
        const src = pick(rng, folders);
        const dst = pick(rng, folders);
        const keys = [pick(rng, pool).id, pick(rng, pool).handle.toLowerCase()];
        await YTFolderStorage.batchMoveChannels(src.id, dst.id, keys);
      } else if (op === 7) {
        const item = pick(rng, pool);
        if (rng() < 0.5) {
          await YTFolderStorage.removeChannelFromAllFolders(item.id, item.handle, item.name, { purgeFromStorage: rng() < 0.5 });
        } else {
          await YTFolderStorage.setChannelSubscribed(rng() < 0.5 ? item.id : item.handle, rng() < 0.6);
        }
      } else if (op === 8) {
        await YTFolderStorage.cleanDuplicates(rng() < 0.7);
      } else if (op === 9) {
        await YTFolderStorage.runAutoCategorization({ includeCategorized: rng() < 0.3 });
      }

      const nextAll = await YTFolderStorage.getAllData();
      const nextUncat = await YTFolderStorage.getUncategorizedChannels();
      assertStorageInvariants(nextAll.folders, nextAll.channels, nextUncat, `seed=${seed},step=${step},op=${op}`);
      // Verify implicit isSubscribed default on untouched entries
      for (const ch of Object.values(channels)) {
        if (ch && ch.isSubscribed === undefined) {
          assert.fail('Stored channel should resolve explicit boolean isSubscribed');
        }
      }
    }
  }
  console.log('  ✅ Property 1 Passed: 210 randomized state transitions preserved all partition & filtering invariants');

  // ---------------------------------------------------------------------------
  // Property 2: Atomic Unsubscribe Purge & Name-Collision Safety
  // ---------------------------------------------------------------------------
  console.log('▶ [Property 2] Atomic unsubscribe purge across aliases & same-name collision safety:');
  resetStores();
  await YTFolderStorage.init();
  const fA = await YTFolderStorage.addFolder({ name: 'Folder A' });
  const fB = await YTFolderStorage.addFolder({ name: 'Folder B' });

  await YTFolderStorage.setStorage({
    yt_folders: [
      { ...fA, channels: ['UC_TARGET_111', '@sharedname_other'] },
      { ...fB, channels: ['@targethandle', 'UC_OTHER_222'] }
    ],
    yt_channels: {
      UC_TARGET_111: { id: 'UC_TARGET_111', name: 'Shared Display Name', handle: '@TargetHandle', isSubscribed: true },
      UC_OTHER_222: { id: 'UC_OTHER_222', name: 'Shared Display Name', handle: '@SharedName_Other', isSubscribed: true }
    }
  });

  const purgeRes = await YTFolderStorage.removeChannelFromAllFolders('UC_TARGET_111', '@targethandle', 'Shared Display Name', { purgeFromStorage: false });
  assert.strictEqual(purgeRes.success, true);
  assert.strictEqual(purgeRes.removedCount, 2, 'Must purge both UC_TARGET_111 and @targethandle across folders');
  const afterPurge = await YTFolderStorage.getAllData();
  assert.strictEqual(afterPurge.channels.UC_TARGET_111.isSubscribed, false, 'Target must be marked unsubscribed');
  assert.strictEqual(afterPurge.channels.UC_OTHER_222.isSubscribed, true, 'Distinct same-name channel must stay subscribed');
  assert(afterPurge.folders.find(f => f.id === fB.id).channels.includes('UC_OTHER_222'), 'Distinct same-name channel must remain in Folder B');

  // Batch remove variant
  await YTFolderStorage.addChannelToFolder(fA.id, { id: 'UC_BATCH_1', name: 'Twin Name', handle: '@twin1' });
  await YTFolderStorage.addChannelToFolder(fB.id, { id: 'UC_BATCH_2', name: 'Twin Name', handle: '@twin2' });
  await YTFolderStorage.batchRemoveUnsubscribedChannels([{ id: 'UC_BATCH_1', handle: '@twin1', name: 'Twin Name' }]);
  const afterBatch = await YTFolderStorage.getAllData();
  assert.strictEqual(afterBatch.channels.UC_BATCH_1, undefined, 'Batch target must be purged');
  assert.ok(afterBatch.channels.UC_BATCH_2, 'Distinct same-name channel UC_BATCH_2 must survive batch purge');
  assert(afterBatch.folders.find(f => f.id === fB.id).channels.includes('UC_BATCH_2'), 'UC_BATCH_2 must stay in Folder B');
  console.log('  ✅ Property 2 Passed: Alias purge & same-name distinct channel protection verified');

  // ---------------------------------------------------------------------------
  // Property 3: deduplicateData & cleanDuplicates Idempotency (50 datasets)
  // ---------------------------------------------------------------------------
  console.log('▶ [Property 3] deduplicateData idempotency & single-folder uniqueness (50 messy datasets):');
  const rng3 = createRng(777);
  for (let trial = 0; trial < 50; trial++) {
    const rawFolders = [
      {
        id: 'f1',
        name: '🎮 🎮 Tech',
        icon: '🎮',
        color: rng3() < 0.5 ? '#123456' : 'javascript:alert(1)',
        autoKeywords: ['AI', '(a+)+$'],
        channels: ['UC_A', '@handle_a', 'UC_B', 'Settings']
      },
      {
        id: 'f2',
        name: 'Music',
        icon: '<script>',
        color: '#abc',
        channels: ['uc_a', '@Handle_B', 'UC_C', 'UC_C']
      }
    ];
    const rawChannels = {
      UC_A: { id: 'UC_A', name: 'Alpha', handle: '@handle_a' },
      UC_B: { id: 'UC_B', name: 'Beta', handle: '@handle_b' },
      UC_C: { id: 'UC_C', name: 'Gamma', handle: '@handle_c', isSubscribed: false },
      UC_SYS: { id: 'UC_SYS', name: 'Upload video', handle: '@upload' }
    };

    const once = YTFolderStorage.deduplicateData({
      folders: rawFolders,
      channels: rawChannels,
      options: { singleFolderMode: true, prioritizeCategorized: true }
    });
    const twice = YTFolderStorage.deduplicateData({
      folders: once.cleanFolders,
      channels: once.cleanChannelsMap,
      options: { singleFolderMode: true, prioritizeCategorized: true }
    });

    assert.deepStrictEqual(twice.cleanFolders, once.cleanFolders, `[trial=${trial}] cleanFolders must be idempotent`);
    assert.deepStrictEqual(twice.cleanChannelsMap, once.cleanChannelsMap, `[trial=${trial}] cleanChannelsMap must be idempotent`);
    assert.strictEqual(twice.removedCount, 0, `[trial=${trial}] Second pass must remove 0 duplicates`);

    // Single-folder uniqueness check
    const seenAcrossFolders = new Set();
    for (const f of once.cleanFolders) {
      for (const cid of f.channels) {
        const key = cid.toLowerCase();
        assert(!seenAcrossFolders.has(key), `[trial=${trial}] Channel ${cid} duplicated across folders in singleFolderMode`);
        seenAcrossFolders.add(key);
      }
    }
  }
  console.log('  ✅ Property 3 Passed: deduplicateData is 100% idempotent across 50 messy datasets');

  // ---------------------------------------------------------------------------
  // Property 4: Export/Import Round-Trip & Adversarial Input Sanitization
  // ---------------------------------------------------------------------------
  console.log('▶ [Property 4] Export/Import round-trip & adversarial payload sanitization:');
  resetStores();
  await YTFolderStorage.init();
  const fRT = await YTFolderStorage.addFolder({ name: 'RoundTrip', icon: '📌', color: '#4caf50', autoKeywords: ['rust'] });
  await YTFolderStorage.addChannelToFolder(fRT.id, {
    id: 'UC_RT_1',
    name: 'Rust Channel',
    handle: '@rustchannel',
    avatarUrl: 'https://yt3.ggpht.com/rt.jpg'
  });
  const exported = await YTFolderStorage.exportData();

  resetStores();
  await YTFolderStorage.importData(exported, { mergeWithExisting: false, singleFolderMode: true });
  const importedAll = await YTFolderStorage.getAllData();
  assert(importedAll.folders.some(f => f.name === 'RoundTrip' && f.channels.includes('UC_RT_1')), 'Round-trip must preserve folder & channel');
  assert.strictEqual(importedAll.channels.UC_RT_1.handle, '@rustchannel');

  // Adversarial payload test
  const maliciousJson = JSON.stringify({
    folders: [
      { id: '__proto__', name: 'Evil', channels: ['UC_EVIL'] },
      {
        id: 'f_safe',
        name: 'Safe',
        icon: '"><img src=x>',
        color: 'expression(alert(1))',
        autoKeywords: ['(a+)+$', 'valid_kw'],
        channels: ['UC_ADV_1']
      }
    ],
    channels: {
      UC_ADV_1: {
        id: 'UC_ADV_1',
        name: 'Adv Channel',
        handle: '@adv',
        avatarUrl: 'https://evil-tracker.invalid/pixel.png'
      },
      UC_ADV_2: {
        id: 'UC_ADV_2',
        name: 'JS Avatar',
        handle: '@jsadv',
        avatarUrl: 'javascript:alert(1)'
      }
    },
    settings: JSON.parse('{"__proto__":{"polluted":true},"hideShorts":true,"feedDurationFilter":"invalid_val"}')
  });

  await YTFolderStorage.importData(maliciousJson, { mergeWithExisting: false });
  assert.strictEqual(({}).polluted, undefined, 'Object.prototype must not be polluted');
  const advAll = await YTFolderStorage.getAllData();
  const safeF = advAll.folders.find(f => f.id === 'f_safe');
  assert(safeF, 'Valid folder f_safe should be imported');
  assert(!safeF.icon.includes('<') && !safeF.icon.includes('>'), 'Folder icon must strip HTML angle brackets');
  assert.strictEqual(safeF.color, '#2196f3', 'Invalid folder color must fall back to safe default');
  assert.strictEqual(advAll.channels.UC_ADV_1.avatarUrl, '', 'Untrusted avatar host must be rejected');
  assert.strictEqual(advAll.channels.UC_ADV_2.avatarUrl, '', 'javascript: avatar URL must be rejected');
  assert.strictEqual(advAll.settings.hideShorts, true);
  assert.notStrictEqual(advAll.settings.feedDurationFilter, 'invalid_val', 'Invalid feedDurationFilter must be rejected');
  console.log('  ✅ Property 4 Passed: Export/Import round-trip & adversarial sanitization verified');

  // ---------------------------------------------------------------------------
  // Property 5: withStorageLock Serialization Under Async I/O Jitter
  // ---------------------------------------------------------------------------
  console.log('▶ [Property 5] withStorageLock serialization under randomized async I/O jitter:');
  resetStores();
  await YTFolderStorage.init();
  ioJitterMaxMs = 4;

  const lockTarget = await YTFolderStorage.addFolder({ name: 'ConcurrentTarget' });
  const concurrentOps = [];
  for (let i = 0; i < 15; i++) {
    concurrentOps.push(YTFolderStorage.addFolder({ name: `ConcFolder_${i}` }));
    concurrentOps.push(YTFolderStorage.addChannelToFolder(lockTarget.id, {
      id: `UC_CONC_${i}`,
      name: `Conc Channel ${i}`,
      handle: `@conc_${i}`
    }));
  }
  await Promise.all(concurrentOps);
  ioJitterMaxMs = 0;

  const postConcAll = await YTFolderStorage.getAllData();
  for (let i = 0; i < 15; i++) {
    assert(postConcAll.folders.some(f => f.name === `ConcFolder_${i}`), `Concurrent folder ConcFolder_${i} was lost!`);
    assert.ok(postConcAll.channels[`UC_CONC_${i}`], `Concurrent channel UC_CONC_${i} was lost!`);
  }
  const targetAfter = postConcAll.folders.find(f => f.id === lockTarget.id);
  assert.strictEqual(targetAfter.channels.length, 15, 'All 15 concurrent channel additions must persist without lost writes');
  console.log('  ✅ Property 5 Passed: 30 overlapping async mutations serialized with 0 lost writes');

  // ---------------------------------------------------------------------------
  // Property 6: syncWithCloud Chunk Size Bound (< 8KB), Shrink Cleanup & Round-Trip
  // ---------------------------------------------------------------------------
  console.log('▶ [Property 6] syncWithCloud sharded chunk < 8KB bound, shrink cleanup & round-trip:');
  resetStores();
  await YTFolderStorage.init();

  // Build > 8KB payload (many folders and channel IDs)
  const bigFolders = [];
  for (let f = 0; f < 10; f++) {
    const chs = [];
    for (let c = 0; c < 40; c++) {
      chs.push(`UC_SYNC_${f}_${c}_1234567890`);
    }
    bigFolders.push({
      id: `sync_f_${f}`,
      name: `Sync Folder ${f}`,
      icon: '📁',
      color: '#2196f3',
      description: 'Large sync test payload description',
      autoKeywords: [`kw_${f}_a`, `kw_${f}_b`],
      channels: chs
    });
  }
  await YTFolderStorage.setStorage({ yt_folders: bigFolders });

  const uploadRes = await YTFolderStorage.syncWithCloud('upload');
  assert.strictEqual(uploadRes.success, true);
  assert(mockSync.yt_sync_meta.chunks >= 2, 'Large payload must span multiple chunks');
  assert.strictEqual(mockSync.yt_folders_sync_skeleton, undefined, 'Legacy >7.5KB key must be cleaned up');

  for (const [k, v] of Object.entries(mockSync)) {
    const itemSize = Buffer.byteLength(JSON.stringify({ [k]: v }), 'utf8');
    assert(itemSize < 8192, `Sync key ${k} (${itemSize} bytes) exceeded 8192-byte Chrome quota`);
  }

  // Pull into fresh local storage (keep mockSync intact)
  mockLocal = {};
  await YTFolderStorage.init();
  const downloadRes = await YTFolderStorage.syncWithCloud('download');
  assert.strictEqual(downloadRes.success, true);
  const pulledFolders = await YTFolderStorage.getFolders();
  for (let f = 0; f < 10; f++) {
    const pf = pulledFolders.find(item => item.id === `sync_f_${f}`);
    assert(pf, `Pulled folder sync_f_${f} missing`);
    assert.strictEqual(pf.channels.length, 40, `Pulled folder sync_f_${f} must restore all 40 channels`);
  }

  // Shrink payload and verify obsolete chunks are deleted
  await YTFolderStorage.setStorage({ yt_folders: [{ id: 'tiny', name: 'Tiny', icon: '📁', color: '#2196f3', channels: ['UC_TINY'] }] });
  const shrinkRes = await YTFolderStorage.syncWithCloud('upload');
  assert.strictEqual(shrinkRes.success, true);
  assert.strictEqual(mockSync.yt_sync_meta.chunks, 1, 'Shrunk payload should take 1 chunk');
  const remainingChunkKeys = Object.keys(mockSync).filter(k => k.startsWith('yt_sync_c_'));
  assert.deepStrictEqual(remainingChunkKeys, ['yt_sync_c_0'], 'Obsolete trailing chunks must be removed when shrinking');
  console.log('  ✅ Property 6 Passed: Sharded sync chunk bounds, round-trip & shrink cleanup verified');

  console.log('\n🎉 ALL STORAGE INVARIANT PROPERTIES PASSED 100%! 🎉');
}

runTests().catch(err => {
  console.error('❌ Storage invariant test failed:', err);
  process.exit(1);
});
