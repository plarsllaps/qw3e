import type { PipelineConfig, SourceFetchResult, TopicItem } from '../../shared/types';
import { readSelfOptimizationState } from '../optimizer/selfOptimizeStore';
import { annotateAndRankTopics, normalizeTopicKey } from './dedup';
import { parseRssOrAtomFeed } from './rssParser';
import { logEvent, readState, writeState } from './storage';

const USER_AGENT = 'CodePulse-ContentPipeline/1.0 (+https://github.com)';

interface GitHubReleaseResponse {
  id: number;
  tag_name: string;
  name: string | null;
  body: string | null;
  html_url: string;
  published_at: string | null;
  draft: boolean;
  prerelease: boolean;
}

interface HnItemResponse {
  id: number;
  title?: string;
  url?: string;
  score?: number;
  time?: number;
  type?: string;
  dead?: boolean;
  deleted?: boolean;
}

const DEV_KEYWORDS = [
  'typescript', 'javascript', 'node', 'react', 'rust', 'go', 'python', 'zig',
  'linux', 'compiler', 'database', 'postgres', 'sqlite', 'docker', 'kubernetes',
  'ai', 'llm', 'wasm', 'webassembly', 'css', 'html', 'api', 'git', 'github',
  'bun', 'deno', 'vite', 'nextjs', 'svelte', 'vue', 'kernel', 'llvm', 'c++',
  'java', 'swift', 'kotlin', 'open source', 'cli', 'terminal', 'performance',
  'benchmark', 'security', 'cloud', 'serverless', 'release', 'framework', 'sdk',
];

function isProgrammingTopic(title: string, url?: string): boolean {
  const haystack = `${title} ${url ?? ''}`.toLowerCase();
  return DEV_KEYWORDS.some((kw) => haystack.includes(kw));
}

async function fetchGitHubReleases(
  repos: string[]
): Promise<{ items: Omit<TopicItem, 'onCooldown' | 'cooldownReason' | 'cooldownUntil'>[]; error?: string }> {
  const items: Omit<TopicItem, 'onCooldown' | 'cooldownReason' | 'cooldownUntil'>[] = [];
  const errors: string[] = [];

  await Promise.all(
    repos.map(async (repo) => {
      try {
        const res = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=2`, {
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': USER_AGENT,
          },
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) {
          throw new Error(`GitHub ${repo} HTTP ${res.status}`);
        }
        const releases = (await res.json()) as GitHubReleaseResponse[];
        for (const rel of releases) {
          if (rel.draft) continue;
          const cleanName = (rel.name || rel.tag_name).trim();
          const title = cleanName.toLowerCase().includes(repo.split('/')[1].toLowerCase())
            ? cleanName
            : `${repo.split('/')[1]} ${cleanName}`;
          const summary = (rel.body || '')
            .replace(/[#*`>\[\]()]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 320);

          items.push({
            id: `gh-${rel.id}`,
            topicKey: normalizeTopicKey(title, rel.html_url),
            title,
            summary: summary || `Official release ${rel.tag_name} published on ${repo}.`,
            url: rel.html_url,
            source: 'github_release',
            sourceLabel: `GitHub · ${repo}`,
            publishedAt: rel.published_at || new Date().toISOString(),
            score: rel.prerelease ? 70 : 95,
            tags: [repo.split('/')[1].toLowerCase(), 'release'],
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(msg);
      }
    })
  );

  if (errors.length > 0) {
    await logEvent('warn', 'sources', `GitHub partial fetch warnings (${errors.length}/${repos.length})`, errors.join('; '));
  }

  return {
    items,
    error: items.length === 0 && errors.length > 0 ? errors[0] : undefined,
  };
}

async function fetchHackerNews(
  minScore: number
): Promise<{ items: Omit<TopicItem, 'onCooldown' | 'cooldownReason' | 'cooldownUntil'>[]; error?: string }> {
  try {
    const topRes = await fetch('https://hacker-news.firebaseio.com/v0/topstories.json', {
      signal: AbortSignal.timeout(8000),
    });
    if (!topRes.ok) {
      throw new Error(`HN topstories HTTP ${topRes.status}`);
    }
    const ids = ((await topRes.json()) as number[]).slice(0, 30);

    const stories = await Promise.all(
      ids.map(async (id) => {
        try {
          const itemRes = await fetch(`https://hacker-news.firebaseio.com/v0/item/${id}.json`, {
            signal: AbortSignal.timeout(6000),
          });
          if (!itemRes.ok) return null;
          return (await itemRes.json()) as HnItemResponse;
        } catch {
          return null;
        }
      })
    );

    const items: Omit<TopicItem, 'onCooldown' | 'cooldownReason' | 'cooldownUntil'>[] = [];
    for (const story of stories) {
      if (!story || story.dead || story.deleted || story.type !== 'story' || !story.title) continue;
      const score = story.score ?? 0;
      if (score < minScore) continue;
      const targetUrl = story.url || `https://news.ycombinator.com/item?id=${story.id}`;
      if (!isProgrammingTopic(story.title, story.url)) continue;

      items.push({
        id: `hn-${story.id}`,
        topicKey: normalizeTopicKey(story.title, targetUrl),
        title: story.title.trim(),
        summary: `Trending on Hacker News with ${score} points. Source discussion at news.ycombinator.com/item?id=${story.id}`,
        url: targetUrl,
        source: 'hacker_news',
        sourceLabel: `Hacker News · ${score} pts`,
        publishedAt: story.time ? new Date(story.time * 1000).toISOString() : new Date().toISOString(),
        score: Math.min(100, Math.round(50 + score / 8)),
        tags: ['hacker-news', 'trending'],
      });
    }

    return { items: items.slice(0, 12) };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await logEvent('error', 'sources', 'Hacker News API fetch failed', msg);
    return { items: [], error: msg };
  }
}

async function fetchRssFeeds(
  feeds: string[]
): Promise<{ items: Omit<TopicItem, 'onCooldown' | 'cooldownReason' | 'cooldownUntil'>[]; error?: string }> {
  const items: Omit<TopicItem, 'onCooldown' | 'cooldownReason' | 'cooldownUntil'>[] = [];
  const errors: string[] = [];

  await Promise.all(
    feeds.map(async (feedUrl) => {
      try {
        const res = await fetch(feedUrl, {
          headers: {
            Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml',
            'User-Agent': USER_AGENT,
          },
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) {
          throw new Error(`RSS ${feedUrl} HTTP ${res.status}`);
        }
        const xml = await res.text();
        const parsed = parseRssOrAtomFeed(xml, feedUrl, 4);
        items.push(...parsed);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(msg);
      }
    })
  );

  if (errors.length > 0) {
    await logEvent('warn', 'sources', `RSS partial fetch warnings (${errors.length}/${feeds.length})`, errors.join('; '));
  }

  return {
    items,
    error: items.length === 0 && errors.length > 0 ? errors[0] : undefined,
  };
}

export async function fetchAllContentSources(
  overrideConfig?: PipelineConfig
): Promise<{ topics: TopicItem[]; result: SourceFetchResult }> {
  const [state, optState] = await Promise.all([readState(), readSelfOptimizationState()]);
  const config = overrideConfig ?? state.config;

  await logEvent('info', 'sources', `Fetching sources (${config.githubRepos.length} GitHub repos, HN API, ${config.rssFeeds.length} RSS feeds)`);

  const [gh, hn, rss] = await Promise.all([
    fetchGitHubReleases(config.githubRepos),
    fetchHackerNews(optState.genome.hnMinScore || config.hnMinScore),
    fetchRssFeeds(config.rssFeeds),
  ]);

  const combined = [...gh.items, ...hn.items, ...rss.items];
  const rankedTopics = annotateAndRankTopics(combined, state.history, Date.now(), optState.genome);

  const freshItems = rankedTopics.filter((t) => !t.onCooldown).length;
  const cooldownItems = rankedTopics.length - freshItems;

  const result: SourceFetchResult = {
    fetchedAt: new Date().toISOString(),
    totalItems: rankedTopics.length,
    freshItems,
    cooldownItems,
    sourceStatus: [
      { source: 'github_release', label: 'GitHub Releases', count: gh.items.length, error: gh.error },
      { source: 'hacker_news', label: 'Hacker News API', count: hn.items.length, error: hn.error },
      { source: 'dev_blog_rss', label: 'Dev Blogs RSS', count: rss.items.length, error: rss.error },
    ],
  };

  await writeState({
    ...state,
    topics: rankedTopics,
    lastFetch: result,
  });

  await logEvent(
    'info',
    'sources',
    `Fetched ${rankedTopics.length} unique topics (${freshItems} fresh, ${cooldownItems} on 7-day cooldown)`
  );

  return { topics: rankedTopics, result };
}
