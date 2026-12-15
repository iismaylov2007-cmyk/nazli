/**
 * Модуль проверки открытых экзаменационных билетов и вопросов с помощью ИИ (gemini-3.5-flash-lite).
 * Поддерживает проверку как текстовых ответов (включая математические символы и формулы),
 * так и вставленных студентом фотографий рукописных решений, схем и графиков!
 */

(function (global) {
  "use strict";

  const DEFAULT_API_KEY = "";
  const DEFAULT_MODEL = "gemini-3.5-flash-lite";
  const MAX_TOTAL_IMAGE_CHARS = 3500000; // Защита от лимита 4.5MB на Vercel Serverless

  const DEFAULT_SYSTEM_INSTRUCTION = `Ты — строгий экзаменатор университета.

Я буду записывать ответы на экзаменационные билеты.

Твои обязанности:

1. Внимательно читать мой ответ до конца.
2. Проверять фактическую правильность написанного.
3. Отмечать пропущенные важные определения, даты, имена и термины.
4. Не требовать дословного воспроизведения эталонного ответа, если смысл передан правильно.
5. Не засчитывать неправильные утверждения только потому, что остальная часть ответа верна.
6. После завершения ответа выставлять оценку от 0 до 10.
7. Объяснять, что именно я упустил и что нужно исправить.

Будь строгим и объективным. Не завышай оценки ради поддержки.`;

  const FALLBACK_MODELS = [
    "gemini-3.5-flash-lite",
    "gemini-3.5-flash-lite-preview",
    "gemini-3.1-flash-lite",
    "gemini-3.1-flash-lite-preview",
    "gemini-2.5-flash-lite"
  ];

  function parseDataUrl(dataUrl) {
    if (!dataUrl || typeof dataUrl !== "string") return null;
    const m = dataUrl.match(/^data:([^;]+);base64,(.+)$/s);
    if (!m) return null;
    return { mimeType: m[1], data: m[2].replace(/\s+/g, "") };
  }

  function dedupeImages(list) {
    const out = [];
    const seen = new Set();
    for (const src of list || []) {
      if (!src || typeof src !== "string") continue;
      const sig = `${src.length}:${src.slice(0, 80)}:${src.slice(-40)}`;
      if (!seen.has(sig)) {
        seen.add(sig);
        out.push(src);
      }
    }
    return out;
  }

  function appendDirectImages(parts, urls, label) {
    if (!Array.isArray(urls) || !urls.length) return;
    const parsed = urls.map(parseDataUrl).filter(Boolean);
    if (!parsed.length) return;
    parts.push({ text: `\n[${label} — изображений: ${parsed.length}]\n` });
    for (const img of parsed) {
      parts.push({ inlineData: img });
    }
  }

  function buildDirectPayload(items, systemInstruction) {
    const parts = [
      {
        text:
          "Проверь ответы студента на экзаменационные вопросы ниже строго по твоей инструкции.\n" +
          "Студент может приложить фото нарисованной схемы, графика или рукописного математического решения — обязательно внимательно проверь все прикреплённые студентом изображения!\n" +
          "Верни ответ СТРОГО в формате JSON объекта со структурой:\n" +
          '{\n' +
          '  "results": [\n' +
          '    {\n' +
          '      "index": <число index из вопроса>,\n' +
          '      "score": <оценка от 0 до maxPoints>,\n' +
          '      "verdict": "<краткий вердикт в 3-7 слов>",\n' +
          '      "correctPoints": "<что в ответе студента раскрыто верно по смыслу>",\n' +
          '      "missedDetails": "<какие важные определения, формулы, даты, имена, факты и термины упущены>",\n' +
          '      "errorsToFix": "<фактические или математические ошибки/неточности и что конкретно нужно исправить и подучить>",\n' +
          '      "detailedFeedback": "<объективное итоговое объяснение оценки от лица строгого экзаменатора>"\n' +
          '    }\n' +
          '  ],\n' +
          '  "overallSummary": "<общее резюме экзаменатора по всей работе и рекомендации для подготовки>"\n' +
          '}\n' +
          "Пиши все поля на русском языке. Не завышай оценки."
      }
    ];

    for (const item of items) {
      const maxPts = Number(item.maxPoints) || 10;
      const refText =
        item.referenceAnswer && item.referenceAnswer.trim()
          ? item.referenceAnswer.trim()
          : "(Эталонный ответ в документе отсутствует — проверяй по строгим академическим знаниям университетского курса)";

      parts.push({
        text:
          `\n=== ВОПРОС (index: ${item.index}, Номер: ${item.questionNumber || item.index + 1}, Максимум баллов: ${maxPts}) ===\n` +
          `Формулировка вопроса:\n${item.question || ""}\n`
      });
      appendDirectImages(parts, item.questionImages, "Изображение к условию вопроса");

      parts.push({
        text: `\nЭталонный ответ:\n${refText}\n`
      });
      appendDirectImages(parts, item.referenceImages, "Изображение из эталонного ответа");

      const stText =
        item.studentAnswer && item.studentAnswer.trim()
          ? item.studentAnswer.trim()
          : "(Студент отправил свой ответ на фото/схеме ниже)";
      parts.push({
        text: `\nОтвет СТУДЕНТА:\n${stText}\n`
      });
      appendDirectImages(parts, item.studentImages, "ФОТО / СХЕМА ОТВЕТА СТУДЕНТА");
    }

    return {
      systemInstruction: {
        parts: [{ text: (systemInstruction && systemInstruction.trim()) || DEFAULT_SYSTEM_INSTRUCTION }]
      },
      contents: [{ role: "user", parts }],
      generationConfig: {
        temperature: 0.15,
        responseMimeType: "application/json"
      }
    };
  }

  function extractJsonText(rawData) {
    const parts = rawData?.candidates?.[0]?.content?.parts || [];
    let txt = "";
    for (const p of parts) {
      if (typeof p.text === "string" && !p.thought) txt += p.text;
    }
    if (!txt && parts[0]?.text) txt = parts[0].text;
    txt = txt.trim();
    const m = txt.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (m) txt = m[1].trim();
    return JSON.parse(txt);
  }

  async function callDirectBrowserFallback(items, config) {
    const apiKey = (config.apiKey && config.apiKey.trim()) || DEFAULT_API_KEY;
    if (!apiKey) {
      throw new Error("Укажите API-ключ Gemini в настройках Vercel (GEMINI_API_KEY) или в Режиме создателя → Настройки ИИ.");
    }
    const requestedModel = (config.model && config.model.trim()) || DEFAULT_MODEL;
    const models = [requestedModel, ...FALLBACK_MODELS.filter((m) => m !== requestedModel)];
    const payloadStr = JSON.stringify(buildDirectPayload(items, config.systemInstruction));

    let lastErr = null;
    for (const model of models) {
      const baseUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

      try {
        const resp = await fetch(baseUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: payloadStr
        });

        const text = await resp.text();
        if (resp.ok) {
          const parsed = extractJsonText(JSON.parse(text));
          return { modelUsed: model, ...parsed };
        }
        if (resp.status === 404 || resp.status === 429) {
          lastErr = new Error(`Модель ${model} недоступна (${resp.status})`);
          continue;
        }
        let msg = text;
        try {
          msg = JSON.parse(text)?.error?.message || text;
        } catch (_) {}
        throw new Error(`Ошибка API (${resp.status}): ${msg}`);
      } catch (err) {
        lastErr = err;
        break;
      }
    }
    throw lastErr || new Error("Не удалось получить ответ от ИИ.");
  }

  async function gradeExamAnswers(submissions) {
    const customApiKey = await global.ExamStorage.getSetting("ai_api_key", DEFAULT_API_KEY);
    const customModel = await global.ExamStorage.getSetting("ai_model", DEFAULT_MODEL);
    const customInstruction = await global.ExamStorage.getSetting(
      "ai_system_instruction",
      DEFAULT_SYSTEM_INSTRUCTION
    );

    const nonEmptyItems = [];
    const resultsByIndex = new Map();
    let usedImageBudget = 0;

    const takeWithinBudget = (imgs) => {
      const accepted = [];
      for (const src of imgs) {
        if (usedImageBudget + src.length <= MAX_TOTAL_IMAGE_CHARS) {
          accepted.push(src);
          usedImageBudget += src.length;
        }
      }
      return accepted;
    };

    submissions.forEach((sub, idx) => {
      const maxPts = Number(sub.maxPoints) || 10;

      // Извлекаем текст и вставленные картинки из Rich HTML ответа студента
      const parsedStudent = global.RichEditor
        ? global.RichEditor.extractTextAndImagesFromHtml(sub.studentAnswerHtml || "")
        : { text: sub.studentAnswer || "", images: [] };

      const ansText = (parsedStudent.text || sub.studentAnswer || "").trim();
      const studentImgs = dedupeImages([
        ...(parsedStudent.images || []),
        ...(sub.studentImages || [])
      ]);

      // Если нет НИ текста, НИ вставленной студентом картинки/схемы — тогда 0 баллов без расхода токенов
      if (!ansText && studentImgs.length === 0) {
        resultsByIndex.set(idx, {
          index: idx,
          score: 0,
          maxPoints: maxPts,
          verdict: "Ответ не дан",
          correctPoints: "Поле ответа оставлено пустым.",
          missedDetails: "Пропущен весь материал по вопросу: ключевые определения, формулы, факты и термины.",
          errorsToFix: "Внимательно изучите эталонный ответ ниже и попробуйте сдать вопрос повторно.",
          detailedFeedback: "Ответ отсутствует (нет ни текста, ни прикреплённой схемы/решения), поэтому выставляется 0 баллов."
        });
      } else {
        const parsedQ = global.RichEditor
          ? global.RichEditor.extractTextAndImagesFromHtml(sub.questionHtml || "")
          : { text: sub.question || "", images: [] };
        const parsedRef = global.RichEditor
          ? global.RichEditor.extractTextAndImagesFromHtml(sub.referenceAnswerHtml || "")
          : { text: sub.referenceAnswer || "", images: [] };

        const qImgs = dedupeImages([...(sub.images || []), ...(parsedQ.images || [])]);
        const refImgs = dedupeImages(parsedRef.images || []).slice(0, 3);

        // Приоритет бюджета картинок: 1) Фото ответа студента, 2) Картинки условия вопроса, 3) Картинки эталона
        const budgetedStudentImgs = takeWithinBudget(studentImgs);
        const budgetedQuestionImgs = takeWithinBudget(qImgs);
        const budgetedRefImgs = takeWithinBudget(refImgs);

        nonEmptyItems.push({
          index: idx,
          questionNumber: sub.questionNumber || idx + 1,
          question: parsedQ.text || sub.question || "",
          referenceAnswer: parsedRef.text || sub.referenceAnswer || "",
          studentAnswer: ansText,
          questionImages: budgetedQuestionImgs,
          referenceImages: budgetedRefImgs,
          studentImages: budgetedStudentImgs,
          maxPoints: maxPts
        });
      }
    });

    let overallSummary = "Все поля ответов были оставлены пустыми. Изучите эталонные ответы и попробуйте снова.";
    let modelUsed = customModel || DEFAULT_MODEL;

    if (nonEmptyItems.length > 0) {
      let aiResponse = null;
      let shouldFallbackDirect = false;

      try {
        const proxyResp = await fetch("./api/grade", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            apiKey: customApiKey,
            model: customModel,
            systemInstruction: customInstruction,
            items: nonEmptyItems
          })
        });

        if (proxyResp.status === 404 || proxyResp.status === 405) {
          shouldFallbackDirect = true;
        } else {
          const data = await proxyResp.json();
          if (!proxyResp.ok) {
            throw new Error(data?.error || `Ошибка проверки (${proxyResp.status})`);
          }
          aiResponse = data;
        }
      } catch (err) {
        if (err instanceof SyntaxError || location.protocol === "file:") {
          shouldFallbackDirect = true;
        } else if (!shouldFallbackDirect) {
          throw err;
        }
      }

      if (shouldFallbackDirect) {
        aiResponse = await callDirectBrowserFallback(nonEmptyItems, {
          apiKey: customApiKey,
          model: customModel,
          systemInstruction: customInstruction
        });
      }

      if (aiResponse) {
        modelUsed = aiResponse.modelUsed || modelUsed;
        overallSummary = aiResponse.overallSummary || "Проверка завершена.";
        const aiList = Array.isArray(aiResponse.results) ? aiResponse.results : [];

        for (let k = 0; k < nonEmptyItems.length; k++) {
          const reqItem = nonEmptyItems[k];
          const matched =
            aiList.find((r) => Number(r.index) === reqItem.index) || aiList[k] || {};
          const rawScore = Number(matched.score);
          const clampedScore = isNaN(rawScore)
            ? 0
            : Math.min(reqItem.maxPoints, Math.max(0, Math.round(rawScore * 10) / 10));

          resultsByIndex.set(reqItem.index, {
            index: reqItem.index,
            score: clampedScore,
            maxPoints: reqItem.maxPoints,
            verdict: matched.verdict || "Проверено экзаменатором",
            correctPoints: matched.correctPoints || "—",
            missedDetails: matched.missedDetails || "Существенных пропусков не отмечено.",
            errorsToFix: matched.errorsToFix || "Фактических ошибок не обнаружено.",
            detailedFeedback: matched.detailedFeedback || ""
          });
        }
      }
    }

    const orderedResults = submissions.map((sub, idx) => {
      const r = resultsByIndex.get(idx);
      return {
        ...r,
        questionNumber: sub.questionNumber || idx + 1,
        question: sub.question,
        questionHtml: sub.questionHtml || "",
        referenceAnswer: sub.referenceAnswer || "",
        referenceAnswerHtml: sub.referenceAnswerHtml || "",
        studentAnswer: sub.studentAnswer || "",
        studentAnswerHtml: sub.studentAnswerHtml || "",
        images: sub.images || []
      };
    });

    const totalScore = Math.round(orderedResults.reduce((acc, r) => acc + r.score, 0) * 10) / 10;
    const maxTotalScore = orderedResults.reduce((acc, r) => acc + r.maxPoints, 0);

    return {
      modelUsed,
      totalScore,
      maxTotalScore,
      overallSummary,
      results: orderedResults
    };
  }

  async function generateBlitzQuizFromOpenItems(sourceItems, count = 5) {
    const customApiKey = await global.ExamStorage.getSetting("ai_api_key", DEFAULT_API_KEY);
    const customModel = await global.ExamStorage.getSetting("ai_model", DEFAULT_MODEL);

    const cleanedSource = (sourceItems || []).map((it) => ({
      question: it.question || "",
      referenceAnswer: it.referenceAnswer || ""
    }));

    const resp = await fetch("./api/grade", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "generate_blitz",
        apiKey: customApiKey,
        model: customModel,
        count,
        sourceItems: cleanedSource
      })
    });

    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(data?.error || `Не удалось сгенерировать блиц-тест (${resp.status})`);
    }
    const qs = Array.isArray(data.questions) ? data.questions : [];
    if (!qs.length) {
      throw new Error("ИИ не вернул тестовые вопросы для этого билета.");
    }
    return qs.map((q, idx) => ({
      id: `blitz_${idx + 1}`,
      number: idx + 1,
      text: q.text || `Вопрос ${idx + 1}`,
      textHtml: "",
      images: [],
      options: (q.options || []).slice(0, 5),
      optionsHtml: [],
      correctIndex: Math.max(0, Math.min((q.options?.length || 4) - 1, Number(q.correctIndex) || 0))
    }));
  }

  global.AIGrader = {
    DEFAULT_API_KEY,
    DEFAULT_MODEL,
    DEFAULT_SYSTEM_INSTRUCTION,
    gradeExamAnswers,
    generateBlitzQuizFromOpenItems
  };
})(window);
