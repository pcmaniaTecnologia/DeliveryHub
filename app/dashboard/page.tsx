'use client';

import { LoadingScreen } from '@/components/LoadingScreen';

import {
  Banknote, CreditCard, DollarSign, Package, PieChart, Landmark,
  ShoppingCart, Users, Printer, ShieldCheck,
  ArrowDownCircle, ArrowUpCircle, XCircle, Loader2, Lock, AlertCircle, TrendingUp, BarChart3
} from 'lucide-react';
import Link from 'next/link';
import {
  Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter,
} from '@/components/ui/card';
import {
  Bar, BarChart, ResponsiveContainer, XAxis, YAxis, Tooltip, Legend,
} from 'recharts';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ChartContainer, ChartTooltipContent } from '@/components/ui/chart';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog';
import {
  useUser, useFirestore, useCollection, useMemoFirebase, useDoc,
  addDocument, updateDocument,
} from '@/firebase';
import { useDashboardCompany } from './layout';
import { collection, query, where, limit, doc, type Timestamp, serverTimestamp } from 'firebase/firestore';
import { useState, useMemo } from 'react';
import { subDays, format, startOfDay, endOfDay, isWithinInterval } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { DateRange } from 'react-day-picker';
import { cn } from '@/lib/utils';
import { Separator } from '@/components/ui/separator';
import { useToast } from '@/hooks/use-toast';
import { parseSalesByPaymentMethod, categorizePayment, calculateCashDrawerBalance } from '@/lib/finance-utils';

// ─── Types ───────────────────────────────────────────────────────────────────

type Order = {
  id: string;
  customerId: string;
  orderDate: Timestamp;
  status: 'Novo' | 'Aguardando pagamento' | 'Em preparo' | 'Pronto para retirada' | 'Saiu para entrega' | 'Entregue' | 'Cancelado';
  totalAmount: number;
  paymentMethod: string;
  customerName?: string;
  deliveryType?: string;
  orderItems?: {
    productId: string;
    productName: string;
    quantity: number;
    unitPrice: number;
  }[];
};

type Product = {
  id: string;
  name: string;
  stock: number;
  stockControlEnabled?: boolean;
  categoryId: string;
}

type Category = {
  id: string;
  name: string;
}

type SalesByPaymentMethod = {
  cash: number;
  pix: number;
  credit: number;
  debit: number;
  crediario: number;
};

type CashSession = {
  id: string;
  status: string;
  openingBalance: number;
  totalWithdrawals?: number;
  openedAt: Timestamp;
};

const chartConfig = {
  sales: { label: 'Vendas', color: 'hsl(var(--primary))' },
};

// ─── Sub-component ───────────────────────────────────────────────────────────

function RecentOrdersTable({ orders }: { orders: Order[] }) {
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Cliente</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="text-right">Total</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {orders.map(order => (
            <TableRow key={order.id}>
              <TableCell>
                <div className="font-medium">{order.customerName || 'Cliente Anônimo'}</div>
                <div className="hidden text-sm text-muted-foreground md:inline">{order.customerId.substring(0, 10)}...</div>
              </TableCell>
              <TableCell>
                <Badge variant={order.status === 'Cancelado' ? 'destructive' : 'default'} className="whitespace-nowrap">
                  {order.status}
                </Badge>
              </TableCell>
              <TableCell className="text-right">
                R${order.totalAmount.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

// ─── Main Page ───────────────────────────────────────────────────────────────

export default function DashboardPage() {
  const { user, isUserLoading } = useUser();
  const { companyId, access } = useDashboardCompany();
  const activeCompanyId = companyId || user?.uid;
  const firestore = useFirestore();
  const { toast } = useToast();

  // ── Orders ──────────────────────────────────────────────────────────────
  const ordersRef = useMemoFirebase(() => {
    if (!firestore || !activeCompanyId || (access && !access.some(area => ['dashboard', 'orders', 'sales', 'comandas'].includes(area)))) return null;
    const thirtyDaysAgo = subDays(new Date(), 30);
    return query(
        collection(firestore, `companies/${activeCompanyId}/orders`),
        where('orderDate', '>=', thirtyDaysAgo)
    );
  }, [firestore, activeCompanyId, access]);
  const { data: orders, isLoading: isLoadingOrders } = useCollection<Order>(ordersRef);

  // ── Products ────────────────────────────────────────────────────────────
  const productsRef = useMemoFirebase(() => {
    if (!firestore || !activeCompanyId) return null;
    return collection(firestore, `companies/${activeCompanyId}/products`);
  }, [firestore, activeCompanyId]);
  const { data: products, isLoading: isLoadingProducts } = useCollection<Product>(productsRef);

  // ── Categories ──────────────────────────────────────────────────────────
  const categoriesRef = useMemoFirebase(() => {
    if (!firestore || !activeCompanyId) return null;
    return collection(firestore, `companies/${activeCompanyId}/categories`);
  }, [firestore, activeCompanyId]);
  const { data: categories } = useCollection<Category>(categoriesRef);

  // ── Admin Check ─────────────────────────────────────────────────────────
  const adminRef = useMemoFirebase(() => {
    if (!firestore || !user?.uid) return null;
    return doc(firestore, 'roles_admin', user.uid);
  }, [firestore, user?.uid]);
  const { data: adminData, isLoading: isLoadingAdmin } = useDoc(adminRef);

  // ── Cashier Session ─────────────────────────────────────────────────────
  const openSessionRef = useMemoFirebase(() => {
    if (!firestore || !activeCompanyId) return null;
    return query(
      collection(firestore, `companies/${activeCompanyId}/cashier_sessions`),
      where('status', '==', 'open'),
      limit(1)
    );
  }, [firestore, activeCompanyId]);
  const { data: openSessions } = useCollection<CashSession>(openSessionRef);
  const currentCashSession = openSessions?.[0] ?? null;

  // ── Modal State: Sangria ────────────────────────────────────────────────
  const [isSangriaOpen, setIsSangriaOpen] = useState(false);
  const [sangriaAmount, setSangriaAmount] = useState('');
  const [sangriaDesc, setSangriaDesc] = useState('');
  const [sangriaPaymentMethod, setSangriaPaymentMethod] = useState('Dinheiro');
  const [isSavingSangria, setIsSavingSangria] = useState(false);

  // ── Modal State: Suprimento ─────────────────────────────────────────────
  const [isSuprimentoOpen, setIsSuprimentoOpen] = useState(false);
  const [suprimentoAmount, setSuprimentoAmount] = useState('');
  const [suprimentoDesc, setSuprimentoDesc] = useState('');
  const [isSavingSuprimento, setIsSavingSuprimento] = useState(false);

  // ── Modal State: Fechar Caixa ───────────────────────────────────────────
  const [isCloseOpen, setIsCloseOpen] = useState(false);
  const [closingActual, setClosingActual] = useState('');
  const [closingNote, setClosingNote] = useState('');
  const [isSavingClose, setIsSavingClose] = useState(false);

  // ── Date Filter ─────────────────────────────────────────────────────────
  const [activePreset, setActivePreset] = useState<'today' | 'week' | 'month' | null>('today');
  const [dateRange, setDateRange] = useState<DateRange | undefined>({
    from: startOfDay(new Date()),
    to: endOfDay(new Date()),
  });

  // ── Cashier Transactions ────────────────────────────────────────────────
  const sessionTransactionsRef = useMemoFirebase(() => {
    if (!firestore || !activeCompanyId || !currentCashSession) return null;
    return query(
      collection(firestore, `companies/${activeCompanyId}/cashier_transactions`),
      where('sessionId', '==', currentCashSession.id)
    );
  }, [firestore, activeCompanyId, currentCashSession?.id]);
  const periodTransactionsRef = useMemoFirebase(() => {
    if (!firestore || !activeCompanyId) return null;
    if (!dateRange?.from) return null;
    return query(collection(firestore, `companies/${activeCompanyId}/cashier_transactions`),
      where('timestamp', '>=', startOfDay(dateRange.from)),
      where('timestamp', '<=', endOfDay(dateRange.to || dateRange.from))
    );
  }, [firestore, activeCompanyId, dateRange?.from, dateRange?.to]);
  const { data: rawTransactions, isLoading: isLoadingTransactions } = useCollection<any>(sessionTransactionsRef);
  const { data: periodTransactions } = useCollection<any>(periodTransactionsRef);

  const cashDrawerExpected = useMemo(() => {
    if (!currentCashSession || isLoadingTransactions || !rawTransactions) return null;
    const sessionTransactions = rawTransactions.filter((transaction: any) => transaction.sessionId === currentCashSession.id);
    return calculateCashDrawerBalance(currentCashSession.openingBalance || 0, sessionTransactions);
  }, [currentCashSession, isLoadingTransactions, rawTransactions]);

  const handlePresetChange = (preset: 'today' | 'week' | 'month') => {
    setActivePreset(preset);
    const now = new Date();
    let fromDate: Date;
    switch (preset) {
      case 'week': fromDate = startOfDay(subDays(now, 6)); break;
      case 'month': fromDate = startOfDay(subDays(now, 29)); break;
      default: fromDate = startOfDay(now); break;
    }
    setDateRange({ from: fromDate, to: endOfDay(now) });
  };

  const handleDateRangeChange = (range: DateRange | undefined) => {
    if (range) {
      setDateRange({
        from: range.from ? startOfDay(range.from) : undefined,
        to: range.to ? endOfDay(range.to) : range.from ? endOfDay(range.from) : undefined,
      });
      setActivePreset(null);
    }
  };

  // ── Cashier Handlers ────────────────────────────────────────────────────

  const handleSangria = async () => {
    const amount = parseFloat(sangriaAmount.replace(',', '.'));
    if (isNaN(amount) || amount <= 0 || !firestore || !user?.uid || !currentCashSession) return;
    setIsSavingSangria(true);
    try {
      const transRef = collection(firestore, `companies/${activeCompanyId}/cashier_transactions`);
      await addDocument(transRef, {
        sessionId: currentCashSession.id,
        type: 'withdrawal',
        amount,
        description: sangriaDesc.trim() || 'Sangria de Caixa',
        paymentMethod: sangriaPaymentMethod,
        timestamp: serverTimestamp(),
      });
      const sessDocRef = doc(firestore, `companies/${activeCompanyId}/cashier_sessions`, currentCashSession.id);
      await updateDocument(sessDocRef, {
        totalWithdrawals: (currentCashSession.totalWithdrawals || 0) + amount,
      });
      toast({ title: '✅ Sangria registrada!', description: `R$ ${amount.toFixed(2)} retirado do caixa.` });
      setSangriaAmount(''); setSangriaDesc(''); setIsSangriaOpen(false);
      setSangriaPaymentMethod('Dinheiro');
    } catch {
      toast({ variant: 'destructive', title: 'Erro ao registrar sangria' });
    }
    setIsSavingSangria(false);
  };

  const handleSuprimento = async () => {
    const amount = parseFloat(suprimentoAmount.replace(',', '.'));
    if (isNaN(amount) || amount <= 0 || !firestore || !user?.uid || !currentCashSession) return;
    setIsSavingSuprimento(true);
    try {
      const transRef = collection(firestore, `companies/${activeCompanyId}/cashier_transactions`);
      await addDocument(transRef, {
        sessionId: currentCashSession.id,
        type: 'deposit',
        amount,
        description: suprimentoDesc.trim() || 'Suprimento de Caixa',
        paymentMethod: 'Dinheiro',
        timestamp: serverTimestamp(),
      });
      toast({ title: '✅ Suprimento registrado!', description: `R$ ${amount.toFixed(2)} adicionado ao caixa.` });
      setSuprimentoAmount(''); setSuprimentoDesc(''); setIsSuprimentoOpen(false);
    } catch {
      toast({ variant: 'destructive', title: 'Erro ao registrar suprimento' });
    }
    setIsSavingSuprimento(false);
  };

  const handleCloseCashier = async () => {
    if (!firestore || !user?.uid || !currentCashSession || cashDrawerExpected === null) return;
    if (!closingActual.trim() || !Number.isFinite(Number(closingActual)) || Number(closingActual) < 0) {
      toast({ variant: 'destructive', title: 'Valor contado inválido', description: 'Informe o valor contado na gaveta antes de fechar.' });
      return;
    }
    setIsSavingClose(true);
    try {
      const actual = Math.round(Number(closingActual) * 100) / 100;
      const sessDocRef = doc(firestore, `companies/${activeCompanyId}/cashier_sessions`, currentCashSession.id);
      await updateDocument(sessDocRef, {
        status: 'closed',
        closedAt: serverTimestamp(),
        closedBy: user.uid,
        closingBalanceExpected: cashDrawerExpected,
        closingBalanceActual: actual,
        note: closingNote,
      });
      const transRef = collection(firestore, `companies/${activeCompanyId}/cashier_transactions`);
      await addDocument(transRef, {
        sessionId: currentCashSession.id,
        type: 'closing',
        amount: actual,
        description: 'Fechamento de Caixa',
        timestamp: serverTimestamp(),
      });
      toast({ title: '🔒 Caixa Fechado!', description: `Saldo conferido: R$ ${actual.toFixed(2)}` });
      setClosingActual(''); setClosingNote(''); setIsCloseOpen(false);
    } catch {
      toast({ variant: 'destructive', title: 'Erro ao fechar caixa' });
    }
    setIsSavingClose(false);
  };

  // ── Data Calculations ───────────────────────────────────────────────────

  const {
    totalSales, totalDeposits, totalWithdrawals, totalOrders, avgTicket, pendingOrders, deliveryCustomers,
    salesChartData, recentOrdersWithDetails, salesByPaymentMethod,
    topProducts, lowStockProducts
  } = useMemo(() => {
    const empty = {
      totalSales: 0, totalDeposits: 0, totalWithdrawals: 0, totalOrders: 0, avgTicket: 0, pendingOrders: 0,
      deliveryCustomers: 0,
      salesChartData: [], recentOrdersWithDetails: [],
      salesByPaymentMethod: { cash: 0, pix: 0, credit: 0, debit: 0, crediario: 0 },
      topProducts: [], lowStockProducts: []
    };
    if (!orders) return empty;

    const filteredOrders = orders.filter(order => {
      if (!dateRange?.from) return false;
      const orderDate = order.orderDate.toDate();
      const toDate = dateRange.to || dateRange.from;
      return isWithinInterval(orderDate, { start: dateRange.from, end: toDate });
    });

    const successfulOrders = filteredOrders.filter(o => o.status !== 'Cancelado');
    const totalSales = successfulOrders.reduce((s, o) => s + o.totalAmount, 0);
    const totalOrders = successfulOrders.length;
    const avgTicket = totalOrders > 0 ? totalSales / totalOrders : 0;
    const pendingOrders = orders.filter(o =>
      ['Novo', 'Aguardando pagamento', 'Em preparo'].includes(o.status)
    ).length;
    
    const deliveryCustomers = new Set(
        filteredOrders
            .filter(o => o.deliveryType === 'Delivery' && o.customerId && o.customerId !== 'anonymous')
            .map(o => o.customerId)
    ).size;

    const salesByPaymentMethod = parseSalesByPaymentMethod(successfulOrders);
    
    let totalDeposits = 0;
    let totalWithdrawals = 0;
    if (periodTransactions) {
        periodTransactions.forEach(t => {
            const val = Number(t.amount) || 0;
            const category = categorizePayment(t.paymentMethod || 'Dinheiro');
            if (t.type === 'deposit') {
                totalDeposits += val;
                if (category && category !== 'crediario') {
                    salesByPaymentMethod[category] = Math.round((salesByPaymentMethod[category] + val) * 100) / 100;
                }
            } else if (t.type === 'withdrawal') {
                totalWithdrawals += val;
                if (category && category !== 'crediario') {
                    salesByPaymentMethod[category] = Math.round((salesByPaymentMethod[category] - val) * 100) / 100;
                }
            }
        });
    }

    const salesChartData = Array.from({ length: 7 }).map((_, i) => {
      const date = subDays(new Date(), i);
      const dayStart = startOfDay(date);
      const dayEnd = endOfDay(date);
      const daySales = orders
        .filter(o => isWithinInterval(o.orderDate.toDate(), { start: dayStart, end: dayEnd }) && o.status !== 'Cancelado')
        .reduce((s, o) => s + o.totalAmount, 0);
      return { date: format(date, 'dd/MM', { locale: ptBR }), Vendas: daySales };
    }).reverse();

    const recentOrdersWithDetails = [...orders]
      .sort((a, b) => b.orderDate.toDate().getTime() - a.orderDate.toDate().getTime())
      .slice(0, 5);

    // ── Top Products Logic ──
    const productStats: { [key: string]: { name: string, quantity: number, total: number } } = {};
    filteredOrders.forEach(order => {
        (order.orderItems || []).forEach(item => {
            if (!productStats[item.productId]) {
                productStats[item.productId] = { name: item.productName || 'Produto s/ Nome', quantity: 0, total: 0 };
            }
            productStats[item.productId].quantity += (item.quantity || 0);
            productStats[item.productId].total += (item.quantity * item.unitPrice) || 0;
        });
    });

    const topProducts = Object.values(productStats)
        .sort((a, b) => b.quantity - a.quantity)
        .slice(0, 5);

    // ── Low Stock Logic ──
    const lowStockProducts = (products || [])
        .filter(p => p.stockControlEnabled && (Number(p.stock) || 0) <= 0)
        .map(p => ({
            ...p,
            categoryName: categories?.find(c => c.id === p.categoryId)?.name || 'Sem Categoria'
        }))
        .slice(0, 5);

    return { totalSales, totalDeposits, totalWithdrawals, totalOrders, avgTicket, pendingOrders, deliveryCustomers, salesChartData, recentOrdersWithDetails, salesByPaymentMethod, topProducts, lowStockProducts };
  }, [orders, products, categories, dateRange, periodTransactions]);

  const totalReceived = salesByPaymentMethod.cash + salesByPaymentMethod.pix
    + salesByPaymentMethod.credit + salesByPaymentMethod.debit;

  // Dashboard cards have safe empty-state fallbacks. Keep ancillary Firestore
  // reads (orders, products and admin role) from trapping the entire page in a spinner.
  const isLoading = isUserLoading;

  const dateRangeLabel = useMemo(() => {
    if (!dateRange?.from) return '';
    const from = format(dateRange.from, 'P', { locale: ptBR });
    const to = dateRange.to ? format(dateRange.to, 'P', { locale: ptBR }) : from;
    return from === to ? `(${from})` : `(${from} — ${to})`;
  }, [dateRange]);

  const handlePrint = () => {
    const fc = (v: number) => `R$ ${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const html = `<html><head><title>Fechamento de Caixa</title>
      <style>body{font-family:Arial,sans-serif;margin:20px}h2,h3{text-align:center}
      .item{display:flex;justify-content:space-between;padding:5px 0;border-bottom:1px dashed #ccc}
      .total{display:flex;justify-content:space-between;font-weight:bold;font-size:1.2em;padding-top:10px;border-top:2px solid #000}
      </style></head><body>
      <h2>Fechamento de Caixa</h2><h3>${dateRangeLabel.replace(/[()]/g, '')}</h3>
      <div class="item"><span>Dinheiro</span><span>${fc(salesByPaymentMethod.cash)}</span></div>
      <div class="item"><span>PIX</span><span>${fc(salesByPaymentMethod.pix)}</span></div>
      <div class="item"><span>Cartão de Crédito</span><span>${fc(salesByPaymentMethod.credit)}</span></div>
      <div class="item"><span>Cartão de Débito</span><span>${fc(salesByPaymentMethod.debit)}</span></div>
      <div class="item"><span>Crediário (a receber)</span><span>${fc(salesByPaymentMethod.crediario)}</span></div>
      <div class="item"><span>Suprimentos</span><span>${fc(totalDeposits)}</span></div>
      <div class="item"><span>Sangrias</span><span>${fc(totalWithdrawals)}</span></div>
      <div class="total"><span>Total recebido</span><span>${fc(totalReceived)}</span></div>
      <script>window.print();window.onafterprint=()=>window.close();</script>
      </body></html>`;
    const w = window.open('', '_blank');
    if (w) { w.document.write(html); w.document.close(); }
  };

  if (isLoading) {
    return <LoadingScreen />;
  }

  // ── Render ──────────────────────────────────────────────────────────────

  return (
    <div className="space-y-6">

      {/* ══════════ MODAL: SANGRIA ══════════ */}
      <Dialog open={isSangriaOpen} onOpenChange={setIsSangriaOpen}>
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ArrowDownCircle className="h-5 w-5 text-rose-500" /> Sangria de Caixa
            </DialogTitle>
            <DialogDescription>Registre uma saída do caixa na espécie selecionada.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <div className="space-y-2">
              <Label>Valor da Sangria</Label>
              <div className="relative">
                <span className="absolute left-3 top-2.5 text-muted-foreground text-sm">R$</span>
                <Input type="number" className="pl-9 text-lg font-bold" placeholder="0.00"
                  value={sangriaAmount} onChange={e => setSangriaAmount(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && handleSangria()} autoFocus />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="sangria-payment-method">Espécie</Label>
              <Select value={sangriaPaymentMethod} onValueChange={setSangriaPaymentMethod}>
                <SelectTrigger id="sangria-payment-method">
                  <SelectValue placeholder="Selecione a espécie" />
                </SelectTrigger>
                <SelectContent>
                  {['Cartão de Crédito', 'PIX', 'Cartão de Débito', 'Dinheiro'].map(method => (
                    <SelectItem key={method} value={method}>{method}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Motivo</Label>
              <Input placeholder="Ex: Pagamento fornecedor, troco..." value={sangriaDesc}
                onChange={e => setSangriaDesc(e.target.value)} onKeyDown={e => e.key === 'Enter' && handleSangria()} />
            </div>
            {!currentCashSession && (
              <div className="flex items-center gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-sm">
                <Lock className="h-4 w-4 shrink-0" />
                <span>Abra o caixa primeiro em <strong>Controle de Caixa</strong>.</span>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsSangriaOpen(false)}>Cancelar</Button>
            <Button variant="destructive" onClick={handleSangria} disabled={isSavingSangria || !sangriaAmount || !currentCashSession}>
              {isSavingSangria ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <ArrowDownCircle className="h-4 w-4 mr-2" />}
              Confirmar Sangria
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ══════════ MODAL: SUPRIMENTO ══════════ */}
      <Dialog open={isSuprimentoOpen} onOpenChange={setIsSuprimentoOpen}>
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ArrowUpCircle className="h-5 w-5 text-emerald-500" /> Suprimento de Caixa
            </DialogTitle>
            <DialogDescription>Registre uma entrada de dinheiro no caixa (reforço).</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <div className="space-y-2">
              <Label>Valor do Suprimento</Label>
              <div className="relative">
                <span className="absolute left-3 top-2.5 text-muted-foreground text-sm">R$</span>
                <Input type="number" className="pl-9 text-lg font-bold" placeholder="0.00"
                  value={suprimentoAmount} onChange={e => setSuprimentoAmount(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && handleSuprimento()} autoFocus />
              </div>
            </div>
            <div className="space-y-2">
              <Label>Descrição</Label>
              <Input placeholder="Ex: Troco inicial, reforço..." value={suprimentoDesc}
                onChange={e => setSuprimentoDesc(e.target.value)} onKeyDown={e => e.key === 'Enter' && handleSuprimento()} />
            </div>
            {!currentCashSession && (
              <div className="flex items-center gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-sm">
                <Lock className="h-4 w-4 shrink-0" />
                <span>Abra o caixa primeiro em <strong>Controle de Caixa</strong>.</span>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsSuprimentoOpen(false)}>Cancelar</Button>
            <Button className="bg-emerald-600 hover:bg-emerald-700 text-white" onClick={handleSuprimento}
              disabled={isSavingSuprimento || !suprimentoAmount || !currentCashSession}>
              {isSavingSuprimento ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <ArrowUpCircle className="h-4 w-4 mr-2" />}
              Confirmar Suprimento
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ══════════ MODAL: FECHAR CAIXA ══════════ */}
      <Dialog open={isCloseOpen} onOpenChange={setIsCloseOpen}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <XCircle className="h-5 w-5 text-rose-600" /> Fechamento de Caixa
            </DialogTitle>
            <DialogDescription>Informe o valor físico contado na gaveta para encerrar a sessão.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            {/* Resumo de vendas */}
            <div className="bg-muted/50 p-4 rounded-xl border space-y-2">
              <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Resumo do Período {dateRangeLabel}
              </p>
              <div className="grid grid-cols-2 gap-y-1.5 text-sm">
                <span className="text-muted-foreground flex items-center gap-1"><Banknote className="h-3.5 w-3.5" />Dinheiro:</span>
                <span className="font-semibold text-right">R$ {salesByPaymentMethod.cash.toFixed(2)}</span>
                <span className="text-muted-foreground flex items-center gap-1"><Landmark className="h-3.5 w-3.5" />PIX:</span>
                <span className="font-semibold text-right">R$ {salesByPaymentMethod.pix.toFixed(2)}</span>
                <span className="text-muted-foreground flex items-center gap-1"><CreditCard className="h-3.5 w-3.5" />Crédito:</span>
                <span className="font-semibold text-right">R$ {salesByPaymentMethod.credit.toFixed(2)}</span>
                <span className="text-muted-foreground flex items-center gap-1"><CreditCard className="h-3.5 w-3.5" />Débito:</span>
                <span className="font-semibold text-right">R$ {salesByPaymentMethod.debit.toFixed(2)}</span>
              </div>
              <Separator />
              {currentCashSession && (
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">Troco Inicial (Abertura):</span>
                    <span className="font-medium text-right">R$ {(currentCashSession.openingBalance || 0).toFixed(2)}</span>
                  </div>
              )}
              <div className="flex justify-between text-sm">
                <span>Vendas em Dinheiro:</span>
                <span className="font-medium text-right">+ R$ {salesByPaymentMethod.cash.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span>Entradas Extras (Fiado/Reforço):</span>
                <span className="font-medium text-emerald-600 text-right">+ R$ {totalDeposits.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span>Saídas (Sangrias/Despesas):</span>
                <span className="font-medium text-rose-600 text-right">- R$ {totalWithdrawals.toFixed(2)}</span>
              </div>
              <div className="flex justify-between font-bold text-base pt-1">
                <span>Saldo Esperado na Gaveta:</span>
                <span className="text-primary">R$ {(cashDrawerExpected ?? 0).toFixed(2)}</span>
              </div>
            </div>
            <div className="space-y-2">
              <Label className="text-base font-semibold">Valor Contado na Gaveta (R$)</Label>
              <Input type="number" className="text-xl h-12 font-bold" placeholder="0.00"
                value={closingActual} onChange={e => setClosingActual(e.target.value)} autoFocus />
              {closingActual && !isNaN(parseFloat(closingActual)) && cashDrawerExpected !== null && (
                <p className={cn("text-sm font-medium", Math.round((Number(closingActual) - cashDrawerExpected) * 100) === 0 ? "text-emerald-600" : "text-rose-600")}>
                  {Math.round((Number(closingActual) - cashDrawerExpected) * 100) === 0
                    ? '✅ Conferido'
                    : Math.round((Number(closingActual) - cashDrawerExpected) * 100) > 0
                      ? `⚠️ Sobra: R$ ${((Number(closingActual) - cashDrawerExpected)).toFixed(2)}`
                      : `⚠️ Falta: R$ ${(cashDrawerExpected - Number(closingActual)).toFixed(2)}`}
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label>Observações (opcional)</Label>
              <Input value={closingNote} onChange={e => setClosingNote(e.target.value)} placeholder="Ex: Conferido sem divergências..." />
            </div>
            {!currentCashSession && (
              <div className="flex items-center gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-sm">
                <Lock className="h-4 w-4 shrink-0" />
                <span>Nenhuma sessão de caixa aberta no momento.</span>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsCloseOpen(false)}>Cancelar</Button>
            <Button variant="destructive" className="font-bold px-6" onClick={handleCloseCashier}
              disabled={isSavingClose || !currentCashSession || cashDrawerExpected === null || !closingActual.trim()}>
              {isSavingClose ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <XCircle className="h-4 w-4 mr-2" />}
              Encerrar Sessão
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ══════════ ADMIN BANNER ══════════ */}
      {adminData && (
        <Card className="bg-destructive/10 border-destructive">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-destructive">
              <ShieldCheck /> Acesso de Administrador
            </CardTitle>
            <CardDescription className="text-destructive/80">
              Você tem acesso ao painel de administração da plataforma.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <p>Use o painel do administrador para gerenciar todas as empresas, visualizar relatórios globais e supervisionar a plataforma.</p>
            <p className="text-sm text-destructive/90 mt-2">Logado como: <strong>{user?.email}</strong></p>
          </CardContent>
          <CardFooter>
            <Link href="/admin"><Button variant="destructive">Ir para o Painel do Admin</Button></Link>
          </CardFooter>
        </Card>
      )}

      {/* ══════════ PAINEL DE AÇÕES DO CAIXA ══════════ */}
      <Card className={cn(
        "border-2 shadow-sm transition-all",
        currentCashSession
          ? "border-emerald-200 bg-gradient-to-r from-emerald-50 via-background to-background"
          : "border-amber-200 bg-gradient-to-r from-amber-50 via-background to-background"
      )}>
        <CardHeader className="pb-0">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className={cn(
                "w-10 h-10 rounded-full flex items-center justify-center shadow-sm shrink-0",
                currentCashSession ? "bg-emerald-500 text-white" : "bg-amber-400 text-white"
              )}>
                <Banknote className="h-5 w-5" />
              </div>
              <div>
                <CardTitle className="text-base flex items-center gap-2">
                  {currentCashSession ? (
                    <><span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse inline-block" /> Caixa Aberto</>
                  ) : (
                    <><span className="w-2 h-2 rounded-full bg-amber-400 inline-block" /> Caixa Fechado</>
                  )}
                </CardTitle>
                <CardDescription className="text-xs">
                  {currentCashSession
                    ? `Sessão ativa — Troco Inicial: R$ ${currentCashSession.openingBalance?.toFixed(2) ?? '0.00'}`
                    : 'Vá em Controle de Caixa para abrir uma sessão'}
                </CardDescription>
              </div>
            </div>
            {currentCashSession && (
              <Link href="/dashboard/cashier" className="sm:ml-auto">
                <Button variant="outline" size="sm" className="gap-2 border-primary/30 font-semibold text-primary hover:bg-primary/10">
                  <BarChart3 className="h-4 w-4" /> Controle do Caixa
                </Button>
              </Link>
            )}
          </div>
        </CardHeader>
        <CardContent className="pt-4">
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              className="gap-2 border-rose-200 text-rose-600 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-300 font-semibold"
              onClick={() => setIsSangriaOpen(true)}
              disabled={!currentCashSession}
            >
              <ArrowDownCircle className="h-4 w-4" /> Sangria
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="gap-2 border-emerald-200 text-emerald-600 hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-300 font-semibold"
              onClick={() => setIsSuprimentoOpen(true)}
              disabled={!currentCashSession}
            >
              <ArrowUpCircle className="h-4 w-4" /> Suprimento
            </Button>
            <Button
              variant="outline"
              size="sm"
              className={cn("gap-2 border-red-300 text-red-600 hover:bg-red-50 hover:text-red-700 hover:border-red-400 font-semibold", currentCashSession ? "sm:ml-auto" : "")}
              onClick={() => setIsCloseOpen(true)}
              disabled={!currentCashSession}
            >
              <XCircle className="h-4 w-4" /> Fechar Caixa
            </Button>
            
            {!currentCashSession && (
              <Link href="/dashboard/cashier" className="sm:ml-auto">
                <Button size="sm" className="bg-amber-500 hover:bg-amber-600 text-white font-bold">
                  Abrir Caixa Agora
                </Button>
              </Link>
            )}
          </div>
        </CardContent>
      </Card>

      {/* ══════════ HEADER + FILTROS ══════════ */}
      <div>
        <div className="flex flex-col gap-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div><p className="mb-1 text-xs font-semibold uppercase tracking-[0.16em] text-primary">Visão geral</p><h2 className="text-3xl font-bold tracking-tight">Seu negócio em números</h2><p className="mt-1 text-sm text-muted-foreground">Acompanhe os pedidos, as vendas e os resultados da sua empresa.</p></div>
            {/* Botões de atalho */}
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <Button size="sm" onClick={() => handlePresetChange('today')} variant={activePreset === 'today' ? 'default' : 'outline'} className="text-xs">Hoje</Button>
              <Button size="sm" onClick={() => handlePresetChange('week')} variant={activePreset === 'week' ? 'default' : 'outline'} className="text-xs">Últimos 7 dias</Button>
              <Button size="sm" onClick={() => handlePresetChange('month')} variant={activePreset === 'month' ? 'default' : 'outline'} className="text-xs">Últimos 30 dias</Button>
            </div>
          </div>
          {/* Inputs de data */}
          <div className="flex flex-wrap items-end gap-2 sm:gap-3">
            <div className="flex flex-col gap-1 w-[calc(50%-4px)] sm:w-auto">
              <Label className="text-xs text-muted-foreground">De</Label>
              <Input
                type="date"
                className="w-full sm:w-[150px]"
                value={dateRange?.from ? format(dateRange.from, 'yyyy-MM-dd') : ''}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val) {
                    const [y, m, d] = val.split('-').map(Number);
                    const newFrom = startOfDay(new Date(y, m - 1, d));
                    setDateRange(prev => ({ from: newFrom, to: prev?.to && prev.to >= newFrom ? prev.to : endOfDay(newFrom) }));
                    setActivePreset(null);
                  }
                }}
              />
            </div>
            <div className="flex flex-col gap-1 w-[calc(50%-4px)] sm:w-auto">
              <Label className="text-xs text-muted-foreground">Até</Label>
              <Input
                type="date"
                className="w-full sm:w-[150px]"
                value={dateRange?.to ? format(dateRange.to, 'yyyy-MM-dd') : ''}
                min={dateRange?.from ? format(dateRange.from, 'yyyy-MM-dd') : undefined}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val) {
                    const [y, m, d] = val.split('-').map(Number);
                    setDateRange(prev => ({ from: prev?.from, to: endOfDay(new Date(y, m - 1, d)) }));
                    setActivePreset(null);
                  }
                }}
              />
            </div>
            {dateRange?.from && dateRange?.to && (
              <p className="text-xs text-muted-foreground pb-1 w-full sm:w-auto">
                {format(dateRange.from, "dd/MM/yyyy", { locale: ptBR })} → {format(dateRange.to, "dd/MM/yyyy", { locale: ptBR })}
              </p>
            )}
          </div>
        </div>

        {/* KPI Cards */}
        <div className="workspace-metrics grid gap-3 grid-cols-1 min-[420px]:grid-cols-2 md:grid-cols-3 xl:grid-cols-5 mt-5">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Total de Vendas {dateRangeLabel}</CardTitle>
              <DollarSign className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">R${totalSales.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Total de Pedidos {dateRangeLabel}</CardTitle>
              <ShoppingCart className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent><div className="text-2xl font-bold">+{totalOrders}</div></CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Ticket Médio {dateRangeLabel}</CardTitle>
              <Package className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">R${avgTicket.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Pedidos Pendentes</CardTitle>
              <Users className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent><div className="text-2xl font-bold">{pendingOrders}</div></CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Clientes Cadastrados</CardTitle>
              <ShieldCheck className="h-4 w-4 text-primary" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-primary">+{deliveryCustomers}</div>
              <p className="text-[10px] text-muted-foreground mt-1">no delivery (período)</p>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* ══════════ CHART + FECHAMENTO ══════════ */}
      <div className="grid gap-4 grid-cols-1 lg:grid-cols-7">
        <Card className="lg:col-span-4">
          <CardHeader><CardTitle>Visão Geral de Vendas (Últimos 7 dias)</CardTitle></CardHeader>
          <CardContent className="pl-2">
            <ChartContainer config={chartConfig} className="h-[350px] w-full">
                <BarChart data={salesChartData}>
                  <XAxis dataKey="date" stroke="#888888" fontSize={12} tickLine={false} axisLine={false} />
                  <YAxis stroke="#888888" fontSize={12} tickLine={false} axisLine={false} tickFormatter={v => `R$${v}`} />
                  <Tooltip content={<ChartTooltipContent />} />
                  <Legend />
                  <Bar dataKey="Vendas" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} name="Vendas" />
                </BarChart>
            </ChartContainer>
          </CardContent>
        </Card>

        <div className="lg:col-span-3">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <PieChart className="h-5 w-5 text-muted-foreground" />
                Fechamento de Caixa {dateRangeLabel}
              </CardTitle>
              <CardDescription>Valores recebidos no período; o crediário fica separado como valor a receber.</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                {[
                  { label: 'Dinheiro', value: salesByPaymentMethod.cash, Icon: Banknote },
                  { label: 'PIX', value: salesByPaymentMethod.pix, Icon: Landmark },
                  { label: 'Cartão de Crédito', value: salesByPaymentMethod.credit, Icon: CreditCard },
                  { label: 'Cartão de Débito', value: salesByPaymentMethod.debit, Icon: CreditCard },
                  { label: 'Crediário (a receber)', value: salesByPaymentMethod.crediario, Icon: DollarSign },
                ].map(({ label, value, Icon }) => (
                  <div key={label} className="flex items-center">
                    <Icon className="h-5 w-5 mr-3 text-muted-foreground" />
                    <span className="flex-1">{label}</span>
                    <span className="font-medium">R$ {value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                  </div>
                ))}
                <Separator />
                <div className="flex items-center">
                  <ArrowDownCircle className="mr-3 h-5 w-5 text-emerald-600" />
                  <span className="flex-1">Suprimentos</span>
                  <span className="font-medium text-emerald-600">+ R$ {totalDeposits.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                </div>
                <div className="flex items-center">
                  <ArrowUpCircle className="mr-3 h-5 w-5 text-rose-600" />
                  <span className="flex-1">Sangrias</span>
                  <span className="font-medium text-rose-600">- R$ {totalWithdrawals.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                </div>
              </div>
            </CardContent>
            <CardFooter className="flex-col items-stretch space-y-2">
              <Separator />
              <div className="flex items-center font-bold text-lg pt-2">
                <DollarSign className="h-5 w-5 mr-3" />
                <span className="flex-1">Total recebido</span>
                <span>R$ {totalReceived.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
              </div>
              <Button variant="outline" className="w-full" onClick={handlePrint}>
                <Printer className="mr-2 h-4 w-4" /> Imprimir
              </Button>
            </CardFooter>
          </Card>
        </div>
      </div>

      {/* ══════════ PEDIDOS RECENTES + RANKING ══════════ */}
      <div className="grid gap-4 grid-cols-1 lg:grid-cols-7">
        <Card className="lg:col-span-4">
            <CardHeader className="flex flex-row items-center justify-between">
                <div>
                    <CardTitle>Pedidos Recentes</CardTitle>
                    <CardDescription>Últimas movimentações de vendas.</CardDescription>
                </div>
                <Link href="/dashboard/orders">
                    <Button variant="ghost" size="sm" className="text-xs">Ver Todos</Button>
                </Link>
            </CardHeader>
            <CardContent>
                <RecentOrdersTable orders={recentOrdersWithDetails} />
            </CardContent>
        </Card>

        <Card className="lg:col-span-3">
            <CardHeader className="flex flex-row items-center justify-between">
                <div>
                    <CardTitle className="text-lg flex items-center gap-2">
                        <TrendingUp className="h-5 w-5 text-primary" />
                        Mais Vendidos
                    </CardTitle>
                    <CardDescription>Top 5 produtos {dateRangeLabel}.</CardDescription>
                </div>
                <Package className="h-5 w-5 text-muted-foreground opacity-30" />
            </CardHeader>
            <CardContent>
                <div className="overflow-x-auto">
                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead className="text-[10px] uppercase">Produto</TableHead>
                                <TableHead className="text-[10px] uppercase text-right">Qtd</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {topProducts.map((p, idx) => (
                                <TableRow key={idx}>
                                    <TableCell className="text-xs font-medium py-2">{p.name}</TableCell>
                                    <TableCell className="text-right font-bold text-xs py-2">{p.quantity}</TableCell>
                                </TableRow>
                            ))}
                            {topProducts.length === 0 && (
                                <TableRow>
                                    <TableCell colSpan={2} className="text-center py-6 text-muted-foreground italic text-xs">
                                        Sem dados no período.
                                    </TableCell>
                                </TableRow>
                            )}
                        </TableBody>
                    </Table>
                </div>
            </CardContent>
        </Card>
      </div>

      {/* ══════════ ESTOQUE CRÍTICO ══════════ */}
      {lowStockProducts.length > 0 && (
        <Card className="border-t-4 border-t-destructive shadow-md">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
                <div className="flex items-center gap-3">
                    <div className="bg-destructive/10 p-2 rounded-full">
                        <AlertCircle className="h-5 w-5 text-destructive" />
                    </div>
                    <div>
                        <CardTitle className="text-lg text-destructive">Estoque Crítico (Atenção!)</CardTitle>
                        <CardDescription>Produtos com estoque zerado ou negativo que precisam de reposição.</CardDescription>
                    </div>
                </div>
                <Link href="/dashboard/products">
                    <Button variant="outline" size="sm" className="text-destructive border-destructive/20 hover:bg-destructive/5">
                        Repor Estoque
                    </Button>
                </Link>
            </CardHeader>
            <CardContent>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 mt-2">
                    {lowStockProducts.map(p => (
                        <div key={p.id} className="flex items-center justify-between p-3 rounded-lg border bg-muted/30">
                            <div>
                                <p className="font-bold text-sm">{p.name}</p>
                                <p className="text-[10px] text-muted-foreground uppercase">{p.categoryName}</p>
                            </div>
                            <div className="text-right">
                                <Badge variant="destructive" className="font-black text-xs">
                                    {p.stock}
                                </Badge>
                            </div>
                        </div>
                    ))}
                    {products && products.filter(p => p.stockControlEnabled && (Number(p.stock) || 0) <= 0).length > 5 && (
                        <div className="flex items-center justify-center p-3 rounded-lg border border-dashed text-muted-foreground text-xs italic">
                            E mais {products.filter(p => p.stockControlEnabled && (Number(p.stock) || 0) <= 0).length - 5} produtos...
                        </div>
                    )}
                </div>
            </CardContent>
        </Card>
      )}
    </div>
  );
}
