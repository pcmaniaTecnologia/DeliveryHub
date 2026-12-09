import { NextResponse } from 'next/server';
import { adminAuth, adminDb } from '@/lib/firebase-admin';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const companyId = typeof body.companyId === 'string' ? body.companyId.trim() : '';
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const pin = typeof body.pin === 'string' ? body.pin.trim() : '';

    if (!companyId || !name || !/^\d{4,12}$/.test(pin)) {
      return NextResponse.json({ error: 'Informe o nome e o PIN de 4 a 12 dígitos.' }, { status: 400 });
    }

    const companyRef = adminDb.doc(`companies/${companyId}`);
    const [company, waiters] = await Promise.all([
      companyRef.get(),
      companyRef.collection('waiters').get(),
    ]);
    if (!company.exists || company.data()?.isActive === false) {
      return NextResponse.json({ error: 'Empresa não disponível.' }, { status: 404 });
    }

    const normalizedName = name.toLocaleLowerCase('pt-BR');
    const waiter = waiters.docs.find((entry) => {
      const data = entry.data();
      return data.isActive !== false
        && typeof data.name === 'string'
        && data.name.trim().toLocaleLowerCase('pt-BR') === normalizedName
        && typeof data.pin === 'string'
        && data.pin === pin;
    });
    if (!waiter) {
      return NextResponse.json({ error: 'Nome ou PIN incorreto, ou garçom inativo.' }, { status: 401 });
    }

    const uidPart = `${companyId}_${waiter.id}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 115);
    const customToken = await adminAuth.createCustomToken(`waiter_${uidPart}`, {
      waiterCompanyId: companyId,
      waiterId: waiter.id,
    });
    return NextResponse.json({ customToken, waiterId: waiter.id, name: waiter.data().name });
  } catch (error) {
    console.error('Não foi possível iniciar sessão de garçom:', error);
    return NextResponse.json({ error: 'Falha ao validar o acesso do garçom.' }, { status: 500 });
  }
}
