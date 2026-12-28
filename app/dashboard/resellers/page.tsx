'use client';

import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { collection, doc, orderBy, query, serverTimestamp, runTransaction, where, limit } from 'firebase/firestore';
import { Handshake, Pencil, Plus, Trash2, PackagePlus, Trophy, Banknote, Boxes, TrendingUp, RotateCcw, CircleDollarSign, Search } from 'lucide-react';
import { useCollection, useFirestore, useMemoFirebase, useUser, addDocument, updateDocument, deleteDocument } from '@/firebase';
import { useDashboardCompany } from '../layout';
import { useToast } from '@/hooks/use-toast';
import { LoadingScreen } from '@/components/LoadingScreen';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

type Reseller = { id: string; name: string; phone: string; email?: string; commissionRate?: number; isActive: boolean };
type Product = { id: string; name: string; barcode?: string; price: number; resalePrice?: number; costPrice?: number; stock?: number; stockControlEnabled?: boolean; isActive?: boolean };
type WithdrawalCartItem = { productId: string; quantity: string };
type Withdrawal = { id: string; withdrawalGroupId?: string; resellerId: string; resellerName: string; productId: string; productName: string; quantity: number; returnedQuantity?: number; settledQuantity?: number; unitPrice: number; unitCost: number; total: number; companyGain: number; note?: string; createdAt?: any; lastReturnedAt?: any };

const money = (value: number) => `R$ ${value.toFixed(2).replace('.', ',')}`;

export default function ResellersPage() {
  const { user, isUserLoading } = useUser();
  const firestore = useFirestore();
  const { companyId, access } = useDashboardCompany();
  const activeCompanyId = companyId || user?.uid;
  const { toast } = useToast();
  const canManage = access === null || access.includes('resellers');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [withdrawalOpen, setWithdrawalOpen] = useState(false);
  const [returningItem, setReturningItem] = useState<Withdrawal | null>(null);
  const [returnQuantity, setReturnQuantity] = useState('1');
  const [settlementReseller, setSettlementReseller] = useState<Reseller | null>(null);
  const [settlementPaymentMethod, setSettlementPaymentMethod] = useState('Dinheiro');
  const [historyResellerId, setHistoryResellerId] = useState('all');
  const [historyDateFrom, setHistoryDateFrom] = useState('');
  const [historyDateTo, setHistoryDateTo] = useState('');
  const [summaryDateFrom, setSummaryDateFrom] = useState('');
  const [summaryDateTo, setSummaryDateTo] = useState('');
  const [editingReseller, setEditingReseller] = useState<Reseller | null>(null);
  const [selectedResellerId, setSelectedResellerId] = useState('');
  const [withdrawalItems, setWithdrawalItems] = useState<WithdrawalCartItem[]>([]);
  const productSearchRef = useRef<HTMLInputElement>(null);
  const [productSearch, setProductSearch] = useState('');
  const [note, setNote] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [commissionRate, setCommissionRate] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  const resellersRef = useMemoFirebase(() => firestore && activeCompanyId ? query(collection(firestore, `companies/${activeCompanyId}/resellers`), orderBy('name')) : null, [firestore, activeCompanyId]);
  const productsRef = useMemoFirebase(() => firestore && activeCompanyId ? collection(firestore, `companies/${activeCompanyId}/products`) : null, [firestore, activeCompanyId]);
  const withdrawalsRef = useMemoFirebase(() => firestore && activeCompanyId ? query(collection(firestore, `companies/${activeCompanyId}/resellerWithdrawals`), orderBy('createdAt', 'desc')) : null, [firestore, activeCompanyId]);
  const openCashSessionRef = useMemoFirebase(() => firestore && activeCompanyId ? query(collection(firestore, `companies/${activeCompanyId}/cashier_sessions`), where('status', '==', 'open'), limit(1)) : null, [firestore, activeCompanyId]);
  const { data: resellers, isLoading: loadingResellers } = useCollection<Reseller>(resellersRef);
  const { data: products, isLoading: loadingProducts } = useCollection<Product>(productsRef);
  const { data: withdrawals, isLoading: loadingWithdrawals } = useCollection<Withdrawal>(withdrawalsRef);
  const { data: openCashSessions } = useCollection<{ id: string; status: string }>(openCashSessionRef);
  const openCashSession = openCashSessions?.[0];
  const matchingProducts = (products || []).filter(product => {
    if (product.isActive === false) return false;
    const term = productSearch.trim().toLocaleLowerCase('pt-BR');
    return !term || product.name.toLocaleLowerCase('pt-BR').includes(term) || product.barcode?.toLocaleLowerCase('pt-BR').includes(term);
  }).slice(0, 8);
  const cartTotals = withdrawalItems.reduce((sum, item) => {
    const product = products?.find(p => p.id === item.productId);
    const qty = Math.max(0, Number(item.quantity) || 0);
    const price = product?.resalePrice ?? product?.price ?? 0;
    return { total: sum.total + price * qty, gain: sum.gain + (price - (product?.costPrice ?? 0)) * qty };
  }, { total: 0, gain: 0 });
  const summaryWithdrawals = useMemo(() => (withdrawals || []).filter(item => {
    if (!summaryDateFrom && !summaryDateTo) return true;
    const date = item.createdAt?.toDate?.();
    if (!date) return false;
    if (summaryDateFrom && date < new Date(`${summaryDateFrom}T00:00:00`)) return false;
    if (summaryDateTo && date > new Date(`${summaryDateTo}T23:59:59.999`)) return false;
    return true;
  }), [withdrawals, summaryDateFrom, summaryDateTo]);
  const summaryResellerTotals = useMemo(() => summaryWithdrawals.reduce<Record<string, { total: number; cost: number; gain: number; due: number; units: number; count: number }>>((acc, item) => {
    const stats = acc[item.resellerId] || { total: 0, cost: 0, gain: 0, due: 0, units: 0, count: 0 };
    const held = Math.max(0, Number(item.quantity || 0) - Number(item.returnedQuantity || 0));
    const unpaid = Math.max(0, held - Number(item.settledQuantity || 0));
    stats.total += (Number(item.unitPrice) || 0) * held;
    stats.cost += (Number(item.unitCost) || 0) * held;
    stats.gain += ((Number(item.unitPrice) || 0) - (Number(item.unitCost) || 0)) * held;
    stats.due += (Number(item.unitPrice) || 0) * unpaid;
    stats.units += held;
    if (held > 0) stats.count += 1;
    acc[item.resellerId] = stats;
    return acc;
  }, {}), [summaryWithdrawals]);
  const summaryTotals = Object.values(summaryResellerTotals).reduce((sum, item) => ({ repasse: sum.repasse + item.total, custo: sum.custo + item.cost, ganho: sum.ganho + item.gain, due: sum.due + item.due }), { repasse: 0, custo: 0, ganho: 0, due: 0 });
  const summaryRanking = [...(resellers || [])].sort((a, b) => (summaryResellerTotals[b.id]?.total || 0) - (summaryResellerTotals[a.id]?.total || 0)).slice(0, 5);
  const filteredWithdrawals = useMemo(() => (withdrawals || []).filter(item => {
    if (historyResellerId !== 'all' && item.resellerId !== historyResellerId) return false;
    if (!historyDateFrom && !historyDateTo) return true;
    const date = item.createdAt?.toDate?.();
    if (!date) return false;
    if (historyDateFrom) {
      const from = new Date(`${historyDateFrom}T00:00:00`);
      if (date < from) return false;
    }
    if (historyDateTo) {
      const through = new Date(`${historyDateTo}T23:59:59.999`);
      if (date > through) return false;
    }
    return true;
  }), [withdrawals, historyResellerId, historyDateFrom, historyDateTo]);

  const openDialog = (reseller?: Reseller) => {
    setEditingReseller(reseller || null); setName(reseller?.name || ''); setPhone(reseller?.phone || ''); setEmail(reseller?.email || ''); setCommissionRate(reseller?.commissionRate?.toString() || ''); setIsActive(reseller?.isActive ?? true); setDialogOpen(true);
  };

  const selectWithdrawalProduct = (product: Product) => {
    setWithdrawalItems(items => {
      const existing = items.find(item => item.productId === product.id);
      return existing ? items.map(item => item.productId === product.id ? { ...item, quantity: String((Number(item.quantity) || 0) + 1) } : item)
        : [...items, { productId: product.id, quantity: '1' }];
    });
    setProductSearch('');
    productSearchRef.current?.focus();
  };

  const handleProductSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const code = productSearch.trim().toLocaleLowerCase('pt-BR');
    const exactBarcode = products?.find(product => product.isActive !== false && product.barcode?.trim().toLocaleLowerCase('pt-BR') === code);
    if (exactBarcode) {
      selectWithdrawalProduct(exactBarcode);
      return;
    }
    if (matchingProducts.length === 1) {
      selectWithdrawalProduct(matchingProducts[0]);
      return;
    }
    toast({ title: matchingProducts.length ? 'Mais de um produto encontrado.' : 'Produto não encontrado.', description: matchingProducts.length ? 'Escolha um item na lista.' : 'Confira o nome ou o código de barras.', variant: 'destructive' });
  };

  const saveReseller = async () => {
    if (!firestore || !activeCompanyId) return;
    if (!name.trim() || !phone.trim()) { toast({ title: 'Preencha o nome e o telefone.', variant: 'destructive' }); return; }
    setIsSaving(true);
    const data = { name: name.trim(), phone: phone.trim(), email: email.trim(), commissionRate: Number(commissionRate) || 0, isActive, companyId: activeCompanyId };
    try {
      if (editingReseller) await updateDocument(doc(firestore, `companies/${activeCompanyId}/resellers`, editingReseller.id), data);
      else await addDocument(collection(firestore, `companies/${activeCompanyId}/resellers`), data);
      toast({ title: editingReseller ? 'Revendedor atualizado.' : 'Revendedor cadastrado.' }); setDialogOpen(false);
    } catch (error) { console.error('Erro ao salvar revendedor:', error); toast({ title: 'Erro ao salvar revendedor.', description: error instanceof Error ? error.message : 'Tente novamente.', variant: 'destructive' }); }
    finally { setIsSaving(false); }
  };

  const saveWithdrawal = async () => {
    if (!firestore || !activeCompanyId) return;
    const reseller = resellers?.find(item => item.id === selectedResellerId);
    if (!reseller || !withdrawalItems.length || withdrawalItems.some(item => !Number.isSafeInteger(Number(item.quantity)) || Number(item.quantity) < 1)) {
      toast({ title: 'Selecione o revendedor e informe quantidades inteiras válidas para os produtos.', variant: 'destructive' }); return;
    }
    setIsSaving(true);
    try {
      const withdrawalCollection = collection(firestore, `companies/${activeCompanyId}/resellerWithdrawals`);
      const groupId = doc(withdrawalCollection).id;
      const lines = withdrawalItems.map(item => ({ ...item, productRef: doc(firestore, `companies/${activeCompanyId}/products`, item.productId), withdrawalRef: doc(withdrawalCollection) }));
      await runTransaction(firestore, async transaction => {
        const snapshots = await Promise.all(lines.map(line => transaction.get(line.productRef)));
        const currentProducts = snapshots.map(snapshot => {
          if (!snapshot.exists()) throw new Error('Um produto não foi encontrado. Atualize a lista.');
          return snapshot.data() as Product;
        });
        currentProducts.forEach((product, index) => {
          if (product.isActive === false) throw new Error(`${product.name} está inativo.`);
          if (product.stockControlEnabled && Number(lines[index].quantity) > Number(product.stock ?? 0)) throw new Error(`Estoque insuficiente para ${product.name}. Disponível: ${product.stock ?? 0}.`);
        });
        lines.forEach((line, index) => {
          const product = currentProducts[index];
          const qty = Number(line.quantity);
          const unitPrice = product.resalePrice ?? product.price ?? 0;
          const unitCost = product.costPrice ?? 0;
          transaction.set(line.withdrawalRef, { withdrawalGroupId: groupId, resellerId: reseller.id, resellerName: reseller.name, productId: line.productId, productName: product.name, quantity: qty, unitPrice, unitCost, total: unitPrice * qty, companyGain: (unitPrice - unitCost) * qty, note: note.trim(), companyId: activeCompanyId, createdAt: serverTimestamp() });
          if (product.stockControlEnabled) transaction.update(line.productRef, { stock: Number(product.stock ?? 0) - qty });
        });
      });
      toast({ title: 'Retirada registrada.', description: `${lines.length} produto(s) para ${reseller.name}.` });
      setWithdrawalOpen(false); setSelectedResellerId(''); setWithdrawalItems([]); setProductSearch(''); setNote('');
    } catch (error) { console.error('Erro ao registrar retirada:', error); toast({ title: 'Erro ao registrar retirada.', description: error instanceof Error ? error.message : 'Tente novamente.', variant: 'destructive' }); }
    finally { setIsSaving(false); }
  };

  const returnMerchandise = async () => {
    if (!firestore || !activeCompanyId || !returningItem) return;
    const qty = Math.floor(Number(returnQuantity));
    if (!Number.isFinite(qty) || qty < 1) { toast({ title: 'Informe uma quantidade válida para devolução.', variant: 'destructive' }); return; }
    setIsSaving(true);
    try {
      const withdrawalRef = doc(firestore, `companies/${activeCompanyId}/resellerWithdrawals`, returningItem.id);
      const productRef = doc(firestore, `companies/${activeCompanyId}/products`, returningItem.productId);
      await runTransaction(firestore, async transaction => {
        const withdrawalSnapshot = await transaction.get(withdrawalRef);
        if (!withdrawalSnapshot.exists()) throw new Error('A retirada não foi encontrada.');
        const withdrawal = withdrawalSnapshot.data();
        const stillWithReseller = Number(withdrawal.quantity || 0) - Number(withdrawal.returnedQuantity || 0) - Number(withdrawal.settledQuantity || 0);
        if (qty > stillWithReseller) throw new Error(`Só é possível devolver até ${stillWithReseller} unidade(s).`);
        const productSnapshot = await transaction.get(productRef);
        const product = productSnapshot.exists() ? productSnapshot.data() : null;
        transaction.update(withdrawalRef, { returnedQuantity: Number(withdrawal.returnedQuantity || 0) + qty, lastReturnedAt: serverTimestamp() });
        if (product?.stockControlEnabled === true) transaction.update(productRef, { stock: (Number(product.stock) || 0) + qty });
      });
      toast({ title: 'Devolução registrada.', description: `${qty} unidade(s) de ${returningItem.productName} devolvida(s). O estoque foi atualizado se o controle estiver ativo.` });
      setReturningItem(null); setReturnQuantity('1');
    } catch (error) { console.error('Erro ao registrar devolução:', error); toast({ title: 'Erro ao registrar devolução.', description: error instanceof Error ? error.message : 'Tente novamente.', variant: 'destructive' }); }
    finally { setIsSaving(false); }
  };

  const settlementItems = useMemo(() => settlementReseller ? (withdrawals || []).filter(item => item.resellerId === settlementReseller.id).map(item => {
    const quantityDue = Math.max(0, Number(item.quantity || 0) - Number(item.returnedQuantity || 0) - Number(item.settledQuantity || 0));
    return { item, quantityDue, amount: Math.round(quantityDue * Number(item.unitPrice || 0) * 100) / 100 };
  }).filter(line => line.quantityDue > 0) : [], [withdrawals, settlementReseller]);
  const settlementTotal = Math.round(settlementItems.reduce((sum, line) => sum + Math.round(line.amount * 100), 0)) / 100;

  const settleWithCompany = async () => {
    if (!firestore || !activeCompanyId || !settlementReseller || !openCashSession) {
      toast({ title: 'Abra o caixa da empresa antes de finalizar o acerto.', variant: 'destructive' });
      return;
    }
    if (settlementTotal <= 0 || !settlementItems.length) { toast({ title: 'Este revendedor não possui valores pendentes de acerto.' }); return; }
    setIsSaving(true);
    try {
      const sessionRef = doc(firestore, `companies/${activeCompanyId}/cashier_sessions`, openCashSession.id);
      const withdrawalRefs = settlementItems.map(({ item }) => doc(firestore, `companies/${activeCompanyId}/resellerWithdrawals`, item.id));
      const settlementRef = doc(collection(firestore, `companies/${activeCompanyId}/resellerSettlements`));
      const cashTransactionRef = doc(collection(firestore, `companies/${activeCompanyId}/cashier_transactions`));
      await runTransaction(firestore, async transaction => {
        const sessionSnapshot = await transaction.get(sessionRef);
        const withdrawalSnapshots = await Promise.all(withdrawalRefs.map(ref => transaction.get(ref)));
        if (!sessionSnapshot.exists() || sessionSnapshot.data().status !== 'open') throw new Error('O caixa foi fechado. Abra o caixa novamente para receber o acerto.');
        const lines = withdrawalSnapshots.map(snapshot => {
          if (!snapshot.exists()) throw new Error('Uma retirada do acerto não foi encontrada. Atualize a tela e tente novamente.');
          const data = snapshot.data();
          const openQuantity = Math.max(0, Number(data.quantity || 0) - Number(data.returnedQuantity || 0) - Number(data.settledQuantity || 0));
          return { ref: snapshot.ref, data, openQuantity, amountCents: Math.round(openQuantity * Number(data.unitPrice || 0) * 100) };
        }).filter(line => line.openQuantity > 0);
        const amountCents = lines.reduce((sum, line) => sum + line.amountCents, 0);
        if (amountCents <= 0) throw new Error('Não há valor pendente para acertar.');
        for (const line of lines) transaction.update(line.ref, { settledQuantity: Number(line.data.settledQuantity || 0) + line.openQuantity, lastSettledAt: serverTimestamp(), settlementPaymentMethod });
        const amount = amountCents / 100;
        transaction.set(settlementRef, { companyId: activeCompanyId, resellerId: settlementReseller.id, resellerName: settlementReseller.name, amount, paymentMethod: settlementPaymentMethod, sessionId: openCashSession.id, lineItems: lines.map(line => ({ withdrawalId: line.ref.id, productId: line.data.productId, productName: line.data.productName, quantity: line.openQuantity, unitPrice: Number(line.data.unitPrice || 0), amount: line.amountCents / 100 })), createdAt: serverTimestamp() });
        transaction.set(cashTransactionRef, { companyId: activeCompanyId, sessionId: openCashSession.id, type: 'deposit', amount, description: `Acerto de mercadorias — ${settlementReseller.name}`, paymentMethod: settlementPaymentMethod, resellerId: settlementReseller.id, resellerName: settlementReseller.name, source: 'reseller_settlement', settlementId: settlementRef.id, timestamp: serverTimestamp() });
      });
      toast({ title: 'Acerto finalizado.', description: `${money(settlementTotal)} recebido em ${settlementPaymentMethod} e registrado no caixa.` });
      setSettlementReseller(null); setSettlementPaymentMethod('Dinheiro');
    } catch (error) { console.error('Erro ao finalizar acerto de revendedor:', error); toast({ title: 'Não foi possível finalizar o acerto.', description: error instanceof Error ? error.message : 'Tente novamente.', variant: 'destructive' }); }
    finally { setIsSaving(false); }
  };

  const removeReseller = async (reseller: Reseller) => {
    if (!firestore || !activeCompanyId || !window.confirm(`Excluir o revendedor ${reseller.name}?`)) return;
    try { await deleteDocument(doc(firestore, `companies/${activeCompanyId}/resellers`, reseller.id)); toast({ title: 'Revendedor excluído.' }); }
    catch (error) { toast({ title: 'Erro ao excluir revendedor.', description: error instanceof Error ? error.message : undefined, variant: 'destructive' }); }
  };

  if (isUserLoading || loadingResellers || loadingProducts || loadingWithdrawals) return <LoadingScreen />;

  return <div className="space-y-6 pb-10">
    <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center"><div><h1 className="flex items-center gap-2 text-3xl font-bold tracking-tight text-primary"><Handshake className="h-8 w-8" />Revendedores</h1><p className="mt-1 text-muted-foreground">Cadastre revendedores, registre as mercadorias retiradas e acompanhe valores e ganhos.</p></div>
      {canManage && <div className="flex gap-2"><Button variant="outline" onClick={() => { setSelectedResellerId(''); setWithdrawalItems([]); setProductSearch(''); setNote(''); setWithdrawalOpen(true); }} disabled={!resellers?.length || !products?.length}><PackagePlus className="mr-2 h-4 w-4" />Registrar retirada</Button><Button onClick={() => openDialog()}><Plus className="mr-2 h-4 w-4" />Adicionar Revendedor</Button></div>}
    </div>

    <Card><CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-end"><div className="flex-1"><p className="mb-3 text-sm font-medium">Período dos indicadores e do ranking</p><div className="grid gap-3 sm:grid-cols-2"><div className="space-y-2"><Label htmlFor="summary-date-from">Data inicial</Label><Input id="summary-date-from" type="date" value={summaryDateFrom} onChange={event => setSummaryDateFrom(event.target.value)} /></div><div className="space-y-2"><Label htmlFor="summary-date-to">Data final</Label><Input id="summary-date-to" type="date" value={summaryDateTo} onChange={event => setSummaryDateTo(event.target.value)} /></div></div></div><Button type="button" variant="outline" onClick={() => { setSummaryDateFrom(''); setSummaryDateTo(''); }}>Limpar período</Button></CardContent></Card>

    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <Card className="border-0 bg-[#251b4a] text-white shadow-md"><CardContent className="p-5"><div className="flex items-center justify-between text-xs font-semibold uppercase tracking-widest text-white/75"><span>Valor com revendedores</span><Banknote className="h-5 w-5" /></div><p className="mt-5 text-3xl font-bold">{money(summaryTotals.repasse)}</p><p className="mt-1 text-sm text-white/75">Mercadorias ainda não devolvidas no período</p></CardContent></Card>
      <Card className="shadow-sm"><CardContent className="p-5"><div className="flex items-center justify-between text-xs font-semibold uppercase tracking-widest text-muted-foreground"><span>Custo dos itens</span><Boxes className="h-5 w-5 text-primary" /></div><p className="mt-5 text-3xl font-bold">{money(summaryTotals.custo)}</p><p className="mt-1 text-sm text-muted-foreground">Custo das mercadorias do período</p></CardContent></Card>
      <Card className="border-0 bg-violet-700 text-white shadow-md"><CardContent className="p-5"><div className="flex items-center justify-between text-xs font-semibold uppercase tracking-widest text-white/75"><span>Ganho estimado</span><TrendingUp className="h-5 w-5" /></div><p className="mt-5 text-3xl font-bold">{money(summaryTotals.ganho)}</p><p className="mt-1 text-sm text-white/75">Revenda menos custo no período</p></CardContent></Card>
      <Card className="border-0 bg-pink-600 text-white shadow-md"><CardContent className="p-5"><div className="flex items-center justify-between text-xs font-semibold uppercase tracking-widest text-white/75"><span>A receber</span><CircleDollarSign className="h-5 w-5" /></div><p className="mt-5 text-3xl font-bold">{money(summaryTotals.due)}</p><p className="mt-1 text-sm text-white/75">Pendências das retiradas no período</p></CardContent></Card>
    </div>

    <div className="grid gap-5 xl:grid-cols-[1.2fr_1fr]">
      <Card><CardHeader className="border-b"><CardTitle className="flex items-center gap-2"><Trophy className="h-5 w-5 text-amber-500" />Ranking de revendedores</CardTitle><CardDescription>Classificado pelo valor das mercadorias no período selecionado.</CardDescription></CardHeader><CardContent className="p-0">{!summaryRanking.length ? <p className="p-10 text-center text-muted-foreground">Cadastre revendedores e registre retiradas para ver o ranking.</p> : <div className="divide-y">{summaryRanking.map((reseller, index) => { const stats = summaryResellerTotals[reseller.id] || { total: 0, gain: 0, due: 0, units: 0, count: 0 }; const topValue = summaryResellerTotals[summaryRanking[0]?.id]?.total || 0; return <div key={reseller.id} className="flex items-center gap-3 px-5 py-4"><div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full font-bold ${index === 0 ? 'bg-amber-100 text-amber-700' : 'bg-muted text-muted-foreground'}`}>{index + 1}</div><div className="min-w-0 flex-1"><div className="flex justify-between gap-3"><span className="truncate font-medium">{reseller.name}</span><span className="font-semibold">{money(stats.total)}</span></div><div className="mt-2 h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-violet-600" style={{ width: `${topValue ? Math.max(4, stats.total / topValue * 100) : 0}%` }} /></div><p className="mt-1 text-xs text-muted-foreground">{stats.units} unidade(s) · ganho {money(stats.gain)}</p></div></div>; })}</div>}</CardContent></Card>

      <Card><CardHeader className="border-b"><CardTitle className="flex items-center gap-2"><Handshake className="h-5 w-5 text-primary" />Revendedores</CardTitle><CardDescription>{resellers?.length || 0} cadastrado(s)</CardDescription></CardHeader><CardContent className="max-h-[430px] overflow-auto p-0">{!resellers?.length ? <p className="p-8 text-center text-muted-foreground">Nenhum revendedor cadastrado.</p> : <div className="divide-y">{resellers.map(reseller => { const stats = summaryResellerTotals[reseller.id] || { total: 0, gain: 0, due: 0, units: 0, count: 0 }; return <div key={reseller.id} className="flex items-center gap-2 px-4 py-3"><div className="min-w-0 flex-1"><p className="truncate font-medium">{reseller.name}</p><p className="text-xs text-muted-foreground">{stats.units} unidade(s) · {money(stats.total)} em mercadorias · {money(stats.due)} a receber</p></div>{canManage && <Button variant="outline" size="sm" disabled={stats.due <= 0} onClick={() => { setSettlementReseller(reseller); setSettlementPaymentMethod('Dinheiro'); }}><Banknote className="mr-2 h-4 w-4" />Acerto</Button>}<Button variant="ghost" size="icon" onClick={() => openDialog(reseller)} aria-label={`Editar ${reseller.name}`}><Pencil className="h-4 w-4" /></Button><Button variant="ghost" size="icon" onClick={() => removeReseller(reseller)} aria-label={`Excluir ${reseller.name}`}><Trash2 className="h-4 w-4 text-destructive" /></Button></div>; })}</div>}</CardContent></Card>
    </div>

    <section className="space-y-3"><div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between"><div><h2 className="text-lg font-semibold">Histórico de mercadorias</h2><p className="text-sm text-muted-foreground">Filtre por período e revendedor para localizar as retiradas.</p></div><span className="text-sm text-muted-foreground">{filteredWithdrawals.length} registro(s)</span></div>
      <Card><CardContent className="space-y-4 p-4">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[1.2fr_1fr_1fr_auto]"><div className="space-y-2"><Label htmlFor="history-reseller">Revendedor</Label><Select value={historyResellerId} onValueChange={setHistoryResellerId}><SelectTrigger id="history-reseller"><SelectValue placeholder="Todos os revendedores" /></SelectTrigger><SelectContent><SelectItem value="all">Todos os revendedores</SelectItem>{resellers?.map(reseller => <SelectItem key={reseller.id} value={reseller.id}>{reseller.name}</SelectItem>)}</SelectContent></Select></div><div className="space-y-2"><Label htmlFor="history-date-from">Data inicial</Label><Input id="history-date-from" type="date" value={historyDateFrom} onChange={event => setHistoryDateFrom(event.target.value)} /></div><div className="space-y-2"><Label htmlFor="history-date-to">Data final</Label><Input id="history-date-to" type="date" value={historyDateTo} onChange={event => setHistoryDateTo(event.target.value)} /></div><Button type="button" variant="outline" className="self-end" onClick={() => { setHistoryResellerId('all'); setHistoryDateFrom(''); setHistoryDateTo(''); }}>Limpar filtros</Button></div>
        <div className="overflow-x-auto"><Table><TableHeader><TableRow><TableHead>Data</TableHead><TableHead>Revendedor</TableHead><TableHead>Produto</TableHead><TableHead>Qtd. retirada</TableHead><TableHead>Devolvida</TableHead><TableHead>Acertada</TableHead><TableHead>Em posse</TableHead><TableHead>A pagar</TableHead><TableHead>Valor em posse</TableHead><TableHead>Ganho estimado</TableHead><TableHead>Observação</TableHead><TableHead className="text-right">Ação</TableHead></TableRow></TableHeader><TableBody>
      {!withdrawals?.length && <TableRow><TableCell colSpan={12} className="py-12 text-center text-muted-foreground">Nenhuma retirada registrada. Use “Registrar retirada” para começar.</TableCell></TableRow>}
      {!!withdrawals?.length && !filteredWithdrawals.length && <TableRow><TableCell colSpan={12} className="py-12 text-center text-muted-foreground">Nenhuma mercadoria encontrada com esses filtros.</TableCell></TableRow>}
      {filteredWithdrawals.map(item => { const returned = Number(item.returnedQuantity || 0); const settled = Number(item.settledQuantity || 0); const held = Math.max(0, Number(item.quantity || 0) - returned); const unpaid = Math.max(0, held - settled); const dueAmount = unpaid * Number(item.unitPrice || 0); const amount = held * Number(item.unitPrice || 0); const gain = held * (Number(item.unitPrice || 0) - Number(item.unitCost || 0)); const returnable = Math.max(0, unpaid); return <TableRow key={item.id}><TableCell className="whitespace-nowrap">{item.createdAt?.toDate ? item.createdAt.toDate().toLocaleString('pt-BR') : '—'}</TableCell><TableCell>{item.resellerName}</TableCell><TableCell className="font-medium">{item.productName}{item.withdrawalGroupId && <p className="text-xs font-normal text-muted-foreground">Retirada {item.withdrawalGroupId.slice(0, 8).toUpperCase()}</p>}</TableCell><TableCell>{item.quantity}</TableCell><TableCell>{returned}</TableCell><TableCell>{settled}</TableCell><TableCell>{held}</TableCell><TableCell>{money(dueAmount)}</TableCell><TableCell>{money(amount)}</TableCell><TableCell>{money(gain)}</TableCell><TableCell>{item.note || '—'}</TableCell><TableCell className="text-right">{returnable > 0 && canManage && <Button variant="outline" size="sm" onClick={() => { setReturningItem(item); setReturnQuantity(String(returnable)); }}><RotateCcw className="mr-2 h-4 w-4" />Devolver</Button>}</TableCell></TableRow>; })}
    </TableBody></Table></div></CardContent></Card></section>

    <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="sm:max-w-[480px]"><DialogHeader><DialogTitle>{editingReseller ? 'Editar Revendedor' : 'Adicionar Revendedor'}</DialogTitle></DialogHeader><div className="grid gap-4 py-4"><div className="space-y-2"><Label htmlFor="reseller-name">Nome</Label><Input id="reseller-name" value={name} onChange={event => setName(event.target.value)} disabled={isSaving} /></div><div className="space-y-2"><Label htmlFor="reseller-phone">Telefone</Label><Input id="reseller-phone" value={phone} onChange={event => setPhone(event.target.value)} disabled={isSaving} /></div><div className="space-y-2"><Label htmlFor="reseller-email">E-mail (opcional)</Label><Input id="reseller-email" type="email" value={email} onChange={event => setEmail(event.target.value)} disabled={isSaving} /></div><div className="space-y-2"><Label htmlFor="reseller-commission">Comissão (%) (opcional)</Label><Input id="reseller-commission" type="number" min="0" step="0.01" value={commissionRate} onChange={event => setCommissionRate(event.target.value)} disabled={isSaving} /><p className="text-xs text-muted-foreground">O ganho exibido usa preço de revenda menos custo do produto.</p></div><div className="flex items-center justify-between rounded-lg border p-3"><Label htmlFor="reseller-active">Revendedor ativo</Label><Switch id="reseller-active" checked={isActive} onCheckedChange={setIsActive} disabled={isSaving} /></div></div><DialogFooter><Button variant="outline" onClick={() => setDialogOpen(false)} disabled={isSaving}>Cancelar</Button><Button onClick={saveReseller} disabled={isSaving}>{isSaving ? 'Salvando...' : 'Salvar Revendedor'}</Button></DialogFooter></DialogContent></Dialog>

    <Dialog open={withdrawalOpen} onOpenChange={setWithdrawalOpen}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[680px]">
        <DialogHeader><DialogTitle>Registrar retirada de mercadorias</DialogTitle></DialogHeader>
        <div className="grid gap-4 py-4">
          <div className="space-y-2">
            <Label>Revendedor</Label>
            <Select value={selectedResellerId} onValueChange={setSelectedResellerId}>
              <SelectTrigger><SelectValue placeholder="Selecione o revendedor" /></SelectTrigger>
              <SelectContent>{resellers?.filter(item => item.isActive).map(item => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="withdrawal-product-search">Adicionar produtos</Label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
              <Input
                id="withdrawal-product-search"
                ref={productSearchRef}
                className="pl-9"
                value={productSearch}
                onChange={event => setProductSearch(event.target.value)}
                onKeyDown={handleProductSearchKeyDown}
                placeholder="Busque pelo nome ou use o leitor de código de barras"
                autoComplete="off"
              />
            </div>
            {productSearch.trim() && <div className="max-h-44 overflow-y-auto rounded-md border bg-background">
              {matchingProducts.map(product => <button type="button" key={product.id} onClick={() => selectWithdrawalProduct(product)} className="flex w-full items-center justify-between gap-3 border-b px-3 py-2 text-left text-sm last:border-b-0 hover:bg-muted">
                <span><span className="block font-medium">{product.name}</span>{product.barcode && <span className="text-xs text-muted-foreground">Código: {product.barcode}</span>}</span>
                <span className="shrink-0">{money(product.resalePrice ?? product.price ?? 0)}</span>
              </button>)}
              {!matchingProducts.length && <p className="p-3 text-sm text-muted-foreground">Nenhum produto encontrado.</p>}
            </div>}
            <p className="text-xs text-muted-foreground">Selecione um produto ou leia o código de barras para adicioná-lo à lista. Repita para incluir outros.</p>
          </div>
          <div className="space-y-2"><Label>Produtos da retirada ({withdrawalItems.length})</Label>
            {!withdrawalItems.length && <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">Nenhum produto adicionado.</p>}
            {withdrawalItems.map(item => {
              const product = products?.find(p => p.id === item.productId);
              if (!product) return null;
              const price = product.resalePrice ?? product.price ?? 0;
              return <div key={item.productId} className="flex flex-wrap items-center gap-3 rounded-md border bg-muted/30 p-3">
                <div className="min-w-32 flex-1"><p className="font-medium">{product.name}</p><p className="text-xs text-muted-foreground">{money(price)} / unidade{product.stockControlEnabled ? ` · Estoque: ${product.stock ?? 0}` : ''}</p></div>
                <div className="space-y-1"><Label htmlFor={'withdrawal-qty-' + item.productId} className="text-xs">Quantidade</Label><Input id={'withdrawal-qty-' + item.productId} className="w-20" type="number" min="1" step="1" value={item.quantity} onChange={event => setWithdrawalItems(items => items.map(line => line.productId === item.productId ? { ...line, quantity: event.target.value } : line))} /></div>
                <strong className="text-sm">{money(price * Math.max(0, Number(item.quantity) || 0))}</strong>
                <Button type="button" variant="ghost" size="icon" aria-label={'Excluir ' + product.name} onClick={() => setWithdrawalItems(items => items.filter(line => line.productId !== item.productId))}><Trash2 className="h-4 w-4 text-destructive" /></Button>
              </div>;
            })}
          </div>
          <div className="space-y-2"><Label htmlFor="withdrawal-note">Observação (opcional)</Label><Input id="withdrawal-note" value={note} onChange={event => setNote(event.target.value)} placeholder="Ex.: retirada para venda da semana" /></div>
          <div className="rounded-lg border bg-muted/40 p-4 text-sm"><div className="flex justify-between"><span>Valor de revenda</span><strong>{money(cartTotals.total)}</strong></div><div className="mt-2 flex justify-between"><span>Ganho estimado da empresa</span><strong>{money(cartTotals.gain)}</strong></div></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setWithdrawalOpen(false)} disabled={isSaving}>Cancelar</Button><Button onClick={saveWithdrawal} disabled={isSaving || !selectedResellerId || !withdrawalItems.length}>{isSaving ? 'Salvando...' : 'Registrar retirada'}</Button></DialogFooter>
      </DialogContent>
    </Dialog>

    <Dialog open={!!settlementReseller} onOpenChange={open => { if (!open) setSettlementReseller(null); }}><DialogContent className="sm:max-w-[680px]"><DialogHeader><DialogTitle>Acerto com {settlementReseller?.name}</DialogTitle><DialogDescription>Confirme as mercadorias não devolvidas e escolha como o pagamento será registrado no caixa.</DialogDescription></DialogHeader><div className="space-y-4 py-2">{!openCashSession && <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">Não há caixa aberto. Abra o caixa da empresa antes de finalizar este acerto.</div>}<div className="max-h-64 overflow-auto rounded-md border"><Table><TableHeader><TableRow><TableHead>Produto</TableHead><TableHead>Quantidade a acertar</TableHead><TableHead>Valor unitário</TableHead><TableHead>Total</TableHead></TableRow></TableHeader><TableBody>{settlementItems.map(({ item, quantityDue, amount }) => <TableRow key={item.id}><TableCell>{item.productName}</TableCell><TableCell>{quantityDue}</TableCell><TableCell>{money(item.unitPrice)}</TableCell><TableCell>{money(amount)}</TableCell></TableRow>)}{!settlementItems.length && <TableRow><TableCell colSpan={4} className="py-6 text-center text-muted-foreground">Não há mercadorias pendentes de acerto.</TableCell></TableRow>}</TableBody></Table></div><div className="flex items-center justify-between rounded-lg bg-muted p-4"><span className="font-medium">Total do acerto</span><strong className="text-xl">{money(settlementTotal)}</strong></div><div className="space-y-2"><Label htmlFor="settlement-payment-method">Espécie de pagamento</Label><Select value={settlementPaymentMethod} onValueChange={setSettlementPaymentMethod}><SelectTrigger id="settlement-payment-method"><SelectValue placeholder="Selecione a forma de pagamento" /></SelectTrigger><SelectContent>{['Dinheiro', 'PIX', 'Cartão de Débito', 'Cartão de Crédito'].map(method => <SelectItem key={method} value={method}>{method}</SelectItem>)}</SelectContent></Select><p className="text-xs text-muted-foreground">O recebimento será lançado como entrada no caixa aberto, com a espécie selecionada.</p></div></div><DialogFooter><Button variant="outline" onClick={() => setSettlementReseller(null)} disabled={isSaving}>Cancelar</Button><Button onClick={settleWithCompany} disabled={isSaving || !openCashSession || settlementTotal <= 0}>{isSaving ? 'Finalizando...' : 'Finalizar acerto'}</Button></DialogFooter></DialogContent></Dialog>

    <Dialog open={!!returningItem} onOpenChange={open => { if (!open) setReturningItem(null); }}><DialogContent className="sm:max-w-[480px]"><DialogHeader><DialogTitle>Registrar devolução</DialogTitle></DialogHeader><div className="space-y-4 py-4"><div className="rounded-lg border bg-muted/40 p-4 text-sm"><p className="font-semibold">{returningItem?.productName}</p><p className="mt-1 text-muted-foreground">Revendedor: {returningItem?.resellerName}</p><p className="text-muted-foreground">Ainda com o revendedor: {Math.max(0, Number(returningItem?.quantity || 0) - Number(returningItem?.returnedQuantity || 0))} unidade(s)</p><p className="text-muted-foreground">Disponível para devolução: {Math.max(0, Number(returningItem?.quantity || 0) - Number(returningItem?.returnedQuantity || 0) - Number(returningItem?.settledQuantity || 0))} unidade(s)</p></div><div className="space-y-2"><Label htmlFor="return-quantity">Quantidade devolvida</Label><Input id="return-quantity" type="number" min="1" max={Math.max(0, Number(returningItem?.quantity || 0) - Number(returningItem?.returnedQuantity || 0) - Number(returningItem?.settledQuantity || 0))} step="1" value={returnQuantity} onChange={event => setReturnQuantity(event.target.value)} /></div><p className="text-sm text-muted-foreground">O valor em posse do revendedor e o ganho estimado serão recalculados. O estoque será reposto se o controle de estoque do produto estiver ativo.</p></div><DialogFooter><Button variant="outline" onClick={() => setReturningItem(null)} disabled={isSaving}>Cancelar</Button><Button onClick={returnMerchandise} disabled={isSaving}>{isSaving ? 'Salvando...' : 'Confirmar devolução'}</Button></DialogFooter></DialogContent></Dialog>
  </div>;
}
