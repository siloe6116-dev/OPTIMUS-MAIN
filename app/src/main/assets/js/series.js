/* =========================================================
   Módulo aislado: Series (Optimus IPTV)
   Editar solo este archivo y su CSS para cambios aquí
   ========================================================= */

// ================= SERIES (módulo independiente) =================
(() => {
  const state = {
    all: [],
    filtered: [],
    category: 'all',
    visible: Infinity,
    categories: [],
    info: null
  };
  const el = id => document.getElementById(id);
  let seriesHls = null;
  let seriesUiTimer = null;
  let lastFocusedSeriesId = null;
  let lastFocusedSeriesCardEl = null;

  // Estado de reintentos por candidatos y fallback VLC para episodios
  let episodeCandidates = [];
  let episodeCandidateIdx = 0;
  let episodePlaybackToken = 0;
  let episodeFallbackTimer = null;
  let currentEpisodeUrl = '';
  let currentEpisodeTitle = 'Serie';

  // Caché por categoría y catálogo global para búsqueda instantánea
  const seriesStreamsCache = new Map();
  let allSeriesCatalog = null;
  let allSeriesCatalogPromise = null;
  let allSeriesCatalogKey = '';
  let seriesCacheKey = '';

  function getSeriesId(item) {
    return item?.series_id ?? item?.id ?? item?.stream_id ?? '';
  }

  function getProfileSeriesKey() {
    if (typeof activeProfile === 'undefined' || !activeProfile) return '';
    return normalizeServer(activeProfile.server) + '|' + (activeProfile.username || '');
  }

  function launchExternalVlcMobile(url, title = 'Serie') {
    if (!url) return false;
    try {
      if (window.AndroidPlayer && typeof window.AndroidPlayer.openExternal === 'function') {
        window.AndroidPlayer.openExternal(url, title);
        return true;
      }
      if (window.PerciaBridge && typeof window.PerciaBridge.openVlc === 'function') {
        window.PerciaBridge.openVlc(url, title);
        return true;
      }
    } catch (_) {}
    try {
      const clean = url.replace(/^https?:\/\//i, '');
      const scheme = /^https:\/\//i.test(url) ? 'https' : 'http';
      window.location.href = `intent://${clean}#Intent;scheme=${scheme};package=org.videolan.vlc;end`;
      return true;
    } catch (_) {}
    return false;
  }

  function buildEpisodeCandidates(ep) {
    const server = normalizeServer(activeProfile?.server || activeProfile?.servidor || '');
    const user = encodeURIComponent(activeProfile?.username || activeProfile?.usuario || '');
    const pass = encodeURIComponent(activeProfile?.password || activeProfile?.contrasena || '');
    const id = encodeURIComponent(ep?.id ?? '');
    const list = [];
    const pushUnique = u => {
      const s = String(u || '').trim();
      if (s && !list.includes(s)) list.push(s);
    };

    if (ep?.direct_source) pushUnique(ep.direct_source);
    if (ep?.stream_url) pushUnique(ep.stream_url);

    if (server && user && id) {
      const ext = String(ep?.container_extension || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
      const exts = [ext, 'mp4', 'm3u8', 'mkv'].filter((v, i, a) => v && a.indexOf(v) === i);
      exts.forEach(e => pushUnique(`${server}/series/${user}/${pass}/${id}.${e}`));
    }
    return list;
  }

  function clearEpisodeFallbackTimer() {
    if (episodeFallbackTimer) {
      clearTimeout(episodeFallbackTimer);
      episodeFallbackTimer = null;
    }
  }

  async function ensureAllSeriesCatalog() {
    if (typeof activeProfile === 'undefined' || !activeProfile) return [];
    const key = getProfileSeriesKey();
    if (allSeriesCatalog && allSeriesCatalogKey === key) return allSeriesCatalog;
    if (allSeriesCatalogPromise && allSeriesCatalogKey === key) return allSeriesCatalogPromise;

    allSeriesCatalogKey = key;
    allSeriesCatalogPromise = fetchJson(apiUrl(activeProfile, { action: 'get_series' }))
      .then(data => {
        if (Array.isArray(data)) {
          allSeriesCatalog = data;
          seriesStreamsCache.set(key + '|all', data);
          return data;
        }
        return [];
      })
      .catch(() => [])
      .finally(() => {
        allSeriesCatalogPromise = null;
      });

    return allSeriesCatalogPromise;
  }

  function showSeriesControls(focusPlay = false) {
    const player = el('seriesPlayer');
    if (!player) return;
    if (typeof window.showSeriesPlayerControls === 'function') {
      window.showSeriesPlayerControls(focusPlay);
      return;
    }
    player.classList.remove('series-ui-hidden', 'controls-hidden');
    clearTimeout(seriesUiTimer);
    const video = el('seriesVideo');
    if (video && !video.paused && !video.ended) {
      seriesUiTimer = setTimeout(() => player.classList.add('series-ui-hidden', 'controls-hidden'), 5000);
    }
  }

  function msg(text, type = 'info') {
    const node = el('seriesMessage');
    if (!node) return;
    node.textContent = text;
    node.className = 'message show ' + type;
  }

  function showSeriesPlayerError(text) {
    const node = el('seriesPlayerMessage');
    if (!node) return;
    node.textContent = text;
    node.classList.add('show');
  }

  function clearSeriesPlayerError() {
    const node = el('seriesPlayerMessage');
    if (!node) return;
    node.textContent = '';
    node.classList.remove('show');
  }

  function renderCategories() {
    const wrap = el('seriesCategoryList');
    if (!wrap) return;
    wrap.replaceChildren();
    const add = (name, id) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.categoryId = String(id);
      b.className = 'category-chip' + (String(state.category) === String(id) ? ' active' : '');
      b.textContent = name;
      b.addEventListener('click', () => {
        state.category = String(id);
        wrap.querySelectorAll('.category-chip').forEach(btn => btn.classList.remove('active'));
        b.classList.add('active');
        b.focus({ preventScroll: true });
        loadCatalog(id);
      });
      wrap.appendChild(b);
    };
    add('Todas', 'all');
    state.categories.forEach(c => add(c.category_name || 'Sin categoría', c.category_id ?? c.id));
  }

  async function filter() {
    const searchEl = el('seriesSearch');
    const term = searchEl ? searchEl.value.trim().toLowerCase() : '';

    if (!term) {
      state.filtered = state.all;
      state.visible = Infinity;
      renderCatalog();
      return;
    }

    const key = getProfileSeriesKey();
    let source = (allSeriesCatalog && allSeriesCatalogKey === key) ? allSeriesCatalog : null;

    if (!source) {
      msg('Buscando en todo el catálogo...', 'info');
      source = await ensureAllSeriesCatalog();
      const currentTerm = el('seriesSearch') ? el('seriesSearch').value.trim().toLowerCase() : '';
      if (currentTerm !== term) return;
      if (!source || !source.length) {
        source = state.all;
      }
      msg('Búsqueda global lista.', 'success');
    }

    state.filtered = source.filter(x =>
      String(x.name || '').toLowerCase().includes(term)
    );
    state.visible = Infinity;
    renderCatalog();
  }

  function renderCatalog() {
    const grid = el('seriesGrid');
    if (!grid) return;
    grid.replaceChildren();
    const frag = document.createDocumentFragment();

    state.filtered.forEach(item => {
      const sid = String(getSeriesId(item));
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'movie-card';
      card.dataset.seriesId = sid;

      const posterUrl = item.cover || item.stream_icon || '';
      if (posterUrl) {
        const img = document.createElement('img');
        img.className = 'series-poster';
        img.loading = 'lazy';
        img.decoding = 'async';
        img.referrerPolicy = 'no-referrer';
        img.alt = item.name || 'Serie';
        img.src = posterUrl;
        img.onerror = () => {
          const placeholder = document.createElement('div');
          placeholder.className = 'poster-placeholder';
          placeholder.textContent = '📺';
          img.replaceWith(placeholder);
        };
        card.appendChild(img);
      } else {
        const placeholder = document.createElement('div');
        placeholder.className = 'poster-placeholder';
        placeholder.textContent = '📺';
        card.appendChild(placeholder);
      }

      const name = document.createElement('div');
      name.className = 'series-name';
      name.textContent = item.name || 'Serie';

      const meta = document.createElement('div');
      meta.className = 'series-meta';
      meta.textContent = item.year || 'Ver temporadas';

      card.append(name, meta);
      card.addEventListener('click', () => {
        lastFocusedSeriesId = sid;
        lastFocusedSeriesCardEl = card;
        openSeriesDetails(item);
      });

      frag.appendChild(card);
    });

    grid.appendChild(frag);
    if (el('seriesCount')) el('seriesCount').textContent = state.filtered.length + ' series';
    if (el('seriesLoadMoreButton')) {
      el('seriesLoadMoreButton').style.display = state.visible < state.filtered.length ? 'block' : 'none';
    }

    if (!state.filtered.length) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = 'No hay series para mostrar.';
      grid.appendChild(empty);
    }
  }

  async function loadCatalog(category = 'all') {
    const cacheKey = getProfileSeriesKey() + '|' + String(category);
    if (seriesStreamsCache.has(cacheKey)) {
      state.all = seriesStreamsCache.get(cacheKey);
      filter();
      msg(state.all.length ? 'Catálogo de series listo.' : 'No hay series en esta categoría.', state.all.length ? 'success' : 'info');
      return;
    }

    msg('Cargando series...');
    if (el('seriesGrid')) el('seriesGrid').replaceChildren();
    try {
      const args = { action: 'get_series' };
      if (String(category) !== 'all') args.category_id = category;
      const data = await fetchJson(apiUrl(activeProfile, args));
      if (!Array.isArray(data)) throw new Error('Respuesta de catálogo no válida.');
      seriesStreamsCache.set(cacheKey, data);
      if (String(category) === 'all') {
        allSeriesCatalog = data;
        allSeriesCatalogKey = getProfileSeriesKey();
      }
      state.all = data;
      filter();
      msg(data.length ? 'Catálogo de series cargado.' : 'No hay series en esta categoría.', data.length ? 'success' : 'info');
    } catch (e) {
      msg('Error al cargar series: ' + (e.message || 'verifica el servidor'), 'error');
    }
  }

  async function openSeries() {
    if (typeof activeProfile === 'undefined' || !activeProfile) {
      msg('Primero conecta un perfil Xtream en SERVIDORES.', 'error');
      return;
    }
    if (el('catalogScreen')) el('catalogScreen').style.display = 'none';
    if (el('liveScreen')) el('liveScreen').style.display = 'none';
    if (el('connectionScreen')) el('connectionScreen').style.display = 'none';
    if (el('favoritesScreen')) el('favoritesScreen').style.display = 'none';
    if (el('seriesScreen')) el('seriesScreen').style.display = 'block';
    if (el('seriesGrid')) el('seriesGrid').style.display = 'grid';
    if (el('seriesCategoryList')) el('seriesCategoryList').style.display = 'flex';
    if (el('seriesSearch')) {
      el('seriesSearch').style.display = 'block';
      el('seriesSearch').value = '';
    }
    if (el('seriesDetail')) el('seriesDetail').style.setProperty('display', 'none', 'important');

    const key = getProfileSeriesKey();
    if (seriesCacheKey === key && state.all.length) {
      renderCategories();
      filter();
      msg('Catálogo de series listo.', 'success');
      ensureAllSeriesCatalog();
      window.scrollTo(0, 0);
      return;
    }

    msg('Cargando categorías...');
    try {
      const cats = await fetchJson(apiUrl(activeProfile, { action: 'get_series_categories' }));
      state.categories = Array.isArray(cats) ? cats : [];
      state.category = 'all';
      renderCategories();
      await loadCatalog('all');
      seriesCacheKey = key;
    } catch (e) {
      state.categories = [];
      state.category = 'all';
      renderCategories();
      await loadCatalog('all');
    }
    window.scrollTo(0, 0);
  }

  function restoreLastSeriesFocus() {
    let target = (lastFocusedSeriesCardEl && document.body.contains(lastFocusedSeriesCardEl))
      ? lastFocusedSeriesCardEl
      : null;
    if (!target && lastFocusedSeriesId) {
      target = Array.from(document.querySelectorAll('#seriesGrid .movie-card'))
        .find(node => node.dataset.seriesId === lastFocusedSeriesId) || null;
    }
    if (!target) return;
    setTimeout(() => {
      if (!target || !document.body.contains(target)) return;
      target.focus({ preventScroll: true });
      const r = target.getBoundingClientRect();
      let topSafe = 14;
      const nav = document.getElementById('globalFixedNav');
      if (nav) topSafe = Math.max(topSafe, nav.getBoundingClientRect().bottom + 14);
      const hdr = document.querySelector('#seriesScreen .section-sticky-header');
      if (hdr) topSafe = Math.max(topSafe, hdr.getBoundingClientRect().bottom + 14);
      const bottomSafe = window.innerHeight - 18;
      if (r.top < topSafe) {
        window.scrollBy({ top: r.top - topSafe, left: 0, behavior: 'auto' });
      } else if (r.bottom > bottomSafe) {
        window.scrollBy({ top: r.bottom - bottomSafe, left: 0, behavior: 'auto' });
      }
    }, 50);
  }

  async function openSeriesDetails(item) {
    const sid = getSeriesId(item);
    lastFocusedSeriesId = String(sid);
    msg('Cargando temporadas...');
    try {
      const data = await fetchJson(apiUrl(activeProfile, { action: 'get_series_info', series_id: sid }));
      if (!data || !data.episodes) throw new Error('El servidor no devolvió temporadas o episodios.');
      state.info = { item, data };

      if (el('seriesGrid')) el('seriesGrid').style.display = 'none';
      if (el('seriesCategoryList')) el('seriesCategoryList').style.display = 'none';
      if (el('seriesSearch')) el('seriesSearch').style.display = 'none';
      if (el('seriesLoadMoreButton')) el('seriesLoadMoreButton').style.display = 'none';
      if (el('seriesCount')) el('seriesCount').textContent = item.name || 'Serie';
      if (el('seriesDetail')) {
        el('seriesDetail').style.setProperty('display', 'grid', 'important');
        el('seriesDetail').scrollTop = 0;
      }
      if (el('seriesMessage')) el('seriesMessage').className = 'message';

      const info = el('seriesDetailContent');
      info.replaceChildren();
      const title = document.createElement('h3');
      title.textContent = item.name || 'Serie';
      const desc = document.createElement('p');
      desc.textContent = (data.info && data.info.plot) || item.plot || item.name || 'Selecciona una temporada para ver sus episodios.';

      const actions = document.createElement('div');
      actions.className = 'series-detail-actions';

      const backBtn = document.createElement('button');
      backBtn.type = 'button';
      backBtn.className = 'series-detail-back-arrow';
      backBtn.setAttribute('aria-label', 'Volver al catálogo de series');
      backBtn.textContent = '←';
      backBtn.addEventListener('click', () => closeSeriesDetail());
      actions.appendChild(backBtn);

      if (typeof PerciaFavorites !== 'undefined' && PerciaFavorites.button) {
        const favBtn = PerciaFavorites.button('series', item);
        favBtn.classList.add('detail-fav-btn');
        actions.appendChild(favBtn);
      }

      info.append(title, desc, actions);

      showSeasonsView();
    } catch (e) {
      msg('No se pudieron cargar las temporadas: ' + (e.message || 'error del servidor'), 'error');
    }
  }

  function showSeasonsView() {
    const buttons = el('seriesSeasonButtons');
    const list = el('seriesEpisodes');
    buttons.replaceChildren();
    buttons.style.display = 'flex';
    list.replaceChildren();
    list.style.display = 'none';

    const seasons = Object.keys(state.info.data.episodes || {});
    if (!seasons.length) {
      list.style.display = 'block';
      list.textContent = 'Esta serie no tiene temporadas ni episodios disponibles.';
      return;
    }

    seasons.forEach((season, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'category-chip' + (i === 0 ? ' active' : '');
      b.textContent = 'Temporada ' + season;
      b.addEventListener('click', () => {
        buttons.querySelectorAll('button').forEach(x => x.classList.remove('active'));
        b.classList.add('active');
        renderEpisodes(season);
      });
      buttons.appendChild(b);
    });

    setTimeout(() => {
      const firstSeason = buttons.querySelector('button');
      if (firstSeason) firstSeason.focus({ preventScroll: true });
    }, 40);
  }

  function renderEpisodes(season) {
    const list = el('seriesEpisodes');
    list.replaceChildren();
    list.style.display = 'flex';

    const header = document.createElement('div');
    header.className = 'series-episodes-header';

    const heading = document.createElement('h4');
    heading.textContent = 'Temporada ' + season + ' — Episodios';

    const backSeasons = document.createElement('button');
    backSeasons.type = 'button';
    backSeasons.className = 'category-chip';
    backSeasons.id = 'seriesBackToSeasonsBtn';
    backSeasons.textContent = '← Cambiar temporada';
    backSeasons.addEventListener('click', () => showSeasonsView());

    header.append(heading, backSeasons);
    list.appendChild(header);

    const episodes = state.info.data.episodes[season] || [];
    if (!episodes.length) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = 'No hay episodios en esta temporada.';
      list.appendChild(empty);
      return;
    }

    episodes.forEach((ep, i) => {
      const row = document.createElement('div');
      row.className = 'series-episode';
      row.tabIndex = 0;
      if (ep.info && ep.info.movie_image) {
        const img = document.createElement('img');
        img.src = ep.info.movie_image;
        img.alt = '';
        row.appendChild(img);
      }
      const details = document.createElement('div');
      details.className = 'series-episode-info';
      const name = document.createElement('strong');
      name.textContent = ep.title || ep.name || ('Episodio ' + (i + 1));
      const small = document.createElement('small');
      small.textContent = ep.info && ep.info.duration ? ep.info.duration : 'Episodio ' + (ep.episode_num || i + 1);
      details.append(name, small);
      const play = document.createElement('button');
      play.type = 'button';
      play.textContent = '▶';
      play.setAttribute('aria-label', 'Reproducir episodio');
      play.addEventListener('click', () => playEpisode(ep, name.textContent));
      row.append(details, play);
      list.appendChild(row);
    });

    setTimeout(() => {
      const firstPlay = list.querySelector('.series-episode button');
      if (firstPlay) firstPlay.focus({ preventScroll: true });
    }, 40);
  }

  function scheduleNextEpisodeCandidate(token, index) {
    clearEpisodeFallbackTimer();
    const nextIdx = index + 1;
    const fallbackUrl = currentEpisodeUrl || episodeCandidates[0] || '';
    if (nextIdx >= episodeCandidates.length) {
      launchExternalVlcMobile(fallbackUrl, currentEpisodeTitle);
      showSeriesPlayerError('No se pudo reproducir el episodio. Comprueba el formato y acceso del servidor.');
      return;
    }
    episodeFallbackTimer = setTimeout(() => {
      if (token !== episodePlaybackToken) return;
      playEpisodeCandidateAt(nextIdx, token);
    }, 250);
  }

  function playEpisodeCandidateAt(index, token = episodePlaybackToken) {
    const video = el('seriesVideo');
    if (!video || token !== episodePlaybackToken) return;
    if (seriesHls) {
      seriesHls.destroy();
      seriesHls = null;
    }
    episodeCandidateIdx = index;
    currentEpisodeUrl = episodeCandidates[index] || '';
    if (!currentEpisodeUrl) {
      showSeriesPlayerError('No se pudo reproducir el episodio. Comprueba el formato y acceso del servidor.');
      return;
    }

    if (/\.m3u8($|\?)/i.test(currentEpisodeUrl) && window.Hls && Hls.isSupported()) {
      seriesHls = new Hls({ enableWorker: true });
      seriesHls.loadSource(currentEpisodeUrl);
      seriesHls.attachMedia(video);
      seriesHls.on(Hls.Events.ERROR, (_, d) => {
        if (token !== episodePlaybackToken) return;
        if (d.fatal) {
          if (seriesHls) { seriesHls.destroy(); seriesHls = null; }
          scheduleNextEpisodeCandidate(token, episodeCandidateIdx);
        }
      });
    } else {
      video.src = currentEpisodeUrl;
      video.load();
    }

    const p = video.play();
    if (p && typeof p.catch === 'function') {
      p.catch(err => {
        if (token !== episodePlaybackToken) return;
        if (err && err.name === 'NotAllowedError') {
          showSeriesPlayerError('Pulsa REPRODUCIR para iniciar el episodio.');
          return;
        }
        scheduleNextEpisodeCandidate(token, episodeCandidateIdx);
      });
    }
  }

  function playEpisode(ep, title) {
    currentEpisodeTitle = title || 'Serie';
    episodeCandidates = buildEpisodeCandidates(ep);
    episodeCandidateIdx = 0;
    episodePlaybackToken += 1;
    const token = episodePlaybackToken;

    stopEpisode();
    clearSeriesPlayerError();
    el('seriesPlayerTitle').textContent = currentEpisodeTitle;
    const player = el('seriesPlayer');
    if (player && player.parentElement !== document.body) {
      document.body.appendChild(player);
    }
    if (player) {
      player.style.removeProperty('display');
      player.classList.add('active');
    }
    const video = el('seriesVideo');
    video.controls = false;
    video.removeAttribute('controls');
    video.onerror = () => {
      const p = el('seriesPlayer');
      if (!p || !p.classList.contains('active')) return;
      scheduleNextEpisodeCandidate(episodePlaybackToken, episodeCandidateIdx);
    };

    playEpisodeCandidateAt(0, token);
    showSeriesControls(true);
  }

  function stopEpisode() {
    clearEpisodeFallbackTimer();
    if (seriesHls) {
      seriesHls.destroy();
      seriesHls = null;
    }
    const v = el('seriesVideo');
    if (!v) return;
    v.pause();
    v.removeAttribute('src');
    v.load();
    currentEpisodeUrl = '';
  }

  function closeSeriesDetail() {
    const detail = el('seriesDetail');
    if (detail) detail.style.setProperty('display', 'none', 'important');
    if (el('seriesGrid')) el('seriesGrid').style.display = 'grid';
    if (el('seriesCategoryList')) el('seriesCategoryList').style.display = 'flex';
    if (el('seriesSearch')) el('seriesSearch').style.display = 'block';
    try { filter(); } catch (_) {}
    restoreLastSeriesFocus();
  }
  window.closeSeriesDetail = closeSeriesDetail;

  let seriesSearchDebounceTimer = null;
  if (el('seriesSearch')) {
    el('seriesSearch').addEventListener('input', () => {
      if (seriesSearchDebounceTimer) clearTimeout(seriesSearchDebounceTimer);
      seriesSearchDebounceTimer = setTimeout(filter, 180);
    });
  }

  if (el('openSeriesButton')) el('openSeriesButton').addEventListener('click', openSeries);
  if (el('seriesBackButton')) {
    el('seriesBackButton').addEventListener('click', () => {
      el('seriesScreen').style.display = 'none';
      el('catalogScreen').style.display = 'block';
    });
  }
  if (el('seriesDetailBack')) el('seriesDetailBack').addEventListener('click', closeSeriesDetail);
  if (el('seriesLoadMoreButton')) {
    el('seriesLoadMoreButton').addEventListener('click', () => {
      state.visible = Infinity;
      renderCatalog();
    });
  }

  if (el('seriesPlayer') && el('seriesVideo')) {
    ['pointerdown', 'touchstart', 'mousemove'].forEach(evt => {
      el('seriesPlayer').addEventListener(evt, () => showSeriesControls(false), { passive: true });
    });
    el('seriesVideo').addEventListener('play', () => {
      clearSeriesPlayerError();
      showSeriesControls(false);
    });
    el('seriesVideo').addEventListener('pause', () => {
      clearTimeout(seriesUiTimer);
      el('seriesPlayer').classList.remove('series-ui-hidden', 'controls-hidden');
    });
    el('seriesVideo').addEventListener('ended', () => {
      clearTimeout(seriesUiTimer);
      el('seriesPlayer').classList.remove('series-ui-hidden', 'controls-hidden');
    });
  }
  if (el('seriesPlayerClose')) {
    el('seriesPlayerClose').addEventListener('click', async () => {
      episodePlaybackToken += 1;
      clearTimeout(seriesUiTimer);
      clearSeriesPlayerError();
      stopEpisode();
      el('seriesPlayer').classList.remove('active', 'series-ui-hidden', 'controls-hidden');
      if (document.fullscreenElement) try { await document.exitFullscreen(); } catch (_) {}
    });
  }

  window.openSeries = openSeries;
  window.openSeriesDetails = openSeriesDetails;

  (function () {
    const searchInput = el('seriesSearch');
    const screenEl = el('seriesScreen');
    if (!searchInput || !screenEl) return;

    let vk = document.getElementById('seriesVirtualKeyboard');
    if (!vk) {
      vk = document.createElement('div');
      vk.id = 'seriesVirtualKeyboard';
      vk.innerHTML =
        '<div id="seriesVkHeader">' +
          '<span>Buscar serie:</span>' +
          '<div id="seriesVkPreview">(vacío)</div>' +
        '</div>' +
        '<div id="seriesVkKeys"></div>';
      document.body.appendChild(vk);
    }

    const keysBox = document.getElementById('seriesVkKeys');
    const preview = document.getElementById('seriesVkPreview');

    const rows = [
      ['1','2','3','4','5','6','7','8','9','0'],
      ['Q','W','E','R','T','Y','U','I','O','P'],
      ['A','S','D','F','G','H','J','K','L','Ñ'],
      ['Z','X','C','V','B','N','M','⌫','Limpiar'],
      ['Espacio','Listo','Cerrar']
    ];

    const rowEls = [];

    function syncPreview() {
      preview.textContent = searchInput.value || '(vacío)';
    }

    function triggerSearch() {
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      syncPreview();
    }

    function focusVkKey(btn) {
      if (!btn) return;
      keysBox.querySelectorAll('.vk-focused').forEach(node => node.classList.remove('vk-focused'));
      btn.classList.add('vk-focused');
      btn.focus({ preventScroll: true });
    }

    window.openSeriesKeyboard = openKeyboard;
    function openKeyboard() {
      syncPreview();
      vk.classList.add('open');
      const firstKey = keysBox.querySelector('.percia-vk-key');
      if (firstKey) setTimeout(() => focusVkKey(firstKey), 0);
    }

    function closeKeyboard(focusSearch = true) {
      keysBox.querySelectorAll('.vk-focused').forEach(node => node.classList.remove('vk-focused'));
      vk.classList.remove('open');
      if (focusSearch) setTimeout(() => searchInput.focus({ preventScroll: true }), 0);
    }

    keysBox.replaceChildren();
    rows.forEach(row => {
      const rowEl = document.createElement('div');
      rowEl.className = 'percia-vk-row';
      row.forEach(label => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'percia-vk-key' + ((label === 'Espacio' || label === 'Limpiar' || label === 'Listo' || label === 'Cerrar') ? ' wide' : '');
        btn.textContent = label;
        btn.addEventListener('click', () => {
          if (label === '⌫') {
            searchInput.value = searchInput.value.slice(0, -1);
            triggerSearch();
          } else if (label === 'Limpiar') {
            searchInput.value = '';
            triggerSearch();
          } else if (label === 'Espacio') {
            searchInput.value += ' ';
            triggerSearch();
          } else if (label === 'Listo' || label === 'Cerrar') {
            closeKeyboard(true);
          } else {
            searchInput.value += label.toLowerCase();
            triggerSearch();
          }
        });
        rowEl.appendChild(btn);
      });
      keysBox.appendChild(rowEl);
      rowEls.push(rowEl);
    });
  })();
})();

// Pantalla y acciones de Favoritos
let currentFavoritesFilter = 'all';
function renderFavorites() {
  const byId = id => document.getElementById(id);
  const grid = byId('favoritesGrid');
  if (!grid || typeof PerciaFavorites === 'undefined') return;
  grid.replaceChildren();
  const all = PerciaFavorites.all().filter(x => currentFavoritesFilter === 'all' || x.type === currentFavoritesFilter);
  if (byId('favoritesCount')) byId('favoritesCount').textContent = all.length + ' elementos';
  if (byId('favoritesEmpty')) byId('favoritesEmpty').style.display = all.length ? 'none' : 'block';
  all.forEach(entry => {
    const item = entry.item || {}, type = entry.type;
    const wrap = document.createElement('div');
    wrap.className = 'favorite-card-wrap';
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'movie-card';
    card.style.cssText = 'width:100%;text-align:left;padding:0;color:inherit;background:#14251D';
    const image = document.createElement('img');
    image.className = 'poster';
    image.loading = 'lazy';
    image.alt = item.name || 'Favorito';
    image.src = item.stream_icon || item.cover || '';
    image.onerror = () => { image.style.display = 'none'; };
    const title = document.createElement('div');
    title.className = 'movie-name';
    title.textContent = item.name || 'Elemento';
    card.append(image, title);
    card.addEventListener('click', () => {
      byId('favoritesScreen').style.display = 'none';
      if (type === 'movie') { byId('catalogScreen').style.display = 'block'; showMovieDetail?.(item); }
      else if (type === 'series') { byId('seriesScreen').style.display = 'block'; openSeriesDetails(item); }
      else if (type === 'live') { byId('liveScreen').style.display = 'block'; playLiveChannel?.(item); }
    });
    const removeButton = PerciaFavorites.button(type, item);
    removeButton.classList.add('favorite-remove-button');
    removeButton.textContent = '♥ Quitar de favoritos';
    removeButton.style.cssText = 'position:relative;top:auto;right:auto;width:100%;height:auto;margin-top:7px;padding:9px 10px;border-radius:8px;font-size:13px;background:#302020;color:#f0caca;border:1px solid #8b5555;pointer-events:auto';
    wrap.append(card, removeButton);
    grid.appendChild(wrap);
  });
}
if (document.getElementById('openFavoritesButton')) {
  document.getElementById('openFavoritesButton').addEventListener('click', () => {
    ['catalogScreen', 'liveScreen', 'seriesScreen'].forEach(id => {
      const node = document.getElementById(id);
      if (node) node.style.display = 'none';
    });
    document.getElementById('favoritesScreen').style.display = 'block';
    currentFavoritesFilter = 'all';
    document.querySelectorAll('[data-fav-filter]').forEach(b => b.classList.toggle('active', b.dataset.favFilter === 'all'));
    renderFavorites();
  });
}
if (document.getElementById('favoritesBackButton')) {
  document.getElementById('favoritesBackButton').addEventListener('click', () => {
    document.getElementById('favoritesScreen').style.display = 'none';
    document.getElementById('catalogScreen').style.display = 'block';
  });
}
document.querySelectorAll('[data-fav-filter]').forEach(b => b.addEventListener('click', () => {
  currentFavoritesFilter = b.dataset.favFilter;
  document.querySelectorAll('[data-fav-filter]').forEach(x => x.classList.toggle('active', x === b));
  renderFavorites();
}));
document.addEventListener('percia:favorites-changed', () => {
  const fav = document.getElementById('favoritesScreen');
  if (fav && fav.style.display !== 'none') renderFavorites();
});
