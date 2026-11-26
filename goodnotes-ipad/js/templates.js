// Paper & Notebook Cover Templates for NoteStudio

export const COVER_TEMPLATES = [
  {
    id: 'classic-navy',
    name: 'Classic Navy',
    bg: 'linear-gradient(145deg, #1E3A5F 0%, #0F2340 100%)',
    spine: '#0A192F',
    accent: '#60A5FA',
    textColor: '#FFFFFF',
    pattern: 'lines',
  },
  {
    id: 'sage-linen',
    name: 'Sage Linen',
    bg: 'linear-gradient(145deg, #8DA399 0%, #6B8378 100%)',
    spine: '#556B61',
    accent: '#E2ECE7',
    textColor: '#FFFFFF',
    pattern: 'minimal',
  },
  {
    id: 'warm-terracotta',
    name: 'Terracotta',
    bg: 'linear-gradient(145deg, #D97757 0%, #B85638 100%)',
    spine: '#964228',
    accent: '#FDE8E0',
    textColor: '#FFFFFF',
    pattern: 'arch',
  },
  {
    id: 'kraft-minimal',
    name: 'Kraft Paper',
    bg: 'linear-gradient(145deg, #D4B48C 0%, #BFA077 100%)',
    spine: '#9C7E57',
    accent: '#4A3822',
    textColor: '#3B2B18',
    pattern: 'band',
  },
  {
    id: 'cream-studio',
    name: 'Ivory Studio',
    bg: 'linear-gradient(145deg, #FBF8F1 0%, #EFE9DC 100%)',
    spine: '#DDD4C3',
    accent: '#007AFF',
    textColor: '#1C1C1E',
    pattern: 'grid',
  },
  {
    id: 'charcoal-pro',
    name: 'Charcoal Pro',
    bg: 'linear-gradient(145deg, #2C2C2E 0%, #1C1C1E 100%)',
    spine: '#111113',
    accent: '#FF9F0A',
    textColor: '#FFFFFF',
    pattern: 'minimal',
  },
  {
    id: 'lavender-mist',
    name: 'Lavender Mist',
    bg: 'linear-gradient(145deg, #A78BFA 0%, #7C3AED 100%)',
    spine: '#5B21B6',
    accent: '#EDE9FE',
    textColor: '#FFFFFF',
    pattern: 'dots',
  },
  {
    id: 'sky-pastel',
    name: 'Sky Pastel',
    bg: 'linear-gradient(145deg, #60A5FA 0%, #2563EB 100%)',
    spine: '#1D4ED8',
    accent: '#DBEAFE',
    textColor: '#FFFFFF',
    pattern: 'arch',
  },
  {
    id: 'rose-blush',
    name: 'Rose Blush',
    bg: 'linear-gradient(145deg, #F472B6 0%, #DB2777 100%)',
    spine: '#9D174D',
    accent: '#FCE7F3',
    textColor: '#FFFFFF',
    pattern: 'band',
  },
  {
    id: 'emerald-study',
    name: 'Emerald Study',
    bg: 'linear-gradient(145deg, #34D399 0%, #059669 100%)',
    spine: '#047857',
    accent: '#D1FAE5',
    textColor: '#FFFFFF',
    pattern: 'lines',
  },
];

export const PAPER_COLORS = [
  { id: 'white', name: 'ขาวบริสุทธิ์', bg: '#FFFFFF', line: '#D5DCE6', margin: '#F2A3A3', text: '#64748B' },
  { id: 'cream', name: 'ครีมถนอมสายตา', bg: '#FDFBF3', line: '#E2DAC6', margin: '#E8A598', text: '#7A6F5D' },
  { id: 'dark', name: 'กระดาษดำ (Dark)', bg: '#1E1E22', line: '#34343C', margin: '#5A3A3A', text: '#8E8E98' },
];

export const PAPER_TEMPLATES = [
  { id: 'ruled', name: 'มีเส้น (มาตรฐาน)', icon: 'ruled' },
  { id: 'ruled-wide', name: 'มีเส้น (กว้าง)', icon: 'ruled-wide' },
  { id: 'grid', name: 'ตาราง (Grid)', icon: 'grid' },
  { id: 'dotted', name: 'จุด (Dotted)', icon: 'dotted' },
  { id: 'blank', name: 'กระดาษเปล่า', icon: 'blank' },
  { id: 'cornell', name: 'Cornell Notes', icon: 'cornell' },
  { id: 'planner', name: 'Weekly Planner', icon: 'planner' },
  { id: 'music', name: 'บรรทัด 5 เส้น', icon: 'music' },
];

export const PAGE_WIDTH = 794; // A4 width @ 96dpi
export const PAGE_HEIGHT = 1123; // A4 height @ 96dpi

export function getCoverById(id) {
  return COVER_TEMPLATES.find((c) => c.id === id) || COVER_TEMPLATES[0];
}

export function getPaperColorById(id) {
  return PAPER_COLORS.find((p) => p.id === id) || PAPER_COLORS[1];
}

/**
 * Draws the selected paper template cleanly onto a Canvas 2D context
 */
export function drawPaperTemplate(ctx, width, height, templateId, paperColorId = 'cream') {
  const palette = getPaperColorById(paperColorId);

  ctx.save();
  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = palette.line;
  ctx.fillStyle = palette.line;
  ctx.lineWidth = 1;

  if (templateId === 'blank') {
    ctx.restore();
    return;
  }

  if (templateId === 'ruled' || templateId === 'ruled-wide') {
    const spacing = templateId === 'ruled-wide' ? 38 : 28;
    const topMargin = 88;
    const bottomMargin = height - 48;

    // Header double line
    ctx.beginPath();
    ctx.strokeStyle = palette.line;
    ctx.lineWidth = 1.25;
    ctx.moveTo(40, topMargin - 16);
    ctx.lineTo(width - 40, topMargin - 16);
    ctx.stroke();

    // Horizontal lines
    ctx.beginPath();
    ctx.lineWidth = 1;
    for (let y = topMargin; y <= bottomMargin; y += spacing) {
      ctx.moveTo(40, y + 0.5);
      ctx.lineTo(width - 40, y + 0.5);
    }
    ctx.stroke();

    // Left vertical margin line (classic GoodNotes notebook feel)
    ctx.beginPath();
    ctx.strokeStyle = palette.margin;
    ctx.lineWidth = 1.2;
    ctx.moveTo(96.5, 36);
    ctx.lineTo(96.5, height - 36);
    ctx.stroke();
  } else if (templateId === 'grid') {
    const step = 26;
    const padX = 28;
    const padY = 28;
    ctx.beginPath();
    ctx.lineWidth = 0.85;
    for (let x = padX; x <= width - padX; x += step) {
      ctx.moveTo(x + 0.5, padY);
      ctx.lineTo(x + 0.5, height - padY);
    }
    for (let y = padY; y <= height - padY; y += step) {
      ctx.moveTo(padX, y + 0.5);
      ctx.lineTo(width - padX, y + 0.5);
    }
    ctx.stroke();
  } else if (templateId === 'dotted') {
    const step = 28;
    const padX = 42;
    const padY = 44;
    ctx.fillStyle = palette.line;
    for (let x = padX; x <= width - padX; x += step) {
      for (let y = padY; y <= height - padY; y += step) {
        ctx.beginPath();
        ctx.arc(x, y, 1.45, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (templateId === 'cornell') {
    const headerY = 104;
    const cueX = 228;
    const summaryY = height - 186;

    // Ruled lines inside notes area
    ctx.beginPath();
    ctx.lineWidth = 0.9;
    for (let y = headerY + 30; y < summaryY - 12; y += 28) {
      ctx.moveTo(cueX + 12, y + 0.5);
      ctx.lineTo(width - 40, y + 0.5);
    }
    for (let y = summaryY + 38; y < height - 36; y += 28) {
      ctx.moveTo(40, y + 0.5);
      ctx.lineTo(width - 40, y + 0.5);
    }
    ctx.stroke();

    // Structural dividers
    ctx.beginPath();
    ctx.strokeStyle = palette.margin;
    ctx.lineWidth = 1.6;
    // Header line
    ctx.moveTo(40, headerY);
    ctx.lineTo(width - 40, headerY);
    // Cue vertical line
    ctx.moveTo(cueX, headerY);
    ctx.lineTo(cueX, summaryY);
    // Summary line
    ctx.moveTo(40, summaryY);
    ctx.lineTo(width - 40, summaryY);
    ctx.stroke();

    // Section labels
    ctx.fillStyle = palette.text;
    ctx.font = '600 11px Inter, "Noto Sans Thai", sans-serif';
    ctx.fillText('TOPIC / DATE', 44, 54);
    ctx.fillText('CUES & KEYWORDS', 44, headerY + 20);
    ctx.fillText('NOTES', cueX + 14, headerY + 20);
    ctx.fillText('SUMMARY', 44, summaryY + 20);
  } else if (templateId === 'planner') {
    const days = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY', 'NOTES & GOALS'];
    const margin = 36;
    const headerH = 74;
    const cols = 2;
    const rows = 4;
    const gap = 14;
    const cellW = (width - margin * 2 - gap) / cols;
    const cellH = (height - margin - headerH - gap * (rows - 1) - 24) / rows;

    ctx.fillStyle = palette.text;
    ctx.font = '700 16px Inter, "Noto Sans Thai", sans-serif';
    ctx.fillText('WEEKLY PLANNER', margin, 52);

    ctx.strokeStyle = palette.line;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(width - 240, 52);
    ctx.lineTo(width - margin, 52);
    ctx.stroke();

    days.forEach((day, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = margin + col * (cellW + gap);
      const y = headerH + row * (cellH + gap);

      // Rounded card box
      ctx.strokeStyle = palette.line;
      ctx.lineWidth = 1.2;
      roundRect(ctx, x, y, cellW, cellH, 10);
      ctx.stroke();

      // Header bar
      ctx.beginPath();
      ctx.moveTo(x, y + 30);
      ctx.lineTo(x + cellW, y + 30);
      ctx.stroke();

      ctx.fillStyle = idx === 7 ? palette.margin : palette.text;
      ctx.font = '700 11px Inter, "Noto Sans Thai", sans-serif';
      ctx.fillText(day, x + 12, y + 19);

      // Subtle inner lines
      ctx.beginPath();
      ctx.lineWidth = 0.7;
      for (let ly = y + 56; ly < y + cellH - 12; ly += 26) {
        ctx.moveTo(x + 10, ly + 0.5);
        ctx.lineTo(x + cellW - 10, ly + 0.5);
      }
      ctx.stroke();
    });
  } else if (templateId === 'music') {
    const startY = 96;
    const staffGap = 104;
    const lineGap = 10;
    ctx.strokeStyle = palette.line;
    ctx.lineWidth = 1.1;
    for (let s = 0; s < 9; s++) {
      const sy = startY + s * staffGap;
      ctx.beginPath();
      for (let l = 0; l < 5; l++) {
        const y = sy + l * lineGap + 0.5;
        ctx.moveTo(48, y);
        ctx.lineTo(width - 48, y);
      }
      // Left & right barlines
      ctx.moveTo(48, sy);
      ctx.lineTo(48, sy + 4 * lineGap);
      ctx.moveTo(width - 48, sy);
      ctx.lineTo(width - 48, sy + 4 * lineGap);
      ctx.stroke();
    }
  }

  ctx.restore();
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
