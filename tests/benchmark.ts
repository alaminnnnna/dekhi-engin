import crypto from 'node:crypto';
import { DiscoverySystem } from '../src/backend/DiscoverySystem.ts';
import { computeSha256, computeSimHash64 } from '../src/backend/pipeline/TextNormalizer.ts';
import { DedupService } from '../src/backend/pipeline/DedupService.ts';
import { computePercentile } from '../src/backend/engines/HomepageDiscoveryEngine.ts';
import type { CanonicalArticleRecord } from '../src/backend/types.ts';

function makeSyntheticArticle(index: number): CanonicalArticleRecord {
  const title = `জ্বালানি নীতি ও বিদ্যুৎ খাত সংস্কার প্রতিবেদন ${index}`;
  const body = `বাংলাদেশ বিদ্যুৎ ও জ্বালানি খাতের ${index} নম্বর প্রতিবেদন অনুযায়ী ২০৩০ সালের মধ্যে নবায়নযোগ্য শক্তি ৩০ শতাংশে উন্নীত করার পরিকল্পনা গ্রহণ করা হয়েছে। বিইআরসি ও পিজিসিবি যৌথভাবে গ্রিড আধুনিকায়ন করবে।`;
  return {
    id: crypto.randomUUID(),
    sourceId: '11111111-1111-4111-8111-111111111101',
    canonicalUrl: `https://prothomalo.com/bangladesh/energy/bench-${index}`,
    originalUrl: `https://prothomalo.com/bangladesh/energy/bench-${index}`,
    contentHash: computeSha256(`${title}\n${body}`),
    simhash: computeSimHash64(`${title}\n${body}`),
    title,
    alternativeTitle: null,
    lead: body.slice(0, 120),
    body,
    bodyDualNumerals: body,
    contentBlocks: [{ order: 0, type: 'paragraph', text: body }],
    paragraphCount: 1,
    charCount: body.length,
    leadExtracted: true,
    byline: null,
    dateline: null,
    publishedAt: new Date().toISOString(),
    updatedAt: null,
    category: 'energy',
    tags: [],
    language: 'bn',
    quality: 'medium',
    wordCount: 30,
    independenceGroupId: crypto.randomUUID(),
    originArticleId: null,
    syndicationHint: null,
    ingestVersion: 1,
    retentionApplied: 'full_permitted',
    storyId: null,
    storyRelation: null,
    createdAt: new Date().toISOString(),
    mainImageUrl: null,
    ogImageUrl: null,
    twitterImageUrl: null,
    featuredImageUrl: null,
    mainImageCaption: null,
    mainImageAlt: null,
    mainImageCredit: null,
    mainImageWidth: null,
    mainImageHeight: null,
    mainImageExtractionMethod: 'none',
    imageExtractionStatus: 'missing',
    imageValidationStatus: 'not_applicable',
    imageValidationError: null,
    imageExtractionMethodsAttempted: [],
    bodyImages: [],
    contentCompleteness: 'partial',
    extractionStatus: 'partial',
    extractionMethod: 'benchmark',
    adapterKey: 'prothom-alo',
    adapterVersion: 'bench',
    extractionDiagnostics: {
      adapterKey: 'prothom-alo',
      adapterVersion: 'bench',
      extractionMethodUsed: 'benchmark',
      metadataResults: {
        jsonLdFound: false,
        openGraphFound: false,
        twitterCardFound: false,
        canonicalLinkFound: true,
      },
      failedSelectors: [],
      warnings: [],
      filteredImageCandidates: [],
      processingDurationMs: 0,
    },
    rawSnapshot: null,
  };
}

async function runBenchmarks() {
  console.log('=== dekhi Discovery Performance Benchmark Harness ===\n');

  // 1. 50-Source Engine 1 Crawl Throughput (Fixture mode, bounded concurrency = 8)
  const system = new DiscoverySystem(null);
  const startCrawl = performance.now();
  const crawlRes = await system.engineOne.run({
    mode: 'fixture',
    concurrency: 8,
    validateImages: true,
  });
  const crawlMs = Math.round((performance.now() - startCrawl) * 100) / 100;

  console.log('1. Engine 1 Full 50-Source Crawl + Image Probe + Ingestion:');
  console.log(`   Wall Time: ${crawlMs} ms`);
  console.log(`   Sources Processed: ${crawlRes.sources.length}`);
  console.log(`   Discovered URLs: ${crawlRes.run.metrics.discoveredUrls}`);
  console.log(`   Ingested Articles: ${crawlRes.run.metrics.validArticles}`);
  console.log(
    `   Article Latency (P50 / P95 / P99): ${crawlRes.run.metrics.p50LatencyMs} / ${crawlRes.run.metrics.p95LatencyMs} / ${crawlRes.run.metrics.p99LatencyMs} ms\n`,
  );

  // 2. 1,000-Article O(1) + 4-Band SimHash LSH Dedup vs Linear Scan
  const storeSys = new DiscoverySystem(null);
  const seededArticles: CanonicalArticleRecord[] = [];
  for (let i = 0; i < 1000; i++) {
    const art = makeSyntheticArticle(i);
    storeSys.store.insertArticle(art);
    seededArticles.push(art);
  }

  const dedup = new DedupService();
  const lshLatencies: number[] = [];
  const linearLatencies: number[] = [];

  for (let i = 0; i < 200; i++) {
    const probe = makeSyntheticArticle(10_000 + i);
    const t0 = performance.now();
    dedup.evaluateIndexed(
      {
        sourceId: probe.sourceId,
        canonicalUrl: probe.canonicalUrl,
        contentHash: probe.contentHash,
        simhash: probe.simhash,
        byline: null,
        dateline: null,
        body: probe.body,
      },
      storeSys.store,
    );
    lshLatencies.push(performance.now() - t0);

    const t1 = performance.now();
    dedup.evaluate(
      {
        sourceId: probe.sourceId,
        canonicalUrl: probe.canonicalUrl,
        contentHash: probe.contentHash,
        simhash: probe.simhash,
        byline: null,
        dateline: null,
        body: probe.body,
      },
      seededArticles,
    );
    linearLatencies.push(performance.now() - t1);
  }

  const lshAvg =
    Math.round((lshLatencies.reduce((a, b) => a + b, 0) / lshLatencies.length) * 1000) / 1000;
  const linearAvg =
    Math.round((linearLatencies.reduce((a, b) => a + b, 0) / linearLatencies.length) * 1000) / 1000;
  const sortedLshUs = lshLatencies.map((v) => v * 1000).sort((a, b) => a - b);

  console.log('2. 1,000-Article Deduplication Benchmark (200 probes):');
  console.log(`   LSH + O(1) Index Avg: ${lshAvg} ms/check`);
  console.log(`   LSH P50 / P95 / P99: ${computePercentile(sortedLshUs, 50)} / ${computePercentile(sortedLshUs, 95)} / ${computePercentile(sortedLshUs, 99)} us`);
  console.log(`   Linear Scan Avg: ${linearAvg} ms/check\n`);

  const rssMb = Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10;
  console.log(`3. Process RSS Memory: ${rssMb} MB`);

  await system.close();
  await storeSys.close();
}

runBenchmarks().catch((err) => {
  console.error('Benchmark failed:', err);
  process.exit(1);
});
