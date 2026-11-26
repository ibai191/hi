// PDF Import, High-Res Export (PDF/PNG), iPadOS Share Sheet (AirDrop/Facebook), & Google Drive API
import { drawPaperTemplate, PAGE_WIDTH, PAGE_HEIGHT } from './templates.js';
import { drawStroke, drawShape, drawTextBoxOnCanvas } from './ink-engine.js';
import { createBlankPage, generateId } from './storage.js';

function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/**
 * Composites a complete notebook page (template/PDF bg + highlighters + shapes + ink + images + text)
 * into a high-resolution offscreen Canvas
 */
export async function renderPageToCanvas(page, scale = 2) {
  const w = page.width || PAGE_WIDTH;
  const h = page.height || PAGE_HEIGHT;
  const isDark = page.paperColor === 'dark';

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);

  // 1. Background
  if (page.backgroundImage) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);
    const bg = await loadImage(page.backgroundImage);
    if (bg) ctx.drawImage(bg, 0, 0, w, h);
  } else {
    drawPaperTemplate(ctx, w, h, page.templateId, page.paperColor);
  }

  // 2. Highlighters (under ink)
  for (const s of page.strokes || []) {
    if (s.tool === 'highlighter') drawStroke(ctx, s, isDark);
  }

  // 3. Shapes
  for (const sh of page.shapes || []) {
    drawShape(ctx, sh);
  }

  // 4. Pen strokes
  for (const s of page.strokes || []) {
    if (s.tool !== 'highlighter') drawStroke(ctx, s, isDark);
  }

  // 5. Inserted images
  for (const imgObj of page.images || []) {
    const img = await loadImage(imgObj.src);
    if (img) ctx.drawImage(img, imgObj.x, imgObj.y, imgObj.width, imgObj.height);
  }

  // 6. Text boxes
  for (const txt of page.texts || []) {
    drawTextBoxOnCanvas(ctx, txt);
  }

  return canvas;
}

export async function renderPageThumbnail(page) {
  const canvas = await renderPageToCanvas(page, 0.32);
  return canvas.toDataURL('image/jpeg', 0.72);
}

export async function exportPageAsPngBlob(page) {
  const canvas = await renderPageToCanvas(page, 2);
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
}

export async function exportNotebookAsPdfBlob(notebook, singlePageIndex = null, onProgress = null) {
  const jsPDFCtor = window.jspdf?.jsPDF;
  if (!jsPDFCtor) {
    throw new Error('กำลังออฟไลน์หรือไม่สามารถโหลดตัวสร้าง PDF ได้ กรุณาเชื่อมต่ออินเทอร์เน็ตหรือส่งออกเป็นรูป PNG แทน');
  }

  const pagesToExport =
    singlePageIndex !== null && notebook.pages[singlePageIndex]
      ? [notebook.pages[singlePageIndex]]
      : notebook.pages;

  const pdf = new jsPDFCtor({
    orientation: 'portrait',
    unit: 'pt',
    format: 'a4',
    compress: true,
  });

  const pdfW = pdf.internal.pageSize.getWidth();
  const pdfH = pdf.internal.pageSize.getHeight();

  for (let i = 0; i < pagesToExport.length; i++) {
    if (i > 0) pdf.addPage('a4', 'portrait');
    if (onProgress) onProgress(i + 1, pagesToExport.length);
    const canvas = await renderPageToCanvas(pagesToExport[i], 2);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
    pdf.addImage(dataUrl, 'JPEG', 0, 0, pdfW, pdfH, undefined, 'FAST');
  }

  return pdf.output('blob');
}

export function sanitizeFilename(name) {
  return (name || 'NoteStudio')
    .replace(/[\\/:*?"<>|]+/g, '_')
    .trim()
    .slice(0, 80);
}

export function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Triggers native iPadOS / iOS Share Sheet (AirDrop, Facebook, LINE, Save to Files, Google Drive app)
 */
export async function shareViaNativeSheet(notebook, { format = 'pdf', singlePageIndex = null } = {}) {
  const safeName = sanitizeFilename(notebook.title);
  let blob;
  let filename;
  let mime;

  if (format === 'png') {
    const page = notebook.pages[singlePageIndex ?? 0] || notebook.pages[0];
    blob = await exportPageAsPngBlob(page);
    filename = `${safeName}_page${(singlePageIndex ?? 0) + 1}.png`;
    mime = 'image/png';
  } else {
    blob = await exportNotebookAsPdfBlob(notebook, singlePageIndex);
    filename = `${safeName}.pdf`;
    mime = 'application/pdf';
  }

  const file = new File([blob], filename, { type: mime });

  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({
        title: notebook.title,
        text: `บันทึกจาก NoteStudio: ${notebook.title}`,
        files: [file],
      });
      return { shared: true, method: 'native-sheet', filename };
    } catch (err) {
      if (err.name === 'AbortError') {
        return { shared: false, cancelled: true };
      }
      throw err;
    }
  }

  // Fallback for desktop browsers that don't support Web Share API with files
  triggerBlobDownload(blob, filename);
  return { shared: false, fallbackDownload: true, filename };
}

/**
 * Share note image to Facebook (uses iPadOS Share Sheet on iPad, or downloads PNG + opens Facebook on desktop)
 */
export async function shareToFacebook(notebook, pageIndex = 0) {
  const page = notebook.pages[pageIndex] || notebook.pages[0];
  const blob = await exportPageAsPngBlob(page);
  const safeName = sanitizeFilename(notebook.title);
  const filename = `${safeName}_page${pageIndex + 1}.png`;
  const file = new File([blob], filename, { type: 'image/png' });

  // On iPad Safari / PWA, Web Share Sheet lets user tap Facebook directly with the image attached!
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({
        title: notebook.title,
        text: `แชร์โน้ต "${notebook.title}" จาก NoteStudio`,
        files: [file],
      });
      return { shared: true, method: 'native-sheet' };
    } catch (err) {
      if (err.name === 'AbortError') return { shared: false, cancelled: true };
    }
  }

  // Desktop fallback: download crisp PNG & open Facebook feed/composer
  triggerBlobDownload(blob, filename);
  const shareUrl = `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(window.location.href)}&quote=${encodeURIComponent(`บันทึก "${notebook.title}" จาก NoteStudio`)}`;
  window.open(shareUrl, '_blank', 'noopener,noreferrer,width=640,height=560');
  return { shared: false, fallbackDownload: true, filename };
}

/**
 * Import a multi-page PDF file and render every page as an annotatable page
 */
export async function importPdfAsNotebook(file, folderId = null, onProgress = null) {
  const pdfjsLib = window.pdfjsLib;
  if (!pdfjsLib) {
    throw new Error('ไม่พบไลบรารีอ่านไฟล์ PDF (pdf.js) กรุณาเชื่อมต่ออินเทอร์เน็ตแล้วลองใหม่');
  }

  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
  const pdfDoc = await loadingTask.promise;
  const numPages = pdfDoc.numPages;
  const pages = [];

  for (let p = 1; p <= numPages; p++) {
    if (onProgress) onProgress(p, numPages);
    const pdfPage = await pdfDoc.getPage(p);
    const baseViewport = pdfPage.getViewport({ scale: 1 });
    // Render crisp @ 2x relative to A4 width
    const targetScale = (PAGE_WIDTH * 1.8) / baseViewport.width;
    const viewport = pdfPage.getViewport({ scale: targetScale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d');
    await pdfPage.render({ canvasContext: ctx, viewport }).promise;

    const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
    const pageObj = createBlankPage('blank', 'white', dataUrl);
    pageObj.width = PAGE_WIDTH;
    pageObj.height = Math.round((viewport.height / viewport.width) * PAGE_WIDTH);
    pages.push(pageObj);
  }

  const title = file.name.replace(/\.pdf$/i, '') || 'Imported PDF';
  return {
    id: generateId('nb'),
    title,
    folderId,
    coverId: 'sky-pastel',
    defaultTemplate: 'blank',
    defaultPaperColor: 'white',
    starred: false,
    trashed: false,
    isPdfImport: true,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    pages,
  };
}

/**
 * Real Google Drive OAuth 2.0 & Multipart Upload Service
 */
class GoogleDriveManager {
  constructor() {
    this.accessToken = null;
    this.tokenExpiresAt = 0;
    this.userEmail = null;
  }

  isSignedIn() {
    return Boolean(this.accessToken && Date.now() < this.tokenExpiresAt - 15000);
  }

  async signIn(clientId) {
    if (!clientId || !clientId.trim()) {
      throw new Error('กรุณากรอก Google OAuth Client ID ก่อนเชื่อมต่อ Google Drive');
    }
    if (!window.google?.accounts?.oauth2) {
      throw new Error('ไม่พบ Google Identity Services กรุณาตรวจสอบการเชื่อมต่ออินเทอร์เน็ต');
    }

    return new Promise((resolve, reject) => {
      try {
        const tokenClient = window.google.accounts.oauth2.initTokenClient({
          client_id: clientId.trim(),
          scope: 'https://www.googleapis.com/auth/drive.file',
          callback: (resp) => {
            if (resp.error) {
              reject(new Error(`เข้าสู่ระบบ Google ไม่สำเร็จ: ${resp.error}`));
              return;
            }
            this.accessToken = resp.access_token;
            this.tokenExpiresAt = Date.now() + (resp.expires_in || 3600) * 1000;
            resolve(this.accessToken);
          },
        });
        tokenClient.requestAccessToken({ prompt: this.accessToken ? '' : 'consent' });
      } catch (err) {
        reject(err);
      }
    });
  }

  signOut() {
    if (this.accessToken && window.google?.accounts?.oauth2) {
      try {
        window.google.accounts.oauth2.revoke(this.accessToken);
      } catch (_) {}
    }
    this.accessToken = null;
    this.tokenExpiresAt = 0;
    this.userEmail = null;
  }

  async _ensureFolder(folderName = 'NoteStudio Backups') {
    const q = encodeURIComponent(
      `name='${folderName.replace(/'/g, "\\'")}' and mimeType='application/vnd.google-apps.folder' and trashed=false`
    );
    const searchRes = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)`, {
      headers: { Authorization: `Bearer ${this.accessToken}` },
    });
    if (!searchRes.ok) throw new Error('ไม่สามารถเข้าถึงโฟลเดอร์บน Google Drive ได้');
    const data = await searchRes.json();
    if (data.files && data.files.length > 0) {
      return data.files[0].id;
    }

    const createRes = await fetch('https://www.googleapis.com/drive/v3/files', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: folderName,
        mimeType: 'application/vnd.google-apps.folder',
      }),
    });
    if (!createRes.ok) throw new Error('สร้างโฟลเดอร์บน Google Drive ไม่สำเร็จ');
    const created = await createRes.json();
    return created.id;
  }

  async uploadFile({ blob, filename, mimeType, folderName = 'NoteStudio Backups', clientId }) {
    if (!this.isSignedIn()) {
      await this.signIn(clientId);
    }

    const folderId = await this._ensureFolder(folderName);

    // Check if file with same name already exists in folder (so Auto-Backup updates cleanly)
    const q = encodeURIComponent(
      `name='${filename.replace(/'/g, "\\'")}' and '${folderId}' in parents and trashed=false`
    );
    const existingRes = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)`, {
      headers: { Authorization: `Bearer ${this.accessToken}` },
    });
    const existingData = existingRes.ok ? await existingRes.json() : { files: [] };
    const existingFileId = existingData.files?.[0]?.id;

    const metadata = existingFileId
      ? { name: filename, mimeType }
      : { name: filename, mimeType, parents: [folderId] };

    const form = new FormData();
    form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
    form.append('file', blob);

    const url = existingFileId
      ? `https://www.googleapis.com/upload/drive/v3/files/${existingFileId}?uploadType=multipart&fields=id,name,webViewLink`
      : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink';

    const uploadRes = await fetch(url, {
      method: existingFileId ? 'PATCH' : 'POST',
      headers: { Authorization: `Bearer ${this.accessToken}` },
      body: form,
    });

    if (!uploadRes.ok) {
      const errText = await uploadRes.text();
      throw new Error(`อัปโหลดขึ้น Google Drive ไม่สำเร็จ (${uploadRes.status}): ${errText.slice(0, 120)}`);
    }

    return uploadRes.json();
  }
}

export const googleDrive = new GoogleDriveManager();
