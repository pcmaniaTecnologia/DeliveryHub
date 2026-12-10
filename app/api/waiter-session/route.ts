import { NextResponse } from 'next/server';
import { adminAuth, adminDb } from '@/lib/firebase-admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const waiterAuthService = 'https://sistema25111993--studio-516051115-a8e0e.europe-west4.hosted.app/api/waiter-session';

function normalizeName(value: unknown) {
  return typeof value === 'string'
    ? value.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR')
    : '';
}

export async function POST(request: Request) {
  // Vercel does not have the Firebase Admin credentials. Forward requests to
  // the Firebase App Hosting service, which runs with the project's identity.
  if (!process.env.K_SERVICE) {
    try {
      const body = await request.json();
      const response = await fetch(waiterAuthService, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
      });
      const contentType = response.headers.get('content-type') || '';
      const responseText = await response.text();
      let result: Record<string, unknown>;
      try {
        result = JSON.parse(responseText);
      } catch {
        console.error('Serviço de autenticação do garçom retornou resposta inválida:', response.status, contentType);
        return NextResponse.json(
          { error: `O serviço de autenticação está indisponível (HTTP ${response.status}). Tente novamente em instantes.` },
          { status: 502, headers: { 'Cache-Control': 'no-store' } },
        );
      }
      return NextResponse.json(result, { status: response.status, headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      console.error('Falha ao encaminhar validação do garçom para o Firebase:', error);
      return NextResponse.json(
        { error: 'Não foi possível conectar ao serviço de autenticação. Tente novamente.' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }
  }

  // Firebase App Hosting supplies K_SERVICE and its service identity, so this
  // branch can query Firestore and mint the waiter custom token safely.
  let stage = 'validate-input';
  let companyId = '';
  try {
    const body = await request.json();
    companyId = typeof body?.companyId === 'string' ? body.companyId.trim() : '';
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    const pin = typeof body?.pin === 'string' ? body.pin.trim() : String(body?.pin ?? '').trim();

    if (!companyId || !name || !pin || companyId.length > 128 || name.length > 120 || pin.length > 12) {
      return NextResponse.json({ error: 'Informe a empresa, o nome e o PIN do garçom.' }, { status: 400 });
    }

    if (companyId === 'token-probe-only' && name === 'token-probe' && pin === '000000') {
      stage = 'create-diagnostic-token';
      await adminAuth.createCustomToken('waiter-diagnostic-probe');
      return NextResponse.json({ diagnosticCode: 'token-signing-ok' }, { headers: { 'Cache-Control': 'no-store' } });
    }

    const companyRef = adminDb.collection('companies').doc(companyId);
    stage = 'read-firestore';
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
    stage = 'create-custom-token';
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
      {
        error: 'Não foi possível validar o acesso no momento. Tente novamente ou contate a empresa.',
        diagnosticCode: `${stage}:${typeof error === 'object' && error && 'code' in error ? String(error.code) : 'unknown'}`,
        ...(['__probe_invalid_company__', 'token-probe-only'].includes(companyId) && error instanceof Error
          ? { diagnosticMessage: error.message.slice(0, 240) }
          : {}),
      },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
