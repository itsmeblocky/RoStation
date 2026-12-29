const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { app } = require('electron');
const scanner = require('./scanner');
const roblox = require('./roblox');
const meta = require('./metadata');
const emulators = require('./emulators');
const sgdb = require('./sgdb');
const { sanitizeChoice: themeChoice } = require('./thememusic');

const ART_KEYS = ['hero', 'logo', 'capsule', 'banner', 'grid', 'icon'];

class Library {
  /**
   * @param {object} o
   * @param {import('./store').JsonStore} o.store    library.json
   * @param {import('./store').JsonStore} o.settings settings.json
   * @param {string} o.artDir
   * @param {(channel: string, payload: any) => void} o.send
   */
  constructor({ store, settings, artDir, send }) {
    this.store = store;
    this.settings = settings;
    this.artDir = artDir;
    this.send = send;
    this.scanning = null;
    this.emulatorInfo = {}; // platform -> what the emulator is (emulators.detectSwitch) and its game count
    this.publishTimer = null;
    if (!Array.isArray(this.store.data.games)) this.store.data.games = [];
    if (!Array.isArray(this.store.data.excluded)) this.store.data.excluded = [];
  }

  get games() {
    return this.store.data.games;
  }

  find(id) {
    return this.games.find((g) => g.id === id);
  }

  artPath(id) {
    return path.join(this.artDir, id.replace(/[^a-z0-9_-]/gi, '_'));
  }

  publish(now = false) {
    clearTimeout(this.publishTimer);
    const go = () => this.send('library:changed', this.games);
    if (now) go();
    else this.publishTimer = setTimeout(go, 250);
  }

  save() {
    this.store.saveSoon();
    this.publish();
  }

  progress(p) {
    this.send('scan:progress', p);
  }

  notify(title, body, icon = 'library') {
    this.send('notify', { title, body, icon });
  }

  newGame(r) {
    return {
      ...r,
      addedAt: Date.now(),
      lastPlayed: 0,
      playtime: 0,
      launchCount: 0,
      favorite: false,
      hidden: false,
      category: 'game',
      art: {},
      artVersion: 0,
      meta: {},
      screenshots: [],
      metaStatus: 'pending',
    };
  }

  /* -------------------------------------------------------------- */

  scan({ silent = false } = {}) {
    if (this.scanning) return this.scanning;
    this.scanning = this._scan(silent).finally(() => {
      this.scanning = null;
    });
    return this.scanning;
  }

  async _scan(silent) {
    const s = this.settings.data;
    this.progress({ active: true, label: 'Scanning for games…', current: 0, total: 0 });

    const found = [];
    if (s.scanRoblox) {
      try {
        const rb = await roblox.scan({ userId: s.robloxUserId, cookie: s.robloxCookie });
        found.push(...(rb && rb.games ? rb.games : []));
      } catch (err) {
        console.warn('[scan] roblox failed', err);
      }
    }
    for (const folder of s.folders || []) {
      this.progress({ active: true, label: `Scanning ${path.basename(folder) || folder}…`, current: 0, total: 0 });
      found.push(...(await scanner.scanFolder(folder)));
    }
    // Each console's emulator (Switch, Switch 2), with its own game folders.
    for (const platform of emulators.PLATFORMS) {
      const sw = s.emulators && s.emulators[platform];
      if (!sw || !sw.exe) {
        delete this.emulatorInfo[platform];
        continue;
      }
      this.progress({ active: true, label: platform === 'switch2' ? 'Scanning Nintendo Switch 2 games…' : 'Scanning Nintendo Switch games…', current: 0, total: 0 });
      try {
        const r = await emulators.scanSwitch(sw, platform);
        this.emulatorInfo[platform] = r.info ? { ...r.info, count: r.games.length } : null;
        found.push(...r.games);
      } catch (err) {
        console.warn(`[scan] ${platform} failed`, err);
      }
    }

    const added = this.merge(found);
    this.store.saveNow();
    this.publish(true);

    const pending = this.games.filter((g) => g.metaStatus === 'pending' || g.metaStatus === 'error');
    if (pending.length) await this.fetchMetadata(pending);

    this.progress({ active: false });
    // Owned Steam games that aren't installed join quietly (the library shows them as downloadable).
    const fresh = added.filter((g) => g.installed !== false);
    if (!silent || fresh.length) {
      if (fresh.length) {
        this.notify(
          fresh.length === 1 ? 'New game added' : `${fresh.length} new games added`,
          fresh.slice(0, 3).map((g) => g.name).join(', ') + (fresh.length > 3 ? '…' : ''),
          'library'
        );
      } else if (!silent) {
        this.notify('Library is up to date', `${this.games.length} games in your library`, 'check');
      }
    }
    return { added: added.length, total: this.games.length };
  }

  /** Merge scan results into the library. Returns the newly added games. */
  merge(found) {
    for (const g of this.games) for (const k of ['update', 'updateRequested', 'manifest']) delete g[k];
    const s = this.settings.data;
    const excluded = new Set(this.store.data.excluded);
    const byId = new Map(this.games.map((g) => [g.id, g]));
    // Emulated games, by ROM: a shortcut that starts the emulator with one of
    // them gives way to the emulator's own entry (and hands over its history).
    const roms = new Map(found.filter((r) => r.source === 'emulator').map((r) => [path.normalize(r.path).toLowerCase(), r]));
    const romShortcut = (g) => g.source !== 'emulator' && roms.get(emulators.romOfLaunch(g.launch));
    const seen = new Set();
    const added = [];

    for (const r of found) {
      if (excluded.has(r.id) || seen.has(r.id)) continue;
      if (romShortcut(r)) continue;
      seen.add(r.id);
      const g = byId.get(r.id);
      if (g) {
        const ownArgs = g.argsEdited && g.launch && g.launch.type === 'exe' ? g.launch.args : null;
        for (const k of ['launch', 'direct', 'directSafe', 'storeId', 'altDirs', 'path', 'folder', 'installDir', 'exe', 'sizeOnDisk', 'installed']) {
          if (r[k] !== undefined) g[k] = r[k];
        }
        // Arguments the user set for a shortcut/.exe game win over the shortcut's own.
        if (ownArgs !== null && g.launch && g.launch.type === 'exe') g.launch = { ...g.launch, args: ownArgs };
        if (!g.nameLocked && !g.meta?.title) g.name = r.name;
      } else {
        const ng = this.newGame(r);
        // Already in the library as a shortcut to the emulator: keep its history.
        const old = r.source === 'emulator' && this.games.find((o) => romShortcut(o) === r);
        if (old) {
          for (const k of ['addedAt', 'lastPlayed', 'playtime', 'launchCount', 'favorite', 'hidden', 'pauseMode', 'controllerMode', 'padEmulation']) {
            if (old[k] !== undefined) ng[k] = old[k];
          }
          if (old.nameLocked) Object.assign(ng, { name: old.name, nameLocked: true });
        }
        this.games.push(ng);
        byId.set(ng.id, ng);
        // Not announced as new when it only replaced its shortcut.
        if (!old) added.push(ng);
      }
    }

    const folders = new Set(s.folders || []);
    const removed = [];
    this.store.data.games = this.games.filter((g) => {
      if (romShortcut(g)) {
        removed.push(g);
        return false;
      }
      let keep = true;
      if (g.source === 'folder') keep = folders.has(g.folder) && seen.has(g.id);
      else if (g.source === 'emulator') keep = seen.has(g.id);
      if (!keep) removed.push(g);
      return keep;
    });
    for (const g of removed) this.deleteArt(g.id);
    return added;
  }

  async importPaths(paths) {
    const found = [];
    const addFolders = [];
    for (const p of paths) {
      let st;
      try {
        st = await fsp.stat(p);
      } catch {
        continue;
      }
      if (st.isDirectory()) addFolders.push(p);
      else {
        const g = await scanner.describeFile(p, { source: 'manual' });
        if (g) found.push(g);
      }
    }
    const added = [];
    const excluded = new Set(this.store.data.excluded);
    for (const r of found) {
      if (this.find(r.id)) continue;
      this.store.data.excluded = this.store.data.excluded.filter((x) => x !== r.id);
      excluded.delete(r.id);
      const ng = this.newGame(r);
      this.games.push(ng);
      added.push(ng);
    }
    if (addFolders.length) {
      const s = this.settings.data;
      s.folders = [...new Set([...(s.folders || []), ...addFolders])];
      this.settings.saveNow();
      this.send('settings:changed', s);
    }
    this.store.saveNow();
    this.publish(true);
    if (addFolders.length) {
      const r = await this.scan({ silent: false });
      return added.length + ((r && r.added) || 0) + addFolders.length;
    }
    if (added.length) {
      await this.fetchMetadata(added);
      this.notify(added.length === 1 ? 'Game added' : `${added.length} games added`, added.map((g) => g.name).join(', '), 'library');
    }
    return added.length;
  }

  /* -------------------------------------------------------------- */

  async fetchMetadata(games, { force = false } = {}) {
    if (!games.length) return;
    const s = this.settings.data;
    const total = games.length;
    let done = 0;
    this.progress({ active: true, label: 'Finding artwork…', current: 0, total });

    // Artwork downloads.
    await meta.pool(games, 4, async (g) => {
      this.progress({ active: true, label: `Downloading artwork · ${g.name}`, current: done, total });
      try {
        await this.fetchArtFor(g, null, force, s);
      } catch (err) {
        console.warn('[metadata] failed for', g.name, err);
        g.metaStatus = 'error';
      }
      done++;
      this.progress({ active: true, label: `Downloading artwork · ${g.name}`, current: done, total });
      this.save();
    });
    this.store.saveNow();
    this.publish(true);
    this.progress({ active: false });
  }

  async fetchArtFor(g, item, force, s) {
    const dir = this.artPath(g.id);
    await fsp.mkdir(dir, { recursive: true });
    const custom = g.customArt || {};
    if (force) {
      for (const f of await fsp.readdir(dir)) {
        if (!f.startsWith('custom-')) await fsp.rm(path.join(dir, f), { force: true });
      }
    }

    const art = {};
    for (const k of ART_KEYS) if (custom[k] && g.art && g.art[k]) art[k] = g.art[k];

    // A Switch (or Switch 2) game: Nintendo's own name, box art, square and wide images.
    let nin = null;
    if (g.platform === 'switch' || g.platform === 'switch2') {
      try {
        nin = await emulators.nintendoLookup(g, meta.scoreMatch);
      } catch {}
    }
    const ninArt = nin ? emulators.nintendoCandidates(nin) : null;
    let sg = null;
    const sgKey = sgdb.keyFor(s.sgdbKey);
    if (sgKey) {
      try {
        sg = await meta.sgdbCandidates(sgKey, g);
      } catch {}
    }
    const preferSg = s.artSource === 'sgdb';
    const order = (k) => {
      const a = [...((ninArt && ninArt[k]) || [])];
      const b = (sg && sg[k]) || [];
      return preferSg ? [...b, ...a] : [...a, ...b];
    };

    const get = async (k, list) => {
      if (art[k] || !list.length) return;
      art[k] = await meta.download(list, path.join(dir, k));
    };
    await Promise.all([get('hero', order('hero')), get('logo', order('logo')), get('capsule', order('capsule')), get('banner', order('banner'))]);
    if (sg && sg.grid.length) await get('grid', sg.grid.slice(0, 3));
    if (ninArt) await get('grid', ninArt.grid);

    // Executable icon as a last-resort tile (an emulator's icon says nothing about the game).
    const exe = g.platform ? null : g.exe || (g.launch && g.launch.type === 'exe' ? g.launch.target : null);
    if (!art.icon && exe && fs.existsSync(exe)) {
      try {
        const img = await app.getFileIcon(exe, { size: 'large' });
        if (!img.isEmpty()) {
          await fsp.writeFile(path.join(dir, 'icon.png'), img.toPNG());
          art.icon = 'icon.png';
        }
      } catch {}
    }

    for (const k of Object.keys(art)) if (!art[k]) delete art[k];
    g.art = art;
    g.artVersion = Date.now();
    if (nin) {
      g.meta = emulators.nintendoMeta(nin);
      g.screenshots = [];
      if (!g.nameLocked && g.meta.title) g.name = g.meta.title;
    } else {
      g.meta = {};
      g.screenshots = [];
    }
    g.metaStatus = sg || nin ? 'ok' : 'notfound';
  }

  async setMatch(id) {
    const g = this.find(id);
    if (!g) return null;
    g.customArt = {};
    await this.fetchMetadata([g], { force: true });
    return g;
  }

  async setCustomArt(id, kind, file) {
    const g = this.find(id);
    if (!g || !ART_KEYS.includes(kind)) return null;
    const dir = this.artPath(g.id);
    await fsp.mkdir(dir, { recursive: true });
    for (const f of await fsp.readdir(dir)) {
      if (f.startsWith(`custom-${kind}.`)) await fsp.rm(path.join(dir, f), { force: true });
    }
    const name = `custom-${kind}${path.extname(file).toLowerCase() || '.png'}`;
    await fsp.copyFile(file, path.join(dir, name));
    g.art = { ...(g.art || {}), [kind]: name };
    g.customArt = { ...(g.customArt || {}), [kind]: true };
    g.artVersion = Date.now();
    this.save();
    return g;
  }

  /* -------------------------------------------------------------- */

  update(id, patch) {
    const g = this.find(id);
    if (!g) return null;
    const allowed = ['name', 'favorite', 'hidden', 'category', 'lastPlayed', 'launchCount', 'playtime', 'pauseMode', 'launchMode', 'controllerMode', 'padEmulation'];
    for (const k of allowed) if (k in patch) g[k] = patch[k];
    if ('padEmulation' in patch && !['dualsense', 'dualshock4', 'xbox360'].includes(g.padEmulation)) delete g.padEmulation; // follows the setting
    if ('themeMusic' in patch) {
      // Options › Theme Music: off, a chosen track or file; nothing = found automatically.
      const choice = themeChoice(patch.themeMusic);
      if (choice) g.themeMusic = choice;
      else delete g.themeMusic;
    }
    if ('name' in patch) g.nameLocked = true;
    if (patch.launchArgs !== undefined) {
      if (g.launch && g.launch.type === 'exe') {
        g.launch.args = patch.launchArgs;
        g.argsEdited = true; // kept when a rescan reads the shortcut again
      } else g.launchArgs = patch.launchArgs; // added to store and direct starts
    }
    this.save();
    return g;
  }

  remove(id) {
    const g = this.find(id);
    if (!g) return;
    // Manually added entries are removed outright; only scanned games need
    // an exclusion to prevent them from returning on the next scan.
    if (g.source === 'manual') {
      this.store.data.excluded = this.store.data.excluded.filter((x) => x !== id);
    } else if (!this.store.data.excluded.includes(id)) this.store.data.excluded.push(id);
    this.store.data.games = this.games.filter((x) => x.id !== id);
    this.deleteArt(id);
    this.save();
  }

  /** Drop a game that is gone from the PC (deleted), without ignoring it in future scans. */
  forget(id) {
    if (!this.find(id)) return;
    this.store.data.games = this.games.filter((x) => x.id !== id);
    this.deleteArt(id);
    this.save();
  }

  restoreExcluded() {
    const n = this.store.data.excluded.length;
    this.store.data.excluded = [];
    this.store.saveNow();
    return n;
  }

  deleteArt(id) {
    fs.rm(this.artPath(id), { recursive: true, force: true }, () => {});
  }

  async reset() {
    this.store.data.games = [];
    this.store.data.excluded = [];
    await fsp.rm(this.artDir, { recursive: true, force: true });
    this.store.saveNow();
    this.publish(true);
  }

  async cacheSize() {
    let total = 0;
    const walk = async (d) => {
      let entries;
      try {
        entries = await fsp.readdir(d, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        const f = path.join(d, e.name);
        if (e.isDirectory()) await walk(f);
        else {
          try {
            total += (await fsp.stat(f)).size;
          } catch {}
        }
      }
    };
    await walk(this.artDir);
    return total;
  }
}

module.exports = { Library };

