import test from 'node:test';
import assert from 'node:assert/strict';
import {
  annotateAndRankTopics,
  getNextFormat,
  isTopicOnCooldown,
  normalizeTopicKey,
} from './dedup';
import type { CoveredTopicRecord } from '../../shared/types';

test('normalizeTopicKey strips version numbers and stop words', () => {
  const keyA = normalizeTopicKey('Node.js v22.11.0 Release');
  const keyB = normalizeTopicKey('Node.js v22.12.0 Release');
  assert.equal(keyA, keyB);
});

test('isTopicOnCooldown blocks same topic within 7 days and allows after 7 days', () => {
  const now = Date.UTC(2026, 11, 4, 12, 0, 0);
  const threeDaysAgo = new Date(now - 3 * 24 * 60 * 60 * 1000).toISOString();
  const eightDaysAgo = new Date(now - 8 * 24 * 60 * 60 * 1000).toISOString();

  const recentHistory: CoveredTopicRecord[] = [
    {
      topicKey: 'typescript-compiler-rewrite-go',
      title: 'TypeScript Compiler Rewrite in Go',
      url: 'https://devblogs.microsoft.com/typescript/ts-go/',
      format: 'whats_new_in',
      coveredAt: threeDaysAgo,
    },
  ];

  // Exact URL match within 7 days
  const sameUrl = isTopicOnCooldown(
    {
      topicKey: 'other-key',
      title: 'Different Title',
      url: 'https://devblogs.microsoft.com/typescript/ts-go',
    },
    recentHistory,
    now
  );
  assert.equal(sameUrl.onCooldown, true);

  // Similar keyword overlap within 7 days
  const similarTitle = isTopicOnCooldown(
    {
      topicKey: 'ts-compiler-go-port',
      title: 'TypeScript Compiler Ported to Go',
      url: 'https://news.ycombinator.com/item?id=123',
    },
    recentHistory,
    now
  );
  assert.equal(similarTitle.onCooldown, true);

  // Unrelated topic is allowed
  const unrelated = isTopicOnCooldown(
    {
      topicKey: 'rust-async-closures',
      title: 'Rust 1.85 Stabilizes Async Closures',
      url: 'https://blog.rust-lang.org/async-closures',
    },
    recentHistory,
    now
  );
  assert.equal(unrelated.onCooldown, false);

  // Same topic covered 8 days ago is allowed again
  const expiredHistory: CoveredTopicRecord[] = [
    { ...recentHistory[0], coveredAt: eightDaysAgo },
  ];
  const afterCooldown = isTopicOnCooldown(
    {
      topicKey: 'typescript-compiler-rewrite-go',
      title: 'TypeScript Compiler Rewrite in Go',
      url: 'https://devblogs.microsoft.com/typescript/ts-go/',
    },
    expiredHistory,
    now
  );
  assert.equal(afterCooldown.onCooldown, false);
});

test('getNextFormat strictly cycles news_roundup -> whats_new_in -> quick_tip', () => {
  assert.equal(getNextFormat([]), 'news_roundup');
  assert.equal(getNextFormat(['news_roundup']), 'whats_new_in');
  assert.equal(getNextFormat(['whats_new_in']), 'quick_tip');
  assert.equal(getNextFormat(['quick_tip']), 'news_roundup');
});

test('annotateAndRankTopics deduplicates URLs and puts fresh topics above cooldown topics', () => {
  const now = Date.UTC(2026, 11, 4, 12, 0, 0);
  const history: CoveredTopicRecord[] = [
    {
      topicKey: 'bun-http-server',
      title: 'Bun 1.3 Native HTTP Server',
      url: 'https://bun.sh/blog/bun-1-3',
      format: 'news_roundup',
      coveredAt: new Date(now - 1000 * 60 * 60).toISOString(),
    },
  ];

  const ranked = annotateAndRankTopics(
    [
      {
        id: '1',
        topicKey: 'bun-http-server',
        title: 'Bun 1.3 Native HTTP Server',
        summary: 'Fast server',
        url: 'https://bun.sh/blog/bun-1-3/',
        source: 'dev_blog_rss',
        sourceLabel: 'Bun Blog',
        publishedAt: new Date(now).toISOString(),
        score: 200,
        tags: ['bun'],
      },
      {
        id: '2',
        topicKey: 'bun-http-dup',
        title: 'Duplicate URL item',
        summary: 'Dup',
        url: 'https://bun.sh/blog/bun-1-3',
        source: 'hacker_news',
        sourceLabel: 'Hacker News',
        publishedAt: new Date(now).toISOString(),
        score: 300,
        tags: ['bun'],
      },
      {
        id: '3',
        topicKey: 'react-view-transitions',
        title: 'React View Transitions API',
        summary: 'Smooth transitions',
        url: 'https://react.dev/blog/view-transitions',
        source: 'dev_blog_rss',
        sourceLabel: 'React Blog',
        publishedAt: new Date(now).toISOString(),
        score: 90,
        tags: ['react'],
      },
    ],
    history,
    now
  );

  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].id, '3');
  assert.equal(ranked[0].onCooldown, false);
  assert.equal(ranked[1].id, '1');
  assert.equal(ranked[1].onCooldown, true);
});
