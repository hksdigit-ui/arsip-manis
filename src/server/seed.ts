import bcrypt from 'bcryptjs';
import { eq, inArray, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  archiveCategories,
  archiveRelations,
  archives,
  loanDocuments,
  loanItems,
  loanRequests,
  loanTransactions,
  officeSettings,
  returnItems,
  returnTransactions,
  roles,
  users,
} from '../db/schema.ts';
import { recordAuditLog } from './auth.ts';

let baseSeedDone = false;

async function ensureSchemaTables() {
  const check = await db.execute(sql`
    SELECT
      to_regclass('public.roles') AS roles_tbl,
      to_regclass('public.users') AS users_tbl,
      to_regclass('public.loan_requests') AS loans_tbl,
      to_regclass('public.office_settings') AS settings_tbl
  `);
  const row = (check.rows?.[0] || {}) as Record<string, unknown>;
  if (row.roles_tbl && row.users_tbl && row.loans_tbl && row.settings_tbl) {
    return;
  }

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "roles" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "code" text NOT NULL UNIQUE,
      "name" text NOT NULL,
      "description" text,
      "created_at" timestamp DEFAULT now() NOT NULL,
      "updated_at" timestamp DEFAULT now() NOT NULL
    );

    CREATE TABLE IF NOT EXISTS "users" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "username" text NOT NULL UNIQUE,
      "email" text UNIQUE,
      "password_hash" text NOT NULL,
      "full_name" text NOT NULL,
      "nip" text NOT NULL UNIQUE,
      "jabatan" text NOT NULL,
      "unit_kerja" text NOT NULL,
      "phone" text,
      "photo_url" text,
      "role_id" uuid NOT NULL REFERENCES "roles"("id"),
      "role_code" text NOT NULL,
      "is_active" boolean DEFAULT true NOT NULL,
      "is_demo" boolean DEFAULT false NOT NULL,
      "last_login_at" timestamp,
      "deleted_at" timestamp,
      "created_at" timestamp DEFAULT now() NOT NULL,
      "updated_at" timestamp DEFAULT now() NOT NULL
    );
    CREATE INDEX IF NOT EXISTS "idx_users_role_code" ON "users" ("role_code");
    CREATE INDEX IF NOT EXISTS "idx_users_is_active" ON "users" ("is_active");

    CREATE TABLE IF NOT EXISTS "refresh_tokens" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "user_id" uuid NOT NULL REFERENCES "users"("id"),
      "token_hash" text NOT NULL UNIQUE,
      "expires_at" timestamp NOT NULL,
      "revoked_at" timestamp,
      "ip_address" text,
      "user_agent" text,
      "created_at" timestamp DEFAULT now() NOT NULL
    );
    CREATE INDEX IF NOT EXISTS "idx_refresh_tokens_user" ON "refresh_tokens" ("user_id");

    CREATE TABLE IF NOT EXISTS "archive_categories" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "code" text NOT NULL UNIQUE,
      "name" text NOT NULL,
      "description" text,
      "is_system" boolean DEFAULT false NOT NULL,
      "custom_fields_schema" jsonb DEFAULT '[]'::jsonb NOT NULL,
      "is_active" boolean DEFAULT true NOT NULL,
      "created_at" timestamp DEFAULT now() NOT NULL,
      "updated_at" timestamp DEFAULT now() NOT NULL
    );

    CREATE TABLE IF NOT EXISTS "archives" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "kode_arsip" text NOT NULL UNIQUE,
      "category_id" uuid NOT NULL REFERENCES "archive_categories"("id"),
      "category_code" text NOT NULL,
      "desa" text NOT NULL,
      "kecamatan" text NOT NULL,
      "nama_pemegang_hak" text,
      "jenis_hak" text,
      "nomor_hak" text,
      "nomor_surat_ukur" text,
      "tahun_su" integer,
      "nomor_berkas" text,
      "jenis_kegiatan" text,
      "tahun_kegiatan" integer,
      "nama_pemohon" text,
      "tahun" integer,
      "lokasi_penyimpanan" text NOT NULL,
      "rak" text NOT NULL,
      "lemari" text NOT NULL,
      "nomor_boks" text NOT NULL,
      "status" text DEFAULT 'TERSEDIA' NOT NULL,
      "keterangan" text,
      "custom_data" jsonb DEFAULT '{}'::jsonb NOT NULL,
      "is_demo" boolean DEFAULT false NOT NULL,
      "created_by_id" uuid REFERENCES "users"("id"),
      "updated_by_id" uuid REFERENCES "users"("id"),
      "deleted_at" timestamp,
      "deleted_by_id" uuid REFERENCES "users"("id"),
      "delete_reason" text,
      "created_at" timestamp DEFAULT now() NOT NULL,
      "updated_at" timestamp DEFAULT now() NOT NULL
    );
    CREATE INDEX IF NOT EXISTS "idx_archives_category" ON "archives" ("category_code");
    CREATE INDEX IF NOT EXISTS "idx_archives_desa" ON "archives" ("desa");
    CREATE INDEX IF NOT EXISTS "idx_archives_kecamatan" ON "archives" ("kecamatan");
    CREATE INDEX IF NOT EXISTS "idx_archives_nomor_hak" ON "archives" ("nomor_hak");
    CREATE INDEX IF NOT EXISTS "idx_archives_nomor_su" ON "archives" ("nomor_surat_ukur");
    CREATE INDEX IF NOT EXISTS "idx_archives_status" ON "archives" ("status");
    CREATE INDEX IF NOT EXISTS "idx_archives_deleted" ON "archives" ("deleted_at");

    CREATE TABLE IF NOT EXISTS "archive_relations" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "buku_tanah_id" uuid NOT NULL REFERENCES "archives"("id"),
      "surat_ukur_id" uuid NOT NULL REFERENCES "archives"("id"),
      "relation_type" text DEFAULT 'BT_SU' NOT NULL,
      "notes" text,
      "created_by_id" uuid REFERENCES "users"("id"),
      "created_at" timestamp DEFAULT now() NOT NULL,
      "updated_at" timestamp DEFAULT now() NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS "uq_bt_su_relation" ON "archive_relations" ("buku_tanah_id", "surat_ukur_id");
    CREATE INDEX IF NOT EXISTS "idx_rel_bt" ON "archive_relations" ("buku_tanah_id");
    CREATE INDEX IF NOT EXISTS "idx_rel_su" ON "archive_relations" ("surat_ukur_id");

    CREATE TABLE IF NOT EXISTS "document_sequences" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "seq_key" text NOT NULL UNIQUE,
      "last_number" integer DEFAULT 0 NOT NULL,
      "updated_at" timestamp DEFAULT now() NOT NULL
    );

    CREATE TABLE IF NOT EXISTS "loan_requests" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "request_number" text NOT NULL UNIQUE,
      "borrower_id" uuid NOT NULL REFERENCES "users"("id"),
      "borrower_name" text NOT NULL,
      "borrower_nip" text NOT NULL,
      "borrower_jabatan" text NOT NULL,
      "borrower_unit_kerja" text NOT NULL,
      "request_date" timestamp DEFAULT now() NOT NULL,
      "planned_return_date" timestamp NOT NULL,
      "purpose" text NOT NULL,
      "notes" text,
      "status" text DEFAULT 'DRAFT' NOT NULL,
      "approved_by_id" uuid REFERENCES "users"("id"),
      "approved_at" timestamp,
      "rejected_by_id" uuid REFERENCES "users"("id"),
      "rejected_at" timestamp,
      "rejection_reason" text,
      "handed_over_by_id" uuid REFERENCES "users"("id"),
      "handed_over_at" timestamp,
      "completed_at" timestamp,
      "is_demo" boolean DEFAULT false NOT NULL,
      "deleted_at" timestamp,
      "deleted_by_id" uuid REFERENCES "users"("id"),
      "delete_reason" text,
      "created_at" timestamp DEFAULT now() NOT NULL,
      "updated_at" timestamp DEFAULT now() NOT NULL
    );
    CREATE INDEX IF NOT EXISTS "idx_loan_requests_borrower" ON "loan_requests" ("borrower_id");
    CREATE INDEX IF NOT EXISTS "idx_loan_requests_status" ON "loan_requests" ("status");
    CREATE INDEX IF NOT EXISTS "idx_loan_requests_planned_return" ON "loan_requests" ("planned_return_date");
    CREATE INDEX IF NOT EXISTS "idx_loan_requests_deleted" ON "loan_requests" ("deleted_at");

    CREATE TABLE IF NOT EXISTS "loan_items" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "loan_request_id" uuid NOT NULL REFERENCES "loan_requests"("id"),
      "archive_id" uuid NOT NULL REFERENCES "archives"("id"),
      "linked_pair_archive_id" uuid REFERENCES "archives"("id"),
      "item_status" text DEFAULT 'DIMINTA' NOT NULL,
      "snapshot_kode_arsip" text NOT NULL,
      "snapshot_category_code" text NOT NULL,
      "snapshot_category_name" text NOT NULL,
      "snapshot_desa" text NOT NULL,
      "snapshot_kecamatan" text NOT NULL,
      "snapshot_pemegang_hak" text,
      "snapshot_nomor_hak" text,
      "snapshot_nomor_su" text,
      "snapshot_keterangan" text,
      "returned_at" timestamp,
      "return_condition" text,
      "return_notes" text,
      "created_at" timestamp DEFAULT now() NOT NULL,
      "updated_at" timestamp DEFAULT now() NOT NULL
    );
    CREATE INDEX IF NOT EXISTS "idx_loan_items_request" ON "loan_items" ("loan_request_id");
    CREATE INDEX IF NOT EXISTS "idx_loan_items_archive" ON "loan_items" ("archive_id");
    CREATE INDEX IF NOT EXISTS "idx_loan_items_status" ON "loan_items" ("item_status");

    CREATE TABLE IF NOT EXISTS "loan_transactions" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "loan_request_id" uuid NOT NULL REFERENCES "loan_requests"("id"),
      "action" text NOT NULL,
      "actor_id" uuid NOT NULL REFERENCES "users"("id"),
      "notes" text,
      "created_at" timestamp DEFAULT now() NOT NULL
    );
    CREATE INDEX IF NOT EXISTS "idx_loan_tx_request" ON "loan_transactions" ("loan_request_id");

    CREATE TABLE IF NOT EXISTS "return_transactions" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "return_number" text NOT NULL UNIQUE,
      "loan_request_id" uuid NOT NULL REFERENCES "loan_requests"("id"),
      "requested_by_id" uuid NOT NULL REFERENCES "users"("id"),
      "received_by_id" uuid REFERENCES "users"("id"),
      "status" text DEFAULT 'MENUNGGU_PEMERIKSAAN' NOT NULL,
      "return_date" timestamp DEFAULT now() NOT NULL,
      "confirmed_at" timestamp,
      "notes" text,
      "created_at" timestamp DEFAULT now() NOT NULL,
      "updated_at" timestamp DEFAULT now() NOT NULL
    );
    CREATE INDEX IF NOT EXISTS "idx_return_tx_loan" ON "return_transactions" ("loan_request_id");
    CREATE INDEX IF NOT EXISTS "idx_return_tx_status" ON "return_transactions" ("status");

    CREATE TABLE IF NOT EXISTS "return_items" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "return_transaction_id" uuid NOT NULL REFERENCES "return_transactions"("id"),
      "loan_item_id" uuid NOT NULL REFERENCES "loan_items"("id"),
      "archive_id" uuid NOT NULL REFERENCES "archives"("id"),
      "condition" text DEFAULT 'BAIK' NOT NULL,
      "completeness" text DEFAULT 'LENGKAP' NOT NULL,
      "notes" text,
      "inspected_by_id" uuid REFERENCES "users"("id"),
      "inspected_at" timestamp,
      "created_at" timestamp DEFAULT now() NOT NULL,
      "updated_at" timestamp DEFAULT now() NOT NULL
    );
    CREATE INDEX IF NOT EXISTS "idx_return_items_tx" ON "return_items" ("return_transaction_id");
    CREATE INDEX IF NOT EXISTS "idx_return_items_loan_item" ON "return_items" ("loan_item_id");

    CREATE TABLE IF NOT EXISTS "loan_documents" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "loan_request_id" uuid NOT NULL REFERENCES "loan_requests"("id"),
      "document_number" text NOT NULL,
      "revision_number" integer DEFAULT 1 NOT NULL,
      "revision_reason" text,
      "verification_token" text NOT NULL UNIQUE,
      "snapshot_payload" jsonb NOT NULL,
      "file_path" text,
      "issued_by_id" uuid NOT NULL REFERENCES "users"("id"),
      "issued_at" timestamp DEFAULT now() NOT NULL,
      "is_latest" boolean DEFAULT true NOT NULL,
      "created_at" timestamp DEFAULT now() NOT NULL,
      "updated_at" timestamp DEFAULT now() NOT NULL
    );
    CREATE INDEX IF NOT EXISTS "idx_loan_docs_request" ON "loan_documents" ("loan_request_id");
    CREATE UNIQUE INDEX IF NOT EXISTS "uq_doc_num_rev" ON "loan_documents" ("document_number", "revision_number");

    CREATE TABLE IF NOT EXISTS "notifications" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "user_id" uuid NOT NULL REFERENCES "users"("id"),
      "title" text NOT NULL,
      "message" text NOT NULL,
      "type" text DEFAULT 'INFO' NOT NULL,
      "related_entity" text,
      "related_id" text,
      "is_read" boolean DEFAULT false NOT NULL,
      "created_at" timestamp DEFAULT now() NOT NULL
    );
    CREATE INDEX IF NOT EXISTS "idx_notifications_user" ON "notifications" ("user_id", "is_read");

    CREATE TABLE IF NOT EXISTS "audit_logs" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "user_id" uuid REFERENCES "users"("id"),
      "user_name" text NOT NULL,
      "user_role" text,
      "action" text NOT NULL,
      "entity_type" text NOT NULL,
      "entity_id" text,
      "description" text NOT NULL,
      "ip_address" text,
      "before_data" jsonb,
      "after_data" jsonb,
      "created_at" timestamp DEFAULT now() NOT NULL
    );
    CREATE INDEX IF NOT EXISTS "idx_audit_logs_action" ON "audit_logs" ("action");
    CREATE INDEX IF NOT EXISTS "idx_audit_logs_user" ON "audit_logs" ("user_id");
    CREATE INDEX IF NOT EXISTS "idx_audit_logs_created" ON "audit_logs" ("created_at");

    CREATE TABLE IF NOT EXISTS "office_settings" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "office_name" text DEFAULT 'KANTOR PERTANAHAN KABUPATEN INDRAMAYU' NOT NULL,
      "ministry_name" text DEFAULT 'KEMENTERIAN AGRARIA DAN TATA RUANG / BADAN PERTANAHAN NASIONAL' NOT NULL,
      "office_address" text DEFAULT 'Jl. Soekarno Hatta No. 15, Indramayu, Jawa Barat 45216' NOT NULL,
      "office_phone" text DEFAULT '(0234) 271234',
      "office_email" text DEFAULT 'kab-indramayu@atrbpn.go.id',
      "head_of_archive_name" text DEFAULT 'Kepala Seksi Pengelolaan Arsip',
      "head_of_archive_nip" text DEFAULT '-',
      "default_loan_days" integer DEFAULT 7 NOT NULL,
      "backup_schedule_cron" text DEFAULT '0 2 * * *' NOT NULL,
      "backup_retention_days" integer DEFAULT 30 NOT NULL,
      "last_backup_at" timestamp,
      "last_backup_status" text,
      "last_backup_message" text,
      "updated_by_id" uuid REFERENCES "users"("id"),
      "updated_at" timestamp DEFAULT now() NOT NULL
    );
  `);
}

export async function ensureBaseSeed() {
  if (baseSeedDone) {
    return;
  }

  await ensureSchemaTables();

  const roleDefs = [
    {
      code: 'ADMIN_KANTOR',
      name: 'Admin Kantor',
      description: 'Mengelola seluruh pengguna, pengaturan kantor, arsip, laporan, backup, dan audit trail.',
    },
    {
      code: 'PETUGAS_ARSIP',
      name: 'Petugas Arsip',
      description: 'Mengelola database arsip, memproses persetujuan, menerbitkan berita acara, serah terima, dan pengembalian.',
    },
    {
      code: 'USER_PEMINJAM',
      name: 'User Peminjam',
      description: 'Mencari arsip, mengajukan peminjaman, mengunduh berita acara, dan mengajukan pengembalian.',
    },
  ];

  for (const r of roleDefs) {
    await db
      .insert(roles)
      .values(r)
      .onConflictDoNothing({ target: roles.code });
  }

  const categoryDefs = [
    {
      code: 'BT',
      name: 'Buku Tanah',
      description: 'Dokumen Buku Tanah pendaftaran hak atas tanah.',
      isSystem: true,
      customFieldsSchema: [],
    },
    {
      code: 'SU',
      name: 'Surat Ukur',
      description: 'Dokumen Surat Ukur bidang tanah dan gambar situasi.',
      isSystem: true,
      customFieldsSchema: [],
    },
    {
      code: 'WARKAH',
      name: 'Warkah',
      description: 'Berkas warkah permohonan pendaftaran dan pemeliharaan data tanah.',
      isSystem: true,
      customFieldsSchema: [],
    },
  ];

  for (const cat of categoryDefs) {
    await db
      .insert(archiveCategories)
      .values(cat)
      .onConflictDoNothing({ target: archiveCategories.code });
  }

  const existingSettings = await db
    .select({ id: officeSettings.id, officeName: officeSettings.officeName })
    .from(officeSettings)
    .limit(1);
  if (existingSettings.length === 0) {
    await db.insert(officeSettings).values({
      officeName: 'KANTOR PERTANAHAN KABUPATEN INDRAMAYU',
      ministryName: 'KEMENTERIAN AGRARIA DAN TATA RUANG / BADAN PERTANAHAN NASIONAL',
      officeAddress: 'Jl. Soekarno Hatta No. 15, Indramayu, Jawa Barat 45216',
      officePhone: '(0234) 271234',
      officeEmail: 'kab-indramayu@atrbpn.go.id',
      headOfArchiveName: 'Kepala Seksi Pengelolaan Arsip',
      headOfArchiveNip: '-',
      defaultLoanDays: 7,
      backupScheduleCron: '0 2 * * *',
      backupRetentionDays: 30,
    });
  } else if (
    existingSettings[0].officeName.toUpperCase().includes('CIAMIS')
  ) {
    await db
      .update(officeSettings)
      .set({
        officeName: 'KANTOR PERTANAHAN KABUPATEN INDRAMAYU',
        officeAddress: 'Jl. Soekarno Hatta No. 15, Indramayu, Jawa Barat 45216',
        officePhone: '(0234) 271234',
        officeEmail: 'kab-indramayu@atrbpn.go.id',
      })
      .where(eq(officeSettings.id, existingSettings[0].id));
  }

  baseSeedDone = true;
}

export async function seedDemoData(
  actor: { id: string; fullName: string; roleCode: string },
  demoPassword: string,
  ipAddress?: string
) {
  await ensureBaseSeed();

  const existingDemoArchives = await db
    .select({ id: archives.id })
    .from(archives)
    .where(eq(archives.isDemo, true))
    .limit(1);

  if (existingDemoArchives.length > 0) {
    throw new Error('Data demo sudah dimuat sebelumnya. Hapus data demo terlebih dahulu jika ingin memuat ulang.');
  }

  const cats = await db.select().from(archiveCategories);
  const btCat = cats.find((c) => c.code === 'BT');
  const suCat = cats.find((c) => c.code === 'SU');
  const wrkCat = cats.find((c) => c.code === 'WARKAH');

  if (!btCat || !suCat || !wrkCat) {
    throw new Error('Kategori arsip sistem belum tersedia.');
  }

  const roleRows = await db.select().from(roles);
  const petugasRole = roleRows.find((r) => r.code === 'PETUGAS_ARSIP');
  const peminjamRole = roleRows.find((r) => r.code === 'USER_PEMINJAM');

  if (!petugasRole || !peminjamRole) {
    throw new Error('Role pengguna sistem belum tersedia.');
  }

  const passwordHash = await bcrypt.hash(demoPassword, 12);

  return await db.transaction(async (tx) => {
    // 1. Seed Demo Archives matching Master Prompt Section P
    const [bt001] = await tx
      .insert(archives)
      .values({
        kodeArsip: 'BT-001',
        categoryId: btCat.id,
        categoryCode: 'BT',
        desa: 'Bangunsari',
        kecamatan: 'Pamarican',
        namaPemegangHak: 'Budi Santoso',
        jenisHak: 'Hak Milik',
        nomorHak: 'Hak 123',
        nomorSuratUkur: 'SU 456/2019',
        tahun: 2019,
        lokasiPenyimpanan: 'Ruang Arsip Utama Lt. 1',
        rak: 'R-01',
        lemari: 'L-02',
        nomorBoks: 'BOX-101',
        status: 'TERSEDIA',
        keterangan: 'Data demo Buku Tanah yang memiliki relasi Surat Ukur SU-001',
        isDemo: true,
        createdById: actor.id,
        updatedById: actor.id,
      })
      .returning();

    const [su001] = await tx
      .insert(archives)
      .values({
        kodeArsip: 'SU-001',
        categoryId: suCat.id,
        categoryCode: 'SU',
        desa: 'Bangunsari',
        kecamatan: 'Pamarican',
        namaPemegangHak: 'Budi Santoso',
        nomorHak: 'Hak 123',
        nomorSuratUkur: 'SU 456/2019',
        tahunSu: 2019,
        tahun: 2019,
        lokasiPenyimpanan: 'Ruang Arsip Utama Lt. 1',
        rak: 'R-03',
        lemari: 'L-01',
        nomorBoks: 'BOX-204',
        status: 'TERSEDIA',
        keterangan: 'Data demo Surat Ukur yang terhubung dengan BT-001',
        isDemo: true,
        createdById: actor.id,
        updatedById: actor.id,
      })
      .returning();

    // Link BT-001 and SU-001 via Foreign Key IDs in archive_relations
    await tx.insert(archiveRelations).values({
      bukuTanahId: bt001.id,
      suratUkurId: su001.id,
      relationType: 'BT_SU',
      notes: 'Relasi resmi data demo BT-001 dan SU-001',
      createdById: actor.id,
    });

    // BT-002 WITHOUT Surat Ukur (NULL)
    const [bt002] = await tx
      .insert(archives)
      .values({
        kodeArsip: 'BT-002',
        categoryId: btCat.id,
        categoryCode: 'BT',
        desa: 'Ciherang',
        kecamatan: 'Banjarsari',
        namaPemegangHak: 'Ahmad',
        jenisHak: 'Hak Milik',
        nomorHak: 'Hak 789',
        nomorSuratUkur: null,
        tahun: 2014,
        lokasiPenyimpanan: 'Ruang Arsip Utama Lt. 1',
        rak: 'R-02',
        lemari: 'L-04',
        nomorBoks: 'BOX-118',
        status: 'TERSEDIA',
        keterangan: 'Data demo Buku Tanah tanpa Surat Ukur',
        isDemo: true,
        createdById: actor.id,
        updatedById: actor.id,
      })
      .returning();

    // Warkah Demo
    const [wrk001] = await tx
      .insert(archives)
      .values({
        kodeArsip: 'WRK-001',
        categoryId: wrkCat.id,
        categoryCode: 'WARKAH',
        desa: 'Bangunsari',
        kecamatan: 'Pamarican',
        namaPemegangHak: 'Budi Santoso',
        nomorHak: 'Hak 123',
        nomorBerkas: '1045/2025',
        jenisKegiatan: 'Peralihan Hak (Jual Beli)',
        tahunKegiatan: 2025,
        namaPemohon: 'Budi Santoso',
        tahun: 2025,
        lokasiPenyimpanan: 'Ruang Warkah Lt. 2',
        rak: 'W-05',
        lemari: 'LW-02',
        nomorBoks: 'BW-019',
        status: 'TERSEDIA',
        keterangan: 'Data demo Warkah permohonan balik nama',
        isDemo: true,
        createdById: actor.id,
        updatedById: actor.id,
      })
      .returning();

    // Create optional demo accounts (petugas_demo, peminjam_demo) if username not already taken
    const createdAccounts: Array<{ username: string; roleCode: string }> = [];

    const existingPetugas = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.username, 'petugas_demo'))
      .limit(1);

    if (existingPetugas.length === 0) {
      await tx.insert(users).values({
        username: 'petugas_demo',
        email: 'petugas.demo@ciamis-internal.local',
        passwordHash,
        fullName: 'Rina Marlina, S.H. (Demo)',
        nip: '198805122014032001',
        jabatan: 'Penata Pertanahan / Petugas Arsip',
        unitKerja: 'Seksi Penetapan Hak dan Pendaftaran',
        roleId: petugasRole.id,
        roleCode: 'PETUGAS_ARSIP',
        isActive: true,
        isDemo: true,
      });
      createdAccounts.push({ username: 'petugas_demo', roleCode: 'PETUGAS_ARSIP' });
    }

    const existingPeminjam = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.username, 'peminjam_demo'))
      .limit(1);

    if (existingPeminjam.length === 0) {
      await tx.insert(users).values({
        username: 'peminjam_demo',
        email: 'peminjam.demo@ciamis-internal.local',
        passwordHash,
        fullName: 'Dedi Kurniawan, S.T. (Demo)',
        nip: '199208172019031004',
        jabatan: 'Analis Survei Pengukuran dan Pemetaan',
        unitKerja: 'Seksi Survei dan Pemetaan',
        roleId: peminjamRole.id,
        roleCode: 'USER_PEMINJAM',
        isActive: true,
        isDemo: true,
      });
      createdAccounts.push({ username: 'peminjam_demo', roleCode: 'USER_PEMINJAM' });
    }

    await recordAuditLog(
      {
        userId: actor.id,
        userName: actor.fullName,
        userRole: actor.roleCode,
        action: 'DEMO_SEED',
        entityType: 'system',
        description: 'Memuat data demo pengujian (BT-001, SU-001, BT-002, WRK-001 dan akun pengujian).',
        ipAddress,
        afterData: {
          archives: [bt001.kodeArsip, su001.kodeArsip, bt002.kodeArsip, wrk001.kodeArsip],
          accounts: createdAccounts,
        },
      },
      tx
    );

    return {
      archivesCreated: 4,
      accountsCreated: createdAccounts,
    };
  });
}

export async function clearDemoData(
  actor: { id: string; fullName: string; roleCode: string },
  ipAddress?: string
) {
  return await db.transaction(async (tx) => {
    const demoArchives = await tx
      .select({ id: archives.id })
      .from(archives)
      .where(eq(archives.isDemo, true));
    const demoArchiveIds = demoArchives.map((a) => a.id);

    const demoUsers = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.isDemo, true));
    const demoUserIds = demoUsers.map((u) => u.id);

    // Find any loan requests flagged isDemo OR referencing demo archives / demo users
    const demoLoanRows = await tx
      .select({ id: loanRequests.id })
      .from(loanRequests)
      .where(eq(loanRequests.isDemo, true));
    const demoLoanIdsSet = new Set(demoLoanRows.map((l) => l.id));

    if (demoArchiveIds.length > 0) {
      const itemsWithDemoArchive = await tx
        .select({ loanRequestId: loanItems.loanRequestId })
        .from(loanItems)
        .where(inArray(loanItems.archiveId, demoArchiveIds));
      for (const item of itemsWithDemoArchive) {
        demoLoanIdsSet.add(item.loanRequestId);
      }
    }

    if (demoUserIds.length > 0) {
      const loansByDemoUsers = await tx
        .select({ id: loanRequests.id })
        .from(loanRequests)
        .where(inArray(loanRequests.borrowerId, demoUserIds));
      for (const lr of loansByDemoUsers) {
        demoLoanIdsSet.add(lr.id);
      }
    }

    const demoLoanIds = Array.from(demoLoanIdsSet);

    if (demoLoanIds.length > 0) {
      const retTxs = await tx
        .select({ id: returnTransactions.id })
        .from(returnTransactions)
        .where(inArray(returnTransactions.loanRequestId, demoLoanIds));
      const retTxIds = retTxs.map((r) => r.id);

      if (retTxIds.length > 0) {
        await tx.delete(returnItems).where(inArray(returnItems.returnTransactionId, retTxIds));
        await tx.delete(returnTransactions).where(inArray(returnTransactions.id, retTxIds));
      }

      await tx.delete(loanDocuments).where(inArray(loanDocuments.loanRequestId, demoLoanIds));
      await tx.delete(loanTransactions).where(inArray(loanTransactions.loanRequestId, demoLoanIds));
      await tx.delete(loanItems).where(inArray(loanItems.loanRequestId, demoLoanIds));
      await tx.delete(loanRequests).where(inArray(loanRequests.id, demoLoanIds));
    }

    if (demoArchiveIds.length > 0) {
      await tx
        .delete(archiveRelations)
        .where(inArray(archiveRelations.bukuTanahId, demoArchiveIds));
      await tx
        .delete(archiveRelations)
        .where(inArray(archiveRelations.suratUkurId, demoArchiveIds));
      await tx.delete(archives).where(inArray(archives.id, demoArchiveIds));
    }

    if (demoUserIds.length > 0) {
      await tx.delete(users).where(inArray(users.id, demoUserIds));
    }

    await recordAuditLog(
      {
        userId: actor.id,
        userName: actor.fullName,
        userRole: actor.roleCode,
        action: 'DEMO_CLEAR',
        entityType: 'system',
        description: `Menghapus data demo (${demoArchiveIds.length} arsip demo, ${demoLoanIds.length} transaksi demo, ${demoUserIds.length} akun demo).`,
        ipAddress,
      },
      tx
    );

    return {
      removedArchives: demoArchiveIds.length,
      removedLoans: demoLoanIds.length,
      removedUsers: demoUserIds.length,
    };
  });
}
