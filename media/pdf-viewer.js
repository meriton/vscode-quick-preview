// Renders every page of a PDF to canvases using pdf.js.
// The extension passes resource URIs via data attributes on <body>.
const { pdf, pdfjs, worker } = document.body.dataset;
const status = document.getElementById('status');
const pages = document.getElementById('pages');

const say = (text) => (status.textContent = text);

try {
  say('Loading pdf.js…');
  const pdfjsLib = await import(pdfjs);

  // Webview resources are served from a different origin than the page, and
  // workers must be same-origin — so boot the worker from a blob: URL instead.
  say('Starting pdf.js worker…');
  try {
    const blob = await (await fetch(worker)).blob();
    const blobUrl = URL.createObjectURL(new Blob([blob], { type: 'text/javascript' }));
    pdfjsLib.GlobalWorkerOptions.workerPort = new Worker(blobUrl, { type: 'module' });
  } catch (workerErr) {
    // Fall back to pdf.js's main-thread "fake worker" (slower but functional).
    console.warn('Quick Preview: blob worker failed, using fake worker', workerErr);
    pdfjsLib.GlobalWorkerOptions.workerSrc = worker;
  }

  say('Fetching PDF…');
  const task = pdfjsLib.getDocument(pdf);
  task.onProgress = ({ loaded, total }) => {
    const kb = (n) => `${Math.round(n / 1024)} KB`;
    say(`Fetching PDF… ${kb(loaded)}${total ? ` / ${kb(total)}` : ''}`);
  };
  const doc = await task.promise;

  const containerWidth = Math.min(document.body.clientWidth - 24, 1000);
  const dpr = window.devicePixelRatio || 1;

  // Lay out correctly-sized blank canvases for every page immediately, but only
  // render a page when it comes near the viewport — big PDFs open instantly.
  const pending = new Map();
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer.unobserve(entry.target);
        const render = pending.get(entry.target);
        pending.delete(entry.target);
        render?.();
      }
    },
    { rootMargin: '900px' }
  );

  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const scale = containerWidth / page.getViewport({ scale: 1 }).width;
    const viewport = page.getViewport({ scale: scale * dpr });

    const canvas = document.createElement('canvas');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    canvas.style.width = `${viewport.width / dpr}px`;
    pages.appendChild(canvas);

    pending.set(canvas, () => page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise);
    observer.observe(canvas);
  }
  say(`${doc.numPages} page${doc.numPages === 1 ? '' : 's'}`);
} catch (err) {
  say(`Failed to load PDF: ${err?.message ?? err}`);
}
