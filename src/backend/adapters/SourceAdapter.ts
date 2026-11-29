import * as cheerio from 'cheerio';
import type { AnyNode } from 'domhandler';
import type {
  ArticleExtractionDiagnostics,
  ArticleExtractionStatus,
  BodyImageRecord,
  ContentBlock,
  ContentCompleteness,
  DiscoverySourceConfig,
  FilteredImageCandidate,
  ImageExtractionStatus,
  MainImageExtractionMethod,
  RawArticle,
  RawExtractionSnapshot,
  SearchCapabilities,
  SourceRecord,
  UrlClassification,
} from '../types.ts';
import {
  computeSha256,
  detectLanguage,
  extractLead,
  normalizeBanglaUnicode,
  normalizeImageUrl,
  normalizeUrl,
  stripBoilerplateWithAudit,
} from '../pipeline/TextNormalizer.ts';

export interface DiscoveredLinkCandidate {
  rawUrl: string;
  canonicalUrl: string;
  anchorText: string;
  classification: UrlClassification;
  rejectionReason: string | null;
}

export interface SearchHitCandidate {
  url: string;
  canonicalUrl: string;
  title: string;
  snippet: string;
  publishedAt: string | null;
  rank: number;
}

export interface AdapterSearchResponse {
  supported: boolean;
  methodUsed: 'html_search' | 'rss_feed' | 'sitemap_filter' | 'unsupported';
  status: 'success' | 'unsupported' | 'failed';
  reason: string;
  hits: SearchHitCandidate[];
}

export type FetchResourceFn = (
  url: string,
  sourceConfig: DiscoverySourceConfig,
) => Promise<{ ok: boolean; status: number; body: string; error?: string }>;

export interface NewspaperAdapterRule {
  sourceId: string;
  adapterKey: string;
  adapterVersion: string;
  domain: string;
  homepageUrl: string;
  articlePathRegex: RegExp;
  excludePathRegex: RegExp;
  titleSelectors: string[];
  bodySelectors: string[];
  featuredImageSelectors: string[];
  excludeContentSelectors: string[];
  bylineSelectors: string[];
  categorySelectors: string[];
  searchResultSelectors: {
    item: string;
    link: string;
    title: string;
    snippet: string;
  };
  searchCapabilities: SearchCapabilities;
}

const NON_ARTICLE_IMAGE_URL_PATTERNS: Array<{ reason: string; regex: RegExp }> = [
  { reason: 'Newspaper logo or brand mark', regex: /(?:^|\/|[-_])(logo|brand|masthead|site-icon|favicon|wordmark)(?:[-_.]|$)/i },
  { reason: 'Advertisement or sponsor creative', regex: /(?:doubleclick|googlesyndication|adservice|adserver|sponsor|promo-banner|\/ads\/)/i },
  { reason: 'Author or reporter profile avatar', regex: /(?:avatar|author-photo|reporter-pic|profile-pic|user-icon)/i },
  { reason: 'UI icon, sprite, or tracking pixel', regex: /(?:sprite|spacer|1x1|pixel\.gif|placeholder|blank\.png|\.svg(?:\?|$))/i },
];

const DEFAULT_EXCLUDE_SELECTORS = [
  'nav',
  'footer',
  'aside',
  'script',
  'style',
  'noscript',
  '.related-news',
  '.related-articles',
  '.advertisement',
  '.ad-slot',
  '.social-share',
  '.share-buttons',
  '.newsletter-box',
  '.author-bio-card',
];

function parseSrcsetBestUrl(srcset: string): string | null {
  const candidates = srcset
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((entry) => {
      const tokens = entry.split(/\s+/);
      const url = tokens[0] ?? '';
      const descriptor = tokens[1] ?? '';
      let score = 1;
      if (descriptor.endsWith('w')) {
        const w = Number(descriptor.slice(0, -1));
        if (Number.isFinite(w)) score = w;
      } else if (descriptor.endsWith('x')) {
        const mult = Number(descriptor.slice(0, -1));
        if (Number.isFinite(mult)) score = mult * 1000;
      }
      return { url, score };
    })
    .filter((c) => c.url.length > 0);

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0].url;
}

function parseOptionalInt(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return Math.round(val);
  if (typeof val === 'string') {
    const num = Number(val.replace(/px$/i, '').trim());
    if (Number.isFinite(num) && num > 0) return Math.round(num);
  }
  return null;
}

export class ConfigurableNewspaperAdapter {
  constructor(
    public readonly source: SourceRecord,
    public readonly config: DiscoverySourceConfig,
    private readonly rule: NewspaperAdapterRule,
  ) {}

  getAdapterVersion(): string {
    return this.rule.adapterVersion;
  }

  classifyUrlWithReason(
    rawUrl: string,
    anchorText = '',
  ): { classification: UrlClassification; rejectionReason: string | null } {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl, this.config.homepageUrl);
    } catch {
      return { classification: 'unknown', rejectionReason: 'Malformed URL syntax' };
    }

    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const allowedHosts = [this.source.domain, ...(this.source.domainAliases ?? [])].map((d) =>
      d.toLowerCase().replace(/^www\./, ''),
    );
    const samePublisher = allowedHosts.some((d) => host === d || host.endsWith(`.${d}`));

    if (!samePublisher) {
      if (/doubleclick|googlesyndication|adservice|sponsor|promo/i.test(rawUrl)) {
        return {
          classification: 'advertisement',
          rejectionReason: `External ad network domain (${host})`,
        };
      }
      return {
        classification: 'unknown',
        rejectionReason: `External off-domain link (${host})`,
      };
    }

    const p = parsed.pathname.toLowerCase();
    if (p === '/' || p === '' || /^\/(home|about|contact|privacy|terms|login|epaper|archive)\b/.test(p)) {
      return {
        classification: 'navigation',
        rejectionReason: `Navigation or utility path (${p || '/'})`,
      };
    }
    if (/\/(ads|sponsored|promo|advert)\b/i.test(p) || /বিজ্ঞাপন|sponsored/i.test(anchorText)) {
      return {
        classification: 'advertisement',
        rejectionReason: 'Sponsored/advertisement URL or anchor label',
      };
    }
    if (/^\/(tag|topic|author|reporter)\//.test(p)) {
      return {
        classification: 'tag',
        rejectionReason: `Topic/tag/author index path (${p})`,
      };
    }
    if (this.rule.excludePathRegex.test(p)) {
      return {
        classification: 'category',
        rejectionReason: `Section/category hub path (${p})`,
      };
    }
    if (this.rule.articlePathRegex.test(p)) {
      return { classification: 'article', rejectionReason: null };
    }

    const segments = p.split('/').filter(Boolean);
    if (segments.length >= 2 && (/\d{4,}/.test(p) || anchorText.trim().length >= 22)) {
      return { classification: 'article', rejectionReason: null };
    }
    if (segments.length === 1) {
      return {
        classification: 'category',
        rejectionReason: `Single-segment section path (${p})`,
      };
    }
    return {
      classification: 'unknown',
      rejectionReason: `Path (${p}) did not match article URL pattern`,
    };
  }

  classifyUrl(rawUrl: string, anchorText = ''): UrlClassification {
    return this.classifyUrlWithReason(rawUrl, anchorText).classification;
  }

  discoverHomepageLinks(html: string, baseUrl: string): DiscoveredLinkCandidate[] {
    const $ = cheerio.load(html);
    const seen = new Set<string>();
    const results: DiscoveredLinkCandidate[] = [];

    $('a[href]').each((_, el) => {
      const href = $(el).attr('href')?.trim();
      if (!href || href.startsWith('#') || href.startsWith('javascript:') || href.startsWith('mailto:')) {
        return;
      }

      let absolute: string;
      try {
        absolute = new URL(href, baseUrl).toString();
      } catch {
        return;
      }

      const canonical = normalizeUrl(absolute);
      if (seen.has(canonical)) return;
      seen.add(canonical);

      const anchorText = normalizeBanglaUnicode($(el).text() || $(el).attr('title') || '');
      const { classification, rejectionReason } = this.classifyUrlWithReason(absolute, anchorText);
      results.push({
        rawUrl: absolute,
        canonicalUrl: canonical,
        anchorText,
        classification,
        rejectionReason,
      });
    });

    return results;
  }

  private evaluateImageCandidate(
    $: cheerio.CheerioAPI,
    imgEl: cheerio.Cheerio<AnyNode>,
    pageUrl: string,
    filteredLog: FilteredImageCandidate[],
  ): {
    url: string;
    originalSrc: string;
    alt: string | null;
    caption: string | null;
    credit: string | null;
    width: number | null;
    height: number | null;
  } | null {
    // Check <picture><source srcset> parent if present
    const pictureSource = imgEl.closest('picture').find('source[srcset], source[data-srcset]').first();
    const pictureSrcset = pictureSource.attr('srcset') || pictureSource.attr('data-srcset') || '';

    const rawSrcset =
      imgEl.attr('srcset') ||
      imgEl.attr('data-srcset') ||
      pictureSrcset;

    const rawAttrSrc =
      imgEl.attr('data-hi-res-src') ||
      imgEl.attr('data-original') ||
      imgEl.attr('data-lazy-src') ||
      imgEl.attr('data-src') ||
      imgEl.attr('src') ||
      '';

    const chosenRaw = (rawSrcset ? parseSrcsetBestUrl(rawSrcset) : null) || rawAttrSrc;
    if (!chosenRaw) return null;

    const normalized = normalizeImageUrl(chosenRaw, pageUrl);
    if (!normalized) {
      filteredLog.push({
        url: chosenRaw,
        originalSrc: chosenRaw,
        reason: 'Unsupported data:/blob:/javascript: or malformed image URI',
      });
      return null;
    }

    const classAndAlt = `${imgEl.attr('class') ?? ''} ${imgEl.attr('id') ?? ''} ${imgEl.attr('alt') ?? ''}`;
    for (const pat of NON_ARTICLE_IMAGE_URL_PATTERNS) {
      if (pat.regex.test(normalized) || pat.regex.test(classAndAlt)) {
        filteredLog.push({
          url: normalized,
          originalSrc: chosenRaw,
          reason: pat.reason,
        });
        return null;
      }
    }

    // Reject if inside navigation, related widgets, ads, or author bio boxes
    if (
      imgEl.closest('nav, footer, aside, .related-news, .related-articles, .advertisement, .ad-slot, .author-bio-card, .social-share').length > 0
    ) {
      filteredLog.push({
        url: normalized,
        originalSrc: chosenRaw,
        reason: 'Located inside non-article container (nav/related/ad/author card)',
      });
      return null;
    }

    const width = parseOptionalInt(imgEl.attr('width'));
    const height = parseOptionalInt(imgEl.attr('height'));
    if ((width !== null && width < 80) || (height !== null && height < 60)) {
      filteredLog.push({
        url: normalized,
        originalSrc: chosenRaw,
        reason: `Tiny icon dimensions (${width ?? '?'}x${height ?? '?'})`,
      });
      return null;
    }

    const figure = imgEl.closest('figure');
    const captionRaw =
      figure.find('figcaption, .caption, .img-caption').first().text().trim() ||
      imgEl.attr('data-caption') ||
      '';
    const creditRaw =
      figure.find('.credit, .img-credit, .photo-credit, cite').first().text().trim() ||
      imgEl.attr('data-credit') ||
      '';
    const altRaw = imgEl.attr('alt')?.trim() || '';

    return {
      url: normalized,
      originalSrc: chosenRaw,
      alt: altRaw ? normalizeBanglaUnicode(altRaw) : null,
      caption: captionRaw ? normalizeBanglaUnicode(captionRaw) : null,
      credit: creditRaw ? normalizeBanglaUnicode(creditRaw) : null,
      width,
      height,
    };
  }

  extractArticle(html: string, url: string): RawArticle {
    const startTime = Date.now();
    const $ = cheerio.load(html);
    const canonicalHref = $('link[rel="canonical"]').attr('href');
    const canonicalUrl = normalizeUrl(canonicalHref || url, url);

    const failedSelectors: string[] = [];
    const warnings: string[] = [];
    const filteredImageCandidates: FilteredImageCandidate[] = [];

    // 1. Parse JSON-LD structured metadata (supports @graph & nested arrays)
    let ldTitle = '';
    let ldBody = '';
    let ldAuthor = '';
    let ldPublished: string | null = null;
    let ldUpdated: string | null = null;
    let ldSection = '';
    let ldImageUrl: string | null = null;
    let ldImageCaption: string | null = null;
    let ldImageWidth: number | null = null;
    let ldImageHeight: number | null = null;
    let jsonLdFound = false;

    const inspectLdNode = (node: Record<string, unknown>) => {
      const nodeType = node['@type'];
      const types = Array.isArray(nodeType) ? nodeType.map(String) : [String(nodeType ?? '')];
      if (!types.some((t) => /NewsArticle|ReportageNewsArticle|Article/i.test(t))) return;

      jsonLdFound = true;
      ldTitle = ldTitle || String(node.headline ?? node.name ?? '');
      ldBody = ldBody || String(node.articleBody ?? '');
      ldPublished = ldPublished || (node.datePublished ? String(node.datePublished) : null);
      ldUpdated = ldUpdated || (node.dateModified ? String(node.dateModified) : null);
      ldSection = ldSection || String(node.articleSection ?? '');

      if (node.author) {
        if (typeof node.author === 'string') ldAuthor = ldAuthor || node.author;
        else if (Array.isArray(node.author) && node.author[0]) {
          ldAuthor = ldAuthor || String((node.author[0] as Record<string, unknown>).name ?? '');
        } else if (typeof node.author === 'object') {
          ldAuthor = ldAuthor || String((node.author as Record<string, unknown>).name ?? '');
        }
      }

      if (node.image && !ldImageUrl) {
        const rawImg = Array.isArray(node.image) ? node.image[0] : node.image;
        if (typeof rawImg === 'string') {
          ldImageUrl = normalizeImageUrl(rawImg, canonicalUrl);
        } else if (rawImg && typeof rawImg === 'object') {
          const obj = rawImg as Record<string, unknown>;
          const candidateUrl = String(obj.url ?? obj.contentUrl ?? '');
          ldImageUrl = candidateUrl ? normalizeImageUrl(candidateUrl, canonicalUrl) : null;
          ldImageCaption = obj.caption ? normalizeBanglaUnicode(String(obj.caption)) : null;
          ldImageWidth = parseOptionalInt(obj.width);
          ldImageHeight = parseOptionalInt(obj.height);
        }
      }
    };

    $('script[type="application/ld+json"]').each((_, el) => {
      try {
        const raw = $(el).text();
        if (!raw) return;
        const parsed = JSON.parse(raw) as unknown;
        const queue: unknown[] = Array.isArray(parsed) ? [...parsed] : [parsed];
        while (queue.length > 0) {
          const item = queue.shift();
          if (!item || typeof item !== 'object') continue;
          const obj = item as Record<string, unknown>;
          if (Array.isArray(obj['@graph'])) {
            queue.push(...obj['@graph']);
          }
          inspectLdNode(obj);
        }
      } catch {
        warnings.push('Ignored malformed JSON-LD script block');
      }
    });

    // 2. OpenGraph & Twitter Metadata
    const ogTitle = $('meta[property="og:title"]').attr('content')?.trim() || '';
    const twitterTitle = $('meta[name="twitter:title"]').attr('content')?.trim() || '';
    const ogImageRaw =
      $('meta[property="og:image:secure_url"]').attr('content')?.trim() ||
      $('meta[property="og:image"]').attr('content')?.trim() ||
      '';
    const twitterImageRaw =
      $('meta[name="twitter:image"]').attr('content')?.trim() ||
      $('meta[name="twitter:image:src"]').attr('content')?.trim() ||
      '';

    const ogImageUrl = ogImageRaw ? normalizeImageUrl(ogImageRaw, canonicalUrl) : null;
    const twitterImageUrl = twitterImageRaw ? normalizeImageUrl(twitterImageRaw, canonicalUrl) : null;

    // 3. Headline & Alternative Title
    let title = '';
    let selectorUsed = 'none';
    for (const sel of this.rule.titleSelectors) {
      const found = $(sel).first().text().trim();
      if (found) {
        title = found;
        selectorUsed = sel;
        break;
      }
      failedSelectors.push(`title:${sel}`);
    }
    if (!title) title = ldTitle || ogTitle || $('h1').first().text().trim() || $('title').text().trim();
    const cleanTitle = normalizeBanglaUnicode(title);

    const altRaw = ogTitle || twitterTitle || $('title').text().trim();
    const cleanAltTitle = normalizeBanglaUnicode(altRaw);
    const alternativeTitle =
      cleanAltTitle && cleanAltTitle !== cleanTitle ? cleanAltTitle : null;

    // 4. Ordered Full Content Block Extraction (preserves headings, paragraphs, blockquotes, lists)
    const contentBlocks: ContentBlock[] = [];
    const bodyImages: BodyImageRecord[] = [];
    let bodyContainer: cheerio.Cheerio<AnyNode> | null = null;
    let bodySelectorUsed = '';

    for (const sel of this.rule.bodySelectors) {
      const el = $(sel).first();
      if (el.length > 0 && el.text().trim().length > 30) {
        bodyContainer = el;
        bodySelectorUsed = sel;
        break;
      }
      failedSelectors.push(`body:${sel}`);
    }

    if (!bodyContainer) {
      const fallbackArt = $('article').first();
      if (fallbackArt.length > 0) {
        bodyContainer = fallbackArt;
        bodySelectorUsed = 'article(fallback)';
      } else {
        const fallbackMain = $('main').first();
        if (fallbackMain.length > 0) {
          bodyContainer = fallbackMain;
          bodySelectorUsed = 'main(fallback)';
        }
      }
    }

    let rawParagraphCount = 0;
    let rawBodyJoined = '';
    let extractionMethod = 'none';

    if (bodyContainer && bodyContainer.length > 0) {
      extractionMethod = bodySelectorUsed.includes('fallback')
        ? 'generic_fallback'
        : 'source_selector';

      const cloned = bodyContainer.clone();
      const recordedFilteredUrls = new Set<string>(filteredImageCandidates.map((c) => c.url));
      for (const exSel of [...DEFAULT_EXCLUDE_SELECTORS, ...this.rule.excludeContentSelectors]) {
        cloned
          .find(exSel)
          .find('img')
          .each((_, imgNode) => {
            const rawSrc =
              $(imgNode).attr('data-hi-res-src') ||
              $(imgNode).attr('data-original') ||
              $(imgNode).attr('data-lazy-src') ||
              $(imgNode).attr('data-src') ||
              $(imgNode).attr('src') ||
              '';
            const norm = rawSrc ? normalizeImageUrl(rawSrc, canonicalUrl) : null;
            if (norm && !recordedFilteredUrls.has(norm)) {
              recordedFilteredUrls.add(norm);
              filteredImageCandidates.push({
                url: norm,
                originalSrc: rawSrc,
                reason: `Removed inside excluded non-article container (${exSel})`,
              });
            }
          });
        cloned.find(exSel).remove();
      }

      const seenBlockTexts = new Set<string>();
      const seenImageUrls = new Set<string>();
      let order = 0;

      cloned
        .find('h2, h3, h4, p, blockquote, ul, ol, figure')
        .each((_, node) => {
          const el = $(node);
          // Skip nested paragraphs inside blockquotes/lists/figures handled separately
          if (el.is('p') && el.parents('blockquote, figure, li').length > 0) return;

          if (el.is('figure')) {
            el.find('img').each((__, imgNode) => {
              const candidate = this.evaluateImageCandidate($, $(imgNode), canonicalUrl, filteredImageCandidates);
              if (candidate && !seenImageUrls.has(candidate.url)) {
                seenImageUrls.add(candidate.url);
                bodyImages.push({
                  url: candidate.url,
                  originalSrc: candidate.originalSrc,
                  caption: candidate.caption,
                  alt: candidate.alt,
                  credit: candidate.credit,
                  sourceUrl: canonicalUrl,
                  width: candidate.width,
                  height: candidate.height,
                  positionInBody: order,
                  validationStatus: 'unverified',
                });
              }
            });
            const cap = normalizeBanglaUnicode(el.find('figcaption').first().text());
            if (cap && !seenBlockTexts.has(cap)) {
              seenBlockTexts.add(cap);
              contentBlocks.push({ order: order++, type: 'caption', text: cap });
            }
            return;
          }

          if (el.is('h2')) {
            const txt = normalizeBanglaUnicode(el.text());
            if (txt && !seenBlockTexts.has(txt)) {
              seenBlockTexts.add(txt);
              contentBlocks.push({ order: order++, type: 'heading', text: txt });
            }
            return;
          }

          if (el.is('h3, h4')) {
            const txt = normalizeBanglaUnicode(el.text());
            if (txt && !seenBlockTexts.has(txt)) {
              seenBlockTexts.add(txt);
              contentBlocks.push({ order: order++, type: 'subheading', text: txt });
            }
            return;
          }

          if (el.is('blockquote')) {
            const txt = normalizeBanglaUnicode(el.text());
            if (txt && !seenBlockTexts.has(txt)) {
              seenBlockTexts.add(txt);
              contentBlocks.push({ order: order++, type: 'blockquote', text: txt });
            }
            return;
          }

          if (el.is('ul, ol')) {
            const items = el
              .children('li')
              .map((__, li) => normalizeBanglaUnicode($(li).text()))
              .get()
              .filter(Boolean);
            if (items.length > 0) {
              const joined = items.join(' • ');
              if (!seenBlockTexts.has(joined)) {
                seenBlockTexts.add(joined);
                contentBlocks.push({ order: order++, type: 'list', text: joined, items });
              }
            }
            return;
          }

          if (el.is('p')) {
            // Check inline images inside <p>
            el.find('img').each((__, imgNode) => {
              const candidate = this.evaluateImageCandidate($, $(imgNode), canonicalUrl, filteredImageCandidates);
              if (candidate && !seenImageUrls.has(candidate.url)) {
                seenImageUrls.add(candidate.url);
                bodyImages.push({
                  url: candidate.url,
                  originalSrc: candidate.originalSrc,
                  caption: candidate.caption,
                  alt: candidate.alt,
                  credit: candidate.credit,
                  sourceUrl: canonicalUrl,
                  width: candidate.width,
                  height: candidate.height,
                  positionInBody: order,
                  validationStatus: 'unverified',
                });
              }
            });
            const txt = normalizeBanglaUnicode(el.text());
            if (txt && !seenBlockTexts.has(txt)) {
              seenBlockTexts.add(txt);
              rawParagraphCount += 1;
              contentBlocks.push({ order: order++, type: 'paragraph', text: txt });
            }
          }
        });

      // Fallback if container had raw text without semantic <p> tags
      if (contentBlocks.length === 0) {
        const blockTxt = normalizeBanglaUnicode(cloned.text());
        if (blockTxt.length > 40) {
          const splitParas = blockTxt.split(/\n+/).map((p) => p.trim()).filter(Boolean);
          splitParas.forEach((p, idx) => {
            contentBlocks.push({ order: idx, type: 'paragraph', text: p });
          });
          rawParagraphCount = splitParas.length;
        }
      }

      rawBodyJoined = contentBlocks
        .filter((b) => b.type !== 'caption')
        .map((b) => (b.type === 'list' && b.items ? b.items.map((it) => `• ${it}`).join('\n') : b.text))
        .join('\n\n');
    } else if (ldBody) {
      extractionMethod = 'json_ld';
      const splitParas = normalizeBanglaUnicode(ldBody).split(/\n+/).map((p) => p.trim()).filter(Boolean);
      splitParas.forEach((p, idx) => {
        contentBlocks.push({ order: idx, type: 'paragraph', text: p });
      });
      rawParagraphCount = splitParas.length;
      rawBodyJoined = splitParas.join('\n\n');
    }

    const { cleaned: cleanBody, strippedLines } = stripBoilerplateWithAudit(rawBodyJoined);
    const cleanedBlocks = contentBlocks.filter((b) => {
      if (b.type === 'paragraph' && strippedLines.some((s) => b.text === s)) {
        return false;
      }
      return true;
    });

    // 5. Main / Featured Image Extraction & Priority Selection
    const imageMethodsAttempted: string[] = [];
    let featuredImageUrl: string | null = null;
    let featuredCaption: string | null = null;
    let featuredAlt: string | null = null;
    let featuredCredit: string | null = null;
    let featuredWidth: number | null = null;
    let featuredHeight: number | null = null;

    imageMethodsAttempted.push('source_selector');
    for (const sel of this.rule.featuredImageSelectors) {
      const el = $(sel).first();
      if (el.length === 0) {
        failedSelectors.push(`featuredImage:${sel}`);
        continue;
      }
      const imgNode = el.is('img') ? el : el.find('img').first();
      if (imgNode.length === 0) continue;
      const cand = this.evaluateImageCandidate($, imgNode, canonicalUrl, filteredImageCandidates);
      if (cand) {
        featuredImageUrl = cand.url;
        featuredCaption = cand.caption;
        featuredAlt = cand.alt;
        featuredCredit = cand.credit;
        featuredWidth = cand.width;
        featuredHeight = cand.height;
        break;
      }
    }

    imageMethodsAttempted.push('json_ld');
    imageMethodsAttempted.push('og_image');
    imageMethodsAttempted.push('twitter_image');
    imageMethodsAttempted.push('lead_figure');

    // Validate og:image / twitter:image against non-article logo trap patterns too
    const isCleanMetaImg = (candidateUrl: string | null): string | null => {
      if (!candidateUrl) return null;
      for (const pat of NON_ARTICLE_IMAGE_URL_PATTERNS) {
        if (pat.regex.test(candidateUrl)) {
          filteredImageCandidates.push({
            url: candidateUrl,
            originalSrc: candidateUrl,
            reason: `Meta image rejected: ${pat.reason}`,
          });
          return null;
        }
      }
      return candidateUrl;
    };

    const safeOgImage = isCleanMetaImg(ogImageUrl);
    const safeTwitterImage = isCleanMetaImg(twitterImageUrl);
    const safeLdImage = isCleanMetaImg(ldImageUrl);

    let mainImageUrl: string | null = null;
    let mainImageExtractionMethod: MainImageExtractionMethod = 'none';
    let mainImageCaption: string | null = null;
    let mainImageAlt: string | null = null;
    let mainImageCredit: string | null = null;
    let mainImageWidth: number | null = null;
    let mainImageHeight: number | null = null;

    if (featuredImageUrl) {
      mainImageUrl = featuredImageUrl;
      mainImageExtractionMethod = 'source_selector';
      mainImageCaption = featuredCaption;
      mainImageAlt = featuredAlt;
      mainImageCredit = featuredCredit;
      mainImageWidth = featuredWidth;
      mainImageHeight = featuredHeight;
    } else if (safeLdImage) {
      mainImageUrl = safeLdImage;
      mainImageExtractionMethod = 'json_ld';
      mainImageCaption = ldImageCaption;
      mainImageWidth = ldImageWidth;
      mainImageHeight = ldImageHeight;
    } else if (safeOgImage) {
      mainImageUrl = safeOgImage;
      mainImageExtractionMethod = 'og_image';
    } else if (safeTwitterImage) {
      mainImageUrl = safeTwitterImage;
      mainImageExtractionMethod = 'twitter_image';
    } else if (bodyImages.length > 0) {
      const leadImg = bodyImages[0];
      mainImageUrl = leadImg.url;
      mainImageExtractionMethod = 'lead_figure';
      mainImageCaption = leadImg.caption;
      mainImageAlt = leadImg.alt;
      mainImageCredit = leadImg.credit;
      mainImageWidth = leadImg.width;
      mainImageHeight = leadImg.height;
    }

    // Keep mainImage and bodyImages cleanly separated (remove duplicate if lead body image was promoted as main)
    const separatedBodyImages = mainImageUrl
      ? bodyImages.filter((img) => img.url !== mainImageUrl)
      : bodyImages;

    const imageExtractionStatus: ImageExtractionStatus = mainImageUrl
      ? 'extracted'
      : filteredImageCandidates.length > 0
        ? 'filtered_only'
        : 'missing';

    // 6. Author, Category, Dates & Tags
    let byline = ldAuthor;
    if (!byline) {
      for (const sel of this.rule.bylineSelectors) {
        const found = $(sel).first().text().trim();
        if (found) {
          byline = found;
          break;
        }
      }
    }

    let category = ldSection;
    if (!category) {
      for (const sel of this.rule.categorySelectors) {
        const found = $(sel).first().text().trim();
        if (found) {
          category = found;
          break;
        }
      }
    }
    if (!category) category = $('meta[property="article:section"]').attr('content') || '';

    const publishedAt =
      ldPublished ||
      $('meta[property="article:published_time"]').attr('content') ||
      $('time[datetime]').first().attr('datetime') ||
      null;

    const updatedAt =
      ldUpdated ||
      $('meta[property="article:modified_time"]').attr('content') ||
      null;

    const tags = $('meta[property="article:tag"]')
      .map((_, el) => $(el).attr('content')?.trim() ?? '')
      .get()
      .filter(Boolean);

    const dateline = $('.dateline, [data-testid="dateline"]').first().text().trim() || undefined;

    // 7. Completeness & Diagnostics
    const paragraphCount = cleanedBlocks.filter((b) => b.type === 'paragraph').length || (cleanBody ? 1 : 0);
    const charCount = cleanBody.length;
    const lead = extractLead(cleanBody, 2);
    const leadExtracted = lead.length >= 25;

    let contentCompleteness: ContentCompleteness = 'complete';
    if (!cleanTitle || !cleanBody) {
      contentCompleteness = 'failed';
      warnings.push('Missing article title or body text after extraction');
    } else if (charCount < 120 && paragraphCount <= 1) {
      contentCompleteness = 'metadata_only';
      warnings.push('Only minimal snippet text extracted (< 120 chars)');
    } else if (paragraphCount < 2 || charCount < 220 || extractionMethod === 'generic_fallback') {
      contentCompleteness = 'partial';
      if (paragraphCount < 2) warnings.push('Only a single paragraph extracted');
      if (extractionMethod === 'generic_fallback') warnings.push('Used generic DOM fallback instead of source-specific selector');
    }

    if (!mainImageUrl) {
      warnings.push('No valid main article image discovered');
    }

    const extractionStatus: ArticleExtractionStatus =
      contentCompleteness === 'complete' && !mainImageUrl
        ? 'image_missing'
        : contentCompleteness;

    const rawHtmlHash = computeSha256(html);
    const processingDurationMs = Math.max(1, Date.now() - startTime);

    const extractionDiagnostics: ArticleExtractionDiagnostics = {
      adapterKey: this.rule.adapterKey,
      adapterVersion: this.rule.adapterVersion,
      extractionMethodUsed: extractionMethod,
      metadataResults: {
        jsonLdFound,
        openGraphFound: Boolean(ogTitle || ogImageRaw),
        twitterCardFound: Boolean(twitterTitle || twitterImageRaw),
        canonicalLinkFound: Boolean(canonicalHref),
      },
      failedSelectors,
      warnings,
      filteredImageCandidates,
      processingDurationMs,
    };

    const rawSnapshot: RawExtractionSnapshot = {
      rawTitle: title,
      rawLead: rawBodyJoined.slice(0, 320),
      rawBodyExcerpt: rawBodyJoined.slice(0, 1200),
      rawParagraphCount,
      strippedBoilerplateLines: strippedLines,
      rawHtmlHash,
      selectorUsed: bodySelectorUsed || selectorUsed,
      extractedAt: new Date().toISOString(),
    };

    return {
      sourceId: this.source.id,
      url,
      originalUrl: url,
      canonicalUrl,
      title: cleanTitle,
      alternativeTitle,
      lead,
      body: cleanBody,
      contentBlocks: cleanedBlocks,
      paragraphCount,
      charCount,
      leadExtracted,
      byline: byline ? normalizeBanglaUnicode(byline) : undefined,
      dateline: dateline ? normalizeBanglaUnicode(dateline) : undefined,
      category: category ? normalizeBanglaUnicode(category) : undefined,
      tags,
      language: detectLanguage(`${cleanTitle} ${cleanBody}`),
      publishedAt,
      updatedAt,
      rawHtmlHash,
      fetchedAt: new Date().toISOString(),
      mainImageUrl,
      ogImageUrl: safeOgImage,
      twitterImageUrl: safeTwitterImage,
      featuredImageUrl,
      mainImageCaption,
      mainImageAlt,
      mainImageCredit,
      mainImageWidth,
      mainImageHeight,
      mainImageExtractionMethod,
      imageExtractionStatus,
      imageValidationStatus: mainImageUrl ? 'unverified' : 'not_applicable',
      imageValidationError: null,
      imageExtractionMethodsAttempted: imageMethodsAttempted,
      bodyImages: separatedBodyImages,
      contentCompleteness,
      extractionStatus,
      extractionMethod,
      adapterKey: this.rule.adapterKey,
      adapterVersion: this.rule.adapterVersion,
      extractionDiagnostics,
      rawSnapshot,
    };
  }

  async executeSearch(
    query: string,
    page: number,
    fetcher: FetchResourceFn,
  ): Promise<AdapterSearchResponse> {
    const caps = this.config.searchCapabilities;

    if (!caps.supportsPublicSearch && caps.searchMethod === 'none') {
      return {
        supported: false,
        methodUsed: 'unsupported',
        status: 'unsupported',
        reason: caps.notes || `${this.source.name} does not expose an accessible public search or feed endpoint.`,
        hits: [],
      };
    }

    if (caps.supportsPublicSearch && caps.searchUrlTemplate) {
      const searchUrl = caps.searchUrlTemplate
        .replace('{query}', encodeURIComponent(query))
        .replace('{page}', String(page));

      const res = await fetcher(searchUrl, this.config);
      if (!res.ok) {
        return {
          supported: true,
          methodUsed: 'html_search',
          status: 'failed',
          reason: res.error || `Public search endpoint returned HTTP ${res.status}`,
          hits: [],
        };
      }

      const $ = cheerio.load(res.body);
      const hits: SearchHitCandidate[] = [];
      const { item, link, title, snippet } = this.rule.searchResultSelectors;

      $(item).each((idx, el) => {
        const anchor = $(el).find(link).first();
        const href = anchor.attr('href')?.trim();
        if (!href) return;
        let absUrl: string;
        try {
          absUrl = new URL(href, this.config.homepageUrl).toString();
        } catch {
          return;
        }
        if (this.classifyUrl(absUrl) !== 'article') return;
        const hitTitle = normalizeBanglaUnicode(
          $(el).find(title).first().text().trim() || anchor.text().trim(),
        );
        const hitSnippet = normalizeBanglaUnicode($(el).find(snippet).first().text().trim());
        const publishedAt = $(el).find('time').first().attr('datetime') || null;
        hits.push({
          url: absUrl,
          canonicalUrl: normalizeUrl(absUrl),
          title: hitTitle,
          snippet: hitSnippet,
          publishedAt,
          rank: idx + 1,
        });
      });

      return {
        supported: true,
        methodUsed: 'html_search',
        status: 'success',
        reason: `Executed public HTML search on ${this.source.name} (page ${page})`,
        hits,
      };
    }

    if (caps.searchMethod === 'rss_feed' && caps.rssUrls.length > 0) {
      const rssUrl = caps.rssUrls[0];
      const res = await fetcher(rssUrl, this.config);
      if (!res.ok) {
        return {
          supported: true,
          methodUsed: 'rss_feed',
          status: 'failed',
          reason: res.error || `RSS feed fallback returned HTTP ${res.status}`,
          hits: [],
        };
      }
      const $ = cheerio.load(res.body, { xmlMode: true });
      const hits: SearchHitCandidate[] = [];
      const queryTokens = normalizeBanglaUnicode(query).toLowerCase().split(/\s+/).filter((t) => t.length > 1);

      $('item').each((_, el) => {
        const link = $(el).find('link').first().text().trim();
        const itemTitle = normalizeBanglaUnicode($(el).find('title').first().text().trim());
        const desc = normalizeBanglaUnicode($(el).find('description').first().text().trim());
        const pubDate = $(el).find('pubDate').first().text().trim() || null;
        if (!link) return;
        const combined = `${itemTitle} ${desc}`.toLowerCase();
        if (queryTokens.some((tok) => combined.includes(tok))) {
          hits.push({
            url: link,
            canonicalUrl: normalizeUrl(link),
            title: itemTitle,
            snippet: desc,
            publishedAt: pubDate,
            rank: hits.length + 1,
          });
        }
      });

      return {
        supported: true,
        methodUsed: 'rss_feed',
        status: 'success',
        reason: `Public search unavailable; filtered permitted RSS feed (${caps.rssUrls[0]})`,
        hits,
      };
    }

    if (caps.searchMethod === 'sitemap_filter' && caps.sitemapUrls.length > 0) {
      const sitemapUrl = caps.sitemapUrls[0];
      const res = await fetcher(sitemapUrl, this.config);
      if (!res.ok) {
        return {
          supported: true,
          methodUsed: 'sitemap_filter',
          status: 'failed',
          reason: res.error || `Sitemap fallback returned HTTP ${res.status}`,
          hits: [],
        };
      }
      const $ = cheerio.load(res.body, { xmlMode: true });
      const hits: SearchHitCandidate[] = [];
      const queryTokens = normalizeBanglaUnicode(query).toLowerCase().split(/\s+/).filter((t) => t.length > 1);

      const collectFromSitemapXml = (xmlStr: string) => {
        const s$ = cheerio.load(xmlStr, { xmlMode: true });
        s$('url').each((_, el) => {
          const loc = s$(el).find('loc').first().text().trim();
          const newsTitle = normalizeBanglaUnicode(
            s$(el).find('news\\:title, title').first().text().trim(),
          );
          const pubDate = s$(el).find('news\\:publication_date, lastmod').first().text().trim() || null;
          if (!loc) return;
          const combined = `${loc} ${newsTitle}`.toLowerCase();
          if (queryTokens.some((tok) => combined.includes(tok))) {
            hits.push({
              url: loc,
              canonicalUrl: normalizeUrl(loc),
              title: newsTitle || loc,
              snippet: newsTitle,
              publishedAt: pubDate,
              rank: hits.length + 1,
            });
          }
        });
      };

      const childSitemaps = $('sitemap > loc')
        .map((_, el) => $(el).text().trim())
        .get()
        .filter(Boolean)
        .slice(0, 3);

      if (childSitemaps.length > 0) {
        for (const childUrl of childSitemaps) {
          const childRes = await fetcher(childUrl, this.config);
          if (childRes.ok) collectFromSitemapXml(childRes.body);
        }
      } else {
        collectFromSitemapXml(res.body);
      }

      return {
        supported: true,
        methodUsed: 'sitemap_filter',
        status: 'success',
        reason: `Public search unavailable; filtered permitted sitemap (${sitemapUrl})`,
        hits,
      };
    }

    return {
      supported: false,
      methodUsed: 'unsupported',
      status: 'unsupported',
      reason: `${this.source.name} has no usable public search, RSS, or sitemap capability configured.`,
      hits: [],
    };
  }
}

export const NEWSPAPER_ADAPTER_RULES: Record<string, NewspaperAdapterRule> = {
  'prothom-alo': {
    sourceId: '11111111-1111-4111-8111-111111111101',
    adapterKey: 'prothom-alo',
    adapterVersion: 'prothom-alo-v2.1',
    domain: 'prothomalo.com',
    homepageUrl: 'https://www.prothomalo.com',
    articlePathRegex: /^\/[a-z-]+\/(bangladesh|politics|economy|energy|dhaka|world|sports|opinion|article)\/[a-z0-9-]+|^\/(bangladesh|business|politics|energy|economy)\/[a-z0-9-]{8,}/i,
    excludePathRegex: /^\/(bangladesh|politics|economy|world|sports|opinion|lifestyle|video|photo|topic|collection)\/?$/i,
    titleSelectors: ['h1.IiRps', 'h1[data-testid="headline"]', 'article h1', 'h1'],
    bodySelectors: ['.story-content', '.story-element-text', 'article .content', 'article'],
    featuredImageSelectors: ['.story-featured-image', 'figure.story-hero', 'article figure:first-of-type'],
    excludeContentSelectors: ['.story-card-related', '.more-stories'],
    bylineSelectors: ['.author-name', '[data-testid="author-name"]', '.byline'],
    categorySelectors: ['.category-name', '[data-testid="section-name"]'],
    searchResultSelectors: {
      item: '.search-result-item, article.story-card',
      link: 'a[href]',
      title: 'h2, h3, .headline',
      snippet: 'p, .excerpt',
    },
    searchCapabilities: {
      supportsPublicSearch: true,
      searchUrlTemplate: 'https://www.prothomalo.com/search?q={query}&page={page}',
      searchMethod: 'html_search',
      rssUrls: ['https://www.prothomalo.com/feed'],
      sitemapUrls: ['https://www.prothomalo.com/sitemap.xml'],
      paginationParam: 'page',
      maxPages: 3,
      notes: 'Public search and RSS feed supported.',
    },
  },
  jugantor: {
    sourceId: '11111111-1111-4111-8111-111111111102',
    adapterKey: 'jugantor',
    adapterVersion: 'jugantor-v2.1',
    domain: 'jugantor.com',
    homepageUrl: 'https://www.jugantor.com',
    articlePathRegex: /^\/(national|politics|economics|country-news|international|sports)\/\d+\/|^\/news\/\d+/i,
    excludePathRegex: /^\/(national|politics|economics|country-news|international|sports|today-news)\/?$/i,
    titleSelectors: ['h1.news-title', 'article h1', 'h1'],
    bodySelectors: ['.news-content', '.dtl_section', 'article'],
    featuredImageSelectors: ['.news-featured-img', '.dtl-img', 'article figure:first-of-type'],
    excludeContentSelectors: ['.related-box', '.dtl-tag-box'],
    bylineSelectors: ['.reporter-name', '.author', '.byline'],
    categorySelectors: ['.breadcrumb li:last-child', '.cat-name'],
    searchResultSelectors: {
      item: '.search-item, article.news-card',
      link: 'a[href]',
      title: 'h2, h3, .title',
      snippet: 'p, .summary',
    },
    searchCapabilities: {
      supportsPublicSearch: true,
      searchUrlTemplate: 'https://www.jugantor.com/search?q={query}&page={page}',
      searchMethod: 'html_search',
      rssUrls: ['https://www.jugantor.com/feed/rss.xml'],
      sitemapUrls: ['https://www.jugantor.com/sitemap.xml'],
      paginationParam: 'page',
      maxPages: 2,
      notes: 'Public HTML search and RSS supported.',
    },
  },
  ittefaq: {
    sourceId: '11111111-1111-4111-8111-111111111103',
    adapterKey: 'ittefaq',
    adapterVersion: 'ittefaq-v2.1',
    domain: 'ittefaq.com.bd',
    homepageUrl: 'https://www.ittefaq.com.bd',
    articlePathRegex: /^\/\d{4,}\/|^\/(national|politics|economy|energy|world-news)\/\d+/i,
    excludePathRegex: /^\/(national|politics|economy|world-news|sports|entertainment|opinion)\/?$/i,
    titleSelectors: ['h1.title', 'article h1', 'h1'],
    bodySelectors: ['.content_detail', '.article-body', 'article'],
    featuredImageSelectors: ['.featured_image', '.detail_holder figure', 'article figure:first-of-type'],
    excludeContentSelectors: ['.also-read', '.share_bar'],
    bylineSelectors: ['.author', '.byline'],
    categorySelectors: ['.section-tag', '.category'],
    searchResultSelectors: {
      item: '.search-result, article.news-item',
      link: 'a[href]',
      title: 'h2, h3, .title',
      snippet: 'p, .lead',
    },
    searchCapabilities: {
      supportsPublicSearch: true,
      searchUrlTemplate: 'https://www.ittefaq.com.bd/search?q={query}&page={page}',
      searchMethod: 'html_search',
      rssUrls: ['https://www.ittefaq.com.bd/rss.xml'],
      sitemapUrls: ['https://www.ittefaq.com.bd/sitemap.xml'],
      paginationParam: 'page',
      maxPages: 2,
      notes: 'Public search URL and RSS available.',
    },
  },
  'kaler-kantho': {
    sourceId: '11111111-1111-4111-8111-111111111104',
    adapterKey: 'kaler-kantho',
    adapterVersion: 'kaler-kantho-v2.1',
    domain: 'kalerkantho.com',
    homepageUrl: 'https://www.kalerkantho.com',
    articlePathRegex: /^\/online\/[a-z-]+\/\d{4}\/\d{2}\/\d{2}\/\d+/i,
    excludePathRegex: /^\/(online|print-edition|national|business|sports)\/?$/i,
    titleSelectors: ['h1.news-heading', 'article h1', 'h1'],
    bodySelectors: ['.news-article-body', '.some-class-name2', 'article'],
    featuredImageSelectors: ['.news-lead-media', 'article figure:first-of-type'],
    excludeContentSelectors: ['.related-post-list'],
    bylineSelectors: ['.author-info', '.byline'],
    categorySelectors: ['.category-label', '.breadcrumb'],
    searchResultSelectors: {
      item: 'article',
      link: 'a[href]',
      title: 'h2, h3',
      snippet: 'p',
    },
    searchCapabilities: {
      supportsPublicSearch: false,
      searchMethod: 'rss_feed',
      rssUrls: ['https://www.kalerkantho.com/rss.xml'],
      sitemapUrls: ['https://www.kalerkantho.com/sitemap.xml'],
      maxPages: 1,
      notes: 'Uses RSS fallback; no public search URL.',
    },
  },
  'bangladesh-pratidin': {
    sourceId: '11111111-1111-4111-8111-111111111105',
    adapterKey: 'bangladesh-pratidin',
    adapterVersion: 'bangladesh-pratidin-v2.1',
    domain: 'bd-pratidin.com',
    homepageUrl: 'https://www.bd-pratidin.com',
    articlePathRegex: /^\/[a-z-]+\/\d{4}\/\d{2}\/\d{2}\/\d+/i,
    excludePathRegex: /^\/(national|city-news|economy|international|sports)\/?$/i,
    titleSelectors: ['h1.headline', 'article h1', 'h1'],
    bodySelectors: ['.news-details', '.article-content', 'article'],
    featuredImageSelectors: ['.news-hero-image', 'article figure:first-of-type'],
    excludeContentSelectors: ['.related-news-grid'],
    bylineSelectors: ['.reporter', '.byline'],
    categorySelectors: ['.cat-title', '.breadcrumb'],
    searchResultSelectors: {
      item: 'article',
      link: 'a[href]',
      title: 'h2, h3',
      snippet: 'p',
    },
    searchCapabilities: {
      supportsPublicSearch: false,
      searchMethod: 'sitemap_filter',
      rssUrls: [],
      sitemapUrls: ['https://www.bd-pratidin.com/sitemap.xml'],
      maxPages: 1,
      notes: 'Uses permitted sitemap filter fallback.',
    },
  },
  'naya-diganta': {
    sourceId: '11111111-1111-4111-8111-111111111106',
    adapterKey: 'naya-diganta',
    adapterVersion: 'naya-diganta-v2.1',
    domain: 'dailynayadiganta.com',
    homepageUrl: 'https://www.dailynayadiganta.com',
    articlePathRegex: /^\/(politics|economics|dhaka|national|international)\/\d+\/[a-z0-9-]+/i,
    excludePathRegex: /^\/(politics|economics|dhaka|national|international|opinion)\/?$/i,
    titleSelectors: ['h1.news-title', 'article h1', 'h1'],
    bodySelectors: ['.news-content', '.details-body', 'article'],
    featuredImageSelectors: ['.details-featured-img', 'article figure:first-of-type'],
    excludeContentSelectors: ['.more-news-box'],
    bylineSelectors: ['.byline', '.author'],
    categorySelectors: ['.category-name', '.breadcrumb'],
    searchResultSelectors: {
      item: 'article',
      link: 'a[href]',
      title: 'h2, h3',
      snippet: 'p',
    },
    searchCapabilities: {
      supportsPublicSearch: false,
      searchMethod: 'none',
      rssUrls: [],
      sitemapUrls: [],
      maxPages: 0,
      notes: 'Homepage discovery only; no public search endpoint.',
    },
  },
};

export class AdapterRegistry {
  private adapters = new Map<string, ConfigurableNewspaperAdapter>();

  register(source: SourceRecord, config: DiscoverySourceConfig): ConfigurableNewspaperAdapter {
    const rule = NEWSPAPER_ADAPTER_RULES[config.adapterKey] ?? {
      sourceId: source.id,
      adapterKey: config.adapterKey,
      adapterVersion: `generic-${config.adapterKey}-v2.0`,
      domain: source.domain,
      homepageUrl: config.homepageUrl,
      articlePathRegex: /\/\d{4,}\/?|\/(news|article|details|bangladesh|national|economy|business|politics|energy|world|sports)\/[a-z0-9-]{6,}/i,
      excludePathRegex: /^\/(category|tag|section|opinion|national|politics|economy|business|sports|international|video|photo|epaper)\/?$/i,
      titleSelectors: ['h1.headline', 'h1.title', 'h1.news-title', 'article h1', 'h1'],
      bodySelectors: ['.story-content', '.news-details', '.news-content', '.article-content', '.content', 'article'],
      featuredImageSelectors: ['.featured-image', '.story-featured-image', 'article figure:first-of-type'],
      excludeContentSelectors: [],
      bylineSelectors: ['.author-name', '.reporter-name', '.byline', '.author'],
      categorySelectors: ['.category-name', '.section-tag', '.category', '.breadcrumb li:last-child'],
      searchResultSelectors: {
        item: '.search-result-item, article.story-card, article.news-card, article.news-item, .search-item, article',
        link: 'a[href]',
        title: 'h2, h3, .headline, .title',
        snippet: 'p, .excerpt, .summary, .lead',
      },
      searchCapabilities: config.searchCapabilities,
    };

    const adapter = new ConfigurableNewspaperAdapter(source, config, rule);
    this.adapters.set(source.id, adapter);
    return adapter;
  }

  getBySourceId(sourceId: string): ConfigurableNewspaperAdapter | null {
    return this.adapters.get(sourceId) ?? null;
  }

  list(): ConfigurableNewspaperAdapter[] {
    return Array.from(this.adapters.values());
  }
}
