import type { Video } from './db.ts';

const flat = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** Finds the local video behind a platform post: by title, else by a caption that starts with the description. */
export function matchVideo(videos: Video[], title: string, caption = ''): string | null {
  const t = flat(title);
  const c = flat(caption);
  const found = videos.filter(
    (v) => (t && flat(v.title) === t) || (c && flat(v.description) && c.startsWith(flat(v.description))),
  );
  return found.length === 1 ? found[0].id : null;
}
