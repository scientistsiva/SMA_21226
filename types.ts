

export type Language = 'en' | 'ta';

export interface User {
  id: string;
  name: string;
  emailOrPhone: string;
  avatar?: string;
  type: 'GOOGLE' | 'MOBILE';
  position?: string; // Job title/Position
}

export type ActivityType = 
  | 'CALL' 
  | 'UPDATE' 
  | 'CREATE' 
  | 'NOTE' 
  | 'AI' 
  | 'VOICE_UPDATE' 
  | 'PAYMENT' 
  | 'SHEET_DELETE' 
  | 'SHEET_CREATE' 
  | 'SHEET_TRANSLATE' 
  | 'CUSTOMER_DELETE'
  | 'LOGIN'
  | 'PROFILE_UPDATE';

export type CallOutcome = 'CONNECTED' | 'DECLINED' | 'NO_ANSWER';

export interface ActivityLog {
  id: string;
  type: ActivityType;
  userId: string;
  userName: string;
  actorKey?: string;
  timestamp: string;
  details: string;
  callOutcome?: CallOutcome; // New field for smart call tracking
  audioUrl?: string; // New: Stores Base64 Data URI of voice recording
  customerName?: string;
  customerPhone?: string;
  sheetName?: string;
}

export interface CallRecord {
  id: string;
  date: string; // ISO Date string
  notes?: string;
}

export interface Customer {
  id: string;
  sNo?: string; // Serial Number from Excel
  name: string;
  phone: string;
  itemTaken: string;
  totalAmount: number;
  balance: number;
  date: string; // ISO Date string
  address: string;
  imageUrl?: string;
  location?: {
    lat: number;
    lng: number;
  };
  notes?: string;
  promisedPaymentDate?: string; // New: When customer promised to pay
  followUpDate?: string; // New: Manual follow-up date (YYYY-MM-DD)
  followUpDuration?: number; // New: Manual select duration (2, 5, 7, 30 days)
  followUpSetAt?: string; // ISO timestamp string when followUpDuration was set
  lastDateStatus?: string; // Latest status summary for Last Date follow-up
  lastDateStatusAt?: string; // ISO timestamp of latest Last Date status update
  createdByUid?: string; // Firebase UID of creator
  createdByName?: string; // Display name of SMES user who added this customer
  createdByKey?: string; // Deterministic Name+Phone hash for cross-device creator matching
  updatedByUid?: string; // Firebase UID of last updater
  updatedByName?: string; // Display name of SMES user who last updated this customer
  updatedByKey?: string; // Deterministic Name+Phone hash for cross-device updater matching
  callHistory?: CallRecord[]; // Kept for backward compatibility
  activityLogs?: ActivityLog[]; // New: Full audit trail
}

export interface SheetMetadata {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  customerCount: number;
  totalBalance?: number; // New: Tracks total balance for the sheet
  createdByName?: string;
}

export interface TeamMember {
  uid: string;
  displayName: string;
  avatar?: string;
  position?: string;
  actorKey?: string;
  loginMethod?: 'GOOGLE' | 'MOBILE';
  lastLoginAt?: string;
  joinedAt?: string;
  lastActiveAt?: string;
}

export interface YearArchiveRecord {
  customer: Customer;
  sheetId: string;
  sheetName: string;
  sheetCreatedAt: string;
  recordDate: Date;
  year: number;
  monthIndex: number;
}

export type ViewState = 'LOGIN' | 'DASHBOARD' | 'LIST' | 'DETAIL' | 'IMPORT' | 'SHEET_MANAGER' | 'HISTORY' | 'ANALYTICS' | 'LAST_DATE' | 'YEAR_DOCS';

export interface DashboardStats {
  totalCustomers: number;
  totalBalance: number;
  recentCustomers: Customer[];
}

export interface BackupData {
  metadata: SheetMetadata[];
  sheets: Record<string, Customer[]>;
  version: number;
  timestamp: string;
}

export interface AppSettings {
  currencySymbol: string; // $, ₹, €, etc.
  currencyCode: string; // USD, INR, EUR
  conversionRate: number; // Multiplier for displayed values
  upiId?: string; // New: Merchant UPI ID for GPay
  merchantName?: string; // New: Merchant Name for GPay
  driveFolderLink?: string; // New: Link to shared Google Drive folder for Team Sync
  autoSyncEnabled?: boolean; // New: Toggle for auto-prompting sync
}

// New Interface for Sync Queue
export interface SyncItem {
  id: string;
  timestamp: string;
  actionType: string; // "Call Connected", "Payment Received", etc.
  description: string;
  userName: string;
}