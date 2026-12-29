// Roblox provider.
// Game listing via the Roblox API (https://games.roblox.com, https://thumbnails.roblox.com)
// and launching a place via the Roblox Player executable found in %LOCALAPPDATA%\Roblox.

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { execFile } = require('child_process');

const ROBLOX_API = 'https://games.roblox.com/v2';
const THUMB_API = 'https://thumbnails.roblox.com/v1';

function execLocal(cmd, args) {
  return new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, shell: false }, (err, stdout) => {
      if (err) return resolve(null);
      return resolve(stdout);
    });
  });
}

function localAppData() {
  return process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE || process.env.HOMEDRIVE + process.env.USERPROFILE, 'AppData', 'Local');
}

// Locate the Roblox Player executable (RobloxPlayerBeta.exe) in
// %LOCALAPPDATA%\Roblox (direct or under Versions\<version>\).
async function findRobloxPlayer() {
  const base = path.join(localAppData(), 'Roblox');
  const direct = path.join(base, 'RobloxPlayerBeta.exe');
  if (fs.existsSync(direct)) return direct;
  try {
    const entries = await fsp.readdir(path.join(base, 'Versions'));
    for (const e of entries) {
      const candidate = path.join(base, 'Versions', e, 'RobloxPlayerBeta.exe');
      if (fs.existsSync(candidate)) return candidate;
    }
  } catch {}
  return null;
}

// Discover logged-in user ids via the registry
// (HKCU\SOFTWARE\Roblox\RobloxStudio\LoggedInUsersStore\).
async function findLoggedInUserIds() {
  const out = await execLocal('reg', ['query', 'HKCU\Software\Roblox\RobloxStudio\LoggedInUsersStore', '/ve']);
  if (!out) return [];
  const ids = new Set();
  for (const line of out.split('\n')) {
    const m = line.match(/(\d+)$/);
    if (m) ids.add(m[1]);
  }
  return [...ids];
}

async function apiGet(url) {
  const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
  if (!res.ok) throw new Error('Roblox API request failed: ' + res.status);
  return res.json();
}

// List the games (universes) the given user has played via the public API.
async function fetchUserGames(userId) {
  const url = `${ROBLOX_API}/users/${encodeURIComponent(userId)}/games`;
  const data = await apiGet(url);
  return (Array.isArray(data) ? data : []).filter((g) => g && (g.placeId || g.id));
}

// Fetch game icons (thumbnails) for the given universe ids.
async function fetchGameIcons(universeIds) {
  const ids = universeIds.filter(Boolean);
  if (!ids.length) return {};
  const url = `${THUMB_API}/v1/games/icons?universeIds=${encodeURIComponent(ids.join(','))}&size=150x150&format=Png`;
  const data = await apiGet(url);
  return data || {};
}

// Build library game entries for the user's Roblox games.
async function scan({ userId, cookie } = {}) {
  const games = [];
  let uid = userId;
  if (!uid) {
    const ids = await findLoggedInUserIds();
    if (!ids.length) return { found: false, games };
    uid = ids[0];
  }
  let list;
  try {
    list = await fetchUserGames(uid);
  } catch (err) {
    console.warn('[roblox] fetch games failed', err);
    return { found: false, games };
  }
  if (!list.length) return { found: false, games };
  const exe = await findRobloxPlayer();
  if (!exe) return { found: true, games, error: 'RobloxPlayerBeta.exe not found' };
  // Resolve thumbnails in one batch.
  const icons = await fetchGameIcons(list.map((g) => g.id));
  for (const g of list) {
    const id = g.id;
    const placeId = g.placeId || id;
    const icon = icons[id] || icons[g.placeId];
    games.push({
      id,
      name: g.name || 'Roblox Game',
      path: null,
      folder: null,
      source: 'roblox',
      exe,
      installDir: null,
      launch: { type: 'exe', target: exe, args: [`--gameId=${placeId}`], cwd: path.dirname(exe) },
      robloxUserId: uid,
      robloxUniverseId: id,
      robloxPlaceId: placeId,
      icon,
    });
  }
  return { found: true, games, userId: uid };
}

module.exports = { scan, findRobloxPlayer, findLoggedInUserIds, fetchUserGames, fetchGameIcons };
