/**
 * Comprehensive Tests for Option C Subscriptions Feed Filter Bar v2
 *
 * Covers:
 * - Static & Contract Verification (styles/content.css, scripts/storage.js, scripts/content.js, CODE_RULES)
 * - Test 1: Two-row / Three-row Option C DOM structure & sticky ancestor overflow->clip guard
 * - Test 2: feedFilterExpanded default (false), storage sanitization, in-place toggle, & reset preservation
 * - Test 3: Ergonomic wheel-to-horizontal handler, </> scroll buttons, data-scroll-start/end, & ResizeObserver cleanup
 * - Test 4: Native Top-Layer popovers (#yt-org-popover-folders, #yt-org-popover-filters), fallback, search/IME/XSS, mute, duration, toggles, & cleanup
 * - Test 5: Active Filter Pills row (#yt-org-active-pills-row) per-pill removal & reset-all synchronization
 * - Test 6: Rule 8 no rebuild on local echo + SET_FILTER_FOLDER sync
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT_DIR = path.resolve(__dirname, '..');
const CONTENT_JS_PATH = path.join(ROOT_DIR, 'scripts', 'content.js');
const CONTENT_CSS_PATH = path.join(ROOT_DIR, 'styles', 'content.css');
const STORAGE_JS_PATH = path.join(ROOT_DIR, 'scripts', 'storage.js');
const INITIAL_DATA_PATH = path.join(ROOT_DIR, 'scripts', 'initial_data.js');

const contentJsSource = fs.readFileSync(CONTENT_JS_PATH, 'utf8');
const contentCssSource = fs.readFileSync(CONTENT_CSS_PATH, 'utf8');
const storageJsSource = fs.readFileSync(STORAGE_JS_PATH, 'utf8');
const YT_INITIAL_DATA = require(INITIAL_DATA_PATH);

// ---------------------------------------------------------------------------
// 1. Static & Contract Verification
// ---------------------------------------------------------------------------
function runStaticContractTests() {
  console.log('▶ [Static] Verifying Option C CSS, Storage, Content & CODE_RULES contracts...');

  // 1A. CSS contract checks
  const requiredCssSelectors = [
    '#yt-org-feed-filter-container',
    'position: sticky !important',
    'top: var(--ytd-masthead-height, 56px) !important',
    'z-index: 100 !important',
    'html:not([dark]) #yt-org-feed-filter-container',
    'html[dark] #yt-org-feed-filter-container',
    '#yt-org-feed-filter-bar.yt-org-feed-filter-wrapper',
    '.yt-org-control-row',
    '.yt-org-control-left',
    '.yt-org-control-right',
    '.yt-org-ctrl-btn',
    '.yt-org-ctrl-btn.has-active',
    '.yt-org-ctrl-btn.active',
    '.yt-org-muted-count-badge',
    '.yt-org-filter-count-badge',
    '.yt-org-reset-btn',
    '#yt-org-feed-search-input.yt-org-feed-search-input',
    '.yt-org-chips-row',
    '.yt-org-chips-rail-wrap',
    '.yt-org-chips-scroll',
    '.yt-org-chips-rail-wrap[data-scroll-start="1"][data-scroll-end="1"]',
    '.yt-org-chips-rail-wrap[data-scroll-start="1"][data-scroll-end="0"]',
    '.yt-org-chips-rail-wrap[data-scroll-start="0"][data-scroll-end="1"]',
    '.yt-org-rail-arrow',
    '.yt-org-rail-arrow-left',
    '.yt-org-rail-arrow-right',
    '.yt-org-chips-rail-wrap[data-scroll-start="0"] .yt-org-rail-arrow-left',
    '.yt-org-chips-rail-wrap[data-scroll-end="0"] .yt-org-rail-arrow-right',
    '.yt-org-chip',
    'html[dark] .yt-org-chip',
    '.yt-org-chip.active',
    '.yt-org-chip.muted',
    '.yt-org-chip-icon',
    '.yt-org-chip-label',
    '.yt-org-chip-badge',
    '.yt-org-chips-rail-wrap.yt-org-expanded',
    '#yt-org-active-pills-row.yt-org-active-pills-row',
    '.yt-org-active-pills-label',
    '.yt-org-active-pill',
    '.yt-org-active-pill-muted',
    '.yt-org-active-pill-remove',
    '.yt-org-active-pills-reset',
    '.yt-org-popover',
    'html[dark] .yt-org-popover',
    '[popover]:not(:popover-open):not(.yt-org-popover-open)',
    '.yt-org-popover.yt-org-popover-open',
    '.yt-org-popover-header',
    '.yt-org-popover-search',
    '.yt-org-popover-list',
    '.yt-org-picker-row',
    '.yt-org-picker-row.is-muted',
    '.yt-org-picker-label',
    '.yt-org-picker-checkbox',
    '.yt-org-picker-name',
    '.yt-org-picker-count',
    '.yt-org-picker-mute-btn',
    '.yt-org-popover-footer',
    '.yt-org-popover-footer-btn',
    '.yt-org-popover-section',
    '.yt-org-popover-section-title',
    '.yt-org-feed-duration-select',
    '.yt-org-popover-toggle-row',
    '.yt-org-popover-reset-btn',
    // Existing preserved selectors
    '.yt-org-hidden-shelf',
    '.yt-org-card-hidden',
    '.yt-org-empty-row',
    '#yt-org-feed-pump-status'
  ];

  for (const token of requiredCssSelectors) {
    assert(
      contentCssSource.includes(token),
      `styles/content.css missing required selector/rule: ${token}`
    );
  }

  // Ensure non-muted folder names in picker are NOT struck through by an unscoped .yt-org-picker-name rule
  const unscopedLineThrough = /^\.yt-org-picker-name\s*\{[^}]*text-decoration\s*:\s*line-through/m;
  assert(
    !unscopedLineThrough.test(contentCssSource),
    'styles/content.css must NOT apply text-decoration: line-through to unscoped .yt-org-picker-name (only .yt-org-picker-row.is-muted .yt-org-picker-name)'
  );
  assert(
    /\.yt-org-picker-row\.is-muted\s+\.yt-org-picker-name\s*\{[^}]*text-decoration\s*:\s*line-through/.test(contentCssSource),
    'styles/content.css must scope line-through to .yt-org-picker-row.is-muted .yt-org-picker-name'
  );

  assert(
    !/https?:\/\//i.test(contentCssSource),
    'styles/content.css must contain zero external http/https URLs (Rule 3)'
  );

  // 1B. Storage contract checks (real YTFolderStorage in Node)
  let mockStore = {};
  const prevChrome = global.chrome;
  const prevUtils = global.YTFolderUtils;
  const prevDefaultAvatar = global.YT_DEFAULT_AVATAR;
  const prevInitData = global.YT_INITIAL_DATA;
  const prevSysAction = global.isSystemActionTitle;

  global.chrome = {
    storage: {
      local: {
        get: (keys, cb) => {
          const res = {};
          if (!keys) Object.assign(res, mockStore);
          else if (Array.isArray(keys)) keys.forEach(k => { if (mockStore[k] !== undefined) res[k] = mockStore[k]; });
          else if (typeof keys === 'string') { if (mockStore[keys] !== undefined) res[keys] = mockStore[keys]; }
          if (cb) cb(res);
          return Promise.resolve(res);
        },
        set: (obj, cb) => {
          Object.assign(mockStore, obj);
          if (cb) cb();
          return Promise.resolve();
        },
        remove: (keys, cb) => {
          (Array.isArray(keys) ? keys : [keys]).forEach(k => delete mockStore[k]);
          if (cb) cb();
          return Promise.resolve();
        }
      },
      sync: {
        get: (_k, cb) => { if (cb) cb({}); return Promise.resolve({}); },
        set: (_o, cb) => { if (cb) cb(); return Promise.resolve(); }
      }
    },
    runtime: { id: 'test-v2-storage', sendMessage: () => Promise.resolve(), onMessage: { addListener: () => {} } },
    tabs: { query: () => Promise.resolve([]) }
  };
  global.YT_INITIAL_DATA = YT_INITIAL_DATA;
  global.YT_DEFAULT_AVATAR = YT_INITIAL_DATA.YT_DEFAULT_AVATAR;
  global.YTFolderUtils = YT_INITIAL_DATA.YTFolderUtils;
  global.isSystemActionTitle = YT_INITIAL_DATA.isSystemActionTitle;

  try {
    delete require.cache[require.resolve(STORAGE_JS_PATH)];
    const YTFolderStorage = require(STORAGE_JS_PATH);

    assert.strictEqual(
      YTFolderStorage.DEFAULT_SETTINGS.feedFilterExpanded,
      false,
      'YTFolderStorage.DEFAULT_SETTINGS.feedFilterExpanded must default to false'
    );

    const cleanTrue = YTFolderStorage.sanitizeSettings({ feedFilterExpanded: true });
    assert.strictEqual(cleanTrue.feedFilterExpanded, true, 'sanitizeSettings must allow boolean feedFilterExpanded: true');

    const cleanFalse = YTFolderStorage.sanitizeSettings({ feedFilterExpanded: false });
    assert.strictEqual(cleanFalse.feedFilterExpanded, false, 'sanitizeSettings must allow boolean feedFilterExpanded: false');

    const rejected = YTFolderStorage.sanitizeSettings({ feedFilterExpanded: 'yes' });
    assert.strictEqual(rejected.feedFilterExpanded, undefined, 'sanitizeSettings must reject non-boolean feedFilterExpanded');

    const protoTest = YTFolderStorage.sanitizeSettings(JSON.parse('{"__proto__":{"pollutedV2":true},"feedFilterExpanded":true}'));
    assert.strictEqual(({}).pollutedV2, undefined, 'sanitizeSettings must prevent prototype pollution');
    assert.strictEqual(protoTest.feedFilterExpanded, true);
  } finally {
    global.chrome = prevChrome;
    global.YTFolderUtils = prevUtils;
    global.YT_DEFAULT_AVATAR = prevDefaultAvatar;
    global.YT_INITIAL_DATA = prevInitData;
    global.isSystemActionTitle = prevSysAction;
  }

  // 1C. Content.js static CODE_RULES compliance checks
  assert(
    !/<[a-z0-9_-]+[^>]*\son[a-z]{3,15}\s*=\s*["']/i.test(contentJsSource),
    'scripts/content.js must not contain inline on* event attributes in HTML strings (Rule 2)'
  );
  assert(
    contentJsSource.includes('feedFilterExpanded') &&
    contentJsSource.includes('feedChipsResizeObserver') &&
    contentJsSource.includes('yt-org-popover-folders') &&
    contentJsSource.includes('yt-org-popover-filters') &&
    contentJsSource.includes('yt-org-active-pills-row'),
    'scripts/content.js must implement Option C symbols'
  );
  assert(
    storageJsSource.includes("'feedFilterExpanded'") || storageJsSource.includes('"feedFilterExpanded"'),
    'scripts/storage.js must whitelist feedFilterExpanded in sanitizeSettings'
  );

  console.log('  ✅ Static & contract checks passed\n');
}

// ---------------------------------------------------------------------------
// 2. Realistic Mock DOM + Popover + ResizeObserver + Wheel + VM Harness
// ---------------------------------------------------------------------------
const VOID_TAGS = new Set(['img', 'input', 'br', 'hr', 'meta', 'link']);

function decodeHtmlEntities(str) {
  if (!str) return '';
  return String(str)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function splitSelectorList(selector) {
  const parts = [];
  let cur = '';
  let parenDepth = 0;
  let bracketDepth = 0;
  let quote = null;
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i];
    if (quote) {
      cur += ch;
      if (ch === quote && selector[i - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === '(') parenDepth++;
    else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === '[') bracketDepth++;
    else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
    if (ch === ',' && parenDepth === 0 && bracketDepth === 0) {
      const t = cur.trim();
      if (t) parts.push(t);
      cur = '';
    } else {
      cur += ch;
    }
  }
  const last = cur.trim();
  if (last) parts.push(last);
  return parts;
}

function tokenizeComplexSelector(selector) {
  const tokens = [];
  let cur = '';
  let parenDepth = 0;
  let bracketDepth = 0;
  let quote = null;
  const pushCur = () => {
    const t = cur.trim();
    if (t) tokens.push(t);
    cur = '';
  };
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i];
    if (quote) {
      cur += ch;
      if (ch === quote && selector[i - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === '(') parenDepth++;
    else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === '[') bracketDepth++;
    else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
    if (parenDepth === 0 && bracketDepth === 0) {
      if (ch === '>') {
        pushCur();
        tokens.push('>');
        continue;
      }
      if (/\s/.test(ch)) {
        pushCur();
        if (tokens.length > 0 && tokens[tokens.length - 1] !== '>' && tokens[tokens.length - 1] !== ' ') {
          tokens.push(' ');
        }
        continue;
      }
    }
    cur += ch;
  }
  pushCur();
  if (tokens[tokens.length - 1] === ' ') tokens.pop();
  return tokens;
}

function matchesCompound(el, compound) {
  if (!el || el.nodeType !== 1) return false;
  let i = 0;
  const len = compound.length;
  let tagBuf = '';
  while (i < len && !'.#[(:'.includes(compound[i])) {
    tagBuf += compound[i++];
  }
  if (tagBuf && tagBuf !== '*' && el.tagName !== tagBuf.toUpperCase()) return false;

  while (i < len) {
    const ch = compound[i];
    if (ch === '#') {
      i++;
      let id = '';
      while (i < len && !'.#[(:'.includes(compound[i])) id += compound[i++];
      if (el.id !== id) return false;
    } else if (ch === '.') {
      i++;
      let cls = '';
      while (i < len && !'.#[(:'.includes(compound[i])) cls += compound[i++];
      if (!el._classes.has(cls)) return false;
    } else if (ch === '[') {
      i++;
      let depth = 1;
      let quote = null;
      let inner = '';
      while (i < len && depth > 0) {
        const c = compound[i++];
        if (quote) {
          if (c === quote && compound[i - 2] !== '\\') quote = null;
          inner += c;
        } else if (c === '"' || c === "'") {
          quote = c;
          inner += c;
        } else if (c === '[') {
          depth++;
          inner += c;
        } else if (c === ']') {
          depth--;
          if (depth > 0) inner += c;
        } else {
          inner += c;
        }
      }
      const attrMatch = inner.match(/^([a-zA-Z0-9_-]+)\s*(?:([*^$~|]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\s]*)))?\s*$/);
      if (!attrMatch) return false;
      const attrName = attrMatch[1].toLowerCase();
      const op = attrMatch[2];
      const expected = attrMatch[3] !== undefined ? attrMatch[3] : (attrMatch[4] !== undefined ? attrMatch[4] : attrMatch[5]);
      if (!el.hasAttribute(attrName)) return false;
      if (op) {
        const actual = el.getAttribute(attrName) || '';
        if (op === '=' && actual !== expected) return false;
        if (op === '*=' && !actual.includes(expected)) return false;
        if (op === '^=' && !actual.startsWith(expected)) return false;
        if (op === '$=' && !actual.endsWith(expected)) return false;
      }
    } else if (compound.startsWith(':not(', i)) {
      i += 5;
      let depth = 1;
      let quote = null;
      let inner = '';
      while (i < len && depth > 0) {
        const c = compound[i++];
        if (quote) {
          if (c === quote && compound[i - 2] !== '\\') quote = null;
          inner += c;
        } else if (c === '"' || c === "'") {
          quote = c;
          inner += c;
        } else if (c === '(') {
          depth++;
          inner += c;
        } else if (c === ')') {
          depth--;
          if (depth > 0) inner += c;
        } else {
          inner += c;
        }
      }
      if (matchesSelector(el, inner)) return false;
    } else if (compound.startsWith(':popover-open', i)) {
      i += ':popover-open'.length;
      if (!el._popoverOpen) return false;
    } else {
      return false;
    }
  }
  return true;
}

function matchesSingleComplex(el, tokens) {
  if (!el || el.nodeType !== 1 || tokens.length === 0) return false;
  let idx = tokens.length - 1;
  if (!matchesCompound(el, tokens[idx])) return false;
  idx--;
  let cur = el;
  while (idx >= 0) {
    const combinator = tokens[idx--];
    const targetCompound = tokens[idx--];
    if (combinator === '>') {
      cur = cur.parentElement;
      if (!cur || !matchesCompound(cur, targetCompound)) return false;
    } else {
      let ancestor = cur.parentElement;
      let matched = false;
      while (ancestor) {
        if (matchesCompound(ancestor, targetCompound)) {
          cur = ancestor;
          matched = true;
          break;
        }
        ancestor = ancestor.parentElement;
      }
      if (!matched) return false;
    }
  }
  return true;
}

function matchesSelector(el, selector) {
  if (!el || el.nodeType !== 1 || !selector) return false;
  const list = splitSelectorList(selector);
  for (let i = 0; i < list.length; i++) {
    if (matchesSingleComplex(el, tokenizeComplexSelector(list[i]))) return true;
  }
  return false;
}

class MockEvent {
  constructor(type, init = {}) {
    this.type = type;
    this.bubbles = Boolean(init.bubbles);
    this.cancelable = Boolean(init.cancelable);
    this.defaultPrevented = false;
    this.propagationStopped = false;
    this.target = init.target || null;
    this.currentTarget = null;
    this.altKey = Boolean(init.altKey);
    this.shiftKey = Boolean(init.shiftKey);
    this.ctrlKey = Boolean(init.ctrlKey);
    this.metaKey = Boolean(init.metaKey);
    this.key = init.key || '';
    this.code = init.code || '';
    this.keyCode = init.keyCode || 0;
    this.isComposing = Boolean(init.isComposing);
    this.deltaX = init.deltaX || 0;
    this.deltaY = init.deltaY || 0;
    this.deltaMode = init.deltaMode || 0;
    this.newState = init.newState;
    this.oldState = init.oldState;
  }
  preventDefault() {
    if (this.cancelable) this.defaultPrevented = true;
  }
  stopPropagation() {
    this.propagationStopped = true;
  }
}

class MockTextNode {
  constructor(text, ownerDocument) {
    this.nodeType = 3;
    this.textContent = String(text || '');
    this.parentNode = null;
    this.ownerDocument = ownerDocument;
  }
  get parentElement() {
    return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
  }
  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }
}

class MockElement {
  constructor(tagName, ownerDocument, options = {}) {
    this.nodeType = 1;
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.childNodes = [];
    this._attrs = new Map();
    this._classes = new Set();
    this._listeners = new Map();
    this.style = {};
    this._value = '';
    this._checked = false;
    this._rect = { top: 60, bottom: 96, left: 20, right: 160, width: 140, height: 36 };
    this.scrollLeft = 0;
    this.scrollWidth = 0;
    this.clientWidth = 0;
    this.offsetWidth = 0;
    this.offsetHeight = 0;
    this._popoverOpen = false;
    this._computedStyle = options.computedStyle || { overflowX: 'visible', overflowY: 'visible' };

    if (options.enableNativePopover !== false) {
      this.showPopover = () => {
        this._popoverOpen = true;
        this.ownerDocument._popoverCalls.show++;
      };
      this.hidePopover = () => {
        if (this._popoverOpen) {
          this._popoverOpen = false;
          this.ownerDocument._popoverCalls.hide++;
          this.dispatchEvent(new MockEvent('toggle', { bubbles: false, newState: 'closed', oldState: 'open' }));
        }
      };
    }

    const self = this;
    this.classList = {
      add(...classes) {
        for (const c of classes) if (c) self._classes.add(c);
        self._syncClassAttr();
      },
      remove(...classes) {
        for (const c of classes) self._classes.delete(c);
        self._syncClassAttr();
      },
      toggle(c, force) {
        if (force === true) self._classes.add(c);
        else if (force === false) self._classes.delete(c);
        else if (self._classes.has(c)) self._classes.delete(c);
        else self._classes.add(c);
        self._syncClassAttr();
        return self._classes.has(c);
      },
      contains(c) { return self._classes.has(c); },
      forEach(fn) { self._classes.forEach(fn); },
      get length() { return self._classes.size; },
      [Symbol.iterator]() { return self._classes[Symbol.iterator](); }
    };

    this.dataset = new Proxy({}, {
      get(_t, prop) {
        if (typeof prop !== 'string') return undefined;
        const kebab = prop.replace(/([A-Z])/g, '-$1').toLowerCase();
        return self._attrs.get('data-' + kebab);
      },
      set(_t, prop, val) {
        if (typeof prop !== 'string') return false;
        const kebab = prop.replace(/([A-Z])/g, '-$1').toLowerCase();
        self._attrs.set('data-' + kebab, String(val));
        return true;
      },
      deleteProperty(_t, prop) {
        if (typeof prop !== 'string') return false;
        const kebab = prop.replace(/([A-Z])/g, '-$1').toLowerCase();
        self._attrs.delete('data-' + kebab);
        return true;
      },
      has(_t, prop) {
        if (typeof prop !== 'string') return false;
        const kebab = prop.replace(/([A-Z])/g, '-$1').toLowerCase();
        return self._attrs.has('data-' + kebab);
      }
    });
  }

  _syncClassAttr() {
    if (this._classes.size === 0) this._attrs.delete('class');
    else this._attrs.set('class', Array.from(this._classes).join(' '));
  }

  get isConnected() {
    let cur = this;
    while (cur) {
      if (cur === this.ownerDocument.documentElement) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  get id() { return this._attrs.get('id') || ''; }
  set id(val) { this.setAttribute('id', val); }
  get className() { return this._attrs.get('class') || ''; }
  set className(val) { this.setAttribute('class', val); }
  get hidden() { return this.hasAttribute('hidden'); }
  set hidden(val) { if (val) this.setAttribute('hidden', ''); else this.removeAttribute('hidden'); }
  get href() { return this._attrs.get('href') || ''; }
  set href(val) { this.setAttribute('href', val); }
  get checked() { return this._checked; }
  set checked(val) { this._checked = Boolean(val); }

  get value() {
    if (this.tagName === 'SELECT' && !this._valueExplicit) {
      const opt = this.querySelector('option');
      return opt ? opt.value : '';
    }
    if (this.tagName === 'OPTION' && !this._valueExplicit) {
      return this._attrs.has('value') ? this._attrs.get('value') : this.textContent;
    }
    return this._value;
  }
  set value(val) {
    this._valueExplicit = true;
    this._value = String(val ?? '');
    this._attrs.set('value', this._value);
  }

  get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; }
  get children() { return this.childNodes.filter(n => n.nodeType === 1); }
  get firstChild() { return this.childNodes[0] || null; }
  get firstElementChild() { return this.childNodes.find(n => n.nodeType === 1) || null; }

  getAttribute(name) {
    const key = String(name).toLowerCase();
    return this._attrs.has(key) ? this._attrs.get(key) : null;
  }
  setAttribute(name, val) {
    const key = String(name).toLowerCase();
    const strVal = String(val ?? '');
    this._attrs.set(key, strVal);
    if (key === 'class') this._classes = new Set(strVal.split(/\s+/).filter(Boolean));
    else if (key === 'value') { this._value = strVal; this._valueExplicit = true; }
    else if (key === 'checked') { this._checked = true; }
  }
  removeAttribute(name) {
    const key = String(name).toLowerCase();
    this._attrs.delete(key);
    if (key === 'class') this._classes.clear();
  }
  hasAttribute(name) { return this._attrs.has(String(name).toLowerCase()); }

  appendChild(node) {
    if (!node) return node;
    if (node.parentNode) node.parentNode.removeChild(node);
    node.parentNode = this;
    this.childNodes.push(node);
    this.ownerDocument._notifyMutation(this, [node], []);
    return node;
  }
  insertBefore(newNode, refNode) {
    if (!refNode) return this.appendChild(newNode);
    const idx = this.childNodes.indexOf(refNode);
    if (idx === -1) return this.appendChild(newNode);
    if (newNode.parentNode) newNode.parentNode.removeChild(newNode);
    newNode.parentNode = this;
    this.childNodes.splice(idx, 0, newNode);
    this.ownerDocument._notifyMutation(this, [newNode], []);
    return newNode;
  }
  removeChild(node) {
    const idx = this.childNodes.indexOf(node);
    if (idx === -1) return node;
    this.childNodes.splice(idx, 1);
    node.parentNode = null;
    this.ownerDocument._notifyMutation(this, [], [node]);
    return node;
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  prepend(...nodes) {
    const ref = this.firstChild;
    for (const n of nodes) {
      this.insertBefore(typeof n === 'string' ? new MockTextNode(n, this.ownerDocument) : n, ref);
    }
  }
  contains(other) {
    let cur = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  get textContent() { return this.childNodes.map(n => n.textContent).join(''); }
  set textContent(val) {
    const removed = this.childNodes.slice();
    for (const n of removed) n.parentNode = null;
    this.childNodes = [];
    const added = [];
    const str = val === null || val === undefined ? '' : String(val);
    if (str.length > 0) {
      const txt = new MockTextNode(str, this.ownerDocument);
      txt.parentNode = this;
      this.childNodes.push(txt);
      added.push(txt);
    }
    if (removed.length > 0 || added.length > 0) this.ownerDocument._notifyMutation(this, added, removed);
  }

  get innerHTML() {
    return this.childNodes.map(n => (n.nodeType === 3 ? n.textContent : `<${n.tagName.toLowerCase()}>${n.innerHTML}</${n.tagName.toLowerCase()}>`)).join('');
  }
  set innerHTML(html) {
    const removed = this.childNodes.slice();
    for (const n of removed) n.parentNode = null;
    this.childNodes = [];
    const parsedNodes = parseHtmlFragment(String(html || ''), this.ownerDocument, {
      enableNativePopover: this.ownerDocument._enableNativePopover
    });
    for (const n of parsedNodes) {
      n.parentNode = this;
      this.childNodes.push(n);
    }
    if (removed.length > 0 || parsedNodes.length > 0) this.ownerDocument._notifyMutation(this, parsedNodes, removed);
  }

  matches(selector) { return matchesSelector(this, selector); }
  closest(selector) {
    let cur = this;
    while (cur && cur.nodeType === 1) {
      if (matchesSelector(cur, selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }
  querySelectorAll(selector) {
    const parsedList = splitSelectorList(selector).map(tokenizeComplexSelector);
    const results = [];
    const walk = (node) => {
      for (let i = 0; i < node.childNodes.length; i++) {
        const child = node.childNodes[i];
        if (child.nodeType === 1) {
          for (let s = 0; s < parsedList.length; s++) {
            if (matchesSingleComplex(child, parsedList[s])) {
              results.push(child);
              break;
            }
          }
          walk(child);
        }
      }
    };
    walk(this);
    return results;
  }
  querySelector(selector) {
    const parsedList = splitSelectorList(selector).map(tokenizeComplexSelector);
    const walk = (node) => {
      for (let i = 0; i < node.childNodes.length; i++) {
        const child = node.childNodes[i];
        if (child.nodeType === 1) {
          for (let s = 0; s < parsedList.length; s++) {
            if (matchesSingleComplex(child, parsedList[s])) return child;
          }
          const found = walk(child);
          if (found) return found;
        }
      }
      return null;
    };
    return walk(this);
  }

  addEventListener(type, fn, options) {
    const useCapture = typeof options === 'boolean' ? options : Boolean(options && options.capture);
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push({ fn, useCapture });
  }
  removeEventListener(type, fn, options) {
    const useCapture = typeof options === 'boolean' ? options : Boolean(options && options.capture);
    const arr = this._listeners.get(type);
    if (!arr) return;
    this._listeners.set(type, arr.filter(l => !(l.fn === fn && l.useCapture === useCapture)));
  }
  dispatchEvent(event) {
    event.target = event.target || this;
    const pathChain = [];
    let cur = this;
    while (cur) {
      pathChain.push(cur);
      cur = cur.parentElement;
    }
    pathChain.push(this.ownerDocument);
    pathChain.push(this.ownerDocument.defaultView);

    for (let i = pathChain.length - 1; i >= 1 && !event.propagationStopped; i--) {
      const target = pathChain[i];
      const list = target && target._listeners ? target._listeners.get(event.type) : null;
      if (list) {
        event.currentTarget = target;
        for (const l of list.slice()) {
          if (l.useCapture) l.fn.call(target, event);
          if (event.propagationStopped) break;
        }
      }
    }
    const limit = event.bubbles ? pathChain.length : 1;
    for (let i = 0; i < limit && !event.propagationStopped; i++) {
      const target = pathChain[i];
      if (!target) continue;
      event.currentTarget = target;
      const list = target._listeners ? target._listeners.get(event.type) : null;
      if (list) {
        for (const l of list.slice()) {
          if (!l.useCapture || i === 0) l.fn.call(target, event);
          if (event.propagationStopped) break;
        }
      }
    }
    return !event.defaultPrevented;
  }

  click(eventInit = {}) {
    return this.dispatchEvent(new MockEvent('click', { bubbles: true, cancelable: true, ...eventInit }));
  }
  focus() { this.ownerDocument.activeElement = this; }
  setSelectionRange() {}
  scrollIntoView() {}
  getBoundingClientRect() { return this._rect; }
  scrollBy(xOrOpts, y = 0) {
    const dx = (typeof xOrOpts === 'object' && xOrOpts !== null) ? (xOrOpts.left || 0) : (xOrOpts || 0);
    const maxScroll = Math.max(0, (this.scrollWidth || 0) - (this.clientWidth || 0));
    this.scrollLeft = Math.max(0, Math.min(maxScroll, (this.scrollLeft || 0) + dx));
    if (y) {}
  }
}

function parseHtmlFragment(html, doc, opts = {}) {
  const rootChildren = [];
  const stack = [{ childNodes: rootChildren }];
  const tagRegex = /<\/?([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g;
  let match;
  while ((match = tagRegex.exec(html)) !== null) {
    if (match[3] !== undefined) {
      const text = decodeHtmlEntities(match[3]);
      if (text) {
        const parent = stack[stack.length - 1];
        const tn = new MockTextNode(text, doc);
        if (parent.nodeType === 1) tn.parentNode = parent;
        parent.childNodes.push(tn);
      }
      continue;
    }
    const full = match[0];
    const tagName = match[1].toLowerCase();
    const attrStr = match[2] || '';
    const isClosing = full.startsWith('</');
    const isSelfClosing = full.endsWith('/>') || VOID_TAGS.has(tagName);
    if (isClosing) {
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].tagName === tagName.toUpperCase()) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    const el = new MockElement(tagName, doc, { enableNativePopover: opts.enableNativePopover });
    const attrRegex = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
    let aMatch;
    while ((aMatch = attrRegex.exec(attrStr)) !== null) {
      const attrName = aMatch[1];
      if (!attrName || attrName === '/') continue;
      const attrVal = aMatch[2] !== undefined
        ? decodeHtmlEntities(aMatch[2])
        : (aMatch[3] !== undefined ? decodeHtmlEntities(aMatch[3]) : (aMatch[4] || ''));
      el.setAttribute(attrName, attrVal);
    }
    const parent = stack[stack.length - 1];
    if (parent.nodeType === 1) el.parentNode = parent;
    parent.childNodes.push(el);
    if (!isSelfClosing) stack.push(el);
  }
  return rootChildren;
}

function createOptionCHarness(initialData = {}, options = {}) {
  let virtualNow = 1700000000000;
  let nextTimerId = 1;
  const timers = new Map();
  const mutationObservers = new Set();
  const intersectionObservers = new Set();
  const resizeObservers = new Set();
  let mutationMicrotaskScheduled = false;

  const enableNativePopover = options.enableNativePopover !== false;

  const stats = {
    getAllDataCalls: 0,
    updateSettingsCalls: 0,
    updateSettingsPayloads: [],
    popoverCalls: { show: 0, hide: 0 },
    resizeObserverCreated: 0,
    resizeObserverDisconnected: 0
  };

  class MockDate extends Date {
    constructor(...args) {
      if (args.length === 0) super(virtualNow);
      else super(...args);
    }
    static now() { return virtualNow; }
  }

  function vSetTimeout(fn, delay = 0) {
    const id = nextTimerId++;
    timers.set(id, { id, fireAt: virtualNow + Math.max(0, Number(delay) || 0), interval: null, fn });
    return id;
  }
  function vClearTimeout(id) { timers.delete(id); }
  function vSetInterval(fn, delay = 0) {
    const id = nextTimerId++;
    const step = Math.max(1, Number(delay) || 1);
    timers.set(id, { id, fireAt: virtualNow + step, interval: step, fn });
    return id;
  }
  function vClearInterval(id) { timers.delete(id); }
  function vRequestAnimationFrame(fn) { return vSetTimeout(() => fn(virtualNow), 1); }
  function vCancelAnimationFrame(id) { vClearTimeout(id); }

  function scheduleMutationDelivery() {
    if (mutationMicrotaskScheduled) return;
    mutationMicrotaskScheduled = true;
    queueMicrotask(() => {
      mutationMicrotaskScheduled = false;
      for (const obs of Array.from(mutationObservers)) {
        if (!obs._active || obs._pending.length === 0) continue;
        const records = obs._pending.splice(0, obs._pending.length);
        obs._callback(records, obs);
      }
    });
  }

  class MockMutationObserver {
    constructor(cb) { this._callback = cb; this._targets = []; this._pending = []; this._active = false; mutationObservers.add(this); }
    observe(target, opts = {}) { this._active = true; this._targets.push({ target, options: opts }); }
    disconnect() { this._active = false; this._targets = []; this._pending = []; }
    takeRecords() { return this._pending.splice(0, this._pending.length); }
  }

  class MockIntersectionObserver {
    constructor(cb, opts = {}) { this._callback = cb; this._options = opts; this._targets = new Set(); this._disconnected = false; intersectionObservers.add(this); }
    observe(el) { if (!this._disconnected && el) this._targets.add(el); }
    unobserve(el) { this._targets.delete(el); }
    disconnect() { this._disconnected = true; this._targets.clear(); }
  }

  class MockResizeObserver {
    constructor(cb) {
      this._callback = cb;
      this._targets = new Set();
      this._disconnected = false;
      stats.resizeObserverCreated++;
      resizeObservers.add(this);
    }
    observe(el) { if (!this._disconnected && el) this._targets.add(el); }
    unobserve(el) { this._targets.delete(el); }
    disconnect() {
      if (!this._disconnected) {
        this._disconnected = true;
        this._targets.clear();
        stats.resizeObserverDisconnected++;
      }
    }
  }

  const doc = {
    nodeType: 9,
    readyState: 'complete',
    hidden: false,
    title: 'Subscriptions - YouTube',
    activeElement: null,
    _listeners: new Map(),
    _enableNativePopover: enableNativePopover,
    _popoverCalls: stats.popoverCalls,
    _notifyMutation(target, addedNodes, removedNodes) {
      if (addedNodes.length === 0 && removedNodes.length === 0) return;
      let queued = false;
      for (const obs of mutationObservers) {
        if (!obs._active) continue;
        for (const entry of obs._targets) {
          if (!entry.options.childList) continue;
          const match = entry.target === target || (entry.options.subtree && entry.target.contains(target));
          if (match) {
            obs._pending.push({ type: 'childList', target, addedNodes: addedNodes.slice(), removedNodes: removedNodes.slice() });
            queued = true;
            break;
          }
        }
      }
      if (queued) scheduleMutationDelivery();
    },
    createElement(tag) { return new MockElement(tag, doc, { enableNativePopover }); },
    createTextNode(text) { return new MockTextNode(text, doc); },
    getElementById(id) {
      if (!id) return null;
      const walk = (node) => {
        for (let i = 0; i < node.childNodes.length; i++) {
          const c = node.childNodes[i];
          if (c.nodeType === 1) {
            if (c.id === id) return c;
            const found = walk(c);
            if (found) return found;
          }
        }
        return null;
      };
      return walk(doc.documentElement);
    },
    querySelector(sel) { return doc.documentElement.querySelector(sel); },
    querySelectorAll(sel) { return doc.documentElement.querySelectorAll(sel); },
    contains(other) { return doc.documentElement.contains(other); },
    addEventListener(type, fn, opts) {
      const useCapture = typeof opts === 'boolean' ? opts : Boolean(opts && opts.capture);
      if (!doc._listeners.has(type)) doc._listeners.set(type, []);
      doc._listeners.get(type).push({ fn, useCapture });
    },
    removeEventListener(type, fn, opts) {
      const useCapture = typeof opts === 'boolean' ? opts : Boolean(opts && opts.capture);
      const arr = doc._listeners.get(type);
      if (!arr) return;
      doc._listeners.set(type, arr.filter(l => !(l.fn === fn && l.useCapture === useCapture)));
    },
    dispatchEvent(ev) {
      ev.target = ev.target || doc;
      ev.currentTarget = doc;
      const arr = doc._listeners.get(ev.type);
      if (arr) for (const l of arr.slice()) l.fn.call(doc, ev);
      return !ev.defaultPrevented;
    }
  };

  doc.documentElement = new MockElement('html', doc, { enableNativePopover });
  doc.documentElement.parentNode = doc;
  doc.head = new MockElement('head', doc, { enableNativePopover });
  doc.body = new MockElement('body', doc, { enableNativePopover });
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);

  const win = {
    document: doc,
    location: {
      pathname: options.pathname || '/feed/subscriptions',
      href: `https://www.youtube.com${options.pathname || '/feed/subscriptions'}`,
      search: '',
      hash: ''
    },
    innerHeight: options.innerHeight || 720,
    innerWidth: options.innerWidth || 1280,
    scrollY: 0,
    pageYOffset: 0,
    _listeners: new Map(),
    Event: MockEvent,
    CustomEvent: class MockCustomEvent extends MockEvent {
      constructor(type, init = {}) { super(type, init); this.detail = init.detail; }
    },
    getComputedStyle(el) {
      return el && el._computedStyle ? el._computedStyle : { overflowX: 'visible', overflowY: 'visible' };
    },
    addEventListener(type, fn, opts) {
      const useCapture = typeof opts === 'boolean' ? opts : Boolean(opts && opts.capture);
      if (!win._listeners.has(type)) win._listeners.set(type, []);
      win._listeners.get(type).push({ fn, useCapture });
    },
    removeEventListener(type, fn, opts) {
      const useCapture = typeof opts === 'boolean' ? opts : Boolean(opts && opts.capture);
      const arr = win._listeners.get(type);
      if (!arr) return;
      win._listeners.set(type, arr.filter(l => !(l.fn === fn && l.useCapture === useCapture)));
    },
    dispatchEvent(ev) {
      ev.target = ev.target || win;
      ev.currentTarget = win;
      const arr = win._listeners.get(ev.type);
      if (arr) for (const l of arr.slice()) l.fn.call(win, ev);
      return !ev.defaultPrevented;
    },
    scrollTo() {},
    scrollBy() {}
  };
  doc.defaultView = win;

  const store = {
    yt_initialized: true,
    yt_folders: JSON.parse(JSON.stringify(initialData.folders || [])),
    yt_channels: JSON.parse(JSON.stringify(initialData.channels || {})),
    yt_settings: Object.assign({
      showInSidebar: true,
      showFeedFilter: true,
      hideWatched: false,
      hideShorts: false,
      onlyLive: false,
      activeFeedFolderId: 'all',
      selectedFeedFolderIds: [],
      mutedFeedFolderIds: [],
      feedDurationFilter: 'all',
      feedFilterExpanded: false,
      expandedFolders: {}
    }, initialData.settings || {})
  };

  const storageListeners = [];
  const runtimeListeners = [];

  const chrome = {
    storage: {
      local: {
        get: (keys, cb) => {
          const res = {};
          if (!keys) Object.assign(res, JSON.parse(JSON.stringify(store)));
          else if (Array.isArray(keys)) keys.forEach(k => { if (store[k] !== undefined) res[k] = JSON.parse(JSON.stringify(store[k])); });
          else if (typeof keys === 'string') { if (store[keys] !== undefined) res[keys] = JSON.parse(JSON.stringify(store[keys])); }
          if (cb) cb(res);
          return Promise.resolve(res);
        },
        set: (obj, cb) => {
          const changes = {};
          for (const k of Object.keys(obj)) {
            const oldValue = store[k] !== undefined ? JSON.parse(JSON.stringify(store[k])) : undefined;
            const newValue = JSON.parse(JSON.stringify(obj[k]));
            store[k] = newValue;
            changes[k] = { oldValue, newValue };
          }
          storageListeners.forEach(fn => fn(changes, 'local'));
          if (cb) cb();
          return Promise.resolve();
        }
      },
      onChanged: { addListener: fn => storageListeners.push(fn) }
    },
    runtime: {
      id: 'test-option-c',
      sendMessage: () => Promise.resolve(),
      onMessage: { addListener: fn => runtimeListeners.push(fn) }
    }
  };

  const YTFolderStorage = {
    async init() {},
    async getAllData() {
      stats.getAllDataCalls++;
      return {
        folders: JSON.parse(JSON.stringify(store.yt_folders)),
        channels: JSON.parse(JSON.stringify(store.yt_channels)),
        settings: JSON.parse(JSON.stringify(store.yt_settings))
      };
    },
    async getFolders() { return JSON.parse(JSON.stringify(store.yt_folders)); },
    async getChannels() { return JSON.parse(JSON.stringify(store.yt_channels)); },
    async getSettings() { return JSON.parse(JSON.stringify(store.yt_settings)); },
    async updateSettings(partial) {
      stats.updateSettingsCalls++;
      stats.updateSettingsPayloads.push(JSON.parse(JSON.stringify(partial)));
      const next = Object.assign({}, store.yt_settings, partial);
      await chrome.storage.local.set({ yt_settings: next });
      win.dispatchEvent(new win.CustomEvent('yt-folders-storage-updated'));
      return JSON.parse(JSON.stringify(next));
    },
    normalizeFolderIconAndName: YT_INITIAL_DATA.YTFolderUtils.normalizeFolderIconAndName,
    sanitizeAvatarUrl: YT_INITIAL_DATA.YTFolderUtils.sanitizeAvatarUrl
  };

  const contextObj = {
    window: win,
    document: doc,
    chrome,
    YTFolderStorage,
    YTFolderUtils: YT_INITIAL_DATA.YTFolderUtils,
    YT_DEFAULT_AVATAR: YT_INITIAL_DATA.YT_DEFAULT_AVATAR,
    isSystemActionTitle: YT_INITIAL_DATA.isSystemActionTitle,
    MutationObserver: MockMutationObserver,
    IntersectionObserver: MockIntersectionObserver,
    ResizeObserver: MockResizeObserver,
    CSS: { supports: (prop, val) => prop === 'overflow' && val === 'clip' },
    Event: win.Event,
    CustomEvent: win.CustomEvent,
    URL,
    Date: MockDate,
    setTimeout: vSetTimeout,
    clearTimeout: vClearTimeout,
    setInterval: vSetInterval,
    clearInterval: vClearInterval,
    requestAnimationFrame: vRequestAnimationFrame,
    cancelAnimationFrame: vCancelAnimationFrame,
    console,
    Map, Set, WeakMap, Array, Object, String, Number, Boolean, Promise, JSON, Math, RegExp, Error
  };
  win.MutationObserver = MockMutationObserver;
  win.IntersectionObserver = MockIntersectionObserver;
  win.ResizeObserver = MockResizeObserver;
  win.setTimeout = vSetTimeout;
  win.clearTimeout = vClearTimeout;
  win.setInterval = vSetInterval;
  win.clearInterval = vClearInterval;
  win.requestAnimationFrame = vRequestAnimationFrame;
  win.cancelAnimationFrame = vCancelAnimationFrame;

  const vmContext = vm.createContext(contextObj);

  async function flushMicrotasks(rounds = 8) {
    for (let i = 0; i < rounds; i++) await Promise.resolve();
  }

  async function advanceTime(ms) {
    const targetTime = virtualNow + ms;
    await flushMicrotasks();
    while (true) {
      let nextEntry = null;
      for (const entry of timers.values()) {
        if (entry.fireAt <= targetTime) {
          if (!nextEntry || entry.fireAt < nextEntry.fireAt || (entry.fireAt === nextEntry.fireAt && entry.id < nextEntry.id)) {
            nextEntry = entry;
          }
        }
      }
      if (!nextEntry) break;
      virtualNow = nextEntry.fireAt;
      if (nextEntry.interval !== null) nextEntry.fireAt = virtualNow + nextEntry.interval;
      else timers.delete(nextEntry.id);
      nextEntry.fn();
      await flushMicrotasks();
    }
    virtualNow = targetTime;
    await flushMicrotasks();
  }

  function triggerResize(target) {
    let fired = 0;
    for (const obs of resizeObservers) {
      if (!obs._disconnected && obs._targets.has(target)) {
        obs._callback([{ target }], obs);
        fired++;
      }
    }
    return fired;
  }

  function sendRuntimeMessage(msg) {
    let responsePayload = null;
    for (const fn of runtimeListeners) {
      fn(msg, { id: 'test-option-c' }, (res) => { responsePayload = res; });
    }
    return responsePayload;
  }

  function emitExternalFoldersChange(nextFolders) {
    const oldVal = JSON.parse(JSON.stringify(store.yt_folders));
    const newVal = JSON.parse(JSON.stringify(nextFolders));
    store.yt_folders = newVal;
    storageListeners.forEach(fn => fn({ yt_folders: { oldValue: oldVal, newValue: newVal } }, 'local'));
  }

  return {
    doc, win, store, stats, MockEvent, resizeObservers,
    startContentScript: () => vm.runInContext(contentJsSource, vmContext, { filename: 'scripts/content.js' }),
    advanceTime,
    triggerResize,
    sendRuntimeMessage,
    emitExternalFoldersChange
  };
}

// ---------------------------------------------------------------------------
// 3. DOM Fixtures
// ---------------------------------------------------------------------------
function createGuideSidebar(doc) {
  const guide = doc.createElement('ytd-guide-renderer');
  const sections = doc.createElement('div');
  sections.id = 'sections';
  sections.appendChild(doc.createElement('ytd-guide-section-renderer'));
  sections.appendChild(doc.createElement('ytd-guide-section-renderer'));
  guide.appendChild(sections);
  doc.body.appendChild(guide);
  return sections;
}

function createSubscriptionsFeedDom(doc, { withStickyAncestors = false } = {}) {
  const browse = doc.createElement('ytd-browse');
  browse.setAttribute('page-subtype', 'subscriptions');
  if (withStickyAncestors) {
    browse._computedStyle = { overflowX: 'hidden', overflowY: 'hidden' };
  }

  const twoCol = doc.createElement('ytd-two-column-browse-results-renderer');
  if (withStickyAncestors) {
    twoCol._computedStyle = { overflowX: 'hidden', overflowY: 'hidden' };
  }

  const scrollingWrap = doc.createElement('div');
  if (withStickyAncestors) {
    scrollingWrap._computedStyle = { overflowX: 'visible', overflowY: 'auto' };
  }

  const richGrid = doc.createElement('ytd-rich-grid-renderer');
  if (withStickyAncestors) {
    richGrid._computedStyle = { overflowX: 'hidden', overflowY: 'hidden' };
  }

  const contents = doc.createElement('div');
  contents.id = 'contents';
  richGrid.appendChild(contents);
  scrollingWrap.appendChild(richGrid);
  twoCol.appendChild(scrollingWrap);
  browse.appendChild(twoCol);
  doc.body.appendChild(browse);
  return { browse, twoCol, scrollingWrap, richGrid, contents };
}

function createVideoCard(doc, {
  videoId = 'v1',
  channelHandle = '@chanA',
  channelName = 'Channel A',
  title = 'Sample Video',
  durationText = '10:00',
  isShort = false,
  isWatched = false,
  isLive = false
} = {}) {
  const card = doc.createElement('ytd-rich-item-renderer');
  const thumb = doc.createElement('a');
  thumb.id = 'thumbnail';
  thumb.setAttribute('href', isShort ? `/shorts/${videoId}` : `/watch?v=${videoId}`);
  card.appendChild(thumb);

  const titleLink = doc.createElement('a');
  titleLink.id = 'video-title';
  titleLink.setAttribute('href', isShort ? `/shorts/${videoId}` : `/watch?v=${videoId}`);
  titleLink.textContent = title;
  card.appendChild(titleLink);

  if (durationText) {
    const badge = doc.createElement('span');
    badge.className = 'yt-badge-shape__text';
    badge.textContent = durationText;
    const badgeWrap = doc.createElement('badge-shape');
    badgeWrap.appendChild(badge);
    card.appendChild(badgeWrap);
  }

  if (isWatched) {
    const prog = doc.createElement('ytd-thumbnail-overlay-resume-playback-renderer');
    const bar = doc.createElement('div');
    bar.id = 'progress';
    bar.style.width = '100%';
    prog.appendChild(bar);
    card.appendChild(prog);
  }

  if (isLive) {
    const liveBadge = doc.createElement('ytd-badge-supported-renderer');
    liveBadge.textContent = 'LIVE';
    card.appendChild(liveBadge);
  }

  const lockupMeta = doc.createElement('yt-lockup-metadata-view-model');
  const a = doc.createElement('a');
  a.setAttribute('href', `/${channelHandle}`);
  a.textContent = channelName;
  lockupMeta.appendChild(a);
  card.appendChild(lockupMeta);
  return card;
}

function createGridRow(doc, cards = []) {
  const row = doc.createElement('ytd-rich-grid-row');
  const rowContents = doc.createElement('div');
  rowContents.id = 'contents';
  row.appendChild(rowContents);
  cards.forEach(c => rowContents.appendChild(c));
  return row;
}

function isCardHidden(card) {
  return (
    card.classList.contains('yt-org-card-hidden') ||
    card.classList.contains('yt-org-hidden') ||
    card.classList.contains('yt-org-hidden-watched') ||
    card.classList.contains('yt-org-hidden-shorts') ||
    card.classList.contains('yt-org-hidden-nonlive') ||
    card.classList.contains('yt-org-hidden-live') ||
    card.classList.contains('yt-org-hidden-duration') ||
    card.classList.contains('yt-org-hidden-search')
  );
}

const SAMPLE_DATA = {
  folders: [
    { id: 'folder_a', name: 'Tech & Code', icon: '💻', color: '#2196f3', channels: ['UC_A'] },
    { id: 'folder_b', name: 'Gaming Hub', icon: '🎮', color: '#4caf50', channels: ['UC_B'] },
    { id: 'folder_c', name: 'Music Live', icon: '🎵', color: '#9c27b0', channels: ['UC_C'] }
  ],
  channels: {
    UC_A: { id: 'UC_A', name: 'Alpha Tech', handle: '@chanA', isSubscribed: true },
    UC_B: { id: 'UC_B', name: 'Beta Games', handle: '@chanB', isSubscribed: true },
    UC_C: { id: 'UC_C', name: 'Gamma Music', handle: '@chanC', isSubscribed: true }
  }
};

// ---------------------------------------------------------------------------
// 4. Test Suites
// ---------------------------------------------------------------------------
async function test1OptionCLayoutAndStickyAncestors() {
  console.log('▶ [Test 1] Option C DOM layout & sticky ancestor overflow->clip conversion...');
  const h = createOptionCHarness(SAMPLE_DATA);
  createGuideSidebar(h.doc);
  h.doc.body._computedStyle = { overflowX: 'hidden', overflowY: 'hidden' };
  h.doc.documentElement._computedStyle = { overflowX: 'hidden', overflowY: 'hidden' };
  const { browse, twoCol, scrollingWrap, richGrid, contents } = createSubscriptionsFeedDom(h.doc, { withStickyAncestors: true });

  contents.appendChild(createGridRow(h.doc, [
    createVideoCard(h.doc, { videoId: 'v1', channelHandle: '@chanA', channelName: 'Alpha Tech' })
  ]));

  h.startContentScript();
  await h.advanceTime(80);

  const container = h.doc.getElementById('yt-org-feed-filter-container');
  assert(container, '#yt-org-feed-filter-container must be mounted');
  const bar = h.doc.getElementById('yt-org-feed-filter-bar');
  assert(bar && bar.classList.contains('yt-org-feed-filter-wrapper'), '#yt-org-feed-filter-bar.yt-org-feed-filter-wrapper must exist');

  assert(bar.querySelector('.yt-org-control-row .yt-org-control-left #yt-org-btn-all-folders'), 'All-folders trigger missing');
  assert(bar.querySelector('.yt-org-control-row .yt-org-control-left #yt-org-feed-search-input'), 'Search input missing');
  assert(bar.querySelector('.yt-org-control-row .yt-org-control-right #yt-org-btn-filters'), 'Filters trigger missing');
  assert(bar.querySelector('.yt-org-control-row .yt-org-control-right #yt-org-btn-expand-chips'), 'Expand toggle missing');
  const resetBtn = bar.querySelector('.yt-org-control-row .yt-org-control-right #yt-org-btn-reset-filters');
  assert(resetBtn && resetBtn.style.display === 'none', 'Reset button must exist and stay hidden when inactive');

  assert(bar.querySelector('.yt-org-chips-row .yt-org-chips-rail-wrap #yt-org-rail-arrow-left'), 'Left scroll arrow missing');
  assert(bar.querySelector('.yt-org-chips-row .yt-org-chips-rail-wrap .yt-org-chips-scroll'), 'Chips scroll rail missing');
  assert(bar.querySelector('.yt-org-chips-row .yt-org-chips-rail-wrap #yt-org-rail-arrow-right'), 'Right scroll arrow missing');

  const pillsRow = bar.querySelector('#yt-org-active-pills-row.yt-org-active-pills-row');
  assert(pillsRow && pillsRow.style.display === 'none', 'Active pills row must exist and hide when no filter is active');

  // Sticky ancestor clipping verification
  assert.strictEqual(richGrid.style.overflowY, 'clip', 'richGrid overflowY:hidden must become clip');
  assert.strictEqual(richGrid.style.overflowX, 'clip', 'richGrid overflowX:hidden must become clip');
  assert.strictEqual(scrollingWrap.style.overflowY, undefined, 'Scrolling overflowY:auto container must not be altered');
  assert.strictEqual(twoCol.style.overflowY, 'clip', 'twoCol overflowY:hidden must become clip');
  assert.strictEqual(browse.style.overflowY, 'clip', 'browse overflowY:hidden must become clip');
  assert.strictEqual(h.doc.body.style.overflowY, undefined, 'body overflow must not be altered');
  assert.strictEqual(h.doc.documentElement.style.overflowY, undefined, 'html overflow must not be altered');
  console.log('  ✅ Test 1 Passed\n');
}

async function test2ExpandCollapseInPlaceAndPersistence() {
  console.log('▶ [Test 2] feedFilterExpanded in-place toggle, persistence & reset preservation...');
  const h = createOptionCHarness(SAMPLE_DATA);
  createGuideSidebar(h.doc);
  const { contents } = createSubscriptionsFeedDom(h.doc);
  contents.appendChild(createGridRow(h.doc, [createVideoCard(h.doc)]));

  h.startContentScript();
  await h.advanceTime(80);

  const barBefore = h.doc.getElementById('yt-org-feed-filter-bar');
  const railWrap = barBefore.querySelector('.yt-org-chips-rail-wrap');
  const expandBtn = h.doc.getElementById('yt-org-btn-expand-chips');
  const rail = barBefore.querySelector('.yt-org-chips-scroll');
  rail.clientWidth = 300;
  rail.scrollWidth = 900;
  h.triggerResize(rail);

  assert.strictEqual(railWrap.classList.contains('yt-org-expanded'), false);
  assert.strictEqual(expandBtn.classList.contains('active'), false);
  assert.strictEqual(expandBtn.textContent, '展開全列 ▾');
  assert.strictEqual(railWrap.getAttribute('data-scroll-end'), '1');

  // Expand in place
  expandBtn.click();
  await h.advanceTime(200);

  assert.strictEqual(h.doc.getElementById('yt-org-feed-filter-bar'), barBefore, 'Expand toggle must NOT rebuild filter bar');
  assert.strictEqual(railWrap.classList.contains('yt-org-expanded'), true);
  assert.strictEqual(expandBtn.classList.contains('active'), true);
  assert.strictEqual(expandBtn.textContent, '收合單列 ▴');
  assert.strictEqual(railWrap.getAttribute('data-scroll-start'), '0', 'Expanded rail must set data-scroll-start="0"');
  assert.strictEqual(railWrap.getAttribute('data-scroll-end'), '0', 'Expanded rail must set data-scroll-end="0"');
  assert.strictEqual(h.store.yt_settings.feedFilterExpanded, true, 'feedFilterExpanded must persist to storage');

  // Activate a folder filter and reset all filters -> feedFilterExpanded must remain true
  h.doc.querySelector('.yt-org-chip[data-folder-id="folder_a"]').click();
  await h.advanceTime(60);
  h.doc.getElementById('yt-org-btn-reset-filters').click();
  await h.advanceTime(60);

  assert.strictEqual(h.store.yt_settings.feedFilterExpanded, true, 'resetAllFeedFilters must preserve feedFilterExpanded layout state');
  assert.strictEqual(railWrap.classList.contains('yt-org-expanded'), true);

  // Fresh instance restores expanded state from settings
  const h2 = createOptionCHarness({
    ...SAMPLE_DATA,
    settings: { feedFilterExpanded: true }
  });
  createGuideSidebar(h2.doc);
  createSubscriptionsFeedDom(h2.doc);
  h2.startContentScript();
  await h2.advanceTime(80);
  assert.strictEqual(
    h2.doc.querySelector('.yt-org-chips-rail-wrap').classList.contains('yt-org-expanded'),
    true,
    'Initial render must restore feedFilterExpanded=true from storage'
  );
  assert.strictEqual(h2.doc.getElementById('yt-org-btn-expand-chips').textContent, '收合單列 ▴');
  console.log('  ✅ Test 2 Passed\n');
}

async function test3WheelScrollButtonsAndResizeObserverCleanup() {
  console.log('▶ [Test 3] Ergonomic wheel handler, </> scroll buttons, data-scroll-start/end & ResizeObserver cleanup...');
  const h = createOptionCHarness(SAMPLE_DATA);
  createGuideSidebar(h.doc);
  createSubscriptionsFeedDom(h.doc);

  h.startContentScript();
  await h.advanceTime(80);

  const railWrap = h.doc.querySelector('.yt-org-chips-rail-wrap');
  const rail = h.doc.querySelector('.yt-org-chips-scroll');
  const leftBtn = h.doc.getElementById('yt-org-rail-arrow-left');
  const rightBtn = h.doc.getElementById('yt-org-rail-arrow-right');

  // Overflowing state at start (scrollLeft = 0, clientWidth = 300, scrollWidth = 900)
  rail.clientWidth = 300;
  rail.scrollWidth = 900;
  rail.scrollLeft = 0;
  assert(h.triggerResize(rail) > 0, 'ResizeObserver must observe .yt-org-chips-scroll');
  assert.strictEqual(railWrap.getAttribute('data-scroll-start'), '0', 'At left start -> data-scroll-start="0"');
  assert.strictEqual(railWrap.getAttribute('data-scroll-end'), '1', 'Can scroll right -> data-scroll-end="1"');

  // 1. Ctrl+wheel zoom must be ignored
  const ctrlWheel = new h.MockEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY: 120 });
  rail.dispatchEvent(ctrlWheel);
  assert.strictEqual(ctrlWheel.defaultPrevented, false, 'Ctrl+wheel zoom must NOT be prevented');
  assert.strictEqual(rail.scrollLeft, 0);

  // 2. Trackpad native horizontal scroll (|deltaX| > |deltaY|) must be ignored
  const trackpadWheel = new h.MockEvent('wheel', { bubbles: true, cancelable: true, deltaX: 90, deltaY: 10 });
  rail.dispatchEvent(trackpadWheel);
  assert.strictEqual(trackpadWheel.defaultPrevented, false, 'Trackpad horizontal deltaX must NOT be prevented');
  assert.strictEqual(rail.scrollLeft, 0);

  // 3. Start boundary pass-through (deltaY < 0 while scrollLeft <= 1)
  const startPassWheel = new h.MockEvent('wheel', { bubbles: true, cancelable: true, deltaY: -60 });
  rail.dispatchEvent(startPassWheel);
  assert.strictEqual(startPassWheel.defaultPrevented, false, 'Upward wheel at start boundary must pass through');

  // 4. Line-mode wheel (deltaMode = 1 -> * 24)
  const lineWheel = new h.MockEvent('wheel', { bubbles: true, cancelable: true, deltaY: 5, deltaMode: 1 });
  rail.dispatchEvent(lineWheel);
  assert.strictEqual(lineWheel.defaultPrevented, true, 'Vertical wheel on overflowing rail must preventDefault');
  assert.strictEqual(rail.scrollLeft, 120, 'deltaMode=1 must scale deltaY by 24 (5 * 24 = 120)');
  assert.strictEqual(railWrap.getAttribute('data-scroll-start'), '1', 'After scrolling right -> data-scroll-start="1"');
  assert.strictEqual(railWrap.getAttribute('data-scroll-end'), '1', 'Still scrollable right -> data-scroll-end="1"');

  // 5. Page-mode wheel (deltaMode = 2 -> * clientWidth)
  const pageWheel = new h.MockEvent('wheel', { bubbles: true, cancelable: true, deltaY: 1, deltaMode: 2 });
  rail.dispatchEvent(pageWheel);
  assert.strictEqual(pageWheel.defaultPrevented, true);
  assert.strictEqual(rail.scrollLeft, 420, 'deltaMode=2 must scale deltaY by clientWidth (120 + 300 = 420)');

  // 6. Click right arrow -> reaches end (600)
  rightBtn.click();
  assert.strictEqual(rail.scrollLeft, 600, 'Right arrow click must clamp to max scroll (600)');
  assert.strictEqual(railWrap.getAttribute('data-scroll-start'), '1');
  assert.strictEqual(railWrap.getAttribute('data-scroll-end'), '0', 'At right end -> data-scroll-end="0"');

  // 7. End boundary pass-through (deltaY > 0 at right end)
  const endPassWheel = new h.MockEvent('wheel', { bubbles: true, cancelable: true, deltaY: 80 });
  rail.dispatchEvent(endPassWheel);
  assert.strictEqual(endPassWheel.defaultPrevented, false, 'Downward wheel at right end must pass through');

  // 8. Click left arrow
  leftBtn.click();
  assert.strictEqual(rail.scrollLeft, 360, 'Left arrow click must scroll back by max(240, 0.65*300)=240');
  assert.strictEqual(railWrap.getAttribute('data-scroll-end'), '1');

  // 9. Non-overflowing rail
  rail.scrollWidth = 300;
  rail.scrollLeft = 0;
  h.triggerResize(rail);
  assert.strictEqual(railWrap.getAttribute('data-scroll-start'), '0');
  assert.strictEqual(railWrap.getAttribute('data-scroll-end'), '0');
  const noOverflowWheel = new h.MockEvent('wheel', { bubbles: true, cancelable: true, deltaY: 100 });
  rail.dispatchEvent(noOverflowWheel);
  assert.strictEqual(noOverflowWheel.defaultPrevented, false, 'Non-overflowing rail must not intercept wheel');

  // 10. ResizeObserver disconnect on folder rebuild & navigation teardown
  const createdBeforeRebuild = h.stats.resizeObserverCreated;
  const disconnectedBeforeRebuild = h.stats.resizeObserverDisconnected;
  h.emitExternalFoldersChange([
    ...SAMPLE_DATA.folders,
    { id: 'folder_d', name: 'Science', icon: '🔬', color: '#ff9800', channels: [] }
  ]);
  await h.advanceTime(200);
  assert.strictEqual(
    h.stats.resizeObserverDisconnected,
    disconnectedBeforeRebuild + 1,
    'Previous ResizeObserver must be disconnected on filter bar rebuild'
  );
  assert.strictEqual(
    h.stats.resizeObserverCreated,
    createdBeforeRebuild + 1,
    'New ResizeObserver must be created after rebuild'
  );

  // Navigate away -> teardown disconnects latest ResizeObserver
  h.win.location.pathname = '/watch';
  h.win.dispatchEvent(new h.MockEvent('yt-navigate-finish'));
  await h.advanceTime(150);
  assert.strictEqual(
    h.stats.resizeObserverDisconnected,
    h.stats.resizeObserverCreated,
    'All ResizeObservers must be disconnected after navigating away from /feed/subscriptions'
  );
  console.log('  ✅ Test 3 Passed\n');
}

async function test4PopoversNativeAndFallbackInteractionsAndCleanup() {
  console.log('▶ [Test 4] Native & fallback popovers, search/IME/XSS, mute, duration, toggles, & cleanup...');

  // 4A. Native Top-Layer Popover API + full interactions
  const h = createOptionCHarness(SAMPLE_DATA, { enableNativePopover: true });
  createGuideSidebar(h.doc);
  const { contents } = createSubscriptionsFeedDom(h.doc);

  const cardA = createVideoCard(h.doc, { videoId: 'a1', channelHandle: '@chanA', channelName: 'Alpha Tech', title: 'Alpha Short Video', durationText: '02:15', isShort: true });
  const cardB = createVideoCard(h.doc, { videoId: 'b1', channelHandle: '@chanB', channelName: 'Beta Games', title: 'Beta Long Stream', durationText: '45:00', isLive: true, isWatched: true });
  const cardC = createVideoCard(h.doc, { videoId: 'c1', channelHandle: '@chanC', channelName: 'Gamma Music', title: 'Gamma Medium Clip', durationText: '12:00' });
  contents.appendChild(createGridRow(h.doc, [cardA, cardB, cardC]));

  h.startContentScript();
  await h.advanceTime(80);

  const popFolders = h.doc.getElementById('yt-org-popover-folders');
  const popFilters = h.doc.getElementById('yt-org-popover-filters');
  const btnFolders = h.doc.getElementById('yt-org-btn-all-folders');
  const btnFilters = h.doc.getElementById('yt-org-btn-filters');
  assert(popFolders && popFilters, 'Both popovers must exist on document.body');
  assert.strictEqual(popFolders.getAttribute('popover'), 'auto');
  assert.strictEqual(popFilters.getAttribute('popover'), 'auto');

  // Open folders popover via native showPopover
  btnFolders.click();
  assert.strictEqual(popFolders._popoverOpen, true, 'Folders popover must open via showPopover()');
  assert.strictEqual(popFilters._popoverOpen, false);
  assert(popFolders.style.left && popFolders.style.top, 'Popover must be positioned via style.left/top');

  // Mutual exclusion: opening filters popover closes folders popover
  btnFilters.click();
  assert.strictEqual(popFilters._popoverOpen, true, 'Filters popover must open');
  assert.strictEqual(popFolders._popoverOpen, false, 'Opening filters popover must close folders popover');

  // Re-open folders popover & test folder picker search + XSS escaping + IME Enter guard
  btnFolders.click();
  const pickerSearch = h.doc.getElementById('yt-org-folder-picker-search');
  assert(pickerSearch, '#yt-org-folder-picker-search must exist');

  // Rule 2.4 CJK IME guard on picker search
  const imeEnter = new h.MockEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter', isComposing: true, keyCode: 229 });
  pickerSearch.dispatchEvent(imeEnter);
  assert.strictEqual(imeEnter.defaultPrevented, false, 'IME composing Enter in picker search must NOT call preventDefault');

  const normalEnter = new h.MockEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter', isComposing: false, keyCode: 13 });
  pickerSearch.dispatchEvent(normalEnter);
  assert.strictEqual(normalEnter.defaultPrevented, true, 'Non-IME Enter in picker search must call preventDefault');

  // XSS escaping in empty search result
  pickerSearch.value = '<img src=x onerror=alert(1)>';
  pickerSearch.dispatchEvent(new h.MockEvent('input', { bubbles: true }));
  const pickerList = h.doc.getElementById('yt-org-folder-picker-list');
  assert.strictEqual(pickerList.querySelectorAll('img').length, 0, 'XSS payload in picker search must NEVER inject an <img> element');
  assert(pickerList.textContent.includes('<img src=x onerror=alert(1)>'), 'Escaped search query must appear as safe text');

  // Filter picker to "Gaming"
  pickerSearch.value = 'gaming';
  pickerSearch.dispatchEvent(new h.MockEvent('input', { bubbles: true }));
  let rows = pickerList.querySelectorAll('.yt-org-picker-row');
  assert.strictEqual(rows.length, 1, 'Search "gaming" must filter to 1 matching folder row');
  assert.strictEqual(rows[0].dataset.folderId, 'folder_b');

  // Clear picker search -> all 3 rows return
  pickerSearch.value = '';
  pickerSearch.dispatchEvent(new h.MockEvent('input', { bubbles: true }));
  rows = pickerList.querySelectorAll('.yt-org-picker-row');
  assert.strictEqual(rows.length, 3);

  // Multi-select Checkbox A and B (re-query B after A triggers pickerList re-render)
  const chkA = pickerList.querySelector('.yt-org-picker-checkbox[data-folder-id="folder_a"]');
  chkA.checked = true;
  chkA.dispatchEvent(new h.MockEvent('change', { bubbles: true }));
  const chkB = pickerList.querySelector('.yt-org-picker-checkbox[data-folder-id="folder_b"]');
  chkB.checked = true;
  chkB.dispatchEvent(new h.MockEvent('change', { bubbles: true }));
  await h.advanceTime(60);

  assert.strictEqual(isCardHidden(cardA), false, 'Card A visible when folders A+B selected');
  assert.strictEqual(isCardHidden(cardB), false, 'Card B visible when folders A+B selected');
  assert.strictEqual(isCardHidden(cardC), true, 'Card C hidden when folders A+B selected');
  assert(btnFolders.textContent.includes('已選 2 個分組'), 'Trigger button must reflect multi-select count');
  assert(btnFolders.classList.contains('active'));

  // Mute Folder B via ⊘ button -> unselects B from active & mutes B
  const muteB = pickerList.querySelector('.yt-org-picker-mute-btn[data-folder-id="folder_b"]');
  muteB.click();
  await h.advanceTime(60);
  assert.strictEqual(isCardHidden(cardB), true, 'Muted folder B card must hide');
  assert(btnFolders.querySelector('.yt-org-muted-count-badge').textContent.includes('⊘1'), 'Muted badge must show ⊘1');
  assert(h.doc.querySelector('.yt-org-chip[data-folder-id="folder_b"]').classList.contains('muted'));

  // Select all & Clear mute footer buttons
  h.doc.getElementById('yt-org-picker-select-all').click();
  await h.advanceTime(60);
  assert.strictEqual(isCardHidden(cardA), false);
  assert.strictEqual(isCardHidden(cardC), false);
  assert.strictEqual(isCardHidden(cardB), true, 'Muted folder B stays hidden when select-all is clicked');

  h.doc.getElementById('yt-org-picker-clear-mute').click();
  await h.advanceTime(60);
  assert.strictEqual(isCardHidden(cardB), false, 'Clearing mute unhides Card B');

  // Secondary filter popover: duration + 3 toggle buttons + reset secondary
  btnFilters.click();
  const durationSelect = h.doc.getElementById('yt-org-feed-duration-select');
  durationSelect.value = 'medium';
  durationSelect.dispatchEvent(new h.MockEvent('change', { bubbles: true }));
  await h.advanceTime(60);
  assert.strictEqual(isCardHidden(cardA), true, '2:15 card hidden under medium (5-20m) duration filter');
  assert.strictEqual(isCardHidden(cardB), true, '45:00 card hidden under medium duration filter');
  assert.strictEqual(isCardHidden(cardC), false, '12:00 card visible under medium duration filter');
  assert.strictEqual(btnFilters.querySelector('.yt-org-filter-count-badge').textContent, '1');

  // Toggle all 3 switches
  durationSelect.value = 'all';
  durationSelect.dispatchEvent(new h.MockEvent('change', { bubbles: true }));
  h.doc.getElementById('yt-org-btn-hide-watched').click();
  await h.advanceTime(40);
  h.doc.getElementById('yt-org-btn-hide-shorts').click();
  await h.advanceTime(40);
  assert.strictEqual(isCardHidden(cardA), true, 'Shorts card hidden with hideShorts');
  assert.strictEqual(isCardHidden(cardB), true, 'Watched card hidden with hideWatched');
  assert.strictEqual(isCardHidden(cardC), false);
  assert.strictEqual(btnFilters.querySelector('.yt-org-filter-count-badge').textContent, '2');

  h.doc.getElementById('yt-org-btn-only-live').click();
  await h.advanceTime(40);
  assert.strictEqual(btnFilters.querySelector('.yt-org-filter-count-badge').textContent, '3');

  // Reset secondary filters
  h.doc.getElementById('yt-org-popover-reset-secondary').click();
  await h.advanceTime(60);
  assert.strictEqual(btnFilters.querySelector('.yt-org-filter-count-badge'), null);
  assert.strictEqual(isCardHidden(cardA), false);
  assert.strictEqual(isCardHidden(cardB), false);
  assert.strictEqual(isCardHidden(cardC), false);

  // Verify toggle close -> reopen, then yt-navigate-start closes open popovers; navigating away cleans up popovers from DOM
  assert.strictEqual(popFilters._popoverOpen, true, 'Filters popover stays open while clicking controls inside it');
  btnFilters.click();
  assert.strictEqual(popFilters._popoverOpen, false, 'Clicking open trigger again must toggle popover closed');
  btnFilters.click();
  assert.strictEqual(popFilters._popoverOpen, true, 'Clicking trigger again must re-open popover');
  h.win.dispatchEvent(new h.MockEvent('yt-navigate-start'));
  assert.strictEqual(popFilters._popoverOpen, false, 'yt-navigate-start must close open popovers');

  h.win.location.pathname = '/watch';
  h.win.dispatchEvent(new h.MockEvent('yt-navigate-finish'));
  await h.advanceTime(150);
  assert.strictEqual(h.doc.getElementById('yt-org-popover-folders'), null, 'Folders popover must be removed on navigation teardown');
  assert.strictEqual(h.doc.getElementById('yt-org-popover-filters'), null, 'Filters popover must be removed on navigation teardown');

  // 4B. Fallback mode when showPopover is absent
  const hFallback = createOptionCHarness(SAMPLE_DATA, { enableNativePopover: false });
  createGuideSidebar(hFallback.doc);
  createSubscriptionsFeedDom(hFallback.doc);
  hFallback.startContentScript();
  await hFallback.advanceTime(80);

  const fbPopFolders = hFallback.doc.getElementById('yt-org-popover-folders');
  const fbBtnFolders = hFallback.doc.getElementById('yt-org-btn-all-folders');
  assert.strictEqual(typeof fbPopFolders.showPopover, 'undefined');

  fbBtnFolders.click();
  assert(fbPopFolders.classList.contains('yt-org-popover-open'), 'Without showPopover, .yt-org-popover-open fallback must open popover');

  // Escape key closes fallback popover
  hFallback.doc.dispatchEvent(new hFallback.MockEvent('keydown', { key: 'Escape' }));
  assert.strictEqual(fbPopFolders.classList.contains('yt-org-popover-open'), false, 'Escape key must close fallback popover');

  // Outside click closes fallback popover
  fbBtnFolders.click();
  assert.strictEqual(fbPopFolders.classList.contains('yt-org-popover-open'), true);
  hFallback.doc.body.click();
  assert.strictEqual(fbPopFolders.classList.contains('yt-org-popover-open'), false, 'Outside click must close fallback popover');

  console.log('  ✅ Test 4 Passed\n');
}

async function test5ActivePillsSynchronizationAndSearchIme() {
  console.log('▶ [Test 5] Active Filter Pills row per-pill × removal, reset-all, XSS & Rule 2.4 search IME...');
  const h = createOptionCHarness(SAMPLE_DATA);
  const sidebarSections = createGuideSidebar(h.doc);
  const { contents } = createSubscriptionsFeedDom(h.doc);

  const cardA = createVideoCard(h.doc, { videoId: 'a1', channelHandle: '@chanA', channelName: 'Alpha Tech', title: 'Alpha Short', durationText: '02:00', isShort: true });
  const cardB = createVideoCard(h.doc, { videoId: 'b1', channelHandle: '@chanB', channelName: 'Beta Games', title: 'Beta Video', durationText: '10:00' });
  contents.appendChild(createGridRow(h.doc, [cardA, cardB]));

  h.startContentScript();
  await h.advanceTime(80);

  // Rule 2.4 CJK IME guard on #yt-org-feed-search-input
  const searchInput = h.doc.getElementById('yt-org-feed-search-input');
  const imeEnter = new h.MockEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter', isComposing: true, keyCode: 229 });
  searchInput.dispatchEvent(imeEnter);
  assert.strictEqual(imeEnter.defaultPrevented, false, 'IME composing Enter on search input must NOT call preventDefault');

  // Activate: folder_a + muted folder_b + search "<script>x</script>" + duration short + hideShorts
  h.doc.querySelector('.yt-org-chip[data-folder-id="folder_a"]').click();
  await h.advanceTime(40);
  h.doc.querySelector('.yt-org-chip[data-folder-id="folder_b"]').dispatchEvent(new h.MockEvent('contextmenu', { bubbles: true, cancelable: true }));
  await h.advanceTime(40);

  searchInput.value = '<script>alert(1)</script>';
  searchInput.dispatchEvent(new h.MockEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter', keyCode: 13 }));
  await h.advanceTime(40);

  const durationSelect = h.doc.getElementById('yt-org-feed-duration-select');
  durationSelect.value = 'short';
  durationSelect.dispatchEvent(new h.MockEvent('change', { bubbles: true }));
  await h.advanceTime(40);

  h.doc.getElementById('yt-org-btn-hide-shorts').click();
  await h.advanceTime(60);

  const pillsRow = h.doc.getElementById('yt-org-active-pills-row');
  assert.strictEqual(pillsRow.style.display, 'flex', 'Active pills row must be visible');
  assert.strictEqual(pillsRow.querySelectorAll('script').length, 0, 'Search pill must escape HTML tags (Rule 7)');

  const pills = pillsRow.querySelectorAll('.yt-org-active-pill');
  assert.strictEqual(pills.length, 5, 'Should render 5 active pills (folder, muted, search, duration, hideShorts)');
  assert(pillsRow.querySelector('.yt-org-active-pill-muted[data-folder-id="folder_b"]'), 'Muted pill must have .yt-org-active-pill-muted');

  // Verify sidebar sync for folder_a
  const sidebarFolderA = sidebarSections.querySelector('.yt-org-folder-item[data-folder-id="folder_a"] .yt-org-folder-row');
  assert(sidebarFolderA && sidebarFolderA.classList.contains('yt-org-active'), 'Sidebar folder A must be highlighted');

  // Remove folder pill via ×
  pillsRow.querySelector('.yt-org-active-pill[data-pill-type="folder"] .yt-org-active-pill-remove').click();
  await h.advanceTime(60);
  assert.strictEqual(sidebarFolderA.classList.contains('yt-org-active'), false, 'Removing folder pill must clear sidebar highlight');
  assert.strictEqual(h.doc.querySelector('.yt-org-chip[data-folder-id="all"]').classList.contains('active'), true);
  assert.strictEqual(
    h.doc.querySelector('#yt-org-folder-picker-list .yt-org-picker-checkbox[data-folder-id="folder_a"]').checked,
    false,
    'Removing folder pill must uncheck folder in picker popover'
  );

  // Remove muted pill
  pillsRow.querySelector('.yt-org-active-pill[data-pill-type="muted"] .yt-org-active-pill-remove').click();
  await h.advanceTime(60);
  assert.strictEqual(h.doc.querySelector('.yt-org-chip[data-folder-id="folder_b"]').classList.contains('muted'), false);

  // Remove search pill
  pillsRow.querySelector('.yt-org-active-pill[data-pill-type="search"] .yt-org-active-pill-remove').click();
  await h.advanceTime(60);
  assert.strictEqual(searchInput.value, '', 'Removing search pill must clear search input');

  // Remove duration pill
  pillsRow.querySelector('.yt-org-active-pill[data-pill-type="duration"] .yt-org-active-pill-remove').click();
  await h.advanceTime(60);
  assert.strictEqual(durationSelect.value, 'all');

  // Remove hideShorts pill -> last pill removed, row hides
  pillsRow.querySelector('.yt-org-active-pill[data-pill-type="hideShorts"] .yt-org-active-pill-remove').click();
  await h.advanceTime(60);
  assert.strictEqual(pillsRow.style.display, 'none', 'Active pills row must hide when all pills are removed');
  assert.strictEqual(h.doc.getElementById('yt-org-btn-reset-filters').style.display, 'none');
  assert.strictEqual(isCardHidden(cardA), false);
  assert.strictEqual(isCardHidden(cardB), false);

  // Re-activate multiple filters & click 重設全部
  h.doc.querySelector('.yt-org-chip[data-folder-id="folder_a"]').click();
  h.doc.getElementById('yt-org-btn-hide-watched').click();
  searchInput.value = 'alpha';
  searchInput.dispatchEvent(new h.MockEvent('input', { bubbles: true }));
  await h.advanceTime(160);
  assert.strictEqual(pillsRow.style.display, 'flex');

  pillsRow.querySelector('.yt-org-active-pills-reset').click();
  await h.advanceTime(60);
  assert.strictEqual(pillsRow.style.display, 'none', '重設全部 must clear all pills and hide row');
  assert.strictEqual(searchInput.value, '');
  assert.strictEqual(isCardHidden(cardA), false);
  assert.strictEqual(isCardHidden(cardB), false);
  console.log('  ✅ Test 5 Passed\n');
}

async function test6NoRebuildEchoAndRuntimeMessageSync() {
  console.log('▶ [Test 6] Rule 8 no rebuild on local echo + SET_FILTER_FOLDER synchronization...');
  const h = createOptionCHarness(SAMPLE_DATA);
  const sidebarSections = createGuideSidebar(h.doc);
  createSubscriptionsFeedDom(h.doc);

  h.startContentScript();
  await h.advanceTime(80);

  const barBefore = h.doc.getElementById('yt-org-feed-filter-bar');
  const getAllDataBefore = h.stats.getAllDataCalls;

  // Perform several local control mutations (chip, expand, toggle, duration)
  h.doc.querySelector('.yt-org-chip[data-folder-id="folder_a"]').click();
  h.doc.getElementById('yt-org-btn-expand-chips').click();
  h.doc.getElementById('yt-org-btn-hide-shorts').click();
  const dur = h.doc.getElementById('yt-org-feed-duration-select');
  dur.value = 'long';
  dur.dispatchEvent(new h.MockEvent('change', { bubbles: true }));

  await h.advanceTime(250);
  assert.strictEqual(h.stats.getAllDataCalls, getAllDataBefore, 'Local Option C control changes must suppress storage echo (no getAllData)');
  assert.strictEqual(h.doc.getElementById('yt-org-feed-filter-bar'), barBefore, 'Filter bar DOM must not be rebuilt on local control updates');

  // Verify SET_FILTER_FOLDER runtime message synchronizes chips, trigger, pills, and sidebar
  const res = h.sendRuntimeMessage({ action: 'SET_FILTER_FOLDER', folderId: 'folder_b' });
  assert.strictEqual(res && res.success, true, 'SET_FILTER_FOLDER must respond with { success: true }');
  assert.strictEqual(h.doc.querySelector('.yt-org-chip[data-folder-id="folder_b"]').classList.contains('active'), true);
  assert(h.doc.getElementById('yt-org-btn-all-folders').textContent.includes('Gaming Hub'));
  assert(h.doc.querySelector('#yt-org-active-pills-row .yt-org-active-pill[data-folder-id="folder_b"]'));
  assert(sidebarSections.querySelector('.yt-org-folder-item[data-folder-id="folder_b"] .yt-org-folder-row').classList.contains('yt-org-active'));
  console.log('  ✅ Test 6 Passed\n');
}

async function runAll() {
  console.log('🚀 Starting Option C Feed Filter Bar v2 Tests...\n');
  runStaticContractTests();
  await test1OptionCLayoutAndStickyAncestors();
  await test2ExpandCollapseInPlaceAndPersistence();
  await test3WheelScrollButtonsAndResizeObserverCleanup();
  await test4PopoversNativeAndFallbackInteractionsAndCleanup();
  await test5ActivePillsSynchronizationAndSearchIme();
  await test6NoRebuildEchoAndRuntimeMessageSync();
  console.log('🎉 ALL OPTION C FEED FILTER BAR V2 TESTS PASSED 100%! 🎉');
}

runAll().catch((err) => {
  console.error('\n❌ TEST FAILED:', err && err.stack ? err.stack : err);
  process.exit(1);
});
