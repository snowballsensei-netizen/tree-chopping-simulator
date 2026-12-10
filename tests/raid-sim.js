/* Balance check for the Elder Rootwarden raid (js/raidcore.js): win rates by party size and skill. node tests/raid-sim.js */
const RC = require('../js/raidcore.js');
const N = 400, rows = [];
const parties = { 'casual (0.3)': 0.3, 'average (0.5)': 0.5, 'good (0.7)': 0.7, 'great (0.9)': 0.9 };
for (const [label, sk] of Object.entries(parties)) for (const n of [2, 3, 4]){
  let w = 0, tt = 0, left = 0;
  for (let s = 1; s <= N; s++){ const r = RC.simulate(s * 7919 + n, Array.from({ length: n }, (_, i) => Math.max(0, Math.min(1, sk + ((s * 13 + i * 7) % 11 - 5) * 0.02)))); if (r.won){ w++; tt += r.t; } else left += r.left / RC.maxHp(n); }
  rows.push(label.padEnd(15) + ' x' + n + '  win ' + (100 * w / N).toFixed(0).padStart(3) + '%' + (w ? '  avg kill ' + (tt / w).toFixed(0) + ' s' : '') + (N - w ? '  avg HP left on a loss ' + (100 * left / (N - w)).toFixed(0) + '%' : ''));
}
console.log(rows.join('\n'));
