import React, { useEffect, useState } from 'react';
import { ImageOff, Search, X } from 'lucide-react';
import type {
  ArticleSummary,
  DiscoveryEngineType,
  ImageExtractionStatus,
} from '../types/discovery.ts';

interface ProvenanceAndArticlesPanelProps {
  articles: ArticleSummary[];
  selectedArticleId: string | null;
  onSelectArticle: (id: string | null) => void;
}

interface ArticleExplanation {
  article: ArticleSummary;
  source: { name: string; nameBn: string; domain: string } | null;
  versions: Array<{ id: string; version: number; title: string; capturedAt: string }>;
  storyIntelligence: ArticleSummary['storyIntelligence'];
  provenance: Array<{
    id: string;
    engine: DiscoveryEngineType;
    discoveryDepth: number;
    relevanceScore: number | null;
    explanation: string;
    discoveredAt: string;
    parentArticleTitle: string | null;
    searchQueryText: string | null;
  }>;
}

const ImagePreviewBox: React.FC<{
  url: string | null;
  alt: string | null;
  validationStatus: string;
  validationError: string | null;
}> = ({ url, alt, validationStatus, validationError }) => {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [url]);

  if (!url) {
    return (
      <div className="border border-dashed border-slate-300 rounded-md p-4 bg-slate-50 flex items-center gap-3 text-xs text-slate-600">
        <ImageOff className="w-4 h-4 text-slate-400 shrink-0" />
        <div>
          <div className="font-medium text-slate-800">No main article image extracted</div>
          <div>Reported honestly as null (logos, ads, and avatars were excluded).</div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {!imgError ? (
        <div className="border border-slate-200 rounded-md overflow-hidden bg-slate-100 max-h-52 flex items-center justify-center">
          <img
            src={url}
            alt={alt || 'Extracted article lead image'}
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            className="max-h-52 w-full object-cover"
          />
        </div>
      ) : (
        <div className="border border-amber-200 rounded-md p-3 bg-amber-50/70 text-xs text-amber-900 space-y-1">
          <div className="font-semibold">
            External preview unavailable in sandbox ({validationStatus})
          </div>
          <div className="font-mono break-all text-slate-700">{url}</div>
          {validationError && <div className="text-amber-800">{validationError}</div>}
        </div>
      )}
    </div>
  );
};

export const ProvenanceAndArticlesPanel: React.FC<ProvenanceAndArticlesPanelProps> = ({
  articles,
  selectedArticleId,
  onSelectArticle,
}) => {
  const [engineFilter, setEngineFilter] = useState<'all' | DiscoveryEngineType>('all');
  const [completenessFilter, setCompletenessFilter] = useState<string>('all');
  const [imageFilter, setImageFilter] = useState<'all' | ImageExtractionStatus>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [explanation, setExplanation] = useState<ArticleExplanation | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [previewMode, setPreviewMode] = useState<'blocks' | 'raw_diff'>('blocks');

  useEffect(() => {
    if (!selectedArticleId) {
      setExplanation(null);
      return;
    }
    setLoadingDetail(true);
    fetch(`/api/articles/${encodeURIComponent(selectedArticleId)}/explain`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => setExplanation(data))
      .catch(() => setExplanation(null))
      .finally(() => setLoadingDetail(false));
  }, [selectedArticleId]);

  const filtered = articles.filter((a) => {
    if (engineFilter !== 'all' && !a.enginesDiscoveredBy.includes(engineFilter)) {
      return false;
    }
    if (completenessFilter !== 'all' && a.extractionStatus !== completenessFilter) {
      return false;
    }
    if (imageFilter !== 'all' && a.imageExtractionStatus !== imageFilter) {
      return false;
    }
    if (searchTerm.trim()) {
      const q = searchTerm.toLowerCase();
      return (
        a.title.toLowerCase().includes(q) ||
        a.sourceName.toLowerCase().includes(q) ||
        a.canonicalUrl.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const detail = explanation?.article ?? null;

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-lg px-5 py-4">
        <h2 className="text-base font-semibold text-slate-900">
          Article Quality, Completeness & Image URL Inspector
        </h2>
        <p className="text-xs text-slate-600 mt-0.5">
          Every canonical article includes ordered full-text blocks, separated main vs body image URLs with validation probes, filtered non-article image audit, extraction diagnostics, raw-vs-normalized snapshot diff, and Story Intelligence provenance.
        </p>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className={selectedArticleId ? 'xl:col-span-5 space-y-4' : 'xl:col-span-12 space-y-4'}>
          {/* Filters Bar */}
          <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {[
                  { id: 'all', label: 'All Engines' },
                  { id: 'homepage_discovery', label: 'Engine 1' },
                  { id: 'search_discovery', label: 'Engine 2' },
                  { id: 'context_discovery', label: 'Engine 3' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setEngineFilter(tab.id as 'all' | DiscoveryEngineType)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      engineFilter === tab.id
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={completenessFilter}
                  onChange={(e) => setCompletenessFilter(e.target.value)}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                >
                  <option value="all">All Statuses</option>
                  <option value="complete">complete</option>
                  <option value="image_missing">image_missing</option>
                  <option value="partial">partial</option>
                  <option value="metadata_only">metadata_only</option>
                </select>

                <select
                  value={imageFilter}
                  onChange={(e) => setImageFilter(e.target.value as 'all' | ImageExtractionStatus)}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                >
                  <option value="all">All Image States</option>
                  <option value="extracted">Image Extracted</option>
                  <option value="missing">Image Missing</option>
                  <option value="filtered_only">Filtered Non-Article Only</option>
                </select>
              </div>
            </div>

            <div className="relative w-full">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Filter by headline, newspaper, or URL..."
                className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>
          </section>

          {/* Articles List */}
          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            {filtered.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No canonical articles match the active filters. Run Engine 1, 2, or 3 first.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 max-h-[760px] overflow-y-auto">
                {filtered.map((art) => {
                  const isSelected = selectedArticleId === art.id;
                  return (
                    <button
                      key={art.id}
                      type="button"
                      onClick={() => onSelectArticle(art.id)}
                      className={`w-full text-left px-5 py-4 transition-colors block ${
                        isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="text-sm font-semibold text-slate-900 leading-snug">
                            {art.title}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                            <span className="font-medium text-slate-800">{art.sourceName}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              {art.paragraphCount} paras · {art.wordCount} words
                            </span>
                            <span aria-hidden="true">·</span>
                            <span
                              className={`font-mono font-medium ${
                                art.extractionStatus === 'complete'
                                  ? 'text-emerald-700'
                                  : art.extractionStatus === 'image_missing' ||
                                      art.extractionStatus === 'partial'
                                    ? 'text-amber-700'
                                    : 'text-slate-600'
                              }`}
                            >
                              {art.extractionStatus}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span
                              className={`font-mono ${
                                art.imageExtractionStatus === 'extracted'
                                  ? 'text-emerald-700'
                                  : 'text-amber-700'
                              }`}
                            >
                              img: {art.imageExtractionStatus}
                              {art.imageValidationStatus !== 'not_applicable'
                                ? ` (${art.imageValidationStatus})`
                                : ''}
                            </span>
                          </div>
                        </div>
                        <div className="shrink-0 text-xs font-mono tabular-nums text-slate-500">
                          {art.provenanceCount} origin{art.provenanceCount === 1 ? '' : 's'}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Rich Quality, Image & Provenance Inspector */}
        {selectedArticleId && (
          <aside className="xl:col-span-7 bg-white border border-slate-200 rounded-lg p-6 space-y-6">
            <div className="flex items-start justify-between gap-3 pb-4 border-b border-slate-200">
              <div className="min-w-0">
                <div className="text-xs font-medium text-blue-700">
                  Article Quality, Image Intelligence & Provenance Inspector
                </div>
                <h3 className="text-base font-semibold text-slate-900 mt-1">
                  {detail?.title ?? 'Loading article trace...'}
                </h3>
                {detail?.alternativeTitle && (
                  <div className="text-xs text-slate-500 mt-0.5">
                    Alt headline: {detail.alternativeTitle}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => onSelectArticle(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-md shrink-0"
                aria-label="Close inspector"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {loadingDetail || !explanation || !detail ? (
              <div className="py-10 text-sm text-slate-500 text-center">
                Loading full extraction diagnostics, image intelligence, and Story Intelligence data...
              </div>
            ) : (
              <div className="space-y-6 text-xs">
                {/* 1. Article Identity */}
                <section className="space-y-2">
                  <div className="font-semibold text-slate-900">1. Article Identity</div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 border border-slate-200 rounded-md p-3">
                    <div>
                      <div className="text-slate-500">Source</div>
                      <div className="font-medium text-slate-900">
                        {explanation.source?.name ?? detail.sourceId}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Language / Category</div>
                      <div className="font-mono text-slate-900">
                        {detail.language} · {detail.category || 'general'}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Author / Byline</div>
                      <div className="text-slate-900 truncate">{detail.byline || 'Not listed'}</div>
                    </div>
                    <div>
                      <div className="text-slate-500">Published At</div>
                      <div className="font-mono text-slate-900 truncate">
                        {detail.publishedAt
                          ? new Date(detail.publishedAt).toLocaleString()
                          : 'Unknown'}
                      </div>
                    </div>
                  </div>
                  <div className="font-mono text-slate-600 break-all">
                    Canonical: {detail.canonicalUrl}
                  </div>
                  {detail.originalUrl && detail.originalUrl !== detail.canonicalUrl && (
                    <div className="font-mono text-slate-500 break-all">
                      Original: {detail.originalUrl}
                    </div>
                  )}
                </section>

                {/* 2. Content Metrics & Completeness */}
                <section className="space-y-2 pt-4 border-t border-slate-200">
                  <div className="font-semibold text-slate-900">2. Content Completeness & Metrics</div>
                  <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 bg-slate-50 border border-slate-200 rounded-md p-3 font-mono tabular-nums">
                    <div>
                      <div className="text-slate-500 font-sans">Completeness</div>
                      <div className="font-semibold text-slate-900">{detail.contentCompleteness}</div>
                    </div>
                    <div>
                      <div className="text-slate-500 font-sans">Extraction Status</div>
                      <div className="font-semibold text-slate-900">{detail.extractionStatus}</div>
                    </div>
                    <div>
                      <div className="text-slate-500 font-sans">Paragraphs</div>
                      <div className="font-semibold text-slate-900">{detail.paragraphCount}</div>
                    </div>
                    <div>
                      <div className="text-slate-500 font-sans">Words</div>
                      <div className="font-semibold text-slate-900">{detail.wordCount}</div>
                    </div>
                    <div>
                      <div className="text-slate-500 font-sans">Characters</div>
                      <div className="font-semibold text-slate-900">{detail.charCount}</div>
                    </div>
                    <div>
                      <div className="text-slate-500 font-sans">Lead / Retention</div>
                      <div className="font-semibold text-slate-900">
                        {detail.leadExtracted ? 'lead ok' : 'short'} · {detail.retentionApplied}
                      </div>
                    </div>
                  </div>
                </section>

                {/* 3. Image URL Intelligence */}
                <section className="space-y-3 pt-4 border-t border-slate-200">
                  <div className="flex items-center justify-between">
                    <div className="font-semibold text-slate-900">
                      3. Image URL Intelligence ({detail.imageExtractionStatus})
                    </div>
                    <div className="font-mono text-slate-600">
                      method: {detail.mainImageExtractionMethod} · validation:{' '}
                      <span
                        className={
                          detail.imageValidationStatus === 'valid'
                            ? 'text-emerald-700 font-semibold'
                            : detail.imageValidationStatus === 'unreachable'
                              ? 'text-red-700 font-semibold'
                              : 'text-slate-700'
                        }
                      >
                        {detail.imageValidationStatus}
                      </span>
                    </div>
                  </div>

                  <ImagePreviewBox
                    url={detail.mainImageUrl}
                    alt={detail.mainImageAlt}
                    validationStatus={detail.imageValidationStatus}
                    validationError={detail.imageValidationError}
                  />

                  {detail.mainImageUrl && (
                    <div className="bg-slate-50 border border-slate-200 rounded-md p-3 space-y-1">
                      <div className="font-mono text-slate-800 break-all">
                        Main Image URL: {detail.mainImageUrl}
                      </div>
                      <div className="text-slate-600">
                        Caption: {detail.mainImageCaption || '—'} · Alt:{' '}
                        {detail.mainImageAlt || '—'} · Credit: {detail.mainImageCredit || '—'}
                        {detail.mainImageWidth || detail.mainImageHeight
                          ? ` · ${detail.mainImageWidth ?? '?'}×${detail.mainImageHeight ?? '?'}`
                          : ''}
                      </div>
                      <div className="font-mono text-slate-500">
                        Methods attempted: {detail.imageExtractionMethodsAttempted.join(' → ') || '—'}
                      </div>
                      {(detail.ogImageUrl || detail.twitterImageUrl || detail.featuredImageUrl) && (
                        <div className="font-mono text-slate-500 space-y-0.5 pt-1">
                          {detail.featuredImageUrl && (
                            <div className="truncate">featured: {detail.featuredImageUrl}</div>
                          )}
                          {detail.ogImageUrl && <div className="truncate">og:image: {detail.ogImageUrl}</div>}
                          {detail.twitterImageUrl && (
                            <div className="truncate">twitter:image: {detail.twitterImageUrl}</div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Separated Body Images */}
                  {detail.bodyImages.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="font-medium text-slate-700">
                        In-Body Article Images ({detail.bodyImages.length}, separated from Main Image)
                      </div>
                      <div className="divide-y divide-slate-200 border border-slate-200 rounded-md">
                        {detail.bodyImages.map((img, i) => (
                          <div key={`${img.url}-${i}`} className="p-2.5 space-y-0.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-slate-800 break-all">{img.url}</span>
                              <span className="font-mono text-slate-500 shrink-0">
                                pos #{img.positionInBody} · {img.validationStatus}
                              </span>
                            </div>
                            {(img.caption || img.credit) && (
                              <div className="text-slate-600">
                                {img.caption || ''} {img.credit ? `(${img.credit})` : ''}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Filtered Non-Article Image Candidates Audit */}
                  {detail.extractionDiagnostics?.filteredImageCandidates?.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="font-medium text-slate-700">
                        Rejected Non-Article Image Candidates (
                        {detail.extractionDiagnostics.filteredImageCandidates.length})
                      </div>
                      <div className="divide-y divide-slate-200 border border-slate-200 rounded-md bg-slate-50">
                        {detail.extractionDiagnostics.filteredImageCandidates.map((c, idx) => (
                          <div
                            key={`${c.url}-${idx}`}
                            className="p-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                          >
                            <span className="font-mono text-slate-600 break-all">{c.url}</span>
                            <span className="text-amber-800 shrink-0">{c.reason}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </section>

                {/* 4. Extraction Diagnostics */}
                {detail.extractionDiagnostics && (
                  <section className="space-y-2 pt-4 border-t border-slate-200">
                    <div className="flex items-center justify-between">
                      <div className="font-semibold text-slate-900">4. Extraction Diagnostics</div>
                      <div className="font-mono text-slate-500">
                        {detail.adapterKey} ({detail.adapterVersion}) ·{' '}
                        {detail.extractionDiagnostics.processingDurationMs} ms
                      </div>
                    </div>
                    <div className="bg-slate-50 border border-slate-200 rounded-md p-3 space-y-1.5">
                      <div className="font-mono text-slate-700">
                        Method: {detail.extractionDiagnostics.extractionMethodUsed} · Metadata: JSON-LD{' '}
                        {detail.extractionDiagnostics.metadataResults.jsonLdFound ? 'yes' : 'no'} ·
                        OpenGraph{' '}
                        {detail.extractionDiagnostics.metadataResults.openGraphFound ? 'yes' : 'no'} ·
                        Twitter{' '}
                        {detail.extractionDiagnostics.metadataResults.twitterCardFound ? 'yes' : 'no'} ·
                        Canonical{' '}
                        {detail.extractionDiagnostics.metadataResults.canonicalLinkFound ? 'yes' : 'no'}
                      </div>
                      {detail.extractionDiagnostics.failedSelectors.length > 0 && (
                        <div className="font-mono text-slate-500">
                          Selectors missed: {detail.extractionDiagnostics.failedSelectors.join(', ')}
                        </div>
                      )}
                      {detail.extractionDiagnostics.warnings.length > 0 && (
                        <div className="text-amber-800">
                          Warnings: {detail.extractionDiagnostics.warnings.join(' | ')}
                        </div>
                      )}
                    </div>
                  </section>
                )}

                {/* 5. Ordered Article Preview vs Raw Snapshot Diff */}
                <section className="space-y-2 pt-4 border-t border-slate-200">
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-semibold text-slate-900">
                      5. Ordered Full-Text Blocks & Raw Snapshot Diff
                    </div>
                    <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
                      <button
                        type="button"
                        onClick={() => setPreviewMode('blocks')}
                        className={`px-2.5 py-1 text-xs font-medium rounded ${
                          previewMode === 'blocks' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                        }`}
                      >
                        Ordered Preview ({detail.contentBlocks?.length ?? 0})
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewMode('raw_diff')}
                        className={`px-2.5 py-1 text-xs font-medium rounded ${
                          previewMode === 'raw_diff'
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600'
                        }`}
                      >
                        Raw vs Normalized Diff
                      </button>
                    </div>
                  </div>

                  {previewMode === 'blocks' ? (
                    <div className="border border-slate-200 rounded-md p-4 space-y-3 max-h-80 overflow-y-auto bg-white">
                      {(detail.contentBlocks?.length ?? 0) === 0 ? (
                        <p className="text-slate-700 leading-relaxed whitespace-pre-line">
                          {detail.body}
                        </p>
                      ) : (
                        detail.contentBlocks.map((block) => {
                          if (block.type === 'heading' || block.type === 'subheading') {
                            return (
                              <h4
                                key={block.order}
                                className="text-sm font-semibold text-slate-900 pt-1"
                              >
                                <span className="font-mono text-[11px] text-slate-400 mr-2">
                                  [{block.order} · {block.type}]
                                </span>
                                {block.text}
                              </h4>
                            );
                          }
                          if (block.type === 'blockquote') {
                            return (
                              <blockquote
                                key={block.order}
                                className="border-l-2 border-blue-700 pl-3 italic text-slate-700"
                              >
                                {block.text}
                              </blockquote>
                            );
                          }
                          if (block.type === 'list' && block.items) {
                            return (
                              <ul key={block.order} className="list-disc pl-5 space-y-1 text-slate-700">
                                {block.items.map((item, idx) => (
                                  <li key={idx}>{item}</li>
                                ))}
                              </ul>
                            );
                          }
                          return (
                            <p key={block.order} className="text-slate-800 leading-relaxed text-sm">
                              {block.text}
                            </p>
                          );
                        })
                      )}
                    </div>
                  ) : (
                    <div className="border border-slate-200 rounded-md p-4 bg-slate-50 space-y-2 font-mono text-xs">
                      {!detail.rawSnapshot ? (
                        <div className="text-slate-500">No raw snapshot recorded for this article.</div>
                      ) : (
                        <>
                          <div>Selector used: {detail.rawSnapshot.selectorUsed}</div>
                          <div>Raw HTML SHA-256: {detail.rawSnapshot.rawHtmlHash.slice(0, 24)}…</div>
                          <div>
                            Raw paragraphs: {detail.rawSnapshot.rawParagraphCount} → Normalized:{' '}
                            {detail.paragraphCount}
                          </div>
                          <div>
                            Stripped boilerplate lines:{' '}
                            {detail.rawSnapshot.strippedBoilerplateLines.length > 0
                              ? detail.rawSnapshot.strippedBoilerplateLines.join(' | ')
                              : 'none'}
                          </div>
                          <div className="pt-2 border-t border-slate-200 text-slate-700 whitespace-pre-wrap font-sans">
                            <span className="font-mono font-semibold text-slate-500 block mb-1">
                              Raw Body Excerpt:
                            </span>
                            {detail.rawSnapshot.rawBodyExcerpt}
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </section>

                {/* 6. Discovery Provenance & Story Intelligence v2 */}
                <section className="space-y-3 pt-4 border-t border-slate-200">
                  <div className="font-semibold text-slate-900">
                    6. Discovery Provenance ({explanation.provenance.length}) & Story Intelligence v2
                  </div>
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-md px-3">
                    {explanation.provenance.map((p) => (
                      <div key={p.id} className="py-2 space-y-0.5">
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-medium text-slate-900">{p.engine}</span>
                          <span className="font-mono tabular-nums text-slate-500">
                            depth {p.discoveryDepth}
                            {p.relevanceScore !== null ? ` · rel ${p.relevanceScore.toFixed(2)}` : ''}
                          </span>
                        </div>
                        <div className="text-slate-600">{p.explanation}</div>
                        {p.searchQueryText && (
                          <div className="text-slate-500">
                            Query: <span className="text-slate-800 font-medium">“{p.searchQueryText}”</span>
                          </div>
                        )}
                        {p.parentArticleTitle && (
                          <div className="text-slate-500">
                            Parent article: <span className="text-slate-800">{p.parentArticleTitle}</span>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>

                  {explanation.storyIntelligence && (
                    <div className="bg-slate-50 border border-slate-200 rounded-md p-3 space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-800">
                          Story Relation: {explanation.storyIntelligence.storyRelation}
                        </span>
                        <span className="font-mono text-slate-500">
                          {explanation.storyIntelligence.analysisMode}
                        </span>
                      </div>
                      <div className="text-slate-700">
                        Event Phase:{' '}
                        <span className="font-mono">
                          {explanation.storyIntelligence.eventSignature.eventPhase}
                        </span>{' '}
                        · Entities:{' '}
                        {explanation.storyIntelligence.entities.map((e) => e.canonicalBn).join(', ') ||
                          'none'}
                      </div>
                    </div>
                  )}
                </section>
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
};
