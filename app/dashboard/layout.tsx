'use client';

import { useEffect, useRef, useState, useMemo, createContext, useContext } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Menu,
  Package2,
  VolumeX,
  AlertTriangle,
  AlertCircle,
  Download,
  RefreshCw,
} from 'lucide-react';
import { format } from 'date-fns';
import { useAuth, useCollection, useDoc, useFirestore, useMemoFirebase } from '@/firebase';
import { collection, doc, getDoc, getDocs, limit, query, serverTimestamp, setDoc, type Timestamp, where } from 'firebase/firestore';
import { sendEmailVerification } from 'firebase/auth';
import { useImpersonation } from '@/context/impersonation-context';

import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetTrigger, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { UserNav } from '@/components/user-nav';
import { DashboardNav } from '@/components/dashboard-nav';
import { LoadingScreen } from '@/components/LoadingScreen';
import { useUser } from '@/firebase';
import { hexToHsl } from '@/lib/utils';
import type { Order } from './orders/page';
import { NotificationProvider, useNotifications } from '@/context/notification-context';
import { useToast } from '@/hooks/use-toast';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';

const notificationSoundUrl = "https://assets.mixkit.co/active_storage/sfx/2869/2869-preview.mp3";

const DashboardCompanyContext = createContext<{ companyId: string | null; access: string[] | null }>({ companyId: null, access: null });

export function useDashboardCompany() {
  return useContext(DashboardCompanyContext);
}

type CompanyData = {
    ownerId?: string;
    themeColors?: string;
    soundNotificationEnabled?: boolean;
    autoPrintEnabled?: boolean;
    isActive?: boolean;
    planId?: string;
    subscriptionEndDate?: Timestamp;
    name?: string;
    comandasEnabled?: boolean;
    resellersEnabled?: boolean;
};

type RecoverableCompany = { id: string; name: string };

const SoundPlayer = () => {
    const { playTrigger } = useNotifications();
    const audioRef = useRef<HTMLAudioElement>(null);
    const [isAudioBlocked, setIsAudioBlocked] = useState(false);
    const { toast } = useToast();

    useEffect(() => {
        const playSound = async () => {
            if (playTrigger > 0 && audioRef.current) {
                try {
                    audioRef.current.currentTime = 0;
                    await audioRef.current.play();
                    setIsAudioBlocked(false);
                } catch (error) {
                    console.warn("Audio playback blocked by browser.");
                    setIsAudioBlocked(true);
                }
            }
        };
        playSound();
    }, [playTrigger]);

    useEffect(() => {
        const unlockAudio = () => {
            if (isAudioBlocked && audioRef.current) {
                audioRef.current.play().then(() => {
                    audioRef.current?.pause();
                    setIsAudioBlocked(false);
                    toast({
                        title: "Sons Ativados!",
                        description: "A campainha de novos pedidos está pronta.",
                    });
                }).catch(() => {});
            }
        };

        window.addEventListener('click', unlockAudio);
        return () => window.removeEventListener('click', unlockAudio);
    }, [isAudioBlocked, toast]);

    return (
        <>
            <audio ref={audioRef} src={notificationSoundUrl} preload="auto" />
            {isAudioBlocked && (
                <div className="fixed bottom-4 left-4 z-50 max-w-sm">
                    <Alert variant="destructive" className="bg-destructive text-destructive-foreground animate-pulse cursor-pointer shadow-lg" onClick={() => setIsAudioBlocked(false)}>
                        <VolumeX className="h-4 w-4" />
                        <AlertTitle>Som Requer Ativação</AlertTitle>
                        <AlertDescription>
                            Clique aqui para ativar os alertas sonoros de novos pedidos.
                        </AlertDescription>
                    </Alert>
                </div>
            )}
        </>
    );
};


export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { user, isUserLoading } = useUser();
  const auth = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const firestore = useFirestore();
  const { isImpersonating, impersonatedCompanyId, impersonatedCompanyName, stopImpersonation } = useImpersonation();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [loadingTimedOut, setLoadingTimedOut] = useState(false);
  const [companyLookupMessage, setCompanyLookupMessage] = useState<string | null>(null);
  const [recoverableCompanies, setRecoverableCompanies] = useState<RecoverableCompany[]>([]);
  const [isRecoveringCompany, setIsRecoveringCompany] = useState(false);
  const [isSendingVerification, setIsSendingVerification] = useState(false);
  const { toast } = useToast();

  useEffect(() => {
    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    };
  }, []);

  const handleInstallClick = async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        setDeferredPrompt(null);
      }
    } else {
      toast({
        title: "Instalação manual necessária",
        description: "O aplicativo já está instalado ou seu navegador não suporta a instalação automática. Use a opção 'Adicionar à Tela Inicial' no menu do seu navegador.",
      });
    }
  };

  const handleReloadPage = () => {
    window.location.reload();
  };

  const handleReturnToLogin = async () => {
    try {
      // The login page redirects authenticated accounts back to the dashboard.
      // Sign out first so this recovery action can actually open the login form.
      await auth.signOut();
    } catch (error) {
      console.error('Não foi possível encerrar a sessão antes do login:', error);
    }
    router.replace('/login');
  };

  const handleRecoverCompanyAccess = async (company: RecoverableCompany) => {
    if (!firestore || !user?.email || !user.emailVerified || isRecoveringCompany) return;
    setIsRecoveringCompany(true);
    try {
      const membershipRef = doc(firestore, 'companies', company.id, 'users', user.uid);
      await setDoc(membershipRef, {
        id: user.uid,
        companyId: company.id,
        email: user.email,
        role: 'admin',
        access: ['dashboard', 'sales', 'customers', 'orders', 'reports', 'receivables', 'payables', 'comandas', 'products', 'coupons', 'couriers', 'settings', 'resellers'],
        isActive: true,
        createdAt: serverTimestamp(),
      });
      setLinkedCompanyId(company.id);
      setRecoverableCompanies([]);
      setCompanyLookupMessage(null);
      setLoadingTimedOut(false);
      toast({ title: 'Acesso recuperado', description: `A conta foi vinculada à empresa ${company.name}.` });
    } catch (error) {
      console.error('Não foi possível recuperar o acesso à empresa:', error);
      setCompanyLookupMessage('O Firebase não autorizou a recuperação. Confirme o e-mail da conta e tente novamente.');
    } finally {
      setIsRecoveringCompany(false);
    }
  };

  const handleSendVerificationEmail = async () => {
    if (!user || user.emailVerified || isSendingVerification) return;
    setIsSendingVerification(true);
    try {
      await sendEmailVerification(user);
      toast({ title: 'E-mail enviado', description: `Enviamos um link de confirmação para ${user.email}.` });
    } catch (error) {
      console.error('Não foi possível enviar a confirmação de e-mail:', error);
      toast({ title: 'Não foi possível enviar o e-mail', description: 'Tente novamente ou confirme o endereço da conta.', variant: 'destructive' });
    } finally {
      setIsSendingVerification(false);
    }
  };

  // When admin impersonates a company, use their ID instead of the logged-in admin's UID
  const directCompanyId = isImpersonating ? impersonatedCompanyId : user?.uid;

  const ownCompanyRef = useMemoFirebase(() => {
    if (!firestore || !user?.uid || isImpersonating) return null;
    return doc(firestore, 'companies', user.uid);
  }, [firestore, user?.uid, isImpersonating]);
  const { data: ownCompanyData, isLoading: isLoadingOwnCompany, error: ownCompanyError } = useDoc<CompanyData>(ownCompanyRef);

  const [linkedCompanyId, setLinkedCompanyId] = useState<string | null>(null);
  const [isResolvingLinkedCompany, setIsResolvingLinkedCompany] = useState(false);
  useEffect(() => {
    if (!firestore || !user?.uid || isImpersonating || isLoadingOwnCompany) {
      if (isImpersonating || isLoadingOwnCompany) {
        setLinkedCompanyId(null);
        setIsResolvingLinkedCompany(false);
      }
      return;
    }
    if (ownCompanyData) {
      setLinkedCompanyId(null);
      setIsResolvingLinkedCompany(false);
      return;
    }

    let cancelled = false;
    setIsResolvingLinkedCompany(true);
    setLinkedCompanyId(null);
    setCompanyLookupMessage(null);
    setRecoverableCompanies([]);

    const resolveCompany = async () => {
      try {
        // Owners may belong to a company whose document ID differs from their UID.
        try {
          const ownedCompanies = await getDocs(query(
            collection(firestore, 'companies'),
            where('ownerId', '==', user.uid),
            limit(10),
          ));
          for (const company of ownedCompanies.docs) {
            const membership = await getDoc(doc(firestore, 'companies', company.id, 'users', user.uid));
            if (membership.exists() && membership.data().companyId === company.id && membership.data().isActive !== false) {
              if (!cancelled) setLinkedCompanyId(company.id);
              return;
            }
          }
        } catch (error) {
          // Keep the employee lookup as a fallback if the owner query is unavailable.
          console.warn('Não foi possível localizar a empresa pelo proprietário:', error);
        }

        const employeeMembership = await getDoc(doc(firestore, 'employeeMemberships', user.uid));
        if (employeeMembership.exists() && typeof employeeMembership.data().companyId === 'string') {
          const companyId = employeeMembership.data().companyId as string;
          const membership = await getDoc(doc(firestore, 'companies', companyId, 'users', user.uid));
          if (membership.exists() && membership.data().companyId === companyId && membership.data().isActive !== false && !cancelled) {
            setLinkedCompanyId(companyId);
            return;
          }
        }

        let emailLookupFailed = false;
        if (user.email) {
          try {
            await user.reload();
            await user.getIdToken(true);
            if (!user.emailVerified) {
              if (!cancelled) setCompanyLookupMessage('Confirme o e-mail desta conta para recuperar o acesso à empresa. Depois, volte aqui e tente novamente.');
              return;
            }

            const emailCompanies = await getDocs(query(
              collection(firestore, 'companies'),
              where('email', '==', user.email.trim().toLowerCase()),
              limit(10),
            ));
            const recoverable: RecoverableCompany[] = [];
            for (const company of emailCompanies.docs) {
              const membership = await getDoc(doc(firestore, 'companies', company.id, 'users', user.uid));
              const membershipData = membership.data();
              if (membership.exists() && membershipData?.companyId === company.id && membershipData.isActive !== false) {
                if (!cancelled) setLinkedCompanyId(company.id);
                return;
              }
              if (!membership.exists() && company.data().email === user.email) {
                recoverable.push({ id: company.id, name: typeof company.data().name === 'string' ? company.data().name : 'Empresa sem nome' });
              }
            }
            if (!cancelled) {
              setRecoverableCompanies(recoverable);
              setCompanyLookupMessage(recoverable.length
                ? 'Encontramos uma empresa cadastrada com o e-mail confirmado. Confirme abaixo se é a sua empresa para recuperar o acesso.'
                : `Não encontramos um vínculo ativo para ${user.email}. Confira se esse é o e-mail cadastrado na empresa.`);
            }
          } catch (error) {
            emailLookupFailed = true;
            console.warn('Não foi possível localizar a empresa pelo e-mail da conta:', error);
          }
        }

        if (!cancelled && emailLookupFailed) {
          setCompanyLookupMessage('O Firebase não permitiu localizar a empresa vinculada a esta conta. Verifique as permissões e tente novamente.');
        } else if (!cancelled && !user.email) {
          setCompanyLookupMessage('Esta conta não possui um e-mail confirmado para recuperar o acesso à empresa.');
        }
      } catch (error) {
        console.error('Não foi possível localizar a empresa da conta:', error);
        if (!cancelled) setCompanyLookupMessage('Não foi possível consultar o vínculo da empresa. Verifique a conexão com a internet e tente novamente.');
      } finally {
        if (!cancelled) setIsResolvingLinkedCompany(false);
      }
    };

    void resolveCompany();
    return () => { cancelled = true; };
  }, [firestore, user?.uid, isImpersonating, isLoadingOwnCompany, ownCompanyData]);

  const effectiveCompanyId = isImpersonating ? impersonatedCompanyId : (ownCompanyData ? user?.uid : linkedCompanyId);

  const companyRef = useMemoFirebase(() => {
    if (!firestore || !effectiveCompanyId) return null;
    return doc(firestore, 'companies', effectiveCompanyId);
  }, [firestore, effectiveCompanyId]);

  const { data: companyData, isLoading: isLoadingCompany, error: companyError } = useDoc<CompanyData>(companyRef);

  useEffect(() => {
    if (!isLoadingCompany && companyData && !companyData.resellersEnabled && (pathname === '/dashboard/resellers' || pathname.startsWith('/dashboard/resellers/'))) {
      router.replace('/dashboard');
    }
  }, [pathname, companyData, isLoadingCompany, router]);

  const adminRef = useMemoFirebase(() => {
    if (!firestore || !user?.uid) return null;
    return doc(firestore, 'roles_admin', user.uid);
  }, [firestore, user?.uid]);

  const { data: adminData, isLoading: isLoadingAdmin, error: adminError } = useDoc(adminRef);

  const membershipRef = useMemoFirebase(() => {
    if (!firestore || !user?.uid || !effectiveCompanyId || isImpersonating || effectiveCompanyId === user.uid) return null;
    return doc(firestore, `companies/${effectiveCompanyId}/users/${user.uid}`);
  }, [firestore, user?.uid, effectiveCompanyId, isImpersonating]);
  const { data: linkedMembershipData, isLoading: isLoadingMembership, error: membershipError } = useDoc<{ role?: string; access?: string[]; isActive?: boolean }>(membershipRef);
  const membershipData = effectiveCompanyId === user?.uid ? null : linkedMembershipData;
  const isCompanyOwner = !isImpersonating && (user?.uid === effectiveCompanyId || companyData?.ownerId === user?.uid || membershipData?.role === 'admin');
  const isRestrictedEmployee = !isImpersonating && !isCompanyOwner && !!effectiveCompanyId;
  const allowedAccess = isRestrictedEmployee ? (membershipData?.access || []) : null;
  const restrictedTarget = allowedAccess?.includes('dashboard') ? '/dashboard' : (allowedAccess?.[0] ? `/dashboard/${allowedAccess[0]}` : '/login');

  useEffect(() => {
    if (isLoadingMembership || !isRestrictedEmployee || !membershipData || !allowedAccess) return;
    const routeAccess: Record<string, string> = {
      '/dashboard/sales': 'sales', '/dashboard/customers': 'customers', '/dashboard/orders': 'orders',
      '/dashboard/reports': 'reports', '/dashboard/receivables': 'receivables', '/dashboard/payables': 'payables', '/dashboard/suppliers': 'payables',
      '/dashboard/comandas': 'comandas', '/dashboard/products': 'products', '/dashboard/coupons': 'coupons',
      '/dashboard/couriers': 'couriers', '/dashboard/resellers': 'resellers', '/dashboard/cashier': 'sales',
    };
    const requiredAccess = Object.entries(routeAccess).find(([route]) => pathname === route || pathname.startsWith(`${route}/`))?.[1];
    if (membershipData.isActive === false || (requiredAccess && !allowedAccess.includes(requiredAccess)) || (pathname === '/dashboard/settings' && !allowedAccess.includes('settings'))) {
      router.replace(restrictedTarget);
    }
  }, [pathname, membershipData, allowedAccess, isLoadingMembership, isRestrictedEmployee, restrictedTarget, router]);

  const canReadDashboardOrders = !allowedAccess || allowedAccess.some(area => ['dashboard', 'orders', 'sales', 'comandas'].includes(area));
  const allOrdersRef = useMemoFirebase(() => {
    if (!firestore || !effectiveCompanyId || !canReadDashboardOrders) return null;
    return query(
      collection(firestore, `companies/${effectiveCompanyId}/orders`),
      where('status', 'in', ['Novo', 'Aguardando pagamento'])
    );
  }, [firestore, effectiveCompanyId, canReadDashboardOrders]);

  const { data: allOrders, isLoading: isLoadingAllOrders, error: ordersError } = useCollection<Order>(allOrdersRef);
  
  const newOrdersCount = useMemo(() => {
    if (!allOrders) return 0;
    return allOrders.filter(order => order.status === 'Novo' || order.status === 'Aguardando pagamento').length;
  }, [allOrders]);
  
  const subscriptionReminder = useMemo(() => {
    if (isImpersonating || !companyData?.subscriptionEndDate) return null;
    
    const now = new Date();
    const endDate = companyData.subscriptionEndDate.toDate();
    const diffTime = endDate.getTime() - now.getTime();
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

    console.log('[DEBUG] Vencimento:', endDate, 'Dias restantes:', diffDays);

    // Exibe apenas quando faltarem 3 dias ou menos
    if (diffDays > 0 && diffDays <= 3) {
      return {
        days: diffDays,
        date: endDate
      };
    }
    return null;
  }, [companyData, isImpersonating]);


  useEffect(() => {
    if (!isUserLoading) {
      if (!user) {
        router.replace('/login');
      } else if (user.isAnonymous || !user.email) {
        // Company accounts are identified by e-mail. Guest/phone-only sessions
        // cannot recover a company link and otherwise remain on this screen.
        void auth.signOut()
          .catch(error => console.warn('Não foi possível encerrar a sessão sem e-mail:', error))
          .finally(() => router.replace('/login'));
      }
    }
  }, [user, isUserLoading, auth, router]);

   useEffect(() => {
    // Skip subscription check when admin is impersonating
    if (isImpersonating) return;
    if (!isLoadingCompany && companyData) {
        const now = new Date();
        const endDate = companyData.subscriptionEndDate?.toDate();
        const isExpired = endDate && now > endDate;

        if (companyData.isActive === false || isExpired) {
            if (pathname !== '/dashboard/settings') {
                router.push('/dashboard/settings');
            }
        }
    }
  }, [companyData, isLoadingCompany, router, pathname, isImpersonating]);
  
  useEffect(() => {
    if (companyData?.themeColors) {
        try {
            // Suporta tanto string JSON quanto objeto direto do Firestore
            const parsed = typeof companyData.themeColors === 'string'
                ? JSON.parse(companyData.themeColors)
                : companyData.themeColors;
            const { primary, accent } = parsed || {};
            if (primary) {
                const primaryHsl = hexToHsl(primary);
                if (primaryHsl) {
                    document.documentElement.style.setProperty('--primary', `${primaryHsl.h} ${primaryHsl.s}% ${primaryHsl.l}%`);
                    document.documentElement.style.setProperty('--ring', `${primaryHsl.h} ${primaryHsl.s}% ${primaryHsl.l}%`);
                }
            }
            if (accent) {
                 const accentHsl = hexToHsl(accent);
                 if (accentHsl) {
                    document.documentElement.style.setProperty('--accent', `${accentHsl.h} ${accentHsl.s}% ${accentHsl.l}%`);
                 }
            }
        } catch (_) {
            // Silencioso: mantém cores padrão se o parse falhar
        }
    }
}, [companyData]);


  // Orders and the optional admin role only feed badges/navigation. They must
  // not hold the whole dashboard hostage when Firestore is slow or denies them.
  const isDashboardLoading = isUserLoading || isLoadingOwnCompany || isResolvingLinkedCompany || isLoadingCompany || !user || isLoadingMembership || (!isImpersonating && !ownCompanyData && !linkedCompanyId);
  const dashboardLoadError = ownCompanyError || companyError || membershipError;
  const pendingDashboardSteps = [
    ...(isUserLoading ? ['autenticação'] : []),
    ...(isLoadingOwnCompany ? ['perfil da empresa'] : []),
    ...(isResolvingLinkedCompany ? ['localização da empresa vinculada'] : []),
    ...(isLoadingCompany ? ['dados da empresa'] : []),
    ...(isLoadingMembership ? ['permissões da conta'] : []),
    ...(!isImpersonating && !ownCompanyData && !linkedCompanyId && !isResolvingLinkedCompany ? ['vínculo da conta com a empresa'] : []),
  ];

  useEffect(() => {
    if (!isDashboardLoading) {
      setLoadingTimedOut(false);
      return;
    }

    const timeout = window.setTimeout(() => setLoadingTimedOut(true), 15000);
    return () => window.clearTimeout(timeout);
  }, [isDashboardLoading]);

  if (isDashboardLoading && !loadingTimedOut) {
    return <LoadingScreen />;
  }

  if (isDashboardLoading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background p-6">
        <section role="alert" className="w-full max-w-lg rounded-xl border bg-card p-6 text-card-foreground shadow-lg">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-1 h-6 w-6 shrink-0 text-destructive" />
            <div className="space-y-2">
              <h1 className="text-lg font-semibold">Não foi possível carregar o sistema</h1>
              <p className="text-sm text-muted-foreground">
                {companyLookupMessage || (dashboardLoadError
                  ? `O Firebase não conseguiu carregar ${pendingDashboardSteps.join(', ') || 'os dados da conta'}. Verifique sua conexão e as permissões da conta.`
                  : `O carregamento excedeu o tempo esperado${pendingDashboardSteps.length ? ` ao buscar: ${pendingDashboardSteps.join(', ')}` : ''}. Verifique sua conexão e tente novamente.`)}
              </p>
              <p className="text-xs text-muted-foreground">Conta conectada: {user?.email || 'sem e-mail'}</p>
            </div>
          </div>
          {recoverableCompanies.length > 0 && (
            <div className="mt-5 space-y-3 rounded-lg border bg-muted/40 p-4">
              <p className="text-sm font-medium">Confirme qual empresa deve ser vinculada a esta conta:</p>
              {recoverableCompanies.map(company => (
                <div key={company.id} className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-background p-3">
                  <span className="font-medium">{company.name}</span>
                  <Button onClick={() => void handleRecoverCompanyAccess(company)} disabled={isRecoveringCompany}>
                    {isRecoveringCompany ? 'Vinculando...' : 'Confirmar acesso de administrador'}
                  </Button>
                </div>
              ))}
            </div>
          )}
          {user && user.email && !user.emailVerified && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/40 p-4">
              <p className="text-sm">Confirme o e-mail da conta para recuperar o vínculo da empresa.</p>
              <Button variant="outline" onClick={() => void handleSendVerificationEmail()} disabled={isSendingVerification}>
                {isSendingVerification ? 'Enviando...' : 'Enviar confirmação'}
              </Button>
            </div>
          )}
          {user && !user.email && (
            <div className="mt-4 rounded-lg border bg-muted/40 p-4 text-sm">
              Esta sessão não tem um e-mail associado. Você será levado ao login para entrar com o e-mail cadastrado na empresa.
            </div>
          )}
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Button variant="outline" onClick={handleReturnToLogin}>Voltar ao login</Button>
            <Button onClick={handleReloadPage}><RefreshCw className="mr-2 h-4 w-4" />Tentar novamente</Button>
          </div>
        </section>
      </main>
    );
  }

  return (
    <NotificationProvider companyData={companyData}>
      <SoundPlayer />
      <DashboardCompanyContext.Provider value={{ companyId: effectiveCompanyId || null, access: allowedAccess }}>
      <div className="management-shell grid min-h-screen w-full lg:grid-cols-[256px_1fr]">
        <div className="workspace-sidebar sticky top-0 hidden h-screen border-r lg:block">
          <div className="flex h-full max-h-screen flex-col gap-2">
            <div className="workspace-brand flex h-20 items-center gap-3 border-b px-6">
              <Link href="/dashboard" className="flex items-center">
                <span className="text-xl font-bold tracking-tight text-white">DeliveryHub</span>
              </Link>
            </div>
            <div className="flex-1 py-5 overflow-y-auto">
              <DashboardNav newOrdersCount={newOrdersCount} isAdmin={!!adminData} comandasEnabled={companyData?.comandasEnabled ?? true} resellersEnabled={companyData?.resellersEnabled ?? false} allowedAccess={allowedAccess} />
            </div>
            <div className="mx-4 mb-4 rounded-xl border border-white/10 bg-white/5 p-3">
              <p className="text-[10px] font-medium uppercase tracking-wider text-slate-400">Sua empresa</p>
              <p className="mt-1 truncate text-sm font-semibold text-slate-100" title={companyData?.name}>{companyData?.name || 'DeliveryHub'}</p>
              <Link href="/dashboard/settings" className="mt-2 inline-block text-xs text-sky-300 hover:text-sky-200">Gerenciar configurações →</Link>
            </div>
          </div>
        </div>
        <div className="flex flex-col min-w-0 w-full overflow-x-hidden">
          <header className="workspace-header sticky top-0 z-30 flex min-h-16 flex-wrap items-center gap-2 border-b px-3 py-3 sm:gap-3 sm:px-5 lg:px-8">
            <Sheet open={isMobileMenuOpen} onOpenChange={setIsMobileMenuOpen}>
              <SheetTrigger asChild>
                <Button
                  variant="outline"
                  size="icon"
                  className="shrink-0 lg:hidden"
                >
                  <Menu className="h-5 w-5" />
                  <span className="sr-only">Alternar menu de navegação</span>
                </Button>
              </SheetTrigger>
              <SheetContent side="left" className="workspace-mobile-menu workspace-sidebar flex flex-col p-0">
                <SheetHeader className="sr-only">
                  <SheetTitle>Menu de Navegação</SheetTitle>
                </SheetHeader>
                <div className="flex h-16 items-center border-b px-6">
                  <Link href="/dashboard" className="flex items-center">
                    <span className="text-xl font-black tracking-tighter text-primary">DeliveryHub</span>
                  </Link>
                </div>
                <div className="mt-5 flex-1 overflow-y-auto">
                  <DashboardNav newOrdersCount={newOrdersCount} isAdmin={!!adminData} comandasEnabled={companyData?.comandasEnabled ?? true} resellersEnabled={companyData?.resellersEnabled ?? false} allowedAccess={allowedAccess} onNavItemClick={() => setIsMobileMenuOpen(false)} />
                </div>
              </SheetContent>
            </Sheet>
            <div className="hidden sm:flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={handleInstallClick} className="h-8 gap-1 bg-primary text-primary-foreground hover:bg-primary/90 border-0">
                <Download className="h-3.5 w-3.5" />
                Baixar App
              </Button>
              <Button variant="outline" size="sm" onClick={handleReloadPage} title="Atualizar página do sistema" className="h-8 gap-1 text-muted-foreground hover:text-foreground">
                <RefreshCw className="h-3.5 w-3.5" />
                Atualizar
              </Button>
            </div>
            
            <div className="hidden min-w-0 flex-1 flex-col items-center justify-center text-xs xl:flex">
              <div className="flex items-center gap-2 sm:gap-3 text-muted-foreground truncate">
                <span className="font-bold text-foreground tracking-tight hidden lg:inline">Suporte Técnico</span>
                <a href="https://wa.me/5533987507606" target="_blank" rel="noopener noreferrer" className="hover:text-primary hover:underline transition-colors font-medium whitespace-nowrap">
                  (33) 9.8750-7606
                </a>
                <span className="hidden md:inline">|</span>
                <a href="https://www.pcmania.net" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline font-medium hidden md:inline">www.pcmania.net</a>
              </div>
            </div>
            
            <div className="ml-auto flex items-center gap-1.5 sm:gap-2 shrink-0">
              <div className="flex sm:hidden items-center gap-1">
                <Button variant="outline" size="icon" onClick={handleInstallClick} className="h-8 w-8 bg-primary text-primary-foreground hover:bg-primary/90 border-0" title="Baixar App">
                  <Download className="h-4 w-4" />
                </Button>
                <Button variant="outline" size="icon" onClick={handleReloadPage} className="h-8 w-8 text-muted-foreground" title="Atualizar página do sistema" aria-label="Atualizar página do sistema">
                  <RefreshCw className="h-4 w-4" />
                </Button>
              </div>
              <UserNav isAdmin={!!adminData} />
            </div>
          </header>
          <main className="workspace-content flex flex-1 flex-col gap-5 p-3 sm:p-5 lg:gap-7 lg:p-8 min-w-0 w-full">

            {isImpersonating && (
              <div className="flex items-center justify-between bg-destructive text-destructive-foreground px-4 py-2 rounded-lg text-sm font-medium shadow">
                <span>👁️ Modo Admin: visualizando o painel de <strong>{impersonatedCompanyName}</strong></span>
                <Button size="sm" variant="outline" className="text-destructive border-destructive-foreground bg-destructive-foreground hover:bg-white" onClick={stopImpersonation}>
                  Sair da Empresa
                </Button>
              </div>
            )}

            {subscriptionReminder && pathname !== '/dashboard/settings' && (
               <Alert className="bg-yellow-50 border-yellow-200 text-yellow-900 shadow-sm animate-in fade-in slide-in-from-top-4 duration-500">
                  <AlertTriangle className="h-5 w-5 text-yellow-600" />
                  <div className="flex flex-col md:flex-row md:items-center justify-between w-full gap-2">
                    <div>
                      <AlertTitle className="font-bold">Sua assinatura expira em breve!</AlertTitle>
                      <AlertDescription>
                        Faltam apenas <strong>{subscriptionReminder.days} {subscriptionReminder.days === 1 ? 'dia' : 'dias'}</strong> para o vencimento (vence em {format(subscriptionReminder.date, 'dd/MM/yyyy')}).
                      </AlertDescription>
                    </div>
                    <Link href="/dashboard/settings">
                      <Button size="sm" variant="outline" className="bg-white border-yellow-400 text-yellow-700 hover:bg-yellow-100">
                        Renovar Agora
                      </Button>
                    </Link>
                  </div>
               </Alert>
            )}
            
            {children}
          </main>
        </div>
      </div>
      </DashboardCompanyContext.Provider>
    </NotificationProvider>
  );
}
