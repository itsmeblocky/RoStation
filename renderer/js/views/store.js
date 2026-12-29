// PS Store-style Roblox game browsing view
import { api, state, pushNotification } from '../state.js';
import { icon } from '../ui/icons.js';
import { t } from '../i18n.js';

export class StoreView {
  name = 'store';

  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'view store-view';
    this.games = [];
    this.genres = [
      { id: 'all', label: 'All' },
      { id: 'action', label: 'Action' },
      { id: 'adventure', label: 'Adventure' },
      { id: 'rpg', label: 'RPG' },
      { id: 'horror', label: 'Horror' },
      { id: 'obby', label: 'Obby' },
      { id: 'puzzle', label: 'Puzzle' },
    ];
    this.activeGenre = 'all';
    this.query = '';
  }

  async load() {
    // Load user's Roblox games via existing library scan if available
    try {
      const sc = await api.scan();
      if (sc && sc.games) this.games = sc.games;
    } catch (e) { /* ignore */ }
    // If empty, try fetching directly from roblox module via preload bridge if available
    if (!this.games.length) {
      try {
        const res = await api.getRobloxGames?.();
        if (res && res.games) this.games = res.games;
      } catch (e) { /* ignore */ }
    }
    this.render();
  }

  filter() {
    return this.games.filter((g) => {
      const name = (g.name || g.displayName || '').toLowerCase();
      const genre = (g.genre || '').toLowerCase();
      const matchesQuery = !this.query || name.includes(this.query.toLowerCase());
      const matchesGenre = this.activeGenre === 'all' || genre.includes(this.activeGenre) || name.includes(this.activeGenre);
      return matchesQuery && matchesGenre;
    });
  }

  render() {
    const featured = this.games.slice(0, 5);
    const list = this.filter();
    const searchValue = this.query || '';

    const genreTabs = this.genres.map((g) =>
      `<button class="store-tab ${this.activeGenre === g.id ? 'active' : ''}" onclick="store.setGenre('${g.id}')">${t(g.label)}</button>`
    ).join('');

    const featuredHTML = featured.length
      ? `<div class="store-carousel"><h3>${t('Featured')}</h3><div class="carousel-track">` + featured.map((g) => {
          const thumb = g.iconUrl || g.thumbnailUrl || '';
          return `<a class="carousel-card" onclick="store.openGame('${g.id || g.placeId || g.universeId}')"><img src="${thumb}" alt="" onerror="this.style.display='none'"/><div class="carousel-title">${this.escape(g.name || g.displayName || 'Game')}</div></a>`;
        }).join('') + `</div></div>`
      : '';

    const gridHTML = `<div class="store-grid">` + list.map((g) => {
      const thumb = g.iconUrl || g.thumbnailUrl || '';
      return `<a class="store-card" onclick="store.openGame('${g.id || g.placeId || g.universeId}')"><img src="${thumb}" alt="" onerror="this.style.display='none'"/><div class="store-card-title">${this.escape(g.name || g.displayName || 'Game')}</div><div class="store-card-sub">${this.escape(g.genres ? g.genres.join(', ') : (g.genre || ''))}</div></a>`;
    }).join('') + `</div>`;

    this.el.innerHTML = `
      <style>
        .store-view { padding: 24px; color: #eee; background: #0d0d0d; min-height: 100vh; }
        .store-header { display: flex; align-items: center; gap: 12px; margin-bottom: 16px; }
        .store-header h1 { font-size: 28px; margin: 0; letter-spacing: 0.5px; }
        .store-search { flex: 1; max-width: 480px; }
        .store-search input { width: 100%; padding: 10px 14px; border-radius: 999px; border: 1px solid #333; background: #161616; color: #fff; font-size: 15px; outline: none; }
        .store-tabs { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 16px; }
        .store-tab { background: #181818; border: 1px solid #2a2a2a; color: #ccc; padding: 6px 14px; border-radius: 999px; font-size: 13px; cursor: pointer; }
        .store-tab.active { background: #e60012; border-color: #e60012; color: #fff; }
        .store-carousel { margin-bottom: 24px; }
        .store-carousel h3 { margin: 0 0 10px; font-size: 18px; }
        .carousel-track { display: flex; gap: 14px; overflow-x: auto; padding-bottom: 8px; }
        .carousel-card { flex: 0 0 240px; background: #161616; border-radius: 12px; overflow: hidden; text-decoration: none; color: inherit; border: 1px solid #222; }
        .carousel-card img { width: 100%; height: 140px; object-fit: cover; display: block; }
        .carousel-title { padding: 10px; font-weight: 600; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .store-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 14px; }
        .store-card { background: #161616; border: 1px solid #222; border-radius: 10px; overflow: hidden; text-decoration: none; color: inherit; transition: transform .1s; }
        .store-card:hover { transform: translateY(-2px); border-color: #333; }
        .store-card img { width: 100%; height: 120px; object-fit: cover; display: block; }
        .store-card-title { padding: 8px 10px 0; font-weight: 600; font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .store-card-sub { padding: 4px 10px 10px; font-size: 12px; color: #aaa; }
      </style>
      <div class="store-header">
        <h1>RoStation Store</h1>
        <div class="store-search"><input type="text" id="store-search" value="${searchValue}" placeholder="Search Roblox games…" oninput="store.setQuery(this.value)"/></div>
      </div>
      <div class="store-tabs">${genreTabs}</div>
      ${featuredHTML}
      <div style="margin:12px 0"><h3>${t('Browse')}</h3></div>
      ${gridHTML || `<div style="color:#777">No games found.</div>`}
    `;

    // Bind global handler for click events (simple approach)
    window.store = this;
  }

  setGenre(id) {
    this.activeGenre = id;
    this.render();
  }

  setQuery(q) {
    this.query = q;
    this.render();
  }

  openGame(id) {
    if (!id) return;
    // Launch via existing library mechanism: open game view
    if (window.host && window.host.openView) window.host.openView('library', { gameId: id });
    else if (window.api && window.api.launchRobloxGame) window.api.launchRobloxGame(id);
    else pushNotification({ title: 'Launch', body: 'Game selected: ' + id, icon: 'game' });
  }

  escape(s) {
    const d = document.createElement('div');
    d.textContent = s;
    return d.innerHTML;
  }

  enter() {
    this.load();
  }

  leave() {}
}
