import { readFileSync } from 'node:fs';

export const frozenNow = Date.parse('2026-11-21T15:00:00Z');
export const windows = ['all_day', 'all_week', 'all_month'];
export const officialUrl = feed => 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/' + feed + '.geojson';
export const fixtureText = readFileSync(new URL('./fixture.geojson', import.meta.url), 'utf8');
export const styleText = readFileSync(new URL('./style.json', import.meta.url), 'utf8');

// Raw USGS-shaped objects are synthetic in every condition. Preserve the source's time offsets.
export function catalog(feed, source, ageMinutes = source === 'cache' ? 30 : 2) {
  const payload = JSON.parse(fixtureText);
  const generated = frozenNow - 60_000 * ageMinutes;
  const shiftMs = generated - payload.metadata.generated;
  Object.assign(payload.metadata, { generated, url: officialUrl(feed), status: 200 });
  for (const event of payload.features) {
    event.properties.time += shiftMs;
    event.properties.place += ' · ' + feed + ' · ' + source;
  }
  if (source === 'cache') {
    payload.quakelens = { schemaVersion: 1, feed, retrievedAt: generated + 1_000 };
  } else {
    payload.features[0].properties.mag = 5.9;
  }
  return payload;
}
