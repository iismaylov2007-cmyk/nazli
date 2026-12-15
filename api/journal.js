/**
 * Vercel Serverless API (/api/journal):
 * Облачная система учёта пропусков и оценок группы (Журнал семестра):
 * - Хранит единый JSON `examprep_journal.json` в Secret GitHub Gist (через GITHUB_STATS_TOKEN)
 * - Хранит точные даты и время выставления каждой оценки/★ и каждого пропуска («не был» / гб)
 * - Хранит журнал истории всех изменений для старосты-админа (с возможностью очистки раз в семестр)
 * - Строгая серверная приватность: студенту по его коду отдаются ТОЛЬКО его карточки, оценки (БЕЗ ★) и даты ЕГО оценок/пропусков
 * - Защита номером версии (`version` / `baseVersion`) от случайной перезаписи устаревшим окном
 */

const STATS_GIST_FILENAME = "examprep_group_stats.json";
const JOURNAL_GIST_FILENAME = "examprep_journal.json";
const JOURNAL_GIST_DESC = "ExamPrep — Облачная база статистики, журнала оценок и пропусков группы";
const ADMIN_PASSWORD = process.env.CREATOR_PASSWORD || "ghrdmbd";
const MAX_HISTORY_ENTRIES = 2000;

const DEFAULT_GROUP_STUDENTS = [
  { code: "1", name: "Исмаил" },
  { code: "2", name: "Равиль" },
  { code: "3", name: "Мураз" },
  { code: "4", name: "Анар" },
  { code: "5", name: "Эльмир" },
  { code: "6", name: "Юсиф" },
  { code: "7", name: "Наргиз" },
  { code: "8", name: "Магомед" },
  { code: "9", name: "Гюлай" },
  { code: "10", name: "Кянан" },
  { code: "11", name: "Субхан" },
  { code: "12", name: "Зенфира" },
  { code: "13", name: "Саид" }
];

let cachedGistId = process.env.STATS_GIST_ID || null;

function createDefaultJournal() {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    students: DEFAULT_GROUP_STUDENTS.map((s) => ({ ...s })),
    subjects: [],
    records: {},
    history: []
  };
}

function cleanStr(val, maxLen = 80) {
  return String(val ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function cleanDateStr(val) {
  if (!val || typeof val !== "string") return "";
  return val.trim().slice(0, 40);
}

function sanitizeGradeValue(g) {
  if (g === "*" || g === "★") return "*";
  const n = Number(g);
  if (Number.isFinite(n) && n >= 0 && n <= 10) {
    return Math.round(n);
  }
  return null;
}

function normalizeGradesAndDates(rawGrades, rawDates) {
  const grades = [];
  const dates = [];
  const arr = Array.isArray(rawGrades) ? rawGrades : [];
  const dArr = Array.isArray(rawDates) ? rawDates : [];
  for (let i = 0; i < arr.length; i++) {
    const g = sanitizeGradeValue(arr[i]);
    if (g !== null) {
      grades.push(g);
      dates.push(cleanDateStr(dArr[i]));
    }
  }
  return { grades, dates };
}

function normalizeHistoryList(rawHistory) {
  if (!Array.isArray(rawHistory)) return [];
  const out = [];
  for (let i = 0; i < rawHistory.length && out.length < MAX_HISTORY_ENTRIES; i++) {
    const h = rawHistory[i];
    if (!h || typeof h !== "object") continue;
    const text = cleanStr(h.text, 180);
    if (!text) continue;
    out.push({
      id: cleanStr(h.id || `h_${i}`, 48),
      at: cleanDateStr(h.at) || new Date().toISOString(),
      kind: cleanStr(h.kind || "info", 24),
      studentCode: cleanStr(h.studentCode, 24),
      studentName: cleanStr(h.studentName, 48),
      subjectId: cleanStr(h.subjectId, 48),
      subjectName: cleanStr(h.subjectName, 80),
      text
    });
  }
  return out;
}

function normalizeJournalData(raw) {
  const base = createDefaultJournal();
  if (!raw || typeof raw !== "object") return base;

  const rawStudents = Array.isArray(raw.students) ? raw.students : base.students;
  const seenCodes = new Set();
  const students = [];
  for (const st of rawStudents) {
    const code = cleanStr(st?.code, 24);
    const name = cleanStr(st?.name, 48);
    if (!code || !name || seenCodes.has(code)) continue;
    seenCodes.add(code);
    students.push({ code, name });
  }

  const rawSubjects = Array.isArray(raw.subjects) ? raw.subjects : [];
  const seenSubjIds = new Set();
  const subjects = [];
  for (let i = 0; i < rawSubjects.length; i++) {
    const sb = rawSubjects[i];
    const id = cleanStr(sb?.id || `subj_${i + 1}`, 48);
    const name = cleanStr(sb?.name, 80);
    if (!id || !name || seenSubjIds.has(id)) continue;
    seenSubjIds.add(id);
    const type = ["sem", "lab", "both"].includes(sb?.type) ? sb.type : "sem";
    subjects.push({
      id,
      name,
      type,
      absenceLimit: Math.max(0, Math.round(Number(sb?.absenceLimit) || 0)),
      totalSem: Math.max(0, Math.round(Number(sb?.totalSem) || 0)),
      totalLab: Math.max(0, Math.round(Number(sb?.totalLab) || 0))
    });
  }

  // Очищаем осиротевшие записи удалённых студентов и удалённых предметов + выравниваем массивы дат
  const rawRecords = raw.records && typeof raw.records === "object" ? raw.records : {};
  const records = {};
  for (const [key, val] of Object.entries(rawRecords)) {
    const sepIdx = key.indexOf("__");
    if (sepIdx === -1) continue;
    const stCode = key.slice(0, sepIdx);
    const sbId = key.slice(sepIdx + 2);
    if (!seenCodes.has(stCode) || !seenSubjIds.has(sbId)) continue;

    const semPair = normalizeGradesAndDates(val?.sem, val?.semDates);
    const labPair = normalizeGradesAndDates(val?.lab, val?.labDates);
    const absences = Math.max(0, Math.round(Number(val?.absences) || 0));

    const rawAbsDates = Array.isArray(val?.absenceDates)
      ? val.absenceDates.map(cleanDateStr)
      : [];
    const absenceDates = rawAbsDates.slice(0, absences);
    while (absenceDates.length < absences) {
      absenceDates.unshift("");
    }

    if (absences > 0 || semPair.grades.length > 0 || labPair.grades.length > 0) {
      records[key] = {
        absences,
        absenceDates,
        sem: semPair.grades,
        semDates: semPair.dates,
        lab: labPair.grades,
        labDates: labPair.dates
      };
    }
  }

  return {
    version: Math.max(1, Math.round(Number(raw.version) || 1)),
    updatedAt: raw.updatedAt || base.updatedAt,
    students,
    subjects,
    records,
    history: normalizeHistoryList(raw.history)
  };
}

async function ghRequest(path, token, options = {}) {
  const resp = await fetch(`https://api.github.com${path}`, {
    ...options,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      ...(options.headers || {})
    }
  });
  const text = await resp.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch (_) {}
  if (!resp.ok) {
    throw new Error(json?.message || `GitHub Gist API error (${resp.status})`);
  }
  return json;
}

async function findOrCreateJournalGist(token) {
  if (cachedGistId) {
    try {
      const existing = await ghRequest(`/gists/${cachedGistId}`, token);
      if (existing && existing.files) {
        return existing;
      }
    } catch (_) {
      cachedGistId = null;
    }
  }

  const gists = await ghRequest("/gists?per_page=100", token);
  if (Array.isArray(gists)) {
    const found = gists.find(
      (g) => g.files && (g.files[JOURNAL_GIST_FILENAME] || g.files[STATS_GIST_FILENAME])
    );
    if (found) {
      cachedGistId = found.id;
      return await ghRequest(`/gists/${found.id}`, token);
    }
  }

  const initial = createDefaultJournal();
  const created = await ghRequest("/gists", token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      description: JOURNAL_GIST_DESC,
      public: false,
      files: {
        [JOURNAL_GIST_FILENAME]: {
          content: JSON.stringify(initial, null, 2)
        }
      }
    })
  });
  cachedGistId = created.id;
  return created;
}

async function readJournalFromGist(token) {
  const gist = await findOrCreateJournalGist(token);
  const fileObj = gist.files?.[JOURNAL_GIST_FILENAME];

  if (!fileObj) {
    const initial = createDefaultJournal();
    await writeJournalToGist(token, gist.id, initial);
    return { gistId: gist.id, data: initial };
  }

  let rawContent = fileObj.content || "";
  if (fileObj.truncated && fileObj.raw_url) {
    const rawResp = await fetch(fileObj.raw_url, {
      headers: { Authorization: `Bearer ${token}` }
    });
    rawContent = await rawResp.text();
  }

  let parsed = createDefaultJournal();
  try {
    parsed = normalizeJournalData(JSON.parse(rawContent));
  } catch (_) {}

  return { gistId: gist.id, data: parsed };
}

async function writeJournalToGist(token, gistId, journalData) {
  journalData.updatedAt = new Date().toISOString();
  await ghRequest(`/gists/${gistId}`, token, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      files: {
        [JOURNAL_GIST_FILENAME]: {
          content: JSON.stringify(journalData, null, 2)
        }
      }
    })
  });
}

function buildStudentPrivatePayload(journalData, student) {
  const subjects = journalData.subjects.map((subj) => {
    const rec = journalData.records[`${student.code}__${subj.id}`] || {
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

    // Звёздочки ★ (и их даты) студенту НЕ передаются: отдаём только числовые оценки и синхронные им даты
    const semGrades = [];
    const semGradeDates = [];
    for (let i = 0; i < rawSem.length; i++) {
      const g = rawSem[i];
      if (typeof g === "number" && g >= 0 && g <= 10) {
        semGrades.push(g);
        semGradeDates.push(cleanDateStr(rawSemDates[i]));
      }
    }

    const labGrades = [];
    const labGradeDates = [];
    for (let i = 0; i < rawLab.length; i++) {
      const g = rawLab[i];
      if (typeof g === "number" && g >= 0 && g <= 10) {
        labGrades.push(g);
        labGradeDates.push(cleanDateStr(rawLabDates[i]));
      }
    }

    const absCnt = Math.max(0, Number(rec.absences) || 0);
    const rawAbsDates = Array.isArray(rec.absenceDates)
      ? rec.absenceDates.map(cleanDateStr)
      : [];
    const absenceDates = rawAbsDates.slice(0, absCnt);
    while (absenceDates.length < absCnt) {
      absenceDates.unshift("");
    }

    return {
      id: subj.id,
      name: subj.name,
      type: subj.type,
      absenceLimit: subj.absenceLimit,
      totalSem: subj.totalSem,
      totalLab: subj.totalLab,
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
    version: journalData.version,
    updatedAt: journalData.updatedAt,
    student: {
      code: student.code,
      name: student.name
    },
    subjects
  };
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
  const action = body.action;
  const token = (process.env.GITHUB_STATS_TOKEN || "").trim();

  if (!token) {
    const fallbackData = createDefaultJournal();
    if (action === "student_get") {
      const rawCode = cleanStr(body.code, 64);
      if (rawCode === ADMIN_PASSWORD) {
        const owner = fallbackData.students[0];
        return res.status(200).json({
          configured: false,
          isAdminLogin: true,
          ...buildStudentPrivatePayload(fallbackData, owner)
        });
      }
      const st = fallbackData.students.find((s) => s.code.toLowerCase() === rawCode.toLowerCase());
      if (!st) {
        return res.status(404).json({ error: "Неверный код или кодовое имя (проверьте номер 1–13 и имя по списку)." });
      }
      if (body.requireCodeName) {
        const codeName = cleanStr(body.codeName, 48);
        if (!codeName || codeName.toLowerCase() !== st.name.toLowerCase()) {
          return res.status(403).json({
            error: "Неверная пара кодового имени и кода! Проверьте своё имя по списку группы и номер (1–13)."
          });
        }
      }
      return res.status(200).json({
        configured: false,
        ...buildStudentPrivatePayload(fallbackData, st)
      });
    }
    return res.status(200).json({ configured: false, journal: fallbackData });
  }

  try {
    const { gistId, data } = await readJournalFromGist(token);

    // 1. Вход и чтение данных студентом (отдаёт ТОЛЬКО его карточки, БЕЗ ★ и БЕЗ общей истории админа)
    if (action === "student_get") {
      const rawCode = cleanStr(body.code, 64);
      if (!rawCode) {
        return res.status(400).json({ error: "Введите ваш код (1–13)." });
      }

      if (rawCode === ADMIN_PASSWORD) {
        const owner =
          data.students.find((s) => s.code === "1") ||
          data.students[0] || { code: "1", name: "Исмаил" };
        return res.status(200).json({
          configured: true,
          isAdminLogin: true,
          ...buildStudentPrivatePayload(data, owner)
        });
      }

      const st = data.students.find((s) => s.code.toLowerCase() === rawCode.toLowerCase());
      if (!st) {
        return res.status(404).json({ error: "Неверная пара кодового имени и кода! Проверьте номер (1–13) и имя по списку." });
      }

      if (body.requireCodeName) {
        const codeName = cleanStr(body.codeName, 48);
        if (!codeName || codeName.toLowerCase() !== st.name.toLowerCase()) {
          return res.status(403).json({
            error: "Неверная пара кодового имени и кода! Проверьте своё имя по списку группы и номер (1–13)."
          });
        }
      }

      return res.status(200).json({
        configured: true,
        ...buildStudentPrivatePayload(data, st)
      });
    }

    // 2. Чтение полной таблицы и истории изменений админом
    if (action === "admin_get") {
      if (body.adminPassword !== ADMIN_PASSWORD) {
        return res.status(403).json({ error: "Неверный пароль администратора." });
      }
      return res.status(200).json({
        configured: true,
        journal: data
      });
    }

    // 3. Автосохранение журнала админом с проверкой версии
    if (action === "admin_save") {
      if (body.adminPassword !== ADMIN_PASSWORD) {
        return res.status(403).json({ error: "Неверный пароль администратора." });
      }

      const baseVersion = Number(body.baseVersion);
      if (
        Number.isFinite(baseVersion) &&
        !body.forceOverwrite &&
        baseVersion !== data.version
      ) {
        return res.status(409).json({
          conflict: true,
          error: "Журнал был обновлён на другом устройстве! Загружена свежая версия, чтобы не затереть оценки.",
          journal: data
        });
      }

      const incoming = normalizeJournalData({
        ...(body.journal || {}),
        version: data.version + 1
      });

      await writeJournalToGist(token, gistId, incoming);
      return res.status(200).json({
        configured: true,
        saved: true,
        journal: incoming
      });
    }

    return res.status(400).json({ error: "Неизвестное действие журнала." });
  } catch (err) {
    return res.status(500).json({
      error: `Ошибка облачного журнала: ${err.message || String(err)}`
    });
  }
};
