/**
 * График VOI от параметра (всплывающее окно): параметр пробегает диапазон
 * своего слайдера, для каждого значения дерево пересчитывается при прочих
 * заданных параметрах. Кроме VOI показаны EMV альтернатив в корне — там, где
 * линии пересекаются, меняется оптимальное решение.
 */

const SWEEP_COLORS = ["#1a73e8", "#e8710a", "#8e24aa", "#00838f", "#c2185b", "#546e7a"];
const SWEEP_GREEN = "#006f00";

/**
 * Пересчёт дерева для каждого x: apply(s, x) правит копию состояния теми же
 * функциями, что и слайдеры. Возвращает [{x, emv, voi, alts:[{name, value}]}].
 */
function sweepValues(live, apply, xs) {
  const out = [];
  for (const x of xs) {
    const s = cloneState(live);
    apply(s, x);
    let res;
    try {
      res = buildTree(s);
    } catch (e) {
      continue;
    }
    const root = res.root;
    if (!Number.isFinite(root.emv)) continue;
    out.push({
      x,
      emv: root.emv,
      voi: root.voi != null && Number.isFinite(root.voi) ? root.voi : null,
      alts: root.childEdges.map((e) => ({
        name: e.name || "(ветвь)",
        value: e.childNode.emv + e.payoff,
      })),
    });
  }
  return out;
}

function mEl(tag, attrs = {}, text) {
  return svgEl(tag, attrs, text);
}

/** Открыть окно с графиком. cfg: {label, unit, range:{min,max,step}, current, apply} */
function openSweepModal(cfg) {
  const overlay = document.getElementById("modalOverlay");
  const body = document.getElementById("modalBody");
  const { min, max, step } = cfg.range;
  const st = Math.max(step, (max - min) / 240);
  const xs = [];
  for (let v = min; v <= max + st * 1e-6; v += st) xs.push(Math.min(v, max));
  const samples = sweepValues(state, cfg.apply, xs);
  const hasVoi = samples.some((s) => s.voi !== null);

  document.getElementById("modalTitle").textContent =
    `${hasVoi ? "VOI" : "EMV"} от «${cfg.label}» — при прочих заданных параметрах`;
  body.innerHTML = "";
  if (samples.length < 2) {
    body.appendChild(document.createTextNode("Не удалось рассчитать график для этого диапазона."));
  } else {
    const unit = state.tpl.payoffUnit || "";
    const cross = findCrossing(samples);
    const chart = drawSweepChart(samples, cfg, unit, cross);
    const readout = document.createElement("div");
    readout.className = "note";
    body.append(chart, readout);
    bindSweepHover(chart, samples, cfg, readout, unit);
    const note = document.createElement("div");
    note.className = "note";
    const cur = samples.reduce((b, s) => (Math.abs(s.x - cfg.current) < Math.abs(b.x - cfg.current) ? s : b));
    note.innerHTML =
      `Текущее значение: <b>${fmtVal(cfg.current)}</b> → EMV = <b>${fmt(cur.emv)}</b>` +
      (cur.voi !== null ? `, VOI = <b>${fmt(cur.voi)}</b>` : "") +
      (unit ? ` ${unit}` : "") +
      ".<br>" +
      (cross
        ? `Решение меняется при <b>${fmtVal(cross.x)}</b>${cfg.unit ? " " + cfg.unit : ""} ` +
          `(там EMV альтернатив равны: ${fmt(cross.y)}${unit ? " " + unit : ""}).<br>`
        : "") +
      (hasVoi
        ? "VOI — прирост EMV от информации до вычета её стоимости; линии EMV показывают каждую альтернативу корневого решения с учётом всех затрат, их пересечения — точки смены решения."
        : "В задаче нет ветви с информацией, поэтому показан EMV альтернатив решения.");
    body.appendChild(note);
  }
  overlay.hidden = false;
  document.getElementById("modalClose").focus();
}

/**
 * Точка смены решения: первое пересечение линий EMV двух альтернатив корня
 * (линейная интерполяция между узлами расчёта). Возвращает {x, y} или null.
 */
function findCrossing(samples) {
  const a = samples.filter((s) => s.alts.length === 2);
  if (a.length < 2) return null;
  for (let i = 1; i < a.length; i++) {
    const d0 = a[i - 1].alts[0].value - a[i - 1].alts[1].value;
    const d1 = a[i].alts[0].value - a[i].alts[1].value;
    if (!Number.isFinite(d0) || !Number.isFinite(d1)) continue;
    if ((d0 === 0 && d1 !== 0) || d0 * d1 < 0) {
      const t = d0 / (d0 - d1);
      return {
        x: a[i - 1].x + t * (a[i].x - a[i - 1].x),
        y: a[i - 1].alts[0].value + t * (a[i].alts[0].value - a[i - 1].alts[0].value),
      };
    }
  }
  return null;
}

/** Диапазон значений серии с запасом 7% (для одинаковых значений — ±1). */
function padRange(lo, hi) {
  if (!(hi > lo)) {
    lo -= 1;
    hi += 1;
  }
  const pad = (hi - lo) * 0.07;
  return [lo - pad, hi + pad];
}

/** Диапазон по всем точкам серий. */
function spanOf(srs) {
  let lo = Infinity, hi = -Infinity;
  for (const sr of srs)
    for (const p of sr.pts)
      if (Number.isFinite(p.y)) {
        lo = Math.min(lo, p.y);
        hi = Math.max(hi, p.y);
      }
  return [lo, hi];
}

/**
 * График: по одной линии на альтернативу корня + линия VOI + отметка текущего
 * значения. Если диапазон VOI намного уже диапазона EMV, VOI откладывается
 * по правой (зелёной) оси — иначе линия VOI сплющивается.
 */
function drawSweepChart(samples, cfg, unit, cross) {
  const W = Math.min(940, Math.max(440, window.innerWidth - 84));
  const H = 480;
  const M = { l: 84, r: 22, t: 66, b: 50 };
  const svg = mEl("svg", { viewBox: `0 0 ${W} ${H}`, height: H });

  // серии: альтернативы корня и VOI
  const series = [];
  const nAlt = samples[0].alts.length;
  for (let i = 0; i < nAlt; i++)
    series.push({
      name: "EMV: " + samples[0].alts[i].name,
      pts: samples.map((s) => ({ x: s.x, y: s.alts[i] && s.alts[i].value })),
      color: SWEEP_COLORS[i % SWEEP_COLORS.length],
      voi: false,
    });
  if (samples.some((s) => s.voi !== null))
    series.push({ name: "VOI", pts: samples.map((s) => ({ x: s.x, y: s.voi })), color: SWEEP_GREEN, voi: true });

  const alts = series.filter((s) => !s.voi);
  const voiSr = series.find((s) => s.voi);
  const [eLo, eHi] = padRange(...spanOf(alts));
  let vLo = 0, vHi = 1;
  let dual = false;
  if (voiSr) {
    [vLo, vHi] = padRange(...spanOf([voiSr]));
    const se = eHi - eLo, sv = vHi - vLo;
    dual = Math.min(se, sv) < 0.35 * Math.max(se, sv);
  }
  if (dual) M.r = 84;
  const iw = W - M.l - M.r;
  const ih = H - M.t - M.b;
  const xmin = samples[0].x, xmax = samples[samples.length - 1].x;
  const X = (x) => M.l + ((x - xmin) / (xmax - xmin || 1)) * iw;
  // каждой серии — своя ось y: EMV по левой, VOI (на двухосном графике) по правой
  const Y = (sr, y) => {
    const lo = sr.voi && dual ? vLo : eLo;
    const hi = sr.voi && dual ? vHi : eHi;
    return M.t + ih - ((y - lo) / (hi - lo)) * ih;
  };
  const yOf = (sr) => (y) => Y(sr, y);

  // сетка и оси
  for (const tv of niceTicks(eLo, eHi, 6)) {
    const y = Y(alts[0], tv);
    svg.appendChild(mEl("line", { x1: M.l, y1: y, x2: M.l + iw, y2: y, stroke: "#eceff1" }));
    svg.appendChild(mEl("text", { x: M.l - 8, y: y + 4, "text-anchor": "end", "font-size": 11, fill: "#555" }, fmt(tv)));
  }
  if (dual) {
    for (const tv of niceTicks(vLo, vHi, 6)) {
      const y = Y(voiSr, tv);
      svg.appendChild(mEl("text", { x: M.l + iw + 8, y: y + 4, "font-size": 11, fill: SWEEP_GREEN }, fmt(tv)));
    }
    svg.appendChild(
      mEl("text", { x: W - M.r + 6, y: 14, "font-size": 11, fill: SWEEP_GREEN, "font-weight": 700 }, `VOI, ${unit || "значение"}`)
    );
  }
  for (const tv of niceTicks(xmin, xmax, 9))
    svg.appendChild(mEl("text", { x: X(tv), y: M.t + ih + 18, "text-anchor": "middle", "font-size": 11, fill: "#555" }, fmtVal(tv)));
  svg.appendChild(mEl("line", { x1: M.l, y1: M.t, x2: M.l, y2: M.t + ih, stroke: "#9aa0a6" }));
  if (dual)
    svg.appendChild(mEl("line", { x1: M.l + iw, y1: M.t, x2: M.l + iw, y2: M.t + ih, stroke: "#9ccc9c" }));
  svg.appendChild(mEl("line", { x1: M.l, y1: M.t + ih, x2: M.l + iw, y2: M.t + ih, stroke: "#9aa0a6" }));
  if (eLo < 0 && eHi > 0) {
    const y0 = Y(alts[0], 0);
    svg.appendChild(mEl("line", { x1: M.l, y1: y0, x2: M.l + iw, y2: y0, stroke: "#bdc1c6", "stroke-dasharray": "4 3" }));
  }
  svg.appendChild(
    mEl("text", { x: M.l + iw, y: M.t + ih + 34, "text-anchor": "end", "font-size": 11, fill: "#777" },
      cfg.label + (cfg.unit ? `, ${cfg.unit}` : ""))
  );
  svg.appendChild(
    mEl("text", { x: M.l, y: 14, "font-size": 11, fill: "#777" }, `EMV, ${unit || "значение"}`)
  );

  // отметка текущего значения
  if (cfg.current >= xmin && cfg.current <= xmax)
    svg.appendChild(
      mEl("line", { x1: X(cfg.current), y1: M.t, x2: X(cfg.current), y2: M.t + ih, stroke: "#222", "stroke-dasharray": "3 3", "stroke-opacity": 0.6 })
    );

  // линии серий
  for (const sr of series) {
    const y = yOf(sr);
    let d = "";
    let pen = false;
    for (const p of sr.pts) {
      if (!Number.isFinite(p.y)) {
        pen = false;
        continue;
      }
      d += (pen ? " L" : " M") + ` ${X(p.x).toFixed(1)} ${y(p.y).toFixed(1)}`;
      pen = true;
    }
    svg.appendChild(
      mEl("path", {
        d,
        fill: "none",
        stroke: sr.color,
        "stroke-width": sr.voi ? 2.8 : 1.6,
        "stroke-linejoin": "round",
        "stroke-opacity": sr.voi ? 1 : 0.9,
      })
    );
  }
  // точки на текущем значении
  for (const sr of series) {
    const p = sr.pts.reduce((b, q) => (Math.abs(q.x - cfg.current) < Math.abs(b.x - cfg.current) ? q : b));
    if (Number.isFinite(p.y))
      svg.appendChild(mEl("circle", { cx: X(p.x), cy: Y(sr, p.y), r: 4, fill: sr.color, stroke: "#fff", "stroke-width": 1.2 }));
  }

  // точка смены решения (пересечение линий EMV альтернатив)
  if (cross) {
    const cx = X(cross.x);
    const cy = Y(alts[0], cross.y);
    svg.appendChild(mEl("circle", { cx, cy, r: 6, fill: "#fff", stroke: "#222", "stroke-width": 1.6 }));
    const above = cy - M.t > 46;
    const end = cx > W - 140 ? "end" : cx < M.l + 140 ? "start" : "middle";
    svg.appendChild(
      mEl(
        "text",
        {
          x: cx,
          y: above ? cy - 20 : cy + 26,
          "text-anchor": end,
          "font-size": 11,
          "font-weight": 700,
          fill: "#222",
        },
        `смена решения: ${fmtVal(cross.x)}${cfg.unit ? " " + cfg.unit : ""}`
      )
    );
  }

  // наведение: вертикаль и точки
  const hover = mEl("g", { style: "display:none" });
  hover.appendChild(mEl("line", { x1: 0, y1: M.t, x2: 0, y2: M.t + ih, stroke: "#444", "stroke-width": 1 }));
  const hoverDots = series.map((sr) => {
    const c = mEl("circle", { r: 4, fill: sr.color, stroke: "#fff", "stroke-width": 1.2, style: "display:none" });
    hover.appendChild(c);
    return c;
  });
  svg.appendChild(hover);
  svg._hover = { hover, hoverDots, series, X, Y };

  // легенда
  let lx = M.l;
  const ly = 38;
  for (const sr of [voiSr, ...alts].filter(Boolean)) {
    svg.appendChild(mEl("line", { x1: lx, y1: ly - 4, x2: lx + 18, y2: ly - 4, stroke: sr.color, "stroke-width": sr.voi ? 3 : 2 }));
    svg.appendChild(mEl("text", { x: lx + 23, y: ly, "font-size": 11, fill: "#333" }, sr.name));
    lx += 23 + sr.name.length * 6.3 + 22;
  }
  return svg;
}

function bindSweepHover(svg, samples, cfg, readout, unit) {
  const { hover, hoverDots, series, X, Y } = svg._hover;
  const names = series.map((s) => s.name);
  svg.addEventListener("mousemove", (ev) => {
    const r = svg.getBoundingClientRect();
    const W = svg.viewBox.baseVal.width;
    const fx = ((ev.clientX - r.left) / r.width) * W;
    let best = samples[0];
    for (const s of samples) if (Math.abs(X(s.x) - fx) < Math.abs(X(best.x) - fx)) best = s;
    const x = X(best.x);
    hover.style.display = "";
    hover.firstChild.setAttribute("x1", x);
    hover.firstChild.setAttribute("x2", x);
    const parts = [];
    series.forEach((sr, i) => {
      const p = sr.pts.find((q) => q.x === best.x);
      const dot = hoverDots[i];
      if (p && Number.isFinite(p.y)) {
        dot.style.display = "";
        dot.setAttribute("cx", x);
        dot.setAttribute("cy", Y(sr, p.y));
        parts.push(`${names[i]} = ${fmt(p.y)}`);
      } else dot.style.display = "none";
    });
    readout.textContent = `${cfg.label} = ${fmtVal(best.x)}${cfg.unit ? " " + cfg.unit : ""}:  ` + parts.join("   ·   ") + (unit ? ` (${unit})` : "");
  });
  svg.addEventListener("mouseleave", () => {
    hover.style.display = "none";
    for (const d of hoverDots) d.style.display = "none";
    readout.textContent = "Наведите курсор на график, чтобы увидеть значения.";
  });
  readout.textContent = "Наведите курсор на график, чтобы увидеть значения.";
}

// закрытие окна: кнопка, клик мимо, Esc
document.getElementById("modalClose").onclick = () => (document.getElementById("modalOverlay").hidden = true);
document.getElementById("modalOverlay").addEventListener("click", (ev) => {
  if (ev.target === ev.currentTarget) ev.currentTarget.hidden = true;
});
document.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape") document.getElementById("modalOverlay").hidden = true;
});
