/**
 * Панель «Распределения» (правая панель): для каждой неопределённой величины —
 * плотность и функция распределения. На графиках совмещены непрерывная кривая,
 * дискретное представление, перцентили p10/p50/p90 и диапазон μ ± σ.
 */

const SVG_NS = "http://www.w3.org/2000/svg";
const PCTS = [0.1, 0.5, 0.9];
const C_CONT = "#b60000"; // непрерывная кривая
const C_DISC = "#1a3a5c"; // дискретное представление
const C_MEAN = "#006f00"; // среднее и СКО
const C_PCT = "#e65100"; // перцентили
const C_AXIS = "#9aa0a6";

let svgSeq = 0;

function svgEl(tag, attrs = {}, text) {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text !== undefined) e.textContent = text;
  return e;
}

function dEl(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** 3 значащие цифры без хвостовых нулей. */
function s3(x) {
  if (!Number.isFinite(x)) return "—";
  return Number(x.toPrecision(3)).toString();
}

/** «Красивые» деления оси. */
function niceTicks(lo, hi, n = 6) {
  const span = hi - lo;
  if (!(span > 0)) return [lo];
  const raw = span / n;
  const e = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / e;
  const step = (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * e;
  const out = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + 1e-9 * step; v += step)
    out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}

/** Столбики дискретного распределения: ширина = интервал между соседними значениями. */
function barsFor(pts) {
  const s = [...pts].sort((a, b) => a.value - b.value);
  const minW = Math.max(s[s.length - 1].value - s[0].value, 1e-9) * 1e-3;
  return s.map((pt, i) => {
    let x0 = i > 0 ? (s[i - 1].value + pt.value) / 2 : pt.value - (s[1].value - pt.value) / 2;
    let x1 =
      i < s.length - 1 ? (pt.value + s[i + 1].value) / 2 : pt.value + (pt.value - s[i - 1].value) / 2;
    if (x1 - x0 < minW) {
      x0 = pt.value - minW / 2;
      x1 = pt.value + minW / 2;
    }
    return { prob: pt.prob, x0, x1, width: x1 - x0 };
  });
}

/**
 * Рисует панель распределений для состояния задачи
 * (state: {tpl, unc, method, scalars}); при state === null — пустое сообщение.
 */
function renderDistPanel(state, container) {
  container.innerHTML = "";
  if (!state) {
    container.appendChild(dEl("p", "hint", "Выберите задачу слева."));
    return;
  }
  const tpl = state.tpl;
  for (const u of tpl.uncertainties ?? []) {
    const block = dEl("div", "dist-block");
    container.appendChild(block);
    drawDistBlock(u, state.unc[u.key], block);
  }
  // двоичные события — только вероятности
  const events = tpl.params.filter((p) => p.isProb);
  if (events.length) {
    const block = dEl("div", "dist-block");
    container.appendChild(block);
    drawEventBlock(state, events, block);
  }
  if (!container.childElementCount)
    container.appendChild(dEl("p", "hint", "В задаче нет вероятностных узлов."));
}

/** Блок неопределённой величины: сводка чисел, плотность, функция распределения. */
function drawDistBlock(u, un, block) {
  const c = makeCont(un.cont.type, un.cont.params);
  const m = c.moments();
  const discE = un.points.reduce((a, p) => a + p.value * p.prob, 0);
  const discS = Math.sqrt(
    Math.max(0, un.points.reduce((a, p) => a + p.prob * (p.value - discE) * (p.value - discE), 0))
  );
  const typeName = CONT_TYPES.find((t) => t.id === un.cont.type).label.toLowerCase();

  block.appendChild(dEl("h3", "", u.label + (u.unit ? `, ${u.unit}` : "")));
  const stats = dEl("div", "dist-stats");
  stats.innerHTML =
    `<span>Непрерывное (${typeName}): <b>E = ${s3(m.mean)}</b>, <b>σ = ${s3(m.std)}</b></span>` +
    `<span>p10 = ${s3(c.quantile(0.1))}</span><span>p50 = ${s3(c.quantile(0.5))}</span>` +
    `<span>p90 = ${s3(c.quantile(0.9))}</span><br>` +
    `<span>Дискретное (${un.points.length} ступен.): <b>E = ${s3(discE)}</b>, <b>σ = ${s3(discS)}</b></span>`;
  block.appendChild(stats);

  block.appendChild(dEl("div", "chart-title", "Плотность распределения"));
  const unit = u.unit || "";
  block.appendChild(drawDensity(c, un, block.clientWidth - 22, unit));
  block.appendChild(dEl("div", "chart-title", "Функция распределения"));
  block.appendChild(drawCdf(c, un, block.clientWidth - 22, unit));
}

/**
 * Легенда внутри SVG с переносом на следующую строку, если не помещается.
 * Строки укладываются снизу вверх от yBottom. Возвращает число строк.
 */
function drawLegend(svg, items, yBottom, x0, W) {
  const width = (it) => (it.swatch === "line" ? 20 : it.swatch === "rect" ? 16 : 12) + it.label.length * 5.4;
  const lines = [[]];
  let x = x0;
  for (const it of items) {
    if (x > x0 && x + width(it) > W - 8) {
      lines.push([]);
      x = x0;
    }
    lines[lines.length - 1].push(it);
    x += width(it) + 14;
  }
  lines.forEach((line, li) => {
    const y = yBottom - (lines.length - 1 - li) * 14;
    let lx = x0;
    for (const it of line) {
      if (it.swatch === "line") {
        svg.appendChild(
          svgEl("line", { x1: lx, y1: y - 3, x2: lx + 16, y2: y - 3, stroke: it.color, "stroke-width": 2 })
        );
        lx += 20;
      } else if (it.swatch === "rect") {
        svg.appendChild(
          svgEl("rect", {
            x: lx,
            y: y - 8,
            width: 12,
            height: 9,
            fill: it.color,
            "fill-opacity": it.opacity ?? 1,
            stroke: "#555",
            "stroke-width": 0.5,
          })
        );
        lx += 16;
      } else {
        svg.appendChild(svgEl("circle", { cx: lx + 4, cy: y - 3.5, r: 3.2, fill: it.color }));
        lx += 12;
      }
      svg.appendChild(svgEl("text", { x: lx, y, "font-size": 10, fill: "#444" }, it.label));
      lx += it.label.length * 5.4 + 14;
    }
  });
  return lines.length;
}

/** Число строк, которое займёт легенда с такими подписями. */
function legendRows(W, x0, labels) {
  return drawLegend({ appendChild() {} }, labels.map((label) => ({ swatch: "line", label })), 0, x0, W);
}

/** Ось x с делениями (общая для графиков). */
function drawXAxis(svg, X, lo, hi, y, x0, x1, label) {
  svg.appendChild(svgEl("line", { x1: x0, y1: y, x2: x1, y2: y, stroke: C_AXIS }));
  for (const tv of niceTicks(lo, hi, 7)) {
    svg.appendChild(svgEl("line", { x1: X(tv), y1: y, x2: X(tv), y2: y + 4, stroke: C_AXIS }));
    svg.appendChild(
      svgEl("text", { x: X(tv), y: y + 14, "text-anchor": "middle", "font-size": 10, fill: "#555" }, s3(tv))
    );
  }
  if (label)
    svg.appendChild(
      svgEl("text", { x: x1, y: y + 27, "text-anchor": "end", "font-size": 10, fill: "#888" }, label)
    );
}

/**
 * Плотность: непрерывная кривая, столбики дискретного представления
 * (высота = вероятность / ширина, т.е. площадь столбика = вероятность),
 * заливка под кривой в диапазоне μ ± σ, точки перцентилей.
 */
function drawDensity(c, un, W, unit) {
  W = Math.max(260, W);
  const H = 300;
  // снизу оставляем место под ось и легенду (она занимает до двух строк)
  const M = {
    l: 14,
    r: 14,
    t: 44,
    b: legendRows(W, 14, ["непрерывное", "дискретное (площадь = вероятность)", "μ ± σ", "p10 / p50 / p90"]) > 1
      ? 58
      : 44,
  };
  const iw = W - M.l - M.r;
  const ih = H - M.t - M.b;
  const lo = un.range.lo;
  const hi = un.range.hi;
  const X = (x) => M.l + ((x - lo) / (hi - lo)) * iw;

  const N = 240;
  const xs = [];
  const ys = [];
  for (let i = 0; i <= N; i++) {
    const x = lo + ((hi - lo) * i) / N;
    xs.push(x);
    ys.push(c.pdf(x));
  }
  const bars = barsFor(un.points);
  const ymax = Math.max(1e-12, ...ys, ...bars.map((b) => b.prob / b.width)) * 1.12;
  const Y = (y) => M.t + ih - (y / ymax) * ih;

  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, height: H });
  const m = c.moments();
  const a = Math.max(lo, m.mean - m.std);
  const b = Math.min(hi, m.mean + m.std);
  const idBand = "band" + svgSeq++;
  const idPlot = "plot" + svgSeq++;
  const clipBand = svgEl("clipPath", { id: idBand });
  clipBand.appendChild(
    svgEl("rect", { x: X(a), y: 0, width: Math.max(0, X(b) - X(a)), height: H })
  );
  const clipPlot = svgEl("clipPath", { id: idPlot });
  clipPlot.appendChild(svgEl("rect", { x: M.l, y: M.t - 10, width: iw, height: ih + 10 }));
  svg.append(clipBand, clipPlot);

  for (const tv of niceTicks(lo, hi, 7))
    svg.appendChild(
      svgEl("line", { x1: X(tv), y1: M.t, x2: X(tv), y2: M.t + ih, stroke: "#eceff1" })
    );

  // площадь под кривой в диапазоне μ ± σ
  let d = `M ${X(xs[0]).toFixed(1)} ${Y(ys[0]).toFixed(1)}`;
  for (let i = 1; i <= N; i++) d += ` L ${X(xs[i]).toFixed(1)} ${Y(ys[i]).toFixed(1)}`;
  svg.appendChild(
    svgEl("path", {
      d: d + ` L ${X(xs[N]).toFixed(1)} ${M.t + ih} L ${X(xs[0]).toFixed(1)} ${M.t + ih} Z`,
      fill: C_MEAN,
      "fill-opacity": 0.22,
      "clip-path": `url(#${idBand})`,
    })
  );

  // столбики дискретного распределения
  const gBars = svgEl("g", { "clip-path": `url(#${idPlot})` });
  for (const bar of bars) {
    const h = (bar.prob / bar.width / ymax) * ih;
    gBars.appendChild(
      svgEl("rect", {
        x: X(bar.x0),
        y: M.t + ih - h,
        width: Math.max(1, X(bar.x1) - X(bar.x0) - 1),
        height: h,
        fill: C_DISC,
        "fill-opacity": 0.38,
        stroke: C_DISC,
        "stroke-width": 1,
      })
    );
  }
  svg.appendChild(gBars);

  // непрерывная кривая
  svg.appendChild(
    svgEl("path", { d, fill: "none", stroke: C_CONT, "stroke-width": 2, "stroke-linejoin": "round" })
  );

  const base = M.t + ih;
  svg.appendChild(svgEl("text", { x: M.l + 6, y: M.t + 12, "font-size": 10, fill: "#888" }, "f(x)"));

  // среднее и СКО
  const marks = [
    { x: m.mean - m.std, label: `μ−σ = ${s3(m.mean - m.std)}`, row: 2 },
    { x: m.mean, label: `μ = ${s3(m.mean)}`, row: 1 },
    { x: m.mean + m.std, label: `μ+σ = ${s3(m.mean + m.std)}`, row: 2 },
  ];
  for (const mk of marks) {
    if (mk.x < lo || mk.x > hi) continue;
    svg.appendChild(
      svgEl("line", {
        x1: X(mk.x),
        y1: M.t + 10,
        x2: X(mk.x),
        y2: base,
        stroke: C_MEAN,
        "stroke-dasharray": mk.row === 1 ? "none" : "4 3",
        "stroke-width": 1.2,
      })
    );
    svg.appendChild(
      svgEl("circle", { cx: X(mk.x), cy: Y(c.pdf(mk.x)), r: 2.6, fill: C_MEAN })
    );
    const end = X(mk.x) > W - 90 ? "end" : X(mk.x) < 90 ? "start" : "middle";
    svg.appendChild(
      svgEl(
        "text",
        { x: X(mk.x), y: mk.row === 1 ? 11 : 23, "text-anchor": end, "font-size": 10, fill: C_MEAN },
        mk.label
      )
    );
  }

  // перцентили
  for (const p of PCTS) {
    const x = c.quantile(p);
    if (x < lo || x > hi) continue;
    svg.appendChild(svgEl("circle", { cx: X(x), cy: Y(c.pdf(x)), r: 3.6, fill: C_PCT, stroke: "#fff", "stroke-width": 1 }));
    svg.appendChild(
      svgEl(
        "text",
        {
          x: X(x) + (p < 0.5 ? -6 : 6),
          y: Y(c.pdf(x)) + (p === 0.5 ? -9 : 13),
          "text-anchor": p < 0.5 ? "end" : p > 0.5 ? "start" : "middle",
          "font-size": 10,
          "font-weight": 700,
          fill: C_PCT,
        },
        "p" + Math.round(p * 100)
      )
    );
  }

  drawXAxis(svg, X, lo, hi, base, M.l, M.l + iw, unit);
  drawLegend(
    svg,
    [
      { swatch: "line", color: C_CONT, label: "непрерывное" },
      { swatch: "rect", color: C_DISC, opacity: 0.38, label: "дискретное (площадь = вероятность)" },
      { swatch: "rect", color: C_MEAN, opacity: 0.22, label: "μ ± σ" },
      { swatch: "circle", color: C_PCT, label: "p10 / p50 / p90" },
    ],
    H - 10,
    M.l,
    W - M.r
  );
  return svg;
}

/**
 * Функция распределения: непрерывная кривая, ступенчатая CDF дискретного
 * представления, диапазон μ ± σ, точки перцентилей.
 */
function drawCdf(c, un, W, unit) {
  W = Math.max(260, W);
  const H = 260;
  const M = {
    l: 38,
    r: 14,
    t: 16,
    b: legendRows(W, 38, ["непрерывное", "дискретное (ступени)", "μ ± σ", "перцентили"]) > 1 ? 58 : 44,
  };
  const iw = W - M.l - M.r;
  const ih = H - M.t - M.b;
  const lo = un.range.lo;
  const hi = un.range.hi;
  const X = (x) => M.l + ((x - lo) / (hi - lo)) * iw;
  const Y = (p) => M.t + ih * (1 - p);

  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, height: H });
  const m = c.moments();
  const idPlot = "cplot" + svgSeq++;
  const clip = svgEl("clipPath", { id: idPlot });
  clip.appendChild(svgEl("rect", { x: M.l, y: M.t, width: iw, height: ih + 0.5 }));
  svg.appendChild(clip);

  // сетка по вероятности
  for (const p of [0.1, 0.5, 0.9]) {
    svg.appendChild(
      svgEl("line", { x1: M.l, y1: Y(p), x2: M.l + iw, y2: Y(p), stroke: "#e3e6ea", "stroke-dasharray": "3 3" })
    );
    svg.appendChild(
      svgEl("text", { x: M.l - 5, y: Y(p) + 3.5, "text-anchor": "end", "font-size": 10, fill: "#555" }, s3(p))
    );
  }

  // диапазон μ ± σ
  svg.appendChild(
    svgEl("rect", {
      x: X(Math.max(lo, m.mean - m.std)),
      y: M.t,
      width: Math.max(0, X(Math.min(hi, m.mean + m.std)) - X(Math.max(lo, m.mean - m.std))),
      height: ih,
      fill: C_MEAN,
      "fill-opacity": 0.13,
    })
  );
  if (m.mean >= lo && m.mean <= hi)
    svg.appendChild(
      svgEl("line", { x1: X(m.mean), y1: M.t, x2: X(m.mean), y2: M.t + ih, stroke: C_MEAN, "stroke-width": 1.4 })
    );

  const g = svgEl("g", { "clip-path": `url(#${idPlot})` });

  // ступенчатая CDF дискретного
  const s = [...un.points].sort((a, b) => a.value - b.value);
  let cum = 0;
  let step = `M ${X(lo).toFixed(1)} ${Y(0).toFixed(1)}`;
  for (const pt of s) {
    step += ` L ${X(pt.value).toFixed(1)} ${Y(cum).toFixed(1)}`;
    cum += pt.prob;
    step += ` L ${X(pt.value).toFixed(1)} ${Y(cum).toFixed(1)}`;
  }
  step += ` L ${X(hi).toFixed(1)} ${Y(cum).toFixed(1)}`;
  g.appendChild(
    svgEl("path", { d: step, fill: "none", stroke: C_DISC, "stroke-width": 1.6, "stroke-dasharray": "5 3" })
  );

  // непрерывная CDF
  let d = "";
  const N = 200;
  for (let i = 0; i <= N; i++) {
    const x = lo + ((hi - lo) * i) / N;
    d += (i === 0 ? "M" : " L") + ` ${X(x).toFixed(1)} ${Y(c.cdf(x)).toFixed(1)}`;
  }
  g.appendChild(svgEl("path", { d, fill: "none", stroke: C_CONT, "stroke-width": 2 }));
  svg.appendChild(g);

  // перцентили
  for (const p of PCTS) {
    const x = c.quantile(p);
    if (x < lo || x > hi) continue;
    svg.appendChild(
      svgEl("line", { x1: X(x), y1: Y(p), x2: X(x), y2: M.t + ih, stroke: C_PCT, "stroke-dasharray": "3 3" })
    );
    svg.appendChild(
      svgEl("line", { x1: M.l, y1: Y(p), x2: X(x), y2: Y(p), stroke: C_PCT, "stroke-dasharray": "3 3" })
    );
    svg.appendChild(svgEl("circle", { cx: X(x), cy: Y(p), r: 3.8, fill: C_PCT, stroke: "#fff", "stroke-width": 1 }));
    const anchor = p === 0.1 ? "start" : p === 0.9 ? "end" : "middle";
    svg.appendChild(
      svgEl(
        "text",
        {
          x: X(x) + (p === 0.1 ? 6 : p === 0.9 ? -6 : 0),
          y: Y(p) - 7,
          "text-anchor": anchor,
          "font-size": 10,
          "font-weight": 700,
          fill: C_PCT,
        },
        `p${Math.round(p * 100)} = ${s3(x)}`
      )
    );
  }

  drawXAxis(svg, X, lo, hi, M.t + ih, M.l, M.l + iw, unit);
  for (const p of [0, 1])
    svg.appendChild(
      svgEl("text", { x: M.l - 5, y: Y(p) + 3.5, "text-anchor": "end", "font-size": 10, fill: "#555" }, p)
    );
  svg.appendChild(
    svgEl("text", { x: M.l + 6, y: M.t + 12, "font-size": 10, fill: "#888" }, "F(x)")
  );
  drawLegend(
    svg,
    [
      { swatch: "line", color: C_CONT, label: "непрерывное" },
      { swatch: "line", color: C_DISC, label: "дискретное (ступени)" },
      { swatch: "rect", color: C_MEAN, opacity: 0.13, label: "μ ± σ" },
      { swatch: "circle", color: C_PCT, label: "перцентили" },
    ],
    H - 10,
    M.l,
    W - M.r
  );
  return svg;
}

/** Двоичные события: вероятности «да / нет» полосами. */
function drawEventBlock(state, events, block) {
  block.appendChild(dEl("h3", "", "Вероятности событий"));
  const stats = dEl("div", "dist-stats");
  stats.textContent = "Двоичные события задаются только вероятностью — непрерывное распределение к ним не применяется.";
  block.appendChild(stats);
  for (const ev of events) {
    const p = Math.min(1, Math.max(0, state.scalars[ev.key]));
    const row = dEl("div", "event-row");
    row.appendChild(dEl("div", "event-label", ev.label));
    const bar = dEl("div", "event-bar");
    const yes = dEl("div", "event-yes");
    yes.style.width = p * 100 + "%";
    const no = dEl("div", "event-no");
    no.style.width = (1 - p) * 100 + "%";
    bar.append(yes, no);
    row.appendChild(bar);
    row.appendChild(dEl("div", "event-values", `да: ${s3(p)} · нет: ${s3(1 - p)}`));
    block.appendChild(row);
  }
}
