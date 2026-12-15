/**
 * Filament-Sharing API (Google Apps Script, bound to the sheet "Filament-Sharing").
 * Part 1: reading. Writing follows later.
 */

// Tabs that are not person tabs.
const TAB_NUMBERING = 'Nummerierungssystem';
const TAB_FILAMENTS = 'Filamente';
const SYSTEM_TABS = [TAB_NUMBERING, TAB_FILAMENTS];

// Marker for numbers that must not be used anymore.
const UNUSED_MARK = 'nicht verwendet!';

/**
 * Reads everything the app needs in one go.
 * Uses display values so numbers like "01" stay text.
 */
function readAll() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  return {
    ok: true,
    lists: readLists(ss),
    filaments: readFilaments(ss),
    people: readPeople(ss),
    spools: readSpools(ss)
  };
}

/** Four lists from tab "Nummerierungssystem" (number + name, colors also family). */
function readLists(ss) {
  const sh = ss.getSheetByName(TAB_NUMBERING);
  const last = sh.getLastRow();
  if (last < 2) return { manufacturers: [], materials: [], series: [], colors: [] };
  const rows = sh.getRange(2, 1, last - 1, 12).getDisplayValues();

  function pick(nrCol, nameCol, familyCol) {
    const out = [];
    rows.forEach(function (r) {
      const nr = r[nrCol].trim();
      const name = r[nameCol].trim();
      if (!nr || !name || name === UNUSED_MARK) return;
      const item = { nr: nr, name: name };
      if (familyCol !== undefined) item.family = r[familyCol].trim();
      out.push(item);
    });
    return out;
  }

  return {
    manufacturers: pick(0, 1),   // A, B
    materials: pick(3, 4),       // D, E
    series: pick(6, 7),          // G, H
    colors: pick(9, 10, 11)      // J, K, L
  };
}

/** Catalog from tab "Filamente" (data starts in row 3). */
function readFilaments(ss) {
  const sh = ss.getSheetByName(TAB_FILAMENTS);
  const last = sh.getLastRow();
  if (last < 3) return [];
  const rows = sh.getRange(3, 1, last - 2, 12).getDisplayValues();
  const out = [];
  rows.forEach(function (r) {
    const fid = [r[0], r[2], r[4], r[6]].map(function (v) { return v.trim(); });
    if (fid.some(function (v) { return !v; })) return; // skip incomplete rows
    out.push({
      fid: fid.join('-'),
      manufacturer: r[7].trim(),
      material: r[8].trim(),
      series: r[9].trim(),
      color: r[10].trim(),
      image: r[11].trim()
    });
  });
  return out;
}

/** Person tabs = every tab except the system tabs. */
function readPeople(ss) {
  return ss.getSheets()
    .map(function (sh) { return sh.getName(); })
    .filter(function (name) { return SYSTEM_TABS.indexOf(name) === -1; });
}

/** All spools of all persons. Empty ones ("Leer") are included, the app hides them. */
function readSpools(ss) {
  const out = [];
  readPeople(ss).forEach(function (person) {
    const sh = ss.getSheetByName(person);
    const last = sh.getLastRow();
    if (last < 2) return;
    const rows = sh.getRange(2, 1, last - 1, 6).getDisplayValues();
    rows.forEach(function (r) {
      const fid = r[0].trim();
      const spoolId = r[2].trim();
      if (!fid || !spoolId) return; // skip empty rows
      const weight = r[5].trim();
      out.push({
        person: person,
        fid: fid,
        spoolId: spoolId,
        color: r[3].trim(),
        level: r[4].trim(),
        weight: weight === '' ? null : Number(weight)
      });
    });
  });
  return out;
}

/** Manual test in the editor: prints counts and one example of each. */
function testRead() {
  const data = readAll();
  Logger.log('Manufacturers: ' + data.lists.manufacturers.length);
  Logger.log('Materials: ' + data.lists.materials.length);
  Logger.log('Series: ' + data.lists.series.length);
  Logger.log('Colors: ' + data.lists.colors.length);
  Logger.log('Filaments: ' + data.filaments.length);
  Logger.log('People: ' + data.people.join(', '));
  Logger.log('Spools: ' + data.spools.length);
  Logger.log('Example filament: ' + JSON.stringify(data.filaments[0]));
  Logger.log('Example spool: ' + JSON.stringify(data.spools[0]));
}

/* ------------------------------------------------------------------ */
/* Part 2: writing spools                                              */
/* ------------------------------------------------------------------ */

const LEVELS = ['Voll', 'Halb Voll', 'Fast Leer', 'Leer', 'Gewicht'];
const LEVEL_WEIGHT = 'Gewicht';

/** Returns the person tab or throws if it is missing or a system tab. */
function getPersonSheet(ss, person) {
  if (!person || SYSTEM_TABS.indexOf(person) !== -1) throw new Error('Unknown person: ' + person);
  const sh = ss.getSheetByName(person);
  if (!sh) throw new Error('Unknown person: ' + person);
  return sh;
}

/** Checks fill level and weight, returns the weight to write ('' if none). */
function checkLevel(level, weight) {
  if (LEVELS.indexOf(level) === -1) throw new Error('Invalid fill level: ' + level);
  if (level !== LEVEL_WEIGHT) return '';
  const w = Number(weight);
  if (!isFinite(w) || w < 0) throw new Error('Invalid weight: ' + weight);
  return Math.round(w);
}

/** Looks up the color name for a filament ID that exists in the catalog. */
function colorForFid(ss, fid) {
  const fil = readFilaments(ss).filter(function (f) { return f.fid === fid; })[0];
  if (!fil) throw new Error('Filament not in catalog: ' + fid);
  return fil.color;
}

/** Next free spool ID across all persons, at least 3 digits. */
function nextSpoolNumber(ss) {
  let max = 0;
  readSpools(ss).forEach(function (s) {
    const n = parseInt(s.spoolId, 10);
    if (n > max) max = n;
  });
  return max + 1;
}

function padSpoolId(n) {
  const s = String(n);
  return s.length < 3 ? ('000' + s).slice(-3) : s;
}

/** Row number (1-based) of a spool in a person tab, or throws. */
function findSpoolRow(sh, spoolId) {
  const last = sh.getLastRow();
  if (last >= 2) {
    const ids = sh.getRange(2, 3, last - 1, 1).getDisplayValues();
    for (let i = 0; i < ids.length; i++) {
      if (ids[i][0].trim() === spoolId) return i + 2;
    }
  }
  throw new Error('Spool not found: ' + spoolId);
}

/** Writes one spool row. Columns A to E as text, F as number. */
function writeSpoolRow(sh, row, fid, spoolId, color, level, weight) {
  sh.getRange(row, 1, 1, 5).setNumberFormat('@')
    .setValues([[fid, '-', spoolId, color, level]]);
  sh.getRange(row, 6).setValue(weight);
}

/** Runs fn while holding the script lock (no double spool IDs). */
function withLock(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

/** Adds `count` spools of one filament to a person. Returns the new spool IDs. */
function addSpools(person, fid, level, weight, count) {
  return withLock(function () {
    return addSpoolsUnlocked(SpreadsheetApp.getActiveSpreadsheet(), person, fid, level, weight, count);
  });
}

/** Same as addSpools, but the caller must already hold the lock. */
function addSpoolsUnlocked(ss, person, fid, level, weight, count) {
  const sh = getPersonSheet(ss, person);
  const w = checkLevel(level, weight);
  const color = colorForFid(ss, fid);
  const n = Math.max(1, Math.min(50, parseInt(count, 10) || 1));
  let next = nextSpoolNumber(ss);
  const ids = [];
  for (let i = 0; i < n; i++) {
    const id = padSpoolId(next++);
    writeSpoolRow(sh, sh.getLastRow() + 1, fid, id, color, level, w);
    ids.push(id);
  }
  return { ok: true, fid: fid, spoolIds: ids };
}

/** Changes filament, fill level and weight of an existing spool. */
function updateSpool(person, spoolId, fid, level, weight) {
  return withLock(function () {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sh = getPersonSheet(ss, person);
    const row = findSpoolRow(sh, spoolId);
    const w = checkLevel(level, weight);
    writeSpoolRow(sh, row, fid, spoolId, colorForFid(ss, fid), level, w);
    return { ok: true, spoolId: spoolId };
  });
}

/** Removes a spool row completely. */
function deleteSpool(person, spoolId) {
  return withLock(function () {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sh = getPersonSheet(ss, person);
    sh.deleteRow(findSpoolRow(sh, spoolId));
    return { ok: true, spoolId: spoolId };
  });
}

/* ------------------------------------------------------------------ */
/* Part 3: creating new list entries and catalog rows ("+" button)     */
/* ------------------------------------------------------------------ */

const COLOR_FAMILIES = ['Schwarz', 'Grau', 'Weiss', 'Beige', 'Braun', 'Gelb', 'Gold', 'Orange',
  'Rot', 'Rosa', 'Lila', 'Blau', 'Türkis', 'Grün', 'Transparent', 'Mehrfarbig'];

// Where each list lives in tab "Nummerierungssystem" (1-based columns) and how many digits it uses.
const LIST_DEFS = {
  manufacturer: { nrCol: 1, nameCol: 2, digits: 2, key: 'manufacturers' },
  material:     { nrCol: 4, nameCol: 5, digits: 2, key: 'materials' },
  series:       { nrCol: 7, nameCol: 8, digits: 2, key: 'series' },
  color:        { nrCol: 10, nameCol: 11, digits: 3, key: 'colors', familyCol: 12 }
};

function sameName(a, b) {
  return String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
}

/**
 * Resolves one part of the selection to a list entry {nr, name}.
 * part = {nr: "08"} for an existing entry, or {name: "...", family: "..."} for a new one.
 * A "new" name that already exists is reused (keeps its number).
 */
function resolveEntry(ss, kind, part, lists) {
  const def = LIST_DEFS[kind];
  const list = lists[def.key];
  if (!part) throw new Error('Missing ' + kind);

  if (part.nr) {
    const found = list.filter(function (e) { return e.nr === String(part.nr).trim(); })[0];
    if (!found) throw new Error('Unknown ' + kind + ' number: ' + part.nr);
    return found;
  }

  const name = String(part.name || '').trim();
  if (!name || name === UNUSED_MARK) throw new Error('Missing name for new ' + kind);
  const existing = list.filter(function (e) { return sameName(e.name, name); })[0];
  if (existing) return existing;

  if (kind === 'color' && COLOR_FAMILIES.indexOf(part.family) === -1) {
    throw new Error('Invalid color family: ' + part.family);
  }
  return appendListEntry(ss, kind, name, part.family);
}

/** Appends a new name below its list with the next free number. */
function appendListEntry(ss, kind, name, family) {
  const def = LIST_DEFS[kind];
  const sh = ss.getSheetByName(TAB_NUMBERING);
  const last = sh.getLastRow();
  const nrs = last >= 2 ? sh.getRange(2, def.nrCol, last - 1, 1).getDisplayValues() : [];

  let lastRow = 1;
  let max = 0;
  nrs.forEach(function (r, i) {
    const v = r[0].trim();
    if (!v) return;
    lastRow = i + 2;
    const n = parseInt(v, 10);
    if (n > max) max = n;
  });

  const nrText = String(max + 1);
  const nr = nrText.length < def.digits ? ('000' + nrText).slice(-def.digits) : nrText;
  const row = lastRow + 1;
  sh.getRange(row, def.nrCol).setNumberFormat('@').setValue(nr);
  sh.getRange(row, def.nameCol).setValue(name);
  if (def.familyCol) sh.getRange(row, def.familyCol).setValue(family);

  const entry = { nr: nr, name: name };
  if (def.familyCol) entry.family = family;
  return entry;
}

/** Appends a catalog row to tab "Filamente" (no image link). */
function appendFilament(ss, m, mat, ser, col) {
  const sh = ss.getSheetByName(TAB_FILAMENTS);
  const row = sh.getLastRow() + 1;
  sh.getRange(row, 1, 1, 11).setNumberFormat('@').setValues([[
    m.nr, '-', mat.nr, '-', ser.nr, '-', col.nr, m.name, mat.name, ser.name, col.name
  ]]);
}

/**
 * The "+" path in one locked step:
 * new list entries if needed, new catalog row if needed, then the spools.
 * sel = {manufacturer, material, series, color}, each {nr} or {name[, family]}.
 */
function createAndAddSpools(person, sel, level, weight, count) {
  return withLock(function () {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    getPersonSheet(ss, person);   // check person before changing anything
    checkLevel(level, weight);    // check level before changing anything
    const lists = readLists(ss);
    const m = resolveEntry(ss, 'manufacturer', sel.manufacturer, lists);
    const mat = resolveEntry(ss, 'material', sel.material, lists);
    const ser = resolveEntry(ss, 'series', sel.series, lists);
    const col = resolveEntry(ss, 'color', sel.color, lists);
    const fid = [m.nr, mat.nr, ser.nr, col.nr].join('-');

    const exists = readFilaments(ss).some(function (f) { return f.fid === fid; });
    if (!exists) appendFilament(ss, m, mat, ser, col);

    return addSpoolsUnlocked(ss, person, fid, level, weight, count);
  });
}

/* ------------------------------------------------------------------ */
/* Part 3b: pictures of catalog filaments                              */
/* ------------------------------------------------------------------ */

const IMAGE_FOLDER_NAME = 'Filament-Sharing Bilder';
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;   // the app sends about 0.1 MB, this is only a safety limit
const COL_IMAGE = 12;                      // L: picture link
const COL_IMAGE_OLD = 13;                  // M: previous picture link (backup)

/** Row of a catalog entry in tab "Filamente", or 0. */
function findFilamentRow(sh, fid) {
  const last = sh.getLastRow();
  if (last < 3) return 0;
  const rows = sh.getRange(3, 1, last - 2, 7).getDisplayValues();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if ([r[0], r[2], r[4], r[6]].map(function (v) { return v.trim(); }).join('-') === fid) return i + 3;
  }
  return 0;
}

/** Folder for uploaded pictures in Nils' Drive. Created on first use, its ID is kept. */
function imageFolder() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('IMAGE_FOLDER_ID');
  if (id) {
    try { return DriveApp.getFolderById(id); } catch (err) { /* deleted: make a new one */ }
  }
  const folder = DriveApp.createFolder(IMAGE_FOLDER_NAME);
  props.setProperty('IMAGE_FOLDER_ID', folder.getId());
  return folder;
}

/** Only plain https links, no spaces or quotes. */
function checkImageUrl(url) {
  const u = String(url || '').trim();
  if (u.length > 2000 || !/^https:\/\/[^\s"'<>]+$/.test(u)) throw new Error('Invalid image link');
  return u;
}

/** Stores an uploaded picture in Drive, readable by anyone with the link. Returns its link. */
function saveImageFile(fid, data, mime) {
  if (IMAGE_TYPES.indexOf(mime) === -1) throw new Error('Unsupported image type');
  const bytes = Utilities.base64Decode(String(data || ''));
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) throw new Error('Image too large');
  const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
  const file = imageFolder().createFile(Utilities.newBlob(bytes, mime, fid + '_' + Date.now() + '.' + ext));
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return 'https://drive.google.com/thumbnail?id=' + file.getId() + '&sz=w800';
}

/**
 * Sets the picture of a catalog filament: either a link (url) or an upload (data = base64, mime).
 * The old link moves to column M, so it can be brought back by hand.
 */
function setImage(fid, url, data, mime) {
  fid = String(fid || '').trim();
  const link = data ? null : checkImageUrl(url);   // check before changing anything
  return withLock(function () {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sh = ss.getSheetByName(TAB_FILAMENTS);
    const row = findFilamentRow(sh, fid);
    if (!row) throw new Error('Unknown filament: ' + fid);
    const newLink = data ? saveImageFile(fid, data, mime) : link;
    const old = sh.getRange(row, COL_IMAGE).getDisplayValue().trim();
    if (old && old !== newLink) {
      sh.getRange(row, COL_IMAGE_OLD).setValue(old);
      if (!sh.getRange(2, COL_IMAGE_OLD).getDisplayValue()) sh.getRange(2, COL_IMAGE_OLD).setValue('Vorheriges Bild');
    }
    sh.getRange(row, COL_IMAGE).setValue(newLink);
    return { ok: true, fid: fid, image: newLink };
  });
}

/** Run once in the editor: asks Google for the Drive permission and creates the picture folder. */
function testImageSetup() {
  const folder = imageFolder();
  Logger.log('Picture folder ready: ' + folder.getName() + ' (' + folder.getUrl() + ')');
}

/* ------------------------------------------------------------------ */
/* Part 4: web app entry points                                        */
/* ------------------------------------------------------------------ */

/** Sends an object back as JSON. */
function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/** GET: returns all data. Used for loading the app. */
function doGet(e) {
  try {
    return jsonOut(readAll());
  } catch (err) {
    return jsonOut({ ok: false, error: String(err.message || err) });
  }
}

/**
 * POST: one write action per request.
 * Body (sent as text/plain, JSON inside), e.g.
 * {"action":"deleteSpool","person":"Nils","spoolId":"030"}
 */
function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    return jsonOut(handleAction(body));
  } catch (err) {
    return jsonOut({ ok: false, error: String(err.message || err) });
  }
}

/** Routes a write action to the matching function. */
function handleAction(b) {
  switch (b.action) {
    case 'addSpools':
      return addSpools(b.person, b.fid, b.level, b.weight, b.count);
    case 'updateSpool':
      return updateSpool(b.person, b.spoolId, b.fid, b.level, b.weight);
    case 'deleteSpool':
      return deleteSpool(b.person, b.spoolId);
    case 'createAndAddSpools':
      return createAndAddSpools(b.person, b.sel, b.level, b.weight, b.count);
    case 'setImage':
      return setImage(b.fid, b.url, b.data, b.mime);
    default:
      throw new Error('Unknown action: ' + b.action);
  }
}

/* Manual tests in the editor, run one after the other on tab "Testnutzer". */

function testAdd() {
  Logger.log(JSON.stringify(addSpools('Testnutzer', '01-08-07-133', 'Voll', '', 2)));
}

function testUpdate() {
  const spools = readSpools(SpreadsheetApp.getActiveSpreadsheet())
    .filter(function (s) { return s.person === 'Testnutzer'; });
  const first = spools[0];
  Logger.log(JSON.stringify(updateSpool('Testnutzer', first.spoolId, '01-08-07-014', 'Gewicht', 420)));
}

function testDelete() {
  const spools = readSpools(SpreadsheetApp.getActiveSpreadsheet())
    .filter(function (s) { return s.person === 'Testnutzer'; });
  const last = spools[spools.length - 1];
  Logger.log(JSON.stringify(deleteSpool('Testnutzer', last.spoolId)));
}

/* Test for part 3: creates color "Testfarbe" (Bambu Lab, PLA, Basic) with one spool. */
function testCreate() {
  const res = createAndAddSpools('Testnutzer', {
    manufacturer: { name: 'Bambu Lab' },   // existing name, number is reused
    material: { nr: '08' },                // existing number (PLA)
    series: { nr: '07' },                  // existing number (Basic)
    color: { name: 'Testfarbe', family: 'Grau' }  // new
  }, 'Halb Voll', '', 1);
  Logger.log(JSON.stringify(res));
}

/* Removes everything testCreate added (only the last entries named "Testfarbe"). */
function testCleanup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  withLock(function () {
    const col = readLists(ss).colors.filter(function (c) { return c.name === 'Testfarbe'; })[0];
    if (!col) { Logger.log('Nothing to clean up'); return; }

    // Spools in Testnutzer with that color
    const sh = getPersonSheet(ss, 'Testnutzer');
    for (let r = sh.getLastRow(); r >= 2; r--) {
      if (sh.getRange(r, 1).getDisplayValue().split('-')[3] === col.nr) sh.deleteRow(r);
    }

    // Catalog rows with that color
    const fil = ss.getSheetByName(TAB_FILAMENTS);
    for (let r = fil.getLastRow(); r >= 3; r--) {
      if (fil.getRange(r, 7).getDisplayValue() === col.nr) fil.deleteRow(r);
    }

    // List entry: clear only the three cells, never delete the row
    const num = ss.getSheetByName(TAB_NUMBERING);
    const nrs = num.getRange(2, 10, num.getLastRow() - 1, 1).getDisplayValues();
    nrs.forEach(function (r, i) {
      if (r[0] === col.nr) num.getRange(i + 2, 10, 1, 3).clearContent();
    });
    Logger.log('Removed Testfarbe (' + col.nr + ')');
  });
}

/* Test for part 4: simulates a request from the app without the internet. */
function testDoPost() {
  const add = doPost({ postData: { contents: JSON.stringify({
    action: 'addSpools', person: 'Testnutzer', fid: '01-08-07-133', level: 'Fast Leer', count: 1
  }) } });
  Logger.log('add: ' + add.getContent());

  const id = JSON.parse(add.getContent()).spoolIds[0];
  const del = doPost({ postData: { contents: JSON.stringify({
    action: 'deleteSpool', person: 'Testnutzer', spoolId: id
  }) } });
  Logger.log('delete: ' + del.getContent());

  const bad = doPost({ postData: { contents: JSON.stringify({ action: 'nonsense' }) } });
  Logger.log('wrong action: ' + bad.getContent());
}
