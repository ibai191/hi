// NoteStudio Main Application Controller
import {
  COVER_TEMPLATES,
  PAPER_TEMPLATES,
  PAPER_COLORS,
  getCoverById,
} from './templates.js';
import {
  seedInitialDataIfEmpty,
  getAllNotebooks,
  getAllFolders,
  saveNotebook,
  deleteNotebookPermanently,
  saveFolder,
  deleteFolder,
  getSettings,
  saveSettings,
  createBlankPage,
  generateId,
  exportFullBackupJson,
  importFullBackupJson,
} from './storage.js';
import { NotebookCanvasController } from './canvas-view.js';
import {
  renderPageThumbnail,
  exportNotebookAsPdfBlob,
  exportPageAsPngBlob,
  triggerBlobDownload,
  sanitizeFilename,
  shareViaNativeSheet,
  shareToFacebook,
  importPdfAsNotebook,
  googleDrive,
} from './export-share.js';

// Configure PDF.js worker if available
if (window.pdfjsLib) {
  window.pdfjsLib.GlobalWorkerOptions.workerSrc =
    'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js';
}

const state = {
  view: 'library', // 'library' | 'editor'
  filter: 'all', // 'all' | 'starred' | 'trash' | folderId
  searchQuery: '',
  notebooks: [],
  folders: [],
  settings: null,

  // Active editor state
  activeNotebook: null,
  activePageIndex: 0,
  tool: 'pen',
  penType: 'fountain',
  shapeType: 'rect',
  shapeFill: false,
  activePenColorIdx: 0,
  activeHighlighterColorIdx: 0,
  activePenWidthIdx: 1,
  activeHighlighterWidthIdx: 1,
  readOnly: false,
  saveTimer: null,
};

let canvasCtrl = null;

// ---- DOM Helpers ----
const $ = (id) => document.getElementById(id);

function showToast(message, duration = 2800) {
  const container = $('toastContainer');
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s';
    setTimeout(() => el.remove(), 260);
  }, duration);
}

function closeModals() {
  $('modalRoot').innerHTML = '';
}

function closeContextMenu() {
  $('contextMenuRoot').innerHTML = '';
}

// ---- Initialization ----
async function init() {
  await seedInitialDataIfEmpty();
  state.settings = await getSettings();
  await refreshLibraryData();

  canvasCtrl = new NotebookCanvasController(
    {
      viewport: $('canvasViewport'),
      stage: $('canvasStage'),
      pageContainer: $('pageContainer'),
      staticCanvas: $('staticCanvas'),
      liveCanvas: $('liveCanvas'),
      overlayLayer: $('overlayLayer'),
      lassoMenu: $('lassoMenu'),
    },
    {
      onPageChange: () => scheduleSaveActiveNotebook(),
      onHistoryChange: ({ canUndo, canRedo }) => {
        $('btnUndo').disabled = !canUndo;
        $('btnRedo').disabled = !canRedo;
      },
      onZoomChange: (zoom) => {
        $('zoomLabel').textContent = `${Math.round(zoom * 100)}%`;
      },
    }
  );

  bindGlobalEvents();
  renderLibrary();
  updateDriveStatusDot();

  // Register Service Worker for iPad offline PWA support
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

async function refreshLibraryData() {
  const [notebooks, folders] = await Promise.all([getAllNotebooks(), getAllFolders()]);
  state.notebooks = notebooks;
  state.folders = folders;
}

function updateDriveStatusDot() {
  const dot = $('driveStatusDot');
  if (!dot) return;
  if (googleDrive.isSignedIn()) {
    dot.classList.add('connected');
  } else {
    dot.classList.remove('connected');
  }
}

// ==================== LIBRARY RENDERING ====================
function renderLibrary() {
  const nonTrashed = state.notebooks.filter((n) => !n.trashed);
  const trashed = state.notebooks.filter((n) => n.trashed);
  const starred = nonTrashed.filter((n) => n.starred);

  $('countAll').textContent = nonTrashed.length;
  $('countStarred').textContent = starred.length;
  $('countTrash').textContent = trashed.length;

  // Highlight active nav item
  document.querySelectorAll('#mainNav .nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.filter === state.filter);
  });

  // Render folders
  const folderList = $('folderList');
  folderList.innerHTML = '';
  for (const fld of state.folders) {
    const count = nonTrashed.filter((n) => n.folderId === fld.id).length;
    const btn = document.createElement('button');
    btn.className = `nav-item ${state.filter === fld.id ? 'active' : ''}`;
    btn.innerHTML = `
      <span class="folder-dot" style="background:${fld.color || '#007AFF'}"></span>
      <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(fld.name)}</span>
      <span class="nav-count">${count}</span>
    `;
    btn.addEventListener('click', () => {
      state.filter = fld.id;
      renderLibrary();
    });
    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (confirm(`ลบโฟลเดอร์ "${fld.name}"? (สมุดด้านในจะถูกย้ายกลับไปหน้าเอกสารทั้งหมด)`)) {
        removeFolderAndUnlink(fld.id);
      }
    });
    folderList.appendChild(btn);
  }

  // Heading
  if (state.filter === 'all') $('libraryHeading').textContent = 'เอกสารทั้งหมด';
  else if (state.filter === 'starred') $('libraryHeading').textContent = 'รายการโปรด';
  else if (state.filter === 'trash') $('libraryHeading').textContent = 'ถังขยะ';
  else {
    const fld = state.folders.find((f) => f.id === state.filter);
    $('libraryHeading').textContent = fld ? fld.name : 'เอกสารทั้งหมด';
  }

  // Filter notebooks
  let list = [];
  if (state.filter === 'trash') {
    list = trashed;
  } else if (state.filter === 'starred') {
    list = starred;
  } else if (state.filter === 'all') {
    list = nonTrashed;
  } else {
    list = nonTrashed.filter((n) => n.folderId === state.filter);
  }

  const q = state.searchQuery.trim().toLowerCase();
  if (q) {
    list = list.filter((n) => (n.title || '').toLowerCase().includes(q));
  }

  const grid = $('notebooksGrid');
  grid.innerHTML = '';

  // Create New Notebook Card (except in Trash)
  if (state.filter !== 'trash') {
    const createCard = document.createElement('div');
    createCard.className = 'nb-create-card';
    createCard.innerHTML = `
      <div class="nb-create-cover">
        <span style="font-size:34px;line-height:1;">＋</span>
        <span>สร้างสมุดใหม่</span>
      </div>
    `;
    createCard.addEventListener('click', () => openNewNotebookModal());
    grid.appendChild(createCard);
  }

  if (list.length === 0 && state.filter === 'trash') {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">ถังขยะว่างเปล่า</div>`;
    return;
  }

  for (const nb of list) {
    const cover = getCoverById(nb.coverId);
    const card = document.createElement('div');
    card.className = 'nb-card';
    const dateStr = new Date(nb.updatedAt || nb.createdAt).toLocaleDateString('th-TH', {
      day: 'numeric',
      month: 'short',
      year: '2-digit',
    });

    card.innerHTML = `
      <div class="nb-cover-wrap" style="background:${cover.bg};">
        <div class="nb-spine" style="background:${cover.spine};"></div>
        <div class="nb-cover-body">
          <div class="nb-cover-label">${escapeHtml(nb.title)}</div>
          <div class="nb-cover-badge">${nb.isPdfImport ? 'PDF • ' : ''}${nb.pages.length} หน้า</div>
        </div>
        ${
          !nb.trashed
            ? `<button class="nb-star-btn ${nb.starred ? 'starred' : ''}" title="รายการโปรด">${nb.starred ? '★' : '☆'}</button>`
            : ''
        }
      </div>
      <div class="nb-meta">
        <div style="min-width:0;flex:1;">
          <div class="nb-meta-title">${escapeHtml(nb.title)}</div>
          <div class="nb-meta-sub">${dateStr} · ${nb.pages.length} หน้า</div>
        </div>
        <button class="nb-menu-btn" title="ตัวเลือกเพิ่มเติม">⋯</button>
      </div>
    `;

    card.querySelector('.nb-cover-wrap').addEventListener('click', (e) => {
      if (e.target.closest('.nb-star-btn')) return;
      if (nb.trashed) {
        showToast('กรุณากู้คืนสมุดจากถังขยะก่อนเปิดใช้งาน');
        return;
      }
      openNotebookInEditor(nb.id);
    });

    const starBtn = card.querySelector('.nb-star-btn');
    if (starBtn) {
      starBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        nb.starred = !nb.starred;
        await saveNotebook(nb);
        await refreshLibraryData();
        renderLibrary();
      });
    }

    card.querySelector('.nb-menu-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      openNotebookContextMenu(nb, e.currentTarget);
    });

    grid.appendChild(card);
  }
}

async function removeFolderAndUnlink(folderId) {
  for (const nb of state.notebooks) {
    if (nb.folderId === folderId) {
      nb.folderId = null;
      await saveNotebook(nb);
    }
  }
  await deleteFolder(folderId);
  if (state.filter === folderId) state.filter = 'all';
  await refreshLibraryData();
  renderLibrary();
  showToast('ลบโฟลเดอร์เรียบร้อย');
}

function openNotebookContextMenu(nb, anchorEl) {
  closeContextMenu();
  const rect = anchorEl.getBoundingClientRect();
  const menu = document.createElement('div');
  menu.className = 'context-menu';
  const left = Math.min(window.innerWidth - 210, Math.max(10, rect.left - 140));
  const top = Math.min(window.innerHeight - 240, rect.bottom + 6);
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;

  if (nb.trashed) {
    menu.innerHTML = `
      <button data-act="restore">♻️ กู้คืนสมุด</button>
      <button data-act="deleteForever" class="danger">🗑️ ลบถาวร</button>
    `;
  } else {
    menu.innerHTML = `
      <button data-act="open">📖 เปิดจดบันทึก</button>
      <button data-act="rename">✏️ เปลี่ยนชื่อ</button>
      <button data-act="duplicate">📄 ทำสำเนา</button>
      <button data-act="share">📤 แชร์ / ส่งออก PDF</button>
      <button data-act="trash" class="danger">🗑️ ย้ายไปถังขยะ</button>
    `;
  }

  menu.addEventListener('click', async (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    closeContextMenu();
    const act = btn.dataset.act;

    if (act === 'open') {
      openNotebookInEditor(nb.id);
    } else if (act === 'rename') {
      const next = prompt('ตั้งชื่อสมุดใหม่:', nb.title);
      if (next && next.trim()) {
        nb.title = next.trim();
        await saveNotebook(nb);
        await refreshLibraryData();
        renderLibrary();
      }
    } else if (act === 'duplicate') {
      const clone = JSON.parse(JSON.stringify(nb));
      clone.id = generateId('nb');
      clone.title = `${nb.title} (สำเนา)`;
      clone.createdAt = Date.now();
      await saveNotebook(clone);
      await refreshLibraryData();
      renderLibrary();
      showToast('ทำสำเนาสมุดเรียบร้อย');
    } else if (act === 'share') {
      openShareModal(nb, 0);
    } else if (act === 'trash') {
      nb.trashed = true;
      await saveNotebook(nb);
      await refreshLibraryData();
      renderLibrary();
      showToast('ย้ายไปถังขยะแล้ว');
    } else if (act === 'restore') {
      nb.trashed = false;
      await saveNotebook(nb);
      await refreshLibraryData();
      renderLibrary();
      showToast('กู้คืนสมุดเรียบร้อย');
    } else if (act === 'deleteForever') {
      if (confirm(`ลบ "${nb.title}" อย่างถาวร? ไม่สามารถกู้คืนได้`)) {
        await deleteNotebookPermanently(nb.id);
        await refreshLibraryData();
        renderLibrary();
        showToast('ลบสมุดถาวรแล้ว');
      }
    }
  });

  $('contextMenuRoot').appendChild(menu);
}

// ==================== EDITOR VIEW ====================
async function openNotebookInEditor(notebookId) {
  const nb = state.notebooks.find((n) => n.id === notebookId);
  if (!nb) return;
  if (!nb.pages || nb.pages.length === 0) {
    nb.pages = [createBlankPage(nb.defaultTemplate || 'ruled', nb.defaultPaperColor || 'cream')];
  }

  state.activeNotebook = nb;
  state.activePageIndex = 0;
  state.view = 'editor';
  state.readOnly = false;

  $('libraryView').classList.add('hidden');
  $('editorView').classList.remove('hidden');
  $('docTitleInput').value = nb.title;

  syncToolbarUI();
  loadActivePage();
  requestAnimationFrame(() => canvasCtrl.fitToViewport());
}

async function exitEditorToLibrary() {
  if (state.activeNotebook) {
    await saveNotebook(state.activeNotebook);
    // Optional silent auto-backup to Google Drive if signed in & enabled
    if (state.settings.googleDriveAutoBackup && googleDrive.isSignedIn()) {
      autoBackupNotebookToDrive(state.activeNotebook);
    }
  }
  state.view = 'library';
  state.activeNotebook = null;
  $('editorView').classList.add('hidden');
  $('libraryView').classList.remove('hidden');
  await refreshLibraryData();
  renderLibrary();
}

function scheduleSaveActiveNotebook() {
  if (!state.activeNotebook) return;
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(async () => {
    if (state.activeNotebook) {
      await saveNotebook(state.activeNotebook);
    }
  }, 450);
}

function loadActivePage() {
  const nb = state.activeNotebook;
  if (!nb) return;
  const page = nb.pages[state.activePageIndex];
  if (!page) return;

  canvasCtrl.setPage(page);
  applyCurrentToolToCanvas();
  updatePageIndicators();
  if (!$('pageSidebar').classList.contains('collapsed')) {
    renderPageThumbnails();
  }
}

function updatePageIndicators() {
  const nb = state.activeNotebook;
  if (!nb) return;
  const label = `${state.activePageIndex + 1} / ${nb.pages.length}`;
  $('pageIndicator').textContent = label;
  $('floatPageNum').textContent = label;

  const page = nb.pages[state.activePageIndex];
  const bmBtn = $('btnBookmarkPage');
  bmBtn.textContent = page?.bookmarked ? '★' : '☆';
  bmBtn.style.color = page?.bookmarked ? '#FFD60A' : '';
}

async function renderPageThumbnails() {
  const nb = state.activeNotebook;
  if (!nb) return;
  const list = $('pageThumbList');
  list.innerHTML = '';

  for (let i = 0; i < nb.pages.length; i++) {
    const pg = nb.pages[i];
    const card = document.createElement('div');
    card.className = `page-thumb-card ${i === state.activePageIndex ? 'active' : ''}`;
    card.innerHTML = `
      <div class="page-thumb-preview"><span style="font-size:11px;color:#8E8E93;">กำลังโหลด...</span></div>
      <div class="page-thumb-footer">
        <span>หน้า ${i + 1} ${pg.bookmarked ? '★' : ''}</span>
        <div style="display:flex;gap:4px;">
          <button class="icon-btn-sm" data-pg-act="dup" title="ทำซ้ำหน้านี้">⧉</button>
          ${nb.pages.length > 1 ? '<button class="icon-btn-sm" style="color:#FF3B30;" data-pg-act="del" title="ลบหน้านี้">×</button>' : ''}
        </div>
      </div>
    `;

    card.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      state.activePageIndex = i;
      loadActivePage();
    });

    card.querySelectorAll('button').forEach((b) => {
      b.addEventListener('click', async (e) => {
        e.stopPropagation();
        const act = b.dataset.pgAct;
        if (act === 'dup') {
          const clone = JSON.parse(JSON.stringify(pg));
          clone.id = generateId('pg');
          nb.pages.splice(i + 1, 0, clone);
          state.activePageIndex = i + 1;
          await saveNotebook(nb);
          loadActivePage();
          renderPageThumbnails();
        } else if (act === 'del') {
          nb.pages.splice(i, 1);
          state.activePageIndex = Math.max(0, Math.min(state.activePageIndex, nb.pages.length - 1));
          await saveNotebook(nb);
          loadActivePage();
          renderPageThumbnails();
        }
      });
    });

    list.appendChild(card);

    // Async render crisp preview thumbnail
    renderPageThumbnail(pg).then((url) => {
      const box = card.querySelector('.page-thumb-preview');
      if (box) box.innerHTML = `<img src="${url}" alt="Page ${i + 1}" />`;
    });
  }
}

// ==================== TOOLBAR & TOOL CONFIG ====================
function applyCurrentToolToCanvas() {
  if (!canvasCtrl) return;
  const isHighlighter = state.tool === 'highlighter';
  const isEraser = state.tool === 'eraser';
  const color = isHighlighter
    ? state.settings.highlighterColors[state.activeHighlighterColorIdx]
    : state.settings.penColors[state.activePenColorIdx];
  const size = isHighlighter
    ? Number(state.settings.highlighterSize ?? 22)
    : isEraser
      ? Number(state.settings.eraserSize ?? 20)
      : Number(state.settings.penSize ?? 4.0);

  canvasCtrl.setToolConfig({
    tool: state.tool,
    penType: state.penType,
    shapeType: state.shapeType,
    shapeFill: state.shapeFill,
    color,
    size,
    applePencilOnly: state.settings.applePencilOnly,
    highlighterStraightLine: state.settings.highlighterStraightLine,
    eraseHighlighterOnly: state.settings.eraseHighlighterOnly,
    readOnly: state.readOnly,
  });
}

function syncToolbarUI() {
  // Highlight active tool button
  document.querySelectorAll('#toolButtonsGroup .tool-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.tool === state.tool);
  });

  // Top nav states
  $('btnApplePencilOnly').classList.toggle('active', Boolean(state.settings.applePencilOnly));
  $('btnReadOnly').classList.toggle('active', Boolean(state.readOnly));

  // Sub-options strip
  const sub = $('toolSubOptions');
  sub.innerHTML = '';

  if (state.tool === 'pen') {
    sub.innerHTML = `
      <div class="sub-options-pill">
        <button class="sub-opt-btn ${state.penType === 'fountain' ? 'active' : ''}" data-pentype="fountain">หมึกซึม</button>
        <button class="sub-opt-btn ${state.penType === 'ball' ? 'active' : ''}" data-pentype="ball">ลูกลื่น</button>
        <button class="sub-opt-btn ${state.penType === 'brush' ? 'active' : ''}" data-pentype="brush">พู่กัน</button>
      </div>
    `;
    sub.querySelectorAll('[data-pentype]').forEach((b) => {
      b.addEventListener('click', () => {
        state.penType = b.dataset.pentype;
        syncToolbarUI();
        applyCurrentToolToCanvas();
      });
    });
  } else if (state.tool === 'highlighter') {
    sub.innerHTML = `
      <div class="sub-options-pill">
        <button class="sub-opt-btn ${!state.settings.highlighterStraightLine ? 'active' : ''}" data-hlmode="free">
          〰️ วาดอิสระ (โค้งได้)
        </button>
        <button class="sub-opt-btn ${state.settings.highlighterStraightLine ? 'active' : ''}" data-hlmode="straight">
          📏 เส้นตรง
        </button>
      </div>
    `;
    sub.querySelectorAll('[data-hlmode]').forEach((b) => {
      b.addEventListener('click', async () => {
        state.settings = await saveSettings({
          highlighterStraightLine: b.dataset.hlmode === 'straight',
        });
        syncToolbarUI();
        applyCurrentToolToCanvas();
      });
    });
  } else if (state.tool === 'eraser') {
    sub.innerHTML = `
      <div class="sub-options-pill">
        <button class="sub-opt-btn ${!state.settings.eraseHighlighterOnly ? 'active' : ''}" data-er="all">ลบทั้งหมด</button>
        <button class="sub-opt-btn ${state.settings.eraseHighlighterOnly ? 'active' : ''}" data-er="hl">เฉพาะไฮไลต์</button>
        <button class="sub-opt-btn" style="color:#FF3B30;" data-er="clear">ล้างหน้านี้</button>
      </div>
    `;
    sub.querySelectorAll('[data-er]').forEach((b) => {
      b.addEventListener('click', async () => {
        const mode = b.dataset.er;
        if (mode === 'clear') {
          if (confirm('ล้างเส้นและข้อความทั้งหมดในหน้านี้?')) {
            canvasCtrl.clearPage();
            showToast('ล้างหน้ากระดาษเรียบร้อย');
          }
          return;
        }
        state.settings = await saveSettings({ eraseHighlighterOnly: mode === 'hl' });
        syncToolbarUI();
        applyCurrentToolToCanvas();
      });
    });
  } else if (state.tool === 'shapes') {
    sub.innerHTML = `
      <div class="sub-options-pill">
        <button class="sub-opt-btn ${state.shapeType === 'rect' ? 'active' : ''}" data-sh="rect">▭</button>
        <button class="sub-opt-btn ${state.shapeType === 'ellipse' ? 'active' : ''}" data-sh="ellipse">◯</button>
        <button class="sub-opt-btn ${state.shapeType === 'line' ? 'active' : ''}" data-sh="line">╱</button>
        <button class="sub-opt-btn ${state.shapeType === 'arrow' ? 'active' : ''}" data-sh="arrow">↗</button>
        <button class="sub-opt-btn ${state.shapeType === 'triangle' ? 'active' : ''}" data-sh="triangle">△</button>
        <button class="sub-opt-btn ${state.shapeFill ? 'active' : ''}" data-sh="fill">เติมสี</button>
      </div>
    `;
    sub.querySelectorAll('[data-sh]').forEach((b) => {
      b.addEventListener('click', () => {
        if (b.dataset.sh === 'fill') state.shapeFill = !state.shapeFill;
        else state.shapeType = b.dataset.sh;
        syncToolbarUI();
        applyCurrentToolToCanvas();
      });
    });
  } else if (state.tool === 'image') {
    sub.innerHTML = `
      <button class="btn btn-primary" style="padding:6px 12px;font-size:12.5px;" id="btnInsertImageNow">＋ เลือกรูปภาพแทรก</button>
    `;
    $('btnInsertImageNow').addEventListener('click', () => $('imageFileInput').click());
  } else if (state.tool === 'text') {
    sub.innerHTML = `<span style="font-size:12px;color:#636366;font-weight:600;">แตะบนกระดาษเพื่อพิมพ์ข้อความ</span>`;
  } else if (state.tool === 'lasso') {
    sub.innerHTML = `<span style="font-size:12px;color:#636366;font-weight:600;">วาดวงล้อมเพื่อเลือก/ย้าย/เปลี่ยนสี</span>`;
  } else if (state.tool === 'laser') {
    sub.innerHTML = `<span style="font-size:12px;color:#FF2D55;font-weight:600;">🔴 โหมดเลเซอร์พอยเตอร์</span>`;
  } else if (state.tool === 'hand') {
    sub.innerHTML = `<span style="font-size:12px;color:#636366;font-weight:600;">ลากเพื่อเลื่อนหน้ากระดาษ</span>`;
  }

  // Render 3 Color Slots + Custom Color Picker
  const isHl = state.tool === 'highlighter';
  const colors = isHl ? state.settings.highlighterColors : state.settings.penColors;
  const activeColorIdx = isHl ? state.activeHighlighterColorIdx : state.activePenColorIdx;

  const colorGroup = $('colorSlotsGroup');
  colorGroup.innerHTML = '';
  colors.forEach((hex, idx) => {
    const sw = document.createElement('button');
    sw.className = `color-slot ${idx === activeColorIdx ? 'active' : ''}`;
    sw.style.background = hex;
    sw.title = `สีที่ ${idx + 1}`;
    sw.addEventListener('click', () => {
      if (isHl) state.activeHighlighterColorIdx = idx;
      else state.activePenColorIdx = idx;
      syncToolbarUI();
      applyCurrentToolToCanvas();
    });
    colorGroup.appendChild(sw);
  });

  const pickerWrap = document.createElement('div');
  pickerWrap.className = 'color-picker-wrap';
  pickerWrap.title = 'เปลี่ยนสีในช่องที่เลือกอยู่';
  const pickerInput = document.createElement('input');
  pickerInput.type = 'color';
  pickerInput.value = colors[activeColorIdx] || '#007AFF';
  pickerInput.addEventListener('input', async (e) => {
    const newHex = e.target.value;
    if (isHl) {
      const next = [...state.settings.highlighterColors];
      next[state.activeHighlighterColorIdx] = newHex;
      state.settings = await saveSettings({ highlighterColors: next });
    } else {
      const next = [...state.settings.penColors];
      next[state.activePenColorIdx] = newHex;
      state.settings = await saveSettings({ penColors: next });
    }
    syncToolbarUI();
    applyCurrentToolToCanvas();
  });
  pickerWrap.appendChild(pickerInput);
  colorGroup.appendChild(pickerWrap);

  // Render Interactive Brush Size Slider with Live Preview
  const isEraser = state.tool === 'eraser';
  const widthGroup = $('widthSlotsGroup');
  widthGroup.innerHTML = '';

  const minVal = isHl ? 6 : isEraser ? 6 : 0.5;
  const maxVal = isHl ? 60 : isEraser ? 64 : 24;
  const stepVal = isHl ? 1 : isEraser ? 2 : 0.5;
  const currentSize = isHl
    ? Number(state.settings.highlighterSize ?? 22)
    : isEraser
      ? Number(state.settings.eraserSize ?? 20)
      : Number(state.settings.penSize ?? 4.0);
  const activeColor = colors[activeColorIdx] || '#1C1C1E';

  const sliderWrap = document.createElement('div');
  sliderWrap.className = 'size-slider-wrap';
  sliderWrap.title = 'เลื่อนปรับขนาดหัวแปรงได้อย่างอิสระ';

  const previewBadge = document.createElement('div');
  previewBadge.className = 'size-preview-badge';
  const previewDot = document.createElement('span');
  previewDot.className = `size-preview-dot ${isEraser ? 'eraser' : ''}`;
  previewBadge.appendChild(previewDot);

  const rangeInput = document.createElement('input');
  rangeInput.type = 'range';
  rangeInput.className = 'size-range-input';
  rangeInput.id = 'brushSizeSlider';
  rangeInput.min = String(minVal);
  rangeInput.max = String(maxVal);
  rangeInput.step = String(stepVal);
  rangeInput.value = String(currentSize);

  const sizeLabel = document.createElement('span');
  sizeLabel.className = 'size-value-label';
  sizeLabel.id = 'brushSizeValue';

  const updatePreviewVisual = (val) => {
    const ratio = (val - minVal) / (maxVal - minVal);
    const dotPx = Math.round(4 + ratio * 18);
    previewDot.style.width = `${dotPx}px`;
    previewDot.style.height = `${dotPx}px`;
    if (isEraser) {
      previewDot.style.background = '#FFFFFF';
      previewDot.style.border = '1.8px solid #8E8E93';
      previewDot.style.opacity = '1';
    } else {
      previewDot.style.background = activeColor;
      previewDot.style.border = 'none';
      previewDot.style.opacity = isHl ? '0.55' : '1';
    }
    sizeLabel.textContent = `${isHl || isEraser ? Math.round(val) : val.toFixed(1)}px`;
  };
  updatePreviewVisual(currentSize);

  rangeInput.addEventListener('input', (e) => {
    const val = parseFloat(e.target.value);
    if (isHl) state.settings.highlighterSize = val;
    else if (isEraser) state.settings.eraserSize = val;
    else state.settings.penSize = val;
    updatePreviewVisual(val);
    applyCurrentToolToCanvas();
  });

  rangeInput.addEventListener('change', async (e) => {
    const val = parseFloat(e.target.value);
    if (isHl) state.settings = await saveSettings({ highlighterSize: val });
    else if (isEraser) state.settings = await saveSettings({ eraserSize: val });
    else state.settings = await saveSettings({ penSize: val });
  });

  sliderWrap.appendChild(previewBadge);
  sliderWrap.appendChild(rangeInput);
  sliderWrap.appendChild(sizeLabel);
  widthGroup.appendChild(sliderWrap);
}

// ==================== MODALS ====================
function openNewNotebookModal() {
  let selectedCover = COVER_TEMPLATES[0].id;
  let selectedTemplate = 'ruled';
  let selectedPaperColor = 'cream';
  const defaultFolder =
    state.filter !== 'all' && state.filter !== 'starred' && state.filter !== 'trash'
      ? state.filter
      : '';

  const root = $('modalRoot');
  root.innerHTML = `
    <div class="modal-backdrop">
      <div class="modal-card">
        <div class="modal-header">
          <h2 class="modal-title">สร้างสมุดบันทึกใหม่</h2>
          <button class="icon-btn-sm" id="modalCloseBtn" style="font-size:20px;color:#636366;">×</button>
        </div>
        <div class="modal-body">
          <div>
            <label class="field-label">ชื่อสมุดบันทึก</label>
            <input type="text" class="text-input" id="newNbTitle" value="สมุดโน้ตใหม่" />
          </div>
          <div>
            <label class="field-label">โฟลเดอร์จัดเก็บ</label>
            <select class="text-input" id="newNbFolder">
              <option value="">เอกสารทั้งหมด (ไม่ระบุโฟลเดอร์)</option>
              ${state.folders
                .map(
                  (f) =>
                    `<option value="${f.id}" ${f.id === defaultFolder ? 'selected' : ''}>${escapeHtml(f.name)}</option>`
                )
                .join('')}
            </select>
          </div>
          <div>
            <label class="field-label">เลือกปกสมุด</label>
            <div class="cover-picker-grid" id="coverPickerGrid">
              ${COVER_TEMPLATES.map(
                (c) => `
                <div class="cover-choice ${c.id === selectedCover ? 'selected' : ''}" data-cover="${c.id}" style="background:${c.bg};" title="${c.name}">
                  <div style="position:absolute;left:0;top:0;bottom:0;width:8px;background:${c.spine};"></div>
                </div>
              `
              ).join('')}
            </div>
          </div>
          <div>
            <label class="field-label">เลือกลายกระดาษ</label>
            <div class="template-picker-grid" id="tplPickerGrid">
              ${PAPER_TEMPLATES.map(
                (t) => `
                <button type="button" class="template-choice ${t.id === selectedTemplate ? 'selected' : ''}" data-tpl="${t.id}">
                  ${t.name}
                </button>
              `
              ).join('')}
            </div>
          </div>
          <div>
            <label class="field-label">สีพื้นกระดาษ</label>
            <div style="display:flex;gap:10px;" id="paperColorGrid">
              ${PAPER_COLORS.map(
                (p) => `
                <button type="button" class="template-choice ${p.id === selectedPaperColor ? 'selected' : ''}" data-pc="${p.id}" style="flex:1;display:flex;align-items:center;justify-content:center;gap:7px;">
                  <span style="width:16px;height:16px;border-radius:50%;background:${p.bg};border:1px solid #CBD5E1;display:inline-block;"></span>
                  ${p.name}
                </button>
              `
              ).join('')}
            </div>
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn btn-secondary" id="modalCancelBtn">ยกเลิก</button>
          <button class="btn btn-primary" id="modalCreateNbBtn">สร้างและเริ่มจดเลย</button>
        </div>
      </div>
    </div>
  `;

  $('modalCloseBtn').onclick = closeModals;
  $('modalCancelBtn').onclick = closeModals;

  root.querySelectorAll('[data-cover]').forEach((el) => {
    el.onclick = () => {
      selectedCover = el.dataset.cover;
      root.querySelectorAll('[data-cover]').forEach((x) => x.classList.toggle('selected', x === el));
    };
  });
  root.querySelectorAll('[data-tpl]').forEach((el) => {
    el.onclick = () => {
      selectedTemplate = el.dataset.tpl;
      root.querySelectorAll('[data-tpl]').forEach((x) => x.classList.toggle('selected', x === el));
    };
  });
  root.querySelectorAll('[data-pc]').forEach((el) => {
    el.onclick = () => {
      selectedPaperColor = el.dataset.pc;
      root.querySelectorAll('[data-pc]').forEach((x) => x.classList.toggle('selected', x === el));
    };
  });

  $('modalCreateNbBtn').onclick = async () => {
    const title = $('newNbTitle').value.trim() || 'สมุดโน้ตใหม่';
    const folderId = $('newNbFolder').value || null;
    const nb = {
      id: generateId('nb'),
      title,
      folderId,
      coverId: selectedCover,
      defaultTemplate: selectedTemplate,
      defaultPaperColor: selectedPaperColor,
      starred: false,
      trashed: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      pages: [createBlankPage(selectedTemplate, selectedPaperColor)],
    };
    await saveNotebook(nb);
    await refreshLibraryData();
    closeModals();
    openNotebookInEditor(nb.id);
  };
}

function openNewFolderModal() {
  const folderColors = ['#007AFF', '#34C759', '#FF9500', '#FF2D55', '#AF52DE', '#5AC8FA'];
  let chosenColor = folderColors[0];
  const root = $('modalRoot');
  root.innerHTML = `
    <div class="modal-backdrop">
      <div class="modal-card" style="max-width:420px;">
        <div class="modal-header">
          <h2 class="modal-title">สร้างโฟลเดอร์ใหม่</h2>
          <button class="icon-btn-sm" id="modalCloseBtn" style="font-size:20px;color:#636366;">×</button>
        </div>
        <div class="modal-body">
          <div>
            <label class="field-label">ชื่อโฟลเดอร์</label>
            <input type="text" class="text-input" id="newFolderName" placeholder="เช่น วิชาฟิสิกส์, สรุปประชุม..." />
          </div>
          <div>
            <label class="field-label">สีป้ายโฟลเดอร์</label>
            <div style="display:flex;gap:10px;" id="folderColorPicker">
              ${folderColors
                .map(
                  (c, i) =>
                    `<button type="button" class="color-slot ${i === 0 ? 'active' : ''}" data-fc="${c}" style="background:${c};width:32px;height:32px;"></button>`
                )
                .join('')}
            </div>
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn btn-secondary" id="modalCancelBtn">ยกเลิก</button>
          <button class="btn btn-primary" id="modalSaveFolderBtn">สร้างโฟลเดอร์</button>
        </div>
      </div>
    </div>
  `;

  $('modalCloseBtn').onclick = closeModals;
  $('modalCancelBtn').onclick = closeModals;
  root.querySelectorAll('[data-fc]').forEach((b) => {
    b.onclick = () => {
      chosenColor = b.dataset.fc;
      root.querySelectorAll('[data-fc]').forEach((x) => x.classList.toggle('active', x === b));
    };
  });
  $('modalSaveFolderBtn').onclick = async () => {
    const name = $('newFolderName').value.trim();
    if (!name) return showToast('กรุณากรอกชื่อโฟลเดอร์');
    await saveFolder({ id: generateId('fld'), name, color: chosenColor, createdAt: Date.now() });
    await refreshLibraryData();
    closeModals();
    renderLibrary();
    showToast(`สร้างโฟลเดอร์ "${name}" เรียบร้อย`);
  };
  $('newFolderName').focus();
}

function openPageTemplateModal() {
  const nb = state.activeNotebook;
  if (!nb) return;
  const page = nb.pages[state.activePageIndex];
  let selectedTemplate = page.templateId || 'ruled';
  let selectedPaperColor = page.paperColor || 'cream';

  const root = $('modalRoot');
  root.innerHTML = `
    <div class="modal-backdrop">
      <div class="modal-card" style="max-width:480px;">
        <div class="modal-header">
          <h2 class="modal-title">ตั้งค่าหน้ากระดาษ (หน้า ${state.activePageIndex + 1})</h2>
          <button class="icon-btn-sm" id="modalCloseBtn" style="font-size:20px;color:#636366;">×</button>
        </div>
        <div class="modal-body">
          <div>
            <label class="field-label">เปลี่ยนลายกระดาษ</label>
            <div class="template-picker-grid">
              ${PAPER_TEMPLATES.map(
                (t) =>
                  `<button type="button" class="template-choice ${t.id === selectedTemplate ? 'selected' : ''}" data-tpl="${t.id}">${t.name}</button>`
              ).join('')}
            </div>
          </div>
          <div>
            <label class="field-label">เปลี่ยนสีกระดาษ</label>
            <div style="display:flex;gap:10px;">
              ${PAPER_COLORS.map(
                (p) => `
                <button type="button" class="template-choice ${p.id === selectedPaperColor ? 'selected' : ''}" data-pc="${p.id}" style="flex:1;display:flex;align-items:center;justify-content:center;gap:7px;">
                  <span style="width:16px;height:16px;border-radius:50%;background:${p.bg};border:1px solid #CBD5E1;display:inline-block;"></span>
                  ${p.name}
                </button>`
              ).join('')}
            </div>
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn btn-secondary" id="modalCancelBtn">ยกเลิก</button>
          <button class="btn btn-primary" id="modalApplyPageTpl">ใช้งานกับหน้านี้</button>
        </div>
      </div>
    </div>
  `;

  $('modalCloseBtn').onclick = closeModals;
  $('modalCancelBtn').onclick = closeModals;
  root.querySelectorAll('[data-tpl]').forEach((el) => {
    el.onclick = () => {
      selectedTemplate = el.dataset.tpl;
      root.querySelectorAll('[data-tpl]').forEach((x) => x.classList.toggle('selected', x === el));
    };
  });
  root.querySelectorAll('[data-pc]').forEach((el) => {
    el.onclick = () => {
      selectedPaperColor = el.dataset.pc;
      root.querySelectorAll('[data-pc]').forEach((x) => x.classList.toggle('selected', x === el));
    };
  });
  $('modalApplyPageTpl').onclick = async () => {
    page.templateId = selectedTemplate;
    page.paperColor = selectedPaperColor;
    nb.defaultTemplate = selectedTemplate;
    nb.defaultPaperColor = selectedPaperColor;
    await saveNotebook(nb);
    canvasCtrl.renderAll();
    closeModals();
    showToast('เปลี่ยนลายกระดาษเรียบร้อย');
  };
}

/**
 * Share & Export Modal (AirDrop / iPadOS Share Sheet, Facebook, Google Drive, PDF/PNG Download)
 */
function openShareModal(notebook, pageIndex = 0) {
  let scope = 'all'; // 'all' | 'current'
  const root = $('modalRoot');
  const isDriveReady = Boolean(state.settings.googleDriveClientId);
  const driveConnected = googleDrive.isSignedIn();

  root.innerHTML = `
    <div class="modal-backdrop">
      <div class="modal-card">
        <div class="modal-header">
          <h2 class="modal-title">แชร์และส่งออก: ${escapeHtml(notebook.title)}</h2>
          <button class="icon-btn-sm" id="modalCloseBtn" style="font-size:20px;color:#636366;">×</button>
        </div>
        <div class="modal-body">
          <div style="display:flex;gap:8px;">
            <button type="button" class="template-choice selected" data-scope="all" style="flex:1;">
              📚 ทั้งสมุด (${notebook.pages.length} หน้า)
            </button>
            <button type="button" class="template-choice" data-scope="current" style="flex:1;">
              📄 เฉพาะหน้านี้ (หน้า ${pageIndex + 1})
            </button>
          </div>

          <div class="share-grid">
            <button class="share-tile" id="actAirDrop">
              <div class="share-tile-icon" style="background:#E0F2FE;color:#0284C7;">📡</div>
              <div>
                <div class="share-tile-title">AirDrop / iPad Share</div>
                <div class="share-tile-desc">เปิด Share Sheet ของ iPadOS ส่ง AirDrop, LINE, Files, Drive</div>
              </div>
            </button>

            <button class="share-tile" id="actFacebook">
              <div class="share-tile-icon" style="background:#DBEAFE;color:#1877F2;">📘</div>
              <div>
                <div class="share-tile-title">แชร์ไป Facebook</div>
                <div class="share-tile-desc">ส่งรูปหน้าโน้ตคมชัดไปโพสต์บน Facebook ทันที</div>
              </div>
            </button>

            <button class="share-tile" id="actGoogleDrive">
              <div class="share-tile-icon" style="background:#DCFCE7;color:#15803D;">☁️</div>
              <div>
                <div class="share-tile-title">บันทึกเข้า Google Drive</div>
                <div class="share-tile-desc">${driveConnected ? 'เชื่อมต่อแล้ว • อัปโหลดเป็น PDF ทันที' : isDriveReady ? 'แตะเพื่อล็อกอินและอัปโหลด PDF' : 'เชื่อมต่อ Google Drive API หรือตั้งค่า'}</div>
              </div>
            </button>

            <button class="share-tile" id="actDownloadPdf">
              <div class="share-tile-icon" style="background:#FEE2E2;color:#DC2626;">📕</div>
              <div>
                <div class="share-tile-title">ดาวน์โหลด PDF</div>
                <div class="share-tile-desc">บันทึกไฟล์ PDF คุณภาพสูงลงเครื่อง</div>
              </div>
            </button>

            <button class="share-tile" id="actDownloadPng">
              <div class="share-tile-icon" style="background:#FEF3C7;color:#D97706;">🖼️</div>
              <div>
                <div class="share-tile-title">บันทึกรูปภาพ PNG</div>
                <div class="share-tile-desc">ส่งออกหน้าปัจจุบันเป็นรูปภาพคมชัด 2x</div>
              </div>
            </button>

            <button class="share-tile" id="actDriveSetup">
              <div class="share-tile-icon" style="background:#F3E8FF;color:#7E22CE;">⚙️</div>
              <div>
                <div class="share-tile-title">ตั้งค่า Auto-Backup Drive</div>
                <div class="share-tile-desc">ซิงก์อัตโนมัติเข้า Google Drive ทุกครั้งที่จดเสร็จ</div>
              </div>
            </button>
          </div>

          <div class="info-banner">
            <strong>💡 เคล็ดลับสำหรับ iPad:</strong> เมื่อเปิดแอปนี้ใน Safari บน iPad แล้วกด <b>AirDrop / iPad Share</b> หน้าต่าง Share Sheet ของ Apple จะเด้งขึ้นมาให้เลือก <b>AirDrop</b>, <b>Facebook</b>, <b>Save to Files</b> หรือแอป <b>Google Drive</b> ได้ทันทีเหมือนแอป GoodNotes แท้เลยครับ!
          </div>
        </div>
      </div>
    </div>
  `;

  $('modalCloseBtn').onclick = closeModals;

  root.querySelectorAll('[data-scope]').forEach((b) => {
    b.onclick = () => {
      scope = b.dataset.scope;
      root.querySelectorAll('[data-scope]').forEach((x) => x.classList.toggle('selected', x === b));
    };
  });

  $('actAirDrop').onclick = async () => {
    try {
      showToast('กำลังเตรียมไฟล์สำหรับ Share Sheet...');
      const res = await shareViaNativeSheet(notebook, {
        format: 'pdf',
        singlePageIndex: scope === 'current' ? pageIndex : null,
      });
      if (res.shared) showToast('แชร์สำเร็จ!');
      else if (res.fallbackDownload) {
        showToast('ดาวน์โหลด PDF ให้แล้ว (เปิดบน iPad Safari เพื่อใช้ AirDrop โดยตรง)', 4200);
      }
      closeModals();
    } catch (err) {
      showToast(err.message || 'แชร์ไม่สำเร็จ');
    }
  };

  $('actFacebook').onclick = async () => {
    try {
      showToast('กำลังสร้างรูปภาพสำหรับแชร์ไป Facebook...');
      const res = await shareToFacebook(notebook, pageIndex);
      if (res.shared) showToast('เปิดหน้าต่างแชร์ไป Facebook แล้ว!');
      else if (res.fallbackDownload) {
        showToast('บันทึกรูปโน้ตและเปิดหน้าต่าง Facebook ให้แล้ว แนบรูปโพสต์ได้เลย!', 4200);
      }
      closeModals();
    } catch (err) {
      showToast(err.message || 'ไม่สามารถแชร์ไป Facebook ได้');
    }
  };

  $('actGoogleDrive').onclick = async () => {
    if (!state.settings.googleDriveClientId) {
      closeModals();
      openGoogleDriveSettingsModal(notebook, scope === 'current' ? pageIndex : null);
      return;
    }
    try {
      showToast('กำลังสร้าง PDF และอัปโหลดขึ้น Google Drive...');
      const blob = await exportNotebookAsPdfBlob(notebook, scope === 'current' ? pageIndex : null);
      const filename = `${sanitizeFilename(notebook.title)}.pdf`;
      const result = await googleDrive.uploadFile({
        blob,
        filename,
        mimeType: 'application/pdf',
        folderName: state.settings.googleDriveFolderName || 'NoteStudio Backups',
        clientId: state.settings.googleDriveClientId,
      });
      state.settings = await saveSettings({ googleDriveLastSync: Date.now() });
      updateDriveStatusDot();
      showToast(`บันทึก "${result.name}" ลง Google Drive เรียบร้อย!`, 3800);
      closeModals();
    } catch (err) {
      showToast(err.message || 'อัปโหลดขึ้น Google Drive ไม่สำเร็จ', 4200);
    }
  };

  $('actDownloadPdf').onclick = async () => {
    try {
      showToast('กำลังสร้างไฟล์ PDF...');
      const blob = await exportNotebookAsPdfBlob(notebook, scope === 'current' ? pageIndex : null);
      triggerBlobDownload(blob, `${sanitizeFilename(notebook.title)}.pdf`);
      showToast('ดาวน์โหลด PDF สำเร็จ!');
      closeModals();
    } catch (err) {
      showToast(err.message || 'ส่งออก PDF ไม่สำเร็จ');
    }
  };

  $('actDownloadPng').onclick = async () => {
    try {
      const blob = await exportPageAsPngBlob(notebook.pages[pageIndex]);
      triggerBlobDownload(blob, `${sanitizeFilename(notebook.title)}_page${pageIndex + 1}.png`);
      showToast('บันทึกรูป PNG สำเร็จ!');
      closeModals();
    } catch (err) {
      showToast(err.message || 'ส่งออก PNG ไม่สำเร็จ');
    }
  };

  $('actDriveSetup').onclick = () => {
    closeModals();
    openGoogleDriveSettingsModal(notebook, scope === 'current' ? pageIndex : null);
  };
}

/**
 * Google Drive OAuth & Auto-Backup Settings Modal
 */
function openGoogleDriveSettingsModal(pendingNotebook = null, pendingPageIndex = null) {
  const s = state.settings;
  const connected = googleDrive.isSignedIn();
  const lastSyncStr = s.googleDriveLastSync
    ? new Date(s.googleDriveLastSync).toLocaleString('th-TH')
    : 'ยังไม่เคยซิงก์';

  const root = $('modalRoot');
  root.innerHTML = `
    <div class="modal-backdrop">
      <div class="modal-card">
        <div class="modal-header">
          <h2 class="modal-title">ตั้งค่า Google Drive Sync & Auto-Backup</h2>
          <button class="icon-btn-sm" id="modalCloseBtn" style="font-size:20px;color:#636366;">×</button>
        </div>
        <div class="modal-body">
          <div class="info-banner">
            <strong>วิธีเปิดใช้งานเซฟตรงเข้า Google Drive (ฟรี):</strong><br/>
            1. ไปที่ Google Cloud Console → APIs & Services → เปิดใช้ <b>Google Drive API</b><br/>
            2. สร้าง Credentials แบบ <b>OAuth Client ID (Web application)</b> แล้วใส่ Origin ปัจจุบัน: <code style="background:#DBEAFE;padding:1px 5px;border-radius:4px;">${window.location.origin}</code><br/>
            3. นำ Client ID มาวางด้านล่าง แล้วกดเชื่อมต่อ Google Drive ได้เลย (หรือบน iPad สามารถกด <b>AirDrop / Share Sheet → Google Drive</b> โดยไม่ต้องตั้งค่านี้ก็ได้)
          </div>

          <div>
            <label class="field-label">Google OAuth Client ID</label>
            <input type="text" class="text-input" id="gdClientId" placeholder="xxxx-xxxxxxxx.apps.googleusercontent.com" value="${escapeHtml(s.googleDriveClientId || '')}" />
          </div>

          <div>
            <label class="field-label">ชื่อโฟลเดอร์ปลายทางบน Google Drive</label>
            <input type="text" class="text-input" id="gdFolderName" value="${escapeHtml(s.googleDriveFolderName || 'NoteStudio Backups')}" />
          </div>

          <div class="switch-row">
            <div>
              <div style="font-size:13.5px;font-weight:700;">Auto-Backup อัตโนมัติ (เหมือน GoodNotes)</div>
              <div style="font-size:12px;color:#636366;">อัปโหลด PDF อัปเดตเข้า Google Drive อัตโนมัติเมื่อปิดสมุด</div>
            </div>
            <button type="button" class="toggle-switch ${s.googleDriveAutoBackup ? 'on' : ''}" id="gdAutoToggle"></button>
          </div>

          <div style="font-size:12.5px;color:#636366;display:flex;justify-content:space-between;">
            <span>สถานะ: <b style="color:${connected ? '#15803D' : '#636366'}">${connected ? '● เชื่อมต่ออยู่' : '○ ยังไม่เชื่อมต่อ'}</b></span>
            <span>ซิงก์ล่าสุด: ${lastSyncStr}</span>
          </div>
        </div>
        <div class="modal-footer">
          ${connected ? '<button class="btn btn-danger" id="btnGdSignOut">ออกจากระบบ</button>' : ''}
          <button class="btn btn-secondary" id="btnGdSaveOnly">บันทึกการตั้งค่า</button>
          <button class="btn btn-primary" id="btnGdConnectAndSync">
            ${pendingNotebook ? 'เชื่อมต่อ & อัปโหลดสมุดนี้' : 'เชื่อมต่อ Google Drive'}
          </button>
        </div>
      </div>
    </div>
  `;

  $('modalCloseBtn').onclick = closeModals;

  let autoOn = Boolean(s.googleDriveAutoBackup);
  $('gdAutoToggle').onclick = () => {
    autoOn = !autoOn;
    $('gdAutoToggle').classList.toggle('on', autoOn);
  };

  const saveForm = async () => {
    state.settings = await saveSettings({
      googleDriveClientId: $('gdClientId').value.trim(),
      googleDriveFolderName: $('gdFolderName').value.trim() || 'NoteStudio Backups',
      googleDriveAutoBackup: autoOn,
    });
  };

  $('btnGdSaveOnly').onclick = async () => {
    await saveForm();
    closeModals();
    showToast('บันทึกการตั้งค่า Google Drive เรียบร้อย');
  };

  if ($('btnGdSignOut')) {
    $('btnGdSignOut').onclick = () => {
      googleDrive.signOut();
      updateDriveStatusDot();
      closeModals();
      showToast('ออกจากระบบ Google Drive แล้ว');
    };
  }

  $('btnGdConnectAndSync').onclick = async () => {
    await saveForm();
    if (!state.settings.googleDriveClientId) {
      return showToast('กรุณากรอก Google OAuth Client ID ก่อนครับ');
    }
    try {
      await googleDrive.signIn(state.settings.googleDriveClientId);
      updateDriveStatusDot();
      if (pendingNotebook) {
        showToast('เชื่อมต่อสำเร็จ! กำลังอัปโหลด PDF ขึ้น Google Drive...');
        const blob = await exportNotebookAsPdfBlob(pendingNotebook, pendingPageIndex);
        await googleDrive.uploadFile({
          blob,
          filename: `${sanitizeFilename(pendingNotebook.title)}.pdf`,
          mimeType: 'application/pdf',
          folderName: state.settings.googleDriveFolderName,
          clientId: state.settings.googleDriveClientId,
        });
        state.settings = await saveSettings({ googleDriveLastSync: Date.now() });
        showToast('อัปโหลดขึ้น Google Drive สำเร็จ!', 3500);
      } else {
        showToast('เชื่อมต่อ Google Drive สำเร็จแล้ว!', 3200);
      }
      closeModals();
    } catch (err) {
      showToast(err.message || 'เชื่อมต่อ Google Drive ไม่สำเร็จ', 4000);
    }
  };
}

async function autoBackupNotebookToDrive(notebook) {
  try {
    const blob = await exportNotebookAsPdfBlob(notebook, null);
    await googleDrive.uploadFile({
      blob,
      filename: `${sanitizeFilename(notebook.title)}.pdf`,
      mimeType: 'application/pdf',
      folderName: state.settings.googleDriveFolderName || 'NoteStudio Backups',
      clientId: state.settings.googleDriveClientId,
    });
    state.settings = await saveSettings({ googleDriveLastSync: Date.now() });
    showToast(`Auto-Backup "${notebook.title}" เข้า Google Drive แล้ว`);
  } catch (_) {
    // Silent fail on background auto-backup
  }
}

function openBackupRestoreModal() {
  const root = $('modalRoot');
  root.innerHTML = `
    <div class="modal-backdrop">
      <div class="modal-card" style="max-width:460px;">
        <div class="modal-header">
          <h2 class="modal-title">สำรองและกู้คืนข้อมูลทั้งหมด</h2>
          <button class="icon-btn-sm" id="modalCloseBtn" style="font-size:20px;color:#636366;">×</button>
        </div>
        <div class="modal-body">
          <div class="info-banner">
            ข้อมูลสมุดทั้งหมดถูกจัดเก็บไว้ในเครื่องอัตโนมัติ (IndexedDB) คุณสามารถส่งออกไฟล์สำรอง <code>.notestudio.json</code> เพื่อย้ายสมุดระหว่างคอมพิวเตอร์กับ iPad ได้ทุกเมื่อ
          </div>
          <button class="btn btn-primary" id="btnExportBackup" style="width:100%;padding:12px;">
            💾 ดาวน์โหลดไฟล์สำรองข้อมูลทั้งหมด (.json)
          </button>
          <button class="btn btn-secondary" id="btnImportBackup" style="width:100%;padding:12px;">
            📂 นำเข้าไฟล์สำรองข้อมูลเพื่อกู้คืน
          </button>
        </div>
      </div>
    </div>
  `;
  $('modalCloseBtn').onclick = closeModals;
  $('btnExportBackup').onclick = async () => {
    const json = await exportFullBackupJson();
    const blob = new Blob([json], { type: 'application/json' });
    triggerBlobDownload(blob, `NoteStudio_Backup_${new Date().toISOString().slice(0, 10)}.notestudio.json`);
    showToast('ส่งออกไฟล์สำรองข้อมูลเรียบร้อย');
  };
  $('btnImportBackup').onclick = () => {
    closeModals();
    $('backupFileInput').click();
  };
}

// ==================== EVENT BINDING ====================
function bindGlobalEvents() {
  // Close context menus when clicking outside
  window.addEventListener('click', (e) => {
    if (!e.target.closest('.context-menu') && !e.target.closest('.nb-menu-btn')) {
      closeContextMenu();
    }
  });

  // Library sidebar filters
  document.querySelectorAll('#mainNav .nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.filter = btn.dataset.filter;
      renderLibrary();
    });
  });

  $('searchInput').addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderLibrary();
  });

  $('btnNewNotebook').addEventListener('click', () => openNewNotebookModal());
  $('btnNewFolder').addEventListener('click', () => openNewFolderModal());
  $('btnOpenDriveSettings').addEventListener('click', () => openGoogleDriveSettingsModal());
  $('btnBackupRestore').addEventListener('click', () => openBackupRestoreModal());

  // Import PDF
  $('btnImportPdf').addEventListener('click', () => $('pdfFileInput').click());
  $('pdfFileInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      showToast(`กำลังนำเข้า PDF "${file.name}"...`, 4000);
      const folderId =
        state.filter !== 'all' && state.filter !== 'starred' && state.filter !== 'trash'
          ? state.filter
          : null;
      const nb = await importPdfAsNotebook(file, folderId);
      await saveNotebook(nb);
      await refreshLibraryData();
      renderLibrary();
      showToast(`นำเข้า PDF สำเร็จ (${nb.pages.length} หน้า)!`);
      openNotebookInEditor(nb.id);
    } catch (err) {
      showToast(err.message || 'นำเข้า PDF ไม่สำเร็จ', 4000);
    }
  });

  // Restore Backup JSON
  $('backupFileInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const count = await importFullBackupJson(text);
      await refreshLibraryData();
      renderLibrary();
      showToast(`กู้คืนสมุดสำเร็จ ${count} เล่ม!`);
    } catch (err) {
      showToast(err.message || 'ไฟล์สำรองไม่ถูกต้อง');
    }
  });

  // Insert Image onto Active Page
  $('imageFileInput').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        canvasCtrl.addImageToPage(reader.result, img.naturalWidth, img.naturalHeight);
        showToast('แทรกรูปภาพเรียบร้อย (ลากเพื่อย้ายหรือมุมขวาล่างเพื่อปรับขนาด)');
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });

  // Editor Top Navigation
  $('btnBackToLibrary').addEventListener('click', () => exitEditorToLibrary());

  $('btnTogglePages').addEventListener('click', () => {
    const sb = $('pageSidebar');
    sb.classList.toggle('collapsed');
    $('btnTogglePages').classList.toggle('active', !sb.classList.contains('collapsed'));
    if (!sb.classList.contains('collapsed')) renderPageThumbnails();
  });

  $('btnBookmarkPage').addEventListener('click', async () => {
    const nb = state.activeNotebook;
    if (!nb) return;
    const pg = nb.pages[state.activePageIndex];
    pg.bookmarked = !pg.bookmarked;
    await saveNotebook(nb);
    updatePageIndicators();
    if (!$('pageSidebar').classList.contains('collapsed')) renderPageThumbnails();
    showToast(pg.bookmarked ? 'คั่นหน้านี้แล้ว ★' : 'ยกเลิกการคั่นหน้า');
  });

  $('docTitleInput').addEventListener('change', async (e) => {
    if (!state.activeNotebook) return;
    state.activeNotebook.title = e.target.value.trim() || 'สมุดโน้ต';
    await saveNotebook(state.activeNotebook);
  });

  $('btnApplePencilOnly').addEventListener('click', async () => {
    state.settings = await saveSettings({ applePencilOnly: !state.settings.applePencilOnly });
    syncToolbarUI();
    applyCurrentToolToCanvas();
    showToast(
      state.settings.applePencilOnly
        ? 'เปิดโหมด Apple Pencil เท่านั้น (วางฝ่ามือพักบนจอ iPad ได้)'
        : 'ปิดโหมด Apple Pencil เท่านั้น (วาดได้ทั้งนิ้วและปากกา)'
    );
  });

  $('btnReadOnly').addEventListener('click', () => {
    state.readOnly = !state.readOnly;
    syncToolbarUI();
    applyCurrentToolToCanvas();
    showToast(state.readOnly ? 'เปิดโหมดอ่าน (ล็อกการเขียน)' : 'กลับสู่โหมดจดบันทึก');
  });

  const addNewPage = async () => {
    const nb = state.activeNotebook;
    if (!nb) return;
    const newPg = createBlankPage(nb.defaultTemplate || 'ruled', nb.defaultPaperColor || 'cream');
    nb.pages.splice(state.activePageIndex + 1, 0, newPg);
    state.activePageIndex += 1;
    await saveNotebook(nb);
    loadActivePage();
    showToast(`เพิ่มหน้า ${state.activePageIndex + 1} แล้ว`);
  };
  $('btnAddPage').addEventListener('click', addNewPage);
  $('btnSidebarAddPage').addEventListener('click', addNewPage);

  $('btnPageSettings').addEventListener('click', () => openPageTemplateModal());
  $('btnOpenShare').addEventListener('click', () => {
    if (state.activeNotebook) openShareModal(state.activeNotebook, state.activePageIndex);
  });

  // Undo / Redo
  $('btnUndo').addEventListener('click', () => canvasCtrl.undo());
  $('btnRedo').addEventListener('click', () => canvasCtrl.redo());

  // Tool Buttons
  document.querySelectorAll('#toolButtonsGroup .tool-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextTool = btn.dataset.tool;
      state.tool = nextTool;
      if (state.readOnly) state.readOnly = false;
      syncToolbarUI();
      applyCurrentToolToCanvas();
    });
  });

  // Lasso Floating Menu
  $('lassoMenu').addEventListener('click', (e) => {
    const btn = e.target.closest('.lasso-btn');
    if (!btn) return;
    const act = btn.dataset.lasso;
    if (act === 'delete') canvasCtrl.deleteSelection();
    else if (act === 'duplicate') canvasCtrl.duplicateSelection();
    else if (act === 'recolor') {
      const currentColor = state.settings.penColors[state.activePenColorIdx];
      canvasCtrl.recolorSelection(currentColor);
      showToast('เปลี่ยนสีวัตถุที่เลือกแล้ว');
    }
  });

  // Floating Bottom Bar (Pages & Zoom)
  $('btnPrevPage').addEventListener('click', () => {
    if (!state.activeNotebook || state.activePageIndex <= 0) return;
    state.activePageIndex -= 1;
    loadActivePage();
  });
  $('btnNextPage').addEventListener('click', () => {
    if (!state.activeNotebook || state.activePageIndex >= state.activeNotebook.pages.length - 1) return;
    state.activePageIndex += 1;
    loadActivePage();
  });
  $('btnZoomOut').addEventListener('click', () => canvasCtrl.setZoom(canvasCtrl.zoom - 0.15));
  $('btnZoomIn').addEventListener('click', () => canvasCtrl.setZoom(canvasCtrl.zoom + 0.15));
  $('btnZoomFit').addEventListener('click', () => canvasCtrl.fitToViewport());

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    if (state.view !== 'editor') return;
    if (e.target.tagName === 'INPUT' || e.target.isContentEditable) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) canvasCtrl.redo();
      else canvasCtrl.undo();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      canvasCtrl.redo();
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      if (canvasCtrl.selection) {
        e.preventDefault();
        canvasCtrl.deleteSelection();
      }
    }
  });
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

init();
