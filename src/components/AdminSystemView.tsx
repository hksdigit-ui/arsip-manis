import React, { useEffect, useState } from 'react';
import {
  Database,
  Download,
  FlaskConical,
  HardDrive,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import {
  apiDownloadBlob,
  apiFetch,
  triggerBlobDownload,
} from '../lib/api.ts';
import { formatDateTimeId } from './StatusText.tsx';
import { OutlineButton, PrimaryButton, SecondaryButton } from './ui/SiparUI.tsx';

interface AdminSystemViewProps {
  mode: 'audit' | 'settings';
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
  onIdentityUpdated?: () => void;
}

export function AdminSystemView({
  mode,
  onNotify,
  onIdentityUpdated,
}: AdminSystemViewProps) {
  // Audit state
  const [logs, setLogs] = useState<any[]>([]);
  const [auditPage, setAuditPage] = useState(1);
  const [auditTotalPages, setAuditTotalPages] = useState(1);
  const [auditAction, setAuditAction] = useState('ALL');
  const [auditSearch, setAuditSearch] = useState('');

  // Settings, Demo & Backup state
  const [settings, setSettings] = useState({
    officeName: 'KANTOR PERTANAHAN KABUPATEN INDRAMAYU',
    ministryName: 'ARSIP MANIS — Manajemen Arsip Indramayu Sinergis',
    officeAddress: '',
    officePhone: '',
    officeEmail: '',
    headOfArchiveName: '',
    headOfArchiveNip: '',
    defaultLoanDays: 7,
    backupScheduleCron: '0 2 * * *',
    backupRetentionDays: 30,
  });
  const [hasDemoData, setHasDemoData] = useState(false);
  const [demoStats, setDemoStats] = useState({ archives: 0, users: 0 });
  const [demoPassword, setDemoPassword] = useState('');
  const [backups, setBackups] = useState<
    Array<{ fileName: string; sizeBytes: number; createdAt: string }>
  >([]);
  const [backupStatusInfo, setBackupStatusInfo] = useState<{
    lastBackupAt: string | null;
    lastBackupStatus: string | null;
    lastBackupMessage: string | null;
  }>({ lastBackupAt: null, lastBackupStatus: null, lastBackupMessage: null });

  const [busy, setBusy] = useState(false);

  async function loadAudit(page = 1) {
    try {
      const p = new URLSearchParams({ page: String(page), limit: '25' });
      if (auditAction !== 'ALL') p.set('action', auditAction);
      if (auditSearch.trim()) p.set('search', auditSearch.trim());
      const res = await apiFetch<{
        logs: any[];
        pagination: { page: number; totalPages: number };
      }>(`/api/admin/audit-logs?${p.toString()}`);
      setLogs(res.logs);
      setAuditPage(res.pagination.page);
      setAuditTotalPages(res.pagination.totalPages);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal memuat audit trail.');
    }
  }

  async function loadSettingsAndBackups() {
    try {
      const [sRes, bRes] = await Promise.all([
        apiFetch<{
          settings: any;
          hasDemoData: boolean;
          demoStats: { archives: number; users: number };
        }>('/api/admin/settings'),
        apiFetch<{
          backups: Array<{ fileName: string; sizeBytes: number; createdAt: string }>;
          lastBackupAt: string | null;
          lastBackupStatus: string | null;
          lastBackupMessage: string | null;
        }>('/api/admin/backups'),
      ]);
      if (sRes.settings) {
        setSettings({
          officeName: sRes.settings.officeName || '',
          ministryName: sRes.settings.ministryName || '',
          officeAddress: sRes.settings.officeAddress || '',
          officePhone: sRes.settings.officePhone || '',
          officeEmail: sRes.settings.officeEmail || '',
          headOfArchiveName: sRes.settings.headOfArchiveName || '',
          headOfArchiveNip: sRes.settings.headOfArchiveNip || '',
          defaultLoanDays: sRes.settings.defaultLoanDays || 7,
          backupScheduleCron: sRes.settings.backupScheduleCron || '0 2 * * *',
          backupRetentionDays: sRes.settings.backupRetentionDays || 30,
        });
      }
      setHasDemoData(sRes.hasDemoData);
      setDemoStats(sRes.demoStats);
      setBackups(bRes.backups);
      setBackupStatusInfo({
        lastBackupAt: bRes.lastBackupAt,
        lastBackupStatus: bRes.lastBackupStatus,
        lastBackupMessage: bRes.lastBackupMessage,
      });
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal memuat pengaturan sistem.');
    }
  }

  useEffect(() => {
    if (mode === 'audit') loadAudit(1);
    else loadSettingsAndBackups();
  }, [mode, auditAction]);

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          ...settings,
          defaultLoanDays: Number(settings.defaultLoanDays),
          backupRetentionDays: Number(settings.backupRetentionDays),
        }),
      });
      onNotify('success', 'Pengaturan instansi dan kebijakan backup berhasil disimpan.');
      if (onIdentityUpdated) onIdentityUpdated();
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal menyimpan pengaturan.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSeedDemo(e: React.FormEvent) {
    e.preventDefault();
    if (demoPassword.length < 8) {
      onNotify('error', 'Kata sandi untuk akun demo minimal 8 karakter.');
      return;
    }
    setBusy(true);
    try {
      const res = await apiFetch<{
        archivesCreated: number;
        accountsCreated: Array<{ username: string; roleCode: string }>;
      }>('/api/admin/demo/seed', {
        method: 'POST',
        body: JSON.stringify({ demoPassword }),
      });
      onNotify(
        'success',
        `Data demo dimuat (${res.archivesCreated} arsip: BT-001, SU-001, BT-002, WRK-001 dan ${res.accountsCreated.length} akun demo).`
      );
      setDemoPassword('');
      loadSettingsAndBackups();
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal memuat data demo.');
    } finally {
      setBusy(false);
    }
  }

  async function handleClearDemo() {
    setBusy(true);
    try {
      const res = await apiFetch<{
        removedArchives: number;
        removedLoans: number;
        removedUsers: number;
      }>('/api/admin/demo/clear', { method: 'POST' });
      onNotify(
        'success',
        `Data demo dibersihkan (${res.removedArchives} arsip, ${res.removedLoans} transaksi, ${res.removedUsers} akun demo).`
      );
      loadSettingsAndBackups();
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal menghapus data demo.');
    } finally {
      setBusy(false);
    }
  }

  async function handleTriggerBackup() {
    setBusy(true);
    try {
      const res = await apiFetch<{ backup: { fileName: string } }>(
        '/api/admin/backups/trigger',
        { method: 'POST' }
      );
      onNotify('success', `Backup manual ${res.backup.fileName} berhasil dibuat.`);
      loadSettingsAndBackups();
    } catch (err: any) {
      onNotify('error', err.message || 'Backup gagal.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDownloadBackup(fileName: string) {
    try {
      const blob = await apiDownloadBlob(
        `/api/admin/backups/${encodeURIComponent(fileName)}/download`
      );
      triggerBlobDownload(blob, fileName);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal mengunduh file backup.');
    }
  }

  if (mode === 'audit') {
    return (
      <div className="space-y-4">
        <div className="sipar-card px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="text-sm font-bold text-[#2B4358] uppercase tracking-wide">
            Audit Trail & Jejak Keamanan
          </h2>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <input
              type="text"
              value={auditSearch}
              onChange={(e) => setAuditSearch(e.target.value)}
              placeholder="Cari deskripsi..."
              className="sipar-input w-44"
            />
            <select
              value={auditAction}
              onChange={(e) => setAuditAction(e.target.value)}
              className="sipar-input w-48"
            >
              <option value="ALL">Semua Aktivitas</option>
              <option value="LOGIN">Login</option>
              <option value="LOGOUT">Logout</option>
              <option value="ARCHIVE_CREATE">Tambah Arsip</option>
              <option value="ARCHIVE_UPDATE">Edit Arsip</option>
              <option value="ARCHIVE_DELETE">Hapus Arsip</option>
              <option value="ARCHIVE_BULK_DELETE">Hapus Massal Arsip</option>
              <option value="ARCHIVE_RESTORE">Pulihkan Arsip</option>
              <option value="ARCHIVE_BULK_RESTORE">Pulihkan Massal Arsip</option>
              <option value="ARCHIVE_PERMANENT_DELETE">Hapus Permanen Arsip</option>
              <option value="ARCHIVE_BULK_PERMANENT_DELETE">Hapus Permanen Massal Arsip</option>
              <option value="LOAN_SUBMIT">Pengajuan Pinjam</option>
              <option value="LOAN_APPROVE">Persetujuan</option>
              <option value="LOAN_REJECT">Penolakan</option>
              <option value="LOAN_HANDOVER">Penyerahan Fisik</option>
              <option value="LOAN_RETURN_CONFIRM">Konfirmasi Pengembalian</option>
              <option value="LOAN_DELETE">Hapus Log Peminjaman</option>
              <option value="LOAN_BULK_DELETE">Hapus Massal Log Peminjaman</option>
              <option value="LOAN_RESTORE">Pulihkan Log Peminjaman</option>
              <option value="LOAN_BULK_RESTORE">Pulihkan Massal Log Peminjaman</option>
              <option value="LOAN_PERMANENT_DELETE">Hapus Permanen Log Peminjaman</option>
              <option value="LOAN_BULK_PERMANENT_DELETE">Hapus Permanen Massal Log</option>
              <option value="USER_CREATE">Buat User</option>
              <option value="USER_UPDATE">Edit User</option>
              <option value="BACKUP_CREATE">Backup Database</option>
            </select>
            <PrimaryButton type="button" onClick={() => loadAudit(1)}>
              Cari
            </PrimaryButton>
          </div>
        </div>

        <div className="sipar-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#DCE1E5] bg-[#F5F6F7] text-[11px] font-bold text-[#344454]">
                  <th className="py-2.5 px-3">Waktu</th>
                  <th className="py-2.5 px-3">Pengguna</th>
                  <th className="py-2.5 px-3">Aktivitas</th>
                  <th className="py-2.5 px-3">Deskripsi</th>
                  <th className="py-2.5 px-3">Alamat IP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE1E5] bg-white">
                {logs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-[#5F6F7F]">
                      Belum ada rekaman audit.
                    </td>
                  </tr>
                ) : (
                  logs.map((l) => (
                    <tr key={l.id} className="hover:bg-[#F5F6F7] transition-colors">
                      <td className="py-2 px-3 tabular-nums text-[#5F6F7F] whitespace-nowrap">
                        {formatDateTimeId(l.createdAt)}
                      </td>
                      <td className="py-2 px-3">
                        <div className="font-bold text-[#2B4358]">{l.userName}</div>
                        <div className="text-[11px] text-[#5F6F7F]">{l.userRole || '-'}</div>
                      </td>
                      <td className="py-2 px-3 tabular-nums font-bold text-[#2196A6] whitespace-nowrap">
                        {l.action}
                      </td>
                      <td className="py-2 px-3 text-[#344454]">{l.description}</td>
                      <td className="py-2 px-3 tabular-nums text-[#5F6F7F] whitespace-nowrap">
                        {l.ipAddress || '-'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <div className="px-4 py-2.5 border-t border-[#DCE1E5] flex items-center justify-between text-xs text-[#5F6F7F] bg-[#F5F6F7]">
            <span>
              Halaman <strong className="tabular-nums text-[#2B4358]">{auditPage}</strong>{' '}
              dari <strong className="tabular-nums text-[#2B4358]">{auditTotalPages}</strong>
            </span>
            <div className="flex gap-2">
              <OutlineButton
                type="button"
                disabled={auditPage <= 1}
                onClick={() => loadAudit(auditPage - 1)}
                className="px-3 py-1"
              >
                Sebelumnya
              </OutlineButton>
              <OutlineButton
                type="button"
                disabled={auditPage >= auditTotalPages}
                onClick={() => loadAudit(auditPage + 1)}
                className="px-3 py-1"
              >
                Berikutnya
              </OutlineButton>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Pengaturan Kantor */}
      <div className="sipar-card overflow-hidden">
        <div className="px-4 py-3 bg-[#F5F6F7] border-b border-[#DCE1E5]">
          <h2 className="text-sm font-bold text-[#2B4358] uppercase tracking-wide">
            Pengaturan Instansi & Kebijakan Peminjaman
          </h2>
        </div>
        <form onSubmit={handleSaveSettings} className="p-4 space-y-4 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-3">
            <div>
              <label className="block font-bold text-[#344454] mb-1">
                Nama Kementerian / Induk Instansi
              </label>
              <input
                type="text"
                required
                value={settings.ministryName}
                onChange={(e) => setSettings({ ...settings, ministryName: e.target.value })}
                className="sipar-input"
              />
            </div>
            <div>
              <label className="block font-bold text-[#344454] mb-1">Nama Kantor</label>
              <input
                type="text"
                required
                value={settings.officeName}
                onChange={(e) => setSettings({ ...settings, officeName: e.target.value })}
                className="sipar-input"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block font-bold text-[#344454] mb-1">Alamat Kantor</label>
              <input
                type="text"
                required
                value={settings.officeAddress}
                onChange={(e) => setSettings({ ...settings, officeAddress: e.target.value })}
                className="sipar-input"
              />
            </div>

            <div>
              <label className="block font-bold text-[#344454] mb-1">
                Default Durasi Pinjam (Hari)
              </label>
              <input
                type="number"
                min={1}
                max={90}
                value={settings.defaultLoanDays}
                onChange={(e) =>
                  setSettings({ ...settings, defaultLoanDays: Number(e.target.value) })
                }
                className="sipar-input tabular-nums"
              />
            </div>
            <div>
              <label className="block font-bold text-[#344454] mb-1">
                Retensi Backup (Hari)
              </label>
              <input
                type="number"
                min={1}
                max={365}
                value={settings.backupRetentionDays}
                onChange={(e) =>
                  setSettings({ ...settings, backupRetentionDays: Number(e.target.value) })
                }
                className="sipar-input tabular-nums"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block font-bold text-[#344454] mb-1">
                Jadwal Backup Otomatis (Cron)
              </label>
              <input
                type="text"
                value={settings.backupScheduleCron}
                onChange={(e) =>
                  setSettings({ ...settings, backupScheduleCron: e.target.value })
                }
                className="sipar-input tabular-nums"
              />
            </div>
          </div>

          <div className="flex justify-end pt-3 border-t border-[#DCE1E5]">
            <PrimaryButton type="submit" disabled={busy}>
              Simpan Pengaturan
            </PrimaryButton>
          </div>
        </form>
      </div>

      {/* Data Demo & Pengujian */}
      <div className="sipar-card overflow-hidden">
        <div className="px-4 py-3 bg-[#F5F6F7] border-b border-[#DCE1E5]">
          <h3 className="text-sm font-bold text-[#2B4358] flex items-center gap-2 uppercase tracking-wide">
            <FlaskConical className="w-4 h-4 text-[#2196A6]" />
            Data Demo Pengujian (Terpisah dari Data Asli)
          </h3>
          <p className="text-[11px] text-[#5F6F7F] mt-0.5">
            Memuat data uji standar: BT-001 (dengan relasi SU-001), BT-002 (tanpa SU), WRK-001,
            serta akun pengujian petugas_demo & peminjam_demo. Dapat dihapus bersih sebelum
            go-live.
          </p>
        </div>

        <div className="p-4">
          {hasDemoData ? (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-[4px] bg-[#FEF6DC] border border-[#F2DC96] text-xs">
              <div className="text-[#8A5A00]">
                <strong>Data Demo Aktif:</strong> {demoStats.archives} arsip demo dan{' '}
                {demoStats.users} akun demo tersimpan di database. Hapus sebelum aplikasi
                digunakan secara resmi.
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={handleClearDemo}
                className="px-3.5 py-1.5 rounded-[4px] bg-[#B91C1C] text-white font-bold hover:bg-[#991B1B] flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Hapus Seluruh Data Demo
              </button>
            </div>
          ) : (
            <form
              onSubmit={handleSeedDemo}
              className="flex flex-col sm:flex-row sm:items-end gap-3 text-xs"
            >
              <div className="flex-1">
                <label className="block font-bold text-[#344454] mb-1">
                  Kata Sandi untuk Akun Uji (petugas_demo & peminjam_demo)
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={demoPassword}
                  onChange={(e) => setDemoPassword(e.target.value)}
                  placeholder="Masukkan kata sandi pengujian (min. 8 karakter)"
                  className="sipar-input"
                />
              </div>
              <SecondaryButton type="submit" disabled={busy}>
                Muat Data Demo Pengujian
              </SecondaryButton>
            </form>
          )}
        </div>
      </div>

      {/* Backup & Pemulihan Database */}
      <div className="sipar-card overflow-hidden">
        <div className="px-4 py-3 bg-[#F5F6F7] border-b border-[#DCE1E5] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-[#2B4358] flex items-center gap-2 uppercase tracking-wide">
              <Database className="w-4 h-4 text-[#2196A6]" />
              Backup Database & Dokumen Berita Acara
            </h3>
            <p className="text-[11px] text-[#5F6F7F] mt-0.5">
              Unduh salinan backup ke penyimpanan terpisah (NAS / Cloud Storage / External
              Drive). Untuk backup tingkat SQL lengkap, jalankan skrip{' '}
              <code>scripts/backup.sh</code>.
            </p>
          </div>
          <PrimaryButton type="button" disabled={busy} onClick={handleTriggerBackup}>
            <RefreshCw className="w-3.5 h-3.5" />
            Buat Backup Manual Sekarang
          </PrimaryButton>
        </div>

        <div className="p-4 space-y-3">
          {backupStatusInfo.lastBackupAt && (
            <div
              className={`p-3 rounded-[4px] border text-xs flex items-start gap-2 ${
                backupStatusInfo.lastBackupStatus === 'GAGAL'
                  ? 'bg-[#FBEAE9] border-[#F2C6C4] text-[#A62828]'
                  : 'bg-[#E9F5EE] border-[#C2E3D0] text-[#1E6B43]'
              }`}
            >
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <strong>
                  Status Terakhir ({formatDateTimeId(backupStatusInfo.lastBackupAt)}):
                </strong>{' '}
                {backupStatusInfo.lastBackupMessage}
              </div>
            </div>
          )}

          <div className="overflow-x-auto border border-[#DCE1E5] rounded-[4px]">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-[#F5F6F7] border-b border-[#DCE1E5] text-[11px] text-[#344454] font-bold">
                <tr>
                  <th className="py-2.5 px-3">Nama File Backup</th>
                  <th className="py-2.5 px-3">Ukuran</th>
                  <th className="py-2.5 px-3">Waktu Dibuat</th>
                  <th className="py-2.5 px-3 text-right">Unduh</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE1E5] bg-white">
                {backups.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-[#5F6F7F]">
                      Belum ada file backup manual di direktori backup server.
                    </td>
                  </tr>
                ) : (
                  backups.map((b) => (
                    <tr key={b.fileName} className="hover:bg-[#F5F6F7] transition-colors">
                      <td className="py-2 px-3 tabular-nums text-[#2B4358] font-bold flex items-center gap-2">
                        <HardDrive className="w-3.5 h-3.5 text-[#2196A6]" />
                        {b.fileName}
                      </td>
                      <td className="py-2 px-3 tabular-nums text-[#5F6F7F]">
                        {(b.sizeBytes / 1024).toFixed(1)} KB
                      </td>
                      <td className="py-2 px-3 tabular-nums text-[#5F6F7F]">
                        {formatDateTimeId(b.createdAt)}
                      </td>
                      <td className="py-2 px-3 text-right">
                        <SecondaryButton
                          type="button"
                          onClick={() => handleDownloadBackup(b.fileName)}
                          className="px-2.5 py-1 text-[11px]"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Unduh
                        </SecondaryButton>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
