/**
 * Хранилище тестов и настроек (ExamStorage):
 * - IndexedDB для хранения больших тестов (100-300+ вопросов) и картинок без лимита 5 МБ
 * - Подгрузка опубликованных тестов из ./public_tests/manifest.json и ./public_tests/tests-data.json
 *   (чтобы одногруппники видели все загруженные тесты по ссылке на Vercel / GitHub Pages)
 * - Прямая публикация в GitHub-репозиторий одним коммитом (Git Trees API), сохранение через локальный сервер
 *   и экспорт/импорт единого JSON-файла
 */

(function (global) {
  "use strict";

  const DB_NAME = "ExamPrepPortalDB";
  const DB_VERSION = 1;
  const STORE_TESTS = "tests";
  const STORE_SETTINGS = "settings";
  const STORE_DELETED = "deleted_ids";

  let cachedDbPromise = null;
  let useFallbackStore = false;
  const fallbackMemory = {
    [STORE_TESTS]: new Map(),
    [STORE_SETTINGS]: new Map(),
    [STORE_DELETED]: new Map()
  };

  // Загружаем сохранённый фолбэк из localStorage (если IndexedDB недоступен, например в file:// песочнице)
  try {
    for (const sName of [STORE_TESTS, STORE_SETTINGS, STORE_DELETED]) {
      const raw = localStorage.getItem(`examprep_fb_${sName}`);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) {
          for (const item of arr) {
            const k = sName === STORE_SETTINGS ? item.key : item.id;
            if (k) fallbackMemory[sName].set(k, item);
          }
        }
      }
    }
  } catch (_) {}

  function persistFallback(storeName) {
    try {
      const arr = Array.from(fallbackMemory[storeName].values());
      localStorage.setItem(`examprep_fb_${storeName}`, JSON.stringify(arr));
    } catch (_) {}
  }

  function openDatabase() {
    if (useFallbackStore || (typeof location !== "undefined" && location.protocol === "file:")) {
      useFallbackStore = true;
      return Promise.resolve(null);
    }
    if (cachedDbPromise) return cachedDbPromise;

    cachedDbPromise = new Promise((resolve) => {
      if (typeof indexedDB === "undefined") {
        useFallbackStore = true;
        return resolve(null);
      }
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          useFallbackStore = true;
          resolve(null);
        }
      }, 1200);

      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(STORE_TESTS)) {
            db.createObjectStore(STORE_TESTS, { keyPath: "id" });
          }
          if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
            db.createObjectStore(STORE_SETTINGS, { keyPath: "key" });
          }
          if (!db.objectStoreNames.contains(STORE_DELETED)) {
            db.createObjectStore(STORE_DELETED, { keyPath: "id" });
          }
        };
        req.onsuccess = () => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve(req.result);
          }
        };
        req.onerror = () => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            useFallbackStore = true;
            resolve(null);
          }
        };
        req.onblocked = () => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            useFallbackStore = true;
            resolve(null);
          }
        };
      } catch (_) {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          useFallbackStore = true;
          resolve(null);
        }
      }
    });

    return cachedDbPromise;
  }

  async function idbGetAll(storeName) {
    const db = await openDatabase();
    if (!db) return Array.from(fallbackMemory[storeName].values());
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readonly");
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbGet(storeName, key) {
    const db = await openDatabase();
    if (!db) return fallbackMemory[storeName].get(key) || null;
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readonly");
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbPut(storeName, value) {
    const db = await openDatabase();
    if (!db) {
      const k = storeName === STORE_SETTINGS ? value.key : value.id;
      fallbackMemory[storeName].set(k, value);
      persistFallback(storeName);
      return value;
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readwrite");
      tx.objectStore(storeName).put(value);
      tx.oncomplete = () => resolve(value);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function idbDelete(storeName, key) {
    const db = await openDatabase();
    if (!db) {
      fallbackMemory[storeName].delete(key);
      persistFallback(storeName);
      return;
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readwrite");
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  // Кэш полных публичных тестов в оперативной памяти
  const publicFullTestsCache = new Map();
  let publicBundledMap = new Map();

  function summarizeTest(test) {
    return {
      id: test.id,
      subject: test.subject,
      title: test.title || test.subject,
      type: test.type, // 'closed' | 'open'
      closedVariant: test.closedVariant || null, // 'A' | 'mixed'
      openVariant: test.openVariant || null, // 'tickets' | 'questions'
      pointsPerQuestion: Number(test.pointsPerQuestion) || (test.type === "open" ? 10 : 1),
      questionsPerTicket: Number(test.questionsPerTicket) || 5,
      questionCount: Array.isArray(test.questions)
        ? test.questions.length
        : Number(test.questionCount) || 0,
      ticketCount:
        test.type === "open" && test.openVariant === "tickets"
          ? Array.isArray(test.questions)
            ? Math.ceil(test.questions.length / (Number(test.questionsPerTicket) || 5))
            : Number(test.ticketCount) || 0
          : 0,
      createdAt: test.createdAt || new Date().toISOString(),
      updatedAt: test.updatedAt || new Date().toISOString()
    };
  }

  async function fetchJsonSafe(url) {
    if (typeof location !== "undefined" && location.protocol === "file:") {
      return null;
    }
    try {
      const resp = await fetch(url, { cache: "no-store" });
      if (!resp.ok) return null;
      return await resp.json();
    } catch (_) {
      return null;
    }
  }

  async function loadAllSummaries() {
    const bust = Date.now();
    const [localTests, deletedRecords, manifestData, bundledData] = await Promise.all([
      idbGetAll(STORE_TESTS),
      idbGetAll(STORE_DELETED),
      fetchJsonSafe(`./public_tests/manifest.json?v=${bust}`),
      fetchJsonSafe(`./public_tests/tests-data.json?v=${bust}`)
    ]);

    const deletedSet = new Set(deletedRecords.map((r) => r.id));
    const merged = new Map();

    // 1. Если в public_tests лежит единый файл tests-data.json
    publicBundledMap = new Map();
    if (bundledData && Array.isArray(bundledData.tests)) {
      for (const t of bundledData.tests) {
        if (!t || !t.id) continue;
        publicBundledMap.set(t.id, t);
        publicFullTestsCache.set(t.id, t);
        if (!deletedSet.has(t.id)) {
          merged.set(t.id, { ...summarizeTest(t), source: "public" });
        }
      }
    }

    // 2. Если в public_tests есть manifest.json с отдельными файлами <id>.json
    if (manifestData && Array.isArray(manifestData.tests)) {
      for (const summary of manifestData.tests) {
        if (!summary || !summary.id || deletedSet.has(summary.id)) continue;
        const existing = merged.get(summary.id);
        if (!existing || (summary.updatedAt || "") >= (existing.updatedAt || "")) {
          merged.set(summary.id, { ...summary, source: "public" });
        }
      }
    }

    // 3. Локально созданные или отредактированные тесты (IndexedDB)
    for (const local of localTests) {
      if (!local || !local.id) continue;
      const pub = merged.get(local.id);
      if (!pub || (local.updatedAt || "") >= (pub.updatedAt || "")) {
        merged.set(local.id, {
          ...summarizeTest(local),
          source: pub ? "synced" : "local"
        });
      }
    }

    const list = Array.from(merged.values());
    list.sort((a, b) => {
      const subCmp = (a.subject || "").localeCompare(b.subject || "", "ru");
      if (subCmp !== 0) return subCmp;
      return (b.updatedAt || "").localeCompare(a.updatedAt || "");
    });
    return list;
  }

  async function getFullTest(testId) {
    const local = await idbGet(STORE_TESTS, testId);
    if (publicFullTestsCache.has(testId)) {
      const cachedPub = publicFullTestsCache.get(testId);
      if (!local || (cachedPub.updatedAt || "") > (local.updatedAt || "")) {
        return cachedPub;
      }
    }
    if (local) return local;

    const remote = await fetchJsonSafe(`./public_tests/${encodeURIComponent(testId)}.json?v=${Date.now()}`);
    if (remote) {
      publicFullTestsCache.set(testId, remote);
      return remote;
    }
    return null;
  }

  async function getAllFullTests() {
    const summaries = await loadAllSummaries();
    const results = [];
    for (const s of summaries) {
      const full = await getFullTest(s.id);
      if (full) results.push(full);
    }
    return results;
  }

  async function saveTest(testObj) {
    const now = new Date().toISOString();
    const record = {
      ...testObj,
      id: testObj.id || `test_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      createdAt: testObj.createdAt || now,
      updatedAt: now
    };
    await idbDelete(STORE_DELETED, record.id);
    await idbPut(STORE_TESTS, record);
    return record;
  }

  async function deleteTest(testId) {
    await idbDelete(STORE_TESTS, testId);
    publicFullTestsCache.delete(testId);
    await idbPut(STORE_DELETED, { id: testId, deletedAt: new Date().toISOString() });
  }

  async function clearDeletedTombstones() {
    const db = await openDatabase();
    if (!db) {
      fallbackMemory[STORE_DELETED].clear();
      persistFallback(STORE_DELETED);
      return;
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_DELETED, "readwrite");
      tx.objectStore(STORE_DELETED).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function getSetting(key, defaultValue = null) {
    const rec = await idbGet(STORE_SETTINGS, key);
    return rec ? rec.value : defaultValue;
  }

  async function setSetting(key, value) {
    await idbPut(STORE_SETTINGS, { key, value });
  }

  // ==================== ЭКСПОРТ, ИМПОРТ И ПУБЛИКАЦИЯ ====================

  function buildManifestAndPayloads(fullTests) {
    const manifest = {
      updatedAt: new Date().toISOString(),
      tests: fullTests.map((t) => summarizeTest(t))
    };
    return { manifest, tests: fullTests };
  }

  async function exportAllToJsonBlob() {
    const allTests = await getAllFullTests();
    const payload = {
      exportedAt: new Date().toISOString(),
      version: 1,
      tests: allTests
    };
    return new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  }

  async function importFromJsonText(jsonText) {
    const parsed = JSON.parse(jsonText);
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed.tests) ? parsed.tests : [];
    if (!list.length) {
      throw new Error("В выбранном JSON файле не найдено ни одного теста.");
    }
    let count = 0;
    for (const t of list) {
      if (t && t.subject && Array.isArray(t.questions)) {
        await idbDelete(STORE_DELETED, t.id || "");
        await idbPut(STORE_TESTS, {
          ...t,
          id: t.id || `test_${Date.now()}_${count}`,
          updatedAt: t.updatedAt || new Date().toISOString()
        });
        count++;
      }
    }
    return count;
  }

  async function publishToLocalDisk() {
    const allTests = await getAllFullTests();
    const { manifest, tests } = buildManifestAndPayloads(allTests);
    const resp = await fetch("./api/local-publish", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ manifest, tests })
    });
    if (!resp.ok) {
      throw new Error("Локальный Python-сервер не запущен (используйте публикацию в GitHub или скачивание JSON).");
    }
    await clearDeletedTombstones();
    return await resp.json();
  }

  async function githubApiRequest(path, token, options = {}) {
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
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch (_) {}
    if (!resp.ok) {
      throw new Error(data?.message || `GitHub API ошибка (${resp.status})`);
    }
    return data;
  }

  /**
   * Публикует все тесты напрямую в GitHub репозиторий одним атомарным коммитом!
   * Работает для обоих вариантов хостинга: GitHub Pages и Vercel.
   */
  async function publishToGitHub({ repo, branch = "main", token, onProgress }) {
    const cleanRepo = (repo || "").trim().replace(/^https?:\/\/github\.com\//i, "").replace(/\.git$/i, "").replace(/^\/+|\/+$/g, "");
    const cleanToken = (token || "").trim();
    const cleanBranch = (branch || "main").trim();

    if (!cleanRepo || !cleanRepo.includes("/")) {
      throw new Error("Укажите репозиторий в формате username/repository.");
    }
    if (!cleanToken) {
      throw new Error("Укажите GitHub Personal Access Token с правом записи (Contents: Read & Write).");
    }

    const report = (msg) => {
      if (typeof onProgress === "function") onProgress(msg);
    };

    report("Собираем базу тестов для публикации...");
    const allTests = await getAllFullTests();
    const { manifest, tests } = buildManifestAndPayloads(allTests);

    report("Получаем текущий коммит ветки из GitHub...");
    const refData = await githubApiRequest(
      `/repos/${cleanRepo}/git/ref/heads/${encodeURIComponent(cleanBranch)}`,
      cleanToken
    );
    const latestCommitSha = refData.object.sha;

    const commitData = await githubApiRequest(
      `/repos/${cleanRepo}/git/commits/${latestCommitSha}`,
      cleanToken
    );
    const baseTreeSha = commitData.tree.sha;

    // Читаем текущее дерево, чтобы удалить старые файлы удалённых тестов в public_tests/
    const fullTree = await githubApiRequest(
      `/repos/${cleanRepo}/git/trees/${baseTreeSha}?recursive=1`,
      cleanToken
    );

    const newFilesMap = new Map();
    newFilesMap.set("public_tests/manifest.json", JSON.stringify(manifest, null, 2));
    for (const t of tests) {
      const safeId = String(t.id).replace(/[^a-zA-Z0-9_-]/g, "");
      newFilesMap.set(`public_tests/${safeId}.json`, JSON.stringify(t, null, 2));
    }

    const treeEntries = [];
    let idx = 0;
    for (const [filePath, contentStr] of newFilesMap.entries()) {
      idx++;
      report(`Загрузка файла ${idx} из ${newFilesMap.size} (${filePath})...`);
      const blob = await githubApiRequest(`/repos/${cleanRepo}/git/blobs`, cleanToken, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content: contentStr,
          encoding: "utf-8"
        })
      });
      treeEntries.push({
        path: filePath,
        mode: "100644",
        type: "blob",
        sha: blob.sha
      });
    }

    // Помечаем sha: null для удалённых файлов из public_tests/*.json
    if (fullTree && Array.isArray(fullTree.tree)) {
      for (const node of fullTree.tree) {
        if (
          node.type === "blob" &&
          node.path.startsWith("public_tests/") &&
          node.path.endsWith(".json") &&
          !newFilesMap.has(node.path)
        ) {
          treeEntries.push({
            path: node.path,
            mode: "100644",
            type: "blob",
            sha: null
          });
        }
      }
    }

    report("Создаём коммит обновления тестов...");
    const createdTree = await githubApiRequest(`/repos/${cleanRepo}/git/trees`, cleanToken, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        base_tree: baseTreeSha,
        tree: treeEntries
      })
    });

    const createdCommit = await githubApiRequest(`/repos/${cleanRepo}/git/commits`, cleanToken, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: `Обновление базы тестов (${tests.length} шт.) — ${new Date().toLocaleString("ru-RU")}`,
        tree: createdTree.sha,
        parents: [latestCommitSha]
      })
    });

    await githubApiRequest(
      `/repos/${cleanRepo}/git/refs/heads/${encodeURIComponent(cleanBranch)}`,
      cleanToken,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sha: createdCommit.sha,
          force: false
        })
      }
    );

    await clearDeletedTombstones();
    report("Готово! Тесты опубликованы в GitHub.");
    return {
      commitSha: createdCommit.sha,
      publishedCount: tests.length
    };
  }

  global.ExamStorage = {
    loadAllSummaries,
    getFullTest,
    getAllFullTests,
    saveTest,
    deleteTest,
    getSetting,
    setSetting,
    exportAllToJsonBlob,
    importFromJsonText,
    publishToLocalDisk,
    publishToGitHub
  };
})(window);
