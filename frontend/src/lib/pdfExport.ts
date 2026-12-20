/**
 * Lightweight zero-dependency PDF 1.4 table generator for direct browser downloads.
 * Uses standard PDF Type1 Helvetica fonts with automatic A4 pagination.
 */

export interface PdfTableOptions {
  title: string;
  subtitle?: string;
  headers: string[];
  rows: string[][];
  filename: string;
}

function sanitizePdfText(input: string): string {
  return input
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .trim();
}

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(0, maxChars - 3))}...`;
}

export function downloadTablePdf({
  title,
  subtitle,
  headers,
  rows,
  filename,
}: PdfTableOptions): void {
  const pageWidth = 595; // A4 width in pt
  const pageHeight = 842; // A4 height in pt
  const marginX = 40;
  const usableWidth = pageWidth - marginX * 2;
  const colCount = Math.max(headers.length, 1);
  const colWidth = usableWidth / colCount;
  const maxCharsPerCol = Math.max(8, Math.floor(colWidth / 5.4));

  const rowsPerPage = 38;
  const totalPages = Math.max(1, Math.ceil(rows.length / rowsPerPage));

  const pageStreams: string[] = [];

  for (let p = 0; p < totalPages; p += 1) {
    const start = p * rowsPerPage;
    const slice = rows.slice(start, start + rowsPerPage);
    const cmds: string[] = [];

    // Title
    cmds.push('BT');
    cmds.push('/F2 15 Tf');
    cmds.push(`${marginX} 795 Td`);
    cmds.push(`(${sanitizePdfText(truncateText(title, 70))}) Tj`);
    cmds.push('ET');

    // Subtitle
    if (subtitle) {
      cmds.push('BT');
      cmds.push('/F1 9 Tf');
      cmds.push(`${marginX} 778 Td`);
      cmds.push(`(${sanitizePdfText(truncateText(subtitle, 95))}) Tj`);
      cmds.push('ET');
    }

    // Header divider
    cmds.push('0.8 w');
    cmds.push(`${marginX} 766 m ${pageWidth - marginX} 766 l S`);

    // Column headers
    const headerY = 748;
    headers.forEach((h, idx) => {
      const x = Math.round(marginX + idx * colWidth);
      cmds.push('BT');
      cmds.push('/F2 9.5 Tf');
      cmds.push(`${x} ${headerY} Td`);
      cmds.push(`(${sanitizePdfText(truncateText(h, maxCharsPerCol))}) Tj`);
      cmds.push('ET');
    });

    cmds.push('0.5 w');
    cmds.push(`${marginX} 740 m ${pageWidth - marginX} 740 l S`);

    // Rows
    let y = 724;
    for (const row of slice) {
      row.forEach((cell, idx) => {
        const x = Math.round(marginX + idx * colWidth);
        cmds.push('BT');
        cmds.push('/F1 9 Tf');
        cmds.push(`${x} ${y} Td`);
        cmds.push(`(${sanitizePdfText(truncateText(cell || '-', maxCharsPerCol))}) Tj`);
        cmds.push('ET');
      });
      y -= 17;
    }

    // Footer
    cmds.push('BT');
    cmds.push('/F1 8 Tf');
    cmds.push(`${marginX} 28 Td`);
    cmds.push(`(Page ${p + 1} of ${totalPages}) Tj`);
    cmds.push('ET');

    pageStreams.push(cmds.join('\n'));
  }

  // Build PDF objects:
  // 1: Catalog, 2: Pages, 3: Helvetica (/F1), 4: Helvetica-Bold (/F2),
  // then for each page i: (5 + 2*i) = Page, (6 + 2*i) = Content stream
  const objects: string[] = [];
  const pageObjNums: number[] = [];

  for (let i = 0; i < pageStreams.length; i += 1) {
    pageObjNums.push(5 + i * 2);
  }

  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageObjNums.length} >>\nendobj\n`,
  );
  objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n');
  objects.push('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n');

  for (let i = 0; i < pageStreams.length; i += 1) {
    const pageNum = 5 + i * 2;
    const contentNum = 6 + i * 2;
    const stream = pageStreams[i];
    objects.push(
      `${pageNum} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentNum} 0 R >>\nendobj\n`,
    );
    objects.push(
      `${contentNum} 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`,
    );
  }

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += obj;
  }

  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;

  const blob = new Blob([pdf], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.pdf') ? filename : `${filename}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
