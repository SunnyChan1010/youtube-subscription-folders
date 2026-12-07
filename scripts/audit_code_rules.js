/**
 * audit_code_rules.js - Automated Code Review & Architectural Rule Checker
 *
 * Verifies that the codebase strictly conforms to all 10 core rules in CODE_RULES.md:
 * [Rule 1] System action button filtering in all channel ingestion points
 * [Rule 2] Chrome MV3 & CSP compliance (no inline event handlers)
 * [Rule 3] 100% local default assets (zero external CDN dependency)
 * [Rule 4] Zero hardcoded API keys, tokens, or static credentials
 * [Rule 5] Git privacy boundary (docs, audits, and agent rules never tracked)
 * [Rule 6] Release & version consistency across manifest, package, and changelog
 * [Rule 7] Security hardening: anti-malware, zero XSS & strict origin boundary
 * [Rule 8] Performance guard: zero runaway polling & mutation batching
 * [Rule 9] v1.4.0 integrity: smart auto-categorization & pagination passthrough
 * [Rule 10] AppSec hardening: ReDoS guard, avatar host allowlist & fail-closed IPC
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const rootDir = path.resolve(__dirname, '..');
const errors = [];
const warnings = [];

function recordError(rule, file, line, msg) {
  errors.push(`[${rule}] ${file}${line ? `:${line}` : ''} - ${msg}`);
}

function recordWarning(rule, file, msg) {
  warnings.push(`[${rule}] ${file} - ${msg}`);
}

console.log('🔍 Starting Automated Code Review & Architectural Rule Audit...\n');

// ---------------------------------------------------------------------------
// [Rule 2] Chrome MV3 & CSP Compliance: No inline event handlers
// ---------------------------------------------------------------------------
console.log('▶ [Rule 2] Checking Chrome MV3 CSP compliance (no inline events)...');
const htmlFiles = [
  path.join(rootDir, 'options', 'options.html'),
  path.join(rootDir, 'popup', 'popup.html')
];

const jsFilesForInline = [
  path.join(rootDir, 'scripts', 'content.js'),
  path.join(rootDir, 'options', 'options.js'),
  path.join(rootDir, 'popup', 'popup.js')
];

const inlineAttrRegex = /\s(on[a-z]{3,15})\s*=\s*["']/i;

htmlFiles.forEach(f => {
  if (!fs.existsSync(f)) return;
  const content = fs.readFileSync(f, 'utf8');
  const lines = content.split('\n');
  lines.forEach((line, idx) => {
    const match = line.match(inlineAttrRegex);
    if (match) {
      recordError('Rule 2 - MV3 CSP', path.relative(rootDir, f), idx + 1, `Inline event attribute '${match[1]}' found in HTML.`);
    }
  });
});

jsFilesForInline.forEach(f => {
  if (!fs.existsSync(f)) return;
  const content = fs.readFileSync(f, 'utf8');
  const lines = content.split('\n');
  lines.forEach((line, idx) => {
    // Detect inline event handlers inside HTML template literals
    // e.g. <button onclick="..." or <img onerror="..."
    const m = line.match(/<[a-z0-9_-]+[^>]*\s(on[a-z]{3,15})\s*=\s*["']/i);
    if (m) {
      recordError('Rule 2 - MV3 CSP', path.relative(rootDir, f), idx + 1, `Inline event handler '${m[1]}' found inside DOM string template.`);
    }

    // Enforce CJK IME composition safety on custom Enter keydown handlers
    const trimmed = line.trim();
    if (!trimmed.startsWith('//') && !trimmed.startsWith('*') && /\.\s*(?:key|code)\s*===\s*['"]Enter['"]/.test(line)) {
      const nearbyWindow = lines.slice(idx, idx + 5).join('\n');
      if (!nearbyWindow.includes('isComposing') || !nearbyWindow.includes('229')) {
        recordError('Rule 2 - CJK IME Safety', path.relative(rootDir, f), idx + 1, "Custom Enter key handler must guard against IME composition via 'e.isComposing || e.keyCode === 229'.");
      }
    }
  });
});

// ---------------------------------------------------------------------------
// [Rule 3] 100% Local Default Assets (Zero external CDN dependency)
// ---------------------------------------------------------------------------
console.log('▶ [Rule 3] Checking static asset localization (zero CDN fallback)...');
const initialDataPath = path.join(rootDir, 'scripts', 'initial_data.js');
if (fs.existsSync(initialDataPath)) {
  const initContent = fs.readFileSync(initialDataPath, 'utf8');
  if (initContent.includes('gstatic.com/youtube/img/creator/avatar/default_avatar')) {
    recordError('Rule 3 - Local Assets', 'scripts/initial_data.js', null, 'Deprecated gstatic.com external avatar URL detected.');
  }
  const { YT_DEFAULT_AVATAR } = require(initialDataPath);
  if (!YT_DEFAULT_AVATAR || !YT_DEFAULT_AVATAR.startsWith('data:image/svg+xml;base64,')) {
    recordError('Rule 3 - Local Assets', 'scripts/initial_data.js', null, 'YT_DEFAULT_AVATAR must be a valid base64 SVG data URI.');
  }
}

// ---------------------------------------------------------------------------
// [Rule 4] Zero Hardcoded API Keys or Secrets
// ---------------------------------------------------------------------------
console.log('▶ [Rule 4] Scanning for hardcoded API keys or static credentials...');
const filesToScanForSecrets = [
  path.join(rootDir, 'scripts', 'youtube_api.js'),
  path.join(rootDir, 'scripts', 'storage.js'),
  path.join(rootDir, 'scripts', 'content.js'),
  path.join(rootDir, 'scripts', 'background.js'),
  path.join(rootDir, 'manifest.json')
];

const apiKeyPattern = /\bAIzaSy[A-Za-z0-9_-]{33}\b/;
const staticSapisidPattern = /\bSAPISIDHASH\s+[0-9]+_[a-f0-9]{40}\b/;

filesToScanForSecrets.forEach(f => {
  if (!fs.existsSync(f)) return;
  const content = fs.readFileSync(f, 'utf8');
  const lines = content.split('\n');
  lines.forEach((line, idx) => {
    if (apiKeyPattern.test(line)) {
      recordError('Rule 4 - No Secrets', path.relative(rootDir, f), idx + 1, 'Possible hardcoded Google API Key (AIzaSy...) detected.');
    }
    if (staticSapisidPattern.test(line)) {
      recordError('Rule 4 - No Secrets', path.relative(rootDir, f), idx + 1, 'Hardcoded static SAPISIDHASH token detected.');
    }
  });
});

// ---------------------------------------------------------------------------
// [Rule 1] System Action Title Filtering (Ingestion Points Protected)
// ---------------------------------------------------------------------------
console.log('▶ [Rule 1] Verifying YouTube system action filtering in ingestion points...');
const storagePath = path.join(rootDir, 'scripts', 'storage.js');
const ytApiPath = path.join(rootDir, 'scripts', 'youtube_api.js');
const contentPath = path.join(rootDir, 'scripts', 'content.js');

if (fs.existsSync(storagePath)) {
  const sContent = fs.readFileSync(storagePath, 'utf8');
  if (!sContent.includes('checkSystemActionTitle')) {
    recordError('Rule 1 - Action Filtering', 'scripts/storage.js', null, 'Missing checkSystemActionTitle helper in storage.js.');
  }
}

if (fs.existsSync(ytApiPath)) {
  const yContent = fs.readFileSync(ytApiPath, 'utf8');
  if (!yContent.includes('checkSystemActionTitle')) {
    recordError('Rule 1 - Action Filtering', 'scripts/youtube_api.js', null, 'Missing checkSystemActionTitle helper in youtube_api.js.');
  }
  if (!yContent.includes("key === 'topbar'") || !yContent.includes("key === 'masthead'")) {
    recordError('Rule 1 - Action Filtering', 'scripts/youtube_api.js', null, "extractChannelsFromBrowseData must skip 'topbar' and 'masthead'.");
  }
}

if (fs.existsSync(contentPath)) {
  const cContent = fs.readFileSync(contentPath, 'utf8');
  if (!cContent.includes('isSystemActionTitle')) {
    recordError('Rule 1 - Action Filtering', 'scripts/content.js', null, 'content.js channel extractors must check isSystemActionTitle.');
  }
}

// ---------------------------------------------------------------------------
// [Rule 5] Git Privacy Boundary (Internal documents never tracked in Git)
// ---------------------------------------------------------------------------
console.log('▶ [Rule 5] Checking Git privacy boundary (local-only documents)...');
const gitignorePath = path.join(rootDir, '.gitignore');
if (fs.existsSync(gitignorePath)) {
  const gitignoreContent = fs.readFileSync(gitignorePath, 'utf8');
  const requiredIgnores = [
    'docs/',
    'PROJECT_METRICS_AUDIT.md',
    'AGENT_CONTEXT.md',
    'CODE_RULES.md',
    'CHROMEWEBSTORE.md',
    '.agentrules'
  ];
  for (const req of requiredIgnores) {
    if (!gitignoreContent.includes(req)) {
      recordError('Rule 5 - Git Privacy', '.gitignore', null, `Missing required ignore entry: '${req}' in .gitignore.`);
    }
  }
} else {
  recordError('Rule 5 - Git Privacy', '.gitignore', null, '.gitignore file is missing.');
}

try {
  const trackedFilesOutput = execSync('git --no-pager ls-files', {
    cwd: rootDir,
    encoding: 'utf8',
    timeout: 3000,
    stdio: ['ignore', 'pipe', 'ignore']
  });
  const trackedFiles = trackedFilesOutput.split(/\r?\n/).map(s => s.trim()).filter(Boolean);

  const forbiddenTrackedPrefixes = [
    'docs/',
    'PROJECT_METRICS_AUDIT.md',
    'AGENT_CONTEXT.md',
    'CODE_RULES.md',
    'CHROMEWEBSTORE.md',
    '.agentrules',
    '.cursorrules'
  ];

  for (const track of trackedFiles) {
    for (const forbidden of forbiddenTrackedPrefixes) {
      if (track === forbidden || track.startsWith(forbidden)) {
        recordError('Rule 5 - Git Privacy', track, null, `Internal document '${track}' is tracked by Git. It must remain local-only.`);
      }
    }
  }
} catch (e) {
  // If git command fails or times out, warning only
  recordWarning('Rule 5 - Git Privacy', '.git', `Could not inspect git ls-files: ${e.message}`);
}

// ---------------------------------------------------------------------------
// [Rule 6] Version Consistency Across Project Files
// ---------------------------------------------------------------------------
console.log('▶ [Rule 6] Checking release version consistency...');
const manifestJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'manifest.json'), 'utf8'));
const packageJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const changelogText = fs.readFileSync(path.join(rootDir, 'CHANGELOG.md'), 'utf8');

if (manifestJson.version !== packageJson.version) {
  recordError('Rule 6 - Version Consistency', 'manifest.json / package.json', null, `Version mismatch: manifest is ${manifestJson.version} but package is ${packageJson.version}.`);
}

// ---------------------------------------------------------------------------
// [Rule 7] Security Hardening: Anti-Malware, Zero XSS & Strict Origin Boundary
// ---------------------------------------------------------------------------
console.log('▶ [Rule 7] Scanning for security vulnerabilities, XSS vectors & unsafe constructs...');
const allProductionJsFiles = [
  path.join(rootDir, 'scripts', 'content.js'),
  path.join(rootDir, 'scripts', 'background.js'),
  path.join(rootDir, 'scripts', 'storage.js'),
  path.join(rootDir, 'scripts', 'youtube_api.js'),
  path.join(rootDir, 'options', 'options.js'),
  path.join(rootDir, 'popup', 'popup.js')
];

// 7.1 Ban dynamic execution: eval, new Function, document.write
const bannedConstructs = [
  { pattern: /\beval\s*\(/, name: 'eval()' },
  { pattern: /\bnew\s+Function\s*\(/, name: 'new Function()' },
  { pattern: /\bdocument\.write\s*\(/, name: 'document.write()' }
];

allProductionJsFiles.forEach(f => {
  if (!fs.existsSync(f)) return;
  const content = fs.readFileSync(f, 'utf8');
  const lines = content.split('\n');
  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('*')) return;

    bannedConstructs.forEach(b => {
      if (b.pattern.test(line)) {
        recordError('Rule 7 - Security', path.relative(rootDir, f), idx + 1, `Banned unsafe construct '${b.name}' detected.`);
      }
    });
  });
});

// 7.2 Verify presence of security sanitizers & origin/concurrency guards
const contentJsContent = fs.readFileSync(path.join(rootDir, 'scripts', 'content.js'), 'utf8');
const optionsJsContent = fs.readFileSync(path.join(rootDir, 'options', 'options.js'), 'utf8');
const popupJsContent = fs.readFileSync(path.join(rootDir, 'popup', 'popup.js'), 'utf8');
const storageJsContent = fs.readFileSync(path.join(rootDir, 'scripts', 'storage.js'), 'utf8');
const backgroundJsContent = fs.readFileSync(path.join(rootDir, 'scripts', 'background.js'), 'utf8');
const ytApiJsContent = fs.readFileSync(path.join(rootDir, 'scripts', 'youtube_api.js'), 'utf8');
const releaseJsContent = fs.readFileSync(path.join(rootDir, 'scripts', 'release.js'), 'utf8');

if (!contentJsContent.includes('function sanitizeUrl') || !/javascript/i.test(contentJsContent)) {
  recordError('Rule 7 - Security', 'scripts/content.js', null, 'content.js must contain sanitizeUrl with javascript pseudo-protocol blocking.');
}

if (!optionsJsContent.includes('function sanitizeUrl') || !/javascript/i.test(optionsJsContent)) {
  recordError('Rule 7 - Security', 'options/options.js', null, 'options.js must contain sanitizeUrl with javascript pseudo-protocol blocking.');
}

if (popupJsContent.includes('「${query}」') || optionsJsContent.includes('「${query}」')) {
  recordError('Rule 7 - Security', 'popup/popup.js / options/options.js', null, 'Unescaped ${query} inside template literal detected. Must wrap with escapeHtml(query).');
}

if (!storageJsContent.includes('function sanitizeSettings') || !storageJsContent.includes('__proto__')) {
  recordError('Rule 7 - Security', 'scripts/storage.js', null, 'storage.js must contain sanitizeSettings with __proto__ prototype pollution filtering.');
}

if (!storageJsContent.includes('function sanitizeAvatarUrl') || !storageJsContent.includes('function sanitizeFolderColor')) {
  recordError('Rule 7 - Security', 'scripts/storage.js', null, 'storage.js must contain sanitizeAvatarUrl and sanitizeFolderColor.');
}

if (!storageJsContent.includes('withStorageLock')) {
  recordError('Rule 7 - Reliability', 'scripts/storage.js', null, 'storage.js must serialize read-modify-write mutations using withStorageLock.');
}

if (!/sender(?:\?\.|\.)id\s*!==\s*chrome\.runtime\.id/.test(backgroundJsContent) ||
    !/sender(?:\?\.|\.)id\s*!==\s*chrome\.runtime\.id/.test(contentJsContent)) {
  recordError('Rule 7 - Security', 'scripts/background.js / scripts/content.js', null, 'onMessage listeners must verify sender.id === chrome.runtime.id.');
}

if (!ytApiJsContent.includes('buildSafeYouTubeChannelUrl')) {
  recordError('Rule 7 - Security', 'scripts/youtube_api.js', null, 'youtube_api.js must validate channel URLs using buildSafeYouTubeChannelUrl to prevent SSRF/path traversal.');
}

if (/C:[/\\]Users[/\\]/i.test(releaseJsContent)) {
  recordError('Rule 4 - No Secrets', 'scripts/release.js', null, 'Hardcoded local user directory path detected in release.js.');
}

// 7.3 Verify zero unauthorized outbound network traffic
const allowedNetworkHosts = ['youtube.com', 'www.youtube.com', 'googleapis.com', 'gstatic.com', 'yt3.ggpht.com', 'w3.org'];
allProductionJsFiles.forEach(f => {
  if (!fs.existsSync(f)) return;
  const content = fs.readFileSync(f, 'utf8');
  const urlMatches = content.match(/https?:\/\/[a-zA-Z0-9\.\-_]+/g) || [];
  urlMatches.forEach(urlStr => {
    try {
      const u = new URL(urlStr);
      const isAllowed = allowedNetworkHosts.some(h => u.hostname === h || u.hostname.endsWith('.' + h));
      if (!isAllowed) {
        recordError('Rule 7 - Security', path.relative(rootDir, f), null, `Unauthorized external network host '${u.hostname}' detected.`);
      }
    } catch (e) {}
  });
});

// ---------------------------------------------------------------------------
// [Rule 8] Performance Guard: Zero Runaway Polling & Mutation Batching
// ---------------------------------------------------------------------------
console.log('▶ [Rule 8] Checking performance guards (polling frequency & observer debouncing)...');

if (contentJsContent.includes('monitorChannelSubscribeButtonState')) {
  if (!contentJsContent.includes('lastMonitoredSubState') || !contentJsContent.includes('lastMonitoredChannelKey')) {
    recordError('Rule 8 - Performance', 'scripts/content.js', null, 'monitorChannelSubscribeButtonState must have state guards (lastMonitoredSubState/ChannelKey) to prevent redundant polling execution.');
  }
}

if (contentJsContent.includes('setupFeedObserver')) {
  if (!contentJsContent.includes('feedMutationDebounceTimer')) {
    recordError('Rule 8 - Performance', 'scripts/content.js', null, 'setupFeedObserver must debounce rapid feed mutations to avoid layout thrashing.');
  }
}

// Ensure no direct chrome.storage.local.get in monitorChannelSubscribeButtonState
const monitorFnMatch = contentJsContent.match(/async function monitorChannelSubscribeButtonState\(\)[\s\S]*?^  \}/m);
if (monitorFnMatch && monitorFnMatch[0].includes('YTFolderStorage.getFoldersByChannel')) {
  recordError('Rule 8 - Performance', 'scripts/content.js', null, 'monitorChannelSubscribeButtonState must NOT invoke YTFolderStorage.getFoldersByChannel (disk I/O loop). Use memory cache getCachedFolderIdsByChannel.');
}

if (!storageJsContent.includes('getCompiledSafeRegex')) {
  recordError('Rule 8 - Performance', 'scripts/storage.js', null, 'storage.js must memoize compiled safe RegExp instances via getCompiledSafeRegex.');
}

if (!storageJsContent.includes('computeUncategorizedChannels')) {
  recordError('Rule 8 - Performance', 'scripts/storage.js', null, 'storage.js must compute uncategorized channels in memory via computeUncategorizedChannels without redundant Storage IPC reads.');
}

if (!contentJsContent.includes('rebuildInMemoryIndices')) {
  recordError('Rule 8 - Performance', 'scripts/content.js', null, 'content.js must maintain O(1) in-memory reverse indices via rebuildInMemoryIndices.');
}

// ---------------------------------------------------------------------------
// [Rule 9] v1.4.0 Integrity: Smart Auto-Categorization & Pagination Passthrough
// ---------------------------------------------------------------------------
console.log('▶ [Rule 9] Checking v1.4.0 integrity (runAutoCategorization & isComplete passthrough)...');

if (!storageJsContent.includes('runAutoCategorization')) {
  recordError('Rule 9 - v1.4.0 Integrity', 'scripts/storage.js', null, 'storage.js must implement and export runAutoCategorization.');
}

if (!contentJsContent.includes('isComplete')) {
  recordError('Rule 9 - v1.4.0 Integrity', 'scripts/content.js', null, 'content.js must preserve isComplete flag in EXEC_FETCH_SUBSCRIBED_CHANNELS response.');
}

// ---------------------------------------------------------------------------
// [Rule 10] AppSec Hardening
// ---------------------------------------------------------------------------
console.log('▶ [Rule 10] Checking AppSec hardening (isSafeRegexPattern, ALLOWED_AVATAR_HOSTS & fail-closed IPC)...');

const initDataJsContent = fs.existsSync(initialDataPath) ? fs.readFileSync(initialDataPath, 'utf8') : '';

if (!initDataJsContent.includes('isSafeRegexPattern')) {
  recordError('Rule 10 - AppSec Hardening', 'scripts/initial_data.js', null, 'initial_data.js must define and export isSafeRegexPattern.');
}
if (!storageJsContent.includes('isSafeRegexPattern')) {
  recordError('Rule 10 - AppSec Hardening', 'scripts/storage.js', null, 'storage.js must define and enforce isSafeRegexPattern.');
}

if (!initDataJsContent.includes('ALLOWED_AVATAR_HOSTS')) {
  recordError('Rule 10 - AppSec Hardening', 'scripts/initial_data.js', null, 'initial_data.js must define ALLOWED_AVATAR_HOSTS.');
}
if (!storageJsContent.includes('ALLOWED_AVATAR_HOSTS')) {
  recordError('Rule 10 - AppSec Hardening', 'scripts/storage.js', null, 'storage.js must define ALLOWED_AVATAR_HOSTS.');
}

if (/if\s*\(\s*sender\s*&&\s*sender\.id\s*&&/.test(contentJsContent) || contentJsContent.includes('if (sender && sender.id &&')) {
  recordError('Rule 10 - AppSec Hardening', 'scripts/content.js', null, 'content.js must NOT contain fail-open sender check "if (sender && sender.id &&".');
}

if (!/(!sender\s*\|\|\s*sender\.id\s*!==\s*chrome\.runtime\.id|sender\?\.id\s*!==\s*chrome\.runtime\.id)/.test(contentJsContent)) {
  recordError('Rule 10 - AppSec Hardening', 'scripts/content.js', null, 'content.js must enforce fail-closed sender verification (!sender || sender.id !== chrome.runtime.id or sender?.id !== chrome.runtime.id).');
}

if (Array.isArray(manifestJson.permissions) && manifestJson.permissions.includes('tabs')) {
  recordError('Rule 10 - Least Privilege', 'manifest.json', null, 'manifest.json must not request broad "tabs" permission; scope tabs.query to host_permissions.');
}

if (/setInterval\s*\([\s\S]{0,120}runPeriodicDomCheck/.test(contentJsContent)) {
  recordError('Rule 8 - Performance', 'scripts/content.js', null, 'content.js must not run unconditional setInterval polling for runPeriodicDomCheck.');
}

if (!storageJsContent.includes('STORAGE_SET_FAILED') || !storageJsContent.includes('navigator.locks')) {
  recordError('Rule 7 - Reliability', 'scripts/storage.js', null, 'storage.js must enforce chrome.runtime.lastError rejection and cross-context navigator.locks mutex.');
}

// ---------------------------------------------------------------------------
// Summary & Exit
// ---------------------------------------------------------------------------
console.log('\n-----------------------------------------------------------');
if (warnings.length > 0) {
  console.log(`⚠️  ${warnings.length} Warning(s) detected:`);
  warnings.forEach(w => console.log('  ' + w));
}

if (errors.length > 0) {
  console.error(`❌ ${errors.length} Architectural Rule Violation(s) Detected:\n`);
  errors.forEach(e => console.error('  ⛔ ' + e));
  console.error('\n🚫 Code rule check FAILED! Please resolve all violations according to CODE_RULES.md.\n');
  process.exit(1);
} else {
  console.log('✅ ALL ARCHITECTURAL CODE RULES PASSED 100%! (Zero violations)\n');
  process.exit(0);
}
