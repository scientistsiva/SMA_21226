import React, { useState, useMemo } from 'react';
import {
  ArrowLeft,
  CalendarClock,
  CheckCircle,
  PhoneMissed,
  Phone,
  Search,
  ChevronLeft,
  ChevronRight
} from 'lucide-react';
import { Customer, AppSettings, User, CallOutcome } from '../types';
import {
  getDueDateInfo,
  toLocalYMD,
  parseStartOfDayLocal,
  formatDateWithDay,
  matchesLastDateFilter
} from '../services/storageService';
import { LastDateActionModal } from './LastDateActionModal';

interface LastDateViewProps {
  customers: Customer[];
  onBack: () => void;
  onSelectCustomer: (customer: Customer) => void;
  onUpdateCustomer: (updatedCustomer: Customer) => void;
  settings: AppSettings;
  user: User;
}

const formatShortDate = (dateStr: string | undefined | null) => {
  if (!dateStr) return 'No Date';
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    return d.toLocaleDateString('en-GB').replace(/\//g, '-');
  } catch {
    return dateStr;
  }
};

export const LastDateView: React.FC<LastDateViewProps> = ({
  customers,
  onBack,
  onSelectCustomer,
  onUpdateCustomer,
  settings,
  user
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [lastDateTarget, setLastDateTarget] = useState<string>(() => toLocalYMD(new Date()));
  const [lastDateMode, setLastDateMode] = useState<'UP_TO' | 'EXACT'>('UP_TO');
  const [actionCustomer, setActionCustomer] = useState<Customer | null>(null);
  const [actionInitialOutcome, setActionInitialOutcome] = useState<CallOutcome>('CONNECTED');

  const getTodayCallStatus = (c: Customer) => {
    const today = new Date().toDateString();
    const todayCalls = (c.activityLogs || []).filter(
      (l) => l.type === 'CALL' && new Date(l.timestamp).toDateString() === today
    );
    if (todayCalls.length === 0) return undefined;
    return todayCalls.sort(
      (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
    )[0];
  };

  const filteredCustomers = useMemo(() => {
    return customers
      .filter((c) => {
        const matchesSearch =
          c.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
          c.phone.includes(searchTerm) ||
          (c.sNo && c.sNo.includes(searchTerm));
        if (!matchesSearch) return false;
        return matchesLastDateFilter(c, lastDateTarget, lastDateMode);
      })
      .sort((a, b) => {
        const dueA = getDueDateInfo(a)?.dueDate.getTime() ?? Number.MAX_SAFE_INTEGER;
        const dueB = getDueDateInfo(b)?.dueDate.getTime() ?? Number.MAX_SAFE_INTEGER;
        if (dueA !== dueB) return dueA - dueB;
        return a.name.localeCompare(b.name);
      });
  }, [customers, searchTerm, lastDateTarget, lastDateMode]);

  const lastDateStats = useMemo(() => {
    let success = 0;
    let failed = 0;
    let pending = 0;
    filteredCustomers.forEach((c) => {
      const status = getTodayCallStatus(c);
      if (status?.callOutcome === 'CONNECTED') success++;
      else if (status?.callOutcome === 'DECLINED' || status?.callOutcome === 'NO_ANSWER') failed++;
      else pending++;
    });
    return { total: filteredCustomers.length, success, failed, pending };
  }, [filteredCustomers]);

  const shiftLastDate = (deltaDays: number) => {
    const d = parseStartOfDayLocal(lastDateTarget) || new Date();
    d.setDate(d.getDate() + deltaDays);
    setLastDateTarget(toLocalYMD(d));
  };

  const parsedTargetDate = parseStartOfDayLocal(lastDateTarget);
  const formattedTargetHeader = parsedTargetDate ? formatDateWithDay(parsedTargetDate) : lastDateTarget;

  return (
    <div className="min-h-screen bg-slate-50 pb-20">
      {/* Top Sticky Bar */}
      <div className="sticky top-0 z-20 bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 py-3 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[40px] min-w-[40px] -ml-1 flex items-center justify-center rounded-full text-slate-700 hover:bg-slate-100 transition-colors"
          aria-label="Back"
        >
          <ArrowLeft size={22} />
        </button>
        <h1 className="text-base font-bold text-slate-900 truncate flex items-center gap-2">
          <CalendarClock size={18} className="text-rose-600 shrink-0" />
          <span>Last Date</span>
        </h1>
        <span className="text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 px-2.5 py-1 rounded-full tabular-nums shrink-0">
          {lastDateStats.total}
        </span>
      </div>

      <div className="p-4 space-y-4">
        {/* Manual Last Date Selector & Summary Card */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900">Last Date Schedule</h2>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">{formattedTargetHeader}</p>
            </div>
            <div className="flex items-center p-1 bg-slate-100 rounded-xl shrink-0">
              <button
                type="button"
                onClick={() => setLastDateMode('UP_TO')}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition-all whitespace-nowrap ${
                  lastDateMode === 'UP_TO'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Due Till Date
              </button>
              <button
                type="button"
                onClick={() => setLastDateMode('EXACT')}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition-all whitespace-nowrap ${
                  lastDateMode === 'EXACT'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Exact Date
              </button>
            </div>
          </div>

          {/* Manual Date Picker Bar */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => shiftLastDate(-1)}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-slate-50 border border-slate-200 text-slate-700 hover:bg-slate-100 active:scale-95 transition-all shrink-0"
              title="Previous Day"
              aria-label="Previous Day"
            >
              <ChevronLeft size={18} />
            </button>
            <div className="relative flex-1">
              <input
                type="date"
                value={lastDateTarget}
                onChange={(e) => {
                  if (e.target.value) setLastDateTarget(e.target.value);
                }}
                className="w-full min-h-[44px] px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold text-slate-900 focus:bg-white focus:border-brand-500 outline-none tabular-nums"
                aria-label="Select Last Date"
              />
            </div>
            <button
              type="button"
              onClick={() => shiftLastDate(1)}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-slate-50 border border-slate-200 text-slate-700 hover:bg-slate-100 active:scale-95 transition-all shrink-0"
              title="Next Day"
              aria-label="Next Day"
            >
              <ChevronRight size={18} />
            </button>
            <button
              type="button"
              onClick={() => setLastDateTarget(toLocalYMD(new Date()))}
              className="min-h-[44px] px-3 rounded-xl bg-brand-50 border border-brand-200 text-brand-700 text-xs font-bold hover:bg-brand-100 active:scale-95 transition-all whitespace-nowrap shrink-0"
            >
              Today
            </button>
          </div>

          {/* Search Customers inside Last Date */}
          <div className="relative">
            <Search className="absolute left-3 top-3 text-slate-400" size={17} />
            <input
              type="text"
              placeholder="Search name, phone or S.No..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full min-h-[42px] bg-slate-50 border border-slate-200 pl-9 pr-3 py-2 rounded-xl text-sm text-slate-900 focus:bg-white focus:border-brand-500 outline-none"
            />
          </div>

          {/* Tabular Summary Strip */}
          <div className="grid grid-cols-4 gap-2 pt-2.5 border-t border-slate-100 text-center tabular-nums">
            <div>
              <span className="text-[11px] text-slate-500 block">Total</span>
              <span className="text-sm font-bold text-slate-900">{lastDateStats.total}</span>
            </div>
            <div>
              <span className="text-[11px] text-emerald-700 block">Success</span>
              <span className="text-sm font-bold text-emerald-700">{lastDateStats.success}</span>
            </div>
            <div>
              <span className="text-[11px] text-rose-700 block">Failed</span>
              <span className="text-sm font-bold text-rose-700">{lastDateStats.failed}</span>
            </div>
            <div>
              <span className="text-[11px] text-slate-500 block">Pending</span>
              <span className="text-sm font-bold text-slate-700">{lastDateStats.pending}</span>
            </div>
          </div>
        </div>

        {/* Last Date Customer List (S.No starts from 1) */}
        {filteredCustomers.length > 0 ? (
          <div className="space-y-3">
            {filteredCustomers.map((customer, index) => {
              const todayStatus = getTodayCallStatus(customer);
              const dueInfo = getDueDateInfo(customer);
              const isCallSuccess = todayStatus?.callOutcome === 'CONNECTED';
              const isCallFailed =
                todayStatus?.callOutcome === 'DECLINED' ||
                todayStatus?.callOutcome === 'NO_ANSWER';
              const primaryPhone = customer.phone
                ? customer.phone.split(/[,\/&|]+/)[0].trim()
                : '';

              let cardSurfaceClass = 'bg-white border-slate-200';
              if (isCallSuccess) {
                cardSurfaceClass = 'bg-emerald-50/85 border-emerald-300';
              } else if (isCallFailed) {
                cardSurfaceClass = 'bg-rose-50/90 border-rose-300';
              }

              return (
                <div
                  key={customer.id}
                  onClick={() => onSelectCustomer(customer)}
                  className={`p-4 rounded-2xl border shadow-sm cursor-pointer transition-all active:scale-[0.99] ${cardSurfaceClass}`}
                >
                  <div className="flex justify-between items-start gap-3">
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <div
                        className={`w-10 h-10 rounded-full flex items-center justify-center font-bold text-sm shrink-0 tabular-nums border ${
                          isCallSuccess
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : isCallFailed
                            ? 'bg-rose-600 text-white border-rose-600'
                            : 'bg-brand-50 text-brand-700 border-brand-100'
                        }`}
                      >
                        {index + 1}
                      </div>

                      <div className="min-w-0 flex-1">
                        <h3 className="font-bold text-slate-900 leading-tight truncate">
                          {customer.name}
                          {customer.sNo && (
                            <span className="ml-1.5 text-[11px] text-slate-400 font-normal tabular-nums">
                              #{customer.sNo}
                            </span>
                          )}
                        </h3>

                        <div className="flex items-center gap-1.5 mt-1 text-xs text-slate-500 flex-wrap">
                          <span>{customer.itemTaken || 'No Item'}</span>
                          {dueInfo && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span
                                className={
                                  dueInfo.isReached
                                    ? 'text-rose-700 font-semibold'
                                    : 'text-slate-600 font-medium'
                                }
                              >
                                Last Date: {dueInfo.formattedWithDay}
                              </span>
                            </>
                          )}
                        </div>

                        {(todayStatus || customer.lastDateStatus) && (
                          <div
                            className={`mt-1.5 flex items-center gap-1.5 text-xs font-semibold flex-wrap ${
                              isCallSuccess
                                ? 'text-emerald-700'
                                : isCallFailed
                                ? 'text-rose-700'
                                : 'text-slate-700'
                            }`}
                          >
                            {isCallSuccess && <CheckCircle size={13} className="shrink-0" />}
                            {isCallFailed && <PhoneMissed size={13} className="shrink-0" />}
                            <span>
                              {isCallSuccess
                                ? customer.lastDateStatus || 'Call Success'
                                : isCallFailed
                                ? customer.lastDateStatus ||
                                  (todayStatus?.callOutcome === 'DECLINED'
                                    ? 'Call Failed · Declined'
                                    : 'Call Failed · No Answer')
                                : customer.lastDateStatus}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="text-right shrink-0 tabular-nums">
                      <p
                        className={`font-bold text-base ${
                          customer.balance > 0 ? 'text-rose-600' : 'text-emerald-600'
                        }`}
                      >
                        {settings.currencySymbol}
                        {(customer.balance * settings.conversionRate).toLocaleString('en-IN', {
                          maximumFractionDigits: 0
                        })}
                      </p>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        {formatShortDate(customer.date)}
                      </p>
                    </div>
                  </div>

                  {/* Quick Action Strip */}
                  <div
                    className="mt-3 pt-2.5 border-t border-slate-200/70 grid grid-cols-3 gap-2"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {primaryPhone ? (
                      <a
                        href={`tel:${primaryPhone}`}
                        className="min-h-[40px] px-2 py-1.5 rounded-xl bg-white border border-slate-200 text-slate-700 text-xs font-semibold flex items-center justify-center gap-1.5 hover:bg-slate-50 active:scale-95 transition-all whitespace-nowrap"
                      >
                        <Phone size={13} className="text-brand-600 shrink-0" /> Call
                      </a>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onSelectCustomer(customer)}
                        className="min-h-[40px] px-2 py-1.5 rounded-xl bg-white border border-slate-200 text-slate-500 text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
                      >
                        <Phone size={13} className="shrink-0" /> Profile
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setActionInitialOutcome('CONNECTED');
                        setActionCustomer(customer);
                      }}
                      className={`min-h-[40px] px-2 py-1.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition-all active:scale-95 whitespace-nowrap ${
                        isCallSuccess
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                      }`}
                    >
                      <CheckCircle size={13} className="shrink-0" /> Update
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setActionInitialOutcome('NO_ANSWER');
                        setActionCustomer(customer);
                      }}
                      className={`min-h-[40px] px-2 py-1.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition-all active:scale-95 whitespace-nowrap ${
                        isCallFailed
                          ? 'bg-rose-600 text-white border-rose-600'
                          : 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
                      }`}
                    >
                      <PhoneMissed size={13} className="shrink-0" /> Failed
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="text-center py-12 px-4 bg-white rounded-2xl border border-slate-200">
            <CalendarClock size={32} className="mx-auto text-slate-300 mb-2" />
            <p className="text-sm font-semibold text-slate-600">
              No customers with Last Date {lastDateMode === 'EXACT' ? 'on' : 'up to'}{' '}
              {formattedTargetHeader}
            </p>
            <p className="text-xs text-slate-400 mt-1">
              Try changing the date above or switching between Due Till Date and Exact Date.
            </p>
          </div>
        )}
      </div>

      {/* Last Date Status / Amount / Extension & Penalty Modal */}
      <LastDateActionModal
        customer={actionCustomer}
        isOpen={Boolean(actionCustomer)}
        initialOutcome={actionInitialOutcome}
        onClose={() => setActionCustomer(null)}
        onSave={onUpdateCustomer}
        settings={settings}
        user={user}
      />
    </div>
  );
};
