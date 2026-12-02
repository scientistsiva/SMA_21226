import React, { Component, ErrorInfo, ReactNode, useState, useEffect, useRef, useCallback } from 'react';
import { onAuthStateChanged, User as FirebaseUser } from 'firebase/auth';
import { auth } from './firebaseConfig';
import { Dashboard } from './components/Dashboard';
import { CustomerDetail } from './components/CustomerDetail';
import { ImportWizard } from './components/ImportWizard';
import { SheetManager } from './components/SheetManager';
import { SettingsModal } from './components/SettingsModal';
import { LoginScreen } from './components/LoginScreen';
import { WorkHistory } from './components/WorkHistory';
import { SmartStatistics, StatsTab } from './components/SmartStatistics';
import { PaymentUpdatesModal } from './components/PaymentUpdatesModal';
import { LastDateView } from './components/LastDateView';
import { CustomerYearDocumentsView } from './components/CustomerYearDocumentsView';
import { ActivityLog, Customer, ViewState, Language, SheetMetadata, AppSettings, User, TeamMember } from './types';
import {
  getSheetList,
  loadSheetData,
  createNewSheet,
  saveSheetData,
  deleteSheet,
  addGlobalActivityLog,
  replaceLocalWorkspaceSnapshot
} from './services/storageService';
import { getCurrentUser, loginWithGoogle, logoutUser, computeActorKey, isFirebaseUserVerified } from './services/authService';
import { CloudSpaceModal } from './components/CloudSpaceModal';
import {
  ensureTeamMembership,
  syncLocalDataToCloudOnce,
  subscribeToSharedWorkspace,
  saveCloudSheetAndCustomers,
  saveCloudCustomer,
  saveCloudActivityLogIfMissing,
  deleteCloudCustomer,
  deleteCloudSheet,
  MASTER_CLOUD_EMAIL
} from './services/firestoreSyncService';
import { clearDriveAccessToken, formatLocalDateTimeParts } from './services/googleDriveSyncService';
import { translateCustomersToTamil } from './services/geminiService';
import { TRANSLATIONS } from './constants/translations';
import { AlertTriangle, X } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class ErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error?.message || 'Unexpected application error' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('App ErrorBoundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center p-6">
          <div className="max-w-sm w-full bg-slate-900 border border-slate-800 rounded-2xl p-6 text-center space-y-4 shadow-2xl">
            <div className="w-12 h-12 rounded-full bg-rose-500/20 text-rose-400 flex items-center justify-center mx-auto">
              <AlertTriangle size={24} />
            </div>
            <h2 className="text-lg font-bold">Something went wrong</h2>
            <p className="text-xs text-slate-400 break-words">
              Please reload the app to reconnect live team sync.
            </p>
            <button
              onClick={() => window.location.reload()}
              className="w-full py-3 bg-brand-600 hover:bg-brand-500 text-white font-bold rounded-xl text-sm transition-colors"
            >
              Reload App
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const AppContent: React.FC = () => {
  // Auth State
  const [user, setUser] = useState<User | null>(null);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);
  const [isCloudConnecting, setIsCloudConnecting] = useState(false);
  const [cloudError, setCloudError] = useState<string | null>(null);

  // Global State
  const [view, setView] = useState<ViewState | 'SETTINGS'>('LOGIN');
  const [language, setLanguage] = useState<Language>('en');
  const [isTranslating, setIsTranslating] = useState(false);
  const [translationProgress, setTranslationProgress] = useState(0);
  const [backgroundProcess, setBackgroundProcess] = useState<string | null>(null);
  const [analyticsTab, setAnalyticsTab] = useState<StatsTab>('CALLS');
  const [isPaymentUpdatesOpen, setIsPaymentUpdatesOpen] = useState(false);
  const [isCloudSpaceOpen, setIsCloudSpaceOpen] = useState(false);

  // Settings State (Defaults: INR, ₹ sign, 1:1 rate)
  const [settings, setSettings] = useState<AppSettings>({
    currencyCode: 'INR',
    currencySymbol: '₹',
    conversionRate: 1
  });

  // Sheet Management State
  const [sheets, setSheets] = useState<SheetMetadata[]>([]);
  const [activeSheetId, setActiveSheetId] = useState<string | null>(null);

  // Active Data State
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);

  // Cloud Snapshot Refs so concurrent Firestore listeners merge cleanly
  const cloudSheetsRef = useRef<SheetMetadata[]>([]);
  const cloudCustomersBySheetRef = useRef<Record<string, Customer[]>>({});
  const cloudLogsRef = useRef<(ActivityLog & { customerId?: string; sheetId?: string })[]>([]);
  const activeSheetIdRef = useRef<string | null>(null);
  const selectedCustomerRef = useRef<Customer | null>(null);
  const userRef = useRef<User | null>(null);

  useEffect(() => { activeSheetIdRef.current = activeSheetId; }, [activeSheetId]);
  useEffect(() => { selectedCustomerRef.current = selectedCustomer; }, [selectedCustomer]);
  useEffect(() => { userRef.current = user; }, [user]);

  const isCloudSynced = isFirebaseUserVerified(firebaseUser);

  // Load Translations
  const t = TRANSLATIONS[language];

  const applyCloudSnapshot = useCallback(() => {
    const latestSheets = cloudSheetsRef.current;
    const rawBySheet = cloudCustomersBySheetRef.current;
    const latestLogs = cloudLogsRef.current;

    // Index logs by customerId and fallback customerName
    const logsByCustomerId = new Map<string, ActivityLog[]>();
    const logsByCustomerName = new Map<string, ActivityLog[]>();

    latestLogs.forEach((log) => {
      if (log.customerId) {
        const arr = logsByCustomerId.get(log.customerId) || [];
        arr.push(log);
        logsByCustomerId.set(log.customerId, arr);
      } else if (log.customerName) {
        const key = log.customerName.trim().toLowerCase();
        const arr = logsByCustomerName.get(key) || [];
        arr.push(log);
        logsByCustomerName.set(key, arr);
      }
    });

    const mergedBySheet: Record<string, Customer[]> = {};

    latestSheets.forEach((sheet) => {
      const sheetCustomers = rawBySheet[sheet.id] || [];
      const existingLocal = loadSheetData(sheet.id);
      const localAudioByLogId = new Map<string, string>();
      existingLocal.forEach((lc) => {
        (lc.activityLogs || []).forEach((ll) => {
          if (ll.id && ll.audioUrl) localAudioByLogId.set(ll.id, ll.audioUrl);
        });
      });

      mergedBySheet[sheet.id] = sheetCustomers.map((c) => {
        const directLogs = logsByCustomerId.get(c.id) || [];
        const fallbackLogs = (c.name ? logsByCustomerName.get(c.name.trim().toLowerCase()) || [] : []).filter(
          (l) => !c.phone || !l.customerPhone || l.customerPhone === c.phone
        );
        const combinedMap = new Map<string, ActivityLog>();
        [...directLogs, ...fallbackLogs].forEach((l) => {
          const cachedAudio = localAudioByLogId.get(l.id);
          combinedMap.set(l.id, cachedAudio ? { ...l, audioUrl: cachedAudio } : l);
        });
        const sortedLogs = Array.from(combinedMap.values()).sort(
          (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
        );
        return {
          ...c,
          activityLogs: sortedLogs
        };
      });
    });

    // Include any orphaned sheet customers just in case sheet metadata arrives a tick later
    Object.keys(rawBySheet).forEach((sid) => {
      if (!mergedBySheet[sid]) {
        mergedBySheet[sid] = (rawBySheet[sid] || []).map((c) => ({
          ...c,
          activityLogs: logsByCustomerId.get(c.id) || []
        }));
      }
    });

    replaceLocalWorkspaceSnapshot(latestSheets, mergedBySheet, latestLogs);
    setSheets(latestSheets);

    let nextSheetId = activeSheetIdRef.current;
    if (!nextSheetId || !latestSheets.some((s) => s.id === nextSheetId)) {
      nextSheetId = latestSheets.length > 0 ? latestSheets[0].id : null;
      if (nextSheetId !== activeSheetIdRef.current) {
        activeSheetIdRef.current = nextSheetId;
        setActiveSheetId(nextSheetId);
      }
    }

    const activeCustomers = nextSheetId ? (mergedBySheet[nextSheetId] || []) : [];
    setCustomers(activeCustomers);

    const openCust = selectedCustomerRef.current;
    if (openCust && openCust.id) {
      let updatedOpen = activeCustomers.find((c) => c.id === openCust.id);
      if (!updatedOpen) {
        for (const list of Object.values(mergedBySheet)) {
          const match = list.find((c) => c.id === openCust.id);
          if (match) {
            updatedOpen = match;
            break;
          }
        }
      }
      if (updatedOpen) {
        setSelectedCustomer(updatedOpen);
      }
    }
  }, []);

  const refreshData = useCallback(() => {
    const sheetList = getSheetList();
    setSheets(sheetList);

    if (sheetList.length > 0 && !activeSheetIdRef.current) {
      const firstSheet = sheetList[0];
      setActiveSheetId(firstSheet.id);
      setCustomers(loadSheetData(firstSheet.id));
    } else if (activeSheetIdRef.current) {
      if (sheetList.find((s) => s.id === activeSheetIdRef.current)) {
        setCustomers(loadSheetData(activeSheetIdRef.current));
      } else {
        setActiveSheetId(null);
        setCustomers([]);
      }
    } else {
      setCustomers([]);
    }
  }, []);

  // 1. Initial Load & Auth Check
  useEffect(() => {
    const loggedInUser = getCurrentUser();
    if (loggedInUser) {
      setUser(loggedInUser);
      window.history.replaceState({ view: 'DASHBOARD' }, '', '');
      setView('DASHBOARD');
      refreshData();
    } else {
      window.history.replaceState({ view: 'LOGIN' }, '', '');
      setView('LOGIN');
    }
  }, [refreshData]);

  // 2. Firebase Auth State + Live Shared Workspace Subscription
  useEffect(() => {
    let active = true;
    let unsubWorkspace: (() => void) | null = null;

    const unsubAuth = onAuthStateChanged(auth, async (fbUser) => {
      if (!active) return;

      if (unsubWorkspace) {
        unsubWorkspace();
        unsubWorkspace = null;
      }

      setFirebaseUser(fbUser);

      if (!isFirebaseUserVerified(fbUser)) {
        clearDriveAccessToken();
        setTeamMembers([]);
        return;
      }

      const verifiedFbUser = fbUser!;
      const stored = getCurrentUser();
      const isPhoneAuth = Boolean(verifiedFbUser.phoneNumber && !verifiedFbUser.email);
      const activeAppUser: User = stored || userRef.current || {
        id: verifiedFbUser.uid,
        name: verifiedFbUser.displayName || (isPhoneAuth ? verifiedFbUser.phoneNumber || 'SMES User' : verifiedFbUser.email?.split('@')[0] || 'SMES User'),
        emailOrPhone: verifiedFbUser.email || verifiedFbUser.phoneNumber || '',
        avatar: verifiedFbUser.photoURL || undefined,
        type: isPhoneAuth ? 'MOBILE' : 'GOOGLE',
        position: 'SMES Team'
      };

      if (!stored) {
        localStorage.setItem('SMA_CURRENT_USER', JSON.stringify(activeAppUser));
        setUser(activeAppUser);
        window.history.replaceState({ view: 'DASHBOARD' }, '', '');
        setView('DASHBOARD');
      }

      cloudSheetsRef.current = [];
      cloudCustomersBySheetRef.current = {};
      cloudLogsRef.current = [];
      setCloudError(null);

      const activeActorKey = computeActorKey(activeAppUser.name, activeAppUser.emailOrPhone);
      const loginAtIso = new Date().toISOString();

      try {
        await ensureTeamMembership(verifiedFbUser, activeAppUser, loginAtIso);
        if (!active) return;

        // Audit every verified sign-in once per browser session
        const loginDedupKey = `SMES_LOGIN_LOGGED_${verifiedFbUser.uid}_${activeActorKey || 'default'}`;
        if (!sessionStorage.getItem(loginDedupKey)) {
          sessionStorage.setItem(loginDedupKey, loginAtIso);
          const dtParts = formatLocalDateTimeParts(loginAtIso);
          const methodLabel = isPhoneAuth
            ? `Phone SMS OTP (${verifiedFbUser.phoneNumber})`
            : activeAppUser.type === 'MOBILE'
            ? `Mobile + Google Sync (${verifiedFbUser.email || activeAppUser.emailOrPhone || 'Verified'})`
            : `Google (${verifiedFbUser.email || activeAppUser.emailOrPhone || 'Verified'})`;
          const loginDetails = `Signed in via ${methodLabel} on ${dtParts.full}`;
          const loginLog = addGlobalActivityLog('LOGIN', loginDetails);
          if (loginLog) {
            saveCloudActivityLogIfMissing(loginLog, verifiedFbUser.uid, {
              actorKey: activeActorKey || undefined
            }).catch(console.error);
          }
        }

        await syncLocalDataToCloudOnce(verifiedFbUser.uid, activeAppUser.name, activeActorKey || undefined);
        if (!active) return;

        unsubWorkspace = subscribeToSharedWorkspace({
          onMembers: (members) => {
            if (active) setTeamMembers(members);
          },
          onSheets: (newSheets) => {
            if (!active) return;
            cloudSheetsRef.current = newSheets;
            applyCloudSnapshot();
          },
          onCustomers: (bySheet) => {
            if (!active) return;
            cloudCustomersBySheetRef.current = bySheet;
            applyCloudSnapshot();
          },
          onLogs: (logs) => {
            if (!active) return;
            cloudLogsRef.current = logs;
            applyCloudSnapshot();
          },
          onError: (err) => {
            if (!active) return;
            console.error('Firestore live sync error:', err);
            setCloudError('Live team sync error. Please check your connection or permissions.');
          }
        });
      } catch (err) {
        if (!active) return;
        console.error('Failed initializing shared SMES workspace:', err);
        setCloudError('Could not connect to shared team workspace.');
      }
    });

    return () => {
      active = false;
      unsubAuth();
      if (unsubWorkspace) unsubWorkspace();
    };
  }, [applyCloudSnapshot]);

  // --- NAVIGATION HANDLER (Back Button Support) ---
  useEffect(() => {
    const handlePopState = (event: PopStateEvent) => {
      if (event.state && event.state.view) {
        setView(event.state.view);

        if (event.state.view === 'DETAIL' && event.state.customerId) {
          const found = customers.find((c) => c.id === event.state.customerId);
          if (found) setSelectedCustomer(found);
        } else if (event.state.view === 'DASHBOARD') {
          setSelectedCustomer(null);
        }
      } else {
        if (user) setView('DASHBOARD');
        else setView('LOGIN');
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [user, customers]);

  const navigateTo = (newView: ViewState | 'SETTINGS', customerId?: string) => {
    window.history.pushState({ view: newView, customerId }, '', '');
    setView(newView);
  };

  const navigateBack = () => {
    window.history.back();
  };

  const handleLoginSuccess = (loggedInUser: User) => {
    setUser(loggedInUser);
    if (loggedInUser.type === 'MOBILE') {
      const dtParts = formatLocalDateTimeParts(new Date());
      addGlobalActivityLog(
        'LOGIN',
        `Signed in via Mobile OTP (${loggedInUser.emailOrPhone || 'No Phone'}) on ${dtParts.full}`
      );
    }
    window.history.replaceState({ view: 'DASHBOARD' }, '', '');
    setView('DASHBOARD');
    setActiveSheetId(null);
    refreshData();
  };

  const handleConnectCloudSync = async () => {
    setIsCloudConnecting(true);
    setCloudError(null);
    try {
      const googleUser = await loginWithGoogle();
      if (googleUser) {
        setUser(googleUser);
      }
    } catch (err: any) {
      const msg = err?.code === 'auth/popup-closed-by-user'
        ? 'Google sign-in was cancelled.'
        : 'Could not connect Google Team Sync. Please allow popups and try again.';
      setCloudError(msg);
    } finally {
      setIsCloudConnecting(false);
    }
  };

  const handleSwitchToMasterAccount = async () => {
    setIsCloudConnecting(true);
    setCloudError(null);
    try {
      const googleUser = await loginWithGoogle(undefined, { loginHint: MASTER_CLOUD_EMAIL });
      if (googleUser) {
        setUser(googleUser);
      }
    } catch (err: any) {
      const msg = err?.code === 'auth/popup-closed-by-user'
        ? 'Master account sign-in was cancelled.'
        : 'Could not sign in with smes.olagadam@gmail.com. Please try again.';
      setCloudError(msg);
    } finally {
      setIsCloudConnecting(false);
    }
  };

  const handleLogout = async () => {
    clearDriveAccessToken();
    await logoutUser();
    cloudSheetsRef.current = [];
    cloudCustomersBySheetRef.current = {};
    cloudLogsRef.current = [];
    setTeamMembers([]);
    setUser(null);
    setCustomers([]);
    setSheets([]);
    setActiveSheetId(null);
    setSelectedCustomer(null);
    window.history.replaceState({ view: 'LOGIN' }, '', '');
    setView('LOGIN');
  };

  const handleSelectSheet = (sheetId: string) => {
    setActiveSheetId(sheetId);
    setCustomers(loadSheetData(sheetId));
  };

  const handleDeleteSheet = (sheetId: string) => {
    const targetSheet = sheets.find((s) => s.id === sheetId);
    const sheetName = targetSheet?.name || 'Excel Sheet';
    const customerCount = targetSheet?.customerCount || 0;

    deleteSheet(sheetId);

    const log = addGlobalActivityLog(
      'SHEET_DELETE',
      `Deleted Excel Sheet: "${sheetName}" (${customerCount} customers)`,
      { sheetName }
    );

    const updatedSheets = sheets.filter((s) => s.id !== sheetId);
    setSheets(updatedSheets);

    if (activeSheetId === sheetId) {
      if (updatedSheets.length > 0) {
        handleSelectSheet(updatedSheets[0].id);
      } else {
        setActiveSheetId(null);
        setCustomers([]);
      }
    }

    if (isCloudSynced && firebaseUser) {
      deleteCloudSheet(sheetId).catch((err) => {
        console.error('Failed deleting cloud sheet:', err);
        setCloudError('Could not delete sheet from shared workspace.');
      });
      if (log) {
        saveCloudActivityLogIfMissing(log, firebaseUser.uid, { sheetId }).catch(console.error);
      }
    }
  };

  const handleImport = (newCustomers: Customer[], fileName: string) => {
    const duplicateName = sheets.find((s) => s.name.toLowerCase().trim() === fileName.toLowerCase().trim());
    if (duplicateName) {
      alert(`Import Failed: Duplicate Name\n\nA sheet named "${fileName}" already exists.\nPlease rename your file or delete the existing sheet before importing.`);
      return;
    }

    const newTotal = newCustomers.reduce((acc, c) => acc + (c.balance || 0), 0);
    const newCount = newCustomers.length;

    const duplicateContent = sheets.find(
      (s) => s.customerCount === newCount && Math.abs((s.totalBalance || 0) - newTotal) < 0.5
    );

    if (duplicateContent) {
      const msg = `Possible Duplicate Data Detected\n\nThis file appears to be identical to existing sheet "${duplicateContent.name}" (Same customer count: ${newCount}, Same balance).\n\nDo you still want to import it as a separate sheet?`;
      if (!confirm(msg)) {
        return;
      }
    }

    try {
      const actorUid = firebaseUser?.uid || user?.id;
      const actorName = user?.name || 'SMES User';
      const actorKey = computeActorKey(user?.name, user?.emailOrPhone) || undefined;
      const stampedCustomers = newCustomers.map((c) => ({
        ...c,
        createdByUid: c.createdByUid || actorUid,
        createdByName: c.createdByName || actorName,
        createdByKey: c.createdByKey || actorKey,
        updatedByUid: actorUid,
        updatedByName: actorName,
        updatedByKey: actorKey
      }));

      const newSheetId = createNewSheet(fileName, stampedCustomers);

      const importLog = addGlobalActivityLog(
        'SHEET_CREATE',
        `Imported Excel Sheet: "${fileName}" (${stampedCustomers.length} customers)`,
        { sheetName: fileName }
      );

      const updatedList = getSheetList();
      setSheets(updatedList);
      setActiveSheetId(newSheetId);
      setCustomers(stampedCustomers);

      if (isCloudSynced && firebaseUser) {
        const createdMeta = updatedList.find((s) => s.id === newSheetId) || {
          id: newSheetId,
          name: fileName,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          customerCount: stampedCustomers.length,
          totalBalance: newTotal,
          createdByName: actorName
        };
        saveCloudSheetAndCustomers(createdMeta, stampedCustomers, firebaseUser.uid, actorName, actorKey).catch((err) => {
          console.error('Failed syncing imported sheet:', err);
          setCloudError('Sheet saved locally, but cloud team sync failed.');
        });
        if (importLog) {
          saveCloudActivityLogIfMissing(importLog, firebaseUser.uid, { sheetId: newSheetId, actorKey }).catch(console.error);
        }
      }

      navigateBack();
    } catch (e) {
      console.error(e);
      alert('Error importing data');
    }
  };

  const handleTranslateSheet = async () => {
    if (!activeSheetId || customers.length === 0) return;

    setIsTranslating(true);
    setTranslationProgress(0);

    try {
      const translatedData = await translateCustomersToTamil(customers, (p) => setTranslationProgress(p));
      const actorUid = firebaseUser?.uid || user?.id;
      const actorName = user?.name || 'SMES User';
      const actorKey = computeActorKey(user?.name, user?.emailOrPhone) || undefined;
      const stampedTranslated = translatedData.map((c) => ({
        ...c,
        createdByUid: c.createdByUid || actorUid,
        createdByName: c.createdByName || actorName,
        createdByKey: c.createdByKey || actorKey,
        updatedByUid: actorUid,
        updatedByName: actorName,
        updatedByKey: actorKey
      }));

      const activeSheet = sheets.find((s) => s.id === activeSheetId);
      const newSheetName = `${activeSheet?.name || 'Data'} (Tamil)`;
      const newSheetId = createNewSheet(newSheetName, stampedTranslated);

      const translateLog = addGlobalActivityLog(
        'SHEET_TRANSLATE',
        `Translated Sheet to Tamil: "${newSheetName}" (${stampedTranslated.length} customers)`,
        { sheetName: newSheetName }
      );

      const updatedList = getSheetList();
      setSheets(updatedList);
      setActiveSheetId(newSheetId);
      setCustomers(stampedTranslated);
      setLanguage('ta');

      if (isCloudSynced && firebaseUser) {
        const createdMeta = updatedList.find((s) => s.id === newSheetId) || {
          id: newSheetId,
          name: newSheetName,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          customerCount: stampedTranslated.length,
          totalBalance: stampedTranslated.reduce((s, c) => s + (c.balance || 0), 0),
          createdByName: actorName
        };
        saveCloudSheetAndCustomers(createdMeta, stampedTranslated, firebaseUser.uid, actorName, actorKey).catch(console.error);
        if (translateLog) {
          saveCloudActivityLogIfMissing(translateLog, firebaseUser.uid, { sheetId: newSheetId, actorKey }).catch(console.error);
        }
      }
    } catch (error) {
      console.error(error);
      alert(t.translationError);
    } finally {
      setIsTranslating(false);
      setTranslationProgress(0);
    }
  };

  const handleUpdateCustomer = (updated: Customer) => {
    const actorUid = firebaseUser?.uid || user?.id;
    const actorName = user?.name || 'SMES User';
    const actorKey = computeActorKey(user?.name, user?.emailOrPhone) || undefined;
    const nowMs = Date.now();
    const isBrandNew = !updated.id;

    // Ensure recent activity logs carry actorKey, and synthesize an audit entry if none was logged for this update
    const existingLogs = (updated.activityLogs || []).map((l) =>
      l.actorKey ? l : actorKey ? { ...l, actorKey } : l
    );
    const hasFreshLog = existingLogs.some((l) => {
      const t = new Date(l.timestamp).getTime();
      return Number.isFinite(t) && Math.abs(nowMs - t) < 4000;
    });

    let finalLogs = existingLogs;
    if (!hasFreshLog) {
      const fallbackDetails = isBrandNew
        ? `Created customer profile: ${updated.name || 'Unnamed'} (Bal: ${settings.currencySymbol}${updated.balance || 0})`
        : `Saved/Updated customer profile: ${updated.name || 'Unnamed'} (Bal: ${settings.currencySymbol}${updated.balance || 0})`;
      const fallbackType = isBrandNew ? 'CREATE' : 'UPDATE';
      const createdGlobal = addGlobalActivityLog(fallbackType, fallbackDetails, {
        customerName: updated.name,
        customerPhone: updated.phone
      });
      const fallbackLog: ActivityLog = createdGlobal || {
        id: crypto.randomUUID(),
        type: fallbackType,
        userId: actorUid || 'guest',
        userName: actorName,
        actorKey,
        timestamp: new Date(nowMs).toISOString(),
        details: fallbackDetails,
        customerName: updated.name,
        customerPhone: updated.phone
      };
      finalLogs = [fallbackLog, ...existingLogs];
    }

    const toSave: Customer = {
      ...updated,
      id: updated.id || crypto.randomUUID(),
      createdByUid: updated.createdByUid || actorUid,
      createdByName: updated.createdByName || actorName,
      createdByKey: updated.createdByKey || actorKey,
      updatedByUid: actorUid,
      updatedByName: actorName,
      updatedByKey: actorKey,
      activityLogs: finalLogs
    };

    if (!activeSheetId) {
      const newId = createNewSheet('Default List', [toSave]);
      const updatedList = getSheetList();
      setSheets(updatedList);
      setActiveSheetId(newId);
      setCustomers([toSave]);
      setSelectedCustomer(toSave);

      if (isCloudSynced && firebaseUser) {
        const createdMeta = updatedList.find((s) => s.id === newId) || null;
        saveCloudCustomer(createdMeta, toSave, [toSave], firebaseUser.uid, actorName, actorKey).catch((err) => {
          console.error('Failed saving new cloud customer:', err);
          setCloudError('Saved locally, but cloud team sync failed.');
        });
      }
      return;
    }

    let newCustomers: Customer[];
    if (customers.find((c) => c.id === toSave.id)) {
      newCustomers = customers.map((c) => (c.id === toSave.id ? toSave : c));
    } else {
      newCustomers = [toSave, ...customers];
    }

    setCustomers(newCustomers);
    saveSheetData(activeSheetId, newCustomers);
    const totalBalance = newCustomers.reduce((s, c) => s + (c.balance || 0), 0);
    setSheets((prev) =>
      prev.map((s) =>
        s.id === activeSheetId
          ? { ...s, customerCount: newCustomers.length, totalBalance, updatedAt: new Date().toISOString() }
          : s
      )
    );
    if (!selectedCustomer?.id || selectedCustomer.id === toSave.id) {
      setSelectedCustomer(toSave);
    }

    if (isCloudSynced && firebaseUser) {
      const targetSheet = sheets.find((s) => s.id === activeSheetId) || null;
      saveCloudCustomer(targetSheet, toSave, newCustomers, firebaseUser.uid, actorName, actorKey).catch((err) => {
        console.error('Failed saving cloud customer update:', err);
        setCloudError('Saved locally, but cloud team sync failed.');
      });
    }
  };

  const handleDeleteCustomer = (id: string) => {
    if (!activeSheetId) return;

    const targetCustomer = customers.find((c) => c.id === id);
    let deleteLog: ActivityLog | undefined;
    if (targetCustomer) {
      deleteLog = addGlobalActivityLog(
        'CUSTOMER_DELETE',
        `Deleted customer record: "${targetCustomer.name}" (${targetCustomer.phone || 'No phone'})`,
        { customerName: targetCustomer.name, customerPhone: targetCustomer.phone }
      );
    }

    const updated = customers.filter((c) => c.id !== id);
    setCustomers(updated);
    saveSheetData(activeSheetId, updated);
    const totalBalance = updated.reduce((s, c) => s + (c.balance || 0), 0);
    setSheets((prev) =>
      prev.map((s) =>
        s.id === activeSheetId
          ? { ...s, customerCount: updated.length, totalBalance, updatedAt: new Date().toISOString() }
          : s
      )
    );

    if (isCloudSynced && firebaseUser) {
      const targetSheet = sheets.find((s) => s.id === activeSheetId) || null;
      deleteCloudCustomer(targetSheet, id, updated).catch((err) => {
        console.error('Failed deleting cloud customer:', err);
        setCloudError('Could not delete customer from shared workspace.');
      });
      if (deleteLog) {
        saveCloudActivityLogIfMissing(deleteLog, firebaseUser.uid, {
          customerId: id,
          sheetId: activeSheetId
        }).catch(console.error);
      }
    }

    setSelectedCustomer(null);
    navigateBack();
  };

  const handleCustomerSelect = (c: Customer) => {
    setSelectedCustomer(c);
    navigateTo('DETAIL', c.id);
  };

  const handleAddNew = () => {
    const now = new Date();
    const localYmd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const newC: Customer = {
      id: '',
      sNo: String(customers.length + 1),
      name: '',
      phone: '',
      itemTaken: '',
      totalAmount: 0,
      balance: 0,
      date: localYmd,
      address: ''
    };
    setSelectedCustomer(newC);
    navigateTo('DETAIL');
  };

  const handleUserUpdated = (updatedUser: User) => {
    setUser(updatedUser);
    const actorKey = computeActorKey(updatedUser.name, updatedUser.emailOrPhone) || undefined;
    const dtParts = formatLocalDateTimeParts(new Date());
    const profileLog = addGlobalActivityLog(
      'PROFILE_UPDATE',
      `Updated user profile: Name=${updatedUser.name}, Contact=${updatedUser.emailOrPhone || '-'} on ${dtParts.full}`
    );
    if (isCloudSynced && firebaseUser) {
      ensureTeamMembership(firebaseUser, updatedUser).catch(console.error);
      if (profileLog) {
        saveCloudActivityLogIfMissing(profileLog, firebaseUser.uid, { actorKey }).catch(console.error);
      }
    }
  };

  return (
    <div className="max-w-md mx-auto bg-white min-h-screen shadow-2xl overflow-hidden relative">

      {cloudError && (
        <div className="bg-rose-600 text-white px-4 py-2.5 text-xs font-medium flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle size={14} className="shrink-0" />
            <span className="truncate">{cloudError}</span>
          </div>
          <button
            onClick={() => setCloudError(null)}
            className="p-1 hover:bg-white/20 rounded-md shrink-0"
            aria-label="Dismiss sync notice"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {backgroundProcess && (
        <div className="fixed bottom-4 right-4 left-4 z-[100] bg-gray-900 text-white p-3 rounded-lg shadow-xl flex items-center gap-3 animate-fade-in-up">
          <div className="animate-spin h-4 w-4 border-2 border-brand-500 border-t-transparent rounded-full"></div>
          <div className="text-xs font-medium flex-1">{backgroundProcess}</div>
        </div>
      )}

      {/* Settings Modal - Rendered globally */}
      <SettingsModal
        isOpen={view === 'SETTINGS'}
        onClose={() => navigateBack()}
        settings={settings}
        onSave={(newSettings) => setSettings(newSettings)}
        onOpenCloudSpace={() => setIsCloudSpaceOpen(true)}
        t={t}
      />

      {view === 'LOGIN' && (
        <LoginScreen onLoginSuccess={handleLoginSuccess} />
      )}

      {view === 'DASHBOARD' && user && (
        <Dashboard
          customers={customers}
          sheets={sheets}
          activeSheetId={activeSheetId}
          onSelectSheet={handleSelectSheet}
          onDeleteSheet={handleDeleteSheet}
          onSelectCustomer={handleCustomerSelect}
          onUpdateCustomer={handleUpdateCustomer}
          onImportClick={() => navigateTo('IMPORT')}
          onAddNew={handleAddNew}
          onOpenPaymentUpdates={() => setIsPaymentUpdatesOpen(true)}
          onOpenSheetManager={() => navigateTo('SHEET_MANAGER')}
          onOpenSettings={() => navigateTo('SETTINGS')}
          onOpenHistory={() => navigateTo('HISTORY')}
          onOpenAnalytics={() => { setAnalyticsTab('CALLS'); navigateTo('ANALYTICS'); }}
          onOpenTeamPerformance={() => { setAnalyticsTab('TEAM'); navigateTo('ANALYTICS'); }}
          onOpenLastDate={() => navigateTo('LAST_DATE')}
          onOpenYearDocuments={() => navigateTo('YEAR_DOCS')}
          onOpenCloudSpace={() => setIsCloudSpaceOpen(true)}
          onLogout={handleLogout}
          user={user}
          teamMembers={teamMembers}
          isCloudSynced={isCloudSynced}
          isCloudConnecting={isCloudConnecting}
          onConnectCloudSync={handleConnectCloudSync}
          isTranslating={isTranslating}
          translationProgress={translationProgress}
          language={language}
          setLanguage={setLanguage}
          settings={settings}
          t={t}
          onUserUpdated={handleUserUpdated}
        />
      )}

      {view === 'HISTORY' && (
        <WorkHistory
          customers={customers}
          onBack={() => navigateBack()}
          t={t}
        />
      )}

      {view === 'ANALYTICS' && (
        <SmartStatistics
          customers={customers}
          onBack={() => navigateBack()}
          settings={settings}
          t={t}
          initialTab={analyticsTab}
        />
      )}

      {view === 'LAST_DATE' && user && (
        <LastDateView
          customers={customers}
          onBack={() => navigateBack()}
          onSelectCustomer={handleCustomerSelect}
          onUpdateCustomer={handleUpdateCustomer}
          settings={settings}
          user={user}
        />
      )}

      {view === 'YEAR_DOCS' && user && (
        <CustomerYearDocumentsView
          onBack={() => navigateBack()}
          onSelectCustomer={(customer, sheetId) => {
            if (sheetId && sheetId !== activeSheetId) {
              handleSelectSheet(sheetId);
            }
            handleCustomerSelect(customer);
          }}
          onOpenSheet={(sheetId) => {
            handleSelectSheet(sheetId);
            navigateBack();
          }}
          activeSheetId={activeSheetId}
          settings={settings}
          language={language}
        />
      )}

      {view === 'SHEET_MANAGER' && (
        <SheetManager
          sheets={sheets}
          activeSheetId={activeSheetId}
          onSelectSheet={(id) => { handleSelectSheet(id); navigateBack(); }}
          onDeleteSheet={handleDeleteSheet}
          onClose={() => navigateBack()}
          onRefresh={refreshData}
          t={t}
        />
      )}

      {view === 'IMPORT' && (
        <div className="min-h-screen bg-gray-50 p-4 pt-10">
          <ImportWizard
            onImport={handleImport}
            onCancel={() => navigateBack()}
            t={t}
          />
        </div>
      )}

      {view === 'DETAIL' && selectedCustomer && user && (
        <CustomerDetail
          customer={selectedCustomer}
          onBack={() => navigateBack()}
          onUpdate={handleUpdateCustomer}
          onDelete={handleDeleteCustomer}
          language={language}
          settings={settings}
          user={user}
          t={t}
        />
      )}

      <PaymentUpdatesModal
        isOpen={isPaymentUpdatesOpen}
        onClose={() => setIsPaymentUpdatesOpen(false)}
        customers={customers}
        settings={settings}
        user={user}
        t={t}
      />

      <CloudSpaceModal
        isOpen={isCloudSpaceOpen}
        onClose={() => setIsCloudSpaceOpen(false)}
        user={user}
        firebaseEmail={firebaseUser?.email}
        isCloudSynced={isCloudSynced}
        teamMembers={teamMembers}
        onSwitchToMasterAccount={handleSwitchToMasterAccount}
      />
    </div>
  );
};

const App: React.FC = () => (
  <ErrorBoundary>
    <AppContent />
  </ErrorBoundary>
);

export default App;