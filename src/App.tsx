import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Archive,
  ArrowRight,
  BarChart3,
  Bell,
  BellRing,
  Check,
  ChevronDown,
  ChevronRight,
  FilePlus2,
  FileText,
  LayoutDashboard,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  X,
} from 'lucide-react';
import { AdminSystemView } from './components/AdminSystemView.tsx';
import { ArchivesView } from './components/ArchivesView.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { LoanBuilderModal } from './components/LoanBuilderModal.tsx';
import { LoansView } from './components/LoansView.tsx';
import { LoginView } from './components/LoginView.tsx';
import { ProfileView } from './components/ProfileView.tsx';
import { ReportsView } from './components/ReportsView.tsx';
import { ReturnsView } from './components/ReturnsView.tsx';
import {
  formatDateTimeId,
  RoleLabel,
  ToastContainer,
  ToastMessage,
} from './components/StatusText.tsx';
import {
  PrimaryButton,
  SiparLogo,
  UserAvatar,
  type OfficeIdentity,
} from './components/ui/SiparUI.tsx';
import { UsersAdminView } from './components/UsersAdminView.tsx';
import {
  API_BASE_URL,
  apiFetch,
  forceRefreshAccessToken,
  getAccessToken,
  getRefreshToken,
  setOnUnauthorized,
  setSessionTokens,
} from './lib/api.ts';
import type {
  ArchiveItem,
  AuthUser,
  DashboardStats,
  LoanRequest,
  NotificationItem,
} from './types/sipar.ts';

function getVerifyTokenFromUrl(): string | null {
  const m = window.location.pathname.match(/^\/verify\/([^/]+)$/);
  return m ? decodeURIComponent(m[1]) : null;
}

interface SidebarSubItem {
  id: string;
  label: string;
  tab: string;
  filter?: string;
  category?: string;
  visible: boolean;
}

interface SidebarGroup {
  id: string;
  label: string;
  icon: typeof LayoutDashboard;
  tab?: string;
  visible: boolean;
  children?: SidebarSubItem[];
}

export default function App() {
  const [verifyToken, setVerifyToken] = useState<string | null>(() =>
    getVerifyTokenFromUrl()
  );
  const [user, setUser] = useState<AuthUser | null>(null);
  const [activeTab, setActiveTab] = useState('dashboard');
  const [loanFilter, setLoanFilter] = useState('ALL');
  const [archiveCategoryFilter, setArchiveCategoryFilter] = useState('ALL');
  const [selectedLoanId, setSelectedLoanId] = useState<string | null>(null);

  const [officeIdentity, setOfficeIdentity] = useState<OfficeIdentity>({
    officeName: 'KANTOR PERTANAHAN KABUPATEN INDRAMAYU',
    ministryName: 'Manajemen Arsip Indramayu Sinergis',
    officeAddress: '',
  });

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});

  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);

  // Loan Builder Modal state
  const [loanModalOpen, setLoanModalOpen] = useState(false);
  const [borrowInitialArchive, setBorrowInitialArchive] = useState<ArchiveItem | null>(
    null
  );
  const [editingDraft, setEditingDraft] = useState<LoanRequest | null>(null);
  const [refreshSignal, setRefreshSignal] = useState(0);

  // Toasts
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const seenRealtimeIdsRef = useRef<Set<string>>(new Set());

  const notify = useCallback(
    (type: 'success' | 'error' | 'info', text: string) => {
      const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev, { id, type, text }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 5000);
    },
    []
  );

  const loadOfficeIdentity = useCallback(async () => {
    try {
      const res = await apiFetch<{ officeIdentity?: OfficeIdentity }>(
        '/api/auth/bootstrap-status'
      );
      if (res.officeIdentity) {
        setOfficeIdentity(res.officeIdentity);
      }
    } catch {
      // ignore if offline during initial paint
    }
  }, []);

  useEffect(() => {
    loadOfficeIdentity();
  }, [loadOfficeIdentity]);

  useEffect(() => {
    setOnUnauthorized(() => {
      setUser(null);
      setSessionTokens(null, null);
      notify('error', 'Sesi Anda telah berakhir. Silakan masuk kembali.');
    });
  }, [notify]);

  const fetchDashboardAndNotifs = useCallback(async () => {
    if (!user) return;
    setStatsLoading(true);
    try {
      const [sRes, nRes] = await Promise.all([
        apiFetch<DashboardStats>('/api/dashboard/stats'),
        apiFetch<{ notifications: NotificationItem[] }>('/api/dashboard/notifications'),
      ]);
      setStats(sRes);
      setNotifications(nRes.notifications);
      for (const item of nRes.notifications) {
        seenRealtimeIdsRef.current.add(item.id);
      }
    } catch {
      // ignore background error
    } finally {
      setStatsLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      fetchDashboardAndNotifs();
    }
  }, [user, activeTab, refreshSignal, fetchDashboardAndNotifs]);

  // Real-time WebSocket stream for live borrow & return notifications (with polling fallback on serverless hosts)
  const userId = user?.id ?? null;
  useEffect(() => {
    if (!userId) return;

    let disposed = false;
    let activeSocket: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let pollTimer: number | null = null;
    let reconnectAttempt = 0;
    let hasConnectedOnce = false;

    const startPollingFallback = () => {
      if (pollTimer !== null || disposed) return;
      pollTimer = window.setInterval(() => {
        if (!disposed) {
          fetchDashboardAndNotifs();
        }
      }, 20000);
    };

    const connectWebSocket = async () => {
      if (disposed) return;

      let token = getAccessToken();
      if (!token || reconnectAttempt > 0) {
        token = (await forceRefreshAccessToken()) || token;
      }
      if (!token || disposed) return;

      const wsBase = API_BASE_URL
        ? API_BASE_URL.replace(/^http/i, 'ws')
        : `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}`;
      const wsUrl = `${wsBase}/ws/notifications?token=${encodeURIComponent(token)}`;
      const ws = new WebSocket(wsUrl);
      activeSocket = ws;

      ws.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data);
          if (payload?.type === 'connected') {
            reconnectAttempt = 0;
            if (pollTimer !== null) {
              window.clearInterval(pollTimer);
              pollTimer = null;
            }
            if (hasConnectedOnce) {
              fetchDashboardAndNotifs();
              setRefreshSignal((s) => s + 1);
            }
            hasConnectedOnce = true;
            return;
          }

          if (payload?.type === 'notification:new' && payload.notification) {
            const incoming = payload.notification as NotificationItem;
            const alreadySeen = seenRealtimeIdsRef.current.has(incoming.id);
            seenRealtimeIdsRef.current.add(incoming.id);

            setNotifications((prev) => {
              if (prev.some((n) => n.id === incoming.id)) return prev;
              return [incoming, ...prev].slice(0, 30);
            });

            if (!alreadySeen) {
              const toastKind: 'success' | 'error' | 'info' =
                incoming.type === 'SUCCESS'
                  ? 'success'
                  : incoming.type === 'WARNING' || incoming.type === 'ERROR'
                    ? 'error'
                    : 'info';
              notify(toastKind, `${incoming.title}: ${incoming.message}`);
            }

            fetchDashboardAndNotifs();
            setRefreshSignal((s) => s + 1);
            return;
          }

          if (payload?.type === 'data:refresh') {
            fetchDashboardAndNotifs();
            setRefreshSignal((s) => s + 1);
          }
        } catch {
          // ignore malformed WS frames
        }
      };

      ws.onclose = () => {
        if (activeSocket === ws) {
          activeSocket = null;
        }
        if (disposed) return;
        reconnectAttempt += 1;
        // On serverless hosts (e.g., Netlify) WebSocket is unsupported; switch cleanly to polling after 3 failed attempts
        if (!hasConnectedOnce && reconnectAttempt >= 3) {
          startPollingFallback();
          return;
        }
        const delayMs = Math.min(15000, 1000 * Math.pow(2, reconnectAttempt - 1));
        reconnectTimer = window.setTimeout(() => {
          connectWebSocket();
        }, delayMs);
      };

      ws.onerror = () => {
        // onclose handles reconnect/fallback
      };
    };

    connectWebSocket();

    return () => {
      disposed = true;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
      }
      if (activeSocket) {
        activeSocket.close();
      }
    };
  }, [userId, fetchDashboardAndNotifs, notify]);

  async function handleLogout() {
    try {
      await apiFetch('/api/auth/logout', {
        method: 'POST',
        body: JSON.stringify({ refreshToken: getRefreshToken() }),
      });
    } catch {
      // ignore
    }
    seenRealtimeIdsRef.current.clear();
    setNotifications([]);
    setSessionTokens(null, null);
    setUser(null);
    setOpenGroups({});
    setActiveTab('dashboard');
  }

  async function markNotificationsRead() {
    try {
      await apiFetch('/api/dashboard/notifications/all/read', { method: 'PATCH' });
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
    } catch {
      // ignore
    }
  }

  async function markSingleNotificationRead(id: string) {
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, isRead: true } : n))
    );
    try {
      await apiFetch(`/api/dashboard/notifications/${encodeURIComponent(id)}/read`, {
        method: 'PATCH',
      });
    } catch {
      // ignore
    }
  }

  if (verifyToken || !user) {
    return (
      <>
        <LoginView
          verifyToken={verifyToken}
          officeIdentity={officeIdentity}
          onIdentityLoaded={setOfficeIdentity}
          onExitVerify={() => {
            window.history.pushState({}, '', '/');
            setVerifyToken(null);
          }}
          onLoginSuccess={(loggedInUser) => {
            setUser(loggedInUser);
            setOpenGroups({});
            setActiveTab('dashboard');
            loadOfficeIdentity();
          }}
        />
        <ToastContainer
          toasts={toasts}
          onDismiss={(id) => setToasts((p) => p.filter((t) => t.id !== id))}
        />
      </>
    );
  }

  const isOfficer =
    user.roleCode === 'ADMIN_KANTOR' || user.roleCode === 'PETUGAS_ARSIP';
  const isAdmin = user.roleCode === 'ADMIN_KANTOR';
  const unreadNotifications = notifications.filter((n) => !n.isRead);
  const unreadCount = unreadNotifications.length;

  function handleOpenNotification(n: NotificationItem) {
    if (!n.isRead) {
      markSingleNotificationRead(n.id);
    }
    setNotifOpen(false);
    if (n.relatedEntity === 'return_transactions') {
      setActiveTab(isOfficer ? 'returns' : 'loans');
      return;
    }
    if (
      n.relatedId &&
      (n.relatedEntity === 'loan_requests' ||
        n.relatedEntity === 'LOAN_REQUEST' ||
        n.relatedEntity === 'loan_request')
    ) {
      setSelectedLoanId(n.relatedId);
      setActiveTab('loans');
      return;
    }
    setActiveTab('loans');
  }

  const sidebarGroups: SidebarGroup[] = [
    {
      id: 'dashboard',
      label: 'Dashboard',
      icon: LayoutDashboard,
      tab: 'dashboard',
      visible: true,
    },
    isAdmin
      ? {
          id: 'grp-archives',
          label: 'Arsip Pertanahan',
          icon: Archive,
          visible: true,
          children: [
            {
              id: 'arch-all',
              label: 'Database Arsip',
              tab: 'archives',
              visible: true,
            },
            {
              id: 'arch-trash',
              label: 'Arsip Terhapus',
              tab: 'archives-trash',
              visible: isAdmin,
            },
          ],
        }
      : {
          id: 'archives',
          label: 'Arsip Pertanahan',
          icon: Archive,
          tab: 'archives',
          visible: true,
        },
    {
      id: 'grp-loans',
      label: 'Peminjaman Arsip',
      icon: FileText,
      visible: true,
      children: [
        {
          id: 'loan-all',
          label: 'Daftar Peminjaman',
          tab: 'loans',
          filter: 'ALL',
          visible: true,
        },
        {
          id: 'loan-new',
          label: 'Ajukan Peminjaman',
          tab: 'loan-new',
          visible: true,
        },
        {
          id: 'loan-returns',
          label: 'Pengembalian Arsip',
          tab: 'returns',
          visible: isOfficer,
        },
        {
          id: 'loan-trash',
          label: 'Log Peminjaman Terhapus',
          tab: 'loans-trash',
          visible: isAdmin,
        },
      ],
    },
    {
      id: 'grp-reports',
      label: 'Laporan & Audit',
      icon: BarChart3,
      visible: isOfficer,
      children: [
        {
          id: 'rep-main',
          label: 'Laporan & Statistik',
          tab: 'reports',
          visible: isOfficer,
        },
        {
          id: 'rep-audit',
          label: 'Audit Trail',
          tab: 'audit',
          visible: isAdmin,
        },
      ],
    },
    {
      id: 'grp-system',
      label: 'Pengaturan & Akun',
      icon: Settings,
      visible: true,
      children: [
        {
          id: 'sys-users',
          label: 'Manajemen Pengguna',
          tab: 'users',
          visible: isAdmin,
        },
        {
          id: 'sys-settings',
          label: 'Pengaturan & Backup',
          tab: 'settings',
          visible: isAdmin,
        },
        {
          id: 'sys-profile',
          label: 'Profil Akun',
          tab: 'profile',
          visible: true,
        },
      ],
    },
  ].filter((g) => g.visible);

  const TAB_TITLES: Record<string, string> = {
    dashboard: 'Dashboard',
    archives: isOfficer ? 'Database Arsip' : 'Katalog Arsip',
    'archives-trash': 'Arsip Terhapus',
    loans: 'Peminjaman Arsip',
    'loans-trash': 'Log Peminjaman Terhapus',
    returns: 'Pengembalian Arsip',
    reports: 'Laporan & Statistik',
    users: 'Manajemen Pengguna',
    audit: 'Audit Trail',
    settings: 'Pengaturan & Backup',
    profile: 'Profil Akun',
  };
  const activeTitle = TAB_TITLES[activeTab] || 'Dashboard';

  function handleNavigate(tab: string, filter?: string, category?: string) {
    if ((tab === 'archives-trash' || tab === 'loans-trash') && !isAdmin) {
      return;
    }
    if (tab === 'loan-new') {
      setBorrowInitialArchive(null);
      setEditingDraft(null);
      setLoanModalOpen(true);
      setMobileMenuOpen(false);
      return;
    }
    if (tab === 'archives') {
      setArchiveCategoryFilter(category || 'ALL');
    }
    if (tab === 'loans') {
      setLoanFilter(filter || 'ALL');
    } else if (filter) {
      setLoanFilter(filter);
    }
    setActiveTab(tab);
    setMobileMenuOpen(false);
  }

  function isSubItemActive(sub: SidebarSubItem): boolean {
    if (sub.tab !== activeTab) return false;
    if (sub.tab === 'archives') {
      return archiveCategoryFilter === (sub.category || 'ALL');
    }
    if (sub.tab === 'loans') {
      return loanFilter === (sub.filter || 'ALL');
    }
    return true;
  }

  function isGroupActive(grp: SidebarGroup): boolean {
    if (grp.tab && grp.tab === activeTab) return true;
    return Boolean(
      grp.children?.some((c) => c.visible && c.tab === activeTab)
    );
  }

  function toggleGroup(groupId: string) {
    if (sidebarCollapsed) {
      setSidebarCollapsed(false);
      setOpenGroups((prev) => ({ ...prev, [groupId]: true }));
      return;
    }
    setOpenGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  }

  function renderSidebarGroups(isMobile = false) {
    const collapsed = !isMobile && sidebarCollapsed;
    return sidebarGroups.map((grp) => {
      const Icon = grp.icon;
      const visibleChildren = (grp.children || []).filter((c) => c.visible);
      const hasChildren = visibleChildren.length > 0;
      const groupOpen = Boolean(openGroups[grp.id]);
      const groupActive = isGroupActive(grp);

      if (!hasChildren && grp.tab) {
        return (
          <button
            key={grp.id}
            type="button"
            title={collapsed ? grp.label : undefined}
            onClick={() => handleNavigate(grp.tab!)}
            className={`w-full flex items-center transition-colors text-[13px] rounded-[4px] cursor-pointer ${
              collapsed
                ? `justify-center py-2 px-2 ${
                    groupActive
                      ? 'bg-[#2196A6] text-white font-bold'
                      : 'text-white/90 hover:bg-[#354F67] hover:text-white'
                  }`
                : `gap-2.5 py-2 px-3 ${
                    groupActive
                      ? 'bg-[#2196A6] text-white font-bold'
                      : 'text-white/90 font-normal hover:bg-[#354F67] hover:text-white'
                  }`
            }`}
          >
            <Icon className="w-4 h-4 shrink-0" />
            {!collapsed && <span className="truncate text-left">{grp.label}</span>}
          </button>
        );
      }

      return (
        <div key={grp.id} className="space-y-0.5">
          <button
            type="button"
            title={collapsed ? grp.label : undefined}
            onClick={() => toggleGroup(grp.id)}
            className={`w-full flex items-center transition-colors text-[13px] rounded-[4px] cursor-pointer ${
              collapsed
                ? `justify-center py-2 px-2 ${
                    groupActive
                      ? 'bg-[#354F67] text-white font-bold'
                      : 'text-white/90 hover:bg-[#354F67] hover:text-white'
                  }`
                : `justify-between gap-2 py-2 px-3 ${
                    groupActive
                      ? 'bg-[#354F67] text-white font-bold'
                      : 'text-white/90 font-normal hover:bg-[#354F67] hover:text-white'
                  }`
            }`}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <Icon className="w-4 h-4 shrink-0" />
              {!collapsed && <span className="truncate text-left">{grp.label}</span>}
            </span>
            {!collapsed &&
              (groupOpen ? (
                <ChevronDown className="w-3.5 h-3.5 text-white/75 shrink-0" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-white/75 shrink-0" />
              ))}
          </button>

          {!collapsed && groupOpen && (
            <div className="ml-3 pl-2.5 border-l border-white/20 space-y-0.5 py-0.5">
              {visibleChildren.map((sub) => {
                const subActive = isSubItemActive(sub);
                return (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() =>
                      handleNavigate(sub.tab, sub.filter, sub.category)
                    }
                    className={`w-full flex items-center gap-2 py-1.5 px-2.5 text-xs rounded-[4px] transition-colors cursor-pointer ${
                      subActive
                        ? 'bg-[#2196A6] text-white font-bold'
                        : 'text-white/80 hover:text-white hover:bg-[#354F67]'
                    }`}
                  >
                    <span className="truncate text-left">{sub.label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      );
    });
  }

  return (
    <div className="min-h-screen bg-[#F5F6F7] text-[#344454] flex">
      {/* Desktop Vertical Sidebar (KKP ATR/BPN Dark Steel Blue #2B4358) */}
      <aside
        className={`hidden lg:flex lg:flex-col shrink-0 bg-[#2B4358] text-white border-r border-[#1F3344] transition-all duration-200 no-print sticky top-0 h-screen ${
          sidebarCollapsed ? 'w-[62px]' : 'w-[230px]'
        }`}
      >
        {/* Top Brand Bar */}
        <div className="h-12 px-3 flex items-center justify-between border-b border-white/12 bg-[#253A4D]">
          {!sidebarCollapsed && (
            <div className="flex items-center gap-2 min-w-0">
              <SiparLogo size="sm" light />
              <div className="min-w-0">
                <div className="text-xs font-bold text-white leading-tight tracking-wide truncate">
                  ARSIP MANIS
                </div>
                <div className="text-[10px] text-[#B8CAD9] leading-tight truncate">
                  Indramayu Sinergis
                </div>
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            title={sidebarCollapsed ? 'Perluas Sidebar' : 'Ciutkan Sidebar'}
            className="p-1.5 rounded-[4px] text-white/80 hover:text-white hover:bg-[#354F67] transition-colors cursor-pointer mx-auto lg:mx-0"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="w-4 h-4" />
            ) : (
              <PanelLeftClose className="w-4 h-4" />
            )}
          </button>
        </div>

        {/* User Identity Box */}
        <div className="px-3 py-3 border-b border-white/12 bg-[#2B4358]">
          {sidebarCollapsed ? (
            <button
              type="button"
              onClick={() => handleNavigate('profile')}
              title={user.fullName}
              className="w-full flex justify-center cursor-pointer"
            >
              <UserAvatar
                fullName={user.fullName}
                photoUrl={user.photoUrl}
                className="w-8 h-8 bg-[#354F67] text-white text-xs border border-white/20"
              />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => handleNavigate('profile')}
              className="w-full flex items-center gap-2.5 text-left hover:bg-[#354F67] p-1.5 -m-1.5 rounded-[4px] transition-colors cursor-pointer"
            >
              <UserAvatar
                fullName={user.fullName}
                photoUrl={user.photoUrl}
                className="w-9 h-9 bg-[#354F67] text-white text-xs border border-white/20"
              />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-bold text-white truncate">
                  {user.fullName}
                </div>
                <div className="text-[11px] text-[#B8CAD9] truncate">
                  <RoleLabel roleCode={user.roleCode} />
                </div>
              </div>
            </button>
          )}
        </div>

        {/* Scrollable Nested Navigation */}
        <nav className="flex-1 px-2.5 py-3 overflow-y-auto space-y-1">
          {renderSidebarGroups(false)}
        </nav>

        {/* Bottom Logout */}
        <div className="p-2.5 border-t border-white/12 bg-[#253A4D]">
          <button
            type="button"
            title={sidebarCollapsed ? 'Keluar' : undefined}
            onClick={handleLogout}
            className="w-full py-1.5 px-2.5 rounded-[4px] bg-[#354F67] border border-white/15 text-white hover:bg-[#2196A6] flex items-center justify-center gap-1.5 text-xs font-bold transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            {!sidebarCollapsed && <span>Keluar</span>}
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div
            className="fixed inset-0 bg-[#2B4358]/50"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-64 max-w-[85vw] bg-[#2B4358] text-white h-full flex flex-col z-10 shadow-xl">
            <div className="px-4 py-3 bg-[#253A4D] border-b border-white/12 flex items-center justify-between">
              <div className="flex items-center gap-2 min-w-0">
                <SiparLogo size="sm" light />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-white truncate">ARSIP MANIS</div>
                  <div className="text-[10px] text-[#B8CAD9] truncate">
                    Manajemen Arsip Indramayu Sinergis
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1 rounded-[4px] text-white/80 hover:text-white hover:bg-[#354F67]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-4 py-3 border-b border-white/12 flex items-center gap-2.5">
              <UserAvatar
                fullName={user.fullName}
                photoUrl={user.photoUrl}
                className="w-9 h-9 bg-[#354F67] text-white text-xs border border-white/20"
              />
              <div className="min-w-0">
                <div className="font-bold text-xs text-white truncate">
                  {user.fullName}
                </div>
                <div className="text-[11px] text-[#B8CAD9]">
                  <RoleLabel roleCode={user.roleCode} />
                </div>
              </div>
            </div>

            <nav className="flex-1 px-2.5 py-3 space-y-1 overflow-y-auto">
              {renderSidebarGroups(true)}
            </nav>

            <div className="p-3 border-t border-white/12 bg-[#253A4D]">
              <button
                type="button"
                onClick={handleLogout}
                className="w-full py-2 px-3 rounded-[4px] bg-[#354F67] border border-white/15 text-xs font-bold text-white hover:bg-[#2196A6] flex items-center justify-center gap-1.5"
              >
                <LogOut className="w-3.5 h-3.5" />
                Keluar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Right Workspace Column */}
      <div className="flex-1 flex flex-col min-w-0 min-h-screen">
        {/* Thin Horizontal Topbar */}
        <header className="sticky top-0 z-20 h-12 bg-white border-b border-[#DCE1E5] px-4 sm:px-5 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 rounded-[4px] border border-[#DCE1E5] bg-white text-[#344454] hover:bg-[#F5F6F7]"
              aria-label="Buka menu navigasi"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 text-xs min-w-0">
              <span className="font-bold text-[#2196A6] whitespace-nowrap hidden sm:inline">
                ARSIP MANIS
              </span>
              <span className="text-[#DCE1E5] hidden sm:inline">/</span>
              <h1 className="text-sm font-bold text-[#2B4358] truncate">
                {activeTitle}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <PrimaryButton
              type="button"
              onClick={() => handleNavigate('loan-new')}
              className="hidden sm:inline-flex"
            >
              <FilePlus2 className="w-3.5 h-3.5" />
              Ajukan Peminjaman
            </PrimaryButton>

            {/* Notifications Popover */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((prev) => !prev)}
                className="p-1.5 rounded-[4px] border border-[#DCE1E5] bg-white text-[#344454] hover:bg-[#F5F6F7] transition-colors relative cursor-pointer"
                aria-label="Notifikasi"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 px-1.5 py-0.5 text-[10px] tabular-nums font-bold bg-[#2196A6] text-white rounded-[3px] leading-none">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-1.5 w-80 bg-white border border-[#DCE1E5] rounded-[4px] shadow-lg z-40 overflow-hidden">
                  <div className="px-3.5 py-2.5 border-b border-[#DCE1E5] flex items-center justify-between bg-[#F5F6F7]">
                    <span className="text-xs font-bold text-[#2B4358]">
                      Notifikasi {unreadCount > 0 ? `(${unreadCount} baru)` : ''}
                    </span>
                    <div className="flex items-center gap-3">
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={markNotificationsRead}
                          className="text-xs font-bold text-[#2196A6] hover:text-[#2B4358] cursor-pointer"
                        >
                          Tandai Dibaca
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setNotifOpen(false)}
                        className="text-xs font-bold text-[#5F6F7F] hover:text-[#2B4358] cursor-pointer"
                      >
                        Tutup
                      </button>
                    </div>
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-[#DCE1E5]">
                    {notifications.length === 0 ? (
                      <div className="p-5 text-center text-xs text-[#5F6F7F]">
                        Belum ada notifikasi.
                      </div>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => handleOpenNotification(n)}
                          className={`w-full text-left p-3 text-xs hover:bg-[#F5F6F7] transition-colors cursor-pointer ${
                            !n.isRead ? 'bg-[#F0F8FA]' : 'bg-white'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-[#2B4358]">{n.title}</span>
                            {!n.isRead && (
                              <span className="text-[10px] font-bold text-[#2196A6] shrink-0">
                                Baru
                              </span>
                            )}
                          </div>
                          <div className="text-[#344454] mt-0.5 leading-snug">
                            {n.message}
                          </div>
                          <div className="text-[10px] tabular-nums text-[#5F6F7F] mt-1">
                            {formatDateTimeId(n.createdAt)}
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* User Profile Trigger */}
            <button
              type="button"
              onClick={() => handleNavigate('profile')}
              className="hidden md:flex items-center gap-2 pl-1.5 pr-2.5 py-1 rounded-[4px] border border-[#DCE1E5] bg-white hover:bg-[#F5F6F7] transition-colors cursor-pointer"
              title="Profil Akun"
            >
              <UserAvatar
                fullName={user.fullName}
                photoUrl={user.photoUrl}
                className="w-6 h-6 bg-[#2B4358] text-white text-[10px]"
              />
              <div className="text-left leading-tight max-w-[140px]">
                <div className="text-xs font-bold text-[#2B4358] truncate">
                  {user.fullName}
                </div>
              </div>
            </button>
          </div>
        </header>

        {/* Main Workspace Content */}
        <main className="flex-1 p-4 sm:p-5 min-w-0 space-y-4">
          {/* Automatic Live Borrow / Return Notifications on Main Screen */}
          {unreadNotifications.length > 0 && (
            <section
              aria-live="polite"
              className="sipar-card overflow-hidden no-print"
            >
              <div className="px-4 py-2.5 bg-[#F5F6F7] border-b border-[#DCE1E5] flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-7 h-7 rounded-[4px] bg-[#2196A6] text-white flex items-center justify-center shrink-0">
                    <BellRing className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 className="text-xs font-bold text-[#2B4358]">
                      Notifikasi Masuk ({unreadNotifications.length} belum dibaca)
                    </h2>
                    <p className="text-[11px] text-[#5F6F7F]">
                      Pembaruan peminjaman dan pengembalian arsip terbaru
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={markNotificationsRead}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[4px] border border-[#DCE1E5] bg-white text-xs font-bold text-[#2196A6] hover:bg-[#F5F6F7] transition-colors cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  Tandai Semua Dibaca
                </button>
              </div>

              <div className="divide-y divide-[#DCE1E5] bg-white">
                {unreadNotifications.slice(0, 3).map((n) => (
                  <div
                    key={n.id}
                    className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#F5F6F7] transition-colors"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] font-bold uppercase text-[#2196A6]">
                          {n.relatedEntity === 'return_transactions'
                            ? 'Pengembalian'
                            : 'Peminjaman'}
                        </span>
                        <span className="text-xs font-bold text-[#2B4358]">
                          {n.title}
                        </span>
                        <span className="text-[11px] tabular-nums text-[#5F6F7F]">
                          · {formatDateTimeId(n.createdAt)}
                        </span>
                      </div>
                      <p className="text-xs text-[#344454] mt-0.5 leading-snug">
                        {n.message}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleOpenNotification(n)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[4px] bg-[#2196A6] text-white text-xs font-bold hover:bg-[#1B7D8B] transition-colors cursor-pointer"
                      >
                        <span>Buka</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => markSingleNotificationRead(n.id)}
                        title="Tandai sudah dibaca"
                        className="p-1.5 rounded-[4px] border border-[#DCE1E5] bg-white text-[#5F6F7F] hover:text-[#2B4358] hover:bg-[#F5F6F7] transition-colors cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {unreadNotifications.length > 3 && (
                <div className="px-4 py-2 bg-[#F5F6F7] border-t border-[#DCE1E5] flex items-center justify-between text-xs text-[#5F6F7F]">
                  <span>
                    +{unreadNotifications.length - 3} notifikasi belum dibaca lainnya
                  </span>
                  <button
                    type="button"
                    onClick={() => setNotifOpen(true)}
                    className="font-bold text-[#2196A6] hover:text-[#2B4358] cursor-pointer"
                  >
                    Lihat Semua
                  </button>
                </div>
              )}
            </section>
          )}

          {activeTab === 'dashboard' && (
            <DashboardView
              user={user}
              stats={stats}
              loading={statsLoading}
              notifications={notifications}
              officeName={officeIdentity.officeName}
              onNavigate={handleNavigate}
              onOpenLoanDetail={(id) => {
                setSelectedLoanId(id);
                setActiveTab('loans');
              }}
              onOpenNotification={handleOpenNotification}
            />
          )}

          {(activeTab === 'archives' || (activeTab === 'archives-trash' && isAdmin)) && (
            <ArchivesView
              user={user}
              initialCategoryFilter={archiveCategoryFilter}
              initialViewMode={activeTab === 'archives-trash' && isAdmin ? 'trash' : 'active'}
              onViewModeChange={(mode) => {
                if (!isAdmin) return;
                setActiveTab(mode === 'trash' ? 'archives-trash' : 'archives');
              }}
              onNotify={notify}
              onBorrowArchive={(archive) => {
                setBorrowInitialArchive(archive);
                setEditingDraft(null);
                setLoanModalOpen(true);
              }}
              refreshSignal={refreshSignal}
            />
          )}

          {(activeTab === 'loans' || (activeTab === 'loans-trash' && isAdmin)) && (
            <LoansView
              user={user}
              initialFilter={loanFilter}
              initialViewMode={activeTab === 'loans-trash' && isAdmin ? 'trash' : 'active'}
              onViewModeChange={(mode) => {
                if (!isAdmin) return;
                setActiveTab(mode === 'trash' ? 'loans-trash' : 'loans');
              }}
              selectedLoanId={selectedLoanId}
              onClearSelectedLoan={() => setSelectedLoanId(null)}
              onOpenNewLoan={(draft) => {
                setBorrowInitialArchive(null);
                setEditingDraft(draft || null);
                setLoanModalOpen(true);
              }}
              onNotify={notify}
              refreshSignal={refreshSignal}
            />
          )}

          {activeTab === 'returns' && isOfficer && (
            <ReturnsView
              onNotify={notify}
              onRefreshDashboard={() => setRefreshSignal((s) => s + 1)}
              refreshSignal={refreshSignal}
            />
          )}

          {activeTab === 'reports' && isOfficer && (
            <ReportsView
              onNotify={notify}
              officeIdentity={officeIdentity}
            />
          )}

          {activeTab === 'users' && isAdmin && (
            <UsersAdminView currentUser={user} onNotify={notify} />
          )}

          {activeTab === 'audit' && isAdmin && (
            <AdminSystemView
              mode="audit"
              onNotify={notify}
              onIdentityUpdated={loadOfficeIdentity}
            />
          )}

          {activeTab === 'settings' && isAdmin && (
            <AdminSystemView
              mode="settings"
              onNotify={notify}
              onIdentityUpdated={loadOfficeIdentity}
            />
          )}

          {activeTab === 'profile' && (
            <ProfileView
              user={user}
              onUserUpdated={(u) => setUser(u)}
              onNotify={notify}
            />
          )}
        </main>

        <footer className="px-5 py-2.5 border-t border-[#DCE1E5] bg-white text-[11px] text-[#5F6F7F] flex flex-wrap items-center justify-between gap-2 no-print">
          <span>ARSIP MANIS — Manajemen Arsip Indramayu Sinergis</span>
          <span>
            {officeIdentity.officeName &&
            !officeIdentity.officeName.toUpperCase().includes('CIAMIS')
              ? officeIdentity.officeName
              : 'KANTOR PERTANAHAN KABUPATEN INDRAMAYU'}
          </span>
        </footer>
      </div>

      {/* Loan Builder Modal */}
      {loanModalOpen && (
        <LoanBuilderModal
          user={user}
          initialArchive={borrowInitialArchive}
          editingDraft={editingDraft}
          onClose={() => {
            setLoanModalOpen(false);
            setBorrowInitialArchive(null);
            setEditingDraft(null);
          }}
          onSuccess={(msg) => {
            notify('success', msg);
            setRefreshSignal((s) => s + 1);
            setActiveTab('loans');
          }}
          onError={(msg) => notify('error', msg)}
          onInfo={(msg) => notify('info', msg)}
        />
      )}

      <ToastContainer
        toasts={toasts}
        onDismiss={(id) => setToasts((p) => p.filter((t) => t.id !== id))}
      />
    </div>
  );
}
