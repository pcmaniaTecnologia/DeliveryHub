
'use client';

import { useState, useEffect } from 'react';
import { MoreHorizontal, PlusCircle } from 'lucide-react';
import { useForm, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CardFooter,
} from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
  DropdownMenuSeparator
} from '@/components/ui/dropdown-menu';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogClose,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useUser, useFirestore, useCollection, useMemoFirebase, addDocument, deleteDocument, updateDocument } from '@/firebase';
import { collection, doc } from 'firebase/firestore';
import { useDashboardCompany } from '../layout';
import { useToast } from '@/hooks/use-toast';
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
import { format } from 'date-fns';

type Coupon = {
  id: string;
  companyId: string;
  name: string;
  type: 'percentage' | 'fixed';
  value: number;
  validUntilDate?: string;
  usageLimit?: number;
  usageCount?: number;
  isActive: boolean;
};

const couponFormSchema = z.object({
  name: z.string().min(3, { message: 'O código deve ter pelo menos 3 caracteres.' }),
  type: z.enum(['percentage', 'fixed'], { message: 'O tipo é obrigatório.' }),
  value: z.coerce.number().positive({ message: 'O valor deve ser positivo.' }),
  validUntilDate: z.string().optional(),
  usageLimit: z.coerce.number().int().positive().optional(),
});

export default function CouponsPage() {
  const { user, isUserLoading } = useUser();
  const { companyId: linkedCompanyId } = useDashboardCompany();
  const activeCompanyId = linkedCompanyId || user?.uid;
  const firestore = useFirestore();
  const { toast } = useToast();
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingCoupon, setEditingCoupon] = useState<Coupon | null>(null);

  const form = useForm<z.infer<typeof couponFormSchema>>({
    resolver: zodResolver(couponFormSchema) as Resolver<z.infer<typeof couponFormSchema>, any>,
    defaultValues: {
      name: '',
      type: 'percentage',
      value: 0,
      validUntilDate: '',
      usageLimit: undefined,
    },
  });
  
  useEffect(() => {
    if (editingCoupon) {
      form.reset({
        name: editingCoupon.name,
        type: editingCoupon.type,
        value: editingCoupon.value,
        usageLimit: editingCoupon.usageLimit || undefined,
        validUntilDate: editingCoupon.validUntilDate ? format(new Date(editingCoupon.validUntilDate), 'yyyy-MM-dd') : '',
      });
    } else {
      form.reset({
        name: '',
        type: 'percentage',
        value: 0,
        validUntilDate: '',
        usageLimit: undefined,
      });
    }
  }, [editingCoupon, form]);

  const couponsRef = useMemoFirebase(() => {
    if (!firestore || !activeCompanyId) return null;
    return collection(firestore, `companies/${activeCompanyId}/coupons`);
  }, [firestore, activeCompanyId]);

  const { data: coupons, isLoading: isLoadingCoupons } = useCollection<Coupon>(couponsRef);

  const onSubmit = (values: z.infer<typeof couponFormSchema>) => {
    if (!user || !activeCompanyId) return;

    const couponData = {
      ...values,
      companyId: activeCompanyId,
    };

    let promise;

    if (editingCoupon) {
      if (!firestore) return;
      const couponDocRef = doc(firestore, `companies/${activeCompanyId}/coupons/${editingCoupon.id}`);
      promise = updateDocument(couponDocRef, {
          ...couponData,
          isActive: editingCoupon.isActive,
          usageCount: editingCoupon.usageCount ?? 0,
      });
    } else {
      if (!couponsRef) return;
      promise = addDocument(couponsRef, {
          ...couponData,
          isActive: true,
          usageCount: 0,
      });
    }

    promise.then(() => {
      toast({
          title: editingCoupon ? 'Cupom Atualizado!' : 'Cupom Adicionado!',
          description: `O cupom ${values.name} foi salvo com sucesso.`,
      });
      form.reset();
      setIsDialogOpen(false);
      setEditingCoupon(null);
    });
  };

  const handleDeleteCoupon = (couponId: string) => {
    if (!firestore || !user || !activeCompanyId) return;
    const couponDocRef = doc(firestore, `companies/${activeCompanyId}/coupons/${couponId}`);
    deleteDocument(couponDocRef).then(() => {
        toast({
            title: 'Cupom Excluído',
            description: 'O cupom foi removido com sucesso.',
            variant: 'destructive'
        });
    });
  };
  
  const handleOpenDialog = (coupon: Coupon | null = null) => {
    setEditingCoupon(coupon);
    setIsDialogOpen(true);
  };

  const getCouponStatus = (coupon: Coupon): { text: string; variant: 'default' | 'destructive' | 'secondary' } => {
    if (!coupon.isActive) {
      return { text: 'Inativo', variant: 'secondary' };
    }
    if (coupon.validUntilDate && new Date(coupon.validUntilDate) < new Date()) {
      return { text: 'Expirado', variant: 'destructive' };
    }
    if (coupon.usageLimit && (coupon.usageCount ?? 0) >= coupon.usageLimit) {
        return { text: 'Esgotado', variant: 'destructive' };
    }
    return { text: 'Ativo', variant: 'default' };
  };
  
  const isLoading = isUserLoading || (couponsRef && isLoadingCoupons);

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <div>
            <CardTitle>Cupons de Desconto</CardTitle>
            <CardDescription>Crie e gerencie seus cupons promocionais.</CardDescription>
          </div>
          <Button size="sm" className="gap-1" onClick={() => handleOpenDialog()}>
            <PlusCircle className="h-4 w-4" />
            Adicionar Cupom
          </Button>
        </div>
      </CardHeader>
      <CardContent>
         <Dialog open={isDialogOpen} onOpenChange={(isOpen) => {
            setIsDialogOpen(isOpen);
            if (!isOpen) setEditingCoupon(null);
         }}>
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle>{editingCoupon ? 'Editar Cupom' : 'Adicionar Novo Cupom'}</DialogTitle>
                <DialogDescription>
                  {editingCoupon ? 'Atualize os detalhes do cupom.' : 'Preencha os detalhes do seu novo cupom.'}
                </DialogDescription>
              </DialogHeader>
              <Form {...form}>
                <form onSubmit={form.handleSubmit(onSubmit)} className="grid gap-4 py-4">
                  <FormField
                    control={form.control}
                    name="name"
                    render={({ field }) => (
                      <FormItem className="grid grid-cols-1 sm:grid-cols-4 items-start sm:items-center gap-1.5 sm:gap-4">
                        <FormLabel className="text-left sm:text-right">Código</FormLabel>
                        <FormControl>
                          <Input placeholder="Ex: BEMVINDO10" className="col-span-1 sm:col-span-3" {...field} />
                        </FormControl>
                        <FormMessage className="col-span-1 sm:col-span-4 sm:pl-[calc(25%+1rem)]" />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="type"
                    render={({ field }) => (
                      <FormItem className="grid grid-cols-1 sm:grid-cols-4 items-start sm:items-center gap-1.5 sm:gap-4">
                        <FormLabel className="text-left sm:text-right">Tipo</FormLabel>
                        <Select onValueChange={field.onChange} defaultValue={field.value}>
                           <FormControl>
                            <SelectTrigger className="col-span-1 sm:col-span-3">
                              <SelectValue placeholder="Selecione o tipo" />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            <SelectItem value="percentage">Porcentagem (%)</SelectItem>
                            <SelectItem value="fixed">Valor Fixo (R$)</SelectItem>
                          </SelectContent>
                        </Select>
                        <FormMessage className="col-span-1 sm:col-span-4 sm:pl-[calc(25%+1rem)]" />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="value"
                    render={({ field }) => (
                      <FormItem className="grid grid-cols-1 sm:grid-cols-4 items-start sm:items-center gap-1.5 sm:gap-4">
                        <FormLabel className="text-left sm:text-right">Valor</FormLabel>
                        <FormControl>
                          <Input type="number" step="0.01" placeholder="10.00" className="col-span-1 sm:col-span-3" {...field} />
                        </FormControl>
                        <FormMessage className="col-span-1 sm:col-span-4 sm:pl-[calc(25%+1rem)]" />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="validUntilDate"
                    render={({ field }) => (
                      <FormItem className="grid grid-cols-1 sm:grid-cols-4 items-start sm:items-center gap-1.5 sm:gap-4">
                        <FormLabel className="text-left sm:text-right">Validade</FormLabel>
                        <FormControl>
                          <Input type="date" className="col-span-1 sm:col-span-3" {...field} value={field.value || ''} />
                        </FormControl>
                        <FormMessage className="col-span-1 sm:col-span-4 sm:pl-[calc(25%+1rem)]" />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="usageLimit"
                    render={({ field }) => (
                      <FormItem className="grid grid-cols-1 sm:grid-cols-4 items-start sm:items-center gap-1.5 sm:gap-4">
                        <FormLabel className="text-left sm:text-right">Limite de uso</FormLabel>
                        <FormControl>
                          <Input type="number" placeholder="100" className="col-span-1 sm:col-span-3" {...field} value={field.value || ''} />
                        </FormControl>
                        <FormMessage className="col-span-1 sm:col-span-4 sm:pl-[calc(25%+1rem)]" />
                      </FormItem>
                    )}
                  />
                  <DialogFooter className="flex-col sm:flex-row gap-2">
                     <DialogClose asChild>
                      <Button type="button" variant="outline" className="w-full sm:w-auto">Cancelar</Button>
                    </DialogClose>
                    <Button type="submit" className="w-full sm:w-auto">Salvar Cupom</Button>
                  </DialogFooter>
                </form>
              </Form>
            </DialogContent>
          </Dialog>
        <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Código</TableHead>
              <TableHead>Tipo</TableHead>
              <TableHead>Valor</TableHead>
              <TableHead>Uso</TableHead>
              <TableHead>Validade</TableHead>
              <TableHead>Status</TableHead>
              <TableHead><span className="sr-only">Ações</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
             {isLoading && (
              <TableRow>
                <TableCell colSpan={7} className="text-center">Carregando cupons...</TableCell>
              </TableRow>
            )}
            {!isLoading && coupons?.map((coupon) => {
              const status = getCouponStatus(coupon);
              return (
              <TableRow key={coupon.id}>
                <TableCell className="font-medium">{coupon.name}</TableCell>
                <TableCell>{coupon.type === 'percentage' ? 'Porcentagem' : 'Fixo'}</TableCell>
                <TableCell>{coupon.type === 'percentage' ? `${coupon.value}%` : `R$${coupon.value.toFixed(2)}`}</TableCell>
                <TableCell>{`${coupon.usageCount ?? 0} / ${coupon.usageLimit ?? '∞'}`}</TableCell>
                <TableCell>{coupon.validUntilDate ? format(new Date(coupon.validUntilDate), 'dd/MM/yyyy') : 'Sem limite'}</TableCell>
                <TableCell>
                  <Badge variant={status.variant}>{status.text}</Badge>
                </TableCell>
                <TableCell>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button aria-haspopup="true" size="icon" variant="ghost">
                        <MoreHorizontal className="h-4 w-4" />
                        <span className="sr-only">Toggle menu</span>
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuLabel>Ações</DropdownMenuLabel>
                      <DropdownMenuItem onClick={() => handleOpenDialog(coupon)}>Editar</DropdownMenuItem>
                      <DropdownMenuItem disabled>Desativar</DropdownMenuItem>
                       <DropdownMenuSeparator />
                        <AlertDialog>
                           <AlertDialogTrigger asChild>
                            <div className="relative flex cursor-pointer select-none items-center rounded-sm px-2 py-1.5 text-sm outline-none transition-colors focus:bg-accent focus:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50 text-destructive hover:bg-destructive/10 w-full">
                                Excluir
                             </div>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>Você tem certeza?</AlertDialogTitle>
                              <AlertDialogDescription>
                                Essa ação não pode ser desfeita. Isso excluirá permanentemente o cupom.
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel>Cancelar</AlertDialogCancel>
                              <AlertDialogAction onClick={() => handleDeleteCoupon(coupon.id)} className="bg-destructive hover:bg-destructive/90">
                                Excluir
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </TableCell>
              </TableRow>
            )})}
             {!isLoading && coupons?.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="text-center">Nenhum cupom encontrado.</TableCell>
                </TableRow>
              )}
          </TableBody>
        </Table>
        </div>
      </CardContent>
      <CardFooter>
        <div className="text-xs text-muted-foreground">
          Mostrando <strong>{coupons?.length ?? 0}</strong> de <strong>{coupons?.length ?? 0}</strong> cupons
        </div>
      </CardFooter>
    </Card>
  );
}
