/** Public-page load test against a LOCAL `next start` (never a hosted site): node scripts/http-load.mjs http://localhost:3100 */
const base = process.argv[2] ?? "http://localhost:3100";
if (!/^http:\/\/(localhost|127\.0\.0\.1)/.test(base)) { console.error("Local servers only."); process.exit(1); }
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]; };
for (const path of ["/", "/pricing", "/login", "/for-managers"]) {
  for (const n of [10, 50, 100, 500]) {
    const lat = []; let bad = 0; const t0 = performance.now();
    await Promise.all(Array.from({ length: n }, async () => { for (let i = 0; i < 3; i++) { const t = performance.now(); try { const r = await fetch(base + path); await r.arrayBuffer(); if (!r.ok) bad++; } catch { bad++; } lat.push(performance.now() - t); } }));
    console.log(`${path.padEnd(14)} ${String(n).padStart(4)} users x3: ${lat.length} requests, ${(lat.length / ((performance.now() - t0) / 1000)).toFixed(0)}/s, p50 ${pct(lat, 50).toFixed(0)} ms, p95 ${pct(lat, 95).toFixed(0)} ms, failed ${(bad / lat.length * 100).toFixed(2)}%`);
  }
}
