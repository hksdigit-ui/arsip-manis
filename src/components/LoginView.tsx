import React, { useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, LogIn, ShieldCheck } from 'lucide-react';
import { apiFetch, apiUrl, setSessionTokens } from '../lib/api.ts';
import type { AuthUser } from '../types/sipar.ts';
import { PrimaryButton, SiparLogo, type OfficeIdentity } from './ui/SiparUI.tsx';

interface LoginViewProps {
  onLoginSuccess: (user: AuthUser) => void;
  verifyToken?: string | null;
  onExitVerify?: () => void;
  officeIdentity: OfficeIdentity;
  onIdentityLoaded?: (identity: OfficeIdentity) => void;
}

export function LoginView({
  onLoginSuccess,
  verifyToken,
  onExitVerify,
  officeIdentity,
  onIdentityLoaded,
}: LoginViewProps) {
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [needsAdminSetup, setNeedsAdminSetup] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Login form state
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');

  // First-run Admin bootstrap state
  const [adminForm, setAdminForm] = useState({
    fullName: '',
    nip: '',
    jabatan: 'Kepala Subbagian Tata Usaha / Admin Kantor',
    unitKerja: 'Subbagian Tata Usaha',
    username: '',
    email: '',
    password: '',
    confirmPassword: '',
  });

  // QR Verification state
  const [verifyData, setVerifyData] = useState<any>(null);
  const [verifyLoading, setVerifyLoading] = useState(false);

  useEffect(() => {
    if (verifyToken) {
      setVerifyLoading(true);
      fetch(apiUrl(`/api/loans/verify/${encodeURIComponent(verifyToken)}`))
        .then((r) => r.json())
        .then((d) => setVerifyData(d))
        .catch(() =>
          setVerifyData({ valid: false, error: 'Gagal menghubungi server verifikasi.' })
        )
        .finally(() => setVerifyLoading(false));
      return;
    }

    apiFetch<{ needsAdminSetup: boolean; officeIdentity?: OfficeIdentity }>(
      '/api/auth/bootstrap-status'
    )
      .then((res) => {
        setNeedsAdminSetup(res.needsAdminSetup);
        if (res.officeIdentity && onIdentityLoaded) {
          onIdentityLoaded(res.officeIdentity);
        }
      })
      .catch((err) => {
        setError(err.message || 'Gagal terhubung ke server.');
      })
      .finally(() => setLoadingStatus(false));
  }, [verifyToken]);

  const displayOfficeName =
    officeIdentity.officeName &&
    !officeIdentity.officeName.toUpperCase().includes('CIAMIS') &&
    officeIdentity.officeName !== 'Instansi Pengelola Arsip'
      ? officeIdentity.officeName
      : 'KANTOR PERTANAHAN KABUPATEN INDRAMAYU';

  if (verifyToken) {
    return (
      <div className="min-h-screen bg-[#F5F6F7] flex flex-col justify-center items-center p-5">
        <div className="w-full max-w-lg bg-white border border-[#DCE1E5] rounded-[4px] shadow-sm overflow-hidden">
          <div className="bg-[#2B4358] px-6 py-4 flex items-center gap-3 border-b-2 border-[#2196A6]">
            <div className="w-9 h-9 rounded-[4px] bg-[#2196A6] text-white flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm font-bold text-white">
                Verifikasi Berita Acara — ARSIP MANIS
              </h1>
              <p className="text-[11px] text-[#DCE1E5] truncate">
                {displayOfficeName}
              </p>
            </div>
          </div>

          <div className="p-6">
            {verifyLoading ? (
              <div className="py-10 text-center text-xs text-[#5F6F7F]">
                Memverifikasi keaslian dokumen...
              </div>
            ) : verifyData?.valid ? (
              <div className="space-y-4">
                <div className="flex items-center gap-2 px-3 py-2 rounded-[4px] bg-[#E9F5EE] border border-[#C2E3D0] text-[#1E6B43] font-bold text-xs">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  Dokumen Berita Acara Terdaftar dan Sah
                </div>
                <dl className="grid grid-cols-2 gap-3 text-xs">
                  <div className="p-3 rounded-[4px] bg-[#F5F6F7] border border-[#DCE1E5]">
                    <dt className="text-[11px] text-[#5F6F7F]">Nomor Berita Acara</dt>
                    <dd className="tabular-nums font-bold text-[#2196A6] mt-0.5">
                      {verifyData.documentNumber} (Rev. {verifyData.revisionNumber})
                    </dd>
                  </div>
                  <div className="p-3 rounded-[4px] bg-[#F5F6F7] border border-[#DCE1E5]">
                    <dt className="text-[11px] text-[#5F6F7F]">Nomor Permohonan</dt>
                    <dd className="tabular-nums font-bold text-[#2B4358] mt-0.5">
                      {verifyData.requestNumber}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-[#5F6F7F]">Nama Peminjam</dt>
                    <dd className="text-[#344454] font-bold mt-0.5">
                      {verifyData.borrowerName}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-[#5F6F7F]">Unit Kerja</dt>
                    <dd className="text-[#344454] mt-0.5">
                      {verifyData.borrowerUnitKerja}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-[#5F6F7F]">Jumlah Arsip</dt>
                    <dd className="tabular-nums font-bold text-[#344454] mt-0.5">
                      {verifyData.itemCount} arsip
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-[#5F6F7F]">Tanggal Terbit</dt>
                    <dd className="text-[#344454] mt-0.5 tabular-nums">
                      {new Date(verifyData.issuedAt).toLocaleDateString('id-ID')}
                    </dd>
                  </div>
                </dl>
              </div>
            ) : (
              <div className="p-4 rounded-[4px] bg-[#FBEAE9] border border-[#F2C6C4] text-xs text-[#A62828] font-medium">
                {verifyData?.error ||
                  'Token verifikasi tidak valid atau dokumen tidak ditemukan.'}
              </div>
            )}

            {onExitVerify && (
              <PrimaryButton type="button" onClick={onExitVerify} className="w-full py-2 mt-5">
                <ArrowLeft className="w-4 h-4" />
                Kembali ke Login ARSIP MANIS
              </PrimaryButton>
            )}
          </div>
        </div>
      </div>
    );
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await apiFetch<{
        user: AuthUser;
        accessToken: string;
        refreshToken: string;
      }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier, password }),
      });
      setSessionTokens(res.accessToken, res.refreshToken);
      onLoginSuccess(res.user);
    } catch (err: any) {
      setError(err.message || 'Gagal masuk ke aplikasi.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleBootstrapAdmin(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (adminForm.password !== adminForm.confirmPassword) {
      setError('Konfirmasi kata sandi tidak cocok.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<{
        user: AuthUser;
        accessToken: string;
        refreshToken: string;
      }>('/api/auth/bootstrap-admin', {
        method: 'POST',
        body: JSON.stringify({
          fullName: adminForm.fullName,
          nip: adminForm.nip,
          jabatan: adminForm.jabatan,
          unitKerja: adminForm.unitKerja,
          username: adminForm.username,
          email: adminForm.email,
          password: adminForm.password,
        }),
      });
      setSessionTokens(res.accessToken, res.refreshToken);
      onLoginSuccess(res.user);
    } catch (err: any) {
      setError(err.message || 'Gagal mengaktivasi akun Admin Kantor.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F5F6F7] flex flex-col items-center justify-center p-4 sm:p-6">
      <div
        className={`w-full ${
          needsAdminSetup ? 'max-w-lg' : 'max-w-[400px]'
        } bg-white border border-[#DCE1E5] rounded-[4px] shadow-sm overflow-hidden`}
      >
        {/* Formal KKP Header Band */}
        <div className="bg-[#2B4358] text-white px-6 py-5 border-b-[3px] border-[#2196A6]">
          <div className="flex items-center gap-3">
            <SiparLogo size="md" light />
            <div className="min-w-0">
              <h1 className="text-lg font-bold text-white leading-tight tracking-tight">
                ARSIP MANIS
              </h1>
              <p className="text-xs text-[#DCE1E5] leading-snug">
                Manajemen Arsip Indramayu Sinergis
              </p>
            </div>
          </div>
          <div className="mt-3 pt-2.5 border-t border-white/15 text-[11px] font-bold text-white/90 uppercase tracking-wide">
            {displayOfficeName}
          </div>
        </div>

        {/* Clean Form Body */}
        <div className="p-6 bg-white">
          {loadingStatus ? (
            <div className="py-10 text-center text-xs text-[#5F6F7F]">
              Memeriksa sistem...
            </div>
          ) : needsAdminSetup ? (
            <>
              <h2 className="text-sm font-bold text-[#2B4358] mb-4 pb-2 border-b border-[#DCE1E5]">
                Aktivasi Akun Admin Utama
              </h2>

              {error && (
                <div className="mb-4 p-2.5 rounded-[4px] border border-[#F2C6C4] bg-[#FBEAE9] text-xs text-[#A62828] font-medium">
                  {error}
                </div>
              )}

              <form onSubmit={handleBootstrapAdmin} className="space-y-3 text-xs">
                <div>
                  <label className="block font-bold text-[#344454] mb-1">
                    Nama Lengkap
                  </label>
                  <input
                    type="text"
                    required
                    value={adminForm.fullName}
                    onChange={(e) =>
                      setAdminForm({ ...adminForm, fullName: e.target.value })
                    }
                    placeholder="Nama Lengkap & Gelar"
                    className="sipar-input"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">NIP</label>
                    <input
                      type="text"
                      required
                      value={adminForm.nip}
                      onChange={(e) => setAdminForm({ ...adminForm, nip: e.target.value })}
                      placeholder="198001012005011001"
                      className="sipar-input tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">
                      Username
                    </label>
                    <input
                      type="text"
                      required
                      value={adminForm.username}
                      onChange={(e) =>
                        setAdminForm({ ...adminForm, username: e.target.value })
                      }
                      placeholder="admin_arsip"
                      className="sipar-input"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">Jabatan</label>
                    <input
                      type="text"
                      required
                      value={adminForm.jabatan}
                      onChange={(e) =>
                        setAdminForm({ ...adminForm, jabatan: e.target.value })
                      }
                      className="sipar-input"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">
                      Unit Kerja
                    </label>
                    <input
                      type="text"
                      required
                      value={adminForm.unitKerja}
                      onChange={(e) =>
                        setAdminForm({ ...adminForm, unitKerja: e.target.value })
                      }
                      className="sipar-input"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">
                      Kata Sandi
                    </label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={adminForm.password}
                      onChange={(e) =>
                        setAdminForm({ ...adminForm, password: e.target.value })
                      }
                      className="sipar-input"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">
                      Konfirmasi
                    </label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={adminForm.confirmPassword}
                      onChange={(e) =>
                        setAdminForm({ ...adminForm, confirmPassword: e.target.value })
                      }
                      className="sipar-input"
                    />
                  </div>
                </div>

                <PrimaryButton
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2 mt-2"
                >
                  {submitting ? 'Menyimpan...' : 'Aktifkan Admin'}
                </PrimaryButton>
              </form>
            </>
          ) : (
            <form onSubmit={handleLogin} className="space-y-4">
              {error && (
                <div className="p-2.5 rounded-[4px] border border-[#F2C6C4] bg-[#FBEAE9] text-xs text-[#A62828] font-medium">
                  {error}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-[#344454] mb-1">
                  Username / NIP
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="Masukkan username atau NIP"
                  className="sipar-input"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#344454] mb-1">
                  Kata Sandi
                </label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Masukkan kata sandi"
                  className="sipar-input"
                />
              </div>

              <div className="pt-1">
                <PrimaryButton
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2"
                >
                  <LogIn className="w-4 h-4" />
                  {submitting ? 'Memverifikasi...' : 'Masuk'}
                </PrimaryButton>
              </div>
            </form>
          )}
        </div>
      </div>

      <p className="mt-4 text-[11px] text-[#5F6F7F] text-center">
        ARSIP MANIS · Manajemen Arsip Indramayu Sinergis
      </p>
    </div>
  );
}
