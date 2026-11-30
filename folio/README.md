# Folio

Free PDF reader, PDF editor, document writer, spreadsheet and presentation maker for Windows (Electron, MIT licence, works offline).

- **Documents**: write and save as PDF, Word (.docx) or RTF.
- **Spreadsheets**: formulas, formatting, multiple sheets, sort, insert/delete; opens and saves .xlsx and .csv, exports PDF. No charts, pivot tables or conditional formatting yet.
- **Presentations**: slides, text, shapes, pictures, themes, speaker notes, full-screen present mode; saves .pptx and PDF. Opening other .pptx files is best-effort.

- Run from source: `npm install && npm start`
- Build the Windows installer (on Windows): `npm install && npm run dist`, output in `dist/`
- Releases are built automatically by `.github/workflows/folio-release.yml` when Folio's files change on `main`. The version comes from `folio/package.json`, so bump it for a new release.

Windows may show "Windows protected your PC" because the installer isn't code-signed. Choose More info, then Run anyway.
