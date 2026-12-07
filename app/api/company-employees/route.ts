import { NextResponse } from 'next/server';
import { adminAuth, adminDb } from '@/lib/firebase-admin';

export const runtime = 'nodejs';

async function authorizeCompanyRequest(request: Request, companyId: string, accessArea = 'settings') {
  const authorization = request.headers.get('authorization') || '';
  const idToken = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  if (!idToken) throw new Error('Faça login novamente para continuar.');
  const decoded = await adminAuth.verifyIdToken(idToken);
  const company = await adminDb.doc(`companies/${companyId}`).get();
  const membership = await adminDb.doc(`companies/${companyId}/users/${decoded.uid}`).get();
  const ownerId = company.data()?.ownerId;
  const isOwner = ownerId === decoded.uid;
  const membershipData = membership.data();
  const isAdmin = membership.exists && membershipData?.role === 'admin' && membershipData?.isActive !== false;
  const canManage = isAdmin || (membership.exists && membershipData?.isActive !== false && Array.isArray(membershipData?.access) && membershipData.access.includes(accessArea));
  if (!company.exists || (!isOwner && !canManage)) throw new Error('Você não tem permissão para gerenciar esta área da empresa.');
  return { uid: decoded.uid, isOwner };
}

async function syncCompanyEmployee(companyId: string, userId: string, employeeData: Record<string, unknown> | null) {
  const companyRef = adminDb.doc(`companies/${companyId}`);
  const company = await companyRef.get();
  const employees = { ...(company.data()?.employees || {}) } as Record<string, Record<string, unknown>>;
  if (employeeData) employees[userId] = employeeData;
  else delete employees[userId];
  await companyRef.update({ employees });
}

function errorResponse(error: any) {
  const message = typeof error?.message === 'string' ? error.message : '';
  const status = error?.code === 'auth/id-token-expired' || error?.code === 'auth/argument-error' ? 401 : (message.includes('permissão') ? 403 : 500);
  return NextResponse.json({ error: status === 500 ? 'Não foi possível concluir a operação. Verifique a configuração do Firebase Admin.' : message }, { status });
}

const allowedAccess = new Set([
  'dashboard', 'sales', 'customers', 'orders', 'reports', 'receivables',
  'payables', 'comandas', 'products', 'coupons', 'couriers', 'settings',
]);

export async function POST(request: Request) {
  let createdUid: string | null = null;
  try {
    const body = await request.json();
    const companyId = typeof body.companyId === 'string' ? body.companyId : '';
    if (!companyId) return NextResponse.json({ error: 'Empresa não informada.' }, { status: 400 });
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const role = body.role === 'admin' ? 'admin' : 'employee';
    const access: string[] = Array.isArray(body.access) ? [...new Set((body.access as unknown[]).filter((value): value is string => typeof value === 'string' && allowedAccess.has(value)))] : [];

    if (!name || !/^\S+@\S+\.\S+$/.test(email)) {
      return NextResponse.json({ error: 'Informe nome e e-mail válidos.' }, { status: 400 });
    }
    if (password.length < 8) {
      return NextResponse.json({ error: 'A senha inicial precisa ter pelo menos 8 caracteres.' }, { status: 400 });
    }
    if (!access.length) {
      return NextResponse.json({ error: 'Selecione pelo menos uma área de acesso.' }, { status: 400 });
    }
    const requesterAccess: string[] = access;
    const requester = await authorizeCompanyRequest(request, companyId, role === 'admin' ? 'settings' : requesterAccess[0]);

    let authUser;
    try {
      const existingUser = await adminAuth.getUserByEmail(email).catch((error: any) => error?.code === 'auth/user-not-found' ? null : Promise.reject(error));
      if (existingUser) {
        const existingMembership = await adminDb.doc(`companies/${companyId}/users/${existingUser.uid}`).get();
        if (existingMembership.exists) return NextResponse.json({ error: 'Este e-mail já está cadastrado nesta empresa.' }, { status: 409 });
        const membershipIndex = await adminDb.doc(`employeeMemberships/${existingUser.uid}`).get();
        if (membershipIndex.exists && membershipIndex.data()?.companyId !== companyId) {
          return NextResponse.json({ error: 'Este e-mail já está vinculado a outra empresa.' }, { status: 409 });
        }
        authUser = existingUser;
        await adminAuth.updateUser(existingUser.uid, { displayName: name });
      } else {
        authUser = await adminAuth.createUser({ email, password, displayName: name, emailVerified: false, disabled: false });
        createdUid = authUser.uid;
      }
    } catch (error: any) {
      if (error?.code === 'auth/email-already-exists') {
        return NextResponse.json({ error: 'Este e-mail já possui uma conta. Para vinculá-la, entre em contato com o suporte.' }, { status: 409 });
      }
      if (error?.code === 'auth/invalid-password') {
        return NextResponse.json({ error: 'A senha deve ter pelo menos 8 caracteres.' }, { status: 400 });
      }
      throw error;
    }

    const employeeRecord = {
      id: authUser.uid,
      companyId,
      name,
      email,
      role,
      access: role === 'admin' ? [...allowedAccess] : access,
      isActive: true,
      createdAt: new Date(),
    };
    await adminDb.doc(`companies/${companyId}/users/${authUser.uid}`).create(employeeRecord);
    await syncCompanyEmployee(companyId, authUser.uid, {
      id: authUser.uid, name, email, role: employeeRecord.role, access: employeeRecord.access,
      isActive: true, companyId,
    });

    await adminDb.doc(`employeeMemberships/${authUser.uid}`).set({
      userId: authUser.uid,
      companyId,
      email,
      ownerId: requester.isOwner ? requester.uid : (await adminDb.doc(`companies/${companyId}`).get()).data()?.ownerId,
      isActive: true,
      createdAt: new Date(),
    });

    await adminAuth.updateUser(authUser.uid, { disabled: false });
    return NextResponse.json({ employeeId: authUser.uid }, { status: 201 });
  } catch (error: any) {
    if (createdUid) {
      try { const body = await request.clone().json(); if (body.companyId) await adminDb.doc(`companies/${body.companyId}/users/${createdUid}`).delete(); } catch {}
      try { await adminDb.doc(`employeeMemberships/${createdUid}`).delete(); } catch {}
      try { await adminAuth.deleteUser(createdUid); } catch (cleanupError) { console.error('Falha ao remover conta de funcionário não vinculada:', cleanupError); }
    }
    console.error('Não foi possível cadastrar funcionário:', error);
    return errorResponse(error);
  }
}

export async function PUT(request: Request) {
  try {
    const body = await request.json();
    const companyId = typeof body.companyId === 'string' ? body.companyId : '';
    const employeeId = typeof body.employeeId === 'string' ? body.employeeId : '';
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const role = body.role === 'admin' ? 'admin' : 'employee';
    const access = Array.isArray(body.access) ? [...new Set(body.access.filter((value: unknown): value is string => typeof value === 'string' && allowedAccess.has(value)))] : [];
    if (!companyId || !employeeId || !name || !/^\S+@\S+\.\S+$/.test(email) || !access.length) return NextResponse.json({ error: 'Dados do funcionário inválidos.' }, { status: 400 });
    const existing = await adminDb.doc(`companies/${companyId}/users/${employeeId}`).get();
    const existingAccess = existing.data()?.access;
    const requiredAccess = body.role === 'admin' || (Array.isArray(existingAccess) && existingAccess.includes('settings')) ? 'settings' : (Array.isArray(existingAccess) ? existingAccess[0] : 'settings');
    await authorizeCompanyRequest(request, companyId, requiredAccess);
    const employeeRef = adminDb.doc(`companies/${companyId}/users/${employeeId}`);
    const employee = await employeeRef.get();
    if (!employee.exists || employeeId === companyId) return NextResponse.json({ error: 'Funcionário não encontrado.' }, { status: 404 });
    const existingEmail = await adminAuth.getUserByEmail(email).catch((error: any) => error?.code === 'auth/user-not-found' ? null : Promise.reject(error));
    if (existingEmail && existingEmail.uid !== employeeId) return NextResponse.json({ error: 'Este e-mail pertence a outra conta.' }, { status: 409 });
    await adminAuth.updateUser(employeeId, { email, displayName: name });
    await employeeRef.update({ name, email, role, access: role === 'admin' ? [...allowedAccess] : access });
    await syncCompanyEmployee(companyId, employeeId, { id: employeeId, name, email, role, access: role === 'admin' ? [...allowedAccess] : access, isActive: employee.data()?.isActive !== false, companyId });
    await adminDb.doc(`employeeMemberships/${employeeId}`).set({ email }, { merge: true });
    return NextResponse.json({ ok: true });
  } catch (error: any) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const body = await request.json();
    const companyId = typeof body.companyId === 'string' ? body.companyId : '';
    const employeeId = typeof body.employeeId === 'string' ? body.employeeId : '';
    if (!companyId || !employeeId || typeof body.isActive !== 'boolean') return NextResponse.json({ error: 'Dados inválidos.' }, { status: 400 });
    const requester = await authorizeCompanyRequest(request, companyId, 'settings');
    const employeeRef = adminDb.doc(`companies/${companyId}/users/${employeeId}`);
    const employee = await employeeRef.get();
    if (!employee.exists || employeeId === companyId) return NextResponse.json({ error: 'Funcionário não encontrado.' }, { status: 404 });
    await employeeRef.update({ isActive: body.isActive });
    await syncCompanyEmployee(companyId, employeeId, { ...employee.data(), isActive: body.isActive });
    await adminDb.doc(`employeeMemberships/${employeeId}`).set({ isActive: body.isActive }, { merge: true });
    const ownerId = (await adminDb.doc(`companies/${companyId}`).get()).data()?.ownerId;
    if (requester.isOwner && ownerId === requester.uid) await adminAuth.updateUser(employeeId, { disabled: !body.isActive });
    return NextResponse.json({ ok: true });
  } catch (error: any) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const body = await request.json();
    const companyId = typeof body.companyId === 'string' ? body.companyId : '';
    const employeeId = typeof body.employeeId === 'string' ? body.employeeId : '';
    if (!companyId || !employeeId) return NextResponse.json({ error: 'Dados inválidos.' }, { status: 400 });
    const requester = await authorizeCompanyRequest(request, companyId, 'settings');
    if (employeeId === companyId) return NextResponse.json({ error: 'Não é possível remover o proprietário.' }, { status: 400 });
    await adminDb.doc(`companies/${companyId}/users/${employeeId}`).delete();
    await syncCompanyEmployee(companyId, employeeId, null);
    await adminDb.doc(`employeeMemberships/${employeeId}`).delete();
    const ownerId = (await adminDb.doc(`companies/${companyId}`).get()).data()?.ownerId;
    if (requester.isOwner && ownerId === requester.uid) {
      await adminAuth.deleteUser(employeeId).catch((error: any) => { if (error?.code !== 'auth/user-not-found') throw error; });
    }
    return NextResponse.json({ ok: true });
  } catch (error: any) {
    return errorResponse(error);
  }
}
