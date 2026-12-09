// Проверка числового ядра voi-continuous.html (вне браузера)
const {
  normPdf, makeCont, fitCont, discFromCont,
} = require("/Users/rnt/Projects/Welltest/decision_tree_examples/app/distributions.js");
const normPdf0 = (z) => Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI);

const p = { rate: 40, price: 10, days: 365, bFactor: 7, costStim: 1, costSurvey: 1 };
const v = (S) => (p.rate * p.price * p.days * S) / (1000 * (2 * p.bFactor + S)) - p.costStim;
const A = (p.rate * p.price * p.days) / 1000;
const sStar = (2 * p.bFactor * p.costStim) / (A - p.costStim);
console.log("A =", A, " порог S* =", sStar);

const pts = [[14, 0.5], [7, 0.2], [0, 0.3]].map(([value, prob]) => ({ value, prob }));
const fitted = fitCont("lognormal", pts, "condmean", { shift: -7 });
const cont = makeCont("lognormal", { shift: -7, mu: fitted.mu, sigma: fitted.sigma });
console.log("fitted:", fitted, "moments:", cont.moments());

const Z_LO = -6, Z_HI = 6, N_Z = 1200, N_Y = 481;
function priorGrid(cont) {
  const dz = (Z_HI - Z_LO) / N_Z;
  const out = [];
  for (let i = 0; i <= N_Z; i++) {
    const z = Z_LO + i * dz;
    const w = (i === 0 || i === N_Z ? 0.5 : 1) * normPdf0(z) * dz;
    out.push({ S: cont.qz(z), w });
  }
  return out;
}
function computeVoi(noiseStd) {
  const cont = priorCont0();
  const grid = priorGrid(cont);
  let Ev = 0, eMax = 0;
  for (const { S, w } of grid) { Ev += w * v(S); eMax += w * Math.max(v(S), 0); }
  const blind = Math.max(Ev, 0);
  const evpi = eMax - blind;
  const sigmaE = noiseStd;
  if (sigmaE <= 1e-12) return { Ev, blind, evpi, evi: evpi };
  const r = cont.range();
  // --- грубый проход: найти порог y* (границу области g < 0) ---
  const N_C = 201;
  const cLo = r.lo - 4 * sigmaE, cHi = r.hi + 4 * sigmaE;
  const cdy = (cHi - cLo) / (N_C - 1);
  const gc = [];
  for (let j = 0; j < N_C; j++) {
    const y = cLo + j * cdy;
    let m = 0, hv = 0;
    for (const { S, w } of grid) {
      const k = normPdf0((y - S) / sigmaE) / sigmaE;
      m += w * k; hv += w * k * v(S);
    }
    gc.push(m > 0 ? hv / m : 0);
  }
  let yStar = null;
  if (gc[0] < 0 && gc[N_C - 1] > 0) {
    let lo = 0, hi = N_C - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (gc[mid] < 0) lo = mid; else hi = mid; }
    yStar = cLo + hi * cdy;
  }
  const gAllNeg = yStar === null && gc[N_C - 1] <= 0;
  const gAllPos = yStar === null && !gAllNeg;
  if (gAllPos) return { Ev, blind, evpi, evi: Ev - blind, yStar: null };

  // --- точный проход: только область носителя (g)^- с шагом <= σe/3 ---
  const yLo = r.lo - 6 * sigmaE;
  const yHi = yStar !== null ? yStar + 8 * sigmaE : cHi;
  const span = yHi - yLo;
  const N = Math.min(2500, Math.max(401, Math.ceil(span / (sigmaE / 3)) + 1));
  const dy = span / (N - 1);
  const pOfY = [], gOfY = [];
  for (let j = 0; j < N; j++) {
    const y = yLo + j * dy;
    let m = 0, hv = 0;
    for (const { S, w } of grid) {
      const k = normPdf0((y - S) / sigmaE) / sigmaE;
      m += w * k; hv += w * k * v(S);
    }
    pOfY.push(m); gOfY.push(m > 0 ? hv / m : 0);
  }
  let negE = 0;
  for (let j = 0; j < N; j++) {
    const wt = (j === 0 || j === N - 1 ? 0.5 : 1) * dy;
    negE += wt * Math.max(-gOfY[j], 0) * pOfY[j];
  }
  const pySum = pOfY.reduce((a, m, j) => a + (j === 0 || j === N - 1 ? .5 : 1) * m * dy, 0);
  // EVI = E[max(g,0)] − blind = (Ev + E[(g)^-]) − blind
  return { Ev, blind, evpi, evi: Ev + negE - blind, yStar, pySum };
}
function priorCont0() { return cont; }

// дискретный аналог
function discreteEvpi(n) {
  const pts2 = Array.from({ length: n }, () => ({ value: 0, prob: 1 / n }));
  const vals = discFromCont(cont, pts2, "condmean");
  let Ev = 0, eMax = 0;
  for (const pt of vals) { Ev += pt.prob * v(pt.value); eMax += pt.prob * Math.max(v(pt.value), 0); }
  return { blind: Math.max(Ev, 0), evpi: eMax - Math.max(Ev, 0), vals };
}

const d3 = discreteEvpi(3);
console.log("дискретно (N=3, условные средние): blind =", d3.blind.toFixed(4), " EVPI =", d3.evpi.toFixed(4));
console.log("  ступени:", d3.vals.map((x) => x.value.toFixed(2)).join(", "));
const raw = [[14, .5], [7, .2], [0, .3]];
let EvR = 0, EmR = 0;
for (const [S, pr] of raw) { EvR += pr * v(S); EmR += pr * Math.max(v(S), 0); }
console.log("  исходные точки 14/7/0: blind =", Math.max(EvR, 0).toFixed(4), " EVPI =", (EmR - Math.max(EvR, 0)).toFixed(4));

for (const se of [0, 0.05, 0.2, 0.5, 1, 2, 5, 20]) {
  const r = computeVoi(se);
  console.log(`σe=${se}\t blind=${r.blind.toFixed(3)}\t EVPI=${r.evpi.toFixed(4)}\t EVI=${r.evi.toFixed(4)}${r.pySum ? "\t ∫p(y)dy=" + r.pySum.toFixed(5) : ""}`);
}
console.log("N=2..12 EVPI:", Array.from({length:11},(_,i)=>discreteEvpi(i+2).evpi.toFixed(3)).join(", "));
