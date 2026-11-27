'use strict';

const { DEFAULTS, sanitize } = AdSkipDefaults;

const ocr = { status: 'idle', error: '' };   // idle | loading | ready | error
let workerPromise = null;
let worker = null;
let lastFailAt = 0;
let queue = Promise.resolve();

async function loadSettings() {
  return sanitize(await browser.storage.local.get(DEFAULTS));
}

function createOcrWorker() {
  if (workerPromise) return workerPromise;
  if (!globalThis.Tesseract?.createWorker) {
    ocr.status = 'error';
    ocr.error = 'Не найден vendor/tesseract.min.js — запустите скрипт загрузки OCR-файлов';
    return Promise.reject(new Error(ocr.error));
  }
  ocr.status = 'loading';
  ocr.error = '';
  const base = browser.runtime.getURL('vendor/');
  workerPromise = Tesseract.createWorker('rus', 1, {
    workerPath: `${base}worker.min.js`,
    corePath: `${base}tesseract-core.wasm.js`,
    langPath: `${base}lang-data`,
    workerBlobURL: false,   // Firefox: воркер должен грузиться напрямую из расширения
    cacheMethod: 'none'
  }).then(async (w) => {
    // 11 = «разреженный текст»: лучше подходит для надписей, разбросанных по кадру видео
    await w.setParameters({ tessedit_pageseg_mode: '11', user_defined_dpi: '150' });
    worker = w;
    ocr.status = 'ready';
    return w;
  }).catch((error) => {
    workerPromise = null;
    worker = null;
    lastFailAt = Date.now();
    ocr.status = 'error';
    ocr.error = describeError(error);
    throw error;
  });
  return workerPromise;
}

function describeError(error) {
  const text = (error && (error.message || error.toString())) || String(error);
  if (/vendor|tessdata|traineddata|404|NetworkError|Failed to fetch/i.test(text)) {
    return `Не удалось загрузить OCR-файлы из vendor/ (${text})`;
  }
  return text;
}

function stopOcr() {
  const w = worker;
  worker = null;
  workerPromise = null;
  ocr.status = 'idle';
  ocr.error = '';
  w?.terminate?.().catch?.(() => {});
}

function recognize(dataUrl) {
  const job = queue.then(async () => {
    if (!workerPromise && ocr.status === 'error' && Date.now() - lastFailAt < 5000) {
      throw new Error(ocr.error);
    }
    const w = await createOcrWorker();
    const result = await w.recognize(dataUrl);
    return result?.data?.text || '';
  });
  queue = job.catch(() => {});
  return job;
}

browser.runtime.onInstalled.addListener(async () => {
  const stored = await browser.storage.local.get(null);
  await browser.storage.local.set({ ...DEFAULTS, ...stored });
});

browser.storage.onChanged.addListener((changes) => {
  if (!changes.ocrEnabled && !changes.enabled) return;
  loadSettings().then((s) => {
    if (s.enabled && s.ocrEnabled) createOcrWorker().catch(() => {});
    else if (!s.ocrEnabled) stopOcr();
  });
});

browser.runtime.onMessage.addListener((message) => {
  switch (message?.type) {
    case 'recognize-frame':
      return recognize(message.dataUrl)
        .then((text) => ({ ok: true, text }))
        .catch((error) => ({ ok: false, error: describeError(error) }));
    case 'ocr-state':
      return Promise.resolve({ ...ocr });
    case 'ocr-retry':
      stopOcr();
      return createOcrWorker().then(() => ({ ...ocr })).catch(() => ({ ...ocr }));
    default:
      return undefined;
  }
});

browser.commands.onCommand.addListener(async (command) => {
  if (command !== 'check-now') return;
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (tab?.id != null) browser.tabs.sendMessage(tab.id, { type: 'run-check' }).catch(() => {});
});

// Прогреваем модель заранее, чтобы первая проверка не ждала загрузки.
loadSettings().then((s) => {
  if (s.enabled && s.ocrEnabled) createOcrWorker().catch(() => {});
});
