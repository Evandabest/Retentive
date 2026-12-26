import type { Comment, Metrics, Platform, Point, Store } from './db.ts';
import { matchVideo } from './match.ts';

export const CHECKPOINTS = [1, 6, 24, 48, 168, 720];

export interface Remote { id: string; title: string; caption: string; url: string; publishedAt: string; metrics: Metrics }
export interface Collector {
  platform: Platform;
  list(): Promise<Remote[]>;
  analytics(post: Remote): Promise<Metrics>;
  retention?(post: Remote): Promise<Point[]>;
  comments(post: Remote): Promise<Comment[]>;
}

/**
 * The checkpoint a snapshot taken at this age stands for, if any: the latest one passed, provided
 * the reading is no more than 50% (at least 1 hour) late. A later reading would mislabel growth.
 */
export function checkpointFor(ageHours: number, taken: (number | null)[]): number | null {
  const due = CHECKPOINTS.filter((c) => c <= ageHours).at(-1);
  if (due === undefined || taken.includes(due) || ageHours - due > Math.max(1, due / 2)) return null;
  return due;
}

export async function collect(store: Store, source: Collector, now = new Date()): Promise<string[]> {
  const videos = store.videos();
  const warnings = new Set<string>();
  const soft = async <T>(what: string, run: () => Promise<T>, fallback: T) =>
    run().catch((error: Error) => {
      warnings.add(`${source.platform} ${what}: ${error.message}`);
      return fallback;
    });

  for (const remote of await source.list()) {
    const post = store.savePost({
      video_id: matchVideo(videos, remote.title, remote.caption), platform: source.platform,
      platform_id: remote.id, title: remote.title, url: remote.url, published_at: remote.publishedAt,
    });
    const age = (now.getTime() - Date.parse(remote.publishedAt)) / 3600_000;
    const history = store.snapshots(post.id);
    const checkpoint = checkpointFor(age, history.map((s) => s.checkpoint));
    const last = history.at(-1);
    // Spend API quota only on checkpoints and on a daily refresh.
    if (checkpoint === null && last && now.getTime() - Date.parse(last.taken_at) < 23 * 3600_000) continue;

    const analytics = await soft('analytics', () => source.analytics(remote), {});
    store.addSnapshot({ post_id: post.id, taken_at: now.toISOString(), age_hours: age, checkpoint, source: 'api', metrics: { ...remote.metrics, ...analytics } });
    if (source.retention && age >= 48) store.setRetention(post.id, await soft('retention', () => source.retention!(remote), []));
    if (remote.metrics.comments) store.addComments(post.id, await soft('comments', () => source.comments(remote), []));
  }
  return [...warnings];
}
