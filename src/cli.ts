import './env.ts';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { advise } from './advise.ts';
import { collect } from './collect.ts';
import { importPosts, importRetention } from './csv.ts';
import { dataDir, PLATFORMS, Store, type Platform } from './db.ts';
import { ingest } from './ingest.ts';
import { instagram, loginInstagram } from './instagram.ts';
import { report } from './report.ts';
import { hasToken } from './tokens.ts';
import { loginYouTube, youtube } from './youtube.ts';

const USAGE = `Usage: npm run retentive -- <command>
  ingest [video-project-dir]                      read scripts, timings and titles from the video project
  login <youtube|instagram>                       connect an account
  collect                                         fetch posts and take any due snapshots
  import <platform> <file.csv>                    import a dashboard export
  import-retention <platform> <post-id> <file.csv>
  link <platform> <post-id> <video-id>            connect a post to a local video
  report [--advise]                               write the report (--advise adds a brief from Claude)`;

const [command, ...args] = process.argv.slice(2);
const platform = (name: string | undefined): Platform => {
  if (!PLATFORMS.includes(name as Platform)) throw new Error(USAGE);
  return name as Platform;
};

async function main() {
  if (command === 'ingest') {
    const root = resolve(args[0] ?? process.env.VIDEO_PROJECT_DIR ?? '../animated-shorts');
    console.log(`${ingest(new Store(), root)} videos read from ${root}`);
  } else if (command === 'login' && args[0] === 'youtube') {
    await loginYouTube();
  } else if (command === 'login' && args[0] === 'instagram') {
    // Read from a prompt so the token stays out of shell history.
    const input = createInterface({ input: process.stdin, output: process.stdout });
    const token = (await input.question('Paste the long-lived access token: ')).trim();
    input.close();
    await loginInstagram(token);
  } else if (command === 'collect') {
    const store = new Store();
    const sources = [['youtube', youtube], ['instagram', instagram]] as const;
    const connected = sources.filter(([name]) => hasToken(name));
    if (!connected.length) throw new Error('no account connected: run `login` first');
    for (const [name, open] of connected) {
      try {
        const warnings = await collect(store, await open());
        console.log(`${name}: done`);
        for (const warning of warnings) console.warn(`  ${warning}`);
      } catch (error) {
        console.error(`${name}: ${(error as Error).message}`);
        process.exitCode = 1;
      }
    }
  } else if (command === 'import' && args[1]) {
    console.log(`${importPosts(new Store(), platform(args[0]), readFileSync(args[1], 'utf8'))} posts imported`);
  } else if (command === 'import-retention' && args[2]) {
    console.log(`${importRetention(new Store(), platform(args[0]), args[1], readFileSync(args[2], 'utf8'))} points imported`);
  } else if (command === 'link' && args[2]) {
    new Store().link(platform(args[0]), args[1], args[2]);
    console.log('linked');
  } else if (command === 'report') {
    let text = report(new Store());
    if (args.includes('--advise')) text += `\n## Brief for the next batch\n\n${advise(text)}\n`;
    mkdirSync(join(dataDir(), 'reports'), { recursive: true });
    const path = join(dataDir(), 'reports', `${new Date().toISOString().slice(0, 10)}.md`);
    writeFileSync(path, text);
    console.log(path);
  } else {
    throw new Error(USAGE);
  }
}

await main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
