import React, { useState, useEffect, useMemo, useRef } from 'react';
import { 
  ArrowLeft, Phone, MapPin, Save, Camera, MessageSquare, 
  Trash2, CreditCard, Calendar, User, Sparkles, X, History,
  Edit3, CheckCircle, Mic, PhoneOff, PhoneMissed, PhoneIncoming,
  CalendarClock, MicOff, Share2, QrCode, Copy, DownloadCloud, Activity,
  Wallet, ChevronRight, Plus, RefreshCw, Send, Volume2, VolumeX, Zap, Minimize2, Navigation,
  Pause, Play, Grid, Hash
} from 'lucide-react';
import { Customer, ActivityLog, Language, AppSettings, User as AppUser, ActivityType, CallOutcome } from '../types';
import { generatePaymentReminder } from '../services/geminiService';
import { startAudioRecording, stopAudioRecording, listenForBalance, listenForSpeechText, extractNumberFromText, requestWakeLock, releaseWakeLock } from '../services/voiceUtils';
import { addToSyncQueue } from '../services/syncService';
import { isDeadlinePassed, getDueDateInfo, addGlobalActivityLog } from '../services/storageService';
import { computeActorKey } from '../services/authService';
import { TranslationKeys } from '../constants/translations';

interface CustomerDetailProps {
  customer: Customer;
  onBack: () => void;
  onUpdate: (updatedCustomer: Customer) => void;
  onDelete: (id: string) => void;
  language: Language;
  settings: AppSettings;
  user: AppUser;
  t: TranslationKeys;
}

// Date Format Helper: DD-MM-YYYY
const formatDate = (dateStr: string | undefined | null) => {
  if (!dateStr) return '';
  const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (ymd) {
    return `${ymd[3]}-${ymd[2]}-${ymd[1]}`;
  }
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr || '';
    return d.toLocaleDateString('en-GB').replace(/\//g, '-');
  } catch (e) {
    return dateStr || '';
  }
};

const toLocalYMD = (d: Date): string => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const getInitialFollowUpDate = (c: Customer): string => {
  if (c.followUpDate && /^\d{4}-\d{2}-\d{2}$/.test(c.followUpDate)) {
    return c.followUpDate;
  }
  if (c.promisedPaymentDate) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(c.promisedPaymentDate)) return c.promisedPaymentDate;
    const d = new Date(c.promisedPaymentDate);
    if (!isNaN(d.getTime())) return toLocalYMD(d);
  }
  if (c.followUpDuration && c.followUpSetAt) {
    const base = new Date(c.followUpSetAt);
    if (!isNaN(base.getTime())) {
      base.setDate(base.getDate() + c.followUpDuration);
      return toLocalYMD(base);
    }
  }
  return '';
};

const extractAmountFromDetails = (details: string): string => {
  const match = details.match(/(\d+(\.\d+)?)/);
  return match ? match[0] : '-';
};

// Smart Phone Formatter for WhatsApp (India Default +91)
const getSmartWhatsappNumber = (rawPhone: string) => {
  let clean = rawPhone.replace(/\D/g, '');
  
  // Smart AI Logic for Indian Numbers
  // 1. If length is 10, assume local mobile -> add 91
  if (clean.length === 10) {
     return '91' + clean; 
  } 
  // 2. If length > 10 and starts with 0 (e.g. 098...), strip 0 and add 91
  else if (clean.length > 10 && clean.startsWith('0')) {
     return '91' + clean.substring(1); 
  } 
  // 3. If length is 12 and starts with 91, keep it
  else if (clean.length === 12 && clean.startsWith('91')) {
     return clean; 
  }
  
  // Fallback for other formats
  return clean;
};

export const CustomerDetail: React.FC<CustomerDetailProps> = ({ 
  customer, onBack, onUpdate, onDelete, language, settings, user, t 
}) => {
  const isNewCustomer = !customer.id;
  const [isEditing, setIsEditing] = useState(!customer.id);
  const [formData, setFormData] = useState<Customer>(customer);
  const [formError, setFormError] = useState<string | null>(null);
  const [aiMessage, setAiMessage] = useState<string>('');
  const [isLoadingAi, setIsLoadingAi] = useState(false);
  const [showHistory, setShowHistory] = useState(true); 
  const [showPhoneMenu, setShowPhoneMenu] = useState(false);
  
  // Replaced Modal with Bottom Sheet logic
  const [showPostCallSheet, setShowPostCallSheet] = useState(false);
  const [callFlowStep, setCallFlowStep] = useState<'ANALYZING' | 'OUTCOME' | 'PROMISE'>('OUTCOME');
  
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState<number>(0);
  const [autoDetected, setAutoDetected] = useState<'SUCCESS' | 'FAIL' | null>(null);
  const [callDurationSec, setCallDurationSec] = useState(0);
  
  // Manual Payment State
  const [paymentEntryAmount, setPaymentEntryAmount] = useState<string>('');
  const [showManualEntry, setShowManualEntry] = useState(false);

  // --- Call Session State ---
  const [isCallSessionActive, setIsCallSessionActive] = useState(false);
  const [activeCallNumber, setActiveCallNumber] = useState<string | null>(null);
  const callStartTimeRef = useRef<number | null>(null);
  const [callTimerSeconds, setCallTimerSeconds] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [isSpeakerOn, setIsSpeakerOn] = useState(true);
  const [showKeypad, setShowKeypad] = useState(false);
  const [dtmfDigits, setDtmfDigits] = useState('');
  const [isHold, setIsHold] = useState(false);
  const [inCallNote, setInCallNote] = useState('');

  // Live Call Duration Timer Interval
  useEffect(() => {
    let interval: any = null;
    if (isCallSessionActive) {
      setCallTimerSeconds(0);
      interval = setInterval(() => {
        setCallTimerSeconds(prev => prev + 1);
      }, 1000);
    } else {
      setCallTimerSeconds(0);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [isCallSessionActive]);

  const formatCallTimer = (totalSec: number) => {
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };
  
  // Voice State (Balance)
  const [isRecording, setIsRecording] = useState(false);
  const [tempAudio, setTempAudio] = useState<string | null>(null);
  const [recognitionText, setRecognitionText] = useState('');

  // Voice State (Live Name Auto-Typing)
  const [isNameListening, setIsNameListening] = useState(false);
  const [nameVoiceError, setNameVoiceError] = useState<string | null>(null);
  const nameSpeechRef = useRef<any>(null);

  // Manual Follow-up Date State
  const [manualFollowUpDate, setManualFollowUpDate] = useState<string>(() => getInitialFollowUpDate(customer));

  // Sync if prop changes (avoid clobbering unsaved edits on the same customer during live sync)
  useEffect(() => {
    const isSameRecord = Boolean(customer.id && formData.id === customer.id);
    if (isEditing && isSameRecord) return;
    setFormData(customer);
    setManualFollowUpDate(getInitialFollowUpDate(customer));
    setIsEditing(!customer.id);
    setFormError(null);
    setNameVoiceError(null);
  }, [customer]);

  // Cleanup live name speech recognition on unmount
  useEffect(() => {
    return () => {
      if (nameSpeechRef.current) {
        try { nameSpeechRef.current.abort(); } catch {}
      }
    };
  }, []);

  // Sync payment amount when modal opens
  useEffect(() => {
    if (showPaymentModal) {
      setPaymentAmount(formData.balance);
    }
  }, [showPaymentModal, formData.balance]);

  // Handle Wake Lock for Call Session
  useEffect(() => {
    if (isCallSessionActive) {
      requestWakeLock();
    } else {
      releaseWakeLock();
    }
    return () => { releaseWakeLock(); };
  }, [isCallSessionActive]);

  // --- Smart Call Recognition Logic ---
  useEffect(() => {
    const handleVisibilityChange = () => {
      // If user returns to app AND we were in a call session
      if (document.visibilityState === 'visible' && isCallSessionActive && callStartTimeRef.current) {
         const durationMs = Date.now() - callStartTimeRef.current;
         const durationSec = Math.round(durationMs / 1000);
         setCallDurationSec(durationSec);
         console.log(`Call Session Duration: ${durationMs}ms`);
         
         // STOP RECORDING AUTOMATICALLY ON RETURN
         if (isRecording) {
            stopAudioRecording().then(audio => {
               setTempAudio(audio);
               setIsRecording(false);
            }).catch(e => console.error("Auto-stop recording failed", e));
         }

         // HIDE OVERLAY IMMEDIATELY so user sees customer page
         setIsCallSessionActive(false);
         setShowPostCallSheet(true);
         setCallFlowStep('ANALYZING');

         // Smart AI Logic for Post-Call Sheet
         setTimeout(() => {
            // Threshold: 10 seconds. 
            // > 10s: Connected (Success) -> Go straight to Promise
            // < 10s: Failed/No Answer -> Go to Outcome selector
            if (durationMs > 10000) {
                setAutoDetected('SUCCESS');
                setCallFlowStep('PROMISE'); // Skip outcome, assume connected
            } else {
                setAutoDetected('FAIL');
                setCallFlowStep('OUTCOME');
            }
         }, 800); 

         callStartTimeRef.current = null; // Reset
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [isCallSessionActive, isRecording]);

  // Parse phone numbers
  const phoneNumbers = useMemo(() => {
    if (!formData.phone) return [];
    return formData.phone.split(/[,\/&|]+/).map(p => p.trim()).filter(Boolean);
  }, [formData.phone]);

  const recentPayments = useMemo(() => {
    return (formData.activityLogs || [])
      .filter(log => log.type === 'PAYMENT')
      .slice(0, 10); // Show last 10
  }, [formData.activityLogs]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));
  };

  const addActivityLog = (type: ActivityType, details: string, outcome?: CallOutcome, audioUrl?: string) => {
    const actorKey = computeActorKey(user.name, user.emailOrPhone) || undefined;
    const newLog: ActivityLog = {
      id: crypto.randomUUID(),
      type,
      userId: user.id,
      userName: user.name,
      actorKey,
      timestamp: new Date().toISOString(),
      details,
      callOutcome: outcome,
      audioUrl: audioUrl,
      customerName: formData.name,
      customerPhone: formData.phone
    };
    
    // Log into global system activity history so it's always visible in Work History
    addGlobalActivityLog(type, details, {
      customerName: formData.name,
      customerPhone: formData.phone,
      callOutcome: outcome,
      audioUrl: audioUrl
    });

    // Add to Sync Queue
    addToSyncQueue(
      type === 'CALL' ? `Call: ${outcome || 'Attempt'}` : type, 
      `${details} (Customer: ${formData.name})`, 
      user
    );

    // Return updated logs array
    return [newLog, ...(formData.activityLogs || [])];
  };

  const handleManualPayment = () => {
     const amount = parseFloat(paymentEntryAmount);
     if (!amount || amount <= 0) {
        alert("Please enter a valid amount");
        return;
     }

     if (!confirm(`Confirm receiving ${settings.currencySymbol}${amount} from ${formData.name}?`)) {
        return;
     }

     const newBalance = Math.max(0, formData.balance - amount);
     
     // Log the payment
     const details = `Payment Received: ${settings.currencySymbol}${amount} (New Bal: ${newBalance})`;
     const updatedLogs = addActivityLog('PAYMENT', details);
     
     const updatedCustomer = { 
        ...formData, 
        balance: newBalance,
        activityLogs: updatedLogs
     };

     setFormData(updatedCustomer);
     onUpdate(updatedCustomer);
     setPaymentEntryAmount('');
  };

  const formatSpokenName = (raw: string): string => {
    const cleaned = raw.replace(/\s+/g, ' ').trim();
    if (!cleaned) return '';
    if (language === 'ta') return cleaned;
    return cleaned.replace(/\b\w/g, (ch) => ch.toUpperCase());
  };

  const handleToggleNameMic = () => {
    setNameVoiceError(null);
    if (isNameListening) {
      if (nameSpeechRef.current) {
        try { nameSpeechRef.current.stop(); } catch {}
        nameSpeechRef.current = null;
      }
      setIsNameListening(false);
      return;
    }

    setIsNameListening(true);
    const recognition = listenForSpeechText(
      language,
      (transcript) => {
        const formatted = formatSpokenName(transcript);
        if (formatted) {
          setFormData(prev => ({ ...prev, name: formatted }));
          setFormError(null);
        }
      },
      () => {
        setIsNameListening(false);
        nameSpeechRef.current = null;
      },
      (errMsg) => {
        setNameVoiceError(errMsg);
        setIsNameListening(false);
        nameSpeechRef.current = null;
      }
    );
    nameSpeechRef.current = recognition;
  };

  const handleSave = () => {
    const trimmedName = formData.name.trim();
    if (!trimmedName) {
      setFormError('Please enter the customer name or tap the mic button to speak.');
      return;
    }

    if (nameSpeechRef.current) {
      try { nameSpeechRef.current.stop(); } catch {}
      nameSpeechRef.current = null;
      setIsNameListening(false);
    }
    setFormError(null);

    const numericBalance = Number(formData.balance) || 0;
    const numericTotal = Number(formData.totalAmount) || 0;

    let syncedFollowUpDate = formData.followUpDate;
    let syncedPromisedDate = formData.promisedPaymentDate;
    if (manualFollowUpDate && /^\d{4}-\d{2}-\d{2}$/.test(manualFollowUpDate)) {
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(manualFollowUpDate);
      if (match) {
        const target = new Date(parseInt(match[1], 10), parseInt(match[2], 10) - 1, parseInt(match[3], 10), 12, 0, 0, 0);
        if (!isNaN(target.getTime())) {
          syncedFollowUpDate = manualFollowUpDate;
          syncedPromisedDate = target.toISOString();
        }
      }
    }

    // 1. Detect Changes (Audit)
    const changes: string[] = [];
    let logType: ActivityType = isNewCustomer ? 'CREATE' : 'UPDATE';
    let logDetails = '';

    if (isNewCustomer) {
      logDetails = `Created new customer profile: ${trimmedName} | Item: ${formData.itemTaken.trim() || '-'} | Total: ${settings.currencySymbol}${numericTotal.toLocaleString('en-IN')} | Bal: ${settings.currencySymbol}${numericBalance.toLocaleString('en-IN')} | Phone: ${formData.phone.trim() || '-'}`;
    } else if (tempAudio) {
      // Prioritize Voice Update
      logType = 'VOICE_UPDATE';
      logDetails = `Voice Update: "${recognitionText}" (Balance set to ${settings.currencySymbol}${numericBalance.toLocaleString('en-IN')})`;
    } else {
      // Standard Changes
      if (numericBalance !== customer.balance) {
        changes.push(`Balance changed from ${settings.currencySymbol}${customer.balance} to ${settings.currencySymbol}${numericBalance}`);
      }
      if (numericTotal !== customer.totalAmount) {
        changes.push(`Total changed from ${settings.currencySymbol}${customer.totalAmount} to ${settings.currencySymbol}${numericTotal}`);
      }
      if (formData.phone.trim() !== (customer.phone || '').trim()) changes.push(`Phone updated (${formData.phone.trim() || 'cleared'})`);
      if (formData.address.trim() !== (customer.address || '').trim()) changes.push(`Address updated`);
      if (trimmedName !== customer.name) changes.push(`Name changed to ${trimmedName}`);
      if (formData.itemTaken.trim() !== (customer.itemTaken || '').trim()) changes.push(`Item updated: ${formData.itemTaken.trim()}`);
      if (formData.date !== customer.date) changes.push(`Account date set to ${formatDate(formData.date)}`);
      if ((formData.notes || '') !== (customer.notes || '')) changes.push(`Notes updated`);
      if (formData.imageUrl !== customer.imageUrl) changes.push(`Customer photo updated`);
      if (
        formData.location?.lat !== customer.location?.lat ||
        formData.location?.lng !== customer.location?.lng
      ) {
        changes.push(`GPS location updated`);
      }
      if (syncedFollowUpDate !== customer.followUpDate) {
        changes.push(syncedFollowUpDate ? `Last Date set to ${formatDate(syncedFollowUpDate)}` : `Last Date cleared`);
      }

      logDetails = changes.length > 0 ? changes.join(', ') : `Saved customer profile (${trimmedName})`;
    }

    const updatedCustomer: Customer = {
      ...formData,
      name: trimmedName,
      phone: formData.phone.trim(),
      itemTaken: formData.itemTaken.trim(),
      address: formData.address.trim(),
      balance: numericBalance,
      totalAmount: numericTotal,
      followUpDate: syncedFollowUpDate,
      promisedPaymentDate: syncedPromisedDate
    };
    
    // Attach log (including audio if present)
    updatedCustomer.activityLogs = addActivityLog(
        logType, 
        logDetails, 
        undefined, 
        tempAudio || undefined
    );

    onUpdate(updatedCustomer);
    setIsEditing(false);
    
    // Cleanup Temp State
    setTempAudio(null);
    setRecognitionText('');
  };

  // --- Voice Handlers ---
  const handleVoiceStart = async () => {
    setIsRecording(true);
    setRecognitionText('Listening...');
    setTempAudio(null); // Clear previous

    try {
      // 1. Start Audio Recording (File)
      await startAudioRecording();

      // 2. Start Speech Recognition (Text)
      listenForBalance(
        language,
        (text) => {
           console.log("Speech Result:", text);
           setRecognitionText(text);
           const num = extractNumberFromText(text);
           if (num !== null) {
              setFormData(prev => ({ ...prev, balance: num }));
           }
        },
        async () => {
           // On End of Speech
           const audioBase64 = await stopAudioRecording();
           setTempAudio(audioBase64);
           setIsRecording(false);
        }
      );
    } catch (e) {
      console.error(e);
      setIsRecording(false);
      alert("Could not start voice recording. Check permissions.");
    }
  };

  // Specific handler for Call Notes Recording (only audio, no balance parsing logic)
  const handleCallRecordingStart = async () => {
    try {
      setRecognitionText('Recording call note...');
      await startAudioRecording();
      setIsRecording(true);
    } catch (e) {
      console.warn("Auto-record trigger fail", e);
      setIsRecording(false);
    }
  };

  const handleStopRecordingManual = async () => {
     // Force stop if user clicks button manually
     if (isRecording) {
        const audioBase64 = await stopAudioRecording();
        setTempAudio(audioBase64);
        setIsRecording(false);
     }
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (file.size > 10 * 1024 * 1024) {
        alert("File is too large. Please select an image under 10MB.");
        return;
      }
      const reader = new FileReader();
      reader.onload = (event) => {
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement('canvas');
          let width = img.width;
          let height = img.height;
          const MAX_SIZE = 500;
          if (width > height) {
             if (width > MAX_SIZE) { height *= MAX_SIZE / width; width = MAX_SIZE; }
          } else {
             if (height > MAX_SIZE) { width *= MAX_SIZE / height; height = MAX_SIZE; }
          }
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(img, 0, 0, width, height);
            const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
            
            if (isNewCustomer) {
              setFormData(prev => ({ ...prev, imageUrl: dataUrl }));
            } else {
              // Immediately update with log for existing customer
              const updatedLogs = addActivityLog('UPDATE', 'Updated profile photo');
              const updatedCustomer = { ...formData, imageUrl: dataUrl, activityLogs: updatedLogs };
              setFormData(updatedCustomer);
              onUpdate(updatedCustomer);
            }
          }
        };
        img.src = event.target?.result as string;
      };
      reader.readAsDataURL(file);
    }
  };

  const handleRemoveImage = () => {
     if (isNewCustomer) {
       setFormData(prev => ({ ...prev, imageUrl: undefined }));
       return;
     }
     const updatedLogs = addActivityLog('UPDATE', 'Removed profile photo');
     const updatedCustomer = { ...formData, imageUrl: undefined, activityLogs: updatedLogs };
     setFormData(updatedCustomer);
     onUpdate(updatedCustomer);
  };

  const handleGetLocation = () => {
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          setFormData(prev => ({
            ...prev,
            location: {
              lat: position.coords.latitude,
              lng: position.coords.longitude
            }
          }));
        },
        (error) => alert('Error fetching location: ' + error.message)
      );
    } else {
      alert('Geolocation is not supported by this browser.');
    }
  };

  // Main Call Handler
  const handleCallClick = (e: React.MouseEvent) => {
    e.preventDefault();
    if (phoneNumbers.length > 1) {
      setShowPhoneMenu(true);
    } else if (phoneNumbers.length === 1) {
      initiateCall(phoneNumbers[0]);
    } else {
      alert("No valid phone number found.");
    }
  };

  const initiateCall = async (number: string) => {
    // 1. Set Active Call Session (Shows Full-Screen In-App Calling Interface)
    setActiveCallNumber(number);
    setIsCallSessionActive(true);
    setShowPhoneMenu(false);
    setIsMuted(false);
    setIsSpeakerOn(true);
    setShowKeypad(false);
    setDtmfDigits('');
    setIsHold(false);
    setInCallNote('');

    // 2. Start Timer
    callStartTimeRef.current = Date.now();
    setAutoDetected(null); // Reset

    // 3. SMART AI: Auto Start Recording
    try {
      await startAudioRecording();
      setIsRecording(true);
      setRecognitionText("In-App Call active. Recording live...");
    } catch (e) {
      console.warn("Auto-record failed on init", e);
    }

    // 4. Trigger dialer in background without replacing the app URL
    try {
      const link = document.createElement('a');
      link.href = `tel:${number}`;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (e) {
      console.warn("Background dialer link click failed", e);
    }
  };

  const endCallSession = async () => {
    const duration = callTimerSeconds || (callStartTimeRef.current ? Math.round((Date.now() - callStartTimeRef.current) / 1000) : 0);
    setCallDurationSec(duration);
    setIsCallSessionActive(false);
    callStartTimeRef.current = null;
    
    if (isRecording) {
      try {
        const audio = await stopAudioRecording();
        setTempAudio(audio);
      } catch (e) {
        console.error("Stop audio recording failed", e);
      }
      setIsRecording(false);
    }

    // Save in-call notes if typed during call
    if (inCallNote.trim()) {
      const updatedNotes = formData.notes 
        ? `${formData.notes}\n[In-Call Note]: ${inCallNote}` 
        : `[In-Call Note]: ${inCallNote}`;
      const updatedCustomer = { ...formData, notes: updatedNotes };
      setFormData(updatedCustomer);
      onUpdate(updatedCustomer);
    }

    // Transition to Post Call Bottom Sheet
    setShowPostCallSheet(true);
    setCallFlowStep('ANALYZING');

    setTimeout(() => {
       if (duration > 10) {
           setAutoDetected('SUCCESS');
           setCallFlowStep('PROMISE');
       } else {
           setAutoDetected('FAIL');
           setCallFlowStep('OUTCOME');
       }
    }, 600);
  };

  const saveCallOutcome = (outcome: CallOutcome) => {
     if (outcome === 'CONNECTED') {
         // Transition to Step 2: Payment Promise
         setCallFlowStep('PROMISE');
         setAutoDetected('SUCCESS');
     } else {
         // Save immediately for failed calls
         let details = '';
         if (outcome === 'DECLINED') details = 'Call Declined / Cut';
         if (outcome === 'NO_ANSWER') details = 'No Answer';

         const noteSuffix = tempAudio ? ' (Voice Note Attached)' : '';
         const updatedLogs = addActivityLog('CALL', details + noteSuffix, outcome, tempAudio || undefined);
         const updatedCustomer = { ...formData, activityLogs: updatedLogs };
         setFormData(updatedCustomer);
         onUpdate(updatedCustomer);
         
         setShowPostCallSheet(false);
         setTempAudio(null);
         setAutoDetected(null);
     }
  };

  const savePromise = (days: number | null) => {
      let details = '';
      let isoDate = undefined;

      if (days !== null) {
          const date = new Date();
          date.setDate(date.getDate() + days);
          isoDate = date.toISOString();
          const readableDate = date.toLocaleDateString('en-GB').replace(/\//g, '-');
          details = `Connected: Promised to pay in ${days} ${t.days} (${readableDate})`;
      } else {
          details = 'Connected: No specific promise date';
      }

      const noteSuffix = tempAudio ? ' (Voice Note Attached)' : '';
      const updatedLogs = addActivityLog('CALL', details + noteSuffix, 'CONNECTED', tempAudio || undefined);
      
      const now = new Date();
      let computedYmd = formData.followUpDate;
      if (isoDate) {
        computedYmd = toLocalYMD(new Date(isoDate));
        setManualFollowUpDate(computedYmd);
      }

      const updatedCustomer = { 
          ...formData, 
          activityLogs: updatedLogs,
          promisedPaymentDate: isoDate,
          followUpDate: computedYmd,
          followUpDuration: days ?? formData.followUpDuration,
          followUpSetAt: days !== null ? now.toISOString() : formData.followUpSetAt
      };
      
      setFormData(updatedCustomer);
      onUpdate(updatedCustomer);
      
      setShowPostCallSheet(false);
      setCallFlowStep('OUTCOME');
      setTempAudio(null);
      setAutoDetected(null);
  };

  const handleDurationSelect = (days: number) => {
    const now = new Date();
    const target = new Date();
    target.setDate(target.getDate() + days);
    target.setHours(12, 0, 0, 0);
    const ymd = toLocalYMD(target);

    if (isEditing) {
      setManualFollowUpDate(ymd);
      setFormData(prev => ({
        ...prev,
        followUpDuration: days,
        followUpSetAt: now.toISOString(),
        followUpDate: ymd,
        promisedPaymentDate: target.toISOString()
      }));
      return;
    }

    const updatedLogs = addActivityLog('UPDATE', `Set follow-up duration to ${days} days (${formatDate(ymd)})`);
    const updatedCustomer = { 
      ...formData, 
      followUpDuration: days,
      followUpSetAt: now.toISOString(),
      followUpDate: ymd,
      promisedPaymentDate: target.toISOString(),
      activityLogs: updatedLogs
    };

    setManualFollowUpDate(ymd);
    setFormData(updatedCustomer);
    onUpdate(updatedCustomer);
  };

  const handleManualFollowUpDateChange = (ymd: string) => {
    setManualFollowUpDate(ymd);
    if (isEditing) {
      if (!ymd) {
        setFormData(prev => ({
          ...prev,
          followUpDate: undefined,
          promisedPaymentDate: undefined,
          followUpDuration: undefined,
          followUpSetAt: undefined
        }));
        return;
      }
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
      if (match) {
        const targetDate = new Date(parseInt(match[1], 10), parseInt(match[2], 10) - 1, parseInt(match[3], 10), 12, 0, 0, 0);
        if (!isNaN(targetDate.getTime())) {
          setFormData(prev => ({
            ...prev,
            followUpDate: ymd,
            promisedPaymentDate: targetDate.toISOString(),
            followUpDuration: undefined,
            followUpSetAt: undefined
          }));
        }
      }
    }
  };

  const handleManualFollowUpDateSave = () => {
    if (!manualFollowUpDate) return;
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(manualFollowUpDate.trim());
    if (!match) return;

    const y = parseInt(match[1], 10);
    const m = parseInt(match[2], 10) - 1;
    const d = parseInt(match[3], 10);
    const targetDate = new Date(y, m, d, 12, 0, 0, 0);
    if (isNaN(targetDate.getTime())) return;

    const readable = formatDate(manualFollowUpDate);
    const updatedLogs = addActivityLog('UPDATE', `Set follow-up date to ${readable}`);
    const updatedCustomer: Customer = {
      ...formData,
      followUpDate: manualFollowUpDate,
      promisedPaymentDate: targetDate.toISOString(),
      followUpDuration: undefined,
      followUpSetAt: undefined,
      activityLogs: updatedLogs
    };

    setFormData(updatedCustomer);
    onUpdate(updatedCustomer);
  };

  const handleClearFollowUpDate = () => {
    setManualFollowUpDate('');
    if (isEditing) {
      setFormData(prev => ({
        ...prev,
        followUpDate: undefined,
        promisedPaymentDate: undefined,
        followUpDuration: undefined,
        followUpSetAt: undefined
      }));
      return;
    }
    const updatedLogs = addActivityLog('UPDATE', 'Cleared follow-up date');
    const updatedCustomer: Customer = {
      ...formData,
      followUpDate: undefined,
      promisedPaymentDate: undefined,
      followUpDuration: undefined,
      followUpSetAt: undefined,
      activityLogs: updatedLogs
    };
    setFormData(updatedCustomer);
    onUpdate(updatedCustomer);
  };

  const handleGenerateMessage = async () => {
    setIsLoadingAi(true);
    // PASS SETTINGS so AI includes UPI context
    const msg = await generatePaymentReminder(formData, language, settings);
    setAiMessage(msg);
    setIsLoadingAi(false);
    
    // Log AI usage
    const updatedLogs = addActivityLog('AI', 'Generated AI Payment Reminder');
    const updatedCustomer = { ...formData, activityLogs: updatedLogs };
    setFormData(updatedCustomer);
    onUpdate(updatedCustomer);
  };
  
  const handleWhatsapp = () => {
     if (phoneNumbers.length === 0) {
         alert("No phone number available");
         return;
     }
     
     // Use smart formatted number
     const cleanPhone = getSmartWhatsappNumber(phoneNumbers[0]);
     
     let text = aiMessage || `Hello ${formData.name}, this is a reminder regarding your balance of ${settings.currencySymbol}${formData.balance}.`;
     
     if (settings.upiId) {
       const amount = formData.balance * settings.conversionRate;
       const upiLink = `upi://pay?pa=${settings.upiId}&pn=${encodeURIComponent(settings.merchantName || 'SMES')}&am=${amount}&cu=${settings.currencyCode || 'INR'}`;
       text += `\n\n💰 *Pay Now (GPay/UPI)*: ${upiLink}`;
     }

     const url = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(text)}`;
     window.open(url, '_blank');
  };

  const mapLink = formData.location 
    ? `https://www.google.com/maps/search/?api=1&query=${formData.location.lat},${formData.location.lng}` 
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(formData.address)}`;

  const formatMoney = (val: number) => {
    return (val * settings.conversionRate).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  };

  const upiLink = useMemo(() => {
    if (!settings.upiId) return '';
    const amount = (paymentAmount * settings.conversionRate).toFixed(2);
    return `upi://pay?pa=${settings.upiId}&pn=${encodeURIComponent(settings.merchantName || 'SMES')}&am=${amount}&cu=${settings.currencyCode || 'INR'}`;
  }, [paymentAmount, settings]);

  const qrCodeUrl = useMemo(() => {
     if(!upiLink) return '';
     return `https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=${encodeURIComponent(upiLink)}`;
  }, [upiLink]);

  const handleSharePaymentDetails = (method: 'WHATSAPP' | 'SMS' | 'SHARE') => {
      const text = `*Payment Request from ${settings.merchantName || 'SMES'}*\n` +
      `----------------------------\n` +
      `Customer: ${formData.name}\n` +
      `Item: ${formData.itemTaken}\n` +
      `Date: ${formatDate(new Date().toISOString())}\n` +
      `----------------------------\n` +
      `Total Balance: ${settings.currencySymbol}${formatMoney(formData.balance)}\n` +
      `*Paying Amount: ${settings.currencySymbol}${formatMoney(paymentAmount)}*\n` +
      `----------------------------\n` +
      `Pay to UPI ID: ${settings.upiId}\n\n` +
      `Tap to Pay: ${upiLink}`;

      if (method === 'SHARE' && navigator.share) {
         navigator.share({
           title: 'Payment Request',
           text: text,
           url: upiLink
         }).catch(console.error);
      } else if (method === 'WHATSAPP') {
         if (phoneNumbers.length > 0) {
            const cleanPhone = getSmartWhatsappNumber(phoneNumbers[0]);
            window.open(`https://wa.me/${cleanPhone}?text=${encodeURIComponent(text)}`, '_blank');
         } else {
             window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
         }
      } else if (method === 'SMS') {
          const smsBody = `Pay ${settings.currencySymbol}${formatMoney(paymentAmount)} to UPI: ${settings.upiId} for ${formData.itemTaken}.`;
          const cleanPhone = phoneNumbers.length > 0 ? phoneNumbers[0].replace(/\D/g, '') : '';
          window.location.href = `sms:${cleanPhone}?body=${encodeURIComponent(smsBody)}`;
      }
  };

  const combinedHistory = useMemo(() => {
    const logs = [...(formData.activityLogs || [])];
    if (formData.callHistory && formData.callHistory.length > 0) {
       formData.callHistory.forEach(legacy => {
          const exists = logs.some(l => l.timestamp === legacy.date && l.type === 'CALL');
          if (!exists) {
            logs.push({
               id: legacy.id,
               type: 'CALL',
               userId: 'legacy',
               userName: 'Previous System',
               timestamp: legacy.date,
               details: legacy.notes || 'Outgoing Call',
               callOutcome: 'CONNECTED' 
            });
          }
       });
    }
    return logs.sort((a,b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  }, [formData.activityLogs, formData.callHistory]);

  const handleDownloadAudio = (base64Data: string, fileName: string) => {
     const link = document.createElement('a');
     link.href = base64Data;
     link.download = fileName + '.webm';
     document.body.appendChild(link);
     link.click();
     document.body.removeChild(link);
  };

  return (
    <div className="bg-white min-h-screen pb-20 relative">
      
      {/* 
        ========================================
        SMART CALL SESSION COMPANION MODE
        ========================================
      */}
      {isCallSessionActive && (
        <div className="fixed inset-0 z-[100] bg-slate-950 text-white flex flex-col animate-fade-in select-none">
           {/* Top Stats & Header */}
           <div className="pt-8 px-6 pb-6 bg-gradient-to-b from-slate-900 to-slate-950 relative border-b border-slate-800">
              
              {/* Minimize Button */}
              <button 
                onClick={() => setIsCallSessionActive(false)}
                className="absolute top-4 right-4 p-2.5 bg-white/10 rounded-full text-white/80 hover:bg-white/20 hover:text-white transition-colors"
                title="Minimize Overlay"
              >
                 <Minimize2 size={20} />
              </button>

              {/* Status & Timer */}
              <div className="flex items-center justify-between mb-4 pr-12">
                 <div className="flex items-center gap-2">
                    <span className="relative flex h-3 w-3">
                       <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                       <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-500"></span>
                    </span>
                    <span className="text-emerald-400 font-bold text-xs uppercase tracking-wider">In-App Live Call Active</span>
                 </div>
                 <div className="text-2xl font-mono font-bold text-emerald-300 bg-emerald-950/80 border border-emerald-800/50 px-3 py-1 rounded-full shadow-inner">
                    {formatCallTimer(callTimerSeconds)}
                 </div>
              </div>

              {/* Customer Avatar & Name */}
              <div className="flex items-center gap-4 mb-4">
                 <div className="relative">
                    <div className="w-16 h-16 rounded-full bg-slate-800 overflow-hidden border-2 border-emerald-500/50 shadow-xl flex items-center justify-center">
                       {formData.imageUrl ? (
                         <img src={formData.imageUrl} className="w-full h-full object-cover" />
                       ) : (
                         <span className="text-2xl font-bold text-slate-300">{formData.name ? formData.name[0].toUpperCase() : 'C'}</span>
                       )}
                    </div>
                    <span className="absolute -bottom-1 -right-1 bg-emerald-500 text-slate-950 p-1 rounded-full">
                       <Phone size={12} fill="currentColor" />
                    </span>
                 </div>
                 <div className="flex-1 min-w-0">
                    <h2 className="text-2xl font-bold text-white truncate leading-tight">{formData.name}</h2>
                    <p className="text-lg text-emerald-400 font-mono tracking-wide">{activeCallNumber}</p>
                 </div>
              </div>

              {/* Financial Quick Badge */}
              <div className="grid grid-cols-2 gap-3 bg-slate-900/90 border border-slate-800 p-3 rounded-2xl">
                 <div>
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">Balance Due</span>
                    <span className="text-lg font-black text-rose-400">{settings.currencySymbol}{formatMoney(formData.balance)}</span>
                 </div>
                 <div>
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">Item Purchased</span>
                    <span className="text-xs font-bold text-slate-200 truncate block">{formData.itemTaken || 'No Item'}</span>
                 </div>
              </div>
           </div>

           {/* In-Call Controls & Dialpad Area */}
           <div className="flex-1 bg-slate-900 p-6 flex flex-col justify-between overflow-y-auto custom-scrollbar">
              
              {/* Dialpad Overlay or Control Grid */}
              {showKeypad ? (
                 <div className="bg-slate-950 p-4 rounded-3xl border border-slate-800 shadow-2xl space-y-4 animate-scale-in">
                    <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                       <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">In-Call Dialpad</span>
                       <button onClick={() => setShowKeypad(false)} className="text-slate-400 hover:text-white p-1">
                          <X size={18} />
                       </button>
                    </div>
                    <div className="text-2xl font-mono text-center tracking-widest text-emerald-400 min-h-[36px] bg-slate-900 p-2 rounded-xl border border-slate-800">
                       {dtmfDigits || <span className="text-slate-600 text-sm">Press numbers below</span>}
                    </div>
                    <div className="grid grid-cols-3 gap-3 max-w-xs mx-auto">
                       {['1','2','3','4','5','6','7','8','9','*','0','#'].map((key) => (
                          <button 
                            key={key} 
                            onClick={() => setDtmfDigits(prev => prev + key)}
                            className="h-12 bg-slate-800 hover:bg-slate-700 active:bg-emerald-600 text-white font-bold text-xl rounded-2xl flex items-center justify-center transition-colors shadow-sm"
                          >
                             {key}
                          </button>
                       ))}
                    </div>
                    {dtmfDigits && (
                       <button onClick={() => setDtmfDigits('')} className="w-full text-xs text-rose-400 hover:underline text-center">
                          Clear Dialpad Input
                       </button>
                    )}
                 </div>
              ) : (
                 <div className="space-y-6">
                    {/* In-Call Action Grid */}
                    <div className="grid grid-cols-3 gap-4 max-w-sm mx-auto">
                       {/* Mute Button */}
                       <button 
                         onClick={() => setIsMuted(!isMuted)}
                         className={`flex flex-col items-center justify-center p-4 rounded-2xl border transition-all ${
                            isMuted ? 'bg-rose-600 border-rose-500 text-white shadow-lg shadow-rose-950' : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                         }`}
                       >
                          {isMuted ? <MicOff size={24} /> : <Mic size={24} />}
                          <span className="text-xs font-bold mt-2">{isMuted ? 'Muted' : 'Mute'}</span>
                       </button>

                       {/* Keypad Button */}
                       <button 
                         onClick={() => setShowKeypad(true)}
                         className="flex flex-col items-center justify-center p-4 rounded-2xl bg-slate-800 border border-slate-700 text-slate-200 hover:bg-slate-700 transition-all"
                       >
                          <Grid size={24} />
                          <span className="text-xs font-bold mt-2">Keypad</span>
                       </button>

                       {/* Speaker Button */}
                       <button 
                         onClick={() => setIsSpeakerOn(!isSpeakerOn)}
                         className={`flex flex-col items-center justify-center p-4 rounded-2xl border transition-all ${
                            isSpeakerOn ? 'bg-emerald-600 border-emerald-500 text-white shadow-lg shadow-emerald-950' : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                         }`}
                       >
                          {isSpeakerOn ? <Volume2 size={24} /> : <VolumeX size={24} />}
                          <span className="text-xs font-bold mt-2">{isSpeakerOn ? 'Speaker On' : 'Speaker'}</span>
                       </button>

                       {/* Hold Button */}
                       <button 
                         onClick={() => setIsHold(!isHold)}
                         className={`flex flex-col items-center justify-center p-4 rounded-2xl border transition-all ${
                            isHold ? 'bg-amber-600 border-amber-500 text-white shadow-lg shadow-amber-950' : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                         }`}
                       >
                          {isHold ? <Play size={24} /> : <Pause size={24} />}
                          <span className="text-xs font-bold mt-2">{isHold ? 'On Hold' : 'Hold'}</span>
                       </button>

                       {/* Record / Voice Note Status */}
                       <button 
                         onClick={isRecording ? handleStopRecordingManual : handleCallRecordingStart}
                         className={`flex flex-col items-center justify-center p-4 rounded-2xl border transition-all ${
                            isRecording ? 'bg-red-900/50 border-red-600 text-red-300 animate-pulse' : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                         }`}
                       >
                          <Activity size={24} className={isRecording ? 'text-red-400' : ''} />
                          <span className="text-xs font-bold mt-2">{isRecording ? 'Rec On' : 'Record'}</span>
                       </button>

                       {/* WhatsApp Quick Note */}
                       <a 
                         href={`https://wa.me/${getSmartWhatsappNumber(activeCallNumber || '')}`}
                         target="_blank"
                         rel="noopener noreferrer"
                         className="flex flex-col items-center justify-center p-4 rounded-2xl bg-slate-800 border border-slate-700 text-emerald-400 hover:bg-slate-700 transition-all"
                       >
                          <MessageSquare size={24} />
                          <span className="text-xs font-bold mt-2 text-slate-200">WhatsApp</span>
                       </a>
                    </div>

                    {/* In-Call Note Box */}
                    <div className="bg-slate-950 p-4 rounded-2xl border border-slate-800">
                       <label className="text-[11px] font-bold uppercase text-slate-400 tracking-wider block mb-2 flex items-center justify-between">
                          <span>In-Call Quick Notes</span>
                          <span className="text-[10px] text-slate-500">Auto-saved to customer profile</span>
                       </label>
                       <textarea 
                          value={inCallNote}
                          onChange={(e) => setInCallNote(e.target.value)}
                          placeholder="Type payment promise, customer response, or call notes here..."
                          rows={2}
                          className="w-full bg-slate-900 text-white text-sm p-3 rounded-xl border border-slate-800 focus:border-emerald-500 outline-none resize-none placeholder-slate-600"
                       />
                    </div>
                 </div>
              )}

              {/* Live AI Audio Visualizer Status */}
              <div className="mt-4 bg-slate-950 p-3 rounded-2xl border border-slate-800 flex items-center justify-between text-xs">
                 <div className="flex items-center gap-2">
                    <span className={`w-2.5 h-2.5 rounded-full ${isRecording ? 'bg-red-500 animate-ping' : 'bg-slate-600'}`}></span>
                    <span className="text-slate-300 font-medium">
                       {isRecording ? 'AI Audio Live Capture (Speaker Recommended)' : 'AI Recording Paused'}
                    </span>
                 </div>
                 {isRecording && (
                    <div className="flex gap-1 items-center">
                       <span className="w-1 h-3 bg-emerald-500 animate-bounce" style={{ animationDelay: '0ms' }}></span>
                       <span className="w-1 h-4 bg-emerald-400 animate-bounce" style={{ animationDelay: '150ms' }}></span>
                       <span className="w-1 h-2 bg-emerald-500 animate-bounce" style={{ animationDelay: '300ms' }}></span>
                    </div>
                 )}
              </div>
           </div>

           {/* End Call Action Footer */}
           <div className="bg-slate-950 p-5 border-t border-slate-800 pb-8">
              <button 
                onClick={endCallSession}
                className="w-full bg-rose-600 hover:bg-rose-700 active:scale-98 text-white py-4 rounded-2xl font-bold text-xl shadow-2xl shadow-rose-950 transition-all flex items-center justify-center gap-3 border border-rose-500"
              >
                 <PhoneOff size={26} /> End Call
              </button>
           </div>
        </div>
      )}

      {/* NEW: Phone Number Selection Menu (Missing Fix) */}
      {showPhoneMenu && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4 animate-fade-in">
           <div className="bg-white w-full max-w-xs rounded-2xl p-4 shadow-xl">
              <div className="flex justify-between items-center mb-4">
                <h3 className="font-bold text-lg text-gray-800">Select Number</h3>
                <button onClick={() => setShowPhoneMenu(false)} className="p-1 rounded-full hover:bg-gray-100 text-gray-500"><X size={20}/></button>
              </div>
              <div className="space-y-2 max-h-[60vh] overflow-y-auto">
                 {phoneNumbers.map((num, i) => (
                    <button 
                       key={i}
                       onClick={() => initiateCall(num)}
                       className="w-full p-4 bg-gray-50 hover:bg-green-50 text-gray-800 hover:text-green-700 font-bold rounded-xl flex items-center justify-between border border-gray-100 transition-colors"
                    >
                       <span className="text-lg">{num}</span> 
                       <div className="w-8 h-8 rounded-full bg-green-100 flex items-center justify-center text-green-600">
                          <Phone size={16} />
                       </div>
                    </button>
                 ))}
              </div>
              <button onClick={() => setShowPhoneMenu(false)} className="mt-4 w-full py-3 text-gray-500 font-medium hover:bg-gray-50 rounded-xl">Cancel</button>
           </div>
        </div>
      )}

      {/* Manual Payment Entry Modal */}
      {showManualEntry && (
         <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm animate-fade-in">
             <div className="bg-white w-full max-w-sm rounded-t-3xl sm:rounded-3xl p-6 shadow-2xl animate-slide-up">
                 <div className="flex justify-between items-center mb-6">
                     <h3 className="text-xl font-bold text-gray-800">Record Payment</h3>
                     <button onClick={() => setShowManualEntry(false)} className="p-2 bg-gray-100 rounded-full text-gray-600 hover:bg-gray-200">
                         <X size={20} />
                     </button>
                 </div>
                 
                 {/* Amount Input */}
                 <div className="mb-6">
                    <label className="text-xs font-bold text-gray-400 uppercase mb-2 block">Amount Received</label>
                    <div className="relative">
                       <span className="absolute left-4 top-4 text-2xl font-bold text-gray-400">{settings.currencySymbol}</span>
                       <input 
                          type="number" 
                          value={paymentEntryAmount}
                          onChange={(e) => setPaymentEntryAmount(e.target.value)}
                          className="w-full pl-10 pr-4 py-3 text-3xl font-bold text-gray-800 border-b-2 border-gray-200 focus:border-emerald-500 outline-none bg-transparent"
                          placeholder="0"
                          autoFocus
                       />
                    </div>
                 </div>

                 {/* Quick Presets */}
                 <div className="flex gap-2 mb-6 overflow-x-auto no-scrollbar pb-2">
                    {[100, 200, 500, 1000, 2000].map(amt => (
                       <button 
                          key={amt}
                          onClick={() => setPaymentEntryAmount(amt.toString())}
                          className="px-4 py-2 bg-emerald-50 text-emerald-700 font-bold rounded-full border border-emerald-100 hover:bg-emerald-100 whitespace-nowrap shadow-sm"
                       >
                          +{amt}
                       </button>
                    ))}
                    <button 
                       onClick={() => setPaymentEntryAmount(formData.balance.toString())}
                       className="px-4 py-2 bg-blue-50 text-blue-700 font-bold rounded-full border border-blue-100 hover:bg-blue-100 whitespace-nowrap shadow-sm"
                    >
                       Full Due
                    </button>
                 </div>

                 {/* Action */}
                 <button 
                     onClick={() => {
                         handleManualPayment(); 
                         setShowManualEntry(false);
                     }}
                     className="w-full py-4 bg-emerald-600 text-white rounded-xl font-bold text-lg shadow-lg hover:bg-emerald-700 flex items-center justify-center gap-2"
                 >
                     <CheckCircle size={20} /> Confirm Payment
                 </button>
             </div>
         </div>
      )}

      {/* Payment / G-Pay Modal */}
      {showPaymentModal && (
         <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-fade-in overflow-y-auto">
             <div className="bg-white w-full max-w-sm rounded-3xl p-6 shadow-2xl animate-scale-in relative my-auto">
                <button 
                  onClick={() => setShowPaymentModal(false)}
                  className="absolute top-4 right-4 p-2 bg-gray-100 rounded-full text-gray-500 hover:bg-gray-200 z-10"
                >
                   <X size={20} />
                </button>
                {/* ... existing content ... */}
                <div className="text-center mb-6 mt-2">
                   <h3 className="font-bold text-2xl text-gray-800 flex items-center justify-center gap-2">
                      <QrCode className="text-blue-600" /> {t.scanToPay}
                   </h3>
                   <p className="text-gray-500 text-sm mt-1">{settings.merchantName || 'SMES Merchant'}</p>
                </div>

                {settings.upiId ? (
                   <div className="space-y-6">
                      <div className="bg-gray-50 rounded-xl p-4 text-sm space-y-2 border border-gray-100 shadow-inner">
                          <div className="flex justify-between items-center">
                              <span className="text-gray-500">Customer</span>
                              <span className="font-bold text-gray-900 truncate max-w-[150px]">{formData.name}</span>
                          </div>
                          <div className="flex justify-between items-center">
                              <span className="text-gray-500">Total Balance</span>
                              <span className="font-bold text-gray-700">{settings.currencySymbol}{formatMoney(formData.balance)}</span>
                          </div>
                      </div>
                      
                      <div>
                         <label className="block text-xs font-bold text-blue-600 uppercase mb-1 ml-1 tracking-wider">Amount to Collect</label>
                         <div className="relative">
                            <span className="absolute left-4 top-3.5 text-gray-400 font-bold text-lg">{settings.currencySymbol}</span>
                            <input 
                              type="number" 
                              value={paymentAmount}
                              onChange={(e) => setPaymentAmount(parseFloat(e.target.value) || 0)}
                              className="w-full pl-10 pr-4 py-3 bg-white border-2 border-blue-100 rounded-xl focus:border-blue-500 focus:ring-4 focus:ring-blue-50 outline-none font-bold text-2xl text-gray-800 transition-all shadow-sm"
                            />
                         </div>
                      </div>

                      <div className="flex flex-col items-center">
                         <div className="bg-white p-3 rounded-2xl border-2 border-dashed border-gray-300 shadow-sm relative group">
                            <img src={qrCodeUrl} alt="UPI QR" className="w-48 h-48 object-contain mix-blend-multiply" />
                            <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity bg-white/80 backdrop-blur-sm rounded-xl">
                               <span className="font-bold text-gray-600 text-sm">Scan with GPay/PhonePe</span>
                            </div>
                         </div>
                         <p className="text-xs text-gray-400 mt-2 font-mono">{settings.upiId}</p>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                         <button onClick={() => handleSharePaymentDetails('WHATSAPP')} className="bg-[#25D366] text-white py-3 rounded-xl font-bold hover:bg-[#128C7E] flex items-center justify-center gap-2 shadow-lg shadow-green-100 transition-transform active:scale-95"><Share2 size={18} /> WhatsApp</button>
                         <a href={upiLink} className="bg-blue-600 text-white py-3 rounded-xl font-bold hover:bg-blue-700 flex items-center justify-center gap-2 shadow-lg shadow-blue-100 transition-transform active:scale-95"><CreditCard size={18} /> Open App</a>
                      </div>
                   </div>
                ) : (
                   <div className="bg-red-50 text-red-600 p-6 rounded-2xl text-center border border-red-100"><p className="font-bold">{t.upiNotConfigured}</p></div>
                )}
             </div>
         </div>
      )}

      {/* Header */}
      <div className="sticky top-0 z-10 bg-white border-b shadow-sm px-4 py-3 flex items-center justify-between">
        <button onClick={onBack} className="p-2 -ml-2 text-gray-600 hover:bg-gray-100 rounded-full min-w-[44px] min-h-[44px] flex items-center justify-center">
          <ArrowLeft size={24} />
        </button>
        <h1 className="text-lg font-bold text-gray-800 truncate max-w-[200px]">
          {isNewCustomer ? 'Add New Customer' : isEditing ? t.editCustomer : t.customerProfile}
        </h1>
        <button 
          onClick={() => isEditing ? handleSave() : setIsEditing(true)}
          className={`px-4 py-2 min-h-[44px] rounded-lg text-sm font-bold transition-colors whitespace-nowrap ${
            isEditing 
              ? 'bg-brand-600 text-white hover:bg-brand-700' 
              : 'text-brand-600 hover:bg-brand-50'
          }`}
        >
          {isEditing ? <span className="flex items-center gap-1"><Save size={16} /> {t.save}</span> : t.edit}
        </button>
      </div>

      <div className="p-4 space-y-6">
        {formError && (
          <div className="bg-rose-50 border border-rose-200 text-rose-700 px-3.5 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-between gap-2">
            <span>{formError}</span>
            <button onClick={() => setFormError(null)} className="text-rose-500 hover:text-rose-700 p-1">
              <X size={14} />
            </button>
          </div>
        )}

        {/* Profile Image */}
        <div className="flex flex-col items-center relative">
          <div className="relative w-32 h-32 mb-4 group">
            {formData.imageUrl ? (
              <img src={formData.imageUrl} alt={formData.name || 'Customer'} className="w-full h-full object-cover rounded-full border-4 border-gray-100 shadow-lg" />
            ) : (
              <div className="w-full h-full rounded-full bg-brand-100 flex items-center justify-center text-brand-600 border-4 border-white shadow-lg text-3xl font-extrabold">
                {formData.sNo ? `#${formData.sNo}` : <User size={48} />}
              </div>
            )}
            
            {isEditing && (
              <>
                <label className="absolute bottom-0 right-0 bg-brand-600 text-white p-2.5 rounded-full shadow-lg cursor-pointer hover:bg-brand-700 transition-colors z-10">
                  <Camera size={20} />
                  <input type="file" className="hidden" accept="image/*" onChange={handleImageUpload} />
                </label>
                
                {formData.imageUrl && (
                  <button 
                    type="button"
                    onClick={handleRemoveImage}
                    className="absolute bottom-0 left-0 bg-red-500 text-white p-2.5 rounded-full shadow-lg hover:bg-red-600 transition-colors z-10"
                    title="Remove Photo"
                  >
                    <X size={20} />
                  </button>
                )}
              </>
            )}
          </div>
          
          {/* Smart Map Navigator (Floating Right of Profile) */}
          {!isEditing && (
             <a 
               href={mapLink}
               target="_blank" 
               rel="noopener noreferrer"
               className="absolute right-2 top-20 p-3 bg-white border border-gray-100 text-blue-600 rounded-full shadow-lg hover:bg-blue-50 z-10 transition-transform active:scale-95"
               title={t.map}
             >
                <Navigation size={22} fill="currentColor" className="text-blue-500" />
             </a>
          )}
          
          {isEditing ? (
            <div className="w-full space-y-3">
              {/* Customer Name Input + Live Voice Auto-Typing Mic */}
              <div>
                <div className="flex items-center gap-2">
                  <input 
                    type="text" 
                    name="name" 
                    value={formData.name} 
                    onChange={(e) => {
                      handleChange(e);
                      if (formError) setFormError(null);
                    }}
                    className="flex-1 text-xl font-bold text-slate-900 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 focus:border-brand-600 focus:bg-white focus:ring-2 focus:ring-brand-100 focus:outline-none transition-all"
                    placeholder={t.customerName}
                    autoFocus={isNewCustomer}
                  />
                  <button
                    type="button"
                    onClick={handleToggleNameMic}
                    className={`w-12 h-12 min-w-[48px] min-h-[48px] rounded-xl flex items-center justify-center transition-all shrink-0 border shadow-sm ${
                      isNameListening
                        ? 'bg-rose-600 text-white border-rose-600 ring-4 ring-rose-100'
                        : 'bg-sky-50 text-sky-700 border-sky-200 hover:bg-sky-100'
                    }`}
                    title={isNameListening ? 'Stop voice typing' : 'Speak customer name to auto-type'}
                    aria-label={isNameListening ? 'Stop voice typing' : 'Speak customer name to auto-type'}
                  >
                    {isNameListening ? <MicOff size={20} /> : <Mic size={20} />}
                  </button>
                </div>
                {isNameListening && (
                  <p className="mt-1.5 text-xs font-semibold text-rose-600 flex items-center gap-1.5">
                    <Mic size={13} /> Listening... speak customer name to auto-type
                  </p>
                )}
                {nameVoiceError && (
                  <p className="mt-1.5 text-xs font-medium text-rose-600">{nameVoiceError}</p>
                )}
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 flex flex-col">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">S.No</span>
                  <input 
                    type="text" 
                    name="sNo" 
                    value={formData.sNo || ''} 
                    onChange={handleChange}
                    className="text-sm font-bold text-slate-800 bg-transparent focus:outline-none tabular-nums"
                    placeholder="#"
                  />
                </div>
                <div className="col-span-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 flex flex-col">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Phone Number</span>
                  <input 
                    name="phone" 
                    type="tel"
                    value={formData.phone} 
                    onChange={handleChange} 
                    className="text-sm font-bold text-slate-800 bg-transparent focus:outline-none tabular-nums" 
                    placeholder="Phone (comma separated)"
                  />
                </div>
              </div>
            </div>
          ) : (
            <div className="text-center">
              <h2 className="text-2xl font-bold text-gray-900">{formData.name}</h2>
              {formData.sNo && (
                <span className="inline-block mt-1 px-2 py-0.5 bg-gray-100 text-gray-500 text-xs rounded-full tabular-nums">
                  #{formData.sNo}
                </span>
              )}
              <div className="text-gray-500 text-sm mt-1 flex flex-col items-center">
                 {phoneNumbers.length > 0 ? (
                   phoneNumbers.map((num, i) => <span key={i}>{num}{i < phoneNumbers.length - 1 ? ',' : ''}</span>)
                 ) : (
                   <span>{formData.phone}</span>
                 )}
              </div>
              {(formData.createdByName || formData.updatedByName) && (
                <p className="text-xs text-slate-400 mt-1.5">
                  Added by <span className="font-medium text-slate-600">{formData.createdByName || formData.updatedByName}</span>
                  {formData.updatedByName && formData.createdByName && formData.updatedByName !== formData.createdByName && (
                    <> · Updated by <span className="font-medium text-slate-600">{formData.updatedByName}</span></>
                  )}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Quick Actions (Call/Pay) */}
        {!isEditing && (
          <div className="grid grid-cols-2 gap-4">
            <button 
              onClick={handleCallClick}
              className="flex items-center justify-center gap-2 bg-green-500 text-white py-3 rounded-xl font-bold shadow-lg hover:bg-green-600 transition-transform active:scale-95 cursor-pointer"
            >
              <Phone size={20} /> {t.callNow}
            </button>
            <button 
              onClick={() => setShowPaymentModal(true)}
              className="flex items-center justify-center gap-2 bg-blue-600 text-white py-3 rounded-xl font-bold shadow-lg hover:bg-blue-700 transition-transform active:scale-95"
            >
              <QrCode size={20} /> Pay / QR
            </button>
          </div>
        )}

        {/* Last Date Alert Banner */}
        {isDeadlinePassed(formData) && (() => {
           const dueInfo = getDueDateInfo(formData);
           return (
             <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex items-center gap-3 text-rose-800 shadow-sm">
                <div className="w-10 h-10 rounded-full bg-rose-100 flex items-center justify-center text-rose-600 shrink-0 font-bold">
                   <CalendarClock size={20} />
                </div>
                <div>
                   <p className="text-xs font-bold text-rose-700">Last Date Reached</p>
                   <p className="text-xs text-rose-600 font-medium">
                     {dueInfo
                       ? `Last Date: ${dueInfo.formattedWithDay}. Balance is overdue.`
                       : 'The Last Date for this customer has been reached. Balance is overdue.'}
                   </p>
                </div>
             </div>
           );
        })()}

        {/* Financial Details Card */}
        <div className="bg-slate-50 p-5 rounded-2xl border border-slate-100 shadow-sm relative overflow-hidden">
          <h3 className="text-sm uppercase tracking-wide text-slate-500 font-bold mb-4 flex items-center gap-2">
            <CreditCard size={16} /> {t.emiDetails}
          </h3>
          
          {/* Promised / Due Date Badge */}
          {(formData.followUpDate || formData.promisedPaymentDate) && (() => {
             const dueInfo = getDueDateInfo(formData);
             return (
               <div className={`absolute top-0 right-0 px-4 py-2 rounded-bl-2xl text-xs font-bold flex items-center gap-1 shadow-sm ${
                 isDeadlinePassed(formData)
                   ? 'bg-rose-100 text-rose-800'
                   : 'bg-yellow-100 text-yellow-800'
               }`}>
                  <CalendarClock size={14} /> 
                  {dueInfo ? dueInfo.formattedWithDay : formatDate(formData.followUpDate || formData.promisedPaymentDate)}
               </div>
             );
          })()}

          <div className="space-y-4">
            <div className="flex justify-between items-center border-b border-slate-200 pb-2 gap-3">
              <span className="text-gray-600 shrink-0">{t.itemTaken}</span>
              {isEditing ? (
                <input name="itemTaken" value={formData.itemTaken} onChange={handleChange} placeholder="Item / Product" className="text-right bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-sm font-medium w-44 focus:border-brand-500 focus:outline-none" />
              ) : (
                <span className="font-semibold text-gray-900 text-right">{formData.itemTaken || '-'}</span>
              )}
            </div>

            <div className="flex justify-between items-center border-b border-slate-200 pb-2 gap-3">
              <span className="text-gray-600 shrink-0">Total Amount</span>
              {isEditing ? (
                <input 
                  name="totalAmount" 
                  type="number" 
                  value={formData.totalAmount} 
                  onChange={handleChange} 
                  className="text-right bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-sm font-bold text-gray-900 w-32 tabular-nums focus:border-brand-500 focus:outline-none" 
                />
              ) : (
                <span className="font-semibold text-gray-900 tabular-nums">{settings.currencySymbol}{formatMoney(formData.totalAmount || 0)}</span>
              )}
            </div>
            
            {/* Balance Edit with Voice Feature */}
            <div className="flex justify-between items-center pb-2 relative">
              <span className="text-gray-600 font-bold shrink-0">{t.balanceDue}</span>
              
              {isEditing ? (
                <div className="flex items-center gap-2">
                   <div className="relative">
                     <input 
                       name="balance" 
                       type="number" 
                       value={formData.balance} 
                       onChange={handleChange} 
                       className="text-right bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-red-600 font-bold w-28 tabular-nums focus:border-brand-500 focus:outline-none" 
                     />
                   </div>
                   
                   {/* Voice Button */}
                   <button 
                     type="button"
                     onClick={isRecording ? handleStopRecordingManual : handleVoiceStart}
                     className={`w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full transition-all ${
                       isRecording ? 'bg-red-500 text-white' : 'bg-brand-100 text-brand-600 hover:bg-brand-200'
                     }`}
                     title="Tap to Speak Balance"
                   >
                     {isRecording ? <MicOff size={16} /> : <Mic size={16} />}
                   </button>
                </div>
              ) : (
                 <span className="font-bold text-red-600 text-xl shrink-0 tabular-nums">{settings.currencySymbol}{formatMoney(formData.balance)}</span>
              )}
            </div>
            
            {/* Voice Recognition Feedback */}
            {isEditing && (isRecording || recognitionText) && (
               <div className="bg-gray-100 p-2 rounded text-xs text-gray-600 mt-2 text-right">
                  {isRecording ? "Listening..." : `Recognized: "${recognitionText}"`}
               </div>
            )}
             {isEditing && tempAudio && (
               <div className="text-right text-xs text-green-600 font-bold flex items-center justify-end gap-1 mt-1">
                 <CheckCircle size={12}/> Audio Recorded (Will save on 'Save')
               </div>
            )}

            {/* Address Field */}
            <div className="flex justify-between items-start pt-2 border-t border-slate-200">
              <span className="text-gray-600 flex items-center gap-1.5 shrink-0">
                <MapPin className="text-gray-400" size={16} />
                <span>{t.address}</span>
              </span>
              {isEditing ? (
                <div className="flex flex-col items-end gap-1.5 text-right flex-1 ml-4">
                  <textarea 
                    name="address" 
                    value={formData.address} 
                    onChange={handleChange} 
                    placeholder="Customer address"
                    className="w-full bg-white border border-slate-200 rounded-lg p-2 text-right text-sm focus:border-brand-500 focus:outline-none" 
                    rows={2} 
                  />
                  <div className="flex items-center gap-2 flex-wrap justify-end">
                    {formData.location && (
                      <span className="text-[11px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md tabular-nums">
                        GPS: {formData.location.lat.toFixed(4)}, {formData.location.lng.toFixed(4)}
                      </span>
                    )}
                    <button 
                      type="button"
                      onClick={handleGetLocation} 
                      className="text-xs bg-brand-100 text-brand-700 px-3 py-1.5 rounded-full flex items-center gap-1 font-medium hover:bg-brand-200 whitespace-nowrap"
                    >
                      <MapPin size={12} /> {t.setLocation}
                    </button>
                  </div>
                </div>
              ) : (
                <span className="font-semibold text-gray-900 text-right max-w-[65%] leading-snug break-words">
                  {formData.address || '-'}
                </span>
              )}
            </div>

            {/* Date Field */}
            <div className="flex justify-between items-center pt-2 border-t border-slate-200">
              <span className="text-gray-600 flex items-center gap-1.5 shrink-0">
                <Calendar className="text-gray-400" size={16} />
                <span>{t.date}</span>
              </span>
              {isEditing ? (
                <input 
                  type={!formData.date || /^\d{4}-\d{2}-\d{2}$/.test(formData.date) ? 'date' : 'text'}
                  name="date" 
                  value={formData.date} 
                  onChange={handleChange} 
                  className="text-right bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-sm font-semibold text-gray-900 w-40 tabular-nums focus:border-brand-500 focus:outline-none" 
                  placeholder="DD-MM-YYYY" 
                />
              ) : (
                <span className="font-semibold text-gray-900 text-right tabular-nums">
                  {formatDate(formData.date) || '-'}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Follow-up Duration / Last Date (Available in both Edit/Add & View modes) */}
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-bold text-gray-700 flex items-center gap-2">
              <CalendarClock size={18} className="text-brand-600"/> Follow-up Duration / Last Date
            </h3>
            {(formData.followUpDate || formData.promisedPaymentDate || formData.followUpDuration || manualFollowUpDate) && (
              <button
                type="button"
                onClick={handleClearFollowUpDate}
                className="text-[11px] font-semibold text-gray-400 hover:text-red-500 flex items-center gap-1 transition-colors"
                title="Clear follow-up date"
              >
                <X size={13} /> Clear
              </button>
            )}
          </div>

          {/* Manual Date Input */}
          <div className="flex items-center gap-2 mb-3">
            <div className="relative flex-1">
              <input
                type="date"
                value={manualFollowUpDate}
                onChange={(e) => handleManualFollowUpDateChange(e.target.value)}
                className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold text-gray-800 tabular-nums focus:border-brand-500 focus:bg-white focus:ring-2 focus:ring-brand-100 outline-none transition-all"
              />
            </div>
            {!isEditing && (
              <button
                type="button"
                onClick={handleManualFollowUpDateSave}
                disabled={!manualFollowUpDate || manualFollowUpDate === getInitialFollowUpDate(formData)}
                className="px-4 py-2.5 min-h-[44px] bg-brand-600 text-white rounded-xl font-bold text-sm shadow-sm hover:bg-brand-700 disabled:opacity-40 disabled:cursor-not-allowed transition-all active:scale-95 whitespace-nowrap flex items-center gap-1.5"
              >
                <CheckCircle size={15} /> Set Date
              </button>
            )}
          </div>

          {/* Quick Duration Presets */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
            <span className="text-[11px] font-semibold text-gray-400 shrink-0 mr-1">Quick:</span>
            {[1, 2, 5, 7, 30].map(days => (
              <button
                key={days}
                type="button"
                onClick={() => handleDurationSelect(days)}
                className={`px-3 py-1.5 rounded-lg font-bold text-xs transition-all border whitespace-nowrap ${
                  formData.followUpDuration === days
                    ? 'bg-brand-600 text-white border-brand-600'
                    : 'bg-brand-50 text-brand-700 border-brand-100 hover:bg-brand-100'
                }`}
              >
                +{days} {days === 1 ? 'Day' : 'Days'}
              </button>
            ))}
          </div>

          {(formData.followUpDate || formData.promisedPaymentDate || formData.followUpDuration) && (() => {
            const dueInfo = getDueDateInfo(formData);
            return (
              <p className={`text-[11px] font-medium mt-2.5 px-2.5 py-1.5 rounded-lg border inline-flex items-center gap-1.5 tabular-nums ${
                isDeadlinePassed(formData)
                  ? 'text-rose-700 bg-rose-50 border-rose-200'
                  : 'text-brand-700 bg-brand-50/70 border-brand-100'
              }`}>
                <Calendar size={12} />
                {dueInfo
                  ? `Last Date: ${dueInfo.formattedWithDay}`
                  : `Selected: ${formData.followUpDuration} days follow-up`}
              </p>
            );
          })()}
        </div>

        {/* 
           REORDERED SECTIONS:
           1. Activity & History
           2. Payments Section (Recent & Add New)
           3. AI Assistant
        */}
        {!isEditing ? (
          <div className="space-y-6">

            {/* 1. Audit Timeline Section */}
            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
                <button 
                  onClick={() => setShowHistory(!showHistory)}
                  className="w-full p-4 flex items-center justify-between bg-gray-50 hover:bg-gray-100 transition-colors"
                >
                  <span className="font-bold text-gray-700 flex items-center gap-2">
                    <History size={18} className="text-brand-600"/> Activity & History
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="text-xs bg-white border border-gray-200 px-2 py-1 rounded-full text-gray-500">
                      {combinedHistory.length}
                    </span>
                    <span className={`text-gray-400 transition-transform ${showHistory ? 'rotate-180' : ''}`}>▼</span>
                  </div>
                </button>
                
                {showHistory && (
                  <div className="p-4 bg-gray-50 border-t border-gray-100 max-h-80 overflow-y-auto custom-scrollbar">
                    {combinedHistory.length === 0 ? (
                      <p className="text-sm text-gray-400 text-center italic py-2">{t.noCalls}</p>
                    ) : (
                      <div className="space-y-4 pl-2">
                        {combinedHistory.map((log) => {
                          // Determine Icon and Color based on type AND call outcome
                          let icon = <CheckCircle size={14} />;
                          let colorClass = 'bg-gray-100 text-gray-500';
                          
                          if (log.type === 'CALL') {
                             if (log.callOutcome === 'CONNECTED' || !log.callOutcome) {
                                icon = <PhoneIncoming size={14} />;
                                colorClass = 'bg-green-100 text-green-600';
                             } else if (log.callOutcome === 'DECLINED') {
                                icon = <PhoneOff size={14} />;
                                colorClass = 'bg-red-100 text-red-600';
                             } else if (log.callOutcome === 'NO_ANSWER') {
                                icon = <PhoneMissed size={14} />;
                                colorClass = 'bg-orange-100 text-orange-600';
                             }
                          } else if (log.type === 'PAYMENT') {
                             icon = <Wallet size={14} />;
                             colorClass = 'bg-emerald-100 text-emerald-600';
                          } else if (log.type === 'UPDATE') {
                            icon = <Edit3 size={14} />;
                            colorClass = 'bg-blue-100 text-blue-600';
                          } else if (log.type === 'VOICE_UPDATE') {
                            icon = <Mic size={14} />;
                            colorClass = 'bg-pink-50 text-pink-600';
                          } else if (log.type === 'AI') {
                            icon = <Sparkles size={14} />;
                            colorClass = 'bg-purple-100 text-purple-600';
                          } else if (log.type === 'NOTE') {
                            icon = <MessageSquare size={14} />;
                            colorClass = 'bg-yellow-100 text-yellow-600';
                          }

                          return (
                            <div key={log.id} className="flex gap-3 relative">
                               {/* Timeline Line */}
                               <div className="absolute left-[14px] top-8 bottom-[-16px] w-[2px] bg-gray-200 last:hidden"></div>
                               
                               {/* Icon */}
                               <div className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 z-10 border-2 border-white shadow-sm ${colorClass}`}>
                                  {icon}
                                </div>

                               {/* Content */}
                               <div className="flex-1 pb-1">
                                  <div className="flex justify-between items-start">
                                     <p className="text-sm font-bold text-gray-800">
                                       {log.userName || 'Unknown User'}
                                     </p>
                                     <span className="text-[10px] text-gray-400 whitespace-nowrap ml-2">
                                       {new Date(log.timestamp).toLocaleDateString('en-GB').replace(/\//g, '-')} {new Date(log.timestamp).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}
                                     </span>
                                  </div>
                                  <p className="text-xs text-gray-600 mt-0.5 font-medium">{log.details}</p>
                                  
                                  {/* Audio Player if present */}
                                  {log.audioUrl && (
                                    <div className="mt-2 bg-gray-50 border border-gray-100 p-2 rounded-lg flex items-center gap-2">
                                       <div onClick={(e) => { e.stopPropagation(); /* prevent bubbling */ }}>
                                          <audio controls src={log.audioUrl} className="h-6 w-40" />
                                       </div>
                                       <button 
                                          onClick={() => handleDownloadAudio(log.audioUrl!, `voice_note_${log.id}`)}
                                          className="p-1.5 text-blue-500 hover:bg-blue-50 rounded"
                                          title="Download Audio to Cloud/Device"
                                       >
                                          <DownloadCloud size={14} />
                                       </button>
                                    </div>
                                  )}
                                  
                                  {/* Tag */}
                                  <span className={`inline-block text-[10px] px-1.5 py-0.5 rounded mt-1 uppercase tracking-wide font-bold ${
                                    log.callOutcome === 'DECLINED' ? 'bg-red-50 text-red-700' :
                                    log.callOutcome === 'NO_ANSWER' ? 'bg-orange-50 text-orange-700' :
                                    log.type === 'CALL' ? 'bg-green-50 text-green-700' :
                                    log.type === 'PAYMENT' ? 'bg-emerald-50 text-emerald-700' :
                                    log.type === 'UPDATE' ? 'bg-blue-50 text-blue-700' :
                                    log.type === 'VOICE_UPDATE' ? 'bg-pink-50 text-pink-700' :
                                    'bg-gray-100 text-gray-600'
                                  }`}>
                                    {log.callOutcome || log.type}
                                  </span>
                               </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
            </div>

            {/* 2. Payments Section (Recent & Add New) */}
            <div className="space-y-4">
               {/* Recent Payments List (Green Boxes) */}
               <div>
                  <h3 className="text-sm font-bold text-gray-700 mb-2 flex items-center justify-between">
                     <span className="flex items-center gap-2"><Wallet size={16} className="text-emerald-600"/> Recent Payments</span>
                  </h3>
                  {recentPayments.length > 0 ? (
                     <div className="flex gap-2 overflow-x-auto pb-2 no-scrollbar">
                        {recentPayments.map(pay => {
                           const amt = extractAmountFromDetails(pay.details);
                           // Format if it's a valid number
                           const displayAmt = amt === '-' ? '-' : parseFloat(amt).toLocaleString('en-IN');
                           return (
                             <div key={pay.id} className="shrink-0 bg-emerald-100 text-emerald-800 p-3 rounded-lg border border-emerald-200 min-w-[120px] shadow-sm">
                                <div className="font-bold text-lg text-emerald-700">
                                   {settings.currencySymbol}{displayAmt}
                                </div>
                                <div className="text-[10px] uppercase font-bold text-emerald-600 mt-1 flex items-center gap-1">
                                   <Calendar size={10} /> {new Date(pay.timestamp).toLocaleDateString()}
                                </div>
                             </div>
                           );
                        })}
                     </div>
                  ) : (
                     <div className="p-4 bg-gray-50 rounded-xl border border-dashed border-gray-300 text-center text-xs text-gray-400">
                        No payments recorded yet.
                     </div>
                  )}
               </div>

               {/* Add Payment Button */}
               <button 
                  onClick={() => setShowManualEntry(true)}
                  className="w-full py-4 bg-gradient-to-r from-emerald-600 to-teal-600 text-white rounded-xl font-bold shadow-lg hover:shadow-xl transition-all active:scale-95 flex items-center justify-center gap-2"
               >
                  <Plus size={20} /> Add New Payment
               </button>
            </div>

            {/* 3. AI Assistant Section */}
            <div className="bg-gradient-to-r from-violet-50 to-fuchsia-50 p-5 rounded-2xl border border-violet-100 shadow-sm relative overflow-hidden">
                 <h3 className="text-sm font-bold text-violet-800 mb-3 flex items-center gap-2">
                    <Sparkles size={16} /> {t.aiAssistant}
                 </h3>
                 
                 {!aiMessage ? (
                    <button 
                      onClick={handleGenerateMessage}
                      disabled={isLoadingAi}
                      className="w-full bg-white text-violet-700 border border-violet-200 py-3 rounded-xl font-bold shadow-sm hover:bg-violet-50 flex items-center justify-center gap-2 transition-all"
                    >
                       {isLoadingAi ? (
                         <>
                           <div className="animate-spin h-4 w-4 border-2 border-violet-500 border-t-transparent rounded-full"></div>
                           Generating...
                         </>
                       ) : (
                         <>
                           <Sparkles size={18} /> Generate Payment Reminder
                         </>
                       )}
                    </button>
                 ) : (
                    <div className="animate-fade-in">
                       <textarea 
                          value={aiMessage}
                          onChange={(e) => setAiMessage(e.target.value)}
                          className="w-full p-4 text-base font-medium text-indigo-900 border-2 border-indigo-200 rounded-xl bg-indigo-50 mb-4 focus:ring-2 focus:ring-indigo-500 outline-none shadow-inner resize-none placeholder-indigo-300"
                          rows={4}
                          placeholder="AI generated message will appear here..."
                       />
                       <div className="flex gap-2">
                          <button 
                            onClick={handleWhatsapp}
                            className="flex-1 bg-[#25D366] text-white py-3 rounded-xl font-bold shadow-md hover:bg-[#128C7E] flex items-center justify-center gap-2"
                          >
                             <MessageSquare size={18} /> WhatsApp (Pay Link)
                          </button>
                          <button 
                             onClick={() => {
                                const cleanPhone = phoneNumbers[0]?.replace(/\D/g, '');
                                window.location.href = `sms:${cleanPhone}?body=${encodeURIComponent(aiMessage)}`;
                             }}
                             className="px-4 bg-gray-200 text-gray-700 rounded-xl hover:bg-gray-300 flex items-center justify-center"
                          >
                             <Send size={18} />
                          </button>
                          <button 
                            onClick={() => setAiMessage('')}
                            className="px-4 text-violet-400 hover:text-violet-600"
                            title="Clear"
                          >
                            <RefreshCw size={18} />
                          </button>
                       </div>
                       {settings.upiId && (
                          <p className="text-[10px] text-violet-500 mt-2 flex items-center gap-1 font-medium bg-violet-100/50 px-2 py-1 rounded-lg inline-block">
                             <CheckCircle size={10} /> Smart Link included for {settings.upiId}
                          </p>
                       )}
                    </div>
                 )}
            </div>

          </div>
        ) : (
           /* Notes & Save Action Visible In Edit / Add Mode */
           <div className="space-y-4">
             <div className="bg-slate-50 p-4 rounded-2xl border border-slate-100 flex items-start gap-3">
               <MessageSquare className="text-gray-400 mt-1 shrink-0" size={20} />
               <div className="flex-1">
                 <label className="text-xs font-bold text-gray-500 block mb-1.5">{t.notes}</label>
                 <textarea
                   name="notes"
                   value={formData.notes || ''}
                   onChange={handleChange}
                   placeholder="Notes, remarks, or payment instructions..."
                   className="w-full bg-white border border-slate-200 p-2.5 rounded-xl text-sm focus:border-brand-500 focus:outline-none"
                   rows={3}
                 />
               </div>
             </div>

             <button
               type="button"
               onClick={handleSave}
               className="w-full min-h-[48px] bg-brand-600 hover:bg-brand-700 active:scale-[0.99] text-white py-3.5 rounded-xl font-bold text-base shadow-lg shadow-brand-100 flex items-center justify-center gap-2 transition-all"
             >
               <Save size={18} />
               {isNewCustomer ? 'Save Customer Profile' : 'Save Changes'}
             </button>
           </div>
        )}

        {isEditing && !isNewCustomer && (
          <button 
            type="button"
            onClick={() => {
              if (confirm(t.confirmDelete)) {
                onDelete(customer.id);
              }
            }}
            className="w-full mt-4 border border-red-200 text-red-600 py-3 rounded-xl font-bold hover:bg-red-50 min-h-[44px]"
          >
            <span className="flex items-center justify-center gap-2"><Trash2 size={18} /> {t.deleteCustomer}</span>
          </button>
        )}
      </div>
    </div>
  );
};