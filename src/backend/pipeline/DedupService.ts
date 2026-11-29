import crypto from 'node:crypto';
import type { CanonicalArticleRecord } from '../types.ts';
import { simhashHammingDistance } from './TextNormalizer.ts';

const WIRE_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'বাসস (BSS)', regex: /বাসস|\bBSS\b/i },
  { label: 'ইউএনবি (UNB)', regex: /ইউএনবি|\bUNB\b/i },
  { label: 'রয়টার্স (Reuters)', regex: /রয়টার্স|\bReuters\b/i },
  { label: 'এএফপি (AFP)', regex: /এএফপি|\bAFP\b/i },
  { label: 'এপি (AP)', regex: /\bAP\b|অ্যাসোসিয়েটেড\s*প্রেস/i },
];

export interface DedupLookupIndex {
  findByCanonicalUrl(url: string): CanonicalArticleRecord | null;
  findByContentHash(hash: string): CanonicalArticleRecord | null;
  findNearSimhashCandidates(simhash: string): CanonicalArticleRecord[];
}

export interface DedupAssessment {
  kind: 'unique' | 'exact_url' | 'exact_content' | 'same_source_update' | 'cross_source_near_duplicate';
  matchedArticle: CanonicalArticleRecord | null;
  hammingDistance: number | null;
  syndicationHint: string | null;
  independenceGroupId: string;
  originArticleId: string | null;
}

export class DedupService {
  detectSyndicationHint(byline: string | null, dateline: string | null, body: string): string | null {
    const sample = `${byline ?? ''} ${dateline ?? ''} ${body.slice(0, 260)}`;
    for (const pattern of WIRE_PATTERNS) {
      if (pattern.regex.test(sample)) {
        return pattern.label;
      }
    }
    return null;
  }

  evaluateIndexed(
    candidate: {
      sourceId: string;
      canonicalUrl: string;
      contentHash: string;
      simhash: string;
      byline: string | null;
      dateline: string | null;
      body: string;
    },
    index: DedupLookupIndex,
  ): DedupAssessment {
    const syndicationHint = this.detectSyndicationHint(
      candidate.byline,
      candidate.dateline,
      candidate.body,
    );

    // Layer 1A: O(1) Exact URL match
    const sameUrl = index.findByCanonicalUrl(candidate.canonicalUrl);
    if (sameUrl) {
      if (sameUrl.contentHash === candidate.contentHash) {
        return {
          kind: 'exact_url',
          matchedArticle: sameUrl,
          hammingDistance: 0,
          syndicationHint: sameUrl.syndicationHint ?? syndicationHint,
          independenceGroupId: sameUrl.independenceGroupId,
          originArticleId: sameUrl.originArticleId,
        };
      }
      return {
        kind: 'same_source_update',
        matchedArticle: sameUrl,
        hammingDistance: simhashHammingDistance(candidate.simhash, sameUrl.simhash),
        syndicationHint: sameUrl.syndicationHint ?? syndicationHint,
        independenceGroupId: sameUrl.independenceGroupId,
        originArticleId: sameUrl.originArticleId,
      };
    }

    // Layer 1B: O(1) Exact content hash match
    const sameContent = index.findByContentHash(candidate.contentHash);
    if (sameContent) {
      return {
        kind: 'exact_content',
        matchedArticle: sameContent,
        hammingDistance: 0,
        syndicationHint: syndicationHint ?? sameContent.syndicationHint,
        independenceGroupId: sameContent.independenceGroupId,
        originArticleId: sameContent.originArticleId ?? sameContent.id,
      };
    }

    // Layer 2 & 3: LSH-banded 64-bit 5-gram SimHash lookup (Hamming distance <= 5;
    // Pigeonhole principle guarantees >= 1 of 4x16-bit bands matches when distance <= 3,
    // and captures high-probability matches up to 5 with near-constant candidate checks)
    const candidates = index.findNearSimhashCandidates(candidate.simhash);
    let closestMatch: CanonicalArticleRecord | null = null;
    let closestDist = 65;

    for (const existing of candidates) {
      const dist = simhashHammingDistance(candidate.simhash, existing.simhash);
      if (dist <= 5 && dist < closestDist) {
        closestDist = dist;
        closestMatch = existing;
      }
    }

    if (closestMatch) {
      if (closestMatch.sourceId === candidate.sourceId) {
        return {
          kind: 'same_source_update',
          matchedArticle: closestMatch,
          hammingDistance: closestDist,
          syndicationHint: syndicationHint ?? closestMatch.syndicationHint,
          independenceGroupId: closestMatch.independenceGroupId,
          originArticleId: closestMatch.originArticleId,
        };
      }

      return {
        kind: 'cross_source_near_duplicate',
        matchedArticle: closestMatch,
        hammingDistance: closestDist,
        syndicationHint:
          syndicationHint ?? closestMatch.syndicationHint ?? 'Syndicated/Near-Duplicate Copy',
        independenceGroupId: closestMatch.independenceGroupId,
        originArticleId: closestMatch.originArticleId ?? closestMatch.id,
      };
    }

    return {
      kind: 'unique',
      matchedArticle: null,
      hammingDistance: null,
      syndicationHint,
      independenceGroupId: crypto.randomUUID(),
      originArticleId: null,
    };
  }

  evaluate(
    candidate: {
      sourceId: string;
      canonicalUrl: string;
      contentHash: string;
      simhash: string;
      byline: string | null;
      dateline: string | null;
      body: string;
    },
    existingArticles: CanonicalArticleRecord[],
  ): DedupAssessment {
    return this.evaluateIndexed(candidate, {
      findByCanonicalUrl: (url) => existingArticles.find((a) => a.canonicalUrl === url) ?? null,
      findByContentHash: (hash) => existingArticles.find((a) => a.contentHash === hash) ?? null,
      findNearSimhashCandidates: () => existingArticles,
    });
  }
}
