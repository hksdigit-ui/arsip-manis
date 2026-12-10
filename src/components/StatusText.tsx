import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Clock,
  FileText,
  Lock,
  PackageCheck,
  XCircle,
} from 'lucide-react';

export function formatDateId(value: string | null | undefined): string {
  if (!value) return '-';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDateTimeId(value: string | null | undefined): string {
  if (!value) return '-';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function isLoanOverdue(loan: { status: string; plannedReturnDate: string }): boolean {
  if (loan.status !== 'SEDANG_DIPINJAM' && loan.status !== 'MENUNGGU_PENGEMBALIAN') {
    return false;
  }
  return new Date(loan.plannedReturnDate).getTime() < Date.now();
}

export function ArchiveStatusText({ status }: { status: string }) {
  switch (status) {
    case 'TERSEDIA':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[3px] text-[11px] font-bold bg-[#E9F5EE] text-[#1E6B43] border border-[#C2E3D0] whitespace-nowrap">
          <CheckCircle2 className="w-3 h-3 shrink-0" />
          Tersedia
        </span>
      );
    case 'DIPESAN':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[3px] text-[11px] font-bold bg-[#FEF6DC] text-[#8A5A00] border border-[#F2DC96] whitespace-nowrap">
          <Lock className="w-3 h-3 shrink-0" />
          Siap Diambil
        </span>
      );
    case 'DIPINJAM':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[3px] text-[11px] font-bold bg-[#E9F6F8] text-[#2196A6] border border-[#C6E5EA] whitespace-nowrap">
          <BookOpen className="w-3 h-3 shrink-0" />
          Sedang Dipinjam
        </span>
      );
    case 'RUSAK':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[3px] text-[11px] font-bold bg-[#FBEAE9] text-[#A62828] border border-[#F2C6C4] whitespace-nowrap">
          <AlertTriangle className="w-3 h-3 shrink-0" />
          Rusak
        </span>
      );
    case 'NONAKTIF':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[3px] text-[11px] font-bold bg-[#F5F6F7] text-[#5F6F7F] border border-[#DCE1E5] whitespace-nowrap">
          <XCircle className="w-3 h-3 shrink-0" />
          Nonaktif
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[3px] text-[11px] font-bold bg-[#F5F6F7] text-[#344454] border border-[#DCE1E5] whitespace-nowrap">
          <FileText className="w-3 h-3 shrink-0" />
          {status}
        </span>
      );
  }
}

export function LoanStatusText({
  status,
  overdue = false,
}: {
  status: string;
  overdue?: boolean;
}) {
  if (overdue) {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[3px] text-[11px] font-bold bg-[#FBEAE9] text-[#A62828] border border-[#F2C6C4] whitespace-nowrap">
        <AlertTriangle className="w-3 h-3 shrink-0" />
        Terlambat
      </span>
    );
  }

  switch (status) {
    case 'DRAFT':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[3px] text-[11px] font-bold bg-[#F5F6F7] text-[#5F6F7F] border border-[#DCE1E5] whitespace-nowrap">
          <FileText className="w-3 h-3 shrink-0" />
          Draft
        </span>
      );
    case 'MENUNGGU_PERSETUJUAN':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[3px] text-[11px] font-bold bg-[#FEF6DC] text-[#8A5A00] border border-[#F2DC96] whitespace-nowrap">
          <Clock className="w-3 h-3 shrink-0" />
          Menunggu Persetujuan
        </span>
      );
    case 'DISETUJUI':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[3px] text-[11px] font-bold bg-[#E9F6F8] text-[#2196A6] border border-[#C6E5EA] whitespace-nowrap">
          <CheckCircle2 className="w-3 h-3 shrink-0" />
          Disetujui
        </span>
      );
    case 'SIAP_DIAMBIL':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[3px] text-[11px] font-bold bg-[#E9F6F8] text-[#2196A6] border border-[#C6E5EA] whitespace-nowrap">
          <PackageCheck className="w-3 h-3 shrink-0" />
          Siap Diambil
        </span>
      );
    case 'SEDANG_DIPINJAM':
    case 'DIPINJAM':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[3px] text-[11px] font-bold bg-[#EBF3F9] text-[#337FAE] border border-[#C9DFEE] whitespace-nowrap">
          <BookOpen className="w-3 h-3 shrink-0" />
          Sedang Dipinjam
        </span>
      );
    case 'MENUNGGU_PENGEMBALIAN':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[3px] text-[11px] font-bold bg-[#FEF6DC] text-[#8A5A00] border border-[#F2DC96] whitespace-nowrap">
          <Clock className="w-3 h-3 shrink-0" />
          Menunggu Pemeriksaan
        </span>
      );
    case 'SELESAI':
    case 'DIKEMBALIKAN':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[3px] text-[11px] font-bold bg-[#E9F5EE] text-[#1E6B43] border border-[#C2E3D0] whitespace-nowrap">
          <CheckCircle2 className="w-3 h-3 shrink-0" />
          Selesai
        </span>
      );
    case 'DITOLAK':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[3px] text-[11px] font-bold bg-[#FBEAE9] text-[#A62828] border border-[#F2C6C4] whitespace-nowrap">
          <XCircle className="w-3 h-3 shrink-0" />
          Ditolak
        </span>
      );
    case 'DIBATALKAN':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[3px] text-[11px] font-bold bg-[#F5F6F7] text-[#5F6F7F] border border-[#DCE1E5] whitespace-nowrap">
          <XCircle className="w-3 h-3 shrink-0" />
          Dibatalkan
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[3px] text-[11px] font-bold bg-[#F5F6F7] text-[#344454] border border-[#DCE1E5] whitespace-nowrap">
          {status}
        </span>
      );
  }
}

export function RoleLabel({ roleCode }: { roleCode: string }) {
  if (roleCode === 'ADMIN_KANTOR') return <>Admin Kantor</>;
  if (roleCode === 'PETUGAS_ARSIP') return <>Petugas Arsip</>;
  return <>User Peminjam</>;
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  text: string;
}

export function ToastContainer({
  toasts,
  onDismiss,
}: {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;
  return (
    <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none no-print">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto bg-white shadow-md flex items-start justify-between gap-3 px-4 py-3 rounded-[4px] border text-xs ${
            t.type === 'error'
              ? 'border-[#F2C6C4] text-[#8E1F1F]'
              : t.type === 'success'
                ? 'border-[#C2E3D0] text-[#1E6B43]'
                : 'border-[#DCE1E5] text-[#344454]'
          }`}
        >
          <div className="flex items-start gap-2">
            {t.type === 'error' ? (
              <XCircle className="w-4 h-4 text-[#A62828] shrink-0 mt-0.5" />
            ) : t.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-[#1E6B43] shrink-0 mt-0.5" />
            ) : (
              <Clock className="w-4 h-4 text-[#2196A6] shrink-0 mt-0.5" />
            )}
            <span className="leading-snug text-xs font-medium">{t.text}</span>
          </div>
          <button
            type="button"
            onClick={() => onDismiss(t.id)}
            className="text-[#5F6F7F] hover:text-[#2B4358] text-xs font-bold shrink-0 cursor-pointer"
          >
            Tutup
          </button>
        </div>
      ))}
    </div>
  );
}
