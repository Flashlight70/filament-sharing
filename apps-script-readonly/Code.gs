/**
 * Filament-Sharing read-only API (standalone Google Apps Script).
 * Used by the view "Gemeinsames Lager". It only reads the sheet:
 * there is no doPost and no code that writes. Google requires the full
 * spreadsheets scope for openById, so the protection is the code itself.
 * The sheet ID is stored in Script Properties as SHEET_ID, not in this code.
 */

/** Opens the sheet whose ID is stored in Script Properties. */
function openSheet() {
  const id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  if (!id) throw new Error('Script property SHEET_ID is missing');
  return SpreadsheetApp.openById(id);
}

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
  const ss = openSheet();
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

/** Sends an object back as JSON. */
function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/** GET: returns all data. There is no doPost, so nothing can be written. */
function doGet(e) {
  try {
    return jsonOut(readAll());
  } catch (err) {
    return jsonOut({ ok: false, error: String(err.message || err) });
  }
}

/** Manual test in the editor: prints counts. */
function testRead() {
  const data = readAll();
  Logger.log('Filaments: ' + data.filaments.length);
  Logger.log('People: ' + data.people.join(', '));
  Logger.log('Spools: ' + data.spools.length);
}
