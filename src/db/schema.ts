import { relations } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

// 1. Roles
export const roles = pgTable('roles', {
  id: uuid('id').defaultRandom().primaryKey(),
  code: text('code').notNull().unique(), // ADMIN_KANTOR | PETUGAS_ARSIP | USER_PEMINJAM
  name: text('name').notNull(),
  description: text('description'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 2. Users
export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    username: text('username').notNull().unique(),
    email: text('email').unique(),
    passwordHash: text('password_hash').notNull(),
    fullName: text('full_name').notNull(),
    nip: text('nip').notNull().unique(),
    jabatan: text('jabatan').notNull(),
    unitKerja: text('unit_kerja').notNull(),
    phone: text('phone'),
    photoUrl: text('photo_url'),
    roleId: uuid('role_id')
      .references(() => roles.id)
      .notNull(),
    roleCode: text('role_code').notNull(), // ADMIN_KANTOR | PETUGAS_ARSIP | USER_PEMINJAM
    isActive: boolean('is_active').default(true).notNull(),
    isDemo: boolean('is_demo').default(false).notNull(),
    lastLoginAt: timestamp('last_login_at'),
    deletedAt: timestamp('deleted_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_users_role_code').on(table.roleCode),
    index('idx_users_is_active').on(table.isActive),
  ]
);

// Refresh tokens for secure JWT rotation
export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .references(() => users.id)
      .notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at').notNull(),
    revokedAt: timestamp('revoked_at'),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('idx_refresh_tokens_user').on(table.userId)]
);

// 3. Archive Categories (BT, SU, WARKAH, and configurable Custom categories)
export interface CustomFieldDefinition {
  key: string;
  label: string;
  type: 'text' | 'number' | 'date';
  required?: boolean;
}

export const archiveCategories = pgTable('archive_categories', {
  id: uuid('id').defaultRandom().primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  description: text('description'),
  isSystem: boolean('is_system').default(false).notNull(),
  customFieldsSchema: jsonb('custom_fields_schema')
    .$type<CustomFieldDefinition[]>()
    .default([])
    .notNull(),
  isActive: boolean('is_active').default(true).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 4. Archives
export const archives = pgTable(
  'archives',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    kodeArsip: text('kode_arsip').notNull().unique(),
    categoryId: uuid('category_id')
      .references(() => archiveCategories.id)
      .notNull(),
    categoryCode: text('category_code').notNull(),
    desa: text('desa').notNull(),
    kecamatan: text('kecamatan').notNull(),
    namaPemegangHak: text('nama_pemegang_hak'),
    jenisHak: text('jenis_hak'),
    nomorHak: text('nomor_hak'),
    nomorSuratUkur: text('nomor_surat_ukur'),
    tahunSu: integer('tahun_su'),
    nomorBerkas: text('nomor_berkas'),
    jenisKegiatan: text('jenis_kegiatan'),
    tahunKegiatan: integer('tahun_kegiatan'),
    namaPemohon: text('nama_pemohon'),
    tahun: integer('tahun'),
    lokasiPenyimpanan: text('lokasi_penyimpanan').notNull(),
    rak: text('rak').notNull(),
    lemari: text('lemari').notNull(),
    nomorBoks: text('nomor_boks').notNull(),
    status: text('status').default('TERSEDIA').notNull(), // TERSEDIA | DIPESAN | DIPINJAM | RUSAK | HILANG | NONAKTIF
    keterangan: text('keterangan'),
    customData: jsonb('custom_data').$type<Record<string, string | number | null>>().default({}).notNull(),
    isDemo: boolean('is_demo').default(false).notNull(),
    createdById: uuid('created_by_id').references(() => users.id),
    updatedById: uuid('updated_by_id').references(() => users.id),
    deletedAt: timestamp('deleted_at'),
    deletedById: uuid('deleted_by_id').references(() => users.id),
    deleteReason: text('delete_reason'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_archives_category').on(table.categoryCode),
    index('idx_archives_desa').on(table.desa),
    index('idx_archives_kecamatan').on(table.kecamatan),
    index('idx_archives_nomor_hak').on(table.nomorHak),
    index('idx_archives_nomor_su').on(table.nomorSuratUkur),
    index('idx_archives_status').on(table.status),
    index('idx_archives_deleted').on(table.deletedAt),
  ]
);

// 5. Archive Relations (BT <-> SU via Foreign Key IDs)
export const archiveRelations = pgTable(
  'archive_relations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    bukuTanahId: uuid('buku_tanah_id')
      .references(() => archives.id)
      .notNull(),
    suratUkurId: uuid('surat_ukur_id')
      .references(() => archives.id)
      .notNull(),
    relationType: text('relation_type').default('BT_SU').notNull(),
    notes: text('notes'),
    createdById: uuid('created_by_id').references(() => users.id),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_bt_su_relation').on(table.bukuTanahId, table.suratUkurId),
    index('idx_rel_bt').on(table.bukuTanahId),
    index('idx_rel_su').on(table.suratUkurId),
  ]
);

// Atomic Number Sequences (prevents duplicate numbers under concurrency)
export const documentSequences = pgTable('document_sequences', {
  id: uuid('id').defaultRandom().primaryKey(),
  seqKey: text('seq_key').notNull().unique(),
  lastNumber: integer('last_number').default(0).notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 6. Loan Requests
export const loanRequests = pgTable(
  'loan_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    requestNumber: text('request_number').notNull().unique(),
    borrowerId: uuid('borrower_id')
      .references(() => users.id)
      .notNull(),
    borrowerName: text('borrower_name').notNull(),
    borrowerNip: text('borrower_nip').notNull(),
    borrowerJabatan: text('borrower_jabatan').notNull(),
    borrowerUnitKerja: text('borrower_unit_kerja').notNull(),
    requestDate: timestamp('request_date').defaultNow().notNull(),
    plannedReturnDate: timestamp('planned_return_date').notNull(),
    purpose: text('purpose').notNull(),
    notes: text('notes'),
    // DRAFT | MENUNGGU_PERSETUJUAN | DISETUJUI | DITOLAK | SIAP_DIAMBIL | SEDANG_DIPINJAM | MENUNGGU_PENGEMBALIAN | SELESAI | DIBATALKAN
    status: text('status').default('DRAFT').notNull(),
    approvedById: uuid('approved_by_id').references(() => users.id),
    approvedAt: timestamp('approved_at'),
    rejectedById: uuid('rejected_by_id').references(() => users.id),
    rejectedAt: timestamp('rejected_at'),
    rejectionReason: text('rejection_reason'),
    handedOverById: uuid('handed_over_by_id').references(() => users.id),
    handedOverAt: timestamp('handed_over_at'),
    completedAt: timestamp('completed_at'),
    isDemo: boolean('is_demo').default(false).notNull(),
    deletedAt: timestamp('deleted_at'),
    deletedById: uuid('deleted_by_id').references(() => users.id),
    deleteReason: text('delete_reason'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_loan_requests_borrower').on(table.borrowerId),
    index('idx_loan_requests_status').on(table.status),
    index('idx_loan_requests_planned_return').on(table.plannedReturnDate),
    index('idx_loan_requests_deleted').on(table.deletedAt),
  ]
);

// 7. Loan Items
export const loanItems = pgTable(
  'loan_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    loanRequestId: uuid('loan_request_id')
      .references(() => loanRequests.id)
      .notNull(),
    archiveId: uuid('archive_id')
      .references(() => archives.id)
      .notNull(),
    linkedPairArchiveId: uuid('linked_pair_archive_id').references(() => archives.id),
    // DIMINTA | DISETUJUI | SIAP_DIAMBIL | DIPINJAM | MENUNGGU_PENGEMBALIAN | DIKEMBALIKAN | DITOLAK | DIBATALKAN
    itemStatus: text('item_status').default('DIMINTA').notNull(),
    snapshotKodeArsip: text('snapshot_kode_arsip').notNull(),
    snapshotCategoryCode: text('snapshot_category_code').notNull(),
    snapshotCategoryName: text('snapshot_category_name').notNull(),
    snapshotDesa: text('snapshot_desa').notNull(),
    snapshotKecamatan: text('snapshot_kecamatan').notNull(),
    snapshotPemegangHak: text('snapshot_pemegang_hak'),
    snapshotNomorHak: text('snapshot_nomor_hak'),
    snapshotNomorSu: text('snapshot_nomor_su'),
    snapshotKeterangan: text('snapshot_keterangan'),
    returnedAt: timestamp('returned_at'),
    returnCondition: text('return_condition'),
    returnNotes: text('return_notes'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_loan_items_request').on(table.loanRequestId),
    index('idx_loan_items_archive').on(table.archiveId),
    index('idx_loan_items_status').on(table.itemStatus),
  ]
);

// 8. Loan Transactions (Lifecycle events)
export const loanTransactions = pgTable(
  'loan_transactions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    loanRequestId: uuid('loan_request_id')
      .references(() => loanRequests.id)
      .notNull(),
    action: text('action').notNull(),
    actorId: uuid('actor_id')
      .references(() => users.id)
      .notNull(),
    notes: text('notes'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('idx_loan_tx_request').on(table.loanRequestId)]
);

// 9. Return Transactions
export const returnTransactions = pgTable(
  'return_transactions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    returnNumber: text('return_number').notNull().unique(),
    loanRequestId: uuid('loan_request_id')
      .references(() => loanRequests.id)
      .notNull(),
    requestedById: uuid('requested_by_id')
      .references(() => users.id)
      .notNull(),
    receivedById: uuid('received_by_id').references(() => users.id),
    status: text('status').default('MENUNGGU_PEMERIKSAAN').notNull(), // MENUNGGU_PEMERIKSAAN | SELESAI
    returnDate: timestamp('return_date').defaultNow().notNull(),
    confirmedAt: timestamp('confirmed_at'),
    notes: text('notes'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_return_tx_loan').on(table.loanRequestId),
    index('idx_return_tx_status').on(table.status),
  ]
);

// 10. Return Items (supports partial return per item)
export const returnItems = pgTable(
  'return_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    returnTransactionId: uuid('return_transaction_id')
      .references(() => returnTransactions.id)
      .notNull(),
    loanItemId: uuid('loan_item_id')
      .references(() => loanItems.id)
      .notNull(),
    archiveId: uuid('archive_id')
      .references(() => archives.id)
      .notNull(),
    condition: text('condition').default('BAIK').notNull(), // BAIK | BAIK_DENGAN_CATATAN | RUSAK | TIDAK_LENGKAP
    completeness: text('completeness').default('LENGKAP').notNull(), // LENGKAP | TIDAK_LENGKAP
    notes: text('notes'),
    inspectedById: uuid('inspected_by_id').references(() => users.id),
    inspectedAt: timestamp('inspected_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_return_items_tx').on(table.returnTransactionId),
    index('idx_return_items_loan_item').on(table.loanItemId),
  ]
);

// 11. Loan Documents (Berita Acara Peminjaman PDF + immutable snapshots + revisions)
export interface BeritaAcaraSnapshot {
  documentType?: 'PEMINJAMAN' | 'PENGEMBALIAN';
  documentNumber: string;
  revisionNumber: number;
  requestNumber: string;
  returnNumber?: string;
  officeName: string;
  ministryName: string;
  officeAddress: string;
  approvalDate: string;
  handoverDate: string | null;
  plannedReturnDate: string;
  returnDate?: string | null;
  returnNotes?: string | null;
  borrower: {
    fullName: string;
    nip: string;
    jabatan: string;
    unitKerja: string;
  };
  officer: {
    fullName: string;
    nip: string;
    jabatan: string;
  };
  purpose: string;
  items: Array<{
    no: number;
    jenisArsip: string;
    kodeArsip: string;
    desa: string;
    kecamatan: string;
    namaPemegangHak: string;
    nomorHak: string;
    nomorSuratUkur: string;
    keterangan: string;
    condition?: string;
    completeness?: string;
  }>;
}

export const loanDocuments = pgTable(
  'loan_documents',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    loanRequestId: uuid('loan_request_id')
      .references(() => loanRequests.id)
      .notNull(),
    documentNumber: text('document_number').notNull(),
    revisionNumber: integer('revision_number').default(1).notNull(),
    revisionReason: text('revision_reason'),
    verificationToken: text('verification_token').notNull().unique(),
    snapshotPayload: jsonb('snapshot_payload').$type<BeritaAcaraSnapshot>().notNull(),
    filePath: text('file_path'),
    issuedById: uuid('issued_by_id')
      .references(() => users.id)
      .notNull(),
    issuedAt: timestamp('issued_at').defaultNow().notNull(),
    isLatest: boolean('is_latest').default(true).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_loan_docs_request').on(table.loanRequestId),
    uniqueIndex('uq_doc_num_rev').on(table.documentNumber, table.revisionNumber),
  ]
);

// 12. Notifications
export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .references(() => users.id)
      .notNull(),
    title: text('title').notNull(),
    message: text('message').notNull(),
    type: text('type').default('INFO').notNull(), // INFO | SUCCESS | WARNING | ERROR
    relatedEntity: text('related_entity'),
    relatedId: text('related_id'),
    isRead: boolean('is_read').default(false).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('idx_notifications_user').on(table.userId, table.isRead)]
);

// 13. Audit Logs
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id').references(() => users.id),
    userName: text('user_name').notNull(),
    userRole: text('user_role'),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id'),
    description: text('description').notNull(),
    ipAddress: text('ip_address'),
    beforeData: jsonb('before_data').$type<Record<string, unknown> | null>(),
    afterData: jsonb('after_data').$type<Record<string, unknown> | null>(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_audit_logs_action').on(table.action),
    index('idx_audit_logs_user').on(table.userId),
    index('idx_audit_logs_created').on(table.createdAt),
  ]
);

// 14. Office Settings
export const officeSettings = pgTable('office_settings', {
  id: uuid('id').defaultRandom().primaryKey(),
  officeName: text('office_name').default('KANTOR PERTANAHAN KABUPATEN INDRAMAYU').notNull(),
  ministryName: text('ministry_name')
    .default('KEMENTERIAN AGRARIA DAN TATA RUANG / BADAN PERTANAHAN NASIONAL')
    .notNull(),
  officeAddress: text('office_address')
    .default('Jl. Soekarno Hatta No. 15, Indramayu, Jawa Barat 45216')
    .notNull(),
  officePhone: text('office_phone').default('(0234) 271234'),
  officeEmail: text('office_email').default('kab-indramayu@atrbpn.go.id'),
  headOfArchiveName: text('head_of_archive_name').default('Kepala Seksi Pengelolaan Arsip'),
  headOfArchiveNip: text('head_of_archive_nip').default('-'),
  defaultLoanDays: integer('default_loan_days').default(7).notNull(),
  backupScheduleCron: text('backup_schedule_cron').default('0 2 * * *').notNull(),
  backupRetentionDays: integer('backup_retention_days').default(30).notNull(),
  lastBackupAt: timestamp('last_backup_at'),
  lastBackupStatus: text('last_backup_status'),
  lastBackupMessage: text('last_backup_message'),
  updatedById: uuid('updated_by_id').references(() => users.id),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// Drizzle Relations
export const usersRelations = relations(users, ({ one, many }) => ({
  role: one(roles, {
    fields: [users.roleId],
    references: [roles.id],
  }),
  loanRequests: many(loanRequests),
  notifications: many(notifications),
}));

export const archivesRelations = relations(archives, ({ one, many }) => ({
  category: one(archiveCategories, {
    fields: [archives.categoryId],
    references: [archiveCategories.id],
  }),
  bukuTanahLinks: many(archiveRelations, { relationName: 'btRelation' }),
  suratUkurLinks: many(archiveRelations, { relationName: 'suRelation' }),
}));

export const archiveRelationsConfig = relations(archiveRelations, ({ one }) => ({
  bukuTanah: one(archives, {
    fields: [archiveRelations.bukuTanahId],
    references: [archives.id],
    relationName: 'btRelation',
  }),
  suratUkur: one(archives, {
    fields: [archiveRelations.suratUkurId],
    references: [archives.id],
    relationName: 'suRelation',
  }),
}));

export const loanRequestsRelations = relations(loanRequests, ({ one, many }) => ({
  borrower: one(users, {
    fields: [loanRequests.borrowerId],
    references: [users.id],
  }),
  items: many(loanItems),
  transactions: many(loanTransactions),
  documents: many(loanDocuments),
  returns: many(returnTransactions),
}));

export const loanItemsRelations = relations(loanItems, ({ one }) => ({
  loanRequest: one(loanRequests, {
    fields: [loanItems.loanRequestId],
    references: [loanRequests.id],
  }),
  archive: one(archives, {
    fields: [loanItems.archiveId],
    references: [archives.id],
  }),
}));
