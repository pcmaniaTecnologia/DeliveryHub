'use client';

import { useCallback, useEffect, useState } from 'react';
import { collection, onSnapshot, type Firestore, type FirestoreError } from 'firebase/firestore';

// A failed Firestore listener is terminal. Reconnect after transient permission
// changes, and allow an explicit retry without retaining a failed shared listener.
export function usePurchaseCollection<T>(db: Firestore | null, companyId: string | null, path: 'suppliers' | 'purchaseOrders' | 'payables', enabled: boolean) {
  const [data, setData] = useState<(T & { id: string })[] | null>(null);
  const [error, setError] = useState<FirestoreError | null>(null);
  const [isLoading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt(n => n + 1), []);

  useEffect(() => {
    setData(null);
    setError(null);
    if (!db || !companyId || !enabled) { setLoading(false); return; }
    const ref = collection(db, 'companies', companyId, path);
    let stopped = false;
    let unsubscribe: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let retries = 0;
    const connect = () => {
      if (stopped) return;
      setLoading(true);
      unsubscribe = onSnapshot(ref, snapshot => {
        setData(snapshot.docs.map(item => ({ ...(item.data() as T), id: item.id })));
        setError(null);
        setLoading(false);
        retries = 0;
      }, failure => {
        if (stopped) return;
        setError(failure);
        setLoading(false);
        if (['permission-denied', 'unavailable'].includes(failure.code) && retries < 3) {
          const delay = [2000, 5000, 10000][retries++];
          timer = setTimeout(connect, delay);
        }
      });
    };
    connect();
    return () => { stopped = true; if (timer) clearTimeout(timer); unsubscribe?.(); };
  }, [db, companyId, path, enabled, attempt]);

  return { data, error, isLoading, retry };
}
