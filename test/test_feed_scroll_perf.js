/**
 * Integration, Correctness & Performance Tests for /feed/subscriptions Refactor (F-01..F-06)
 *
 * Covers:
 * - Static invariants on scripts/content.js and styles/content.css
 * - Test 1 (F-01a): Late hydration recovery (pending-author guard + MutationObserver)
 * - Test 2 (F-01b): Direct Folder A -> B switch without resetting to "全部動態"
 * - Test 3 (F-01c): Hidden shelf isolation (.yt-org-hidden-shelf)
 * - Test 4 (F-04): Empty ytd-rich-grid-row collapsing (.yt-org-empty-row)
 * - Test 5 (F-02): Bottom continuation pump beyond 6 cards + spinner wait + pause/continue + scoped continuation
 * - Test 6 (F-05): Self-write settings echo suppression & cross-tab sync
 * - Test 7 (F-03): Incremental O(delta N) performance benchmark (< 50ms for 20x30 cards on 1,500 existing cards, 0 re-queries on existing cards)
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { performance } = require('perf_hooks');

const ROOT_DIR = path.resolve(__dirname, '..');
const CONTENT_JS_PATH = path.join(ROOT_DIR, 'scripts', 'content.js');
const CONTENT_CSS_PATH = path.join(ROOT_DIR, 'styles', 'content.css');
const INITIAL_DATA_PATH = path.join(ROOT_DIR, 'scripts', 'initial_data.js');

const contentJsSource = fs.readFileSync(CONTENT_JS_PATH, 'utf8');
const contentCssSource = fs.readFileSync(CONTENT_CSS_PATH, 'utf8');
const YT_INITIAL_DATA = require(INITIAL_DATA_PATH);

// ---------------------------------------------------------------------------
// 1. Static Invariant Verification
// ---------------------------------------------------------------------------
function runStaticInvariants() {
  console.log('▶ [Static] Verifying scripts/content.js & styles/content.css invariants...');

  assert(
    !contentJsSource.includes("card.closest('.yt-org-hidden')") &&
    !contentJsSource.includes('card.closest(".yt-org-hidden")'),
    'scripts/content.js must NOT contain buggy card.closest(".yt-org-hidden")'
  );

  const requiredContentSymbols = [
    'yt-org-hidden-shelf',
    'yt-org-card-hidden',
    'yt-org-empty-row',
    'cardEvalCache',
    'WeakMap',
    'yt-org-feed-pump-status',
    'yt-org-pump-pause-btn',
    'yt-org-pump-continue-btn',
    'yt-org-pump-reset-btn',
    'findScopedContinuation',
    'IntersectionObserver',
    'INITIAL_FILL_TARGET_VISIBLE',
    'INITIAL_FILL_MAX_BATCHES',
    'SCROLL_WAVE_ADD_VISIBLE',
    'SCROLL_WAVE_MAX_BATCHES',
    'yt-lockup-metadata-view-model a[href*="/@"]',
    'yt-lockup-metadata-view-model a[href*="/channel/"]',
    'yt-avatar-stack-view-model a[href*="/@"]',
    'yt-avatar-stack-view-model a[href*="/channel/"]',
    'feedMutationDebounceTimer',
    'rebuildInMemoryIndices',
    'lastMonitoredSubState',
    'parseVideoDurationSeconds'
  ];

  for (const sym of requiredContentSymbols) {
    assert(
      contentJsSource.includes(sym),
      `scripts/content.js missing required symbol/selector: ${sym}`
    );
  }

  const requiredCssSelectors = [
    '.yt-org-hidden-shelf',
    '.yt-org-card-hidden',
    '.yt-org-empty-row',
    '#yt-org-feed-pump-status'
  ];

  for (const sel of requiredCssSelectors) {
    assert(
      contentCssSource.includes(sel),
      `styles/content.css missing required selector: ${sel}`
    );
  }

  console.log('  ✅ Static invariants passed\n');
}

// ---------------------------------------------------------------------------
// 2. Lightweight Realistic Mock DOM + Virtual Clock + VM Harness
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
      const trimmed = cur.trim();
      if (trimmed) parts.push(trimmed);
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

  // Optional leading tag or *
  let tagBuf = '';
  while (i < len && !'.#[(:'.includes(compound[i])) {
    tagBuf += compound[i];
    i++;
  }
  if (tagBuf && tagBuf !== '*') {
    if (el.tagName !== tagBuf.toUpperCase()) return false;
  }

  while (i < len) {
    const ch = compound[i];
    if (ch === '#') {
      i++;
      let id = '';
      while (i < len && !'.#[(:'.includes(compound[i])) {
        id += compound[i++];
      }
      if (el.id !== id) return false;
    } else if (ch === '.') {
      i++;
      let cls = '';
      while (i < len && !'.#[(:'.includes(compound[i])) {
        cls += compound[i++];
      }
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
      const expected = attrMatch[3] !== undefined
        ? attrMatch[3]
        : (attrMatch[4] !== undefined ? attrMatch[4] : attrMatch[5]);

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
    } else {
      // Unknown pseudo-class fallback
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
    const combinator = tokens[idx];
    idx--;
    const targetCompound = tokens[idx];
    idx--;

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
    const tokens = tokenizeComplexSelector(list[i]);
    if (matchesSingleComplex(el, tokens)) return true;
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
  constructor(tagName, ownerDocument) {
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
    this._rect = { top: 0, bottom: 100, left: 0, right: 100, width: 100, height: 100 };

    const self = this;
    this.classList = {
      add(...classes) {
        for (const c of classes) {
          if (c) self._classes.add(c);
        }
        self._syncClassAttr();
      },
      remove(...classes) {
        for (const c of classes) {
          self._classes.delete(c);
        }
        self._syncClassAttr();
      },
      toggle(c, force) {
        if (force === true) {
          self._classes.add(c);
        } else if (force === false) {
          self._classes.delete(c);
        } else if (self._classes.has(c)) {
          self._classes.delete(c);
        } else {
          self._classes.add(c);
        }
        self._syncClassAttr();
        return self._classes.has(c);
      },
      contains(c) {
        return self._classes.has(c);
      },
      forEach(fn) {
        self._classes.forEach(fn);
      },
      get length() {
        return self._classes.size;
      },
      [Symbol.iterator]() {
        return self._classes[Symbol.iterator]();
      }
    };

    this.dataset = new Proxy({}, {
      get(_target, prop) {
        if (typeof prop !== 'string') return undefined;
        const kebab = prop.replace(/([A-Z])/g, '-$1').toLowerCase();
        return self._attrs.get('data-' + kebab);
      },
      set(_target, prop, val) {
        if (typeof prop !== 'string') return false;
        const kebab = prop.replace(/([A-Z])/g, '-$1').toLowerCase();
        self._attrs.set('data-' + kebab, String(val));
        return true;
      },
      deleteProperty(_target, prop) {
        if (typeof prop !== 'string') return false;
        const kebab = prop.replace(/([A-Z])/g, '-$1').toLowerCase();
        self._attrs.delete('data-' + kebab);
        return true;
      },
      has(_target, prop) {
        if (typeof prop !== 'string') return false;
        const kebab = prop.replace(/([A-Z])/g, '-$1').toLowerCase();
        return self._attrs.has('data-' + kebab);
      }
    });
  }

  _syncClassAttr() {
    if (this._classes.size === 0) {
      this._attrs.delete('class');
    } else {
      this._attrs.set('class', Array.from(this._classes).join(' '));
    }
  }

  get id() {
    return this._attrs.get('id') || '';
  }
  set id(val) {
    this.setAttribute('id', val);
  }

  get className() {
    return this._attrs.get('class') || '';
  }
  set className(val) {
    this.setAttribute('class', val);
  }

  get hidden() {
    return this.hasAttribute('hidden');
  }
  set hidden(val) {
    if (val) this.setAttribute('hidden', '');
    else this.removeAttribute('hidden');
  }

  get href() {
    return this._attrs.get('href') || '';
  }
  set href(val) {
    this.setAttribute('href', val);
  }

  get src() {
    return this._attrs.get('src') || '';
  }
  set src(val) {
    this.setAttribute('src', val);
  }

  get title() {
    return this._attrs.get('title') || '';
  }
  set title(val) {
    this.setAttribute('title', val);
  }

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

  get parentElement() {
    return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
  }
  get children() {
    return this.childNodes.filter(n => n.nodeType === 1);
  }
  get firstChild() {
    return this.childNodes[0] || null;
  }
  get lastChild() {
    return this.childNodes[this.childNodes.length - 1] || null;
  }
  get firstElementChild() {
    return this.childNodes.find(n => n.nodeType === 1) || null;
  }
  get lastElementChild() {
    for (let i = this.childNodes.length - 1; i >= 0; i--) {
      if (this.childNodes[i].nodeType === 1) return this.childNodes[i];
    }
    return null;
  }
  get nextSibling() {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx >= 0 ? (this.parentNode.childNodes[idx + 1] || null) : null;
  }
  get previousSibling() {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx > 0 ? (this.parentNode.childNodes[idx - 1] || null) : null;
  }
  get nextElementSibling() {
    let cur = this.nextSibling;
    while (cur && cur.nodeType !== 1) cur = cur.nextSibling;
    return cur;
  }
  get previousElementSibling() {
    let cur = this.previousSibling;
    while (cur && cur.nodeType !== 1) cur = cur.previousSibling;
    return cur;
  }

  getAttribute(name) {
    const key = String(name).toLowerCase();
    return this._attrs.has(key) ? this._attrs.get(key) : null;
  }
  setAttribute(name, val) {
    const key = String(name).toLowerCase();
    const strVal = String(val ?? '');
    this._attrs.set(key, strVal);
    if (key === 'class') {
      this._classes = new Set(strVal.split(/\s+/).filter(Boolean));
    } else if (key === 'value') {
      this._value = strVal;
      this._valueExplicit = true;
    }
  }
  removeAttribute(name) {
    const key = String(name).toLowerCase();
    this._attrs.delete(key);
    if (key === 'class') {
      this._classes.clear();
    }
  }
  hasAttribute(name) {
    return this._attrs.has(String(name).toLowerCase());
  }

  appendChild(node) {
    if (!node) return node;
    if (node.parentNode) {
      node.parentNode.removeChild(node);
    }
    node.parentNode = this;
    this.childNodes.push(node);
    this.ownerDocument._notifyMutation(this, [node], []);
    return node;
  }

  insertBefore(newNode, refNode) {
    if (!refNode) return this.appendChild(newNode);
    const idx = this.childNodes.indexOf(refNode);
    if (idx === -1) return this.appendChild(newNode);
    if (newNode.parentNode) {
      newNode.parentNode.removeChild(newNode);
    }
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

  remove() {
    if (this.parentNode) {
      this.parentNode.removeChild(this);
    }
  }

  prepend(...nodes) {
    const ref = this.firstChild;
    for (const n of nodes) {
      const node = typeof n === 'string' ? new MockTextNode(n, this.ownerDocument) : n;
      this.insertBefore(node, ref);
    }
  }

  append(...nodes) {
    for (const n of nodes) {
      const node = typeof n === 'string' ? new MockTextNode(n, this.ownerDocument) : n;
      this.appendChild(node);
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

  get textContent() {
    return this.childNodes.map(n => n.textContent).join('');
  }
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
    if (removed.length > 0 || added.length > 0) {
      this.ownerDocument._notifyMutation(this, added, removed);
    }
  }

  get innerHTML() {
    return this.childNodes.map(n => (n.nodeType === 3 ? n.textContent : `<${n.tagName.toLowerCase()}>${n.innerHTML}</${n.tagName.toLowerCase()}>`)).join('');
  }
  set innerHTML(html) {
    const removed = this.childNodes.slice();
    for (const n of removed) n.parentNode = null;
    this.childNodes = [];
    const parsedNodes = parseHtmlFragment(String(html || ''), this.ownerDocument);
    for (const n of parsedNodes) {
      n.parentNode = this;
      this.childNodes.push(n);
    }
    if (removed.length > 0 || parsedNodes.length > 0) {
      this.ownerDocument._notifyMutation(this, parsedNodes, removed);
    }
  }

  matches(selector) {
    return matchesSelector(this, selector);
  }

  closest(selector) {
    let cur = this;
    while (cur && cur.nodeType === 1) {
      if (matchesSelector(cur, selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelectorAll(selector) {
    this.ownerDocument._onElementQuerySelectorAll?.(this, selector);
    const list = splitSelectorList(selector);
    const parsedList = list.map(tokenizeComplexSelector);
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
    const list = splitSelectorList(selector);
    const parsedList = list.map(tokenizeComplexSelector);
    const walk = (node) => {
      for (let i = 0; i < node.childNodes.length; i++) {
        const child = node.childNodes[i];
        if (child.nodeType === 1) {
          for (let s = 0; s < parsedList.length; s++) {
            if (matchesSingleComplex(child, parsedList[s])) {
              return child;
            }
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

    // Capture phase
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

    // Target + Bubble phase
    const limit = event.bubbles ? pathChain.length : 1;
    for (let i = 0; i < limit && !event.propagationStopped; i++) {
      const target = pathChain[i];
      if (!target) continue;
      event.currentTarget = target;
      const onProp = target['on' + event.type];
      if (typeof onProp === 'function') {
        onProp.call(target, event);
      }
      if (event.propagationStopped) break;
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
    const ev = new MockEvent('click', { bubbles: true, cancelable: true, ...eventInit });
    return this.dispatchEvent(ev);
  }

  focus() {
    this.ownerDocument.activeElement = this;
  }

  setSelectionRange() {}

  scrollIntoView(opts) {
    this.ownerDocument._scrollIntoViewCalls.push({ el: this, opts });
  }

  getBoundingClientRect() {
    return this._rect;
  }
}

function parseHtmlFragment(html, doc) {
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

    const el = new MockElement(tagName, doc);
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

    if (!isSelfClosing) {
      stack.push(el);
    }
  }
  return rootChildren;
}

// ---------------------------------------------------------------------------
// 3. Test Harness (VM Context + Storage + Observers + Virtual Time)
// ---------------------------------------------------------------------------
function createContentTestHarness(initialData = {}) {
  let virtualNow = 1700000000000;
  let nextTimerId = 1;
  const timers = new Map(); // id -> { id, fireAt, interval, fn }
  const mutationObservers = new Set();
  const intersectionObservers = new Set();
  let mutationMicrotaskScheduled = false;

  const stats = {
    getAllDataCalls: 0,
    updateSettingsCalls: 0,
    scrollEventsDispatched: 0,
    scrollIntoViewCalls: [],
    scrollToCalls: [],
    scrollByCalls: [],
    onElementQuerySelectorAll: null
  };

  class MockDate extends Date {
    constructor(...args) {
      if (args.length === 0) super(virtualNow);
      else super(...args);
    }
    static now() {
      return virtualNow;
    }
  }

  function vSetTimeout(fn, delay = 0) {
    const id = nextTimerId++;
    timers.set(id, { id, fireAt: virtualNow + Math.max(0, Number(delay) || 0), interval: null, fn });
    return id;
  }
  function vClearTimeout(id) {
    timers.delete(id);
  }
  function vSetInterval(fn, delay = 0) {
    const id = nextTimerId++;
    const step = Math.max(1, Number(delay) || 1);
    timers.set(id, { id, fireAt: virtualNow + step, interval: step, fn });
    return id;
  }
  function vClearInterval(id) {
    timers.delete(id);
  }
  function vRequestAnimationFrame(fn) {
    return vSetTimeout(() => fn(virtualNow), 1);
  }
  function vCancelAnimationFrame(id) {
    vClearTimeout(id);
  }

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
    constructor(callback) {
      this._callback = callback;
      this._targets = [];
      this._pending = [];
      this._active = false;
      mutationObservers.add(this);
    }
    observe(target, options = {}) {
      this._active = true;
      this._targets.push({ target, options });
    }
    disconnect() {
      this._active = false;
      this._targets = [];
      this._pending = [];
    }
    takeRecords() {
      return this._pending.splice(0, this._pending.length);
    }
  }

  class MockIntersectionObserver {
    constructor(callback, options = {}) {
      this._callback = callback;
      this._options = options;
      this._targets = new Set();
      this._disconnected = false;
      intersectionObservers.add(this);
    }
    observe(el) {
      if (!this._disconnected && el) this._targets.add(el);
    }
    unobserve(el) {
      this._targets.delete(el);
    }
    disconnect() {
      this._disconnected = true;
      this._targets.clear();
    }
    takeRecords() {
      return [];
    }
  }

  const doc = {
    nodeType: 9,
    readyState: 'complete',
    hidden: false,
    title: 'Subscriptions - YouTube',
    activeElement: null,
    _listeners: new Map(),
    _scrollIntoViewCalls: stats.scrollIntoViewCalls,
    _onElementQuerySelectorAll(el, selector) {
      if (stats.onElementQuerySelectorAll) stats.onElementQuerySelectorAll(el, selector);
    },
    _notifyMutation(target, addedNodes, removedNodes) {
      if (addedNodes.length === 0 && removedNodes.length === 0) return;
      let queued = false;
      for (const obs of mutationObservers) {
        if (!obs._active) continue;
        for (const entry of obs._targets) {
          if (!entry.options.childList) continue;
          const match = entry.target === target || (entry.options.subtree && entry.target.contains(target));
          if (match) {
            obs._pending.push({
              type: 'childList',
              target,
              addedNodes: addedNodes.slice(),
              removedNodes: removedNodes.slice()
            });
            queued = true;
            break;
          }
        }
      }
      if (queued) scheduleMutationDelivery();
    },
    createElement(tag) {
      return new MockElement(tag, doc);
    },
    createTextNode(text) {
      return new MockTextNode(text, doc);
    },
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
    querySelector(sel) {
      return doc.documentElement.querySelector(sel);
    },
    querySelectorAll(sel) {
      return doc.documentElement.querySelectorAll(sel);
    },
    addEventListener(type, fn, options) {
      const useCapture = typeof options === 'boolean' ? options : Boolean(options && options.capture);
      if (!doc._listeners.has(type)) doc._listeners.set(type, []);
      doc._listeners.get(type).push({ fn, useCapture });
    },
    removeEventListener(type, fn, options) {
      const useCapture = typeof options === 'boolean' ? options : Boolean(options && options.capture);
      const arr = doc._listeners.get(type);
      if (!arr) return;
      doc._listeners.set(type, arr.filter(l => !(l.fn === fn && l.useCapture === useCapture)));
    },
    dispatchEvent(ev) {
      ev.target = ev.target || doc;
      ev.currentTarget = doc;
      const arr = doc._listeners.get(ev.type);
      if (arr) {
        for (const l of arr.slice()) l.fn.call(doc, ev);
      }
      return !ev.defaultPrevented;
    }
  };

  doc.documentElement = new MockElement('html', doc);
  doc.documentElement.parentNode = doc;
  doc.documentElement.scrollHeight = 4000;
  doc.documentElement.clientHeight = 900;
  doc.scrollingElement = doc.documentElement;
  doc.head = new MockElement('head', doc);
  doc.body = new MockElement('body', doc);
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);

  const win = {
    document: doc,
    location: {
      pathname: '/feed/subscriptions',
      href: 'https://www.youtube.com/feed/subscriptions',
      search: '',
      hash: ''
    },
    innerHeight: 900,
    innerWidth: 1440,
    scrollY: 0,
    pageYOffset: 0,
    _listeners: new Map(),
    Event: MockEvent,
    CustomEvent: class MockCustomEvent extends MockEvent {
      constructor(type, init = {}) {
        super(type, init);
        this.detail = init.detail;
      }
    },
    addEventListener(type, fn, options) {
      const useCapture = typeof options === 'boolean' ? options : Boolean(options && options.capture);
      if (!win._listeners.has(type)) win._listeners.set(type, []);
      win._listeners.get(type).push({ fn, useCapture });
    },
    removeEventListener(type, fn, options) {
      const useCapture = typeof options === 'boolean' ? options : Boolean(options && options.capture);
      const arr = win._listeners.get(type);
      if (!arr) return;
      win._listeners.set(type, arr.filter(l => !(l.fn === fn && l.useCapture === useCapture)));
    },
    dispatchEvent(ev) {
      if (ev.type === 'scroll') stats.scrollEventsDispatched++;
      ev.target = ev.target || win;
      ev.currentTarget = win;
      const arr = win._listeners.get(ev.type);
      if (arr) {
        for (const l of arr.slice()) l.fn.call(win, ev);
      }
      return !ev.defaultPrevented;
    },
    scrollTo(xOrOpts, y) {
      stats.scrollToCalls.push(xOrOpts);
      if (typeof xOrOpts === 'object' && xOrOpts !== null) {
        if (typeof xOrOpts.top === 'number') {
          win.scrollY = xOrOpts.top;
          win.pageYOffset = xOrOpts.top;
        }
      } else if (typeof y === 'number') {
        win.scrollY = y;
        win.pageYOffset = y;
      }
    },
    scrollBy(x, y = 0) {
      stats.scrollByCalls.push({ x, y });
      const dy = typeof x === 'object' && x !== null ? (x.top || 0) : y;
      win.scrollY += dy;
      win.pageYOffset = win.scrollY;
    }
  };
  doc.defaultView = win;

  // Mock Storage & Chrome APIs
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
          else if (Array.isArray(keys)) {
            keys.forEach(k => { if (store[k] !== undefined) res[k] = JSON.parse(JSON.stringify(store[k])); });
          } else if (typeof keys === 'string') {
            if (store[keys] !== undefined) res[keys] = JSON.parse(JSON.stringify(store[keys]));
          } else if (typeof keys === 'object') {
            Object.keys(keys).forEach(k => {
              res[k] = store[k] !== undefined ? JSON.parse(JSON.stringify(store[k])) : keys[k];
            });
          }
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
      onChanged: {
        addListener: (fn) => storageListeners.push(fn)
      }
    },
    runtime: {
      id: 'test-feed-scroll-perf',
      sendMessage: () => Promise.resolve(),
      onMessage: {
        addListener: (fn) => runtimeListeners.push(fn)
      }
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
    async getFolders() {
      return JSON.parse(JSON.stringify(store.yt_folders));
    },
    async getChannels() {
      return JSON.parse(JSON.stringify(store.yt_channels));
    },
    async getSettings() {
      return JSON.parse(JSON.stringify(store.yt_settings));
    },
    async updateSettings(partial) {
      stats.updateSettingsCalls++;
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
    Event: win.Event,
    CustomEvent: win.CustomEvent,
    URL,
    Date: MockDate,
    performance,
    setTimeout: vSetTimeout,
    clearTimeout: vClearTimeout,
    setInterval: vSetInterval,
    clearInterval: vClearInterval,
    requestAnimationFrame: vRequestAnimationFrame,
    cancelAnimationFrame: vCancelAnimationFrame,
    console,
    Map,
    Set,
    WeakMap,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Promise,
    JSON,
    Math,
    RegExp,
    Error
  };
  win.MutationObserver = MockMutationObserver;
  win.IntersectionObserver = MockIntersectionObserver;
  win.setTimeout = vSetTimeout;
  win.clearTimeout = vClearTimeout;
  win.setInterval = vSetInterval;
  win.clearInterval = vClearInterval;
  win.requestAnimationFrame = vRequestAnimationFrame;
  win.cancelAnimationFrame = vCancelAnimationFrame;
  win.performance = performance;

  const vmContext = vm.createContext(contextObj);

  async function flushMicrotasks(rounds = 8) {
    for (let i = 0; i < rounds; i++) {
      await Promise.resolve();
    }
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
      if (nextEntry.interval !== null) {
        nextEntry.fireAt = virtualNow + nextEntry.interval;
      } else {
        timers.delete(nextEntry.id);
      }
      nextEntry.fn();
      await flushMicrotasks();
    }

    virtualNow = targetTime;
    await flushMicrotasks();
  }

  function startContentScript() {
    vm.runInContext(contentJsSource, vmContext, { filename: 'scripts/content.js' });
  }

  function triggerIntersection(target, isIntersecting = true) {
    let fired = 0;
    for (const obs of intersectionObservers) {
      if (!obs._disconnected && obs._targets.has(target)) {
        obs._callback([{ target, isIntersecting, intersectionRatio: isIntersecting ? 1 : 0 }], obs);
        fired++;
      }
    }
    return fired;
  }

  function emitExternalStorageChange(changes, areaName = 'local') {
    if (changes.yt_settings && changes.yt_settings.newValue) {
      store.yt_settings = JSON.parse(JSON.stringify(changes.yt_settings.newValue));
    }
    if (changes.yt_folders && changes.yt_folders.newValue) {
      store.yt_folders = JSON.parse(JSON.stringify(changes.yt_folders.newValue));
    }
    if (changes.yt_channels && changes.yt_channels.newValue) {
      store.yt_channels = JSON.parse(JSON.stringify(changes.yt_channels.newValue));
    }
    storageListeners.forEach(fn => fn(changes, areaName));
  }

  return {
    doc,
    win,
    store,
    stats,
    intersectionObservers,
    mutationObservers,
    startContentScript,
    flushMicrotasks,
    advanceTime,
    triggerIntersection,
    emitExternalStorageChange
  };
}

// ---------------------------------------------------------------------------
// 4. DOM Fixture Builders
// ---------------------------------------------------------------------------
function createGuideSidebar(doc) {
  const guide = doc.createElement('ytd-guide-renderer');
  const sections = doc.createElement('div');
  sections.id = 'sections';
  const s1 = doc.createElement('ytd-guide-section-renderer');
  const s2 = doc.createElement('ytd-guide-section-renderer');
  sections.appendChild(s1);
  sections.appendChild(s2);
  guide.appendChild(sections);
  doc.body.appendChild(guide);
  return sections;
}

function createSubscriptionsFeedDom(doc) {
  const browse = doc.createElement('ytd-browse');
  browse.setAttribute('page-subtype', 'subscriptions');
  const richGrid = doc.createElement('ytd-rich-grid-renderer');
  const contents = doc.createElement('div');
  contents.id = 'contents';
  richGrid.appendChild(contents);
  browse.appendChild(richGrid);
  doc.body.appendChild(browse);
  return { browse, richGrid, contents };
}

function createVideoCard(doc, {
  videoId = 'vid1',
  channelHandle = '@chanA',
  channelName = 'Channel A',
  title = 'Sample Video',
  durationText = '10:00',
  includeAuthor = true,
  modernLockup = false
} = {}) {
  const card = doc.createElement('ytd-rich-item-renderer');
  const thumb = doc.createElement('a');
  thumb.id = 'thumbnail';
  thumb.setAttribute('href', `/watch?v=${videoId}`);
  card.appendChild(thumb);

  const titleLink = doc.createElement('a');
  titleLink.id = 'video-title';
  titleLink.setAttribute('href', `/watch?v=${videoId}`);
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

  if (includeAuthor) {
    if (modernLockup) {
      const lockupMeta = doc.createElement('yt-lockup-metadata-view-model');
      const a = doc.createElement('a');
      a.setAttribute('href', `/${channelHandle}`);
      a.textContent = channelName;
      lockupMeta.appendChild(a);
      card.appendChild(lockupMeta);
    } else {
      const chName = doc.createElement('ytd-channel-name');
      const a = doc.createElement('a');
      a.setAttribute('href', `/${channelHandle}`);
      a.textContent = channelName;
      chName.appendChild(a);
      card.appendChild(chName);
    }
  }
  return card;
}

function createGridRow(doc, cards = []) {
  const row = doc.createElement('ytd-rich-grid-row');
  const rowContents = doc.createElement('div');
  rowContents.id = 'contents';
  row.appendChild(rowContents);
  for (const card of cards) rowContents.appendChild(card);
  return row;
}

function createContinuationItem(doc, id = 'cont-main', withSpinner = false) {
  const cont = doc.createElement('ytd-continuation-item-renderer');
  cont.id = id;
  if (withSpinner) {
    const spinner = doc.createElement('tp-yt-paper-spinner');
    spinner.setAttribute('active', '');
    cont.appendChild(spinner);
  }
  return cont;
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

const DEFAULT_TEST_DATA = {
  folders: [
    { id: 'folder_a', name: 'Folder A', icon: '💻', color: '#2196f3', channels: ['UC_A'] },
    { id: 'folder_b', name: 'Folder B', icon: '🎮', color: '#4caf50', channels: ['UC_B'] }
  ],
  channels: {
    UC_A: { id: 'UC_A', name: 'Channel A', handle: '@chanA', isSubscribed: true },
    UC_B: { id: 'UC_B', name: 'Channel B', handle: '@chanB', isSubscribed: true }
  }
};

// ---------------------------------------------------------------------------
// 5. Seven Core Test Scenarios (F-01..F-06)
// ---------------------------------------------------------------------------
async function test1LateHydrationRecovery() {
  console.log('▶ [Test 1] F-01a Late Hydration Recovery (pending-author guard + MutationObserver)...');
  const h = createContentTestHarness({
    ...DEFAULT_TEST_DATA,
    settings: { activeFeedFolderId: 'folder_a', selectedFeedFolderIds: ['folder_a'] }
  });
  createGuideSidebar(h.doc);
  const { contents } = createSubscriptionsFeedDom(h.doc);

  const initialCard = createVideoCard(h.doc, { videoId: 'a0', channelHandle: '@chanA', channelName: 'Channel A' });
  contents.appendChild(createGridRow(h.doc, [initialCard]));

  h.startContentScript();
  await h.advanceTime(60);

  assert.strictEqual(isCardHidden(initialCard), false, 'Matching initial card should be visible');

  // Insert new card WITHOUT author link (simulating Polymer before channel metadata hydrates)
  const lateCard = createVideoCard(h.doc, { videoId: 'late1', includeAuthor: false });
  const row2 = createGridRow(h.doc, [lateCard]);
  contents.appendChild(row2);

  await h.advanceTime(80);
  assert(isCardHidden(lateCard), 'Card without author link must be hidden as pending under folder filter');
  assert(lateCard.classList.contains('yt-org-card-hidden'), 'Pending hidden card should have .yt-org-card-hidden');

  // Hydrate author link inside modern yt-lockup-metadata-view-model (also covers F-06 selector)
  const lockupMeta = h.doc.createElement('yt-lockup-metadata-view-model');
  const authorLink = h.doc.createElement('a');
  authorLink.setAttribute('href', '/@chanA');
  authorLink.textContent = 'Channel A';
  lockupMeta.appendChild(authorLink);
  lateCard.appendChild(lockupMeta);

  await h.advanceTime(80);
  assert.strictEqual(isCardHidden(lateCard), false, 'Late-hydrated matching card must immediately unhide via MutationObserver');
  assert.strictEqual(lateCard.classList.contains('yt-org-card-hidden'), false, '.yt-org-card-hidden must be removed after late hydration');
  console.log('  ✅ Test 1 Passed: Pending-author guard & late hydration recovery verified\n');
}

async function test2DirectFolderSwitch() {
  console.log('▶ [Test 2] F-01b Direct Folder A -> B Switch without resetting to 全部動態...');
  const h = createContentTestHarness(DEFAULT_TEST_DATA);
  createGuideSidebar(h.doc);
  const { contents } = createSubscriptionsFeedDom(h.doc);

  const cardA = createVideoCard(h.doc, { videoId: 'vA', channelHandle: '@chanA', channelName: 'Channel A' });
  const cardB = createVideoCard(h.doc, { videoId: 'vB', channelHandle: '@chanB', channelName: 'Channel B', modernLockup: true });
  contents.appendChild(createGridRow(h.doc, [cardA, cardB]));

  h.startContentScript();
  await h.advanceTime(60);

  const chipA = h.doc.querySelector('.yt-org-chip[data-folder-id="folder_a"]');
  const chipB = h.doc.querySelector('.yt-org-chip[data-folder-id="folder_b"]');
  assert(chipA && chipB, 'Folder A and Folder B filter chips must exist');

  // Click Folder A
  chipA.click();
  await h.advanceTime(60);
  assert.strictEqual(isCardHidden(cardA), false, 'Card A visible under Folder A');
  assert.strictEqual(isCardHidden(cardB), true, 'Card B hidden under Folder A');

  // Click Folder B directly WITHOUT clicking "全部動態"
  chipB.click();
  await h.advanceTime(60);
  assert.strictEqual(isCardHidden(cardA), true, 'Card A must hide after switching directly to Folder B');
  assert.strictEqual(isCardHidden(cardB), false, 'Card B must unhide after switching directly to Folder B');
  assert.strictEqual(cardB.classList.contains('yt-org-card-hidden'), false);
  console.log('  ✅ Test 2 Passed: Direct Folder A -> B switch works cleanly\n');
}

async function test3HiddenShelfIsolation() {
  console.log('▶ [Test 3] F-01c Hidden Shelf Isolation (.yt-org-hidden-shelf)...');
  const h = createContentTestHarness({
    ...DEFAULT_TEST_DATA,
    settings: { activeFeedFolderId: 'folder_a', selectedFeedFolderIds: ['folder_a'] }
  });
  createGuideSidebar(h.doc);
  const { contents } = createSubscriptionsFeedDom(h.doc);

  const shelf = h.doc.createElement('ytd-rich-section-renderer');
  const shelfCardMatchingA = createVideoCard(h.doc, { videoId: 's1', channelHandle: '@chanA', channelName: 'Channel A' });
  shelf.appendChild(shelfCardMatchingA);
  contents.appendChild(shelf);

  const regularCardB = createVideoCard(h.doc, { videoId: 'rB', channelHandle: '@chanB', channelName: 'Channel B' });
  contents.appendChild(createGridRow(h.doc, [regularCardB]));

  h.startContentScript();
  await h.advanceTime(60);

  assert(shelf.classList.contains('yt-org-hidden-shelf'), 'Shelf section must receive .yt-org-hidden-shelf when filtering');
  assert.strictEqual(shelf.classList.contains('yt-org-hidden'), false, 'Shelf section should use .yt-org-hidden-shelf rather than .yt-org-hidden');
  assert.strictEqual(
    shelfCardMatchingA.classList.contains('yt-org-card-hidden') || shelf.classList.contains('yt-org-hidden-shelf'),
    true,
    'Card inside hidden shelf must remain hidden'
  );
  // If shelfCardMatchingA had been counted as visible, empty state wouldn't appear; verify empty state shows 0 visible cards!
  const emptyState = h.doc.getElementById('yt-org-feed-empty-state');
  assert(emptyState && emptyState.style.display !== 'none', 'Card inside .yt-org-hidden-shelf must NOT be counted as visible');
  console.log('  ✅ Test 3 Passed: Hidden shelf isolated from regular video cards and visible count\n');
}

async function test4EmptyGridRowCollapsing() {
  console.log('▶ [Test 4] F-04 Empty ytd-rich-grid-row Collapsing (.yt-org-empty-row)...');
  const h = createContentTestHarness(DEFAULT_TEST_DATA);
  createGuideSidebar(h.doc);
  const { contents } = createSubscriptionsFeedDom(h.doc);

  const cardA = createVideoCard(h.doc, { videoId: 'rowA', channelHandle: '@chanA', channelName: 'Channel A' });
  const cardB1 = createVideoCard(h.doc, { videoId: 'rowB1', channelHandle: '@chanB', channelName: 'Channel B' });
  const cardB2 = createVideoCard(h.doc, { videoId: 'rowB2', channelHandle: '@chanB', channelName: 'Channel B' });
  const rowMixed = createGridRow(h.doc, [cardA, cardB1]);
  const rowOnlyB = createGridRow(h.doc, [cardB2]);
  contents.appendChild(rowMixed);
  contents.appendChild(rowOnlyB);

  h.startContentScript();
  await h.advanceTime(60);

  // Filter Folder A -> rowOnlyB has all child cards hidden, rowMixed still has cardA visible
  h.doc.querySelector('.yt-org-chip[data-folder-id="folder_a"]').click();
  await h.advanceTime(60);

  assert.strictEqual(rowMixed.classList.contains('yt-org-empty-row'), false, 'Row with at least 1 visible card must NOT have .yt-org-empty-row');
  assert.strictEqual(rowOnlyB.classList.contains('yt-org-empty-row'), true, 'Row with all cards hidden must have .yt-org-empty-row');

  // Switch to Folder B -> rowOnlyB now has cardB2 visible -> .yt-org-empty-row removed
  h.doc.querySelector('.yt-org-chip[data-folder-id="folder_b"]').click();
  await h.advanceTime(60);
  assert.strictEqual(rowOnlyB.classList.contains('yt-org-empty-row'), false, 'Revealing a card in row must remove .yt-org-empty-row');
  console.log('  ✅ Test 4 Passed: Empty grid rows collapse and restore accurately\n');
}

async function test5BottomContinuationPump() {
  console.log('▶ [Test 5] F-02 Bottom Continuation Pump Beyond 6 Cards + Spinner + Pause/Continue...');
  const h = createContentTestHarness({
    ...DEFAULT_TEST_DATA,
    settings: { activeFeedFolderId: 'folder_a', selectedFeedFolderIds: ['folder_a'] }
  });
  createGuideSidebar(h.doc);

  // Hidden stale <ytd-browse hidden> with a stale continuation that MUST be ignored
  const staleBrowse = h.doc.createElement('ytd-browse');
  staleBrowse.setAttribute('hidden', '');
  const staleGrid = h.doc.createElement('ytd-rich-grid-renderer');
  const staleCont = createContinuationItem(h.doc, 'stale-hidden-cont');
  staleGrid.appendChild(staleCont);
  staleBrowse.appendChild(staleGrid);
  h.doc.body.appendChild(staleBrowse);

  // Active subscriptions browse with 10 visible cards (>= 6 and >= 8 initial target)
  const { contents } = createSubscriptionsFeedDom(h.doc);
  for (let i = 0; i < 10; i++) {
    const c = createVideoCard(h.doc, { videoId: `v${i}`, channelHandle: '@chanA', channelName: 'Channel A' });
    contents.appendChild(createGridRow(h.doc, [c]));
  }
  const scopedCont = createContinuationItem(h.doc, 'scoped-active-cont');
  contents.appendChild(scopedCont);

  h.startContentScript();
  await h.advanceTime(80);

  // Verify IntersectionObserver observes scopedCont and ignores staleCont
  let observesScoped = false;
  let observesStale = false;
  for (const obs of h.intersectionObservers) {
    if (obs._disconnected) continue;
    if (obs._targets.has(scopedCont)) observesScoped = true;
    if (obs._targets.has(staleCont)) observesStale = true;
  }
  assert.strictEqual(observesStale, false, 'Continuation inside <ytd-browse hidden> must be ignored');
  assert.strictEqual(observesScoped, true, 'Active scoped continuation must be observed by IntersectionObserver');
  assert.strictEqual(
    h.stats.scrollIntoViewCalls.some(c => c.el === staleCont),
    false,
    'Hidden continuation must never be scrolled into view'
  );

  // With 10 visible cards (>= 6), triggering IntersectionObserver for scopedCont starts a scroll wave (target 10 + 6 = 16)
  h.win.scrollY = 3200;
  h.win.pageYOffset = 3200;
  const fired = h.triggerIntersection(scopedCont, true);
  assert(fired > 0, 'triggerIntersection should notify active IntersectionObserver');
  await h.advanceTime(60);

  const statusBar = h.doc.getElementById('yt-org-feed-pump-status');
  assert(statusBar, '#yt-org-feed-pump-status must be rendered during scroll wave');
  assert(statusBar.textContent.includes('10') && statusBar.textContent.includes('正在掃描'), 'Status bar must show scanning count 10');

  const pauseBtn = h.doc.getElementById('yt-org-pump-pause-btn');
  const continueBtn = h.doc.getElementById('yt-org-pump-continue-btn');
  const resetBtn = h.doc.getElementById('yt-org-pump-reset-btn');
  assert(pauseBtn && continueBtn && resetBtn, 'All pump status bar buttons must exist');
  assert.strictEqual(pauseBtn.style.display, 'inline-flex', 'Pause button must be visible while wave is active');
  assert.strictEqual(continueBtn.style.display, 'none', 'Continue button must be hidden while wave is active');

  // Add active spinner to scopedCont -> watchdog must wait across >2500ms without burning attempts or stalling
  const spinner = h.doc.createElement('tp-yt-paper-spinner');
  spinner.setAttribute('active', '');
  scopedCont.appendChild(spinner);
  const scrollEventsBeforeSpinner = h.stats.scrollEventsDispatched;
  await h.advanceTime(3200);
  assert.strictEqual(
    h.stats.scrollEventsDispatched,
    scrollEventsBeforeSpinner,
    'Active spinner must prevent burning continuation triggers'
  );
  assert.strictEqual(
    pauseBtn.style.display,
    'inline-flex',
    'Pump must stay in scanning state (not stalled) while spinner is active'
  );

  // Remove spinner and test Pause -> Continue
  spinner.remove();
  pauseBtn.click();
  await h.advanceTime(60);

  assert.strictEqual(pauseBtn.style.display, 'none', 'Pause button must hide after pausing');
  assert.strictEqual(continueBtn.style.display, 'inline-flex', 'Continue button must show after pausing');
  const scrollEventsWhilePaused = h.stats.scrollEventsDispatched;
  await h.advanceTime(1000);
  assert.strictEqual(
    h.stats.scrollEventsDispatched,
    scrollEventsWhilePaused,
    'Paused pump must not dispatch scroll triggers'
  );

  // Resume via #yt-org-pump-continue-btn (starts new wave from 10 -> 16)
  continueBtn.click();
  await h.advanceTime(60);
  assert.strictEqual(pauseBtn.style.display, 'inline-flex', 'Clicking #yt-org-pump-continue-btn must resume scanning');
  assert(
    h.stats.scrollEventsDispatched > scrollEventsWhilePaused,
    'Resuming via #yt-org-pump-continue-btn must trigger continuation load'
  );

  // Append 3 cards (total 13 < 16) -> wave should STILL be active
  for (let i = 10; i < 13; i++) {
    const c = createVideoCard(h.doc, { videoId: `v${i}`, channelHandle: '@chanA', channelName: 'Channel A' });
    contents.insertBefore(createGridRow(h.doc, [c]), scopedCont);
  }
  await h.advanceTime(120);
  assert.strictEqual(pauseBtn.style.display, 'inline-flex', 'Wave must continue when visible=13 < target=16');

  // Append 3 more matching cards (total 10 + 6 = 16) -> wave reaches target and settles
  for (let i = 13; i < 16; i++) {
    const c = createVideoCard(h.doc, { videoId: `v${i}`, channelHandle: '@chanA', channelName: 'Channel A' });
    contents.insertBefore(createGridRow(h.doc, [c]), scopedCont);
  }
  await h.advanceTime(120);

  assert.strictEqual(pauseBtn.style.display, 'none', 'Wave must settle after reaching 16 visible cards');
  assert.strictEqual(continueBtn.style.display, 'inline-flex', 'Continue button should be available after wave completes');
  console.log('  ✅ Test 5 Passed: Scoped continuation, >=6 card wave (10->16), spinner wait, pause/continue & status bar verified\n');
}

async function test6SelfWriteEchoSuppression() {
  console.log('▶ [Test 6] F-05 Self-Write Settings Echo Suppression & Cross-Tab Sync...');
  const h = createContentTestHarness(DEFAULT_TEST_DATA);
  createGuideSidebar(h.doc);
  const { contents } = createSubscriptionsFeedDom(h.doc);
  contents.appendChild(createGridRow(h.doc, [
    createVideoCard(h.doc, { videoId: 'e1', channelHandle: '@chanA', channelName: 'Channel A' }),
    createVideoCard(h.doc, { videoId: 'e2', channelHandle: '@chanB', channelName: 'Channel B' })
  ]));

  h.startContentScript();
  await h.advanceTime(80);

  const barBefore = h.doc.getElementById('yt-org-feed-filter-bar');
  const listBefore = h.doc.querySelector('.yt-org-folder-list');
  const getAllDataBefore = h.stats.getAllDataCalls;

  assert(barBefore && listBefore, 'Filter bar and sidebar folder list must be rendered');

  // Switch folder chip locally (triggers updateSettings -> storage.onChanged + yt-folders-storage-updated)
  h.doc.querySelector('.yt-org-chip[data-folder-id="folder_a"]').click();
  await h.advanceTime(250); // past 120ms debounce

  assert.strictEqual(
    h.stats.getAllDataCalls,
    getAllDataBefore,
    'Local folder chip switch must suppress self-write storage echo (no redundant loadData / getAllData)'
  );
  assert.strictEqual(
    h.doc.getElementById('yt-org-feed-filter-bar'),
    barBefore,
    'renderFeedFilterBar must NOT rebuild DOM element on local settings echo'
  );
  assert.strictEqual(
    h.doc.querySelector('.yt-org-folder-list'),
    listBefore,
    'injectSidebarSection must NOT rebuild sidebar list on local settings echo'
  );

  // After suppression window (> 500ms), external cross-tab yt_settings change MUST still sync
  await h.advanceTime(400);
  const nextSettings = Object.assign({}, h.store.yt_settings, {
    activeFeedFolderId: 'folder_b',
    selectedFeedFolderIds: ['folder_b']
  });
  h.emitExternalStorageChange({
    yt_settings: { oldValue: h.store.yt_settings, newValue: nextSettings }
  });
  await h.advanceTime(200);

  assert(
    h.stats.getAllDataCalls > getAllDataBefore,
    'External cross-tab yt_settings change after echo window must still trigger sync refresh'
  );
  console.log('  ✅ Test 6 Passed: Local self-write echo suppressed while cross-tab sync preserved\n');
}

async function test7IncrementalPerformanceBenchmark() {
  console.log('▶ [Test 7] F-03 Incremental O(delta N) Performance Benchmark (1,500 existing + 20x30 new cards)...');
  const h = createContentTestHarness({
    ...DEFAULT_TEST_DATA,
    settings: { activeFeedFolderId: 'folder_a', selectedFeedFolderIds: ['folder_a'] }
  });
  createGuideSidebar(h.doc);
  const { contents } = createSubscriptionsFeedDom(h.doc);

  const existingCards = [];
  for (let i = 0; i < 1500; i++) {
    const matchA = i % 2 === 0;
    const card = createVideoCard(h.doc, {
      videoId: `init_${i}`,
      channelHandle: matchA ? '@chanA' : '@chanB',
      channelName: matchA ? 'Channel A' : 'Channel B',
      title: `Existing Video ${i}`
    });
    existingCards.push(card);
  }
  // Group 4 cards per row like YouTube desktop grid (375 rows)
  for (let i = 0; i < existingCards.length; i += 4) {
    contents.appendChild(createGridRow(h.doc, existingCards.slice(i, i + 4)));
  }

  h.startContentScript();
  await h.advanceTime(100);

  // Verify initial pass applied properly
  assert.strictEqual(isCardHidden(existingCards[0]), false, 'Existing card 0 (@chanA) should be visible');
  assert.strictEqual(isCardHidden(existingCards[1]), true, 'Existing card 1 (@chanB) should be hidden');

  // Instrument querySelectorAll on existing 1,500 cards AFTER initial pass
  const existingCardSet = new Set(existingCards);
  let existingCardQueryCount = 0;
  h.stats.onElementQuerySelectorAll = (el) => {
    if (existingCardSet.has(el)) {
      existingCardQueryCount++;
    }
  };

  // Pre-build 20 batches x 30 mock cards (600 new cards) outside the filter benchmark timer
  // so Windows GC/mock-DOM construction jitter does not skew the incremental filter measurement.
  const newCards = [];
  const batchesToAppend = [];
  for (let b = 0; b < 20; b++) {
    const rowsInBatch = [];
    for (let j = 0; j < 30; j += 3) {
      const batchRowCards = [];
      for (let k = 0; k < 3; k++) {
        const idx = b * 30 + j + k;
        const matchA = idx % 3 === 0;
        const card = createVideoCard(h.doc, {
          videoId: `new_${idx}`,
          channelHandle: matchA ? '@chanA' : '@chanB',
          channelName: matchA ? 'Channel A' : 'Channel B',
          title: `Incremental Video ${idx}`,
          modernLockup: true
        });
        batchRowCards.push(card);
        newCards.push({ card, matchA });
      }
      rowsInBatch.push(createGridRow(h.doc, batchRowCards));
    }
    batchesToAppend.push(rowsInBatch);
  }

  // Append 20 batches x 30 new cards (600 new cards) via MutationObserver and time ONLY incremental filtering
  const tStart = performance.now();
  for (let b = 0; b < batchesToAppend.length; b++) {
    const rowsInBatch = batchesToAppend[b];
    for (let r = 0; r < rowsInBatch.length; r++) {
      contents.appendChild(rowsInBatch[r]);
    }
    await h.advanceTime(60);
  }
  const incrementalElapsedMs = performance.now() - tStart;

  assert.strictEqual(
    existingCardQueryCount,
    0,
    `Existing 1,500 cards must NOT be re-queried during incremental passes (got ${existingCardQueryCount} calls)`
  );
  assert(
    incrementalElapsedMs < 50,
    `20 incremental filter passes (600 new cards on 1,500 existing) took ${incrementalElapsedMs.toFixed(2)}ms, expected < 50ms`
  );

  // Spot-check correctness on incremental cards
  for (let i = 0; i < newCards.length; i++) {
    const { card, matchA } = newCards[i];
    assert.strictEqual(
      isCardHidden(card),
      !matchA,
      `Incremental card ${i} visibility mismatch (matchA=${matchA})`
    );
  }

  console.log(
    `  ✅ Test 7 Passed: 20x30 incremental passes on 1,500 existing cards took ${incrementalElapsedMs.toFixed(2)}ms (< 50ms), existing-card querySelectorAll count = ${existingCardQueryCount}\n`
  );
  return incrementalElapsedMs;
}

// ---------------------------------------------------------------------------
// 6. Runner
// ---------------------------------------------------------------------------
async function runAll() {
  console.log('🚀 Starting /feed/subscriptions Filtering & Infinite-Scroll Refactor Tests...\n');
  runStaticInvariants();
  await test1LateHydrationRecovery();
  await test2DirectFolderSwitch();
  await test3HiddenShelfIsolation();
  await test4EmptyGridRowCollapsing();
  await test5BottomContinuationPump();
  await test6SelfWriteEchoSuppression();
  const benchMs = await test7IncrementalPerformanceBenchmark();

  console.log('📊 BENCHMARK SUMMARY:');
  console.log(`  - Incremental O(delta N) (1,500 existing + 20x30 new): ${benchMs.toFixed(2)}ms (< 50ms), 0 existing-card re-queries`);
  console.log('\n🎉 ALL FEED SCROLL & PERFORMANCE TESTS PASSED 100%! 🎉');
}

runAll().catch((err) => {
  console.error('\n❌ TEST FAILED:', err && err.stack ? err.stack : err);
  process.exit(1);
});
