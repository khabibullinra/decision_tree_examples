/**
 * Ядро дерева решений: модель, solver (roll-back EMV + VOI), импорт JSON SilverDecisions.
 * Порт notebooks/dtreevoi.py на JavaScript.
 * 2025
 */

// ==================================================================
// Модель дерева
// ==================================================================

/**
 * Создать узел. type: 'decision' | 'chance' | 'terminal'
 */
function makeNode(type, name = "") {
  return {
    type,
    name,
    childEdges: [], // для decision/chance
  };
}

function makeEdge(childNode, { name = "", payoff = 0, probability = null, voiInfo = null } = {}) {
  return {
    name,
    payoff,
    probability, // число для chance; для decision задается solver'ом (1/0)
    voiInfo, // 'with_info' | 'without_info' для расчёта VOI
    childNode,
  };
}

// ==================================================================
// Solver — порт solve_tree из dtreevoi.py
// ==================================================================

/**
 * Решение дерева: EMV roll-back, оптимальные ветви, VOI.
 * Запускается дважды (как в dtreevoi.py), чтобы после фиксации оптимальных
 * ветвей пересчитать финальные вероятности терминалов.
 */
function solveTree(root) {
  solveSubtree(root, 0, 1);
  solveSubtree(root, 0, 1);
}

function solveSubtree(node, valueSoFar, probSoFar) {
  if (node.type === "terminal") {
    node.emv = 0;
    node.value = valueSoFar;
    node.probability = probSoFar;
    return;
  }

  node.emv = 0;
  if (node.type === "decision") node.emvChildNodes = {};
  let num = 0;

  for (const edge of node.childEdges) {
    if (node.type === "decision") edge.id = num++;

    const childValue = valueSoFar + edge.payoff;
    const childProb =
      node.type === "chance" ? probSoFar * (edge.probability ?? 0) : probSoFar;
    solveSubtree(edge.childNode, childValue, childProb);

    if (node.type === "decision") {
      node.emvChildNodes[edge.id] = edge.childNode.emv + edge.payoff;
    } else {
      node.emv += (edge.childNode.emv + edge.payoff) * (edge.probability ?? 0);
    }
  }

  if (node.type === "decision") {
    node.emv = Math.max(...Object.values(node.emvChildNodes));
    for (const edge of node.childEdges) {
      edge.optimal = node.emvChildNodes[edge.id] === node.emv;
      edge.probability = edge.optimal ? 1 : 0;
    }

    // VOI по меткам voiInfo на ветвях ('with_info' | 'without_info')
    let emvWI = null;
    let emvWOI = null;
    for (const edge of node.childEdges) {
      if (edge.voiInfo === "with_info")
        emvWI = node.emvChildNodes[edge.id] - edge.payoff;
      if (edge.voiInfo === "without_info")
        emvWOI = node.emvChildNodes[edge.id] - edge.payoff;
    }
    node.voi = emvWI !== null && emvWOI !== null ? emvWI - emvWOI : null;
  }
}

// ==================================================================
// Layout — порт _num_terminal_nodes / _num_other_nodes из dtreevoi.py
// ==================================================================

/**
 * Раскладка дерева: терминальные узлы получают последовательные ряды,
 * остальные — среднее рядов детей. Заполняет node.row (ряд) и node.level (глубина).
 * Возвращает количество терминальных узлов (всего рядов).
 */
function layoutTree(root) {
  let rowCount = 0;
  (function assignTerminalRows(node) {
    for (const edge of node.childEdges) {
      const child = edge.childNode;
      if (child.type === "terminal") child.row = rowCount++;
      else assignTerminalRows(child);
    }
  })(root);

  (function assignOtherRows(node, level = 0) {
    node.level = level;
    if (node.childEdges.length === 0) {
      if (node.type === "terminal") return node.row;
      return null;
    }
    const childRows = node.childEdges.map((e) =>
      assignOtherRows(e.childNode, level + 1)
    );
    node.row = childRows.reduce((a, b) => a + b, 0) / childRows.length;
    return node.row;
  })(root);

  return rowCount;
}

function treeDepth(root) {
  let max = 0;
  (function walk(node, level) {
    max = Math.max(max, level);
    node.childEdges.forEach((e) => walk(e.childNode, level + 1));
  })(root, 0);
  return max;
}

// ==================================================================
// Импорт JSON SilverDecisions (подмножество формата 1.2.x)
// ==================================================================

/**
 * Преобразует дерево из файла SilverDecisions в нашу модель.
 * Пропускает блок 'computed'. probability задана строкой ("0.7", "7/10", "#").
 * payoff может быть массивом [основной, доп.] — берем первый компонент.
 */
function importSilverDecisions(sdJson) {
  const scope = sdJson.data.expressionScope || {};

  function convertPayoff(p) {
    if (p === null || p === undefined) return 0;
    if (Array.isArray(p)) return convertPayoff(p[0]);
    if (typeof p === "number") return p;
    const s = String(p).trim();
    if (s === "#" || s === "") return 0;
    if (s.includes("/")) {
      const [a, b] = s.split("/").map(Number);
      return a / b;
    }
    const n = Number(s);
    if (!Number.isNaN(n)) return n;
    // символьное выражение — переменная из expressionScope
    if (s in scope) return scope[s];
    console.warn(`Не удалось вычислить payoff "${s}"`);
    return 0;
  }

  function convertProbability(p) {
    if (p === null || p === undefined) return null;
    if (typeof p === "number") return p;
    const s = String(p).trim();
    if (s === "#" || s === "") return null;
    if (s.includes("/")) {
      const [a, b] = s.split("/").map(Number);
      return a / b;
    }
    const n = Number(s);
    return Number.isNaN(n) ? null : n;
  }

  function convertNode(sdNode) {
    const node = makeNode(sdNode.type, sdNode.name || "");
    if (sdNode.childEdges) {
      for (const sdEdge of sdNode.childEdges) {
        node.childEdges.push(
          makeEdge(convertNode(sdEdge.childNode), {
            name: sdEdge.name || "",
            payoff: convertPayoff(sdEdge.payoff),
            probability: convertProbability(sdEdge.probability),
          })
        );
      }
      // "#" (null) в chance-узле — остаток до 1
      if (node.type === "chance") {
        const known = node.childEdges.reduce(
          (a, e) => a + (e.probability ?? 0),
          0
        );
        for (const e of node.childEdges) {
          if (e.probability === null) e.probability = 1 - known;
        }
      }
    }
    return node;
  }

  const sdTree = sdJson.data.trees[0];
  return convertNode(sdTree);
}

// ==================================================================
// Нормализация вероятностей chance-узлов
// ==================================================================

/**
 * Схлопывание вырожденных chance-узлов с единственным выходом:
 * ветвь родителя соединяется сразу с потомком, payoff и вероятность суммируются.
 * Мутирует дерево. Возвращает корень.
 */
function collapseSingleChance(node) {
  for (const edge of node.childEdges) {
    let child = edge.childNode;
    while (
      child.type === "chance" &&
      child.childEdges.length === 1
    ) {
      const only = child.childEdges[0];
      edge.payoff += only.payoff;
      if (edge.probability != null && only.probability != null)
        edge.probability *= only.probability;
      else edge.probability = edge.probability ?? only.probability;
      if (!edge.name) edge.name = only.name;
      edge.childNode = only.childNode;
      child = edge.childNode;
    }
    collapseSingleChance(child);
  }
  return node;
}

/**
 * Проверка и опциональная нормализация: сумма вероятностей детей chance-узла = 1.
 * Возвращает список предупреждений.
 */
function checkProbabilities(root) {
  const warnings = [];
  (function walk(node) {
    if (node.type === "chance" && node.childEdges.length > 0) {
      const sum = node.childEdges.reduce((a, e) => a + (e.probability ?? 0), 0);
      if (Math.abs(sum - 1) > 1e-9) {
        warnings.push(
          `Узел «${node.name || "без имени"}»: сумма вероятностей = ${sum.toFixed(4)} (нормализована)`
        );
        for (const e of node.childEdges) e.probability = (e.probability ?? 0) / sum;
      }
    }
    node.childEdges.forEach((e) => walk(e.childNode));
  })(root);
  return warnings;
}

// export для node-тестов
if (typeof module !== "undefined") {
  module.exports = {
    makeNode,
    makeEdge,
    solveTree,
    layoutTree,
    treeDepth,
    importSilverDecisions,
    collapseSingleChance,
    checkProbabilities,
  };
}
