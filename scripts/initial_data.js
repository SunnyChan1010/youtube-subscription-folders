/** Starter auto-categorization keywords mapped by default folder ID **/
const DEFAULT_FOLDER_KEYWORDS = {
  folder_tech: ["科技", "3C", "AI", "人工智慧", "人工智能", "程式", "編程", "軟體", "硬體", "開箱", "評測", "蘋果", "手機", "電腦", "Tech", "Coding", "Dev", "Programming", "Apple", "Hardware", "Software", "Linus", "MKBHD"],
  folder_gaming: ["遊戲", "電玩", "實況", "攻略", "手遊", "電競", "主機", "Game", "Gaming", "Gamer", "PlayStation", "Nintendo", "Xbox", "Steam", "Esports", "Twitch"],
  folder_entertainment: ["電影", "影評", "戲劇", "動漫", "動畫", "綜藝", "娛樂", "解說", "追劇", "劇評", "Movie", "Cinema", "Film", "Anime", "Netflix", "Comedy", "Vlog"],
  folder_knowledge: ["知識", "科普", "科學", "歷史", "財經", "投資", "理財", "學習", "效率", "閱讀", "說書", "心理", "哲學", "經濟", "Science", "Education", "History", "Finance", "TED", "Productivity"],
  folder_music: ["音樂", "歌曲", "翻唱", "樂團", "吉他", "鋼琴", "生活", "美食", "料理", "旅遊", "Music", "Official", "Records", "VEVO", "Cover", "Lo-Fi", "Cooking", "Travel"]
};

/** Default template folders without personal channel data **/
const YT_INITIAL_DATA = {
  "folders": [
    {
      "id": "folder_tech",
      "icon": "💻",
      "name": "科技 3C (Tech & AI)",
      "description": "科技最新資訊、AI 工具、軟硬體評測",
      "autoKeywords": [...DEFAULT_FOLDER_KEYWORDS.folder_tech],
      "channels": []
    },
    {
      "id": "folder_gaming",
      "icon": "🎮",
      "name": "電玩遊戲 (Gaming)",
      "description": "遊戲實況、新遊試玩、遊戲攻略與精華",
      "autoKeywords": [...DEFAULT_FOLDER_KEYWORDS.folder_gaming],
      "channels": []
    },
    {
      "id": "folder_entertainment",
      "icon": "🎬",
      "name": "影視娛樂 (Cinema & Movies)",
      "description": "電影影評、電視劇、流行影視解說",
      "autoKeywords": [...DEFAULT_FOLDER_KEYWORDS.folder_entertainment],
      "channels": []
    },
    {
      "id": "folder_knowledge",
      "icon": "🧠",
      "name": "知識成長 (Productivity & Science)",
      "description": "科普知識、思維學習、生產力與個人成長",
      "autoKeywords": [...DEFAULT_FOLDER_KEYWORDS.folder_knowledge],
      "channels": []
    },
    {
      "id": "folder_music",
      "icon": "🎵",
      "name": "音樂生活 (Music & Lifestyle)",
      "description": "音樂串流、生活放鬆、日常休閒",
      "autoKeywords": [...DEFAULT_FOLDER_KEYWORDS.folder_music],
      "channels": []
    }
  ],
  "channels": [],
  "uncategorizedChannels": []
};
/** Default Channel Avatar SVG (Clean dark theme YouTube user silhouette) **/
const YT_DEFAULT_AVATAR = "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PGNpcmNsZSBjeD0iMTIiIGN5PSIxMiIgcj0iMTIiIGZpbGw9IiMyODI4MjgiLz48Y2lyY2xlIGN4PSIxMiIgY3k9IjgiIHI9IjMuNiIgZmlsbD0iI2FhYWFhYSIvPjxwYXRoIGQ9Ik0xMiAxMy41Yy0zIDAtNi41IDEuNS02LjUgMy41djEuNWgxM3YtMS41YzAtMi0zLjUtMy41LTYuNS0zLjV6IiBmaWxsPSIjYWFhYWFhIi8+PC9zdmc+";

/** Non-channel YouTube system UI action buttons that should never be treated as channel subscriptions **/
const YT_INVALID_CHANNEL_TITLES = new Set([
  'create post', 'create', 'upload video', 'upload', 'go live',
  'your channel', 'your videos', 'settings', 'help', 'feedback', 'send feedback',
  'switch account', 'sign out', 'sign in', 'youtube studio', 'history', 'watch later',
  'liked videos', 'subscriptions', 'trending', 'library', 'explore', 'shorts',
  'your clips', 'your data in youtube', 'purchases and memberships', 'get youtube premium',
  'keyboard shortcuts', 'restricted mode', 'location', 'language',
  '建立貼文', '發布貼文', '发布帖子', '创建帖子', '建立', '创建',
  '上傳影片', '上传视频', '進行直播', '开始直播', '你的頻道', '你的频道',
  '你的影片', '你的视频', '你的剪輯片段', '你的剪辑', '你在 youtube 中的資料',
  '你在 youtube 中的数据', '購買內容與會員資格', '购买内容和会员资格',
  '設定', '设置', '說明', '帮助', '意見反映', '发送反馈', '說明與意見反映',
  '切換帳戶', '切换账号', '登出', '登入', '登錄', '觀看紀錄', '觀看記錄',
  '稍後觀看', '喜歡的影片', '頂過的視頻', '訂閱內容', '订阅内容',
  '發燒影片', '時下流行', '媒體庫', '探索', '鍵盤快速鍵', '键盘快捷键', '嚴格篩選模式', '受限模式',
  '投稿を作成', '動画をアップロード', 'ライブ配信を開始', 'チャンネル', '設定', 'ヘルプ',
  'フィードバックを送信', 'アカウントを切り替え', 'ログアウト', 'ログイン'
]);

function isSystemActionTitle(title) {
  if (!title) return false;
  const clean = String(title).trim().toLowerCase();
  if (YT_INVALID_CHANNEL_TITLES.has(clean)) return true;
  if (/^(create\s+post|upload\s+video|go\s+live|建立貼文|發布貼文|发布帖子|创建帖子)/i.test(clean)) {
    return true;
  }
  return false;
}

const ALLOWED_AVATAR_HOSTS = [
  'yt3.ggpht.com',
  'yt3.googleusercontent.com',
  'lh3.googleusercontent.com',
  'ytimg.com',
  'youtube.com',
  'gstatic.com'
];

function isSafeRegexPattern(pattern, flags = '') {
  if (!pattern || typeof pattern !== 'string' || pattern.length > 80) return false;
  if (flags && !/^[imu]{0,3}$/.test(flags)) return false;
  if (/\\[1-9]|\\[k]<|\(\?[=!<]/.test(pattern)) return false;

  const stack = [];
  let inCharClass = false;
  let totalQuantifiers = 0;
  let unboundedWildcards = 0;

  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === '\\') {
      i++;
      continue;
    }
    if (ch === '[' && !inCharClass) {
      inCharClass = true;
      continue;
    }
    if (ch === ']' && inCharClass) {
      inCharClass = false;
      continue;
    }
    if (inCharClass) continue;

    if (ch === '(') {
      if (stack.length >= 3) return false;
      stack.push({ hasQuantifier: false, hasAlternation: false });
    } else if (ch === '|') {
      if (stack.length > 0) stack[stack.length - 1].hasAlternation = true;
    } else if (ch === ')') {
      if (stack.length === 0) return false;
      const frame = stack.pop();
      const next = pattern[i + 1];
      const groupIsQuantified = next === '*' || next === '+' || next === '?' || next === '{';
      if (groupIsQuantified && (frame.hasQuantifier || frame.hasAlternation)) {
        return false;
      }
      if (stack.length > 0 && (frame.hasQuantifier || groupIsQuantified)) {
        stack[stack.length - 1].hasQuantifier = true;
      }
    } else if (ch === '*' || ch === '+' || ch === '{') {
      totalQuantifiers++;
      if (totalQuantifiers > 3) return false;
      if (i > 0 && pattern[i - 1] === '.' && (ch === '*' || ch === '+')) {
        unboundedWildcards++;
        if (unboundedWildcards > 2) return false;
      }
      if (stack.length > 0) stack[stack.length - 1].hasQuantifier = true;
    }
  }
  return !inCharClass && stack.length === 0;
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeUrl(url) {
  if (!url) return '#';
  const trimmed = String(url).trim();
  if (!trimmed || trimmed === '#') return '#';
  if (/^[/\\]{2}/.test(trimmed) || /^(?:javascript|data|vbscript|blob|file):/i.test(trimmed)) {
    return '#';
  }
  if (/^\/(?![/\\])[^\s\\<>'"`\x00-\x1F]*$/.test(trimmed)) {
    return escapeHtml(trimmed);
  }
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.username || parsed.password) return '#';
      const host = parsed.hostname.toLowerCase();
      if (host === 'youtube.com' || host.endsWith('.youtube.com')) {
        return escapeHtml(trimmed);
      }
    } catch (e) {}
    return '#';
  }
  return '#';
}

function sanitizeAvatarUrl(url) {
  if (!url || typeof url !== 'string') return '';
  let trimmed = url.trim();
  if (!trimmed || trimmed.length > 2048 || /[\s<>"'`\\]/.test(trimmed)) return '';
  if (trimmed === YT_DEFAULT_AVATAR) {
    return trimmed;
  }
  if (/^\/\/(?:yt3\.googleusercontent\.com|yt3\.ggpht\.com)\//i.test(trimmed)) {
    trimmed = 'https:' + trimmed;
  }
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.username || parsed.password) return '';
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        const host = parsed.hostname.toLowerCase();
        if (ALLOWED_AVATAR_HOSTS.some(h => host === h || host.endsWith('.' + h))) {
          parsed.protocol = 'https:';
          return parsed.toString();
        }
      }
    } catch (e) {}
  }
  return '';
}

function sanitizeFolderColor(color) {
  if (!color || typeof color !== 'string') return '#2196f3';
  const trimmed = color.trim();
  return /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(trimmed) ? trimmed : '#2196f3';
}

function sanitizeFolderIcon(icon) {
  if (!icon || typeof icon !== 'string') return '📁';
  const clean = icon.replace(/[<>"'&]/g, '').trim();
  if (!clean) return '📁';
  return Array.from(clean).slice(0, 10).join('');
}

const LEADING_EMOJI_RE = /^((?:[\u{1F1E6}-\u{1F1FF}]{2})|(?:(?:\p{Extended_Pictographic}|\p{Emoji_Presentation})(?:\uFE0F)?(?:\u200D(?:\p{Extended_Pictographic}|\p{Emoji_Presentation})(?:\uFE0F)?)*))\s*/u;

function normalizeFolderIconAndName(rawName, rawIcon) {
  let name = String(rawName || '').trim();
  let icon = sanitizeFolderIcon(rawIcon);
  const hasExplicitCustomIcon = Boolean(rawIcon && String(rawIcon).trim() && sanitizeFolderIcon(rawIcon) !== '📁');

  const match = name.match(LEADING_EMOJI_RE);
  if (match) {
    const leadEmoji = match[1];
    if (!hasExplicitCustomIcon || icon === leadEmoji) {
      icon = sanitizeFolderIcon(leadEmoji);
    }
    if (icon === leadEmoji) {
      while (true) {
        const m = name.match(LEADING_EMOJI_RE);
        if (m && m[1] === leadEmoji) {
          const stripped = name.slice(m[0].length).trim();
          if (stripped.length > 0) {
            name = stripped;
            continue;
          }
        }
        break;
      }
    }
  }

  if (icon && name.startsWith(icon)) {
    const stripped = name.slice(icon.length).trim();
    if (stripped.length > 0) {
      name = stripped;
    } else if (name === icon) {
      name = '未命名分組';
    }
  }

  return { icon, name };
}

function normalizeHandle(h) {
  if (!h) return '';
  return String(h).trim().toLowerCase().replace(/^@/, '');
}

const YTFolderUtils = {
  ALLOWED_AVATAR_HOSTS,
  DEFAULT_FOLDER_KEYWORDS,
  isSafeRegexPattern,
  escapeHtml,
  sanitizeUrl,
  sanitizeAvatarUrl,
  sanitizeFolderColor,
  sanitizeFolderIcon,
  normalizeFolderIconAndName,
  normalizeHandle,
  isSystemActionTitle
};

if (typeof globalThis !== 'undefined') {
  globalThis.YT_INITIAL_DATA = YT_INITIAL_DATA;
  globalThis.YT_DEFAULT_AVATAR = YT_DEFAULT_AVATAR;
  globalThis.YT_INVALID_CHANNEL_TITLES = YT_INVALID_CHANNEL_TITLES;
  globalThis.ALLOWED_AVATAR_HOSTS = ALLOWED_AVATAR_HOSTS;
  globalThis.DEFAULT_FOLDER_KEYWORDS = DEFAULT_FOLDER_KEYWORDS;
  globalThis.isSafeRegexPattern = isSafeRegexPattern;
  globalThis.isSystemActionTitle = isSystemActionTitle;
  globalThis.YTFolderUtils = YTFolderUtils;
}

if (typeof module !== 'undefined') {
  module.exports = YT_INITIAL_DATA;
  module.exports.YT_INITIAL_DATA = YT_INITIAL_DATA;
  module.exports.YT_DEFAULT_AVATAR = YT_DEFAULT_AVATAR;
  module.exports.YT_INVALID_CHANNEL_TITLES = YT_INVALID_CHANNEL_TITLES;
  module.exports.ALLOWED_AVATAR_HOSTS = ALLOWED_AVATAR_HOSTS;
  module.exports.DEFAULT_FOLDER_KEYWORDS = DEFAULT_FOLDER_KEYWORDS;
  module.exports.isSafeRegexPattern = isSafeRegexPattern;
  module.exports.isSystemActionTitle = isSystemActionTitle;
  module.exports.YTFolderUtils = YTFolderUtils;
}

