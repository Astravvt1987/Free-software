# Reel

Free screen recorder and video editor for Windows (Electron, MIT licence, works offline).

**Record**: your whole screen, one window or just the webcam, with microphone, computer sound and an optional webcam bubble. 15, 30 or 60 fps. A small bar shows the time with Pause and Stop; Ctrl+Shift+R also stops. Recordings go to Videos\Reel.

**Edit**: put clips on a timeline, trim by dragging the edges, split, delete, reorder, change speed (0.25x to 4x), volume and fades. Add text and pictures, drag them where you want them, add background music. Undo and redo. Save the project and come back to it later.

**Export**: MP4, WebM, animated GIF or MP3 (sound only), at your video's size, 1080p, 720p or 480p.

- Run from source: `npm install && npm start`
- Build the Windows installer (on Windows): `npm install && npm run dist`, output in `dist/`
- Releases are built by `.github/workflows/reel-release.yml` when Reel's files change on `main`. The version comes from `reel/package.json`.

Not included yet: transitions between clips, screen annotations while recording, cursor highlighting, captions, and recording system sound on anything other than Windows.

## Licences

Reel is MIT licensed. Video is processed with FFmpeg through the `@ffmpeg-installer/ffmpeg` package, which bundles an FFmpeg build that includes GPL components (libx264). FFmpeg's source is available at https://ffmpeg.org/download.html. Windows may show "Windows protected your PC" because the installer isn't code-signed. Choose More info, then Run anyway.
