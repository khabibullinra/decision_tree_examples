/**
 * Распределения для вероятностных узлов дерева.
 *
 * Неопределённая величина описывается парой равноправных представлений:
 *   дискретное  — точки [{value, prob}] (то, что стоит в дереве решений);
 *   непрерывное — семейство + параметры (аппроксимирующая кривая).
 * Редактируемое представление — источник, второе пересчитывается:
 *   непрерывное -> дискретное  discFromCont(): квантили середин интервалов
 *                               или условные средние по интервалам (способ
 *                               листа «Аппроксимация» Excel-модуля
 *                               «Расчёт дискретного логнормального распределения»);
 *   дискретное -> непрерывное  fitCont(): подбор параметров МНК по представительным
 *                               точкам (способ листа «Подбор логнормального
 *                               распределения» того же модуля).
 */

// ==================================================================
// Базовые функции (нормальное, логнормальное)
// ==================================================================

/** Функция стандартного нормального распределения (CDF). */
function normCdf(x) {
  // approximation (Abramowitz-Stegun 26.2.17), точность ~1.5e-7
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp((-x * x) / 2);
  let p =
    d * t * (0.3193815 + t * (-0.3565638 + t * (1.7814779 + t * (-1.821256 + t * 1.330274))));
  if (x > 0) p = 1 - p;
  return p;
}

/** Обратная функция стандартного нормального распределения (квантиль). */
function normInv(p) {
  // rational approximation (Peter Acklam), точность ~1.15e-9
  const a = [-39.6968302866538, 220.946098424521, -275.928510446969, 138.357751867269, -30.6647980661472, 2.50662827745924];
  const b = [-54.4760987982241, 161.585836858041, -155.698979859887, 66.8013118877197, -13.2806815528857];
  const c = [-0.00778489400243029, -0.322396458041136, -2.40075827716184, -2.54973253934373, 4.37466414146497, 2.93816398269878];
  const d = [0.00778469570904146, 0.32246712907004, 2.445134137143, 3.75440866190742];
  const pl = 0.02425;
  let q, r;
  if (p < pl) {
    q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > 1 - pl) {
    q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  q = p - 0.5;
  r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
    (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

/** Плотность стандартного нормального распределения. */
function normPdf0(z) {
  return Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI);
}

/** Плотность нормального распределения. */
function normPdf(x, mean, std) {
  return normPdf0((x - mean) / std) / std;
}

/** Квантиль нормального распределения. */
function normQuantile(p, mean, std) {
  return mean + std * normInv(p);
}

/**
 * Плотность логнормального распределения со сдвигом (нижней границей):
 * X = shift + LN(mu, sigma). shift по умолчанию 0.
 */
function lognormPdf(x, mu, sigma, shift = 0) {
  x -= shift;
  if (x <= 0) return 0;
  const z = (Math.log(x) - mu) / sigma;
  return normPdf0(z) / (x * sigma);
}

/** Квантиль логнормального распределения со сдвигом. */
function lognormQuantile(p, mu, sigma, shift = 0) {
  return shift + Math.exp(mu + sigma * normInv(p));
}

/** Мат.ожидание и СКО логнормального со сдвигом: mu, sigma — параметры логарифма. */
function lognormMoments(mu, sigma, shift = 0) {
  const mean = Math.exp(mu + (sigma * sigma) / 2);
  const std = mean * Math.sqrt(Math.exp(sigma * sigma) - 1);
  return { mean: shift + mean, std };
}

/** Вероятность прижимается к (0, 1), чтобы квантили не уходили в бесконечность. */
function clampP(p) {
  return Math.min(1 - 1e-12, Math.max(1e-12, p));
}

// ==================================================================
// Треугольное распределение
// ==================================================================

function triQuantile(p, min, mode, max) {
  if (!(max > min)) return min;
  mode = Math.min(max, Math.max(min, mode));
  if (p * (max - min) < mode - min)
    return min + Math.sqrt(Math.max(0, p) * (max - min) * (mode - min));
  return max - Math.sqrt(Math.max(0, 1 - p) * (max - min) * (max - mode));
}

// вырожденные случаи min==mode и mode==max (пик в границе) обрабатываются
// правой/левой ветвью — там формулы остаются корректными при делении на ноль

function triPdf(x, min, mode, max) {
  if (x < min || x > max || !(max > min)) return 0;
  const h = 2 / (max - min);
  if (mode > min && x <= mode) return (h * (x - min)) / (mode - min);
  if (mode < max) return (h * (max - x)) / (max - mode);
  return h;
}

function triCdf(x, min, mode, max) {
  if (x <= min || !(max > min)) return 0;
  if (x >= max) return 1;
  if (mode > min && x <= mode) return ((x - min) * (x - min)) / ((max - min) * (mode - min));
  return 1 - ((max - x) * (max - x)) / ((max - min) * (max - mode));
}

function triMoments(min, mode, max) {
  const mean = (min + mode + max) / 3;
  const variance =
    (min * min + mode * mode + max * max - min * mode - min * max - mode * max) / 18;
  return { mean, std: Math.sqrt(Math.max(0, variance)) };
}

// ==================================================================
// Условные средние: E[X | pa < F(X) < pb]
// ==================================================================

/**
 * Среднее квантильной функции на интервале вероятностей [pa, pb].
 * Интеграл берётся в z-области (p = Φ(z)): подынтегральная функция
 * Q(Φ(z))·φ(z) гладкая и быстро убывает, Симпсон сходится быстро.
 * qz(z) — квантиль в точке p = Φ(z).
 */
function meanOfQuantile(qz, pa, pb) {
  const za = normInv(clampP(pa));
  const zb = normInv(clampP(pb));
  const m = 128;
  const h = (zb - za) / m;
  const f = (z) => qz(z) * normPdf0(z);
  let s = f(za) + f(zb);
  for (let i = 1; i < m; i++) s += f(za + i * h) * (i % 2 ? 4 : 2);
  return ((s * h) / 3) / (pb - pa);
}

function normalCondMean(mean, std, pa, pb) {
  const za = normInv(clampP(pa));
  const zb = normInv(clampP(pb));
  return mean + (std * (normPdf0(za) - normPdf0(zb))) / (pb - pa);
}

/** Условное среднее логнормального со сдвигом: сдвиг не меняет условное среднее прироста. */
function lognormCondMean(mu, sigma, pa, pb, shift = 0) {
  const za = normInv(clampP(pa));
  const zb = normInv(clampP(pb));
  const m = Math.exp(mu + (sigma * sigma) / 2);
  return shift + (m * (normCdf(zb - sigma) - normCdf(za - sigma))) / (pb - pa);
}

function triCondMean(min, mode, max, pa, pb) {
  return meanOfQuantile((z) => triQuantile(normCdf(z), min, mode, max), pa, pb);
}

// ==================================================================
// Непрерывные семейства
// ==================================================================

const CONT_TYPES = [
  { id: "lognormal", label: "Логнормальное (со сдвигом)" },
  { id: "normal", label: "Нормальное" },
  { id: "triangular", label: "Треугольное" },
  { id: "percentiles", label: "Логнормальное по p10/p50/p90 (со сдвигом)" },
];

/** Параметры семейств: ключ, подпись в форме, spread — параметр разброса. */
const CONT_PARAMS = {
  lognormal: [
    { key: "shift", label: "Нижняя граница (сдвиг)", spread: false },
    { key: "mu", label: "μ — среднее ln(x − сдвиг)", spread: false },
    { key: "sigma", label: "σ — СКО ln(x − сдвиг)", spread: true },
  ],
  normal: [
    { key: "mean", label: "Среднее", spread: false },
    { key: "std", label: "СКО", spread: true },
  ],
  triangular: [
    { key: "min", label: "Минимум", spread: false },
    { key: "mode", label: "Мода", spread: false },
    { key: "max", label: "Максимум", spread: false },
  ],
  percentiles: [
    { key: "shift", label: "Нижняя граница (сдвиг)", spread: false },
    { key: "p10", label: "p10", spread: false },
    { key: "p50", label: "p50", spread: false },
    { key: "p90", label: "p90", spread: false },
  ],
};

/**
 * Создать непрерывное распределение. type: 'lognormal' | 'normal' | 'triangular'
 * | 'percentiles'. Методы: quantile(p), pdf(x), cdf(x), moments() -> {mean, std},
 * condMean(pa, pb), range() -> {lo, hi} (диапазон для графиков и слайдеров).
 * Тип 'percentiles' — логнормальное, подобранное МНК по p10/p50/p90.
 */
function makeCont(type, params = {}) {
  const c = { type, params: { ...params } };
  const P = c.params;
  let lo, hi;

  if (type === "lognormal" || type === "percentiles") {
    let shift = Number(P.shift) || 0;
    let mu = Number(P.mu);
    let sigma = Number(P.sigma);
    if (type === "percentiles") {
      const ln = fitLognormal(
        [0.1, 0.5, 0.9].map((p, i) => ({
          p,
          value: Number(P[["p10", "p50", "p90"][i]]) - shift,
          w: 1,
        }))
      );
      mu = ln.mu;
      sigma = ln.sigma;
    }
    if (!Number.isFinite(mu)) mu = 0;
    if (!Number.isFinite(sigma)) sigma = 1;
    if (!Number.isFinite(shift)) shift = 0;
    sigma = Math.max(1e-4, sigma);
    c.qz = (z) => shift + Math.exp(mu + sigma * z);
    c.quantile = (p) => shift + Math.exp(mu + sigma * normInv(clampP(p)));
    c.pdf = (x) => lognormPdf(x, mu, sigma, shift);
    c.cdf = (x) => (x <= shift ? 0 : normCdf((Math.log(x - shift) - mu) / sigma));
    c.moments = () => lognormMoments(mu, sigma, shift);
    c.condMean = (pa, pb) => lognormCondMean(mu, sigma, pa, pb, shift);
    lo = shift;
    hi = shift + Math.exp(mu + sigma * normInv(0.9995));
  } else if (type === "normal") {
    const mean = Number.isFinite(Number(P.mean)) ? Number(P.mean) : 0;
    const std = Math.max(1e-9, Number(P.std) || 1);
    c.qz = (z) => mean + std * z;
    c.quantile = (p) => mean + std * normInv(clampP(p));
    c.pdf = (x) => normPdf(x, mean, std);
    c.cdf = (x) => normCdf((x - mean) / std);
    c.moments = () => ({ mean, std });
    c.condMean = (pa, pb) => normalCondMean(mean, std, pa, pb);
  } else {
    const min = Number(P.min);
    const mode = Number(P.mode);
    const max = Math.max(min + 1e-12, Number(P.max));
    c.qz = (z) => triQuantile(normCdf(z), min, mode, max);
    c.quantile = (p) => triQuantile(clampP(p), min, mode, max);
    c.pdf = (x) => triPdf(x, min, mode, max);
    c.cdf = (x) => triCdf(x, min, mode, max);
    c.moments = () => triMoments(min, mode, max);
    c.condMean = (pa, pb) => triCondMean(min, mode, max, pa, pb);
    lo = min;
    hi = max;
  }

  if (lo === undefined) {
    lo = c.quantile(0.0005);
    hi = c.quantile(0.9995);
  }
  c.range = () => ({ lo, hi });
  return c;
}

/** Проверка параметров семейства (запрещает вырожденные и бессмысленные значения). */
function validContParams(type, params) {
  const v = Object.values(params).map(Number);
  if (v.some((x) => !Number.isFinite(x))) return false;
  switch (type) {
    case "lognormal":
      return params.sigma >= 1e-4;
    case "normal":
      return params.std >= 1e-6;
    case "triangular":
      return params.max > params.min && params.mode >= params.min && params.mode <= params.max;
    case "percentiles":
      return (
        params.p10 > (Number(params.shift) || 0) &&
        params.p10 < params.p50 &&
        params.p50 < params.p90
      );
  }
  return false;
}

// ==================================================================
// Дискретизация: непрерывное -> дискретное
// ==================================================================

/**
 * Дискретное представление непрерывного распределения с заданными вероятностями
 * точек. method: 'condmean' — значение = среднее величины внутри интервала
 * вероятностей (мат.ожидание сохраняется при любом числе ступеней);
 * 'midpoint' — квантиль в середине интервала.
 */
function discFromCont(cont, points, method = "condmean") {
  return intervals(points).map((iv, i) => {
    const value =
      method === "condmean" && iv.pb - iv.pa > 1e-9
        ? cont.condMean(iv.pa, iv.pb)
        : cont.quantile((iv.pa + iv.pb) / 2);
    return { value, prob: points[i].prob };
  });
}

// ==================================================================
// Подбор: дискретное -> непрерывное (МНК по представительным точкам)
// ==================================================================

/**
 * Интервалы вероятностей точек дискретного распределения: точки ранжируются
 * по значению (возможно по убыванию — как скин-факторы 14, 7, 0 в задаче 2),
 * i-я по возрастанию точка получает интервал [pa, pb] накопленной вероятности.
 * Возвращает массив, выровненный с исходным порядком точек:
 * [{pa, pb, pm, value, w}].
 */
function intervals(points) {
  const n = points.length;
  const total = points.reduce((a, p) => a + p.prob, 0);
  const idx = points.map((_, i) => i).sort((a, b) => points[a].value - points[b].value);
  const out = new Array(n);
  let cum = 0;
  for (const i of idx) {
    const w = total > 0 ? points[i].prob / total : 1 / n;
    out[i] = { pa: cum, pb: cum + w, pm: cum + w / 2, value: points[i].value, w };
    cum += w;
  }
  return out;
}

/** Взвешенная МНК-прямая y = a + b·z. */
function wlsLine(zs, ys, ws) {
  let W = 0, mz = 0, my = 0;
  for (let i = 0; i < zs.length; i++) {
    W += ws[i];
    mz += ws[i] * zs[i];
    my += ws[i] * ys[i];
  }
  mz /= W;
  my /= W;
  let Szz = 0, Szy = 0;
  for (let i = 0; i < zs.length; i++) {
    Szz += ws[i] * (zs[i] - mz) * (zs[i] - mz);
    Szy += ws[i] * (zs[i] - mz) * (ys[i] - my);
  }
  const b = Szz > 0 ? Szy / Szz : 0;
  return { a: my - b * mz, b };
}

/** Решение СЛАУ A·x = b (малые плотные матрицы, метод Гаусса с выбором ведущего). */
function solveLin(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let k = 0; k < n; k++) {
    let piv = k;
    for (let i = k + 1; i < n; i++) if (Math.abs(M[i][k]) > Math.abs(M[piv][k])) piv = i;
    [M[k], M[piv]] = [M[piv], M[k]];
    if (Math.abs(M[k][k]) < 1e-300) throw new Error("вырожденная система");
    for (let i = k + 1; i < n; i++) {
      const f = M[i][k] / M[k][k];
      for (let j = k; j <= n; j++) M[i][j] -= f * M[k][j];
    }
  }
  const x = new Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = M[i][n];
    for (let j = i + 1; j < n; j++) s -= M[i][j] * x[j];
    x[i] = s / M[i][i];
  }
  return x;
}

/**
 * Метод Гаусса–Ньютона (численный якобиан, дробление шага) для минимизации
 * суммы квадратов resid(x) внутри коробки [lo, hi].
 */
function gaussNewton(resid, x0, lo, hi, maxIter = 40) {
  let x = x0.map((v, j) => Math.min(hi[j], Math.max(lo[j], v)));
  let r = resid(x);
  let s = r.reduce((a, v) => a + v * v, 0);
  for (let it = 0; it < maxIter; it++) {
    const n = x.length;
    const m = r.length;
    const J = Array.from({ length: m }, () => new Array(n));
    for (let j = 0; j < n; j++) {
      const x2 = x.slice();
      x2[j] = Math.min(hi[j], x[j] + Math.max(1e-7, 1e-7 * Math.abs(x[j])));
      const r2 = resid(x2);
      const dh = x2[j] - x[j];
      if (!(dh > 0)) return x;
      for (let i = 0; i < m; i++) J[i][j] = (r2[i] - r[i]) / dh;
    }
    const A = Array.from({ length: n }, () => new Array(n).fill(0));
    const B = new Array(n).fill(0);
    for (let i = 0; i < m; i++)
      for (let j = 0; j < n; j++) {
        B[j] += J[i][j] * r[i];
        for (let k = 0; k < n; k++) A[j][k] += J[i][j] * J[i][k];
      }
    let d;
    try {
      d = solveLin(A, B.map((v) => -v));
    } catch (e) {
      break;
    }
    if (d.some((v) => !Number.isFinite(v))) break;
    // дробление шага, пока сумма квадратов не уменьшится
    let lam = 1;
    let prev = s;
    let ok = false;
    for (let k = 0; k < 20; k++) {
      const xn = x.map((v, j) => Math.min(hi[j], Math.max(lo[j], v + lam * d[j])));
      const rn = resid(xn);
      const sn = rn.reduce((a, v) => a + v * v, 0);
      if (sn < s) {
        x = xn;
        r = rn;
        prev = s;
        s = sn;
        ok = true;
        break;
      }
      lam *= 0.5;
    }
    if (!ok || prev - s < 1e-14 * Math.max(1, prev)) break;
  }
  return x;
}

/**
 * Логнормальное, подобранное МНК по квантилям: targets [{p, value, w}]
 * (значения value могут быть неположительными — тогда они прижимаются к малому
 * положительному числу только для начального приближения).
 */
function fitLognormal(targets) {
  const zs = targets.map((t) => normInv(clampP(t.p)));
  const ws = targets.map((t) => t.w);
  const vs = targets.map((t) => t.value);
  const vmax = Math.max(1e-300, ...vs.map((v) => Math.abs(v)));
  const g = wlsLine(zs, vs.map((v) => Math.log(Math.max(v, vmax * 1e-9))), ws);
  const x = gaussNewton(
    ([mu, sg]) => targets.map((t, i) => Math.sqrt(t.w) * (Math.exp(mu + sg * zs[i]) - vs[i])),
    [g.a, Math.max(0.02, Math.abs(g.b))],
    [-60, 1e-4],
    [60, 25]
  );
  return { mu: x[0], sigma: x[1] };
}

/**
 * Подбор параметров семейства type к дискретным точкам (метод см. discFromCont).
 * prev — прежние параметры: для логнормальных семейств сохраняется сдвиг
 * (нижняя граница), подбираются только mu и sigma по величинам (x − сдвиг).
 */
function fitCont(type, points, method = "condmean", prev = null) {
  const t = intervals(points);
  const zs = t.map((x) => normInv(clampP(x.pm)));
  const ws = t.map((x) => x.w);
  const vs = t.map((x) => x.value);
  const scale = Math.max(1e-12, ...vs.map((v) => Math.abs(v)));
  const g = wlsLine(zs, vs, ws);

  // сдвиг логнормальных семейств: держим его строго ниже всех точек
  let shift = Number(prev && prev.shift) || 0;
  if (shift >= Math.min(...vs))
    shift = Math.min(...vs) - Math.max(scale * 1e-3, Math.abs(scale) * 1e-6) - scale * 1e-6;

  switch (type) {
    case "normal": {
      // при квантильном способе МНК-решение — та же прямая регрессии
      if (method !== "condmean") return { mean: g.a, std: Math.max(scale * 1e-9, g.b) };
      const x = gaussNewton(
        (p) => t.map((x2, i) => Math.sqrt(ws[i]) * (normalCondMean(p[0], p[1], x2.pa, x2.pb) - vs[i])),
        [g.a, Math.max(scale * 1e-6, g.b)],
        [-1e12, scale * 1e-9],
        [1e12, 1e12]
      );
      return { mean: x[0], std: x[1] };
    }
    case "lognormal": {
      const vsS = vs.map((v) => v - shift);
      const ln = fitLognormalCond(t, method, zs, ws, vsS);
      return { shift, ...ln };
    }
    case "triangular":
      return fitTriangular(t, method, ws, vs, scale);
    case "percentiles": {
      const vsS = vs.map((v) => v - shift);
      const ln = fitLognormalCond(t, method, zs, ws, vsS);
      return {
        shift,
        p10: shift + Math.exp(ln.mu + ln.sigma * normInv(0.1)),
        p50: shift + Math.exp(ln.mu),
        p90: shift + Math.exp(ln.mu + ln.sigma * normInv(0.9)),
      };
    }
  }
  return {};
}

/** Логнормальное к точкам: по квантилям середин или по условным средним. */
function fitLognormalCond(t, method, zs, ws, vs) {
  if (method !== "condmean") {
    return fitLognormal(t.map((x) => ({ p: x.pm, value: x.value, w: x.w })));
  }
  // старт — решение по квантилям середин
  const q = fitLognormal(t.map((x) => ({ p: x.pm, value: x.value, w: x.w })));
  const x = gaussNewton(
    ([mu, sg]) =>
      t.map((x2, i) => Math.sqrt(ws[i]) * (lognormCondMean(mu, sg, x2.pa, x2.pb) - vs[i])),
    [q.mu, q.sigma],
    [-60, 1e-4],
    [60, 25]
  );
  return { mu: x[0], sigma: x[1] };
}

/**
 * Треугольное к точкам: параметр f = F(мода) — доля вероятности ниже моды;
 * при фиксированном f квантиль линеен по (min, размах), поэтому внутренняя
 * МНК-задача имеет замкнутое решение, а f ищется перебором + золотое сечение.
 */
function fitTriangular(t, method, ws, vs, scale) {
  // Q(p) = min + A·g(p, f)
  const shape = (p, f) => (p < f ? Math.sqrt(p * f) : 1 - Math.sqrt((1 - p) * (1 - f)));
  // при недостатке точек (n = 2) решение неоднозначно: из точных решений
  // берём то, у которого мода попадает в самую вероятную точку
  let iMax = 0;
  for (let i = 1; i < t.length; i++) if (t[i].w > t[iMax].w) iMax = i;
  const fT = Math.min(0.98, Math.max(0.02, t[iMax].pm));
  const lsq = (f) => {
    const gs = t.map((x) => shape(x.pm, f));
    const { a, b } = wlsLine(gs, vs, ws);
    let R = Infinity;
    if (b > 0) {
      R = 1e-6 * scale * scale * (f - fT) * (f - fT);
      for (let i = 0; i < t.length; i++)
        R += ws[i] * (a + b * gs[i] - vs[i]) * (a + b * gs[i] - vs[i]);
    }
    return { R, min: a, A: b };
  };
  let best = { f: 0.5, R: Infinity };
  // f = 0 и f = 1 допустимы: пик в границе (min==mode или mode==max)
  for (let f = 0; f <= 1.0001; f += 0.02) {
    const r = lsq(f);
    if (r.R < best.R) best = { f, R: r.R };
  }
  // уточнение минимума золотым сечением вокруг лучшей точки сетки
  let fl = Math.max(0, best.f - 0.02);
  let fr = Math.min(1, best.f + 0.02);
  const gr = (Math.sqrt(5) - 1) / 2;
  let x1 = fr - gr * (fr - fl);
  let x2 = fl + gr * (fr - fl);
  let f1 = lsq(x1).R;
  let f2 = lsq(x2).R;
  for (let it = 0; it < 40; it++) {
    if (f1 < f2) {
      fr = x2;
      x2 = x1;
      f2 = f1;
      x1 = fr - gr * (fr - fl);
      f1 = lsq(x1).R;
    } else {
      fl = x1;
      x1 = x2;
      f1 = f2;
      x2 = fl + gr * (fr - fl);
      f2 = lsq(x2).R;
    }
  }
  const r = lsq((fl + fr) / 2);
  const min0 = r.min;
  const A0 = Math.max(scale * 1e-6, r.A);
  const f0 = Math.min(1, Math.max(0, (fl + fr) / 2));
  if (method !== "condmean" || t.length < 3) {
    return { min: min0, mode: min0 + f0 * A0, max: min0 + A0 };
  }

  // по условным средним: Гаусс–Ньютон от квантильного решения
  const x = gaussNewton(
    ([mn, A, f]) =>
      t.map((tp, i) =>
        Math.sqrt(ws[i]) * (triCondMean(mn, mn + f * A, mn + A, tp.pa, tp.pb) - vs[i])
      ),
    [min0, A0, f0],
    [-1e12, scale * 1e-6, 0],
    [1e12, 1e12, 1]
  );
  return { min: x[0], mode: x[0] + x[2] * x[1], max: x[0] + x[1] };
}

// export для node-тестов
if (typeof module !== "undefined") {
  module.exports = {
    normCdf,
    normInv,
    normPdf,
    normQuantile,
    lognormPdf,
    lognormQuantile,
    lognormMoments,
    triQuantile,
    triPdf,
    triCdf,
    triMoments,
    normalCondMean,
    lognormCondMean,
    triCondMean,
    CONT_TYPES,
    CONT_PARAMS,
    makeCont,
    validContParams,
    discFromCont,
    intervals,
    fitCont,
    fitLognormal,
    gaussNewton,
    wlsLine,
  };
}
