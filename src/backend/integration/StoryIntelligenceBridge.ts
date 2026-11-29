import crypto from 'node:crypto';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { request as undiciRequest } from 'undici';
import type {
  AttributionType,
  CanonicalArticleRecord,
  EventPhase,
  ExtractedClaim,
  ExtractedEntity,
  StoryIntelligenceContext,
  StoryRelationType,
  StructuredEventSignature,
} from '../types.ts';
import { DiscoveryStore } from '../storage/DiscoveryStore.ts';
import { normalizeBanglaUnicode, resolveAnchoredDate, toAsciiNumerals } from '../pipeline/TextNormalizer.ts';

interface KnownEntitySeed {
  entityId: string;
  canonicalBn: string;
  canonicalEn: string;
  type: ExtractedEntity['type'];
  aliases: string[];
}

const CANONICAL_ENTITY_KB: KnownEntitySeed[] = [
  {
    entityId: 'ent-ministry-power-energy',
    canonicalBn: 'বিদ্যুৎ, জ্বালানি ও খনিজ সম্পদ মন্ত্রণালয়',
    canonicalEn: 'Ministry of Power, Energy and Mineral Resources',
    type: 'organization',
    aliases: ['জ্বালানি মন্ত্রণালয়', 'বিদ্যুৎ ও জ্বালানি মন্ত্রণালয়', 'Power and Energy Ministry'],
  },
  {
    entityId: 'ent-berc',
    canonicalBn: 'বাংলাদেশ এনার্জি রেগুলেটরি কমিশন (বিইআরসি)',
    canonicalEn: 'Bangladesh Energy Regulatory Commission (BERC)',
    type: 'organization',
    aliases: ['বিইআরসি', 'BERC'],
  },
  {
    entityId: 'ent-petrobangla',
    canonicalBn: 'পেট্রোবাংলা',
    canonicalEn: 'Petrobangla',
    type: 'organization',
    aliases: ['পেট্রোবাংলা', 'বাপেক্স', 'Petrobangla', 'BAPEX'],
  },
  {
    entityId: 'ent-pgcb',
    canonicalBn: 'পাওয়ার গ্রিড কোম্পানি অব বাংলাদেশ (পিজিসিবি)',
    canonicalEn: 'Power Grid Company of Bangladesh (PGCB)',
    type: 'organization',
    aliases: ['পিজিসিবি', 'PGCB'],
  },
  {
    entityId: 'ent-cpd',
    canonicalBn: 'সেন্টার ফর পলিসি ডায়ালগ (সিপিডি)',
    canonicalEn: 'Centre for Policy Dialogue (CPD)',
    type: 'organization',
    aliases: ['সিপিডি', 'CPD'],
  },
  {
    entityId: 'ent-cab',
    canonicalBn: 'কনজ্যুমারস অ্যাসোসিয়েশন অব বাংলাদেশ (ক্যাব)',
    canonicalEn: 'Consumers Association of Bangladesh (CAB)',
    type: 'organization',
    aliases: ['ক্যাব', 'CAB'],
  },
  {
    entityId: 'ent-nbr',
    canonicalBn: 'জাতীয় রাজস্ব বোর্ড (এনবিআর)',
    canonicalEn: 'National Board of Revenue (NBR)',
    type: 'organization',
    aliases: ['এনবিআর', 'NBR'],
  },
  {
    entityId: 'ent-adb',
    canonicalBn: 'এশীয় উন্নয়ন ব্যাংক (এডিবি)',
    canonicalEn: 'Asian Development Bank (ADB)',
    type: 'organization',
    aliases: ['এডিবি', 'ADB'],
  },
  {
    entityId: 'ent-bb',
    canonicalBn: 'বাংলাদেশ ব্যাংক',
    canonicalEn: 'Bangladesh Bank',
    type: 'organization',
    aliases: ['কেন্দ্রীয় ব্যাংক', 'Bangladesh Bank'],
  },
  {
    entityId: 'ent-dmtcl',
    canonicalBn: 'ঢাকা ম্যাস ট্রানজিট কোম্পানি লিমিটেড (ডিএমটিসিএল)',
    canonicalEn: 'Dhaka Mass Transit Company Limited (DMTCL)',
    type: 'organization',
    aliases: ['ডিএমটিসিএল', 'মেট্রোরেল', 'DMTCL'],
  },
  {
    entityId: 'ent-fouzul-kabir',
    canonicalBn: 'ড. মুহাম্মদ ফাওজুল কবির খান',
    canonicalEn: 'Dr. Muhammad Fouzul Kabir Khan',
    type: 'person',
    aliases: ['ফাওজুল কবির খান', 'জ্বালানি উপদেষ্টা', 'Fouzul Kabir'],
  },
  {
    entityId: 'ent-moazzem',
    canonicalBn: 'ড. খন্দকার গোলাম মোয়াজ্জেম',
    canonicalEn: 'Dr. Khondaker Golam Moazzem',
    type: 'person',
    aliases: ['গোলাম মোয়াজ্জেম', 'Khondaker Golam Moazzem'],
  },
  {
    entityId: 'ent-ahsan-mansur',
    canonicalBn: 'ড. আহসান এইচ মনসুর',
    canonicalEn: 'Dr. Ahsan H. Mansur',
    type: 'person',
    aliases: ['আহসান এইচ মনসুর', 'Ahsan Mansur'],
  },
  {
    entityId: 'ent-dhaka',
    canonicalBn: 'ঢাকা',
    canonicalEn: 'Dhaka',
    type: 'location',
    aliases: ['ঢাকায়', 'Dhaka'],
  },
  {
    entityId: 'ent-bangladesh',
    canonicalBn: 'বাংলাদেশ',
    canonicalEn: 'Bangladesh',
    type: 'location',
    aliases: ['বাংলাদেশে', 'বাংলাদেশের', 'Bangladesh'],
  },
  {
    entityId: 'ent-chattogram',
    canonicalBn: 'চট্টগ্রাম',
    canonicalEn: 'Chattogram',
    type: 'location',
    aliases: ['চট্টগ্রামে', 'Chattogram', 'Chittagong'],
  },
];

export class StoryIntelligenceBridge {
  private readonly geminiApiKey: string | undefined;
  private readonly externalServiceUrl: string | undefined;

  constructor(private readonly store: DiscoveryStore) {
    this.geminiApiKey = process.env.GEMINI_API_KEY?.trim() || undefined;
    this.externalServiceUrl = process.env.STORY_INTEL_SERVICE_URL?.trim() || undefined;
  }

  hasGeminiConfigured(): boolean {
    return Boolean(this.geminiApiKey && this.geminiApiKey !== 'MY_GEMINI_API_KEY');
  }

  hasExternalServiceConfigured(): boolean {
    return Boolean(this.externalServiceUrl);
  }

  private getGeminiClient(): GoogleGenAI | null {
    if (!this.hasGeminiConfigured()) return null;
    return new GoogleGenAI({
      apiKey: this.geminiApiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }

  extractEntities(title: string, body: string): ExtractedEntity[] {
    const combined = `${title}\n${body}`;
    const leadWindow = `${title} ${body.slice(0, 350)}`;
    const found: ExtractedEntity[] = [];

    for (const seed of CANONICAL_ENTITY_KB) {
      const candidates = [seed.canonicalBn, seed.canonicalEn, ...seed.aliases];
      const matchedSurface = candidates.find((c) =>
        combined.toLowerCase().includes(c.toLowerCase()),
      );
      if (matchedSurface) {
        found.push({
          entityId: seed.entityId,
          surface: matchedSurface,
          canonicalBn: seed.canonicalBn,
          canonicalEn: seed.canonicalEn,
          type: seed.type,
          linkConfidence: 0.92,
          inLead: leadWindow.toLowerCase().includes(matchedSurface.toLowerCase()),
          aliases: seed.aliases,
        });
      }
    }

    if (/জ্বালানি নীতি|energy policy/i.test(combined)) {
      found.push({
        entityId: 'ent-energy-policy-2026',
        surface: 'নতুন জ্বালানি নীতি',
        canonicalBn: 'জাতীয় জ্বালানি নীতি-২০২৬',
        canonicalEn: 'National Energy Policy 2026',
        type: 'policy',
        linkConfidence: 0.89,
        inLead: /জ্বালানি নীতি|energy policy/i.test(leadWindow),
        aliases: ['জ্বালানি নীতি', 'নতুন জ্বালানি নীতি', 'National Energy Policy'],
      });
    }

    return found;
  }

  extractEventSignature(
    article: CanonicalArticleRecord,
    entities: ExtractedEntity[],
  ): StructuredEventSignature {
    const text = `${article.title}\n${article.body}`;
    const asciiText = toAsciiNumerals(text);

    let eventType = 'general_report';
    if (/নীতি|policy|প্রস্তাব|ফর্মুলা|কর অবকাশ|বরাদ্দ/i.test(text)) {
      eventType = 'policy_announcement';
    } else if (/সুদের হার|মুদ্রানীতি|monetary/i.test(text)) {
      eventType = 'monetary_policy';
    } else if (/মেট্রোরেল|ভাড়া|সময়সূচি/i.test(text)) {
      eventType = 'transit_operations';
    }

    let eventPhase: EventPhase = 'other';
    if (/প্রতিক্রিয়া|প্রশ্ন তুল|দাবি|ক্ষুণ্ন|উদ্বেগ|reaction/i.test(text)) {
      eventPhase = 'reaction';
    } else if (/বাস্তবায়ন|চূড়ান্ত|প্রকল্প|অনুমোদন|শুরু|কর অবকাশ|implementation/i.test(text)) {
      eventPhase = 'implementation';
    } else if (/পর্যালোচনা|তদন্ত|নির্দেশ|review|investigation/i.test(text)) {
      eventPhase = 'investigation';
    } else if (/বাতিল|প্রত্যাহার|cancel|reverse/i.test(text)) {
      eventPhase = 'reversal';
    } else if (/ঘোষণা|প্রস্তাব|জমা|announce/i.test(text)) {
      eventPhase = 'announcement';
    }

    const actionPolarity: 'affirm' | 'negate' | 'reverse' = /বাতিল|প্রত্যাহার/i.test(text)
      ? 'reverse'
      : /না|অপরিবর্তিত/i.test(article.title)
        ? 'negate'
        : 'affirm';

    const subjectEntity =
      entities.find((e) => e.type === 'organization' && e.inLead) ??
      entities.find((e) => e.type === 'person') ??
      null;
    const locationEntity = entities.find((e) => e.type === 'location') ?? null;

    const numbers: StructuredEventSignature['numbers'] = [];
    const numRegex = /(\d+(?:,\d+)*(?:\.\d+)?)\s*(শতাংশ|কোটি টাকা|মেগাওয়াট|টাকা|বছর|ডলার|%|percent|MW)/gi;
    let match: RegExpExecArray | null;
    while ((match = numRegex.exec(asciiText)) !== null && numbers.length < 6) {
      const numericVal = Number(match[1].replace(/,/g, ''));
      if (Number.isFinite(numericVal)) {
        numbers.push({
          label: 'extracted_metric',
          value: numericVal,
          unit: match[2],
        });
      }
    }

    const actionVerb =
      eventPhase === 'reaction'
        ? 'প্রতিক্রিয়া/দাবি'
        : eventPhase === 'implementation'
          ? 'বাস্তবায়ন/অনুমোদন'
          : eventPhase === 'investigation'
            ? 'পর্যালোচনা'
            : 'ঘোষণা';

    const quoteStart = Math.max(0, article.body.indexOf(article.lead.slice(0, 24)));
    const evidenceQuote = article.lead.slice(0, 140);

    return {
      articleId: article.id,
      eventType,
      eventPhase,
      subject: {
        entityId: subjectEntity?.entityId ?? null,
        text: subjectEntity?.canonicalBn ?? 'সংশ্লিষ্ট কর্তৃপক্ষ',
      },
      action: {
        verbLemma: actionVerb,
        polarity: actionPolarity,
      },
      object: {
        text: article.title,
      },
      location: {
        entityId: locationEntity?.entityId ?? null,
        text: locationEntity?.canonicalBn ?? null,
      },
      eventTime: {
        value: resolveAnchoredDate(text, article.publishedAt),
        precision: 'day',
        source: article.publishedAt ? 'explicit' : 'null',
      },
      numbers,
      evidenceSpans: [
        {
          field: 'event',
          start: quoteStart,
          end: quoteStart + evidenceQuote.length,
          quote: evidenceQuote,
        },
      ],
      extractorVersion: 'v2-structured-bn-1.0',
      confidence: 0.86,
    };
  }

  extractClaims(article: CanonicalArticleRecord): ExtractedClaim[] {
    const sentences = article.body
      .split(/[।.?!]\s*/)
      .map((s) => normalizeBanglaUnicode(s))
      .filter((s) => s.length >= 25);

    const claims: ExtractedClaim[] = [];
    for (const sentence of sentences.slice(0, 5)) {
      let attributionType: AttributionType = 'outlet_own_reporting';
      if (/জানিয়েছেন|বলেন|ঘোষণা করেছে|জানায়|অনুমোদন|মন্ত্রণালয়/i.test(sentence)) {
        attributionType = 'official_statement';
      }
      if (/সিপিডি|গবেষণা|বিশেষজ্ঞ|ড\./i.test(sentence)) {
        attributionType = 'expert';
      }
      if (/দাবি করেছে|ক্যাব/i.test(sentence)) {
        attributionType = 'document';
      }

      const numMatches = toAsciiNumerals(sentence).match(/\d+(?:,\d+)*(?:\.\d+)?/g) ?? [];

      claims.push({
        id: crypto.randomUUID(),
        articleId: article.id,
        text: sentence,
        speaker: null,
        attributionType,
        attributeKey: numMatches.length > 0 ? 'quantitative_claim' : 'policy_statement',
        numbers: numMatches.slice(0, 4),
      });
    }
    return claims;
  }

  private matchAgainstExistingStories(
    article: CanonicalArticleRecord,
    entities: ExtractedEntity[],
    eventSig: StructuredEventSignature,
  ): {
    storyId: string;
    matchedStoryTitle: string;
    relation: StoryRelationType;
    existingStoryContext: StoryIntelligenceContext['existingStoryContext'];
  } {
    const existingArticles = this.store
      .getArticles()
      .filter((a) => a.id !== article.id && a.storyId);

    const entityIds = new Set(entities.map((e) => e.entityId).filter((id): id is string => Boolean(id)));
    let bestMatch: {
      article: CanonicalArticleRecord;
      intel: StoryIntelligenceContext;
      overlap: number;
    } | null = null;

    for (const candidate of existingArticles) {
      const intel = this.store.getStoryIntelligence(candidate.id);
      if (!intel) continue;
      const candEntities = new Set(
        intel.entities.map((e) => e.entityId).filter((id): id is string => Boolean(id)),
      );
      let overlap = 0;
      for (const id of entityIds) {
        if (candEntities.has(id)) overlap += 1;
      }
      if (overlap >= 1 && (!bestMatch || overlap > bestMatch.overlap)) {
        bestMatch = { article: candidate, intel, overlap };
      }
    }

    if (!bestMatch || !bestMatch.article.storyId) {
      return {
        storyId: crypto.randomUUID(),
        matchedStoryTitle: article.title,
        relation: 'SAME_EVENT',
        existingStoryContext: null,
      };
    }

    const prevPhase = bestMatch.intel.eventSignature.eventPhase;
    const currPhase = eventSig.eventPhase;
    let relation: StoryRelationType = 'RELATED_TOPIC';

    const isCorrection = /সংশোধনী|ভুল তথ্য|প্রত্যাহার|\bcorrection\b|\bretraction\b/i.test(
      `${article.title} ${article.lead}`,
    );

    if (bestMatch.article.independenceGroupId === article.independenceGroupId) {
      relation = 'SAME_EVENT';
    } else if (isCorrection) {
      relation = 'CORRECTION';
    } else if (currPhase === 'reaction' && prevPhase !== 'reaction') {
      relation = 'REACTION_TO';
    } else if (
      (currPhase === 'implementation' || currPhase === 'investigation') &&
      prevPhase === 'announcement'
    ) {
      relation = 'FOLLOW_UP';
    } else if (bestMatch.overlap >= 2 && currPhase === prevPhase) {
      relation = 'UPDATE_OF';
    } else if (bestMatch.overlap >= 1) {
      relation = 'FOLLOW_UP';
    }

    const assignToSameStory =
      relation === 'SAME_EVENT' || relation === 'UPDATE_OF' || relation === 'CORRECTION';

    return {
      storyId: assignToSameStory ? bestMatch.article.storyId : crypto.randomUUID(),
      matchedStoryTitle: assignToSameStory
        ? bestMatch.intel.matchedStoryTitle || bestMatch.article.title
        : article.title,
      relation,
      existingStoryContext: {
        storyTitle: bestMatch.article.title,
        coreEntities: bestMatch.intel.entities.map((e) => e.canonicalBn),
        knownClaims: bestMatch.intel.claims.map((c) => c.text),
      },
    };
  }

  private async tryExternalSidecarHandoff(
    article: CanonicalArticleRecord,
  ): Promise<StoryIntelligenceContext | null> {
    if (!this.externalServiceUrl) return null;
    try {
      const target = new URL('/v2/articles/analyze', this.externalServiceUrl).toString();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2500);
      try {
        const res = await undiciRequest(target, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            articleId: article.id,
            sourceId: article.sourceId,
            canonicalUrl: article.canonicalUrl,
            title: article.title,
            lead: article.lead,
            body: article.body,
            publishedAt: article.publishedAt,
            independenceGroupId: article.independenceGroupId,
          }),
          signal: controller.signal,
        });
        if (res.statusCode >= 200 && res.statusCode < 300) {
          const data = (await res.body.json()) as Partial<StoryIntelligenceContext>;
          if (data && data.eventSignature && Array.isArray(data.entities)) {
            return {
              articleId: article.id,
              storyId: data.storyId ?? crypto.randomUUID(),
              title: article.title,
              lead: article.lead,
              entities: data.entities,
              eventSignature: data.eventSignature,
              claims: Array.isArray(data.claims) ? data.claims : [],
              existingStoryContext: data.existingStoryContext ?? null,
              storyRelation: data.storyRelation ?? 'SAME_EVENT',
              matchedStoryTitle: data.matchedStoryTitle ?? article.title,
              analysisMode: 'external_v2_sidecar',
            };
          }
        } else {
          await res.body.dump().catch(() => undefined);
        }
      } finally {
        clearTimeout(timer);
      }
    } catch {
      // Graceful fallback to embedded v2 bridge when optional sidecar is unreachable
    }
    return null;
  }

  async handoffArticle(
    article: CanonicalArticleRecord,
    options?: { useGemini?: boolean },
  ): Promise<StoryIntelligenceContext> {
    const existing = this.store.getStoryIntelligence(article.id);
    if (existing && article.ingestVersion === 1) {
      return existing;
    }

    const sidecarResult = await this.tryExternalSidecarHandoff(article);
    if (sidecarResult) {
      this.store.saveStoryIntelligence(sidecarResult);
      this.store.appendOutboxEvent('story_intelligence.article_handed_off', {
        articleId: article.id,
        storyId: sidecarResult.storyId,
        relation: sidecarResult.storyRelation,
        analysisMode: sidecarResult.analysisMode,
      });
      return sidecarResult;
    }

    const entities = this.extractEntities(article.title, article.body);
    const eventSignature = this.extractEventSignature(article, entities);
    const claims = this.extractClaims(article);
    let analysisMode: StoryIntelligenceContext['analysisMode'] = 'structured_deterministic';

    if (options?.useGemini && this.hasGeminiConfigured()) {
      const ai = this.getGeminiClient();
      if (ai) {
        try {
          const response = await ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: `Extract key Bangla/English named entities (people, organizations, locations, policy concepts) from this news article.\nTitle: ${article.title}\nBody: ${article.body.slice(0, 1800)}`,
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  entities: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        surface: { type: Type.STRING },
                        canonicalBn: { type: Type.STRING },
                        canonicalEn: { type: Type.STRING },
                        type: { type: Type.STRING },
                      },
                    },
                  },
                },
              },
            },
          });

          const parsed = JSON.parse((response.text ?? '{}').trim()) as {
            entities?: Array<{
              surface?: string;
              canonicalBn?: string;
              canonicalEn?: string;
              type?: string;
            }>;
          };

          if (Array.isArray(parsed.entities)) {
            const existingSurfaces = new Set(entities.map((e) => e.canonicalBn.toLowerCase()));
            for (const item of parsed.entities) {
              const nameBn = normalizeBanglaUnicode(item.canonicalBn || item.surface || '');
              if (!nameBn || existingSurfaces.has(nameBn.toLowerCase())) continue;
              if (
                !article.title.includes(item.surface || nameBn) &&
                !article.body.includes(item.surface || nameBn)
              ) {
                continue;
              }
              const allowedTypes = new Set(['person', 'organization', 'location', 'policy', 'role']);
              const entityType = allowedTypes.has(item.type || '')
                ? (item.type as ExtractedEntity['type'])
                : 'other';
              entities.push({
                entityId: null,
                surface: item.surface || nameBn,
                canonicalBn: nameBn,
                canonicalEn: item.canonicalEn || nameBn,
                type: entityType,
                linkConfidence: 0.78,
                inLead: article.lead.includes(item.surface || nameBn),
                aliases: [item.surface || nameBn, item.canonicalEn || nameBn].filter(Boolean),
              });
              existingSurfaces.add(nameBn.toLowerCase());
            }
            analysisMode = 'gemini_plus_structured';
          }
        } catch {
          // Graceful fallback to deterministic extraction; never block ingestion
        }
      }
    }

    const matchInfo = this.matchAgainstExistingStories(article, entities, eventSignature);

    const context: StoryIntelligenceContext = {
      articleId: article.id,
      storyId: matchInfo.storyId,
      title: article.title,
      lead: article.lead,
      entities,
      eventSignature,
      claims,
      existingStoryContext: matchInfo.existingStoryContext,
      storyRelation: matchInfo.relation,
      matchedStoryTitle: matchInfo.matchedStoryTitle,
      analysisMode,
    };

    this.store.saveStoryIntelligence(context);
    this.store.appendOutboxEvent('story_intelligence.article_handed_off', {
      articleId: article.id,
      storyId: context.storyId,
      relation: context.storyRelation,
      eventType: context.eventSignature.eventType,
      eventPhase: context.eventSignature.eventPhase,
      entityCount: context.entities.length,
      claimCount: context.claims.length,
    });

    return context;
  }
}
