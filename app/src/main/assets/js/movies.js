/* =========================================================
   Módulo aislado: Películas (Optimus IPTV)
   ========================================================= */

const MOVIE_PROGRESS_KEY = 'optimus_movie_progress_v1';
const CONTINUE_CATEGORY_ID = '__continue_watching__';

let allVodCatalog = null;
let allVodCatalogPromise = null;
let allVodCatalogKey = '';
let activeMovieCategoryId = '';

function getMovieId(movie) {
  if (!movie) return '';
  return String(movie.stream_id ?? movie.id ?? movie.name ?? '').trim();
}

function getMovieProgressMap() {
  try {
    const raw = localStorage.getItem(MOVIE_PROGRESS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (_) {
    return {};
  }
}

function saveMovieProgressMap(map) {
  try {
    localStorage.setItem(MOVIE_PROGRESS_KEY, JSON.stringify(map));
  } catch (_) {}
}

function saveMovieProgress(movie, currentTime, duration) {
  const id = getMovieId(movie);
  const cur = Number(currentTime) || 0;
  const dur = Number(duration) || 0;
  if (!id || cur < 10) return;

  const map = getMovieProgressMap();
  if (dur > 0 && cur / dur >= 0.95) {
    delete map[id];
  } else {
    map[id] = {
      currentTime: cur,
      duration: dur,
      updatedAt: Date.now()
    };
  }
  saveMovieProgressMap(map);
}

function getContinueWatchingMovies(catalog) {
  const map = getMovieProgressMap();
  const list = Array.isArray(catalog) ? catalog : [];
  return list
    .map(movie => {
      const entry = map[getMovieId(movie)];
      if (!entry || !entry.currentTime || entry.currentTime < 10) return null;
      const ratio = entry.duration ? entry.currentTime / entry.duration : 0;
      if (ratio >= 0.95) return null;
      return { movie, updatedAt: entry.updatedAt || 0 };
    })
    .filter(Boolean)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map(item => item.movie);
}

function getProfileVodKey() {
  if (!activeProfile) return '';
  const server = normalizeServer(activeProfile.server || activeProfile.servidor || '');
  const user = String(activeProfile.username || activeProfile.usuario || '').trim();
  return server + '|' + user;
}

async function ensureAllVodCatalog() {
  if (!activeProfile) return [];
  const key = getProfileVodKey();
  if (allVodCatalog && allVodCatalogKey === key) return allVodCatalog;
  if (allVodCatalogPromise && allVodCatalogKey === key) return allVodCatalogPromise;

  allVodCatalogKey = key;
  allVodCatalogPromise = fetchJson(apiUrl(activeProfile, { action: 'get_vod_streams' }))
    .then(data => {
      if (Array.isArray(data)) {
        allVodCatalog = data;
        vodCache.set(key + '|all', data);
        if (activeMovieCategoryId === CONTINUE_CATEGORY_ID) {
          loadContinueWatchingMovies();
        }
        return data;
      }
      return [];
    })
    .catch(() => [])
    .finally(() => {
      allVodCatalogPromise = null;
    });

  return allVodCatalogPromise;
}

async function loadMovieCategories() {
  if (!activeProfile) return;

  message('catalogMessage', 'Cargando...', 'info');

  try {
    const data = await fetchJson(apiUrl(activeProfile, {
      action: 'get_vod_categories'
    }));

    if (!Array.isArray(data)) throw new Error('Respuesta no válida.');

    const vodCatalogPromise = ensureAllVodCatalog();
    const initialCatalog = allVodCatalog || [];
    const continueItems = getContinueWatchingMovies(initialCatalog);

    renderCategories(data, continueItems.length > 0);
    const firstCat = data.length
      ? String(data[0].category_id ?? data[0].id ?? '')
      : '';

    if (firstCat) {
      await loadMovies(firstCat);
    } else {
      $('movieGrid')?.replaceChildren();
      message('catalogMessage', 'Selecciona una categoría.', 'info');
    }

    vodCatalogPromise.then(fullList => {
      const hasContinue = getContinueWatchingMovies(fullList).length > 0;
      const chip = document.querySelector(`#categoryList .category-chip[data-category-id="${CONTINUE_CATEGORY_ID}"]`);
      if (hasContinue && !chip) {
        const activeId = activeMovieCategoryId || firstCat;
        renderCategories(data, true, activeId);
      }
    });
  } catch (error) {
    $('categoryList')?.replaceChildren();
    message('catalogMessage', 'No se pudieron cargar categorías: ' + error.message, 'error');
  }
}
window.loadMovieCategories = loadMovieCategories;

function renderCategories(categories, showContinueChip = false, selectedId = '') {
  const categoryList = $('categoryList');
  if (!categoryList) return;
  categoryList.replaceChildren();

  if (showContinueChip) {
    addCategoryButton(
      'Continuar viendo',
      CONTINUE_CATEGORY_ID,
      selectedId === CONTINUE_CATEGORY_ID
    );
  }

  categories.forEach((category, idx) => {
    const id = String(category.category_id ?? category.id ?? '');
    const name = category.category_name || category.name || 'Categoría';
    if (!id) return;
    const isActive = selectedId ? id === selectedId : (!showContinueChip && idx === 0);
    addCategoryButton(name, id, isActive);
  });
}

function addCategoryButton(label, id, isActive = false) {
  const categoryList = $('categoryList');
  if (!categoryList) return;

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'category-chip' + (isActive ? ' active' : '');
  button.textContent = label;
  button.dataset.categoryId = id;
  button.addEventListener('click', () => {
    document.querySelectorAll('#categoryList .category-chip').forEach(btn => btn.classList.remove('active'));
    button.classList.add('active');
    if (id === CONTINUE_CATEGORY_ID) {
      loadContinueWatchingMovies();
    } else {
      loadMovies(id);
    }
  });

  categoryList.appendChild(button);
}

async function loadContinueWatchingMovies() {
  activeMovieCategoryId = CONTINUE_CATEGORY_ID;
  visibleMovies = Infinity;
  const loadMoreBtn = $('loadMoreButton');
  if (loadMoreBtn) loadMoreBtn.style.display = 'none';
  const movieSearch = $('movieSearch');
  if (movieSearch) movieSearch.value = '';
  if ($('globalSearchInput')) $('globalSearchInput').value = '';

  const source = allVodCatalog || await ensureAllVodCatalog();
  const items = getContinueWatchingMovies(source);
  allMovies = items;
  filteredMovies = items;
  renderMovies();
  message(
    'catalogMessage',
    items.length ? `Continuar viendo (${items.length}).` : 'No hay películas pendientes por continuar.',
    items.length ? 'success' : 'info'
  );
}

const vodCache = new Map();
async function loadMovies(categoryId) {
  if (!activeProfile) return;
  if (categoryId === CONTINUE_CATEGORY_ID) {
    await loadContinueWatchingMovies();
    return;
  }

  activeMovieCategoryId = String(categoryId);
  const cacheKey = getProfileVodKey() + '|' + String(categoryId);
  visibleMovies = Infinity;
  const loadMoreBtn = $('loadMoreButton');
  if (loadMoreBtn) loadMoreBtn.style.display = 'none';

  if (vodCache.has(cacheKey)) {
    allMovies = vodCache.get(cacheKey);
    await applyMovieSearch();
    message('catalogMessage', allMovies.length ? 'Películas listas.' : 'Sin películas.', allMovies.length ? 'success' : 'info');
    return;
  }

  $('movieGrid')?.replaceChildren();
  message('catalogMessage', 'Cargando películas...', 'info');

  try {
    const extra = { action: 'get_vod_streams' };
    if (categoryId && categoryId !== 'all') extra.category_id = categoryId;

    const data = await fetchJson(apiUrl(activeProfile, extra));
    if (!Array.isArray(data)) throw new Error('Respuesta no válida.');

    vodCache.set(cacheKey, data);
    allMovies = data;
    await applyMovieSearch();

    message('catalogMessage', data.length ? 'Películas cargadas.' : 'Sin películas.', data.length ? 'success' : 'info');
  } catch (error) {
    message('catalogMessage', 'Error al cargar películas: ' + error.message, 'error');
  }
}

let searchRequestSeq = 0;
async function applyMovieSearch() {
  const seq = ++searchRequestSeq;
  const term = ($('movieSearch')?.value || '').trim().toLowerCase();

  if (!term) {
    filteredMovies = allMovies;
    visibleMovies = Infinity;
    renderMovies();
    return;
  }

  const key = getProfileVodKey();
  let source = (allVodCatalog && allVodCatalogKey === key) ? allVodCatalog : null;

  if (!source) {
    message('catalogMessage', 'Buscando en todo el catálogo...', 'info');
    source = await ensureAllVodCatalog();
    if (seq !== searchRequestSeq) return;
    if (!source || !source.length) {
      source = allMovies;
    }
    message('catalogMessage', 'Búsqueda global lista.', 'success');
  }

  filteredMovies = source.filter(movie =>
    String(movie.name || '').toLowerCase().includes(term)
  );

  visibleMovies = Infinity;
  renderMovies();
}

let searchDebounceTimer = null;
$('movieSearch')?.addEventListener('input', () => {
  if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
  searchDebounceTimer = setTimeout(applyMovieSearch, 180);
});

let posterObserver = null;
function getPosterObserver() {
  if (posterObserver) return posterObserver;
  if (!('IntersectionObserver' in window)) return null;
  posterObserver = new IntersectionObserver((entries, obs) => {
    entries.forEach(entry => {
      if (!entry.isIntersecting) return;
      const img = entry.target;
      const src = img.dataset.src;
      if (src) {
        img.src = src;
        delete img.dataset.src;
      }
      obs.unobserve(img);
    });
  }, { root: null, rootMargin: '250px 0px', threshold: 0.01 });
  return posterObserver;
}

function renderMovies() {
  const grid = $('movieGrid');
  if (!grid) return;
  if (posterObserver) posterObserver.disconnect();
  grid.replaceChildren();

  const items = filteredMovies;
  const movieCount = $('movieCount');
  if (movieCount) movieCount.textContent = filteredMovies.length + ' películas';

  const obs = getPosterObserver();
  const frag = document.createDocumentFragment();

  items.forEach((movie, idx) => {
    const card = document.createElement('div');
    card.className = 'movie-card';
    card.tabIndex = 0;

    const posterUrl = movie.stream_icon || movie.cover || movie.poster || '';
    if (posterUrl) {
      const img = document.createElement('img');
      img.className = 'poster';
      img.alt = movie.name || 'Película';
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';

      if (idx < 18 || !obs) {
        img.fetchPriority = idx < 18 ? 'high' : 'low';
        img.src = posterUrl;
      } else {
        img.dataset.src = posterUrl;
        obs.observe(img);
      }

      img.onerror = () => {
        const placeholder = document.createElement('div');
        placeholder.className = 'poster-placeholder';
        placeholder.textContent = '🎬';
        img.replaceWith(placeholder);
      };

      card.appendChild(img);
    } else {
      const placeholder = document.createElement('div');
      placeholder.className = 'poster-placeholder';
      placeholder.textContent = '🎬';
      card.appendChild(placeholder);
    }

    const title = document.createElement('div');
    title.className = 'movie-name';
    title.textContent = movie.name || 'Película';

    card.append(title);
    card.addEventListener('click', () => showMovieDetail(movie));

    frag.appendChild(card);
  });

  grid.appendChild(frag);

  const loadMoreBtn = $('loadMoreButton');
  if (loadMoreBtn) {
    loadMoreBtn.style.display = visibleMovies < filteredMovies.length ? 'block' : 'none';
  }

  if (!filteredMovies.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = 'Sin resultados';
    grid.appendChild(empty);
  }
}

$('loadMoreButton')?.addEventListener('click', () => {
  visibleMovies = Infinity;
  renderMovies();
});

function showMovieDetail(movie) {
  selectedMovie = movie;
  const detailTitle = $('detailTitle');
  const detailDescription = $('detailDescription');
  const detailPoster = $('detailPoster');
  if (detailTitle) detailTitle.textContent = movie.name || 'Película';
  if (detailDescription) detailDescription.textContent = movie.plot || movie.description || '';
  const detailPosterUrl = movie.stream_icon || movie.cover || movie.poster || '';
  if (detailPoster) {
    detailPoster.src = detailPosterUrl;
    detailPoster.style.display = detailPosterUrl ? 'block' : 'none';
  }

  const detail = $('movieDetail');
  if (!detail) return;
  const actionsBox = detail.querySelector('.detail-actions') || detail.querySelector(':scope > div');
  if (actionsBox && typeof PerciaFavorites !== 'undefined' && PerciaFavorites.button) {
    detail.querySelectorAll('.detail-fav-btn').forEach(el => el.remove());
    const favBtn = PerciaFavorites.button('movie', movie);
    favBtn.classList.add('detail-fav-btn', 'secondary', 'full');
    const closeBtn = actionsBox.querySelector('#closeDetail');
    if (closeBtn) actionsBox.insertBefore(favBtn, closeBtn);
    else actionsBox.appendChild(favBtn);
  }

  detail.classList.add('active');
  detail.style.display = 'flex';
  setTimeout(() => $('prepareMovieButton')?.focus(), 40);
}

function hideMovieDetail() {
  const detail = $('movieDetail');
  if (!detail) return;
  detail.classList.remove('active');
  detail.style.display = 'none';
}

$('closeDetail')?.addEventListener('click', hideMovieDetail);
$('movieDetail')?.addEventListener('click', event => {
  if (event.target === $('movieDetail')) hideMovieDetail();
});

function buildMovieCandidates(movie) {
  const candidates = [];
  const pushUnique = u => {
    const s = String(u || '').trim();
    if (s && !candidates.includes(s)) candidates.push(s);
  };

  if (movie.direct_source) pushUnique(movie.direct_source);
  if (movie.stream_url) pushUnique(movie.stream_url);

  const server = normalizeServer(activeProfile?.server || activeProfile?.servidor || '');
  const user = String(activeProfile?.username || activeProfile?.usuario || '').trim();
  const pass = String(activeProfile?.password || activeProfile?.contrasena || '');
  const id = movie.stream_id;

  if (!server || !user || !id) {
    if (!candidates.length) {
      throw new Error('No se encontró el identificador de reproducción de esta película.');
    }
    return candidates;
  }

  const ext = String(movie.container_extension || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
  const exts = [ext, 'mp4', 'm3u8', 'mkv'].filter((v, i, a) => v && a.indexOf(v) === i);

  exts.forEach(e => {
    pushUnique(
      server + '/movie/' +
      encodeURIComponent(user) + '/' +
      encodeURIComponent(pass) + '/' +
      encodeURIComponent(id) + '.' + e
    );
  });

  return candidates;
}

let movieCandidates = [];
let movieCandidateIdx = 0;
let moviePlaybackToken = 0;
let movieFallbackTimer = null;
let playingMovie = null;
let movieHasStarted = false;
let movieVlcTriggeredToken = 0;

function launchMovieExternalVlc(url, title = 'Película', allowIntent = false) {
  if (!url || movieHasStarted) return false;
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
  if (!allowIntent) return false;
  try {
    const clean = url.replace(/^https?:\/\//i, '');
    const scheme = /^https:\/\//i.test(url) ? 'https' : 'http';
    window.location.href = `intent://${clean}#Intent;scheme=${scheme};package=org.videolan.vlc;end`;
    return true;
  } catch (_) {}
  return false;
}

function clearMovieFallbackTimer() {
  if (movieFallbackTimer) {
    clearTimeout(movieFallbackTimer);
    movieFallbackTimer = null;
  }
}

function showPlayerMessage(text) {
  const el = $('moviePlayerMessage');
  if (!el) return;
  el.textContent = text;
  el.classList.add('show');
}
function clearPlayerMessage() {
  const el = $('moviePlayerMessage');
  if (!el) return;
  el.textContent = '';
  el.classList.remove('show');
}
function stopMoviePlayback() {
  clearMovieFallbackTimer();
  if (movieHls) {
    movieHls.destroy();
    movieHls = null;
  }
  const video = $('movieVideo');
  if (!video) return;
  video.pause();
  video.removeAttribute('src');
  video.load();
  currentMovieUrl = '';
}
let movieControlsTimer = null;
function showMovieControls(focusPlay = false) {
  const screen = $('moviePlayerScreen');
  if (!screen) return;
  screen.classList.remove('controls-hidden');
  if (movieControlsTimer) clearTimeout(movieControlsTimer);
  movieControlsTimer = setTimeout(() => {
    if (screen.classList.contains('active')) screen.classList.add('controls-hidden');
  }, 5000);
  if (focusPlay) {
    setTimeout(() => $('moviePlayPauseBtn')?.focus({ preventScroll: true }), 40);
  }
}

function scheduleNextMovieCandidate(token, index, errorCode = 0) {
  clearMovieFallbackTimer();
  if (token !== moviePlaybackToken || movieHasStarted) return;

  const nextIdx = index + 1;
  if (nextIdx >= movieCandidates.length) {
    const fallbackUrl = currentMovieUrl || movieCandidates[0] || '';
    const title = playingMovie?.name || 'Película';
    const isHardCodecOrSrcError = errorCode === 4 || errorCode === 3;
    if (movieVlcTriggeredToken !== token) {
      movieVlcTriggeredToken = token;
      launchMovieExternalVlc(fallbackUrl, title, isHardCodecOrSrcError);
    }
    showPlayerMessage('No se pudo reproducir la película. Pulsa REPRODUCIR o comprueba el formato en este dispositivo.');
    return;
  }
  movieFallbackTimer = setTimeout(() => {
    if (token !== moviePlaybackToken || movieHasStarted) return;
    playMovieCandidateAt(nextIdx, token);
  }, 900);
}

function playMovieCandidateAt(index, token = moviePlaybackToken) {
  const video = $('movieVideo');
  if (!video || token !== moviePlaybackToken) return;
  if (index >= movieCandidates.length) {
    scheduleNextMovieCandidate(token, movieCandidates.length, video.error?.code || 0);
    return;
  }

  clearMovieFallbackTimer();
  movieCandidateIdx = index;
  currentMovieUrl = movieCandidates[index];

  if (movieHls) {
    movieHls.destroy();
    movieHls = null;
  }

  const savedEntry = playingMovie ? getMovieProgressMap()[getMovieId(playingMovie)] : null;
  const resumeAt = savedEntry && savedEntry.currentTime >= 10 ? savedEntry.currentTime : 0;

  const applyResumeTime = () => {
    if (resumeAt > 0 && Number.isFinite(video.duration) && resumeAt < video.duration - 5) {
      try { video.currentTime = resumeAt; } catch (_) {}
    }
  };

  video.removeEventListener('loadedmetadata', applyResumeTime);
  video.addEventListener('loadedmetadata', applyResumeTime, { once: true });

  const isHls = /\.m3u8($|\?)/i.test(currentMovieUrl);
  if (isHls && window.Hls && Hls.isSupported()) {
    movieHls = new Hls({ enableWorker: true });
    movieHls.loadSource(currentMovieUrl);
    movieHls.attachMedia(video);
    movieHls.on(Hls.Events.ERROR, (_, data) => {
      if (token !== moviePlaybackToken || movieHasStarted) return;
      if (data.fatal) {
        if (movieHls) { movieHls.destroy(); movieHls = null; }
        scheduleNextMovieCandidate(token, movieCandidateIdx, 4);
      }
    });
  } else {
    video.src = currentMovieUrl;
    video.load();
  }

  const playPromise = video.play();
  if (playPromise && typeof playPromise.catch === 'function') {
    playPromise.catch(err => {
      if (token !== moviePlaybackToken || movieHasStarted) return;
      if (err && err.name === 'NotAllowedError') {
        showPlayerMessage('Pulsa REPRODUCIR en los controles para iniciar la película.');
        return;
      }
      scheduleNextMovieCandidate(token, movieCandidateIdx, video.error?.code || 0);
    });
  }
}

(function bindMovieProgressListeners() {
  const video = $('movieVideo');
  if (!video) return;
  let lastSavedAt = 0;

  const persist = (force = false) => {
    if (!playingMovie) return;
    const now = Date.now();
    if (!force && now - lastSavedAt < 5000) return;
    lastSavedAt = now;
    saveMovieProgress(playingMovie, video.currentTime, video.duration);
  };

  video.addEventListener('playing', () => {
    movieHasStarted = true;
    clearMovieFallbackTimer();
    clearPlayerMessage();
  });
  video.addEventListener('canplay', () => {
    clearMovieFallbackTimer();
  });
  video.addEventListener('timeupdate', () => persist(false));
  video.addEventListener('pause', () => persist(true));
  video.addEventListener('ended', () => {
    if (!playingMovie) return;
    const map = getMovieProgressMap();
    delete map[getMovieId(playingMovie)];
    saveMovieProgressMap(map);
  });
})();

$('movieVideo')?.addEventListener('error', event => {
  const screen = $('moviePlayerScreen');
  if (!screen || !screen.classList.contains('active')) return;
  if (!movieCandidates.length || movieHasStarted) return;
  const code = event?.currentTarget?.error?.code || 0;
  scheduleNextMovieCandidate(moviePlaybackToken, movieCandidateIdx, code);
});

async function openMoviePlayer(movie) {
  const screen = $('moviePlayerScreen');
  playingMovie = movie;
  movieHasStarted = false;
  const titleEl = $('moviePlayerTitle');
  if (titleEl) titleEl.textContent = movie.name || 'PERCIA IPTV';
  hideMovieDetail();
  clearPlayerMessage();
  moviePlaybackToken += 1;
  const token = moviePlaybackToken;
  stopMoviePlayback();

  try {
    movieCandidates = buildMovieCandidates(movie);
    currentMovieUrl = movieCandidates[0] || '';
  } catch (error) {
    screen?.classList.add('active');
    showMovieControls(true);
    showPlayerMessage(error.message);
    return;
  }

  screen?.classList.add('active');
  if (typeof window.showMoviePlayerControls === 'function') {
    window.showMoviePlayerControls(true);
  } else {
    showMovieControls(true);
  }
  playMovieCandidateAt(0, token);
}

let closingMoviePlayer = false;
async function closeMoviePlayer() {
  if (closingMoviePlayer) return;
  closingMoviePlayer = true;
  try {
    moviePlaybackToken += 1;
    movieHasStarted = false;
    const video = $('movieVideo');
    if (playingMovie && video) {
      saveMovieProgress(playingMovie, video.currentTime, video.duration);
    }
    playingMovie = null;
    if (movieControlsTimer) clearTimeout(movieControlsTimer);
    movieControlsTimer = null;
    movieCandidates = [];
    movieCandidateIdx = 0;
    stopMoviePlayback();
    $('moviePlayerScreen')?.classList.remove('active', 'controls-hidden');
    if (document.fullscreenElement && document.exitFullscreen) {
      try { await document.exitFullscreen(); } catch (_) {}
    }
    try {
      if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock();
    } catch (_) {}
    if (activeMovieCategoryId === CONTINUE_CATEGORY_ID) {
      loadContinueWatchingMovies();
    }
  } finally {
    closingMoviePlayer = false;
  }
}
window.closeMoviePlayer = closeMoviePlayer;

$('prepareMovieButton')?.addEventListener('click', () => {
  if (selectedMovie) openMoviePlayer(selectedMovie);
});
$('closeMoviePlayer')?.addEventListener('click', closeMoviePlayer);
$('movieExitBtn')?.addEventListener('click', closeMoviePlayer);

/* ================= Teclado virtual D-pad ================= */
(function () {
  const vk = document.getElementById('perciaVirtualKeyboard');
  const keysBox = document.getElementById('perciaVkKeys');
  const preview = document.getElementById('perciaVkPreview');
  const searchInput = document.getElementById('movieSearch');
  if (!vk || !keysBox || !searchInput) return;

  const rows = [
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
    ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
    ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L', 'Ñ'],
    ['Z', 'X', 'C', 'V', 'B', 'N', 'M', '⌫', 'Limpiar'],
    ['Espacio', 'Listo', 'Cerrar']
  ];

  const rowEls = [];

  function syncPreview() {
    if (preview) preview.textContent = searchInput.value || '(vacío)';
  }
  function triggerSearch() {
    searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    syncPreview();
  }

  function focusVkKey(btn) {
    if (!btn) return;
    keysBox.querySelectorAll('.vk-focused').forEach(el => el.classList.remove('vk-focused'));
    btn.classList.add('vk-focused');
    btn.focus({ preventScroll: true });
  }

  window.openMovieKeyboard = openKeyboard;
  function openKeyboard() {
    syncPreview();
    vk.classList.add('open');
    const firstKey = keysBox.querySelector('.percia-vk-key');
    if (firstKey) setTimeout(() => focusVkKey(firstKey), 0);
  }

  function closeKeyboard(focusSearch = true) {
    keysBox.querySelectorAll('.vk-focused').forEach(el => el.classList.remove('vk-focused'));
    vk.classList.remove('open');
    if (focusSearch) setTimeout(() => searchInput.focus({ preventScroll: true }), 0);
  }

  function handleKeyAction(label) {
    if (label === '⌫') {
      searchInput.value = searchInput.value.slice(0, -1);
      triggerSearch();
    } else if (label === 'Limpiar') {
      searchInput.value = '';
      triggerSearch();
    } else if (label === 'Espacio') {
      searchInput.value += ' ';
      triggerSearch();
    } else if (label === 'Listo') {
      triggerSearch();
      closeKeyboard(true);
    } else if (label === 'Cerrar') {
      closeKeyboard(true);
    } else {
      searchInput.value += label.toLowerCase();
      triggerSearch();
    }
  }

  rows.forEach((row, rIdx) => {
    const rowEl = document.createElement('div');
    rowEl.className = 'percia-vk-row';
    const btns = [];

    row.forEach((label, cIdx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'percia-vk-key' + ((label === 'Espacio' || label === 'Limpiar' || label === 'Listo' || label === 'Cerrar') ? ' wide' : '');
      btn.textContent = label;
      btn.dataset.row = String(rIdx);
      btn.dataset.col = String(cIdx);
      btn.addEventListener('click', () => handleKeyAction(label));
      rowEl.appendChild(btn);
      btns.push(btn);
    });

    rowEls.push(btns);
    keysBox.appendChild(rowEl);
  });

  keysBox.addEventListener('keydown', event => {
    if (!vk.classList.contains('open')) return;
    const active = document.activeElement;
    const r = Number(active?.dataset?.row ?? 0);
    const c = Number(active?.dataset?.col ?? 0);

    if (event.key === 'ArrowRight') {
      event.preventDefault();
      const row = rowEls[r] || [];
      focusVkKey(row[(c + 1) % row.length]);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      const row = rowEls[r] || [];
      focusVkKey(row[(c - 1 + row.length) % row.length]);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      const nextRow = rowEls[(r + 1) % rowEls.length] || [];
      focusVkKey(nextRow[Math.min(c, nextRow.length - 1)]);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      const prevRow = rowEls[(r - 1 + rowEls.length) % rowEls.length] || [];
      focusVkKey(prevRow[Math.min(c, prevRow.length - 1)]);
    } else if (event.key === 'Escape' || event.key === 'Backspace') {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeKeyboard(true);
      }
    }
  });

  searchInput.addEventListener('focus', () => {
    syncPreview();
  });
})();
```[cite: 3]

### 2. `css/movies.css`

```css
/* =========================================================
   Módulo aislado: Películas (Optimus IPTV)
   Pósters compactos + Teclado virtual D-pad oculto por defecto
   ========================================================= */

#catalogScreen .movie-grid {
  display: grid !important;
  grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)) !important;
  gap: 8px !important;
  padding-top: 6px;
}

@media (max-width: 480px) {
  #catalogScreen .movie-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
    gap: 6px !important;
  }
}

@media (min-width: 960px) {
  #catalogScreen .movie-grid {
    grid-template-columns: repeat(auto-fill, minmax(135px, 1fr)) !important;
    gap: 10px !important;
  }
}

#catalogScreen .movie-card {
  border-radius: 7px;
  overflow: hidden;
}

#catalogScreen .poster,
#catalogScreen .poster-placeholder {
  width: 100%;
  aspect-ratio: 2 / 3;
  object-fit: cover;
}

#catalogScreen .movie-name {
  padding: 5px 6px !important;
  font-size: 10px !important;
  line-height: 1.25 !important;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  min-height: 2.5em;
}

/* ================= Modal de detalle de Película (horizontal amplio) ================= */
#movieDetail {
  position: fixed !important;
  inset: 0 !important;
  z-index: 99990 !important; /* Siempre por encima de la barra fija y categorías */
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(0, 0, 0, 0.8);
  backdrop-filter: blur(4px);
}

#movieDetail:not(.active) {
  display: none !important;
}

/* Tarjeta interna ancha en 2 columnas: póster a la izquierda, info y botones a la derecha */
#movieDetail > div {
  display: grid !important;
  grid-template-columns: 280px minmax(0, 1fr) !important;
  grid-template-rows: auto 1fr auto auto auto !important;
  grid-template-areas:
    "poster title"
    "poster desc"
    "poster play"
    "poster fav"
    "poster close" !important;
  gap: 12px 28px !important;
  align-items: start;
  width: min(1040px, 95vw) !important;
  max-width: min(1040px, 95vw) !important;
  max-height: 88vh;
  overflow-y: auto;
  padding: 28px !important;
  background: #14201C;
  border: 2px solid #27A36A;
  border-radius: 16px;
  box-shadow: 0 18px 50px rgba(0, 0, 0, 0.72);
  box-sizing: border-box !important;
}

#detailPoster {
  grid-area: poster;
  width: 280px !important;
  height: 410px !important;
  object-fit: cover;
  border-radius: 12px;
  margin: 0 !important;
  display: block;
}

#detailTitle {
  grid-area: title;
  margin: 0 !important;
  text-align: left !important;
  font-size: 1.7rem;
  line-height: 1.2;
  color: #fff;
}

#detailDescription {
  grid-area: desc;
  margin: 0 !important;
  text-align: left !important;
  font-size: 1.02rem;
  line-height: 1.5;
  color: #D6E5DC;
  max-height: 200px;
  overflow-y: auto;
  padding-right: 6px;
}

#prepareMovieButton {
  grid-area: play;
  width: 100%;
  margin: 0 !important;
}

#movieDetail .detail-fav-btn {
  grid-area: fav;
  position: static !important;
  width: 100% !important;
  height: auto !important;
  min-height: 42px;
  margin: 0 !important;
  padding: 10px 16px !important;
  border-radius: 8px !important;
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
  gap: 8px;
  background: #1D352B !important;
  border: 1px solid #27A36A !important;
  color: #fff !important;
  font-size: 15px !important;
  font-weight: bold !important;
  cursor: pointer;
}

#movieDetail .detail-fav-btn:focus,
#movieDetail .detail-fav-btn:focus-visible {
  outline: 3px solid #FFD600 !important;
  border-color: #FFD600 !important;
}

#closeDetail {
  grid-area: close;
  width: 100%;
  margin: 0 !important;
}

@media (max-width: 680px) {
  #movieDetail > div {
    grid-template-columns: 125px minmax(0, 1fr) !important;
    gap: 10px 14px !important;
    padding: 16px !important;
    width: 95vw !important;
    max-width: 95vw !important;
  }

  #detailPoster {
    width: 125px !important;
    height: 185px !important;
  }

  #detailTitle {
    font-size: 1.15rem;
  }

  #detailDescription {
    font-size: 0.85rem;
    max-height: 120px;
  }
}

/* ================= Teclado virtual D-pad ================= */
#perciaVirtualKeyboard {
  display: none;
  position: fixed;
  right: 24px;
  left: auto;
  bottom: 24px;
  transform: none;
  z-index: 99999;
  width: min(92vw, 640px);
  background: rgba(11, 20, 17, 0.98);
  border: 2px solid #27A36A;
  border-radius: 14px;
  padding: 10px 12px;
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.78);
}

#perciaVirtualKeyboard.open {
  display: block;
}

#perciaVkHeader {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 6px;
  color: #D6E5DC;
  font-size: 12px;
  font-weight: bold;
}

#perciaVkPreview {
  flex: 1;
  background: #0B1411;
  border: 1px solid #2D493B;
  border-radius: 7px;
  padding: 4px 10px;
  color: #fff;
  font-size: 13px;
  min-height: 26px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

#perciaVkKeys {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.percia-vk-row {
  display: flex;
  justify-content: center;
  gap: 5px;
}

.percia-vk-key {
  flex: 1;
  min-width: 0;
  height: 30px;
  padding: 0 6px;
  background: #1D4936;
  color: #fff;
  border: 2px solid #365846;
  border-radius: 6px;
  font-size: 13px;
  font-weight: bold;
  cursor: pointer;
  position: relative;
}

.percia-vk-key.wide {
  flex: 2;
  background: #14251D;
  border-color: #27A36A;
}

/* Borde amarillo persistente y prioritario en cualquier forma de foco */
.percia-vk-key:focus,
.percia-vk-key:focus-visible,
.percia-vk-key.vk-focused,
.percia-vk-key.is-focused,
#perciaVirtualKeyboard button:focus,
#perciaVirtualKeyboard button:focus-visible {
  outline: 3px solid #FFD600 !important;
  outline-offset: -1px !important;
  border-color: #FFD600 !important;
  box-shadow: 0 0 0 3px #FFD600 !important;
  background: #27A36A !important;
  color: #07150E !important;
  z-index: 2 !important;
}
```[cite: 2]

### 3. `index.html`

```html
<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#0B1411">
<title>OPTIMUS PRIME</title>

<style>
:root {
  --bg:#0B1411;
  --panel:#14251D;
  --gold:#27A36A;
  --text:#f5f2eb;
  --line:#2D493B;
}

* {
  box-sizing:border-box;
  margin:0;
  padding:0;
}

html, body {
  width:100%;
  min-height:100vh;
  min-height:100dvh;
  background:var(--bg);
  color:var(--text);
  font-family:Arial,sans-serif;
  overflow-x:hidden;
}

body {
  background:transparent;
  position:relative;
  isolation:isolate;
  font-size:15px;
}

#perciaBackgroundVideo {
  position:fixed;
  inset:0;
  width:100%;
  height:100%;
  object-fit:cover;
  z-index:-1;
  pointer-events:none;
}

.container {
  width:100%;
  padding:106px 16px 32px;
}

.card {
  background:rgba(20, 37, 29, .82);
  border:1px solid var(--line);
  border-radius:10px;
  padding:10px;
  margin-bottom:8px;
}

button {
  border:0;
  border-radius:7px;
  padding:9px;
  background:var(--gold);
  color:#07150E;
  font-size:11px;
  font-weight:bold;
  cursor:pointer;
}

button:disabled { opacity:.55; }
.full { width:100%; margin-top:8px; }
.secondary { background:#1D4936; color:#eee; border:1px solid #365846; }

.message {
  display:none;
  margin-top:8px;
  padding:9px;
  border-radius:8px;
  font-size:12px;
  line-height:1.4;
  overflow-wrap:anywhere;
}
.message.show { display:block; }
.message.error { background:#351d1d; color:#ffb4b4; }
.message.success { background:#1c3024; color:#b9edc8; }
.message.info { background:#183327; color:#B8E6C9; }

.profile {
  background:#0B1411;
  border:1px solid #2D493B;
  border-radius:9px;
  padding:10px;
  margin-top:8px;
}
.profile-name { font-size:13px; font-weight:bold; overflow-wrap:anywhere; }
.profile-actions { display:flex; gap:6px; margin-top:8px; }
.profile-actions button { flex:1; padding:9px 4px; font-size:10px; }
.empty { color:#888; text-align:center; padding:12px 6px; font-size:12px; }

/* Barra 1: Navegación fija arriba */
#globalFixedNav {
  position:fixed;
  top:0;
  left:0;
  right:0;
  height:48px;
  z-index:99;
  display:flex;
  flex-wrap:nowrap;
  align-items:center;
  gap:6px;
  padding:6px 16px;
  background:rgba(11, 20, 17, 0.98);
  border-bottom:1px solid var(--line);
  overflow-x:auto;
  scrollbar-width:none;
}
#globalFixedNav::-webkit-scrollbar { display:none; }

#globalFixedNav .nav-btn {
  flex:1 1 0;
  min-width:0;
  height:34px;
  padding:0 8px;
  font-size:10px;
  white-space:nowrap;
}
#globalFixedNav .nav-btn.is-active {
  background:var(--gold);
  color:#07150E;
  border-color:#9ef0c4;
}

#globalSearchInput {
  flex:1.4 1 160px;
  min-width:120px;
  max-width:280px;
  height:34px;
  padding:6px 11px;
  font-size:12px;
  background:#0B1411;
  color:#fff;
  border:1px solid #365846;
  border-radius:7px;
  outline:none;
}

/* Barra 2: Categorías fija debajo de Barra 1 */
.section-sticky-header {
  position:fixed;
  top:48px;
  left:16px;
  right:16px;
  z-index:96;
  background:rgba(11, 20, 17, 0.98);
  padding:5px 10px;
  border:1px solid var(--line);
  border-radius:0 0 10px 10px;
}

#connectionScreen .section-sticky-header,
#favoritesScreen .section-sticky-header,
#globalSearchScreen .section-sticky-header,
#catalogScreen[style*="display: none"] .section-sticky-header,
#catalogScreen[style*="display:none"] .section-sticky-header,
#liveScreen[style*="display: none"] .section-sticky-header,
#liveScreen[style*="display:none"] .section-sticky-header,
#seriesScreen[style*="display: none"] .section-sticky-header,
#seriesScreen[style*="display:none"] .section-sticky-header {
  display:none !important;
}

.category-list {
  display:flex;
  gap:7px;
  overflow-x:auto;
  padding:3px 0;
  scrollbar-width:none;
}
.category-list::-webkit-scrollbar { display:none; }

.category-chip {
  white-space:nowrap;
  background:#1D4936;
  color:#D6E5DC;
  border:1px solid #365846;
  border-radius:20px;
  padding:7px 13px;
  font-size:11px;
}
.category-chip.active {
  background:var(--gold);
  color:#07150E;
}

.sr-hidden-search,
#catalogNavButtons {
  display:none !important;
}

/* Búsqueda global unificada */
#globalSearchScreen {
  display:none;
}
#globalSearchChips {
  display:flex;
  flex-wrap:wrap;
  gap:8px;
  margin:10px 0 14px;
}
#globalSearchChips .category-chip .chip-count {
  opacity:.85;
  margin-left:3px;
}
.global-search-group {
  margin-bottom:18px;
}
.global-search-group h3 {
  font-size:14px;
  color:#6be6a8;
  margin-bottom:8px;
}
.global-search-grid {
  display:grid;
  grid-template-columns:repeat(3,minmax(0,1fr));
  gap:9px;
}
@media(max-width:360px) { .global-search-grid { grid-template-columns:repeat(2,minmax(0,1fr)); } }
@media(min-width:650px) { .global-search-grid { grid-template-columns:repeat(5,minmax(0,1fr)); } }
@media(min-width:960px) { .global-search-grid { grid-template-columns:repeat(9,minmax(0,1fr)); } }

/* Banda 3+: Grillas de contenido */
.movie-grid {
  display:grid;
  grid-template-columns:repeat(3,minmax(0,1fr));
  gap:9px;
  width:100%;
}
@media(max-width:360px) { .movie-grid { grid-template-columns:repeat(2,minmax(0,1fr)); } }
@media(min-width:650px) { .movie-grid { grid-template-columns:repeat(5,minmax(0,1fr)); } }
@media(min-width:960px) { .movie-grid { grid-template-columns:repeat(9,minmax(0,1fr)); } }

.movie-card {
  background:#14251D;
  border:1px solid #2D493B;
  border-radius:8px;
  overflow:hidden;
  cursor:pointer;
}
.poster,.poster-placeholder {
  width:100%;
  aspect-ratio:2/3;
  object-fit:cover;
  background:#1A3025;
}
.poster-placeholder {
  display:flex;
  align-items:center;
  justify-content:center;
  color:var(--gold);
  font-size:25px;
}
.movie-name {
  padding:8px;
  font-size:11px;
  line-height:1.35;
  overflow-wrap:anywhere;
}

/* TV EN VIVO: tarjetas de 9 por fila en pantalla ancha */
#liveScreen .movie-grid {
  display:grid;
  grid-template-columns:repeat(3,minmax(0,1fr));
  gap:9px;
}
@media(min-width:650px) { #liveScreen .movie-grid { grid-template-columns:repeat(6,minmax(0,1fr)); } }
@media(min-width:960px) { #liveScreen .movie-grid { grid-template-columns:repeat(9,minmax(0,1fr)); } }

.live-channel-card {
  background:#14251D;
  border:1px solid #2D493B;
  border-radius:8px;
  overflow:hidden;
  min-width:0;
  cursor:pointer;
  text-align:center;
  padding:7px;
  color:#f5f2eb;
}
.live-channel-logo {
  width:100%;
  height:74px;
  object-fit:contain;
  background:#0B1411;
  border-radius:5px;
  padding:6px;
}
.live-channel-placeholder {
  height:74px;
  display:grid;
  place-items:center;
  background:#0B1411;
  color:#27A36A;
  font-size:22px;
  border-radius:5px;
}
.live-channel-name {
  display:block;
  font-size:11px;
  line-height:1.3;
  margin-top:6px;
  overflow-wrap:anywhere;
}

/* SERIES: layout de detalle con temporadas izquierda y episodios derecha */
#seriesDetail {
  display:none;
  margin-top:8px;
}
.series-detail-layout {
  display:grid;
  grid-template-columns:220px 1fr;
  gap:12px;
  align-items:start;
}
@media(max-width:640px) {
  .series-detail-layout {
    grid-template-columns:1fr;
  }
}
.series-detail-panel {
  padding:12px;
  background:#14251D;
  border:1px solid #365846;
  border-radius:10px;
  margin-bottom:10px;
}
.series-season-row {
  display:flex;
  flex-direction:column;
  gap:7px;
  padding:4px 0;
}
.series-season-btn {
  width:100%;
  text-align:left;
  padding:10px 12px;
  font-size:12px;
  background:#1D4936;
  color:#eee;
  border:1px solid #365846;
}
.series-season-btn.active {
  background:var(--gold);
  color:#07150E;
  border-color:#9ef0c4;
}
.series-episodes-list {
  display:flex;
  flex-direction:column;
  gap:8px;
}
.series-episode {
  display:flex;
  gap:10px;
  align-items:center;
  justify-content:space-between;
  padding:10px 12px;
  background:#14251D;
  border:1px solid #2D493B;
  border-radius:8px;
  cursor:pointer;
}
.series-episode-info { flex:1; min-width:0; }
.series-episode-info strong { display:block; font-size:13px; color:#fff; }
.series-episode-info small { color:#b7cfc2; font-size:11px; }

/* Foco amarillo único */
button:focus,
button:focus-visible,
input:focus,
input:focus-visible,
.movie-card:focus,
.movie-card:focus-visible,
.live-channel-card:focus,
.live-channel-card:focus-visible,
.category-chip:focus,
.category-chip:focus-visible,
.favorite-card-wrap:focus,
.favorite-card-wrap:focus-visible,
.series-episode:focus,
.series-episode:focus-visible,
.profile:focus,
.profile:focus-visible {
  outline:none !important;
  border-color:#FFD600 !important;
  box-shadow:0 0 0 3px #FFD600 !important;
  transform:scale(1.02);
  z-index:10;
}

/* Detalle y reproductores */
.movie-detail {
  display:none;
  position:fixed;
  inset:0;
  z-index:30;
  background:rgba(0,0,0,.9);
  padding:15px;
  overflow:auto;
  align-items:center;
  justify-content:center;
}
.detail-box {
  width:100%;
  max-width:460px;
  background:#1b1b1b;
  border:1px solid #2D684B;
  border-radius:12px;
  padding:15px;
}
.detail-box img { display:block; width:120px; max-height:180px; object-fit:cover; margin:0 auto 12px; }
.detail-box h3 { text-align:center; margin-bottom:10px; }
.detail-box p { color:#aaa; font-size:12px; line-height:1.5; }

#moviePlayerScreen, #livePlayerScreen, #seriesPlayer {
  display:none;
  position:fixed !important;
  inset:0 !important;
  width:100vw !important;
  height:100dvh !important;
  z-index:2147483647 !important;
  background:#000 !important;
  color:#fff;
  overflow:hidden;
  transform:none !important;
}
#moviePlayerScreen.active, #livePlayerScreen.active, #seriesPlayer.active {
  display:flex !important;
  align-items:center;
  justify-content:center;
}
#movieVideo, #liveVideo, #seriesPlayer video { width:100%; height:100%; object-fit:cover; background:#000; }

.player-topbar, .live-player-topbar {
  position:absolute; top:0; left:0; right:0; z-index:2;
  display:flex; align-items:center; justify-content:space-between;
  padding:12px 14px; background:linear-gradient(#000b,transparent);
}
#closeMoviePlayer, #backLivePlayer, #seriesPlayerClose {
  width:42px; height:42px; border-radius:50%; padding:0;
  background:#242424dd; border:1px solid #ffffff55; color:#fff; font-size:24px;
}
#backLivePlayer { position:absolute; top:12px; left:14px; z-index:10002; }
#livePlayerTopbar { padding-left:70px; }
#moviePlayerMessage, #livePlayerMessage, #seriesPlayerMessage {
  display:none; position:absolute; left:12px; right:12px; bottom:74px; z-index:5;
  background:#261b1bdf; border:1px solid #754444; border-radius:8px; padding:10px; font-size:12px;
}
#moviePlayerMessage.show, #livePlayerMessage.show, #seriesPlayerMessage.show { display:block; }

/* Botones del reproductor de películas para Chromecast / D-pad */
#moviePlayerScreen .player-topbar {
  transition: opacity .25s ease;
}
#moviePlayerScreen .player-controls {
  position:absolute;
  left:0;
  right:0;
  bottom:0;
  z-index:4;
  display:flex;
  flex-wrap:nowrap;
  align-items:center;
  justify-content:center;
  gap:8px;
  padding:12px 16px calc(14px + env(safe-area-inset-bottom, 0px));
  background:linear-gradient(transparent, #000d 45%, #000f);
  transition:opacity .25s ease;
  overflow-x:auto;
  scrollbar-width:none;
}
#moviePlayerScreen .player-controls::-webkit-scrollbar { display:none; }
#moviePlayerScreen.controls-hidden .player-topbar,
#moviePlayerScreen.controls-hidden .player-controls {
  opacity:0;
  pointer-events:none;
}
#moviePlayerScreen .player-btn {
  flex:0 0 auto;
  min-width:84px;
  height:42px;
  padding:0 12px;
  border-radius:10px;
  background:#14251Dee;
  color:#f5f2eb;
  border:1px solid #365846;
  font-size:12px;
  font-weight:700;
  white-space:nowrap;
}
#moviePlayerScreen .player-btn.primary {
  background:var(--gold);
  color:#07150E;
  border-color:#9ef0c4;
}
#moviePlayerScreen .player-time {
  min-width:110px;
  text-align:center;
  font-size:13px;
  color:#dce7e1;
  font-variant-numeric:tabular-nums;
}
#moviePlayerScreen .player-progress-wrap {
  flex:1 1 160px;
  min-width:90px;
  max-width:520px;
  height:8px;
  background:#ffffff30;
  border-radius:999px;
  overflow:hidden;
}
#moviePlayerScreen .player-progress-bar {
  height:100%;
  width:0%;
  background:var(--gold);
}

/* Reproductor de TV en Vivo */
#livePlayerScreen .live-player-topbar {
  justify-content: flex-start;
  gap: 10px;
  padding-left: calc(12px + env(safe-area-inset-left, 0px));
  transition: opacity .25s ease;
}
#livePlayerScreen #backLivePlayer {
  position: static;
  flex: 0 0 auto;
}
#livePlayerScreen #livePlayerTitle {
  flex: 1 1 auto;
  min-width: 0;
}
#livePlayerScreen .player-controls {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 4;
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 12px 16px calc(14px + env(safe-area-inset-bottom, 0px));
  background: linear-gradient(transparent, #000d 45%, #000f);
  transition: opacity .25s ease;
  overflow-x: auto;
  scrollbar-width: none;
}
#livePlayerScreen .player-controls::-webkit-scrollbar { display: none; }
#livePlayerScreen.controls-hidden .live-player-topbar,
#livePlayerScreen.controls-hidden .player-controls {
  opacity: 0;
  pointer-events: none;
}
#livePlayerScreen .player-btn {
  flex: 0 0 auto;
  min-width: 84px;
  height: 42px;
  padding: 0 12px;
  border-radius: 10px;
  background: #14251Dee;
  color: #f5f2eb;
  border: 1px solid #365846;
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
}
#livePlayerScreen .player-btn.primary {
  background: var(--gold);
  color: #07150E;
  border-color: #9ef0c4;
}
#livePlayerScreen .player-time {
  min-width: 92px;
  text-align: center;
  font-size: 12px;
  font-weight: 700;
  color: #8ef0be;
  white-space: nowrap;
}
#livePlayerScreen #liveFavBtnWrap {
  position: static !important;
  inset: auto !important;
  display: inline-flex !important;
  align-items: center !important;
  flex: 0 0 auto !important;
  margin: 0 !important;
}
#livePlayerScreen #liveFavBtnWrap button,
#livePlayerScreen #liveFavBtnWrap .detail-fav-btn {
  position: static !important;
  inset: auto !important;
  flex: 0 0 auto !important;
  min-width: 48px !important;
  width: 48px !important;
  height: 42px !important;
  padding: 0 10px !important;
  border-radius: 10px !important;
  background: #14251Dee !important;
  border: 1px solid #365846 !important;
  transform: none !important;
}

/* Reproductor de Series */
#seriesPlayer .series-player-topbar {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: 4;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 10px;
  padding: calc(10px + env(safe-area-inset-top, 0px)) calc(12px + env(safe-area-inset-right, 0px)) 10px calc(12px + env(safe-area-inset-left, 0px));
  background: linear-gradient(#000b, transparent);
  transition: opacity .25s ease;
}
#seriesPlayer #seriesPlayerClose {
  position: static;
  flex: 0 0 auto;
  width: 42px;
  height: 42px;
  border-radius: 50%;
  padding: 0;
  background: #242424dd;
  border: 1px solid #ffffff55;
  color: #fff;
  font-size: 24px;
}
#seriesPlayer #seriesPlayerTitle {
  position: static;
  flex: 1 1 auto;
  min-width: 0;
  font-size: clamp(13px, 1.5vw, 18px);
  font-weight: bold;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
#seriesPlayer .player-controls {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 4;
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 12px 16px calc(14px + env(safe-area-inset-bottom, 0px));
  background: linear-gradient(transparent, #000d 45%, #000f);
  transition: opacity .25s ease;
  overflow-x: auto;
  scrollbar-width: none;
}
#seriesPlayer .player-controls::-webkit-scrollbar { display: none; }
#seriesPlayer.controls-hidden .series-player-topbar,
#seriesPlayer.controls-hidden .player-controls,
#seriesPlayer.series-ui-hidden .series-player-topbar,
#seriesPlayer.series-ui-hidden .player-controls {
  opacity: 0;
  pointer-events: none;
}
#seriesPlayer .player-btn {
  flex: 0 0 auto;
  min-width: 84px;
  height: 42px;
  padding: 0 12px;
  border-radius: 10px;
  background: #14251Dee;
  color: #f5f2eb;
  border: 1px solid #365846;
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
}
#seriesPlayer .player-btn.primary {
  background: var(--gold);
  color: #07150E;
  border-color: #9ef0c4;
}
#seriesPlayer .player-time {
  min-width: 110px;
  text-align: center;
  font-size: 13px;
  color: #dce7e1;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
#seriesPlayer .player-progress-wrap {
  flex: 1 1 160px;
  min-width: 90px;
  max-width: 520px;
  height: 8px;
  background: #ffffff30;
  border-radius: 999px;
  overflow: hidden;
}
#seriesPlayer .player-progress-bar {
  height: 100%;
  width: 0%;
  background: var(--gold);
}

/* Activación Supabase */
#supabaseActivationOverlay {
  position:fixed; inset:0; z-index:100000; background:#090B10;
  display:flex; align-items:center; justify-content:center; padding:24px;
}
#supabaseActivationOverlay.is-unlocked { display:none; }
.supa-box { width:100%; max-width:560px; background:#171B23; border-radius:12px; padding:34px; text-align:center; }
.supa-code-box { padding:16px; border-radius:12px; border:2px solid #fff; background:#090B10; font-size:26px; font-weight:800; letter-spacing:4px; margin:14px 0; }
#supaStatus { min-height:22px; margin-bottom:14px; color:#ff6b6b; }
#supaActivateBtn { width:100%; height:50px; border-radius:28px; background:#090B10; color:#fff; border:1px solid #ffffff30; font-size:15px; }

/* Modo responsive universal */
:root {
  --nav-h: clamp(44px, 6.2vh, 60px);
  --cat-h: clamp(42px, 5.8vh, 56px);
  --pad-x: clamp(10px, 2vw, 28px);
  --gap-grid: clamp(7px, 1.1vw, 16px);
  --focus-ring: #FFD600;
}

html {
  -webkit-text-size-adjust: 100%;
  text-size-adjust: 100%;
}

.container {
  max-width: 1920px;
  margin: 0 auto;
  padding: calc(var(--nav-h) + var(--cat-h) + 14px) var(--pad-x) calc(24px + env(safe-area-inset-bottom, 0px));
}

#connectionScreen .container,
body:has(#connectionScreen:not([style*="display: none"])) .container,
body:has(#globalSearchScreen:not([style*="display: none"])) .container {
  padding-top: calc(var(--nav-h) + 14px);
}

#globalFixedNav {
  height: var(--nav-h);
  padding: 5px var(--pad-x);
  padding-left: calc(var(--pad-x) + env(safe-area-inset-left, 0px));
  padding-right: calc(var(--pad-x) + env(safe-area-inset-right, 0px));
  gap: clamp(4px, 0.7vw, 10px);
}

#globalFixedNav .nav-btn {
  height: calc(var(--nav-h) - 12px);
  padding: 0 clamp(6px, 1vw, 14px);
  font-size: clamp(9.5px, 1.05vw, 13px);
  flex: 0 0 auto;
}

#globalSearchInput {
  flex: 1 1 clamp(130px, 22vw, 320px);
  min-width: 110px;
  height: calc(var(--nav-h) - 12px);
  font-size: clamp(11px, 1.1vw, 14px);
}

.section-sticky-header {
  top: var(--nav-h);
  left: var(--pad-x);
  right: var(--pad-x);
  min-height: var(--cat-h);
  display: flex;
  align-items: center;
}

.category-chip {
  font-size: clamp(10.5px, 1.05vw, 13.5px);
  padding: clamp(5px, 0.7vh, 9px) clamp(10px, 1.2vw, 16px);
  flex: 0 0 auto;
}

.movie-grid, .global-search-grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--gap-grid);
}
@media (min-width: 480px) {
  .movie-grid, .global-search-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
@media (min-width: 768px) {
  .movie-grid, .global-search-grid { grid-template-columns: repeat(5, minmax(0, 1fr)); }
}
@media (min-width: 1100px) {
  .movie-grid, .global-search-grid { grid-template-columns: repeat(7, minmax(0, 1fr)); }
}
@media (min-width: 1440px) {
  .movie-grid, .global-search-grid { grid-template-columns: repeat(9, minmax(0, 1fr)); }
}

#liveScreen .movie-grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--gap-grid);
}
@media (min-width: 520px) {
  #liveScreen .movie-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); }
}
@media (min-width: 900px) {
  #liveScreen .movie-grid { grid-template-columns: repeat(6, minmax(0, 1fr)); }
}
@media (min-width: 1360px) {
  #liveScreen .movie-grid { grid-template-columns: repeat(9, minmax(0, 1fr)); }
}

.live-channel-logo,
.live-channel-placeholder {
  height: clamp(56px, 8vh, 92px);
}

.movie-name,
.live-channel-name {
  font-size: clamp(10.5px, 1vw, 13px);
}

.series-detail-layout {
  grid-template-columns: minmax(170px, 240px) minmax(0, 1fr);
  gap: clamp(10px, 1.5vw, 18px);
}
@media (max-width: 720px) {
  .series-detail-layout {
    grid-template-columns: minmax(0, 1fr);
  }
  .series-season-row {
    flex-direction: row;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .series-season-row::-webkit-scrollbar { display: none; }
  .series-season-btn {
    width: auto;
    white-space: nowrap;
    flex: 0 0 auto;
  }
}

.player-topbar,
.live-player-topbar {
  padding: calc(10px + env(safe-area-inset-top, 0px)) calc(12px + env(safe-area-inset-right, 0px)) 10px calc(12px + env(safe-area-inset-left, 0px));
  gap: 10px;
}

#moviePlayerTitle,
#livePlayerTitle,
#seriesPlayerTitle {
  font-size: clamp(13px, 1.5vw, 18px);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.detail-box {
  max-width: min(92vw, 560px);
  max-height: 88dvh;
  overflow-y: auto;
}

.supa-box {
  width: min(94vw, 560px);
  padding: clamp(18px, 3.5vw, 34px);
}
.supa-code-box {
  font-size: clamp(18px, 3.2vw, 28px);
  letter-spacing: clamp(2px, 0.5vw, 5px);
}

@media (max-height: 480px) and (orientation: landscape) {
  :root {
    --nav-h: 40px;
    --cat-h: 36px;
  }
  .poster,
  .poster-placeholder {
    aspect-ratio: 3/4;
  }
}
</style>

<link rel="stylesheet" href="css/movies.css">
<link rel="stylesheet" href="css/live.css">
<link rel="stylesheet" href="css/series.css">
<link rel="stylesheet" href="css/favorites.css">
</head>

<body>

<video id="perciaBackgroundVideo" autoplay muted loop playsinline preload="auto" aria-hidden="true">
  <source src="fondo.mp4" type="video/mp4">
</video>

<nav id="globalFixedNav" role="tablist" aria-label="Navegación principal">
  <button class="secondary nav-btn" id="navServersButton" type="button" role="tab" tabindex="0">🖥️ SERVIDORES</button>
  <button class="secondary nav-btn" id="navMoviesButton" type="button" role="tab" tabindex="0">🎞️ PELÍCULAS</button>
  <button class="secondary nav-btn" id="navLiveButton" type="button" role="tab" tabindex="0">📺 TV EN VIVO</button>
  <button class="secondary nav-btn" id="navSeriesButton" type="button" role="tab" tabindex="0">🎬 SERIES</button>
  <button class="secondary nav-btn" id="navFavoritesButton" type="button" role="tab" tabindex="0">♥ FAVORITOS</button>
  <input id="globalSearchInput" type="search" placeholder="🔍 Buscar pelis, series, canales..." autocomplete="off" tabindex="0">
</nav>

<main class="container">

<section id="globalSearchScreen" style="display:none">
  <div id="globalSearchMessage" class="message show info">Escribe para buscar en películas, series y canales...</div>
  <div id="globalSearchChips" class="category-list" role="tablist" aria-label="Filtrar resultados globales">
    <button type="button" class="category-chip active" data-gs-type="all">Todos <span class="chip-count" id="gsCountAll">(0)</span></button>
    <button type="button" class="category-chip" data-gs-type="movie">Películas <span class="chip-count" id="gsCountMovie">(0)</span></button>
    <button type="button" class="category-chip" data-gs-type="series">Series <span class="chip-count" id="gsCountSeries">(0)</span></button>
    <button type="button" class="category-chip" data-gs-type="live">Canales <span class="chip-count" id="gsCountLive">(0)</span></button>
  </div>
  <div id="globalSearchResults"></div>
</section>

<section id="connectionScreen">
  <div class="card">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
      <div>
        <div style="font-size:16px;font-weight:800;">Servidores disponibles (Supabase)</div>
        <div style="font-size:12px;color:#b7cfc2;">Selecciona 1 servidor para conectar y abrir el catálogo.</div>
      </div>
      <button type="button" class="secondary" id="refreshServersButton">🔄 ACTUALIZAR LISTA</button>
    </div>
    <div id="connectionMessage" class="message"></div>
    <div id="profilesList"></div>
  </div>
</section>

<section id="catalogScreen" style="display:none">
  <div class="nav-buttons-row" id="catalogNavButtons">
    <button class="secondary nav-btn" id="backButton" type="button">← VOLVER</button>
    <button class="nav-btn" id="openMoviesButton" type="button">🎞️ PELÍCULAS</button>
    <button class="secondary nav-btn" id="openLiveButton" type="button">📺 TV EN VIVO</button>
    <button class="secondary nav-btn" id="openSeriesButton" type="button">🎬 SERIES</button>
    <button class="secondary nav-btn" id="openFavoritesButton" type="button">♥ FAVORITOS</button>
  </div>
  <div class="section-sticky-header" id="catalogStickyHeader">
    <span class="catalog-count sr-hidden-search" id="movieCount">0 películas</span>
    <input id="movieSearch" class="sr-hidden-search" placeholder="Buscar película...">
    <div class="category-list" id="categoryList"></div>
  </div>
  <div id="catalogMessage" class="message"></div>
  <div class="movie-grid" id="movieGrid"></div>
  <button class="secondary full" id="loadMoreButton" style="display:none">CARGAR MÁS</button>
</section>

<section id="favoritesScreen" style="display:none">
  <button class="secondary full" id="favoritesBackButton">← VOLVER AL CATÁLOGO</button>
  <div class="catalog-header"><h2>FAVORITOS</h2><span class="catalog-count" id="favoritesCount">0 elementos</span></div>
  <div class="category-list" id="favoritesFilters">
    <button class="category-chip active" data-fav-filter="all">Todos</button>
    <button class="category-chip" data-fav-filter="movie">Películas</button>
    <button class="category-chip" data-fav-filter="series">Series</button>
    <button class="category-chip" data-fav-filter="live">TV en vivo</button>
  </div>
  <div class="movie-grid" id="favoritesGrid"></div>
  <div id="favoritesEmpty" class="empty" style="display:none">Todavía no tienes favoritos.</div>
</section>

<section id="liveScreen" style="display:none">
  <div class="section-sticky-header" id="liveStickyHeader">
    <span class="catalog-count sr-hidden-search" id="liveCount">0 canales</span>
    <input id="liveSearch" class="sr-hidden-search" placeholder="Buscar canal..." autocomplete="off">
    <div class="category-list" id="liveCategoryList"></div>
  </div>
  <div id="liveMessage" class="message"></div>
  <div class="movie-grid" id="liveGrid"></div>
</section>

<section id="seriesScreen" style="display:none">
  <div class="section-sticky-header" id="seriesStickyHeader">
    <span class="catalog-count sr-hidden-search" id="seriesCount">0 series</span>
    <input id="seriesSearch" class="sr-hidden-search" placeholder="Buscar serie..." autocomplete="off">
    <div class="category-list" id="seriesCategoryList"></div>
  </div>
  <div id="seriesMessage" class="message"></div>
  <div class="movie-grid" id="seriesGrid"></div>
  <button class="secondary full" id="seriesLoadMoreButton" style="display:none">CARGAR MÁS</button>
  <div id="seriesDetail" style="display:none">
    <button class="secondary full" id="seriesDetailBack" style="margin-bottom:10px;">← VOLVER A SERIES</button>
    <div id="seriesDetailContent" class="series-detail-panel"></div>
    <div class="series-detail-layout">
      <div id="seriesSeasonButtons" class="series-season-row"></div>
      <div id="seriesEpisodes" class="series-episodes-list"></div>
    </div>
  </div>
</section>

</main>

<div id="seriesPlayer">
  <video id="seriesVideo" playsinline webkit-playsinline preload="metadata"></video>
  <div class="series-player-topbar" id="seriesPlayerTopbar">
    <button id="seriesPlayerClose" type="button" tabindex="0">←</button>
    <div id="seriesPlayerTitle">SERIES</div>
  </div>
  <div id="seriesPlayerMessage"></div>
  <div class="player-controls" id="seriesPlayerControls">
    <div class="player-progress-wrap" aria-hidden="true">
      <div class="player-progress-bar" id="seriesProgressBar"></div>
    </div>
    <button class="player-btn" id="seriesRewindBtn" type="button" tabindex="0">⏪ -10s</button>
    <button class="player-btn primary" id="seriesPlayPauseBtn" type="button" tabindex="0">⏸ PAUSAR</button>
    <button class="player-btn" id="seriesForwardBtn" type="button" tabindex="0">⏩ +10s</button>
    <button class="player-btn" id="seriesMuteBtn" type="button" tabindex="0">🔊 AUDIO</button>
    <button class="player-btn" id="seriesFullscreenBtn" type="button" tabindex="0">⛶ PANTALLA</button>
    <span class="player-time" id="seriesTimeLabel">00:00 / 00:00</span>
    <button class="player-btn" id="seriesExitBtn" type="button" tabindex="0">✕ SALIR</button>
  </div>
</div>

<div id="livePlayerScreen">
  <video id="liveVideo" playsinline webkit-playsinline preload="metadata"></video>
  <div class="live-player-topbar" id="livePlayerTopbar">
    <button id="backLivePlayer" type="button" tabindex="0">←</button>
    <div id="livePlayerTitle">TV EN VIVO</div>
  </div>
  <div id="livePlayerMessage"></div>
  <div class="player-controls" id="livePlayerControls">
    <button class="player-btn primary" id="livePlayPauseBtn" type="button" tabindex="0">⏸ PAUSAR</button>
    <button class="player-btn" id="liveMuteBtn" type="button" tabindex="0">🔊 AUDIO</button>
    <button class="player-btn" id="liveReloadBtn" type="button" tabindex="0">↻ RECARGAR</button>
    <button class="player-btn" id="liveFullscreenBtn" type="button" tabindex="0">⛶ PANTALLA</button>
    <span class="player-time" id="liveStatusLabel">● EN VIVO</span>
    <button class="player-btn" id="liveExitBtn" type="button" tabindex="0">✕ SALIR</button>
  </div>
</div>

<div class="movie-detail" id="movieDetail">
  <div class="detail-box">
    <img id="detailPoster" src="" alt="">
    <h3 id="detailTitle"></h3>
    <p id="detailDescription"></p>
    <button class="full" id="prepareMovieButton">REPRODUCIR</button>
    <button class="secondary full" id="closeDetail">CERRAR</button>
  </div>
</div>

<div id="moviePlayerScreen">
  <video id="movieVideo" playsinline webkit-playsinline preload="metadata"></video>
  <div class="player-topbar">
    <div id="moviePlayerTitle" class="player-title">PERCIA IPTV</div>
  </div>
  <div id="moviePlayerMessage"></div>
  <div class="player-controls" id="moviePlayerControls">
    <div class="player-progress-wrap" aria-hidden="true">
      <div class="player-progress-bar" id="movieProgressBar"></div>
    </div>
    <button class="player-btn" id="movieRewindBtn" type="button" tabindex="0">⏪ -10s</button>
    <button class="player-btn primary" id="moviePlayPauseBtn" type="button" tabindex="0">⏸ PAUSAR</button>
    <button class="player-btn" id="movieForwardBtn" type="button" tabindex="0">⏩ +10s</button>
    <button class="player-btn" id="movieFullscreenBtn" type="button" tabindex="0">⛶ PANTALLA</button>
    <span class="player-time" id="movieTimeLabel">00:00 / 00:00</span>
    <button class="player-btn" id="movieExitBtn" type="button" tabindex="0">✕ SALIR</button>
  </div>
</div>

<div id="supabaseActivationOverlay">
  <div class="supa-box">
    <div style="font-size:44px;color:#FFD600;">⌘</div>
    <h2>ACTIVAR APLICACIÓN</h2>
    <p style="color:#bbb;font-size:14px;">Código único de este dispositivo:</p>
    <div class="supa-code-box" id="supaDeviceCode">CARGANDO...</div>
    <div id="supaStatus"></div>
    <button id="supaActivateBtn" type="button">COMPROBAR ACTIVACIÓN</button>
  </div>
</div>

<script src="https://cdn.jsdelivr.net/npm/hls.js@1.5.17/dist/hls.min.js"></script>

<script>
const LAST_SERVER_KEY = 'optimus_last_server_v1';
const $ = id => document.getElementById(id);

let activeProfile = null;
let allMovies = [];
let filteredMovies = [];
let visibleMovies = Infinity;
let selectedMovie = null;
let movieHls = null;
let currentMovieUrl = '';
let supabaseServers = [];
let autoConnectAttempted = false;

function normalizeServer(v) { return String(v || '').trim().replace(/\/+$/, ''); }
function message(id, text, type) {
  const el = $(id);
  if (!el) return;
  el.textContent = text;
  el.className = 'message show ' + type;
}
function formatServerDate(raw) {
  if (!raw) return '';
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? String(raw) : d.toLocaleDateString('es-ES');
}

function saveLastServer(profile) {
  if (!profile) return;
  try { localStorage.setItem(LAST_SERVER_KEY, JSON.stringify(profile)); } catch (_) {}
}
function getLastServer() {
  try {
    const p = JSON.parse(localStorage.getItem(LAST_SERVER_KEY) || 'null');
    return (p && (p.server || p.servidor) && (p.username || p.usuario)) ? p : null;
  } catch (_) { return null; }
}

function apiUrl(profile, extra = {}) {
  const url = new URL('/player_api.php', normalizeServer(profile.server || profile.servidor));
  url.searchParams.set('username', profile.username || profile.usuario || '');
  url.searchParams.set('password', profile.password || profile.contrasena || '');
  Object.entries(extra).forEach(([k, v]) => v != null && url.searchParams.set(k, v));
  return url;
}

async function fetchJson(url) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 20000);
  try {
    const res = await fetch(url.toString(), { signal: ac.signal });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  } finally { clearTimeout(t); }
}

function renderProfiles() {
  const box = $('profilesList');
  box.replaceChildren();
  if (!supabaseServers.length) {
    box.innerHTML = '<div class="empty">No hay servidores cargados.</div>';
    return;
  }
  supabaseServers.forEach((srv, i) => {
    const item = document.createElement('div');
    item.className = 'profile';
    item.tabIndex = 0;
    const exp = srv.fecha_caducidad_lista ? ' · Caduca: ' + formatServerDate(srv.fecha_caducidad_lista) : '';
    item.innerHTML = `<div class="profile-name">${srv.nombre || 'Servidor #' + (i + 1)}${exp}</div>
      <div style="font-size:11px;color:#a8c5b6;margin-top:3px;">${srv.servidor} | Usuario: ${srv.usuario}</div>`;
    const actions = document.createElement('div');
    actions.className = 'profile-actions';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = '▶ USAR ESTE SERVIDOR';
    btn.addEventListener('click', () => connectProfile(srv));
    actions.appendChild(btn);
    item.appendChild(actions);
    box.appendChild(item);
  });
}

async function loadProfiles() {
  const cfg = window.SUPABASE_ACTIVATION_CONFIG || {};
  if (!cfg.url || !cfg.anonKey) {
    message('connectionMessage', 'Falta configuración de Supabase.', 'error');
    return;
  }
  message('connectionMessage', 'Cargando servidores...', 'info');
  try {
    const url = `${cfg.url.replace(/\/+$/, '')}/rest/v1/${encodeURIComponent(cfg.serversTable || 'configuracion_iptv')}?select=id,servidor,usuario,contrasena,fecha_caducidad_lista&order=id.asc`;
    const res = await fetch(url, {
      headers: { apikey: cfg.anonKey, Authorization: 'Bearer ' + cfg.anonKey }
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const rows = await res.json();
    supabaseServers = (Array.isArray(rows) ? rows : [])
      .filter(r => r && r.servidor && r.usuario && r.contrasena)
      .map((r, i) => ({
        id: String(r.id ?? i),
        nombre: `Servidor ${r.id ?? (i + 1)}`,
        server: normalizeServer(r.servidor),
        servidor: normalizeServer(r.servidor),
        username: String(r.usuario).trim(),
        usuario: String(r.usuario).trim(),
        password: String(r.contrasena),
        fecha_caducidad_lista: r.fecha_caducidad_lista || null
      }));
    renderProfiles();
    message('connectionMessage', `Se cargaron ${supabaseServers.length} servidores.`, 'success');
    if (!activeProfile && !autoConnectAttempted) await tryAutoConnectLastServer();
  } catch (err) {
    supabaseServers = [];
    renderProfiles();
    message('connectionMessage', 'Error al cargar servidores: ' + err.message, 'error');
  }
}

async function tryAutoConnectLastServer() {
  if (autoConnectAttempted) return false;
  const last = getLastServer();
  if (!last) return false;
  autoConnectAttempted = true;
  try {
    const data = await fetchJson(apiUrl(last));
    if (!data?.user_info || Number(data.user_info.auth) !== 1) return false;
    activeProfile = last;
    await openCatalog();
    window.setActiveNav?.('movies');
    return true;
  } catch (_) { return false; }
}

async function connectProfile(profile) {
  message('connectionMessage', 'Conectando...', 'info');
  try {
    const data = await fetchJson(apiUrl(profile));
    if (!data?.user_info || Number(data.user_info.auth) !== 1) throw new Error('Credenciales incorrectas.');
    activeProfile = profile;
    saveLastServer(profile);
    await openCatalog();
    window.setActiveNav?.('movies');
  } catch (e) {
    message('connectionMessage', e.message, 'error');
  }
}

async function openCatalog() {
  $('connectionScreen').style.display = 'none';
  $('catalogScreen').style.display = 'block';
  $('movieSearch').value = '';
  if ($('globalSearchInput')) $('globalSearchInput').value = '';
  $('movieGrid').replaceChildren();
  $('categoryList').replaceChildren();
  await loadMovieCategories();
  window.scrollTo({ top: 0, behavior: 'instant' });
}

$('refreshServersButton')?.addEventListener('click', loadProfiles);
$('backButton')?.addEventListener('click', () => {
  $('catalogScreen').style.display = 'none';
  $('connectionScreen').style.display = 'block';
  window.scrollTo({ top: 0, behavior: 'instant' });
});
</script>

<script src="js/favorites.js"></script>
<script src="js/live.js"></script>
<script src="js/series.js"></script>

<script>
// Botones, barra de progreso y auto-ocultado (5s) de #moviePlayerScreen para Chromecast
(function () {
  const screen = document.getElementById('moviePlayerScreen');
  const video = document.getElementById('movieVideo');
  const playBtn = document.getElementById('moviePlayPauseBtn');
  const rewBtn = document.getElementById('movieRewindBtn');
  const fwdBtn = document.getElementById('movieForwardBtn');
  const fsBtn = document.getElementById('movieFullscreenBtn');
  const exitBtn = document.getElementById('movieExitBtn');
  const bar = document.getElementById('movieProgressBar');
  const timeLabel = document.getElementById('movieTimeLabel');
  if (!screen || !video) return;

  const HIDE_DELAY = 5000;
  let hideTimer = null;
  let closingPlayer = false;

  const fmt = s => {
    if (!Number.isFinite(s) || s < 0) return '00:00';
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  };

  function showControls(focusPlay) {
    screen.classList.remove('controls-hidden');
    syncPlayState();
    syncTime();
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      if (screen.classList.contains('active')) {
        screen.classList.add('controls-hidden');
      }
    }, HIDE_DELAY);
    if (focusPlay) setTimeout(() => playBtn?.focus({ preventScroll: true }), 40);
  }
  window.showMoviePlayerControls = showControls;

  async function closePlayer() {
    if (closingPlayer) return;
    closingPlayer = true;
    try {
      clearTimeout(hideTimer);
      screen.classList.remove('active', 'controls-hidden');
      try { video.pause(); } catch (_) {}
      if (typeof window.closeMoviePlayer === 'function') {
        try { await window.closeMoviePlayer(); } catch (_) {}
      }
    } finally {
      closingPlayer = false;
    }
  }
  window.closeMoviePlayerScreen = closePlayer;

  window.handleAndroidBack = function () {
    const vk = document.getElementById('perciaVirtualKeyboard');
    if (vk && vk.classList.contains('open')) {
      vk.classList.remove('open');
      return true;
    }
    const mp = document.getElementById('moviePlayerScreen');
    if (mp && mp.classList.contains('active')) {
      closePlayer();
      return true;
    }
    const lp = document.getElementById('livePlayerScreen');
    if (lp && lp.classList.contains('active')) {
      if (typeof window.closeLivePlayerScreen === 'function') window.closeLivePlayerScreen();
      else (document.getElementById('backLivePlayer') || document.getElementById('liveExitBtn'))?.click();
      return true;
    }
    const sp = document.getElementById('seriesPlayer');
    if (sp && sp.classList.contains('active')) {
      document.getElementById('seriesPlayerClose')?.click();
      return true;
    }
    const det = document.getElementById('movieDetail');
    if (det && getComputedStyle(det).display !== 'none') {
      det.classList.remove('active');
      det.style.display = 'none';
      return true;
    }
    const sd = document.getElementById('seriesDetail');
    if (sd && getComputedStyle(sd).display !== 'none') {
      document.getElementById('seriesDetailBack')?.click();
      return true;
    }
    const gsScreen = document.getElementById('globalSearchScreen');
    const gsInput = document.getElementById('globalSearchInput');
    if (gsScreen && getComputedStyle(gsScreen).display !== 'none' && gsInput) {
      gsInput.value = '';
      gsInput.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    }
    return false;
  };

  function syncPlayState() {
    if (!playBtn) return;
    playBtn.textContent = video.paused ? '▶ REPRODUCIR' : '⏸ PAUSAR';
  }

  function syncTime() {
    const cur = video.currentTime || 0;
    const dur = video.duration || 0;
    if (timeLabel) timeLabel.textContent = `${fmt(cur)} / ${fmt(dur)}`;
    if (bar) bar.style.width = dur > 0 ? `${Math.min(100, (cur / dur) * 100)}%` : '0%';
  }

  playBtn?.addEventListener('click', () => {
    if (video.paused) video.play().catch(() => {});
    else video.pause();
    showControls(false);
  });
  rewBtn?.addEventListener('click', () => {
    video.currentTime = Math.max(0, (video.currentTime || 0) - 10);
    showControls(false);
  });
  fwdBtn?.addEventListener('click', () => {
    const dur = Number.isFinite(video.duration) ? video.duration : Infinity;
    video.currentTime = Math.min(dur, (video.currentTime || 0) + 10);
    showControls(false);
  });
  fsBtn?.addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    else screen.requestFullscreen?.().catch(() => video.webkitEnterFullscreen?.());
    showControls(false);
  });
  exitBtn?.addEventListener('click', closePlayer);

  screen.addEventListener('pointerdown', e => {
    if (e.target.closest('#moviePlayerControls')) return;
    if (screen.classList.contains('active')) showControls(false);
  });

  video.addEventListener('play', syncPlayState);
  video.addEventListener('pause', syncPlayState);
  video.addEventListener('timeupdate', syncTime);
  video.addEventListener('loadedmetadata', syncTime);

  window.resetMoviePlayerControls = function () {
    clearTimeout(hideTimer);
    screen.classList.remove('controls-hidden');
  };
})();
</script>

<script>
// Botones, estado EN VIVO y navegación D-pad de #livePlayerScreen para Chromecast
(function () {
  const screen = document.getElementById('livePlayerScreen');
  const video = document.getElementById('liveVideo');
  const playBtn = document.getElementById('livePlayPauseBtn');
  const muteBtn = document.getElementById('liveMuteBtn');
  const reloadBtn = document.getElementById('liveReloadBtn');
  const fsBtn = document.getElementById('liveFullscreenBtn');
  const exitBtn = document.getElementById('liveExitBtn');
  const statusLabel = document.getElementById('liveStatusLabel');
  if (!screen || !video) return;

  function syncState(label) {
    if (playBtn) playBtn.textContent = video.paused ? '▶ REPRODUCIR' : '⏸ PAUSAR';
    if (muteBtn) muteBtn.textContent = video.muted ? '🔇 MUTE' : '🔊 AUDIO';
    if (statusLabel && label) statusLabel.textContent = label;
  }

  function closeLive() {
    screen.classList.remove('active', 'controls-hidden');
    if (typeof window.closeLivePlayer === 'function') {
      window.closeLivePlayer();
    } else {
      (document.getElementById('backLivePlayer') || document.getElementById('liveExitBtn'))?.click();
    }
  }
  window.closeLivePlayerScreen = closeLive;

  playBtn?.addEventListener('click', () => {
    if (video.paused) video.play().catch(() => {});
    else video.pause();
    window.showLivePlayerControls?.(false);
    syncState();
  });

  muteBtn?.addEventListener('click', () => {
    video.muted = !video.muted;
    window.showLivePlayerControls?.(false);
    syncState();
  });

  reloadBtn?.addEventListener('click', () => {
    syncState('↻ CARGANDO');
    window.reloadLiveChannel?.();
    window.showLivePlayerControls?.(false);
  });

  fsBtn?.addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    else screen.requestFullscreen?.().catch(() => video.webkitEnterFullscreen?.());
    window.showLivePlayerControls?.(false);
  });

  exitBtn?.addEventListener('click', closeLive);

  video.addEventListener('play', () => syncState('● EN VIVO'));
  video.addEventListener('pause', () => syncState('❚❚ PAUSA'));
  video.addEventListener('waiting', () => syncState('⏳ BUFFER'));
  video.addEventListener('playing', () => syncState('● EN VIVO'));

  window.addEventListener('keydown', e => {
    if (!screen.classList.contains('active')) return;
    const k = e.keyCode || e.which;
    const isBack = e.key === 'Escape' || e.key === 'Backspace' || k === 27 || k === 4;
    const isOk = e.key === 'Enter' || k === 13 || k === 23 || k === 66;
    const dir = (e.key === 'ArrowLeft' || k === 37 || k === 21) ? 'left'
      : (e.key === 'ArrowRight' || k === 39 || k === 22) ? 'right'
      : (e.key === 'ArrowUp' || k === 38 || k === 19) ? 'up'
      : (e.key === 'ArrowDown' || k === 40 || k === 20) ? 'down' : null;

    if (!isBack && !isOk && !dir) return;
    e.preventDefault();
    e.stopImmediatePropagation();

    if (isBack) { closeLive(); return; }

    const hidden = screen.classList.contains('controls-hidden');
    if (hidden) { window.showLivePlayerControls?.(true); return; }

    const btns = Array.from(screen.querySelectorAll(
      '#livePlayerControls button:not([disabled]), #liveFavBtnWrap button:not([disabled]), #backLivePlayer:not([disabled])'
    ));
    const active = document.activeElement;
    if (isOk) {
      if (active && btns.includes(active)) active.click();
      else { if (video.paused) video.play().catch(() => {}); else video.pause(); }
      window.showLivePlayerControls?.(false);
      return;
    }
    const idx = Math.max(0, btns.indexOf(active));
    const next = (dir === 'right' || dir === 'down') ? (idx + 1) % btns.length : (idx - 1 + btns.length) % btns.length;
    btns[next]?.focus();
    window.showLivePlayerControls?.(false);
  }, true);
})();
</script>

<script>
// Botones, barra de progreso, auto-ocultado (5s) y D-pad de #seriesPlayer
(function () {
  const screen = document.getElementById('seriesPlayer');
  const video = document.getElementById('seriesVideo');
  const playBtn = document.getElementById('seriesPlayPauseBtn');
  const rewBtn = document.getElementById('seriesRewindBtn');
  const fwdBtn = document.getElementById('seriesForwardBtn');
  const muteBtn = document.getElementById('seriesMuteBtn');
  const fsBtn = document.getElementById('seriesFullscreenBtn');
  const exitBtn = document.getElementById('seriesExitBtn');
  const closeTopBtn = document.getElementById('seriesPlayerClose');
  const bar = document.getElementById('seriesProgressBar');
  const timeLabel = document.getElementById('seriesTimeLabel');
  if (!screen || !video) return;

  const HIDE_DELAY = 5000;
  let hideTimer = null;

  const fmt = s => {
    if (!Number.isFinite(s) || s < 0) return '00:00';
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  };

  function syncPlayState() {
    if (playBtn) playBtn.textContent = video.paused ? '▶ REPRODUCIR' : '⏸ PAUSAR';
    if (muteBtn) muteBtn.textContent = video.muted ? '🔇 MUTE' : '🔊 AUDIO';
  }

  function syncTime() {
    const cur = video.currentTime || 0;
    const dur = video.duration || 0;
    if (timeLabel) timeLabel.textContent = `${fmt(cur)} / ${fmt(dur)}`;
    if (bar) bar.style.width = dur > 0 ? `${Math.min(100, (cur / dur) * 100)}%` : '0%';
  }

  function showControls(focusPlay) {
    screen.classList.remove('controls-hidden', 'series-ui-hidden');
    syncPlayState();
    syncTime();
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      if (screen.classList.contains('active')) {
        screen.classList.add('controls-hidden');
      }
    }, HIDE_DELAY);
    if (focusPlay) setTimeout(() => playBtn?.focus({ preventScroll: true }), 40);
  }
  window.showSeriesPlayerControls = showControls;

  function closeSeriesPlayer() {
    clearTimeout(hideTimer);
    screen.classList.remove('active', 'controls-hidden', 'series-ui-hidden');
    closeTopBtn?.click();
  }

  playBtn?.addEventListener('click', () => {
    if (video.paused) video.play().catch(() => {});
    else video.pause();
    showControls(false);
    syncPlayState();
  });
  rewBtn?.addEventListener('click', () => {
    video.currentTime = Math.max(0, (video.currentTime || 0) - 10);
    showControls(false);
  });
  fwdBtn?.addEventListener('click', () => {
    const dur = Number.isFinite(video.duration) ? video.duration : Infinity;
    video.currentTime = Math.min(dur, (video.currentTime || 0) + 10);
    showControls(false);
  });
  muteBtn?.addEventListener('click', () => {
    video.muted = !video.muted;
    showControls(false);
    syncPlayState();
  });
  fsBtn?.addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    else screen.requestFullscreen?.().catch(() => video.webkitEnterFullscreen?.());
    showControls(false);
  });
  exitBtn?.addEventListener('click', closeSeriesPlayer);

  screen.addEventListener('pointerdown', e => {
    if (e.target.closest('#seriesPlayerControls,#seriesPlayerTopbar')) return;
    if (screen.classList.contains('active')) showControls(false);
  });

  video.addEventListener('play', () => { syncPlayState(); showControls(false); });
  video.addEventListener('pause', syncPlayState);
  video.addEventListener('timeupdate', syncTime);
  video.addEventListener('loadedmetadata', syncTime);

  window.addEventListener('keydown', e => {
    if (!screen.classList.contains('active')) return;
    const k = e.keyCode || e.which;
    const isBack = e.key === 'Escape' || e.key === 'Backspace' || k === 27 || k === 4;
    const isOk = e.key === 'Enter' || k === 13 || k === 23 || k === 66;
    const dir = (e.key === 'ArrowLeft' || k === 37 || k === 21) ? 'left'
      : (e.key === 'ArrowRight' || k === 39 || k === 22) ? 'right'
      : (e.key === 'ArrowUp' || k === 38 || k === 19) ? 'up'
      : (e.key === 'ArrowDown' || k === 40 || k === 20) ? 'down' : null;

    if (!isBack && !isOk && !dir) return;
    e.preventDefault();
    e.stopImmediatePropagation();

    if (isBack) { closeSeriesPlayer(); return; }

    const hidden = screen.classList.contains('controls-hidden') || screen.classList.contains('series-ui-hidden');
    if (hidden) { showControls(true); return; }

    const btns = Array.from(screen.querySelectorAll(
      '#seriesPlayerControls button:not([disabled]), #seriesPlayerClose:not([disabled])'
    ));
    const active = document.activeElement;
    if (isOk) {
      if (active && btns.includes(active)) active.click();
      else { if (video.paused) video.play().catch(() => {}); else video.pause(); }
      showControls(false);
      return;
    }
    const idx = Math.max(0, btns.indexOf(active));
    const next = (dir === 'right' || dir === 'down') ? (idx + 1) % btns.length : (idx - 1 + btns.length) % btns.length;
    btns[next]?.focus();
    showControls(false);
  }, true);
})();
</script>

<script>
// Buscador global unificado con chips: Todos / Películas / Series / Canales
(function () {
  const gs = document.getElementById('globalSearchInput');
  const screen = document.getElementById('globalSearchScreen');
  const msgEl = document.getElementById('globalSearchMessage');
  const chipsWrap = document.getElementById('globalSearchChips');
  const resultsEl = document.getElementById('globalSearchResults');
  if (!gs || !screen || !resultsEl) return;

  const SCREENS = ['connectionScreen', 'catalogScreen', 'liveScreen', 'seriesScreen', 'favoritesScreen'];
  let debounceTimer = null;
  let lastScreenBeforeSearch = 'catalogScreen';
  let activeFilter = 'all';
  let lastBuckets = { movies: [], series: [], live: [], term: '' };
  let cacheKey = '';
  let cache = { movies: null, series: null, live: null, promise: null };

  function getKey() {
    if (typeof activeProfile === 'undefined' || !activeProfile) return '';
    return normalizeServer(activeProfile.server || activeProfile.servidor) + '|' +
      String(activeProfile.username || activeProfile.usuario || '');
  }

  async function ensureAllCatalogs() {
    const key = getKey();
    if (!key) return { movies: [], series: [], live: [] };
    if (cacheKey === key && cache.movies && cache.series && cache.live) {
      return cache;
    }
    if (cacheKey === key && cache.promise) {
      return cache.promise;
    }

    cacheKey = key;
    cache.promise = Promise.allSettled([
      fetchJson(apiUrl(activeProfile, { action: 'get_vod_streams' })),
      fetchJson(apiUrl(activeProfile, { action: 'get_series' })),
      fetchJson(apiUrl(activeProfile, { action: 'get_live_streams' }))
    ]).then(([m, s, l]) => {
      cache.movies = (m.status === 'fulfilled' && Array.isArray(m.value)) ? m.value : [];
      cache.series = (s.status === 'fulfilled' && Array.isArray(s.value)) ? s.value : [];
      cache.live = (l.status === 'fulfilled' && Array.isArray(l.value)) ? l.value : [];
      return cache;
    }).finally(() => {
      cache.promise = null;
    });

    return cache.promise;
  }

  function setMsg(text, type = 'info') {
    if (!msgEl) return;
    msgEl.textContent = text;
    msgEl.className = 'message show ' + type;
  }

  function syncChipsUi() {
    const mLen = lastBuckets.movies.length;
    const sLen = lastBuckets.series.length;
    const lLen = lastBuckets.live.length;
    const allLen = mLen + sLen + lLen;

    const setTxt = (id, n) => {
      const node = document.getElementById(id);
      if (node) node.textContent = `(${n})`;
    };
    setTxt('gsCountAll', allLen);
    setTxt('gsCountMovie', mLen);
    setTxt('gsCountSeries', sLen);
    setTxt('gsCountLive', lLen);

    chipsWrap?.querySelectorAll('[data-gs-type]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.gsType === activeFilter);
    });
  }

  function showSearchScreen() {
    if (getComputedStyle(screen).display === 'none') {
      for (const id of SCREENS) {
        const node = document.getElementById(id);
        if (node && getComputedStyle(node).display !== 'none') {
          lastScreenBeforeSearch = id;
          break;
        }
      }
    }
    SCREENS.forEach(id => {
      const node = document.getElementById(id);
      if (node) node.style.setProperty('display', 'none', 'important');
    });
    screen.style.setProperty('display', 'block', 'important');
  }

  function restorePreviousScreen() {
    screen.style.setProperty('display', 'none', 'important');
    const target = document.getElementById(lastScreenBeforeSearch) || document.getElementById('catalogScreen');
    if (target) target.style.setProperty('display', 'block', 'important');
  }

  function makeCard(item, type) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = type === 'live' ? 'live-channel-card' : 'movie-card';

    const imgUrl = item.stream_icon || item.cover || '';
    if (imgUrl) {
      const img = document.createElement('img');
      img.className = type === 'live' ? 'live-channel-logo' : 'poster';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      img.alt = item.name || '';
      img.src = imgUrl;
      img.onerror = () => {
        const ph = document.createElement('div');
        ph.className = type === 'live' ? 'live-channel-placeholder' : 'poster-placeholder';
        ph.textContent = type === 'live' ? '📺' : (type === 'series' ? '🎬' : '🎞️');
        img.replaceWith(ph);
      };
      btn.appendChild(img);
    } else {
      const ph = document.createElement('div');
      ph.className = type === 'live' ? 'live-channel-placeholder' : 'poster-placeholder';
      ph.textContent = type === 'live' ? '📺' : (type === 'series' ? '🎬' : '🎞️');
      btn.appendChild(ph);
    }

    const name = document.createElement('div');
    name.className = type === 'live' ? 'live-channel-name' : 'movie-name';
    name.textContent = item.name || 'Sin título';
    btn.appendChild(name);

    btn.addEventListener('click', () => {
      screen.style.setProperty('display', 'none', 'important');
      if (type === 'movie') {
        const cat = document.getElementById('catalogScreen');
        if (cat) cat.style.setProperty('display', 'block', 'important');
        window.setActiveNav?.('movies');
        if (typeof showMovieDetail === 'function') showMovieDetail(item);
        else if (typeof openMovieDetail === 'function') openMovieDetail(item);
      } else if (type === 'series') {
        const ser = document.getElementById('seriesScreen');
        if (ser) ser.style.setProperty('display', 'block', 'important');
        window.setActiveNav?.('series');
        window.openSeriesDetails?.(item);
      } else if (type === 'live') {
        const live = document.getElementById('liveScreen');
        if (live) live.style.setProperty('display', 'block', 'important');
        window.setActiveNav?.('live');
        if (typeof playLiveChannel === 'function') playLiveChannel(item);
      }
    });

    return btn;
  }

  function renderGroup(title, items, type, limit = 60) {
    if (!items.length) return;
    const group = document.createElement('div');
    group.className = 'global-search-group';

    const h3 = document.createElement('h3');
    h3.textContent = `${title} (${items.length})`;
    group.appendChild(h3);

    const grid = document.createElement('div');
    grid.className = 'global-search-grid';
    const frag = document.createDocumentFragment();
    items.slice(0, limit).forEach(item => frag.appendChild(makeCard(item, type)));
    grid.appendChild(frag);

    group.appendChild(grid);
    resultsEl.appendChild(group);
  }

  function renderFilteredResults() {
    syncChipsUi();
    resultsEl.replaceChildren();

    const { movies, series, live, term } = lastBuckets;
    const total = movies.length + series.length + live.length;

    if (!term) {
      setMsg('Escribe para buscar en películas, series y canales...', 'info');
      return;
    }

    if (activeFilter === 'movie') {
      renderGroup('🎞️ Películas', movies, 'movie', 200);
      setMsg(
        movies.length ? `Mostrando ${movies.length} películas para "${term}".` : `No hay películas para "${term}".`,
        movies.length ? 'success' : 'info'
      );
    } else if (activeFilter === 'series') {
      renderGroup('🎬 Series', series, 'series', 200);
      setMsg(
        series.length ? `Mostrando ${series.length} series para "${term}".` : `No hay series para "${term}".`,
        series.length ? 'success' : 'info'
      );
    } else if (activeFilter === 'live') {
      renderGroup('📺 Canales', live, 'live', 200);
      setMsg(
        live.length ? `Mostrando ${live.length} canales para "${term}".` : `No hay canales para "${term}".`,
        live.length ? 'success' : 'info'
      );
    } else {
      renderGroup('🎞️ Películas', movies, 'movie', 60);
      renderGroup('🎬 Series', series, 'series', 60);
      renderGroup('📺 Canales', live, 'live', 60);
      setMsg(
        total
          ? `Se encontraron ${total} resultados (${movies.length} pelis, ${series.length} series, ${live.length} canales).`
          : 'No se encontró nada con ese nombre.',
        total ? 'success' : 'info'
      );
    }
  }

  async function runGlobalSearch() {
    const term = gs.value.trim().toLowerCase();
    if (!term) {
      activeFilter = 'all';
      lastBuckets = { movies: [], series: [], live: [], term: '' };
      syncChipsUi();
      resultsEl.replaceChildren();
      restorePreviousScreen();
      return;
    }

    if (typeof activeProfile === 'undefined' || !activeProfile) {
      showSearchScreen();
      setMsg('Primero conecta un servidor en SERVIDORES.', 'error');
      return;
    }

    showSearchScreen();
    setMsg('Buscando en películas, series y canales...', 'info');
    const data = await ensureAllCatalogs();
    if (gs.value.trim().toLowerCase() !== term) return;

    lastBuckets = {
      term,
      movies: data.movies.filter(x => String(x.name || '').toLowerCase().includes(term)),
      series: data.series.filter(x => String(x.name || '').toLowerCase().includes(term)),
