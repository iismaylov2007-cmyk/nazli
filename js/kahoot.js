/**
 * ExamPrep БЛИЦ-Арена:
 * Авторский соревновательный режим в реальном времени по 4-значному коду комнаты:
 * - Лобби ожидания одногруппников и прямая ссылка приглашения
 * - Сбалансированная шкала: 100 базовых очков + до 50 за скорость + до 45 за комбо-серию 🔥
 * - Полная поддержка переносов строк (Enter) и математических формул Microsoft Word
 * - Промежуточный разбор и таблица лидеров после каждого раунда + финальный пьедестал
 */

(function (global) {
  "use strict";

  const LETTERS = ["A", "B", "C", "D", "E"];

  let activeRoom = null;
  let serverTimeOffsetMs = 0;
  let pollIntervalId = null;
  let timerTickId = null;
  let currentContainer = null;
  let recordedWinForPin = null;
  let submittingAnswer = false;

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  /**
   * Рендерит текст вопроса или ответа в БЛИЦЕ с сохранением всех переносов строк (Enter)
   * и математических формул в стиле Word.
   */
  function renderBlitzRich(htmlVal, plainVal) {
    if (global.RichEditor && typeof global.RichEditor.toDisplayHtml === "function") {
      // Если в htmlVal нет переносов, а в plainVal они есть — проверяем, чтобы Enter не терялся
      if (htmlVal && htmlVal.trim()) {
        return global.RichEditor.toDisplayHtml(htmlVal, plainVal);
      }
      return global.RichEditor.toDisplayHtml("", plainVal || "");
    }
    return escapeHtml(plainVal || "").replace(/\r?\n/g, "<br>");
  }

  /**
   * Убирает тяжёлые base64-картинки из HTML перед отправкой комнаты в облачный Gist,
   * но полностью сохраняет переносы строк (<br>, <p>, <div>) и формулы Word (.math-*).
   */
  function stripHeavyBase64Images(htmlStr) {
    if (!htmlStr || typeof htmlStr !== "string") return "";
    return htmlStr.replace(/<img\b[^>]*>/gi, "").trim();
  }

  function shuffleArray(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function stopTimers() {
    if (pollIntervalId) {
      clearInterval(pollIntervalId);
      pollIntervalId = null;
    }
    if (timerTickId) {
      clearInterval(timerTickId);
      timerTickId = null;
    }
  }

  function leaveRoom() {
    stopTimers();
    activeRoom = null;
    submittingAnswer = false;
    if (window.history && location.search.includes("pin=")) {
      window.history.replaceState({}, "", location.pathname);
    }
  }

  function syncRoomState(resp, onToast) {
    if (!resp || !resp.room) return;
    if (resp.serverNow) {
      serverTimeOffsetMs = resp.serverNow - Date.now();
    }
    const prevStatus = activeRoom?.status;
    const prevQ = activeRoom?.currentQ;
    const prevPlayerCount = activeRoom ? Object.keys(activeRoom.players || {}).length : 0;

    activeRoom = resp.room;

    const nextPlayerCount = Object.keys(activeRoom.players || {}).length;
    const myId = global.ExamStats.getMyProfile().studentId;
    const prevAnswered =
      activeRoom.status === "question"
        ? Object.values(activeRoom.players || {}).filter((p) => p.answers?.[activeRoom.currentQ]).length
        : 0;

    if (
      currentContainer &&
      (prevStatus !== activeRoom.status ||
        prevQ !== activeRoom.currentQ ||
        prevPlayerCount !== nextPlayerCount ||
        activeRoom.status === "lobby" ||
        activeRoom.status === "scoreboard")
    ) {
      renderActiveRoom(currentContainer, onToast);
    } else if (currentContainer && activeRoom.status === "question") {
      const answeredEl = document.getElementById("kahootAnsweredCounter");
      if (answeredEl) {
        answeredEl.textContent = `👥 Ответили: ${prevAnswered} / ${nextPlayerCount}`;
      }
    }

    // Фиксируем завершённый матч БЛИЦ в статистике и проверяем ачивки
    if (activeRoom.status === "finished" && recordedWinForPin !== activeRoom.pin) {
      recordedWinForPin = activeRoom.pin;
      const sorted = getSortedPlayers(activeRoom);
      const me = activeRoom.players?.[myId];
      if (me && sorted.length > 0) {
        const isWinner = sorted[0].id === myId && me.score > 0;
        const correctCnt = Object.values(me.answers || {}).filter((a) => a.correct).length;
        const totalQs = activeRoom.questions.length;
        global.ExamStats.recordAttempt({
          testId: activeRoom.testId,
          subject: activeRoom.subject,
          testType: "closed",
          modeLabel: `⚡ БЛИЦ #${activeRoom.pin} (${me.score} очк.)`,
          isKahootWin: isWinner,
          isBlitzMatch: true,
          score: correctCnt,
          maxScore: totalQs,
          correctCount: correctCnt,
          totalQuestions: totalQs
        }).catch(() => {});
      }
    }
  }

  function startRoomPolling(onToast) {
    stopTimers();
    if (!activeRoom) return;

    pollIntervalId = setInterval(async () => {
      if (!activeRoom || !currentContainer || !document.body.contains(currentContainer)) {
        stopTimers();
        return;
      }
      if (activeRoom.status === "finished") {
        stopTimers();
        return;
      }
      try {
        const resp = await global.ExamStats.kahootPollRoom(activeRoom.pin);
        if (resp && resp.room) {
          syncRoomState(resp, onToast);
        }
      } catch (_) {}
    }, 1700);

    timerTickId = setInterval(() => {
      if (!activeRoom || activeRoom.status !== "question") return;
      const bar = document.getElementById("kahootTimerBarFill");
      const numEl = document.getElementById("kahootTimerSecLeft");
      if (!bar && !numEl) return;

      const limitMs = (Number(activeRoom.timePerQ) || 20) * 1000;
      const nowServer = Date.now() + serverTimeOffsetMs;
      const elapsed = Math.max(0, nowServer - (activeRoom.questionStartedAt || nowServer));
      const leftMs = Math.max(0, limitMs - elapsed);
      const pct = Math.max(0, Math.min(100, (leftMs / limitMs) * 100));
      const secLeft = Math.ceil(leftMs / 1000);

      if (bar) bar.style.width = `${pct}%`;
      if (numEl) {
        numEl.textContent = `⏱ ${secLeft} с`;
        numEl.classList.toggle("urgent", secLeft <= 5);
      }
    }, 100);
  }

  function getSortedPlayers(room) {
    return Object.values(room?.players || {}).sort(
      (a, b) => (b.score || 0) - (a.score || 0) || (a.name || "").localeCompare(b.name || "", "ru")
    );
  }

  // ==================== РЕНДЕР ХАБА БЛИЦ-АРЕНЫ ====================

  function renderKahootRoot(container, closedSummaries, preselectTestId, onToast) {
    currentContainer = container;

    if (activeRoom) {
      renderActiveRoom(container, onToast);
      startRoomPolling(onToast);
      return;
    }

    stopTimers();

    container.innerHTML = `
      <div class="blitz-hero-banner">
        <div class="blitz-hero-badge">⚡ EXAMPREP PULSE ARENA</div>
        <h1 class="blitz-hero-title">БЛИЦ-Арена группы</h1>
        <p class="blitz-hero-sub">
          Синхронные интеллектуальные матчи на время: <strong>100 очков</strong> за верный ответ, до <strong>+50</strong> за реакцию и до <strong>+45</strong> за комбо-серию без ошибок.
        </p>
      </div>

      <div class="plaque-grid">
        <!-- Вход по коду -->
        <div class="card blitz-hub-card">
          <div class="blitz-hub-icon">🎯</div>
          <h2 style="margin-bottom: 6px;">Подключиться к матчу</h2>
          <p class="muted-text" style="margin-bottom: 16px;">
            Введите 4-значный код арены, который отправил создатель матча в чат группы:
          </p>
          <form id="kahootJoinForm" class="blitz-join-row">
            <input
              type="text"
              id="kahootPinInput"
              class="input-control blitz-pin-input"
              placeholder="0000"
              maxlength="6"
              inputmode="numeric"
              required
            />
            <button type="submit" class="btn btn-primary btn-lg" id="kahootJoinBtn">
              Подключиться →
            </button>
          </form>
        </div>

        <!-- Создание новой арены -->
        <div class="card blitz-hub-card">
          <div class="blitz-hub-icon">⚡</div>
          <h2 style="margin-bottom: 6px;">Открыть новую арену</h2>
          <p class="muted-text" style="margin-bottom: 16px;">
            Выберите дисциплину и настройте темп раундов (подходит как для игры всей группой, так и для соло-спринта):
          </p>

          ${
            closedSummaries.length === 0
              ? `<p class="muted-text">Сначала добавьте хотя бы один закрытый тест в режиме создателя.</p>`
              : `
                <form id="kahootCreateForm">
                  <div class="form-group">
                    <label class="form-label">Дисциплина</label>
                    <select id="kahootTestSelect" class="select-control">
                      ${closedSummaries
                        .map(
                          (t) =>
                            `<option value="${escapeHtml(t.id)}" ${t.id === preselectTestId ? "selected" : ""}>${escapeHtml(t.subject)} (${t.questionCount} вопр.)</option>`
                        )
                        .join("")}
                    </select>
                  </div>

                  <div class="form-grid">
                    <div class="form-group">
                      <label class="form-label">Дистанция матча</label>
                      <select id="kahootCountSelect" class="select-control">
                        <option value="10">10 раундов (спринт)</option>
                        <option value="15" selected>15 раундов (стандарт)</option>
                        <option value="20">20 раундов</option>
                        <option value="30">30 раундов (марафон)</option>
                      </select>
                    </div>

                    <div class="form-group">
                      <label class="form-label">Время на раунд</label>
                      <select id="kahootTimeSelect" class="select-control">
                        <option value="12">12 сек (молниеносно)</option>
                        <option value="20" selected>20 сек (баланс)</option>
                        <option value="30">30 сек (вдумчиво)</option>
                        <option value="45">45 сек (задачи и формулы)</option>
                      </select>
                    </div>
                  </div>

                  <button type="submit" class="btn btn-open btn-lg" id="kahootCreateBtn" style="width:100%;">
                    ⚡ Запустить арену БЛИЦ
                  </button>
                </form>
              `
          }
        </div>
      </div>
    `;

    document.getElementById("kahootJoinForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const pin = (document.getElementById("kahootPinInput")?.value || "").trim();
      if (!pin) return;
      await joinByPin(pin, container, onToast);
    });

    document.getElementById("kahootCreateForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const testId = document.getElementById("kahootTestSelect")?.value;
      const qCount = parseInt(document.getElementById("kahootCountSelect")?.value || "15", 10);
      const timePerQ = parseInt(document.getElementById("kahootTimeSelect")?.value || "20", 10);
      const btn = document.getElementById("kahootCreateBtn");
      if (!testId) return;

      try {
        if (btn) btn.disabled = true;
        const fullTest = await global.ExamStorage.getFullTest(testId);
        if (!fullTest || !fullTest.questions?.length) {
          throw new Error("Не удалось загрузить вопросы выбранного предмета.");
        }

        const picked = shuffleArray(fullTest.questions)
          .slice(0, Math.min(qCount, fullTest.questions.length))
          .map((q) => {
            const paired = (q.options || []).map((optTxt, oIdx) => ({
              text: optTxt,
              html: stripHeavyBase64Images(q.optionsHtml?.[oIdx] || ""),
              isCorrect: oIdx === (q.correctIndex >= 0 ? q.correctIndex : 0)
            }));
            const mixed = shuffleArray(paired);
            return {
              number: q.number,
              text: q.text || "",
              textHtml: stripHeavyBase64Images(q.textHtml || ""),
              options: mixed.map((m) => m.text),
              optionsHtml: mixed.map((m) => m.html),
              correctIndex: Math.max(0, mixed.findIndex((m) => m.isCorrect))
            };
          });

        const resp = await global.ExamStats.kahootCreateRoom({
          testId: fullTest.id,
          subject: fullTest.subject,
          timePerQ,
          questions: picked
        });
        syncRoomState(resp, onToast);
        renderActiveRoom(container, onToast);
        startRoomPolling(onToast);
      } catch (err) {
        if (onToast) onToast(err.message || "Ошибка создания комнаты", "error");
      } finally {
        if (btn) btn.disabled = false;
      }
    });
  }

  async function joinByPin(pin, container, onToast) {
    try {
      const resp = await global.ExamStats.kahootJoinRoom(pin);
      syncRoomState(resp, onToast);
      if (container) {
        renderActiveRoom(container, onToast);
        startRoomPolling(onToast);
      }
    } catch (err) {
      if (onToast) onToast(err.message || "Не удалось войти в комнату", "error");
    }
  }

  // ==================== РЕНДЕР АКТИВНОЙ АРЕНЫ (ЛОББИ / РАУНД / ИТОГИ РАУНДА / ПЬЕДЕСТАЛ) ====================

  function renderActiveRoom(container, onToast) {
    if (!activeRoom) return;
    const r = activeRoom;
    const myId = global.ExamStats.getMyProfile().studentId;
    const isHost = r.hostId === myId;
    const players = getSortedPlayers(r);
    const me = r.players?.[myId];

    // 1. ЭКРАН ЛОББИ
    if (r.status === "lobby") {
      const shareUrl = `${location.origin}${location.pathname}?pin=${encodeURIComponent(r.pin)}`;
      container.innerHTML = `
        <div class="card blitz-lobby-card">
          <div class="blitz-lobby-top">
            <button type="button" class="btn btn-secondary btn-sm" id="kahootLeaveBtn">← Покинуть арену</button>
            <span class="badge badge-open">${escapeHtml(r.subject)} • ${r.questions.length} раундов • ${r.timePerQ} сек</span>
          </div>

          <div class="blitz-code-caption">КОД ПОДКЛЮЧЕНИЯ К АРЕНЕ</div>
          <div class="blitz-code-display">${escapeHtml(r.pin)}</div>

          <div style="display:flex; justify-content:center; gap:10px; flex-wrap:wrap; margin-bottom:24px;">
            <button type="button" class="btn btn-secondary btn-sm" id="kahootCopyPinBtn" data-pin="${escapeHtml(r.pin)}">
              🔢 Скопировать код
            </button>
            <button type="button" class="btn btn-secondary btn-sm" id="kahootCopyLinkBtn" data-link="${escapeHtml(shareUrl)}">
              🔗 Скопировать ссылку-приглашение
            </button>
          </div>

          <div class="blitz-roster-box">
            <div class="blitz-roster-title">Участники на арене (${players.length})</div>
            <div class="blitz-roster-list">
              ${players
                .map(
                  (p) => `
                  <div class="blitz-participant-pill ${p.id === myId ? "me" : ""}">
                    <span class="blitz-participant-dot"></span>
                    <span>${escapeHtml(p.name)}</span>
                    ${p.id === r.hostId ? `<span class="blitz-host-tag">ведущий</span>` : ""}
                  </div>
                `
                )
                .join("")}
            </div>
          </div>

          ${
            isHost
              ? `<button type="button" class="btn btn-primary btn-lg" id="kahootStartMatchBtn" style="min-width:240px;">
                  ⚡ Начать матч (${players.length} уч.)
                </button>`
              : `<div class="muted-text" style="font-weight:600;">⏳ Ожидаем старта матча от ведущего (${escapeHtml(r.hostName)})...</div>`
          }
        </div>
      `;

      bindCommonRoomButtons(container, onToast);
      document.getElementById("kahootCopyPinBtn")?.addEventListener("click", (e) => {
        const pin = e.currentTarget.getAttribute("data-pin");
        navigator.clipboard?.writeText(pin);
        if (onToast) onToast(`Код арены ${pin} скопирован!`, "success");
      });
      document.getElementById("kahootCopyLinkBtn")?.addEventListener("click", (e) => {
        const link = e.currentTarget.getAttribute("data-link");
        navigator.clipboard?.writeText(link);
        if (onToast) onToast("Ссылка-приглашение на БЛИЦ скопирована!", "success");
      });
      return;
    }

    // 2. ЭКРАН РАУНДА НА ВРЕМЯ
    if (r.status === "question") {
      const qIdx = r.currentQ;
      const q = r.questions[qIdx];
      const myAns = me?.answers?.[qIdx];
      const answeredCount = players.filter((p) => Boolean(p.answers?.[qIdx])).length;

      const limitMs = (Number(r.timePerQ) || 20) * 1000;
      const nowServer = Date.now() + serverTimeOffsetMs;
      const leftMs = Math.max(0, limitMs - Math.max(0, nowServer - (r.questionStartedAt || nowServer)));
      const pct = Math.max(0, Math.min(100, (leftMs / limitMs) * 100));
      const secLeft = Math.ceil(leftMs / 1000);

      container.innerHTML = `
        <div class="blitz-arena-shell">
          <div class="blitz-arena-topbar">
            <div class="blitz-topbar-left">
              <span class="blitz-round-chip">РАУНД ${qIdx + 1} / ${r.questions.length}</span>
              <span class="blitz-meta-chip" id="kahootAnsweredCounter">👥 Ответили: ${answeredCount} / ${players.length}</span>
              <span class="blitz-meta-chip">⚡ Ваши очки: ${me?.score || 0}</span>
            </div>
            <div class="blitz-topbar-right">
              <span class="blitz-countdown-badge ${secLeft <= 5 ? "urgent" : ""}" id="kahootTimerSecLeft">⏱ ${secLeft} с</span>
              ${
                isHost
                  ? `<button type="button" class="btn btn-secondary btn-sm" id="kahootSkipToScoreBtn">Завершить раунд →</button>`
                  : ""
              }
            </div>
          </div>

          <div class="blitz-laser-track">
            <div class="blitz-laser-fill" id="kahootTimerBarFill" style="width:${pct}%;"></div>
          </div>

          <div class="blitz-question-stage rich-content-display">${renderBlitzRich(q?.textHtml, q?.text)}</div>

          ${
            myAns
              ? `
                <div class="blitz-locked-capsule">
                  <div class="blitz-locked-icon">⚡</div>
                  <div>
                    <div class="blitz-locked-title">Ответ ${LETTERS[myAns.optIdx] || ""} зафиксирован!</div>
                    <div class="muted-text" style="font-size:0.9rem;">Ждём ответов остальных участников или завершения таймера раунда...</div>
                  </div>
                </div>
              `
              : `
                <div class="blitz-choices-grid">
                  ${(q?.options || [])
                    .map(
                      (optText, oIdx) => `
                      <button
                        type="button"
                        class="blitz-choice-card js-kahoot-pick"
                        data-oidx="${oIdx}"
                      >
                        <span class="blitz-keycap">${LETTERS[oIdx] || oIdx + 1}</span>
                        <span class="blitz-choice-body rich-content-display">${renderBlitzRich(
                          q?.optionsHtml?.[oIdx],
                          optText
                        )}</span>
                      </button>
                    `
                    )
                    .join("")}
                </div>
              `
          }
        </div>
      `;

      document.getElementById("kahootSkipToScoreBtn")?.addEventListener("click", async () => {
        const resp = await global.ExamStats.kahootAdvanceRoom(r.pin);
        syncRoomState(resp, onToast);
      });

      container.querySelectorAll(".js-kahoot-pick").forEach((btn) => {
        btn.addEventListener("click", async () => {
          if (submittingAnswer) return;
          submittingAnswer = true;
          const oIdx = parseInt(btn.getAttribute("data-oidx"), 10);
          try {
            const resp = await global.ExamStats.kahootSubmitAnswer(r.pin, qIdx, oIdx);
            syncRoomState(resp, onToast);
            renderActiveRoom(container, onToast);
          } catch (err) {
            if (onToast) onToast(err.message || "Ошибка отправки ответа", "error");
          } finally {
            submittingAnswer = false;
          }
        });
      });
      return;
    }

    // 3. ПРОМЕЖУТОЧНЫЕ ИТОГИ РАУНДА И ТАБЛИЦА ОЧКОВ
    if (r.status === "scoreboard") {
      const qIdx = r.currentQ;
      const q = r.questions[qIdx];
      const myAns = me?.answers?.[qIdx];
      const rightIdx = q?.correctIndex ?? 0;
      const rightText = q?.options?.[rightIdx] || "";
      const rightHtml = q?.optionsHtml?.[rightIdx] || "";
      const isLastQuestion = qIdx + 1 >= r.questions.length;

      container.innerHTML = `
        <div class="card blitz-round-summary-card">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:14px;">
            <span class="badge badge-open">Разбор раунда ${qIdx + 1} из ${r.questions.length}</span>
            <button type="button" class="btn btn-secondary btn-sm" id="kahootLeaveBtn">Покинуть арену</button>
          </div>

          <div class="blitz-verdict-banner ${myAns?.correct ? "is-correct" : "is-wrong"}">
            <div class="blitz-verdict-score">
              ${
                myAns?.correct
                  ? `✅ Точно в цель! +${myAns.points} очк.`
                  : myAns
                  ? `❌ Мимо (+0 очк.)`
                  : `⏰ Время истекло (+0 очк.)`
              }
            </div>
            ${
              (me?.streak || 0) >= 2 && myAns?.correct
                ? `<div class="blitz-combo-pill">🔥 Комбо-серия: ${me.streak} подряд!</div>`
                : ""
            }
            <div class="blitz-right-answer-line">
              <span class="muted-text">Верный вариант:</span>
              <span class="blitz-keycap sm">${LETTERS[rightIdx] || "A"}</span>
              <span class="rich-content-display" style="display:inline;">${renderBlitzRich(rightHtml, rightText)}</span>
            </div>
          </div>

          <h3 style="margin: 16px 0 10px;">📊 Положение участников после ${qIdx + 1}-го раунда</h3>
          <div class="stats-table-wrap">
            <table class="stats-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Участник</th>
                  <th>Раунд</th>
                  <th>Комбо</th>
                  <th>Сумма очков</th>
                </tr>
              </thead>
              <tbody>
                ${players
                  .map((p, idx) => {
                    const pAns = p.answers?.[qIdx];
                    return `
                      <tr class="${p.id === myId ? "stats-me-row" : ""}">
                        <td><span class="rank-medal">${idx === 0 ? "🥇" : idx === 1 ? "🥈" : idx === 2 ? "🥉" : idx + 1}</span></td>
                        <td><strong>${escapeHtml(p.name)}</strong> ${p.id === myId ? `<span class="badge badge-closed">Вы</span>` : ""}</td>
                        <td style="color:${pAns?.correct ? "var(--success)" : "var(--text-muted)"}; font-weight:700;">
                          ${pAns?.correct ? `+${pAns.points}` : "+0"}
                        </td>
                        <td>${(p.streak || 0) >= 2 ? `🔥 ×${p.streak}` : "—"}</td>
                        <td><strong style="font-size:1.05rem;">${p.score || 0}</strong></td>
                      </tr>
                    `;
                  })
                  .join("")}
              </tbody>
            </table>
          </div>

          <div style="display:flex; justify-content:flex-end; margin-top:18px;">
            ${
              isHost
                ? `<button type="button" class="btn btn-primary btn-lg" id="kahootNextQuestionBtn">
                    ${isLastQuestion ? "🏆 Открыть финальный пьедестал" : "Следующий раунд →"}
                  </button>`
                : `<span class="muted-text" style="font-weight:600;">⏳ Ждём запуска следующего раунда от ведущего...</span>`
            }
          </div>
        </div>
      `;

      bindCommonRoomButtons(container, onToast);
      return;
    }

    // 4. ФИНАЛЬНЫЙ ПЬЕДЕСТАЛ АРЕНЫ
    if (r.status === "finished") {
      container.innerHTML = `
        <div class="card blitz-finish-card">
          <div class="blitz-finish-crown">🏆</div>
          <h1 class="page-title">Итоги БЛИЦ-Арены</h1>
          <p class="page-desc" style="margin-bottom:22px;">Дисциплина: <strong>${escapeHtml(r.subject)}</strong> • Дистанция: ${r.questions.length} раундов</p>

          <div class="blitz-podium-grid">
            ${players
              .slice(0, 3)
              .map((p, idx) => {
                const medals = ["🥇 1 место", "🥈 2 место", "🥉 3 место"];
                const correctCnt = Object.values(p.answers || {}).filter((a) => a.correct).length;
                return `
                  <div class="blitz-podium-card place-${idx + 1}">
                    <div class="blitz-podium-rank">${medals[idx]}</div>
                    <div class="blitz-podium-name">${escapeHtml(p.name)}</div>
                    <div class="blitz-podium-pts">${p.score} <span>очк.</span></div>
                    <div class="muted-text" style="font-size:0.82rem;">Точных ответов: ${correctCnt} из ${r.questions.length}</div>
                  </div>
                `;
              })
              .join("")}
          </div>

          ${
            players.length > 3
              ? `<div class="stats-table-wrap" style="margin-top:20px; text-align:left;">
                  <table class="stats-table">
                    <thead><tr><th>Место</th><th>Участник</th><th>Очки</th></tr></thead>
                    <tbody>
                      ${players
                        .slice(3)
                        .map(
                          (p, idx) =>
                            `<tr><td>${idx + 4}</td><td><strong>${escapeHtml(p.name)}</strong></td><td><strong>${p.score}</strong></td></tr>`
                        )
                        .join("")}
                    </tbody>
                  </table>
                </div>`
              : ""
          }

          <div style="margin-top: 24px;">
            <button type="button" class="btn btn-primary btn-lg" id="kahootLeaveBtn">
              ⚡ Новая игра в БЛИЦ
            </button>
          </div>
        </div>
      `;

      bindCommonRoomButtons(container, onToast);
    }
  }

  function bindCommonRoomButtons(container, onToast) {
    document.getElementById("kahootLeaveBtn")?.addEventListener("click", () => {
      leaveRoom();
      if (typeof global.onKahootExitToMenu === "function") {
        global.onKahootExitToMenu();
      }
    });

    const advBtn =
      document.getElementById("kahootStartMatchBtn") ||
      document.getElementById("kahootNextQuestionBtn");
    advBtn?.addEventListener("click", async () => {
      if (!activeRoom) return;
      advBtn.disabled = true;
      try {
        const resp = await global.ExamStats.kahootAdvanceRoom(activeRoom.pin);
        syncRoomState(resp, onToast);
        renderActiveRoom(container, onToast);
      } catch (err) {
        if (onToast) onToast(err.message || "Ошибка переключения раунда", "error");
      } finally {
        advBtn.disabled = false;
      }
    });
  }

  global.KahootBattle = {
    renderKahootRoot,
    joinByPin,
    leaveRoom,
    hasActiveRoom: () => Boolean(activeRoom)
  };
})(window);
