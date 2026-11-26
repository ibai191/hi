// Interactive Notebook Page Canvas Controller (Dual-layer HiDPI + Apple Pencil + Lasso + Text + Images)
import { drawPaperTemplate, PAGE_WIDTH, PAGE_HEIGHT } from './templates.js';
import {
  drawStroke,
  drawShape,
  hitTestStroke,
  hitTestShape,
  pointInPolygon,
  getStrokeBounds,
  getShapeBounds,
  drawLaserTrail,
} from './ink-engine.js';
import { generateId } from './storage.js';

export class NotebookCanvasController {
  constructor(elements, callbacks) {
    this.viewport = elements.viewport;
    this.stage = elements.stage;
    this.pageContainer = elements.pageContainer;
    this.staticCanvas = elements.staticCanvas;
    this.liveCanvas = elements.liveCanvas;
    this.overlayLayer = elements.overlayLayer;
    this.lassoMenu = elements.lassoMenu;

    this.staticCtx = this.staticCanvas.getContext('2d');
    this.liveCtx = this.liveCanvas.getContext('2d');

    this.callbacks = callbacks || {};

    this.page = null;
    this.zoom = 1;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);

    this.tool = 'pen'; // pen | highlighter | eraser | shapes | lasso | text | image | laser | hand
    this.penType = 'fountain'; // fountain | ball | brush
    this.shapeType = 'rect'; // line | arrow | rect | ellipse | triangle
    this.shapeFill = false;
    this.color = '#1C1C1E';
    this.size = 4.2;
    this.applePencilOnly = false;
    this.highlighterStraightLine = false;
    this.eraseHighlighterOnly = false;
    this.readOnly = false;

    // Drawing runtime state
    this.isPointerDown = false;
    this.activePointerId = null;
    this.activeStroke = null;
    this.activeShape = null;
    this.lassoPath = [];
    this.selection = null; // { strokeIds, shapeIds, textIds, imageIds, bounds }
    this.isDraggingSelection = false;
    this.dragLastPt = null;

    // Pan state (hand tool or spacebar)
    this.isPanning = false;
    this.panStart = null;

    // Laser state
    this.laserPoints = [];
    this.laserRaf = null;

    // Undo / Redo per page id
    this.historyMap = new Map();

    // Cached background & inserted HTMLImageElements
    this.imageCache = new Map();

    // Active editing text box id
    this.activeTextId = null;

    this._bindEvents();
  }

  _bindEvents() {
    this.liveCanvas.addEventListener('pointerdown', (e) => this._onPointerDown(e));
    this.liveCanvas.addEventListener('pointermove', (e) => this._onPointerMove(e));
    this.liveCanvas.addEventListener('pointerup', (e) => this._onPointerUp(e));
    this.liveCanvas.addEventListener('pointercancel', (e) => this._onPointerUp(e));

    // iPadOS Safari protection: prevent native scroll/Scribble/selection stealing Apple Pencil strokes
    const blockSafariGesture = (e) => {
      if (this.readOnly || this.tool === 'hand') return;
      if (e.touches && e.touches.length > 1) return; // allow 2-finger scroll/pinch
      const touch = e.touches?.[0];
      if (this.applePencilOnly) {
        if (touch && touch.touchType === 'stylus') {
          e.preventDefault();
        }
      } else {
        e.preventDefault();
      }
    };
    this.liveCanvas.addEventListener('touchstart', blockSafariGesture, { passive: false });
    this.liveCanvas.addEventListener('touchmove', blockSafariGesture, { passive: false });

    // Wheel zoom with Ctrl/Cmd (pinch on trackpad / iPad Magic Keyboard)
    this.viewport.addEventListener(
      'wheel',
      (e) => {
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          const delta = e.deltaY > 0 ? -0.1 : 0.1;
          this.setZoom(this.zoom + delta);
        }
      },
      { passive: false }
    );
  }

  setPage(page) {
    this.page = page;
    this.selection = null;
    this.activeTextId = null;
    this._hideLassoMenu();
    this._setupCanvasResolution();
    this.renderAll();
    this.renderOverlays();
    this._notifyHistory();
  }

  setZoom(newZoom) {
    const clamped = Math.max(0.45, Math.min(2.6, Math.round(newZoom * 100) / 100));
    this.zoom = clamped;
    const w = (this.page?.width || PAGE_WIDTH) * this.zoom;
    const h = (this.page?.height || PAGE_HEIGHT) * this.zoom;
    this.pageContainer.style.width = `${w}px`;
    this.pageContainer.style.height = `${h}px`;
    this.overlayLayer.style.transform = `scale(${this.zoom})`;
    this.overlayLayer.style.transformOrigin = 'top left';
    this._updateLassoMenuPosition();
    if (this.callbacks.onZoomChange) this.callbacks.onZoomChange(this.zoom);
  }

  fitToViewport() {
    if (!this.viewport) return;
    const vw = this.viewport.clientWidth - 48;
    const pw = this.page?.width || PAGE_WIDTH;
    const target = Math.min(1.15, Math.max(0.5, vw / pw));
    this.setZoom(target);
  }

  setToolConfig(cfg) {
    Object.assign(this, cfg);
    if (this.tool !== 'lasso' && this.selection) {
      this.selection = null;
      this._hideLassoMenu();
      this.clearLiveCanvas();
    }
    this._updateCursor();
  }

  _updateCursor() {
    const el = this.liveCanvas;
    if (this.readOnly || this.tool === 'hand') {
      el.style.cursor = 'grab';
      el.style.touchAction = 'pan-x pan-y pinch-zoom';
    } else if (this.tool === 'text') {
      el.style.cursor = 'text';
      el.style.touchAction = 'none';
    } else if (this.tool === 'eraser') {
      el.style.cursor = 'cell';
      el.style.touchAction = 'none';
    } else {
      el.style.cursor = 'crosshair';
      el.style.touchAction = 'none';
    }
    // Keep overlayLayer container pointer-events: none; enable children via .interactive class
    const interactiveOverlay = this.tool === 'text' || this.tool === 'image';
    this.overlayLayer.classList.toggle('interactive', interactiveOverlay);
  }

  _setupCanvasResolution() {
    const w = this.page?.width || PAGE_WIDTH;
    const h = this.page?.height || PAGE_HEIGHT;
    this.staticCanvas.width = Math.round(w * this.dpr);
    this.staticCanvas.height = Math.round(h * this.dpr);
    this.liveCanvas.width = Math.round(w * this.dpr);
    this.liveCanvas.height = Math.round(h * this.dpr);
    this.overlayLayer.style.width = `${w}px`;
    this.overlayLayer.style.height = `${h}px`;
    this.setZoom(this.zoom);
    this._updateCursor();
  }

  _getPageCoords(e) {
    const rect = this.liveCanvas.getBoundingClientRect();
    const w = this.page?.width || PAGE_WIDTH;
    const h = this.page?.height || PAGE_HEIGHT;
    return {
      x: ((e.clientX - rect.left) / rect.width) * w,
      y: ((e.clientY - rect.top) / rect.height) * h,
      pressure: e.pointerType === 'pen' ? e.pressure || 0.5 : 0.5,
    };
  }

  // ---- History (Undo / Redo) ----
  _getPageHistory() {
    if (!this.page) return { undo: [], redo: [] };
    if (!this.historyMap.has(this.page.id)) {
      this.historyMap.set(this.page.id, { undo: [], redo: [] });
    }
    return this.historyMap.get(this.page.id);
  }

  _pushSnapshot() {
    if (!this.page) return;
    const hist = this._getPageHistory();
    const snap = JSON.stringify({
      strokes: this.page.strokes,
      shapes: this.page.shapes,
      texts: this.page.texts,
      images: this.page.images,
    });
    hist.undo.push(snap);
    if (hist.undo.length > 50) hist.undo.shift();
    hist.redo = [];
    this._notifyHistory();
  }

  undo() {
    if (!this.page) return;
    const hist = this._getPageHistory();
    if (hist.undo.length === 0) return;
    const current = JSON.stringify({
      strokes: this.page.strokes,
      shapes: this.page.shapes,
      texts: this.page.texts,
      images: this.page.images,
    });
    hist.redo.push(current);
    const prev = JSON.parse(hist.undo.pop());
    this.page.strokes = prev.strokes;
    this.page.shapes = prev.shapes;
    this.page.texts = prev.texts;
    this.page.images = prev.images;
    this.selection = null;
    this._hideLassoMenu();
    this.renderAll();
    this.renderOverlays();
    this._notifyChange();
    this._notifyHistory();
  }

  redo() {
    if (!this.page) return;
    const hist = this._getPageHistory();
    if (hist.redo.length === 0) return;
    const current = JSON.stringify({
      strokes: this.page.strokes,
      shapes: this.page.shapes,
      texts: this.page.texts,
      images: this.page.images,
    });
    hist.undo.push(current);
    const next = JSON.parse(hist.redo.pop());
    this.page.strokes = next.strokes;
    this.page.shapes = next.shapes;
    this.page.texts = next.texts;
    this.page.images = next.images;
    this.selection = null;
    this._hideLassoMenu();
    this.renderAll();
    this.renderOverlays();
    this._notifyChange();
    this._notifyHistory();
  }

  _notifyHistory() {
    const hist = this._getPageHistory();
    if (this.callbacks.onHistoryChange) {
      this.callbacks.onHistoryChange({
        canUndo: hist.undo.length > 0,
        canRedo: hist.redo.length > 0,
      });
    }
  }

  _notifyChange() {
    if (this.callbacks.onPageChange) this.callbacks.onPageChange(this.page);
  }

  // ---- Pointer Interaction ----
  _onPointerDown(e) {
    if (!this.page) return;
    if (e.button === 2) return; // ignore right-click

    // Palm rejection: when Apple Pencil Only is on, finger touch pans smoothly instead of drawing
    if (this.applePencilOnly && e.pointerType === 'touch' && !this.readOnly && this.tool !== 'hand') {
      this.isPanning = true;
      this.activePointerId = e.pointerId;
      this.panStart = {
        x: e.clientX,
        y: e.clientY,
        scrollLeft: this.viewport.scrollLeft,
        scrollTop: this.viewport.scrollTop,
      };
      try {
        this.liveCanvas.setPointerCapture(e.pointerId);
      } catch (_) {}
      return;
    }

    // Hand / Read-only panning
    if (this.readOnly || this.tool === 'hand') {
      this.isPanning = true;
      this.activePointerId = e.pointerId;
      this.panStart = {
        x: e.clientX,
        y: e.clientY,
        scrollLeft: this.viewport.scrollLeft,
        scrollTop: this.viewport.scrollTop,
      };
      this.liveCanvas.style.cursor = 'grabbing';
      try {
        this.liveCanvas.setPointerCapture(e.pointerId);
      } catch (_) {}
      return;
    }

    const pt = this._getPageCoords(e);

    if (this.tool === 'text') {
      this._createTextBoxAt(pt.x, pt.y);
      return;
    }

    e.preventDefault();
    this.isPointerDown = true;
    this.activePointerId = e.pointerId;
    try {
      this.liveCanvas.setPointerCapture(e.pointerId);
    } catch (_) {}

    if (this.tool === 'pen' || this.tool === 'highlighter') {
      this.activeStroke = {
        id: generateId('str'),
        tool: this.tool,
        penType: this.tool === 'highlighter' ? 'highlighter' : this.penType,
        straight: this.tool === 'highlighter' ? Boolean(this.highlighterStraightLine) : false,
        color: this.color,
        size: this.size,
        opacity: this.tool === 'highlighter' ? 0.42 : 1,
        points: [pt],
      };
      this._renderLiveStroke();
    } else if (this.tool === 'eraser') {
      this._eraseSnapshotTaken = false;
      this._eraseAt(pt.x, pt.y);
    } else if (this.tool === 'shapes') {
      this.activeShape = {
        id: generateId('shp'),
        shapeType: this.shapeType,
        x1: pt.x,
        y1: pt.y,
        x2: pt.x,
        y2: pt.y,
        color: this.color,
        fillColor: this.shapeFill ? hexToRgba(this.color, 0.14) : 'transparent',
        size: Math.max(2, this.size * 0.7),
      };
    } else if (this.tool === 'lasso') {
      // Check if clicking inside existing selection box to drag
      if (this.selection && this._pointInBounds(pt, this.selection.bounds)) {
        this._pushSnapshot();
        this.isDraggingSelection = true;
        this.dragLastPt = pt;
      } else {
        this.selection = null;
        this._hideLassoMenu();
        this.lassoPath = [pt];
        this._renderLassoPath();
      }
    } else if (this.tool === 'laser') {
      this.laserPoints.push({ x: pt.x, y: pt.y, t: performance.now() });
      this._startLaserLoop();
    }
  }

  _onPointerMove(e) {
    if (this.isPanning && e.pointerId === this.activePointerId) {
      const dx = e.clientX - this.panStart.x;
      const dy = e.clientY - this.panStart.y;
      this.viewport.scrollLeft = this.panStart.scrollLeft - dx;
      this.viewport.scrollTop = this.panStart.scrollTop - dy;
      return;
    }

    if (!this.isPointerDown || e.pointerId !== this.activePointerId) return;
    e.preventDefault();

    // Use coalesced events safely when available for 120Hz Apple Pencil ProMotion
    let rawEvents = [e];
    if (typeof e.getCoalescedEvents === 'function') {
      try {
        const coalesced = e.getCoalescedEvents();
        if (coalesced && coalesced.length > 0) {
          const valid = coalesced.filter(
            (ev) => Number.isFinite(ev.clientX) && Number.isFinite(ev.clientY) && (ev.clientX !== 0 || ev.clientY !== 0)
          );
          if (valid.length > 0) rawEvents = valid;
        }
      } catch (_) {}
    }
    const pts = rawEvents.map((ev) => this._getPageCoords(ev));
    const lastPt = pts[pts.length - 1];

    if ((this.tool === 'pen' || this.tool === 'highlighter') && this.activeStroke) {
      if (this.tool === 'highlighter' && this.highlighterStraightLine) {
        const start = this.activeStroke.points[0];
        // Snap nearly horizontal highlights cleanly like GoodNotes!
        const dy = Math.abs(lastPt.y - start.y);
        const dx = Math.abs(lastPt.x - start.x);
        const snappedY = dy < 16 && dx > 24 ? start.y : lastPt.y;
        this.activeStroke.points = [start, { x: lastPt.x, y: snappedY, pressure: 0.5 }];
      } else {
        this.activeStroke.points.push(...pts);
      }
      this._renderLiveStroke();
    } else if (this.tool === 'eraser') {
      for (const p of pts) this._eraseAt(p.x, p.y);
    } else if (this.tool === 'shapes' && this.activeShape) {
      this.activeShape.x2 = lastPt.x;
      this.activeShape.y2 = lastPt.y;
      this._renderLiveShape();
    } else if (this.tool === 'lasso') {
      if (this.isDraggingSelection && this.selection) {
        const dx = lastPt.x - this.dragLastPt.x;
        const dy = lastPt.y - this.dragLastPt.y;
        this.dragLastPt = lastPt;
        this._moveSelection(dx, dy);
      } else {
        this.lassoPath.push(lastPt);
        this._renderLassoPath();
      }
    } else if (this.tool === 'laser') {
      const now = performance.now();
      for (const p of pts) this.laserPoints.push({ x: p.x, y: p.y, t: now });
      this._startLaserLoop();
    }
  }

  _onPointerUp(e) {
    if (this.isPanning && e.pointerId === this.activePointerId) {
      this.isPanning = false;
      this.activePointerId = null;
      this.liveCanvas.style.cursor = 'grab';
      return;
    }

    if (!this.isPointerDown || e.pointerId !== this.activePointerId) return;
    this.isPointerDown = false;
    this.activePointerId = null;

    if ((this.tool === 'pen' || this.tool === 'highlighter') && this.activeStroke) {
      this._pushSnapshot();
      this.page.strokes.push(this.activeStroke);
      this.activeStroke = null;
      this.clearLiveCanvas();
      this.renderAll();
      this._notifyChange();
    } else if (this.tool === 'eraser') {
      if (this._eraseSnapshotTaken) {
        this._notifyChange();
      }
    } else if (this.tool === 'shapes' && this.activeShape) {
      const dist = Math.hypot(
        this.activeShape.x2 - this.activeShape.x1,
        this.activeShape.y2 - this.activeShape.y1
      );
      if (dist > 6) {
        this._pushSnapshot();
        this.page.shapes.push(this.activeShape);
        this.renderAll();
        this._notifyChange();
      }
      this.activeShape = null;
      this.clearLiveCanvas();
    } else if (this.tool === 'lasso') {
      if (this.isDraggingSelection) {
        this.isDraggingSelection = false;
        this._notifyChange();
      } else {
        this._finalizeLassoSelection();
      }
    }
  }

  // ---- Eraser ----
  _eraseAt(x, y) {
    const radius = Math.max(6, this.size * 0.85);
    const beforeStrokes = this.page.strokes.length;
    const beforeShapes = this.page.shapes.length;

    const remainingStrokes = this.page.strokes.filter((s) => {
      if (this.eraseHighlighterOnly && s.tool !== 'highlighter') return true;
      return !hitTestStroke(s, x, y, radius);
    });

    const remainingShapes = this.eraseHighlighterOnly
      ? this.page.shapes
      : this.page.shapes.filter((sh) => !hitTestShape(sh, x, y, radius));

    if (remainingStrokes.length !== beforeStrokes || remainingShapes.length !== beforeShapes) {
      if (!this._eraseSnapshotTaken) {
        this._pushSnapshot();
        this._eraseSnapshotTaken = true;
      }
      this.page.strokes = remainingStrokes;
      this.page.shapes = remainingShapes;
      this.renderAll();
    }
  }

  clearPage() {
    if (!this.page) return;
    this._pushSnapshot();
    this.page.strokes = [];
    this.page.shapes = [];
    this.page.texts = [];
    this.page.images = [];
    this.selection = null;
    this._hideLassoMenu();
    this.renderAll();
    this.renderOverlays();
    this._notifyChange();
  }

  // ---- Lasso Tool ----
  _renderLassoPath() {
    this.clearLiveCanvas();
    const ctx = this.liveCtx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    ctx.strokeStyle = '#007AFF';
    ctx.fillStyle = 'rgba(0, 122, 255, 0.08)';
    ctx.lineWidth = 1.8;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    this.lassoPath.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  _finalizeLassoSelection() {
    if (this.lassoPath.length < 3) {
      this.clearLiveCanvas();
      return;
    }

    const strokeIds = [];
    const shapeIds = [];
    const textIds = [];
    const imageIds = [];

    for (const s of this.page.strokes) {
      if (s.points.some((p) => pointInPolygon(p.x, p.y, this.lassoPath))) {
        strokeIds.push(s.id);
      }
    }
    for (const sh of this.page.shapes) {
      const cx = (sh.x1 + sh.x2) / 2;
      const cy = (sh.y1 + sh.y2) / 2;
      if (pointInPolygon(cx, cy, this.lassoPath) || pointInPolygon(sh.x1, sh.y1, this.lassoPath)) {
        shapeIds.push(sh.id);
      }
    }
    for (const t of this.page.texts) {
      if (pointInPolygon(t.x + 20, t.y + 12, this.lassoPath)) {
        textIds.push(t.id);
      }
    }
    for (const img of this.page.images) {
      if (pointInPolygon(img.x + img.width / 2, img.y + img.height / 2, this.lassoPath)) {
        imageIds.push(img.id);
      }
    }

    if (strokeIds.length + shapeIds.length + textIds.length + imageIds.length === 0) {
      this.selection = null;
      this._hideLassoMenu();
      this.clearLiveCanvas();
      return;
    }

    this.selection = {
      strokeIds,
      shapeIds,
      textIds,
      imageIds,
      bounds: this._computeSelectionBounds(strokeIds, shapeIds, textIds, imageIds),
    };
    this._renderSelectionBox();
    this._showLassoMenu();
  }

  _computeSelectionBounds(strokeIds, shapeIds, textIds, imageIds) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const expand = (b) => {
      minX = Math.min(minX, b.minX);
      minY = Math.min(minY, b.minY);
      maxX = Math.max(maxX, b.maxX);
      maxY = Math.max(maxY, b.maxY);
    };

    for (const s of this.page.strokes) {
      if (strokeIds.includes(s.id)) expand(getStrokeBounds(s));
    }
    for (const sh of this.page.shapes) {
      if (shapeIds.includes(sh.id)) expand(getShapeBounds(sh));
    }
    for (const t of this.page.texts) {
      if (textIds.includes(t.id)) {
        expand({ minX: t.x, minY: t.y, maxX: t.x + (t.width || 240), maxY: t.y + 44 });
      }
    }
    for (const img of this.page.images) {
      if (imageIds.includes(img.id)) {
        expand({ minX: img.x, minY: img.y, maxX: img.x + img.width, maxY: img.y + img.height });
      }
    }
    return { minX: minX - 8, minY: minY - 8, maxX: maxX + 8, maxY: maxY + 8 };
  }

  _renderSelectionBox() {
    this.clearLiveCanvas();
    if (!this.selection) return;
    const { minX, minY, maxX, maxY } = this.selection.bounds;
    const ctx = this.liveCtx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    ctx.strokeStyle = '#007AFF';
    ctx.fillStyle = 'rgba(0, 122, 255, 0.06)';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(minX, minY, maxX - minX, maxY - minY, 8);
    } else {
      ctx.rect(minX, minY, maxX - minX, maxY - minY);
    }
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  _pointInBounds(pt, b) {
    return pt.x >= b.minX && pt.x <= b.maxX && pt.y >= b.minY && pt.y <= b.maxY;
  }

  _moveSelection(dx, dy) {
    const sel = this.selection;
    for (const s of this.page.strokes) {
      if (sel.strokeIds.includes(s.id)) {
        for (const p of s.points) {
          p.x += dx;
          p.y += dy;
        }
      }
    }
    for (const sh of this.page.shapes) {
      if (sel.shapeIds.includes(sh.id)) {
        sh.x1 += dx;
        sh.y1 += dy;
        sh.x2 += dx;
        sh.y2 += dy;
      }
    }
    for (const t of this.page.texts) {
      if (sel.textIds.includes(t.id)) {
        t.x += dx;
        t.y += dy;
      }
    }
    for (const img of this.page.images) {
      if (sel.imageIds.includes(img.id)) {
        img.x += dx;
        img.y += dy;
      }
    }
    sel.bounds.minX += dx;
    sel.bounds.maxX += dx;
    sel.bounds.minY += dy;
    sel.bounds.maxY += dy;

    this.renderAll();
    this.renderOverlays();
    this._renderSelectionBox();
    this._updateLassoMenuPosition();
  }

  deleteSelection() {
    if (!this.selection || !this.page) return;
    this._pushSnapshot();
    const sel = this.selection;
    this.page.strokes = this.page.strokes.filter((s) => !sel.strokeIds.includes(s.id));
    this.page.shapes = this.page.shapes.filter((sh) => !sel.shapeIds.includes(sh.id));
    this.page.texts = this.page.texts.filter((t) => !sel.textIds.includes(t.id));
    this.page.images = this.page.images.filter((i) => !sel.imageIds.includes(i.id));
    this.selection = null;
    this._hideLassoMenu();
    this.clearLiveCanvas();
    this.renderAll();
    this.renderOverlays();
    this._notifyChange();
  }

  recolorSelection(newColor) {
    if (!this.selection || !this.page) return;
    this._pushSnapshot();
    const sel = this.selection;
    for (const s of this.page.strokes) {
      if (sel.strokeIds.includes(s.id)) s.color = newColor;
    }
    for (const sh of this.page.shapes) {
      if (sel.shapeIds.includes(sh.id)) sh.color = newColor;
    }
    for (const t of this.page.texts) {
      if (sel.textIds.includes(t.id)) t.color = newColor;
    }
    this.renderAll();
    this.renderOverlays();
    this._notifyChange();
  }

  duplicateSelection() {
    if (!this.selection || !this.page) return;
    this._pushSnapshot();
    const sel = this.selection;
    const offset = 24;
    const newStrokeIds = [];
    const newShapeIds = [];
    const newTextIds = [];

    for (const s of this.page.strokes) {
      if (sel.strokeIds.includes(s.id)) {
        const clone = JSON.parse(JSON.stringify(s));
        clone.id = generateId('str');
        clone.points.forEach((p) => {
          p.x += offset;
          p.y += offset;
        });
        this.page.strokes.push(clone);
        newStrokeIds.push(clone.id);
      }
    }
    for (const sh of this.page.shapes) {
      if (sel.shapeIds.includes(sh.id)) {
        const clone = { ...sh, id: generateId('shp'), x1: sh.x1 + offset, y1: sh.y1 + offset, x2: sh.x2 + offset, y2: sh.y2 + offset };
        this.page.shapes.push(clone);
        newShapeIds.push(clone.id);
      }
    }
    for (const t of this.page.texts) {
      if (sel.textIds.includes(t.id)) {
        const clone = { ...t, id: generateId('txt'), x: t.x + offset, y: t.y + offset };
        this.page.texts.push(clone);
        newTextIds.push(clone.id);
      }
    }

    this.selection = {
      strokeIds: newStrokeIds,
      shapeIds: newShapeIds,
      textIds: newTextIds,
      imageIds: [],
      bounds: this._computeSelectionBounds(newStrokeIds, newShapeIds, newTextIds, []),
    };
    this.renderAll();
    this.renderOverlays();
    this._renderSelectionBox();
    this._updateLassoMenuPosition();
    this._notifyChange();
  }

  _showLassoMenu() {
    if (!this.lassoMenu) return;
    this.lassoMenu.classList.remove('hidden');
    this._updateLassoMenuPosition();
  }

  _hideLassoMenu() {
    if (!this.lassoMenu) return;
    this.lassoMenu.classList.add('hidden');
  }

  _updateLassoMenuPosition() {
    if (!this.lassoMenu || !this.selection) return;
    const { minX, maxX, minY } = this.selection.bounds;
    const cx = ((minX + maxX) / 2) * this.zoom;
    const top = Math.max(8, minY * this.zoom - 48);
    this.lassoMenu.style.left = `${cx}px`;
    this.lassoMenu.style.top = `${top}px`;
  }

  // ---- Laser Pointer Animation ----
  _startLaserLoop() {
    if (this.laserRaf) return;
    const step = () => {
      const now = performance.now();
      this.clearLiveCanvas();
      const ctx = this.liveCtx;
      ctx.save();
      ctx.scale(this.dpr, this.dpr);
      this.laserPoints = drawLaserTrail(ctx, this.laserPoints, now);
      ctx.restore();

      if (this.laserPoints.length > 0) {
        this.laserRaf = requestAnimationFrame(step);
      } else {
        this.laserRaf = null;
      }
    };
    this.laserRaf = requestAnimationFrame(step);
  }

  // ---- Live Rendering ----
  clearLiveCanvas() {
    this.liveCtx.clearRect(0, 0, this.liveCanvas.width, this.liveCanvas.height);
  }

  _renderLiveStroke() {
    this.clearLiveCanvas();
    if (!this.activeStroke) return;
    const ctx = this.liveCtx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    drawStroke(ctx, this.activeStroke, this.page?.paperColor === 'dark');
    ctx.restore();
  }

  _renderLiveShape() {
    this.clearLiveCanvas();
    if (!this.activeShape) return;
    const ctx = this.liveCtx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    drawShape(ctx, this.activeShape);
    ctx.restore();
  }

  // ---- Static Full Page Render ----
  async renderAll() {
    if (!this.page) return;
    const ctx = this.staticCtx;
    const w = this.page.width || PAGE_WIDTH;
    const h = this.page.height || PAGE_HEIGHT;
    const isDark = this.page.paperColor === 'dark';

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // 1. Paper Template OR Imported PDF Background
    if (this.page.backgroundImage) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, w, h);
      const bgImg = await this._loadImage(this.page.backgroundImage);
      if (bgImg) {
        ctx.drawImage(bgImg, 0, 0, w, h);
      }
    } else {
      drawPaperTemplate(ctx, w, h, this.page.templateId, this.page.paperColor);
    }

    // 2. Highlighters first (so they sit cleanly behind ink strokes like GoodNotes)
    for (const stroke of this.page.strokes) {
      if (stroke.tool === 'highlighter') drawStroke(ctx, stroke, isDark);
    }

    // 3. Shapes
    for (const shape of this.page.shapes) {
      drawShape(ctx, shape);
    }

    // 4. Pen strokes
    for (const stroke of this.page.strokes) {
      if (stroke.tool !== 'highlighter') drawStroke(ctx, stroke, isDark);
    }

    ctx.restore();
  }

  _loadImage(src) {
    if (this.imageCache.has(src)) {
      return Promise.resolve(this.imageCache.get(src));
    }
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        this.imageCache.set(src, img);
        resolve(img);
      };
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  // ---- Text Boxes & Inserted Images Overlay ----
  _createTextBoxAt(x, y) {
    this._pushSnapshot();
    const box = {
      id: generateId('txt'),
      x: Math.max(20, Math.min((this.page.width || PAGE_WIDTH) - 220, x)),
      y: Math.max(20, y - 10),
      width: 320,
      text: '',
      fontSize: 18,
      color: this.page.paperColor === 'dark' ? '#F5F5F7' : this.color,
      bold: false,
    };
    this.page.texts.push(box);
    this.activeTextId = box.id;
    this.renderOverlays();
    this._notifyChange();

    // Focus newly created textarea
    requestAnimationFrame(() => {
      const el = this.overlayLayer.querySelector(`[data-text-id="${box.id}"] .text-box-input`);
      if (el) el.focus();
    });
  }

  addImageToPage(dataUrl, naturalWidth, naturalHeight) {
    if (!this.page) return;
    this._pushSnapshot();
    const maxW = 360;
    const scale = Math.min(1, maxW / (naturalWidth || 360));
    const width = Math.round((naturalWidth || 300) * scale);
    const height = Math.round((naturalHeight || 220) * scale);
    const imgObj = {
      id: generateId('img'),
      src: dataUrl,
      x: Math.round(((this.page.width || PAGE_WIDTH) - width) / 2),
      y: 160,
      width,
      height,
    };
    this.page.images.push(imgObj);
    this.renderOverlays();
    this._notifyChange();
  }

  renderOverlays() {
    if (!this.page) return;
    this.overlayLayer.innerHTML = '';

    // 1. Inserted Images
    for (const imgObj of this.page.images) {
      const wrap = document.createElement('div');
      wrap.className = 'page-image-item';
      wrap.style.left = `${imgObj.x}px`;
      wrap.style.top = `${imgObj.y}px`;
      wrap.style.width = `${imgObj.width}px`;
      wrap.style.height = `${imgObj.height}px`;

      const imgEl = document.createElement('img');
      imgEl.src = imgObj.src;
      imgEl.draggable = false;
      wrap.appendChild(imgEl);

      // Delete button
      const delBtn = document.createElement('button');
      delBtn.className = 'overlay-del-btn';
      delBtn.title = 'ลบรูปภาพ';
      delBtn.textContent = '×';
      delBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this._pushSnapshot();
        this.page.images = this.page.images.filter((i) => i.id !== imgObj.id);
        this.renderOverlays();
        this._notifyChange();
      });
      wrap.appendChild(delBtn);

      // Resize handle
      const resizeHandle = document.createElement('div');
      resizeHandle.className = 'overlay-resize-handle';
      resizeHandle.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        e.preventDefault();
        this._pushSnapshot();
        const startX = e.clientX;
        const startW = imgObj.width;
        const aspect = imgObj.height / imgObj.width;
        const onMove = (ev) => {
          const nw = Math.max(60, startW + (ev.clientX - startX) / this.zoom);
          imgObj.width = Math.round(nw);
          imgObj.height = Math.round(nw * aspect);
          wrap.style.width = `${imgObj.width}px`;
          wrap.style.height = `${imgObj.height}px`;
        };
        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          this._notifyChange();
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      });
      wrap.appendChild(resizeHandle);

      // Drag image
      wrap.addEventListener('pointerdown', (e) => {
        if (e.target === delBtn || e.target === resizeHandle) return;
        e.stopPropagation();
        e.preventDefault();
        this._pushSnapshot();
        const startX = e.clientX;
        const startY = e.clientY;
        const origX = imgObj.x;
        const origY = imgObj.y;
        const onMove = (ev) => {
          imgObj.x = Math.round(origX + (ev.clientX - startX) / this.zoom);
          imgObj.y = Math.round(origY + (ev.clientY - startY) / this.zoom);
          wrap.style.left = `${imgObj.x}px`;
          wrap.style.top = `${imgObj.y}px`;
        };
        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          this._notifyChange();
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      });

      this.overlayLayer.appendChild(wrap);
    }

    // 2. Text Boxes
    for (const txt of this.page.texts) {
      const box = document.createElement('div');
      box.className = 'page-text-box';
      box.dataset.textId = txt.id;
      box.style.left = `${txt.x}px`;
      box.style.top = `${txt.y}px`;
      box.style.width = `${txt.width || 320}px`;

      // Drag handle + mini toolbar shown on hover/focus in text mode
      const controls = document.createElement('div');
      controls.className = 'text-box-controls';
      controls.innerHTML = `
        <span class="tb-drag" title="ลากย้าย">⠿</span>
        <button type="button" class="tb-btn" data-act="smaller" title="ลดขนาดอักษร">A-</button>
        <button type="button" class="tb-btn" data-act="bigger" title="เพิ่มขนาดอักษร">A+</button>
        <button type="button" class="tb-btn ${txt.bold ? 'active' : ''}" data-act="bold" title="ตัวหนา"><b>B</b></button>
        <button type="button" class="tb-btn tb-del" data-act="delete" title="ลบข้อความ">×</button>
      `;

      const input = document.createElement('div');
      input.className = 'text-box-input';
      input.contentEditable = 'true';
      input.spellcheck = false;
      input.dataset.placeholder = 'พิมพ์ข้อความ...';
      input.textContent = txt.text;
      input.style.fontSize = `${txt.fontSize || 16}px`;
      input.style.color = txt.color || '#1C1C1E';
      input.style.fontWeight = txt.bold ? '700' : '400';

      input.addEventListener('input', () => {
        txt.text = input.innerText;
        this._notifyChange();
      });

      input.addEventListener('blur', () => {
        if (!txt.text.trim()) {
          this.page.texts = this.page.texts.filter((t) => t.id !== txt.id);
          this.renderOverlays();
          this._notifyChange();
        }
      });

      controls.addEventListener('pointerdown', (e) => {
        const dragEl = e.target.closest('.tb-drag');
        if (dragEl) {
          e.stopPropagation();
          e.preventDefault();
          this._pushSnapshot();
          const startX = e.clientX;
          const startY = e.clientY;
          const origX = txt.x;
          const origY = txt.y;
          const onMove = (ev) => {
            txt.x = Math.round(origX + (ev.clientX - startX) / this.zoom);
            txt.y = Math.round(origY + (ev.clientY - startY) / this.zoom);
            box.style.left = `${txt.x}px`;
            box.style.top = `${txt.y}px`;
          };
          const onUp = () => {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
            this._notifyChange();
          };
          window.addEventListener('pointermove', onMove);
          window.addEventListener('pointerup', onUp);
        }
      });

      controls.addEventListener('click', (e) => {
        const btn = e.target.closest('.tb-btn');
        if (!btn) return;
        e.stopPropagation();
        const act = btn.dataset.act;
        this._pushSnapshot();
        if (act === 'smaller') txt.fontSize = Math.max(11, (txt.fontSize || 16) - 2);
        if (act === 'bigger') txt.fontSize = Math.min(48, (txt.fontSize || 16) + 2);
        if (act === 'bold') txt.bold = !txt.bold;
        if (act === 'delete') {
          this.page.texts = this.page.texts.filter((t) => t.id !== txt.id);
        }
        this.renderOverlays();
        this._notifyChange();
      });

      box.appendChild(controls);
      box.appendChild(input);
      this.overlayLayer.appendChild(box);
    }
  }
}

function hexToRgba(hex, alpha) {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(0, 122, 255, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
