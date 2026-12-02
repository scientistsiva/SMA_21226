import React, { useState, useRef } from 'react';
import { 
  FileText, Trash2, ArrowRight, Calendar, Users, 
  ArrowLeft, FolderOpen, Languages, Cloud, UploadCloud, Clock, DownloadCloud,
  PhoneIncoming, Activity, TrendingUp, X, AlertTriangle
} from 'lucide-react';
import { SheetMetadata } from '../types';
import { TranslationKeys } from '../constants/translations';
import { generateBackup, restoreFromBackup, loadSheetData } from '../services/storageService';

interface SheetManagerProps {
  sheets: SheetMetadata[];
  activeSheetId: string | null;
  onSelectSheet: (id: string) => void;
  onDeleteSheet: (id: string) => void;
  onClose: () => void;
  onRefresh: () => void; // To reload data after restore
  t: TranslationKeys;
}

export const SheetManager: React.FC<SheetManagerProps> = ({ 
  sheets, 
  activeSheetId, 
  onSelectSheet, 
  onDeleteSheet, 
  onClose,
  onRefresh,
  t 
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [sheetToDelete, setSheetToDelete] = useState<SheetMetadata | null>(null);

  const longPressTimerRef = useRef<NodeJS.Timeout | null>(null);
  const isLongPressTriggeredRef = useRef<boolean>(false);

  const handlePressStart = (sheet: SheetMetadata) => {
    isLongPressTriggeredRef.current = false;
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
    }
    longPressTimerRef.current = setTimeout(() => {
      isLongPressTriggeredRef.current = true;
      if (navigator.vibrate) {
        try { navigator.vibrate(50); } catch (e) {}
      }
      setSheetToDelete(sheet);
    }, 500);
  };

  const handlePressEnd = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleCardClick = (sheetId: string) => {
    if (isLongPressTriggeredRef.current) {
      isLongPressTriggeredRef.current = false;
      return;
    }
    onSelectSheet(sheetId);
  };

  // Sort sheets: Newest updated first
  const sortedSheets = [...sheets].sort((a, b) => 
    new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime()
  );

  const formatDateTime = (date: Date) => {
    const now = new Date();
    const isToday = date.toDateString() === now.toDateString();
    const dateStr = isToday 
      ? 'Today' 
      : date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    const timeStr = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return `${dateStr}, ${timeStr}`;
  };

  const computeSheetMetrics = (sheetId: string, sheetUpdatedAt: string, sheetCreatedAt: string) => {
    const customers = loadSheetData(sheetId);
    let totalCalls = 0;
    let connectedCalls = 0;
    let latestCallTime: number | null = null;
    let latestProcessedTime = new Date(sheetUpdatedAt || sheetCreatedAt).getTime();

    customers.forEach(customer => {
      // 1. Process activityLogs
      if (customer.activityLogs && customer.activityLogs.length > 0) {
        customer.activityLogs.forEach(log => {
          const logTime = new Date(log.timestamp).getTime();
          if (!isNaN(logTime) && logTime > latestProcessedTime) {
            latestProcessedTime = logTime;
          }

          if (log.type === 'CALL') {
            totalCalls++;
            if (log.callOutcome === 'CONNECTED' || !log.callOutcome) {
              connectedCalls++;
            }
            if (!latestCallTime || logTime > latestCallTime) {
              latestCallTime = logTime;
            }
          }
        });
      }

      // 2. Process legacy callHistory
      if (customer.callHistory && customer.callHistory.length > 0) {
        customer.callHistory.forEach(call => {
          const callTime = new Date(call.date).getTime();
          if (!isNaN(callTime)) {
            if (!latestCallTime || callTime > latestCallTime) {
              latestCallTime = callTime;
            }
            if (callTime > latestProcessedTime) {
              latestProcessedTime = callTime;
            }

            const existsInLogs = customer.activityLogs?.some(l => l.timestamp === call.date && l.type === 'CALL');
            if (!existsInLogs) {
              totalCalls++;
              connectedCalls++;
            }
          }
        });
      }
    });

    const successRate = totalCalls > 0 ? Math.round((connectedCalls / totalCalls) * 100) : 0;

    return {
      totalCalls,
      connectedCalls,
      successRate,
      lastCallFormatted: latestCallTime ? formatDateTime(new Date(latestCallTime)) : null,
      lastProcessedFormatted: formatDateTime(new Date(latestProcessedTime))
    };
  };

  const handleCloudBackup = async () => {
    const backupBlob = generateBackup();
    const fileName = `SMA_Backup_${new Date().toISOString().slice(0,10)}.json`;
    const file = new File([backupBlob], fileName, { type: 'application/json' });

    // Use Web Share API if available (Mobile)
    if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({
          files: [file],
          title: 'SMA Backup',
          text: t.backupDesc,
        });
      } catch (error) {
        console.error("Share failed", error);
      }
    } else {
      // Fallback to Download (Desktop)
      const url = URL.createObjectURL(backupBlob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      alert(t.backupSuccess);
    }
  };

  const handleRestore = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      try {
        await restoreFromBackup(file);
        alert(t.restoreSuccess);
        onRefresh();
      } catch (error) {
        alert(t.restoreError);
      }
      // Reset input
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <div className="bg-gray-50 min-h-screen pb-10">
      {/* Header */}
      <div className="sticky top-0 z-20 bg-white border-b shadow-sm px-4 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button 
            onClick={onClose} 
            className="p-2 -ml-2 text-gray-600 hover:bg-gray-100 rounded-full transition-colors"
          >
            <ArrowLeft size={24} />
          </button>
          <h1 className="text-xl font-bold text-gray-800 flex items-center gap-2">
            <FolderOpen className="text-brand-600" />
            {t.savedAccounts}
          </h1>
        </div>
      </div>

      <div className="p-4 space-y-6">
        
        {/* Cloud Actions Card */}
        <div className="bg-gradient-to-r from-blue-600 to-indigo-600 rounded-2xl p-5 text-white shadow-lg">
          <div className="flex items-start justify-between mb-4">
             <div>
               <h3 className="font-bold text-lg flex items-center gap-2">
                 <Cloud size={20} className="text-blue-200" /> Cloud Sync
               </h3>
               <p className="text-blue-100 text-xs mt-1">
                 Permanent storage via Google Drive / OneDrive
               </p>
             </div>
          </div>
          <div className="flex gap-3">
            <button 
              onClick={handleCloudBackup}
              className="flex-1 bg-white/20 hover:bg-white/30 backdrop-blur-sm py-3 rounded-xl font-semibold text-sm flex flex-col items-center gap-1 transition-colors border border-white/10"
            >
              <UploadCloud size={20} />
              {t.cloudBackup}
            </button>
            <button 
              onClick={() => fileInputRef.current?.click()}
              className="flex-1 bg-white/20 hover:bg-white/30 backdrop-blur-sm py-3 rounded-xl font-semibold text-sm flex flex-col items-center gap-1 transition-colors border border-white/10"
            >
              <DownloadCloud size={20} />
              {t.restoreBackup}
            </button>
            <input 
              type="file" 
              ref={fileInputRef} 
              className="hidden" 
              accept=".json" 
              onChange={handleRestore}
            />
          </div>
        </div>

        {/* Sheet List */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-sm font-bold text-gray-500 uppercase tracking-wider">{t.sheets} ({sortedSheets.length})</h2>
            <span className="text-[11px] text-gray-400 font-medium italic">💡 {t.holdToDeleteSheet || "Hold sheet to delete"}</span>
          </div>
          
          {sortedSheets.length === 0 ? (
            <div className="flex flex-col items-center justify-center mt-10 text-gray-400">
               <FolderOpen size={64} className="mb-4 opacity-30" />
               <p className="text-lg font-medium">{t.noSheets}</p>
            </div>
          ) : (
            <div className="space-y-4">
              {sortedSheets.map((sheet) => {
                const isTamil = sheet.name.toLowerCase().includes('tamil');
                const isActive = sheet.id === activeSheetId;
                const metrics = computeSheetMetrics(sheet.id, sheet.updatedAt, sheet.createdAt);

                // Success styling
                let successColorClass = 'bg-slate-100 text-slate-700 border-slate-200';
                let barColorClass = 'bg-slate-400';
                if (metrics.totalCalls > 0) {
                  if (metrics.successRate >= 70) {
                    successColorClass = 'bg-emerald-50 text-emerald-700 border-emerald-200';
                    barColorClass = 'bg-emerald-500';
                  } else if (metrics.successRate >= 40) {
                    successColorClass = 'bg-amber-50 text-amber-700 border-amber-200';
                    barColorClass = 'bg-amber-500';
                  } else {
                    successColorClass = 'bg-rose-50 text-rose-700 border-rose-200';
                    barColorClass = 'bg-rose-500';
                  }
                }

                return (
                  <div 
                    key={sheet.id}
                    onMouseDown={() => handlePressStart(sheet)}
                    onMouseUp={handlePressEnd}
                    onMouseLeave={handlePressEnd}
                    onTouchStart={() => handlePressStart(sheet)}
                    onTouchEnd={handlePressEnd}
                    onTouchMove={handlePressEnd}
                    onClick={() => handleCardClick(sheet.id)}
                    className={`relative group bg-white rounded-xl p-4 border transition-all cursor-pointer shadow-sm hover:shadow-md select-none active:scale-[0.99] ${
                      isActive ? 'border-brand-500 ring-1 ring-brand-100' : 'border-gray-200 hover:border-brand-300'
                    }`}
                  >
                    <div className="flex justify-between items-start gap-2">
                      <div className="flex items-start gap-3 flex-1 min-w-0">
                        <div className={`w-11 h-11 rounded-lg flex items-center justify-center shrink-0 ${
                          isTamil ? 'bg-purple-100 text-purple-600' : 'bg-blue-100 text-blue-600'
                        }`}>
                           {isTamil ? <Languages size={22} /> : <FileText size={22} />}
                        </div>
                        
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <h3 className="font-bold text-gray-900 line-clamp-1 text-base">{sheet.name}</h3>
                            <span className={`shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wide ${
                                isTamil ? 'bg-purple-50 text-purple-700 border border-purple-100' : 'bg-blue-50 text-blue-700 border border-blue-100'
                            }`}>
                              {isTamil ? t.tamilVersion : t.englishVersion}
                            </span>
                          </div>
                          
                          <div className="flex items-center gap-3 text-xs text-gray-500 mt-1">
                             <span className="flex items-center gap-1 font-medium">
                               <Users size={12} className="text-gray-400" /> {sheet.customerCount} {t.customers}
                             </span>
                             <span className="flex items-center gap-1">
                               <Calendar size={12} className="text-gray-400" /> {new Date(sheet.createdAt).toLocaleDateString()}
                             </span>
                          </div>
                        </div>
                      </div>

                      {isActive && (
                        <span className="bg-brand-500 text-white text-[10px] font-bold px-2.5 py-1 rounded-full text-center shrink-0 shadow-sm">
                          Active
                        </span>
                      )}
                    </div>

                    {/* Call Success Rate & Processed Activity Section */}
                    <div className="mt-3.5 pt-3 border-t border-gray-100 space-y-2.5">
                      {/* Call Success Rate Bar */}
                      <div className="bg-gray-50 rounded-lg p-2.5 border border-gray-100">
                        <div className="flex items-center justify-between text-xs mb-1.5">
                          <span className="font-semibold text-gray-700 flex items-center gap-1.5">
                            <TrendingUp size={14} className={metrics.totalCalls > 0 && metrics.successRate >= 50 ? 'text-emerald-600' : 'text-gray-400'} />
                            {t.callSuccessRate || "Call Success Rate"}
                          </span>
                          <div className="flex items-center gap-2">
                            <span className="text-[11px] text-gray-500 font-medium">
                              {metrics.totalCalls > 0 ? `${metrics.connectedCalls}/${metrics.totalCalls} ${t.connectedCalls || 'Calls'}` : (t.notCalledYet || 'No calls')}
                            </span>
                            <span className={`text-xs font-bold px-2 py-0.5 rounded-md border ${successColorClass}`}>
                              {metrics.successRate}%
                            </span>
                          </div>
                        </div>

                        {/* Progress bar */}
                        <div className="w-full bg-gray-200 h-2 rounded-full overflow-hidden">
                          <div 
                            className={`h-full transition-all duration-500 rounded-full ${barColorClass}`}
                            style={{ width: `${Math.max(metrics.successRate, metrics.totalCalls > 0 ? 5 : 0)}%` }}
                          />
                        </div>
                      </div>

                      {/* Timestamps: Last Called & Last Processed */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
                        <div className="flex items-center gap-1.5 text-gray-600 bg-gray-50/80 px-2.5 py-1.5 rounded-md border border-gray-100/80">
                          <PhoneIncoming size={13} className="text-blue-500 shrink-0" />
                          <span className="text-gray-500 text-[11px] font-medium">{t.lastCalled || "Last Called"}:</span>
                          <span className="font-semibold text-gray-800 text-[11px] truncate">
                            {metrics.lastCallFormatted || (t.notCalledYet || 'No calls made')}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5 text-gray-600 bg-gray-50/80 px-2.5 py-1.5 rounded-md border border-gray-100/80">
                          <Activity size={13} className="text-emerald-500 shrink-0" />
                          <span className="text-gray-500 text-[11px] font-medium">{t.lastProcessed || "Last Processed"}:</span>
                          <span className="font-semibold text-gray-800 text-[11px] truncate">
                            {metrics.lastProcessedFormatted}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="mt-3 flex justify-end gap-2 items-center">
                      <button 
                        onClick={(e) => {
                           e.stopPropagation();
                           setSheetToDelete(sheet);
                        }}
                        className="p-1.5 text-red-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors flex items-center gap-1 text-xs font-medium"
                        title={t.deleteSheet}
                      >
                        <Trash2 size={16} />
                      </button>
                      <button 
                        className="px-3 py-1.5 bg-brand-50 text-brand-700 hover:bg-brand-100 rounded-lg transition-colors flex items-center gap-1 text-xs font-bold"
                      >
                        {t.openSheet || "Open"} <ArrowRight size={14} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Delete Confirmation Modal for Long Press or Delete Button */}
      {sheetToDelete && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-6 max-w-sm w-full shadow-2xl border border-gray-100 animate-scale-up">
            <div className="flex justify-between items-start mb-4">
              <div className="w-12 h-12 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                <Trash2 size={24} />
              </div>
              <button 
                onClick={() => setSheetToDelete(null)}
                className="p-1 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-full transition-colors"
              >
                <X size={20} />
              </button>
            </div>

            <h3 className="text-lg font-bold text-gray-900 mb-1">
              {t.deleteSheet || "Delete Sheet"}
            </h3>
            
            <div className="bg-rose-50 border border-rose-100 rounded-xl p-3 my-3">
              <p className="font-bold text-rose-900 text-sm line-clamp-1">{sheetToDelete.name}</p>
              <p className="text-xs text-rose-700 mt-0.5">
                {sheetToDelete.customerCount} {t.customers} • {new Date(sheetToDelete.createdAt).toLocaleDateString()}
              </p>
            </div>

            <p className="text-sm text-gray-600 mb-6 leading-relaxed">
              {t.confirmDeleteSheet}
            </p>

            <div className="flex gap-3">
              <button
                onClick={() => setSheetToDelete(null)}
                className="flex-1 px-4 py-2.5 border border-gray-300 text-gray-700 font-semibold rounded-xl hover:bg-gray-50 transition-colors text-sm"
              >
                {t.cancel || "Cancel"}
              </button>
              <button
                onClick={() => {
                  onDeleteSheet(sheetToDelete.id);
                  setSheetToDelete(null);
                }}
                className="flex-1 px-4 py-2.5 bg-rose-600 text-white font-semibold rounded-xl hover:bg-rose-700 transition-colors shadow-sm text-sm flex items-center justify-center gap-1.5"
              >
                <Trash2 size={16} />
                {t.deleteSheet || "Delete"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};