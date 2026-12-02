import { GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import { auth } from '../firebaseConfig';
import { ActivityLog, Customer, SheetMetadata, TeamMember, User } from '../types';
import { getGlobalActivityLogs, getSheetList, loadSheetData } from './storageService';
import { getAllUsers } from './authService';

export const MASTER_CLOUD_EMAIL = 'smes.olagadam@gmail.com';

const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const DRIVE_FOLDER_NAME = 'SMES Cloud Space (smes.olagadam@gmail.com)';
const DRIVE_BACKUP_FILE_NAME = 'SMES_Master_Cloud_Backup.json';

// Strict in-memory caching only (never persisted to localStorage or sessionStorage)
let cachedDriveAccessToken: string | null = null;
let cachedDriveAccountEmail: string | null = null;

export const clearDriveAccessToken = (): void => {
  cachedDriveAccessToken = null;
  cachedDriveAccountEmail = null;
};

export const getDriveConnectionState = (): {
  hasToken: boolean;
  accountEmail: string | null;
  isMasterAccount: boolean;
} => ({
  hasToken: Boolean(cachedDriveAccessToken),
  accountEmail: cachedDriveAccountEmail,
  isMasterAccount:
    (cachedDriveAccountEmail || '').trim().toLowerCase() === MASTER_CLOUD_EMAIL.toLowerCase()
});

export const connectGoogleDriveAccount = async (
  loginHintEmail: string = MASTER_CLOUD_EMAIL
): Promise<{ email: string | null; accessToken: string }> => {
  const provider = new GoogleAuthProvider();
  provider.addScope(DRIVE_FILE_SCOPE);
  provider.setCustomParameters({
    prompt: 'select_account',
    login_hint: loginHintEmail
  });

  const result = await signInWithPopup(auth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error('Could not obtain Google Drive authorization token. Please try again.');
  }

  cachedDriveAccessToken = credential.accessToken;
  cachedDriveAccountEmail = result.user.email || null;

  return {
    email: cachedDriveAccountEmail,
    accessToken: cachedDriveAccessToken
  };
};

export interface AdminUserDirectoryRecord {
  uid: string;
  name: string;
  emailOrPhone?: string;
  type: 'GOOGLE' | 'MOBILE';
  position?: string;
  lastLoginAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface MasterCloudSnapshotPayload {
  cloudSpaceOwnerTarget: string;
  exportedAt: string;
  exportedLocalDateTime: string;
  securityPolicy: string;
  summary: {
    totalTeamMembers: number;
    totalSheets: number;
    totalCustomers: number;
    totalAuditLogs: number;
  };
  usersAndMembers: {
    uid: string;
    name: string;
    emailOrPhone?: string;
    position?: string;
    loginMethod?: string;
    actorKey?: string;
    joinedAt?: string;
    lastLoginAt?: string;
    lastActiveAt?: string;
  }[];
  sheets: SheetMetadata[];
  customersBySheet: Record<
    string,
    {
      sheetName: string;
      customers: Omit<Customer, 'activityLogs'>[];
    }
  >;
  auditLogs: (ActivityLog & {
    localDate: string;
    localTime: string;
  })[];
}

export const formatLocalDateTimeParts = (isoOrDate: string | Date): { date: string; time: string; full: string } => {
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (isNaN(d.getTime())) {
    return { date: String(isoOrDate), time: '', full: String(isoOrDate) };
  }
  const date = d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric'
  });
  const time = d.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true
  });
  return { date, time, full: `${date} · ${time}` };
};

export const buildMasterCloudSnapshot = (
  teamMembers: TeamMember[],
  adminUsers: AdminUserDirectoryRecord[] = []
): MasterCloudSnapshotPayload => {
  const sheets = getSheetList();
  const customersBySheet: MasterCloudSnapshotPayload['customersBySheet'] = {};
  const auditMap = new Map<string, ActivityLog>();

  getGlobalActivityLogs().forEach((log) => {
    if (log && log.id) auditMap.set(log.id, log);
  });

  let totalCustomers = 0;

  sheets.forEach((sheet) => {
    const sheetCustomers = loadSheetData(sheet.id);
    totalCustomers += sheetCustomers.length;

    customersBySheet[sheet.id] = {
      sheetName: sheet.name,
      customers: sheetCustomers.map(({ activityLogs, ...rest }) => {
        (activityLogs || []).forEach((log) => {
          if (log && log.id && !auditMap.has(log.id)) {
            auditMap.set(log.id, {
              ...log,
              customerName: log.customerName || rest.name,
              customerPhone: log.customerPhone || rest.phone,
              sheetName: log.sheetName || sheet.name
            });
          }
        });
        return rest;
      })
    };
  });

  const userMap = new Map<
    string,
    MasterCloudSnapshotPayload['usersAndMembers'][number]
  >();

  teamMembers.forEach((m) => {
    userMap.set(m.uid, {
      uid: m.uid,
      name: m.displayName,
      position: m.position,
      loginMethod: m.loginMethod || 'GOOGLE',
      actorKey: m.actorKey,
      joinedAt: m.joinedAt,
      lastLoginAt: m.lastLoginAt,
      lastActiveAt: m.lastActiveAt
    });
  });

  adminUsers.forEach((au) => {
    const existing = userMap.get(au.uid);
    userMap.set(au.uid, {
      uid: au.uid,
      name: au.name || existing?.name || 'SMES User',
      emailOrPhone: au.emailOrPhone || existing?.emailOrPhone,
      position: au.position || existing?.position,
      loginMethod: au.type || existing?.loginMethod,
      actorKey: existing?.actorKey,
      joinedAt: au.createdAt || existing?.joinedAt,
      lastLoginAt: au.lastLoginAt || existing?.lastLoginAt,
      lastActiveAt: au.updatedAt || existing?.lastActiveAt
    });
  });

  getAllUsers().forEach((lu: User) => {
    const existing = userMap.get(lu.id);
    userMap.set(lu.id, {
      uid: lu.id,
      name: existing?.name || lu.name,
      emailOrPhone: existing?.emailOrPhone || lu.emailOrPhone,
      position: existing?.position || lu.position,
      loginMethod: existing?.loginMethod || lu.type,
      actorKey: existing?.actorKey,
      joinedAt: existing?.joinedAt,
      lastLoginAt: existing?.lastLoginAt,
      lastActiveAt: existing?.lastActiveAt
    });
  });

  const auditLogs = Array.from(auditMap.values())
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
    .map((log) => {
      const parts = formatLocalDateTimeParts(log.timestamp);
      // Never embed large base64 audio blobs inside Drive JSON summaries
      const { audioUrl: _omitAudio, ...cleanLog } = log;
      return {
        ...cleanLog,
        localDate: parts.date,
        localTime: parts.time
      };
    });

  const now = new Date();
  const nowParts = formatLocalDateTimeParts(now);

  return {
    cloudSpaceOwnerTarget: MASTER_CLOUD_EMAIL,
    exportedAt: now.toISOString(),
    exportedLocalDateTime: nowParts.full,
    securityPolicy:
      'Plaintext passwords are never stored. Authentication is managed securely via Firebase Auth; verified user sessions, contact details, customer profiles, and timestamped updates are recorded below.',
    summary: {
      totalTeamMembers: userMap.size,
      totalSheets: sheets.length,
      totalCustomers,
      totalAuditLogs: auditLogs.length
    },
    usersAndMembers: Array.from(userMap.values()),
    sheets,
    customersBySheet,
    auditLogs
  };
};

const ensureDriveFolder = async (accessToken: string): Promise<string | null> => {
  const q = encodeURIComponent(
    `name='${DRIVE_FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`
  );
  const searchRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)`,
    {
      headers: { Authorization: `Bearer ${accessToken}` }
    }
  );
  if (!searchRes.ok) {
    const errText = await searchRes.text();
    throw new Error(`Google Drive folder lookup failed (${searchRes.status}): ${errText}`);
  }
  const searchData = await searchRes.json();
  if (Array.isArray(searchData.files) && searchData.files.length > 0) {
    return searchData.files[0].id as string;
  }

  const createRes = await fetch('https://www.googleapis.com/drive/v3/files', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      name: DRIVE_FOLDER_NAME,
      mimeType: 'application/vnd.google-apps.folder'
    })
  });
  if (!createRes.ok) {
    const errText = await createRes.text();
    throw new Error(`Could not create Google Drive folder (${createRes.status}): ${errText}`);
  }
  const created = await createRes.json();
  return (created.id as string) || null;
};

export interface DriveSyncResult {
  fileId: string;
  fileName: string;
  webViewLink: string;
  syncedAt: string;
  accountEmail: string | null;
  summary: MasterCloudSnapshotPayload['summary'];
}

export const syncMasterSnapshotToGoogleDrive = async (
  teamMembers: TeamMember[],
  adminUsers: AdminUserDirectoryRecord[] = []
): Promise<DriveSyncResult> => {
  if (!cachedDriveAccessToken) {
    throw new Error('DRIVE_AUTH_REQUIRED');
  }

  const accessToken = cachedDriveAccessToken;
  const payload = buildMasterCloudSnapshot(teamMembers, adminUsers);
  const jsonContent = JSON.stringify(payload, null, 2);

  const folderId = await ensureDriveFolder(accessToken);

  const fileQuery = folderId
    ? encodeURIComponent(
        `name='${DRIVE_BACKUP_FILE_NAME}' and '${folderId}' in parents and trashed=false`
      )
    : encodeURIComponent(`name='${DRIVE_BACKUP_FILE_NAME}' and trashed=false`);

  const findRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${fileQuery}&fields=files(id,name,webViewLink)`,
    {
      headers: { Authorization: `Bearer ${accessToken}` }
    }
  );
  if (!findRes.ok) {
    if (findRes.status === 401) {
      clearDriveAccessToken();
      throw new Error('DRIVE_AUTH_REQUIRED');
    }
    throw new Error(`Google Drive search failed (${findRes.status})`);
  }
  const findData = await findRes.json();
  const existingFile = Array.isArray(findData.files) && findData.files.length > 0 ? findData.files[0] : null;

  const boundary = `smes_drive_sync_${Date.now()}`;
  const metadata: Record<string, any> = {
    name: DRIVE_BACKUP_FILE_NAME,
    mimeType: 'application/json',
    description: `SMES Master Cloud Backup & Full Audit Log synced for ${MASTER_CLOUD_EMAIL}`
  };
  if (!existingFile && folderId) {
    metadata.parents = [folderId];
  }

  const multipartBody =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${jsonContent}\r\n` +
    `--${boundary}--`;

  const uploadUrl = existingFile
    ? `https://www.googleapis.com/upload/drive/v3/files/${existingFile.id}?uploadType=multipart&fields=id,name,webViewLink`
    : `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink`;

  const uploadRes = await fetch(uploadUrl, {
    method: existingFile ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': `multipart/related; boundary=${boundary}`
    },
    body: multipartBody
  });

  if (!uploadRes.ok) {
    if (uploadRes.status === 401) {
      clearDriveAccessToken();
      throw new Error('DRIVE_AUTH_REQUIRED');
    }
    const errText = await uploadRes.text();
    throw new Error(`Google Drive upload failed (${uploadRes.status}): ${errText}`);
  }

  const uploaded = await uploadRes.json();
  return {
    fileId: uploaded.id,
    fileName: uploaded.name || DRIVE_BACKUP_FILE_NAME,
    webViewLink: uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`,
    syncedAt: payload.exportedAt,
    accountEmail: cachedDriveAccountEmail,
    summary: payload.summary
  };
};
