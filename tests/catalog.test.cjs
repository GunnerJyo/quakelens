const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validate, load, MAX_AGE, rankByMagnitude } = require('../site/catalog.js');

const now = Date.UTC(2026, 10, 21, 16);
const feed = 'all_week';
test('known negative magnitudes rank above unknowns without changing the source order', () => {
  const events = [null, -2, 0, null].map(mag => ({ properties: { mag } }));
  assert.deepEqual(rankByMagnitude(events).map(event => event.properties.mag), [0, -2, null, null]);
  assert.equal(events[0].properties.mag, null);
  assert.deepEqual(rankByMagnitude([events[0], events[3]]), [events[0], events[3]]);
});

function fixture(generated = now) {
  return {
    type: 'FeatureCollection', metadata: { count: 1, generated },
    quakelens: { schemaVersion: 1, feed, retrievedAt: generated },
    features: [{ type: 'Feature', id: 'synthetic-1',
      geometry: { type: 'Point', coordinates: [10, 20, 30] },
      properties: { mag: 0, time: generated - 1000, place: 'Synthetic test event',
        url: 'https://earthquake.usgs.gov/earthquakes/eventpage/synthetic-1' } }]
  };
}

test('freshness applies to source generation, including the exact boundary', () => {
  for (const status of ['LIVE', 'CACHED']) {
    const data = fixture(now - MAX_AGE[status]);
    data.quakelens.retrievedAt = now;
    assert.equal(validate(data, feed, status, now).features.length, 1);
    assert.throws(() => validate(data, feed, status, now + 1));
  }
});

test('snapshot must identify the requested window, schema and a credible retrieval time', () => {
  for (const patch of [{ feed: 'all_day' }, { schemaVersion: 2 }, { retrievedAt: null },
    { retrievedAt: now + 300001 }, { retrievedAt: now - 300001 }]) {
    const data = fixture();
    Object.assign(data.quakelens, patch);
    assert.throws(() => validate(data, feed, 'CACHED', now));
  }
  assert.throws(() => validate(fixture(now + 300001), feed, 'LIVE', now));
});

test('a genuine, timestamped empty collection differs from a damaged response', () => {
  const data = fixture();
  data.features = [];
  assert.throws(() => validate(data, feed, 'LIVE', now));
  data.metadata.count = 0;
  assert.deepEqual(validate(data, feed, 'LIVE', now).features, []);
  delete data.metadata.generated;
  assert.throws(() => validate(data, feed, 'LIVE', now));
});

test('reject entire dataset with invalid coordinates, event time, magnitude or duplicate ID', () => {
  for (const mutate of [
    d => { d.features[0].geometry.coordinates = [181, 0, 0]; },
    d => { d.features[0].geometry.coordinates = [0, -91, 0]; },
    d => { d.features[0].geometry.coordinates = [0, 0, NaN]; },
    d => { d.features[0].properties.mag = false; },
    d => { d.features[0].properties.time = now + 300001; },
    d => { d.features.push(d.features[0]); d.metadata.count++; }
  ]) {
    const data = fixture();
    mutate(data);
    assert.throws(() => validate(data, feed, 'LIVE', now));
  }
});

test('untrusted or missing event links never become navigable in the popup', () => {
  for (const url of [null, 'http://earthquake.usgs.gov/', 'https://example.invalid/',
    'https://example.invalid@earthquake.usgs.gov/earthquakes/eventpage/test']) {
    const data = fixture();
    data.features[0].properties.url = url;
    data.features[0].properties.mag = null;
    const [feature] = validate(data, feed, 'LIVE', now).features;
    assert.equal(feature.properties.url, null);
    assert.equal(feature.properties.mag, null);
  }
});

test('an invalid live response triggers exactly one same-window fallback', async () => {
  const requests = [];
  const request = async url => {
    requests.push(url);
    return requests.length === 1 ? {} : fixture(Date.now());
  };
  const result = await load(feed, new AbortController().signal, request);
  assert.equal(result.status, 'CACHED');
  assert.deepEqual(requests, [
    'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_week.geojson',
    './snapshots/all_week.geojson'
  ]);
});

test('superseded requests stop without fetching a fallback', async () => {
  const controller = new AbortController();
  let calls = 0;
  await assert.rejects(load(feed, controller.signal, async () => {
    calls++;
    controller.abort();
    throw new Error('cancelled');
  }), { name: 'AbortError' });
  assert.equal(calls, 1);
});

test('total failure stops after trying each source once', async () => {
  let calls = 0;
  await assert.rejects(load(feed, new AbortController().signal, async () => {
    calls++;
    throw new Error('offline');
  }), /unavailable/);
  assert.equal(calls, 2);
});
