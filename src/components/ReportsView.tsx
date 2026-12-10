import { useEffect, useState } from 'react';
import { FileSpreadsheet, FileText, Printer, Search } from 'lucide-react';
import {
  apiDownloadBlob,
  apiFetch,
  triggerBlobDownload,
} from '../lib/api.ts';
import type { ArchiveCategory, AuthUser } from '../types/sipar.ts';
import {
  OutlineButton,
  PrimaryButton,
  SecondaryButton,
  type OfficeIdentity,
} from './ui/SiparUI.tsx';

interface ReportsViewProps {
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
  officeIdentity?: OfficeIdentity;
}

const REPORT_TYPES = [
  { key: 'ALL_LOANS', label: '1. Seluruh Peminjaman' },
  { key: 'BT_LOANS', label: '2. Peminjaman Buku Tanah (BT)' },
  { key: 'SU_LOANS', label: '3. Peminjaman Surat Ukur (SU)' },
  { key: 'WARKAH_LOANS', label: '4. Peminjaman Warkah' },
  { key: 'CUSTOM_LOANS', label: '5. Peminjaman Arsip Custom' },
  { key: 'RETURNS', label: '6. Pengembalian Arsip' },
  { key: 'OVERDUE', label: '7. Arsip Terlambat' },
  { key: 'USER_ACTIVITY', label: '8. Aktivitas Pengguna' },
  { key: 'AVAILABILITY_STATS', label: '9. Statistik Ketersediaan Arsip' },
];

export function ReportsView({ onNotify, officeIdentity }: ReportsViewProps) {
  const [reportType, setReportType] = useState('ALL_LOANS');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [month, setMonth] = useState('');
  const [year, setYear] = useState('');
  const [borrowerId, setBorrowerId] = useState('ALL');
  const [categoryCode, setCategoryCode] = useState('ALL');
  const [desa, setDesa] = useState('');
  const [kecamatan, setKecamatan] = useState('');
  const [status, setStatus] = useState('ALL');

  const [usersList, setUsersList] = useState<AuthUser[]>([]);
  const [categories, setCategories] = useState<ArchiveCategory[]>([]);
  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState<{
    title: string;
    headers: string[];
    rows: string[][];
  }>({ title: '', headers: [], rows: [] });

  useEffect(() => {
    Promise.all([
      apiFetch<{ users: AuthUser[] }>('/api/users').catch(() => ({ users: [] })),
      apiFetch<{ categories: ArchiveCategory[] }>('/api/archives/categories').catch(() => ({
        categories: [],
      })),
    ]).then(([uRes, cRes]) => {
      setUsersList(uRes.users);
      setCategories(cRes.categories);
    });
  }, []);

  function buildParams() {
    const p = new URLSearchParams({ type: reportType });
    if (startDate) p.set('startDate', startDate);
    if (endDate) p.set('endDate', endDate);
    if (month) p.set('month', month);
    if (year) p.set('year', year);
    if (borrowerId !== 'ALL') p.set('borrowerId', borrowerId);
    if (categoryCode !== 'ALL') p.set('categoryCode', categoryCode);
    if (desa.trim()) p.set('desa', desa.trim());
    if (kecamatan.trim()) p.set('kecamatan', kecamatan.trim());
    if (status !== 'ALL') p.set('status', status);
    return p;
  }

  async function loadReport() {
    setLoading(true);
    try {
      const res = await apiFetch<{ title: string; headers: string[]; rows: string[][] }>(
        `/api/reports?${buildParams().toString()}`
      );
      setReport(res);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal memuat laporan.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadReport();
  }, [reportType]);

  async function handleExport(format: 'excel' | 'pdf') {
    try {
      const blob = await apiDownloadBlob(
        `/api/reports/export/${format}?${buildParams().toString()}`
      );
      triggerBlobDownload(
        blob,
        `laporan_${reportType.toLowerCase()}.${format === 'excel' ? 'xlsx' : 'pdf'}`
      );
      onNotify('success', `Laporan ${format.toUpperCase()} berhasil diunduh.`);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal mengekspor laporan.');
    }
  }

  return (
    <div className="space-y-4">
      <div className="sipar-card overflow-hidden no-print">
        <div className="px-4 py-3 bg-[#F5F6F7] border-b border-[#DCE1E5] flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <h2 className="text-sm font-bold text-[#2B4358] uppercase tracking-wide">
            Laporan & Rekapitulasi ARSIP MANIS
          </h2>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <OutlineButton type="button" onClick={() => handleExport('excel')}>
              <FileSpreadsheet className="w-3.5 h-3.5 text-[#1E6B43]" />
              Export Excel
            </OutlineButton>
            <OutlineButton type="button" onClick={() => handleExport('pdf')}>
              <FileText className="w-3.5 h-3.5 text-[#A62828]" />
              Export PDF
            </OutlineButton>
            <SecondaryButton type="button" onClick={() => window.print()}>
              <Printer className="w-3.5 h-3.5" />
              Cetak
            </SecondaryButton>
          </div>
        </div>

        {/* Report Type Selector + Administrative 2-Column Filters */}
        <div className="p-4 space-y-3 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-3">
            <div>
              <label className="block font-bold text-[#344454] mb-1">Jenis Laporan</label>
              <select
                value={reportType}
                onChange={(e) => setReportType(e.target.value)}
                className="sipar-input font-bold"
              >
                {REPORT_TYPES.map((rt) => (
                  <option key={rt.key} value={rt.key}>
                    {rt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-[#344454] mb-1">Bulan</label>
                <input
                  type="number"
                  min={1}
                  max={12}
                  placeholder="1-12"
                  value={month}
                  onChange={(e) => setMonth(e.target.value)}
                  className="sipar-input tabular-nums"
                />
              </div>
              <div>
                <label className="block font-bold text-[#344454] mb-1">Tahun</label>
                <input
                  type="number"
                  placeholder="2026"
                  value={year}
                  onChange={(e) => setYear(e.target.value)}
                  className="sipar-input tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="block font-bold text-[#344454] mb-1">Tanggal Mulai</label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="sipar-input tabular-nums"
              />
            </div>
            <div>
              <label className="block font-bold text-[#344454] mb-1">Tanggal Akhir</label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="sipar-input tabular-nums"
              />
            </div>

            <div>
              <label className="block font-bold text-[#344454] mb-1">Peminjam / User</label>
              <select
                value={borrowerId}
                onChange={(e) => setBorrowerId(e.target.value)}
                className="sipar-input"
              >
                <option value="ALL">Semua Pegawai</option>
                {usersList.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.fullName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-bold text-[#344454] mb-1">Jenis Arsip</label>
              <select
                value={categoryCode}
                onChange={(e) => setCategoryCode(e.target.value)}
                className="sipar-input"
              >
                <option value="ALL">Semua Kategori</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.code}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-bold text-[#344454] mb-1">Desa</label>
              <input
                type="text"
                value={desa}
                onChange={(e) => setDesa(e.target.value)}
                placeholder="Semua desa"
                className="sipar-input"
              />
            </div>
            <div>
              <label className="block font-bold text-[#344454] mb-1">Kecamatan</label>
              <input
                type="text"
                value={kecamatan}
                onChange={(e) => setKecamatan(e.target.value)}
                placeholder="Semua kecamatan"
                className="sipar-input"
              />
            </div>

            <div>
              <label className="block font-bold text-[#344454] mb-1">Status Transaksi</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="sipar-input"
              >
                <option value="ALL">Semua Status</option>
                <option value="MENUNGGU_PERSETUJUAN">Menunggu Persetujuan</option>
                <option value="SIAP_DIAMBIL">Siap Diambil</option>
                <option value="SEDANG_DIPINJAM">Sedang Dipinjam</option>
                <option value="MENUNGGU_PENGEMBALIAN">Menunggu Pengembalian</option>
                <option value="SELESAI">Selesai</option>
                <option value="DITOLAK">Ditolak</option>
              </select>
            </div>
            <div className="flex items-end">
              <PrimaryButton type="button" onClick={loadReport} className="py-2">
                <Search className="w-3.5 h-3.5" />
                Terapkan Filter
              </PrimaryButton>
            </div>
          </div>
        </div>
      </div>

      {/* Report Output Table (Print-Ready) */}
      <div className="sipar-card overflow-hidden">
        <div className="px-4 py-3 border-b border-[#DCE1E5] bg-[#F5F6F7] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <p className="text-[11px] font-bold text-[#2196A6] uppercase tracking-wide">
              {officeIdentity?.officeName || 'KANTOR PERTANAHAN KABUPATEN INDRAMAYU'} — ARSIP MANIS
            </p>
            <h3 className="text-sm font-bold text-[#2B4358] mt-0.5">
              {report.title || 'Laporan'}
            </h3>
          </div>
          <p className="text-xs font-bold text-[#5F6F7F] tabular-nums">
            Total {report.rows.length} baris data
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#DCE1E5] bg-[#F5F6F7] text-[11px] font-bold text-[#344454]">
                {report.headers.map((h) => (
                  <th key={h} className="py-2.5 px-3 whitespace-nowrap">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE1E5] bg-white">
              {loading ? (
                <tr>
                  <td
                    colSpan={Math.max(1, report.headers.length)}
                    className="py-8 text-center text-[#5F6F7F]"
                  >
                    Menyusun laporan...
                  </td>
                </tr>
              ) : report.rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={Math.max(1, report.headers.length)}
                    className="py-8 text-center text-[#5F6F7F]"
                  >
                    Tidak ada data laporan untuk kriteria filter ini.
                  </td>
                </tr>
              ) : (
                report.rows.map((row, idx) => (
                  <tr key={idx} className="hover:bg-[#F5F6F7] transition-colors">
                    {row.map((cell, ci) => (
                      <td key={ci} className="py-2 px-3 text-[#344454]">
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
