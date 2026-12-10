/**
 * tsc compiles TypeScript; it does not copy .svg files.
 *
 * n8n resolves `icon: 'file:catalogCopilot.svg'` next to the compiled node, so
 * the icon has to land in dist/ too. Twenty lines here are cheaper than adding
 * gulp for one file.
 */

import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

function copyIcons(from, to) {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const source = join(from, entry.name);
    const target = join(to, entry.name);
    if (entry.isDirectory()) copyIcons(source, target);
    else if (entry.name.endsWith('.svg')) copyFileSync(source, target);
  }
}

copyIcons('nodes', join('dist', 'nodes'));
console.log('copied node icons into dist/');
