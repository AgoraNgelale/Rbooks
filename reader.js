const $ = (id) => document.getElementById(id);
const isOz = new URLSearchParams(location.search).get('book') === 'oz';
const ozTitle = 'The Wonderful Wizard of Oz';
const libraryBooks = {
  alice: { title: 'Alice’s Adventures in Wonderland', credit: 'Lewis Carroll · Illustrated by John Tenniel', pages: 77, href: '#read' },
  oz: { title: ozTitle, credit: 'L. Frank Baum · Illustrated by W. W. Denslow', pages: 312, href: '?book=oz#read' }
};
const aliceHeading = $('featured-title').cloneNode(true);
let featuredId = 'alice';
const pdfFile = isOz ? 'the-wonderful-wizard-of-oz.pdf' : 'alice-in-wonderland.pdf';
const pdfUrl = new URL('./public/books/' + pdfFile, import.meta.url).href;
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
let chapters = [];
let chapterScan;
let requestedPage;
const bookmarkButton = $('bookmark-page');
let savedPages;
try {
  savedPages = new Set(JSON.parse(readSetting('bookmarks') || '[]').filter(Number.isInteger));
} catch {
  savedPages = new Set();
}
const chapterTitles = [
  'Down the Rabbit-Hole', 'The Pool of Tears', 'A Caucus-Race and a Long Tale',
  'The Rabbit Sends in a Little Bill', 'Advice from a Caterpillar', 'Pig and Pepper',
  'A Mad Tea-Party', 'The Queen’s Croquet-Ground', 'The Mock Turtle’s Story',
  'The Lobster Quadrille', 'Who Stole the Tarts?', 'Alice’s Evidence'
];
const chapterNumbers = ['I','II','III','IV','V','VI','VII','VIII','IX','X','XI','XII'];
let scrollFrame;
const renders = new Map();
let currentPage = Math.max(1, parseInt(readSetting('page'), 10) || 1);

function readSetting(key) {
  try { return localStorage.getItem('rbooks.' + ((key === 'theme' || key === 'palette' || key === 'last-book' || !isOz) ? 'alice' : 'oz') + '.' + key); } catch { return null; }
}

function readBookSetting(id, key) {
  try { return localStorage.getItem('rbooks.' + id + '.' + key); } catch { return null; }
}

function updateLibrary() {
  featuredId = readSetting('last-book') === 'oz' ? 'oz' : 'alice';
  const shelfId = featuredId === 'alice' ? 'oz' : 'alice';
  const featured = libraryBooks[featuredId];
  const shelf = libraryBooks[shelfId];
  const current = readBookSetting(featuredId, 'page');
  const otherPage = readBookSetting(shelfId, 'page');
  const heading = $('featured-title');
  if (featuredId === 'alice') heading.replaceChildren(...aliceHeading.cloneNode(true).childNodes);
  else heading.textContent = featured.title;
  $('featured-credit').textContent = featured.credit;
  $('shelf-book-title').textContent = shelf.title;
  $('shelf-credit').textContent = shelf.credit;
  for (const [id, bookId] of [['featured-cover', featuredId], ['shelf-cover', shelfId]]) {
    $(id).classList.toggle('oz-cover', bookId === 'oz');
    $(id).textContent = bookId === 'oz' ? 'OZ' : '';
  }
  $('library-progress').max = featured.pages;
  $('library-progress').value = current || 0;
  $('progress').textContent = current ? 'Page ' + current + ' of ' + featured.pages : featured.pages + ' pages';
  $('shelf-progress').textContent = otherPage ? 'Page ' + otherPage + ' of ' + shelf.pages : shelf.pages + ' pages';
  $('open').firstChild.textContent = current ? 'Continue reading ' : 'Read book ';
  $('open-shelf').firstChild.textContent = otherPage ? 'Continue reading ' : 'Read book ';
  $('open-shelf').href = shelf.href;
  $('study-contents').hidden = featuredId === 'oz';
  $('study-shortcuts').classList.toggle('single-panel', featuredId === 'oz');
  renderBookmarks();
  if (featuredId === 'alice') prepareBook().then(scanChapters).catch(() => {
    $('study-chapter-status').textContent = 'Chapter headings are unavailable.';
  });
}

function saveSetting(key, value) {
  try { localStorage.setItem('rbooks.' + ((key === 'theme' || key === 'palette' || key === 'last-book' || !isOz) ? 'alice' : 'oz') + '.' + key, value); } catch { /* Storage may be disabled. */ }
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
setDarkMode(readSetting('theme') !== 'light');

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
  updateDesk(page);
}

function deskLink(label, page, navigate = goTo) {
  const item = document.createElement('li');
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.onclick = () => navigate(page);
  item.append(button);
  return item;
}

function activeChapter(page) {
  return chapters.findLast(chapter => chapter.page <= page);
}

function updateDesk(page) {
  const chapter = activeChapter(page);
  for (const entry of chapters) {
    if (entry === chapter) entry.button.setAttribute('aria-current', 'location');
    else entry.button.removeAttribute('aria-current');
  }
  const percent = Math.round(page / book.numPages * 100);
  $('reading-progress').value = percent;
  $('reading-position').textContent = page + ' / ' + book.numPages + ' (' + percent + '%)';
  bookmarkButton.disabled = false;
  bookmarkButton.setAttribute('aria-pressed', String(savedPages.has(page)));
  bookmarkButton.textContent = savedPages.has(page) ? 'Remove bookmark' : 'Save this page';
}

function openAt(page) {
  requestedPage = page;
  location.hash = 'read';
}

function renderBookmarks() {
  const entries = [...savedPages].sort((a, b) => a - b).map(page => {
    const chapter = activeChapter(page);
    return { page, label: 'Page ' + page + (chapter ? ' · ' + chapter.title : '') };
  });
  $('bookmarks').replaceChildren(...entries.map(({ label, page }) => deskLink(label, page)));
  let shortcuts = entries.map(({ label, page }) => deskLink(label, page, openAt));
  if (featuredId === 'oz') {
    let ozBookmarks;
    try { ozBookmarks = JSON.parse(readBookSetting('oz', 'bookmarks') || '[]'); }
    catch { ozBookmarks = []; }
    shortcuts = Array.isArray(ozBookmarks) ? ozBookmarks.filter(Number.isInteger).sort((a, b) => a - b)
      .map(page => deskLink('Page ' + page, page, () => { location.href = '?book=oz&page=' + page + '#read'; })) : [];
  }
  $('study-bookmarks').replaceChildren(...shortcuts);
  $('bookmark-empty').hidden = entries.length > 0;
  $('study-bookmark-empty').hidden = shortcuts.length > 0;
}

bookmarkButton.onclick = () => {
  if (savedPages.has(currentPage)) savedPages.delete(currentPage);
  else savedPages.add(currentPage);
  saveSetting('bookmarks', JSON.stringify([...savedPages]));
  updateDesk(currentPage);
  renderBookmarks();
};

const wideDesk = window.matchMedia('(min-width: 62rem)');
function syncPanels() {
  for (const panel of document.querySelectorAll('.desk-panel')) panel.open = wideDesk.matches;
}
wideDesk.addEventListener('change', syncPanels);
syncPanels();

async function findChapters(pdf) {
  const found = new Map();
  for (let start = 1; start <= pdf.numPages; start += 6) {
    await Promise.all(Array.from({length: Math.min(6, pdf.numPages - start + 1)}, async (_, index) => {
      const number = start + index;
      const page = await pdf.getPage(number);
      const words = await page.getTextContent();
      const heading = words.items.slice(0, 32).map(item => item.str || '').join(' ').replace(/\s+/g, ' ');
      const match = heading.match(/\bchapter\s+(XII|XI|IX|VIII|VII|VI|IV|III|II|X|V|I)\b/i);
      if (!match) return;
      const chapter = chapterNumbers.indexOf(match[1].toUpperCase());
      const normalize = value => value.toLowerCase().replace(/[^a-z]/g, '');
      const rest = heading.slice(match.index + match[0].length);
      if (!normalize(rest).startsWith(normalize(chapterTitles[chapter]))) return;
      if (!found.has(chapter) || number < found.get(chapter)) found.set(chapter, number);
    }));
    if (found.size === chapterTitles.length) break;
  }
  chapters = [...found.entries()].sort((a, b) => a[1] - b[1]).map(([index, page]) => {
    const title = chapterTitles[index];
    const item = deskLink(chapterNumbers[index] + '. ' + title, page);
    $('chapters').append(item);
    const shortcut = deskLink(chapterNumbers[index] + '. ' + title, page, openAt);
    $(index < 4 ? 'study-chapters' : 'study-other-chapters').append(shortcut);
    return { title, page, button: item.firstElementChild };
  });
  $('chapter-status').hidden = chapters.length > 0;
  $('chapter-status').textContent = 'Chapter headings are unavailable.';
  $('study-chapter-status').hidden = chapters.length > 0;
  $('study-chapter-status').textContent = $('chapter-status').textContent;
  $('study-more').hidden = !$('study-other-chapters').children.length;
  if (!reader.hidden && pages.length) updateDesk(currentPage);
  renderBookmarks();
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

function prepareBook() {
  documentPromise ??= loadBook().catch(error => {
    documentPromise = null;
    throw error;
  });
  return documentPromise;
}

function scanChapters(pdf) {
  if (isOz) {
    $('chapter-status').textContent = 'Use the page number to jump to a page.';
    return;
  }
  chapterScan ??= findChapters(pdf).catch(() => {
    $('chapter-status').textContent = 'Chapter headings are unavailable.';
    $('study-chapter-status').textContent = $('chapter-status').textContent;
  });
}

async function route() {
  const reading = isOz || location.hash === '#read';
  $('library').hidden = reading;
  $('reader').hidden = !reading;
  if (!reading) {
    exitFullscreen().catch(() => {});
    updateLibrary();
    return;
  }
  status.textContent = 'Loading book…';
  try {
    book = await prepareBook();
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
    saveSetting('last-book', isOz ? 'oz' : 'alice');
    const linkedPage = Number(new URLSearchParams(location.search).get('page'));
    const target = requestedPage ?? (isOz && linkedPage > 0 ? linkedPage : currentPage);
    requestedPage = undefined;
    layoutPages();
    goTo(target);
    renderBookmarks();
    scanChapters(book);
    status.textContent = '';
  } catch {
    status.textContent = 'The reader could not load. You can open the original PDF below.';
  }
}

$('open').onclick = () => {
  if (featuredId === 'oz') location.href = libraryBooks.oz.href;
  else openAt(currentPage);
};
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
if (isOz) {
  $('reader-title').textContent = ozTitle;
  document.title = ozTitle + ' — Rbooks';
  reader.querySelector('.book-title p').textContent = 'L. Frank Baum';
  const cover = reader.querySelector('.cover');
  cover.classList.add('oz-cover');
  cover.textContent = 'OZ';
  reader.querySelector('.pdf-link').href = 'https://upload.wikimedia.org/wikipedia/commons/5/51/The_Wonderful_Wizard_of_Oz.pdf';
  for (const link of reader.querySelectorAll('.brand, .back')) link.href = './';
}
route();
