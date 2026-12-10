import React, { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { Download, Loader2, Printer, X, ZoomIn, ZoomOut } from 'lucide-react';
import { triggerBlobDownload } from '../../lib/api.ts';
import { OutlineButton, PrimaryButton } from './SiparUI.tsx';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfPreviewModalProps {
  isOpen: boolean;
  title: string;
  pdfBlob: Blob | null;
  fileName?: string;
  onClose: () => void;
  onNotify?: (type: 'success' | 'error' | 'info', text: string) => void;
}

interface RenderedPdfPage {
  pageNumber: number;
  dataUrl: string;
  width: number;
  height: number;
}

export function PdfPreviewModal({
  isOpen,
  title,
  pdfBlob,
  fileName = 'dokumen.pdf',
  onClose,
  onNotify,
}: PdfPreviewModalProps) {
  const [pages, setPages] = useState<RenderedPdfPage[]>([]);
  const [loading, setLoading] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [zoomPercent, setZoomPercent] = useState(100);
  const printFrameRef = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    if (!isOpen || !pdfBlob) {
      setPages([]);
      setError(null);
      return;
    }

    let cancelled = false;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;

    async function renderPdfPages() {
      setLoading(true);
      setError(null);
      setPages([]);
      try {
        const buffer = await pdfBlob!.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        loadingTask = pdfjsLib.getDocument({ data: bytes });
        const pdfDoc = await loadingTask.promise;
        const rendered: RenderedPdfPage[] = [];

        // Render at 2.2x resolution so preview and print look crisp
        const renderScale = 2.2;
        for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
          if (cancelled) return;
          const page = await pdfDoc.getPage(pageNum);
          const viewport = page.getViewport({ scale: renderScale });

          const canvas = document.createElement('canvas');
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            throw new Error('Browser tidak mendukung rendering kanvas PDF.');
          }
          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);

          await page.render({
            canvasContext: ctx,
            viewport,
            canvas,
          }).promise;

          rendered.push({
            pageNumber: pageNum,
            dataUrl: canvas.toDataURL('image/png'),
            width: Math.floor(viewport.width / renderScale),
            height: Math.floor(viewport.height / renderScale),
          });
        }

        if (!cancelled) {
          setPages(rendered);
        }
      } catch (err: any) {
        if (!cancelled) {
          console.error('PDF preview render error:', err);
          setError(
            err?.message ||
              'Gagal merender pratinjau PDF di browser. Silakan gunakan tombol Unduh PDF.'
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    renderPdfPages();

    return () => {
      cancelled = true;
      if (loadingTask) {
        loadingTask.destroy().catch(() => {});
      }
    };
  }, [isOpen, pdfBlob]);

  function handleDownload() {
    if (!pdfBlob) return;
    triggerBlobDownload(pdfBlob, fileName);
  }

  async function handlePrint() {
    if (pages.length === 0) return;
    setPrinting(true);
    try {
      const iframe = printFrameRef.current;
      if (!iframe) {
        window.print();
        return;
      }

      const win = iframe.contentWindow;
      const doc = win?.document;
      if (!win || !doc) {
        throw new Error('Jendela cetak tidak tersedia.');
      }

      doc.open();
      doc.close();
      doc.title = title;

      const styleEl = doc.createElement('style');
      styleEl.textContent = `
        @page { size: A4 portrait; margin: 0; }
        * { box-sizing: border-box; }
        html, body { margin: 0; padding: 0; background: #ffffff; }
        .sheet { width: 100%; page-break-after: always; break-after: page; }
        .sheet:last-child { page-break-after: auto; break-after: auto; }
        .sheet img { display: block; width: 100%; height: auto; }
      `;
      doc.head.appendChild(styleEl);

      for (const p of pages) {
        const sheet = doc.createElement('div');
        sheet.className = 'sheet';
        const img = doc.createElement('img');
        img.src = p.dataUrl;
        img.alt = `Halaman ${p.pageNumber}`;
        sheet.appendChild(img);
        doc.body.appendChild(sheet);
      }

      // Wait for all images inside the print frame to decode before invoking print()
      const imgs = Array.from(doc.images);
      await Promise.all(
        imgs.map((img) =>
          img.complete
            ? Promise.resolve()
            : new Promise<void>((resolve) => {
                img.onload = () => resolve();
                img.onerror = () => resolve();
              })
        )
      );

      win.focus();
      win.print();
    } catch (err: any) {
      console.error('Print PDF error:', err);
      if (onNotify) {
        onNotify(
          'error',
          'Browser membatasi dialog cetak langsung. Silakan klik Download PDF lalu cetak dari file tersebut.'
        );
      }
    } finally {
      setPrinting(false);
    }
  }

  if (!isOpen || !pdfBlob) return null;

  return (
    <div className="fixed inset-0 z-[70] bg-[#2B4358]/65 flex items-center justify-center p-3 sm:p-4">
      <div className="bg-white rounded-[4px] max-w-5xl w-full h-[92vh] flex flex-col overflow-hidden border border-[#DCE1E5] shadow-lg">
        {/* Top Toolbar */}
        <div className="px-4 py-2.5 border-b border-[#DCE1E5] flex flex-wrap items-center justify-between gap-2 bg-[#2B4358] text-white shrink-0">
          <div className="min-w-0 flex-1">
            <h4 className="text-xs font-bold text-white tabular-nums uppercase tracking-wide truncate">
              Pratinjau: {title}
            </h4>
            {pages.length > 0 && (
              <p className="text-[11px] text-[#DCE1E5] tabular-nums">
                {pages.length} halaman · Zoom {zoomPercent}%
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <div className="inline-flex items-center rounded-[4px] border border-[#47647E] bg-[#1F3447] overflow-hidden">
              <button
                type="button"
                title="Perkecil"
                disabled={zoomPercent <= 60}
                onClick={() => setZoomPercent((z) => Math.max(60, z - 15))}
                className="p-1.5 text-[#DCE1E5] hover:text-white hover:bg-[#354F67] disabled:opacity-40 cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="px-2 text-[11px] font-bold tabular-nums text-white select-none">
                {zoomPercent}%
              </span>
              <button
                type="button"
                title="Perbesar"
                disabled={zoomPercent >= 160}
                onClick={() => setZoomPercent((z) => Math.min(160, z + 15))}
                className="p-1.5 text-[#DCE1E5] hover:text-white hover:bg-[#354F67] disabled:opacity-40 cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[4px] border border-[#47647E] bg-[#354F67] text-white text-xs font-bold hover:bg-[#415F7B] transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Download PDF
            </button>

            <PrimaryButton
              type="button"
              disabled={loading || printing || pages.length === 0}
              onClick={handlePrint}
            >
              <Printer className="w-3.5 h-3.5" />
              {printing ? 'Menyiapkan...' : 'Cetak Dokumen'}
            </PrimaryButton>

            <OutlineButton type="button" onClick={onClose}>
              <X className="w-3.5 h-3.5" />
              Tutup
            </OutlineButton>
          </div>
        </div>

        {/* Rendered PDF Pages Canvas Area */}
        <div className="flex-1 overflow-y-auto bg-[#E5E9ED] p-4 sm:p-6">
          {loading ? (
            <div className="h-full flex flex-col items-center justify-center gap-2 text-xs text-[#2B4358]">
              <Loader2 className="w-6 h-6 animate-spin text-[#2196A6]" />
              <span>Memuat pratinjau dokumen PDF...</span>
            </div>
          ) : error ? (
            <div className="max-w-md mx-auto mt-12 bg-white border border-[#DCE1E5] rounded-[4px] p-5 text-center space-y-3">
              <p className="text-xs font-bold text-[#A62828]">{error}</p>
              <PrimaryButton type="button" onClick={handleDownload}>
                <Download className="w-3.5 h-3.5" />
                Download PDF Sekarang
              </PrimaryButton>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-4">
              {pages.map((page) => (
                <div
                  key={page.pageNumber}
                  style={{
                    width: `${Math.round((page.width * zoomPercent) / 100)}px`,
                    maxWidth: '100%',
                  }}
                  className="bg-white border border-[#CBD3DA] shadow-sm rounded-[2px] overflow-hidden"
                >
                  <img
                    src={page.dataUrl}
                    alt={`Halaman ${page.pageNumber}`}
                    className="w-full h-auto block select-none"
                  />
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Hidden same-origin iframe used strictly for printing rendered A4 images */}
        <iframe
          ref={printFrameRef}
          title="Kerangka Cetak Dokumen"
          className="fixed right-0 bottom-0 w-px h-px opacity-0 pointer-events-none border-0"
        />
      </div>
    </div>
  );
}
