/**
 * Приложение: состояние задачи, форма параметров, пересчёт дерева и графиков,
 * панели с изменяемой шириной.
 *
 * Любая правка идёт через функцию set*(state, ...): она применяется и к живому
 * состоянию, и к его копии — поэтому график VOI от параметра считает ровно
 * то же, что увидит пользователь, двигая слайдер.
 */
"use strict";

const $ = (id) => document.getElementById(id);
const N_MIN = 2;
const N_MAX = 12;
const SWEEP_ICON =
  '<svg width="16" height="13" viewBox="0 0 16 13" aria-hidden="true">' +
  '<path d="M1 11.5 C5 11.5 6.5 1.5 10 1.5 L15 1.5" fill="none" stroke="#006f00" stroke-width="1.8"/>' +
  '<circle cx="10" cy="1.5" r="1.7" fill="#006f00"/></svg>';
const METHOD_HINTS = {
  condmean:
    "Условные средние: значение ступени — среднее величины внутри интервала вероятностей; " +
    "мат.ожидание сохраняется при любом числе ступеней (способ Excel-модуля " +
    "«Расчёт дискретного логнормального распределения»).",
  midpoint: "Квантили середин: значение ступени — квантиль в середине интервала вероятностей.",
};
const LINK_HINT =
  "Правка точек подгоняет непрерывную кривую (МНК — лист «Подбор логнормального распределения» " +
  "в Excel-модуле), правка кривой пересчитывает точки и дерево.";

let scale = 1;
let userZoomed = false; // пользователь менял масштаб кнопками — не подгоняем автоматически
let currentRoot = null;
let state = null; // состояние задачи; null — загружен файл JSON
let discMethod = "condmean";
const rows = {}; // id контрола формы → {set(ranges)}
let lastEdit = "scalar"; // источник последней правки: scalar | disc | cont

/** Число для поля ввода и подписей: 4 значащие цифры. */
function fmtVal(v) {
  if (!Number.isFinite(v)) return "";
  return Number(v.toPrecision(4)).toString();
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

// ==================================================================
// Состояние
// ==================================================================

/**
 * Состояние задачи: скалярные параметры, заморозки вероятностей и
 * неопределённые величины {points, frozen, cont, range}.
 */
function makeState(tpl) {
  const s = { tpl, method: discMethod, scalars: {}, frozen: {}, unc: {} };
  for (const par of tpl.params) s.scalars[par.key] = par.def;
  for (const u of tpl.uncertainties ?? []) {
    const points = u.points.map(([value, prob], i) => ({
      value,
      prob,
      label: u.labels ? u.labels[i] : null,
    }));
    const un = { points, frozen: points.map(() => false), cont: null, range: null };
    // contParams шаблона (например сдвиг логнормального) фиксируется поверх подбора
    const fitted = fitCont(u.contType, points, s.method, u.contParams);
    un.cont = { type: u.contType, params: { ...fitted, ...(u.contParams || {}) } };
    updateRange(un, true);
    s.unc[u.key] = un;
  }
  return s;
}

function cloneState(s) {
  const c = { tpl: s.tpl, method: s.method, scalars: { ...s.scalars }, frozen: { ...s.frozen }, unc: {} };
  for (const [k, u] of Object.entries(s.unc)) {
    c.unc[k] = {
      points: u.points.map((p) => ({ ...p })),
      frozen: [...u.frozen],
      cont: { type: u.cont.type, params: { ...u.cont.params } },
      range: u.range ? { ...u.range } : null,
    };
  }
  return c;
}

/**
 * Нормировка вероятностей группы: изменённый элемент k получает val, замороженные
 * сохраняют значения, остаток до 1 делится между остальными пропорционально их
 * текущим значениям. Возвращает новый массив вероятностей.
 */
function normalizeGroup(probs, frozen, k, val) {
  const n = probs.length;
  const out = probs.slice();
  if (n > 1) {
    let frozenSum = 0;
    const free = [];
    for (let j = 0; j < n; j++) {
      if (j === k) continue;
      if (frozen[j]) frozenSum += probs[j];
      else free.push(j);
    }
    let rest = 1 - val - frozenSum;
    if (free.length === 0) {
      val = Math.max(0, 1 - frozenSum);
      rest = 0;
    } else if (rest < -1e-9) {
      // места не хватает — прижимаем значение к допустимому максимуму
      val = Math.max(0, 1 - frozenSum);
      rest = 1 - val - frozenSum;
    }
    let freeSum = 0;
    for (const j of free) freeSum += probs[j];
    for (const j of free) out[j] = freeSum > 0 ? (probs[j] / freeSum) * rest : rest / free.length;
  }
  out[k] = val;
  for (let j = 0; j < n; j++) out[j] = Math.max(0, out[j]);
  return out;
}

// ==================================================================
// Правки состояния (применимы к живому состоянию и к его копии)
// ==================================================================

/** Скалярный параметр; для вероятностей — с нормировкой группы. */
function setScalar(s, key, val) {
  const par = s.tpl.params.find((x) => x.key === key);
  if (!par || !Number.isFinite(val)) return;
  if (par.isProb) {
    const group = par.probGroup
      ? s.tpl.params.filter((x) => x.isProb && x.probGroup === par.probGroup)
      : [par];
    if (group.length > 1) {
      const probs = normalizeGroup(
        group.map((x) => s.scalars[x.key]),
        group.map((x) => !!s.frozen[x.key]),
        group.indexOf(par),
        val
      );
      group.forEach((x, i) => (s.scalars[x.key] = probs[i]));
      return;
    }
  }
  s.scalars[key] = val;
}

/** Дискретное -> непрерывное: подбор параметров к текущим точкам (сдвиг сохраняется). */
function refit(s, u) {
  u.cont = { type: u.cont.type, params: fitCont(u.cont.type, u.points, s.method, u.cont.params) };
}

/**
 * Непрерывное -> дискретное: значения точек пересчитываются из кривой,
 * вероятности и порядок точек сохраняются.
 */
function regen(s, u, keepLabels = true) {
  const vals = discFromCont(makeCont(u.cont.type, u.cont.params), u.points, s.method);
  vals.forEach((pt, i) => {
    u.points[i].value = pt.value;
    if (!keepLabels) u.points[i].label = null;
  });
}

function setPointValue(s, uKey, i, val) {
  const u = s.unc[uKey];
  if (!u || !Number.isFinite(val)) return;
  u.points[i].value = val;
  refit(s, u);
}

function setPointProb(s, uKey, i, val) {
  const u = s.unc[uKey];
  if (!u || !Number.isFinite(val)) return;
  const probs = normalizeGroup(
    u.points.map((p) => p.prob),
    u.frozen,
    i,
    Math.min(1, Math.max(0, val))
  );
  u.points.forEach((pt, j) => (pt.prob = probs[j]));
  refit(s, u);
}

/** Параметр непрерывного распределения; значения за пределами допустимого прижимаются. */
function setContParam(s, uKey, key, val) {
  const u = s.unc[uKey];
  if (!u || !Number.isFinite(val)) return;
  const p = { ...u.cont.params, [key]: val };
  const t = u.cont.type;
  const eps = Math.max(1e-9, Math.abs(val) * 1e-6);
  // сдвиг логнормальных семейств — структурный параметр: держим его строго
  // ниже всех точек и заново подбираем mu/sigma по величинам (x − сдвиг)
  if ((t === "lognormal" || t === "percentiles") && key === "shift") {
    const minPt = Math.min(...u.points.map((q) => q.value));
    p.shift = Math.min(val, minPt - Math.max(1e-9, Math.abs(minPt) * 1e-6));
    u.cont.params = p;
    refit(s, u);
    regen(s, u);
    return;
  }
  if (t === "lognormal") p.sigma = Math.max(1e-4, p.sigma);
  else if (t === "normal") p.std = Math.max(1e-6, p.std);
  else if (t === "triangular") {
    if (key === "min") p.min = Math.min(p.min, p.mode);
    if (key === "mode") p.mode = Math.min(p.max, Math.max(p.min, p.mode));
    if (key === "max") p.max = Math.max(p.max, p.mode);
  } else if (t === "percentiles") {
    if (key === "p10") p.p10 = Math.max(eps, Math.min(p.p10, p.p50 - eps));
    if (key === "p50") p.p50 = Math.max(p.p10 + eps, Math.min(p.p50, p.p90 - eps));
    if (key === "p90") p.p90 = Math.max(p.p50 + eps, p.p90);
  }
  if (!validContParams(t, p)) return;
  u.cont.params = p;
  regen(s, u);
}

/** Смена семейства: новая кривая подгоняется к текущим точкам, точки не меняются.
    Нижняя граница логнормального наследуется от прежнего семейства, если она
    была задана (shift), и остаётся ниже всех точек. */
function setContType(s, uKey, type) {
  const u = s.unc[uKey];
  if (!u || !CONT_PARAMS[type]) return;
  const prevShift = (u.cont && Number(u.cont.params.shift)) || 0;
  const params = fitCont(type, u.points, s.method, { shift: prevShift });
  u.cont = { type, params };
}

/** Число ступеней: равные вероятности, значения из непрерывного распределения. */
function setN(s, uKey, n) {
  const u = s.unc[uKey];
  if (!u) return;
  n = Math.max(N_MIN, Math.min(N_MAX, Math.round(n)));
  const pts = Array.from({ length: n }, () => ({ value: 0, prob: 1 / n }));
  const vals = discFromCont(makeCont(u.cont.type, u.cont.params), pts, s.method);
  u.points = vals.map((p) => ({ value: p.value, prob: p.prob, label: null }));
  u.frozen = Array(n).fill(false);
}

/** Способ дискретизации: значения точек пересчитываются из непрерывных кривых. */
function setMethod(s, method) {
  s.method = method;
  for (const u of Object.values(s.unc)) regen(s, u);
}

// ==================================================================
// Диапазоны слайдеров
// ==================================================================

function niceStep(x) {
  if (!(x > 0) || !Number.isFinite(x)) return 0.01;
  const e = Math.pow(10, Math.floor(Math.log10(x)));
  const m = x / e;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * e;
}

/**
 * Диапазон значений величины (для слайдеров точек и параметров распределения):
 * следует за непрерывной кривой; при follow = false только расширяется,
 * чтобы слайдер не «убегал» при правке самих точек.
 */
function updateRange(u, follow) {
  const r = makeCont(u.cont.type, u.cont.params).range();
  let lo = r.lo;
  let hi = r.hi;
  for (const pt of u.points) {
    lo = Math.min(lo, pt.value);
    hi = Math.max(hi, pt.value);
  }
  if (u.range && !follow) {
    lo = Math.min(lo, u.range.lo);
    hi = Math.max(hi, u.range.hi);
  }
  if (!(Number.isFinite(lo) && Number.isFinite(hi))) {
    lo = 0;
    hi = 1;
  }
  if (hi - lo < 1e-9 * Math.max(1, Math.abs(hi))) {
    const m = Math.max(0.5, Math.abs(hi) * 0.5);
    lo -= m;
    hi += m;
  }
  const pad = (hi - lo) * 0.03;
  lo -= pad;
  hi += pad;
  u.range = { lo, hi, step: niceStep((hi - lo) / 100) };
}

/** Диапазон слайдера параметра непрерывного распределения. */
function paramRange(u, key) {
  const { lo, hi, step } = u.range;
  const t = u.cont.type;
  const P = u.cont.params;
  const meta = CONT_PARAMS[t].find((x) => x.key === key);
  if (key === "shift") {
    // нижняя граница: от размаха ниже кривой до чуть-чуть ниже самой низкой точки
    const minPt = Math.min(...u.points.map((q) => q.value));
    const span = hi - lo;
    return {
      min: lo - span,
      max: minPt - span * 0.005,
      step: niceStep(span / 200),
    };
  }
  const spread = meta.spread;
  if (spread) {
    if (t === "lognormal") return { min: 0.005, max: Math.max(1.5, 2 * P.sigma), step: 0.005 };
    const top = Math.max((hi - lo) / 2, 2 * P.std);
    return { min: 0.005, max: top, step: niceStep(top / 200) };
  }
  if (t === "lognormal") {
    if (lo > 0) {
      const a = Math.log(lo);
      const b = Math.max(Math.log(hi), P.mu + 0.05);
      return { min: a, max: b, step: niceStep((b - a) / 100) };
    }
    return { min: P.mu - 2, max: P.mu + 2, step: 0.01 };
  }
  return { min: lo, max: Math.max(hi, P[key]), step };
}

// ==================================================================
// Вычисление и показ
// ==================================================================

/** Строит и решает дерево по состоянию (чистая функция). */
function buildTree(s) {
  const u = {};
  for (const [k, x] of Object.entries(s.unc)) u[k] = x.points;
  const root = s.tpl.build(s.scalars, u);
  collapseSingleChance(root);
  const warns = checkProbabilities(root);
  solveTree(root);
  const rows = layoutTree(root);
  return { root, warns, rows };
}

function applyScale() {
  const svg = document.querySelector("#canvas svg");
  if (!svg) return;
  const vb = svg.viewBox.baseVal;
  svg.style.width = vb.width * scale + "px";
  svg.style.height = vb.height * scale + "px";
}

/** Масштаб, при котором дерево целиком помещается по ширине панели (не больше 100%). */
function fitZoom() {
  const svg = document.querySelector("#canvas svg");
  if (!svg) return;
  const w = $("canvas").clientWidth - 20;
  if (w > 0) scale = Math.min(1, w / svg.viewBox.baseVal.width);
}

/** Полный пересчёт: дерево, показатели, графики распределений. */
function recompute() {
  if (!state) return;
  const res = buildTree(state);
  currentRoot = res.root;
  renderTree(res.root, $("canvas"));
  if (!userZoomed) fitZoom(); // пока пользователь не менял масштаб — вписываем дерево в панель
  applyScale();
  showStats(res.root, res.warns, state.tpl.payoffUnit);
  renderCharts();
}

function renderCharts() {
  renderDistPanel(state, $("distPanel"));
}

function showStats(root, warns, unit) {
  const u = unit || "";
  let html = `EMV <b>${fmt(root.emv)}</b>`;
  if (root.voi != null) html += ` VOI <b>${fmt(root.voi)}</b>`;
  if (u) html += ` <span style="color:#666;font-size:12px">${u}</span>`;
  $("results").innerHTML = html;

  let s = "";
  if (root.type === "decision") {
    s =
      "EMV альтернатив: " +
      root.childEdges
        .map((e) => `${e.optimal ? "✓ " : ""}${(e.name || "(ветвь)") + " = " + fmt(e.childNode.emv + e.payoff)}`)
        .join(" · ");
    let wi = null, wo = null;
    for (const e of root.childEdges) {
      const v = e.childNode.emv + e.payoff;
      if (e.voiInfo === "with_info") wi = v;
      if (e.voiInfo === "without_info") wo = v;
    }
    if (wi !== null && wo !== null)
      s += ` · информация окупается, пока её стоимость не превышает VOI (с учётом стоимости: ${fmt(wi - wo)})`;
  }
  s += ` · исходов: ${countTerminals(root)}`;
  if (warns && warns.length) s += ` · <span class="warn">${warns.join(" · ")}</span>`;
  $("status").innerHTML = s;
}

// ==================================================================
// Форма
// ==================================================================

function renderForm() {
  const tpl = state.tpl;
  const form = $("templateForm");
  for (const k in rows) delete rows[k];
  form.innerHTML = "";

  const secUnc = el("div", "fsection unc");
  secUnc.appendChild(el("h3", "", "Неопределённость"));
  const secData = el("div", "fsection");
  secData.appendChild(el("h3", "", "Исходные данные"));

  for (const u of tpl.uncertainties ?? []) secUnc.appendChild(uncBlock(u));
  for (const par of tpl.params) (par.section === "unc" ? secUnc : secData).appendChild(scalarRow(par));
  if (!secUnc.querySelector(".prow")) secUnc.appendChild(el("div", "empty", "Нет параметров."));
  if (!secData.querySelector(".prow")) secData.appendChild(el("div", "empty", "Нет параметров."));

  const actions = el("div", "form-actions");
  const reset = el("button", "", "Сбросить к условию задачи");
  reset.type = "button";
  reset.onclick = resetState;
  actions.appendChild(reset);
  form.append(secUnc, secData, actions);
}

function resetState() {
  state = makeState(state.tpl);
  renderForm();
  refresh({ ranges: true, follow: true });
}

/**
 * Строка параметра: подпись + кнопка графика VOI, слайдер + поле (+ галочка
 * заморозки для вероятностей). value() и range() читают состояние.
 * apply(s, v) правит состояние s (живое или копию) — как слайдер, так и график VOI.
 */
function paramRow(o) {
  const row = el("div", "prow");
  const head = el("div", "phead");
  const label = el("span", "plabel");
  if (o.idx) label.appendChild(el("span", "idx", o.idx));
  label.appendChild(document.createTextNode(o.label));
  if (o.unit) label.appendChild(el("span", "unit", ", " + o.unit));
  if (o.note) label.appendChild(el("span", "unit", " · " + o.note));
  head.appendChild(label);
  const btn = el("button", "sweep-btn");
  btn.type = "button";
  btn.title = "График VOI от параметра (при прочих равных)";
  btn.innerHTML = SWEEP_ICON;
  btn.onclick = () =>
    openSweepModal({
      label: o.sweepLabel ?? o.label,
      unit: o.sweepUnit ?? o.unit,
      range: o.range(),
      current: o.value(),
      apply: o.apply,
    });
  head.appendChild(btn);
  row.appendChild(head);

  const ctl = el("div", "pctl");
  const slider = document.createElement("input");
  slider.type = "range";
  const rg = o.range();
  slider.min = rg.min;
  slider.max = rg.max;
  slider.step = rg.step;
  const text = document.createElement("input");
  text.type = "text";
  text.inputMode = "decimal";
  let freeze = null;
  if (o.isProb) {
    freeze = document.createElement("input");
    freeze.type = "checkbox";
    freeze.checked = !!o.frozen();
    freeze.title = "Заморозить значение (не участвует в нормировке суммы = 1)";
    freeze.onchange = () => {
      o.onFreeze(freeze.checked);
    };
  }
  const edit = (v) => {
    lastEdit = o.kind;
    o.apply(state, v);
    refresh({ ranges: false });
  };
  const release = () => refresh({ ranges: true, follow: lastEdit !== "disc" });
  slider.oninput = () => edit(Number(slider.value));
  slider.onchange = release;
  text.oninput = () => {
    if (text.value.trim() === "") return;
    const v = Number(text.value.replace(",", "."));
    if (Number.isFinite(v)) edit(v);
  };
  text.onchange = release;
  ctl.append(slider, text);
  if (freeze) ctl.appendChild(freeze);
  row.appendChild(ctl);

  rows[o.id] = {
    slider,
    text,
    set(ranges) {
      const v = o.value();
      if (document.activeElement !== text) text.value = fmtVal(v);
      if (ranges && o.range) {
        const r = o.range();
        slider.min = r.min;
        slider.max = r.max;
        slider.step = r.step;
      }
      slider.value = v; // за пределами диапазона браузер сам прижмёт ползунок
      if (freeze) freeze.checked = !!o.frozen();
    },
  };
  return row;
}

function scalarRow(par) {
  const fixed = { min: par.min, max: par.max, step: par.step ?? 0.01 };
  return paramRow({
    id: "s:" + par.key,
    label: par.label,
    unit: par.unit,
    range: () => fixed,
    value: () => state.scalars[par.key],
    isProb: !!par.isProb,
    frozen: () => !!state.frozen[par.key],
    onFreeze: (v) => {
      state.frozen[par.key] = v;
      refresh({ ranges: false });
    },
    apply: (s, v) => setScalar(s, par.key, v),
    kind: "scalar",
  });
}

/** Блок неопределённой величины: ступени, дискретные точки, непрерывное распределение. */
function uncBlock(u) {
  const un = state.unc[u.key];
  const box = el("div", "unc-box");

  const head = el("div", "unc-head");
  head.appendChild(el("b", "", u.label + (u.unit ? ", " + u.unit : "")));
  const steps = el("div", "steps");
  const cnt = el("b", "", String(un.points.length));
  const mkStepBtn = (txt, dn) => {
    const b = el("button", "", txt);
    b.type = "button";
    b.title = dn < 0 ? "Меньше ступеней" : "Больше ступеней";
    b.disabled = dn < 0 ? un.points.length <= N_MIN : un.points.length >= N_MAX;
    b.onclick = () => {
      lastEdit = "cont";
      setN(state, u.key, un.points.length + dn);
      renderForm();
      refresh({ ranges: true, follow: true });
    };
    return b;
  };
  steps.append(mkStepBtn("−", -1), cnt, mkStepBtn("+", 1), el("span", "", "ступеней"));
  steps.title = "Число состояний (ступеней) дискретного распределения: от " + N_MIN + " до " + N_MAX;
  head.appendChild(steps);
  box.appendChild(head);

  box.appendChild(el("div", "subhead", "Дискретное распределение"));
  un.points.forEach((pt, i) => {
    box.appendChild(
      paramRow({
        id: `v:${u.key}:${i}`,
        label: "значение",
        idx: i + 1,
        note: pt.label,
        sweepLabel: `${u.label}: значение ступени ${i + 1}${pt.label ? ` («${pt.label}»)` : ""}`,
        sweepUnit: u.unit,
        range: () => {
          const r = state.unc[u.key].range;
          return { min: r.lo, max: r.hi, step: r.step };
        },
        value: () => state.unc[u.key].points[i].value,
        apply: (s, v) => setPointValue(s, u.key, i, v),
        kind: "disc",
      })
    );
    box.appendChild(
      paramRow({
        id: `p:${u.key}:${i}`,
        label: "вероятность",
        idx: i + 1,
        note: pt.label,
        sweepLabel: `${u.label}: вероятность ступени ${i + 1}${pt.label ? ` («${pt.label}»)` : ""}`,
        range: () => ({ min: 0, max: 1, step: 0.01 }),
        value: () => state.unc[u.key].points[i].prob,
        isProb: true,
        frozen: () => !!state.unc[u.key].frozen[i],
        onFreeze: (v) => {
          state.unc[u.key].frozen[i] = v;
          refresh({ ranges: false });
        },
        apply: (s, v) => setPointProb(s, u.key, i, v),
        kind: "disc",
      })
    );
  });

  const sub = el("div", "subhead");
  sub.appendChild(el("span", "", "Непрерывное распределение"));
  const sel = document.createElement("select");
  sel.title = "Семейство, аппроксимирующее дискретное распределение";
  for (const t of CONT_TYPES) {
    const op = document.createElement("option");
    op.value = t.id;
    op.textContent = t.label;
    if (t.id === un.cont.type) op.selected = true;
    sel.appendChild(op);
  }
  sel.onchange = () => {
    lastEdit = "cont";
    setContType(state, u.key, sel.value);
    renderForm();
    refresh({ ranges: true, follow: true });
  };
  sub.appendChild(sel);
  box.appendChild(sub);
  for (const pp of CONT_PARAMS[un.cont.type]) {
    box.appendChild(
      paramRow({
        id: `c:${u.key}:${pp.key}`,
        label: pp.label,
        sweepLabel: `${u.label}: ${pp.label} (${CONT_TYPES.find((t) => t.id === un.cont.type).label.toLowerCase()})`,
        range: () => paramRange(state.unc[u.key], pp.key),
        value: () => state.unc[u.key].cont.params[pp.key],
        apply: (s, v) => setContParam(s, u.key, pp.key, v),
        kind: "cont",
      })
    );
  }
  return box;
}

function syncForm(ranges) {
  for (const r of Object.values(rows)) r.set(ranges);
}

/** После любой правки: обновить диапазоны (если просили), контролы, дерево, графики. */
function refresh(opts = {}) {
  if (!state) return;
  if (opts.ranges) for (const u of Object.values(state.unc)) updateRange(u, opts.follow !== false);
  syncForm(!!opts.ranges);
  recompute();
}

// ==================================================================
// Инициализация
// ==================================================================

// --- шаблоны ---
const tplSel = $("templateSelect");
TEMPLATES.forEach((t, i) => {
  const o = document.createElement("option");
  o.value = i;
  o.textContent = t.title;
  tplSel.appendChild(o);
});
tplSel.onchange = () => {
  const tpl = TEMPLATES[tplSel.value];
  if (!tpl) {
    state = null;
    $("templateForm").innerHTML = "";
    renderDistPanel(null, $("distPanel"));
    return;
  }
  userZoomed = false;
  state = makeState(tpl);
  renderForm();
  refresh({ ranges: true, follow: true });
};

// --- способ дискретизации ---
const methodSel = $("methodSelect");
function showMethodHint() {
  $("methodHint").textContent = METHOD_HINTS[discMethod] + " " + LINK_HINT;
}
methodSel.onchange = () => {
  discMethod = methodSel.value;
  showMethodHint();
  if (!state) return;
  setMethod(state, discMethod);
  refresh({ ranges: true, follow: true });
};
showMethodHint();

// --- зум ---
$("btnZoomIn").onclick = () => {
  userZoomed = true;
  scale = Math.min(3, scale * 1.2);
  applyScale();
};
$("btnZoomOut").onclick = () => {
  userZoomed = true;
  scale = Math.max(0.15, scale / 1.2);
  applyScale();
};
$("btnZoomReset").onclick = () => {
  userZoomed = true;
  scale = 1;
  applyScale();
};
$("btnZoomFit").onclick = () => {
  userZoomed = false;
  fitZoom();
  applyScale();
};

// --- свой файл ---
$("btnOpen").onclick = () => $("fileInput").click();
$("fileInput").onchange = (ev) => {
  const f = ev.target.files[0];
  ev.target.value = "";
  if (!f) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const j = JSON.parse(reader.result);
      // JSON SilverDecisions или собственный формат {type, name, childEdges}
      loadTree(j.data && j.data.trees ? importSilverDecisions(j) : j);
    } catch (e) {
      alert("Ошибка чтения JSON: " + e.message);
    }
  };
  reader.readAsText(f);
};

function loadTree(root) {
  currentRoot = root;
  collapseSingleChance(root);
  const warns = checkProbabilities(root);
  solveTree(root);
  layoutTree(root);
  userZoomed = false;
  renderTree(root, $("canvas"));
  fitZoom();
  applyScale();
  showStats(root, warns, state ? state.tpl.payoffUnit : "");
}

// --- панели с изменяемой шириной ---
function paneLimits(side) {
  const other = side === "left" ? "right" : "left";
  const otherW = $(other).getBoundingClientRect().width;
  return { min: 290, max: Math.max(290, window.innerWidth - otherW - 9 * 2 - 200) };
}

function setPaneWidth(side, w) {
  const { min, max } = paneLimits(side);
  $(side).style.width = Math.max(min, Math.min(max, w)) + "px";
}

function saveLayout() {
  try {
    localStorage.setItem(
      "dt.layout",
      JSON.stringify({
        left: $("left")._w || $("left").offsetWidth,
        right: $("right")._w || $("right").offsetWidth,
        leftHidden: $("left").hidden,
        rightHidden: $("right").hidden,
      })
    );
  } catch (e) {
    /* приватный режим — не важно */
  }
}

function makeSplitter(splitEl, side) {
  let startX = 0;
  let startW = 0;
  splitEl.addEventListener("pointerdown", (ev) => {
    startX = ev.clientX;
    startW = $(side).getBoundingClientRect().width;
    splitEl.setPointerCapture(ev.pointerId);
    splitEl.classList.add("active");
    document.body.classList.add("resizing");
    ev.preventDefault();
  });
  splitEl.addEventListener("pointermove", (ev) => {
    if (!splitEl.classList.contains("active")) return;
    const dx = ev.clientX - startX;
    setPaneWidth(side, side === "left" ? startW + dx : startW - dx);
    scheduleCharts();
  });
  const end = () => {
    if (!splitEl.classList.contains("active")) return;
    splitEl.classList.remove("active");
    document.body.classList.remove("resizing");
    saveLayout();
  };
  splitEl.addEventListener("pointerup", end);
  splitEl.addEventListener("pointercancel", end);
  // двойной щелчок — скрыть панель (освободить место дереву) или вернуть
  splitEl.addEventListener("dblclick", () => {
    const pane = $(side);
    if (pane.hidden) {
      pane.hidden = false;
      setPaneWidth(side, pane._w || 400);
    } else {
      pane._w = pane.offsetWidth;
      pane.hidden = true;
    }
    saveLayout();
    scheduleCharts();
  });
}
makeSplitter($("splitLeft"), "left");
makeSplitter($("splitRight"), "right");

// графики перерисовываются под новую ширину панели (не чаще кадра)
let chartFrame = 0;
function scheduleCharts() {
  if (chartFrame) return;
  chartFrame = requestAnimationFrame(() => {
    chartFrame = 0;
    if (!userZoomed) fitZoom();
    applyScale();
    if (state) renderCharts();
  });
}
window.addEventListener("resize", scheduleCharts);

try {
  const saved = JSON.parse(localStorage.getItem("dt.layout") || "null");
  if (saved && saved.left) setPaneWidth("left", saved.left);
  if (saved && saved.right) setPaneWidth("right", saved.right);
  if (saved && saved.leftHidden) $("left").hidden = true;
  if (saved && saved.rightHidden) $("right").hidden = true;
} catch (e) {
  /* нет сохранённого состояния */
}

// --- старт: первая задача ---
tplSel.value = "0";
tplSel.onchange();
