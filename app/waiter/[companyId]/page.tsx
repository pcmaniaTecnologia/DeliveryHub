'use client';

import React, { useState, useEffect } from 'react';
import { useRouter, useParams } from 'next/navigation';
import { useFirestore, useDoc, useMemoFirebase, useAuth } from '@/firebase';
import { signInWithCustomToken } from 'firebase/auth';
import { doc } from 'firebase/firestore';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { Loader2, UserCircle } from 'lucide-react';

export default function WaiterLoginPage() {
    const params = useParams();
    const companyId = params?.companyId as string;
    const router = useRouter();
    const firestore = useFirestore();
    const auth = useAuth();
    const { toast } = useToast();
    const [name, setName] = useState('');
    const [pin, setPin] = useState('');
    const [isSubmitting, setIsSubmitting] = useState(false);

    const companyRef = useMemoFirebase(() => {
        if (!firestore || !companyId) return null;
        return doc(firestore, 'companies', companyId);
    }, [firestore, companyId]);

    const { data: companyData, isLoading: isLoadingCompany } = useDoc(companyRef);

    useEffect(() => {
        let cancelled = false;
        const restoreWaiterSession = async () => {
            if (!companyId || !auth) return;
            await auth.authStateReady();
            const savedName = localStorage.getItem(`waiter_name_${companyId}`);
            if (!savedName) return;
            const currentUser = auth.currentUser;
            if (currentUser) {
                const token = await currentUser.getIdTokenResult();
                if (!cancelled && token.claims.waiterCompanyId === companyId) {
                    router.replace(`/waiter/${companyId}/dashboard`);
                    return;
                }
            }
            localStorage.removeItem(`waiter_name_${companyId}`);
            localStorage.removeItem(`waiter_session_${companyId}`);
        };
        void restoreWaiterSession();
        return () => { cancelled = true; };
    }, [companyId, router, auth]);

    const handleIdentify = async (e?: React.FormEvent) => {
        if (e) e.preventDefault();
        
        if (!name.trim() || !pin.trim() || !auth || isSubmitting) return;

        setIsSubmitting(true);
        try {
            const response = await fetch('/api/waiter-session', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ companyId, name: name.trim(), pin: pin.trim() }),
            });
            const result = await response.json();
            if (!response.ok || !result.customToken) throw new Error(result.error || 'Nome ou PIN inválido.');
            await signInWithCustomToken(auth, result.customToken);

            localStorage.setItem(`waiter_name_${companyId}`, result.name);
            
            localStorage.setItem(`waiter_session_${companyId}`, JSON.stringify({
                id: result.waiterId,
                name: result.name,
                pin: ''
            }));

            toast({ title: 'Acesso liberado!', description: `Bem-vindo(a), ${result.name}!` });
            router.push(`/waiter/${companyId}/dashboard`);
        } catch (error) {
            console.error("Waiter auth error:", error);
            toast({ 
                variant: "destructive", 
                title: 'Não foi possível entrar', 
                description: error instanceof Error ? error.message : 'Verifique o nome e o PIN cadastrados.'
            });
        } finally {
            setIsSubmitting(false);
            setPin('');
        }
    };

    if (isLoadingCompany) {
         return <div className="flex h-screen items-center justify-center bg-muted/20"><Loader2 className="animate-spin h-8 w-8 text-primary" /></div>;
    }

    if (!companyData || companyData.isActive === false) {
        return <div className="flex h-screen items-center justify-center p-4 text-center"><h1>Restaurante não disponível.</h1></div>;
    }

    return (
        <div className="flex min-h-screen items-center justify-center bg-muted/20 p-4">
            <Card className="w-full max-w-md shadow-xl border-primary/20">
                <CardHeader className="text-center space-y-4">
                    <div className="mx-auto bg-primary/10 p-4 rounded-full w-20 h-20 flex items-center justify-center">
                        <UserCircle className="w-10 h-10 text-primary" />
                    </div>
                    <div>
                        <CardTitle className="text-2xl font-bold">{companyData.name || 'Restaurante'}</CardTitle>
                        <CardDescription className="text-lg mt-1">Identificação do Garçom</CardDescription>
                    </div>
                </CardHeader>
                <form onSubmit={handleIdentify}>
                    <CardContent className="space-y-6 pt-4">
                        <div className="space-y-2">
                            <Label htmlFor="name" className="text-base">Nome do garçom</Label>
                            <Input 
                                id="name"
                                className="h-14 text-lg border-2 focus-visible:ring-primary focus-visible:border-primary"
                                placeholder="Ex: João Silva"
                                value={name}
                                onChange={(e) => setName(e.target.value)}
                                autoFocus
                                required
                            />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="waiter-pin" className="text-base">PIN de acesso</Label>
                            <Input
                                id="waiter-pin"
                                type="password"
                                inputMode="numeric"
                                autoComplete="current-password"
                                className="h-14 text-lg border-2 focus-visible:ring-primary focus-visible:border-primary"
                                placeholder="PIN cadastrado pela empresa"
                                value={pin}
                                onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                                required
                            />
                        </div>
                    </CardContent>
                    <CardFooter>
                        <Button type="submit" className="w-full h-14 text-lg font-bold" disabled={!name.trim() || !pin.trim() || isSubmitting}>
                            {isSubmitting ? <><Loader2 className="mr-2 h-5 w-5 animate-spin" />Verificando acesso...</> : 'Continuar para Mesas'}
                        </Button>
                    </CardFooter>
                </form>
            </Card>
        </div>
    );
}
