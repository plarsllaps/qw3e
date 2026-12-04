import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRssOrAtomFeed } from './rssParser';

test('parseRssOrAtomFeed parses RSS 2.0 items and strips HTML', () => {
  const rssXml = `<?xml version="1.0" encoding="UTF-8"?>
  <rss version="2.0">
    <channel>
      <title>Engineering Weekly</title>
      <item>
        <title><![CDATA[Node 22 Ships Native TypeScript]]></title>
        <link>https://example.dev/node-22-ts</link>
        <description><![CDATA[<p>Run <strong>.ts</strong> files directly without extra flags.</p>]]></description>
        <pubDate>Thu, 04 Dec 2026 10:00:00 GMT</pubDate>
        <category>Node.js</category>
      </item>
    </channel>
  </rss>`;

  const items = parseRssOrAtomFeed(rssXml, 'https://example.dev/rss.xml');
  assert.equal(items.length, 1);
  assert.equal(items[0].title, 'Node 22 Ships Native TypeScript');
  assert.equal(items[0].url, 'https://example.dev/node-22-ts');
  assert.equal(items[0].sourceLabel, 'Engineering Weekly');
  assert.equal(items[0].summary, 'Run .ts files directly without extra flags.');
  assert.deepEqual(items[0].tags, ['Node.js']);
});

test('parseRssOrAtomFeed parses Atom 1.0 entries and alternate links', () => {
  const atomXml = `<?xml version="1.0" encoding="utf-8"?>
  <feed xmlns="http://www.w3.org/2005/Atom">
    <title>Rust Blog</title>
    <entry>
      <title>Announcing Rust 1.90</title>
      <link rel="alternate" href="https://blog.rust-lang.org/2026/12/01/Rust-1.90.html" />
      <updated>2026-12-01T12:00:00Z</updated>
      <summary>Faster trait solver and diagnostics.</summary>
    </entry>
  </feed>`;

  const items = parseRssOrAtomFeed(atomXml, 'https://blog.rust-lang.org/feed.xml');
  assert.equal(items.length, 1);
  assert.equal(items[0].title, 'Announcing Rust 1.90');
  assert.equal(items[0].url, 'https://blog.rust-lang.org/2026/12/01/Rust-1.90.html');
  assert.equal(items[0].sourceLabel, 'Rust Blog');
});
