import crypto from 'node:crypto';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  ContextQueryCandidate,
  QueryCandidateType,
  StoryIntelligenceContext,
} from '../types.ts';
import { computeQueryFingerprint, normalizeQueryText } from '../pipeline/TextNormalizer.ts';

export const KEYWORD_GENERATION_VERSION = 'ctx-expand-v2.1';

const BANGLA_CONCEPT_FOLLOWUPS: Array<{
  trigger: RegExp;
  followups: Array<{ query: string; rationale: string; enVariant?: string }>;
}> = [
  {
    trigger: /জ্বালানি|বিদ্যুৎ|সৌর|এলএনজি|energy/i,
    followups: [
      {
        query: 'জ্বালানি মূল্য পরিবর্তন বিইআরসি',
        rationale: 'Follow-up on energy tariff adjustment formula and BERC regulation',
        enVariant: 'Bangladesh energy policy BERC tariff',
      },
      {
        query: 'নতুন জ্বালানি নীতি বাস্তবায়ন সিপিডি ক্যাব',
        rationale: 'Stakeholder and policy reaction from CPD and CAB',
      },
      {
        query: 'নবায়নযোগ্য বিদ্যুৎ গ্রিড পিজিসিবি কর ছাড়',
        rationale: 'Implementation coverage on solar grid capacity and tax incentives',
      },
      {
        query: 'এলএনজি আমদানি চুক্তি পেট্রোবাংলা',
        rationale: 'Investigation / contract review impact on LNG imports and Petrobangla',
      },
    ],
  },
  {
    trigger: /মেট্রোরেল|ডিএমটিসিএল|ভাড়া|metro/i,
    followups: [
      {
        query: 'মেট্রোরেল ভাড়া ছাড় শিক্ষার্থী ডিএমটিসিএল',
        rationale: 'Follow-up on DMTCL fare concession proposal',
        enVariant: 'Dhaka metro rail schedule fare DMTCL',
      },
    ],
  },
  {
    trigger: /বাংলাদেশ ব্যাংক|সুদের হার|মুদ্রানীতি|মূল্যস্ফীতি/i,
    followups: [
      {
        query: 'বাংলাদেশ ব্যাংক নীতি সুদের হার মূল্যস্ফীতি',
        rationale: 'Monetary policy follow-up and inflation response',
        enVariant: 'Bangladesh Bank policy rate inflation',
      },
    ],
  },
];

export class KeywordExpansionEngine {
  private readonly geminiApiKey: string | undefined;

  constructor() {
    this.geminiApiKey = process.env.GEMINI_API_KEY?.trim() || undefined;
  }

  private getGeminiClient(): GoogleGenAI | null {
    if (!this.geminiApiKey || this.geminiApiKey === 'MY_GEMINI_API_KEY') return null;
    return new GoogleGenAI({
      apiKey: this.geminiApiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }

  async generateCandidates(input: {
    sessionId: string;
    nodeId: string;
    context: StoryIntelligenceContext;
    alreadySeenFingerprints: Set<string>;
    useGemini?: boolean;
  }): Promise<ContextQueryCandidate[]> {
    const { sessionId, nodeId, context, alreadySeenFingerprints } = input;
    const rawCandidates: Array<{
      queryType: QueryCandidateType;
      queryText: string;
      entities: string[];
      claims: string[];
      rationale: string;
      confidenceScore: number;
      priorityScore: number;
    }> = [];

    const orgs = context.entities.filter((e) => e.type === 'organization');
    const persons = context.entities.filter((e) => e.type === 'person');
    const locations = context.entities.filter((e) => e.type === 'location');
    const policies = context.entities.filter((e) => e.type === 'policy');

    const primarySubject =
      policies[0]?.canonicalBn ||
      orgs[0]?.aliases[0] ||
      orgs[0]?.canonicalBn ||
      context.eventSignature.subject.text;

    // A. Entity-based queries (person, organization, location, aliases)
    for (const org of orgs.slice(0, 2)) {
      const shortAlias = org.aliases[0] ?? org.canonicalBn;
      const locText = locations[0]?.canonicalBn ?? 'বাংলাদেশ';
      rawCandidates.push({
        queryType: 'entity',
        queryText: `${shortAlias} ${policies[0]?.surface ?? context.eventSignature.action.verbLemma} ${locText}`,
        entities: [org.canonicalBn, locText],
        claims: [],
        rationale: `Entity-anchored query combining organization "${org.canonicalBn}" and primary subject`,
        confidenceScore: 0.88,
        priorityScore: 0.86,
      });
    }

    for (const person of persons.slice(0, 2)) {
      const shortName = person.aliases[0] ?? person.canonicalBn;
      rawCandidates.push({
        queryType: 'entity',
        queryText: `${shortName} ${policies[0]?.surface ?? orgs[0]?.aliases[0] ?? ''}`.trim(),
        entities: [person.canonicalBn],
        claims: [],
        rationale: `Person-anchored query for statements by ${person.canonicalBn}`,
        confidenceScore: 0.84,
        priorityScore: 0.78,
      });
    }

    // B. Event-based queries (subject + action, subject + location, org + announcement)
    rawCandidates.push({
      queryType: 'event',
      queryText: `${primarySubject} ${context.eventSignature.action.verbLemma}`.trim(),
      entities: [context.eventSignature.subject.text],
      claims: [],
      rationale: `Event signature query (${context.eventSignature.eventType} / ${context.eventSignature.eventPhase})`,
      confidenceScore: 0.9,
      priorityScore: 0.92,
    });

    if (orgs[0] && context.eventSignature.eventPhase === 'announcement') {
      rawCandidates.push({
        queryType: 'event',
        queryText: `${orgs[0].aliases[0] ?? orgs[0].canonicalBn} ঘোষণা বাস্তবায়ন`,
        entities: [orgs[0].canonicalBn],
        claims: [],
        rationale: 'Organization announcement follow-up for implementation coverage',
        confidenceScore: 0.85,
        priorityScore: 0.85,
      });
    }

    // C. Claim-based queries (numbers, dates, factual claims)
    for (const claim of context.claims.slice(0, 2)) {
      const keyTokens = normalizeQueryText(claim.text)
        .split(' ')
        .filter((w) => w.length > 2)
        .slice(0, 5)
        .join(' ');
      if (keyTokens) {
        rawCandidates.push({
          queryType: 'claim',
          queryText: keyTokens,
          entities: orgs.slice(0, 1).map((o) => o.canonicalBn),
          claims: [claim.text],
          rationale: `Claim verification query (${claim.attributionType})`,
          confidenceScore: 0.82,
          priorityScore: claim.numbers.length > 0 ? 0.89 : 0.76,
        });
      }
    }

    // D. Context-based follow-up queries (reactions, implementation, investigations)
    const combinedText = `${context.title} ${context.lead}`;
    for (const rule of BANGLA_CONCEPT_FOLLOWUPS) {
      if (rule.trigger.test(combinedText)) {
        for (const item of rule.followups) {
          rawCandidates.push({
            queryType: 'context',
            queryText: item.query,
            entities: context.entities.slice(0, 3).map((e) => e.canonicalBn),
            claims: context.claims.slice(0, 1).map((c) => c.text),
            rationale: item.rationale,
            confidenceScore: 0.87,
            priorityScore: 0.9,
          });
          if (item.enVariant) {
            rawCandidates.push({
              queryType: 'language_variant',
              queryText: item.enVariant,
              entities: context.entities.slice(0, 2).map((e) => e.canonicalEn),
              claims: [],
              rationale: 'Cross-lingual English transliteration/reporting variant',
              confidenceScore: 0.75,
              priorityScore: 0.68,
            });
          }
        }
      }
    }

    // E. Language variations (English canonical aliases if entities have English names)
    const enOrg = orgs[0]?.canonicalEn;
    const enPolicy = policies[0]?.canonicalEn;
    if (enOrg || enPolicy) {
      rawCandidates.push({
        queryType: 'language_variant',
        queryText: [enPolicy, enOrg, 'Bangladesh'].filter(Boolean).join(' '),
        entities: [enPolicy ?? enOrg ?? 'Bangladesh'],
        claims: [],
        rationale: 'English language variation for bilingual Bangladeshi outlets',
        confidenceScore: 0.72,
        priorityScore: 0.64,
      });
    }

    // Optional Gemini-powered contextual query expansion when API key is configured
    if (input.useGemini) {
      const ai = this.getGeminiClient();
      if (ai) {
        try {
          const response = await ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: `Given this Bangla/English news context, generate 3 concise follow-up search queries (in Bangla or English) to discover reactions, implementation updates, or conflicting claims from other newspapers.\nTitle: ${context.title}\nLead: ${context.lead}\nEntities: ${context.entities.map((e) => e.canonicalBn).join(', ')}\nClaims: ${context.claims.map((c) => c.text).slice(0, 2).join(' | ')}`,
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  queries: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        queryText: { type: Type.STRING },
                        queryType: { type: Type.STRING },
                        rationale: { type: Type.STRING },
                      },
                    },
                  },
                },
              },
            },
          });

          const parsed = JSON.parse((response.text ?? '{}').trim()) as {
            queries?: Array<{ queryText?: string; queryType?: string; rationale?: string }>;
          };

          if (Array.isArray(parsed.queries)) {
            const validTypes = new Set<QueryCandidateType>([
              'entity',
              'event',
              'claim',
              'context',
              'language_variant',
            ]);
            for (const q of parsed.queries) {
              if (!q.queryText) continue;
              const qType = validTypes.has(q.queryType as QueryCandidateType)
                ? (q.queryType as QueryCandidateType)
                : 'context';
              rawCandidates.push({
                queryType: qType,
                queryText: q.queryText,
                entities: context.entities.slice(0, 3).map((e) => e.canonicalBn),
                claims: context.claims.slice(0, 1).map((c) => c.text),
                rationale: q.rationale || 'Gemini contextual follow-up query',
                confidenceScore: 0.89,
                priorityScore: 0.91,
              });
            }
          }
        } catch {
          // Graceful fallback to deterministic expansion
        }
      }
    }

    // Normalize, fingerprint, deduplicate, and rank by priorityScore
    const now = new Date().toISOString();
    const result: ContextQueryCandidate[] = [];

    for (const item of rawCandidates) {
      const normalized = normalizeQueryText(item.queryText);
      if (!normalized || normalized.length < 4) continue;
      const fp = computeQueryFingerprint(normalized);
      if (alreadySeenFingerprints.has(fp)) continue;
      alreadySeenFingerprints.add(fp);

      result.push({
        id: crypto.randomUUID(),
        sessionId,
        nodeId,
        parentArticleId: context.articleId,
        parentStoryId: context.storyId,
        queryType: item.queryType,
        queryText: normalized,
        queryFingerprint: fp,
        supportingEvidence: {
          entities: item.entities,
          claims: item.claims,
          eventType: context.eventSignature.eventType,
          eventPhase: context.eventSignature.eventPhase,
          rationale: item.rationale,
        },
        confidenceScore: item.confidenceScore,
        priorityScore: item.priorityScore,
        generationVersion: KEYWORD_GENERATION_VERSION,
        dispatched: false,
        createdAt: now,
      });
    }

    return result.sort((a, b) => b.priorityScore - a.priorityScore);
  }
}
