import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  Download,
  Eye,
  FileText,
  X,
} from 'lucide-react';
import { apiDownloadBlob, apiFetch, triggerBlobDownload } from '../lib/api.ts';
import type { LoanDocumentSummary, ReturnTransaction } from '../types/sipar.ts';
import { formatDateTimeId } from './StatusText.tsx';
import { PdfPreviewModal } from './ui/PdfPreviewModal.tsx';
import { OutlineButton, PrimaryButton, SecondaryButton } from './ui/SiparUI.tsx';

interface ReturnsViewProps {
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
  onRefreshDashboard: () => void;
  refreshSignal?: number;
}

interface InspectionEntry {
  returnItemId: string;
  condition: 'BAIK' | 'BAIK_DENGAN_CATATAN' | 'RUSAK' | 'TIDAK_LENGKAP';
  completeness: 'LENGKAP' | 'TIDAK_LENGKAP';
  notes: string;
}

export function ReturnsView({
  onNotify,
  onRefreshDashboard,
  refreshSignal = 0,
}: ReturnsViewProps) {
  const [activeTab, setActiveTab] = useState<'pending' | 'history'>('pending');
  const [pendingReturns, setPendingReturns] = useState<ReturnTransaction[]>([]);
  const [completedReturns, setCompletedReturns] = useState<ReturnTransaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [inspectingTx, setInspectingTx] = useState<ReturnTransaction | null>(null);
  const [inspections, setInspections] = useState<Record<string, InspectionEntry>>({});
  const [overallNotes, setOverallNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Latest issued return Berita Acara banner + PDF preview modal
  const [latestIssuedDoc, setLatestIssuedDoc] = useState<LoanDocumentSummary | null>(null);
  const [pdfPreviewBlob, setPdfPreviewBlob] = useState<Blob | null>(null);
  const [pdfPreviewTitle, setPdfPreviewTitle] = useState('');
  const [pdfPreviewFileName, setPdfPreviewFileName] = useState('berita_acara_pengembalian.pdf');

  async function loadReturnsData() {
    setLoading(true);
    try {
      const [pendingRes, historyRes] = await Promise.all([
        apiFetch<{ returns: ReturnTransaction[] }>('/api/loans/returns/pending'),
        apiFetch<{ returns: ReturnTransaction[] }>('/api/loans/returns/history'),
      ]);
      setPendingReturns(pendingRes.returns);
      setCompletedReturns(historyRes.returns);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal memuat data pengembalian arsip.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadReturnsData();
  }, [refreshSignal]);

  function openInspectionModal(tx: ReturnTransaction) {
    const initial: Record<string, InspectionEntry> = {};
    for (const item of tx.items || []) {
      initial[item.id] = {
        returnItemId: item.id,
        condition: 'BAIK',
        completeness: 'LENGKAP',
        notes: '',
      };
    }
    setInspections(initial);
    setOverallNotes('');
    setInspectingTx(tx);
  }

  async function handleConfirmInspection(e: React.FormEvent) {
    e.preventDefault();
    if (!inspectingTx) return;
    setSubmitting(true);
    try {
      const itemsPayload = Object.values(inspections);
      const res = await apiFetch<{
        loanStatus: string;
        remainingCount: number;
        document?: LoanDocumentSummary;
      }>(`/api/loans/returns/${inspectingTx.id}/confirm`, {
        method: 'POST',
        body: JSON.stringify({
          notes: overallNotes.trim() || undefined,
          items: itemsPayload,
        }),
      });
      if (res.document) {
        setLatestIssuedDoc(res.document);
      }
      onNotify(
        'success',
        res.remainingCount === 0
          ? `Pengembalian dikonfirmasi & Berita Acara ${res.document?.documentNumber || ''} diterbitkan.`
          : `Pengembalian sebagian dikonfirmasi (${res.document?.documentNumber || ''}). Sisa ${res.remainingCount} item dipinjam.`
      );
      setInspectingTx(null);
      await loadReturnsData();
      onRefreshDashboard();
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal mengonfirmasi pengembalian.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePreviewPdf(doc: LoanDocumentSummary) {
    try {
      const blob = await apiDownloadBlob(
        `/api/loans/${doc.loanRequestId}/documents/${doc.id}/pdf`
      );
      const safeName = `${doc.documentNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}_rev${doc.revisionNumber}.pdf`;
      setPdfPreviewTitle(`${doc.documentNumber} (Berita Acara Pengembalian)`);
      setPdfPreviewFileName(safeName);
      setPdfPreviewBlob(blob);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal membuka pratinjau Berita Acara Pengembalian.');
    }
  }

  async function handleDownloadPdf(doc: LoanDocumentSummary) {
    try {
      const blob = await apiDownloadBlob(
        `/api/loans/${doc.loanRequestId}/documents/${doc.id}/pdf?download=1`
      );
      const safeName = `${doc.documentNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}_rev${doc.revisionNumber}.pdf`;
      triggerBlobDownload(blob, safeName);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal mengunduh Berita Acara Pengembalian.');
    }
  }

  function closePdfPreview() {
    setPdfPreviewBlob(null);
  }

  return (
    <div className="space-y-4">
      <div className="sipar-card overflow-hidden">
        <div className="px-4 py-3 bg-[#F5F6F7] border-b border-[#DCE1E5] flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-bold text-[#2B4358] uppercase tracking-wide">
            Pemeriksaan & Berita Acara Pengembalian Arsip
          </h2>
          <span className="text-xs font-bold text-[#5F6F7F] tabular-nums">
            {pendingReturns.length} menunggu · {completedReturns.length} selesai
          </span>
        </div>

        <div className="px-4 pt-2 flex items-center gap-6 bg-white">
          <button
            type="button"
            onClick={() => setActiveTab('pending')}
            className={`pb-2.5 pt-1 text-xs font-bold border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'pending'
                ? 'border-[#2196A6] text-[#2196A6]'
                : 'border-transparent text-[#5F6F7F] hover:text-[#2B4358]'
            }`}
          >
            Antrean Pemeriksaan ({pendingReturns.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`pb-2.5 pt-1 text-xs font-bold border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'history'
                ? 'border-[#2196A6] text-[#2196A6]'
                : 'border-transparent text-[#5F6F7F] hover:text-[#2B4358]'
            }`}
          >
            Riwayat & Berita Acara Pengembalian ({completedReturns.length})
          </button>
        </div>
      </div>

      {/* Instant Berita Acara Pengembalian Banner after confirming inspection */}
      {latestIssuedDoc && (
        <div className="bg-[#E9F5EE] border border-[#C2E3D0] rounded-[4px] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs">
            <FileText className="w-4 h-4 text-[#1E6B43] shrink-0" />
            <div>
              <strong className="text-[#1E6B43] block">
                Berita Acara Pengembalian Terbit: {latestIssuedDoc.documentNumber}
              </strong>
              <span className="text-[#344454]">
                Dokumen resmi pengembalian arsip siap dicetak atau diunduh.
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <SecondaryButton
              type="button"
              onClick={() => handlePreviewPdf(latestIssuedDoc)}
              className="px-2.5 py-1 text-[11px]"
            >
              <Eye className="w-3.5 h-3.5" />
              Preview & Cetak
            </SecondaryButton>
            <button
              type="button"
              onClick={() => handleDownloadPdf(latestIssuedDoc)}
              className="px-2.5 py-1 rounded-[4px] bg-[#2B4358] text-white text-[11px] font-bold hover:bg-[#354F67] flex items-center gap-1 cursor-pointer transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              Download PDF
            </button>
            <button
              type="button"
              onClick={() => setLatestIssuedDoc(null)}
              className="p-1 text-[#5F6F7F] hover:text-[#2B4358] cursor-pointer"
              title="Tutup notifikasi"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {activeTab === 'pending' ? (
        <div className="sipar-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#DCE1E5] bg-[#F5F6F7] text-[11px] font-bold text-[#344454]">
                  <th className="py-2.5 px-3">No. Pengembalian</th>
                  <th className="py-2.5 px-3">No. Permohonan</th>
                  <th className="py-2.5 px-3">Peminjam</th>
                  <th className="py-2.5 px-3">Arsip yang Dikembalikan</th>
                  <th className="py-2.5 px-3">Tgl Pengajuan Kembali</th>
                  <th className="py-2.5 px-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE1E5] text-xs bg-white">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-[#5F6F7F]">
                      Memuat antrean pengembalian...
                    </td>
                  </tr>
                ) : pendingReturns.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-[#5F6F7F]">
                      Tidak ada pengajuan pengembalian yang menunggu pemeriksaan fisik.
                    </td>
                  </tr>
                ) : (
                  pendingReturns.map((tx) => (
                    <tr key={tx.id} className="hover:bg-[#F5F6F7] transition-colors">
                      <td className="py-2 px-3 tabular-nums font-bold text-[#2196A6]">
                        {tx.returnNumber}
                      </td>
                      <td className="py-2 px-3 tabular-nums text-[#344454]">
                        {tx.loanRequest?.requestNumber || '-'}
                      </td>
                      <td className="py-2 px-3">
                        <div className="font-bold text-[#2B4358]">
                          {tx.loanRequest?.borrowerName || '-'}
                        </div>
                        <div className="text-[11px] text-[#5F6F7F]">
                          {tx.loanRequest?.borrowerUnitKerja || '-'}
                        </div>
                      </td>
                      <td className="py-2 px-3 tabular-nums font-bold text-[#344454]">
                        {(tx.items || [])
                          .map((i) => i.loanItem?.snapshotKodeArsip || '-')
                          .join(', ')}
                      </td>
                      <td className="py-2 px-3 tabular-nums text-[#5F6F7F]">
                        {formatDateTimeId(tx.returnDate)}
                      </td>
                      <td className="py-2 px-3 text-right">
                        <PrimaryButton
                          type="button"
                          onClick={() => openInspectionModal(tx)}
                          className="px-3 py-1"
                        >
                          <ClipboardCheck className="w-3.5 h-3.5" />
                          Periksa & Terima
                        </PrimaryButton>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="sipar-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#DCE1E5] bg-[#F5F6F7] text-[11px] font-bold text-[#344454]">
                  <th className="py-2.5 px-3">No. Pengembalian</th>
                  <th className="py-2.5 px-3">No. Permohonan</th>
                  <th className="py-2.5 px-3">Peminjam / Pengembali</th>
                  <th className="py-2.5 px-3">Arsip Dikembalikan</th>
                  <th className="py-2.5 px-3">Tgl Dikonfirmasi</th>
                  <th className="py-2.5 px-3 text-right">Berita Acara Pengembalian</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE1E5] text-xs bg-white">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-[#5F6F7F]">
                      Memuat riwayat pengembalian...
                    </td>
                  </tr>
                ) : completedReturns.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-[#5F6F7F]">
                      Belum ada riwayat pengembalian yang dikonfirmasi.
                    </td>
                  </tr>
                ) : (
                  completedReturns.map((tx) => (
                    <tr key={tx.id} className="hover:bg-[#F5F6F7] transition-colors">
                      <td className="py-2 px-3 tabular-nums font-bold text-[#2196A6]">
                        {tx.returnNumber}
                      </td>
                      <td className="py-2 px-3 tabular-nums text-[#344454]">
                        {tx.loanRequest?.requestNumber || '-'}
                      </td>
                      <td className="py-2 px-3">
                        <div className="font-bold text-[#2B4358]">
                          {tx.loanRequest?.borrowerName || '-'}
                        </div>
                        <div className="text-[11px] text-[#5F6F7F]">
                          {tx.loanRequest?.borrowerUnitKerja || '-'}
                        </div>
                      </td>
                      <td className="py-2 px-3 tabular-nums text-[#344454]">
                        {(tx.items || [])
                          .map((i) => i.loanItem?.snapshotKodeArsip || '-')
                          .join(', ')}
                      </td>
                      <td className="py-2 px-3 tabular-nums text-[#5F6F7F]">
                        {formatDateTimeId(tx.confirmedAt || tx.returnDate)}
                      </td>
                      <td className="py-2 px-3 text-right whitespace-nowrap">
                        {tx.document ? (
                          <div className="inline-flex items-center gap-1.5">
                            <SecondaryButton
                              type="button"
                              onClick={() => handlePreviewPdf(tx.document!)}
                              className="px-2.5 py-1 text-[11px]"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              Preview
                            </SecondaryButton>
                            <button
                              type="button"
                              onClick={() => handleDownloadPdf(tx.document!)}
                              className="px-2.5 py-1 rounded-[4px] bg-[#2B4358] text-white text-[11px] font-bold hover:bg-[#354F67] inline-flex items-center gap-1 cursor-pointer transition-colors"
                            >
                              <Download className="w-3.5 h-3.5" />
                              PDF
                            </button>
                          </div>
                        ) : (
                          <span className="text-[#5F6F7F] text-[11px]">-</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modal Pemeriksaan Fisik */}
      {inspectingTx && (
        <div className="fixed inset-0 z-50 bg-[#2B4358]/50 flex items-center justify-center p-4">
          <div className="bg-white border border-[#DCE1E5] rounded-[4px] shadow-lg max-w-3xl w-full max-h-[92vh] flex flex-col overflow-hidden">
            <div className="px-4 py-3 bg-[#2B4358] text-white flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-white">
                  Pemeriksaan Fisik Pengembalian ({inspectingTx.returnNumber})
                </h3>
                <p className="text-[11px] text-[#DCE1E5]">
                  Peminjam: {inspectingTx.loanRequest?.borrowerName} · Transaksi{' '}
                  {inspectingTx.loanRequest?.requestNumber}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectingTx(null)}
                className="p-1 rounded-[4px] text-[#DCE1E5] hover:text-white hover:bg-[#354F67] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmInspection} className="p-5 overflow-y-auto space-y-4 text-xs">
              <div className="space-y-3">
                {(inspectingTx.items || []).map((item) => {
                  const entry = inspections[item.id];
                  if (!entry) return null;
                  return (
                    <div
                      key={item.id}
                      className="p-3.5 rounded-[4px] border border-[#DCE1E5] bg-[#F5F6F7] space-y-2.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="tabular-nums font-bold text-xs text-[#2196A6]">
                          {item.loanItem?.snapshotKodeArsip}
                        </span>
                        <span className="text-[#5F6F7F]">
                          {item.loanItem?.snapshotCategoryName} · {item.loanItem?.snapshotDesa}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div>
                          <label className="block font-bold text-[#344454] mb-1">
                            Kondisi Fisik
                          </label>
                          <select
                            value={entry.condition}
                            onChange={(e) =>
                              setInspections({
                                ...inspections,
                                [item.id]: {
                                  ...entry,
                                  condition: e.target.value as InspectionEntry['condition'],
                                },
                              })
                            }
                            className="sipar-input"
                          >
                            <option value="BAIK">Baik</option>
                            <option value="BAIK_DENGAN_CATATAN">Baik dengan Catatan</option>
                            <option value="RUSAK">Rusak</option>
                            <option value="TIDAK_LENGKAP">Tidak Lengkap</option>
                          </select>
                        </div>
                        <div>
                          <label className="block font-bold text-[#344454] mb-1">
                            Kelengkapan
                          </label>
                          <select
                            value={entry.completeness}
                            onChange={(e) =>
                              setInspections({
                                ...inspections,
                                [item.id]: {
                                  ...entry,
                                  completeness: e.target
                                    .value as InspectionEntry['completeness'],
                                },
                              })
                            }
                            className="sipar-input"
                          >
                            <option value="LENGKAP">Lengkap</option>
                            <option value="TIDAK_LENGKAP">Tidak Lengkap</option>
                          </select>
                        </div>
                        <div>
                          <label className="block font-bold text-[#344454] mb-1">
                            Catatan Pemeriksaan
                          </label>
                          <input
                            type="text"
                            value={entry.notes}
                            onChange={(e) =>
                              setInspections({
                                ...inspections,
                                [item.id]: { ...entry, notes: e.target.value },
                              })
                            }
                            placeholder="Opsional..."
                            className="sipar-input"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div>
                <label className="block font-bold text-[#344454] mb-1">
                  Catatan Petugas Penerima
                </label>
                <input
                  type="text"
                  value={overallNotes}
                  onChange={(e) => setOverallNotes(e.target.value)}
                  placeholder="Catatan serah terima pengembalian..."
                  className="sipar-input"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#DCE1E5]">
                <OutlineButton type="button" onClick={() => setInspectingTx(null)}>
                  Batal
                </OutlineButton>
                <PrimaryButton type="submit" disabled={submitting}>
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {submitting
                    ? 'Memproses...'
                    : 'Konfirmasi Terima & Terbitkan BA Pengembalian'}
                </PrimaryButton>
              </div>
            </form>
          </div>
        </div>
      )}

      <PdfPreviewModal
        isOpen={Boolean(pdfPreviewBlob)}
        title={pdfPreviewTitle}
        pdfBlob={pdfPreviewBlob}
        fileName={pdfPreviewFileName}
        onClose={closePdfPreview}
        onNotify={onNotify}
      />
    </div>
  );
}
