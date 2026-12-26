import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const PLATFORMS = ['youtube', 'instagram', 'tiktok'] as const;
export type Platform = (typeof PLATFORMS)[number];
export type Metrics = Record<string, number>;

export interface Word { w: string; s: number; e: number }
export interface Video {
  id: string;
  title: string;
  description: string;
  duration: number | null;
  features: Record<string, string | number | boolean>;
  words: Word[];
  cuts: number[];
}
export interface Post { id: number; video_id: string | null; platform: Platform; platform_id: string; title: string; url: string | null; published_at: string | null }
export interface Snapshot { post_id: number; taken_at: string; age_hours: number | null; checkpoint: number | null; metrics: Metrics }
export interface Point { position: number; ratio: number; relative: number | null }
export interface Comment { id: string; text: string; likes: number }

export const dataDir = () => resolve(process.env.RETENTIVE_DATA ?? 'data');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS videos (id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL,
  duration REAL, features TEXT NOT NULL, words TEXT NOT NULL, cuts TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS posts (id INTEGER PRIMARY KEY, video_id TEXT REFERENCES videos(id), platform TEXT NOT NULL,
  platform_id TEXT NOT NULL, title TEXT NOT NULL, url TEXT, published_at TEXT, UNIQUE (platform, platform_id));
CREATE TABLE IF NOT EXISTS snapshots (post_id INTEGER NOT NULL REFERENCES posts(id), taken_at TEXT NOT NULL,
  age_hours REAL, checkpoint INTEGER, source TEXT NOT NULL, metrics TEXT NOT NULL, PRIMARY KEY (post_id, taken_at, source));
CREATE TABLE IF NOT EXISTS retention (post_id INTEGER NOT NULL REFERENCES posts(id), position REAL NOT NULL,
  ratio REAL NOT NULL, relative REAL, PRIMARY KEY (post_id, position));
CREATE TABLE IF NOT EXISTS comments (post_id INTEGER NOT NULL REFERENCES posts(id), id TEXT NOT NULL,
  text TEXT NOT NULL, likes INTEGER NOT NULL, PRIMARY KEY (post_id, id));
`;

export class Store {
  db: DatabaseSync;

  constructor(path?: string) {
    if (!path) mkdirSync(dataDir(), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path ?? join(dataDir(), 'retentive.db'));
    this.db.exec(SCHEMA);
  }

  saveVideo(v: Video) {
    this.db
      .prepare(`INSERT INTO videos VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,
        description=excluded.description, duration=excluded.duration, features=excluded.features, words=excluded.words, cuts=excluded.cuts`)
      .run(v.id, v.title, v.description, v.duration, JSON.stringify(v.features), JSON.stringify(v.words), JSON.stringify(v.cuts));
  }

  videos(): Video[] {
    return this.db.prepare('SELECT * FROM videos ORDER BY id').all().map((r: any) => ({
      ...r, features: JSON.parse(r.features), words: JSON.parse(r.words), cuts: JSON.parse(r.cuts),
    }));
  }

  /** Inserts or refreshes a post. An existing link to a video is never overwritten. */
  savePost(p: Omit<Post, 'id'>): Post {
    return this.db
      .prepare(`INSERT INTO posts (video_id, platform, platform_id, title, url, published_at) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(platform, platform_id) DO UPDATE SET video_id=COALESCE(posts.video_id, excluded.video_id),
        title=COALESCE(NULLIF(excluded.title, ''), posts.title), url=COALESCE(excluded.url, posts.url),
        published_at=COALESCE(excluded.published_at, posts.published_at) RETURNING *`)
      .get(p.video_id, p.platform, p.platform_id, p.title, p.url, p.published_at) as unknown as Post;
  }

  posts(): Post[] {
    return this.db.prepare('SELECT * FROM posts ORDER BY published_at').all() as unknown as Post[];
  }

  link(platform: string, platformId: string, videoId: string) {
    if (!this.db.prepare('SELECT 1 FROM videos WHERE id = ?').get(videoId)) throw new Error(`unknown video: ${videoId}`);
    const done = this.db.prepare('UPDATE posts SET video_id = ? WHERE platform = ? AND platform_id = ?').run(videoId, platform, platformId);
    if (!done.changes) throw new Error(`unknown ${platform} post: ${platformId}`);
  }

  addSnapshot(s: Snapshot & { source: string }) {
    this.db.prepare('INSERT OR REPLACE INTO snapshots VALUES (?, ?, ?, ?, ?, ?)')
      .run(s.post_id, s.taken_at, s.age_hours, s.checkpoint, s.source, JSON.stringify(s.metrics));
  }

  snapshots(postId: number): Snapshot[] {
    return this.db.prepare('SELECT * FROM snapshots WHERE post_id = ? ORDER BY taken_at').all(postId)
      .map((r: any) => ({ ...r, metrics: JSON.parse(r.metrics) }));
  }

  setRetention(postId: number, points: Point[]) {
    if (!points.length) return;
    this.db.prepare('DELETE FROM retention WHERE post_id = ?').run(postId);
    const insert = this.db.prepare('INSERT OR REPLACE INTO retention VALUES (?, ?, ?, ?)');
    for (const p of points) insert.run(postId, p.position, p.ratio, p.relative);
  }

  retention(postId: number): Point[] {
    return this.db.prepare('SELECT position, ratio, relative FROM retention WHERE post_id = ? ORDER BY position').all(postId) as unknown as Point[];
  }

  addComments(postId: number, comments: Comment[]) {
    const insert = this.db.prepare('INSERT OR REPLACE INTO comments VALUES (?, ?, ?, ?)');
    for (const c of comments) insert.run(postId, c.id, c.text, c.likes);
  }

  comments(postId: number): Comment[] {
    return this.db.prepare('SELECT id, text, likes FROM comments WHERE post_id = ? ORDER BY likes DESC').all(postId) as unknown as Comment[];
  }
}
