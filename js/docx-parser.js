/**
 * Полноценный клиентский парсер .docx документов (v2):
 * - Распаковка ZIP в браузере (через встроенный DecompressionStream или JSZip)
 * - Строгое распознавание закрытых тестов: нумерация вопросов 1., 2., 3... и варианты исключительно A, B, C, D, E
 *   (без чувствительности к регистру, без пустых «висячих» 6-7 вариантов и без путаницы с 1), 2))
 * - Извлечение форматирования (жирный, подчёркнутый, курсив, верхний/нижний индекс, чёрный жирный Aptos)
 * - Конвертация математических формул Word Equation (<m:oMath>: интегралы, суммы, дроби, степени, корни, пределы, матрицы)
 * - Сохранение точного порядка инлайн-картинок («термин — картинка, термин — картинка») в открытых ответах и вопросах
 */

(function (global) {
  "use strict";

  // ==================== ЧТЕНИЕ ZIP / DOCX ====================

  async function inflateRaw(compressedBytes) {
    if (typeof DecompressionStream === "undefined") {
      throw new Error("Ваш браузер не поддерживает DecompressionStream и JSZip не загружен.");
    }
    const ds = new DecompressionStream("deflate-raw");
    const writer = ds.writable.getWriter();
    writer.write(compressedBytes);
    writer.close();

    const reader = ds.readable.getReader();
    const chunks = [];
    let totalLen = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      totalLen += value.length;
    }
    const out = new Uint8Array(totalLen);
    let offset = 0;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.length;
    }
    return out;
  }

  async function readZipEntriesNative(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    const view = new DataView(arrayBuffer);
    const decoder = new TextDecoder("utf-8");

    let eocdOffset = -1;
    const minSearch = Math.max(0, bytes.length - 65557);
    for (let i = bytes.length - 22; i >= minSearch; i--) {
      if (view.getUint32(i, true) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset === -1) {
      throw new Error("Файл не является корректным архивом .docx (ZIP).");
    }

    const totalEntries = view.getUint16(eocdOffset + 10, true);
    const cdOffset = view.getUint32(eocdOffset + 16, true);

    const entries = new Map();
    let ptr = cdOffset;

    for (let i = 0; i < totalEntries; i++) {
      if (ptr + 46 > bytes.length || view.getUint32(ptr, true) !== 0x02014b50) {
        break;
      }
      const compressionMethod = view.getUint16(ptr + 10, true);
      const compressedSize = view.getUint32(ptr + 20, true);
      const fileNameLen = view.getUint16(ptr + 28, true);
      const extraLen = view.getUint16(ptr + 30, true);
      const commentLen = view.getUint16(ptr + 32, true);
      const localHeaderOffset = view.getUint32(ptr + 42, true);

      const nameBytes = bytes.subarray(ptr + 46, ptr + 46 + fileNameLen);
      const fileName = decoder.decode(nameBytes);
      ptr += 46 + fileNameLen + extraLen + commentLen;

      if (fileName.endsWith("/")) continue;
      if (view.getUint32(localHeaderOffset, true) !== 0x04034b50) continue;

      const localNameLen = view.getUint16(localHeaderOffset + 26, true);
      const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
      const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
      const compSlice = bytes.subarray(dataStart, dataStart + compressedSize);

      entries.set(fileName, {
        compressionMethod,
        compSlice
      });
    }

    return {
      has(path) {
        return entries.has(path);
      },
      async getBytes(path) {
        const entry = entries.get(path);
        if (!entry) return null;
        if (entry.compressionMethod === 0) return entry.compSlice;
        if (entry.compressionMethod === 8) return await inflateRaw(entry.compSlice);
        throw new Error(`Неподдерживаемый метод сжатия ZIP: ${entry.compressionMethod}`);
      },
      async getText(path) {
        const raw = await this.getBytes(path);
        if (!raw) return null;
        return decoder.decode(raw);
      }
    };
  }

  async function openDocxArchive(arrayBuffer) {
    if (global.JSZip) {
      const zip = await global.JSZip.loadAsync(arrayBuffer);
      return {
        has(path) {
          return Boolean(zip.file(path));
        },
        async getBytes(path) {
          const f = zip.file(path);
          return f ? await f.async("uint8array") : null;
        },
        async getText(path) {
          const f = zip.file(path);
          return f ? await f.async("string") : null;
        }
      };
    }
    return await readZipEntriesNative(arrayBuffer);
  }

  // ==================== ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ XML, HTML И КАРТИНОК ====================

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function uint8ToBase64(uint8) {
    let binary = "";
    const chunkSize = 0x8000;
    for (let i = 0; i < uint8.length; i += chunkSize) {
      const sub = uint8.subarray(i, i + chunkSize);
      binary += String.fromCharCode.apply(null, sub);
    }
    return btoa(binary);
  }

  function guessMimeType(filePath) {
    const ext = (filePath.split(".").pop() || "").toLowerCase();
    const map = {
      png: "image/png",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      gif: "image/gif",
      webp: "image/webp",
      bmp: "image/bmp",
      svg: "image/svg+xml"
    };
    return map[ext] || "image/png";
  }

  async function optimizeImageDataUrl(dataUrl, mimeType) {
    if (typeof document === "undefined" || typeof Image === "undefined") {
      return dataUrl;
    }
    if (mimeType === "image/svg+xml" || (dataUrl.length < 220000 && mimeType !== "image/bmp")) {
      return dataUrl;
    }
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = 1200;
          let { width, height } = img;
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
          const compressed = canvas.toDataURL("image/jpeg", 0.84);
          resolve(compressed.length < dataUrl.length ? compressed : dataUrl);
        } catch (_) {
          resolve(dataUrl);
        }
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });
  }

  function parseXml(xmlString) {
    const parser = new DOMParser();
    return parser.parseFromString(xmlString, "application/xml");
  }

  function getAttr(el, localName) {
    if (!el || !el.attributes) return null;
    for (let i = 0; i < el.attributes.length; i++) {
      const attr = el.attributes[i];
      if (
        attr.localName === localName ||
        attr.name === localName ||
        attr.name === `w:${localName}` ||
        attr.name === `m:${localName}`
      ) {
        return attr.value;
      }
    }
    return null;
  }

  function findChild(parent, localName) {
    if (!parent || !parent.childNodes) return null;
    for (let i = 0; i < parent.childNodes.length; i++) {
      const n = parent.childNodes[i];
      if (n.nodeType === 1 && n.localName === localName) return n;
    }
    return null;
  }

  function findChildren(parent, localName) {
    const out = [];
    if (!parent || !parent.childNodes) return out;
    for (let i = 0; i < parent.childNodes.length; i++) {
      const n = parent.childNodes[i];
      if (n.nodeType === 1 && n.localName === localName) out.push(n);
    }
    return out;
  }

  function findDescendants(root, localName, out = []) {
    if (!root || !root.childNodes) return out;
    for (let i = 0; i < root.childNodes.length; i++) {
      const n = root.childNodes[i];
      if (n.nodeType === 1) {
        if (n.localName === localName) out.push(n);
        findDescendants(n, localName, out);
      }
    }
    return out;
  }

  function parseBoolProp(propEl) {
    if (!propEl) return null;
    const val = getAttr(propEl, "val");
    if (val === null || val === "") return true;
    const norm = val.toLowerCase();
    return norm !== "0" && norm !== "false" && norm !== "off" && norm !== "none";
  }

  function parseUnderlineProp(uEl) {
    if (!uEl) return false;
    const val = (getAttr(uEl, "val") || "single").toLowerCase();
    return val !== "none" && val !== "0" && val !== "false";
  }

  function isBlackColor(colorVal) {
    if (!colorVal) return true;
    const c = colorVal.trim().toLowerCase().replace(/^#/, "");
    if (c === "auto" || c === "000000" || c === "000") return true;
    if (/^[0-9a-f]{6}$/.test(c)) {
      const r = parseInt(c.slice(0, 2), 16);
      const g = parseInt(c.slice(2, 4), 16);
      const b = parseInt(c.slice(4, 6), 16);
      return r < 65 && g < 65 && b < 65;
    }
    return false;
  }

  function isAptosFont(fontName, defaultThemeFont) {
    const f = (fontName || defaultThemeFont || "").toLowerCase();
    return f.includes("aptos");
  }

  // ==================== КОНВЕРТЕР МАТЕМАТИЧЕСКИХ ФОРМУЛ WORD (OMML -> HTML + TEXT) ====================

  const MATH_UPRIGHT_FUNCS = new Set([
    "sin", "cos", "tg", "ctg", "tan", "cot", "sec", "csc",
    "arcsin", "arccos", "arctg", "arcctg", "arctan", "arccot",
    "sinh", "cosh", "tanh", "coth", "sh", "ch", "th", "cth",
    "ln", "lg", "log", "lim", "limsup", "liminf", "sup", "inf",
    "max", "min", "arg", "deg", "det", "dim", "exp", "gcd",
    "hom", "ker", " rank", "rank", "tr", "grad", "div", "rot",
    "const", "mod", "sgn", "Re", "Im"
  ]);

  function formatOmmlMathText(rawTxt, isNormalRun = false) {
    if (!rawTxt) return "";
    if (isNormalRun) return escapeHtml(rawTxt);

    // Заменяем составные текстовые стрелки/сравнения на математические знаки Word
    const normalized = rawTxt
      .replace(/<=>/g, "⇔")
      .replace(/=>/g, "⇒")
      .replace(/->/g, "→")
      .replace(/<=/g, "≤")
      .replace(/>=/g, "≥")
      .replace(/!=/g, "≠");

    const tokenRe = /([A-Za-z]+)|([=⇒⇔→≈≠≤≥≡∈∉⊂⊆⊃⊇])|([+\-−·×÷±∓])/g;
    let out = "";
    let lastIdx = 0;
    let m;

    while ((m = tokenRe.exec(normalized)) !== null) {
      if (m.index > lastIdx) {
        out += escapeHtml(normalized.slice(lastIdx, m.index));
      }
      if (m[1]) {
        const word = m[1];
        if (MATH_UPRIGHT_FUNCS.has(word) || MATH_UPRIGHT_FUNCS.has(word.toLowerCase())) {
          out += `<span class="math-fn">${escapeHtml(word)}</span>`;
        } else {
          out += `<i class="math-var">${escapeHtml(word)}</i>`;
        }
      } else if (m[2]) {
        out += `<span class="math-rel">${escapeHtml(m[2])}</span>`;
      } else if (m[3]) {
        const ch = m[3] === "-" ? "−" : m[3];
        out += `<span class="math-bin">${escapeHtml(ch)}</span>`;
      }
      lastIdx = tokenRe.lastIndex;
    }

    if (lastIdx < normalized.length) {
      out += escapeHtml(normalized.slice(lastIdx));
    }
    return out;
  }

  function isOmmlPropHidden(prNode, propName) {
    if (!prNode) return false;
    const el = findChild(prNode, propName);
    if (!el) return false;
    const val = (getAttr(el, "val") || "1").toLowerCase();
    return val !== "0" && val !== "false" && val !== "off";
  }

  function convertOmmlNode(node) {
    if (!node) return { text: "", html: "" };
    if (node.nodeType === 3) {
      const t = node.nodeValue || "";
      return { text: t, html: escapeHtml(t) };
    }
    if (node.nodeType !== 1) return { text: "", html: "" };

    const tag = node.localName;

    const convertChildren = (parent, skipProps = true) => {
      let tOut = "";
      let hOut = "";
      if (!parent || !parent.childNodes) return { text: "", html: "" };
      for (let i = 0; i < parent.childNodes.length; i++) {
        const ch = parent.childNodes[i];
        if (ch.nodeType === 1 && skipProps && ch.localName.endsWith("Pr")) continue;
        const res = convertOmmlNode(ch);
        tOut += res.text;
        hOut += res.html;
      }
      return { text: tOut, html: hOut };
    };

    if (tag === "r") {
      const rPr = findChild(node, "rPr");
      const isNor = isOmmlPropHidden(rPr, "nor");
      let tOut = "";
      let hOut = "";
      for (let i = 0; i < node.childNodes.length; i++) {
        const ch = node.childNodes[i];
        if (ch.nodeType === 1 && ch.localName === "t") {
          const txt = ch.textContent || "";
          tOut += txt;
          hOut += formatOmmlMathText(txt, isNor);
        } else if (ch.nodeType === 1 && !ch.localName.endsWith("Pr")) {
          const res = convertOmmlNode(ch);
          tOut += res.text;
          hOut += res.html;
        }
      }
      return { text: tOut, html: hOut };
    }

    if (tag === "t") {
      const txt = node.textContent || "";
      return { text: txt, html: formatOmmlMathText(txt, false) };
    }

    if (tag === "f") {
      // Дробь <m:f><m:num>...</m:num><m:den>...</m:den></m:f>
      const fPr = findChild(node, "fPr");
      const fType = (fPr && getAttr(findChild(fPr, "type"), "val")) || "bar";
      const num = convertChildren(findChild(node, "num"));
      const den = convertChildren(findChild(node, "den"));
      if (fType === "lin" || fType === "skw") {
        return {
          text: `(${num.text})/(${den.text})`,
          html: `${num.html}<span class="math-bin">/</span>${den.html}`
        };
      }
      const noBarCls = fType === "noBar" ? " math-frac-nobar" : "";
      return {
        text: `(${num.text})/(${den.text})`,
        html: `<span class="math-frac${noBarCls}"><span class="math-frac-num">${num.html}</span><span class="math-frac-den">${den.html}</span></span>`
      };
    }

    if (tag === "sSup") {
      const base = convertChildren(findChild(node, "e"));
      const sup = convertChildren(findChild(node, "sup"));
      return {
        text: `${base.text}^(${sup.text})`,
        html: `${base.html}<sup>${sup.html}</sup>`
      };
    }

    if (tag === "sSub") {
      const base = convertChildren(findChild(node, "e"));
      const sub = convertChildren(findChild(node, "sub"));
      return {
        text: `${base.text}_(${sub.text})`,
        html: `${base.html}<sub>${sub.html}</sub>`
      };
    }

    if (tag === "sSubSup") {
      const base = convertChildren(findChild(node, "e"));
      const sub = convertChildren(findChild(node, "sub"));
      const sup = convertChildren(findChild(node, "sup"));
      return {
        text: `${base.text}_(${sub.text})^(${sup.text})`,
        html: `<span class="math-subsup"><span class="math-base">${base.html}</span><span class="math-scripts"><span class="math-sup">${sup.html}</span><span class="math-sub">${sub.html}</span></span></span>`
      };
    }

    if (tag === "sPre") {
      const sub = convertChildren(findChild(node, "sub"));
      const sup = convertChildren(findChild(node, "sup"));
      const base = convertChildren(findChild(node, "e"));
      return {
        text: `${sub.text ? `_(${sub.text})` : ""}${sup.text ? `^(${sup.text})` : ""}${base.text}`,
        html: `<span class="math-subsup"><span class="math-scripts"><span class="math-sup">${sup.html}</span><span class="math-sub">${sub.html}</span></span><span class="math-base">${base.html}</span></span>`
      };
    }

    if (tag === "rad") {
      const radPr = findChild(node, "radPr");
      const hideDeg = isOmmlPropHidden(radPr, "degHide");
      const degEl = findChild(node, "deg");
      const deg = !hideDeg && degEl ? convertChildren(degEl) : { text: "", html: "" };
      const expr = convertChildren(findChild(node, "e"));
      const hasDeg = Boolean(deg.text && deg.text.trim());
      return {
        text: hasDeg ? `root(${deg.text}, ${expr.text})` : `√(${expr.text})`,
        html: `<span class="math-rad">${hasDeg ? `<span class="math-rad-deg">${deg.html}</span>` : ""}<span class="math-rad-sym">√</span><span class="math-rad-body">${expr.html}</span></span>`
      };
    }

    if (tag === "nary") {
      // Интеграл, сумма, произведение (по умолчанию в Word символ = ∫)
      const naryPr = findChild(node, "naryPr");
      const chrEl = naryPr ? findChild(naryPr, "chr") : null;
      const sym = (chrEl && getAttr(chrEl, "val")) || "∫";
      const limLocEl = naryPr ? findChild(naryPr, "limLoc") : null;
      const limLoc = (limLocEl && getAttr(limLocEl, "val")) || "";
      const hideSub = isOmmlPropHidden(naryPr, "subHide");
      const hideSup = isOmmlPropHidden(naryPr, "supHide");

      const sub = hideSub ? { text: "", html: "" } : convertChildren(findChild(node, "sub"));
      const sup = hideSup ? { text: "", html: "" } : convertChildren(findChild(node, "sup"));
      const expr = convertChildren(findChild(node, "e"));

      const hasSub = Boolean(sub.html && sub.text.trim());
      const hasSup = Boolean(sup.html && sup.text.trim());
      const subText = hasSub ? `_(${sub.text})` : "";
      const supText = hasSup ? `^(${sup.text})` : "";
      const isIntegral = /^[∫∬∭∮∯∰]/.test(sym);

      if (!hasSub && !hasSup) {
        return {
          text: `${sym}(${expr.text})`,
          html: `<span class="math-nary"><span class="math-big-op">${escapeHtml(sym)}</span><span class="math-nary-body">${expr.html}</span></span>`
        };
      }

      if (isIntegral && limLoc !== "undOvr") {
        return {
          text: `${sym}${subText}${supText}(${expr.text})`,
          html: `<span class="math-int"><span class="math-int-op-wrap"><span class="math-int-sym">${escapeHtml(sym)}</span><span class="math-int-limits"><span class="math-nary-sup">${hasSup ? sup.html : ""}</span><span class="math-nary-sub">${hasSub ? sub.html : ""}</span></span></span><span class="math-nary-body">${expr.html}</span></span>`
        };
      }

      return {
        text: `${sym}${subText}${supText}(${expr.text})`,
        html: `<span class="math-nary"><span class="math-nary-stack">${hasSup ? `<span class="math-nary-sup">${sup.html}</span>` : ""}<span class="math-nary-op">${escapeHtml(sym)}</span>${hasSub ? `<span class="math-nary-sub">${sub.html}</span>` : ""}</span><span class="math-nary-body">${expr.html}</span></span>`
      };
    }

    if (tag === "limLow") {
      const expr = convertChildren(findChild(node, "e"));
      const lim = convertChildren(findChild(node, "lim"));
      return {
        text: `${expr.text}_(${lim.text})`,
        html: `<span class="math-limlow"><span class="math-lim-base">${expr.html}</span><span class="math-lim-under">${lim.html}</span></span>`
      };
    }

    if (tag === "limUpp") {
      const expr = convertChildren(findChild(node, "e"));
      const lim = convertChildren(findChild(node, "lim"));
      return {
        text: `${expr.text}^(${lim.text})`,
        html: `<span class="math-limupp"><span class="math-lim-over">${lim.html}</span><span class="math-lim-base">${expr.html}</span></span>`
      };
    }

    if (tag === "d") {
      // Скобки, модуль, норма, фигурная скобка системы <m:d>
      const dPr = findChild(node, "dPr");
      const begEl = dPr ? findChild(dPr, "begChr") : null;
      const endEl = dPr ? findChild(dPr, "endChr") : null;
      const sepEl = dPr ? findChild(dPr, "sepChr") : null;
      const beg = begEl ? (getAttr(begEl, "val") ?? "") : "(";
      const end = endEl ? (getAttr(endEl, "val") ?? "") : ")";
      const sep = sepEl ? (getAttr(sepEl, "val") ?? ", ") : ", ";
      const eNodes = findChildren(node, "e");
      const elems = eNodes.map((e) => convertChildren(e));

      // Если внутри <m:d> с '{' и пустым end уже лежит <m:eqArr>, не дублируем фигурную скобку
      if (beg === "{" && !end && eNodes.length === 1 && findChild(eNodes[0], "eqArr")) {
        return elems[0];
      }

      const innerHtml = elems.map((x) => x.html).join(escapeHtml(sep));
      return {
        text: `${beg}${elems.map((x) => x.text).join(sep)}${end}`,
        html: `<span class="math-delim">${beg ? `<span class="math-delim-ch">${escapeHtml(beg)}</span>` : ""}<span class="math-delim-body">${innerHtml}</span>${end ? `<span class="math-delim-ch">${escapeHtml(end)}</span>` : ""}</span>`
      };
    }

    if (tag === "acc") {
      // Вектор, крышка, черта сверху <m:acc>
      const accPr = findChild(node, "accPr");
      const chr = (accPr && getAttr(findChild(accPr, "chr"), "val")) || "\u20D7";
      const expr = convertChildren(findChild(node, "e"));
      if (chr === "\u20D7" || chr === "→" || chr === "\u2192") {
        return {
          text: `${expr.text}\u20D7`,
          html: `<span class="math-vec">${expr.html}</span>`
        };
      }
      if (chr === "\u0304" || chr === "\u0305" || chr === "¯") {
        return {
          text: `${expr.text}\u0305`,
          html: `<span class="math-overline">${expr.html}</span>`
        };
      }
      return {
        text: `${expr.text}${chr}`,
        html: `${expr.html}${escapeHtml(chr)}`
      };
    }

    if (tag === "bar") {
      const expr = convertChildren(findChild(node, "e"));
      return {
        text: `${expr.text}\u0305`,
        html: `<span class="math-overline">${expr.html}</span>`
      };
    }

    if (tag === "m") {
      // Матрица
      const rows = findChildren(node, "mr").map((mr) => {
        const cells = findChildren(mr, "e").map((c) => convertChildren(c));
        return {
          text: cells.map((c) => c.text).join(", "),
          html: `<span class="math-matrix-row">${cells.map((c) => `<span class="math-matrix-cell">${c.html}</span>`).join("")}</span>`
        };
      });
      return {
        text: `[${rows.map((r) => r.text).join("; ")}]`,
        html: `<span class="math-matrix-wrap"><span class="math-delim-ch">[</span><span class="math-matrix">${rows.map((r) => r.html).join("")}</span><span class="math-delim-ch">]</span></span>`
      };
    }

    if (tag === "eqArr") {
      // Система уравнений
      const eqs = findChildren(node, "e").map((e) => convertChildren(e));
      return {
        text: `{ ${eqs.map((e) => e.text).join("; ")} }`,
        html: `<span class="math-eqarr"><span class="math-eqarr-brace">{</span><span class="math-eqarr-rows">${eqs.map((e) => `<span class="math-eqarr-row">${e.html}</span>`).join("")}</span></span>`
      };
    }

    return convertChildren(node);
  }

  // ==================== СТИЛИ, ТЕМА, СПИСКИ И ИЗОБРАЖЕНИЯ DOCX ====================

  async function extractThemeDefaultFont(archive) {
    const themeXml = await archive.getText("word/theme/theme1.xml");
    if (!themeXml) return "";
    const doc = parseXml(themeXml);
    const minorFonts = findDescendants(doc, "minorFont");
    if (minorFonts.length > 0) {
      const latin = findChild(minorFonts[0], "latin");
      const typeface = getAttr(latin, "typeface");
      if (typeface) return typeface;
    }
    return "";
  }

  async function extractStylesMap(archive) {
    const styles = new Map();
    let docDefaultFont = "";
    const stylesXml = await archive.getText("word/styles.xml");
    if (!stylesXml) return { styles, docDefaultFont };

    const doc = parseXml(stylesXml);
    const docDefaults = findDescendants(doc, "docDefaults")[0];
    if (docDefaults) {
      const rFonts = findDescendants(docDefaults, "rFonts")[0];
      if (rFonts) {
        docDefaultFont =
          getAttr(rFonts, "ascii") ||
          getAttr(rFonts, "hAnsi") ||
          getAttr(rFonts, "cs") ||
          "";
      }
    }

    const styleEls = findDescendants(doc, "style");
    for (const st of styleEls) {
      const styleId = getAttr(st, "styleId");
      if (!styleId) continue;
      const nameEl = findChild(st, "name");
      const styleName = getAttr(nameEl, "val") || "";
      const basedOnEl = findChild(st, "basedOn");
      const basedOn = getAttr(basedOnEl, "val") || null;

      const rPr = findChild(st, "rPr");
      const bProp = rPr ? parseBoolProp(findChild(rPr, "b")) : null;
      const iProp = rPr ? parseBoolProp(findChild(rPr, "i")) : null;
      const uProp = rPr ? parseUnderlineProp(findChild(rPr, "u")) : false;
      const rFonts = rPr ? findChild(rPr, "rFonts") : null;
      const font = rFonts
        ? getAttr(rFonts, "ascii") || getAttr(rFonts, "hAnsi") || ""
        : "";
      const colorEl = rPr ? findChild(rPr, "color") : null;
      const color = colorEl ? getAttr(colorEl, "val") : null;

      styles.set(styleId, {
        styleId,
        styleName,
        basedOn,
        isBold: bProp,
        isItalic: iProp,
        isUnderline: uProp,
        font,
        color,
        isHeading: /heading|заголовок/i.test(styleName) || /^Heading\d/i.test(styleId)
      });
    }

    return { styles, docDefaultFont };
  }

  function resolveStyleInfo(styleId, stylesMap, visited = new Set()) {
    if (!styleId || !stylesMap.has(styleId) || visited.has(styleId)) {
      return { isBold: false, isItalic: false, isUnderline: false, font: "", color: null, isHeading: false };
    }
    visited.add(styleId);
    const st = stylesMap.get(styleId);
    const parent = st.basedOn
      ? resolveStyleInfo(st.basedOn, stylesMap, visited)
      : { isBold: false, isItalic: false, isUnderline: false, font: "", color: null, isHeading: false };

    return {
      isBold: st.isBold !== null ? st.isBold : parent.isBold,
      isItalic: st.isItalic !== null ? st.isItalic : parent.isItalic,
      isUnderline: st.isUnderline || parent.isUnderline,
      font: st.font || parent.font,
      color: st.color || parent.color,
      isHeading: st.isHeading || parent.isHeading
    };
  }

  async function extractNumberingMap(archive) {
    const numXml = await archive.getText("word/numbering.xml");
    if (!numXml) return () => null;

    const doc = parseXml(numXml);
    const abstractNums = new Map();
    for (const abs of findDescendants(doc, "abstractNum")) {
      const absId = getAttr(abs, "abstractNumId");
      if (!absId) continue;
      const levels = new Map();
      for (const lvl of findDescendants(abs, "lvl")) {
        const ilvl = getAttr(lvl, "ilvl") || "0";
        const numFmt = getAttr(findChild(lvl, "numFmt"), "val") || "decimal";
        const startVal = parseInt(getAttr(findChild(lvl, "start"), "val") || "1", 10);
        levels.set(ilvl, { numFmt, start: isNaN(startVal) ? 1 : startVal });
      }
      abstractNums.set(absId, levels);
    }

    const numToAbs = new Map();
    for (const num of findDescendants(doc, "num")) {
      const numId = getAttr(num, "numId");
      const absId = getAttr(findChild(num, "abstractNumId"), "val");
      if (numId && absId) numToAbs.set(numId, absId);
    }

    const counters = new Map();

    return function nextListMarker(numId, ilvl = "0") {
      const absId = numToAbs.get(String(numId));
      if (!absId) return null;
      const levels = abstractNums.get(absId);
      if (!levels) return null;
      const lvlInfo = levels.get(String(ilvl)) || levels.get("0");
      if (!lvlInfo) return null;

      const lvlNum = parseInt(ilvl, 10) || 0;
      for (const key of Array.from(counters.keys())) {
        const [kNum, kLvl] = key.split(":");
        if (kNum === String(numId) && parseInt(kLvl, 10) > lvlNum) {
          counters.delete(key);
        }
      }

      const key = `${numId}:${lvlNum}`;
      const current = counters.has(key) ? counters.get(key) + 1 : lvlInfo.start;
      counters.set(key, current);

      const fmt = lvlInfo.numFmt;
      if (fmt === "decimal" || fmt === "decimalZero") {
        return { kind: "number", index: current, prefix: `${current}. ` };
      }
      if (fmt === "upperLetter" || fmt === "lowerLetter") {
        const letter = String.fromCharCode(64 + ((current - 1) % 26) + 1);
        return { kind: "letter", index: current, letter, prefix: `${letter}) ` };
      }
      return null;
    };
  }

  async function extractMediaRels(archive) {
    const relsMap = new Map();
    const relsXml = await archive.getText("word/_rels/document.xml.rels");
    if (!relsXml) return relsMap;

    const doc = parseXml(relsXml);
    const rels = findDescendants(doc, "Relationship");
    const imageCache = new Map();

    for (const rel of rels) {
      const id = getAttr(rel, "Id");
      const target = getAttr(rel, "Target");
      const type = getAttr(rel, "Type") || "";
      if (!id || !target) continue;
      if (!type.includes("/image") && !/\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(target)) {
        continue;
      }
      if (/^https?:\/\//i.test(target)) continue;

      let cleanPath = target.replace(/^\/+/, "");
      if (!cleanPath.startsWith("word/")) {
        cleanPath = "word/" + cleanPath.replace(/^\.\.\//, "");
      }

      if (!imageCache.has(cleanPath)) {
        const bytes = await archive.getBytes(cleanPath);
        if (bytes && bytes.length > 0) {
          const mime = guessMimeType(cleanPath);
          const rawUrl = `data:${mime};base64,${uint8ToBase64(bytes)}`;
          const optimized = await optimizeImageDataUrl(rawUrl, mime);
          imageCache.set(cleanPath, optimized);
        } else {
          imageCache.set(cleanPath, null);
        }
      }

      const dataUrl = imageCache.get(cleanPath);
      if (dataUrl) {
        relsMap.set(id, dataUrl);
      }
    }

    return relsMap;
  }

  // ==================== ИЗВЛЕЧЕНИЕ СТРОК ДОКУМЕНТА С RICH HTML И СЕГМЕНТАМИ ====================

  function formatSegmentHtml(seg) {
    if (seg.isImage && seg.imageSrc) {
      return `<img src="${seg.imageSrc}" class="inline-rich-img js-zoomable-img" alt="Изображение" />`;
    }
    if (seg.rawHtml) {
      return seg.rawHtml;
    }
    let h = escapeHtml(seg.text || "");
    if (!h) return "";
    if (seg.vertAlign === "superscript") h = `<sup>${h}</sup>`;
    else if (seg.vertAlign === "subscript") h = `<sub>${h}</sub>`;
    if (seg.isUnderline) h = `<u>${h}</u>`;
    if (seg.isItalic) h = `<i>${h}</i>`;
    if (seg.isBold) h = `<b>${h}</b>`;
    return h;
  }

  function segmentsToRichHtml(segments, skipPrefixChars = 0) {
    let out = "";
    let seenChars = 0;
    for (const seg of segments) {
      if (seg.isImage) {
        out += formatSegmentHtml(seg);
        continue;
      }
      if (seg.rawHtml) {
        if (seenChars >= skipPrefixChars) {
          out += seg.rawHtml;
        }
        seenChars += (seg.text || "").length;
        continue;
      }
      const txt = seg.text || "";
      if (seenChars + txt.length <= skipPrefixChars) {
        seenChars += txt.length;
        continue;
      }
      const sliceFrom = Math.max(0, skipPrefixChars - seenChars);
      seenChars += txt.length;
      const subSeg = sliceFrom > 0 ? { ...seg, text: txt.slice(sliceFrom) } : seg;
      out += formatSegmentHtml(subSeg);
    }
    return out.trim();
  }

  async function extractDocumentLines(arrayBuffer) {
    const archive = await openDocxArchive(arrayBuffer);
    const docXml = await archive.getText("word/document.xml");
    if (!docXml) {
      throw new Error("Внутри файла .docx не найден word/document.xml.");
    }

    const themeFont = await extractThemeDefaultFont(archive);
    const { styles, docDefaultFont } = await extractStylesMap(archive);
    const defaultFont = docDefaultFont || themeFont || "Aptos";
    const nextListMarker = await extractNumberingMap(archive);
    const mediaRels = await extractMediaRels(archive);

    const doc = parseXml(docXml);
    const body = findDescendants(doc, "body")[0] || doc.documentElement;
    const paragraphs = findDescendants(body, "p");

    const lines = [];

    for (const p of paragraphs) {
      const pPr = findChild(p, "pPr");
      const pStyleId = pPr ? getAttr(findChild(pPr, "pStyle"), "val") : null;
      const pStyleInfo = resolveStyleInfo(pStyleId, styles);

      // Важно: нумерацию списка <w:numPr> активируем ТОЛЬКО если в параграфе реально есть текст или картинка!
      // Пустые параграфы с унаследованным <w:numPr> иначе порождали пустые фантомные варианты F), G)!
      let currentSegments = [];
      let currentImages = [];

      const getListMarkerIfNonEmpty = () => {
        const numPr = pPr ? findChild(pPr, "numPr") : null;
        if (!numPr) return null;
        const numId = getAttr(findChild(numPr, "numId"), "val");
        const ilvl = getAttr(findChild(numPr, "ilvl"), "val") || "0";
        if (numId && numId !== "0") {
          return nextListMarker(numId, ilvl);
        }
        return null;
      };

      let listMarkerResolved = false;
      let listMarker = null;

      const flushSubLine = (isFirstInParagraph) => {
        const fullText = currentSegments
          .map((s) => (s.isImage ? "" : s.text || ""))
          .join("")
          .replace(/\u00A0/g, " ");
        const trimmed = fullText.trim();
        if (trimmed || currentImages.length > 0) {
          if (isFirstInParagraph && !listMarkerResolved) {
            listMarker = getListMarkerIfNonEmpty();
            listMarkerResolved = true;
          }
          lines.push({
            text: trimmed,
            rawText: fullText,
            html: segmentsToRichHtml(currentSegments, 0),
            segments: currentSegments,
            images: currentImages,
            listMarker: isFirstInParagraph ? listMarker : null,
            isHeading: pStyleInfo.isHeading
          });
        }
        currentSegments = [];
        currentImages = [];
      };

      let subLineIndex = 0;

      const walkParagraphNode = (node) => {
        if (!node || !node.childNodes) return;
        for (let i = 0; i < node.childNodes.length; i++) {
          const child = node.childNodes[i];
          if (child.nodeType !== 1) continue;
          if (child.localName === "pPr") continue;

          if (child.localName === "r") {
            const rPr = findChild(child, "rPr");
            const rStyleId = rPr ? getAttr(findChild(rPr, "rStyle"), "val") : null;
            const rStyleInfo = resolveStyleInfo(rStyleId, styles);

            const bDirect = rPr ? parseBoolProp(findChild(rPr, "b")) : null;
            const bCs = rPr ? parseBoolProp(findChild(rPr, "bCs")) : null;
            const isBold =
              bDirect !== null
                ? bDirect
                : bCs !== null
                ? bCs
                : rStyleInfo.isBold || pStyleInfo.isBold;

            const iDirect = rPr ? parseBoolProp(findChild(rPr, "i")) : null;
            const isItalic = iDirect !== null ? iDirect : rStyleInfo.isItalic || pStyleInfo.isItalic;
            const isUnderline =
              (rPr && parseUnderlineProp(findChild(rPr, "u"))) ||
              rStyleInfo.isUnderline ||
              pStyleInfo.isUnderline;

            const vertAlignEl = rPr ? findChild(rPr, "vertAlign") : null;
            const vertAlign = vertAlignEl ? getAttr(vertAlignEl, "val") : null;

            const rFonts = rPr ? findChild(rPr, "rFonts") : null;
            const runFont =
              (rFonts &&
                (getAttr(rFonts, "ascii") ||
                  getAttr(rFonts, "hAnsi") ||
                  getAttr(rFonts, "cs"))) ||
              rStyleInfo.font ||
              pStyleInfo.font ||
              defaultFont;

            const colorEl = rPr ? findChild(rPr, "color") : null;
            const runColor =
              (colorEl && getAttr(colorEl, "val")) ||
              rStyleInfo.color ||
              pStyleInfo.color ||
              "auto";

            for (let j = 0; j < child.childNodes.length; j++) {
              const rc = child.childNodes[j];
              if (rc.nodeType !== 1) continue;

              if (rc.localName === "t") {
                const txt = (rc.textContent || "").replace(/\u00A0/g, " ");
                if (txt) {
                  currentSegments.push({
                    text: txt,
                    isBold: Boolean(isBold),
                    isItalic: Boolean(isItalic),
                    isUnderline: Boolean(isUnderline),
                    vertAlign,
                    font: runFont,
                    color: runColor,
                    isBlack: isBlackColor(runColor),
                    isAptos: isAptosFont(runFont, defaultFont)
                  });
                }
              } else if (rc.localName === "tab") {
                currentSegments.push({
                  text: " ",
                  isBold: Boolean(isBold),
                  isItalic: false,
                  isUnderline: false,
                  vertAlign: null,
                  font: runFont,
                  color: runColor,
                  isBlack: true,
                  isAptos: true
                });
              } else if (rc.localName === "br" || rc.localName === "cr") {
                flushSubLine(subLineIndex === 0);
                subLineIndex++;
              } else if (rc.localName === "drawing" || rc.localName === "pict" || rc.localName === "object") {
                const blips = findDescendants(rc, "blip");
                for (const blip of blips) {
                  const embedId = getAttr(blip, "embed") || getAttr(blip, "link");
                  if (embedId && mediaRels.has(embedId)) {
                    const src = mediaRels.get(embedId);
                    currentImages.push(src);
                    currentSegments.push({ isImage: true, imageSrc: src, text: "" });
                  }
                }
                const imgDatas = findDescendants(rc, "imagedata");
                for (const idata of imgDatas) {
                  const rid = getAttr(idata, "id");
                  if (rid && mediaRels.has(rid)) {
                    const src = mediaRels.get(rid);
                    currentImages.push(src);
                    currentSegments.push({ isImage: true, imageSrc: src, text: "" });
                  }
                }
              }
            }
          } else if (child.localName === "oMath" || child.localName === "oMathPara") {
            const converted = convertOmmlNode(child);
            if (converted.text || converted.html) {
              currentSegments.push({
                text: converted.text,
                rawHtml: `<span class="math-expr">${converted.html}</span>`,
                isBold: pStyleInfo.isBold,
                font: defaultFont,
                color: "auto",
                isBlack: true,
                isAptos: isAptosFont(defaultFont, defaultFont)
              });
            }
          } else {
            walkParagraphNode(child);
          }
        }
      };

      walkParagraphNode(p);
      flushSubLine(subLineIndex === 0);
    }

    return { lines, defaultFont };
  }

  // ==================== АНАЛИЗ ФОРМАТИРОВАНИЯ СТРОКИ ====================

  function computeLineStyleStats(segments, skipPrefixChars = 0) {
    let totalChars = 0;
    let boldChars = 0;
    let boldBlackChars = 0;
    let boldBlackAptosChars = 0;
    let seenRaw = 0;

    for (const seg of segments) {
      if (seg.isImage) continue;
      const txt = seg.text || "";
      for (let i = 0; i < txt.length; i++) {
        const ch = txt[i];
        seenRaw++;
        if (seenRaw <= skipPrefixChars) continue;
        if (/\s/.test(ch)) continue;
        totalChars++;
        if (seg.isBold) {
          boldChars++;
          if (seg.isBlack) {
            boldBlackChars++;
            if (seg.isAptos) {
              boldBlackAptosChars++;
            }
          }
        }
      }
    }

    if (totalChars === 0) {
      return { totalChars: 0, boldRatio: 0, boldBlackRatio: 0, boldBlackAptosRatio: 0 };
    }

    return {
      totalChars,
      boldRatio: boldChars / totalChars,
      boldBlackRatio: boldBlackChars / totalChars,
      boldBlackAptosRatio: boldBlackAptosChars / totalChars
    };
  }

  // ==================== СТРОГИЙ ПАРСИНГ ЗАКРЫТЫХ ТЕСТОВ (1., 2., 3... и ТОЛЬКО A, B, C, D, E) ====================

  // Строго буквы A, B, C, D, E без чувствительности к регистру (плюс визуальные двойники А, В, С, Е с русской раскладки)
  const STRICT_OPTION_RE = /^\s*([A-Ea-eАВСЕавсе])\s*[.)\]]\s*(.*)$/;
  const STRICT_QUESTION_NUM_RE = /^\s*(?:Вопрос\s*|Тест\s*|Задание\s*|№\s*)?(\d{1,4})\s*[.)]\s*(.*)$/i;

  function mapOptionLetterToSlot(ch) {
    switch ((ch || "").toUpperCase()) {
      case "A":
      case "А":
        return 0;
      case "B":
      case "В":
        return 1;
      case "C":
      case "С":
        return 2;
      case "D":
        return 3;
      case "E":
      case "Е":
        return 4;
      default:
        return -1;
    }
  }

  // Разрезает строку только если в ней действительно подряд идут последовательные варианты A) ... B) ... C) ...
  function expandInlineOptionsStrict(lines) {
    const inlineRegex = /(?:^|\s{2,})([A-Ea-eАВСЕавсе])\s*[.)\]]\s+/g;
    const expanded = [];

    for (const line of lines) {
      const txt = line.rawText || line.text || "";
      const matches = [];
      let m;
      inlineRegex.lastIndex = 0;
      while ((m = inlineRegex.exec(txt)) !== null) {
        const letterOffset = m.index + m[0].indexOf(m[1]);
        const slot = mapOptionLetterToSlot(m[1]);
        if (slot >= 0) {
          matches.push({ offset: letterOffset, letter: m[1], slot });
        }
      }

      // Проверяем, что найденные маркеры образуют строго возрастающую последовательность вариантов (например A->B или A->B->C->D->E)
      let isSequential = matches.length >= 2;
      for (let k = 1; k < matches.length; k++) {
        if (matches[k].slot !== matches[k - 1].slot + 1) {
          isSequential = false;
          break;
        }
      }

      if (!isSequential) {
        expanded.push(line);
        continue;
      }

      const sliceSegments = (startIdx, endIdx) => {
        const out = [];
        let cursor = 0;
        for (const seg of line.segments) {
          if (seg.isImage) continue;
          const len = (seg.text || "").length;
          const segStart = cursor;
          const segEnd = cursor + len;
          cursor = segEnd;
          if (segEnd <= startIdx || segStart >= endIdx) continue;
          const subStart = Math.max(0, startIdx - segStart);
          const subEnd = Math.min(len, endIdx - segStart);
          out.push({ ...seg, text: seg.text.slice(subStart, subEnd), rawHtml: undefined });
        }
        return out;
      };

      if (matches[0].offset > 0) {
        const qSegs = sliceSegments(0, matches[0].offset);
        const qText = qSegs.map((s) => s.text).join("").trim();
        if (qText) {
          expanded.push({
            text: qText,
            rawText: qText,
            html: segmentsToRichHtml(qSegs, 0),
            segments: qSegs,
            images: line.images,
            listMarker: line.listMarker,
            isHeading: line.isHeading
          });
        }
      }

      for (let idx = 0; idx < matches.length; idx++) {
        const start = matches[idx].offset;
        const end = idx + 1 < matches.length ? matches[idx + 1].offset : txt.length;
        const oSegs = sliceSegments(start, end);
        const oText = oSegs.map((s) => s.text).join("").trim();
        if (oText) {
          expanded.push({
            text: oText,
            rawText: oText,
            html: segmentsToRichHtml(oSegs, 0),
            segments: oSegs,
            images: idx === 0 && matches[0].offset === 0 ? line.images : [],
            listMarker: null,
            isHeading: false
          });
        }
      }
    }

    return expanded;
  }

  function detectCorrectOptionInMixed(options) {
    if (!options.length) return -1;

    const scored = options.map((opt, idx) => {
      const bodyStats = computeLineStyleStats(opt._segments || [], opt._prefixLen || 0);
      const fullStats = computeLineStyleStats(opt._segments || [], 0);
      const score =
        bodyStats.boldBlackAptosRatio * 100 +
        bodyStats.boldBlackRatio * 40 +
        bodyStats.boldRatio * 15 +
        fullStats.boldBlackAptosRatio * 5 +
        fullStats.boldRatio * 2;

      return {
        idx,
        score,
        bodyBold: bodyStats.boldRatio,
        fullBold: fullStats.boldRatio
      };
    });

    scored.sort((a, b) => b.score - a.score);
    const best = scored[0];
    const second = scored[1] || { score: 0, bodyBold: 0 };

    if (best.bodyBold >= 0.35 && best.score > second.score + 5) return best.idx;
    if (best.fullBold > 0.15 && second.fullBold === 0) return best.idx;
    if (best.score > 10 && best.score > second.score * 1.8) return best.idx;
    return -1;
  }

  async function parseClosedTestDocx(arrayBuffer, variantMode = "A") {
    const { lines: rawLines } = await extractDocumentLines(arrayBuffer);
    const lines = expandInlineOptionsStrict(rawLines);

    const questions = [];
    let currentQ = null;

    const finalizeCurrentQuestion = () => {
      if (!currentQ) return;
      // Удаляем любые пустые варианты ответа (чтобы никогда не висели пустые 6-7 варианты!)
      const validOptions = currentQ.options.filter(
        (o) => (o.text && o.text.trim().length > 0) || (o.html && o.html.includes("<img"))
      );
      if (validOptions.length >= 2) {
        const correctIndex =
          variantMode === "A" ? 0 : detectCorrectOptionInMixed(validOptions);

        questions.push({
          id: `q_${questions.length + 1}`,
          number: questions.length + 1,
          text: currentQ.textParts.join("\n").trim(),
          textHtml: currentQ.htmlParts.join("<br>").trim(),
          images: currentQ.images,
          options: validOptions.map((o) => o.text.trim()),
          // Убираем жирное выделение из HTML вариантов ответа после определения правильного ответа,
          // чтобы правильный вариант не выдавал себя жирным шрифтом во время решения теста!
          optionsHtml: validOptions.map((o) =>
            o.html.trim().replace(/<\/?(?:b|strong)\b[^>]*>/gi, "")
          ),
          correctIndex
        });
      }
      currentQ = null;
    };

    for (const line of lines) {
      const txt = line.text;

      // 1. Проверяем вариант ответа: строго A, B, C, D, E (без чувствительности к регистру, никаких 1), 2)!)
      const optMatch = txt.match(STRICT_OPTION_RE);
      const autoLetterSlot =
        !optMatch && line.listMarker && line.listMarker.kind === "letter"
          ? mapOptionLetterToSlot(line.listMarker.letter)
          : -1;
      const optSlot = optMatch ? mapOptionLetterToSlot(optMatch[1]) : autoLetterSlot;

      if (optSlot >= 0 && currentQ) {
        const optBody = (optMatch ? optMatch[2] : txt).trim();
        const hasImg = line.images.length > 0;

        // Пустую строку вроде голой "F)" или пустого пункта списка игнорируем
        if (!optBody && !hasImg) {
          continue;
        }

        const lastSlot =
          currentQ.options.length > 0
            ? currentQ.options[currentQ.options.length - 1]._slot
            : -1;

        // Если уже было >= 2 вариантов и снова встретился вариант A (slot 0), а вопрос перед ним не имел номера
        if (currentQ.options.length >= 2 && optSlot === 0 && lastSlot >= 1) {
          finalizeCurrentQuestion();
        } else if (
          (currentQ.options.length === 0 && optSlot === 0) ||
          (currentQ.options.length > 0 && optSlot > lastSlot && optSlot <= 4 && currentQ.options.length < 5)
        ) {
          const rawPrefixMatch = line.rawText.match(/^\s*[A-Ea-eАВСЕавсе]\s*[.)\]]\s*/);
          const prefixLen = rawPrefixMatch ? rawPrefixMatch[0].length : 0;
          const optHtml = segmentsToRichHtml(line.segments, prefixLen) || escapeHtml(optBody);

          currentQ.options.push({
            _slot: optSlot,
            text: optBody,
            html: optHtml,
            _segments: line.segments,
            _prefixLen: prefixLen
          });
          continue;
        }
      }

      // 2. Проверяем нумерацию вопроса 1., 2., 3... (как явным текстом, так и авто-нумерацией Word decimal)
      const qMatch = txt.match(STRICT_QUESTION_NUM_RE);
      const isAutoDecimal = !qMatch && line.listMarker && line.listMarker.kind === "number";

      if (qMatch || isAutoDecimal) {
        const qNum = qMatch ? parseInt(qMatch[1], 10) : line.listMarker.index;
        const qBody = (qMatch ? qMatch[2] : txt).trim();
        const rawNumPrefix = qMatch ? line.rawText.match(/^\s*(?:Вопрос\s*|Тест\s*|Задание\s*|№\s*)?\d{1,4}\s*[.)]\s*/i) : null;
        const prefixLen = rawNumPrefix ? rawNumPrefix[0].length : 0;
        const qHtml = segmentsToRichHtml(line.segments, prefixLen) || escapeHtml(qBody);

        // Если текущий вопрос ещё НЕ имеет вариантов ответа:
        // - Если currentQ был ненумерованным заголовком документа ("Тесты по предмету..."), а сейчас пошёл "1. ..." — заменяем заголовок на вопрос №1!
        // - Если currentQ уже имел номер (например "15. Установите соответствие:"), а внутри условия до варианта a) идут подпункты "1. ...", "2. ..." — оставляем их частью условия вопроса №15!
        if (currentQ && currentQ.options.length === 0) {
          if (currentQ.explicitNum === null && qNum === 1) {
            currentQ = {
              explicitNum: qNum,
              textParts: qBody ? [qBody] : [],
              htmlParts: qHtml ? [qHtml] : [],
              images: [...line.images],
              options: []
            };
          } else {
            currentQ.textParts.push(txt);
            currentQ.htmlParts.push(line.html || escapeHtml(txt));
            if (line.images.length > 0) currentQ.images.push(...line.images);
          }
          continue;
        }

        // Иначе закрываем предыдущий вопрос и начинаем новый
        finalizeCurrentQuestion();
        currentQ = {
          explicitNum: qNum,
          textParts: qBody ? [qBody] : [],
          htmlParts: qHtml ? [qHtml] : [],
          images: [...line.images],
          options: []
        };
        continue;
      }

      // 3. Обычная строка без номера и без буквы A-E
      if (!currentQ) {
        if (txt || line.images.length > 0) {
          currentQ = {
            explicitNum: null,
            textParts: txt ? [txt] : [],
            htmlParts: line.html ? [line.html] : [],
            images: [...line.images],
            options: []
          };
        }
      } else if (currentQ.options.length === 0) {
        if (txt) currentQ.textParts.push(txt);
        if (line.html) currentQ.htmlParts.push(line.html);
        if (line.images.length > 0) currentQ.images.push(...line.images);
      } else if (currentQ.options.length >= 5 && txt) {
        // Уже собраны все 5 вариантов A-E, значит пошёл следующий вопрос без номера
        finalizeCurrentQuestion();
        currentQ = {
          explicitNum: null,
          textParts: [txt],
          htmlParts: [line.html || escapeHtml(txt)],
          images: [...line.images],
          options: []
        };
      } else if (currentQ.options.length > 0) {
        // Многострочное продолжение текущего варианта ответа
        const lastOpt = currentQ.options[currentQ.options.length - 1];
        if (txt) {
          lastOpt.text = `${lastOpt.text} ${txt}`.trim();
          lastOpt.html = `${lastOpt.html} ${line.html || escapeHtml(txt)}`.trim();
          lastOpt._segments = [...lastOpt._segments, ...line.segments];
        }
      }
    }

    finalizeCurrentQuestion();

    const unresolvedCount = questions.filter((q) => q.correctIndex < 0).length;
    return {
      questions,
      unresolvedCount
    };
  }

  // ==================== ПАРСИНГ ОТКРЫТЫХ ТЕСТОВ (С ИНЛАЙН-КАРТИНКАМИ И ФОРМУЛАМИ) ====================

  const TICKET_HEADER_RE = /^\s*(?:Экзаменационный\s+)?(?:Билет|Bilet)\s*(?:№|#|-|:)?\s*(\d{1,4})\s*[.:)]?\s*$/i;
  const ANSWER_PREFIX_RE = /^\s*(?:Ответ|Эталонный\s+ответ|Решение|Пояснение)\s*[:.\-]\s*(.*)$/i;
  const EXPLICIT_QUESTION_WORD_RE = /^\s*(?:Вопрос|Задание)\s*(?:№|#)?\s*(\d{1,4})\s*[.):\-]\s*(.*)$/i;
  const OPEN_QUESTION_NUM_RE = /^\s*(\d{1,4})\s*[.):\-]\s*(.*)$/;

  async function parseOpenTestDocx(arrayBuffer, options = {}) {
    const questionsPerTicket = Number(options.questionsPerTicket) || 5;
    const { lines } = await extractDocumentLines(arrayBuffer);

    let boldNumberedCount = 0;
    let boldLinesCount = 0;
    let nonBoldTextLinesCount = 0;

    for (const line of lines) {
      if (!line.text || TICKET_HEADER_RE.test(line.text)) continue;
      const stats = computeLineStyleStats(line.segments, 0);
      const isBoldLine = line.isHeading || stats.boldRatio >= 0.6;
      const isNum =
        OPEN_QUESTION_NUM_RE.test(line.text) ||
        EXPLICIT_QUESTION_WORD_RE.test(line.text) ||
        (line.listMarker && line.listMarker.kind === "number");

      if (isBoldLine) boldLinesCount++;
      else nonBoldTextLinesCount++;

      if (isNum && isBoldLine) boldNumberedCount++;
    }

    let strategy = options.splitStrategy || "auto";
    if (strategy === "auto") {
      if (boldNumberedCount >= 3 && nonBoldTextLinesCount >= boldNumberedCount) {
        strategy = "bold_numbered";
      } else if (boldLinesCount >= 3 && nonBoldTextLinesCount >= boldLinesCount) {
        strategy = "bold";
      } else {
        strategy = "numbered";
      }
    }

    const items = [];
    let currentItem = null;
    let answerStarted = false;
    let detectedExplicitTicketNumber = null;

    const pushCurrent = () => {
      if (!currentItem) return;
      const qText = currentItem.questionTextParts.join("\n").trim();
      const qHtml = currentItem.questionHtmlParts.join("<br>").trim();
      if (qText || currentItem.questionImages.length > 0 || qHtml.includes("<img")) {
        items.push({
          id: `oq_${items.length + 1}`,
          number: items.length + 1,
          ticketHint: currentItem.ticketHint,
          question: qText || `Вопрос ${items.length + 1} (см. изображение)`,
          questionHtml: qHtml || escapeHtml(qText),
          referenceAnswer: currentItem.answerTextLines.join("\n\n").trim(),
          // Сохраняем точное чередование «термин — картинка, термин — картинка» в referenceAnswerHtml!
          referenceAnswerHtml: currentItem.answerHtmlBlocks.join("").trim(),
          images: currentItem.questionImages
        });
      }
      currentItem = null;
      answerStarted = false;
    };

    for (const line of lines) {
      const txt = line.text;

      const ticketMatch = txt.match(TICKET_HEADER_RE);
      if (ticketMatch) {
        pushCurrent();
        detectedExplicitTicketNumber = parseInt(ticketMatch[1], 10);
        continue;
      }

      const ansPrefix = txt.match(ANSWER_PREFIX_RE);
      if (ansPrefix && currentItem) {
        answerStarted = true;
        const bodyTxt = ansPrefix[1].trim();
        const rawPrefix = line.rawText.match(/^\s*(?:Ответ|Эталонный\s+ответ|Решение|Пояснение)\s*[:.\-]\s*/i);
        const pLen = rawPrefix ? rawPrefix[0].length : 0;
        const cleanHtml = segmentsToRichHtml(line.segments, pLen);
        if (bodyTxt) currentItem.answerTextLines.push(bodyTxt);
        if (cleanHtml) currentItem.answerHtmlBlocks.push(`<div>${cleanHtml}</div>`);
        continue;
      }

      const stats = computeLineStyleStats(line.segments, 0);
      const isBoldLine = line.isHeading || stats.boldRatio >= 0.6;
      const explicitQ = txt.match(EXPLICIT_QUESTION_WORD_RE);
      const qNumMatch = txt.match(OPEN_QUESTION_NUM_RE);
      const isAutoNum = !qNumMatch && line.listMarker && line.listMarker.kind === "number";
      const hasNumber = Boolean(explicitQ || qNumMatch || isAutoNum);

      let isNewQuestion = false;
      if (txt) {
        if (explicitQ) {
          isNewQuestion = true;
        } else if (strategy === "bold_numbered") {
          isNewQuestion = isBoldLine && hasNumber;
        } else if (strategy === "bold") {
          isNewQuestion = isBoldLine && (!currentItem || answerStarted || hasNumber);
        } else if (strategy === "numbered") {
          isNewQuestion = hasNumber;
        }
      }

      if (isNewQuestion) {
        pushCurrent();
        let cleanQ = txt;
        let prefixLen = 0;
        if (explicitQ) {
          cleanQ = explicitQ[2];
          const m = line.rawText.match(/^\s*(?:Вопрос|Задание)\s*(?:№|#)?\s*\d{1,4}\s*[.):\-]\s*/i);
          prefixLen = m ? m[0].length : 0;
        } else if (qNumMatch) {
          cleanQ = qNumMatch[2];
          const m = line.rawText.match(/^\s*\d{1,4}\s*[.):\-]\s*/);
          prefixLen = m ? m[0].length : 0;
        }
        const qHtml = segmentsToRichHtml(line.segments, prefixLen) || escapeHtml(cleanQ || txt);

        currentItem = {
          questionTextParts: [cleanQ || txt],
          questionHtmlParts: [qHtml],
          questionImages: [...line.images],
          answerTextLines: [],
          answerHtmlBlocks: [],
          ticketHint: detectedExplicitTicketNumber
        };
        answerStarted = false;
        continue;
      }

      if (!currentItem) {
        if (txt || line.images.length > 0) {
          currentItem = {
            questionTextParts: txt ? [txt] : [],
            questionHtmlParts: line.html ? [line.html] : [],
            questionImages: [...line.images],
            answerTextLines: [],
            answerHtmlBlocks: [],
            ticketHint: detectedExplicitTicketNumber
          };
          answerStarted = false;
        }
        continue;
      }

      // Если картинка стоит СРАЗУ под заголовком вопроса (до начала текста ответа) — она относится к самому вопросу!
      // А если текст ответа УЖЕ начался (answerStarted === true) — картинка вставляется ИНЛАЙН прямо внутрь ответа
      // (идеально сохраняя структуру «термин 1 — картинка 1, термин 2 — картинка 2»)!
      if (!txt && line.images.length > 0) {
        if (!answerStarted) {
          currentItem.questionImages.push(...line.images);
          currentItem.questionHtmlParts.push(line.html);
        } else {
          currentItem.answerHtmlBlocks.push(`<div>${line.html}</div>`);
        }
        continue;
      }

      if (!answerStarted && isBoldLine && strategy === "bold" && !hasNumber) {
        if (txt) currentItem.questionTextParts.push(txt);
        if (line.html) currentItem.questionHtmlParts.push(line.html);
        if (line.images.length > 0) currentItem.questionImages.push(...line.images);
      } else {
        answerStarted = true;
        if (txt) currentItem.answerTextLines.push(txt);
        if (line.html) currentItem.answerHtmlBlocks.push(`<div>${line.html}</div>`);
      }
    }

    pushCurrent();

    const hasAllExplicitTickets =
      items.length > 0 && items.every((it) => Number.isInteger(it.ticketHint) && it.ticketHint > 0);

    items.forEach((it, idx) => {
      it.ticketNumber = hasAllExplicitTickets
        ? it.ticketHint
        : Math.floor(idx / questionsPerTicket) + 1;
      delete it.ticketHint;
    });

    return {
      questions: items,
      detectedStrategy: strategy,
      ticketCount: items.length > 0 ? Math.max(...items.map((i) => i.ticketNumber)) : 0
    };
  }

  global.DocxExamParser = {
    parseClosedTestDocx,
    parseOpenTestDocx
  };
})(window);
