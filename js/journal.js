/**
 * ExamJournal (Раздел «📊 Баллы» — Облачный журнал пропусков и оценок группы):
 * - Экран студента: все предметы карточками подряд, плавная цветная шкала пропусков,
 *   расчёт баллов из 30 (порог 3 оценки, округление .5 вверх, ×3 или ×1.5 + ×1.5),
 *   раскрывающийся калькулятор «Сколько до…» (ровная + 2 разбросанные комбинации).
 * - Звёздочки ★ студенту не приходят и не отображаются.
 * - Экран старосты-админа: 3 вкладки («Ввод», «Студенты», «Предметы»), сетка оценок 0–10 и ★,
 *   быстрая отметка пары, автосохранение через 0.4 с с защитой версией и JSON/CSV бэкап.
 */

(function (global) {
  "use strict";

  const AUTOSAVE_DELAY_MS = 400;
  const MAX_HISTORY_ENTRIES = 2000;

  const state = {
    viewMode: "student", // "student" | "admin"
    loading: false,
    errorMsg: "",
    studentPayload: null, // { version, updatedAt, student: {code, name}, subjects: [...] }
    openCalcs: {}, // { [subjectId]: { open: true, kind: "sem"|"lab", target: number|null } }
    openAbsDates: {}, // { [subjectId]: boolean } — раскрыты ли даты пропусков у студента
    inspectedGrades: {}, // { [subjectId]: { kind: "sem"|"lab", idx: number, val: number, date: string } }

    // Состояние админки журнала
    adminJournal: null, // { version, updatedAt, students: [], subjects: [], records: {}, history: [] }
    adminTab: "input", // "input" | "history" | "students" | "subjects"
    selectedSubjectId: "",
    quickLessonMode: false,
    quickLessonKind: "sem", // "sem" | "lab"
    adminEntryDate: "", // "" = текущие дата и время, либо "YYYY-MM-DD" для ввода задним числом
    adminOpenStudentAbs: {}, // { ["code__subjId"]: boolean }
    historyFilterSubj: "ALL",
    historyFilterStudent: "ALL",
    historyFilterKind: "ALL",
    saveStatus: "saved", // "saved" | "saving" | "dirty" | "error"
    saveErrorText: "",
    gradePicker: null // { studentCode, studentName, subjectId, kind: "sem" | "lab" }
  };

  let saveTimerId = null;
  let saveInFlight = false;
  let pendingResave = false;
  let activeRoot = null;
  let activeCtx = null;

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatPts(num) {
    const rounded = Math.round(Number(num) * 100) / 100;
    return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1).replace(/\.0$/, "");
  }

  // Округление среднего до целого, половинки вверх (7.5 -> 8)
  function roundHalfUp(val) {
    return Math.floor(Number(val) + 0.5 + 1e-9);
  }

  // Плавный переход цвета полоски пропусков от зелёного (130°) к красному (0°)
  function getAbsenceColor(absences, limit) {
    if (limit <= 0) {
      return absences === 0 ? "hsl(135, 65%, 44%)" : "hsl(210, 70%, 50%)";
    }
    if (absences > limit) {
      return "hsl(0, 82%, 52%)";
    }
    const ratio = Math.max(0, Math.min(1, absences / limit));
    const hue = Math.round(130 * (1 - ratio));
    return `hsl(${hue}, 74%, 46%)`;
  }

  function pluralAbsencesRu(n) {
    const absN = Math.abs(Number(n) || 0);
    const mod10 = absN % 10;
    const mod100 = absN % 100;
    if (mod10 === 1 && mod100 !== 11) return "пропуск";
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return "пропуска";
    return "пропусков";
  }

  /**
   * Информативная многоуровневая оценка состояния пропусков по предмету:
   * показывает не просто «в норме», а насколько хорошо или тревожно обстоят дела с запасом лимита.
   */
  function evaluateSubjectAbsenceStatus(absences, limit) {
    const abs = Math.max(0, Number(absences) || 0);
    const lim = Math.max(0, Number(limit) || 0);

    if (lim <= 0) {
      if (abs === 0) {
        return {
          level: 0,
          pillCls: "j-abs-pill-ideal",
          pillText: "🌟 Идеально (0)",
          detailText: "Ни одного пропуска — отличная посещаемость!"
        };
      }
      return {
        level: 1,
        pillCls: "j-abs-pill-moderate",
        pillText: `ℹ️ Отмечено: ${abs}`,
        detailText: "Лимит пропусков по этому предмету пока не задан старостой."
      };
    }

    const pct = Math.round((abs / lim) * 100);
    const left = lim - abs;

    if (abs === 0) {
      return {
        level: 0,
        pillCls: "j-abs-pill-ideal",
        pillText: "🌟 Идеально • 0%",
        detailText: `Отлично! Ни одного пропуска — в запасе весь лимит (${lim} ${pluralAbsencesRu(lim)}).`
      };
    }

    if (abs > lim) {
      const over = abs - lim;
      return {
        level: 6,
        pillCls: "j-abs-pill-critical",
        pillText: `🚨 Перебор (+${over})!`,
        detailText: `Плохо: лимит превышен на ${over} ${pluralAbsencesRu(over)} (${pct}% от нормы) — высокий риск недопуска!`
      };
    }

    if (abs === lim) {
      return {
        level: 5,
        pillCls: "j-abs-pill-danger",
        pillText: "🛑 Лимит исчерпан • 100%",
        detailText: `На грани: запаса больше нет (0 из ${lim}). Следующий пропуск станет превышением!`
      };
    }

    if (left === 1 && lim >= 3) {
      return {
        level: 4,
        pillCls: "j-abs-pill-highwarn",
        pillText: `🔥 Опасно • ${pct}%`,
        detailText: `Тревожно: остался последний допустимый пропуск (1 из ${lim} в запасе) — лучше не пропускать.`
      };
    }

    if (abs / lim > 0.5) {
      return {
        level: 3,
        pillCls: "j-abs-pill-warn",
        pillText: `⚠️ Осторожно • ${pct}%`,
        detailText: `Больше половины лимита уже позади: в запасе осталось всего ${left} ${pluralAbsencesRu(left)} из ${lim}.`
      };
    }

    if (abs / lim >= 0.34) {
      return {
        level: 2,
        pillCls: "j-abs-pill-moderate",
        pillText: `👀 Умеренно • ${pct}%`,
        detailText: `Приближаешься к середине лимита — ситуация под контролем, в запасе ещё ${left} ${pluralAbsencesRu(left)}.`
      };
    }

    return {
      level: 1,
      pillCls: "j-abs-pill-good",
      pillText: `✅ Хороший запас • ${pct}%`,
      detailText: `Всё спокойно: израсходовано лишь ${pct}% лимита, в запасе ещё ${left} ${pluralAbsencesRu(left)}.`
    };
  }

  function evaluateOverallAbsenceSummary(enrichedList) {
    if (!enrichedList || enrichedList.length === 0) return null;
    let overCnt = 0;
    let zeroLeftCnt = 0;
    let oneLeftCnt = 0;
    let overHalfCnt = 0;
    let moderateCnt = 0;
    let totalAbs = 0;

    for (const { absInfo, sb } of enrichedList) {
      totalAbs += Math.max(0, Number(sb.absences) || 0);
      if (absInfo.level === 6) overCnt++;
      else if (absInfo.level === 5) zeroLeftCnt++;
      else if (absInfo.level === 4) oneLeftCnt++;
      else if (absInfo.level === 3) overHalfCnt++;
      else if (absInfo.level === 2) moderateCnt++;
    }

    if (overCnt > 0) {
      return { cls: "badge-danger", text: `🚨 Перебор лимита: ${overCnt} предм.` };
    }
    if (zeroLeftCnt > 0) {
      return { cls: "badge-danger", text: `🛑 Запас 0 пропусков: ${zeroLeftCnt} предм.` };
    }
    if (oneLeftCnt > 0) {
      return { cls: "badge-warning", text: `🔥 Остался 1 пропуск: ${oneLeftCnt} предм.` };
    }
    if (overHalfCnt > 0) {
      return { cls: "badge-warning", text: `⚠️ Использовано >50% лимита: ${overHalfCnt} предм.` };
    }
    if (moderateCnt > 0) {
      return { cls: "badge-closed", text: `👀 Умеренно по пропускам (${moderateCnt} предм.)` };
    }
    if (totalAbs === 0) {
      return { cls: "badge-success", text: "🌟 Идеальная посещаемость (0 пропусков)" };
    }
    return { cls: "badge-success", text: "✅ Отличный запас по пропускам" };
  }

  function getGradeChipClass(g) {
    if (g === "*") return "j-grade-star";
    const n = Number(g);
    if (n >= 9) return "j-grade-high";
    if (n >= 7) return "j-grade-good";
    if (n >= 5) return "j-grade-mid";
    return "j-grade-low";
  }

  function getSubjectTypeLabel(type) {
    if (type === "lab") return "лабораторные";
    if (type === "both") return "сем + лаб";
    return "семинары";
  }

  // ==================== МАТЕМАТИКА БАЛЛОВ ИЗ 30 И КАЛЬКУЛЯТОРА «СКОЛЬКО ДО…» ====================

  function calcTypePoints(grades, multiplier) {
    const nums = (grades || []).filter((g) => typeof g === "number" && g >= 0 && g <= 10);
    if (nums.length < 3) {
      return {
        hasEnough: false,
        count: nums.length,
        grades: nums,
        avg: nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0,
        rounded: null,
        points: 0,
        multiplier
      };
    }
    const sum = nums.reduce((a, b) => a + b, 0);
    const avg = sum / nums.length;
    const rounded = roundHalfUp(avg);
    const points = Math.min(30, rounded * multiplier);
    return {
      hasEnough: true,
      count: nums.length,
      grades: nums,
      avg,
      rounded,
      points,
      multiplier
    };
  }

  function calcSubjectSummary(subj) {
    if (subj.type === "sem") {
      const sem = calcTypePoints(subj.semGrades, 3);
      return { totalPoints: Math.min(30, sem.points), sem, lab: null };
    }
    if (subj.type === "lab") {
      const lab = calcTypePoints(subj.labGrades, 3);
      return { totalPoints: Math.min(30, lab.points), sem: null, lab };
    }
    const sem = calcTypePoints(subj.semGrades, 1.5);
    const lab = calcTypePoints(subj.labGrades, 1.5);
    return {
      totalPoints: Math.min(30, sem.points + lab.points),
      sem,
      lab
    };
  }

  /**
   * Генерирует до 3 комбинаций из k оценок (в диапазоне [minG..10], невозрастающих) с суммой targetSum:
   * 1) Самая ровная комбинация (минимальная дисперсия, разброс <= 1)
   * 2) До 2 более «разбросанных» комбинаций с той же суммой
   */
  function generateGradeCombinations(k, targetSum, minG) {
    // Быстро собираем все невозрастающие разбиения targetSum на k слагаемых из [minG..10]
    // При k <= 15 и диапазоне [7..10] или [0..10] ограничиваем обход для мгновенной работы (< 1 мс)
    const allPartitions = [];
    const MAX_COLLECT = 2500;

    function dfs(pos, remSum, maxAllowed, current) {
      if (allPartitions.length >= MAX_COLLECT) return;
      const slotsLeft = k - pos;
      if (slotsLeft === 0) {
        if (remSum === 0) allPartitions.push([...current]);
        return;
      }
      const low = Math.max(minG, remSum - (slotsLeft - 1) * maxAllowed);
      const high = Math.min(maxAllowed, Math.floor(remSum / slotsLeft) + (slotsLeft > 1 ? maxAllowed - minG : 0));
      const actualHigh = Math.min(maxAllowed, remSum - (slotsLeft - 1) * minG);
      if (low > actualHigh) return;

      for (let g = actualHigh; g >= low; g--) {
        current.push(g);
        dfs(pos + 1, remSum - g, g, current);
        current.pop();
        if (allPartitions.length >= MAX_COLLECT) return;
      }
    }

    // Самый ровный вариант всегда можно построить аналитически за O(k), даже если k = 25!
    const baseVal = Math.floor(targetSum / k);
    const extra = targetSum - baseVal * k;
    const evenCombo = [];
    for (let i = 0; i < k; i++) {
      evenCombo.push(i < extra ? baseVal + 1 : baseVal);
    }

    if (k <= 12) {
      dfs(0, targetSum, 10, []);
    }

    if (allPartitions.length === 0) {
      return [evenCombo];
    }

    const mean = targetSum / k;
    const scored = allPartitions.map((arr) => {
      const variance = arr.reduce((acc, x) => acc + (x - mean) * (x - mean), 0);
      return { key: arr.join("+"), arr, variance };
    });

    scored.sort((a, b) => a.variance - b.variance);
    if (scored.length <= 3) {
      return scored.map((s) => s.arr);
    }

    // Выбираем самый ровный, средний по разбросу и самый разбросанный
    const picked = [scored[0]];
    const midIdx = Math.floor(scored.length / 2);
    if (scored[midIdx].key !== picked[0].key) {
      picked.push(scored[midIdx]);
    }
    const last = scored[scored.length - 1];
    if (!picked.some((p) => p.key === last.key)) {
      picked.push(last);
    }
    // Если вдруг средний совпал с первым, доберём второй с конца или второй с начала
    if (picked.length < 3) {
      for (let i = 1; i < scored.length && picked.length < 3; i++) {
        if (!picked.some((p) => p.key === scored[i].key)) {
          picked.push(scored[i]);
        }
      }
    }
    return picked.map((p) => p.arr);
  }

  /**
   * Полный расчёт калькулятора «Сколько до…» для одного типа занятий (семинары ИЛИ лабораторные)
   */
  function computeHowMuchToTarget({ grades, totalLessons, usedLessons, selectedTarget }) {
    const nums = (grades || []).filter((g) => typeof g === "number" && g >= 0 && g <= 10);
    const n = nums.length;
    const curSum = nums.reduce((a, b) => a + b, 0);
    const curRounded = n >= 3 ? roundHalfUp(curSum / n) : null;

    if (!totalLessons || totalLessons <= 0) {
      return {
        status: "no_total",
        message: "Общее число занятий этого типа за семестр ещё не указано старостой."
      };
    }

    if (n >= 3 && curRounded >= 10) {
      return {
        status: "already_max",
        message: "Максимальный балл (10) уже у тебя! Главное — держать среднее не ниже 9.50."
      };
    }

    const rem = Math.max(0, totalLessons - Math.max(n, Number(usedLessons) || 0));

    // Доступные цели: если уже >= 3 оценок — целые числа выше текущей округлённой; иначе от 7 до 10
    const availableTargets = [];
    if (n >= 3) {
      for (let t = curRounded + 1; t <= 10; t++) availableTargets.push(t);
    } else {
      for (let t = 7; t <= 10; t++) availableTargets.push(t);
    }

    const target = availableTargets.includes(Number(selectedTarget))
      ? Number(selectedTarget)
      : availableTargets[0] || 10;

    if (rem === 0) {
      return {
        status: "no_lessons_left",
        rem,
        availableTargets,
        target,
        message: "Занятий этого типа в семестре больше не осталось."
      };
    }

    if (n + rem < 3) {
      return {
        status: "cannot_reach_3",
        rem,
        availableTargets,
        target,
        message: `Осталось занятий: ${rem}, а оценок сейчас ${n} — не успеть набрать минимум 3 оценки для начисления баллов.`
      };
    }

    // Если вдруг оценок >= 3 и среднее уже >= target - 0.5
    if (n >= 3 && 2 * curSum >= (2 * target - 1) * n) {
      return {
        status: "already_reached",
        rem,
        availableTargets,
        target,
        message: `Цель ${target} уже достигнута!`
      };
    }

    const rawMinStudentGrade = n > 0 ? Math.min(...nums) : 7;
    const floorGrade = n < 3 ? Math.min(rawMinStudentGrade, target) : rawMinStudentGrade;

    const minNewCount = Math.max(1, 3 - n);
    const validOptionsByCount = [];

    for (let k = minNewCount; k <= rem; k++) {
      // Условие: (curSum + S) / (n + k) >= target - 0.5  <=>  2*(curSum + S) >= (2*target - 1)*(n + k)
      const rawNeedSum = Math.ceil(((2 * target - 1) * (n + k) - 2 * curSum) / 2);
      const effectiveNeedSum = Math.max(k * floorGrade, rawNeedSum);

      if (effectiveNeedSum <= 10 * k) {
        const combos = generateGradeCombinations(k, effectiveNeedSum, floorGrade);
        validOptionsByCount.push({
          count: k,
          minSumRequired: Math.max(0, rawNeedSum),
          effectiveSum: effectiveNeedSum,
          combos
        });
        if (validOptionsByCount.length >= 3) break;
      }
    }

    if (validOptionsByCount.length === 0) {
      return {
        status: "unreachable",
        rem,
        availableTargets,
        target,
        message: `Цель ${target} недостижима даже со всеми десятками на оставшихся занятиях (${rem} шт.).`
      };
    }

    return {
      status: "ok",
      rem,
      availableTargets,
      target,
      floorGrade,
      hadGrades: n > 0,
      optionsByCount: validOptionsByCount
    };
  }

  // ==================== ОБЛАЧНЫЕ ЗАПРОСЫ И ЛОКАЛЬНЫЙ РЕЗЕРВ ====================

  function buildStudentPayloadFromLocal(code) {
    const jdata = global.ExamStats.readLocalFallbackJournal();
    const st =
      jdata.students.find((s) => String(s.code).toLowerCase() === String(code).toLowerCase()) ||
      jdata.students[0] || { code: "1", name: "Исмаил" };

    const subjects = (jdata.subjects || []).map((sb) => {
      const rec = jdata.records?.[`${st.code}__${sb.id}`] || {
        absences: 0,
        absenceDates: [],
        sem: [],
        semDates: [],
        lab: [],
        labDates: []
      };
      const rawSem = Array.isArray(rec.sem) ? rec.sem : [];
      const rawSemDates = Array.isArray(rec.semDates) ? rec.semDates : [];
      const rawLab = Array.isArray(rec.lab) ? rec.lab : [];
      const rawLabDates = Array.isArray(rec.labDates) ? rec.labDates : [];

      const semGrades = [];
      const semGradeDates = [];
      for (let i = 0; i < rawSem.length; i++) {
        if (typeof rawSem[i] === "number" && rawSem[i] >= 0 && rawSem[i] <= 10) {
          semGrades.push(rawSem[i]);
          semGradeDates.push(String(rawSemDates[i] || ""));
        }
      }

      const labGrades = [];
      const labGradeDates = [];
      for (let i = 0; i < rawLab.length; i++) {
        if (typeof rawLab[i] === "number" && rawLab[i] >= 0 && rawLab[i] <= 10) {
          labGrades.push(rawLab[i]);
          labGradeDates.push(String(rawLabDates[i] || ""));
        }
      }

      const absCnt = Math.max(0, Number(rec.absences) || 0);
      const rawAbsDates = Array.isArray(rec.absenceDates)
        ? rec.absenceDates.map((d) => String(d || ""))
        : [];
      const absenceDates = rawAbsDates.slice(0, absCnt);
      while (absenceDates.length < absCnt) {
        absenceDates.unshift("");
      }

      return {
        id: sb.id,
        name: sb.name,
        type: sb.type,
        absenceLimit: Number(sb.absenceLimit) || 0,
        totalSem: Number(sb.totalSem) || 0,
        totalLab: Number(sb.totalLab) || 0,
        absences: absCnt,
        absenceDates,
        semGrades,
        semGradeDates,
        labGrades,
        labGradeDates,
        semUsedLessons: rawSem.length,
        labUsedLessons: rawLab.length
      };
    });

    return {
      configured: false,
      version: jdata.version || 1,
      updatedAt: jdata.updatedAt,
      student: { code: st.code, name: st.name },
      subjects
    };
  }

  async function fetchStudentJournal() {
    const prof = global.ExamStats.getMyProfile();
    const code = prof.code || "1";

    if (typeof location !== "undefined" && location.protocol !== "file:") {
      try {
        const resp = await fetch("./api/journal", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          body: JSON.stringify({ action: "student_get", code })
        });
        const data = await resp.json();
        if (!resp.ok) {
          throw new Error(data?.error || `Ошибка загрузки баллов (${resp.status})`);
        }
        if (data && data.configured) {
          state.studentPayload = data;
          return data;
        }
      } catch (err) {
        if (!(err instanceof TypeError) && !(err instanceof SyntaxError)) {
          throw err;
        }
      }
    }

    const localData = buildStudentPayloadFromLocal(code);
    state.studentPayload = localData;
    return localData;
  }

  async function fetchAdminJournal(adminPassword) {
    if (typeof location !== "undefined" && location.protocol !== "file:") {
      try {
        const resp = await fetch("./api/journal", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          body: JSON.stringify({ action: "admin_get", adminPassword })
        });
        const data = await resp.json();
        if (!resp.ok) {
          throw new Error(data?.error || `Ошибка загрузки журнала (${resp.status})`);
        }
        if (data && data.configured && data.journal) {
          state.adminJournal = data.journal;
          global.ExamStats.writeLocalFallbackJournal(data.journal);
          ensureValidSelectedSubject();
          return data.journal;
        }
      } catch (err) {
        if (!(err instanceof TypeError) && !(err instanceof SyntaxError)) {
          throw err;
        }
      }
    }

    const localJ = global.ExamStats.readLocalFallbackJournal();
    state.adminJournal = JSON.parse(JSON.stringify(localJ));
    ensureValidSelectedSubject();
    return state.adminJournal;
  }

  function ensureValidSelectedSubject() {
    const subs = state.adminJournal?.subjects || [];
    if (!subs.length) {
      state.selectedSubjectId = "";
      return;
    }
    if (!subs.some((s) => s.id === state.selectedSubjectId)) {
      state.selectedSubjectId = subs[0].id;
    }
  }

  function updateSaveIndicatorDom() {
    const el = document.getElementById("journalSaveIndicator");
    if (!el) return;
    if (state.saveStatus === "saving" || state.saveStatus === "dirty") {
      el.textContent = "⏳ сохранение...";
      el.className = "j-save-status saving";
    } else if (state.saveStatus === "error") {
      el.textContent = `⚠️ ${state.saveErrorText || "ошибка сохранения"}`;
      el.className = "j-save-status error";
    } else {
      el.textContent = "✓ сохранено";
      el.className = "j-save-status saved";
    }
  }

  function pruneOrphanedRecordsInPlace(j) {
    if (!j || !j.records) return;
    const validCodes = new Set((j.students || []).map((s) => String(s.code)));
    const validSubjs = new Set((j.subjects || []).map((s) => String(s.id)));
    for (const key of Object.keys(j.records)) {
      const idx = key.indexOf("__");
      if (idx === -1) {
        delete j.records[key];
        continue;
      }
      const c = key.slice(0, idx);
      const sid = key.slice(idx + 2);
      if (!validCodes.has(c) || !validSubjs.has(sid)) {
        delete j.records[key];
      }
    }
  }

  function scheduleAdminAutosave() {
    if (!state.adminJournal || !activeCtx) return;
    pruneOrphanedRecordsInPlace(state.adminJournal);
    state.saveStatus = "dirty";
    updateSaveIndicatorDom();

    // Мгновенно обновляем локальный резерв
    global.ExamStats.writeLocalFallbackJournal(state.adminJournal);

    if (saveTimerId) clearTimeout(saveTimerId);
    saveTimerId = setTimeout(() => {
      performAdminSaveNow();
    }, AUTOSAVE_DELAY_MS);
  }

  async function performAdminSaveNow() {
    if (!state.adminJournal || !activeCtx) return;
    if (saveInFlight) {
      pendingResave = true;
      return;
    }
    saveInFlight = true;
    state.saveStatus = "saving";
    updateSaveIndicatorDom();

    try {
      const snapshotToSave = JSON.parse(JSON.stringify(state.adminJournal));
      const baseVersion = snapshotToSave.version || 1;

      if (typeof location !== "undefined" && location.protocol !== "file:") {
        const resp = await fetch("./api/journal", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          body: JSON.stringify({
            action: "admin_save",
            adminPassword: activeCtx.adminPassword,
            baseVersion,
            journal: snapshotToSave
          })
        });
        const data = await resp.json();

        if (resp.status === 409 && data?.conflict && data?.journal) {
          state.adminJournal = data.journal;
          global.ExamStats.writeLocalFallbackJournal(data.journal);
          state.saveStatus = "error";
          state.saveErrorText = "обновлено с другого устройства";
          if (activeCtx.showToast) {
            activeCtx.showToast(data.error || "Загружена свежая версия с другого устройства!", "error");
          }
          if (activeRoot && document.body.contains(activeRoot)) {
            drawJournalRoot();
          }
          return;
        }

        if (!resp.ok) {
          throw new Error(data?.error || `Ошибка сохранения (${resp.status})`);
        }

        if (data?.configured && data?.journal) {
          // Обновляем номер версии на актуальный от сервера, не сбивая фокус ввода!
          state.adminJournal.version = data.journal.version;
          state.adminJournal.updatedAt = data.journal.updatedAt;
          global.ExamStats.writeLocalFallbackJournal(state.adminJournal);
        } else {
          state.adminJournal.version = baseVersion + 1;
          global.ExamStats.writeLocalFallbackJournal(state.adminJournal);
        }
      } else {
        state.adminJournal.version = baseVersion + 1;
        state.adminJournal.updatedAt = new Date().toISOString();
        global.ExamStats.writeLocalFallbackJournal(state.adminJournal);
      }

      // Инвалидируем кэш студенческого вида, чтобы при переключении Исмаил сразу видел свежие оценки
      state.studentPayload = null;
      state.saveStatus = "saved";
      state.saveErrorText = "";
      updateSaveIndicatorDom();
    } catch (err) {
      if (err instanceof TypeError || err instanceof SyntaxError) {
        // Офлайн / локальный фолбэк
        state.saveStatus = "saved";
        updateSaveIndicatorDom();
      } else {
        state.saveStatus = "error";
        state.saveErrorText = "ошибка сети";
        updateSaveIndicatorDom();
      }
    } finally {
      saveInFlight = false;
      if (pendingResave) {
        pendingResave = false;
        scheduleAdminAutosave();
      }
    }
  }

  // ==================== ГЛАВНАЯ ТОЧКА ВХОДА РАЗДЕЛА «📊 БАЛЛЫ» ====================

  async function renderJournalMode(root, ctx) {
    activeRoot = root;
    activeCtx = ctx;

    const prof = global.ExamStats.getMyProfile();

    // Если не-админ был в viewMode === "admin", но вышел из админки — возвращаем в вид студента
    if (state.viewMode === "admin" && !ctx.isCreatorAuthed) {
      state.viewMode = "student";
    }

    if (state.viewMode === "admin") {
      if (!state.adminJournal) {
        root.innerHTML = `
          <div class="loading-state">
            <div class="spinner"></div>
            <p>Загружаем облачный журнал группы...</p>
          </div>
        `;
        try {
          await fetchAdminJournal(ctx.adminPassword);
        } catch (err) {
          root.innerHTML = `<div class="card"><p class="form-error">${escapeHtml(err.message || "Ошибка загрузки")}</p></div>`;
          return;
        }
      }
      drawJournalRoot();
      return;
    }

    // Режим студента
    if (!prof.isRegistered && !ctx.isCreatorAuthed) {
      root.innerHTML = `
        <div class="card" style="max-width:440px; margin: 32px auto; text-align:center;">
          <h2 style="margin-bottom:8px;">📊 Мои пропуски и баллы</h2>
          <p class="muted-text" style="margin-bottom:16px;">Войдите по своему номеру (1–13), чтобы увидеть свои оценки, лимиты пропусков и калькулятор.</p>
          <button type="button" class="btn btn-primary" id="journalPromptLoginBtn">Войти по коду</button>
        </div>
      `;
      document.getElementById("journalPromptLoginBtn")?.addEventListener("click", () => {
        document.getElementById("studentWelcomeModal")?.classList.remove("hidden");
      });
      return;
    }

    if (!state.studentPayload || state.studentPayload.student?.code !== prof.code) {
      root.innerHTML = `
        <div class="loading-state">
          <div class="spinner"></div>
          <p>Загружаем твои баллы и пропуски...</p>
        </div>
      `;
      try {
        await fetchStudentJournal();
      } catch (err) {
        state.errorMsg = err.message || "Не удалось загрузить данные.";
      }
    }

    drawJournalRoot();
  }

  function drawJournalRoot() {
    if (!activeRoot) return;
    if (state.viewMode === "admin" && activeCtx?.isCreatorAuthed) {
      renderAdminScreen(activeRoot);
    } else {
      renderStudentScreen(activeRoot);
    }
  }

  // ==================== ФОРМАТИРОВАНИЕ ДАТ ОЦЕНОК, ПРОПУСКОВ И ИСТОРИИ ====================

  const RU_MONTHS_GEN = [
    "января", "февраля", "марта", "апреля", "мая", "июня",
    "июля", "августа", "сентября", "октября", "ноября", "декабря"
  ];
  const RU_WEEKDAYS_SHORT = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];

  function formatStampDetailedRu(dateStr) {
    if (!dateStr) return "внесено ранее (дата не была записана)";
    // Если записана только дата YYYY-MM-DD (задним числом)
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      const [y, m, d] = dateStr.split("-").map(Number);
      const dt = new Date(y, m - 1, d, 12, 0, 0);
      return `${d} ${RU_MONTHS_GEN[m - 1] || ""} ${y} (${RU_WEEKDAYS_SHORT[dt.getDay()]})`;
    }
    const dt = new Date(dateStr);
    if (isNaN(dt.getTime())) return String(dateStr);
    const d = dt.getDate();
    const m = dt.getMonth();
    const y = dt.getFullYear();
    const hh = String(dt.getHours()).padStart(2, "0");
    const mm = String(dt.getMinutes()).padStart(2, "0");
    const wd = RU_WEEKDAYS_SHORT[dt.getDay()];
    return `${d} ${RU_MONTHS_GEN[m] || ""} ${y} в ${hh}:${mm} (${wd})`;
  }

  function formatStampShortRu(dateStr) {
    if (!dateStr) return "ранее";
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      const [y, m, d] = dateStr.split("-");
      return `${d}.${m}.${y.slice(2)}`;
    }
    const dt = new Date(dateStr);
    if (isNaN(dt.getTime())) return String(dateStr);
    const dd = String(dt.getDate()).padStart(2, "0");
    const mo = String(dt.getMonth() + 1).padStart(2, "0");
    const hh = String(dt.getHours()).padStart(2, "0");
    const mm = String(dt.getMinutes()).padStart(2, "0");
    return `${dd}.${mo} ${hh}:${mm}`;
  }

  function getCurrentAdminStamp() {
    if (state.adminEntryDate && /^\d{4}-\d{2}-\d{2}$/.test(state.adminEntryDate)) {
      return state.adminEntryDate;
    }
    return new Date().toISOString();
  }

  function appendAdminHistory({ kind, studentCode, studentName, subjectId, subjectName, text, at }) {
    if (!state.adminJournal) return;
    if (!Array.isArray(state.adminJournal.history)) {
      state.adminJournal.history = [];
    }
    state.adminJournal.history.unshift({
      id: `h_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      at: at || getCurrentAdminStamp(),
      kind: kind || "info",
      studentCode: String(studentCode || ""),
      studentName: String(studentName || ""),
      subjectId: String(subjectId || ""),
      subjectName: String(subjectName || ""),
      text: String(text || "").slice(0, 180)
    });
    if (state.adminJournal.history.length > MAX_HISTORY_ENTRIES) {
      state.adminJournal.history.length = MAX_HISTORY_ENTRIES;
    }
  }

  // ==================== ЭКРАН СТУДЕНТА ====================

  function renderGradeChainLine(subjId, kindKey, label, calcInfo, gradeDates, isDual) {
    if (!calcInfo) return "";
    const inspected = state.inspectedGrades[subjId];
    const datesArr = Array.isArray(gradeDates) ? gradeDates : [];

    const pillsHtml = calcInfo.grades.length
      ? calcInfo.grades
          .map((g, idx) => {
            const isSelected =
              inspected && inspected.kind === kindKey && inspected.idx === idx;
            const dStr = datesArr[idx] || "";
            return `<button
              type="button"
              class="j-mini-grade ${getGradeChipClass(g)} ${isSelected ? "is-selected" : ""} js-student-tap-grade"
              data-sid="${escapeHtml(subjId)}"
              data-kind="${escapeHtml(kindKey)}"
              data-gidx="${idx}"
              data-gval="${g}"
              data-gdate="${escapeHtml(dStr)}"
              title="Нажмите, чтобы узнать дату получения оценки"
            >${g}</button>`;
          })
          .join(" ")
      : `<span class="muted-text">нет оценок</span>`;

    if (!calcInfo.hasEnough) {
      return `
        <div class="j-formula-row">
          <span class="j-formula-label">${escapeHtml(label)}:</span>
          <span class="j-formula-pills">${pillsHtml}</span>
          <span class="muted-text">→ баллы пойдут с 3 оценок${calcInfo.count > 0 ? ` (ещё ${3 - calcInfo.count})` : ""}</span>
        </div>
      `;
    }

    const multStr = isDual ? "1.5" : "3";
    return `
      <div class="j-formula-row">
        <span class="j-formula-label">${escapeHtml(label)}:</span>
        <span class="j-formula-pills">${pillsHtml}</span>
        <span class="j-formula-math">→ среднее ${calcInfo.avg.toFixed(2)} → ${calcInfo.rounded} × ${multStr} = <strong>${formatPts(calcInfo.points)}</strong></span>
      </div>
    `;
  }

  function renderCalculatorBlockHtml(subj) {
    const calcState = state.openCalcs[subj.id];
    if (!calcState || !calcState.open) return "";

    const activeKind =
      subj.type === "both"
        ? calcState.kind === "lab"
          ? "lab"
          : "sem"
        : subj.type === "lab"
        ? "lab"
        : "sem";

    const grades = activeKind === "lab" ? subj.labGrades : subj.semGrades;
    const totalLessons = activeKind === "lab" ? subj.totalLab : subj.totalSem;
    const usedLessons = activeKind === "lab" ? subj.labUsedLessons : subj.semUsedLessons;

    const res = computeHowMuchToTarget({
      grades,
      totalLessons,
      usedLessons,
      selectedTarget: calcState.target
    });

    const typeSwitchHtml =
      subj.type === "both"
        ? `
          <div style="display:flex; gap:8px; margin-bottom:12px;">
            <button type="button" class="btn btn-sm ${activeKind === "sem" ? "btn-primary" : "btn-secondary"} js-calc-switch-kind" data-sid="${escapeHtml(subj.id)}" data-kind="sem">
              Семинары
            </button>
            <button type="button" class="btn btn-sm ${activeKind === "lab" ? "btn-primary" : "btn-secondary"} js-calc-switch-kind" data-sid="${escapeHtml(subj.id)}" data-kind="lab">
              Лабораторные
            </button>
          </div>
        `
        : "";

    if (res.status === "no_total" || res.status === "already_max") {
      return `
        <div class="j-calc-box">
          ${typeSwitchHtml}
          <div class="muted-text" style="font-weight:600;">${escapeHtml(res.message)}</div>
        </div>
      `;
    }

    const targetsRowHtml =
      res.availableTargets && res.availableTargets.length
        ? `
          <div style="margin-bottom: 14px;">
            <div class="muted-text" style="font-size:0.9rem; margin-bottom:8px;">
              Осталось занятий: <strong>${res.rem}</strong>. Хочу получить:
            </div>
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
              ${res.availableTargets
                .map(
                  (t) => `
                  <button
                    type="button"
                    class="j-target-btn ${t === res.target ? "active" : ""} js-calc-pick-target"
                    data-sid="${escapeHtml(subj.id)}"
                    data-target="${t}"
                  >${t}</button>
                `
                )
                .join("")}
            </div>
          </div>
        `
        : "";

    if (res.status !== "ok") {
      return `
        <div class="j-calc-box">
          ${typeSwitchHtml}
          ${targetsRowHtml}
          <div class="muted-text" style="font-weight:600;">${escapeHtml(res.message)}</div>
        </div>
      `;
    }

    const countWord = (k) => {
      const mod10 = k % 10;
      const mod100 = k % 100;
      if (mod10 === 1 && mod100 !== 11) return "оценка";
      if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return "оценки";
      return "оценок";
    };

    const combosHtml = res.optionsByCount
      .map(
        (opt) => `
        <div style="margin-bottom: 12px;">
          <div style="font-size:0.92rem; margin-bottom:6px;">
            <strong>${opt.count} ${countWord(opt.count)}</strong>
            <span class="muted-text">(сумма не меньше ${opt.effectiveSum})</span>
          </div>
          <div style="display:flex; flex-wrap:wrap; gap:8px;">
            ${opt.combos
              .map(
                (arr) => `
                <span class="j-combo-pill">${arr.join(" + ")}</span>
              `
              )
              .join("")}
          </div>
        </div>
      `
      )
      .join("");

    const footerNote = res.hadGrades
      ? `Ниже твоей самой низкой оценки (${res.floorGrade}) не предлагаю. Оценки выше подойдут тоже.`
      : `Предлагаются оценки не ниже 7. Оценки выше подойдут тоже.`;

    return `
      <div class="j-calc-box">
        ${typeSwitchHtml}
        ${targetsRowHtml}
        ${combosHtml}
        <div class="muted-text" style="font-size:0.84rem; margin-top:6px;">
          ${escapeHtml(footerNote)}
        </div>
      </div>
    `;
  }

  function renderStudentScreen(root) {
    const prof = global.ExamStats.getMyProfile();
    const canSeeAdmin = Boolean(prof.isOwner || activeCtx?.isCreatorAuthed);
    const payload = state.studentPayload;
    const officialName = payload?.student?.name || prof.codeName || "";
    const studentName = prof.name || officialName || "Студент";
    const showOfficialTag = officialName && officialName.toLowerCase() !== studentName.toLowerCase();
    const subjects = payload?.subjects || [];

    // Сводная аналитика по всем предметам студента
    let totalPtsSum = 0;

    const enrichedSubjects = subjects.map((sb) => {
      const summary = calcSubjectSummary(sb);
      const absInfo = evaluateSubjectAbsenceStatus(sb.absences, sb.absenceLimit);
      totalPtsSum += summary.totalPoints;
      return { sb, summary, absInfo };
    });

    const overallAbsSummary = evaluateOverallAbsenceSummary(enrichedSubjects);
    const avgAdmission =
      subjects.length > 0 ? (totalPtsSum / subjects.length).toFixed(1).replace(/\.0$/, "") : "0";

    root.innerHTML = `
      <div class="j-header-bar">
        <div>
          <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
            <h1 class="page-title" style="margin:0;">${escapeHtml(studentName)}</h1>
            ${
              showOfficialTag
                ? `<span class="badge badge-open">#${escapeHtml(prof.code)} • ${escapeHtml(officialName)}</span>`
                : ""
            }
            ${
              subjects.length > 0
                ? `<span class="badge badge-closed">Средний допуск: ${avgAdmission} / 30</span>`
                : ""
            }
            ${
              overallAbsSummary
                ? `<span class="badge ${overallAbsSummary.cls}">${escapeHtml(overallAbsSummary.text)}</span>`
                : ""
            }
          </div>
          <p class="muted-text" style="font-size:0.88rem; margin-top:4px;">
            Нажми на любую оценку или на строку «Не был», чтобы узнать точную дату и время получения
          </p>
        </div>

        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
          ${
            canSeeAdmin
              ? `<button type="button" class="btn btn-open btn-sm" id="journalOpenAdminBtn">
                  ⚙️ Управление журналом
                </button>`
              : ""
          }
          <button type="button" class="btn btn-secondary btn-sm" id="journalRefreshStudentBtn">
            🔄 Обновить
          </button>
          <button type="button" class="btn btn-secondary btn-sm" id="journalLogoutStudentBtn">
            Выйти
          </button>
        </div>
      </div>

      ${
        state.errorMsg
          ? `<div class="card" style="border-left:4px solid var(--danger); margin-bottom:16px;"><p class="form-error">${escapeHtml(state.errorMsg)}</p></div>`
          : ""
      }

      ${
        enrichedSubjects.length === 0
          ? `
            <div class="card" style="text-align:center; padding: 42px 20px;">
              <div style="font-size:2.4rem; margin-bottom:8px;">📋</div>
              <h3 style="margin-bottom:6px;">Предметы семестра пока не добавлены</h3>
              <p class="muted-text" style="max-width:460px; margin:0 auto 16px;">
                Как только староста добавит предметы и выставит первые оценки или пропуски, здесь появятся все твои карточки.
              </p>
              ${
                canSeeAdmin
                  ? `<button type="button" class="btn btn-primary" id="journalEmptyGoAdminBtn">
                      ➕ Открыть управление журналом и добавить предметы
                    </button>`
                  : ""
              }
            </div>
          `
          : `
            <div class="j-subjects-stack">
              ${enrichedSubjects
                .map(({ sb, summary, absInfo }) => {
                  const limit = sb.absenceLimit;
                  const abs = sb.absences;
                  const pct =
                    limit > 0
                      ? Math.min(100, Math.round((abs / limit) * 100))
                      : abs > 0
                      ? 100
                      : 0;
                  const barColor = getAbsenceColor(abs, limit);
                  const isOver = limit > 0 && abs > limit;
                  const calcOpen = Boolean(state.openCalcs[sb.id]?.open);
                  const absDatesOpen = Boolean(state.openAbsDates[sb.id]);
                  const absDatesList = Array.isArray(sb.absenceDates) ? sb.absenceDates : [];
                  const inspectedG = state.inspectedGrades[sb.id];

                  const ptsBadgeCls =
                    summary.totalPoints >= 24
                      ? "j-pts-high"
                      : summary.totalPoints >= 18
                      ? "j-pts-mid"
                      : "j-pts-neutral";

                  return `
                    <div class="card j-subject-card ${isOver ? "j-card-overlimit" : ""}">
                      <div class="j-card-top">
                        <h2 class="j-subj-title">${escapeHtml(sb.name)}</h2>
                        <span class="j-subj-type">${escapeHtml(getSubjectTypeLabel(sb.type))}</span>
                      </div>

                      <!-- Пропуски с подробной оценкой и раскрытием дат по нажатию -->
                      <div class="j-absence-block">
                        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:7px;">
                          <button
                            type="button"
                            class="j-abs-tap-trigger js-toggle-abs-dates"
                            data-sid="${escapeHtml(sb.id)}"
                            title="Нажмите, чтобы посмотреть даты пропусков"
                          >
                            <span>Не был: <strong>${abs}</strong> ${limit > 0 ? `из ${limit}` : "(лимит не задан)"}</span>
                            ${
                              abs > 0
                                ? `<span class="j-when-pill">${absDatesOpen ? "▲ Скрыть даты" : "🕒 Когда?"}</span>`
                                : ""
                            }
                          </button>
                          <span class="j-abs-status-pill ${absInfo.pillCls}">${escapeHtml(absInfo.pillText)}</span>
                        </div>
                        <div class="j-absence-track">
                          <div class="j-absence-fill" style="width:${pct}%; background:${barColor};"></div>
                        </div>
                        <div class="j-abs-detail-note ${absInfo.pillCls}-note">
                          ${escapeHtml(absInfo.detailText)}
                        </div>

                        ${
                          absDatesOpen
                            ? `
                              <div class="j-stamp-drawer">
                                <div class="j-stamp-drawer-head">
                                  <span>📅 Даты пропусков («не был») по предмету:</span>
                                  <button type="button" class="j-stamp-close js-toggle-abs-dates" data-sid="${escapeHtml(sb.id)}">✕</button>
                                </div>
                                ${
                                  abs === 0
                                    ? `<div class="muted-text" style="font-size:0.84rem;">У тебя нет ни одного пропуска по этому предмету!</div>`
                                    : `<div class="j-abs-dates-grid">
                                        ${Array.from({ length: abs })
                                          .map(
                                            (_, idx) => `
                                            <div class="j-abs-date-item">
                                              <span class="j-abs-date-num">#${idx + 1} не был</span>
                                              <span class="j-abs-date-val">${escapeHtml(formatStampDetailedRu(absDatesList[idx] || ""))}</span>
                                            </div>
                                          `
                                          )
                                          .join("")}
                                      </div>`
                                }
                              </div>
                            `
                            : ""
                        }
                      </div>

                      <!-- Баллы из 30 + интерактивные плашки оценок с датой по клику -->
                      <div class="j-points-block">
                        <div style="display:flex; align-items:baseline; gap:8px; margin-bottom:6px;">
                          <span style="font-size:1.02rem;">Баллы:</span>
                          <span class="j-pts-value ${ptsBadgeCls}">${formatPts(summary.totalPoints)}</span>
                          <span class="muted-text" style="font-size:0.95rem;">из 30</span>
                        </div>

                        ${
                          sb.type !== "lab"
                            ? renderGradeChainLine(sb.id, "sem", "Семинар", summary.sem, sb.semGradeDates, sb.type === "both")
                            : ""
                        }
                        ${
                          sb.type !== "sem"
                            ? renderGradeChainLine(sb.id, "lab", "Лаб", summary.lab, sb.labGradeDates, sb.type === "both")
                            : ""
                        }

                        ${
                          inspectedG
                            ? `
                              <div class="j-grade-stamp-callout">
                                <div>
                                  <strong>🕒 ${inspectedG.kind === "lab" ? "Лабораторная" : "Семинар"} — оценка ${escapeHtml(inspectedG.val)}</strong>
                                  <span class="j-grade-stamp-order">(${inspectedG.idx + 1}-я по счёту)</span>:
                                  <span class="j-grade-stamp-time">${escapeHtml(formatStampDetailedRu(inspectedG.date))}</span>
                                </div>
                                <button type="button" class="j-stamp-close js-close-grade-stamp" data-sid="${escapeHtml(sb.id)}">✕</button>
                              </div>
                            `
                            : ""
                        }
                      </div>

                      <div style="margin-top: 14px;">
                        <button
                          type="button"
                          class="j-calc-toggle-btn js-toggle-calc"
                          data-sid="${escapeHtml(sb.id)}"
                        >
                          ${calcOpen ? "Скрыть подсчёт" : "Сколько до…"}
                        </button>
                      </div>

                      ${renderCalculatorBlockHtml(sb)}
                    </div>
                  `;
                })
                .join("")}
            </div>
          `
      }
    `;

    const enterAdminHandler = () => {
      if (activeCtx?.isCreatorAuthed) {
        state.viewMode = "admin";
        renderJournalMode(root, activeCtx);
      } else if (activeCtx?.onRequestAdminAuth) {
        activeCtx.onRequestAdminAuth(async () => {
          state.viewMode = "admin";
          await renderJournalMode(root, { ...activeCtx, isCreatorAuthed: true });
        });
      }
    };

    document.getElementById("journalOpenAdminBtn")?.addEventListener("click", enterAdminHandler);
    document.getElementById("journalEmptyGoAdminBtn")?.addEventListener("click", enterAdminHandler);

    document.getElementById("journalRefreshStudentBtn")?.addEventListener("click", async () => {
      const btn = document.getElementById("journalRefreshStudentBtn");
      if (btn) btn.disabled = true;
      state.errorMsg = "";
      try {
        await fetchStudentJournal();
        drawJournalRoot();
        if (activeCtx?.showToast) activeCtx.showToast("Данные обновлены!", "success");
      } catch (err) {
        state.errorMsg = err.message || "Ошибка обновления";
        drawJournalRoot();
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    document.getElementById("journalLogoutStudentBtn")?.addEventListener("click", () => {
      if (confirm("Выйти из своего профиля на этом устройстве?")) {
        activeCtx?.onLogoutStudent?.();
      }
    });

    root.querySelectorAll(".js-toggle-abs-dates").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sid = btn.getAttribute("data-sid");
        state.openAbsDates[sid] = !state.openAbsDates[sid];
        renderStudentScreen(root);
      });
    });

    root.querySelectorAll(".js-student-tap-grade").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sid = btn.getAttribute("data-sid");
        const kind = btn.getAttribute("data-kind") === "lab" ? "lab" : "sem";
        const idx = parseInt(btn.getAttribute("data-gidx"), 10) || 0;
        const val = btn.getAttribute("data-gval");
        const date = btn.getAttribute("data-gdate") || "";
        const cur = state.inspectedGrades[sid];
        if (cur && cur.kind === kind && cur.idx === idx) {
          delete state.inspectedGrades[sid];
        } else {
          state.inspectedGrades[sid] = { kind, idx, val, date };
        }
        renderStudentScreen(root);
      });
    });

    root.querySelectorAll(".js-close-grade-stamp").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sid = btn.getAttribute("data-sid");
        delete state.inspectedGrades[sid];
        renderStudentScreen(root);
      });
    });

    root.querySelectorAll(".js-toggle-calc").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sid = btn.getAttribute("data-sid");
        const cur = state.openCalcs[sid];
        if (cur?.open) {
          state.openCalcs[sid] = { ...cur, open: false };
        } else {
          state.openCalcs[sid] = { open: true, kind: cur?.kind || "sem", target: cur?.target || null };
        }
        renderStudentScreen(root);
      });
    });

    root.querySelectorAll(".js-calc-switch-kind").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sid = btn.getAttribute("data-sid");
        const kind = btn.getAttribute("data-kind") === "lab" ? "lab" : "sem";
        state.openCalcs[sid] = { open: true, kind, target: null };
        renderStudentScreen(root);
      });
    });

    root.querySelectorAll(".js-calc-pick-target").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sid = btn.getAttribute("data-sid");
        const target = parseInt(btn.getAttribute("data-target"), 10);
        state.openCalcs[sid] = { ...(state.openCalcs[sid] || {}), open: true, target };
        renderStudentScreen(root);
      });
    });
  }

  // ==================== ЭКРАН АДМИНА (4 ВКЛАДКИ: ВВОД, ИСТОРИЯ, СТУДЕНТЫ, ПРЕДМЕТЫ) ====================

  function getOrCreateRecord(studentCode, subjectId) {
    const key = `${studentCode}__${subjectId}`;
    if (!state.adminJournal.records[key]) {
      state.adminJournal.records[key] = {
        absences: 0,
        absenceDates: [],
        sem: [],
        semDates: [],
        lab: [],
        labDates: []
      };
    }
    const rec = state.adminJournal.records[key];
    if (!Array.isArray(rec.sem)) rec.sem = [];
    if (!Array.isArray(rec.semDates)) rec.semDates = [];
    while (rec.semDates.length < rec.sem.length) rec.semDates.push("");
    if (rec.semDates.length > rec.sem.length) rec.semDates.length = rec.sem.length;

    if (!Array.isArray(rec.lab)) rec.lab = [];
    if (!Array.isArray(rec.labDates)) rec.labDates = [];
    while (rec.labDates.length < rec.lab.length) rec.labDates.push("");
    if (rec.labDates.length > rec.lab.length) rec.labDates.length = rec.lab.length;

    rec.absences = Math.max(0, Number(rec.absences) || 0);
    if (!Array.isArray(rec.absenceDates)) rec.absenceDates = [];
    while (rec.absenceDates.length < rec.absences) rec.absenceDates.unshift("");
    if (rec.absenceDates.length > rec.absences) rec.absenceDates.length = rec.absences;

    return rec;
  }

  function renderAdminScreen(root) {
    ensureValidSelectedSubject();
    if (!Array.isArray(state.adminJournal.history)) {
      state.adminJournal.history = [];
    }
    const histCount = state.adminJournal.history.length;

    root.innerHTML = `
      <div class="j-admin-topbar">
        <span id="journalSaveIndicator" class="j-save-status saved">✓ сохранено</span>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button type="button" class="btn btn-secondary btn-sm" id="journalBackToMyCardsBtn">
            👁️ Мои баллы
          </button>
          <button type="button" class="btn btn-secondary btn-sm" id="journalAdminExitBtn">
            Выйти
          </button>
        </div>
      </div>

      <div class="j-admin-tabs">
        <button type="button" class="j-admin-tab ${state.adminTab === "input" ? "active" : ""}" data-jtab="input">
          Ввод
        </button>
        <button type="button" class="j-admin-tab ${state.adminTab === "history" ? "active" : ""}" data-jtab="history">
          История${histCount > 0 ? ` (${histCount})` : ""}
        </button>
        <button type="button" class="j-admin-tab ${state.adminTab === "students" ? "active" : ""}" data-jtab="students">
          Студенты
        </button>
        <button type="button" class="j-admin-tab ${state.adminTab === "subjects" ? "active" : ""}" data-jtab="subjects">
          Предметы
        </button>
      </div>

      <div id="journalAdminTabBody"></div>
      ${renderGradePickerSheetHtml()}
    `;

    updateSaveIndicatorDom();

    document.getElementById("journalBackToMyCardsBtn")?.addEventListener("click", async () => {
      state.viewMode = "student";
      state.studentPayload = null;
      await renderJournalMode(root, activeCtx);
    });

    document.getElementById("journalAdminExitBtn")?.addEventListener("click", () => {
      state.viewMode = "student";
      activeCtx?.onExitAdmin?.();
    });

    root.querySelectorAll(".j-admin-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.adminTab = btn.getAttribute("data-jtab");
        renderAdminScreen(root);
      });
    });

    const bodyEl = document.getElementById("journalAdminTabBody");
    if (state.adminTab === "input") renderAdminInputTab(bodyEl, root);
    else if (state.adminTab === "history") renderAdminHistoryTab(bodyEl, root);
    else if (state.adminTab === "students") renderAdminStudentsTab(bodyEl, root);
    else if (state.adminTab === "subjects") renderAdminSubjectsTab(bodyEl, root);

    bindGradePickerSheetEvents(root);
  }

  function renderAdminInputTab(container, root) {
    const j = state.adminJournal;
    const subjects = j.subjects || [];
    const students = j.students || [];

    if (subjects.length === 0) {
      container.innerHTML = `
        <div class="card" style="text-align:center; padding: 36px 20px;">
          <h3 style="margin-bottom:8px;">Добавьте первый предмет семестра</h3>
          <p class="muted-text" style="margin-bottom:16px;">Список из ${students.length} студентов группы уже готов! Осталось добавить предметы и лимиты пропусков.</p>
          <button type="button" class="btn btn-primary" id="jGoAddFirstSubjectBtn">➕ Перейти во вкладку «Предметы»</button>
        </div>
      `;
      document.getElementById("jGoAddFirstSubjectBtn")?.addEventListener("click", () => {
        state.adminTab = "subjects";
        renderAdminScreen(root);
      });
      return;
    }

    const subj = subjects.find((s) => s.id === state.selectedSubjectId) || subjects[0];
    const hasSem = subj.type === "sem" || subj.type === "both";
    const hasLab = subj.type === "lab" || subj.type === "both";
    const effectiveQuickKind =
      subj.type === "both" ? state.quickLessonKind : hasLab ? "lab" : "sem";

    container.innerHTML = `
      <div style="display:flex; gap:10px; align-items:center; flex-wrap:wrap; margin-bottom:10px;">
        <select id="jAdminSubjectSelect" class="select-control" style="flex:1; min-width:210px; font-weight:700; font-size:1rem;">
          ${subjects
            .map(
              (s) =>
                `<option value="${escapeHtml(s.id)}" ${s.id === subj.id ? "selected" : ""}>${escapeHtml(s.name)} (${getSubjectTypeLabel(s.type)})</option>`
            )
            .join("")}
        </select>

        <button
          type="button"
          class="btn ${state.quickLessonMode ? "btn-primary" : "btn-secondary"} btn-sm"
          id="jToggleQuickLessonBtn"
          title="Быстро проставить пропуск, ★ или оценку всей группе за сегодняшнюю пару"
        >
          ⚡ ${state.quickLessonMode ? "Обычный вид" : "Быстро за пару"}
        </button>
      </div>

      <!-- Опциональный выбор даты записи (по умолчанию ставится текущая дата и время автоматически) -->
      <div class="j-entry-date-bar">
        <span class="muted-text" style="font-size:0.82rem; font-weight:600;">
          📅 Дата для новых отметок:
          <strong>${state.adminEntryDate ? escapeHtml(formatStampDetailedRu(state.adminEntryDate)) : "Сейчас (автоматически)"}</strong>
        </span>
        <div style="display:flex; align-items:center; gap:6px;">
          <input
            type="date"
            id="jAdminCustomDateInput"
            class="input-control"
            value="${escapeHtml(state.adminEntryDate)}"
            style="width:auto; padding:4px 8px; font-size:0.82rem;"
            title="Можно выбрать прошлую дату, если переносите журнал задним числом"
          />
          ${
            state.adminEntryDate
              ? `<button type="button" class="btn btn-secondary btn-sm" id="jAdminResetDateNowBtn" style="padding:4px 8px; font-size:0.78rem;">Сейчас</button>`
              : ""
          }
        </div>
      </div>

      ${
        state.quickLessonMode && subj.type === "both"
          ? `
            <div style="display:flex; gap:8px; margin-bottom:14px;">
              <button type="button" class="btn btn-sm ${effectiveQuickKind === "sem" ? "btn-primary" : "btn-secondary"} js-quick-kind" data-kind="sem">Пара: Семинар</button>
              <button type="button" class="btn btn-sm ${effectiveQuickKind === "lab" ? "btn-primary" : "btn-secondary"} js-quick-kind" data-kind="lab">Пара: Лабораторная</button>
            </div>
          `
          : ""
      }

      <div class="j-students-input-list">
        ${students
          .map((st) => {
            const recKey = `${st.code}__${subj.id}`;
            const rec = j.records[recKey] || {
              absences: 0,
              absenceDates: [],
              sem: [],
              semDates: [],
              lab: [],
              labDates: []
            };
            const abs = Math.max(0, Number(rec.absences) || 0);
            const absDates = Array.isArray(rec.absenceDates) ? rec.absenceDates : [];
            const lim = subj.absenceLimit;
            const absColor = getAbsenceColor(abs, lim);
            const showAdminAbsList = Boolean(state.adminOpenStudentAbs[recKey]);

            const renderRowGrades = (kind, rowLabel, arr, datesArr) => `
              <div class="j-grade-row">
                <span class="j-grade-row-label">${rowLabel}</span>
                <div class="j-grade-chips-wrap">
                  ${(arr || [])
                    .map((g, gIdx) => {
                      const dStr = (datesArr || [])[gIdx] || "";
                      const dispVal = g === "*" ? "★" : g;
                      return `
                        <button
                          type="button"
                          class="j-grade-chip ${getGradeChipClass(g)} js-del-grade-chip"
                          data-scode="${escapeHtml(st.code)}"
                          data-sname="${escapeHtml(st.name)}"
                          data-kind="${kind}"
                          data-gidx="${gIdx}"
                          data-gval="${dispVal}"
                          data-gdate="${escapeHtml(dStr)}"
                          title="${dispVal} • ${escapeHtml(formatStampDetailedRu(dStr))} (нажмите для удаления)"
                        >${dispVal}</button>
                      `;
                    })
                    .join("")}
                  <button
                    type="button"
                    class="j-grade-add-btn js-open-grade-picker"
                    data-scode="${escapeHtml(st.code)}"
                    data-sname="${escapeHtml(st.name)}"
                    data-kind="${kind}"
                    title="Добавить оценку или ★"
                  >+</button>
                </div>
              </div>
            `;

            const quickBarHtml = state.quickLessonMode
              ? `
                <div class="j-quick-bar">
                  <button type="button" class="btn btn-danger btn-sm js-quick-act" data-scode="${escapeHtml(st.code)}" data-sname="${escapeHtml(st.name)}" data-kind="${effectiveQuickKind}" data-val="ABS">Н (+1 пропуск)</button>
                  <button type="button" class="btn btn-secondary btn-sm js-quick-act" data-scode="${escapeHtml(st.code)}" data-sname="${escapeHtml(st.name)}" data-kind="${effectiveQuickKind}" data-val="*">★ Был</button>
                  ${[7, 8, 9, 10]
                    .map(
                      (num) =>
                        `<button type="button" class="btn btn-secondary btn-sm js-quick-act" data-scode="${escapeHtml(st.code)}" data-sname="${escapeHtml(st.name)}" data-kind="${effectiveQuickKind}" data-val="${num}">${num}</button>`
                    )
                    .join("")}
                </div>
              `
              : "";

            return `
              <div class="card j-admin-student-card">
                <div class="j-admin-student-top">
                  <div style="display:flex; align-items:center; gap:7px; flex-wrap:wrap;">
                    <span class="j-student-code-tag">#${escapeHtml(st.code)}</span>
                    <strong style="font-size:1.05rem;">${escapeHtml(st.name)}</strong>
                    ${
                      abs > 0
                        ? `<button
                            type="button"
                            class="j-when-pill js-admin-toggle-abs-dates"
                            data-rkey="${escapeHtml(recKey)}"
                            title="Посмотреть даты пропусков этого студента"
                          >🕒 ${abs}</button>`
                        : ""
                    }
                  </div>

                  <div class="j-abs-stepper">
                    <button
                      type="button"
                      class="j-step-btn js-abs-delta"
                      data-scode="${escapeHtml(st.code)}"
                      data-sname="${escapeHtml(st.name)}"
                      data-delta="-1"
                      ${abs <= 0 ? "disabled" : ""}
                    >−</button>
                    <span class="j-abs-counter" style="color:${absColor};">
                      ${abs}${lim > 0 ? `/${lim}` : ""}
                    </span>
                    <button
                      type="button"
                      class="j-step-btn js-abs-delta"
                      data-scode="${escapeHtml(st.code)}"
                      data-sname="${escapeHtml(st.name)}"
                      data-delta="1"
                    >+</button>
                  </div>
                </div>

                ${
                  showAdminAbsList && abs > 0
                    ? `
                      <div class="j-admin-abs-chips">
                        ${Array.from({ length: abs })
                          .map((_, aIdx) => {
                            const dStr = absDates[aIdx] || "";
                            return `
                              <span class="j-admin-abs-chip" title="${escapeHtml(formatStampDetailedRu(dStr))}">
                                <span>#${aIdx + 1}: ${escapeHtml(formatStampShortRu(dStr))}</span>
                                <button
                                  type="button"
                                  class="j-admin-abs-del js-admin-del-specific-abs"
                                  data-scode="${escapeHtml(st.code)}"
                                  data-sname="${escapeHtml(st.name)}"
                                  data-aidx="${aIdx}"
                                  title="Удалить именно этот пропуск"
                                >✕</button>
                              </span>
                            `;
                          })
                          .join("")}
                      </div>
                    `
                    : ""
                }

                ${quickBarHtml}
                ${hasSem ? renderRowGrades("sem", "Сем", rec.sem, rec.semDates) : ""}
                ${hasLab ? renderRowGrades("lab", "Лаб", rec.lab, rec.labDates) : ""}
              </div>
            `;
          })
          .join("")}
      </div>
    `;

    document.getElementById("jAdminSubjectSelect")?.addEventListener("change", (e) => {
      state.selectedSubjectId = e.target.value;
      renderAdminScreen(root);
    });

    document.getElementById("jToggleQuickLessonBtn")?.addEventListener("click", () => {
      state.quickLessonMode = !state.quickLessonMode;
      renderAdminScreen(root);
    });

    document.getElementById("jAdminCustomDateInput")?.addEventListener("change", (e) => {
      state.adminEntryDate = e.target.value || "";
      renderAdminScreen(root);
    });

    document.getElementById("jAdminResetDateNowBtn")?.addEventListener("click", () => {
      state.adminEntryDate = "";
      renderAdminScreen(root);
    });

    container.querySelectorAll(".js-quick-kind").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.quickLessonKind = btn.getAttribute("data-kind") === "lab" ? "lab" : "sem";
        renderAdminScreen(root);
      });
    });

    container.querySelectorAll(".js-admin-toggle-abs-dates").forEach((btn) => {
      btn.addEventListener("click", () => {
        const rkey = btn.getAttribute("data-rkey");
        state.adminOpenStudentAbs[rkey] = !state.adminOpenStudentAbs[rkey];
        renderAdminScreen(root);
      });
    });

    container.querySelectorAll(".js-admin-del-specific-abs").forEach((btn) => {
      btn.addEventListener("click", () => {
        const scode = btn.getAttribute("data-scode");
        const sname = btn.getAttribute("data-sname");
        const aIdx = parseInt(btn.getAttribute("data-aidx"), 10);
        const rec = getOrCreateRecord(scode, subj.id);
        if (aIdx >= 0 && aIdx < rec.absences) {
          const removedDate = rec.absenceDates[aIdx] || "";
          rec.absenceDates.splice(aIdx, 1);
          rec.absences = Math.max(0, rec.absences - 1);
          appendAdminHistory({
            kind: "abs_rem",
            studentCode: scode,
            studentName: sname,
            subjectId: subj.id,
            subjectName: subj.name,
            text: `Снят пропуск #${aIdx + 1}${removedDate ? ` (от ${formatStampShortRu(removedDate)})` : ""} • стало ${rec.absences}`
          });
          scheduleAdminAutosave();
          renderAdminScreen(root);
        }
      });
    });

    container.querySelectorAll(".js-abs-delta").forEach((btn) => {
      btn.addEventListener("click", () => {
        const scode = btn.getAttribute("data-scode");
        const sname = btn.getAttribute("data-sname");
        const delta = parseInt(btn.getAttribute("data-delta"), 10) || 0;
        const rec = getOrCreateRecord(scode, subj.id);
        const stamp = getCurrentAdminStamp();

        if (delta > 0) {
          rec.absences += 1;
          rec.absenceDates.push(stamp);
          appendAdminHistory({
            kind: "abs_add",
            studentCode: scode,
            studentName: sname,
            subjectId: subj.id,
            subjectName: subj.name,
            at: stamp,
            text: `+1 не был (стало ${rec.absences}${subj.absenceLimit ? ` из ${subj.absenceLimit}` : ""})`
          });
        } else if (delta < 0 && rec.absences > 0) {
          const poppedDate = rec.absenceDates.pop() || "";
          rec.absences = Math.max(0, rec.absences - 1);
          appendAdminHistory({
            kind: "abs_rem",
            studentCode: scode,
            studentName: sname,
            subjectId: subj.id,
            subjectName: subj.name,
            text: `−1 не был${poppedDate ? ` (снят от ${formatStampShortRu(poppedDate)})` : ""} • стало ${rec.absences}`
          });
        }
        scheduleAdminAutosave();
        renderAdminScreen(root);
      });
    });

    container.querySelectorAll(".js-quick-act").forEach((btn) => {
      btn.addEventListener("click", () => {
        const scode = btn.getAttribute("data-scode");
        const sname = btn.getAttribute("data-sname");
        const kind = btn.getAttribute("data-kind") === "lab" ? "lab" : "sem";
        const kindLabel = kind === "lab" ? "лаб" : "семинар";
        const val = btn.getAttribute("data-val");
        const rec = getOrCreateRecord(scode, subj.id);
        const stamp = getCurrentAdminStamp();

        if (val === "ABS") {
          rec.absences += 1;
          rec.absenceDates.push(stamp);
          appendAdminHistory({
            kind: "abs_add",
            studentCode: scode,
            studentName: sname,
            subjectId: subj.id,
            subjectName: subj.name,
            at: stamp,
            text: `+1 не был (стало ${rec.absences}${subj.absenceLimit ? ` из ${subj.absenceLimit}` : ""})`
          });
        } else if (val === "*") {
          rec[kind].push("*");
          rec[`${kind}Dates`].push(stamp);
          appendAdminHistory({
            kind: "star_add",
            studentCode: scode,
            studentName: sname,
            subjectId: subj.id,
            subjectName: subj.name,
            at: stamp,
            text: `Поставлена ★ — присутствовал (${kindLabel})`
          });
        } else {
          const numVal = parseInt(val, 10);
          rec[kind].push(numVal);
          rec[`${kind}Dates`].push(stamp);
          appendAdminHistory({
            kind: "grade_add",
            studentCode: scode,
            studentName: sname,
            subjectId: subj.id,
            subjectName: subj.name,
            at: stamp,
            text: `Поставлена оценка ${numVal} (${kindLabel})`
          });
        }
        scheduleAdminAutosave();
        renderAdminScreen(root);
      });
    });

    container.querySelectorAll(".js-open-grade-picker").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.gradePicker = {
          studentCode: btn.getAttribute("data-scode"),
          studentName: btn.getAttribute("data-sname"),
          subjectId: subj.id,
          kind: btn.getAttribute("data-kind") === "lab" ? "lab" : "sem"
        };
        renderAdminScreen(root);
      });
    });

    container.querySelectorAll(".js-del-grade-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        const scode = btn.getAttribute("data-scode");
        const sname = btn.getAttribute("data-sname");
        const kind = btn.getAttribute("data-kind") === "lab" ? "lab" : "sem";
        const gIdx = parseInt(btn.getAttribute("data-gidx"), 10);
        const gVal = btn.getAttribute("data-gval");
        const gDate = btn.getAttribute("data-gdate") || "";
        const kindLabel = kind === "lab" ? "лабораторная" : "семинар";

        if (
          !confirm(
            `Отметка «${gVal}» (${kindLabel})\nДата выставления: ${formatStampDetailedRu(gDate)}\n\nУдалить её у студента ${sname}?`
          )
        ) {
          return;
        }
        const rec = getOrCreateRecord(scode, subj.id);
        if (gIdx >= 0 && gIdx < rec[kind].length) {
          rec[kind].splice(gIdx, 1);
          rec[`${kind}Dates`].splice(gIdx, 1);
          appendAdminHistory({
            kind: "grade_del",
            studentCode: scode,
            studentName: sname,
            subjectId: subj.id,
            subjectName: subj.name,
            text: `Удалена отметка «${gVal}» (${kindLabel}${gDate ? `, была от ${formatStampShortRu(gDate)}` : ""})`
          });
          scheduleAdminAutosave();
          renderAdminScreen(root);
        }
      });
    });
  }

  function renderAdminHistoryTab(container, root) {
    const j = state.adminJournal;
    const allHist = Array.isArray(j.history) ? j.history : [];
    const subjects = j.subjects || [];
    const students = j.students || [];

    const approxKb = (JSON.stringify(allHist).length / 1024).toFixed(1);

    const filtered = allHist.filter((h) => {
      if (state.historyFilterSubj !== "ALL" && h.subjectId !== state.historyFilterSubj) {
        return false;
      }
      if (state.historyFilterStudent !== "ALL" && h.studentCode !== state.historyFilterStudent) {
        return false;
      }
      if (state.historyFilterKind === "ABS" && h.kind !== "abs_add" && h.kind !== "abs_rem") {
        return false;
      }
      if (
        state.historyFilterKind === "GRADES" &&
        h.kind !== "grade_add" &&
        h.kind !== "star_add" &&
        h.kind !== "grade_del"
      ) {
        return false;
      }
      return true;
    });

    const getHistBadge = (kind) => {
      if (kind === "abs_add") return { cls: "badge-danger", icon: "📕 Пропуск" };
      if (kind === "abs_rem") return { cls: "badge-success", icon: "📗 Снят пропуск" };
      if (kind === "grade_add") return { cls: "badge-closed", icon: "⭐ Оценка" };
      if (kind === "star_add") return { cls: "badge-open", icon: "★ Был" };
      if (kind === "grade_del") return { cls: "badge-warning", icon: "🗑️ Удаление" };
      return { cls: "badge-closed", icon: "📝 Запись" };
    };

    container.innerHTML = `
      <div class="card" style="margin-bottom: 14px;">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:12px;">
          <div>
            <h3 style="margin:0;">📜 История всех изменений журнала</h3>
            <div class="muted-text" style="font-size:0.82rem; margin-top:2px;">
              Записей: <strong>${allHist.length}</strong> • Занимает всего <strong>~${approxKb} КБ</strong> (текст почти не занимает места)
            </div>
          </div>
          ${
            allHist.length > 0
              ? `<button type="button" class="btn btn-danger btn-sm" id="jClearAllHistoryBtn">
                  🧹 Очистить историю семестра
                </button>`
              : ""
          }
        </div>

        <div class="form-grid">
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">Предмет</label>
            <select id="jHistFilterSubj" class="select-control">
              <option value="ALL" ${state.historyFilterSubj === "ALL" ? "selected" : ""}>Все предметы</option>
              ${subjects
                .map(
                  (s) =>
                    `<option value="${escapeHtml(s.id)}" ${state.historyFilterSubj === s.id ? "selected" : ""}>${escapeHtml(s.name)}</option>`
                )
                .join("")}
            </select>
          </div>

          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">Студент</label>
            <select id="jHistFilterStudent" class="select-control">
              <option value="ALL" ${state.historyFilterStudent === "ALL" ? "selected" : ""}>Все студенты</option>
              ${students
                .map(
                  (st) =>
                    `<option value="${escapeHtml(st.code)}" ${state.historyFilterStudent === st.code ? "selected" : ""}>#${escapeHtml(st.code)} ${escapeHtml(st.name)}</option>`
                )
                .join("")}
            </select>
          </div>

          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">Тип действия</label>
            <select id="jHistFilterKind" class="select-control">
              <option value="ALL" ${state.historyFilterKind === "ALL" ? "selected" : ""}>Все изменения</option>
              <option value="ABS" ${state.historyFilterKind === "ABS" ? "selected" : ""}>Только пропуски («не был»)</option>
              <option value="GRADES" ${state.historyFilterKind === "GRADES" ? "selected" : ""}>Только оценки и ★</option>
            </select>
          </div>
        </div>
      </div>

      ${
        filtered.length === 0
          ? `<div class="card" style="text-align:center; padding:32px 18px;">
              <div class="muted-text">История изменений пока пуста. Каждая новая оценка, ★ или пропуск будут автоматически записываться сюда с датой и временем.</div>
            </div>`
          : `<div class="j-history-list">
              ${filtered
                .map((h) => {
                  const b = getHistBadge(h.kind);
                  return `
                    <div class="card j-history-row">
                      <div class="j-history-main">
                        <div style="display:flex; align-items:center; gap:7px; flex-wrap:wrap; margin-bottom:4px;">
                          <span class="badge ${b.cls}">${b.icon}</span>
                          ${
                            h.studentName
                              ? `<strong>#${escapeHtml(h.studentCode)} ${escapeHtml(h.studentName)}</strong>`
                              : ""
                          }
                          ${
                            h.subjectName
                              ? `<span class="muted-text" style="font-size:0.84rem;">• ${escapeHtml(h.subjectName)}</span>`
                              : ""
                          }
                        </div>
                        <div style="font-size:0.93rem; font-weight:600;">${escapeHtml(h.text)}</div>
                        <div class="muted-text" style="font-size:0.79rem; margin-top:3px;">
                          🕒 ${escapeHtml(formatStampDetailedRu(h.at))}
                        </div>
                      </div>
                      <button
                        type="button"
                        class="j-del-icon-btn js-del-hist-item"
                        data-hid="${escapeHtml(h.id)}"
                        title="Удалить эту запись из истории"
                        style="width:32px; height:32px; font-size:0.85rem;"
                      >✕</button>
                    </div>
                  `;
                })
                .join("")}
            </div>`
      }
    `;

    document.getElementById("jHistFilterSubj")?.addEventListener("change", (e) => {
      state.historyFilterSubj = e.target.value;
      renderAdminScreen(root);
    });
    document.getElementById("jHistFilterStudent")?.addEventListener("change", (e) => {
      state.historyFilterStudent = e.target.value;
      renderAdminScreen(root);
    });
    document.getElementById("jHistFilterKind")?.addEventListener("change", (e) => {
      state.historyFilterKind = e.target.value;
      renderAdminScreen(root);
    });

    document.getElementById("jClearAllHistoryBtn")?.addEventListener("click", () => {
      if (
        !confirm(
          "Очистить всю историю изменений журнала? Сами текущие оценки и пропуски студентов НЕ удалятся."
        )
      ) {
        return;
      }
      state.adminJournal.history = [];
      scheduleAdminAutosave();
      renderAdminScreen(root);
      if (activeCtx?.showToast) activeCtx.showToast("История изменений очищена!", "info");
    });

    container.querySelectorAll(".js-del-hist-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        const hid = btn.getAttribute("data-hid");
        state.adminJournal.history = (state.adminJournal.history || []).filter((x) => x.id !== hid);
        scheduleAdminAutosave();
        renderAdminScreen(root);
      });
    });
  }

  function renderGradePickerSheetHtml() {
    const gp = state.gradePicker;
    if (!gp) return "";
    const kindTitle = gp.kind === "lab" ? "лабораторная" : "семинар";
    const cells = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, "*"];

    return `
      <div class="modal-backdrop" id="jGradePickerBackdrop">
        <div class="j-grade-sheet" role="dialog" aria-modal="true">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
            <strong style="font-size:1.1rem;">${escapeHtml(gp.studentName)} · ${kindTitle}</strong>
            <button type="button" class="modal-close" id="jCloseGradePickerBtn">✕</button>
          </div>
          <div class="muted-text" style="font-size:0.9rem; margin-bottom:14px;">
            Какая оценка? ${state.adminEntryDate ? `(дата: ${escapeHtml(formatStampShortRu(state.adminEntryDate))})` : ""}
          </div>

          <div class="j-grade-picker-grid">
            ${cells
              .map(
                (val) => `
                <button
                  type="button"
                  class="j-picker-cell js-pick-grade-val"
                  data-val="${val}"
                >${val === "*" ? "★" : val}</button>
              `
              )
              .join("")}
          </div>

          <p class="muted-text" style="font-size:0.82rem; margin-top:14px; line-height:1.45;">
            ★ — был на занятии, но не отвечал: занятие считается, оценки нет. Студент звёздочку не видит.
          </p>
        </div>
      </div>
    `;
  }

  function bindGradePickerSheetEvents(root) {
    const backdrop = document.getElementById("jGradePickerBackdrop");
    if (!backdrop) return;

    const close = () => {
      state.gradePicker = null;
      renderAdminScreen(root);
    };

    document.getElementById("jCloseGradePickerBtn")?.addEventListener("click", close);
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) close();
    });

    backdrop.querySelectorAll(".js-pick-grade-val").forEach((btn) => {
      btn.addEventListener("click", () => {
        const gp = state.gradePicker;
        if (!gp) return;
        const raw = btn.getAttribute("data-val");
        const rec = getOrCreateRecord(gp.studentCode, gp.subjectId);
        const stamp = getCurrentAdminStamp();
        const kindLabel = gp.kind === "lab" ? "лаб" : "семинар";
        const subjObj = (state.adminJournal.subjects || []).find((s) => s.id === gp.subjectId);
        const gradeVal = raw === "*" ? "*" : parseInt(raw, 10);

        rec[gp.kind].push(gradeVal);
        rec[`${gp.kind}Dates`].push(stamp);

        appendAdminHistory({
          kind: gradeVal === "*" ? "star_add" : "grade_add",
          studentCode: gp.studentCode,
          studentName: gp.studentName,
          subjectId: gp.subjectId,
          subjectName: subjObj?.name || "",
          at: stamp,
          text:
            gradeVal === "*"
              ? `Поставлена ★ — присутствовал (${kindLabel})`
              : `Поставлена оценка ${gradeVal} (${kindLabel})`
        });

        state.gradePicker = null;
        scheduleAdminAutosave();
        renderAdminScreen(root);
      });
    });
  }

  function renderAdminStudentsTab(container, root) {
    const students = state.adminJournal.students || [];
    // Предлагаем следующий свободный номер по умолчанию
    let nextCode = String(students.length + 1);
    const existingCodes = new Set(students.map((s) => String(s.code)));
    while (existingCodes.has(nextCode)) {
      nextCode = String(Number(nextCode) + 1);
    }

    container.innerHTML = `
      <div class="j-students-input-list" style="margin-bottom: 18px;">
        ${students
          .map(
            (st, idx) => `
            <div class="card j-student-manage-row">
              <span class="j-student-code-num">${escapeHtml(st.code)}</span>
              <input
                type="text"
                class="input-control js-edit-st-name"
                data-idx="${idx}"
                value="${escapeHtml(st.name)}"
                maxlength="48"
                placeholder="Имя студента"
              />
              <button
                type="button"
                class="j-del-icon-btn js-del-journal-student"
                data-idx="${idx}"
                data-sname="${escapeHtml(st.name)}"
                title="Удалить студента и все его оценки/пропуски"
              >✕</button>
            </div>
          `
          )
          .join("")}
      </div>

      <div class="card">
        <h3 style="margin-bottom:10px;">➕ Добавить студента в список группы</h3>
        <form id="jAddStudentForm" style="display:flex; gap:10px; flex-wrap:wrap;">
          <input
            type="text"
            id="jNewStudentCode"
            class="input-control"
            value="${escapeHtml(nextCode)}"
            placeholder="Код (напр. 14)"
            maxlength="24"
            style="max-width: 130px;"
            required
          />
          <input
            type="text"
            id="jNewStudentName"
            class="input-control"
            placeholder="Имя студента"
            maxlength="48"
            style="flex: 1; min-width: 180px;"
            required
          />
          <button type="submit" class="btn btn-primary">Добавить</button>
        </form>
      </div>
    `;

    container.querySelectorAll(".js-edit-st-name").forEach((inp) => {
      inp.addEventListener("input", () => {
        const idx = parseInt(inp.getAttribute("data-idx"), 10);
        const val = inp.value.trim();
        if (state.adminJournal.students[idx] && val) {
          state.adminJournal.students[idx].name = val;
          scheduleAdminAutosave();
        }
      });
    });

    container.querySelectorAll(".js-del-journal-student").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.getAttribute("data-idx"), 10);
        const sname = btn.getAttribute("data-sname");
        if (!confirm(`Удалить студента «${sname}» из журнала? Все связанные с ним пропуски и оценки тоже будут удалены.`)) {
          return;
        }
        state.adminJournal.students.splice(idx, 1);
        pruneOrphanedRecordsInPlace(state.adminJournal);
        scheduleAdminAutosave();
        renderAdminScreen(root);
      });
    });

    document.getElementById("jAddStudentForm")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const code = (document.getElementById("jNewStudentCode")?.value || "").trim();
      const name = (document.getElementById("jNewStudentName")?.value || "").trim();
      if (!code || !name) return;
      if (state.adminJournal.students.some((s) => String(s.code).toLowerCase() === code.toLowerCase())) {
        if (activeCtx?.showToast) activeCtx.showToast(`Код «${code}» уже занят другим студентом!`, "error");
        return;
      }
      state.adminJournal.students.push({ code, name });
      scheduleAdminAutosave();
      renderAdminScreen(root);
    });
  }

  function renderAdminSubjectsTab(container, root) {
    const subjects = state.adminJournal.subjects || [];

    container.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:14px;">
        <span class="muted-text" style="font-weight:600;">Предметов в семестре: ${subjects.length}</span>
        <button type="button" class="btn btn-primary btn-sm" id="jAddNewSubjectBtn">
          ➕ Добавить предмет
        </button>
      </div>

      <div class="j-students-input-list" style="margin-bottom: 20px;">
        ${
          subjects.length === 0
            ? `<div class="card"><p class="muted-text">Нажмите «➕ Добавить предмет», чтобы создать карточку дисциплины семестра.</p></div>`
            : subjects
                .map((sb, idx) => {
                  const showSem = sb.type === "sem" || sb.type === "both";
                  const showLab = sb.type === "lab" || sb.type === "both";
                  return `
                    <div class="card">
                      <div class="form-group">
                        <input
                          type="text"
                          class="input-control js-edit-sb-name"
                          data-idx="${idx}"
                          value="${escapeHtml(sb.name)}"
                          placeholder="Название предмета (напр. Английский)"
                          style="font-weight:700; font-size:1rem;"
                        />
                      </div>

                      <div class="form-group">
                        <select class="select-control js-edit-sb-type" data-idx="${idx}">
                          <option value="sem" ${sb.type === "sem" ? "selected" : ""}>Только семинары</option>
                          <option value="lab" ${sb.type === "lab" ? "selected" : ""}>Только лабораторные</option>
                          <option value="both" ${sb.type === "both" ? "selected" : ""}>Семинары + лабораторные</option>
                        </select>
                      </div>

                      <div class="form-grid">
                        <div class="form-group" style="margin-bottom:8px;">
                          <label class="form-label">Лимит пропусков</label>
                          <input
                            type="number"
                            min="0"
                            max="100"
                            class="input-control js-edit-sb-limit"
                            data-idx="${idx}"
                            value="${sb.absenceLimit}"
                          />
                        </div>

                        ${
                          showSem
                            ? `
                              <div class="form-group" style="margin-bottom:8px;">
                                <label class="form-label">Всего семинаров за семестр</label>
                                <input
                                  type="number"
                                  min="0"
                                  max="120"
                                  class="input-control js-edit-sb-totalsem"
                                  data-idx="${idx}"
                                  value="${sb.totalSem}"
                                />
                              </div>
                            `
                            : ""
                        }

                        ${
                          showLab
                            ? `
                              <div class="form-group" style="margin-bottom:8px;">
                                <label class="form-label">Всего лабораторных за семестр</label>
                                <input
                                  type="number"
                                  min="0"
                                  max="120"
                                  class="input-control js-edit-sb-totallab"
                                  data-idx="${idx}"
                                  value="${sb.totalLab}"
                                />
                              </div>
                            `
                            : ""
                        }
                      </div>

                      <button
                        type="button"
                        class="j-del-subj-btn js-del-sb"
                        data-idx="${idx}"
                        data-sbname="${escapeHtml(sb.name)}"
                      >
                        Удалить предмет
                      </button>
                    </div>
                  `;
                })
                .join("")
        }
      </div>

      <!-- Бэкап и экспорт в Excel / JSON -->
      <div class="card">
        <h3 style="margin-bottom:6px;">💾 Резервная копия и экспорт семестра</h3>
        <p class="muted-text" style="font-size:0.86rem; margin-bottom:12px;">
          В любой момент можно скачать полную копию журнала для Excel или сохранить JSON-архив семестра.
        </p>
        <div style="display:flex; gap:10px; flex-wrap:wrap;">
          <button type="button" class="btn btn-secondary btn-sm" id="jExportCsvBtn">📊 Скачать CSV (Excel)</button>
          <button type="button" class="btn btn-secondary btn-sm" id="jExportJsonBtn">💾 Скачать JSON-бэкап</button>
          <label class="btn btn-secondary btn-sm" style="cursor:pointer;">
            📥 Загрузить JSON-бэкап
            <input type="file" id="jImportJsonInput" accept=".json,application/json" class="hidden" />
          </label>
        </div>
      </div>
    `;

    document.getElementById("jAddNewSubjectBtn")?.addEventListener("click", () => {
      const newSubj = {
        id: `sb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        name: `Новый предмет ${subjects.length + 1}`,
        type: "sem",
        absenceLimit: 3,
        totalSem: 15,
        totalLab: 0
      };
      state.adminJournal.subjects.push(newSubj);
      state.selectedSubjectId = newSubj.id;
      scheduleAdminAutosave();
      renderAdminScreen(root);
    });

    container.querySelectorAll(".js-edit-sb-name").forEach((inp) => {
      inp.addEventListener("input", () => {
        const idx = parseInt(inp.getAttribute("data-idx"), 10);
        const val = inp.value.trim();
        if (state.adminJournal.subjects[idx] && val) {
          state.adminJournal.subjects[idx].name = val;
          scheduleAdminAutosave();
        }
      });
    });

    container.querySelectorAll(".js-edit-sb-type").forEach((sel) => {
      sel.addEventListener("change", () => {
        const idx = parseInt(sel.getAttribute("data-idx"), 10);
        const sb = state.adminJournal.subjects[idx];
        if (!sb) return;
        sb.type = sel.value;
        if ((sb.type === "lab" || sb.type === "both") && !sb.totalLab) sb.totalLab = 15;
        if ((sb.type === "sem" || sb.type === "both") && !sb.totalSem) sb.totalSem = 15;
        scheduleAdminAutosave();
        renderAdminScreen(root);
      });
    });

    container.querySelectorAll(".js-edit-sb-limit").forEach((inp) => {
      inp.addEventListener("input", () => {
        const idx = parseInt(inp.getAttribute("data-idx"), 10);
        if (state.adminJournal.subjects[idx]) {
          state.adminJournal.subjects[idx].absenceLimit = Math.max(0, parseInt(inp.value, 10) || 0);
          scheduleAdminAutosave();
        }
      });
    });

    container.querySelectorAll(".js-edit-sb-totalsem").forEach((inp) => {
      inp.addEventListener("input", () => {
        const idx = parseInt(inp.getAttribute("data-idx"), 10);
        if (state.adminJournal.subjects[idx]) {
          state.adminJournal.subjects[idx].totalSem = Math.max(0, parseInt(inp.value, 10) || 0);
          scheduleAdminAutosave();
        }
      });
    });

    container.querySelectorAll(".js-edit-sb-totallab").forEach((inp) => {
      inp.addEventListener("input", () => {
        const idx = parseInt(inp.getAttribute("data-idx"), 10);
        if (state.adminJournal.subjects[idx]) {
          state.adminJournal.subjects[idx].totalLab = Math.max(0, parseInt(inp.value, 10) || 0);
          scheduleAdminAutosave();
        }
      });
    });

    container.querySelectorAll(".js-del-sb").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.getAttribute("data-idx"), 10);
        const sbname = btn.getAttribute("data-sbname");
        if (!confirm(`Удалить предмет «${sbname}»? Все оценки и пропуски по этому предмету тоже будут удалены.`)) {
          return;
        }
        state.adminJournal.subjects.splice(idx, 1);
        pruneOrphanedRecordsInPlace(state.adminJournal);
        ensureValidSelectedSubject();
        scheduleAdminAutosave();
        renderAdminScreen(root);
      });
    });

    document.getElementById("jExportJsonBtn")?.addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(state.adminJournal, null, 2)], {
        type: "application/json;charset=utf-8"
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `examprep_journal_backup_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    });

    document.getElementById("jExportCsvBtn")?.addEventListener("click", () => {
      const rows = [["Код", "Студент", "Предмет", "Пропуски", "Лимит", "Оценки Сем", "Оценки Лаб", "Баллы из 30"]];
      for (const st of state.adminJournal.students) {
        for (const sb of state.adminJournal.subjects) {
          const rec = state.adminJournal.records[`${st.code}__${sb.id}`] || { absences: 0, sem: [], lab: [] };
          const semNums = (rec.sem || []).filter((x) => typeof x === "number");
          const labNums = (rec.lab || []).filter((x) => typeof x === "number");
          const summary = calcSubjectSummary({
            type: sb.type,
            semGrades: semNums,
            labGrades: labNums
          });
          rows.push([
            st.code,
            st.name,
            sb.name,
            String(rec.absences || 0),
            String(sb.absenceLimit || 0),
            (rec.sem || []).map((g) => (g === "*" ? "★" : g)).join(" "),
            (rec.lab || []).map((g) => (g === "*" ? "★" : g)).join(" "),
            formatPts(summary.totalPoints)
          ]);
        }
      }
      const csv = "\uFEFF" + rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(";")).join("\r\n");
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `journal_group_${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    });

    document.getElementById("jImportJsonInput")?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const txt = await file.text();
        const parsed = JSON.parse(txt);
        if (!Array.isArray(parsed.students) || !Array.isArray(parsed.subjects)) {
          throw new Error("Неверный формат файла журнала.");
        }
        if (!confirm(`Загрузить журнал из файла (${parsed.students.length} студ., ${parsed.subjects.length} предм.)? Текущие данные журнала будут заменены.`)) {
          return;
        }
        state.adminJournal.students = parsed.students;
        state.adminJournal.subjects = parsed.subjects;
        state.adminJournal.records = parsed.records || {};
        state.adminJournal.history = Array.isArray(parsed.history) ? parsed.history : [];
        ensureValidSelectedSubject();
        scheduleAdminAutosave();
        renderAdminScreen(root);
        if (activeCtx?.showToast) activeCtx.showToast("Журнал успешно импортирован!", "success");
      } catch (err) {
        if (activeCtx?.showToast) activeCtx.showToast(err.message || "Ошибка чтения JSON", "error");
      } finally {
        e.target.value = "";
      }
    });
  }

  function resetClientSession() {
    state.viewMode = "student";
    state.studentPayload = null;
    state.adminJournal = null;
    state.openCalcs = {};
    state.openAbsDates = {};
    state.inspectedGrades = {};
    state.adminOpenStudentAbs = {};
    state.adminEntryDate = "";
    state.gradePicker = null;
  }

  global.ExamJournal = {
    renderJournalMode,
    resetClientSession,
    computeHowMuchToTarget,
    calcSubjectSummary
  };
})(window);
