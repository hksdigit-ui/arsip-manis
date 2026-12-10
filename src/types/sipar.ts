export type RoleCode = 'ADMIN_KANTOR' | 'PETUGAS_ARSIP' | 'USER_PEMINJAM';

export interface AuthUser {
  id: string;
  username: string;
  email?: string | null;
  fullName: string;
  nip: string;
  jabatan: string;
  unitKerja: string;
  phone?: string | null;
  photoUrl?: string | null;
  roleCode: RoleCode;
  isActive?: boolean;
  isDemo?: boolean;
  lastLoginAt?: string | null;
}

export interface CustomFieldDefinition {
  key: string;
  label: string;
  type: 'text' | 'number' | 'date';
  required?: boolean;
}

export interface ArchiveCategory {
  id: string;
  code: string;
  name: string;
  description?: string | null;
  isSystem: boolean;
  customFieldsSchema: CustomFieldDefinition[];
  isActive: boolean;
}

export interface LinkedArchiveSummary {
  id: string;
  kodeArsip: string;
  categoryCode: string;
  desa: string;
  kecamatan: string;
  namaPemegangHak?: string | null;
  nomorHak?: string | null;
  nomorSuratUkur?: string | null;
  tahunSu?: number | null;
  status: string;
  lokasiPenyimpanan: string;
  rak: string;
  lemari: string;
  nomorBoks: string;
}

export interface ArchiveItem {
  id: string;
  kodeArsip: string;
  categoryId: string;
  categoryCode: string;
  desa: string;
  kecamatan: string;
  namaPemegangHak?: string | null;
  jenisHak?: string | null;
  nomorHak?: string | null;
  nomorSuratUkur?: string | null;
  tahunSu?: number | null;
  nomorBerkas?: string | null;
  jenisKegiatan?: string | null;
  tahunKegiatan?: number | null;
  namaPemohon?: string | null;
  tahun?: number | null;
  lokasiPenyimpanan: string;
  rak: string;
  lemari: string;
  nomorBoks: string;
  status: string;
  keterangan?: string | null;
  customData: Record<string, string | number | null>;
  isDemo: boolean;
  deletedAt?: string | null;
  deletedById?: string | null;
  deletedByName?: string | null;
  deleteReason?: string | null;
  createdAt: string;
  updatedAt: string;
  relatedSuratUkur?: LinkedArchiveSummary[];
  relatedBukuTanah?: LinkedArchiveSummary[];
}

export interface LoanItem {
  id: string;
  loanRequestId: string;
  archiveId: string;
  linkedPairArchiveId?: string | null;
  itemStatus: string;
  snapshotKodeArsip: string;
  snapshotCategoryCode: string;
  snapshotCategoryName: string;
  snapshotDesa: string;
  snapshotKecamatan: string;
  snapshotPemegangHak?: string | null;
  snapshotNomorHak?: string | null;
  snapshotNomorSu?: string | null;
  snapshotKeterangan?: string | null;
  returnedAt?: string | null;
  returnCondition?: string | null;
  returnNotes?: string | null;
}

export interface LoanDocumentSummary {
  id: string;
  loanRequestId: string;
  documentNumber: string;
  documentType?: 'PEMINJAMAN' | 'PENGEMBALIAN';
  returnNumber?: string | null;
  revisionNumber: number;
  revisionReason?: string | null;
  verificationToken?: string;
  isLatest: boolean;
  issuedAt: string;
}

export interface ReturnTransaction {
  id: string;
  returnNumber: string;
  loanRequestId: string;
  status: string;
  returnDate: string;
  confirmedAt?: string | null;
  notes?: string | null;
  loanRequest?: LoanRequest;
  document?: LoanDocumentSummary | null;
  items?: Array<{
    id: string;
    loanItemId: string;
    archiveId: string;
    condition: string;
    completeness: string;
    notes?: string | null;
    loanItem?: LoanItem;
  }>;
}

export interface LoanRequest {
  id: string;
  requestNumber: string;
  borrowerId: string;
  borrowerName: string;
  borrowerNip: string;
  borrowerJabatan: string;
  borrowerUnitKerja: string;
  requestDate: string;
  plannedReturnDate: string;
  purpose: string;
  notes?: string | null;
  status: string;
  approvedAt?: string | null;
  rejectedAt?: string | null;
  rejectionReason?: string | null;
  handedOverAt?: string | null;
  completedAt?: string | null;
  isDemo: boolean;
  deletedAt?: string | null;
  deletedById?: string | null;
  deletedByName?: string | null;
  deleteReason?: string | null;
  createdAt: string;
  items: LoanItem[];
  documents: LoanDocumentSummary[];
  returns?: ReturnTransaction[];
  transactions?: Array<{
    id: string;
    action: string;
    notes?: string | null;
    createdAt: string;
    actorName: string;
    actorRole: string;
  }>;
}

export interface DashboardStats {
  role: RoleCode;
  archives: {
    total: number;
    totalBT: number;
    totalSU: number;
    totalWarkah: number;
    totalCustom: number;
    available: number;
    loaned: number;
  };
  loans: {
    total: number;
    draft: number;
    waitingApproval: number;
    approved: number;
    active: number;
    completed: number;
    rejected: number;
    overdue: number;
    pendingReturnInspection: number;
  };
  userCount: number;
  monthlyTrend: Array<{ month: string; count: number }>;
  recentLoans: LoanRequest[];
}

export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  type: string;
  relatedEntity?: string | null;
  relatedId?: string | null;
  isRead: boolean;
  createdAt: string;
}
