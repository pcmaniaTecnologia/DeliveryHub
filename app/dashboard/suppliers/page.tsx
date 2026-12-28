'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { Building2, ClipboardList, Plus, Search, Truck, Wallet, Pencil, PackageCheck, Ban, Trash2 } from 'lucide-react';
import { useFirestore } from '@/firebase';
import { usePurchaseCollection } from '@/hooks/use-purchase-collection';
import { PurchaseReport, emptyPurchaseFilters, matchesPurchaseFilters, type FinanceState } from '@/components/purchase-report';
import { useDashboardCompany } from '../layout';
import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import {
  type Supplier, type PurchaseOrder, type PurchaseItem, type PurchasePayable, purchaseMoney, purchaseTotal, purchaseErrorMessage,
  saveSupplier, createPurchase, changePurchaseStatus, createPurchasePayable,
} from '@/lib/supplier-purchases';

const emptySupplier = (): Omit<Supplier, 'id'> => ({
  name: '', document: '', contact: '', phone: '', email: '', notes: '', active: true,
});
const emptyItem = () => ({ description: '', quantity: '1', unitCost: '' });
const today = () => {
  const d = new Date();
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
};
const number = (value: string) => Number(value.replace(',', '.'));
const statusLabel = { ordered: 'Em aberto', received: 'Recebido', cancelled: 'Cancelado' };
const dateLabel = (date?: { toDate: () => Date } | null) => date?.toDate ? date.toDate().toLocaleDateString('pt-BR') : '—';

export default function SuppliersPage() {
  const db = useFirestore();
  const { companyId, access } = useDashboardCompany();
  const { toast } = useToast();
  const canAccess = !access || access.includes('payables');
  const suppliers = usePurchaseCollection<Supplier>(db, companyId, 'suppliers', canAccess);
  const orders = usePurchaseCollection<PurchaseOrder>(db, companyId, 'purchaseOrders', canAccess);
  const payables = usePurchaseCollection<PurchasePayable>(db, companyId, 'payables', canAccess);
  const [tab, setTab] = useState('orders');
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState(emptyPurchaseFilters);
  const [supplierOpen, setSupplierOpen] = useState(false);
  const [editingId, setEditingId] = useState<string>();
  const [supplierForm, setSupplierForm] = useState(emptySupplier);
  const [orderOpen, setOrderOpen] = useState(false);
  const [supplierId, setSupplierId] = useState('');
  const [items, setItems] = useState([emptyItem()]);
  const [dueDate, setDueDate] = useState(today);
  const [notes, setNotes] = useState('');
  const [detail, setDetail] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const supplierList = suppliers.data || [];
  const orderList = orders.data || [];
  const activeSuppliers = supplierList.filter(s => s.active);
  const openOrders = orderList.filter(o => o.status === 'ordered');
  const selected = orderList.find(o => o.id === detail);
  const payableById = useMemo(() => new Map((payables.data || []).map(p => [p.id, p])), [payables.data]);
  const linkedPayable = (order: PurchaseOrder) => payableById.get(order.payableId || 'purchase_' + order.id);
  const financeState = (order: PurchaseOrder): FinanceState => {
    if (payables.error || !payables.data) return 'unknown';
    const payable = linkedPayable(order);
    return !payable ? 'unlinked' : payable.status === 'pago' ? 'paid' : 'pending';
  };
  const financeLabel = (order: PurchaseOrder) => {
    const payable = linkedPayable(order);
    if (payables.error || payables.isLoading) return 'Financeiro indisponível';
    if (!payable) return order.payableId ? 'Conta não localizada' : 'Sem conta a pagar';
    return payable.status === 'pago' ? 'Quitado' : 'A pagar';
  };
  const filteredSuppliers = useMemo(() => (suppliers.data || []).filter(s =>
    [s.name, s.document, s.contact].some(v => (v || '').toLowerCase().includes(search.toLowerCase().trim()))
  ).sort((a, b) => a.name.localeCompare(b.name)), [suppliers.data, search]);
  const filteredOrders = (orders.data || []).filter(o =>
    matchesPurchaseFilters(o, filters, financeState(o)) && o.supplierName.toLowerCase().includes(search.toLowerCase().trim())
  ).sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
  const parsedItems: PurchaseItem[] = items.map(i => ({ description: i.description.trim(), quantity: number(i.quantity), unitCost: number(i.unitCost) }));

  async function run(action: () => Promise<void>, success: string) {
    setBusy(true);
    try { await action(); toast({ title: success }); }
    catch (e) { toast({ variant: 'destructive', title: 'Não foi possível concluir', description: purchaseErrorMessage(e) }); }
    finally { setBusy(false); }
  }
  function openSupplier(s?: Supplier) {
    setEditingId(s?.id);
    setSupplierForm(s ? { name: s.name, document: s.document || '', contact: s.contact || '', phone: s.phone || '', email: s.email || '', notes: s.notes || '', active: s.active } : emptySupplier());
    setSupplierOpen(true);
  }
  function submitSupplier(e: FormEvent) {
    e.preventDefault();
    if (!db || !companyId || !supplierForm.name.trim()) return;
    void run(async () => {
      await saveSupplier(db, companyId, { ...supplierForm, name: supplierForm.name.trim() }, editingId);
      setSupplierOpen(false);
      setTab('suppliers'); setSearch('');
      if (suppliers.error) suppliers.retry();
    }, 'Fornecedor salvo');
  }
  function openOrder() {
    if (!activeSuppliers.length) { openSupplier(); return; }
    setSupplierId(''); setItems([emptyItem()]); setDueDate(today()); setNotes(''); setOrderOpen(true);
  }
  function submitOrder(e: FormEvent) {
    e.preventDefault();
    const supplier = activeSuppliers.find(s => s.id === supplierId);
    if (!db || !companyId || !supplier) return;
    void run(async () => {
      await createPurchase(db, companyId, supplier, parsedItems, dueDate, notes);
      setOrderOpen(false);
    }, 'Pedido finalizado e conta a pagar criada');
  }
  function updateItem(index: number, field: keyof ReturnType<typeof emptyItem>, value: string) {
    setItems(current => current.map((item, i) => i === index ? { ...item, [field]: value } : item));
  }
  function statusChange(status: 'received' | 'cancelled') {
    if (!db || !companyId || !selected) return;
    if (status === 'cancelled' && !window.confirm('Cancelar este pedido de compra?')) return;
    void run(async () => { await changePurchaseStatus(db, companyId, selected.id, status); setDetail(null); },
      status === 'received' ? 'Recebimento registrado' : 'Pedido cancelado');
  }
  function makePayable() {
    if (!db || !companyId || !selected) return;
    void run(async () => { await createPurchasePayable(db, companyId, selected.id); setDetail(null); }, 'Conta criada em Pagar');
  }
  if (!canAccess) return <p>Acesso restrito a contas a pagar.</p>;
  return <div className="space-y-6">
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div><h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight"><Truck className="h-6 w-6 text-primary" /> Fornecedores</h1>
        <p className="text-sm text-muted-foreground">Organize seus fornecedores e acompanhe as compras da empresa.</p></div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => openSupplier()}><Plus className="mr-2 h-4 w-4" /> Fornecedor</Button>
        <Button onClick={openOrder}><Plus className="mr-2 h-4 w-4" /> Pedido de compra</Button>
      </div>
    </div>
    <div className="grid gap-3 sm:grid-cols-3">
      {[
        { title: 'Fornecedores ativos', value: String(activeSuppliers.length), icon: Building2 },
        { title: 'Compras em aberto', value: String(openOrders.length), icon: ClipboardList },
        { title: 'Valor em aberto', value: purchaseMoney(openOrders.reduce((sum, o) => sum + o.total, 0)), icon: Wallet },
      ].map(({ title, value, icon: Icon }) => <Card key={title}><CardContent className="flex items-center gap-4 p-5">
        <span className="rounded-xl bg-primary/10 p-3 text-primary"><Icon className="h-5 w-5" /></span>
        <div><p className="text-sm text-muted-foreground">{title}</p><p className="text-xl font-bold">{value}</p></div>
      </CardContent></Card>)}
    </div>
    {(suppliers.error || orders.error || payables.error) && <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
      <span>Não foi possível carregar parte dos dados de compras e do financeiro.</span>
      <Button variant="outline" size="sm" onClick={() => { suppliers.retry(); orders.retry(); payables.retry(); }}>Tentar novamente</Button>
    </div>}
    <Tabs value={tab} onValueChange={v => { setTab(v); setSearch(''); }}>
      <TabsList><TabsTrigger value="orders">Pedidos de compra</TabsTrigger><TabsTrigger value="suppliers">Cadastro de fornecedores</TabsTrigger></TabsList>
      <div className="my-4 flex flex-wrap gap-3">
        <div className="relative min-w-48 flex-1"><Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
          <Input className="pl-9" placeholder="Buscar fornecedor..." value={search} onChange={e => setSearch(e.target.value)} /></div>
      </div>
      <TabsContent value="orders" className="space-y-3">
        <PurchaseReport filters={filters} setFilters={setFilters} suppliers={supplierList} orders={filteredOrders} financeState={financeState} search={search} />
        <h2 className="pt-2 text-lg font-semibold">Pedidos de compra</h2>
        {orders.isLoading && <p>Carregando compras...</p>}
        {!orders.isLoading && !filteredOrders.length && <Card><CardContent className="p-8 text-center text-muted-foreground">Nenhum pedido de compra encontrado.</CardContent></Card>}
        {filteredOrders.map(order => <Card key={order.id}><CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div><p className="font-semibold">{order.supplierName}</p><p className="text-sm text-muted-foreground">Pedido {order.id.slice(0, 8).toUpperCase()} · {order.items.length} item(ns) · Vence {dateLabel(order.dueDate)}</p></div>
          <div className="flex flex-wrap items-center gap-3"><Badge variant={order.status === 'cancelled' ? 'destructive' : 'secondary'}>{statusLabel[order.status]}</Badge>
            {order.status !== 'cancelled' && <Badge variant="outline" className={linkedPayable(order)?.status === 'pago' ? 'border-emerald-500 text-emerald-700' : ''}>{financeLabel(order)}</Badge>}
            <strong>{purchaseMoney(order.total)}</strong><Button variant="outline" size="sm" onClick={() => setDetail(order.id)}>Detalhes</Button></div>
        </CardContent></Card>)}
      </TabsContent>
      <TabsContent value="suppliers" className="space-y-3">
        {suppliers.isLoading && <p>Carregando fornecedores...</p>}
        {!suppliers.isLoading && !filteredSuppliers.length && <Card><CardContent className="p-8 text-center text-muted-foreground">Nenhum fornecedor encontrado.</CardContent></Card>}
        {filteredSuppliers.map(s => <Card key={s.id}><CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div><p className="font-semibold">{s.name}</p><p className="text-sm text-muted-foreground">{[s.contact, s.phone, s.email].filter(Boolean).join(' · ') || 'Sem contato informado'}</p></div>
          <div className="flex items-center gap-3"><Badge variant="secondary">{s.active ? 'Ativo' : 'Inativo'}</Badge>
            <Button variant="outline" size="sm" onClick={() => openSupplier(s)}><Pencil className="mr-1 h-4 w-4" /> Editar</Button></div>
        </CardContent></Card>)}
      </TabsContent>
    </Tabs>
    <Dialog open={supplierOpen} onOpenChange={setSupplierOpen}><DialogContent className="max-h-[90vh] overflow-y-auto">
      <DialogHeader><DialogTitle>{editingId ? 'Editar fornecedor' : 'Novo fornecedor'}</DialogTitle><DialogDescription>Dados de contato e identificação.</DialogDescription></DialogHeader>
      <form onSubmit={submitSupplier} className="space-y-3">
        {([['name', 'Nome / Razão social'], ['document', 'CNPJ ou CPF'], ['contact', 'Pessoa de contato'], ['phone', 'Telefone'], ['email', 'E-mail']] as const).map(([key, label]) =>
          <div key={key} className="space-y-1"><Label htmlFor={'supplier-' + key}>{label}</Label><Input id={'supplier-' + key} type={key === 'email' ? 'email' : 'text'} required={key === 'name'} value={supplierForm[key]} onChange={e => setSupplierForm(f => ({ ...f, [key]: e.target.value }))} /></div>)}
        <div className="space-y-1"><Label htmlFor="supplier-notes">Observações</Label><Textarea id="supplier-notes" value={supplierForm.notes} onChange={e => setSupplierForm(f => ({ ...f, notes: e.target.value }))} /></div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={supplierForm.active} onChange={e => setSupplierForm(f => ({ ...f, active: e.target.checked }))} /> Fornecedor ativo</label>
        <DialogFooter><Button type="submit" disabled={busy}>Salvar fornecedor</Button></DialogFooter>
      </form>
    </DialogContent></Dialog>
    <Dialog open={orderOpen} onOpenChange={setOrderOpen}><DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
      <DialogHeader><DialogTitle>Novo pedido de compra</DialogTitle><DialogDescription>Informe o fornecedor, os itens e o vencimento.</DialogDescription></DialogHeader>
      <form onSubmit={submitOrder} className="space-y-4">
        <div className="space-y-1"><Label htmlFor="purchase-supplier">Fornecedor</Label>
          <select id="purchase-supplier" required className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={supplierId} onChange={e => setSupplierId(e.target.value)}>
            <option value="">Selecione</option>{activeSuppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select></div>
        {items.map((item, i) => <div key={i} className="grid grid-cols-2 gap-2 rounded-lg border p-3 sm:grid-cols-[2fr_1fr_1fr_auto]">
          <div className="col-span-2 space-y-1 sm:col-span-1"><Label>Descrição</Label><Input aria-label={'Descrição do item ' + (i + 1)} required value={item.description} onChange={e => updateItem(i, 'description', e.target.value)} /></div>
          <div className="space-y-1"><Label>Quantidade</Label><Input aria-label={'Quantidade do item ' + (i + 1)} type="number" min="0.001" step="any" required value={item.quantity} onChange={e => updateItem(i, 'quantity', e.target.value)} /></div>
          <div className="space-y-1"><Label>Custo unitário</Label><Input aria-label={'Custo do item ' + (i + 1)} type="number" min="0.01" step="0.01" required value={item.unitCost} onChange={e => updateItem(i, 'unitCost', e.target.value)} /></div>
          <div className="flex items-end"><Button type="button" variant="ghost" size="icon" disabled={items.length === 1} aria-label="Remover item" onClick={() => setItems(current => current.filter((_, index) => index !== i))}><Trash2 className="h-4 w-4" /></Button></div>
        </div>)}
        <Button type="button" variant="outline" size="sm" disabled={items.length >= 100} onClick={() => setItems(current => [...current, emptyItem()])}><Plus className="mr-1 h-4 w-4" /> Adicionar item</Button>
        <div className="space-y-1"><Label htmlFor="purchase-due">Vencimento</Label><Input id="purchase-due" type="date" required value={dueDate} onChange={e => setDueDate(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="purchase-notes">Observações</Label><Textarea id="purchase-notes" value={notes} onChange={e => setNotes(e.target.value)} /></div>
        <DialogFooter><strong className="mr-auto self-center">Total {purchaseMoney(purchaseTotal(parsedItems.filter(i => Number.isFinite(i.quantity) && Number.isFinite(i.unitCost))))}</strong>
          <Button type="submit" disabled={busy}>Finalizar pedido</Button></DialogFooter>
      </form>
    </DialogContent></Dialog>
    <Dialog open={!!selected} onOpenChange={open => { if (!open) setDetail(null); }}><DialogContent className="max-h-[90vh] overflow-y-auto">
      {selected && <><DialogHeader><DialogTitle>Compra · {selected.supplierName}</DialogTitle><DialogDescription>{statusLabel[selected.status]} · Vencimento {dateLabel(selected.dueDate)}</DialogDescription></DialogHeader>
        <div className="space-y-2">{selected.items.map((item, i) => <div key={i} className="flex justify-between gap-3 border-b pb-2 text-sm">
          <span>{item.description} · {item.quantity} × {purchaseMoney(item.unitCost)}</span><strong>{purchaseMoney(item.quantity * item.unitCost)}</strong></div>)}</div>
        <p className="text-lg font-bold">Total {purchaseMoney(selected.total)}</p>
        {selected.status !== 'cancelled' && <p className="text-sm font-medium">Financeiro · {financeLabel(selected)}</p>}
        {selected.notes && <p className="text-sm text-muted-foreground">{selected.notes}</p>}
        <div className="flex flex-wrap gap-2">
          {selected.status === 'ordered' && <Button disabled={busy} onClick={() => statusChange('received')}><PackageCheck className="mr-2 h-4 w-4" /> Marcar recebido</Button>}
          {selected.status !== 'cancelled' && !linkedPayable(selected) && !payables.isLoading && !payables.error && <Button variant="outline" disabled={busy} onClick={makePayable}><Wallet className="mr-2 h-4 w-4" /> Gerar conta a pagar</Button>}
          {selected.status === 'ordered' && !selected.payableId && !linkedPayable(selected) && <Button variant="ghost" disabled={busy} onClick={() => statusChange('cancelled')}><Ban className="mr-2 h-4 w-4" /> Cancelar pedido</Button>}
        </div>
        <p className="text-xs text-muted-foreground">O recebimento é um controle de compras. O estoque de produtos não é alterado automaticamente.</p>
      </>}
    </DialogContent></Dialog>
  </div>;
}
