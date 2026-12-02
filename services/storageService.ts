import { Customer, SheetMetadata, BackupData, User, ActivityLog, ActivityType, CallOutcome, YearArchiveRecord } from '../types';
import { getCurrentUser, computeActorKey } from './authService';

// Helper to get shared keys so all app users/team members can view all sheets, logs, and statistics
const getKeys = () => {
  const user = getCurrentUser();
  const userId = user ? user.id : 'guest';
  return {
    userId,
    METADATA: `SMA_GLOBAL_SHEETS_META`,
    DATA_PREFIX: `SMA_GLOBAL_SHEET_DATA_`,
    GLOBAL_LOGS: `SMA_GLOBAL_LOGS`
  };
};

// --- Global System & User Action Activity Logging ---

export const getGlobalActivityLogs = (): ActivityLog[] => {
  try {
    const { GLOBAL_LOGS } = getKeys();
    const logMap = new Map<string, ActivityLog>();

    // 1. Primary Shared Global Logs
    const primaryData = localStorage.getItem(GLOBAL_LOGS);
    if (primaryData) {
      try {
        const parsed: ActivityLog[] = JSON.parse(primaryData);
        parsed.forEach(l => { if (l && l.id) logMap.set(l.id, l); });
      } catch (e) {
        console.error("Failed parsing primary global logs", e);
      }
    }

    // 2. Scan localStorage for any user-specific or legacy logs to aggregate all team logs
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && (key.includes('GLOBAL_LOGS') || (key.startsWith('SMA_') && key.endsWith('_LOGS')))) {
        if (key === GLOBAL_LOGS) continue;
        try {
          const itemData = localStorage.getItem(key);
          if (itemData) {
            const parsed: ActivityLog[] = JSON.parse(itemData);
            if (Array.isArray(parsed)) {
              parsed.forEach(l => { if (l && l.id && !logMap.has(l.id)) logMap.set(l.id, l); });
            }
          }
        } catch (err) {
          // Ignore invalid JSON
        }
      }
    }

    const aggregated = Array.from(logMap.values())
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, 2000);

    // Save back to primary shared log if newly aggregated logs exist
    if (aggregated.length > 0) {
      localStorage.setItem(GLOBAL_LOGS, JSON.stringify(aggregated));
    }

    return aggregated;
  } catch (e) {
    console.error("Failed to load global activity logs", e);
    return [];
  }
};

export const addGlobalActivityLog = (
  type: ActivityType,
  details: string,
  extra?: { customerName?: string; customerPhone?: string; sheetName?: string; audioUrl?: string; callOutcome?: CallOutcome }
): ActivityLog | undefined => {
  try {
    const user = getCurrentUser();
    const userId = user ? user.id : 'guest';
    const userName = user ? user.name : 'User';
    const actorKey = computeActorKey(user?.name, user?.emailOrPhone);
    const { GLOBAL_LOGS } = getKeys();

    const logs = getGlobalActivityLogs();
    const newLog: ActivityLog = {
      id: crypto.randomUUID(),
      type,
      userId,
      userName,
      actorKey: actorKey || undefined,
      timestamp: new Date().toISOString(),
      details,
      ...extra
    };

    const updated = [newLog, ...logs].slice(0, 2000); // Store up to 2000 recent system activities
    localStorage.setItem(GLOBAL_LOGS, JSON.stringify(updated));
    return newLog;
  } catch (e) {
    console.error("Failed to save global activity log", e);
  }
};

// --- Metadata Management ---

export const getSheetList = (): SheetMetadata[] => {
  try {
    const { METADATA } = getKeys();
    const sheetMap = new Map<string, SheetMetadata>();

    // 1. Read Primary Shared Metadata
    const primaryData = localStorage.getItem(METADATA);
    if (primaryData) {
      try {
        const parsed: SheetMetadata[] = JSON.parse(primaryData);
        parsed.forEach(s => { if (s && s.id) sheetMap.set(s.id, s); });
      } catch (e) {
        console.error("Failed parsing primary metadata", e);
      }
    }

    // 2. Scan localStorage for legacy or user-specific metadata keys
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && (key.includes('SHEETS_META') || (key.startsWith('SMA_') && key.endsWith('_META')))) {
        if (key === METADATA) continue;
        try {
          const itemData = localStorage.getItem(key);
          if (itemData) {
            const parsed: SheetMetadata[] = JSON.parse(itemData);
            if (Array.isArray(parsed)) {
              parsed.forEach(s => { if (s && s.id && !sheetMap.has(s.id)) sheetMap.set(s.id, s); });
            }
          }
        } catch (e) {
          // Ignore
        }
      }
    }

    const list = Array.from(sheetMap.values())
      .sort((a, b) => new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime());

    if (list.length > 0) {
      localStorage.setItem(METADATA, JSON.stringify(list));
    }

    return list;
  } catch (e) {
    console.error("Failed to load sheet metadata", e);
    return [];
  }
};

const saveSheetList = (list: SheetMetadata[]) => {
  const { METADATA } = getKeys();
  localStorage.setItem(METADATA, JSON.stringify(list));
};

// --- Sheet Data Management ---

export const saveSheetData = (sheetId: string, customers: Customer[]) => {
  try {
    const { DATA_PREFIX } = getKeys();
    // 1. Save the actual data
    localStorage.setItem(`${DATA_PREFIX}${sheetId}`, JSON.stringify(customers));
    
    // 2. Update metadata (count, balance, and updatedAt)
    const list = getSheetList();
    const sheetIndex = list.findIndex(s => s.id === sheetId);
    
    // Calculate total balance
    const sheetBalance = customers.reduce((sum, c) => sum + (c.balance || 0), 0);
    
    if (sheetIndex >= 0) {
      list[sheetIndex].customerCount = customers.length;
      list[sheetIndex].totalBalance = sheetBalance; // Update balance
      list[sheetIndex].updatedAt = new Date().toISOString();
      saveSheetList(list);
    }
  } catch (e) {
    console.error("Failed to save sheet data", e);
    alert("Storage limit reached. Please delete old sheets or images.");
  }
};

export const createNewSheet = (name: string, customers: Customer[]): string => {
  const newId = crypto.randomUUID();
  const now = new Date().toISOString();
  
  // Calculate total balance
  const sheetBalance = customers.reduce((sum, c) => sum + (c.balance || 0), 0);

  const newSheet: SheetMetadata = {
    id: newId,
    name: name,
    createdAt: now,
    updatedAt: now,
    customerCount: customers.length,
    totalBalance: sheetBalance // Save balance
  };

  // Save Data first
  try {
    const { DATA_PREFIX } = getKeys();
    localStorage.setItem(`${DATA_PREFIX}${newId}`, JSON.stringify(customers));
    
    // Then Metadata
    const list = getSheetList();
    saveSheetList([newSheet, ...list]); // Add to top
    return newId;
  } catch (e) {
    alert("Not enough space to create new sheet.");
    throw e;
  }
};

export const loadSheetData = (sheetId: string): Customer[] => {
  try {
    const { DATA_PREFIX } = getKeys();
    const primaryKey = `${DATA_PREFIX}${sheetId}`;
    const data = localStorage.getItem(primaryKey);
    if (data) return JSON.parse(data);

    // Fallback search for any legacy key matching this sheetId
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.includes('_SHEET_DATA_') && key.endsWith(sheetId)) {
        const legacyData = localStorage.getItem(key);
        if (legacyData) {
          try {
            const parsed = JSON.parse(legacyData);
            if (Array.isArray(parsed) && parsed.length > 0) {
              localStorage.setItem(primaryKey, legacyData);
              return parsed;
            }
          } catch (e) {
            // ignore
          }
        }
      }
    }

    return [];
  } catch (e) {
    console.error(`Failed to load data for sheet ${sheetId}`, e);
    return [];
  }
};

// Helper to get ALL customers across ALL sheets in the team database
export const getAllTeamCustomers = (): Customer[] => {
  try {
    const sheets = getSheetList();
    const customerMap = new Map<string, Customer>();

    sheets.forEach(sheet => {
      const sheetCustomers = loadSheetData(sheet.id);
      sheetCustomers.forEach(c => {
        if (c && c.id) {
          // If customer is already present, merge activity logs
          if (customerMap.has(c.id)) {
            const existing = customerMap.get(c.id)!;
            const mergedLogsMap = new Map<string, ActivityLog>();
            (existing.activityLogs || []).forEach(l => mergedLogsMap.set(l.id, l));
            (c.activityLogs || []).forEach(l => mergedLogsMap.set(l.id, l));
            
            existing.activityLogs = Array.from(mergedLogsMap.values())
              .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
          } else {
            customerMap.set(c.id, { ...c });
          }
        }
      });
    });

    return Array.from(customerMap.values());
  } catch (e) {
    console.error("Failed to load all team customers", e);
    return [];
  }
};

export const deleteSheet = (sheetId: string) => {
  const { DATA_PREFIX } = getKeys();
  // Remove data
  localStorage.removeItem(`${DATA_PREFIX}${sheetId}`);
  
  // Remove from list
  const list = getSheetList().filter(s => s.id !== sheetId);
  saveSheetList(list);
};

export const renameSheet = (sheetId: string, newName: string) => {
  const list = getSheetList();
  const sheet = list.find(s => s.id === sheetId);
  if (sheet) {
    sheet.name = newName;
    sheet.updatedAt = new Date().toISOString();
    saveSheetList(list);
  }
};

// --- New Logic: Calculate Total Balance & Count of ALL English Sheets ---
// UPDATED: Now filters only customers with available phone numbers as per user request
export const calculateGlobalStats = (): { balance: number, count: number } => {
  const list = getSheetList();
  let totalBalance = 0;
  let totalCount = 0;
  
  // Filter for sheets that DO NOT contain 'tamil' in the name (case insensitive)
  // We assume Tamil sheets are translations and shouldn't be counted in the grand total
  const englishSheets = list.filter(s => !s.name.toLowerCase().includes('tamil'));

  englishSheets.forEach(sheet => {
      try {
        const data = loadSheetData(sheet.id);
        
        // Filter: Only customers with phone numbers
        const validCustomers = data.filter(c => c.phone && String(c.phone).trim().length > 0);
        
        const sheetTotal = validCustomers.reduce((sum, c) => sum + (c.balance || 0), 0);
        
        totalBalance += sheetTotal;
        totalCount += validCustomers.length;
      } catch (e) {
        console.warn(`Could not calculate stats for sheet ${sheet.name}`);
      }
  });

  return { balance: totalBalance, count: totalCount };
};

// --- Backup & Cloud Sync Utilities ---

export const generateBackup = (): Blob => {
  const metadata = getSheetList();
  const sheets: Record<string, Customer[]> = {};
  
  metadata.forEach(m => {
    sheets[m.id] = loadSheetData(m.id);
  });

  const backup: BackupData = {
    metadata,
    sheets,
    version: 1,
    timestamp: new Date().toISOString()
  };

  return new Blob([JSON.stringify(backup)], { type: 'application/json' });
};

export const restoreFromBackup = async (file: File): Promise<boolean> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const json = e.target?.result as string;
        const backup: BackupData = JSON.parse(json);

        if (!backup.metadata || !backup.sheets) {
          throw new Error("Invalid backup format");
        }

        const { DATA_PREFIX } = getKeys();

        // Restore Metadata
        saveSheetList(backup.metadata);

        // Restore Sheets
        Object.entries(backup.sheets).forEach(([id, data]) => {
          localStorage.setItem(`${DATA_PREFIX}${id}`, JSON.stringify(data));
        });

        resolve(true);
      } catch (err) {
        console.error("Restore failed", err);
        reject(err);
      }
    };
    reader.readAsText(file);
  });
};

// --- Export Utilities ---

// 1. Basic Customer Export
export const exportToCSV = (customers: Customer[], fileName: string) => {
  const headers = ['Name', 'Phone', 'Item Taken', 'Total Amount', 'Balance', 'Date', 'Address', 'Notes'];
  const csvContent = [
    headers.join(','),
    ...customers.map(c => [
      `"${c.name}"`,
      `"${c.phone}"`,
      `"${c.itemTaken}"`,
      c.totalAmount,
      c.balance,
      `"${c.date}"`,
      `"${c.address}"`,
      `"${c.notes || ''}"`
    ].join(','))
  ].join('\n');

  triggerDownload(csvContent, `${fileName}.csv`, 'text/csv;charset=utf-8;');
};

// 2. Detailed Call Report Export (Requested Feature)
export const exportCallReport = (customers: Customer[], sheetName: string) => {
  const headers = ['Date', 'Time', 'Customer Name', 'Phone', 'Caller (User)', 'Outcome', 'Duration/Notes', 'Payment Promise', 'Audio Note'];
  
  const rows: string[][] = [];

  customers.forEach(c => {
    // A. Process Modern Activity Logs
    if (c.activityLogs) {
      c.activityLogs.forEach(log => {
        if (log.type === 'CALL') {
           const d = new Date(log.timestamp);
           rows.push([
             d.toLocaleDateString('en-GB'),
             d.toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'}),
             `"${c.name}"`,
             `"${c.phone}"`,
             `"${log.userName}"`,
             log.callOutcome || 'Unknown',
             `"${log.details.replace(/"/g, '""')}"`,
             c.promisedPaymentDate ? new Date(c.promisedPaymentDate).toLocaleDateString('en-GB') : '-',
             log.audioUrl ? "Yes" : "No"
           ]);
        }
      });
    }

    // B. Process Legacy Call History
    if (c.callHistory) {
      c.callHistory.forEach(call => {
         // Check if already processed in logs to avoid duplicates
         const exists = c.activityLogs?.some(al => al.timestamp === call.date && al.type === 'CALL');
         if (!exists) {
            const d = new Date(call.date);
            rows.push([
               d.toLocaleDateString('en-GB'),
               d.toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'}),
               `"${c.name}"`,
               `"${c.phone}"`,
               `"System"`,
               'CONNECTED', // Assume legacy is connected
               `"${(call.notes || '').replace(/"/g, '""')}"`,
               '-',
               'No'
            ]);
         }
      });
    }
  });

  // Sort by date descending (Newest first)
  rows.sort((a,b) => {
     // rudimentary date sort, relying on ISO timestamp would be better but this works for display
     return 0; // Keeping input order for now or can implement robust date parsing
  });

  const csvContent = [
    headers.join(','),
    ...rows.map(r => r.join(','))
  ].join('\n');

  triggerDownload(csvContent, `SMA_Call_Report_${sheetName}_${new Date().toISOString().slice(0,10)}.csv`, 'text/csv;charset=utf-8;');
};

// Helper to trigger download
const triggerDownload = (content: string, fileName: string, mimeType: string) => {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', fileName);
  link.style.visibility = 'hidden';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
};

// --- Smart Due Date Passed Checker ---
export const toLocalYMD = (d: Date): string => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

export const parseStartOfDayLocal = (dateStr: string): Date | null => {
  if (!dateStr) return null;
  const ymdMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (ymdMatch) {
    const y = parseInt(ymdMatch[1], 10);
    const m = parseInt(ymdMatch[2], 10) - 1;
    const d = parseInt(ymdMatch[3], 10);
    return new Date(y, m, d, 0, 0, 0, 0);
  }
  const parsed = new Date(dateStr);
  if (isNaN(parsed.getTime())) return null;
  parsed.setHours(0, 0, 0, 0);
  return parsed;
};

export const formatDateWithDay = (date: Date): string => {
  const day = date.getDate();
  const month = date.getMonth() + 1;
  const year = date.getFullYear();
  const weekday = date.toLocaleDateString('en-US', { weekday: 'long' });
  return `${day}/${month}/${year} ${weekday}`;
};

export const getCustomerDueDate = (c: Customer): Date | null => {
  if (!c) return null;

  // 1. Check manual followUpDate
  if (c.followUpDate) {
    const followUp = parseStartOfDayLocal(c.followUpDate);
    if (followUp) return followUp;
  }

  // 2. Check promisedPaymentDate
  if (c.promisedPaymentDate) {
    const promised = parseStartOfDayLocal(c.promisedPaymentDate);
    if (promised) return promised;
  }

  // 3. Check followUpDuration with followUpSetAt or activity log timestamp or date
  if (c.followUpDuration && c.followUpDuration > 0) {
    let setAtTime: number | null = null;

    if (c.followUpSetAt) {
      setAtTime = new Date(c.followUpSetAt).getTime();
    } else if (c.activityLogs && c.activityLogs.length > 0) {
      const durationLog = c.activityLogs
        .filter(l => l.details && (l.details.includes('follow-up duration') || l.details.includes('Promised to pay in')))
        .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())[0];

      if (durationLog) {
        setAtTime = new Date(durationLog.timestamp).getTime();
      }
    }

    if (!setAtTime && c.date) {
      const d = new Date(c.date);
      if (!isNaN(d.getTime())) {
        setAtTime = d.getTime();
      }
    }

    if (setAtTime) {
      const due = new Date(setAtTime + c.followUpDuration * 24 * 60 * 60 * 1000);
      due.setHours(0, 0, 0, 0);
      return due;
    }
  }

  return null;
};

export const getDueDateInfo = (c: Customer): { dueDate: Date; ymd: string; formattedWithDay: string; isReached: boolean } | null => {
  const dueDate = getCustomerDueDate(c);
  if (!dueDate) return null;
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const isReached = Boolean(c.balance && c.balance > 0 && todayStart.getTime() >= dueDate.getTime());
  return {
    dueDate,
    ymd: toLocalYMD(dueDate),
    formattedWithDay: formatDateWithDay(dueDate),
    isReached
  };
};

export const isDeadlinePassed = (c: Customer): boolean => {
  if (!c || !c.balance || c.balance <= 0) return false;
  const dueDate = getCustomerDueDate(c);
  if (!dueDate) return false;

  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  return todayStart.getTime() >= dueDate.getTime();
};

export const matchesLastDateFilter = (
  c: Customer,
  targetYmd: string,
  mode: 'EXACT' | 'UP_TO'
): boolean => {
  if (!c) return false;
  const dueDate = getCustomerDueDate(c);
  if (!dueDate) return false;

  const todayStr = new Date().toDateString();
  const updatedToday = Boolean(
    c.lastDateStatusAt && new Date(c.lastDateStatusAt).toDateString() === todayStr
  );

  if ((!c.balance || c.balance <= 0) && !updatedToday) {
    return false;
  }

  const targetDate = parseStartOfDayLocal(targetYmd);
  if (!targetDate) return false;

  if (mode === 'EXACT') {
    return dueDate.getTime() === targetDate.getTime();
  }
  return dueDate.getTime() <= targetDate.getTime();
};

// --- Smart Year Documents & Full History Archive Helpers ---

export const parseFlexibleCustomerDate = (raw: string | number | undefined | null): Date | null => {
  if (raw === undefined || raw === null) return null;

  if (typeof raw === 'number') {
    if (raw > 25000 && raw < 80000) {
      const utcMs = Date.UTC(1899, 11, 30) + Math.round(raw) * 86400000;
      const utcDate = new Date(utcMs);
      return new Date(utcDate.getUTCFullYear(), utcDate.getUTCMonth(), utcDate.getUTCDate(), 0, 0, 0, 0);
    }
    return null;
  }

  const trimmed = String(raw).trim();
  if (!trimmed) return null;

  // 1. Pure Excel serial number string (e.g., "45658")
  if (/^\d{5}(\.\d+)?$/.test(trimmed)) {
    const serial = parseFloat(trimmed);
    if (serial > 25000 && serial < 80000) {
      const utcMs = Date.UTC(1899, 11, 30) + Math.round(serial) * 86400000;
      const utcDate = new Date(utcMs);
      return new Date(utcDate.getUTCFullYear(), utcDate.getUTCMonth(), utcDate.getUTCDate(), 0, 0, 0, 0);
    }
  }

  // 2. ISO YYYY-MM-DD (exact local date, no UTC shift)
  const ymdMatch = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(trimmed);
  if (ymdMatch) {
    const y = parseInt(ymdMatch[1], 10);
    const m = parseInt(ymdMatch[2], 10) - 1;
    const d = parseInt(ymdMatch[3], 10);
    const date = new Date(y, m, d, 0, 0, 0, 0);
    if (date.getFullYear() === y && date.getMonth() === m && date.getDate() === d) {
      return date;
    }
  }

  // 3. DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY (and 2-digit year)
  const dmyMatch = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})$/.exec(trimmed);
  if (dmyMatch) {
    const d = parseInt(dmyMatch[1], 10);
    const m = parseInt(dmyMatch[2], 10) - 1;
    let y = parseInt(dmyMatch[3], 10);
    if (y < 100) y += y >= 70 ? 1900 : 2000;
    const date = new Date(y, m, d, 0, 0, 0, 0);
    if (date.getFullYear() === y && date.getMonth() === m && date.getDate() === d) {
      return date;
    }
  }

  // 4. Fallback native parser (ISO timestamps, text dates like "14 Jan 2025")
  const parsed = new Date(trimmed);
  if (!isNaN(parsed.getTime())) {
    const yr = parsed.getFullYear();
    if (yr >= 1990 && yr <= 2100) {
      return new Date(yr, parsed.getMonth(), parsed.getDate(), 0, 0, 0, 0);
    }
  }

  return null;
};

export const getCustomerEffectiveDate = (c: Customer, sheetFallbackIso?: string): Date => {
  const fromCustomerDate = parseFlexibleCustomerDate(c.date);
  if (fromCustomerDate) return fromCustomerDate;

  if (c.activityLogs && c.activityLogs.length > 0) {
    const createLog = c.activityLogs.find(l => l.type === 'CREATE');
    if (createLog) {
      const fromCreate = parseFlexibleCustomerDate(createLog.timestamp);
      if (fromCreate) return fromCreate;
    }
    const sortedLogs = [...c.activityLogs].sort(
      (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
    );
    const fromFirstLog = parseFlexibleCustomerDate(sortedLogs[0]?.timestamp);
    if (fromFirstLog) return fromFirstLog;
  }

  const fromFollowUp = parseFlexibleCustomerDate(c.followUpDate || c.promisedPaymentDate);
  if (fromFollowUp) return fromFollowUp;

  const fromSheet = parseFlexibleCustomerDate(sheetFallbackIso);
  if (fromSheet) return fromSheet;

  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
};

export const getYearArchiveSnapshot = (): {
  sheets: SheetMetadata[];
  records: YearArchiveRecord[];
  availableYears: number[];
} => {
  const sheets = getSheetList();
  const records: YearArchiveRecord[] = [];
  const yearSet = new Set<number>();

  const currentYear = new Date().getFullYear();
  yearSet.add(currentYear);
  yearSet.add(currentYear - 1);

  sheets.forEach(sheet => {
    const sheetCreated = parseFlexibleCustomerDate(sheet.createdAt);
    const sheetUpdated = parseFlexibleCustomerDate(sheet.updatedAt);
    if (sheetCreated) yearSet.add(sheetCreated.getFullYear());
    if (sheetUpdated) yearSet.add(sheetUpdated.getFullYear());

    const sheetNameYearMatch = /\b(20\d{2})\b/.exec(sheet.name || '');
    if (sheetNameYearMatch) {
      yearSet.add(parseInt(sheetNameYearMatch[1], 10));
    }

    const sheetCustomers = loadSheetData(sheet.id);
    sheetCustomers.forEach(customer => {
      if (!customer) return;
      const recordDate = getCustomerEffectiveDate(customer, sheet.createdAt || sheet.updatedAt);
      const year = recordDate.getFullYear();
      yearSet.add(year);

      records.push({
        customer,
        sheetId: sheet.id,
        sheetName: sheet.name,
        sheetCreatedAt: sheet.createdAt,
        recordDate,
        year,
        monthIndex: recordDate.getMonth()
      });
    });
  });

  const availableYears = Array.from(yearSet).sort((a, b) => b - a);
  return { sheets, records, availableYears };
};

export const replaceLocalWorkspaceSnapshot = (
  cloudSheets: SheetMetadata[],
  customersBySheet: Record<string, Customer[]>,
  cloudGlobalLogs?: ActivityLog[]
) => {
  try {
    const { METADATA, DATA_PREFIX, GLOBAL_LOGS } = getKeys();
    const activeIds = new Set(cloudSheets.map(s => s.id));

    // Remove stale sheet data keys that no longer exist in cloud
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(DATA_PREFIX)) {
        const sheetId = k.slice(DATA_PREFIX.length);
        if (!activeIds.has(sheetId)) {
          keysToRemove.push(k);
        }
      }
    }
    keysToRemove.forEach(k => localStorage.removeItem(k));

    // Write fresh sheet customer lists and recomputed metadata
    const sortedSheets = [...cloudSheets].sort(
      (a, b) => new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime()
    );
    localStorage.setItem(METADATA, JSON.stringify(sortedSheets));

    sortedSheets.forEach(s => {
      const list = customersBySheet[s.id] || [];
      localStorage.setItem(`${DATA_PREFIX}${s.id}`, JSON.stringify(list));
    });

    if (cloudGlobalLogs) {
      const sortedLogs = [...cloudGlobalLogs]
        .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
        .slice(0, 2000);
      localStorage.setItem(GLOBAL_LOGS, JSON.stringify(sortedLogs));
    }
  } catch (e) {
    console.warn("Failed updating local workspace snapshot", e);
  }
};