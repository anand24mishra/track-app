#!/usr/bin/env node
// Reads a uiautomator dump.
//   ui.mjs <dump.xml> labels                 every text and content-description
//   ui.mjs <dump.xml> find <regex> [index]   "x y" centre of the matching node
import { readFileSync } from 'node:fs';

const [file, command, pattern, index = '0'] = process.argv.slice(2);
const decode = (s) =>
  s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
const nodes = [...readFileSync(file, 'utf8').matchAll(/<node\b[^>]*>/g)].map(([tag]) => {
  const attr = (name) => decode(new RegExp(` ${name}="([^"]*)"`).exec(tag)?.[1] ?? '');
  return { text: attr('text'), desc: attr('content-desc'), bounds: attr('bounds') };
});

if (command === 'labels') {
  for (const n of nodes) for (const v of new Set([n.desc, n.text])) if (v) console.log(v);
} else {
  const re = new RegExp(pattern, 'i');
  const hit = nodes.filter((n) => re.test(n.desc) || re.test(n.text))[Number(index)];
  if (!hit) process.exit(1);
  const [x1, y1, x2, y2] = hit.bounds.match(/\d+/g).map(Number);
  console.log(`${Math.round((x1 + x2) / 2)} ${Math.round((y1 + y2) / 2)}`);
}
