const DEFAULT_API_KEY = process.env.GEMINI_API_KEY || "";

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
  "gemini-2.5-flash-lite",
  "gemini-2.5-flash"
];

function parseDataUrl(dataUrl) {
  if (!dataUrl || typeof dataUrl !== "string") return null;
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/s);
  if (!match) return null;
  return { mimeType: match[1], data: match[2].replace(/\s+/g, "") };
}

function appendImagesToParts(parts, urls, label) {
  if (!Array.isArray(urls) || urls.length === 0) return;
  const valid = urls.map(parseDataUrl).filter(Boolean);
  if (!valid.length) return;
  parts.push({ text: `\n[${label} — приложено изображений: ${valid.length}]\n` });
  for (const img of valid) {
    parts.push({
      inlineData: {
        mimeType: img.mimeType,
        data: img.data
      }
    });
  }
}

function buildGeminiPayload(items, systemInstruction, includeSchema = true) {
  const parts = [];
  parts.push({
    text:
      "Проверь ответы студента на экзаменационные вопросы ниже строго по твоей инструкции.\n" +
      "Обрати особое внимание: студент может приложить к своему ответу фото нарисованной от руки схемы, графика или рукописного математического решения — обязательно внимательно прочитай и проверь всё содержимое изображений ответа студента (формулы, обозначения, стрелки, вычисления)!\n" +
      "Верни ответ СТРОГО в формате JSON объекта со структурой:\n" +
      '{\n' +
      '  "results": [\n' +
      '    {\n' +
      '      "index": <число index из вопроса>,\n' +
      '      "score": <оценка от 0 до maxPoints>,\n' +
      '      "verdict": "<краткий вердикт в 3-7 слов>",\n' +
      '      "correctPoints": "<что в ответе (и на схеме/фото студента) раскрыто верно по смыслу>",\n' +
      '      "missedDetails": "<какие важные определения, формулы, даты, имена, факты и термины упущены>",\n' +
      '      "errorsToFix": "<фактические или математические ошибки/неточности и что конкретно нужно исправить и подучить>",\n' +
      '      "detailedFeedback": "<объективное итоговое объяснение оценки от лица строгого экзаменатора>"\n' +
      '    }\n' +
      '  ],\n' +
      '  "overallSummary": "<общее резюме экзаменатора по всей работе и рекомендации для подготовки>"\n' +
      '}\n' +
      "Пиши все поля на русском языке. Если ответ поверхностный, содержит ошибки или не раскрывает суть — снижай балл строго и объективно."
  });

  for (const item of items) {
    const maxPts = Number(item.maxPoints) || 10;
    const refText =
      item.referenceAnswer && item.referenceAnswer.trim()
        ? item.referenceAnswer.trim()
        : "(Эталонный ответ в документе отсутствует — проверяй по строгим академическим знаниям университетского курса)";

    const block =
      `\n=== ВОПРОС (index: ${item.index}, Номер: ${item.questionNumber || item.index + 1}, Максимум баллов: ${maxPts}) ===\n` +
      `Формулировка вопроса:\n${item.question || ""}\n`;
    parts.push({ text: block });

    // 1. Картинки самого условия вопроса
    const qImages = Array.isArray(item.questionImages)
      ? item.questionImages
      : Array.isArray(item.images)
      ? item.images
      : [];
    appendImagesToParts(parts, qImages, "Изображение к УСЛОВИЮ вопроса");

    // 2. Эталонный ответ (+ картинки эталона, которые студенту НЕ показывались на экзамене)
    parts.push({
      text: `\nЭталонный ответ преподавателя (ориентир по фактам, формулам, терминам, датам и смыслу):\n${refText}\n`
    });
    appendImagesToParts(
      parts,
      item.referenceImages,
      "Изображение из ЭТАЛОННОГО ОТВЕТА (студенту на экзамене оно НЕ показывалось — он должен знать или воспроизвести/описать его по памяти)"
    );

    // 3. Текст ответа студента + фото/схемы, вставленные самим студентом!
    const studentText =
      item.studentAnswer && item.studentAnswer.trim()
        ? item.studentAnswer.trim()
        : "(Текстовая часть пуста — студент отправил свой ответ в виде прикреплённого фото/схемы ниже)";
    parts.push({
      text: `\nОтвет СТУДЕНТА:\n${studentText}\n`
    });
    appendImagesToParts(
      parts,
      item.studentImages,
      "ФОТО / СХЕМА / РЕШЕНИЕ, ПРИКРЕПЛЁННОЕ СТУДЕНТОМ В ОТВЕТЕ (проверь его!)"
    );
  }

  const generationConfig = {
    temperature: 0.15,
    responseMimeType: "application/json"
  };

  if (includeSchema) {
    generationConfig.responseSchema = {
      type: "OBJECT",
      properties: {
        results: {
          type: "ARRAY",
          items: {
            type: "OBJECT",
            properties: {
              index: { type: "INTEGER" },
              score: { type: "NUMBER" },
              verdict: { type: "STRING" },
              correctPoints: { type: "STRING" },
              missedDetails: { type: "STRING" },
              errorsToFix: { type: "STRING" },
              detailedFeedback: { type: "STRING" }
            },
            required: ["index", "score", "verdict", "missedDetails", "errorsToFix", "detailedFeedback"]
          }
        },
        overallSummary: { type: "STRING" }
      },
      required: ["results", "overallSummary"]
    };
  }

  return {
    systemInstruction: {
      parts: [{ text: (systemInstruction && systemInstruction.trim()) || DEFAULT_SYSTEM_INSTRUCTION }]
    },
    contents: [
      {
        role: "user",
        parts
      }
    ],
    generationConfig
  };
}

function buildBlitzQuizPayload(sourceItems, count = 5, includeSchema = true) {
  const material = sourceItems
    .map(
      (it, idx) =>
        `Билетный вопрос ${idx + 1}: ${it.question || ""}\nКонспект ответа: ${(it.referenceAnswer || "").slice(0, 2200)}`
    )
    .join("\n\n");

  const generationConfig = {
    temperature: 0.3,
    responseMimeType: "application/json"
  };

  if (includeSchema) {
    generationConfig.responseSchema = {
      type: "OBJECT",
      properties: {
        questions: {
          type: "ARRAY",
          items: {
            type: "OBJECT",
            properties: {
              text: { type: "STRING" },
              options: { type: "ARRAY", items: { type: "STRING" } },
              correctIndex: { type: "INTEGER" }
            },
            required: ["text", "options", "correctIndex"]
          }
        }
      },
      required: ["questions"]
    };
  }

  return {
    systemInstruction: {
      parts: [
        {
          text:
            "Ты — университетский преподаватель. Составь качественный закрытый блиц-тест строго по приведённому материалу билета для самопроверки студента."
        }
      ]
    },
    contents: [
      {
        role: "user",
        parts: [
          {
            text:
              `По материалам ниже составь ровно ${count} тестовых вопросов на русском языке.\n` +
              `У каждого вопроса должно быть ровно 4 варианта ответа (массив options из 4 строк БЕЗ букв A/B/C/D в начале) и индекс правильного ответа correctIndex (число от 0 до 3).\n` +
              `Проверяй ключевые определения, даты, формулы, факты и причинно-следственные связи.\n` +
              `ВАЖНО для математики и физики: НЕ пиши программистские знаки !=, <=, >= и * и НЕ пиши alpha/beta латиницей — используй красивые математические символы Unicode (≠, ≤, ≥, →, ⇒, ∞, α, β, γ, λ, π, ·) и аккуратную запись индексов/степеней/дробей (например: \\frac{1}{n!}, \\sum_{n=0}^{+\\infty}, \\lim_{n \\to \\infty}, e^{\\alpha x}, C_{1}, k_{1} ≠ k_{2}).\n` +
              `Верни строго JSON: { "questions": [ { "text": "...", "options": ["...", "...", "...", "..."], "correctIndex": 0 } ] }\n\n` +
              `МАТЕРИАЛ:\n${material}`
          }
        ]
      }
    ],
    generationConfig
  };
}

function extractJsonFromCandidate(data) {
  const parts = data?.candidates?.[0]?.content?.parts || [];
  let rawText = "";
  for (const p of parts) {
    if (typeof p.text === "string" && !p.thought) {
      rawText += p.text;
    }
  }
  if (!rawText && parts[0]?.text) {
    rawText = parts[0].text;
  }
  rawText = rawText.trim();
  const fenceMatch = rawText.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    rawText = fenceMatch[1].trim();
  }
  return JSON.parse(rawText);
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    const apiKey = (body.apiKey && body.apiKey.trim()) || DEFAULT_API_KEY;
    if (!apiKey) {
      return res.status(500).json({
        error: "API ключ не задан на сервере. Добавьте переменную окружения GEMINI_API_KEY в настройках Vercel (Settings → Environment Variables)."
      });
    }

    const requestedModel = (body.model && body.model.trim()) || "gemini-3.5-flash-lite";
    const isBlitz = body.action === "generate_blitz";
    const systemInstruction = body.systemInstruction || DEFAULT_SYSTEM_INSTRUCTION;
    const items = Array.isArray(body.items) ? body.items : [];
    const sourceItems = Array.isArray(body.sourceItems) ? body.sourceItems : [];
    const blitzCount = Math.max(3, Math.min(10, Number(body.count) || 5));

    if (!isBlitz && !items.length) {
      return res.status(400).json({ error: "Нет ответов для проверки." });
    }
    if (isBlitz && !sourceItems.length) {
      return res.status(400).json({ error: "Нет текста билета для генерации блиц-теста." });
    }

    const modelsToTry = [
      requestedModel,
      ...FALLBACK_MODELS.filter((m) => m !== requestedModel)
    ];

    let lastError = null;

    const providers = [
      (m) => `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`,
      (m) => `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(m)}:generateContent`
    ];

    for (let pIdx = 0; pIdx < providers.length; pIdx++) {
      const makeUrl = providers[pIdx];
      let providerAuthFailed = false;

      for (const model of modelsToTry) {
        const url = makeUrl(model);

        for (const useSchema of [true, false]) {
          const payload = isBlitz
            ? buildBlitzQuizPayload(sourceItems, blitzCount, useSchema)
            : buildGeminiPayload(items, systemInstruction, useSchema);
          const upstream = await fetch(url, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": apiKey
            },
            body: JSON.stringify(payload)
          });

          const respText = await upstream.text();

          if (upstream.ok) {
            const rawData = JSON.parse(respText);
            const parsed = extractJsonFromCandidate(rawData);
            return res.status(200).json({
              modelUsed: model,
              ...parsed
            });
          }

          let errMsg = respText;
          try {
            const errJson = JSON.parse(respText);
            errMsg = errJson?.error?.message || respText;
          } catch (_) {}

          lastError = { status: upstream.status, model, message: errMsg };

          if (upstream.status === 404) {
            break;
          }
          if (upstream.status === 400 && useSchema) {
            continue;
          }
          if (upstream.status === 429) {
            // Если текущая модель упёрлась в минутный/суточный лимит — пробуем следующую резервную Flash-Lite модель!
            break;
          }
          if (upstream.status === 401 || upstream.status === 403) {
            providerAuthFailed = true;
            break;
          }
          break;
        }

        if (providerAuthFailed) break;
      }
    }

    return res.status(lastError?.status || 500).json({
      error: `Ошибка API (${lastError?.status || 500}): ${lastError?.message || "Неизвестная ошибка"}`
    });
  } catch (err) {
    return res.status(500).json({
      error: `Внутренняя ошибка сервера проверки: ${err.message || String(err)}`
    });
  }
};
