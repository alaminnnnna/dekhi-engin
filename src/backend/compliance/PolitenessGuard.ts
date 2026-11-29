import dns from 'node:dns/promises';
import net from 'node:net';
import type { DiscoverySourceConfig, SourceRecord } from '../types.ts';

export const CRAWLER_USER_AGENT =
  'dekhiDiscoveryBot/2.0 (+https://dekhi.news/crawler; public-news-indexing)';

const PRIVATE_IP_PATTERNS = [
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\./,
  /^0\./,
  /^::1$/i,
  /^fc00:/i,
  /^fd[0-9a-f]{2}:/i,
  /^fe80:/i,
  /^::ffff:127\./i,
  /^::ffff:10\./i,
  /^::ffff:169\.254\./i,
  /^::ffff:192\.168\./i,
];

const PAYWALL_OR_ACCESS_BLOCK_PATTERNS = [
  /subscribe\s+to\s+(continue|read)/i,
  /please\s+log\s*in\s+to\s+read/i,
  /members[-\s]+only\s+content/i,
  /captcha/i,
  /cf-browser-verification/i,
  /সাবস্ক্রাইব\s*করুন\s*পড়তে/,
  /লগইন\s*করে\s*সম্পূর্ণ\s*পড়ুন/,
];

interface RobotsPolicyCacheEntry {
  fetchedAt: number;
  allowed: boolean;
  disallowPrefixes: string[];
  crawlDelaySec: number | null;
}

interface DomainRateState {
  lastRequestAt: number;
  activeRequests: number;
  backoffUntil: number;
  waiters: Array<() => void>;
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();
  if (PRIVATE_IP_PATTERNS.some((p) => p.test(normalized))) {
    return true;
  }
  if (net.isIPv4(normalized)) {
    const parts = normalized.split('.').map(Number);
    if (parts[0] === 0 || parts[0] === 10 || parts[0] === 127) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
  }
  return false;
}

export function collectAllowedDomainsForSource(
  source: SourceRecord,
  includeImageCdns = false,
): string[] {
  const domains = [source.domain, ...(source.domainAliases ?? [])];
  if (includeImageCdns && source.imageCdnDomains) {
    domains.push(...source.imageCdnDomains);
  }
  return Array.from(new Set(domains.map((d) => d.toLowerCase())));
}

export class PolitenessGuard {
  private robotsCache = new Map<string, RobotsPolicyCacheEntry>();
  private rateState = new Map<string, DomainRateState>();
  private readonly robotsTtlMs = 30 * 60 * 1000;

  validateOutboundUrl(rawUrl: string, allowedDomains: string[]): URL {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new Error(`Invalid URL rejected by security guard: ${rawUrl}`);
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`Unsupported URL scheme rejected: ${parsed.protocol}`);
    }

    const hostname = parsed.hostname.toLowerCase();
    if (
      hostname === 'localhost' ||
      hostname === '0.0.0.0' ||
      hostname.endsWith('.local') ||
      hostname.endsWith('.internal') ||
      isPrivateOrReservedIp(hostname)
    ) {
      throw new Error(`Loopback/private address rejected: ${hostname}`);
    }

    const normalizedAllowed = allowedDomains.map((d) => d.toLowerCase().replace(/^www\./, ''));
    const cleanHost = hostname.replace(/^www\./, '');
    const hostMatches = normalizedAllowed.some(
      (domain) => cleanHost === domain || cleanHost.endsWith(`.${domain}`),
    );
    if (!hostMatches) {
      throw new Error(
        `Domain ${hostname} is not in configured source allowlist (${normalizedAllowed.slice(0, 6).join(', ')})`,
      );
    }

    return parsed;
  }

  async verifyPublicDnsResolution(hostname: string): Promise<void> {
    if (net.isIP(hostname)) {
      if (isPrivateOrReservedIp(hostname)) {
        throw new Error(`Private/reserved IP rejected: ${hostname}`);
      }
      return;
    }

    const records = await dns.lookup(hostname, { all: true });
    if (records.length === 0) {
      throw new Error(`DNS lookup returned no addresses for ${hostname}`);
    }
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        throw new Error(
          `DNS resolution for ${hostname} pointed to private/reserved address ${rec.address}`,
        );
      }
    }
  }

  parseRobotsTxt(content: string, userAgentName = 'dekhiDiscoveryBot'): {
    disallowPrefixes: string[];
    crawlDelaySec: number | null;
  } {
    const lines = content.split(/\r?\n/);
    let currentAgentMatches = false;
    let specificAgentMatched = false;
    const specificDisallow: string[] = [];
    const wildcardDisallow: string[] = [];
    let specificDelay: number | null = null;
    let wildcardDelay: number | null = null;
    let activeGroup: 'specific' | 'wildcard' | 'other' = 'other';

    for (const rawLine of lines) {
      const line = rawLine.split('#')[0]?.trim() ?? '';
      if (!line) continue;

      const colonIdx = line.indexOf(':');
      if (colonIdx === -1) continue;
      const directive = line.slice(0, colonIdx).trim().toLowerCase();
      const value = line.slice(colonIdx + 1).trim();

      if (directive === 'user-agent') {
        const agent = value.toLowerCase();
        if (agent === userAgentName.toLowerCase()) {
          activeGroup = 'specific';
          specificAgentMatched = true;
          currentAgentMatches = true;
        } else if (agent === '*') {
          activeGroup = 'wildcard';
          currentAgentMatches = true;
        } else {
          activeGroup = 'other';
          currentAgentMatches = false;
        }
        continue;
      }

      if (!currentAgentMatches) continue;

      if (directive === 'disallow' && value) {
        if (activeGroup === 'specific') specificDisallow.push(value);
        else if (activeGroup === 'wildcard') wildcardDisallow.push(value);
      } else if (directive === 'crawl-delay') {
        const parsedDelay = Number(value);
        if (Number.isFinite(parsedDelay) && parsedDelay >= 0) {
          if (activeGroup === 'specific') specificDelay = parsedDelay;
          else if (activeGroup === 'wildcard') wildcardDelay = parsedDelay;
        }
      }
    }

    return {
      disallowPrefixes: specificAgentMatched ? specificDisallow : wildcardDisallow,
      crawlDelaySec: specificDelay ?? wildcardDelay,
    };
  }

  async checkRobotsPermission(
    targetUrl: URL,
    sourceConfig: DiscoverySourceConfig,
    mode: 'live' | 'fixture',
  ): Promise<{ allowed: boolean; crawlDelaySec: number | null; reason: string; freshCheck: boolean }> {
    const domain = targetUrl.hostname.toLowerCase();
    const cached = this.robotsCache.get(domain);
    const now = Date.now();

    if (cached && now - cached.fetchedAt < this.robotsTtlMs) {
      const blocked = cached.disallowPrefixes.some((prefix) =>
        prefix === '/' || targetUrl.pathname.startsWith(prefix),
      );
      return {
        allowed: !blocked,
        crawlDelaySec: cached.crawlDelaySec,
        reason: blocked
          ? `Path ${targetUrl.pathname} disallowed by cached robots.txt`
          : 'Permitted by cached robots.txt',
        freshCheck: false,
      };
    }

    if (mode === 'fixture') {
      const entry: RobotsPolicyCacheEntry = {
        fetchedAt: now,
        allowed: sourceConfig.robotsAllowed,
        disallowPrefixes: sourceConfig.robotsAllowed ? ['/wp-admin/', '/login'] : ['/'],
        crawlDelaySec: sourceConfig.robotsCrawlDelaySec ?? 1,
      };
      this.robotsCache.set(domain, entry);
      const blocked = entry.disallowPrefixes.some((prefix) =>
        prefix === '/' || targetUrl.pathname.startsWith(prefix),
      );
      return {
        allowed: !blocked,
        crawlDelaySec: entry.crawlDelaySec,
        reason: blocked ? 'Disallowed in source robots policy' : 'Permitted by source robots policy',
        freshCheck: true,
      };
    }

    try {
      await this.verifyPublicDnsResolution(domain);
      const robotsUrl = new URL('/robots.txt', targetUrl.origin);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(robotsUrl.toString(), {
        headers: { 'User-Agent': CRAWLER_USER_AGENT },
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (res.status === 404 || res.status === 410) {
        this.robotsCache.set(domain, {
          fetchedAt: now,
          allowed: true,
          disallowPrefixes: [],
          crawlDelaySec: null,
        });
        return {
          allowed: true,
          crawlDelaySec: null,
          reason: 'No robots.txt present (404)',
          freshCheck: true,
        };
      }

      if (res.status === 401 || res.status === 403) {
        this.robotsCache.set(domain, {
          fetchedAt: now,
          allowed: false,
          disallowPrefixes: ['/'],
          crawlDelaySec: null,
        });
        return {
          allowed: false,
          crawlDelaySec: null,
          reason: `robots.txt returned HTTP ${res.status}`,
          freshCheck: true,
        };
      }

      const text = await res.text();
      const parsed = this.parseRobotsTxt(text);
      this.robotsCache.set(domain, {
        fetchedAt: now,
        allowed: !parsed.disallowPrefixes.includes('/'),
        disallowPrefixes: parsed.disallowPrefixes,
        crawlDelaySec: parsed.crawlDelaySec,
      });

      const blocked = parsed.disallowPrefixes.some((prefix) =>
        prefix === '/' || targetUrl.pathname.startsWith(prefix),
      );
      return {
        allowed: !blocked,
        crawlDelaySec: parsed.crawlDelaySec,
        reason: blocked
          ? `Path ${targetUrl.pathname} disallowed by live robots.txt`
          : 'Permitted by live robots.txt',
        freshCheck: true,
      };
    } catch (err) {
      return {
        allowed: true,
        crawlDelaySec: sourceConfig.robotsCrawlDelaySec ?? 2,
        reason: `robots.txt check fell back to conservative rate limit (${err instanceof Error ? err.message : 'network'})`,
        freshCheck: true,
      };
    }
  }

  private async sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
    if (ms <= 0) return;
    if (signal?.aborted) {
      throw new Error('Aborted while waiting for domain rate limit slot');
    }
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        clearTimeout(timer);
        reject(new Error('Aborted while waiting for domain rate limit slot'));
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  async acquireDomainSlot(
    domain: string,
    rateLimitRpm: number,
    concurrencyLimit: number,
    crawlDelaySec: number | null,
    signal?: AbortSignal,
  ): Promise<() => void> {
    const key = domain.toLowerCase().replace(/^www\./, '');
    let state = this.rateState.get(key);
    if (!state) {
      state = {
        lastRequestAt: 0,
        activeRequests: 0,
        backoffUntil: 0,
        waiters: [],
      };
      this.rateState.set(key, state);
    }

    const maxConc = Math.max(concurrencyLimit, 1);

    // Event-driven semaphore wait (replaces 25ms busy poll)
    while (state.activeRequests >= maxConc) {
      if (signal?.aborted) {
        throw new Error('Aborted while waiting for domain concurrency semaphore');
      }
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          const idx = state!.waiters.indexOf(onReady);
          if (idx >= 0) state!.waiters.splice(idx, 1);
          reject(new Error('Aborted while waiting for domain concurrency semaphore'));
        };
        const onReady = () => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        };
        state!.waiters.push(onReady);
        signal?.addEventListener('abort', onAbort, { once: true });
      });
    }

    state.activeRequests += 1;

    try {
      const minIntervalMs = Math.max(
        Math.ceil(60_000 / Math.max(rateLimitRpm, 1)),
        (crawlDelaySec ?? 0) * 1000,
      );
      const waitUntil = Math.max(
        state.backoffUntil,
        state.lastRequestAt + minIntervalMs,
      );
      const delayMs = waitUntil - Date.now();
      if (delayMs > 0) {
        // Respect Crawl-delay & Retry-After accurately (capped at 60s safety ceiling)
        await this.sleepWithSignal(Math.min(delayMs, 60_000), signal);
      }
      state.lastRequestAt = Date.now();
    } catch (err) {
      state.activeRequests = Math.max(0, state.activeRequests - 1);
      const next = state.waiters.shift();
      if (next) next();
      throw err;
    }

    let released = false;
    return () => {
      if (released) return;
      released = true;
      state!.activeRequests = Math.max(0, state!.activeRequests - 1);
      const next = state!.waiters.shift();
      if (next) next();
    };
  }

  recordRateLimitResponse(domain: string, retryAfterHeader: string | null): void {
    const key = domain.toLowerCase().replace(/^www\./, '');
    const state = this.rateState.get(key) ?? {
      lastRequestAt: Date.now(),
      activeRequests: 0,
      backoffUntil: 0,
      waiters: [],
    };
    const retrySec = retryAfterHeader ? Number(retryAfterHeader) : 30;
    const waitMs = Number.isFinite(retrySec) && retrySec > 0 ? retrySec * 1000 : 30_000;
    state.backoffUntil = Date.now() + Math.min(waitMs, 120_000);
    this.rateState.set(key, state);
  }

  detectAccessRestriction(html: string, httpStatus: number): {
    restricted: boolean;
    reason: string | null;
  } {
    if (httpStatus === 401 || httpStatus === 403 || httpStatus === 407) {
      return {
        restricted: true,
        reason: `HTTP ${httpStatus} access restriction encountered; respecting publisher policy`,
      };
    }

    for (const pattern of PAYWALL_OR_ACCESS_BLOCK_PATTERNS) {
      if (pattern.test(html)) {
        return {
          restricted: true,
          reason: `Detected paywall/login/CAPTCHA barrier (${pattern.source}); bypassing prohibited`,
        };
      }
    }

    return { restricted: false, reason: null };
  }
}
