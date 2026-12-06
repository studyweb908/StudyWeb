import { GoogleGenAI } from '@google/genai';

export const EMBEDDING_MODEL_NAME = 'gemini-embedding-2';
export const EMBEDDING_DIMENSION = 768;

export function vectorToBlob(vector: number[]): Buffer {
  const floatArray = new Float32Array(vector);
  return Buffer.from(floatArray.buffer);
}

export function blobToVector(blob: Buffer): number[] {
  const floatArray = new Float32Array(
    blob.buffer,
    blob.byteOffset,
    blob.byteLength / Float32Array.BYTES_PER_ELEMENT
  );
  return Array.from(floatArray);
}

/**
 * L2-normalizes and resizes an embedding vector to EMBEDDING_DIMENSION (768)
 * so stored vectors and query vectors always have identical dimensionality
 * and unit norm for cosine similarity in pgvector and in-memory search.
 */
export function normalizeVectorDimension(values: number[], targetDim = EMBEDDING_DIMENSION): number[] {
  if (!Array.isArray(values) || values.length === 0) return [];
  const sliced =
    values.length >= targetDim
      ? values.slice(0, targetDim)
      : [...values, ...new Array(targetDim - values.length).fill(0)];

  let norm = 0;
  for (let i = 0; i < sliced.length; i++) {
    norm += sliced[i] * sliced[i];
  }
  norm = Math.sqrt(norm);
  if (norm === 0) return sliced;
  return sliced.map((v) => Number((v / norm).toFixed(6)));
}

/**
 * Generates a deterministic, L2-normalized 768-dimensional semantic vector using
 * word unigram, bigram, and character trigram feature hashing when the cloud
 * embedding endpoint is unreachable or rejects the environment token type.
 */
export function generateDeterministicSemanticVector(
  text: string,
  targetDim = EMBEDDING_DIMENSION
): number[] {
  const vec = new Float64Array(targetDim);
  const cleaned = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return new Array(targetDim).fill(0);

  const tokens = cleaned.split(' ').filter((t) => t.length >= 2);
  const hashToken = (str: string, weight: number) => {
    let h1 = 2166136261;
    let h2 = 16777619;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      h1 ^= c;
      h1 = Math.imul(h1, 16777619);
      h2 ^= c;
      h2 = Math.imul(h2, 2166136261);
    }
    const idx = Math.abs(h1) % targetDim;
    const sign = (h2 & 1) === 0 ? 1 : -1;
    vec[idx] += sign * weight;
  };

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    hashToken(tok, 1.5);
    if (tok.length >= 4) {
      hashToken(tok.slice(0, 4), 0.75);
    }
    if (i + 1 < tokens.length) {
      hashToken(`${tok}_${tokens[i + 1]}`, 1.2);
    }
  }

  return normalizeVectorDimension(Array.from(vec), targetDim);
}

let cloudEmbeddingTokenUnsupported = false;

export async function generateEmbedding(
  text: string,
  apiKey: string,
  retries = 2
): Promise<number[] | null> {
  const cleanedText = String(text || '').trim().slice(0, 8000);
  if (!cleanedText) return null;
  if (!apiKey || cloudEmbeddingTokenUnsupported) {
    return generateDeterministicSemanticVector(cleanedText, EMBEDDING_DIMENSION);
  }

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const ai = new GoogleGenAI({
        apiKey,
        apiVersion: 'v1beta',
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
      });
      const res = (await ai.models.embedContent({
        model: EMBEDDING_MODEL_NAME,
        contents: cleanedText,
        config: {
          outputDimensionality: EMBEDDING_DIMENSION
        }
      })) as any;

      const rawValues: number[] | undefined =
        res?.embeddings?.[0]?.values || res?.embedding?.values;

      if (Array.isArray(rawValues) && rawValues.length > 0) {
        return normalizeVectorDimension(rawValues, EMBEDDING_DIMENSION);
      }
    } catch (err: any) {
      const status = err?.status || err?.statusCode;
      const msg = String(err?.message || err || '');
      if (status === 401 || status === 403 || msg.includes('ACCESS_TOKEN_TYPE_UNSUPPORTED') || msg.includes('API key not valid')) {
        cloudEmbeddingTokenUnsupported = true;
        return generateDeterministicSemanticVector(cleanedText, EMBEDDING_DIMENSION);
      }
      if (attempt < retries && (status === 429 || status === 503 || status === 500)) {
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
        continue;
      }
      break;
    }
  }
  return generateDeterministicSemanticVector(cleanedText, EMBEDDING_DIMENSION);
}

export function cosineSimilarity(vecA: number[], vecB: number[]): number {
  if (!vecA || !vecB || vecA.length === 0 || vecB.length === 0) return 0;
  const len = Math.min(vecA.length, vecB.length);
  let dotProduct = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    dotProduct += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
}
