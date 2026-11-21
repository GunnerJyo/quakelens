(() => {
  'use strict';
  const catalog = window.QuakeLensCatalog;
  const $ = (id) => document.getElementById(id);
  const els = {period:$('period'),magnitude:$('magnitude'),magValue:$('magnitude-value'),count:$('count-stat'),strong:$('strong-stat'),largest:$('largest-stat'),largestPlace:$('largest-place'),list:$('event-list'),result:$('result-count'),updated:$('updated-at'),refresh:$('refresh'),mapMode:$('map-mode'),mapError:$('map-error'),status:$('source-status'),notice:$('data-notice')};
  const appConfig = window.QUAKELENS_CONFIG || {};
  const lastGeneration = new Map();
  let map, allFeatures = [], visibleFeatures = [], current = null, request = null, expiryTimer, selectedId = null, popup = null, awsKey = appConfig.mapKey || '', awsRegion = appConfig.region || 'us-east-1';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const number = (v, digits=0) => Number.isFinite(v) ? v.toLocaleString(undefined,{maximumFractionDigits:digits}) : '—';
  const relative = (time) => { const mins = Math.max(0,Math.round((Date.now()-time)/60000)); if(mins<1)return 'just now'; if(mins<60)return `${mins}m ago`; const hrs=Math.floor(mins/60); if(hrs<24)return `${hrs}h ago`; return `${Math.floor(hrs/24)}d ago`; };
  const depthColor = (depth) => depth < 70 ? '#f4a46f' : depth < 300 ? '#e5d184' : '#7dc7c0';
  const depthBand = (depth) => depth < 70 ? 'Shallow' : depth < 300 ? 'Intermediate' : 'Deep';

  function osmStyle() {
    return {version:8,sources:{osm:{type:'raster',tiles:['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],tileSize:256,attribution:'© OpenStreetMap contributors'}},layers:[{id:'osm',type:'raster',source:'osm'}]};
  }
  function makeMapStyle() {
    const key=awsKey, region=awsRegion;
    if(key) return `https://maps.geo.${region}.amazonaws.com/v2/styles/Standard/descriptor?key=${encodeURIComponent(key)}`;
    return osmStyle();
  }
  function setMapMode() { const aws=!!awsKey; els.mapMode.textContent=aws?'AMAZON LOCATION SERVICE':'OPEN BASEMAP'; document.querySelector('.map-credit').textContent=aws?'Map: Amazon Location Service':'Map tiles © OpenStreetMap contributors'; }
  function initMap() {
    if (!window.maplibregl) { els.mapError.hidden = false; els.mapError.textContent = 'The map renderer is unavailable. Explore the catalog in the event list.'; return; }
    setMapMode();

    try { map=new maplibregl.Map({container:'map',style:makeMapStyle(),center:[12,19],zoom:1.35,minZoom:1,maxZoom:13,renderWorldCopies:true,attributionControl:true}); } catch { els.mapError.hidden = false; els.mapError.textContent = 'The map could not initialize. The catalog is available in the event list.'; return; }
    map.addControl(new maplibregl.NavigationControl({showCompass:false}),'bottom-right');
    map.on('load',()=>{map.addSource('earthquakes',{type:'geojson',data:{type:'FeatureCollection',features:[]},cluster:true,clusterRadius:42,clusterMaxZoom:5});
      map.addLayer({id:'quake-clusters',type:'circle',source:'earthquakes',filter:['has','point_count'],paint:{'circle-color':['step',['get','point_count'],'#b8dfc9',20,'#edc077',80,'#ec8c61'],'circle-radius':['step',['get','point_count'],17,20,22,80,29],'circle-opacity':.92,'circle-stroke-width':1.5,'circle-stroke-color':'#17232b'}});
      map.addLayer({id:'quake-cluster-count',type:'symbol',source:'earthquakes',filter:['has','point_count'],layout:{'text-field':['get','point_count_abbreviated'],'text-font':['Open Sans Bold','Arial Unicode MS Bold'],'text-size':11},paint:{'text-color':'#17232b'}});
      map.addLayer({id:'quake-points',type:'circle',source:'earthquakes',filter:['!',['has','point_count']],paint:{'circle-radius':['interpolate',['linear'],['get','mag'],0,3,2,5,4,8,6,12,8,17],'circle-color':['case',['<',['get','depth'],70],'#f4a46f',['<',['get','depth'],300],'#e5d184','#7dc7c0'],'circle-opacity':.88,'circle-stroke-color':'#17232b','circle-stroke-width':1.15}});
      map.on('click','quake-points',(e)=>{const f=e.features?.[0];if(f)selectFeature(f.properties.eventId,true);});
      map.on('mouseenter','quake-points',()=>map.getCanvas().style.cursor='pointer');map.on('mouseleave','quake-points',()=>map.getCanvas().style.cursor='');
      map.on('click','quake-clusters',async (e)=>{
        const cluster = e.features?.[0];
        if (!cluster) return;
        try {
          const zoom = await map.getSource('earthquakes').getClusterExpansionZoom(cluster.properties.cluster_id);
          map.easeTo({center:cluster.geometry.coordinates, zoom});
        } catch { /* A refresh can remove a clicked cluster. */ }
      });
      map.on('mouseenter','quake-clusters',()=>map.getCanvas().style.cursor='pointer');map.on('mouseleave','quake-clusters',()=>map.getCanvas().style.cursor='');
      updateSource();
    });
    map.on('error',(e)=>{if(awsKey&&e?.sourceId===undefined){els.mapError.hidden=false;els.mapError.textContent='Amazon Location could not load this style. Check the key, region, and map read permissions.';}});
  }
  function updateSource() { if(!map?.getSource('earthquakes'))return;map.getSource('earthquakes').setData({type:'FeatureCollection',features:visibleFeatures}); }
  function updateStats() {
    els.count.textContent=number(visibleFeatures.length);els.strong.textContent=number(visibleFeatures.filter(f=>(f.properties.mag??0)>=4.5).length);
    const largest = visibleFeatures[0];
    const known = Number.isFinite(largest?.properties.mag);
    els.largest.textContent = known ? 'M ' + number(largest.properties.mag, 1) : '—';
    els.largestPlace.textContent = known ? (largest.properties.place || 'Location not reported') :
      (largest ? 'Magnitude not reported' : 'No events match these filters');
    els.result.textContent = number(visibleFeatures.length) + ' shown';
  }
  function renderList() {
    const sorted = visibleFeatures.slice(0, 100);
    if (!allFeatures.length) { els.list.innerHTML='<div class="empty-state">USGS reports no events in this feed.</div>'; return; }
    if(!sorted.length){els.list.innerHTML='<div class="empty-state">No events match this magnitude threshold in the selected window. Try lowering the filter.</div>';return;}
    els.list.innerHTML=sorted.map(f=>{const p=f.properties, color=depthColor(p.depth??0);return `<article class="event-row ${p.eventId===selectedId?'selected':''}" data-id="${esc(p.eventId)}" tabindex="0" role="button" aria-label="Magnitude ${number(p.mag,1)} earthquake, ${esc(p.place)}"><div class="mag-pill" style="--mag-color:${color}">${number(p.mag,1)}</div><div><div class="event-place">${esc(p.place||'Location not reported')}</div><div class="event-meta">${relative(p.time)} · ${number(p.depth,0)} km ${depthBand(p.depth??0).toLowerCase()}</div></div><span class="event-chevron">›</span></article>`;}).join('');
    els.list.querySelectorAll('.event-row').forEach(row=>{const go=()=>selectFeature(row.dataset.id,true);row.addEventListener('click',go);row.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();go();}});});
  }
  function applyFilters() {
    const threshold = Number(els.magnitude.value);
    els.magValue.textContent = threshold === 0 ? 'All' : 'M ' + number(threshold, 1) + '+';
    if (!current) return;
    visibleFeatures = threshold === 0 ? allFeatures :
      allFeatures.filter(feature => feature.properties.mag !== null && feature.properties.mag >= threshold);
    if (selectedId && !visibleFeatures.some(feature => feature.id === selectedId)) {
      selectedId = null;
      popup?.remove();
      popup = null;
    }
    updateStats();
    renderList();
    updateSource();
  }
  function clearCatalog() {
    current = null;
    allFeatures = [];
    visibleFeatures = [];
    selectedId = null;
    popup?.remove();
    popup = null;
    clearTimeout(expiryTimer);
    updateSource();
    for (const stat of [els.count, els.strong, els.largest]) stat.textContent = '—';
    els.largestPlace.textContent = 'No catalog loaded';
    els.result.textContent = '';
    els.updated.removeAttribute('datetime');
    els.updated.textContent = '';
  }

  function sourceStatus(status, notice) {
    els.status.textContent = status;
    document.querySelector('.topbar-meta').dataset.state = status;
    els.notice.textContent = notice;
    els.notice.hidden = !notice;
  }

  function updateAge() {
    if (!current) return;
    const age = Math.max(0, Date.now() - current.generated);
    if (age > catalog.MAX_AGE[current.status]) {
      loadFeed();
      return;
    }
    const date = new Date(current.generated);
    els.updated.dateTime = date.toISOString();
    els.updated.textContent = date.toISOString().slice(0, 16).replace('T', ' ') + ' UTC · ' +
      Math.floor(age / 60000) + 'm old';
  }

  async function loadFeed() {
    request?.abort();
    const controller = new AbortController();
    request = controller;
    clearCatalog();
    sourceStatus('LOADING', '');
    els.list.innerHTML = '<div class="loading-state"><span class="spinner"></span>Fetching catalog</div>';
    els.refresh.disabled = true;
    try {
      const result = await catalog.load(els.period.value, controller.signal);
      if (controller !== request) return;
      current = result;
      allFeatures = catalog.rankByMagnitude(result.features);
      lastGeneration.set(result.feed, result.generated);
      sourceStatus(result.status, result.status === 'CACHED'
        ? 'Showing a cached USGS snapshot. Live data is unavailable. Events after the snapshot time are missing.'
        : '');
      applyFilters();
      updateAge();
      if (current === result) {
        const expires = result.generated + catalog.MAX_AGE[result.status];
        expiryTimer = setTimeout(updateAge, Math.max(1, expires - Date.now() + 1));
      }
    } catch {
      if (controller !== request) return;
      clearCatalog();
      const last = lastGeneration.get(els.period.value);
      const history = last ? ' Last usable catalog for this window: ' +
        new Date(last).toISOString().slice(0, 16).replace('T', ' ') + ' UTC.' : '';
      sourceStatus('UNAVAILABLE', 'No current USGS feed or recent snapshot is available.' + history);
      els.list.innerHTML = '<div class="empty-state">Earthquake data is unavailable. Select Refresh to try again.</div>';
    } finally {
      if (controller === request) els.refresh.disabled = false;
    }
  }

  function selectFeature(id, fly) {
    const feature = allFeatures.find(item => item.properties.eventId === id);
    if (!feature) return;
    selectedId = id;
    renderList();
    const p = feature.properties;
    const link = p.url ? '<a class="popup-link" href="' + esc(p.url) +
      '" target="_blank" rel="noreferrer">Open USGS event details ↗</a>' : '';
    const content = '<div class="popup-title">M ' + number(p.mag, 1) + ' · ' + esc(p.place || 'Earthquake') +
      '</div><div class="popup-meta">' + new Date(p.time).toLocaleString() + '<br>Depth: ' +
      number(p.depth) + ' km (' + depthBand(p.depth) + ')</div>' + link;
    if (!map) {
      const row = Array.from(els.list.querySelectorAll('.event-row')).find(item => item.dataset.id === id);
      row?.insertAdjacentHTML('afterend', '<div class="list-detail">' + content + '</div>');
      return;
    }
    const center = feature.geometry.coordinates.slice(0, 2);
    if (fly) map.easeTo({ center, zoom: Math.max(map.getZoom(), 4.2), duration: 700 });
    popup?.remove();
    popup = new maplibregl.Popup({ closeButton: true, offset: 10, maxWidth: '260px' })
      .setLngLat(center).setHTML(content).addTo(map);
  }

  els.period.addEventListener('change', loadFeed);
  els.magnitude.addEventListener('input', applyFilters);
  els.refresh.addEventListener('click', loadFeed);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) updateAge(); });
  setInterval(updateAge, 60_000);
  initMap();
  loadFeed();
})();
