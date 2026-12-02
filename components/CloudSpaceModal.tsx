import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  Cloud,
  ShieldCheck,
  Users,
  FileText,
  RefreshCw,
  CheckCircle,
  AlertTriangle,
  Download,
  ExternalLink,
  Search,
  LogIn,
  Edit3,
  Clock
} from 'lucide-react';
import { ActivityLog, TeamMember, User } from '../types';
import {
  fetchAllUserProfilesForAdmin,
  isMasterCloudAccount,
  MASTER_CLOUD_EMAIL
} from '../services/firestoreSyncService';
import {
  AdminUserDirectoryRecord,
  buildMasterCloudSnapshot,
  connectGoogleDriveAccount,
  DriveSyncResult,
  formatLocalDateTimeParts,
  getDriveConnectionState,
  syncMasterSnapshotToGoogleDrive
} from '../services/googleDriveSyncService';
import { getGlobalActivityLogs, getSheetList, loadSheetData } from '../services/storageService';

interface CloudSpaceModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: User | null;
  firebaseEmail?: string | null;
  isCloudSynced: boolean;
  teamMembers: TeamMember[];
  onSwitchToMasterAccount: () => Promise<void>;
}

type CloudTab = 'USERS' | 'AUDIT' | 'DRIVE';

export const CloudSpaceModal: React.FC<CloudSpaceModalProps> = ({
  isOpen,
  onClose,
  user,
  firebaseEmail,
  isCloudSynced,
  teamMembers,
  onSwitchToMasterAccount
}) => {
  const [activeTab, setActiveTab] = useState<CloudTab>('USERS');
  const [searchTerm, setSearchTerm] = useState('');
  const [adminUsers, setAdminUsers] = useState<AdminUserDirectoryRecord[]>([]);
  const [loadingAdminUsers, setLoadingAdminUsers] = useState(false);

  const [driveState, setDriveState] = useState(() => getDriveConnectionState());
  const [isConnectingDrive, setIsConnectingDrive] = useState(false);
  const [isConfirmingDriveSync, setIsConfirmingDriveSync] = useState(false);
  const [isSyncingDrive, setIsSyncingDrive] = useState(false);
  const [driveResult, setDriveResult] = useState<DriveSyncResult | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const isMasterSignedIn = isCloudSynced && isMasterCloudAccount(firebaseEmail);

  useEffect(() => {
    if (!isOpen) return;
    setDriveState(getDriveConnectionState());
    setErrorMessage(null);
    setStatusMessage(null);
    setIsConfirmingDriveSync(false);

    if (isMasterSignedIn) {
      setLoadingAdminUsers(true);
      fetchAllUserProfilesForAdmin()
        .then((rows) => setAdminUsers(rows))
        .catch((err) => {
          console.error('Failed loading admin user directory:', err);
        })
        .finally(() => setLoadingAdminUsers(false));
    } else {
      setAdminUsers([]);
    }
  }, [isOpen, isMasterSignedIn]);

  const allAuditLogs = useMemo(() => {
    if (!isOpen) return [] as (ActivityLog & { sheetName?: string })[];
    const map = new Map<string, ActivityLog & { sheetName?: string }>();
    getGlobalActivityLogs().forEach((l) => {
      if (l && l.id) map.set(l.id, l);
    });
    const sheets = getSheetList();
    sheets.forEach((sheet) => {
      const list = loadSheetData(sheet.id);
      list.forEach((c) => {
        (c.activityLogs || []).forEach((l) => {
          if (l && l.id && !map.has(l.id)) {
            map.set(l.id, {
              ...l,
              customerName: l.customerName || c.name,
              customerPhone: l.customerPhone || c.phone,
              sheetName: l.sheetName || sheet.name
            });
          }
        });
      });
    });
    return Array.from(map.values()).sort(
      (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
    );
  }, [isOpen, teamMembers]);

  const loginLogs = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return allAuditLogs
      .filter((l) => l.type === 'LOGIN' || l.type === 'PROFILE_UPDATE')
      .filter((l) => {
        if (!q) return true;
        return (
          (l.userName || '').toLowerCase().includes(q) ||
          (l.details || '').toLowerCase().includes(q)
        );
      });
  }, [allAuditLogs, searchTerm]);

  const customerAuditLogs = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return allAuditLogs
      .filter((l) =>
        ['CREATE', 'UPDATE', 'VOICE_UPDATE', 'PAYMENT', 'CALL', 'CUSTOMER_DELETE', 'SHEET_CREATE', 'SHEET_DELETE', 'SHEET_TRANSLATE'].includes(l.type)
      )
      .filter((l) => {
        if (!q) return true;
        return (
          (l.userName || '').toLowerCase().includes(q) ||
          (l.customerName || '').toLowerCase().includes(q) ||
          (l.customerPhone || '').toLowerCase().includes(q) ||
          (l.details || '').toLowerCase().includes(q)
        );
      });
  }, [allAuditLogs, searchTerm]);

  const mergedUsersList = useMemo(() => {
    const map = new Map<
      string,
      {
        uid: string;
        name: string;
        contact?: string;
        position?: string;
        loginMethod?: string;
        lastLoginAt?: string;
        lastActiveAt?: string;
      }
    >();

    teamMembers.forEach((m) => {
      map.set(m.uid, {
        uid: m.uid,
        name: m.displayName,
        position: m.position,
        loginMethod: m.loginMethod || 'GOOGLE',
        lastLoginAt: m.lastLoginAt,
        lastActiveAt: m.lastActiveAt
      });
    });

    adminUsers.forEach((au) => {
      const existing = map.get(au.uid);
      map.set(au.uid, {
        uid: au.uid,
        name: au.name || existing?.name || 'SMES User',
        contact: au.emailOrPhone || existing?.contact,
        position: au.position || existing?.position,
        loginMethod: au.type || existing?.loginMethod,
        lastLoginAt: au.lastLoginAt || existing?.lastLoginAt,
        lastActiveAt: au.updatedAt || existing?.lastActiveAt
      });
    });

    if (user && !Array.from(map.values()).some((u) => u.name === user.name)) {
      map.set(user.id, {
        uid: user.id,
        name: user.name,
        contact: user.emailOrPhone,
        position: user.position,
        loginMethod: user.type
      });
    }

    const q = searchTerm.trim().toLowerCase();
    return Array.from(map.values())
      .filter((u) => {
        if (!q) return true;
        return (
          u.name.toLowerCase().includes(q) ||
          (u.contact || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const ta = new Date(a.lastLoginAt || a.lastActiveAt || 0).getTime();
        const tb = new Date(b.lastLoginAt || b.lastActiveAt || 0).getTime();
        return tb - ta;
      });
  }, [teamMembers, adminUsers, user, searchTerm]);

  const snapshotPreview = useMemo(() => {
    if (!isOpen) return null;
    return buildMasterCloudSnapshot(teamMembers, adminUsers);
  }, [isOpen, teamMembers, adminUsers]);

  if (!isOpen) return null;

  const handleConnectDrive = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    setIsConnectingDrive(true);
    try {
      const conn = await connectGoogleDriveAccount(MASTER_CLOUD_EMAIL);
      setDriveState(getDriveConnectionState());
      setStatusMessage(
        conn.email
          ? `Google Drive connected for ${conn.email}. Review and confirm sync below.`
          : 'Google Drive connected. Review and confirm sync below.'
      );
      setIsConfirmingDriveSync(true);
    } catch (err: any) {
      const msg =
        err?.code === 'auth/popup-closed-by-user'
          ? 'Google Drive sign-in was cancelled.'
          : err?.message || 'Could not connect Google Drive. Please try again.';
      setErrorMessage(msg);
    } finally {
      setIsConnectingDrive(false);
    }
  };

  const handleConfirmDriveUpload = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    setIsSyncingDrive(true);
    try {
      const res = await syncMasterSnapshotToGoogleDrive(teamMembers, adminUsers);
      setDriveResult(res);
      setIsConfirmingDriveSync(false);
      setStatusMessage(
        `Synced ${res.summary.totalCustomers} customer profiles, ${res.summary.totalTeamMembers} users, and ${res.summary.totalAuditLogs} timestamped logs to Google Drive.`
      );
    } catch (err: any) {
      if (err?.message === 'DRIVE_AUTH_REQUIRED') {
        setDriveState(getDriveConnectionState());
        setIsConfirmingDriveSync(false);
        setErrorMessage('Please connect your Google Drive account first to sync.');
      } else {
        setErrorMessage(err?.message || 'Google Drive upload failed.');
      }
    } finally {
      setIsSyncingDrive(false);
    }
  };

  const handleDownloadSnapshot = () => {
    const payload = buildMasterCloudSnapshot(teamMembers, adminUsers);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `SMES_Master_Cloud_Backup_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setStatusMessage('Master JSON archive downloaded.');
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-slate-950/65 backdrop-blur-sm animate-fade-in"
      onClick={onClose}
    >
      <div
        className="bg-white w-full max-w-md rounded-t-3xl sm:rounded-3xl shadow-2xl max-h-[92vh] flex flex-col overflow-hidden animate-slide-up"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-gradient-to-br from-slate-900 via-brand-900 to-indigo-950 text-white p-5 shrink-0">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-bold text-sky-300 uppercase tracking-wider">
                <Cloud size={14} />
                <span>Master Cloud Space</span>
              </div>
              <h2 className="text-base font-extrabold text-white mt-1 truncate">
                {MASTER_CLOUD_EMAIL}
              </h2>
              <p className="text-[11px] text-slate-300 mt-0.5">
                {isMasterSignedIn
                  ? 'Signed in as Master Cloud Admin · Live Firestore sync active'
                  : isCloudSynced
                  ? `Synced via ${firebaseEmail || 'Google'} · Shared workspace live`
                  : 'Connect Google to sync all team logins, saves & updates'}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors shrink-0"
              aria-label="Close"
            >
              <X size={18} />
            </button>
          </div>

          {!isMasterSignedIn && (
            <button
              type="button"
              onClick={onSwitchToMasterAccount}
              className="mt-3 w-full min-h-[42px] px-3 py-2 rounded-xl bg-white text-slate-900 hover:bg-sky-50 font-bold text-xs flex items-center justify-center gap-2 shadow-sm transition-colors"
            >
              <LogIn size={14} className="text-brand-600 shrink-0" />
              <span className="truncate">Sign in as {MASTER_CLOUD_EMAIL}</span>
            </button>
          )}
        </div>

        {/* Navigation Tabs */}
        <div className="px-4 pt-3 pb-2 border-b border-slate-200 bg-slate-50 shrink-0 space-y-2.5">
          <div className="grid grid-cols-3 gap-1 p-1 bg-slate-200/70 rounded-xl">
            <button
              type="button"
              onClick={() => setActiveTab('USERS')}
              className={`min-h-[38px] px-2 py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1 transition-all whitespace-nowrap ${
                activeTab === 'USERS'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users size={13} /> Logins ({mergedUsersList.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('AUDIT')}
              className={`min-h-[38px] px-2 py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1 transition-all whitespace-nowrap ${
                activeTab === 'AUDIT'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileText size={13} /> Updates ({customerAuditLogs.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('DRIVE')}
              className={`min-h-[38px] px-2 py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1 transition-all whitespace-nowrap ${
                activeTab === 'DRIVE'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Cloud size={13} /> Drive Sync
            </button>
          </div>

          {activeTab !== 'DRIVE' && (
            <div className="relative">
              <Search size={15} className="absolute left-3 top-3 text-slate-400" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search user name, customer, phone or details..."
                className="w-full min-h-[40px] pl-9 pr-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs text-slate-900 outline-none focus:border-brand-500"
              />
            </div>
          )}
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {errorMessage && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
              <AlertTriangle size={15} className="shrink-0 mt-0.5 text-rose-600" />
              <span>{errorMessage}</span>
            </div>
          )}

          {statusMessage && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-start gap-2">
              <CheckCircle size={15} className="shrink-0 mt-0.5 text-emerald-600" />
              <span>{statusMessage}</span>
            </div>
          )}

          {/* TAB 1: LOGINS & USERS */}
          {activeTab === 'USERS' && (
            <div className="space-y-4">
              <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-900 flex items-start gap-2">
                <ShieldCheck size={15} className="shrink-0 mt-0.5 text-sky-700" />
                <span>
                  Every app user sign-in, contact identifier, and timestamp is audited. For security, raw passwords are never saved in plain text.
                </span>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-xs font-bold text-slate-600 uppercase tracking-wider">
                    App Users ({mergedUsersList.length})
                  </h3>
                  {loadingAdminUsers && (
                    <span className="text-[11px] text-brand-600 font-medium">Loading directory...</span>
                  )}
                </div>
                <div className="space-y-2">
                  {mergedUsersList.map((member) => {
                    const lastSeen = member.lastLoginAt || member.lastActiveAt;
                    const formatted = lastSeen ? formatLocalDateTimeParts(lastSeen) : null;
                    return (
                      <div
                        key={member.uid}
                        className="p-3 rounded-xl bg-white border border-slate-200 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-sm font-bold text-slate-900 truncate">
                              {member.name}
                            </span>
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                              {member.loginMethod || 'GOOGLE'}
                            </span>
                          </div>
                          {member.contact && (
                            <p className="text-xs text-slate-500 truncate mt-0.5">{member.contact}</p>
                          )}
                        </div>
                        {formatted && (
                          <div className="text-right shrink-0 tabular-nums">
                            <span className="text-[11px] font-semibold text-slate-700 block">
                              {formatted.date}
                            </span>
                            <span className="text-[10px] text-slate-400 block">
                              {formatted.time}
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              <div>
                <h3 className="text-xs font-bold text-slate-600 uppercase tracking-wider mb-2">
                  Sign-In & Profile Audit ({loginLogs.length})
                </h3>
                {loginLogs.length === 0 ? (
                  <p className="text-xs text-slate-400 text-center py-6 bg-slate-50 rounded-xl border border-slate-200">
                    No login or profile events recorded yet.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {loginLogs.slice(0, 60).map((log) => {
                      const dt = formatLocalDateTimeParts(log.timestamp);
                      return (
                        <div
                          key={log.id}
                          className="p-3 rounded-xl bg-white border border-slate-200 space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5 truncate">
                              {log.type === 'LOGIN' ? (
                                <LogIn size={13} className="text-sky-600 shrink-0" />
                              ) : (
                                <Edit3 size={13} className="text-cyan-600 shrink-0" />
                              )}
                              {log.userName}
                            </span>
                            <span className="text-[10px] text-slate-500 font-mono tabular-nums shrink-0">
                              {dt.date} · {dt.time}
                            </span>
                          </div>
                          <p className="text-xs text-slate-600 break-words">{log.details}</p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: CUSTOMER SAVES & UPDATES AUDIT */}
          {activeTab === 'AUDIT' && (
            <div className="space-y-2">
              {customerAuditLogs.length === 0 ? (
                <p className="text-xs text-slate-400 text-center py-10 bg-slate-50 rounded-xl border border-slate-200">
                  No customer profile saves or updates recorded yet.
                </p>
              ) : (
                customerAuditLogs.slice(0, 120).map((log) => {
                  const dt = formatLocalDateTimeParts(log.timestamp);
                  return (
                    <div
                      key={log.id}
                      className="p-3 rounded-xl bg-white border border-slate-200 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-brand-50 text-brand-700 border border-brand-200 shrink-0">
                            {log.type}
                          </span>
                          <span className="text-xs font-bold text-slate-900 truncate">
                            {log.customerName || log.sheetName || 'SMES Record'}
                          </span>
                        </div>
                        <span className="text-[10px] text-slate-500 font-mono tabular-nums shrink-0 flex items-center gap-1">
                          <Clock size={10} /> {dt.date} · {dt.time}
                        </span>
                      </div>
                      <p className="text-xs text-slate-700 break-words">{log.details}</p>
                      <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1 border-t border-slate-100">
                        <span>Handled by: <strong className="text-slate-700">{log.userName}</strong></span>
                        {log.customerPhone && (
                          <span className="font-mono">{log.customerPhone}</span>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* TAB 3: GOOGLE DRIVE CLOUD SYNC */}
          {activeTab === 'DRIVE' && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Google Drive Cloud Space
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Target account: <strong className="text-slate-700">{MASTER_CLOUD_EMAIL}</strong>
                    </p>
                  </div>
                  <span
                    className={`text-[11px] font-bold px-2.5 py-1 rounded-full ${
                      driveState.hasToken
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {driveState.hasToken ? 'Drive Ready' : 'Not Connected'}
                  </span>
                </div>

                {driveState.accountEmail && (
                  <p className="text-xs text-slate-600">
                    Authorized Drive Account: <strong>{driveState.accountEmail}</strong>
                  </p>
                )}

                {snapshotPreview && (
                  <div className="grid grid-cols-4 gap-2 pt-2 border-t border-slate-200 text-center tabular-nums">
                    <div>
                      <span className="text-[10px] text-slate-500 block">Users</span>
                      <span className="text-sm font-bold text-slate-900">
                        {snapshotPreview.summary.totalTeamMembers}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 block">Sheets</span>
                      <span className="text-sm font-bold text-slate-900">
                        {snapshotPreview.summary.totalSheets}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 block">Customers</span>
                      <span className="text-sm font-bold text-slate-900">
                        {snapshotPreview.summary.totalCustomers}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 block">Audit Logs</span>
                      <span className="text-sm font-bold text-slate-900">
                        {snapshotPreview.summary.totalAuditLogs}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {/* Official Google Sign-In / Drive Connect Button */}
              {!driveState.hasToken ? (
                <button
                  type="button"
                  onClick={handleConnectDrive}
                  disabled={isConnectingDrive}
                  className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 font-semibold text-sm flex items-center justify-center gap-3 shadow-xs transition-all disabled:opacity-60"
                >
                  {isConnectingDrive ? (
                    <>
                      <RefreshCw size={17} className="animate-spin text-brand-600" />
                      <span>Connecting Google Drive...</span>
                    </>
                  ) : (
                    <>
                      <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
                        <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                        <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                        <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                        <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                      </svg>
                      <span>Sign in with Google to Enable Drive Sync</span>
                    </>
                  )}
                </button>
              ) : !isConfirmingDriveSync ? (
                <button
                  type="button"
                  onClick={() => setIsConfirmingDriveSync(true)}
                  className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white font-bold text-sm flex items-center justify-center gap-2 shadow-sm transition-all"
                >
                  <Cloud size={17} />
                  <span>Sync Master Backup to Google Drive</span>
                </button>
              ) : null}

              {/* Mandatory Confirmation Dialog Before Writing to Google Drive */}
              {isConfirmingDriveSync && snapshotPreview && (
                <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 space-y-3">
                  <h4 className="text-sm font-bold text-amber-950">
                    Confirm Google Drive File Update
                  </h4>
                  <p className="text-xs text-amber-900 leading-relaxed">
                    Create or update <strong>SMES_Master_Cloud_Backup.json</strong> inside folder{' '}
                    <strong>SMES Cloud Space (smes.olagadam@gmail.com)</strong> on{' '}
                    <strong>{driveState.accountEmail || MASTER_CLOUD_EMAIL}</strong> with{' '}
                    {snapshotPreview.summary.totalTeamMembers} user records,{' '}
                    {snapshotPreview.summary.totalCustomers} customer profiles, and{' '}
                    {snapshotPreview.summary.totalAuditLogs} timestamped audit logs?
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setIsConfirmingDriveSync(false)}
                      disabled={isSyncingDrive}
                      className="flex-1 min-h-[42px] py-2 rounded-xl bg-white border border-amber-300 text-amber-900 text-xs font-bold hover:bg-amber-100"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmDriveUpload}
                      disabled={isSyncingDrive}
                      className="flex-[2] min-h-[42px] py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5"
                    >
                      {isSyncingDrive ? (
                        <>
                          <RefreshCw size={14} className="animate-spin" />
                          <span>Syncing to Drive...</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle size={14} />
                          <span>Confirm & Sync Now</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              )}

              {driveResult && (
                <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-emerald-900">{driveResult.fileName}</span>
                    <span className="text-emerald-700 font-mono">
                      {formatLocalDateTimeParts(driveResult.syncedAt).full}
                    </span>
                  </div>
                  <a
                    href={driveResult.webViewLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 font-bold text-brand-700 hover:underline"
                  >
                    <ExternalLink size={13} /> Open in Google Drive
                  </a>
                </div>
              )}

              <button
                type="button"
                onClick={handleDownloadSnapshot}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 font-bold text-xs flex items-center justify-center gap-2 transition-colors"
              >
                <Download size={15} /> Download Master Cloud Archive (.json)
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
