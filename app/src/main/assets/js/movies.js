/* =========================================================
   Módulo aislado: Películas (Optimus IPTV) - Versión TV/D-pad
   ========================================================= */

let allVodCatalog = null;
let allVodCatalogPromise = null;
let allVodCatalogKey = '';

const MOVIE_PROGRESS_KEY = 'optimus_movie_progress_v1';

function getProfileVodKey() {
  if (!activeProfile) return '';
  const server = normalizeServer(activeProfile.server || activeProfile.servidor || '');
  const user = String(activeProfile.username || activeProfile.usuario || '').trim();
  return server + '|' + user;
}

function getMovieProgressKey(movie) {
  const id = String(movie?.stream_id ?? movie?.id ?? movie?.name ?? '').trim();
  return getProfileVodKey() + '|' + id;
}

function loadMovieProgress(movie) {
  try {
    const map = JSON.parse(localStorage.getItem(MOVIE_PROGRESS_KEY) || '{}');
    const rec = map[getMovieProgressKey(movie)];
    return rec && typeof rec.time === 'number' ? rec : null;
  } catch (_) {
    return null;
  }
}

function saveMovieProgress(movie, time, duration) {
  if (!movie || !Number.isFinite(time) || time < 15) return;
  if (Number.isFinite(duration) && duration > 0 && time / duration > 0.96) {
    clearMovieProgress(movie);
    return;
  }
  try {
    const map = JSON.parse(localStorage.getItem(MOVIE_PROGRESS_KEY) || '{}');
    map[getMovieProgressKey(movie)] = {
      time: Math.floor(time),
      duration: Math.floor(duration || 0),
      updatedAt: Date.now()
    };
    localStorage.setItem(MOVIE_PROGRESS_KEY, JSON.stringify(map));
  } catch (_) {}
}

function clearMovieProgress(movie) {
  if (!movie) return;
  try {
    const map = JSON.parse(localStorage.getItem(MOVIE_PROGRESS_KEY) || '{}');
    delete map[getMovieProgressKey(movie)];
    localStorage.setItem(MOVIE_PROGRESS_KEY, JSON.stringify(map));
  } catch (_) {}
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
    const data = await fetchJson(apiUrl(activeProfile, { action: 'get_vod_categories' }));
    if (!Array.isArray(data)) throw new Error('Respuesta no válida.');
    renderCategories(data);
    const firstCat = data.length ? String(data[0].category_id ?? data[0].id ?? '') : '';
    if (firstCat) await loadMovies(firstCat);
    else {
      $('movieGrid').replaceChildren();
      message('catalogMessage', 'Selecciona una categoría.', 'info');
    }
    ensureAllVodCatalog();
  } catch (error) {
    $('categoryList').replaceChildren();
    message('catalogMessage', 'No se pudieron cargar categorías: ' + error.message, 'error');
  }
}

function renderCategories(categories) {
  $('categoryList').replaceChildren();
  categories.forEach((category, idx) => {
    const id = String(category.category_id ?? category.id ?? '');
    const name = category.category_name || category.name || 'Categoría';
    if (id) addCategoryButton(name, id, idx === 0);
  });
}

function addCategoryButton(label, id, isFirst = false) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'category-chip' + (isFirst ? ' active' : '');
  button.textContent = label;
  button.dataset.categoryId = id;
  button.addEventListener('click', () => {
    document.querySelectorAll('#categoryList .category-chip').forEach(btn => btn.classList.remove('active'));
    button.classList.add('active');
    loadMovies(id);
  });
  $('categoryList').appendChild(button);
}

const vodCache = new Map();
async function loadMovies(categoryId) {
  if (!activeProfile) return;
  const cacheKey = getProfileVodKey() + '|' + String(categoryId);
  visibleMovies = Infinity;
  $('loadMoreButton').style.display = 'none';

  if (vodCache.has(cacheKey)) {
    allMovies = vodCache.get(cacheKey);
    await applyMovieSearch();
    message('catalogMessage', allMovies.length ? 'Películas listas.' : 'Sin películas.', allMovies.length ? 'success' : 'info');
    return;
  }

  $('movieGrid').replaceChildren();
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
  const term = $('movieSearch').value.trim().toLowerCase();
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
    if (!source || !source.length) source = allMovies;
    message('catalogMessage', 'Búsqueda global lista.', 'success');
  }
  filteredMovies = source.filter(movie => String(movie.name || '').toLowerCase().includes(term));
  visibleMovies = Infinity;
  renderMovies();
}

let searchDebounceTimer = null;
$('movieSearch').addEventListener('input', () => {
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
  if (posterObserver) posterObserver.disconnect();
  grid.replaceChildren();
  $('movieCount').textContent = filteredMovies.length + ' películas';

  const obs = getPosterObserver();
  const frag = document.createDocumentFragment();

  filteredMovies.forEach((movie, idx) => {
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
  $('loadMoreButton').style.display = visibleMovies < filteredMovies.length ? 'block' : 'none';

  if (!filteredMovies.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = 'Sin resultados';
    grid.appendChild(empty);
  }
}

$('loadMoreButton').addEventListener('click', () => {
  visibleMovies = Infinity;
  renderMovies();
});

function showMovieDetail(movie) {
  selectedMovie = movie;
  $('detailTitle').textContent = movie.name || 'Película';
  const saved = loadMovieProgress(movie);
  const basePlot = movie.plot || movie.description || '';
  $('detailDescription').textContent = saved
    ? `Continuar desde ${Math.floor(saved.time / 60)}:${String(saved.time % 60).padStart(2, '0')}. ${basePlot}`.trim()
    : basePlot;

  const detailPosterUrl = movie.stream_icon || movie.cover || movie.poster || '';
  $('detailPoster').src = detailPosterUrl;
  $('detailPoster').style.display = detailPosterUrl ? 'block' : 'none';

  const detail = $('movieDetail');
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
    if (!candidates.length) throw new Error('No se encontró el identificador de reproducción de esta película.');
    return candidates;
  }

  const ext = String(movie.container_extension || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
  const exts = [ext, 'mp4', 'm3u8', 'mkv'].filter((v, i, a) => v && a.indexOf(v) === i);

  exts.forEach(e => {
    pushUnique(`${server}/movie/${encodeURIComponent(user)}/${encodeURIComponent(pass)}/${encodeURIComponent(id)}.${e}`);
  });

  return candidates;
}

let movieCandidates = [];
let movieCandidateIdx = 0;
let moviePlaybackToken = 0;
let movieFallbackTimer = null;
let lastProgressSaveAt = 0;
let pendingResumeTime = 0;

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
    try { movieHls.destroy(); } catch (_) {}
    movieHls = null;
  }
  const video = $('movieVideo');
  if (!video) return;
  try { video.pause(); } catch (_) {}
  video.removeAttribute('src');
  video.load();
  currentMovieUrl = '';
}

function scheduleNextMovieCandidate(token, index) {
  clearMovieFallbackTimer();
  const nextIdx = index + 1;
  if (nextIdx >= movieCandidates.length) {
    showPlayerMessage('No se pudo reproducir en el reproductor interno. Revisa el formato o prueba otro enlace.');
    return;
  }
  movieFallbackTimer = setTimeout(() => {
    if (token !== moviePlaybackToken) return;
    playMovieCandidateAt(nextIdx, token);
  }, 600);
}

function playMovieCandidateAt(index, token = moviePlaybackToken) {
  const video = $('movieVideo');
  if (!video || token !== moviePlaybackToken) return;
  if (index >= movieCandidates.length) {
    showPlayerMessage('No se pudo reproducir en el reproductor interno.');
    return;
  }

  clearMovieFallbackTimer();
  movieCandidateIdx = index;
  currentMovieUrl = movieCandidates[index];

  if (movieHls) {
    try { movieHls.destroy(); } catch (_) {}
    movieHls = null;
  }

  const isHls = /\.m3u8($|\?)/i.test(currentMovieUrl);
  if (isHls && window.Hls && Hls.isSupported()) {
    movieHls = new Hls({ enableWorker: true });
    movieHls.loadSource(currentMovieUrl);
    movieHls.attachMedia(video);
    movieHls.on(Hls.Events.ERROR, (_, data) => {
      if (token !== moviePlaybackToken) return;
      if (data?.fatal) {
        try { movieHls?.destroy(); } catch (_) {}
        movieHls = null;
        scheduleNextMovieCandidate(token, movieCandidateIdx);
      }
    });
  } else {
    video.src = currentMovieUrl;
    video.load();
  }

  const playPromise = video.play();
  if (playPromise && typeof playPromise.catch === 'function') {
    playPromise.catch(err => {
      if (token !== moviePlaybackToken) return;
      if (err && err.name === 'NotAllowedError') {
        showPlayerMessage('Pulsa REPRODUCIR para iniciar.');
        return;
      }
      scheduleNextMovieCandidate(token, movieCandidateIdx);
    });
  }
}

$('movieVideo')?.addEventListener('loadedmetadata', () => {
  const video = $('movieVideo');
  if (!video || !pendingResumeTime) return;
  if (Number.isFinite(video.duration) && video.duration > pendingResumeTime + 5) {
    try { video.currentTime = pendingResumeTime; } catch (_) {}
  }
  pendingResumeTime = 0;
});

$('movieVideo')?.addEventListener('timeupdate', () => {
  const video = $('movieVideo');
  if (!video || !selectedMovie) return;
  const now = Date.now();
  if (now - lastProgressSaveAt < 10000) return;
  lastProgressSaveAt = now;
  saveMovieProgress(selectedMovie, video.currentTime, video.duration);
});

$('movieVideo')?.addEventListener('ended', () => {
  if (selectedMovie) clearMovieProgress(selectedMovie);
});

$('movieVideo')?.addEventListener('error', () => {
  const screen = $('moviePlayerScreen');
  if (!screen || !screen.classList.contains('active')) return;
  if (!movieCandidates.length) return;
  scheduleNextMovieCandidate(moviePlaybackToken, movieCandidateIdx);
});

async function openMoviePlayer(movie) {
  const screen = $('moviePlayerScreen');
  $('moviePlayerTitle').textContent = movie.name || 'PERCIA IPTV';
  hideMovieDetail();
  clearPlayerMessage();
  moviePlaybackToken += 1;
  const token = moviePlaybackToken;
  stopMoviePlayback();

  const saved = loadMovieProgress(movie);
  pendingResumeTime = saved?.time || 0;
  lastProgressSaveAt = 0;

  try {
    movieCandidates = buildMovieCandidates(movie);
    currentMovieUrl = movieCandidates[0] || '';
  } catch (error) {
    screen.classList.add('active');
    window.showMoviePlayerControls?.(true);
    showPlayerMessage(error.message);
    return;
  }

  screen.classList.add('active');
  window.showMoviePlayerControls?.(true);
  playMovieCandidateAt(0, token);
}

let closingMoviePlayer = false;
async function closeMoviePlayer() {
  if (closingMoviePlayer) return;
  closingMoviePlayer = true;
  try {
    const video = $('movieVideo');
    if (video && selectedMovie) {
      saveMovieProgress(selectedMovie, video.currentTime, video.duration);
    }
    moviePlaybackToken += 1;
    pendingResumeTime = 0;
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
  } finally {
    closingMoviePlayer = false;
  }
}
window.closeMoviePlayer = closeMoviePlayer;

$('prepareMovieButton')?.addEventListener('click', () => {
  if (selectedMovie) openMoviePlayer(selectedMovie);
});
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
  function syncPreview() { preview.textContent = searchInput.value || '(vacío)'; }
  function triggerSearch() { searchInput.dispatchEvent(new Event('input', { bubbles: true })); syncPreview(); }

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

  rows.forEach(row => {
    const rowEl = document.createElement('div');
    rowEl.className = 'percia-vk-row';
    row.forEach(label => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'percia-vk-key' + ((label === 'Espacio' || label === 'Limpiar' || label === 'Listo' || label === 'Cerrar') ? ' wide' : '');
      btn.textContent = label;
      btn.addEventListener('click', () => {
        if (label === '⌫') { searchInput.value = searchInput.value.slice(0, -1); triggerSearch(); }
        else if (label === 'Limpiar') { searchInput.value = ''; triggerSearch(); }
        else if (label === 'Espacio') { searchInput.value += ' '; triggerSearch(); }
        else if (label === 'Listo' || label === 'Cerrar') { closeKeyboard(true); }
        else { searchInput.value += label.toLowerCase(); triggerSearch(); }
      });
      rowEl.appendChild(btn);
    });
    keysBox.appendChild(rowEl);
    rowEls.push(rowEl);
  });

  function isMovieDir(e) {
    const k = e.keyCode || e.which;
    if (e.key === 'ArrowLeft' || e.key === 'Left' || k === 37 || k === 21) return 'left';
    if (e.key === 'ArrowUp' || e.key === 'Up' || k === 38 || k === 19) return 'up';
    if (e.key === 'ArrowRight' || e.key === 'Right' || k === 39 || k === 22) return 'right';
    if (e.key === 'ArrowDown' || e.key === 'Down' || k === 40 || k === 20) return 'down';
    return null;
  }

  function isMovieOk(e) {
    const k = e.keyCode || e.which;
    return e.key === 'Enter' || e.key === 'NumpadEnter' || e.key === 'Select' || k === 13 || k === 23 || k === 66;
  }

  window.addEventListener('keydown', (e) => {
    if (!vk.classList.contains('open')) return;
    const dirVk = isMovieDir(e);
    const okVk = isMovieOk(e);
    const isBack = (e.key === 'Escape' || e.key === 'Backspace' || e.keyCode === 27 || e.keyCode === 4);
    if (!dirVk && !okVk && !isBack) return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    if (isBack) { closeKeyboard(true); return; }
    const allKeys = Array.from(keysBox.querySelectorAll('.percia-vk-key'));
    if (!allKeys.length) return;
    let current = document.activeElement;
    if (!current || !vk.contains(current) || !current.classList.contains('percia-vk-key')) {
      current = keysBox.querySelector('.vk-focused') || allKeys[0];
      focusVkKey(current);
      return;
    }
    if (okVk) { current.click(); return; }
    const rowEl = current.closest('.percia-vk-row');
    const rIdx = rowEls.indexOf(rowEl);
    const rowKeys = Array.from(rowEl.querySelectorAll('.percia-vk-key'));
    const cIdx = rowKeys.indexOf(current);
    if (dirVk === 'left') focusVkKey(rowKeys[(cIdx - 1 + rowKeys.length) % rowKeys.length]);
    else if (dirVk === 'right') focusVkKey(rowKeys[(cIdx + 1) % rowKeys.length]);
    else {
      const targetRowIdx = dirVk === 'up' ? (rIdx - 1 + rowEls.length) % rowEls.length : (rIdx + 1) % rowEls.length;
      const targetKeys = Array.from(rowEls[targetRowIdx].querySelectorAll('.percia-vk-key'));
      const cx = current.getBoundingClientRect().left + current.getBoundingClientRect().width / 2;
      const best = targetKeys.reduce((a, b) => Math.abs(b.getBoundingClientRect().left + b.getBoundingClientRect().width / 2 - cx) < Math.abs(a.getBoundingClientRect().left + a.getBoundingClientRect().width / 2 - cx) ? b : a, targetKeys[0]);
      focusVkKey(best);
    }
  }, true);
})();
