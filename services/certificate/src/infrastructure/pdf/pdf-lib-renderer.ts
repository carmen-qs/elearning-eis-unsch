import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import QRCode from 'qrcode';
import type { PdfRenderer, RenderInput } from '../../application/ports/index.js';

const dateFmt = new Intl.DateTimeFormat('es-PE', { dateStyle: 'long', timeZone: 'America/Lima' });

/** Quita lo que la fuente estándar (WinAnsi) no puede codificar, en vez de fallar al emitir. */
function safe(font: PDFFont, text: string): string {
  const chars = new Set(font.getCharacterSet());
  return [...text].map((ch) => (chars.has(ch.codePointAt(0) as number) ? ch : '?')).join('');
}

function wrap(font: PDFFont, text: string, size: number, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) <= maxWidth || !line) line = next;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines.slice(0, 3);
}

/** PDF A4 horizontal con los datos del certificado y un QR hacia la verificación pública. */
export class PdfLibRenderer implements PdfRenderer {
  async render(i: RenderInput): Promise<Uint8Array> {
    const doc = await PDFDocument.create();
    doc.setTitle(`Certificado ${i.code}`);
    doc.setAuthor('Escuela de Ingeniería de Sistemas - UNSCH');
    doc.setProducer('EIS-UNSCH e-learning');
    doc.setCreator('EIS-UNSCH e-learning');
    doc.setCreationDate(i.issuedAt);
    doc.setModificationDate(i.issuedAt);
    const page = doc.addPage([841.89, 595.28]);
    const { width } = page.getSize();
    const regular = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const ink = rgb(0.1, 0.15, 0.3);
    const gray = rgb(0.35, 0.35, 0.4);

    page.drawRectangle({
      x: 24,
      y: 24,
      width: width - 48,
      height: 595.28 - 48,
      borderColor: ink,
      borderWidth: 3,
    });
    const center = (text: string, y: number, size: number, font: PDFFont, color = ink) => {
      const t = safe(font, text);
      page.drawText(t, { x: (width - font.widthOfTextAtSize(t, size)) / 2, y, size, font, color });
    };
    center('Universidad Nacional de San Cristóbal de Huamanga', 520, 14, regular, gray);
    center('Escuela de Ingeniería de Sistemas', 500, 14, regular, gray);
    center('CERTIFICADO DE FINALIZACIÓN', 450, 30, bold);
    center('Se certifica que', 405, 14, regular, gray);
    center(i.userName, 365, 28, bold);
    center('completó satisfactoriamente el curso', 330, 14, regular, gray);
    let y = 295;
    for (const line of wrap(bold, safe(bold, i.courseTitle), 22, width - 160)) {
      center(line, y, 22, bold);
      y -= 28;
    }
    center(`Docente: ${i.teacherName}`, y - 6, 14, regular, gray);
    center(`Fecha de finalización: ${dateFmt.format(i.completedAt)}`, y - 30, 12, regular, gray);

    const png = await QRCode.toBuffer(i.verifyUrl, {
      margin: 1,
      width: 220,
      errorCorrectionLevel: 'M',
    });
    const qr = await doc.embedPng(png);
    page.drawImage(qr, { x: 70, y: 60, width: 110, height: 110 });
    page.drawText(safe(regular, 'Verifica este certificado escaneando el QR'), {
      x: 190,
      y: 140,
      size: 10,
      font: regular,
      color: gray,
    });
    page.drawText(safe(regular, i.verifyUrl), {
      x: 190,
      y: 125,
      size: 9,
      font: regular,
      color: gray,
    });
    page.drawText(`Código: ${i.code}`, { x: 190, y: 100, size: 14, font: bold, color: ink });
    page.drawText(`Emitido el ${dateFmt.format(i.issuedAt)}`, {
      x: 190,
      y: 82,
      size: 10,
      font: regular,
      color: gray,
    });
    page.drawText(`SHA-256: ${i.contentHash.slice(0, 32)}…`, {
      x: 190,
      y: 66,
      size: 8,
      font: regular,
      color: gray,
    });
    return doc.save();
  }
}
