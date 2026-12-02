import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  where,
  writeBatch,
  serverTimestamp,
  Timestamp
} from 'firebase/firestore';
import { User as FirebaseUser } from 'firebase/auth';
import { db, auth } from '../firebaseConfig';
import { ActivityLog, Customer, SheetMetadata, TeamMember, User } from '../types';
import { getSheetList, loadSheetData, getGlobalActivityLogs } from './storageService';
import { computeActorKey, isFirebaseUserVerified } from './authService';
import { AdminUserDirectoryRecord, MASTER_CLOUD_EMAIL } from './googleDriveSyncService';

export { MASTER_CLOUD_EMAIL };
export const SHARED_WORKSPACE_ID = 'smes-main-branch';
const DEFAULT_WORKSPACE_NAME = 'SMES Main Branch';

export const isMasterCloudAccount = (email?: string | null): boolean => {
  return (email || '').trim().toLowerCase() === MASTER_CLOUD_EMAIL.toLowerCase();
};

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write'
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email
        })) || []
    },
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

const sanitizeId = (raw: string | undefined | null): string => {
  const cleaned = (raw || '').replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 128);
  return cleaned.length > 0 ? cleaned : crypto.randomUUID();
};

const safeStr = (val: unknown, maxLen: number, fallback = ''): string => {
  const s = val === undefined || val === null ? fallback : String(val);
  return s.slice(0, maxLen);
};

const safeNum = (val: unknown, fallback = 0): number => {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(-1000000000, Math.min(1000000000, n));
};

const timestampToIso = (ts: unknown, fallback?: string): string => {
  if (ts instanceof Timestamp) return ts.toDate().toISOString();
  if (ts && typeof (ts as any).toDate === 'function') {
    return (ts as any).toDate().toISOString();
  }
  if (typeof ts === 'string' && ts) return ts;
  return fallback || new Date().toISOString();
};

const buildCustomerCreatePayload = (
  customer: Customer,
  sheetId: string,
  uid: string,
  userName: string,
  actorKey?: string
) => {
  const id = sanitizeId(customer.id);
  const safeSheetId = sanitizeId(sheetId);
  const creatorName = safeStr(customer.createdByName || userName, 120, 'SMES User') || 'SMES User';
  const updaterName = safeStr(userName, 120, 'SMES User') || 'SMES User';
  const safeCreatedKey = safeStr(customer.createdByKey || actorKey || '', 64);
  const safeUpdatedKey = safeStr(customer.updatedByKey || actorKey || '', 64);

  const payload: Record<string, any> = {
    id,
    workspaceId: SHARED_WORKSPACE_ID,
    sheetId: safeSheetId,
    name: safeStr(customer.name, 160, 'Unnamed Customer') || 'Unnamed Customer',
    phone: safeStr(customer.phone, 80, ''),
    itemTaken: safeStr(customer.itemTaken, 200, ''),
    totalAmount: safeNum(customer.totalAmount, 0),
    balance: safeNum(customer.balance, 0),
    date: safeStr(customer.date, 64, new Date().toISOString()),
    address: safeStr(customer.address, 400, ''),
    createdByUid: uid,
    createdByName: creatorName,
    updatedByUid: uid,
    updatedByName: updaterName,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };

  if (safeCreatedKey) payload.createdByKey = safeCreatedKey;
  if (safeUpdatedKey) payload.updatedByKey = safeUpdatedKey;
  if (customer.sNo !== undefined && customer.sNo !== '') payload.sNo = safeStr(customer.sNo, 40);
  if (customer.imageUrl && customer.imageUrl.length <= 250000) payload.imageUrl = customer.imageUrl;
  if (customer.location && Number.isFinite(customer.location.lat) && Number.isFinite(customer.location.lng)) {
    payload.locationLat = customer.location.lat;
    payload.locationLng = customer.location.lng;
  }
  if (customer.notes) payload.notes = safeStr(customer.notes, 2000);
  if (customer.promisedPaymentDate) payload.promisedPaymentDate = safeStr(customer.promisedPaymentDate, 64);
  if (customer.followUpDate) payload.followUpDate = safeStr(customer.followUpDate, 32);
  if (typeof customer.followUpDuration === 'number' && Number.isFinite(customer.followUpDuration)) {
    payload.followUpDuration = customer.followUpDuration;
  }
  if (customer.followUpSetAt) payload.followUpSetAt = safeStr(customer.followUpSetAt, 64);
  if (customer.lastDateStatus) payload.lastDateStatus = safeStr(customer.lastDateStatus, 300);
  if (customer.lastDateStatusAt) payload.lastDateStatusAt = safeStr(customer.lastDateStatusAt, 64);

  return payload;
};

const buildCustomerUpdatePayload = (
  customer: Customer,
  sheetId: string,
  uid: string,
  userName: string,
  actorKey?: string
) => {
  const safeSheetId = sanitizeId(sheetId);
  const updaterName = safeStr(userName, 120, 'SMES User') || 'SMES User';
  const safeUpdatedKey = safeStr(customer.updatedByKey || actorKey || '', 64);

  const payload: Record<string, any> = {
    sheetId: safeSheetId,
    sNo: safeStr(customer.sNo, 40, ''),
    name: safeStr(customer.name, 160, 'Unnamed Customer') || 'Unnamed Customer',
    phone: safeStr(customer.phone, 80, ''),
    itemTaken: safeStr(customer.itemTaken, 200, ''),
    totalAmount: safeNum(customer.totalAmount, 0),
    balance: safeNum(customer.balance, 0),
    date: safeStr(customer.date, 64, new Date().toISOString()),
    address: safeStr(customer.address, 400, ''),
    notes: safeStr(customer.notes, 2000, ''),
    promisedPaymentDate: safeStr(customer.promisedPaymentDate, 64, ''),
    followUpDate: safeStr(customer.followUpDate, 32, ''),
    followUpSetAt: safeStr(customer.followUpSetAt, 64, ''),
    lastDateStatus: safeStr(customer.lastDateStatus, 300, ''),
    lastDateStatusAt: safeStr(customer.lastDateStatusAt, 64, ''),
    updatedByUid: uid,
    updatedByName: updaterName,
    updatedByKey: safeUpdatedKey,
    updatedAt: serverTimestamp()
  };

  if (customer.imageUrl && customer.imageUrl.length <= 250000) {
    payload.imageUrl = customer.imageUrl;
  } else {
    payload.imageUrl = '';
  }

  if (customer.location && Number.isFinite(customer.location.lat) && Number.isFinite(customer.location.lng)) {
    payload.locationLat = customer.location.lat;
    payload.locationLng = customer.location.lng;
  }

  if (typeof customer.followUpDuration === 'number' && Number.isFinite(customer.followUpDuration)) {
    payload.followUpDuration = customer.followUpDuration;
  }

  return payload;
};

const buildActivityLogPayload = (
  log: ActivityLog,
  uid: string,
  extra?: { customerId?: string; sheetId?: string; actorKey?: string }
) => {
  const id = sanitizeId(log.id);
  const allowedTypes = new Set([
    'CALL', 'UPDATE', 'CREATE', 'NOTE', 'AI', 'VOICE_UPDATE',
    'PAYMENT', 'SHEET_DELETE', 'SHEET_CREATE', 'SHEET_TRANSLATE',
    'CUSTOMER_DELETE', 'LOGIN', 'PROFILE_UPDATE'
  ]);
  const type = allowedTypes.has(log.type) ? log.type : 'UPDATE';
  const safeActorKey = safeStr(log.actorKey || extra?.actorKey || '', 64);

  const payload: Record<string, any> = {
    id,
    workspaceId: SHARED_WORKSPACE_ID,
    type,
    userId: uid,
    userName: safeStr(log.userName, 120, 'SMES User') || 'SMES User',
    timestamp: safeStr(log.timestamp, 64, new Date().toISOString()),
    details: safeStr(log.details, 600, 'Updated record') || 'Updated record',
    createdAt: serverTimestamp()
  };

  if (safeActorKey) payload.actorKey = safeActorKey;
  const cid = extra?.customerId ? sanitizeId(extra.customerId) : undefined;
  const sid = extra?.sheetId ? sanitizeId(extra.sheetId) : undefined;
  if (cid) payload.customerId = cid;
  if (sid) payload.sheetId = sid;
  if (log.callOutcome && ['CONNECTED', 'DECLINED', 'NO_ANSWER'].includes(log.callOutcome)) {
    payload.callOutcome = log.callOutcome;
  }
  if (log.customerName) payload.customerName = safeStr(log.customerName, 160);
  if (log.customerPhone) payload.customerPhone = safeStr(log.customerPhone, 80);
  if (log.sheetName) payload.sheetName = safeStr(log.sheetName, 160);

  return payload;
};

export const ensureTeamMembership = async (
  firebaseUser: FirebaseUser,
  appUser: User,
  loginAtIso?: string
): Promise<void> => {
  if (!isFirebaseUserVerified(firebaseUser)) return;

  const uid = sanitizeId(firebaseUser.uid);
  const displayName = safeStr(appUser.name || firebaseUser.displayName || 'SMES User', 120, 'SMES User') || 'SMES User';
  const avatar = appUser.avatar && appUser.avatar.length <= 250000 ? appUser.avatar : undefined;
  const position = safeStr(appUser.position || 'SMES Team', 80, 'SMES Team');
  const loginMethod = appUser.type === 'MOBILE' ? 'MOBILE' : 'GOOGLE';
  const effectiveLoginIso = safeStr(loginAtIso || new Date().toISOString(), 64);

  // 1. User Profile (/users/{uid})
  const userPath = `users/${uid}`;
  try {
    const userRef = doc(db, 'users', uid);
    const userSnap = await getDoc(userRef);
    if (!userSnap.exists()) {
      const createData: Record<string, any> = {
        uid,
        name: displayName,
        type: loginMethod,
        workspaceId: SHARED_WORKSPACE_ID,
        lastLoginAt: effectiveLoginIso,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      };
      if (appUser.emailOrPhone || firebaseUser.email) {
        createData.emailOrPhone = safeStr(appUser.emailOrPhone || firebaseUser.email, 160);
      }
      if (avatar) createData.avatar = avatar;
      if (position) createData.position = position;
      await setDoc(userRef, createData);
    } else {
      const updateData: Record<string, any> = {
        name: displayName,
        type: loginMethod,
        workspaceId: SHARED_WORKSPACE_ID,
        lastLoginAt: effectiveLoginIso,
        updatedAt: serverTimestamp()
      };
      if (appUser.emailOrPhone || firebaseUser.email) {
        updateData.emailOrPhone = safeStr(appUser.emailOrPhone || firebaseUser.email, 160);
      }
      if (avatar) updateData.avatar = avatar;
      if (position) updateData.position = position;
      await updateDoc(userRef, updateData);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }

  // 2. Shared Organization Workspace (/workspaces/smes-main-branch)
  const wsPath = `workspaces/${SHARED_WORKSPACE_ID}`;
  try {
    const wsRef = doc(db, 'workspaces', SHARED_WORKSPACE_ID);
    const wsSnap = await getDoc(wsRef);
    if (!wsSnap.exists()) {
      try {
        await setDoc(wsRef, {
          id: SHARED_WORKSPACE_ID,
          name: DEFAULT_WORKSPACE_NAME,
          ownerId: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      } catch (createErr) {
        const retrySnap = await getDoc(wsRef);
        if (!retrySnap.exists()) throw createErr;
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, wsPath);
  }

  // 3. Join Merged SMES Team Members Directory (/workspaces/smes-main-branch/members/{uid})
  const memberPath = `workspaces/${SHARED_WORKSPACE_ID}/members/${uid}`;
  const actorKey = computeActorKey(displayName, appUser.emailOrPhone);
  try {
    const memberRef = doc(db, 'workspaces', SHARED_WORKSPACE_ID, 'members', uid);
    const memberSnap = await getDoc(memberRef);
    if (!memberSnap.exists()) {
      const createMember: Record<string, any> = {
        uid,
        workspaceId: SHARED_WORKSPACE_ID,
        displayName,
        loginMethod,
        lastLoginAt: effectiveLoginIso,
        joinedAt: serverTimestamp(),
        lastActiveAt: serverTimestamp()
      };
      if (avatar) createMember.avatar = avatar;
      if (position) createMember.position = position;
      if (actorKey) createMember.actorKey = actorKey;
      await setDoc(memberRef, createMember);
    } else {
      const updateMember: Record<string, any> = {
        displayName,
        loginMethod,
        lastLoginAt: effectiveLoginIso,
        lastActiveAt: serverTimestamp()
      };
      if (avatar) updateMember.avatar = avatar;
      if (position) updateMember.position = position;
      if (actorKey) updateMember.actorKey = actorKey;
      await updateDoc(memberRef, updateMember);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, memberPath);
  }
};

export const saveCloudSheetAndCustomers = async (
  sheet: SheetMetadata,
  customers: Customer[],
  uid: string,
  userName: string,
  actorKey?: string
): Promise<void> => {
  const safeUid = sanitizeId(uid);
  const safeSheetId = sanitizeId(sheet.id);
  const sheetPath = `workspaces/${SHARED_WORKSPACE_ID}/sheets/${safeSheetId}`;
  const totalBalance = customers.reduce((sum, c) => sum + (Number(c.balance) || 0), 0);

  try {
    const sheetRef = doc(db, 'workspaces', SHARED_WORKSPACE_ID, 'sheets', safeSheetId);
    const existingSheet = await getDoc(sheetRef);
    if (!existingSheet.exists()) {
      await setDoc(sheetRef, {
        id: safeSheetId,
        workspaceId: SHARED_WORKSPACE_ID,
        name: safeStr(sheet.name, 160, 'Customer Sheet') || 'Customer Sheet',
        customerCount: Math.max(0, Math.min(100000, customers.length)),
        totalBalance: safeNum(totalBalance, 0),
        createdByUid: safeUid,
        createdByName: safeStr(userName, 120, 'SMES User') || 'SMES User',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    } else {
      await updateDoc(sheetRef, {
        name: safeStr(sheet.name, 160, 'Customer Sheet') || 'Customer Sheet',
        customerCount: Math.max(0, Math.min(100000, customers.length)),
        totalBalance: safeNum(totalBalance, 0),
        updatedAt: serverTimestamp()
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, sheetPath);
  }

  // Batch write customers in chunks of 350 (Firestore limit is 500 per batch)
  const customersColPath = `workspaces/${SHARED_WORKSPACE_ID}/customers`;
  try {
    for (let i = 0; i < customers.length; i += 350) {
      const chunk = customers.slice(i, i + 350);
      const batch = writeBatch(db);
      chunk.forEach((c) => {
        const custId = sanitizeId(c.id);
        const custRef = doc(db, 'workspaces', SHARED_WORKSPACE_ID, 'customers', custId);
        batch.set(custRef, buildCustomerCreatePayload({ ...c, id: custId }, safeSheetId, safeUid, userName, actorKey));
      });
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, customersColPath);
  }
};

export const saveCloudCustomer = async (
  sheet: SheetMetadata | null,
  customer: Customer,
  allSheetCustomers: Customer[],
  uid: string,
  userName: string,
  actorKey?: string
): Promise<void> => {
  const safeUid = sanitizeId(uid);
  const safeSheetId = sanitizeId(sheet?.id || 'default-list');
  const custId = sanitizeId(customer.id);
  const sheetPath = `workspaces/${SHARED_WORKSPACE_ID}/sheets/${safeSheetId}`;
  const custPath = `workspaces/${SHARED_WORKSPACE_ID}/customers/${custId}`;

  const totalBalance = allSheetCustomers.reduce((sum, c) => sum + (Number(c.balance) || 0), 0);

  // Ensure parent sheet exists first
  try {
    const sheetRef = doc(db, 'workspaces', SHARED_WORKSPACE_ID, 'sheets', safeSheetId);
    const sheetSnap = await getDoc(sheetRef);
    if (!sheetSnap.exists()) {
      await setDoc(sheetRef, {
        id: safeSheetId,
        workspaceId: SHARED_WORKSPACE_ID,
        name: safeStr(sheet?.name, 160, 'Default List') || 'Default List',
        customerCount: Math.max(0, Math.min(100000, allSheetCustomers.length)),
        totalBalance: safeNum(totalBalance, 0),
        createdByUid: safeUid,
        createdByName: safeStr(userName, 120, 'SMES User') || 'SMES User',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    } else {
      await updateDoc(sheetRef, {
        customerCount: Math.max(0, Math.min(100000, allSheetCustomers.length)),
        totalBalance: safeNum(totalBalance, 0),
        updatedAt: serverTimestamp()
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, sheetPath);
  }

  // Upsert customer document
  try {
    const custRef = doc(db, 'workspaces', SHARED_WORKSPACE_ID, 'customers', custId);
    const custSnap = await getDoc(custRef);
    if (!custSnap.exists()) {
      await setDoc(custRef, buildCustomerCreatePayload({ ...customer, id: custId }, safeSheetId, safeUid, userName, actorKey));
    } else {
      await updateDoc(custRef, buildCustomerUpdatePayload({ ...customer, id: custId }, safeSheetId, safeUid, userName, actorKey));
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, custPath);
  }

  // Push recent customer activity logs if any
  if (customer.activityLogs && customer.activityLogs.length > 0) {
    const latestLogs = customer.activityLogs.slice(0, 15);
    for (const log of latestLogs) {
      await saveCloudActivityLogIfMissing(log, safeUid, { customerId: custId, sheetId: safeSheetId, actorKey });
    }
  }
};

export const saveCloudActivityLogIfMissing = async (
  log: ActivityLog,
  uid: string,
  extra?: { customerId?: string; sheetId?: string; actorKey?: string }
): Promise<void> => {
  const safeUid = sanitizeId(uid);
  const logId = sanitizeId(log.id);
  const logPath = `workspaces/${SHARED_WORKSPACE_ID}/activityLogs/${logId}`;
  try {
    const logRef = doc(db, 'workspaces', SHARED_WORKSPACE_ID, 'activityLogs', logId);
    const snap = await getDoc(logRef);
    if (!snap.exists()) {
      await setDoc(logRef, buildActivityLogPayload({ ...log, id: logId }, safeUid, extra));
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, logPath);
  }
};

export const deleteCloudCustomer = async (
  sheet: SheetMetadata | null,
  customerId: string,
  remainingCustomers: Customer[]
): Promise<void> => {
  const custId = sanitizeId(customerId);
  const custPath = `workspaces/${SHARED_WORKSPACE_ID}/customers/${custId}`;
  try {
    await deleteDoc(doc(db, 'workspaces', SHARED_WORKSPACE_ID, 'customers', custId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, custPath);
  }

  if (sheet) {
    const safeSheetId = sanitizeId(sheet.id);
    const sheetPath = `workspaces/${SHARED_WORKSPACE_ID}/sheets/${safeSheetId}`;
    const totalBalance = remainingCustomers.reduce((sum, c) => sum + (Number(c.balance) || 0), 0);
    try {
      const sheetRef = doc(db, 'workspaces', SHARED_WORKSPACE_ID, 'sheets', safeSheetId);
      const sheetSnap = await getDoc(sheetRef);
      if (sheetSnap.exists()) {
        await updateDoc(sheetRef, {
          customerCount: Math.max(0, Math.min(100000, remainingCustomers.length)),
          totalBalance: safeNum(totalBalance, 0),
          updatedAt: serverTimestamp()
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, sheetPath);
    }
  }
};

export const deleteCloudSheet = async (sheetId: string): Promise<void> => {
  const safeSheetId = sanitizeId(sheetId);
  const customersPath = `workspaces/${SHARED_WORKSPACE_ID}/customers`;
  const sheetPath = `workspaces/${SHARED_WORKSPACE_ID}/sheets/${safeSheetId}`;

  try {
    const q = query(
      collection(db, 'workspaces', SHARED_WORKSPACE_ID, 'customers'),
      where('workspaceId', '==', SHARED_WORKSPACE_ID)
    );
    const snap = await getDocs(q);
    const matchingDocs = snap.docs.filter((d) => d.data().sheetId === safeSheetId);
    for (let i = 0; i < matchingDocs.length; i += 350) {
      const batch = writeBatch(db);
      matchingDocs.slice(i, i + 350).forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, customersPath);
  }

  try {
    await deleteDoc(doc(db, 'workspaces', SHARED_WORKSPACE_ID, 'sheets', safeSheetId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, sheetPath);
  }
};

export const syncLocalDataToCloudOnce = async (
  uid: string,
  userName: string,
  actorKey?: string
): Promise<void> => {
  const safeUid = sanitizeId(uid);
  const localSheets = getSheetList();

  if (localSheets.length > 0) {
    const sheetsPath = `workspaces/${SHARED_WORKSPACE_ID}/sheets`;
    const customersPath = `workspaces/${SHARED_WORKSPACE_ID}/customers`;

    let cloudSheetIds = new Set<string>();
    let cloudCustomerIds = new Set<string>();

    try {
      const sheetsSnap = await getDocs(
        query(collection(db, 'workspaces', SHARED_WORKSPACE_ID, 'sheets'), where('workspaceId', '==', SHARED_WORKSPACE_ID))
      );
      cloudSheetIds = new Set(sheetsSnap.docs.map((d) => d.id));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, sheetsPath);
    }

    try {
      const custSnap = await getDocs(
        query(collection(db, 'workspaces', SHARED_WORKSPACE_ID, 'customers'), where('workspaceId', '==', SHARED_WORKSPACE_ID))
      );
      cloudCustomerIds = new Set(custSnap.docs.map((d) => d.id));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, customersPath);
    }

    for (const sheet of localSheets) {
      const safeSheetId = sanitizeId(sheet.id);
      const localCustomers = loadSheetData(sheet.id);
      if (!cloudSheetIds.has(safeSheetId)) {
        await saveCloudSheetAndCustomers({ ...sheet, id: safeSheetId }, localCustomers, safeUid, userName, actorKey);
      } else {
        const missingCustomers = localCustomers.filter((c) => c && !cloudCustomerIds.has(sanitizeId(c.id)));
        if (missingCustomers.length > 0) {
          for (let i = 0; i < missingCustomers.length; i += 350) {
            const batch = writeBatch(db);
            missingCustomers.slice(i, i + 350).forEach((c) => {
              const custId = sanitizeId(c.id);
              batch.set(
                doc(db, 'workspaces', SHARED_WORKSPACE_ID, 'customers', custId),
                buildCustomerCreatePayload({ ...c, id: custId }, safeSheetId, safeUid, userName, actorKey)
              );
            });
            await batch.commit();
          }
        }
      }
    }
  }

  // Push local global logs AND per-customer activity logs if not present in cloud
  const pendingLogsMap = new Map<string, { log: ActivityLog; customerId?: string; sheetId?: string }>();
  getGlobalActivityLogs()
    .slice(0, 300)
    .forEach((l) => {
      if (l && l.id) pendingLogsMap.set(sanitizeId(l.id), { log: l });
    });

  for (const sheet of localSheets) {
    const safeSheetId = sanitizeId(sheet.id);
    const localCustomers = loadSheetData(sheet.id);
    localCustomers.forEach((c) => {
      const custId = sanitizeId(c.id);
      (c.activityLogs || []).slice(0, 50).forEach((l) => {
        if (l && l.id && !pendingLogsMap.has(sanitizeId(l.id))) {
          pendingLogsMap.set(sanitizeId(l.id), {
            log: {
              ...l,
              customerName: l.customerName || c.name,
              customerPhone: l.customerPhone || c.phone,
              sheetName: l.sheetName || sheet.name
            },
            customerId: custId,
            sheetId: safeSheetId
          });
        }
      });
    });
  }

  if (pendingLogsMap.size > 0) {
    const logsPath = `workspaces/${SHARED_WORKSPACE_ID}/activityLogs`;
    try {
      const logsSnap = await getDocs(
        query(collection(db, 'workspaces', SHARED_WORKSPACE_ID, 'activityLogs'), where('workspaceId', '==', SHARED_WORKSPACE_ID))
      );
      const existingLogIds = new Set(logsSnap.docs.map((d) => d.id));
      const newEntries = Array.from(pendingLogsMap.entries())
        .filter(([logId]) => !existingLogIds.has(logId))
        .slice(0, 350);
      if (newEntries.length > 0) {
        for (let i = 0; i < newEntries.length; i += 350) {
          const batch = writeBatch(db);
          newEntries.slice(i, i + 350).forEach(([logId, entry]) => {
            batch.set(
              doc(db, 'workspaces', SHARED_WORKSPACE_ID, 'activityLogs', logId),
              buildActivityLogPayload({ ...entry.log, id: logId }, safeUid, {
                customerId: entry.customerId,
                sheetId: entry.sheetId,
                actorKey
              })
            );
          });
          await batch.commit();
        }
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, logsPath);
    }
  }
};

export const fetchAllUserProfilesForAdmin = async (): Promise<AdminUserDirectoryRecord[]> => {
  const current = auth.currentUser;
  if (!current || !current.emailVerified || !isMasterCloudAccount(current.email)) {
    return [];
  }
  const usersPath = 'users';
  try {
    const snap = await getDocs(
      query(collection(db, 'users'), where('workspaceId', '==', SHARED_WORKSPACE_ID))
    );
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        uid: data.uid || d.id,
        name: data.name || 'SMES User',
        emailOrPhone: data.emailOrPhone || undefined,
        type: data.type === 'MOBILE' ? 'MOBILE' : 'GOOGLE',
        position: data.position || undefined,
        lastLoginAt: data.lastLoginAt || undefined,
        createdAt: timestampToIso(data.createdAt),
        updatedAt: timestampToIso(data.updatedAt)
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, usersPath);
  }
};

export interface WorkspaceListenersCallbacks {
  onMembers: (members: TeamMember[]) => void;
  onSheets: (sheets: SheetMetadata[]) => void;
  onCustomers: (customersBySheet: Record<string, Customer[]>) => void;
  onLogs: (logs: ActivityLog[]) => void;
  onError: (err: Error) => void;
}

export const subscribeToSharedWorkspace = (callbacks: WorkspaceListenersCallbacks): (() => void) => {
  const unsubscribes: (() => void)[] = [];

  const membersPath = `workspaces/${SHARED_WORKSPACE_ID}/members`;
  const membersQ = query(
    collection(db, 'workspaces', SHARED_WORKSPACE_ID, 'members'),
    where('workspaceId', '==', SHARED_WORKSPACE_ID)
  );
  unsubscribes.push(
    onSnapshot(
      membersQ,
      (snap) => {
        const members: TeamMember[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            uid: data.uid || d.id,
            displayName: data.displayName || 'SMES User',
            avatar: data.avatar || undefined,
            position: data.position || 'SMES Team',
            actorKey: data.actorKey || undefined,
            loginMethod: data.loginMethod || undefined,
            lastLoginAt: data.lastLoginAt || undefined,
            joinedAt: timestampToIso(data.joinedAt),
            lastActiveAt: timestampToIso(data.lastActiveAt)
          };
        });
        callbacks.onMembers(members);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, membersPath);
        } catch (wrapped) {
          callbacks.onError(wrapped as Error);
        }
      }
    )
  );

  const sheetsPath = `workspaces/${SHARED_WORKSPACE_ID}/sheets`;
  const sheetsQ = query(
    collection(db, 'workspaces', SHARED_WORKSPACE_ID, 'sheets'),
    where('workspaceId', '==', SHARED_WORKSPACE_ID)
  );
  unsubscribes.push(
    onSnapshot(
      sheetsQ,
      (snap) => {
        const sheets: SheetMetadata[] = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: data.id || d.id,
              name: data.name || 'Customer Sheet',
              createdAt: timestampToIso(data.createdAt),
              updatedAt: timestampToIso(data.updatedAt),
              customerCount: typeof data.customerCount === 'number' ? data.customerCount : 0,
              totalBalance: typeof data.totalBalance === 'number' ? data.totalBalance : 0,
              createdByName: data.createdByName || undefined
            };
          })
          .sort((a, b) => new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime());
        callbacks.onSheets(sheets);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, sheetsPath);
        } catch (wrapped) {
          callbacks.onError(wrapped as Error);
        }
      }
    )
  );

  const customersPath = `workspaces/${SHARED_WORKSPACE_ID}/customers`;
  const customersQ = query(
    collection(db, 'workspaces', SHARED_WORKSPACE_ID, 'customers'),
    where('workspaceId', '==', SHARED_WORKSPACE_ID)
  );
  unsubscribes.push(
    onSnapshot(
      customersQ,
      (snap) => {
        const grouped: Record<string, Customer[]> = {};
        snap.docs.forEach((d) => {
          const data = d.data();
          const sheetId = data.sheetId;
          if (!sheetId) return;

          const cust: Customer = {
            id: data.id || d.id,
            sNo: data.sNo || undefined,
            name: data.name || '',
            phone: data.phone || '',
            itemTaken: data.itemTaken || '',
            totalAmount: typeof data.totalAmount === 'number' ? data.totalAmount : 0,
            balance: typeof data.balance === 'number' ? data.balance : 0,
            date: data.date || '',
            address: data.address || '',
            imageUrl: data.imageUrl || undefined,
            location:
              typeof data.locationLat === 'number' && typeof data.locationLng === 'number'
                ? { lat: data.locationLat, lng: data.locationLng }
                : undefined,
            notes: data.notes || undefined,
            promisedPaymentDate: data.promisedPaymentDate || undefined,
            followUpDate: data.followUpDate || undefined,
            followUpDuration: typeof data.followUpDuration === 'number' ? data.followUpDuration : undefined,
            followUpSetAt: data.followUpSetAt || undefined,
            lastDateStatus: data.lastDateStatus || undefined,
            lastDateStatusAt: data.lastDateStatusAt || undefined,
            createdByUid: data.createdByUid || undefined,
            createdByName: data.createdByName || undefined,
            createdByKey: data.createdByKey || undefined,
            updatedByUid: data.updatedByUid || undefined,
            updatedByName: data.updatedByName || undefined,
            updatedByKey: data.updatedByKey || undefined
          };

          if (!grouped[sheetId]) grouped[sheetId] = [];
          grouped[sheetId].push(cust);
        });
        callbacks.onCustomers(grouped);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, customersPath);
        } catch (wrapped) {
          callbacks.onError(wrapped as Error);
        }
      }
    )
  );

  const logsPath = `workspaces/${SHARED_WORKSPACE_ID}/activityLogs`;
  const logsQ = query(
    collection(db, 'workspaces', SHARED_WORKSPACE_ID, 'activityLogs'),
    where('workspaceId', '==', SHARED_WORKSPACE_ID)
  );
  unsubscribes.push(
    onSnapshot(
      logsQ,
      (snap) => {
        const logs: (ActivityLog & { customerId?: string; sheetId?: string })[] = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: data.id || d.id,
              type: data.type,
              userId: data.userId,
              userName: data.userName || 'SMES User',
              actorKey: data.actorKey || undefined,
              timestamp: data.timestamp || timestampToIso(data.createdAt),
              details: data.details || '',
              callOutcome: data.callOutcome || undefined,
              customerName: data.customerName || undefined,
              customerPhone: data.customerPhone || undefined,
              sheetName: data.sheetName || undefined,
              customerId: data.customerId || undefined,
              sheetId: data.sheetId || undefined
            };
          })
          .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
        callbacks.onLogs(logs);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, logsPath);
        } catch (wrapped) {
          callbacks.onError(wrapped as Error);
        }
      }
    )
  );

  return () => {
    unsubscribes.forEach((unsub) => {
      try { unsub(); } catch {}
    });
  };
};
