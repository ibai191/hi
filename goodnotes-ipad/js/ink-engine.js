// Pressure-sensitive Vector Ink, Shapes, Hit-Testing, and Laser Engine for NoteStudio

/**
 * Renders a single stroke onto a 2D canvas context
 */
export function drawStroke(ctx, stroke, isDarkPaper = false) {
  const pts = stroke.points;
  if (!pts || pts.length === 0) return;

  ctx.save();

  if (stroke.tool === 'highlighter') {
    ctx.globalAlpha = stroke.opacity ?? 0.42;
    ctx.globalCompositeOperation = isDarkPaper ? 'screen' : 'multiply';
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = stroke.size;
    ctx.lineCap = stroke.straight ? 'butt' : 'round';
    ctx.lineJoin = 'round';
    if (pts.length === 1) {
      ctx.fillStyle = stroke.color;
      ctx.beginPath();
      ctx.arc(pts[0].x, pts[0].y, Math.max(2, stroke.size * 0.5), 0, Math.PI * 2);
      ctx.fill();
    } else {
      drawSmoothPolyline(ctx, pts);
    }
    ctx.restore();
    return;
  }

  // Pen types: ball, fountain, brush
  ctx.globalAlpha = stroke.opacity ?? 1;
  ctx.fillStyle = stroke.color;
  ctx.strokeStyle = stroke.color;

  if (pts.length === 1) {
    ctx.beginPath();
    ctx.arc(pts[0].x, pts[0].y, Math.max(1, stroke.size * 0.5), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  if (stroke.penType === 'ball') {
    ctx.lineWidth = stroke.size;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    drawSmoothPolyline(ctx, pts);
    ctx.restore();
    return;
  }

  // Variable-width pressure-sensitive polygon outline for Fountain & Brush pens
  const outline = buildVariableWidthOutline(pts, stroke.size, stroke.penType);
  if (outline.length > 2) {
    ctx.beginPath();
    ctx.moveTo(outline[0].x, outline[0].y);
    for (let i = 1; i < outline.length; i++) {
      const p0 = outline[i - 1];
      const p1 = outline[i];
      const mx = (p0.x + p1.x) * 0.5;
      const my = (p0.y + p1.y) * 0.5;
      ctx.quadraticCurveTo(p0.x, p0.y, mx, my);
    }
    ctx.closePath();
    ctx.fill();
  } else {
    // Fallback for ultra-short strokes / dots / Thai tone marks
    ctx.lineWidth = stroke.size;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    drawSmoothPolyline(ctx, pts);
  }
  ctx.restore();
}

function drawSmoothPolyline(ctx, pts) {
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  if (pts.length === 2) {
    ctx.lineTo(pts[1].x, pts[1].y);
  } else {
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i].x + pts[i + 1].x) * 0.5;
      const my = (pts[i].y + pts[i + 1].y) * 0.5;
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last.x, last.y);
  }
  ctx.stroke();
}

/**
 * Generates left & right ribbon polygon around a stroke path with pressure & velocity thinning
 */
function buildVariableWidthOutline(rawPts, baseSize, penType) {
  const thinning = penType === 'brush' ? 0.72 : 0.48;
  const smoothing = 0.45;
  const pts = [];

  // Initialize prev WITH numeric .p (pressure) to prevent NaN propagation
  const first = rawPts[0];
  if (!first || !Number.isFinite(first.x) || !Number.isFinite(first.y)) return [];
  let prev = { x: first.x, y: first.y, p: clampPressure(first.pressure) };
  pts.push(prev);

  for (let i = 1; i < rawPts.length; i++) {
    const curr = rawPts[i];
    if (!curr || !Number.isFinite(curr.x) || !Number.isFinite(curr.y)) continue;
    const dx = curr.x - prev.x;
    const dy = curr.y - prev.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 0.75 && i < rawPts.length - 1) continue;

    const x = prev.x + dx * (1 - smoothing * 0.5);
    const y = prev.y + dy * (1 - smoothing * 0.5);
    // Simulate subtle velocity pressure if hardware pressure is flat (0.5)
    let p = clampPressure(curr.pressure);
    if (Math.abs(p - 0.5) < 0.01) {
      const velFactor = Math.max(0.22, Math.min(0.95, 1 - dist / 42));
      p = prev.p * 0.65 + velFactor * 0.35;
    } else {
      p = prev.p * 0.4 + p * 0.6;
    }
    prev = { x, y, p: clampPressure(p) };
    pts.push(prev);
  }

  if (pts.length < 2) return [];

  const left = [];
  const right = [];
  const total = pts.length;

  for (let i = 0; i < total; i++) {
    const curr = pts[i];
    const next = pts[Math.min(i + 1, total - 1)];
    const prevPt = pts[Math.max(i - 1, 0)];

    let tx = next.x - prevPt.x;
    let ty = next.y - prevPt.y;
    const len = Math.hypot(tx, ty) || 1;
    tx /= len;
    ty /= len;

    // Perpendicular normal
    const nx = -ty;
    const ny = tx;

    // Taper at ends for natural pen lift
    let taper = 1;
    if (i < 3) taper = 0.55 + (i / 3) * 0.45;
    if (i > total - 4) taper = Math.min(taper, 0.4 + ((total - 1 - i) / 3) * 0.6);

    const rawRadius = baseSize * 0.5 * (1 - thinning + thinning * curr.p * 1.45) * taper;
    const radius = Number.isFinite(rawRadius) ? Math.max(0.65, rawRadius) : Math.max(1, baseSize * 0.5);

    left.push({ x: curr.x + nx * radius, y: curr.y + ny * radius });
    right.push({ x: curr.x - nx * radius, y: curr.y - ny * radius });
  }

  // Round start & end caps
  const startCap = buildCap(pts[0], right[0], left[0]);
  const endCap = buildCap(pts[total - 1], left[total - 1], right[total - 1]);

  return [...startCap, ...left, ...endCap, ...right.reverse()];
}

function buildCap(center, fromPt, toPt) {
  const r = Math.hypot(fromPt.x - center.x, fromPt.y - center.y);
  if (r < 0.8) return [center];
  const a1 = Math.atan2(fromPt.y - center.y, fromPt.x - center.x);
  const a2 = Math.atan2(toPt.y - center.y, toPt.x - center.x);
  let diff = a2 - a1;
  while (diff < -Math.PI) diff += Math.PI * 2;
  while (diff > Math.PI) diff -= Math.PI * 2;
  const steps = 4;
  const cap = [];
  for (let i = 1; i < steps; i++) {
    const a = a1 + (diff * i) / steps;
    cap.push({ x: center.x + Math.cos(a) * r, y: center.y + Math.sin(a) * r });
  }
  return cap;
}

function clampPressure(p) {
  if (typeof p !== 'number' || Number.isNaN(p) || p <= 0) return 0.5;
  return Math.max(0.1, Math.min(1, p));
}

/**
 * Renders geometric shapes (line, arrow, rect, ellipse, triangle)
 */
export function drawShape(ctx, shape) {
  ctx.save();
  ctx.strokeStyle = shape.color;
  ctx.lineWidth = shape.size || 2.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const { x1, y1, x2, y2, shapeType, fillColor } = shape;
  const x = Math.min(x1, x2);
  const y = Math.min(y1, y2);
  const w = Math.abs(x2 - x1);
  const h = Math.abs(y2 - y1);

  ctx.beginPath();
  if (shapeType === 'line') {
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  } else if (shapeType === 'arrow') {
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    const angle = Math.atan2(y2 - y1, x2 - x1);
    const headLen = Math.max(12, (shape.size || 2.5) * 4.5);
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - headLen * Math.cos(angle - Math.PI / 6), y2 - headLen * Math.sin(angle - Math.PI / 6));
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - headLen * Math.cos(angle + Math.PI / 6), y2 - headLen * Math.sin(angle + Math.PI / 6));
    ctx.stroke();
  } else if (shapeType === 'rect') {
    ctx.rect(x, y, w, h);
    if (fillColor && fillColor !== 'transparent') {
      ctx.fillStyle = fillColor;
      ctx.fill();
    }
    ctx.stroke();
  } else if (shapeType === 'ellipse') {
    ctx.ellipse(x + w / 2, y + h / 2, Math.max(1, w / 2), Math.max(1, h / 2), 0, 0, Math.PI * 2);
    if (fillColor && fillColor !== 'transparent') {
      ctx.fillStyle = fillColor;
      ctx.fill();
    }
    ctx.stroke();
  } else if (shapeType === 'triangle') {
    ctx.moveTo(x + w / 2, y);
    ctx.lineTo(x + w, y + h);
    ctx.lineTo(x, y + h);
    ctx.closePath();
    if (fillColor && fillColor !== 'transparent') {
      ctx.fillStyle = fillColor;
      ctx.fill();
    }
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Renders text box directly onto a Canvas 2D context (for export & static previews)
 */
export function drawTextBoxOnCanvas(ctx, txt) {
  ctx.save();
  const fontSize = txt.fontSize || 16;
  const lineHeight = fontSize * 1.48;
  ctx.font = `${txt.bold ? '700 ' : '400 '}${fontSize}px "Noto Sans Thai", Inter, sans-serif`;
  ctx.fillStyle = txt.color || '#1C1C1E';
  ctx.textBaseline = 'top';

  const maxWidth = txt.width || 480;
  const paragraphs = (txt.text || '').split('\n');
  let cursorY = txt.y;

  for (const para of paragraphs) {
    if (!para) {
      cursorY += lineHeight;
      continue;
    }
    // Wrap text nicely supporting Thai & English
    let line = '';
    for (const ch of para) {
      const testLine = line + ch;
      if (ctx.measureText(testLine).width > maxWidth && line.length > 0) {
        ctx.fillText(line, txt.x, cursorY);
        line = ch;
        cursorY += lineHeight;
      } else {
        line = testLine;
      }
    }
    if (line) {
      ctx.fillText(line, txt.x, cursorY);
      cursorY += lineHeight;
    }
  }
  ctx.restore();
}

/**
 * Distance from point (px, py) to line segment (ax, ay)-(bx, by)
 */
export function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - ax, py - ay);
  let t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function hitTestStroke(stroke, x, y, eraserRadius = 14) {
  const pts = stroke.points;
  if (!pts || pts.length === 0) return false;
  const threshold = eraserRadius + (stroke.size || 3) * 0.55;
  if (pts.length === 1) {
    return Math.hypot(x - pts[0].x, y - pts[0].y) <= threshold;
  }
  for (let i = 0; i < pts.length - 1; i++) {
    if (distToSegment(x, y, pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y) <= threshold) {
      return true;
    }
  }
  return false;
}

export function hitTestShape(shape, x, y, eraserRadius = 14) {
  const { x1, y1, x2, y2, shapeType } = shape;
  const t = eraserRadius + (shape.size || 2.5);
  if (shapeType === 'line' || shapeType === 'arrow') {
    return distToSegment(x, y, x1, y1, x2, y2) <= t;
  }
  const minX = Math.min(x1, x2);
  const maxX = Math.max(x1, x2);
  const minY = Math.min(y1, y2);
  const maxY = Math.max(y1, y2);
  // Check edges of bounding box
  const onTop = distToSegment(x, y, minX, minY, maxX, minY) <= t;
  const onBot = distToSegment(x, y, minX, maxY, maxX, maxY) <= t;
  const onLeft = distToSegment(x, y, minX, minY, minX, maxY) <= t;
  const onRight = distToSegment(x, y, maxX, minY, maxX, maxY) <= t;
  return onTop || onBot || onLeft || onRight;
}

/**
 * Ray-casting point in polygon for Lasso selection
 */
export function pointInPolygon(x, y, poly) {
  if (!poly || poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y;
    const xj = poly[j].x, yj = poly[j].y;
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function getStrokeBounds(stroke) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of stroke.points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const pad = (stroke.size || 4) * 0.6;
  return { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
}

export function getShapeBounds(shape) {
  return {
    minX: Math.min(shape.x1, shape.x2) - 4,
    minY: Math.min(shape.y1, shape.y2) - 4,
    maxX: Math.max(shape.x1, shape.x2) + 4,
    maxY: Math.max(shape.y1, shape.y2) + 4,
  };
}

/**
 * Renders disappearing laser pointer trail
 */
export function drawLaserTrail(ctx, points, now) {
  const maxAge = 1100; // ms
  const active = points.filter((p) => now - p.t < maxAge);
  if (active.length < 2) return active;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (let i = 1; i < active.length; i++) {
    const p0 = active[i - 1];
    const p1 = active[i];
    const age = now - p1.t;
    const alpha = Math.max(0, 1 - age / maxAge);

    // Outer neon glow
    ctx.beginPath();
    ctx.strokeStyle = `rgba(255, 45, 85, ${alpha * 0.45})`;
    ctx.lineWidth = 14 * alpha + 2;
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.stroke();

    // Inner white-hot core
    ctx.beginPath();
    ctx.strokeStyle = `rgba(255, 255, 255, ${alpha * 0.95})`;
    ctx.lineWidth = 4.5 * alpha + 1;
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.stroke();
  }

  // Glowing tip dot
  const tip = active[active.length - 1];
  const tipAlpha = Math.max(0, 1 - (now - tip.t) / maxAge);
  ctx.beginPath();
  ctx.fillStyle = `rgba(255, 45, 85, ${tipAlpha})`;
  ctx.shadowColor = '#FF2D55';
  ctx.shadowBlur = 14;
  ctx.arc(tip.x, tip.y, 6, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
  return active;
}
