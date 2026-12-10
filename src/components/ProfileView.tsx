import React, { useRef, useState } from 'react';
import { Camera, KeyRound, Trash2 } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import type { AuthUser } from '../types/sipar.ts';
import { RoleLabel } from './StatusText.tsx';
import {
  OutlineButton,
  PrimaryButton,
  processProfilePhotoFile,
  UserAvatar,
} from './ui/SiparUI.tsx';

interface ProfileViewProps {
  user: AuthUser;
  onUserUpdated: (user: AuthUser) => void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

export function ProfileView({ user, onUserUpdated, onNotify }: ProfileViewProps) {
  const [email, setEmail] = useState(user.email || '');
  const [phone, setPhone] = useState(user.phone || '');
  const [photoUrl, setPhotoUrl] = useState<string | null>(user.photoUrl || null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  async function handlePhotoSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploadingPhoto(true);
    try {
      const processed = await processProfilePhotoFile(file);
      await apiFetch('/api/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({ photoUrl: processed }),
      });
      setPhotoUrl(processed);
      onUserUpdated({ ...user, photoUrl: processed });
      onNotify('success', 'Foto profil pegawai berhasil diperbarui.');
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal mengunggah foto profil.');
    } finally {
      setUploadingPhoto(false);
    }
  }

  async function handleRemovePhoto() {
    setUploadingPhoto(true);
    try {
      await apiFetch('/api/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({ photoUrl: null }),
      });
      setPhotoUrl(null);
      onUserUpdated({ ...user, photoUrl: null });
      onNotify('success', 'Foto profil telah dihapus.');
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal menghapus foto profil.');
    } finally {
      setUploadingPhoto(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          email: email.trim(),
          phone: phone.trim(),
          photoUrl,
          ...(newPassword ? { currentPassword, newPassword } : {}),
        }),
      });
      onUserUpdated({
        ...user,
        email: email.trim() || null,
        phone: phone.trim() || null,
        photoUrl,
      });
      setCurrentPassword('');
      setNewPassword('');
      onNotify('success', 'Informasi profil akun berhasil diperbarui.');
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal memperbarui profil.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="max-w-3xl space-y-4">
      <div className="sipar-card overflow-hidden">
        <div className="px-4 py-3 bg-[#F5F6F7] border-b border-[#DCE1E5] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3.5">
            <UserAvatar
              fullName={user.fullName}
              photoUrl={photoUrl}
              className="w-14 h-14 text-base bg-[#2B4358] text-white border border-[#DCE1E5]"
            />
            <div>
              <h2 className="text-sm font-bold text-[#2B4358] uppercase tracking-wide">
                Profil Pegawai
              </h2>
              <p className="text-[11px] text-[#5F6F7F] mt-0.5">
                Identitas kepegawaian (NIP, Jabatan, Unit Kerja, Role) dikelola oleh Admin Kantor.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={handlePhotoSelected}
              className="hidden"
            />
            <OutlineButton
              type="button"
              disabled={uploadingPhoto}
              onClick={() => fileInputRef.current?.click()}
            >
              <Camera className="w-3.5 h-3.5 text-[#2196A6]" />
              {uploadingPhoto ? 'Mengunggah...' : photoUrl ? 'Ganti Foto' : 'Unggah Foto'}
            </OutlineButton>
            {photoUrl && (
              <OutlineButton
                type="button"
                disabled={uploadingPhoto}
                onClick={handleRemovePhoto}
                title="Hapus Foto"
                className="text-[#A62828] border-[#F2C6C4] hover:bg-[#FBEAE9] px-2.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </OutlineButton>
            )}
          </div>
        </div>

        <div className="p-5 space-y-5">
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 pb-4 text-xs border-b border-[#DCE1E5]">
            <div>
              <dt className="text-[#5F6F7F]">Nama Lengkap</dt>
              <dd className="font-bold text-[#2B4358] mt-0.5">{user.fullName}</dd>
            </div>
            <div>
              <dt className="text-[#5F6F7F]">NIP</dt>
              <dd className="tabular-nums font-bold text-[#2196A6] mt-0.5">{user.nip}</dd>
            </div>
            <div>
              <dt className="text-[#5F6F7F]">Jabatan</dt>
              <dd className="text-[#344454] mt-0.5">{user.jabatan}</dd>
            </div>
            <div>
              <dt className="text-[#5F6F7F]">Unit Kerja</dt>
              <dd className="text-[#344454] mt-0.5">{user.unitKerja}</dd>
            </div>
            <div>
              <dt className="text-[#5F6F7F]">Username Login</dt>
              <dd className="tabular-nums text-[#344454] mt-0.5">{user.username}</dd>
            </div>
            <div>
              <dt className="text-[#5F6F7F]">Hak Akses</dt>
              <dd className="mt-1">
                <span className="inline-flex items-center px-2 py-0.5 rounded-[3px] bg-[#EEF5F9] border border-[#C3D8E6] text-[#2B4358] font-bold text-[11px]">
                  <RoleLabel roleCode={user.roleCode} />
                </span>
              </dd>
            </div>
          </dl>

          <form onSubmit={handleSubmit} className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3">
              <div>
                <label className="block font-bold text-[#344454] mb-1">Email</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="sipar-input"
                />
              </div>
              <div>
                <label className="block font-bold text-[#344454] mb-1">
                  Nomor Telepon / WA
                </label>
                <input
                  type="text"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="sipar-input"
                />
              </div>
            </div>

            <div className="pt-4 border-t border-[#DCE1E5]">
              <h3 className="text-xs font-bold text-[#2B4358] flex items-center gap-1.5 mb-3 uppercase tracking-wide">
                <KeyRound className="w-3.5 h-3.5 text-[#2196A6]" />
                Ubah Kata Sandi (Opsional)
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3">
                <div>
                  <label className="block font-bold text-[#344454] mb-1">
                    Kata Sandi Saat Ini
                  </label>
                  <input
                    type="password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="sipar-input"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#344454] mb-1">
                    Kata Sandi Baru (Min. 8 karakter)
                  </label>
                  <input
                    type="password"
                    minLength={newPassword ? 8 : undefined}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="sipar-input"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-3 border-t border-[#DCE1E5]">
              <PrimaryButton type="submit" disabled={saving}>
                {saving ? 'Menyimpan...' : 'Simpan Perubahan Profil'}
              </PrimaryButton>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
