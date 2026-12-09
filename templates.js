/**
 * Шаблоны задач: параметры формы -> автогенерация дерева решений.
 *
 * Схема шаблона:
 *   uncertainties — неопределённые числовые величины. Задаются дискретно
 *                   (значение/вероятность — именно эти точки стоят в дереве)
 *                   и непрерывным распределением; правка любого представления
 *                   пересчитывает второе (см. distributions.js);
 *   params        — прочие исходные данные. section: "unc" — вероятности
 *                   двоичных событий, показываются в блоке неопределённости;
 *   build(p, u)   — строит дерево: p — скалярные параметры, u[key] — точки
 *                   дискретного представления величины. Выигрыши считаются
 *                   в коде из исходных данных.
 */

/** Число для подписи ветви: 4 значащие цифры без хвостовых нулей. */
function num(v) {
  return Number(v.toPrecision(4)).toString();
}

// --- Задача 1.1: покупка месторождения (запасы по p10/p50/p90) ---
// Дискретизация из решения в SilverDecisions: p10/p50/p90 с весами 30/40/30.
// Запасы (млн т) * стоимость тонны в запасах (тыс руб/т) = млрд руб.
function buildTask11(p, u) {
  const root = makeNode("decision", "Покупать");
  const buy = makeEdge(makeNode("chance", "Геология"), {
    name: "Да",
    payoff: -p.price,
  });
  for (const pt of u.res) {
    buy.childNode.childEdges.push(
      makeEdge(makeNode("terminal"), {
        name: pt.label || num(pt.value),
        payoff: pt.value * p.unitPrice,
        probability: pt.prob,
      })
    );
  }
  root.childEdges.push(buy);
  root.childEdges.push(makeEdge(makeNode("terminal"), { name: "Нет", payoff: 0 }));
  return root;
}

// --- Задача 1.2: продажа месторождения, дискретное исследование ---
// Двоичные события (успех исследования, подтверждение прироста) — только
// вероятности. Выигрыш при подтверждении = прирост запасов * цена тонны:
// млн т * тыс руб/т = 1000 * млн руб.
function buildTask12(p) {
  const root = makeNode("decision", "Делать исследование");
  const yes = makeEdge(makeNode("chance", "Успешность"), {
    name: "Да",
    payoff: -p.costStudy,
    voiInfo: "with_info",
  });
  const gain = p.reserves * 1000 * (p.pctGain / 100) * p.unitPrice;
  const success = makeEdge(makeNode("chance", "Прирост запасов"), {
    name: "Успех",
    probability: p.pSuccess,
  });
  success.childNode.childEdges.push(
    makeEdge(makeNode("terminal"), {
      name: "Подтвердили",
      payoff: gain,
      probability: p.pConfirm,
    }),
    makeEdge(makeNode("terminal"), {
      name: "Не подтвердили",
      payoff: 0,
      probability: 1 - p.pConfirm,
    })
  );
  yes.childNode.childEdges.push(
    success,
    makeEdge(makeNode("terminal"), {
      name: "Провал",
      payoff: 0,
      probability: 1 - p.pSuccess,
    })
  );
  root.childEdges.push(
    yes,
    makeEdge(makeNode("terminal"), { name: "Нет", payoff: 0, voiInfo: "without_info" })
  );
  return root;
}

// --- Задача 2: КВД/ОПЗ и скин-фактор ---
// Скин-фактор S — неопределённая величина (априорная оценка из условия:
// 14 / 7 / 0 с вероятностями 50 / 20 / 30%). ОПЗ снижает скин вдвое.
// При стационарной фильтрации дебит ~ 1/(B + S), поэтому относительный
// прирост дебита после ОПЗ: (B+S)/(B+S/2) - 1 = S/(2B+S).
function buildTaskKvd(p, u) {
  const root = makeNode("decision", "Проводить ГДИС");
  const opzValue = (s) =>
    ((p.rate * p.price * p.days * s) / (1000 * (2 * p.bFactor + s))) - p.costStim;
  const stateName = (pt) => pt.label || `S=${num(pt.value)}`;

  // вслепую (без КВД): решение об ОПЗ принимается до того, как S станет известен
  const blind = makeNode("decision", "Проводить ОПЗ");
  const prior = makeNode("chance", "Скин");
  for (const pt of u.skin) {
    prior.childEdges.push(
      makeEdge(makeNode("terminal"), {
        name: stateName(pt),
        payoff: opzValue(pt.value),
        probability: pt.prob,
      })
    );
  }
  blind.childEdges.push(
    makeEdge(prior, { name: "Да" }),
    makeEdge(makeNode("terminal"), { name: "Нет", payoff: 0 })
  );
  root.childEdges.push(makeEdge(blind, { name: "Нет", voiInfo: "without_info" }));

  // с КВД: S становится известен точно, затем решение об ОПЗ для каждого S
  const known = makeNode("chance", "Скин по КВД");
  for (const pt of u.skin) {
    const d = makeNode("decision", "Проводить ОПЗ");
    d.childEdges.push(
      makeEdge(makeNode("terminal"), { name: "Да", payoff: opzValue(pt.value) }),
      makeEdge(makeNode("terminal"), { name: "Нет", payoff: 0 })
    );
    known.childEdges.push(
      makeEdge(d, { name: stateName(pt), probability: pt.prob })
    );
  }
  root.childEdges.push(
    makeEdge(known, { name: "Да", payoff: -p.costSurvey, voiInfo: "with_info" })
  );
  return root;
}

// --- Задача 3: строительство скважины + совершенная информация ---
// Неопределённая величина — доход V за период оценки (в условии три состояния:
// плохие / хорошие / отличные условия).
function buildTaskWell(p, u) {
  const root = makeNode("decision", "Проводить исследования");
  const stateName = (pt) => pt.label || `V=${num(pt.value)}`;

  // без информации
  const build = makeNode("decision", "Строить скважину");
  const geology = makeNode("chance", "Геология");
  for (const pt of u.income) {
    geology.childEdges.push(
      makeEdge(makeNode("terminal"), {
        name: stateName(pt),
        payoff: pt.value,
        probability: pt.prob,
      })
    );
  }
  build.childEdges.push(
    makeEdge(geology, { name: "Да", payoff: -p.costWell }),
    makeEdge(makeNode("terminal"), { name: "Нет", payoff: 0 })
  );
  root.childEdges.push(
    makeEdge(build, { name: "Нет", voiInfo: "without_info" })
  );

  // с идеальной информацией: отчёт точно указывает состояние,
  // для каждого состояния — своё решение строить/нет
  const report = makeNode("chance", "Отчёт геологии");
  for (const pt of u.income) {
    const d = makeNode("decision", "Строить?");
    d.childEdges.push(
      makeEdge(makeNode("terminal"), { name: "Да", payoff: pt.value - p.costWell }),
      makeEdge(makeNode("terminal"), { name: "Нет", payoff: 0 })
    );
    report.childEdges.push(
      makeEdge(d, { name: stateName(pt), probability: pt.prob })
    );
  }
  root.childEdges.push(
    makeEdge(report, { name: "Да", payoff: -p.costInfo, voiInfo: "with_info" })
  );
  return root;
}

const TEMPLATES = [
  {
    id: "t11",
    title: "1.1 Покупка месторождения (запасы по p10/p50/p90)",
    payoffUnit: "млрд руб",
    uncertainties: [
      {
        key: "res",
        label: "Извлекаемые запасы",
        unit: "млн т",
        points: [
          [1.0, 0.3],
          [1.1, 0.4],
          [1.2, 0.3],
        ],
        contType: "lognormal",
      },
    ],
    params: [
      { key: "unitPrice", label: "Стоимость 1 т нефти в запасах", unit: "тыс руб/т", def: 1, min: 0.1, max: 5, step: 0.05 },
      { key: "price", label: "Цена месторождения", unit: "млрд руб", def: 1.1, min: 0, max: 3, step: 0.05 },
    ],
    build: (p, u) => buildTask11(p, u),
  },
  {
    id: "t12",
    title: "1.2 Продажа: проводить ли исследование",
    payoffUnit: "млн руб",
    uncertainties: [],
    params: [
      { key: "costStudy", label: "Стоимость исследования", unit: "млн руб", def: 5, min: 0, max: 50, step: 0.5 },
      { key: "reserves", label: "Текущие извлекаемые запасы", unit: "млн т", def: 1.0, min: 0.1, max: 5, step: 0.1 },
      { key: "unitPrice", label: "Стоимость 1 т нефти в запасах", unit: "тыс руб/т", def: 1, min: 0.1, max: 5, step: 0.05 },
      { key: "pctGain", label: "Прирост запасов при подтверждении", unit: "%", def: 15, min: 0, max: 100, step: 1 },
      { key: "pSuccess", label: "Вероятность успеха исследования", def: 0.7, min: 0, max: 1, step: 0.01, isProb: true, section: "unc" },
      { key: "pConfirm", label: "Вероятность подтверждения прироста", def: 0.6, min: 0, max: 1, step: 0.01, isProb: true, section: "unc" },
    ],
    build: (p) => buildTask12(p),
  },
  {
    id: "tkvd",
    title: "2. КВД/ОПЗ и скин-фактор",
    payoffUnit: "млн руб",
    uncertainties: [
      {
        key: "skin",
        label: "Скин-фактор S",
        unit: "",
        points: [
          [14, 0.5],
          [7, 0.2],
          [0, 0.3],
        ],
        contType: "lognormal",
        // скин-фактор физически не бывает ниже −ln(re/rw) ≈ −7
        contParams: { shift: -7 },
      },
    ],
    params: [
      { key: "rate", label: "Дебит скважины", unit: "т/сут", def: 40, min: 0, max: 200, step: 1 },
      { key: "price", label: "Цена нефти", unit: "тыс руб/т", def: 10, min: 0, max: 50, step: 0.5 },
      { key: "days", label: "Длительность эффекта ОПЗ", unit: "сут", def: 365, min: 30, max: 1095, step: 5 },
      { key: "bFactor", label: "Параметр B = ln(re/rw)", unit: "", def: 7, min: 4, max: 12, step: 0.1 },
      { key: "costStim", label: "Стоимость ОПЗ", unit: "млн руб", def: 1, min: 0, max: 20, step: 0.5 },
      { key: "costSurvey", label: "Стоимость ГДИС (КВД)", unit: "млн руб", def: 1, min: 0, max: 20, step: 0.5 },
    ],
    build: (p, u) => buildTaskKvd(p, u),
  },
  {
    id: "twell",
    title: "3. Строительство скважины (EVPI)",
    payoffUnit: "млн руб",
    uncertainties: [
      {
        key: "income",
        label: "Доход V за период оценки",
        unit: "млн руб",
        points: [
          [80, 0.15],
          [100, 0.6],
          [120, 0.25],
        ],
        labels: ["Плохие условия", "Хорошие условия", "Отличные условия"],
        contType: "normal",
      },
    ],
    params: [
      { key: "costWell", label: "Стоимость скважины", unit: "млн руб", def: 100, min: 0, max: 300, step: 5 },
      { key: "costInfo", label: "Стоимость уточнения геологии", unit: "млн руб", def: 10, min: 0, max: 50, step: 0.5 },
    ],
    build: (p, u) => buildTaskWell(p, u),
  },
];

// export для node-тестов
if (typeof module !== "undefined") {
  module.exports = {
    buildTask11,
    buildTask12,
    buildTaskKvd,
    buildTaskWell,
    TEMPLATES,
  };
}
