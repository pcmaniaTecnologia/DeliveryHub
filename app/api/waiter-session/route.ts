import { NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const waiterAuthService = 'https://sistema25111993--studio-516051115-a8e0e.europe-west4.hosted.app/api/waiter-session';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const response = await fetch(waiterAuthService, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    });
    const result = await response.json().catch(() => ({ error: 'Não foi possível validar o acesso do garçom.' }));
    return NextResponse.json(result, { status: response.status });
  } catch (error) {
    console.error('Falha ao encaminhar validação do garçom para o Firebase:', error);
    return NextResponse.json(
      { error: 'Não foi possível conectar ao serviço de autenticação. Tente novamente.' },
      { status: 503 },
    );
  }
}
