import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { capture, clickCluster, launchArgs, observe, openTrial, verifyInteractions } from './browser.mjs';
import { catalog, fixtureText, frozenNow } from './fixtures.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const { values } = parseArgs({ options: {
  repo:{type:'string',default:path.join(here,'../..')},
  out:{type:'string',default:path.join(here,'run-results')},
  dependencies:{type:'string',default:here}, browser:{type:'string'},
  trials:{type:'string',default:'3'}, 'baseline-only':{type:'boolean',default:false}
} });
const trials = Number(values.trials);
assert.ok(Number.isInteger(trials) && trials >= 3 && trials <= 50, 'Use 3–50 trials per scenario.');
const require = createRequire(path.resolve(values.dependencies,'package.json'));
const { chromium } = require('playwright-core');
const pkg = path.dirname(require.resolve('maplibre-gl/package.json'));
const packages = { js:await readFile(path.join(pkg,'dist/maplibre-gl.js')), css:await readFile(path.join(pkg,'dist/maplibre-gl.css')) };
const revision = '530d8a444a57dff7921502f2ad38db0de67ce4df';
const sha = data => createHash('sha256').update(data).digest('hex');
const version = kind => require(kind + '/package.json').version;
const contentTypes = { '.js':'application/javascript', '.html':'text/html', '.css':'text/css', '.json':'application/json' };
const configProbe = `
  window.QUAKELENS_CONFIG={mapKey:'offline-fixture-only',region:'us-east-1'};
  const realAddSource=maplibregl.Map.prototype.addSource;
  maplibregl.Map.prototype.addSource=function(...args){window.__testMap=this;return realAddSource.apply(this,args)};`;
async function readAssets(baseline) {
  const entries = baseline
    ? execFileSync('git',['-C',values.repo,'ls-tree','-r','--name-only',revision,'site'],{encoding:'utf8'}).trim().split(/\r?\n/).map(f=>f.slice(5))
    : await readdir(path.join(values.repo,'site'),{recursive:true});
  const site = new Map();
  for (const filename of entries) {
    const name = filename.replaceAll('\\','/');
    const type = contentTypes[path.extname(name)];
    if (!type || name === 'config.js') continue;
    const body = baseline ? execFileSync('git',['-C',values.repo,'show',revision+':site/'+name])
      : await readFile(path.join(values.repo,'site',name));
    site.set('/'+name,{body,type:type+'; charset=utf-8'});
  }
  const assetSha256 = Object.fromEntries(Array.from(site,([name,asset])=>[name,sha(asset.body)]));
  site.set('/config.js',{body:configProbe,type:'application/javascript'});
  return { site,assetSha256 };
}

const targets = {baseline:await readAssets(true)};
if (!values['baseline-only']) targets.improved = await readAssets(false);
const browserPath = values.browser || process.env.BROWSER_PATH;
const out = path.resolve(values.out);
await mkdir(out,{recursive:true});
const browser = await chromium.launch({...(browserPath ? {executablePath:browserPath}:{}), headless:true,args:launchArgs});
const startedAt = new Date().toISOString();
const results = [];

function expectedState(target, scenario) {
  if (target === 'baseline') {
    if (scenario === 'malformed') return 'acceptedInvalid';
    return ['healthy','live-boundary','live-stale','future-boundary','future-rejected'].includes(scenario) ? 'live' : 'unavailable';
  }
  if (['healthy','live-boundary','future-boundary'].includes(scenario)) return 'live';
  if (['no-cache','stale'].includes(scenario)) return 'unavailable';
  return 'cache';
}

async function verifyLabel(page, target, expected, scenario) {
  if (target !== 'improved') return;
  const badge = {live:'LIVE',cache:'CACHED',unavailable:'UNAVAILABLE'}[expected];
  assert.equal((await page.locator('#source-status').innerText()).trim(),badge);
  if (expected === 'unavailable') return;
  const age = { 'live-boundary':15,'future-boundary':-5,'cache-boundary':60 }[scenario];
  const data = catalog('all_week',expected,age);
  const time = page.locator('#updated-at time, time#updated-at').first();
  const rendered = await time.getAttribute('datetime');
  assert.equal(Date.parse(rendered), data.metadata.generated, 'Displayed timestamp must identify source generation.');
  if (expected === 'cache') {
    const warning = page.locator('#data-notice');
    assert.equal(await warning.isVisible(),true);
    assert.match(await warning.innerText(),/cache|snapshot|last.known.good/i);
  }
}

async function run(target, scenario, attempt) {
  const state = expectedState(target,scenario);
  const trial = await openTrial(browser,targets[target].site,packages,scenario);
  const {page,context,network} = trial;
  try {
    const observed = await observe(page,state,'all_week');
    await verifyLabel(page,target,state,scenario);
    assert.equal(await page.locator('#map-error').isVisible(),false);
    assert.equal(network.styles,1);
    assert.deepEqual(network.live,['all_week']);
    assert.deepEqual(network.cache,target === 'improved' && state !== 'live' ? ['all_week'] : []);
    if (state === 'unavailable') {
      assert.equal(observed.rows,0);
      assert.match(observed.listText,/unavailab|could not|cannot|unable|no usable/i);
    }
    if (attempt === 1 && ['healthy','outage','no-cache','stale'].includes(scenario)) await capture(page,out,target+'-'+scenario);
    const switches = [];
    let interaction = null;
    let clusterClick = null;
    if (['healthy','outage'].includes(scenario) && observed.usableCatalog) {
      if (attempt === 1) {
        for (const feed of ['all_day','all_month','all_week']) {
          await page.locator('#period').selectOption(feed);
          const sample = await observe(page,state,feed);
          assert.ok(network.live.includes(feed));
          if (state === 'cache') assert.ok(network.cache.includes(feed));
          switches.push({feed,rows:sample.rows,renderedPointIds:sample.pointIds});
        }
        clusterClick = await clickCluster(page);
        if (target === 'improved') assert.ok(clusterClick.expanded, 'Clicking a cluster must increase map zoom.');
        await observe(page,state,'all_week');
      }
      interaction = await verifyInteractions(page,'all_week',state);
      if (attempt === 1 && scenario === 'outage') await capture(page,out,target+'-cached-details');
    }
    let recovery = null;
    let historyAfterFailure = null;
    if (scenario === 'recovery') {
      // Keep the filter set across the refresh. Restored data has a distinct time, label and magnitude.
      await page.locator('#magnitude').focus();
      await page.locator('#magnitude').press('End');
      await page.locator('#magnitude').press('ArrowLeft');
      if (target === 'improved') await observe(page,'cache','all_week',true);
      network.scenario = 'healthy';
      const before = await page.evaluate(()=>performance.now());
      await page.locator('#refresh').click();
      recovery = await observe(page,'live','all_week',true);
      await verifyLabel(page,target,'live','healthy');
      recovery.elapsedMs = Math.max(0,Math.round(recovery.observedMs-before));
      assert.equal(await page.locator('#magnitude').inputValue(),'5.5');
      assert.match(recovery.largest,/5\.9/);
      if (target === 'improved') await capture(page,out,'improved-recovered-live');
      network.scenario = 'no-cache';
      await page.locator('#refresh').click();
      await page.waitForFunction(() => /UNAVAILABLE/i.test(
        (document.querySelector('#source-status') || document.querySelector('#updated-at')).textContent
      ) && !document.querySelector('#refresh').disabled);
      if (target === 'improved') await observe(page,'unavailable','all_week');
      const sameWindow = (await page.locator('#data-notice').allTextContents())[0] || '';
      await page.locator('#period').selectOption('all_day');
      await page.waitForFunction(() => /UNAVAILABLE/i.test(
        (document.querySelector('#source-status') || document.querySelector('#updated-at')).textContent
      ) && !document.querySelector('#refresh').disabled);
      const otherWindow = (await page.locator('#data-notice').allTextContents())[0] || '';
      if (target === 'improved') {
        assert.match(sameWindow,/Last usable catalog for this window: 2026-11-21 14:58 UTC/);
        assert.doesNotMatch(otherWindow,/Last usable catalog/);
      }
      historyAfterFailure = {sameWindow,otherWindow};
    }
    assert.deepEqual(network.errors,[]);
    assert.deepEqual(network.unexpected,[]);
    const record = {target,scenario,attempt,expected:state,...observed,
      timeToUsableCatalogMs:observed.usableCatalog ? observed.observedMs : null,
      windowSwitches:switches,clusterClick,interaction,recovery,historyAfterFailure,
      liveRequests:network.live,snapshotRequests:network.cache};
    results.push(record);
    console.log(`${target} / ${scenario} / ${attempt}: ${observed.rows} rows, ${observed.pointIds.length} distinct points, ${observed.observedMs} ms`);
  } catch (error) {
    console.error(`${target}/${scenario}/${attempt}`, {source:await page.locator('#source-status').allTextContents(),updated:await page.locator('#updated-at').allTextContents(),notice:await page.locator('#data-notice').allTextContents(),network});
    throw error;
  } finally { await context.close(); }
}

try {
  for (let n=1;n<=trials;n++) {
    const scenarios = n % 2 ? ['healthy','outage'] : ['outage','healthy'];
    for (const scenario of scenarios) {
      const names = Object.keys(targets);
      if ((n + (scenario === 'outage' ? 1 : 0)) % 2 === 0) names.reverse();
      for (const name of names) await run(name,scenario,n);
    }
  }
  for (const scenario of ['malformed','no-cache','stale','recovery','live-boundary','live-stale','cache-boundary','future-boundary','future-rejected']) {
    for (const name of Object.keys(targets)) await run(name,scenario,1);
  }
  const summary = [];
  const median = xs => xs.length ? (xs[Math.floor(xs.length/2)]+xs[Math.floor((xs.length-1)/2)])/2 : null;
  for (const target of Object.keys(targets)) {
    for (const scenario of ['healthy','outage']) {
      const cases=results.filter(r=>r.target===target && r.scenario===scenario);
      const times=cases.filter(r=>r.usableCatalog).map(r=>r.timeToUsableCatalogMs).sort((a,b)=>a-b);
      summary.push({target,scenario,usable:times.length,trials:cases.length,medianMs:median(times),samplesMs:times});
    }
  }
  const report={startedAt,completedAt:new Date().toISOString(),baselineRevision:revision,
    siteAssetSha256:Object.fromEntries(Object.entries(targets).map(([name,t])=>[name,t.assetSha256])),
    fixtureSha256:sha(fixtureText),frozenApplicationTime:new Date(frozenNow).toISOString(),
    browsers:{chromium:browser.version(),playwright:version('playwright-core'),maplibre:version('maplibre-gl')},
    host:{os:os.platform(),release:os.release(),node:process.version},viewport:[1440,960],
    trialCount:results.length,trialsPerPrimaryCondition:trials,summary,results};
  await writeFile(path.join(out,'results.json'),JSON.stringify(report,null,2)+'\n');
  const lines=['# Controlled browser comparison','',`Run started ${startedAt}. The fixed application clock was ${report.frozenApplicationTime}.`,'',
    '| Revision | Initial condition | Usable catalogs | Median time to usable catalog |','|---|---|---:|---:|',
    ...summary.map(s=>`| ${s.target} | ${s.scenario} | ${s.usable}/${s.trials} | ${s.medianMs===null?'—':s.medianMs+' ms'} |`),'',
    `All ${results.length} browser trials completed. Conditions and per-trial assertions are recorded in results.json. Measurements include the local renderer and polling overhead.`,'',
    'This was an isolated local experiment with an explicitly synthetic four-event catalog and a local map grid. No browser request was forwarded. This establishes behavior under the injected faults. Production availability, real service latency and Lambda execution are outside this experiment.',''];
  await writeFile(path.join(out,'summary.md'),lines.join('\n'));
} finally { await browser.close(); }
