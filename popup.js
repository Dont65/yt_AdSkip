(() => {
  'use strict';
  const DEFAULTS = { enabled: true, skipSeconds: 1, scanIntervalMs: 100, cooldownMs: 100, adExitGraceMs: 2500, ocrEnabled: true };
  const $ = (id) => document.getElementById(id);
  let activeTabId = null;

  function readForm() {
    return {
      enabled: $('enabled').checked,
      skipSeconds: 1,
      scanIntervalMs: Math.max(100, Math.min(10000, Number($('scanIntervalMs').value) || DEFAULTS.scanIntervalMs)),
      ocrEnabled: $('ocrEnabled').checked
    };
  }

  function render(status) {
    if (!status) return;
    $('ooo').classList.toggle('found', Boolean(status.found?.ooo));
    $('reklama').classList.toggle('found', Boolean(status.found?.reklama));
    const count = Number(Boolean(status.found?.ooo)) + Number(Boolean(status.found?.reklama));
    const active = status.lastEvent?.includes('Активная промотка');
    $('modeBadge').textContent = active ? 'Промотка' : count ? `${count}/2 найдено` : 'Ожидание';
    $('pageStatus').textContent = status.lastEvent || `${count} из 2 условий найдено`;
    $('details').textContent = status.ocrError || (status.scanning ? 'Распознавание кадра…' : `Найдено условий: ${count}/2`);
    $('onlineDot').classList.toggle('offline', Boolean(status.ocrError));
  }

  async function getActiveStatus() {
    const tabs = await browser.tabs.query({ active: true, currentWindow: true });
    const tab = tabs[0];
    activeTabId = tab?.id;
    if (!tab?.url?.includes('youtube.com/')) return null;
    try { return await browser.tabs.sendMessage(tab.id, { type: 'get-status' }); } catch { return null; }
  }

  async function save() {
    const settings = readForm();
    await browser.storage.local.set(settings);
    if (activeTabId) {
      try { await browser.tabs.sendMessage(activeTabId, { type: 'set-settings', settings }); } catch { /* tab may have navigated */ }
    }
    $('pageStatus').textContent = settings.enabled ? 'Настройки сохранены' : 'Расширение выключено';
  }

  async function start() {
    const settings = { ...DEFAULTS, ...(await browser.storage.local.get(DEFAULTS)) };
    $('enabled').checked = settings.enabled;
    $('skipSeconds').value = 1;
    $('skipSeconds').disabled = true;
    $('scanIntervalMs').value = settings.scanIntervalMs;
    $('ocrEnabled').checked = settings.ocrEnabled;
    $('save').addEventListener('click', save);
    render(await getActiveStatus());
  }
  start().catch((error) => { $('pageStatus').textContent = `Ошибка: ${error.message}`; });
})();
