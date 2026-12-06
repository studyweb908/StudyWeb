import crypto from 'crypto';
import { createServerGeminiClient, selectModelForWorkload } from './modelConfig.js';
import { generateEmbedding, cosineSimilarity } from '../../knowledge-engine/utils/embeddings.js';
import { getServerGeminiApiKey } from '../../utils/serverEnv.js';
import { toValidUuid, generateUuid } from '../../utils/uuid.js';
import { sanitizeUntrustedDocumentText, isAuthorizedForUser } from '../AITutorContextService.js';

export interface StructuredDocumentChunk {
  id: string;
  userId: string;
  workspaceId: string;
  documentId: string;
  documentName: string;
  pageNumber: number;
  sectionTitle: string;
  chunkIndex: number;
  content: string;
  embedding?: number[] | null;
  createdAt: string;
}

export interface DocumentIngestionRecord {
  id: string;
  userId: string;
  workspaceId: string;
  name: string;
  type: string;
  mimeType?: string;
  fileSizeBytes?: number;
  contentHash: string;
  pageCount: number;
  status: 'queued' | 'processing' | 'indexed' | 'failed';
  errorMessage?: string;
  retryCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface HybridRetrievalMatch {
  chunkId: string;
  documentId: string;
  documentName: string;
  workspaceId: string;
  pageNumber: number;
  sectionTitle: string;
  chunkIndex: number;
  content: string;
  vectorScore: number;
  keywordScore: number;
  combinedScore: number;
  formattedCitation: string;
}

// Authoritative in-memory store strictly partitioned by userId -> workspaceId -> documentId
// Works in tandem with Supabase PostgreSQL + pgvector
const inMemoryDocuments = new Map<string, DocumentIngestionRecord>();
const inMemoryChunksByDocId = new Map<string, StructuredDocumentChunk[]>();

export function computeDocumentContentHash(content: string | Buffer, fileName: string): string {
  const hash = crypto.createHash('sha256');
  hash.update(fileName.trim().toLowerCase());
  hash.update(':');
  hash.update(content);
  return hash.digest('hex');
}

/**
 * Formats a genuine source citation tag from a chunk's metadata:
 * e.g., "[Biology Chapter 3, Page 12]" or "[History Textbook, Section: Causes of the Revolution]"
 */
export function formatDocumentChunkCitation(chunk: {
  documentName: string;
  pageNumber?: number;
  sectionTitle?: string;
}): string {
  const cleanDocName = String(chunk.documentName || 'Study Document')
    .replace(/\.(pdf|docx?|txt|md|pptx?)$/i, '')
    .trim();
  const hasRealSection =
    chunk.sectionTitle &&
    chunk.sectionTitle !== 'General' &&
    chunk.sectionTitle !== 'Section' &&
    chunk.sectionTitle !== 'Extracted Topic';
  const hasRealPage = typeof chunk.pageNumber === 'number' && chunk.pageNumber > 0;

  if (hasRealSection && hasRealPage) {
    return `[${cleanDocName}, Section: ${chunk.sectionTitle}, Page ${chunk.pageNumber}]`;
  }
  if (hasRealPage) {
    return `[${cleanDocName}, Page ${chunk.pageNumber}]`;
  }
  if (hasRealSection) {
    return `[${cleanDocName}, Section: ${chunk.sectionTitle}]`;
  }
  return `[${cleanDocName}]`;
}

/**
 * Semantic section & page-aware document chunker with overlapping windows.
 * Never splits blindly mid-sentence when semantic boundaries are available.
 */
export function semanticChunkDocumentContent(params: {
  rawText: string;
  documentId: string;
  documentName: string;
  userId: string;
  workspaceId: string;
  maxChunkChars?: number;
  overlapChars?: number;
}): StructuredDocumentChunk[] {
  const {
    rawText,
    documentId,
    documentName,
    userId,
    workspaceId,
    maxChunkChars = 900,
    overlapChars = 150
  } = params;

  const { cleanText } = sanitizeUntrustedDocumentText(rawText);
  if (!cleanText) return [];

  // Split by explicit form-feed (\f) or "--- Page X ---" / "[Page X]" markers if present
  const lines = cleanText.split(/\r?\n/);
  let currentPage = 1;
  let currentSection = 'Introduction';

  interface AnnotatedParagraph {
    pageNumber: number;
    sectionTitle: string;
    text: string;
  }

  const paragraphs: AnnotatedParagraph[] = [];
  let activeBuffer: string[] = [];

  const flushParagraph = () => {
    const joined = activeBuffer.join('\n').trim();
    if (joined.length > 0) {
      paragraphs.push({
        pageNumber: currentPage,
        sectionTitle: currentSection,
        text: joined
      });
    }
    activeBuffer = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();

    // Detect form feed or explicit page marker
    const pageMarkerMatch =
      line.match(/^(?:---\s*)?(?:\[?\s*(?:page|pg\.?|slide)\s*(\d+)\s*\]?)(?:\s*---)?$/i) ||
      line.match(/^\f+\s*(?:page\s*(\d+))?/i);

    if (pageMarkerMatch) {
      flushParagraph();
      if (pageMarkerMatch[1]) {
        currentPage = Math.max(1, parseInt(pageMarkerMatch[1], 10));
      } else {
        currentPage += 1;
      }
      continue;
    }

    // Inline page tag e.g. "[Page 8]" at start of line
    const inlinePageMatch = line.match(/^\[?(?:Page|Pg\.?)\s*(\d+)\]?[:\s-]+(.+)$/i);
    if (inlinePageMatch) {
      flushParagraph();
      currentPage = Math.max(1, parseInt(inlinePageMatch[1], 10));
      activeBuffer.push(inlinePageMatch[2].trim());
      continue;
    }

    // Detect section / chapter headings
    const headingMatch =
      line.match(/^#{1,4}\s+(.+)$/) ||
      line.match(/^((?:Chapter|Section|Unit|Module|Part|Lecture)\s+\d+(?:[.:]\d+)?(?:\s*[:\-–—]\s*[^\n]+)?)$/i) ||
      (line.length >= 4 &&
        line.length <= 75 &&
        /^[A-Z][A-Z0-9\s,:–—-]{3,74}$/.test(line) &&
        !/[.;!?]$/.test(line));

    if (headingMatch) {
      flushParagraph();
      currentSection = (headingMatch[1] || line).replace(/^#+\s*/, '').trim().slice(0, 90);
      activeBuffer.push(line);
      continue;
    }

    if (!line) {
      if (activeBuffer.join('\n').length >= 160) {
        flushParagraph();
      }
      continue;
    }

    activeBuffer.push(line);
  }
  flushParagraph();

  // Merge paragraphs into semantic chunks with overlap across long sections
  const chunks: StructuredDocumentChunk[] = [];
  let currentText = '';
  let chunkPage = paragraphs[0]?.pageNumber || 1;
  let chunkSection = paragraphs[0]?.sectionTitle || 'General';
  let chunkIdx = 0;

  const pushChunk = (text: string, page: number, section: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    chunks.push({
      id: generateUuid(),
      userId,
      workspaceId,
      documentId,
      documentName,
      pageNumber: page,
      sectionTitle: section,
      chunkIndex: chunkIdx++,
      content: trimmed,
      createdAt: new Date().toISOString()
    });
  };

  for (const para of paragraphs) {
    // If paragraph itself exceeds maxChunkChars, split at sentence boundaries with overlap
    if (para.text.length > maxChunkChars) {
      if (currentText.trim()) {
        pushChunk(currentText, chunkPage, chunkSection);
        currentText = '';
      }
      const sentences = para.text.match(/[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g) || [para.text];
      let sentenceBuf = '';
      for (const s of sentences) {
        if ((sentenceBuf + ' ' + s).trim().length <= maxChunkChars) {
          sentenceBuf = (sentenceBuf + ' ' + s).trim();
        } else {
          if (sentenceBuf) {
            pushChunk(sentenceBuf, para.pageNumber, para.sectionTitle);
            const overlapTail = sentenceBuf.slice(-overlapChars);
            const firstSpace = overlapTail.indexOf(' ');
            const cleanOverlap = firstSpace > 0 ? overlapTail.slice(firstSpace + 1) : overlapTail;
            sentenceBuf = (cleanOverlap + ' ' + s).trim();
          } else {
            pushChunk(s.slice(0, maxChunkChars), para.pageNumber, para.sectionTitle);
            sentenceBuf = '';
          }
        }
      }
      if (sentenceBuf) {
        currentText = sentenceBuf;
        chunkPage = para.pageNumber;
        chunkSection = para.sectionTitle;
      }
      continue;
    }

    const sectionChanged = para.sectionTitle !== chunkSection && currentText.length >= 25;
    const pageChanged = para.pageNumber !== chunkPage && currentText.length > 0;

    if (
      currentText &&
      (currentText.length + para.text.length + 2 > maxChunkChars || sectionChanged || pageChanged)
    ) {
      pushChunk(currentText, chunkPage, chunkSection);
      // Carry over semantic overlap if within the same section and page
      if (!sectionChanged && !pageChanged && overlapChars > 0 && currentText.length > overlapChars) {
        const tail = currentText.slice(-overlapChars);
        const spaceIdx = tail.indexOf(' ');
        const overlapText = spaceIdx > 0 ? tail.slice(spaceIdx + 1) : tail;
        currentText = `${overlapText}\n${para.text}`;
      } else {
        currentText = para.text;
      }
      chunkPage = para.pageNumber;
      chunkSection = para.sectionTitle;
    } else {
      if (!currentText) {
        chunkPage = para.pageNumber;
        chunkSection = para.sectionTitle;
        currentText = para.text;
      } else {
        currentText = `${currentText}\n\n${para.text}`;
      }
    }
  }

  if (currentText.trim()) {
    pushChunk(currentText, chunkPage, chunkSection);
  }

  return chunks;
}

/**
 * Extracts text from binary buffers (PDF, DOCX, PPTX, TXT, MD, CSV, Images) using
 * native text parsing + Gemini multimodal extraction when binary/scanned content is supplied.
 */
export async function extractDocumentTextFromBufferOrBase64(params: {
  fileName: string;
  mimeType?: string;
  buffer?: Buffer;
  base64Data?: string;
  fallbackText?: string;
}): Promise<{ extractedText: string; pageCount: number; extractionMethod: string }> {
  const { fileName, mimeType = '', buffer, base64Data, fallbackText = '' } = params;
  const lowerName = fileName.toLowerCase();
  const rawBuffer =
    buffer || (base64Data ? Buffer.from(base64Data.replace(/^data:[^;]+;base64,/, ''), 'base64') : null);

  // 1. Plain text / Markdown / CSV
  if (
    mimeType.startsWith('text/') ||
    /\.(txt|md|csv|json|ts|js|py|html)$/i.test(lowerName)
  ) {
    if (rawBuffer && rawBuffer.length > 0) {
      const utf8Text = rawBuffer.toString('utf8').trim();
      if (utf8Text.length > 0) {
        const estimatedPages = Math.max(1, Math.ceil(utf8Text.length / 2400));
        return {
          extractedText: utf8Text,
          pageCount: estimatedPages,
          extractionMethod: 'native_utf8'
        };
      }
    }
  }

  // 2. Multimodal Gemini extraction for PDFs, scanned images, DOCX/PPTX binaries
  const b64 =
    base64Data?.replace(/^data:[^;]+;base64,/, '') ||
    (rawBuffer && rawBuffer.length > 0 && rawBuffer.length <= 18 * 1024 * 1024
      ? rawBuffer.toString('base64')
      : '');

  const isGeminiSupportedMime =
    mimeType === 'application/pdf' ||
    mimeType.startsWith('image/') ||
    lowerName.endsWith('.pdf') ||
    /\.(png|jpe?g|webp)$/i.test(lowerName);

  if (b64 && isGeminiSupportedMime) {
    const ai = createServerGeminiClient();
    if (ai) {
      const resolvedMime =
        mimeType && (mimeType === 'application/pdf' || mimeType.startsWith('image/'))
          ? mimeType
          : lowerName.endsWith('.pdf')
          ? 'application/pdf'
          : 'image/png';
      const routing = selectModelForWorkload('document_extraction');
      try {
        const response = await ai.models.generateContent({
          model: routing.primaryModel,
          contents: [
            {
              inlineData: {
                mimeType: resolvedMime,
                data: b64
              }
            },
            {
              text: `Extract the complete academic text, headings, chapters, formulas (in LaTeX), and tables from this document ("${fileName}"). Preserve page numbers explicitly using "--- Page X ---" markers at the start of each page and preserve all section/chapter headings using "### Heading". Do not summarize or omit passages—transcribe the full educational content accurately.`
            }
          ]
        });

        const extracted = String(response?.text || '').trim();
        if (extracted.length > 20) {
          const pageMatches = extracted.match(/(?:---\s*Page\s*\d+\s*---|\[Page\s*\d+\])/gi);
          const pageCount = pageMatches ? pageMatches.length : Math.max(1, Math.ceil(extracted.length / 2200));
          return {
            extractedText: extracted,
            pageCount,
            extractionMethod: 'gemini_multimodal_ocr'
          };
        }
      } catch (err: any) {
        console.warn('[DocumentRagService] Multimodal extraction notice:', err?.message || err);
      }
    }
  }

  // 3. Printable text stream extraction from PDF/DOCX/XML buffers if Gemini multimodal was not used
  if (rawBuffer && rawBuffer.length > 0) {
    const rawLatin = rawBuffer.toString('utf8');
    // Check for XML text tags in DOCX/PPTX (<w:t>...</w:t> or <a:t>...</a:t>)
    const xmlTagMatches = rawLatin.match(/<(?:w|a):t[^>]*>([^<]+)<\/(?:w|a):t>/g);
    if (xmlTagMatches && xmlTagMatches.length > 3) {
      const xmlText = xmlTagMatches
        .map((m) => m.replace(/<\/?(?:w|a):t[^>]*>/g, ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (xmlText.length > 30) {
        return {
          extractedText: xmlText,
          pageCount: Math.max(1, Math.ceil(xmlText.length / 2400)),
          extractionMethod: 'openxml_text_parser'
        };
      }
    }
  }

  // 4. Fallback to provided content/transcription if non-empty
  const cleanedFallback = String(fallbackText || '').trim();
  if (cleanedFallback.length > 0 && cleanedFallback.toLowerCase() !== fileName.toLowerCase()) {
    const pageMatches = cleanedFallback.match(/\b(?:page|pg\.?)\s*(\d+)\b/gi);
    return {
      extractedText: cleanedFallback,
      pageCount: pageMatches ? pageMatches.length : Math.max(1, Math.ceil(cleanedFallback.length / 2200)),
      extractionMethod: 'supplied_text_content'
    };
  }

  throw new Error(
    `Could not extract readable text from "${fileName}". Ensure the file is a valid PDF, TXT, Markdown, DOCX, or clear scanned image.`
  );
}

/**
 * Ingests a document, splits into semantic page/section-preserving chunks,
 * generates Gemini embeddings (gemini-embedding-2, 768 dims), and persists to
 * Supabase + synchronized memory store.
 */
export async function ingestDocumentForRag(params: {
  documentId?: string;
  userId: string;
  workspaceId: string;
  fileName?: string;
  documentName?: string;
  fileType?: string;
  mimeType?: string;
  fileSizeBytes?: number;
  buffer?: Buffer;
  base64Data?: string;
  rawText?: string;
  rawContent?: string;
  supabase?: any;
  forceReprocess?: boolean;
}): Promise<{
  success: boolean;
  documentId: string;
  status: 'indexed' | 'failed';
  chunkCount: number;
  embeddedChunkCount: number;
  pageCount: number;
  isDuplicate?: boolean;
  chunks: StructuredDocumentChunk[];
  errorMessage?: string;
}> {
  const userId = String(params.userId || 'local-user').trim();
  const workspaceId = String(params.workspaceId || 'general-study').trim();
  const resolvedFileName = String(params.fileName || params.documentName || 'Study Document').trim();
  const resolvedRawText = params.rawText ?? params.rawContent;
  const docId = params.documentId || generateUuid();
  const normDocId = toValidUuid(docId);
  const normWsId = toValidUuid(workspaceId);
  const normUserId = toValidUuid(userId);

  const hashInput =
    params.buffer ||
    (params.base64Data ? Buffer.from(params.base64Data.slice(0, 64000)) : resolvedRawText || resolvedFileName);
  const contentHash = computeDocumentContentHash(hashInput, resolvedFileName);

  // Duplicate upload detection within same user & workspace
  if (!params.forceReprocess) {
    for (const existing of inMemoryDocuments.values()) {
      if (
        existing.userId === userId &&
        existing.workspaceId === workspaceId &&
        existing.contentHash === contentHash &&
        existing.status === 'indexed'
      ) {
        const existingChunks = inMemoryChunksByDocId.get(existing.id) || [];
        if (existingChunks.length > 0) {
          return {
            success: true,
            documentId: existing.id,
            status: 'indexed',
            chunkCount: existingChunks.length,
            embeddedChunkCount: existingChunks.filter((c) => Array.isArray(c.embedding)).length,
            pageCount: existing.pageCount,
            isDuplicate: true,
            chunks: existingChunks
          };
        }
      }
    }
  }

  const record: DocumentIngestionRecord = {
    id: docId,
    userId,
    workspaceId,
    name: resolvedFileName,
    type: params.fileType || 'doc',
    mimeType: params.mimeType,
    fileSizeBytes: params.fileSizeBytes,
    contentHash,
    pageCount: 1,
    status: 'processing',
    retryCount: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  inMemoryDocuments.set(docId, record);

  try {
    const extraction = await extractDocumentTextFromBufferOrBase64({
      fileName: resolvedFileName,
      mimeType: params.mimeType,
      buffer: params.buffer,
      base64Data: params.base64Data,
      fallbackText: resolvedRawText
    });

    record.pageCount = extraction.pageCount;

    const chunks = semanticChunkDocumentContent({
      rawText: extraction.extractedText,
      documentId: docId,
      documentName: resolvedFileName,
      userId,
      workspaceId
    });

    if (chunks.length === 0) {
      throw new Error(`Document "${resolvedFileName}" produced zero readable text chunks.`);
    }

    const apiKey = getServerGeminiApiKey();
    let embeddedCount = 0;

    // Generate embeddings in bounded batches to respect rate limits
    const BATCH_SIZE = 6;
    for (let i = 0; i < chunks.length; i += BATCH_SIZE) {
      const batch = chunks.slice(i, i + BATCH_SIZE);
      await Promise.all(
        batch.map(async (chunk) => {
          if (!apiKey) return;
          const embeddingInput = `Document: ${chunk.documentName} | Section: ${chunk.sectionTitle} | Page ${chunk.pageNumber}\n${chunk.content}`;
          const vec = await generateEmbedding(embeddingInput, apiKey);
          if (vec && vec.length > 0) {
            chunk.embedding = vec;
            embeddedCount++;
          }
        })
      );
    }

    inMemoryChunksByDocId.set(docId, chunks);
    record.status = 'indexed';
    record.updatedAt = new Date().toISOString();
    inMemoryDocuments.set(docId, record);

    // Persist to Supabase if client available
    if (params.supabase) {
      try {
        await params.supabase
          .from('documents')
          .upsert(
            {
              id: normDocId,
              workspace_id: normWsId,
              user_id: normUserId,
              name: params.fileName,
              type: params.fileType || 'doc',
              status: 'indexed'
            },
            { onConflict: 'id' }
          );

        for (const chunk of chunks) {
          const { data: insertedChunk } = await params.supabase
            .from('document_chunks')
            .insert({
              id: toValidUuid(chunk.id),
              document_id: normDocId,
              workspace_id: normWsId,
              user_id: normUserId,
              text: chunk.content,
              topic: chunk.sectionTitle,
              subtopic: chunk.documentName,
              source_type: params.fileType || 'doc',
              page_number: chunk.pageNumber,
              language: 'en'
            })
            .select('id')
            .maybeSingle();

          const dbChunkId = insertedChunk?.id || toValidUuid(chunk.id);
          if (chunk.embedding && chunk.embedding.length > 0) {
            const vectorStr = `[${chunk.embedding.join(',')}]`;
            await params.supabase.from('embeddings').upsert(
              {
                chunk_id: dbChunkId,
                document_id: normDocId,
                workspace_id: normWsId,
                user_id: normUserId,
                vector: vectorStr
              },
              { onConflict: 'chunk_id' }
            );
          }
        }
      } catch (dbErr: any) {
        console.warn('[DocumentRagService] Supabase persistence notice:', dbErr?.message || dbErr);
      }
    }

    return {
      success: true,
      documentId: docId,
      status: 'indexed',
      chunkCount: chunks.length,
      embeddedChunkCount: embeddedCount,
      pageCount: extraction.pageCount,
      chunks
    };
  } catch (err: any) {
    record.status = 'failed';
    record.errorMessage = err?.message || 'Document extraction failed';
    record.updatedAt = new Date().toISOString();
    inMemoryDocuments.set(docId, record);

    if (params.supabase) {
      try {
        await params.supabase
          .from('documents')
          .update({ status: 'failed' })
          .eq('id', normDocId)
          .eq('user_id', normUserId);
      } catch {}
    }

    return {
      success: false,
      documentId: docId,
      status: 'failed',
      chunkCount: 0,
      embeddedChunkCount: 0,
      pageCount: 0,
      chunks: [],
      errorMessage: record.errorMessage
    };
  }
}

/**
 * Computes BM25-style keyword and section/page match score for hybrid retrieval.
 */
function computeKeywordRelevanceScore(
  query: string,
  chunk: {
    content: string;
    documentName: string;
    sectionTitle: string;
    pageNumber: number;
  }
): number {
  const qLower = query.toLowerCase();
  const contentLower = chunk.content.toLowerCase();
  const sectionLower = (chunk.sectionTitle || '').toLowerCase();
  const docNameLower = (chunk.documentName || '').toLowerCase();

  // Check explicit chapter/page references in the query ("second chapter", "chapter 2", "page 12")
  const ordinalToNum: Record<string, number> = {
    first: 1,
    second: 2,
    third: 3,
    fourth: 4,
    fifth: 5,
    sixth: 6,
    seventh: 7,
    eighth: 8,
    ninth: 9,
    tenth: 10
  };

  let structuralBoost = 0;
  const chapWordMatch = qLower.match(/\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)\s+(?:chapter|section|unit|module|part)\b/i);
  const chapNumMatch = qLower.match(/\b(?:chapter|chap\.?|section|unit|module)\s*(\d+)\b/i);
  const targetChapNum = chapWordMatch
    ? ordinalToNum[chapWordMatch[1].toLowerCase()]
    : chapNumMatch
    ? parseInt(chapNumMatch[1], 10)
    : null;

  if (targetChapNum !== null) {
    const chapRegex = new RegExp(`\\b(?:chapter|chap\\.?|section|unit|module)\\s*${targetChapNum}\\b`, 'i');
    if (chapRegex.test(chunk.sectionTitle) || chapRegex.test(chunk.content)) {
      structuralBoost += 0.55;
    }
  }

  const pageMatch = qLower.match(/\b(?:page|pg\.?)\s*(\d+)\b/i);
  if (pageMatch && parseInt(pageMatch[1], 10) === chunk.pageNumber) {
    structuralBoost += 0.6;
  }

  const stopWords = new Set([
    'the', 'and', 'for', 'with', 'that', 'this', 'from', 'what', 'how', 'why', 'when', 'where',
    'who', 'which', 'are', 'was', 'were', 'have', 'has', 'explain', 'tell', 'about', 'according',
    'uploaded', 'textbook', 'document', 'pdf', 'file', 'notes', 'main', 'your', 'my'
  ]);

  const queryTerms = qLower
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !stopWords.has(t));

  if (queryTerms.length === 0) {
    return Math.min(1, structuralBoost);
  }

  let matchedTerms = 0;
  let exactPhraseBonus = 0;
  for (const term of queryTerms) {
    const wordRegex = new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i');
    if (wordRegex.test(contentLower)) {
      matchedTerms += 1;
    } else if (sectionLower.includes(term) || docNameLower.includes(term)) {
      matchedTerms += 0.8;
    }
  }

  if (queryTerms.length >= 2) {
    const bigrams: string[] = [];
    for (let i = 0; i < queryTerms.length - 1; i++) {
      bigrams.push(`${queryTerms[i]} ${queryTerms[i + 1]}`);
    }
    for (const bg of bigrams) {
      if (contentLower.includes(bg) || sectionLower.includes(bg)) {
        exactPhraseBonus += 0.25;
      }
    }
  }

  const lexicalRatio = matchedTerms / queryTerms.length;
  return Math.min(1.0, lexicalRatio * 0.75 + exactPhraseBonus + structuralBoost);
}

/**
 * Executes hybrid semantic (vector cosine similarity) + keyword retrieval
 * strictly scoped to the authenticated user and active workspace.
 */
export async function searchAuthorizedUserDocumentsHybrid(params: {
  query: string;
  userId: string | null | undefined;
  workspaceId: string | null | undefined;
  candidateMaterials?: Array<{
    id?: string;
    name: string;
    type?: string;
    userId?: string;
    workspaceId?: string;
    status?: string;
    summary?: string;
    highlights?: string[];
    formulas?: string[];
    transcription?: string;
    contentText?: string;
    pages?: number;
  }>;
  supabase?: any;
  topK?: number;
  similarityThreshold?: number;
}): Promise<{
  matches: HybridRetrievalMatch[];
  totalChunksSearched: number;
  usedVectorEmbeddings: boolean;
}> {
  const query = String(params.query || '').trim();
  const userId = String(params.userId || 'local-user').trim();
  const workspaceId = String(params.workspaceId || 'general-study').trim();
  const topK = Math.min(20, Math.max(1, params.topK ?? 8));
  const threshold = params.similarityThreshold ?? 0.24;

  const apiKey = getServerGeminiApiKey();
  const queryVector = apiKey && query ? await generateEmbedding(query, apiKey) : null;

  const candidateChunks: StructuredDocumentChunk[] = [];
  const seenChunkKeys = new Set<string>();

  const addChunkIfAuthorized = (chunk: StructuredDocumentChunk) => {
    if (!isAuthorizedForUser(chunk.userId, userId)) return;
    if (
      workspaceId &&
      workspaceId !== 'general-study' &&
      chunk.workspaceId &&
      chunk.workspaceId !== 'general-study' &&
      chunk.workspaceId !== workspaceId &&
      toValidUuid(chunk.workspaceId) !== toValidUuid(workspaceId)
    ) {
      return;
    }
    const dedupeKey = `${chunk.documentName}:${chunk.pageNumber}:${chunk.content.slice(0, 120)}`;
    if (seenChunkKeys.has(dedupeKey)) return;
    seenChunkKeys.add(dedupeKey);
    candidateChunks.push(chunk);
  };

  // 1. Collect chunks from inMemoryChunksByDocId for this user & workspace
  for (const [docId, docRecord] of inMemoryDocuments.entries()) {
    if (!isAuthorizedForUser(docRecord.userId, userId)) continue;
    if (
      workspaceId !== 'general-study' &&
      docRecord.workspaceId !== workspaceId &&
      toValidUuid(docRecord.workspaceId) !== toValidUuid(workspaceId)
    ) {
      continue;
    }
    if (docRecord.status !== 'indexed') continue;
    const chunks = inMemoryChunksByDocId.get(docId) || [];
    for (const c of chunks) {
      addChunkIfAuthorized(c);
    }
  }

  // 2. Also chunk any inline candidateMaterials supplied in the current workspace/turn
  if (Array.isArray(params.candidateMaterials)) {
    for (const mat of params.candidateMaterials) {
      if (!mat || !isAuthorizedForUser(mat.userId, userId)) continue;
      if (mat.status === 'processing' || mat.status === 'failed' || mat.status === 'corrupted') {
        continue;
      }
      const combinedText = [
        mat.summary ? `Summary:\n${mat.summary}` : '',
        Array.isArray(mat.highlights) && mat.highlights.length > 0
          ? `Key Points:\n${mat.highlights.join('\n')}`
          : '',
        Array.isArray(mat.formulas) && mat.formulas.length > 0
          ? `Formulas:\n${mat.formulas.join('\n')}`
          : '',
        mat.transcription || mat.contentText || ''
      ]
        .filter(Boolean)
        .join('\n\n')
        .trim();

      if (!combinedText) continue;

      const dynamicChunks = semanticChunkDocumentContent({
        rawText: combinedText,
        documentId: String(mat.id || `mat-${mat.name}`),
        documentName: mat.name || 'Study Document',
        userId,
        workspaceId: String(mat.workspaceId || workspaceId)
      });

      for (const dc of dynamicChunks) {
        addChunkIfAuthorized(dc);
      }
    }
  }

  // 3. Query Supabase vector RPC / document_chunks if authenticated
  if (params.supabase && userId && userId !== 'local-user' && userId !== 'guest') {
    const normWsId = workspaceId !== 'general-study' ? toValidUuid(workspaceId) : null;
    const normUserId = toValidUuid(userId);

    if (queryVector && queryVector.length > 0) {
      try {
        const vectorStr = `[${queryVector.join(',')}]`;
        const { data: rpcMatches, error: rpcErr } = await params.supabase.rpc('match_documents', {
          query_embedding: vectorStr,
          match_count: topK,
          p_workspace_id: normWsId,
          p_user_id: normUserId
        });
        if (!rpcErr && Array.isArray(rpcMatches)) {
          for (const row of rpcMatches) {
            addChunkIfAuthorized({
              id: String(row.chunk_id || row.id || generateUuid()),
              userId,
              workspaceId,
              documentId: String(row.document_id || ''),
              documentName: String(row.subtopic || row.document_name || 'Workspace Document'),
              pageNumber: Number(row.page_number) || 1,
              sectionTitle: String(row.topic || 'Section'),
              chunkIndex: 0,
              content: String(row.text || ''),
              createdAt: new Date().toISOString()
            });
          }
        }
      } catch {}
    }
  }

  if (candidateChunks.length === 0) {
    return {
      matches: [],
      totalChunksSearched: 0,
      usedVectorEmbeddings: Boolean(queryVector)
    };
  }

  // 4. Score every candidate chunk using hybrid vector similarity + keyword/structural relevance
  let usedVectors = false;
  const scored: HybridRetrievalMatch[] = [];

  for (const chunk of candidateChunks) {
    const kwScore = computeKeywordRelevanceScore(query, chunk);
    let vecScore = 0;

    if (queryVector && Array.isArray(chunk.embedding) && chunk.embedding.length > 0) {
      vecScore = Math.max(0, cosineSimilarity(queryVector, chunk.embedding));
      usedVectors = true;
    }

    const combinedScore =
      vecScore > 0 ? vecScore * 0.65 + kwScore * 0.35 : kwScore;

    if (combinedScore >= threshold || kwScore >= 0.3) {
      scored.push({
        chunkId: chunk.id,
        documentId: chunk.documentId,
        documentName: chunk.documentName,
        workspaceId: chunk.workspaceId,
        pageNumber: chunk.pageNumber,
        sectionTitle: chunk.sectionTitle,
        chunkIndex: chunk.chunkIndex,
        content: chunk.content,
        vectorScore: Number(vecScore.toFixed(4)),
        keywordScore: Number(kwScore.toFixed(4)),
        combinedScore: Number(combinedScore.toFixed(4)),
        formattedCitation: formatDocumentChunkCitation(chunk)
      });
    }
  }

  scored.sort((a, b) => b.combinedScore - a.combinedScore);

  return {
    matches: scored.slice(0, topK),
    totalChunksSearched: candidateChunks.length,
    usedVectorEmbeddings: usedVectors
  };
}

export type RetrievedDocumentPassage = HybridRetrievalMatch;

export async function retrieveDocumentSectionsByCriteria(params: {
  supabase?: any;
  userId: string;
  workspaceId?: string | null;
  documentIds?: string[];
  pageNumber?: number | null;
  sectionQuery?: string | null;
  limit?: number;
}): Promise<HybridRetrievalMatch[]> {
  const queryParts: string[] = [];
  if (params.pageNumber != null) {
    queryParts.push(`Page ${params.pageNumber}`);
  }
  if (params.sectionQuery) {
    queryParts.push(params.sectionQuery);
  }
  const searchRes = await searchAuthorizedUserDocumentsHybrid({
    query: queryParts.join(' ') || 'Introduction Chapter 1',
    userId: params.userId,
    workspaceId: params.workspaceId || 'general-study',
    supabase: params.supabase,
    topK: params.limit || 8,
    similarityThreshold: 0.1
  });
  let matches = searchRes.matches;
  if (Array.isArray(params.documentIds) && params.documentIds.length > 0) {
    const allowedSet = new Set(params.documentIds);
    const filtered = matches.filter((m) => allowedSet.has(m.documentId));
    if (filtered.length > 0) {
      matches = filtered;
    }
  }
  if (params.pageNumber != null) {
    const exactPage = matches.filter((m) => m.pageNumber === params.pageNumber);
    if (exactPage.length > 0) {
      return exactPage;
    }
  }
  return matches;
}

export function deleteIngestedDocumentFromMemory(documentId: string, userId?: string | null): boolean {
  const existing = inMemoryDocuments.get(documentId);
  if (existing && userId && !isAuthorizedForUser(existing.userId, userId)) {
    return false;
  }
  inMemoryDocuments.delete(documentId);
  inMemoryChunksByDocId.delete(documentId);
  return true;
}

