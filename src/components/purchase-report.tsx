'use client';

import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { BarChart3, Printer } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { type PurchaseOrder, type Supplier, purchaseMoney } from '@/lib/supplier-purchases';

export type FinanceState = 'paid' | 'pending' | 'unlinked' | 'unknown';
export type PurchaseFilters = { supplier: string; status: string; finance: string; start: string; end: string };
export const emptyPurchaseFilters = (): PurchaseFilters => ({ supplier: 'all', status: 'all', finance: 'all', start: '', end: '' });
const financeNames: Record<FinanceState, string> = { paid: 'Quitado', pending: 'A pagar', unlinked: 'Sem conta a pagar', unknown: 'Financeiro indisponível' };
const orderNames = { ordered: 'Em aberto', received: 'Recebido', cancelled: 'Cancelado' };

function localDay(date: Date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}
export function purchaseDate(order: PurchaseOrder) {
  return order.createdAt?.toDate?.() || order.dueDate?.toDate?.() || null;
}
export function matchesPurchaseFilters(order: PurchaseOrder, filters: PurchaseFilters, finance: FinanceState) {
  const date = purchaseDate(order);
  const day = date ? localDay(date) : '';
  return (filters.supplier === 'all' || order.supplierId === filters.supplier)
    && (filters.status === 'all' || order.status === filters.status)
    && (filters.finance === 'all' || finance === filters.finance)
    && (!filters.start || (!!day && day >= filters.start))
    && (!filters.end || (!!day && day <= filters.end));
}

export function PurchaseReport({ filters, setFilters, suppliers, orders, financeState, search }: {
  filters: PurchaseFilters; setFilters: (filters: PurchaseFilters) => void; suppliers: Supplier[];
  orders: PurchaseOrder[]; financeState: (order: PurchaseOrder) => FinanceState; search: string;
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  const totals = useMemo(() => {
    const valid = orders.filter(order => order.status !== 'cancelled');
    const bySupplier = new Map<string, { name: string; value: number }>();
    const byMonth = new Map<string, number>();
    for (const order of valid) {
      const value = Number.isFinite(order.total) ? order.total : 0;
      const current = bySupplier.get(order.supplierId) || { name: order.supplierName, value: 0 };
      current.value += value;
      bySupplier.set(order.supplierId, current);
      const date = purchaseDate(order);
      if (date) {
        const month = localDay(date).slice(0, 7);
        byMonth.set(month, (byMonth.get(month) || 0) + value);
      }
    }
    return {
      total: valid.reduce((sum, order) => sum + (Number.isFinite(order.total) ? order.total : 0), 0),
      suppliers: [...bySupplier.values()].sort((a, b) => b.value - a.value).slice(0, 8),
      months: [...byMonth.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, value]) => ({ name: month.slice(5) + '/' + month.slice(0, 4), value })),
    };
  }, [orders]);
  function update(key: keyof PurchaseFilters, value: string) { setFilters({ ...filters, [key]: value }); }
  function preset(value: string) {
    const now = new Date();
    const end = localDay(now);
    if (value === 'all') { setFilters({ ...filters, start: '', end: '' }); return; }
    const start = new Date(now);
    if (value === 'month') start.setDate(1);
    else start.setDate(start.getDate() - (Number(value) - 1));
    setFilters({ ...filters, start: localDay(start), end });
  }
  return <section className="space-y-4">
    <Card className="print:hidden"><CardHeader><CardTitle className="flex items-center gap-2 text-lg"><BarChart3 className="h-5 w-5" /> Relatório de compras</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <div className="space-y-1"><Label htmlFor="purchase-filter-supplier">Fornecedor</Label><select id="purchase-filter-supplier" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={filters.supplier} onChange={e => update('supplier', e.target.value)}>
            <option value="all">Todos os fornecedores</option>{suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select></div>
          <div className="space-y-1"><Label htmlFor="purchase-filter-status">Situação da compra</Label><select id="purchase-filter-status" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={filters.status} onChange={e => update('status', e.target.value)}>
            <option value="all">Todas</option><option value="ordered">Em aberto</option><option value="received">Recebido</option><option value="cancelled">Cancelado</option>
          </select></div>
          <div className="space-y-1"><Label htmlFor="purchase-filter-finance">Situação financeira</Label><select id="purchase-filter-finance" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={filters.finance} onChange={e => update('finance', e.target.value)}>
            <option value="all">Todas</option>{Object.entries(financeNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
          </select></div>
          <div className="space-y-1"><Label htmlFor="purchase-filter-start">Compra de</Label><Input id="purchase-filter-start" type="date" value={filters.start} onChange={e => update('start', e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="purchase-filter-end">Compra até</Label><Input id="purchase-filter-end" type="date" value={filters.end} onChange={e => update('end', e.target.value)} /></div>
        </div>
        {filters.start && filters.end && filters.start > filters.end && <p role="alert" className="text-sm text-destructive">A data inicial deve ser anterior à final.</p>}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => preset('month')}>Este mês</Button>
          <Button variant="outline" size="sm" onClick={() => preset('7')}>7 dias</Button>
          <Button variant="outline" size="sm" onClick={() => preset('30')}>30 dias</Button>
          <Button variant="ghost" size="sm" onClick={() => setFilters(emptyPurchaseFilters())}>Limpar filtros</Button>
          <Button className="sm:ml-auto" size="sm" disabled={!mounted || !orders.length} onClick={() => window.print()}><Printer className="mr-2 h-4 w-4" /> Imprimir relatório</Button>
        </div>
      </CardContent>
    </Card>
    <div className="grid gap-4 lg:grid-cols-2 print:hidden">
      <Card><CardHeader><CardTitle className="text-base">Compras por mês</CardTitle></CardHeader><CardContent>
        {totals.months.length ? <div className="h-64"><ResponsiveContainer width="100%" height="100%"><BarChart data={totals.months} margin={{ left: 8, right: 12 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="name" /><YAxis width={70} tickFormatter={v => purchaseMoney(Number(v))} /><Tooltip formatter={v => purchaseMoney(Number(v))} /><Bar dataKey="value" name="Compras" fill="#6366f1" radius={[5, 5, 0, 0]} isAnimationActive={false} />
        </BarChart></ResponsiveContainer></div> : <p className="py-10 text-center text-sm text-muted-foreground">Sem compras no período.</p>}
      </CardContent></Card>
      <Card><CardHeader><CardTitle className="text-base">Maiores fornecedores</CardTitle></CardHeader><CardContent>
        {totals.suppliers.length ? <div className="space-y-3">{totals.suppliers.map((s, i) => <div key={i}>
          <div className="mb-1 flex justify-between gap-3 text-sm"><span className="truncate">{s.name}</span><strong className="whitespace-nowrap">{purchaseMoney(s.value)}</strong></div>
          <div className="h-2 rounded-full bg-muted"><div className="h-2 rounded-full bg-indigo-500" style={{ width: `${s.value / totals.suppliers[0].value * 100}%` }} /></div>
        </div>)}</div> : <p className="py-10 text-center text-sm text-muted-foreground">Sem compras no período.</p>}
      </CardContent></Card>
    </div>
    <p className="text-xs text-muted-foreground print:hidden">{orders.length} pedido(s) nos filtros · {purchaseMoney(totals.total)} em compras, excluindo cancelados. Datas pela criação do pedido.</p>
    {mounted && createPortal(<div id="purchase-print-root">
      <style>{`#purchase-print-root { display:none } @media print { body > *:not(#purchase-print-root) { display:none !important } #purchase-print-root { display:block !important; color:#000; background:#fff; font: 11pt Arial,sans-serif; } #purchase-print-root table { width:100%; border-collapse:collapse; margin:12px 0 } #purchase-print-root th, #purchase-print-root td { border-bottom:1px solid #aaa; padding:6px; text-align:left } #purchase-print-root tr { break-inside:avoid } }`}</style>
      <h1>Relatório de compras</h1>
      <p>Período {filters.start || 'início'} até {filters.end || 'hoje / sem limite'} · Fornecedor {filters.supplier === 'all' ? 'Todos' : suppliers.find(s => s.id === filters.supplier)?.name || 'Selecionado'}</p>
      <p>Situação {filters.status === 'all' ? 'Todas' : orderNames[filters.status as keyof typeof orderNames]} · Financeiro {filters.finance === 'all' ? 'Todos' : financeNames[filters.finance as FinanceState]}{search ? ` · Busca ${search}` : ''}</p>
      <p>{orders.length} pedido(s) · Total sem cancelados: {purchaseMoney(totals.total)}</p>
      <table><thead><tr><th>Data</th><th>Fornecedor</th><th>Compra</th><th>Financeiro</th><th>Valor</th></tr></thead>
        <tbody>{orders.map(o => <tr key={o.id}><td>{purchaseDate(o)?.toLocaleDateString('pt-BR') || '—'}</td><td>{o.supplierName}</td><td>{orderNames[o.status]}</td><td>{financeNames[financeState(o)]}</td><td>{purchaseMoney(o.total)}</td></tr>)}</tbody></table>
      <h2>Compras por mês</h2>{totals.months.map(m => <p key={m.name}>{m.name} · {purchaseMoney(m.value)}</p>)}
      <h2>Maiores fornecedores</h2>{totals.suppliers.map((s, i) => <p key={i}>{s.name} · {purchaseMoney(s.value)}</p>)}
    </div>, document.body)}
  </section>;
}
