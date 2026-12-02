import React, { useMemo, useState } from 'react';
import { 
  ArrowLeft, History, Phone, Edit3, MessageSquare, Sparkles, CheckCircle, 
  Search, User, Calendar, Filter, PhoneIncoming, PhoneOff, PhoneMissed, 
  Mic, Wallet, Trash2, FolderPlus, Languages, UserMinus, UserPlus, FileText, Users2,
  Users, UserCheck, LogIn, UserCog
} from 'lucide-react';
import { Customer, ActivityLog } from '../types';
import { TranslationKeys } from '../constants/translations';
import { getGlobalActivityLogs, getSheetList, loadSheetData } from '../services/storageService';
import { getCurrentUser, isActivityByUser } from '../services/authService';

interface WorkHistoryProps {
  customers: Customer[];
  onBack: () => void;
  t: TranslationKeys;
}

// Extend ActivityLog to include context about which customer/sheet it belongs to
interface EnrichedLog extends ActivityLog {
  targetLabel: string;
  targetSublabel?: string;
}

type CategoryFilter = 'ALL' | 'LOGINS' | 'CALLS' | 'PAYMENTS' | 'SHEETS' | 'UPDATES';
type UserScopeFilter = 'ALL' | 'MY' | 'TEAM';

export const WorkHistory: React.FC<WorkHistoryProps> = ({ customers, onBack, t }) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('ALL');
  const [userScopeFilter, setUserScopeFilter] = useState<UserScopeFilter>('ALL');

  const currentUser = useMemo(() => getCurrentUser(), []);

  const allActivities = useMemo(() => {
    const logsMap = new Map<string, EnrichedLog>();

    // 1. Load Global Activity Logs (Sheet deletions, imports, translations, customer deletions, etc.)
    const globalLogs = getGlobalActivityLogs();
    globalLogs.forEach(gLog => {
      let targetLabel = gLog.customerName || 'System Action';
      if (gLog.type === 'LOGIN') {
        targetLabel = `User Sign-In · ${gLog.userName}`;
      } else if (gLog.type === 'PROFILE_UPDATE') {
        targetLabel = `Profile Updated · ${gLog.userName}`;
      } else if (gLog.sheetName) {
        targetLabel = `Sheet: ${gLog.sheetName}`;
      }

      logsMap.set(gLog.id, {
        ...gLog,
        targetLabel,
        targetSublabel: gLog.customerPhone || undefined
      });
    });

    // 2. Load Customer Activity Logs from ALL Sheets
    const sheetList = getSheetList();
    sheetList.forEach(sheet => {
      const sheetCustomers = loadSheetData(sheet.id);
      sheetCustomers.forEach(c => {
        // A. Modern Activity Logs
        if (c.activityLogs) {
          c.activityLogs.forEach(log => {
            if (!logsMap.has(log.id)) {
              logsMap.set(log.id, {
                ...log,
                targetLabel: c.name,
                targetSublabel: c.phone
              });
            }
          });
        }

        // B. Legacy Call Records
        if (c.callHistory) {
          c.callHistory.forEach(call => {
            const legacyId = `legacy_${call.id}`;
            if (!logsMap.has(call.id) && !logsMap.has(legacyId)) {
              logsMap.set(legacyId, {
                id: call.id,
                type: 'CALL',
                userId: 'legacy',
                userName: 'System',
                timestamp: call.date,
                details: call.notes || 'Outgoing Call',
                targetLabel: c.name,
                targetSublabel: c.phone,
                callOutcome: 'CONNECTED'
              });
            }
          });
        }
      });
    });

    // Convert map to array & sort newest first
    const list = Array.from(logsMap.values());
    return list.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  }, [customers]);

  const isMyAction = (log: EnrichedLog) => isActivityByUser(log, currentUser);

  const filteredActivities = useMemo(() => {
    return allActivities.filter(log => {
      // User Scope Filter
      if (userScopeFilter === 'MY' && !isMyAction(log)) return false;
      if (userScopeFilter === 'TEAM' && isMyAction(log)) return false;

      // Category Filter
      if (categoryFilter === 'LOGINS' && !['LOGIN', 'PROFILE_UPDATE'].includes(log.type)) return false;
      if (categoryFilter === 'CALLS' && log.type !== 'CALL') return false;
      if (categoryFilter === 'PAYMENTS' && log.type !== 'PAYMENT') return false;
      if (categoryFilter === 'SHEETS' && !['SHEET_DELETE', 'SHEET_CREATE', 'SHEET_TRANSLATE'].includes(log.type)) return false;
      if (categoryFilter === 'UPDATES' && !['UPDATE', 'CREATE', 'CUSTOMER_DELETE', 'NOTE', 'VOICE_UPDATE', 'AI'].includes(log.type)) return false;

      // Text Search
      const search = searchTerm.toLowerCase();
      return (
        log.targetLabel.toLowerCase().includes(search) ||
        log.userName.toLowerCase().includes(search) ||
        log.details.toLowerCase().includes(search) ||
        (log.targetSublabel && log.targetSublabel.toLowerCase().includes(search))
      );
    });
  }, [allActivities, searchTerm, categoryFilter, userScopeFilter, currentUser]);

  return (
    <div className="bg-gray-50 min-h-screen pb-10">
      {/* Header */}
      <div className="sticky top-0 z-20 bg-white border-b shadow-xs px-4 py-3 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button 
            onClick={onBack} 
            className="p-2 -ml-2 text-gray-600 hover:bg-gray-100 rounded-full transition-colors"
          >
            <ArrowLeft size={22} />
          </button>
          <h1 className="text-lg font-bold text-gray-800 flex items-center gap-2">
            <History className="text-indigo-600" size={20} />
            Work History
          </h1>
        </div>
        <div className="bg-indigo-100 text-indigo-800 text-xs font-bold px-3 py-1 rounded-full">
           {filteredActivities.length} Actions
        </div>
      </div>

      {/* Search & User Scope & Category Filters */}
      <div className="p-4 bg-white border-b border-gray-200 space-y-3">
        {/* User Scope Selector */}
        <div className="bg-gray-100 p-1 rounded-xl flex gap-1">
          <button
            onClick={() => setUserScopeFilter('ALL')}
            className={`flex-1 py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1 transition-all ${
              userScopeFilter === 'ALL'
                ? 'bg-white text-gray-900 shadow-xs'
                : 'text-gray-500 hover:text-gray-700'
            }`}
          >
            <Users size={13} /> All Team History
          </button>
          <button
            onClick={() => setUserScopeFilter('MY')}
            className={`flex-1 py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1 transition-all ${
              userScopeFilter === 'MY'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-gray-500 hover:text-gray-700'
            }`}
          >
            <UserCheck size={13} /> My Actions ({currentUser?.name || 'You'})
          </button>
          <button
            onClick={() => setUserScopeFilter('TEAM')}
            className={`flex-1 py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1 transition-all ${
              userScopeFilter === 'TEAM'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-gray-500 hover:text-gray-700'
            }`}
          >
            <Users2 size={13} /> Team Members
          </button>
        </div>

        {/* Search Input */}
        <div className="relative">
            <Search className="absolute left-3 top-2.5 text-gray-400" size={18} />
            <input 
              type="text" 
              placeholder="Search user, customer, sheet or action..." 
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-4 py-2 bg-gray-50 border border-gray-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none text-sm"
            />
        </div>

        {/* Action Category Filter Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-xs no-scrollbar">
          <button
            onClick={() => setCategoryFilter('ALL')}
            className={`px-3 py-1.5 rounded-full font-semibold transition-colors shrink-0 ${
              categoryFilter === 'ALL' 
                ? 'bg-indigo-600 text-white shadow-xs' 
                : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
            }`}
          >
            All Actions
          </button>
          <button
            onClick={() => setCategoryFilter('LOGINS')}
            className={`px-3 py-1.5 rounded-full font-semibold transition-colors shrink-0 flex items-center gap-1 ${
              categoryFilter === 'LOGINS' 
                ? 'bg-sky-600 text-white shadow-xs' 
                : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
            }`}
          >
            <LogIn size={12} /> Logins
          </button>
          <button
            onClick={() => setCategoryFilter('CALLS')}
            className={`px-3 py-1.5 rounded-full font-semibold transition-colors shrink-0 flex items-center gap-1 ${
              categoryFilter === 'CALLS' 
                ? 'bg-green-600 text-white shadow-xs' 
                : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
            }`}
          >
            <Phone size={12} /> Calls
          </button>
          <button
            onClick={() => setCategoryFilter('PAYMENTS')}
            className={`px-3 py-1.5 rounded-full font-semibold transition-colors shrink-0 flex items-center gap-1 ${
              categoryFilter === 'PAYMENTS' 
                ? 'bg-emerald-600 text-white shadow-xs' 
                : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
            }`}
          >
            <Wallet size={12} /> Payments
          </button>
          <button
            onClick={() => setCategoryFilter('SHEETS')}
            className={`px-3 py-1.5 rounded-full font-semibold transition-colors shrink-0 flex items-center gap-1 ${
              categoryFilter === 'SHEETS' 
                ? 'bg-rose-600 text-white shadow-xs' 
                : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
            }`}
          >
            <FileText size={12} /> Sheets & XL
          </button>
          <button
            onClick={() => setCategoryFilter('UPDATES')}
            className={`px-3 py-1.5 rounded-full font-semibold transition-colors shrink-0 flex items-center gap-1 ${
              categoryFilter === 'UPDATES' 
                ? 'bg-blue-600 text-white shadow-xs' 
                : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
            }`}
          >
            <Edit3 size={12} /> Updates
          </button>
        </div>
      </div>

      {/* Timeline List */}
      <div className="p-4">
        {filteredActivities.length === 0 ? (
          <div className="flex flex-col items-center justify-center mt-20 text-gray-400">
             <div className="w-16 h-16 bg-gray-100 rounded-full flex items-center justify-center mb-4">
                <History size={32} className="opacity-30" />
             </div>
             <p className="font-medium text-sm">{t.noActivity || "No activity recorded yet."}</p>
          </div>
        ) : (
          <div className="space-y-4">
             {filteredActivities.map((log, index) => {
               const date = new Date(log.timestamp);
               const isNewDay = index === 0 || new Date(filteredActivities[index - 1].timestamp).toDateString() !== date.toDateString();
               const isMine = isMyAction(log);

               // Determine Styling & Icon per Action Type
               let icon = <CheckCircle size={18} />;
               let colorClass = 'bg-gray-100 text-gray-600';
               let borderHighlight = '';
               let badgeLabel = '';

               if (log.type === 'CALL') {
                   badgeLabel = 'Call';
                   if (log.callOutcome === 'CONNECTED' || !log.callOutcome) {
                       icon = <PhoneIncoming size={18} />;
                       colorClass = 'bg-green-100 text-green-700';
                       borderHighlight = 'border-l-4 border-l-green-500';
                   } else if (log.callOutcome === 'DECLINED') {
                       icon = <PhoneOff size={18} />;
                       colorClass = 'bg-rose-100 text-rose-700';
                       borderHighlight = 'border-l-4 border-l-rose-500';
                   } else if (log.callOutcome === 'NO_ANSWER') {
                       icon = <PhoneMissed size={18} />;
                       colorClass = 'bg-amber-100 text-amber-700';
                       borderHighlight = 'border-l-4 border-l-amber-500';
                   }
               } else if (log.type === 'PAYMENT') {
                   badgeLabel = 'Payment Received';
                   icon = <Wallet size={18} />;
                   colorClass = 'bg-emerald-100 text-emerald-800';
                   borderHighlight = 'border-l-4 border-l-emerald-500 bg-emerald-50/20';
               } else if (log.type === 'SHEET_DELETE') {
                   badgeLabel = 'Excel Deleted';
                   icon = <Trash2 size={18} />;
                   colorClass = 'bg-rose-100 text-rose-700';
                   borderHighlight = 'border-l-4 border-l-rose-600 bg-rose-50/30';
               } else if (log.type === 'SHEET_CREATE') {
                   badgeLabel = 'Excel Imported';
                   icon = <FolderPlus size={18} />;
                   colorClass = 'bg-emerald-100 text-emerald-700';
                   borderHighlight = 'border-l-4 border-l-emerald-500';
               } else if (log.type === 'SHEET_TRANSLATE') {
                   badgeLabel = 'Sheet Translated';
                   icon = <Languages size={18} />;
                   colorClass = 'bg-purple-100 text-purple-700';
                   borderHighlight = 'border-l-4 border-l-purple-500';
               } else if (log.type === 'CUSTOMER_DELETE') {
                   badgeLabel = 'Customer Deleted';
                   icon = <UserMinus size={18} />;
                   colorClass = 'bg-amber-100 text-amber-800';
                   borderHighlight = 'border-l-4 border-l-amber-500';
               } else if (log.type === 'CREATE') {
                   badgeLabel = 'Customer Added';
                   icon = <UserPlus size={18} />;
                   colorClass = 'bg-teal-100 text-teal-700';
                   borderHighlight = 'border-l-4 border-l-teal-500';
               } else if (log.type === 'UPDATE') {
                   badgeLabel = 'Updated';
                   icon = <Edit3 size={18} />;
                   colorClass = 'bg-blue-100 text-blue-700';
               } else if (log.type === 'VOICE_UPDATE') {
                   badgeLabel = 'Voice Note';
                   icon = <Mic size={18} />;
                   colorClass = 'bg-pink-100 text-pink-700';
               } else if (log.type === 'AI') {
                   badgeLabel = 'AI Action';
                   icon = <Sparkles size={18} />;
                   colorClass = 'bg-indigo-100 text-indigo-700';
                } else if (log.type === 'NOTE') {
                   badgeLabel = 'Note Added';
                   icon = <MessageSquare size={18} />;
                   colorClass = 'bg-yellow-100 text-yellow-800';
               } else if (log.type === 'LOGIN') {
                   badgeLabel = 'User Sign-In';
                   icon = <LogIn size={18} />;
                   colorClass = 'bg-sky-100 text-sky-700';
                   borderHighlight = 'border-l-4 border-l-sky-500 bg-sky-50/20';
               } else if (log.type === 'PROFILE_UPDATE') {
                   badgeLabel = 'Profile Updated';
                   icon = <UserCog size={18} />;
                   colorClass = 'bg-cyan-100 text-cyan-700';
                   borderHighlight = 'border-l-4 border-l-cyan-500';
               }

               return (
                 <div key={log.id}>
                    {/* Date Header */}
                    {isNewDay && (
                      <div className="flex items-center gap-2 mb-3 mt-4">
                         <Calendar size={13} className="text-gray-400" />
                         <span className="text-xs font-bold text-gray-500 uppercase tracking-wider">
                           {date.toLocaleDateString(undefined, { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' })}
                         </span>
                         <div className="h-px bg-gray-200 flex-1"></div>
                      </div>
                    )}

                    {/* Activity Item */}
                    <div className="relative pl-5 pb-1 group">
                       {/* Timeline Line */}
                       <div className="absolute left-[9px] top-5 bottom-[-16px] w-[2px] bg-gray-200 group-last:hidden"></div>
                       
                       {/* Action Card */}
                       <div className={`bg-white p-3.5 rounded-xl shadow-xs border border-gray-100 hover:shadow-md transition-all ${borderHighlight}`}>
                          <div className="flex justify-between items-start mb-2 gap-2">
                             <div className="flex items-center gap-2 flex-wrap">
                                {/* User Avatar */}
                                <div className="w-5 h-5 rounded-full bg-slate-200 flex items-center justify-center text-[9px] font-bold text-slate-700 shadow-2xs">
                                   {log.userName ? log.userName.charAt(0).toUpperCase() : 'U'}
                                </div>
                                <span className="text-xs font-bold text-slate-800">{log.userName || 'User'}</span>
                                
                                <span className={`text-[9px] font-extrabold px-1.5 py-0.2 rounded border ${
                                  isMine ? 'bg-blue-50 text-blue-700 border-blue-200' : 'bg-purple-50 text-purple-700 border-purple-200'
                                }`}>
                                  {isMine ? '👤 You' : '👥 Team'}
                                </span>

                                {badgeLabel && (
                                  <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-gray-100 text-gray-600 border border-gray-200">
                                    {badgeLabel}
                                  </span>
                                )}
                             </div>
                             <span className="text-[10px] text-gray-500 font-mono shrink-0 text-right">
                               {date.toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' })} · {date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true })}
                             </span>
                          </div>

                          <div className="flex gap-3 items-start">
                             {/* Icon Box */}
                             <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${colorClass}`}>
                                {icon}
                             </div>

                             <div className="flex-1 min-w-0">
                                <p className="text-sm text-gray-800 font-medium leading-snug break-words">
                                   {log.details}
                                </p>
                                
                                {/* Audio Player */}
                                {log.audioUrl && (
                                   <div className="mt-2 bg-gray-50 p-2 rounded-lg border border-gray-100">
                                      <div className="text-[10px] text-gray-400 mb-1 font-bold uppercase tracking-wider flex items-center gap-1">
                                         <Mic size={10} /> Voice Note Attached
                                      </div>
                                      <audio controls src={log.audioUrl} className="w-full h-8" />
                                   </div>
                                )}

                                {log.targetLabel && (
                                   <div className="mt-2 flex items-center gap-1 text-[11px] text-gray-500 bg-gray-50 inline-flex px-2 py-0.5 rounded-md border border-gray-100">
                                      <User size={10} className="shrink-0 text-gray-400" /> 
                                      <span className="font-semibold text-gray-700 truncate">{log.targetLabel}</span>
                                      {log.targetSublabel && (
                                        <span className="text-gray-400 font-mono">({log.targetSublabel})</span>
                                      )}
                                   </div>
                                )}
                             </div>
                          </div>
                       </div>
                    </div>
                 </div>
               );
             })}
          </div>
        )}
      </div>
    </div>
  );
};