import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import QRCode from 'qrcode';
import type { BeritaAcaraSnapshot } from '../db/schema.ts';

const IS_SERVERLESS = Boolean(
  process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.VERCEL
);
const BASE_DOCS_DIR = process.env.DOCUMENTS_DIR?.trim()
  ? path.resolve(process.cwd(), process.env.DOCUMENTS_DIR.trim())
  : IS_SERVERLESS
    ? path.join(os.tmpdir(), 'arsip-manis-documents')
    : path.resolve(process.cwd(), './data/documents');

function resolveAssetPath(fileName: string): string | null {
  const candidates = [
    path.resolve(process.cwd(), 'src/server/assets', fileName),
    path.resolve(process.cwd(), 'assets', fileName),
  ];
  try {
    if (typeof import.meta !== 'undefined' && import.meta.url) {
      const dir = path.dirname(fileURLToPath(import.meta.url));
      candidates.push(
        path.resolve(dir, '../assets', fileName),
        path.resolve(dir, 'assets', fileName)
      );
    }
  } catch {
    // ignore in CJS-bundled environments
  }
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function resolveBpnLogoPath(): string | null {
  return resolveAssetPath('bpn-logo.png');
}

function resolveArialNarrowFontPath(): string | null {
  return resolveAssetPath('arial-narrow.ttf');
}

export function ensureDocsDir(): string {
  if (!fs.existsSync(BASE_DOCS_DIR)) {
    fs.mkdirSync(BASE_DOCS_DIR, { recursive: true });
  }
  return BASE_DOCS_DIR;
}

export function resolveSafeDocPath(fileName: string): string {
  const dir = ensureDocsDir();
  const safeName = path.basename(fileName);
  const resolved = path.resolve(dir, safeName);
  if (!resolved.startsWith(dir + path.sep)) {
    throw new Error('Path dokumen tidak valid.');
  }
  return resolved;
}

function formatIndonesianDate(isoString: string | null | undefined): string {
  if (!isoString) return '-';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function formatShortDate(isoString: string | null | undefined): string {
  if (!isoString) return '-';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
}

function formatConditionLabel(cond?: string): string {
  switch (cond) {
    case 'BAIK':
      return 'Baik';
    case 'BAIK_DENGAN_CATATAN':
      return 'Baik (Catatan)';
    case 'RUSAK':
      return 'Rusak';
    case 'TIDAK_LENGKAP':
      return 'Tidak Lengkap';
    default:
      return cond || 'Baik';
  }
}

function isFormalIndramayuDefaultAddress(addr: string): boolean {
  return addr.toLowerCase().includes('soekarno hatta no. 15');
}

export async function generateBeritaAcaraPdfBuffer(
  snapshot: BeritaAcaraSnapshot,
  verificationToken: string,
  appUrl?: string
): Promise<Buffer> {
  const isReturn =
    snapshot.documentType === 'PENGEMBALIAN' ||
    snapshot.documentNumber.startsWith('BA-KMB');

  const baseUrl = (appUrl || process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
  const verifyUrl = `${baseUrl}/verify/${verificationToken}`;
  const qrBuffer = await QRCode.toBuffer(verifyUrl, {
    width: 110,
    margin: 1,
    color: { dark: '#000000', light: '#ffffff' },
  });

  const BPN_LOGO_PATH = resolveBpnLogoPath() || '';
  const hasLogo = Boolean(BPN_LOGO_PATH && fs.existsSync(BPN_LOGO_PATH));
  const ARIAL_NARROW_PATH = resolveArialNarrowFontPath();
  const { default: PDFDocument } = await import('pdfkit');

  return await new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 40, bottom: 48, left: 45, right: 45 },
      bufferPages: true,
      info: {
        Title: `${isReturn ? 'Berita Acara Pengembalian Arsip' : 'Berita Acara Peminjaman Arsip'} - ${snapshot.documentNumber}`,
        Author: snapshot.officeName,
        Subject: `${isReturn ? 'Pengembalian' : 'Peminjaman'} ${snapshot.requestNumber}`,
      },
    });

    if (ARIAL_NARROW_PATH) {
      doc.registerFont('ArialNarrow', ARIAL_NARROW_PATH);
    }
    const addressFont = ARIAL_NARROW_PATH ? 'ArialNarrow' : 'Helvetica';

    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right; // 505.28pt
    const leftX = doc.page.margins.left;
    const contentBottom = doc.page.height - 56; // Strictly above footer zone to prevent overflow pages
    const BLACK = '#000000';

    // 1. Kop Surat Instansi Formal (Logo 3cm x 3cm + Times New Roman 17/15 + Arial Narrow 10)
    const CM_TO_PT = 72 / 2.54;
    const LOGO_SIZE = 3 * CM_TO_PT; // 85.04pt x 85.04pt (3cm x 3cm)
    const kopTopY = 28;
    const logoGap = 8;
    const kopTextX = hasLogo ? leftX + LOGO_SIZE + logoGap : leftX;
    const kopTextW = hasLogo ? pageWidth - LOGO_SIZE - logoGap : pageWidth;

    const ministryRaw = (
      snapshot.ministryName ||
      'KEMENTERIAN AGRARIA DAN TATA RUANG / BADAN PERTANAHAN NASIONAL'
    )
      .toUpperCase()
      .trim();
    const ministryLines = ministryRaw.includes('/')
      ? ministryRaw.split('/').map((s, idx) => (idx === 0 ? `${s.trim()}/` : s.trim()))
      : [ministryRaw];

    const officeNameText = (
      snapshot.officeName || 'KANTOR PERTANAHAN KABUPATEN INDRAMAYU'
    ).toUpperCase();

    const rawAddress = snapshot.officeAddress || '';
    const kopAddressText =
      !rawAddress || isFormalIndramayuDefaultAddress(rawAddress)
        ? 'Jalan Golf No. 01 – Indramayu 45213 Telp. (0234) 273246 Email : kantah_im@yahoo.com'
        : rawAddress;

    // Measure text block height so the 3cm x 3cm logo aligns vertically centered with the header text
    let ky = kopTopY;
    for (const mLine of ministryLines) {
      doc
        .font('Times-Bold')
        .fontSize(17)
        .fillColor(BLACK)
        .text(mLine, kopTextX, ky, { width: kopTextW, align: 'center', lineGap: -1 });
      ky = doc.y - 1;
    }

    if (officeNameText.includes('INDRAMAYU')) {
      doc
        .font('Times-Bold')
        .fontSize(15)
        .fillColor(BLACK)
        .text('PROVINSI JAWA BARAT', kopTextX, ky + 1, {
          width: kopTextW,
          align: 'center',
          lineGap: -1,
        });
      ky = doc.y - 1;
    }

    doc
      .font('Times-Bold')
      .fontSize(15)
      .fillColor(BLACK)
      .text(officeNameText, kopTextX, ky + 1, {
        width: kopTextW,
        align: 'center',
        lineGap: -1,
      });
    ky = doc.y;

    doc
      .font(addressFont)
      .fontSize(10)
      .fillColor(BLACK)
      .text(kopAddressText, kopTextX, ky + 2, {
        width: kopTextW,
        align: 'center',
      });
    const textBottomY = doc.y;

    if (hasLogo) {
      const textBlockHeight = textBottomY - kopTopY;
      const logoY = kopTopY + Math.max(0, (textBlockHeight - LOGO_SIZE) / 2);
      doc.image(BPN_LOGO_PATH, leftX, logoY, {
        width: LOGO_SIZE,
        height: LOGO_SIZE,
      });
    }

    const logoBottomY = hasLogo ? kopTopY + LOGO_SIZE : textBottomY;
    const lineY = Math.max(textBottomY, logoBottomY) + 6;
    doc
      .lineWidth(2)
      .strokeColor(BLACK)
      .moveTo(leftX, lineY)
      .lineTo(leftX + pageWidth, lineY)
      .stroke();
    doc
      .lineWidth(0.75)
      .strokeColor(BLACK)
      .moveTo(leftX, lineY + 3)
      .lineTo(leftX + pageWidth, lineY + 3)
      .stroke();

    // 2. Judul Berita Acara (Hitam Formal)
    doc.y = lineY + 14;
    doc
      .font('Helvetica-Bold')
      .fontSize(12)
      .fillColor(BLACK)
      .text(
        isReturn ? 'BERITA ACARA PENGEMBALIAN ARSIP' : 'BERITA ACARA PEMINJAMAN ARSIP',
        leftX,
        doc.y,
        { width: pageWidth, align: 'center' }
      );
    doc
      .font('Helvetica-Bold')
      .fontSize(10)
      .fillColor(BLACK)
      .text(snapshot.officeName.toUpperCase(), { width: pageWidth, align: 'center' });

    doc.moveDown(0.25);
    const revLabel =
      snapshot.revisionNumber > 1 ? ` (Revisi ke-${snapshot.revisionNumber})` : '';
    doc
      .font('Helvetica-Bold')
      .fontSize(9.5)
      .fillColor(BLACK)
      .text(`Nomor: ${snapshot.documentNumber}${revLabel}`, {
        width: pageWidth,
        align: 'center',
      });
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor(BLACK)
      .text(
        isReturn && snapshot.returnNumber
          ? `Nomor Permohonan: ${snapshot.requestNumber}  |  Nomor Pengembalian: ${snapshot.returnNumber}`
          : `Nomor Permohonan: ${snapshot.requestNumber}`,
        { width: pageWidth, align: 'center' }
      );

    // 3. Paragraf Pembuka & Tanggal
    doc.moveDown(0.9);
    const openingText = isReturn
      ? `Pada hari ini, ${formatIndonesianDate(
          snapshot.returnDate || snapshot.handoverDate || snapshot.approvalDate
        )}, bertempat di ${snapshot.officeName}, telah dilakukan penyerahan kembali dan pemeriksaan fisik arsip pertanahan dengan rincian transaksi sebagai berikut:`
      : `Pada hari ini, ${formatIndonesianDate(
          snapshot.handoverDate || snapshot.approvalDate
        )}, bertempat di ${snapshot.officeName}, telah dilakukan persetujuan dan/atau penyerahan peminjaman arsip pertanahan dengan rincian transaksi sebagai berikut:`;

    doc
      .font('Helvetica')
      .fontSize(9.5)
      .fillColor(BLACK)
      .text(openingText, leftX, doc.y, {
        width: pageWidth,
        align: 'justify',
        lineGap: 2,
      });

    // 4. Blok Identitas & Tanggal Transaksi
    doc.moveDown(0.6);
    const labelW = 148;
    const colonW = 10;
    const valW = pageWidth - labelW - colonW;

    const infoRows: Array<[string, string]> = isReturn
      ? [
          ['Nama Peminjam / Pengembali', snapshot.borrower.fullName],
          ['NIP', snapshot.borrower.nip],
          ['Jabatan', snapshot.borrower.jabatan],
          ['Unit Kerja', snapshot.borrower.unitKerja],
          ['Keperluan Peminjaman', snapshot.purpose],
          ['Tanggal Penyerahan Pinjam', formatShortDate(snapshot.handoverDate || snapshot.approvalDate)],
          ['Tanggal Pengembalian', formatShortDate(snapshot.returnDate)],
          ...(snapshot.returnNotes
            ? [['Catatan Pengembalian', snapshot.returnNotes] as [string, string]]
            : []),
        ]
      : [
          ['Nama Peminjam', snapshot.borrower.fullName],
          ['NIP', snapshot.borrower.nip],
          ['Jabatan', snapshot.borrower.jabatan],
          ['Unit Kerja', snapshot.borrower.unitKerja],
          ['Keperluan Peminjaman', snapshot.purpose],
          ['Tanggal Persetujuan', formatShortDate(snapshot.approvalDate)],
          [
            'Tanggal Penyerahan Fisik',
            snapshot.handoverDate
              ? formatShortDate(snapshot.handoverDate)
              : 'Belum Diserahkan (Menunggu Serah Terima)',
          ],
          ['Rencana Pengembalian', formatShortDate(snapshot.plannedReturnDate)],
        ];

    let curY = doc.y;
    for (const [label, value] of infoRows) {
      if (curY + 18 > contentBottom) {
        doc.addPage();
        curY = doc.page.margins.top;
      }
      doc.font('Helvetica-Bold').fontSize(9).fillColor(BLACK).text(label, leftX, curY, {
        width: labelW,
      });
      doc.font('Helvetica').fontSize(9).fillColor(BLACK).text(':', leftX + labelW, curY, {
        width: colonW,
      });
      const valHeight = doc.heightOfString(value || '-', { width: valW });
      doc
        .font('Helvetica')
        .fontSize(9)
        .fillColor(BLACK)
        .text(value || '-', leftX + labelW + colonW, curY, { width: valW });
      curY += Math.max(14, valHeight + 3);
    }

    doc.y = curY + 8;

    // 5. Tabel Arsip (Tanpa kolom Pemegang Hak, warna hitam formal, multi-halaman rapi)
    if (doc.y + 50 > contentBottom) {
      doc.addPage();
      doc.y = doc.page.margins.top;
    }

    doc
      .font('Helvetica-Bold')
      .fontSize(9.5)
      .fillColor(BLACK)
      .text(
        isReturn
          ? 'Daftar Arsip Pertanahan yang Dikembalikan:'
          : 'Daftar Arsip Pertanahan yang Dipinjam:',
        leftX,
        doc.y
      );
    doc.moveDown(0.35);

    // Columns strictly total 505pt (pageWidth)
    const cols = isReturn
      ? [
          { key: 'no', label: 'No', width: 24, align: 'center' as const },
          { key: 'jenisArsip', label: 'Jenis', width: 54, align: 'left' as const },
          { key: 'kodeArsip', label: 'Kode Arsip', width: 68, align: 'left' as const },
          { key: 'desa', label: 'Desa', width: 66, align: 'left' as const },
          { key: 'kecamatan', label: 'Kecamatan', width: 68, align: 'left' as const },
          { key: 'hakSu', label: 'No. Hak / SU', width: 88, align: 'left' as const },
          { key: 'kondisi', label: 'Kondisi', width: 64, align: 'left' as const },
          { key: 'keterangan', label: 'Keterangan', width: 73, align: 'left' as const },
        ]
      : [
          { key: 'no', label: 'No', width: 24, align: 'center' as const },
          { key: 'jenisArsip', label: 'Jenis', width: 54, align: 'left' as const },
          { key: 'kodeArsip', label: 'Kode Arsip', width: 68, align: 'left' as const },
          { key: 'desa', label: 'Desa', width: 72, align: 'left' as const },
          { key: 'kecamatan', label: 'Kecamatan', width: 72, align: 'left' as const },
          { key: 'nomorHak', label: 'No. Hak', width: 58, align: 'left' as const },
          { key: 'nomorSuratUkur', label: 'No. SU', width: 66, align: 'left' as const },
          { key: 'keterangan', label: 'Keterangan', width: 91, align: 'left' as const },
        ];

    const drawTableHeader = (yPos: number): number => {
      const headerHeight = 22;
      doc
        .rect(leftX, yPos, pageWidth, headerHeight)
        .fillAndStroke('#EFEFEF', BLACK);
      let cx = leftX;
      for (const col of cols) {
        doc
          .font('Helvetica-Bold')
          .fontSize(7.5)
          .fillColor(BLACK)
          .text(col.label, cx + 3, yPos + 7, {
            width: col.width - 6,
            align: col.align,
            lineBreak: false,
          });
        if (cx > leftX) {
          doc
            .moveTo(cx, yPos)
            .lineTo(cx, yPos + headerHeight)
            .strokeColor(BLACK)
            .lineWidth(0.6)
            .stroke();
        }
        cx += col.width;
      }
      return yPos + headerHeight;
    };

    let tableY = drawTableHeader(doc.y);

    for (let idx = 0; idx < snapshot.items.length; idx++) {
      const item = snapshot.items[idx];
      const cellValues: Record<string, string> = isReturn
        ? {
            no: String(item.no),
            jenisArsip: item.jenisArsip || '-',
            kodeArsip: item.kodeArsip || '-',
            desa: item.desa || '-',
            kecamatan: item.kecamatan || '-',
            hakSu: `${item.nomorHak || '-'} / ${item.nomorSuratUkur || '-'}`,
            kondisi: `${formatConditionLabel(item.condition)}${
              item.completeness === 'TIDAK_LENGKAP' ? ' (Tdk Lengkap)' : ''
            }`,
            keterangan: item.keterangan || '-',
          }
        : {
            no: String(item.no),
            jenisArsip: item.jenisArsip || '-',
            kodeArsip: item.kodeArsip || '-',
            desa: item.desa || '-',
            kecamatan: item.kecamatan || '-',
            nomorHak: item.nomorHak || '-',
            nomorSuratUkur: item.nomorSuratUkur || '-',
            keterangan: item.keterangan || '-',
          };

      let maxCellHeight = 18;
      doc.font('Helvetica').fontSize(7.5);
      for (const col of cols) {
        const h = doc.heightOfString(cellValues[col.key], { width: col.width - 6 });
        if (h + 9 > maxCellHeight) {
          maxCellHeight = h + 9;
        }
      }

      if (tableY + maxCellHeight > contentBottom) {
        doc.addPage();
        tableY = drawTableHeader(doc.page.margins.top);
      }

      doc
        .rect(leftX, tableY, pageWidth, maxCellHeight)
        .fillAndStroke('#FFFFFF', BLACK);

      let cx = leftX;
      for (const col of cols) {
        doc
          .font('Helvetica')
          .fontSize(7.5)
          .fillColor(BLACK)
          .text(cellValues[col.key], cx + 3, tableY + 4.5, {
            width: col.width - 6,
            align: col.align,
          });
        if (cx > leftX) {
          doc
            .moveTo(cx, tableY)
            .lineTo(cx, tableY + maxCellHeight)
            .strokeColor(BLACK)
            .lineWidth(0.5)
            .stroke();
        }
        cx += col.width;
      }

      tableY += maxCellHeight;
    }

    // 6. Pernyataan & Tanda Tangan + QR Verifikasi (tetap utuh dalam satu halaman)
    const statementText = isReturn
      ? 'Pernyataan: Arsip pertanahan sebagaimana rincian di atas telah diserahkan kembali oleh pihak peminjam dan diterima oleh Petugas Arsip sesuai kondisi pemeriksaan yang tercatat.'
      : 'Pernyataan: Pihak peminjam menyatakan telah menerima arsip sesuai rincian dan bertanggung jawab menjaga keamanan, keutuhan, serta mengembalikan arsip sesuai ketentuan.';

    doc.font('Helvetica').fontSize(9.5);
    const statementHeight = doc.heightOfString(statementText, {
      width: pageWidth,
      lineGap: 2,
    });
    const closingTotalHeight = statementHeight + 14 + 128;

    let closingStartY = tableY + 12;
    if (closingStartY + closingTotalHeight > contentBottom) {
      doc.addPage();
      closingStartY = doc.page.margins.top;
    }

    doc
      .font('Helvetica')
      .fontSize(9.5)
      .fillColor(BLACK)
      .text(statementText, leftX, closingStartY, {
        width: pageWidth,
        align: 'justify',
        lineGap: 2,
      });

    const sigY = closingStartY + statementHeight + 14;
    const colBoxW = 188;

    // Kiri: Pihak Peminjam / Pengembali
    doc
      .font('Helvetica-Bold')
      .fontSize(9)
      .fillColor(BLACK)
      .text(
        isReturn ? 'PIHAK YANG MENGEMBALIKAN' : 'PIHAK YANG MEMINJAM',
        leftX,
        sigY,
        { width: colBoxW, align: 'center' }
      );
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor(BLACK)
      .text(`Nama: ${snapshot.borrower.fullName}`, leftX, sigY + 15, { width: colBoxW })
      .text(`NIP: ${snapshot.borrower.nip}`, leftX, sigY + 27, { width: colBoxW })
      .text(`Jabatan: ${snapshot.borrower.jabatan}`, leftX, sigY + 39, { width: colBoxW });

    doc
      .font('Helvetica')
      .fontSize(8)
      .fillColor(BLACK)
      .text('Tanda Tangan:', leftX, sigY + 64, { width: colBoxW });
    doc
      .moveTo(leftX + 10, sigY + 112)
      .lineTo(leftX + colBoxW - 10, sigY + 112)
      .strokeColor(BLACK)
      .lineWidth(0.8)
      .stroke();

    // Tengah: QR Code Verifikasi
    const qrX = leftX + (pageWidth - 92) / 2;
    doc.image(qrBuffer, qrX, sigY + 6, { width: 92, height: 92 });
    doc
      .font('Helvetica')
      .fontSize(7)
      .fillColor(BLACK)
      .text('Verifikasi Keaslian Dokumen', qrX - 18, sigY + 101, {
        width: 128,
        align: 'center',
        lineBreak: false,
      });
    doc
      .font('Helvetica-Bold')
      .fontSize(6.5)
      .fillColor(BLACK)
      .text(verificationToken.slice(0, 18), qrX - 18, sigY + 111, {
        width: 128,
        align: 'center',
        lineBreak: false,
      });

    // Kanan: Petugas Arsip
    const rightSigX = leftX + pageWidth - colBoxW;
    doc
      .font('Helvetica-Bold')
      .fontSize(9)
      .fillColor(BLACK)
      .text(
        isReturn ? 'PETUGAS ARSIP PENERIMA' : 'PETUGAS ARSIP',
        rightSigX,
        sigY,
        { width: colBoxW, align: 'center' }
      );
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor(BLACK)
      .text(`Nama: ${snapshot.officer.fullName}`, rightSigX, sigY + 15, { width: colBoxW })
      .text(`NIP: ${snapshot.officer.nip}`, rightSigX, sigY + 27, { width: colBoxW })
      .text(`Jabatan: ${snapshot.officer.jabatan}`, rightSigX, sigY + 39, { width: colBoxW });

    doc
      .font('Helvetica')
      .fontSize(8)
      .fillColor(BLACK)
      .text('Tanda Tangan:', rightSigX, sigY + 64, { width: colBoxW });
    doc
      .moveTo(rightSigX + 10, sigY + 112)
      .lineTo(rightSigX + colBoxW - 10, sigY + 112)
      .strokeColor(BLACK)
      .lineWidth(0.8)
      .stroke();

    // 7. Page Numbers on all pages (temporarily disable bottom margin so footer NEVER creates blank trailing pages)
    const pageRange = doc.bufferedPageRange();
    for (let i = 0; i < pageRange.count; i++) {
      doc.switchToPage(i);
      const prevBottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      const footerY = doc.page.height - 30;
      doc
        .font('Helvetica')
        .fontSize(7.5)
        .fillColor(BLACK)
        .text(`${snapshot.documentNumber} · ${snapshot.officeName}`, leftX, footerY, {
          width: pageWidth * 0.72,
          align: 'left',
          lineBreak: false,
        });
      doc
        .font('Helvetica')
        .fontSize(7.5)
        .fillColor(BLACK)
        .text(`Halaman ${i + 1} dari ${pageRange.count}`, leftX + pageWidth * 0.72, footerY, {
          width: pageWidth * 0.28,
          align: 'right',
          lineBreak: false,
        });
      doc.page.margins.bottom = prevBottom;
    }

    doc.end();
  });
}

export async function saveBeritaAcaraPdfToFile(
  snapshot: BeritaAcaraSnapshot,
  verificationToken: string,
  appUrl?: string
): Promise<{ filePath: string; buffer: Buffer }> {
  const buffer = await generateBeritaAcaraPdfBuffer(snapshot, verificationToken, appUrl);
  const safeNum = snapshot.documentNumber.replace(/[^a-zA-Z0-9_-]/g, '_');
  const fileName = `${safeNum}_rev${snapshot.revisionNumber}.pdf`;
  try {
    const filePath = resolveSafeDocPath(fileName);
    fs.writeFileSync(filePath, buffer);
  } catch (err) {
    console.warn('PDF file cache write skipped (non-fatal):', (err as Error)?.message);
  }
  return { filePath: fileName, buffer };
}

export async function generateReportPdfBuffer(
  title: string,
  subtitle: string,
  headers: string[],
  rows: string[][],
  officeHeader?: string
): Promise<Buffer> {
  const { default: PDFDocument } = await import('pdfkit');
  return await new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      layout: 'landscape',
      margins: { top: 40, bottom: 45, left: 36, right: 36 },
      bufferPages: true,
    });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    const leftX = doc.page.margins.left;

    doc
      .font('Helvetica-Bold')
      .fontSize(11)
      .fillColor('#1F6175')
      .text(
        officeHeader
          ? `${officeHeader.toUpperCase()} — ARSIP MANIS`
          : 'ARSIP MANIS — MENEJEMEN ARSIP INDRAMAYU SINERGIS',
        leftX,
        34
      );
    doc.font('Helvetica-Bold').fontSize(14).fillColor('#263746').text(title);
    doc
      .font('Helvetica')
      .fontSize(9)
      .fillColor('#475569')
      .text(`${subtitle} · Dicetak: ${new Date().toLocaleString('id-ID')}`);
    doc.moveDown(0.8);

    const colWidth = pageWidth / Math.max(1, headers.length);

    const drawHeader = (y: number) => {
      doc.rect(leftX, y, pageWidth, 22).fill('#1F6175');
      headers.forEach((h, i) => {
        doc
          .font('Helvetica-Bold')
          .fontSize(7.5)
          .fillColor('#ffffff')
          .text(h, leftX + i * colWidth + 4, y + 7, {
            width: colWidth - 8,
            ellipsis: true,
            lineBreak: false,
          });
      });
      return y + 22;
    };

    let y = drawHeader(doc.y);
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      let rowH = 18;
      doc.font('Helvetica').fontSize(7.5);
      for (let i = 0; i < row.length; i++) {
        const h = doc.heightOfString(row[i] || '-', { width: colWidth - 8 });
        if (h + 8 > rowH) rowH = h + 8;
      }

      if (y + rowH > doc.page.height - 52) {
        doc.addPage();
        y = drawHeader(doc.page.margins.top);
      }

      doc
        .rect(leftX, y, pageWidth, rowH)
        .fill(r % 2 === 0 ? '#ffffff' : '#f8fafc')
        .strokeColor('#cbd5e1')
        .lineWidth(0.5)
        .stroke();

      row.forEach((val, i) => {
        doc
          .font('Helvetica')
          .fontSize(7.5)
          .fillColor('#0f172a')
          .text(val || '-', leftX + i * colWidth + 4, y + 4, {
            width: colWidth - 8,
          });
      });

      y += rowH;
    }

    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i++) {
      doc.switchToPage(i);
      const prevBottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc
        .font('Helvetica')
        .fontSize(7.5)
        .fillColor('#64748b')
        .text(`Halaman ${i + 1} dari ${range.count}`, leftX, doc.page.height - 28, {
          width: pageWidth,
          align: 'right',
          lineBreak: false,
        });
      doc.page.margins.bottom = prevBottom;
    }

    doc.end();
  });
}
