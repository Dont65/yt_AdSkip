/* Сопоставление ключевых слов. Работает и в браузере (content script), и в Node (тесты). */
(function (root) {
  'use strict';

  // Латиница и цифры, которые OCR часто путает с кириллицей.
  const LOOKALIKES = {
    a: 'а', b: 'в', c: 'с', e: 'е', h: 'н', k: 'к', m: 'м',
    o: 'о', p: 'р', t: 'т', x: 'х', y: 'у', '0': 'о', 'ё': 'е'
  };

  function normalize(text) {
    const lower = String(text || '').toLocaleLowerCase('ru-RU');
    let out = '';
    for (const ch of lower) out += LOOKALIKES[ch] || ch;
    return out;
  }

  function tokenize(text) {
    return normalize(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  }

  function editDistance(a, b) {
    if (a === b) return 0;
    const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      let diag = prev[0];
      prev[0] = i;
      for (let j = 1; j <= b.length; j++) {
        const tmp = prev[j];
        prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
        diag = tmp;
      }
    }
    return prev[b.length];
  }

  function parseKeywords(raw) {
    const list = String(raw || '')
      .split(/[,;\n]+/u)
      .map((s) => normalize(s).trim())
      .filter(Boolean);
    return [...new Set(list)];
  }

  /** Возвращает массив найденных ключевых слов (в нормализованном виде). */
  function findKeywords(text, keywords, { fuzzy = false } = {}) {
    const tokens = tokenize(text);
    if (!tokens.length) return [];
    const found = [];
    for (const keyword of keywords) {
      const allowed = fuzzy && keyword.length >= 6 ? 1 : 0;
      const hit = tokens.some((token) =>
        token === keyword || (allowed && Math.abs(token.length - keyword.length) <= allowed && editDistance(token, keyword) <= allowed)
      );
      if (hit) found.push(keyword);
    }
    return found;
  }

  const api = { normalize, tokenize, editDistance, parseKeywords, findKeywords };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AdSkipMatcher = api;
})(typeof self !== 'undefined' ? self : globalThis);
