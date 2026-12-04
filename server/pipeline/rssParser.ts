import crypto from 'node:crypto';
import { XMLParser } from 'fast-xml-parser';
import type { TopicItem } from '../../shared/types';
import { normalizeTopicKey } from './dedup';

function makeItemId(prefix: string, link: string): string {
  const hash = crypto.createHash('sha1').update(link).digest('hex').slice(0, 12);
  return `${prefix}-${hash}`;
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  trimValues: true,
});

function stripHtml(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function asText(node: unknown): string {
  if (typeof node === 'string') return node;
  if (typeof node === 'number') return String(node);
  if (node && typeof node === 'object') {
    const rec = node as Record<string, unknown>;
    if (typeof rec['#text'] === 'string') return rec['#text'];
    if (typeof rec['#cdata'] === 'string') return rec['#cdata'];
  }
  return '';
}

function resolveAtomLink(linkNode: unknown): string {
  if (typeof linkNode === 'string') return linkNode;
  if (Array.isArray(linkNode)) {
    const alternate = linkNode.find(
      (l) => l && typeof l === 'object' && (l as Record<string, unknown>)['@_rel'] === 'alternate'
    );
    const first = alternate ?? linkNode[0];
    return resolveAtomLink(first);
  }
  if (linkNode && typeof linkNode === 'object') {
    const rec = linkNode as Record<string, unknown>;
    if (typeof rec['@_href'] === 'string') return rec['@_href'];
    if (typeof rec['#text'] === 'string') return rec['#text'];
  }
  return '';
}

function toArray<T>(val: T | T[] | undefined): T[] {
  if (!val) return [];
  return Array.isArray(val) ? val : [val];
}

export function parseRssOrAtomFeed(
  xml: string,
  feedUrl: string,
  maxItems: number = 6
): Omit<TopicItem, 'onCooldown' | 'cooldownReason' | 'cooldownUntil'>[] {
  if (!xml || !xml.trim()) return [];
  const doc = parser.parse(xml) as Record<string, unknown>;
  const results: Omit<TopicItem, 'onCooldown' | 'cooldownReason' | 'cooldownUntil'>[] = [];

  // RSS 2.0
  const rss = doc.rss as Record<string, unknown> | undefined;
  if (rss?.channel) {
    const channel = rss.channel as Record<string, unknown>;
    const channelTitle = stripHtml(asText(channel.title)) || new URL(feedUrl).hostname;
    const items = toArray(channel.item as Record<string, unknown> | Record<string, unknown>[]);

    for (const item of items.slice(0, maxItems)) {
      const title = stripHtml(asText(item.title));
      const link = asText(item.link).trim() || asText(item.guid).trim();
      if (!title || !link) continue;

      const rawDesc = asText(item.description) || asText(item['content:encoded']);
      const summary = stripHtml(rawDesc).slice(0, 320);
      const pubRaw = asText(item.pubDate) || asText(item['dc:date']);
      const publishedAt = pubRaw && Number.isFinite(Date.parse(pubRaw))
        ? new Date(pubRaw).toISOString()
        : new Date().toISOString();

      const rawCats = toArray(item.category as unknown).map((c) => stripHtml(asText(c))).filter(Boolean);

      results.push({
        id: makeItemId('rss', link),
        topicKey: normalizeTopicKey(title, link),
        title,
        summary: summary || `${channelTitle} engineering post`,
        url: link,
        source: 'dev_blog_rss',
        sourceLabel: channelTitle,
        publishedAt,
        score: 75,
        tags: rawCats.length > 0 ? rawCats.slice(0, 4) : ['dev-blog'],
      });
    }
    return results;
  }

  // Atom 1.0
  const feed = doc.feed as Record<string, unknown> | undefined;
  if (feed) {
    const feedTitle = stripHtml(asText(feed.title)) || new URL(feedUrl).hostname;
    const entries = toArray(feed.entry as Record<string, unknown> | Record<string, unknown>[]);

    for (const entry of entries.slice(0, maxItems)) {
      const title = stripHtml(asText(entry.title));
      const link = resolveAtomLink(entry.link).trim();
      if (!title || !link) continue;

      const rawSummary = asText(entry.summary) || asText(entry.content);
      const summary = stripHtml(rawSummary).slice(0, 320);
      const pubRaw = asText(entry.published) || asText(entry.updated);
      const publishedAt = pubRaw && Number.isFinite(Date.parse(pubRaw))
        ? new Date(pubRaw).toISOString()
        : new Date().toISOString();

      results.push({
        id: makeItemId('atom', link),
        topicKey: normalizeTopicKey(title, link),
        title,
        summary: summary || `${feedTitle} engineering update`,
        url: link,
        source: 'dev_blog_rss',
        sourceLabel: feedTitle,
        publishedAt,
        score: 75,
        tags: ['dev-blog'],
      });
    }
  }

  return results;
}
