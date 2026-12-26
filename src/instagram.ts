import type { Comment, Metrics } from './db.ts';
import { fetchJson } from './http.ts';
import { readToken, writeToken } from './tokens.ts';
import type { Collector, Remote } from './collect.ts';

const GRAPH = 'https://graph.instagram.com';
const BASE = ['views', 'reach', 'likes', 'comments', 'saved', 'shares', 'total_interactions', 'ig_reels_avg_watch_time', 'ig_reels_video_view_total_time'];
const WEEK = 7 * 24 * 3600_000;

/** Stores a long-lived token generated in the Meta app dashboard (Instagram API with Instagram Login). */
export async function loginInstagram(token: string): Promise<void> {
  const me = await fetchJson(`${GRAPH}/me?${new URLSearchParams({ fields: 'username', access_token: token })}`);
  writeToken('instagram', { access_token: token, refreshed_at: Date.now() });
  console.log(`Instagram connected as @${me.username}.`);
}

export async function instagram(): Promise<Collector> {
  let { access_token, refreshed_at } = readToken('instagram');
  // Long-lived tokens expire after 60 days unless refreshed.
  if (Date.now() - refreshed_at > WEEK) {
    const fresh = await fetchJson(`${GRAPH}/refresh_access_token?${new URLSearchParams({ grant_type: 'ig_refresh_token', access_token })}`);
    access_token = fresh.access_token;
    writeToken('instagram', { access_token, refreshed_at: Date.now() });
  }
  const get = (path: string, params: Record<string, string>) =>
    fetchJson(`${GRAPH}/${path}?${new URLSearchParams({ ...params, access_token })}`);
  const insights = async (id: string, metrics: string[]): Promise<Metrics> => {
    const reply = await get(`${id}/insights`, { metric: metrics.join(',') });
    return Object.fromEntries(reply.data.map((m: any) => [m.name, m.values?.[0]?.value ?? m.total_value?.value ?? 0]));
  };

  return {
    platform: 'instagram',

    async list(): Promise<Remote[]> {
      const posts: Remote[] = [];
      let page = await get('me/media', { fields: 'id,caption,permalink,timestamp,media_product_type,like_count,comments_count', limit: '50' });
      for (;;) {
        for (const m of page.data) {
          if (m.media_product_type !== 'REELS') continue;
          posts.push({ id: m.id, title: (m.caption ?? '').split('\n')[0], caption: m.caption ?? '', url: m.permalink, publishedAt: m.timestamp, metrics: { likes: m.like_count ?? 0, comments: m.comments_count ?? 0 } });
        }
        if (!page.paging?.next) return posts;
        page = await fetchJson(page.paging.next);
      }
    },

    async analytics(post): Promise<Metrics> {
      // Skip rate is newer and not offered to every app, so ask again without it if refused.
      const raw = await insights(post.id, [...BASE, 'reels_skip_rate']).catch(() => insights(post.id, BASE));
      const { ig_reels_avg_watch_time: avg, ig_reels_video_view_total_time: total, reels_skip_rate: skip, ...metrics } = raw;
      if (avg !== undefined) metrics.averageViewDuration = avg / 1000;
      if (total !== undefined) metrics.estimatedMinutesWatched = total / 60_000;
      if (skip !== undefined) metrics.skipRate = skip;
      return metrics;
    },

    async comments(post): Promise<Comment[]> {
      const reply = await get(`${post.id}/comments`, { fields: 'id,text,like_count' });
      return reply.data.map((c: any) => ({ id: c.id, text: c.text ?? '', likes: c.like_count ?? 0 }));
    },
  };
}
