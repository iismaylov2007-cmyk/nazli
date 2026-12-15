/**
 * Vercel Serverless API (/api/stats):
 * Единое живое облако группы на базе Secret GitHub Gist (через GITHUB_STATS_TOKEN, без пересборки Vercel):
 * - Профили студентов, таблица результатов и переименование админом
 * - Агрегация самых частых ошибок группы (wrongCounts)
 * - Сигналы об опечатках/ошибках в вопросах от студентов (reports)
 * - Баннер объявлений и таймер обратного отсчёта до экзаменов от Админа (announcement)
 * - Live Kahoot-комнаты по 4-значному PIN-коду с синхронным таймером, комбо-очками и таблицей после каждого вопроса (rooms)
 */

const STATS_GIST_FILENAME = "examprep_group_stats.json";
const STATS_GIST_DESC = "ExamPrep — Облачная база статистики, Kahoot-комнат и объявлений группы";
const ADMIN_PASSWORD = process.env.CREATOR_PASSWORD || "ghrdmbd";
const MAX_ATTEMPTS_STORED = 3000;
const ROOM_TTL_MS = 6 * 60 * 60 * 1000; // 6 часов жизни Kahoot-комнат

let cachedGistId = process.env.STATS_GIST_ID || null;

function emptyStatsData() {
  return {
    version: 2,
    updatedAt: new Date().toISOString(),
    students: {},
    attempts: [],
    wrongCounts: {},
    reports: [],
    announcement: {
      text: "",
      exams: [],
      updatedAt: null
    },
    rooms: {}
  };
}

function normalizeStatsData(raw) {
  const base = emptyStatsData();
  if (!raw || typeof raw !== "object") return base;
  return {
    version: 2,
    updatedAt: raw.updatedAt || base.updatedAt,
    students: raw.students && typeof raw.students === "object" ? raw.students : {},
    attempts: Array.isArray(raw.attempts) ? raw.attempts : [],
    wrongCounts: raw.wrongCounts && typeof raw.wrongCounts === "object" ? raw.wrongCounts : {},
    reports: Array.isArray(raw.reports) ? raw.reports : [],
    announcement:
      raw.announcement && typeof raw.announcement === "object"
        ? {
            text: String(raw.announcement.text || ""),
            exams: Array.isArray(raw.announcement.exams) ? raw.announcement.exams : [],
            updatedAt: raw.announcement.updatedAt || null
          }
        : base.announcement,
    rooms: raw.rooms && typeof raw.rooms === "object" ? raw.rooms : {}
  };
}

function pruneExpiredRooms(roomsObj) {
  const now = Date.now();
  for (const pin of Object.keys(roomsObj)) {
    const created = new Date(roomsObj[pin]?.createdAt || 0).getTime();
    if (!created || now - created > ROOM_TTL_MS) {
      delete roomsObj[pin];
    }
  }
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

async function findOrCreateStatsGist(token) {
  if (cachedGistId) {
    try {
      const existing = await ghRequest(`/gists/${cachedGistId}`, token);
      if (existing && existing.files && existing.files[STATS_GIST_FILENAME]) {
        return existing;
      }
    } catch (_) {
      cachedGistId = null;
    }
  }

  const gists = await ghRequest("/gists?per_page=100", token);
  if (Array.isArray(gists)) {
    const found = gists.find((g) => g.files && g.files[STATS_GIST_FILENAME]);
    if (found) {
      cachedGistId = found.id;
      return await ghRequest(`/gists/${found.id}`, token);
    }
  }

  const initial = emptyStatsData();
  const created = await ghRequest("/gists", token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      description: STATS_GIST_DESC,
      public: false,
      files: {
        [STATS_GIST_FILENAME]: {
          content: JSON.stringify(initial, null, 2)
        }
      }
    })
  });
  cachedGistId = created.id;
  return created;
}

async function readStatsFromGist(token) {
  const gist = await findOrCreateStatsGist(token);
  const fileObj = gist.files?.[STATS_GIST_FILENAME];
  let rawContent = fileObj?.content || "";

  if (fileObj?.truncated && fileObj?.raw_url) {
    const rawResp = await fetch(fileObj.raw_url, {
      headers: { Authorization: `Bearer ${token}` }
    });
    rawContent = await rawResp.text();
  }

  let parsed = emptyStatsData();
  try {
    parsed = normalizeStatsData(JSON.parse(rawContent));
  } catch (_) {}

  pruneExpiredRooms(parsed.rooms);
  return { gistId: gist.id, data: parsed };
}

async function writeStatsToGist(token, gistId, statsData) {
  statsData.updatedAt = new Date().toISOString();
  if (statsData.attempts.length > MAX_ATTEMPTS_STORED) {
    statsData.attempts = statsData.attempts.slice(-MAX_ATTEMPTS_STORED);
  }
  if (statsData.reports.length > 400) {
    statsData.reports = statsData.reports.slice(-400);
  }
  pruneExpiredRooms(statsData.rooms);

  await ghRequest(`/gists/${gistId}`, token, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      files: {
        [STATS_GIST_FILENAME]: {
          content: JSON.stringify(statsData, null, 2)
        }
      }
    })
  });
}

function cleanStudentName(name) {
  return String(name || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 48);
}

// Для клиента Kahoot во время вопроса скрываем correctIndex, пока статус === "question"
function sanitizeRoomForClient(room) {
  if (!room) return null;
  const hideRight = room.status === "question" || room.status === "lobby";
  return {
    ...room,
    questions: (room.questions || []).map((q, idx) => ({
      ...q,
      correctIndex: hideRight && idx >= room.currentQ ? -1 : q.correctIndex
    }))
  };
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  const token = (process.env.GITHUB_STATS_TOKEN || "").trim();
  if (!token) {
    return res.status(200).json({
      configured: false,
      serverNow: Date.now(),
      ...emptyStatsData()
    });
  }

  try {
    if (req.method === "GET") {
      const urlObj = new URL(req.url, "http://localhost");
      const pin = (urlObj.searchParams.get("pin") || "").trim();
      const { gistId, data } = await readStatsFromGist(token);

      if (pin) {
        const room = data.rooms[pin] || null;
        // Если время вопроса истекло (> limit + 1.5с), автоматически переводим раунд в таблицу очков
        if (room && room.status === "question") {
          const limitMs = (Number(room.timePerQ) || 20) * 1000;
          if (Date.now() - (room.questionStartedAt || 0) > limitMs + 1500) {
            room.status = "scoreboard";
            await writeStatsToGist(token, gistId, data);
          }
        }
        return res.status(200).json({
          configured: true,
          serverNow: Date.now(),
          room: sanitizeRoomForClient(room)
        });
      }

      const { rooms, ...publicStats } = data;
      return res.status(200).json({
        configured: true,
        serverNow: Date.now(),
        ...publicStats
      });
    }

    if (req.method !== "POST") {
      return res.status(405).json({ error: "Method not allowed" });
    }

    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    const action = body.action;
    const { gistId, data } = await readStatsFromGist(token);

    // 1. Регистрация студента
    if (action === "register_student") {
      const studentId = String(body.studentId || "").trim().slice(0, 64);
      const name = cleanStudentName(body.name);
      if (!studentId || !name) {
        return res.status(400).json({ error: "Укажите корректное имя студента." });
      }
      const existing = data.students[studentId];
      const now = new Date().toISOString();
      if (existing && existing.lockedByAdmin) {
        existing.lastSeenAt = now;
      } else {
        data.students[studentId] = {
          id: studentId,
          name,
          lockedByAdmin: false,
          registeredAt: existing?.registeredAt || now,
          lastSeenAt: now
        };
      }
      await writeStatsToGist(token, gistId, data);
      const { rooms, ...rest } = data;
      return res.status(200).json({
        configured: true,
        student: data.students[studentId],
        ...rest
      });
    }

    // 2. Запись попытки + учёт самых частых ошибок группы
    if (action === "record_attempt") {
      const att = body.attempt || {};
      const studentId = String(att.studentId || "").trim().slice(0, 64);
      if (!studentId || !att.subject) {
        return res.status(400).json({ error: "Некорректные данные попытки." });
      }
      const now = new Date().toISOString();
      const knownStudent = data.students[studentId];
      const fallbackName = cleanStudentName(att.studentName) || "Студент";

      if (!knownStudent) {
        data.students[studentId] = {
          id: studentId,
          name: fallbackName,
          lockedByAdmin: false,
          registeredAt: now,
          lastSeenAt: now
        };
      } else {
        knownStudent.lastSeenAt = now;
      }

      // Учитываем номера вопросов, в которых ошиблись одногруппники (Топ ошибок группы #6)
      const testId = String(att.testId || "").trim();
      if (testId && Array.isArray(att.wrongQuestionNumbers) && att.wrongQuestionNumbers.length > 0) {
        if (!data.wrongCounts[testId]) data.wrongCounts[testId] = {};
        for (const qNum of att.wrongQuestionNumbers.slice(0, 350)) {
          const k = String(Number(qNum) || 0);
          if (k !== "0") {
            data.wrongCounts[testId][k] = (Number(data.wrongCounts[testId][k]) || 0) + 1;
          }
        }
      }

      let record = null;
      // Если это НЕ «черновая тренировка» (#20) — добавляем в общий рейтинг группы
      if (!att.isDraft) {
        const officialName = data.students[studentId].name;
        const score = Math.max(0, Math.round((Number(att.score) || 0) * 100) / 100);
        const maxScore = Math.max(0.1, Math.round((Number(att.maxScore) || 1) * 100) / 100);
        const percent = Math.min(100, Math.max(0, Math.round((score / maxScore) * 100)));

        record = {
          id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          studentId,
          studentName: officialName,
          testId,
          subject: String(att.subject || "").trim().slice(0, 120),
          testType: att.testType === "open" ? "open" : "closed",
          modeLabel: String(att.modeLabel || "").trim().slice(0, 100),
          isExamSim: Boolean(att.isExamSim),
          isKahootWin: Boolean(att.isKahootWin),
          score,
          maxScore,
          percent,
          correctCount: Number(att.correctCount) || 0,
          totalQuestions: Number(att.totalQuestions) || 0,
          completedAt: now
        };
        data.attempts.push(record);
      }

      await writeStatsToGist(token, gistId, data);
      const { rooms, ...rest } = data;
      return res.status(200).json({ configured: true, recorded: record, ...rest });
    }

    // 3. Сигнал об ошибке в вопросе от одногруппника (#19)
    if (action === "submit_report") {
      const rep = body.report || {};
      const comment = String(rep.comment || "").trim().slice(0, 500);
      if (!comment) {
        return res.status(400).json({ error: "Опишите замеченную ошибку." });
      }
      const studentId = String(rep.studentId || "").trim().slice(0, 64);
      const studentName =
        data.students[studentId]?.name || cleanStudentName(rep.studentName) || "Студент";

      const newReport = {
        id: `rep_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        testId: String(rep.testId || ""),
        subject: String(rep.subject || "").slice(0, 120),
        testType: rep.testType === "open" ? "open" : "closed",
        questionNumber: Number(rep.questionNumber) || 1,
        questionPreview: String(rep.questionPreview || "").slice(0, 220),
        studentId,
        studentName,
        comment,
        status: "open",
        createdAt: new Date().toISOString()
      };
      data.reports.push(newReport);
      await writeStatsToGist(token, gistId, data);
      const { rooms, ...rest } = data;
      return res.status(200).json({ configured: true, report: newReport, ...rest });
    }

    // ==================== LIVE KAHOOT-БАТТЛ ПО PIN-КОДУ (#8) ====================

    if (action === "kahoot_create") {
      const hostId = String(body.hostId || "").trim().slice(0, 64);
      const hostName =
        data.students[hostId]?.name || cleanStudentName(body.hostName) || "Ведущий";
      const rawQuestions = Array.isArray(body.questions) ? body.questions.slice(0, 50) : [];
      if (!hostId || rawQuestions.length === 0) {
        return res.status(400).json({ error: "Не удалось создать комнату без вопросов." });
      }

      let pin = "";
      for (let tries = 0; tries < 20; tries++) {
        const candidate = String(Math.floor(1000 + Math.random() * 9000));
        if (!data.rooms[candidate]) {
          pin = candidate;
          break;
        }
      }
      if (!pin) pin = String(Date.now()).slice(-4);

      const cleanQuestions = rawQuestions.map((q, idx) => ({
        number: q.number || idx + 1,
        text: String(q.text || "").slice(0, 1600),
        textHtml: String(q.textHtml || "").slice(0, 3600),
        options: (q.options || []).slice(0, 5).map((o) => String(o || "").slice(0, 450)),
        optionsHtml: (q.optionsHtml || []).slice(0, 5).map((o) => String(o || "").slice(0, 1200)),
        correctIndex: Math.max(0, Number(q.correctIndex) || 0)
      }));

      const room = {
        pin,
        hostId,
        hostName,
        testId: String(body.testId || ""),
        subject: String(body.subject || "Предмет").slice(0, 120),
        timePerQ: Math.max(8, Math.min(90, Number(body.timePerQ) || 20)),
        status: "lobby",
        currentQ: 0,
        questionStartedAt: 0,
        questions: cleanQuestions,
        players: {
          [hostId]: {
            id: hostId,
            name: hostName,
            score: 0,
            streak: 0,
            lastPoints: 0,
            answers: {}
          }
        },
        createdAt: new Date().toISOString()
      };

      data.rooms[pin] = room;
      await writeStatsToGist(token, gistId, data);
      return res.status(200).json({
        configured: true,
        serverNow: Date.now(),
        room: sanitizeRoomForClient(room)
      });
    }

    if (action === "kahoot_join") {
      const pin = String(body.pin || "").trim();
      const room = data.rooms[pin];
      if (!room) {
        return res.status(404).json({ error: `Комната с PIN-кодом ${pin} не найдена.` });
      }
      const studentId = String(body.studentId || "").trim().slice(0, 64);
      const studentName =
        data.students[studentId]?.name || cleanStudentName(body.studentName) || "Игрок";
      if (!room.players[studentId]) {
        room.players[studentId] = {
          id: studentId,
          name: studentName,
          score: 0,
          streak: 0,
          lastPoints: 0,
          answers: {}
        };
        await writeStatsToGist(token, gistId, data);
      }
      return res.status(200).json({
        configured: true,
        serverNow: Date.now(),
        room: sanitizeRoomForClient(room)
      });
    }

    if (action === "kahoot_advance") {
      const pin = String(body.pin || "").trim();
      const room = data.rooms[pin];
      if (!room) return res.status(404).json({ error: "Комната не найдена." });
      if (room.hostId !== body.hostId) {
        return res.status(403).json({ error: "Только создатель комнаты может переключать раунды." });
      }

      if (room.status === "lobby") {
        room.status = "question";
        room.currentQ = 0;
        room.questionStartedAt = Date.now();
        for (const p of Object.values(room.players)) {
          p.lastPoints = 0;
        }
      } else if (room.status === "question") {
        room.status = "scoreboard";
      } else if (room.status === "scoreboard") {
        if (room.currentQ + 1 < room.questions.length) {
          room.currentQ += 1;
          room.status = "question";
          room.questionStartedAt = Date.now();
          for (const p of Object.values(room.players)) {
            p.lastPoints = 0;
          }
        } else {
          room.status = "finished";
        }
      }

      await writeStatsToGist(token, gistId, data);
      return res.status(200).json({
        configured: true,
        serverNow: Date.now(),
        room: sanitizeRoomForClient(room)
      });
    }

    if (action === "kahoot_answer") {
      const pin = String(body.pin || "").trim();
      const room = data.rooms[pin];
      if (!room) return res.status(404).json({ error: "Комната не найдена." });

      const studentId = String(body.studentId || "").trim().slice(0, 64);
      const qIdx = Number(body.qIdx);
      const optIdx = Number(body.optIdx);

      if (!room.players[studentId]) {
        room.players[studentId] = {
          id: studentId,
          name: data.students[studentId]?.name || cleanStudentName(body.studentName) || "Игрок",
          score: 0,
          streak: 0,
          lastPoints: 0,
          answers: {}
        };
      }

      const player = room.players[studentId];
      if (room.status === "question" && qIdx === room.currentQ && !player.answers[qIdx]) {
        const q = room.questions[qIdx];
        const limitMs = (Number(room.timePerQ) || 20) * 1000;
        const elapsedMs = Math.max(0, Date.now() - (room.questionStartedAt || Date.now()));
        const isCorrect = optIdx === q.correctIndex && elapsedMs <= limitMs + 2500;

        let points = 0;
        if (isCorrect) {
          const speedRatio = Math.max(0, Math.min(1, 1 - elapsedMs / limitMs));
          const basePts = Math.round(100 + 50 * speedRatio);
          player.streak = (player.streak || 0) + 1;
          const streakBonus = Math.min(45, (player.streak - 1) * 15);
          points = basePts + streakBonus;
        } else {
          player.streak = 0;
        }

        player.score = (player.score || 0) + points;
        player.lastPoints = points;
        player.answers[qIdx] = {
          optIdx,
          correct: isCorrect,
          points,
          elapsedMs
        };

        // Если все игроки в комнате уже ответили — сразу открываем таблицу очков раунда!
        const allPlayers = Object.values(room.players);
        if (allPlayers.length > 0 && allPlayers.every((pl) => Boolean(pl.answers?.[qIdx]))) {
          room.status = "scoreboard";
        }

        await writeStatsToGist(token, gistId, data);
      }

      return res.status(200).json({
        configured: true,
        serverNow: Date.now(),
        room: sanitizeRoomForClient(room)
      });
    }

    // ==================== АДМИНСКИЕ ДЕЙСТВИЯ (ТРЕБУЮТ ПАРОЛЬ СОЗДАТЕЛЯ) ====================

    if (body.adminPassword !== ADMIN_PASSWORD) {
      return res.status(403).json({ error: "Неверный пароль администратора." });
    }

    if (action === "rename_student") {
      const studentId = String(body.studentId || "").trim();
      const newName = cleanStudentName(body.newName);
      if (!studentId || !newName) {
        return res.status(400).json({ error: "Укажите студента и новое имя." });
      }
      const now = new Date().toISOString();
      if (!data.students[studentId]) {
        data.students[studentId] = {
          id: studentId,
          name: newName,
          lockedByAdmin: true,
          registeredAt: now,
          lastSeenAt: now
        };
      } else {
        data.students[studentId].name = newName;
        data.students[studentId].lockedByAdmin = true;
      }
      for (const a of data.attempts) {
        if (a.studentId === studentId) a.studentName = newName;
      }
      await writeStatsToGist(token, gistId, data);
      const { rooms, ...rest } = data;
      return res.status(200).json({ configured: true, ...rest });
    }

    if (action === "delete_attempt") {
      const attemptId = String(body.attemptId || "").trim();
      data.attempts = data.attempts.filter((a) => a.id !== attemptId);
      await writeStatsToGist(token, gistId, data);
      const { rooms, ...rest } = data;
      return res.status(200).json({ configured: true, ...rest });
    }

    if (action === "delete_student") {
      const studentId = String(body.studentId || "").trim();
      delete data.students[studentId];
      data.attempts = data.attempts.filter((a) => a.studentId !== studentId);
      await writeStatsToGist(token, gistId, data);
      const { rooms, ...rest } = data;
      return res.status(200).json({ configured: true, ...rest });
    }

    if (action === "reset_stats") {
      data.attempts = [];
      data.wrongCounts = {};
      if (body.clearStudents) {
        data.students = {};
      }
      await writeStatsToGist(token, gistId, data);
      const { rooms, ...rest } = data;
      return res.status(200).json({ configured: true, ...rest });
    }

    if (action === "save_announcement") {
      const ann = body.announcement || {};
      data.announcement = {
        text: String(ann.text || "").trim().slice(0, 600),
        exams: Array.isArray(ann.exams)
          ? ann.exams.slice(0, 15).map((ex, i) => ({
              id: ex.id || `ex_${Date.now()}_${i}`,
              subject: String(ex.subject || "").trim().slice(0, 100),
              dateTime: String(ex.dateTime || "").trim().slice(0, 40),
              room: String(ex.room || "").trim().slice(0, 60)
            }))
          : [],
        updatedAt: new Date().toISOString()
      };
      await writeStatsToGist(token, gistId, data);
      const { rooms, ...rest } = data;
      return res.status(200).json({ configured: true, ...rest });
    }

    if (action === "resolve_report") {
      const reportId = String(body.reportId || "").trim();
      const target = data.reports.find((r) => r.id === reportId);
      if (target) target.status = "resolved";
      await writeStatsToGist(token, gistId, data);
      const { rooms, ...rest } = data;
      return res.status(200).json({ configured: true, ...rest });
    }

    if (action === "delete_report") {
      const reportId = String(body.reportId || "").trim();
      data.reports = data.reports.filter((r) => r.id !== reportId);
      await writeStatsToGist(token, gistId, data);
      const { rooms, ...rest } = data;
      return res.status(200).json({ configured: true, ...rest });
    }

    return res.status(400).json({ error: "Неизвестное действие." });
  } catch (err) {
    return res.status(500).json({
      error: `Ошибка сервера статистики: ${err.message || String(err)}`
    });
  }
};
