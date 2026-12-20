/**
 * YouTube Subscription Folders - Background Service Worker
 */

importScripts('initial_data.js', 'storage.js');

chrome.runtime.onInstalled.addListener(async (details) => {
  try {
    console.log('[YT-Folders SW] Extension installed/updated, reason:', details.reason);
    await YTFolderStorage.init();
  } catch (err) {
    console.error('[YT-Folders SW] Initialization error on install/update:', err);
  }
});

// Handle messages from content script or popup/options
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message !== 'object' || sender?.id !== chrome.runtime.id) {
    return false;
  }

  if (message.action === 'PING') {
    sendResponse({ status: 'PONG' });
    return false;
  }

  if (message.action === 'STORAGE_UPDATED') {
    if (typeof chrome.tabs?.query === 'function') {
      try {
        chrome.tabs.query({ url: 'https://www.youtube.com/*' }, (tabs) => {
          if (chrome.runtime?.lastError) {
            return;
          }
          if (!Array.isArray(tabs)) return;
          for (const tab of tabs) {
            if (tab.id && tab.id !== sender?.tab?.id && !tab.discarded) {
              try {
                const p = chrome.tabs.sendMessage(tab.id, { action: 'STORAGE_UPDATED' });
                if (p && typeof p.catch === 'function') p.catch(() => {});
              } catch (err) {}
            }
          }
        });
      } catch (err) {}
    }
    sendResponse({ success: true });
    return false;
  }

  if (message.action === 'OPEN_OPTIONS') {
    try {
      const p = chrome.runtime.openOptionsPage();
      if (p && typeof p.catch === 'function') {
        p.catch((err) => console.warn('[YT-Folders SW] Failed to open options:', err));
      }
      sendResponse({ success: true });
    } catch (err) {
      sendResponse({ success: false, error: err?.message || 'OPEN_OPTIONS_FAILED' });
    }
    return false;
  }

  return false;
});
