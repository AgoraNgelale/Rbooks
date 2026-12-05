const $ = (id) => document.getElementById(id);
const pdfUrl = new URL('./public/books/alice-in-wonderland.pdf', import.meta.url).href;
const pdfJsBase = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/';
const pageInput = $('page');
const zoom = $('zoom');
const canvas = $('canvas');
const paper = $('paper');
const status = $('status');
const themeButton = $('theme');
let documentPromise;
let book;
let renderTask;
let renderQueue = Promise.resolve();
let revision = 0;
let currentPage = Math.max(1, parseInt(readSetting('page'), 10) || 1);

function readSetting(key) {
  try { return localStorage.getItem('rbooks.alice.' + key); } catch { return null; }
}

function saveSetting(key, value) {
  try { localStorage.setItem('rbooks.alice.' + key, value); } catch { /* Storage may be disabled. */ }
}

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  themeButton.textContent = theme === 'dark' ? 'Light mode' : 'Dark mode';
  themeButton.setAttribute('aria-pressed', String(theme === 'dark'));
}

setTheme(readSetting('theme') || 'light');
themeButton.onclick = () => {
  const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  setTheme(theme);
  saveSetting('theme', theme);
};

async function loadBook() {
  const pdfjs = await import(pdfJsBase + 'pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = pdfJsBase + 'pdf.worker.mjs';
  return pdfjs.getDocument({ url: pdfUrl, isEvalSupported: false }).promise;
}

function draw() {
  const request = ++revision;
  const pageNumber = currentPage;
  renderTask?.cancel();
  renderQueue = renderQueue.then(async () => {
    if (request !== revision) return;
    const page = await book.getPage(pageNumber);
    if (request !== revision) return;
    const nativeWidth = page.getViewport({ scale: 1 }).width;
    const scale = (paper.clientWidth / nativeWidth) * Number(zoom.value);
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    const viewport = page.getViewport({ scale: scale * pixelRatio });
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    canvas.style.width = viewport.width / pixelRatio + 'px';
    canvas.style.height = viewport.height / pixelRatio + 'px';
    renderTask = page.render({ canvasContext: canvas.getContext('2d'), viewport });
    await renderTask.promise;
    if (request !== revision) return;
    canvas.hidden = false;
    canvas.setAttribute('aria-label', 'Page ' + pageNumber);
    status.textContent = '';
    pageInput.value = pageNumber;
  }).catch((error) => {
    if (request === revision && error.name !== 'RenderingCancelledException') {
      status.textContent = 'This page could not be displayed. You can open the original PDF below.';
    }
  });
}

function goTo(page) {
  if (!book || !Number.isFinite(page)) {
    pageInput.value = currentPage;
    return;
  }
  currentPage = Math.max(1, Math.min(book.numPages, Math.trunc(page)));
  pageInput.value = currentPage;
  $('previous').disabled = currentPage === 1;
  $('next').disabled = currentPage === book.numPages;
  saveSetting('page', currentPage);
  draw();
}

async function route() {
  const reading = location.hash === '#read';
  $('library').hidden = reading;
  $('reader').hidden = !reading;
  if (!reading) {
    revision++;
    renderTask?.cancel();
    const saved = readSetting('page');
    $('progress').textContent = saved ? 'Last opened on page ' + saved : 'PDF · 77 pages';
    $('open').textContent = saved ? 'Continue reading' : 'Read book';
    return;
  }
  status.textContent = 'Loading book…';
  try {
    documentPromise ??= loadBook();
    book = await documentPromise;
    if ($('reader').hidden) return;
    $('total').textContent = 'of ' + book.numPages;
    pageInput.max = book.numPages;
    pageInput.disabled = false;
    zoom.disabled = false;
    goTo(currentPage);
  } catch {
    documentPromise = null;
    status.textContent = 'The reader could not load. You can open the original PDF below.';
  }
}

$('open').onclick = () => { location.hash = 'read'; };
$('previous').onclick = () => goTo(currentPage - 1);
$('next').onclick = () => goTo(currentPage + 1);
pageInput.onchange = () => goTo(pageInput.valueAsNumber);
zoom.onchange = () => { if (book) draw(); };
window.addEventListener('hashchange', route);
window.addEventListener('resize', () => {
  if (book && !$('reader').hidden) draw();
});
document.addEventListener('keydown', (event) => {
  if ($('reader').hidden || event.target.closest('input, select, [contenteditable]') || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (event.key === 'ArrowLeft') goTo(currentPage - 1);
  if (event.key === 'ArrowRight') goTo(currentPage + 1);
});
route();
