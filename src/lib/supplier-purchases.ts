import {
  collection, doc, runTransaction, serverTimestamp, setDoc, Timestamp, writeBatch,
  type Firestore,
} from 'firebase/firestore';

export type Supplier = {
  id: string;
  name: string;
  document: string;
  contact: string;
  phone: string;
  email: string;
  notes: string;
  active: boolean;
};
export type PurchaseItem = { description: string; quantity: number; unitCost: number };
export type PurchaseStatus = 'ordered' | 'received' | 'cancelled';
export type PurchaseOrder = {
  id: string;
  supplierId: string;
  supplierName: string;
  items: PurchaseItem[];
  total: number;
  status: PurchaseStatus;
  dueDate: Timestamp;
  createdAt?: Timestamp | null;
  notes: string;
  payableId?: string;
};
export type PurchasePayable = { id: string; purchaseOrderId?: string; status: 'pendente' | 'pago'; paidAt?: Timestamp | null };

const purchasePayableId = (orderId: string) => 'purchase_' + orderId;
const purchasePayableData = (orderId: string, order: Pick<PurchaseOrder, 'supplierId' | 'supplierName' | 'total' | 'dueDate' | 'notes'>) => ({
  description: 'Compra - ' + order.supplierName, amount: order.total,
  category: 'Fornecedor', status: 'pendente', dueDate: order.dueDate,
  purchaseOrderId: orderId, supplierId: order.supplierId, createdAt: serverTimestamp(), notes: order.notes || '',
});

export const purchaseMoney = (value: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value || 0);
export const purchaseTotal = (items: PurchaseItem[]) =>
  Math.round(items.reduce((sum, item) => sum + Math.round(item.quantity * item.unitCost * 100), 0)) / 100;

export function purchaseErrorMessage(error: unknown) {
  if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'permission-denied') {
    return 'O Firestore recusou o acesso. Verifique as regras de fornecedores e a permissão de Pagar desta empresa.';
  }
  return error instanceof Error ? error.message : 'Tente novamente.';
}

export async function saveSupplier(db: Firestore, companyId: string, values: Omit<Supplier, 'id'>, id?: string) {
  const ref = id ? doc(db, 'companies', companyId, 'suppliers', id) : doc(collection(db, 'companies', companyId, 'suppliers'));
  await setDoc(ref, { ...values, updatedAt: serverTimestamp(), ...(!id ? { createdAt: serverTimestamp() } : {}) }, { merge: true });
}

export async function createPurchase(db: Firestore, companyId: string, supplier: Supplier, items: PurchaseItem[], dueDate: string, notes: string) {
  const [year, month, day] = dueDate.split('-').map(Number);
  if (!year || !month || !day || !items.length || items.length > 100 || items.some(item =>
    !item.description.trim() || !Number.isFinite(item.quantity) || item.quantity <= 0 ||
    !Number.isFinite(item.unitCost) || item.unitCost <= 0)) throw new Error('Confira os itens e o vencimento.');
  const ref = doc(collection(db, 'companies', companyId, 'purchaseOrders'));
  const order = {
    supplierId: supplier.id, supplierName: supplier.name,
    items: items.map(item => ({ ...item, description: item.description.trim() })),
    total: purchaseTotal(items), status: 'ordered', notes: notes.trim(),
    dueDate: Timestamp.fromDate(new Date(year, month - 1, day, 12)),
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  };
  const payableRef = doc(db, 'companies', companyId, 'payables', purchasePayableId(ref.id));
  const batch = writeBatch(db);
  batch.set(ref, order);
  batch.set(payableRef, purchasePayableData(ref.id, order));
  await batch.commit();
}

export async function changePurchaseStatus(db: Firestore, companyId: string, id: string, status: 'received' | 'cancelled') {
  const ref = doc(db, 'companies', companyId, 'purchaseOrders', id);
  await runTransaction(db, async transaction => {
    const payableRef = doc(db, 'companies', companyId, 'payables', purchasePayableId(id));
    const [snap, payableSnap] = await Promise.all([transaction.get(ref), transaction.get(payableRef)]);
    const order = snap.data();
    if (!order || order.status !== 'ordered') throw new Error('O pedido já foi alterado.');
    if (status === 'cancelled' && (order.payableId || payableSnap.exists())) throw new Error('Este pedido já possui conta a pagar.');
    if (status === 'received') {
      if (!payableSnap.exists()) transaction.set(payableRef, purchasePayableData(id, order as PurchaseOrder));
      transaction.update(ref, { status, payableId: payableRef.id, updatedAt: serverTimestamp() });
    } else transaction.update(ref, { status, updatedAt: serverTimestamp() });
  });
}

export async function createPurchasePayable(db: Firestore, companyId: string, id: string) {
  const orderRef = doc(db, 'companies', companyId, 'purchaseOrders', id);
  const payableId = purchasePayableId(id);
  const payableRef = doc(db, 'companies', companyId, 'payables', payableId);
  await runTransaction(db, async transaction => {
    const [orderSnap, payableSnap] = await Promise.all([transaction.get(orderRef), transaction.get(payableRef)]);
    const order = orderSnap.data();
    if (!order || order.status === 'cancelled') throw new Error('Pedido indisponível.');
    if (payableSnap.exists()) throw new Error('Este pedido já possui conta a pagar.');
    transaction.set(payableRef, purchasePayableData(id, order as PurchaseOrder));
    transaction.update(orderRef, { payableId, updatedAt: serverTimestamp() });
  });
}
