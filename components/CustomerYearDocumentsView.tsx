import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  ArrowLeft,
  CalendarRange,
  FileSpreadsheet,
  Search,
  Sparkles,
  Download,
  ChevronRight,
  Mic,
  MicOff,
  FolderOpen,
  X,
  User as UserIcon
} from 'lucide-react';
import { AppSettings, Customer, Language, SheetMetadata, YearArchiveRecord } from '../types';
import {
  getYearArchiveSnapshot,
  parseFlexibleCustomerDate,
  exportToCSV,
  getDueDateInfo
} from '../services/storageService';
import { analyzeYearArchiveWithAI } from '../services/geminiService';
import { listenForSpeechText } from '../services/voiceUtils';

interface CustomerYearDocumentsViewProps {
  onBack: () => void;
  onSelectCustomer: (customer: Customer, sheetId: string) => void;
  onOpenSheet: (sheetId: string) => void;
  activeSheetId: string | null;
  settings: AppSettings;
  language: Language;
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FULL_MONTH_NAMES = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december'
];

const formatDotDate = (d: Date): string => {
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  return `${day}.${month}.${year}`;
};

export const CustomerYearDocumentsView: React.FC<CustomerYearDocumentsViewProps> = ({
  onBack,
  onSelectCustomer,
  onOpenSheet,
  activeSheetId,
  settings,
  language
}) => {
  const snapshot = useMemo(() => getYearArchiveSnapshot(), []);
  const currentYear = new Date().getFullYear();

  // Default to latest year that actually has records, otherwise currentYear
  const defaultYear = useMemo(() => {
    if (snapshot.records.length > 0) {
      const yearsWithData = snapshot.records.map(r => r.year);
      if (yearsWithData.includes(currentYear)) return currentYear;
      return Math.max(...yearsWithData);
    }
    return currentYear;
  }, [snapshot.records, currentYear]);

  const [selectedYear, setSelectedYear] = useState<number>(defaultYear);
  const [selectedMonth, setSelectedMonth] = useState<number | null>(null); // null = entire year 1.1..31.12
  const [selectedSheetFilter, setSelectedSheetFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'DUE' | 'PAID'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<'DATE_ASC' | 'DATE_DESC' | 'BALANCE_DESC'>('DATE_ASC');

  // AI Smart Summary state
  const [aiInsight, setAiInsight] = useState<string>('');
  const [isAnalyzing, setIsAnalyzing] = useState(false);

  // Voice Search state
  const [isVoiceSearching, setIsVoiceSearching] = useState(false);
  const voiceRef = useRef<any>(null);

  useEffect(() => {
    return () => {
      if (voiceRef.current) {
        try { voiceRef.current.abort(); } catch {}
      }
    };
  }, []);

  // Reset sub-filters & stale AI text when year switches
  const handleSelectYear = (yr: number) => {
    setSelectedYear(yr);
    setSelectedMonth(null);
    setSelectedSheetFilter('ALL');
    setAiInsight('');
  };

  // Strict 01.01.YYYY to 31.12.YYYY boundaries
  const yearStartMs = useMemo(() => new Date(selectedYear, 0, 1, 0, 0, 0, 0).getTime(), [selectedYear]);
  const yearEndMs = useMemo(() => new Date(selectedYear, 11, 31, 23, 59, 59, 999).getTime(), [selectedYear]);

  // All customer records strictly within 1.1.{selectedYear} - 31.12.{selectedYear}
  const yearRecords = useMemo<YearArchiveRecord[]>(() => {
    return snapshot.records.filter(r => {
      const t = r.recordDate.getTime();
      return t >= yearStartMs && t <= yearEndMs;
    });
  }, [snapshot.records, yearStartMs, yearEndMs]);

  // All uploaded documents (sheets) linked to selectedYear (uploaded/updated in year OR containing year records OR named with year)
  const yearDocuments = useMemo(() => {
    const docStatsMap = new Map<string, {
      sheet: SheetMetadata;
      yearRecordCount: number;
      yearBalance: number;
    }>();

    const yearStr = String(selectedYear);

    snapshot.sheets.forEach(sheet => {
      const created = parseFlexibleCustomerDate(sheet.createdAt);
      const updated = parseFlexibleCustomerDate(sheet.updatedAt);
      const matchingYearRecords = yearRecords.filter(r => r.sheetId === sheet.id);
      const belongsByDate =
        (created && created.getFullYear() === selectedYear) ||
        (updated && updated.getFullYear() === selectedYear);
      const belongsByName = (sheet.name || '').includes(yearStr);

      if (matchingYearRecords.length > 0 || belongsByDate || belongsByName) {
        const yearBalance = matchingYearRecords.reduce((sum, r) => sum + (r.customer.balance || 0), 0);
        docStatsMap.set(sheet.id, {
          sheet,
          yearRecordCount: matchingYearRecords.length,
          yearBalance
        });
      }
    });

    return Array.from(docStatsMap.values()).sort(
      (a, b) => b.yearRecordCount - a.yearRecordCount ||
        new Date(b.sheet.updatedAt || b.sheet.createdAt).getTime() -
        new Date(a.sheet.updatedAt || a.sheet.createdAt).getTime()
    );
  }, [snapshot.sheets, yearRecords, selectedYear]);

  // Monthly distribution across Jan-Dec for the selected year
  const monthlyBreakdown = useMemo(() => {
    return MONTH_NAMES.map((label, idx) => {
      const recs = yearRecords.filter(r => r.monthIndex === idx);
      const balance = recs.reduce((s, r) => s + (r.customer.balance || 0), 0);
      return { monthIndex: idx, label, count: recs.length, balance };
    });
  }, [yearRecords]);

  // Annual KPI totals for 01.01.{selectedYear} - 31.12.{selectedYear}
  const yearStats = useMemo(() => {
    let totalBilled = 0;
    let totalBalance = 0;
    let paidCount = 0;
    let dueCount = 0;

    yearRecords.forEach(r => {
      const bal = Number(r.customer.balance) || 0;
      const tot = Number(r.customer.totalAmount) || bal;
      totalBilled += tot;
      totalBalance += bal;
      if (bal > 0) dueCount++;
      else paidCount++;
    });

    const peakMonth = monthlyBreakdown.reduce(
      (best, cur) => (cur.count > best.count ? cur : best),
      monthlyBreakdown[0]
    );

    const topDueNames = [...yearRecords]
      .filter(r => (r.customer.balance || 0) > 0)
      .sort((a, b) => (b.customer.balance || 0) - (a.customer.balance || 0))
      .slice(0, 5)
      .map(r => `${r.customer.name} (${settings.currencySymbol}${Math.round((r.customer.balance || 0) * settings.conversionRate).toLocaleString('en-IN')})`);

    return {
      totalProfiles: yearRecords.length,
      documentCount: yearDocuments.length,
      totalBilled,
      totalBalance,
      paidCount,
      dueCount,
      peakMonthLabel: peakMonth ? peakMonth.label : '-',
      peakMonthCount: peakMonth ? peakMonth.count : 0,
      topDueNames
    };
  }, [yearRecords, yearDocuments.length, monthlyBreakdown, settings]);

  // Filtered + Smart Search + Sorted list
  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const matched = yearRecords.filter(r => {
      if (selectedMonth !== null && r.monthIndex !== selectedMonth) return false;
      if (selectedSheetFilter !== 'ALL' && r.sheetId !== selectedSheetFilter) return false;

      const bal = Number(r.customer.balance) || 0;
      if (statusFilter === 'DUE' && bal <= 0) return false;
      if (statusFilter === 'PAID' && bal > 0) return false;

      if (!q) return true;

      // Smart query tokens (month names, "due"/"unpaid", "paid"/"cleared", text match)
      const tokens = q.split(/\s+/).filter(Boolean);
      const customerMonthName = FULL_MONTH_NAMES[r.monthIndex];
      const customerMonthShort = MONTH_NAMES[r.monthIndex].toLowerCase();
      const dateDot = formatDotDate(r.recordDate);
      const searchableBlob = [
        r.customer.name,
        r.customer.phone,
        r.customer.sNo,
        r.customer.itemTaken,
        r.customer.address,
        r.customer.notes,
        r.sheetName,
        dateDot,
        customerMonthName,
        customerMonthShort
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      return tokens.every(tok => {
        if (tok === 'due' || tok === 'unpaid' || tok === 'pending') return bal > 0;
        if (tok === 'paid' || tok === 'cleared') return bal <= 0;
        return searchableBlob.includes(tok);
      });
    });

    return [...matched].sort((a, b) => {
      if (sortMode === 'DATE_ASC') {
        return a.recordDate.getTime() - b.recordDate.getTime() || a.customer.name.localeCompare(b.customer.name);
      }
      if (sortMode === 'DATE_DESC') {
        return b.recordDate.getTime() - a.recordDate.getTime() || a.customer.name.localeCompare(b.customer.name);
      }
      return (b.customer.balance || 0) - (a.customer.balance || 0);
    });
  }, [yearRecords, selectedMonth, selectedSheetFilter, statusFilter, searchQuery, sortMode]);

  const handleRunAiAnalysis = async () => {
    setIsAnalyzing(true);
    try {
      const result = await analyzeYearArchiveWithAI(
        {
          year: selectedYear,
          totalProfiles: yearStats.totalProfiles,
          documentCount: yearStats.documentCount,
          totalBilled: yearStats.totalBilled * settings.conversionRate,
          totalBalance: yearStats.totalBalance * settings.conversionRate,
          paidCount: yearStats.paidCount,
          dueCount: yearStats.dueCount,
          peakMonthLabel: yearStats.peakMonthLabel,
          peakMonthCount: yearStats.peakMonthCount,
          topDueNames: yearStats.topDueNames,
          currencySymbol: settings.currencySymbol
        },
        language
      );
      setAiInsight(result);
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleToggleVoiceSearch = () => {
    if (isVoiceSearching) {
      if (voiceRef.current) {
        try { voiceRef.current.stop(); } catch {}
        voiceRef.current = null;
      }
      setIsVoiceSearching(false);
      return;
    }
    setIsVoiceSearching(true);
    voiceRef.current = listenForSpeechText(
      language,
      (transcript) => {
        setSearchQuery(transcript);
      },
      () => {
        setIsVoiceSearching(false);
        voiceRef.current = null;
      },
      () => {
        setIsVoiceSearching(false);
        voiceRef.current = null;
      }
    );
  };

  const handleExportYearCsv = () => {
    if (filteredRecords.length === 0) return;
    exportToCSV(
      filteredRecords.map(r => r.customer),
      `Customer_Documents_${selectedYear}_01-01_${selectedYear}_to_31-12_${selectedYear}`
    );
  };

  // Ensure year selector offers a rich range (all discovered years + 2020..currentYear+1)
  const yearSelectorList = useMemo(() => {
    const set = new Set<number>(snapshot.availableYears);
    for (let y = currentYear + 1; y >= Math.min(currentYear - 4, 2022); y--) {
      set.add(y);
    }
    return Array.from(set).sort((a, b) => b - a);
  }, [snapshot.availableYears, currentYear]);

  const activeRangeLabel = selectedMonth !== null
    ? `${String(1).padStart(2, '0')}.${String(selectedMonth + 1).padStart(2, '0')}.${selectedYear} – ${String(new Date(selectedYear, selectedMonth + 1, 0).getDate()).padStart(2, '0')}.${String(selectedMonth + 1).padStart(2, '0')}.${selectedYear}`
    : `01.01.${selectedYear} – 31.12.${selectedYear}`;

  return (
    <div className="min-h-screen bg-slate-50 pb-20">
      {/* Top Sticky Bar */}
      <div className="sticky top-0 z-20 bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 py-3 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] min-w-[44px] -ml-1 flex items-center justify-center rounded-full text-slate-700 hover:bg-slate-100 transition-colors"
          aria-label="Back"
        >
          <ArrowLeft size={22} />
        </button>
        <h1 className="text-base font-bold text-slate-900 truncate flex items-center gap-2">
          <CalendarRange size={18} className="text-violet-600 shrink-0" />
          <span>Customer Year Documents</span>
        </h1>
        <button
          type="button"
          onClick={handleExportYearCsv}
          disabled={filteredRecords.length === 0}
          className="min-h-[44px] px-3 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-40 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
          title={`Export ${selectedYear} CSV`}
        >
          <Download size={14} /> Export
        </button>
      </div>

      <div className="p-4 space-y-4">
        {/* Year Selector Bar */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900">Select Archive Year</h2>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                Range: {activeRangeLabel}
              </p>
            </div>
            <select
              value={selectedYear}
              onChange={(e) => handleSelectYear(parseInt(e.target.value, 10))}
              className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-800 tabular-nums focus:outline-none focus:border-violet-500"
              aria-label="Jump to year"
            >
              {yearSelectorList.map(yr => (
                <option key={yr} value={yr}>{yr}</option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
            {yearSelectorList.map(yr => {
              const countForYr = snapshot.records.filter(r => r.year === yr).length;
              const isSelected = yr === selectedYear;
              return (
                <button
                  key={yr}
                  type="button"
                  onClick={() => handleSelectYear(yr)}
                  className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-all border tabular-nums flex items-center gap-1.5 ${
                    isSelected
                      ? 'bg-violet-600 text-white border-violet-600 shadow-sm'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <span>{yr}</span>
                  <span className={`text-[11px] font-semibold ${isSelected ? 'text-violet-100' : 'text-slate-400'}`}>
                    ({countForYr})
                  </span>
                </button>
              );
            })}
          </div>

          {/* 3-Metric Year Summary */}
          <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 tabular-nums">
            <div className="bg-slate-50 rounded-xl p-2.5">
              <span className="text-[11px] font-medium text-slate-500 block">Profiles</span>
              <span className="text-lg font-extrabold text-slate-900">{yearStats.totalProfiles}</span>
            </div>
            <div className="bg-slate-50 rounded-xl p-2.5">
              <span className="text-[11px] font-medium text-slate-500 block">Documents</span>
              <span className="text-lg font-extrabold text-violet-700">{yearStats.documentCount}</span>
            </div>
            <div className="bg-slate-50 rounded-xl p-2.5">
              <span className="text-[11px] font-medium text-slate-500 block">Balance Due</span>
              <span className="text-base font-extrabold text-rose-600 truncate block">
                {settings.currencySymbol}{Math.round(yearStats.totalBalance * settings.conversionRate).toLocaleString('en-IN')}
              </span>
            </div>
          </div>
        </div>

        {/* AI Smart Insights Card */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-9 h-9 rounded-xl bg-violet-50 text-violet-600 flex items-center justify-center shrink-0">
                <Sparkles size={18} />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">AI Smart Year Insights</h3>
                <p className="text-[11px] text-slate-500 tabular-nums">
                  {yearStats.paidCount} cleared · {yearStats.dueCount} pending · Peak: {yearStats.peakMonthLabel}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleRunAiAnalysis}
              disabled={isAnalyzing}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-violet-600 text-white text-xs font-bold hover:bg-violet-700 disabled:opacity-50 whitespace-nowrap shrink-0 flex items-center gap-1.5 transition-colors"
            >
              <Sparkles size={14} />
              {isAnalyzing ? 'Analyzing...' : aiInsight ? 'Refresh AI' : 'Analyze Year'}
            </button>
          </div>

          {aiInsight && (
            <div className="bg-violet-50/70 border border-violet-100 rounded-xl p-3 text-xs text-slate-800 leading-relaxed whitespace-pre-line">
              {aiInsight}
            </div>
          )}

          {/* 12-Month Timeline Drilldown (Jan–Dec) */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-slate-700">Month Breakdown ({selectedYear})</span>
              {selectedMonth !== null && (
                <button
                  type="button"
                  onClick={() => setSelectedMonth(null)}
                  className="text-xs font-semibold text-violet-600 hover:text-violet-800"
                >
                  Show Full Year
                </button>
              )}
            </div>
            <div className="grid grid-cols-6 gap-1.5 tabular-nums">
              {monthlyBreakdown.map(m => {
                const isActive = selectedMonth === m.monthIndex;
                return (
                  <button
                    key={m.monthIndex}
                    type="button"
                    onClick={() => setSelectedMonth(isActive ? null : m.monthIndex)}
                    className={`py-2 px-1 rounded-xl border text-center transition-all ${
                      isActive
                        ? 'bg-slate-900 text-white border-slate-900'
                        : m.count > 0
                          ? 'bg-slate-50 text-slate-800 border-slate-200 hover:bg-violet-50 hover:border-violet-200'
                          : 'bg-white text-slate-400 border-slate-100'
                    }`}
                  >
                    <span className="block text-[10px] font-bold">{m.label}</span>
                    <span className={`block text-xs font-extrabold mt-0.5 ${isActive ? 'text-white' : m.count > 0 ? 'text-violet-700' : 'text-slate-300'}`}>
                      {m.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Uploaded Documents (Excel Sheets) for Selected Year */}
        <div className="space-y-2">
          <div className="flex items-center justify-between px-1">
            <h3 className="text-sm font-bold text-slate-800 flex items-center gap-1.5">
              <FileSpreadsheet size={16} className="text-emerald-600" />
              Uploaded Documents ({yearDocuments.length})
            </h3>
            {selectedSheetFilter !== 'ALL' && (
              <button
                type="button"
                onClick={() => setSelectedSheetFilter('ALL')}
                className="text-xs font-semibold text-violet-600 hover:text-violet-800"
              >
                All Documents
              </button>
            )}
          </div>

          {yearDocuments.length > 0 ? (
            <div className="flex gap-2.5 overflow-x-auto no-scrollbar pb-1">
              {yearDocuments.map(({ sheet, yearRecordCount, yearBalance }) => {
                const isDocFiltered = selectedSheetFilter === sheet.id;
                const isCurrentActive = activeSheetId === sheet.id;
                return (
                  <div
                    key={sheet.id}
                    className={`min-w-[220px] max-w-[240px] shrink-0 rounded-2xl border p-3.5 transition-all bg-white ${
                      isDocFiltered ? 'border-violet-500 ring-2 ring-violet-100' : 'border-slate-200 shadow-sm'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-900 truncate" title={sheet.name}>
                          {sheet.name}
                        </p>
                        <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                          {yearRecordCount} in {selectedYear} · {sheet.customerCount} total
                        </p>
                        <p className="text-[11px] font-semibold text-rose-600 mt-0.5 tabular-nums">
                          Due: {settings.currencySymbol}{Math.round(yearBalance * settings.conversionRate).toLocaleString('en-IN')}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 mt-3">
                      <button
                        type="button"
                        onClick={() => setSelectedSheetFilter(isDocFiltered ? 'ALL' : sheet.id)}
                        className={`flex-1 min-h-[36px] px-2.5 py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap ${
                          isDocFiltered
                            ? 'bg-violet-600 text-white'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        {isDocFiltered ? 'Filtered' : 'Filter List'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenSheet(sheet.id)}
                        className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 text-xs font-bold flex items-center gap-1 whitespace-nowrap"
                        title="Switch active sheet to this document"
                      >
                        <FolderOpen size={13} /> {isCurrentActive ? 'Active' : 'Open'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-slate-200 p-4 text-xs text-slate-500 text-center">
              No uploaded documents found for {selectedYear}.
            </div>
          )}
        </div>

        {/* Smart Search & Filters for Customer Profiles */}
        <div className="space-y-2.5">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search size={18} className="absolute left-3.5 top-3 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={`Smart search ${selectedYear}: name, phone, "due", "march"...`}
                className="w-full min-h-[44px] pl-10 pr-9 py-2.5 bg-white border border-slate-200 rounded-xl text-sm text-slate-800 focus:border-violet-500 focus:ring-2 focus:ring-violet-100 focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-2.5 p-1 text-slate-400 hover:text-slate-700"
                  aria-label="Clear search"
                >
                  <X size={16} />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={handleToggleVoiceSearch}
              className={`min-w-[44px] min-h-[44px] w-11 h-11 rounded-xl border flex items-center justify-center transition-colors shrink-0 ${
                isVoiceSearching
                  ? 'bg-rose-600 text-white border-rose-600'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
              title={isVoiceSearching ? 'Stop voice search' : 'Voice smart search'}
              aria-label="Voice smart search"
            >
              {isVoiceSearching ? <MicOff size={18} /> : <Mic size={18} />}
            </button>
          </div>

          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl">
              {(['ALL', 'DUE', 'PAID'] as const).map(tab => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setStatusFilter(tab)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                    statusFilter === tab
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab === 'ALL' ? `All (${yearStats.totalProfiles})` : tab === 'DUE' ? `Due (${yearStats.dueCount})` : `Paid (${yearStats.paidCount})`}
                </button>
              ))}
            </div>

            <select
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as any)}
              className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-slate-700 focus:outline-none"
            >
              <option value="DATE_ASC">Jan 1 → Dec 31</option>
              <option value="DATE_DESC">Dec 31 → Jan 1</option>
              <option value="BALANCE_DESC">Highest Due</option>
            </select>
          </div>
        </div>

        {/* Entire Year Customer Profiles List (1.1.YYYY to 31.12.YYYY) */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <h3 className="text-sm font-bold text-slate-800">
              Customer Profiles ({filteredRecords.length})
            </h3>
            <span className="text-[11px] font-medium text-slate-500 tabular-nums">
              {activeRangeLabel}
            </span>
          </div>

          {filteredRecords.length > 0 ? (
            <div className="space-y-2.5">
              {filteredRecords.map((record, idx) => {
                const { customer, sheetId, sheetName, recordDate } = record;
                const dueInfo = getDueDateInfo(customer);
                const bal = Number(customer.balance) || 0;

                return (
                  <button
                    key={`${sheetId}-${customer.id}-${idx}`}
                    type="button"
                    onClick={() => onSelectCustomer(customer, sheetId)}
                    className="w-full text-left bg-white rounded-2xl border border-slate-200 p-3.5 shadow-sm hover:border-violet-300 active:scale-[0.99] transition-all flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      {customer.imageUrl ? (
                        <img
                          src={customer.imageUrl}
                          alt={customer.name}
                          className="w-11 h-11 rounded-full object-cover border border-slate-200 shrink-0"
                        />
                      ) : (
                        <div className="w-11 h-11 rounded-full bg-violet-50 text-violet-700 border border-violet-100 flex items-center justify-center font-bold text-xs shrink-0 tabular-nums">
                          {customer.sNo ? `#${customer.sNo}` : <UserIcon size={18} />}
                        </div>
                      )}

                      <div className="min-w-0 flex-1">
                        <p className="font-bold text-slate-900 text-sm truncate">
                          {customer.name || 'Unnamed Customer'}
                        </p>
                        <p className="text-xs text-slate-500 truncate mt-0.5 tabular-nums">
                          <span>{formatDotDate(recordDate)}</span>
                          <span aria-hidden="true"> · </span>
                          <span>{customer.itemTaken || 'No Item'}</span>
                          <span aria-hidden="true"> · </span>
                          <span>{sheetName}</span>
                        </p>
                        {dueInfo && bal > 0 && (
                          <p className="text-[11px] font-medium text-rose-600 mt-0.5 tabular-nums">
                            Last Date: {dueInfo.formattedWithDay}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 tabular-nums">
                      <div className="text-right">
                        <p className={`text-sm font-extrabold ${bal > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                          {settings.currencySymbol}{Math.round(bal * settings.conversionRate).toLocaleString('en-IN')}
                        </p>
                        <p className="text-[11px] text-slate-400">
                          {bal > 0 ? 'Due' : 'Cleared'}
                        </p>
                      </div>
                      <ChevronRight size={16} className="text-slate-400" />
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-2">
              <p className="text-sm font-bold text-slate-700">
                No customer profiles found for {activeRangeLabel}
              </p>
              <p className="text-xs text-slate-500">
                Try clearing filters or selecting another year above to access uploaded documents and saved profiles.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
