/**
 * Клиентский модуль профиля студента, облачной статистики, ачивок, репортов,
 * объявлений админа и Live Kahoot-комнат (ExamStats v2).
 */

(function (global) {
  "use strict";

  const LS_STUDENT_ID = "examprep_student_id";
  const LS_STUDENT_CODE = "examprep_student_code";
  const LS_STUDENT_CODENAME = "examprep_student_codename"; // Имя по списку (1–13)
  const LS_STUDENT_NAME = "examprep_student_name"; // Отображаемое имя пользователя
  const LS_STUDENT_LOCKED = "examprep_student_locked";
  const LS_LOCAL_STATS = "examprep_local_stats_fallback";
  const LS_LOCAL_JOURNAL = "examprep_local_journal_fallback";
  const LS_MY_HISTORY = "examprep_my_personal_history"; // Личный прогресс, включая черновые тренировки (#20)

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

  let cachedStats = {
    configured: false,
    serverNow: Date.now(),
    students: {},
    attempts: [],
    wrongCounts: {},
    reports: [],
    announcement: { text: "", exams: [], updatedAt: null }
  };

  function getOrCreateStudentId() {
    const code = (localStorage.getItem(LS_STUDENT_CODE) || "").trim();
    if (code) {
      const codeId = `code_${code}`;
      if (localStorage.getItem(LS_STUDENT_ID) !== codeId) {
        localStorage.setItem(LS_STUDENT_ID, codeId);
      }
      return codeId;
    }
    let id = localStorage.getItem(LS_STUDENT_ID);
    if (!id) {
      id = `stu_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      localStorage.setItem(LS_STUDENT_ID, id);
    }
    return id;
  }

  function getMyProfile() {
    const code = (localStorage.getItem(LS_STUDENT_CODE) || "").trim();
    const codeName = (localStorage.getItem(LS_STUDENT_CODENAME) || "").trim();
    const studentId = getOrCreateStudentId();
    const name = (localStorage.getItem(LS_STUDENT_NAME) || codeName || "").trim();
    const lockedByAdmin = localStorage.getItem(LS_STUDENT_LOCKED) === "1";
    // Плашка «Создатель» видна ТОЛЬКО Исмаилу (№1) или при активной авторизации админа
    const isOwner = code === "1";
    return {
      code,
      codeName: codeName || name,
      studentId,
      name,
      isRegistered: Boolean(code && name),
      lockedByAdmin,
      isOwner
    };
  }

  function logoutCurrentProfile() {
    localStorage.removeItem(LS_STUDENT_CODE);
    localStorage.removeItem(LS_STUDENT_CODENAME);
    localStorage.removeItem(LS_STUDENT_NAME);
    localStorage.removeItem(LS_STUDENT_ID);
    localStorage.removeItem(LS_STUDENT_LOCKED);
    sessionStorage.removeItem("examprep_creator_authed");
  }

  function readLocalFallbackJournal() {
    try {
      const raw = localStorage.getItem(LS_LOCAL_JOURNAL);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.students)) {
          return {
            version: Number(parsed.version) || 1,
            updatedAt: parsed.updatedAt || new Date().toISOString(),
            students: parsed.students,
            subjects: Array.isArray(parsed.subjects) ? parsed.subjects : [],
            records: parsed.records && typeof parsed.records === "object" ? parsed.records : {},
            history: Array.isArray(parsed.history) ? parsed.history : []
          };
        }
      }
    } catch (_) {}
    return {
      version: 1,
      updatedAt: new Date().toISOString(),
      students: DEFAULT_GROUP_STUDENTS.map((s) => ({ ...s })),
      subjects: [],
      records: {},
      history: []
    };
  }

  function writeLocalFallbackJournal(jdata) {
    try {
      localStorage.setItem(LS_LOCAL_JOURNAL, JSON.stringify(jdata));
    } catch (_) {}
  }

  function readLocalFallbackStats() {
    try {
      const raw = localStorage.getItem(LS_LOCAL_STATS);
      if (raw) {
        const p = JSON.parse(raw);
        return {
          students: p.students || {},
          attempts: Array.isArray(p.attempts) ? p.attempts : [],
          wrongCounts: p.wrongCounts || {},
          reports: Array.isArray(p.reports) ? p.reports : [],
          announcement: p.announcement || { text: "", exams: [], updatedAt: null },
          rooms: p.rooms || {}
        };
      }
    } catch (_) {}
    return {
      students: {},
      attempts: [],
      wrongCounts: {},
      reports: [],
      announcement: { text: "", exams: [], updatedAt: null },
      rooms: {}
    };
  }

  function writeLocalFallbackStats(data) {
    try {
      localStorage.setItem(
        LS_LOCAL_STATS,
        JSON.stringify({
          students: data.students || {},
          attempts: (data.attempts || []).slice(-600),
          wrongCounts: data.wrongCounts || {},
          reports: (data.reports || []).slice(-200),
          announcement: data.announcement || { text: "", exams: [], updatedAt: null },
          rooms: data.rooms || {}
        })
      );
    } catch (_) {}
  }

  function readMyPersonalHistory() {
    try {
      const raw = localStorage.getItem(LS_MY_HISTORY);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) return arr;
      }
    } catch (_) {}
    return [];
  }

  function appendMyPersonalHistory(record) {
    try {
      const list = readMyPersonalHistory();
      list.push(record);
      localStorage.setItem(LS_MY_HISTORY, JSON.stringify(list.slice(-400)));
    } catch (_) {}
  }

  function applyServerPayload(payload) {
    if (!payload || typeof payload !== "object") return cachedStats;

    if (payload.configured) {
      cachedStats = {
        configured: true,
        serverNow: payload.serverNow || Date.now(),
        students: payload.students || {},
        attempts: Array.isArray(payload.attempts) ? payload.attempts : [],
        wrongCounts: payload.wrongCounts || {},
        reports: Array.isArray(payload.reports) ? payload.reports : [],
        announcement: payload.announcement || { text: "", exams: [], updatedAt: null }
      };

      const myId = getOrCreateStudentId();
      const srvMe = cachedStats.students[myId];
      if (srvMe && srvMe.name) {
        localStorage.setItem(LS_STUDENT_NAME, srvMe.name);
        localStorage.setItem(LS_STUDENT_LOCKED, srvMe.lockedByAdmin ? "1" : "0");
      }
    } else {
      const local = readLocalFallbackStats();
      cachedStats = {
        configured: false,
        serverNow: Date.now(),
        students: local.students,
        attempts: local.attempts,
        wrongCounts: local.wrongCounts,
        reports: local.reports,
        announcement: local.announcement
      };
    }

    for (const att of cachedStats.attempts) {
      const st = cachedStats.students[att.studentId];
      if (st && st.name) att.studentName = st.name;
    }

    return cachedStats;
  }

  async function apiStatsCall(method = "GET", body = null, queryStr = "") {
    if (typeof location !== "undefined" && location.protocol === "file:") {
      return { configured: false };
    }
    try {
      const opts = {
        method,
        headers: { "Content-Type": "application/json" },
        cache: "no-store"
      };
      if (body) opts.body = JSON.stringify(body);
      const resp = await fetch(`./api/stats${queryStr}`, opts);
      if (resp.status === 404 && method === "GET" && !queryStr) {
        return { configured: false };
      }
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data?.error || `Ошибка статистики (${resp.status})`);
      }
      return data;
    } catch (err) {
      if (err instanceof TypeError || err instanceof SyntaxError) {
        return { configured: false };
      }
      throw err;
    }
  }

  async function fetchStats() {
    const data = await apiStatsCall("GET");
    return applyServerPayload(data);
  }

  async function registerStudentName(rawName) {
    const cleanName = String(rawName || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 48);
    if (!cleanName) throw new Error("Пожалуйста, введите ваше имя.");

    const studentId = getOrCreateStudentId();
    localStorage.setItem(LS_STUDENT_NAME, cleanName);

    const local = readLocalFallbackStats();
    const now = new Date().toISOString();
    if (!local.students[studentId]?.lockedByAdmin) {
      local.students[studentId] = {
        id: studentId,
        name: cleanName,
        lockedByAdmin: false,
        registeredAt: local.students[studentId]?.registeredAt || now,
        lastSeenAt: now
      };
      for (const a of local.attempts) {
        if (a.studentId === studentId) a.studentName = cleanName;
      }
      writeLocalFallbackStats(local);
    }

    const resp = await apiStatsCall("POST", {
      action: "register_student",
      studentId,
      name: cleanName
    });
    applyServerPayload(resp);
    return getMyProfile();
  }

  async function recordAttempt(attemptInfo) {
    const profile = getMyProfile();
    const studentName = profile.name || "Гость";
    const now = new Date().toISOString();

    // Снимаем список уже открытых достижений ДО записи новой попытки
    const seenStorageKey = `examprep_seen_ach_${profile.studentId}`;
    let seenIds = [];
    try {
      seenIds = JSON.parse(localStorage.getItem(seenStorageKey) || "[]");
      if (!Array.isArray(seenIds)) seenIds = [];
    } catch (_) {
      seenIds = [];
    }
    const beforeBadges = computeAchievementsAndStreak(getMyCombinedAttempts(profile.studentId)).badges;
    const knownBeforeSet = new Set([...seenIds, ...beforeBadges.map((b) => b.id)]);

    const score = Math.max(0, Math.round((Number(attemptInfo.score) || 0) * 100) / 100);
    const maxScore = Math.max(0.1, Math.round((Number(attemptInfo.maxScore) || 1) * 100) / 100);
    const percent = Math.min(100, Math.max(0, Math.round((score / maxScore) * 100)));
    const isDraft = Boolean(attemptInfo.isDraft);
    const wrongQuestionNumbers = Array.isArray(attemptInfo.wrongQuestionNumbers)
      ? attemptInfo.wrongQuestionNumbers
      : [];

    const payload = {
      studentId: profile.studentId,
      studentName,
      testId: attemptInfo.testId || "",
      subject: attemptInfo.subject || "Предмет",
      testType: attemptInfo.testType === "open" ? "open" : "closed",
      modeLabel: attemptInfo.modeLabel || "",
      isDraft,
      isExamSim: Boolean(attemptInfo.isExamSim),
      isKahootWin: Boolean(attemptInfo.isKahootWin),
      isBlitzMatch: Boolean(attemptInfo.isBlitzMatch),
      score,
      maxScore,
      percent,
      correctCount: Number(attemptInfo.correctCount) || 0,
      totalQuestions: Number(attemptInfo.totalQuestions) || 0,
      wrongQuestionNumbers
    };

    const personalEntry = {
      id: `my_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      ...payload,
      completedAt: now
    };
    appendMyPersonalHistory(personalEntry);

    const local = readLocalFallbackStats();
    if (!local.students[profile.studentId]) {
      local.students[profile.studentId] = {
        id: profile.studentId,
        name: studentName,
        lockedByAdmin: false,
        registeredAt: now,
        lastSeenAt: now
      };
    }
    if (payload.testId && wrongQuestionNumbers.length > 0) {
      if (!local.wrongCounts[payload.testId]) local.wrongCounts[payload.testId] = {};
      for (const qn of wrongQuestionNumbers) {
        const k = String(qn);
        local.wrongCounts[payload.testId][k] = (local.wrongCounts[payload.testId][k] || 0) + 1;
      }
    }
    if (!isDraft) {
      local.attempts.push({
        id: `loc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        ...payload,
        completedAt: now
      });
    }
    writeLocalFallbackStats(local);

    let updatedStats = cachedStats;
    try {
      const resp = await apiStatsCall("POST", {
        action: "record_attempt",
        attempt: payload
      });
      updatedStats = applyServerPayload(resp);
    } catch (err) {
      updatedStats = applyServerPayload({ configured: false });
    }

    // Проверяем, открылись ли новые ачивки после этой попытки, и запускаем праздничную анимацию!
    const afterBadges = computeAchievementsAndStreak(getMyCombinedAttempts(profile.studentId)).badges;
    const newlyUnlocked = afterBadges.filter((b) => !knownBeforeSet.has(b.id));
    try {
      const mergedSeen = Array.from(new Set([...knownBeforeSet, ...afterBadges.map((b) => b.id)]));
      localStorage.setItem(seenStorageKey, JSON.stringify(mergedSeen));
    } catch (_) {}

    if (newlyUnlocked.length > 0 && typeof global.onAchievementsUnlocked === "function") {
      setTimeout(() => {
        try {
          global.onAchievementsUnlocked(newlyUnlocked);
        } catch (_) {}
      }, 180);
    }

    return updatedStats;
  }

  // ==================== 15 ДОСТИЖЕНИЙ (АЧИВОК) И УДАРНЫЙ РЕЖИМ 🔥 ====================

  const ACHIEVEMENTS_CATALOG = [
    {
      id: "first_step",
      icon: "🚀",
      label: "Первый шаг",
      title: "Завершить свою первую тренировку или экзамен на портале"
    },
    {
      id: "good_start",
      icon: "⭐",
      label: "Уверенный зачёт",
      title: "Набрать 80% и выше на тесте от 10 вопросов"
    },
    {
      id: "sniper",
      icon: "🎯",
      label: "Снайпер",
      title: "100% точность без единой ошибки на тесте от 20 вопросов"
    },
    {
      id: "flawless_3",
      icon: "💎",
      label: "Триумвират",
      title: "Трижды сдать тест на безупречные 100% (от 10 вопросов)"
    },
    {
      id: "streak_2",
      icon: "🔥",
      label: "В ритме",
      title: "Готовиться к экзаменам 2 дня подряд"
    },
    {
      id: "streak_5",
      icon: "⚡",
      label: "Несгибаемый",
      title: "Ударная серия подготовки 5 дней подряд"
    },
    {
      id: "marathon_100",
      icon: "📚",
      label: "Марафонец",
      title: "Прорешать массивный тест от 100 вопросов за один заход"
    },
    {
      id: "veteran_10",
      icon: "🏅",
      label: "Завсегдатай",
      title: "Завершить 10 тренировок или экзаменационных попыток"
    },
    {
      id: "titan_500",
      icon: "🏛️",
      label: "Титан знаний",
      title: "Дать суммарно более 500 правильных ответов"
    },
    {
      id: "polymath_3",
      icon: "🌐",
      label: "Эрудит курса",
      title: "Потренироваться минимум по 3 разным предметам"
    },
    {
      id: "ai_apprentice",
      icon: "🤖",
      label: "Диалог с ИИ",
      title: "Сдать первый устный билет или вопрос ИИ-экзаменатору"
    },
    {
      id: "ai_master",
      icon: "🧠",
      label: "Покоритель ИИ",
      title: "Набрать 88%+ у строгого университетского ИИ-экзаменатора"
    },
    {
      id: "timed_pro",
      icon: "⏱️",
      label: "Хладнокровие",
      title: "Успешно пройти экзамен с таймером на 80% и выше"
    },
    {
      id: "blitz_champ",
      icon: "👑",
      label: "Чемпион БЛИЦА",
      title: "Занять 1-е место на БЛИЦ-Арене"
    },
    {
      id: "night_owl",
      icon: "🦉",
      label: "Ночной дозор",
      title: "Готовиться к сессии глубокой ночью (с 00:00 до 05:00)"
    }
  ];

  function getMyCombinedAttempts(studentId) {
    const sid = studentId || getOrCreateStudentId();
    const personalLocal = readMyPersonalHistory().filter((a) => !a.studentId || a.studentId === sid);
    const serverMine = (cachedStats.attempts || []).filter((a) => a.studentId === sid);
    const localFallbackMine = (readLocalFallbackStats().attempts || []).filter((a) => a.studentId === sid);

    const map = new Map();
    for (const item of [...serverMine, ...localFallbackMine, ...personalLocal]) {
      const key = `${(item.completedAt || "").slice(0, 16)}_${item.subject}_${item.score}_${item.totalQuestions || 0}`;
      if (!map.has(key)) map.set(key, item);
    }
    return Array.from(map.values());
  }

  function computeAchievementsAndStreak(attemptsList) {
    if (!Array.isArray(attemptsList) || attemptsList.length === 0) {
      return {
        streakDays: 0,
        badges: [],
        catalog: ACHIEVEMENTS_CATALOG.map((c) => ({ ...c, unlocked: false }))
      };
    }

    const daySet = new Set();
    const subjectSet = new Set();
    let totalCorrectAnswers = 0;
    let flawless10Count = 0;
    let hasGoodStart = false;
    let hasSniper = false;
    let hasNightOwl = false;
    let hasMarathon = false;
    let hasAiApprentice = false;
    let hasAiMaster = false;
    let hasKahootChamp = false;
    let hasExamPro = false;

    for (const a of attemptsList) {
      const qTotal = Number(a.totalQuestions) || 0;
      const qRight = Number(a.correctCount) || 0;
      const pct = Number(a.percent) || 0;

      totalCorrectAnswers += qRight;
      if (a.subject) subjectSet.add(String(a.subject).trim().toLowerCase());

      if (a.completedAt) {
        const d = new Date(a.completedAt);
        if (!isNaN(d.getTime())) {
          const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
          daySet.add(ymd);
          const hr = d.getHours();
          if (hr >= 0 && hr < 5) hasNightOwl = true;
        }
      }

      if (pct >= 80 && (qTotal >= 10 || a.testType === "open")) hasGoodStart = true;
      if (pct === 100 && qTotal >= 20) hasSniper = true;
      if (pct === 100 && qTotal >= 10) flawless10Count++;
      if (qTotal >= 100) hasMarathon = true;
      if (a.testType === "open") hasAiApprentice = true;
      if (a.testType === "open" && pct >= 88) hasAiMaster = true;
      if (a.isKahootWin) hasKahootChamp = true;
      if (a.isExamSim && pct >= 80) hasExamPro = true;
    }

    const sortedDays = Array.from(daySet).sort().reverse();
    let streakDays = 0;
    let maxHistoricalStreak = 0;

    if (sortedDays.length > 0) {
      // Максимальная серия в истории
      let curRun = 1;
      maxHistoricalStreak = 1;
      for (let i = 1; i < sortedDays.length; i++) {
        const dPrev = new Date(sortedDays[i - 1] + "T12:00:00");
        const dCur = new Date(sortedDays[i] + "T12:00:00");
        if (Math.round((dPrev - dCur) / 86400000) === 1) {
          curRun++;
          if (curRun > maxHistoricalStreak) maxHistoricalStreak = curRun;
        } else {
          curRun = 1;
        }
      }

      const today = new Date();
      const todayYmd = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
      const yest = new Date(today.getTime() - 86400000);
      const yestYmd = `${yest.getFullYear()}-${String(yest.getMonth() + 1).padStart(2, "0")}-${String(yest.getDate()).padStart(2, "0")}`;

      if (sortedDays[0] === todayYmd || sortedDays[0] === yestYmd) {
        streakDays = 1;
        let prevDate = new Date(sortedDays[0] + "T12:00:00");
        for (let i = 1; i < sortedDays.length; i++) {
          const curDate = new Date(sortedDays[i] + "T12:00:00");
          const diffDays = Math.round((prevDate - curDate) / 86400000);
          if (diffDays === 1) {
            streakDays++;
            prevDate = curDate;
          } else {
            break;
          }
        }
      }
    }

    const unlockedMap = {
      first_step: attemptsList.length >= 1,
      good_start: hasGoodStart,
      sniper: hasSniper,
      flawless_3: flawless10Count >= 3,
      streak_2: Math.max(streakDays, maxHistoricalStreak) >= 2,
      streak_5: Math.max(streakDays, maxHistoricalStreak) >= 5,
      marathon_100: hasMarathon,
      veteran_10: attemptsList.length >= 10,
      titan_500: totalCorrectAnswers >= 500,
      polymath_3: subjectSet.size >= 3,
      ai_apprentice: hasAiApprentice,
      ai_master: hasAiMaster,
      timed_pro: hasExamPro,
      blitz_champ: hasKahootChamp,
      night_owl: hasNightOwl
    };

    const catalog = ACHIEVEMENTS_CATALOG.map((item) => {
      const unlocked = Boolean(unlockedMap[item.id]);
      if (item.id === "streak_2" && streakDays >= 2) {
        return {
          ...item,
          unlocked,
          shortLabel: `${streakDays} дн.`
        };
      }
      return { ...item, unlocked };
    });

    const badges = catalog.filter((c) => c.unlocked);
    return { streakDays, badges, catalog };
  }

  // ==================== РЕПОРТЫ ОБ ОШИБКАХ (#19) И БАННЕР ОБЪЯВЛЕНИЙ (#7) ====================

  async function submitQuestionReport(reportPayload) {
    const prof = getMyProfile();
    const full = {
      ...reportPayload,
      studentId: prof.studentId,
      studentName: prof.name || "Студент"
    };

    const local = readLocalFallbackStats();
    local.reports.push({
      id: `lrep_${Date.now()}`,
      ...full,
      status: "open",
      createdAt: new Date().toISOString()
    });
    writeLocalFallbackStats(local);

    const resp = await apiStatsCall("POST", {
      action: "submit_report",
      report: full
    });
    return applyServerPayload(resp);
  }

  async function adminResolveReport(reportId, adminPassword) {
    const local = readLocalFallbackStats();
    const r = local.reports.find((x) => x.id === reportId);
    if (r) r.status = "resolved";
    writeLocalFallbackStats(local);

    const resp = await apiStatsCall("POST", {
      action: "resolve_report",
      reportId,
      adminPassword
    });
    return applyServerPayload(resp);
  }

  async function adminDeleteReport(reportId, adminPassword) {
    const local = readLocalFallbackStats();
    local.reports = local.reports.filter((x) => x.id !== reportId);
    writeLocalFallbackStats(local);

    const resp = await apiStatsCall("POST", {
      action: "delete_report",
      reportId,
      adminPassword
    });
    return applyServerPayload(resp);
  }

  async function adminSaveAnnouncement(announcementObj, adminPassword) {
    const local = readLocalFallbackStats();
    local.announcement = {
      ...announcementObj,
      updatedAt: new Date().toISOString()
    };
    writeLocalFallbackStats(local);

    const resp = await apiStatsCall("POST", {
      action: "save_announcement",
      announcement: announcementObj,
      adminPassword
    });
    return applyServerPayload(resp);
  }

  // ==================== УПРАВЛЕНИЕ СТУДЕНТАМИ ====================

  async function adminRenameStudent(studentId, newName, adminPassword) {
    const clean = String(newName || "").replace(/\s+/g, " ").trim().slice(0, 48);
    if (!clean) throw new Error("Имя не может быть пустым.");

    const local = readLocalFallbackStats();
    if (local.students[studentId]) {
      local.students[studentId].name = clean;
      local.students[studentId].lockedByAdmin = true;
    } else {
      local.students[studentId] = {
        id: studentId,
        name: clean,
        lockedByAdmin: true,
        registeredAt: new Date().toISOString()
      };
    }
    for (const a of local.attempts) {
      if (a.studentId === studentId) a.studentName = clean;
    }
    writeLocalFallbackStats(local);

    if (studentId === getOrCreateStudentId()) {
      localStorage.setItem(LS_STUDENT_NAME, clean);
      localStorage.setItem(LS_STUDENT_LOCKED, "1");
    }

    const resp = await apiStatsCall("POST", {
      action: "rename_student",
      studentId,
      newName: clean,
      adminPassword
    });
    return applyServerPayload(resp);
  }

  async function adminDeleteAttempt(attemptId, adminPassword) {
    const local = readLocalFallbackStats();
    local.attempts = local.attempts.filter((a) => a.id !== attemptId);
    writeLocalFallbackStats(local);

    const resp = await apiStatsCall("POST", {
      action: "delete_attempt",
      attemptId,
      adminPassword
    });
    return applyServerPayload(resp);
  }

  async function adminDeleteStudent(studentId, adminPassword) {
    const local = readLocalFallbackStats();
    delete local.students[studentId];
    local.attempts = local.attempts.filter((a) => a.studentId !== studentId);
    writeLocalFallbackStats(local);

    const resp = await apiStatsCall("POST", {
      action: "delete_student",
      studentId,
      adminPassword
    });
    return applyServerPayload(resp);
  }

  async function adminResetStats(clearStudents, adminPassword) {
    const local = readLocalFallbackStats();
    local.attempts = [];
    local.wrongCounts = {};
    if (clearStudents) {
      local.students = {};
    }
    writeLocalFallbackStats(local);

    const resp = await apiStatsCall("POST", {
      action: "reset_stats",
      clearStudents: Boolean(clearStudents),
      adminPassword
    });
    return applyServerPayload(resp);
  }

  async function loginWithStudentCode(rawCode, rawCodeName = "", rawDisplayName = "") {
    const cleanCode = String(rawCode || "").trim();
    const cleanCodeName = String(rawCodeName || "").replace(/\s+/g, " ").trim();
    const cleanDisplay = String(rawDisplayName || "").replace(/\s+/g, " ").trim().slice(0, 48);

    if (!cleanCode) {
      throw new Error("Введите ваш код (1–13).");
    }
    if (cleanCode !== "ghrdmbd" && !cleanCodeName) {
      throw new Error("Введите ваше кодовое имя по списку группы (например: Исмаил).");
    }

    let serverPayload = null;
    if (typeof location === "undefined" || location.protocol !== "file:") {
      try {
        const resp = await fetch("./api/journal", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          body: JSON.stringify({
            action: "student_get",
            code: cleanCode,
            codeName: cleanCodeName,
            requireCodeName: cleanCode !== "ghrdmbd"
          })
        });
        const data = await resp.json();
        if (!resp.ok) {
          throw new Error(data?.error || "Неверная пара кодового имени и кода.");
        }
        if (data && data.configured) {
          serverPayload = data;
        }
      } catch (err) {
        if (!(err instanceof TypeError) && !(err instanceof SyntaxError)) {
          throw err;
        }
      }
    }

    // Локальная проверка (фолбэк для file:// или офлайна)
    if (!serverPayload) {
      const localJ = readLocalFallbackJournal();
      if (cleanCode === "ghrdmbd") {
        const owner = localJ.students.find((s) => s.code === "1") || { code: "1", name: "Исмаил" };
        serverPayload = { isAdminLogin: true, student: owner };
      } else {
        const st = localJ.students.find((s) => String(s.code).toLowerCase() === cleanCode.toLowerCase());
        if (!st || cleanCodeName.toLowerCase() !== st.name.toLowerCase()) {
          throw new Error("Неверная пара кодового имени и кода! Проверьте своё имя по списку группы и номер (1–13).");
        }
        serverPayload = { isAdminLogin: false, student: st };
      }
    }

    const st = serverPayload.student;
    const chosenDisplayName = cleanDisplay || st.name;

    localStorage.setItem(LS_STUDENT_CODE, String(st.code));
    localStorage.setItem(LS_STUDENT_CODENAME, String(st.name));
    localStorage.setItem(LS_STUDENT_ID, `code_${st.code}`);
    localStorage.setItem(LS_STUDENT_NAME, chosenDisplayName);

    await registerStudentName(chosenDisplayName).catch(() => {});

    return {
      profile: getMyProfile(),
      isAdminLogin: Boolean(serverPayload.isAdminLogin)
    };
  }

  // ==================== KAHOOT API С ЛОКАЛЬНЫМ РЕЗЕРВОМ (#8) ====================

  async function kahootCreateRoom({ testId, subject, timePerQ, questions }) {
    const prof = getMyProfile();
    const hostName = prof.name || "Ведущий";
    const resp = await apiStatsCall("POST", {
      action: "kahoot_create",
      hostId: prof.studentId,
      hostName,
      testId,
      subject,
      timePerQ,
      questions
    });
    if (resp && resp.configured && resp.room) {
      return resp;
    }

    // Локальный фолбэк (если GITHUB_STATS_TOKEN ещё не подключён — можно играть соло или в одной вкладке/браузере!)
    const local = readLocalFallbackStats();
    const pin = String(Math.floor(1000 + Math.random() * 9000));
    const room = {
      pin,
      hostId: prof.studentId,
      hostName,
      testId,
      subject,
      timePerQ: Number(timePerQ) || 20,
      status: "lobby",
      currentQ: 0,
      questionStartedAt: 0,
      questions,
      players: {
        [prof.studentId]: {
          id: prof.studentId,
          name: hostName,
          score: 0,
          streak: 0,
          lastPoints: 0,
          answers: {}
        }
      },
      createdAt: new Date().toISOString()
    };
    local.rooms[pin] = room;
    writeLocalFallbackStats(local);
    return { configured: false, serverNow: Date.now(), room };
  }

  async function kahootJoinRoom(pin) {
    const prof = getMyProfile();
    const cleanPin = String(pin || "").trim();
    const resp = await apiStatsCall("POST", {
      action: "kahoot_join",
      pin: cleanPin,
      studentId: prof.studentId,
      studentName: prof.name || "Игрок"
    });
    if (resp && resp.configured && resp.room) {
      return resp;
    }

    const local = readLocalFallbackStats();
    const room = local.rooms[cleanPin];
    if (!room) throw new Error(`Комната с PIN-кодом ${cleanPin} не найдена.`);
    if (!room.players[prof.studentId]) {
      room.players[prof.studentId] = {
        id: prof.studentId,
        name: prof.name || "Игрок",
        score: 0,
        streak: 0,
        lastPoints: 0,
        answers: {}
      };
      writeLocalFallbackStats(local);
    }
    return { configured: false, serverNow: Date.now(), room };
  }

  async function kahootPollRoom(pin) {
    const cleanPin = String(pin || "").trim();
    const resp = await apiStatsCall("GET", null, `?pin=${encodeURIComponent(cleanPin)}`);
    if (resp && resp.configured) {
      return resp;
    }
    const local = readLocalFallbackStats();
    const room = local.rooms[cleanPin] || null;
    if (room && room.status === "question") {
      const limitMs = (Number(room.timePerQ) || 20) * 1000;
      if (Date.now() - (room.questionStartedAt || 0) > limitMs + 1000) {
        room.status = "scoreboard";
        writeLocalFallbackStats(local);
      }
    }
    return { configured: false, serverNow: Date.now(), room };
  }

  async function kahootAdvanceRoom(pin) {
    const prof = getMyProfile();
    const cleanPin = String(pin || "").trim();
    const resp = await apiStatsCall("POST", {
      action: "kahoot_advance",
      pin: cleanPin,
      hostId: prof.studentId
    });
    if (resp && resp.configured && resp.room) {
      return resp;
    }

    const local = readLocalFallbackStats();
    const room = local.rooms[cleanPin];
    if (!room) throw new Error("Комната не найдена.");
    if (room.status === "lobby") {
      room.status = "question";
      room.currentQ = 0;
      room.questionStartedAt = Date.now();
    } else if (room.status === "question") {
      room.status = "scoreboard";
    } else if (room.status === "scoreboard") {
      if (room.currentQ + 1 < room.questions.length) {
        room.currentQ += 1;
        room.status = "question";
        room.questionStartedAt = Date.now();
        for (const p of Object.values(room.players)) p.lastPoints = 0;
      } else {
        room.status = "finished";
      }
    }
    writeLocalFallbackStats(local);
    return { configured: false, serverNow: Date.now(), room };
  }

  async function kahootSubmitAnswer(pin, qIdx, optIdx) {
    const prof = getMyProfile();
    const cleanPin = String(pin || "").trim();
    const resp = await apiStatsCall("POST", {
      action: "kahoot_answer",
      pin: cleanPin,
      studentId: prof.studentId,
      studentName: prof.name || "Игрок",
      qIdx,
      optIdx
    });
    if (resp && resp.configured && resp.room) {
      return resp;
    }

    const local = readLocalFallbackStats();
    const room = local.rooms[cleanPin];
    if (!room) throw new Error("Комната не найдена.");
    const player = room.players[prof.studentId];
    if (player && room.status === "question" && qIdx === room.currentQ && !player.answers[qIdx]) {
      const q = room.questions[qIdx];
      const limitMs = (Number(room.timePerQ) || 20) * 1000;
      const elapsedMs = Math.max(0, Date.now() - (room.questionStartedAt || Date.now()));
      const isCorrect = optIdx === q.correctIndex && elapsedMs <= limitMs + 2000;
      let points = 0;
      if (isCorrect) {
        const speedRatio = Math.max(0, Math.min(1, 1 - elapsedMs / limitMs));
        player.streak = (player.streak || 0) + 1;
        points = Math.round(100 + 50 * speedRatio) + Math.min(45, (player.streak - 1) * 15);
      } else {
        player.streak = 0;
      }
      player.score += points;
      player.lastPoints = points;
      player.answers[qIdx] = { optIdx, correct: isCorrect, points, elapsedMs };
      const allPlayers = Object.values(room.players);
      if (allPlayers.every((pl) => Boolean(pl.answers?.[qIdx]))) {
        room.status = "scoreboard";
      }
      writeLocalFallbackStats(local);
    }
    return { configured: false, serverNow: Date.now(), room };
  }

  function getCachedStats() {
    return cachedStats;
  }

  function getTopWrongNumbersForTest(testId, limit = 30) {
    const counts = cachedStats.wrongCounts?.[testId] || {};
    return Object.entries(counts)
      .map(([qNum, cnt]) => ({ questionNumber: Number(qNum), count: Number(cnt) || 0 }))
      .filter((x) => x.questionNumber > 0 && x.count > 0)
      .sort((a, b) => b.count - a.count)
      .slice(0, limit);
  }

  global.ExamStats = {
    DEFAULT_GROUP_STUDENTS,
    ACHIEVEMENTS_CATALOG,
    getMyProfile,
    getMyCombinedAttempts,
    logoutCurrentProfile,
    loginWithStudentCode,
    readLocalFallbackJournal,
    writeLocalFallbackJournal,
    fetchStats,
    getCachedStats,
    readMyPersonalHistory,
    computeAchievementsAndStreak,
    getTopWrongNumbersForTest,
    registerStudentName,
    recordAttempt,
    submitQuestionReport,
    adminResolveReport,
    adminDeleteReport,
    adminSaveAnnouncement,
    adminRenameStudent,
    adminDeleteAttempt,
    adminDeleteStudent,
    adminResetStats,
    kahootCreateRoom,
    kahootJoinRoom,
    kahootPollRoom,
    kahootAdvanceRoom,
    kahootSubmitAnswer
  };
})(window);
