/* Общие настройки по умолчанию: подключаются в content script, background и popup. */
(function (root) {
  'use strict';
  const DEFAULTS = Object.freeze({
    enabled: true,
    mode: 'auto',                 // 'single' — однократная проверка, 'auto' — автопроверка
    keywords: 'ооо, реклама',
    matchAll: true,               // true — нужны все слова, false — достаточно любого
    ocrEnabled: true,

    // Режим А: однократная проверка
    singleSkipSeconds: 15,
    singleAttempts: 3,
    singleIntervalMs: 700,
    singleOnLoad: false,

    // Режим Б: автопроверка
    autoScanIntervalMs: 200,
    autoStepSeconds: 1,
    autoStepIntervalMs: 100,
    autoGraceMs: 1000,
    autoWindowMs: 1000,
    autoStopAfterFirst: false
  });

  const LIMITS = Object.freeze({
    singleSkipSeconds: [1, 600],
    singleAttempts: [1, 20],
    singleIntervalMs: [100, 5000],
    autoScanIntervalMs: [200, 10000],
    autoStepSeconds: [1, 60],
    autoStepIntervalMs: [50, 5000],
    autoGraceMs: [500, 20000],
    autoWindowMs: [1000, 60000]
  });

  function sanitize(raw) {
    const out = { ...DEFAULTS, ...raw };
    for (const [key, [min, max]] of Object.entries(LIMITS)) {
      const n = Number(out[key]);
      out[key] = Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : DEFAULTS[key];
    }
    out.mode = out.mode === 'single' ? 'single' : 'auto';
    out.keywords = String(out.keywords ?? DEFAULTS.keywords);
    for (const key of ['enabled', 'matchAll', 'ocrEnabled', 'singleOnLoad', 'autoStopAfterFirst']) out[key] = Boolean(out[key]);
    return out;
  }

  root.AdSkipDefaults = { DEFAULTS, LIMITS, sanitize };
})(typeof self !== 'undefined' ? self : globalThis);
