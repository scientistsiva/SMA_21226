import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Smartphone,
  ArrowRight,
  ShieldCheck,
  Lock,
  User,
  Camera,
  X,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  KeyRound,
  ArrowLeft,
  Radio
} from 'lucide-react';
import {
  loginWithGoogle,
  setupRecaptcha,
  verifyFirebaseOtp,
  clearRecaptcha
} from '../services/authService';
import { User as AppUser } from '../types';

interface LoginScreenProps {
  onLoginSuccess: (user: AppUser) => void;
}

const mapFirebasePhoneError = (err: any): string => {
  const code = err?.code || '';
  switch (code) {
    case 'auth/operation-not-allowed':
      return 'Phone SMS login is not yet enabled in Firebase Console (Authentication -> Sign-in method -> Phone). Enable Phone Auth there, or sign in immediately with Google above.';
    case 'auth/billing-not-enabled':
      return 'Live SMS OTP requires Firebase Phone Auth billing to be enabled in Firebase Console. Enable it there or use Google Account Login above.';
    case 'auth/unauthorized-domain':
      return 'This app domain must be added in Firebase Console -> Authentication -> Settings -> Authorized domains for Phone OTP. Google Sign-In works immediately above.';
    case 'auth/invalid-phone-number':
      return 'Please enter a valid mobile number with the correct country code.';
    case 'auth/too-many-requests':
      return 'Too many OTP attempts from this device. Please wait a few minutes or sign in with Google.';
    case 'auth/quota-exceeded':
      return 'Daily SMS OTP quota has been reached. Please sign in with Google or try again later.';
    case 'auth/captcha-check-failed':
    case 'auth/missing-client-identifier':
      return 'Security verification failed. Please tap Send Automatic SMS OTP again.';
    case 'auth/invalid-verification-code':
      return 'Incorrect 6-digit OTP code. Please check your SMS message and try again.';
    case 'auth/code-expired':
      return 'This OTP code has expired. Tap Resend OTP Code to receive a new SMS.';
    default:
      return err?.message || 'Verification failed. Please check your details and try again.';
  }
};

export const LoginScreen: React.FC<LoginScreenProps> = ({ onLoginSuccess }) => {
  // Step 1: DETAILS (Name, Photo, Phone / Google) -> Step 2: OTP
  const [step, setStep] = useState<'DETAILS' | 'OTP'>('DETAILS');

  // Form State
  const [name, setName] = useState('');
  const [countryCode, setCountryCode] = useState('+91');
  const [phone, setPhone] = useState('');
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);

  // Active Firebase OTP State
  const [otpDigits, setOtpDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [confirmationResult, setConfirmationResult] = useState<any>(null);
  const [resendTimer, setResendTimer] = useState(30);
  const [autoDetectedOtp, setAutoDetectedOtp] = useState(false);

  // Status State
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState('');
  const [infoMessage, setInfoMessage] = useState('');

  // Refs
  const fileInputRef = useRef<HTMLInputElement>(null);
  const otpRefs = useRef<(HTMLInputElement | null)[]>([]);
  const isVerifyingRef = useRef(false);
  const lastAutoSubmittedOtpRef = useRef('');

  // Clean up reCAPTCHA on unmount
  useEffect(() => {
    return () => {
      clearRecaptcha();
    };
  }, []);

  // Countdown timer for Resend OTP
  useEffect(() => {
    let interval: ReturnType<typeof setInterval> | null = null;
    if (step === 'OTP' && resendTimer > 0) {
      interval = setInterval(() => {
        setResendTimer((prev) => Math.max(0, prev - 1));
      }, 1000);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [step, resendTimer]);

  // Verify OTP strictly via Firebase Phone Auth confirmationResult
  const verifyOtpCode = useCallback(
    async (codeToVerify: string) => {
      if (isVerifyingRef.current) return;
      const cleanCode = codeToVerify.replace(/\D/g, '').slice(0, 6);

      if (cleanCode.length < 6) {
        setError('Please enter the full 6-digit SMS OTP code.');
        return;
      }

      if (!confirmationResult) {
        setError('OTP session expired. Please tap Resend OTP Code.');
        return;
      }

      isVerifyingRef.current = true;
      setLoading(true);
      setError('');

      try {
        const loggedInUser = await verifyFirebaseOtp(
          confirmationResult,
          cleanCode,
          name.trim(),
          'Staff',
          photoUrl || undefined
        );
        if (loggedInUser) {
          clearRecaptcha();
          onLoginSuccess(loggedInUser);
        }
      } catch (err: any) {
        setAutoDetectedOtp(false);
        setError(mapFirebasePhoneError(err));
      } finally {
        isVerifyingRef.current = false;
        setLoading(false);
      }
    },
    [confirmationResult, name, photoUrl, onLoginSuccess]
  );

  // Automatic WebOTP SMS Detection (Android Chrome / supported mobile browsers)
  useEffect(() => {
    if (step !== 'OTP' || !confirmationResult) return;
    if (typeof window === 'undefined' || !('OTPCredential' in window)) return;
    if (!navigator.credentials || typeof navigator.credentials.get !== 'function') return;

    const ac = new AbortController();
    let cancelled = false;

    const listenForSmsOtp = async () => {
      try {
        const otpCredential = await (navigator.credentials as any).get({
          otp: { transport: ['sms'] },
          signal: ac.signal
        });
        if (cancelled) return;
        const detected = String(otpCredential?.code || '').replace(/\D/g, '').slice(0, 6);
        if (detected.length === 6) {
          setAutoDetectedOtp(true);
          setInfoMessage('SMS OTP detected automatically — verifying...');
          setOtpDigits(detected.split(''));
          lastAutoSubmittedOtpRef.current = detected;
          void verifyOtpCode(detected);
        }
      } catch {
        // User aborted, navigated back, or browser timed out — manual/keyboard-autofill remains active
      }
    };

    void listenForSmsOtp();

    return () => {
      cancelled = true;
      ac.abort();
    };
  }, [step, confirmationResult, verifyOtpCode]);

  // Auto-submit whenever all 6 digits are populated (typing, paste, or OS keyboard autofill)
  useEffect(() => {
    if (step !== 'OTP' || !confirmationResult || loading) return;
    const joined = otpDigits.join('');
    if (joined.length === 6 && joined !== lastAutoSubmittedOtpRef.current) {
      lastAutoSubmittedOtpRef.current = joined;
      void verifyOtpCode(joined);
    }
  }, [step, confirmationResult, otpDigits, loading, verifyOtpCode]);

  // Google Sign-In for all candidates (cross-device live team sync)
  const handleGoogleLogin = async () => {
    setError('');
    setInfoMessage('');
    setGoogleLoading(true);
    try {
      const cleanPhone = phone.replace(/\D/g, '');
      const fullPhone = cleanPhone.length >= 6 ? `${countryCode} ${cleanPhone}` : undefined;
      const googleUser = await loginWithGoogle({
        name: name.trim() || undefined,
        phone: fullPhone,
        avatar: photoUrl || undefined
      });
      if (googleUser) {
        onLoginSuccess(googleUser);
      }
    } catch (err: any) {
      const msg =
        err?.code === 'auth/popup-closed-by-user'
          ? 'Google sign-in was cancelled. Please try again.'
          : err?.message || 'Google sign-in failed. Please try again.';
      setError(msg);
    } finally {
      setGoogleLoading(false);
    }
  };

  // Photo Upload Handler
  const handlePhotoSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setError('Image size must be less than 5MB.');
      return;
    }
    const reader = new FileReader();
    reader.onloadend = () => {
      setPhotoUrl(reader.result as string);
      setError('');
    };
    reader.readAsDataURL(file);
  };

  // Send Live Firebase SMS OTP
  const handleSendOtp = async () => {
    setError('');
    setInfoMessage('');
    setAutoDetectedOtp(false);
    lastAutoSubmittedOtpRef.current = '';

    if (!name.trim()) {
      setError('Please enter your full name.');
      return;
    }

    const cleanPhone = phone.replace(/\D/g, '');
    if (!cleanPhone || cleanPhone.length < 10) {
      setError('Please enter a valid mobile phone number (at least 10 digits).');
      return;
    }

    setLoading(true);
    const fullPhoneNumber = `${countryCode}${cleanPhone}`;

    try {
      const result = await setupRecaptcha(fullPhoneNumber);
      setConfirmationResult(result);
      setOtpDigits(['', '', '', '', '', '']);
      setResendTimer(30);
      setStep('OTP');
      setInfoMessage(`Active SMS OTP sent to ${countryCode} ${cleanPhone}. Auto-detection is ready.`);
      setTimeout(() => {
        otpRefs.current[0]?.focus();
      }, 200);
    } catch (err: any) {
      setConfirmationResult(null);
      setError(mapFirebasePhoneError(err));
    } finally {
      setLoading(false);
    }
  };

  // Apply pasted/autofilled 6-digit string across all boxes
  const applyFullOtpString = (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, 6).split('');
    if (digits.length === 0) return;
    const nextDigits = ['', '', '', '', '', ''];
    digits.forEach((d, i) => {
      nextDigits[i] = d;
    });
    lastAutoSubmittedOtpRef.current = '';
    setOtpDigits(nextDigits);
    const focusIndex = Math.min(digits.length, 5);
    otpRefs.current[focusIndex]?.focus();
  };

  // Handle Digit Typing or OS Keyboard One-Time-Code Autofill
  const handleDigitChange = (index: number, value: string) => {
    const clean = value.replace(/\D/g, '');
    if (clean.length > 1) {
      applyFullOtpString(clean);
      return;
    }

    lastAutoSubmittedOtpRef.current = '';
    setError('');
    const newDigits = [...otpDigits];
    newDigits[index] = clean;
    setOtpDigits(newDigits);

    if (clean && index < 5) {
      otpRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text');
    const clean = pasted.replace(/\D/g, '');
    if (clean.length > 0) {
      e.preventDefault();
      applyFullOtpString(clean);
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !otpDigits[index] && index > 0) {
      otpRefs.current[index - 1]?.focus();
    } else if (e.key === 'Enter') {
      void verifyOtpCode(otpDigits.join(''));
    }
  };

  const handleBackToDetails = () => {
    clearRecaptcha();
    setConfirmationResult(null);
    setOtpDigits(['', '', '', '', '', '']);
    setAutoDetectedOtp(false);
    lastAutoSubmittedOtpRef.current = '';
    setError('');
    setInfoMessage('');
    setStep('DETAILS');
  };

  return (
    <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center p-4 text-white relative overflow-hidden">
      {/* Background Decorative Gradients */}
      <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[500px] h-[500px] bg-brand-600/20 rounded-full blur-[120px] pointer-events-none" />
      <div className="absolute bottom-0 right-0 w-[300px] h-[300px] bg-emerald-600/10 rounded-full blur-[100px] pointer-events-none" />

      {/* Always-mounted Recaptcha Container for Firebase Phone Auth */}
      <div id="recaptcha-container" />

      <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl shadow-2xl overflow-hidden text-slate-100 z-10 my-6 animate-scale-in">
        {/* Brand Header */}
        <div className="p-6 text-center border-b border-slate-800 bg-slate-950/60 relative">
          <div className="flex items-center justify-center gap-2 mb-2">
            <div className="w-8 h-8 rounded-xl bg-brand-600 flex items-center justify-center text-white font-black text-sm shadow-lg shadow-brand-900/50">
              S
            </div>
            <span className="font-extrabold text-xl tracking-tight text-white">
              SMES <span className="text-brand-400">Accounts</span>
            </span>
          </div>
          <p className="text-slate-400 text-xs font-medium">
            Active Phone OTP & Google Account Team Login
          </p>
        </div>

        {/* STEP 1: CANDIDATE PROFILE + GOOGLE + PHONE OTP */}
        {step === 'DETAILS' && (
          <div className="p-6 space-y-5">
            <div className="text-center">
              <h2 className="text-lg font-bold text-white">Candidate Sign In</h2>
              <p className="text-slate-400 text-xs mt-1">
                Enter your Name & Mobile Number to restore your activity across any device via Google or automatic SMS OTP
              </p>
            </div>

            {/* Photo Upload */}
            <div className="flex flex-col items-center justify-center">
              <div className="relative group">
                <div className="w-20 h-20 rounded-full bg-slate-800 border-2 border-slate-700 overflow-hidden shadow-xl flex items-center justify-center relative">
                  {photoUrl ? (
                    <img src={photoUrl} alt="User Avatar" className="w-full h-full object-cover" />
                  ) : (
                    <div className="flex flex-col items-center justify-center text-slate-500">
                      <User size={30} />
                      <span className="text-[10px] text-slate-400 mt-0.5 font-bold">Add Photo</span>
                    </div>
                  )}
                </div>

                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="absolute bottom-0 right-0 p-1.5 bg-brand-600 text-white rounded-full shadow-lg hover:bg-brand-500 transition-all border-2 border-slate-900"
                  title="Upload Photo"
                  type="button"
                >
                  <Camera size={14} />
                </button>

                <input
                  type="file"
                  ref={fileInputRef}
                  onChange={handlePhotoSelect}
                  accept="image/*"
                  className="hidden"
                />
              </div>

              {photoUrl && (
                <button
                  type="button"
                  onClick={() => setPhotoUrl(null)}
                  className="text-[11px] text-rose-400 hover:underline mt-1.5 flex items-center gap-1"
                >
                  <X size={12} /> Remove Photo
                </button>
              )}
            </div>

            {/* Candidate Form */}
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-400 uppercase tracking-wider mb-1.5">
                  Full Name <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Rahul Sharma"
                    autoComplete="name"
                    className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-2xl text-white font-medium focus:border-brand-500 focus:ring-1 focus:ring-brand-500 outline-none transition-all placeholder:text-slate-600 text-sm"
                  />
                  <User size={18} className="absolute right-4 top-3.5 text-slate-600" />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-400 uppercase tracking-wider mb-1.5">
                  Mobile Phone Number <span className="text-rose-500">*</span>
                </label>
                <div className="flex gap-2">
                  <select
                    value={countryCode}
                    onChange={(e) => setCountryCode(e.target.value)}
                    className="bg-slate-950 border border-slate-800 text-white text-sm font-bold rounded-2xl px-3 py-3 outline-none focus:border-brand-500 shrink-0"
                  >
                    <option value="+91">+91 (IN)</option>
                    <option value="+1">+1 (US)</option>
                    <option value="+44">+44 (UK)</option>
                    <option value="+971">+971 (AE)</option>
                    <option value="+60">+60 (MY)</option>
                    <option value="+65">+65 (SG)</option>
                  </select>

                  <div className="relative flex-1">
                    <input
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 15))}
                      placeholder="9876543210"
                      autoComplete="tel-national"
                      className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-2xl text-white font-mono font-bold tracking-wider focus:border-brand-500 focus:ring-1 focus:ring-brand-500 outline-none transition-all placeholder:text-slate-600 text-base"
                    />
                    <Smartphone size={18} className="absolute right-4 top-3.5 text-slate-600" />
                  </div>
                </div>
              </div>
            </div>

            {/* Login Actions: Google Account Login + Active Automatic SMS OTP */}
            <div className="space-y-3 pt-1">
              <button
                type="button"
                onClick={handleGoogleLogin}
                disabled={googleLoading || loading}
                className="w-full min-h-[48px] bg-white hover:bg-slate-100 active:scale-[0.98] text-slate-900 py-3.5 px-4 rounded-2xl font-bold shadow-lg flex items-center justify-center gap-3 transition-all disabled:opacity-60 text-sm whitespace-nowrap"
              >
                {googleLoading ? (
                  <>
                    <RefreshCw size={18} className="animate-spin text-brand-600" />
                    <span>Signing in with Google...</span>
                  </>
                ) : (
                  <>
                    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        fill="#EA4335"
                        d="M12 10.2v3.9h5.5c-.24 1.25-.95 2.31-2.02 3.02l3.27 2.54c1.91-1.76 3.01-4.35 3.01-7.43 0-.71-.06-1.4-.18-2.03H12z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 22c2.73 0 5.02-.9 6.69-2.44l-3.27-2.54c-.91.61-2.07.97-3.42.97-2.63 0-4.86-1.77-5.65-4.16H2.97v2.61C4.63 19.74 8.05 22 12 22z"
                      />
                      <path
                        fill="#4A90E2"
                        d="M6.35 13.83A5.99 5.99 0 0 1 6.03 12c0-.64.11-1.26.32-1.83V7.56H2.97A9.97 9.97 0 0 0 2 12c0 1.61.39 3.13 1.07 4.44l3.28-2.61z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M12 6.01c1.48 0 2.81.51 3.86 1.51l2.89-2.89C17.01 2.99 14.73 2 12 2 8.05 2 4.63 4.26 2.97 7.56l3.38 2.61c.79-2.39 3.02-4.16 5.65-4.16z"
                      />
                    </svg>
                    <span>Continue with Google (All Candidates)</span>
                  </>
                )}
              </button>

              <p className="text-[11px] text-slate-400 text-center px-2">
                Tip: Enter your Name & Mobile Number above before clicking Google to link your cross-device history.
              </p>

              <div className="flex items-center gap-3">
                <div className="h-px flex-1 bg-slate-800" />
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  or automatic SMS OTP
                </span>
                <div className="h-px flex-1 bg-slate-800" />
              </div>

              <button
                type="button"
                onClick={handleSendOtp}
                disabled={loading || googleLoading}
                className="w-full min-h-[48px] bg-brand-600 hover:bg-brand-500 active:scale-[0.98] text-white py-3.5 px-4 rounded-2xl font-bold shadow-lg shadow-brand-950/80 flex items-center justify-center gap-2 transition-all disabled:opacity-50 text-sm border border-brand-500 whitespace-nowrap"
              >
                {loading ? (
                  <>
                    <RefreshCw size={18} className="animate-spin" />
                    <span>Sending Live SMS OTP...</span>
                  </>
                ) : (
                  <>
                    <span>Send Automatic SMS OTP</span>
                    <ArrowRight size={18} />
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {/* STEP 2: ACTIVE SMS OTP VERIFICATION WITH AUTO-DETECTION */}
        {step === 'OTP' && (
          <div className="p-6 space-y-5 animate-fade-in">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={handleBackToDetails}
                className="text-xs text-slate-400 hover:text-white flex items-center gap-1 bg-slate-800/60 px-3 py-1.5 rounded-full border border-slate-700"
              >
                <ArrowLeft size={14} /> Change Number
              </button>

              <span className="text-[11px] font-bold text-emerald-400 bg-emerald-950/70 px-2.5 py-1 rounded-full border border-emerald-800">
                Active SMS OTP
              </span>
            </div>

            <div className="text-center">
              <div className="w-12 h-12 bg-emerald-500/20 border border-emerald-500/40 rounded-full flex items-center justify-center mx-auto mb-3 text-emerald-400">
                <KeyRound size={24} />
              </div>
              <h2 className="text-xl font-bold text-white">Verify Phone Number</h2>
              <p className="text-slate-400 text-xs mt-1">
                Enter the 6-digit SMS code sent to{' '}
                <span className="text-emerald-400 font-mono font-bold">
                  {countryCode} {phone}
                </span>
              </p>
            </div>

            {/* Auto-Detection Live Banner */}
            <div
              className={`p-3 rounded-2xl border text-center space-y-1 transition-colors ${
                autoDetectedOtp
                  ? 'bg-emerald-950/80 border-emerald-600/80'
                  : 'bg-slate-950/80 border-slate-800'
              }`}
            >
              <div className="flex items-center justify-center gap-2 text-xs font-bold text-emerald-300">
                {autoDetectedOtp ? (
                  <CheckCircle2 size={15} className="text-emerald-400" />
                ) : (
                  <Radio size={15} className="text-emerald-400 animate-pulse" />
                )}
                <span>
                  {autoDetectedOtp
                    ? 'SMS OTP detected automatically!'
                    : 'Auto-detecting incoming SMS OTP...'}
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                {infoMessage || 'Auto-verifies as soon as your 6-digit SMS code arrives or is filled.'}
              </p>
            </div>

            {/* 6-Digit OTP Input Boxes with WebOTP + OS Keyboard one-time-code Autofill */}
            <div className="flex justify-between gap-2 my-3">
              {otpDigits.map((digit, index) => (
                <input
                  key={index}
                  ref={(el) => {
                    otpRefs.current[index] = el;
                  }}
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  autoComplete={index === 0 ? 'one-time-code' : 'off'}
                  maxLength={index === 0 ? 6 : 1}
                  value={digit}
                  onChange={(e) => handleDigitChange(index, e.target.value)}
                  onPaste={handleOtpPaste}
                  onKeyDown={(e) => handleKeyDown(index, e)}
                  aria-label={`OTP digit ${index + 1}`}
                  className="w-12 h-14 text-center bg-slate-950 border border-slate-800 rounded-2xl text-2xl font-mono font-bold text-emerald-400 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 outline-none transition-all"
                />
              ))}
            </div>

            {/* Verify Button */}
            <button
              type="button"
              onClick={() => void verifyOtpCode(otpDigits.join(''))}
              disabled={loading || otpDigits.join('').length < 6}
              className="w-full min-h-[48px] bg-emerald-600 hover:bg-emerald-500 active:scale-[0.98] text-slate-950 py-3.5 rounded-2xl font-black text-base shadow-xl shadow-emerald-950/80 flex items-center justify-center gap-2 transition-all disabled:opacity-50 border border-emerald-400"
            >
              {loading ? (
                <>
                  <RefreshCw size={20} className="animate-spin" /> Verifying SMS OTP...
                </>
              ) : (
                <>
                  <ShieldCheck size={20} /> Verify & Access App
                </>
              )}
            </button>

            {/* Resend Timer */}
            <div className="text-center pt-1">
              {resendTimer > 0 ? (
                <p className="text-xs text-slate-500">
                  Resend SMS OTP in <span className="text-slate-300 font-mono font-bold">{resendTimer}s</span>
                </p>
              ) : (
                <button
                  type="button"
                  onClick={handleSendOtp}
                  disabled={loading}
                  className="text-xs font-bold text-brand-400 hover:underline flex items-center justify-center gap-1 mx-auto disabled:opacity-50"
                >
                  <RefreshCw size={12} /> Resend SMS OTP Code
                </button>
              )}
            </div>
          </div>
        )}

        {/* Global Error Display */}
        {error && (
          <div className="mx-6 mb-4 p-3.5 bg-rose-950/80 text-rose-200 text-xs font-medium rounded-2xl border border-rose-800/80 flex items-start gap-2.5 leading-relaxed">
            <AlertTriangle size={16} className="text-rose-400 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {/* Footer info */}
        <div className="bg-slate-950/80 p-4 border-t border-slate-800 text-center text-slate-500 text-[11px] flex items-center justify-between px-6">
          <span className="flex items-center gap-1">
            <Lock size={12} /> Live Firebase OTP & Google Sync
          </span>
          <span>SMES Main Branch</span>
        </div>
      </div>

      <div className="text-slate-500 text-xs text-center">
        All verified candidates share synchronized updates across devices
      </div>
    </div>
  );
};
