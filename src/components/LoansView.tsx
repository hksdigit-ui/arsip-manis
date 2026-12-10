import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Eye,
  FilePlus2,
  FileText,
  History,
  PackageCheck,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { apiDownloadBlob, apiFetch, triggerBlobDownload } from '../lib/api.ts';
import type { AuthUser, LoanRequest } from '../types/sipar.ts';
import {
  formatDateId,
  formatDateTimeId,
  isLoanOverdue,
  LoanStatusText,
} from './StatusText.tsx';
import { PdfPreviewModal } from './ui/PdfPreviewModal.tsx';
import { OutlineButton, PrimaryButton, SecondaryButton } from './ui/SiparUI.tsx';

interface LoansViewProps {
  user: AuthUser;
  initialFilter?: string;
  initialViewMode?: 'active' | 'trash';
  onViewModeChange?: (mode: 'active' | 'trash') => void;
  selectedLoanId?: string | null;
  onClearSelectedLoan?: () => void;
  onOpenNewLoan: (draft?: LoanRequest | null) => void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
  refreshSignal: number;
}

const FILTER_TABS = [
  { key: 'ALL', label: 'Semua' },
  { key: 'DRAFT', label: 'Draft' },
  { key: 'MENUNGGU_PERSETUJUAN', label: 'Menunggu Persetujuan' },
  { key: 'SIAP_DIAMBIL', label: 'Siap Diambil' },
  { key: 'SEDANG_DIPINJAM', label: 'Sedang Dipinjam' },
  { key: 'MENUNGGU_PENGEMBALIAN', label: 'Menunggu Pengembalian' },
  { key: 'SELESAI', label: 'Selesai' },
  { key: 'DITOLAK', label: 'Ditolak' },
  { key: 'OVERDUE', label: 'Terlambat' },
];

const ACTIVE_CUSTODY_STATUSES = new Set([
  'SIAP_DIAMBIL',
  'DISETUJUI',
  'SEDANG_DIPINJAM',
  'MENUNGGU_PENGEMBALIAN',
]);

function isLoanDeletable(loan: LoanRequest): boolean {
  return !ACTIVE_CUSTODY_STATUSES.has(loan.status);
}

export function LoansView({
  user,
  initialFilter = 'ALL',
  initialViewMode = 'active',
  onViewModeChange,
  selectedLoanId,
  onClearSelectedLoan,
  onOpenNewLoan,
  onNotify,
  refreshSignal,
}: LoansViewProps) {
  const isAdmin = user.roleCode === 'ADMIN_KANTOR';
  const isOfficer = isAdmin || user.roleCode === 'PETUGAS_ARSIP';

  const [viewMode, setViewMode] = useState<'active' | 'trash'>(
    isAdmin ? initialViewMode : 'active'
  );
  const [statusFilter, setStatusFilter] = useState(initialFilter);
  const [loans, setLoans] = useState<LoanRequest[]>([]);
  const [loading, setLoading] = useState(true);

  // Admin-only soft-delete & trash states
  const [activeSelectedIds, setActiveSelectedIds] = useState<string[]>([]);
  const [deleteReason, setDeleteReason] = useState('');
  const [confirmDeleteLoan, setConfirmDeleteLoan] = useState<LoanRequest | null>(null);
  const [confirmBulkDeleteLoans, setConfirmBulkDeleteLoans] = useState(false);

  const [trashLoans, setTrashLoans] = useState<LoanRequest[]>([]);
  const [trashLoading, setTrashLoading] = useState(false);
  const [trashSearch, setTrashSearch] = useState('');
  const [trashSelectedIds, setTrashSelectedIds] = useState<string[]>([]);
  const [confirmPermanentDeleteLoan, setConfirmPermanentDeleteLoan] =
    useState<LoanRequest | null>(null);
  const [confirmBulkPermanentDeleteLoans, setConfirmBulkPermanentDeleteLoans] = useState(false);
  const [trashBusy, setTrashBusy] = useState(false);

  const [detailLoan, setDetailLoan] = useState<LoanRequest | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Action states inside detail modal
  const [rejectReason, setRejectReason] = useState('');
  const [showRejectBox, setShowRejectBox] = useState(false);
  const [handoverNotes, setHandoverNotes] = useState('');
  const [showReviseBox, setShowReviseBox] = useState(false);
  const [reviseReason, setReviseReason] = useState('');
  const [selectedReturnItemIds, setSelectedReturnItemIds] = useState<string[]>([]);
  const [returnNotes, setReturnNotes] = useState('');
  const [actionBusy, setActionBusy] = useState(false);

  // PDF Preview Modal
  const [pdfPreviewBlob, setPdfPreviewBlob] = useState<Blob | null>(null);
  const [pdfPreviewTitle, setPdfPreviewTitle] = useState('');
  const [pdfPreviewFileName, setPdfPreviewFileName] = useState('berita_acara.pdf');

  useEffect(() => {
    setStatusFilter(initialFilter);
  }, [initialFilter]);

  useEffect(() => {
    setViewMode(isAdmin ? initialViewMode : 'active');
  }, [initialViewMode, isAdmin]);

  function switchViewMode(mode: 'active' | 'trash') {
    if (!isAdmin && mode === 'trash') return;
    setViewMode(mode);
    setActiveSelectedIds([]);
    setTrashSelectedIds([]);
    if (onViewModeChange) onViewModeChange(mode);
  }

  async function loadLoans() {
    setLoading(true);
    try {
      const res = await apiFetch<{ loans: LoanRequest[] }>(
        `/api/loans?status=${encodeURIComponent(statusFilter)}`
      );
      setLoans(res.loans);
      setActiveSelectedIds([]);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal memuat daftar peminjaman.');
    } finally {
      setLoading(false);
    }
  }

  async function loadTrashLoans(searchTerm = trashSearch) {
    if (!isAdmin) return;
    setTrashLoading(true);
    try {
      const params = new URLSearchParams();
      if (searchTerm.trim()) params.set('search', searchTerm.trim());
      const res = await apiFetch<{ loans: LoanRequest[] }>(
        `/api/loans/trash${params.toString() ? `?${params.toString()}` : ''}`
      );
      setTrashLoans(res.loans);
      setTrashSelectedIds([]);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal memuat Log Peminjaman Terhapus.');
    } finally {
      setTrashLoading(false);
    }
  }

  async function openLoanDetail(loanId: string) {
    setDetailLoading(true);
    setShowRejectBox(false);
    setRejectReason('');
    setShowReviseBox(false);
    setReviseReason('');
    setSelectedReturnItemIds([]);
    setReturnNotes('');
    try {
      const res = await apiFetch<{ loan: LoanRequest }>(`/api/loans/${loanId}`);
      setDetailLoan(res.loan);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal memuat detail transaksi.');
    } finally {
      setDetailLoading(false);
    }
  }

  useEffect(() => {
    if (viewMode === 'active') {
      loadLoans();
    } else if (isAdmin) {
      loadTrashLoans();
    }
  }, [statusFilter, refreshSignal, viewMode, isAdmin]);

  useEffect(() => {
    if (selectedLoanId) {
      openLoanDetail(selectedLoanId);
    }
  }, [selectedLoanId]);

  function closeDetail() {
    setDetailLoan(null);
    if (onClearSelectedLoan) onClearSelectedLoan();
  }

  async function handleSubmitDraft(loanId: string) {
    setActionBusy(true);
    try {
      await apiFetch(`/api/loans/${loanId}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'SUBMIT' }),
      });
      onNotify('success', 'Permohonan berhasil diajukan untuk persetujuan Petugas Arsip.');
      await loadLoans();
      await openLoanDetail(loanId);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal mengajukan permohonan.');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleCancelDraft(loanId: string) {
    setActionBusy(true);
    try {
      await apiFetch(`/api/loans/${loanId}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'CANCEL' }),
      });
      onNotify('info', 'Draft permohonan telah dibatalkan.');
      closeDetail();
      await loadLoans();
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal membatalkan draft.');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleApprove(loanId: string) {
    setActionBusy(true);
    try {
      const res = await apiFetch<{ document: { documentNumber: string } }>(
        `/api/loans/${loanId}/approve`,
        { method: 'POST', body: JSON.stringify({}) }
      );
      onNotify(
        'success',
        `Permohonan disetujui! Berita Acara ${res.document.documentNumber} berhasil diterbitkan.`
      );
      await loadLoans();
      await openLoanDetail(loanId);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal menyetujui permohonan.');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleReject(loanId: string) {
    if (rejectReason.trim().length < 3) {
      onNotify('error', 'Alasan penolakan wajib diisi.');
      return;
    }
    setActionBusy(true);
    try {
      await apiFetch(`/api/loans/${loanId}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason: rejectReason.trim() }),
      });
      onNotify('info', 'Permohonan telah ditolak dengan alasan tercatat.');
      await loadLoans();
      await openLoanDetail(loanId);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal menolak permohonan.');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleHandover(loanId: string) {
    setActionBusy(true);
    try {
      await apiFetch(`/api/loans/${loanId}/handover`, {
        method: 'POST',
        body: JSON.stringify({ notes: handoverNotes.trim() }),
      });
      onNotify('success', 'Penyerahan fisik arsip tercatat. Status menjadi Sedang Dipinjam.');
      setHandoverNotes('');
      await loadLoans();
      await openLoanDetail(loanId);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal mencatat penyerahan fisik.');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleReviseDocument(loanId: string) {
    if (reviseReason.trim().length < 3) {
      onNotify('error', 'Alasan revisi Berita Acara wajib diisi.');
      return;
    }
    setActionBusy(true);
    try {
      const res = await apiFetch<{ document: { revisionNumber: number } }>(
        `/api/loans/${loanId}/documents/revise`,
        {
          method: 'POST',
          body: JSON.stringify({ reason: reviseReason.trim() }),
        }
      );
      onNotify('success', `Revisi ke-${res.document.revisionNumber} Berita Acara diterbitkan.`);
      setShowReviseBox(false);
      setReviseReason('');
      await openLoanDetail(loanId);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal menerbitkan revisi Berita Acara.');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleRequestReturn(loanId: string) {
    if (selectedReturnItemIds.length === 0) {
      onNotify('error', 'Pilih minimal 1 arsip yang akan dikembalikan.');
      return;
    }
    setActionBusy(true);
    try {
      const res = await apiFetch<{ returnTransaction: { returnNumber: string } }>(
        `/api/loans/${loanId}/return-request`,
        {
          method: 'POST',
          body: JSON.stringify({
            loanItemIds: selectedReturnItemIds,
            notes: returnNotes.trim() || undefined,
          }),
        }
      );
      onNotify(
        'success',
        `Pengajuan pengembalian ${res.returnTransaction.returnNumber} tercatat dan menunggu pemeriksaan fisik Petugas Arsip.`
      );
      setSelectedReturnItemIds([]);
      setReturnNotes('');
      await loadLoans();
      await openLoanDetail(loanId);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal mengajukan pengembalian.');
    } finally {
      setActionBusy(false);
    }
  }

  async function handlePreviewPdf(
    loanId: string,
    docId: string,
    label: string,
    docNumber?: string,
    rev?: number
  ) {
    try {
      const blob = await apiDownloadBlob(`/api/loans/${loanId}/documents/${docId}/pdf`);
      const safeName = docNumber
        ? `${docNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}_rev${rev ?? 1}.pdf`
        : 'berita_acara.pdf';
      setPdfPreviewTitle(label);
      setPdfPreviewFileName(safeName);
      setPdfPreviewBlob(blob);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal membuka pratinjau PDF.');
    }
  }

  async function handleDownloadPdf(
    loanId: string,
    docId: string,
    docNumber: string,
    rev: number
  ) {
    try {
      const blob = await apiDownloadBlob(
        `/api/loans/${loanId}/documents/${docId}/pdf?download=1`
      );
      const safeName = `${docNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}_rev${rev}.pdf`;
      triggerBlobDownload(blob, safeName);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal mengunduh PDF.');
    }
  }

  function closePdfPreview() {
    setPdfPreviewBlob(null);
  }

  function toggleReturnItem(id: string) {
    setSelectedReturnItemIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  function toggleAllReturnItems(returnableIds: string[], selectAll: boolean) {
    if (selectAll) {
      setSelectedReturnItemIds(returnableIds);
    } else {
      setSelectedReturnItemIds([]);
    }
  }

  async function executeSingleDeleteLoan() {
    if (!isAdmin || !confirmDeleteLoan) return;
    setTrashBusy(true);
    try {
      await apiFetch(`/api/loans/${confirmDeleteLoan.id}`, {
        method: 'DELETE',
        body: JSON.stringify({
          reason: deleteReason.trim() || undefined,
        }),
      });
      onNotify(
        'success',
        `Log peminjaman ${confirmDeleteLoan.requestNumber} dipindahkan ke Log Peminjaman Terhapus.`
      );
      if (detailLoan?.id === confirmDeleteLoan.id) {
        closeDetail();
      }
      setConfirmDeleteLoan(null);
      setDeleteReason('');
      await loadLoans();
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal menghapus log peminjaman.');
    } finally {
      setTrashBusy(false);
    }
  }

  async function executeBulkDeleteLoans() {
    if (!isAdmin || activeSelectedIds.length === 0) return;
    setTrashBusy(true);
    try {
      const res = await apiFetch<{ deletedCount: number }>('/api/loans/bulk-delete', {
        method: 'POST',
        body: JSON.stringify({
          ids: activeSelectedIds,
          reason: deleteReason.trim() || undefined,
        }),
      });
      onNotify(
        'success',
        `${res.deletedCount} log peminjaman dipindahkan ke Log Peminjaman Terhapus.`
      );
      setConfirmBulkDeleteLoans(false);
      setDeleteReason('');
      setActiveSelectedIds([]);
      await loadLoans();
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal menghapus log peminjaman terpilih.');
    } finally {
      setTrashBusy(false);
    }
  }

  async function handleRestoreLoan(loan: LoanRequest) {
    if (!isAdmin) return;
    setTrashBusy(true);
    try {
      await apiFetch(`/api/loans/${loan.id}/restore`, { method: 'POST', body: JSON.stringify({}) });
      onNotify('success', `Log peminjaman ${loan.requestNumber} berhasil dipulihkan.`);
      await loadTrashLoans();
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal memulihkan log peminjaman.');
    } finally {
      setTrashBusy(false);
    }
  }

  async function handleBulkRestoreLoans() {
    if (!isAdmin || trashSelectedIds.length === 0) return;
    setTrashBusy(true);
    try {
      const res = await apiFetch<{ restoredCount: number }>('/api/loans/bulk-restore', {
        method: 'POST',
        body: JSON.stringify({ ids: trashSelectedIds }),
      });
      onNotify('success', `${res.restoredCount} log peminjaman berhasil dipulihkan.`);
      setTrashSelectedIds([]);
      await loadTrashLoans();
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal memulihkan log peminjaman terpilih.');
    } finally {
      setTrashBusy(false);
    }
  }

  async function executeSinglePermanentDeleteLoan() {
    if (!isAdmin || !confirmPermanentDeleteLoan) return;
    setTrashBusy(true);
    try {
      await apiFetch(`/api/loans/${confirmPermanentDeleteLoan.id}/permanent`, {
        method: 'DELETE',
      });
      onNotify(
        'success',
        `Log peminjaman ${confirmPermanentDeleteLoan.requestNumber} dihapus secara permanen.`
      );
      setConfirmPermanentDeleteLoan(null);
      await loadTrashLoans();
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal menghapus log peminjaman secara permanen.');
    } finally {
      setTrashBusy(false);
    }
  }

  async function executeBulkPermanentDeleteLoans() {
    if (!isAdmin || trashSelectedIds.length === 0) return;
    setTrashBusy(true);
    try {
      const res = await apiFetch<{ purgedCount: number }>('/api/loans/bulk-permanent-delete', {
        method: 'POST',
        body: JSON.stringify({ ids: trashSelectedIds }),
      });
      onNotify(
        'success',
        `${res.purgedCount} log peminjaman berhasil dihapus secara permanen.`
      );
      setConfirmBulkPermanentDeleteLoans(false);
      setTrashSelectedIds([]);
      await loadTrashLoans();
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal menghapus log peminjaman secara permanen.');
    } finally {
      setTrashBusy(false);
    }
  }

  const deletableVisibleIds = loans.filter(isLoanDeletable).map((l) => l.id);

  return (
    <div className="space-y-4">
      {isAdmin && (
        <div className="flex items-center gap-1 border-b border-[#DCE1E5] bg-white px-4 rounded-[4px] border">
          <button
            type="button"
            onClick={() => switchViewMode('active')}
            className={`px-3 py-2.5 text-xs font-bold border-b-2 transition-colors cursor-pointer ${
              viewMode === 'active'
                ? 'border-[#2196A6] text-[#2196A6]'
                : 'border-transparent text-[#5F6F7F] hover:text-[#2B4358]'
            }`}
          >
            Log Peminjaman Aktif
          </button>
          <button
            type="button"
            onClick={() => switchViewMode('trash')}
            className={`inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-bold border-b-2 transition-colors cursor-pointer ${
              viewMode === 'trash'
                ? 'border-[#A62828] text-[#A62828]'
                : 'border-transparent text-[#5F6F7F] hover:text-[#2B4358]'
            }`}
          >
            <Trash2 className="w-3.5 h-3.5" />
            Log Peminjaman Terhapus
          </button>
        </div>
      )}

      {isAdmin && viewMode === 'trash' ? (
        <>
          <div className="sipar-card overflow-hidden">
            <div className="px-4 py-3 bg-[#F5F6F7] border-b border-[#DCE1E5] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
              <div>
                <h2 className="text-sm font-bold text-[#2B4358] uppercase tracking-wide">
                  Log Peminjaman Terhapus (Khusus Admin Kantor)
                </h2>
                <p className="text-[11px] text-[#5F6F7F] mt-0.5">
                  Log yang dihapus sementara masih tersimpan di sini hingga dipulihkan atau dihapus permanen.
                </p>
              </div>
              <OutlineButton
                type="button"
                disabled={trashLoading}
                onClick={() => loadTrashLoans()}
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Muat Ulang
              </OutlineButton>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                loadTrashLoans(trashSearch);
              }}
              className="p-3 bg-white flex flex-col sm:flex-row gap-2"
            >
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-[#5F6F7F] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={trashSearch}
                  onChange={(e) => setTrashSearch(e.target.value)}
                  placeholder="Cari nomor permohonan, nama peminjam, NIP, atau keperluan..."
                  className="sipar-input pl-8 w-full"
                />
              </div>
              <PrimaryButton type="submit" disabled={trashLoading}>
                <Search className="w-3.5 h-3.5" />
                Cari
              </PrimaryButton>
            </form>
          </div>

          {trashSelectedIds.length > 0 && (
            <div className="sipar-card px-4 py-2.5 bg-[#EEF5F9] border-[#C3D8E6] flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#2B4358]">
                <strong className="tabular-nums text-[#2196A6]">{trashSelectedIds.length}</strong>{' '}
                log peminjaman terhapus dipilih
              </span>
              <div className="flex items-center gap-2">
                <OutlineButton
                  type="button"
                  disabled={trashBusy}
                  onClick={() => setTrashSelectedIds([])}
                >
                  Batal Pilih
                </OutlineButton>
                <PrimaryButton
                  type="button"
                  disabled={trashBusy}
                  onClick={handleBulkRestoreLoans}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Pulihkan ({trashSelectedIds.length})
                </PrimaryButton>
                <button
                  type="button"
                  disabled={trashBusy}
                  onClick={() => setConfirmBulkPermanentDeleteLoans(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[4px] bg-[#A62828] text-white text-xs font-bold hover:bg-[#8E1F1F] cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Hapus Permanen ({trashSelectedIds.length})
                </button>
              </div>
            </div>
          )}

          <div className="sipar-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#DCE1E5] bg-[#F5F6F7] text-[11px] font-bold text-[#344454]">
                    <th className="py-2.5 pl-3.5 pr-2 w-9">
                      <input
                        type="checkbox"
                        title="Pilih semua log terhapus"
                        checked={
                          trashLoans.length > 0 &&
                          trashLoans.every((l) => trashSelectedIds.includes(l.id))
                        }
                        onChange={(e) => {
                          if (e.target.checked) {
                            setTrashSelectedIds(trashLoans.map((l) => l.id));
                          } else {
                            setTrashSelectedIds([]);
                          }
                        }}
                        className="rounded-[2px] border-[#DCE1E5] accent-[#2196A6] cursor-pointer"
                      />
                    </th>
                    <th className="py-2.5 px-3">No. Permohonan</th>
                    <th className="py-2.5 px-3">Peminjam</th>
                    <th className="py-2.5 px-3">Arsip & Keperluan</th>
                    <th className="py-2.5 px-3">Status Terakhir</th>
                    <th className="py-2.5 px-3">Dihapus Oleh & Waktu</th>
                    <th className="py-2.5 px-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DCE1E5] text-xs bg-white">
                  {trashLoading ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-[#5F6F7F]">
                        Memuat Log Peminjaman Terhapus...
                      </td>
                    </tr>
                  ) : trashLoans.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-[#5F6F7F]">
                        Tidak ada log peminjaman di menu Log Peminjaman Terhapus.
                      </td>
                    </tr>
                  ) : (
                    trashLoans.map((loan) => {
                      const checked = trashSelectedIds.includes(loan.id);
                      return (
                        <tr
                          key={loan.id}
                          className={checked ? 'bg-[#EEF5F9]/60' : 'hover:bg-[#F5F6F7]'}
                        >
                          <td className="py-2 pl-3.5 pr-2">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setTrashSelectedIds((prev) => [...prev, loan.id]);
                                } else {
                                  setTrashSelectedIds((prev) =>
                                    prev.filter((id) => id !== loan.id)
                                  );
                                }
                              }}
                              className="rounded-[2px] border-[#DCE1E5] accent-[#2196A6] cursor-pointer"
                            />
                          </td>
                          <td className="py-2 px-3 tabular-nums font-bold text-[#2196A6] whitespace-nowrap">
                            {loan.requestNumber}
                          </td>
                          <td className="py-2 px-3">
                            <div className="font-bold text-[#2B4358]">{loan.borrowerName}</div>
                            <div className="text-[11px] text-[#5F6F7F] tabular-nums">
                              {loan.borrowerNip}
                            </div>
                          </td>
                          <td className="py-2 px-3">
                            <div className="tabular-nums font-bold text-[#344454]">
                              {loan.items.map((i) => i.snapshotKodeArsip).join(', ') || '-'}
                            </div>
                            <div className="text-[11px] text-[#5F6F7F] max-w-xs truncate">
                              {loan.purpose}
                            </div>
                          </td>
                          <td className="py-2 px-3">
                            <LoanStatusText status={loan.status} />
                          </td>
                          <td className="py-2 px-3">
                            <div className="font-bold text-[#2B4358]">
                              {loan.deletedByName || 'Admin Kantor'}
                            </div>
                            <div className="text-[11px] tabular-nums text-[#5F6F7F]">
                              {loan.deletedAt ? formatDateTimeId(loan.deletedAt) : '-'}
                            </div>
                            {loan.deleteReason && (
                              <div className="text-[11px] text-[#A62828] mt-0.5">
                                Alasan: {loan.deleteReason}
                              </div>
                            )}
                          </td>
                          <td className="py-2 px-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <SecondaryButton
                                type="button"
                                disabled={trashBusy}
                                onClick={() => handleRestoreLoan(loan)}
                                className="px-2.5 py-1 text-[11px]"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                Pulihkan
                              </SecondaryButton>
                              <button
                                type="button"
                                disabled={trashBusy}
                                onClick={() => setConfirmPermanentDeleteLoan(loan)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[4px] border border-[#F2C6C4] bg-white text-[#A62828] text-[11px] font-bold hover:bg-[#FBEAE9] cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                Hapus Permanen
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : (
        <>
      {/* Header & Clean Underline Filter Tabs */}
      <div className="sipar-card overflow-hidden">
        <div className="px-4 py-3 bg-[#F5F6F7] border-b border-[#DCE1E5] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
          <h2 className="text-sm font-bold text-[#2B4358] uppercase tracking-wide">
            {isOfficer ? 'Daftar Transaksi Peminjaman Arsip' : 'Permohonan & Pinjaman Saya'}
          </h2>
          <PrimaryButton type="button" onClick={() => onOpenNewLoan(null)}>
            <FilePlus2 className="w-3.5 h-3.5" />
            Ajukan Peminjaman Baru
          </PrimaryButton>
        </div>

        <div className="px-4 pt-2 flex items-center gap-5 overflow-x-auto bg-white">
          {FILTER_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setStatusFilter(t.key)}
              className={`pb-2.5 pt-1 text-xs font-bold border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                statusFilter === t.key
                  ? 'border-[#2196A6] text-[#2196A6]'
                  : 'border-transparent text-[#5F6F7F] hover:text-[#2B4358]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {isAdmin && activeSelectedIds.length > 0 && (
        <div className="sipar-card px-4 py-2.5 bg-[#FBEAE9] border-[#F2C6C4] flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold text-[#2B4358]">
            <strong className="tabular-nums text-[#A62828]">{activeSelectedIds.length}</strong> log
            peminjaman dipilih untuk dihapus
          </span>
          <div className="flex items-center gap-2">
            <OutlineButton
              type="button"
              disabled={trashBusy}
              onClick={() => setActiveSelectedIds([])}
            >
              Batal Pilih
            </OutlineButton>
            <button
              type="button"
              disabled={trashBusy}
              onClick={() => {
                setDeleteReason('');
                setConfirmBulkDeleteLoans(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[4px] bg-[#A62828] text-white text-xs font-bold hover:bg-[#8E1F1F] cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Hapus Log Terpilih ({activeSelectedIds.length})
            </button>
          </div>
        </div>
      )}

      {/* Table */}
      <div className="sipar-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#DCE1E5] bg-[#F5F6F7] text-[11px] font-bold text-[#344454]">
                {isAdmin && (
                  <th className="py-2.5 pl-3.5 pr-2 w-9">
                    <input
                      type="checkbox"
                      title="Pilih semua log yang dapat dihapus"
                      disabled={deletableVisibleIds.length === 0}
                      checked={
                        deletableVisibleIds.length > 0 &&
                        deletableVisibleIds.every((id) => activeSelectedIds.includes(id))
                      }
                      onChange={(e) => {
                        if (e.target.checked) {
                          setActiveSelectedIds(deletableVisibleIds);
                        } else {
                          setActiveSelectedIds([]);
                        }
                      }}
                      className="rounded-[2px] border-[#DCE1E5] accent-[#2196A6] cursor-pointer disabled:opacity-40"
                    />
                  </th>
                )}
                <th className="py-2.5 px-3">No. Permohonan</th>
                <th className="py-2.5 px-3">Peminjam</th>
                <th className="py-2.5 px-3">Arsip Dipinjam</th>
                <th className="py-2.5 px-3">Keperluan</th>
                <th className="py-2.5 px-3">Tgl Ajuan / Kembali</th>
                <th className="py-2.5 px-3">Berita Acara</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE1E5] text-xs bg-white">
              {loading ? (
                <tr>
                  <td colSpan={isAdmin ? 9 : 8} className="py-8 text-center text-[#5F6F7F]">
                    Memuat transaksi peminjaman...
                  </td>
                </tr>
              ) : loans.length === 0 ? (
                <tr>
                  <td colSpan={isAdmin ? 9 : 8} className="py-8 text-center text-[#5F6F7F]">
                    Belum ada transaksi pada filter status ini.
                  </td>
                </tr>
              ) : (
                loans.map((loan) => {
                  const latestDoc = loan.documents?.find((d) => d.isLatest) || loan.documents?.[0];
                  const overdue = isLoanOverdue(loan);
                  const deletable = isAdmin && isLoanDeletable(loan);
                  const isChecked = activeSelectedIds.includes(loan.id);
                  return (
                    <tr
                      key={loan.id}
                      className={`transition-colors ${
                        isChecked ? 'bg-[#EEF5F9]/60' : 'hover:bg-[#F5F6F7]'
                      }`}
                    >
                      {isAdmin && (
                        <td className="py-2 pl-3.5 pr-2">
                          <input
                            type="checkbox"
                            disabled={!deletable}
                            title={
                              deletable
                                ? 'Pilih log untuk dihapus'
                                : 'Log aktif (Siap Diambil / Sedang Dipinjam / Menunggu Pengembalian) tidak dapat dihapus'
                            }
                            checked={isChecked}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setActiveSelectedIds((prev) => [...prev, loan.id]);
                              } else {
                                setActiveSelectedIds((prev) =>
                                  prev.filter((id) => id !== loan.id)
                                );
                              }
                            }}
                            className="rounded-[2px] border-[#DCE1E5] accent-[#2196A6] cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                          />
                        </td>
                      )}
                      <td className="py-2 px-3 tabular-nums font-bold text-[#2196A6] whitespace-nowrap">
                        {loan.requestNumber}
                      </td>
                      <td className="py-2 px-3">
                        <div className="font-bold text-[#2B4358]">{loan.borrowerName}</div>
                        <div className="text-[11px] text-[#5F6F7F] tabular-nums">
                          {loan.borrowerNip}
                        </div>
                      </td>
                      <td className="py-2 px-3">
                        <div className="tabular-nums font-bold text-[#344454]">
                          {loan.items.map((i) => i.snapshotKodeArsip).join(', ')}
                        </div>
                        <div className="text-[11px] text-[#5F6F7F]">
                          {loan.items.length} item arsip
                        </div>
                      </td>
                      <td className="py-2 px-3 text-[#344454] max-w-xs truncate">
                        {loan.purpose}
                      </td>
                      <td className="py-2 px-3 tabular-nums text-[#5F6F7F] whitespace-nowrap">
                        <div>{formatDateId(loan.requestDate)}</div>
                        <div className="text-[11px] text-[#5F6F7F]">
                          s/d {formatDateId(loan.plannedReturnDate)}
                        </div>
                      </td>
                      <td className="py-2 px-3 tabular-nums whitespace-nowrap">
                        {latestDoc ? (
                          <span className="text-[#337FAE] font-bold">
                            {latestDoc.documentNumber}
                          </span>
                        ) : (
                          <span className="text-[#5F6F7F]">Belum terbit</span>
                        )}
                      </td>
                      <td className="py-2 px-3">
                        <LoanStatusText status={loan.status} overdue={overdue} />
                      </td>
                      <td className="py-2 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <SecondaryButton
                            type="button"
                            onClick={() => openLoanDetail(loan.id)}
                            className="px-2.5 py-1 text-[11px]"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Detail & Proses
                          </SecondaryButton>
                          {isAdmin && (
                            <button
                              type="button"
                              disabled={!deletable}
                              title={
                                deletable
                                  ? 'Hapus log peminjaman ke Log Terhapus'
                                  : 'Tidak dapat menghapus log yang masih aktif dipinjam/siap diambil'
                              }
                              onClick={() => {
                                setDeleteReason('');
                                setConfirmDeleteLoan(loan);
                              }}
                              className="p-1.5 rounded-[4px] border border-[#DCE1E5] text-[#5F6F7F] hover:text-[#A62828] hover:border-[#F2C6C4] hover:bg-[#FBEAE9] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
        </>
      )}

      {/* Loan Detail Modal */}
      {(detailLoan || detailLoading) && (
        <div className="fixed inset-0 z-50 bg-[#2B4358]/50 flex items-center justify-center p-4">
          <div className="bg-white border border-[#DCE1E5] rounded-[4px] shadow-lg max-w-4xl w-full max-h-[92vh] flex flex-col overflow-hidden">
            {detailLoading || !detailLoan ? (
              <div className="py-12 text-center text-xs text-[#5F6F7F]">
                Memuat detail transaksi...
              </div>
            ) : (
              <>
                <div className="px-4 py-3 bg-[#2B4358] text-white flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <h3 className="text-sm font-bold tabular-nums text-white">
                        {detailLoan.requestNumber}
                      </h3>
                      <LoanStatusText
                        status={detailLoan.status}
                        overdue={isLoanOverdue(detailLoan)}
                      />
                    </div>
                    <p className="text-[11px] text-[#DCE1E5] mt-1">
                      Diajukan {formatDateTimeId(detailLoan.requestDate)} · Rencana kembali{' '}
                      <strong className="tabular-nums text-white">
                        {formatDateId(detailLoan.plannedReturnDate)}
                      </strong>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={closeDetail}
                    className="p-1 rounded-[4px] text-[#DCE1E5] hover:text-white hover:bg-[#354F67] cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="p-5 overflow-y-auto space-y-4">
                  {/* Borrower & Purpose Info */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2.5 text-xs bg-[#F5F6F7] p-4 rounded-[4px] border border-[#DCE1E5]">
                    <div>
                      <span className="text-[#5F6F7F] block">Peminjam</span>
                      <strong className="text-[#2B4358]">{detailLoan.borrowerName}</strong>
                    </div>
                    <div>
                      <span className="text-[#5F6F7F] block">NIP</span>
                      <span className="tabular-nums font-bold text-[#2196A6]">
                        {detailLoan.borrowerNip}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#5F6F7F] block">Jabatan</span>
                      <span className="text-[#344454]">{detailLoan.borrowerJabatan}</span>
                    </div>
                    <div>
                      <span className="text-[#5F6F7F] block">Unit Kerja</span>
                      <span className="text-[#344454]">{detailLoan.borrowerUnitKerja}</span>
                    </div>
                    <div className="md:col-span-2 pt-2 border-t border-[#DCE1E5]">
                      <span className="text-[#5F6F7F] block">Keperluan</span>
                      <p className="text-[#344454] font-bold mt-0.5">{detailLoan.purpose}</p>
                      {detailLoan.notes && (
                        <p className="text-[#5F6F7F] mt-1">Catatan: {detailLoan.notes}</p>
                      )}
                      {detailLoan.rejectionReason && (
                        <p className="text-[#A62828] font-bold mt-1">
                          Alasan Penolakan: {detailLoan.rejectionReason}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Borrowed Items Table (with partial return checkboxes when active) */}
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                      <h4 className="text-xs font-bold text-[#2B4358] uppercase tracking-wide">
                        Rincian Item Arsip ({detailLoan.items.length} item)
                      </h4>
                      {(detailLoan.status === 'SEDANG_DIPINJAM' ||
                        detailLoan.status === 'MENUNGGU_PENGEMBALIAN') && (
                        <span className="text-[11px] text-[#5F6F7F]">
                          Centang item yang ingin dikembalikan (mendukung pengembalian bertahap BT/SU)
                        </span>
                      )}
                    </div>
                    <div className="overflow-x-auto border border-[#DCE1E5] rounded-[4px] bg-white">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead className="bg-[#F5F6F7] border-b border-[#DCE1E5] text-[11px] text-[#344454] font-bold">
                          <tr>
                            {(detailLoan.status === 'SEDANG_DIPINJAM' ||
                              detailLoan.status === 'MENUNGGU_PENGEMBALIAN') && (
                              <th className="py-2 px-3 whitespace-nowrap">
                                {(() => {
                                  const returnableIds = detailLoan.items
                                    .filter((it) => it.itemStatus === 'DIPINJAM')
                                    .map((it) => it.id);
                                  if (returnableIds.length === 0) return 'Pilih';
                                  const allChecked = returnableIds.every((id) =>
                                    selectedReturnItemIds.includes(id)
                                  );
                                  return (
                                    <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                                      <input
                                        type="checkbox"
                                        checked={allChecked}
                                        onChange={(e) =>
                                          toggleAllReturnItems(returnableIds, e.target.checked)
                                        }
                                        className="rounded-[3px] border-[#DCE1E5] accent-[#2196A6] cursor-pointer"
                                      />
                                      <span>Pilih Semua</span>
                                    </label>
                                  );
                                })()}
                              </th>
                            )}
                            <th className="py-2 px-3">Kode</th>
                            <th className="py-2 px-3">Jenis</th>
                            <th className="py-2 px-3">Desa / Kecamatan</th>
                            <th className="py-2 px-3">No. Hak / SU</th>
                            <th className="py-2 px-3">Status Item</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#DCE1E5]">
                          {detailLoan.items.map((item) => {
                            const canSelectReturn =
                              (detailLoan.status === 'SEDANG_DIPINJAM' ||
                                detailLoan.status === 'MENUNGGU_PENGEMBALIAN') &&
                              item.itemStatus === 'DIPINJAM';
                            return (
                              <tr key={item.id} className="hover:bg-[#F5F6F7]">
                                {(detailLoan.status === 'SEDANG_DIPINJAM' ||
                                  detailLoan.status === 'MENUNGGU_PENGEMBALIAN') && (
                                  <td className="py-2 px-3">
                                    {canSelectReturn && (
                                      <input
                                        type="checkbox"
                                        checked={selectedReturnItemIds.includes(item.id)}
                                        onChange={() => toggleReturnItem(item.id)}
                                        className="rounded-[3px] border-[#DCE1E5] accent-[#2196A6] cursor-pointer"
                                      />
                                    )}
                                  </td>
                                )}
                                <td className="py-2 px-3 tabular-nums font-bold text-[#2196A6]">
                                  {item.snapshotKodeArsip}
                                </td>
                                <td className="py-2 px-3 text-[#344454]">
                                  {item.snapshotCategoryName}
                                </td>
                                <td className="py-2 px-3 text-[#344454]">
                                  {item.snapshotDesa} / {item.snapshotKecamatan}
                                </td>
                                <td className="py-2 px-3 tabular-nums text-[#344454]">
                                  {item.snapshotNomorHak || '-'} ·{' '}
                                  {item.snapshotNomorSu || 'Tanpa SU'}
                                </td>
                                <td className="py-2 px-3">
                                  <LoanStatusText status={item.itemStatus} />
                                  {item.returnCondition && (
                                    <span className="block text-[11px] text-[#5F6F7F] mt-0.5">
                                      Kondisi: {item.returnCondition}
                                    </span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Partial / Full Return Request Box */}
                    {selectedReturnItemIds.length > 0 && (
                      <div className="mt-3 p-3 rounded-[4px] border border-[#C3D8E6] bg-[#EEF5F9] flex flex-col sm:flex-row sm:items-center gap-2.5">
                        <input
                          type="text"
                          value={returnNotes}
                          onChange={(e) => setReturnNotes(e.target.value)}
                          placeholder="Catatan pengembalian (opsional)..."
                          className="sipar-input flex-1"
                        />
                        <PrimaryButton
                          type="button"
                          disabled={actionBusy}
                          onClick={() => handleRequestReturn(detailLoan.id)}
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Ajukan Pengembalian ({selectedReturnItemIds.length} Item)
                        </PrimaryButton>
                      </div>
                    )}
                  </div>

                  {/* Action Bars by Role & Status */}
                  {detailLoan.status === 'DRAFT' &&
                    (detailLoan.borrowerId === user.id || user.roleCode === 'ADMIN_KANTOR') && (
                      <div className="flex flex-wrap justify-end gap-2 p-3.5 rounded-[4px] bg-[#F5F6F7] border border-[#DCE1E5]">
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => handleCancelDraft(detailLoan.id)}
                          className="px-3 py-1.5 rounded-[4px] border border-[#F2C6C4] bg-white text-[#A62828] text-xs font-bold hover:bg-[#FBEAE9] cursor-pointer"
                        >
                          Batalkan Draft
                        </button>
                        <SecondaryButton
                          type="button"
                          disabled={actionBusy}
                          onClick={() => {
                            const draftCopy = detailLoan;
                            closeDetail();
                            onOpenNewLoan(draftCopy);
                          }}
                        >
                          Edit Daftar Arsip
                        </SecondaryButton>
                        <PrimaryButton
                          type="button"
                          disabled={actionBusy}
                          onClick={() => handleSubmitDraft(detailLoan.id)}
                        >
                          <Send className="w-3.5 h-3.5" />
                          Ajukan Permohonan Sekarang
                        </PrimaryButton>
                      </div>
                    )}

                  {isOfficer && detailLoan.status === 'MENUNGGU_PERSETUJUAN' && (
                    <div className="p-3.5 rounded-[4px] bg-[#FEF6DC] border border-[#F2DC96] space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[#2B4358]">
                          Tindakan Persetujuan Petugas Arsip
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => setShowRejectBox(!showRejectBox)}
                            className="px-3 py-1.5 rounded-[4px] border border-[#F2C6C4] bg-white text-[#A62828] text-xs font-bold hover:bg-[#FBEAE9] flex items-center gap-1.5 cursor-pointer"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Tolak Permohonan
                          </button>
                          <PrimaryButton
                            type="button"
                            disabled={actionBusy}
                            onClick={() => handleApprove(detailLoan.id)}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Setujui & Terbitkan Berita Acara
                          </PrimaryButton>
                        </div>
                      </div>

                      {showRejectBox && (
                        <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-[#F2DC96]">
                          <input
                            type="text"
                            value={rejectReason}
                            onChange={(e) => setRejectReason(e.target.value)}
                            placeholder="Tuliskan alasan penolakan (wajib)..."
                            className="sipar-input flex-1"
                          />
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => handleReject(detailLoan.id)}
                            className="px-3.5 py-1.5 rounded-[4px] bg-[#B91C1C] text-white text-xs font-bold hover:bg-[#991B1B] shrink-0 cursor-pointer"
                          >
                            Konfirmasi Tolak
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {isOfficer &&
                    (detailLoan.status === 'SIAP_DIAMBIL' ||
                      detailLoan.status === 'DISETUJUI') && (
                      <div className="p-3.5 rounded-[4px] bg-[#EEF5F9] border border-[#C3D8E6] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex-1">
                          <p className="text-xs font-bold text-[#2B4358]">
                            Serah Terima Fisik Arsip
                          </p>
                          <p className="text-[11px] text-[#5F6F7F]">
                            Arsip telah dikunci. Catat penyerahan fisik saat peminjam mengambil arsip
                            di ruang arsip.
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={handoverNotes}
                            onChange={(e) => setHandoverNotes(e.target.value)}
                            placeholder="Catatan serah terima..."
                            className="sipar-input"
                          />
                          <PrimaryButton
                            type="button"
                            disabled={actionBusy}
                            onClick={() => handleHandover(detailLoan.id)}
                          >
                            <PackageCheck className="w-3.5 h-3.5" />
                            Catat Penyerahan Fisik
                          </PrimaryButton>
                        </div>
                      </div>
                    )}

                  {/* Berita Acara Documents & Revisions */}
                  {detailLoan.documents && detailLoan.documents.length > 0 && (
                    <div className="border border-[#DCE1E5] rounded-[4px] overflow-hidden bg-white">
                      <div className="px-3.5 py-2.5 bg-[#F5F6F7] border-b border-[#DCE1E5] flex items-center justify-between flex-wrap gap-2">
                        <h4 className="text-xs font-bold text-[#2B4358] flex items-center gap-1.5">
                          <FileText className="w-3.5 h-3.5 text-[#2196A6]" />
                          Berita Acara Peminjaman & Pengembalian Arsip (PDF)
                        </h4>
                        {isOfficer &&
                          detailLoan.documents.some(
                            (d) =>
                              d.documentType !== 'PENGEMBALIAN' &&
                              !d.documentNumber.startsWith('BA-KMB')
                          ) && (
                            <button
                              type="button"
                              onClick={() => setShowReviseBox(!showReviseBox)}
                              className="text-xs font-bold text-[#2196A6] hover:text-[#2B4358] hover:underline cursor-pointer"
                            >
                              + Terbitkan Revisi BA Peminjaman
                            </button>
                          )}
                      </div>

                      <div className="p-3.5 space-y-3">
                        {showReviseBox && (
                          <div className="flex flex-col sm:flex-row gap-2 p-3 bg-[#F5F6F7] rounded-[4px] border border-[#DCE1E5]">
                            <input
                              type="text"
                              value={reviseReason}
                              onChange={(e) => setReviseReason(e.target.value)}
                              placeholder="Alasan penerbitan revisi Berita Acara..."
                              className="sipar-input flex-1"
                            />
                            <PrimaryButton
                              type="button"
                              disabled={actionBusy}
                              onClick={() => handleReviseDocument(detailLoan.id)}
                            >
                              Simpan Revisi
                            </PrimaryButton>
                          </div>
                        )}

                        <div className="divide-y divide-[#DCE1E5]">
                          {detailLoan.documents.map((doc) => {
                            const isReturnBa =
                              doc.documentType === 'PENGEMBALIAN' ||
                              doc.documentNumber.startsWith('BA-KMB');
                            return (
                              <div
                                key={doc.id}
                                className="py-2.5 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                              >
                                <div>
                                  <div className="tabular-nums font-bold text-[#2B4358] flex flex-wrap items-center gap-1.5">
                                    <span>
                                      {doc.documentNumber} · Revisi {doc.revisionNumber}
                                    </span>
                                    <span
                                      className={`text-[10px] font-bold px-2 py-0.5 rounded-[3px] border ${
                                        isReturnBa
                                          ? 'bg-[#E9F5EE] text-[#1E6B43] border-[#C2E3D0]'
                                          : 'bg-[#EEF5F9] text-[#2B4358] border-[#C3D8E6]'
                                      }`}
                                    >
                                      {isReturnBa ? 'BA Pengembalian' : 'BA Peminjaman'}
                                    </span>
                                    {doc.isLatest && !isReturnBa && (
                                      <span className="text-[10px] font-bold text-[#2196A6] px-2 py-0.5 rounded-[3px] bg-[#E9F6F8] border border-[#C6E5EA]">
                                        Versi Terbaru
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[11px] text-[#5F6F7F] mt-0.5">
                                    Diterbitkan {formatDateTimeId(doc.issuedAt)}
                                    {doc.returnNumber
                                      ? ` · No. Pengembalian: ${doc.returnNumber}`
                                      : ''}
                                    {doc.revisionReason ? ` · Alasan: ${doc.revisionReason}` : ''}
                                  </div>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <SecondaryButton
                                    type="button"
                                    onClick={() =>
                                      handlePreviewPdf(
                                        detailLoan.id,
                                        doc.id,
                                        `${doc.documentNumber} (Rev. ${doc.revisionNumber})`,
                                        doc.documentNumber,
                                        doc.revisionNumber
                                      )
                                    }
                                    className="px-2.5 py-1 text-[11px]"
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                    Preview & Cetak
                                  </SecondaryButton>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleDownloadPdf(
                                        detailLoan.id,
                                        doc.id,
                                        doc.documentNumber,
                                        doc.revisionNumber
                                      )
                                    }
                                    className="px-2.5 py-1 rounded-[4px] bg-[#2B4358] text-white text-[11px] font-bold hover:bg-[#354F67] flex items-center gap-1 cursor-pointer transition-colors"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                    Download PDF
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Transaction History Timeline */}
                  {detailLoan.transactions && detailLoan.transactions.length > 0 && (
                    <div className="pt-3 border-t border-[#DCE1E5]">
                      <h4 className="text-xs font-bold text-[#2B4358] mb-2 flex items-center gap-1.5">
                        <History className="w-3.5 h-3.5 text-[#2196A6]" />
                        Riwayat Proses Transaksi
                      </h4>
                      <div className="space-y-1.5 text-xs">
                        {detailLoan.transactions.map((tx) => (
                          <div
                            key={tx.id}
                            className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 py-1.5 border-b border-[#DCE1E5] last:border-0"
                          >
                            <div>
                              <strong className="text-[#2196A6]">{tx.action}</strong> —{' '}
                              <span className="text-[#344454]">{tx.notes || '-'}</span>
                            </div>
                            <div className="text-[11px] text-[#5F6F7F] tabular-nums whitespace-nowrap">
                              {tx.actorName} · {formatDateTimeId(tx.createdAt)}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {isAdmin && isLoanDeletable(detailLoan) && (
                    <div className="pt-3 border-t border-[#DCE1E5] flex items-center justify-between gap-2">
                      <span className="text-[11px] text-[#5F6F7F]">
                        Tindakan Admin Kantor: pindahkan log ini ke Log Peminjaman Terhapus.
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteReason('');
                          setConfirmDeleteLoan(detailLoan);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[4px] border border-[#F2C6C4] bg-white text-[#A62828] text-xs font-bold hover:bg-[#FBEAE9] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Hapus Log Peminjaman
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Admin-only Soft Delete Single Loan Modal */}
      {isAdmin && confirmDeleteLoan && (
        <div className="fixed inset-0 z-[70] bg-[#2B4358]/50 flex items-center justify-center p-4">
          <div className="bg-white border border-[#DCE1E5] rounded-[4px] shadow-lg max-w-md w-full overflow-hidden">
            <div className="px-4 py-3 bg-[#A62828] text-white flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">Hapus Log Peminjaman</h3>
              <button
                type="button"
                onClick={() => setConfirmDeleteLoan(null)}
                className="p-1 text-white/80 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <p className="text-[#344454]">
                Log peminjaman{' '}
                <strong className="text-[#2B4358] tabular-nums">
                  {confirmDeleteLoan.requestNumber}
                </strong>{' '}
                ({confirmDeleteLoan.borrowerName}) akan dipindahkan ke{' '}
                <strong>Log Peminjaman Terhapus</strong> dan masih dapat dipulihkan oleh Admin Kantor.
              </p>
              <div>
                <label className="block text-[11px] font-bold text-[#344454] mb-1">
                  Alasan Penghapusan (Opsional)
                </label>
                <input
                  type="text"
                  value={deleteReason}
                  onChange={(e) => setDeleteReason(e.target.value)}
                  placeholder="Contoh: Duplikat input atau transaksi uji coba"
                  className="sipar-input w-full"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-[#DCE1E5]">
                <OutlineButton
                  type="button"
                  disabled={trashBusy}
                  onClick={() => setConfirmDeleteLoan(null)}
                >
                  Batal
                </OutlineButton>
                <button
                  type="button"
                  disabled={trashBusy}
                  onClick={executeSingleDeleteLoan}
                  className="px-3.5 py-1.5 rounded-[4px] bg-[#A62828] text-white text-xs font-bold hover:bg-[#8E1F1F] cursor-pointer disabled:opacity-50"
                >
                  {trashBusy ? 'Menghapus...' : 'Pindahkan ke Terhapus'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Admin-only Soft Delete Bulk Loans Modal */}
      {isAdmin && confirmBulkDeleteLoans && (
        <div className="fixed inset-0 z-[70] bg-[#2B4358]/50 flex items-center justify-center p-4">
          <div className="bg-white border border-[#DCE1E5] rounded-[4px] shadow-lg max-w-md w-full overflow-hidden">
            <div className="px-4 py-3 bg-[#A62828] text-white flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">Hapus Log Peminjaman Terpilih</h3>
              <button
                type="button"
                onClick={() => setConfirmBulkDeleteLoans(false)}
                className="p-1 text-white/80 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <p className="text-[#344454]">
                Sebanyak{' '}
                <strong className="tabular-nums text-[#A62828]">
                  {activeSelectedIds.length} log peminjaman
                </strong>{' '}
                akan dipindahkan ke menu <strong>Log Peminjaman Terhapus</strong>.
              </p>
              <div>
                <label className="block text-[11px] font-bold text-[#344454] mb-1">
                  Alasan Penghapusan (Opsional)
                </label>
                <input
                  type="text"
                  value={deleteReason}
                  onChange={(e) => setDeleteReason(e.target.value)}
                  placeholder="Alasan penghapusan massal..."
                  className="sipar-input w-full"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-[#DCE1E5]">
                <OutlineButton
                  type="button"
                  disabled={trashBusy}
                  onClick={() => setConfirmBulkDeleteLoans(false)}
                >
                  Batal
                </OutlineButton>
                <button
                  type="button"
                  disabled={trashBusy}
                  onClick={executeBulkDeleteLoans}
                  className="px-3.5 py-1.5 rounded-[4px] bg-[#A62828] text-white text-xs font-bold hover:bg-[#8E1F1F] cursor-pointer disabled:opacity-50"
                >
                  {trashBusy ? 'Menghapus...' : `Hapus (${activeSelectedIds.length})`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Admin-only Permanent Delete Single Loan Modal */}
      {isAdmin && confirmPermanentDeleteLoan && (
        <div className="fixed inset-0 z-[70] bg-[#2B4358]/60 flex items-center justify-center p-4">
          <div className="bg-white border border-[#DCE1E5] rounded-[4px] shadow-lg max-w-md w-full overflow-hidden">
            <div className="px-4 py-3 bg-[#A62828] text-white flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">Konfirmasi Hapus Permanen</h3>
              <button
                type="button"
                onClick={() => setConfirmPermanentDeleteLoan(null)}
                className="p-1 text-white/80 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <p className="text-[#344454]">
                Log peminjaman{' '}
                <strong className="text-[#2B4358] tabular-nums">
                  {confirmPermanentDeleteLoan.requestNumber}
                </strong>{' '}
                beserta seluruh riwayat transaksi dan file Berita Acara terkait akan{' '}
                <strong className="text-[#A62828]">dihapus permanen dari database</strong> dan tidak
                dapat dikembalikan.
              </p>
              <div className="flex justify-end gap-2 pt-2 border-t border-[#DCE1E5]">
                <OutlineButton
                  type="button"
                  disabled={trashBusy}
                  onClick={() => setConfirmPermanentDeleteLoan(null)}
                >
                  Batal
                </OutlineButton>
                <button
                  type="button"
                  disabled={trashBusy}
                  onClick={executeSinglePermanentDeleteLoan}
                  className="px-3.5 py-1.5 rounded-[4px] bg-[#A62828] text-white text-xs font-bold hover:bg-[#8E1F1F] cursor-pointer disabled:opacity-50"
                >
                  {trashBusy ? 'Menghapus...' : 'Ya, Hapus Permanen'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Admin-only Permanent Delete Bulk Loans Modal */}
      {isAdmin && confirmBulkPermanentDeleteLoans && (
        <div className="fixed inset-0 z-[70] bg-[#2B4358]/60 flex items-center justify-center p-4">
          <div className="bg-white border border-[#DCE1E5] rounded-[4px] shadow-lg max-w-md w-full overflow-hidden">
            <div className="px-4 py-3 bg-[#A62828] text-white flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">Konfirmasi Hapus Permanen Massal</h3>
              <button
                type="button"
                onClick={() => setConfirmBulkPermanentDeleteLoans(false)}
                className="p-1 text-white/80 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <p className="text-[#344454]">
                Sebanyak{' '}
                <strong className="tabular-nums text-[#A62828]">
                  {trashSelectedIds.length} log peminjaman terhapus
                </strong>{' '}
                beserta seluruh dokumen Berita Acara terkait akan{' '}
                <strong className="text-[#A62828]">dihapus permanen dari database</strong> dan tidak
                dapat dipulihkan kembali.
              </p>
              <div className="flex justify-end gap-2 pt-2 border-t border-[#DCE1E5]">
                <OutlineButton
                  type="button"
                  disabled={trashBusy}
                  onClick={() => setConfirmBulkPermanentDeleteLoans(false)}
                >
                  Batal
                </OutlineButton>
                <button
                  type="button"
                  disabled={trashBusy}
                  onClick={executeBulkPermanentDeleteLoans}
                  className="px-3.5 py-1.5 rounded-[4px] bg-[#A62828] text-white text-xs font-bold hover:bg-[#8E1F1F] cursor-pointer disabled:opacity-50"
                >
                  {trashBusy
                    ? 'Menghapus...'
                    : `Ya, Hapus Permanen (${trashSelectedIds.length})`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <PdfPreviewModal
        isOpen={Boolean(pdfPreviewBlob)}
        title={`Berita Acara: ${pdfPreviewTitle}`}
        pdfBlob={pdfPreviewBlob}
        fileName={pdfPreviewFileName}
        onClose={closePdfPreview}
        onNotify={onNotify}
      />
    </div>
  );
}
