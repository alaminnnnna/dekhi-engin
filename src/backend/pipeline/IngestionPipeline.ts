import crypto from 'node:crypto';
import type {
  ArticleExtractionStatus,
  CanonicalArticleRecord,
  ContentBlock,
  ContentCompleteness,
  DiscoveryEngineType,
  ImageExtractionStatus,
  IngestionResult,
  RawArticle,
} from '../types.ts';
import { DiscoveryStore } from '../storage/DiscoveryStore.ts';
import { DedupService } from './DedupService.ts';
import {
  computeSha256,
  computeSimHash64,
  countWords,
  detectLanguage,
  extractLead,
  normalizeBanglaUnicode,
  normalizeUrl,
  stripBoilerplateWithAudit,
  toAsciiNumerals,
} from './TextNormalizer.ts';
import { StoryIntelligenceBridge } from '../integration/StoryIntelligenceBridge.ts';

export interface IngestionProvenanceInput {
  engine: DiscoveryEngineType;
  discoveredUrlId: string;
  sourceId: string;
  runId: string | null;
  parentArticleId?: string | null;
  parentStoryId?: string | null;
  searchQueryId?: string | null;
  contextQueryId?: string | null;
  discoveryDepth?: number;
  contextGenerationVersion?: string | null;
  relevanceScore?: number | null;
  explanation: string;
}

export class IngestionPipeline {
  private readonly dedup = new DedupService();

  constructor(
    private readonly store: DiscoveryStore,
    private readonly intelligenceBridge: StoryIntelligenceBridge,
  ) {}

  async ingest(
    raw: RawArticle,
    provenance: IngestionProvenanceInput,
    options?: { useGemini?: boolean },
  ): Promise<IngestionResult> {
    const sourceEntry = this.store.getSourceById(raw.sourceId);
    if (!sourceEntry) {
      throw new Error(`Unknown sourceId in IngestionPipeline: ${raw.sourceId}`);
    }

    // 1. URL Normalization
    const originalUrl = raw.originalUrl || raw.url;
    const canonicalUrl = normalizeUrl(raw.canonicalUrl || raw.url);

    // 2. Universal RawArticle schema validation & normalization
    const cleanTitle = normalizeBanglaUnicode(raw.title);
    const { cleaned: normalizedBody, strippedLines } = stripBoilerplateWithAudit(
      normalizeBanglaUnicode(raw.body),
    );
    let cleanBody = normalizedBody;

    if (!cleanTitle || !cleanBody) {
      const prov = this.store.recordProvenance({
        articleId: null,
        discoveredUrlId: provenance.discoveredUrlId,
        engine: provenance.engine,
        sourceId: provenance.sourceId,
        runId: provenance.runId,
        parentArticleId: provenance.parentArticleId ?? null,
        parentStoryId: provenance.parentStoryId ?? null,
        searchQueryId: provenance.searchQueryId ?? null,
        contextQueryId: provenance.contextQueryId ?? null,
        discoveryDepth: provenance.discoveryDepth ?? 0,
        contextGenerationVersion: provenance.contextGenerationVersion ?? null,
        relevanceScore: provenance.relevanceScore ?? null,
        explanation: `${provenance.explanation} [Rejected: empty title or body]`,
      });
      this.store.appendLog({
        level: 'warn',
        runId: provenance.runId,
        engine: provenance.engine,
        sourceId: provenance.sourceId,
        stage: 'ingestion',
        url: canonicalUrl,
        message: 'Rejected extracted article due to empty title or body.',
        errorCode: 'EMPTY_EXTRACTION',
      });
      return {
        status: 'rejected_quality',
        article: null,
        versionCreated: false,
        provenanceId: prov.id,
        storyIntelligence: null,
        reason: 'Missing required title or body after extraction.',
      };
    }

    // Build / normalize ordered ContentBlocks cleanly
    let contentBlocks: ContentBlock[] =
      raw.contentBlocks && raw.contentBlocks.length > 0
        ? raw.contentBlocks.map((b, idx) => ({
            ...b,
            order: idx,
            text: normalizeBanglaUnicode(b.text),
          }))
        : cleanBody
            .split(/\n+/)
            .map((p) => p.trim())
            .filter(Boolean)
            .map((p, idx) => ({
              order: idx,
              type: 'paragraph' as const,
              text: p,
            }));

    // 3. Legal / Content Retention compliance check without corrupting diagnostics
    const retention = sourceEntry.config.retentionPolicy;
    const warnings = [...(raw.extractionDiagnostics?.warnings ?? [])];

    if (retention === 'metadata_only') {
      cleanBody = cleanTitle;
      contentBlocks = [{ order: 0, type: 'heading', text: cleanTitle }];
      warnings.push('Retention policy metadata_only enforced: full body excluded from storage.');
    } else if (retention === 'excerpt_only') {
      cleanBody = cleanBody.slice(0, 400);
      contentBlocks = [{ order: 0, type: 'paragraph', text: cleanBody }];
      warnings.push('Retention policy excerpt_only enforced: body capped at 400 chars.');
    }

    // 4. Bangla & multilingual normalization + dual numeral index + completeness metrics
    const bodyDualNumerals = toAsciiNumerals(cleanBody);
    const wordCount = countWords(cleanBody);
    const charCount = cleanBody.length;
    const paragraphCount =
      contentBlocks.filter((b) => b.type === 'paragraph').length ||
      cleanBody.split(/\n+/).filter((p) => p.trim().length > 0).length;

    const quality: CanonicalArticleRecord['quality'] =
      wordCount < 18 ? 'low' : wordCount < 45 ? 'medium' : 'high';
    const lead = normalizeBanglaUnicode(raw.lead || extractLead(cleanBody, 2));
    const leadExtracted = raw.leadExtracted ?? lead.length >= 25;
    const language = raw.language || detectLanguage(`${cleanTitle} ${cleanBody}`);

    const mainImageUrl = raw.mainImageUrl ?? null;
    const imageExtractionStatus: ImageExtractionStatus =
      raw.imageExtractionStatus ??
      (mainImageUrl
        ? 'extracted'
        : (raw.extractionDiagnostics?.filteredImageCandidates.length ?? 0) > 0
          ? 'filtered_only'
          : 'missing');

    let contentCompleteness: ContentCompleteness =
      raw.contentCompleteness ??
      (paragraphCount >= 2 && charCount >= 220 ? 'complete' : charCount < 120 ? 'metadata_only' : 'partial');
    if (retention === 'metadata_only') {
      contentCompleteness = 'metadata_only';
    } else if (retention === 'excerpt_only' && contentCompleteness === 'complete') {
      contentCompleteness = 'partial';
    }

    const extractionStatus: ArticleExtractionStatus =
      retention === 'metadata_only'
        ? 'metadata_only'
        : retention === 'excerpt_only'
          ? 'partial'
          : contentCompleteness === 'complete' && !mainImageUrl
            ? 'image_missing'
            : raw.extractionStatus ?? contentCompleteness;

    const diagnostics = {
      adapterKey: raw.adapterKey ?? sourceEntry.config.adapterKey,
      adapterVersion: raw.adapterVersion ?? `${sourceEntry.config.adapterKey}-v2.0`,
      extractionMethodUsed: raw.extractionMethod ?? 'adapter_extract',
      metadataResults: raw.extractionDiagnostics?.metadataResults ?? {
        jsonLdFound: false,
        openGraphFound: Boolean(raw.ogImageUrl),
        twitterCardFound: Boolean(raw.twitterImageUrl),
        canonicalLinkFound: Boolean(raw.canonicalUrl),
      },
      failedSelectors: raw.extractionDiagnostics?.failedSelectors ?? [],
      warnings,
      filteredImageCandidates: raw.extractionDiagnostics?.filteredImageCandidates ?? [],
      processingDurationMs: raw.extractionDiagnostics?.processingDurationMs ?? 0,
    };

    const rawSnapshot = raw.rawSnapshot
      ? {
          ...raw.rawSnapshot,
          strippedBoilerplateLines:
            raw.rawSnapshot.strippedBoilerplateLines.length > 0
              ? raw.rawSnapshot.strippedBoilerplateLines
              : strippedLines,
        }
      : null;

    // 5. O(1) + 4-band SimHash LSH Exact / Near-Duplicate / Syndication evaluation
    const contentHash = computeSha256(`${cleanTitle}\n${cleanBody}`);
    const simhash = computeSimHash64(`${cleanTitle}\n${cleanBody}`);

    const dedupResult = this.dedup.evaluateIndexed(
      {
        sourceId: raw.sourceId,
        canonicalUrl,
        contentHash,
        simhash,
        byline: raw.byline ?? null,
        dateline: raw.dateline ?? null,
        body: cleanBody,
      },
      this.store,
    );

    if (dedupResult.kind === 'exact_url' || dedupResult.kind === 'exact_content') {
      const target = dedupResult.matchedArticle!;
      this.store.updateDiscoveredUrl(provenance.discoveredUrlId, {
        articleId: target.id,
        fetchStatus: 'fetched',
      });
      const prov = this.store.recordProvenance({
        articleId: target.id,
        discoveredUrlId: provenance.discoveredUrlId,
        engine: provenance.engine,
        sourceId: provenance.sourceId,
        runId: provenance.runId,
        parentArticleId: provenance.parentArticleId ?? null,
        parentStoryId: provenance.parentStoryId ?? null,
        searchQueryId: provenance.searchQueryId ?? null,
        contextQueryId: provenance.contextQueryId ?? null,
        discoveryDepth: provenance.discoveryDepth ?? 0,
        contextGenerationVersion: provenance.contextGenerationVersion ?? null,
        relevanceScore: provenance.relevanceScore ?? null,
        explanation: provenance.explanation,
      });
      this.store.linkProvenanceToArticle(provenance.discoveredUrlId, target.id);
      const intel = this.store.getStoryIntelligence(target.id);
      return {
        status: 'duplicate_exact',
        article: target,
        versionCreated: false,
        provenanceId: prov.id,
        storyIntelligence: intel,
        reason: `Exact duplicate of canonical article ${target.id}; provenance recorded without creating duplicate article.`,
      };
    }

    // 6. Article version detection (same source update)
    if (dedupResult.kind === 'same_source_update' && dedupResult.matchedArticle) {
      const updated = this.store.updateArticleVersion(dedupResult.matchedArticle.id, {
        title: cleanTitle,
        alternativeTitle: raw.alternativeTitle ? normalizeBanglaUnicode(raw.alternativeTitle) : null,
        lead,
        body: cleanBody,
        bodyDualNumerals,
        contentBlocks,
        paragraphCount,
        charCount,
        leadExtracted,
        contentHash,
        simhash,
        updatedAt: raw.updatedAt ?? new Date().toISOString(),
        wordCount,
        mainImageUrl,
        ogImageUrl: raw.ogImageUrl ?? null,
        twitterImageUrl: raw.twitterImageUrl ?? null,
        featuredImageUrl: raw.featuredImageUrl ?? null,
        mainImageCaption: raw.mainImageCaption ?? null,
        mainImageAlt: raw.mainImageAlt ?? null,
        mainImageCredit: raw.mainImageCredit ?? null,
        mainImageWidth: raw.mainImageWidth ?? null,
        mainImageHeight: raw.mainImageHeight ?? null,
        mainImageExtractionMethod: raw.mainImageExtractionMethod ?? 'none',
        imageExtractionStatus,
        imageValidationStatus:
          raw.imageValidationStatus ?? (mainImageUrl ? 'unverified' : 'not_applicable'),
        imageValidationError: raw.imageValidationError ?? null,
        imageExtractionMethodsAttempted: raw.imageExtractionMethodsAttempted ?? [],
        bodyImages: raw.bodyImages ?? [],
        contentCompleteness,
        extractionStatus,
        extractionMethod: diagnostics.extractionMethodUsed,
        adapterKey: diagnostics.adapterKey,
        adapterVersion: diagnostics.adapterVersion,
        extractionDiagnostics: diagnostics,
        rawSnapshot,
      });

      const target = updated!.article;
      this.store.updateDiscoveredUrl(provenance.discoveredUrlId, {
        articleId: target.id,
        fetchStatus: 'fetched',
      });
      const prov = this.store.recordProvenance({
        articleId: target.id,
        discoveredUrlId: provenance.discoveredUrlId,
        engine: provenance.engine,
        sourceId: provenance.sourceId,
        runId: provenance.runId,
        parentArticleId: provenance.parentArticleId ?? null,
        parentStoryId: provenance.parentStoryId ?? null,
        searchQueryId: provenance.searchQueryId ?? null,
        contextQueryId: provenance.contextQueryId ?? null,
        discoveryDepth: provenance.discoveryDepth ?? 0,
        contextGenerationVersion: provenance.contextGenerationVersion ?? null,
        relevanceScore: provenance.relevanceScore ?? null,
        explanation: `${provenance.explanation} (Article update detected -> version v${target.ingestVersion})`,
      });
      const intel = await this.intelligenceBridge.handoffArticle(target, options);
      this.store.emitTelemetry({
        type: 'article.ingested',
        runId: provenance.runId,
        engine: provenance.engine,
        payload: {
          articleId: target.id,
          sourceId: target.sourceId,
          status: 'updated',
          extractionStatus: target.extractionStatus,
          imageExtractionStatus: target.imageExtractionStatus,
        },
      });
      return {
        status: 'updated',
        article: target,
        versionCreated: true,
        provenanceId: prov.id,
        storyIntelligence: intel,
        reason: `Article content updated on ${sourceEntry.source.name}; archived previous version and incremented to v${target.ingestVersion}.`,
      };
    }

    // 7. Canonical DB Persistence (new article; cross-source near-duplicate preserves distinct publisher record under shared independenceGroupId)
    const newArticle: CanonicalArticleRecord = {
      id: crypto.randomUUID(),
      sourceId: raw.sourceId,
      canonicalUrl,
      originalUrl,
      contentHash,
      simhash,
      title: cleanTitle,
      alternativeTitle: raw.alternativeTitle ? normalizeBanglaUnicode(raw.alternativeTitle) : null,
      lead,
      body: cleanBody,
      bodyDualNumerals,
      contentBlocks,
      paragraphCount,
      charCount,
      leadExtracted,
      byline: raw.byline ? normalizeBanglaUnicode(raw.byline) : null,
      dateline: raw.dateline ? normalizeBanglaUnicode(raw.dateline) : null,
      publishedAt: raw.publishedAt ?? null,
      updatedAt: raw.updatedAt ?? null,
      category: raw.category ? normalizeBanglaUnicode(raw.category) : null,
      tags: raw.tags ?? [],
      language,
      quality,
      wordCount,
      independenceGroupId: dedupResult.independenceGroupId,
      originArticleId: dedupResult.originArticleId,
      syndicationHint: dedupResult.syndicationHint,
      ingestVersion: 1,
      retentionApplied: retention,
      storyId: null,
      storyRelation: null,
      createdAt: new Date().toISOString(),
      mainImageUrl,
      ogImageUrl: raw.ogImageUrl ?? null,
      twitterImageUrl: raw.twitterImageUrl ?? null,
      featuredImageUrl: raw.featuredImageUrl ?? null,
      mainImageCaption: raw.mainImageCaption ?? null,
      mainImageAlt: raw.mainImageAlt ?? null,
      mainImageCredit: raw.mainImageCredit ?? null,
      mainImageWidth: raw.mainImageWidth ?? null,
      mainImageHeight: raw.mainImageHeight ?? null,
      mainImageExtractionMethod: raw.mainImageExtractionMethod ?? 'none',
      imageExtractionStatus,
      imageValidationStatus:
        raw.imageValidationStatus ?? (mainImageUrl ? 'unverified' : 'not_applicable'),
      imageValidationError: raw.imageValidationError ?? null,
      imageExtractionMethodsAttempted: raw.imageExtractionMethodsAttempted ?? [],
      bodyImages: raw.bodyImages ?? [],
      contentCompleteness,
      extractionStatus,
      extractionMethod: diagnostics.extractionMethodUsed,
      adapterKey: diagnostics.adapterKey,
      adapterVersion: diagnostics.adapterVersion,
      extractionDiagnostics: diagnostics,
      rawSnapshot,
    };

    const persisted = this.store.insertArticle(newArticle);
    this.store.updateDiscoveredUrl(provenance.discoveredUrlId, {
      articleId: persisted.id,
      fetchStatus: 'fetched',
    });

    const prov = this.store.recordProvenance({
      articleId: persisted.id,
      discoveredUrlId: provenance.discoveredUrlId,
      engine: provenance.engine,
      sourceId: provenance.sourceId,
      runId: provenance.runId,
      parentArticleId: provenance.parentArticleId ?? null,
      parentStoryId: provenance.parentStoryId ?? null,
      searchQueryId: provenance.searchQueryId ?? null,
      contextQueryId: provenance.contextQueryId ?? null,
      discoveryDepth: provenance.discoveryDepth ?? 0,
      contextGenerationVersion: provenance.contextGenerationVersion ?? null,
      relevanceScore: provenance.relevanceScore ?? null,
      explanation: provenance.explanation,
    });
    this.store.linkProvenanceToArticle(provenance.discoveredUrlId, persisted.id);

    this.store.appendOutboxEvent('discovery.article_ingested', {
      articleId: persisted.id,
      sourceId: persisted.sourceId,
      engine: provenance.engine,
      canonicalUrl: persisted.canonicalUrl,
      independenceGroupId: persisted.independenceGroupId,
      syndicationHint: persisted.syndicationHint,
      extractionStatus: persisted.extractionStatus,
      imageExtractionStatus: persisted.imageExtractionStatus,
    });

    // 8. Existing Story Intelligence pipeline handoff
    const intel = await this.intelligenceBridge.handoffArticle(persisted, options);

    const status =
      dedupResult.kind === 'cross_source_near_duplicate' ? 'duplicate_near' : 'created';

    this.store.emitTelemetry({
      type: 'article.ingested',
      runId: provenance.runId,
      engine: provenance.engine,
      payload: {
        articleId: persisted.id,
        sourceId: persisted.sourceId,
        status,
        extractionStatus: persisted.extractionStatus,
        imageExtractionStatus: persisted.imageExtractionStatus,
      },
    });

    return {
      status,
      article: this.store.getArticleById(persisted.id) ?? persisted,
      versionCreated: false,
      provenanceId: prov.id,
      storyIntelligence: intel,
      reason:
        dedupResult.kind === 'cross_source_near_duplicate'
          ? `Ingested as distinct publisher record grouped under independenceGroupId ${persisted.independenceGroupId} (${persisted.syndicationHint}).`
          : 'Normalized, deduplicated, persisted, and handed off to Story Intelligence Engine.',
    };
  }
}
