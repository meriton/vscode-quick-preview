// Copies the pdf.js runtime out of node_modules into media/pdfjs so the
// packaged extension doesn't need node_modules at runtime.
const fs = require('fs');
const path = require('path');

const src = path.dirname(require.resolve('pdfjs-dist/package.json'));
const dest = path.join(__dirname, '..', 'media', 'pdfjs');
fs.mkdirSync(dest, { recursive: true });

for (const file of ['build/pdf.min.mjs', 'build/pdf.worker.min.mjs']) {
  fs.copyFileSync(path.join(src, file), path.join(dest, path.basename(file)));
}
console.log('pdf.js copied to media/pdfjs');
