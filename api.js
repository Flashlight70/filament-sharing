// api.js: the only place that talks to the backend (Google Apps Script web app).
// The script URL is never stored in this repo. It is passed in at runtime
// (from the device storage or from the link after "#").
'use strict';

const Api = (() => {
  // Only accept real Apps Script web app URLs. This makes sure that data
  // is never sent to any other address, even if someone pastes a wrong link.
  const URL_RE = /^https:\/\/script\.google\.com\/(?:a\/macros\/[^\/?#]+|macros)\/s\/[A-Za-z0-9_-]{20,}\/exec$/;
  const TIMEOUT_MS = 30000; // Apps Script can be slow on the first call

  let baseUrl = null;

  function clean(url) {
    return String(url || '').trim();
  }

  function isValidUrl(url) {
    return URL_RE.test(clean(url));
  }

  function setUrl(url) {
    url = clean(url);
    if (!isValidUrl(url)) throw new Error('INVALID_URL');
    baseUrl = url;
  }

  // fetch with timeout and a uniform error
  async function request(url, options) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    let res;
    try {
      res = await fetch(url, {
        ...options,
        signal: ctrl.signal,
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer'
      });
    } catch (err) {
      throw new Error(err.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK');
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) throw new Error('HTTP_' + res.status);
    let data;
    try {
      data = await res.json();
    } catch (err) {
      // Usually means the URL is wrong or the script is not shared with "anyone"
      throw new Error('NOT_JSON');
    }
    if (!data || data.ok !== true) throw new Error((data && data.error) || 'UNKNOWN');
    return data;
  }

  function needUrl() {
    if (!baseUrl) throw new Error('NO_URL');
    return baseUrl;
  }

  // Read everything: lists, filaments, people, spools
  function load() {
    return request(needUrl(), { method: 'GET' });
  }

  // One write action. Sent as text/plain so the browser does not need
  // an extra CORS check, which Apps Script cannot answer.
  function post(body) {
    return request(needUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body)
    });
  }

  return {
    isValidUrl,
    setUrl,
    hasUrl: () => !!baseUrl,
    load,
    addSpools: (person, fid, level, weight, count) =>
      post({ action: 'addSpools', person, fid, level, weight, count }),
    updateSpool: (person, spoolId, fid, level, weight) =>
      post({ action: 'updateSpool', person, spoolId, fid, level, weight }),
    deleteSpool: (person, spoolId) =>
      post({ action: 'deleteSpool', person, spoolId }),
    createAndAddSpools: (person, sel, level, weight, count) =>
      post({ action: 'createAndAddSpools', person, sel, level, weight, count }),
    // picture of a catalog filament: {url} for a link, or {data, mime} for an upload
    setImage: (fid, pic) =>
      post({ action: 'setImage', fid, url: pic.url || null, data: pic.data || null, mime: pic.mime || null })
  };
})();
