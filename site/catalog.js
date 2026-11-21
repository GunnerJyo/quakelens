(() => {
  'use strict';

  const MINUTE = 60_000;
  const MAX_AGE = Object.freeze({ LIVE: 15 * MINUTE, CACHED: 60 * MINUTE });
  const CLOCK_SKEW = 5 * MINUTE;
  const MAX_BYTES = 32 * 1024 * 1024;
  const windows = new Set(['all_day', 'all_week', 'all_month']);

  function eventUrl(value) {
    if (typeof value !== 'string') return null;
    try {
      const url = new URL(value);
      return url.origin === 'https://earthquake.usgs.gov' && !url.username && !url.password &&
        url.pathname.startsWith('/earthquakes/eventpage/') ? url.href : null;
    } catch {
      return null;
    }
  }

  function timestamp(value) {
    return Number.isSafeInteger(value) && value > 0;
  }

  function validate(data, feed, status, now = Date.now()) {
    if (!windows.has(feed) || !Object.hasOwn(MAX_AGE, status)) throw new Error('Unknown catalog');
    const meta = data?.metadata;
    if (data?.type !== 'FeatureCollection' || !Array.isArray(data.features) ||
        meta?.count !== data.features.length || !timestamp(meta.generated) ||
        meta.generated > now + CLOCK_SKEW || now - meta.generated > MAX_AGE[status]) {
      throw new Error('Invalid or expired catalog');
    }
    if (meta.url != null && meta.url !== liveUrl(feed)) throw new Error('Mismatched feed');
    if (status === 'CACHED') {
      const stamp = data.quakelens;
      if (stamp?.schemaVersion !== 1 || stamp.feed !== feed || !timestamp(stamp.retrievedAt) ||
          stamp.retrievedAt > now + CLOCK_SKEW || stamp.retrievedAt < meta.generated - CLOCK_SKEW) {
        throw new Error('Invalid snapshot provenance');
      }
    }

    const ids = new Set();
    const features = data.features.map(feature => {
      const coordinates = feature?.geometry?.coordinates;
      const props = feature?.properties;
      if (feature?.type !== 'Feature' || typeof feature.id !== 'string' || !feature.id.trim() ||
          ids.has(feature.id) || feature.geometry?.type !== 'Point' ||
          !Array.isArray(coordinates) || coordinates.length < 3 ||
          !coordinates.slice(0, 3).every(Number.isFinite) ||
          Math.abs(coordinates[0]) > 180 || Math.abs(coordinates[1]) > 90 ||
          !props || !timestamp(props.time) || props.time > meta.generated + CLOCK_SKEW ||
          !(props.mag === null || Number.isFinite(props.mag)) ||
          (props.place != null && typeof props.place !== 'string')) {
        throw new Error('Invalid earthquake record');
      }
      ids.add(feature.id);
      return {
        type: 'Feature', id: feature.id,
        geometry: { type: 'Point', coordinates: coordinates.slice(0, 3) },
        properties: { eventId: feature.id, mag: props.mag, place: props.place ?? '',
          time: props.time, depth: coordinates[2], url: eventUrl(props.url) }
      };
    });
    return { status, feed, generated: meta.generated, features };
  }

  function liveUrl(feed) {
    return 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/' + feed + '.geojson';
  }

  async function readCatalog(url, signal) {
    const response = await fetch(url, { signal, cache: 'no-store', credentials: 'omit', redirect: 'error' });
    if (!response.ok || !response.body) throw new Error('Catalog request failed');
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const chunks = [];
    let size = 0;
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        size += part.value.byteLength;
        if (size > MAX_BYTES) {
          await reader.cancel();
          throw new Error('Oversize catalog');
        }
        chunks.push(decoder.decode(part.value, { stream: true }));
      }
      chunks.push(decoder.decode());
      return JSON.parse(chunks.join(''));
    } finally {
      reader.releaseLock();
    }
  }

  async function load(feed, signal, request = readCatalog) {
    if (!windows.has(feed)) throw new Error('Unknown feed');
    for (const status of ['LIVE', 'CACHED']) {
      signal.throwIfAborted();
      const url = status === 'LIVE' ? liveUrl(feed) : './snapshots/' + feed + '.geojson';
      const deadline = AbortSignal.timeout(8_000);
      try {
        const data = await request(url, AbortSignal.any([signal, deadline]));
        signal.throwIfAborted();
        return validate(data, feed, status);
      } catch {
        signal.throwIfAborted();
      }
    }
    throw new Error('Catalog unavailable');
  }

  function rankByMagnitude(features) {
    return [...features].sort((a, b) => {
      const left = a.properties.mag ?? -Infinity;
      const right = b.properties.mag ?? -Infinity;
      return left === right ? 0 : right - left;
    });
  }

  const api = Object.freeze({ MAX_AGE, validate, load, rankByMagnitude });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.QuakeLensCatalog = api;
})();
