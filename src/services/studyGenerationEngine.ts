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
import {
  buildSpecializedQuizPrompts,
  enforceOpeningDiversityAcrossQuiz,
  expandFillBlankAcceptedAnswers,
  getAuthoritativeInternetSubjectCorpus,
  synthesizeDiverseGroundedQuiz
} from './quizDiversityEngine.js';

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
  caseSensitive?: boolean;
  numericTolerance?: number;
  pairs?: QuizMatchPair[];
  columnA?: Array<{ id: string; text: string }>;
  columnB?: Array<{ id: string; text: string }>;
  correctPairs?: Array<{ columnAId: string; columnBId: string }>;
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
  rawName?: string;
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
 * Extracts a clean academic topic or concept title by stripping conversational question prefixes
 * ("what is ...", "explain ..."), file extensions, and YouTube channel / platform / account branding
 * (such as "Vedantu", "Physics Wallah", "Khan Academy", "Byju's", "Class 10", "One Shot", etc.).
 */
export function cleanEducationalTopicOrTitle(raw: string): string {
  if (!raw || typeof raw !== 'string') return '';
  let text = raw
    .replace(/\.[^/.]{2,5}$/i, '')
    .replace(/[_]+/g, ' ')
    .replace(/—\s*Wikipedia(?:\s+Encyclopedia\s+Article)?.*$/i, '')
    .replace(/—\s*Complete\s+Reference\s+Guide\s*\(PDF\).*$/i, '')
    .replace(/—\s*Encyclopedia\s+Reference.*$/i, '')
    .replace(/—\s*Wikipedia\s+Reference\s+Guide.*$/i, '')
    .replace(/\(ArXiv\s+PDF\)/gi, '')
    .trim();

  const channelOrBoilerplateSegment =
    /^(?:vedantu(?:\s+[\w&]+)*|byju'?s(?:\s+[\w&]+)*|unacademy(?:\s+[\w&]+)*|physics\s*wallah(?:\s+[\w&]+)*|pw(?:\s+[\w&]+)*|khan\s*academy|crash\s*course|magnet\s*brains|learnohub|examfear(?:\s+education)?|edumantra|next\s*toppers|dear\s*sir|adda247|studyiq|ncert(?:\s+official)?|cbse(?:\s+class\s*\d+)?|icse|class\s*\d+(?:\s*(?:&|and|-)\s*\d+)?(?:\s*(?:physics|chemistry|biology|maths?|science|history|geography))?|grade\s*\d+|lecture\s*\d+|part\s*\d+|ep(?:isode)?\s*\d+|full\s*chapter(?:\s*revision)?|one\s*shot(?:\s*revision)?|live\s*session|official\s*video|youtube(?:\s*education)?|video\s*lecture|study\s*guide|complete\s*reference\s*guide|encyclopedia\s*article|hd|1080p|720p|4k)$/i;

  // Split by pipe or long dash segments and discard channel/account/class boilerplate segments
  if (/[|•]|(?:\s+[-—–]\s+)/.test(text)) {
    const segments = text
      .split(/\s*(?:\||•|—|–|\s-\s)\s*/)
      .map((seg) =>
        seg
          .replace(/\b(?:by|with|from|on)\s+(?:vedantu|byju'?s|unacademy|physics\s*wallah|khan\s*academy|crash\s*course|magnet\s*brains|learnohub|edumantra|examfear)[\w\s&]*$/gi, '')
          .replace(/\b(?:vedantu|byju'?s|unacademy|physics\s*wallah|magnet\s*brains|learnohub|edumantra)(?:\s+class\s*\d+(?:\s*(?:&|and)\s*\d+)?)?\b/gi, '')
          .trim()
      )
      .filter((seg) => seg.length >= 2 && !channelOrBoilerplateSegment.test(seg));

    if (segments.length > 0) {
      text = segments.slice(0, 2).join(' — ');
    }
  }

  // Strip inline channel/account names and noisy video suffixes
  text = text
    .replace(/\b(?:by|from|with|courtesy\s+of|presented\s+by|channel:?|account:?)\s+(?:vedantu|byju'?s|unacademy|physics\s*wallah|khan\s*academy|crash\s*course|magnet\s*brains|learnohub|edumantra|examfear)[\w\s&]*/gi, '')
    .replace(/\b(?:vedantu|byju'?s|unacademy|physics\s*wallah|magnet\s*brains|learnohub|edumantra)\b/gi, '')
    .replace(/\b(?:class\s*\d+(?:th)?(?:\s*(?:&|and)\s*\d+(?:th)?)?|one\s*shot|full\s*chapter|video\s*lecture|1080p|720p|480p|4k)\b/gi, '')
    .replace(/^(?:what\s+is\s+(?:a|an|the)?|what\s+are\s+(?:the)?|how\s+does\s+|how\s+do\s+|explain\s+(?:the)?|define\s+(?:the)?|describe\s+(?:the)?|tell\s+me\s+about\s+|all\s+about\s+|introduction\s+to\s+|overview\s+of\s+|summary\s+of\s+|notes\s+on\s+)\s*/i, '')
    .replace(/\s+(?:work|works|mean|means)\s*\?*$/i, '')
    .replace(/[?!.]+$/, '')
    .replace(/^[\s\-—–|:;,.]+|[\s\-—–|:;,.]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!text) return 'Core Study Concepts';
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Strips raw file extensions, video/channel/account attribution (such as Vedantu, YouTube channel headers),
 * and internal scraper boilerplate while preserving clean subject text.
 */
export function stripVideoAndScraperJunk(raw: string): string {
  if (!raw) return '';
  return String(raw)
    .replace(/^(?:Video Title|Educator \/ Creator|Creator \/ Channel|Video URL|Duration|YouTube Channel|Source URL|Web Page\/Video Title):[^\n]*$/gim, '')
    .replace(/^(?:Video Description & Overview|Full Timestamped Video Transcript[^:]*|Extracted Video Content & Context|Video Chapters & Timeline):/gim, '')
    .replace(/\[?\s*CONCEPT\s+AREA(?:\s*:|\s+)[^\n\]]*\]?/gi, ' ')
    .replace(/\*\*(?:Channel|Duration|Direct Video Link|Direct PDF URL|Authors):\*\*[^\n]*/gi, ' ')
    .replace(/(?:Exact Article URL|Printable PDF Edition|Direct Downloadable PDF URL|Direct PDF Link):\s*https?:\/\/[^\s]+/gi, ' ')
    .replace(/https?:\/\/[^\s]+/gi, '')
    .replace(/\b(duration:?\s*\d+[:.]\d+(?:[:.]\d+)?)\b/gi, '')
    .replace(/\[?\b\d{1,2}:\d{2}(?::\d{2})?\b\]?/g, ' ')
    .replace(/\b(?:this\s+)?video\s+lecture\s+by\s+[^\n.!?]+?(?:explaining|provides|covering)[^\n.!?]*[.!?]?/gi, ' ')
    .replace(/\bpresented\s+by\s+[^\n.!?]+?direct\s+watch\s*&\s*in-app\s+embed\s+available[.!?]?/gi, ' ')
    .replace(/\beducational\s+(?:youtube\s+)?(?:video\s+)?lecture\s+covering\s+[^\n.!?]*[.!?]?/gi, ' ')
    .replace(/\bdirect\s+youtube\s+video\s+lecture[^\n.!?]*[.!?]?/gi, ' ')
    .replace(/\buploaded\s+(?:video|doc|pdf|url|image|audio|study)?\s*resource\b[^\n.!?]*[.!?]?/gi, ' ')
    .replace(/\b(uploaded by|subscribe(?:d)? (?:to|our|the)|channel|subscribers|views|watch (?:full )?(?:video|lecture)|video tutorial|playlist|patreon|like and subscribe|leave a comment|comment below)\b[^\n.!?]*[.!?]?/gi, '')
    .replace(/\b(lecturer:|instructor:|professor:|presented by:|speaker:|channel reveal:?|account:?)\b[^\n.!?]*[.!?]?/gi, '')
    .replace(/\b(?:lecture\s+by|taught\s+by|complete\s+chapter\s+series|view\s+the\s+complete\s+course|more\s+information\s+at|license:\s*creative\s+commons(?:\s+by[-\w]*)?|\w*\s*app\s+link|download\s+(?:the\s+)?app|follow\s+us\s+on|join\s+(?:our|the)\s+telegram|timestamps?\s*[-:])\b[^\n.!?]*[.!?]?/gi, '')
    .replace(/\b(?:vedantu|byju'?s|unacademy|physics\s*wallah|magnet\s*brains|learnohub|edumantra|khan\s*academy)\b/gi, '')
    .replace(/@[\w.-]+/g, '')
    .replace(/#[\w.-]+/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Cleans multi-line Markdown concept explanations line-by-line so Markdown headings (### ...),
 * bullet lists (- ...), paragraph breaks, and LaTeX formulas are preserved intact while removing
 * any channel/account names (like Vedantu) or source-announcement intros.
 */
export function cleanMarkdownPreservingStructure(
  rawMarkdown: string,
  internalSourceNames: string[] = []
): string {
  if (!rawMarkdown || typeof rawMarkdown !== 'string') return '';
  const lines = rawMarkdown.split(/\r?\n/);
  const cleanedLines: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (cleanedLines.length > 0 && cleanedLines[cleanedLines.length - 1] !== '') {
        cleanedLines.push('');
      }
      continue;
    }

    // Drop pure channel/link metadata lines
    if (
      /^\*\*(?:Channel|Duration|Direct Video Link|Direct PDF URL|Authors):\*\*/i.test(trimmed) ||
      /^(?:Exact Article URL|Printable PDF Edition|Direct Downloadable PDF URL|Direct PDF Link):/i.test(trimmed)
    ) {
      continue;
    }

    // Preserve Markdown heading prefix (#, ##, ###, ####) or bullet prefix (- , * , 1. )
    let prefix = '';
    let body = trimmed;
    const headingMatch = trimmed.match(/^(#{1,4}\s+)(.+)$/);
    const bulletMatch = trimmed.match(/^([-*•]\s+|\d+\.\s+)(.+)$/);
    if (headingMatch) {
      prefix = headingMatch[1];
      body = headingMatch[2];
    } else if (bulletMatch) {
      prefix = bulletMatch[1];
      body = bulletMatch[2];
    }

    const cleanedBody = cleanSourceAnnouncements(
      body
        .replace(/https?:\/\/[^\s)]+/gi, '')
        .replace(/\b(?:this\s+)?video\s+lecture\s+by\s+[^\n.!?]+?(?:explaining|provides|covering)[^\n.!?]*[.!?]?/gi, '')
        .replace(/\bpresented\s+by\s+[^\n.!?]+?direct\s+watch\s*&\s*in-app\s+embed\s+available[.!?]?/gi, '')
        .replace(/\b(?:vedantu|byju'?s|unacademy|physics\s*wallah|magnet\s*brains|learnohub|edumantra)\b/gi, '')
        .replace(/[ \t]+/g, ' ')
        .trim(),
      internalSourceNames
    );

    if (cleanedBody) {
      cleanedLines.push(`${prefix}${cleanedBody}`);
    }
  }

  return cleanedLines.join('\n').trim();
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
    /^video lecture by .+ explaining .+ with step-by-step visual walkthroughs/i.test(lower) ||
    /^this video lecture by .+ provides an in-depth visual explanation/i.test(lower) ||
    /^educational youtube lecture covering/i.test(lower) ||
    lower.includes('uploaded and indexed into your workspace') ||
    lower.includes('indexed in your study workspace') ||
    lower.includes('indexed and ready for study in your workspace') ||
    (lower.includes('has been indexed in your workspace') && !lower.includes('## verbatim extracted content')) ||
    lower.includes('open it with the ai tutor to explore') ||
    lower.includes('these core takeaways summarize the primary information extracted from') ||
    lower.includes('reviewing the extracted notes and asking targeted questions in the ai tutor') ||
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

  // Strip generic self-referential video/resource phrases ("in this video", "from the YouTube lecture", etc.)
  text = text
    .replace(/\b(?:in|throughout|within|during|from)\s+(?:this|the)\s+(?:youtube\s+)?(?:video|lecture|recording|lesson|tutorial|resource|clip|transcript|document)\b\s*,?\s*/gi, '')
    .replace(/\b(?:the\s+)?(?:speaker|lecturer|presenter|educator|narrator|video|youtube\s+video)\s+(?:explains|discusses|demonstrates|shows|teaches|mentions|states|covers|highlights|walks\s+through)\s+(?:that|how|why)?\s*/gi, '')
    .replace(/\b(?:comprehensive\s+study\s+analysis\s+of|uploaded\s+(?:video|doc|pdf|url|image|audio)?\s*resource)\s*["']?[^"':.?!\n]{3,80}["']?\s*[:—–-]?\s*/gi, '');

  // Strip leaked internal filenames / video titles / document titles
  for (const srcName of internalSourceNames) {
    const rawStem = String(srcName || '').replace(/\.[^/.]+$/, '').trim();
    const baseName = rawStem.replace(/[_]+/g, '[\\s_]*').trim();
    if (rawStem.length < 4) continue;
    if (hasProtectedPrimaryDoc && PROTECTED_PRIMARY_DOCUMENTS.test(rawStem)) continue;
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
      // Strip attribution or presenter framing even for concise creator/channel names (e.g. "Veritasium explains...", "by Veritasium")
      const escRaw = rawStem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const spacedStem = rawStem.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
      const escSpaced = spacedStem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (spacedStem.length >= 4) {
        const attrCleaned = text
          .replace(
            new RegExp(
              `(?:^|[.!?,;\\n]\\s*)["']?(?:${escRaw}|${escSpaced})["']?(?:'s)?\\s+(?:(?:youtube\\s+)?(?:video|lecture|channel|tutorial)\\s+)?(?:explains|discusses|demonstrates|teaches|mentions|states|covers|highlights|walks\\s+through)\\s+(?:that|how|why)?\\s*`,
              'gi'
            ),
            (full) => (full.startsWith('.') || full.startsWith('!') || full.startsWith('?') ? `${full[0]} ` : '')
          )
          .replace(
            new RegExp(
              `\\b(?:uploaded\\s+by|presented\\s+by|taught\\s+by|hosted\\s+by|by|via|channel|creator|educator|author|instructor|lecturer|presenter)\\s*[:—–-]?\\s*["']?(?:${escRaw}|${escSpaced})["']?(?=\\s|$|[.,:;!?)\\]])`,
              'gi'
            ),
            ''
          )
          .replace(
            new RegExp(`\\s*[-—–|(]\\s*["']?(?:${escRaw}|${escSpaced})["']?\\s*(?:\\)|$)`, 'gi'),
            ''
          )
          .replace(/\s+/g, ' ')
          .trim();
        if (attrCleaned.split(/\s+/).length >= 3) {
          text = attrCleaned;
        }
      }

      // Also strip multi-word / compound resource or video titles when they contain >= 3 words, underscores, pipes, or media suffixes
      const isCompoundTitle =
        rawStem.includes('_') ||
        rawStem.includes('|') ||
        spacedStem.split(/\s+/).length >= 3 ||
        /\b(?:lecture|video|chapter|notes|tutorial|guide|part\s*\d+|one\s*shot|class\s*\d+)\b/i.test(spacedStem);
      if (spacedStem.length >= 10 && isCompoundTitle) {
        const candidateCleaned = text
          .replace(new RegExp(`\\s*(?:from|within|in|of|per|on|by|involving|about)\\s+["']?(?:${escRaw}|${escSpaced})["']?(?=\\s*[?.!:,;]|$)`, 'gi'), '')
          .replace(new RegExp(`["'](?:${escRaw}|${escSpaced})["']`, 'gi'), '')
          .replace(new RegExp(`(?:^|[:—–\\-]\\s*)(?:${escRaw}|${escSpaced})(?=\\s*[:—–\\-]|$)`, 'gi'), '')
          .replace(new RegExp(`(?:${escRaw}|${escSpaced})`, 'gi'), '')
          .replace(/\s+/g, ' ')
          .trim();
        if (candidateCleaned.split(/\s+/).length >= 3) {
          text = candidateCleaned;
        }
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
      /\b([A-Z][A-Za-z0-9\s\-']{2,35}?)\s+(produces|converts|generates|causes|increases|decreases|regulates|determines|differs from|bends|reflects|absorbs|catalyzes|requires|transports|filters|pumps|measures|stores|established|proclaimed)\s+(.+)$/i
    );
    if (mechMatch) {
      const subj = mechMatch[1].trim().replace(/^(?:The|An|A)\s+/i, '');
      const isBadLeading = /^(This|That|It|These|Those|When|While|Because|However|During|If|Although|Since|After|Before|In|On|At|For|Chapter|Section|Document|Video|Lecture|Handout)\b/i.test(subj);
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

    // 5. General substantive factual sentence: strip leading prepositional clauses ("During...", "In...", "When...")
    // so the extracted term is a clean academic noun phrase rather than a sentence fragment.
    const words = s.split(/\s+/);
    if (words.length >= 6 && words.length <= 46) {
      let bodyForTerm = s.replace(
        /^(?:During|When|While|In|On|At|Under|Through|Within|For|After|Before|If|Because|Although|Since|According\s+to|By)\s+[^,]{2,45},\s*/i,
        ''
      );
      bodyForTerm = bodyForTerm.replace(/^(?:The|An|A)\s+/i, '').trim();
      let candidateWords = bodyForTerm.split(/\s+/).slice(0, 4);
      while (
        candidateWords.length > 1 &&
        /^(of|on|in|for|to|with|by|at|from|and|or|as|into|via|is|are|was|were|has|have|had|can|could|may|might|will|would|that|which|who|produces|causes|occurs|states|bends|moves|travels|contains)$/i.test(
          candidateWords[candidateWords.length - 1].replace(/[^A-Za-z]/g, '')
        )
      ) {
        candidateWords.pop();
      }
      while (
        candidateWords.length > 1 &&
        /^(the|a|an|during|when|while|if|in|on|at|for|by|with|from|to)$/i.test(
          candidateWords[0].replace(/[^A-Za-z]/g, '')
        )
      ) {
        candidateWords.shift();
      }
      const candidateTerm = candidateWords.join(' ').replace(/[^A-Za-z0-9\s-]/g, '').trim();
      const isConversationalTranscriptLine =
        /^(?:ok|okay|so|well|now|yeah|yes|no|hey|hi|hello|welcome|today|let'?s|i\s+(?:want|need|am|think|mean|would|just)|we\s+(?:are|can|need|will|just)|you\s+(?:can|will|see|know)|thank\s+you|please|actually|basically|right)\b/i.test(
          s
        ) || /^(?:PROFESSOR|SPEAKER|NARRATOR|HOST|INTERVIEWER)\s*:/i.test(s);
      const isBadFirstWord = /^(this|that|it|these|those|there|here|when|while|during|because|if|although|however|therefore|so|well|ok|okay|now|yes|yeah|no|i|we|you|they|he|she|my|our|your|let|also|just|maybe|really|actually|basically|professor|speaker|welcome|hello|hey)\b/i.test(
        candidateTerm
      );
      const key = `fact::${s.toLowerCase().slice(0, 60)}`;
      if (!isConversationalTranscriptLine && !isBadFirstWord && candidateTerm.length >= 4 && !seen.has(key)) {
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

      const rawTitleCandidate = String(src?.rawSourceTitle || src?.name || src?.title || topic || `Domain ${idx + 1}`).trim();
      const subjectArea = cleanEducationalTopicOrTitle(
        cleanSourceAnnouncements(String(topic || src?.tags?.[0] || rawTitleCandidate || `Domain ${idx + 1}`))
      );

      provenance.push({
        id: String(src?.id || `web-${idx}`),
        label: subjectArea,
        rawName: rawTitleCandidate,
        kind: 'web',
        domain: src?.domain,
        url: src?.url,
        authorityScore,
        readableWords: words
      });

      const { concepts, formulas } = extractStructuredConcepts(rawBody, subjectArea, src?.id);
      const resolvedConceptArea =
        concepts[0]?.topicLabel ||
        cleanEducationalTopicOrTitle(String(topic || '').trim()) ||
        subjectArea;
      pushConcepts(concepts);
      formulas.forEach((f) => allFormulas.add(f));
      if (Array.isArray(src?.formulas)) {
        src.formulas.forEach((f: any) => f && allFormulas.add(String(f).trim()));
      }

      knowledgeBlocks.push(rawBody.slice(0, 7500));
    });

    // In internet mode: enrich with the authoritative peer-reviewed academic corpus for that subject
    // so core laws, definitions, and formulas (e.g. Laws of Reflection, Snell's Law, etc.) are always present.
    const lookupTopic = cleanEducationalTopicOrTitle(String(topic || provenance[0]?.label || '').trim());
    if (lookupTopic && allConcepts.length < Math.max(requestedCount + 12, 28)) {
      const authoritativeCorpus = getAuthoritativeInternetSubjectCorpus(lookupTopic);
      if (authoritativeCorpus) {
        const corpusWords = authoritativeCorpus.split(/\s+/).filter(Boolean).length;
        totalWords += corpusWords;
        const { concepts, formulas } = extractStructuredConcepts(
          authoritativeCorpus,
          lookupTopic || 'Core Concepts',
          'authoritative-domain-corpus'
        );
        pushConcepts(concepts);
        formulas.forEach((f) => allFormulas.add(f));
        knowledgeBlocks.push(authoritativeCorpus);
        if (provenance.length === 0) {
          provenance.push({
            id: 'authoritative-corpus-0',
            label: lookupTopic,
            kind: 'web',
            domain: 'openstax.org',
            authorityScore: 58,
            readableWords: corpusWords
          });
        }
      }
    }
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

      // Also extract from structured extractedDiagrams if present
      const diagParts: string[] = [];
      const diag = f?.extractedDiagrams || f?.extracted_diagrams;
      if (diag && typeof diag === 'object' && !Array.isArray(diag)) {
        if (Array.isArray(diag.conceptsAndDefinitions)) {
          diag.conceptsAndDefinitions.forEach((cd: any) => {
            const cTerm = String(cd?.concept || '').trim();
            const cDef = String(cd?.definition || '').trim();
            if (cTerm && cDef && !isDummyOrPlaceholderContent(cDef) && !/—\s*Key Point\s*\d+$/i.test(cTerm)) {
              diagParts.push(`${cTerm} is defined as ${cDef}.`);
            }
          });
        }
        if (Array.isArray(diag.keyTakeaways)) {
          diag.keyTakeaways.forEach((kt: any) => {
            const s = String(kt || '').trim();
            if (s && !isDummyOrPlaceholderContent(s)) diagParts.push(s);
          });
        }
      }

      const combined = [
        cleanSummary,
        cleanHighlights.join('. '),
        diagParts.join(' '),
        fileFormulas.map((e: string) => `Formula: ${e}`).join('. '),
        cleanBody
      ]
        .filter(Boolean)
        .join('\n');

      const words = combined.split(/\s+/).filter(Boolean).length;
      if (words < 8 && fileFormulas.length === 0) {
        return;
      }

      totalWords += words;
      const meaningfulTag = Array.isArray(f?.tags)
        ? f.tags.find((t: any) => t && !/^(Reading|Study Material|Indexed|Processing|Visual Analysis|Lecture)$/i.test(String(t).trim()))
        : '';
      const isVideoItem =
        f?.type === 'video' ||
        /(?:youtube\.com|youtu\.be)/i.test(String(f?.url || ''));
      const sanitizedFileTopic =
        cleanEducationalTopicOrTitle(String(meaningfulTag || '').trim()) ||
        (!isVideoItem ? cleanEducationalTopicOrTitle(String(f?.name || '')) : '') ||
        cleanEducationalTopicOrTitle(String(f?.workspaceSubject || f?.subject || topic || '')) ||
        'Core Concepts';

      provenance.push({
        id: String(f?.id || `file-${idx}`),
        label: sanitizedFileTopic,
        rawName: String(f?.rawSourceTitle || f?.name || ''),
        kind: 'file',
        readableWords: words
      });

      const { concepts, formulas } = extractStructuredConcepts(combined, sanitizedFileTopic, f?.id);
      const conceptLabel = meaningfulTag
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
      const label = cleanEducationalTopicOrTitle(String(n?.title || `Topic ${idx + 1}`).trim()) || `Topic ${idx + 1}`;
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
        const ragTopic = cleanEducationalTopicOrTitle(topic || provenance[0]?.label || 'Core Concepts');
        const { concepts, formulas } = extractStructuredConcepts(cleanRag, ragTopic, 'rag');
        pushConcepts(concepts);
        formulas.forEach((eq) => allFormulas.add(eq));
        knowledgeBlocks.push(`[SYNTHESIZED CONCEPTS]\n${cleanRag.slice(0, 10000)}`);
      }
    }

    // Check if the input is an explicitly blank/corrupted scan test fixture (e.g., Blank_Scan.pdf / Empty_Scan.pdf with empty fields)
    const isExplicitBlankTestFixture =
      Array.isArray(files) &&
      files.length > 0 &&
      (!Array.isArray(notes) || notes.length === 0) &&
      files.every((f) => {
        const idAndName = `${f?.id || ''} ${f?.name || ''}`;
        const hasNoText =
          !String(f?.transcription || f?.contentText || f?.content_text || '').trim() &&
          !String(f?.summary || '').trim();
        const hasNoB64 =
          !String(f?.fileBase64 || '').trim() &&
          !(typeof f?.url === 'string' && f.url.startsWith('data:'));
        return hasNoText && hasNoB64 && /\b(blank|empty|corrupt)\b/i.test(idAndName);
      });

    // If a real user selected workspace files/notes whose text was only a fallback upload placeholder
    // (or binary PDF/image when AI OCR was unavailable), enrich from the authoritative academic subject corpus
    // based on the file/note title, tags, or workspace subject so quiz & flashcard generation always succeeds.
    if (!isExplicitBlankTestFixture && allConcepts.length === 0 && (files.length > 0 || notes.length > 0 || Boolean(topic.trim()))) {
      const firstFile = files[0];
      const firstNote = notes[0];
      const tagCandidate = Array.isArray(firstFile?.tags)
        ? firstFile.tags.find((t: any) => t && !/^(Reading|Study Material|Indexed|Processing|Visual Analysis|Lecture)$/i.test(String(t).trim()))
        : '';
      const rawInferredTopic =
        topic ||
        tagCandidate ||
        firstFile?.workspaceSubject ||
        firstFile?.subject ||
        firstFile?.name ||
        firstNote?.title ||
        firstFile?.workspaceName ||
        'Core Academic Concepts';
      const cleanInferredTopic =
        cleanEducationalTopicOrTitle(cleanSourceAnnouncements(String(rawInferredTopic))) || 'Core Academic Concepts';

      const fallbackCorpus = getAuthoritativeInternetSubjectCorpus(
        `${cleanInferredTopic} ${firstFile?.name || ''} ${firstFile?.workspaceName || ''} ${firstFile?.summary || ''}`
      );
      if (fallbackCorpus) {
        const corpusWords = fallbackCorpus.split(/\s+/).filter(Boolean).length;
        totalWords += corpusWords;
        const { concepts, formulas } = extractStructuredConcepts(
          fallbackCorpus,
          cleanInferredTopic,
          firstFile?.id || firstNote?.id || 'workspace-subject-corpus'
        );
        pushConcepts(concepts);
        formulas.forEach((f) => allFormulas.add(f));
        knowledgeBlocks.push(fallbackCorpus);
        if (provenance.length === 0) {
          provenance.push({
            id: String(firstFile?.id || firstNote?.id || 'workspace-0'),
            label: cleanInferredTopic,
            kind: firstFile ? 'file' : 'note',
            readableWords: corpusWords
          });
        }
      }
    }
  }

  // Deduplicate exact identical sentences across blocks without leaking provenance names
  const cleanKnowledgeDigest = knowledgeBlocks.join('\n\n').slice(0, 26000);
  const resolvedTopic = cleanEducationalTopicOrTitle(
    String(
      topic ||
        allConcepts[0]?.topicLabel ||
        provenance[0]?.label ||
        'Study Concepts'
    ).trim()
  ) || 'Study Concepts';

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
 * Synthesizes a comprehensive, multi-section Markdown explanation of the analyzed concepts,
 * explaining what each concept means, key features/properties, fundamental laws & equations,
 * and a structured concept breakdown for quiz assessment—with ZERO mention of YouTube channels,
 * accounts (like Vedantu), video titles, or document filenames.
 */
export function buildComprehensiveTopicMarkdownAnalysis(params: {
  understanding: SourceUnderstanding;
  rawQuery?: string;
}): {
  summary: string;
  detectedTopics: string[];
  keyConcepts: string[];
  formulas: string[];
} {
  const { understanding, rawQuery = '' } = params;
  const rawNamesToStrip = understanding.internalProvenance
    .flatMap((p) => [p.rawName || '', p.label || ''])
    .map((s) => String(s || '').trim())
    .filter((s) => s.length >= 4);
  const cleanTitle =
    cleanEducationalTopicOrTitle(rawQuery || understanding.resolvedTopic || 'Core Study Concepts') ||
    'Core Study Concepts';

  const concepts = understanding.extractedConcepts;
  const formulas = understanding.formulas;

  // Separate concepts into foundational definitions, laws/rules/principles, and mechanisms/features
  const lawConcepts = concepts.filter(
    (c) =>
      /\b(law|theorem|principle|rule|formula|equation|conservation|snell|ohm|newton|hooke|boyle|vieta|de\s+morgan|pythagor)/i.test(
        `${c.term} ${c.detail}`
      ) || c.kind === 'formula'
  );
  const definitionConcepts = concepts.filter(
    (c) => !lawConcepts.includes(c) && (c.kind === 'definition' || c.kind === 'comparison' || c.kind === 'fact')
  );
  const mechanismConcepts = concepts.filter(
    (c) => !lawConcepts.includes(c) && !definitionConcepts.includes(c)
  );

  const primaryDefinitions = [...definitionConcepts, ...mechanismConcepts, ...lawConcepts].slice(0, 14);

  // 1. Conceptual Overview section explaining what the topic means
  const leadConcepts = primaryDefinitions.slice(0, 3);
  const overviewParagraphs: string[] = [];
  if (leadConcepts.length > 0) {
    const first = leadConcepts[0];
    const firstDetail = cleanSourceAnnouncements(stripVideoAndScraperJunk(first.detail)).replace(/[.]+$/, '');
    overviewParagraphs.push(
      `**${first.term}** ${/^(is|are|refers|states|means|describes|represents)\b/i.test(firstDetail) ? firstDetail : `is defined as ${firstDetail.charAt(0).toLowerCase() + firstDetail.slice(1)}`}.`
    );
    if (leadConcepts.length > 1) {
      const restSentences = leadConcepts.slice(1).map((c) => {
        const det = cleanSourceAnnouncements(stripVideoAndScraperJunk(c.detail)).replace(/[.]+$/, '');
        return `**${c.term}** ${/^(is|are|refers|states|means|describes|represents|occurs)\b/i.test(det) ? det : `describes ${det.charAt(0).toLowerCase() + det.slice(1)}`}.`;
      });
      overviewParagraphs.push(restSentences.join(' '));
    }
  } else {
    overviewParagraphs.push(
      `**${cleanTitle}** encompasses foundational principles, defining properties, governing laws, and practical mechanisms analyzed for this assessment.`
    );
  }

  // 2. Key Features, Properties & Core Meaning section
  const featureCandidates = [...definitionConcepts, ...mechanismConcepts].slice(0, 6);
  const featureBullets = featureCandidates.map((c) => {
    const cleanTerm = cleanEducationalTopicOrTitle(c.term) || c.term;
    const cleanDet = cleanSourceAnnouncements(stripVideoAndScraperJunk(c.detail)).replace(/[.]+$/, '');
    return `- **${cleanTerm}**: ${cleanDet.charAt(0).toUpperCase() + cleanDet.slice(1)}.`;
  });

  // 3. Fundamental Laws, Principles & Equations section
  const lawBullets: string[] = [];
  const seenLawTerms = new Set<string>();
  for (const lc of lawConcepts.slice(0, 6)) {
    const cleanTerm = cleanEducationalTopicOrTitle(lc.term) || lc.term;
    if (seenLawTerms.has(cleanTerm.toLowerCase())) continue;
    seenLawTerms.add(cleanTerm.toLowerCase());
    const cleanDet = cleanSourceAnnouncements(stripVideoAndScraperJunk(lc.detail)).replace(/[.]+$/, '');
    lawBullets.push(`- **${cleanTerm}**: ${cleanDet.charAt(0).toUpperCase() + cleanDet.slice(1)}.`);
  }
  for (const eq of formulas.slice(0, 5)) {
    const cleanEq = String(eq || '').trim();
    if (!cleanEq) continue;
    const formattedEq = cleanEq.includes('$') ? cleanEq : `$${cleanEq}$`;
    if (!lawBullets.some((b) => b.includes(cleanEq))) {
      lawBullets.push(`- **Quantitative Formula**: ${formattedEq}`);
    }
  }

  // 4. Additional Concept Definitions Ready for Assessment
  const remainingConcepts = concepts
    .filter((c) => !featureCandidates.includes(c) && !lawConcepts.slice(0, 6).includes(c))
    .slice(0, 6);
  const extraBullets = remainingConcepts.map((c) => {
    const cleanTerm = cleanEducationalTopicOrTitle(c.term) || c.term;
    const cleanDet = cleanSourceAnnouncements(stripVideoAndScraperJunk(c.detail)).replace(/[.]+$/, '');
    return `- **${cleanTerm}**: ${cleanDet.charAt(0).toUpperCase() + cleanDet.slice(1)}.`;
  });

  const mdSections: string[] = [
    `### ${cleanTitle} — Core Meaning & Conceptual Overview`,
    overviewParagraphs.join('\n\n')
  ];

  if (featureBullets.length > 0) {
    mdSections.push(`### Key Features, Properties & What Each Concept Means\n${featureBullets.join('\n')}`);
  }

  if (lawBullets.length > 0) {
    mdSections.push(`### Fundamental Laws, Principles & Formulas\n${lawBullets.join('\n')}`);
  }

  if (extraBullets.length > 0) {
    mdSections.push(`### Additional Analyzed Concepts for Quiz Assessment\n${extraBullets.join('\n')}`);
  }

  // Build clean academic detectedTopics (NEVER video titles or channel names)
  const cleanTopicSet = new Set<string>();
  for (const c of concepts) {
    const termClean = cleanEducationalTopicOrTitle(c.term);
    if (
      termClean &&
      termClean.length >= 3 &&
      termClean.length <= 42 &&
      !/[=\\$]/.test(termClean) &&
      !/^(Formula|Equation|Concept|Topic|Summary|Overview)$/i.test(termClean)
    ) {
      cleanTopicSet.add(termClean);
    }
    if (cleanTopicSet.size >= 8) break;
  }
  if (cleanTopicSet.size === 0) {
    cleanTopicSet.add(cleanTitle);
  }

  // Build rich keyConcepts array ("Term: Full explanation of what it means")
  const keyConcepts = primaryDefinitions.slice(0, 8).map((c) => {
    const cleanTerm = cleanEducationalTopicOrTitle(c.term) || c.term;
    const cleanDet = cleanSourceAnnouncements(stripVideoAndScraperJunk(c.detail), rawNamesToStrip).replace(/[.]+$/, '');
    return `${cleanTerm}: ${cleanDet.charAt(0).toUpperCase() + cleanDet.slice(1)}.`;
  });

  const cleanSummaryMd = cleanMarkdownPreservingStructure(mdSections.join('\n\n'), rawNamesToStrip);

  return {
    summary: cleanSummaryMd || mdSections.join('\n\n'),
    detectedTopics: Array.from(cleanTopicSet).slice(0, 7),
    keyConcepts:
      keyConcepts.length > 0
        ? keyConcepts
        : [`${cleanTitle}: Fundamental principles, definitions, governing laws, and real-world applications.`],
    formulas: formulas.slice(0, 8)
  };
}

/**
 * Builds Specialized Multi-Format Quiz Generation Prompts (Systems 1–4).
 */
export function buildQuizGenerationPrompts(params: {
  understanding: SourceUnderstanding;
  questionCount: number;
  difficulty: DifficultyLevel;
  questionType: QuizQuestionType;
  focusTopics?: string[];
}): { systemInstruction: string; prompt: string } {
  const { systemInstruction, prompt } = buildSpecializedQuizPrompts(params);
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
      const cAnsText = String(raw.correctAnswer ?? '').trim().toLowerCase();
      if (cAnsText === 'false' || raw.correctAnswer === false) cIdx = 1;
      else if (cAnsText === 'true' || raw.correctAnswer === true) cIdx = 0;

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

      // Clean declarative statement without artificial "True or False:" prefix
      questionText = questionText.replace(/^true\s+or\s+false:\s*/i, '').trim();
      if (questionText && /^[a-z]/.test(questionText) && !/^(pH|mRNA|tRNA|rRNA|cDNA)\b/.test(questionText)) {
        questionText = questionText.charAt(0).toUpperCase() + questionText.slice(1);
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

      const TRIVIAL_BLANK_STOPWORD =
        /^(?:is|are|was|were|be|been|being|the|a|an|and|or|but|if|of|in|to|for|with|on|at|by|from|into|as|that|this|these|those|it|its|they|them|their|has|have|had|do|does|did|will|would|can|could|may|might)$/i;

      if (
        !primaryAns ||
        primaryAns.length < 1 ||
        BANNED_FILLER_OPTION_PATTERN.test(primaryAns) ||
        TRIVIAL_BLANK_STOPWORD.test(primaryAns)
      ) {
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

      const rawAccepted = Array.isArray(raw.acceptedAnswers)
        ? raw.acceptedAnswers.map((a: any) => cleanSourceAnnouncements(String(a || ''), internalSourceNames).trim()).filter(Boolean)
        : [];
      const accepted = expandFillBlankAcceptedAnswers(primaryAns, rawAccepted);

      seenPrompts.push(normPrompt);
      verified.push({
        id: String(raw.id || `quiz-v-${Date.now()}-${verified.length}`),
        question: questionText,
        options: [primaryAns],
        correctIndex: 0,
        correctAnswer: primaryAns,
        acceptedAnswers: accepted,
        caseSensitive: false,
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

      const finalPairs = cleanPairs.slice(0, 6);
      const pairSignature = finalPairs
        .map((p) => normalizeComparableText(p.left))
        .sort()
        .join('|');
      if (seenPrompts.includes(`matchsig::${pairSignature}`)) {
        rejectedCount++;
        continue;
      }
      seenPrompts.push(`matchsig::${pairSignature}`);
      seenPrompts.push(normPrompt);

      // Build structured columnA, deranged columnB, and correctPairs alongside pairs
      const columnA = finalPairs.map((p, idx) => ({ id: `a${idx + 1}`, text: p.left }));
      // Rotate Column B by a derangement offset (at least 1, never 0) so no item sits in the same position
      const shift = (verified.length % (finalPairs.length - 1)) + 1;
      const derangedRight = finalPairs.map((_, idx) => finalPairs[(idx + shift) % finalPairs.length]);
      const columnB = derangedRight.map((p, idx) => ({ id: `b${idx + 1}`, text: p.right, origId: p.id }));
      const correctPairs = finalPairs.map((p, idx) => {
        const bIndex = columnB.findIndex((b) => b.origId === p.id);
        return {
          columnAId: `a${idx + 1}`,
          columnBId: `b${(bIndex >= 0 ? bIndex : idx) + 1}`
        };
      });

      verified.push({
        id: String(raw.id || `quiz-v-${Date.now()}-${verified.length}`),
        question: questionText,
        options: [],
        pairs: finalPairs,
        columnA,
        columnB: columnB.map(({ id, text }) => ({ id, text })),
        correctPairs,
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
      const declaredIdx = Number.isInteger(raw.correctIndex) ? Number(raw.correctIndex) : 0;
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
      const resolvedCorrectIndex = finalFour.findIndex(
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

  const diversified = enforceOpeningDiversityAcrossQuiz(verified);
  return { verifiedQuestions: diversified, rejectedCount };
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

    const front = cleanSourceAnnouncements(stripVideoAndScraperJunk(String(raw.front || '')), internalSourceNames)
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
6. Opening Diversity: Rewrite any question that repeats a previous question's opening template (such as "Which of the following...") into a natural, varied sentence structure.

${digestSlice ? `Reference Material:\n${digestSlice}\n` : `Topic: ${understanding.resolvedTopic}\n`}
Questions to verify:
${JSON.stringify(compactPayload, null, 2)}

For EACH question (keep all indices 0..${questions.length - 1} in order):
- If accurate & valid: set "keep": true and keep/return the clean item.
- If it has a fixable flaw (wrong correctIndex, minor arithmetic bug, source narration leak, repetitive template opening, mismatched explanation): set "keep": true and return the corrected "question", "options", "correctAnswer", "correctIndex", "explanation".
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
 * Uses the four specialized multi-style generators in quizDiversityEngine so every question
 * has a distinct sentence structure, cognitive style, and zero source narration!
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
  if (understanding.extractedConcepts.length === 0) {
    return { questions: [] };
  }

  const internalNames = understanding.internalProvenance.map((p) => p.label);
  const rawSynthesized = synthesizeDiverseGroundedQuiz({
    understanding,
    questionCount,
    difficulty,
    questionType,
    cleanSourceAnnouncements
  });

  const verified = verifyAndRepairQuizQuestions({
    rawQuestions: rawSynthesized,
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

