import React, { useState, useEffect } from 'react';
import {
  X,
  CheckCircle,
  PhoneOff,
  PhoneMissed,
  Wallet,
  CalendarClock,
  MessageSquare
} from 'lucide-react';
import {
  Customer,
  AppSettings,
  User,
  ActivityLog,
  ActivityType,
  CallOutcome
} from '../types';
import {
  addGlobalActivityLog,
  formatDateWithDay,
  getDueDateInfo,
  parseStartOfDayLocal,
  toLocalYMD
} from '../services/storageService';
import { addToSyncQueue } from '../services/syncService';
import { computeActorKey } from '../services/authService';

interface LastDateActionModalProps {
  customer: Customer | null;
  isOpen: boolean;
  initialOutcome?: CallOutcome;
  onClose: () => void;
  onSave: (updatedCustomer: Customer) => void;
  settings: AppSettings;
  user: User;
}

type ActionTab = 'AMOUNT' | 'EXTEND' | 'NOTE';

export const LastDateActionModal: React.FC<LastDateActionModalProps> = ({
  customer,
  isOpen,
  initialOutcome = 'CONNECTED',
  onClose,
  onSave,
  settings,
  user
}) => {
  const [callOutcome, setCallOutcome] = useState<CallOutcome>(initialOutcome);
  const [activeTab, setActiveTab] = useState<ActionTab>('AMOUNT');

  // Amount Update state
  const [amountMode, setAmountMode] = useState<'PAID' | 'SET_BALANCE'>('PAID');
  const [amountValue, setAmountValue] = useState<string>('');

  // Date Extension + Penalty state
  const [newLastDate, setNewLastDate] = useState<string>('');
  const [penaltyValue, setPenaltyValue] = useState<string>('0');

  // Note state
  const [statusNote, setStatusNote] = useState<string>('');

  useEffect(() => {
    if (!customer || !isOpen) return;
    setCallOutcome(initialOutcome);
    setActiveTab(initialOutcome === 'CONNECTED' ? 'AMOUNT' : 'NOTE');
    setAmountMode('PAID');
    setAmountValue('');
    setPenaltyValue('0');
    setStatusNote('');

    const baseDate = new Date();
    baseDate.setDate(baseDate.getDate() + 1);
    setNewLastDate(toLocalYMD(baseDate));
  }, [customer, isOpen, initialOutcome]);

  if (!isOpen || !customer) return null;

  const dueInfo = getDueDateInfo(customer);
  const currentBalanceDisplay = Math.round(customer.balance * settings.conversionRate);
  const parsedAmount = Math.max(0, parseFloat(amountValue) || 0);
  const parsedPenalty = Math.max(0, parseFloat(penaltyValue) || 0);

  const previewBalanceAfterAmount =
    amountMode === 'PAID'
      ? Math.max(0, customer.balance - parsedAmount)
      : parsedAmount;

  const previewBalanceAfterPenalty = customer.balance + parsedPenalty;

  const handleQuickExtendDays = (days: number) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    setNewLastDate(toLocalYMD(d));
  };

  const createLog = (
    type: ActivityType,
    details: string,
    outcome?: CallOutcome
  ): ActivityLog => {
    addGlobalActivityLog(type, details, {
      customerName: customer.name,
      customerPhone: customer.phone,
      callOutcome: outcome
    });
    addToSyncQueue(
      type === 'CALL' ? `Call: ${outcome || 'Attempt'}` : type,
      `${details} (${customer.name})`,
      user
    );
    const actorKey = computeActorKey(user.name, user.emailOrPhone) || undefined;
    return {
      id: crypto.randomUUID(),
      type,
      userId: user.id,
      userName: user.name,
      actorKey,
      timestamp: new Date().toISOString(),
      details,
      callOutcome: outcome,
      customerName: customer.name,
      customerPhone: customer.phone
    };
  };

  const handleConfirm = () => {
    const nowIso = new Date().toISOString();
    const newLogs: ActivityLog[] = [];
    let updatedBalance = customer.balance;
    let updatedFollowUpDate = customer.followUpDate;
    let updatedPromisedDate = customer.promisedPaymentDate;
    let updatedDuration = customer.followUpDuration;
    let updatedSetAt = customer.followUpSetAt;
    let statusSummary = '';

    if (callOutcome === 'CONNECTED') {
      if (activeTab === 'AMOUNT') {
        if (parsedAmount <= 0 && amountMode === 'PAID') {
          statusSummary = 'Call Success';
          newLogs.push(createLog('CALL', 'Last Date Call Success', 'CONNECTED'));
        } else if (amountMode === 'PAID') {
          updatedBalance = Math.max(0, customer.balance - parsedAmount);
          const formattedPaid = parsedAmount.toLocaleString('en-IN');
          statusSummary =
            updatedBalance === 0
              ? `Call Success · Paid Full (${settings.currencySymbol}${formattedPaid})`
              : `Call Success · Paid ${settings.currencySymbol}${formattedPaid}`;
          newLogs.push(
            createLog(
              'PAYMENT',
              `Paid ${settings.currencySymbol}${formattedPaid} (Last Date). New Balance: ${settings.currencySymbol}${updatedBalance.toLocaleString('en-IN')}`
            )
          );
          newLogs.push(
            createLog(
              'CALL',
              `Last Date Call Success: Received ${settings.currencySymbol}${formattedPaid}`,
              'CONNECTED'
            )
          );
        } else {
          updatedBalance = parsedAmount;
          const formattedBal = updatedBalance.toLocaleString('en-IN');
          statusSummary = `Call Success · Balance Updated to ${settings.currencySymbol}${formattedBal}`;
          newLogs.push(
            createLog(
              'UPDATE',
              `Updated Balance to ${settings.currencySymbol}${formattedBal} (Last Date)`
            )
          );
          newLogs.push(
            createLog(
              'CALL',
              `Last Date Call Success: Balance updated to ${settings.currencySymbol}${formattedBal}`,
              'CONNECTED'
            )
          );
        }
      } else if (activeTab === 'EXTEND') {
        const parsedTarget = parseStartOfDayLocal(newLastDate);
        if (!parsedTarget) return;

        const targetNoon = new Date(
          parsedTarget.getFullYear(),
          parsedTarget.getMonth(),
          parsedTarget.getDate(),
          12,
          0,
          0,
          0
        );
        const readable = formatDateWithDay(parsedTarget);

        updatedFollowUpDate = newLastDate;
        updatedPromisedDate = targetNoon.toISOString();
        updatedDuration = undefined;
        updatedSetAt = undefined;

        if (parsedPenalty > 0) {
          updatedBalance = customer.balance + parsedPenalty;
          const formattedPenalty = parsedPenalty.toLocaleString('en-IN');
          statusSummary = `Extended to ${readable} (+${settings.currencySymbol}${formattedPenalty} Penalty)`;
          newLogs.push(
            createLog(
              'UPDATE',
              `Date Extended to ${readable} with ${settings.currencySymbol}${formattedPenalty} penalty. New Balance: ${settings.currencySymbol}${updatedBalance.toLocaleString('en-IN')}`
            )
          );
          newLogs.push(
            createLog(
              'CALL',
              `Last Date Call Success: Extended to ${readable} (+${settings.currencySymbol}${formattedPenalty} penalty)`,
              'CONNECTED'
            )
          );
        } else {
          statusSummary = `Extended to ${readable}`;
          newLogs.push(
            createLog('UPDATE', `Date Extended to ${readable} (No penalty)`)
          );
          newLogs.push(
            createLog(
              'CALL',
              `Last Date Call Success: Extended to ${readable}`,
              'CONNECTED'
            )
          );
        }
      } else {
        const noteText = statusNote.trim();
        statusSummary = noteText ? `Call Success · ${noteText}` : 'Call Success';
        newLogs.push(
          createLog(
            'CALL',
            noteText ? `Last Date Call Success: ${noteText}` : 'Last Date Call Success',
            'CONNECTED'
          )
        );
      }
    } else {
      const failLabel = callOutcome === 'DECLINED' ? 'Call Declined' : 'No Answer';
      const noteText = statusNote.trim();
      statusSummary = noteText ? `${failLabel} · ${noteText}` : `Call Failed (${failLabel})`;
      newLogs.push(
        createLog(
          'CALL',
          noteText ? `Last Date ${failLabel}: ${noteText}` : `Last Date ${failLabel}`,
          callOutcome
        )
      );
    }

    const updatedCustomer: Customer = {
      ...customer,
      balance: updatedBalance,
      followUpDate: updatedFollowUpDate,
      promisedPaymentDate: updatedPromisedDate,
      followUpDuration: updatedDuration,
      followUpSetAt: updatedSetAt,
      lastDateStatus: statusSummary,
      lastDateStatusAt: nowIso,
      activityLogs: [...newLogs, ...(customer.activityLogs || [])]
    };

    onSave(updatedCustomer);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-sm animate-fade-in"
      onClick={onClose}
    >
      <div
        className="bg-white w-full max-w-md rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl max-h-[90vh] overflow-y-auto animate-slide-up"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drag Handle (Mobile) */}
        <div className="w-10 h-1 bg-slate-200 rounded-full mx-auto mb-3 sm:hidden" />

        {/* Header */}
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-slate-900 truncate">{customer.name}</h3>
            <div className="flex items-center gap-2 text-xs text-slate-500 mt-0.5 tabular-nums flex-wrap">
              <span className="font-semibold text-slate-700">
                Due: {settings.currencySymbol}{currentBalanceDisplay.toLocaleString('en-IN')}
              </span>
              {dueInfo && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Last Date: {dueInfo.formattedWithDay}</span>
                </>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full bg-slate-100 text-slate-500 hover:bg-slate-200 transition-colors shrink-0"
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        {/* Call Outcome Selector */}
        <div className="mt-4">
          <label className="text-xs font-semibold text-slate-600 block mb-2">
            Call Status
          </label>
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => {
                setCallOutcome('CONNECTED');
                if (activeTab === 'NOTE') setActiveTab('AMOUNT');
              }}
              className={`min-h-[44px] px-2 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition-all whitespace-nowrap ${
                callOutcome === 'CONNECTED'
                  ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
              }`}
            >
              <CheckCircle size={15} /> Call Success
            </button>
            <button
              type="button"
              onClick={() => {
                setCallOutcome('NO_ANSWER');
                setActiveTab('NOTE');
              }}
              className={`min-h-[44px] px-2 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition-all whitespace-nowrap ${
                callOutcome === 'NO_ANSWER'
                  ? 'bg-rose-600 text-white border-rose-600 shadow-sm'
                  : 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
              }`}
            >
              <PhoneMissed size={15} /> No Answer
            </button>
            <button
              type="button"
              onClick={() => {
                setCallOutcome('DECLINED');
                setActiveTab('NOTE');
              }}
              className={`min-h-[44px] px-2 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition-all whitespace-nowrap ${
                callOutcome === 'DECLINED'
                  ? 'bg-red-700 text-white border-red-700 shadow-sm'
                  : 'bg-red-50 text-red-700 border-red-200 hover:bg-red-100'
              }`}
            >
              <PhoneOff size={15} /> Declined
            </button>
          </div>
        </div>

        {/* Status Update Section (When Call Success) */}
        {callOutcome === 'CONNECTED' && (
          <div className="mt-4">
            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-xl mb-4">
              <button
                type="button"
                onClick={() => setActiveTab('AMOUNT')}
                className={`min-h-[40px] px-2 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 transition-all whitespace-nowrap ${
                  activeTab === 'AMOUNT'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Wallet size={14} /> Amount
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('EXTEND')}
                className={`min-h-[40px] px-2 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 transition-all whitespace-nowrap ${
                  activeTab === 'EXTEND'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <CalendarClock size={14} /> Date + Penalty
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('NOTE')}
                className={`min-h-[40px] px-2 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 transition-all whitespace-nowrap ${
                  activeTab === 'NOTE'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <MessageSquare size={14} /> Note
              </button>
            </div>

            {/* Tab 1: Amount Updation */}
            {activeTab === 'AMOUNT' && (
              <div className="space-y-3">
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setAmountMode('PAID')}
                    className={`flex-1 py-2 rounded-xl text-xs font-bold border transition-colors ${
                      amountMode === 'PAID'
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                        : 'bg-white text-slate-600 border-slate-200'
                    }`}
                  >
                    Payment Received
                  </button>
                  <button
                    type="button"
                    onClick={() => setAmountMode('SET_BALANCE')}
                    className={`flex-1 py-2 rounded-xl text-xs font-bold border transition-colors ${
                      amountMode === 'SET_BALANCE'
                        ? 'bg-brand-50 text-brand-800 border-brand-300'
                        : 'bg-white text-slate-600 border-slate-200'
                    }`}
                  >
                    Set Exact Balance
                  </button>
                </div>

                <div className="relative">
                  <span className="absolute left-3.5 top-3 text-lg font-bold text-slate-400">
                    {settings.currencySymbol}
                  </span>
                  <input
                    type="number"
                    min="0"
                    inputMode="decimal"
                    value={amountValue}
                    onChange={(e) => setAmountValue(e.target.value)}
                    placeholder={amountMode === 'PAID' ? 'Enter received amount' : 'Enter new balance'}
                    className="w-full pl-9 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-lg font-bold text-slate-900 focus:bg-white focus:border-emerald-500 outline-none tabular-nums"
                  />
                </div>

                <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-1">
                  {[100, 200, 500, 1000].map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => setAmountValue(amt.toString())}
                      className="px-3 py-1.5 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-lg text-xs font-bold whitespace-nowrap hover:bg-emerald-100"
                    >
                      {settings.currencySymbol}{amt}
                    </button>
                  ))}
                  {amountMode === 'PAID' && customer.balance > 0 && (
                    <button
                      type="button"
                      onClick={() => setAmountValue(customer.balance.toString())}
                      className="px-3 py-1.5 bg-slate-900 text-white rounded-lg text-xs font-bold whitespace-nowrap"
                    >
                      Full Due ({settings.currencySymbol}{customer.balance.toLocaleString('en-IN')})
                    </button>
                  )}
                </div>

                <div className="flex items-center justify-between text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 tabular-nums">
                  <span className="text-slate-600">Updated Balance</span>
                  <span className="font-bold text-slate-900">
                    {settings.currencySymbol}{previewBalanceAfterAmount.toLocaleString('en-IN')}
                  </span>
                </div>
              </div>
            )}

            {/* Tab 2: Date Extension + Penalty */}
            {activeTab === 'EXTEND' && (
              <div className="space-y-3.5">
                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1.5">
                    Extend Last Date To
                  </label>
                  <input
                    type="date"
                    value={newLastDate}
                    onChange={(e) => setNewLastDate(e.target.value)}
                    className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold text-slate-900 focus:bg-white focus:border-brand-500 outline-none"
                  />
                  <div className="flex gap-1.5 overflow-x-auto no-scrollbar mt-2 pb-1">
                    {[1, 2, 5, 7, 30].map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => handleQuickExtendDays(d)}
                        className="px-3 py-1.5 bg-brand-50 text-brand-700 border border-brand-200 rounded-lg text-xs font-bold whitespace-nowrap hover:bg-brand-100"
                      >
                        +{d} {d === 1 ? 'Day' : 'Days'}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-100">
                  <label className="text-xs font-semibold text-slate-600 block mb-1.5">
                    Date Extension Penalty ({settings.currencySymbol})
                  </label>
                  <div className="flex gap-1.5 overflow-x-auto no-scrollbar mb-2 pb-1">
                    {[0, 100, 200, 500].map((pen) => (
                      <button
                        key={pen}
                        type="button"
                        onClick={() => setPenaltyValue(pen.toString())}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold border whitespace-nowrap transition-colors ${
                          parsedPenalty === pen
                            ? 'bg-amber-600 text-white border-amber-600'
                            : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                        }`}
                      >
                        {pen === 0 ? 'No Penalty' : `+${settings.currencySymbol}${pen}`}
                      </button>
                    ))}
                  </div>
                  <div className="relative">
                    <span className="absolute left-3.5 top-2.5 text-sm font-bold text-slate-400">
                      {settings.currencySymbol}
                    </span>
                    <input
                      type="number"
                      min="0"
                      inputMode="decimal"
                      value={penaltyValue}
                      onChange={(e) => setPenaltyValue(e.target.value)}
                      placeholder="Manual penalty amount"
                      className="w-full pl-8 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold text-slate-900 focus:bg-white focus:border-amber-500 outline-none tabular-nums"
                    />
                  </div>
                </div>

                <div className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 space-y-1 text-xs tabular-nums">
                  <div className="flex justify-between">
                    <span className="text-slate-600">New Last Date</span>
                    <span className="font-bold text-slate-900">
                      {(() => {
                        const d = parseStartOfDayLocal(newLastDate);
                        return d ? formatDateWithDay(d) : '-';
                      })()}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Updated Balance</span>
                    <span className="font-bold text-slate-900">
                      {settings.currencySymbol}{previewBalanceAfterPenalty.toLocaleString('en-IN')}
                      {parsedPenalty > 0 ? ` (+${settings.currencySymbol}${parsedPenalty})` : ''}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Tab 3: Status Note */}
            {activeTab === 'NOTE' && (
              <div className="space-y-2.5">
                <div className="flex gap-1.5 flex-wrap">
                  {['Will pay today evening', 'Requested callback', 'Confirmed payment'].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setStatusNote(preset)}
                      className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-medium"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                <textarea
                  rows={2}
                  value={statusNote}
                  onChange={(e) => setStatusNote(e.target.value)}
                  placeholder="Enter status update note..."
                  className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-800 focus:bg-white focus:border-brand-500 outline-none resize-none"
                />
              </div>
            )}
          </div>
        )}

        {/* Call Failed Note */}
        {callOutcome !== 'CONNECTED' && (
          <div className="mt-4 space-y-2.5">
            <label className="text-xs font-semibold text-slate-600 block">
              Failure Reason (Optional)
            </label>
            <div className="flex gap-1.5 flex-wrap">
              {['Switched off', 'Not reachable', 'Did not pick up', 'Busy'].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setStatusNote(preset)}
                  className="px-2.5 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-lg text-xs font-medium"
                >
                  {preset}
                </button>
              ))}
            </div>
            <textarea
              rows={2}
              value={statusNote}
              onChange={(e) => setStatusNote(e.target.value)}
              placeholder="Optional note for failed call..."
              className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-800 focus:bg-white focus:border-rose-500 outline-none resize-none"
            />
          </div>
        )}

        {/* Footer Buttons */}
        <div className="mt-5 flex gap-2.5 pt-3 border-t border-slate-100">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 min-h-[44px] py-2.5 rounded-xl bg-slate-100 text-slate-700 font-semibold text-sm hover:bg-slate-200 transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            className={`flex-[2] min-h-[44px] py-2.5 rounded-xl text-white font-bold text-sm shadow-sm transition-all active:scale-[0.98] ${
              callOutcome === 'CONNECTED'
                ? 'bg-emerald-600 hover:bg-emerald-700'
                : 'bg-rose-600 hover:bg-rose-700'
            }`}
          >
            {callOutcome === 'CONNECTED' ? 'Save Status & Highlight Green' : 'Mark Call Failed (Red)'}
          </button>
        </div>
      </div>
    </div>
  );
};
