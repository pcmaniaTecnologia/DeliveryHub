'use client';

import { useState, useEffect, Suspense, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
  SheetFooter,
} from '@/components/ui/sheet';
import { getOrderErrorMessage } from '@/lib/order-error';
import { createCartOrder } from '@/lib/create-cart-order';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Separator } from '@/components/ui/separator';
import { useCart, type CartItem } from '@/context/cart-context';
import { Trash2, LogOut, ShieldCheck, Minus, Plus, ShoppingCart } from 'lucide-react';
import { useFirestore, useUser, useMemoFirebase, useCollection } from '@/firebase';
import { collection, serverTimestamp } from 'firebase/firestore';
import { useToast } from '@/hooks/use-toast';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

const CartItemCard = ({ item }: { item: CartItem }) => {
    const { updateQuantity, removeFromCart, updateNotes } = useCart();
    
    return (
        <div className="flex items-start gap-4">
            <div className="flex-grow">
                <p className="font-semibold">{item.product.name}</p>
                <div className="flex justify-between items-center">
                    <p className="text-sm text-muted-foreground">R$ {item.finalPrice.toFixed(2)}</p>
                </div>
                {item.selectedVariants && item.selectedVariants.length > 0 && (
                    <div className="text-xs text-muted-foreground mt-1 bg-muted/50 p-1 rounded">
                        {item.selectedVariants.map(v => `${v.itemName}${v.price > 0 ? ` (+R$${v.price.toFixed(2)})` : ''}`).join(', ')}
                    </div>
                )}
                <Textarea 
                    placeholder='Observações (Ex: Sem cebola)'
                    value={item.notes}
                    onChange={(e) => updateNotes(item.id, e.target.value)}
                    className="mt-2 text-xs min-h-[40px]"
                    rows={1}
                />
            </div>
            <div className="flex flex-col items-center gap-2">
                <div className="flex items-center gap-2">
                    <Button variant="outline" size="icon" className="h-7 w-7" onClick={() => updateQuantity(item.id, item.quantity - 1)}><Minus className="h-3 w-3" /></Button>
                    <span className="font-bold text-sm min-w-4 text-center">{item.product.isSoldByWeight ? `${item.quantity.toFixed(3).replace('.', ',')}kg` : item.quantity}</span>
                    <Button variant="outline" size="icon" className="h-7 w-7" onClick={() => updateQuantity(item.id, item.quantity + 1)}><Plus className="h-3 w-3" /></Button>
                </div>
                <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" onClick={() => removeFromCart(item.id)}><Trash2 className="h-3.5 w-3.5" /></Button>
            </div>
        </div>
    );
};

export default function WaiterCartSheet({ companyId }: { companyId: string}) {
  const { cartItems, totalItems, totalPrice, clearCart } = useCart();
  const firestore = useFirestore();
  const { toast } = useToast();
  const router = useRouter();
  
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submissionInFlight = useRef(false);
  const [isOrderFinished, setIsOrderFinished] = useState(false);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  
  const [waiterSession, setWaiterSession] = useState<{id: string, name: string, pin: string} | null>(null);

  const searchParams = useSearchParams();
  const urlTable = searchParams?.get('table') ?? null;
  const urlWaiter = searchParams?.get('waiter') ?? null;
  const isAdminSession = searchParams?.get('admin') === 'true';
  const { user, isUserLoading } = useUser();

  const [tableNumber, setTableNumber] = useState(urlTable || '');
  const [customerName, setCustomerName] = useState('');

  useEffect(() => {
    if (urlTable) {
        setTableNumber(urlTable);
    }
  }, [urlTable]);

  useEffect(() => {
    if (isAdminSession) {
        setWaiterSession({id: 'admin', name: 'Administrador(a)', pin: ''});
        return;
    }
    if (urlWaiter) {
        setWaiterSession({id: 'url_waiter', name: urlWaiter, pin: ''});
        return;
    }
    const session = localStorage.getItem(`waiter_session_${companyId}`);
    if (session) {
        setWaiterSession(JSON.parse(session));
    } else {
        router.push(`/waiter/${companyId}`);
    }
  }, [companyId, router, isAdminSession, urlWaiter]);

  const productsRef = useMemoFirebase(() => {
    if (!firestore || !companyId) return null;
    return collection(firestore, `companies/${companyId}/products`);
  }, [firestore, companyId]);
  
  const { data: productsData } = useCollection<any>(productsRef);

  const finalTotal = totalPrice; // No delivery fee for tables

  const handlePlaceOrder = async () => {
    if (submissionInFlight.current || cartItems.length === 0) return;
    if (!firestore || !companyId || !waiterSession) return;
    if (isUserLoading || !user) {
        toast({ variant: 'destructive', title: 'Conectando ao sistema', description: 'Aguarde alguns segundos e tente enviar a comanda novamente.' });
        return;
    }

    if (!tableNumber.trim()) {
        toast({ variant: 'destructive', title: 'Número da Mesa Obrigatório' });
        return;
    }

    // Check for out of stock, deleted, inactive, or modified items
    const invalidItems: string[] = [];

    for (const item of cartItems) {
        const freshProduct = productsData?.find((p: any) => p.id === item.product.id);
        
        if (!freshProduct) {
            invalidItems.push(`"${item.product.name}" (Removido)`);
            continue;
        }

        if (freshProduct.isActive === false) {
            invalidItems.push(`"${item.product.name}" (Indisponível)`);
            continue;
        }

        if (Number(freshProduct.price) !== Number(item.product.price)) {
            invalidItems.push(`"${item.product.name}" (Preço atualizado)`);
            continue;
        }

        if (freshProduct.name !== item.product.name) {
            invalidItems.push(`"${item.product.name}" (Alterado para "${freshProduct.name}")`);
            continue;
        }

        if (freshProduct.stockControlEnabled && freshProduct.blockIfOutOfStock !== false) {
             const currentStock = Number(freshProduct.stock) || 0;
             if (currentStock < item.quantity) {
                 invalidItems.push(`"${item.product.name}" (Estoque insuficiente)`);
                 continue;
             }
        }
    }

    if (invalidItems.length > 0) {
        toast({
            variant: 'destructive',
            title: 'Ops! Comanda Desatualizada',
            description: `Alguns itens mudaram no cardápio: ${invalidItems.join(', ')}. Por favor, remova-os e adicione novamente.`
        });
        return;
    }
    
    const ordersRef = collection(firestore, 'companies', companyId, 'orders');

    const orderData = {
        companyId: companyId,
        customerId: user.uid,
        customerName: (customerName || '').trim() || 'Cliente na Mesa',
        customerPhone: '',
        orderDate: serverTimestamp(),
        status: 'Novo',
        deliveryAddress: `Mesa ${(tableNumber || '').trim()}`,
        deliveryType: 'Mesa',
        tableNumber: (tableNumber || '').trim(),
        waiterName: waiterSession.name || 'Garçom',
        deliveryFee: 0,
        paymentMethod: 'A Combinar',
        orderItems: cartItems.map(item => ({
            productId: item.product.id || 'unknown',
            productName: item.product.name || 'Produto',
            printSector: item.product.printSector || 'Geral',
            quantity: Number(item.quantity) || 1,
            unitPrice: Number(item.product.price) || 0,
            finalPrice: Number(item.finalPrice) || 0,
            notes: (item.notes || '').trim(),
            selectedVariants: (item.selectedVariants || []).map(v => ({
                groupName: v.groupName || '',
                itemName: v.itemName || '',
                price: Number(v.price) || 0
            })),
            isSoldByWeight: !!item.product.isSoldByWeight,
        })),
        totalAmount: Number(finalTotal) || 0,
    };
    
    submissionInFlight.current = true;
    setIsSubmitting(true);
    try {
        await createCartOrder(ordersRef, orderData, cartItems);
        setIsOrderFinished(true);
        clearCart();
        setIsCheckoutOpen(false);
        if (!urlTable) setTableNumber('');
        setCustomerName('');
    } catch (error) {
        toast({ variant: 'destructive', title: 'Erro ao lançar comanda', description: getOrderErrorMessage(error) });
    } finally {
        submissionInFlight.current = false;
        setIsSubmitting(false);
    }
  };

  const handleLogout = () => {
      if (isAdminSession) {
          router.push('/dashboard/comandas');
          return;
      }
      localStorage.removeItem(`waiter_session_${companyId}`);
      router.push(`/waiter/${companyId}`);
  };

  return (
    <>


      <Sheet onOpenChange={(open) => !open && setIsCheckoutOpen(false)}>
        <SheetTrigger asChild>
          <Button className="fixed bottom-6 right-6 z-20 h-16 w-16 rounded-full shadow-lg">
            <ShoppingCart className="h-8 w-8" />
            {totalItems > 0 && <Badge variant="destructive" className="absolute -top-1 -right-1 h-6 w-6 justify-center rounded-full">{totalItems}</Badge>}
          </Button>
        </SheetTrigger>
        <SheetContent className="flex flex-col sm:max-w-md w-full">
            {isCheckoutOpen ? (
                <>
                    <SheetHeader><SheetTitle>Lançar Comanda na Mesa</SheetTitle></SheetHeader>
                    <ScrollArea className="flex-grow pr-4">
                        <div className="space-y-4 py-4">
                            <div className="grid gap-2">
                                <Label className="text-lg">Número da Mesa <span className="text-destructive">*</span></Label>
                                <Input 
                                    placeholder="Ex: 05, 12, Varanda" 
                                    className={`text-2xl h-14 ${urlTable ? 'bg-muted text-muted-foreground' : ''}`} 
                                    value={tableNumber} 
                                    readOnly={!!urlTable}
                                    onChange={e => setTableNumber(e.target.value)} 
                                    autoFocus={!urlTable}
                                />
                            </div>
                            <div className="grid gap-2 mt-4">
                                <Label>Nome do Cliente (Opcional)</Label>
                                <Input placeholder="Para facilitar a identificação" value={customerName} onChange={e => setCustomerName(e.target.value)} />
                            </div>
                        </div>
                    </ScrollArea>
                    <SheetFooter className="pt-4 border-t flex flex-col sm:flex-col sm:space-x-0 gap-2">
                        <div className="space-y-1 text-sm w-full">
                            <div className="flex justify-between font-bold text-xl pt-1"><span>Total do Pedido</span><span className="text-primary">R$ {finalTotal.toFixed(2)}</span></div>
                        </div>
                        <Button className="w-full h-14 text-xl shadow-md mt-2" onClick={handlePlaceOrder} disabled={isSubmitting || isUserLoading || !user}>{isSubmitting ? 'Processando...' : isUserLoading || !user ? 'Conectando...' : 'Enviar para a Cozinha'}</Button>
                        <Button variant="ghost" className="w-full mt-1" onClick={() => setIsCheckoutOpen(false)}>Voltar aos Itens</Button>
                    </SheetFooter>
                </>
            ) : (
                <>
                    <SheetHeader><SheetTitle>Comanda Atual</SheetTitle></SheetHeader>
                    <ScrollArea className="flex-grow"><div className="space-y-4 py-4">{cartItems.length > 0 ? cartItems.map(item => <CartItemCard key={item.id} item={item} />) : <p className="text-center text-muted-foreground py-8">Nenhum item adicionado na comanda.</p>}</div></ScrollArea>
                    <SheetFooter className="pt-4 border-t flex flex-col sm:flex-col sm:space-x-0 gap-2">
                        <div className="flex justify-between font-bold text-lg w-full"><span>Subtotal</span><span>R$ {totalPrice.toFixed(2)}</span></div>
                        <Button className="w-full h-12 text-lg" onClick={() => setIsCheckoutOpen(true)} disabled={cartItems.length === 0}>Lançar Pedido</Button>
                    </SheetFooter>
                </>
            )}
        </SheetContent>
      </Sheet>
      <AlertDialog open={isOrderFinished} onOpenChange={setIsOrderFinished}>
        <AlertDialogContent>
            <AlertDialogHeader><AlertDialogTitle>Comanda Lançada!</AlertDialogTitle><AlertDialogDescription>O pedido da Mesa {tableNumber} foi enviado para a cozinha com sucesso.</AlertDialogDescription></AlertDialogHeader>
            <AlertDialogFooter><AlertDialogAction onClick={() => setIsOrderFinished(false)}>Fazer Novo Pedido</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
