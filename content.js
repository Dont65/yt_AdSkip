(() => {
  'use strict';

  const DEFAULTS = {
    enabled: true,
    skipSeconds: 1,
    scanIntervalMs: 100,
    cooldownMs: 100,
    adExitGraceMs: 2500,
    ocrEnabled: true
  };
  const WORDS = Object.freeze({ ooo: 'ооо', reklama: 'реклама' });
  const CAPTION_SELECTORS = [
    '.ytp-caption-segment',
    '.ytp-caption-window-container',
    '.ytp-subtitles-text'
  ];

  let settings = { ...DEFAULTS };
  let video = null;
  let videoId = getVideoId();
  let flags = { ooo: false, reklama: false };
  let lastSourceText = '';
  let lastScanAt = 0;
  let lastSkipAt = 0;
  let scanTimer = null;
  let statusTimer = null;
  let ocrBusy = false;
  let adMode = false;
  let lastBothFoundAt = 0;
  let totalSkipped = 0;
  let destroyed = false;
  let canvas = null;

  const state = {
    videoId,
    found: flags,
    scanning: false,
    lastEvent: 'Ожидание видео',
    ocrAvailable: Boolean(globalThis.Tesseract),
    ocrError: ''
  };

  function getVideoId() {
    return new URL(location.href).searchParams.get('v') || '';
  }

  function normalize(text) {
    return String(text || '').toLocaleLowerCase('ru-RU').replace(/\s+/gu, ' ').trim();
  }

  // Lookarounds make the token boundary work for Cyrillic and adjacent letters.
  function hasToken(text, token) {
    return new RegExp(`(?<![\\p{L}\\p{N}_])${token}(?![\\p{L}\\p{N}_])`, 'iu').test(text);
  }

  function inspectText(text, source) {
    const normalized = normalize(text);
    if (!normalized) return;
    lastSourceText = normalized;
    const changed = [];
    for (const [key, token] of Object.entries(WORDS)) {
      if (!flags[key] && hasToken(normalized, token)) {
        flags[key] = true;
        changed.push(token);
      }
    }
    if (changed.length) {
      state.lastEvent = `Найдено: ${changed.join(', ')} (${source})`;
      console.info('[YouTube skipper]', state.lastEvent, {
        found: { ...flags },
        videoId: state.videoId
      });
      publishStatus();
    }
    if (flags.ooo && flags.reklama) {
      lastBothFoundAt = Date.now();
      if (!adMode) {
        adMode = true;
        state.lastEvent = 'Реклама обнаружена: активная промотка по 1 с';
        showToast(state.lastEvent);
      }
      skipAdSecond();
    }
  }

  function inspectCaptionDom() {
    const pieces = CAPTION_SELECTORS.flatMap((selector) =>
      [...document.querySelectorAll(selector)].map((node) => node.textContent || '')
    );
    inspectText(pieces.join(' '), 'субтитры/оверлей');
  }

  function findVideo() {
    const videos = [...document.querySelectorAll('video')];
    return videos.find((candidate) => candidate.readyState >= 1 && candidate.offsetWidth > 0) || videos[0] || null;
  }

  function attachVideo() {
    const candidate = findVideo();
    if (candidate === video) return;
    video = candidate;
    resetVideoState('Обнаружен новый плеер');
    if (video) video.addEventListener('loadedmetadata', publishStatus, { passive: true });
  }

  function resetVideoState(event) {
    flags = { ooo: false, reklama: false };
    state.found = flags;
    state.videoId = videoId;
    state.lastEvent = event;
    lastSourceText = '';
    adMode = false;
    lastBothFoundAt = 0;
    totalSkipped = 0;
    publishStatus();
  }

  function ensureCanvas() {
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.width = 1280;
      canvas.height = 720;
    }
    return canvas;
  }

  async function scanFrame() {
    if (destroyed || !settings.enabled || !settings.ocrEnabled || ocrBusy || !video || video.paused || video.ended) return;
    if (!video.videoWidth || !video.videoHeight) return;
    ocrBusy = true;
    state.scanning = true;
    publishStatus();
    try {
      const context = ensureCanvas().getContext('2d', { willReadFrequently: true });
      const scale = Math.min(1, 1280 / video.videoWidth);
      canvas.width = Math.max(1, Math.floor(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.floor(video.videoHeight * scale));
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      // OCR runs in the extension background page. Creating a Worker from a
      // YouTube content script is blocked by the page's CSP in Firefox.
      const response = await browser.runtime.sendMessage({
        type: 'recognize-frame',
        dataUrl: canvas.toDataURL('image/jpeg', 0.82)
      });
      if (response?.ok) {
        state.ocrAvailable = true;
        state.ocrError = '';
        inspectText(response.text, 'OCR кадра');
      } else if (response?.error) {
        state.ocrAvailable = false;
        state.ocrError = `OCR недоступен: ${response.error}`;
        publishStatus();
      }
    } catch (error) {
      state.ocrError = `Ошибка OCR: ${error.message || error}`;
      publishStatus();
    } finally {
      ocrBusy = false;
      state.scanning = false;
      lastScanAt = Date.now();
      publishStatus();
    }
  }

  function skipAdSecond() {
    const now = Date.now();
    if (!video || now - lastSkipAt < 100) return;
    const oldTime = video.currentTime;
    const duration = Number.isFinite(video.duration) ? video.duration : Infinity;
    const nextTime = Math.min(oldTime + 1, Math.max(0, duration - 0.25));
    if (nextTime <= oldTime && duration !== Infinity) {
      adMode = false;
      state.lastEvent = 'Достигнут конец видео';
      resetFlagsOnly();
      publishStatus();
      return;
    }
    video.currentTime = nextTime;
    lastSkipAt = now;
    totalSkipped += Math.round(nextTime - oldTime);
    state.lastEvent = `Активная промотка: +1 с (всего ${totalSkipped} с)`;
    console.info('[YouTube skipper]', state.lastEvent, { videoId: state.videoId, oldTime, nextTime });
    publishStatus();
  }

  function resetFlagsOnly() {
    flags = { ooo: false, reklama: false };
    state.found = flags;
  }

  function showToast(message) {
    const old = document.getElementById('ooo-reklama-skipper-toast');
    old?.remove();
    const toast = document.createElement('div');
    toast.id = 'ooo-reklama-skipper-toast';
    toast.textContent = message;
    Object.assign(toast.style, {
      position: 'fixed', zIndex: '2147483647', left: '50%', bottom: '15%',
      transform: 'translateX(-50%)', padding: '10px 14px', borderRadius: '4px',
      background: 'rgba(0, 0, 0, .82)', color: '#fff', font: '14px sans-serif',
      pointerEvents: 'none'
    });
    document.body.append(toast);
    setTimeout(() => toast.remove(), 3500);
  }

  function currentStatus() {
    return {
      type: 'status',
      videoId: state.videoId,
      found: { ...state.found },
      scanning: state.scanning,
      ocrAvailable: state.ocrAvailable,
      ocrError: state.ocrError,
      lastEvent: state.lastEvent,
      lastScanAt,
      textPreview: lastSourceText.slice(0, 120)
    };
  }

  function publishStatus() {
    browser.runtime.sendMessage(currentStatus()).catch(() => {});
  }

  function setSettings(next) {
    settings = { ...settings, ...next };
    if (!settings.enabled) state.lastEvent = 'Расширение выключено';
    else if (state.lastEvent === 'Расширение выключено') state.lastEvent = 'Расширение включено';
    publishStatus();
  }

  function checkNavigation() {
    const currentId = getVideoId();
    if (currentId !== videoId) {
      videoId = currentId;
      attachVideo();
      resetVideoState('Переход на новое видео');
    } else {
      attachVideo();
    }
  }

  browser.runtime.onMessage.addListener((message) => {
    if (message?.type === 'set-settings') {
      setSettings(message.settings || {});
      return Promise.resolve({ ok: true });
    }
    if (message?.type === 'get-status') return Promise.resolve(currentStatus());
    return undefined;
  });

  async function start() {
    settings = {
      ...DEFAULTS,
      ...(await browser.storage.local.get(DEFAULTS)),
      skipSeconds: 1,
      scanIntervalMs: 100,
      cooldownMs: 100
    };
    browser.storage.onChanged.addListener((changes) => {
      const next = {};
      for (const [key, change] of Object.entries(changes)) next[key] = change.newValue;
      setSettings(next);
    });
    document.addEventListener('yt-navigate-finish', () => {
      videoId = getVideoId();
      attachVideo();
      resetVideoState('Переход на новое видео');
    }, { passive: true });
    setInterval(checkNavigation, 1000);
    scanTimer = setInterval(() => {
      if (Date.now() - lastScanAt >= Number(settings.scanIntervalMs)) scanFrame();
      if (adMode) skipAdSecond();
      if (adMode && Date.now() - lastBothFoundAt > Number(settings.adExitGraceMs)) {
        adMode = false;
        state.lastEvent = `Реклама закончилась; всего промотано ${totalSkipped} с`;
        resetFlagsOnly();
        showToast(state.lastEvent);
        publishStatus();
      }
    }, 100);
    statusTimer = setInterval(() => {
      if (settings.enabled) inspectCaptionDom();
      publishStatus();
    }, 100);
    attachVideo();
    publishStatus();
  }

  window.addEventListener('beforeunload', () => {
    destroyed = true;
    clearInterval(scanTimer);
    clearInterval(statusTimer);
  }, { once: true });

  start().catch((error) => {
    state.lastEvent = `Ошибка запуска: ${error.message || error}`;
    publishStatus();
  });
})();
