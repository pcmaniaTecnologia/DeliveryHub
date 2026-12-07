'use client';

import React, { useState } from 'react';
import { useUser, useFirestore, useCollection, useMemoFirebase, useDoc, updateDocument, errorEmitter, FirestorePermissionError } from '@/firebase';
import { collection, doc, type Timestamp, query, limit, orderBy } from 'firebase/firestore';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { MoreHorizontal, Printer, Bike, Ticket } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Separator } from '@/components/ui/separator';
import { useToast } from '@/hooks/use-toast';
import { useDashboardCompany } from '../layout';
import { generateOrderPrintHtml, generateOrderSectorPrintHtml, generateOrderTokensPrintHtml, openPrintPreview } from '@/lib/print-utils';
import { Input } from '@/components/ui/input';
import { Search } from 'lucide-react';


type Company = {
    id: string;
    name: string;
    soundNotificationEnabled: boolean;
    autoPrintEnabled: boolean;
    whatsappMessageTemplates?: string;
};

type OrderItem = {
  id: string;
  orderId: string;
  productId: string;
  quantity: number;
  unitPrice: number;
  finalPrice?: number;
  notes?: string;
  productName?: string;
  printSector?: string;
  isSoldByWeight?: boolean;
  selectedVariants?: { groupName: string; itemName: string; price: number }[];
};

export type Order = {
  id: string;
  companyId: string;
  customerId: string;
  orderDate: Timestamp;
  status: 'Novo' | 'Aguardando pagamento' | 'Em preparo' | 'Pronto para retirada' | 'Saiu para entrega' | 'Entregue' | 'Cancelado' | 'Entregue à mesa';
  deliveryAddress: string;
  deliveryType: 'Delivery' | 'Retirada' | 'Mesa';
  tableNumber?: string;
  deliveryFee?: number;
  paymentMethod: string;
  estimatedTime?: number;
  orderItems: OrderItem[];
  totalAmount: number;
  notes?: string;
  customerName?: string;
  customerPhone?: string;
  // Integração Entregadores (Motoboy)
  courierId?: string;
  courierStatus?: 'pending' | 'accepted' | 'picked_up' | 'delivered';
  courierName?: string;
  courierAcceptedAt?: Timestamp;
  courierDeliveredAt?: Timestamp;
  discount?: number;
  subtotal?: number;
  amountReceived?: number;
  change?: number;
};


export const isFichaOrder = (order?: Order | null) => {
    if (!order) return false;
    return order.notes === 'Venda de Ficha Rápida' ||
           (!!order.customerName && order.customerName.toLowerCase().includes('ficha'));
};

const statusMap: { [key: string]: Order['status'][] } = {
  "Todos": ["Novo", "Aguardando pagamento", "Em preparo", "Pronto para retirada", "Saiu para entrega", "Entregue", "Cancelado", "Entregue à mesa"],
  "Novo": ["Novo", "Aguardando pagamento"],
  "Em preparo": ["Em preparo"],
  "Pronto": ["Pronto para retirada", "Saiu para entrega", "Entregue à mesa"],
  "Finalizados": ["Entregue", "Cancelado"],
}

export default function OrdersPage() {
    const { user, isUserLoading } = useUser();
    const { companyId: linkedCompanyId } = useDashboardCompany();
    const activeCompanyId = linkedCompanyId || user?.uid;
    const firestore = useFirestore();
    const { toast } = useToast();
    const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedDate, setSelectedDate] = useState(() => {
      const today = new Date();
      const year = today.getFullYear();
      const month = String(today.getMonth() + 1).padStart(2, '0');
      const day = String(today.getDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    });

    const companyRef = useMemoFirebase(() => {
      if (!firestore || !activeCompanyId) return null;
      return doc(firestore, `companies/${activeCompanyId}`);
    }, [firestore, activeCompanyId]);

    const { data: companyData, isLoading: isLoadingCompany } = useDoc<Company>(companyRef);

    const ordersRef = useMemoFirebase(() => {
        if (!firestore || !activeCompanyId) return null;
        return query(
            collection(firestore, `companies/${activeCompanyId}/orders`),
            orderBy('orderDate', 'desc'),
            limit(300)
        );
    }, [firestore, activeCompanyId]);

    const { data: orders, isLoading: isLoadingOrders } = useCollection<Order>(ordersRef);

    const handleUpdateStatus = (order: Order, status: Order['status']) => {
        if (!firestore || !user || !companyData) return;
        
        // Gerar a mensagem e abrir a aba ANTES da Promise para evitar bloqueio de Pop-up (Popup Blocker do Chrome)
        const templates = companyData.whatsappMessageTemplates ? JSON.parse(companyData.whatsappMessageTemplates) : {};
        let messageTemplate = '';
        
        switch (status) {
            case 'Em preparo':
                messageTemplate = templates.received || "Olá {cliente}, seu pedido nº {pedido_id} foi recebido e já estamos preparando tudo! 🍔";
                break;
            case 'Saiu para entrega':
                messageTemplate = templates.delivery || "Boas notícias, {cliente}! Seu pedido nº {pedido_id} acabou de sair para entrega! 🛵";
                break;
            case 'Pronto para retirada':
                messageTemplate = templates.ready || "Ei, {cliente}! Seu pedido nº {pedido_id} está pronto para retirada. 😊";
                break;
        }

        if (messageTemplate && order.customerPhone) {
            const message = messageTemplate
                .replace('{cliente}', order.customerName || 'Cliente')
                .replace('{pedido_id}', order.id.substring(0, 6).toUpperCase());

            const whatsappUrl = `https://wa.me/55${order.customerPhone.replace(/\D/g, '')}?text=${encodeURIComponent(message)}`;
            window.open(whatsappUrl, '_blank');
        }

        // Continua com a atualização do status em background
        const orderDocRef = doc(firestore, `companies/${activeCompanyId}/orders`, order.id);
        const newStatus = { status };

        updateDocument(orderDocRef, newStatus).then(() => {
            toast({
                title: 'Status do Pedido Atualizado!',
                description: `O pedido foi marcado como "${status}".`,
            });
        }).catch(serverError => {
            errorEmitter.emit('permission-error', new FirestorePermissionError({
                path: orderDocRef.path,
                operation: 'update',
                requestResourceData: newStatus,
            }));
        });
    };
    const handlePrintOrder = (orderToPrint: Order) => {
        if (!firestore || !user) return;
        const printHtml = generateOrderPrintHtml(orderToPrint, companyData || undefined);
        openPrintPreview(printHtml);

        if (orderToPrint.status === 'Novo' || orderToPrint.status === 'Aguardando pagamento' || orderToPrint.deliveryType === 'Mesa') {
            const orderDocRef = doc(firestore, `companies/${activeCompanyId}/orders`, orderToPrint.id);
            // Só atualiza se não estiver cancelado ou finalizado
            if (orderToPrint.status !== 'Cancelado' && orderToPrint.status !== 'Entregue') {
                updateDocument(orderDocRef, { status: 'Em preparo' }).catch(() => {
                    errorEmitter.emit('permission-error', new FirestorePermissionError({
                        path: orderDocRef.path,
                        operation: 'update',
                        requestResourceData: { status: 'Em preparo' },
                    }));
                });
            }
        }
    };

    const handlePrintOrderBySector = (orderToPrint: Order) => {
        if (!firestore || !user) return;
        const html = generateOrderSectorPrintHtml(orderToPrint, companyData || undefined);
        openPrintPreview(html);
        if (orderToPrint.status === 'Novo' || orderToPrint.status === 'Aguardando pagamento') {
            updateDocument(doc(firestore, `companies/${activeCompanyId}/orders`, orderToPrint.id), { status: 'Em preparo' }).catch(() => {});
        }
    };

    const handlePrintTokens = (orderToPrint: Order) => {
        if (!firestore || !user) return;
        const printHtml = generateOrderTokensPrintHtml(orderToPrint, companyData || undefined);
        openPrintPreview(printHtml);

        if (orderToPrint.status === 'Novo' || orderToPrint.status === 'Aguardando pagamento' || orderToPrint.deliveryType === 'Mesa') {
            const orderDocRef = doc(firestore, `companies/${activeCompanyId}/orders`, orderToPrint.id);
            if (orderToPrint.status !== 'Cancelado' && orderToPrint.status !== 'Entregue') {
                updateDocument(orderDocRef, { status: 'Em preparo' }).catch(() => {
                    errorEmitter.emit('permission-error', new FirestorePermissionError({
                        path: orderDocRef.path,
                        operation: 'update',
                        requestResourceData: { status: 'Em preparo' },
                    }));
                });
            }
        }
    };
    
    const isLoading = isUserLoading || isLoadingOrders || isLoadingCompany;

  return (
    <>
    <Card>
      <CardHeader>
        <CardTitle>Pedidos</CardTitle>
        <CardDescription>Gerencie seus pedidos em tempo real.</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="mb-6 relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input 
            placeholder="Pesquisar por nome do cliente, telefone ou código do pedido..." 
            value={searchQuery} 
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-9 w-full md:max-w-md"
          />
        </div>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <label htmlFor="orders-date" className="text-sm font-medium">Data dos pedidos</label>
          <Input
            id="orders-date"
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="w-full sm:w-auto sm:max-w-[190px]"
          />
        </div>
        <Tabs defaultValue="Todos">
          <TabsList className="flex flex-wrap w-full justify-start h-auto mb-4 md:mb-0">
            {Object.keys(statusMap).map(status => (
              <TabsTrigger key={status} value={status}>{status}</TabsTrigger>
            ))}
          </TabsList>
          {Object.entries(statusMap).map(([tabName, statuses]) => (
            <TabsContent key={tabName} value={tabName}>
              <Card>
                <CardContent className="p-0">
                  <div className="overflow-x-auto">
                    <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Pedido</TableHead>
                        <TableHead>Cliente</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="text-right">Total</TableHead>
                        <TableHead className="text-right">Ações</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                     {isLoading ? (
                        <TableRow><TableCell colSpan={5} className="text-center">Carregando...</TableCell></TableRow>
                      ) : (
                      orders?.filter(order => {
                          if (!order.orderDate) return false;
                          const orderDate = order.orderDate.toDate();
                          const orderLocalDate = `${orderDate.getFullYear()}-${String(orderDate.getMonth() + 1).padStart(2, '0')}-${String(orderDate.getDate()).padStart(2, '0')}`;
                          if (orderLocalDate !== selectedDate) return false;
                          const matchesStatus = statuses.includes(order.status);
                          if (!matchesStatus) return false;
                          if (!searchQuery.trim()) return true;
                          
                          const queryNorm = searchQuery.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
                          const queryDigits = searchQuery.replace(/\D/g, '');

                          const orderNameNorm = order.customerName ? order.customerName.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase() : '';
                          const orderPhoneDigits = order.customerPhone ? order.customerPhone.replace(/\D/g, '') : '';

                          const matchesName = orderNameNorm.includes(queryNorm);
                          const matchesPhone = queryDigits.length > 0 && orderPhoneDigits.includes(queryDigits);
                          const matchesId = order.id.toLowerCase().includes(queryNorm);
                          const matchesNotes = order.notes ? order.notes.toLowerCase().includes(queryNorm) : false;
                          const matchesWaiter = (order as any).waiterName ? (order as any).waiterName.toLowerCase().includes(queryNorm) : false;
                          
                          return matchesName || matchesPhone || matchesId || matchesNotes || matchesWaiter;
                      }).sort((a, b) => b.orderDate.toMillis() - a.orderDate.toMillis()).map(order => {
                        const isFicha = isFichaOrder(order);
                        return (
                        <TableRow key={order.id}>
                          <TableCell className="font-medium whitespace-nowrap">
                            {order.deliveryType === 'Mesa' || order.tableNumber ? (
                                <Badge variant="outline" className="bg-primary/10 text-primary border-primary/20">Mesa: {order.tableNumber}</Badge>
                            ) : (
                                order.id.substring(0, 6).toUpperCase()
                            )}
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-2 flex-wrap min-w-[120px]">
                              <span>{order.customerName || 'Anônimo'}</span>
                              {isFicha && (
                                <Badge variant="outline" className="bg-amber-100 text-amber-800 border-amber-300 gap-1 text-[11px] py-0 px-1.5 font-bold">
                                  <Ticket className="h-3 w-3" /> Ficha
                                </Badge>
                              )}
                            </div>
                          </TableCell>
                          <TableCell>
                            <Badge className={`min-w-fit whitespace-nowrap ${
                              order.status === 'Novo' ? 'bg-orange-500 hover:bg-orange-600' :
                              order.status === 'Em preparo' ? 'bg-blue-500 hover:bg-blue-600' :
                              order.status === 'Pronto para retirada' || order.status === 'Saiu para entrega' || order.status === 'Entregue à mesa' ? 'bg-emerald-500 hover:bg-emerald-600' :
                              order.status === 'Entregue' ? 'bg-gray-500 hover:bg-gray-600' :
                              order.status === 'Cancelado' ? 'bg-destructive hover:bg-destructive/80' : ''
                            }`} translate="no">
                              {order.status}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right whitespace-nowrap font-medium">R${order.totalAmount.toFixed(2)}</TableCell>
                          <TableCell className="text-right whitespace-nowrap">
                            <div className="flex items-center justify-end gap-1.5 sm:gap-2">
                              {isFicha ? (
                                <Button 
                                  variant="default" 
                                  size="sm"
                                  className="h-9 px-2.5 sm:px-3 gap-1.5 sm:gap-2 flex items-center bg-amber-600 hover:bg-amber-700 text-white font-medium" 
                                  onClick={() => handlePrintTokens(order)}
                                  title="Imprimir Fichas"
                                >
                                  <Ticket className="h-4 w-4" />
                                  <span className="hidden sm:inline" translate="no">Imprimir Fichas</span>
                                </Button>
                              ) : (
                                <Button 
                                  variant={(order.status === 'Novo' || order.status === 'Aguardando pagamento') ? 'default' : 'outline'} 
                                  size="sm"
                                  className="h-9 px-2.5 sm:px-3 gap-1.5 sm:gap-2 flex items-center" 
                                  onClick={() => handlePrintOrderBySector(order)}
                                  title={(order.status === 'Novo' || order.status === 'Aguardando pagamento') ? 'Imprimir por setor e iniciar preparo' : 'Imprimir por setor'}
                                >
                                  <Printer className="h-4 w-4" />
                                  <span className="hidden sm:inline">Por setor</span>
                                </Button>
                              )}
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-9 px-2.5 sm:px-3 gap-1.5 sm:gap-2 flex items-center"
                                onClick={() => handlePrintOrder(order)}
                                title="Imprimir comprovante"
                                aria-label="Imprimir comprovante"
                              >
                                <Printer className="h-4 w-4" />
                                <span className="hidden sm:inline">Comprovante</span>
                              </Button>
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="h-9 w-9"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
                                <DropdownMenuContent align="end">
                                  <DropdownMenuLabel>Ações</DropdownMenuLabel>
                                  <DropdownMenuItem onClick={() => setSelectedOrder(order)}>Ver Detalhes</DropdownMenuItem>
                                  <DropdownMenuItem onClick={() => handlePrintTokens(order)}>
                                    <Ticket className="mr-2 h-4 w-4" /> <span translate="no">Imprimir Ficha(s)</span>
                                  </DropdownMenuItem>
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem onClick={() => handleUpdateStatus(order, 'Em preparo')}>Mudar para Preparo</DropdownMenuItem>
                                  {order.deliveryType === 'Mesa' && (
                                      <DropdownMenuItem onClick={() => handleUpdateStatus(order, 'Entregue à mesa')}>Entregue à Mesa</DropdownMenuItem>
                                  )}
                                  {order.deliveryType === 'Delivery' ? (
                                      <>
                                        <DropdownMenuItem onClick={() => handleUpdateStatus(order, 'Saiu para entrega')}>Saiu para Entrega</DropdownMenuItem>
                                        <DropdownMenuItem 
                                            className="font-medium text-blue-600"
                                            onClick={() => {
                                                if (!firestore || !user) return;
                                                const orderDocRef = doc(firestore, `companies/${activeCompanyId}/orders`, order.id);
                                                updateDocument(orderDocRef, { courierStatus: 'pending' }).then(() => {
                                                    toast({ title: 'Motoboy acionado!', description: 'Pedido enviado para o radar dos entregadores.' });
                                                });
                                            }}
                                        >
                                            <Bike className="mr-2 h-4 w-4" /> Chamar Motoboy (Radar)
                                        </DropdownMenuItem>
                                      </>
                                  ) : order.deliveryType === 'Retirada' ? (
                                      <DropdownMenuItem onClick={() => handleUpdateStatus(order, 'Pronto para retirada')}>Pronto para Retirada</DropdownMenuItem>
                                  ) : null}
                                  {order.deliveryType !== 'Mesa' && (
                                      <DropdownMenuItem onClick={() => handleUpdateStatus(order, 'Entregue')}>Finalizar/Entregue</DropdownMenuItem>
                                   )}
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem onClick={() => handleUpdateStatus(order, 'Cancelado')} className="text-destructive">Cancelar</DropdownMenuItem>
                                </DropdownMenuContent>
                              </DropdownMenu>
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                      })
                      )}
                    </TableBody>
                  </Table>
                </div>
              </CardContent>
              </Card>
            </TabsContent>
          ))}
        </Tabs>
      </CardContent>
    </Card>
    {selectedOrder && (
       <OrderDetailsDialog 
            order={selectedOrder} 
            company={companyData || undefined}
            onOpenChange={(isOpen) => !isOpen && setSelectedOrder(null)}
        />
    )}
    </>
  );
}

const OrderDetailsDialog = ({ order, company, onOpenChange }: { order: Order; company?: Company; onOpenChange: (isOpen: boolean) => void; }) => {
    const firestore = useFirestore();
    const { user } = useUser();
    const { companyId } = useDashboardCompany();
    const activeCompanyId = companyId || user?.uid;

     const handlePrint = () => {
        if (!order || !firestore || !user) return;
        const printHtml = generateOrderPrintHtml(order, company);
        openPrintPreview(printHtml);

        if (order.status === 'Novo' || order.status === 'Aguardando pagamento' || order.deliveryType === 'Mesa') {
            const orderRef = doc(firestore, `companies/${activeCompanyId}/orders`, order.id);
            if (order.status !== 'Cancelado' && order.status !== 'Entregue') {
                updateDocument(orderRef, { status: 'Em preparo' }).catch(() => {});
            }
        }
    };

    const handlePrintBySector = () => {
        if (!order || !firestore || !user) return;
        const html = generateOrderSectorPrintHtml(order, company);
        openPrintPreview(html);
        if (order.status === 'Novo' || order.status === 'Aguardando pagamento') {
            updateDocument(doc(firestore, `companies/${activeCompanyId}/orders`, order.id), { status: 'Em preparo' }).catch(() => {});
        }
    };

    const handlePrintTokens = () => {
        if (!order || !firestore || !user) return;
        const printHtml = generateOrderTokensPrintHtml(order, company);
        openPrintPreview(printHtml);

        if (order.status === 'Novo' || order.status === 'Aguardando pagamento' || order.deliveryType === 'Mesa') {
            const orderRef = doc(firestore, `companies/${activeCompanyId}/orders`, order.id);
            if (order.status !== 'Cancelado' && order.status !== 'Entregue') {
                updateDocument(orderRef, { status: 'Em preparo' }).catch(() => {});
            }
        }
    };

    const isFicha = isFichaOrder(order);
    const totalTokens = (order.orderItems || []).reduce((sum, item) => {
        return sum + (item.isSoldByWeight ? 1 : Math.max(1, Math.round(item.quantity || 1)));
    }, 0);

    const subtotal = order.totalAmount - (order.deliveryFee || 0);

    return (
        <Dialog open={!!order} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-md">
                <DialogHeader><DialogTitle>Pedido #{order.id.substring(0, 6).toUpperCase()}</DialogTitle></DialogHeader>
                <div className="p-4 space-y-4">
                    <div className="text-center">
                        <h2 className="text-xl font-bold">{company?.name}</h2>
                        <p className="text-xs text-muted-foreground">{order.orderDate.toDate().toLocaleString()}</p>
                    </div>
                    <Separator />
                    <div className="text-sm">
                        <p><strong>Cliente:</strong> {order.customerName}</p>
                        <p><strong>Tel:</strong> {order.customerPhone}</p>
                        <p><strong>Endereço:</strong> {order.deliveryAddress}</p>
                    </div>
                    <Separator />
                    <div className="space-y-2">
                        {order.orderItems.map((item, idx) => {
                            const groupedVariants: { [key: string]: { name: string; price: number }[] } = {};
                            if (item.selectedVariants) {
                                item.selectedVariants.forEach(v => {
                                    if (!groupedVariants[v.groupName]) groupedVariants[v.groupName] = [];
                                    groupedVariants[v.groupName].push({ name: v.itemName, price: v.price });
                                });
                            }

                            return (
                                <div key={idx} className="text-sm">
                                    <div className="flex justify-between font-medium">
                                        <span>{item.quantity}x {item.productName}</span>
                                        <span>R${((item.finalPrice || item.unitPrice) * item.quantity).toFixed(2)}</span>
                                    </div>
                                    {Object.entries(groupedVariants).map(([group, items], vIdx) => (
                                        <p key={vIdx} className="text-xs text-muted-foreground ml-2">
                                            • <strong>{group}:</strong> {items.map(i => `${i.name}${i.price > 0 ? ` (+R$${i.price.toFixed(2)})` : ''}`).join(', ')}
                                        </p>
                                    ))}
                                    {item.notes && <p className="text-xs italic text-muted-foreground ml-2">Obs: {item.notes}</p>}
                                </div>
                            );
                        })}
                    </div>
                    <Separator />
                    <div className="space-y-1">
                        <div className="flex justify-between text-sm">
                            <span>Subtotal</span>
                            <span>R$ {subtotal.toFixed(2)}</span>
                        </div>
                        {order.deliveryFee && order.deliveryFee > 0 && (
                            <div className="flex justify-between text-sm">
                                <span>Taxa de Entrega</span>
                                <span>R$ {order.deliveryFee.toFixed(2)}</span>
                            </div>
                        )}
                        <div className="flex justify-between font-bold text-lg pt-2">
                            <span>Total</span>
                            <span>R$ {order.totalAmount.toFixed(2)}</span>
                        </div>
                    </div>
                 </div>
                 <DialogFooter className="flex-col gap-2">
                    {order.deliveryType === 'Delivery' && (
                        <div className="w-full flex flex-col gap-2 p-3 bg-muted/50 rounded-lg border">
                            <div className="text-sm font-semibold mb-1">Logística de Entrega</div>
                            {!order.courierStatus && (
                                <Button 
                                    className="w-full" 
                                    onClick={() => {
                                        const orderRef = doc(firestore, `companies/${user?.uid}/orders`, order.id);
                                        updateDocument(orderRef, { courierStatus: 'pending' }).catch(() => {});
                                    }}
                                >
                                    Chamar Entregador
                                </Button>
                            )}
                            {order.courierStatus === 'pending' && (
                                <div className="flex items-center justify-between w-full">
                                    <Badge variant="secondary" className="animate-pulse">Aguardando Entregador aceitar...</Badge>
                                    <Button 
                                        variant="ghost" 
                                        size="sm"
                                        onClick={() => {
                                            const orderRef = doc(firestore, `companies/${user?.uid}/orders`, order.id);
                                            updateDocument(orderRef, { courierStatus: null }).catch(() => {});
                                        }}
                                    >
                                        Cancelar
                                    </Button>
                                </div>
                            )}
                            {order.courierStatus === 'accepted' && (
                                <Badge className="bg-blue-500 w-full text-center py-2 flex justify-center">Entregador a Caminho: {order.courierName || 'Motoboy'}</Badge>
                            )}
                            {order.courierStatus === 'delivered' && (
                                <Badge className="bg-green-500 w-full text-center py-2 flex justify-center">Entregue por: {order.courierName || 'Motoboy'}</Badge>
                            )}
                        </div>
                    )}
                    {isFicha ? (
                        <>
                            <Button 
                                variant="default" 
                                className="w-full mt-2 gap-2 bg-amber-600 hover:bg-amber-700 text-white font-medium" 
                                onClick={handlePrintTokens}
                            >
                                <Ticket className="h-4 w-4" /> Imprimir Fichas ({totalTokens})
                            </Button>
                            <Button 
                                variant="outline" 
                                className="w-full gap-2" 
                                onClick={handlePrint}
                            >
                                <Printer className="h-4 w-4" /> Imprimir Comprovante
                            </Button>
                        </>
                    ) : (
                        <>
                            <Button
                                variant="default"
                                className="w-full mt-2 gap-2"
                                onClick={handlePrintBySector}
                            >
                                <Printer className="h-4 w-4" /> Imprimir por setor e começar preparo
                            </Button>
                            <Button 
                                variant="outline" 
                                className="w-full gap-2" 
                                onClick={handlePrint}
                            >
                                <Printer className="h-4 w-4" /> Imprimir comprovante geral
                            </Button>
                            <Button 
                                variant="outline" 
                                className="w-full gap-2 text-amber-700 border-amber-300 hover:bg-amber-50" 
                                onClick={handlePrintTokens}
                            >
                                <Ticket className="h-4 w-4" /> Imprimir Ficha(s) ({totalTokens})
                            </Button>
                        </>
                    )}
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
};
