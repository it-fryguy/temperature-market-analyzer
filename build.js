import { readFile, writeFile } from 'node:fs/promises';
import { Script } from 'node:vm';

const modules = await Promise.all(['model', 'market', 'observe', 'bookmarklet']
  .map(name => readFile(new URL(`./src/${name}.js`, import.meta.url), 'utf8')));
const body = modules.map(source => source.replace(/^\uFEFF/, '')
  .replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '')).join('\n');
const script = `void (() => { 'use strict';\n${body}\n})();`;
new Script(script);
const payload = 'javascript:' + encodeURIComponent(script).replaceAll("'", '%27');
const template = await readFile(new URL('./install.html', import.meta.url), 'utf8');
await writeFile(new URL('./docs/index.html', import.meta.url), template.replaceAll('__BOOKMARKLET__', payload));
await writeFile(new URL('./docs/bookmarklet.txt', import.meta.url), payload + '\n');
