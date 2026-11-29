import { Agent, request as undiciRequest } from 'undici';
import type { DiscoverySourceConfig, ImageValidationStatus, SourceRecord } from '../types.ts';
import {
  CRAWLER_USER_AGENT,
  PolitenessGuard,
  collectAllowedDomainsForSource,
} from './PolitenessGuard.ts';
import { resolveFixtureResource, resolveFixtureImageProbe } from '../fixtures/newspaperFixtures.ts';
import { DiscoveryStore } from '../storage/DiscoveryStore.ts';

export type FetchMode = 'fixture' | 'live';

export interface FetchOptions {
  etag?: string | null;
  lastModified?: string | null;
  maxBytes?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface FetchOutcome {
  ok: boolean;
  status: number;
  body: string;
  notModified?: boolean;
  etag?: string | null;
  lastModified?: string | null;
  finalUrl?: string;
  blockedByRobots?: boolean;
  restrictedAccess?: boolean;
  bytesRead?: number;
  error?: string;
}

export interface ImageProbeResult {
  status: ImageValidationStatus;
  httpStatus: number | null;
  contentType: string | null;
  error: string | null;
}

const DEFAULT_HTML_MAX_BYTES = 5 * 1024 * 1024; // 5 MB

export class ResourceFetcher {
  private readonly httpAgent: Agent;

  constructor(
    private readonly store: DiscoveryStore,
    private readonly guard: PolitenessGuard,
  ) {
    this.httpAgent = new Agent({
      connections: 32,
      pipelining: 1,
      keepAliveTimeout: 15_000,
      keepAliveMaxTimeout: 60_000,
      headersTimeout: 10_000,
      bodyTimeout: 15_000,
    });
  }

  private getAllowedDomains(sourceId?: string): string[] {
    if (sourceId) {
      const entry = this.store.getSourceById(sourceId);
      if (entry) {
        return collectAllowedDomainsForSource(entry.source, false);
      }
    }
    const all: string[] = [];
    for (const s of this.store.getSources()) {
      all.push(...collectAllowedDomainsForSource(s.source, false));
    }
    return all;
  }

  private async readBodyWithCap(
    bodyStream: AsyncIterable<Uint8Array>,
    maxBytes: number,
  ): Promise<{ text: string; bytesRead: number }> {
    const chunks: Buffer[] = [];
    let total = 0;

    for await (const chunk of bodyStream) {
      total += chunk.byteLength;
      if (total > maxBytes) {
        throw new Error(`Response exceeded maximum allowed size (${maxBytes} bytes)`);
      }
      chunks.push(Buffer.from(chunk));
    }

    return {
      text: Buffer.concat(chunks).toString('utf8'),
      bytesRead: total,
    };
  }

  async fetch(
    rawUrl: string,
    sourceConfig: DiscoverySourceConfig,
    mode: FetchMode = 'fixture',
    options: FetchOptions = {},
  ): Promise<FetchOutcome> {
    const allowedDomains = this.getAllowedDomains(sourceConfig.sourceId);

    let parsedUrl: URL;
    try {
      parsedUrl = this.guard.validateOutboundUrl(rawUrl, allowedDomains);
    } catch (err) {
      return {
        ok: false,
        status: 400,
        body: '',
        error: err instanceof Error ? err.message : String(err),
      };
    }

    const robots = await this.guard.checkRobotsPermission(parsedUrl, sourceConfig, mode);
    // Avoid full DB rewrite on every cached robots hit; only update when freshly checked
    if (robots.freshCheck) {
      this.store.updateSourceConfig(sourceConfig.sourceId, {
        robotsAllowed: robots.allowed,
        robotsCrawlDelaySec: robots.crawlDelaySec,
        robotsCheckedAt: new Date().toISOString(),
      });
    }

    if (!robots.allowed) {
      return {
        ok: false,
        status: 403,
        body: '',
        blockedByRobots: true,
        error: robots.reason,
      };
    }

    if (mode === 'fixture') {
      const fixture = resolveFixtureResource(parsedUrl.toString());

      // Conditional ETag / Last-Modified short-circuit in fixture mode
      if (
        fixture.status < 400 &&
        ((options.etag && fixture.etag && options.etag === fixture.etag) ||
          (options.lastModified && fixture.lastModified && options.lastModified === fixture.lastModified))
      ) {
        return {
          ok: true,
          status: 304,
          notModified: true,
          body: '',
          etag: fixture.etag ?? options.etag ?? null,
          lastModified: fixture.lastModified ?? options.lastModified ?? null,
          finalUrl: parsedUrl.toString(),
          bytesRead: 0,
        };
      }

      if (fixture.status >= 400) {
        return {
          ok: false,
          status: fixture.status,
          body: fixture.body,
          error: `Fixture returned HTTP ${fixture.status} for ${parsedUrl.toString()}`,
        };
      }

      const restriction = this.guard.detectAccessRestriction(fixture.body, fixture.status);
      if (restriction.restricted) {
        return {
          ok: false,
          status: fixture.status,
          body: '',
          restrictedAccess: true,
          error: restriction.reason ?? 'Access restriction detected',
        };
      }

      return {
        ok: true,
        status: fixture.status,
        body: fixture.body,
        etag: fixture.etag ?? null,
        lastModified: fixture.lastModified ?? null,
        finalUrl: parsedUrl.toString(),
        bytesRead: Buffer.byteLength(fixture.body, 'utf8'),
      };
    }

    const release = await this.guard.acquireDomainSlot(
      parsedUrl.hostname,
      sourceConfig.rateLimitRpm,
      sourceConfig.concurrencyLimit,
      robots.crawlDelaySec,
      options.signal,
    );

    const maxBytes = options.maxBytes ?? DEFAULT_HTML_MAX_BYTES;
    const timeoutMs = options.timeoutMs ?? 12_000;

    try {
      let currentUrl = parsedUrl;
      const maxRedirects = 3;

      for (let hop = 0; hop <= maxRedirects; hop++) {
        await this.guard.verifyPublicDnsResolution(currentUrl.hostname);

        const headers: Record<string, string> = {
          'User-Agent': CRAWLER_USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'bn-BD,bn;q=0.9,en;q=0.8',
          'Accept-Encoding': 'gzip, deflate, br',
        };
        if (options.etag) headers['If-None-Match'] = options.etag;
        if (options.lastModified) headers['If-Modified-Since'] = options.lastModified;

        const controller = new AbortController();
        const onOuterAbort = () => controller.abort();
        options.signal?.addEventListener('abort', onOuterAbort, { once: true });
        const timer = setTimeout(() => controller.abort(), timeoutMs);

        try {
          const res = await undiciRequest(currentUrl.toString(), {
            method: 'GET',
            headers,
            dispatcher: this.httpAgent,
            signal: controller.signal,
          });

          if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            await res.body.dump().catch(() => undefined);
            if (hop === maxRedirects) {
              return {
                ok: false,
                status: 508,
                body: '',
                error: `Exceeded maximum redirect hops (${maxRedirects})`,
              };
            }
            const nextLoc = Array.isArray(res.headers.location)
              ? res.headers.location[0]
              : res.headers.location;
            const resolvedNext = new URL(nextLoc, currentUrl).toString();
            currentUrl = this.guard.validateOutboundUrl(resolvedNext, allowedDomains);
            continue;
          }

          if (res.statusCode === 304) {
            await res.body.dump().catch(() => undefined);
            const etagHeader = res.headers.etag;
            const lmHeader = res.headers['last-modified'];
            return {
              ok: true,
              status: 304,
              notModified: true,
              body: '',
              etag: (Array.isArray(etagHeader) ? etagHeader[0] : etagHeader) ?? options.etag ?? null,
              lastModified: (Array.isArray(lmHeader) ? lmHeader[0] : lmHeader) ?? options.lastModified ?? null,
              finalUrl: currentUrl.toString(),
              bytesRead: 0,
            };
          }

          if (res.statusCode === 429) {
            await res.body.dump().catch(() => undefined);
            const retryAfter = res.headers['retry-after'];
            this.guard.recordRateLimitResponse(
              currentUrl.hostname,
              Array.isArray(retryAfter) ? retryAfter[0] : retryAfter ?? null,
            );
            return {
              ok: false,
              status: 429,
              body: '',
              error: 'HTTP 429 Too Many Requests from publisher; backoff applied.',
            };
          }

          const contentLenRaw = res.headers['content-length'];
          const contentLen = Number(Array.isArray(contentLenRaw) ? contentLenRaw[0] : contentLenRaw);
          if (Number.isFinite(contentLen) && contentLen > maxBytes) {
            await res.body.dump().catch(() => undefined);
            return {
              ok: false,
              status: 413,
              body: '',
              error: `Content-Length ${contentLen} exceeds max allowed ${maxBytes} bytes`,
            };
          }

          if (res.statusCode >= 400) {
            await res.body.dump().catch(() => undefined);
            return {
              ok: false,
              status: res.statusCode,
              body: '',
              error: `HTTP ${res.statusCode} from ${currentUrl.hostname}`,
            };
          }

          const { text, bytesRead } = await this.readBodyWithCap(res.body, maxBytes);
          const restriction = this.guard.detectAccessRestriction(text, res.statusCode);
          if (restriction.restricted) {
            return {
              ok: false,
              status: res.statusCode,
              body: '',
              restrictedAccess: true,
              error: restriction.reason ?? 'Access restriction detected',
            };
          }

          const etagHeader = res.headers.etag;
          const lmHeader = res.headers['last-modified'];
          return {
            ok: true,
            status: res.statusCode,
            body: text,
            etag: (Array.isArray(etagHeader) ? etagHeader[0] : etagHeader) ?? null,
            lastModified: (Array.isArray(lmHeader) ? lmHeader[0] : lmHeader) ?? null,
            finalUrl: currentUrl.toString(),
            bytesRead,
          };
        } finally {
          clearTimeout(timer);
          options.signal?.removeEventListener('abort', onOuterAbort);
        }
      }

      return {
        ok: false,
        status: 500,
        body: '',
        error: 'Unexpected redirect loop termination',
      };
    } catch (err) {
      return {
        ok: false,
        status: 502,
        body: '',
        error: err instanceof Error ? err.message : 'Network fetch error',
      };
    } finally {
      release();
    }
  }

  async validateImageUrl(
    imageUrl: string,
    source: SourceRecord,
    sourceConfig: DiscoverySourceConfig,
    mode: FetchMode = 'fixture',
  ): Promise<ImageProbeResult> {
    if (mode === 'fixture') {
      return resolveFixtureImageProbe(imageUrl);
    }

    const allowedImageDomains = collectAllowedDomainsForSource(source, true);
    let parsed: URL;
    try {
      parsed = this.guard.validateOutboundUrl(imageUrl, allowedImageDomains);
    } catch (err) {
      return {
        status: 'unreachable',
        httpStatus: null,
        contentType: null,
        error: err instanceof Error ? err.message : 'Image URL failed allowlist validation',
      };
    }

    const release = await this.guard.acquireDomainSlot(
      parsed.hostname,
      Math.max(sourceConfig.rateLimitRpm, 30),
      Math.max(sourceConfig.concurrencyLimit, 2),
      null,
    );

    try {
      await this.guard.verifyPublicDnsResolution(parsed.hostname);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6_000);
      try {
        let res = await undiciRequest(parsed.toString(), {
          method: 'HEAD',
          headers: { 'User-Agent': CRAWLER_USER_AGENT },
          dispatcher: this.httpAgent,
          signal: controller.signal,
        });
        await res.body.dump().catch(() => undefined);

        if (res.statusCode === 405 || res.statusCode === 501) {
          res = await undiciRequest(parsed.toString(), {
            method: 'GET',
            headers: {
              'User-Agent': CRAWLER_USER_AGENT,
              Range: 'bytes=0-0',
            },
            dispatcher: this.httpAgent,
            signal: controller.signal,
          });
          await res.body.dump().catch(() => undefined);
        }

        const ctRaw = res.headers['content-type'];
        const contentType = (Array.isArray(ctRaw) ? ctRaw[0] : ctRaw) ?? null;

        if (res.statusCode < 200 || res.statusCode >= 300) {
          return {
            status: 'unreachable',
            httpStatus: res.statusCode,
            contentType,
            error: `Image endpoint returned HTTP ${res.statusCode}`,
          };
        }

        if (!contentType || !contentType.toLowerCase().startsWith('image/')) {
          return {
            status: 'invalid_content_type',
            httpStatus: res.statusCode,
            contentType,
            error: `Expected image/* Content-Type, received ${contentType ?? 'none'}`,
          };
        }

        return {
          status: 'valid',
          httpStatus: res.statusCode,
          contentType,
          error: null,
        };
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      return {
        status: 'unreachable',
        httpStatus: null,
        contentType: null,
        error: err instanceof Error ? err.message : 'Image probe network failure',
      };
    } finally {
      release();
    }
  }

  async close(): Promise<void> {
    await this.httpAgent.close();
  }
}
