import bcrypt from 'bcryptjs';
import { eq, inArray } from 'drizzle-orm';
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

export async function ensureBaseSeed() {
  if (baseSeedDone) {
    return;
  }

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
