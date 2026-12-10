import {
  AlertTriangle,
  Archive,
  BookOpen,
  CheckCircle2,
  Clock,
  Eye,
  FilePlus2,
} from 'lucide-react';
import type {
  AuthUser,
  DashboardStats,
  NotificationItem,
} from '../types/sipar.ts';
import {
  formatDateId,
  formatDateTimeId,
  isLoanOverdue,
  LoanStatusText,
} from './StatusText.tsx';
import { HeroStatCard, type HeroStatVariant } from './ui/SiparUI.tsx';

interface DashboardViewProps {
  user: AuthUser;
  stats: DashboardStats | null;
  loading: boolean;
  notifications?: NotificationItem[];
  officeName?: string;
  onNavigate: (tab: string, filter?: string) => void;
  onOpenLoanDetail: (loanId: string) => void;
  onOpenNotification?: (notif: NotificationItem) => void;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'AM';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

const AVATAR_TONES = [
  'bg-[#2196A6] text-white',
  'bg-[#2B4358] text-white',
  'bg-[#337FAE] text-white',
  'bg-[#354F67] text-white',
];

export function DashboardView({
  user,
  stats,
  loading,
  notifications = [],
  officeName = 'KANTOR PERTANAHAN KABUPATEN INDRAMAYU',
  onNavigate,
  onOpenLoanDetail,
  onOpenNotification,
}: DashboardViewProps) {
  if (loading || !stats) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-28 bg-white border border-[#DCE1E5] rounded-[4px] animate-pulse"
            />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-6 h-56 bg-white border border-[#DCE1E5] rounded-[4px] animate-pulse" />
          <div className="lg:col-span-6 h-56 bg-white border border-[#DCE1E5] rounded-[4px] animate-pulse" />
        </div>
        <div className="h-56 bg-white border border-[#DCE1E5] rounded-[4px] animate-pulse" />
      </div>
    );
  }

  const isOfficer =
    user.roleCode === 'ADMIN_KANTOR' || user.roleCode === 'PETUGAS_ARSIP';

  const kpiCards: Array<{
    label: string;
    value: number;
    sub: string;
    icon: typeof Archive;
    variant: HeroStatVariant;
    onClick: () => void;
  }> = isOfficer
    ? [
        {
          label: 'Total Arsip',
          value: stats.archives.total,
          sub: `${stats.archives.available} tersedia di rak`,
          icon: Archive,
          variant: 'deep-teal',
          onClick: () => onNavigate('archives'),
        },
        {
          label: 'Menunggu Persetujuan',
          value: stats.loans.waitingApproval,
          sub: 'Permohonan baru',
          icon: Clock,
          variant: 'teal-accent',
          onClick: () => onNavigate('loans', 'MENUNGGU_PERSETUJUAN'),
        },
        {
          label: 'Sedang Dipinjam',
          value: stats.loans.active,
          sub: `${stats.loans.approved} siap diambil`,
          icon: BookOpen,
          variant: 'ocean-teal',
          onClick: () => onNavigate('loans', 'SEDANG_DIPINJAM'),
        },
        {
          label: 'Cek Kembali / Terlambat',
          value: stats.loans.pendingReturnInspection + stats.loans.overdue,
          sub: `${stats.loans.pendingReturnInspection} cek kembali · ${stats.loans.overdue} terlambat`,
          icon: AlertTriangle,
          variant: 'dark-navy',
          onClick: () =>
            stats.loans.pendingReturnInspection > 0
              ? onNavigate('returns')
              : onNavigate('loans', 'OVERDUE'),
        },
      ]
    : [
        {
          label: 'Permohonan Saya',
          value: stats.loans.total,
          sub: `${stats.loans.draft} draft tersimpan`,
          icon: FilePlus2,
          variant: 'deep-teal',
          onClick: () => onNavigate('loans'),
        },
        {
          label: 'Menunggu Persetujuan',
          value: stats.loans.waitingApproval,
          sub: 'Dalam proses petugas',
          icon: Clock,
          variant: 'teal-accent',
          onClick: () => onNavigate('loans', 'MENUNGGU_PERSETUJUAN'),
        },
        {
          label: 'Sedang Dipinjam',
          value: stats.loans.active + stats.loans.approved,
          sub: `${stats.loans.approved} siap diambil`,
          icon: BookOpen,
          variant: 'ocean-teal',
          onClick: () => onNavigate('loans', 'SEDANG_DIPINJAM'),
        },
        {
          label: 'Peminjaman Selesai',
          value: stats.loans.completed,
          sub: 'Telah dikembalikan',
          icon: CheckCircle2,
          variant: 'dark-navy',
          onClick: () => onNavigate('loans', 'SELESAI'),
        },
      ];

  const totalArchives = Math.max(1, stats.archives.total);
  const availablePct = Math.round((stats.archives.available / totalArchives) * 100);
  const loanedPct = Math.max(0, 100 - availablePct);

  const recentActivities =
    notifications.length > 0
      ? notifications.slice(0, 4).map((n, idx) => ({
          id: n.id,
          notif: n,
          initials: getInitials(n.title),
          title: n.title,
          detail: n.message,
          time: formatDateTimeId(n.createdAt),
          toneClass: AVATAR_TONES[idx % AVATAR_TONES.length],
          loanId:
            n.relatedId &&
            (n.relatedEntity === 'loan_requests' ||
              n.relatedEntity === 'LOAN_REQUEST' ||
              n.relatedEntity === 'loan_request')
              ? n.relatedId
              : null,
        }))
      : stats.recentLoans.slice(0, 4).map((l, idx) => ({
          id: l.id,
          notif: null as NotificationItem | null,
          initials: getInitials(l.borrowerName),
          title: `${l.borrowerName} · ${l.requestNumber}`,
          detail: l.purpose,
          time: formatDateId(l.requestDate),
          toneClass: AVATAR_TONES[idx % AVATAR_TONES.length],
          loanId: l.id,
        }));

  return (
    <div className="space-y-4">
      {/* Compact Header Strip */}
      <div className="sipar-card px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
        <h2 className="text-sm font-bold text-[#2B4358]">
          Selamat datang, {user.fullName}
        </h2>
        <span className="text-[11px] font-bold text-[#5F6F7F] uppercase tracking-wide">
          {officeName && !officeName.toUpperCase().includes('CIAMIS')
            ? officeName
            : 'KANTOR PERTANAHAN KABUPATEN INDRAMAYU'}
        </span>
      </div>

      {/* Row 1: 4 Main KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        {kpiCards.map((c) => (
          <HeroStatCard
            key={c.label}
            label={c.label}
            value={c.value}
            sub={c.sub}
            icon={c.icon}
            variant={c.variant}
            onClick={c.onClick}
          />
        ))}
      </div>

      {/* Row 2: Archive Availability & Recent Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <section className="lg:col-span-6 sipar-card overflow-hidden flex flex-col">
          <div className="px-4 py-2.5 bg-[#F5F6F7] border-b border-[#DCE1E5] flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-[#2B4358] uppercase tracking-wide">
              Ketersediaan Arsip
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('archives')}
              className="text-xs font-bold text-[#2196A6] hover:text-[#2B4358] cursor-pointer"
            >
              Buka Arsip
            </button>
          </div>

          <div className="p-4 flex-1 flex flex-col justify-between">
            <div>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-bold text-[#2B4358] tabular-nums">
                  {stats.archives.total}
                </span>
                <span className="text-xs font-bold text-[#5F6F7F]">Total Arsip</span>
              </div>

              <div className="mt-2.5 h-2.5 w-full rounded-[2px] bg-[#ECEFF2] overflow-hidden flex">
                <div
                  className="h-full bg-[#2196A6] transition-all duration-300"
                  style={{ width: `${availablePct}%` }}
                />
                <div
                  className="h-full bg-[#337FAE] transition-all duration-300"
                  style={{ width: `${loanedPct}%` }}
                />
              </div>

              <div className="mt-3.5 grid grid-cols-2 gap-4 pb-3.5 border-b border-[#DCE1E5]">
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[#5F6F7F]">
                    <span className="w-2.5 h-2.5 rounded-[2px] bg-[#2196A6]" />
                    <span>Tersedia</span>
                  </div>
                  <div className="text-lg font-bold text-[#2B4358] tabular-nums mt-0.5">
                    {stats.archives.available}{' '}
                    <span className="text-xs font-normal text-[#5F6F7F]">
                      ({availablePct}%)
                    </span>
                  </div>
                </div>
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[#5F6F7F]">
                    <span className="w-2.5 h-2.5 rounded-[2px] bg-[#337FAE]" />
                    <span>Dipinjam / Dipesan</span>
                  </div>
                  <div className="text-lg font-bold text-[#2B4358] tabular-nums mt-0.5">
                    {stats.archives.loaned}{' '}
                    <span className="text-xs font-normal text-[#5F6F7F]">
                      ({loanedPct}%)
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-3.5 grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                { label: 'Buku Tanah', count: stats.archives.totalBT },
                { label: 'Surat Ukur', count: stats.archives.totalSU },
                { label: 'Warkah', count: stats.archives.totalWarkah },
                { label: 'Lainnya', count: stats.archives.totalCustom },
              ].map((cat) => (
                <div key={cat.label} className="p-2 rounded-[4px] bg-[#F5F6F7] border border-[#DCE1E5]">
                  <div className="text-[11px] font-bold text-[#5F6F7F] truncate">
                    {cat.label}
                  </div>
                  <div className="text-base font-bold text-[#2B4358] tabular-nums mt-0.5">
                    {cat.count}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="lg:col-span-6 sipar-card overflow-hidden flex flex-col">
          <div className="px-4 py-2.5 bg-[#F5F6F7] border-b border-[#DCE1E5] flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-[#2B4358] uppercase tracking-wide">
              Aktivitas Terbaru
            </h3>
            <button
              type="button"
              onClick={() =>
                onNavigate(user.roleCode === 'ADMIN_KANTOR' ? 'audit' : 'loans')
              }
              className="text-xs font-bold text-[#2196A6] hover:text-[#2B4358] cursor-pointer"
            >
              Lihat Semua
            </button>
          </div>

          <div className="p-4 flex-1">
            {recentActivities.length === 0 ? (
              <div className="h-full min-h-[160px] flex items-center justify-center text-xs text-[#5F6F7F] border border-dashed border-[#DCE1E5] rounded-[4px] bg-[#F5F6F7]">
                Belum ada aktivitas terbaru.
              </div>
            ) : (
              <div className="divide-y divide-[#DCE1E5]">
                {recentActivities.map((act) => {
                  const clickable = Boolean(
                    (act.notif && onOpenNotification) || act.loanId
                  );
                  return (
                    <div
                      key={act.id}
                      onClick={() => {
                        if (act.notif && onOpenNotification) {
                          onOpenNotification(act.notif);
                        } else if (act.loanId) {
                          onOpenLoanDetail(act.loanId);
                        }
                      }}
                      className={`py-2.5 first:pt-0.5 last:pb-0.5 flex items-center gap-3 transition-colors ${
                        clickable ? 'hover:bg-[#F5F6F7] px-2 -mx-2 rounded-[4px] cursor-pointer' : ''
                      }`}
                    >
                      <div
                        className={`w-8 h-8 rounded-[4px] flex items-center justify-center text-xs font-bold shrink-0 ${act.toneClass}`}
                      >
                        {act.initials}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-bold text-[#2B4358] truncate">
                          {act.title}
                        </div>
                        <div className="text-[11px] text-[#5F6F7F] truncate">
                          {act.detail}
                        </div>
                      </div>
                      <div className="text-[11px] tabular-nums text-[#5F6F7F] shrink-0 hidden sm:block">
                        {act.time}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Row 3: Dense Recent Loans Table */}
      <section className="sipar-card overflow-hidden">
        <div className="px-4 py-2.5 bg-[#F5F6F7] border-b border-[#DCE1E5] flex items-center justify-between gap-4">
          <h3 className="text-xs font-bold text-[#2B4358] uppercase tracking-wide">
            Peminjaman Terbaru
          </h3>
          <button
            type="button"
            onClick={() => onNavigate('loans')}
            className="text-xs font-bold text-[#2196A6] hover:text-[#2B4358] cursor-pointer shrink-0"
          >
            Lihat Semua
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#DCE1E5] bg-[#F5F6F7] text-[11px] font-bold text-[#344454]">
                <th className="py-2.5 px-3.5">No. Permohonan</th>
                <th className="py-2.5 px-3.5">Peminjam</th>
                <th className="py-2.5 px-3.5">Keperluan</th>
                <th className="py-2.5 px-3.5">Batas Kembali</th>
                <th className="py-2.5 px-3.5">Status</th>
                <th className="py-2.5 px-3.5 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE1E5] bg-white">
              {stats.recentLoans.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[#5F6F7F]">
                    Belum ada transaksi peminjaman arsip.
                  </td>
                </tr>
              ) : (
                stats.recentLoans.map((loan) => (
                  <tr
                    key={loan.id}
                    onClick={() => onOpenLoanDetail(loan.id)}
                    className="hover:bg-[#F5F6F7] cursor-pointer transition-colors"
                  >
                    <td className="py-2 px-3.5 tabular-nums font-bold text-[#2196A6] whitespace-nowrap">
                      {loan.requestNumber}
                    </td>
                    <td className="py-2 px-3.5">
                      <div className="font-bold text-[#2B4358]">
                        {loan.borrowerName}
                      </div>
                      <div className="text-[11px] text-[#5F6F7F]">
                        {loan.borrowerUnitKerja}
                      </div>
                    </td>
                    <td className="py-2 px-3.5 text-[#344454] max-w-xs truncate">
                      {loan.purpose}
                    </td>
                    <td className="py-2 px-3.5 tabular-nums text-[#344454] whitespace-nowrap">
                      {formatDateId(loan.plannedReturnDate)}
                    </td>
                    <td className="py-2 px-3.5">
                      <LoanStatusText status={loan.status} overdue={isLoanOverdue(loan)} />
                    </td>
                    <td className="py-2 px-3.5 text-right">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenLoanDetail(loan.id);
                        }}
                        title="Lihat Detail Permohonan"
                        className="p-1.5 rounded-[4px] border border-[#DCE1E5] bg-white text-[#2196A6] hover:bg-[#2196A6] hover:text-white transition-colors inline-flex items-center justify-center cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
