const LINE_LENGTH = 105;
const TOP = 760;
const BOTTOM = 48;

// shortcut: the built-in PDF fonts cover Latin text only, embed a font when Arabic exports are needed.
function escapePdfText(value) {
  return String(value ?? '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function wrap(text) {
  return text.match(new RegExp(`.{1,${LINE_LENGTH}}`, 'g')) ?? [' '];
}

export function buildReportPdfBuffer({ title, subtitle, summaryLines = [], columns = [], rows = [] }) {
  const lines = [
    { text: title, size: 16, bold: true },
    { text: subtitle, size: 10 },
    { text: ' ', size: 8 },
    ...summaryLines.map((text) => ({ text, size: 10 })),
    { text: ' ', size: 8 },
  ];
  if (columns.length) {
    lines.push(...wrap(columns.join(' | ')).map((text) => ({ text, size: 9, bold: true })));
    lines.push({ text: '-'.repeat(85), size: 9 });
    for (const row of rows) {
      lines.push(...wrap(columns.map((col) => String(row[col] ?? '')).join(' | ')).map((text) => ({ text, size: 8.5 })));
    }
  }

  const pages = [''];
  let y = TOP;
  for (const line of lines) {
    if (y < BOTTOM) {
      pages.push('');
      y = TOP;
    }
    pages[pages.length - 1] += `${line.bold ? '/F2' : '/F1'} ${line.size} Tf\n1 0 0 1 44 ${y} Tm\n(${escapePdfText(line.text)}) Tj\n`;
    y -= line.size + 6;
  }

  // Objects 1-4 are shared; each page then adds a page object and its content.
  const pageId = (index) => 5 + index * 2;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages.map((_, index) => `${pageId(index)} 0 R`).join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>',
    ...pages.flatMap((content, index) => {
      const stream = `BT\n${content}ET\n`;
      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${pageId(index) + 1} 0 R /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> >>`,
        `<< /Length ${stream.length} >>\nstream\n${stream}endstream`,
      ];
    }),
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((body, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
    return offset;
  });
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}
