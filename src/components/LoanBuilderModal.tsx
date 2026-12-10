import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Link2, Plus, Search, Trash2, X } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import type { ArchiveItem, AuthUser, LoanRequest } from '../types/sipar.ts';
import { ArchiveStatusText } from './StatusText.tsx';
import { OutlineButton, PrimaryButton, SecondaryButton } from './ui/SiparUI.tsx';

interface SelectedLoanEntry {
  archive: ArchiveItem;
  linkedPairArchiveId?: string | null;
}

interface LoanBuilderModalProps {
  user: AuthUser;
  initialArchive?: ArchiveItem | null;
  editingDraft?: LoanRequest | null;
  onClose: () => void;
  onSuccess: (message: string) => void;
  onError: (message: string) => void;
  onInfo?: (message: string) => void;
}

export function LoanBuilderModal({
  user,
  initialArchive,
  editingDraft,
  onClose,
  onSuccess,
  onError,
  onInfo,
}: LoanBuilderModalProps) {
  const defaultPlanned = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);

  const [purpose, setPurpose] = useState(editingDraft?.purpose || '');
  const [plannedReturnDate, setPlannedReturnDate] = useState(
    editingDraft?.plannedReturnDate
      ? editingDraft.plannedReturnDate.slice(0, 10)
      : defaultPlanned
  );
  const [notes, setNotes] = useState(editingDraft?.notes || '');
  const [selectedItems, setSelectedItems] = useState<SelectedLoanEntry[]>([]);

  const [searchQuery, setSearchQuery] = useState('');
  const [desaFilter, setDesaFilter] = useState('');
  const [kecamatanFilter, setKecamatanFilter] = useState('');
  const [nomorHakFilter, setNomorHakFilter] = useState('');
  const [rangeStart, setRangeStart] = useState(1);
  const [rangeEnd, setRangeEnd] = useState(100);
  const [totalMatches, setTotalMatches] = useState(0);

  const [searchResults, setSearchResults] = useState<ArchiveItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Relation Prompt for SU -> BT (while BT -> SU auto-pairs directly)
  const [pairPrompt, setPairPrompt] = useState<{
    primary: ArchiveItem;
    related: {
      id: string;
      kodeArsip: string;
      categoryCode: string;
      desa: string;
      status: string;
      nomorHak?: string | null;
      nomorSuratUkur?: string | null;
    };
    primaryLabel: string;
    relatedLabel: string;
  } | null>(null);

  // Load initial archive or draft items
  useEffect(() => {
    if (editingDraft) {
      Promise.all(
        editingDraft.items.map((it) =>
          apiFetch<{ archive: ArchiveItem }>(`/api/archives/${it.archiveId}`).then((r) => ({
            archive: r.archive,
            linkedPairArchiveId: it.linkedPairArchiveId || null,
          }))
        )
      )
        .then(setSelectedItems)
        .catch(() => {});
    } else if (initialArchive) {
      handleAddArchiveWithRelationCheck(initialArchive);
    }
  }, [initialArchive, editingDraft]);

  // Reset range back to 1-100 whenever filters change
  useEffect(() => {
    setRangeStart(1);
    setRangeEnd(100);
  }, [searchQuery, desaFilter, kecamatanFilter, nomorHakFilter]);

  useEffect(() => {
    const t = setTimeout(async () => {
      setSearching(true);
      try {
        const safeStart = Math.max(1, Number(rangeStart) || 1);
        const safeEnd = Math.max(
          safeStart,
          Math.min(safeStart + 99, Number(rangeEnd) || safeStart + 99)
        );
        const params = new URLSearchParams({
          rangeStart: String(safeStart),
          rangeEnd: String(safeEnd),
          sort: 'code_asc',
        });
        if (searchQuery.trim()) params.set('search', searchQuery.trim());
        if (desaFilter.trim()) params.set('desa', desaFilter.trim());
        if (kecamatanFilter.trim()) params.set('kecamatan', kecamatanFilter.trim());
        if (nomorHakFilter.trim()) params.set('nomorHak', nomorHakFilter.trim());

        const res = await apiFetch<{
          archives: ArchiveItem[];
          pagination?: { total?: number };
        }>(`/api/archives?${params.toString()}`);
        setSearchResults(res.archives);
        setTotalMatches(res.pagination?.total ?? res.archives.length);
      } catch {
        // ignore
      } finally {
        setSearching(false);
      }
    }, 200);
    return () => clearTimeout(t);
  }, [searchQuery, desaFilter, kecamatanFilter, nomorHakFilter, rangeStart, rangeEnd]);

  function isAlreadySelected(archiveId: string) {
    return selectedItems.some((s) => s.archive.id === archiveId);
  }

  async function handleAddArchiveWithRelationCheck(archive: ArchiveItem) {
    if (archive.status !== 'TERSEDIA') {
      onError(`Arsip ${archive.kodeArsip} sedang tidak tersedia (${archive.status}).`);
      return;
    }
    if (isAlreadySelected(archive.id)) {
      onError(`Arsip ${archive.kodeArsip} sudah ada di daftar permohonan.`);
      return;
    }

    // Skenario 1: Meminjam Buku Tanah (BT) yang memiliki relasi Surat Ukur (SU) -> OTOMATIS ikut SU-nya
    if (
      archive.categoryCode === 'BT' &&
      archive.relatedSuratUkur &&
      archive.relatedSuratUkur.length > 0
    ) {
      const linkedSU = archive.relatedSuratUkur[0];
      if (isAlreadySelected(linkedSU.id)) {
        setSelectedItems((prev) => [
          ...prev,
          { archive, linkedPairArchiveId: linkedSU.id },
        ]);
        return;
      }

      if (linkedSU.status === 'TERSEDIA') {
        try {
          const res = await apiFetch<{ archive: ArchiveItem }>(`/api/archives/${linkedSU.id}`);
          setSelectedItems((prev) => {
            if (prev.some((s) => s.archive.id === archive.id)) return prev;
            const next = [...prev, { archive, linkedPairArchiveId: linkedSU.id }];
            if (!next.some((s) => s.archive.id === linkedSU.id)) {
              next.push({ archive: res.archive, linkedPairArchiveId: archive.id });
            }
            return next;
          });
          onInfo?.(
            `Buku Tanah ${archive.kodeArsip} otomatis dipinjam bersama Surat Ukur ${linkedSU.kodeArsip}.`
          );
          return;
        } catch (err: any) {
          onError(err.message || 'Gagal memuat Surat Ukur terkait.');
          return;
        }
      } else {
        onInfo?.(
          `Surat Ukur terkait (${linkedSU.kodeArsip}) berstatus ${linkedSU.status}, hanya BT ${archive.kodeArsip} yang ditambahkan.`
        );
        setSelectedItems((prev) => [...prev, { archive }]);
        return;
      }
    }

    // Skenario 3: Meminjam Surat Ukur yang memiliki relasi Buku Tanah (tetap konfirmasi opsional)
    if (
      archive.categoryCode === 'SU' &&
      archive.relatedBukuTanah &&
      archive.relatedBukuTanah.length > 0
    ) {
      const linkedBT = archive.relatedBukuTanah[0];
      if (!isAlreadySelected(linkedBT.id)) {
        setPairPrompt({
          primary: archive,
          related: linkedBT,
          primaryLabel: 'Surat Ukur',
          relatedLabel: 'Buku Tanah',
        });
        return;
      }
    }

    // Skenario lainnya: tambahkan langsung sebagai item mandiri
    setSelectedItems((prev) => [...prev, { archive }]);
  }

  async function confirmPairChoice(includeRelated: boolean) {
    if (!pairPrompt) return;
    const { primary, related } = pairPrompt;

    if (includeRelated) {
      if (related.status !== 'TERSEDIA') {
        onError(
          `${related.kodeArsip} sedang tidak tersedia (Status: ${related.status}). Anda dapat melanjutkan meminjam ${primary.kodeArsip} saja.`
        );
        return;
      }
      try {
        const res = await apiFetch<{ archive: ArchiveItem }>(`/api/archives/${related.id}`);
        setSelectedItems((prev) => [
          ...prev,
          { archive: primary, linkedPairArchiveId: related.id },
          { archive: res.archive, linkedPairArchiveId: primary.id },
        ]);
      } catch (err: any) {
        onError(err.message || 'Gagal memuat arsip terkait.');
        return;
      }
    } else {
      setSelectedItems((prev) => [...prev, { archive: primary }]);
    }
    setPairPrompt(null);
  }

  function removeItem(archiveId: string) {
    setSelectedItems((prev) => prev.filter((item) => item.archive.id !== archiveId));
  }

  async function submitForm(submitImmediately: boolean) {
    if (selectedItems.length === 0) {
      onError('Tambahkan minimal 1 arsip ke daftar permohonan.');
      return;
    }
    if (purpose.trim().length < 3) {
      onError('Keperluan peminjaman wajib diisi.');
      return;
    }

    setSubmitting(true);
    try {
      const itemsPayload = selectedItems.map((s) => ({
        archiveId: s.archive.id,
        linkedPairArchiveId: s.linkedPairArchiveId || null,
      }));

      if (editingDraft) {
        await apiFetch(`/api/loans/${editingDraft.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            purpose: purpose.trim(),
            plannedReturnDate,
            notes: notes.trim() || null,
            items: itemsPayload,
            action: submitImmediately ? 'SUBMIT' : 'SAVE_DRAFT',
          }),
        });
        onSuccess(
          submitImmediately
            ? `Permohonan ${editingDraft.requestNumber} berhasil diajukan ke Petugas Arsip.`
            : `Draft ${editingDraft.requestNumber} berhasil diperbarui.`
        );
      } else {
        const res = await apiFetch<{ loan: { requestNumber: string } }>('/api/loans', {
          method: 'POST',
          body: JSON.stringify({
            purpose: purpose.trim(),
            plannedReturnDate,
            notes: notes.trim() || undefined,
            submitImmediately,
            items: itemsPayload,
          }),
        });
        onSuccess(
          submitImmediately
            ? `Permohonan ${res.loan.requestNumber} berhasil diajukan.`
            : `Draft permohonan ${res.loan.requestNumber} berhasil disimpan.`
        );
      }
      onClose();
    } catch (err: any) {
      onError(err.message || 'Gagal menyimpan permohonan peminjaman.');
    } finally {
      setSubmitting(false);
    }
  }

  const stepSize = Math.max(1, Math.min(100, rangeEnd - rangeStart + 1));

  return (
    <div className="fixed inset-0 z-50 bg-[#2B4358]/50 flex items-center justify-center p-4">
      <div className="bg-white border border-[#DCE1E5] rounded-[4px] shadow-lg max-w-5xl w-full max-h-[92vh] flex flex-col overflow-hidden">
        <div className="px-4 py-3 bg-[#2B4358] text-white flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-white">
              {editingDraft
                ? `Edit Draft Permohonan (${editingDraft.requestNumber})`
                : 'Formulir Pengajuan Peminjaman Arsip'}
            </h3>
            <p className="text-[11px] text-[#DCE1E5] mt-0.5">
              Nomor permohonan (
              <span className="tabular-nums font-bold text-white">
                PJM/ARSIP/{new Date().getFullYear()}/...
              </span>
              ) diterbitkan otomatis oleh sistem.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-[4px] text-[#DCE1E5] hover:text-white hover:bg-[#354F67] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {/* Auto-populated Borrower Identity */}
          <div className="bg-[#F5F6F7] border border-[#DCE1E5] rounded-[4px] p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div>
              <span className="text-[#5F6F7F] block">Nama Peminjam</span>
              <strong className="text-[#2B4358]">{user.fullName}</strong>
            </div>
            <div>
              <span className="text-[#5F6F7F] block">NIP</span>
              <strong className="tabular-nums text-[#2196A6]">{user.nip}</strong>
            </div>
            <div>
              <span className="text-[#5F6F7F] block">Jabatan</span>
              <span className="text-[#344454]">{user.jabatan}</span>
            </div>
            <div>
              <span className="text-[#5F6F7F] block">Unit Kerja</span>
              <span className="text-[#344454]">{user.unitKerja}</span>
            </div>
          </div>

          {/* Purpose & Dates (2-Column Administrative Grid) */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-3 text-xs">
            <div>
              <label className="block font-bold text-[#344454] mb-1">
                Keperluan Peminjaman *
              </label>
              <input
                type="text"
                required
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                placeholder="Contoh: Pemeriksaan data fisik untuk penyelesaian sengketa batas bidang"
                className="sipar-input"
              />
            </div>
            <div>
              <label className="block font-bold text-[#344454] mb-1">
                Rencana Tanggal Pengembalian *
              </label>
              <input
                type="date"
                required
                value={plannedReturnDate}
                onChange={(e) => setPlannedReturnDate(e.target.value)}
                className="sipar-input tabular-nums"
              />
            </div>
          </div>

          {/* Archive Picker + Selected Items Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Left: Search Catalog */}
            <div className="lg:col-span-6 bg-white border border-[#DCE1E5] rounded-[4px] overflow-hidden flex flex-col">
              <div className="px-3.5 py-2 bg-[#F5F6F7] border-b border-[#DCE1E5] flex items-center justify-between gap-2">
                <h4 className="text-xs font-bold text-[#2B4358] uppercase tracking-wide">
                  Cari & Tambahkan Arsip
                </h4>
                <span className="text-[11px] font-bold text-[#5F6F7F] tabular-nums">
                  Total {totalMatches} arsip
                </span>
              </div>

              <div className="p-3.5 space-y-2.5">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#5F6F7F] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Cari kode arsip, no. hak, no. SU, desa..."
                    className="sipar-input pl-9"
                  />
                </div>

                {/* Filters: Desa, Kecamatan, Nomor Hak */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={desaFilter}
                    onChange={(e) => setDesaFilter(e.target.value)}
                    placeholder="Filter Desa"
                    className="sipar-input text-xs"
                  />
                  <input
                    type="text"
                    value={kecamatanFilter}
                    onChange={(e) => setKecamatanFilter(e.target.value)}
                    placeholder="Filter Kecamatan"
                    className="sipar-input text-xs"
                  />
                  <input
                    type="text"
                    value={nomorHakFilter}
                    onChange={(e) => setNomorHakFilter(e.target.value)}
                    placeholder="Filter No. Hak"
                    className="sipar-input text-xs tabular-nums"
                  />
                </div>

                {/* Range Selector (e.g. 1-100) for fast loading */}
                <div className="flex flex-wrap items-center justify-between gap-2 bg-[#F5F6F7] border border-[#DCE1E5] rounded-[4px] px-3 py-1.5 text-xs">
                  <div className="flex items-center gap-1.5">
                    <span className="font-bold text-[#344454]">Rentang:</span>
                    <input
                      type="number"
                      min={1}
                      value={rangeStart}
                      onChange={(e) => {
                        const nextStart = Math.max(1, Number(e.target.value) || 1);
                        setRangeStart(nextStart);
                        if (rangeEnd < nextStart || rangeEnd - nextStart >= 100) {
                          setRangeEnd(nextStart + 99);
                        }
                      }}
                      aria-label="Nomor awal rentang"
                      className="w-16 px-2 py-1 rounded-[4px] border border-[#DCE1E5] bg-white text-center font-bold tabular-nums text-[#2B4358]"
                    />
                    <span className="text-[#5F6F7F]">–</span>
                    <input
                      type="number"
                      min={rangeStart}
                      max={rangeStart + 99}
                      value={rangeEnd}
                      onChange={(e) => {
                        const raw = Number(e.target.value) || rangeStart;
                        setRangeEnd(Math.max(rangeStart, Math.min(rangeStart + 99, raw)));
                      }}
                      aria-label="Nomor akhir rentang"
                      className="w-16 px-2 py-1 rounded-[4px] border border-[#DCE1E5] bg-white text-center font-bold tabular-nums text-[#2B4358]"
                    />
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={rangeStart <= 1}
                      onClick={() => {
                        const nextStart = Math.max(1, rangeStart - stepSize);
                        setRangeStart(nextStart);
                        setRangeEnd(nextStart + stepSize - 1);
                      }}
                      title="Rentang sebelumnya"
                      className="p-1.5 rounded-[4px] border border-[#DCE1E5] bg-white text-[#2B4358] hover:bg-[#EEF5F9] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={rangeEnd >= totalMatches}
                      onClick={() => {
                        const nextStart = rangeEnd + 1;
                        setRangeStart(nextStart);
                        setRangeEnd(nextStart + stepSize - 1);
                      }}
                      title="Rentang berikutnya"
                      className="p-1.5 rounded-[4px] border border-[#DCE1E5] bg-white text-[#2B4358] hover:bg-[#EEF5F9] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="max-h-64 overflow-y-auto divide-y divide-[#DCE1E5] border border-[#DCE1E5] rounded-[4px]">
                  {searching ? (
                    <div className="p-4 text-center text-xs text-[#5F6F7F]">Mencari arsip...</div>
                  ) : searchResults.length === 0 ? (
                    <div className="p-4 text-center text-xs text-[#5F6F7F]">
                      Arsip tidak ditemukan.
                    </div>
                  ) : (
                    searchResults.map((a) => {
                      const already = isAlreadySelected(a.id);
                      const linkedInfo = a.relatedSuratUkur?.[0]
                        ? `Otomatis + SU: ${a.relatedSuratUkur[0].kodeArsip}`
                        : a.relatedBukuTanah?.[0]
                          ? `Relasi BT: ${a.relatedBukuTanah[0].kodeArsip}`
                          : null;
                      return (
                        <div
                          key={a.id}
                          className="p-2.5 flex items-center justify-between gap-2 text-xs hover:bg-[#F5F6F7] transition-colors"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="tabular-nums font-bold text-[#2196A6]">
                                {a.kodeArsip}
                              </span>
                              <span className="text-[#5F6F7F]">{a.categoryCode}</span>
                              {linkedInfo && (
                                <span className="inline-flex items-center gap-1 text-[11px] text-[#337FAE] font-bold">
                                  <Link2 className="w-3 h-3" />
                                  {linkedInfo}
                                </span>
                              )}
                            </div>
                            <div className="text-[#344454] truncate mt-0.5">
                              {a.desa}, Kec. {a.kecamatan} ·{' '}
                              {a.nomorHak || a.nomorBerkas || '-'} ·{' '}
                              {a.nomorSuratUkur || 'Tanpa SU'}
                            </div>
                          </div>
                          <div className="shrink-0 flex items-center gap-2">
                            {a.status !== 'TERSEDIA' ? (
                              <ArchiveStatusText status={a.status} />
                            ) : already ? (
                              <span className="text-[11px] text-[#1E6B43] font-bold px-2 py-0.5 rounded-[3px] bg-[#E9F5EE] border border-[#C2E3D0]">
                                Dipilih
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleAddArchiveWithRelationCheck(a)}
                                className="px-2.5 py-1 rounded-[4px] bg-[#2196A6] text-white text-[11px] font-bold hover:bg-[#1B7D8B] flex items-center gap-1 cursor-pointer transition-colors"
                              >
                                <Plus className="w-3 h-3" />
                                Tambah
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>

            {/* Right: Summary of Selected Archives */}
            <div className="lg:col-span-6 bg-white border border-[#DCE1E5] rounded-[4px] overflow-hidden flex flex-col">
              <div className="px-3.5 py-2 bg-[#F5F6F7] border-b border-[#DCE1E5] flex items-center justify-between gap-2">
                <h4 className="text-xs font-bold text-[#2B4358] uppercase tracking-wide">
                  Daftar Arsip Dipinjam ({selectedItems.length} item)
                </h4>
                <span className="px-2 py-0.5 rounded-[3px] bg-[#E9F6F8] border border-[#C6E5EA] text-[#2196A6] text-[11px] font-bold tabular-nums">
                  {selectedItems.length} dipilih
                </span>
              </div>

              <div className="p-3.5 space-y-3 flex-1 flex flex-col justify-between">
                {selectedItems.length === 0 ? (
                  <div className="h-64 flex items-center justify-center text-xs text-[#5F6F7F] border border-dashed border-[#DCE1E5] rounded-[4px] p-4 text-center bg-[#F5F6F7]">
                    Pilih arsip dari kolom pencarian di sebelah kiri untuk dimasukkan ke permohonan.
                  </div>
                ) : (
                  <div className="max-h-72 overflow-y-auto divide-y divide-[#DCE1E5] border border-[#DCE1E5] rounded-[4px]">
                    {selectedItems.map(({ archive }) => (
                      <div
                        key={archive.id}
                        className="p-2.5 flex items-center justify-between gap-2 text-xs hover:bg-[#F5F6F7]"
                      >
                        <div className="min-w-0">
                          <div className="tabular-nums font-bold text-[#2196A6]">
                            {archive.kodeArsip}{' '}
                            <span className="font-normal text-[#5F6F7F]">
                              ({archive.categoryCode})
                            </span>
                          </div>
                          <div className="text-[#5F6F7F] truncate">
                            {archive.desa}, Kec. {archive.kecamatan} · {archive.nomorHak || '-'} ·{' '}
                            {archive.nomorSuratUkur || 'Tanpa SU'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => removeItem(archive.id)}
                          className="p-1.5 rounded-[4px] text-[#A62828] hover:bg-[#FBEAE9] shrink-0 cursor-pointer"
                          title="Hapus dari daftar"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-[#344454] mb-1">
                    Catatan Tambahan (Opsional)
                  </label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Catatan khusus untuk Petugas Arsip..."
                    className="sipar-input"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Pair Relation Prompt Dialog (for SU -> BT selection) */}
        {pairPrompt && (
          <div className="fixed inset-0 z-50 bg-[#2B4358]/55 flex items-center justify-center p-4">
            <div className="bg-white border border-[#DCE1E5] rounded-[4px] shadow-lg max-w-xl w-full overflow-hidden">
              <div className="px-4 py-3 bg-[#2B4358] text-white flex items-center gap-2">
                <Link2 className="w-4 h-4 text-[#2196A6] shrink-0" />
                <h4 className="text-xs font-bold text-white uppercase tracking-wide">
                  Relasi Buku Tanah & Surat Ukur Terdeteksi
                </h4>
              </div>
              <div className="p-4 space-y-3 text-xs">
                <p className="text-[#344454] leading-relaxed">
                  Arsip <strong className="text-[#2196A6]">{pairPrompt.primary.kodeArsip}</strong> (
                  {pairPrompt.primaryLabel}) terhubung langsung dengan {pairPrompt.relatedLabel}{' '}
                  <strong className="tabular-nums text-[#2196A6]">
                    {pairPrompt.related.kodeArsip}
                  </strong>{' '}
                  (
                  {pairPrompt.related.nomorSuratUkur ||
                    pairPrompt.related.nomorHak ||
                    pairPrompt.related.desa}
                  ).
                </p>

                <div className="p-3 rounded-[4px] bg-[#F5F6F7] border border-[#DCE1E5] flex items-center justify-between gap-2">
                  <span className="font-bold text-[#2B4358]">
                    Status {pairPrompt.related.kodeArsip}:
                  </span>
                  <ArchiveStatusText status={pairPrompt.related.status} />
                </div>

                {pairPrompt.related.status !== 'TERSEDIA' && (
                  <p className="text-[#8A5A00] bg-[#FEF6DC] border border-[#F2DC96] rounded-[4px] p-3">
                    {pairPrompt.relatedLabel} terkait saat ini sedang tidak tersedia, sehingga Anda
                    dapat melanjutkan meminjam {pairPrompt.primary.kodeArsip} secara mandiri.
                  </p>
                )}
              </div>

              <div className="px-4 py-3 bg-[#F5F6F7] border-t border-[#DCE1E5] flex flex-col-reverse sm:flex-row sm:flex-wrap items-stretch sm:items-center justify-end gap-2">
                <OutlineButton type="button" onClick={() => setPairPrompt(null)}>
                  Batal
                </OutlineButton>
                <SecondaryButton type="button" onClick={() => confirmPairChoice(false)}>
                  Pinjam {pairPrompt.primary.kodeArsip} Saja
                </SecondaryButton>
                {pairPrompt.related.status === 'TERSEDIA' && (
                  <PrimaryButton type="button" onClick={() => confirmPairChoice(true)}>
                    Pinjam Keduanya ({pairPrompt.primary.kodeArsip} +{' '}
                    {pairPrompt.related.kodeArsip})
                  </PrimaryButton>
                )}
              </div>
            </div>
          </div>
        )}

        <div className="px-4 py-3 bg-[#F5F6F7] border-t border-[#DCE1E5] flex flex-wrap justify-end gap-2">
          <OutlineButton type="button" onClick={onClose}>
            Tutup
          </OutlineButton>
          <SecondaryButton
            type="button"
            disabled={submitting}
            onClick={() => submitForm(false)}
          >
            Simpan Draft
          </SecondaryButton>
          <PrimaryButton
            type="button"
            disabled={submitting}
            onClick={() => submitForm(true)}
          >
            {submitting ? 'Memproses...' : 'Ajukan Permohonan'}
          </PrimaryButton>
        </div>
      </div>
    </div>
  );
}
