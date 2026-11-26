// IndexedDB Storage Layer for NoteStudio (Notebooks, Folders, Pages, Settings)
import { PAGE_WIDTH, PAGE_HEIGHT } from './templates.js';

const DB_NAME = 'NoteStudioDB';
const DB_VERSION = 1;

let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('notebooks')) {
        db.createObjectStore('notebooks', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('folders')) {
        db.createObjectStore('folders', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('settings')) {
        db.createObjectStore('settings', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function reqPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function generateId(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function createBlankPage(templateId = 'ruled', paperColor = 'cream', backgroundImage = null) {
  return {
    id: generateId('pg'),
    templateId,
    paperColor,
    width: PAGE_WIDTH,
    height: PAGE_HEIGHT,
    backgroundImage,
    bookmarked: false,
    strokes: [],
    shapes: [],
    texts: [],
    images: [],
  };
}

export async function getAllNotebooks() {
  const db = await openDB();
  const tx = db.transaction('notebooks', 'readonly');
  const items = await reqPromise(tx.objectStore('notebooks').getAll());
  return items.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export async function getNotebook(id) {
  const db = await openDB();
  const tx = db.transaction('notebooks', 'readonly');
  return reqPromise(tx.objectStore('notebooks').get(id));
}

export async function saveNotebook(notebook) {
  const db = await openDB();
  notebook.updatedAt = Date.now();
  const tx = db.transaction('notebooks', 'readwrite');
  tx.objectStore('notebooks').put(notebook);
  await txDone(tx);
  return notebook;
}

export async function deleteNotebookPermanently(id) {
  const db = await openDB();
  const tx = db.transaction('notebooks', 'readwrite');
  tx.objectStore('notebooks').delete(id);
  await txDone(tx);
}

export async function getAllFolders() {
  const db = await openDB();
  const tx = db.transaction('folders', 'readonly');
  const items = await reqPromise(tx.objectStore('folders').getAll());
  return items.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}

export async function saveFolder(folder) {
  const db = await openDB();
  const tx = db.transaction('folders', 'readwrite');
  tx.objectStore('folders').put(folder);
  await txDone(tx);
  return folder;
}

export async function deleteFolder(id) {
  const db = await openDB();
  const tx = db.transaction('folders', 'readwrite');
  tx.objectStore('folders').delete(id);
  await txDone(tx);
}

export const DEFAULT_SETTINGS = {
  settingsVersion: 2,
  applePencilOnly: false,
  highlighterStraightLine: false,
  eraseHighlighterOnly: false,
  penColors: ['#1C1C1E', '#007AFF', '#FF3B30'],
  highlighterColors: ['#FFE066', '#8CE99A', '#FF87AB'],
  penSize: 4.0,
  highlighterSize: 22,
  eraserSize: 20,
  strokeWidths: [2.2, 4.2, 7.5],
  highlighterWidths: [14, 22, 32],
  googleDriveClientId: '',
  googleDriveAutoBackup: false,
  googleDriveFolderName: 'NoteStudio Backups',
  googleDriveLastSync: null,
};

export async function getSettings() {
  const db = await openDB();
  const tx = db.transaction('settings', 'readonly');
  const row = await reqPromise(tx.objectStore('settings').get('app_settings'));
  const saved = row?.value || {};
  const merged = { ...DEFAULT_SETTINGS, ...saved };
  // One-time migration from v1 where highlighterStraightLine defaulted to true
  if ((saved.settingsVersion || 1) < 2) {
    merged.highlighterStraightLine = false;
    merged.settingsVersion = 2;
    const wtx = db.transaction('settings', 'readwrite');
    wtx.objectStore('settings').put({ key: 'app_settings', value: merged });
    await txDone(wtx);
  }
  return merged;
}

export async function saveSettings(partial) {
  const db = await openDB();
  const rtx = db.transaction('settings', 'readonly');
  const row = await reqPromise(rtx.objectStore('settings').get('app_settings'));
  const current = { ...DEFAULT_SETTINGS, ...(row?.value || {}) };
  const merged = { ...current, ...partial, settingsVersion: 2 };
  const tx = db.transaction('settings', 'readwrite');
  tx.objectStore('settings').put({ key: 'app_settings', value: merged });
  await txDone(tx);
  return merged;
}

/**
 * Seeds starter folders & rich demo notebooks on very first launch
 */
export async function seedInitialDataIfEmpty() {
  const existing = await getAllNotebooks();
  const folders = await getAllFolders();
  if (existing.length > 0 || folders.length > 0) return;

  const studyFolderId = generateId('fld');
  const workFolderId = generateId('fld');

  await saveFolder({
    id: studyFolderId,
    name: 'การเรียน & เลกเชอร์',
    color: '#007AFF',
    createdAt: Date.now() - 2000,
  });
  await saveFolder({
    id: workFolderId,
    name: 'งาน & โปรเจกต์',
    color: '#FF9500',
    createdAt: Date.now() - 1000,
  });

  // Sample Welcome Notebook with realistic vector strokes & text boxes
  const welcomePage = createBlankPage('ruled', 'cream');
  welcomePage.bookmarked = true;
  welcomePage.texts = [
    {
      id: generateId('txt'),
      x: 112,
      y: 34,
      width: 560,
      text: 'ยินดีต้อนรับสู่ NoteStudio (สไตล์ GoodNotes สำหรับ iPad)',
      fontSize: 22,
      color: '#0F2340',
      bold: true,
    },
    {
      id: generateId('txt'),
      x: 112,
      y: 96,
      width: 600,
      text: '• เขียนลื่นด้วย Apple Pencil รองรับแรงกด (Fountain / Ball / Brush Pen)\n• ปากกาไฮไลต์ขีดเส้นตรงอัตโนมัติ ซ้อนหลังหมึกไม่บังตัวหนังสือ\n• Lasso เลือกเส้น ย้ายตำแหน่ง หรือเปลี่ยนสีได้ทันที\n• นำเข้าไฟล์ PDF มาจดทับ แทรกรูปภาพ และสร้างสมุดหลายหน้าได้\n• กดปุ่ม แชร์ ด้านขวาบน เพื่อส่งผ่าน AirDrop, Facebook, Files หรือ Google Drive',
      fontSize: 16,
      color: '#2C2C2E',
      bold: false,
    },
    {
      id: generateId('txt'),
      x: 112,
      y: 344,
      width: 560,
      text: 'ลองวาดหรือเขียนด้วยปากกาในพื้นที่ด้านล่างนี้ได้เลย ↓',
      fontSize: 15,
      color: '#007AFF',
      bold: true,
    },
  ];

  // Add a smooth yellow highlighter stroke behind the first bullet
  welcomePage.strokes = [
    {
      id: generateId('str'),
      tool: 'highlighter',
      penType: 'highlighter',
      color: '#FFE066',
      size: 20,
      opacity: 0.45,
      points: [
        { x: 114, y: 112, pressure: 0.5 },
        { x: 380, y: 112, pressure: 0.5 },
      ],
    },
    // Decorative handwritten wave flourish
    {
      id: generateId('str'),
      tool: 'pen',
      penType: 'fountain',
      color: '#007AFF',
      size: 4,
      opacity: 1,
      points: [
        { x: 140, y: 440, pressure: 0.35 },
        { x: 175, y: 412, pressure: 0.65 },
        { x: 210, y: 445, pressure: 0.85 },
        { x: 255, y: 410, pressure: 0.7 },
        { x: 300, y: 442, pressure: 0.5 },
        { x: 340, y: 420, pressure: 0.3 },
      ],
    },
  ];

  welcomePage.shapes = [
    {
      id: generateId('shp'),
      shapeType: 'rect',
      x1: 112,
      y1: 274,
      x2: 678,
      y2: 326,
      color: '#34C759',
      fillColor: 'rgba(52, 199, 89, 0.10)',
      size: 2.5,
    },
  ];
  welcomePage.texts.push({
    id: generateId('txt'),
    x: 128,
    y: 288,
    width: 530,
    text: 'Tip สำหรับ iPad: เปิดโหมด "Apple Pencil Only" ที่แถบด้านบนเพื่อวางมือพักบนจอได้สบาย!',
    fontSize: 14,
    color: '#166534',
    bold: true,
  });

  const page2 = createBlankPage('dotted', 'cream');

  await saveNotebook({
    id: generateId('nb'),
    title: 'คู่มือเริ่มต้น NoteStudio',
    folderId: null,
    coverId: 'classic-navy',
    defaultTemplate: 'ruled',
    defaultPaperColor: 'cream',
    starred: true,
    trashed: false,
    createdAt: Date.now() - 500,
    updatedAt: Date.now(),
    pages: [welcomePage, page2],
  });

  const cornellPage = createBlankPage('cornell', 'white');
  cornellPage.texts = [
    {
      id: generateId('txt'),
      x: 44,
      y: 66,
      width: 520,
      text: 'สรุปวิชา & ไอเดียสำคัญ — สัปดาห์ที่ 1',
      fontSize: 19,
      color: '#1C1C1E',
      bold: true,
    },
  ];

  await saveNotebook({
    id: generateId('nb'),
    title: 'เลกเชอร์ Cornell Notes',
    folderId: studyFolderId,
    coverId: 'sage-linen',
    defaultTemplate: 'cornell',
    defaultPaperColor: 'white',
    starred: false,
    trashed: false,
    createdAt: Date.now() - 1500,
    updatedAt: Date.now() - 1000,
    pages: [cornellPage],
  });

  const plannerPage = createBlankPage('planner', 'cream');
  await saveNotebook({
    id: generateId('nb'),
    title: 'ตารางงานประจำสัปดาห์',
    folderId: workFolderId,
    coverId: 'warm-terracotta',
    defaultTemplate: 'planner',
    defaultPaperColor: 'cream',
    starred: true,
    trashed: false,
    createdAt: Date.now() - 2500,
    updatedAt: Date.now() - 2000,
    pages: [plannerPage],
  });
}

export async function exportFullBackupJson() {
  const [notebooks, folders, settings] = await Promise.all([
    getAllNotebooks(),
    getAllFolders(),
    getSettings(),
  ]);
  return JSON.stringify(
    {
      app: 'NoteStudio',
      version: 1,
      exportedAt: new Date().toISOString(),
      folders,
      notebooks,
      settings,
    },
    null,
    2
  );
}

export async function importFullBackupJson(jsonText) {
  const parsed = JSON.parse(jsonText);
  if (!parsed || !Array.isArray(parsed.notebooks)) {
    throw new Error('ไฟล์สำรองข้อมูลไม่ถูกต้อง');
  }
  const db = await openDB();
  const tx = db.transaction(['notebooks', 'folders'], 'readwrite');
  const nbStore = tx.objectStore('notebooks');
  const fldStore = tx.objectStore('folders');
  if (Array.isArray(parsed.folders)) {
    for (const f of parsed.folders) fldStore.put(f);
  }
  for (const nb of parsed.notebooks) {
    nbStore.put(nb);
  }
  await txDone(tx);
  return parsed.notebooks.length;
}
