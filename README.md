# filament-sharing

Simple PWA for sharing 3D printing filament with friends: see who has what, borrow instead of buying, and bundle orders.

Status: backend (Google Apps Script) done, app not built yet.

## Structure

- `apps-script/Code.gs`: read/write API. Bound to the Google Sheet (Extensions > Apps Script), deployed as web app (execute as owner, access: anyone).
  - `GET` returns all data (lists, catalog, people, spools).
  - `POST` (body as text/plain with JSON) runs one action: `addSpools`, `updateSpool`, `deleteSpool`, `createAndAddSpools`.
- `apps-script-readonly/`: read-only API for the shared view. Standalone script, `GET` only. The sheet ID is stored as script property `SHEET_ID`.

No URLs, IDs or personal data are stored in this repo. Each user enters the web app URL in the app.
