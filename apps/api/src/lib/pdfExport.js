function escapePdfText(value) {
  return String(value ?? '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

export function buildReportPdfBuffer({ title, subtitle, summaryLines = [], columns = [], rows = [] }) {
  const lines = [
    { text: title, size: 16, bold: true },
    { text: subtitle, size: 10, bold: false },
    { text: ' ', size: 8, bold: false },
    ...summaryLines.map((line) => ({ text: line, size: 10, bold: false })),
    { text: ' ', size: 8, bold: false },
  ];

  if (columns.length) {
    lines.push({ text: columns.join(' | '), size: 9, bold: true });
    lines.push({ text: '-'.repeat(85), size: 9, bold: false });
    for (const row of rows.slice(0, 32)) {
      const rowText = columns.map((col) => String(row[col] ?? '')).join(' | ');
      lines.push({ text: rowText.slice(0, 105), size: 8.5, bold: false });
    }
  }

  let streamContent = 'BT\n';
  let y = 760;
  for (const line of lines) {
    if (y < 48) break;
    const font = line.bold ? '/F2' : '/F1';
    streamContent += `${font} ${line.size} Tf\n1 0 0 1 44 ${y} Tm\n(${escapePdfText(line.text)}) Tj\n`;
    y -= line.size + 6;
  }
  streamContent += 'ET\n';

  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(streamContent, 'utf8')} >>\nstream\n${streamContent}endstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '6 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }

  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(pdf, 'utf8');
}
