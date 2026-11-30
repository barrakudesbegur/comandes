// Fit each hand-drawn coin icon into a square, padded icon canvas, recoloured to currentColor.
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
const [srcDir, outDir, inkDir, ...names] = process.argv.slice(2);
for (const file of names) {
  const svg = readFileSync(join(srcDir, file), 'utf8');
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, maxStroke = 0;
  for (const m of svg.matchAll(/<path\b[^>]*>/g)) {
    const tag = m[0];
    const d = (tag.match(/ d="([^"]*)"/) || [])[1] || '';
    const sw = parseFloat((tag.match(/stroke-width="([0-9.]+)"/) || [])[1] || '0');
    maxStroke = Math.max(maxStroke, sw);
    let cx = 0, cy = 0;
    for (const seg of d.matchAll(/([MCLHVZmclhvz])([^MCLHVZmclhvz]*)/g)) {
      const cmd = seg[1];
      const nums = (seg[2].match(/-?\d*\.?\d+(?:e-?\d+)?/g) || []).map(Number);
      const pts = [];
      if (cmd === 'H') nums.forEach((x) => pts.push([x, cy]));
      else if (cmd === 'V') nums.forEach((y) => pts.push([cx, y]));
      else if (cmd === 'C') {
        for (let i = 0; i + 5 < nums.length; i += 6) {
          const p0 = [cx, cy], p1 = [nums[i], nums[i + 1]], p2 = [nums[i + 2], nums[i + 3]], p3 = [nums[i + 4], nums[i + 5]];
          const ts = [0, 1];
          for (const k of [0, 1]) {
            const a = -p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k], b = 2 * (p0[k] - 2 * p1[k] + p2[k]), c = p1[k] - p0[k];
            if (Math.abs(a) < 1e-9) { if (Math.abs(b) > 1e-9) ts.push(-c / b); }
            else { const disc = b * b - 4 * a * c; if (disc >= 0) { const s = Math.sqrt(disc); ts.push((-b + s) / (2 * a), (-b - s) / (2 * a)); } }
          }
          for (const t of ts) if (t >= 0 && t <= 1) {
            const mt = 1 - t;
            pts.push([0, 1].map((k) => mt ** 3 * p0[k] + 3 * mt * mt * t * p1[k] + 3 * mt * t * t * p2[k] + t ** 3 * p3[k]));
          }
          cx = p3[0]; cy = p3[1];
        }
      }
      else for (let i = 0; i + 1 < nums.length; i += 2) pts.push([nums[i], nums[i + 1]]);
      for (const [x, y] of pts) { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
      if (pts.length) [cx, cy] = pts[pts.length - 1];
    }
  }
  const half = maxStroke / 2;
  minX -= half; minY -= half; maxX += half; maxY += half;
  const side = Math.max(maxX - minX, maxY - minY) * 1.12;
  const vx = (minX + maxX) / 2 - side / 2, vy = (minY + maxY) / 2 - side / 2;
  const vb = [vx, vy, side, side].map((n) => +n.toFixed(2)).join(' ');
  // Same visual weight for every icon: the main (thickest) stroke becomes RATIO of the canvas side,
  // about 2 px at 24 px, and every other stroke keeps its proportion to it.
  const RATIO = 2.1 / 24;
  const factor = (side * RATIO) / maxStroke;
  let body = svg.replace(/<svg\b[^>]*>/, `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="${vb}" fill="none">`);
  body = body.replace(/stroke-width="([0-9.]+)"/g, (_, w) => `stroke-width="${+(parseFloat(w) * factor).toFixed(2)}"`);
  body = body.replace(/stroke="white"/g, 'stroke="currentColor"').replace(/fill="white"/g, 'fill="currentColor"');
  const name = basename(file, '.svg').replace(/^coin-/, '').replace(/\s+/g, '-').toLowerCase();
  writeFileSync(join(outDir, `category-${name}.svg`), body);
  writeFileSync(join(inkDir, `category-${name}.svg`), body.replace(/currentColor/g, '#17132b'));
  console.log(name, vb);
}
