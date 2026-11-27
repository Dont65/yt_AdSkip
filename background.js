const DEFAULTS = Object.freeze({
  enabled: true,
  skipSeconds: 15,
  scanIntervalMs: 1500,
  cooldownMs: 100,
  adExitGraceMs: 2500,
  ocrEnabled: true
});

let ocrWorker = null;
let ocrWorkerPromise = null;

browser.runtime.onInstalled.addListener(async () => {
  const current = await browser.storage.local.get(DEFAULTS);
  await browser.storage.local.set({ ...DEFAULTS, ...current });
});

function getOCRWorker() {
  if (ocrWorkerPromise) return ocrWorkerPromise;
  if (!globalThis.Tesseract?.createWorker) {
    return Promise.reject(new Error('Tesseract.js не загружен'));
  }

  const base = browser.runtime.getURL('vendor/');
  const options = {
    workerPath: `${base}worker.min.js`,
    corePath: `${base}tesseract-core.wasm.js`,
    langPath: `${base}lang-data/`,
    // Critical for Firefox: keep all worker assets inside the extension.
    workerBlobURL: false,
    cacheMethod: 'none'
  };

  ocrWorkerPromise = Tesseract.createWorker('rus', 1, options)
    .then((worker) => {
      ocrWorker = worker;
      return worker;
    })
    .catch((error) => {
      ocrWorkerPromise = null;
      throw error;
    });
  return ocrWorkerPromise;
}

async function recognizeFrame(dataUrl) {
  const worker = await getOCRWorker();
  if (!worker) throw new Error('OCR worker не создан');
  const result = await worker.recognize(dataUrl);
  return result?.data?.text || '';
}

browser.runtime.onMessage.addListener((message) => {
  if (message?.type === 'get-settings') return browser.storage.local.get(DEFAULTS);
  if (message?.type === 'recognize-frame') {
    return recognizeFrame(message.dataUrl)
      .then((text) => ({ ok: true, text }))
      .catch((error) => ({ ok: false, error: error.message || String(error) }));
  }
  return undefined;
});

browser.runtime.onSuspend.addListener(() => {
  ocrWorker?.terminate?.();
  ocrWorker = null;
  ocrWorkerPromise = null;
});
