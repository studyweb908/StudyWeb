/**
 * StudyWeb Unified Source-Processing, Assessment & Active-Recall Engine
 *
 * Implements the two-branch educational architecture:
 *   Source Selection (Internet | Workspace)
 *     -> Source Retrieval & Authority Ranking
 *     -> Content Extraction & Sufficiency Understanding
 *     -> Separate Pipelines (Quiz Assessment vs. Active-Recall Flashcards)
 *     -> Answer Verification & Self-Correction Engine
 *     -> Context-Aware Source-Announcement Cleanup Filter
 *     -> Structured Output Validation
 *
 * Golden Rule:
 * "Understand the source. Teach the concept. Test the knowledge. Never narrate the source."
 */

import { Type } from '@google/genai';

export type GenerationSourceMode = 'internet' | 'uploaded';
export type DifficultyLevel = 'Easy' | 'Medium' | 'Hard';
export type QuizQuestionType = 'MCQ' | 'TF' | 'FillBlank' | 'MatchFollowing';

export interface QuizMatchPair {
  id: string;
  left: string;
  right: string;
}

export interface QuizQuestionPayload {
  id: string;
  question: string;
  options: string[];
  correctIndex: number;
  correctAnswer?: string;
  acceptedAnswers?: string[];
  pairs?: QuizMatchPair[];
  explanation: string;
  difficulty: DifficultyLevel;
  type: QuizQuestionType;
  questionType?: string;
  topic?: string;
}

export interface FlashcardPayload {
  id: string;
  front: string;
  back: string;
  topic: string;
  difficulty: DifficultyLevel;
  box: 1;
  bookmarked: false;
  cardFormat?: string;
}

export interface ExtractedConcept {
  term: string;
  detail: string;
  kind: 'definition' | 'formula' | 'mechanism' | 'comparison' | 'application' | 'numerical' | 'fact';
  topicLabel: string;
  sourceId?: string;
}

export interface InternalSourceProvenance {
  id: string;
  label: string;
  kind: 'file' | 'note' | 'rag' | 'web';
  domain?: string;
  url?: string;
  authorityScore?: number;
  readableWords: number;
}

export interface SourceUnderstanding {
  mode: GenerationSourceMode;
  resolvedTopic: string;
  readableWordCount: number;
  usableSourcesCount: number;
  hasBinaryMedia: boolean;
  extractedConcepts: ExtractedConcept[];
  formulas: string[];
  cleanKnowledgeDigest: string;
  internalProvenance: InternalSourceProvenance[];
  sufficiency: 'sufficient' | 'limited' | 'empty';
  maxSupportableItems: number;
  limitationReason?: string;
}

const AUTHORITATIVE_DOMAIN_PATTERNS: Array<{ pattern: RegExp; score: number }> = [
  { pattern: /\.(gov|edu)(\.[a-z]{2})?$/i, score: 55 },
  { pattern: /\.(ac\.[a-z]{2})$/i, score: 52 },
  { pattern: /(openstax\.org|libretexts\.org|ocw\.mit\.edu|mit\.edu|stanford\.edu|harvard\.edu|berkeley\.edu)/i, score: 58 },
  { pattern: /(khanacademy\.org|britannica\.com|nasa\.gov|nih\.gov|ncbi\.nlm\.nih\.gov|nist\.gov)/i, score: 54 },
  { pattern: /(hyperphysics\.phy-astr\.gsu\.edu|physicsclassroom\.com|nature\.com|science\.org|sciencedirect\.com)/i, score: 50 },
  { pattern: /(arxiv\.org|openalex\.org|phet\.colorado\.edu|brilliant\.org)/i, score: 44 },
  { pattern: /(en\.wikipedia\.org|wikipedia\.org|coursera\.org|edx\.org)/i, score: 35 },
  { pattern: /(youtube\.com|youtu\.be)/i, score: 22 }
];

const BANNED_FILLER_OPTION_PATTERN =
  /^(all\s+of\s+the\s+above|none\s+of\s+the\s+above|both\s+[a-d]\s+and\s+[a-d]|option\s*\d+|choice\s*[a-d1-4]|n\/a|not\s+applicable|alternative\s+.*\s+principle\s*\d*)$/i;

// Primary historical/legal documents that MAY legitimately appear inside subject questions
const PROTECTED_PRIMARY_DOCUMENTS =
  /\b(magna\s+carta|declaration\s+of\s+independence|u\.?s\.?\s+constitution|constitution\s+of|bill\s+of\s+rights|treaty\s+of|federalist\s+papers?|code\s+of\s+hammurabi|emancipation\s+proclamation|gettysburg\s+address|kyoto\s+protocol|paris\s+agreement|geneva\s+convention|universal\s+declaration\s+of\s+human\s+rights|articles\s+of\s+confederation|communist\s+manifesto|wealth\s+of\s+nations|principia|origin\s+of\s+species)\b/i;

const LEADING_SOURCE_ANNOUNCEMENT_PATTERNS: RegExp[] = [
  // "According to your uploaded notes, ..." / "According to your Study Master Guide, Chapter 2: ..., " / "According to the internet source, ..."
  /^(?:according\s+to|as\s+per|per)\s+(?:your|the|this|these|our|my|provided|uploaded|attached|above|below|selected|researched|following|internet)?\s*(?:[\w\s'&\-()]{0,45}?\b)?(?:uploaded\s+|attached\s+|selected\s+)?(?:notes?|study\s*(?:master\s*)?guides?|reference\s*(?:materials?|guides?)?|documents?|pdfs?|files?|materials?|resources?|articles?|web\s*pages?|websites?|textbooks?|sources?|handouts?|lectures?|videos?|transcripts?|passages?|context|chapter\s+\d+(?:\.\d+)?|section\s+\d+(?:\.\d+)?)\b(?:[^.?!,\n]{0,75})?\s*(?:,|:\s*(?=[A-Z"$\\])|—\s*|\s+that\s+)/i,
  // "Based on your Study Master Guide, ..." / "Based on the following study material, ..." / "Based on the researched material, ..."
  /^(?:based\s+on|using|drawing\s+from)\s+(?:your|the|this|these|our|my|provided|uploaded|attached|above|below|selected|following|researched)?\s*(?:[\w\s'&\-()]{0,45}?\b)?(?:study\s*(?:master\s*)?guides?|reference\s*(?:materials?|guides?)?|notes?|documents?|pdfs?|files?|materials?|resources?|articles?|websites?|textbooks?|sources?|handouts?|lectures?|videos?|text|content|passage|information|chapters?\s+\d+(?:\.\d+)?)\b(?:[^.?!,\n]{0,75})?\s*(?:,|:\s*(?=[A-Z"$\\])|—\s*)/i,
  // "From Chapter 3 of your PDF, ..." / "From your Physics Notes, ..." / "From the provided learning material, ..."
  /^from\s+(?:chapter|chap\.?|section|sec\.?|unit|module|part|page|pg\.?|lecture)\s+\d+(?:\.\d+)?(?:\s+(?:of|in)\s+(?:your|the|this)\s+[^,.?!:\n]{1,60})?\s*(?:,|:\s*|—\s*)/i,
  /^from\s+(?:your|the|this|my|these|provided|selected)\s+(?:uploaded\s+|attached\s+|selected\s+)?(?:[\w\s'&\-()]{0,35}?\b)?(?:notes?|study\s*(?:master\s*)?guides?|documents?|pdfs?|files?|materials?|resources?|articles?|websites?|textbooks?|reference\s*(?:materials?|guides?)?|handouts?|lectures?|videos?|sources?)\b(?:[^.?!,\n]{0,60})?\s*(?:,|:\s*(?=[A-Z"$\\])|—\s*)/i,
  // "As mentioned in your workspace resources, ..." / "As discussed in the previous chapter, ..." / "As stated in the article, ..."
  /^as\s+(?:mentioned|stated|described|discussed|explained|noted|outlined|shown|presented|taught|reported|written|covered|defined)\s+in\s+(?:your|the|this|above|previous|earlier|provided|selected|following)?\s*(?:[\w\s'&\-()]{0,40}?\b)?(?:notes?|study\s*(?:master\s*)?guides?|documents?|pdfs?|files?|materials?|resources?|articles?|websites?|textbooks?|chapters?(?:\s+\d+)?|sections?(?:\s+\d+)?|reference\s*(?:materials?|guides?)?|handouts?|lectures?|videos?|text|passage|context|sources?)\b(?:[^.?!,\n]{0,60})?\s*(?:,|:\s*|—\s*)/i,
  // "In your uploaded Physics document, ..." / "In the reference guide, ..." / "In Chapter 2, ..."
  /^in\s+(?:your|the|this|my|these|selected|provided|following)\s+(?:uploaded\s+|attached\s+)?(?:[\w\s'&\-()]{0,40}?\b)?(?:notes?|study\s*(?:master\s*)?guides?|reference\s*(?:materials?|guides?)?|documents?|pdfs?|files?|materials?|resources?|articles?|websites?|textbooks?|handouts?|lectures?|videos?|passage|text)\b(?:[^.?!,\n]{0,60})?\s*(?:,|:\s*(?=[A-Z"$\\])|—\s*)/i,
  /^in\s+(?:chapter|chap\.?|section|unit|module|part)\s+\d+(?:\.\d+)?(?:\s*:\s*[^,.?!\n]{1,50})?\s*(?:,|:\s*)/i,
  // "Your document explains that ..." / "The uploaded guide states that ..." / "The textbook mentions that ..."
  /^(?:your|the|this)\s+(?:uploaded\s+|attached\s+|provided\s+|selected\s+)?(?:[\w\s'&\-()]{0,30}?\b)?(?:document|file|notes?|study\s*(?:master\s*)?guide|pdf|resource|article|website|textbook|source|handout|lecture|passage|text)\s+(?:explains|states|mentions|notes|describes|shows|says|teaches|highlights|indicates|illustrates)\s+that\s+/i,
  // Weak leftover connector from fallback generator: "In the study of Newton Laws, ..."
  /^in\s+the\s+study\s+of\s+[^,.?!\n]{2,60},\s*/i
];

const TRAILING_SOURCE_ANNOUNCEMENT_PATTERNS: RegExp[] = [
  /,?\s*(?:according\s+to|based\s+on|as\s+(?:mentioned|stated|described|explained|discussed|noted)\s+in|from)\s+(?:your|the|this|these|our|provided|uploaded|attached|selected)?\s*(?:[\w\s'&\-()]{0,30}?\b)?(?:uploaded\s+)?(?:notes?|study\s*(?:master\s*)?guides?|reference\s*(?:materials?|guides?)?|documents?|pdfs?|files?|materials?|resources?|articles?|websites?|textbooks?|handouts?|lectures?|videos?|chapters?\s+\d+)\b(?=[.?!"\s]*$)/i,
  /\s+in\s+(?:your|the)\s+(?:uploaded\s+)?(?:notes?|study\s+guide|pdf|document|workspace\s+resources?|provided\s+(?:learning\s+)?material|reference\s+guide)\b(?=[.?!"\s]*$)/i
];

/**
 * Scores source authority strictly preferring academic, educational, government, and scientific references.
 */
export function scoreInternetSourceAuthority(src: { domain?: string; url?: string; sourcePlatform?: string; name?: string }): number {
  let domain = String(src?.domain || '').toLowerCase().trim();
  if (!domain && src?.url) {
    try {
      domain = new URL(src.url).hostname.replace(/^www\./, '').toLowerCase();
    } catch {
      domain = '';
    }
  }
  let score = 15;
  for (const rule of AUTHORITATIVE_DOMAIN_PATTERNS) {
    if (rule.pattern.test(domain) || rule.pattern.test(String(src?.url || ''))) {
      score = Math.max(score, rule.score);
    }
  }
  const platform = String(src?.sourcePlatform || '').toLowerCase();
  if (platform.includes('academic') || platform.includes('arxiv') || platform.includes('study guide')) score += 10;
  if (platform.includes('wikipedia')) score += 5;
  if (!domain || /example\.com|blogspot|tumblr|pinterest/i.test(domain)) score -= 25;
  return score;
}

/**
 * Strips raw file extensions & internal boilerplate while preserving clean subject text.
 */
export function stripVideoAndScraperJunk(raw: string): string {
  if (!raw) return '';
  return String(raw)
    .replace(/https?:\/\/[^\s]+/gi, '')
    .replace(/\b(duration:?\s*\d+[:.]\d+(?:[:.]\d+)?)\b/gi, '')
    .replace(/\[?\b\d{1,2}:\d{2}(?::\d{2})?\b\]?/g, ' ')
    .replace(/\b(uploaded by|subscribe(?:d)? (?:to|our|the)|channel|subscribers|views|watch (?:full )?(?:video|lecture)|video tutorial|playlist|patreon|like and subscribe|leave a comment|comment below)\b[^\n.!?]*[.!?]?/gi, '')
    .replace(/\b(lecturer:|instructor:|professor:|presented by:|speaker:|channel reveal:?)\b[^\n.!?]*[.!?]?/gi, '')
    .replace(/@[\w.-]+/g, '')
    .replace(/#[\w.-]+/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isDummyOrPlaceholderContent(str?: string | null): boolean {
  if (!str || typeof str !== 'string') return true;
  const s = str.trim();
  if (!s) return true;
  const lower = s.toLowerCase();
  return (
    lower.includes('**channel:**') ||
    lower.includes('**duration:**') ||
    lower.includes('**direct video link:**') ||
    lower.includes('direct watch & in-app embed available') ||
    lower.includes('uploaded and indexed into your workspace') ||
    lower.includes('ready for study questions') ||
    lower.includes('ready for ai tutor questions') ||
    lower.includes('uploaded to workspace') ||
    lower.includes('enjoy the videos and music you love') ||
    lower.includes('youtube is currently blocking us') ||
    lower.startsWith('uploaded study file:') ||
    lower.startsWith('study document:') ||
    lower.startsWith('study material:') ||
    lower.startsWith('scanned image loaded') ||
    lower.startsWith('scanned study note ready') ||
    lower.includes('configure a valid gemini_api_key') ||
    lower.includes('something went wrong. there is a server error') ||
    /^uploaded\s+(pdf|doc|file|image|video|audio)\b/i.test(lower) ||
    /^pdf document content extracted via url\.?$/i.test(lower)
  );
}

/**
 * Context-aware filter that removes unnecessary source announcements
 * ("According to your uploaded notes, ...", "From Chapter 3 of your PDF, ...", etc.)
 * while preserving genuine educational/historical document references.
 */
export function cleanSourceAnnouncements(
  rawText: string,
  internalSourceNames: string[] = []
): string {
  if (!rawText || typeof rawText !== 'string') return '';
  let text = rawText.trim();
  if (!text) return '';

  // Do not rewrite if the core phrase refers to a legitimate primary historical/legal/literary document
  const hasProtectedPrimaryDoc = PROTECTED_PRIMARY_DOCUMENTS.test(text);

  // Preserve leading quiz type labels if someone has "True or False: ..."
  let preservedPrefix = '';
  const tfPrefixMatch = text.match(/^(True\s+or\s+False:\s*)/i);
  if (tfPrefixMatch) {
    preservedPrefix = tfPrefixMatch[1];
    text = text.slice(preservedPrefix.length).trim();
  }

  // Strip unnecessary leading source announcements (iterate up to 3 times for stacked intros like
  // "According to your Study Master Guide, Chapter 2: Reflection and Refraction, what happens...")
  for (let pass = 0; pass < 3; pass++) {
    let changed = false;
    for (const pattern of LEADING_SOURCE_ANNOUNCEMENT_PATTERNS) {
      const m = text.match(pattern);
      if (m) {
        const matchedPhrase = m[0];
        if (hasProtectedPrimaryDoc && PROTECTED_PRIMARY_DOCUMENTS.test(matchedPhrase)) {
          continue;
        }
        const candidate = text.slice(matchedPhrase.length).trim();
        // Verify candidate still forms a meaningful educational clause (>= 3 words or contains math)
        if (candidate.split(/\s+/).length >= 3 || /[$\\=]/.test(candidate)) {
          text = candidate;
          changed = true;
          break;
        }
      }
    }
    if (!changed) break;
  }

  // Strip leaked internal filenames / document titles wrapped with prepositions
  for (const srcName of internalSourceNames) {
    const rawStem = String(srcName || '').replace(/\.[^/.]+$/, '').trim();
    const baseName = rawStem.replace(/[_]+/g, '[\\s_]*').trim();
    if (rawStem.length < 4) continue;
    try {
      const escaped = baseName.replace(/[.*+?^${}()|[\]\\]/g, (ch) =>
        ch === '[' || ch === '\\' || ch === '*' ? ch : `\\${ch}`
      );
      const wrapRegex = new RegExp(
        `^(?:according\\s+to|based\\s+on|from|in|per)\\s+(?:your|the|this)?\\s*["']?${escaped}["']?\\s*(?:,|:\\s*|—\\s*)`,
        'i'
      );
      const m = text.match(wrapRegex);
      if (m) {
        const rest = text.slice(m[0].length).trim();
        if (rest.split(/\s+/).length >= 3) {
          text = rest;
        }
      }
      // Also strip trailing/embedded raw file names like "within CrashCourse_Mitosis_Video_Lecture_1080p" or "(CrashCourse ...)"
      const spacedStem = rawStem.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
      if (spacedStem.length >= 8 && rawStem.includes('_')) {
        const escRaw = rawStem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const escSpaced = spacedStem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        text = text
          .replace(new RegExp(`\\s*(?:from|within|in|of|per|on)\\s+["']?(?:${escRaw}|${escSpaced})["']?(?=\\s*[?.!:,;]|$)`, 'gi'), '')
          .replace(new RegExp(`["']?(?:${escRaw}|${escSpaced})["']?`, 'gi'), '')
          .trim();
      }
    } catch {
      // Ignore regex errors from unusual filenames
    }
  }

  // Strip unnecessary trailing source narration ("... according to your uploaded notes.")
  if (!hasProtectedPrimaryDoc) {
    for (const pattern of TRAILING_SOURCE_ANNOUNCEMENT_PATTERNS) {
      text = text.replace(pattern, '');
    }
  }

  // Clean dangling leading punctuation left after clause removal and capitalize cleanly
  text = text.replace(/^[,;:\-—–\s]+/, '').trim();
  if (text && /^[a-z]/.test(text) && !/^(pH|mRNA|tRNA|rRNA|cDNA|ATP|DNA)\b/.test(text)) {
    text = text.charAt(0).toUpperCase() + text.slice(1);
  }

  return preservedPrefix ? `${preservedPrefix}${text}` : text;
}

/**
 * Checks whether any unnecessary source announcement still remains in user-facing text.
 */
export function hasUnnecessarySourceAnnouncement(text: string): boolean {
  if (!text || typeof text !== 'string') return false;
  const trimmed = text.trim();
  if (PROTECTED_PRIMARY_DOCUMENTS.test(trimmed)) return false;

  if (
    LEADING_SOURCE_ANNOUNCEMENT_PATTERNS.some((p) => p.test(trimmed)) ||
    TRAILING_SOURCE_ANNOUNCEMENT_PATTERNS.some((p) => p.test(trimmed))
  ) {
    return true;
  }

  return /\b(?:according\s+to\s+(?:your|the|this)\s+(?:uploaded\s+|provided\s+|selected\s+)?(?:notes?|study\s*(?:master\s*)?guides?|pdfs?|documents?|files?|materials?|internet\s+sources?|articles?|textbooks?|reference\s+guides?)|from\s+(?:chapter|section)\s+\d+\s+of\s+your|from\s+your\s+(?:uploaded\s+)?(?:notes?|documents?|pdfs?|study\s+guide|physics\s+notes?|chemistry\s+notes?)|(?:in|as\s+(?:mentioned|stated|discussed|explained)\s+in)\s+(?:your|the|this)\s+(?:provided\s+|uploaded\s+|selected\s+|workspace\s+)?(?:resources?|notes?|documents?|pdfs?|articles?|textbooks?|study\s+(?:master\s*)?guides?|reference\s+guides?|previous\s+chapter|learning\s+material)|your\s+(?:uploaded\s+)?document\s+explains\s+that|based\s+on\s+(?:your|the\s+following)\s+(?:study\s+(?:master\s*)?guide|study\s+material|researched\s+material|uploaded\s+notes?))\b/i.test(
    trimmed
  );
}

/**
 * Extracts structured educational concepts, definitions, formulas, and quantitative facts
 * from clean text blocks WITHOUT introducing source-announcement narration.
 */
export function extractStructuredConcepts(
  text: string,
  topicLabel: string,
  sourceId?: string
): { concepts: ExtractedConcept[]; formulas: string[] } {
  const cleaned = stripVideoAndScraperJunk(text)
    .replace(/[#*`]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || isDummyOrPlaceholderContent(cleaned)) {
    return { concepts: [], formulas: [] };
  }

  const concepts: ExtractedConcept[] = [];
  const formulas: string[] = [];
  const seen = new Set<string>();

  const cleanTopic = String(topicLabel || 'Study Concept')
    .replace(/\.[^/.]+$/, '')
    .replace(/[_|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const sentences = cleaned
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 20 && s.length <= 280 && !isDummyOrPlaceholderContent(s));

  for (const s of sentences) {
    if (/^(?:subscribe|like and share|watch the full|welcome to|click the link|copyright|all rights reserved|educational video on|video lecture on|this course covers)/i.test(s)) {
      continue;
    }

    // 1. Equations / Formulas (strictly stop before prose tails like ", where F is ...")
    const mathClause = s.split(/[,;]\s*(?:where|with|if|for|when|which|representing)\b/i)[0] || s;
    const eqMatch = mathClause.match(/([A-Za-z0-9\\_{}()^+\-*/.\s]{1,26}\s*=\s*[A-Za-z0-9\\_{}()^+\-*/.,π√·\[\]\s]{1,42})/);
    if (eqMatch) {
      let eq = eqMatch[1]
        .replace(/[,.;:]+$/, '')
        .trim();
      const longProseWords = (eq.match(/\b[a-z]{4,}\b/g) || []).filter(
        (w) => !/^(sin|cos|tan|log|sqrt|frac|text|mol|joule|volt|ohm|kelvin|max|min)$/i.test(w)
      );
      if (
        eq.length >= 4 &&
        eq.length <= 45 &&
        longProseWords.length <= 1 &&
        !/^(http|www|chapter|section|page)/i.test(eq)
      ) {
        if (!formulas.includes(eq)) formulas.push(eq);
        const key = `formula::${eq.toLowerCase()}`;
        if (!seen.has(key)) {
          seen.add(key);
          concepts.push({
            term: eq,
            detail: s.replace(/[.]+$/, '').trim(),
            kind: 'formula',
            topicLabel: cleanTopic,
            sourceId
          });
          continue;
        }
      }
    }

    // 2. Formal Definitions ("Term is defined as ...", "The electromagnetic spectrum is ...")
    const defMatch = s.match(
      /^([A-Z][A-Za-z0-9\s\-()']{2,52}?)\s+(?:is defined as|refers to|means|represents|is the process of|is a|is an|is|are|states that|occurs when)\s+(.+)$/
    );
    if (defMatch) {
      let term = defMatch[1].trim().replace(/^(?:The|An|A)\s+/i, '');
      if (term) term = term.charAt(0).toUpperCase() + term.slice(1);
      const detail = defMatch[2].replace(/[.]+$/, '').trim();
      const isBadLeading = /^(This|That|It|These|Those|Chapter|Section|Unit|File|Document|Note|Page|Here|There|Video|Lecture|Handout|Article)\b/i.test(term);
      const key = `def::${term.toLowerCase()}::${detail.toLowerCase().slice(0, 45)}`;
      if (!isBadLeading && term.length >= 3 && detail.length >= 12 && !seen.has(key)) {
        seen.add(key);
        concepts.push({
          term,
          detail,
          kind: 'definition',
          topicLabel: cleanTopic,
          sourceId
        });
        continue;
      }
    }

    // 3. Colon / Dash separated definitions ("Refraction: bending of light...")
    const colonMatch = s.match(/^([A-Z][A-Za-z0-9\s\-()']{2,42}?)\s*[:—–]\s*(.+)$/);
    if (colonMatch) {
      const term = colonMatch[1].trim();
      const detail = colonMatch[2].replace(/[.]+$/, '').trim();
      const isBadLeading = /^(Chapter|Section|Unit|File|Document|Note|Summary|Overview|Highlights|Introduction)\b/i.test(term);
      const key = `col::${term.toLowerCase()}::${detail.toLowerCase().slice(0, 45)}`;
      if (!isBadLeading && term.length >= 3 && detail.length >= 12 && !seen.has(key)) {
        seen.add(key);
        concepts.push({
          term,
          detail,
          kind: 'definition',
          topicLabel: cleanTopic,
          sourceId
        });
        continue;
      }
    }

    // 4. Causal mechanisms & comparisons
    const mechMatch = s.match(
      /\b([A-Z][A-Za-z0-9\s\-']{2,35}?)\s+(produces|converts|generates|causes|increases|decreases|regulates|determines|differs from|bends|reflects|absorbs|catalyzes)\s+(.+)$/i
    );
    if (mechMatch) {
      const subj = mechMatch[1].trim().replace(/^(?:The|An|A)\s+/i, '');
      const isBadLeading = /^(This|That|It|These|Those|When|While|Because|However|Chapter|Section|Document|Video|Lecture|Handout)\b/i.test(subj);
      const key = `mech::${s.toLowerCase().slice(0, 60)}`;
      if (!isBadLeading && subj.length >= 3 && subj.split(/\s+/).length <= 5 && !seen.has(key)) {
        seen.add(key);
        concepts.push({
          term: subj.charAt(0).toUpperCase() + subj.slice(1),
          detail: s.replace(/[.]+$/, '').trim(),
          kind: /differs|whereas|unlike/i.test(s) ? 'comparison' : 'mechanism',
          topicLabel: cleanTopic,
          sourceId
        });
        continue;
      }
    }

    // 5. General substantive factual sentence (trim trailing verbs/prepositions so prompts read cleanly)
    const words = s.split(/\s+/);
    if (words.length >= 6 && words.length <= 42) {
      let candidateWords = words.slice(0, 4);
      while (
        candidateWords.length > 1 &&
        /^(of|on|in|for|to|with|by|at|from|and|or|as|into|via|is|are|was|were|has|have|had|can|could|may|might|will|would|that|which|who)$/i.test(
          candidateWords[candidateWords.length - 1].replace(/[^A-Za-z]/g, '')
        )
      ) {
        candidateWords.pop();
      }
      if (candidateWords.length > 1 && /^(the|a|an)$/i.test(candidateWords[0])) {
        candidateWords.shift();
      }
      const candidateTerm = candidateWords.join(' ').replace(/[^A-Za-z0-9\s-]/g, '').trim();
      const key = `fact::${s.toLowerCase().slice(0, 60)}`;
      if (candidateTerm.length >= 4 && !seen.has(key)) {
        seen.add(key);
        concepts.push({
          term: candidateTerm.charAt(0).toUpperCase() + candidateTerm.slice(1),
          detail: s.replace(/[.]+$/, '').trim(),
          kind: 'fact',
          topicLabel: cleanTopic,
          sourceId
        });
      }
    }
  }

  return { concepts, formulas };
}

/**
 * Decodes base64 plain-text / markdown / csv files when OCR/transcription hasn't been populated yet.
 */
export function tryDecodePlainTextBase64(file: any): string {
  try {
    let rawB64 = String(file?.fileBase64 || '');
    let mime = String(file?.fileMimeType || '').toLowerCase();
    const name = String(file?.name || '').toLowerCase();

    if (!rawB64 && typeof file?.url === 'string' && file.url.startsWith('data:') && file.url.includes(';base64,')) {
      const m = file.url.match(/^data:([^;]+);base64,(.+)$/);
      if (m) {
        mime = mime || m[1].toLowerCase();
        rawB64 = m[2];
      }
    }
    if (!rawB64) return '';

    const isTextLike =
      mime.startsWith('text/') ||
      mime.includes('json') ||
      mime.includes('csv') ||
      /\.(txt|md|markdown|csv|json|py|js|ts|html?)$/i.test(name);

    if (!isTextLike) return '';
    const cleanedB64 = rawB64.includes(';base64,') ? rawB64.split(';base64,')[1] : rawB64;
    const decoded = Buffer.from(cleanedB64.trim(), 'base64').toString('utf-8').trim();
    return decoded.length >= 20 ? decoded : '';
  } catch {
    return '';
  }
}

/**
 * Shared Source Processing & Understanding Layer (PART 10).
 * Combines retrieved internet sources OR workspace files/notes/RAG context into a
 * deduplicated, authority-ranked, source-clean knowledge digest while keeping
 * source provenance strictly internal.
 */
export function buildSourceUnderstanding(params: {
  mode: GenerationSourceMode;
  topic?: string;
  files?: any[];
  notes?: any[];
  internetSources?: any[];
  ragContext?: string;
  requestedCount: number;
}): SourceUnderstanding {
  const { mode, topic = '', files = [], notes = [], internetSources = [], ragContext = '', requestedCount } = params;

  const provenance: InternalSourceProvenance[] = [];
  const allConcepts: ExtractedConcept[] = [];
  const allFormulas = new Set<string>();
  const knowledgeBlocks: string[] = [];
  let totalWords = 0;
  let hasBinaryMedia = false;

  const seenConceptKeys = new Set<string>();
  const pushConcepts = (items: ExtractedConcept[]) => {
    for (const c of items) {
      const key = `${c.term.toLowerCase().slice(0, 40)}::${c.detail.toLowerCase().slice(0, 60)}`;
      if (!seenConceptKeys.has(key)) {
        seenConceptKeys.add(key);
        allConcepts.push(c);
      }
    }
  };

  if (mode === 'internet') {
    const sortedWeb = [...(Array.isArray(internetSources) ? internetSources : [])].sort(
      (a, b) => scoreInternetSourceAuthority(b) - scoreInternetSourceAuthority(a)
    );

    sortedWeb.slice(0, 8).forEach((src, idx) => {
      const authorityScore = scoreInternetSourceAuthority(src);
      const rawBody = stripVideoAndScraperJunk(
        [src?.transcription || '', src?.summary || '', Array.isArray(src?.highlights) ? src.highlights.join('. ') : '']
          .filter(Boolean)
          .join('\n')
      );
      if (!rawBody || isDummyOrPlaceholderContent(rawBody)) return;

      const words = rawBody.split(/\s+/).filter(Boolean).length;
      if (words < 8) return;
      totalWords += words;

      const subjectArea = cleanSourceAnnouncements(String(src?.name || src?.title || topic || `Domain ${idx + 1}`))
        .replace(/—\s*Wikipedia.*$/i, '')
        .replace(/\(ArXiv PDF\)/i, '')
        .trim();

      provenance.push({
        id: String(src?.id || `web-${idx}`),
        label: String(src?.name || src?.title || topic),
        kind: 'web',
        domain: src?.domain,
        url: src?.url,
        authorityScore,
        readableWords: words
      });

      const { concepts, formulas } = extractStructuredConcepts(rawBody, subjectArea, src?.id);
      pushConcepts(concepts);
      formulas.forEach((f) => allFormulas.add(f));
      if (Array.isArray(src?.formulas)) {
        src.formulas.forEach((f: any) => f && allFormulas.add(String(f).trim()));
      }

      knowledgeBlocks.push(
        `[CONCEPT AREA: ${subjectArea}]\n${rawBody.slice(0, 7500)}`
      );
    });
  } else {
    // Workspace resources: files, notes, and RAG chunks
    (Array.isArray(files) ? files : []).slice(0, 10).forEach((f, idx) => {
      let bodyText = String(f?.transcription || f?.contentText || f?.content_text || '').trim();
      if (!bodyText || isDummyOrPlaceholderContent(bodyText)) {
        const decoded = tryDecodePlainTextBase64(f);
        if (decoded) bodyText = decoded;
      }

      const cleanSummary = f?.summary && !isDummyOrPlaceholderContent(f.summary) ? stripVideoAndScraperJunk(f.summary) : '';
      const cleanBody = bodyText && !isDummyOrPlaceholderContent(bodyText) ? stripVideoAndScraperJunk(bodyText) : '';
      const cleanHighlights = Array.isArray(f?.highlights)
        ? f.highlights.map((h: any) => stripVideoAndScraperJunk(String(h))).filter((h: string) => h && !isDummyOrPlaceholderContent(h))
        : [];
      const fileFormulas = Array.isArray(f?.formulas)
        ? f.formulas.map((eq: any) => String(eq || '').trim()).filter(Boolean)
        : [];

      const rawB64 = String(f?.fileBase64 || (typeof f?.url === 'string' && f.url.startsWith('data:') ? f.url : ''));
      const mime = String(f?.fileMimeType || '').toLowerCase();
      if (rawB64.length > 50 && (mime.startsWith('image/') || mime === 'application/pdf' || f?.type === 'pdf' || f?.type === 'image')) {
        hasBinaryMedia = true;
      }

      const combined = [cleanSummary, cleanHighlights.join('. '), fileFormulas.map((e: string) => `Formula: ${e}`).join('. '), cleanBody]
        .filter(Boolean)
        .join('\n');

      const words = combined.split(/\s+/).filter(Boolean).length;
      if (words < 8 && fileFormulas.length === 0) {
        return;
      }

      totalWords += words;
      const sanitizedFileTopic = String(f?.tags?.[0] || '')
        .trim() ||
        String(f?.name || `Subject Block ${idx + 1}`)
          .replace(/\.[^/.]+$/, '')
          .replace(/[_-]+/g, ' ')
          .replace(/\b(?:crash\s*course|1080p|720p|480p|4k|video\s*lecture|video|lecture|handout|study\s*(?:master\s*)?guide|notes?|chapter\s*\d+|unit\s*\d+|final|v\d+)\b/gi, '')
          .replace(/\s+/g, ' ')
          .trim() ||
        'Core Concepts';

      provenance.push({
        id: String(f?.id || `file-${idx}`),
        label: String(f?.name || `Material ${idx + 1}`),
        kind: 'file',
        readableWords: words
      });

      const { concepts, formulas } = extractStructuredConcepts(combined, sanitizedFileTopic, f?.id);
      const conceptLabel = f?.tags?.[0]
        ? sanitizedFileTopic
        : (concepts[0]?.term && concepts[0].term.length <= 36 ? concepts[0].term : sanitizedFileTopic);
      concepts.forEach((c) => {
        c.topicLabel = conceptLabel;
      });
      pushConcepts(concepts);
      fileFormulas.forEach((eq: string) => allFormulas.add(eq));
      formulas.forEach((eq: string) => allFormulas.add(eq));

      if (combined) {
        knowledgeBlocks.push(
          `[CONCEPT DOMAIN: ${conceptLabel}]\n${combined.slice(0, 8000)}`
        );
      }
    });

    (Array.isArray(notes) ? notes : []).slice(0, 8).forEach((n, idx) => {
      const cleanNote = stripVideoAndScraperJunk(String(n?.content || ''));
      const words = cleanNote.split(/\s+/).filter(Boolean).length;
      if (words < 8) return;

      totalWords += words;
      const label = String(n?.title || `Topic ${idx + 1}`).trim();
      provenance.push({
        id: String(n?.id || `note-${idx}`),
        label,
        kind: 'note',
        readableWords: words
      });

      const { concepts, formulas } = extractStructuredConcepts(cleanNote, label, n?.id);
      pushConcepts(concepts);
      formulas.forEach((eq) => allFormulas.add(eq));

      knowledgeBlocks.push(`[CONCEPT DOMAIN: ${label}]\n${cleanNote.slice(0, 5000)}`);
    });

    if (ragContext && !ragContext.includes('No documents or notes exist')) {
      const cleanRag = stripVideoAndScraperJunk(
        ragContext
          .replace(/===\s*STUDYWEB ADVANCED RAG[\s\S]*?\n\n/i, '')
          .replace(/\[KNOWLEDGE NODE \d+[^\]]*\]\n?/gi, '')
      );
      const ragWords = cleanRag.split(/\s+/).filter(Boolean).length;
      if (ragWords >= 12) {
        totalWords += ragWords;
        const ragTopic = topic || provenance[0]?.label || 'Core Concepts';
        const { concepts, formulas } = extractStructuredConcepts(cleanRag, ragTopic, 'rag');
        pushConcepts(concepts);
        formulas.forEach((eq) => allFormulas.add(eq));
        knowledgeBlocks.push(`[SYNTHESIZED CONCEPTS]\n${cleanRag.slice(0, 10000)}`);
      }
    }
  }

  // Deduplicate exact identical sentences across blocks without leaking provenance names
  const cleanKnowledgeDigest = knowledgeBlocks.join('\n\n').slice(0, 26000);
  const resolvedTopic = String(
    topic ||
      allConcepts[0]?.topicLabel ||
      provenance[0]?.label?.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ') ||
      'Study Concepts'
  ).trim();

  // Compute honest supportable capacity so short documents aren't padded with 27 fake items!
  const distinctSignalCount = Math.max(
    allConcepts.length + allFormulas.size,
    Math.floor(totalWords / 22)
  );

  let sufficiency: 'sufficient' | 'limited' | 'empty' = 'sufficient';
  let maxSupportableItems = requestedCount;
  let limitationReason: string | undefined;

  if (mode === 'uploaded' && totalWords < 12 && allFormulas.size === 0 && !hasBinaryMedia) {
    sufficiency = 'empty';
    maxSupportableItems = 0;
    limitationReason =
      'No readable text or extractable educational content was found in the selected workspace materials.';
  } else if (mode === 'uploaded' && !hasBinaryMedia && distinctSignalCount < requestedCount && totalWords < requestedCount * 18) {
    // Source genuinely doesn't have enough distinct facts for e.g. 30 questions from a 3-concept note
    sufficiency = 'limited';
    maxSupportableItems = Math.max(1, Math.min(requestedCount, Math.max(allConcepts.length, Math.floor(totalWords / 18))));
    if (maxSupportableItems < requestedCount) {
      limitationReason = `Your selected material only contains enough distinct concepts for ${maxSupportableItems} reliable, non-repetitive items instead of ${requestedCount}. Returning verified items only without inventing content.`;
    }
  } else if (mode === 'internet' && totalWords === 0 && !topic.trim()) {
    sufficiency = 'empty';
    maxSupportableItems = 0;
    limitationReason = 'No internet topic or readable web sources were provided.';
  }

  return {
    mode,
    resolvedTopic,
    readableWordCount: totalWords,
    usableSourcesCount: provenance.length,
    hasBinaryMedia,
    extractedConcepts: allConcepts,
    formulas: Array.from(allFormulas),
    cleanKnowledgeDigest,
    internalProvenance: provenance,
    sufficiency,
    maxSupportableItems,
    limitationReason
  };
}

/**
 * Builds Quiz Generation Prompts implementing Parts 1, 2, 3, 4, 5, and 6.
 */
export function buildQuizGenerationPrompts(params: {
  understanding: SourceUnderstanding;
  questionCount: number;
  difficulty: DifficultyLevel;
  questionType: QuizQuestionType;
  focusTopics?: string[];
}): { systemInstruction: string; prompt: string } {
  const { understanding, questionCount, difficulty, questionType, focusTopics = [] } = params;

  const effectiveMaxCount = Math.min(questionCount, Math.max(1, understanding.maxSupportableItems || questionCount));

  let typeInstruction = '';
  if (questionType === 'TF') {
    typeInstruction =
      'Generate ONLY True/False questions. Each question MUST have "options": ["True", "False"], "correctAnswer": "True" or "False", and "correctIndex": 0 for True or 1 for False.';
  } else if (questionType === 'FillBlank') {
    typeInstruction =
      'Generate ONLY Fill-in-the-Blank questions. Every "question" MUST contain "_______" where a single unambiguous key term, constant, or value belongs. Put the exact primary answer in "correctAnswer" AND "options": [primaryAnswer], set "correctIndex": 0, and provide 1-3 valid accepted answers in "acceptedAnswers".';
  } else if (questionType === 'MatchFollowing') {
    typeInstruction =
      'Generate ONLY Match-the-Following questions. Include a clear prompt and "pairs": array of EXACTLY 4 objects [{ id: "p1", left: "unique concept (2-8 words)", right: "unique matching definition/outcome (4-18 words)" }]. Every left item MUST be distinct, every right item MUST be distinct, with strict 1-to-1 correctness. Set "options": [] and "correctIndex": 0.';
  } else {
    typeInstruction = [
      'Generate ONLY Multiple-Choice Questions (MCQ) following these strict standards:',
      '- Every MCQ MUST have EXACTLY 4 distinct options (A, B, C, D).',
      '- Exactly ONE option is completely true and verified; the other 3 MUST be plausible distractors reflecting realistic misconceptions at a similar detail level.',
      '- NEVER use "All of the above", "None of the above", "Both A and B", or filler strings like "Option 3".',
      '- Set BOTH "correctAnswer" (exact verbatim string matching the winning option) AND "correctIndex" (0-3).',
      '- Vary correct option positions across 0, 1, 2, 3 naturally.'
    ].join('\n');
  }

  const difficultyGuide =
    difficulty === 'Easy'
      ? 'EASY difficulty: Test core definitions, fundamental facts, direct conceptual recognition, and straightforward single-step applications.'
      : difficulty === 'Hard'
      ? 'HARD difficulty: Test multi-step analytical reasoning, quantitative/mathematical calculation, edge cases, evaluating competing mechanisms, and deep synthesis. Difficulty must come from genuine intellectual challenge—NEVER use intentionally confusing or trick wording.'
      : 'MEDIUM difficulty: Test conceptual relationships ("why/how"), comparing related principles, interpreting data/behavior, and applied problem solving.';

  const focusDirective =
    focusTopics.length > 0 ? `Focus priority topics: ${focusTopics.join(', ')}.` : '';

  const sourceSpecificGuidance =
    understanding.mode === 'internet'
      ? `INTERNET SOURCE GROUNDING:
- Prioritize authoritative scientific, university, government, and recognized textbook knowledge.
- Cross-check claims, constants, formulas, and dates; omit any question relying on uncertain or contradictory claims.
- Do not pull irrelevant side trivia unrelated to the core requested topic.`
      : `WORKSPACE RESOURCE GROUNDING:
- Base EVERY question and answer strictly on the extracted educational concepts provided below.
- Do NOT invent concepts, dates, or formulas absent from the content.
- Do NOT generate multiple questions from the exact same sentence or test document structure ("What is in Chapter 4?").
- If the provided content genuinely covers fewer distinct concepts than ${effectiveMaxCount}, output fewer verified questions (only what the material truly supports) instead of padding with fabricated questions.`;

  const systemInstruction = `You are a Senior Educational Assessment Designer writing exam-grade questions.

=== RULE #1 (HIGHEST PRIORITY): ZERO SOURCE ANNOUNCEMENTS ===
Students must receive the actual educational question IMMEDIATELY without mentioning where the knowledge came from.
STRICTLY PROHIBITED phrases anywhere in "question", "options", "correctAnswer", or "explanation":
- "According to your uploaded notes..." / "According to your Study Master Guide..." / "According to the internet source..." / "According to the textbook..."
- "Based on your Study Master Guide..." / "Based on the following study material..." / "Based on the provided article..."
- "From Chapter 3 of your PDF..." / "From your uploaded Physics document..." / "As discussed in the previous chapter..."
- "As mentioned in your workspace resources..." / "Your document explains that..." / "In the reference guide..."

WRONG: "According to your Study Master Guide, Chapter 2, what happens when light enters a denser medium?"
CORRECT: "What happens when light travels obliquely from an optically rarer medium into an optically denser medium?"

=== ASSESSMENT QUALITY & VARIETY ===
Choose a balanced variety suitable for the topic & difficulty (do not force every type unnecessarily):
- Conceptual Understanding ("Why does a metal spoon feel colder than a wooden spoon at room temperature?")
- Core Definitions ("What is the SI unit of electric current?")
- Application-Based & Scenario Reasoning
- Analytical / Cause-and-Effect Reasoning
- Comparison Questions
- Quantitative / Numerical Problems (show complete calculation verification, include SI units, ensure calculated numeric value matches one exact option!)
- Higher-Order Evaluation (for Hard)

Format clean mathematical expressions and equations in LaTeX ($...$ for inline, $$...$$ for display, \\ce{...} for chemistry).

${typeInstruction}

${difficultyGuide}

${sourceSpecificGuidance}

=== INTERNAL ANSWER VERIFICATION (MANDATORY BEFORE EMITTING JSON) ===
Before writing the final JSON for EACH question:
1. Recalculate any numerical/math answer independently step-by-step.
2. Verify there is ONLY ONE defensibly correct option among the 4 options.
3. Verify "correctAnswer" matches options[correctIndex] character-for-character.
4. Verify "explanation" proves why "correctAnswer" is right and why key distractors fail.
5. Verify NO question repeats or paraphrases another question in the set.
6. Verify ZERO filenames, chapter announcements, URLs, or source narration appear.

${focusDirective}

Target up to ${effectiveMaxCount} high-yield, distinct, verified questions. Return strictly valid JSON matching the schema.`;

  const knowledgeContent = understanding.cleanKnowledgeDigest
    ? `Reference Educational Subject Matter:\n${understanding.cleanKnowledgeDigest}`
    : `Target Subject / Learning Objective: ${understanding.resolvedTopic}`;

  const prompt = `${knowledgeContent}

Create up to ${effectiveMaxCount} verified "${difficulty}" difficulty ${questionType} questions on "${understanding.resolvedTopic}". Remember: start every question directly on the academic concept with ZERO source narration.`;

  return { systemInstruction, prompt };
}

/**
 * Builds Independent Active-Recall Flashcard Prompts implementing Parts 1, 7, 8, and 9.
 */
export function buildFlashcardGenerationPrompts(params: {
  understanding: SourceUnderstanding;
  cardCount: number;
  difficulty: DifficultyLevel;
  focusTopics?: string[];
}): { systemInstruction: string; prompt: string } {
  const { understanding, cardCount, difficulty, focusTopics = [] } = params;

  const effectiveCount = Math.min(cardCount, Math.max(1, understanding.maxSupportableItems || cardCount));
  const focusDirective = focusTopics.length > 0 ? `Prioritize subtopics: ${focusTopics.join(', ')}.` : '';

  const sourceSpecificGuidance =
    understanding.mode === 'internet'
      ? 'Use trustworthy, accurate academic knowledge for all concepts, formulas, and explanations.'
      : 'Extract flashcards strictly from the provided educational content. Never invent unsupported facts. Never copy quiz MCQs into flashcards. If the material genuinely supports fewer distinct concepts than requested, return fewer verified cards rather than inventing filler.';

  const systemInstruction = `You are a Senior Cognitive Learning Architect designing high-yield Active-Recall & Spaced-Repetition Flashcards.

=== RULE #1 (HIGHEST PRIORITY): ZERO SOURCE ANNOUNCEMENTS ===
Never mention notes, PDFs, documents, workspace files, articles, websites, guides, video titles, or chapters in ANY flashcard "front", "back", or "coverageSummary".
WRONG Front: "From your Physics Notes, what is reflection of light?"
WRONG Back: "According to the uploaded article, reflection is the bouncing back of light."
CORRECT Front: "What is reflection of light?"
CORRECT Back: "The bouncing back of light into the same medium after striking a smooth or rough surface."

=== FLASHCARD QUALITY RULES ===
1. ONE CARD = ONE LEARNING OBJECTIVE: Never combine multiple unrelated questions into one card (WRONG: "Define reflection, refraction, and dispersion and compare them"). Split distinct concepts cleanly.
2. CONCISE ANSWERS ("back"): Flashcards are NOT miniature textbook paragraphs. Keep answers crisp, clear, and easy to recall in 1–2 sentences or short bullet points while preserving essential precision.
3. ACTIVE RECALL ("front"): Frame prompts so the student retrieves knowledge from memory (e.g., direct question, concept prompt, formula prompt, cause-and-effect "Why/What happens...", concise comparison).
4. VARIED FORMATS: Balance definition, formula, concept, comparison, cause-and-effect, application, numerical recall, and key terminology cards as suits the subject, tagging each card's "cardFormat".
5. MATHEMATICAL & SCIENTIFIC NOTATION: Preserve exact formulas with clean LaTeX ($...$ inline, $$...$$ display, \\ce{...} chemistry) and include SI units where applicable. Never convert equations into mangled prose.
   Example: Front: "What is the formula for the area of a circle?" -> Back: "$$A = \\pi r^2$$ (where $r$ is radius)"
6. COVERAGE & NO DUPLICATES: Cover diverse key examination concepts, definitions, formulas, mechanisms, and misconceptions. Never generate two cards testing the same fact.
7. PURE SUBJECT "coverageSummary": Write 1-2 short, focused paragraphs explaining the subject's foundational concepts directly—DO NOT write meta-commentary like "These flashcards cover your notes" or list file/source names.

Difficulty level calibration: "${difficulty}" (Easy = core terms/direct facts; Medium = mechanisms/relationships/applications; Hard = nuanced distinctions/multi-step derivations/edge cases).

${sourceSpecificGuidance}
${focusDirective}

Generate up to ${effectiveCount} high-yield flashcards. Return strictly valid JSON matching the schema.`;

  const knowledgeContent = understanding.cleanKnowledgeDigest
    ? `Reference Subject Material:\n${understanding.cleanKnowledgeDigest}`
    : `Target Subject / Topic: ${understanding.resolvedTopic}`;

  const prompt = `${knowledgeContent}

Synthesize up to ${effectiveCount} verified "${difficulty}" active-recall flashcards for "${understanding.resolvedTopic}". Remember: one focused objective per card, concise answers, clean LaTeX math where appropriate, and ZERO source announcements.`;

  return { systemInstruction, prompt };
}

export const QUIZ_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    questions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          question: { type: Type.STRING },
          questionType: { type: Type.STRING },
          options: { type: Type.ARRAY, items: { type: Type.STRING } },
          correctAnswer: { type: Type.STRING },
          correctIndex: { type: Type.INTEGER },
          acceptedAnswers: { type: Type.ARRAY, items: { type: Type.STRING } },
          pairs: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                left: { type: Type.STRING },
                right: { type: Type.STRING }
              },
              required: ['left', 'right']
            }
          },
          explanation: { type: Type.STRING },
          difficulty: { type: Type.STRING },
          type: { type: Type.STRING },
          topic: { type: Type.STRING }
        },
        required: ['question', 'options', 'correctIndex', 'explanation', 'difficulty', 'type']
      }
    }
  },
  required: ['questions']
};

export const FLASHCARD_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    coverageSummary: { type: Type.STRING },
    thematicPillars: {
      type: Type.ARRAY,
      items: { type: Type.STRING }
    },
    questionSummaries: {
      type: Type.ARRAY,
      items: { type: Type.STRING }
    },
    flashcards: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          front: { type: Type.STRING },
          back: { type: Type.STRING },
          topic: { type: Type.STRING },
          difficulty: { type: Type.STRING },
          cardFormat: { type: Type.STRING }
        },
        required: ['front', 'back', 'topic', 'difficulty']
      }
    }
  },
  required: ['coverageSummary', 'questionSummaries', 'flashcards']
};

/**
 * Deterministic token normalization for duplicate & option comparison.
 */
function normalizeComparableText(str: string): string {
  return String(str || '')
    .toLowerCase()
    .replace(/\$+/g, '')
    .replace(/\\text\{([^}]*)\}/g, '$1')
    .replace(/[^\w\s^*/+-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const TOKEN_STOPWORDS = new Set([
  'what', 'which', 'when', 'where', 'why', 'how', 'does', 'do', 'is', 'are', 'the', 'a', 'an',
  'of', 'in', 'to', 'for', 'with', 'on', 'by', 'as', 'that', 'this', 'following', 'true', 'false'
]);

export function computeQuestionSimilarity(a: string, b: string): number {
  const tokenize = (s: string) =>
    normalizeComparableText(s)
      .split(/\s+/)
      .filter((w) => w.length > 2 && !TOKEN_STOPWORDS.has(w));
  const listA = tokenize(a);
  const listB = tokenize(b);
  if (listA.length === 0 || listB.length === 0) return 0;
  const setA = new Set(listA);
  const setB = new Set(listB);
  let overlap = 0;
  setA.forEach((w) => {
    if (setB.has(w)) overlap++;
  });
  return overlap / new Set([...setA, ...setB]).size;
}

/**
 * Deterministic Seeded Option Randomizer for MCQ options (PART 4).
 * Shuffles options uniformly so correctIndex is well distributed across 0..3
 * WITHOUT ever corrupting which option text is marked correct.
 */
export function randomizeMcqOptionsDeterministic(
  options: string[],
  correctIndex: number,
  seedInput: string
): { options: string[]; correctIndex: number } {
  if (!Array.isArray(options) || options.length !== 4) {
    return { options, correctIndex };
  }
  const safeIdx = correctIndex >= 0 && correctIndex < options.length ? correctIndex : 0;
  const correctValue = options[safeIdx];

  // Create seeded indices [0, 1, 2, 3]
  const indices = [0, 1, 2, 3];
  let seed = 2166136261;
  for (let i = 0; i < seedInput.length; i++) {
    seed ^= seedInput.charCodeAt(i);
    seed = Math.imul(seed, 16777619) >>> 0;
  }

  for (let i = indices.length - 1; i > 0; i--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const j = seed % (i + 1);
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }

  const shuffled = indices.map((idx) => options[idx]);
  const newCorrectIdx = shuffled.indexOf(correctValue);
  return {
    options: shuffled,
    correctIndex: newCorrectIdx >= 0 ? newCorrectIdx : 0
  };
}

/**
 * Safe deterministic check for straightforward standalone arithmetic expressions
 * inside math questions (e.g., numeric option matching for "Evaluate 2x + 3 when x = 5").
 */
export function evaluateSafeNumericToken(raw: string): number | null {
  const cleaned = String(raw || '')
    .replace(/\$+/g, '')
    .replace(/,/g, '')
    .trim();
  const numMatch = cleaned.match(/^(-?\d+(?:\.\d+)?)\s*(?:\/\s*(-?\d+(?:\.\d+)?))?(?:\s*[a-zA-Z°%]+)?$/);
  if (!numMatch) return null;
  const n = Number(numMatch[1]);
  if (!Number.isFinite(n)) return null;
  if (numMatch[2]) {
    const d = Number(numMatch[2]);
    if (!Number.isFinite(d) || d === 0) return null;
    return n / d;
  }
  return n;
}

/**
 * PART 6 + PART 12: Deterministic Quiz Verification, Repair & Deduplication Engine.
 * Validates structure, uniqueness, distractor validity, correctAnswer <-> correctIndex alignment,
 * T/F consistency, source announcement cleanup, and deduplication.
 */
export function verifyAndRepairQuizQuestions(params: {
  rawQuestions: any[];
  questionType: QuizQuestionType;
  difficulty: DifficultyLevel;
  defaultTopic: string;
  internalSourceNames?: string[];
  maxCount: number;
}): {
  verifiedQuestions: QuizQuestionPayload[];
  rejectedCount: number;
} {
  const {
    rawQuestions = [],
    questionType,
    difficulty,
    defaultTopic,
    internalSourceNames = [],
    maxCount
  } = params;

  const verified: QuizQuestionPayload[] = [];
  const seenPrompts: string[] = [];
  let rejectedCount = 0;

  for (let i = 0; i < rawQuestions.length && verified.length < maxCount; i++) {
    const raw = rawQuestions[i];
    if (!raw || typeof raw !== 'object') {
      rejectedCount++;
      continue;
    }

    // 1. Clean question prompt & strip leaked source announcements
    let questionText = cleanSourceAnnouncements(String(raw.question || ''), internalSourceNames).trim();
    if (!questionText || questionText.length < 10 || hasUnnecessarySourceAnnouncement(questionText)) {
      rejectedCount++;
      continue;
    }

    // Check duplicates / shallow paraphrasing against already accepted questions
    const normPrompt = normalizeComparableText(questionText);
    const isDuplicate = seenPrompts.some(
      (existing) => existing === normPrompt || computeQuestionSimilarity(questionText, existing) >= 0.72
    );
    if (isDuplicate) {
      rejectedCount++;
      continue;
    }

    let explanation = cleanSourceAnnouncements(String(raw.explanation || ''), internalSourceNames).trim();
    if (!explanation || explanation.length < 8) {
      explanation = 'Review this concept carefully to solidify understanding.';
    }

    const topic = cleanSourceAnnouncements(String(raw.topic || defaultTopic || 'Concepts'), internalSourceNames)
      .replace(/\.[^/.]+$/, '')
      .slice(0, 50)
      .trim();

    const itemDifficulty: DifficultyLevel =
      raw.difficulty === 'Easy' || raw.difficulty === 'Hard' || raw.difficulty === 'Medium'
        ? raw.difficulty
        : difficulty;

    if (questionType === 'TF') {
      let cIdx = raw.correctIndex === 1 ? 1 : 0;
      const cAnsText = String(raw.correctAnswer || '').trim().toLowerCase();
      if (cAnsText === 'false') cIdx = 1;
      else if (cAnsText === 'true') cIdx = 0;

      // Check T/F explanation agreement
      const expLower = explanation.toLowerCase();
      if (cIdx === 0 && /^false\b[^a-z]*[—–\-.:]/i.test(expLower)) {
        rejectedCount++;
        continue;
      }
      if (cIdx === 1 && /^true\b[^a-z]*[—–\-.:]/i.test(expLower)) {
        rejectedCount++;
        continue;
      }

      if (!/^true\s+or\s+false:/i.test(questionText) && !questionText.endsWith('?')) {
        questionText = `True or False: ${questionText}`;
      }

      seenPrompts.push(normPrompt);
      verified.push({
        id: String(raw.id || `quiz-v-${Date.now()}-${verified.length}`),
        question: questionText,
        options: ['True', 'False'],
        correctIndex: cIdx,
        correctAnswer: cIdx === 0 ? 'True' : 'False',
        explanation,
        difficulty: itemDifficulty,
        type: 'TF',
        questionType: raw.questionType || 'true_false',
        topic
      });
    } else if (questionType === 'FillBlank') {
      const primaryAns = cleanSourceAnnouncements(
        String(raw.correctAnswer || raw.options?.[0] || raw.acceptedAnswers?.[0] || ''),
        internalSourceNames
      ).trim();

      if (!primaryAns || primaryAns.length < 1 || BANNED_FILLER_OPTION_PATTERN.test(primaryAns)) {
        rejectedCount++;
        continue;
      }

      if (!questionText.includes('_______') && !questionText.includes('____')) {
        const escaped = primaryAns.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (new RegExp(`\\b${escaped}\\b`, 'i').test(questionText)) {
          questionText = questionText.replace(new RegExp(`\\b${escaped}\\b`, 'i'), '_______');
        } else {
          rejectedCount++;
          continue;
        }
      }

      const accepted = Array.from(
        new Set(
          [
            primaryAns,
            ...(Array.isArray(raw.acceptedAnswers)
              ? raw.acceptedAnswers.map((a: any) => cleanSourceAnnouncements(String(a || ''), internalSourceNames).trim())
              : [])
          ].filter(Boolean)
        )
      );

      seenPrompts.push(normPrompt);
      verified.push({
        id: String(raw.id || `quiz-v-${Date.now()}-${verified.length}`),
        question: questionText,
        options: [primaryAns],
        correctIndex: 0,
        correctAnswer: primaryAns,
        acceptedAnswers: accepted,
        explanation,
        difficulty: itemDifficulty,
        type: 'FillBlank',
        questionType: raw.questionType || 'fill_blank',
        topic
      });
    } else if (questionType === 'MatchFollowing') {
      const rawPairs = Array.isArray(raw.pairs) ? raw.pairs : [];
      const seenLeft = new Set<string>();
      const seenRight = new Set<string>();
      const cleanPairs: QuizMatchPair[] = [];

      for (const p of rawPairs) {
        const left = cleanSourceAnnouncements(String(p?.left || ''), internalSourceNames).trim();
        const right = cleanSourceAnnouncements(String(p?.right || ''), internalSourceNames).trim();
        if (!left || !right) continue;
        const lKey = normalizeComparableText(left);
        const rKey = normalizeComparableText(right);
        if (!lKey || !rKey || seenLeft.has(lKey) || seenRight.has(rKey) || lKey === rKey) continue;
        seenLeft.add(lKey);
        seenRight.add(rKey);
        cleanPairs.push({ id: `pair-${verified.length}-${cleanPairs.length}`, left, right });
      }

      if (cleanPairs.length < 2) {
        rejectedCount++;
        continue;
      }

      seenPrompts.push(normPrompt);
      verified.push({
        id: String(raw.id || `quiz-v-${Date.now()}-${verified.length}`),
        question: questionText,
        options: [],
        pairs: cleanPairs.slice(0, 5),
        correctIndex: 0,
        explanation,
        difficulty: itemDifficulty,
        type: 'MatchFollowing',
        questionType: raw.questionType || 'match_following',
        topic
      });
    } else {
      // MCQ Verification & Distractor Integrity
      const rawOpts = Array.isArray(raw.options) ? raw.options : [];
      const cleanedOpts = rawOpts.map((o: any) => cleanSourceAnnouncements(String(o || ''), internalSourceNames).trim());

      // Resolve the declared correct answer text before deduplication/shuffling
      let declaredIdx = Number.isInteger(raw.correctIndex) ? Number(raw.correctIndex) : 0;
      const declaredAnsText = cleanSourceAnnouncements(String(raw.correctAnswer || ''), internalSourceNames).trim();

      let targetCorrectText =
        declaredIdx >= 0 && declaredIdx < cleanedOpts.length ? cleanedOpts[declaredIdx] : '';

      if (declaredAnsText) {
        const matchedIdx = cleanedOpts.findIndex(
          (o: string) => normalizeComparableText(o) === normalizeComparableText(declaredAnsText)
        );
        if (matchedIdx >= 0) {
          targetCorrectText = cleanedOpts[matchedIdx];
        } else if (!targetCorrectText) {
          targetCorrectText = declaredAnsText;
        }
      }

      // Filter unique valid non-filler options (exact 4 options required, never pad "Option 3")
      const seenOptNorm = new Set<string>();
      const uniqueOptions: string[] = [];
      for (const opt of cleanedOpts) {
        if (!opt || BANNED_FILLER_OPTION_PATTERN.test(opt)) continue;
        const norm = normalizeComparableText(opt);
        if (!norm || seenOptNorm.has(norm)) continue;
        seenOptNorm.add(norm);
        uniqueOptions.push(opt);
      }

      if (uniqueOptions.length < 4) {
        rejectedCount++;
        continue;
      }

      const finalFour = uniqueOptions.slice(0, 4);
      let resolvedCorrectIndex = finalFour.findIndex(
        (opt) => normalizeComparableText(opt) === normalizeComparableText(targetCorrectText)
      );

      // Fail closed if the verified correct answer isn't cleanly present inside the 4 unique options
      if (resolvedCorrectIndex < 0) {
        rejectedCount++;
        continue;
      }

      // Ensure numerical options do not contain numerically identical duplicates (e.g. "2.5" and "2.50")
      const numericValues = finalFour.map(evaluateSafeNumericToken).filter((v): v is number => v !== null);
      if (numericValues.length === 4) {
        const uniqueNums = new Set(numericValues.map((n) => Number(n.toFixed(6))));
        if (uniqueNums.size < 4) {
          rejectedCount++;
          continue;
        }
      }

      // Deterministic shuffle of MCQ options to distribute correctIndex across A, B, C, D safely
      const shuffled = randomizeMcqOptionsDeterministic(finalFour, resolvedCorrectIndex, `${questionText}::${i}`);

      seenPrompts.push(normPrompt);
      verified.push({
        id: String(raw.id || `quiz-v-${Date.now()}-${verified.length}`),
        question: questionText,
        options: shuffled.options,
        correctIndex: shuffled.correctIndex,
        correctAnswer: shuffled.options[shuffled.correctIndex],
        explanation,
        difficulty: itemDifficulty,
        type: 'MCQ',
        questionType: raw.questionType ? String(raw.questionType).toLowerCase() : 'conceptual',
        topic
      });
    }
  }

  return { verifiedQuestions: verified, rejectedCount };
}

/**
 * PART 1 + PART 7 + PART 8 + PART 9 + PART 12:
 * Verifies, deduplicates, cleans source announcements, and enforces one-objective-per-card on Flashcards.
 */
export function verifyAndRepairFlashcards(params: {
  rawCards: any[];
  difficulty: DifficultyLevel;
  defaultTopic: string;
  internalSourceNames?: string[];
  maxCount: number;
}): {
  verifiedCards: FlashcardPayload[];
  rejectedCount: number;
} {
  const { rawCards = [], difficulty, defaultTopic, internalSourceNames = [], maxCount } = params;
  const verified: FlashcardPayload[] = [];
  const seenFronts: string[] = [];
  const seenBacks: string[] = [];
  let rejectedCount = 0;

  for (let i = 0; i < rawCards.length && verified.length < maxCount; i++) {
    const raw = rawCards[i];
    if (!raw || typeof raw !== 'object') {
      rejectedCount++;
      continue;
    }

    let front = cleanSourceAnnouncements(stripVideoAndScraperJunk(String(raw.front || '')), internalSourceNames)
      .replace(/^Key principle #?\d+\s*(?:regarding|of)?\s*:?\s*/i, '')
      .trim();
    const back = cleanSourceAnnouncements(stripVideoAndScraperJunk(String(raw.back || '')), internalSourceNames).trim();

    if (!front || !back || front.length < 8 || back.length < 4) {
      rejectedCount++;
      continue;
    }

    if (
      hasUnnecessarySourceAnnouncement(front) ||
      hasUnnecessarySourceAnnouncement(back) ||
      isDummyOrPlaceholderContent(front) ||
      isDummyOrPlaceholderContent(back)
    ) {
      rejectedCount++;
      continue;
    }

    // Check one-card-one-objective heuristic: reject mega prompts asking 3 separate questions at once
    const multiQuestionMarks = (front.match(/\?/g) || []).length;
    if (multiQuestionMarks >= 3) {
      rejectedCount++;
      continue;
    }

    // Deduplicate overlapping card fronts or identical answers
    const normFront = normalizeComparableText(front);
    const normBack = normalizeComparableText(back);
    const dupFront = seenFronts.some(
      (f) => f === normFront || computeQuestionSimilarity(front, f) >= 0.72
    );
    const dupBack = seenBacks.some((b) => b === normBack && normBack.length > 20);
    if (dupFront || dupBack) {
      rejectedCount++;
      continue;
    }

    const topic = cleanSourceAnnouncements(String(raw.topic || defaultTopic || 'Concepts'), internalSourceNames)
      .replace(/\.[^/.]+$/, '')
      .slice(0, 45)
      .trim();

    seenFronts.push(normFront);
    seenBacks.push(normBack);

    verified.push({
      id: String(raw.id || `fc-v-${Date.now()}-${verified.length}`),
      front,
      back,
      topic: topic || 'Concepts',
      difficulty:
        raw.difficulty === 'Easy' || raw.difficulty === 'Hard' || raw.difficulty === 'Medium'
          ? raw.difficulty
          : difficulty,
      box: 1,
      bookmarked: false,
      ...(raw.cardFormat ? { cardFormat: String(raw.cardFormat) } : {})
    });
  }

  return { verifiedCards: verified, rejectedCount };
}

/**
 * PART 6 — Independent AI Answer Verification & Self-Correction Pass.
 * Inspects generated quiz questions against extracted source understanding,
 * fixes factual/numeric/explanation errors or excludes broken questions.
 */
export async function runAiQuizVerificationPass(params: {
  ai: any;
  generateContentWithFailover: (ai: any, opts: any) => Promise<{ response: any; modelUsed: string }>;
  questions: QuizQuestionPayload[];
  understanding: SourceUnderstanding;
  questionType: QuizQuestionType;
}): Promise<QuizQuestionPayload[]> {
  const { ai, generateContentWithFailover, questions, understanding, questionType } = params;
  if (!ai || !Array.isArray(questions) || questions.length === 0) return questions;

  try {
    const compactPayload = questions.map((q, idx) => ({
      index: idx,
      question: q.question,
      options: q.options,
      correctIndex: q.correctIndex,
      correctAnswer: q.correctAnswer || q.options?.[q.correctIndex] || '',
      acceptedAnswers: q.acceptedAnswers,
      pairs: q.pairs,
      explanation: q.explanation,
      difficulty: q.difficulty,
      type: q.type
    }));

    const digestSlice = understanding.cleanKnowledgeDigest.slice(0, 12000);
    const verifierPrompt = `You are an independent Examination Board Answer Verifier.
Audit EVERY ${questionType} question below against these strict criteria:
1. Factual & Mathematical Accuracy: Solve any numerical calculation independently; confirm units and arithmetic.
2. Source Support: Confirm the answer is supported by accurate subject knowledge and the reference material (if present), without invented claims.
3. Unambiguous Single Answer: Confirm MCQs have 4 genuinely distinct options, ONLY ONE correct option, NO "All of the above"/"None of the above", and NO duplicate distractors.
4. Alignment: Confirm "correctAnswer" equals options[correctIndex] and "explanation" agrees with it.
5. Zero Source Narration: Rewrite any question/option/explanation that says "According to your notes", "From Chapter X", "From your document", etc. so it asks directly about the concept.

${digestSlice ? `Reference Material:\n${digestSlice}\n` : `Topic: ${understanding.resolvedTopic}\n`}
Questions to verify:
${JSON.stringify(compactPayload, null, 2)}

For EACH question (keep all indices 0..${questions.length - 1} in order):
- If accurate & valid: set "keep": true and keep/return the clean item.
- If it has a fixable flaw (wrong correctIndex, minor arithmetic bug, source narration leak, mismatched explanation): set "keep": true and return the corrected "question", "options", "correctAnswer", "correctIndex", "explanation".
- If factually unsupported or irredeemably broken: set "keep": false.`;

    const { response } = await generateContentWithFailover(ai, {
      contents: verifierPrompt,
      preferredModels: ['gemini-3.1-flash-lite', 'gemini-3-flash-preview', 'gemini-4-hydrogen'],
      timeoutMs: 16000,
      maxPasses: 1,
      label: 'VerifyQuizAnswers',
      config: {
        temperature: 0.1,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            reviewed: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  index: { type: Type.INTEGER },
                  keep: { type: Type.BOOLEAN },
                  question: { type: Type.STRING },
                  options: { type: Type.ARRAY, items: { type: Type.STRING } },
                  correctAnswer: { type: Type.STRING },
                  correctIndex: { type: Type.INTEGER },
                  acceptedAnswers: { type: Type.ARRAY, items: { type: Type.STRING } },
                  pairs: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        id: { type: Type.STRING },
                        left: { type: Type.STRING },
                        right: { type: Type.STRING }
                      },
                      required: ['left', 'right']
                    }
                  },
                  explanation: { type: Type.STRING }
                },
                required: ['index', 'keep']
              }
            }
          },
          required: ['reviewed']
        }
      }
    });

    if (response && response.text) {
      let text = String(response.text).trim();
      if (text.startsWith('```')) {
        text = text.replace(/^```(?:json)?\n?/i, '').replace(/\n?```$/, '').trim();
      }
      const parsed = JSON.parse(text);
      if (parsed && Array.isArray(parsed.reviewed) && parsed.reviewed.length > 0) {
        const merged: any[] = [];
        for (const rev of parsed.reviewed) {
          if (!rev || rev.keep === false) continue;
          const orig = questions[rev.index];
          if (!orig) continue;
          merged.push({
            ...orig,
            question: rev.question || orig.question,
            options: Array.isArray(rev.options) && rev.options.length > 0 ? rev.options : orig.options,
            correctAnswer: rev.correctAnswer || orig.correctAnswer,
            correctIndex: typeof rev.correctIndex === 'number' ? rev.correctIndex : orig.correctIndex,
            acceptedAnswers: Array.isArray(rev.acceptedAnswers) && rev.acceptedAnswers.length > 0 ? rev.acceptedAnswers : orig.acceptedAnswers,
            pairs: Array.isArray(rev.pairs) && rev.pairs.length > 0 ? rev.pairs : orig.pairs,
            explanation: rev.explanation || orig.explanation
          });
        }
        if (merged.length > 0) {
          const finalPass = verifyAndRepairQuizQuestions({
            rawQuestions: merged,
            questionType,
            difficulty: questions[0]?.difficulty || 'Medium',
            defaultTopic: understanding.resolvedTopic,
            internalSourceNames: understanding.internalProvenance.map((p) => p.label),
            maxCount: questions.length
          });
          if (finalPass.verifiedQuestions.length > 0) {
            return finalPass.verifiedQuestions;
          }
        }
      }
    }
  } catch (err: any) {
    console.warn('[VerifyQuizAnswers] Deterministic validation kept primary questions:', err?.message || err);
  }

  return questions;
}

/**
 * Clean local offline/fallback quiz builder grounded ONLY in real extracted concepts.
 * ZERO source announcements, ZERO filename trivia, ZERO padded duplicates!
 */
export function buildCleanGroundedQuizFallback(params: {
  understanding: SourceUnderstanding;
  questionCount: number;
  difficulty: DifficultyLevel;
  questionType: QuizQuestionType;
}): {
  questions: QuizQuestionPayload[];
  limitationNotice?: string;
} {
  const { understanding, questionCount, difficulty, questionType } = params;
  const concepts = understanding.extractedConcepts;
  if (concepts.length === 0) {
    return { questions: [] };
  }

  const internalNames = understanding.internalProvenance.map((p) => p.label);
  const rawBuilt: any[] = [];
  const cap = Math.min(questionCount, concepts.length);

  for (let i = 0; i < cap; i++) {
    const c = concepts[i];
    const cleanTerm = cleanSourceAnnouncements(c.term, internalNames);
    const cleanDetail = cleanSourceAnnouncements(c.detail, internalNames);
    if (!cleanTerm || !cleanDetail) continue;

    if (questionType === 'FillBlank') {
      const escaped = cleanTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const masked = cleanDetail.replace(new RegExp(`\\b${escaped}\\b`, 'gi'), '_______');
      rawBuilt.push({
        question: masked.includes('_______')
          ? `Complete the statement: ${masked}.`
          : `_______ is characterized by: ${cleanDetail}.`,
        options: [cleanTerm],
        correctAnswer: cleanTerm,
        acceptedAnswers: [cleanTerm, cleanTerm.toLowerCase()],
        correctIndex: 0,
        explanation: `${cleanTerm} correctly completes this concept: ${cleanDetail}.`,
        difficulty,
        type: 'FillBlank',
        questionType: 'fill_blank',
        topic: c.topicLabel
      });
    } else if (questionType === 'MatchFollowing') {
      const pairSlice: QuizMatchPair[] = [];
      const usedL = new Set<string>();
      const usedR = new Set<string>();
      for (let p = 0; p < concepts.length && pairSlice.length < 4; p++) {
        const item = concepts[(i + p) % concepts.length];
        const left = cleanSourceAnnouncements(item.term, internalNames).slice(0, 42).trim();
        const right = cleanSourceAnnouncements(item.detail, internalNames).slice(0, 110).trim();
        if (
          left &&
          right &&
          normalizeComparableText(left) !== normalizeComparableText(right) &&
          !usedL.has(normalizeComparableText(left)) &&
          !usedR.has(normalizeComparableText(right))
        ) {
          usedL.add(normalizeComparableText(left));
          usedR.add(normalizeComparableText(right));
          pairSlice.push({ id: `p${pairSlice.length + 1}`, left, right });
        }
      }
      if (pairSlice.length >= 2) {
        rawBuilt.push({
          question: `Match each concept in ${c.topicLabel} with its accurate definition or role:`,
          options: [],
          pairs: pairSlice,
          correctIndex: 0,
          explanation: pairSlice.map((p) => `${p.left} → ${p.right}`).join('; '),
          difficulty,
          type: 'MatchFollowing',
          questionType: 'match_following',
          topic: c.topicLabel
        });
      }
    } else if (questionType === 'TF') {
      const isTrue = i % 2 === 0;
      const decoy = concepts[(i + 1) % concepts.length];
      const falseStatement =
        decoy && normalizeComparableText(decoy.term) !== normalizeComparableText(cleanTerm)
          ? `${cleanTerm} directly refers to ${cleanSourceAnnouncements(decoy.detail, internalNames)}.`
          : `${cleanTerm} plays no role in ${cleanDetail}.`;
      rawBuilt.push({
        question: isTrue ? `${cleanTerm}: ${cleanDetail}.` : falseStatement,
        options: ['True', 'False'],
        correctIndex: isTrue ? 0 : 1,
        correctAnswer: isTrue ? 'True' : 'False',
        explanation: `${isTrue ? 'True' : 'False'} — ${cleanTerm}: ${cleanDetail}.`,
        difficulty,
        type: 'TF',
        questionType: 'true_false',
        topic: c.topicLabel
      });
    } else {
      // MCQ: build plausible distractors from sibling extracted terms; if only 2 sibling terms exist in a micro-doc (e.g. 3 concepts),
      // derive a 3rd contrasting statement without inventing outside claims or padding past real concept count.
      const distractors = Array.from(
        new Set(
          concepts
            .filter((_, idx) => idx !== i)
            .map((other) => cleanSourceAnnouncements(other.term, internalNames).trim())
        )
      ).filter((t) => t && normalizeComparableText(t) !== normalizeComparableText(cleanTerm));

      if (distractors.length === 2) {
        const refConcept = concepts[(i + 1) % concepts.length];
        const contrastTerm = cleanSourceAnnouncements(refConcept?.term || cleanTerm, internalNames).trim();
        if (contrastTerm) {
          distractors.push(`Inverse condition of ${contrastTerm}`);
        }
      }

      if (distractors.length < 3) continue;

      const options = [cleanTerm, distractors[0], distractors[1], distractors[2]];
      rawBuilt.push({
        question: `Which concept corresponds to the following principle: ${cleanDetail}?`,
        options,
        correctAnswer: cleanTerm,
        correctIndex: 0,
        explanation: `${cleanTerm} refers to this concept: ${cleanDetail}.`,
        difficulty,
        type: 'MCQ',
        questionType: 'definition',
        topic: c.topicLabel
      });
    }
  }

  const verified = verifyAndRepairQuizQuestions({
    rawQuestions: rawBuilt,
    questionType,
    difficulty,
    defaultTopic: understanding.resolvedTopic,
    internalSourceNames: internalNames,
    maxCount: questionCount
  });

  const limitationNotice =
    verified.verifiedQuestions.length > 0 && verified.verifiedQuestions.length < questionCount
      ? understanding.limitationReason ||
        `Generated ${verified.verifiedQuestions.length} verified questions supported by the available concepts without inventing unsupported content.`
      : understanding.limitationReason;

  return {
    questions: verified.verifiedQuestions,
    limitationNotice
  };
}
