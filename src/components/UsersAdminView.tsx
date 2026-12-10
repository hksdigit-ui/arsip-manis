import React, { useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, Edit3, Plus, Trash2, UserCheck, UserX, X } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import type { AuthUser, RoleCode } from '../types/sipar.ts';
import { formatDateTimeId, RoleLabel } from './StatusText.tsx';
import {
  OutlineButton,
  PrimaryButton,
  processProfilePhotoFile,
  UserAvatar,
} from './ui/SiparUI.tsx';

interface UsersAdminViewProps {
  currentUser: AuthUser;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

export function UsersAdminView({ currentUser, onNotify }: UsersAdminViewProps) {
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<AuthUser | null>(null);
  const [saving, setSaving] = useState(false);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  const [form, setForm] = useState({
    username: '',
    password: '',
    fullName: '',
    nip: '',
    jabatan: '',
    unitKerja: '',
    email: '',
    phone: '',
    photoUrl: null as string | null,
    roleCode: 'USER_PEMINJAM' as RoleCode,
    isActive: true,
  });

  async function loadUsers() {
    setLoading(true);
    try {
      const res = await apiFetch<{ users: AuthUser[] }>('/api/users');
      setUsers(res.users);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal memuat daftar pengguna.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadUsers();
  }, []);

  function openCreate() {
    setEditingUser(null);
    setForm({
      username: '',
      password: '',
      fullName: '',
      nip: '',
      jabatan: '',
      unitKerja: '',
      email: '',
      phone: '',
      photoUrl: null,
      roleCode: 'USER_PEMINJAM',
      isActive: true,
    });
    setModalOpen(true);
  }

  function openEdit(u: AuthUser) {
    setEditingUser(u);
    setForm({
      username: u.username,
      password: '',
      fullName: u.fullName,
      nip: u.nip,
      jabatan: u.jabatan,
      unitKerja: u.unitKerja,
      email: u.email || '',
      phone: u.phone || '',
      photoUrl: u.photoUrl || null,
      roleCode: u.roleCode,
      isActive: u.isActive ?? true,
    });
    setModalOpen(true);
  }

  async function handleSelectUserPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const processed = await processProfilePhotoFile(file);
      setForm((prev) => ({ ...prev, photoUrl: processed }));
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal memproses foto pegawai.');
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      if (editingUser) {
        await apiFetch(`/api/users/${editingUser.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            fullName: form.fullName.trim(),
            nip: form.nip.trim(),
            jabatan: form.jabatan.trim(),
            unitKerja: form.unitKerja.trim(),
            email: form.email.trim() || '',
            phone: form.phone.trim() || '',
            photoUrl: form.photoUrl,
            roleCode: form.roleCode,
            isActive: form.isActive,
            newPassword: form.password || '',
          }),
        });
        onNotify('success', `Data pengguna ${form.fullName} berhasil diperbarui.`);
      } else {
        await apiFetch('/api/users', {
          method: 'POST',
          body: JSON.stringify({
            username: form.username.trim(),
            password: form.password,
            fullName: form.fullName.trim(),
            nip: form.nip.trim(),
            jabatan: form.jabatan.trim(),
            unitKerja: form.unitKerja.trim(),
            email: form.email.trim() || '',
            phone: form.phone.trim() || '',
            photoUrl: form.photoUrl,
            roleCode: form.roleCode,
          }),
        });
        onNotify('success', `Akun pegawai ${form.fullName} berhasil dibuat.`);
      }
      setModalOpen(false);
      loadUsers();
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal menyimpan data pengguna.');
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(u: AuthUser) {
    try {
      await apiFetch(`/api/users/${u.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !u.isActive }),
      });
      onNotify(
        'success',
        `Akun ${u.fullName} berhasil ${u.isActive ? 'dinonaktifkan' : 'diaktifkan'}.`
      );
      loadUsers();
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal mengubah status akun.');
    }
  }

  return (
    <div className="space-y-4">
      <div className="sipar-card px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <h2 className="text-sm font-bold text-[#2B4358] uppercase tracking-wide">
          Manajemen Pengguna & Hak Akses
        </h2>
        <PrimaryButton type="button" onClick={openCreate}>
          <Plus className="w-3.5 h-3.5" />
          Buat Akun Pegawai
        </PrimaryButton>
      </div>

      <div className="sipar-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#DCE1E5] bg-[#F5F6F7] text-[11px] font-bold text-[#344454]">
                <th className="py-2.5 px-3">Nama Lengkap</th>
                <th className="py-2.5 px-3">Username / NIP</th>
                <th className="py-2.5 px-3">Jabatan & Unit Kerja</th>
                <th className="py-2.5 px-3">Role</th>
                <th className="py-2.5 px-3">Status Akun</th>
                <th className="py-2.5 px-3">Login Terakhir</th>
                <th className="py-2.5 px-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE1E5] bg-white">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-[#5F6F7F]">
                    Memuat daftar pegawai...
                  </td>
                </tr>
              ) : (
                users.map((u) => (
                  <tr key={u.id} className="hover:bg-[#F5F6F7] transition-colors">
                    <td className="py-2 px-3 font-bold text-[#2B4358]">
                      <div className="flex items-center gap-2.5">
                        <UserAvatar
                          fullName={u.fullName}
                          photoUrl={u.photoUrl}
                          className="w-8 h-8 text-[11px] bg-[#2B4358] text-white"
                        />
                        <div>
                          <span>{u.fullName}</span>
                          {u.isDemo && (
                            <span className="inline-block ml-1.5 px-1.5 py-0.5 rounded-[3px] bg-[#FEF6DC] border border-[#F2DC96] text-[#8A5A00] text-[10px] font-bold">
                              Akun Demo
                            </span>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="py-2 px-3 tabular-nums">
                      <div className="text-[#2B4358] font-bold">{u.username}</div>
                      <div className="text-[11px] text-[#5F6F7F]">NIP {u.nip}</div>
                    </td>
                    <td className="py-2 px-3 text-[#344454]">
                      <div>{u.jabatan}</div>
                      <div className="text-[11px] text-[#5F6F7F]">{u.unitKerja}</div>
                    </td>
                    <td className="py-2 px-3">
                      <span className="inline-flex items-center px-2 py-0.5 rounded-[3px] bg-[#EEF5F9] border border-[#C3D8E6] text-[#2B4358] font-bold text-[11px]">
                        <RoleLabel roleCode={u.roleCode} />
                      </span>
                    </td>
                    <td className="py-2 px-3">
                      {u.isActive ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[3px] bg-[#E9F5EE] border border-[#C2E3D0] text-[#1E6B43] font-bold text-[11px]">
                          <CheckCircle2 className="w-3 h-3" />
                          Aktif
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[3px] bg-[#F5F6F7] border border-[#DCE1E5] text-[#5F6F7F] font-bold text-[11px]">
                          <UserX className="w-3 h-3" />
                          Nonaktif
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-3 tabular-nums text-[#5F6F7F]">
                      {formatDateTimeId(u.lastLoginAt)}
                    </td>
                    <td className="py-2 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEdit(u)}
                          className="p-1.5 rounded-[4px] border border-[#DCE1E5] bg-white text-[#2196A6] hover:bg-[#2196A6] hover:text-white cursor-pointer transition-colors"
                          title="Edit Pengguna"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        {u.id !== currentUser.id && (
                          <button
                            type="button"
                            onClick={() => toggleActive(u)}
                            className={`px-2.5 py-1 rounded-[4px] border text-[11px] font-bold cursor-pointer transition-colors ${
                              u.isActive
                                ? 'border-[#F2C6C4] bg-white text-[#A62828] hover:bg-[#FBEAE9]'
                                : 'border-[#C2E3D0] bg-white text-[#1E6B43] hover:bg-[#E9F5EE]'
                            }`}
                          >
                            {u.isActive ? 'Nonaktifkan' : 'Aktifkan'}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create/Edit User Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-[#2B4358]/50 flex items-center justify-center p-4">
          <div className="bg-white border border-[#DCE1E5] rounded-[4px] shadow-lg max-w-lg w-full overflow-hidden">
            <div className="px-4 py-3 bg-[#2B4358] text-white flex items-center justify-between">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-[#2196A6]" />
                {editingUser
                  ? `Edit Pengguna: ${editingUser.username}`
                  : 'Buat Akun Pegawai Baru'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 rounded-[4px] text-[#DCE1E5] hover:text-white hover:bg-[#354F67] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-5 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-3 p-3 rounded-[4px] bg-[#F5F6F7] border border-[#DCE1E5]">
                <div className="flex items-center gap-3">
                  <UserAvatar
                    fullName={form.fullName || form.username || 'Pegawai'}
                    photoUrl={form.photoUrl}
                    className="w-11 h-11 text-xs bg-[#2B4358] text-white"
                  />
                  <div>
                    <div className="font-bold text-[#2B4358]">Foto Profil Pegawai</div>
                    <div className="text-[11px] text-[#5F6F7F]">
                      JPG, PNG, atau WebP (opsional)
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handleSelectUserPhoto}
                    className="hidden"
                  />
                  <OutlineButton
                    type="button"
                    onClick={() => photoInputRef.current?.click()}
                    className="px-2.5 py-1.5"
                  >
                    <Camera className="w-3.5 h-3.5 text-[#2196A6]" />
                    {form.photoUrl ? 'Ganti' : 'Pilih Foto'}
                  </OutlineButton>
                  {form.photoUrl && (
                    <OutlineButton
                      type="button"
                      onClick={() => setForm((prev) => ({ ...prev, photoUrl: null }))}
                      className="px-2 py-1.5 text-[#A62828] border-[#F2C6C4] hover:bg-[#FBEAE9]"
                      title="Hapus Foto"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </OutlineButton>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-[#344454] mb-1">Username *</label>
                  <input
                    type="text"
                    required
                    disabled={Boolean(editingUser)}
                    value={form.username}
                    onChange={(e) => setForm({ ...form, username: e.target.value })}
                    className="sipar-input"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#344454] mb-1">NIP *</label>
                  <input
                    type="text"
                    required
                    value={form.nip}
                    onChange={(e) => setForm({ ...form, nip: e.target.value })}
                    className="sipar-input tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-[#344454] mb-1">Nama Lengkap *</label>
                <input
                  type="text"
                  required
                  value={form.fullName}
                  onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                  className="sipar-input"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-[#344454] mb-1">Jabatan *</label>
                  <input
                    type="text"
                    required
                    value={form.jabatan}
                    onChange={(e) => setForm({ ...form, jabatan: e.target.value })}
                    className="sipar-input"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#344454] mb-1">Unit Kerja *</label>
                  <input
                    type="text"
                    required
                    value={form.unitKerja}
                    onChange={(e) => setForm({ ...form, unitKerja: e.target.value })}
                    className="sipar-input"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-[#344454] mb-1">
                    Role Hak Akses *
                  </label>
                  <select
                    value={form.roleCode}
                    onChange={(e) => setForm({ ...form, roleCode: e.target.value as RoleCode })}
                    className="sipar-input"
                  >
                    <option value="ADMIN_KANTOR">Admin Kantor</option>
                    <option value="PETUGAS_ARSIP">Petugas Arsip</option>
                    <option value="USER_PEMINJAM">User Peminjam</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-[#344454] mb-1">
                    {editingUser
                      ? 'Reset Kata Sandi (Opsional)'
                      : 'Kata Sandi (Min. 8 karakter) *'}
                  </label>
                  <input
                    type="password"
                    required={!editingUser}
                    minLength={editingUser && !form.password ? undefined : 8}
                    value={form.password}
                    onChange={(e) => setForm({ ...form, password: e.target.value })}
                    placeholder={
                      editingUser ? 'Kosongkan jika tidak diubah' : 'Minimal 8 karakter'
                    }
                    className="sipar-input"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-[#344454] mb-1">
                    Email (Opsional)
                  </label>
                  <input
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    className="sipar-input"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#344454] mb-1">No. Telepon</label>
                  <input
                    type="text"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    className="sipar-input"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#DCE1E5]">
                <OutlineButton type="button" onClick={() => setModalOpen(false)}>
                  Batal
                </OutlineButton>
                <PrimaryButton type="submit" disabled={saving}>
                  {saving ? 'Menyimpan...' : 'Simpan Akun'}
                </PrimaryButton>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
