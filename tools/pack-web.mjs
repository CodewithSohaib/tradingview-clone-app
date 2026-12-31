// Copies the page into the Android app: node tools/pack-web.mjs <folder>
// The saved prices stay out (a phone gets live ones), and the fonts come along.
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url)), to = process.argv[2];
if (!to) { console.error('Where to? node tools/pack-web.mjs <folder>'); process.exit(1); }
await rm(to, { recursive: true, force: true }); await mkdir(to, { recursive: true });
for (const d of ['js', 'css']) await cp(join(root, d), join(to, d), { recursive: true });
await cp(join(root, 'android/fonts'), join(to, 'fonts'), { recursive: true });
await cp(join(root, 'android/fonts/fonts.css'), join(to, 'css/fonts.css')); await rm(join(to, 'fonts/fonts.css'));
const page = await readFile(join(root, 'index.html'), 'utf8'), google = /<link rel="preconnect" href="https:\/\/fonts\.googleapis\.com">\n<link rel="preconnect" href="https:\/\/fonts\.gstatic\.com" crossorigin>\n<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com[^"]*">/;
if (!google.test(page)) throw new Error('index.html no longer loads its fonts the way this script expects.');
await writeFile(join(to, 'index.html'), page.replace(google, '<link rel="stylesheet" href="css/fonts.css">').replace('initial-scale=1"', 'initial-scale=1, maximum-scale=1, user-scalable=no"'));
if ((await readFile(join(to, 'index.html'), 'utf8')).includes('googleapis')) throw new Error('The packed page still asks Google for something.');
