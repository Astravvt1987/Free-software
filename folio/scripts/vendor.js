// Copies the browser-side libraries into renderer/vendor so the app loads them locally (works offline).
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const nm = path.join(root, 'node_modules');
const out = path.join(root, 'renderer', 'vendor');
fs.mkdirSync(out, { recursive: true });

function copyFile(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}
function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (e.isDirectory()) copyDir(a, b); else fs.copyFileSync(a, b);
  }
}

const pdfjs = path.join(nm, 'pdfjs-dist');
copyFile(path.join(pdfjs, 'build', 'pdf.min.mjs'), path.join(out, 'pdf.min.mjs'));
copyFile(path.join(pdfjs, 'build', 'pdf.worker.min.mjs'), path.join(out, 'pdf.worker.min.mjs'));
copyFile(path.join(pdfjs, 'web', 'pdf_viewer.css'), path.join(out, 'pdf_viewer.css'));
copyDir(path.join(pdfjs, 'cmaps'), path.join(out, 'cmaps'));
copyDir(path.join(pdfjs, 'standard_fonts'), path.join(out, 'standard_fonts'));
copyDir(path.join(pdfjs, 'wasm'), path.join(out, 'wasm'));
copyDir(path.join(pdfjs, 'iccs'), path.join(out, 'iccs'));
copyFile(path.join(nm, 'pdf-lib', 'dist', 'pdf-lib.min.js'), path.join(out, 'pdf-lib.min.js'));
copyFile(path.join(nm, 'jszip', 'dist', 'jszip.min.js'), path.join(out, 'jszip.min.js'));
console.log('vendor files ready');
