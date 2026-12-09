/**
 * Редактор дерева в виде раскрывающегося списка.
 * Вероятности chance-узлов: слайдер + числовое поле + галочка заморозки.
 * При изменении одной вероятности незамороженные соседние пересчитываются
 * так, чтобы сумма осталась равной 1.
 */

/**
 * Установить вероятность edge idx в chance-узле node, перераспределив остаток
 * между незамороженными соседями. Возвращает false, если сделать нельзя
 * (все соседи заморожены и сумма не сходится).
 */
function setProbability(node, idx, val) {
  const edges = node.childEdges;
  val = Math.max(0, Math.min(1, val));
  const frozenSum = edges
    .filter((e, j) => j !== idx && e._frozen)
    .reduce((a, e) => a + (e.probability ?? 0), 0);
  const free = edges.filter((e, j) => j !== idx && !e._frozen);
  let rest = 1 - val - frozenSum;
  if (free.length === 0) {
    // все соседи заморожены: значение должно равняться остатку
    val = 1 - frozenSum;
    if (val < 0 || (edges[idx].probability ?? 0) === undefined) return false;
    edges[idx].probability = val;
    return true;
  }
  if (rest < -1e-9) {
    // не хватает места: прижимаем значение к допустимому максимуму
    val = Math.max(0, 1 - frozenSum);
    rest = 1 - val - frozenSum;
  }
  edges[idx].probability = val;
  const freeSum = free.reduce((a, e) => a + (e.probability ?? 0), 0);
  if (freeSum > 0) {
    for (const e of free) e.probability = ((e.probability ?? 0) / freeSum) * rest;
  } else {
    // незамороженные были нулевыми — делим остаток поровну
    for (const e of free) e.probability = rest / free.length;
  }
  return true;
}

/**
 * Все chance-узлы дерева с тем же именем, что и node — это один и тот же
 * параметр неопределённости, встречающийся в разных ветвях (например «Скин»).
 */
function linkedChanceNodes(root, node) {
  if (!node.name) return [];
  const result = [];
  (function walk(n) {
    if (n !== node && n.type === "chance" && n.name === node.name)
      result.push(n);
    n.childEdges.forEach((e) => walk(e.childNode));
  })(root);
  return result;
}

/**
 * Распространить вероятности узла-источника на одноимённые chance-узлы
 * (сопоставление ветвей по имени).
 */
function propagateProbabilities(root, src) {
  for (const dst of linkedChanceNodes(root, src)) {
    for (const se of src.childEdges) {
      const de = dst.childEdges.find((e) => e.name === se.name);
      if (de) de.probability = se.probability;
    }
  }
}

/**
 * Рисует редактор дерева в containerEl.
 * root — модель дерева; onchange() вызывается после любого изменения.
 * Раскрытость узлов сохраняется в node._open.
 */
function renderTreeEditor(root, containerEl, onchange) {
  containerEl.innerHTML = "";

  function numInput(value, step, cb, width = "64px") {
    const inp = document.createElement("input");
    inp.type = "number";
    inp.step = step;
    inp.value = Number(value ?? 0).toFixed(step >= 1 ? 0 : 2);
    inp.style.cssText = `width:${width};padding:2px 4px;font-size:12px;margin:0 4px 0 0`;
    inp.onchange = () => {
      const v = Number(inp.value);
      if (!Number.isNaN(v)) cb(v);
    };
    return inp;
  }

  function renderNode(node, container, depth, parentEdge) {
    // строка узла
    const details = document.createElement("details");
    details.open = node._open !== undefined ? node._open : depth < 2;
    details.ontoggle = () => (node._open = details.open);
    const summary = document.createElement("summary");
    const icon = node.type === "decision" ? "▣" : node.type === "chance" ? "◉" : "▲";
    const emvEl = document.createElement("span");
    emvEl.className = "ed-emv";
    summary.append(`${icon} ${node.name || { decision: "Решение", chance: "Случай", terminal: "Исход" }[node.type]} `);
    if (node.type !== "terminal") {
      emvEl.textContent = `EMV=${fmt(node.emv)}`;
      summary.appendChild(emvEl);
      node._edEmvEl = emvEl;
    }
    // 🔗 — одноимённый chance-узел встречается в других ветвях: вероятности связаны
    if (node.type === "chance" && linkedChanceNodes(root, node).length > 0) {
      const link = document.createElement("span");
      link.textContent = " 🔗";
      link.title = "Одноимённый вероятностный узел встречается в нескольких ветвях — вероятности изменяются синхронно";
      summary.appendChild(link);
    }
    details.appendChild(summary);
    container.appendChild(details);

    const box = document.createElement("div");
    box.style.cssText = "margin-left:14px;padding-left:6px;border-left:1px solid #d0d4da";
    details.appendChild(box);

    if (node.type === "terminal") {
      const row = document.createElement("div");
      row.className = "ed-row";
      row.append("Выигрыш:");
      row.appendChild(numInput(parentEdge ? parentEdge.payoff : 0, 1, (v) => {
        if (parentEdge) parentEdge.payoff = v;
        onchange();
      }));
      box.appendChild(row);
      return;
    }

    node.childEdges.forEach((edge, idx) => {
      const row = document.createElement("div");
      row.className = "ed-row";

      const name = document.createElement("input");
      name.type = "text";
      name.value = edge.name || "";
      name.placeholder = "ветвь";
      name.style.cssText = "width:80px;padding:2px 4px;font-size:12px";
      name.onchange = () => {
        edge.name = name.value;
        onchange();
      };
      row.appendChild(name);

      row.append("v:");
      row.appendChild(numInput(edge.payoff, 1, (v) => {
        edge.payoff = v;
        onchange();
      }));

      if (node.type === "chance") {
        row.append("p:");
        const p = edge.probability ?? 0;

        const slider = document.createElement("input");
        slider.type = "range";
        slider.min = 0;
        slider.max = 1;
        slider.step = 0.01;
        slider.value = p;
        slider.style.cssText = "width:70px;vertical-align:middle";
        // синхронизация контрола с текущим значением вероятности ветви
        const sync = () => {
          slider.value = edge.probability ?? 0;
          num.value = Number(edge.probability ?? 0).toFixed(2);
        };
        edge._edSync = sync;

        const changeProb = (v) => {
          setProbability(node, idx, v);
          propagateProbabilities(root, node); // одноимённые chance-узлы — тот же параметр
          syncAllProbControls(root); // обновить все слайдеры/поля, включая связанные узлы
          onchange();
        };
        slider.oninput = () => changeProb(Number(slider.value));

        const num = numInput(p, 0.01, changeProb, "56px");

        row.appendChild(slider);
        row.appendChild(num);

        const fr = document.createElement("input");
        fr.type = "checkbox";
        fr.checked = !!edge._frozen;
        fr.title = "Заморозить вероятность (не участвует в нормировке)";
        fr.onchange = () => (edge._frozen = fr.checked);
        row.appendChild(fr);
      } else {
        const s = document.createElement("span");
        s.className = "ed-opt";
        s.textContent = edge.optimal ? "✓" : "";
        s.title = "оптимальная ветвь";
        row.appendChild(s);
      }

      box.appendChild(row);
      renderNode(edge.childNode, box, depth + 1, edge);
    });
  }

  renderNode(root, containerEl, 0);
}

/**
 * Обновляет все контролы вероятностей (слайдеры и поля) по текущим значениям
 * модели — вызывается после любого изменения, в т.ч. в связанных узлах.
 */
function syncAllProbControls(root) {
  (function walk(node) {
    node.childEdges.forEach((e) => {
      if (e._edSync) e._edSync();
      walk(e.childNode);
    });
  })(root);
}

/**
 * Обновляет EMV-метки и контролы вероятностей в редакторе без пересборки DOM
 * (вызывается после solveTree, чтобы слайдеры не теряли фокус).
 */
function refreshEditorEmvs(root) {
  syncAllProbControls(root);
  (function walk(node) {
    if (node._edEmvEl) node._edEmvEl.textContent = `EMV=${fmt(node.emv)}`;
    node.childEdges.forEach((e) => walk(e.childNode));
  })(root);
}

// export для node-тестов
if (typeof module !== "undefined") {
  module.exports = {
    setProbability,
    propagateProbabilities,
    syncAllProbControls,
    refreshEditorEmvs,
  };
}
