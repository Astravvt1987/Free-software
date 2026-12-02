// Finds installed apps from the Start menu so "open Reel" can launch them. Only real shortcuts are ever launched.
const fs = require('fs');
const path = require('path');
const os = require('os');

function roots() {
  const r = [];
  if (process.env.ProgramData) r.push(path.join(process.env.ProgramData, 'Microsoft', 'Windows', 'Start Menu', 'Programs'));
  if (process.env.APPDATA) r.push(path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs'));
  return r;
}
function walk(dir, depth, out) {
  if (depth > 4) return;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, depth + 1, out);
    else if (/\.lnk$/i.test(e.name) && !/uninstall|readme|help|website|documentation/i.test(e.name)) out.push({ name: e.name.replace(/\.lnk$/i, ''), path: full });
  }
}
let cache = null, cachedAt = 0;
function list(extraRoots = []) {
  if (cache && Date.now() - cachedAt < 120000) return cache;
  const out = [];
  for (const r of roots().concat(extraRoots)) walk(r, 0, out);
  cache = out; cachedAt = Date.now();
  return out;
}
const norm = (s) => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
function find(query, apps) {
  const q = norm(query);
  if (!q) return [];
  const scored = apps.map((a) => {
    const n = norm(a.name);
    let s = 0;
    if (n === q) s = 100;
    else if (n.startsWith(q)) s = 80;
    else if (n.includes(q)) s = 60;
    else if (q.split(' ').every((w) => n.includes(w))) s = 50;
    return { ...a, score: s };
  }).filter((a) => a.score > 0);
  scored.sort((a, b) => b.score - a.score || a.name.length - b.name.length);
  return scored;
}
module.exports = { list, find, norm };
