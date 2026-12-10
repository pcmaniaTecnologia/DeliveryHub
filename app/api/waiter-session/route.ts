import { NextResponse } from 'next/server';
import { adminAuth, adminDb } from '@/lib/firebase-admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function normalizeName(value: unknown) {
  return typeof value === 'string'
    ? value.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR')
    : '';
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const companyId = typeof body?.companyId === 'string' ? body.companyId.trim() : '';
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    const pin = typeof body?.pin === 'string' ? body.pin.trim() : String(body?.pin ?? '').trim();

    if (!companyId || !name || !pin || companyId.length > 128 || name.length > 120 || pin.length > 12) {
      return NextResponse.json({ error: 'Informe a empresa, o nome e o PIN do garçom.' }, { status: 400 });
    }

    const companyRef = adminDb.collection('companies').doc(companyId);
    const [companySnapshot, waitersSnapshot] = await Promise.all([
      companyRef.get(),
      companyRef.collection('waiters').get(),
    ]);

    if (!companySnapshot.exists || companySnapshot.data()?.isActive === false) {
      return NextResponse.json({ error: 'Empresa não disponível.' }, { status: 404 });
    }

    const normalizedName = normalizeName(name);
    const match = waitersSnapshot.docs.find((waiterDoc) => {
      const waiter = waiterDoc.data();
      return normalizeName(waiter.name) === normalizedName
        && String(waiter.pin ?? '').trim() === pin
        && waiter.isActive !== false;
    });

    if (!match) {
      return NextResponse.json({ error: 'Nome ou PIN incorreto, ou garçom inativo.' }, { status: 401 });
    }

    const uid = `waiter_${companyId}_${match.id}`;
    const customToken = await adminAuth.createCustomToken(uid, {
      waiterCompanyId: companyId,
      waiterId: match.id,
    });

    return NextResponse.json({
      customToken,
      waiterId: match.id,
      name: String(match.data().name || name),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Falha ao validar o acesso do garçom:', error);
    return NextResponse.json(
      { error: 'Não foi possível validar o acesso no momento. Tente novamente ou contate a empresa.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
