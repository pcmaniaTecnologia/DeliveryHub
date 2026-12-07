
'use client';

import { useState, useMemo } from 'react';
import { useUser, useFirestore, useCollection, useMemoFirebase } from '@/firebase';
import { collection, type Timestamp, query, where } from 'firebase/firestore';
import { useDashboardCompany } from '../layout';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { 
    BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, 
    PieChart, Pie, Cell, Legend, AreaChart, Area 
} from 'recharts';
import { DollarSign, Truck, Store, ClipboardList, Wallet, TrendingUp, TrendingDown, Calendar, AlertCircle, Package, BarChart3, PieChart as PieChartIcon, Activity, Bike, Ticket, Sparkles, ArrowUpRight, CircleDollarSign } from 'lucide-react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { format, startOfDay, endOfDay, isWithinInterval, subDays, parseISO } from 'date-fns';
import { ptBR } from 'date-fns/locale';

type Order = {
    id: string;
    totalAmount: number;
    paymentMethod: string;
    payments?: { method: string, amount: number }[];
    deliveryType: string;
    origin?: string;
    status: string;
    notes?: string;
    orderDate: Timestamp;
    orderItems?: {
        productId: string;
        productName: string;
        quantity: number;
        unitPrice: number;
    }[];
    courierId?: string;
    courierName?: string;
    deliveryFee?: number;
    courierEarnedFee?: number;
}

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

type Payable = {
    id: string;
    description: string;
    amount: number;
    category?: string;
    status: 'pendente' | 'pago';
    dueDate?: Timestamp;
    createdAt?: Timestamp;
    paidAt?: Timestamp;
}

const COLORS = ['#0088FE', '#00C49F', '#FFBB28', '#FF8042', '#8884d8', '#82ca9d'];
const PAYMENT_COLORS: { [key: string]: string } = {
    'Dinheiro': '#10b981',
    'PIX': '#06b6d4',
    'Cartão de Crédito': '#f59e0b',
    'Cartão de Débito': '#f43f5e',
    'Outros': '#64748b'
};

export default function ReportsPage() {
    const { user, isUserLoading } = useUser();
    const firestore = useFirestore();
    const { companyId: linkedCompanyId } = useDashboardCompany();
    const activeCompanyId = linkedCompanyId || user?.uid;

    const [startDate, setStartDate] = useState(format(subDays(new Date(), 7), 'yyyy-MM-dd'));
    const [endDate, setEndDate] = useState(format(new Date(), 'yyyy-MM-dd'));

    const ordersRef = useMemoFirebase(() => {
        if (!firestore || !activeCompanyId) return null;
        const start = startOfDay(parseISO(startDate));
        const end = endOfDay(parseISO(endDate));
        if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || start > end) return null;
        return query(
            collection(firestore, `companies/${activeCompanyId}/orders`),
            where('orderDate', '>=', start),
            where('orderDate', '<=', end)
        );
    }, [firestore, activeCompanyId, startDate, endDate]);

    const { data: orders, isLoading } = useCollection<Order>(ordersRef);

    const productsRef = useMemoFirebase(() => {
        if (!firestore || !activeCompanyId) return null;
        return collection(firestore, `companies/${activeCompanyId}/products`);
    }, [firestore, activeCompanyId]);

    const { data: products, isLoading: isLoadingProducts } = useCollection<Product>(productsRef);

    const categoriesRef = useMemoFirebase(() => {
        if (!firestore || !activeCompanyId) return null;
        return collection(firestore, `companies/${activeCompanyId}/categories`);
    }, [firestore, activeCompanyId]);

    const { data: categories } = useCollection<Category>(categoriesRef);

    const payablesRef = useMemoFirebase(() => {
        if (!firestore || !activeCompanyId) return null;
        return collection(firestore, `companies/${activeCompanyId}/payables`);
    }, [firestore, activeCompanyId]);

    const { data: payables, isLoading: isLoadingPayables } = useCollection<Payable>(payablesRef);

    const mapMethodName = (name: string) => {
        const n = (name || '').toLowerCase();
        if (n.includes('dinheiro')) return 'Dinheiro';
        if (n.includes('pix')) return 'PIX';
        if (n.includes('crédito') || n.includes('credito')) return 'Cartão de Crédito';
        if (n.includes('débito') || n.includes('debito')) return 'Cartão de Débito';
        return 'Outros';
    };

    const reportData = useMemo(() => {
        if (!orders) return null;

        const start = startOfDay(parseISO(startDate));
        const end = endOfDay(parseISO(endDate));

        const filtered = orders.filter(order => {
            const date = order.orderDate.toDate();
            const isInRange = isWithinInterval(date, { start, end });
            const isFinished = ['Entregue', 'Finalizado', 'Entregue à mesa', 'Saiu para entrega', 'Aguardando retirada'].includes(order.status);
            return isInRange && isFinished;
        });

        const normalizeStr = (s: string | undefined) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

        const byType = {
            deliveryOnly: filtered.filter(o => normalizeStr(o.deliveryType) === 'delivery').reduce((sum, o) => sum + o.totalAmount, 0),
            retiradaOnly: filtered.filter(o => normalizeStr(o.deliveryType) === 'retirada').reduce((sum, o) => sum + o.totalAmount, 0),
            balcao: filtered.filter(o => (normalizeStr(o.deliveryType) === 'balcao' || normalizeStr(o.origin) === 'pdv') && o.notes !== 'Venda de Ficha Rápida').reduce((sum, o) => sum + o.totalAmount, 0),
            comanda: filtered.filter(o => normalizeStr(o.deliveryType) === 'mesa' || normalizeStr(o.origin) === 'comanda').reduce((sum, o) => sum + o.totalAmount, 0),
            fichas: filtered.filter(o => o.notes === 'Venda de Ficha Rápida').reduce((sum, o) => sum + o.totalAmount, 0),
            fichasCount: filtered.filter(o => o.notes === 'Venda de Ficha Rápida').reduce((sum, o) => {
                const qtd = (o.orderItems || []).reduce((q, i) => q + (i.quantity || 0), 0);
                return sum + qtd;
            }, 0),
        };

        // Totals
        const totalFaturamento = byType.deliveryOnly + byType.retiradaOnly + byType.balcao + byType.comanda + byType.fichas;

        // Payment Distribution - Normalization
        const paymentsMap: { [key: string]: number } = {
            'Dinheiro': 0,
            'PIX': 0,
            'Cartão de Crédito': 0,
            'Cartão de Débito': 0,
            'Outros': 0
        };

        filtered.forEach(o => {
            if (o.payments && o.payments.length > 0) {
                o.payments.forEach(p => {
                    const method = mapMethodName(p.method);
                    paymentsMap[method] += (p.amount || 0);
                });
            } else {
                const str = o.paymentMethod || '';
                if (str.includes('|')) {
                    const parts = str.split('|');
                    parts.forEach(part => {
                        const match = part.match(/(.*?):\s*R\$\s*([\d,.]+)/);
                        if (match) {
                            const method = mapMethodName(match[1]);
                            const amount = parseFloat(match[2].replace(',', '.'));
                            paymentsMap[method] += isNaN(amount) ? 0 : amount;
                        } else {
                            const method = mapMethodName(part);
                            paymentsMap[method] += (o.totalAmount / parts.length);
                        }
                    });
                } else {
                    const method = mapMethodName(str);
                    paymentsMap[method] += o.totalAmount;
                }
            }
        });

        const paymentsData = Object.entries(paymentsMap)
            .filter(([_, value]) => value > 0)
            .map(([name, value]) => ({ name, value }));

        // Daily Faturamento Chart
        const dailyMap: { [key: string]: number } = {};
        filtered.forEach(o => {
            const day = format(o.orderDate.toDate(), 'dd/MM');
            dailyMap[day] = (dailyMap[day] || 0) + o.totalAmount;
        });
        const dailyData = Object.entries(dailyMap).map(([date, total]) => ({ date, total }))
            .sort((a, b) => {
                const [da, ma] = a.date.split('/').map(Number);
                const [db, mb] = b.date.split('/').map(Number);
                return (ma * 100 + da) - (mb * 100 + db);
            });

        // Type Distribution for Bar Chart
        const typeData = [
            { name: 'Delivery', value: byType.deliveryOnly },
            { name: 'Retirada', value: byType.retiradaOnly },
            { name: 'Balcão', value: byType.balcao },
            { name: 'Comandas', value: byType.comanda },
        ];

        // Top Products Logic
        const productStats: { [key: string]: { name: string, quantity: number, total: number } } = {};
        filtered.forEach(order => {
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
            .slice(0, 10);

        // Low Stock Logic
        const lowStockProducts = (products || [])
            .filter(p => p.stockControlEnabled && (Number(p.stock) || 0) <= 0)
            .map(p => ({
                ...p,
                categoryName: categories?.find(c => c.id === p.categoryId)?.name || 'Sem Categoria'
            }));

        // Courier Stats
        const courierStats: { [key: string]: { name: string, deliveries: number, totalFee: number } } = {};
        filtered.forEach(order => {
            if (order.courierId && order.status === 'Entregue') {
                if (!courierStats[order.courierId]) {
                    courierStats[order.courierId] = { name: order.courierName || 'Entregador', deliveries: 0, totalFee: 0 };
                }
                courierStats[order.courierId].deliveries += 1;
                courierStats[order.courierId].totalFee += (order.courierEarnedFee !== undefined ? order.courierEarnedFee : (order.deliveryFee || 0));
            }
        });
        const courierData = Object.values(courierStats).sort((a, b) => b.totalFee - a.totalFee);

        // Resultado operacional: vendas concluídas menos despesas efetivamente quitadas.
        const paidExpenses = (payables || []).filter(payable => {
            if (payable.status !== 'pago') return false;
            const referenceDate = payable.paidAt?.toDate
                ? payable.paidAt.toDate()
                : payable.dueDate?.toDate
                    ? payable.dueDate.toDate()
                    : payable.createdAt?.toDate
                        ? payable.createdAt.toDate()
                        : null;
            return referenceDate ? isWithinInterval(referenceDate, { start, end }) : false;
        });

        const totalExpenses = paidExpenses.reduce((sum, payable) => sum + (Number(payable.amount) || 0), 0);
        const operatingResult = totalFaturamento - totalExpenses;
        const operatingMargin = totalFaturamento > 0 ? (operatingResult / totalFaturamento) * 100 : 0;
        const expenseRatio = totalFaturamento > 0 ? (totalExpenses / totalFaturamento) * 100 : 0;

        const expensesByCategory = paidExpenses.reduce((acc, payable) => {
            const category = payable.category || 'Sem categoria';
            acc[category] = (acc[category] || 0) + (Number(payable.amount) || 0);
            return acc;
        }, {} as Record<string, number>);
        const expenseCategories = Object.entries(expensesByCategory)
            .map(([name, value]) => ({ name, value }))
            .sort((a, b) => b.value - a.value);
        const largestExpenseCategory = expenseCategories[0];
        const bestSalesChannel = [...typeData].sort((a, b) => b.value - a.value)[0];
        const bestProduct = topProducts[0];

        let financialStatus: 'profit' | 'warning' | 'loss' | 'empty' = 'empty';
        let financialHeadline = 'Ainda não há dados suficientes';
        let financialMessage = 'Registre vendas e despesas pagas para receber uma análise financeira do período.';
        const recommendations: string[] = [];

        if (totalFaturamento > 0 && totalExpenses === 0) {
            financialStatus = 'warning';
            financialHeadline = 'Há vendas, mas nenhum gasto foi registrado';
            financialMessage = `O sistema encontrou R$ ${totalFaturamento.toFixed(2)} em vendas, porém nenhuma despesa quitada. Cadastre todos os custos para que o resultado represente a realidade do negócio.`;
            recommendations.push('Registre compras de estoque, aluguel, salários, impostos, taxas e demais despesas em Contas a Pagar.');
            recommendations.push('Evite usar o faturamento como lucro: parte desse valor ainda precisa pagar os custos da operação.');
        } else if (operatingResult < 0) {
            financialStatus = 'loss';
            financialHeadline = `Atenção: prejuízo de R$ ${Math.abs(operatingResult).toFixed(2)}`;
            financialMessage = `Os gastos consumiram ${expenseRatio.toFixed(1)}% das vendas no período. É necessário reduzir custos ou elevar o faturamento para voltar ao positivo.`;
            if (largestExpenseCategory) {
                recommendations.push(`Revise primeiro “${largestExpenseCategory.name}”, sua maior categoria de gasto, com R$ ${largestExpenseCategory.value.toFixed(2)}.`);
            }
            recommendations.push(`Busque pelo menos R$ ${Math.abs(operatingResult).toFixed(2)} adicionais em margem ou redução de despesas para atingir o ponto de equilíbrio.`);
            if (bestProduct) recommendations.push(`Priorize a divulgação de “${bestProduct.name}”, o produto mais vendido do período, e confira se o preço cobre todos os custos.`);
        } else if (totalFaturamento > 0 && operatingMargin < 10) {
            financialStatus = 'warning';
            financialHeadline = `Resultado positivo, mas margem apertada: ${operatingMargin.toFixed(1)}%`;
            financialMessage = `O negócio gerou R$ ${operatingResult.toFixed(2)} de resultado operacional. Uma pequena queda nas vendas ou alta nos gastos pode levar ao prejuízo.`;
            if (largestExpenseCategory) recommendations.push(`Tente reduzir a categoria “${largestExpenseCategory.name}” e negocie seus principais custos recorrentes.`);
            recommendations.push('Revise preços e descontos dos produtos com menor margem antes de aumentar o volume de vendas.');
        } else if (totalFaturamento > 0) {
            financialStatus = 'profit';
            financialHeadline = `Parabéns! Resultado positivo de R$ ${operatingResult.toFixed(2)}`;
            financialMessage = `A margem operacional estimada foi de ${operatingMargin.toFixed(1)}%. O negócio está positivo considerando as despesas quitadas cadastradas.`;
            if (bestProduct) recommendations.push(`Aumente a visibilidade de “${bestProduct.name}”, seu produto líder, e crie combinações para elevar o valor médio de cada venda.`);
            if (bestSalesChannel?.value > 0) recommendations.push(`O canal “${bestSalesChannel.name}” liderou o faturamento com R$ ${bestSalesChannel.value.toFixed(2)}. Reforce ações nesse canal sem abandonar os demais.`);
            if (largestExpenseCategory) recommendations.push(`Mesmo com lucro, acompanhe “${largestExpenseCategory.name}”, hoje sua maior categoria de gasto.`);
        }

        return {
            totalFaturamento,
            byType,
            paymentsData,
            dailyData,
            typeData,
            orderCount: filtered.length,
            recentOrders: filtered.sort((a,b) => b.orderDate.toMillis() - a.orderDate.toMillis()).slice(0, 10),
            topProducts,
            lowStockProducts,
            courierData,
            financial: {
                totalExpenses,
                operatingResult,
                operatingMargin,
                expenseRatio,
                paidExpenseCount: paidExpenses.length,
                status: financialStatus,
                headline: financialHeadline,
                message: financialMessage,
                recommendations,
                expenseCategories
            }
        };
    }, [orders, products, categories, payables, startDate, endDate]);

    if (isUserLoading || isLoading || isLoadingProducts || isLoadingPayables) return <div className="p-8 text-center text-muted-foreground font-medium flex flex-col items-center gap-4">
        <Activity className="h-8 w-8 animate-spin text-primary" />
        Gerando relatórios e analisando estoque...
    </div>;

    const financial = reportData?.financial;
    const financialTone = financial?.status === 'profit'
        ? {
            border: 'border-emerald-200',
            background: 'bg-emerald-50/60',
            icon: 'bg-emerald-100 text-emerald-700',
            title: 'text-emerald-800',
            result: 'text-emerald-600'
        }
        : financial?.status === 'loss'
            ? {
                border: 'border-rose-200',
                background: 'bg-rose-50/60',
                icon: 'bg-rose-100 text-rose-700',
                title: 'text-rose-800',
                result: 'text-rose-600'
            }
            : {
                border: 'border-amber-200',
                background: 'bg-amber-50/60',
                icon: 'bg-amber-100 text-amber-700',
                title: 'text-amber-800',
                result: 'text-amber-600'
            };

    return (
        <div className="space-y-6">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                    <h2 className="text-3xl font-bold tracking-tight text-blue-600">Relatórios de Vendas</h2>
                    <p className="text-muted-foreground text-sm flex items-center gap-1">
                        <TrendingUp className="h-4 w-4" /> Analise o desempenho do seu negócio no período.
                    </p>
                </div>
                
                <Card className="p-2 border-primary/20 bg-primary/5 shadow-none">
                    <div className="flex items-center gap-3">
                        <div className="flex flex-col gap-1">
                            <Label htmlFor="start" className="text-[10px] uppercase font-bold text-muted-foreground px-1">Início</Label>
                            <Input 
                                id="start" 
                                type="date" 
                                className="h-9 w-40" 
                                value={startDate} 
                                onChange={e => setStartDate(e.target.value)} 
                            />
                        </div>
                        <Calendar className="h-4 w-4 text-muted-foreground mt-4" />
                        <div className="flex flex-col gap-1">
                            <Label htmlFor="end" className="text-[10px] uppercase font-bold text-muted-foreground px-1">Fim</Label>
                            <Input 
                                id="end" 
                                type="date" 
                                className="h-9 w-40" 
                                value={endDate} 
                                onChange={e => setEndDate(e.target.value)} 
                            />
                        </div>
                    </div>
                </Card>
            </div>

            {/* Summary Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                <Card className="border-l-4 border-l-primary shadow-sm">
                    <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0 text-muted-foreground font-medium">
                        <CardTitle className="text-sm">Faturamento Total</CardTitle>
                        <DollarSign className="h-4 w-4 text-primary" />
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-bold">R$ {reportData?.totalFaturamento.toFixed(2)}</div>
                        <p className="text-xs text-muted-foreground mt-1">{reportData?.orderCount} pedidos concluídos</p>
                    </CardContent>
                </Card>

                <Card className="border-l-4 border-l-blue-500 shadow-sm">
                    <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0 text-muted-foreground font-medium">
                        <CardTitle className="text-sm">Delivery / Retirada</CardTitle>
                        <Truck className="h-4 w-4 text-blue-500" />
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-bold">R$ {((reportData?.byType?.deliveryOnly || 0) + (reportData?.byType?.retiradaOnly || 0)).toFixed(2)}</div>
                        <div className="text-[10px] text-muted-foreground mt-1 flex gap-2">
                           <span>D: R$ {(reportData?.byType?.deliveryOnly || 0).toFixed(2)}</span>
                           <span>|</span>
                           <span>R: R$ {(reportData?.byType?.retiradaOnly || 0).toFixed(2)}</span>
                        </div>
                    </CardContent>
                </Card>

                <Card className="border-l-4 border-l-orange-500 shadow-sm">
                    <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0 text-muted-foreground font-medium">
                        <CardTitle className="text-sm">Balcão (PDV)</CardTitle>
                        <Store className="h-4 w-4 text-orange-500" />
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-bold">R$ {reportData?.byType.balcao.toFixed(2)}</div>
                    </CardContent>
                </Card>

                <Card className="border-l-4 border-l-purple-500 shadow-sm">
                    <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0 text-muted-foreground font-medium">
                        <CardTitle className="text-sm">Comandas (Mesa)</CardTitle>
                        <ClipboardList className="h-4 w-4 text-purple-500" />
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-bold">R$ {reportData?.byType.comanda.toFixed(2)}</div>
                    </CardContent>
                </Card>

                <Card className="border-l-4 border-l-green-500 shadow-sm">
                    <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0 text-muted-foreground font-medium">
                        <CardTitle className="text-sm">Fichas Vendidas</CardTitle>
                        <Ticket className="h-4 w-4 text-green-500" />
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-bold">R$ {(reportData?.byType.fichas || 0).toFixed(2)}</div>
                        <p className="text-xs text-muted-foreground mt-1">{reportData?.byType.fichasCount || 0} fichas emitidas</p>
                    </CardContent>
                </Card>
            </div>

            {/* Intelligent Financial Analysis */}
            <Card className={`overflow-hidden border-2 shadow-sm ${financialTone.border}`}>
                <CardHeader className={`${financialTone.background} border-b ${financialTone.border}`}>
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                        <div className="flex gap-3">
                            <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${financialTone.icon}`}>
                                <Sparkles className="h-5 w-5" />
                            </div>
                            <div>
                                <CardTitle className={`text-xl ${financialTone.title}`}>Análise financeira inteligente</CardTitle>
                                <CardDescription className="mt-1">
                                    Vendas concluídas menos despesas quitadas no período selecionado.
                                </CardDescription>
                            </div>
                        </div>
                        <Badge variant="outline" className={`w-fit bg-background/80 px-3 py-1 ${financialTone.border} ${financialTone.title}`}>
                            Margem: {financial?.operatingMargin.toFixed(1) || '0.0'}%
                        </Badge>
                    </div>
                </CardHeader>
                <CardContent className="space-y-6 p-5 sm:p-6">
                    <div className="grid gap-3 sm:grid-cols-3">
                        <div className="rounded-xl border bg-background p-4">
                            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                                <TrendingUp className="h-4 w-4 text-emerald-600" /> Ganhos
                            </div>
                            <p className="mt-2 text-2xl font-black text-emerald-600">R$ {(reportData?.totalFaturamento || 0).toFixed(2)}</p>
                            <p className="mt-1 text-xs text-muted-foreground">Vendas concluídas</p>
                        </div>
                        <div className="rounded-xl border bg-background p-4">
                            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                                <TrendingDown className="h-4 w-4 text-rose-600" /> Gastos
                            </div>
                            <p className="mt-2 text-2xl font-black text-rose-600">R$ {(financial?.totalExpenses || 0).toFixed(2)}</p>
                            <p className="mt-1 text-xs text-muted-foreground">{financial?.paidExpenseCount || 0} despesas quitadas</p>
                        </div>
                        <div className={`rounded-xl border p-4 ${financialTone.background} ${financialTone.border}`}>
                            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                                <CircleDollarSign className={`h-4 w-4 ${financialTone.result}`} /> Resultado
                            </div>
                            <p className={`mt-2 text-2xl font-black ${financialTone.result}`}>
                                {(financial?.operatingResult || 0) < 0 ? '- ' : ''}R$ {Math.abs(financial?.operatingResult || 0).toFixed(2)}
                            </p>
                            <p className="mt-1 text-xs text-muted-foreground">Estimativa operacional</p>
                        </div>
                    </div>

                    <div className={`rounded-xl border p-4 ${financialTone.background} ${financialTone.border}`}>
                        <div className="flex items-start gap-3">
                            {financial?.status === 'loss'
                                ? <TrendingDown className={`mt-0.5 h-5 w-5 shrink-0 ${financialTone.result}`} />
                                : <ArrowUpRight className={`mt-0.5 h-5 w-5 shrink-0 ${financialTone.result}`} />}
                            <div>
                                <h3 className={`font-bold ${financialTone.title}`}>{financial?.headline}</h3>
                                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{financial?.message}</p>
                            </div>
                        </div>
                    </div>

                    {(financial?.recommendations.length || 0) > 0 && (
                        <div>
                            <h3 className="mb-3 text-sm font-bold">O que fazer a seguir</h3>
                            <div className="grid gap-3 lg:grid-cols-3">
                                {financial?.recommendations.map((recommendation, index) => (
                                    <div key={index} className="flex gap-3 rounded-xl border bg-muted/20 p-4 text-sm leading-relaxed">
                                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary">
                                            {index + 1}
                                        </span>
                                        <p>{recommendation}</p>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    <p className="text-xs leading-relaxed text-muted-foreground">
                        Este resultado considera as vendas concluídas e as despesas marcadas como pagas no sistema. Para uma visão próxima do lucro líquido real, mantenha cadastrados custos de estoque, taxas, impostos, salários, aluguel e outras saídas.
                    </p>
                </CardContent>
            </Card>

            {/* Courier + Top Products */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Courier Stats */}
                <Card className="shadow-sm border-t-4 border-t-blue-500">
                    <CardHeader className="flex flex-row items-center justify-between">
                        <div>
                            <CardTitle className="text-lg flex items-center gap-2">
                                <Truck className="h-5 w-5 text-blue-500" />
                                Desempenho dos Entregadores
                            </CardTitle>
                            <CardDescription>Entregas e taxas por motoboy no período.</CardDescription>
                        </div>
                    </CardHeader>
                    <CardContent>
                        {reportData?.courierData.length === 0 ? (
                             <div className="text-center py-8 text-muted-foreground flex flex-col items-center">
                                <Bike className="h-10 w-10 mb-2 opacity-20" />
                                Nenhuma entrega registrada por motoboys neste período.
                            </div>
                        ) : (
                            <div className="overflow-x-auto">
                                <Table>
                                    <TableHeader>
                                        <TableRow className="hover:bg-transparent">
                                            <TableHead className="text-xs uppercase">Entregador</TableHead>
                                            <TableHead className="text-xs uppercase text-center">Qtd</TableHead>
                                            <TableHead className="text-xs uppercase text-right">Ganhos</TableHead>
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {reportData?.courierData.map((courier, idx) => (
                                            <TableRow key={idx}>
                                                <TableCell className="font-medium text-xs flex items-center gap-2">
                                                    <div className="w-6 h-6 rounded-full bg-blue-100 flex items-center justify-center text-blue-700 font-bold text-[10px]">
                                                        {courier.name.substring(0, 2).toUpperCase()}
                                                    </div>
                                                    {courier.name}
                                                </TableCell>
                                                <TableCell className="text-center">
                                                    <span className="bg-muted text-muted-foreground py-0.5 px-2 rounded-full text-[10px] font-bold">
                                                        {courier.deliveries}
                                                    </span>
                                                </TableCell>
                                                <TableCell className="text-right font-bold text-green-600 text-xs">
                                                    R$ {courier.totalFee.toFixed(2)}
                                                </TableCell>
                                            </TableRow>
                                        ))}
                                    </TableBody>
                                </Table>
                            </div>
                        )}
                    </CardContent>
                </Card>

                {/* Most Sold Products */}
                <Card className="shadow-sm border-t-4 border-t-primary">
                    <CardHeader className="flex flex-row items-center justify-between">
                        <div>
                            <CardTitle className="text-lg flex items-center gap-2">
                                <TrendingUp className="h-5 w-5 text-primary" />
                                Produtos Mais Vendidos
                            </CardTitle>
                            <CardDescription>Ranking por volume de vendas no período.</CardDescription>
                        </div>
                        <Package className="h-5 w-5 text-muted-foreground opacity-30" />
                    </CardHeader>
                    <CardContent>
                        <div className="overflow-x-auto">
                            <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead className="text-xs uppercase">Produto</TableHead>
                                    <TableHead className="text-xs uppercase text-center">Qtd</TableHead>
                                    <TableHead className="text-xs uppercase text-right">Faturamento</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {reportData?.topProducts?.map((p, idx) => (
                                    <TableRow key={idx}>
                                        <TableCell className="text-xs font-medium">
                                            <div className="flex items-center gap-2">
                                                <span className="text-[10px] bg-muted w-5 h-5 flex items-center justify-center rounded-full font-bold">{idx + 1}</span>
                                                {p.name}
                                            </div>
                                        </TableCell>
                                        <TableCell className="text-center font-bold text-xs">{p.quantity}</TableCell>
                                        <TableCell className="text-right text-xs">R$ {p.total.toFixed(2)}</TableCell>
                                    </TableRow>
                                ))}
                                {(reportData?.topProducts?.length ?? 0) === 0 && (
                                    <TableRow>
                                        <TableCell colSpan={3} className="text-center py-10 text-muted-foreground italic">
                                            Sem dados de vendas para este período.
                                        </TableCell>
                                    </TableRow>
                                )}
                            </TableBody>
                        </Table>
                        </div>
                    </CardContent>
                </Card>
            </div>

            {/* Low Stock — full width */}
            <Card className="shadow-sm border-t-4 border-t-destructive">
                <CardHeader className="flex flex-row items-center justify-between">
                    <div>
                        <CardTitle className="text-lg flex items-center gap-2">
                            <AlertCircle className="h-5 w-5 text-destructive" />
                            Estoque Crítico (Zerados/Negativos)
                        </CardTitle>
                        <CardDescription>Produtos que precisam de reposição imediata.</CardDescription>
                    </div>
                    <div className="bg-destructive text-destructive-foreground px-2 py-1 rounded-full text-xs font-bold animate-pulse">
                        {reportData?.lowStockProducts?.length || 0} itens
                    </div>
                </CardHeader>
                <CardContent>
                    <div className="overflow-x-auto">
                        <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead className="text-xs uppercase">Produto</TableHead>
                                <TableHead className="text-xs uppercase">Categoria</TableHead>
                                <TableHead className="text-xs uppercase text-right">Estoque</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {reportData?.lowStockProducts?.map((p) => (
                                <TableRow key={p.id}>
                                    <TableCell className="text-xs font-bold text-destructive">{p.name}</TableCell>
                                    <TableCell>
                                        <div className="inline-flex items-center rounded-full border border-primary/20 text-primary bg-primary/5 px-2.5 py-0.5 text-[10px] font-semibold">
                                            {p.categoryName}
                                        </div>
                                    </TableCell>
                                    <TableCell className="text-right font-black text-xs text-destructive">
                                        {p.stock}
                                    </TableCell>
                                </TableRow>
                            ))}
                            {(reportData?.lowStockProducts?.length ?? 0) === 0 && (
                                <TableRow>
                                    <TableCell colSpan={3} className="text-center py-10 text-green-600 font-medium">
                                        🎉 Parabéns! Todo o seu estoque está em dia.
                                    </TableCell>
                                </TableRow>
                            )}
                        </TableBody>
                    </Table>
                    </div>
                </CardContent>
            </Card>

            {/* Charts — 3 columns */}
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
                <Card className="shadow-sm md:col-span-2 xl:col-span-1">
                    <CardHeader>
                        <CardTitle className="text-lg">Faturamento Diário</CardTitle>
                        <CardDescription>Evolução financeira no período selecionado.</CardDescription>
                    </CardHeader>
                    <CardContent className="h-[300px]">
                        <ResponsiveContainer width="100%" height="100%">
                            <AreaChart data={reportData?.dailyData}>
                                <defs>
                                    <linearGradient id="colorTotal" x1="0" y1="0" x2="0" y2="1">
                                        <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.8}/>
                                        <stop offset="95%" stopColor="#3b82f6" stopOpacity={0}/>
                                    </linearGradient>
                                </defs>
                                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                                <XAxis dataKey="date" />
                                <YAxis tickFormatter={(value) => `R$${value}`} />
                                <Tooltip formatter={(value) => typeof value === 'number' ? `R$ ${value.toFixed(2)}` : value} labelStyle={{ fontWeight: 'bold' }} />
                                <Area 
                                    type="monotone" 
                                    dataKey="total" 
                                    stroke="#3b82f6" 
                                    fillOpacity={1} 
                                    fill="url(#colorTotal)" 
                                />
                            </AreaChart>
                        </ResponsiveContainer>
                    </CardContent>
                </Card>

                <Card className="shadow-sm">
                    <CardHeader>
                        <CardTitle className="text-lg">Formas de Pagamento</CardTitle>
                        <CardDescription>Distribuição do faturamento por tipo de recebimento.</CardDescription>
                    </CardHeader>
                    <CardContent className="h-[300px] relative">
                        <ResponsiveContainer width="100%" height="100%">
                            <PieChart>
                                <Pie
                                    data={reportData?.paymentsData}
                                    cx="50%"
                                    cy="50%"
                                    innerRadius={70}
                                    outerRadius={100}
                                    paddingAngle={5}
                                    dataKey="value"
                                    stroke="none"
                                >
                                    {reportData?.paymentsData?.map((entry, index) => (
                                        <Cell key={`cell-${index}`} fill={PAYMENT_COLORS[entry.name] || COLORS[index % COLORS.length]} />
                                    ))}
                                </Pie>
                                <Tooltip formatter={(value) => typeof value === 'number' ? `R$ ${value.toFixed(2)}` : value} />
                                <Legend verticalAlign="bottom" height={36}/>
                                <text 
                                    x="50%" 
                                    y="48%" 
                                    textAnchor="middle" 
                                    dominantBaseline="middle" 
                                    className="fill-muted-foreground text-[10px] uppercase font-bold tracking-wider"
                                >
                                    Faturamento
                                </text>
                                <text 
                                    x="50%" 
                                    y="55%" 
                                    textAnchor="middle" 
                                    dominantBaseline="middle" 
                                    className="fill-foreground font-bold text-base"
                                >
                                    R$ {reportData?.totalFaturamento.toLocaleString('pt-BR', { maximumFractionDigits: 0 })}
                                </text>
                            </PieChart>
                        </ResponsiveContainer>
                    </CardContent>
                </Card>

                <Card className="shadow-sm">
                    <CardHeader>
                        <CardTitle className="text-lg">Vendas por Tipo</CardTitle>
                        <CardDescription>Volume financeiro por categoria de atendimento.</CardDescription>
                    </CardHeader>
                    <CardContent className="h-[300px]">
                        <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={reportData?.typeData}>
                                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                                <XAxis dataKey="name" />
                                <YAxis tickFormatter={(value) => `R$${value}`} />
                                <Tooltip formatter={(value) => typeof value === 'number' ? `R$ ${value.toFixed(2)}` : value} />
                                <Bar dataKey="value" radius={[4, 4, 0, 0]}>
                                    {reportData?.typeData?.map((entry, index) => (
                                        <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                                    ))}
                                </Bar>
                            </BarChart>
                        </ResponsiveContainer>
                    </CardContent>
                </Card>
            </div>
        </div>
    );
}
