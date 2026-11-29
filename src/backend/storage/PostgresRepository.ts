import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { Pool } from 'pg';
import type { ArticleVersionRecord, CanonicalArticleRecord } from '../types.ts';

export class PostgresRepository {
  private readonly pool: Pool;
  private migrated = false;

  constructor(databaseUrl: string) {
    this.pool = new Pool({
      connectionString: databaseUrl,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    });
  }

  async ensureMigrated(): Promise<void> {
    if (this.migrated) return;
    const migrationsDir = path.resolve(process.cwd(), 'migrations');
    const files = [
      '000_story_intelligence_v2_base.sql',
      '001_discovery_subsystem.sql',
      '002_discovery_testing_and_observability.sql',
    ];
    const client = await this.pool.connect();
    try {
      for (const file of files) {
        const sql = await fs.readFile(path.join(migrationsDir, file), 'utf8');
        await client.query(sql);
      }
      this.migrated = true;
    } finally {
      client.release();
    }
  }

  async upsertArticleBundle(
    article: CanonicalArticleRecord,
    archivedVersion?: ArticleVersionRecord,
  ): Promise<void> {
    await this.ensureMigrated();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      await client.query(
        `INSERT INTO articles (
          id, source_id, canonical_url, content_hash, simhash, title, body,
          published_at, updated_at, category, language, quality,
          independence_group_id, origin_article_id, ingest_version, created_at
        ) VALUES ($1, $2, $3, decode($4, 'hex'), $5::bigint, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
        ON CONFLICT (id) DO UPDATE SET
          title = EXCLUDED.title,
          body = EXCLUDED.body,
          content_hash = EXCLUDED.content_hash,
          simhash = EXCLUDED.simhash,
          updated_at = EXCLUDED.updated_at,
          ingest_version = EXCLUDED.ingest_version`,
        [
          article.id,
          article.sourceId,
          article.canonicalUrl,
          article.contentHash,
          BigInt('0x' + article.simhash).toString(),
          article.title,
          article.body,
          article.publishedAt,
          article.updatedAt,
          article.category,
          article.language,
          article.quality,
          article.independenceGroupId,
          article.originArticleId,
          article.ingestVersion,
          article.createdAt,
        ],
      );

      if (archivedVersion) {
        await client.query(
          `INSERT INTO article_versions (id, article_id, version, title, body, content_hash, captured_at)
           VALUES ($1, $2, $3, $4, $5, decode($6, 'hex'), $7)
           ON CONFLICT (id) DO NOTHING`,
          [
            archivedVersion.id,
            archivedVersion.articleId,
            archivedVersion.version,
            archivedVersion.title,
            archivedVersion.body,
            archivedVersion.contentHash,
            archivedVersion.capturedAt,
          ],
        );
      }

      await client.query(
        `INSERT INTO article_extractions (
          article_id, original_url, alternative_title, lead, content_blocks,
          paragraph_count, char_count, lead_extracted, content_completeness,
          extraction_status, extraction_method, adapter_key, adapter_version,
          extraction_diagnostics, raw_snapshot, extracted_at
        ) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb, $15::jsonb, now())
        ON CONFLICT (article_id) DO UPDATE SET
          content_blocks = EXCLUDED.content_blocks,
          paragraph_count = EXCLUDED.paragraph_count,
          char_count = EXCLUDED.char_count,
          content_completeness = EXCLUDED.content_completeness,
          extraction_status = EXCLUDED.extraction_status,
          extraction_diagnostics = EXCLUDED.extraction_diagnostics,
          raw_snapshot = EXCLUDED.raw_snapshot,
          extracted_at = now()`,
        [
          article.id,
          article.originalUrl,
          article.alternativeTitle,
          article.lead,
          JSON.stringify(article.contentBlocks),
          article.paragraphCount,
          article.charCount,
          article.leadExtracted,
          article.contentCompleteness,
          article.extractionStatus,
          article.extractionMethod,
          article.adapterKey,
          article.adapterVersion,
          JSON.stringify(article.extractionDiagnostics),
          JSON.stringify(article.rawSnapshot ?? {}),
        ],
      );

      await client.query('DELETE FROM article_images WHERE article_id = $1', [article.id]);
      if (article.mainImageUrl) {
        await client.query(
          `INSERT INTO article_images (
            id, article_id, role, position_in_body, image_url, original_src,
            caption, alt_text, credit, source_url, width, height,
            extraction_method, validation_status, validation_error
          ) VALUES ($1, $2, 'main', 0, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
          [
            crypto.randomUUID(),
            article.id,
            article.mainImageUrl,
            article.mainImageUrl,
            article.mainImageCaption,
            article.mainImageAlt,
            article.mainImageCredit,
            article.canonicalUrl,
            article.mainImageWidth,
            article.mainImageHeight,
            article.mainImageExtractionMethod,
            article.imageValidationStatus,
            article.imageValidationError,
          ],
        );
      }

      for (const img of article.bodyImages) {
        await client.query(
          `INSERT INTO article_images (
            id, article_id, role, position_in_body, image_url, original_src,
            caption, alt_text, credit, source_url, width, height,
            extraction_method, validation_status, validation_error
          ) VALUES ($1, $2, 'body', $3, $4, $5, $6, $7, $8, $9, $10, $11, 'body_selector', $12, $13)`,
          [
            crypto.randomUUID(),
            article.id,
            img.positionInBody,
            img.url,
            img.originalSrc,
            img.caption,
            img.alt,
            img.credit,
            img.sourceUrl,
            img.width,
            img.height,
            img.validationStatus,
            img.validationError ?? null,
          ],
        );
      }

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
