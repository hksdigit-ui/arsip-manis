import React, { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  FileText,
  FolderPlus,
  Link2,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  apiDownloadBlob,
  apiFetch,
  triggerBlobDownload,
} from '../lib/api.ts';
import type {
  ArchiveCategory,
  ArchiveItem,
  AuthUser,
  CustomFieldDefinition,
} from '../types/sipar.ts';
import { ArchiveStatusText, formatDateId, formatDateTimeId } from './StatusText.tsx';
import { OutlineButton, PrimaryButton, SecondaryButton } from './ui/SiparUI.tsx';

interface ArchivesViewProps {
  user: AuthUser;
  initialCategoryFilter?: string;
  initialViewMode?: 'active' | 'trash';
  onViewModeChange?: (mode: 'active' | 'trash') => void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
  onBorrowArchive: (archive: ArchiveItem) => void;
  refreshSignal?: number;
}

export function ArchivesView({
  user,
  initialCategoryFilter = 'ALL',
  initialViewMode = 'active',
  onViewModeChange,
  onNotify,
  onBorrowArchive,
  refreshSignal = 0,
}: ArchivesViewProps) {
  const canManage = user.roleCode === 'ADMIN_KANTOR' || user.roleCode === 'PETUGAS_ARSIP';
  const isAdmin = user.roleCode === 'ADMIN_KANTOR';

  const [viewMode, setViewMode] = useState<'active' | 'trash'>(
    isAdmin && initialViewMode === 'trash' ? 'trash' : 'active'
  );

  const [archives, setArchives] = useState<ArchiveItem[]>([]);
  const [categories, setCategories] = useState<ArchiveCategory[]>([]);
  const [allBtOptions, setAllBtOptions] = useState<ArchiveItem[]>([]);
  const [allSuOptions, setAllSuOptions] = useState<ArchiveItem[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters & pagination
  const [search, setSearch] = useState('');
  const [categoryCode, setCategoryCode] = useState(initialCategoryFilter || 'ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [desaFilter, setDesaFilter] = useState('');
  const [kecamatanFilter, setKecamatanFilter] = useState('');
  const [nomorHakFilter, setNomorHakFilter] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);

  // Modals
  const [detailArchive, setDetailArchive] = useState<{
    archive: ArchiveItem;
    loanHistory: Array<{
      loanItemId: string;
      requestNumber: string;
      borrowerName: string;
      borrowerUnitKerja: string;
      requestDate: string;
      plannedReturnDate: string;
      loanStatus: string;
      itemStatus: string;
      returnedAt?: string | null;
      returnCondition?: string | null;
    }>;
  } | null>(null);

  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editingArchive, setEditingArchive] = useState<ArchiveItem | null>(null);
  const [savingArchive, setSavingArchive] = useState(false);

  const [categoryModalOpen, setCategoryModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importing, setImporting] = useState(false);

  const [confirmDelete, setConfirmDelete] = useState<ArchiveItem | null>(null);
  const [deleteReason, setDeleteReason] = useState('');

  // Main table multi-select state (Admin only)
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmTableBulkDelete, setConfirmTableBulkDelete] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);

  // Admin-only Trash (Arsip Terhapus) state
  const [trashArchives, setTrashArchives] = useState<ArchiveItem[]>([]);
  const [trashLoading, setTrashLoading] = useState(false);
  const [trashSearch, setTrashSearch] = useState('');
  const [trashCategory, setTrashCategory] = useState('ALL');
  const [trashPage, setTrashPage] = useState(1);
  const [trashTotalPages, setTrashTotalPages] = useState(1);
  const [trashTotal, setTrashTotal] = useState(0);
  const [trashSelectedIds, setTrashSelectedIds] = useState<string[]>([]);
  const [trashBusy, setTrashBusy] = useState(false);
  const [confirmPermanentDelete, setConfirmPermanentDelete] = useState<ArchiveItem | null>(null);
  const [confirmBulkPermanentDelete, setConfirmBulkPermanentDelete] = useState(false);

  // Dedicated "Hapus Data Arsip" modal (with filters & multi-select - Admin only)
  const [bulkModalOpen, setBulkModalOpen] = useState(false);
  const [bulkSearch, setBulkSearch] = useState('');
  const [bulkCategory, setBulkCategory] = useState('ALL');
  const [bulkStatus, setBulkStatus] = useState('ALL');
  const [bulkDesa, setBulkDesa] = useState('');
  const [bulkKecamatan, setBulkKecamatan] = useState('');
  const [bulkNomorHak, setBulkNomorHak] = useState('');
  const [bulkRangeStart, setBulkRangeStart] = useState(1);
  const [bulkRangeEnd, setBulkRangeEnd] = useState(100);
  const [bulkResults, setBulkResults] = useState<ArchiveItem[]>([]);
  const [bulkTotal, setBulkTotal] = useState(0);
  const [bulkLoading, setBulkLoading] = useState(false);
  const [bulkSelectedIds, setBulkSelectedIds] = useState<string[]>([]);
  const [bulkConfirmStep, setBulkConfirmStep] = useState(false);

  // Form state for Create/Edit Archive
  const [form, setForm] = useState({
    kodeArsip: '',
    categoryCode: 'BT',
    desa: '',
    kecamatan: '',
    jenisHak: 'Hak Milik',
    nomorHak: '',
    nomorSuratUkur: '',
    tahunSu: '',
    nomorBerkas: '',
    jenisKegiatan: '',
    tahunKegiatan: '',
    namaPemohon: '',
    tahun: '',
    lokasiPenyimpanan: 'Ruang Arsip Utama Lt. 1',
    rak: '',
    lemari: '',
    nomorBoks: '',
    keterangan: '',
    linkedArchiveId: '',
    customData: {} as Record<string, string>,
  });

  // Custom Category form state
  const [catForm, setCatForm] = useState({
    code: '',
    name: '',
    description: '',
    fields: [] as CustomFieldDefinition[],
  });

  async function loadCategories() {
    try {
      const res = await apiFetch<{ categories: ArchiveCategory[] }>('/api/archives/categories');
      setCategories(res.categories);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal memuat kategori.');
    }
  }

  async function loadRelationCandidates() {
    if (!canManage) return;
    try {
      const [btRes, suRes] = await Promise.all([
        apiFetch<{ archives: ArchiveItem[] }>('/api/archives?categoryCode=BT&limit=100'),
        apiFetch<{ archives: ArchiveItem[] }>('/api/archives?categoryCode=SU&limit=100'),
      ]);
      setAllBtOptions(btRes.archives);
      setAllSuOptions(suRes.archives);
    } catch {
      // non-blocking
    }
  }

  async function loadArchives(targetPage = page) {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(targetPage),
        limit: '15',
      });
      if (search.trim()) params.set('search', search.trim());
      if (categoryCode !== 'ALL') params.set('categoryCode', categoryCode);
      if (statusFilter !== 'ALL') params.set('status', statusFilter);
      if (desaFilter.trim()) params.set('desa', desaFilter.trim());
      if (kecamatanFilter.trim()) params.set('kecamatan', kecamatanFilter.trim());
      if (nomorHakFilter.trim()) params.set('nomorHak', nomorHakFilter.trim());

      const res = await apiFetch<{
        archives: ArchiveItem[];
        pagination: { page: number; total: number; totalPages: number };
      }>(`/api/archives?${params.toString()}`);

      setArchives(res.archives);
      setPage(res.pagination.page);
      setTotalCount(res.pagination.total);
      setTotalPages(res.pagination.totalPages);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal memuat daftar arsip.');
    } finally {
      setLoading(false);
    }
  }

  async function loadTrashArchives(targetPage = trashPage) {
    if (!isAdmin) return;
    setTrashLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(targetPage),
        limit: '15',
      });
      if (trashSearch.trim()) params.set('search', trashSearch.trim());
      if (trashCategory !== 'ALL') params.set('categoryCode', trashCategory);

      const res = await apiFetch<{
        archives: ArchiveItem[];
        pagination: { page: number; total: number; totalPages: number };
      }>(`/api/archives/trash?${params.toString()}`);

      setTrashArchives(res.archives);
      setTrashPage(res.pagination.page);
      setTrashTotal(res.pagination.total);
      setTrashTotalPages(res.pagination.totalPages);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal memuat daftar arsip terhapus.');
    } finally {
      setTrashLoading(false);
    }
  }

  useEffect(() => {
    setCategoryCode(initialCategoryFilter || 'ALL');
  }, [initialCategoryFilter]);

  useEffect(() => {
    setViewMode(isAdmin && initialViewMode === 'trash' ? 'trash' : 'active');
  }, [initialViewMode, isAdmin]);

  useEffect(() => {
    loadCategories();
    loadRelationCandidates();
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      loadArchives(1);
    }, 200);
    return () => clearTimeout(t);
  }, [search, categoryCode, statusFilter, desaFilter, kecamatanFilter, nomorHakFilter]);

  useEffect(() => {
    if (!isAdmin || viewMode !== 'trash') return;
    const t = setTimeout(() => {
      loadTrashArchives(1);
    }, 200);
    return () => clearTimeout(t);
  }, [isAdmin, viewMode, trashSearch, trashCategory]);

  useEffect(() => {
    if (refreshSignal > 0) {
      loadArchives(page);
      if (isAdmin && viewMode === 'trash') {
        loadTrashArchives(trashPage);
      }
    }
  }, [refreshSignal]);

  useEffect(() => {
    if (!isAdmin || !bulkModalOpen) return;
    const t = setTimeout(() => {
      loadBulkModalArchives();
    }, 200);
    return () => clearTimeout(t);
  }, [
    isAdmin,
    bulkModalOpen,
    bulkSearch,
    bulkCategory,
    bulkStatus,
    bulkDesa,
    bulkKecamatan,
    bulkNomorHak,
    bulkRangeStart,
    bulkRangeEnd,
  ]);

  async function loadBulkModalArchives() {
    setBulkLoading(true);
    try {
      const safeStart = Math.max(1, Math.floor(bulkRangeStart) || 1);
      const safeEnd = Math.min(safeStart + 99, Math.max(safeStart, Math.floor(bulkRangeEnd) || safeStart + 99));
      const params = new URLSearchParams({
        rangeStart: String(safeStart),
        rangeEnd: String(safeEnd),
        sort: 'code_asc',
      });
      if (bulkSearch.trim()) params.set('search', bulkSearch.trim());
      if (bulkCategory !== 'ALL') params.set('categoryCode', bulkCategory);
      if (bulkStatus !== 'ALL') params.set('status', bulkStatus);
      if (bulkDesa.trim()) params.set('desa', bulkDesa.trim());
      if (bulkKecamatan.trim()) params.set('kecamatan', bulkKecamatan.trim());
      if (bulkNomorHak.trim()) params.set('nomorHak', bulkNomorHak.trim());

      const res = await apiFetch<{
        archives: ArchiveItem[];
        pagination: { total: number };
      }>(`/api/archives?${params.toString()}`);
      setBulkResults(res.archives);
      setBulkTotal(res.pagination.total);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal memuat daftar arsip untuk penghapusan.');
    } finally {
      setBulkLoading(false);
    }
  }

  function openBulkDeleteModal() {
    if (!isAdmin) return;
    setBulkSearch(search);
    setBulkCategory(categoryCode);
    setBulkStatus(statusFilter);
    setBulkDesa(desaFilter);
    setBulkKecamatan(kecamatanFilter);
    setBulkNomorHak(nomorHakFilter);
    setBulkRangeStart(1);
    setBulkRangeEnd(100);
    setBulkSelectedIds([]);
    setBulkConfirmStep(false);
    setDeleteReason('');
    setBulkModalOpen(true);
  }

  function stepBulkRange(direction: -1 | 1) {
    const span = Math.max(1, Math.min(100, bulkRangeEnd - bulkRangeStart + 1));
    if (direction === -1) {
      const nextStart = Math.max(1, bulkRangeStart - span);
      setBulkRangeStart(nextStart);
      setBulkRangeEnd(nextStart + span - 1);
    } else {
      const nextStart = bulkRangeStart + span;
      setBulkRangeStart(nextStart);
      setBulkRangeEnd(nextStart + span - 1);
    }
  }

  function openCreateModal() {
    setEditingArchive(null);
    setForm({
      kodeArsip: '',
      categoryCode: 'BT',
      desa: '',
      kecamatan: '',
      jenisHak: 'Hak Milik',
      nomorHak: '',
      nomorSuratUkur: '',
      tahunSu: '',
      nomorBerkas: '',
      jenisKegiatan: '',
      tahunKegiatan: '',
      namaPemohon: '',
      tahun: '',
      lokasiPenyimpanan: 'Ruang Arsip Utama Lt. 1',
      rak: '',
      lemari: '',
      nomorBoks: '',
      keterangan: '',
      linkedArchiveId: '',
      customData: {},
    });
    loadRelationCandidates();
    setEditModalOpen(true);
  }

  function openEditModal(item: ArchiveItem) {
    setEditingArchive(item);
    const linkedId =
      item.categoryCode === 'BT'
        ? item.relatedSuratUkur?.[0]?.id || ''
        : item.categoryCode === 'SU'
          ? item.relatedBukuTanah?.[0]?.id || ''
          : '';

    const customStr: Record<string, string> = {};
    if (item.customData) {
      for (const [k, v] of Object.entries(item.customData)) {
        customStr[k] = v !== null && v !== undefined ? String(v) : '';
      }
    }

    setForm({
      kodeArsip: item.kodeArsip,
      categoryCode: item.categoryCode,
      desa: item.desa,
      kecamatan: item.kecamatan,
      jenisHak: item.jenisHak || 'Hak Milik',
      nomorHak: item.nomorHak || '',
      nomorSuratUkur: item.nomorSuratUkur || '',
      tahunSu: item.tahunSu ? String(item.tahunSu) : '',
      nomorBerkas: item.nomorBerkas || '',
      jenisKegiatan: item.jenisKegiatan || '',
      tahunKegiatan: item.tahunKegiatan ? String(item.tahunKegiatan) : '',
      namaPemohon: item.namaPemohon || '',
      tahun: item.tahun ? String(item.tahun) : '',
      lokasiPenyimpanan: item.lokasiPenyimpanan,
      rak: item.rak,
      lemari: item.lemari,
      nomorBoks: item.nomorBoks,
      keterangan: item.keterangan || '',
      linkedArchiveId: linkedId,
      customData: customStr,
    });
    loadRelationCandidates();
    setEditModalOpen(true);
  }

  async function openDetailModal(id: string) {
    try {
      const res = await apiFetch<{
        archive: ArchiveItem;
        loanHistory: any[];
      }>(`/api/archives/${id}`);
      setDetailArchive(res);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal memuat detail arsip.');
    }
  }

  async function handleSaveArchive(e: React.FormEvent) {
    e.preventDefault();
    setSavingArchive(true);
    try {
      const payload = {
        kodeArsip: form.kodeArsip.trim() || undefined,
        categoryCode: form.categoryCode,
        desa: form.desa.trim(),
        kecamatan: form.kecamatan.trim(),
        jenisHak: form.categoryCode === 'BT' ? form.jenisHak.trim() || null : null,
        nomorHak: form.nomorHak.trim() || null,
        nomorSuratUkur: form.nomorSuratUkur.trim() || null,
        tahunSu: form.tahunSu ? Number(form.tahunSu) : null,
        nomorBerkas: form.nomorBerkas.trim() || null,
        jenisKegiatan: form.jenisKegiatan.trim() || null,
        tahunKegiatan: form.tahunKegiatan ? Number(form.tahunKegiatan) : null,
        namaPemohon: form.namaPemohon.trim() || null,
        tahun: form.tahun ? Number(form.tahun) : null,
        lokasiPenyimpanan: form.lokasiPenyimpanan.trim(),
        rak: form.rak.trim(),
        lemari: form.lemari.trim(),
        nomorBoks: form.nomorBoks.trim(),
        keterangan: form.keterangan.trim() || null,
        linkedArchiveId: form.linkedArchiveId || null,
        customData: form.customData,
      };

      if (editingArchive) {
        await apiFetch(`/api/archives/${editingArchive.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        onNotify('success', `Data arsip ${editingArchive.kodeArsip} berhasil diperbarui.`);
      } else {
        await apiFetch('/api/archives', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onNotify('success', 'Data arsip baru berhasil ditambahkan ke database.');
      }

      setEditModalOpen(false);
      loadArchives(page);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal menyimpan data arsip.');
    } finally {
      setSavingArchive(false);
    }
  }

  async function handleSoftDeleteArchive() {
    if (!isAdmin || !confirmDelete) return;
    try {
      await apiFetch(`/api/archives/${confirmDelete.id}`, {
        method: 'DELETE',
        body: JSON.stringify({ reason: deleteReason.trim() || undefined }),
      });
      onNotify(
        'success',
        `Arsip ${confirmDelete.kodeArsip} dipindahkan ke menu Arsip Terhapus.`
      );
      setSelectedIds((prev) => prev.filter((id) => id !== confirmDelete.id));
      setConfirmDelete(null);
      setDeleteReason('');
      loadArchives(page);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal menghapus arsip.');
    }
  }

  async function executeBulkDelete(targetIds: string[], source: 'table' | 'modal') {
    if (!isAdmin || targetIds.length === 0) return;
    setBulkDeleting(true);
    try {
      const res = await apiFetch<{ deletedCount: number }>('/api/archives/bulk-delete', {
        method: 'POST',
        body: JSON.stringify({
          ids: targetIds,
          reason: deleteReason.trim() || undefined,
        }),
      });
      onNotify(
        'success',
        `${res.deletedCount} data arsip berhasil dipindahkan ke menu Arsip Terhapus.`
      );
      setDeleteReason('');
      if (source === 'table') {
        setSelectedIds([]);
        setConfirmTableBulkDelete(false);
      } else {
        setBulkSelectedIds([]);
        setBulkConfirmStep(false);
        await loadBulkModalArchives();
      }
      loadArchives(page);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal menghapus data arsip terpilih.');
    } finally {
      setBulkDeleting(false);
    }
  }

  async function handleRestoreArchive(item: ArchiveItem) {
    if (!isAdmin) return;
    setTrashBusy(true);
    try {
      await apiFetch(`/api/archives/${item.id}/restore`, { method: 'POST' });
      onNotify('success', `Arsip ${item.kodeArsip} berhasil dipulihkan.`);
      setTrashSelectedIds((prev) => prev.filter((id) => id !== item.id));
      await loadTrashArchives(trashPage);
      loadArchives(1);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal memulihkan arsip.');
    } finally {
      setTrashBusy(false);
    }
  }

  async function handleBulkRestoreArchives() {
    if (!isAdmin || trashSelectedIds.length === 0) return;
    setTrashBusy(true);
    try {
      const res = await apiFetch<{ restoredCount: number }>('/api/archives/bulk-restore', {
        method: 'POST',
        body: JSON.stringify({ ids: trashSelectedIds }),
      });
      onNotify('success', `${res.restoredCount} arsip berhasil dipulihkan.`);
      setTrashSelectedIds([]);
      await loadTrashArchives(trashPage);
      loadArchives(1);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal memulihkan arsip terpilih.');
    } finally {
      setTrashBusy(false);
    }
  }

  async function handlePermanentDeleteArchive() {
    if (!isAdmin || !confirmPermanentDelete) return;
    setTrashBusy(true);
    try {
      await apiFetch(`/api/archives/${confirmPermanentDelete.id}/permanent`, {
        method: 'DELETE',
      });
      onNotify(
        'success',
        `Arsip ${confirmPermanentDelete.kodeArsip} telah dihapus permanen dari database.`
      );
      setTrashSelectedIds((prev) => prev.filter((id) => id !== confirmPermanentDelete.id));
      setConfirmPermanentDelete(null);
      await loadTrashArchives(trashPage);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal menghapus arsip secara permanen.');
    } finally {
      setTrashBusy(false);
    }
  }

  async function handleBulkPermanentDeleteArchives() {
    if (!isAdmin || trashSelectedIds.length === 0) return;
    setTrashBusy(true);
    try {
      const res = await apiFetch<{ purgedCount: number }>(
        '/api/archives/bulk-permanent-delete',
        {
          method: 'POST',
          body: JSON.stringify({ ids: trashSelectedIds }),
        }
      );
      onNotify(
        'success',
        `${res.purgedCount} arsip telah dihapus permanen dari database.`
      );
      setTrashSelectedIds([]);
      setConfirmBulkPermanentDelete(false);
      await loadTrashArchives(trashPage);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal menghapus arsip secara permanen.');
    } finally {
      setTrashBusy(false);
    }
  }

  async function handleSaveCustomCategory(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/api/archives/categories', {
        method: 'POST',
        body: JSON.stringify({
          code: catForm.code.trim().toUpperCase(),
          name: catForm.name.trim(),
          description: catForm.description.trim() || undefined,
          customFieldsSchema: catForm.fields,
        }),
      });
      onNotify('success', `Kategori arsip ${catForm.name} berhasil ditambahkan.`);
      setCategoryModalOpen(false);
      setCatForm({ code: '', name: '', description: '', fields: [] });
      loadCategories();
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal menambahkan kategori custom.');
    }
  }

  async function handleExport(format: 'excel' | 'pdf') {
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (categoryCode !== 'ALL') params.set('categoryCode', categoryCode);
      if (statusFilter !== 'ALL') params.set('status', statusFilter);
      if (desaFilter.trim()) params.set('desa', desaFilter.trim());
      if (kecamatanFilter.trim()) params.set('kecamatan', kecamatanFilter.trim());
      if (nomorHakFilter.trim()) params.set('nomorHak', nomorHakFilter.trim());

      const blob = await apiDownloadBlob(`/api/archives/export/${format}?${params.toString()}`);
      triggerBlobDownload(
        blob,
        format === 'excel' ? 'database_arsip_manis.xlsx' : 'daftar_arsip_manis.pdf'
      );
      onNotify('success', `Export ${format.toUpperCase()} berhasil diunduh.`);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal mengekspor data.');
    }
  }

  async function handleDownloadTemplate() {
    try {
      const blob = await apiDownloadBlob('/api/archives/template/excel');
      triggerBlobDownload(blob, 'template_import_arsip_manis.xlsx');
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal mengunduh template Excel.');
    }
  }

  async function handleImportExcel(e: React.FormEvent) {
    e.preventDefault();
    if (!importFile) return;
    setImporting(true);
    try {
      const fd = new FormData();
      fd.append('file', importFile);
      const res = await apiFetch<{
        importedCount: number;
        autoCreatedSuCount?: number;
        linkedRelationCount?: number;
      }>('/api/archives/import/excel', {
        method: 'POST',
        body: fd,
      });
      const extraInfo =
        res.autoCreatedSuCount && res.autoCreatedSuCount > 0
          ? ` (${res.autoCreatedSuCount} data SU otomatis terisi & terhubung)`
          : '';
      onNotify('success', `${res.importedCount} arsip berhasil diimpor dari Excel${extraInfo}.`);
      setImportModalOpen(false);
      setImportFile(null);
      loadArchives(1);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal mengimpor file Excel.');
    } finally {
      setImporting(false);
    }
  }

  const selectedCategoryObj = categories.find((c) => c.code === form.categoryCode);

  function switchMode(nextMode: 'active' | 'trash') {
    if (nextMode === 'trash' && !isAdmin) return;
    setViewMode(nextMode);
    if (onViewModeChange) onViewModeChange(nextMode);
  }

  return (
    <div className="space-y-4">
      {/* Admin-Only Top Mode Switcher (Database Arsip vs Arsip Terhapus) */}
      {isAdmin && (
        <div className="sipar-card px-4 pt-2 flex items-center gap-6 bg-white">
          <button
            type="button"
            onClick={() => switchMode('active')}
            className={`pb-2.5 pt-1 text-xs font-bold border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
              viewMode === 'active'
                ? 'border-[#2196A6] text-[#2196A6]'
                : 'border-transparent text-[#5F6F7F] hover:text-[#2B4358]'
            }`}
          >
            Database Arsip Aktif ({totalCount})
          </button>
          <button
            type="button"
            onClick={() => switchMode('trash')}
            className={`pb-2.5 pt-1 text-xs font-bold border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
              viewMode === 'trash'
                ? 'border-[#A62828] text-[#A62828]'
                : 'border-transparent text-[#5F6F7F] hover:text-[#2B4358]'
            }`}
          >
            Arsip Terhapus {trashTotal > 0 ? `(${trashTotal})` : ''}
          </button>
        </div>
      )}

      {isAdmin && viewMode === 'trash' ? (
        <>
          {/* Arsip Terhapus (Admin-Only) */}
          <div className="sipar-card overflow-hidden">
            <div className="px-4 py-3 bg-[#F5F6F7] border-b border-[#DCE1E5] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-[#2B4358] uppercase tracking-wide">
                  Arsip Terhapus (Admin Kantor)
                </h2>
                <p className="text-[11px] text-[#5F6F7F]">
                  Data arsip yang telah dihapus dapat dipulihkan kembali atau dihapus secara permanen dari database.
                </p>
              </div>
              <OutlineButton
                type="button"
                onClick={() => loadTrashArchives(trashPage)}
                disabled={trashLoading}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${trashLoading ? 'animate-spin' : ''}`} />
                Muat Ulang
              </OutlineButton>
            </div>

            <div className="p-4 bg-white grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="flex items-center gap-3">
                <label className="w-24 text-right font-bold text-[#344454] shrink-0">
                  Pencarian
                </label>
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-[#5F6F7F] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={trashSearch}
                    onChange={(e) => setTrashSearch(e.target.value)}
                    placeholder="Kode arsip, no. hak, SU, desa..."
                    className="sipar-input pl-8"
                  />
                </div>
              </div>
              <div className="flex items-center gap-3">
                <label className="w-24 text-right font-bold text-[#344454] shrink-0">
                  Kategori
                </label>
                <select
                  value={trashCategory}
                  onChange={(e) => setTrashCategory(e.target.value)}
                  className="sipar-input flex-1"
                >
                  <option value="ALL">Semua Kategori</option>
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.code}>
                      {cat.name} ({cat.code})
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {trashSelectedIds.length > 0 && (
            <div className="sipar-card px-4 py-2.5 border border-[#DCE1E5] bg-[#EEF5F9] flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-bold text-[#2B4358]">
                {trashSelectedIds.length} arsip terhapus dipilih
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <OutlineButton
                  type="button"
                  onClick={() => setTrashSelectedIds([])}
                  className="px-2.5 py-1"
                >
                  Batal Pilih
                </OutlineButton>
                <PrimaryButton
                  type="button"
                  disabled={trashBusy}
                  onClick={handleBulkRestoreArchives}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Pulihkan Terpilih ({trashSelectedIds.length})
                </PrimaryButton>
                <button
                  type="button"
                  disabled={trashBusy}
                  onClick={() => setConfirmBulkPermanentDelete(true)}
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
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#DCE1E5] bg-[#F5F6F7] text-[11px] font-bold text-[#344454]">
                    <th className="py-2.5 pl-3.5 pr-2 w-9">
                      <input
                        type="checkbox"
                        title="Pilih semua arsip terhapus di halaman ini"
                        checked={
                          trashArchives.length > 0 &&
                          trashArchives.every((a) => trashSelectedIds.includes(a.id))
                        }
                        onChange={(e) => {
                          const pageIds = trashArchives.map((a) => a.id);
                          if (e.target.checked) {
                            setTrashSelectedIds((prev) =>
                              Array.from(new Set([...prev, ...pageIds]))
                            );
                          } else {
                            setTrashSelectedIds((prev) =>
                              prev.filter((id) => !pageIds.includes(id))
                            );
                          }
                        }}
                        className="rounded-[2px] border-[#DCE1E5] accent-[#2196A6] cursor-pointer"
                      />
                    </th>
                    <th className="py-2.5 px-3">Kode Arsip</th>
                    <th className="py-2.5 px-3">Kategori</th>
                    <th className="py-2.5 px-3">Desa / Kecamatan</th>
                    <th className="py-2.5 px-3">No. Hak / No. SU</th>
                    <th className="py-2.5 px-3">Dihapus Oleh & Waktu</th>
                    <th className="py-2.5 px-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DCE1E5] bg-white">
                  {trashLoading ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-[#5F6F7F]">
                        Memuat daftar arsip terhapus...
                      </td>
                    </tr>
                  ) : trashArchives.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-[#5F6F7F]">
                        Tidak ada arsip di menu Arsip Terhapus.
                      </td>
                    </tr>
                  ) : (
                    trashArchives.map((item) => {
                      const checked = trashSelectedIds.includes(item.id);
                      return (
                        <tr
                          key={item.id}
                          className={checked ? 'bg-[#EEF5F9]/60' : 'hover:bg-[#F5F6F7]'}
                        >
                          <td className="py-2 pl-3.5 pr-2">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setTrashSelectedIds((prev) => [...prev, item.id]);
                                } else {
                                  setTrashSelectedIds((prev) =>
                                    prev.filter((id) => id !== item.id)
                                  );
                                }
                              }}
                              className="rounded-[2px] border-[#DCE1E5] accent-[#2196A6] cursor-pointer"
                            />
                          </td>
                          <td className="py-2 px-3 tabular-nums font-bold text-[#2196A6] whitespace-nowrap">
                            {item.kodeArsip}
                          </td>
                          <td className="py-2 px-3 font-bold text-[#2B4358]">
                            {item.categoryCode}
                          </td>
                          <td className="py-2 px-3">
                            <div className="font-bold text-[#2B4358]">{item.desa}</div>
                            <div className="text-[11px] text-[#5F6F7F]">
                              Kec. {item.kecamatan}
                            </div>
                          </td>
                          <td className="py-2 px-3 tabular-nums text-[#344454]">
                            <div>{item.nomorHak || item.nomorBerkas || '-'}</div>
                            <div className="text-[11px] text-[#5F6F7F]">
                              {item.nomorSuratUkur ? `SU: ${item.nomorSuratUkur}` : 'SU: Tidak ada'}
                            </div>
                          </td>
                          <td className="py-2 px-3">
                            <div className="font-bold text-[#2B4358]">
                              {item.deletedByName || 'Admin Kantor'}
                            </div>
                            <div className="text-[11px] tabular-nums text-[#5F6F7F]">
                              {item.deletedAt ? formatDateTimeId(item.deletedAt) : '-'}
                            </div>
                            {item.deleteReason && (
                              <div className="text-[11px] text-[#A62828] mt-0.5">
                                Alasan: {item.deleteReason}
                              </div>
                            )}
                          </td>
                          <td className="py-2 px-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <SecondaryButton
                                type="button"
                                disabled={trashBusy}
                                onClick={() => handleRestoreArchive(item)}
                                className="px-2.5 py-1 text-[11px]"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                Pulihkan
                              </SecondaryButton>
                              <button
                                type="button"
                                disabled={trashBusy}
                                onClick={() => setConfirmPermanentDelete(item)}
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

            <div className="px-4 py-2.5 border-t border-[#DCE1E5] flex items-center justify-between text-xs text-[#5F6F7F] bg-[#F5F6F7]">
              <span>
                Halaman <strong className="tabular-nums text-[#2B4358]">{trashPage}</strong> dari{' '}
                <strong className="tabular-nums text-[#2B4358]">{trashTotalPages}</strong> (Total{' '}
                {trashTotal} arsip terhapus)
              </span>
              <div className="flex items-center gap-1.5">
                <OutlineButton
                  type="button"
                  disabled={trashPage <= 1}
                  onClick={() => loadTrashArchives(trashPage - 1)}
                  className="px-2.5 py-1"
                >
                  Sebelumnya
                </OutlineButton>
                <OutlineButton
                  type="button"
                  disabled={trashPage >= trashTotalPages}
                  onClick={() => loadTrashArchives(trashPage + 1)}
                  className="px-2.5 py-1"
                >
                  Berikutnya
                </OutlineButton>
              </div>
            </div>
          </div>
        </>
      ) : (
        <>
          {/* Header + Horizontal Category Tabs + 2-Column Administrative Filter Form */}
          <div className="sipar-card overflow-hidden">
            <div className="px-4 py-3 bg-[#F5F6F7] border-b border-[#DCE1E5] flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <h2 className="text-sm font-bold text-[#2B4358]">
                  {canManage ? 'Database Arsip Pertanahan' : 'Katalog Arsip Pertanahan'}
                </h2>
                <span className="text-xs text-[#5F6F7F] tabular-nums">
                  · {totalCount} arsip
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <OutlineButton type="button" onClick={() => handleExport('excel')}>
                  <FileSpreadsheet className="w-3.5 h-3.5 text-[#1E6B43]" />
                  Excel
                </OutlineButton>
                <OutlineButton type="button" onClick={() => handleExport('pdf')}>
                  <FileText className="w-3.5 h-3.5 text-[#A62828]" />
                  PDF
                </OutlineButton>

                {canManage && (
                  <>
                    <SecondaryButton type="button" onClick={() => setImportModalOpen(true)}>
                      <Upload className="w-3.5 h-3.5" />
                      Import
                    </SecondaryButton>
                    <SecondaryButton type="button" onClick={() => setCategoryModalOpen(true)}>
                      <FolderPlus className="w-3.5 h-3.5" />
                      Kategori
                    </SecondaryButton>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={openBulkDeleteModal}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[4px] border border-[#F2C6C4] bg-white text-[#A62828] text-xs font-bold hover:bg-[#FBEAE9] transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Hapus Data Arsip
                      </button>
                    )}
                    <PrimaryButton type="button" onClick={openCreateModal}>
                      <Plus className="w-3.5 h-3.5" />
                      Tambah Arsip
                    </PrimaryButton>
                  </>
                )}
              </div>
            </div>

        {/* Horizontal Category Tabs */}
        <div className="px-4 pt-2 flex items-center gap-5 overflow-x-auto border-b border-[#DCE1E5] bg-white">
          <button
            type="button"
            onClick={() => setCategoryCode('ALL')}
            className={`pb-2 text-xs font-bold border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
              categoryCode === 'ALL'
                ? 'border-[#2196A6] text-[#2196A6]'
                : 'border-transparent text-[#5F6F7F] hover:text-[#2B4358]'
            }`}
          >
            Semua Arsip
          </button>
          {categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setCategoryCode(cat.code)}
              className={`pb-2 text-xs font-bold border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                categoryCode === cat.code
                  ? 'border-[#2196A6] text-[#2196A6]'
                  : 'border-transparent text-[#5F6F7F] hover:text-[#2B4358]'
              }`}
            >
              {cat.name} ({cat.code})
            </button>
          ))}
        </div>

        {/* 2-Column Administrative Filter Form (KKP Style) */}
        <div className="p-4 bg-white grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2.5 text-xs">
          <div className="flex items-center gap-3">
            <label className="w-24 text-right font-bold text-[#344454] shrink-0">
              Pencarian
            </label>
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-[#5F6F7F] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Kode arsip, no. hak, SU, desa..."
                className="sipar-input pl-8"
              />
            </div>
          </div>

          <div className="flex items-center gap-3">
            <label className="w-24 text-right font-bold text-[#344454] shrink-0">
              Status Arsip
            </label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="sipar-input flex-1"
            >
              <option value="ALL">Semua</option>
              <option value="TERSEDIA">Tersedia</option>
              <option value="DIPESAN">Dipesan (Siap Diambil)</option>
              <option value="DIPINJAM">Sedang Dipinjam</option>
              <option value="RUSAK">Rusak</option>
            </select>
          </div>

          <div className="flex items-center gap-3">
            <label className="w-24 text-right font-bold text-[#344454] shrink-0">
              Kecamatan
            </label>
            <input
              type="text"
              value={kecamatanFilter}
              onChange={(e) => setKecamatanFilter(e.target.value)}
              placeholder="Semua kecamatan"
              className="sipar-input flex-1"
            />
          </div>

          <div className="flex items-center gap-3">
            <label className="w-24 text-right font-bold text-[#344454] shrink-0">
              Desa / Kel.
            </label>
            <input
              type="text"
              value={desaFilter}
              onChange={(e) => setDesaFilter(e.target.value)}
              placeholder="Semua desa"
              className="sipar-input flex-1"
            />
          </div>

          <div className="flex items-center gap-3">
            <label className="w-24 text-right font-bold text-[#344454] shrink-0">
              Nomor Hak
            </label>
            <input
              type="text"
              value={nomorHakFilter}
              onChange={(e) => setNomorHakFilter(e.target.value)}
              placeholder="Semua no. hak"
              className="sipar-input flex-1 tabular-nums"
            />
          </div>
        </div>
      </div>

      {/* Bulk Selection Action Bar for Main Table (Admin Kantor ONLY) */}
      {isAdmin && selectedIds.length > 0 && (
        <div className="sipar-card px-4 py-2.5 border border-[#F2C6C4] bg-[#FBEAE9]/55 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs font-bold text-[#A62828]">
            {selectedIds.length} arsip dipilih dari daftar
          </div>
          <div className="flex items-center gap-2">
            <OutlineButton
              type="button"
              onClick={() => setSelectedIds([])}
              className="px-2.5 py-1"
            >
              Batal Pilih
            </OutlineButton>
            <button
              type="button"
              onClick={() => {
                setDeleteReason('');
                setConfirmTableBulkDelete(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-[4px] bg-[#A62828] text-white text-xs font-bold hover:bg-[#8E1F1F] transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Hapus Terpilih ({selectedIds.length})
            </button>
          </div>
        </div>
      )}

      {/* Dense Data Table */}
      <div className="sipar-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#DCE1E5] bg-[#F5F6F7] text-[11px] font-bold text-[#344454]">
                {isAdmin && (
                  <th className="py-2.5 pl-3.5 pr-2 w-9">
                    <input
                      type="checkbox"
                      title="Pilih semua arsip yang dapat dihapus di halaman ini"
                      checked={(() => {
                        const deletable = archives.filter(
                          (a) => a.status !== 'DIPINJAM' && a.status !== 'DIPESAN'
                        );
                        return (
                          deletable.length > 0 &&
                          deletable.every((a) => selectedIds.includes(a.id))
                        );
                      })()}
                      onChange={(e) => {
                        const deletableIds = archives
                          .filter((a) => a.status !== 'DIPINJAM' && a.status !== 'DIPESAN')
                          .map((a) => a.id);
                        if (e.target.checked) {
                          setSelectedIds((prev) => Array.from(new Set([...prev, ...deletableIds])));
                        } else {
                          setSelectedIds((prev) => prev.filter((id) => !deletableIds.includes(id)));
                        }
                      }}
                      className="rounded-[2px] border-[#DCE1E5] accent-[#A62828] cursor-pointer"
                    />
                  </th>
                )}
                <th className="py-2.5 px-3">Kode Arsip</th>
                <th className="py-2.5 px-3">Kategori</th>
                <th className="py-2.5 px-3">Desa / Kecamatan</th>
                <th className="py-2.5 px-3">No. Hak / No. SU</th>
                <th className="py-2.5 px-3">Relasi BT-SU</th>
                <th className="py-2.5 px-3">Lokasi Rak / Boks</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE1E5] bg-white">
              {loading ? (
                <tr>
                  <td colSpan={isAdmin ? 9 : 8} className="py-10 text-center text-[#5F6F7F]">
                    Memuat data arsip dari database...
                  </td>
                </tr>
              ) : archives.length === 0 ? (
                <tr>
                  <td colSpan={isAdmin ? 9 : 8} className="py-10 text-center text-[#5F6F7F]">
                    Tidak ada arsip yang sesuai dengan pencarian atau filter.
                  </td>
                </tr>
              ) : (
                archives.map((item) => {
                  const hasRelSU = (item.relatedSuratUkur?.length || 0) > 0;
                  const hasRelBT = (item.relatedBukuTanah?.length || 0) > 0;
                  const isLockedLoan = item.status === 'DIPINJAM' || item.status === 'DIPESAN';
                  const isChecked = selectedIds.includes(item.id);
                  return (
                    <tr
                      key={item.id}
                      className={`transition-colors ${
                        isChecked ? 'bg-[#FBEAE9]/40' : 'hover:bg-[#F5F6F7]'
                      }`}
                    >
                      {isAdmin && (
                        <td className="py-2 pl-3.5 pr-2">
                          <input
                            type="checkbox"
                            disabled={isLockedLoan}
                            checked={isChecked}
                            title={
                              isLockedLoan
                                ? 'Arsip sedang dipinjam/dipesan'
                                : 'Pilih arsip untuk dihapus'
                            }
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedIds((prev) => [...prev, item.id]);
                              } else {
                                setSelectedIds((prev) => prev.filter((id) => id !== item.id));
                              }
                            }}
                            className="rounded-[2px] border-[#DCE1E5] accent-[#A62828] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                          />
                        </td>
                      )}
                      <td className="py-2 px-3 tabular-nums font-bold text-[#2196A6] whitespace-nowrap">
                        {item.kodeArsip}
                        {item.isDemo && (
                          <span className="block text-[10px] font-bold text-[#8A5A00]">
                            Data Demo
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-3 font-bold text-[#2B4358] whitespace-nowrap">
                        {item.categoryCode}
                      </td>
                      <td className="py-2 px-3 text-[#344454]">
                        <div className="font-bold text-[#2B4358]">{item.desa}</div>
                        <div className="text-[11px] text-[#5F6F7F]">
                          Kec. {item.kecamatan}
                        </div>
                      </td>
                      <td className="py-2 px-3 tabular-nums text-[#344454]">
                        <div>{item.nomorHak || item.nomorBerkas || '-'}</div>
                        <div className="text-[11px] text-[#5F6F7F]">
                          {item.nomorSuratUkur ? `SU: ${item.nomorSuratUkur}` : 'SU: Tidak ada'}
                        </div>
                      </td>
                      <td className="py-2 px-3">
                        {hasRelSU ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[3px] bg-[#E9F6F8] border border-[#C6E5EA] text-[#2196A6] font-bold text-[11px]">
                            <Link2 className="w-3 h-3" />
                            SU: {item.relatedSuratUkur![0].kodeArsip}
                          </span>
                        ) : hasRelBT ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[3px] bg-[#EBF3F9] border border-[#C9DFEE] text-[#337FAE] font-bold text-[11px]">
                            <Link2 className="w-3 h-3" />
                            BT: {item.relatedBukuTanah![0].kodeArsip}
                          </span>
                        ) : (
                          <span className="text-[#5F6F7F]">Mandiri</span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-[#5F6F7F]">
                        <div className="text-[#344454]">{item.lokasiPenyimpanan}</div>
                        <div className="text-[11px] tabular-nums text-[#5F6F7F]">
                          {item.rak} · {item.lemari} · {item.nomorBoks}
                        </div>
                      </td>
                      <td className="py-2 px-3">
                        <ArchiveStatusText status={item.status} />
                      </td>
                      <td className="py-2 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openDetailModal(item.id)}
                            title="Lihat Detail"
                            className="p-1.5 rounded-[4px] border border-[#DCE1E5] bg-white text-[#2196A6] hover:bg-[#F5F6F7] cursor-pointer transition-colors"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          {item.status === 'TERSEDIA' && (
                            <button
                              type="button"
                              onClick={() => onBorrowArchive(item)}
                              className="px-2.5 py-1 rounded-[4px] bg-[#2196A6] text-white text-[11px] font-bold hover:bg-[#1B7D8B] whitespace-nowrap cursor-pointer transition-colors"
                            >
                              Pinjam
                            </button>
                          )}
                          {canManage && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditModal(item)}
                                title="Edit Arsip"
                                className="p-1.5 rounded-[4px] border border-[#DCE1E5] bg-white text-[#337FAE] hover:bg-[#F5F6F7] cursor-pointer transition-colors"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              {isAdmin && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDeleteReason('');
                                    setConfirmDelete(item);
                                  }}
                                  title="Hapus Arsip"
                                  className="p-1.5 rounded-[4px] border border-[#F2C6C4] bg-white text-[#A62828] hover:bg-[#FBEAE9] cursor-pointer transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </>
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

        {/* Pagination */}
        <div className="px-4 py-2.5 border-t border-[#DCE1E5] flex items-center justify-between text-xs text-[#5F6F7F] bg-[#F5F6F7]">
          <span>
            Halaman <strong className="tabular-nums text-[#2B4358]">{page}</strong> dari{' '}
            <strong className="tabular-nums text-[#2B4358]">{totalPages}</strong> (Total{' '}
            {totalCount} arsip)
          </span>
          <div className="flex items-center gap-1.5">
            <OutlineButton
              type="button"
              disabled={page <= 1}
              onClick={() => loadArchives(page - 1)}
              className="px-2.5 py-1"
            >
              Sebelumnya
            </OutlineButton>
            <OutlineButton
              type="button"
              disabled={page >= totalPages}
              onClick={() => loadArchives(page + 1)}
              className="px-2.5 py-1"
            >
              Berikutnya
            </OutlineButton>
          </div>
        </div>
      </div>
        </>
      )}

      {/* Modal: Detail Arsip */}
      {detailArchive && (
        <div className="fixed inset-0 z-50 bg-[#2B4358]/50 flex items-center justify-center p-4">
          <div className="bg-white border border-[#DCE1E5] rounded-[4px] shadow-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto">
            <div className="px-5 py-3 bg-[#F5F6F7] border-b border-[#DCE1E5] flex items-center justify-between">
              <div>
                <p className="text-[11px] font-bold text-[#2196A6]">
                  DETAIL ARSIP · {detailArchive.archive.categoryCode}
                </p>
                <h3 className="text-sm font-bold text-[#2B4358] tabular-nums">
                  {detailArchive.archive.kodeArsip}
                </h3>
              </div>
              <ArchiveStatusText status={detailArchive.archive.status} />
            </div>

            <div className="p-5 space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-xs">
                <div>
                  <span className="text-[#5F6F7F] block">Desa / Kecamatan</span>
                  <span className="font-bold text-[#2B4358]">
                    {detailArchive.archive.desa} / {detailArchive.archive.kecamatan}
                  </span>
                </div>
                <div>
                  <span className="text-[#5F6F7F] block">Jenis & Nomor Hak</span>
                  <span className="tabular-nums text-[#344454]">
                    {detailArchive.archive.jenisHak || '-'} ·{' '}
                    {detailArchive.archive.nomorHak || '-'}
                  </span>
                </div>
                <div>
                  <span className="text-[#5F6F7F] block">Nomor Surat Ukur</span>
                  <span className="tabular-nums text-[#344454]">
                    {detailArchive.archive.nomorSuratUkur || 'Tidak tersedia'}
                  </span>
                </div>
                <div>
                  <span className="text-[#5F6F7F] block">Tahun</span>
                  <span className="tabular-nums text-[#344454]">
                    {detailArchive.archive.tahun || detailArchive.archive.tahunSu || '-'}
                  </span>
                </div>
                <div>
                  <span className="text-[#5F6F7F] block">Penyimpanan Fisik</span>
                  <span className="text-[#344454]">
                    {detailArchive.archive.lokasiPenyimpanan} ({detailArchive.archive.rak} /{' '}
                    {detailArchive.archive.lemari} / {detailArchive.archive.nomorBoks})
                  </span>
                </div>
                {detailArchive.archive.categoryCode === 'WARKAH' && (
                  <>
                    <div>
                      <span className="text-[#5F6F7F] block">Nomor Berkas</span>
                      <span className="tabular-nums text-[#344454]">
                        {detailArchive.archive.nomorBerkas || '-'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#5F6F7F] block">Jenis Kegiatan</span>
                      <span className="text-[#344454]">
                        {detailArchive.archive.jenisKegiatan || '-'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#5F6F7F] block">Nama Pemohon</span>
                      <span className="text-[#344454]">
                        {detailArchive.archive.namaPemohon || '-'}
                      </span>
                    </div>
                  </>
                )}
                {detailArchive.archive.customData &&
                  Object.entries(detailArchive.archive.customData).map(([k, v]) => (
                    <div key={k}>
                      <span className="text-[#5F6F7F] block">{k}</span>
                      <span className="text-[#344454]">{String(v ?? '-')}</span>
                    </div>
                  ))}
              </div>

              {detailArchive.archive.keterangan && (
                <div className="text-xs bg-[#F5F6F7] p-3 rounded-[4px] border border-[#DCE1E5] text-[#344454]">
                  <strong>Keterangan:</strong> {detailArchive.archive.keterangan}
                </div>
              )}

              {(detailArchive.archive.relatedSuratUkur?.length ||
                detailArchive.archive.relatedBukuTanah?.length) ? (
                <div className="pt-3 border-t border-[#DCE1E5]">
                  <h4 className="text-xs font-bold text-[#2B4358] mb-2">
                    Relasi Arsip Terhubung (Foreign Key)
                  </h4>
                  <div className="space-y-2">
                    {detailArchive.archive.relatedSuratUkur?.map((su) => (
                      <div
                        key={su.id}
                        className="flex items-center justify-between text-xs p-2.5 rounded-[4px] border border-[#C6E5EA] bg-[#E9F6F8]"
                      >
                        <div>
                          <span className="tabular-nums font-bold text-[#2196A6]">
                            {su.kodeArsip}
                          </span>{' '}
                          · SU {su.nomorSuratUkur || '-'} · {su.desa}
                        </div>
                        <ArchiveStatusText status={su.status} />
                      </div>
                    ))}
                    {detailArchive.archive.relatedBukuTanah?.map((bt) => (
                      <div
                        key={bt.id}
                        className="flex items-center justify-between text-xs p-2.5 rounded-[4px] border border-[#C9DFEE] bg-[#EBF3F9]"
                      >
                        <div>
                          <span className="tabular-nums font-bold text-[#337FAE]">
                            {bt.kodeArsip}
                          </span>{' '}
                          · {bt.nomorHak || '-'} · {bt.desa}
                        </div>
                        <ArchiveStatusText status={bt.status} />
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              <div className="pt-3 border-t border-[#DCE1E5]">
                <h4 className="text-xs font-bold text-[#2B4358] mb-2">
                  Riwayat Peminjaman Arsip
                </h4>
                {detailArchive.loanHistory.length === 0 ? (
                  <p className="text-xs text-[#5F6F7F]">Arsip ini belum pernah dipinjam.</p>
                ) : (
                  <div className="overflow-x-auto border border-[#DCE1E5] rounded-[4px] bg-white">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#F5F6F7] border-b border-[#DCE1E5] text-[#344454] font-bold">
                        <tr>
                          <th className="py-2 px-3">No. Permohonan</th>
                          <th className="py-2 px-3">Peminjam</th>
                          <th className="py-2 px-3">Tanggal Pinjam</th>
                          <th className="py-2 px-3">Status Item</th>
                          <th className="py-2 px-3">Kondisi Kembali</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#DCE1E5]">
                        {detailArchive.loanHistory.map((h) => (
                          <tr key={h.loanItemId} className="hover:bg-[#F5F6F7]">
                            <td className="py-2 px-3 tabular-nums font-bold text-[#2196A6]">
                              {h.requestNumber}
                            </td>
                            <td className="py-2 px-3">{h.borrowerName}</td>
                            <td className="py-2 px-3 tabular-nums text-[#5F6F7F]">
                              {formatDateId(h.requestDate)}
                            </td>
                            <td className="py-2 px-3">{h.itemStatus}</td>
                            <td className="py-2 px-3">{h.returnCondition || '-'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#DCE1E5]">
                {detailArchive.archive.status === 'TERSEDIA' && (
                  <PrimaryButton
                    type="button"
                    onClick={() => {
                      const target = detailArchive.archive;
                      setDetailArchive(null);
                      onBorrowArchive(target);
                    }}
                  >
                    Pinjam Arsip Ini
                  </PrimaryButton>
                )}
                <OutlineButton type="button" onClick={() => setDetailArchive(null)}>
                  Tutup
                </OutlineButton>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Tambah / Edit Arsip */}
      {editModalOpen && (
        <div className="fixed inset-0 z-50 bg-[#2B4358]/50 flex items-center justify-center p-4">
          <div className="bg-white border border-[#DCE1E5] rounded-[4px] shadow-xl max-w-2xl w-full max-h-[92vh] overflow-y-auto">
            <div className="px-5 py-3 bg-[#F5F6F7] border-b border-[#DCE1E5] flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#2B4358]">
                {editingArchive
                  ? `Edit Arsip: ${editingArchive.kodeArsip}`
                  : 'Tambah Arsip Baru'}
              </h3>
              <button
                type="button"
                onClick={() => setEditModalOpen(false)}
                className="p-1 rounded-[4px] text-[#5F6F7F] hover:bg-[#DCE1E5]/50 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveArchive} className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-[#344454] mb-1">
                    Kategori Arsip
                  </label>
                  <select
                    disabled={Boolean(editingArchive)}
                    value={form.categoryCode}
                    onChange={(e) =>
                      setForm({ ...form, categoryCode: e.target.value, linkedArchiveId: '' })
                    }
                    className="sipar-input"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.code}>
                        {c.name} ({c.code})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-[#344454] mb-1">
                    Kode Arsip (Opsional, otomatis jika kosong)
                  </label>
                  <input
                    type="text"
                    value={form.kodeArsip}
                    onChange={(e) => setForm({ ...form, kodeArsip: e.target.value })}
                    placeholder="Contoh: BT-003"
                    className="sipar-input tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-[#344454] mb-1">
                    Desa / Kelurahan *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.desa}
                    onChange={(e) => setForm({ ...form, desa: e.target.value })}
                    className="sipar-input"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#344454] mb-1">Kecamatan *</label>
                  <input
                    type="text"
                    required
                    value={form.kecamatan}
                    onChange={(e) => setForm({ ...form, kecamatan: e.target.value })}
                    className="sipar-input"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-[#344454] mb-1">Nomor Hak</label>
                  <input
                    type="text"
                    value={form.nomorHak}
                    onChange={(e) => setForm({ ...form, nomorHak: e.target.value })}
                    placeholder="Contoh: Hak 123"
                    className="sipar-input tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#344454] mb-1">Tahun</label>
                  <input
                    type="number"
                    value={form.tahun}
                    onChange={(e) => setForm({ ...form, tahun: e.target.value })}
                    className="sipar-input tabular-nums"
                  />
                </div>
              </div>

              {form.categoryCode === 'BT' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 bg-[#F5F6F7] rounded-[4px] border border-[#DCE1E5]">
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">Jenis Hak</label>
                    <select
                      value={form.jenisHak}
                      onChange={(e) => setForm({ ...form, jenisHak: e.target.value })}
                      className="sipar-input"
                    >
                      <option value="Hak Milik">Hak Milik</option>
                      <option value="Hak Guna Bangunan">Hak Guna Bangunan</option>
                      <option value="Hak Pakai">Hak Pakai</option>
                      <option value="Hak Guna Usaha">Hak Guna Usaha</option>
                      <option value="Hak Wakaf">Hak Wakaf</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">
                      Nomor SU (Kosongkan jika belum ada)
                    </label>
                    <input
                      type="text"
                      value={form.nomorSuratUkur}
                      onChange={(e) => setForm({ ...form, nomorSuratUkur: e.target.value })}
                      placeholder="SU 456/2019 atau kosong"
                      className="sipar-input tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">
                      Relasi ke Surat Ukur (ID)
                    </label>
                    <select
                      value={form.linkedArchiveId}
                      onChange={(e) => setForm({ ...form, linkedArchiveId: e.target.value })}
                      className="sipar-input"
                    >
                      <option value="">Tidak ada relasi SU</option>
                      {allSuOptions.map((su) => (
                        <option key={su.id} value={su.id}>
                          {su.kodeArsip} — {su.nomorSuratUkur || su.desa}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {form.categoryCode === 'SU' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 bg-[#F5F6F7] rounded-[4px] border border-[#DCE1E5]">
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">Nomor SU *</label>
                    <input
                      type="text"
                      value={form.nomorSuratUkur}
                      onChange={(e) => setForm({ ...form, nomorSuratUkur: e.target.value })}
                      className="sipar-input tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">Tahun SU</label>
                    <input
                      type="number"
                      value={form.tahunSu}
                      onChange={(e) => setForm({ ...form, tahunSu: e.target.value })}
                      className="sipar-input tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">
                      Relasi ke Buku Tanah (ID)
                    </label>
                    <select
                      value={form.linkedArchiveId}
                      onChange={(e) => setForm({ ...form, linkedArchiveId: e.target.value })}
                      className="sipar-input"
                    >
                      <option value="">Tidak ada relasi BT</option>
                      {allBtOptions.map((bt) => (
                        <option key={bt.id} value={bt.id}>
                          {bt.kodeArsip} — {bt.nomorHak || bt.desa}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {form.categoryCode === 'WARKAH' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-[#F5F6F7] rounded-[4px] border border-[#DCE1E5]">
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">
                      Nomor Berkas
                    </label>
                    <input
                      type="text"
                      value={form.nomorBerkas}
                      onChange={(e) => setForm({ ...form, nomorBerkas: e.target.value })}
                      className="sipar-input tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">
                      Jenis Kegiatan
                    </label>
                    <input
                      type="text"
                      value={form.jenisKegiatan}
                      onChange={(e) => setForm({ ...form, jenisKegiatan: e.target.value })}
                      className="sipar-input"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">
                      Tahun Kegiatan
                    </label>
                    <input
                      type="number"
                      value={form.tahunKegiatan}
                      onChange={(e) => setForm({ ...form, tahunKegiatan: e.target.value })}
                      className="sipar-input tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">
                      Nama Pemohon
                    </label>
                    <input
                      type="text"
                      value={form.namaPemohon}
                      onChange={(e) => setForm({ ...form, namaPemohon: e.target.value })}
                      className="sipar-input"
                    />
                  </div>
                </div>
              )}

              {selectedCategoryObj &&
                selectedCategoryObj.customFieldsSchema &&
                selectedCategoryObj.customFieldsSchema.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-[#F5F6F7] rounded-[4px] border border-[#DCE1E5]">
                    {selectedCategoryObj.customFieldsSchema.map((f) => (
                      <div key={f.key}>
                        <label className="block font-bold text-[#344454] mb-1">
                          {f.label} {f.required ? '*' : ''}
                        </label>
                        <input
                          type={f.type}
                          required={Boolean(f.required)}
                          value={form.customData[f.key] || ''}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              customData: { ...form.customData, [f.key]: e.target.value },
                            })
                          }
                          className="sipar-input"
                        />
                      </div>
                    ))}
                  </div>
                )}

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-bold text-[#344454] mb-1">
                    Lokasi Penyimpanan *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.lokasiPenyimpanan}
                    onChange={(e) => setForm({ ...form, lokasiPenyimpanan: e.target.value })}
                    className="sipar-input"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#344454] mb-1">Rak *</label>
                  <input
                    type="text"
                    required
                    value={form.rak}
                    onChange={(e) => setForm({ ...form, rak: e.target.value })}
                    placeholder="R-01"
                    className="sipar-input tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#344454] mb-1">
                    Lemari / Boks *
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      type="text"
                      required
                      value={form.lemari}
                      onChange={(e) => setForm({ ...form, lemari: e.target.value })}
                      placeholder="L-01"
                      className="sipar-input tabular-nums"
                    />
                    <input
                      type="text"
                      required
                      value={form.nomorBoks}
                      onChange={(e) => setForm({ ...form, nomorBoks: e.target.value })}
                      placeholder="B-01"
                      className="sipar-input tabular-nums"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="block font-bold text-[#344454] mb-1">Keterangan</label>
                <textarea
                  rows={2}
                  value={form.keterangan}
                  onChange={(e) => setForm({ ...form, keterangan: e.target.value })}
                  className="sipar-input"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#DCE1E5]">
                <OutlineButton type="button" onClick={() => setEditModalOpen(false)}>
                  Batal
                </OutlineButton>
                <PrimaryButton type="submit" disabled={savingArchive}>
                  {savingArchive ? 'Menyimpan...' : 'Simpan Arsip'}
                </PrimaryButton>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Kategori Custom */}
      {categoryModalOpen && (
        <div className="fixed inset-0 z-50 bg-[#2B4358]/50 flex items-center justify-center p-4">
          <div className="bg-white border border-[#DCE1E5] rounded-[4px] shadow-xl max-w-lg w-full overflow-hidden">
            <div className="px-5 py-3 bg-[#F5F6F7] border-b border-[#DCE1E5]">
              <h3 className="text-sm font-bold text-[#2B4358]">
                Buat Kategori Arsip Custom
              </h3>
            </div>
            <form onSubmit={handleSaveCustomCategory} className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-[#344454] mb-1">
                    Kode Kategori *
                  </label>
                  <input
                    type="text"
                    required
                    value={catForm.code}
                    onChange={(e) => setCatForm({ ...catForm, code: e.target.value })}
                    placeholder="Contoh: PBT atau GU"
                    className="sipar-input tabular-nums uppercase"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#344454] mb-1">
                    Nama Kategori *
                  </label>
                  <input
                    type="text"
                    required
                    value={catForm.name}
                    onChange={(e) => setCatForm({ ...catForm, name: e.target.value })}
                    placeholder="Contoh: Peta Bidang Tanah"
                    className="sipar-input"
                  />
                </div>
              </div>
              <div>
                <label className="block font-bold text-[#344454] mb-1">Deskripsi</label>
                <input
                  type="text"
                  value={catForm.description}
                  onChange={(e) => setCatForm({ ...catForm, description: e.target.value })}
                  className="sipar-input"
                />
              </div>

              <div className="pt-2 border-t border-[#DCE1E5]">
                <div className="flex items-center justify-between mb-2">
                  <span className="font-bold text-[#344454]">
                    Field Tambahan Terkonfigurasi
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setCatForm({
                        ...catForm,
                        fields: [
                          ...catForm.fields,
                          {
                            key: `field_${catForm.fields.length + 1}`,
                            label: '',
                            type: 'text',
                            required: false,
                          },
                        ],
                      })
                    }
                    className="text-[#2196A6] font-bold hover:underline cursor-pointer"
                  >
                    + Tambah Field
                  </button>
                </div>
                {catForm.fields.map((f, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 mb-2 items-center">
                    <input
                      type="text"
                      required
                      placeholder="Label field"
                      value={f.label}
                      onChange={(e) => {
                        const next = [...catForm.fields];
                        next[idx] = {
                          ...next[idx],
                          label: e.target.value,
                          key:
                            e.target.value
                              .toLowerCase()
                              .replace(/[^a-z0-9]+/g, '_')
                              .replace(/^_|_$/g, '') || `field_${idx + 1}`,
                        };
                        setCatForm({ ...catForm, fields: next });
                      }}
                      className="sipar-input col-span-6"
                    />
                    <select
                      value={f.type}
                      onChange={(e) => {
                        const next = [...catForm.fields];
                        next[idx] = {
                          ...next[idx],
                          type: e.target.value as 'text' | 'number' | 'date',
                        };
                        setCatForm({ ...catForm, fields: next });
                      }}
                      className="sipar-input col-span-4"
                    >
                      <option value="text">Teks</option>
                      <option value="number">Angka</option>
                      <option value="date">Tanggal</option>
                    </select>
                    <button
                      type="button"
                      onClick={() =>
                        setCatForm({
                          ...catForm,
                          fields: catForm.fields.filter((_, i) => i !== idx),
                        })
                      }
                      className="col-span-2 text-[#A62828] font-bold text-center cursor-pointer"
                    >
                      Hapus
                    </button>
                  </div>
                ))}
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#DCE1E5]">
                <OutlineButton type="button" onClick={() => setCategoryModalOpen(false)}>
                  Batal
                </OutlineButton>
                <PrimaryButton type="submit">Simpan Kategori</PrimaryButton>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Import Excel */}
      {importModalOpen && (
        <div className="fixed inset-0 z-50 bg-[#2B4358]/50 flex items-center justify-center p-4">
          <div className="bg-white border border-[#DCE1E5] rounded-[4px] shadow-xl max-w-md w-full overflow-hidden">
            <div className="px-5 py-3 bg-[#F5F6F7] border-b border-[#DCE1E5]">
              <h3 className="text-sm font-bold text-[#2B4358]">
                Import Database Arsip (Excel)
              </h3>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-xs text-[#5F6F7F]">
                Unduh template Excel terlebih dahulu agar format kolom sesuai, lalu unggah file
                <code className="mx-1">.xlsx</code> untuk menambahkan data arsip secara massal.
              </p>
              <SecondaryButton
                type="button"
                onClick={handleDownloadTemplate}
                className="w-full py-2"
              >
                <Download className="w-4 h-4" />
                Unduh Template Import Excel
              </SecondaryButton>

              <form onSubmit={handleImportExcel} className="space-y-4">
                <input
                  type="file"
                  accept=".xlsx,.xls"
                  required
                  onChange={(e) => setImportFile(e.target.files?.[0] || null)}
                  className="block w-full text-xs text-[#5F6F7F] file:mr-3 file:py-1.5 file:px-3 file:rounded-[4px] file:border file:border-[#DCE1E5] file:bg-[#F5F6F7] file:text-[#2B4358] file:font-bold"
                />
                <div className="flex justify-end gap-2 pt-2 border-t border-[#DCE1E5]">
                  <OutlineButton type="button" onClick={() => setImportModalOpen(false)}>
                    Batal
                  </OutlineButton>
                  <PrimaryButton type="submit" disabled={!importFile || importing}>
                    {importing ? 'Mengimpor...' : 'Proses Import'}
                  </PrimaryButton>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Konfirmasi Hapus Arsip (Admin Kantor ONLY) */}
      {isAdmin && confirmDelete && (
        <div className="fixed inset-0 z-50 bg-[#2B4358]/50 flex items-center justify-center p-4">
          <div className="bg-white border border-[#DCE1E5] rounded-[4px] shadow-xl max-w-md w-full overflow-hidden">
            <div className="px-5 py-3 bg-[#F5F6F7] border-b border-[#DCE1E5]">
              <h3 className="text-sm font-bold text-[#2B4358]">Hapus Arsip</h3>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-xs text-[#5F6F7F] leading-relaxed">
                Anda yakin ingin menghapus arsip{' '}
                <strong className="tabular-nums text-[#2196A6]">
                  {confirmDelete.kodeArsip}
                </strong>{' '}
                ({confirmDelete.desa})? Data akan dipindahkan ke menu{' '}
                <strong className="text-[#2B4358]">Arsip Terhapus</strong> dan tercatat pada Audit Trail.
              </p>
              <div>
                <label className="block text-xs font-bold text-[#344454] mb-1">
                  Alasan Penghapusan (Opsional)
                </label>
                <input
                  type="text"
                  value={deleteReason}
                  onChange={(e) => setDeleteReason(e.target.value)}
                  placeholder="Contoh: Arsip duplikat / salah input..."
                  className="sipar-input"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-[#DCE1E5]">
                <OutlineButton type="button" onClick={() => setConfirmDelete(null)}>
                  Batal
                </OutlineButton>
                <button
                  type="button"
                  onClick={handleSoftDeleteArchive}
                  className="px-3.5 py-1.5 rounded-[4px] bg-[#A62828] text-white text-xs font-bold hover:bg-[#8E1F1F] cursor-pointer"
                >
                  Ya, Hapus
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Konfirmasi Hapus Massal dari Tabel Utama (Admin Kantor ONLY) */}
      {isAdmin && confirmTableBulkDelete && (
        <div className="fixed inset-0 z-50 bg-[#2B4358]/50 flex items-center justify-center p-4">
          <div className="bg-white border border-[#DCE1E5] rounded-[4px] shadow-xl max-w-md w-full overflow-hidden">
            <div className="px-5 py-3 bg-[#F5F6F7] border-b border-[#DCE1E5]">
              <h3 className="text-sm font-bold text-[#2B4358]">
                Hapus {selectedIds.length} Arsip Terpilih
              </h3>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-xs text-[#5F6F7F] leading-relaxed">
                Anda yakin ingin memindahkan sebanyak{' '}
                <strong className="text-[#A62828] tabular-nums">{selectedIds.length} arsip</strong>{' '}
                yang dipilih ke menu <strong className="text-[#2B4358]">Arsip Terhapus</strong>?
              </p>
              <div>
                <label className="block text-xs font-bold text-[#344454] mb-1">
                  Alasan Penghapusan (Opsional)
                </label>
                <input
                  type="text"
                  value={deleteReason}
                  onChange={(e) => setDeleteReason(e.target.value)}
                  placeholder="Tuliskan alasan penghapusan..."
                  className="sipar-input"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-[#DCE1E5]">
                <OutlineButton
                  type="button"
                  disabled={bulkDeleting}
                  onClick={() => setConfirmTableBulkDelete(false)}
                >
                  Batal
                </OutlineButton>
                <button
                  type="button"
                  disabled={bulkDeleting}
                  onClick={() => executeBulkDelete(selectedIds, 'table')}
                  className="px-3.5 py-1.5 rounded-[4px] bg-[#A62828] text-white text-xs font-bold hover:bg-[#8E1F1F] cursor-pointer disabled:opacity-50"
                >
                  {bulkDeleting ? 'Menghapus...' : `Ya, Hapus (${selectedIds.length})`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Konfirmasi Hapus Permanen Arsip Satuan (Admin Kantor ONLY) */}
      {isAdmin && confirmPermanentDelete && (
        <div className="fixed inset-0 z-50 bg-[#2B4358]/50 flex items-center justify-center p-4">
          <div className="bg-white border border-[#DCE1E5] rounded-[4px] shadow-xl max-w-md w-full overflow-hidden">
            <div className="px-5 py-3 bg-[#FBEAE9] border-b border-[#F2C6C4]">
              <h3 className="text-sm font-bold text-[#A62828]">
                Konfirmasi Hapus Permanen Arsip
              </h3>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-xs text-[#344454] leading-relaxed">
                Anda akan menghapus arsip{' '}
                <strong className="tabular-nums text-[#2B4358]">
                  {confirmPermanentDelete.kodeArsip}
                </strong>{' '}
                ({confirmPermanentDelete.desa}) secara <strong>PERMANEN</strong> dari database.
                Tindakan ini tidak dapat dibatalkan atau dipulihkan kembali.
              </p>
              <div className="flex justify-end gap-2 pt-2 border-t border-[#DCE1E5]">
                <OutlineButton
                  type="button"
                  disabled={trashBusy}
                  onClick={() => setConfirmPermanentDelete(null)}
                >
                  Batal
                </OutlineButton>
                <button
                  type="button"
                  disabled={trashBusy}
                  onClick={handlePermanentDeleteArchive}
                  className="px-3.5 py-1.5 rounded-[4px] bg-[#A62828] text-white text-xs font-bold hover:bg-[#8E1F1F] cursor-pointer disabled:opacity-50"
                >
                  {trashBusy ? 'Menghapus...' : 'Ya, Hapus Permanen'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Konfirmasi Hapus Permanen Massal Arsip (Admin Kantor ONLY) */}
      {isAdmin && confirmBulkPermanentDelete && (
        <div className="fixed inset-0 z-50 bg-[#2B4358]/50 flex items-center justify-center p-4">
          <div className="bg-white border border-[#DCE1E5] rounded-[4px] shadow-xl max-w-md w-full overflow-hidden">
            <div className="px-5 py-3 bg-[#FBEAE9] border-b border-[#F2C6C4]">
              <h3 className="text-sm font-bold text-[#A62828]">
                Konfirmasi Hapus Permanen {trashSelectedIds.length} Arsip
              </h3>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-xs text-[#344454] leading-relaxed">
                Anda yakin ingin menghapus secara <strong>PERMANEN</strong>{' '}
                <strong className="tabular-nums text-[#A62828]">
                  {trashSelectedIds.length} arsip terhapus
                </strong>{' '}
                dari database? Data yang telah dihapus permanen tidak dapat dipulihkan kembali.
              </p>
              <div className="flex justify-end gap-2 pt-2 border-t border-[#DCE1E5]">
                <OutlineButton
                  type="button"
                  disabled={trashBusy}
                  onClick={() => setConfirmBulkPermanentDelete(false)}
                >
                  Batal
                </OutlineButton>
                <button
                  type="button"
                  disabled={trashBusy}
                  onClick={handleBulkPermanentDeleteArchives}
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

      {/* Modal: Menu Hapus Data Arsip (Filter + Multi-Select - Admin Kantor ONLY) */}
      {isAdmin && bulkModalOpen && (
        <div className="fixed inset-0 z-50 bg-[#2B4358]/50 flex items-center justify-center p-4">
          <div className="bg-white border border-[#DCE1E5] rounded-[4px] shadow-xl max-w-5xl w-full max-h-[92vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3 border-b border-[#DCE1E5] bg-[#F5F6F7]">
              <div>
                <h3 className="text-sm font-bold text-[#2B4358]">
                  Menu Hapus Data Arsip
                </h3>
                <p className="text-[11px] text-[#5F6F7F]">
                  Filter data arsip lalu pilih satu atau beberapa arsip sekaligus untuk dihapus.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBulkModalOpen(false)}
                className="p-1 rounded-[4px] text-[#5F6F7F] hover:bg-[#DCE1E5]/50 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Filters + Range */}
            <div className="p-4 border-b border-[#DCE1E5] bg-white space-y-2.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#5F6F7F] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={bulkSearch}
                    onChange={(e) => {
                      setBulkSearch(e.target.value);
                      setBulkRangeStart(1);
                      setBulkRangeEnd(100);
                    }}
                    placeholder="Cari kode arsip, no. hak, SU, desa..."
                    className="sipar-input pl-8"
                  />
                </div>
                <select
                  value={bulkCategory}
                  onChange={(e) => {
                    setBulkCategory(e.target.value);
                    setBulkRangeStart(1);
                    setBulkRangeEnd(100);
                  }}
                  className="sipar-input"
                >
                  <option value="ALL">Semua Kategori</option>
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.code}>
                      {cat.name} ({cat.code})
                    </option>
                  ))}
                </select>
                <select
                  value={bulkStatus}
                  onChange={(e) => {
                    setBulkStatus(e.target.value);
                    setBulkRangeStart(1);
                    setBulkRangeEnd(100);
                  }}
                  className="sipar-input"
                >
                  <option value="ALL">Semua Status</option>
                  <option value="TERSEDIA">Tersedia</option>
                  <option value="RUSAK">Rusak</option>
                  <option value="DIPINJAM">Sedang Dipinjam</option>
                  <option value="DIPESAN">Dipesan</option>
                </select>
                <input
                  type="text"
                  value={bulkKecamatan}
                  onChange={(e) => {
                    setBulkKecamatan(e.target.value);
                    setBulkRangeStart(1);
                    setBulkRangeEnd(100);
                  }}
                  placeholder="Filter Kecamatan..."
                  className="sipar-input"
                />
                <input
                  type="text"
                  value={bulkDesa}
                  onChange={(e) => {
                    setBulkDesa(e.target.value);
                    setBulkRangeStart(1);
                    setBulkRangeEnd(100);
                  }}
                  placeholder="Filter Desa / Kel..."
                  className="sipar-input"
                />
                <input
                  type="text"
                  value={bulkNomorHak}
                  onChange={(e) => {
                    setBulkNomorHak(e.target.value);
                    setBulkRangeStart(1);
                    setBulkRangeEnd(100);
                  }}
                  placeholder="Filter Nomor Hak..."
                  className="sipar-input tabular-nums"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-[#344454]">Rentang No:</span>
                  <input
                    type="number"
                    min={1}
                    value={bulkRangeStart}
                    onChange={(e) => {
                      const val = Math.max(1, Number(e.target.value) || 1);
                      setBulkRangeStart(val);
                      if (bulkRangeEnd < val) setBulkRangeEnd(val + 99);
                    }}
                    className="sipar-input !w-20 !py-1 text-center tabular-nums"
                  />
                  <span className="text-[#5F6F7F]">s/d</span>
                  <input
                    type="number"
                    min={bulkRangeStart}
                    max={bulkRangeStart + 99}
                    value={bulkRangeEnd}
                    onChange={(e) => {
                      const val = Math.max(
                        bulkRangeStart,
                        Math.min(bulkRangeStart + 99, Number(e.target.value) || bulkRangeStart)
                      );
                      setBulkRangeEnd(val);
                    }}
                    className="sipar-input !w-20 !py-1 text-center tabular-nums"
                  />
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      disabled={bulkRangeStart <= 1}
                      onClick={() => stepBulkRange(-1)}
                      className="p-1.5 rounded-[4px] border border-[#DCE1E5] bg-white text-[#2196A6] hover:bg-[#F5F6F7] disabled:opacity-40 cursor-pointer"
                      title="Rentang sebelumnya"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={bulkRangeEnd >= bulkTotal}
                      onClick={() => stepBulkRange(1)}
                      className="p-1.5 rounded-[4px] border border-[#DCE1E5] bg-white text-[#2196A6] hover:bg-[#F5F6F7] disabled:opacity-40 cursor-pointer"
                      title="Rentang berikutnya"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <span className="text-[11px] text-[#5F6F7F] tabular-nums">
                    ({bulkResults.length} tampil dari {bulkTotal} total)
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  {bulkSelectedIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setBulkSelectedIds([]);
                        setBulkConfirmStep(false);
                      }}
                      className="text-[11px] font-bold text-[#5F6F7F] hover:text-[#2B4358] underline cursor-pointer"
                    >
                      Reset Pilihan
                    </button>
                  )}
                  <span className="px-2 py-0.5 rounded-[3px] border border-[#F2C6C4] bg-[#FBEAE9] text-[#A62828] font-bold text-[11px] tabular-nums">
                    {bulkSelectedIds.length} dipilih
                  </span>
                </div>
              </div>
            </div>

            {/* Multi-select List */}
            <div className="flex-1 overflow-y-auto bg-white">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-[#F5F6F7] border-b border-[#DCE1E5] text-[11px] font-bold text-[#344454]">
                  <tr>
                    <th className="py-2 pl-4 pr-2 w-9">
                      <input
                        type="checkbox"
                        title="Pilih semua yang dapat dihapus"
                        checked={(() => {
                          const deletable = bulkResults.filter(
                            (a) => a.status !== 'DIPINJAM' && a.status !== 'DIPESAN'
                          );
                          return (
                            deletable.length > 0 &&
                            deletable.every((a) => bulkSelectedIds.includes(a.id))
                          );
                        })()}
                        onChange={(e) => {
                          const deletableIds = bulkResults
                            .filter((a) => a.status !== 'DIPINJAM' && a.status !== 'DIPESAN')
                            .map((a) => a.id);
                          if (e.target.checked) {
                            setBulkSelectedIds((prev) =>
                              Array.from(new Set([...prev, ...deletableIds]))
                            );
                          } else {
                            setBulkSelectedIds((prev) =>
                              prev.filter((id) => !deletableIds.includes(id))
                            );
                          }
                          setBulkConfirmStep(false);
                        }}
                        className="rounded-[2px] border-[#DCE1E5] accent-[#A62828] cursor-pointer"
                      />
                    </th>
                    <th className="py-2 px-3">Kode Arsip</th>
                    <th className="py-2 px-3">Kategori</th>
                    <th className="py-2 px-3">Desa / Kecamatan</th>
                    <th className="py-2 px-3">No. Hak / No. SU</th>
                    <th className="py-2 px-3">Lokasi</th>
                    <th className="py-2 px-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DCE1E5]">
                  {bulkLoading ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-[#5F6F7F]">
                        Memuat data arsip...
                      </td>
                    </tr>
                  ) : bulkResults.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-[#5F6F7F]">
                        Tidak ada arsip yang cocok dengan filter.
                      </td>
                    </tr>
                  ) : (
                    bulkResults.map((item) => {
                      const isLocked = item.status === 'DIPINJAM' || item.status === 'DIPESAN';
                      const checked = bulkSelectedIds.includes(item.id);
                      return (
                        <tr
                          key={item.id}
                          onClick={() => {
                            if (isLocked) return;
                            setBulkSelectedIds((prev) =>
                              prev.includes(item.id)
                                ? prev.filter((id) => id !== item.id)
                                : [...prev, item.id]
                            );
                            setBulkConfirmStep(false);
                          }}
                          className={`transition-colors ${
                            isLocked
                              ? 'opacity-60 bg-[#F5F6F7] cursor-not-allowed'
                              : checked
                                ? 'bg-[#FBEAE9]/55 cursor-pointer'
                                : 'hover:bg-[#F5F6F7] cursor-pointer'
                          }`}
                        >
                          <td className="py-2 pl-4 pr-2" onClick={(e) => e.stopPropagation()}>
                            <input
                              type="checkbox"
                              disabled={isLocked}
                              checked={checked}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setBulkSelectedIds((prev) => [...prev, item.id]);
                                } else {
                                  setBulkSelectedIds((prev) =>
                                    prev.filter((id) => id !== item.id)
                                  );
                                }
                                setBulkConfirmStep(false);
                              }}
                              className="rounded-[2px] border-[#DCE1E5] accent-[#A62828] cursor-pointer disabled:cursor-not-allowed"
                            />
                          </td>
                          <td className="py-2 px-3 tabular-nums font-bold text-[#2196A6] whitespace-nowrap">
                            {item.kodeArsip}
                          </td>
                          <td className="py-2 px-3 font-bold text-[#2B4358]">
                            {item.categoryCode}
                          </td>
                          <td className="py-2 px-3">
                            <span className="font-bold text-[#2B4358]">{item.desa}</span>
                            <span className="text-[#5F6F7F]"> · Kec. {item.kecamatan}</span>
                          </td>
                          <td className="py-2 px-3 tabular-nums text-[#344454]">
                            {item.nomorHak || item.nomorBerkas || '-'} ·{' '}
                            {item.nomorSuratUkur || '-'}
                          </td>
                          <td className="py-2 px-3 text-[#5F6F7F]">
                            {item.rak} · {item.lemari} · {item.nomorBoks}
                          </td>
                          <td className="py-2 px-3">
                            <ArchiveStatusText status={item.status} />
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Footer with Inline Confirmation */}
            <div className="px-5 py-3 border-t border-[#DCE1E5] bg-[#F5F6F7] flex flex-wrap items-center justify-between gap-3">
              {bulkConfirmStep && bulkSelectedIds.length > 0 ? (
                <>
                  <p className="text-xs font-bold text-[#A62828]">
                    Konfirmasi: Yakin ingin menghapus {bulkSelectedIds.length} arsip terpilih?
                  </p>
                  <div className="flex items-center gap-2">
                    <OutlineButton
                      type="button"
                      disabled={bulkDeleting}
                      onClick={() => setBulkConfirmStep(false)}
                    >
                      Batal
                    </OutlineButton>
                    <button
                      type="button"
                      disabled={bulkDeleting}
                      onClick={() => executeBulkDelete(bulkSelectedIds, 'modal')}
                      className="px-3.5 py-1.5 rounded-[4px] bg-[#A62828] text-white text-xs font-bold hover:bg-[#8E1F1F] cursor-pointer disabled:opacity-50"
                    >
                      {bulkDeleting
                        ? 'Menghapus...'
                        : `Ya, Hapus Sekarang (${bulkSelectedIds.length})`}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <span className="text-[11px] text-[#5F6F7F]">
                    Arsip berstatus Sedang Dipinjam atau Dipesan tidak dapat dipilih untuk dihapus.
                  </span>
                  <div className="flex items-center gap-2">
                    <OutlineButton type="button" onClick={() => setBulkModalOpen(false)}>
                      Tutup
                    </OutlineButton>
                    <button
                      type="button"
                      disabled={bulkSelectedIds.length === 0}
                      onClick={() => setBulkConfirmStep(true)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[4px] bg-[#A62828] text-white text-xs font-bold hover:bg-[#8E1F1F] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Hapus Terpilih ({bulkSelectedIds.length})
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
