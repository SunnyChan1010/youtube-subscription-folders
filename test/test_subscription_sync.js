/**
 * Test Suite: Subscription Sync, Multi-Account Auth, HTML Fallback, Keyword Seeding & UI Wiring
 * Covers:
 * (a) extractChannelsFromBrowseData() with FEchannels localized tabRenderer titles ("訂閱內容", "Subscriptions",
 *     "订阅内容", "チャンネル") + topbar/masthead/header/guide skipping + system action filtering
 * (b) Modern lockupViewModel and channelViewModel channel extraction
 * (c) Multi-<script> numeric & string SESSION_INDEX + DELEGATED_SESSION_ID extraction in getAuthSession(),
 *     and getAuthHeader() producing SAPISIDHASH + SAPISID1PHASH + SAPISID3PHASH
 * (d) extractChannelsFromHtml() parsing /feed/channels HTML ytInitialData fallback, AND
 *     executeFetchSubscribedChannelsDirect() auto-falling back to HTML when primary InnerTube returns 0 channels
 * (e) seedDefaultFolderKeywordsIfEmpty() one-time seeding on empty v1.4.0 storage without overwriting
 *     user-cleared keywords, AND enrichChannelsMetadata(..., { onlyUncategorized: true }) auto-categorizing
 *     uncategorized channels while keeping already-categorized channels untouched on re-sync
 * (f) Static verification of options.html, options.js, popup.html, popup.js, and content.js sync wiring
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

// ---------------------------------------------------------------------------
// 1. Mock Chrome, Crypto, Document & Fetch Environment
// ---------------------------------------------------------------------------
let mockStorage = {};
let mockSyncStorage = {};
let mockCookies = {
  SAPISID: 'mock_sapisid_000',
  '__Secure-1PAPISID': 'mock_1p_sapisid_111',
  '__Secure-3PAPISID': 'mock_3p_sapisid_333'
};
let mockScriptContents = [];

function createMockArea(getStore) {
  return {
    get: (keys, cb) => {
      const store = getStore();
      let res = {};
      if (!keys) {
        res = { ...store };
      } else if (Array.isArray(keys)) {
        keys.forEach(k => {
          if (store[k] !== undefined) res[k] = store[k];
        });
      } else if (typeof keys === 'string') {
        if (store[keys] !== undefined) res[keys] = store[keys];
      } else if (typeof keys === 'object') {
        Object.keys(keys).forEach(k => {
          res[k] = store[k] !== undefined ? store[k] : keys[k];
        });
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
      arr.forEach(k => { delete store[k]; });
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
    get: async ({ name }) => {
      return mockCookies[name] ? { value: mockCookies[name] } : null;
    }
  },
  runtime: {
    id: 'test-sub-sync',
    sendMessage: () => Promise.resolve(),
    onMessage: { addListener: () => {} }
  },
  tabs: {
    query: () => Promise.resolve([])
  }
};

global.document = {
  cookie: '',
  querySelectorAll: (selector) => {
    if (selector === 'script') {
      return mockScriptContents.map(textContent => ({ textContent }));
    }
    return [];
  }
};

if (!global.crypto || !global.crypto.subtle) {
  const nodeCrypto = require('crypto');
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
global.YTFolderUtils = YT_INITIAL_DATA.YTFolderUtils;
global.isSystemActionTitle = YT_INITIAL_DATA.isSystemActionTitle;
global.DEFAULT_FOLDER_KEYWORDS = YT_INITIAL_DATA.DEFAULT_FOLDER_KEYWORDS;

const YTFolderStorage = require('../scripts/storage.js');
global.YTFolderStorage = YTFolderStorage;

const YTSubscriptionService = require('../scripts/youtube_api.js');

async function runTests() {
  console.log('🚀 Starting Subscription Sync Verification Tests...\n');

  // -------------------------------------------------------------------------
  // (a) extractChannelsFromBrowseData() with localized FEchannels tabRenderer titles
  // -------------------------------------------------------------------------
  console.log('▶ [Test A] extractChannelsFromBrowseData() localized FEchannels tabs, container skip & system action filtering:');
  const localizedTabTitles = ['訂閱內容', 'Subscriptions', '订阅内容', 'チャンネル'];

  for (const tabTitle of localizedTabTitles) {
    const channelSet = new Set();
    const handleSet = new Set();
    const channelMap = new Map();

    const payload = {
      responseContext: {
        serviceTrackingParams: [{ channelId: 'UC_NOISE_RESPONSE_CONTEXT_00' }]
      },
      topbar: {
        desktopTopbarRenderer: {
          channelId: 'UC_NOISE_TOPBAR_00000000',
          title: { simpleText: 'Topbar Own Channel' }
        }
      },
      header: {
        c4TabbedHeaderRenderer: {
          channelId: 'UC_NOISE_HEADER_00000000',
          title: 'Header Own Channel'
        }
      },
      masthead: {
        channelId: 'UC_NOISE_MASTHEAD_000000'
      },
      guide: {
        channelId: 'UC_NOISE_GUIDE_000000000'
      },
      contents: {
        twoColumnBrowseResultsRenderer: {
          tabs: [
            {
              tabRenderer: {
                title: tabTitle,
                selected: true,
                content: {
                  sectionListRenderer: {
                    contents: [
                      {
                        itemSectionRenderer: {
                          contents: [
                            {
                              channelRenderer: {
                                channelId: 'UC0000000000000000000001',
                                title: { simpleText: 'Linus Tech Tips' },
                                navigationEndpoint: {
                                  browseEndpoint: {
                                    browseId: 'UC0000000000000000000001',
                                    canonicalBaseUrl: '/@LinusTechTips'
                                  }
                                },
                                thumbnail: {
                                  thumbnails: [{ url: 'https://yt3.ggpht.com/ltt.jpg' }]
                                },
                                descriptionSnippet: {
                                  runs: [{ text: 'Tech hardware reviews' }, { text: ' and builds' }]
                                }
                              }
                            },
                            {
                              gridChannelRenderer: {
                                channelId: 'UC0000000000000000000002',
                                title: { runs: [{ text: 'MKBHD' }] },
                                subscriberCountText: { simpleText: '@mkbhd' },
                                thumbnail: {
                                  thumbnails: [{ url: 'https://yt3.ggpht.com/mkbhd.jpg' }]
                                }
                              }
                            },
                            {
                              channelRenderer: {
                                channelId: 'UC_SYS_CREATE_POST_00001',
                                title: { simpleText: 'Create post' }
                              }
                            },
                            {
                              channelRenderer: {
                                channelId: 'UC_SYS_CREATE_POST_00002',
                                title: { simpleText: '建立貼文' }
                              }
                            },
                            {
                              channelRenderer: {
                                channelId: 'UC_SYS_UPLOAD_VIDEO_0003',
                                title: { simpleText: 'Upload video' }
                              }
                            }
                          ]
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

    YTSubscriptionService.extractChannelsFromBrowseData(payload, channelSet, handleSet, channelMap);

    assert.strictEqual(channelMap.size, 2, `Tab "${tabTitle}" must extract exactly 2 valid channels (non-zero!)`);
    assert(channelSet.has('UC0000000000000000000001'), `Tab "${tabTitle}" must include UC...01`);
    assert(channelSet.has('UC0000000000000000000002'), `Tab "${tabTitle}" must include UC...02`);
    assert(handleSet.has('@linustechtips'), `Tab "${tabTitle}" must include @linustechtips handle`);
    assert(handleSet.has('@mkbhd'), `Tab "${tabTitle}" must include @mkbhd handle`);

    const ltt = channelMap.get('UC0000000000000000000001');
    assert.strictEqual(ltt.description, 'Tech hardware reviews and builds', 'descriptionSnippet runs must be extracted');

    // Verify skipped sections & filtered system actions
    assert(!channelSet.has('UC_NOISE_TOPBAR_00000000'), 'topbar must be skipped');
    assert(!channelSet.has('UC_NOISE_HEADER_00000000'), 'header must be skipped');
    assert(!channelSet.has('UC_NOISE_MASTHEAD_000000'), 'masthead must be skipped');
    assert(!channelSet.has('UC_NOISE_GUIDE_000000000'), 'guide must be skipped');
    assert(!channelSet.has('UC_NOISE_RESPONSE_CONTEXT_00'), 'responseContext must be skipped');
    assert(!channelSet.has('UC_SYS_CREATE_POST_00001'), '"Create post" must be filtered');
    assert(!channelSet.has('UC_SYS_CREATE_POST_00002'), '"建立貼文" must be filtered');
    assert(!channelSet.has('UC_SYS_UPLOAD_VIDEO_0003'), '"Upload video" must be filtered');
  }
  console.log('  ✅ Test A Passed: All 4 localized FEchannels tabRenderer titles extracted channels while skipping UI noise');

  // -------------------------------------------------------------------------
  // (b) Modern lockupViewModel & channelViewModel channel extraction
  // -------------------------------------------------------------------------
  console.log('\n▶ [Test B] Modern lockupViewModel & channelViewModel extraction:');
  const vmSet = new Set();
  const vmHandleSet = new Set();
  const vmMap = new Map();

  const modernPayload = {
    contents: {
      twoColumnBrowseResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              title: '訂閱內容',
              content: {
                richGridRenderer: {
                  contents: [
                    {
                      richItemRenderer: {
                        content: {
                          lockupViewModel: {
                            rendererContext: {
                              commandContext: {
                                onTap: {
                                  innertubeCommand: {
                                    browseEndpoint: {
                                      browseId: 'UCMODERNLOCKUP0000000001',
                                      canonicalBaseUrl: '/@ModernTechLab'
                                    }
                                  }
                                }
                              }
                            },
                            contentImage: {
                              decoratedAvatarViewModel: {
                                avatar: {
                                  avatarViewModel: {
                                    image: {
                                      sources: [
                                        { url: 'https://yt3.ggpht.com/small.jpg', width: 48 },
                                        { url: 'https://yt3.ggpht.com/modern-lockup-hd.jpg', width: 176 }
                                      ]
                                    }
                                  }
                                }
                              }
                            },
                            metadata: {
                              lockupMetadataViewModel: {
                                title: { content: 'Modern Tech Lab' },
                                metadata: {
                                  contentMetadataViewModel: {
                                    metadataRows: [
                                      { metadataParts: [{ text: { content: '@ModernTechLab' } }] }
                                    ]
                                  }
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    {
                      richItemRenderer: {
                        content: {
                          channelViewModel: {
                            onTap: {
                              innertubeCommand: {
                                browseEndpoint: {
                                  browseId: 'UCCHANNELVIEWMODEL000002'
                                }
                              }
                            },
                            title: { content: 'Channel ViewModel Creator' },
                            avatarViewModel: {
                              image: {
                                sources: [{ url: 'https://yt3.ggpht.com/cvm-avatar.jpg' }]
                              }
                            },
                            metadata: {
                              contentMetadataViewModel: {
                                metadataRows: [
                                  { metadataParts: [{ text: { content: '@ChannelVM' } }] }
                                ]
                              }
                            }
                          }
                        }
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

  YTSubscriptionService.extractChannelsFromBrowseData(modernPayload, vmSet, vmHandleSet, vmMap);
  assert.strictEqual(vmMap.size, 2, 'Must extract both lockupViewModel and channelViewModel channels');

  const chLockup = vmMap.get('UCMODERNLOCKUP0000000001');
  assert(chLockup, 'lockupViewModel channel must be present');
  assert.strictEqual(chLockup.name, 'Modern Tech Lab');
  assert.strictEqual(chLockup.handle, '@moderntechlab');
  assert.strictEqual(chLockup.avatarUrl, 'https://yt3.ggpht.com/modern-lockup-hd.jpg');

  const chViewModel = vmMap.get('UCCHANNELVIEWMODEL000002');
  assert(chViewModel, 'channelViewModel channel must be present');
  assert.strictEqual(chViewModel.name, 'Channel ViewModel Creator');
  assert.strictEqual(chViewModel.handle, '@channelvm');
  assert.strictEqual(chViewModel.avatarUrl, 'https://yt3.ggpht.com/cvm-avatar.jpg');
  console.log('  ✅ Test B Passed: lockupViewModel and channelViewModel channels, handles, and HD avatars extracted');

  // -------------------------------------------------------------------------
  // (c) Multi-<script> numeric/string SESSION_INDEX + DELEGATED_SESSION_ID & getAuthHeader()
  // -------------------------------------------------------------------------
  console.log('\n▶ [Test C] Multi-<script> SESSION_INDEX (numeric & string), DELEGATED_SESSION_ID & multi-scheme getAuthHeader():');

  // Case C1: Numeric SESSION_INDEX and DELEGATED_SESSION_ID split across later <script> tags
  YTSubscriptionService.clearSessionCache();
  mockScriptContents = [
    'window.ytcfg = {"INNERTUBE_API_KEY":"key_from_script_1","INNERTUBE_CLIENT_VERSION":"2.20261129.00.00"};',
    'ytcfg.set({"VISITOR_DATA":"visitor_script_2"});',
    'ytcfg.set({"SESSION_INDEX":2,"DELEGATED_SESSION_ID":"109876543210987654321","LOGGED_IN":true});'
  ];

  const sessNumeric = await YTSubscriptionService.getAuthSession(true);
  assert.strictEqual(sessNumeric.apiKey, 'key_from_script_1', 'Must extract INNERTUBE_API_KEY from script 1');
  assert.strictEqual(sessNumeric.clientVersion, '2.20261129.00.00', 'Must extract INNERTUBE_CLIENT_VERSION from script 1');
  assert.strictEqual(sessNumeric.visitorData, 'visitor_script_2', 'Must extract VISITOR_DATA from script 2');
  assert.strictEqual(sessNumeric.sessionIndex, '2', 'Must extract numeric SESSION_INDEX from script 3');
  assert.strictEqual(sessNumeric.delegatedSessionId, '109876543210987654321', 'Must extract DELEGATED_SESSION_ID from script 3');
  assert.strictEqual(sessNumeric.loggedIn, true, 'Must extract LOGGED_IN boolean');

  // Case C2: String SESSION_INDEX split across <script> tags
  YTSubscriptionService.clearSessionCache();
  mockScriptContents = [
    'ytcfg.set({"INNERTUBE_API_KEY":"key_str_1"});',
    'ytcfg.set({"SESSION_INDEX":"3","DELEGATED_SESSION_ID":"brand_page_999"});'
  ];
  const sessString = await YTSubscriptionService.getAuthSession(true);
  assert.strictEqual(sessString.apiKey, 'key_str_1');
  assert.strictEqual(sessString.sessionIndex, '3', 'Must extract string SESSION_INDEX from later script');
  assert.strictEqual(sessString.delegatedSessionId, 'brand_page_999', 'Must extract DELEGATED_SESSION_ID');

  // Case C3: getAuthHeader() produces combined SAPISIDHASH + SAPISID1PHASH + SAPISID3PHASH
  const authHeader = await YTSubscriptionService.getAuthHeader(sessNumeric, 'https://www.youtube.com');
  assert(/SAPISIDHASH \d+_[a-f0-9]{40}/.test(authHeader), 'Auth header must include SAPISIDHASH');
  assert(/SAPISID1PHASH \d+_[a-f0-9]{40}/.test(authHeader), 'Auth header must include SAPISID1PHASH');
  assert(/SAPISID3PHASH \d+_[a-f0-9]{40}/.test(authHeader), 'Auth header must include SAPISID3PHASH');
  console.log('  ✅ Test C Passed: Multi-script SESSION_INDEX (numeric/string), DELEGATED_SESSION_ID & 3-scheme SAPISID header verified');

  // -------------------------------------------------------------------------
  // (d) extractChannelsFromHtml() & executeFetchSubscribedChannelsDirect() HTML fallback
  // -------------------------------------------------------------------------
  console.log('\n▶ [Test D] extractChannelsFromHtml() & executeFetchSubscribedChannelsDirect() automatic HTML fallback:');

  const sampleHtmlPayload = {
    contents: {
      twoColumnBrowseResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              title: '訂閱內容',
              content: {
                sectionListRenderer: {
                  contents: [
                    {
                      itemSectionRenderer: {
                        contents: [
                          {
                            channelRenderer: {
                              channelId: 'UCHTMLFALLBACK0000000001',
                              title: { simpleText: 'HTML Fallback {Channel}' },
                              navigationEndpoint: {
                                browseEndpoint: {
                                  browseId: 'UCHTMLFALLBACK0000000001',
                                  canonicalBaseUrl: '/@HtmlFallbackCh'
                                }
                              },
                              thumbnail: {
                                thumbnails: [{ url: 'https://yt3.ggpht.com/html-fb-1.jpg' }]
                              }
                            }
                          }
                        ]
                      }
                    },
                    {
                      continuationItemRenderer: {
                        continuationEndpoint: {
                          continuationCommand: {
                            token: 'HTML_CONT_TOKEN_PAGE_2'
                          }
                        }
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

  const htmlWithVar = `
    <!doctype html><html><head><script>
      ytcfg.set({"INNERTUBE_API_KEY":"html_api_key","INNERTUBE_CLIENT_VERSION":"2.20261129.00.00","SESSION_INDEX":1});
    </script></head><body><script>
      var ytInitialData = ${JSON.stringify(sampleHtmlPayload)};
    </script></body></html>
  `;

  const parsedHtmlVar = YTSubscriptionService.extractChannelsFromHtml(htmlWithVar);
  assert.strictEqual(parsedHtmlVar.foundInitialData, true, 'Must detect var ytInitialData');
  assert.strictEqual(parsedHtmlVar.channelsList.length, 1, 'Must parse channel from HTML ytInitialData');
  assert.strictEqual(parsedHtmlVar.channelsList[0].id, 'UCHTMLFALLBACK0000000001');
  assert.strictEqual(parsedHtmlVar.channelsList[0].name, 'HTML Fallback {Channel}');
  assert.strictEqual(parsedHtmlVar.channelsList[0].handle, '@htmlfallbackch');
  assert.strictEqual(parsedHtmlVar.continuationToken, 'HTML_CONT_TOKEN_PAGE_2');

  const htmlWithWindow = `<script>window["ytInitialData"] = ${JSON.stringify({
    contents: {
      channelRenderer: {
        channelId: 'UCWINDOWINIT000000000002',
        title: { simpleText: 'Window InitialData Ch' }
      }
    }
  })};</script>`;
  const parsedHtmlWin = YTSubscriptionService.extractChannelsFromHtml(htmlWithWindow);
  assert.strictEqual(parsedHtmlWin.foundInitialData, true, 'Must detect window["ytInitialData"]');
  assert.strictEqual(parsedHtmlWin.channelsList[0].id, 'UCWINDOWINIT000000000002');

  // Test executeFetchSubscribedChannelsDirect() falling back to /feed/channels HTML when primary InnerTube returns 0 channels
  let browseCalls = 0;
  let htmlFallbackCalls = 0;
  global.fetch = async (url, opts) => {
    const urlStr = String(url);
    if (urlStr.includes('/youtubei/v1/browse')) {
      browseCalls++;
      const reqBody = JSON.parse(opts?.body || '{}');
      if (reqBody.browseId === 'FEchannels') {
        // Primary FEchannels returns 200 OK with 0 channels
        return {
          ok: true,
          status: 200,
          json: async () => ({
            contents: {
              twoColumnBrowseResultsRenderer: {
                tabs: [{ tabRenderer: { title: '訂閱內容', content: {} } }]
              }
            }
          })
        };
      }
      if (reqBody.continuation === 'HTML_CONT_TOKEN_PAGE_2') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            onResponseReceivedActions: [
              {
                appendContinuationItemsAction: {
                  continuationItems: [
                    {
                      channelRenderer: {
                        channelId: 'UCHTMLCONT00000000000003',
                        title: { simpleText: 'HTML Continuation Channel' },
                        subscriberCountText: { simpleText: '@htmlcont' }
                      }
                    }
                  ]
                }
              }
            ]
          })
        };
      }
    }
    if (urlStr.includes('/feed/channels')) {
      htmlFallbackCalls++;
      return {
        ok: true,
        status: 200,
        text: async () => htmlWithVar
      };
    }
    return { ok: false, status: 404, text: async () => '', json: async () => ({}) };
  };

  YTSubscriptionService.clearSessionCache();
  const fallbackRes = await YTSubscriptionService.executeFetchSubscribedChannelsDirect(true);
  assert.strictEqual(htmlFallbackCalls, 1, 'Must invoke /feed/channels HTML fallback when primary InnerTube yields 0 channels');
  assert.strictEqual(browseCalls, 2, 'Should call primary FEchannels once and continuation once');
  assert.strictEqual(fallbackRes.source, 'html_fallback', 'Result source must be html_fallback');
  assert.strictEqual(fallbackRes.isComplete, true, 'Result must be marked complete after continuation finishes');
  assert.strictEqual(fallbackRes.fetchError, null, 'fetchError must be null when fallback succeeds completely');
  assert.strictEqual(fallbackRes.isLoggedIn, true, 'isLoggedIn must be true');
  assert.strictEqual(fallbackRes.channelsList.length, 2, 'Must combine HTML page 1 channel + continuation page 2 channel');
  assert(fallbackRes.channelIds.has('UCHTMLFALLBACK0000000001'));
  assert(fallbackRes.channelIds.has('UCHTMLCONT00000000000003'));
  console.log('  ✅ Test D Passed: extractChannelsFromHtml() & automatic /feed/channels HTML fallback with continuation verified');

  // -------------------------------------------------------------------------
  // (e) seedDefaultFolderKeywordsIfEmpty() & enrichChannelsMetadata() protection
  // -------------------------------------------------------------------------
  console.log('\n▶ [Test E] seedDefaultFolderKeywordsIfEmpty() & enrichChannelsMetadata({ onlyUncategorized: true }):');

  // E1: Empty upgraded v1.4.0 storage (5 default folders with no autoKeywords & seededDefaultKeywords: false)
  mockStorage = {
    yt_initialized: true,
    yt_folders: [
      { id: 'folder_tech', name: '科技 3C', icon: '💻', autoKeywords: [], channels: [] },
      { id: 'folder_gaming', name: '電玩遊戲', icon: '🎮', autoKeywords: [], channels: [] },
      { id: 'folder_entertainment', name: '影視娛樂', icon: '🎬', autoKeywords: [], channels: [] },
      { id: 'folder_knowledge', name: '知識成長', icon: '🧠', autoKeywords: [], channels: [] },
      { id: 'folder_music', name: '音樂生活', icon: '🎵', autoKeywords: [], channels: [] }
    ],
    yt_channels: {},
    yt_settings: { ...YTFolderStorage.DEFAULT_SETTINGS, seededDefaultKeywords: false }
  };

  const seedRes1 = await YTFolderStorage.seedDefaultFolderKeywordsIfEmpty();
  assert.strictEqual(seedRes1.seeded, true, 'First seedDefaultFolderKeywordsIfEmpty() must seed empty default folders');
  assert.strictEqual(seedRes1.updatedFoldersCount, 5, 'Must seed all 5 default folders');

  const seededFolders = await YTFolderStorage.getFolders();
  for (const f of seededFolders) {
    assert(Array.isArray(f.autoKeywords) && f.autoKeywords.length > 0, `Folder ${f.id} must have starter autoKeywords`);
  }
  const settingsAfterSeed = await YTFolderStorage.getSettings();
  assert.strictEqual(settingsAfterSeed.seededDefaultKeywords, true, 'seededDefaultKeywords must be persisted as true');

  // E2: User clears keywords on folder_tech; re-running seedDefaultFolderKeywordsIfEmpty() must NOT overwrite user choice
  const modifiedFolders = seededFolders.map(f => f.id === 'folder_tech' ? { ...f, autoKeywords: [] } : f);
  await YTFolderStorage.setFolders(modifiedFolders);

  const seedRes2 = await YTFolderStorage.seedDefaultFolderKeywordsIfEmpty();
  assert.strictEqual(seedRes2.seeded, false, 'Second call must not re-seed');
  assert.strictEqual(seedRes2.updatedFoldersCount, 0);
  const foldersAfterClear = await YTFolderStorage.getFolders();
  assert.deepStrictEqual(
    foldersAfterClear.find(f => f.id === 'folder_tech').autoKeywords,
    [],
    'User-cleared autoKeywords must NOT be overwritten'
  );

  // E3: If seededDefaultKeywords is false but user already configured keywords on at least 1 folder, skip seeding
  mockStorage = {
    yt_initialized: true,
    yt_folders: [
      { id: 'folder_tech', name: '科技 3C', icon: '💻', autoKeywords: ['CustomOnly'], channels: [] },
      { id: 'folder_gaming', name: '電玩遊戲', icon: '🎮', autoKeywords: [], channels: [] }
    ],
    yt_channels: {},
    yt_settings: { ...YTFolderStorage.DEFAULT_SETTINGS, seededDefaultKeywords: false }
  };
  const seedRes3 = await YTFolderStorage.seedDefaultFolderKeywordsIfEmpty();
  assert.strictEqual(seedRes3.seeded, false, 'Must not seed if any folder already has keywords');
  assert.strictEqual(seedRes3.updatedFoldersCount, 0);
  assert.deepStrictEqual(
    (await YTFolderStorage.getFolders()).find(f => f.id === 'folder_gaming').autoKeywords,
    [],
    'Empty sibling folder must stay empty when user already had custom keywords'
  );

  // E4: enrichChannelsMetadata(..., { onlyUncategorized: true }) auto-categorizes uncategorized channels
  //     while leaving already-categorized channels untouched on re-sync
  mockStorage = {
    yt_initialized: true,
    yt_folders: [
      {
        id: 'folder_tech',
        name: '科技 3C',
        icon: '💻',
        autoKeywords: ['Tech', 'AI'],
        channels: []
      },
      {
        id: 'folder_manual',
        name: '我的精選',
        icon: '⭐',
        autoKeywords: [],
        channels: ['UC_MANUAL_TECH_0000000001']
      }
    ],
    yt_channels: {
      'UC_MANUAL_TECH_0000000001': {
        id: 'UC_MANUAL_TECH_0000000001',
        name: 'Manual Tech Creator',
        handle: '@manualtech',
        avatarUrl: '',
        isSubscribed: true
      }
    },
    yt_settings: { ...YTFolderStorage.DEFAULT_SETTINGS }
  };

  const liveSyncList = [
    {
      id: 'UC_MANUAL_TECH_0000000001',
      name: 'Manual Tech Creator',
      handle: '@manualtech',
      avatarUrl: 'https://yt3.ggpht.com/manual.jpg',
      description: 'Tech and AI deep dives'
    },
    {
      id: 'UC_NEW_UNCAT_AI_000000002',
      name: 'AI Weekly',
      handle: '@aiweekly',
      avatarUrl: 'https://yt3.ggpht.com/aiweekly.jpg',
      description: 'Latest AI news and tutorials'
    },
    {
      id: 'UC_NEW_UNCAT_CHEF_0000003',
      name: 'Chef Kitchen',
      handle: '@chefkitchen',
      avatarUrl: 'https://yt3.ggpht.com/chef.jpg',
      description: 'Home cooking recipes'
    }
  ];

  const enrichOut = await YTFolderStorage.enrichChannelsMetadata(liveSyncList, { onlyUncategorized: true });
  assert.strictEqual(enrichOut.newChannelsCount, 2, 'Must count 2 newly discovered channels');
  assert.strictEqual(enrichOut.autoCategorizedCount, 1, 'Must auto-categorize only 1 uncategorized matching channel');

  const postSyncFolders = await YTFolderStorage.getFolders();
  const fTechPost = postSyncFolders.find(f => f.id === 'folder_tech');
  const fManualPost = postSyncFolders.find(f => f.id === 'folder_manual');
  assert(fTechPost.channels.includes('UC_NEW_UNCAT_AI_000000002'), 'New uncategorized AI channel must be auto-categorized to folder_tech');
  assert(!fTechPost.channels.includes('UC_MANUAL_TECH_0000000001'), 'Already-categorized channel must NOT be added to folder_tech on re-sync');
  assert.deepStrictEqual(fManualPost.channels, ['UC_MANUAL_TECH_0000000001'], 'Manual folder must remain untouched');

  const postSyncChannels = await YTFolderStorage.getChannels();
  assert.strictEqual(postSyncChannels['UC_NEW_UNCAT_AI_000000002'].description, 'Latest AI news and tutorials', 'Description must be persisted');
  assert.strictEqual(postSyncChannels['UC_MANUAL_TECH_0000000001'].avatarUrl, 'https://yt3.ggpht.com/manual.jpg', 'Existing channel avatar must still be enriched');
  console.log('  ✅ Test E Passed: One-time keyword seeding & onlyUncategorized protection verified');

  // -------------------------------------------------------------------------
  // (f) Static Verification of UI & Content Sync Wiring
  // -------------------------------------------------------------------------
  console.log('\n▶ [Test F] Static verification of options, popup, and content.js sync wiring:');
  const optionsHtml = fs.readFileSync(path.join(__dirname, '../options/options.html'), 'utf8');
  const optionsJs = fs.readFileSync(path.join(__dirname, '../options/options.js'), 'utf8');
  const popupHtml = fs.readFileSync(path.join(__dirname, '../popup/popup.html'), 'utf8');
  const popupJs = fs.readFileSync(path.join(__dirname, '../popup/popup.js'), 'utf8');
  const contentJs = fs.readFileSync(path.join(__dirname, '../scripts/content.js'), 'utf8');

  // options.html & options.js
  assert(optionsHtml.includes('id="btn-sync-subscriptions"'), 'options.html must contain #btn-sync-subscriptions');
  assert(optionsJs.includes('syncYouTubeSubscriptions'), 'options.js must implement syncYouTubeSubscriptions');
  assert(optionsJs.includes('seedDefaultFolderKeywordsIfEmpty'), 'options.js must call seedDefaultFolderKeywordsIfEmpty');
  assert(optionsJs.includes('onlyUncategorized: true'), 'options.js must pass { onlyUncategorized: true } to enrichChannelsMetadata');
  assert(optionsJs.includes('btn-empty-sync-subs'), 'options.js must render #btn-empty-sync-subs on empty uncategorized state');
  assert(optionsJs.includes('btn-folder-empty-sync-subs'), 'options.js must render #btn-folder-empty-sync-subs on empty folder state');
  assert(optionsJs.includes('escapeHtml(lastSyncDiagnostic)'), 'options.js must escape lastSyncDiagnostic');
  assert(optionsJs.includes('escapeHtml(query)'), 'options.js must escape query in empty search state');
  assert(optionsJs.includes('isAutoFirstSync: true'), 'options.js must auto-sync on empty initial load');

  // popup.html & popup.js
  assert(popupHtml.includes('id="btn-sync-subs"'), 'popup.html must contain #btn-sync-subs');
  const storageScriptIdx = popupHtml.indexOf('../scripts/storage.js');
  const ytApiScriptIdx = popupHtml.indexOf('../scripts/youtube_api.js');
  const popupJsScriptIdx = popupHtml.indexOf('popup.js');
  assert(
    storageScriptIdx !== -1 && ytApiScriptIdx > storageScriptIdx && popupJsScriptIdx > ytApiScriptIdx,
    'popup.html must load youtube_api.js between storage.js and popup.js'
  );
  assert(popupJs.includes('handlePopupSync'), 'popup.js must implement handlePopupSync');
  assert(popupJs.includes('popup-empty-sync-cta'), 'popup.js must render #popup-empty-sync-cta when channels are empty');
  assert(popupJs.includes('uncatCount'), 'popup.js must display uncategorized count in stats');
  assert(popupJs.includes('onlyUncategorized: true'), 'popup.js must pass { onlyUncategorized: true } to enrichChannelsMetadata');

  // scripts/content.js
  assert(contentJs.includes('hasSessionIndex'), 'content.js GET_YT_CONFIG must scan all scripts for SESSION_INDEX');
  assert(contentJs.includes('DELEGATED_SESSION_ID'), 'content.js GET_YT_CONFIG must capture DELEGATED_SESSION_ID');
  assert(contentJs.includes("source: res.source || 'innertube'"), 'content.js EXEC_FETCH_SUBSCRIBED_CHANNELS must passthrough source');
  assert(contentJs.includes('diagnosticHint: res.diagnosticHint || null'), 'content.js EXEC_FETCH_SUBSCRIBED_CHANNELS must passthrough diagnosticHint');
  assert(contentJs.includes('lh3.googleusercontent.com'), 'content.js harvestSidebarSubscriptions must allow lh3.googleusercontent.com avatars');
  assert(contentJs.includes('sidebarHarvestAttempts'), 'content.js must track sidebarHarvestAttempts retries');
  assert(!contentJs.includes('alert('), 'content.js must never use blocking alert()');

  console.log('  ✅ Test F Passed: All options, popup, and content.js sync wiring checks passed');
  console.log('\n🎉 ALL SUBSCRIPTION SYNC VERIFICATION TESTS PASSED 100%! 🎉\n');
}

runTests().catch(err => {
  console.error('❌ Subscription Sync Test Suite Failed:', err);
  process.exit(1);
});
