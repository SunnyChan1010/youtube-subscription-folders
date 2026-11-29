/**
 * Performance & Behavioral Equivalence Benchmark Suite
 * Covers:
 * - Test 1: enrichChannelsMetadata (1,000 ch x 20 folders x 10 keywords) &
 *           runAutoCategorization (1,000 ch x 20 folders x 10 keywords)
 *           vs direct matchesAutoKeywords() ground truth + latency (ms)
 * - Test 2: Single-pass extractChannelsFromBrowseData(..., state) vs
 *           legacy extractChannelsFromBrowseData + extractContinuationToken
 *           (100% output equivalence + 500 ch x 20 iterations benchmark)
 * - Test 3: batchRemoveUnsubscribedChannels (1,000 ch x 400 name-matched unsubs
 *           with collision protection AND 2,000 x 1,000 scale)
 * - Test 4: resolvedChannelCache 4,000-entry FIFO cap & getAuthHeader 3-scheme
 *           parallel SHA-1 ordering equivalence (SAPISIDHASH / 1PHASH / 3PHASH)
 * - Test 5: Static assertions for lazy sidebar hydration (data-hydrated),
 *           document.hidden polling guard, content-visibility: auto,
 *           chunked options rendering (IntersectionObserver), lazy <select>
 *           hydration, and lazy popup search index
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const nodeCrypto = require('crypto');
const { performance } = require('perf_hooks');

// ---------------------------------------------------------------------------
// 1. Mock Chrome, Crypto, Document & Fetch Environment
// ---------------------------------------------------------------------------
let mockStorage = {};
let mockSyncStorage = {};
let mockCookies = {
  SAPISID: 'bench_sapisid_0',
  '__Secure-1PAPISID': 'bench_sapisid_1p',
  '__Secure-3PAPISID': 'bench_sapisid_3p'
};

function createMockArea(getStore) {
  return {
    get: (keys, cb) => {
      const store = getStore();
      let res = {};
      if (!keys) {
        res = { ...store };
      } else if (Array.isArray(keys)) {
        for (const k of keys) {
          if (store[k] !== undefined) res[k] = store[k];
        }
      } else if (typeof keys === 'string') {
        if (store[keys] !== undefined) res[keys] = store[keys];
      } else if (typeof keys === 'object') {
        for (const k of Object.keys(keys)) {
          res[k] = store[k] !== undefined ? store[k] : keys[k];
        }
      }
      if (cb) cb(res);
      return Promise.resolve(res);
    },
    set: (obj, cb) => {
      Object.assign(getStore(), obj);
      if (cb) cb();
      return Promise.resolve();
    },
    remove: (keys, cb) => {
      const store = getStore();
      const arr = Array.isArray(keys) ? keys : [keys];
      for (const k of arr) {
        delete store[k];
      }
      if (cb) cb();
      return Promise.resolve();
    }
  };
}

global.chrome = {
  storage: {
    local: createMockArea(() => mockStorage),
    sync: createMockArea(() => mockSyncStorage)
  },
  cookies: {
    get: async ({ name }) => (mockCookies[name] ? { value: mockCookies[name] } : null)
  },
  runtime: {
    id: 'test-perf-bench',
    sendMessage: () => Promise.resolve(),
    onMessage: { addListener: () => {} }
  },
  tabs: {
    query: () => Promise.resolve([])
  }
};

global.document = {
  cookie: '',
  querySelectorAll: () => []
};

if (!global.crypto || !global.crypto.subtle) {
  global.crypto = {
    subtle: {
      digest: async (algo, data) => {
        const alg = String(algo).toLowerCase().replace('-', '');
        const hash = nodeCrypto.createHash(alg).update(Buffer.from(data)).digest();
        return hash.buffer.slice(hash.byteOffset, hash.byteOffset + hash.byteLength);
      }
    }
  };
}

const YT_INITIAL_DATA = require('../scripts/initial_data.js');
global.YT_INITIAL_DATA = YT_INITIAL_DATA;
global.YT_DEFAULT_AVATAR = YT_INITIAL_DATA.YT_DEFAULT_AVATAR;
global.YTFolderUtils = YT_INITIAL_DATA.YTFolderUtils;
global.isSystemActionTitle = YT_INITIAL_DATA.isSystemActionTitle;
global.DEFAULT_FOLDER_KEYWORDS = YT_INITIAL_DATA.DEFAULT_FOLDER_KEYWORDS;

const YTFolderStorage = require('../scripts/storage.js');
global.YTFolderStorage = YTFolderStorage;

const YTSubscriptionService = require('../scripts/youtube_api.js');

// ---------------------------------------------------------------------------
// Helper: Build 1,000 channels x 20 folders x 10 keywords fixture
// ---------------------------------------------------------------------------
function buildKeywordFixture(channelCount = 1000, folderCount = 20) {
  const folders = [];
  const preChannels = {};

  for (let fIdx = 0; fIdx < folderCount; fIdx++) {
    const tag = String(fIdx).padStart(2, '0');
    const preList = [];
    for (let k = 0; k < 10; k++) {
      const preId = `UC_PRE_F${tag}_${String(k).padStart(13, '0')}`;
      preList.push(preId);
      preChannels[preId] = {
        id: preId,
        name: `Seeded Pre ${tag}-${k}`,
        handle: `@pre_f${tag}_${k}`,
        avatarUrl: '',
        isSubscribed: true
      };
    }
    folders.push({
      id: `folder_perf_${tag}`,
      name: `Perf Folder ${tag}`,
      icon: '⚡',
      color: '#2196f3',
      autoKeywords: [
        '/^(tech|ai|code)\\b/i',
        `/\\bstudio_f${tag}\\b/i`,
        `/\\bdeepdive_f${tag}$/i`,
        `kw_alpha_f${tag}`,
        `kw_beta_f${tag}`,
        `kw_gamma_f${tag}`,
        `kw_delta_f${tag}`,
        `handle_tag_f${tag}`,
        `desc_topic_f${tag}`,
        `/(invalid_catastrophic_a+)+/` // intentionally rejected by isSafeRegexPattern
      ],
      channels: preList
    });
  }

  const liveSubs = [];
  for (let i = 0; i < channelCount; i++) {
    const fIdx = i % folderCount;
    const tag = String(fIdx).padStart(2, '0');
    const id = `UC_BENCH_${String(i).padStart(14, '0')}`;

    if (i < 150) {
      // Matches shared regex /^(tech|ai|code)\b/i across all 20 folders
      const prefix = i % 3 === 0 ? 'Tech' : (i % 3 === 1 ? 'AI' : 'Code');
      liveSubs.push({
        id,
        name: `${prefix} Lab ${i}`,
        handle: `@tech_lab_${i}`,
        avatarUrl: '',
        description: 'Hardware and software engineering'
      });
    } else if (i < 350) {
      // Matches folder-specific regex /\bstudio_fXX\b/i
      liveSubs.push({
        id,
        name: `Official studio_f${tag} Media`,
        handle: `@studio_media_${i}`,
        avatarUrl: '',
        description: 'Media production'
      });
    } else if (i < 500) {
      // Matches handle plain keyword handle_tag_fXX
      liveSubs.push({
        id,
        name: `Channel Creator ${i}`,
        handle: `@creator_handle_tag_f${tag}_${i}`,
        avatarUrl: '',
        description: 'General creator'
      });
    } else if (i < 650) {
      // Matches description plain keyword desc_topic_fXX
      liveSubs.push({
        id,
        name: `Documentary ${i}`,
        handle: `@doc_${i}`,
        avatarUrl: '',
        description: `Weekly episodes covering desc_topic_f${tag} in detail`
      });
    } else {
      // Uncategorized (matches 0 keywords)
      liveSubs.push({
        id,
        name: `Daily Vlog ${i}`,
        handle: `@dailyvlog_${i}`,
        avatarUrl: '',
        description: 'Lifestyle and travel vlogs'
      });
    }
  }

  return { folders, preChannels, liveSubs };
}

// ---------------------------------------------------------------------------
// Helper: Build nested InnerTube browse payload with N channels + continuation
// ---------------------------------------------------------------------------
function buildBrowsePayload(channelCount = 500) {
  const items = [];
  for (let i = 0; i < channelCount; i++) {
    const id = `UC${String(i).padStart(22, '0')}`;
    const mod = i % 4;
    if (mod === 0) {
      items.push({
        channelRenderer: {
          channelId: id,
          title: { simpleText: `Channel Classic ${i}` },
          navigationEndpoint: {
            browseEndpoint: {
              browseId: id,
              canonicalBaseUrl: `/@classic_ch_${i}`
            }
          },
          thumbnail: {
            thumbnails: [{ url: `https://yt3.ggpht.com/classic_${i}.jpg`, width: 176 }]
          },
          descriptionSnippet: {
            runs: [{ text: `Description ` }, { text: `for ${i}` }]
          },
          subscribeButton: {
            subscribeButtonRenderer: {
              channelId: id,
              subscribed: true
            }
          },
          trackingParams: 'CAQQ8DsiEwj_noise'
        }
      });
    } else if (mod === 1) {
      items.push({
        gridChannelRenderer: {
          channelId: id,
          title: { runs: [{ text: `Grid Channel ${i}` }] },
          subscriberCountText: { simpleText: `@grid_ch_${i}` },
          thumbnail: {
            thumbnails: [{ url: `https://yt3.ggpht.com/grid_${i}.jpg`, width: 88 }]
          }
        }
      });
    } else if (mod === 2) {
      items.push({
        richItemRenderer: {
          content: {
            lockupViewModel: {
              rendererContext: {
                commandContext: {
                  onTap: {
                    innertubeCommand: {
                      browseEndpoint: {
                        browseId: id,
                        canonicalBaseUrl: `/@lockup_ch_${i}`
                      }
                    }
                  }
                }
              },
              metadata: {
                lockupMetadataViewModel: {
                  title: { content: `Lockup Channel ${i}` }
                }
              },
              contentImage: {
                decoratedAvatarViewModel: {
                  avatar: {
                    avatarViewModel: {
                      image: {
                        sources: [{ url: `https://yt3.ggpht.com/lockup_${i}.jpg`, width: 176 }]
                      }
                    }
                  }
                }
              }
            }
          }
        }
      });
    } else {
      items.push({
        channelViewModel: {
          onTap: {
            innertubeCommand: {
              browseEndpoint: {
                browseId: id
              }
            }
          },
          title: `ViewModel Channel ${i}`,
          metadata: {
            contentMetadataViewModel: {
              metadataRows: [
                { metadataParts: [{ text: { content: `@vm_ch_${i}` } }] }
              ]
            }
          },
          avatarViewModel: {
            image: {
              sources: [{ url: `https://yt3.ggpht.com/vm_${i}.jpg`, width: 176 }]
            }
          }
        }
      });
    }
  }

  // Inject system action noise & skipped container noise
  items.push({
    channelRenderer: {
      channelId: 'UC_NOISE_SYS_ACTION_0000',
      title: { simpleText: 'Create post' }
    }
  });
  items.push({
    continuationItemRenderer: {
      continuationEndpoint: {
        continuationCommand: {
          token: 'CONT_TOKEN_BENCH_XYZ_999'
        }
      }
    }
  });

  return {
    responseContext: { serviceTrackingParams: [{ channelId: 'UC_RESP_CTX_NOISE_0000' }] },
    topbar: { desktopTopbarRenderer: { channelId: 'UC_TOPBAR_NOISE_000000', title: { simpleText: 'Topbar' } } },
    header: { c4TabbedHeaderRenderer: { channelId: 'UC_HEADER_NOISE_000000', title: 'Header' } },
    masthead: { channelId: 'UC_MASTHEAD_NOISE_0000' },
    guide: { channelId: 'UC_GUIDE_NOISE_0000000' },
    contents: {
      twoColumnBrowseResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              title: '訂閱內容',
              selected: true,
              content: {
                sectionListRenderer: {
                  contents: [
                    {
                      itemSectionRenderer: {
                        contents: items
                      }
                    }
                  ]
                }
              }
            }
          }
        ]
      }
    }
  };
}

async function runBenchmarks() {
  console.log('🚀 Starting Performance & Equivalence Benchmark Suite...\n');

  // =========================================================================
  // TEST 1: enrichChannelsMetadata & runAutoCategorization (1,000 ch x 20 folders x 10 kw)
  // =========================================================================
  console.log('▶ [Test 1] enrichChannelsMetadata & runAutoCategorization (1,000 ch x 20 folders x 10 keywords):');

  const fix1A = buildKeywordFixture(1000, 20);
  // Compute ground truth via direct matchesAutoKeywords()
  const expectedEnrichFolders = fix1A.folders.map(f => new Set(f.channels));
  let expectedEnrichTotalMatches = 0;
  let expectedEnrichMatchedChannels = 0;
  for (const ch of fix1A.liveSubs) {
    let matchedAny = false;
    for (let fIdx = 0; fIdx < fix1A.folders.length; fIdx++) {
      if (YTFolderStorage.matchesAutoKeywords(ch, fix1A.folders[fIdx].autoKeywords)) {
        expectedEnrichTotalMatches++;
        if (!expectedEnrichFolders[fIdx].has(ch.id)) {
          expectedEnrichFolders[fIdx].add(ch.id);
        }
        matchedAny = true;
      }
    }
    if (matchedAny) expectedEnrichMatchedChannels++;
  }

  mockStorage = {
    yt_initialized: true,
    yt_folders: JSON.parse(JSON.stringify(fix1A.folders)),
    yt_channels: JSON.parse(JSON.stringify(fix1A.preChannels)),
    yt_settings: { ...YTFolderStorage.DEFAULT_SETTINGS }
  };

  const tEnrich0 = performance.now();
  const enrichRes = await YTFolderStorage.enrichChannelsMetadata(fix1A.liveSubs);
  const enrichMs = performance.now() - tEnrich0;

  assert.strictEqual(enrichRes.newChannelsCount, 1000, 'Expected 1000 new channels added');
  assert.strictEqual(
    enrichRes.autoCategorizedCount,
    expectedEnrichMatchedChannels,
    `Expected ${expectedEnrichMatchedChannels} auto-categorized channels, got ${enrichRes.autoCategorizedCount}`
  );

  const actualEnrichFolders = await YTFolderStorage.getFolders();
  assert.strictEqual(actualEnrichFolders.length, 20);
  for (let fIdx = 0; fIdx < 20; fIdx++) {
    const actualSet = new Set(actualEnrichFolders[fIdx].channels);
    assert.strictEqual(actualSet.size, actualEnrichFolders[fIdx].channels.length, 'No duplicate channel IDs in folder');
    assert.deepStrictEqual(
      Array.from(actualSet).sort(),
      Array.from(expectedEnrichFolders[fIdx]).sort(),
      `enrichChannelsMetadata folder[${fIdx}] must match matchesAutoKeywords() ground truth 100%`
    );
  }

  // Test 1B: runAutoCategorization (1,000 ch x 20 folders x 10 keywords)
  const fix1B = buildKeywordFixture(1000, 20);
  const channelsMap1B = { ...fix1B.preChannels };
  for (const ch of fix1B.liveSubs) {
    channelsMap1B[ch.id] = { ...ch, isSubscribed: true };
  }
  const expectedAutoFolders = fix1B.folders.map(f => new Set(f.channels));
  let expectedAutoMatchedChannels = 0;
  let expectedAutoAssignments = 0;

  for (const ch of fix1B.liveSubs) {
    let matchedAny = false;
    for (let fIdx = 0; fIdx < fix1B.folders.length; fIdx++) {
      if (YTFolderStorage.matchesAutoKeywords(ch, fix1B.folders[fIdx].autoKeywords)) {
        if (!expectedAutoFolders[fIdx].has(ch.id)) {
          expectedAutoFolders[fIdx].add(ch.id);
          expectedAutoAssignments++;
          matchedAny = true;
        }
      }
    }
    if (matchedAny) expectedAutoMatchedChannels++;
  }

  mockStorage = {
    yt_initialized: true,
    yt_folders: JSON.parse(JSON.stringify(fix1B.folders)),
    yt_channels: JSON.parse(JSON.stringify(channelsMap1B)),
    yt_settings: { ...YTFolderStorage.DEFAULT_SETTINGS }
  };

  const tAutoCat0 = performance.now();
  const autoCatRes = await YTFolderStorage.runAutoCategorization({ includeCategorized: false });
  const autoCatMs = performance.now() - tAutoCat0;

  assert.strictEqual(autoCatRes.success, true);
  assert.strictEqual(
    autoCatRes.matchedChannelsCount,
    expectedAutoMatchedChannels,
    `Expected matchedChannelsCount=${expectedAutoMatchedChannels}, got ${autoCatRes.matchedChannelsCount}`
  );
  assert.strictEqual(
    autoCatRes.totalAssignments,
    expectedAutoAssignments,
    `Expected totalAssignments=${expectedAutoAssignments}, got ${autoCatRes.totalAssignments}`
  );

  const actualAutoFolders = await YTFolderStorage.getFolders();
  for (let fIdx = 0; fIdx < 20; fIdx++) {
    const actualSet = new Set(actualAutoFolders[fIdx].channels);
    assert.deepStrictEqual(
      Array.from(actualSet).sort(),
      Array.from(expectedAutoFolders[fIdx]).sort(),
      `runAutoCategorization folder[${fIdx}] must match matchesAutoKeywords() ground truth 100%`
    );
  }

  console.log(
    `  ✅ Test 1 Passed (100% ground-truth equivalence across ${expectedEnrichTotalMatches} matches): ` +
    `enrich=${enrichMs.toFixed(2)}ms, autoCat=${autoCatMs.toFixed(2)}ms`
  );

  // =========================================================================
  // TEST 2: Single-pass extractChannelsFromBrowseData(..., state) vs Legacy 2-pass
  // =========================================================================
  console.log('\n▶ [Test 2] Single-pass extractChannelsFromBrowseData(..., state) vs legacy 2-pass (500 ch x 20 iterations):');

  const browsePayload = buildBrowsePayload(500);

  // Equivalence check
  const legSet = new Set();
  const legHandles = new Set();
  const legMap = new Map();
  YTSubscriptionService.extractChannelsFromBrowseData(browsePayload, legSet, legHandles, legMap);
  const legCont = YTSubscriptionService.extractContinuationToken(browsePayload);
  const legList = Array.from(legMap.values());

  const spSet = new Set();
  const spHandles = new Set();
  const spMap = new Map();
  const spState = { continuationToken: null };
  YTSubscriptionService.extractChannelsFromBrowseData(browsePayload, spSet, spHandles, spMap, spState);
  const spCont = spState.continuationToken || YTSubscriptionService.extractContinuationToken(browsePayload);
  const spList = Array.from(spMap.values());

  assert.strictEqual(spSet.size, 500, 'Must extract exact 500 channels');
  assert.strictEqual(spCont, 'CONT_TOKEN_BENCH_XYZ_999', 'Must extract continuation token');
  assert.deepStrictEqual(Array.from(spSet), Array.from(legSet), 'channelIds must be 100% identical');
  assert.deepStrictEqual(Array.from(spHandles), Array.from(legHandles), 'handles must be 100% identical');
  assert.deepStrictEqual(spList, legList, 'channelsList must be 100% identical');
  assert.strictEqual(spCont, legCont, 'continuationToken must be 100% identical');
  assert(!spSet.has('UC_NOISE_SYS_ACTION_0000'), 'System action channel must be filtered');
  assert(!spSet.has('UC_TOPBAR_NOISE_000000'), 'Topbar must be skipped');

  // Benchmark 500 channels x 20 iterations
  const tLegacy0 = performance.now();
  for (let iter = 0; iter < 20; iter++) {
    const s = new Set();
    const h = new Set();
    const m = new Map();
    YTSubscriptionService.extractChannelsFromBrowseData(browsePayload, s, h, m);
    YTSubscriptionService.extractContinuationToken(browsePayload);
  }
  const legacyBrowseMs = performance.now() - tLegacy0;

  const tSingle0 = performance.now();
  for (let iter = 0; iter < 20; iter++) {
    const s = new Set();
    const h = new Set();
    const m = new Map();
    const st = { continuationToken: null };
    YTSubscriptionService.extractChannelsFromBrowseData(browsePayload, s, h, m, st);
    const _tok = st.continuationToken || YTSubscriptionService.extractContinuationToken(browsePayload);
  }
  const singleBrowseMs = performance.now() - tSingle0;

  console.log(
    `  ✅ Test 2 Passed (100% equivalence on 500 ch + continuation): ` +
    `singlePass=${singleBrowseMs.toFixed(2)}ms vs 2-pass=${legacyBrowseMs.toFixed(2)}ms`
  );

  // =========================================================================
  // TEST 3: batchRemoveUnsubscribedChannels (1,000 x 400 & 2,000 x 1,000)
  // =========================================================================
  console.log('\n▶ [Test 3] batchRemoveUnsubscribedChannels (1,000 x 400 name-matched unsubs & 2,000 x 1,000 scale):');

  function buildBatchRemoveFixture(totalCount, unsubCount) {
    const channels = {};
    const folderA = [];
    const folderB = [];
    const unsubList = [];
    const expectedKeptIds = new Set();

    for (let i = 0; i < totalCount; i++) {
      const id = `UC_REM_${String(i).padStart(16, '0')}`;
      const handle = `@rem_handle_${i}`;
      // Share identical display names every 50 channels to test isDistinctChannel collision safety!
      const sharedName = i < unsubCount ? `Shared Creator ${i % 200}` : `Shared Creator ${i % 200}`;
      channels[id] = {
        id,
        name: sharedName,
        handle,
        avatarUrl: '',
        isSubscribed: true
      };
      if (i % 2 === 0) folderA.push(id);
      else folderB.push(id);

      if (i < unsubCount) {
        // Unsub entry matches by id/name, while distinct channels with same sharedName (i >= unsubCount) MUST survive
        unsubList.push({
          id,
          handle,
          name: sharedName
        });
      } else {
        expectedKeptIds.add(id);
      }
    }

    // Also include pure name-matched unsubs (no id/handle on unsub payload, matching channels with no conflicting id)
    // Replace first 50 unsub payloads with name-only where name is unique
    for (let j = 0; j < Math.min(50, unsubCount); j++) {
      const id = `UC_REM_${String(j).padStart(16, '0')}`;
      const uniqueName = `Unique Name Unsub ${j}`;
      channels[id].name = uniqueName;
      unsubList[j] = { id: '', handle: '', name: uniqueName };
    }

    return {
      channels,
      folders: [
        { id: 'f_a', name: 'Folder A', icon: '📁', channels: folderA },
        { id: 'f_b', name: 'Folder B', icon: '📂', channels: folderB }
      ],
      unsubList,
      expectedKeptIds
    };
  }

  // 3A: 1,000 channels x 400 unsubs
  const remFix1 = buildBatchRemoveFixture(1000, 400);
  mockStorage = {
    yt_initialized: true,
    yt_folders: JSON.parse(JSON.stringify(remFix1.folders)),
    yt_channels: JSON.parse(JSON.stringify(remFix1.channels)),
    yt_settings: { ...YTFolderStorage.DEFAULT_SETTINGS }
  };

  const tRem1 = performance.now();
  const remRes1 = await YTFolderStorage.batchRemoveUnsubscribedChannels(remFix1.unsubList, { purgeFromStorage: true });
  const batchRemove1kMs = performance.now() - tRem1;

  assert.strictEqual(remRes1.success, true);
  assert.strictEqual(remRes1.removedChannelsCount, 400, 'Expected exact 400 channels removed in 1k x 400');
  assert.strictEqual(remRes1.totalFolderEntriesRemoved, 400, 'Expected exact 400 folder entries removed');
  const postChannels1 = await YTFolderStorage.getChannels();
  const postFolders1 = await YTFolderStorage.getFolders();
  assert.strictEqual(Object.keys(postChannels1).length, 600, 'Exact 600 channels must remain (same-name distinct channels preserved)');
  for (const keptId of remFix1.expectedKeptIds) {
    assert(postChannels1[keptId], `Distinct channel ${keptId} must not be deleted`);
  }
  assert.strictEqual(postFolders1[0].channels.length + postFolders1[1].channels.length, 600);

  // 3B: 2,000 channels x 1,000 unsubs
  const remFix2 = buildBatchRemoveFixture(2000, 1000);
  mockStorage = {
    yt_initialized: true,
    yt_folders: JSON.parse(JSON.stringify(remFix2.folders)),
    yt_channels: JSON.parse(JSON.stringify(remFix2.channels)),
    yt_settings: { ...YTFolderStorage.DEFAULT_SETTINGS }
  };

  const tRem2 = performance.now();
  const remRes2 = await YTFolderStorage.batchRemoveUnsubscribedChannels(remFix2.unsubList, { purgeFromStorage: true });
  const batchRemove2kMs = performance.now() - tRem2;

  assert.strictEqual(remRes2.success, true);
  assert.strictEqual(remRes2.removedChannelsCount, 1000, 'Expected exact 1000 channels removed in 2k x 1k');
  assert.strictEqual(remRes2.totalFolderEntriesRemoved, 1000, 'Expected exact 1000 folder entries removed');
  const postChannels2 = await YTFolderStorage.getChannels();
  const postFolders2 = await YTFolderStorage.getFolders();
  assert.strictEqual(Object.keys(postChannels2).length, 1000, 'Exact 1000 channels must remain');
  assert.strictEqual(postFolders2[0].channels.length + postFolders2[1].channels.length, 1000);

  console.log(
    `  ✅ Test 3 Passed (exact collision-safe removal): ` +
    `1000x400=${batchRemove1kMs.toFixed(2)}ms, 2000x1000=${batchRemove2kMs.toFixed(2)}ms`
  );

  // =========================================================================
  // TEST 4: resolvedChannelCache 4,000-entry FIFO cap & getAuthHeader 3-scheme ordering
  // =========================================================================
  console.log('\n▶ [Test 4] resolvedChannelCache 4,000-entry cap & getAuthHeader parallel 3-scheme hash ordering:');

  // Populate 4,200 channels into mockStorage (1 cache key per ID since handle is empty)
  const capChannels = {};
  const capIds = [];
  for (let i = 0; i < 4200; i++) {
    const id = `UCCAP${String(i).padStart(19, '0')}`;
    capIds.push(id);
    capChannels[id] = { id, name: `Cap ${i}`, handle: '', avatarUrl: '' };
  }
  mockStorage = {
    yt_initialized: true,
    yt_folders: [],
    yt_channels: capChannels,
    yt_settings: { ...YTFolderStorage.DEFAULT_SETTINGS }
  };

  let networkFetchCount = 0;
  const origFetch = global.fetch;
  global.fetch = async () => {
    networkFetchCount++;
    return { ok: false, status: 404, text: async () => '' };
  };

  try {
    // Seed 4,200 entries into resolvedChannelCache via resolveChannelDetails
    for (let i = 0; i < 4200; i++) {
      const r = await YTSubscriptionService.resolveChannelDetails(capIds[i]);
      assert.strictEqual(r.id, capIds[i]);
    }
    assert.strictEqual(networkFetchCount, 0, 'Initial seeding from local storage must issue 0 network calls');

    // Clear local storage so any cache miss falls through to network fetch
    mockStorage.yt_channels = {};

    // Entry at index 200 and index 4199 must still be cached -> 0 network calls
    networkFetchCount = 0;
    const hitOldestKept = await YTSubscriptionService.resolveChannelDetails(capIds[200]);
    const hitNewest = await YTSubscriptionService.resolveChannelDetails(capIds[4199]);
    assert.strictEqual(networkFetchCount, 0, 'Entries within newest 4,000 window must remain in resolvedChannelCache');
    assert.strictEqual(hitOldestKept.id, capIds[200]);
    assert.strictEqual(hitNewest.id, capIds[4199]);

    // Oldest entries (indices 0 and 199, outside newest 4,000 window) must have been evicted -> trigger fetch
    networkFetchCount = 0;
    await YTSubscriptionService.resolveChannelDetails(capIds[0]);
    assert.strictEqual(networkFetchCount, 1, 'Oldest entry (beyond 4,000 FIFO cap) must have been evicted');

    networkFetchCount = 0;
    await YTSubscriptionService.resolveChannelDetails(capIds[199]);
    assert.strictEqual(networkFetchCount, 1, 'Entry #199 must have been evicted by FIFO cap=4000');
  } finally {
    global.fetch = origFetch;
  }

  // Test 4B: getAuthHeader parallel 3-scheme ordering & exact SHA-1 digest equivalence
  const origin = 'https://www.youtube.com';
  const authHeader = await YTSubscriptionService.getAuthHeader(
    { sapisid: 'val_0', sapisid1p: 'val_1p', sapisid3p: 'val_3p' },
    origin
  );
  const parts = authHeader.split(' ');
  assert.strictEqual(parts.length, 6, 'Combined header must have 3 scheme-token pairs (6 space-separated tokens)');
  assert.strictEqual(parts[0], 'SAPISIDHASH');
  assert.strictEqual(parts[2], 'SAPISID1PHASH');
  assert.strictEqual(parts[4], 'SAPISID3PHASH');

  const expectedPairs = [
    ['SAPISIDHASH', 'val_0', parts[1]],
    ['SAPISID1PHASH', 'val_1p', parts[3]],
    ['SAPISID3PHASH', 'val_3p', parts[5]]
  ];
  for (const [scheme, secret, token] of expectedPairs) {
    const [ts, hex] = token.split('_');
    assert(/^\d+$/.test(ts), `${scheme} timestamp must be numeric`);
    const expectedHex = nodeCrypto.createHash('sha1').update(`${ts} ${secret} ${origin}`).digest('hex');
    assert.strictEqual(hex, expectedHex, `${scheme} SHA-1 digest must match Node crypto reference`);
  }

  // Also test partial scheme ordering (1P + 3P without SAPISID)
  const partialHeader = await YTSubscriptionService.getAuthHeader(
    { cookies: { sapisid: null, sapisid1p: 'only_1p', sapisid3p: 'only_3p' } },
    origin
  );
  const partialParts = partialHeader.split(' ');
  assert.strictEqual(partialParts.length, 4);
  assert.strictEqual(partialParts[0], 'SAPISID1PHASH');
  assert.strictEqual(partialParts[2], 'SAPISID3PHASH');

  console.log('  ✅ Test 4 Passed: resolvedChannelCache FIFO cap (4,000) & getAuthHeader 3-scheme SHA-1 ordering verified');

  // =========================================================================
  // TEST 5: Static Assertions for UI & Content Performance Optimizations
  // =========================================================================
  console.log('\n▶ [Test 5] Static assertions for lazy hydration, polling guard, content-visibility, chunked rendering & popup index:');

  const contentJs = fs.readFileSync(path.join(__dirname, '../scripts/content.js'), 'utf8');
  const optionsCss = fs.readFileSync(path.join(__dirname, '../styles/options.css'), 'utf8');
  const optionsJs = fs.readFileSync(path.join(__dirname, '../options/options.js'), 'utf8');
  const popupJs = fs.readFileSync(path.join(__dirname, '../popup/popup.js'), 'utf8');
  const youtubeApiJs = fs.readFileSync(path.join(__dirname, '../scripts/youtube_api.js'), 'utf8');

  // content.js: lazy sidebar hydration + document.hidden polling guard
  assert(contentJs.includes('data-hydrated="0"'), 'content.js must render collapsed sidebar sublists with data-hydrated="0"');
  assert(contentJs.includes('data-hydrated="1"'), 'content.js must mark expanded sidebar sublists with data-hydrated="1"');
  assert(contentJs.includes('hydrateSidebarSublist'), 'content.js must implement hydrateSidebarSublist');
  assert(contentJs.includes('buildSidebarSublistHtml'), 'content.js must implement buildSidebarSublistHtml');
  assert(contentJs.includes('if (document.hidden) return;'), 'content.js must guard periodic polling with document.hidden');
  assert(contentJs.includes('visibilitychange'), 'content.js must catch up on visibilitychange');

  // styles/options.css: content-visibility: auto
  assert(/\.channel-card\s*\{[\s\S]*?content-visibility:\s*auto\s*;/.test(optionsCss), 'options.css .channel-card must set content-visibility: auto');
  assert(/\.channel-card\s*\{[\s\S]*?contain-intrinsic-size:\s*64px\s*;/.test(optionsCss), 'options.css .channel-card must set contain-intrinsic-size: 64px');

  // options/options.js: chunked rendering (IntersectionObserver), lazy <select> hydration, container delegation
  assert(optionsJs.includes('CHANNEL_RENDER_BATCH_SIZE'), 'options.js must define CHANNEL_RENDER_BATCH_SIZE');
  assert(optionsJs.includes('IntersectionObserver'), 'options.js must use IntersectionObserver for chunked channel rendering');
  assert(optionsJs.includes('channels-load-more-sentinel'), 'options.js must render #channels-load-more-sentinel');
  assert(optionsJs.includes('data-hydrated="0"'), 'options.js must render lazy <select> elements with data-hydrated="0"');
  assert(optionsJs.includes('hydrateChannelCardSelect'), 'options.js must implement hydrateChannelCardSelect');
  assert(optionsJs.includes("insertAdjacentHTML('beforeend'"), 'options.js must lazily hydrate <select> via insertAdjacentHTML');
  assert(optionsJs.includes('gridDelegationBound'), 'options.js must bind single container event delegation on channelsGridEl');
  assert(optionsJs.includes('skipRender = false'), 'options.js loadData must support skipRender option');

  // popup/popup.js: lazy popup search index
  assert(popupJs.includes('popupIndexDirty = true'), 'popup.js refreshData must defer index build via popupIndexDirty = true');
  assert(popupJs.includes('cachedSearchableChannels = null'), 'popup.js refreshData must clear cachedSearchableChannels');
  assert(popupJs.includes('ensurePopupSearchIndex()'), 'popup.js renderList must call ensurePopupSearchIndex() only when searching');

  // youtube_api.js: MAX_RESOLVED_CACHE_SIZE & SHARED_TEXT_ENCODER & single raw fetch
  assert(youtubeApiJs.includes('MAX_RESOLVED_CACHE_SIZE = 4000'), 'youtube_api.js must cap resolvedChannelCache at 4000');
  assert(youtubeApiJs.includes('SHARED_TEXT_ENCODER'), 'youtube_api.js must hoist SHARED_TEXT_ENCODER');
  const rawAwaitFetches = youtubeApiJs.match(/await\s+fetch\s*\(/g) || [];
  assert.strictEqual(rawAwaitFetches.length, 1, `youtube_api.js must have strictly 1 raw await fetch(), found ${rawAwaitFetches.length}`);

  console.log('  ✅ Test 5 Passed: All static architectural & performance assertions verified');

  console.log('\n📊 BENCHMARK SUMMARY:');
  console.log(`  - enrich (1000ch x 20f x 10kw): ${enrichMs.toFixed(2)}ms`);
  console.log(`  - autoCat (1000ch x 20f x 10kw): ${autoCatMs.toFixed(2)}ms`);
  console.log(`  - browse+cont single-pass (500ch x 20): ${singleBrowseMs.toFixed(2)}ms (2-pass=${legacyBrowseMs.toFixed(2)}ms)`);
  console.log(`  - batchRemove (1000ch x 400 unsub): ${batchRemove1kMs.toFixed(2)}ms | (2000ch x 1000 unsub): ${batchRemove2kMs.toFixed(2)}ms`);
  console.log('\n🎉 ALL PERFORMANCE & EQUIVALENCE BENCHMARKS PASSED 100%! 🎉\n');
}

runBenchmarks().catch(err => {
  console.error('❌ Performance & Equivalence Benchmark Suite Failed:', err);
  process.exit(1);
});
