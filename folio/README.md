# Folio

Free PDF reader, PDF editor and document writer for Windows (Electron, MIT licence, works offline).

- Run from source: `npm install && npm start`
- Build the Windows installer (on Windows): `npm install && npm run dist`, output in `dist/`
- Releases are built automatically by `.github/workflows/folio-release.yml` when Folio's files change on `main`. The version comes from `folio/package.json`, so bump it for a new release.

Windows may show "Windows protected your PC" because the installer isn't code-signed. Choose More info, then Run anyway.
