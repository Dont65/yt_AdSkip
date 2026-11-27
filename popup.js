(() => {
  'use strict';
  const { DEFAULTS, LIMITS, sanitize } = AdSkipDefaults;
  const $ = (id) => document.getElementById(id);
  const PHASE_DOT = { scanning: 'scanning', skipping: 'skipping', done: 'done' };

  let settings = sanitize({});
  let tabId = null;
  let saveTimer = null;
  let savedTimer = null;

  // ---------- настройки ----------
  function fillForm() {
    document.body.dataset.mode = settings.mode;
    for (const input of document.querySelectorAll('[data-key]')) {
      const value = settings[input.dataset.key];
      if (input.type === 'checkbox') input.checked = Boolean(value);
      else if (document.activeElement !== input) input.value = value;
    }
    for (const radio of document.querySelectorAll('input[name="mode"]')) radio.checked = radio.value === settings.mode;
    for (const radio of document.querySelectorAll('input[name="matchAll"]')) radio.checked = (radio.value === 'true') === settings.matchAll;
    $('panel-single').hidden = settings.mode !== 'single';
    $('panel-auto').hidden = settings.mode !== 'auto';
    $('singleAction').hidden = settings.mode !== 'single';
    $('autoStats').hidden = settings.mode !== 'auto';
  }

  function readInput(input) {
    if (input.type === 'checkbox') return input.checked;
    if (input.type === 'number') {
      const n = Number(input.value);
      return Number.isFinite(n) && input.value !== '' ? n : DEFAULTS[input.dataset.key];
    }
    return input.value;
  }

  function scheduleSave(patch) {
    settings = sanitize({ ...settings, ...patch });
    document.body.dataset.mode = settings.mode;
    $('panel-single').hidden = settings.mode !== 'single';
    $('panel-auto').hidden = settings.mode !== 'auto';
    $('singleAction').hidden = settings.mode !== 'single';
    $('autoStats').hidden = settings.mode !== 'auto';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      await browser.storage.local.set(settings);
      $('saved').textContent = 'Сохранено';
      clearTimeout(savedTimer);
      savedTimer = setTimeout(() => { $('saved').textContent = ''; }, 1400);
    }, 250);
  }

  function bind() {
    for (const input of document.querySelectorAll('[data-key]')) {
      const evt = input.type === 'checkbox' ? 'change' : 'input';
      input.addEventListener(evt, () => scheduleSave({ [input.dataset.key]: readInput(input) }));
      if (input.type === 'number') {
        input.addEventListener('blur', () => { input.value = sanitize(settings)[input.dataset.key]; });
      }
    }
    for (const radio of document.querySelectorAll('input[name="mode"]')) {
      radio.addEventListener('change', () => { if (radio.checked) { scheduleSave({ mode: radio.value }); refresh(); } });
    }
    for (const radio of document.querySelectorAll('input[name="matchAll"]')) {
      radio.addEventListener('change', () => { if (radio.checked) scheduleSave({ matchAll: radio.value === 'true' }); });
    }
    for (const stepper of document.querySelectorAll('.stepper')) {
      const input = stepper.querySelector('input');
      const step = Number(stepper.dataset.step) || 1;
      for (const button of stepper.querySelectorAll('button')) {
        button.addEventListener('click', () => {
          const key = input.dataset.key;
          const [min, max] = LIMITS[key];
          const next = Math.min(max, Math.max(min, Number(settings[key]) + step * Number(button.dataset.dir)));
          input.value = next;
          scheduleSave({ [key]: next });
        });
      }
    }
    $('checkNow').addEventListener('click', async () => {
      if (tabId == null) return;
      try { await browser.tabs.sendMessage(tabId, { type: 'run-check' }); } catch { /* вкладка не готова */ }
      setTimeout(refresh, 150);
    });
    $('ocrRetry').addEventListener('click', async () => {
      $('ocrState').textContent = 'Перезапуск OCR…';
      $('ocrState').classList.remove('error');
      await browser.runtime.sendMessage({ type: 'ocr-retry' });
      refresh();
    });
  }

  // ---------- статус ----------
  function renderWords(words = []) {
    const list = $('words');
    list.replaceChildren(...words.map(({ word, found }) => {
      const li = document.createElement('li');
      li.textContent = word;
      if (found) li.classList.add('found');
      return li;
    }));
  }

  function setMessage(text, dot = '') {
    $('message').textContent = text;
    $('phaseDot').className = `dot ${dot}`;
  }

  function renderOffline(text) {
    setMessage(text);
    renderWords([]);
    $('meta').textContent = '';
    $('meta').classList.remove('error');
    $('autoStats').textContent = '';
    $('checkNow').disabled = true;
  }

  function render(status) {
    $('checkNow').disabled = Boolean(status.busy) || !settings.enabled;
    $('checkNow').textContent = status.busy ? 'Проверяю…' : 'Проверить сейчас';
    setMessage(status.message, status.ocrError ? 'error' : PHASE_DOT[status.phase] || '');
    renderWords(status.words);

    const meta = $('meta');
    meta.classList.toggle('error', Boolean(status.ocrError));
    if (status.ocrError) meta.textContent = status.ocrError;
    else if (status.preview) meta.textContent = `OCR видит: «${status.preview.slice(0, 90)}»`;
    else meta.textContent = status.checks ? 'Текст на кадре пока не распознан' : '';

    $('autoStats').textContent = `Кадров: ${status.checks} · пропусков: ${status.skips} · промотано: ${status.totalSkipped} с`;
  }

  async function renderOcrState() {
    const el = $('ocrState');
    try {
      const ocr = await browser.runtime.sendMessage({ type: 'ocr-state' });
      el.classList.toggle('error', ocr.status === 'error');
      $('ocrRetry').hidden = ocr.status !== 'error';
      el.textContent = {
        idle: settings.ocrEnabled ? 'Модель ещё не запускалась' : 'OCR выключен',
        loading: 'Загружается русская модель… это занимает несколько секунд',
        ready: 'OCR готов',
        error: `Ошибка OCR: ${ocr.error}`
      }[ocr.status] || '';
    } catch {
      el.textContent = 'Фоновая страница недоступна. Перезагрузите расширение.';
    }
  }

  async function refresh() {
    renderOcrState();
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    tabId = tab?.id ?? null;
    if (!tab?.url || !/^https?:\/\/([^/]+\.)?youtube\.com\//.test(tab.url)) {
      return renderOffline('Откройте YouTube в активной вкладке');
    }
    try {
      render(await browser.tabs.sendMessage(tab.id, { type: 'get-status' }));
    } catch {
      renderOffline('Обновите вкладку YouTube (F5), чтобы подключить расширение');
    }
  }

  async function start() {
    settings = sanitize(await browser.storage.local.get(DEFAULTS));
    fillForm();
    bind();
    await refresh();
    setInterval(refresh, 500);
  }

  start().catch((error) => {
    setMessage(`Ошибка: ${error.message || error}`, 'error');
  });
})();
