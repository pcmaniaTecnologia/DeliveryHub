import { NextResponse } from 'next/server';
import { adminAuth, adminDb } from '@/lib/firebase-admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function verifyCompanyMembership(companyId: string, uid: string, allowAdminFallback = false) {
  const [companySnapshot, membershipSnapshot] = await Promise.all([
    adminDb.doc(`companies/${companyId}`).get(),
    adminDb.doc(`companies/${companyId}/users/${uid}`).get(),
  ]);

  if (!companySnapshot.exists || !membershipSnapshot.exists) return false;
  const company = companySnapshot.data();
  const membership = membershipSnapshot.data();
  if (membership?.companyId !== companyId || membership?.isActive === false) return false;

  return company?.ownerId === uid || (allowAdminFallback && membership?.role === 'admin');
}

export async function GET(request: Request) {
  const authorization = request.headers.get('authorization') || '';
  const idToken = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  if (!idToken) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });

  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    const indexedMembership = await adminDb.doc(`employeeMemberships/${decoded.uid}`).get();
    const indexedCompanyId = indexedMembership.data()?.companyId;
    if (typeof indexedCompanyId === 'string' && await verifyCompanyMembership(indexedCompanyId, decoded.uid)) {
      return NextResponse.json({ companyId: indexedCompanyId }, { headers: { 'Cache-Control': 'no-store' } });
    }

    const companies = await adminDb.collection('companies').where('ownerId', '==', decoded.uid).limit(10).get();
    for (const company of companies.docs) {
      if (await verifyCompanyMembership(company.id, decoded.uid)) {
        return NextResponse.json({ companyId: company.id }, { headers: { 'Cache-Control': 'no-store' } });
      }
    }

    // Older company records may only have the account email. Require an active
    // admin membership on that exact company before accepting this fallback.
    if (decoded.email) {
      const emailMatches = await adminDb.collection('companies').where('email', '==', decoded.email).limit(10).get();
      for (const company of emailMatches.docs) {
        if (await verifyCompanyMembership(company.id, decoded.uid, true)) {
          return NextResponse.json({ companyId: company.id }, { headers: { 'Cache-Control': 'no-store' } });
        }
      }
    }

    return NextResponse.json({ error: 'Nenhuma empresa está vinculada a esta conta.' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Falha ao resolver empresa do painel:', error);
    return NextResponse.json({ error: 'Não foi possível confirmar o vínculo com a empresa.' }, { status: 500, headers: { 'Cache-Control': 'no-store' } });
  }
}
