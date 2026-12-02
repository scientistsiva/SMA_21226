import { User } from '../types';
import { auth } from '../firebaseConfig';
import { 
  signInWithPopup, 
  GoogleAuthProvider, 
  RecaptchaVerifier, 
  signInWithPhoneNumber, 
  ConfirmationResult,
  signOut,
  User as FirebaseUser
} from 'firebase/auth';
import { clearDriveAccessToken } from './googleDriveSyncService';

export const isFirebaseUserVerified = (fbUser: FirebaseUser | null): boolean => {
  if (!fbUser) return false;
  if (fbUser.emailVerified) return true;
  const hasPhoneProvider = fbUser.providerData?.some((p) => p.providerId === 'phone');
  return Boolean(fbUser.phoneNumber && hasPhoneProvider);
};

const USER_KEY = 'SMA_CURRENT_USER';
const USERS_DB_KEY = 'SMA_USERS_DB'; 

// Fix TS error for window property
declare global {
  interface Window {
    recaptchaVerifier: RecaptchaVerifier;
  }
}

// --- Helper for Mock DB (We still keep local user metadata for this simple demo) ---
// In a full implementation, this metadata would be stored in Firestore 'users' collection
const getUsersDb = (): Record<string, User> => {
  try {
    const json = localStorage.getItem(USERS_DB_KEY);
    return json ? JSON.parse(json) : {};
  } catch {
    return {};
  }
};

const saveUserToDb = (user: User) => {
  const db = getUsersDb();
  // Use ID as key for robustness, or phone if available
  const key = user.id;
  db[key] = user;
  localStorage.setItem(USERS_DB_KEY, JSON.stringify(db));
};

export const getAllUsers = (): User[] => {
  const db = getUsersDb();
  return Object.values(db);
};

export const normalizePhoneDigits = (phone?: string | null): string => {
  if (!phone) return '';
  const digits = String(phone).replace(/\D/g, '');
  if (digits.length >= 10) return digits.slice(-10);
  return digits;
};

const fnv1a32 = (input: string, seed: number): string => {
  let h = seed >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
};

/**
 * Deterministic, PII-free identifier derived from normalized Name + Mobile Number.
 * Matching Name + Mobile Number on any device generates the exact same 32-char hex key.
 */
export const computeActorKey = (name?: string | null, phone?: string | null): string => {
  const cleanName = (name || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const cleanPhone = normalizePhoneDigits(phone);
  if (!cleanName || cleanPhone.length < 6) return '';
  const canonical = `${cleanName}|${cleanPhone}`;
  return (
    fnv1a32(canonical, 0x811c9dc5) +
    fnv1a32(`s2:${canonical}`, 0x9e3779b1) +
    fnv1a32(`s3:${canonical}`, 0x85ebca6b) +
    fnv1a32(`s4:${canonical}`, 0xc2b2ae35)
  );
};

export const isActivityByUser = (
  log: { userId?: string; userName?: string; actorKey?: string },
  currentUser: User | null
): boolean => {
  if (!currentUser) return false;
  const currentActorKey = computeActorKey(currentUser.name, currentUser.emailOrPhone);
  if (currentActorKey && log.actorKey) {
    return log.actorKey === currentActorKey;
  }
  if (log.userId && currentUser.id && log.userId === currentUser.id) return true;
  if (
    log.userName &&
    currentUser.name &&
    log.userName.trim().toLowerCase() === currentUser.name.trim().toLowerCase()
  ) {
    return true;
  }
  return false;
};

export const isCustomerByUser = (
  customer: {
    createdByUid?: string;
    createdByName?: string;
    createdByKey?: string;
    updatedByUid?: string;
    updatedByName?: string;
    updatedByKey?: string;
    activityLogs?: { userId?: string; userName?: string; actorKey?: string }[];
  },
  currentUser: User | null
): boolean => {
  if (!currentUser) return false;
  const currentActorKey = computeActorKey(currentUser.name, currentUser.emailOrPhone);
  const cleanCurrentName = (currentUser.name || '').trim().toLowerCase();

  if (currentActorKey) {
    if (customer.createdByKey === currentActorKey || customer.updatedByKey === currentActorKey) {
      return true;
    }
  }
  if (
    (customer.createdByUid && customer.createdByUid === currentUser.id) ||
    (customer.updatedByUid && customer.updatedByUid === currentUser.id)
  ) {
    return true;
  }
  if (cleanCurrentName) {
    const cName = (customer.createdByName || '').trim().toLowerCase();
    const uName = (customer.updatedByName || '').trim().toLowerCase();
    if ((!currentActorKey || !customer.createdByKey) && cName === cleanCurrentName) return true;
    if ((!currentActorKey || !customer.updatedByKey) && uName === cleanCurrentName) return true;
  }
  if (customer.activityLogs && customer.activityLogs.some((l) => isActivityByUser(l, currentUser))) {
    return true;
  }
  return false;
};

export const getCurrentUser = (): User | null => {
  const stored = localStorage.getItem(USER_KEY);
  return stored ? JSON.parse(stored) : null;
};

export const updateUserProfile = (updatedData: {
  name?: string;
  emailOrPhone?: string;
  avatar?: string;
  position?: string;
}): User | null => {
  const currentUser = getCurrentUser();
  if (!currentUser) return null;

  const updatedUser: User = {
    ...currentUser,
    name: updatedData.name !== undefined && updatedData.name.trim().length > 0 ? updatedData.name.trim() : currentUser.name,
    emailOrPhone: updatedData.emailOrPhone !== undefined ? updatedData.emailOrPhone.trim() : currentUser.emailOrPhone,
    avatar: updatedData.avatar !== undefined ? updatedData.avatar : currentUser.avatar,
    position: updatedData.position !== undefined ? updatedData.position : currentUser.position,
  };

  saveUserToDb(updatedUser);
  localStorage.setItem(USER_KEY, JSON.stringify(updatedUser));
  return updatedUser;
};

export const logoutUser = async () => {
  try {
    clearDriveAccessToken();
    await signOut(auth);
    localStorage.removeItem(USER_KEY);
  } catch (error) {
    console.error("Logout failed", error);
  }
};

export const loginWithOtpAndProfile = (name: string, phone: string, avatar?: string, position = 'Staff'): User => {
  const cleanPhone = normalizePhoneDigits(phone);
  const displayName = name.trim() || 'Staff User';
  const appUser: User = {
    id: `user_${cleanPhone || Date.now()}`,
    name: displayName,
    emailOrPhone: phone,
    type: 'MOBILE',
    position: position,
    avatar: avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=0ea5e9&color=fff`
  };
  saveUserToDb(appUser);
  localStorage.setItem(USER_KEY, JSON.stringify(appUser));
  return appUser;
};

export const loginWithName = (name: string): User => {
  const appUser: User = {
    id: `user_${Date.now()}`,
    name: name,
    emailOrPhone: 'simple_login',
    type: 'MOBILE',
    position: 'Staff',
    avatar: `https://ui-avatars.com/api/?name=${encodeURIComponent(name)}&background=0ea5e9&color=fff`
  };
  saveUserToDb(appUser);
  localStorage.setItem(USER_KEY, JSON.stringify(appUser));
  return appUser;
};

// --- Google Login (Real) ---
export const loginWithGoogle = async (
  overrideProfile?: {
    name?: string;
    phone?: string;
    avatar?: string;
    position?: string;
  },
  options?: {
    loginHint?: string;
  }
): Promise<User | null> => {
  try {
    const provider = new GoogleAuthProvider();
    const customParams: Record<string, string> = { prompt: 'select_account' };
    if (options?.loginHint) {
      customParams.login_hint = options.loginHint;
    }
    provider.setCustomParameters(customParams);
    const result = await signInWithPopup(auth, provider);
    const user = result.user;
    const existingLocal = getCurrentUser();

    const preferredName =
      overrideProfile?.name?.trim() ||
      (existingLocal?.type === 'MOBILE' ? existingLocal.name?.trim() : '') ||
      user.displayName ||
      user.email?.split('@')[0] ||
      'SMES User';

    const preferredPhoneOrEmail =
      overrideProfile?.phone?.trim() ||
      (existingLocal?.type === 'MOBILE' && existingLocal.emailOrPhone ? existingLocal.emailOrPhone.trim() : '') ||
      user.email ||
      '';

    const preferredAvatar =
      overrideProfile?.avatar ||
      (existingLocal?.type === 'MOBILE' && existingLocal.avatar ? existingLocal.avatar : undefined) ||
      user.photoURL ||
      undefined;

    const appUser: User = {
      id: user.uid,
      name: preferredName,
      emailOrPhone: preferredPhoneOrEmail,
      avatar: preferredAvatar,
      type: 'GOOGLE',
      position: overrideProfile?.position || existingLocal?.position || 'SMES Team'
    };

    saveUserToDb(appUser);
    localStorage.setItem(USER_KEY, JSON.stringify(appUser));
    return appUser;
  } catch (error) {
    console.error("Google Auth Error:", error);
    throw error;
  }
};

// --- Mobile OTP Flow (Real Active Firebase SMS OTP) ---

export const clearRecaptcha = () => {
  if (window.recaptchaVerifier) {
    try {
      window.recaptchaVerifier.clear();
    } catch {}
    // @ts-ignore
    window.recaptchaVerifier = null;
  }
};

export const setupRecaptcha = async (phoneNumber: string): Promise<ConfirmationResult> => {
  clearRecaptcha();

  const container = document.getElementById('recaptcha-container');
  if (!container) {
    throw new Error('OTP verification container is unavailable. Please reload the page.');
  }

  window.recaptchaVerifier = new RecaptchaVerifier(auth, 'recaptcha-container', {
    size: 'invisible',
    callback: () => {
      // reCAPTCHA solved
    },
    'expired-callback': () => {
      clearRecaptcha();
    }
  });

  const appVerifier = window.recaptchaVerifier;
  try {
    await appVerifier.render();
    const confirmationResult = await signInWithPhoneNumber(auth, phoneNumber, appVerifier);
    return confirmationResult;
  } catch (error) {
    console.error("Firebase Phone Auth SMS Error:", error);
    clearRecaptcha();
    throw error;
  }
};

export const verifyFirebaseOtp = async (
  confirmationResult: ConfirmationResult,
  otp: string,
  name?: string,
  position?: string,
  avatar?: string
): Promise<User | null> => {
  try {
    const result = await confirmationResult.confirm(otp);
    const fbUser = result.user;

    const cleanPhone = fbUser.phoneNumber?.replace(/\D/g, '') || '';
    const db = getUsersDb();
    const existingUser = db[fbUser.uid] || db[cleanPhone];

    const displayName = name && name.trim().length > 0
      ? name.trim()
      : (existingUser ? existingUser.name : `Staff ${cleanPhone.slice(-4)}`);

    const appUser: User = {
      id: fbUser.uid,
      name: displayName,
      emailOrPhone: fbUser.phoneNumber || existingUser?.emailOrPhone || '',
      type: 'MOBILE',
      position: position || existingUser?.position || 'Staff',
      avatar:
        avatar ||
        existingUser?.avatar ||
        `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=10b981&color=fff`
    };

    saveUserToDb(appUser);
    localStorage.setItem(USER_KEY, JSON.stringify(appUser));
    return appUser;
  } catch (error) {
    console.error("OTP Verification Error:", error);
    throw error;
  }
};

// Legacy stub needed for type compatibility if any other file imports it directly,
// but UI now uses setupRecaptcha directly
export const sendOtp = async (phoneNumber: string): Promise<string> => {
   throw new Error("Use setupRecaptcha instead for Firebase");
};

// Kept for signature compatibility but essentially aliases verifyFirebaseOtp logic
export const verifyOtp = async (phoneNumber: string, otp: string, name?: string): Promise<User | null> => {
   throw new Error("Use verifyFirebaseOtp instead for Firebase");
};

export const registerUser = async (): Promise<User | null> => {
   throw new Error("Use verifyFirebaseOtp instead for Firebase");
};