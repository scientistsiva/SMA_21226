import { User } from '../types';
import { auth } from '../firebaseConfig';
import { 
  signInWithPopup, 
  GoogleAuthProvider, 
  RecaptchaVerifier, 
  signInWithPhoneNumber, 
  ConfirmationResult,
  signOut
} from 'firebase/auth';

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

export const getCurrentUser = (): User | null => {
  const stored = localStorage.getItem(USER_KEY);
  return stored ? JSON.parse(stored) : null;
};

export const updateUserProfile = (updatedData: { name?: string; avatar?: string; position?: string }): User | null => {
  const currentUser = getCurrentUser();
  if (!currentUser) return null;

  const updatedUser: User = {
    ...currentUser,
    name: updatedData.name !== undefined && updatedData.name.trim().length > 0 ? updatedData.name.trim() : currentUser.name,
    avatar: updatedData.avatar !== undefined ? updatedData.avatar : currentUser.avatar,
    position: updatedData.position !== undefined ? updatedData.position : currentUser.position,
  };

  saveUserToDb(updatedUser);
  localStorage.setItem(USER_KEY, JSON.stringify(updatedUser));
  return updatedUser;
};

export const logoutUser = async () => {
  try {
    await signOut(auth);
    localStorage.removeItem(USER_KEY);
  } catch (error) {
    console.error("Logout failed", error);
  }
};

export const loginWithOtpAndProfile = (name: string, phone: string, avatar?: string, position = 'Staff'): User => {
  const cleanPhone = phone.replace(/\D/g, '');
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
export const loginWithGoogle = async (): Promise<User | null> => {
  try {
    const provider = new GoogleAuthProvider();
    const result = await signInWithPopup(auth, provider);
    const user = result.user;

    const appUser: User = {
      id: user.uid,
      name: user.displayName || 'Google User',
      emailOrPhone: user.email || '',
      avatar: user.photoURL || undefined,
      type: 'GOOGLE',
      position: 'Staff'
    };

    localStorage.setItem(USER_KEY, JSON.stringify(appUser));
    return appUser;
  } catch (error) {
    console.error("Google Auth Error:", error);
    throw error;
  }
};

// --- Mobile OTP Flow (Real Firebase) ---

export const setupRecaptcha = async (phoneNumber: string) => {
  if (!window.recaptchaVerifier) {
    window.recaptchaVerifier = new RecaptchaVerifier(auth, 'recaptcha-container', {
      'size': 'invisible',
      'callback': () => {
        // reCAPTCHA solved, allow signInWithPhoneNumber.
      }
    });
  }
  
  const appVerifier = window.recaptchaVerifier;
  try {
    // Send the OTP
    const confirmationResult = await signInWithPhoneNumber(auth, phoneNumber, appVerifier);
    return confirmationResult; // We return this to the UI to handle the verification step
  } catch (error) {
    console.error("SMS Error:", error);
    // Reset recaptcha on error so user can try again
    if (window.recaptchaVerifier) {
        window.recaptchaVerifier.clear();
        // @ts-ignore
        window.recaptchaVerifier = null;
    }
    throw error;
  }
};

// This replaces the old verifyOtp
export const verifyFirebaseOtp = async (
  confirmationResult: ConfirmationResult, 
  otp: string, 
  name?: string,
  position?: string,
  avatar?: string
): Promise<User | null> => {
  try {
    const result = await confirmationResult.confirm(otp);
    const user = result.user;
    
    // Logic to persist user metadata locally (or in Firestore in future)
    const cleanPhone = user.phoneNumber?.replace(/\D/g, '') || '';
    const db = getUsersDb();
    let existingUser = db[cleanPhone];

    // Determine Name
    const displayName = name && name.trim().length > 0 
       ? name 
       : (existingUser ? existingUser.name : `Staff ${cleanPhone.slice(-4)}`);

    const appUser: User = {
      id: user.uid,
      name: displayName,
      emailOrPhone: user.phoneNumber || '',
      type: 'MOBILE',
      position: position || (existingUser ? existingUser.position : 'Staff'),
      avatar: avatar || existingUser?.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=10b981&color=fff`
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