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

  const MATH_CATEGORIES = [
    { id: "all", label: "Все" },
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
      // Сохраняем безопасные классы для математических дробей из DOCX
      const cls = node.getAttribute("class") || "";
      const safeClasses = cls
        .split(/\s+/)
        .filter((c) => /^math-/.test(c))
        .join(" ");
      const clsAttr = safeClasses ? ` class="${safeClasses}"` : "";

      // Проверяем style на жирность/подчёркивание при вставке из браузера/Word
      const style = (node.getAttribute("style") || "").toLowerCase();
      let wrapped = `<${lower}${clsAttr}>${childrenHtml}</${lower}>`;
      if (tag === "SPAN") {
        let inner = childrenHtml;
        if (/font-weight\s*:\s*(bold|[6-9]00)/.test(style)) inner = `<b>${inner}</b>`;
        if (/text-decoration[^;]*underline/.test(style)) inner = `<u>${inner}</u>`;
        if (/font-style\s*:\s*italic/.test(style)) inner = `<i>${inner}</i>`;
        wrapped = safeClasses ? `<span${clsAttr}>${inner}</span>` : inner;
      }
      return wrapped;
    }

    let out = "";
    for (let i = 0; i < root.childNodes.length; i++) {
      out += cleanNode(root.childNodes[i]);
    }
    return out.trim();
  }

  /**
   * Преобразует объект/строку в готовый безопасный HTML для показа или редактирования
   * (с полной обратной совместимостью со старыми тестами без *Html полей).
   */
  function toDisplayHtml(htmlValue, plainFallback, legacyImages = []) {
    let base = "";
    if (htmlValue && typeof htmlValue === "string" && htmlValue.trim()) {
      base = sanitizeRichHtml(htmlValue);
    } else if (plainFallback) {
      base = escapeHtml(plainFallback).replace(/\n/g, "<br>");
    }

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
   * 1) Чистый читаемый текст (с сохранением переносов строк, степеней ^ и индексов _ для поиска и ИИ)
   * 2) Массив всех встроенных Base64 изображений (в порядке их следования в тексте!)
   */
  function extractTextAndImagesFromHtml(htmlString) {
    if (!htmlString) return { text: "", images: [] };
    const parser = new DOMParser();
    const doc = parser.parseFromString(`<div>${htmlString}</div>`, "text/html");
    const root = doc.body.firstChild;
    const images = [];

    function walk(node) {
      if (node.nodeType === 3) return node.nodeValue || "";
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

      let inner = "";
      for (let i = 0; i < node.childNodes.length; i++) {
        inner += walk(node.childNodes[i]);
      }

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
  let currentMathCategory = "all";
  let currentMathQuery = "";

  function saveCurrentSelection(editorEl) {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      const range = sel.getRangeAt(0);
      if (editorEl.contains(range.commonAncestorContainer)) {
        savedSelectionRange = range.cloneRange();
      }
    }
  }

  function restoreSelectionAndInsertHtml(editorEl, htmlSnippet) {
    if (!editorEl) return;
    editorEl.focus();
    const sel = window.getSelection();
    if (savedSelectionRange && editorEl.contains(savedSelectionRange.commonAncestorContainer)) {
      sel.removeAllRanges();
      sel.addRange(savedSelectionRange);
    }

    if (sel && sel.rangeCount > 0 && editorEl.contains(sel.getRangeAt(0).commonAncestorContainer)) {
      const range = sel.getRangeAt(0);
      range.deleteContents();
      const temp = document.createElement("div");
      temp.innerHTML = htmlSnippet;
      const frag = document.createDocumentFragment();
      let lastNode = null;
      while (temp.firstChild) {
        lastNode = frag.appendChild(temp.firstChild);
      }
      range.insertNode(frag);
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
        <strong>∑ Математические и физические символы</strong>
        <button type="button" class="math-palette-close" id="closeMathPaletteBtn" title="Закрыть">✕</button>
      </div>
      <div class="math-palette-search-row">
        <input
          type="search"
          id="mathPaletteSearchInput"
          class="input-control"
          placeholder="🔍 Поиск: интеграл, сигма, производная, принадлежит, альфа, вектор..."
        />
      </div>
      <div class="math-palette-cats" id="mathPaletteCats"></div>
      <div class="math-palette-grid" id="mathPaletteGrid"></div>
      <div class="math-palette-hint">
        Совет: можно также выделять символ в тексте и нажимать <b>x²</b> (степень) или <b>x₂</b> (нижний индекс).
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
    const gridEl = document.getElementById("mathPaletteGrid");
    if (!catsEl || !gridEl) return;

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
    const filtered = MATH_SYMBOLS.filter((item) => {
      if (currentMathCategory !== "all" && item.cat !== currentMathCategory && !q) {
        return false;
      }
      if (!q) return true;
      return item.name.toLowerCase().includes(q) || item.sym.toLowerCase().includes(q);
    });

    if (!filtered.length) {
      gridEl.innerHTML = `<div class="muted-text" style="grid-column: 1 / -1; padding: 10px;">Символы по запросу не найдены.</div>`;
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
    extraClass = "",
    dataAttrs = ""
  }) {
    return `
      <div class="rich-editor-wrap ${compact ? "compact" : ""}" data-editor-id="${escapeHtml(id)}">
        <div class="rich-toolbar">
          <button type="button" class="rich-tool-btn js-rich-cmd" data-cmd="bold" title="Жирный (Ctrl+B)"><b>B</b></button>
          <button type="button" class="rich-tool-btn js-rich-cmd" data-cmd="underline" title="Подчёркнутый (Ctrl+U)"><u>U</u></button>
          <button type="button" class="rich-tool-btn js-rich-cmd" data-cmd="italic" title="Курсив (Ctrl+I)"><i>I</i></button>
          <span class="rich-tool-sep"></span>
          <button type="button" class="rich-tool-btn js-rich-cmd" data-cmd="superscript" title="Верхний индекс / степень (x²)">x²</button>
          <button type="button" class="rich-tool-btn js-rich-cmd" data-cmd="subscript" title="Нижний индекс (x₂)">x₂</button>
          <button type="button" class="rich-tool-btn rich-tool-accent js-rich-math-btn" title="Математические и физические символы">∑ Символы</button>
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

      // Удаление картинки по клику на неё с клавишей Backspace/Delete + кнопка удаления при клике
      editable.addEventListener("click", (e) => {
        if (e.target && e.target.tagName === "IMG") {
          const range = document.createRange();
          range.selectNode(e.target);
          const sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
          savedSelectionRange = range.cloneRange();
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
