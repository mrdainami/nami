// Re-read the final combined feed and the exact files going to GitHub.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { verifyMacFeed } from './mac-feed.mjs';

const { version } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url)));
const dir = fileURLToPath(new URL('../release/', import.meta.url));
const doc = verifyMacFeed(dir, version);
for (const entry of doc.files) console.log(entry.url + '  sha512 + size correct');
