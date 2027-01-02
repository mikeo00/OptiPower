const PAGE = { width: 842, height: 595, margin: 36 };
const WIDTH = PAGE.width - PAGE.margin * 2;
const PADDING = 5;
// Helvetica character widths for codes 32 to 126, in thousandths of the font size.
const WIDTHS = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const GREEN = '0.14 0.31 0.22';
const DARK = '0.13 0.21 0.16';
const GREY = '0.42 0.48 0.44';

// shortcut: the built-in PDF fonts cover Latin text only, embed a font when Arabic exports are needed.
const plain = (value) => String(value ?? '').replace(/[–—]/g, '-').replace(/[^\x20-\x7E]/g, ' ');
const escape = (text) => text.replace(/[\\()]/g, '\\$&');
// Bold letters are a little wider.
const textWidth = (text, size, bold = false) => [...text].reduce((sum, char) => sum + WIDTHS[char.charCodeAt(0) - 32], 0) * size / 1000 * (bold ? 1.08 : 1);

function wrap(text, width, size, bold) {
  const lines = [];
  let line = '';
  for (const word of text.split(' ')) {
    let rest = word;
    if (line && textWidth(`${line} ${rest}`, size, bold) <= width) { line += ` ${rest}`; continue; }
    if (line) lines.push(line);
    // A word wider than the column is cut, so it never runs into the next column.
    while (rest.length > 1 && textWidth(rest, size, bold) > width) {
      let end = rest.length - 1;
      while (end > 1 && textWidth(rest.slice(0, end), size, bold) > width) end -= 1;
      lines.push(rest.slice(0, end));
      rest = rest.slice(end);
    }
    line = rest;
  }
  return [...lines, line];
}

const isNumber = (value) => typeof value === 'number' || value === 'N/A';
const format = (value) => plain(typeof value === 'number' ? value.toLocaleString('en-US', { maximumFractionDigits: 2 }) : value);

function columnWidths(columns, rows, size) {
  const natural = columns.map((column) => PADDING * 2 + Math.max(
    ...plain(column).split(' ').map((word) => textWidth(word, size, true)),
    ...rows.map((row) => Math.min(170, textWidth(format(row[column]), size))),
  ));
  const total = natural.reduce((sum, width) => sum + width, 0);
  return natural.map((width) => width * WIDTH / total);
}

/** `summary` is a list of [label, value] pairs. */
export function buildReportPdfBuffer({ title, subtitle, summary = [], columns = [], rows = [] }) {
  const pages = [];
  let content = '';
  let y = 0;
  const text = (value, x, top, { size = 9, bold = false, color = DARK } = {}) => {
    content += `BT ${color} rg /${bold ? 'F2' : 'F1'} ${size} Tf ${x.toFixed(1)} ${(top - size).toFixed(1)} Td (${escape(value)}) Tj ET\n`;
  };
  const box = (x, top, width, height, color) => { content += `${color} rg ${x.toFixed(1)} ${(top - height).toFixed(1)} ${width.toFixed(1)} ${height.toFixed(1)} re f\n`; };
  const newPage = () => {
    if (content) pages.push(content);
    content = '';
    y = PAGE.height - PAGE.margin;
  };

  newPage();
  box(0, PAGE.height, PAGE.width, 8, GREEN);
  for (const line of wrap(plain(title), WIDTH, 18, true)) { text(line, PAGE.margin, y, { size: 18, bold: true }); y -= 23; }
  for (const line of wrap(plain(subtitle), WIDTH, 10)) { text(line, PAGE.margin, y, { size: 10, color: GREY }); y -= 14; }
  y -= 10;

  if (summary.length) {
    const perRow = Math.min(5, summary.length);
    const gap = 10;
    const width = (WIDTH - gap * (perRow - 1)) / perRow;
    summary.forEach(([label, value], index) => {
      const x = PAGE.margin + (index % perRow) * (width + gap);
      if (index && index % perRow === 0) y -= 54;
      box(x, y, width, 46, '0.95 0.97 0.94');
      text(plain(label), x + 9, y - 9, { size: 8.5, color: GREY });
      text(format(value ?? 'N/A'), x + 9, y - 23, { size: 14, bold: true });
    });
    y -= 62;
  }

  if (!columns.length) text('There is no data for this period.', PAGE.margin, y, { size: 11, color: GREY });
  else {
    const size = columns.length > 9 ? 8 : 9;
    const widths = columnWidths(columns, rows, size);
    const numeric = columns.map((column) => rows.length > 0 && rows.every((row) => isNumber(row[column])));
    const line = size + 3;
    const drawRow = (cells, { bold, color, background }) => {
      const wrapped = cells.map((cell, index) => wrap(cell, widths[index] - PADDING * 2 + 0.1, size, bold));
      const height = Math.max(...wrapped.map((lines) => lines.length)) * line + 7;
      if (y - height < PAGE.margin + 16) return false;
      if (background) box(PAGE.margin, y, WIDTH, height, background);
      let x = PAGE.margin;
      wrapped.forEach((lines, index) => {
        lines.forEach((value, row) => text(value, numeric[index] ? x + widths[index] - PADDING - textWidth(value, size, bold) : x + PADDING, y - 4 - row * line, { size, bold, color }));
        x += widths[index];
      });
      y -= height;
      return true;
    };
    const header = () => drawRow(columns.map(plain), { bold: true, color: '1 1 1', background: GREEN });
    if (!header()) { newPage(); header(); }
    rows.forEach((row, index) => {
      const cells = columns.map((column) => format(row[column]));
      const style = { bold: false, color: DARK, background: index % 2 ? '0.96 0.97 0.95' : null };
      if (drawRow(cells, style)) return;
      newPage();
      header();
      drawRow(cells, style);
    });
  }
  newPage();

  // Objects 1-4 are shared; each page then adds a page object and its content.
  const pageId = (index) => 5 + index * 2;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages.map((_, index) => `${pageId(index)} 0 R`).join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>',
    ...pages.flatMap((page, index) => {
      content = page;
      const number = `Page ${index + 1} of ${pages.length}`;
      text('OptiPower', PAGE.margin, PAGE.margin - 4, { size: 8, bold: true, color: GREY });
      text(number, PAGE.width - PAGE.margin - textWidth(number, 8), PAGE.margin - 4, { size: 8, color: GREY });
      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.width} ${PAGE.height}] /Contents ${pageId(index) + 1} 0 R /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> >>`,
        `<< /Length ${content.length} >>\nstream\n${content}endstream`,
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
