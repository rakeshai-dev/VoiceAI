import axios from 'axios';
import config from '../config';

/**
 * Generates dense vector embeddings using Google Gemini (text-embedding-004) or
 * OpenAI (text-embedding-3-small) when an API key is configured.
 * Returns null gracefully when no embedding key is configured or in test mode.
 */
export async function generateEmbedding(text: string, signal?: AbortSignal): Promise<number[] | null> {
  if (process.env.NODE_ENV === 'test' || !text.trim()) return null;
  const trimmed = text.slice(0, 6000);

  if (config.apiKeys.gemini) {
    try {
      const res = await axios.post(
        `https://generativelanguage.googleapis.com/v1beta/models/text-embedding-004:embedContent?key=${encodeURIComponent(config.apiKeys.gemini)}`,
        { content: { parts: [{ text: trimmed }] } },
        { timeout: 6000, signal }
      );
      const values = res.data?.embedding?.values;
      if (Array.isArray(values) && values.length > 0) return values;
    } catch {
      // Fall back cleanly to local hybrid semantic scoring
    }
  }

  if (config.apiKeys.openai) {
    try {
      const res = await axios.post(
        'https://api.openai.com/v1/embeddings',
        { model: 'text-embedding-3-small', input: trimmed },
        { headers: { Authorization: `Bearer ${config.apiKeys.openai}`, 'Content-Type': 'application/json' }, timeout: 6000, signal }
      );
      const values = res.data?.data?.[0]?.embedding;
      if (Array.isArray(values) && values.length > 0) return values;
    } catch {
      // Fall back cleanly to local hybrid semantic scoring
    }
  }

  return null;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || a.length !== b.length) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom > 0 ? Math.max(0, dot / denom) : 0;
}
