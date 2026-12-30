import React, { useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import {
  CalendarCheck,
  CheckSquare,
  ChevronUp,
  CreditCard,
  Crown,
  History,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Send,
  User as UserIcon,
  Users,
  X,
} from 'lucide-react';
import { AccountView } from './components/AccountView';
import { AdminPaymentsView } from './components/AdminPaymentsView';
import { ChatBubble } from './components/ChatBubble';
import { CommunityView } from './components/CommunityView';
import { HistoryView } from './components/HistoryView';
import { LoginView } from './components/LoginView';
import { MsTodoView } from './components/MsTodoView';
import { NewHabitModal } from './components/NewHabitModal';
import { PlansView } from './components/PlansView';
import { TelegramView } from './components/TelegramView';
import { TodayView } from './components/TodayView';
import {
  apiFetch,
  auth,
  db,
  handleFirestoreError,
  OperationType,
} from './lib/firebase';
import { ensureUserInitialized } from './lib/firestoreData';
import type {
  AppConfigResponse,
  ChatFeedback,
  CommunityHabit,
  HabitEntry,
  NavSection,
  PaymentSubmission,
  TokenStateClient,
  UserHabit,
  UserProfile,
} from './types';

const LOGO_SRC = '/assets/aistudio/05_-_Logo_Mis_habitos_367b12d1.png';
const SIDEBAR_COLLAPSED_KEY = 'mis_habitos_sidebar_collapsed';

function formatResetDate(iso: string | undefined): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleString('es-MX', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [initializingUser, setInitializingUser] = useState(false);

  const [section, setSection] = useState<NavSection>('hoy');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [allHabits, setAllHabits] = useState<UserHabit[]>([]);
  const [entries, setEntries] = useState<HabitEntry[]>([]);
  const [communityHabits, setCommunityHabits] = useState<CommunityHabit[]>([]);
  const [payments, setPayments] = useState<PaymentSubmission[]>([]);
  const [feedbackList, setFeedbackList] = useState<ChatFeedback[]>([]);
  const [config, setConfig] = useState<AppConfigResponse | null>(null);
  const [tokenState, setTokenState] = useState<TokenStateClient | null>(null);

  const [newHabitModal, setNewHabitModal] = useState<{
    open: boolean;
    initialName?: string;
  }>({ open: false });

  const msSyncedOnceRef = useRef(false);
  const accountContainerRef = useRef<HTMLDivElement | null>(null);

  const toggleSidebarCollapsed = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  // Close upward account popover when clicking/tapping outside or pressing Escape
  useEffect(() => {
    if (!accountMenuOpen) return;
    const onPointerDownOutside = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (accountContainerRef.current && target && !accountContainerRef.current.contains(target)) {
        setAccountMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAccountMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDownOutside);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDownOutside);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [accountMenuOpen]);

  // 1. Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);
      if (!u) {
        setProfile(null);
        setAllHabits([]);
        setEntries([]);
        setCommunityHabits([]);
        setPayments([]);
        setFeedbackList([]);
        setConfig(null);
        setTokenState(null);
        setAccountMenuOpen(false);
        msSyncedOnceRef.current = false;
      }
    });
    return unsub;
  }, []);

  // 2. Initialize user doc + 12 Stephen Covey habits once & fetch server config
  const uid = user?.uid || '';
  useEffect(() => {
    if (!authReady || !user) return;
    let cancelled = false;
    setInitializingUser(true);

    (async () => {
      try {
        await ensureUserInitialized(user);
        const cfg = await apiFetch<AppConfigResponse>('/api/config');
        if (!cancelled && cfg.ok) {
          setConfig(cfg.data);
          if (cfg.data.tokenState) setTokenState(cfg.data.tokenState);
        }
      } catch (err) {
        console.error('Initialization error:', err);
      } finally {
        if (!cancelled) setInitializingUser(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [authReady, user]);

  // 3. Real-time Firestore listeners (instant sync with Telegram & MS To Do!)
  useEffect(() => {
    if (!authReady || !uid) return;

    const unsubProfile = onSnapshot(
      doc(db, 'users', uid),
      (snap) => {
        if (snap.exists()) {
          setProfile(snap.data() as UserProfile);
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, `users/${uid}`),
    );

    const unsubHabits = onSnapshot(
      query(
        collection(db, 'users', uid, 'habits'),
        where('userId', '==', uid),
        limit(100),
      ),
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as UserHabit)
          .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
        setAllHabits(list);
      },
      (err) =>
        handleFirestoreError(err, OperationType.LIST, `users/${uid}/habits`),
    );

    const unsubEntries = onSnapshot(
      query(
        collection(db, 'users', uid, 'entries'),
        where('userId', '==', uid),
        limit(500),
      ),
      (snap) => {
        setEntries(snap.docs.map((d) => d.data() as HabitEntry));
      },
      (err) =>
        handleFirestoreError(err, OperationType.LIST, `users/${uid}/entries`),
    );

    return () => {
      unsubProfile();
      unsubHabits();
      unsubEntries();
    };
  }, [authReady, uid]);

  // 3b. Instant server-authoritative token refresh whenever Firestore user token/plan fields change (e.g. Telegram!)
  const tokenSyncKey = profile
    ? `${profile.tokensDailyUsed}|${profile.tokensWeeklyUsed}|${profile.tokensDailyResetAt}|${profile.tokensWeeklyResetAt}|${profile.plan}|${profile.premiumUntil}`
    : '';
  useEffect(() => {
    if (!authReady || !uid || !tokenSyncKey) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch<{ tokenState?: TokenStateClient }>('/api/tokens');
        if (!cancelled && res.ok && res.data.tokenState) {
          setTokenState(res.data.tokenState);
        }
      } catch {
        // Non-fatal
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authReady, uid, tokenSyncKey]);

  // 4. Community habits listener
  const isAdmin = Boolean(config?.isAdmin);
  useEffect(() => {
    if (!authReady || !uid) return;
    const commQuery = isAdmin
      ? query(collection(db, 'communityHabits'), limit(150))
      : query(
          collection(db, 'communityHabits'),
          where('hidden', '==', false),
          limit(150),
        );

    const unsub = onSnapshot(
      commQuery,
      (snap) => {
        setCommunityHabits(snap.docs.map((d) => d.data() as CommunityHabit));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'communityHabits'),
    );
    return unsub;
  }, [authReady, uid, isAdmin]);

  // 5. Payments & Admin feedback listeners
  useEffect(() => {
    if (!authReady || !uid) return;
    const payQuery = isAdmin
      ? query(collection(db, 'payments'), limit(100))
      : query(collection(db, 'payments'), where('userId', '==', uid), limit(30));

    const unsubPay = onSnapshot(
      payQuery,
      (snap) => {
        setPayments(snap.docs.map((d) => d.data() as PaymentSubmission));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'payments'),
    );

    let unsubFb: (() => void) | undefined;
    if (isAdmin) {
      unsubFb = onSnapshot(
        query(collection(db, 'feedback'), limit(100)),
        (snap) => {
          setFeedbackList(snap.docs.map((d) => d.data() as ChatFeedback));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'feedback'),
      );
    }

    return () => {
      unsubPay();
      unsubFb?.();
    };
  }, [authReady, uid, isAdmin]);

  // 6. Auto-check Microsoft To Do changes once on app open if connected
  const msConnected = Boolean(profile?.msTodoConnected);
  useEffect(() => {
    if (!authReady || !uid || !msConnected || msSyncedOnceRef.current) return;
    msSyncedOnceRef.current = true;
    void apiFetch('/api/ms-todo/sync', { method: 'POST' });
  }, [authReady, uid, msConnected]);

  const activeHabits = useMemo(
    () => allHabits.filter((h) => h.active),
    [allHabits],
  );

  const pendingPaymentsCount = useMemo(
    () => payments.filter((p) => p.status === 'pending').length,
    [payments],
  );

  const myPayments = useMemo(
    () => payments.filter((p) => p.userId === uid),
    [payments, uid],
  );

  if (!authReady || (user && initializingUser && !profile)) {
    return (
      <div className="min-h-screen bg-[#7B3FA0] flex flex-col items-center justify-center gap-[20px] p-[20px]">
        <img
          src={LOGO_SRC}
          alt="Logo de Mis hábitos"
          referrerPolicy="no-referrer"
          className="w-[72px] h-[72px] rounded-[18px]"
        />
        <p className="text-[18px] font-bold text-[#FFFFFF]">Cargando Mis hábitos...</p>
      </div>
    );
  }

  if (!user) {
    return <LoginView />;
  }

  const displayName =
    profile?.displayName || user.displayName || user.email?.split('@')[0] || 'Usuario';
  const email = profile?.email || user.email || '';
  const photoURL = profile?.photoURL || user.photoURL || '';
  const currentPlanLabel =
    tokenState?.plan === 'premium' || isAdmin || profile?.plan === 'premium'
      ? 'Premium'
      : 'Gratis';

  // "Mi cuenta" removed from navItems — now accessed via bottom account menu
  const navItems: Array<{
    id: NavSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    alertCount?: number;
  }> = [
    { id: 'hoy', label: 'Hoy', icon: CalendarCheck },
    { id: 'comunidad', label: 'Comunidad', icon: Users },
    { id: 'historial', label: 'Historial', icon: History },
    { id: 'telegram', label: 'Conectar Telegram', icon: Send },
    { id: 'mstodo', label: 'Microsoft To Do', icon: CheckSquare },
    { id: 'planes', label: 'Planes', icon: Crown },
  ];

  if (isAdmin) {
    navItems.push({
      id: 'pagos',
      label: 'Pagos',
      icon: CreditCard,
      alertCount: pendingPaymentsCount,
    });
  }

  const handleSelectNav = (id: NavSection) => {
    setSection(id);
    setSidebarOpen(false);
    setAccountMenuOpen(false);
  };

  const dailyRemainingPct =
    tokenState && tokenState.dailyLimit > 0
      ? Math.max(0, Math.min(100, Math.round((tokenState.dailyRemaining / tokenState.dailyLimit) * 100)))
      : 0;

  return (
    <div className="min-h-screen bg-[#7B3FA0] text-[#FFFFFF] flex">
      {/* Mobile sidebar backdrop */}
      {sidebarOpen && (
        <div
          onClick={() => {
            setSidebarOpen(false);
            setAccountMenuOpen(false);
          }}
          className="fixed inset-0 z-30 bg-[#3B2044]/60 lg:hidden"
          aria-hidden="true"
        />
      )}

      {/* Collapsible Sidebar (#5F2D79) */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-40 h-screen bg-[#5F2D79] border-r-2 border-[#B08D57]/40 flex flex-col justify-between transition-all duration-200 shrink-0 w-[280px] ${
          sidebarCollapsed ? 'lg:w-[84px] p-[14px]' : 'lg:w-[280px] p-[18px]'
        } ${sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}`}
      >
        {/* Top logo + collapse toggle + navigation */}
        <div className="flex flex-col min-h-0 flex-1 gap-[20px]">
          <div
            className={`flex items-center gap-[10px] ${
              sidebarCollapsed ? 'lg:flex-col lg:gap-[12px]' : 'justify-between'
            }`}
          >
            <button
              type="button"
              onClick={() => handleSelectNav('hoy')}
              title="Mis hábitos"
              className={`flex items-center gap-[12px] text-left min-h-[44px] ${
                sidebarCollapsed ? 'lg:justify-center' : ''
              }`}
            >
              <img
                src={LOGO_SRC}
                alt="Logo de Mis hábitos"
                referrerPolicy="no-referrer"
                className="w-[42px] h-[42px] rounded-[12px] shrink-0"
              />
              <span
                className={`text-[21px] font-bold text-[#FFFFFF] whitespace-nowrap ${
                  sidebarCollapsed ? 'lg:hidden' : ''
                }`}
              >
                Mis hábitos
              </span>
            </button>

            {/* Desktop collapse/expand toggle */}
            <button
              type="button"
              onClick={toggleSidebarCollapsed}
              aria-label={sidebarCollapsed ? 'Mostrar barra lateral' : 'Ocultar barra lateral'}
              title={sidebarCollapsed ? 'Mostrar barra lateral' : 'Ocultar barra lateral'}
              className="hidden lg:flex min-w-[40px] min-h-[40px] items-center justify-center rounded-[10px] text-[#FFFFFF] hover:bg-[#3B2044] transition-colors shrink-0 cursor-pointer"
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="w-5 h-5 text-[#D4AF37]" />
              ) : (
                <PanelLeftClose className="w-5 h-5 text-[#D4AF37]" />
              )}
            </button>

            {/* Mobile drawer close button */}
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              aria-label="Cerrar menú"
              className="lg:hidden min-w-[44px] min-h-[44px] flex items-center justify-center rounded-[10px] text-[#FFFFFF] hover:bg-[#3B2044]"
            >
              <X className="w-6 h-6" />
            </button>
          </div>

          <nav
            aria-label="Secciones principales"
            className={`space-y-[6px] flex-1 ${
              sidebarCollapsed ? 'overflow-y-auto lg:overflow-visible' : 'overflow-y-auto'
            }`}
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <div key={item.id} className="relative group">
                  <button
                    type="button"
                    onClick={() => handleSelectNav(item.id)}
                    title={sidebarCollapsed ? item.label : undefined}
                    aria-label={item.label}
                    className={`w-full min-h-[46px] rounded-[10px] flex items-center text-left text-[15px] font-bold transition-colors cursor-pointer ${
                      sidebarCollapsed
                        ? 'px-[14px] justify-between lg:px-0 lg:justify-center'
                        : 'px-[14px] justify-between gap-[10px]'
                    } ${
                      active
                        ? 'bg-[#D4AF37] text-[#3B2044]'
                        : 'text-[#FFFFFF] hover:bg-[#3B2044]/60'
                    }`}
                  >
                    <span
                      className={`flex items-center gap-[12px] min-w-0 ${
                        sidebarCollapsed ? 'lg:justify-center' : ''
                      }`}
                    >
                      <Icon className="w-5 h-5 shrink-0" />
                      <span
                        className={`truncate ${sidebarCollapsed ? 'lg:hidden' : ''}`}
                      >
                        {item.label}
                      </span>
                    </span>

                    {item.alertCount !== undefined && item.alertCount > 0 && (
                      <span
                        aria-label={`${item.alertCount} pagos pendientes`}
                        className={`min-w-[24px] h-[24px] px-[7px] rounded-full bg-[#DC2626] text-[#FFFFFF] text-[12px] font-bold flex items-center justify-center tabular-nums ${
                          sidebarCollapsed
                            ? 'lg:absolute lg:-top-1 lg:-right-1 lg:min-w-[20px] lg:h-[20px] lg:px-[5px] lg:text-[11px]'
                            : ''
                        }`}
                      >
                        {item.alertCount}
                      </span>
                    )}
                  </button>

                  {/* Hover tooltip when desktop sidebar is collapsed */}
                  {sidebarCollapsed && (
                    <span
                      role="tooltip"
                      className="hidden lg:block pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-150 absolute left-full top-1/2 -translate-y-1/2 ml-[12px] px-[12px] py-[6px] rounded-[8px] bg-[#3B2044] text-[#FFFFFF] border border-[#D4AF37] text-[13px] font-bold whitespace-nowrap shadow-md z-50"
                    >
                      {item.label}
                    </span>
                  )}
                </div>
              );
            })}
          </nav>
        </div>

        {/* Always-visible Account + Live Server Token Meter at the bottom of the sidebar */}
        <div
          ref={accountContainerRef}
          className="relative pt-[14px] mt-[12px] border-t-2 border-[#B08D57]/35 shrink-0"
        >
          {/* Upward Account Popover Menu */}
          {accountMenuOpen && (
            <div
              role="dialog"
              aria-label="Menú de cuenta"
              className="absolute bottom-full left-0 mb-[10px] w-[264px] max-w-[calc(100vw-32px)] card-featured p-[18px] space-y-[12px] z-50 shadow-[0_8px_24px_rgba(59,32,68,0.55)]"
            >
              <div className="space-y-[3px] border-b-2 border-[#B08D57]/30 pb-[10px]">
                <p className="text-[16px] font-bold text-[#3B2044] truncate">
                  {displayName}
                </p>
                <p className="text-[13px] text-[#3B2044]/80 truncate">{email}</p>
                <p className="text-[13px] font-bold text-[#5F2D79]">
                  Plan: {currentPlanLabel}
                  {isAdmin ? ' (Administrador)' : ''}
                </p>
              </div>

              {tokenState && (
                <div className="space-y-[6px] text-[13px] text-[#3B2044] bg-[#FAF6F0] p-[12px] rounded-[12px] border border-[#D4AF37]/70">
                  <p className="font-bold tabular-nums">
                    Hoy: usaste {tokenState.dailyUsed}, te quedan {tokenState.dailyRemaining} de{' '}
                    {tokenState.dailyLimit}
                  </p>
                  <p className="tabular-nums">
                    Semana: usaste {tokenState.weeklyUsed}, te quedan {tokenState.weeklyRemaining} de{' '}
                    {tokenState.weeklyLimit}
                  </p>
                  <p className="text-[12px] text-[#3B2044]/80 pt-[2px]">
                    Recarga diaria: <strong>{formatResetDate(tokenState.dailyResetAt)}</strong>
                    <br />
                    Recarga semanal: <strong>{formatResetDate(tokenState.weeklyResetAt)}</strong>
                  </p>
                </div>
              )}

              <div className="space-y-[8px]">
                <button
                  type="button"
                  onClick={() => handleSelectNav('cuenta')}
                  className="btn-outline-bronze w-full px-[14px] py-[9px] text-[14px] flex items-center justify-center gap-[8px]"
                >
                  <UserIcon className="w-4 h-4" />
                  <span>Mi cuenta</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleSelectNav('planes')}
                  className="btn-gold w-full px-[14px] py-[9px] text-[14px] flex items-center justify-center gap-[8px]"
                >
                  <Crown className="w-4 h-4" />
                  <span>Planes</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setAccountMenuOpen(false);
                    void signOut(auth);
                  }}
                  className="btn-purple-deep w-full px-[14px] py-[9px] text-[14px] flex items-center justify-center gap-[8px]"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Cerrar sesión</span>
                </button>
              </div>
            </div>
          )}

          {/* Account Trigger Button */}
          <button
            type="button"
            onClick={() => setAccountMenuOpen((v) => !v)}
            aria-expanded={accountMenuOpen}
            aria-label="Abrir menú de cuenta y tokens"
            title={
              sidebarCollapsed
                ? `${displayName} · ${
                    tokenState
                      ? `Quedan ${tokenState.dailyRemaining} de ${tokenState.dailyLimit} tokens hoy`
                      : `Plan ${currentPlanLabel}`
                  }`
                : undefined
            }
            className={`w-full rounded-[12px] hover:bg-[#3B2044]/70 transition-colors text-left cursor-pointer ${
              sidebarCollapsed ? 'p-[8px] lg:px-[4px] lg:py-[8px]' : 'p-[10px]'
            }`}
          >
            {/* Expanded view (always on mobile drawer, and desktop when not collapsed) */}
            <div className={sidebarCollapsed ? 'lg:hidden space-y-[10px]' : 'space-y-[10px]'}>
              <div className="flex items-center justify-between gap-[10px]">
                <div className="flex items-center gap-[10px] min-w-0">
                  {photoURL ? (
                    <img
                      src={photoURL}
                      alt={displayName}
                      referrerPolicy="no-referrer"
                      className="w-[40px] h-[40px] rounded-full border-2 border-[#D4AF37] object-cover shrink-0"
                    />
                  ) : (
                    <div className="w-[40px] h-[40px] rounded-full bg-[#3B2044] text-[#D4AF37] border-2 border-[#D4AF37] flex items-center justify-center text-[17px] font-bold shrink-0">
                      {displayName.charAt(0).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="text-[14px] font-bold text-[#FFFFFF] truncate leading-tight">
                      {displayName}
                    </p>
                    <p className="text-[12px] font-bold text-[#D4AF37] leading-tight mt-[2px]">
                      Plan {currentPlanLabel}
                    </p>
                  </div>
                </div>
                <ChevronUp
                  className={`w-4 h-4 text-[#D4AF37] shrink-0 transition-transform ${
                    accountMenuOpen ? 'rotate-180' : ''
                  }`}
                />
              </div>

              {tokenState && (
                <div className="space-y-[5px]">
                  <p className="text-[12px] text-[#FFFFFF] font-semibold tabular-nums leading-snug">
                    Hoy: usaste {tokenState.dailyUsed}, te quedan {tokenState.dailyRemaining} de{' '}
                    {tokenState.dailyLimit}
                  </p>
                  <div
                    role="progressbar"
                    aria-label="Tokens disponibles hoy"
                    aria-valuemin={0}
                    aria-valuemax={tokenState.dailyLimit}
                    aria-valuenow={tokenState.dailyRemaining}
                    className="w-full h-[8px] rounded-full bg-[#3B2044] overflow-hidden border border-[#B08D57]/40"
                  >
                    <div
                      className="h-full bg-[#D4AF37] rounded-full transition-all duration-300"
                      style={{ width: `${dailyRemainingPct}%` }}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Collapsed desktop view: round photo + remaining tokens number */}
            {sidebarCollapsed && (
              <div className="hidden lg:flex flex-col items-center gap-[6px]">
                {photoURL ? (
                  <img
                    src={photoURL}
                    alt={displayName}
                    referrerPolicy="no-referrer"
                    className="w-[40px] h-[40px] rounded-full border-2 border-[#D4AF37] object-cover"
                  />
                ) : (
                  <div className="w-[40px] h-[40px] rounded-full bg-[#3B2044] text-[#D4AF37] border-2 border-[#D4AF37] flex items-center justify-center text-[17px] font-bold">
                    {displayName.charAt(0).toUpperCase()}
                  </div>
                )}
                {tokenState && (
                  <span className="px-[8px] py-[2px] rounded-full bg-[#3B2044] text-[#D4AF37] border border-[#D4AF37]/60 text-[12px] font-extrabold tabular-nums leading-tight">
                    {tokenState.dailyRemaining}
                  </span>
                )}
              </div>
            )}
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Compact Mobile-Only Top Bar (Menu button + Brand; no top-right photo) */}
        <header className="lg:hidden sticky top-0 z-20 bg-[#7B3FA0]/95 backdrop-blur-sm border-b-2 border-[#B08D57]/30 px-[16px] py-[10px] flex items-center gap-[12px]">
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            aria-label="Abrir menú"
            className="min-w-[44px] min-h-[44px] rounded-[10px] bg-[#5F2D79] text-[#FFFFFF] border-2 border-[#B08D57] flex items-center justify-center"
          >
            <Menu className="w-6 h-6" />
          </button>
          <span className="text-[20px] font-bold text-[#FFFFFF]">
            Mis hábitos
          </span>
        </header>

        {/* Active Section */}
        <main className="flex-1 p-[20px] md:p-[30px] pb-[95px]">
          {section === 'hoy' && (
            <TodayView
              uid={uid}
              profile={profile}
              habits={activeHabits}
              allHabits={allHabits}
              entries={entries}
              config={config}
              onTokenUpdate={setTokenState}
              onNavigate={setSection}
              onOpenNewHabit={() => setNewHabitModal({ open: true })}
            />
          )}

          {section === 'comunidad' && (
            <CommunityView
              uid={uid}
              isAdmin={isAdmin}
              userHabits={allHabits}
              communityHabits={communityHabits}
              onOpenNewHabit={(initialName) =>
                setNewHabitModal({ open: true, initialName })
              }
            />
          )}

          {section === 'historial' && (
            <HistoryView habits={allHabits} entries={entries} />
          )}

          {section === 'telegram' && (
            <TelegramView profile={profile} config={config} />
          )}

          {section === 'mstodo' && (
            <MsTodoView profile={profile} config={config} />
          )}

          {section === 'planes' && (
            <PlansView
              uid={uid}
              profile={profile}
              config={config}
              tokenState={tokenState}
              myPayments={myPayments}
            />
          )}

          {section === 'cuenta' && (
            <AccountView
              profile={profile}
              config={config}
              tokenState={tokenState}
            />
          )}

          {section === 'pagos' && isAdmin && (
            <AdminPaymentsView
              payments={payments}
              feedbackList={feedbackList}
            />
          )}
        </main>
      </div>

      {/* Draggable Chat Bubble (always starts collapsed) */}
      <ChatBubble
        uid={uid}
        habits={activeHabits}
        entries={entries}
        onTokenUpdate={setTokenState}
        onNavigate={setSection}
        onOpenNewHabit={(initialName) =>
          setNewHabitModal({ open: true, initialName })
        }
      />

      {/* New Habit Guided Modal */}
      {newHabitModal.open && (
        <NewHabitModal
          uid={uid}
          userDisplayName={displayName}
          existingHabits={allHabits}
          initialHabitName={newHabitModal.initialName}
          onClose={() => setNewHabitModal({ open: false })}
        />
      )}
    </div>
  );
}
