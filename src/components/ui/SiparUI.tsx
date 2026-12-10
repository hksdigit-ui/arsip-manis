import React from 'react';
import { ArrowRight, type LucideIcon } from 'lucide-react';

export interface OfficeIdentity {
  officeName: string;
  ministryName: string;
  officeAddress?: string;
}

export function SiparLogo({
  size = 'md',
  light = false,
}: {
  size?: 'sm' | 'md' | 'lg';
  light?: boolean;
}) {
  const dim = size === 'sm' ? 'w-7 h-7' : size === 'lg' ? 'w-10 h-10' : 'w-8 h-8';
  return (
    <div
      className={`${dim} rounded-[4px] flex items-center justify-center shrink-0 transition-colors ${
        light
          ? 'bg-[#2196A6] border border-white/20 text-white'
          : 'bg-[#2196A6] text-white'
      }`}
    >
      <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" aria-hidden="true">
        <path
          d="M5 4.5H14L19 9.5V19.5H5V4.5Z"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinejoin="round"
        />
        <path
          d="M14 4.5V9.5H19"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinejoin="round"
        />
        <path
          d="M8.5 13H15.5M8.5 16H13.5"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
      </svg>
    </div>
  );
}

export type HeroStatVariant = 'deep-teal' | 'teal-accent' | 'ocean-teal' | 'dark-navy';

const HERO_VARIANTS: Record<
  HeroStatVariant,
  { iconBox: string; topBar: string; accentText: string }
> = {
  'deep-teal': {
    iconBox: 'bg-[#E9F6F8] text-[#2196A6] border border-[#C6E5EA]',
    topBar: 'bg-[#2196A6]',
    accentText: 'text-[#2196A6]',
  },
  'teal-accent': {
    iconBox: 'bg-[#EBF3F9] text-[#337FAE] border border-[#C9DFEE]',
    topBar: 'bg-[#337FAE]',
    accentText: 'text-[#337FAE]',
  },
  'ocean-teal': {
    iconBox: 'bg-[#E9F6F8] text-[#2196A6] border border-[#C6E5EA]',
    topBar: 'bg-[#2196A6]',
    accentText: 'text-[#2196A6]',
  },
  'dark-navy': {
    iconBox: 'bg-[#EDF1F4] text-[#2B4358] border border-[#CFD7DF]',
    topBar: 'bg-[#2B4358]',
    accentText: 'text-[#2B4358]',
  },
};

export function HeroStatCard({
  label,
  value,
  sub,
  icon: Icon,
  variant = 'deep-teal',
  onClick,
}: {
  label: string;
  value: number | string;
  sub: string;
  icon: LucideIcon;
  variant?: HeroStatVariant;
  onClick?: () => void;
}) {
  const style = HERO_VARIANTS[variant];
  const Comp = onClick ? 'button' : 'div';
  return (
    <Comp
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`sipar-hero-stat overflow-hidden flex flex-col justify-between text-left w-full ${
        onClick ? 'cursor-pointer' : ''
      }`}
    >
      <div className={`h-[3px] w-full ${style.topBar}`} />
      <div className="p-4 flex flex-col justify-between flex-1">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-bold text-[#5F6F7F] truncate">{label}</p>
            <div className="text-2xl font-bold text-[#2B4358] tabular-nums tracking-tight mt-1">
              {value}
            </div>
          </div>
          <div
            className={`w-9 h-9 rounded-[4px] flex items-center justify-center shrink-0 ${style.iconBox}`}
          >
            <Icon className="w-4 h-4" />
          </div>
        </div>

        <div className="mt-3 pt-2.5 border-t border-[#ECEFF2] flex items-center justify-between gap-2 text-xs text-[#5F6F7F]">
          <span className="truncate">{sub}</span>
          <ArrowRight className={`w-3.5 h-3.5 shrink-0 ${style.accentText}`} />
        </div>
      </div>
    </Comp>
  );
}

export type StatCardTone =
  | 'soft-aqua'
  | 'soft-teal'
  | 'soft-mint'
  | 'soft-yellow'
  | 'soft-green'
  | 'soft-red'
  | 'soft-navy'
  | 'neutral';

const TONE_STYLES: Record<
  StatCardTone,
  { iconCircle: string; accent: string }
> = {
  'soft-aqua': {
    iconCircle: 'bg-[#E9F6F8] text-[#2196A6] border border-[#C6E5EA]',
    accent: 'text-[#2196A6]',
  },
  'soft-teal': {
    iconCircle: 'bg-[#EBF3F9] text-[#337FAE] border border-[#C9DFEE]',
    accent: 'text-[#337FAE]',
  },
  'soft-mint': {
    iconCircle: 'bg-[#E9F5EE] text-[#1E6B43] border border-[#C2E3D0]',
    accent: 'text-[#1E6B43]',
  },
  'soft-yellow': {
    iconCircle: 'bg-[#FEF6DC] text-[#8A5A00] border border-[#F2DC96]',
    accent: 'text-[#8A5A00]',
  },
  'soft-green': {
    iconCircle: 'bg-[#E9F5EE] text-[#1E6B43] border border-[#C2E3D0]',
    accent: 'text-[#1E6B43]',
  },
  'soft-red': {
    iconCircle: 'bg-[#FBEAE9] text-[#A62828] border border-[#F2C6C4]',
    accent: 'text-[#A62828]',
  },
  'soft-navy': {
    iconCircle: 'bg-[#EDF1F4] text-[#2B4358] border border-[#CFD7DF]',
    accent: 'text-[#2B4358]',
  },
  neutral: {
    iconCircle: 'bg-[#F5F6F7] text-[#344454] border border-[#DCE1E5]',
    accent: 'text-[#5F6F7F]',
  },
};

export function StatCard({
  label,
  value,
  sub,
  icon: Icon,
  tone = 'soft-aqua',
  onClick,
}: {
  label: string;
  value: number | string;
  sub: string;
  icon: LucideIcon;
  tone?: StatCardTone;
  onClick?: () => void;
}) {
  const styles = TONE_STYLES[tone];
  const Comp = onClick ? 'button' : 'div';
  return (
    <Comp
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`sipar-stat-card p-4 flex flex-col justify-between text-left w-full ${
        onClick ? 'cursor-pointer' : ''
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <span className="text-xs font-bold text-[#5F6F7F] block truncate">{label}</span>
          <div className="text-2xl font-bold text-[#2B4358] tabular-nums tracking-tight mt-1">
            {value}
          </div>
        </div>
        <div
          className={`w-9 h-9 rounded-[4px] flex items-center justify-center shrink-0 ${styles.iconCircle}`}
        >
          <Icon className="w-4 h-4" />
        </div>
      </div>

      <div className="mt-3 pt-2 border-t border-[#ECEFF2] flex items-center justify-between gap-2 text-xs text-[#5F6F7F]">
        <span className="truncate">{sub}</span>
        <ArrowRight className={`w-3.5 h-3.5 shrink-0 ${styles.accent}`} />
      </div>
    </Comp>
  );
}

export function PrimaryButton({
  children,
  className = '',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...props}
      className={`px-3.5 py-1.5 rounded-[4px] bg-[#2196A6] text-white text-xs font-bold hover:bg-[#1B7D8B] transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed ${className}`}
    >
      {children}
    </button>
  );
}

export function SecondaryButton({
  children,
  className = '',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...props}
      className={`px-3 py-1.5 rounded-[4px] bg-[#EEF5F9] text-[#2B4358] border border-[#C3D8E6] text-xs font-bold hover:bg-[#DFECF4] transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed ${className}`}
    >
      {children}
    </button>
  );
}

export function OutlineButton({
  children,
  className = '',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...props}
      className={`px-3 py-1.5 rounded-[4px] bg-white text-[#344454] border border-[#DCE1E5] text-xs font-bold hover:bg-[#F5F6F7] transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed ${className}`}
    >
      {children}
    </button>
  );
}

export function getUserInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'AM';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function UserAvatar({
  fullName,
  photoUrl,
  className = 'w-9 h-9 text-xs bg-[#354F67] text-white',
}: {
  fullName: string;
  photoUrl?: string | null;
  className?: string;
}) {
  if (photoUrl) {
    return (
      <img
        src={photoUrl}
        alt={fullName}
        referrerPolicy="no-referrer"
        className={`rounded-[4px] object-cover shrink-0 ${className}`}
      />
    );
  }
  return (
    <div
      className={`rounded-[4px] font-bold flex items-center justify-center shrink-0 ${className}`}
    >
      {getUserInitials(fullName)}
    </div>
  );
}

export async function processProfilePhotoFile(file: File): Promise<string> {
  const allowed = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
  if (!allowed.includes(file.type)) {
    throw new Error('Format foto harus JPG, PNG, atau WebP.');
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error('Ukuran file foto maksimal 5 MB.');
  }

  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca file foto.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('File gambar tidak valid.'));
      img.onload = () => {
        const size = 320;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Browser tidak mendukung pemrosesan gambar.'));
          return;
        }
        const minSide = Math.min(img.width, img.height);
        const sx = (img.width - minSide) / 2;
        const sy = (img.height - minSide) / 2;
        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
        resolve(dataUrl);
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}
