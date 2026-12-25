/**
 * VITA knowledge-base search (standalone e-file product).
 *
 * The original service used Gemini embeddings + an AI orchestrator for semantic
 * search and generated answers. Those external AI dependencies are NOT permitted
 * here. This implementation performs DETERMINISTIC local keyword / BM25-style
 * ranking over ingested document chunks. `answerWithCitations` returns matched
 * excerpts (NOT generated text).
 */

import { createLogger } from '../platform/logger.service';
import type { IStorage } from '../intake/storage';

const logger = createLogger('VitaSearchService');

export interface VitaSearchResult {
  chunkId: string;
  documentId: string;
  documentName: string;
  content: string;
  relevanceScore: number;
  extractedRules: any[];
  topics: string[];
  summary: string;
  citation: string;
}

export interface VitaSearchOptions {
  topK?: number;
  minScore?: number;
  topics?: string[];
  ruleTypes?: string[];
}

const STOPWORDS = new Set([
  'the',
  'a',
  'an',
  'and',
  'or',
  'of',
  'to',
  'in',
  'for',
  'on',
  'is',
  'are',
  'what',
  'how',
  'do',
  'does',
  'i',
  'my',
  'with',
  'can',
  'when',
  'if',
]);

function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9$%.]+/g) || []).filter(
    (t) => t.length > 1 && !STOPWORDS.has(t),
  );
}

export class VitaSearchService {
  private storage: IStorage;

  constructor(storage: IStorage) {
    this.storage = storage;
  }

  /**
   * Deterministic BM25-style keyword search over ingested VITA chunks.
   */
  async searchVitaKnowledge(
    query: string,
    options: VitaSearchOptions = {},
  ): Promise<VitaSearchResult[]> {
    const { topK = 5, minScore = 0, topics, ruleTypes } = options;

    logger.debug('Searching VITA knowledge (local keyword)', { query });

    const vitaProgram = await this.storage.getBenefitProgramByCode('VITA');
    if (!vitaProgram) {
      throw new Error('VITA program not found');
    }

    const documents = await this.storage.getDocuments({
      benefitProgramId: vitaProgram.id,
      status: 'processed',
    });

    if (documents.length === 0) {
      logger.warn('No VITA documents found. Has IRS Pub 4012 been ingested?');
      return [];
    }

    // Collect chunks
    const allChunks: any[] = [];
    for (const doc of documents) {
      const docChunks = await this.storage.getDocumentChunks(doc.id);
      for (const c of docChunks) allChunks.push(c);
    }

    if (allChunks.length === 0) {
      logger.warn('No VITA chunks found. Has IRS Pub 4012 been processed?');
      return [];
    }

    const queryTerms = tokenize(query);
    if (queryTerms.length === 0) return [];

    // Document frequency for IDF
    const N = allChunks.length;
    const df = new Map<string, number>();
    const chunkTokens = new Map<string, string[]>();
    for (const chunk of allChunks) {
      const toks = tokenize(String(chunk.content || ''));
      chunkTokens.set(chunk.id, toks);
      const seen = new Set(toks);
      for (const t of seen) df.set(t, (df.get(t) || 0) + 1);
    }

    const avgdl =
      Array.from(chunkTokens.values()).reduce((s, t) => s + t.length, 0) /
      Math.max(1, N);
    const k1 = 1.5;
    const b = 0.75;

    const scored = allChunks
      .map((chunk: any) => {
        const toks = chunkTokens.get(chunk.id) || [];
        const dl = toks.length || 1;
        const tf = new Map<string, number>();
        for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1);

        let score = 0;
        for (const term of queryTerms) {
          const f = tf.get(term) || 0;
          if (f === 0) continue;
          const n = df.get(term) || 0;
          const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
          score +=
            idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + b * (dl / avgdl))));
        }

        const metadata = (chunk.metadata as any) || {};
        const rules = metadata.rules || [];
        const chunkTopics = metadata.topics || [];
        const summary = metadata.summary || '';

        if (topics && topics.length > 0) {
          const match = chunkTopics.some((t: string) =>
            topics.some((f) => t.toLowerCase().includes(f.toLowerCase())),
          );
          if (!match) return null;
        }
        if (ruleTypes && ruleTypes.length > 0) {
          const match = rules.some((r: any) => ruleTypes.includes(r.ruleType));
          if (!match) return null;
        }

        return { chunk, score, rules, topics: chunkTopics, summary };
      })
      .filter(
        (x): x is NonNullable<typeof x> => x !== null && x.score > minScore,
      )
      .sort((a, b2) => b2.score - a.score)
      .slice(0, topK);

    const results: VitaSearchResult[] = [];
    for (const item of scored) {
      const document = await this.storage.getDocument(item.chunk.documentId);
      if (!document) continue;
      results.push({
        chunkId: item.chunk.id,
        documentId: document.id,
        documentName:
          document.originalName || document.filename || 'IRS Publication 4012',
        content: item.chunk.content,
        relevanceScore: Math.round(item.score * 1000) / 1000,
        extractedRules: item.rules,
        topics: item.topics,
        summary: item.summary,
        citation: this.formatCitation(document, item.chunk),
      });
    }

    logger.debug('Found relevant chunks', { resultCount: results.length });
    return results;
  }

  /**
   * Return matched excerpts with citations. This does NOT generate text — it
   * assembles the top excerpts so a human can review the authoritative source.
   */
  async answerWithCitations(
    _query: string,
    searchResults: VitaSearchResult[],
  ): Promise<{ answer: string; sources: VitaSearchResult[] }> {
    if (searchResults.length === 0) {
      return {
        answer:
          'No relevant information was found in the VITA knowledge base. ' +
          'Please rephrase or consult IRS Publication 4012 directly.',
        sources: [],
      };
    }

    const excerpts = searchResults
      .map((r, idx) => {
        const snippet =
          r.content.length > 600 ? `${r.content.slice(0, 600)}…` : r.content;
        return `[Source ${idx + 1} — ${r.citation}]\n${snippet}`;
      })
      .join('\n\n---\n\n');

    return {
      answer:
        'Matched excerpts from IRS Publication 4012 (review the authoritative source):\n\n' +
        excerpts,
      sources: searchResults,
    };
  }

  async getAvailableTopics(): Promise<string[]> {
    const vitaProgram = await this.storage.getBenefitProgramByCode('VITA');
    if (!vitaProgram) return [];

    const documents = await this.storage.getDocuments({
      benefitProgramId: vitaProgram.id,
      status: 'processed',
    });

    const topicsSet = new Set<string>();
    for (const doc of documents) {
      const chunks = await this.storage.getDocumentChunks(doc.id);
      for (const chunk of chunks) {
        const metadata = ((chunk as any).metadata as any) || {};
        const topics = metadata.topics || [];
        for (const topic of topics) topicsSet.add(topic);
      }
    }
    return Array.from(topicsSet).sort();
  }

  private formatCitation(document: any, chunk: any): string {
    const docName =
      document.originalName || document.filename || 'Publication 4012';
    const pageNum = chunk.pageNumber ? `, p. ${chunk.pageNumber}` : '';
    return `IRS ${docName}${pageNum}`;
  }
}

export default VitaSearchService;
