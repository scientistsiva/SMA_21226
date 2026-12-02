import React, { useState, useMemo } from 'react';
import { 
  X, Wallet, Search, User, Calendar, Edit3, Mic, CheckCircle, 
  ArrowUpRight, ArrowDownRight, Filter, RefreshCw, DollarSign, 
  Clock, Phone, Sparkles, Users, UserCheck, Users2
} from 'lucide-react';
import { Customer, ActivityLog, AppSettings, User as UserType } from '../types';
import { getGlobalActivityLogs, getSheetList, loadSheetData } from '../services/storageService';
import { TranslationKeys } from '../constants/translations';

interface PaymentUpdatesModalProps {
  isOpen: boolean;
  onClose: () => void;
  customers: Customer[];
  settings: AppSettings;
  user: UserType | null;
  t: TranslationKeys;
}

interface PaymentLogItem extends ActivityLog {
  customerName: string;
  customerPhone?: string;
  amountNumber?: number;
}

export const PaymentUpdatesModal: React.FC<PaymentUpdatesModalProps> = ({
  isOpen,
  onClose,
  customers,
  settings,
  user,
  t
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [filterUserScope, setFilterUserScope] = useState<'ALL' | 'MY' | 'TEAM'>('ALL');
  const [filterType, setFilterType] = useState<'ALL' | 'PAYMENTS' | 'UPDATES'>('ALL');

  // Load and combine all payment and update activity logs
  const paymentAndUpdatesList = useMemo(() => {
    const logMap = new Map<string, PaymentLogItem>();

    // 1. Process Global Activity Logs
    const globalLogs = getGlobalActivityLogs();
    globalLogs.forEach(gLog => {
      if (['PAYMENT', 'UPDATE', 'VOICE_UPDATE'].includes(gLog.type)) {
        let amountNumber: number | undefined;
        const amountMatch = gLog.details.match(/(?:₹|\$|€|£|¥|Payment Received:?\s*(?:₹|\$|€|£|¥)?)\s*([\d,]+(?:\.\d+)?)/i);
        if (amountMatch && amountMatch[1]) {
          amountNumber = parseFloat(amountMatch[1].replace(/,/g, ''));
        }

        logMap.set(gLog.id, {
          ...gLog,
          customerName: gLog.customerName || 'Customer',
          customerPhone: gLog.customerPhone,
          amountNumber
        });
      }
    });

    // 2. Scan All Sheets for customer-level activity logs
    const sheetList = getSheetList();
    sheetList.forEach(sheet => {
      const sheetCustomers = loadSheetData(sheet.id);
      sheetCustomers.forEach(c => {
        if (c.activityLogs) {
          c.activityLogs.forEach(log => {
            if (['PAYMENT', 'UPDATE', 'VOICE_UPDATE'].includes(log.type) && !logMap.has(log.id)) {
              let amountNumber: number | undefined;
              const amountMatch = log.details.match(/(?:₹|\$|€|£|¥|Payment Received:?\s*(?:₹|\$|€|£|¥)?)\s*([\d,]+(?:\.\d+)?)/i);
              if (amountMatch && amountMatch[1]) {
                amountNumber = parseFloat(amountMatch[1].replace(/,/g, ''));
              }

              logMap.set(log.id, {
                ...log,
                customerName: c.name,
                customerPhone: c.phone,
                amountNumber
              });
            }
          });
        }
      });
    });

    // Sort newest first
    const list = Array.from(logMap.values());
    return list.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  }, [customers, isOpen]);

  // Check if a log item belongs to the currently logged in app user
  const isMyLog = (item: PaymentLogItem) => {
    if (!user) return false;
    if (item.userId && user.id && item.userId === user.id) return true;
    if (item.userName && user.name && item.userName.trim().toLowerCase() === user.name.trim().toLowerCase()) return true;
    return false;
  };

  // Filtered List
  const filteredLogs = useMemo(() => {
    return paymentAndUpdatesList.filter(item => {
      // User Scope Filter
      if (filterUserScope === 'MY' && !isMyLog(item)) return false;
      if (filterUserScope === 'TEAM' && isMyLog(item)) return false;

      // Type Filter
      if (filterType === 'PAYMENTS' && item.type !== 'PAYMENT') return false;
      if (filterType === 'UPDATES' && item.type !== 'UPDATE' && item.type !== 'VOICE_UPDATE') return false;

      // Search Filter
      const search = searchTerm.toLowerCase();
      return (
        item.customerName.toLowerCase().includes(search) ||
        item.userName.toLowerCase().includes(search) ||
        item.details.toLowerCase().includes(search) ||
        (item.customerPhone && item.customerPhone.toLowerCase().includes(search))
      );
    });
  }, [paymentAndUpdatesList, searchTerm, filterUserScope, filterType, user]);

  // Calculations
  const statsSummary = useMemo(() => {
    let totalAll = 0;
    let totalMy = 0;
    let totalTeam = 0;

    paymentAndUpdatesList.forEach(item => {
      if (item.type === 'PAYMENT' && item.amountNumber) {
        totalAll += item.amountNumber;
        if (isMyLog(item)) {
          totalMy += item.amountNumber;
        } else {
          totalTeam += item.amountNumber;
        }
      }
    });

    return { totalAll, totalMy, totalTeam };
  }, [paymentAndUpdatesList, user]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-fade-in">
      <div className="bg-white rounded-2xl w-full max-w-lg max-h-[90vh] flex flex-col shadow-2xl overflow-hidden border border-gray-100">
        
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-700 text-white flex items-center justify-between shadow-md">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/20 backdrop-blur-md flex items-center justify-center shrink-0 text-white">
              <Wallet size={22} />
            </div>
            <div>
              <h2 className="text-lg font-bold leading-tight">Payment & Updates Dashboard</h2>
              <p className="text-xs text-emerald-100 opacity-90">
                View updates from App User & Team Members
              </p>
            </div>
          </div>
          <button 
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-white/20 transition-colors text-white"
          >
            <X size={20} />
          </button>
        </div>

        {/* Stats Summary Cards (App User vs Team) */}
        <div className="p-3.5 bg-emerald-50/80 border-b border-emerald-100 grid grid-cols-3 gap-2">
          <div className="bg-white p-2.5 rounded-xl border border-emerald-100 shadow-2xs">
            <span className="text-[10px] font-bold text-gray-500 uppercase tracking-tight block">
              Total Payments
            </span>
            <div className="text-sm font-extrabold text-emerald-700 mt-0.5 truncate">
              {settings.currencySymbol}{(statsSummary.totalAll * settings.conversionRate).toLocaleString('en-IN', { maximumFractionDigits: 0 })}
            </div>
          </div>

          <div className="bg-white p-2.5 rounded-xl border border-blue-100 shadow-2xs">
            <span className="text-[10px] font-bold text-blue-600 uppercase tracking-tight block flex items-center gap-1">
              <UserCheck size={10} /> My Payments
            </span>
            <div className="text-sm font-extrabold text-blue-700 mt-0.5 truncate">
              {settings.currencySymbol}{(statsSummary.totalMy * settings.conversionRate).toLocaleString('en-IN', { maximumFractionDigits: 0 })}
            </div>
          </div>

          <div className="bg-white p-2.5 rounded-xl border border-purple-100 shadow-2xs">
            <span className="text-[10px] font-bold text-purple-600 uppercase tracking-tight block flex items-center gap-1">
              <Users2 size={10} /> Team Payments
            </span>
            <div className="text-sm font-extrabold text-purple-700 mt-0.5 truncate">
              {settings.currencySymbol}{(statsSummary.totalTeam * settings.conversionRate).toLocaleString('en-IN', { maximumFractionDigits: 0 })}
            </div>
          </div>
        </div>

        {/* User Scope & Filter Controls */}
        <div className="p-3.5 bg-white border-b border-gray-100 space-y-2.5">
          {/* User Scope Tabs */}
          <div className="bg-gray-100 p-1 rounded-xl flex gap-1">
            <button
              onClick={() => setFilterUserScope('ALL')}
              className={`flex-1 py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1 transition-all ${
                filterUserScope === 'ALL'
                  ? 'bg-white text-gray-900 shadow-xs'
                  : 'text-gray-500 hover:text-gray-700'
              }`}
            >
              <Users size={13} /> All ({paymentAndUpdatesList.length})
            </button>
            <button
              onClick={() => setFilterUserScope('MY')}
              className={`flex-1 py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1 transition-all ${
                filterUserScope === 'MY'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-gray-500 hover:text-gray-700'
              }`}
            >
              <UserCheck size={13} /> App User ({user?.name || 'You'})
            </button>
            <button
              onClick={() => setFilterUserScope('TEAM')}
              className={`flex-1 py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1 transition-all ${
                filterUserScope === 'TEAM'
                  ? 'bg-purple-600 text-white shadow-xs'
                  : 'text-gray-500 hover:text-gray-700'
              }`}
            >
              <Users2 size={13} /> Team Updates
            </button>
          </div>

          {/* Search Bar */}
          <div className="relative">
            <Search className="absolute left-3 top-2.5 text-gray-400" size={16} />
            <input 
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search customer, phone, or user..."
              className="w-full pl-9 pr-4 py-1.5 bg-gray-50 border border-gray-200 rounded-xl focus:ring-2 focus:ring-emerald-500 outline-none text-xs"
            />
          </div>

          {/* Type Filter Buttons */}
          <div className="flex gap-2">
            <button
              onClick={() => setFilterType('ALL')}
              className={`flex-1 py-1 rounded-md text-[11px] font-bold transition-all ${
                filterType === 'ALL' 
                  ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' 
                  : 'bg-gray-50 text-gray-600 hover:bg-gray-100'
              }`}
            >
              All Types
            </button>
            <button
              onClick={() => setFilterType('PAYMENTS')}
              className={`flex-1 py-1 rounded-md text-[11px] font-bold transition-all ${
                filterType === 'PAYMENTS' 
                  ? 'bg-emerald-600 text-white shadow-2xs' 
                  : 'bg-gray-50 text-gray-600 hover:bg-gray-100'
              }`}
            >
              💰 Payments
            </button>
            <button
              onClick={() => setFilterType('UPDATES')}
              className={`flex-1 py-1 rounded-md text-[11px] font-bold transition-all ${
                filterType === 'UPDATES' 
                  ? 'bg-blue-600 text-white shadow-2xs' 
                  : 'bg-gray-50 text-gray-600 hover:bg-gray-100'
              }`}
            >
              ✏️ Updates
            </button>
          </div>
        </div>

        {/* Content List */}
        <div className="flex-1 overflow-y-auto p-3.5 space-y-3 bg-gray-50/50">
          {filteredLogs.length === 0 ? (
            <div className="py-12 text-center text-gray-400">
              <Wallet size={36} className="mx-auto mb-2 opacity-30 text-emerald-600" />
              <p className="text-sm font-semibold text-gray-700">No payment or update logs found</p>
              <p className="text-xs mt-1 text-gray-400">
                {filterUserScope === 'MY' ? 'No updates recorded by you yet' : 'No updates matching selected filters'}
              </p>
            </div>
          ) : (
            filteredLogs.map(item => {
              const dateObj = new Date(item.timestamp);
              const formattedDate = dateObj.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
              const formattedTime = dateObj.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

              const isPayment = item.type === 'PAYMENT';
              const isVoice = item.type === 'VOICE_UPDATE';
              const itemIsMy = isMyLog(item);

              return (
                <div 
                  key={item.id} 
                  className={`bg-white rounded-xl p-3.5 border shadow-2xs transition-all hover:shadow-xs ${
                    isPayment 
                      ? 'border-emerald-200 bg-emerald-50/20' 
                      : isVoice 
                        ? 'border-pink-200 bg-pink-50/10' 
                        : 'border-blue-100'
                  }`}
                >
                  {/* Top Bar: Customer Name & User Badge */}
                  <div className="flex justify-between items-start mb-2 gap-2">
                    <div>
                      <h4 className="text-sm font-bold text-gray-900 flex items-center gap-1.5">
                        <User size={14} className="text-gray-400 shrink-0" />
                        <span>{item.customerName}</span>
                      </h4>
                      {item.customerPhone && (
                        <p className="text-[11px] text-gray-500 font-mono flex items-center gap-1 ml-5">
                          <Phone size={10} /> {item.customerPhone}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-col items-end gap-1">
                      {/* Payment or Update Type Badge */}
                      <span className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wide border ${
                        isPayment 
                          ? 'bg-emerald-100 text-emerald-800 border-emerald-300' 
                          : isVoice
                            ? 'bg-pink-100 text-pink-800 border-pink-300'
                            : 'bg-blue-100 text-blue-800 border-blue-300'
                      }`}>
                        {isPayment ? '💰 Payment' : isVoice ? '🎙️ Voice Note' : '✏️ Detail Update'}
                      </span>

                      {/* App User vs Team Badge */}
                      <span className={`px-1.5 py-0.2 rounded text-[9px] font-bold border ${
                        itemIsMy 
                          ? 'bg-blue-50 text-blue-700 border-blue-200' 
                          : 'bg-purple-50 text-purple-700 border-purple-200'
                      }`}>
                        {itemIsMy ? '👤 You (App User)' : `👥 Team Member`}
                      </span>
                    </div>
                  </div>

                  {/* Log Details Box */}
                  <div className="bg-gray-50/80 p-2.5 rounded-lg border border-gray-100 text-xs font-medium text-gray-800 mb-2 leading-snug break-words">
                    {item.details}
                  </div>

                  {/* Audio Player if present */}
                  {item.audioUrl && (
                    <div className="mb-2 bg-pink-50 p-2 rounded-lg border border-pink-100">
                      <div className="text-[10px] text-pink-700 font-bold mb-1 flex items-center gap-1">
                        <Mic size={11} /> Voice Note Attached
                      </div>
                      <audio controls src={item.audioUrl} className="w-full h-8" />
                    </div>
                  )}

                  {/* Footer: User Name & Timestamp */}
                  <div className="flex items-center justify-between text-[11px] text-gray-500 pt-1.5 border-t border-gray-100">
                    <div className={`flex items-center gap-1 font-semibold px-2 py-0.5 rounded-md text-[10px] ${
                      itemIsMy ? 'bg-blue-50 text-blue-800' : 'bg-purple-50 text-purple-800'
                    }`}>
                      <span>Updated by:</span>
                      <span className="font-bold">{item.userName || 'App User'}</span>
                    </div>

                    <div className="flex items-center gap-1 text-gray-400 font-mono text-[10px]">
                      <Clock size={11} />
                      <span>{formattedDate} • {formattedTime}</span>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="p-3 bg-white border-t border-gray-100 text-center">
          <button
            onClick={onClose}
            className="w-full py-2.5 bg-gray-900 text-white font-bold rounded-xl hover:bg-gray-800 transition-colors text-xs"
          >
            Close Payment & Updates
          </button>
        </div>

      </div>
    </div>
  );
};

