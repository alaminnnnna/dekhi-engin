import crypto from 'node:crypto';

const BANGLA_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
const ASCII_DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

const TRACKING_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'fbclid',
  'gclid',
  'yclid',
  'mc_cid',
  'mc_eid',
  'ref',
  'source',
  'amp',
]);

const BOILERPLATE_PATTERNS = [
  /^\s*আরও\s*পড়ুন[:：]?.*$/gim,
  /^\s*সর্বশেষ\s*সংবাদ\s*পেতে.*$/gim,
  /^\s*নিউজলেটার\s*সাবস্ক্রাইব.*$/gim,
  /^\s*Read\s+more[:：]?.*$/gim,
  /^\s*Follow\s+us\s+on\s+(Facebook|Google\s+News).*$/gim,
  /^\s*শেয়ার\s*করুন[:：]?\s*$/gim,
];

export function normalizeUrl(rawUrl: string, baseUrl?: string): string {
  const parsed = baseUrl ? new URL(rawUrl, baseUrl) : new URL(rawUrl);
  parsed.hash = '';
  parsed.hostname = parsed.hostname.toLowerCase();

  if (parsed.hostname.startsWith('www.')) {
    parsed.hostname = parsed.hostname.slice(4);
  }

  if ((parsed.protocol === 'https:' && parsed.port === '443') || (parsed.protocol === 'http:' && parsed.port === '80')) {
    parsed.port = '';
  }

  for (const key of Array.from(parsed.searchParams.keys())) {
    if (TRACKING_PARAMS.has(key.toLowerCase()) || key.toLowerCase().startsWith('utm_')) {
      parsed.searchParams.delete(key);
    }
  }
  parsed.searchParams.sort();

  parsed.pathname = parsed.pathname.replace(/\/(index\.(html?|php))$/i, '/');
  if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
    parsed.pathname = parsed.pathname.slice(0, -1);
  }

  return parsed.toString();
}

export function normalizeImageUrl(rawSrc: string, pageUrl: string): string | null {
  const trimmed = rawSrc.trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('javascript:') || trimmed.startsWith('blob:')) {
    return null;
  }
  try {
    const resolved = new URL(trimmed, pageUrl);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
      return null;
    }
    resolved.hash = '';
    return resolved.toString();
  } catch {
    return null;
  }
}

export function normalizeBanglaUnicode(input: string): string {
  if (!input) return '';
  let text = input.normalize('NFC');

  // Canonicalize decomposed ড়/ঢ়/য় into precomposed NFC codepoints
  text = text
    .replace(/\u09A1\u09BC/g, '\u09DC')
    .replace(/\u09A2\u09BC/g, '\u09DD')
    .replace(/\u09AF\u09BC/g, '\u09DF');

  // Preserve ZWJ only in valid Bangla conjunct sequences (e.g., র‍্যাব); strip stray ZWNJ/ZWJ elsewhere
  text = text.replace(/\u200B/g, '');
  text = text.replace(/\u200C/g, '');
  text = text.replace(/([^\u0980-\u09FF])\u200D|\u200D([^\u0980-\u09FF])/g, '$1$2');

  // Normalize smart quotes, dashes, and Bangla danda spacing
  text = text
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\u2014|\u2013/g, '-')
    .replace(/\|\|/g, '॥')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return text;
}

export function stripBoilerplateWithAudit(input: string): {
  cleaned: string;
  strippedLines: string[];
} {
  let cleaned = input;
  const strippedLines: string[] = [];

  for (const pattern of BOILERPLATE_PATTERNS) {
    cleaned = cleaned.replace(pattern, (match) => {
      const trimmed = match.trim();
      if (trimmed) strippedLines.push(trimmed);
      return '';
    });
  }

  // Handle inline trailing "আরও পড়ুন: ..." only when separated by sentence boundary
  cleaned = cleaned.replace(/\s+(?:আরও\s*পড়ুন|Read\s+more)[:：]\s*[^\n।.]{0,120}[।.]?\s*$/gim, (match) => {
    strippedLines.push(match.trim());
    return '';
  });

  return {
    cleaned: cleaned.replace(/\n{3,}/g, '\n\n').trim(),
    strippedLines,
  };
}

export function stripBoilerplate(input: string): string {
  return stripBoilerplateWithAudit(input).cleaned;
}

export function toAsciiNumerals(input: string): string {
  let out = input;
  for (let i = 0; i < 10; i++) {
    out = out.replaceAll(BANGLA_DIGITS[i], ASCII_DIGITS[i]);
  }
  return out;
}

export function toBanglaNumerals(input: string): string {
  let out = input;
  for (let i = 0; i < 10; i++) {
    out = out.replaceAll(ASCII_DIGITS[i], BANGLA_DIGITS[i]);
  }
  return out;
}

export function detectLanguage(text: string): 'bn' | 'en' | 'mixed' {
  const banglaChars = (text.match(/[\u0980-\u09FF]/g) ?? []).length;
  const latinChars = (text.match(/[A-Za-z]/g) ?? []).length;
  const total = banglaChars + latinChars;
  if (total === 0) return 'bn';
  const banglaRatio = banglaChars / total;
  if (banglaRatio >= 0.75) return 'bn';
  if (banglaRatio <= 0.2) return 'en';
  return 'mixed';
}

export function extractLead(body: string, sentenceOrParagraphLimit = 2): string {
  const paragraphs = body
    .split(/\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 20);
  if (paragraphs.length > 0) {
    return paragraphs.slice(0, sentenceOrParagraphLimit).join(' ');
  }
  return body.slice(0, 320);
}

export function countWords(text: string): number {
  return text
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0).length;
}

export function computeSha256(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

export function computeSimHash64(text: string): string {
  const normalized = toAsciiNumerals(normalizeBanglaUnicode(text)).toLowerCase();
  const tokens = normalized.split(/[\s,।.!?;:"'()\-–]+/).filter((t) => t.length > 1);

  const shingles: string[] = [];
  if (tokens.length < 5) {
    shingles.push(...tokens);
  } else {
    for (let i = 0; i <= tokens.length - 5; i++) {
      shingles.push(tokens.slice(i, i + 5).join(' '));
    }
  }

  const bits = new Array<number>(64).fill(0);
  for (const shingle of shingles) {
    const hash = crypto.createHash('md5').update(shingle).digest();
    for (let byteIdx = 0; byteIdx < 8; byteIdx++) {
      const b = hash[byteIdx] ?? 0;
      for (let bitIdx = 0; bitIdx < 8; bitIdx++) {
        const idx = byteIdx * 8 + bitIdx;
        if ((b >> bitIdx) & 1) {
          bits[idx] += 1;
        } else {
          bits[idx] -= 1;
        }
      }
    }
  }

  let hex = '';
  for (let nibble = 0; nibble < 16; nibble++) {
    let val = 0;
    for (let bit = 0; bit < 4; bit++) {
      if (bits[nibble * 4 + bit] > 0) {
        val |= 1 << bit;
      }
    }
    hex += val.toString(16);
  }
  return hex;
}

export function simhashLshBands(hex: string): string[] {
  // Split 64-bit (16 hex chars) into 4 x 16-bit bands (4 hex chars each)
  if (hex.length !== 16) return [];
  return [
    `0:${hex.slice(0, 4)}`,
    `1:${hex.slice(4, 8)}`,
    `2:${hex.slice(8, 12)}`,
    `3:${hex.slice(12, 16)}`,
  ];
}

export function simhashHammingDistance(hexA: string, hexB: string): number {
  if (hexA.length !== hexB.length) return 64;
  let dist = 0;
  for (let i = 0; i < hexA.length; i++) {
    const xor = parseInt(hexA[i], 16) ^ parseInt(hexB[i], 16);
    dist +=
      (xor & 1) +
      ((xor >> 1) & 1) +
      ((xor >> 2) & 1) +
      ((xor >> 3) & 1);
  }
  return dist;
}

export function resolveAnchoredDate(text: string, publishedAtIso: string | null): string | null {
  if (!publishedAtIso) return null;
  const anchor = new Date(publishedAtIso);
  if (Number.isNaN(anchor.getTime())) return null;

  if (/গতকাল|yesterday/i.test(text)) {
    const d = new Date(anchor);
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  }
  if (/আজ|today/i.test(text)) {
    return anchor.toISOString().slice(0, 10);
  }
  return anchor.toISOString().slice(0, 10);
}

export function normalizeQueryText(query: string): string {
  return normalizeBanglaUnicode(query)
    .replace(/[?!।,;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function computeQueryFingerprint(query: string): string {
  const normalized = toAsciiNumerals(normalizeQueryText(query)).toLowerCase();
  const sortedTokens = Array.from(new Set(normalized.split(' ').filter(Boolean))).sort();
  return crypto.createHash('sha1').update(sortedTokens.join(' ')).digest('hex').slice(0, 16);
}
