/**
 * RichEditor & MathPalette:
 * - Визуальный мини-редактор (Жирный, Подчёркнутый, Курсив, Верхний/Нижний индекс x² / x₂)
 * - Умная вставка картинок прямо в позицию курсора через Ctrl+V из буфера обмена, Drag&Drop или кнопку
 *   (позволяет легко делать структуру «термин — картинка, термин — картинка» как создателю, так и студенту)
 * - Встроенная справочная панель математических и физических символов с поиском по русским названиям
 *   (матанализ, дифференциальные уравнения, дискретная математика, линейная алгебра, физика)
 * - Безопасная санитизация HTML и извлечение текста + картинок для отправки в Gemini Vision
 */

(function (global) {
  "use strict";

  // ==================== БАЗА МАТЕМАТИЧЕСКИХ И ФИЗИЧЕСКИХ СИМВОЛОВ ====================

  const MATH_SYMBOLS = [
    // Матанализ и Дифференциальные уравнения
    { sym: "∫", name: "интеграл неопределенный integral", cat: "calc" },
    { sym: "∬", name: "двойной интеграл double integral", cat: "calc" },
    { sym: "∭", name: "тройной интеграл triple integral", cat: "calc" },
    { sym: "∮", name: "контурный интеграл по замкнутому контуру", cat: "calc" },
    { sym: "∂", name: "частная производная дифференциал partial", cat: "calc" },
    { sym: "∇", name: "набла градиент дивергенция ротор nabla grad", cat: "calc" },
    { sym: "Δ", name: "дельта приращение лапласиан оператор лапласа", cat: "calc" },
    { sym: "∑", name: "сумма сигма ряд sum sigma", cat: "calc" },
    { sym: "∏", name: "произведение пи product", cat: "calc" },
    { sym: "∞", name: "бесконечность infinity", cat: "calc" },
    { sym: "→", name: "стрелка стремится предел предел функции to", cat: "calc" },
    { sym: "√", name: "корень квадратный радикал sqrt", cat: "calc" },
    { sym: "∛", name: "корень кубический третьей степени", cat: "calc" },
    { sym: "∜", name: "корень четвертой степени", cat: "calc" },
    { sym: "′", name: "штрих первая производная prime", cat: "calc" },
    { sym: "″", name: "два штриха вторая производная", cat: "calc" },
    { sym: "‴", name: "три штриха третья производная", cat: "calc" },
    { sym: "±", name: "плюс минус plus minus", cat: "calc" },
    { sym: "∓", name: "минус плюс", cat: "calc" },
    { sym: "·", name: "умножить точка скалярное произведение dot", cat: "calc" },
    { sym: "×", name: "умножить крестик векторное произведение cross", cat: "calc" },
    { sym: "÷", name: "деление разделить", cat: "calc" },
    { sym: "≈", name: "приблизительно равно асимптотически approx", cat: "calc" },
    { sym: "≠", name: "не равно not equal", cat: "calc" },
    { sym: "≡", name: "тождественно равно сравнимо по модулю", cat: "calc" },
    { sym: "≤", name: "меньше или равно не больше leq", cat: "calc" },
    { sym: "≥", name: "больше или равно не меньше geq", cat: "calc" },
    { sym: "≪", name: "много меньше", cat: "calc" },
    { sym: "≫", name: "много больше", cat: "calc" },
    { sym: "∝", name: "пропорционально proportional", cat: "calc" },
    { sym: "∘", name: "композиция функций суперпозиция", cat: "calc" },
    { sym: "dy/dx", name: "производная лейбница дифференциал", cat: "calc", wide: true },
    { sym: "∂u/∂x", name: "частная производная по x дифуры", cat: "calc", wide: true },
    { sym: "lim", name: "предел лимит limit", cat: "calc", wide: true },

    // Дискретная математика, Логика и Множества
    { sym: "∀", name: "квантор всеобщности для любого каждого всех forall", cat: "disc" },
    { sym: "∃", name: "квантор существования существует найдется exists", cat: "disc" },
    { sym: "∄", name: "не существует", cat: "disc" },
    { sym: "∃!", name: "существует единственный", cat: "disc", wide: true },
    { sym: "∈", name: "принадлежит элемент множества in", cat: "disc" },
    { sym: "∉", name: "не принадлежит множеству not in", cat: "disc" },
    { sym: "⊂", name: "строгое подмножество включено subset", cat: "disc" },
    { sym: "⊆", name: "подмножество включено или равно", cat: "disc" },
    { sym: "⊄", name: "не является подмножеством", cat: "disc" },
    { sym: "⊃", name: "надмножество содержит", cat: "disc" },
    { sym: "⊇", name: "надмножество или равно", cat: "disc" },
    { sym: "∪", name: "объединение множеств union", cat: "disc" },
    { sym: "∩", name: "пересечение множеств intersection", cat: "disc" },
    { sym: "∅", name: "пустое множество empty set", cat: "disc" },
    { sym: "∖", name: "разность множеств без set minus", cat: "disc" },
    { sym: "△", name: "симметрическая разность множеств", cat: "disc" },
    { sym: "∧", name: "конъюнкция логическое и and", cat: "disc" },
    { sym: "∨", name: "дизъюнкция логическое или or", cat: "disc" },
    { sym: "¬", name: "отрицание логическое не инверсия not", cat: "disc" },
    { sym: "⊕", name: "исключающее или сложение по модулю 2 прямая сумма xor", cat: "disc" },
    { sym: "⇒", name: "импликация следует вытекает тогда implies", cat: "disc" },
    { sym: "⇔", name: "эквивалентность равносильно тогда и только тогда iff", cat: "disc" },
    { sym: "↔", name: "биимпликация взаимно однозначно", cat: "disc" },
    { sym: "↦", name: "отображает элемент в maps to", cat: "disc" },
    { sym: "⊢", name: "выводимо доказуемо штопор", cat: "disc" },
    { sym: "⊨", name: "истинно общезначимо семантически следует", cat: "disc" },
    { sym: "⊥", name: "перпендикулярно ортогонально противоречие ложь", cat: "disc" },
    { sym: "∥", name: "параллельно делимость", cat: "disc" },
    { sym: "ℕ", name: "множество натуральных чисел natural", cat: "disc" },
    { sym: "ℤ", name: "множество целых чисел integers", cat: "disc" },
    { sym: "ℚ", name: "множество рациональных чисел rational", cat: "disc" },
    { sym: "ℝ", name: "множество вещественных действительных чисел real", cat: "disc" },
    { sym: "ℂ", name: "множество комплексных чисел complex", cat: "disc" },
    { sym: "ℵ₀", name: "алеф ноль мощность счетного множества", cat: "disc", wide: true },

    // Греческие буквы и Физика
    { sym: "α", name: "альфа угол alpha", cat: "greek" },
    { sym: "β", name: "бета beta", cat: "greek" },
    { sym: "γ", name: "гамма фотон фактор лоренца gamma", cat: "greek" },
    { sym: "Γ", name: "гамма большая гамма-функция", cat: "greek" },
    { sym: "δ", name: "дельта малая вариация кронекер дирак delta", cat: "greek" },
    { sym: "ε", name: "эпсилон погрешность окрестность диэлектрическая epsilon", cat: "greek" },
    { sym: "ζ", name: "дзета zeta", cat: "greek" },
    { sym: "η", name: "эта кпд вязкость eta", cat: "greek" },
    { sym: "θ", name: "тета угол theta", cat: "greek" },
    { sym: "Θ", name: "тета большая асимптотика", cat: "greek" },
    { sym: "κ", name: "каппа кривизна kappa", cat: "greek" },
    { sym: "λ", name: "лямбда длина волны собственное значение lambda", cat: "greek" },
    { sym: "Λ", name: "лямбда большая", cat: "greek" },
    { sym: "μ", name: "мю микро магнитная проницаемость трение mu", cat: "greek" },
    { sym: "ν", name: "ню частота количество вещества nu", cat: "greek" },
    { sym: "ξ", name: "кси случайная величина xi", cat: "greek" },
    { sym: "π", name: "пи число пи pi", cat: "greek" },
    { sym: "ρ", name: "ро плотность удельное сопротивление корреляция rho", cat: "greek" },
    { sym: "σ", name: "сигма малая среднеквадратичное отклонение проводимость sigma", cat: "greek" },
    { sym: "Σ", name: "сигма большая сумма", cat: "greek" },
    { sym: "τ", name: "тау время период момент силы tau", cat: "greek" },
    { sym: "φ", name: "фи угол потенциал фаза эйлер phi", cat: "greek" },
    { sym: "Φ", name: "фи большая магнитный поток поток", cat: "greek" },
    { sym: "χ", name: "хи хи-квадрат восприимчивость chi", cat: "greek" },
    { sym: "ψ", name: "пси волновая функция psi", cat: "greek" },
    { sym: "Ψ", name: "пси большая волновая функция", cat: "greek" },
    { sym: "ω", name: "омега малая угловая циклическая частота omega", cat: "greek" },
    { sym: "Ω", name: "омега большая ом сопротивление элементарные исходы", cat: "greek" },
    { sym: "ℏ", name: "постоянная планка редуцированная h-bar", cat: "greek" },
    { sym: "ℰ", name: "эдс электродвижущая сила", cat: "greek" },
    { sym: "°", name: "градус температура угол degree", cat: "greek" },
    { sym: "Å", name: "ангстрем физика", cat: "greek" },

    // Степени, индексы, скобки, векторы и матрицы
    { sym: "²", name: "в квадрате степень 2 квадрат", cat: "sup" },
    { sym: "³", name: "в кубе степень 3 куб", cat: "sup" },
    { sym: "⁴", name: "степень 4", cat: "sup" },
    { sym: "ⁿ", name: "степень n в степени n", cat: "sup" },
    { sym: "⁻¹", name: "минус первая степень обратная матрица функция", cat: "sup", wide: true },
    { sym: "₀", name: "индекс 0 ноль внизу", cat: "sup" },
    { sym: "₁", name: "индекс 1 один внизу", cat: "sup" },
    { sym: "₂", name: "индекс 2 два внизу", cat: "sup" },
    { sym: "₃", name: "индекс 3 три внизу", cat: "sup" },
    { sym: "ᵢ", name: "индекс i внизу", cat: "sup" },
    { sym: "ⱼ", name: "индекс j внизу", cat: "sup" },
    { sym: "ₖ", name: "индекс k внизу", cat: "sup" },
    { sym: "ₙ", name: "индекс n внизу", cat: "sup" },
    { sym: "a⃗", name: "вектор a со стрелкой физика", cat: "sup" },
    { sym: "x⃗", name: "вектор x со стрелкой", cat: "sup" },
    { sym: "F⃗", name: "вектор силы F со стрелкой физика", cat: "sup" },
    { sym: "v⃗", name: "вектор скорости v физика", cat: "sup" },
    { sym: "E⃗", name: "вектор напряженности E физика", cat: "sup" },
    { sym: "B⃗", name: "вектор магнитной индукции B физика", cat: "sup" },
    { sym: "‖x‖", name: "норма вектора длина норма", cat: "sup", wide: true },
    { sym: "⟨x, y⟩", name: "скалярное произведение угловые скобки бра-кет", cat: "sup", wide: true },
    { sym: "⌊x⌋", name: "целая часть пол округление вниз floor", cat: "sup", wide: true },
    { sym: "⌈x⌉", name: "потолок округление вверх ceil", cat: "sup", wide: true },
    { sym: "½", name: "одна вторая половина дробь 1/2", cat: "sup" },
    { sym: "⅓", name: "одна треть дробь 1/3", cat: "sup" },
    { sym: "¼", name: "одна четверть дробь 1/4", cat: "sup" }
  ];

  const MATH_TEMPLATES = [
    {
      id: "sum_limits",
      label: "Сумма с пределами",
      keywords: "сумма сигма ряд верхний нижний предел sum sigma",
      previewHtml: `<span class="math-expr"><span class="math-nary"><span class="math-nary-stack"><span class="math-nary-sup">+∞</span><span class="math-nary-op">∑</span><span class="math-nary-sub"><i>n</i>=0</span></span><span class="math-nary-body"><i>a</i><sub><i>n</i></sub></span></span></span>`,
      insertHtml: `<span class="math-expr"><span class="math-nary"><span class="math-nary-stack"><span class="math-nary-sup math-slot" data-ph="верх">□</span><span class="math-nary-op">∑</span><span class="math-nary-sub math-slot" data-ph="низ">□</span></span><span class="math-nary-body math-slot" data-ph="выраж.">□</span></span></span>&#8203;`,
      insertText: "\\sum_{n=0}^{+\\infty} "
    },
    {
      id: "lim_under",
      label: "Предел (lim)",
      keywords: "предел лимит стремится под низом lim limit",
      previewHtml: `<span class="math-expr"><span class="math-limlow"><span class="math-lim-base">lim</span><span class="math-lim-under"><i>n</i>→∞</span></span><i>a</i><sub><i>n</i></sub></span>`,
      insertHtml: `<span class="math-expr"><span class="math-limlow"><span class="math-lim-base">lim</span><span class="math-lim-under math-slot" data-ph="n→∞">n→∞</span></span><span class="math-nary-body math-slot" data-ph="выраж.">□</span></span>&#8203;`,
      insertText: "\\lim_{n \\to \\infty} "
    },
    {
      id: "frac_bar",
      label: "Дробь (как в Word)",
      keywords: "дробь числитель знаменатель деление frac",
      previewHtml: `<span class="math-expr"><span class="math-frac"><span class="math-frac-num"><i>a</i></span><span class="math-frac-den"><i>b</i></span></span></span>`,
      insertHtml: `<span class="math-expr"><span class="math-frac"><span class="math-frac-num math-slot" data-ph="числ.">□</span><span class="math-frac-den math-slot" data-ph="знам.">□</span></span></span>&#8203;`,
      insertText: "\\frac{a}{b}"
    },
    {
      id: "int_limits",
      label: "Определённый интеграл",
      keywords: "определенный интеграл с пределами верхний нижний int",
      previewHtml: `<span class="math-expr"><span class="math-int"><span class="math-int-op-wrap"><span class="math-int-sym">∫</span><span class="math-int-limits"><span class="math-nary-sup"><i>b</i></span><span class="math-nary-sub"><i>a</i></span></span></span><span class="math-nary-body"><i>f</i>(<i>x</i>)<i>dx</i></span></span></span>`,
      insertHtml: `<span class="math-expr"><span class="math-int"><span class="math-int-op-wrap"><span class="math-int-sym">∫</span><span class="math-int-limits"><span class="math-nary-sup math-slot" data-ph="верх">□</span><span class="math-nary-sub math-slot" data-ph="низ">□</span></span></span><span class="math-nary-body math-slot" data-ph="f(x)dx">□</span></span></span>&#8203;`,
      insertText: "\\int_{a}^{b} "
    },
    {
      id: "int_indef",
      label: "Интеграл ∫",
      keywords: "интеграл неопределенный первообразная",
      previewHtml: `<span class="math-expr"><span class="math-nary"><span class="math-big-op">∫</span><span class="math-nary-body"><i>f</i>(<i>x</i>)<i>dx</i></span></span></span>`,
      insertHtml: `<span class="math-expr"><span class="math-nary"><span class="math-big-op">∫</span><span class="math-nary-body math-slot" data-ph="f(x)dx">□</span></span></span>&#8203;`,
      insertText: "∫ "
    },
    {
      id: "prod_limits",
      label: "Произведение ∏",
      keywords: "произведение пи с пределами верхний нижний prod",
      previewHtml: `<span class="math-expr"><span class="math-nary"><span class="math-nary-stack"><span class="math-nary-sup"><i>n</i></span><span class="math-nary-op">∏</span><span class="math-nary-sub"><i>i</i>=1</span></span><span class="math-nary-body"><i>x</i><sub><i>i</i></sub></span></span></span>`,
      insertHtml: `<span class="math-expr"><span class="math-nary"><span class="math-nary-stack"><span class="math-nary-sup math-slot" data-ph="верх">□</span><span class="math-nary-op">∏</span><span class="math-nary-sub math-slot" data-ph="низ">□</span></span><span class="math-nary-body math-slot" data-ph="выраж.">□</span></span></span>&#8203;`,
      insertText: "\\prod_{i=1}^{n} "
    },
    {
      id: "sqrt_box",
      label: "Квадратный корень",
      keywords: "корень квадратный радикал sqrt",
      previewHtml: `<span class="math-expr"><span class="math-rad"><span class="math-rad-sym">√</span><span class="math-rad-body"><i>x</i> + 1</span></span></span>`,
      insertHtml: `<span class="math-expr"><span class="math-rad"><span class="math-rad-sym">√</span><span class="math-rad-body math-slot" data-ph="под корнем">□</span></span></span>&#8203;`,
      insertText: "\\sqrt{x}"
    },
    {
      id: "nthroot_box",
      label: "Корень n-й степени",
      keywords: "корень степени радикал кубический root",
      previewHtml: `<span class="math-expr"><span class="math-rad"><span class="math-rad-deg"><i>n</i></span><span class="math-rad-sym">√</span><span class="math-rad-body"><i>x</i></span></span></span>`,
      insertHtml: `<span class="math-expr"><span class="math-rad"><span class="math-rad-deg math-slot" data-ph="n">□</span><span class="math-rad-sym">√</span><span class="math-rad-body math-slot" data-ph="выраж.">□</span></span></span>&#8203;`,
      insertText: "\\sqrt[n]{x}"
    },
    {
      id: "subsup_box",
      label: "Индекс и степень",
      keywords: "верхний и нижний индекс одновременно степень",
      previewHtml: `<span class="math-expr"><span class="math-subsup"><span class="math-base"><i>U</i></span><span class="math-scripts"><span class="math-sup">2</span><span class="math-sub"><i>n</i>+1</span></span></span></span>`,
      insertHtml: `<span class="math-expr"><span class="math-subsup"><span class="math-base math-slot" data-ph="база">□</span><span class="math-scripts"><span class="math-sup math-slot" data-ph="степ.">□</span><span class="math-sub math-slot" data-ph="инд.">□</span></span></span></span>&#8203;`,
      insertText: "x_{i}^{2}"
    },
    {
      id: "eval_bar",
      label: "Подстановка |ᵇₐ",
      keywords: "вертикальная черта подстановки ньютон лейбниц пределы интегрирования",
      previewHtml: `<span class="math-expr"><span class="math-subsup"><span class="math-base"><i>F</i>(<i>x</i>)|</span><span class="math-scripts"><span class="math-sup"><i>b</i></span><span class="math-sub"><i>a</i></span></span></span></span>`,
      insertHtml: `<span class="math-expr"><span class="math-subsup"><span class="math-base"><span class="math-slot" data-ph="F(x)">□</span>|</span><span class="math-scripts"><span class="math-sup math-slot" data-ph="верх">□</span><span class="math-sub math-slot" data-ph="низ">□</span></span></span></span>&#8203;`,
      insertText: "F(x)|_{a}^{b}"
    },
    {
      id: "system_2",
      label: "Система уравнений",
      keywords: "система уравнений фигурная скобка две строки",
      previewHtml: `<span class="math-expr"><span class="math-eqarr"><span class="math-eqarr-brace">{</span><span class="math-eqarr-rows"><span class="math-eqarr-row"><i>x</i> + <i>y</i> = 1</span><span class="math-eqarr-row"><i>x</i> − <i>y</i> = 0</span></span></span></span>`,
      insertHtml: `<span class="math-expr"><span class="math-eqarr"><span class="math-eqarr-brace">{</span><span class="math-eqarr-rows"><span class="math-eqarr-row math-slot" data-ph="ур. 1">□</span><span class="math-eqarr-row math-slot" data-ph="ур. 2">□</span></span></span></span>&#8203;`,
      insertText: "{ x + y = 1; x - y = 0 }"
    },
    {
      id: "matrix_2x2",
      label: "Матрица 2×2",
      keywords: "матрица определитель таблица 2x2",
      previewHtml: `<span class="math-expr"><span class="math-matrix-wrap"><span class="math-delim-ch">[</span><span class="math-matrix"><span class="math-matrix-row"><span class="math-matrix-cell"><i>a</i></span><span class="math-matrix-cell"><i>b</i></span></span><span class="math-matrix-row"><span class="math-matrix-cell"><i>c</i></span><span class="math-matrix-cell"><i>d</i></span></span></span><span class="math-delim-ch">]</span></span></span>`,
      insertHtml: `<span class="math-expr"><span class="math-matrix-wrap"><span class="math-delim-ch">[</span><span class="math-matrix"><span class="math-matrix-row"><span class="math-matrix-cell math-slot">□</span><span class="math-matrix-cell math-slot">□</span></span><span class="math-matrix-row"><span class="math-matrix-cell math-slot">□</span><span class="math-matrix-cell math-slot">□</span></span></span><span class="math-delim-ch">]</span></span></span>&#8203;`,
      insertText: "[a, b; c, d]"
    },
    {
      id: "vec_overline",
      label: "Вектор / Черта",
      keywords: "вектор стрелка сверху черта среднее",
      previewHtml: `<span class="math-expr"><span class="math-vec"><i>a</i></span> , <span class="math-overline"><i>x</i></span></span>`,
      insertHtml: `<span class="math-expr"><span class="math-vec math-slot" data-ph="вект.">□</span></span>&#8203;`,
      insertText: "a⃗"
    }
  ];

  const MATH_CATEGORIES = [
    { id: "word", label: "📐 Формулы Word (∑, lim, дробь)" },
    { id: "all", label: "Все символы" },
    { id: "calc", label: "Матанализ и Диффуры" },
    { id: "disc", label: "Дискретка и Логика" },
    { id: "greek", label: "Греческие и Физика" },
    { id: "sup", label: "Степени, Векторы, Скобки" }
  ];

  // ==================== САНИТИЗАЦИЯ HTML И СЖАТИЕ КАРТИНОК ====================

  const ALLOWED_TAGS = new Set([
    "B",
    "STRONG",
    "U",
    "I",
    "EM",
    "SUP",
    "SUB",
    "BR",
    "P",
    "DIV",
    "SPAN",
    "IMG",
    "UL",
    "OL",
    "LI",
    "CODE"
  ]);

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function sanitizeRichHtml(rawHtml) {
    if (!rawHtml || typeof rawHtml !== "string") return "";
    const parser = new DOMParser();
    const doc = parser.parseFromString(`<div>${rawHtml}</div>`, "text/html");
    const root = doc.body.firstChild;

    function cleanNode(node) {
      if (node.nodeType === 3) {
        return escapeHtml(node.nodeValue);
      }
      if (node.nodeType !== 1) return "";

      const tag = node.tagName.toUpperCase();

      if (tag === "IMG") {
        const src = node.getAttribute("src") || "";
        if (/^data:image\/(png|jpe?g|gif|webp|bmp|svg\+xml);base64,/i.test(src)) {
          return `<img src="${src}" class="inline-rich-img js-zoomable-img" alt="Изображение" />`;
        }
        return "";
      }

      let childrenHtml = "";
      for (let i = 0; i < node.childNodes.length; i++) {
        childrenHtml += cleanNode(node.childNodes[i]);
      }

      if (!ALLOWED_TAGS.has(tag)) {
        // Сохраняем перенос для блочных элементов из Word/браузера
        if (["H1", "H2", "H3", "H4", "TR", "BLOCKQUOTE"].includes(tag)) {
          return `<div>${childrenHtml}</div>`;
        }
        return childrenHtml;
      }

      if (tag === "BR") return "<br>";

      const lower = tag.toLowerCase();
      // Сохраняем безопасные классы для математических конструкций Word OMML и конструктора
      const cls = node.getAttribute("class") || "";
      const safeClasses = cls
        .split(/\s+/)
        .filter((c) => /^math-/.test(c))
        .join(" ");
      const clsAttr = safeClasses ? ` class="${safeClasses}"` : "";
      const dataPh = safeClasses.includes("math-slot") ? node.getAttribute("data-ph") : null;
      const phAttr = dataPh ? ` data-ph="${escapeHtml(dataPh.slice(0, 24))}"` : "";

      // Проверяем style на жирность/подчёркивание при вставке из браузера/Word
      const style = (node.getAttribute("style") || "").toLowerCase();
      let wrapped = `<${lower}${clsAttr}${phAttr}>${childrenHtml}</${lower}>`;
      if (tag === "SPAN") {
        let inner = childrenHtml;
        if (/font-weight\s*:\s*(bold|[6-9]00)/.test(style)) inner = `<b>${inner}</b>`;
        if (/text-decoration[^;]*underline/.test(style)) inner = `<u>${inner}</u>`;
        if (/font-style\s*:\s*italic/.test(style)) inner = `<i>${inner}</i>`;
        wrapped = safeClasses ? `<span${clsAttr}${phAttr}>${inner}</span>` : inner;
      }
      return wrapped;
    }

    let out = "";
    for (let i = 0; i < root.childNodes.length; i++) {
      out += cleanNode(root.childNodes[i]);
    }
    return out.trim();
  }

  // ==================== АВТО-ВЕРСТКА ФОРМУЛ В СТИЛЕ MICROSOFT WORD ====================

  const DISPLAY_UPRIGHT_FNS = new Set([
    "sin", "cos", "tg", "ctg", "tan", "cot", "sec", "csc",
    "arcsin", "arccos", "arctg", "arcctg", "arctan", "arccot",
    "sinh", "cosh", "tanh", "coth", "sh", "ch", "th", "cth",
    "ln", "lg", "log", "lim", "limsup", "liminf", "sup", "inf",
    "max", "min", "arg", "deg", "det", "dim", "exp", "gcd",
    "ker", "rank", "tr", "grad", "div", "rot", "const", "mod", "sgn", "Re", "Im"
  ]);

  const LATEX_SYMBOLS_MAP = {
    alpha: "α", beta: "β", gamma: "γ", Gamma: "Γ", delta: "δ", Delta: "Δ",
    epsilon: "ε", varepsilon: "ε", zeta: "ζ", eta: "η", theta: "θ", Theta: "Θ",
    vartheta: "ϑ", kappa: "κ", lambda: "λ", Lambda: "Λ", mu: "μ", nu: "ν",
    xi: "ξ", Xi: "Ξ", pi: "π", Pi: "Π", rho: "ρ", sigma: "σ", Sigma: "Σ",
    tau: "τ", upsilon: "υ", phi: "φ", Phi: "Φ", varphi: "φ", chi: "χ",
    psi: "ψ", Psi: "Ψ", omega: "ω", Omega: "Ω",
    infty: "∞", to: "→", rightarrow: "→", leftarrow: "←", Rightarrow: "⇒",
    Leftrightarrow: "⇔", iff: "⇔", implies: "⇒",
    neq: "≠", ne: "≠", leq: "≤", le: "≤", geq: "≥", ge: "≥",
    approx: "≈", equiv: "≡", pm: "±", mp: "∓", cdot: "·", times: "×", div: "÷",
    partial: "∂", nabla: "∇", forall: "∀", exists: "∃", nexists: "∄",
    in: "∈", notin: "∉", subset: "⊂", subseteq: "⊆", cup: "∪", cap: "∩",
    emptyset: "∅", varnothing: "∅", perp: "⊥", parallel: "∥"
  };

  const ASCII_GREEK_MAP = {
    alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε",
    theta: "θ", lambda: "λ", mu: "μ", pi: "π", rho: "ρ",
    sigma: "σ", tau: "τ", phi: "φ", psi: "ψ", omega: "ω", infty: "∞"
  };

  function formatMathAtomicRun(rawStr) {
    if (!rawStr) return "";
    const normalized = rawStr
      .replace(/<=>/g, "⇔")
      .replace(/=>/g, "⇒")
      .replace(/->/g, "→")
      .replace(/<=/g, "≤")
      .replace(/>=/g, "≥")
      .replace(/!=/g, "≠");

    const tokenRe = /([A-Za-z]+)|([∫∬∭∮∯∰])|([=⇒⇔→≈≠≤≥≡∈∉⊂⊆⊃⊇<>])|([+\-−·×÷±∓])/g;
    let out = "";
    let last = 0;
    let m;
    while ((m = tokenRe.exec(normalized)) !== null) {
      if (m.index > last) {
        out += escapeHtml(normalized.slice(last, m.index));
      }
      if (m[1]) {
        const w = m[1];
        if (DISPLAY_UPRIGHT_FNS.has(w) || DISPLAY_UPRIGHT_FNS.has(w.toLowerCase())) {
          out += `<span class="math-fn">${escapeHtml(w)}</span>`;
        } else {
          out += `<i class="math-var">${escapeHtml(w)}</i>`;
        }
      } else if (m[2]) {
        out += `<span class="math-big-op">${escapeHtml(m[2])}</span>`;
      } else if (m[3]) {
        out += `<span class="math-rel">${escapeHtml(m[3])}</span>`;
      } else if (m[4]) {
        const ch = m[4] === "-" ? "−" : m[4];
        out += `<span class="math-bin">${escapeHtml(ch)}</span>`;
      }
      last = tokenRe.lastIndex;
    }
    if (last < normalized.length) {
      out += escapeHtml(normalized.slice(last));
    }
    return out;
  }

  function readBracedArg(str, pos) {
    while (pos < str.length && str[pos] === " ") pos++;
    if (pos >= str.length) return null;
    if (str[pos] === "{") {
      let depth = 1;
      let i = pos + 1;
      while (i < str.length && depth > 0) {
        if (str[i] === "{" && str[i - 1] !== "\\") depth++;
        else if (str[i] === "}" && str[i - 1] !== "\\") depth--;
        i++;
      }
      if (depth === 0) {
        return { content: str.slice(pos + 1, i - 1), nextPos: i };
      }
      return null;
    }
    if (str[pos] === "(") {
      let depth = 1;
      let i = pos + 1;
      while (i < str.length && depth > 0) {
        if (str[i] === "(") depth++;
        else if (str[i] === ")") depth--;
        i++;
      }
      if (depth === 0) {
        return { content: str.slice(pos + 1, i - 1), nextPos: i };
      }
    }
    const singleMatch = str.slice(pos).match(/^(\\[A-Za-z]+|[+\-]?[A-Za-zА-Яа-яЁё0-9α-ωΑ-Ω∞]+)/);
    if (singleMatch) {
      return { content: singleMatch[1], nextPos: pos + singleMatch[1].length };
    }
    return { content: str[pos], nextPos: pos + 1 };
  }

  function typesetMathFragment(rawExpr, sharedStashed = null) {
    if (!rawExpr) return "";
    const isRootCall = !sharedStashed;
    const stashed = sharedStashed || [];
    const stash = (html) => {
      const id = stashed.length;
      stashed.push(html);
      return `\uE000${id}\uE001`;
    };
    const unstashAll = (str) => {
      let prev = str;
      for (let pass = 0; pass < 10; pass++) {
        const next = prev.replace(/\uE000(\d+)\uE001/g, (_, idx) => stashed[Number(idx)] ?? "");
        if (next === prev) break;
        prev = next;
      }
      return prev;
    };

    const recurse = (subExpr) => typesetMathFragment(subExpr, stashed);

    let s = String(rawExpr);

    // 1. LaTeX структурные команды: \frac, \dfrac, \sqrt, \sum, \prod, \int, \oint, \lim
    const parseLatexStructures = (input) => {
      let out = "";
      let i = 0;
      while (i < input.length) {
        if (input[i] === "\\") {
          const cmdMatch = input.slice(i + 1).match(/^([A-Za-z]+)/);
          if (cmdMatch) {
            const cmd = cmdMatch[1];
            let cursor = i + 1 + cmd.length;

            if (cmd === "frac" || cmd === "dfrac" || cmd === "tfrac") {
              const numArg = readBracedArg(input, cursor);
              if (numArg && input[cursor] !== "(") {
                const denArg = readBracedArg(input, numArg.nextPos);
                if (denArg) {
                  out += stash(
                    `<span class="math-frac"><span class="math-frac-num">${recurse(numArg.content)}</span><span class="math-frac-den">${recurse(denArg.content)}</span></span>`
                  );
                  i = denArg.nextPos;
                  continue;
                }
              }
            }

            if (cmd === "sqrt") {
              while (cursor < input.length && input[cursor] === " ") cursor++;
              let degContent = "";
              if (input[cursor] === "[") {
                const closeBr = input.indexOf("]", cursor + 1);
                if (closeBr !== -1) {
                  degContent = input.slice(cursor + 1, closeBr);
                  cursor = closeBr + 1;
                }
              }
              const bodyArg = readBracedArg(input, cursor);
              if (bodyArg) {
                const degHtml = degContent
                  ? `<span class="math-rad-deg">${recurse(degContent)}</span>`
                  : "";
                out += stash(
                  `<span class="math-rad">${degHtml}<span class="math-rad-sym">√</span><span class="math-rad-body">${recurse(bodyArg.content)}</span></span>`
                );
                i = bodyArg.nextPos;
                continue;
              }
            }

            if (cmd === "lim") {
              while (cursor < input.length && input[cursor] === " ") cursor++;
              let underContent = "";
              if (input[cursor] === "_") {
                const limArg = readBracedArg(input, cursor + 1);
                if (limArg) {
                  underContent = limArg.content;
                  cursor = limArg.nextPos;
                }
              }
              if (underContent) {
                out += stash(
                  `<span class="math-limlow"><span class="math-lim-base">lim</span><span class="math-lim-under">${recurse(underContent)}</span></span>`
                );
              } else {
                out += stash(`<span class="math-fn">lim</span>`);
              }
              i = cursor;
              continue;
            }

            if (cmd === "sum" || cmd === "prod" || cmd === "int" || cmd === "iint" || cmd === "iiint" || cmd === "oint") {
              const opMap = { sum: "∑", prod: "∏", int: "∫", iint: "∬", iiint: "∭", oint: "∮" };
              const sym = opMap[cmd];
              let subContent = "";
              let supContent = "";
              for (let k = 0; k < 2; k++) {
                while (cursor < input.length && input[cursor] === " ") cursor++;
                if (input[cursor] === "_") {
                  const a = readBracedArg(input, cursor + 1);
                  if (a) {
                    subContent = a.content;
                    cursor = a.nextPos;
                  }
                } else if (input[cursor] === "^") {
                  const a = readBracedArg(input, cursor + 1);
                  if (a) {
                    supContent = a.content;
                    cursor = a.nextPos;
                  }
                }
              }
              const isInt = cmd.includes("int");
              if (!subContent && !supContent) {
                out += stash(`<span class="math-big-op">${sym}</span>`);
              } else if (isInt) {
                out += stash(
                  `<span class="math-int"><span class="math-int-op-wrap"><span class="math-int-sym">${sym}</span><span class="math-int-limits"><span class="math-nary-sup">${recurse(supContent)}</span><span class="math-nary-sub">${recurse(subContent)}</span></span></span></span>`
                );
              } else {
                out += stash(
                  `<span class="math-nary"><span class="math-nary-stack">${supContent ? `<span class="math-nary-sup">${recurse(supContent)}</span>` : ""}<span class="math-nary-op">${sym}</span>${subContent ? `<span class="math-nary-sub">${recurse(subContent)}</span>` : ""}</span></span>`
                );
              }
              i = cursor;
              continue;
            }

            if (Object.prototype.hasOwnProperty.call(LATEX_SYMBOLS_MAP, cmd)) {
              out += LATEX_SYMBOLS_MAP[cmd];
              i = cursor;
              continue;
            }
            if (DISPLAY_UPRIGHT_FNS.has(cmd)) {
              out += stash(`<span class="math-fn">${escapeHtml(cmd)}</span>`);
              i = cursor;
              continue;
            }
          }
        }
        out += input[i];
        i++;
      }
      return out;
    };

    s = parseLatexStructures(s);

    // 2. Латинские названия греческих букв в ASCII-формулах (например alpha*x, |beta|*x)
    s = s.replace(
      /(^|[(*+\-/=^_|,\s])(alpha|beta|gamma|delta|epsilon|theta|lambda|mu|pi|rho|sigma|tau|phi|psi|omega|infty)(?=[)*+\-/=^_|,\s]|$)/gi,
      (full, pre, name) => {
        const mapped = ASCII_GREEK_MAP[name.toLowerCase()];
        return mapped ? `${pre}${mapped}` : full;
      }
    );

    // 3. Также поддержка lim_(n->∞) и ∑_(n=0)^(+∞) в текстовом виде
    s = s.replace(/\blim_\{([^}]+)\}|\blim_\(([^()]+)\)/g, (_, b1, b2) =>
      stash(
        `<span class="math-limlow"><span class="math-lim-base">lim</span><span class="math-lim-under">${recurse(b1 || b2)}</span></span>`
      )
    );

    // 4. Аккуратная замена * в тесных произведениях типа alpha*x, |beta|*x, k*x
    s = s.replace(/([α-ωΑ-Ω|])\s*\*\s*([a-zA-Z])\b/g, "$1$2");

    // 5. Нижние индексы: _{...}, _(...), _токен (включая русские индексы типа y_общ, x_макс, C_1)
    s = s.replace(/_\{([^}]+)\}/g, (_, sub) => stash(`<sub>${recurse(sub)}</sub>`));
    s = s.replace(/_\(([^()]+)\)/g, (_, sub) => stash(`<sub>${recurse(sub)}</sub>`));
    s = s.replace(
      /([A-Za-zА-Яа-яЁёα-ωΑ-Ω0-9\uE001])_([A-Za-zА-Яа-яЁё0-9+\-]{1,10})/g,
      (_, base, sub) => {
        const isCyrillicSub = /[А-Яа-яЁё]/.test(sub);
        const subInner = isCyrillicSub ? escapeHtml(sub) : recurse(sub);
        return `${base}${stash(`<sub>${subInner}</sub>`)}`;
      }
    );

    // Убираем * между индексом и переменной в показателях типа k_1*x -> k_1 x
    s = s.replace(/(\uE000\d+\uE001|\b[a-zA-Z])\s*\*\s*([xXyYtTnN])\b/g, "$1$2");

    // 6. Верхние индексы / степени: ^{...}, ^(...) (2 прохода для вложенных скобок), ^токен
    s = s.replace(/\^\{([^}]+)\}/g, (_, sup) => stash(`<sup>${recurse(sup)}</sup>`));
    for (let pass = 0; pass < 2; pass++) {
      s = s.replace(/\^\(([^()]+)\)/g, (_, sup) => stash(`<sup>${recurse(sup)}</sup>`));
    }
    s = s.replace(
      /([A-Za-z0-9α-ωΑ-Ω)|\uE001])\^([+\-]?[A-Za-z0-9α-ω∞′']{1,7})/g,
      (_, base, sup) => `${base}${stash(`<sup>${recurse(sup)}</sup>`)}`
    );

    // 7. Оставшиеся знаки умножения * между математическими операндами (включая n! * (n+1)) -> ·
    s = s.replace(/([A-Za-z0-9α-ωΑ-Ω)!\]'\u2032\uE001])\s*\*\s*([(\[|A-Za-z0-9α-ωΑ-Ω\uE000])/g, "$1 · $2");

    // 8. Парные переменные с цифрой без подчёркивания при сравнении (например k1 != k2, x1 = x2)
    s = s.replace(
      /\b([A-Za-zα-ω])(\d)\s*(!=|<=|>=|[=≠<>≤≥])\s*\1(\d)\b/g,
      (_, v, d1, op, d2) => `${v}${stash(`<sub>${d1}</sub>`)} ${op} ${v}${stash(`<sub>${d2}</sub>`)}`
    );

    // 9. Форматируем атомарные куски между stashed-блоками
    const parts = s.split(/(\uE000\d+\uE001)/g);
    const formatted = parts
      .map((part) => (/^\uE000\d+\uE001$/.test(part) ? part : formatMathAtomicRun(part)))
      .join("");

    return isRootCall ? unstashAll(formatted) : formatted;
  }

  const QUICK_PLAIN_MATH_RE =
    /\\(?:frac|dfrac|tfrac|sum|prod|int|iint|iiint|oint|lim|sqrt|alpha|beta|gamma|delta|epsilon|theta|lambda|mu|pi|rho|sigma|tau|phi|psi|omega|infty|to|rightarrow|Rightarrow|neq|ne|leq|le|geq|ge|pm|cdot|times|partial|nabla)|\$[^$\n]+\$|[_^]|!=|<=|>=|=>|->|\b[A-Za-zα-ω]\d\s*(?:!=|[=≠<>≤≥])\s*[A-Za-zα-ω]\d\b|(?:[A-Za-z0-9)]\s*\*\s*[A-Za-z0-9(|])/;

  function beautifyPlainTextNodeToHtml(rawText) {
    if (!rawText || !QUICK_PLAIN_MATH_RE.test(rawText)) {
      return null;
    }

    // Если вся строка — чисто математическое уравнение (например вариант ответа в БЛИЦ: "y_общ = e^(alpha*x) * ...")
    const trimmed = rawText.trim();
    const cyrillicWords = (trimmed.match(/[А-Яа-яЁё]{4,}/g) || []).filter(
      (w) => !/^(общ|част|одн|неодн|макс|мин|конст)$/i.test(w)
    );
    if (cyrillicWords.length === 0 && /[=≠<>≤≥^_*\\∑∏∫√]/.test(trimmed)) {
      const clean = trimmed.replace(/^\$(.+)\$$/, "$1");
      return `<span class="math-expr">${typesetMathFragment(clean)}</span>`;
    }

    // Иначе текст смешанный (русский вопрос + встроенные формулы типа "D > 0 и корнях k1 != k2?" или "$...$")
    let work = rawText;
    const chunks = [];
    const saveChunk = (html) => {
      const idx = chunks.length;
      chunks.push(html);
      return `\uE010${idx}\uE011`;
    };

    // Явные блоки $...$ или \(...\)
    work = work.replace(/\$([^$\n]{1,220})\$/g, (_, expr) =>
      saveChunk(`<span class="math-expr">${typesetMathFragment(expr)}</span>`)
    );
    work = work.replace(/\\\((.+?)\\\)/g, (_, expr) =>
      saveChunk(`<span class="math-expr">${typesetMathFragment(expr)}</span>`)
    );

    // Парные сравнения вида k1 != k2, x1 = x2, D > 0, D = 0, D < 0
    work = work.replace(
      /\b([A-Za-zα-ω])(\d)\s*(!=|<=|>=|[=≠<>≤≥])\s*\1(\d)\b/g,
      (m) => saveChunk(`<span class="math-expr">${typesetMathFragment(m)}</span>`)
    );
    work = work.replace(
      /\b([A-Za-z])\s*(!=|<=|>=|[=≠<>≤≥])\s*([+\-]?\d+)\b/g,
      (m) => saveChunk(`<span class="math-expr">${typesetMathFragment(m)}</span>`)
    );

    // Встроенные LaTeX-формулы и выражения с _ или ^ в смешанном тексте
    work = work.replace(
      /(?:\\(?:frac|dfrac|sum|prod|int|oint|lim|sqrt)\b[^\s,;?!А-Яа-яЁё]*(?:\s*\{[^}]*\})*|[A-Za-zα-ωΑ-Ω0-9()|]+(?:[_^](?:\{[^}]+\}|\([^()]+\)|[A-Za-zА-Яа-яЁё0-9+\-]+))+(?:\s*[=+\-*/·]\s*[A-Za-zα-ωΑ-Ω0-9()|_^+\-*/]+)*)/g,
      (m) => saveChunk(`<span class="math-expr">${typesetMathFragment(m)}</span>`)
    );

    // Оставшиеся текстовые операторы !=, <=, >=, ->, =>
    work = work
      .replace(/!=/g, "≠")
      .replace(/<=/g, "≤")
      .replace(/>=/g, "≥")
      .replace(/=>/g, "⇒")
      .replace(/->/g, "→");

    const escaped = escapeHtml(work);
    return escaped.replace(/\uE010(\d+)\uE011/g, (_, idx) => chunks[Number(idx)] || "");
  }

  function upgradeLegacyMathExprDom(mathEl, doc) {
    // 1. Апгрейд старых плоских конструкций lim<sub>...</sub>, ∑<sub>...</sub><sup>...</sup>, ∫<sub>...</sub><sup>...</sup>
    const upgradeContainerChildren = (container) => {
      if (!container || !container.childNodes) return;
      const kids = Array.from(container.childNodes);
      for (let i = 0; i < kids.length; i++) {
        const cur = kids[i];
        if (cur.nodeType === 1) {
          const cls = cur.className || "";
          if (
            !cls.includes("math-limlow") &&
            !cls.includes("math-nary-stack") &&
            !cls.includes("math-int-op-wrap")
          ) {
            upgradeContainerChildren(cur);
          }
        }
      }

      // Проходим повторно по актуальным childNodes для склейки оператора с соседними sub/sup
      for (let i = 0; i < container.childNodes.length; i++) {
        const node = container.childNodes[i];
        const next = container.childNodes[i + 1];
        if (!next || next.nodeType !== 1) continue;
        const nextTag = next.tagName.toUpperCase();
        if (nextTag !== "SUB" && nextTag !== "SUP") continue;

        // Случай A: текстовый узел или .math-fn оканчивается на lim / max / min перед <sub>
        if (nextTag === "SUB") {
          let limWord = "";
          if (node.nodeType === 3) {
            const m = (node.nodeValue || "").match(/(.*?)(\b(?:lim|max|min))\s*$/);
            if (m) {
              limWord = m[2];
              node.nodeValue = m[1];
            }
          } else if (
            node.nodeType === 1 &&
            (node.className || "").includes("math-fn") &&
            /^(lim|max|min)$/.test((node.textContent || "").trim())
          ) {
            limWord = (node.textContent || "").trim();
          }

          if (limWord) {
            const wrap = doc.createElement("span");
            wrap.className = "math-limlow";
            wrap.innerHTML = `<span class="math-lim-base">${escapeHtml(limWord)}</span><span class="math-lim-under">${next.innerHTML}</span>`;
            container.replaceChild(wrap, next);
            if (node.nodeType === 1 && limWord) {
              container.removeChild(node);
              i--;
            }
            continue;
          }
        }

        // Случай B: текстовый узел оканчивается на ∑, ∏, ⋃, ⋂, ∫, ∬, ∭, ∮ перед <sub> / <sup>
        if (node.nodeType === 3) {
          const opMatch = (node.nodeValue || "").match(/([\s\S]*?)([∑∏⋃⋂∫∬∭∮])\s*$/);
          if (opMatch) {
            const prefix = opMatch[1];
            const sym = opMatch[2];
            let subHtml = "";
            let supHtml = "";
            const afterNext = container.childNodes[i + 2];

            if (nextTag === "SUB") {
              subHtml = next.innerHTML;
              if (afterNext && afterNext.nodeType === 1 && afterNext.tagName.toUpperCase() === "SUP") {
                supHtml = afterNext.innerHTML;
                container.removeChild(afterNext);
              }
            } else if (nextTag === "SUP") {
              supHtml = next.innerHTML;
              if (afterNext && afterNext.nodeType === 1 && afterNext.tagName.toUpperCase() === "SUB") {
                subHtml = afterNext.innerHTML;
                container.removeChild(afterNext);
              }
            }

            node.nodeValue = prefix;
            const isInt = /^[∫∬∭∮]/.test(sym);
            const wrap = doc.createElement("span");
            if (isInt) {
              wrap.className = "math-int";
              wrap.innerHTML = `<span class="math-int-op-wrap"><span class="math-int-sym">${sym}</span><span class="math-int-limits"><span class="math-nary-sup">${supHtml}</span><span class="math-nary-sub">${subHtml}</span></span></span>`;
            } else {
              wrap.className = "math-nary";
              wrap.innerHTML = `<span class="math-nary-stack">${supHtml ? `<span class="math-nary-sup">${supHtml}</span>` : ""}<span class="math-nary-op">${sym}</span>${subHtml ? `<span class="math-nary-sub">${subHtml}</span>` : ""}</span>`;
            }
            container.replaceChild(wrap, next);
          }
        }
      }
    };

    upgradeContainerChildren(mathEl);

    // 2. Форматируем необработанные текстовые узлы внутри .math-expr (курсив переменных Word, отступы =, +, −, крупные ∫)
    const SKIP_PARENT_CLASSES = [
      "math-fn",
      "math-var",
      "math-rel",
      "math-bin",
      "math-lim-base",
      "math-nary-op",
      "math-int-sym",
      "math-big-op",
      "math-rad-sym",
      "math-delim-ch",
      "math-eqarr-brace"
    ];

    const walkTextNodes = (parent) => {
      if (!parent || !parent.childNodes) return;
      const parentCls = parent.nodeType === 1 ? parent.className || "" : "";
      if (SKIP_PARENT_CLASSES.some((c) => parentCls.includes(c))) return;

      const snapshot = Array.from(parent.childNodes);
      for (const ch of snapshot) {
        if (ch.nodeType === 3) {
          const val = ch.nodeValue || "";
          if (!val.trim()) continue;
          const formatted = formatMathAtomicRun(val);
          if (formatted && formatted !== escapeHtml(val)) {
            const temp = doc.createElement("span");
            temp.innerHTML = formatted;
            while (temp.firstChild) {
              parent.insertBefore(temp.firstChild, ch);
            }
            parent.removeChild(ch);
          }
        } else if (ch.nodeType === 1) {
          walkTextNodes(ch);
        }
      }
    };

    walkTextNodes(mathEl);
  }

  function upgradeAndBeautifyMathHtml(sanitizedHtml) {
    if (!sanitizedHtml || typeof sanitizedHtml !== "string") return "";
    const parser = new DOMParser();
    const doc = parser.parseFromString(`<div>${sanitizedHtml}</div>`, "text/html");
    const root = doc.body.firstChild;

    // Шаг 1: Апгрейдим существующие .math-expr (из DOCX или конструктора)
    root.querySelectorAll(".math-expr").forEach((mathEl) => {
      upgradeLegacyMathExprDom(mathEl, doc);
    });

    // Шаг 2: Авто-верстка LaTeX и текстовых формул ИИ (y_общ = e^(alpha*x)..., k1 != k2) вне .math-expr и <code>
    const walkPlainNodes = (parent) => {
      if (!parent || !parent.childNodes) return;
      if (parent.nodeType === 1) {
        const tag = parent.tagName.toUpperCase();
        const cls = parent.className || "";
        if (tag === "CODE" || tag === "PRE" || cls.includes("math-expr")) return;
      }
      const snapshot = Array.from(parent.childNodes);
      for (const ch of snapshot) {
        if (ch.nodeType === 3) {
          const upgradedHtml = beautifyPlainTextNodeToHtml(ch.nodeValue || "");
          if (upgradedHtml !== null) {
            const temp = doc.createElement("span");
            temp.innerHTML = upgradedHtml;
            while (temp.firstChild) {
              parent.insertBefore(temp.firstChild, ch);
            }
            parent.removeChild(ch);
          }
        } else if (ch.nodeType === 1) {
          walkPlainNodes(ch);
        }
      }
    };

    walkPlainNodes(root);
    return root.innerHTML;
  }

  /**
   * Преобразует объект/строку в готовый безопасный HTML для показа
   * с автоматическим рендерингом формул в стиле Microsoft Word.
   */
  function toDisplayHtml(htmlValue, plainFallback, legacyImages = []) {
    let base = "";
    if (htmlValue && typeof htmlValue === "string" && htmlValue.trim()) {
      base = sanitizeRichHtml(htmlValue);
    } else if (plainFallback) {
      base = escapeHtml(plainFallback).replace(/\n/g, "<br>");
    }

    base = upgradeAndBeautifyMathHtml(base);

    // Если есть старый массив images, которых ещё нет внутри htmlValue — аккуратно добавим их
    if (Array.isArray(legacyImages) && legacyImages.length > 0) {
      const missingImgs = legacyImages.filter((src) => src && !base.includes(src.slice(0, 64)));
      if (missingImgs.length > 0) {
        const imgsHtml = missingImgs
          .map((src) => `<img src="${src}" class="inline-rich-img js-zoomable-img" alt="Изображение" />`)
          .join("");
        base = base ? `${base}<div class="question-images">${imgsHtml}</div>` : imgsHtml;
      }
    }
    return base;
  }

  /**
   * Извлекает из Rich HTML:
   * 1) Чистый читаемый текст (с сохранением структуры формул Word: дробей, пределов, сумм, интегралов, переносов строк)
   * 2) Массив всех встроенных Base64 изображений (в порядке их следования в тексте!)
   */
  function extractTextAndImagesFromHtml(htmlString) {
    if (!htmlString) return { text: "", images: [] };
    const parser = new DOMParser();
    const doc = parser.parseFromString(`<div>${htmlString}</div>`, "text/html");
    const root = doc.body.firstChild;
    const images = [];

    const cleanPlaceholder = (s) => String(s || "").replace(/□/g, "").replace(/\u200B/g, "").trim();

    function walkChildren(el) {
      if (!el || !el.childNodes) return "";
      let s = "";
      for (let i = 0; i < el.childNodes.length; i++) {
        s += walk(el.childNodes[i]);
      }
      return s;
    }

    function walk(node) {
      if (node.nodeType === 3) return (node.nodeValue || "").replace(/\u200B/g, "");
      if (node.nodeType !== 1) return "";
      const tag = node.tagName.toUpperCase();
      if (tag === "IMG") {
        const src = node.getAttribute("src") || "";
        if (src.startsWith("data:image/")) {
          images.push(src);
          return ` [Изображение ${images.length}] `;
        }
        return "";
      }
      if (tag === "BR") return "\n";

      const cls = node.className || "";

      if (cls.includes("math-frac")) {
        const num = cleanPlaceholder(walkChildren(node.querySelector(".math-frac-num")));
        const den = cleanPlaceholder(walkChildren(node.querySelector(".math-frac-den")));
        return `(${num})/(${den})`;
      }

      if (cls.includes("math-limlow")) {
        const base = cleanPlaceholder(walkChildren(node.querySelector(".math-lim-base"))) || "lim";
        const under = cleanPlaceholder(walkChildren(node.querySelector(".math-lim-under")));
        return under ? `${base}_(${under}) ` : `${base} `;
      }

      if (cls.includes("math-nary") && !cls.includes("math-nary-")) {
        const opEl = node.querySelector(".math-nary-op, .math-big-op");
        const op = opEl ? opEl.textContent.trim() : "∑";
        const sup = cleanPlaceholder(walkChildren(node.querySelector(".math-nary-sup")));
        const sub = cleanPlaceholder(walkChildren(node.querySelector(".math-nary-sub")));
        const body = cleanPlaceholder(walkChildren(node.querySelector(".math-nary-body")));
        return `${op}${sub ? `_(${sub})` : ""}${sup ? `^(${sup})` : ""}${body ? `(${body})` : ""}`;
      }

      if (cls.includes("math-int") && !cls.includes("math-int-")) {
        const opEl = node.querySelector(".math-int-sym");
        const op = opEl ? opEl.textContent.trim() : "∫";
        const sup = cleanPlaceholder(walkChildren(node.querySelector(".math-nary-sup")));
        const sub = cleanPlaceholder(walkChildren(node.querySelector(".math-nary-sub")));
        const body = cleanPlaceholder(walkChildren(node.querySelector(".math-nary-body")));
        return `${op}${sub ? `_(${sub})` : ""}${sup ? `^(${sup})` : ""}${body ? `(${body})` : ""}`;
      }

      if (cls.includes("math-rad") && !cls.includes("math-rad-")) {
        const deg = cleanPlaceholder(walkChildren(node.querySelector(".math-rad-deg")));
        const body = cleanPlaceholder(walkChildren(node.querySelector(".math-rad-body")));
        return deg ? `root(${deg}, ${body})` : `√(${body})`;
      }

      if (cls.includes("math-subsup")) {
        const base = cleanPlaceholder(walkChildren(node.querySelector(".math-base")));
        const sub = cleanPlaceholder(walkChildren(node.querySelector(".math-sub")));
        const sup = cleanPlaceholder(walkChildren(node.querySelector(".math-sup")));
        return `${base}${sub ? `_(${sub})` : ""}${sup ? `^(${sup})` : ""}`;
      }

      if (cls.includes("math-eqarr") && !cls.includes("math-eqarr-")) {
        const rows = Array.from(node.querySelectorAll(".math-eqarr-row")).map((r) =>
          cleanPlaceholder(walkChildren(r))
        );
        return `{ ${rows.join("; ")} }`;
      }

      if (cls.includes("math-matrix-wrap")) {
        const rows = Array.from(node.querySelectorAll(".math-matrix-row")).map((r) =>
          Array.from(r.querySelectorAll(".math-matrix-cell"))
            .map((c) => cleanPlaceholder(walkChildren(c)))
            .join(", ")
        );
        return `[ ${rows.join("; ")} ]`;
      }

      const inner = walkChildren(node);
      if (tag === "SUP" && inner.trim()) return `^(${inner.trim()})`;
      if (tag === "SUB" && inner.trim()) return `_(${inner.trim()})`;
      if (["P", "DIV", "LI"].includes(tag)) return `${inner}\n`;
      return inner;
    }

    const rawText = walk(root)
      .replace(/\u00A0/g, " ")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();

    return { text: rawText, images };
  }

  function compressImageFileToDataUrl(fileOrBlob, maxDim = 1150, quality = 0.82) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Не удалось прочитать изображение из буфера."));
      reader.onload = () => {
        const rawUrl = reader.result;
        if (typeof Image === "undefined") return resolve(rawUrl);
        const img = new Image();
        img.onload = () => {
          try {
            let { width, height } = img;
            if (width <= maxDim && height <= maxDim && rawUrl.length < 180000) {
              return resolve(rawUrl);
            }
            if (width > maxDim || height > maxDim) {
              const ratio = Math.min(maxDim / width, maxDim / height);
              width = Math.round(width * ratio);
              height = Math.round(height * ratio);
            }
            const canvas = document.createElement("canvas");
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext("2d");
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, width, height);
            ctx.drawImage(img, 0, 0, width, height);
            const out = canvas.toDataURL("image/jpeg", quality);
            resolve(out.length < rawUrl.length ? out : rawUrl);
          } catch (_) {
            resolve(rawUrl);
          }
        };
        img.onerror = () => resolve(rawUrl);
        img.src = rawUrl;
      };
      reader.readAsDataURL(fileOrBlob);
    });
  }

  // ==================== ПАЛИТРА МАТЕМАТИЧЕСКИХ СИМВОЛОВ (ВСПЛЫВАЮЩАЯ С ПОИСКОМ) ====================

  let palettePopupEl = null;
  let activeEditorEl = null;
  let savedSelectionRange = null;
  let currentMathCategory = "word";
  let currentMathQuery = "";

  function selectMathSlotNode(slotEl) {
    if (!slotEl) return;
    const range = document.createRange();
    range.selectNodeContents(slotEl);
    const sel = window.getSelection();
    if (sel) {
      sel.removeAllRanges();
      sel.addRange(range);
      savedSelectionRange = range.cloneRange();
    }
  }

  function saveCurrentSelection(editorEl) {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      const range = sel.getRangeAt(0);
      if (editorEl.contains(range.commonAncestorContainer)) {
        savedSelectionRange = range.cloneRange();
      }
    }
  }

  function restoreSelectionAndInsertHtml(editorEl, htmlSnippet, autoFocusFirstMathSlot = false) {
    if (!editorEl) return;
    editorEl.focus();
    const sel = window.getSelection();
    if (savedSelectionRange && editorEl.contains(savedSelectionRange.commonAncestorContainer)) {
      sel.removeAllRanges();
      sel.addRange(savedSelectionRange);
    }

    let insertedNodes = [];
    if (sel && sel.rangeCount > 0 && editorEl.contains(sel.getRangeAt(0).commonAncestorContainer)) {
      const range = sel.getRangeAt(0);
      range.deleteContents();
      const temp = document.createElement("div");
      temp.innerHTML = htmlSnippet;
      const frag = document.createDocumentFragment();
      let lastNode = null;
      while (temp.firstChild) {
        const n = temp.firstChild;
        insertedNodes.push(n);
        lastNode = frag.appendChild(n);
      }
      range.insertNode(frag);

      if (autoFocusFirstMathSlot) {
        for (const n of insertedNodes) {
          if (n.nodeType === 1) {
            const firstSlot = n.classList?.contains("math-slot") ? n : n.querySelector?.(".math-slot");
            if (firstSlot) {
              selectMathSlotNode(firstSlot);
              editorEl.dispatchEvent(new Event("input", { bubbles: true }));
              return;
            }
          }
        }
      }

      if (lastNode) {
        const after = document.createRange();
        after.setStartAfter(lastNode);
        after.collapse(true);
        sel.removeAllRanges();
        sel.addRange(after);
        savedSelectionRange = after.cloneRange();
      }
    } else {
      editorEl.insertAdjacentHTML("beforeend", htmlSnippet);
    }

    editorEl.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function ensureMathPaletteModal() {
    if (palettePopupEl) return palettePopupEl;
    palettePopupEl = document.createElement("div");
    palettePopupEl.className = "math-palette-popup hidden";
    palettePopupEl.id = "globalMathPalette";
    palettePopupEl.innerHTML = `
      <div class="math-palette-header">
        <strong>∑ Конструктор формул Word и символы</strong>
        <button type="button" class="math-palette-close" id="closeMathPaletteBtn" title="Закрыть">✕</button>
      </div>
      <div class="math-palette-search-row">
        <input
          type="search"
          id="mathPaletteSearchInput"
          class="input-control"
          placeholder="🔍 Поиск: сумма, предел, дробь, интеграл, корень, альфа, вектор..."
        />
      </div>
      <div class="math-palette-cats" id="mathPaletteCats"></div>
      <div id="mathPaletteTemplatesWrap"></div>
      <div class="math-palette-grid" id="mathPaletteGrid"></div>
      <div class="math-palette-hint">
        💡 В формулах Word кликайте по пунктирным окошкам <b>□</b> (или переключайтесь клавишей <b>Tab</b>), чтобы вписать верхний/нижний предел!
      </div>
    `;
    document.body.appendChild(palettePopupEl);

    // Не даём клику по кнопкам палитры сбрасывать фокус с поля ввода
    palettePopupEl.addEventListener("mousedown", (e) => {
      if (e.target.tagName !== "INPUT") {
        e.preventDefault();
      }
    });

    document.getElementById("closeMathPaletteBtn")?.addEventListener("click", () => {
      closeMathPalette();
    });

    document.getElementById("mathPaletteSearchInput")?.addEventListener("input", (e) => {
      currentMathQuery = e.target.value;
      renderMathPaletteItems();
    });

    document.addEventListener("mousedown", (e) => {
      if (
        palettePopupEl &&
        !palettePopupEl.classList.contains("hidden") &&
        !palettePopupEl.contains(e.target) &&
        !e.target.closest(".js-rich-math-btn")
      ) {
        closeMathPalette();
      }
    });

    return palettePopupEl;
  }

  function renderMathPaletteItems() {
    const catsEl = document.getElementById("mathPaletteCats");
    const tplWrapEl = document.getElementById("mathPaletteTemplatesWrap");
    const gridEl = document.getElementById("mathPaletteGrid");
    if (!catsEl || !gridEl || !tplWrapEl) return;

    catsEl.innerHTML = MATH_CATEGORIES.map(
      (c) =>
        `<button type="button" class="math-cat-btn ${currentMathCategory === c.id ? "active" : ""}" data-cat="${c.id}">${escapeHtml(c.label)}</button>`
    ).join("");

    catsEl.querySelectorAll(".math-cat-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        currentMathCategory = btn.getAttribute("data-cat");
        renderMathPaletteItems();
      });
    });

    const q = currentMathQuery.trim().toLowerCase();

    // 1. Шаблоны формул как в Microsoft Word (∑ с верхним и нижним пределом, lim, дробь, интеграл, корень, матрица)
    const showTemplates = currentMathCategory === "word" || Boolean(q);
    const matchedTemplates = showTemplates
      ? MATH_TEMPLATES.filter((t) => {
          if (!q) return true;
          return t.label.toLowerCase().includes(q) || t.keywords.toLowerCase().includes(q);
        })
      : [];

    if (matchedTemplates.length > 0) {
      tplWrapEl.innerHTML = `
        <div class="math-tpl-grid ${currentMathCategory === "word" && !q ? "full" : "compact"}">
          ${matchedTemplates
            .map(
              (t) => `
              <button
                type="button"
                class="math-tpl-card"
                data-tpl-id="${escapeHtml(t.id)}"
                title="${escapeHtml(t.label)}"
              >
                <span class="math-tpl-preview">${t.previewHtml}</span>
                <span class="math-tpl-label">${escapeHtml(t.label)}</span>
              </button>
            `
            )
            .join("")}
        </div>
      `;

      tplWrapEl.querySelectorAll(".math-tpl-card").forEach((btn) => {
        btn.addEventListener("click", () => {
          const tplId = btn.getAttribute("data-tpl-id");
          const tpl = MATH_TEMPLATES.find((x) => x.id === tplId);
          if (!tpl || !activeEditorEl) return;

          if (activeEditorEl.tagName === "INPUT" || activeEditorEl.tagName === "TEXTAREA") {
            const ins = tpl.insertText;
            const start = activeEditorEl.selectionStart ?? activeEditorEl.value.length;
            const end = activeEditorEl.selectionEnd ?? activeEditorEl.value.length;
            activeEditorEl.value =
              activeEditorEl.value.slice(0, start) + ins + activeEditorEl.value.slice(end);
            activeEditorEl.focus();
            activeEditorEl.setSelectionRange(start + ins.length, start + ins.length);
            activeEditorEl.dispatchEvent(new Event("input", { bubbles: true }));
          } else {
            restoreSelectionAndInsertHtml(activeEditorEl, tpl.insertHtml, true);
          }
          closeMathPalette();
        });
      });
    } else {
      tplWrapEl.innerHTML = "";
    }

    // 2. Сетка одиночных символов (если выбран таб «word» без поиска — скрываем одиночные символы, чтобы конструктор был просторным)
    if (currentMathCategory === "word" && !q) {
      gridEl.innerHTML = "";
      gridEl.style.display = "none";
      return;
    }

    gridEl.style.display = "";
    const filtered = MATH_SYMBOLS.filter((item) => {
      if (currentMathCategory !== "all" && currentMathCategory !== "word" && item.cat !== currentMathCategory && !q) {
        return false;
      }
      if (!q) return true;
      return item.name.toLowerCase().includes(q) || item.sym.toLowerCase().includes(q);
    });

    if (!filtered.length) {
      gridEl.innerHTML = matchedTemplates.length
        ? ""
        : `<div class="muted-text" style="grid-column: 1 / -1; padding: 10px;">Формулы и символы по запросу не найдены.</div>`;
      return;
    }

    gridEl.innerHTML = filtered
      .map(
        (item) => `
        <button
          type="button"
          class="math-sym-btn ${item.wide ? "wide" : ""}"
          data-sym="${escapeHtml(item.sym)}"
          title="${escapeHtml(item.name)}"
        >${escapeHtml(item.sym)}</button>
      `
      )
      .join("");

    gridEl.querySelectorAll(".math-sym-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sym = btn.getAttribute("data-sym") || "";
        if (activeEditorEl) {
          if (activeEditorEl.tagName === "INPUT" || activeEditorEl.tagName === "TEXTAREA") {
            const start = activeEditorEl.selectionStart ?? activeEditorEl.value.length;
            const end = activeEditorEl.selectionEnd ?? activeEditorEl.value.length;
            activeEditorEl.value =
              activeEditorEl.value.slice(0, start) + sym + activeEditorEl.value.slice(end);
            activeEditorEl.focus();
            activeEditorEl.setSelectionRange(start + sym.length, start + sym.length);
            activeEditorEl.dispatchEvent(new Event("input", { bubbles: true }));
          } else {
            restoreSelectionAndInsertHtml(activeEditorEl, escapeHtml(sym));
          }
        }
      });
    });
  }

  function openMathPalette(anchorBtn, targetEditorEl) {
    activeEditorEl = targetEditorEl;
    if (targetEditorEl && targetEditorEl.isContentEditable) {
      saveCurrentSelection(targetEditorEl);
    }
    const popup = ensureMathPaletteModal();
    popup.classList.remove("hidden");
    renderMathPaletteItems();

    const rect = anchorBtn.getBoundingClientRect();
    const popupWidth = Math.min(460, window.innerWidth - 24);
    let left = rect.left + window.scrollX;
    if (left + popupWidth > window.innerWidth - 12) {
      left = Math.max(12, window.innerWidth - popupWidth - 12);
    }
    let top = rect.bottom + window.scrollY + 8;
    popup.style.top = `${top}px`;
    popup.style.left = `${left}px`;
  }

  function closeMathPalette() {
    if (palettePopupEl) palettePopupEl.classList.add("hidden");
  }

  // ==================== РЕНДЕР И ПРИВЯЗКА RICH EDITOR ====================

  /**
   * Возвращает HTML-разметку визуального редактора:
   * - Панель инструментов: B, U, I, x², x₂, ∑ Мат. символы, 📷 Картинка (Ctrl+V)
   * - Поле ввода contenteditable с поддержкой вставки фото из буфера обмена прямо в текст
   */
  function renderRichEditorHtml({
    id,
    initialHtml = "",
    placeholder = "Введите текст... (можно вставлять картинки через Ctrl+V прямо между строк)",
    minHeight = 96,
    compact = false,
    allowImages = true,
    allowVoice = false,
    extraClass = "",
    dataAttrs = ""
  }) {
    const hasSpeechApi =
      typeof window !== "undefined" &&
      Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);

    return `
      <div class="rich-editor-wrap ${compact ? "compact" : ""}" data-editor-id="${escapeHtml(id)}">
        <div class="rich-toolbar">
          <button type="button" class="rich-tool-btn js-rich-cmd" data-cmd="bold" title="Жирный (Ctrl+B)"><b>B</b></button>
          <button type="button" class="rich-tool-btn js-rich-cmd" data-cmd="underline" title="Подчёркнутый (Ctrl+U)"><u>U</u></button>
          <button type="button" class="rich-tool-btn js-rich-cmd" data-cmd="italic" title="Курсив (Ctrl+I)"><i>I</i></button>
          <span class="rich-tool-sep"></span>
          <button type="button" class="rich-tool-btn js-rich-cmd" data-cmd="superscript" title="Верхний индекс / степень (x²)">x²</button>
          <button type="button" class="rich-tool-btn js-rich-cmd" data-cmd="subscript" title="Нижний индекс (x₂)">x₂</button>
          <button type="button" class="rich-tool-btn rich-tool-accent js-rich-math-btn" title="Конструктор формул Word (∑ с пределами, lim, дробь, интеграл) и символы">∑ Формулы</button>
          ${
            allowImages
              ? `
                <span class="rich-tool-sep"></span>
                <label class="rich-tool-btn js-rich-img-label" title="Вставить картинку/фото в место курсора (или нажмите Ctrl+V)">
                  📷 Картинка / Ctrl+V
                  <input type="file" accept="image/*" class="hidden js-rich-file-input" />
                </label>
              `
              : ""
          }
          ${
            allowVoice
              ? `
                <button type="button" class="rich-tool-btn js-rich-voice-btn" title="Надиктовать устный ответ голосом через микрофон">
                  🎙️ Голосом
                </button>
              `
              : ""
          }
        </div>
        <div
          id="${escapeHtml(id)}"
          class="rich-editable ${extraClass}"
          contenteditable="true"
          data-placeholder="${escapeHtml(placeholder)}"
          style="min-height:${Number(minHeight) || 96}px;"
          ${dataAttrs}
        >${initialHtml}</div>
      </div>
    `;
  }

  /**
   * Активирует все `.rich-editor-wrap` внутри переданного контейнера.
   * onChange(editorEl, sanitizedHtml, plainText, extractedImages) вызывается при каждом изменении.
   */
  function bindRichEditors(container, onChange) {
    if (!container) return;

    container.querySelectorAll(".rich-editor-wrap").forEach((wrap) => {
      if (wrap.dataset.bound === "1") return;
      wrap.dataset.bound = "1";

      const editable = wrap.querySelector(".rich-editable");
      if (!editable) return;

      const emitChange = () => {
        const cleanHtml = sanitizeRichHtml(editable.innerHTML);
        const { text, images } = extractTextAndImagesFromHtml(cleanHtml);
        if (typeof onChange === "function") {
          onChange(editable, cleanHtml, text, images);
        }
      };

      // Отслеживаем курсор для точной вставки символов и картинок
      ["keyup", "mouseup", "focus"].forEach((ev) => {
        editable.addEventListener(ev, () => saveCurrentSelection(editable));
      });

      editable.addEventListener("input", () => {
        saveCurrentSelection(editable);
        emitChange();
      });

      // Кнопки B, U, I, x², x₂
      wrap.querySelectorAll(".js-rich-cmd").forEach((btn) => {
        btn.addEventListener("mousedown", (e) => e.preventDefault());
        btn.addEventListener("click", () => {
          const cmd = btn.getAttribute("data-cmd");
          editable.focus();
          document.execCommand(cmd, false, null);
          saveCurrentSelection(editable);
          emitChange();
        });
      });

      // Кнопка математических символов ∑
      const mathBtn = wrap.querySelector(".js-rich-math-btn");
      mathBtn?.addEventListener("click", () => {
        openMathPalette(mathBtn, editable);
      });

      // Кнопка голосового ввода устного ответа (#4)
      const voiceBtn = wrap.querySelector(".js-rich-voice-btn");
      if (voiceBtn) {
        let recognition = null;
        let isRecording = false;

        voiceBtn.addEventListener("mousedown", (e) => e.preventDefault());
        voiceBtn.addEventListener("click", () => {
          const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
          if (!SpeechRec) {
            alert("Голосовая диктовка через микрофон поддерживается в Chrome, Edge и Safari (на опубликованном сайте по HTTPS). Также на телефоне можно нажать на значок микрофона на клавиатуре!");
            return;
          }

          if (isRecording && recognition) {
            recognition.stop();
            return;
          }

          recognition = new SpeechRec();
          recognition.lang = "ru-RU";
          recognition.continuous = true;
          recognition.interimResults = false;

          recognition.onstart = () => {
            isRecording = true;
            voiceBtn.classList.add("voice-recording");
            voiceBtn.innerHTML = "🔴 Слушаю... (стоп)";
          };

          recognition.onresult = (event) => {
            let transcript = "";
            for (let i = event.resultIndex; i < event.results.length; i++) {
              if (event.results[i].isFinal) {
                transcript += event.results[i][0].transcript + " ";
              }
            }
            if (transcript.trim()) {
              restoreSelectionAndInsertHtml(editable, escapeHtml(transcript));
              emitChange();
            }
          };

          recognition.onerror = () => {
            isRecording = false;
            voiceBtn.classList.remove("voice-recording");
            voiceBtn.innerHTML = "🎙️ Голосом";
          };

          recognition.onend = () => {
            isRecording = false;
            voiceBtn.classList.remove("voice-recording");
            voiceBtn.innerHTML = "🎙️ Голосом";
          };

          saveCurrentSelection(editable);
          recognition.start();
        });
      }

      // Кнопка выбора файла картинки
      const fileInput = wrap.querySelector(".js-rich-file-input");
      fileInput?.addEventListener("change", async (e) => {
        const files = Array.from(e.target.files || []);
        for (const f of files) {
          if (f.type.startsWith("image/")) {
            const dataUrl = await compressImageFileToDataUrl(f);
            restoreSelectionAndInsertHtml(
              editable,
              `<img src="${dataUrl}" class="inline-rich-img" alt="Изображение" />`
            );
          }
        }
        e.target.value = "";
        emitChange();
      });

      // Умная вставка Ctrl+V (картинки из буфера обмена + чистый форматированный текст)
      editable.addEventListener("paste", async (e) => {
        const clipboard = e.clipboardData;
        if (!clipboard) return;

        // 1. Проверяем наличие картинки в буфере обмена (скриншот, скопированное фото, схема)
        const imageItems = Array.from(clipboard.items || []).filter((it) =>
          it.type.startsWith("image/")
        );
        if (imageItems.length > 0) {
          e.preventDefault();
          saveCurrentSelection(editable);
          for (const item of imageItems) {
            const blob = item.getAsFile();
            if (blob) {
              const dataUrl = await compressImageFileToDataUrl(blob);
              restoreSelectionAndInsertHtml(
                editable,
                `<img src="${dataUrl}" class="inline-rich-img" alt="Изображение" />`
              );
            }
          }
          emitChange();
          return;
        }

        // 2. Вставка текста/HTML с безопасной очисткой лишних стилей Word
        const pastedHtml = clipboard.getData("text/html");
        const pastedText = clipboard.getData("text/plain");
        e.preventDefault();
        saveCurrentSelection(editable);
        if (pastedHtml && pastedHtml.trim()) {
          const clean = sanitizeRichHtml(pastedHtml);
          restoreSelectionAndInsertHtml(editable, clean);
        } else if (pastedText) {
          restoreSelectionAndInsertHtml(editable, escapeHtml(pastedText).replace(/\r?\n/g, "<br>"));
        }
        emitChange();
      });

      // Drag & Drop картинки прямо в текстовое поле в позицию под курсором
      editable.addEventListener("dragover", (e) => {
        if (e.dataTransfer?.types?.includes("Files")) {
          e.preventDefault();
          editable.classList.add("drag-target");
        }
      });
      editable.addEventListener("dragleave", () => {
        editable.classList.remove("drag-target");
      });
      editable.addEventListener("drop", async (e) => {
        editable.classList.remove("drag-target");
        const files = Array.from(e.dataTransfer?.files || []).filter((f) =>
          f.type.startsWith("image/")
        );
        if (!files.length) return;
        e.preventDefault();
        for (const f of files) {
          const dataUrl = await compressImageFileToDataUrl(f);
          restoreSelectionAndInsertHtml(
            editable,
            `<img src="${dataUrl}" class="inline-rich-img" alt="Изображение" />`
          );
        }
        emitChange();
      });

      // Авто-выделение окошка предела Word (□) по клику + выбор картинки
      editable.addEventListener("click", (e) => {
        if (e.target && e.target.tagName === "IMG") {
          const range = document.createRange();
          range.selectNode(e.target);
          const sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
          savedSelectionRange = range.cloneRange();
          return;
        }
        const slotEl = e.target?.closest?.(".math-slot");
        if (slotEl && editable.contains(slotEl)) {
          const txt = (slotEl.textContent || "").trim();
          if (txt === "□") {
            selectMathSlotNode(slotEl);
          }
        }
      });

      // Клавиша Tab внутри формулы Word переключает курсор между верхним/нижним пределом и выражением!
      editable.addEventListener("keydown", (e) => {
        if (e.key !== "Tab") return;
        const sel = window.getSelection();
        if (!sel || !sel.rangeCount) return;
        const anchorEl =
          sel.anchorNode?.nodeType === 1 ? sel.anchorNode : sel.anchorNode?.parentElement;
        const currentSlot = anchorEl?.closest?.(".math-slot");
        if (!currentSlot || !editable.contains(currentSlot)) return;

        const mathRoot = currentSlot.closest(".math-expr") || editable;
        const slots = Array.from(mathRoot.querySelectorAll(".math-slot"));
        const idx = slots.indexOf(currentSlot);
        if (idx === -1) return;

        e.preventDefault();
        const nextIdx = e.shiftKey ? idx - 1 : idx + 1;
        if (nextIdx >= 0 && nextIdx < slots.length) {
          selectMathSlotNode(slots[nextIdx]);
        } else if (!e.shiftKey && mathRoot !== editable) {
          // Выходим курсором сразу после формулы Word
          const after = document.createRange();
          after.setStartAfter(mathRoot);
          after.collapse(true);
          sel.removeAllRanges();
          sel.addRange(after);
          savedSelectionRange = after.cloneRange();
        }
      });
    });
  }

  /**
   * Вспомогательная кнопка «∑» для обычных однострочных <input> (например, вариантов ответа закрытого теста)
   */
  function attachMathButtonToInput(btnEl, inputEl) {
    if (!btnEl || !inputEl) return;
    btnEl.addEventListener("mousedown", (e) => e.preventDefault());
    btnEl.addEventListener("click", () => {
      openMathPalette(btnEl, inputEl);
    });
  }

  /**
   * Возвращает список всех картинок внутри Rich HTML [{ index, src }]
   */
  function listImagesInHtml(htmlString) {
    if (!htmlString) return [];
    const parser = new DOMParser();
    const doc = parser.parseFromString(`<div>${htmlString}</div>`, "text/html");
    const imgs = Array.from(doc.body.firstChild.querySelectorAll("img"));
    return imgs
      .map((img, index) => ({ index, src: img.getAttribute("src") || "" }))
      .filter((it) => it.src.startsWith("data:image/"));
  }

  /**
   * Удаляет картинку по её порядковому индексу из Rich HTML и возвращает обновлённый HTML + удалённый src
   */
  function removeImageAtIndexFromHtml(htmlString, targetImgIndex) {
    if (!htmlString) return { html: "", text: "", removedSrc: null };
    const parser = new DOMParser();
    const doc = parser.parseFromString(`<div>${htmlString}</div>`, "text/html");
    const root = doc.body.firstChild;
    const imgs = Array.from(root.querySelectorAll("img")).filter((img) =>
      (img.getAttribute("src") || "").startsWith("data:image/")
    );
    let removedSrc = null;
    if (imgs[targetImgIndex]) {
      removedSrc = imgs[targetImgIndex].getAttribute("src");
      const parent = imgs[targetImgIndex].parentNode;
      imgs[targetImgIndex].remove();
      // Если родительский div остался совсем пустым — убираем пустую обёртку
      if (parent && parent !== root && !parent.textContent.trim() && !parent.querySelector("img")) {
        parent.remove();
      }
    }
    const clean = sanitizeRichHtml(root.innerHTML);
    const { text } = extractTextAndImagesFromHtml(clean);
    return { html: clean, text, removedSrc };
  }

  /**
   * Добавляет картинку в начало или конец Rich HTML
   */
  function insertImageIntoHtml(htmlString, src, position = "end") {
    if (!src) {
      const clean = sanitizeRichHtml(htmlString || "");
      return { html: clean, text: extractTextAndImagesFromHtml(clean).text };
    }
    const imgTag = `<div><img src="${src}" class="inline-rich-img js-zoomable-img" alt="Изображение" /></div>`;
    const base = sanitizeRichHtml(htmlString || "");
    const combined = position === "start" ? `${imgTag}${base}` : `${base}${imgTag}`;
    const clean = sanitizeRichHtml(combined);
    const { text } = extractTextAndImagesFromHtml(clean);
    return { html: clean, text };
  }

  global.RichEditor = {
    sanitizeRichHtml,
    toDisplayHtml,
    extractTextAndImagesFromHtml,
    listImagesInHtml,
    removeImageAtIndexFromHtml,
    insertImageIntoHtml,
    compressImageFileToDataUrl,
    renderRichEditorHtml,
    bindRichEditors,
    openMathPalette,
    attachMathButtonToInput
  };
})(window);
