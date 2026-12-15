/**
 * Основное приложение ExamPrep (v3 — Полная версия):
 * Включает все базовые возможности + 17 интерактивных функций:
 * - #17 PWA + работа офлайн без интернета + предзагрузка всех тестов в кэш телефона
 * - #8  Live Kahoot-Баттл по PIN-коду с таймером, комбо-очками и таблицей после каждого вопроса
 * - #19 Кнопка «🚩 Сообщить об ошибке в вопросе» и вкладка репортов у Админа с переходом к вопросу в 1 клик
 * - #7  Баннер объявлений и живой таймер обратного отсчёта до экзаменов от Админа
 * - #1  Закладки «⭐ Сложные вопросы» + шкала личного освоения предмета
 * - #2  Автосохранение незаконченного теста («▶️ Продолжить с того же вопроса»)
 * - #3  Режим «⏱️ Экзамен на время» (с таймером и без подсказок до сдачи)
 * - #4  Голосовой ввод ответа микрофоном в открытых билетах
 * - #6  Авто-подборка «⚠️ Топ самых частых ошибок всей группы»
 * - #12 Ачивки-значки и огонёк ударного режима 🔥 в рейтинге
 * - #13 Выгрузка компактной PDF-шпаргалки по своим ошибкам и сложным вопросам
 * - #15 Генерация быстрого закрытого блиц-теста от ИИ по тексту открытого билета
 * - #16 Режим «🧠 Умное покрытие 100% базы без повторов уже выученного»
 * - #20 Личный график роста баллов («📈 Мой прогресс») + галочка «🕵️ Черновая тренировка»
 * - #22 Личный маркер-текстовыделитель при чтении конспектов и тестов
 */

(function () {
  "use strict";

  const CREATOR_PASSWORD = "ghrdmbd";
  const MINI_PAGE_SIZE = 25;
  const EDITOR_PAGE_SIZE = 12;
  const LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"];

  let deferredPwaPrompt = null;
  let examTimerIntervalId = null;
  let bannerCountdownIntervalId = null;

  const state = {
    mode: "viewer", // 'viewer' | 'kahoot' | 'stats' | 'creator'
    isCreatorAuthed:
      sessionStorage.getItem("examprep_creator_authed") === "1" ||
      localStorage.getItem("examprep_creator_authed") === "1",
    summaries: [],
    selectedSubjectFilter: "ALL",
    viewerSearchQuery: "",
    kahootPreselectTestId: null,

    // Панель создателя
    creatorTab: "create", // 'create' | 'list' | 'reports' | 'banner' | 'students' | 'publish'
    lastUploadedBuffer: null,
    lastUploadedFileName: "",
    editorPage: 0,
    editorFilterUnresolved: false,
    draftTest: createEmptyDraft(),

    // Режим просмотра
    activeTest: null,
    viewerSubscreen: "home", // 'home' | 'closed_hub' | 'closed_read' | 'closed_quiz' | 'closed_result' | 'open_hub' | 'open_read_tickets' | 'open_read_questions' | 'open_cloze' | 'open_exam' | 'open_result'

    // Опции черновика (#20) и маркера (#22)
    isDraftTraining: false,
    markerEnabled: false,
    audioSpeed: 1.0,

    // Закрытый тест — чтение, тренировка и экзамен на время (#3)
    readPage: 0,
    readSearch: "",
    shuffleOptionsInQuiz: true,
    quizQuestions: [],
    quizCurrentIdx: 0,
    quizMiniPage: 0,
    quizModeLabel: "Тренировка",
    quizAttemptRecorded: false,
    quizIsExamSim: false,
    quizExamEndsAt: 0,
    quizIsTempBlitz: false,

    // Открытый тест — чтение и экзамен с ИИ
    openReadTicketIdx: 0,
    openHideAnswers: false,
    openExamTitle: "",
    openExamQuestions: [],
    openGradingInProgress: false,
    openGradingReport: null,
    blitzGenerating: false,

    // Модалка репорта ошибки (#19)
    pendingReportTarget: null,

    // Статистика и рейтинг
    statsViewMode: "attempts", // 'attempts' | 'leaderboard' | 'my_progress'
    statsSubjectFilter: "ALL",
    statsTypeFilter: "ALL",
    statsSortBy: "date_desc",
    statsStudentSearch: ""
  };

  function createEmptyDraft() {
    return {
      id: null,
      subject: "",
      title: "",
      type: "closed",
      closedVariant: "A",
      openVariant: "tickets",
      pointsPerQuestion: 1,
      questionsPerTicket: 5,
      splitStrategy: "auto",
      questions: []
    };
  }

  // ==================== УТИЛИТЫ ====================

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function shuffleArray(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function formatScore(num) {
    const rounded = Math.round(Number(num) * 100) / 100;
    return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1).replace(/\.0$/, "");
  }

  function formatDateTimeRu(isoStr) {
    if (!isoStr) return "—";
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return "—";
    return d.toLocaleString("ru-RU", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    });
  }

  function formatCountdownLeft(targetIso) {
    if (!targetIso) return "";
    const target = new Date(targetIso).getTime();
    if (isNaN(target)) return "";
    const diff = target - Date.now();
    if (diff <= 0) return "Уже начался / прошёл";
    const days = Math.floor(diff / 86400000);
    const hours = Math.floor((diff % 86400000) / 3600000);
    const mins = Math.floor((diff % 3600000) / 60000);
    const parts = [];
    if (days > 0) parts.push(`${days} дн.`);
    parts.push(`${hours} ч.`);
    parts.push(`${mins} мин.`);
    return parts.join(" ");
  }

  function formatMmSs(totalSeconds) {
    const s = Math.max(0, Math.ceil(totalSeconds));
    const mm = String(Math.floor(s / 60)).padStart(2, "0");
    const ss = String(s % 60).padStart(2, "0");
    return `${mm}:${ss}`;
  }

  function showToast(message, type = "info") {
    const container = document.getElementById("toastContainer");
    if (!container) return;
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => el.remove(), 4200);
  }

  function openImageZoom(src) {
    const modal = document.getElementById("imageZoomModal");
    const img = document.getElementById("zoomedImageEl");
    if (modal && img && src) {
      img.src = src;
      modal.classList.remove("hidden");
    }
  }

  function renderRichDisplay(htmlVal, plainFallback, legacyImages = [], hlTestId = null, hlKey = null) {
    const safe = window.RichEditor.toDisplayHtml(htmlVal, plainFallback, legacyImages);
    if (hlTestId && hlKey && window.StudyTools) {
      return window.StudyTools.applyHighlightsToHtml(safe, hlTestId, hlKey);
    }
    return safe;
  }

  function stopExamSimTimer() {
    if (examTimerIntervalId) {
      clearInterval(examTimerIntervalId);
      examTimerIntervalId = null;
    }
  }

  async function refreshSummaries() {
    state.summaries = await window.ExamStorage.loadAllSummaries();
  }

  // ==================== ТЕМА, ШАПКА, PWA (#17) И РЕПОРТЫ (#19) ====================

  function initTheme() {
    const saved = localStorage.getItem("examprep_theme") || "light";
    document.documentElement.setAttribute("data-theme", saved);
    const btn = document.getElementById("btnThemeToggle");
    if (btn) btn.textContent = saved === "dark" ? "☀️" : "🌙";
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute("data-theme") || "light";
    const next = current === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem("examprep_theme", next);
    const btn = document.getElementById("btnThemeToggle");
    if (btn) btn.textContent = next === "dark" ? "☀️" : "🌙";
  }

  let pendingPasswordSuccessCb = null;

  function updateModeHeaderUI() {
    document.getElementById("btnViewerMode")?.classList.toggle("active", state.mode === "viewer");
    document.getElementById("btnJournalMode")?.classList.toggle("active", state.mode === "journal");
    document.getElementById("btnKahootMode")?.classList.toggle("active", state.mode === "kahoot");
    document.getElementById("btnStatsMode")?.classList.toggle("active", state.mode === "stats");
    document.getElementById("btnCreatorMode")?.classList.toggle("active", state.mode === "creator");
    updateStudentHeaderPill();
    updateReportsNotifDot();
  }

  function updateStudentHeaderPill() {
    const pill = document.getElementById("studentHeaderPill");
    const nameEl = document.getElementById("studentHeaderName");
    const creatorBtn = document.getElementById("btnCreatorMode");
    if (!window.ExamStats) return;
    const prof = window.ExamStats.getMyProfile();

    // Плашка «🛠️ Создатель» показывается ТОЛЬКО Исмаилу (код 1) или авторизованному админу!
    if (creatorBtn) {
      creatorBtn.classList.toggle("hidden", !(prof.isOwner || state.isCreatorAuthed));
    }

    if (pill && nameEl) {
      if (prof.isRegistered) {
        nameEl.textContent = prof.name;
        pill.classList.remove("hidden");
      } else {
        pill.classList.add("hidden");
      }
    }
  }

  function updateReportsNotifDot() {
    const dot = document.getElementById("creatorReportsDot");
    if (!dot || !window.ExamStats) return;
    const stats = window.ExamStats.getCachedStats();
    const openCount = (stats.reports || []).filter((r) => r.status !== "resolved").length;
    if (openCount > 0) {
      dot.textContent = String(openCount);
      dot.classList.remove("hidden");
    } else {
      dot.classList.add("hidden");
    }
  }

  function openReportModal(reportMeta) {
    state.pendingReportTarget = reportMeta;
    const modal = document.getElementById("reportQuestionModal");
    const metaEl = document.getElementById("reportQuestionMetaText");
    const input = document.getElementById("reportCommentInput");
    if (metaEl) {
      metaEl.textContent = `Предмет: ${reportMeta.subject} • Вопрос №${reportMeta.questionNumber}`;
    }
    if (input) input.value = "";
    modal?.classList.remove("hidden");
    setTimeout(() => input?.focus(), 40);
  }

  function closeReportModal() {
    document.getElementById("reportQuestionModal")?.classList.add("hidden");
    state.pendingReportTarget = null;
  }

  function openPasswordModal(onSuccessCb = null) {
    pendingPasswordSuccessCb = typeof onSuccessCb === "function" ? onSuccessCb : null;
    const modal = document.getElementById("passwordModal");
    const input = document.getElementById("creatorPasswordInput");
    const err = document.getElementById("passwordErrorMsg");
    if (err) err.classList.add("hidden");
    if (input) input.value = "";
    modal?.classList.remove("hidden");
    setTimeout(() => input?.focus(), 40);
  }

  function closePasswordModal() {
    document.getElementById("passwordModal")?.classList.add("hidden");
    pendingPasswordSuccessCb = null;
  }

  function performFullAccountLogout() {
    state.isCreatorAuthed = false;
    sessionStorage.removeItem("examprep_creator_authed");
    localStorage.removeItem("examprep_creator_authed");
    window.ExamStats?.logoutCurrentProfile();
    window.ExamJournal?.resetClientSession();
    state.mode = "viewer";
    state.viewerSubscreen = "home";
    document.getElementById("studentProfileModal")?.classList.add("hidden");
    updateModeHeaderUI();
    render();
    openStudentWelcomeModalIfNeeded();
  }

  // ==================== ГЛАВНЫЙ РЕНДЕР ====================

  function render() {
    if (state.mode !== "viewer" || state.viewerSubscreen !== "closed_quiz") {
      stopExamSimTimer();
    }

    updateModeHeaderUI();
    const root = document.getElementById("appRoot");
    if (!root) return;

    if (state.mode === "creator") {
      renderCreatorMode(root);
    } else if (state.mode === "journal" && window.ExamJournal) {
      window.ExamJournal.renderJournalMode(root, {
        isCreatorAuthed: state.isCreatorAuthed,
        adminPassword: CREATOR_PASSWORD,
        onRequestAdminAuth: (afterAuthCb) => openPasswordModal(afterAuthCb),
        onExitAdmin: () => {
          state.isCreatorAuthed = false;
          sessionStorage.removeItem("examprep_creator_authed");
          localStorage.removeItem("examprep_creator_authed");
          updateModeHeaderUI();
          render();
        },
        onLogoutStudent: performFullAccountLogout,
        showToast
      });
    } else if (state.mode === "kahoot") {
      const closedList = state.summaries.filter((s) => s.type === "closed");
      window.KahootBattle.renderKahootRoot(root, closedList, state.kahootPreselectTestId, showToast);
    } else if (state.mode === "stats") {
      renderStatsMode(root);
    } else {
      renderViewerMode(root);
    }
  }

  window.onKahootExitToMenu = () => {
    render();
  };

  // ==================== РЕЖИМ ПРОСМОТРА: ГЛАВНАЯ И БАННЕР ДЕДЛАЙНОВ (#7, #17) ====================

  function renderViewerMode(root) {
    switch (state.viewerSubscreen) {
      case "closed_hub":
        return renderClosedTestHub(root);
      case "closed_read":
        return renderClosedReadScreen(root);
      case "closed_quiz":
        return renderClosedQuizScreen(root);
      case "closed_result":
        return renderClosedResultScreen(root);
      case "open_hub":
        return renderOpenTestHub(root);
      case "open_read_tickets":
        return renderOpenReadTicketsScreen(root);
      case "open_read_questions":
        return renderOpenReadQuestionsScreen(root);
      case "open_exam":
        return renderOpenExamScreen(root);
      case "open_result":
        return renderOpenResultScreen(root);
      case "home":
      default:
        return renderViewerHome(root);
    }
  }

  function renderAnnouncementBannerHtml() {
    const stats = window.ExamStats ? window.ExamStats.getCachedStats() : null;
    const ann = stats?.announcement;
    if (!ann) return "";
    const hasText = Boolean((ann.text || "").trim());
    const exams = (ann.exams || []).filter((ex) => ex.subject);
    if (!hasText && exams.length === 0) return "";

    return `
      <div class="announcement-banner">
        ${
          hasText
            ? `<div style="font-weight:700; font-size:0.98rem; white-space:pre-line;">📢 ${escapeHtml(ann.text)}</div>`
            : ""
        }
        ${
          exams.length > 0
            ? `<div class="exam-countdown-grid">
                ${exams
                  .map(
                    (ex) => `
                  <div class="exam-countdown-pill">
                    <span>⏳ <strong>${escapeHtml(ex.subject)}</strong>:</span>
                    <span class="js-exam-countdown-val" data-dt="${escapeHtml(ex.dateTime)}" style="color:var(--primary); font-weight:800;">
                      ${escapeHtml(formatCountdownLeft(ex.dateTime) || ex.dateTime)}
                    </span>
                    ${ex.room ? `<span class="muted-text">(${escapeHtml(ex.room)})</span>` : ""}
                  </div>
                `
                  )
                  .join("")}
              </div>`
            : ""
        }
      </div>
    `;
  }

  function renderViewerHome(root) {
    const allSubjects = Array.from(new Set(state.summaries.map((s) => s.subject))).sort((a, b) =>
      a.localeCompare(b, "ru")
    );

    if (state.selectedSubjectFilter !== "ALL" && !allSubjects.includes(state.selectedSubjectFilter)) {
      state.selectedSubjectFilter = "ALL";
    }

    const qLower = state.viewerSearchQuery.trim().toLowerCase();
    const filtered = state.summaries.filter((item) => {
      if (state.selectedSubjectFilter !== "ALL" && item.subject !== state.selectedSubjectFilter) {
        return false;
      }
      if (qLower) {
        const hay = `${item.subject} ${item.title || ""}`.toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    });

    const closedTests = filtered.filter((t) => t.type === "closed");
    const openTests = filtered.filter((t) => t.type === "open");

    if (state.summaries.length === 0) {
      root.innerHTML = `
        ${renderAnnouncementBannerHtml()}
        <div class="card" style="text-align:center; padding: 48px 24px;">
          <div style="font-size: 3rem; margin-bottom: 12px;">📚</div>
          <h2 class="page-title" style="margin-bottom: 8px;">Пока нет добавленных предметов</h2>
          <p class="muted-text" style="max-width: 520px; margin: 0 auto 22px;">
            Перейдите в <strong>Режим создателя</strong>, чтобы загрузить закрытые тесты или открытые экзаменационные билеты в формате <code>.docx</code>.
          </p>
          <button type="button" class="btn btn-primary" id="emptyGoCreatorBtn">
            🛠️ Перейти в режим создателя
          </button>
        </div>
      `;
      document.getElementById("emptyGoCreatorBtn")?.addEventListener("click", requestCreatorMode);
      return;
    }

    root.innerHTML = `
      ${renderAnnouncementBannerHtml()}

      <div class="page-header">
        <div>
          <h1 class="page-title">Список предметов и экзаменов</h1>
          <p class="page-desc">Выберите предмет для чтения, тренировки, экзамена на время или режима БЛИЦ.</p>
        </div>
        <div class="page-header-controls">
          <button type="button" class="btn btn-secondary btn-sm" id="btnCacheAllOffline" style="white-space:nowrap;" title="Сохранить все предметы в память телефона для работы в метро и аудитории без интернета">
            📥 Офлайн-кэш
          </button>
          <input
            type="search"
            id="viewerSubjectSearch"
            class="input-control"
            style="flex: 1; min-width: 170px;"
            placeholder="🔍 Поиск предмета..."
            value="${escapeHtml(state.viewerSearchQuery)}"
          />
        </div>
      </div>

      <div class="subject-chips">
        <button type="button" class="chip ${state.selectedSubjectFilter === "ALL" ? "active" : ""}" data-subject="ALL">
          Все предметы (${allSubjects.length})
        </button>
        ${allSubjects
          .map(
            (subj) => `
            <button type="button" class="chip ${state.selectedSubjectFilter === subj ? "active" : ""}" data-subject="${escapeHtml(subj)}">
              ${escapeHtml(subj)}
            </button>
          `
          )
          .join("")}
      </div>

      <div class="plaque-grid">
        <!-- Плашка закрытых тестов -->
        <section class="plaque-section closed-plaque">
          <div class="plaque-header">
            <h2 class="plaque-title">📝 Закрытые тесты</h2>
            <span class="badge badge-closed">${closedTests.length} шт.</span>
          </div>
          ${
            closedTests.length === 0
              ? `<p class="muted-text">По выбранному фильтру закрытых тестов пока нет.</p>`
              : `<div class="test-list">
                  ${closedTests
                    .map((t) => {
                      const masteredCnt = window.StudyTools
                        ? window.StudyTools.getMasteredSet(t.id).size
                        : 0;
                      const pct =
                        t.questionCount > 0
                          ? Math.min(100, Math.round((masteredCnt / t.questionCount) * 100))
                          : 0;
                      return `
                        <div class="test-item-card js-open-test" data-id="${escapeHtml(t.id)}">
                          <div style="flex:1;">
                            <div class="test-item-subject">${escapeHtml(t.subject)}</div>
                            ${
                              t.title && t.title !== t.subject
                                ? `<div style="font-size:0.86rem; color:var(--text-secondary); margin-bottom:4px;">${escapeHtml(t.title)}</div>`
                                : ""
                            }
                            <div class="test-item-meta">
                              <span>📋 Вопросов: <strong>${t.questionCount}</strong></span>
                              <span>⭐ За вопрос: <strong>${formatScore(t.pointsPerQuestion)} б.</strong></span>
                              ${masteredCnt > 0 ? `<span style="color:var(--success); font-weight:700;">✓ Освоено: ${pct}%</span>` : ""}
                            </div>
                          </div>
                          <span class="btn btn-primary btn-sm">Открыть →</span>
                        </div>
                      `;
                    })
                    .join("")}
                </div>`
          }
        </section>

        <!-- Плашка открытых экзаменов -->
        <section class="plaque-section open-plaque">
          <div class="plaque-header">
            <h2 class="plaque-title">🎤 Открытые экзамены</h2>
            <span class="badge badge-open">${openTests.length} шт.</span>
          </div>
          ${
            openTests.length === 0
              ? `<p class="muted-text">По выбранному фильтру открытых экзаменов пока нет.</p>`
              : `<div class="test-list">
                  ${openTests
                    .map(
                      (t) => `
                    <div class="test-item-card js-open-test" data-id="${escapeHtml(t.id)}">
                      <div>
                        <div class="test-item-subject">${escapeHtml(t.subject)}</div>
                        ${
                          t.title && t.title !== t.subject
                            ? `<div style="font-size:0.86rem; color:var(--text-secondary); margin-bottom:4px;">${escapeHtml(t.title)}</div>`
                            : ""
                        }
                        <div class="test-item-meta">
                          ${
                            t.openVariant === "tickets"
                              ? `<span>🎟️ Билетов: <strong>${t.ticketCount}</strong> (по ${t.questionsPerTicket || 5} вопр.)</span>`
                              : `<span>❓ Общий список вопросов: <strong>${t.questionCount}</strong></span>`
                          }
                          <span>🤖 ИИ-экзаменатор</span>
                        </div>
                      </div>
                      <span class="btn btn-open btn-sm">Открыть →</span>
                    </div>
                  `
                    )
                    .join("")}
                </div>`
          }
        </section>
      </div>
    `;

    document.getElementById("btnCacheAllOffline")?.addEventListener("click", async () => {
      const btn = document.getElementById("btnCacheAllOffline");
      if (btn) {
        btn.disabled = true;
        btn.textContent = "⏳ Загрузка...";
      }
      try {
        const all = await window.ExamStorage.getAllFullTests();
        for (const t of all) {
          await window.ExamStorage.saveTest(t);
        }
        showToast(`Все предметы (${all.length} шт.) сохранены на устройство и доступны офлайн!`, "success");
      } catch (err) {
        showToast("Не удалось предзагрузить все файлы.", "error");
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = "✅ Доступно офлайн";
        }
      }
    });

    const searchInput = document.getElementById("viewerSubjectSearch");
    searchInput?.addEventListener("input", (e) => {
      state.viewerSearchQuery = e.target.value;
      const pos = e.target.selectionStart;
      renderViewerHome(root);
      const nextInput = document.getElementById("viewerSubjectSearch");
      if (nextInput) {
        nextInput.focus();
        nextInput.setSelectionRange(pos, pos);
      }
    });

    root.querySelectorAll(".chip[data-subject]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.selectedSubjectFilter = btn.getAttribute("data-subject");
        renderViewerHome(root);
      });
    });

    root.querySelectorAll(".js-open-test").forEach((card) => {
      card.addEventListener("click", async () => {
        const id = card.getAttribute("data-id");
        await openTestInViewer(id);
      });
    });
  }

  async function openTestInViewer(testId) {
    const root = document.getElementById("appRoot");
    if (root) {
      root.innerHTML = `
        <div class="loading-state">
          <div class="spinner"></div>
          <p>Загружаем вопросы предмета...</p>
        </div>
      `;
    }
    const full = await window.ExamStorage.getFullTest(testId);
    if (!full) {
      showToast("Не удалось загрузить выбранный тест.", "error");
      state.viewerSubscreen = "home";
      render();
      return;
    }
    state.activeTest = full;
    state.quizIsTempBlitz = false;
    state.viewerSubscreen = full.type === "open" ? "open_hub" : "closed_hub";
    render();
  }

  // ==================== ЗАКРЫТЫЙ ТЕСТ: ХАБ, ВСЕ РЕЖИМЫ, ЭКЗАМЕН НА ВРЕМЯ И PDF ====================

  function renderClosedTestHub(root) {
    const t = state.activeTest;
    const totalQ = t.questions.length;
    const pts = Number(t.pointsPerQuestion) || 1;

    const starredSet = window.StudyTools.getStarredSet(t.id);
    const masteredSet = window.StudyTools.getMasteredSet(t.id);
    const masteredPct = totalQ > 0 ? Math.min(100, Math.round((masteredSet.size / totalQ) * 100)) : 0;
    const savedSession = window.StudyTools.getSavedQuizProgress(t.id);
    const topGroupMistakes = window.ExamStats.getTopWrongNumbersForTest(t.id, 30);

    const savedAnsweredCount = savedSession
      ? savedSession.compactQuestions.filter((q) => q.selectedIdx !== null).length
      : 0;

    root.innerHTML = `
      <div class="page-header">
        <div>
          <button type="button" class="btn btn-secondary btn-sm" id="backToSubjectsBtn" style="margin-bottom: 10px;">
            ← К списку предметов
          </button>
          <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
            <h1 class="page-title">${escapeHtml(t.subject)}</h1>
            <span class="badge badge-closed">Закрытый тест</span>
          </div>
          <p class="page-desc">
            Всего вопросов: <strong>${totalQ}</strong> • За 1 вопрос: <strong>${formatScore(pts)} б.</strong> • Максимум: <strong>${formatScore(totalQ * pts)} баллов</strong>
          </p>
        </div>
        <button type="button" class="btn btn-open" id="btnLaunchKahootForTest">
          ⚡ БЛИЦ по предмету
        </button>
      </div>

      ${
        savedSession
          ? `
            <div class="card" style="border-left: 5px solid var(--success); margin-bottom: 18px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px;">
              <div>
                <div style="font-weight:800; font-size:1.02rem;">💾 Найдена незавершённая тренировка (${escapeHtml(savedSession.quizModeLabel)})</div>
                <div class="muted-text">Отвечено вопросов: <strong>${savedAnsweredCount} из ${savedSession.compactQuestions.length}</strong> • Остановились на вопросе №${(savedSession.quizCurrentIdx || 0) + 1}</div>
              </div>
              <div style="display:flex; gap:8px;">
                <button type="button" class="btn btn-success" id="btnResumeSavedQuiz">
                  ▶️ Продолжить с места остановки
                </button>
                <button type="button" class="btn btn-secondary btn-sm" id="btnDiscardSavedQuiz" title="Удалить сохранение">✕</button>
              </div>
            </div>
          `
          : ""
      }

      <!-- Полоса личного освоения базы (#1) + настройки тренировки (#20) -->
      <div class="card" style="margin-bottom: 18px;">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
          <span style="font-weight:700; font-size:0.93rem;">
            📈 Личное освоение базы: <strong style="color:var(--success);">${masteredSet.size} из ${totalQ}</strong> (${masteredPct}%)
          </span>
          ${
            masteredSet.size > 0
              ? `<button type="button" class="btn btn-secondary btn-sm" id="btnResetMastery" style="padding:3px 9px; font-size:0.76rem;">Сбросить шкалу</button>`
              : ""
          }
        </div>
        <div class="mastery-bar-track">
          <div class="mastery-bar-fill" style="width:${masteredPct}%;"></div>
        </div>

        <div style="display:flex; flex-wrap:wrap; gap:18px; margin-top:14px; padding-top:12px; border-top:1px solid var(--border);">
          <label style="display:flex; align-items:center; gap:8px; cursor:pointer; font-weight:600; font-size:0.9rem;">
            <input type="checkbox" id="chkShuffleOptions" ${state.shuffleOptionsInQuiz ? "checked" : ""} style="width:17px; height:17px;" />
            <span>Перемешивать варианты A–E местами</span>
          </label>

          <label style="display:flex; align-items:center; gap:8px; cursor:pointer; font-weight:600; font-size:0.9rem;">
            <input type="checkbox" id="chkDraftTraining" ${state.isDraftTraining ? "checked" : ""} style="width:17px; height:17px;" />
            <span>🕵️ Черновая тренировка (не отправлять в общий рейтинг группы)</span>
          </label>
        </div>
      </div>

      <div class="mode-options-grid">
        <button type="button" class="action-tile" id="btnClosedReadAll">
          <span class="action-tile-icon">📖</span>
          <span class="action-tile-title">Прочитать тест с ответами</span>
          <span class="action-tile-desc">Чтение всех ${totalQ} вопросов с поиском, маркером-выделителем 🖍️ и закладками ⭐.</span>
        </button>

        <button type="button" class="action-tile" id="btnClosedSmartCoverage">
          <span class="action-tile-icon">🧠</span>
          <span class="action-tile-title">Умное покрытие 100% базы</span>
          <span class="action-tile-desc">Без лишних повторов! Даёт только ещё не освоенные (${totalQ - masteredSet.size} шт.) и сложные вопросы порциями по 30 шт.</span>
        </button>

        <button type="button" class="action-tile" id="btnClosedWorkSequential">
          <span class="action-tile-icon">▶️</span>
          <span class="action-tile-title">Поработать всё подряд</span>
          <span class="action-tile-desc">Все ${totalQ} вопросов строго по порядку от №1 до №${totalQ} с автосохранением.</span>
        </button>

        <button type="button" class="action-tile" id="btnClosedWorkShuffled">
          <span class="action-tile-icon">🔀</span>
          <span class="action-tile-title">Поработать всё вперемешку</span>
          <span class="action-tile-desc">Все ${totalQ} вопросов в случайном перемешанном порядке.</span>
        </button>

        <button type="button" class="action-tile" id="btnClosedToggleCustom">
          <span class="action-tile-icon">🎯</span>
          <span class="action-tile-title">Индивидуальное количество</span>
          <span class="action-tile-desc">Выбрать своё количество случайных вопросов или конкретный блок (например, с 1 по 50).</span>
        </button>

        <button type="button" class="action-tile" id="btnClosedToggleExamSim">
          <span class="action-tile-icon">⏱️</span>
          <span class="action-tile-title">Реальный экзамен на время</span>
          <span class="action-tile-desc">С таймером и БЕЗ подсказок до конца сдачи (ответы можно менять до истечения времени).</span>
        </button>

        <button type="button" class="action-tile" id="btnClosedStarredMode">
          <span class="action-tile-icon">⭐</span>
          <span class="action-tile-title">Мои сложные вопросы (${starredSet.size})</span>
          <span class="action-tile-desc">Прорешать только вопросы, отмеченные вами звёздочкой, или скачать по ним PDF-шпаргалку.</span>
        </button>

        <button type="button" class="action-tile" id="btnClosedGroupMistakes">
          <span class="action-tile-icon">⚠️</span>
          <span class="action-tile-title">Топ ошибок группы (${topGroupMistakes.length})</span>
          <span class="action-tile-desc">Самые коварные вопросы предмета, на которых чаще всего ошибаются одногруппники.</span>
        </button>
      </div>

      ${
        starredSet.size > 0
          ? `<div style="margin-top:12px; display:flex; justify-content:flex-end;">
              <button type="button" class="btn btn-secondary btn-sm" id="btnPrintStarredPdf">
                📄 Выгрузить PDF-шпаргалку по моим сложным вопросам (${starredSet.size})
              </button>
            </div>`
          : ""
      }

      <!-- Панель настройки индивидуального количества -->
      <div class="card hidden" id="customCountPanel" style="margin-top: 18px;">
        <h3 style="margin-bottom: 12px;">🎯 Настройка индивидуальной тренировки</h3>
        <div class="form-grid">
          <div class="form-group">
            <label class="form-label">Случайная выборка (количество вопросов)</label>
            <div style="display:flex; gap:8px;">
              <input type="number" id="customRandomCountInput" class="input-control" min="1" max="${totalQ}" value="${Math.min(25, totalQ)}" />
              <button type="button" class="btn btn-primary" id="startCustomRandomBtn" style="white-space:nowrap;">
                Начать случайные
              </button>
            </div>
            <div style="display:flex; gap:6px; margin-top:6px; flex-wrap:wrap;">
              ${[15, 25, 50, 100]
                .filter((n) => n <= totalQ)
                .map(
                  (n) =>
                    `<button type="button" class="btn btn-secondary btn-sm js-preset-count" data-n="${n}">${n} вопр.</button>`
                )
                .join("")}
            </div>
          </div>

          <div class="form-group">
            <label class="form-label">Или тренировать блок по номерам (с № по №)</label>
            <div style="display:flex; align-items:center; gap:8px;">
              <input type="number" id="customRangeFrom" class="input-control" min="1" max="${totalQ}" value="1" />
              <span>—</span>
              <input type="number" id="customRangeTo" class="input-control" min="1" max="${totalQ}" value="${Math.min(50, totalQ)}" />
              <button type="button" class="btn btn-secondary" id="startCustomRangeBtn" style="white-space:nowrap;">
                Начать диапазон
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Панель настройки симуляции экзамена с таймером (#3) -->
      <div class="card hidden" id="examSimPanel" style="margin-top: 18px; border-left: 4px solid var(--primary);">
        <h3 style="margin-bottom: 10px;">⏱️ Симуляция реального экзамена</h3>
        <p class="muted-text" style="margin-bottom: 14px;">
          Правильные ответы скрыты до самого конца, вы можете возвращаться к любому вопросу и менять выбранный вариант, пока не выйдет время.
        </p>
        <div class="form-grid">
          <div class="form-group">
            <label class="form-label">Количество вопросов в билете экзамена</label>
            <input type="number" id="examSimQCount" class="input-control" min="1" max="${totalQ}" value="${Math.min(50, totalQ)}" />
          </div>
          <div class="form-group">
            <label class="form-label">Время на экзамен (в минутах)</label>
            <input type="number" id="examSimMinutes" class="input-control" min="1" max="240" value="45" />
          </div>
        </div>
        <button type="button" class="btn btn-primary" id="startExamSimNowBtn">
          🚀 Запустить таймер и начать экзамен
        </button>
      </div>
    `;

    document.getElementById("backToSubjectsBtn")?.addEventListener("click", () => {
      state.viewerSubscreen = "home";
      render();
    });

    document.getElementById("btnLaunchKahootForTest")?.addEventListener("click", () => {
      state.kahootPreselectTestId = t.id;
      state.mode = "kahoot";
      render();
    });

    document.getElementById("btnResumeSavedQuiz")?.addEventListener("click", () => {
      if (!savedSession) return;
      state.quizQuestions = window.StudyTools.restoreQuizQuestionsFromSnapshot(
        savedSession,
        t.questions
      );
      state.quizCurrentIdx = Math.min(
        state.quizQuestions.length - 1,
        savedSession.quizCurrentIdx || 0
      );
      state.quizMiniPage = Math.floor(state.quizCurrentIdx / MINI_PAGE_SIZE);
      state.quizModeLabel = savedSession.quizModeLabel || "Продолжение";
      state.quizIsExamSim = Boolean(savedSession.isExamSim);
      state.isDraftTraining = Boolean(savedSession.isDraft);
      state.quizAttemptRecorded = false;

      if (state.quizIsExamSim) {
        const sec = Number(savedSession.remainingExamSec) || 1800;
        state.quizExamEndsAt = Date.now() + sec * 1000;
        startExamCountdownTicker();
      }
      state.viewerSubscreen = "closed_quiz";
      render();
    });

    document.getElementById("btnDiscardSavedQuiz")?.addEventListener("click", () => {
      window.StudyTools.clearSavedQuizProgress(t.id);
      renderClosedTestHub(root);
    });

    document.getElementById("btnResetMastery")?.addEventListener("click", () => {
      if (confirm("Сбросить личную шкалу освоенных вопросов по этому предмету?")) {
        window.StudyTools.resetMastery(t.id);
        renderClosedTestHub(root);
      }
    });

    document.getElementById("chkShuffleOptions")?.addEventListener("change", (e) => {
      state.shuffleOptionsInQuiz = e.target.checked;
    });

    document.getElementById("chkDraftTraining")?.addEventListener("change", (e) => {
      state.isDraftTraining = e.target.checked;
    });

    document.getElementById("btnClosedReadAll")?.addEventListener("click", () => {
      state.readPage = 0;
      state.readSearch = "";
      state.viewerSubscreen = "closed_read";
      render();
    });

    document.getElementById("btnClosedSmartCoverage")?.addEventListener("click", () => {
      const { questions, remainingUnmasteredCount } = window.StudyTools.pickSmartCoverageBatch(
        t.id,
        t.questions,
        30
      );
      if (remainingUnmasteredCount === 0) {
        showToast("Вы уже освоили 100% базы! Запускаем закрепляющую подборку.", "success");
      }
      startClosedQuiz(questions, false, `🧠 Умное покрытие (${questions.length} вопр.)`, false);
    });

    document.getElementById("btnClosedWorkSequential")?.addEventListener("click", () => {
      startClosedQuiz(t.questions, false, `Всё подряд (${totalQ} вопр.)`, false);
    });

    document.getElementById("btnClosedWorkShuffled")?.addEventListener("click", () => {
      startClosedQuiz(t.questions, true, `Вперемешку (${totalQ} вопр.)`, false);
    });

    document.getElementById("btnClosedToggleCustom")?.addEventListener("click", () => {
      document.getElementById("examSimPanel")?.classList.add("hidden");
      document.getElementById("customCountPanel")?.classList.toggle("hidden");
    });

    document.getElementById("btnClosedToggleExamSim")?.addEventListener("click", () => {
      document.getElementById("customCountPanel")?.classList.add("hidden");
      document.getElementById("examSimPanel")?.classList.toggle("hidden");
    });

    document.getElementById("btnClosedStarredMode")?.addEventListener("click", () => {
      const starredQuestions = t.questions.filter((q, idx) =>
        starredSet.has(q.number || idx + 1)
      );
      if (!starredQuestions.length) {
        showToast("У вас пока нет вопросов со звёздочкой ⭐. Отмечайте сложные вопросы во время чтения или теста!", "info");
        return;
      }
      startClosedQuiz(starredQuestions, true, `⭐ Сложные вопросы (${starredQuestions.length})`, false);
    });

    document.getElementById("btnPrintStarredPdf")?.addEventListener("click", () => {
      const items = t.questions
        .map((q, idx) => ({ ...q, _num: q.number || idx + 1 }))
        .filter((q) => starredSet.has(q._num))
        .map((q) => {
          const rightIdx = q.correctIndex >= 0 ? q.correctIndex : 0;
          return {
            number: q._num,
            question: q.text,
            questionHtml: renderRichDisplay(q.textHtml, q.text, q.images),
            answer: q.options?.[rightIdx] || "",
            answerHtml: renderRichDisplay(q.optionsHtml?.[rightIdx], q.options?.[rightIdx] || "")
          };
        });
      window.StudyTools.openPrintableCheatSheet({
        subject: t.subject,
        subtitle: "Мои сложные вопросы (избранное ⭐)",
        items
      });
    });

    document.getElementById("btnClosedGroupMistakes")?.addEventListener("click", () => {
      if (!topGroupMistakes.length) {
        showToast("В статистике группы пока ещё не накопилось ошибок по этому предмету.", "info");
        return;
      }
      const numSet = new Set(topGroupMistakes.map((x) => x.questionNumber));
      const trapQuestions = t.questions.filter((q, idx) => numSet.has(q.number || idx + 1));
      if (!trapQuestions.length) {
        showToast("Вопросы не найдены.", "error");
        return;
      }
      startClosedQuiz(trapQuestions, false, `⚠️ Топ ошибок группы (${trapQuestions.length})`, false);
    });

    root.querySelectorAll(".js-preset-count").forEach((btn) => {
      btn.addEventListener("click", () => {
        const input = document.getElementById("customRandomCountInput");
        if (input) input.value = btn.getAttribute("data-n");
      });
    });

    document.getElementById("startCustomRandomBtn")?.addEventListener("click", () => {
      const count = Math.max(
        1,
        Math.min(totalQ, parseInt(document.getElementById("customRandomCountInput")?.value || "25", 10) || 1)
      );
      const picked = shuffleArray(t.questions).slice(0, count);
      startClosedQuiz(picked, false, `Случайные ${count} вопр.`, false);
    });

    document.getElementById("startCustomRangeBtn")?.addEventListener("click", () => {
      let from = parseInt(document.getElementById("customRangeFrom")?.value || "1", 10) || 1;
      let to = parseInt(document.getElementById("customRangeTo")?.value || String(totalQ), 10) || totalQ;
      from = Math.max(1, Math.min(totalQ, from));
      to = Math.max(from, Math.min(totalQ, to));
      const slice = t.questions.slice(from - 1, to);
      startClosedQuiz(slice, false, `Диапазон №${from}–${to}`, false);
    });

    document.getElementById("startExamSimNowBtn")?.addEventListener("click", () => {
      const count = Math.max(
        1,
        Math.min(totalQ, parseInt(document.getElementById("examSimQCount")?.value || "50", 10) || 25)
      );
      const mins = Math.max(1, Math.min(240, parseInt(document.getElementById("examSimMinutes")?.value || "45", 10) || 45));
      const picked = shuffleArray(t.questions).slice(0, count);
      startClosedQuiz(picked, false, `⏱️ Экзамен (${count} вопр., ${mins} мин)`, true, mins * 60);
    });
  }

  function renderClosedReadScreen(root) {
    const t = state.activeTest;
    const query = state.readSearch.trim().toLowerCase();

    const filtered = t.questions
      .map((q, idx) => ({ ...q, _origNum: q.number || idx + 1 }))
      .filter((q) => {
        if (!query) return true;
        const inQ = (q.text || "").toLowerCase().includes(query);
        const inOpts = (q.options || []).some((o) => (o || "").toLowerCase().includes(query));
        return inQ || inOpts || String(q._origNum) === query;
      });

    const totalPages = Math.max(1, Math.ceil(filtered.length / MINI_PAGE_SIZE));
    if (state.readPage >= totalPages) state.readPage = totalPages - 1;
    if (state.readPage < 0) state.readPage = 0;

    const start = state.readPage * MINI_PAGE_SIZE;
    const pageItems = filtered.slice(start, start + MINI_PAGE_SIZE);

    root.innerHTML = `
      <div class="page-header">
        <div>
          <button type="button" class="btn btn-secondary btn-sm" id="backToClosedHubBtn" style="margin-bottom: 10px;">
            ← Назад к режимам теста
          </button>
          <h1 class="page-title">📖 ${escapeHtml(t.subject)} — Чтение с ответами</h1>
          <p class="page-desc">Найдено вопросов: <strong>${filtered.length}</strong> из ${t.questions.length}</p>
        </div>
        <div class="page-header-controls">
          <button
            type="button"
            class="btn ${state.markerEnabled ? "btn-primary" : "btn-secondary"} btn-sm"
            id="btnToggleMarkerClosedRead"
            style="white-space:nowrap;"
            title="Выделяйте мышкой или пальцем важные слова в тексте, чтобы пометить их жёлтым маркером"
          >
            🖍️ Маркер: ${state.markerEnabled ? "ВКЛ" : "ВЫКЛ"}
          </button>
          <input
            type="search"
            id="closedReadSearchInput"
            class="input-control"
            style="flex: 1; min-width: 160px;"
            placeholder="🔍 Поиск по тексту..."
            value="${escapeHtml(state.readSearch)}"
          />
        </div>
      </div>

      ${renderMiniPagesBarHtml(totalPages, state.readPage, filtered.length, MINI_PAGE_SIZE, "js-read-page")}

      ${
        pageItems.length === 0
          ? `<div class="card"><p class="muted-text">По вашему запросу ничего не найдено.</p></div>`
          : pageItems
              .map((q) => {
                const starred = window.StudyTools.isStarred(t.id, q._origNum);
                const hlKey = `cq_${q._origNum}`;
                return `
                  <div class="card js-markable-card" data-hlkey="${hlKey}">
                    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px; flex-wrap:wrap; gap:8px;">
                      <span class="badge badge-closed">Вопрос №${q._origNum}</span>
                      <div style="display:flex; gap:8px; align-items:center;">
                        <button type="button" class="star-btn ${starred ? "starred" : ""} js-toggle-star" data-qnum="${q._origNum}">
                          ${starred ? "⭐ В сложных" : "☆ В сложные"}
                        </button>
                        <button
                          type="button"
                          class="btn btn-secondary btn-sm js-report-q-btn"
                          data-qnum="${q._origNum}"
                          data-preview="${escapeHtml((q.text || "").slice(0, 180))}"
                          title="Сообщить админу об опечатке или неверном ключе"
                        >🚩 Ошибка?</button>
                      </div>
                    </div>
                    <div class="question-text-box rich-content-display ${state.markerEnabled ? "marker-active-zone" : ""}" style="font-size:1.02rem; margin-bottom:12px;">
                      ${renderRichDisplay(q.textHtml, q.text, q.images, t.id, hlKey)}
                    </div>
                    <div class="options-list">
                      ${(q.options || [])
                        .map((optText, oIdx) => {
                          const isRight = oIdx === q.correctIndex;
                          const optHtml = q.optionsHtml?.[oIdx];
                          return `
                            <div class="option-btn ${isRight ? "correct" : ""}" style="cursor:default;">
                              <span class="option-letter">${LETTERS[oIdx] || oIdx + 1}</span>
                              <span class="rich-content-display" style="flex:1;">${renderRichDisplay(optHtml, optText, [], t.id, hlKey)}</span>
                              ${isRight ? `<strong style="color:var(--success);">✓ Правильный</strong>` : ""}
                            </div>
                          `;
                        })
                        .join("")}
                    </div>
                  </div>
                `;
              })
              .join("")
      }

      <div style="margin-top: 18px;">
        ${renderMiniPagesBarHtml(totalPages, state.readPage, filtered.length, MINI_PAGE_SIZE, "js-read-page")}
      </div>
    `;

    document.getElementById("backToClosedHubBtn")?.addEventListener("click", () => {
      state.viewerSubscreen = "closed_hub";
      render();
    });

    document.getElementById("btnToggleMarkerClosedRead")?.addEventListener("click", () => {
      state.markerEnabled = !state.markerEnabled;
      if (state.markerEnabled) {
        showToast("Маркер включён! Выделите любой фрагмент текста в вопросе, чтобы подсветить его.", "info");
      }
      renderClosedReadScreen(root);
    });

    bindMarkerSelectionInScope(root, t.id, () => renderClosedReadScreen(root));
    bindStarAndReportButtons(root, t, () => renderClosedReadScreen(root));

    document.getElementById("closedReadSearchInput")?.addEventListener("input", (e) => {
      state.readSearch = e.target.value;
      state.readPage = 0;
      const pos = e.target.selectionStart;
      renderClosedReadScreen(root);
      const next = document.getElementById("closedReadSearchInput");
      if (next) {
        next.focus();
        next.setSelectionRange(pos, pos);
      }
    });

    root.querySelectorAll(".js-read-page").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.readPage = parseInt(btn.getAttribute("data-page"), 10) || 0;
        renderClosedReadScreen(root);
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    });
  }

  function bindStarAndReportButtons(scopeEl, testObj, onAfterStar) {
    scopeEl.querySelectorAll(".js-toggle-star").forEach((btn) => {
      btn.addEventListener("click", () => {
        const qNum = parseInt(btn.getAttribute("data-qnum"), 10);
        const nowStarred = window.StudyTools.toggleStar(testObj.id, qNum);
        showToast(
          nowStarred
            ? `Вопрос №${qNum} добавлен в «⭐ Мои сложные»`
            : `Вопрос №${qNum} убран из сложных`,
          "info"
        );
        if (typeof onAfterStar === "function") onAfterStar();
      });
    });

    scopeEl.querySelectorAll(".js-report-q-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const qNum = parseInt(btn.getAttribute("data-qnum"), 10) || 1;
        const preview = btn.getAttribute("data-preview") || "";
        openReportModal({
          testId: testObj.id,
          subject: testObj.subject,
          testType: testObj.type,
          questionNumber: qNum,
          questionPreview: preview
        });
      });
    });
  }

  function bindMarkerSelectionInScope(scopeEl, testId, onRefresh) {
    scopeEl.querySelectorAll(".js-remove-hl").forEach((mark) => {
      mark.addEventListener("click", (e) => {
        e.stopPropagation();
        const card = mark.closest(".js-markable-card");
        const hlKey = card?.getAttribute("data-hlkey");
        const phrase = mark.getAttribute("data-hl");
        if (hlKey && phrase) {
          window.StudyTools.removeHighlightPhrase(testId, hlKey, phrase);
          onRefresh();
        }
      });
    });

    if (!state.markerEnabled) return;

    scopeEl.querySelectorAll(".js-markable-card").forEach((card) => {
      card.addEventListener("mouseup", () => {
        const sel = window.getSelection();
        const selectedTxt = (sel ? sel.toString() : "").trim();
        if (selectedTxt.length >= 2 && card.contains(sel.anchorNode)) {
          const hlKey = card.getAttribute("data-hlkey");
          if (hlKey && window.StudyTools.addHighlightPhrase(testId, hlKey, selectedTxt)) {
            sel.removeAllRanges();
            onRefresh();
          }
        }
      });
    });
  }

  function renderMiniPagesBarHtml(totalPages, activePage, totalItems, pageSize, btnClass) {
    if (totalPages <= 1) return "";
    const buttons = [];
    for (let p = 0; p < totalPages; p++) {
      const from = p * pageSize + 1;
      const to = Math.min(totalItems, (p + 1) * pageSize);
      buttons.push(`
        <button type="button" class="minipage-tab ${p === activePage ? "active" : ""} ${btnClass}" data-page="${p}">
          ${from}–${to}
        </button>
      `);
    }
    return `<div class="minipages-bar">${buttons.join("")}</div>`;
  }

  function startExamCountdownTicker() {
    stopExamSimTimer();
    examTimerIntervalId = setInterval(() => {
      if (state.mode !== "viewer" || state.viewerSubscreen !== "closed_quiz" || !state.quizIsExamSim) {
        stopExamSimTimer();
        return;
      }
      const leftSec = Math.max(0, Math.ceil((state.quizExamEndsAt - Date.now()) / 1000));
      const el = document.getElementById("examSimTimerBadge");
      if (el) el.textContent = `⏱️ ${formatMmSs(leftSec)}`;
      if (leftSec <= 0) {
        stopExamSimTimer();
        showToast("⏰ Время экзамена истекло! Подводим итоги...", "info");
        finishClosedQuizAndSaveStats();
      }
    }, 500);
  }

  function startClosedQuiz(sourceQuestions, shuffleQuestionsOrder, modeLabel = "Тренировка", isExamSim = false, examDurationSec = 0) {
    const ordered = shuffleQuestionsOrder ? shuffleArray(sourceQuestions) : [...sourceQuestions];

    state.quizQuestions = ordered.map((q, idx) => {
      const rawOpts = (q.options || []).map((optText, oIdx) => ({
        text: optText,
        html: q.optionsHtml?.[oIdx] || "",
        isCorrect: oIdx === (q.correctIndex >= 0 ? q.correctIndex : 0)
      }));
      const preparedOpts = state.shuffleOptionsInQuiz ? shuffleArray(rawOpts) : rawOpts;
      return {
        quizNum: idx + 1,
        originalNumber: q.number || idx + 1,
        text: q.text,
        textHtml: q.textHtml || "",
        images: q.images || [],
        options: preparedOpts,
        selectedIdx: null
      };
    });

    state.quizModeLabel = modeLabel;
    state.quizAttemptRecorded = false;
    state.quizIsExamSim = Boolean(isExamSim);
    state.quizCurrentIdx = 0;
    state.quizMiniPage = 0;

    if (state.quizIsExamSim && examDurationSec > 0) {
      state.quizExamEndsAt = Date.now() + examDurationSec * 1000;
      startExamCountdownTicker();
    } else {
      stopExamSimTimer();
    }

    state.viewerSubscreen = "closed_quiz";
    persistCurrentQuizAutoSave();
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function persistCurrentQuizAutoSave() {
    const t = state.activeTest;
    if (!t || state.quizIsTempBlitz || !window.StudyTools) return;
    const remSec = state.quizIsExamSim
      ? Math.max(10, Math.ceil((state.quizExamEndsAt - Date.now()) / 1000))
      : null;
    window.StudyTools.saveQuizProgress(t.id, {
      quizQuestions: state.quizQuestions,
      quizCurrentIdx: state.quizCurrentIdx,
      quizModeLabel: state.quizModeLabel,
      isExamSim: state.quizIsExamSim,
      isDraft: state.isDraftTraining,
      remainingExamSec: remSec
    });
  }

  function finishClosedQuizAndSaveStats() {
    stopExamSimTimer();
    const t = state.activeTest;
    const list = state.quizQuestions;
    const ptsPerQ = Number(t?.pointsPerQuestion) || 1;
    const answeredCount = list.filter((q) => q.selectedIdx !== null).length;
    const correctList = list.filter(
      (q) => q.selectedIdx !== null && q.options[q.selectedIdx]?.isCorrect
    );
    const wrongList = list.filter(
      (q) => q.selectedIdx !== null && !q.options[q.selectedIdx]?.isCorrect
    );

    if (t && !state.quizIsTempBlitz) {
      window.StudyTools.clearSavedQuizProgress(t.id);
      // Обновляем личную шкалу освоения (особенно для режима экзамена, где ответы проверяются в конце)
      correctList.forEach((q) => window.StudyTools.recordAnswerMastery(t.id, q.originalNumber, true));
      wrongList.forEach((q) => window.StudyTools.recordAnswerMastery(t.id, q.originalNumber, false));
    }

    if (answeredCount > 0 && !state.quizAttemptRecorded && window.ExamStats && t) {
      state.quizAttemptRecorded = true;
      window.ExamStats.recordAttempt({
        testId: t.id,
        subject: t.subject,
        testType: "closed",
        modeLabel: state.quizModeLabel,
        isDraft: state.isDraftTraining,
        isExamSim: state.quizIsExamSim,
        score: correctList.length * ptsPerQ,
        maxScore: list.length * ptsPerQ,
        correctCount: correctList.length,
        totalQuestions: list.length,
        wrongQuestionNumbers: state.quizIsTempBlitz ? [] : wrongList.map((q) => q.originalNumber)
      })
        .then(() => updateStudentHeaderPill())
        .catch(() => {});
    }

    state.viewerSubscreen = "closed_result";
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function renderClosedQuizScreen(root) {
    const t = state.activeTest;
    const list = state.quizQuestions;
    const total = list.length;
    const ptsPerQ = Number(t.pointsPerQuestion) || 1;
    const cur = list[state.quizCurrentIdx];
    const isExam = state.quizIsExamSim;

    const answeredCount = list.filter((q) => q.selectedIdx !== null).length;
    const correctCount = list.filter(
      (q) => q.selectedIdx !== null && q.options[q.selectedIdx]?.isCorrect
    ).length;
    const currentPoints = correctCount * ptsPerQ;

    const totalMiniPages = Math.ceil(total / MINI_PAGE_SIZE);
    if (state.quizMiniPage >= totalMiniPages) state.quizMiniPage = 0;
    const mpStart = state.quizMiniPage * MINI_PAGE_SIZE;
    const mpSlice = list.slice(mpStart, mpStart + MINI_PAGE_SIZE);

    const isAnswered = cur.selectedIdx !== null;
    const isCurCorrect = isAnswered && cur.options[cur.selectedIdx]?.isCorrect;
    const isStarred = !state.quizIsTempBlitz && window.StudyTools.isStarred(t.id, cur.originalNumber);
    const leftExamSec = isExam ? Math.max(0, Math.ceil((state.quizExamEndsAt - Date.now()) / 1000)) : 0;

    root.innerHTML = `
      <div class="quiz-statusbar">
        <div style="display:flex; gap:8px; align-items:center;">
          <button type="button" class="btn btn-secondary btn-sm" id="quizExitToHubBtn">
            ← Выйти (прогресс сохранён)
          </button>
          ${state.isDraftTraining ? `<span class="badge badge-warning">🕵️ Черновик</span>` : ""}
        </div>
        <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
          ${
            isExam
              ? `<span class="badge badge-danger" id="examSimTimerBadge" style="font-size:0.95rem; padding:6px 12px;">⏱️ ${formatMmSs(leftExamSec)}</span>`
              : `<span class="badge badge-success">Баллы: ${formatScore(currentPoints)} / ${formatScore(total * ptsPerQ)}</span>`
          }
          <span class="badge badge-closed">Отвечено: ${answeredCount} / ${total}</span>
          <button type="button" class="btn btn-danger btn-sm" id="quizFinishEarlyBtn">
            🏁 ${isExam ? "Сдать экзамен" : "Завершить досрочно"}
          </button>
        </div>
      </div>

      <div class="card" style="padding: 16px; margin-bottom: 18px;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px; flex-wrap:wrap; gap:6px;">
          <span style="font-size:0.84rem; font-weight:700; color:var(--text-secondary);">
            Навигация по вопросам ${totalMiniPages > 1 ? `(Страница ${state.quizMiniPage + 1} из ${totalMiniPages})` : ""}
          </span>
          <span class="muted-text" style="font-size:0.78rem;">
            ${
              isExam
                ? "Синий — ответ выбран (можно поменять до сдачи) • Серый — без ответа"
                : "Зелёный — верно • Красный — ошибка • Серый — не отвечен"
            }
          </span>
        </div>

        ${renderMiniPagesBarHtml(totalMiniPages, state.quizMiniPage, total, MINI_PAGE_SIZE, "js-quiz-minipage")}

        <div class="question-pills-grid">
          ${mpSlice
            .map((item, offset) => {
              const absIdx = mpStart + offset;
              let statusCls = "";
              if (item.selectedIdx !== null) {
                if (isExam) {
                  statusCls = "answered-exam";
                } else {
                  statusCls = item.options[item.selectedIdx]?.isCorrect
                    ? "answered-correct"
                    : "answered-wrong";
                }
              }
              if (absIdx === state.quizCurrentIdx) {
                statusCls += " current";
              }
              return `
                <button type="button" class="q-pill ${statusCls} js-jump-question" data-idx="${absIdx}">
                  ${absIdx + 1}
                </button>
              `;
            })
            .join("")}
        </div>
      </div>

      <div class="card">
        <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom: 12px; flex-wrap:wrap; gap:8px;">
          <span class="badge badge-closed">
            Вопрос ${state.quizCurrentIdx + 1} из ${total}
            ${cur.originalNumber !== state.quizCurrentIdx + 1 ? ` (в базе №${cur.originalNumber})` : ""}
          </span>
          <div style="display:flex; align-items:center; gap:8px;">
            ${
              !state.quizIsTempBlitz
                ? `
                  <button type="button" class="star-btn ${isStarred ? "starred" : ""} js-toggle-star" data-qnum="${cur.originalNumber}">
                    ${isStarred ? "⭐ В сложных" : "☆ В сложные"}
                  </button>
                  <button
                    type="button"
                    class="btn btn-secondary btn-sm js-report-q-btn"
                    data-qnum="${cur.originalNumber}"
                    data-preview="${escapeHtml((cur.text || "").slice(0, 180))}"
                    title="Сообщить об ошибке в этом вопросе"
                  >🚩 Ошибка?</button>
                `
                : ""
            }
          </div>
        </div>

        <div class="question-text-box rich-content-display">
          ${renderRichDisplay(cur.textHtml, cur.text, cur.images)}
        </div>

        <div class="options-list">
          ${cur.options
            .map((opt, oIdx) => {
              let cls = "";
              let statusTag = "";
              if (isExam) {
                if (oIdx === cur.selectedIdx) {
                  cls = "selected-exam";
                  statusTag = `<strong style="color:var(--primary); margin-left:auto;">✓ Выбрано</strong>`;
                }
              } else if (isAnswered) {
                if (opt.isCorrect) {
                  cls = "correct";
                  statusTag = `<strong style="color:var(--success); margin-left:auto;">✓ Правильный ответ</strong>`;
                } else if (oIdx === cur.selectedIdx) {
                  cls = "wrong";
                  statusTag = `<strong style="color:var(--danger); margin-left:auto;">✕ Ваш выбор</strong>`;
                }
              }
              return `
                <button
                  type="button"
                  class="option-btn ${cls} js-pick-option"
                  data-opt="${oIdx}"
                  ${!isExam && isAnswered ? "disabled" : ""}
                >
                  <span class="option-letter">${LETTERS[oIdx] || oIdx + 1}</span>
                  <span class="rich-content-display" style="flex:1;">${renderRichDisplay(opt.html, opt.text)}</span>
                  ${statusTag}
                </button>
              `;
            })
            .join("")}
        </div>

        ${
          !isExam && isAnswered
            ? `<div style="margin-top: 14px; padding: 10px 14px; border-radius: 8px; font-weight:600; background: ${
                isCurCorrect ? "var(--success-bg)" : "var(--danger-bg)"
              }; color: ${isCurCorrect ? "var(--success)" : "var(--danger)"};">
                ${
                  isCurCorrect
                    ? `✅ Верно! Вы получаете +${formatScore(ptsPerQ)} балл(а).`
                    : `❌ Неверно. Правильный ответ подсвечен зелёным цветом.`
                }
              </div>`
            : ""
        }

        <div class="quiz-nav-footer">
          <button
            type="button"
            class="btn btn-secondary"
            id="quizPrevBtn"
            ${state.quizCurrentIdx === 0 ? "disabled" : ""}
          >
            ← Предыдущий
          </button>

          ${
            state.quizCurrentIdx < total - 1
              ? `<button type="button" class="btn btn-primary" id="quizNextBtn">
                  Следующий вопрос →
                </button>`
              : `<button type="button" class="btn btn-success" id="quizFinishFinalBtn">
                  🏁 ${isExam ? "Сдать экзамен и узнать результат" : "Завершить тест и узнать баллы"}
                </button>`
          }
        </div>
      </div>
    `;

    bindStarAndReportButtons(root, t, () => renderClosedQuizScreen(root));

    document.getElementById("quizExitToHubBtn")?.addEventListener("click", () => {
      persistCurrentQuizAutoSave();
      stopExamSimTimer();
      state.viewerSubscreen = state.quizIsTempBlitz ? "open_hub" : "closed_hub";
      render();
    });

    document.getElementById("quizFinishEarlyBtn")?.addEventListener("click", () => {
      if (isExam && answeredCount < total) {
        if (!confirm(`Вы ответили на ${answeredCount} из ${total} вопросов. Сдать экзамен сейчас?`)) {
          return;
        }
      }
      finishClosedQuizAndSaveStats();
    });

    document.getElementById("quizFinishFinalBtn")?.addEventListener("click", () => {
      finishClosedQuizAndSaveStats();
    });

    root.querySelectorAll(".js-quiz-minipage").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.quizMiniPage = parseInt(btn.getAttribute("data-page"), 10) || 0;
        renderClosedQuizScreen(root);
      });
    });

    root.querySelectorAll(".js-jump-question").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.getAttribute("data-idx"), 10) || 0;
        goToQuizQuestion(idx);
      });
    });

    root.querySelectorAll(".js-pick-option").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!isExam && cur.selectedIdx !== null) return;
        const optIdx = parseInt(btn.getAttribute("data-opt"), 10);
        cur.selectedIdx = optIdx;

        if (!isExam && !state.quizIsTempBlitz) {
          const right = Boolean(cur.options[optIdx]?.isCorrect);
          window.StudyTools.recordAnswerMastery(t.id, cur.originalNumber, right);
        }
        persistCurrentQuizAutoSave();
        renderClosedQuizScreen(root);
      });
    });

    document.getElementById("quizPrevBtn")?.addEventListener("click", () => {
      if (state.quizCurrentIdx > 0) goToQuizQuestion(state.quizCurrentIdx - 1);
    });

    document.getElementById("quizNextBtn")?.addEventListener("click", () => {
      if (state.quizCurrentIdx < total - 1) goToQuizQuestion(state.quizCurrentIdx + 1);
    });
  }

  function goToQuizQuestion(targetIdx) {
    state.quizCurrentIdx = targetIdx;
    state.quizMiniPage = Math.floor(targetIdx / MINI_PAGE_SIZE);
    persistCurrentQuizAutoSave();
    render();
  }

  function renderClosedResultScreen(root) {
    const t = state.activeTest;
    const list = state.quizQuestions;
    const total = list.length;
    const ptsPerQ = Number(t.pointsPerQuestion) || 1;

    const correctList = list.filter(
      (q) => q.selectedIdx !== null && q.options[q.selectedIdx]?.isCorrect
    );
    const wrongList = list.filter(
      (q) => q.selectedIdx !== null && !q.options[q.selectedIdx]?.isCorrect
    );
    const skippedList = list.filter((q) => q.selectedIdx === null);

    const earnedPoints = correctList.length * ptsPerQ;
    const maxPoints = total * ptsPerQ;
    const percent = total > 0 ? Math.round((correctList.length / total) * 100) : 0;

    root.innerHTML = `
      <div class="card">
        <div class="score-hero">
          <div class="muted-text" style="font-weight:600; margin-bottom:6px;">
            ИТОГОВЫЙ РЕЗУЛЬТАТ (${escapeHtml(state.quizModeLabel)})
          </div>
          <div class="score-big">${formatScore(earnedPoints)} / ${formatScore(maxPoints)} баллов</div>
          <div style="font-size:1.05rem; font-weight:600; margin-top:6px;">
            Точность: ${percent}% (${correctList.length} из ${total} правильных)
          </div>
          <div style="display:flex; justify-content:center; gap:10px; flex-wrap:wrap; margin-top:14px;">
            <span class="badge badge-success">✓ Верно: ${correctList.length}</span>
            <span class="badge badge-danger">✕ Ошибок: ${wrongList.length}</span>
            <span class="badge badge-closed">Пропущено: ${skippedList.length}</span>
          </div>
        </div>

        <div style="display:flex; justify-content:center; gap:10px; flex-wrap:wrap;">
          <button type="button" class="btn btn-secondary" id="resBackHubBtn">
            ← В меню предмета
          </button>
          <button type="button" class="btn btn-primary" id="resRetrySameBtn">
            🔄 Пройти заново
          </button>
          <button type="button" class="btn btn-secondary" id="resOpenStatsBtn">
            🏆 Статистика группы
          </button>
          ${
            wrongList.length > 0
              ? `
                <button type="button" class="btn btn-danger" id="resRetryMistakesBtn">
                  🎯 Проработать ошибки (${wrongList.length})
                </button>
                <button type="button" class="btn btn-secondary" id="resPrintMistakesPdfBtn">
                  📄 PDF-шпаргалка ошибок
                </button>
                ${
                  !state.quizIsTempBlitz
                    ? `<button type="button" class="btn btn-secondary" id="resStarAllMistakesBtn">
                        ⭐ Все ошибки в «Сложные»
                      </button>`
                    : ""
                }
              `
              : ""
          }
        </div>
      </div>

      ${
        wrongList.length > 0
          ? `<div class="card">
              <h3 style="margin-bottom: 14px;">🧐 Разбор допущенных ошибок (${wrongList.length})</h3>
              ${wrongList
                .map((q) => {
                  const rightOpt = q.options.find((o) => o.isCorrect);
                  const chosenOpt = q.options[q.selectedIdx];
                  return `
                    <div style="padding:14px 0; border-bottom:1px solid var(--border);">
                      <div class="badge badge-closed" style="margin-bottom:6px;">Вопрос №${q.originalNumber}</div>
                      <div class="rich-content-display" style="font-weight:600; margin-bottom:10px;">
                        ${renderRichDisplay(q.textHtml, q.text, q.images)}
                      </div>
                      <div style="font-size:0.92rem; color:var(--danger); margin-bottom:4px;">
                        ✕ Ваш ответ: <strong class="rich-content-display">${renderRichDisplay(chosenOpt?.html, chosenOpt?.text || "—")}</strong>
                      </div>
                      <div style="font-size:0.92rem; color:var(--success);">
                        ✓ Правильный ответ: <strong class="rich-content-display">${renderRichDisplay(rightOpt?.html, rightOpt?.text || "—")}</strong>
                      </div>
                    </div>
                  `;
                })
                .join("")}
            </div>`
          : ""
      }
    `;

    document.getElementById("resBackHubBtn")?.addEventListener("click", () => {
      state.viewerSubscreen = state.quizIsTempBlitz ? "open_hub" : "closed_hub";
      state.quizIsTempBlitz = false;
      render();
    });

    document.getElementById("resOpenStatsBtn")?.addEventListener("click", () => {
      state.statsSubjectFilter = t.subject;
      state.mode = "stats";
      render();
    });

    document.getElementById("resPrintMistakesPdfBtn")?.addEventListener("click", () => {
      const items = wrongList.map((q) => {
        const rightOpt = q.options.find((o) => o.isCorrect);
        return {
          number: q.originalNumber,
          question: q.text,
          questionHtml: renderRichDisplay(q.textHtml, q.text, q.images),
          answer: rightOpt?.text || "",
          answerHtml: renderRichDisplay(rightOpt?.html, rightOpt?.text || "")
        };
      });
      window.StudyTools.openPrintableCheatSheet({
        subject: t.subject,
        subtitle: `Лист работы над ошибками (${wrongList.length} вопр.)`,
        items
      });
    });

    document.getElementById("resStarAllMistakesBtn")?.addEventListener("click", () => {
      const totalStarred = window.StudyTools.addManyStars(
        t.id,
        wrongList.map((q) => q.originalNumber)
      );
      showToast(`Ошибки добавлены в «⭐ Мои сложные» (всего в сложных: ${totalStarred})!`, "success");
    });

    document.getElementById("resRetrySameBtn")?.addEventListener("click", () => {
      const resetSource = list.map((q) => ({
        number: q.originalNumber,
        text: q.text,
        textHtml: q.textHtml,
        images: q.images,
        options: q.options.map((o) => o.text),
        optionsHtml: q.options.map((o) => o.html),
        correctIndex: q.options.findIndex((o) => o.isCorrect)
      }));
      startClosedQuiz(resetSource, true, `Повторно (${list.length} вопр.)`, false);
    });

    document.getElementById("resRetryMistakesBtn")?.addEventListener("click", () => {
      const mistakesSource = wrongList.map((q) => ({
        number: q.originalNumber,
        text: q.text,
        textHtml: q.textHtml,
        images: q.images,
        options: q.options.map((o) => o.text),
        optionsHtml: q.options.map((o) => o.html),
        correctIndex: q.options.findIndex((o) => o.isCorrect)
      }));
      startClosedQuiz(mistakesSource, false, `Работа над ошибками (${wrongList.length} вопр.)`, false);
    });
  }

  // ==================== ОТКРЫТЫЙ ЭКЗАМЕН: ХАБ, ЧТЕНИЕ, ЭКЗАМЕН С ИИ И МИНИ-ТЕСТ ИИ ====================

  function groupQuestionsIntoTickets(test) {
    const perTicket = Number(test.questionsPerTicket) || 5;
    const ticketsMap = new Map();

    test.questions.forEach((q, idx) => {
      const tNum = Number(q.ticketNumber) || Math.floor(idx / perTicket) + 1;
      if (!ticketsMap.has(tNum)) ticketsMap.set(tNum, []);
      ticketsMap.get(tNum).push({ ...q, _globalNumber: idx + 1 });
    });

    return Array.from(ticketsMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([ticketNumber, questions]) => ({ ticketNumber, questions }));
  }

  async function launchAiBlitzFromOpenQuestions(sourceQuestions, label) {
    state.blitzGenerating = true;
    render();
    try {
      const generated = await window.AIGrader.generateBlitzQuizFromOpenItems(sourceQuestions, 5);
      state.blitzGenerating = false;
      state.quizIsTempBlitz = true;
      startClosedQuiz(generated, false, `⚡ Блиц от ИИ (${label})`, false);
    } catch (err) {
      state.blitzGenerating = false;
      render();
      showToast(err.message || "Не удалось сгенерировать блиц-тест от ИИ.", "error");
    }
  }

  function renderOpenTestHub(root) {
    const t = state.activeTest;
    if (state.blitzGenerating) {
      root.innerHTML = `
        <div class="card loading-state" style="padding: 64px 24px;">
          <div class="spinner"></div>
          <h2>⚡ ИИ составляет быстрый блиц-тест по конспекту...</h2>
          <p class="muted-text">Секунду — <code>gemini-3.5-flash-lite</code> придумывает 5 тестовых вопросов с вариантами A–D для разминки!</p>
        </div>
      `;
      return;
    }

    const isTicketsMode = t.openVariant === "tickets";
    const pts = Number(t.pointsPerQuestion) || 10;
    const perTicket = Number(t.questionsPerTicket) || 5;
    const tickets = isTicketsMode ? groupQuestionsIntoTickets(t) : [];

    root.innerHTML = `
      <div class="page-header">
        <div>
          <button type="button" class="btn btn-secondary btn-sm" id="backToHomeFromOpenBtn" style="margin-bottom: 10px;">
            ← К списку предметов
          </button>
          <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
            <h1 class="page-title">${escapeHtml(t.subject)}</h1>
            <span class="badge badge-open">
              ${isTicketsMode ? `Открытый экзамен (по билетам)` : `Открытый экзамен (общий список вопросов)`}
            </span>
          </div>
          <p class="page-desc">
            ${
              isTicketsMode
                ? `Билетов: <strong>${tickets.length}</strong> • Всего вопросов: <strong>${t.questions.length}</strong> • 1 вопрос = <strong>${formatScore(pts)} б.</strong> (билет: <strong>${formatScore(perTicket * pts)} б.</strong>)`
                : `Всего вопросов: <strong>${t.questions.length}</strong> • 1 вопрос = <strong>${formatScore(pts)} б.</strong> (сет из 5 вопросов = <strong>${formatScore(5 * pts)} б.</strong>)`
            }
          </p>
        </div>
      </div>

      <div class="card" style="margin-bottom: 18px;">
        <label style="display:flex; align-items:center; gap:10px; cursor:pointer; font-weight:600; font-size:0.92rem;">
          <input type="checkbox" id="chkOpenDraftMode" ${state.isDraftTraining ? "checked" : ""} style="width:17px; height:17px;" />
          <span>🕵️ Черновая тренировка (сохранить оценку только в мой личный прогресс, без общего рейтинга)</span>
        </label>
      </div>

      <div class="mode-options-grid">
        ${
          isTicketsMode
            ? `
              <button type="button" class="action-tile" id="btnOpenReadTickets">
                <span class="action-tile-icon">📚</span>
                <span class="action-tile-title">Читать все билеты подряд</span>
                <span class="action-tile-desc">Конспект всех билетов с эталонными ответами и маркером-текстовыделителем 🖍️.</span>
              </button>

              <button type="button" class="action-tile" id="btnOpenRandomTicket">
                <span class="action-tile-icon">🎲</span>
                <span class="action-tile-title">Работать случайный билет</span>
                <span class="action-tile-desc">Сдать случайный билет ИИ-экзаменатору (текстом, голосом 🎙️, формулами ∑ или фото схемы).</span>
              </button>

              <button type="button" class="action-tile" id="btnOpenTogglePickTicket">
                <span class="action-tile-icon">🎟️</span>
                <span class="action-tile-title">Выбрать билет по номеру</span>
                <span class="action-tile-desc">Сдать конкретный выбранный билет №1–${tickets.length} строгому ИИ-экзаменатору.</span>
              </button>
            `
            : `
              <button type="button" class="action-tile" id="btnOpenReadAllQuestions">
                <span class="action-tile-icon">📚</span>
                <span class="action-tile-title">Читать все вопросы и ответы</span>
                <span class="action-tile-desc">Просмотр всех ${t.questions.length} вопросов с эталонными ответами и маркером 🖍️.</span>
              </button>

              <button type="button" class="action-tile" id="btnOpenRandomFive">
                <span class="action-tile-icon">🎲</span>
                <span class="action-tile-title">Работать 5 случайных вопросов</span>
                <span class="action-tile-desc">Сдать 5 случайных вопросов ИИ-экзаменатору (текстом, голосом 🎙️, формулами ∑ или фото).</span>
              </button>
            `
        }

        <button type="button" class="action-tile" id="btnOpenToggleSingleQuestion">
          <span class="action-tile-icon">💬</span>
          <span class="action-tile-title">Спросить отдельный вопрос</span>
          <span class="action-tile-desc">Выбрать любой вопрос из списка и сдать ответ на проверку ИИ (от 0 до ${formatScore(pts)} б.).</span>
        </button>

        <button type="button" class="action-tile" id="btnOpenAiBlitzRandom">
          <span class="action-tile-icon">🤖</span>
          <span class="action-tile-title">Мини-тест от ИИ по билету</span>
          <span class="action-tile-desc">ИИ за 3 секунды придумает 5 закрытых вопросов A–D по случайному билету для быстрой разминки!</span>
        </button>
      </div>

      ${
        isTicketsMode
          ? `
            <div class="card hidden" id="pickTicketPanel" style="margin-top: 18px;">
              <h3 style="margin-bottom: 12px;">🎟️ Выберите номер билета</h3>
              <div style="display:flex; flex-wrap:wrap; gap:8px;">
                ${tickets
                  .map(
                    (tk, idx) => `
                  <button type="button" class="btn btn-secondary js-start-ticket" data-tidx="${idx}">
                    Билет №${tk.ticketNumber}
                  </button>
                `
                  )
                  .join("")}
              </div>
            </div>
          `
          : ""
      }

      <div class="card hidden" id="pickSingleQuestionPanel" style="margin-top: 18px;">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:12px; margin-bottom:12px; flex-wrap:wrap;">
          <h3>💬 Выберите вопрос для сдачи ИИ-экзаменатору</h3>
          <input type="search" id="singleQuestionFilterInput" class="input-control" style="max-width:300px;" placeholder="🔍 Поиск вопроса..." />
        </div>
        <div id="singleQuestionsListContainer" style="max-height: 360px; overflow-y: auto; display:flex; flex-direction:column; gap:8px;">
          ${renderSingleQuestionPickerItems(t.questions, "")}
        </div>
      </div>
    `;

    document.getElementById("backToHomeFromOpenBtn")?.addEventListener("click", () => {
      state.viewerSubscreen = "home";
      render();
    });

    document.getElementById("chkOpenDraftMode")?.addEventListener("change", (e) => {
      state.isDraftTraining = e.target.checked;
    });

    document.getElementById("btnOpenReadTickets")?.addEventListener("click", () => {
      state.openReadTicketIdx = 0;
      state.openHideAnswers = false;
      state.viewerSubscreen = "open_read_tickets";
      render();
    });

    document.getElementById("btnOpenRandomTicket")?.addEventListener("click", () => {
      if (!tickets.length) return;
      const chosen = tickets[Math.floor(Math.random() * tickets.length)];
      startOpenExamSession(`Билет №${chosen.ticketNumber} (случайный выбор)`, chosen.questions);
    });

    document.getElementById("btnOpenTogglePickTicket")?.addEventListener("click", () => {
      document.getElementById("pickSingleQuestionPanel")?.classList.add("hidden");
      document.getElementById("pickTicketPanel")?.classList.toggle("hidden");
    });

    root.querySelectorAll(".js-start-ticket").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tidx = parseInt(btn.getAttribute("data-tidx"), 10) || 0;
        const chosen = tickets[tidx];
        if (chosen) {
          startOpenExamSession(`Экзаменационный билет №${chosen.ticketNumber}`, chosen.questions);
        }
      });
    });

    document.getElementById("btnOpenReadAllQuestions")?.addEventListener("click", () => {
      state.readPage = 0;
      state.readSearch = "";
      state.openHideAnswers = false;
      state.viewerSubscreen = "open_read_questions";
      render();
    });

    document.getElementById("btnOpenRandomFive")?.addEventListener("click", () => {
      const picked = shuffleArray(
        t.questions.map((q, idx) => ({ ...q, _globalNumber: idx + 1 }))
      ).slice(0, Math.min(5, t.questions.length));
      startOpenExamSession("5 случайных вопросов", picked);
    });

    document.getElementById("btnOpenToggleSingleQuestion")?.addEventListener("click", () => {
      document.getElementById("pickTicketPanel")?.classList.add("hidden");
      document.getElementById("pickSingleQuestionPanel")?.classList.toggle("hidden");
    });

    document.getElementById("btnOpenAiBlitzRandom")?.addEventListener("click", async () => {
      const picked = isTicketsMode && tickets.length
        ? tickets[Math.floor(Math.random() * tickets.length)].questions
        : shuffleArray(t.questions).slice(0, Math.min(5, t.questions.length));
      await launchAiBlitzFromOpenQuestions(picked, t.subject);
    });

    const bindSingleQuestionButtons = () => {
      root.querySelectorAll(".js-pick-single-open-q").forEach((btn) => {
        btn.addEventListener("click", () => {
          const qIdx = parseInt(btn.getAttribute("data-qidx"), 10) || 0;
          const qObj = t.questions[qIdx];
          if (qObj) {
            startOpenExamSession(`Отдельный вопрос №${qIdx + 1}`, [
              { ...qObj, _globalNumber: qIdx + 1 }
            ]);
          }
        });
      });
    };
    bindSingleQuestionButtons();

    document.getElementById("singleQuestionFilterInput")?.addEventListener("input", (e) => {
      const container = document.getElementById("singleQuestionsListContainer");
      if (container) {
        container.innerHTML = renderSingleQuestionPickerItems(t.questions, e.target.value);
        bindSingleQuestionButtons();
      }
    });
  }

  function renderSingleQuestionPickerItems(questions, filterText) {
    const qLower = (filterText || "").trim().toLowerCase();
    const matched = questions
      .map((q, idx) => ({ q, idx }))
      .filter(({ q, idx }) => {
        if (!qLower) return true;
        return (q.question || "").toLowerCase().includes(qLower) || String(idx + 1) === qLower;
      });

    if (!matched.length) {
      return `<p class="muted-text">Вопросы по запросу не найдены.</p>`;
    }

    return matched
      .map(({ q, idx }) => {
        const hasImg =
          (q.images && q.images.length > 0) ||
          (q.questionHtml && q.questionHtml.includes("<img"));
        return `
          <div class="test-item-card js-pick-single-open-q" data-qidx="${idx}" style="padding:11px 14px;">
            <div class="rich-content-display" style="font-size:0.93rem;">
              <strong>№${idx + 1}.</strong> ${renderRichDisplay(q.questionHtml, q.question)}
              ${hasImg ? `<span class="badge badge-open" style="margin-left:6px;">🖼️ С рисунком</span>` : ""}
            </div>
            <span class="btn btn-open btn-sm" style="flex-shrink:0;">Сдать →</span>
          </div>
        `;
      })
      .join("");
  }

  function renderOpenReadTicketsScreen(root) {
    const t = state.activeTest;
    const tickets = groupQuestionsIntoTickets(t);
    if (!tickets.length) {
      state.viewerSubscreen = "open_hub";
      return render();
    }
    if (state.openReadTicketIdx >= tickets.length) state.openReadTicketIdx = tickets.length - 1;
    if (state.openReadTicketIdx < 0) state.openReadTicketIdx = 0;

    const currentTicket = tickets[state.openReadTicketIdx];

    root.innerHTML = `
      <div class="page-header">
        <div>
          <button type="button" class="btn btn-secondary btn-sm" id="backFromReadTicketsBtn" style="margin-bottom: 10px;">
            ← Назад в меню экзамена
          </button>
          <h1 class="page-title">📚 ${escapeHtml(t.subject)} — Чтение билетов</h1>
        </div>
        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
          <button
            type="button"
            class="btn ${state.markerEnabled ? "btn-primary" : "btn-secondary"} btn-sm"
            id="btnToggleMarkerOpenTicket"
          >
            🖍️ Маркер: ${state.markerEnabled ? "ВКЛ" : "ВЫКЛ"}
          </button>
          <label style="display:flex; align-items:center; gap:6px; cursor:pointer; font-size:0.88rem; font-weight:600;">
            <input type="checkbox" id="chkHideRefAnswers" ${state.openHideAnswers ? "checked" : ""} />
            Скрыть ответы
          </label>
          <button type="button" class="btn btn-secondary btn-sm" id="blitzThisTicketBtn">
            🤖 Мини-тест ИИ
          </button>
          <button type="button" class="btn btn-open btn-sm" id="practiceThisTicketBtn">
            ✍️ Сдать билет ИИ
          </button>
        </div>
      </div>

      <div class="card" style="padding: 14px 16px; margin-bottom: 18px;">
        <div style="font-size:0.84rem; font-weight:700; color:var(--text-secondary); margin-bottom:8px;">
          Переключение между билетами (всего ${tickets.length}):
        </div>
        <div class="minipages-bar" style="border-bottom:none; margin-bottom:0; padding-bottom:0;">
          ${tickets
            .map(
              (tk, idx) => `
              <button type="button" class="minipage-tab ${idx === state.openReadTicketIdx ? "active" : ""} js-switch-read-ticket" data-idx="${idx}">
                Билет №${tk.ticketNumber}
              </button>
            `
            )
            .join("")}
        </div>
      </div>

      <div class="card">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:16px;">
          <h2>🎟️ Билет №${currentTicket.ticketNumber}</h2>
          <span class="badge badge-open">Вопросов: ${currentTicket.questions.length}</span>
        </div>

        ${currentTicket.questions
          .map((q, qIdx) => {
            const hlKey = `oq_${q._globalNumber}`;
            const refHtml =
              renderRichDisplay(q.referenceAnswerHtml, q.referenceAnswer, [], t.id, hlKey) ||
              "<em>Эталонный ответ не указан в документе.</em>";

            return `
              <div class="ticket-question-block js-markable-card" data-hlkey="${hlKey}">
                <div class="ticket-q-header">
                  <span class="badge badge-open">Вопрос ${qIdx + 1} (в базе №${q._globalNumber})</span>
                  <button
                    type="button"
                    class="btn btn-secondary btn-sm js-report-q-btn"
                    data-qnum="${q._globalNumber}"
                    data-preview="${escapeHtml((q.question || "").slice(0, 180))}"
                  >🚩 Ошибка?</button>
                </div>
                <div class="rich-content-display ${state.markerEnabled ? "marker-active-zone" : ""}" style="font-weight:700; font-size:1.05rem;">
                  ${renderRichDisplay(q.questionHtml, q.question, q.images, t.id, hlKey)}
                </div>
                ${
                  state.openHideAnswers
                    ? `<details style="margin-top:10px;">
                        <summary style="cursor:pointer; font-weight:600; color:var(--open-accent);">Показать эталонный ответ</summary>
                        <div class="reference-answer-box rich-content-display ${state.markerEnabled ? "marker-active-zone" : ""}">${refHtml}</div>
                      </details>`
                    : `<div class="reference-answer-box rich-content-display ${state.markerEnabled ? "marker-active-zone" : ""}">${refHtml}</div>`
                }
              </div>
            `;
          })
          .join("")}

        <div class="quiz-nav-footer">
          <button type="button" class="btn btn-secondary" id="prevTicketReadBtn" ${state.openReadTicketIdx === 0 ? "disabled" : ""}>
            ← Предыдущий билет
          </button>
          <button type="button" class="btn btn-primary" id="nextTicketReadBtn" ${state.openReadTicketIdx >= tickets.length - 1 ? "disabled" : ""}>
            Следующий билет →
          </button>
        </div>
      </div>
    `;

    bindMarkerSelectionInScope(root, t.id, () => renderOpenReadTicketsScreen(root));
    bindStarAndReportButtons(root, t, () => renderOpenReadTicketsScreen(root));

    document.getElementById("backFromReadTicketsBtn")?.addEventListener("click", () => {
      state.viewerSubscreen = "open_hub";
      render();
    });

    document.getElementById("btnToggleMarkerOpenTicket")?.addEventListener("click", () => {
      state.markerEnabled = !state.markerEnabled;
      renderOpenReadTicketsScreen(root);
    });

    document.getElementById("chkHideRefAnswers")?.addEventListener("change", (e) => {
      state.openHideAnswers = e.target.checked;
      renderOpenReadTicketsScreen(root);
    });

    document.getElementById("blitzThisTicketBtn")?.addEventListener("click", async () => {
      await launchAiBlitzFromOpenQuestions(
        currentTicket.questions,
        `Билет №${currentTicket.ticketNumber}`
      );
    });

    document.getElementById("practiceThisTicketBtn")?.addEventListener("click", () => {
      startOpenExamSession(
        `Экзаменационный билет №${currentTicket.ticketNumber}`,
        currentTicket.questions
      );
    });

    root.querySelectorAll(".js-switch-read-ticket").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.openReadTicketIdx = parseInt(btn.getAttribute("data-idx"), 10) || 0;
        renderOpenReadTicketsScreen(root);
      });
    });

    document.getElementById("prevTicketReadBtn")?.addEventListener("click", () => {
      if (state.openReadTicketIdx > 0) {
        state.openReadTicketIdx--;
        renderOpenReadTicketsScreen(root);
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    });

    document.getElementById("nextTicketReadBtn")?.addEventListener("click", () => {
      if (state.openReadTicketIdx < tickets.length - 1) {
        state.openReadTicketIdx++;
        renderOpenReadTicketsScreen(root);
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    });
  }

  function renderOpenReadQuestionsScreen(root) {
    const t = state.activeTest;
    const query = state.readSearch.trim().toLowerCase();

    const filtered = t.questions
      .map((q, idx) => ({ ...q, _globalNumber: idx + 1 }))
      .filter((q) => {
        if (!query) return true;
        return (
          (q.question || "").toLowerCase().includes(query) ||
          (q.referenceAnswer || "").toLowerCase().includes(query) ||
          String(q._globalNumber) === query
        );
      });

    const pageSize = 15;
    const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
    if (state.readPage >= totalPages) state.readPage = totalPages - 1;
    if (state.readPage < 0) state.readPage = 0;

    const slice = filtered.slice(state.readPage * pageSize, (state.readPage + 1) * pageSize);

    root.innerHTML = `
      <div class="page-header">
        <div>
          <button type="button" class="btn btn-secondary btn-sm" id="backFromOpenReadQBtn" style="margin-bottom: 10px;">
            ← Назад в меню экзамена
          </button>
          <h1 class="page-title">📚 ${escapeHtml(t.subject)} — Все вопросы и ответы</h1>
          <p class="page-desc">Показано вопросов: <strong>${filtered.length}</strong> из ${t.questions.length}</p>
        </div>
        <div class="page-header-controls" style="flex-direction:column; align-items:stretch;">
          <div style="display:flex; gap:8px;">
            <button
              type="button"
              class="btn ${state.markerEnabled ? "btn-primary" : "btn-secondary"} btn-sm"
              id="btnToggleMarkerOpenQ"
              style="white-space:nowrap;"
            >
              🖍️ Маркер: ${state.markerEnabled ? "ВКЛ" : "ВЫКЛ"}
            </button>
            <input
              type="search"
              id="openReadSearchInput"
              class="input-control"
              style="flex:1; min-width:0;"
              placeholder="🔍 Поиск..."
              value="${escapeHtml(state.readSearch)}"
            />
          </div>
          <label style="display:flex; align-items:center; gap:8px; cursor:pointer; font-size:0.86rem; font-weight:600;">
            <input type="checkbox" id="chkHideOpenQAnswers" ${state.openHideAnswers ? "checked" : ""} />
            Скрыть эталонные ответы для самопроверки
          </label>
        </div>
      </div>

      ${renderMiniPagesBarHtml(totalPages, state.readPage, filtered.length, pageSize, "js-open-q-page")}

      ${
        slice.length === 0
          ? `<div class="card"><p class="muted-text">По запросу ничего не найдено.</p></div>`
          : slice
              .map((q) => {
                const hlKey = `oq_${q._globalNumber}`;
                const refHtml =
                  renderRichDisplay(q.referenceAnswerHtml, q.referenceAnswer, [], t.id, hlKey) ||
                  "<em>Эталонный ответ не указан.</em>";

                return `
                  <div class="ticket-question-block js-markable-card" data-hlkey="${hlKey}">
                    <div class="ticket-q-header">
                      <span class="badge badge-open">Вопрос №${q._globalNumber}</span>
                      <div style="display:flex; gap:6px;">
                        <button
                          type="button"
                          class="btn btn-secondary btn-sm js-report-q-btn"
                          data-qnum="${q._globalNumber}"
                          data-preview="${escapeHtml((q.question || "").slice(0, 180))}"
                        >🚩 Ошибка?</button>
                        <button type="button" class="btn btn-open btn-sm js-practice-one-from-read" data-gnum="${q._globalNumber}">
                          ✍️ Ответить ИИ
                        </button>
                      </div>
                    </div>
                    <div class="rich-content-display ${state.markerEnabled ? "marker-active-zone" : ""}" style="font-weight:700; font-size:1.05rem;">
                      ${renderRichDisplay(q.questionHtml, q.question, q.images, t.id, hlKey)}
                    </div>
                    ${
                      state.openHideAnswers
                        ? `<details style="margin-top:10px;">
                            <summary style="cursor:pointer; font-weight:600; color:var(--open-accent);">Показать эталонный ответ</summary>
                            <div class="reference-answer-box rich-content-display ${state.markerEnabled ? "marker-active-zone" : ""}">${refHtml}</div>
                          </details>`
                        : `<div class="reference-answer-box rich-content-display ${state.markerEnabled ? "marker-active-zone" : ""}">${refHtml}</div>`
                    }
                  </div>
                `;
              })
              .join("")
      }

      ${renderMiniPagesBarHtml(totalPages, state.readPage, filtered.length, pageSize, "js-open-q-page")}
    `;

    bindMarkerSelectionInScope(root, t.id, () => renderOpenReadQuestionsScreen(root));
    bindStarAndReportButtons(root, t, () => renderOpenReadQuestionsScreen(root));

    document.getElementById("backFromOpenReadQBtn")?.addEventListener("click", () => {
      state.viewerSubscreen = "open_hub";
      render();
    });

    document.getElementById("btnToggleMarkerOpenQ")?.addEventListener("click", () => {
      state.markerEnabled = !state.markerEnabled;
      renderOpenReadQuestionsScreen(root);
    });

    document.getElementById("chkHideOpenQAnswers")?.addEventListener("change", (e) => {
      state.openHideAnswers = e.target.checked;
      renderOpenReadQuestionsScreen(root);
    });

    document.getElementById("openReadSearchInput")?.addEventListener("input", (e) => {
      state.readSearch = e.target.value;
      state.readPage = 0;
      const pos = e.target.selectionStart;
      renderOpenReadQuestionsScreen(root);
      const next = document.getElementById("openReadSearchInput");
      if (next) {
        next.focus();
        next.setSelectionRange(pos, pos);
      }
    });

    root.querySelectorAll(".js-open-q-page").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.readPage = parseInt(btn.getAttribute("data-page"), 10) || 0;
        renderOpenReadQuestionsScreen(root);
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    });

    root.querySelectorAll(".js-practice-one-from-read").forEach((btn) => {
      btn.addEventListener("click", () => {
        const gnum = parseInt(btn.getAttribute("data-gnum"), 10) || 1;
        const qObj = t.questions[gnum - 1];
        if (qObj) {
          startOpenExamSession(`Отдельный вопрос №${gnum}`, [{ ...qObj, _globalNumber: gnum }]);
        }
      });
    });
  }

  // ==================== СДАЧА ОТКРЫТОГО ЭКЗАМЕНА ИИ-ЭКЗАМЕНАТОРУ ====================

  function startOpenExamSession(title, questionsList) {
    const pts = Number(state.activeTest?.pointsPerQuestion) || 10;
    state.openExamTitle = title;
    state.openExamQuestions = questionsList.map((q, idx) => ({
      questionNumber: idx + 1,
      globalNumber: q._globalNumber || q.number || idx + 1,
      question: q.question,
      questionHtml: q.questionHtml || "",
      referenceAnswer: q.referenceAnswer || "",
      referenceAnswerHtml: q.referenceAnswerHtml || "",
      images: q.images || [],
      maxPoints: pts,
      studentAnswer: "",
      studentAnswerHtml: "",
      studentImages: []
    }));
    state.openGradingInProgress = false;
    state.openGradingReport = null;
    state.viewerSubscreen = "open_exam";
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function renderOpenExamScreen(root) {
    const t = state.activeTest;
    const qs = state.openExamQuestions;
    const maxTotal = qs.reduce((acc, q) => acc + q.maxPoints, 0);

    if (state.openGradingInProgress) {
      root.innerHTML = `
        <div class="card loading-state" style="padding: 64px 24px;">
          <div class="spinner"></div>
          <h2>🤖 Строгий экзаменатор проверяет ваши ответы...</h2>
          <p class="muted-text" style="max-width: 540px;">
            Модель <code>gemini-3.5-flash-lite</code> внимательно читает ответы и прикреплённые схемы/фото решений, проверяет формулы, определения и даты и выставляет баллы.
          </p>
        </div>
      `;
      return;
    }

    root.innerHTML = `
      <div class="page-header">
        <div>
          <button type="button" class="btn btn-secondary btn-sm" id="exitOpenExamBtn" style="margin-bottom: 10px;">
            ← Выйти в меню предмета
          </button>
          <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
            <h1 class="page-title">${escapeHtml(t.subject)} — ${escapeHtml(state.openExamTitle)}</h1>
            <span class="badge badge-open">Максимум: ${formatScore(maxTotal)} баллов</span>
            ${state.isDraftTraining ? `<span class="badge badge-warning">🕵️ Черновик</span>` : ""}
          </div>
          <p class="page-desc">
            Можно печатать ответ, диктовать устно через <strong>🎙️ Голосом</strong>, вставлять мат. символы <strong>∑ Символы</strong> и вставлять фото нарисованной схемы через <strong>Ctrl+V</strong> или <strong>📷 Картинка</strong>!
          </p>
        </div>
      </div>

      ${qs
        .map(
          (q, idx) => `
          <div class="ticket-question-block">
            <div class="ticket-q-header">
              <span class="badge badge-open">
                Вопрос ${idx + 1} из ${qs.length} (№${q.globalNumber} в базе)
              </span>
              <div style="display:flex; align-items:center; gap:8px;">
                <span class="muted-text" style="font-size:0.84rem; font-weight:600;">
                  От 0 до ${formatScore(q.maxPoints)} баллов
                </span>
                <button
                  type="button"
                  class="btn btn-secondary btn-sm js-report-q-btn"
                  data-qnum="${q.globalNumber}"
                  data-preview="${escapeHtml((q.question || "").slice(0, 180))}"
                >🚩 Ошибка?</button>
              </div>
            </div>

            <div class="rich-content-display" style="font-size:1.08rem; font-weight:700; margin-bottom: 12px;">
              ${renderRichDisplay(q.questionHtml, q.question, q.images)}
            </div>

            <div class="form-group" style="margin-bottom:0;">
              <label class="form-label">Ваш ответ на вопрос №${idx + 1}:</label>
              ${window.RichEditor.renderRichEditorHtml({
                id: `openAnsRich_${idx}`,
                initialHtml: q.studentAnswerHtml || escapeHtml(q.studentAnswer || ""),
                placeholder:
                  "Введите ваш ответ, нажмите «🎙️ Голосом» для устной диктовки или вставьте фото схемы через Ctrl+V / «📷 Картинка»...",
                minHeight: 140,
                allowImages: true,
                allowVoice: true,
                extraClass: "js-student-open-rich",
                dataAttrs: `data-idx="${idx}"`
              })}
            </div>
          </div>
        `
        )
        .join("")}

      <div class="card" style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:12px;">
        <div class="muted-text">
          ИИ проверит как набранный/надиктованный текст и формулы, так и вставленные фотографии схем/решений.
        </div>
        <button type="button" class="btn btn-open btn-lg" id="submitOpenExamToAiBtn">
          🤖 Завершить и отправить на проверку ИИ
        </button>
      </div>
    `;

    bindStarAndReportButtons(root, t);

    document.getElementById("exitOpenExamBtn")?.addEventListener("click", () => {
      const hasContent = qs.some(
        (q) => q.studentAnswer.trim().length > 0 || (q.studentImages && q.studentImages.length > 0)
      );
      if (hasContent && !confirm("Выйти? Введённые ответы не будут сохранены.")) return;
      state.viewerSubscreen = "open_hub";
      render();
    });

    window.RichEditor.bindRichEditors(root, (editorEl, cleanHtml, plainText, images) => {
      if (editorEl.classList.contains("js-student-open-rich")) {
        const idx = parseInt(editorEl.getAttribute("data-idx"), 10) || 0;
        if (state.openExamQuestions[idx]) {
          state.openExamQuestions[idx].studentAnswerHtml = cleanHtml;
          state.openExamQuestions[idx].studentAnswer = plainText;
          state.openExamQuestions[idx].studentImages = images;
        }
      }
    });

    document.getElementById("submitOpenExamToAiBtn")?.addEventListener("click", async () => {
      state.openGradingInProgress = true;
      render();
      window.scrollTo({ top: 0, behavior: "smooth" });

      try {
        const report = await window.AIGrader.gradeExamAnswers(state.openExamQuestions);
        state.openGradingReport = report;
        state.openGradingInProgress = false;
        state.viewerSubscreen = "open_result";

        if (window.ExamStats && t) {
          window.ExamStats.recordAttempt({
            testId: t.id,
            subject: t.subject,
            testType: "open",
            modeLabel: state.openExamTitle,
            isDraft: state.isDraftTraining,
            score: report.totalScore,
            maxScore: report.maxTotalScore,
            totalQuestions: report.results.length
          })
            .then(() => updateStudentHeaderPill())
            .catch(() => {});
        }

        render();
        window.scrollTo({ top: 0, behavior: "smooth" });
      } catch (err) {
        state.openGradingInProgress = false;
        render();
        showToast(err.message || "Ошибка при обращении к ИИ-экзаменатору.", "error");
      }
    });
  }

  function renderOpenResultScreen(root) {
    const t = state.activeTest;
    const rep = state.openGradingReport;
    if (!rep) {
      state.viewerSubscreen = "open_hub";
      return render();
    }

    const percent =
      rep.maxTotalScore > 0 ? Math.round((rep.totalScore / rep.maxTotalScore) * 100) : 0;

    root.innerHTML = `
      <div class="card">
        <div class="score-hero">
          <div class="muted-text" style="font-weight:700; margin-bottom:6px;">
            ОЦЕНКА СТРОГОГО ЭКЗАМЕНАТОРА (${escapeHtml(state.openExamTitle)})
          </div>
          <div class="score-big" style="color:var(--open-accent);">
            ${formatScore(rep.totalScore)} / ${formatScore(rep.maxTotalScore)} баллов
          </div>
          <div style="font-size:1rem; font-weight:600; margin-top:4px;">
            Результат: ${percent}% • Модель: <code>${escapeHtml(rep.modelUsed)}</code>
          </div>
          <p style="max-width:740px; margin:14px auto 0; color:var(--text-secondary); font-size:0.95rem;">
            ${escapeHtml(rep.overallSummary)}
          </p>
        </div>

        <div style="display:flex; justify-content:center; gap:12px; flex-wrap:wrap;">
          <button type="button" class="btn btn-secondary" id="openResBackHubBtn">
            ← В меню экзамена
          </button>
          <button type="button" class="btn btn-primary" id="openResEditRetryBtn">
            ✍️ Доработать свои ответы и пересдать
          </button>
          <button type="button" class="btn btn-secondary" id="openResGoStatsBtn">
            🏆 Статистика группы
          </button>
          ${
            t.openVariant === "tickets"
              ? `<button type="button" class="btn btn-open" id="openResNextRandomTicketBtn">
                  🎲 Следующий случайный билет
                </button>`
              : `<button type="button" class="btn btn-open" id="openResNextRandomFiveBtn">
                  🎲 Новые 5 случайных вопросов
                </button>`
          }
        </div>
      </div>

      ${rep.results
        .map((item, idx) => {
          const scoreBadgeClass =
            item.score >= item.maxPoints * 0.75
              ? "badge-success"
              : item.score >= item.maxPoints * 0.4
              ? "badge-warning"
              : "badge-danger";

          const studentHtmlRendered = renderRichDisplay(item.studentAnswerHtml, item.studentAnswer);
          const refHtmlRendered = renderRichDisplay(item.referenceAnswerHtml, item.referenceAnswer);

          return `
            <div class="card">
              <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; margin-bottom:10px;">
                <span class="badge badge-open">Вопрос ${idx + 1}</span>
                <div style="display:flex; align-items:center; gap:8px;">
                  <span style="font-weight:700; font-size:0.9rem;">${escapeHtml(item.verdict)}</span>
                  <span class="badge ${scoreBadgeClass}" style="font-size:0.92rem; padding:6px 12px;">
                    Оценка: ${formatScore(item.score)} / ${formatScore(item.maxPoints)}
                  </span>
                </div>
              </div>

              <div class="rich-content-display" style="font-weight:700; font-size:1.05rem; margin-bottom:10px;">
                ${renderRichDisplay(item.questionHtml, item.question, item.images)}
              </div>

              <div style="padding:12px 14px; border-radius:8px; background:var(--bg-subtle); margin-bottom:12px;">
                <div style="font-size:0.8rem; font-weight:700; color:var(--text-muted); margin-bottom:4px;">ВАШ ОТВЕТ:</div>
                <div class="rich-content-display" style="font-size:0.94rem;">${
                  studentHtmlRendered || "<em>(Ответ не был записан)</em>"
                }</div>
              </div>

              <div class="ai-feedback-grid">
                <div class="feedback-panel good">
                  <div class="feedback-panel-title">✅ Что написано верно:</div>
                  <div>${escapeHtml(item.correctPoints)}</div>
                </div>
                <div class="feedback-panel missed">
                  <div class="feedback-panel-title">⚠️ Что упущено (определения, формулы, даты, имена, термины):</div>
                  <div>${escapeHtml(item.missedDetails)}</div>
                </div>
                <div class="feedback-panel errors">
                  <div class="feedback-panel-title">🔧 Ошибки и что нужно исправить / подучить:</div>
                  <div>${escapeHtml(item.errorsToFix)}</div>
                </div>
                ${
                  item.detailedFeedback
                    ? `<div class="feedback-panel comment">
                        <div class="feedback-panel-title">🎓 Итоговый комментарий экзаменатора:</div>
                        <div>${escapeHtml(item.detailedFeedback)}</div>
                      </div>`
                    : ""
                }
              </div>

              ${
                refHtmlRendered
                  ? `<details style="margin-top: 14px;">
                      <summary style="cursor:pointer; font-weight:700; color:var(--open-accent);">
                        📖 Сверить с эталонным ответом из конспекта
                      </summary>
                      <div class="reference-answer-box rich-content-display">${refHtmlRendered}</div>
                    </details>`
                  : ""
              }
            </div>
          `;
        })
        .join("")}
    `;

    document.getElementById("openResBackHubBtn")?.addEventListener("click", () => {
      state.viewerSubscreen = "open_hub";
      render();
    });

    document.getElementById("openResGoStatsBtn")?.addEventListener("click", () => {
      state.statsSubjectFilter = t.subject;
      state.mode = "stats";
      render();
    });

    document.getElementById("openResEditRetryBtn")?.addEventListener("click", () => {
      state.viewerSubscreen = "open_exam";
      render();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });

    document.getElementById("openResNextRandomTicketBtn")?.addEventListener("click", () => {
      const tickets = groupQuestionsIntoTickets(t);
      if (!tickets.length) return;
      const chosen = tickets[Math.floor(Math.random() * tickets.length)];
      startOpenExamSession(`Билет №${chosen.ticketNumber} (случайный выбор)`, chosen.questions);
    });

    document.getElementById("openResNextRandomFiveBtn")?.addEventListener("click", () => {
      const picked = shuffleArray(
        t.questions.map((q, idx) => ({ ...q, _globalNumber: idx + 1 }))
      ).slice(0, Math.min(5, t.questions.length));
      startOpenExamSession("5 случайных вопросов", picked);
    });
  }

  // ==================== РЕЖИМ СОЗДАТЕЛЯ: РЕДАКТОР, СПИСОК, РЕПОРТЫ (#19), БАННЕР (#7), СТУДЕНТЫ ====================

  function requestCreatorMode() {
    if (state.isCreatorAuthed) {
      state.mode = "creator";
      render();
    } else {
      openPasswordModal();
    }
  }

  function renderCreatorMode(root) {
    const stats = window.ExamStats.getCachedStats();
    const openReportsCount = (stats.reports || []).filter((r) => r.status !== "resolved").length;

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">🛠️ Панель создателя</h1>
          <p class="page-desc">Управление тестами, сигналами об ошибках от группы, баннером экзаменов и именами студентов.</p>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" id="logoutCreatorBtn">
          🔒 Выйти из режима создателя
        </button>
      </div>

      <div class="tabs-nav">
        <button type="button" class="tab-btn ${state.creatorTab === "create" ? "active" : ""}" data-tab="create">
          ➕ ${state.draftTest.id ? "Редактирование" : "Добавить тест (.docx)"}
        </button>
        <button type="button" class="tab-btn ${state.creatorTab === "list" ? "active" : ""}" data-tab="list">
          📚 Тесты (${state.summaries.length})
        </button>
        <button type="button" class="tab-btn ${state.creatorTab === "reports" ? "active" : ""}" data-tab="reports">
          🚩 Сигналы ошибок ${openReportsCount > 0 ? `(${openReportsCount})` : ""}
        </button>
        <button type="button" class="tab-btn ${state.creatorTab === "banner" ? "active" : ""}" data-tab="banner">
          📢 Объявление и таймер
        </button>
        <button type="button" class="tab-btn ${state.creatorTab === "students" ? "active" : ""}" data-tab="students">
          👥 Студенты и имена
        </button>
        <button type="button" class="tab-btn ${state.creatorTab === "publish" ? "active" : ""}" data-tab="publish">
          🌐 Публикация и ИИ
        </button>
      </div>

      <div id="creatorTabContainer"></div>
    `;

    document.getElementById("logoutCreatorBtn")?.addEventListener("click", () => {
      state.isCreatorAuthed = false;
      sessionStorage.removeItem("examprep_creator_authed");
      state.mode = "viewer";
      state.viewerSubscreen = "home";
      showToast("Вы вышли из режима создателя.");
      render();
    });

    root.querySelectorAll(".tab-btn[data-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.creatorTab = btn.getAttribute("data-tab");
        renderCreatorMode(root);
      });
    });

    const container = document.getElementById("creatorTabContainer");
    if (state.creatorTab === "create") renderCreatorEditorTab(container);
    else if (state.creatorTab === "list") renderCreatorListTab(container);
    else if (state.creatorTab === "reports") renderCreatorReportsTab(container);
    else if (state.creatorTab === "banner") renderCreatorBannerTab(container);
    else if (state.creatorTab === "students") renderCreatorStudentsTab(container);
    else if (state.creatorTab === "publish") renderCreatorPublishTab(container);
  }

  // Вкладка репортов об ошибках в вопросах (#19 — Top Priority)
  function renderCreatorReportsTab(container) {
    const stats = window.ExamStats.getCachedStats();
    const reports = [...(stats.reports || [])].sort((a, b) =>
      (b.createdAt || "").localeCompare(a.createdAt || "")
    );

    container.innerHTML = `
      <div class="card">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:14px;">
          <div>
            <h3>🚩 Сигналы об опечатках и ошибках от одногруппников (${reports.length})</h3>
            <p class="muted-text" style="font-size:0.86rem;">
              Нажмите «Открыть вопрос в редакторе», чтобы мгновенно перейти к этому вопросу и поправить его!
            </p>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" id="btnRefreshReports">🔄 Обновить</button>
        </div>

        ${
          reports.length === 0
            ? `<p class="muted-text">Пока никто из одногруппников не отправлял сигналов об ошибках в вопросах.</p>`
            : `<div style="display:flex; flex-direction:column; gap:12px;">
                ${reports
                  .map(
                    (rep) => `
                  <div class="ticket-question-block" style="margin-bottom:0; opacity:${rep.status === "resolved" ? "0.65" : "1"};">
                    <div class="ticket-q-header">
                      <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                        <span class="badge ${rep.status === "resolved" ? "badge-success" : "badge-danger"}">
                          ${rep.status === "resolved" ? "✓ Исправлено" : "⚠️ Новый сигнал"}
                        </span>
                        <strong>${escapeHtml(rep.subject)} • Вопрос №${rep.questionNumber}</strong>
                        <span class="muted-text" style="font-size:0.8rem;">от ${escapeHtml(rep.studentName)} (${escapeHtml(formatDateTimeRu(rep.createdAt))})</span>
                      </div>
                      <div style="display:flex; gap:6px; flex-wrap:wrap;">
                        ${
                          rep.testId
                            ? `<button type="button" class="btn btn-primary btn-sm js-jump-edit-reported" data-tid="${escapeHtml(rep.testId)}" data-qnum="${rep.questionNumber}">
                                ✏️ Открыть вопрос в редакторе
                              </button>`
                            : ""
                        }
                        ${
                          rep.status !== "resolved"
                            ? `<button type="button" class="btn btn-success btn-sm js-resolve-report" data-rid="${escapeHtml(rep.id)}">✅ Решено</button>`
                            : ""
                        }
                        <button type="button" class="btn btn-danger btn-sm js-delete-report" data-rid="${escapeHtml(rep.id)}">🗑️</button>
                      </div>
                    </div>
                    ${
                      rep.questionPreview
                        ? `<div class="muted-text" style="font-size:0.85rem; margin-bottom:6px;">Вопрос: «${escapeHtml(rep.questionPreview)}»</div>`
                        : ""
                    }
                    <div style="padding:10px 12px; border-radius:8px; background:var(--warning-bg); font-weight:600; font-size:0.92rem;">
                      💬 ${escapeHtml(rep.comment)}
                    </div>
                  </div>
                `
                  )
                  .join("")}
              </div>`
        }
      </div>
    `;

    document.getElementById("btnRefreshReports")?.addEventListener("click", async () => {
      await window.ExamStats.fetchStats();
      updateReportsNotifDot();
      renderCreatorReportsTab(container);
    });

    container.querySelectorAll(".js-jump-edit-reported").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const tid = btn.getAttribute("data-tid");
        const qnum = Math.max(1, parseInt(btn.getAttribute("data-qnum"), 10) || 1);
        const full = await window.ExamStorage.getFullTest(tid);
        if (!full) {
          showToast("Тест не найден в базе.", "error");
          return;
        }
        state.draftTest = {
          id: full.id,
          subject: full.subject || "",
          title: full.title || "",
          type: full.type || "closed",
          closedVariant: full.closedVariant || "A",
          openVariant: full.openVariant || "tickets",
          pointsPerQuestion: full.pointsPerQuestion || (full.type === "open" ? 10 : 1),
          questionsPerTicket: full.questionsPerTicket || 5,
          splitStrategy: "auto",
          questions: JSON.parse(JSON.stringify(full.questions || []))
        };
        state.editorFilterUnresolved = false;
        state.editorPage = Math.floor((qnum - 1) / EDITOR_PAGE_SIZE);
        state.creatorTab = "create";
        render();
        setTimeout(() => {
          const qBlock = document.querySelector(`.ticket-question-block[data-qidx="${qnum - 1}"]`);
          qBlock?.scrollIntoView({ behavior: "smooth", block: "center" });
        }, 80);
      });
    });

    container.querySelectorAll(".js-resolve-report").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const rid = btn.getAttribute("data-rid");
        await window.ExamStats.adminResolveReport(rid, CREATOR_PASSWORD);
        updateReportsNotifDot();
        renderCreatorReportsTab(container);
      });
    });

    container.querySelectorAll(".js-delete-report").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const rid = btn.getAttribute("data-rid");
        await window.ExamStats.adminDeleteReport(rid, CREATOR_PASSWORD);
        updateReportsNotifDot();
        renderCreatorReportsTab(container);
      });
    });
  }

  // Вкладка баннера объявлений и таймера до экзаменов (#7 — Top Priority)
  function renderCreatorBannerTab(container) {
    const stats = window.ExamStats.getCachedStats();
    const ann = stats.announcement || { text: "", exams: [] };
    const draftExams = JSON.parse(JSON.stringify(ann.exams || []));

    const draw = () => {
      container.innerHTML = `
        <div class="card">
          <h3 style="margin-bottom: 6px;">📢 Баннер объявлений и обратный отсчёт до экзаменов</h3>
          <p class="muted-text" style="margin-bottom: 16px;">
            Обновляется на главной странице у всей группы мгновенно (без пересборки сайта на Vercel!). Оставьте поля пустыми, чтобы скрыть баннер.
          </p>

          <div class="form-group">
            <label class="form-label">Текст объявления для одногруппников</label>
            <textarea id="annTextInput" class="textarea-control" rows="3" placeholder="Например: Залил все 320 вопросов по Мультикультурализму и открытые билеты по Матану!">${escapeHtml(ann.text || "")}</textarea>
          </div>

          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
            <label class="form-label" style="margin:0;">⏳ Таймеры ближайших экзаменов (${draftExams.length})</label>
            <button type="button" class="btn btn-secondary btn-sm" id="btnAddExamCountdown">
              ➕ Добавить дату экзамена
            </button>
          </div>

          <div style="display:flex; flex-direction:column; gap:10px; margin-bottom:18px;">
            ${
              draftExams.length === 0
                ? `<p class="muted-text">Даты экзаменов пока не добавлены.</p>`
                : draftExams
                    .map(
                      (ex, idx) => `
                    <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
                      <input type="text" class="input-control js-ex-subj" data-idx="${idx}" placeholder="Предмет (напр. Мультикультурализм)" value="${escapeHtml(ex.subject || "")}" style="flex:2; min-width:180px;" />
                      <input type="datetime-local" class="input-control js-ex-dt" data-idx="${idx}" value="${escapeHtml(ex.dateTime || "")}" style="flex:1.5; min-width:190px;" />
                      <input type="text" class="input-control js-ex-room" data-idx="${idx}" placeholder="Аудитория (напр. ауд. 304)" value="${escapeHtml(ex.room || "")}" style="flex:1; min-width:130px;" />
                      <button type="button" class="btn btn-danger btn-sm js-del-ex" data-idx="${idx}">✕</button>
                    </div>
                  `
                    )
                    .join("")
            }
          </div>

          <button type="button" class="btn btn-primary" id="btnSaveAnnouncement">
            💾 Опубликовать баннер и таймеры
          </button>
        </div>
      `;

      document.getElementById("annTextInput")?.addEventListener("input", (e) => {
        ann.text = e.target.value;
      });

      container.querySelectorAll(".js-ex-subj").forEach((el) => {
        el.addEventListener("input", () => {
          draftExams[parseInt(el.getAttribute("data-idx"), 10)].subject = el.value;
        });
      });
      container.querySelectorAll(".js-ex-dt").forEach((el) => {
        el.addEventListener("input", () => {
          draftExams[parseInt(el.getAttribute("data-idx"), 10)].dateTime = el.value;
        });
      });
      container.querySelectorAll(".js-ex-room").forEach((el) => {
        el.addEventListener("input", () => {
          draftExams[parseInt(el.getAttribute("data-idx"), 10)].room = el.value;
        });
      });
      container.querySelectorAll(".js-del-ex").forEach((btn) => {
        btn.addEventListener("click", () => {
          draftExams.splice(parseInt(btn.getAttribute("data-idx"), 10), 1);
          draw();
        });
      });

      document.getElementById("btnAddExamCountdown")?.addEventListener("click", () => {
        draftExams.push({ id: `ex_${Date.now()}`, subject: "", dateTime: "", room: "" });
        draw();
      });

      document.getElementById("btnSaveAnnouncement")?.addEventListener("click", async () => {
        const btn = document.getElementById("btnSaveAnnouncement");
        if (btn) btn.disabled = true;
        try {
          await window.ExamStats.adminSaveAnnouncement(
            {
              text: ann.text || "",
              exams: draftExams.filter((x) => x.subject.trim())
            },
            CREATOR_PASSWORD
          );
          showToast("Баннер и таймеры экзаменов обновлены на главной странице!", "success");
        } catch (err) {
          showToast(err.message || "Ошибка сохранения баннера", "error");
        } finally {
          if (btn) btn.disabled = false;
        }
      });
    };

    draw();
  }

  function countBoldOptionsInDraft(draft) {
    if (draft.type !== "closed") return 0;
    let count = 0;
    for (const q of draft.questions) {
      for (const html of q.optionsHtml || []) {
        if (/<(?:b|strong)\b/i.test(html || "")) count++;
      }
    }
    return count;
  }

  function stripBoldFromAllOptionsInDraft(draft) {
    let fixed = 0;
    for (const q of draft.questions) {
      if (!Array.isArray(q.optionsHtml)) continue;
      q.optionsHtml = q.optionsHtml.map((html) => {
        if (/<(?:b|strong)\b/i.test(html || "")) {
          fixed++;
          return html.replace(/<\/?(?:b|strong)\b[^>]*>/gi, "");
        }
        return html;
      });
    }
    return fixed;
  }

  function countEmptyOptionsInDraft(draft) {
    if (draft.type !== "closed") return 0;
    let count = 0;
    for (const q of draft.questions) {
      (q.options || []).forEach((optText, idx) => {
        const html = q.optionsHtml?.[idx] || "";
        if (!(optText || "").trim() && !html.includes("<img")) {
          count++;
        }
      });
    }
    return count;
  }

  function cleanAllEmptyOptionsInDraft(draft) {
    let removedTotal = 0;
    for (const q of draft.questions) {
      const opts = q.options || [];
      const optsHtml = q.optionsHtml || [];
      const newOpts = [];
      const newOptsHtml = [];
      let newCorrect = q.correctIndex;

      for (let i = 0; i < opts.length; i++) {
        const txt = (opts[i] || "").trim();
        const html = (optsHtml[i] || "").trim();
        const isEmpty = !txt && !html.includes("<img");

        const remainingAfter = opts.length - i - 1;
        if (isEmpty && newOpts.length + remainingAfter >= 2) {
          removedTotal++;
          if (i === q.correctIndex) newCorrect = 0;
          else if (i < q.correctIndex) newCorrect = Math.max(0, newCorrect - 1);
        } else {
          newOpts.push(opts[i] || "");
          newOptsHtml.push(optsHtml[i] || escapeHtml(opts[i] || ""));
        }
      }

      if (newCorrect >= newOpts.length) newCorrect = 0;
      q.options = newOpts;
      q.optionsHtml = newOptsHtml;
      q.correctIndex = newCorrect;
    }
    return removedTotal;
  }

  function renderCreatorEditorTab(container) {
    const d = state.draftTest;
    const existingSubjects = Array.from(new Set(state.summaries.map((s) => s.subject)));
    const unresolvedQuestions =
      d.type === "closed" ? d.questions.filter((q) => q.correctIndex < 0) : [];
    const emptyOptsCount = countEmptyOptionsInDraft(d);
    const boldOptsCount = countBoldOptionsInDraft(d);

    const indexedQuestions = d.questions
      .map((q, realIdx) => ({ q, realIdx }))
      .filter(({ q }) => {
        if (d.type === "closed" && state.editorFilterUnresolved) {
          return q.correctIndex < 0;
        }
        return true;
      });

    const totalEditorPages = Math.max(1, Math.ceil(indexedQuestions.length / EDITOR_PAGE_SIZE));
    if (state.editorPage >= totalEditorPages) state.editorPage = totalEditorPages - 1;
    if (state.editorPage < 0) state.editorPage = 0;

    const pageSlice = indexedQuestions.slice(
      state.editorPage * EDITOR_PAGE_SIZE,
      (state.editorPage + 1) * EDITOR_PAGE_SIZE
    );

    container.innerHTML = `
      <div class="card">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:16px; flex-wrap:wrap; gap:10px;">
          <h3>${d.id ? `✏️ Редактирование: ${escapeHtml(d.subject)}` : "1. Параметры нового теста"}</h3>
          ${
            d.id || d.questions.length > 0
              ? `<button type="button" class="btn btn-secondary btn-sm" id="resetDraftBtn">Сбросить форму / Новый тест</button>`
              : ""
          }
        </div>

        <div class="form-grid">
          <div class="form-group">
            <label class="form-label">Название предмета *</label>
            <input
              type="text"
              id="draftSubjectInput"
              list="existingSubjectsDatalist"
              class="input-control"
              placeholder="Например: Математический анализ"
              value="${escapeHtml(d.subject)}"
            />
            <datalist id="existingSubjectsDatalist">
              ${existingSubjects.map((s) => `<option value="${escapeHtml(s)}"></option>`).join("")}
            </datalist>
          </div>

          <div class="form-group">
            <label class="form-label">Дополнительная подпись (необязательно)</label>
            <input
              type="text"
              id="draftTitleInput"
              class="input-control"
              placeholder="Например: Сессия / Экзамен"
              value="${escapeHtml(d.title)}"
            />
          </div>
        </div>

        <div class="form-group">
          <label class="form-label">Тип теста *</label>
          <div class="radio-cards">
            <div class="radio-card ${d.type === "closed" ? "selected" : ""}" id="pickTypeClosed">
              <div class="radio-card-title">📝 Закрытый тест</div>
              <div class="radio-card-desc">Вопросы с нумерацией 1., 2., 3... и вариантами A, B, C, D, E.</div>
            </div>
            <div class="radio-card ${d.type === "open" ? "selected" : ""}" id="pickTypeOpen">
              <div class="radio-card-title">🎤 Открытый экзамен (с ИИ)</div>
              <div class="radio-card-desc">Билеты или устные вопросы с формулами, инлайн-картинками и проверкой ИИ-экзаменатором.</div>
            </div>
          </div>
        </div>

        ${
          d.type === "closed"
            ? `
              <div class="form-group">
                <label class="form-label">Формат правильных ответов в документе .docx *</label>
                <div class="radio-cards">
                  <div class="radio-card ${d.closedVariant === "A" ? "selected" : ""}" id="pickClosedVarA">
                    <div class="radio-card-title">🅰️ А-вариант</div>
                    <div class="radio-card-desc">У каждого вопроса варианты A–E, и правильным в исходном документе везде является вариант A.</div>
                  </div>
                  <div class="radio-card ${d.closedVariant === "mixed" ? "selected" : ""}" id="pickClosedVarMixed">
                    <div class="radio-card-title">🔀 Перемешанный (чёрный жирный Aptos)</div>
                    <div class="radio-card-desc">Правильные ответы перемешаны: система найдёт правильный ответ по чёрному жирному шрифту Aptos и автоматически снимет жирность.</div>
                  </div>
                </div>
              </div>

              <div class="form-grid">
                <div class="form-group">
                  <label class="form-label">Сколько баллов даёт 1 правильный вопрос</label>
                  <input
                    type="number"
                    id="draftPointsInput"
                    class="input-control"
                    min="0.1"
                    step="0.1"
                    value="${d.pointsPerQuestion}"
                  />
                </div>
              </div>
            `
            : `
              <div class="form-group">
                <label class="form-label">Структура открытого экзамена *</label>
                <div class="radio-cards">
                  <div class="radio-card ${d.openVariant === "tickets" ? "selected" : ""}" id="pickOpenVarTickets">
                    <div class="radio-card-title">🎟️ Билеты идут подряд</div>
                    <div class="radio-card-desc">Вопросы 1–5 — Билет №1, вопросы 6–10 — Билет №2 и т.д. (полный билет = 50 баллов).</div>
                  </div>
                  <div class="radio-card ${d.openVariant === "questions" ? "selected" : ""}" id="pickOpenVarQuestions">
                    <div class="radio-card-title">❓ Билеты неизвестны (просто вопросы)</div>
                    <div class="radio-card-desc">Общий список вопросов с ответами: чтение, сдача 5 случайных или любого отдельного вопроса.</div>
                  </div>
                </div>
              </div>

              <div class="form-grid">
                ${
                  d.openVariant === "tickets"
                    ? `<div class="form-group">
                        <label class="form-label">Количество вопросов в 1 билете</label>
                        <input
                          type="number"
                          id="draftQPerTicketInput"
                          class="input-control"
                          min="1"
                          max="20"
                          value="${d.questionsPerTicket}"
                        />
                      </div>`
                    : ""
                }
                <div class="form-group">
                  <label class="form-label">Баллов за 1 открытый вопрос</label>
                  <input
                    type="number"
                    id="draftPointsInput"
                    class="input-control"
                    min="1"
                    step="1"
                    value="${d.pointsPerQuestion}"
                  />
                </div>
                <div class="form-group">
                  <label class="form-label">Распознавание вопросов и ответов в .docx</label>
                  <select id="draftSplitStrategySelect" class="select-control">
                    <option value="auto" ${d.splitStrategy === "auto" ? "selected" : ""}>Автоматически (умное определение)</option>
                    <option value="bold_numbered" ${d.splitStrategy === "bold_numbered" ? "selected" : ""}>Вопрос = жирный с номером (1., 2.), ниже ответ</option>
                    <option value="bold" ${d.splitStrategy === "bold" ? "selected" : ""}>Вопрос = жирный абзац, ниже обычный текст ответа</option>
                    <option value="numbered" ${d.splitStrategy === "numbered" ? "selected" : ""}>По любой нумерации (1., 2., 3...)</option>
                  </select>
                </div>
              </div>
            `
        }

        <div class="form-group" style="margin-top: 8px;">
          <label class="form-label">2. Сканирование документа Word (.docx)</label>
          <div class="dropzone" id="docxDropzone">
            <div style="font-size: 2.1rem; margin-bottom: 6px;">📄</div>
            <div style="font-weight: 700; font-size: 1rem;">
              Перетащите файл <code>.docx</code> сюда или нажмите для выбора
            </div>
            <p class="muted-text" style="margin-top: 4px;">
              ${
                d.type === "closed"
                  ? "Считываются вопросы 1., 2., 3..., варианты строго A–E (любой регистр), математические формулы Word и картинки."
                  : "Считываются вопросы, эталонные ответы, формулы Word и точное чередование «термин — картинка» прямо внутри текста."
              }
            </p>
            ${
              state.lastUploadedFileName
                ? `<div style="margin-top:10px;"><span class="badge badge-success">Загружен файл: ${escapeHtml(state.lastUploadedFileName)}</span></div>`
                : ""
            }
            <input type="file" id="docxFileInput" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" class="hidden" />
          </div>

          <div style="display:flex; gap:10px; flex-wrap:wrap; margin-top:10px;">
            ${
              state.lastUploadedBuffer
                ? `<button type="button" class="btn btn-secondary btn-sm" id="rescanDocxBtn">
                    🔄 Пересканировать загруженный .docx с текущими настройками
                  </button>`
                : ""
            }
            <button type="button" class="btn btn-secondary btn-sm" id="addManualQuestionBtn">
              ➕ Добавить вопрос вручную
            </button>
          </div>
        </div>
      </div>

      <div class="card">
        <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:12px; margin-bottom:14px;">
          <div>
            <h3>3. Предпросмотр и редактор вопросов (${d.questions.length})</h3>
            <p class="muted-text" style="font-size:0.84rem;">
              В любом поле доступны <b>B</b>, <u>U</u>, <b>∑ Символы</b> и вставка картинок из буфера через <b>Ctrl+V</b>.
            </p>
            ${
              d.type === "open" && d.openVariant === "tickets" && d.questions.length > 0
                ? `<p class="muted-text">Автоматически сформировано билетов: <strong>${Math.ceil(d.questions.length / (Number(d.questionsPerTicket) || 5))}</strong> (по ${d.questionsPerTicket} вопр.)</p>`
                : ""
            }
          </div>

          <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
            ${
              d.type === "closed" && boldOptsCount > 0
                ? `<button type="button" class="btn btn-secondary btn-sm" id="stripBoldOptsBtn">
                    ✨ Снять жирность с ответов (${boldOptsCount})
                  </button>`
                : ""
            }
            ${
              d.type === "closed" && emptyOptsCount > 0
                ? `<button type="button" class="btn btn-secondary btn-sm" id="cleanEmptyOptsBtn">
                    🧹 Убрать пустые варианты (${emptyOptsCount})
                  </button>`
                : ""
            }
            ${
              d.type === "closed" && unresolvedQuestions.length > 0
                ? `<button type="button" class="btn btn-danger btn-sm" id="toggleUnresolvedFilterBtn">
                    ${
                      state.editorFilterUnresolved
                        ? `Показать все вопросы (${d.questions.length})`
                        : `⚠️ Требуют выбора ответа: ${unresolvedQuestions.length}`
                    }
                  </button>`
                : ""
            }
            <button type="button" class="btn btn-success" id="saveDraftTestBtn" ${d.questions.length === 0 ? "disabled" : ""}>
              💾 Сохранить тест в базу
            </button>
          </div>
        </div>

        ${renderMiniPagesBarHtml(totalEditorPages, state.editorPage, indexedQuestions.length, EDITOR_PAGE_SIZE, "js-editor-page")}

        ${
          pageSlice.length === 0
            ? `<p class="muted-text" style="padding: 16px 0;">Загрузите файл <code>.docx</code> выше или нажмите «Добавить вопрос вручную».</p>`
            : pageSlice.map(({ q, realIdx }) => renderEditorQuestionItemHtml(d, q, realIdx)).join("")
        }

        ${renderMiniPagesBarHtml(totalEditorPages, state.editorPage, indexedQuestions.length, EDITOR_PAGE_SIZE, "js-editor-page")}
      </div>
    `;

    document.getElementById("draftSubjectInput")?.addEventListener("input", (e) => {
      d.subject = e.target.value;
    });
    document.getElementById("draftTitleInput")?.addEventListener("input", (e) => {
      d.title = e.target.value;
    });

    document.getElementById("resetDraftBtn")?.addEventListener("click", () => {
      state.draftTest = createEmptyDraft();
      state.lastUploadedBuffer = null;
      state.lastUploadedFileName = "";
      state.editorPage = 0;
      state.editorFilterUnresolved = false;
      renderCreatorEditorTab(container);
    });

    document.getElementById("cleanEmptyOptsBtn")?.addEventListener("click", () => {
      const removed = cleanAllEmptyOptionsInDraft(d);
      showToast(`Удалено пустых вариантов ответа: ${removed}`, "success");
      renderCreatorEditorTab(container);
    });

    document.getElementById("stripBoldOptsBtn")?.addEventListener("click", () => {
      const fixed = stripBoldFromAllOptionsInDraft(d);
      showToast(`Жирное выделение снято с ${fixed} вариантов ответа!`, "success");
      renderCreatorEditorTab(container);
    });

    document.getElementById("pickTypeClosed")?.addEventListener("click", () => {
      if (d.type !== "closed") {
        d.type = "closed";
        d.pointsPerQuestion = 1;
        d.questions = [];
        state.editorPage = 0;
        renderCreatorEditorTab(container);
      }
    });

    document.getElementById("pickTypeOpen")?.addEventListener("click", () => {
      if (d.type !== "open") {
        d.type = "open";
        d.pointsPerQuestion = 10;
        d.questions = [];
        state.editorPage = 0;
        renderCreatorEditorTab(container);
      }
    });

    document.getElementById("pickClosedVarA")?.addEventListener("click", () => {
      d.closedVariant = "A";
      if (d.questions.length > 0 && state.lastUploadedBuffer) {
        handleDocxBufferScan(state.lastUploadedBuffer, state.lastUploadedFileName, container);
      } else {
        renderCreatorEditorTab(container);
      }
    });

    document.getElementById("pickClosedVarMixed")?.addEventListener("click", () => {
      d.closedVariant = "mixed";
      if (d.questions.length > 0 && state.lastUploadedBuffer) {
        handleDocxBufferScan(state.lastUploadedBuffer, state.lastUploadedFileName, container);
      } else {
        renderCreatorEditorTab(container);
      }
    });

    document.getElementById("pickOpenVarTickets")?.addEventListener("click", () => {
      d.openVariant = "tickets";
      recalculateTicketNumbers(d);
      renderCreatorEditorTab(container);
    });

    document.getElementById("pickOpenVarQuestions")?.addEventListener("click", () => {
      d.openVariant = "questions";
      renderCreatorEditorTab(container);
    });

    document.getElementById("draftPointsInput")?.addEventListener("input", (e) => {
      d.pointsPerQuestion = parseFloat(e.target.value) || (d.type === "open" ? 10 : 1);
    });

    document.getElementById("draftQPerTicketInput")?.addEventListener("input", (e) => {
      d.questionsPerTicket = Math.max(1, parseInt(e.target.value, 10) || 5);
      recalculateTicketNumbers(d);
      renderCreatorEditorTab(container);
    });

    document.getElementById("draftSplitStrategySelect")?.addEventListener("change", (e) => {
      d.splitStrategy = e.target.value;
      if (state.lastUploadedBuffer) {
        handleDocxBufferScan(state.lastUploadedBuffer, state.lastUploadedFileName, container);
      }
    });

    const dropzone = document.getElementById("docxDropzone");
    const fileInput = document.getElementById("docxFileInput");

    dropzone?.addEventListener("click", () => fileInput?.click());
    dropzone?.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropzone.classList.add("dragover");
    });
    dropzone?.addEventListener("dragleave", () => dropzone.classList.remove("dragover"));
    dropzone?.addEventListener("drop", async (e) => {
      e.preventDefault();
      dropzone.classList.remove("dragover");
      const file = e.dataTransfer?.files?.[0];
      if (file) await processUploadedDocxFile(file, container);
    });

    fileInput?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (file) await processUploadedDocxFile(file, container);
    });

    document.getElementById("rescanDocxBtn")?.addEventListener("click", async () => {
      if (state.lastUploadedBuffer) {
        await handleDocxBufferScan(state.lastUploadedBuffer, state.lastUploadedFileName, container);
      }
    });

    document.getElementById("addManualQuestionBtn")?.addEventListener("click", () => {
      if (d.type === "closed") {
        d.questions.push({
          id: `q_${Date.now()}`,
          number: d.questions.length + 1,
          text: "",
          textHtml: "",
          images: [],
          options: ["", "", "", "", ""],
          optionsHtml: ["", "", "", "", ""],
          correctIndex: 0
        });
      } else {
        d.questions.push({
          id: `oq_${Date.now()}`,
          number: d.questions.length + 1,
          ticketNumber: Math.floor(d.questions.length / (Number(d.questionsPerTicket) || 5)) + 1,
          question: "",
          questionHtml: "",
          referenceAnswer: "",
          referenceAnswerHtml: "",
          images: []
        });
      }
      state.editorPage = Math.max(0, Math.ceil(d.questions.length / EDITOR_PAGE_SIZE) - 1);
      renderCreatorEditorTab(container);
    });

    document.getElementById("toggleUnresolvedFilterBtn")?.addEventListener("click", () => {
      state.editorFilterUnresolved = !state.editorFilterUnresolved;
      state.editorPage = 0;
      renderCreatorEditorTab(container);
    });

    container.querySelectorAll(".js-editor-page").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.editorPage = parseInt(btn.getAttribute("data-page"), 10) || 0;
        renderCreatorEditorTab(container);
      });
    });

    bindQuestionEditorControls(container, d);

    document.getElementById("saveDraftTestBtn")?.addEventListener("click", async () => {
      await saveCurrentDraftTest();
    });
  }

  function recalculateTicketNumbers(draft) {
    const per = Number(draft.questionsPerTicket) || 5;
    draft.questions.forEach((q, idx) => {
      q.number = idx + 1;
      q.ticketNumber = Math.floor(idx / per) + 1;
    });
  }

  function renderEditorQuestionItemHtml(draft, q, realIdx) {
    if (draft.type === "closed") {
      const initialQHtml = window.RichEditor.toDisplayHtml(q.textHtml, q.text, q.images);
      const opts = q.options || [];

      return `
        <div class="ticket-question-block" data-qidx="${realIdx}">
          <div class="ticket-q-header">
            <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
              <span class="badge badge-closed">Вопрос №${realIdx + 1}</span>
              ${
                q.correctIndex < 0
                  ? `<span class="badge badge-danger">⚠️ Выберите правильный ответ</span>`
                  : `<span class="badge badge-success">Правильный: ${LETTERS[q.correctIndex] || q.correctIndex + 1}</span>`
              }
              <span class="muted-text" style="font-size:0.8rem;">Вариантов: ${opts.length}</span>
            </div>
            <button type="button" class="btn btn-danger btn-sm js-delete-q" data-qidx="${realIdx}">🗑️ Удалить вопрос</button>
          </div>

          <div class="form-group">
            <label class="form-label">Текст вопроса (B, U, ∑ символы и Ctrl+V картинок)</label>
            ${window.RichEditor.renderRichEditorHtml({
              id: `edClosedQ_${realIdx}`,
              initialHtml: initialQHtml,
              placeholder: "Текст вопроса... (вставляйте картинки прямо через Ctrl+V)",
              minHeight: 72,
              allowImages: true,
              extraClass: "js-rich-closed-q",
              dataAttrs: `data-qidx="${realIdx}"`
            })}
          </div>

          <div class="form-label" style="margin-bottom:8px;">Варианты ответов (нажмите на букву слева, чтобы отметить правильный):</div>
          <div style="display:flex; flex-direction:column; gap:8px;">
            ${opts
              .map((optText, oIdx) => {
                const optInitHtml = window.RichEditor.toDisplayHtml(q.optionsHtml?.[oIdx], optText);
                return `
                  <div style="display:flex; align-items:flex-start; gap:8px;">
                    <button
                      type="button"
                      class="btn btn-sm ${q.correctIndex === oIdx ? "btn-success" : "btn-secondary"} js-set-correct-opt"
                      data-qidx="${realIdx}"
                      data-oidx="${oIdx}"
                      style="min-width: 46px; height: 38px; flex-shrink:0;"
                    >
                      ${LETTERS[oIdx] || oIdx + 1} ${q.correctIndex === oIdx ? "✓" : ""}
                    </button>

                    <div class="rich-editor-wrap" style="flex:1;" data-editor-id="edOpt_${realIdx}_${oIdx}">
                      <div
                        id="edOpt_${realIdx}_${oIdx}"
                        class="rich-editable js-rich-closed-opt"
                        contenteditable="true"
                        data-qidx="${realIdx}"
                        data-oidx="${oIdx}"
                        data-placeholder="Вариант ${LETTERS[oIdx] || oIdx + 1}..."
                        style="min-height: 38px; padding: 7px 11px;"
                      >${optInitHtml}</div>
                    </div>

                    <button
                      type="button"
                      class="btn btn-secondary btn-sm js-opt-math-btn"
                      data-target="edOpt_${realIdx}_${oIdx}"
                      title="Вставить математический символ"
                      style="height: 38px; flex-shrink:0;"
                    >∑</button>

                    <button
                      type="button"
                      class="btn btn-danger btn-sm js-delete-opt"
                      data-qidx="${realIdx}"
                      data-oidx="${oIdx}"
                      title="Удалить вариант"
                      style="height: 38px; flex-shrink:0;"
                      ${opts.length <= 2 ? "disabled" : ""}
                    >✕</button>
                  </div>
                `;
              })
              .join("")}
          </div>

          <div style="margin-top: 10px;">
            <button type="button" class="btn btn-secondary btn-sm js-add-opt" data-qidx="${realIdx}">
              ➕ Добавить вариант ответа
            </button>
          </div>
        </div>
      `;
    }

    const ticketBadge =
      draft.openVariant === "tickets"
        ? `<span class="badge badge-open">Билет №${q.ticketNumber || Math.floor(realIdx / (draft.questionsPerTicket || 5)) + 1}</span>`
        : "";

    const initOpenQHtml = window.RichEditor.toDisplayHtml(q.questionHtml, q.question, q.images);
    const initOpenRefHtml = window.RichEditor.toDisplayHtml(q.referenceAnswerHtml, q.referenceAnswer, []);

    return `
      <div class="ticket-question-block" data-qidx="${realIdx}">
        <div class="ticket-q-header">
          <div style="display:flex; align-items:center; gap:8px;">
            <span class="badge badge-open">Вопрос №${realIdx + 1}</span>
            ${ticketBadge}
          </div>
          <button type="button" class="btn btn-danger btn-sm js-delete-q" data-qidx="${realIdx}">🗑️ Удалить вопрос</button>
        </div>

        <div class="form-group">
          <label class="form-label">📌 Формулировка вопроса (картинки здесь <u>показываются</u> студенту на экзамене)</label>
          ${window.RichEditor.renderRichEditorHtml({
            id: `edOpenQ_${realIdx}`,
            initialHtml: initOpenQHtml,
            placeholder: "Текст вопроса билета...",
            minHeight: 76,
            allowImages: true,
            extraClass: "js-rich-open-q",
            dataAttrs: `data-qidx="${realIdx}"`
          })}
        </div>

        <div class="js-img-role-slot" data-qidx="${realIdx}">
          ${renderOpenQuestionImageRoleHtml(q, realIdx)}
        </div>

        <div class="form-group" style="margin-bottom:0;">
          <label class="form-label">🔒 Эталонный ответ (картинки здесь <u>скрыты</u> на экзамене — студент учит их по памяти)</label>
          ${window.RichEditor.renderRichEditorHtml({
            id: `edOpenRef_${realIdx}`,
            initialHtml: initOpenRefHtml,
            placeholder: "Эталонный ответ... Можно чередовать «термин — картинка (Ctrl+V)».",
            minHeight: 135,
            allowImages: true,
            extraClass: "js-rich-open-ref",
            dataAttrs: `data-qidx="${realIdx}"`
          })}
        </div>
      </div>
    `;
  }

  function renderOpenQuestionImageRoleHtml(q, realIdx) {
    const qHtml = window.RichEditor.toDisplayHtml(q.questionHtml, q.question, q.images);
    const refHtml = window.RichEditor.toDisplayHtml(q.referenceAnswerHtml, q.referenceAnswer, []);
    const qImgs = window.RichEditor.listImagesInHtml(qHtml);
    const refImgs = window.RichEditor.listImagesInHtml(refHtml);

    if (qImgs.length === 0 && refImgs.length === 0) return "";

    return `
      <div class="img-role-manager">
        <div class="img-role-manager-title">
          🖼️ Назначение картинок (${qImgs.length + refImgs.length} шт.) — укажите, к чему относится каждая картинка:
        </div>
        <div class="img-role-list">
          ${qImgs
            .map(
              (im) => `
              <div class="img-role-card">
                <img src="${im.src}" class="img-role-thumb js-zoomable-img" alt="Картинка вопроса" />
                <div class="img-role-actions">
                  <span class="badge badge-closed">📌 Относится к вопросу (видна при сдаче)</span>
                  <div style="display:flex; gap:6px; flex-wrap:wrap;">
                    <button type="button" class="btn btn-secondary btn-sm js-move-img-role" data-qidx="${realIdx}" data-from="question" data-imgidx="${im.index}">
                      ⬇️ Отнести к ответу (скрыть при сдаче)
                    </button>
                    <button type="button" class="btn btn-danger btn-sm js-del-img-role" data-qidx="${realIdx}" data-from="question" data-imgidx="${im.index}">🗑️</button>
                  </div>
                </div>
              </div>
            `
            )
            .join("")}
          ${refImgs
            .map(
              (im) => `
              <div class="img-role-card">
                <img src="${im.src}" class="img-role-thumb js-zoomable-img" alt="Картинка ответа" />
                <div class="img-role-actions">
                  <span class="badge badge-open">🔒 Относится к ответу (студент учит по памяти)</span>
                  <div style="display:flex; gap:6px; flex-wrap:wrap;">
                    <button type="button" class="btn btn-secondary btn-sm js-move-img-role" data-qidx="${realIdx}" data-from="answer" data-imgidx="${im.index}">
                      ⬆️ Отнести к вопросу (показывать при сдаче)
                    </button>
                    <button type="button" class="btn btn-danger btn-sm js-del-img-role" data-qidx="${realIdx}" data-from="answer" data-imgidx="${im.index}">🗑️</button>
                  </div>
                </div>
              </div>
            `
            )
            .join("")}
        </div>
      </div>
    `;
  }

  function bindImageRoleButtonsInScope(scopeEl, container, draft) {
    scopeEl.querySelectorAll(".js-move-img-role").forEach((btn) => {
      btn.addEventListener("click", () => {
        const qIdx = parseInt(btn.getAttribute("data-qidx"), 10);
        const from = btn.getAttribute("data-from");
        const imgIdx = parseInt(btn.getAttribute("data-imgidx"), 10);
        const item = draft.questions[qIdx];
        if (!item) return;

        const normQHtml = window.RichEditor.toDisplayHtml(item.questionHtml, item.question, item.images);
        const normRefHtml = window.RichEditor.toDisplayHtml(item.referenceAnswerHtml, item.referenceAnswer, []);
        item.images = [];

        if (from === "question") {
          const removed = window.RichEditor.removeImageAtIndexFromHtml(normQHtml, imgIdx);
          item.questionHtml = removed.html;
          item.question = removed.text;
          if (removed.removedSrc) {
            const added = window.RichEditor.insertImageIntoHtml(normRefHtml, removed.removedSrc, "start");
            item.referenceAnswerHtml = added.html;
            item.referenceAnswer = added.text;
          }
          showToast("Картинка перенесена в эталонный ответ (на экзамене будет скрыта).", "info");
        } else {
          const removed = window.RichEditor.removeImageAtIndexFromHtml(normRefHtml, imgIdx);
          item.referenceAnswerHtml = removed.html;
          item.referenceAnswer = removed.text;
          if (removed.removedSrc) {
            const added = window.RichEditor.insertImageIntoHtml(normQHtml, removed.removedSrc, "end");
            item.questionHtml = added.html;
            item.question = added.text;
          }
          showToast("Картинка перенесена к вопросу (будет показываться на экзамене).", "info");
        }
        renderCreatorEditorTab(container);
      });
    });

    scopeEl.querySelectorAll(".js-del-img-role").forEach((btn) => {
      btn.addEventListener("click", () => {
        const qIdx = parseInt(btn.getAttribute("data-qidx"), 10);
        const from = btn.getAttribute("data-from");
        const imgIdx = parseInt(btn.getAttribute("data-imgidx"), 10);
        const item = draft.questions[qIdx];
        if (!item) return;

        const normQHtml = window.RichEditor.toDisplayHtml(item.questionHtml, item.question, item.images);
        const normRefHtml = window.RichEditor.toDisplayHtml(item.referenceAnswerHtml, item.referenceAnswer, []);
        item.images = [];

        if (from === "question") {
          const removed = window.RichEditor.removeImageAtIndexFromHtml(normQHtml, imgIdx);
          item.questionHtml = removed.html;
          item.question = removed.text;
        } else {
          const removed = window.RichEditor.removeImageAtIndexFromHtml(normRefHtml, imgIdx);
          item.referenceAnswerHtml = removed.html;
          item.referenceAnswer = removed.text;
        }
        renderCreatorEditorTab(container);
      });
    });
  }

  function bindQuestionEditorControls(container, draft) {
    const refreshImgSlotIfChanged = (qIdx, item) => {
      const slot = container.querySelector(`.js-img-role-slot[data-qidx="${qIdx}"]`);
      if (!slot) return;
      slot.innerHTML = renderOpenQuestionImageRoleHtml(item, qIdx);
      bindImageRoleButtonsInScope(slot, container, draft);
    };

    window.RichEditor.bindRichEditors(container, (editorEl, cleanHtml, plainText) => {
      const qIdx = parseInt(editorEl.getAttribute("data-qidx"), 10);
      const item = draft.questions[qIdx];
      if (!item) return;

      if (editorEl.classList.contains("js-rich-closed-q")) {
        item.textHtml = cleanHtml;
        item.text = plainText;
        item.images = [];
      } else if (editorEl.classList.contains("js-rich-closed-opt")) {
        const oIdx = parseInt(editorEl.getAttribute("data-oidx"), 10);
        if (!Array.isArray(item.optionsHtml)) {
          item.optionsHtml = (item.options || []).map((t) => escapeHtml(t));
        }
        item.options[oIdx] = plainText;
        item.optionsHtml[oIdx] = cleanHtml;
      } else if (editorEl.classList.contains("js-rich-open-q")) {
        const prevImgs = window.RichEditor.listImagesInHtml(item.questionHtml || "").length + (item.images?.length || 0);
        item.questionHtml = cleanHtml;
        item.question = plainText;
        item.images = [];
        const nextImgs = window.RichEditor.listImagesInHtml(cleanHtml).length;
        if (prevImgs !== nextImgs) refreshImgSlotIfChanged(qIdx, item);
      } else if (editorEl.classList.contains("js-rich-open-ref")) {
        const prevImgs = window.RichEditor.listImagesInHtml(item.referenceAnswerHtml || "").length;
        item.referenceAnswerHtml = cleanHtml;
        item.referenceAnswer = plainText;
        const nextImgs = window.RichEditor.listImagesInHtml(cleanHtml).length;
        if (prevImgs !== nextImgs) refreshImgSlotIfChanged(qIdx, item);
      }
    });

    bindImageRoleButtonsInScope(container, container, draft);

    container.querySelectorAll(".js-opt-math-btn").forEach((btn) => {
      btn.addEventListener("mousedown", (e) => e.preventDefault());
      btn.addEventListener("click", () => {
        const targetEl = document.getElementById(btn.getAttribute("data-target"));
        if (targetEl) window.RichEditor.openMathPalette(btn, targetEl);
      });
    });

    container.querySelectorAll(".js-set-correct-opt").forEach((btn) => {
      btn.addEventListener("click", () => {
        const qIdx = parseInt(btn.getAttribute("data-qidx"), 10);
        const oIdx = parseInt(btn.getAttribute("data-oidx"), 10);
        if (draft.questions[qIdx]) {
          draft.questions[qIdx].correctIndex = oIdx;
          renderCreatorEditorTab(container);
        }
      });
    });

    container.querySelectorAll(".js-delete-opt").forEach((btn) => {
      btn.addEventListener("click", () => {
        const qIdx = parseInt(btn.getAttribute("data-qidx"), 10);
        const oIdx = parseInt(btn.getAttribute("data-oidx"), 10);
        const q = draft.questions[qIdx];
        if (!q || !Array.isArray(q.options) || q.options.length <= 2) return;
        if (!Array.isArray(q.optionsHtml)) q.optionsHtml = q.options.map((t) => escapeHtml(t));
        q.options.splice(oIdx, 1);
        q.optionsHtml.splice(oIdx, 1);
        if (q.correctIndex === oIdx) q.correctIndex = 0;
        else if (oIdx < q.correctIndex) q.correctIndex = Math.max(0, q.correctIndex - 1);
        renderCreatorEditorTab(container);
      });
    });

    container.querySelectorAll(".js-add-opt").forEach((btn) => {
      btn.addEventListener("click", () => {
        const qIdx = parseInt(btn.getAttribute("data-qidx"), 10);
        const q = draft.questions[qIdx];
        if (!q) return;
        q.options = q.options || [];
        if (!Array.isArray(q.optionsHtml)) q.optionsHtml = q.options.map((t) => escapeHtml(t));
        q.options.push("");
        q.optionsHtml.push("");
        renderCreatorEditorTab(container);
      });
    });

    container.querySelectorAll(".js-delete-q").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.getAttribute("data-qidx"), 10);
        draft.questions.splice(idx, 1);
        recalculateTicketNumbers(draft);
        renderCreatorEditorTab(container);
      });
    });
  }

  async function processUploadedDocxFile(file, container) {
    if (!file.name.toLowerCase().endsWith(".docx")) {
      showToast("Пожалуйста, выберите файл в формате .docx (Word).", "error");
      return;
    }
    try {
      const buffer = await file.arrayBuffer();
      state.lastUploadedBuffer = buffer;
      state.lastUploadedFileName = file.name;
      if (!state.draftTest.subject.trim()) {
        state.draftTest.subject = file.name.replace(/\.docx$/i, "").trim();
      }
      await handleDocxBufferScan(buffer, file.name, container);
    } catch (err) {
      showToast(`Ошибка чтения файла: ${err.message || err}`, "error");
    }
  }

  async function handleDocxBufferScan(buffer, fileName, container) {
    try {
      const d = state.draftTest;
      if (d.type === "closed") {
        const { questions, unresolvedCount } = await window.DocxExamParser.parseClosedTestDocx(
          buffer,
          d.closedVariant
        );
        d.questions = questions;
        state.editorPage = 0;
        state.editorFilterUnresolved = false;
        if (!questions.length) {
          showToast("В документе не удалось найти закрытые вопросы с вариантами A–E.", "error");
        } else if (unresolvedCount > 0) {
          showToast(`Распознано ${questions.length} вопр. Проверьте ${unresolvedCount} вопр. без выделенного ответа.`, "info");
        } else {
          showToast(`Отлично! Распознано вопросов: ${questions.length}.`, "success");
        }
      } else {
        const { questions, ticketCount } = await window.DocxExamParser.parseOpenTestDocx(buffer, {
          questionsPerTicket: d.questionsPerTicket,
          splitStrategy: d.splitStrategy
        });
        d.questions = questions;
        state.editorPage = 0;
        if (!questions.length) {
          showToast("В документе не найдено открытых вопросов.", "error");
        } else {
          const extra = d.openVariant === "tickets" ? ` (билетов: ${ticketCount})` : "";
          showToast(`Распознано открытых вопросов: ${questions.length}${extra}.`, "success");
        }
      }
      renderCreatorEditorTab(container);
    } catch (err) {
      showToast(`Ошибка парсинга .docx: ${err.message || err}`, "error");
    }
  }

  async function saveCurrentDraftTest() {
    const d = state.draftTest;
    if (!d.subject.trim()) {
      showToast("Пожалуйста, укажите название предмета!", "error");
      document.getElementById("draftSubjectInput")?.focus();
      return;
    }
    if (!d.questions.length) {
      showToast("Добавьте или загрузите хотя бы один вопрос.", "error");
      return;
    }

    if (d.type === "closed") {
      const unresolved = d.questions.filter((q) => q.correctIndex < 0);
      if (unresolved.length > 0) {
        if (!confirm(`В ${unresolved.length} вопросах не отмечен правильный ответ (будет поставлен вариант A). Продолжить?`)) {
          return;
        }
        d.questions.forEach((q) => {
          if (q.correctIndex < 0) q.correctIndex = 0;
        });
      }
    } else {
      recalculateTicketNumbers(d);
    }

    await window.ExamStorage.saveTest({
      id: d.id,
      subject: d.subject.trim(),
      title: d.title.trim() || d.subject.trim(),
      type: d.type,
      closedVariant: d.type === "closed" ? d.closedVariant : null,
      openVariant: d.type === "open" ? d.openVariant : null,
      pointsPerQuestion: Number(d.pointsPerQuestion) || (d.type === "open" ? 10 : 1),
      questionsPerTicket: Number(d.questionsPerTicket) || 5,
      questions: d.questions
    });

    try {
      await window.ExamStorage.publishToLocalDisk();
    } catch (_) {}

    await refreshSummaries();
    showToast(`Тест по предмету «${d.subject.trim()}» успешно сохранён!`, "success");

    state.draftTest = createEmptyDraft();
    state.lastUploadedBuffer = null;
    state.lastUploadedFileName = "";
    state.creatorTab = "list";
    render();
  }

  function renderCreatorListTab(container) {
    if (state.summaries.length === 0) {
      container.innerHTML = `<div class="card"><p class="muted-text">Вы ещё не добавили ни одного теста.</p></div>`;
      return;
    }

    container.innerHTML = `
      <div class="card">
        <h3 style="margin-bottom: 14px;">Все тесты в базе (${state.summaries.length})</h3>
        <div class="test-list">
          ${state.summaries
            .map(
              (t) => `
              <div class="test-item-card" style="cursor:default; flex-wrap:wrap;">
                <div>
                  <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:4px;">
                    <span class="test-item-subject" style="margin-bottom:0;">${escapeHtml(t.subject)}</span>
                    <span class="badge ${t.type === "open" ? "badge-open" : "badge-closed"}">
                      ${
                        t.type === "open"
                          ? t.openVariant === "tickets"
                            ? `Открытый • ${t.ticketCount} бил.`
                            : `Открытый • Без билетов`
                          : `Закрытый • ${t.closedVariant === "A" ? "А-вариант" : "Жирный Aptos"}`
                      }
                    </span>
                    ${
                      t.source === "local"
                        ? `<span class="badge badge-warning">Локально (не опубликовано)</span>`
                        : `<span class="badge badge-success">Опубликовано</span>`
                    }
                  </div>
                  <div class="test-item-meta">
                    <span>Вопросов: <strong>${t.questionCount}</strong></span>
                    <span>Балл за вопрос: <strong>${formatScore(t.pointsPerQuestion)}</strong></span>
                  </div>
                </div>

                <div style="display:flex; gap:8px; flex-wrap:wrap;">
                  <button type="button" class="btn btn-secondary btn-sm js-creator-preview" data-id="${escapeHtml(t.id)}">👁️ Открыть</button>
                  <button type="button" class="btn btn-primary btn-sm js-creator-edit" data-id="${escapeHtml(t.id)}">✏️ Редактировать</button>
                  <button type="button" class="btn btn-danger btn-sm js-creator-delete" data-id="${escapeHtml(t.id)}">🗑️ Удалить</button>
                </div>
              </div>
            `
            )
            .join("")}
        </div>
      </div>
    `;

    container.querySelectorAll(".js-creator-preview").forEach((btn) => {
      btn.addEventListener("click", async () => {
        state.mode = "viewer";
        await openTestInViewer(btn.getAttribute("data-id"));
      });
    });

    container.querySelectorAll(".js-creator-edit").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const full = await window.ExamStorage.getFullTest(btn.getAttribute("data-id"));
        if (!full) return showToast("Не удалось загрузить тест.", "error");
        state.draftTest = {
          id: full.id,
          subject: full.subject || "",
          title: full.title || "",
          type: full.type || "closed",
          closedVariant: full.closedVariant || "A",
          openVariant: full.openVariant || "tickets",
          pointsPerQuestion: full.pointsPerQuestion || (full.type === "open" ? 10 : 1),
          questionsPerTicket: full.questionsPerTicket || 5,
          splitStrategy: "auto",
          questions: JSON.parse(JSON.stringify(full.questions || []))
        };
        state.lastUploadedBuffer = null;
        state.lastUploadedFileName = "";
        state.editorPage = 0;
        state.creatorTab = "create";
        render();
      });
    });

    container.querySelectorAll(".js-creator-delete").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!confirm("Точно удалить этот тест?")) return;
        await window.ExamStorage.deleteTest(btn.getAttribute("data-id"));
        try {
          await window.ExamStorage.publishToLocalDisk();
        } catch (_) {}
        await refreshSummaries();
        showToast("Тест удалён.", "info");
        render();
      });
    });
  }

  async function renderCreatorPublishTab(container) {
    const ghRepo = await window.ExamStorage.getSetting("gh_repo", "");
    const ghBranch = await window.ExamStorage.getSetting("gh_branch", "main");
    const ghToken = await window.ExamStorage.getSetting("gh_token", "");

    const aiKey = await window.ExamStorage.getSetting("ai_api_key", window.AIGrader.DEFAULT_API_KEY);
    const aiModel = await window.ExamStorage.getSetting("ai_model", window.AIGrader.DEFAULT_MODEL);
    const aiInstruction = await window.ExamStorage.getSetting(
      "ai_system_instruction",
      window.AIGrader.DEFAULT_SYSTEM_INSTRUCTION
    );

    container.innerHTML = `
      <div class="card">
        <h3 style="margin-bottom: 8px;">🚀 Публикация тестов для одногруппников (GitHub Pages / Vercel)</h3>
        <p class="muted-text" style="margin-bottom: 16px;">
          Нажмите кнопку ниже, чтобы отправить новые или отредактированные тесты в ваш GitHub-репозиторий для всей группы.
        </p>

        <div class="form-grid">
          <div class="form-group">
            <label class="form-label">GitHub репозиторий (username/repo)</label>
            <input type="text" id="ghRepoInput" class="input-control" placeholder="Например: ismay/exam-portal" value="${escapeHtml(ghRepo)}" />
          </div>
          <div class="form-group">
            <label class="form-label">Ветка</label>
            <input type="text" id="ghBranchInput" class="input-control" placeholder="main" value="${escapeHtml(ghBranch)}" />
          </div>
          <div class="form-group">
            <label class="form-label">GitHub Personal Access Token (Contents: Write)</label>
            <input type="password" id="ghTokenInput" class="input-control" placeholder="github_pat_..." value="${escapeHtml(ghToken)}" />
          </div>
        </div>

        <div style="display:flex; gap:10px; flex-wrap:wrap; align-items:center;">
          <button type="button" class="btn btn-primary" id="btnPublishGitHub">🌐 Опубликовать все тесты в GitHub в 1 клик</button>
          <button type="button" class="btn btn-secondary" id="btnExportJsonFile">⬇️ Скачать tests-data.json</button>
          <label class="btn btn-secondary" style="cursor:pointer;">
            ⬆️ Импортировать базу JSON
            <input type="file" id="importJsonInput" accept=".json,application/json" class="hidden" />
          </label>
        </div>

        <div id="ghPublishStatus" class="muted-text" style="margin-top: 10px; font-weight:600;"></div>
      </div>

      <div class="card">
        <h3 style="margin-bottom: 8px;">🤖 Настройки ИИ-экзаменатора</h3>
        <div class="form-grid">
          <div class="form-group">
            <label class="form-label">Модель Gemini</label>
            <input type="text" id="aiModelInput" class="input-control" value="${escapeHtml(aiModel)}" />
          </div>
          <div class="form-group">
            <label class="form-label">Локальный API Ключ (на Vercel используется GEMINI_API_KEY)</label>
            <input type="password" id="aiKeyInput" class="input-control" placeholder="Используется GEMINI_API_KEY с сервера Vercel" value="${escapeHtml(aiKey)}" />
          </div>
        </div>

        <div class="form-group">
          <label class="form-label">Системная инструкция экзаменатора</label>
          <textarea id="aiInstructionInput" class="textarea-control" rows="10">${escapeHtml(aiInstruction)}</textarea>
        </div>

        <div style="display:flex; gap:10px; flex-wrap:wrap;">
          <button type="button" class="btn btn-primary" id="saveAiSettingsBtn">💾 Сохранить настройки ИИ</button>
          <button type="button" class="btn btn-secondary" id="resetAiSettingsBtn">Сбросить к стандартным</button>
        </div>
      </div>
    `;

    document.getElementById("btnPublishGitHub")?.addEventListener("click", async () => {
      const repo = document.getElementById("ghRepoInput")?.value.trim() || "";
      const branch = document.getElementById("ghBranchInput")?.value.trim() || "main";
      const token = document.getElementById("ghTokenInput")?.value.trim() || "";
      const statusEl = document.getElementById("ghPublishStatus");
      const btn = document.getElementById("btnPublishGitHub");

      await window.ExamStorage.setSetting("gh_repo", repo);
      await window.ExamStorage.setSetting("gh_branch", branch);
      await window.ExamStorage.setSetting("gh_token", token);

      try {
        if (btn) btn.disabled = true;
        const res = await window.ExamStorage.publishToGitHub({
          repo,
          branch,
          token,
          onProgress: (msg) => {
            if (statusEl) statusEl.textContent = msg;
          }
        });
        await refreshSummaries();
        showToast(`Успешно опубликовано тестов: ${res.publishedCount}!`, "success");
      } catch (err) {
        if (statusEl) statusEl.textContent = `Ошибка: ${err.message}`;
        showToast(err.message || "Ошибка публикации в GitHub", "error");
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    document.getElementById("btnExportJsonFile")?.addEventListener("click", async () => {
      const blob = await window.ExamStorage.exportAllToJsonBlob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "tests-data.json";
      a.click();
      URL.revokeObjectURL(url);
    });

    document.getElementById("importJsonInput")?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const count = await window.ExamStorage.importFromJsonText(await file.text());
        await refreshSummaries();
        showToast(`Импортировано тестов: ${count}!`, "success");
        render();
      } catch (err) {
        showToast(`Ошибка импорта: ${err.message}`, "error");
      }
    });

    document.getElementById("saveAiSettingsBtn")?.addEventListener("click", async () => {
      await window.ExamStorage.setSetting("ai_model", document.getElementById("aiModelInput")?.value.trim() || window.AIGrader.DEFAULT_MODEL);
      await window.ExamStorage.setSetting("ai_api_key", document.getElementById("aiKeyInput")?.value.trim() || window.AIGrader.DEFAULT_API_KEY);
      await window.ExamStorage.setSetting("ai_system_instruction", document.getElementById("aiInstructionInput")?.value.trim() || window.AIGrader.DEFAULT_SYSTEM_INSTRUCTION);
      showToast("Настройки ИИ сохранены!", "success");
    });

    document.getElementById("resetAiSettingsBtn")?.addEventListener("click", async () => {
      await window.ExamStorage.setSetting("ai_model", window.AIGrader.DEFAULT_MODEL);
      await window.ExamStorage.setSetting("ai_api_key", window.AIGrader.DEFAULT_API_KEY);
      await window.ExamStorage.setSetting("ai_system_instruction", window.AIGrader.DEFAULT_SYSTEM_INSTRUCTION);
      renderCreatorPublishTab(container);
    });
  }

  // ==================== СТАТИСТИКА, АЧИВКИ (#12), ЛИЧНЫЙ ПРОГРЕСС (#20) И СТУДЕНТЫ ====================

  function renderStatsMode(root) {
    const stats = window.ExamStats.getCachedStats();
    const myId = window.ExamStats.getMyProfile().studentId;

    const allSubjectsSet = new Set([
      ...state.summaries.map((s) => s.subject),
      ...(stats.attempts || []).map((a) => a.subject)
    ]);
    const allSubjects = Array.from(allSubjectsSet).filter(Boolean).sort((a, b) => a.localeCompare(b, "ru"));

    if (state.statsSubjectFilter !== "ALL" && !allSubjects.includes(state.statsSubjectFilter)) {
      state.statsSubjectFilter = "ALL";
    }

    const qName = state.statsStudentSearch.trim().toLowerCase();

    const filteredAttempts = (stats.attempts || []).filter((att) => {
      if (state.statsSubjectFilter !== "ALL" && att.subject !== state.statsSubjectFilter) return false;
      if (state.statsTypeFilter !== "ALL" && att.testType !== state.statsTypeFilter) return false;
      if (qName && !(att.studentName || "").toLowerCase().includes(qName)) return false;
      return true;
    });

    const sortedAttempts = [...filteredAttempts].sort((a, b) => {
      switch (state.statsSortBy) {
        case "date_asc":
          return (a.completedAt || "").localeCompare(b.completedAt || "");
        case "score_desc":
          return (b.score || 0) - (a.score || 0) || (b.percent || 0) - (a.percent || 0);
        case "score_asc":
          return (a.score || 0) - (b.score || 0) || (a.percent || 0) - (b.percent || 0);
        case "percent_desc":
          return (b.percent || 0) - (a.percent || 0) || (b.score || 0) - (a.score || 0);
        case "name_asc":
          return (a.studentName || "").localeCompare(b.studentName || "", "ru");
        case "date_desc":
        default:
          return (b.completedAt || "").localeCompare(a.completedAt || "");
      }
    });

    // Группируем все попытки каждого студента для вычисления ачивок и рейтинга (#12)
    const allAttemptsByStudent = new Map();
    for (const att of stats.attempts || []) {
      if (!allAttemptsByStudent.has(att.studentId)) allAttemptsByStudent.set(att.studentId, []);
      allAttemptsByStudent.get(att.studentId).push(att);
    }

    const studentAggMap = new Map();
    for (const att of filteredAttempts) {
      const sid = att.studentId;
      const cur = studentAggMap.get(sid) || {
        studentId: sid,
        studentName: att.studentName || "Студент",
        attemptsCount: 0,
        bestScore: 0,
        bestMaxScore: 0,
        bestPercent: -1,
        sumPercent: 0,
        lastCompletedAt: "",
        bestSubject: ""
      };
      cur.attemptsCount++;
      cur.sumPercent += Number(att.percent) || 0;
      if ((att.completedAt || "") > cur.lastCompletedAt) cur.lastCompletedAt = att.completedAt;
      if (
        (Number(att.percent) || 0) > cur.bestPercent ||
        ((Number(att.percent) || 0) === cur.bestPercent && (Number(att.score) || 0) > cur.bestScore)
      ) {
        cur.bestPercent = Number(att.percent) || 0;
        cur.bestScore = Number(att.score) || 0;
        cur.bestMaxScore = Number(att.maxScore) || 0;
        cur.bestSubject = att.subject;
      }
      studentAggMap.set(sid, cur);
    }

    const leaderboard = Array.from(studentAggMap.values()).sort((a, b) => {
      if (state.statsSortBy === "score_desc") return b.bestScore - a.bestScore || b.bestPercent - a.bestPercent;
      if (state.statsSortBy === "score_asc") return a.bestScore - b.bestScore || a.bestPercent - b.bestPercent;
      if (state.statsSortBy === "date_desc") return (b.lastCompletedAt || "").localeCompare(a.lastCompletedAt || "");
      if (state.statsSortBy === "name_asc") return a.studentName.localeCompare(b.studentName, "ru");
      return b.bestPercent - a.bestPercent || b.bestScore - a.bestScore || b.attemptsCount - a.attemptsCount;
    });

    const uniqueParticipantsCount = new Set(
      [...Object.keys(stats.students || {}), ...(stats.attempts || []).map((a) => a.studentId)].filter(Boolean)
    ).size;

    const avgPercent =
      filteredAttempts.length > 0
        ? Math.round(
            filteredAttempts.reduce((acc, a) => acc + (Number(a.percent) || 0), 0) /
              filteredAttempts.length
          )
        : 0;

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">🏆 Статистика, рейтинг и достижения</h1>
          <p class="page-desc">Общая история группы, соревновательный топ с медалями и ваш личный график роста.</p>
        </div>
        <button type="button" class="btn btn-secondary" id="btnRefreshStats">
          🔄 Обновить статистику
        </button>
      </div>

      <div class="stats-kpi-grid">
        <div class="stats-kpi-card">
          <div class="stats-kpi-value">${filteredAttempts.length}</div>
          <div class="stats-kpi-label">Пройдено попыток</div>
        </div>
        <div class="stats-kpi-card">
          <div class="stats-kpi-value">${uniqueParticipantsCount}</div>
          <div class="stats-kpi-label">Студентов в статистике</div>
        </div>
        <div class="stats-kpi-card">
          <div class="stats-kpi-value">${avgPercent}%</div>
          <div class="stats-kpi-label">Средняя точность группы</div>
        </div>
      </div>

      <div class="card" style="margin-bottom: 18px;">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:14px;">
          <div class="mode-switcher">
            <button type="button" class="mode-btn ${state.statsViewMode === "attempts" ? "active" : ""}" id="btnStatsViewAttempts">
              📋 Все попытки (${sortedAttempts.length})
            </button>
            <button type="button" class="mode-btn ${state.statsViewMode === "leaderboard" ? "active" : ""}" id="btnStatsViewLeaderboard">
              🥇 Рейтинг и ачивки (${leaderboard.length})
            </button>
            <button type="button" class="mode-btn ${state.statsViewMode === "my_progress" ? "active" : ""}" id="btnStatsViewMyProgress">
              📈 Мой прогресс
            </button>
          </div>
          ${
            state.isCreatorAuthed
              ? `<div style="display:flex; gap:8px; flex-wrap:wrap;">
                  <button type="button" class="btn btn-secondary btn-sm" id="goManageNamesFromStatsBtn">
                    👥 Управление студентами
                  </button>
                  <button type="button" class="btn btn-danger btn-sm" id="btnResetAllStatsFromView">
                    🔄 Сбросить всю статистику
                  </button>
                </div>`
              : ""
          }
        </div>

        <div class="form-grid">
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">Предмет</label>
            <select id="statsSubjectSelect" class="select-control">
              <option value="ALL" ${state.statsSubjectFilter === "ALL" ? "selected" : ""}>Все предметы</option>
              ${allSubjects
                .map(
                  (s) =>
                    `<option value="${escapeHtml(s)}" ${state.statsSubjectFilter === s ? "selected" : ""}>${escapeHtml(s)}</option>`
                )
                .join("")}
            </select>
          </div>

          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">Тип экзамена</label>
            <select id="statsTypeSelect" class="select-control">
              <option value="ALL" ${state.statsTypeFilter === "ALL" ? "selected" : ""}>Все типы</option>
              <option value="closed" ${state.statsTypeFilter === "closed" ? "selected" : ""}>📝 Закрытые тесты</option>
              <option value="open" ${state.statsTypeFilter === "open" ? "selected" : ""}>🎤 Открытые с ИИ</option>
            </select>
          </div>

          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">Сортировка</label>
            <select id="statsSortSelect" class="select-control">
              <option value="date_desc" ${state.statsSortBy === "date_desc" ? "selected" : ""}>🕒 Сначала новые (по дате ↓)</option>
              <option value="date_asc" ${state.statsSortBy === "date_asc" ? "selected" : ""}>🕰️ Сначала старые (по дате ↑)</option>
              <option value="score_desc" ${state.statsSortBy === "score_desc" ? "selected" : ""}>⭐ По баллам (от большего ↓)</option>
              <option value="score_asc" ${state.statsSortBy === "score_asc" ? "selected" : ""}>📉 По баллам (от меньшего ↑)</option>
              <option value="percent_desc" ${state.statsSortBy === "percent_desc" ? "selected" : ""}>🎯 По точности (% ↓)</option>
              <option value="name_asc" ${state.statsSortBy === "name_asc" ? "selected" : ""}>🔤 По имени студента (А–Я)</option>
            </select>
          </div>

          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">Поиск студента</label>
            <input
              type="search"
              id="statsStudentSearchInput"
              class="input-control"
              placeholder="🔍 Имя одногруппника..."
              value="${escapeHtml(state.statsStudentSearch)}"
            />
          </div>
        </div>
      </div>

      <div class="card">
        ${
          state.statsViewMode === "attempts"
            ? renderAttemptsHistoryTableHtml(sortedAttempts, myId)
            : state.statsViewMode === "leaderboard"
            ? renderLeaderboardTableHtml(leaderboard, myId, allAttemptsByStudent)
            : renderMyPersonalProgressHtml(myId, allAttemptsByStudent)
        }
      </div>
    `;

    document.getElementById("btnRefreshStats")?.addEventListener("click", async () => {
      const btn = document.getElementById("btnRefreshStats");
      if (btn) btn.disabled = true;
      try {
        await window.ExamStats.fetchStats();
        updateStudentHeaderPill();
        renderStatsMode(root);
        showToast("Статистика обновлена!", "success");
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    document.getElementById("btnStatsViewAttempts")?.addEventListener("click", () => {
      state.statsViewMode = "attempts";
      renderStatsMode(root);
    });
    document.getElementById("btnStatsViewLeaderboard")?.addEventListener("click", () => {
      state.statsViewMode = "leaderboard";
      if (state.statsSortBy === "date_desc") state.statsSortBy = "percent_desc";
      renderStatsMode(root);
    });
    document.getElementById("btnStatsViewMyProgress")?.addEventListener("click", () => {
      state.statsViewMode = "my_progress";
      renderStatsMode(root);
    });

    document.getElementById("goManageNamesFromStatsBtn")?.addEventListener("click", () => {
      state.mode = "creator";
      state.creatorTab = "students";
      render();
    });

    document.getElementById("btnResetAllStatsFromView")?.addEventListener("click", async () => {
      if (!confirm("Сбросить ВСЮ статистику попыток и ошибок группы? (Список студентов и журнал оценок семестра не удалятся)")) {
        return;
      }
      await window.ExamStats.adminResetStats(false, CREATOR_PASSWORD);
      showToast("Статистика тестов полностью очищена!", "success");
      renderStatsMode(root);
    });

    document.getElementById("statsSubjectSelect")?.addEventListener("change", (e) => {
      state.statsSubjectFilter = e.target.value;
      renderStatsMode(root);
    });
    document.getElementById("statsTypeSelect")?.addEventListener("change", (e) => {
      state.statsTypeFilter = e.target.value;
      renderStatsMode(root);
    });
    document.getElementById("statsSortSelect")?.addEventListener("change", (e) => {
      state.statsSortBy = e.target.value;
      renderStatsMode(root);
    });
    document.getElementById("statsStudentSearchInput")?.addEventListener("input", (e) => {
      state.statsStudentSearch = e.target.value;
      const pos = e.target.selectionStart;
      renderStatsMode(root);
      const next = document.getElementById("statsStudentSearchInput");
      if (next) {
        next.focus();
        next.setSelectionRange(pos, pos);
      }
    });

    root.querySelectorAll(".js-admin-del-attempt").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const aid = btn.getAttribute("data-aid");
        if (!aid || !confirm("Удалить эту запись из статистики?")) return;
        await window.ExamStats.adminDeleteAttempt(aid, CREATOR_PASSWORD);
        renderStatsMode(root);
      });
    });

    root.querySelectorAll(".js-replay-ach-card").forEach((card) => {
      card.addEventListener("click", () => {
        const achId = card.getAttribute("data-ach-id");
        const found = (window.ExamStats.ACHIEVEMENTS_CATALOG || []).find((a) => a.id === achId);
        if (found) {
          showAchievementUnlockAnimation([found]);
        }
      });
    });
  }

  function renderAttemptsHistoryTableHtml(attempts, myId) {
    if (!attempts.length) {
      return `<p class="muted-text" style="padding: 16px 0; text-align:center;">Пока нет завершённых попыток по выбранному фильтру.</p>`;
    }

    return `
      <div class="stats-table-wrap">
        <table class="stats-table">
          <thead>
            <tr>
              <th>Студент</th>
              <th>Предмет и режим</th>
              <th>Набрано баллов</th>
              <th>Точность</th>
              <th>Дата и время</th>
              ${state.isCreatorAuthed ? `<th>Админ</th>` : ""}
            </tr>
          </thead>
          <tbody>
            ${attempts
              .map((att) => {
                const isMe = att.studentId === myId;
                const badgeCls =
                  att.percent >= 75 ? "badge-success" : att.percent >= 45 ? "badge-warning" : "badge-danger";
                return `
                  <tr class="${isMe ? "stats-me-row" : ""}">
                    <td>
                      <strong>${escapeHtml(att.studentName || "Студент")}</strong>
                      ${isMe ? `<span class="badge badge-closed" style="margin-left:5px;">Вы</span>` : ""}
                    </td>
                    <td>
                      <div style="font-weight:600;">${escapeHtml(att.subject)}</div>
                      <div class="muted-text" style="font-size:0.79rem;">
                        ${att.testType === "open" ? "🎤 Открытый (ИИ)" : "📝 Закрытый"}
                        ${att.modeLabel ? ` • ${escapeHtml(att.modeLabel)}` : ""}
                      </div>
                    </td>
                    <td><strong>${formatScore(att.score)}</strong> / ${formatScore(att.maxScore)} б.</td>
                    <td><span class="badge ${badgeCls}">${att.percent}%</span></td>
                    <td style="white-space:nowrap; color:var(--text-secondary);">${escapeHtml(formatDateTimeRu(att.completedAt))}</td>
                    ${
                      state.isCreatorAuthed
                        ? `<td><button type="button" class="btn btn-danger btn-sm js-admin-del-attempt" data-aid="${escapeHtml(att.id)}">🗑️</button></td>`
                        : ""
                    }
                  </tr>
                `;
              })
              .join("")}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderLeaderboardTableHtml(leaderboard, myId, allAttemptsByStudent) {
    if (!leaderboard.length) {
      return `<p class="muted-text" style="padding: 16px 0; text-align:center;">Пока нет данных для рейтинга.</p>`;
    }

    return `
      <div class="stats-table-wrap">
        <table class="stats-table">
          <thead>
            <tr>
              <th>Место</th>
              <th>Студент и ачивки</th>
              <th>Лучший результат</th>
              <th>Средняя точность</th>
              <th>Попыток</th>
              <th>Последняя сдача</th>
            </tr>
          </thead>
          <tbody>
            ${leaderboard
              .map((row, idx) => {
                const isMe = row.studentId === myId;
                const medal = idx === 0 ? "🥇" : idx === 1 ? "🥈" : idx === 2 ? "🥉" : String(idx + 1);
                const avgPct = Math.round(row.sumPercent / Math.max(1, row.attemptsCount));
                const { badges } = window.ExamStats.computeAchievementsAndStreak(
                  allAttemptsByStudent.get(row.studentId) || []
                );
                return `
                  <tr class="${isMe ? "stats-me-row" : ""}">
                    <td><span class="rank-medal">${medal}</span></td>
                    <td>
                      <div style="display:flex; align-items:center; flex-wrap:wrap; gap:4px;">
                        <strong>${escapeHtml(row.studentName)}</strong>
                        ${isMe ? `<span class="badge badge-closed">Вы</span>` : ""}
                        ${badges
                          .map(
                            (b) =>
                              `<span class="achievement-chip" title="${escapeHtml(b.title)}">${b.icon} ${escapeHtml(b.shortLabel || b.label)}</span>`
                          )
                          .join("")}
                      </div>
                    </td>
                    <td>
                      <span class="badge badge-success" style="font-size:0.86rem;">${row.bestPercent}%</span>
                      <span style="margin-left:6px; font-weight:600;">(${formatScore(row.bestScore)} / ${formatScore(row.bestMaxScore)} б.)</span>
                    </td>
                    <td><strong>${avgPct}%</strong></td>
                    <td>${row.attemptsCount}</td>
                    <td style="white-space:nowrap; color:var(--text-secondary);">${escapeHtml(formatDateTimeRu(row.lastCompletedAt))}</td>
                  </tr>
                `;
              })
              .join("")}
          </tbody>
        </table>
      </div>
    `;
  }

  // #20. Личный кабинет «Мой прогресс» с графиком роста баллов и черновыми тренировками
  function renderMyPersonalProgressHtml(myId, allAttemptsByStudent) {
    const personalLocal = window.ExamStats.readMyPersonalHistory();
    const serverMine = allAttemptsByStudent.get(myId) || [];

    // Объединяем серверные и локальные (включая черновые тренировки)
    const combinedMap = new Map();
    for (const item of [...serverMine, ...personalLocal]) {
      const key = `${(item.completedAt || "").slice(0, 16)}_${item.subject}_${item.score}`;
      if (!combinedMap.has(key)) combinedMap.set(key, item);
    }

    let myList = Array.from(combinedMap.values()).filter((att) => {
      if (state.statsSubjectFilter !== "ALL" && att.subject !== state.statsSubjectFilter) return false;
      if (state.statsTypeFilter !== "ALL" && att.testType !== state.statsTypeFilter) return false;
      return true;
    });

    myList.sort((a, b) => (a.completedAt || "").localeCompare(b.completedAt || ""));
    // Считаем ачивки по ВСЕМ попыткам студента (независимо от текущего фильтра по одному предмету)
    const allMyAttemptsUnfiltered = Array.from(combinedMap.values());
    const { streakDays, badges, catalog } = window.ExamStats.computeAchievementsAndStreak(
      allMyAttemptsUnfiltered
    );
    const totalCatalogCount = (catalog || []).length || 15;

    const showcaseHtml = `
      <div class="ach-showcase-section">
        <div class="ach-showcase-header">
          <div>
            <h3 style="margin:0;">🏅 Витрина достижений</h3>
            <p class="muted-text" style="font-size:0.83rem; margin:2px 0 0;">
              Открыто <strong>${badges.length}</strong> из <strong>${totalCatalogCount}</strong> • Нажмите на открытую ачивку, чтобы посмотреть анимацию!
            </p>
          </div>
          <span class="badge badge-warning">🔥 Ударный режим: ${streakDays} дн.</span>
        </div>
        <div class="ach-showcase-grid">
          ${(catalog || [])
            .map(
              (item) => `
              <div
                class="ach-showcase-card ${item.unlocked ? "unlocked js-replay-ach-card" : "locked"}"
                ${item.unlocked ? `data-ach-id="${escapeHtml(item.id)}" role="button" tabindex="0"` : ""}
                title="${escapeHtml(item.title)}"
              >
                <div class="ach-card-icon">${item.unlocked ? item.icon : "🔒"}</div>
                <div class="ach-card-body">
                  <div class="ach-card-title">${escapeHtml(item.label)}</div>
                  <div class="ach-card-desc">${escapeHtml(item.title)}</div>
                </div>
              </div>
            `
            )
            .join("")}
        </div>
      </div>
    `;

    if (!myList.length) {
      return `
        ${showcaseHtml}
        <p class="muted-text" style="padding:18px 0; text-align:center;">
          По выбранному фильтру пока нет пройденных тренировок. Решите любой тест (даже в черновом режиме 🕵️) — здесь появится ваш график роста и начнут открываться достижения!
        </p>
      `;
    }

    // Строим наглядный SVG график роста точности (%) по последним 20 попыткам
    const chartPts = myList.slice(-20);
    const w = 680;
    const h = 180;
    const padX = 36;
    const padY = 22;
    const coords = chartPts.map((pt, i) => {
      const x =
        chartPts.length === 1
          ? w / 2
          : padX + (i / (chartPts.length - 1)) * (w - padX * 2);
      const y = h - padY - ((Number(pt.percent) || 0) / 100) * (h - padY * 2);
      return { x: Math.round(x), y: Math.round(y), pct: pt.percent, subj: pt.subject };
    });
    const polylinePoints = coords.map((c) => `${c.x},${c.y}`).join(" ");

    const reversedHistory = [...myList].reverse();

    return `
      ${showcaseHtml}

      <div style="margin-bottom: 18px;">
        <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:10px; margin-bottom:12px;">
          <h3>📈 Динамика ваших результатов (последние ${chartPts.length} попыток)</h3>
        </div>

        <div style="background:var(--bg-subtle); border:1px solid var(--border); border-radius:12px; padding:12px; overflow-x:auto;">
          <svg viewBox="0 0 ${w} ${h}" style="width:100%; max-height:200px; display:block;">
            <line x1="${padX}" y1="${padY}" x2="${w - padX}" y2="${padY}" stroke="var(--border)" stroke-dasharray="4" />
            <text x="4" y="${padY + 4}" font-size="11" fill="var(--text-muted)">100%</text>
            <line x1="${padX}" y1="${h / 2}" x2="${w - padX}" y2="${h / 2}" stroke="var(--border)" stroke-dasharray="4" />
            <text x="8" y="${h / 2 + 4}" font-size="11" fill="var(--text-muted)">50%</text>
            <line x1="${padX}" y1="${h - padY}" x2="${w - padX}" y2="${h - padY}" stroke="var(--border)" />
            <text x="14" y="${h - padY + 4}" font-size="11" fill="var(--text-muted)">0%</text>

            ${
              coords.length > 1
                ? `<polyline fill="none" stroke="var(--primary)" stroke-width="3" points="${polylinePoints}" />`
                : ""
            }
            ${coords
              .map(
                (c) => `
                <circle cx="${c.x}" cy="${c.y}" r="5" fill="var(--open-accent)" />
                <text x="${c.x}" y="${Math.max(13, c.y - 9)}" font-size="11" font-weight="700" text-anchor="middle" fill="var(--text)">${c.pct}%</text>
              `
              )
              .join("")}
          </svg>
        </div>
      </div>

      <h4 style="margin-bottom: 10px;">Ваша личная история (включая черновые тренировки 🕵️):</h4>
      <div class="stats-table-wrap">
        <table class="stats-table">
          <thead>
            <tr>
              <th>Предмет и режим</th>
              <th>Статус</th>
              <th>Баллы</th>
              <th>Точность</th>
              <th>Дата и время</th>
            </tr>
          </thead>
          <tbody>
            ${reversedHistory
              .map(
                (att) => `
                <tr>
                  <td>
                    <strong>${escapeHtml(att.subject)}</strong>
                    <div class="muted-text" style="font-size:0.79rem;">${escapeHtml(att.modeLabel || "")}</div>
                  </td>
                  <td>
                    ${
                      att.isDraft
                        ? `<span class="badge badge-warning">🕵️ Черновик (только для вас)</span>`
                        : `<span class="badge badge-closed">В общем рейтинге</span>`
                    }
                  </td>
                  <td><strong>${formatScore(att.score)}</strong> / ${formatScore(att.maxScore)} б.</td>
                  <td><span class="badge badge-success">${att.percent}%</span></td>
                  <td style="white-space:nowrap;">${escapeHtml(formatDateTimeRu(att.completedAt))}</td>
                </tr>
              `
              )
              .join("")}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderCreatorStudentsTab(container) {
    const stats = window.ExamStats.getCachedStats();

    const studentMap = new Map();
    for (const [sid, st] of Object.entries(stats.students || {})) {
      studentMap.set(sid, {
        id: sid,
        name: st.name || "Студент",
        lockedByAdmin: Boolean(st.lockedByAdmin),
        lastSeenAt: st.lastSeenAt || st.registeredAt || "",
        attemptsCount: 0
      });
    }
    for (const att of stats.attempts || []) {
      const sid = att.studentId;
      if (!sid) continue;
      if (!studentMap.has(sid)) {
        studentMap.set(sid, {
          id: sid,
          name: att.studentName || "Студент",
          lockedByAdmin: false,
          lastSeenAt: att.completedAt || "",
          attemptsCount: 0
        });
      }
      const entry = studentMap.get(sid);
      entry.attemptsCount++;
      if ((att.completedAt || "") > entry.lastSeenAt) entry.lastSeenAt = att.completedAt;
    }

    const studentsList = Array.from(studentMap.values()).sort((a, b) =>
      a.name.localeCompare(b.name, "ru")
    );

    container.innerHTML = `
      ${
        !stats.configured
          ? `
            <div class="card" style="border-left: 4px solid var(--warning); margin-bottom: 18px;">
              <h3 style="margin-bottom: 6px;">⚙️ Как включить общую онлайн-синхронизацию (Статистика, БЛИЦ, Журнал, Баннер и Репорты)</h3>
              <p class="muted-text" style="margin-bottom: 8px;">
                Добавьте переменную <code>GITHUB_STATS_TOKEN</code> (ваш GitHub-токен с правом <strong>Account → Gists: Read and write</strong>) в разделе <strong>Environment Variables</strong> на Vercel и сделайте Redeploy.
              </p>
            </div>
          `
          : `
            <div class="card" style="border-left: 4px solid var(--success); margin-bottom: 18px; padding: 14px 18px;">
              <strong>✅ Облако группы активно!</strong> Статистика, БЛИЦ, журнал баллов, баннер экзаменов и репорты синхронизируются мгновенно.
            </div>
          `
      }

      <div class="card">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:14px;">
          <div>
            <h3>👥 Список студентов в статистике (${studentsList.length})</h3>
            <p class="muted-text" style="font-size:0.86rem;">
              Здесь можно переименовать или удалить любого пользователя из статистики, либо полностью сбросить результаты тестов. (Номерной список 1–13 для входа настраивается в разделе «📊 Баллы → Управление → Студенты»).
            </p>
          </div>
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <button type="button" class="btn btn-secondary btn-sm" id="adminRefreshStudentsBtn">🔄 Обновить</button>
            <button type="button" class="btn btn-danger btn-sm" id="adminResetAllStatsBtn">🗑️ Сбросить статистику</button>
          </div>
        </div>

        ${
          studentsList.length === 0
            ? `<p class="muted-text">Пока ни один студент не зарегистрировался.</p>`
            : `<div style="display:flex; flex-direction:column; gap:10px;">
                ${studentsList
                  .map(
                    (st) => `
                  <div class="student-admin-row">
                    <div>
                      <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                        <strong style="font-size:1rem;">👤 ${escapeHtml(st.name)}</strong>
                        ${st.lockedByAdmin ? `<span class="badge badge-closed">🔒 Закреплено админом</span>` : ""}
                      </div>
                      <div class="muted-text" style="font-size:0.8rem; margin-top:3px;">
                        Сдано тестов: <strong>${st.attemptsCount}</strong> • Активность: ${escapeHtml(formatDateTimeRu(st.lastSeenAt))}
                      </div>
                    </div>

                    <div style="display:flex; align-items:center; gap:7px; flex-wrap:nowrap; width:100%; max-width:390px;">
                      <input
                        type="text"
                        class="input-control js-admin-rename-input"
                        data-sid="${escapeHtml(st.id)}"
                        value="${escapeHtml(st.name)}"
                        maxlength="48"
                        style="flex: 1 1 0; min-width: 0; padding: 7px 10px;"
                      />
                      <button type="button" class="btn btn-primary btn-sm js-admin-rename-btn" data-sid="${escapeHtml(st.id)}" style="flex-shrink:0; white-space:nowrap;">
                        ✏️ Сохранить
                      </button>
                      <button type="button" class="btn btn-danger btn-sm js-admin-delete-student-btn" data-sid="${escapeHtml(st.id)}" data-sname="${escapeHtml(st.name)}" style="flex-shrink:0;" title="Удалить студента">
                        🗑️
                      </button>
                    </div>
                  </div>
                `
                  )
                  .join("")}
              </div>`
        }
      </div>
    `;

    document.getElementById("adminRefreshStudentsBtn")?.addEventListener("click", async () => {
      await window.ExamStats.fetchStats();
      updateStudentHeaderPill();
      renderCreatorStudentsTab(container);
    });

    document.getElementById("adminResetAllStatsBtn")?.addEventListener("click", async () => {
      if (!confirm("Вы уверены, что хотите полностью сбросить всю статистику результатов тестов и топ ошибок?")) {
        return;
      }
      const alsoClearUsers = confirm("Очистить также список зарегистрированных в статистике профилей?\n(ОК — очистить всё, Отмена — очистить только попытки и баллы)");
      await window.ExamStats.adminResetStats(alsoClearUsers, CREATOR_PASSWORD);
      showToast("Статистика успешно сброшена!", "success");
      renderCreatorStudentsTab(container);
    });

    container.querySelectorAll(".js-admin-rename-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const sid = btn.getAttribute("data-sid");
        const input = container.querySelector(`.js-admin-rename-input[data-sid="${CSS.escape(sid)}"]`);
        const newName = (input?.value || "").trim();
        if (newName.length < 2) return showToast("Имя слишком короткое.", "error");
        btn.disabled = true;
        try {
          await window.ExamStats.adminRenameStudent(sid, newName, CREATOR_PASSWORD);
          updateStudentHeaderPill();
          showToast(`Имя изменено на «${newName}»!`, "success");
          renderCreatorStudentsTab(container);
        } catch (err) {
          showToast(err.message || "Ошибка переименования", "error");
        } finally {
          btn.disabled = false;
        }
      });
    });

    container.querySelectorAll(".js-admin-delete-student-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const sid = btn.getAttribute("data-sid");
        const sname = btn.getAttribute("data-sname");
        if (!confirm(`Удалить студента «${sname}» и все его результаты?`)) return;
        await window.ExamStats.adminDeleteStudent(sid, CREATOR_PASSWORD);
        renderCreatorStudentsTab(container);
      });
    });
  }

  // ==================== ГЛОБАЛЬНЫЕ СОБЫТИЯ, PWA И СТАРТ ====================

  function openStudentWelcomeModalIfNeeded() {
    if (!window.ExamStats) return;
    const prof = window.ExamStats.getMyProfile();
    if (!prof.isRegistered && !state.isCreatorAuthed) {
      const modal = document.getElementById("studentWelcomeModal");
      const codeNameInp = document.getElementById("studentWelcomeCodeNameInput");
      const codeInp = document.getElementById("studentWelcomeCodeInput");
      const dispInp = document.getElementById("studentWelcomeDisplayNameInput");
      const errEl = document.getElementById("welcomeNameErrorMsg");
      if (errEl) errEl.classList.add("hidden");
      if (codeNameInp) codeNameInp.value = "";
      if (codeInp) codeInp.value = "";
      if (dispInp) dispInp.value = prof.name || "";
      modal?.classList.remove("hidden");
      setTimeout(() => codeNameInp?.focus(), 60);
    }
  }

  function closeStudentWelcomeModal() {
    document.getElementById("studentWelcomeModal")?.classList.add("hidden");
  }

  function initPwaAndOffline() {
    const offlineBadge = document.getElementById("offlineBadge");
    const updateOnlineStatus = () => {
      offlineBadge?.classList.toggle("hidden", navigator.onLine !== false);
    };
    window.addEventListener("online", updateOnlineStatus);
    window.addEventListener("offline", updateOnlineStatus);
    updateOnlineStatus();

    // Регистрация Service Worker (#17)
    if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }

    // Если приложение уже запущено в установленном standalone режиме — скроем кнопку установки
    const isStandalone =
      window.matchMedia?.("(display-mode: standalone)")?.matches || window.navigator.standalone;
    const installBtn = document.getElementById("btnInstallPwa");
    if (isStandalone && installBtn) {
      installBtn.classList.add("hidden");
    }

    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      deferredPwaPrompt = e;
    });

    installBtn?.addEventListener("click", async () => {
      if (deferredPwaPrompt) {
        deferredPwaPrompt.prompt();
        await deferredPwaPrompt.userChoice.catch(() => {});
        deferredPwaPrompt = null;
      } else {
        document.getElementById("pwaInstallHelpModal")?.classList.remove("hidden");
      }
    });

    document.getElementById("closePwaHelpModal")?.addEventListener("click", () => {
      document.getElementById("pwaInstallHelpModal")?.classList.add("hidden");
    });
    document.getElementById("okPwaHelpBtn")?.addEventListener("click", () => {
      document.getElementById("pwaInstallHelpModal")?.classList.add("hidden");
    });
  }

  function bindGlobalEvents() {
    document.getElementById("btnThemeToggle")?.addEventListener("click", toggleTheme);

    document.getElementById("brandHomeBtn")?.addEventListener("click", () => {
      state.mode = "viewer";
      state.viewerSubscreen = "home";
      render();
    });

    document.getElementById("btnViewerMode")?.addEventListener("click", () => {
      state.mode = "viewer";
      state.viewerSubscreen = "home";
      render();
    });

    document.getElementById("btnJournalMode")?.addEventListener("click", () => {
      state.mode = "journal";
      render();
    });

    document.getElementById("btnKahootMode")?.addEventListener("click", () => {
      state.kahootPreselectTestId = null;
      state.mode = "kahoot";
      render();
    });

    document.getElementById("btnStatsMode")?.addEventListener("click", async () => {
      state.mode = "stats";
      render();
      if (window.ExamStats) {
        await window.ExamStats.fetchStats();
        updateStudentHeaderPill();
        updateReportsNotifDot();
        if (state.mode === "stats") render();
      }
    });

    document.getElementById("btnCreatorMode")?.addEventListener("click", requestCreatorMode);

    // Модалка репорта ошибки (#19)
    document.getElementById("closeReportModal")?.addEventListener("click", closeReportModal);
    document.getElementById("cancelReportBtn")?.addEventListener("click", closeReportModal);
    document.getElementById("reportQuestionForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!state.pendingReportTarget) return;
      const comment = (document.getElementById("reportCommentInput")?.value || "").trim();
      if (!comment) return;
      const btn = document.getElementById("submitReportBtn");
      if (btn) btn.disabled = true;
      try {
        await window.ExamStats.submitQuestionReport({
          ...state.pendingReportTarget,
          comment
        });
        updateReportsNotifDot();
        closeReportModal();
        showToast("Спасибо! Сигнал об ошибке отправлен создателю сайта.", "success");
      } catch (err) {
        showToast(err.message || "Не удалось отправить сигнал.", "error");
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    // Модалка профиля студента (смена отображаемого имени / выход)
    document.getElementById("studentHeaderPill")?.addEventListener("click", () => {
      const prof = window.ExamStats.getMyProfile();
      const nm = document.getElementById("profileModalNameText");
      const cd = document.getElementById("profileModalCodeText");
      const dispInp = document.getElementById("profileDisplayNameInput");
      const saveBtn = document.getElementById("saveProfileDisplayNameBtn");
      const lockedHint = document.getElementById("profileLockedHint");

      if (nm) nm.textContent = prof.name || "Студент";
      if (cd) cd.textContent = `По списку группы: #${prof.code || "—"} (${prof.codeName || prof.name})`;
      if (dispInp) {
        dispInp.value = prof.name || "";
        dispInp.disabled = Boolean(prof.lockedByAdmin);
      }
      if (saveBtn) saveBtn.disabled = Boolean(prof.lockedByAdmin);
      if (lockedHint) lockedHint.classList.toggle("hidden", !prof.lockedByAdmin);
      document.getElementById("studentProfileModal")?.classList.remove("hidden");
    });

    document.getElementById("saveProfileDisplayNameBtn")?.addEventListener("click", async () => {
      const dispInp = document.getElementById("profileDisplayNameInput");
      const btn = document.getElementById("saveProfileDisplayNameBtn");
      const val = (dispInp?.value || "").trim();
      if (val.length < 2) {
        showToast("Отображаемое имя должно содержать минимум 2 символа.", "error");
        return;
      }
      if (btn) btn.disabled = true;
      try {
        const updated = await window.ExamStats.registerStudentName(val);
        document.getElementById("profileModalNameText").textContent = updated.name;
        updateModeHeaderUI();
        if (state.mode === "stats" || state.mode === "journal") render();
        showToast(`Отображаемое имя обновлено: ${updated.name}`, "success");
      } catch (err) {
        showToast(err.message || "Не удалось обновить имя", "error");
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    document.getElementById("closeProfileModalBtn")?.addEventListener("click", () => {
      document.getElementById("studentProfileModal")?.classList.add("hidden");
    });
    document.getElementById("okProfileModalBtn")?.addEventListener("click", () => {
      document.getElementById("studentProfileModal")?.classList.add("hidden");
    });
    document.getElementById("logoutProfileBtn")?.addEventListener("click", () => {
      if (confirm("Выйти из текущего профиля на этом устройстве?")) {
        performFullAccountLogout();
      }
    });

    // Форма ПЕРВОГО входа: Кодовое имя + Код (1–13) + Отображаемое имя
    document.getElementById("studentWelcomeForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const codeNameInput = document.getElementById("studentWelcomeCodeNameInput");
      const codeInput = document.getElementById("studentWelcomeCodeInput");
      const displayInput = document.getElementById("studentWelcomeDisplayNameInput");
      const errEl = document.getElementById("welcomeNameErrorMsg");
      const submitBtn = document.getElementById("welcomeSubmitBtn");

      const codeNameVal = (codeNameInput?.value || "").trim();
      const codeVal = (codeInput?.value || "").trim();
      const displayVal = (displayInput?.value || "").trim();

      if (!codeVal || (codeVal !== CREATOR_PASSWORD && !codeNameVal)) {
        if (errEl) {
          errEl.textContent = "Укажи своё кодовое имя по списку и код (1–13).";
          errEl.classList.remove("hidden");
        }
        return;
      }

      errEl?.classList.add("hidden");
      if (submitBtn) submitBtn.disabled = true;
      try {
        const res = await window.ExamStats.loginWithStudentCode(codeVal, codeNameVal, displayVal);
        if (res.isAdminLogin) {
          state.isCreatorAuthed = true;
          sessionStorage.setItem("examprep_creator_authed", "1");
          localStorage.setItem("examprep_creator_authed", "1");
        }
        closeStudentWelcomeModal();
        updateModeHeaderUI();
        render();
        showToast(`Добро пожаловать, ${res.profile.name}!`, "success");
      } catch (err) {
        if (errEl) {
          errEl.textContent = err.message || "Неверная пара кодового имени и кода.";
          errEl.classList.remove("hidden");
        }
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });

    document.getElementById("welcomeEnterCreatorBtn")?.addEventListener("click", () => {
      closeStudentWelcomeModal();
      openPasswordModal(async () => {
        // Если админ вошёл через «Я админ» на чистом устройстве — привязываем профиль Исмаила (#1)
        const prof = window.ExamStats.getMyProfile();
        if (!prof.isRegistered) {
          await window.ExamStats.loginWithStudentCode("ghrdmbd", "").catch(() => {});
        }
        updateModeHeaderUI();
        render();
      });
    });

    document.getElementById("closePasswordModal")?.addEventListener("click", () => {
      closePasswordModal();
      openStudentWelcomeModalIfNeeded();
    });
    document.getElementById("cancelPasswordBtn")?.addEventListener("click", () => {
      closePasswordModal();
      openStudentWelcomeModalIfNeeded();
    });

    document.getElementById("passwordForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const entered = document.getElementById("creatorPasswordInput")?.value || "";
      if (entered === CREATOR_PASSWORD) {
        state.isCreatorAuthed = true;
        sessionStorage.setItem("examprep_creator_authed", "1");
        localStorage.setItem("examprep_creator_authed", "1");
        const cb = pendingPasswordSuccessCb;
        closePasswordModal();
        if (!window.ExamStats.getMyProfile().isRegistered) {
          await window.ExamStats.loginWithStudentCode("ghrdmbd", "").catch(() => {});
        }
        showToast("Режим администратора активирован!", "success");
        if (typeof cb === "function") {
          await cb();
        } else {
          state.mode = "creator";
          render();
        }
      } else {
        document.getElementById("passwordErrorMsg")?.classList.remove("hidden");
      }
    });

    const zoomModal = document.getElementById("imageZoomModal");
    document.getElementById("closeImageZoomBtn")?.addEventListener("click", () => {
      zoomModal?.classList.add("hidden");
    });
    zoomModal?.addEventListener("click", (e) => {
      if (e.target === zoomModal) zoomModal.classList.add("hidden");
    });

    document.body.addEventListener("click", (e) => {
      const target = e.target;
      if (
        target &&
        target.tagName === "IMG" &&
        (target.classList.contains("js-zoomable-img") || target.classList.contains("inline-rich-img")) &&
        !target.closest(".rich-editable")
      ) {
        openImageZoom(target.getAttribute("src"));
      }
    });

    document.addEventListener("keydown", (e) => {
      if (state.mode !== "viewer" || state.viewerSubscreen !== "closed_quiz") return;
      if (
        ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName) ||
        document.activeElement?.isContentEditable
      ) {
        return;
      }
      if (e.key === "ArrowRight" && state.quizCurrentIdx < state.quizQuestions.length - 1) {
        goToQuizQuestion(state.quizCurrentIdx + 1);
      } else if (e.key === "ArrowLeft" && state.quizCurrentIdx > 0) {
        goToQuizQuestion(state.quizCurrentIdx - 1);
      } else if (/^[1-5]$/.test(e.key)) {
        const cur = state.quizQuestions[state.quizCurrentIdx];
        const idx = parseInt(e.key, 10) - 1;
        if (cur && (state.quizIsExamSim || cur.selectedIdx === null) && cur.options[idx]) {
          cur.selectedIdx = idx;
          if (!state.quizIsExamSim && !state.quizIsTempBlitz) {
            window.StudyTools.recordAnswerMastery(state.activeTest.id, cur.originalNumber, Boolean(cur.options[idx].isCorrect));
          }
          persistCurrentQuizAutoSave();
          render();
        }
      }
    });

    // Обновляем живые таймеры до экзаменов на главной раз в 30 сек (#7)
    if (!bannerCountdownIntervalId) {
      bannerCountdownIntervalId = setInterval(() => {
        document.querySelectorAll(".js-exam-countdown-val").forEach((el) => {
          const dt = el.getAttribute("data-dt");
          if (dt) el.textContent = formatCountdownLeft(dt) || dt;
        });
      }, 30000);
    }
  }

  // ==================== ПРАЗДНИЧНАЯ АНИМАЦИЯ ОТКРЫТИЯ ДОСТИЖЕНИЯ (АЧИВКИ) ====================

  let achOverlayHideTimer = null;

  function playAchievementFanfare() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const notes = [523.25, 659.25, 783.99, 1046.5]; // C5 - E5 - G5 - C6
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "triangle";
        osc.frequency.value = freq;
        const startAt = ctx.currentTime + idx * 0.085;
        gain.gain.setValueAtTime(0.001, startAt);
        gain.gain.exponentialRampToValueAtTime(0.11, startAt + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.0001, startAt + 0.36);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(startAt);
        osc.stop(startAt + 0.38);
      });
      setTimeout(() => ctx.close?.(), 950);
    } catch (_) {}
  }

  function showAchievementUnlockAnimation(unlockedBadges) {
    if (!Array.isArray(unlockedBadges) || unlockedBadges.length === 0) return;

    if (achOverlayHideTimer) {
      clearTimeout(achOverlayHideTimer);
      achOverlayHideTimer = null;
    }

    const prev = document.getElementById("achievementUnlockOverlay");
    if (prev) prev.remove();

    const colors = ["#f59e0b", "#6366f1", "#10b981", "#ec4899", "#38bdf8", "#a855f7"];
    let confettiHtml = "";
    for (let i = 0; i < 34; i++) {
      const angle = (i / 34) * 360 + (i % 3) * 7;
      const dist = 120 + (i % 5) * 36;
      const dx = Math.round(Math.cos((angle * Math.PI) / 180) * dist);
      const dy = Math.round(Math.sin((angle * Math.PI) / 180) * dist - 20);
      const rot = (i * 57) % 360;
      const col = colors[i % colors.length];
      const delay = ((i % 6) * 0.03).toFixed(2);
      confettiHtml += `<span class="ach-confetti-piece" style="--dx:${dx}px; --dy:${dy}px; --rot:${rot}deg; background:${col}; animation-delay:${delay}s;"></span>`;
    }

    const mainBadge = unlockedBadges[0];
    const extraBadges = unlockedBadges.slice(1);

    const overlay = document.createElement("div");
    overlay.id = "achievementUnlockOverlay";
    overlay.className = "ach-unlock-overlay";
    overlay.innerHTML = `
      <div class="ach-unlock-card" role="dialog" aria-live="polite">
        <div class="ach-confetti-layer">${confettiHtml}</div>
        <div class="ach-halo-ring"></div>
        <div class="ach-kicker">✨ ДОСТИЖЕНИЕ ОТКРЫТО!</div>
        <div class="ach-trophy-emblem">${mainBadge.icon || "🏆"}</div>
        <div class="ach-unlock-title">${escapeHtml(mainBadge.label)}</div>
        <div class="ach-unlock-desc">${escapeHtml(mainBadge.title)}</div>
        ${
          extraBadges.length > 0
            ? `
              <div class="ach-extra-list">
                ${extraBadges
                  .map(
                    (b) => `
                    <div class="ach-extra-pill">
                      <span>${b.icon}</span>
                      <strong>${escapeHtml(b.label)}</strong>
                    </div>
                  `
                  )
                  .join("")}
              </div>
            `
            : ""
        }
        <button type="button" class="btn btn-primary ach-dismiss-btn" id="achUnlockCloseBtn">
          Круто! 🎉
        </button>
      </div>
    `;

    document.body.appendChild(overlay);
    playAchievementFanfare();

    const closeOverlay = () => {
      if (achOverlayHideTimer) {
        clearTimeout(achOverlayHideTimer);
        achOverlayHideTimer = null;
      }
      overlay.classList.add("closing");
      setTimeout(() => overlay.remove(), 260);
    };

    document.getElementById("achUnlockCloseBtn")?.addEventListener("click", closeOverlay);
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) closeOverlay();
    });

    achOverlayHideTimer = setTimeout(closeOverlay, 6200);
  }

  window.onAchievementsUnlocked = showAchievementUnlockAnimation;

  async function bootstrap() {
    initTheme();
    initPwaAndOffline();
    bindGlobalEvents();
    await Promise.all([
      refreshSummaries(),
      window.ExamStats ? window.ExamStats.fetchStats() : Promise.resolve()
    ]);
    updateStudentHeaderPill();
    updateReportsNotifDot();

    // Если открыта прямая ссылка на Kahoot-комнату (?pin=4829) — сразу заходим в неё!
    const urlParams = new URLSearchParams(location.search);
    const joinPin = (urlParams.get("pin") || "").trim();
    if (joinPin && window.KahootBattle) {
      state.mode = "kahoot";
      render();
      await window.KahootBattle.joinByPin(joinPin, document.getElementById("appRoot"), showToast);
    } else {
      render();
    }

    openStudentWelcomeModalIfNeeded();
  }

  document.addEventListener("DOMContentLoaded", bootstrap);
})();
