/**
 * NotebookLM-style automatic title resolution and cleaning utilities.
 * Ensures that any uploaded YouTube video, web link, scanned note, or document is given a clean,
 * human-readable academic title (e.g. "Photosynthesis & Light Reactions", "Newton's Laws of Motion")
 * and never displays raw URLs, generic placeholder titles, or redundant filler phrases like
 * "Notes on...", "Scanned Notes (date)", "Study Material for...", etc.
 */

export function isRawUrlOrPlaceholderTitle(name?: string | null): boolean {
  if (!name || typeof name !== 'string') return true;
  const trimmed = name.trim();
  if (!trimmed) return true;
  const lower = trimmed.toLowerCase();

  if (
    lower.startsWith('http://') ||
    lower.startsWith('https://') ||
    lower.startsWith('www.') ||
    lower.includes('://www.') ||
    lower.includes('youtube.com/watch') ||
    lower.includes('youtu.be/') ||
    lower.includes('youtube.com/shorts') ||
    lower === 'web link' ||
    lower === 'youtube video' ||
    lower === 'study resource' ||
    lower === 'external study resource' ||
    lower === 'uploaded document' ||
    lower === 'untitled resource' ||
    lower === 'untitled document' ||
    lower === 'web resource' ||
    lower === 'analyzed study resource' ||
    lower === 'educational video resource' ||
    lower === 'youtube educational lecture' ||
    lower === 'educational video lecture' ||
    lower === 'video lecture' ||
    lower === 'resource' ||
    lower === 'scanned notes' ||
    lower === 'scanned study notes' ||
    lower === 'scanned note' ||
    lower === 'scanned document' ||
    lower === 'study notes' ||
    lower === 'lecture notes' ||
    lower === 'study material' ||
    lower === 'document' ||
    lower === 'attachment' ||
    lower === 'new file' ||
    /^youtube video\s*\([a-z0-9_-]+\)$/i.test(trimmed) ||
    /^(video|link|url|source)\s*:\s*https?:\/\//i.test(trimmed) ||
    /^scanned\s+(?:study\s+)?notes?\s*(?:\([^)]*\))?$/i.test(trimmed) ||
    /^(?:study|lecture|class|chapter)?\s*notes?\s*(?:\([^)]*\))?$/i.test(trimmed)
  ) {
    return true;
  }

  // Also detect if the entire string is just a domain or URL path without spaces
  if (/^[a-z0-9.-]+\.[a-z]{2,}(\/\S*)?$/i.test(trimmed) && !/\s/.test(trimmed)) {
    return true;
  }

  return false;
}

/**
 * Checks whether a document filename looks like a raw camera/scanner/system filename
 * (e.g. "IMG_20260312.jpg", "scan_001.pdf", "PXL_20261129.jpg") that should be
 * replaced by the AI-analyzed academic title of the material.
 */
export function isRawSystemFilename(name?: string | null): boolean {
  if (!name || typeof name !== 'string') return true;
  const trimmed = name.trim();
  if (isRawUrlOrPlaceholderTitle(trimmed)) return true;

  const withoutExt = trimmed.replace(/\.[a-z0-9]{2,5}$/i, '').trim();
  if (!withoutExt || withoutExt.length < 3) return true;

  // Camera / screenshot / WhatsApp / scanner patterns
  if (
    /^(img|dsc|scan|doc|file|image|video|audio|recording|screenshot|screen\s*shot|whatsapp(?:\s*image)?|pxl|vid|aud|photo|pic|cam)[-_~\s]*\d+/i.test(withoutExt) ||
    /^[0-9a-f]{8,}(-[0-9a-f]{4,})*$/i.test(withoutExt) ||
    /^\d{4}[-_]?\d{2}[-_]?\d{2}/.test(withoutExt) ||
    /^\d{6,}$/.test(withoutExt)
  ) {
    return true;
  }

  return false;
}

/**
 * Extracts a clean, human-readable fallback title from a URL path/query when
 * live scraping or oEmbed hasn't completed yet—never returns "https://..."
 */
export function extractFallbackTitleFromUrl(urlString?: string | null, type?: string): string {
  if (!urlString || typeof urlString !== 'string') {
    return type === 'video' ? 'Educational Video Lecture' : 'Study Material';
  }

  try {
    const parsed = new URL(urlString.trim());
    const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();

    // Wikipedia URLs: /wiki/The_Happy_Prince -> "The Happy Prince"
    if (host.includes('wikipedia.org') && parsed.pathname.includes('/wiki/')) {
      const slug = decodeURIComponent(parsed.pathname.split('/wiki/')[1] || '').split('#')[0];
      if (slug) {
        return slug.replace(/_/g, ' ').trim();
      }
    }

    // X / Twitter URLs: x.com/<user>/status/<id>
    if (host === 'x.com' || host.endsWith('.x.com') || host === 'twitter.com' || host.endsWith('.twitter.com')) {
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (parts.length >= 1 && !['home', 'explore', 'search', 'i', 'intent'].includes(parts[0].toLowerCase())) {
        return `X Post by @${parts[0]}`;
      }
      return 'X (Twitter) Post Analysis';
    }

    // Facebook URLs
    if (host.includes('facebook.com') || host.includes('fb.com') || host.includes('fb.watch')) {
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (parts.length >= 1 && !['watch', 'share', 'sharer', 'permalink.php', 'story.php', 'photo', 'reel'].includes(parts[0].toLowerCase())) {
        return `Facebook – ${toTitleCase(parts[0].replace(/[-_.]+/g, ' '))}`;
      }
      return 'Facebook Resource Analysis';
    }

    // Check readable path segments (skipping generic segments like 'watch', 'embed', 'shorts', 'v', 'articles')
    const segments = parsed.pathname
      .split('/')
      .map(s => decodeURIComponent(s).trim())
      .filter(
        s =>
          s.length > 2 &&
          !/^(watch|embed|shorts|live|v|p|status|statuses|posts|reel|reels|index|home|view|file|download|api|rest_v1|page|pdf)$/i.test(s) &&
          !/^[a-zA-Z0-9_-]{11}$/.test(s) &&
          !/^\d+$/.test(s)
      );

    if (segments.length > 0) {
      const lastSeg = segments[segments.length - 1]
        .replace(/\.[a-z0-9]{2,5}$/i, '') // remove extension like .pdf, .html
        .replace(/[-_+]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

      if (lastSeg.length > 3 && !/^\d+$/.test(lastSeg)) {
        return toTitleCase(lastSeg);
      }
    }

    if (host.includes('youtube.com') || host.includes('youtu.be')) {
      return 'YouTube Educational Lecture';
    }

    const domainName = host.split('.')[0] || 'Web';
    return `${toTitleCase(domainName)} Study Resource`;
  } catch {
    return type === 'video' ? 'Educational Video Lecture' : 'Study Material';
  }
}

function toTitleCase(str: string): string {
  const minorWords = new Set(['a', 'an', 'the', 'and', 'but', 'or', 'for', 'nor', 'on', 'at', 'to', 'from', 'by', 'in', 'of', 'with']);
  return str
    .split(/\s+/)
    .map((word, index) => {
      if (!word) return word;
      // Preserve words that already have intentional uppercase (e.g., "CBSE", "DNA", "ATP", "II", "RNA", "SI", "USA")
      if (word.length > 1 && word === word.toUpperCase() && /[A-Z]/.test(word)) {
        return word;
      }
      if (word.includes('-')) {
        return word
          .split('-')
          .map((subWord, subIdx) => {
            if (!subWord) return subWord;
            if (subWord.length > 1 && subWord === subWord.toUpperCase() && /[A-Z]/.test(subWord)) {
              return subWord;
            }
            const subLower = subWord.toLowerCase();
            if ((index > 0 || subIdx > 0) && minorWords.has(subLower)) {
              return subLower;
            }
            return subLower.charAt(0).toUpperCase() + subLower.slice(1);
          })
          .join('-');
      }
      const lower = word.toLowerCase();
      if (index > 0 && minorWords.has(lower)) {
        return lower;
      }
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

/**
 * Cleans any raw title (from YouTube, webpage <title>, Gemini OCR, or filename)
 * into a crisp, NotebookLM-style title without unnecessary filler words or noise.
 * Examples:
 *   "Scanned Notes (Nov 29, 07:36 AM)" -> derived from content
 *   "Lecture Notes on Organic Reaction Mechanisms" -> "Organic Reaction Mechanisms"
 *   "Study Material - Laws of Motion" -> "Laws of Motion"
 *   "Comprehensive Study Guide on Photosynthesis" -> "Photosynthesis"
 *   "The_Happy_Prince_Class_9.pdf" -> "The Happy Prince – Class 9"
 */
export function cleanNotebookLMTitle(
  rawTitle?: string | null,
  sourceUrl?: string | null,
  type?: string
): string {
  if (!rawTitle || typeof rawTitle !== 'string') {
    return extractFallbackTitleFromUrl(sourceUrl, type);
  }

  let title = rawTitle.trim();

  // 1. Strip any embedded URLs (http://..., https://..., www....)
  title = title
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\bwww\.\S+/gi, '')
    .replace(/^(video|link|url|source|youtube)\s*:\s*/i, '')
    .trim();

  // 2. Strip common platform suffixes
  title = title
    .replace(/\s*[-|–—•·/]\s*YouTube$/i, '')
    .replace(/\s*[-|–—•·/]\s*Wikipedia(\s*,\s*the free encyclopedia)?$/i, '')
    .replace(/\s*[-|–—•·/]\s*Khan Academy$/i, '')
    .replace(/\s*[-|–—•·/]\s*Vimeo$/i, '')
    .replace(/\s*[-|–—•·/]\s*Loom$/i, '')
    .replace(/\s*[-|–—•·/]\s*X$/i, '')
    .replace(/\s*[-|–—•·/]\s*Twitter$/i, '')
    .replace(/\s*[-|–—•·/]\s*Facebook$/i, '')
    .trim();

  // 3. Remove hashtags (#shorts, #cbse, #viral, etc.)
  title = title.replace(/#[a-zA-Z0-9_]+/g, '').trim();

  // 4. Clean file extensions if it looks like a filename (e.g., "The_Happy_Prince_Class_9.pdf")
  if (/\.(pdf|docx?|pptx?|xlsx?|mp4|mp3|wav|m4a|webm|mov|txt|md|jpe?g|png|webp|gif|bmp|svg|heic)$/i.test(title)) {
    title = title.replace(/\.(pdf|docx?|pptx?|xlsx?|mp4|mp3|wav|m4a|webm|mov|txt|md|jpe?g|png|webp|gif|bmp|svg|heic)$/i, '');
    if (!/\s/.test(title) && /[_-]/.test(title)) {
      title = toTitleCase(title.replace(/[_-]+/g, ' '));
    }
  }

  // 5. Aggressively strip unnecessary filler prefixes (e.g. "Scanned Notes on...", "Lecture Notes on...", "Comprehensive Guide to...")
  const fillerPrefixRegex = /^(?:scanned\s+(?:study\s+)?notes?|lecture\s+notes?|study\s+notes?|class\s+notes?|chapter\s+notes?|study\s+material|lecture|notes?|summary\s+of|brief\s+summary\s+of|chapter\s+summary\s+of|overview\s+of|an\s+overview\s+of|introduction\s+to|intro\s+to|comprehensive\s+(?:study\s+)?guide\s+(?:to|for|on)|(?:a\s+)?guide\s+(?:to|for|on)|detailed\s+notes\s+on|detailed\s+analysis\s+of|analysis\s+of|document\s+title|title|topic|subject)\s*[:—–-]?\s*(?:on|for|about|of|:|-|–|—)?\s*/i;

  let cleanedPrefix = title.replace(fillerPrefixRegex, '').trim();
  if (cleanedPrefix.length >= 3 && !isRawUrlOrPlaceholderTitle(cleanedPrefix)) {
    title = cleanedPrefix;
  }

  // 6. Strip trailing dates and timestamps like "(Nov 29, 07:36 AM)" or "(2026-11-29)" or "(Copy)"
  title = title
    .replace(/\s*\((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|\d{1,2}[/-]\d{1,2}|\d{4})[^\)]*\)$/i, '')
    .replace(/\s*\(\d{1,2}:\d{2}(?:\s*[ap]m)?\)$/i, '')
    .replace(/\s*\(\d+\)$/, '')
    .replace(/\s*[-_]\s*copy$/i, '')
    .trim();

  // 7. Clean pipe-separated or noisy YouTube titles into NotebookLM style
  // e.g. "Class 9 English | The Happy Prince | Full Chapter Summary | Magnet Brains"
  if (title.includes('|')) {
    const parts = title
      .split('|')
      .map(p => p.trim())
      .filter(p => {
        if (!p) return false;
        const lp = p.toLowerCase();
        // Drop noisy promotional segments
        if (
          /^(subscribe|like|share|follow|official|channel|watch now|must watch|100% marks|live|session \d+|part \d+)$/i.test(lp)
        ) {
          return false;
        }
        return true;
      });

    if (parts.length >= 2) {
      // Check if first part is "Class 9th..." and second part is the actual topic name (e.g. "The Happy Prince")
      const firstIsClass = /^(class|grade|std|unit|chapter|ch)\s*\d+/i.test(parts[0]);
      if (firstIsClass && parts[1]) {
        const cleanedSecond = parts[1]
          .replace(/\b(full chapter|explanation|in hindi|in english|one shot|animation)\b/gi, '')
          .replace(/\s+/g, ' ')
          .trim();
        if (cleanedSecond.length >= 3) {
          title = `${cleanedSecond} – ${parts[0]}`;
        } else {
          title = `${parts[1]} – ${parts[0]}`;
        }
      } else {
        title = parts.slice(0, 2).join(' – ');
      }
    } else if (parts.length === 1) {
      title = parts[0];
    }
  }

  // Collapse extra whitespace and dangling punctuation
  title = title
    .replace(/\s+/g, ' ')
    .replace(/^[-|–—•·:\s]+|[-|–—•·:\s]+$/g, '')
    .trim();

  if (isRawUrlOrPlaceholderTitle(title)) {
    return extractFallbackTitleFromUrl(sourceUrl, type);
  }

  if (title.length > 85) {
    title = title.slice(0, 82).trim() + '...';
  }

  return toTitleCase(title);
}

/**
 * Analyzes document or scanned note content (extracted OCR text, markdown headings, or AI summary)
 * to derive a clean, meaningful, concise academic topic title (2-6 words).
 * Used when the filename is poor or generic (e.g., "IMG_1234.jpg", "Scanned Notes (date)", "document.pdf").
 */
export function deriveAcademicTitleFromContent(
  content?: string | null,
  fallbackName?: string,
  type?: string
): string {
  if (!content || typeof content !== 'string') {
    return cleanNotebookLMTitle(fallbackName, undefined, type);
  }

  const trimmed = content.trim();
  if (trimmed.length < 10) {
    return cleanNotebookLMTitle(fallbackName, undefined, type);
  }

  const lines = trimmed.split(/\r?\n/).map(l => l.trim()).filter(Boolean);

  // 1. Look for explicit Markdown headings: "# Topic Name" or "## Topic Name"
  for (const line of lines.slice(0, 15)) {
    if (/^#+\s+/.test(line)) {
      const candidate = line.replace(/^#+\s*/, '').replace(/[*_`]/g, '').trim();
      const cleaned = cleanNotebookLMTitle(candidate, undefined, type);
      if (cleaned && cleaned.length >= 3 && cleaned.length <= 80 && !isRawUrlOrPlaceholderTitle(cleaned)) {
        return cleaned;
      }
    }
  }

  // 2. Look for explicit title or topic markers: "**Topic:** ...", "Title: ...", "**Title:** ..."
  for (const line of lines.slice(0, 15)) {
    const markerMatch = line.match(/^(?:\*\*)?(?:topic|title|subject|concept|chapter)(?:\*\*)?\s*[:—–-]\s*(.+)$/i);
    if (markerMatch && markerMatch[1]) {
      const candidate = markerMatch[1].replace(/[*_`]/g, '').trim();
      const cleaned = cleanNotebookLMTitle(candidate, undefined, type);
      if (cleaned && cleaned.length >= 3 && cleaned.length <= 80 && !isRawUrlOrPlaceholderTitle(cleaned)) {
        return cleaned;
      }
    }
  }

  // 3. Look for the first meaningful non-meta heading-like line
  for (const line of lines.slice(0, 10)) {
    const cleanLine = line.replace(/^[-*•\d.)#\s]+/, '').replace(/[*_`]/g, '').trim();
    if (
      cleanLine.length >= 4 &&
      cleanLine.length <= 70 &&
      /[a-zA-Z]{3,}/.test(cleanLine) &&
      !/^(summary|table of contents|introduction|overview|page \d+|date|notes?|scanned note)/i.test(cleanLine)
    ) {
      const cleaned = cleanNotebookLMTitle(cleanLine, undefined, type);
      if (cleaned && !isRawUrlOrPlaceholderTitle(cleaned)) {
        return cleaned;
      }
    }
  }

  // 4. Try extracting from first sentence of summary
  const firstSentence = trimmed
    .replace(/^#+\s+/gm, '')
    .split(/(?<=[.!?])\s+|\n+/)[0]
    ?.replace(/^[-*•\d.)\s]+/, '')
    ?.replace(/[*_`]/g, '')
    ?.trim();

  if (firstSentence && firstSentence.length >= 6) {
    // If the sentence mentions "covers X", "about X", "explaining X"
    const topicMatch = firstSentence.match(/(?:covers|explains|discusses|about|focuses on|introducing)\s+([^,.;]{4,60})/i);
    if (topicMatch && topicMatch[1]) {
      const cleaned = cleanNotebookLMTitle(topicMatch[1].trim(), undefined, type);
      if (cleaned && !isRawUrlOrPlaceholderTitle(cleaned)) {
        return cleaned;
      }
    }
    const shortCandidate = firstSentence.slice(0, 50).trim();
    const cleaned = cleanNotebookLMTitle(shortCandidate, undefined, type);
    if (cleaned && !isRawUrlOrPlaceholderTitle(cleaned)) {
      return cleaned;
    }
  }

  return cleanNotebookLMTitle(fallbackName, undefined, type);
}

/**
 * Resolves a fast preliminary title on the client for a YouTube or web URL using public oEmbed/noembed
 * so that even during upload or offline fallback, the user sees the real title instead of https://...
 */
export async function resolveQuickLinkTitleClient(url: string, type?: string): Promise<string> {
  const trimmed = (url || '').trim();
  if (!trimmed.startsWith('http')) {
    return cleanNotebookLMTitle(trimmed, undefined, type);
  }

  const lower = trimmed.toLowerCase();
  const isYt = lower.includes('youtube.com') || lower.includes('youtu.be');

  if (isYt) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const oembedRes = await fetch(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(trimmed)}&format=json`,
        { signal: controller.signal }
      );
      clearTimeout(timer);
      if (oembedRes.ok) {
        const data = await oembedRes.json();
        if (data?.title) {
          return cleanNotebookLMTitle(String(data.title), trimmed, 'video');
        }
      }
    } catch {
      // Try noembed next
    }
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const noembedRes = await fetch(
      `https://noembed.com/embed?url=${encodeURIComponent(trimmed)}`,
      { signal: controller.signal }
    );
    clearTimeout(timer);
    if (noembedRes.ok) {
      const data = await noembedRes.json();
      if (data?.title) {
        return cleanNotebookLMTitle(String(data.title), trimmed, type);
      }
    }
  } catch {
    // Ignore
  }

  return extractFallbackTitleFromUrl(trimmed, type);
}

/**
 * Guaranteed UI display helper for any WorkspaceFile.
 * Never returns raw URLs or poor generic placeholder filenames like "IMG_20261129.jpg" or "Scanned Notes (date)".
 */
export function getNotebookLMDisplayTitle(file: {
  name?: string | null;
  url?: string | null;
  type?: string;
  summary?: string | null;
  transcription?: string | null;
  contentText?: string | null;
}): string {
  if (!file) return 'Study Material';

  // If file.name is a clean, non-system, non-placeholder title, clean and return it
  if (file.name && !isRawUrlOrPlaceholderTitle(file.name) && !isRawSystemFilename(file.name)) {
    return cleanNotebookLMTitle(file.name, file.url, file.type);
  }

  // If file.name looks generic (e.g. "IMG_1234.jpg", "Scanned Notes (Nov 29)"), derive title from content
  const content = file.summary || file.transcription || file.contentText;
  if (content && typeof content === 'string' && content.length > 15) {
    const derived = deriveAcademicTitleFromContent(content, file.name || undefined, file.type);
    if (derived && !isRawUrlOrPlaceholderTitle(derived)) {
      return derived;
    }
  }

  // Otherwise try to extract a quoted title from summary if available
  if (file.summary && typeof file.summary === 'string') {
    const quotedMatch = file.summary.match(/"([^"]{4,80})"/);
    if (quotedMatch && quotedMatch[1] && !isRawUrlOrPlaceholderTitle(quotedMatch[1])) {
      return cleanNotebookLMTitle(quotedMatch[1], file.url, file.type);
    }
  }

  return extractFallbackTitleFromUrl(file.url || file.name, file.type);
}
