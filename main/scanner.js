const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { shell } = require('electron');

const SHORTCUT_EXT = new Set(['.lnk', '.url', '.exe', '.bat', '.cmd']);
const EXE_SKIP = /(unins|uninstall|setup|install|crash|report|redist|vcredist|vc_redist|dxsetup|dotnet|directx|helper|updater|update|patcher|prereq|easyanticheat|eac_|be_service|battleye|cefprocess|webhelper|notification|overlay|benchmark|config|settings|server|editor|console|dump|7z|python|java|unity ?crash)/i;

function hashId(prefix, s) {
  return prefix + '-' + crypto.createHash('sha1').update(String(s).toLowerCase()).digest('hex').slice(0, 12);
}

function tidyName(name) {
  return String(name || '')
    .replace(/[™®©]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function nameFromFile(file) {
  let n = path.basename(file, path.extname(file));
  n = n.replace(/\s*-\s*(shortcut|verknüpfung|raccourci|acceso directo|collegamento|atalho)$/i, '');
  n = n.replace(/_+/g, ' ');
  return tidyName(n);
}

async function readText(file) {
  try {
    return await fsp.readFile(file, 'utf8');
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Shortcut folders                                                    */
/* ------------------------------------------------------------------ */

async function describeFile(file, extra = {}) {
  const ext = path.extname(file).toLowerCase();
  const name = nameFromFile(file);
  const base = { name, path: file, source: 'folder', ...extra };

  if (ext === '.url') {
    const text = (await readText(file)) || '';
    const m = text.match(/^\s*URL\s*=\s*(.+)$/im);
    if (!m) return null;
    const url = m[1].trim();
    return {
      ...base,
      id: hashId('lnk', file),
      launch: { type: 'uri', target: url },
    };
  }

  if (ext === '.lnk') {
    let link = null;
    try {
      link = shell.readShortcutLink(file);
    } catch {
      link = null;
    }
    const target = (link && link.target) || '';
    const args = (link && link.args) || '';
    if (target && /\.exe$/i.test(target) && fs.existsSync(target)) {
      return {
        ...base,
        id: hashId('lnk', file),
        exe: target,
        launch: { type: 'exe', target, args, cwd: (link && link.cwd) || path.dirname(target) },
      };
    }
    // Store apps, advertised shortcuts etc. — let the shell handle it.
    return { ...base, id: hashId('lnk', file), exe: target || null, launch: { type: 'shell', target: file } };
  }

  if (ext === '.exe') {
    return {
      ...base,
      id: hashId('exe', file),
      exe: file,
      launch: { type: 'exe', target: file, args: '', cwd: path.dirname(file) },
    };
  }

  if (ext === '.bat' || ext === '.cmd') {
    return { ...base, id: hashId('lnk', file), launch: { type: 'shell', target: file } };
  }
  return null;
}

function similarity(a, b) {
  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const x = norm(a);
  const y = norm(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.includes(y) || y.includes(x)) return 0.8;
  const grams = (s) => {
    const out = new Map();
    for (let i = 0; i < s.length - 1; i++) {
      const g = s.slice(i, i + 2);
      out.set(g, (out.get(g) || 0) + 1);
    }
    return out;
  };
  const gx = grams(x);
  const gy = grams(y);
  let hit = 0;
  for (const [g, n] of gx) hit += Math.min(n, gy.get(g) || 0);
  return (2 * hit) / (x.length + y.length - 2 || 1);
}

/** Find the most plausible game executable inside an install directory. */
async function findBestExe(dir, folderName, depth = 0, budget = { n: 0 }) {
  let entries;
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  let best = null;
  for (const e of entries) {
    if (++budget.n > 4000) break;
    const full = path.join(dir, e.name);
    if (e.isFile() && /\.exe$/i.test(e.name) && !EXE_SKIP.test(e.name)) {
      let size = 0;
      try {
        size = (await fsp.stat(full)).size;
      } catch {}
      const score = similarity(path.basename(e.name, '.exe'), folderName) * 3 + Math.min(size / 50e6, 1) - depth * 0.5;
      if (!best || score > best.score) best = { file: full, score };
    } else if (e.isDirectory() && depth < 2 && !/^(redist|_commonredist|directx|support|tools|docs?|engine|__installer|crashreport)/i.test(e.name)) {
      const sub = await findBestExe(full, folderName, depth + 1, budget);
      if (sub && (!best || sub.score > best.score)) best = sub;
    }
  }
  return best;
}

/**
 * Scan a folder for game shortcuts (.lnk/.url/.exe/.bat). Sub-folders that
 * contain shortcuts are scanned too; sub-folders without shortcuts are treated
 * as game install folders and the best executable inside is picked.
 */
async function scanFolder(folder) {
  const games = [];
  let entries;
  try {
    entries = await fsp.readdir(folder, { withFileTypes: true });
  } catch {
    return games;
  }

  for (const e of entries) {
    const full = path.join(folder, e.name);
    if (e.isFile() && SHORTCUT_EXT.has(path.extname(e.name).toLowerCase())) {
      if (path.extname(e.name).toLowerCase() === '.exe' && EXE_SKIP.test(e.name)) continue;
      const g = await describeFile(full, { folder });
      if (g) games.push(g);
    }
  }

  for (const e of entries) {
    if (!e.isDirectory() || e.name.startsWith('.') || e.name.startsWith('$')) continue;
    const full = path.join(folder, e.name);
    let sub;
    try {
      sub = await fsp.readdir(full, { withFileTypes: true });
    } catch {
      continue;
    }
    const shortcuts = sub.filter((s) => s.isFile() && /\.(lnk|url)$/i.test(s.name));
    if (shortcuts.length) {
      for (const s of shortcuts) {
        const g = await describeFile(path.join(full, s.name), { folder });
        if (g) games.push(g);
      }
      continue;
    }
    const best = await findBestExe(full, e.name);
    if (best) {
      games.push({
        id: hashId('dir', full),
        name: tidyName(e.name),
        path: full,
        folder,
        source: 'folder',
        exe: best.file,
        installDir: full,
        launch: { type: 'exe', target: best.file, args: '', cwd: path.dirname(best.file) },
      });
    }
  }
  return games;
}

module.exports = { scanFolder, findBestExe, describeFile, tidyName, hashId, similarity, EXE_SKIP };
