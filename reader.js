const $ = (id) => document.getElementById(id);
const pdfUrl = new URL('./public/books/alice-in-wonderland.pdf', import.meta.url).href;
const pdfJsBase = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/';
const pageInput = $('page');
const zoom = $('zoom');
const reader = $('reader');
const fullscreen = $('fullscreen');
const paper = $('paper');
const status = $('status');
const paletteControls = document.querySelectorAll('[data-palette]');
const darkModeButtons = document.querySelectorAll('[data-dark-mode]');
let documentPromise;
let book;
let pages = [];
let displayedWidth;
let scrollFrame;
const renders = new Map();
let currentPage = Math.max(1, parseInt(readSetting('page'), 10) || 1);

function readSetting(key) {
  try { return localStorage.getItem('rbooks.alice.' + key); } catch { return null; }
}

function saveSetting(key, value) {
  try { localStorage.setItem('rbooks.alice.' + key, value); } catch { /* Storage may be disabled. */ }
}

function setDarkMode(enabled) {
  document.documentElement.dataset.theme = enabled ? 'dark' : 'light';
  for (const button of darkModeButtons) {
    button.setAttribute('aria-pressed', String(enabled));
  }
}

function setPalette(palette) {
  document.documentElement.dataset.palette = palette;
  for (const control of paletteControls) control.value = palette;
}

const savedPalette = readSetting('palette');
setPalette(['paper', 'modern', 'forest'].includes(savedPalette) ? savedPalette : 'paper');
setDarkMode(readSetting('theme') === 'dark');

for (const control of paletteControls) {
  control.addEventListener('change', () => {
    setPalette(control.value);
    saveSetting('palette', control.value);
  });
}

for (const button of darkModeButtons) {
  button.addEventListener('click', () => {
    const enabled = document.documentElement.dataset.theme !== 'dark';
    setDarkMode(enabled);
    saveSetting('theme', enabled ? 'dark' : 'light');
  });
}

async function loadBook() {
  const pdfjs = await import(pdfJsBase + 'pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = pdfJsBase + 'pdf.worker.mjs';
  return pdfjs.getDocument({ url: pdfUrl, isEvalSupported: false }).promise;
}

function setCurrent(page) {
  const changed = page !== currentPage;
  currentPage = page;
  if (changed || document.activeElement !== pageInput) pageInput.value = page;
  $('previous').disabled = page === 1;
  $('next').disabled = page === book.numPages;
  if (changed || !readSetting('page')) saveSetting('page', page);
}

function discard(slot, render) {
  renders.delete(slot);
  render.task?.cancel();
  slot.replaceChildren();
}

async function renderPage(slot, index) {
  const render = {};
  renders.set(slot, render);
  try {
    const page = await book.getPage(index + 1);
    if (renders.get(slot) !== render) return;
    const natural = page.getViewport({ scale: 1 });
    const scale = displayedWidth / natural.width;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    const viewport = page.getViewport({ scale: scale * pixelRatio });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    canvas.style.width = viewport.width / pixelRatio + 'px';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'Page ' + (index + 1));
    render.task = page.render({ canvasContext: canvas.getContext('2d'), viewport });
    await render.task.promise;
    if (renders.get(slot) === render) slot.replaceChildren(canvas);
  } catch {
    if (renders.get(slot) === render) slot.textContent = 'Page ' + (index + 1) + ' could not be displayed.';
  }
}

function renderNearby() {
  const start = paper.scrollLeft - paper.clientWidth;
  const end = paper.scrollLeft + 2 * paper.clientWidth;
  pages.forEach((slot, index) => {
    const nearby = slot.offsetLeft < end && slot.offsetLeft + slot.offsetWidth > start;
    const render = renders.get(slot);
    if (nearby && !render) renderPage(slot, index);
    if (!nearby && render) discard(slot, render);
  });
}

function syncScroll() {
  if (reader.hidden || !pages.length) return;
  const marker = paper.scrollLeft + paper.clientWidth / 2;
  const index = pages.findIndex(slot => slot.offsetLeft + slot.offsetWidth > marker);
  setCurrent(index === -1 ? pages.length : index + 1);
  renderNearby();
}

function goTo(page) {
  if (!pages.length || !Number.isFinite(page)) {
    pageInput.value = currentPage;
    return;
  }
  const target = Math.max(1, Math.min(pages.length, Math.trunc(page)));
  pageInput.value = target;
  setCurrent(target);
  paper.scrollTo({ left: pages[target - 1].offsetLeft, top: 0 });
  renderNearby();
}

function layoutPages() {
  if (!pages.length || reader.hidden) return;
  const width = Math.floor(Math.min(paper.clientWidth, 920) * Number(zoom.value));
  if (!width || width === displayedWidth) return;
  displayedWidth = width;
  paper.style.setProperty('--page-width', width + 'px');
  for (const [slot, render] of renders) discard(slot, render);
  goTo(currentPage);
}

function setExpanded(expanded) {
  reader.classList.toggle('expanded', expanded);
  document.body.classList.toggle('reader-expanded', expanded);
  fullscreen.setAttribute('aria-pressed', String(expanded));
  const label = expanded ? 'Exit fullscreen' : 'Fullscreen';
  fullscreen.setAttribute('aria-label', label);
  fullscreen.title = label;
}

async function exitFullscreen() {
  setExpanded(false);
  if (document.fullscreenElement === reader) await document.exitFullscreen();
}

fullscreen.onclick = async () => {
  if (reader.classList.contains('expanded')) {
    await exitFullscreen();
    return;
  }
  setExpanded(true);
  try { await reader.requestFullscreen?.(); } catch { /* Keep the viewport-filling reader. */ }
  if (reader.hidden && document.fullscreenElement === reader) await exitFullscreen();
};
document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement) setExpanded(false);
});

paper.addEventListener('scroll', () => {
  cancelAnimationFrame(scrollFrame);
  scrollFrame = requestAnimationFrame(syncScroll);
}, { passive: true });

async function route() {
  const reading = location.hash === '#read';
  $('library').hidden = reading;
  $('reader').hidden = !reading;
  if (!reading) {
    exitFullscreen().catch(() => {});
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
    $('total').textContent = String(book.numPages);
    pageInput.max = book.numPages;
    pageInput.disabled = false;
    zoom.disabled = false;
    if (!pages.length) {
      pages = Array.from({ length: book.numPages }, () => {
        const slot = document.createElement('div');
        slot.className = 'page-slot';
        return slot;
      });
      paper.replaceChildren(...pages);
    }
    layoutPages();
    goTo(currentPage);
    status.textContent = '';
  } catch {
    documentPromise = null;
    status.textContent = 'The reader could not load. You can open the original PDF below.';
  }
}

$('open').onclick = () => { location.hash = 'read'; };
$('previous').onclick = () => goTo(currentPage - 1);
$('next').onclick = () => goTo(currentPage + 1);
pageInput.onchange = () => goTo(pageInput.valueAsNumber);
zoom.onchange = layoutPages;
window.addEventListener('hashchange', route);
new ResizeObserver(layoutPages).observe(paper);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && reader.classList.contains('expanded') && !document.fullscreenElement) setExpanded(false);
  if (reader.hidden || event.target.closest?.('input, select, [contenteditable]') || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (event.key === 'ArrowLeft') goTo(currentPage - 1);
  if (event.key === 'ArrowRight') goTo(currentPage + 1);
});
route();
