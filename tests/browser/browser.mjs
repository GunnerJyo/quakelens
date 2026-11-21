import assert from 'node:assert/strict';
import path from 'node:path';
import { catalog, frozenNow, styleText, windows, officialUrl } from './fixtures.mjs';

const appOrigin = 'http://quakelens.test';
export const launchArgs = ['--disable-background-networking', '--disable-component-update', '--disable-sync',
  '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  '--host-resolver-rules=MAP * 127.0.0.1, EXCLUDE localhost', '--no-proxy-server'];

export async function openTrial(browser, site, packages, initialScenario) {
  const context = await browser.newContext({ viewport:{width:1440,height:960}, deviceScaleFactor:1,
    locale:'en-US', timezoneId:'UTC', serviceWorkers:'block', reducedMotion:'reduce' });
  const network = { scenario: initialScenario, live: [], cache: [], styles: 0, unexpected: [], errors: [] };
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    const headers = { 'access-control-allow-origin':'*', 'cache-control':'no-store' };
    const reply = (body, contentType) => route.fulfill({ body, contentType, headers });
    const data = object => reply(JSON.stringify(object), 'application/geo+json');
    if (url.origin === appOrigin) {
      const snapshot = url.pathname.match(/^\/snapshots\/(all_day|all_week|all_month)\.geojson$/);
      if (snapshot) {
        const feed = snapshot[1];
        network.cache.push(feed);
        if (network.scenario === 'no-cache') return route.fulfill({ status: 404, body: 'No test snapshot' });
        const cacheAge = {stale:61, 'cache-boundary':60}[network.scenario] ?? 30;
        return data(catalog(feed, 'cache', cacheAge));
      }
      const asset = site.get(url.pathname === '/' ? '/index.html' : url.pathname);
      if (asset) return reply(asset.body, asset.type);
      if (url.pathname.startsWith('/fonts/')) return reply(Buffer.alloc(0),'application/x-protobuf');
      if (url.pathname === '/favicon.ico') return route.fulfill({ status:204 });
    }
    if (url.hostname === 'cdn.jsdelivr.net' && /^\/npm\/maplibre-gl@5[^/]*\/dist\/maplibre-gl\.(js|css)$/.test(url.pathname)) {
      const js = url.pathname.endsWith('.js');
      return reply(js ? packages.js : packages.css, js ? 'application/javascript' : 'text/css');
    }
    if (url.hostname === 'fonts.googleapis.com') return reply('/* Offline system fonts. */','text/css');
    if (url.hostname === 'maps.geo.us-east-1.amazonaws.com' && url.pathname === '/v2/styles/Standard/descriptor') {
      network.styles++;
      return reply(styleText, 'application/json');
    }
    const feed = windows.find(period => officialUrl(period) === url.href);
    if (feed) {
      network.live.push(feed);
      const liveAge = {healthy:2, 'live-boundary':15, 'live-stale':16, 'future-boundary':-5, 'future-rejected':-6}[network.scenario];
      if (liveAge !== undefined) return data(catalog(feed,'live',liveAge));
      if (network.scenario === 'malformed') return data({ type:'InvalidPayload', features:[] });
      return route.abort('connectionrefused');
    }
    network.unexpected.push(url.origin + url.pathname);
    return route.abort('blockedbyclient');
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  page.on('pageerror', error => network.errors.push(error.message));
  // Keep performance.now, requestAnimationFrame, timers and the real renderer advancing.
  await page.clock.setFixedTime(new Date(frozenNow));
  await page.goto(appOrigin + '/', { waitUntil:'domcontentloaded' });
  return { page, context, network };
}

export async function observe(page, expected, feed, filtered = false) {
  const handle = await page.waitForFunction(({ expected, feed, filtered }) => {
    const map = window.__testMap;
    const element = id => document.getElementById(id);
    if (!map?.getLayer('quake-points') || !map.getLayer('quake-clusters') || element('refresh').disabled) return false;
    const source = element('source-status')?.textContent.trim() ?? '';
    const updated = element('updated-at')?.textContent.trim() ?? '';
    const state = source || updated;
    const rows = [...document.querySelectorAll('.event-row')];
    const first = rows[0]?.textContent || '';
    const ids = map.queryRenderedFeatures({ layers:['quake-points'] }).map(f => f.properties.eventId);
    const clusters = map.queryRenderedFeatures({ layers:['quake-clusters'] }).length;
    const unavailable = expected === 'unavailable';
    const baselineEmpty = expected === 'acceptedInvalid';
    const usable = !unavailable && !baselineEmpty;
    const validStatus = {
      unavailable: /UNAVAILABLE/i.test(state), acceptedInvalid: /^UPDATED/i.test(state),
      cache: /\bCACHED\b/i.test(state), live: /\bLIVE\b|^UPDATED/i.test(state)
    }[expected];
    const expectedRows = usable ? (filtered ? 1 : 4) : 0;
    if (!validStatus || rows.length !== expectedRows || document.querySelector('.loading-state')) return false;
    if (usable) {
      if (!first.includes(feed) || !first.includes(expected) ||
          (!filtered && (new Set(ids).size < 2 || !clusters)) ||
          (filtered && (!ids.includes('fixture-a') || ids.some(id => id !== 'fixture-a') || clusters))) return false;
    } else if (ids.length || clusters) return false;
    return { source,updated,rows:rows.length,pointIds:[...new Set(ids)],clusters,usableCatalog:usable,
      observedMs:Math.round(performance.now()), largest:element('largest-stat').textContent,
      listText:element('event-list').textContent.trim().slice(0,220) };
  }, { expected, feed, filtered });
  return handle.jsonValue();
}

export async function capture(page, out, name) {
  const note = 'CONTROLLED TEST / SYNTHETIC DATA / LOCAL GRID / ' + name.toUpperCase().replaceAll('-',' ');
  const label = await page.addStyleTag({ content:`#map::after{content:${JSON.stringify(note)};position:absolute;bottom:76px;left:18px;z-index:2;background:#101820;color:white;font:12px monospace;padding:8px;pointer-events:none}` });
  await page.screenshot({ path:path.join(out, name + '.png') });
  await label.evaluate(element => element.remove());
}

export async function verifyInteractions(page, feed, expected) {
  const slider = page.locator('#magnitude');
  await slider.focus();
  await slider.press('End');
  await slider.press('ArrowLeft');
  assert.equal(await slider.inputValue(),'5.5');
  const state = await observe(page, expected, feed, true);
  assert.match(state.largest, expected === 'cache' ? /5\.5/ : /5\.9/);
  assert.equal(state.rows,1);
  await page.locator('.event-row[data-id="fixture-a"]').click();
  await page.locator('.maplibregl-popup').waitFor();
  const title = await page.locator('.popup-title').textContent();
  assert.ok(title.includes('Synthetic test point A') && title.includes(feed) && title.includes(expected));
  assert.match(await page.locator('.popup-meta').textContent(), /12 km \(Shallow\)/);
  assert.equal(await page.locator('.popup-link').getAttribute('href'), catalog(feed, expected).features[0].properties.url);
  return { magnitudeThreshold:5.5,remainingRows:state.rows,title };
}

export async function clickCluster(page) {
  const initial = await page.evaluate(() => {
    const map = window.__testMap;
    const cluster = map.queryRenderedFeatures({ layers:['quake-clusters'] })[0];
    const point = map.project(cluster.geometry.coordinates);
    const bounds = map.getCanvas().getBoundingClientRect();
    return { x:bounds.left + point.x, y:bounds.top + point.y,
      zoom:map.getZoom(), center:map.getCenter().toArray() };
  });
  await page.mouse.click(initial.x,initial.y);
  // Sample a bounded interval in both revisions. The original uses the obsolete callback signature.
  const expanded = await page.waitForFunction(
    zoom => window.__testMap.getZoom() > zoom + 0.5, initial.zoom, { timeout:2000 }
  ).then(()=>true, error=>{ if (error.name === 'TimeoutError') return false; throw error; });
  const finalZoom = await page.evaluate(() => window.__testMap.getZoom());
  await page.evaluate(({center,zoom}) => window.__testMap.jumpTo({center,zoom}), initial);
  return {initialZoom:initial.zoom, finalZoom, expanded};
}
