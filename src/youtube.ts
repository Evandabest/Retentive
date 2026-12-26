import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { Comment, Metrics, Point } from './db.ts';
import { fetchJson } from './http.ts';
import { readToken, writeToken } from './tokens.ts';
import type { Collector, Remote } from './collect.ts';

const DATA = 'https://www.googleapis.com/youtube/v3';
const ANALYTICS = 'https://youtubeanalytics.googleapis.com/v2/reports';
const SCOPES = ['https://www.googleapis.com/auth/youtube.readonly', 'https://www.googleapis.com/auth/yt-analytics.readonly'];

function client() {
  const id = process.env.YOUTUBE_CLIENT_ID;
  const secret = process.env.YOUTUBE_CLIENT_SECRET;
  if (!id || !secret) throw new Error('set YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET in .env');
  return { client_id: id, client_secret: secret };
}

const tokenRequest = (body: Record<string, string>) =>
  fetchJson('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ ...client(), ...body }) });

/** OAuth for installed apps: a one-off loopback server receives the code. */
export async function loginYouTube(): Promise<void> {
  const verifier = randomBytes(48).toString('base64url');
  const state = randomBytes(16).toString('base64url');
  const { client_id } = client();
  let redirect = '';
  const code = await new Promise<string>((done, fail) => {
    const server = createServer((request, response) => {
      const query = new URL(request.url ?? '/', redirect).searchParams;
      if (query.get('state') !== state) return void response.writeHead(400).end('bad request');
      response.end('Done. You can close this tab.');
      server.close();
      const value = query.get('code');
      value ? done(value) : fail(new Error(`sign-in refused: ${query.get('error')}`));
    });
    server.listen(0, '127.0.0.1', () => {
      redirect = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.search = new URLSearchParams({
        client_id, redirect_uri: redirect, response_type: 'code', scope: SCOPES.join(' '), state,
        access_type: 'offline', prompt: 'consent', code_challenge_method: 'S256',
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      }).toString();
      console.log(`Open this URL and allow access to your channel:\n\n${url}\n`);
    });
  });
  const token = await tokenRequest({ code, code_verifier: verifier, redirect_uri: redirect, grant_type: 'authorization_code' });
  writeToken('youtube', { refresh_token: token.refresh_token });
  console.log('YouTube connected.');
}

export async function youtube(): Promise<Collector> {
  const { refresh_token } = readToken('youtube');
  const { access_token } = await tokenRequest({ refresh_token, grant_type: 'refresh_token' });
  const get = (base: string, params: Record<string, string>) =>
    fetchJson(`${base}?${new URLSearchParams(params)}`, { headers: { authorization: `Bearer ${access_token}` } });

  return {
    platform: 'youtube',

    async list(): Promise<Remote[]> {
      const channel = await get(`${DATA}/channels`, { part: 'contentDetails', mine: 'true' });
      const playlistId = channel.items?.[0]?.contentDetails.relatedPlaylists.uploads;
      if (!playlistId) throw new Error('this Google account has no YouTube channel');
      const ids: string[] = [];
      let pageToken = '';
      do {
        const page = await get(`${DATA}/playlistItems`, { part: 'contentDetails', playlistId, maxResults: '50', pageToken });
        ids.push(...page.items.map((i: any) => i.contentDetails.videoId));
        pageToken = page.nextPageToken ?? '';
      } while (pageToken);

      const posts: Remote[] = [];
      for (let i = 0; i < ids.length; i += 50) {
        const page = await get(`${DATA}/videos`, { part: 'snippet,statistics,status', id: ids.slice(i, i + 50).join(',') });
        for (const v of page.items) {
          if (v.status.privacyStatus !== 'public') continue;
          const s = v.statistics;
          const metrics: Metrics = { views: Number(s.viewCount ?? 0), likes: Number(s.likeCount ?? 0), comments: Number(s.commentCount ?? 0) };
          posts.push({ id: v.id, title: v.snippet.title, caption: v.snippet.description, url: `https://youtu.be/${v.id}`, publishedAt: v.snippet.publishedAt, metrics });
        }
      }
      return posts;
    },

    // Analytics lags by two to three days, so this is empty for new videos.
    async analytics(post): Promise<Metrics> {
      const report = await get(ANALYTICS, {
        ids: 'channel==MINE', filters: `video==${post.id}`,
        startDate: post.publishedAt!.slice(0, 10), endDate: new Date().toISOString().slice(0, 10),
        metrics: 'engagedViews,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,shares,subscribersGained',
      });
      const row = report.rows?.[0];
      return row ? Object.fromEntries(report.columnHeaders.map((h: any, i: number) => [h.name, row[i]])) : {};
    },

    async retention(post): Promise<Point[]> {
      const report = await get(ANALYTICS, {
        ids: 'channel==MINE', filters: `video==${post.id}`, dimensions: 'elapsedVideoTimeRatio',
        startDate: post.publishedAt!.slice(0, 10), endDate: new Date().toISOString().slice(0, 10),
        metrics: 'audienceWatchRatio,relativeRetentionPerformance',
      });
      return (report.rows ?? []).map(([position, ratio, relative]: number[]) => ({ position, ratio, relative: relative ?? null }));
    },

    async comments(post): Promise<Comment[]> {
      const params = { part: 'snippet', videoId: post.id, maxResults: '100', order: 'relevance', textFormat: 'plainText' };
      let page;
      try {
        page = await get(`${DATA}/commentThreads`, params);
      } catch (error) {
        const key = process.env.YOUTUBE_API_KEY;
        if (!key) throw error;
        page = await fetchJson(`${DATA}/commentThreads?${new URLSearchParams({ ...params, key })}`);
      }
      return page.items.map((t: any) => {
        const c = t.snippet.topLevelComment;
        return { id: c.id, text: c.snippet.textDisplay, likes: c.snippet.likeCount };
      });
    },
  };
}
