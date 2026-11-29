import { DiscoverySystem } from '../src/backend/DiscoverySystem.ts';

async function runLiveProbe() {
  const targetSourceIds = process.argv.slice(2);
  const sourceIds =
    targetSourceIds.length > 0
      ? targetSourceIds
      : ['11111111-1111-4111-8111-111111111101']; // Default: Daily Prothom Alo

  console.log(`Running opt-in live probe for sourceIds: ${sourceIds.join(', ')}`);
  const system = new DiscoverySystem(null);

  try {
    const res = await system.engineOne.run({
      mode: 'live',
      sourceIds,
      validateImages: true,
      concurrency: 2,
    });

    console.log('Run status:', res.run.status);
    for (const s of res.sources) {
      console.log(
        `[${s.sourceName}] status=${s.status} http=${s.homepageHttpStatus} links=${s.linksDiscovered} articles=${s.articlesFetched} images=${s.imagesExtracted} missing=${s.imagesMissing} errors=${s.errors.length}`,
      );
      if (s.errors.length > 0) {
        console.log('  Errors:', s.errors.slice(0, 5));
      }
    }
  } finally {
    await system.close();
  }
}

runLiveProbe().catch((err) => {
  console.error('Live probe error:', err);
  process.exit(1);
});
