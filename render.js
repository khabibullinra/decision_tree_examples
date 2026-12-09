/**
 * Отрисовка дерева решений в SVG.
 * Геометрия и стили по образцу matplotlib-версии из dtreevoi.py
 * и цветовой схемы SilverDecisions.
 */

const NODE_R = 14; // радиус/полуразмер узла
const COL_W = 220; // расстояние между уровнями
const ROW_H = 70; // расстояние между рядами терминалов
const MARGIN = { left: 110, right: 170, top: 60, bottom: 40 };

function fmt(x, digits = 2) {
  if (x === null || x === undefined || Number.isNaN(x)) return "—";
  return Number(x.toFixed(digits)).toString();
}

/**
 * Рисует дерево в контейнер containerEl.
 * root — решённое дерево (после solveTree и layoutTree).
 */
function renderTree(root, containerEl) {
  const rows = Math.max(1, countTerminals(root));
  const levels = treeDepth(root);
  const width = MARGIN.left + levels * COL_W + MARGIN.right;
  const height = MARGIN.top + (rows - 1) * ROW_H + MARGIN.bottom;

  containerEl.innerHTML = "";
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("width", width);
  svg.setAttribute("height", height);
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  containerEl.appendChild(svg);
  const defs = `
    <style>
      .edge { stroke: #424242; stroke-width: 1.2; fill: none; }
      .edge.optimal { stroke: #006f00; stroke-width: 2.4; }
      .edge-label { font-size: 11px; fill: #333; }
      .payoff { font-size: 11px; fill: #b60000; }
      .prob { font-size: 11px; fill: #0000d7; }
      .node-label { font-size: 12px; fill: #111; font-weight: bold; }
      .emv { font-size: 11px; fill: #006f00; font-weight: bold; }
      .terminal-value { font-size: 11px; fill: #333; }
      .voi-badge { font-size: 11px; fill: #006f00; font-weight: bold; }
    </style>`;
  svg.innerHTML = defs;

  const gEdges = mk("g"), gNodes = mk("g");

  (function drawNode(node) {
    const x = MARGIN.left + node.level * COL_W;
    const y = MARGIN.top + node.row * ROW_H;
    node._x = x;
    node._y = y;

    for (const edge of node.childEdges) {
      const child = edge.childNode;
      const cx = MARGIN.left + child.level * COL_W;
      const cy = MARGIN.top + child.row * ROW_H;
      child._x = cx;
      child._y = cy;

      // точка входа линии в фигуру ребёнка
      const entry = entryPoint(child.type, cx, cy);
      // путь: горизонталь от родителя, наклон, горизонталь к точке входа
      const midX = (x + NODE_R + entry.x) / 2 + 10;
      const d = `M ${x + NODE_R} ${y} L ${midX} ${y} L ${midX} ${entry.y} L ${entry.x} ${entry.y}`;
      const path = mk("path");
      path.setAttribute("d", d);
      path.setAttribute("class", "edge" + (edge.optimal ? " optimal" : ""));
      gEdges.appendChild(path);

      // подписи ветви прилегают к горизонтальному сегменту входа в узел:
      // имя над линией, payoff/вероятность под ней. У каждой ветви свой ряд
      // входа, поэтому подписи соседних ветвей не пересекаются.
      const label = [];
      if (edge.payoff) label.push(`v=${fmt(edge.payoff)}`);
      if (node.type === "chance") label.push(`p=${fmt(edge.probability, 3)}`);
      if (edge.name) {
        const tn = mk("text");
        tn.setAttribute("x", midX + 4);
        tn.setAttribute("y", entry.y - 5);
        tn.setAttribute("class", "edge-label");
        tn.textContent = edge.name;
        gEdges.appendChild(tn);
      }
      if (label.length) {
        const t = mk("text");
        t.setAttribute("x", midX + 4);
        t.setAttribute("y", entry.y + 12);
        t.setAttribute("class", "edge-label");
        t.textContent = label.join("  ");
        gEdges.appendChild(t);
      }
      drawNode(child);
    }

    // узел
    const g = mk("g");
    let shape;
    if (node.type === "decision") {
      shape = mk("rect");
      shape.setAttribute("x", x - NODE_R);
      shape.setAttribute("y", y - NODE_R);
      shape.setAttribute("width", 2 * NODE_R);
      shape.setAttribute("height", 2 * NODE_R);
      shape.setAttribute("fill", "#ff7777");
      shape.setAttribute("stroke", "#660000");
    } else if (node.type === "chance") {
      shape = mk("circle");
      shape.setAttribute("cx", x);
      shape.setAttribute("cy", y);
      shape.setAttribute("r", NODE_R);
      shape.setAttribute("fill", "#ffff44");
      shape.setAttribute("stroke", "#666600");
    } else {
      // терминал: треугольник повёрнут вершиной к родителю (как в SilverDecisions)
      shape = mk("polygon");
      shape.setAttribute(
        "points",
        `${x - NODE_R},${y} ${x + NODE_R},${y - NODE_R} ${x + NODE_R},${y + NODE_R}`
      );
      shape.setAttribute("fill", "#44ff44");
      shape.setAttribute("stroke", "black");
    }
    g.appendChild(shape);

    // имя узла
    if (node.name) {
      const t = mk("text");
      t.setAttribute("x", x);
      t.setAttribute("y", y - NODE_R - 20);
      t.setAttribute("text-anchor", "middle");
      t.setAttribute("class", "node-label");
      t.textContent = node.name;
      g.appendChild(t);
    }
    // EMV (VOI показывается отдельным бейджем справа от узла решения)
    if (node.type !== "terminal") {
      const t = mk("text");
      t.setAttribute("x", x);
      t.setAttribute("y", y + NODE_R + 14);
      t.setAttribute("text-anchor", "middle");
      t.setAttribute("class", "emv");
      t.textContent = `EMV=${fmt(node.emv)}`;
      g.appendChild(t);
    } else {
      const t1 = mk("text");
      t1.setAttribute("x", x + NODE_R + 6);
      t1.setAttribute("y", y - 2);
      t1.setAttribute("class", "terminal-value");
      t1.textContent = `v=${fmt(node.value)}`;
      g.appendChild(t1);
      const t2 = mk("text");
      t2.setAttribute("x", x + NODE_R + 6);
      t2.setAttribute("y", y + 12);
      t2.setAttribute("class", "prob");
      t2.textContent = `p=${fmt(node.probability, 4)}`;
      g.appendChild(t2);
    }
    // VOI-бейдж на узлах решения с рассчитанной ценностью информации
    if (node.type === "decision" && node.voi !== null && node.voi !== undefined) {
      const bw = 84;
      const bh = 18;
      const bx = x + NODE_R + 10;
      const by = y - bh / 2; // по центру фигуры, справа от неё
      const rect = mk("rect");
      rect.setAttribute("x", bx);
      rect.setAttribute("y", by);
      rect.setAttribute("width", bw);
      rect.setAttribute("height", bh);
      rect.setAttribute("rx", 4);
      rect.setAttribute("fill", "#e8f5e9");
      rect.setAttribute("stroke", "#006f00");
      g.appendChild(rect);
      const t = mk("text");
      t.setAttribute("x", bx + bw / 2);
      t.setAttribute("y", by + bh - 5);
      t.setAttribute("text-anchor", "middle");
      t.setAttribute("class", "voi-badge");
      t.textContent = `VOI=${fmt(node.voi)}`;
      g.appendChild(t);
    }
    // тултип
    const tip = mk("title");
    tip.textContent = tooltip(node);
    g.appendChild(tip);

    gNodes.appendChild(g);
  })(root);

  svg.appendChild(gEdges);
  svg.appendChild(gNodes);
}

function mk(tag) {
  return document.createElementNS("http://www.w3.org/2000/svg", tag);
}

/**
 * Точка, в которую линия связи входит в фигуру.
 * У всех фигур — левая точка на уровне центра (у терминала — вершина
 * повёрнутого к родителю треугольника).
 */
function entryPoint(type, x, y) {
  return { x: x - NODE_R, y };
}

function countTerminals(root) {
  let n = 0;
  (function walk(node) {
    if (node.type === "terminal") n++;
    node.childEdges.forEach((e) => walk(e.childNode));
  })(root);
  return n;
}

function tooltip(node) {
  if (node.type === "terminal")
    return `Исход\nВыигрыш: ${fmt(node.value)}\nВероятность: ${fmt(node.probability, 4)}`;
  let s = `${node.type === "decision" ? "Решение" : "Случай"}: ${node.name || "—"}\nEMV = ${fmt(node.emv)}`;
  if (node.voi != null) s += `\nVOI = ${fmt(node.voi)}`;
  return s;
}
