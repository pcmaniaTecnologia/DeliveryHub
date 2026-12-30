'use client';

import { defaultWhatsAppTemplates, getWhatsAppTemplates } from '@/lib/whatsapp-order-messages';
import { useState, useEffect } from 'react';
import { LogoAdjustmentEditor } from '@/components/logo-adjustment-editor';
import { resolveLogoUrl } from '@/lib/logo-url';
import { defaultLogoAdjustments, normalizeLogoAdjustments, type LogoAdjustments } from '@/lib/logo-adjustments';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CardFooter,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { BellRing, Clock, DollarSign, PlusCircle, Trash2, Copy, Printer, Crown, AlertTriangle, CheckCircle, Send, MoreHorizontal, Edit, UserRound } from 'lucide-react';
import { useFirestore, useDoc, setDocument, useMemoFirebase, useUser, useCollection, addDocument, deleteDocument, updateDocument, useAuth, deleteAuthUser } from '@/firebase';
import { doc, collection, serverTimestamp, getDoc, getDocs, query, where, limit, deleteField } from 'firebase/firestore';
import { useToast } from '@/hooks/use-toast';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger, DialogClose } from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Separator } from '@/components/ui/separator';
import { Badge } from '@/components/ui/badge';
import { useRouter, useSearchParams } from 'next/navigation';
import { format, addDays, isAfter } from 'date-fns';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { useImpersonation } from '@/context/impersonation-context';
import { EmailAuthProvider, reauthenticateWithCredential } from 'firebase/auth';

type PaymentMethods = {
  cash: boolean;
  pix: boolean;
  credit: boolean;
  debit: boolean;
  cashAskForChange: boolean;
};

type TimeSlot = {
  openTime: string;
  closeTime: string;
};

type DayHours = {
  isOpen: boolean;
  openTime: string;
  closeTime: string;
  slots?: TimeSlot[];
};

type BusinessHours = {
  monday: DayHours;
  tuesday: DayHours;
  wednesday: DayHours;
  thursday: DayHours;
  friday: DayHours;
  saturday: DayHours;
  sunday: DayHours;
};

type WhatsAppTemplates = {
    received: string;
    delivery: string;
    ready: string;
};

type DeliveryZone = {
  id: string;
  neighborhood: string;
  deliveryFee: number;
  deliveryTime: number;
  isActive: boolean;
};

type Plan = {
    id: string;
    name: string;
    price: number;
    productLimit: number;
    orderLimit: number;
    duration: 'monthly' | 'trial';
}

type Waiter = {
  id: string;
  name: string;
  phone?: string;
  pin: string;
  isActive: boolean;
  companyId: string;
  createdAt: any;
};

type Employee = {
  id: string;
  name: string;
  email: string;
  role: 'admin' | 'employee';
  access: string[];
  isActive: boolean;
  companyId: string;
};

const employeeAccessOptions = [
  { id: 'dashboard', label: 'Painel' },
  { id: 'sales', label: 'PDV' },
  { id: 'customers', label: 'Clientes' },
  { id: 'orders', label: 'Pedidos' },
  { id: 'reports', label: 'Relatórios' },
  { id: 'receivables', label: 'Receber' },
  { id: 'payables', label: 'Pagar' },
  { id: 'comandas', label: 'Comandas' },
  { id: 'products', label: 'Produtos' },
  { id: 'coupons', label: 'Cupons' },
  { id: 'couriers', label: 'Entregadores' },
  { id: 'resellers', label: 'Revendedores' },
  { id: 'settings', label: 'Configurações' },
];

type CompanySettingsData = {
    id?: string;
    name?: string;
    phone?: string;
    cnpj?: string;
    themeColors?: string;
    seoDescription?: string;
    address?: string;
    city?: string;
    state?: string;
    neighborhood?: string;
    logoUrl?: string;
    logoAdjustments?: LogoAdjustments;
    soundNotificationEnabled?: boolean;
    closedMessage?: string;
    averagePrepTime?: number;
    numberOfTables?: number;
    comandasEnabled?: boolean;
    resellersEnabled?: boolean;
    ownerId?: string;
    planId?: string;
    isActive?: boolean;
    subscriptionEndDate?: any;
    trialUsed?: boolean;
    paymentMethods?: any;
    pixKey?: any;
    businessHours?: any;
    whatsappTemplates?: unknown;
    whatsappMessageTemplates?: unknown;
};

type PlatformSettings = {
    pixKey?: string;
};

const SubscriptionView = ({ isExpired, trialEndDate, companyData }: { isExpired?: boolean, trialEndDate?: Date, companyData?: CompanySettingsData }) => {
    const firestore = useFirestore();
    const { toast } = useToast();
    
    const plansRef = useMemoFirebase(() => {
        if (!firestore) return null;
        return collection(firestore, 'plans');
    }, [firestore]);
    const { data: plans, isLoading: isLoadingPlans } = useCollection<Plan>(plansRef);

    const platformSettingsRef = useMemoFirebase(() => {
        if (!firestore) return null;
        return doc(firestore, 'platform_settings', 'main');
    }, [firestore]);
    const { data: platformSettings, isLoading: isLoadingSettings } = useDoc<PlatformSettings>(platformSettingsRef);

    const [selectedPlan, setSelectedPlan] = useState<Plan | null>(null);
    const [showPixPayment, setShowPixPayment] = useState(false);
    const [pixCopied, setPixCopied] = useState(false);
    const { user } = useUser();
    const searchParams = useSearchParams();
    const router = useRouter();
    const paymentId = searchParams.get('payment_id');
    const [isVerifying, setIsVerifying] = useState(!!paymentId);
    const [isCheckingOut, setIsCheckingOut] = useState(false);

    useEffect(() => {
        if (paymentId && user && isVerifying && firestore) {
            const verifyPayment = async () => {
                toast({
                    title: "Verificando pagamento...",
                    description: "Aguarde enquanto confirmamos com o Mercado Pago.",
                });
                try {
                    const res = await fetch('/api/payments/verify', {
                        method: 'POST',
                        body: JSON.stringify({ payment_id: paymentId, companyId: user.uid })
                    });
                    const data = await res.json();
                    
                    if (data.approved) {
                        toast({
                            title: "🎉 Assinatura Aprovada!",
                            description: `Plano ${data.planName || ''} ativado por ${data.daysAdded || 30} dias com sucesso!`,
                            duration: 8000
                        });
                        router.replace('/dashboard/settings');
                    } else if (data.status === 'pending') {
                         toast({
                            variant: 'default',
                            title: "Pagamento Pendente",
                            description: "Seu pagamento via PIX ou Boleto ainda está pendente de aprovação.",
                        });
                        router.replace('/dashboard/settings');
                    } else {
                        toast({
                            variant: 'destructive',
                            title: "Pagamento não aprovado",
                            description: `Status do Mercado Pago: ${data.status || 'Desconhecido'}`
                        });
                        router.replace('/dashboard/settings');
                    }
                } catch (e) {
                    toast({ variant: 'destructive', title: 'Erro de sistema', description: 'Ocorreu um erro ao verificar sua transação.' });
                }
                setIsVerifying(false);
            };
            verifyPayment();
        }
    }, [paymentId, user, isVerifying, firestore, router, toast]);

    const handleCheckout = async () => {
        if (!selectedPlan || !user) return;
        setIsCheckingOut(true);
        try {
            const res = await fetch('/api/payments/checkout', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ planId: selectedPlan.id, companyId: user.uid })
            });
            const data = await res.json();
            if (data.init_point) {
                window.location.href = data.init_point;
            } else {
                toast({ variant: 'destructive', title: 'Erro ao gerar pagamento', description: data.error || 'Verifique as configurações do Mercado Pago no Admin.' });
                setIsCheckingOut(false);
            }
        } catch (e) {
            toast({ variant: 'destructive', title: 'Erro de conexão' });
            setIsCheckingOut(false);
        }
    };
    
    const handleSelectPlan = (plan: Plan) => {
        setSelectedPlan(plan);
    };

    const handleCopyPixKey = () => {
        if (platformSettings?.pixKey) {
            navigator.clipboard.writeText(platformSettings.pixKey);
            setPixCopied(true);
            toast({ title: "Chave PIX copiada!", description: "Cole no app do seu banco para realizar o pagamento." });
            setTimeout(() => setPixCopied(false), 3000);
        }
    };

    const handlePixPayment = () => {
        setShowPixPayment(true);
    };
    
    if (isLoadingPlans || isLoadingSettings) {
        return <p>Carregando planos de assinatura...</p>
    }

    const currentPlan = plans?.find(p => p.id === companyData?.planId);
    const isPaidPlan = currentPlan && currentPlan.duration !== 'trial';

    if (!selectedPlan) {
        return (
            <div className="space-y-6 p-4">
                 <div className="text-center max-w-2xl mx-auto space-y-4">
                    {isExpired ? (
                        <Alert variant="destructive" className="bg-destructive/10">
                            <AlertTriangle className="h-5 w-5" />
                            <AlertTitle>{isPaidPlan ? "Sua mensalidade está vencida!" : "Seu período de acesso expirou!"}</AlertTitle>
                            <AlertDescription>
                                {isPaidPlan 
                                    ? "Regularize seu pagamento para continuar usando o sistema. Seus dados estão salvos e seguros."
                                    : "Seu período de teste acabou. Para continuar vendendo e acessando seu painel, selecione um plano abaixo."}
                            </AlertDescription>
                        </Alert>
                    ) : (
                        <div className="bg-primary/10 p-4 rounded-lg">
                            <h2 className="text-2xl font-bold text-primary">Você está no Período de Teste!</h2>
                            <p className="text-muted-foreground mt-1">Seu acesso gratuito vai até: <strong className="text-foreground">{trialEndDate ? format(trialEndDate, 'dd/MM/yyyy') : '--/--'}</strong></p>
                        </div>
                    )}

                    {isExpired && isPaidPlan && currentPlan && (
                        <div className="bg-blue-50 border border-blue-200 p-6 rounded-xl flex flex-col md:flex-row items-center justify-between gap-4 shadow-sm">
                            <div className="text-left">
                                <h3 className="text-xl font-bold text-blue-900 leading-tight">Renovar Plano Atual</h3>
                                <p className="text-blue-700 text-sm">Pague agora para liberar seu acesso imediatamente no plano <strong>{currentPlan.name}</strong>.</p>
                            </div>
                            <Button size="lg" className="bg-blue-600 hover:bg-blue-700 text-white font-bold h-14 px-8 rounded-full shadow-lg hover:shadow-xl transition-all gap-2" onClick={() => handleSelectPlan(currentPlan)}>
                                <DollarSign className="h-5 w-5" /> Pagar Mensalidade (R$ {currentPlan.price.toFixed(2)})
                            </Button>
                        </div>
                    )}

                    <h2 className="text-3xl font-bold tracking-tight">
                        {isExpired && isPaidPlan ? "Ou escolha um novo plano" : "Escolha seu Plano"}
                    </h2>
                    <p className="text-muted-foreground">Selecione o plano que melhor se adapta ao seu negócio para ativar sua loja permanentemente.</p>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {plans?.filter(plan => {
                        // Não mostrar planos de teste se já usou ou se o plano atual é pago
                        if (plan.duration === 'trial') {
                            return !companyData?.trialUsed && companyData?.planId === 'trial';
                        }
                        return true;
                    }).map((plan) => (
                        <Card key={plan.id} className="flex flex-col border-2 hover:border-primary transition-all">
                            <CardHeader>
                                <CardTitle className="flex items-center gap-2"><Crown className="text-primary"/> {plan.name}</CardTitle>
                                <div className="mt-2">
                                    <span className="text-4xl font-bold">R${plan.price.toFixed(2)}</span>
                                    <span className="text-muted-foreground ml-1">
                                        {plan.duration === 'monthly' ? '/mês' : '/5 dias'}
                                    </span>
                                </div>
                            </CardHeader>
                            <CardContent className="flex-grow">
                                <ul className="space-y-2 text-sm text-muted-foreground">
                                    <li className="flex items-center gap-2"><CheckCircle className="h-4 w-4 text-green-500" /> {plan.productLimit === 0 ? 'Produtos ilimitados' : `${plan.productLimit} produtos`}</li>
                                    <li className="flex items-center gap-2"><CheckCircle className="h-4 w-4 text-green-500" /> {plan.orderLimit === 0 ? 'Pedidos ilimitados' : `${plan.orderLimit} pedidos/mês`}</li>
                                    <li className="flex items-center gap-2"><CheckCircle className="h-4 w-4 text-green-500" /> Painel de gerenciamento completo</li>
                                    <li className="flex items-center gap-2"><CheckCircle className="h-4 w-4 text-green-500" /> Cardápio online personalizado</li>
                                </ul>
                            </CardContent>
                            <CardFooter>
                                <Button className="w-full" onClick={() => handleSelectPlan(plan)}>Assinar Agora</Button>
                            </CardFooter>
                        </Card>
                    ))}
                </div>
            </div>
        )
    }

     return (
        <div className="space-y-6">
            <div className="text-center">
                <h2 className="text-3xl font-bold tracking-tight">Finalizar Assinatura</h2>
                <p className="text-muted-foreground mt-2">Ative sua loja agora mesmo realizando o pagamento.</p>
            </div>
            <Card className="max-w-lg mx-auto shadow-xl">
                <CardHeader>
                    <CardTitle>Pagamento via PIX</CardTitle>
                    <CardDescription>Plano selecionado: <span className="font-bold text-primary">{selectedPlan.name}</span></CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                    {/* Valor */}
                    <div className="flex justify-between items-center border-2 border-primary/20 p-6 rounded-xl bg-primary/5">
                        <span className="text-lg font-medium">Valor da Assinatura:</span>
                        <span className="text-3xl font-bold text-primary">R${selectedPlan.price.toFixed(2)}</span>
                    </div>

                    {!showPixPayment ? (
                        // Instrução inicial
                        <Alert className="bg-primary/5 border-primary/20">
                            <Send className="h-4 w-4 text-primary" />
                            <AlertTitle className="text-primary font-bold">Pagamento via PIX</AlertTitle>
                            <AlertDescription className="text-muted-foreground">
                                Clique em <strong>"Pagar Agora"</strong> para ver a chave PIX e as instruções de pagamento.
                            </AlertDescription>
                        </Alert>
                    ) : (
                        // Painel de PIX
                        <div className="space-y-4">
                            {/* Chave PIX */}
                            <div className="rounded-xl border-2 border-green-400 bg-green-50 p-4 space-y-3">
                                <div className="flex items-center gap-2 text-green-700 font-bold text-base">
                                    <CheckCircle className="h-5 w-5" />
                                    Chave PIX para Pagamento
                                </div>
                                {platformSettings?.pixKey ? (
                                    <div className="space-y-2">
                                        <div className="flex items-center gap-2 bg-white border border-green-300 rounded-lg px-3 py-2">
                                            <span className="flex-1 font-mono text-sm font-bold text-gray-800 break-all select-all">
                                                {platformSettings.pixKey}
                                            </span>
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="outline"
                                                className={`shrink-0 gap-1 transition-all ${pixCopied ? 'bg-green-500 text-white border-green-500' : 'border-green-400 text-green-700 hover:bg-green-100'}`}
                                                onClick={handleCopyPixKey}
                                            >
                                                <Copy className="h-4 w-4" />
                                                {pixCopied ? 'Copiado!' : 'Copiar'}
                                            </Button>
                                        </div>
                                        <p className="text-xs text-green-600">Toque na chave para selecionar ou clique em <strong>Copiar</strong>.</p>
                                    </div>
                                ) : (
                                    <p className="text-sm text-red-600 font-medium">⚠️ Chave PIX não configurada. Entre em contato com o suporte.</p>
                                )}
                            </div>

                            {/* Aviso do comprovante */}
                            <Alert className="border-orange-300 bg-orange-50">
                                <AlertTriangle className="h-4 w-4 text-orange-600" />
                                <AlertTitle className="text-orange-700 font-bold">⚠️ Importante: Envie o Comprovante!</AlertTitle>
                                <AlertDescription className="text-orange-700 text-sm space-y-1">
                                    <p>Após realizar o pagamento via PIX, <strong>envie o comprovante</strong> para o nosso suporte para que seu sistema seja liberado.</p>
                                    <p className="mt-2 font-semibold">Seu acesso será ativado manualmente após a confirmação do pagamento.</p>
                                </AlertDescription>
                            </Alert>

                            {/* Passos de como pagar */}
                            <div className="rounded-xl border bg-muted/40 p-4 space-y-2">
                                <p className="text-sm font-bold text-foreground">Como pagar:</p>
                                <ol className="list-decimal list-inside space-y-1 text-sm text-muted-foreground">
                                    <li>Abra o aplicativo do seu banco</li>
                                    <li>Vá em <strong>Pix → Pagar</strong> e cole a chave acima</li>
                                    <li>Informe o valor: <strong>R${selectedPlan.price.toFixed(2)}</strong></li>
                                    <li>Confirme o pagamento e <strong>salve o comprovante</strong></li>
                                    <li>Envie o comprovante ao suporte para liberação</li>
                                </ol>
                            </div>
                        </div>
                    )}
                </CardContent>
                <CardFooter className="flex flex-col gap-3">
                    {!showPixPayment ? (
                        <Button className="w-full text-lg h-12 gap-2" size="lg" onClick={handlePixPayment}>
                            Pagar Agora
                        </Button>
                    ) : (
                        <Button className="w-full text-lg h-12 gap-2" size="lg" variant="outline" onClick={() => setShowPixPayment(false)}>
                            Fechar instruções
                        </Button>
                    )}
                    <Button variant="ghost" className="w-full" onClick={() => { setSelectedPlan(null); setShowPixPayment(false); }} disabled={isCheckingOut || isVerifying}>Cancelar e voltar</Button>
                </CardFooter>
            </Card>
        </div>
    )
}

export default function SettingsPage() {
  const firestore = useFirestore();
  const { toast } = useToast();
  const { user, isUserLoading: isUserLoadingAuth } = useUser();
  const auth = useAuth();
  const router = useRouter();
  const { isImpersonating, impersonatedCompanyId } = useImpersonation();
  const directCompanyId = isImpersonating ? impersonatedCompanyId : user?.uid;
  const ownSettingsMembershipRef = useMemoFirebase(() => firestore && user?.uid && !isImpersonating ? doc(firestore, `companies/${user.uid}/users/${user.uid}`) : null, [firestore, user?.uid, isImpersonating]);
  const { data: ownSettingsMembership, isLoading: isLoadingOwnSettingsMembership } = useDoc<{ companyId?: string }>(ownSettingsMembershipRef);
  const [linkedSettingsCompanyId, setLinkedSettingsCompanyId] = useState<string | null>(null);
  useEffect(() => {
    if (!firestore || !user?.uid || isImpersonating || isLoadingOwnSettingsMembership || ownSettingsMembership) { setLinkedSettingsCompanyId(null); return; }
    let cancelled = false;
    getDocs(query(collection(firestore, 'companies'), where('ownerId', '==', user.uid), limit(10))).then(async results => {
      for (const company of results.docs) {
        const member = await getDoc(doc(firestore, 'companies', company.id, 'users', user.uid));
        if (member.exists() && member.data().isActive !== false && !cancelled) { setLinkedSettingsCompanyId(company.id); return; }
      }
    }).catch(() => { if (!cancelled) setLinkedSettingsCompanyId(null); });
    return () => { cancelled = true; };
  }, [firestore, user?.uid, isImpersonating, isLoadingOwnSettingsMembership, ownSettingsMembership]);
  const settingsCompanyId = directCompanyId === user?.uid && !ownSettingsMembership ? linkedSettingsCompanyId : directCompanyId;

  const [isZoneDialogOpen, setIsZoneDialogOpen] = useState(false);
  const [newNeighborhood, setNewNeighborhood] = useState('');
  const [newFee, setNewFee] = useState('');
  const [newTime, setNewTime] = useState('');
  const [editingZoneId, setEditingZoneId] = useState<string | null>(null);

  const [isWaiterDialogOpen, setIsWaiterDialogOpen] = useState(false);
  const [editingWaiter, setEditingWaiter] = useState<Waiter | null>(null);
  const [waiterName, setWaiterName] = useState('');
  const [waiterPhone, setWaiterPhone] = useState('');
  const [waiterPin, setWaiterPin] = useState('');
  const [isSavingWaiter, setIsSavingWaiter] = useState(false);
  const [isEmployeeDialogOpen, setIsEmployeeDialogOpen] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null);
  const [employeeName, setEmployeeName] = useState('');
  const [employeeEmail, setEmployeeEmail] = useState('');
  const [employeePassword, setEmployeePassword] = useState('');
  const [employeeRole, setEmployeeRole] = useState<'admin' | 'employee'>('employee');
  const [employeeAccess, setEmployeeAccess] = useState<string[]>(['dashboard']);

  // Lógica para abrir na aba correta via URL
  const searchParams = useSearchParams();
  const [activeTab, setActiveTab] = useState('profile');

  useEffect(() => {
    const tab = searchParams.get('tab');
    if (tab) {
      setActiveTab(tab);
    }
  }, [searchParams]);

  const companyRef = useMemoFirebase(() => {
      if (!firestore || !user) return null;
      return doc(firestore, 'companies', settingsCompanyId || user.uid)
  }, [firestore, user, settingsCompanyId]);
  
  const { data: companyData, isLoading: isLoadingCompany } = useDoc<CompanySettingsData>(companyRef);

  const deliveryZonesRef = useMemoFirebase(() => {
    if (!firestore || !user) return null;
    return collection(firestore, 'companies', settingsCompanyId || user.uid, 'deliveryZones');
  }, [firestore, user, settingsCompanyId]);

  const { data: deliveryZones, isLoading: isLoadingZones } = useCollection<DeliveryZone>(deliveryZonesRef);

  const waitersRef = useMemoFirebase(() => {
    if (!firestore || !user) return null;
    return collection(firestore, 'companies', settingsCompanyId || user.uid, 'waiters');
  }, [firestore, user, settingsCompanyId]);

  const { data: waiters, isLoading: isLoadingWaiters } = useCollection<Waiter>(waitersRef);

  const employeesRef = useMemoFirebase(() => {
    if (!firestore || !settingsCompanyId) return null;
    return doc(firestore, 'companies', settingsCompanyId);
  }, [firestore, settingsCompanyId]);
  const { data: employeesCompany, isLoading: isLoadingEmployees } = useDoc<{ employees?: Record<string, Employee> }>(employeesRef);
  const employees = Object.values(employeesCompany?.employees || {});
  
  const planRef = useMemoFirebase(() => {
    if (!firestore || !companyData?.planId || companyData.planId === 'trial') return null;
    return doc(firestore, 'plans', companyData.planId);
  }, [firestore, companyData?.planId]);

  const { data: planData, isLoading: isLoadingPlan } = useDoc<Plan>(planRef);

  const [storeName, setStoreName] = useState('');
  const [seoDescription, setSeoDescription] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [cnpj, setCnpj] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [neighborhood, setNeighborhood] = useState('');
  const [primaryColor, setPrimaryColor] = useState('#29ABE2');
  const [accentColor, setAccentColor] = useState('#29E2D1');
  const [logoUrl, setLogoUrl] = useState('');
  const [logoAdjustments, setLogoAdjustments] = useState<LogoAdjustments>(defaultLogoAdjustments);
  const [soundNotificationEnabled, setSoundNotificationEnabled] = useState(true);
  const [closedMessage, setClosedMessage] = useState('');
  const [averagePrepTime, setAveragePrepTime] = useState(30);
  const [numberOfTables, setNumberOfTables] = useState(0);
  const [menuLink, setMenuLink] = useState('');
  const [waiterLink, setWaiterLink] = useState('');
  const [comandasEnabled, setComandasEnabled] = useState(true);
  const [resellersEnabled, setResellersEnabled] = useState(false);
  const [pixKey, setPixKey] = useState('');
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethods>({
    cash: true,
    pix: true,
    credit: true,
    debit: true,
    cashAskForChange: false,
  });
  const [isSaving, setIsSaving] = useState(false);
  const [businessHours, setBusinessHours] = useState<BusinessHours>({
    monday: { isOpen: true, openTime: '09:00', closeTime: '18:00', slots: [{ openTime: '09:00', closeTime: '18:00' }] },
    tuesday: { isOpen: true, openTime: '09:00', closeTime: '18:00', slots: [{ openTime: '09:00', closeTime: '18:00' }] },
    wednesday: { isOpen: true, openTime: '09:00', closeTime: '18:00', slots: [{ openTime: '09:00', closeTime: '18:00' }] },
    thursday: { isOpen: true, openTime: '09:00', closeTime: '18:00', slots: [{ openTime: '09:00', closeTime: '18:00' }] },
    friday: { isOpen: true, openTime: '09:00', closeTime: '18:00', slots: [{ openTime: '09:00', closeTime: '18:00' }] },
    saturday: { isOpen: false, openTime: '', closeTime: '', slots: [{ openTime: '', closeTime: '' }] },
    sunday: { isOpen: false, openTime: '', closeTime: '', slots: [{ openTime: '', closeTime: '' }] },
  });

  const [whatsappTemplates, setWhatsappTemplates] = useState<WhatsAppTemplates>(defaultWhatsAppTemplates);
  const [isSavingMessages, setIsSavingMessages] = useState(false);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleteAdminPassword, setDeleteAdminPassword] = useState('');
  const [isDeletingCompany, setIsDeletingCompany] = useState(false);

  const handleDeleteCompany = async (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    if (!user || !auth || !firestore || !settingsCompanyId) return;

    if (isImpersonating || settingsCompanyId !== user.uid || companyData?.ownerId && companyData.ownerId !== user.uid) {
      toast({ variant: 'destructive', title: 'Ação não permitida', description: 'Somente o proprietário da empresa pode excluir a loja.' });
      return;
    }
    if (deleteReason.trim().length < 5) return;
    if (!user.email || !deleteAdminPassword) {
      toast({ variant: 'destructive', title: 'Senha obrigatória', description: 'Informe a senha da conta administradora da empresa.' });
      return;
    }

    setIsDeletingCompany(true);
    try {
      const credential = EmailAuthProvider.credential(user.email, deleteAdminPassword);
      await reauthenticateWithCredential(user, credential);

      try {
        await addDocument(collection(firestore, 'deletion_feedback'), {
          userId: user.uid,
          storeName: storeName || 'Desconhecido',
          reason: deleteReason,
          deletedAt: serverTimestamp(),
        });
      } catch (error) {
        console.error('Não foi possível salvar o feedback', error);
      }

      await Promise.all([
        deleteDocument(doc(firestore, 'companies', settingsCompanyId)),
        deleteDocument(doc(firestore, 'users', user.uid)),
      ]);
      await deleteAuthUser(user);
      router.push('/signup');
      toast({ title: 'Conta excluída', description: 'Sua loja foi removida com sucesso.' });
    } catch (error: any) {
      const message = error?.code === 'auth/wrong-password' || error?.code === 'auth/invalid-credential'
        ? 'A senha do administrador está incorreta.'
        : error?.code === 'auth/requires-recent-login'
          ? 'Não foi possível confirmar a senha. Entre novamente e tente excluir a loja.'
          : 'Não foi possível excluir a loja. Verifique sua conexão e tente novamente.';
      toast({ variant: 'destructive', title: 'Erro ao excluir', description: message });
    } finally {
      setIsDeletingCompany(false);
    }
  };

  useEffect(() => {
    if (companyData) {
      setStoreName(companyData.name || '');
      setSeoDescription(companyData.seoDescription || '');
      setAddress(companyData.address || '');
      setPhone(companyData.phone || '');
      setCnpj(companyData.cnpj || '');
      setCity(companyData.city || '');
      setState(companyData.state || '');
      setNeighborhood(companyData.neighborhood || '');
      setLogoUrl(companyData.logoUrl || '');
      setLogoAdjustments(normalizeLogoAdjustments(companyData.logoAdjustments));
      setSoundNotificationEnabled(companyData.soundNotificationEnabled ?? true);
      setClosedMessage(companyData.closedMessage || '');
      setAveragePrepTime(companyData.averagePrepTime || 30);
      setNumberOfTables(companyData.numberOfTables || 0);
      setComandasEnabled(companyData.comandasEnabled ?? true);
      setResellersEnabled(companyData.resellersEnabled ?? false);
      if (companyData.themeColors) {
        try {
          const colors = JSON.parse(companyData.themeColors);
          setPrimaryColor(colors.primary || '#29ABE2');
          setAccentColor(colors.accent || '#29E2D1');
        } catch (e) {
          console.error("Error parsing theme colors", e);
        }
      }
       if (companyData.paymentMethods) {
        setPaymentMethods(companyData.paymentMethods);
      }
      if (companyData.pixKey) {
        setPixKey(companyData.pixKey);
      }
       if (companyData.businessHours) {
        try {
          const hours = JSON.parse(companyData.businessHours);
          Object.keys(hours).forEach(key => {
              if (!hours[key].slots) {
                  hours[key].slots = [{ openTime: hours[key].openTime || '', closeTime: hours[key].closeTime || '' }];
              }
          });
          setBusinessHours(hours);
        } catch (e) {
          console.error("Error parsing business hours", e);
        }
      }
    }
  }, [companyData]);

  useEffect(() => {
    if (typeof window !== 'undefined' && user?.uid) {
      setMenuLink(`${window.location.origin}/menu/${user.uid}`);
    }
    setWaiterLink(
      typeof window !== 'undefined' && settingsCompanyId
        ? `${window.location.origin}/waiter/${settingsCompanyId}`
        : ''
    );
  }, [user?.uid, settingsCompanyId]);

  const handleCopyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    toast({
      title: 'Link Copiado!',
      description: 'O link foi copiado para a área de transferência.',
    });
  };

  const handleSaveChanges = async () => {
    if (!companyRef || !user || !settingsCompanyId) return;
    setIsSaving(true);

    try {
        let finalLogoUrl = logoUrl.trim();

        if (finalLogoUrl) {
            try {
                const parsed = new URL(finalLogoUrl);
                if (!['https:', 'http:'].includes(parsed.protocol)) throw new Error('Invalid protocol');
                await new Promise<void>((resolve, reject) => {
                    const image = new window.Image();
                    const timeout = window.setTimeout(() => {
                        image.onload = null;
                        image.onerror = null;
                        reject(new Error('Image timeout'));
                    }, 15000);
                    image.onload = () => {
                        window.clearTimeout(timeout);
                        resolve();
                    };
                    image.onerror = () => {
                        window.clearTimeout(timeout);
                        reject(new Error('Image unavailable'));
                    };
                    image.src = resolveLogoUrl(finalLogoUrl);
                });
            } catch {
                toast({
                    variant: 'destructive',
                    title: 'A logo não carregou',
                    description: 'No Google Fotos, confira se o link compartilhado abre sem login. No Drive, permita acesso a qualquer pessoa com o link.',
                });
                return;
            }
        }

        const themeColors = JSON.stringify({
            primary: primaryColor,
            accent: accentColor,
        });

        const updatedData = {
            name: storeName,
            cnpj: cnpj.trim(),
            seoDescription: seoDescription.trim(),
            address: address.trim(),
            city: city.trim(),
            state: state.trim().toUpperCase(),
            neighborhood: neighborhood.trim(),
            phone: phone,
            logoUrl: finalLogoUrl,
            logoAdjustments: normalizeLogoAdjustments(logoAdjustments),
            themeColors: themeColors,
            soundNotificationEnabled: soundNotificationEnabled,
            closedMessage: closedMessage,
            averagePrepTime: averagePrepTime,
            numberOfTables: numberOfTables,
            comandasEnabled: comandasEnabled,
            ownerId: user.uid,
        };

        await setDocument(companyRef, updatedData, { merge: true });
        
        toast({
            title: 'Perfil Atualizado!',
            description: 'As informações da sua loja foram salvas com sucesso.',
        });
    } catch (error) {
        console.error('Erro ao salvar:', error);
        toast({
            variant: 'destructive',
            title: 'Erro ao Salvar',
            description: 'Não foi possível salvar as alterações.',
        });
    } finally {
        setIsSaving(false);
    }
  };

  const handleSaveResellersEnabled = async () => {
    if (!firestore || !user) return;
    const targetCompanyId = settingsCompanyId || user.uid;
    const targetCompanyRef = doc(firestore, 'companies', targetCompanyId);
    setIsSaving(true);
    try {
      await setDocument(targetCompanyRef, {
        resellersEnabled,
        ...(targetCompanyId === user.uid ? { ownerId: user.uid } : {}),
      }, { merge: true });
      toast({ title: 'Configuração salva', description: resellersEnabled ? 'Revendedores foi ativado no menu.' : 'Revendedores foi desativado no menu.' });
    } catch (error) {
      console.error('Erro ao salvar configuração de revendedores:', error);
      toast({
        title: 'Erro ao salvar a configuração de revendedores.',
        description: error instanceof Error ? error.message : 'Confira sua conexão e as permissões do Firestore.',
        variant: 'destructive',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handlePaymentMethodChange = (method: keyof Omit<PaymentMethods, 'cashAskForChange'>, checked: boolean) => {
    setPaymentMethods(prev => ({ ...prev, [method]: checked }));
  };

  const handleCashAskForChange = (checked: boolean) => {
    setPaymentMethods(prev => ({ ...prev, cashAskForChange: checked }));
  };

  const handleSavePayments = () => {
    if (!companyRef || !user) return;
    setDocument(companyRef, { paymentMethods, pixKey, ownerId: user.uid }, { merge: true }).then(() => {
        toast({
            title: 'Pagamentos Salvos!',
            description: 'Suas formas de pagamento e chave PIX foram atualizadas.',
        });
    });
  };
  
    const handleHoursChange = (day: keyof BusinessHours, field: keyof DayHours, value: string | boolean) => {
    setBusinessHours(prev => ({
      ...prev,
      [day]: {
        ...prev[day],
        [field]: value,
      }
    }));
  };

  const handleSlotChange = (day: keyof BusinessHours, slotIndex: number, field: keyof TimeSlot, value: string) => {
    setBusinessHours(prev => {
        const slots = [...(prev[day].slots || [{ openTime: prev[day].openTime, closeTime: prev[day].closeTime }])];
        slots[slotIndex] = { ...slots[slotIndex], [field]: value };
        // Sync legacy fields with the first slot just in case
        const openTime = slots[0]?.openTime || '';
        const closeTime = slots[0]?.closeTime || '';
        return {
            ...prev,
            [day]: { ...prev[day], slots, openTime, closeTime }
        };
    });
  };

  const handleAddSlot = (day: keyof BusinessHours) => {
      setBusinessHours(prev => {
          const slots = [...(prev[day].slots || [{ openTime: prev[day].openTime, closeTime: prev[day].closeTime }])];
          slots.push({ openTime: '', closeTime: '' });
          return { ...prev, [day]: { ...prev[day], slots } };
      });
  };

  const handleRemoveSlot = (day: keyof BusinessHours, slotIndex: number) => {
      setBusinessHours(prev => {
          const slots = [...(prev[day].slots || [{ openTime: prev[day].openTime, closeTime: prev[day].closeTime }])];
          slots.splice(slotIndex, 1);
          if (slots.length === 0) {
              slots.push({ openTime: '', closeTime: '' }); // keep at least one
          }
          const openTime = slots[0]?.openTime || '';
          const closeTime = slots[0]?.closeTime || '';
          return { ...prev, [day]: { ...prev[day], slots, openTime, closeTime } };
      });
  };

  const handleSaveHours = () => {
    if (!companyRef || !user) return;
    const businessHoursString = JSON.stringify(businessHours);
    setDocument(companyRef, { businessHours: businessHoursString, ownerId: user.uid }, { merge: true }).then(() => {
        toast({
            title: 'Horários Salvos!',
            description: 'Seus horários de funcionamento foram atualizados com sucesso.',
        });
    });
  };

  const handleEditZone = (zone: DeliveryZone) => {
    setEditingZoneId(zone.id);
    setNewNeighborhood(zone.neighborhood);
    setNewFee(zone.deliveryFee.toString());
    setNewTime(zone.deliveryTime.toString());
    setIsZoneDialogOpen(true);
  };

  const handleAddZone = () => {
    if (!deliveryZonesRef || !newNeighborhood || !newFee || !newTime || !user || !settingsCompanyId) {
      toast({
        variant: 'destructive',
        title: 'Erro',
        description: 'Por favor, preencha todos os campos.',
      });
      return;
    }

    if (editingZoneId) {
      const zoneRef = doc(firestore, 'companies', settingsCompanyId, 'deliveryZones', editingZoneId);
      updateDocument(zoneRef, {
        neighborhood: newNeighborhood,
        deliveryFee: parseFloat(newFee),
        deliveryTime: parseInt(newTime, 10),
      }).then(() => {
        toast({ title: 'Sucesso!', description: `Bairro atualizado.` });
        setNewNeighborhood('');
        setNewFee('');
        setNewTime('');
        setEditingZoneId(null);
        setIsZoneDialogOpen(false);
      });
    } else {
      const newZone = {
        neighborhood: newNeighborhood,
        deliveryFee: parseFloat(newFee),
        deliveryTime: parseInt(newTime, 10),
        isActive: true,
        companyId: settingsCompanyId,
      };

      addDocument(deliveryZonesRef, newZone).then(() => {
          toast({
              title: 'Sucesso!',
              description: `Bairro ${newNeighborhood} adicionado.`,
          });
          setNewNeighborhood('');
          setNewFee('');
          setNewTime('');
          setIsZoneDialogOpen(false);
      });
    }
  };
  
  const handleDeleteZone = (zoneId: string) => {
    if (!firestore || !user || !settingsCompanyId) return;
    const zoneRef = doc(firestore, 'companies', settingsCompanyId, 'deliveryZones', zoneId);
    deleteDocument(zoneRef);
  };

  const handleZoneIsActiveChange = (zone: DeliveryZone, isActive: boolean) => {
    if (!firestore || !user || !settingsCompanyId) return;
    const zoneRef = doc(firestore, 'companies', settingsCompanyId, 'deliveryZones', zone.id);
    updateDocument(zoneRef, { isActive });
  }

  const savedWhatsAppTemplates = companyData?.whatsappTemplates;
  const legacyWhatsAppTemplates = companyData?.whatsappMessageTemplates;
  useEffect(() => {
    setWhatsappTemplates(getWhatsAppTemplates({
      whatsappTemplates: savedWhatsAppTemplates,
      whatsappMessageTemplates: legacyWhatsAppTemplates,
    }));
  }, [settingsCompanyId, savedWhatsAppTemplates, legacyWhatsAppTemplates]);

  const handleSaveMessages = async () => {
    if (!companyRef || !user || isSavingMessages) return;
    setIsSavingMessages(true);
    try {
      await setDocument(companyRef, {
        whatsappTemplates: JSON.stringify(whatsappTemplates),
        ...(settingsCompanyId === user.uid ? { ownerId: user.uid } : {}),
      }, { merge: true });
      toast({
        title: 'Mensagens salvas',
        description: 'Seus modelos de WhatsApp foram atualizados.',
      });
    } catch {
      toast({ variant: 'destructive', title: 'Não foi possível salvar os modelos' });
    } finally {
      setIsSavingMessages(false);
    }
  };

  const handleOpenWaiterDialog = (waiter: Waiter | null = null) => {
    setEditingWaiter(waiter);
    if (waiter) {
      setWaiterName(waiter.name);
      setWaiterPhone(waiter.phone || '');
      setWaiterPin(waiter.pin);
    } else {
      setWaiterName('');
      setWaiterPhone('');
      setWaiterPin('');
    }
    setIsWaiterDialogOpen(true);
  };

  const handleSaveWaiter = async () => {
    if (!waitersRef || !user || !settingsCompanyId || isSavingWaiter) return;
    
    if (!waiterName.trim() || !waiterPin.trim()) {
      toast({
        variant: 'destructive',
        title: 'Erro',
        description: 'Nome e PIN são obrigatórios.',
      });
      return;
    }

    if (waiterPin.length < 4) {
      toast({
        variant: 'destructive',
        title: 'Erro',
        description: 'O PIN deve ter pelo menos 4 dígitos.',
      });
      return;
    }

    const waiterData: Record<string, unknown> = {
      name: waiterName.trim(),
      pin: waiterPin.trim(),
      isActive: true,
      companyId: settingsCompanyId,
    };

    const phone = waiterPhone.trim();
    if (phone) waiterData.phone = phone;

    setIsSavingWaiter(true);
    try {
      if (editingWaiter) {
        const waiterDocRef = doc(firestore!, 'companies', settingsCompanyId, 'waiters', editingWaiter.id);
        if (!phone) waiterData.phone = deleteField();
        await updateDocument(waiterDocRef, waiterData);
        toast({
          title: 'Garçom Atualizado!',
          description: `${waiterName} foi atualizado com sucesso.`,
        });
        setIsWaiterDialogOpen(false);
        setEditingWaiter(null);
      } else {
        waiterData.createdAt = serverTimestamp();
        await addDocument(waitersRef, waiterData);
        toast({
          title: 'Garçom Adicionado!',
          description: `${waiterName} foi cadastrado com sucesso.`,
        });
        setIsWaiterDialogOpen(false);
      }
    } catch (error) {
      console.error('Erro ao salvar garçom:', error);
      toast({
        variant: 'destructive',
        title: 'Erro ao salvar garçom',
        description: error instanceof Error ? error.message : 'Confira sua conexão e tente novamente.',
      });
    } finally {
      setIsSavingWaiter(false);
    }
  };

  const handleDeleteWaiter = (waiterId: string, waiterName: string) => {
    if (!firestore || !user || !settingsCompanyId) return;
    const waiterDocRef = doc(firestore, 'companies', settingsCompanyId, 'waiters', waiterId);
    deleteDocument(waiterDocRef).then(() => {
      toast({
        title: 'Garçom Excluído',
        description: `${waiterName} foi removido da lista.`,
        variant: 'destructive'
      });
    });
  };

  const handleToggleWaiterStatus = (waiter: Waiter) => {
    if (!firestore || !user || !settingsCompanyId) return;
    const waiterDocRef = doc(firestore, 'companies', settingsCompanyId, 'waiters', waiter.id);
    updateDocument(waiterDocRef, { isActive: !waiter.isActive });
  };

  const handleOpenEmployeeDialog = (employee: Employee | null = null) => {
    setEditingEmployee(employee);
    setEmployeeName(employee?.name || '');
    setEmployeeEmail(employee?.email || '');
    setEmployeePassword('');
    setEmployeeRole(employee?.role === 'admin' ? 'admin' : 'employee');
    setEmployeeAccess(employee?.access || ['dashboard']);
    setIsEmployeeDialogOpen(true);
  };

  const handleSaveEmployee = async () => {
    if (!firestore || !user || !settingsCompanyId) return;
    const email = employeeEmail.trim().toLowerCase();
    if (!employeeName.trim() || !email) {
      toast({ title: 'Preencha os dados', description: 'Nome e e-mail são obrigatórios.', variant: 'destructive' });
      return;
    }
    if (!editingEmployee && employeePassword.length < 8) {
      toast({ title: 'Senha muito curta', description: 'Defina uma senha inicial com pelo menos 8 caracteres.', variant: 'destructive' });
      return;
    }
    if (!/^\S+@\S+\.\S+$/.test(email)) {
      toast({ title: 'E-mail inválido', description: 'Informe um endereço de e-mail válido.', variant: 'destructive' });
      return;
    }
    if (!employeeAccess.length) {
      toast({ title: 'Selecione o acesso', description: 'Libere ao menos uma área para o funcionário.', variant: 'destructive' });
      return;
    }
    const existing = employees?.find(item => item.email?.toLowerCase() === email && item.id !== editingEmployee?.id);
    if (existing) {
      toast({ title: 'E-mail já cadastrado', description: 'Este e-mail já está vinculado à empresa.', variant: 'destructive' });
      return;
    }
    const employeeData = {
      name: employeeName.trim(), email, role: employeeRole,
      access: employeeRole === 'admin' ? employeeAccessOptions.map(option => option.id) : employeeAccess,
      isActive: editingEmployee?.isActive ?? true, companyId: settingsCompanyId,
    };
    try {
      if (editingEmployee) {
        const idToken = await user.getIdToken();
        const response = await fetch('/api/company-employees', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
          body: JSON.stringify({ ...employeeData, employeeId: editingEmployee.id }),
        });
        const responseData = await response.json();
        if (!response.ok) throw new Error(responseData.error || 'Não foi possível atualizar o funcionário.');
      } else {
        const idToken = await user.getIdToken();
        const response = await fetch('/api/company-employees', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
          body: JSON.stringify({ companyId: settingsCompanyId, name: employeeData.name, email, password: employeePassword, role: employeeData.role, access: employeeData.access }),
        });
        const responseData = await response.json();
        if (!response.ok) throw new Error(responseData.error || 'Não foi possível criar o funcionário.');
      }
      toast({ title: editingEmployee ? 'Funcionário atualizado' : 'Funcionário cadastrado', description: `${employeeName.trim()} foi salvo com sucesso.` });
      setIsEmployeeDialogOpen(false);
    } catch (error) {
      toast({ title: 'Não foi possível salvar', description: error instanceof Error ? error.message : 'Verifique suas permissões e tente novamente.', variant: 'destructive' });
    }
  };

  const handleDeleteEmployee = async (employee: Employee) => {
    if (!firestore || !user || !settingsCompanyId) return;
    try {
      await fetch('/api/company-employees', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await user.getIdToken()}` },
        body: JSON.stringify({ companyId: settingsCompanyId, employeeId: employee.id }),
      }).then(async response => { if (!response.ok) throw new Error((await response.json()).error || 'Não foi possível remover.'); });
      toast({ title: 'Funcionário removido', description: `${employee.name || employee.email} perdeu o vínculo com a empresa.` });
    } catch (error) {
      toast({ title: 'Não foi possível remover', description: error instanceof Error ? error.message : 'Tente novamente.', variant: 'destructive' });
    }
  };

  const handleToggleEmployeeStatus = async (employee: Employee) => {
    if (!firestore || !user || !settingsCompanyId) return;
    const nextActive = employee.isActive === false;
    const response = await fetch('/api/company-employees', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await user.getIdToken()}` },
      body: JSON.stringify({ companyId: settingsCompanyId, employeeId: employee.id, isActive: nextActive }),
    });
    if (!response.ok) toast({ title: 'Não foi possível alterar o acesso', description: (await response.json()).error || 'Tente novamente.', variant: 'destructive' });
  };

  const isLoading = isUserLoadingAuth || isLoadingCompany || isLoadingZones || isLoadingPlan || isLoadingWaiters || isLoadingEmployees;

  const weekDays: { key: keyof BusinessHours; label: string }[] = [
    { key: 'monday', label: 'Segunda-feira' },
    { key: 'tuesday', label: 'Terça-feira' },
    { key: 'wednesday', label: 'Quarta-feira' },
    { key: 'thursday', label: 'Quinta-feira' },
    { key: 'friday', label: 'Sexta-feira' },
    { key: 'saturday', label: 'Sábado' },
    { key: 'sunday', label: 'Domingo' },
  ];

  if (isLoading) return <p>Carregando configurações...</p>;
  
  const trialEndDate = companyData?.subscriptionEndDate?.toDate();
  const isTrialExpired = trialEndDate && isAfter(new Date(), trialEndDate);
  const isInactive = companyData?.isActive === false;

  if (isInactive || isTrialExpired) {
    return <SubscriptionView isExpired={isTrialExpired} trialEndDate={trialEndDate} companyData={companyData || undefined} />;
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold tracking-tight">Configurações</h2>
        <p className="text-muted-foreground">Gerencie sua loja e conta.</p>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        <TabsList className="flex flex-wrap w-full justify-start h-auto">
          <TabsTrigger value="profile">Empresa</TabsTrigger>
          <TabsTrigger value="hours">Horários</TabsTrigger>
          <TabsTrigger value="delivery">Entrega</TabsTrigger>
          <TabsTrigger value="payments">Pagamentos</TabsTrigger>

          <TabsTrigger value="notifications">Mensagens</TabsTrigger>
          <TabsTrigger value="waiters">Garçons</TabsTrigger>
          <TabsTrigger value="employees">Funcionários</TabsTrigger>
          <TabsTrigger value="resellers">Revendedores</TabsTrigger>
          <TabsTrigger value="subscription">Assinatura</TabsTrigger>
        </TabsList>

        <TabsContent value="profile">
          <Card>
            <CardHeader>
              <CardTitle>Perfil da Empresa</CardTitle>
              <CardDescription>Atualize as informações e a aparência da sua loja.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="space-y-2">
                <Label htmlFor="store-name">Nome da Loja</Label>
                <Input id="store-name" value={storeName} onChange={(e) => setStoreName(e.target.value)} disabled={isLoading} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="phone">Telefone/WhatsApp</Label>
                <Input id="phone" value={phone} onChange={(e) => setPhone(e.target.value)} disabled={isLoading} />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="company-cnpj">CNPJ</Label>
                  <Input id="company-cnpj" value={cnpj} onChange={(e) => setCnpj(e.target.value)} placeholder="00.000.000/0000-00" maxLength={18} disabled={isLoading} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="company-address">Endereço</Label>
                  <Input id="company-address" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Rua e número" autoComplete="street-address" disabled={isLoading} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="company-city">Cidade</Label>
                  <Input id="company-city" value={city} onChange={(e) => setCity(e.target.value)} autoComplete="address-level2" disabled={isLoading} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="company-state">UF</Label>
                  <Input id="company-state" value={state} onChange={(e) => setState(e.target.value.toUpperCase().slice(0, 2))} placeholder="MG" maxLength={2} autoComplete="address-level1" disabled={isLoading} />
                </div>
                <div className="space-y-2 sm:col-span-2">
                  <Label htmlFor="company-neighborhood">Bairro</Label>
                  <Input id="company-neighborhood" value={neighborhood} onChange={(e) => setNeighborhood(e.target.value)} autoComplete="address-level3" disabled={isLoading} />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="logoUrl">URL da Logo (Link da imagem)</Label>
                <Input id="logoUrl" placeholder="Ex: https://imgur.com/sua-logo.png" value={logoUrl} onChange={(e) => setLogoUrl(e.target.value)} disabled={isLoading} />
                {logoUrl.trim() && <LogoAdjustmentEditor url={logoUrl.trim()} value={logoAdjustments} onChange={setLogoAdjustments} disabled={isLoading || isSaving} />}
                <div className="space-y-1">
                  <p className="text-xs text-muted-foreground">Cole o link direto da imagem (deve terminar em .png, .jpg ou ser um link direto do Google Fotos/Imgur).</p>
                  <p className="text-[10px] text-primary font-medium italic">Dica Google Fotos: Abra a imagem, clique com o botão direito e selecione "Copiar endereço da imagem".</p>
                </div>
              </div>
               <div className="space-y-2">
                <Label htmlFor="average-prep-time">Tempo médio de preparo (minutos)</Label>
                <Input id="average-prep-time" type="number" value={averagePrepTime} onChange={(e) => setAveragePrepTime(Number(e.target.value))} disabled={isLoading} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="number-of-tables">Número de Mesas do Restaurante</Label>
                <Input id="number-of-tables" type="number" value={numberOfTables} onChange={(e) => setNumberOfTables(Number(e.target.value))} min={0} placeholder="Ex: 20" disabled={isLoading} />
                <p className="text-xs text-muted-foreground">Útil para o sistema de garçom via celular.</p>
              </div>
              <div className="flex flex-row items-center justify-between rounded-lg border p-4 bg-primary/5 border-primary/20">
                <div className="space-y-0.5">
                  <Label className="text-base font-bold" htmlFor="comandas-enabled">Ativar Sistema de Comandas (Mesas/Garçom)</Label>
                  <p className="text-sm text-muted-foreground">Habilita a gestão de mesas e pedidos via garçom no painel e no celular.</p>
                </div>
                <Switch id="comandas-enabled" checked={comandasEnabled} onCheckedChange={setComandasEnabled} disabled={isLoading} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="closed-message">Mensagem de loja fechada</Label>
                <Textarea id="closed-message" value={closedMessage} onChange={(e) => setClosedMessage(e.target.value)} placeholder="Estamos fechados no momento..." disabled={isLoading} />
              </div>
              <Separator />
               <div className="space-y-2">
                <Label htmlFor="menu-link">Link do Cardápio (Clientes)</Label>
                <div className="flex items-center gap-2">
                  <Input id="menu-link" value={menuLink} readOnly disabled={isLoading} />
                  <Button variant="outline" size="icon" onClick={() => handleCopyToClipboard(menuLink)} disabled={isLoading}>
                    <Copy className="h-4 w-4" />
                  </Button>
                </div>
              </div>
              {comandasEnabled && (
                <>
                  <Separator />
                  <div className="space-y-2">
                    <Label htmlFor="waiter-link">Link das Comandas (Garçons)</Label>
                    <div className="flex items-center gap-2">
                      <Input id="waiter-link" value={waiterLink} readOnly disabled={isLoading} />
                      <Button variant="outline" size="icon" onClick={() => handleCopyToClipboard(waiterLink)} disabled={isLoading || !waiterLink}>
                        <Copy className="h-4 w-4" />
                      </Button>
                    </div>
                    <p className="text-[10px] text-muted-foreground">Acesso rápido para garçons abrirem mesas e lançarem pedidos.</p>
                  </div>
                </>
              )}
              <Separator />
               <div className="space-y-4">
                 <Label className="text-base" translate="no">Notificações</Label>
                 <div className="flex flex-row items-center justify-between rounded-lg border p-4">
                    <div className="space-y-0.5">
                      <Label className="font-medium" htmlFor="sound-notification">Ativar campainha para novos pedidos</Label>
                      <p className="text-xs text-muted-foreground">Um som de campainha tocará para cada novo pedido.</p>
                    </div>
                    <Switch id="sound-notification" checked={soundNotificationEnabled} onCheckedChange={setSoundNotificationEnabled} disabled={isLoading} />
                  </div>
              </div>
              <Separator />
              <div className="space-y-2">
                <Label className="text-base">Aparência</Label>
                <div className="flex items-center gap-4">
                  <div className="flex items-center gap-2">
                    <Label htmlFor="primary-color">Primária</Label>
                    <Input id="primary-color" type="color" value={primaryColor} onChange={(e) => setPrimaryColor(e.target.value)} className="h-8 w-14 p-1" disabled={isLoading} />
                  </div>
                  <div className="flex items-center gap-2">
                    <Label htmlFor="accent-color">Destaque</Label>
                    <Input id="accent-color" type="color" value={accentColor} onChange={(e) => setAccentColor(e.target.value)} className="h-8 w-14 p-1" disabled={isLoading} />
                  </div>
                </div>
              </div>
            </CardContent>
            <CardFooter>
              <Button onClick={handleSaveChanges} disabled={isLoading || isSaving}>
                {isSaving ? 'Salvando...' : 'Salvar Alterações'}
              </Button>
            </CardFooter>
          </Card>
        </TabsContent>

        <TabsContent value="resellers">
          <Card>
            <CardHeader>
              <CardTitle>Opção de Revendedores</CardTitle>
              <CardDescription>Ative ou desative o gerenciamento de revendedores no menu da sua empresa.</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex flex-row items-center justify-between rounded-lg border p-4 bg-primary/5 border-primary/20">
                <div className="space-y-0.5">
                  <Label className="text-base font-bold" htmlFor="resellers-enabled-settings">Ativar Revendedores</Label>
                  <p className="text-sm text-muted-foreground">Quando ativado, a opção Revendedores aparece no menu principal.</p>
                </div>
                <Switch id="resellers-enabled-settings" checked={resellersEnabled} onCheckedChange={setResellersEnabled} disabled={isLoading} />
              </div>
              <p className="mt-3 text-xs text-muted-foreground">A opção aparece no menu quando estiver ativada.</p>
            </CardContent>
            <CardFooter>
              <Button onClick={handleSaveResellersEnabled} disabled={isLoading || isSaving}>
                {isSaving ? 'Salvando...' : 'Salvar Alterações'}
              </Button>
            </CardFooter>
          </Card>
        </TabsContent>

        <TabsContent value="hours">
          <Card>
            <CardHeader>
              <CardTitle>Horário de Funcionamento</CardTitle>
              <CardDescription>Defina os horários no fuso de Brasília. Um turno de 00:00 a 01:50 vale para a madrugada do dia selecionado. Se o fechamento for antes da abertura (ex.: 18:00 a 02:00), o turno termina no dia seguinte. Após alterar, clique em Salvar Horários.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {weekDays.map(({ key, label }, index) => {
                const dayConfig = businessHours[key];
                const slots = dayConfig?.slots || [{ openTime: dayConfig?.openTime || '', closeTime: dayConfig?.closeTime || '' }];
                
                return (
                <div key={`${key}-${index}`} className="flex flex-col sm:flex-row sm:items-start justify-between rounded-lg border p-4 gap-4">
                  <div className="flex items-center gap-4 mt-2">
                    <Switch checked={dayConfig?.isOpen} onCheckedChange={(checked) => handleHoursChange(key, 'isOpen', checked)} id={`switch-${key}-${index}`} disabled={isLoading} />
                    <Label htmlFor={`switch-${key}-${index}`} className="w-24 font-bold">{label}</Label>
                  </div>
                  
                  <div className="flex flex-col gap-2 flex-1 items-end">
                    {slots.map((slot, slotIndex) => (
                        <div key={slotIndex} className="flex items-center gap-2 w-full sm:w-auto">
                            <Input type="time" value={slot.openTime} onChange={(e) => handleSlotChange(key, slotIndex, 'openTime', e.target.value)} disabled={!dayConfig?.isOpen || isLoading} className="w-24 sm:w-32" />
                            <span className="text-muted-foreground">às</span>
                            <Input type="time" value={slot.closeTime} onChange={(e) => handleSlotChange(key, slotIndex, 'closeTime', e.target.value)} disabled={!dayConfig?.isOpen || isLoading} className="w-24 sm:w-32" />
                            {slots.length > 1 && (
                                <Button variant="ghost" size="icon" onClick={() => handleRemoveSlot(key, slotIndex)} disabled={!dayConfig?.isOpen || isLoading} className="h-8 w-8 text-destructive">
                                    <Trash2 className="h-4 w-4" />
                                </Button>
                            )}
                        </div>
                    ))}
                    {dayConfig?.isOpen && (
                        <Button variant="ghost" size="sm" onClick={() => handleAddSlot(key)} disabled={isLoading} className="text-xs h-7 mt-1 mr-8 sm:mr-0">
                            + Adicionar turno
                        </Button>
                    )}
                  </div>
                </div>
              )})}
            </CardContent>
            <CardFooter>
              <Button onClick={handleSaveHours} disabled={isLoading}>Salvar Horários</Button>
            </CardFooter>
          </Card>
        </TabsContent>

        <TabsContent value="delivery">
          <Dialog open={isZoneDialogOpen} onOpenChange={(open) => { setIsZoneDialogOpen(open); if(!open) { setEditingZoneId(null); setNewNeighborhood(''); setNewFee(''); setNewTime(''); } }}>
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <CardTitle>Áreas de Entrega</CardTitle>
                  <DialogTrigger asChild>
                    <Button size="sm" className="gap-1" disabled={isLoadingCompany} onClick={() => { setEditingZoneId(null); setNewNeighborhood(''); setNewFee(''); setNewTime(''); }}><PlusCircle className="h-4 w-4" /> Adicionar Bairro</Button>
                  </DialogTrigger>
                </div>
              </CardHeader>
              <CardContent>
                <div className="overflow-x-auto">
                  <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Bairro</TableHead>
                      <TableHead>Taxa</TableHead>
                      <TableHead>Tempo</TableHead>
                      <TableHead>Ativo</TableHead>
                      <TableHead></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {!isLoading && deliveryZones?.map((zone) => (
                      <TableRow key={zone.id}>
                        <TableCell className="font-medium">{zone.neighborhood}</TableCell>
                        <TableCell>R${zone.deliveryFee.toFixed(2)}</TableCell>
                        <TableCell>{zone.deliveryTime} min</TableCell>
                        <TableCell><Switch checked={zone.isActive} onCheckedChange={(checked) => handleZoneIsActiveChange(zone, checked)} /></TableCell>
                        <TableCell className="text-right whitespace-nowrap">
                          <Button variant="ghost" size="icon" onClick={() => handleEditZone(zone)}><Edit className="h-4 w-4 text-primary" /></Button>
                          <Button variant="ghost" size="icon" onClick={() => handleDeleteZone(zone.id)}><Trash2 className="h-4 w-4 text-destructive" /></Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
            </Card>
            <DialogContent>
              <DialogHeader><DialogTitle>{editingZoneId ? 'Editar Bairro' : 'Adicionar Bairro'}</DialogTitle></DialogHeader>
              <div className="grid gap-4 py-4">
                <Input placeholder="Bairro" value={newNeighborhood} onChange={(e) => setNewNeighborhood(e.target.value)} />
                <Input placeholder="Taxa (R$)" type="number" value={newFee} onChange={(e) => setNewFee(e.target.value)} />
                <Input placeholder="Tempo (min)" type="number" value={newTime} onChange={(e) => setNewTime(e.target.value)} />
              </div>
              <DialogFooter><Button onClick={handleAddZone}>Salvar</Button></DialogFooter>
            </DialogContent>
          </Dialog>
        </TabsContent>

        <TabsContent value="payments">
          <Card>
            <CardHeader>
              <CardTitle>Métodos de Pagamento</CardTitle>
              <CardDescription>Escolha quais formas de pagamento sua loja aceita.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between rounded-lg border p-4">
                <Label htmlFor="pay-cash">Dinheiro</Label>
                <Switch id="pay-cash" checked={paymentMethods.cash} onCheckedChange={(checked) => handlePaymentMethodChange('cash', checked)} />
              </div>
              {paymentMethods.cash && (
                <div className="flex items-center space-x-2 pl-4">
                  <Checkbox id="ask-change" checked={paymentMethods.cashAskForChange} onCheckedChange={handleCashAskForChange} />
                  <Label htmlFor="ask-change" className="text-sm font-normal">Perguntar se precisa de troco ao cliente</Label>
                </div>
              )}
              <div className="flex items-center justify-between rounded-lg border p-4">
                <Label htmlFor="pay-pix">PIX</Label>
                <Switch id="pay-pix" checked={paymentMethods.pix} onCheckedChange={(checked) => handlePaymentMethodChange('pix', checked)} />
              </div>
              {paymentMethods.pix && (
                <div className="flex flex-col space-y-2 pl-4">
                  <Label htmlFor="pix-key" className="text-sm font-normal">Chave PIX (Opcional)</Label>
                  <Input id="pix-key" placeholder="Ex: email@dominio.com, CPF, Telefone..." value={pixKey} onChange={(e) => setPixKey(e.target.value)} disabled={isLoading} />
                </div>
              )}
              <div className="flex items-center justify-between rounded-lg border p-4">
                <Label htmlFor="pay-credit">Cartão de Crédito</Label>
                <Switch id="pay-credit" checked={paymentMethods.credit} onCheckedChange={(checked) => handlePaymentMethodChange('credit', checked)} />
              </div>
              <div className="flex items-center justify-between rounded-lg border p-4">
                <Label htmlFor="pay-debit">Cartão de Débito</Label>
                <Switch id="pay-debit" checked={paymentMethods.debit} onCheckedChange={(checked) => handlePaymentMethodChange('debit', checked)} />
              </div>
            </CardContent>
            <CardFooter>
              <Button onClick={handleSavePayments} disabled={isLoading}>Salvar Configurações de Pagamento</Button>
            </CardFooter>
          </Card>
        </TabsContent>


        <TabsContent value="notifications">
          <Card>
            <CardHeader>
              <CardTitle>Modelos de Mensagens (WhatsApp)</CardTitle>
              <CardDescription>Customize as mensagens automáticas enviadas aos clientes. Use <code className="bg-muted px-1">{`{cliente}`}</code> e <code className="bg-muted px-1">{`{pedido_id}`}</code> para dados dinâmicos.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="space-y-2">
                <Label htmlFor="msg-received">Pedido em Preparo</Label>
                <Textarea id="msg-received" value={whatsappTemplates.received} onChange={(e) => setWhatsappTemplates({...whatsappTemplates, received: e.target.value})} disabled={isLoading || isSavingMessages} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="msg-delivery">Saiu para Entrega</Label>
                <Textarea id="msg-delivery" value={whatsappTemplates.delivery} onChange={(e) => setWhatsappTemplates({...whatsappTemplates, delivery: e.target.value})} disabled={isLoading || isSavingMessages} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="msg-ready">Pronto para Retirada</Label>
                <Textarea id="msg-ready" value={whatsappTemplates.ready} onChange={(e) => setWhatsappTemplates({...whatsappTemplates, ready: e.target.value})} disabled={isLoading || isSavingMessages} />
              </div>
            </CardContent>
            <CardFooter>
              <Button onClick={handleSaveMessages} disabled={isLoading || isSavingMessages}>Salvar Modelos</Button>
            </CardFooter>
          </Card>
        </TabsContent>

        <TabsContent value="waiters">
          <Dialog open={isWaiterDialogOpen} onOpenChange={(open) => { setIsWaiterDialogOpen(open); if(!open) setEditingWaiter(null); }}>
            <Card>
              <CardHeader>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <CardTitle>Gerenciamento de Garçons</CardTitle>
                    <CardDescription>Adicione e gerencie os garçons que usarão o sistema.</CardDescription>
                  </div>
                  <Button size="sm" className="gap-1 w-full sm:w-auto" disabled={!comandasEnabled || isLoading} onClick={() => handleOpenWaiterDialog()}>
                    <PlusCircle className="h-4 w-4" /> Adicionar Garçom
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                {!comandasEnabled ? (
                  <Alert className="mb-4 bg-primary/5 border-primary/20">
                    <AlertTitle>Sistema de Comandas Desativado</AlertTitle>
                    <AlertDescription>
                      Para utilizar o acesso de garçom, ative o Sistema de Comandas na aba Empresa.
                    </AlertDescription>
                  </Alert>
                ) : (
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Nome</TableHead>
                          <TableHead>Telefone</TableHead>
                          <TableHead>PIN</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead className="text-right">Ações</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {!isLoadingWaiters && waiters?.length === 0 && (
                          <TableRow>
                            <TableCell colSpan={5} className="text-center text-muted-foreground py-8">
                              Nenhum garçom cadastrado.
                            </TableCell>
                          </TableRow>
                        )}
                        {!isLoadingWaiters && waiters?.map((waiter) => (
                          <TableRow key={waiter.id}>
                            <TableCell className="font-medium">{waiter.name}</TableCell>
                            <TableCell>{waiter.phone || '-'}</TableCell>
                            <TableCell>••••</TableCell>
                            <TableCell>
                              <Switch 
                                checked={waiter.isActive} 
                                onCheckedChange={() => handleToggleWaiterStatus(waiter)} 
                              />
                            </TableCell>
                            <TableCell className="text-right whitespace-nowrap">
                              <Button variant="ghost" size="icon" onClick={() => handleOpenWaiterDialog(waiter)}>
                                <Edit className="h-4 w-4 text-primary" />
                              </Button>
                              <Button variant="ghost" size="icon" onClick={() => handleDeleteWaiter(waiter.id, waiter.name)}>
                                <Trash2 className="h-4 w-4 text-destructive" />
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CardContent>
            </Card>

            <DialogContent>
              <DialogHeader>
                <DialogTitle>{editingWaiter ? 'Editar Garçom' : 'Adicionar Garçom'}</DialogTitle>
                <DialogDescription>Defina os dados de acesso para o garçom.</DialogDescription>
              </DialogHeader>
              <div className="grid gap-4 py-4">
                <div className="space-y-2">
                  <Label htmlFor="waiter-name">Nome do Garçom *</Label>
                  <Input id="waiter-name" placeholder="Ex: João Silva" value={waiterName} onChange={(e) => setWaiterName(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="waiter-phone">Telefone (Opcional)</Label>
                  <Input id="waiter-phone" placeholder="Ex: 11999999999" value={waiterPhone} onChange={(e) => setWaiterPhone(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="waiter-pin">PIN de Acesso (Senha numérica) *</Label>
                  <Input id="waiter-pin" type="number" placeholder="Mínimo 4 dígitos" value={waiterPin} onChange={(e) => setWaiterPin(e.target.value)} />
                </div>
              </div>
              <DialogFooter>
                <Button onClick={handleSaveWaiter} disabled={isSavingWaiter}>
                  {isSavingWaiter ? 'Salvando...' : 'Salvar'}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </TabsContent>

        <TabsContent value="employees">
          <Dialog open={isEmployeeDialogOpen} onOpenChange={(open) => { setIsEmployeeDialogOpen(open); if (!open) setEditingEmployee(null); }}>
            <Card>
              <CardHeader>
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <CardTitle>Funcionários e limites de acesso</CardTitle>
                    <CardDescription>Cadastre membros da equipe e escolha as áreas disponíveis para cada conta.</CardDescription>
                  </div>
                  <Button size="sm" className="gap-2" onClick={() => handleOpenEmployeeDialog()}>
                    <PlusCircle className="h-4 w-4" /> Cadastrar funcionário
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                <Alert className="mb-4">
                  <UserRound className="h-4 w-4" />
                  <AlertTitle>Acesso pela conta do funcionário</AlertTitle>
              <AlertDescription>Cadastre o e-mail e defina uma senha inicial. Depois, o funcionário poderá entrar com esses dados.</AlertDescription>
                </Alert>
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader><TableRow><TableHead>Funcionário</TableHead><TableHead>Perfil</TableHead><TableHead>Áreas liberadas</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Ações</TableHead></TableRow></TableHeader>
                    <TableBody>
                      {employees?.filter(employee => employee.id !== user?.uid).map(employee => (
                        <TableRow key={employee.id}>
                          <TableCell><div className="font-medium">{employee.name || 'Sem nome'}</div><div className="text-xs text-muted-foreground">{employee.email}</div></TableCell>
                          <TableCell>{employee.role === 'admin' ? 'Administrador' : 'Funcionário'}</TableCell>
                          <TableCell className="max-w-xs text-xs text-muted-foreground">{employee.role === 'admin' ? 'Todas as áreas' : (employee.access || []).map(id => employeeAccessOptions.find(option => option.id === id)?.label).filter(Boolean).join(', ') || 'Nenhuma área'}</TableCell>
                          <TableCell><Switch checked={employee.isActive !== false} onCheckedChange={() => handleToggleEmployeeStatus(employee)} aria-label={`Ativar ${employee.name}`} /></TableCell>
                          <TableCell className="text-right whitespace-nowrap">
                            <Button variant="ghost" size="icon" onClick={() => handleOpenEmployeeDialog(employee)} aria-label={`Editar ${employee.name}`}><Edit className="h-4 w-4 text-primary" /></Button>
                            <Button variant="ghost" size="icon" onClick={() => handleDeleteEmployee(employee)} aria-label={`Remover ${employee.name}`}><Trash2 className="h-4 w-4 text-destructive" /></Button>
                          </TableCell>
                        </TableRow>
                      ))}
                      {!isLoadingEmployees && !employees?.some(employee => employee.id !== user?.uid) && <TableRow><TableCell colSpan={5} className="py-8 text-center text-muted-foreground">Nenhum funcionário cadastrado.</TableCell></TableRow>}
                    </TableBody>
                  </Table>
                </div>
              </CardContent>
            </Card>
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
              <DialogHeader><DialogTitle>{editingEmployee ? 'Editar funcionário' : 'Cadastrar funcionário'}</DialogTitle><DialogDescription>Informe os dados, crie a senha inicial e escolha quais áreas do sistema a conta pode acessar.</DialogDescription></DialogHeader>
              <div className="grid gap-4 py-2">
                <div className="space-y-2"><Label htmlFor="employee-name">Nome completo</Label><Input id="employee-name" value={employeeName} onChange={event => setEmployeeName(event.target.value)} placeholder="Ex.: Maria Silva" /></div>
                <div className="space-y-2"><Label htmlFor="employee-email">E-mail da conta DeliveryHub</Label><Input id="employee-email" type="email" value={employeeEmail} onChange={event => setEmployeeEmail(event.target.value)} placeholder="maria@empresa.com" /></div>
                {!editingEmployee && <div className="space-y-2"><Label htmlFor="employee-password">Senha inicial</Label><Input id="employee-password" type="password" autoComplete="new-password" value={employeePassword} onChange={event => setEmployeePassword(event.target.value)} placeholder="Mínimo 8 caracteres" /><p className="text-xs text-muted-foreground">Compartilhe a senha inicial com o funcionário para que ele possa entrar.</p></div>}
                <div className="flex items-center justify-between rounded-lg border p-3"><div><Label htmlFor="employee-admin">Administrador</Label><p className="text-xs text-muted-foreground">Libera todas as áreas do painel.</p></div><Switch id="employee-admin" checked={employeeRole === 'admin'} onCheckedChange={checked => setEmployeeRole(checked ? 'admin' : 'employee')} /></div>
                <div className="space-y-2"><Label>Limite de acesso</Label><div className="grid grid-cols-2 gap-2 rounded-lg border p-3">{employeeAccessOptions.map(option => <label key={option.id} className="flex items-center gap-2 text-sm"><Checkbox checked={employeeRole === 'admin' || employeeAccess.includes(option.id)} disabled={employeeRole === 'admin'} onCheckedChange={checked => setEmployeeAccess(current => checked ? [...new Set([...current, option.id])] : current.filter(id => id !== option.id))} />{option.label}</label>)}</div></div>
              </div>
              <DialogFooter><Button onClick={handleSaveEmployee}>{editingEmployee ? 'Salvar alterações' : 'Cadastrar funcionário'}</Button></DialogFooter>
            </DialogContent>
          </Dialog>
        </TabsContent>

        <TabsContent value="subscription">
             <Card>
                <CardHeader>
                    <CardTitle>Sua Assinatura</CardTitle>
                    <CardDescription>Gerencie seus pagamentos e plano atual.</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                    <div className="flex items-center justify-between p-4 border rounded-xl bg-primary/5 border-primary/20">
                         <div>
                            <p className="text-sm text-muted-foreground">Plano Atual</p>
                            <p className="text-xl font-bold bg-gradient-to-r from-primary to-accent bg-clip-text text-transparent">
                                {planData?.name || (companyData?.planId === 'trial' ? 'Período de Teste' : 'Bronze')}
                            </p>
                         </div>
                         <div className="text-right">
                             <p className="text-sm text-muted-foreground">Expira em</p>
                             <p className="font-medium">{trialEndDate ? format(trialEndDate, 'dd/MM/yyyy') : '--/--/----'}</p>
                         </div>
                    </div>
                    
                    <Alert className="border-primary/20 bg-primary/5">
                        <CheckCircle className="h-4 w-4 text-primary" />
                        <AlertTitle className="text-primary font-bold">Assinatura Ativa</AlertTitle>
                        <AlertDescription className="text-muted-foreground">
                            Seu acesso está liberado. Quando sua assinatura estiver próxima do fim, novas opções de renovação aparecerão aqui.
                        </AlertDescription>
                    </Alert>
                </CardContent>
                <CardFooter>
                    <p className="text-xs text-muted-foreground">Fale com o suporte para mudanças de plano.</p>
                </CardFooter>
             </Card>
        </TabsContent>
      </Tabs>

      <Card className="border-destructive/20 bg-destructive/5">
        <CardHeader>
          <CardTitle className="text-destructive">Zona de Perigo</CardTitle>
          <CardDescription>Ações irreversíveis para sua conta.</CardDescription>
        </CardHeader>
        <CardContent>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="destructive">Excluir minha Loja e Dados</Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Você tem certeza absoluta?</AlertDialogTitle>
                <AlertDialogDescription>
                  Esta ação não pode ser desfeita. Isso excluirá permanentemente sua loja, 
                  todos os produtos, pedidos e removerá seu acesso ao sistema.
                </AlertDialogDescription>
              </AlertDialogHeader>
              
              <div className="py-3">
                <Label htmlFor="delete-reason" className="text-sm font-medium mb-2 block text-foreground">
                  Por favor, informe o motivo da exclusão para confirmar:
                </Label>
                <Textarea 
                  id="delete-reason" 
                  value={deleteReason} 
                  onChange={(e) => setDeleteReason(e.target.value)} 
                  placeholder="Ex: Vou fechar a loja, estou migrando de sistema..." 
                  className="resize-none"
                  rows={2}
                />
              </div>

              <div className="space-y-2 pb-3">
                <Label htmlFor="delete-admin-password">Senha do administrador da empresa</Label>
                <Input
                  id="delete-admin-password"
                  type="password"
                  autoComplete="current-password"
                  value={deleteAdminPassword}
                  onChange={(event) => setDeleteAdminPassword(event.target.value)}
                  placeholder="Digite a senha para confirmar"
                />
                <p className="text-xs text-muted-foreground">A senha será validada pelo Firebase antes da exclusão.</p>
              </div>

              <AlertDialogFooter>
                <AlertDialogCancel onClick={() => { setDeleteReason(''); setDeleteAdminPassword(''); }}>Cancelar</AlertDialogCancel>
                <AlertDialogAction 
                  disabled={deleteReason.trim().length < 5 || !deleteAdminPassword || isDeletingCompany}
                  className="bg-destructive text-destructive-foreground hover:bg-destructive/90 disabled:opacity-50" 
                  onClick={handleDeleteCompany}>
                  {isDeletingCompany ? 'Validando e excluindo…' : 'Confirmar exclusão'}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </CardContent>
      </Card>
    </div>
  );
}
