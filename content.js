(() => {
  'use strict';
  if (window.__adskipLoaded) return;
  window.__adskipLoaded = true;

  const { DEFAULTS, sanitize } = AdSkipDefaults;
  const Matcher = AdSkipMatcher;

  const CAPTION_SELECTORS = ['.ytp-caption-segment', '.ytp-caption-window-container', '.ytp-subtitles-text'];

  let settings = sanitize({});
  let keywords = Matcher.parseKeywords(settings.keywords);
  let video = null;
  let videoKey = currentVideoKey();
  let canvas = null;
  let runId = 0;                       // меняется при сбросе — старые циклы сами завершаются
  let seen = new Map();                // ключевое слово -> время, когда его последний раз видели
  let stepTimer = null;
  let stoppedForVideo = false;         // «Остановить после первого пропуска»
  let singleBusy = false;
  let loadTimer = null;
  let lastHitAt = 0;

  const state = {
    phase: 'idle',                     // idle | scanning | skipping | done | off | nomatch
    message: 'Ожидание видео',
    totalSkipped: 0,
    skips: 0,
    checks: 0,
    ocrError: '',
    preview: '',
    attempt: 0
  };

  // ---------- утилиты ----------
  function currentVideoKey() {
    return new URL(location.href).searchParams.get('v') || location.pathname;
  }
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  function setState(patch) { Object.assign(state, patch); }

  function findVideo() {
    const all = [...document.querySelectorAll('video')];
    return all.find((v) => v.readyState >= 1 && v.offsetWidth > 0) || all[0] || null;
  }

  function canScan() {
    return Boolean(video && video.videoWidth && video.videoHeight && !video.ended);
  }

  // ---------- результаты поиска ----------
  function markSeen(words, at = Date.now()) {
    for (const word of words) seen.set(word, at);
    if (words.length) lastHitAt = at;
  }

  function foundSet(windowMs) {
    const now = Date.now();
    const set = new Set();
    for (const [word, at] of seen) if (now - at <= windowMs) set.add(word);
    return set;
  }

  function isMatched(windowMs) {
    if (!keywords.length) return false;
    const set = foundSet(windowMs);
    return settings.matchAll ? keywords.every((k) => set.has(k)) : keywords.some((k) => set.has(k));
  }

  function captionText() {
    return CAPTION_SELECTORS
      .flatMap((sel) => [...document.querySelectorAll(sel)].map((n) => n.textContent || ''))
      .join(' ');
  }

  // ---------- захват кадра и OCR ----------
  function captureFrame() {
    if (!canScan()) return null;
    if (!canvas) canvas = document.createElement('canvas');
    // Мелкий текст лучше читается при ширине 1280–1600 px.
    let scale = 1600 / video.videoWidth;
    scale = Math.max(Math.min(scale, 1), Math.min(1280 / video.videoWidth, 2));
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.filter = 'grayscale(1) contrast(1.35)';
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    ctx.filter = 'none';
    return canvas.toDataURL('image/jpeg', 0.9);
  }

  async function ocrFrame() {
    let dataUrl;
    try {
      dataUrl = captureFrame();
    } catch (error) {
      state.ocrError = `Не удалось снять кадр: ${error.message || error}`;
      return '';
    }
    if (!dataUrl) return '';
    try {
      const response = await browser.runtime.sendMessage({ type: 'recognize-frame', dataUrl });
      if (response?.ok) {
        state.ocrError = '';
        return response.text || '';
      }
      state.ocrError = response?.error || 'OCR не ответил';
    } catch (error) {
      state.ocrError = `Связь с фоном потеряна: ${error.message || error}. Перезагрузите вкладку.`;
    }
    return '';
  }

  /** Проверяет один кадр + субтитры. Возвращает найденные слова. */
  async function analyzeFrame() {
    state.checks += 1;
    const hits = new Set(Matcher.findKeywords(captionText(), keywords));
    if (settings.ocrEnabled) {
      const text = await ocrFrame();
      if (text) {
        state.preview = text.replace(/\s+/g, ' ').trim().slice(0, 140);
        for (const word of Matcher.findKeywords(text, keywords, { fuzzy: true })) hits.add(word);
      }
    }
    return [...hits];
  }

  // ---------- промотка ----------
  function seekLimit() {
    if (Number.isFinite(video.duration)) return video.duration - 0.25;
    if (video.seekable?.length) return video.seekable.end(video.seekable.length - 1) - 0.25;
    return Infinity;
  }

  function jump(seconds) {
    if (!video) return 0;
    const from = video.currentTime;
    const to = Math.max(from, Math.min(from + seconds, seekLimit()));
    if (to <= from) return 0;
    video.currentTime = to;
    const delta = to - from;
    state.totalSkipped += delta;
    return delta;
  }

  function showToast(text) {
    document.getElementById('adskip-toast')?.remove();
    const el = document.createElement('div');
    el.id = 'adskip-toast';
    el.textContent = text;
    Object.assign(el.style, {
      position: 'fixed', zIndex: '2147483647', left: '50%', bottom: '14%',
      transform: 'translateX(-50%)', padding: '9px 14px', borderRadius: '8px',
      background: 'rgba(15,18,23,.88)', color: '#fff', font: '14px/1.3 system-ui, sans-serif',
      pointerEvents: 'none', boxShadow: '0 4px 18px rgba(0,0,0,.35)'
    });
    document.body.append(el);
    setTimeout(() => el.remove(), 3200);
  }

  // ---------- режим А: однократная проверка ----------
  async function runSingleCheck() {
    if (singleBusy || !settings.enabled) return;
    if (!video) video = findVideo();
    if (!canScan()) { setState({ phase: 'idle', message: 'Видео не найдено на странице' }); return; }

    singleBusy = true;
    const myRun = runId;
    seen = new Map();
    const total = settings.singleAttempts;
    try {
      for (let i = 1; i <= total; i++) {
        if (myRun !== runId) return;
        setState({ phase: 'scanning', attempt: i, message: `Проверка кадра ${i} из ${total}…` });
        markSeen(await analyzeFrame());
        if (myRun !== runId) return;
        if (isMatched(Infinity)) {
          const delta = jump(settings.singleSkipSeconds);
          state.skips += 1;
          const text = `Реклама найдена, промотано ${Math.round(delta)} с`;
          setState({ phase: 'done', message: text });
          showToast(text);
          return;
        }
        if (i < total) await sleep(settings.singleIntervalMs);
      }
      const got = foundSet(Infinity).size;
      setState({
        phase: 'nomatch',
        message: got ? `Найдено ${got} из ${keywords.length} слов — этого мало` : 'Совпадений нет, промотки не было'
      });
    } finally {
      if (myRun === runId) singleBusy = false;
    }
  }

  // ---------- режим Б: автопроверка ----------
  function startStepping() {
    if (stepTimer) return;
    stepTimer = setInterval(() => {
      if (!video) return;
      const delta = jump(settings.autoStepSeconds);
      if (delta === 0) { finishSkipping('Достигнут конец видео'); return; }
      setState({ phase: 'skipping', message: `Промотка рекламы… всего ${Math.round(state.totalSkipped)} с` });
    }, settings.autoStepIntervalMs);
  }

  function stopStepping() {
    clearInterval(stepTimer);
    stepTimer = null;
  }

  function finishSkipping(reason) {
    stopStepping();
    const text = `${reason}. Промотано ${Math.round(state.totalSkipped)} с`;
    state.skips += 1;
    seen = new Map();
    lastHitAt = 0;
    if (settings.autoStopAfterFirst) {
      stoppedForVideo = true;
      setState({ phase: 'done', message: `${text}. Автопроверка остановлена для этого ролика` });
    } else {
      setState({ phase: 'idle', message: `${text}. Слежу дальше` });
    }
    showToast(text);
  }

  async function autoLoop(myRun) {
    while (myRun === runId) {
      const active = settings.enabled && settings.mode === 'auto' && !stoppedForVideo;
      if (!active) { await sleep(400); continue; }
      if (!video || !video.isConnected) video = findVideo();
      const skipping = Boolean(stepTimer);
      if (!canScan() || (video.paused && !skipping)) {
        if (state.phase === 'scanning') setState({ phase: 'idle', message: 'Видео на паузе' });
        await sleep(400);
        continue;
      }

      const startedAt = Date.now();
      if (!skipping) setState({ phase: 'scanning', message: 'Слежу за кадром…' });
      const hits = await analyzeFrame();
      if (myRun !== runId) return;
      markSeen(hits);

      if (!stepTimer && isMatched(settings.autoWindowMs)) {
        setState({ phase: 'skipping', message: 'Реклама найдена — промотка…' });
        startStepping();
      } else if (stepTimer && Date.now() - lastHitAt > settings.autoGraceMs) {
        finishSkipping('Реклама закончилась');
      }

      const wait = stepTimer ? 0 : Math.max(0, settings.autoScanIntervalMs - (Date.now() - startedAt));
      await sleep(Math.max(wait, 50));
    }
  }

  // ---------- сброс / навигация ----------
  function resetAll(message = 'Ожидание видео') {
    runId += 1;
    stopStepping();
    clearTimeout(loadTimer);
    seen = new Map();
    lastHitAt = 0;
    stoppedForVideo = false;
    singleBusy = false;
    setState({ phase: settings.enabled ? 'idle' : 'off', message, totalSkipped: 0, skips: 0, checks: 0, preview: '', attempt: 0 });
    autoLoop(runId);
  }

  function onVideoChanged(message) {
    video = findVideo();
    resetAll(message);
    if (settings.enabled && settings.mode === 'single' && settings.singleOnLoad) {
      loadTimer = setTimeout(runSingleCheck, 2000);
    }
  }

  function watchNavigation() {
    document.addEventListener('yt-navigate-finish', () => {
      videoKey = currentVideoKey();
      onVideoChanged('Открыт новый ролик');
    }, { passive: true });
    setInterval(() => {
      const key = currentVideoKey();
      const candidate = findVideo();
      if (key !== videoKey) { videoKey = key; onVideoChanged('Открыт новый ролик'); }
      else if (candidate && candidate !== video) { video = candidate; }
    }, 1000);
  }

  // ---------- настройки и сообщения ----------
  function applySettings(next) {
    const prev = settings;
    settings = sanitize(next);
    keywords = Matcher.parseKeywords(settings.keywords);
    const structural = prev.enabled !== settings.enabled || prev.mode !== settings.mode ||
      prev.keywords !== settings.keywords || prev.matchAll !== settings.matchAll;
    if (structural) resetAll(settings.enabled ? 'Настройки применены' : 'Расширение выключено');
    if (stepTimer) { stopStepping(); startStepping(); }   // подхватить новый шаг/интервал
  }

  browser.runtime.onMessage.addListener((message) => {
    switch (message?.type) {
      case 'get-status':
        return Promise.resolve(status());
      case 'run-check':
        runSingleCheck();
        return Promise.resolve({ ok: true });
      default:
        return undefined;
    }
  });

  function status() {
    const set = foundSet(settings.mode === 'auto' ? settings.autoWindowMs : Infinity);
    return {
      phase: settings.enabled ? state.phase : 'off',
      message: settings.enabled ? state.message : 'Расширение выключено',
      mode: settings.mode,
      words: keywords.map((word) => ({ word, found: set.has(word) })),
      matchAll: settings.matchAll,
      totalSkipped: Math.round(state.totalSkipped),
      skips: state.skips,
      checks: state.checks,
      attempt: state.attempt,
      preview: state.preview,
      ocrError: state.ocrError,
      busy: singleBusy
    };
  }

  async function start() {
    settings = sanitize(await browser.storage.local.get(DEFAULTS));
    keywords = Matcher.parseKeywords(settings.keywords);
    browser.storage.onChanged.addListener(async () => {
      applySettings(await browser.storage.local.get(DEFAULTS));
    });
    watchNavigation();
    onVideoChanged(settings.enabled ? 'Ожидание видео' : 'Расширение выключено');
  }

  start().catch((error) => setState({ phase: 'idle', message: `Ошибка запуска: ${error.message || error}` }));
})();
